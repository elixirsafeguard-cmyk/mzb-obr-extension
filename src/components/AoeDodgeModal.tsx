import { commitDamageToToken } from '../obr/damagePipeline';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { closeScaledModal } from '../rules/uiScale';
import { recordAggroEventsBatch, type NewAggroEventInput } from '../obr/aggroTracker';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';
import { applyDestructibleDamageToScene } from '../rules/destructibleRules';
import { getDestructibleEffectiveHardness, isDestructibleBroken } from '../obr/destructibleHudRenderer';
import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS } from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import {
  isSuccessLevel,
  rollCoCCheck,
  rollDiceFormula,
  successLevelLabel,
} from '../rules/diceEngine';
import { clearRedCircleFromToken, hasStatus } from '../rules/statusRules';
import { getDefensiveStanceDodgeBonus } from '../rules/actionStateMachine';
import { spawnMediumOnObjectDestroyed } from '../obr/destroySpawn';
import { writeTokenCombat } from '../obr/storage';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog, broadcastSfx } from '../obr/broadcast';
import { emitCrossIframeEvent, subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import { getAnimalOwnerCharId } from '../rules/handEquipment';
import {
  canPlayerControlChar,
  filterVisibleAoeCandidateTokens,
  isBestiaryBaseSkillsUnlocked,
} from '../rules/opposedModalAuth';

type AoeCoverOption = 'none' | 'normal' | 'improved';

interface TargetConfig {
  included: boolean;
  cover: AoeCoverOption;
  extraPenalty: number;
}

interface TargetResultRow {
  tokenId: string;
  name: string;
  dodgeSummary: string;
  rawAfterDodge: number;
  actualHpLoss: number;
  hpAfter: string;
  notes: string[];
}

interface Props {
  initialTargetIds: string[];
  sourceLabel: string;
  initialDamage: string;
  shooterId?: string;
  spawnFireOnResolve?: boolean;
  sfxSlot?: string;
  eventId?: string;
  readOnly?: boolean;
}

export function AoeDodgeModal({
  initialTargetIds,
  sourceLabel,
  initialDamage,
  shooterId,
  spawnFireOnResolve = false,
  sfxSlot,
  eventId,
  readOnly = false,
}: Props) {
  const {
    obrReady,
    playerRole,
    simulatePcView,
    claimedCharIds,
    roster,
    bestiary,
    combat,
    sceneTokens,
    sceneDestructibles,
  } = useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [targetIds, setTargetIds] = useState<string[]>(initialTargetIds);
  const [damageExpr, setDamageExpr] = useState(initialDamage || '4d6');
  const [shooterExtremeOrBrace, setShooterExtremeOrBrace] = useState(false);
  const [ignoreArmor, setIgnoreArmor] = useState(false);
  const [configs, setConfigs] = useState<Record<string, TargetConfig>>({});
  const [addPickId, setAddPickId] = useState('');
  const [spectateResolved, setSpectateResolved] = useState<{ title: string; lines: string[] } | null>(null);

  const shooterToken = shooterId ? sceneTokens[shooterId] : undefined;
  const shooterProfile = shooterToken ? roster.characters[shooterToken.state.charId] : undefined;
  const shooterOwnerCharId =
    shooterProfile?.kind === 'animal' ? getAnimalOwnerCharId(shooterProfile) : undefined;
  const effectiveReadOnly =
    readOnly ||
    (!isGm &&
      Boolean(
        shooterId &&
          shooterToken &&
          !canPlayerControlChar(false, claimedCharIds, shooterToken.state.charId, shooterOwnerCharId)
      ));

  useEffect(() => {
    if (!eventId || !effectiveReadOnly) return;
    return subscribeCrossIframeEvent((payload) => {
      if (payload.type !== 'AOE_MODAL_RESOLVED' || payload.eventId !== eventId) return;
      setSpectateResolved({ title: payload.title, lines: payload.lines });
    });
  }, [eventId, effectiveReadOnly]);
  const [results, setResults] = useState<TargetResultRow[] | null>(null);
  const [baseRolledText, setBaseRolledText] = useState('');
  const [busy, setBusy] = useState(false);

  const hasFriendlyFireSafe = Boolean(shooterProfile?.feats.includes('friendly_fire_safe'));

  useEffect(() => {
    setConfigs((prev) => {
      const next = { ...prev };
      for (const tid of targetIds) {
        if (!next[tid]) {
          next[tid] = { included: true, cover: 'none', extraPenalty: 0 };
        }
      }
      return next;
    });
  }, [targetIds]);

  const hiddenEntryTokenIds = useMemo(
    () =>
      new Set(
        combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
      ),
    [combat.entries]
  );

  const uncapturedTokens = useMemo(
    () =>
      filterVisibleAoeCandidateTokens(
        Object.values(sceneTokens),
        targetIds,
        isGm,
        hiddenEntryTokenIds
      ),
    [sceneTokens, targetIds, isGm, hiddenEntryTokenIds]
  );

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const updateCfg = (tid: string, patch: Partial<TargetConfig>) => {
    setConfigs((prev) => ({
      ...prev,
      [tid]: { ...(prev[tid] ?? { included: true, cover: 'none', extraPenalty: 0 }), ...patch },
    }));
  };

  const handleAddManualTarget = () => {
    if (!addPickId || targetIds.includes(addPickId)) return;
    setTargetIds((prev) => [...prev, addPickId]);
    setAddPickId('');
  };

  const handleExecuteBatch = async () => {
    if (effectiveReadOnly || busy) return;
    const activeIds = targetIds.filter((tid) => configs[tid]?.included && sceneTokens[tid]);
    const activeDestrIds = targetIds.filter(
      (did) => configs[did]?.included !== false && sceneDestructibles[did]
    );
    if (activeIds.length === 0 && activeDestrIds.length === 0) {
      await OBR.notification.show('请至少勾选 1 名结算目标或门/掩体', 'WARNING');
      return;
    }

    setBusy(true);
    try {
      const shooterLiveTok = shooterId ? sceneTokens[shooterId] : undefined;
      const shooterNextBuff = shooterLiveTok?.state.nextAttackBuff;
      const buffDmgBonus = Math.max(0, shooterNextBuff?.extraDamage ?? 0);
      const rolledDmg = rollDiceFormula(damageExpr, '0');
      const baseDmg = rolledDmg.total + buffDmgBonus;
      const buffNote =
        shooterNextBuff && buffDmgBonus > 0
          ? ` + 【${shooterNextBuff.label || '激励'}】+${buffDmgBonus}`
          : '';
      setBaseRolledText(`${damageExpr} = ${rolledDmg.breakdown}${buffNote} => 基础伤害 ${baseDmg}`);

      if (shooterLiveTok && shooterNextBuff) {
        const clearedShooter = { ...shooterLiveTok.state, nextAttackBuff: undefined };
        await writeTokenCombat(shooterLiveTok.id, (prev) =>
          prev ? { ...prev, nextAttackBuff: undefined } : prev
        );
        await syncTokenHud(shooterLiveTok.id, clearedShooter, {
          profile: roster.characters[shooterLiveTok.state.charId],
          combatRound: combat.round,
          ...(combat.active ? { combatActive: true } : {}),
        });
      }

      let currentRoster = roster;
      const rows: TargetResultRow[] = [];

      for (const tid of activeIds) {
        const tracked = sceneTokens[tid];
        if (!tracked) continue;
        const profile = currentRoster.characters[tracked.state.charId];
        const name = tracked.state.customName ?? profile?.name ?? tracked.name;
        const cfg = configs[tid] ?? { included: true, cover: 'none', extraPenalty: 0 };

        const cannotDodge =
          hasStatus(tracked.state, 'helpless') ||
          hasStatus(tracked.state, 'pinned') ||
          hasStatus(tracked.state, 'dazed') ||
          hasStatus(tracked.state, 'cowering') ||
          tracked.state.anomalyId === 'berserk';

        const dodgeSkill =
          profile?.skills.dodge ?? Math.floor((profile?.stats.dex ?? 50) / 2);

        const coverBonus = cfg.cover === 'improved' ? 2 : cfg.cover === 'normal' ? 1 : 0;
        const stanceDodgeBonus = getDefensiveStanceDodgeBonus(tracked.state);
        const aidedDefBonus = !cannotDodge && tracked.state.aidedDefenseBonus ? 1 : 0;
        const stanceTag =
          (tracked.state.defensiveStance === 'total_defense'
            ? ' [全防御 +1 奖励骰]'
            : tracked.state.defensiveStance === 'fighting_defensively'
            ? ' [防御式战斗 +1 奖励骰]'
            : '') + (aidedDefBonus > 0 ? ' [同伴援助 +1 奖励骰]' : '');
        let autoPenalty = shooterExtremeOrBrace ? 1 : 0;
        if (
          hasStatus(tracked.state, 'entangled') ||
          hasStatus(tracked.state, 'exhausted') ||
          hasStatus(tracked.state, 'blinded')
        ) {
          autoPenalty += 1;
        }
        if (hasStatus(tracked.state, 'squeezing_tight')) {
          autoPenalty += 2;
        } else if (hasStatus(tracked.state, 'squeezing_half')) {
          autoPenalty += 1;
        }

        let succeeded = false;
        let fumbledProne = false;
        let dodgeSummary = '';

        if (cannotDodge) {
          succeeded = false;
          dodgeSummary = '无法闪避（失能/狂乱）→ 失败';
        } else {
          const check = rollCoCCheck({
            target: dodgeSkill,
            bonusDice: Math.min(3, coverBonus + stanceDodgeBonus + aidedDefBonus),
            penaltyDice: autoPenalty + cfg.extraPenalty,
          });
          succeeded = isSuccessLevel(check.level);
          fumbledProne = check.level === 'fumble';
          const fumbleProne = fumbledProne ? ' [大失败摔入俯卧!]' : '';
          const isEnemyUnit =
            tracked.state.faction === 'enemy' || profile?.kind === 'npc';
          const dodgeLabelVal =
            isEnemyUnit && !isBestiaryBaseSkillsUnlocked(tracked.state.charId, bestiary)
              ? '??'
              : String(dodgeSkill);
          dodgeSummary = `闪避(${dodgeLabelVal})${stanceTag} 出目 ${String(check.total).padStart(2, '0')} [${successLevelLabel(check.level)}]${fumbleProne}`;
        }

        // 范围闪避规则：无/普通掩蔽 成半伤/败全伤；强化掩蔽 成免伤/败半伤
        let rawAfterDodge = baseDmg;
        if (cfg.cover === 'improved') {
          rawAfterDodge = succeeded ? 0 : Math.floor(baseDmg / 2);
        } else {
          rawAfterDodge = succeeded ? Math.floor(baseDmg / 2) : baseDmg;
        }

        const shooterTok = shooterId ? sceneTokens[shooterId] : undefined;
        const shouldReleaseLockerRing = Boolean(
          shooterId &&
            tracked.state.redCircle.active &&
            tracked.state.redCircle.lockerTokenId === shooterId
        );
        const baseTargetState = shouldReleaseLockerRing
          ? clearRedCircleFromToken(tracked.state)
          : tracked.state;
        const preCommitState =
          aidedDefBonus > 0
            ? { ...baseTargetState, aidedDefenseBonus: false }
            : baseTargetState;
        const dmgCommit = await commitDamageToToken({
          targetTokenId: tid,
          targetState: preCommitState,
          targetProfile: profile,
          targetName: name,
          rawDamage: rawAfterDodge,
          ignoreArmor,
          fromEnemyAttack: shooterTok
            ? shooterTok.state.faction === 'enemy'
            : tracked.state.faction === 'pc',
          sourceLabel: `${sourceLabel} 范围伤害`,
          combatRound: combat.round,
          combatActive: combat.active,
          roster: currentRoster,
          extraStatuses: fumbledProne ? [{ id: 'prone' }] : undefined,
        });
        const dmgOut = dmgCommit.outcome;
        if (dmgCommit.updatedRoster) {
          currentRoster = dmgCommit.updatedRoster;
        }

        rows.push({
          tokenId: tid,
          name,
          dodgeSummary,
          rawAfterDodge,
          actualHpLoss: dmgOut.actualHpLoss,
          hpAfter:
            (tracked.state.faction === 'enemy' || profile?.kind === 'npc') &&
            !isEnemyHpRevealed(tracked.state.charId, bestiary)
              ? `伤势:${getWoundFogTier(dmgOut.nextToken.hp, dmgOut.nextToken.maxHp).label}`
              : `余${dmgOut.nextToken.hp}/${dmgOut.nextToken.maxHp}`,
          notes: dmgOut.notes,
        });
      }

      setResults(rows);
      if (shooterId && sceneTokens[shooterId] && sceneTokens[shooterId].state.faction === 'pc') {
        const shooterTok = sceneTokens[shooterId];
        const shooterProf = roster.characters[shooterTok.state.charId];
        const shooterName = shooterTok.state.customName ?? shooterProf?.name ?? shooterTok.name;
        const aoeTotalDamageDealt = rows.reduce((sum, r) => sum + Math.max(0, r.actualHpLoss), 0);
        const aoeMaxHit = rows.reduce((mx, r) => Math.max(mx, Math.max(0, r.actualHpLoss)), 0);
        const aoeKills = rows.filter((r) => {
          const prev = sceneTokens[r.tokenId];
          return prev && prev.state.hp > 0 && prev.state.hp - r.actualHpLoss <= 0;
        }).length;
        if (aoeTotalDamageDealt > 0 || rows.length > 0) {
          void recordCombatStat({
            tokenId: shooterTok.id,
            charId: shooterTok.state.charId,
            name: shooterName,
            faction: 'pc',
            delta: {
              attacks: 1,
              hits: aoeTotalDamageDealt > 0 ? 1 : 0,
              damageDealt: aoeTotalDamageDealt,
              singleHitDamage: aoeMaxHit,
              singleHitWeapon: sourceLabel,
              kills: aoeKills,
            },
          });
        }
      }

      const isShotgunCone = /锥形|cone|霰弹/i.test(sourceLabel);
      const destrNotes: string[] = [];
      for (const did of activeDestrIds) {
        const dEntry = sceneDestructibles[did];
        if (!dEntry) continue;
        const dRes = await applyDestructibleDamageToScene(did, baseDmg, {
          isRanged: isShotgunCone,
          toolBypass: !isShotgunCone,
        });
        if (dRes) {
          destrNotes.push(...dRes.notes);
        }
      }

      const extraEnvNotes: string[] = [];
      if (spawnFireOnResolve && activeIds.length > 0) {
        try {
          const anchorItems = await OBR.scene.items.getItems([activeIds[0]]);
          if (anchorItems[0]) {
            await spawnMediumOnObjectDestroyed(anchorItems[0], 'fire', sourceLabel);
            extraEnvNotes.push('已在主目标落点原位生成 3×3 燃烧火海困难地形（可被灭火器或积水扑灭生成蒸汽）');
          }
        } catch {
          // ignore spawn error
        }
      }
      if (sfxSlot) {
        void broadcastSfx(sfxSlot as Parameters<typeof broadcastSfx>[0]);
      }

      const logLines = rows.map(
        (r) => `${r.name}：${r.dodgeSummary} → 护甲前 ${r.rawAfterDodge} / 实扣 ${r.actualHpLoss} HP (${r.hpAfter})`
      );
      const combinedDetail = [
        `不耗反应/不触发措手不及`,
        ...(logLines.length > 0 ? [logLines.join('；')] : []),
        ...(destrNotes.length > 0 ? [destrNotes.join('；')] : []),
        ...(extraEnvNotes.length > 0 ? [extraEnvNotes.join('；')] : []),
      ].join(' | ');
      await broadcastLog(
        'damage',
        `范围闪避结算 · ${sourceLabel} (${damageExpr}=${baseDmg})`,
        combinedDetail,
        undefined,
        Boolean(sfxSlot)
      );

      if (shooterId) {
        const shooterTok = sceneTokens[shooterId];
        if (shooterTok && shooterTok.state.faction === 'pc') {
          const shooterProf = roster.characters[shooterTok.state.charId];
          const shooterName = shooterTok.state.customName ?? shooterProf?.name ?? shooterTok.name;
          const aggroBatch: NewAggroEventInput[] = [
            {
              actorTokenId: shooterId,
              actorName: shooterName,
              kind: 'sound_light',
              amount: 2,
              summary: `${sourceLabel}（高声响范围攻势）`,
            },
          ];
          for (const r of rows) {
            if (r.actualHpLoss > 0) {
              aggroBatch.push({
                actorTokenId: shooterId,
                actorName: shooterName,
                targetTokenId: r.tokenId,
                targetName: r.name,
                kind: 'damage',
                amount: r.actualHpLoss,
                summary: `${sourceLabel} 实扣 ${r.actualHpLoss} HP`,
              });
            }
          }
          if (destrNotes.length > 0) {
            aggroBatch.push({
              actorTokenId: shooterId,
              actorName: shooterName,
              kind: 'control_mech',
              amount: 1,
              summary: '范围攻势波及/破坏场地物件',
            });
          }
          void recordAggroEventsBatch(aggroBatch);
        }
      }
      if (eventId && !effectiveReadOnly) {
        const summaryLines = rows.map(
          (r) =>
            `${r.name}：${r.dodgeSummary} → 实扣 ${r.actualHpLoss} HP（${r.hpAfter}）${
              r.notes.length > 0 ? `｜${r.notes.join('；')}` : ''
            }`
        );
        void OBR.player
          .getId()
          .catch(() => '')
          .then((senderId) =>
            emitCrossIframeEvent({
              type: 'AOE_MODAL_RESOLVED',
              eventId,
              title: `${sourceLabel} · 范围伤害 ${baseDmg}`,
              lines: summaryLines,
              senderId,
            }).catch(() => {})
          );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <div>
          <h1>批量范围闪避结算{effectiveReadOnly ? '（只读观战）' : ''}</h1>
          <div className="sub">{sourceLabel}，本能闪避（不耗反应，不触发措手不及）</div>
        </div>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {!obrReady ? (
        <p className="muted">正在读取场景棋子...</p>
      ) : (
        <div className="stack" style={{ flex: 1, overflowY: 'auto' }}>
          <fieldset
            disabled={effectiveReadOnly}
            style={{ border: 'none', padding: 0, margin: 0, minWidth: 0, display: 'contents' }}
          >
          <section className="card stack-sm">
            <div className="form-row">
              <label>范围基础伤害</label>
              <input
                value={damageExpr}
                onChange={(e) => setDamageExpr(e.target.value)}
                style={{ width: 82 }}
              />
              {(
                [
                  ['4d6', '霰弹4d6'],
                  ['1d8', '导电1d8'],
                  ['2d6', '气雾2d6'],
                  ['1d6', '火焰1d6'],
                ] as const
              ).map(([expr, lbl]) => (
                <button
                  key={expr}
                  type="button"
                  className="btn-xs"
                  onClick={() => setDamageExpr(expr)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="pill-row">
              <label className="feat-check">
                <input
                  type="checkbox"
                  checked={shooterExtremeOrBrace}
                  onChange={(e) => setShooterExtremeOrBrace(e.target.checked)}
                />
                <span>射手极难成功 / 迎击冲锋（全员闪避 +1 惩罚骰）</span>
              </label>
              <label className="feat-check">
                <input
                  type="checkbox"
                  checked={ignoreArmor}
                  onChange={(e) => setIgnoreArmor(e.target.checked)}
                />
                <span>无视物理护甲</span>
              </label>
            </div>

            {hasFriendlyFireSafe && (
              <div className="badge ok">
                射手已习得【善意之枪】：可取消勾选至多 1 名清醒同伴使其免受波及
              </div>
            )}
          </section>

          <section className="card stack-sm">
            <div className="card-title-row">
              <span>范围内目标 ({targetIds.length})</span>
              {!effectiveReadOnly && uncapturedTokens.length > 0 && (
                <div className="form-row">
                  <select
                    value={addPickId}
                    onChange={(e) => setAddPickId(e.target.value)}
                  >
                    <option value="">+ 手动补选棋子...</option>
                    {uncapturedTokens.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn-xs" onClick={handleAddManualTarget}>
                    加入
                  </button>
                </div>
              )}
            </div>

            {targetIds.length === 0 ? (
              <div className="muted">范围内未抓取到已绑定棋子或可破坏门/掩体，可使用右上角下拉手动补选。</div>
            ) : (
              targetIds.map((tid) => {
                const destr = sceneDestructibles[tid];
                if (destr && !sceneTokens[tid]) {
                  const cfg = configs[tid] ?? { included: true, cover: 'none', extraPenalty: 0 };
                  const effH = getDestructibleEffectiveHardness(destr.envTag);
                  const brk = isDestructibleBroken(destr.destructible.hp, destr.destructible.maxHp);
                  const cleanDestrLabel = isGm
                    ? destr.destructible.label
                    : destr.destructible.label.replace(/\s*[（(][^）)]*(?:KP|隐藏|弱点)[^）)]*[）)]/gi, '').trim() ||
                      destr.destructible.label;
                  return (
                    <div key={tid} className="aoe-target-row">
                      <label className="feat-check" style={{ minWidth: 160 }}>
                        <input
                          type="checkbox"
                          checked={cfg.included}
                          onChange={(e) => updateCfg(tid, { included: e.target.checked })}
                        />
                        <strong>[物件] {cleanDestrLabel}</strong>
                        <span className="muted">
                          {isGm
                            ? `${destr.destructible.hp}/${destr.destructible.maxHp} 硬度 ${effH}${brk ? ' 破损' : ''}`
                            : brk
                            ? '已破损'
                            : '完好'}
                        </span>
                      </label>
                      <span className="muted" style={{ fontSize: 11 }}>
                        物件受损（不闪避，{destr.destructible.onDestroy === 'delete' ? '摧毁后移除' : '摧毁后变困难地形'}）
                      </span>
                    </div>
                  );
                }

                const tracked = sceneTokens[tid];
                if (!tracked) return null;
                const profile = roster.characters[tracked.state.charId];
                const name = tracked.state.customName ?? profile?.name ?? tracked.name;
                const dodgeSkill =
                  profile?.skills.dodge ?? Math.floor((profile?.stats.dex ?? 50) / 2);
                const isEnemyUnit =
                  tracked.state.faction === 'enemy' || profile?.kind === 'npc';
                const hideEnemyDodge =
                  !isGm &&
                  isEnemyUnit &&
                  !isBestiaryBaseSkillsUnlocked(tracked.state.charId, bestiary);
                const cfg = configs[tid] ?? { included: true, cover: 'none', extraPenalty: 0 };

                return (
                  <div key={tid} className="aoe-target-row">
                    <label className="feat-check" style={{ minWidth: 118 }}>
                      <input
                        type="checkbox"
                        checked={cfg.included}
                        onChange={(e) => updateCfg(tid, { included: e.target.checked })}
                      />
                      <strong>{name}</strong>
                      <span className="muted">闪避 {hideEnemyDodge ? '??' : dodgeSkill}</span>
                    </label>
                    <select
                      value={cfg.cover}
                      disabled={!cfg.included}
                      onChange={(e) =>
                        updateCfg(tid, { cover: e.target.value as AoeCoverOption })
                      }
                    >
                      <option value="none">无/软掩蔽（成功半伤 / 失败全伤）</option>
                      <option value="normal">普通掩蔽（+1 奖励骰，成功半伤 / 失败全伤）</option>
                      <option value="improved">强化掩蔽（+2 奖励骰，成功免伤 / 失败半伤）</option>
                    </select>
                    <label className="form-row" style={{ gap: 3 }}>
                      <span className="muted">额外惩罚骰</span>
                      <input
                        type="number"
                        min={0}
                        max={2}
                        disabled={!cfg.included}
                        style={{ width: 42 }}
                        value={cfg.extraPenalty}
                        onChange={(e) =>
                          updateCfg(tid, {
                            extraPenalty: Math.max(0, Math.min(2, parseInt(e.target.value, 10) || 0)),
                          })
                        }
                      />
                    </label>
                  </div>
                );
              })
            )}

            {effectiveReadOnly ? (
              <div className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>
                {spectateResolved
                  ? '操作方已完成范围闪避结算，结果见下方：'
                  : '只读观战模式：等待发起方 / KP 一键投掷并结算全员范围闪避...'}
              </div>
            ) : (
              <button
                type="button"
                className="danger full-width"
                disabled={busy || Boolean(results)}
                onClick={() => void handleExecuteBatch()}
              >
                {results ? '已完成范围闪避结算' : '一键投掷全员范围闪避并结算扣血'}
              </button>
            )}
          </section>
          </fieldset>

          {spectateResolved && !results && (
            <section className="card stack-sm">
              <div className="card-title">结算结果 · {spectateResolved.title}</div>
              {spectateResolved.lines.map((line, idx) => (
                <div key={idx} className="roll-banner" style={{ marginTop: 0, fontWeight: 700 }}>
                  {line}
                </div>
              ))}
              <button type="button" className="accent full-width" onClick={closeModal}>
                关闭观战窗口
              </button>
            </section>
          )}

          {results && (
            <section className="card stack-sm">
              <div className="card-title">结算结果 · {baseRolledText}</div>
              {results.map((r) => (
                <div key={r.tokenId} className="roll-banner" style={{ marginTop: 0 }}>
                  <div>
                    <strong>{r.name}</strong>：{r.dodgeSummary}
                  </div>
                  <div className="muted">
                    闪避后 {r.rawAfterDodge} 点 → 护甲减免后实扣 <strong>{r.actualHpLoss}</strong> HP（{r.hpAfter}）
                    {r.notes.length > 0 ? ` | ${r.notes.join('；')}` : ''}
                  </div>
                </div>
              ))}
              <button type="button" className="accent full-width" onClick={closeModal}>
                完成并关闭
              </button>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
