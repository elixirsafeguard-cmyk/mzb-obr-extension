import { getDefaultEquippedHands } from '../rules/handEquipment';
import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type OpeningScPcRoll,
  type OpeningScSession,
  type RoomBestiaryMetadata,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { createFreshTurnState } from '../rules/constants';
import { applyStressToToken } from '../rules/statusRules';
import {
  getEffectiveScFormula,
  hasRedCircleMechanism,
  parseScFormula,
  rollOpeningScForPc,
  type ScSourceCandidate,
} from '../rules/scRules';
import {
  dedupeInitiativeEntries,
  extractRoomBestiary,
  extractRoomRoster,
  extractSceneCombat,
  patchRoomBestiary,
  patchRoomRoster,
  patchSceneCombat,
  writeTokensCombatBatch,
} from '../obr/storage';
import { syncAllSceneTokensHud } from '../obr/tokenHudRenderer';
import { broadcastLog, broadcastRollRevealSfx, broadcastSfx, sendBroadcast } from '../obr/broadcast';
import { broadcastFocusToken } from '../obr/turnSettlement';
import { emitCrossIframeEvent } from '../obr/crossIframeBridge';
import { openExtensionModal } from '../obr/background';

interface LiveTokenInfo {
  id: string;
  name: string;
  state: TokenCombatMetadata;
}

interface PcRowInfo {
  tokenId: string;
  charId: string;
  name: string;
  profile?: CharacterProfile;
  currentSan: number;
}

export function OpeningScModal() {
  const { playerRole, simulatePcView, claimedCharIds, roster, bestiary, combat, sceneTokens } =
    useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [fallbackTokens, setFallbackTokens] = useState<Record<string, LiveTokenInfo>>({});
  const [fallbackCombat, setFallbackCombat] = useState<SceneCombatMetadata>(combat);
  const [fallbackRoster, setFallbackRoster] = useState<RoomRosterMetadata>(roster);
  const [fallbackBestiary, setFallbackBestiary] = useState<RoomBestiaryMetadata>(bestiary);
  const [loadingLive, setLoadingLive] = useState(true);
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
        const [roomMeta, sceneMeta, items] = await Promise.all([
          OBR.room.getMetadata(),
          OBR.scene.getMetadata(),
          OBR.scene.items.getItems((it: Item) => it.layer === 'CHARACTER'),
        ]);
        if (cancelled) return;
        const map: Record<string, LiveTokenInfo> = {};
        for (const it of items) {
          const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
          if (st && st.version === 1) {
            map[it.id] = { id: it.id, name: it.name || it.id.slice(0, 6), state: st };
          }
        }
        setFallbackTokens(map);
        setFallbackCombat(extractSceneCombat(sceneMeta));
        setFallbackRoster(extractRoomRoster(roomMeta));
        setFallbackBestiary(extractRoomBestiary(roomMeta));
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

  const effectiveTokens = useMemo(() => {
    const merged: Record<string, LiveTokenInfo> = { ...fallbackTokens };
    for (const [id, t] of Object.entries(sceneTokens)) {
      merged[id] = { id: t.id, name: t.name, state: t.state };
    }
    return merged;
  }, [fallbackTokens, sceneTokens]);

  const enemySources = useMemo<ScSourceCandidate[]>(() => {
    const seen = new Set<string>();
    const list: ScSourceCandidate[] = [];
    for (const entry of effectiveCombat.entries) {
      if (entry.hiddenFromPlayers || entry.faction !== 'enemy' || seen.has(entry.charId)) continue;
      seen.add(entry.charId);
      const prof = effectiveRoster.characters[entry.charId];
      if (!prof) continue;
      const formula = getEffectiveScFormula(prof);
      const parsed = parseScFormula(formula);
      list.push({
        charId: prof.id,
        name: prof.name,
        scFormula: formula || '0/1d6',
        maxFailLoss: parsed?.maxFailLoss ?? 6,
        turnsPerRound: prof.turnsPerRound ?? 1,
      });
    }
    return list;
  }, [effectiveCombat.entries, effectiveRoster.characters]);

  const humanPcs = useMemo<PcRowInfo[]>(() => {
    const seen = new Set<string>();
    const list: PcRowInfo[] = [];
    for (const entry of effectiveCombat.entries) {
      if (entry.faction !== 'pc' || seen.has(entry.tokenId)) continue;
      const tok = effectiveTokens[entry.tokenId];
      if (!tok) continue;
      if ((tok.state.extraBadges ?? []).includes('dead')) continue;
      const prof = effectiveRoster.characters[entry.charId];
      if (prof?.kind === 'animal') continue;
      seen.add(entry.tokenId);
      list.push({
        tokenId: entry.tokenId,
        charId: entry.charId,
        name: tok.state.customName ?? prof?.name ?? tok.name,
        profile: prof,
        currentSan: prof?.stats.san ?? tok.state.stressMax ?? 50,
      });
    }
    return list;
  }, [effectiveCombat.entries, effectiveTokens, effectiveRoster.characters]);

  const session: OpeningScSession = useMemo(() => {
    const existing = effectiveCombat.openingScSetup;
    if (existing && existing.active) return existing;
    const firstSrc = enemySources[0];
    return {
      active: true,
      nextRound: 1,
      sourceCharId: firstSrc?.charId ?? 'unknown_sc',
      sourceName: firstSrc?.name ?? '超自然存在',
      scFormula: firstSrc?.scFormula ?? '0/1d6',
      skippedPcTokenIds: [],
      pcRolls: {},
    };
  }, [effectiveCombat.openingScSetup, enemySources]);

  const parsedFormula = useMemo(() => parseScFormula(session.scFormula), [session.scFormula]);
  const skippedSet = useMemo(
    () => new Set(session.skippedPcTokenIds ?? []),
    [session.skippedPcTokenIds]
  );
  const speciesLossMap = useMemo(
    () => effectiveBestiary.entries[session.sourceCharId]?.scLostByPc ?? {},
    [effectiveBestiary.entries, session.sourceCharId]
  );

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  // 一旦 KP 结算并进入战斗轮，所有 PC 端自动关闭开局 SC 窗口；若 KP 正在接力展示首动红圈仇恨研判窗，则不可误关同一 MODAL_ROUTER
  useEffect(() => {
    if (!loadingLive && effectiveCombat.active) {
      if (isGm && effectiveCombat.aggroCheckSetup?.active) return;
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER, { skipRestore: true });
    }
  }, [loadingLive, effectiveCombat.active, effectiveCombat.aggroCheckSetup?.active, isGm]);

  const persistSession = async (nextSession: OpeningScSession) => {
    const saved = await patchSceneCombat((latest) => ({
      ...latest,
      openingScSetup: nextSession,
    }));
    if (saved) setFallbackCombat(saved);
  };

  const handleResetSpeciesCap = async () => {
    if (!isGm || busy || !session.sourceCharId) return;
    setBusy(true);
    try {
      const savedBestiary = await patchRoomBestiary((latest) => {
        const nextEntries = { ...latest.entries };
        const existingEntry = nextEntries[session.sourceCharId];
        if (!existingEntry) return null;
        const cleaned = { ...existingEntry };
        delete cleaned.scLostByPc;
        nextEntries[session.sourceCharId] = cleaned;
        return {
          ...latest,
          entries: nextEntries,
        };
      });
      setFallbackBestiary(savedBestiary);

      const nextSession: OpeningScSession = {
        ...session,
        active: true,
        pcRolls: {},
      };
      await persistSession(nextSession);
    } finally {
      setBusy(false);
    }
  };

  const updateSession = async (patch: Partial<OpeningScSession>, resetRolls = false) => {
    const next: OpeningScSession = {
      ...session,
      ...patch,
      active: true,
      ...(resetRolls ? { pcRolls: {} } : {}),
    };
    await persistSession(next);
  };

  const handleToggleSkipPc = (tokenId: string) => {
    if (!isGm || busy) return;
    const nextSkipped = skippedSet.has(tokenId)
      ? session.skippedPcTokenIds.filter((id) => id !== tokenId)
      : [...session.skippedPcTokenIds, tokenId];
    const nextRolls = { ...session.pcRolls };
    if (!skippedSet.has(tokenId)) {
      delete nextRolls[tokenId];
    }
    void persistSession({
      ...session,
      active: true,
      skippedPcTokenIds: nextSkipped,
      pcRolls: nextRolls,
    });
  };

  const handleRollPcSc = async (pc: PcRowInfo) => {
    const canOperate = isGm || claimedCharIds.includes(pc.charId);
    if (
      !canOperate ||
      busy ||
      !parsedFormula ||
      skippedSet.has(pc.tokenId) ||
      effectiveCombat.active ||
      !effectiveCombat.openingScSetup?.active
    ) {
      return;
    }
    setBusy(true);
    try {
      let shouldClose = false;
      let rolledLevel: string | undefined;
      const updated = await patchSceneCombat((latestCombat) => {
        if (latestCombat.active || !latestCombat.openingScSetup?.active) {
          shouldClose = true;
          return null;
        }
        const latestSession = latestCombat.openingScSetup;
        const priorLost = speciesLossMap[pc.charId] ?? 0;
        const result = rollOpeningScForPc({
          tokenId: pc.tokenId,
          charId: pc.charId,
          currentSan: pc.currentSan,
          formula: latestSession.scFormula,
          priorSpeciesLost: priorLost,
        });
        rolledLevel =
          result.outcome === 'fumble'
            ? 'fumble'
            : result.rollTotal === 1
            ? 'critical'
            : 'regular';
        const nextSession: OpeningScSession = {
          ...latestSession,
          active: true,
          pcRolls: {
            ...latestSession.pcRolls,
            [pc.tokenId]: result,
          },
        };
        return {
          ...latestCombat,
          openingScSetup: nextSession,
        };
      });
      if (shouldClose) {
        void closeScaledModal(POPOVER_IDS.MODAL_ROUTER, { skipRestore: true });
        return;
      }
      if (rolledLevel) {
        void broadcastRollRevealSfx(rolledLevel);
      }
      if (updated) {
        setFallbackCombat(updated);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRollAllRemaining = async () => {
    if (!isGm || busy || !parsedFormula) return;
    void broadcastSfx('dice_roll');
    setBusy(true);
    try {
      const nextRolls: Record<string, OpeningScPcRoll> = { ...session.pcRolls };
      for (const pc of humanPcs) {
        if (skippedSet.has(pc.tokenId) || nextRolls[pc.tokenId]) continue;
        const priorLost = speciesLossMap[pc.charId] ?? 0;
        nextRolls[pc.tokenId] = rollOpeningScForPc({
          tokenId: pc.tokenId,
          charId: pc.charId,
          currentSan: pc.currentSan,
          formula: session.scFormula,
          priorSpeciesLost: priorLost,
        });
      }
      await persistSession({
        ...session,
        active: true,
        pcRolls: nextRolls,
      });
    } finally {
      setBusy(false);
    }
  };

  const unrolledCount = useMemo(
    () =>
      humanPcs.filter((pc) => {
        if (skippedSet.has(pc.tokenId)) return false;
        const prior = speciesLossMap[pc.charId] ?? 0;
        if (parsedFormula && parsedFormula.maxFailLoss > 0 && prior >= parsedFormula.maxFailLoss) {
          return false;
        }
        return !session.pcRolls[pc.tokenId];
      }).length,
    [humanPcs, skippedSet, speciesLossMap, parsedFormula, session.pcRolls]
  );

  const finalizeEnterCombat = async (applyScResults: boolean) => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const [roomMeta, latestItems] = await Promise.all([
        OBR.room.getMetadata(),
        OBR.scene.items.getItems((it: Item) => it.layer === 'CHARACTER'),
      ]);
      const liveRoster = extractRoomRoster(roomMeta);
      const liveBestiary = extractRoomBestiary(roomMeta);

      const latestMap = new Map<string, { name: string; state: TokenCombatMetadata }>();
      for (const it of latestItems) {
        const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (st && st.version === 1) {
          latestMap.set(it.id, { name: it.name || it.id.slice(0, 6), state: st });
        }
      }

      const nextRound = session.nextRound;
      const surprisedSet = new Set(session.surprisedTokenIds ?? []);
      const nextCharacters = { ...liveRoster.characters };
      const nextBestiaryEntries = { ...liveBestiary.entries };
      const curBestEntry = nextBestiaryEntries[session.sourceCharId] ?? { unlockedIds: [] };
      const nextScLostByPc: Record<string, number> = { ...(curBestEntry.scLostByPc ?? {}) };

      let rosterMutated = false;
      let bestiaryMutated = false;
      const scLogs: string[] = [];
      const pendingPrompts: Array<
        | { type: 'PROMPT_THRESHOLD_50'; targetTokenId: string }
        | {
            type: 'PROMPT_OVERLOAD_100';
            targetTokenId: string;
            anomalyId: NonNullable<TokenCombatMetadata['anomalyId']>;
            solidified: boolean;
          }
      > = [];

      const seenTokenIds = new Set<string>();
      const batchUpdates: Array<{
        tokenId: string;
        updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
      }> = [];
      for (const entry of effectiveCombat.entries) {
        if (seenTokenIds.has(entry.tokenId)) continue;
        seenTokenIds.add(entry.tokenId);
        const live = latestMap.get(entry.tokenId);
        if (!live) continue;

        let prof = nextCharacters[live.state.charId];
        const freshTurn = createFreshTurnState(live.state.turn.flatFooted.redCircleLocked);
        if (nextRound === 0 && surprisedSet.has(entry.tokenId)) {
          freshTurn.flatFooted.surprise = true;
        }

        const ensuredHands =
          prof?.kind === 'animal'
            ? { left: null, right: null, initialized: true }
            : live.state.equippedHands?.initialized
            ? live.state.equippedHands
            : getDefaultEquippedHands(prof);
        let nextState: TokenCombatMetadata = {
          ...live.state,
          equippedHands: ensuredHands,
          turn: freshTurn,
        };

        if (entry.faction === 'pc' && prof && prof.kind !== 'animal') {
          const rolled = applyScResults ? session.pcRolls[entry.tokenId] : undefined;
          const sanAfter = rolled ? rolled.sanAfter : prof.stats.san;
          const stressMax = Math.max(1, sanAfter);

          if (rolled && rolled.actualSanLoss > 0) {
            prof = {
              ...prof,
              stats: {
                ...prof.stats,
                san: sanAfter,
              },
            };
            nextCharacters[prof.id] = prof;
            rosterMutated = true;

            nextScLostByPc[prof.id] = (nextScLostByPc[prof.id] ?? 0) + rolled.actualSanLoss;
            bestiaryMutated = true;
          }

          const baseStressState: TokenCombatMetadata = {
            ...nextState,
            stress: 0,
            stressMax,
            stressPeak: 0,
            thresholdTriggered: false,
            overloadTriggered: false,
            anomalyId: undefined,
            anomalyRoundsElapsed: 0,
          };

          if (rolled && rolled.initialStress > 0) {
            const sr = applyStressToToken(baseStressState, prof, rolled.initialStress);
            nextState = sr.nextToken;
            if (sr.triggeredOverload100 && sr.overloadAnomaly) {
              pendingPrompts.push({
                type: 'PROMPT_OVERLOAD_100',
                targetTokenId: entry.tokenId,
                anomalyId: sr.overloadAnomaly.id,
                solidified: sr.solidifiedUsed,
              });
            } else if (sr.triggeredThreshold50) {
              pendingPrompts.push({
                type: 'PROMPT_THRESHOLD_50',
                targetTokenId: entry.tokenId,
              });
            }
          } else {
            nextState = baseStressState;
          }

          if (applyScResults) {
            const pcName = live.state.customName ?? prof.name ?? live.name;
            if (skippedSet.has(entry.tokenId)) {
              scLogs.push(`${pcName}[免检定]`);
            } else if (rolled) {
              scLogs.push(
                `${pcName}(-${rolled.actualSanLoss}SAN→${sanAfter}, 初始压力 ${rolled.initialStress}/${stressMax})`
              );
            } else {
              scLogs.push(`${pcName}[未投/无压力]`);
            }
          }
        }

        const finalState = nextState;
        batchUpdates.push({ tokenId: entry.tokenId, updater: () => finalState });
      }

      await writeTokensCombatBatch(batchUpdates);

      let savedRosterForHud = { ...liveRoster, characters: nextCharacters };
      if (rosterMutated) {
        savedRosterForHud = await patchRoomRoster((latest) => ({
          ...latest,
          characters: {
            ...latest.characters,
            ...nextCharacters,
          },
        }));
      }
      let savedBestiaryForHud = { ...liveBestiary, entries: nextBestiaryEntries };
      if (bestiaryMutated) {
        nextBestiaryEntries[session.sourceCharId] = {
          ...curBestEntry,
          scLostByPc: nextScLostByPc,
        };
        savedBestiaryForHud = await patchRoomBestiary((latest) => {
          const latestCur = latest.entries[session.sourceCharId] ?? curBestEntry;
          return {
            ...latest,
            entries: {
              ...latest.entries,
              [session.sourceCharId]: {
                ...latestCur,
                scLostByPc: {
                  ...(latestCur.scLostByPc ?? {}),
                  ...nextScLostByPc,
                },
              },
            },
          };
        });
      }

      const updatedEntries = dedupeInitiativeEntries(
        effectiveCombat.entries
          .filter((entry) => latestMap.has(entry.tokenId))
          .map((entry) => ({
            ...entry,
            actedInSurprise: nextRound === 0 ? surprisedSet.has(entry.tokenId) : false,
          }))
      );

      let firstIdx =
        typeof session.firstActiveIdx === 'number' ? session.firstActiveIdx : 0;
      if (nextRound === 0) {
        const found = updatedEntries.findIndex((e) => !e.hiddenFromPlayers && !e.actedInSurprise);
        firstIdx = found >= 0 ? found : Math.max(0, updatedEntries.findIndex((e) => !e.hiddenFromPlayers));
      } else if (
        firstIdx < 0 ||
        firstIdx >= updatedEntries.length ||
        updatedEntries[firstIdx]?.hiddenFromPlayers
      ) {
        firstIdx = Math.max(0, updatedEntries.findIndex((e) => !e.hiddenFromPlayers));
      }

      const firstEntry = updatedEntries[firstIdx];
      const firstLive = firstEntry ? latestMap.get(firstEntry.tokenId) : undefined;
      const firstProf = firstEntry ? nextCharacters[firstEntry.charId] : undefined;
      const firstName =
        firstLive?.state.customName ?? firstProf?.name ?? firstLive?.name ?? '首动单位';
      const firstIsRedCircleEnemy = Boolean(
        firstEntry &&
          firstEntry.faction === 'enemy' &&
          hasRedCircleMechanism(firstProf) &&
          (!firstLive || firstLive.state.hp > 0)
      );
      const initialAggroCheck =
        firstIsRedCircleEnemy && firstEntry
          ? {
              active: true,
              monsterTokenId: firstEntry.tokenId,
              monsterCharId: firstEntry.charId,
              monsterName: firstName,
              round: nextRound,
              sinceTs: 0,
            }
          : undefined;

      await patchSceneCombat((latest) => ({
        ...latest,
        active: true,
        round: nextRound,
        activeIndex: firstIdx,
        entries: updatedEntries,
        surpriseSetup: undefined,
        openingScSetup: undefined,
        aggroEvents: [],
        combatStats: {},
        aggroCursorByMonster:
          firstIsRedCircleEnemy && firstEntry ? { [firstEntry.tokenId]: Date.now() } : {},
        aggroCheckSetup: initialAggroCheck,
      }));
      await syncAllSceneTokensHud({
        combatActive: true,
        combatRound: nextRound,
        roster: savedRosterForHud,
        bestiary: savedBestiaryForHud,
      });

      if (firstEntry) {
        await broadcastFocusToken(firstEntry.tokenId, firstName);
      }

      for (const p of pendingPrompts) {
        if (p.type === 'PROMPT_THRESHOLD_50') {
          await sendBroadcast({
            type: 'PROMPT_THRESHOLD_50',
            targetTokenId: p.targetTokenId,
            options: ['deafened', 'dazzled', 'nauseated', 'exhausted'],
          });
        } else {
          await sendBroadcast({
            type: 'PROMPT_OVERLOAD_100',
            targetTokenId: p.targetTokenId,
            anomalyId: p.anomalyId,
            solidified: p.solidified,
          });
        }
      }

      const detailParts: string[] = [];
      if (applyScResults) {
        detailParts.push(
          `开局 SC【${session.sourceName} ${session.scFormula}】：${scLogs.join('；') || '无'}`
        );
      } else {
        detailParts.push('已跳过开局 SC 检定，按当前 SAN 重置压力上限');
      }
      if (session.surpriseSummary) {
        detailParts.push(session.surpriseSummary);
      }

      await broadcastLog(
        'turn',
        nextRound === 0
          ? '══ 开局 SC 结算完毕 · 进入突袭轮 ══'
          : '══ 开局 SC 结算完毕 · 第 1 战斗轮正式开始 ══',
        detailParts.join(' | ')
      );
      if (firstIsRedCircleEnemy && firstEntry) {
        try {
          const myId = await OBR.player.getId();
          await emitCrossIframeEvent({
            type: 'OPEN_AGGRO_MODAL',
            eventId: `agg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            monsterTokenId: firstEntry.tokenId,
            senderId: myId,
          });
        } catch {
          // ignore
        }
        await openExtensionModal('aggro_check', { monsterTokenId: firstEntry.tokenId });
        return;
      }
      closeModal();
    } catch (err) {
      await OBR.notification
        .show(
          `结算开局 SC 请求繁忙或网络波动：${
            err instanceof Error ? err.message : '请稍后重试'
          }`,
          'ERROR'
        )
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>
          {isGm
            ? '开局理智检定 SC（KP 总览）'
            : '开局理智检定 SC（自动扣 SAN 与初始压力）'}
        </h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {loadingLive && humanPcs.length === 0 ? (
        <p className="muted">正在读取调查员理智值与怪物档案...</p>
      ) : (
        <div className="stack" style={{ flex: 1, overflowY: 'auto' }}>
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>1. SC 源头与规则换算</span>
              <div className="form-row" style={{ gap: 6 }}>
                <span className="mini-tag">
                  {parsedFormula
                    ? `同类累计封顶：${parsedFormula.maxFailLoss} 点`
                    : '表达式格式应为 成功/失败'}
                </span>
                {isGm && (
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={busy || !session.sourceCharId}
                    title="清空当前源头对参战调查员的同类累计掉 SAN 记录，并清空本轮已投 SC 结果"
                    onClick={() => void handleResetSpeciesCap()}
                  >
                    重置同类上限
                  </button>
                )}
              </div>
            </div>

            {isGm ? (
              <div className="form-row" style={{ flexWrap: 'wrap' }}>
                <label>检定源头</label>
                <select
                  value={session.sourceCharId}
                  disabled={busy}
                  onChange={(e) => {
                    const picked = enemySources.find((x) => x.charId === e.target.value);
                    if (picked) {
                      void updateSession(
                        {
                          sourceCharId: picked.charId,
                          sourceName: picked.name,
                          scFormula: picked.scFormula,
                        },
                        true
                      );
                    }
                  }}
                  style={{ flex: 1, minWidth: 130 }}
                >
                  {enemySources.map((src) => (
                    <option key={src.charId} value={src.charId}>
                      {src.name} ({src.scFormula})
                    </option>
                  ))}
                </select>
                <label>SC 表达式</label>
                <input
                  value={session.scFormula}
                  disabled={busy}
                  style={{ width: 100 }}
                  onChange={(e) => void updateSession({ scFormula: e.target.value }, true)}
                />
              </div>
            ) : (
              <div>
                <strong>检定对象：{session.sourceName}</strong>（SC {session.scFormula}）
              </div>
            )}

            <div className="muted" style={{ fontSize: 11 }}>
              规则换算：扣除永久 SAN 后，剩余实际 SAN 直接作为本战压力上限；检定成功初始压力记 0；失败或大失败（大失败扣满额）将本次实扣 SAN 翻倍计入初始压力；对同类生物累计扣 SAN 不超过失败项最大值。
            </div>
          </section>

          <section className="card stack-sm">
            <div className="card-title-row">
              <span>2. 调查员 SC 投掷（{humanPcs.length} 名）</span>
              {isGm && (
                <button
                  type="button"
                  className="btn-xs accent"
                  disabled={busy || !parsedFormula || unrolledCount === 0}
                  onClick={() => void handleRollAllRemaining()}
                >
                  一键代投剩余 ({unrolledCount})
                </button>
              )}
            </div>

            {humanPcs.length === 0 ? (
              <div className="muted">先攻条中暂无需要过 SC 的人类调查员。</div>
            ) : (
              <div className="stack-sm">
                {humanPcs.map((pc) => {
                  const skipped = skippedSet.has(pc.tokenId);
                  const priorLost = speciesLossMap[pc.charId] ?? 0;
                  const maxCap = parsedFormula?.maxFailLoss ?? 0;
                  const immuneByCap = Boolean(parsedFormula && maxCap > 0 && priorLost >= maxCap);
                  const rec = session.pcRolls[pc.tokenId];
                  const mine = claimedCharIds.includes(pc.charId);
                  const canRoll = (isGm || mine) && !skipped && !immuneByCap && !rec && Boolean(parsedFormula) && !effectiveCombat.active && Boolean(effectiveCombat.openingScSetup?.active);
                  const hitOverload = Boolean(rec && rec.initialStress >= rec.stressMaxAfter);
                  const hitThreshold = Boolean(
                    rec && !hitOverload && rec.initialStress >= Math.floor(rec.stressMaxAfter / 2)
                  );

                  return (
                    <div
                      key={pc.tokenId}
                      style={{
                        border: '1px solid #808080',
                        padding: '5px 7px',
                        background: skipped
                          ? '#eaeaea'
                          : rec
                          ? rec.outcome === 'fail' || rec.outcome === 'fumble'
                            ? '#fdf0ee'
                            : '#eef8ef'
                          : '#f4f4f4',
                      }}
                    >
                      <div
                        className="form-row"
                        style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                      >
                        <div>
                          <strong>
                            {pc.name}
                            {!isGm && mine ? ' [你的角色]' : ''}
                          </strong>
                          <span className="muted" style={{ marginLeft: 6 }}>SAN {pc.currentSan}</span>
                          {maxCap > 0 && (
                            <span className="muted" style={{ marginLeft: 6, fontSize: 11 }}>
                              同类累计掉 SAN {priorLost}/{maxCap}
                            </span>
                          )}
                          {skipped && <span className="mini-tag" style={{ marginLeft: 4 }}>[免检定]</span>}
                          {!skipped && immuneByCap && (
                            <span className="mini-tag ok" style={{ marginLeft: 4 }}>[已达上限免疫]</span>
                          )}
                          {hitOverload && (
                            <span className="mini-tag red" style={{ marginLeft: 4 }}>[开局过载 100%]</span>
                          )}
                          {hitThreshold && (
                            <span className="mini-tag warn" style={{ marginLeft: 4 }}>[开局压力过半 50%]</span>
                          )}
                        </div>

                        <div className="pill-row">
                          {canRoll && (
                            <button
                              type="button"
                              className="btn-xs accent"
                              disabled={busy}
                              onClick={() => void handleRollPcSc(pc)}
                            >
                              投掷 SC ({pc.currentSan})
                            </button>
                          )}
                          {isGm && !immuneByCap && (
                            <button
                              type="button"
                              className="btn-xs"
                              disabled={busy}
                              onClick={() => handleToggleSkipPc(pc.tokenId)}
                            >
                              {skipped ? '恢复检定' : '免检定'}
                            </button>
                          )}
                        </div>
                      </div>

                      {rec && (
                        <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                          {rec.summary}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card stack-sm">
            {isGm ? (
              <div className="btn-grid">
                <button
                  type="button"
                  className="accent"
                  disabled={busy}
                  onClick={() => void finalizeEnterCombat(true)}
                >
                  {session.nextRound === 0
                    ? '结算扣 SAN 与压力 · 进入突袭轮'
                    : '结算扣 SAN 与压力 · 进入第 1 战斗轮'}
                </button>
                {(unrolledCount) > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void finalizeEnterCombat(false)}
                  >
                    无需 SC · 直接开战
                  </button>
                )}
              </div>
            ) : (
              <div className="muted">
                完成你角色的 SC 投掷后，等待 KP 统一结算扣 SAN 与初始压力即可进入战斗。
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
