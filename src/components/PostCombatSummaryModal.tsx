import { rollDie } from '../rules/diceEngine';
import { closeScaledModal } from '../rules/uiScale';
import { useMemo, useState } from 'react';
import { POPOVER_IDS, type CharacterProfile, type TokenCombatMetadata } from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import {
  createEmptyUnitStats,
  evaluateCombatBadges,
  formatCombatReportMarkdown,
  mergeUnitStatsDelta,
  type BadgeTier,
  type CombatReportUnitInput,
} from '../rules/combatStatsRules';
import { calcPostCombatSanLoss, clearRedCircleFromToken } from '../rules/statusRules';
import { patchRoomRoster, patchSceneCombat, writeTokenCombat } from '../obr/storage';
import { syncTokenHud, syncAllSceneTokensHud } from '../obr/tokenHudRenderer';
import { isDefaultDormantPropSkin } from '../rules/tokenSkins';
import { broadcastLog } from '../obr/broadcast';
import { openExtensionModal } from '../obr/background';
import { clearTurnRing } from '../obr/cameraFocus';
import { clearReadyWatchZoneOverlay } from '../obr/readyWatchZoneTool';

const BADGE_STYLE: Record<BadgeTier, { bg: string; border: string; color: string; tag: string }> = {
  gold: { bg: '#fef3c7', border: '#d97706', color: '#92400e', tag: '金' },
  silver: { bg: '#f1f5f9', border: '#64748b', color: '#334155', tag: '银' },
  bronze: { bg: '#ffedd5', border: '#c2410c', color: '#9a3412', tag: '铜' },
  fun: { bg: '#fae8ff', border: '#a21caf', color: '#86198f', tag: '彩' },
};

export function PostCombatSummaryModal() {
  const { obrReady, combat, roster, sceneTokens, playerRole, simulatePcView, claimedCharIds } = useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [tab, setTab] = useState<'report' | 'settle'>('report');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedMsg, setCopiedMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [settleResults, setSettleResults] = useState<string[]>([]);
  const [grantBasePoints, setGrantBasePoints] = useState<number>(1);
  const [coinLogs, setCoinLogs] = useState<string[]>([]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  // 汇总本战所有参战我方单位（PC 与宠物），按 charId 合并防止中途换棋子出现同名重卡
  const reportInputs = useMemo<CombatReportUnitInput[]>(() => {
    const statsMap = combat.combatStats ?? {};
    const aggroByToken = new Map<string, number>();
    for (const ev of combat.aggroEvents ?? []) {
      aggroByToken.set(ev.actorTokenId, (aggroByToken.get(ev.actorTokenId) ?? 0) + (ev.amount ?? 1));
    }

    const seenTokens = new Set<string>();
    const byKey = new Map<string, CombatReportUnitInput>();

    const pushToken = (tokenId: string) => {
      if (seenTokens.has(tokenId)) return;
      seenTokens.add(tokenId);
      const tracked = sceneTokens[tokenId];
      const existingStats = statsMap[tokenId];
      if (!tracked && !existingStats) return;
      if (tracked && tracked.state.faction !== 'pc') return;
      const charId = tracked?.state.charId ?? existingStats?.charId ?? '';
      const prof = roster.characters[charId];
      const name = tracked?.state.customName ?? prof?.name ?? tracked?.name ?? existingStats?.name ?? '调查员';
      const st = existingStats
        ? { ...existingStats, name }
        : createEmptyUnitStats(tokenId, charId, name);
      const mergeKey = charId || tokenId;
      const aggroAdd = aggroByToken.get(tokenId) ?? 0;

      const prev = byKey.get(mergeKey);
      if (prev) {
        const mergedStats = mergeUnitStatsDelta(prev.stats, {
          damageDealt: st.damageDealt,
          singleHitDamage: st.maxSingleHit,
          singleHitWeapon: st.maxSingleHitWeapon,
          attacks: st.attacks,
          hits: st.hits,
          kills: st.kills,
          firstBlood: st.firstBlood,
          damageTaken: st.damageTaken,
          healingDone: st.healingDone,
          stressHealed: st.stressHealed,
          debuffsApplied: st.debuffsApplied,
          teamAssists: st.teamAssists,
          redCirclesTaken: st.redCirclesTaken,
          redCirclePowPassed: st.redCirclePowPassed,
          gridsMoved: st.gridsMoved,
          ammoSpent: st.ammoSpent,
          nodesDestroyed: st.nodesDestroyed,
          knowledgeResults: st.knowledgeResults,
          crits: st.crits,
          extremes: st.extremes,
          fumbles: st.fumbles,
          dyingSurvived: st.dyingSurvived,
        });
        byKey.set(mergeKey, {
          ...prev,
          stats: { ...mergedStats, name },
          hp: tracked ? tracked.state.hp : prev.hp,
          maxHp: tracked ? tracked.state.maxHp : prev.maxHp,
          stressPeak: Math.max(prev.stressPeak, tracked?.state.stressPeak ?? 0),
          thresholdTriggered: prev.thresholdTriggered || Boolean(tracked?.state.thresholdTriggered),
          overloadTriggered: prev.overloadTriggered || Boolean(tracked?.state.overloadTriggered),
          aggroScore: (prev.aggroScore ?? 0) + aggroAdd,
        });
        return;
      }

      byKey.set(mergeKey, {
        stats: st,
        hp: tracked?.state.hp ?? prof?.stats.maxHp ?? 10,
        maxHp: tracked?.state.maxHp ?? prof?.stats.maxHp ?? 10,
        stressPeak: tracked?.state.stressPeak ?? 0,
        stressMax: tracked?.state.stressMax ?? prof?.stats.san ?? 60,
        thresholdTriggered: Boolean(tracked?.state.thresholdTriggered),
        overloadTriggered: Boolean(tracked?.state.overloadTriggered),
        aggroScore: aggroAdd,
      });
    };

    for (const entry of combat.entries) {
      if (entry.faction === 'pc') pushToken(entry.tokenId);
    }
    for (const tid of Object.keys(statsMap)) {
      pushToken(tid);
    }
    return Array.from(byKey.values());
  }, [combat.combatStats, combat.aggroEvents, combat.entries, sceneTokens, roster.characters]);

  const evaluated = useMemo(() => evaluateCombatBadges(reportInputs), [reportInputs]);
  const maxDamage = Math.max(1, ...evaluated.map((r) => r.stats.damageDealt));
  const totalDamage = evaluated.reduce((s, r) => s + r.stats.damageDealt, 0);
  const totalNodes = evaluated.reduce((s, r) => s + r.stats.nodesDestroyed, 0);
  const totalIntel = evaluated.reduce((s, r) => s + r.stats.knowledgeResults, 0);
  const totalHeal = evaluated.reduce((s, r) => s + r.stats.healingDone + r.stats.stressHealed, 0);

  // 待清算的 PC 列表（不含动物）
  const pcTokensToSettle = useMemo(() => {
    const out: Array<{
      tokenId: string;
      state: TokenCombatMetadata;
      profile?: CharacterProfile;
      name: string;
    }> = [];
    const seen = new Set<string>();
    for (const entry of combat.entries) {
      if (entry.faction !== 'pc' || seen.has(entry.tokenId)) continue;
      seen.add(entry.tokenId);
      const tracked = sceneTokens[entry.tokenId];
      if (!tracked) continue;
      const prof = roster.characters[tracked.state.charId];
      if (prof?.kind === 'animal') continue;
      out.push({
        tokenId: entry.tokenId,
        state: tracked.state,
        profile: prof,
        name: tracked.state.customName ?? prof?.name ?? tracked.name,
      });
    }
    return out;
  }, [combat.entries, sceneTokens, roster.characters]);

  const handleCopyMarkdown = async () => {
    const md = formatCombatReportMarkdown({
      reports: evaluated,
      round: combat.round,
      tier: combat.tier,
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMsg('已复制 Markdown 战报到剪贴板');
      setTimeout(() => setCopiedMsg(''), 2400);
    } catch {
      setCopiedMsg('剪贴板受限，请手动选中复制');
    }
  };

  const handleRunFullSettlement = async (endCombatNow: boolean) => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const results: string[] = [];
      const sanLossByCharId = new Map<string, number>();

      for (const item of pcTokensToSettle) {
        const sanRes = calcPostCombatSanLoss(item.state);
        let sanSuffix = '';
        if (item.profile && sanRes.loss > 0) {
          sanLossByCharId.set(item.profile.id, sanRes.loss);
          const previewSan = Math.max(0, (item.profile.stats.san ?? 50) - sanRes.loss);
          sanSuffix = ` -> 永久 SAN 降至 ${previewSan}`;
        }
        results.push(
          `${item.name}：压力峰值 ${item.state.stressPeak}/${item.state.stressMax} (${sanRes.tierLabel}) => 扣永久 SAN ${sanRes.loss} (${sanRes.formula})${sanSuffix}`
        );

        const clearedRed = clearRedCircleFromToken(item.state);
        const resetToken: TokenCombatMetadata = {
          ...clearedRed,
          stress: 0,
          stressPeak: 0,
          thresholdTriggered: false,
          overloadTriggered: false,
          anomalyId: undefined,
          anomalyRoundsElapsed: 0,
          dyingCheckCount: 0,
          firstAidReviveCount: 0,
          redBladeStacks: 0,
          usedSixthSense: false,
          usedSelfBreathe: false,
          usedComicRelief: false,
          usedDesperateGamble: false,
          usedGoToParis: false,
          usedSelfHarm: false,
          usedLuckyFind: false,
          tookRealHpDamageThisCombat: false,
          readyAction: undefined,
          animalOrder: undefined,
          animalCourageUnlocked: undefined,
          animalOrderShaken: undefined,
          animalCarriedDrop: undefined,
          ambushReady: undefined,
          ambushStealthMeta: undefined,
          hiddenFromPlayers: isDefaultDormantPropSkin(item.profile) ? true : undefined,
          defensiveStance: undefined,
          nextAttackBuff: undefined,
          aidedAttackBonus: false,
          aidedDefenseBonus: false,
          seizedLivingProp: undefined,
          seizedByTokenId: undefined,
          martialFlexUses: 0,
          tempFlexFeatId: undefined,
        };
        await writeTokenCombat(item.tokenId, () => resetToken);
      }

      // 同步清理场上所有动物伙伴棋子的本战临时姿态、仇恨红圈与援助增益
      for (const tok of Object.values(sceneTokens)) {
        if (tok.state.faction !== 'pc') continue;
        const prof = roster.characters[tok.state.charId];
        if (prof?.kind !== 'animal') continue;
        const clearedAnimal: TokenCombatMetadata = {
          ...clearRedCircleFromToken(tok.state),
          readyAction: undefined,
          ambushReady: undefined,
          ambushStealthMeta: undefined,
          defensiveStance: undefined,
          nextAttackBuff: undefined,
          aidedAttackBonus: false,
          aidedDefenseBonus: false,
          seizedLivingProp: undefined,
          seizedByTokenId: undefined,
        };
        await writeTokenCombat(tok.id, () => clearedAnimal);
      }

      let finalRoster = roster;
      if (sanLossByCharId.size > 0) {
        finalRoster = await patchRoomRoster((latest) => {
          const nextChars = { ...latest.characters };
          let dirty = false;
          for (const [cid, loss] of sanLossByCharId.entries()) {
            const cur = nextChars[cid];
            if (!cur || loss <= 0) continue;
            const nextSan = Math.max(0, (cur.stats.san ?? 50) - loss);
            nextChars[cid] = {
              ...cur,
              stats: { ...cur.stats, san: nextSan },
            };
            dirty = true;
          }
          return dirty ? { ...latest, characters: nextChars } : null;
        });
      }

      for (const item of pcTokensToSettle) {
        const latestTok = sceneTokens[item.tokenId];
        const curState = latestTok ? clearRedCircleFromToken(latestTok.state) : item.state;
        await syncTokenHud(
          item.tokenId,
          {
            ...curState,
            stress: 0,
            stressPeak: 0,
            thresholdTriggered: false,
            overloadTriggered: false,
            anomalyId: undefined,
            anomalyRoundsElapsed: 0,
            aidedAttackBonus: false,
            aidedDefenseBonus: false,
          },
          {
            profile: item.profile ? finalRoster.characters[item.profile.id] : undefined,
            combatRound: combat.round,
          }
        );
      }

      if (endCombatNow && combat.active) {
        await patchSceneCombat((latest) => ({
          ...latest,
          active: false,
          aggroCheckSetup: undefined,
        }));
        await clearTurnRing();
        void clearReadyWatchZoneOverlay();
        await syncAllSceneTokensHud({
          combatActive: false,
          combatRound: combat.round,
          roster: finalRoster,
        });
      }

      setSettleResults(results);
      await broadcastLog(
        'stress',
        endCombatNow ? '战斗结束 · 战后永久 SAN 清算完成' : '战后永久 SAN 清算完成',
        results.length > 0 ? results.join('；') : '当前先攻条无可清算的调查员'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleGrantFeatPoints = async () => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const notes: string[] = [];
      await patchRoomRoster((latest) => {
        notes.length = 0;
        const nextCharacters = { ...latest.characters };
        let dirty = false;
        for (const item of pcTokensToSettle) {
          if (!item.profile || item.state.hp <= 0) continue;
          const curProf = nextCharacters[item.profile.id];
          if (!curProf) continue;
          const damBonus =
            curProf.damocles === 'armed' || curProf.damocles === 'activated' ? 1 : 0;
          const add = Math.max(0, grantBasePoints) + damBonus;
          if (add <= 0) continue;
          const prevPts = curProf.featPoints ?? 0;
          const prevEarned = Math.max(curProf.totalFeatPointsEarned ?? 0, curProf.feats.length);
          nextCharacters[curProf.id] = {
            ...curProf,
            featPoints: prevPts + add,
            totalFeatPointsEarned: prevEarned + add,
          };
          dirty = true;
          notes.push(
            `${item.name} +${add} 点${damBonus ? '(含达摩克里斯+1)' : ''} -> 可用 ${prevPts + add} / 累计 ${prevEarned + add}`
          );
        }
        return dirty ? { ...latest, characters: nextCharacters } : null;
      });
      if (notes.length > 0) {
        setCoinLogs((prev) => [`[发放专长点] ${notes.join('；')}`, ...prev]);
        await broadcastLog('system', '战后专长点发放', notes.join('；'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleBentCoinGamble = async (charId: string, name: string) => {
    const profSnapshot = roster.characters[charId];
    if (!profSnapshot || busy) return;
    const snapNormalPts = Math.max(0, (profSnapshot.featPoints ?? 0) - (profSnapshot.bentCoinFeatPoints ?? 0));
    if (snapNormalPts < 1) return;
    setBusy(true);
    try {
      const r = rollDie(100);
      const won = r <= 50;
      let appliedFeatPoints: number | null = null;
      await patchRoomRoster((latest) => {
        const cur = latest.characters[charId];
        if (!cur) return null;
        const coinPts = cur.bentCoinFeatPoints ?? 0;
        const normalPts = Math.max(0, (cur.featPoints ?? 0) - coinPts);
        if (normalPts < 1) {
          appliedFeatPoints = null;
          return null;
        }
        const curFeatPts = cur.featPoints ?? 0;
        const nextFeatPoints = won ? curFeatPts + 1 : curFeatPts - 1;
        const nextCoinPts = won ? coinPts + 2 : coinPts;
        const prevEarned = Math.max(cur.totalFeatPointsEarned ?? 0, cur.feats.length);
        const nextEarned = won ? prevEarned + 1 : prevEarned;
        appliedFeatPoints = nextFeatPoints;
        return {
          ...latest,
          characters: {
            ...latest.characters,
            [charId]: {
              ...cur,
              featPoints: nextFeatPoints,
              bentCoinFeatPoints: nextCoinPts,
              totalFeatPointsEarned: nextEarned,
            },
          },
        };
      });
      if (appliedFeatPoints === null) return;
      const msg = won
        ? `${name} 投掷【被掰弯的硬币】出目 ${String(r).padStart(2, '0')} (≤50) 成功！获得 2 点硬币专长点（当前可用 ${appliedFeatPoints}）`
        : `${name} 投掷【被掰弯的硬币】出目 ${String(r).padStart(2, '0')} (>50) 失败！投入的 1 点专长点作废（当前可用 ${appliedFeatPoints}）`;
      setCoinLogs((prev) => [msg, ...prev]);
      await broadcastLog('system', `被掰弯的硬币：${name}`, msg);
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return (
      <div className="panel">
        <p className="muted">正在读取战报数据...</p>
      </div>
    );
  }

  return (
    <div className="panel stack">
      <header className="panel-header">
        <div>
          <h1>战后战报与清算</h1>
          <div className="sub" style={{ fontSize: 11 }}>
            {combat.tier === 'boss' ? '首领战' : combat.tier === 'elite' ? '精英战' : '遭遇战'} · 共 {Math.max(1, combat.round)} 轮
          </div>
        </div>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      <div className="pill-row">
        <button
          type="button"
          className={`btn-xs ${tab === 'report' ? 'accent' : ''}`}
          onClick={() => setTab('report')}
        >
          战报 & 徽章颁奖台 ({evaluated.length})
        </button>
        <button
          type="button"
          className={`btn-xs ${tab === 'settle' ? 'accent' : ''}`}
          onClick={() => setTab('settle')}
        >
          战后 SAN / 伤势清算 ({pcTokensToSettle.length})
        </button>
        {tab === 'report' && (
          <button type="button" className="btn-xs" onClick={() => void handleCopyMarkdown()}>
            复制 Markdown 战报
          </button>
        )}
        {copiedMsg && <span className="mini-tag ok">{copiedMsg}</span>}
      </div>

      {tab === 'report' ? (
        <div className="stack-sm">
          <section className="card">
            <div className="pill-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span className="mini-tag ok">全队总伤害 {totalDamage}</span>
              <span className="mini-tag">治疗/稳心 {totalHeal}</span>
              <span className="mini-tag">摧毁节点 {totalNodes}</span>
              <span className="mini-tag">知识解析 {totalIntel}</span>
            </div>
          </section>

          {evaluated.length === 0 ? (
            <section className="card">
              <div className="muted">本场战斗暂无我方统计数据。</div>
            </section>
          ) : (
            evaluated.map((rep) => {
              const st = rep.stats;
              const pct = Math.max(4, Math.round((st.damageDealt / maxDamage) * 100));
              const isOpen = expandedId === st.tokenId;
              return (
                <section key={st.tokenId} className="card stack-sm">
                  <div className="card-title-row" style={{ flexWrap: 'wrap', gap: 4 }}>
                    <div>
                      <strong>{st.name}</strong>
                      <span className="muted" style={{ marginLeft: 6, fontSize: 11 }}>
                        HP {rep.hp}/{rep.maxHp} · 最高压力 {rep.stressPeak}/{rep.stressMax}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => setExpandedId(isOpen ? null : st.tokenId)}
                    >
                      {isOpen ? '收起明细' : `明细 / 全部徽章(${rep.allBadges.length})`}
                    </button>
                  </div>

                  {/* 横向伤害条 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div
                      style={{
                        flex: 1,
                        height: 12,
                        background: '#e2e8f0',
                        border: '1px solid #94a3b8',
                        position: 'relative',
                      }}
                    >
                      <div
                        style={{
                          width: `${st.damageDealt > 0 ? pct : 0}%`,
                          height: '100%',
                          background: '#2563eb',
                        }}
                      />
                    </div>
                    <span style={{ fontSize: 11.5, minWidth: 74, textAlign: 'right' }}>
                      <strong>{st.damageDealt}</strong> 伤害
                    </span>
                  </div>

                  {/* 精选前 3 枚徽章（喷喷 3 展示制） */}
                  <div className="pill-row" style={{ flexWrap: 'wrap', gap: 4 }}>
                    {rep.featuredBadges.length === 0 ? (
                      <span className="mini-tag">参战纪念</span>
                    ) : (
                      rep.featuredBadges.map((b) => {
                        const sty = BADGE_STYLE[b.tier];
                        return (
                          <span
                            key={b.id}
                            title={b.reason}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              padding: '2px 6px',
                              fontSize: 11,
                              fontWeight: 700,
                              background: sty.bg,
                              border: `1px solid ${sty.border}`,
                              color: sty.color,
                            }}
                          >
                            <span>[{sty.tag}]</span>
                            <span>{b.title}</span>
                          </span>
                        );
                      })
                    )}
                  </div>

                  {isOpen && (
                    <div className="geo-summary" style={{ fontSize: 11.5 }}>
                      <div>
                        <strong>火力：</strong>总伤 {st.damageDealt}
                        {st.maxSingleHit > 0
                          ? `（最高单发 ${st.maxSingleHit}${st.maxSingleHitWeapon ? ` · ${st.maxSingleHitWeapon}` : ''}）`
                          : ''}
                        {rep.hitRatePct !== null ? ` · 命中 ${st.hits}/${st.attacks} (${rep.hitRatePct}%)` : ''}
                        {st.kills > 0 ? ` · 击倒 ${st.kills}` : ''}
                      </div>
                      <div>
                        <strong>生存与战术：</strong>承伤 {st.damageTaken} · 治疗/稳心 {st.healingDone}/{st.stressHealed} · 弱化 {st.debuffsApplied} · 协作 {st.teamAssists}
                      </div>
                      <div>
                        <strong>专项：</strong>破坏机关 {st.nodesDestroyed} · 弱点看破 {st.knowledgeResults} · 移动 {st.gridsMoved} 格 · 耗弹 {st.ammoSpent} · 大成功/极难/大失败 {st.crits}/{st.extremes}/{st.fumbles}
                      </div>
                      {rep.allBadges.length > 0 && (
                        <div style={{ marginTop: 4 }}>
                          <strong>本场全部徽章：</strong>
                          {rep.allBadges.map((b) => `${b.title}(${b.reason})`).join('；')}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      ) : (
        <div className="stack-sm">
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>全员伤势与战后 SAN 清算预览</span>
              {!isGm && <span className="mini-tag">PL 围观模式</span>}
            </div>
            {pcTokensToSettle.length === 0 ? (
              <div className="muted">先攻条上暂无可清算的人类调查员。</div>
            ) : (
              pcTokensToSettle.map((item) => {
                const sanPreview = calcPostCombatSanLoss(item.state);
                const heavyWound = item.state.hp <= Math.floor(item.state.maxHp / 2);
                return (
                  <div
                    key={item.tokenId}
                    style={{
                      borderBottom: '1px solid #cbd5e1',
                      paddingBottom: 6,
                      fontSize: 11.5,
                    }}
                  >
                    <strong>{item.name}</strong> · HP {item.state.hp}/{item.state.maxHp}
                    {heavyWound && <span className="mini-tag danger" style={{ marginLeft: 4 }}>需急救/重伤</span>}
                    <div className="muted">
                      压力峰值 {item.state.stressPeak}/{item.state.stressMax}（{sanPreview.tierLabel}） · 战后 SAN 扣除公式：<strong>{sanPreview.formula}</strong>
                    </div>
                  </div>
                );
              })
            )}

            {isGm && pcTokensToSettle.length > 0 && (
              <div className="pill-row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn-xs accent"
                  disabled={busy}
                  onClick={() => void handleRunFullSettlement(true)}
                >
                  一键掷战后 SAN、清空临时状态并结束战斗
                </button>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={busy}
                  onClick={() => void handleRunFullSettlement(false)}
                >
                  仅清算 SAN 并重置压力
                </button>
              </div>
            )}

            {tab === 'settle' && (
        <section className="card stack-sm">
          <div className="card-title-row">
            <span>战后专长点发放 & 被掰弯的硬币</span>
            <span className="muted">达摩克里斯未落剑自动 +1</span>
          </div>
          {isGm && (
            <div className="form-row">
              <label>存活基础发放</label>
              <input
                type="number"
                min={0}
                max={5}
                style={{ width: 46 }}
                value={grantBasePoints}
                onChange={(e) => setGrantBasePoints(Math.max(0, parseInt(e.target.value, 10) || 0))}
              />
              <button
                type="button"
                className="btn-xs accent"
                disabled={busy || pcTokensToSettle.length === 0}
                onClick={() => void handleGrantFeatPoints()}
              >
                一键发放给存活调查员
              </button>
            </div>
          )}
          <div className="stack-sm">
            {pcTokensToSettle.map((item) => {
              const prof = item.profile ? roster.characters[item.profile.id] : undefined;
              if (!prof) return null;
              const coinPts = prof.bentCoinFeatPoints ?? 0;
              const normalPts = Math.max(0, (prof.featPoints ?? 0) - coinPts);
              const earned = Math.max(prof.totalFeatPointsEarned ?? 0, prof.feats.length);
              const canOpenFeatSelect = isGm || claimedCharIds.includes(prof.id);
              return (
                <div key={item.tokenId} className="form-row" style={{ justifyContent: 'space-between', fontSize: 11.5, flexWrap: 'wrap', gap: 4 }}>
                  <span>
                    <strong>{item.name}</strong> · 可用 {prof.featPoints ?? 0} 点（普通 {normalPts} / 硬币&重训 {coinPts} · 累计 {earned}）
                  </span>
                  <div className="pill-row">
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={busy || normalPts < 1}
                      title="消耗 1 点普通专长点掷 d100（01-50 得 2 点，51-100 作废；硬币/重训点数不可再投）"
                      onClick={() => void handleBentCoinGamble(prof.id, item.name)}
                    >
                      被掰弯的硬币 (1→2)
                    </button>
                    {canOpenFeatSelect && (
                      <button
                        type="button"
                        className={`btn-xs ${!combat.active && (prof.featPoints ?? 0) > 0 ? 'accent' : ''}`}
                        disabled={busy || combat.active}
                        title={
                          combat.active
                            ? '请先点击上方「一键掷战后 SAN、清空临时状态并结束战斗」后再配置或重训专长'
                            : '打开专长配置与免费重训界面（也可稍后在「档案」里随时打开）'
                        }
                        onClick={() =>
                          void openExtensionModal('feat_select', {
                            charId: prof.id,
                            from: 'post_combat',
                          })
                        }
                      >
                        {combat.active
                          ? '专长(战后可用)'
                          : `配置专长(${prof.featPoints ?? 0}点)`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="muted" style={{ fontSize: 11 }}>
            提示：可以现在先不选专长，休整期随时在侧栏「档案 → 专长配置」花点解锁或免费重训；开战后自动锁定禁止切换。
          </div>
          {coinLogs.length > 0 && (
            <div className="geo-summary" style={{ fontSize: 11 }}>
              {coinLogs.slice(0, 4).map((l, idx) => (
                <div key={idx}>{l}</div>
              ))}
            </div>
          )}
        </section>
      )}

      {settleResults.length > 0 && (
              <div className="geo-summary" style={{ fontSize: 11.5, marginTop: 6 }}>
                <strong>清算结果：</strong>
                {settleResults.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
