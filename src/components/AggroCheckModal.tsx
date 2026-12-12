import { getAnimalOwnerCharId } from '../rules/handEquipment';
import { assessCrossFloorShot } from '../geometry/floorDistance';
import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState, useRef } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type AggroCheckSession,
  type RoomBestiaryMetadata,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { clearRedCircleFromToken } from '../rules/statusRules';
import {
  buildAggroTargetSummaries,
  computeEdgeGridDistance,
  getBestiaryAggroSecrecy,
  type AggroCandidateInput,
} from '../rules/aggroRules';
import {
  extractRoomBestiary,
  extractRoomRoster,
  extractSceneCombat,
  patchSceneCombat,
  writeTokenCombat,
} from '../obr/storage';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog, sendBroadcast } from '../obr/broadcast';
import { openExtensionModal } from '../obr/background';

interface LiveTokenInfo {
  id: string;
  name: string;
  position: { x: number; y: number };
  state: TokenCombatMetadata;
}

interface Props {
  initialMonsterTokenId?: string;
}

export function AggroCheckModal({ initialMonsterTokenId = '' }: Props) {
  const {
    playerRole,
    simulatePcView,
    claimedCharIds,
    roster,
    bestiary,
    combat,
    sceneTokens,
    sceneEnv,
    gridDpi,
  } = useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [fallbackTokens, setFallbackTokens] = useState<Record<string, LiveTokenInfo>>({});
  const [fallbackCombat, setFallbackCombat] = useState<SceneCombatMetadata>(combat);
  const [fallbackRoster, setFallbackRoster] = useState<RoomRosterMetadata>(roster);
  const [fallbackBestiary, setFallbackBestiary] = useState<RoomBestiaryMetadata>(bestiary);
  const [fallbackDpi, setFallbackDpi] = useState<number>(gridDpi || 150);
  const [loadingLive, setLoadingLive] = useState(true);
  const [autoClearOld, setAutoClearOld] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadNow = async () => {
      try {
        await new Promise<void>((resolve) => {
          if (OBR.isReady) {
            resolve();
          } else {
            OBR.onReady(() => resolve());
          }
        });
        const ready = await OBR.scene.isReady();
        if (!ready || cancelled) {
          setLoadingLive(false);
          return;
        }
        const [roomMeta, sceneMeta, items, dpi] = await Promise.all([
          OBR.room.getMetadata(),
          OBR.scene.getMetadata(),
          OBR.scene.items.getItems((it: Item) => it.layer === 'CHARACTER'),
          OBR.scene.grid.getDpi().catch(() => 150),
        ]);
        if (cancelled) return;
        const map: Record<string, LiveTokenInfo> = {};
        for (const it of items) {
          const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
          if (st && st.version === 1) {
            map[it.id] = {
              id: it.id,
              name: it.name || it.id.slice(0, 6),
              position: it.position,
              state: st,
            };
          }
        }
        setFallbackTokens(map);
        setFallbackCombat(extractSceneCombat(sceneMeta));
        setFallbackRoster(extractRoomRoster(roomMeta));
        setFallbackBestiary(extractRoomBestiary(roomMeta));
        setFallbackDpi(dpi || 150);
      } finally {
        if (!cancelled) setLoadingLive(false);
      }
    };
    void loadNow();
    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveCombat = combat.entries.length > 0 ? combat : fallbackCombat;
  const effectiveRoster =
    Object.keys(roster.characters).length > 0 ? roster : fallbackRoster;
  const effectiveBestiary =
    Object.keys(bestiary.entries).length > 0 ? bestiary : fallbackBestiary;
  const effectiveDpi = gridDpi > 10 ? gridDpi : fallbackDpi;

  const effectiveTokens = useMemo(() => {
    const merged: Record<string, LiveTokenInfo> = { ...fallbackTokens };
    for (const [id, t] of Object.entries(sceneTokens)) {
      merged[id] = { id: t.id, name: t.name, position: t.position, state: t.state };
    }
    return merged;
  }, [fallbackTokens, sceneTokens]);

  const session: AggroCheckSession | undefined = effectiveCombat.aggroCheckSetup;
  const monsterTokenId =
    session?.monsterTokenId ||
    initialMonsterTokenId ||
    effectiveCombat.entries[effectiveCombat.activeIndex]?.tokenId ||
    '';
  const monsterToken = monsterTokenId ? effectiveTokens[monsterTokenId] : undefined;
  const monsterProfile = monsterToken
    ? effectiveRoster.characters[monsterToken.state.charId]
    : session?.monsterCharId
    ? effectiveRoster.characters[session.monsterCharId]
    : undefined;
  const monsterName =
    session?.monsterName ??
    monsterToken?.state.customName ??
    monsterProfile?.name ??
    monsterToken?.name ??
    '红圈敌人';

  const monsterReach = useMemo(() => {
    if (!monsterProfile) return 1;
    const nonMeleeNameRe = /喷口|喷射|蒸汽|震荡波|声波|吐息|射线|光线|投掷|手雷|炸弹|锥形|范围|波|弹/;
    const meleeRanges = monsterProfile.weapons
      .filter((w) => {
        const cat = String(w.category);
        if (
          cat.startsWith('firearms') ||
          cat === 'handgun' ||
          cat === 'rifle' ||
          cat === 'shotgun' ||
          cat === 'shotgun_slug' ||
          cat === 'thrown' ||
          cat === 'bow' ||
          cat === 'crossbow' ||
          cat === 'ranged' ||
          cat === 'special' ||
          cat === 'aoe'
        ) {
          return false;
        }
        if (nonMeleeNameRe.test(w.name)) return false;
        return true;
      })
      .map((w) => Math.min(3, Math.max(1, w.baseRangeGrids || 1)));
    return Math.max(1, ...meleeRanges);
  }, [monsterProfile]);

  const sinceTs =
    session?.sinceTs ??
    effectiveCombat.aggroCursorByMonster?.[monsterTokenId] ??
    0;

  const secrecy = useMemo(
    () => getBestiaryAggroSecrecy(monsterProfile, effectiveBestiary),
    [monsterProfile, effectiveBestiary]
  );

  const { rows, windowEvents } = useMemo(() => {
    const combatPcEntries = effectiveCombat.entries.filter((e) => e.faction === 'pc');
    const combatPcTokenIds = new Set(combatPcEntries.map((e) => e.tokenId));
    const combatPcCharIds = new Set(combatPcEntries.map((e) => e.charId));
    const filterByCombat = combatPcTokenIds.size > 0;
    const ownerPosByCharId = new Map<string, { x: number; y: number }>();
    for (const tid of combatPcTokenIds) {
      const t = effectiveTokens[tid];
      if (t) ownerPosByCharId.set(t.state.charId, t.position);
    }

    const bestAnimalByCharId = new Map<string, { tok: LiveTokenInfo; distToAnchor: number }>();
    const selectedTokens: LiveTokenInfo[] = [];

    for (const tok of Object.values(effectiveTokens)) {
      if (tok.id === monsterTokenId) continue;
      if (tok.state.faction !== 'pc') continue;
      const prof = effectiveRoster.characters[tok.state.charId];
      if (!filterByCombat) {
        selectedTokens.push(tok);
        continue;
      }
      if (prof?.kind === 'animal') {
        const ownerCid = getAnimalOwnerCharId(prof);
        if (!ownerCid || !combatPcCharIds.has(ownerCid)) continue;
        const anchor = ownerPosByCharId.get(ownerCid) ?? monsterToken?.position;
        const dAnchor = anchor
          ? Math.hypot(tok.position.x - anchor.x, tok.position.y - anchor.y)
          : 0;
        const prev = bestAnimalByCharId.get(tok.state.charId);
        if (!prev || dAnchor < prev.distToAnchor) {
          bestAnimalByCharId.set(tok.state.charId, { tok, distToAnchor: dAnchor });
        }
        continue;
      }
      if (combatPcTokenIds.has(tok.id)) {
        selectedTokens.push(tok);
      }
    }
    for (const entry of bestAnimalByCharId.values()) {
      selectedTokens.push(entry.tok);
    }

    const candidates: AggroCandidateInput[] = [];
    for (const tok of selectedTokens) {
      if (tok.state.hp <= 0 && (tok.state.extraBadges ?? []).includes('dead')) continue;
      const prof = effectiveRoster.characters[tok.state.charId];
      let dist = monsterToken
        ? computeEdgeGridDistance(
            monsterToken.position,
            monsterProfile?.sizeGrids ?? 1,
            tok.position,
            prof?.sizeGrids ?? 1,
            effectiveDpi
          )
        : undefined;
      if (monsterToken && (sceneEnv.floorZones?.length ?? 0) >= 2) {
        const cf = assessCrossFloorShot({
          attackerPos: monsterToken.position,
          targetPos: tok.position,
          dpi: effectiveDpi,
          floorZones: sceneEnv.floorZones,
          floorLinks: sceneEnv.floorLinks,
        });
        if (cf?.isCrossFloor) {
          dist = cf.estimatedDistanceGrids;
        }
      }
      candidates.push({
        tokenId: tok.id,
        charId: tok.state.charId,
        name: tok.state.customName ?? prof?.name ?? tok.name,
        kind: prof?.kind ?? 'pc',
        state: tok.state,
        distanceGrids: dist,
      });
    }
    return buildAggroTargetSummaries({
      monsterTokenId,
      monsterReachGrids: monsterReach,
      candidates,
      events: effectiveCombat.aggroEvents ?? [],
      sinceTs,
    });
  }, [
    effectiveCombat.entries,
    effectiveTokens,
    monsterTokenId,
    monsterToken,
    monsterProfile?.sizeGrids,
    effectiveRoster.characters,
    effectiveDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    monsterReach,
    effectiveCombat.aggroEvents,
    sinceTs,
  ]);

  const currentLockedRows = useMemo(
    () => rows.filter((r) => r.isCurrentLockedByMonster),
    [rows]
  );

  const closeModal = () => {
    if (isGm && session?.active) {
      // DM 直接点「关闭」时，同步结束本轮仇恨广播会话，自动关闭 PL 端只读围观窗
      void patchSceneCombat((latestCombat) => {
        if (!latestCombat.aggroCheckSetup?.active) return null;
        return {
          ...latestCombat,
          aggroCheckSetup: {
            ...latestCombat.aggroCheckSetup,
            active: false,
            decision: latestCombat.aggroCheckSetup.decision ?? {
              action: 'keep',
              decidedAt: Date.now(),
              note: 'KP 已结束本轮仇恨研判窗口',
            },
          },
        };
      }).catch(() => {});
    }
    void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
  };

  const saveDecision = async (decision: NonNullable<AggroCheckSession['decision']>) => {
    await patchSceneCombat((latestCombat) => {
      const nextSetup: AggroCheckSession = {
        active: false,
        monsterTokenId,
        monsterCharId: monsterProfile?.id ?? session?.monsterCharId ?? '',
        monsterName,
        round: latestCombat.round,
        sinceTs,
        decision,
      };
      return {
        ...latestCombat,
        aggroCheckSetup: nextSetup,
      };
    });
  };

  const clearOldLocksByMonster = async (exceptTokenId?: string): Promise<string[]> => {
    const clearedNames: string[] = [];
    for (const r of currentLockedRows) {
      if (exceptTokenId && r.tokenId === exceptTokenId) continue;
      const tok = effectiveTokens[r.tokenId];
      if (!tok || !tok.state.redCircle.active) continue;
      const cleared = clearRedCircleFromToken(tok.state);
      const prof = effectiveRoster.characters[tok.state.charId];
      await writeTokenCombat(tok.id, () => cleared);
      await syncTokenHud(tok.id, cleared, {
        profile: prof,
        combatRound: effectiveCombat.round,
        ...(effectiveCombat.active ? { combatActive: true } : {}),
      });
      clearedNames.push(r.name);
    }
    return clearedNames;
  };

  const handleKeepTarget = async () => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const keepNames = currentLockedRows.map((r) => r.name).join('、') || '无当前红圈目标';
      await saveDecision({
        action: 'keep',
        targetTokenId: currentLockedRows[0]?.tokenId,
        targetName: keepNames,
        note: `【${monsterName}】维持现有红圈仇恨（${keepNames}）`,
        decidedAt: Date.now(),
      });
      await broadcastLog(
        'red_circle',
        `${monsterName} 仇恨研判：维持现状`,
        currentLockedRows.length > 0
          ? `继续锁定【${keepNames}】`
          : '本轮暂不新增红圈锁定'
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  const handleClearAllLocks = async () => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const clearedNames = await clearOldLocksByMonster();
      await saveDecision({
        action: 'clear',
        note:
          clearedNames.length > 0
            ? `【${monsterName}】已解除【${clearedNames.join('、')}】的红圈锁定`
            : `【${monsterName}】本轮未施加红圈锁定`,
        decidedAt: Date.now(),
      });
      await broadcastLog(
        'red_circle',
        `${monsterName} 仇恨研判：解除红圈`,
        clearedNames.length > 0
          ? `已解除【${clearedNames.join('、')}】的红圈外环与红圈措手不及`
          : '本轮不锁定任何目标'
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  const handleLockTarget = async (targetTokenId: string, targetName: string) => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const clearedNames = autoClearOld
        ? await clearOldLocksByMonster(targetTokenId)
        : [];
      const switchNote =
        clearedNames.length > 0
          ? `（已同步解除原目标【${clearedNames.join('、')}】的红圈）`
          : '';
      const lockNonce = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await writeTokenCombat(targetTokenId, (prev) =>
        prev
          ? {
              ...prev,
              redCircle: {
                ...prev.redCircle,
                powChecked: false,
                pendingCheckNonce: lockNonce,
              },
            }
          : prev
      );
      await saveDecision({
        action: 'switch',
        targetTokenId,
        targetName,
        lockNonce,
        note: `【${monsterName}】红圈锁定【${targetName}】${switchNote}`,
        decidedAt: Date.now(),
      });
      await broadcastLog(
        'red_circle',
        `${monsterName} 红圈锁定 -> ${targetName}`,
        `请【${targetName}】立即进行 POW 现实检定${switchNote}`
      );
      await sendBroadcast({
        type: 'PROMPT_RED_CIRCLE',
        targetTokenId,
        lockerTokenId: monsterTokenId,
        lockNonce,
      });
      await openExtensionModal('red_circle', {
        tokenId: targetTokenId,
        lockerTokenId: monsterTokenId,
        lockNonce,
      });
    } finally {
      setBusy(false);
    }
  };

  const decision = session?.decision;
  const isMyLockedByDecision = Boolean(
    !isGm &&
      decision?.action === 'switch' &&
      decision.targetTokenId &&
      effectiveTokens[decision.targetTokenId] &&
      claimedCharIds.includes(effectiveTokens[decision.targetTokenId].state.charId)
  );

  // PC 只读广播窗：KP 完成本轮仇恨裁定后，被锁调查员自动直通 POW 现实检定，其余玩家自动关闭广播窗
  const sawActiveAggroRef = useRef(false);
  const handledDecisionAtRef = useRef<number>(0);
  useEffect(() => {
    if (isGm || loadingLive) return;
    if (session?.active) {
      sawActiveAggroRef.current = true;
      return;
    }
    if (!sawActiveAggroRef.current || !decision) return;
    if (handledDecisionAtRef.current === decision.decidedAt) return;
    handledDecisionAtRef.current = decision.decidedAt;
    if (isMyLockedByDecision && decision.targetTokenId) {
      const targetTok = effectiveTokens[decision.targetTokenId];
      const alreadyDone = Boolean(
        decision.lockNonce && targetTok?.state.redCircle.checkedNonce === decision.lockNonce
      );
      if (alreadyDone) {
        void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
      } else {
        void openExtensionModal('red_circle', {
          tokenId: decision.targetTokenId,
          lockerTokenId: monsterTokenId,
          ...(decision.lockNonce ? { lockNonce: decision.lockNonce } : {}),
        });
      }
    } else {
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
    }
  }, [isGm, loadingLive, session?.active, decision, isMyLockedByDecision, effectiveTokens, monsterTokenId]);

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>
          {isGm
            ? `仇恨研判与红圈切换 · ${monsterName}`
            : `仇恨态势广播 · ${monsterName}（只读）`}
        </h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {loadingLive && rows.length === 0 ? (
        <p className="muted">正在汇总上一轮仇恨数据与战场站位...</p>
      ) : (
        <div className="stack" style={{ flex: 1, overflowY: 'auto' }}>
          {/* 决策同步横幅 */}
          {decision && (
            <div
              className="roll-banner"
              style={{
                borderColor: decision.action === 'switch' ? '#800000' : '#0b6b2f',
                background: decision.action === 'switch' ? '#fff3f0' : '#edf8ef',
              }}
            >
              <div>
                <strong>[KP 已裁定] </strong>
                {decision.note}
              </div>
              {isMyLockedByDecision && decision.targetTokenId && (
                <div style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn-xs danger"
                    onClick={() =>
                      void openExtensionModal('red_circle', {
                        tokenId: decision.targetTokenId!,
                        lockerTokenId: monsterTokenId,
                        ...(decision.lockNonce ? { lockNonce: decision.lockNonce } : {}),
                      })
                    }
                  >
                    立即进行我的 POW 现实检定
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 一、怪物仇恨机制档案（KP 全可见 / PL 严格按图鉴解锁状态守密） */}
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>
                1. 仇恨与感官档案（第 {effectiveCombat.round} 轮 ·{' '}
                {isGm ? 'KP 完整视图' : '仅显示已看破情报'}）
              </span>
              {isGm && (
                <span className="mini-tag">
                  图鉴解锁：仇恨[{secrecy.aggroUnlocked ? '明' : '暗'}] / 红圈[
                  {secrecy.redCircleUnlocked ? '明' : '暗'}]
                </span>
              )}
            </div>

            {isGm || secrecy.aggroUnlocked ? (
              <div style={{ fontSize: 11.5 }}>
                <strong>仇恨逻辑：</strong>
                {secrecy.aggroText}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 11 }}>
                [未看破] 该敌人的深层仇恨优先级尚未通过「弱点看破/仇恨研判」揭露。
              </div>
            )}

            {isGm || secrecy.redCircleUnlocked ? (
              <div style={{ fontSize: 11.5 }}>
                <strong>红圈机制：</strong>
                {secrecy.redCircleText}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 11 }}>
                [未看破] 红圈锁定特殊反制机制尚未揭露。
              </div>
            )}

            {(isGm || secrecy.sensesUnlocked) && (
              <div className="muted" style={{ fontSize: 11 }}>
                <strong>感官特性：</strong>
                {secrecy.sensesText}
              </div>
            )}
          </section>

          {/* 二、多维仇恨参考表 */}
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>2. 上一轮多维仇恨态势（共 {rows.length} 名目标）</span>
              {isGm && (
                <label className="feat-check" style={{ fontSize: 11 }}>
                  <input
                    type="checkbox"
                    checked={autoClearOld}
                    onChange={(e) => setAutoClearOld(e.target.checked)}
                  />
                  <span>切换时自动解除原红圈</span>
                </label>
              )}
            </div>

            {rows.length === 0 ? (
              <div className="muted">场景中暂无已绑定的调查员棋子。</div>
            ) : (
              <div className="stack-sm">
                {rows.map((r) => (
                  <div
                    key={r.tokenId}
                    style={{
                      border: r.isCurrentLockedByMonster
                        ? '2px solid #990000'
                        : '1px solid #808080',
                      padding: '5px 7px',
                      background: r.isCurrentLockedByMonster
                        ? '#fff2f0'
                        : r.isLowPriorityDeaggro
                        ? '#ececec'
                        : '#f7f7f7',
                    }}
                  >
                    <div
                      className="form-row"
                      style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                    >
                      <div className="pill-row">
                        <strong>
                          {r.name}
                          {r.isAnimal ? ' [宠]' : ''}
                        </strong>
                        {typeof r.distanceGrids === 'number' && (
                          <span className="mini-tag">
                            {r.distanceGrids}格{r.inMeleeReach ? '·触及' : ''}
                            {r.isClosest ? '·最近' : ''}
                          </span>
                        )}
                        {r.isCurrentLockedByMonster && (
                          <span className="mini-tag red">
                            {r.isRedCircleFlatFooted ? '当前红圈[措手]' : '当前红圈'}
                          </span>
                        )}
                        {r.isLockedByOther && (
                          <span className="mini-tag warn">已被他敌锁定</span>
                        )}
                        {r.isTopDamage && <span className="mini-tag red">最高伤害</span>}
                        {r.isTopSound && <span className="mini-tag warn">最高声光</span>}
                        {r.tauntCount > 0 && <span className="mini-tag red">主动拉仇</span>}
                        {r.isStealthed && (
                          <span
                            className="mini-tag"
                            style={{
                              background: '#312e81',
                              color: '#e0e7ff',
                              borderColor: '#4338ca',
                              fontWeight: 700,
                            }}
                          >
                            潜行中 · 需识破
                          </span>
                        )}
                        {r.isInvisible && (
                          <span
                            className="mini-tag"
                            style={{
                              background: '#4c1d95',
                              color: '#f3e8ff',
                              borderColor: '#6d28d9',
                              fontWeight: 700,
                            }}
                          >
                            隐形中
                          </span>
                        )}
                        {r.statusTags.map((st) => (
                          <span key={st} className="mini-tag warn">
                            {st}
                          </span>
                        ))}
                        {r.deaggroTags.map((dt) => (
                          <span key={dt} className="mini-tag ok">
                            {dt}
                          </span>
                        ))}
                      </div>

                      {isGm && (
                        <button
                          type="button"
                          className={`btn-xs ${r.isCurrentLockedByMonster ? '' : 'danger'}`}
                          disabled={busy}
                          onClick={() => void handleLockTarget(r.tokenId, r.name)}
                        >
                          {r.isCurrentLockedByMonster
                            ? '重判红圈'
                            : r.isStealthed
                            ? '识破并锁定'
                            : r.isLockedByOther
                            ? '叠锁红圈'
                            : '切换锁定'}
                        </button>
                      )}
                    </div>

                    {r.isStealthed && (
                      <div
                        style={{
                          fontSize: 10.5,
                          marginTop: 3,
                          color: '#3730a3',
                          fontWeight: 600,
                        }}
                      >
                        [潜行隐匿] 该调查员当前处于潜行态（下次主动攻击可触发偷袭）；怪物需先通过侦查/聆听识破后方可直锁红圈。
                      </div>
                    )}

                    <div
                      className="muted"
                      style={{ fontSize: 11, marginTop: 3, display: 'flex', flexWrap: 'wrap', gap: 8 }}
                    >
                      <span>
                        对本敌伤:<strong>{r.damageToMonster}</strong>
                        {r.damageTotal > r.damageToMonster ? `(全场${r.damageTotal})` : ''}
                        {r.maxSingleHitToMonster >= 4 ? `[单次${r.maxSingleHitToMonster}]` : ''}
                      </span>
                      <span>
                        声光:<strong>{r.soundLightScore > 0 ? r.soundLightScore : 0}</strong>
                      </span>
                      <span>
                        拉仇:<strong>{r.tauntCount}</strong>
                      </span>
                      <span>
                        控制/破物件:<strong>{r.controlMechCount}</strong>
                      </span>
                      <span>
                        急救/支援:<strong>{r.supportCount}</strong>
                      </span>
                    </div>

                    {r.highlights.length > 0 && (
                      <div className="muted" style={{ fontSize: 10.5, marginTop: 2 }}>
                        动态：{r.highlights.join('；')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 三、上一轮事件明细流 */}
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>3. 自上次行动以来的显著事件（{windowEvents.length} 条）</span>
            </div>
            {windowEvents.length === 0 ? (
              <div className="muted" style={{ fontSize: 11 }}>
                自该单位上次行动以来暂无新的伤害、声光或拉仇记录（可结合实时格距与站位裁定）。
              </div>
            ) : (
              <div className="stack-sm" style={{ maxHeight: 110, overflowY: 'auto' }}>
                {windowEvents.slice(0, 12).map((ev) => (
                  <div key={ev.id} className="muted" style={{ fontSize: 11 }}>
                    [R{ev.round}] <strong>{ev.actorName}</strong>：{ev.summary}
                    {ev.targetName ? ` -> ${ev.targetName}` : ''}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 四、底部裁定栏 */}
          <section className="card stack-sm">
            {isGm ? (
              <div className="btn-grid">
                <button
                  type="button"
                  className="accent"
                  disabled={busy}
                  onClick={() => void handleKeepTarget()}
                >
                  {currentLockedRows.length > 0
                    ? `维持当前目标(${currentLockedRows.map((r) => r.name).join('、')}) · 开始行动`
                    : '本轮暂不锁红圈 · 开始行动'}
                </button>
                <button
                  type="button"
                  disabled={busy || currentLockedRows.length === 0}
                  onClick={() => void handleClearAllLocks()}
                >
                  {currentLockedRows.length > 0 ? '解除红圈（本轮不锁）' : '当前无红圈目标'}
                </button>
              </div>
            ) : (
              <div className="muted">
                {decision
                  ? 'KP 已完成本轮仇恨裁定，你可以关闭此只读窗口。'
                  : '只读围观模式：等待 KP 裁定本轮红圈目标（确认后结果将实时同步至此）。'}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
