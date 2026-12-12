import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type SceneCombatMetadata,
  type SurpriseAmbushRoll,
  type SurpriseBenchmarkMode,
  type SurpriseCheckSession,
  type SurpriseDefenderRoll,
  type SurpriseEnvMode,
  type SurpriseFixedDiff,
  type TokenCombatMetadata,
} from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { createFreshTurnState } from '../rules/constants';
import { getAnimalOwnerCharId, getDefaultEquippedHands } from '../rules/handEquipment';
import {
  formatRollSummary,
  isSuccessLevel,
  rollCoCCheck,
  successLevelLabel,
} from '../rules/diceEngine';
import {
  compareSurpriseOpposed,
  createInitialSurpriseSession,
  decideSurpriseOutcome,
  evaluateSurpriseSkillModifier,
  getUnitStealthValue,
  pickLowestStealthAmbusher,
  SURPRISE_BENCHMARK_LABELS,
  SURPRISE_ENV_LABELS,
  SURPRISE_FIXED_DIFF_LABELS,
  type SurpriseUnitInfo,
} from '../rules/surpriseRules';
import {
  dedupeInitiativeEntries,
  extractRoomRoster,
  extractSceneCombat,
  patchSceneCombat,
  writeTokensCombatBatch,
} from '../obr/storage';
import { syncAllSceneTokensHud } from '../obr/tokenHudRenderer';
import { broadcastLog, broadcastSfx } from '../obr/broadcast';
import { broadcastFocusToken } from '../obr/turnSettlement';
import { emitCrossIframeEvent } from '../obr/crossIframeBridge';
import { openExtensionModal } from '../obr/background';
import { createInitialOpeningScSession, getEffectiveScFormula, parseScFormula, pickPrimaryScSource, type ScSourceCandidate } from '../rules/scRules';

interface LiveTokenInfo {
  id: string;
  name: string;
  state: TokenCombatMetadata;
}

export function SurpriseCheckModal() {
  const { playerRole, simulatePcView, claimedCharIds, roster, combat, sceneTokens } =
    useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [fallbackTokens, setFallbackTokens] = useState<Record<string, LiveTokenInfo>>({});
  const [fallbackCombat, setFallbackCombat] = useState<SceneCombatMetadata>(combat);
  const [fallbackRoster, setFallbackRoster] = useState(roster);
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
  const effectiveTokens = useMemo(() => {
    const merged: Record<string, LiveTokenInfo> = { ...fallbackTokens };
    for (const [id, t] of Object.entries(sceneTokens)) {
      merged[id] = { id: t.id, name: t.name, state: t.state };
    }
    return merged;
  }, [fallbackTokens, sceneTokens]);

  // 按 tokenId 去重（兼容多动首领）
  const uniqueUnits = useMemo<SurpriseUnitInfo[]>(() => {
    const seen = new Set<string>();
    const list: SurpriseUnitInfo[] = [];
    for (const entry of effectiveCombat.entries) {
      if (seen.has(entry.tokenId)) continue;
      const tok = effectiveTokens[entry.tokenId];
      if (!tok) continue;
      seen.add(entry.tokenId);
      const prof = effectiveRoster.characters[entry.charId];
      list.push({
        tokenId: entry.tokenId,
        charId: entry.charId,
        name: tok.state.customName ?? prof?.name ?? tok.name,
        faction: entry.faction,
        profile: prof,
      });
    }
    return list;
  }, [effectiveCombat.entries, effectiveTokens, effectiveRoster.characters]);

  const session: SurpriseCheckSession = useMemo(() => {
    const existing = effectiveCombat.surpriseSetup;
    if (existing && existing.active) return existing;
    return createInitialSurpriseSession(uniqueUnits);
  }, [effectiveCombat.surpriseSetup, uniqueUnits]);

  const ambusherSet = useMemo(
    () => new Set(session.ambusherTokenIds),
    [session.ambusherTokenIds]
  );
  const ambushers = useMemo(
    () => uniqueUnits.filter((u) => ambusherSet.has(u.tokenId)),
    [uniqueUnits, ambusherSet]
  );
  const defenders = useMemo(
    () => uniqueUnits.filter((u) => !ambusherSet.has(u.tokenId)),
    [uniqueUnits, ambusherSet]
  );

  const lowestStealthInfo = useMemo(
    () => pickLowestStealthAmbusher(ambushers),
    [ambushers]
  );

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  useEffect(() => {
    if (!loadingLive && effectiveCombat.active) {
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER, { skipRestore: true });
    }
  }, [loadingLive, effectiveCombat.active]);

  const persistSession = async (nextSession: SurpriseCheckSession) => {
    const updated = await patchSceneCombat((latest) => ({
      ...latest,
      surpriseSetup: nextSession,
    }));
    if (updated) {
      setFallbackCombat(updated);
    }
  };

  const updateSession = async (
    patch: Partial<SurpriseCheckSession>,
    resetRolls = false
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await patchSceneCombat((latest) => {
        const base = latest.surpriseSetup?.active ? latest.surpriseSetup : session;
        return {
          ...latest,
          surpriseSetup: {
            ...base,
            ...patch,
            active: true,
            ...(resetRolls ? { ambushRoll: undefined, defenderRolls: {} } : {}),
          },
        };
      });
      if (updated) {
        setFallbackCombat(updated);
      }
    } finally {
      setBusy(false);
    }
  };

  const canControlUnit = (unit: SurpriseUnitInfo): boolean => {
    if (isGm) return true;
    if (claimedCharIds.includes(unit.charId)) return true;
    const ownerCharId = getAnimalOwnerCharId(unit.profile);
    return Boolean(ownerCharId && claimedCharIds.includes(ownerCharId));
  };

  const handleToggleAmbusher = (tokenId: string) => {
    if (!isGm || busy) return;
    const nextIds = ambusherSet.has(tokenId)
      ? session.ambusherTokenIds.filter((id) => id !== tokenId)
      : [...session.ambusherTokenIds, tokenId];
    const nextLeader = nextIds.includes(session.leaderTokenId ?? '')
      ? session.leaderTokenId
      : nextIds[0];
    void updateSession({ ambusherTokenIds: nextIds, leaderTokenId: nextLeader }, true);
  };

  const handlePresetAmbushers = (mode: 'enemy' | 'pc' | 'none') => {
    if (!isGm || busy) return;
    const nextIds =
      mode === 'none'
        ? []
        : uniqueUnits.filter((u) => u.faction === mode).map((u) => u.tokenId);
    void updateSession(
      {
        ambusherTokenIds: nextIds,
        leaderTokenId: nextIds[0],
        ...(mode === 'none' ? { benchmarkMode: 'fixed_difficulty' as const } : {}),
      },
      true
    );
  };

  const handleRollAmbushBenchmark = async () => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      let nextAmbushRoll: SurpriseAmbushRoll;
      if (session.benchmarkMode === 'fixed_difficulty') {
        const diff = session.fixedDifficulty;
        nextAmbushRoll = {
          mode: 'fixed_difficulty',
          fixedDifficulty: diff,
          bonusDice: 0,
          penaltyDice: 0,
          level: diff,
          summary: `固定难度：${SURPRISE_FIXED_DIFF_LABELS[diff]}`,
          ambushFailedExposed: false,
        };
      } else {
        let targetUnit: SurpriseUnitInfo | undefined;
        if (session.benchmarkMode === 'leader_stealth') {
          targetUnit =
            ambushers.find((u) => u.tokenId === session.leaderTokenId) ?? ambushers[0];
        } else {
          targetUnit = lowestStealthInfo?.unit ?? ambushers[0];
        }
        if (!targetUnit) {
          await OBR.notification.show('请先至少勾选 1 名埋伏方单位，或改用固定环境难度', 'WARNING');
          return;
        }
        const skillVal = getUnitStealthValue(targetUnit.profile);
        const r = rollCoCCheck({
          target: skillVal,
          bonusDice: session.ambushBonusDice,
          penaltyDice: session.ambushPenaltyDice,
        });
        void broadcastSfx(
          r.level === 'critical'
            ? 'roll_crit'
            : r.level === 'fumble'
            ? 'roll_fumble'
            : 'dice_roll'
        );
        const exposed = !isSuccessLevel(r.level) && session.bothFailCancelsAmbush;
        nextAmbushRoll = {
          mode: session.benchmarkMode,
          skillValue: skillVal,
          leaderName: targetUnit.name,
          bonusDice: session.ambushBonusDice,
          penaltyDice: session.ambushPenaltyDice,
          rollTotal: r.total,
          level: r.level,
          summary: `${targetUnit.name} 潜行(${skillVal})：${formatRollSummary(r)}`,
          ambushFailedExposed: exposed,
        };
      }

      const updated = await patchSceneCombat((latest) => {
        const base = latest.surpriseSetup?.active ? latest.surpriseSetup : session;
        return {
          ...latest,
          surpriseSetup: {
            ...base,
            active: true,
            ambushRoll: nextAmbushRoll,
            defenderRolls: {},
          },
        };
      });
      if (updated) {
        setFallbackCombat(updated);
      }
    } finally {
      setBusy(false);
    }
  };

  const computeDefenderRoll = (
    unit: SurpriseUnitInfo,
    skill: 'spot_hidden' | 'listen',
    ambushRoll: SurpriseAmbushRoll
  ): SurpriseDefenderRoll => {
    const mod = evaluateSurpriseSkillModifier(session.envMode, skill, unit.profile);
    const r = rollCoCCheck({
      target: mod.skillValue,
      bonusDice: mod.bonusDice,
      penaltyDice: mod.penaltyDice,
    });
    const cmp = compareSurpriseOpposed({
      defenderLevel: r.level,
      defenderSkillValue: mod.skillValue,
      ambushRoll,
      bothFailCancelsAmbush: session.bothFailCancelsAmbush,
    });
    const skillLabel = skill === 'spot_hidden' ? '侦查' : '聆听';
    const modTxt = mod.notes.length > 0 ? ` [${mod.notes.join('、')}]` : '';
    return {
      tokenId: unit.tokenId,
      charId: unit.charId,
      skill,
      skillValue: mod.skillValue,
      bonusDice: mod.bonusDice,
      penaltyDice: mod.penaltyDice,
      rollTotal: r.total,
      level: r.level,
      summary: `${skillLabel}(${mod.skillValue})${modTxt}：出目 ${String(r.total).padStart(2, '0')} [${successLevelLabel(r.level)}]`,
      aware: cmp.aware,
      reason: cmp.reason,
    };
  };

  const handleDefenderRoll = async (
    unit: SurpriseUnitInfo,
    skill: 'spot_hidden' | 'listen'
  ) => {
    if (!session.ambushRoll || busy || !canControlUnit(unit)) return;
    setBusy(true);
    try {
      let singleRolledLevel: string | undefined;
      const updated = await patchSceneCombat((latest) => {
        const latestSession = latest.surpriseSetup ?? session;
        const latestAmbush = latestSession.ambushRoll ?? session.ambushRoll;
        if (!latestAmbush) return null;
        const rolled = computeDefenderRoll(unit, skill, latestAmbush);
        singleRolledLevel = rolled.level;
        return {
          ...latest,
          surpriseSetup: {
            ...latestSession,
            active: true,
            defenderRolls: {
              ...latestSession.defenderRolls,
              [unit.tokenId]: rolled,
            },
          },
        };
      });
      if (singleRolledLevel) {
        void broadcastSfx(
          singleRolledLevel === 'critical'
            ? 'roll_crit'
            : singleRolledLevel === 'fumble'
            ? 'roll_fumble'
            : 'dice_roll'
        );
      }
      if (updated) {
        setFallbackCombat(updated);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRollAllRemainingDefenders = async () => {
    if (!isGm || !session.ambushRoll || busy) return;
    void broadcastSfx('dice_roll');
    setBusy(true);
    try {
      const nextRolls: Record<string, SurpriseDefenderRoll> = { ...session.defenderRolls };
      for (const u of defenders) {
        if (nextRolls[u.tokenId]) continue;
        const spotMod = evaluateSurpriseSkillModifier(session.envMode, 'spot_hidden', u.profile);
        const listenMod = evaluateSurpriseSkillModifier(session.envMode, 'listen', u.profile);
        const spotScore = spotMod.skillValue + (spotMod.bonusDice - spotMod.penaltyDice) * 15;
        const listenScore = listenMod.skillValue + (listenMod.bonusDice - listenMod.penaltyDice) * 15;
        const autoSkill: 'spot_hidden' | 'listen' =
          listenScore > spotScore ? 'listen' : 'spot_hidden';
        nextRolls[u.tokenId] = computeDefenderRoll(u, autoSkill, session.ambushRoll);
      }
      await persistSession({
        ...session,
        active: true,
        defenderRolls: nextRolls,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleManualAware = async (unit: SurpriseUnitInfo) => {
    if (!isGm || busy) return;
    const cur = session.defenderRolls[unit.tokenId];
    const nextAware = cur ? !cur.aware : true;
    const nextRoll: SurpriseDefenderRoll = cur
      ? {
          ...cur,
          aware: nextAware,
          manualOverride: true,
          reason: nextAware ? 'KP 手动裁定：已察觉危险' : 'KP 手动裁定：陷入突袭措手不及',
        }
      : {
          tokenId: unit.tokenId,
          charId: unit.charId,
          skill: 'spot_hidden',
          skillValue: unit.profile?.skills.spot_hidden ?? 25,
          bonusDice: 0,
          penaltyDice: 0,
          rollTotal: 0,
          level: nextAware ? 'regular' : 'fail',
          summary: 'KP 手动裁定（未投骰）',
          aware: nextAware,
          reason: nextAware ? 'KP 手动裁定：已察觉危险' : 'KP 手动裁定：陷入突袭措手不及',
          manualOverride: true,
        };
    await persistSession({
      ...session,
      active: true,
      defenderRolls: {
        ...session.defenderRolls,
        [unit.tokenId]: nextRoll,
      },
    });
  };

  const outcomePreview = useMemo(() => {
    const awareIds = defenders
      .filter((u) => {
        if (session.ambushRoll?.ambushFailedExposed) return true;
        return Boolean(session.defenderRolls[u.tokenId]?.aware);
      })
      .map((u) => u.tokenId);
    return decideSurpriseOutcome({
      allTokenIds: uniqueUnits.map((u) => u.tokenId),
      ambusherTokenIds: session.ambusherTokenIds,
      awareDefenderTokenIds: awareIds,
      ambushExposed: Boolean(session.ambushRoll?.ambushFailedExposed),
    });
  }, [uniqueUnits, defenders, session]);

  const unrolledDefenderCount = useMemo(
    () =>
      session.ambushRoll?.ambushFailedExposed
        ? 0
        : defenders.filter((u) => !session.defenderRolls[u.tokenId]).length,
    [defenders, session]
  );

  const handleConfirmEnterCombat = async () => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      const latestItems = await OBR.scene.items.getItems((it: Item) => it.layer === 'CHARACTER');
      const latestMap = new Map<string, { name: string; state: TokenCombatMetadata }>();
      for (const it of latestItems) {
        const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (st && st.version === 1) {
          latestMap.set(it.id, { name: it.name || it.id.slice(0, 6), state: st });
        }
      }

      const nextRound = outcomePreview.shouldSkipSurpriseRound ? 1 : 0;
      const surprisedSet = new Set(outcomePreview.surprisedTokenIds);

      const batchUpdates: Array<{
        tokenId: string;
        updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
      }> = [];
      for (const unit of uniqueUnits) {
        const live = latestMap.get(unit.tokenId);
        if (!live) continue;
        const prof: CharacterProfile | undefined = effectiveRoster.characters[live.state.charId];
        const freshTurn = createFreshTurnState(live.state.turn.flatFooted.redCircleLocked);
        if (nextRound === 0 && surprisedSet.has(unit.tokenId)) {
          freshTurn.flatFooted.surprise = true;
        }
        const ensuredHands =
          prof?.kind === 'animal'
            ? { left: null, right: null, initialized: true }
            : live.state.equippedHands?.initialized
            ? live.state.equippedHands
            : getDefaultEquippedHands(prof);
        const nextState: TokenCombatMetadata = {
          ...live.state,
          equippedHands: ensuredHands,
          turn: freshTurn,
        };
        batchUpdates.push({ tokenId: unit.tokenId, updater: () => nextState });
      }
      await writeTokensCombatBatch(batchUpdates);

      const updatedEntries = dedupeInitiativeEntries(
        effectiveCombat.entries.map((entry) => ({
          ...entry,
          actedInSurprise: nextRound === 0 ? surprisedSet.has(entry.tokenId) : false,
        }))
      );

      let firstActiveIdx = Math.max(0, updatedEntries.findIndex((e) => !e.hiddenFromPlayers));
      if (nextRound === 0) {
        const found = updatedEntries.findIndex((e) => !e.hiddenFromPlayers && !e.actedInSurprise);
        firstActiveIdx = found >= 0 ? found : firstActiveIdx;
      }

      // 若场上有需过 SC 的可见敌人与人类调查员，先衔接开局 SC 结算窗再正式开战
      const scCandidates: ScSourceCandidate[] = [];
      const seenScChars = new Set<string>();
      let hasHumanPc = false;
      for (const entry of updatedEntries) {
        if (entry.hiddenFromPlayers) continue;
        const prof = effectiveRoster.characters[entry.charId];
        if (entry.faction === 'pc' && prof?.kind !== 'animal') hasHumanPc = true;
        if (entry.faction === 'enemy' && prof && !seenScChars.has(prof.id)) {
          seenScChars.add(prof.id);
          const f = getEffectiveScFormula(prof);
          const parsed = parseScFormula(f);
          if (parsed) {
            scCandidates.push({
              charId: prof.id,
              name: prof.name,
              scFormula: parsed.raw,
              maxFailLoss: parsed.maxFailLoss,
              turnsPerRound: prof.turnsPerRound ?? 1,
            });
          }
        }
      }
      const primarySc = hasHumanPc ? pickPrimaryScSource(scCandidates) : null;
      if (primarySc) {
        const surpSummary = outcomePreview.shouldSkipSurpriseRound
          ? '突袭流产（全员察觉，将直接进入第 1 常规轮）'
          : `突袭轮已定（可行动 ${outcomePreview.activeTokenIds.length} 名 / 措手跳过 ${outcomePreview.surprisedTokenIds.length} 名）`;
        const openingScSetup = createInitialOpeningScSession({
          source: primarySc,
          nextRound: nextRound as 0 | 1,
          surprisedTokenIds: outcomePreview.surprisedTokenIds,
          firstActiveIdx,
          surpriseSummary: surpSummary,
        });
        const cleanEntriesForSc = updatedEntries.filter((e) => latestMap.has(e.tokenId));
        const safeScFirstIdx =
          nextRound === 0
            ? Math.max(0, cleanEntriesForSc.findIndex((e) => !e.actedInSurprise))
            : 0;
        await patchSceneCombat((latest) => ({
          ...latest,
          active: false,
          round: nextRound,
          activeIndex: safeScFirstIdx,
          entries: cleanEntriesForSc,
          surpriseSetup: undefined,
          openingScSetup: { ...openingScSetup, firstActiveIdx: safeScFirstIdx },
        }));
        await broadcastLog(
          'system',
          '突袭察觉对抗完成 · 进入开局 SC 检定',
          `${surpSummary}｜需过 SC：【${primarySc.name}】(${primarySc.scFormula})`
        );
        try {
          const myId = await OBR.player.getId();
          await emitCrossIframeEvent({
            type: 'OPEN_SC_MODAL',
            eventId: `sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            senderId: myId,
          });
        } catch {
          // ignore
        }
        await openExtensionModal('opening_sc', {});
        return;
      }

      const cleanEntries = updatedEntries.filter((e) => latestMap.has(e.tokenId));
      const safeFirstIdx =
        nextRound === 0
          ? Math.max(0, cleanEntries.findIndex((e) => !e.actedInSurprise))
          : 0;
      await patchSceneCombat((latest) => ({
        ...latest,
        active: true,
        round: nextRound,
        activeIndex: safeFirstIdx,
        entries: cleanEntries,
        surpriseSetup: undefined,
        openingScSetup: undefined,
      }));
      await syncAllSceneTokensHud({ combatActive: true, combatRound: nextRound });

      const firstEntry = cleanEntries[safeFirstIdx];
      if (firstEntry) {
        const firstLive = latestMap.get(firstEntry.tokenId);
        const firstName =
          firstLive?.state.customName ??
          effectiveRoster.characters[firstEntry.charId]?.name ??
          firstLive?.name;
        await broadcastFocusToken(firstEntry.tokenId, firstName);
      }

      const detailLines: string[] = [];
      if (session.ambushRoll) {
        detailLines.push(`埋伏基准：${session.ambushRoll.summary}`);
      }
      const defLogs = defenders.map((u) => {
        const r = session.defenderRolls[u.tokenId];
        const tag = surprisedSet.has(u.tokenId) ? '[措手不及]' : '[察觉]';
        return r ? `${u.name}${tag}(${r.summary})` : `${u.name}${tag}`;
      });
      if (defLogs.length > 0) {
        detailLines.push(`察觉对抗：${defLogs.join('；')}`);
      }
      if (outcomePreview.shouldSkipSurpriseRound) {
        detailLines.push('突袭流产：全员已察觉危险，跳过突袭轮直接进入第 1 常规战斗轮。');
      } else {
        const activeNames = uniqueUnits
          .filter((u) => !surprisedSet.has(u.tokenId))
          .map((u) => u.name);
        const surprisedNames = uniqueUnits
          .filter((u) => surprisedSet.has(u.tokenId))
          .map((u) => u.name);
        detailLines.push(`突袭轮可行动：${activeNames.join('、') || '无'}`);
        detailLines.push(`措手不及跳过：${surprisedNames.join('、') || '无'}`);
      }

      await broadcastLog(
        'turn',
        outcomePreview.shouldSkipSurpriseRound
          ? '══ 突袭流产 · 第 1 战斗轮正式开始 ══'
          : '══ 进入突袭轮（侦查/聆听对抗已结算）══',
        detailLines.join(' | ')
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>
          {isGm
            ? '突袭前察觉对抗（KP 总览）'
            : '突袭前察觉对抗（侦查 / 聆听）'}
        </h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {loadingLive && uniqueUnits.length === 0 ? (
        <p className="muted">正在读取先攻列表与场景单位...</p>
      ) : (
        <div className="stack" style={{ flex: 1, overflowY: 'auto' }}>
          {/* 一、埋伏方与环境设置 */}
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>1. 埋伏方与潜行基准</span>
              {isGm && (
                <div className="pill-row">
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={busy}
                    onClick={() => handlePresetAmbushers('enemy')}
                  >
                    敌方埋伏
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={busy}
                    onClick={() => handlePresetAmbushers('pc')}
                  >
                    我方埋伏
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={busy}
                    onClick={() => handlePresetAmbushers('none')}
                  >
                    无埋伏者(环境)
                  </button>
                </div>
              )}
            </div>

            {isGm ? (
              <>
                <div className="pill-row">
                  {uniqueUnits.map((u) => {
                    const checked = ambusherSet.has(u.tokenId);
                    const stVal = getUnitStealthValue(u.profile);
                    return (
                      <label
                        key={u.tokenId}
                        className="feat-check"
                        style={{
                          padding: '2px 5px',
                          background: checked ? '#f8e6e6' : '#efefef',
                          border: checked ? '1px solid #800000' : '1px solid #a0a0a0',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy}
                          onChange={() => handleToggleAmbusher(u.tokenId)}
                        />
                        <span>
                          {u.name} (潜{stVal})
                        </span>
                      </label>
                    );
                  })}
                </div>

                <div className="form-row" style={{ flexWrap: 'wrap' }}>
                  <label>环境限制</label>
                  <select
                    value={session.envMode}
                    disabled={busy}
                    onChange={(e) =>
                      void updateSession({ envMode: e.target.value as SurpriseEnvMode }, true)
                    }
                    style={{ flex: 1, minWidth: 210 }}
                  >
                    {(['open', 'visual_blocked', 'audio_blocked'] as const).map((m) => (
                      <option key={m} value={m}>
                        {SURPRISE_ENV_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-row" style={{ flexWrap: 'wrap' }}>
                  <label>潜行基准</label>
                  <select
                    value={session.benchmarkMode}
                    disabled={busy}
                    onChange={(e) =>
                      void updateSession(
                        { benchmarkMode: e.target.value as SurpriseBenchmarkMode },
                        true
                      )
                    }
                    style={{ flex: 1, minWidth: 190 }}
                  >
                    {(['lowest_stealth', 'leader_stealth', 'fixed_difficulty'] as const).map(
                      (m) => (
                        <option key={m} value={m}>
                          {SURPRISE_BENCHMARK_LABELS[m]}
                        </option>
                      )
                    )}
                  </select>

                  {session.benchmarkMode === 'leader_stealth' && ambushers.length > 0 && (
                    <select
                      value={session.leaderTokenId ?? ambushers[0].tokenId}
                      disabled={busy}
                      onChange={(e) =>
                        void updateSession({ leaderTokenId: e.target.value }, true)
                      }
                    >
                      {ambushers.map((u) => (
                        <option key={u.tokenId} value={u.tokenId}>
                          {u.name} (潜行 {getUnitStealthValue(u.profile)})
                        </option>
                      ))}
                    </select>
                  )}

                  {session.benchmarkMode === 'fixed_difficulty' && (
                    <select
                      value={session.fixedDifficulty}
                      disabled={busy}
                      onChange={(e) =>
                        void updateSession(
                          { fixedDifficulty: e.target.value as SurpriseFixedDiff },
                          true
                        )
                      }
                    >
                      {(['regular', 'hard', 'extreme'] as const).map((d) => (
                        <option key={d} value={d}>
                          {SURPRISE_FIXED_DIFF_LABELS[d]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {session.benchmarkMode !== 'fixed_difficulty' && (
                  <div className="form-row" style={{ flexWrap: 'wrap' }}>
                    <label>埋伏奖励骰</label>
                    <input
                      type="number"
                      min={0}
                      max={2}
                      value={session.ambushBonusDice}
                      disabled={busy}
                      onChange={(e) =>
                        void updateSession(
                          {
                            ambushBonusDice: Math.max(
                              0,
                              Math.min(2, parseInt(e.target.value, 10) || 0)
                            ),
                          },
                          true
                        )
                      }
                      style={{ width: 42 }}
                    />
                    <label>埋伏惩罚骰</label>
                    <input
                      type="number"
                      min={0}
                      max={2}
                      value={session.ambushPenaltyDice}
                      disabled={busy}
                      onChange={(e) =>
                        void updateSession(
                          {
                            ambushPenaltyDice: Math.max(
                              0,
                              Math.min(2, parseInt(e.target.value, 10) || 0)
                            ),
                          },
                          true
                        )
                      }
                      style={{ width: 42 }}
                    />
                    <label className="feat-check">
                      <input
                        type="checkbox"
                        checked={session.bothFailCancelsAmbush}
                        disabled={busy}
                        onChange={(e) =>
                          void updateSession(
                            { bothFailCancelsAmbush: e.target.checked },
                            true
                          )
                        }
                      />
                      <span>潜行失败即暴露（取消突袭轮）</span>
                    </label>
                  </div>
                )}

                {session.benchmarkMode === 'lowest_stealth' && lowestStealthInfo && (
                  <div className="muted" style={{ fontSize: 11 }}>
                    潜行最低者（按短板计）：<strong>{lowestStealthInfo.unit.name}</strong>（潜行{' '}
                    {lowestStealthInfo.stealth}）
                  </div>
                )}

                <button
                  type="button"
                  className="accent full-width"
                  disabled={busy}
                  onClick={() => void handleRollAmbushBenchmark()}
                >
                  {session.ambushRoll
                    ? '重新投掷 / 锁定埋伏基准（将清空防守方旧掷骰）'
                    : session.benchmarkMode === 'fixed_difficulty'
                    ? '锁定固定难度基准，开放全员察觉检定'
                    : '投掷埋伏潜行基准，开放全员察觉检定'}
                </button>
              </>
            ) : (
              <div className="stack-sm">
                <div className="muted">
                  环境条件：<strong>{SURPRISE_ENV_LABELS[session.envMode]}</strong>
                </div>
                <div className="muted">
                  当前埋伏方：
                  {ambushers.length > 0
                    ? ambushers.map((u) => u.name).join('、')
                    : '环境突发事件（固定难度）'}
                </div>
              </div>
            )}

            {session.ambushRoll && (
              <div
                className="roll-banner"
                style={{
                  marginTop: 2,
                  borderColor: session.ambushRoll.ambushFailedExposed ? '#0b6b2f' : '#800000',
                  background: session.ambushRoll.ambushFailedExposed ? '#edf9ef' : '#fff5f2',
                }}
              >
                <strong>
                  {session.ambushRoll.ambushFailedExposed
                    ? '[埋伏暴露] '
                    : '[基准已定] '}
                </strong>
                {session.ambushRoll.summary}
                {session.ambushRoll.ambushFailedExposed && (
                  <div style={{ color: '#0b6b2f', marginTop: 2 }}>
                    埋伏方潜行失败暴露行踪，被埋伏方全员直接察觉，将跳过突袭轮进入第 1 战斗轮。
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 二、被埋伏方侦查 / 聆听对抗区 */}
          <section className="card stack-sm">
            <div className="card-title-row">
              <span>2. 防守方察觉对抗（{defenders.length} 名）</span>
              {isGm && session.ambushRoll && !session.ambushRoll.ambushFailedExposed && (
                <button
                  type="button"
                  className="btn-xs accent"
                  disabled={busy || unrolledDefenderCount === 0}
                  onClick={() => void handleRollAllRemainingDefenders()}
                >
                  一键代投剩余 ({unrolledDefenderCount})
                </button>
              )}
            </div>

            {!session.ambushRoll ? (
              <div className="muted">
                {isGm
                  ? '请先在上方点击「投掷埋伏潜行基准」或锁定固定难度，再进行防守方察觉检定。'
                  : '正在等待 KP 确定埋伏潜行基准，请稍候...'}
              </div>
            ) : defenders.length === 0 ? (
              <div className="muted">当前所有单位均被勾选为埋伏方，无防守方单位。</div>
            ) : (
              <div className="stack-sm">
                {defenders.map((u) => {
                  const rec = session.defenderRolls[u.tokenId];
                  const mine = canControlUnit(u);
                  const spotMod = evaluateSurpriseSkillModifier(
                    session.envMode,
                    'spot_hidden',
                    u.profile
                  );
                  const listenMod = evaluateSurpriseSkillModifier(
                    session.envMode,
                    'listen',
                    u.profile
                  );
                  const exposed = Boolean(session.ambushRoll?.ambushFailedExposed);
                  const isAware = exposed || Boolean(rec?.aware);

                  return (
                    <div
                      key={u.tokenId}
                      style={{
                        border: '1px solid #808080',
                        padding: '5px 7px',
                        background:
                          rec || exposed
                            ? isAware
                              ? '#eef8ef'
                              : '#fdf0ee'
                            : '#f4f4f4',
                      }}
                    >
                      <div
                        className="form-row"
                        style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                      >
                        <div>
                          <strong>
                            {u.name}
                            {u.profile?.kind === 'animal' ? ' [宠]' : ''}
                            {!isGm && mine ? ' [你的角色]' : ''}
                          </strong>{' '}
                          {rec || exposed ? (
                            <span
                              className={`mini-tag ${isAware ? 'ok' : 'red'}`}
                              style={{ marginLeft: 4 }}
                            >
                              {isAware ? '[察觉 · 进突袭轮]' : '[未察觉 · 措手不及]'}
                            </span>
                          ) : (
                            <span className="mini-tag" style={{ marginLeft: 4 }}>
                              [待检定]
                            </span>
                          )}
                        </div>

                        <div className="pill-row">
                          {!exposed && mine && !rec && (
                            <>
                              <button
                                type="button"
                                className="btn-xs accent"
                                disabled={busy}
                                onClick={() => void handleDefenderRoll(u, 'spot_hidden')}
                              >
                                侦查 {spotMod.skillValue}
                                {spotMod.bonusDice > 0 ? `(+${spotMod.bonusDice}奖)` : ''}
                                {spotMod.penaltyDice > 0 ? `(+${spotMod.penaltyDice}惩)` : ''}
                              </button>
                              <button
                                type="button"
                                className="btn-xs accent"
                                disabled={busy}
                                onClick={() => void handleDefenderRoll(u, 'listen')}
                              >
                                聆听 {listenMod.skillValue}
                                {listenMod.bonusDice > 0 ? `(+${listenMod.bonusDice}奖)` : ''}
                                {listenMod.penaltyDice > 0 ? `(+${listenMod.penaltyDice}惩)` : ''}
                              </button>
                            </>
                          )}
                          {!exposed && isGm && (
                            <button
                              type="button"
                              className="btn-xs"
                              disabled={busy}
                              onClick={() => void handleToggleManualAware(u)}
                            >
                              {rec ? (rec.aware ? '改判措手不及' : '改判察觉') : '手动判察觉'}
                            </button>
                          )}
                        </div>
                      </div>

                      {rec && (
                        <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                          {rec.summary} — {rec.reason}
                        </div>
                      )}
                      {!rec && !exposed && (spotMod.notes.length > 0 || listenMod.notes.length > 0) && (
                        <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>
                          自动修正：
                          {Array.from(new Set([...spotMod.notes, ...listenMod.notes])).join(' / ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 三、最终落地结果预览与开战按钮 */}
          <section className="card stack-sm">
            <div className="muted" style={{ fontSize: 11 }}>
              {outcomePreview.shouldSkipSurpriseRound ? (
                <strong style={{ color: '#0b6b2f' }}>
                  [突袭流产] 全员已察觉危险，将跳过突袭轮直接进入第 1 常规战斗轮。
                </strong>
              ) : (
                <span>
                  突袭轮可行动 <strong>{outcomePreview.activeTokenIds.length}</strong> 名 ｜
                  措手不及跳过 <strong>{outcomePreview.surprisedTokenIds.length}</strong> 名
                  {unrolledDefenderCount > 0
                    ? `（尚有 ${unrolledDefenderCount} 名未投骰，若直接开战将按未察觉处理）`
                    : ''}
                </span>
              )}
            </div>

            {isGm ? (
              <div className="btn-grid">
                <button
                  type="button"
                  className={outcomePreview.shouldSkipSurpriseRound ? 'accent' : 'danger'}
                  disabled={busy || !session.ambushRoll}
                  onClick={() => void handleConfirmEnterCombat()}
                >
                  {outcomePreview.shouldSkipSurpriseRound
                    ? '确认结果 · 进入第 1 战斗轮'
                    : '确认结果 · 进入突袭轮'}
                </button>
                <button type="button" disabled={busy} onClick={closeModal}>
                  暂不开启
                </button>
              </div>
            ) : (
              <div className="muted">
                完成你角色的侦查/聆听投掷后，等待 KP 确认结果即可进入战斗轮。
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
