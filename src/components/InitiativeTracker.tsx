import { getDefaultEquippedHands } from '../rules/handEquipment';
import { openScaledModal } from '../rules/uiScale';
import { POPOVER_IDS } from '../types/metadata';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';
import { emitCrossIframeEvent } from '../obr/crossIframeBridge';
import { openExtensionModal } from '../obr/background';
import { useExtensionStore } from '../store/useExtensionStore';
import { BossGlobalStressCard } from './BossGlobalStressCard';
import { useState, useEffect } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import type {
  InitiativeEntry,
  RoomRosterMetadata,
  SceneCombatMetadata,
} from '../types/metadata';
import type { TrackedToken } from '../store/useExtensionStore';
import {
  advanceCombatTurn,
  applyBossAmbientStress,
  buildInitiativeEntriesForToken,
  executeBlockSwapTurn,
  executeReadyJumpInTurn,
  revealHiddenInitiativeEntry,
  sortInitiativeEntries,
  toggleInitiativeEntryHidden,
} from '../obr/turnSettlement';
import { detectContiguousBlocks, getActiveBlockSwapCandidates } from '../rules/initiativeBlocks';
import {
  clearTurnRing,
  focusViewportOnToken,
  isAutoFocusEnabled,
  setAutoFocusEnabled,
} from '../obr/cameraFocus';
import { clearReadyWatchZoneOverlay } from '../obr/readyWatchZoneTool';
import { isPrimaryGmLeader } from '../obr/gmLeaderElection';
import {
  dedupeInitiativeEntries,
  patchSceneCombat,
  writeTokenCombat,
  writeTokensCombatBatch,
  resolveExtensionUrl,
} from '../obr/storage';
import { createFreshTurnState } from '../rules/constants';
import { broadcastLog, broadcastSfx } from '../obr/broadcast';
import { calcPostCombatSanLoss, clearRedCircleFromToken } from '../rules/statusRules';
import { applyPhaseBreakToToken } from '../rules/monsterAbilities';
import { isDefaultDormantPropSkin } from '../rules/tokenSkins';
import { syncTokenHud, syncAllSceneTokensHud } from '../obr/tokenHudRenderer';

interface Props {
  combat: SceneCombatMetadata;
  roster: RoomRosterMetadata;
  sceneTokens: Record<string, TrackedToken>;
  selection: string[];
  sceneReady: boolean;
}

export function InitiativeTracker({
  combat,
  roster,
  sceneTokens,
  selection,
  sceneReady,
}: Props) {
  const bestiary = useExtensionStore((s) => s.bestiary);
  const isRealGm = useExtensionStore((s) => s.playerRole === 'GM');
  const isGm = useExtensionStore((s) => s.playerRole === 'GM' && !s.simulatePcView);
  const claimedCharIds = useExtensionStore((s) => s.claimedCharIds);
  const SHOW_CHAIN_UI = true;
  const [busy, setBusy] = useState(false);
  const [autoFocus, setAutoFocus] = useState(() => isAutoFocusEnabled());
  const [insertTokenId, setInsertTokenId] = useState('');
  const [insertDexText, setInsertDexText] = useState('');
  const [insertMode, setInsertMode] = useState<'by_dex' | 'after_current'>('by_dex');
  const [insertHidden, setInsertHidden] = useState(false);

  const allBlocks = detectContiguousBlocks(combat.entries);
  const blockByEntryIndex = new Map<number, number>();
  for (const b of allBlocks) {
    for (const ei of b.entryIndices) {
      blockByEntryIndex.set(ei, b.blockId);
    }
  }
  const activeEntryState = combat.active && combat.entries[combat.activeIndex]
    ? sceneTokens[combat.entries[combat.activeIndex].tokenId]?.state
    : undefined;
  const activeBlockSwap = getActiveBlockSwapCandidates({
    combat,
    activeTokenState: activeEntryState,
    isGm,
    sceneTokens,
  });
  const swappableIndexSet = new Set(activeBlockSwap.candidates.map((c) => c.index));

  // KP 端安全清理地图上已不存在的幽灵先攻条目（二次查询 OBR 确认已删除，防止加载期误删；多 GM 时仅主控执行）
  useEffect(() => {
    if (
      !isGm ||
      !isPrimaryGmLeader(isRealGm) ||
      !sceneReady ||
      combat.entries.length === 0 ||
      Object.keys(sceneTokens).length === 0
    ) {
      return;
    }
    const missingIds = Array.from(
      new Set(combat.entries.filter((e) => !sceneTokens[e.tokenId]).map((e) => e.tokenId))
    );
    if (missingIds.length === 0) return;

    let cancelled = false;
    void (async () => {
      try {
        const found = await OBR.scene.items.getItems(missingIds);
        if (cancelled) return;
        const stillExist = new Set(found.map((it) => it.id));
        const confirmedDead = new Set(missingIds.filter((id) => !stillExist.has(id)));
        if (confirmedDead.size === 0) return;

        await patchSceneCombat((latest) => {
          const curActive = latest.entries[latest.activeIndex];
          const nextEntries = dedupeInitiativeEntries(
            latest.entries.filter((e) => !confirmedDead.has(e.tokenId))
          );
          if (nextEntries.length === latest.entries.length) return null;
          let nextIdx = 0;
          if (curActive && !confirmedDead.has(curActive.tokenId)) {
            const idx = nextEntries.findIndex(
              (e) =>
                e.tokenId === curActive.tokenId &&
                (e.turnSlot ?? 1) === (curActive.turnSlot ?? 1)
            );
            nextIdx = idx >= 0 ? idx : 0;
          } else if (nextEntries.length > 0) {
            nextIdx = Math.min(latest.activeIndex, nextEntries.length - 1);
          }
          return {
            ...latest,
            entries: nextEntries,
            activeIndex: nextIdx,
          };
        });
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isGm, isRealGm, sceneReady, combat, sceneTokens]);

  const updateCombat = async (
    updater: (latest: SceneCombatMetadata) => SceneCombatMetadata | null
  ) => {
    setBusy(true);
    try {
      await patchSceneCombat(updater);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAutoFocus = (checked: boolean) => {
    setAutoFocus(checked);
    setAutoFocusEnabled(checked);
  };

  const handleAddSelected = async () => {
    if (!sceneReady || selection.length === 0) {
      await OBR.notification.show('请先在地图上选中已绑定档案的棋子', 'WARNING');
      return;
    }

    const existingIds = new Set(combat.entries.map((e) => e.tokenId));
    const added: InitiativeEntry[] = [];
    let skippedAnimals = 0;

    for (const tokenId of selection) {
      if (existingIds.has(tokenId)) continue;
      const tracked = sceneTokens[tokenId];
      if (!tracked) continue;
      const profile = roster.characters[tracked.state.charId];
      if (profile?.kind === 'animal') {
        skippedAnimals += 1;
        continue;
      }
      if (combat.active && !tracked.state.equippedHands?.initialized) {
        const defaultHands = getDefaultEquippedHands(profile);
        await writeTokenCombat(tokenId, (prev) =>
          prev ? { ...prev, equippedHands: defaultHands } : prev
        );
      }
      const autoHide =
        tracked.state.faction !== 'pc' &&
        (Boolean(tracked.state.hiddenFromPlayers) || isDefaultDormantPropSkin(profile));
      if (autoHide && !tracked.state.hiddenFromPlayers) {
        const nextHiddenState = { ...tracked.state, hiddenFromPlayers: true as const };
        await writeTokenCombat(tokenId, () => nextHiddenState);
        await syncTokenHud(tokenId, nextHiddenState, {
          profile,
          combatRound: combat.round,
          combatActive: combat.active,
        });
      }
      added.push(
        ...buildInitiativeEntriesForToken({
          tokenId,
          charId: tracked.state.charId,
          dex: profile?.stats.dex ?? 50,
          faction: tracked.state.faction,
          turnsPerRound: profile?.turnsPerRound,
          hiddenFromPlayers: autoHide,
        })
      );
    }

    if (skippedAnimals > 0) {
      await OBR.notification.show('动物伙伴绑定主人回合同步行动，不占用独立先攻位', 'INFO');
    }

    if (added.length === 0) {
      await OBR.notification.show('选中棋子均已在先攻条中，或尚未在「档案」中绑定', 'WARNING');
      return;
    }

    setBusy(true);
    let insertedCount = 0;
    try {
      await patchSceneCombat((latest) => {
        const latestExistingIds = new Set(latest.entries.map((e) => e.tokenId));
        const uniqueToAdd = added.filter((e) => !latestExistingIds.has(e.tokenId));
        if (uniqueToAdd.length === 0) return null;
        insertedCount = uniqueToAdd.length;
        const currentActiveTokenId = latest.active
          ? latest.entries[latest.activeIndex]?.tokenId
          : undefined;
        const sorted = dedupeInitiativeEntries(
          sortInitiativeEntries([...latest.entries, ...uniqueToAdd])
        );
        const nextActiveIndex = currentActiveTokenId
          ? Math.max(0, sorted.findIndex((e) => e.tokenId === currentActiveTokenId))
          : latest.activeIndex;
        return { ...latest, entries: sorted, activeIndex: nextActiveIndex };
      });
    } finally {
      setBusy(false);
    }
    if (insertedCount > 0) {
      const visibleCount = added.filter((e) => !e.hiddenFromPlayers).length;
      if (visibleCount > 0) {
        await broadcastLog('turn', '加入先攻顺位', `已按 DEX 降序插入 ${visibleCount} 名战斗参与者`);
      } else {
        await OBR.notification.show(
          `已秘密加入 ${insertedCount} 件伪装静物（对玩家隐藏）`,
          'INFO'
        );
      }
    }
  };

  const handleToggleCombat = async (surpriseStart = false) => {
    if (combat.active) {
      await updateCombat((latest) => ({ ...latest, active: false }));
      await clearTurnRing();
      void clearReadyWatchZoneOverlay();
      await syncAllSceneTokensHud({ combatActive: false, combatRound: combat.round });
      await broadcastLog('turn', '战斗轮暂停/结束', '已结束当前先攻追踪');
    } else {
      if (combat.entries.length === 0) {
        await OBR.notification.show('请先添加至少 1 个棋子到先攻条', 'WARNING');
        return;
      }
      const loadoutEventId = `ld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      window.dispatchEvent(
        new CustomEvent('mzb-local-loadout-open', { detail: { surprise: surpriseStart } })
      );
      try {
        const myId = await OBR.player.getId();
        await emitCrossIframeEvent({
          type: 'OPEN_LOADOUT_MODAL',
          eventId: loadoutEventId,
          surprise: surpriseStart,
          senderId: myId,
        });
      } catch {
        // ignore
      }
      await openExtensionModal('combat_loadout', {
        surprise: surpriseStart ? '1' : '0',
      });
    }
  };

  const handleNextTurn = async () => {
    setBusy(true);
    try {
      await advanceCombatTurn(combat, roster);
    } finally {
      setBusy(false);
    }
  };

  const handleBossAmbient = async () => {
    setBusy(true);
    try {
      await applyBossAmbientStress(combat, roster);
    } finally {
      setBusy(false);
    }
  };

  const unjoinedTokens = Object.values(sceneTokens).filter((t) => {
    if (combat.entries.some((e) => e.tokenId === t.id)) return false;
    const prof = roster.characters[t.state.charId];
    return prof?.kind !== 'animal';
  });

  const handleQuickInsert = async () => {
    const chosenId = insertTokenId || unjoinedTokens[0]?.id;
    if (!chosenId) {
      await OBR.notification.show('地图上暂无可插入的未参战棋子（请先在「档案」中绑定棋子）', 'WARNING');
      return;
    }
    const tracked = sceneTokens[chosenId];
    if (!tracked) return;
    const profile = roster.characters[tracked.state.charId];
    const parsedDex = parseInt(insertDexText, 10);
    const dexVal = Number.isFinite(parsedDex) ? parsedDex : profile?.stats.dex ?? 50;

    if (combat.active && profile?.kind !== 'animal' && !tracked.state.equippedHands?.initialized) {
      const defaultHands = getDefaultEquippedHands(profile);
      await writeTokenCombat(tracked.id, (prev) =>
        prev ? { ...prev, equippedHands: defaultHands } : prev
      );
    }

    const shouldHideInserted =
      tracked.state.faction !== 'pc' &&
      (insertHidden || Boolean(tracked.state.hiddenFromPlayers) || isDefaultDormantPropSkin(profile));
    if (shouldHideInserted) {
      const nextHiddenState = {
        ...tracked.state,
        hiddenFromPlayers: true as const,
      };
      await writeTokenCombat(tracked.id, () => nextHiddenState);
      await syncTokenHud(tracked.id, nextHiddenState, {
        profile,
        combatRound: combat.round,
        combatActive: combat.active,
      });
    }
    const newEntries = buildInitiativeEntriesForToken({
      tokenId: tracked.id,
      charId: tracked.state.charId,
      dex: dexVal,
      faction: tracked.state.faction,
      turnsPerRound: profile?.turnsPerRound,
      hiddenFromPlayers: shouldHideInserted,
    });

    setBusy(true);
    let inserted = false;
    try {
      await patchSceneCombat((latest) => {
        if (latest.entries.some((e) => e.tokenId === tracked.id)) return null;
        inserted = true;
        const currentActiveEntry = latest.active ? latest.entries[latest.activeIndex] : undefined;
        let nextEntries: InitiativeEntry[];
        if (latest.active && insertMode === 'after_current' && latest.entries.length > 0) {
          nextEntries = [...latest.entries];
          nextEntries.splice(latest.activeIndex + 1, 0, ...newEntries);
          nextEntries = dedupeInitiativeEntries(nextEntries);
        } else {
          nextEntries = dedupeInitiativeEntries(
            sortInitiativeEntries([...latest.entries, ...newEntries])
          );
        }
        const nextActiveIndex = currentActiveEntry
          ? Math.max(
              0,
              nextEntries.findIndex(
                (e) =>
                  e.tokenId === currentActiveEntry.tokenId &&
                  (e.turnSlot ?? 1) === (currentActiveEntry.turnSlot ?? 1)
              )
            )
          : latest.activeIndex;
        return { ...latest, entries: nextEntries, activeIndex: nextActiveIndex };
      });
    } finally {
      setBusy(false);
    }
    if (!inserted) return;
    setInsertTokenId('');
    setInsertDexText('');
    const dispName = tracked.state.customName ?? profile?.name ?? tracked.name;
    if (shouldHideInserted) {
      await OBR.notification.show(`已隐匿插入先攻：${dispName}（仅 KP 可见，不向玩家广播）`, 'INFO');
    } else {
      await broadcastLog(
        'turn',
        `临时插入先攻：${dispName}`,
        `DEX ${dexVal}（${combat.active && insertMode === 'after_current' ? '插在当前回合之后' : '按 DEX 降序归位'}）`
      );
    }
  };

  const handleReorder = async (index: number, delta: -1 | 1) => {
    setBusy(true);
    try {
      await patchSceneCombat((latest) => {
        const target = index + delta;
        if (index < 0 || index >= latest.entries.length || target < 0 || target >= latest.entries.length) {
          return null;
        }
        const currentActiveEntry = latest.active ? latest.entries[latest.activeIndex] : undefined;
        const nextEntries = [...latest.entries];
        const [moved] = nextEntries.splice(index, 1);
        nextEntries.splice(target, 0, moved);
        const nextActiveIndex = currentActiveEntry
          ? Math.max(
              0,
              nextEntries.findIndex(
                (e) =>
                  e.tokenId === currentActiveEntry.tokenId &&
                  (e.turnSlot ?? 1) === (currentActiveEntry.turnSlot ?? 1)
              )
            )
          : latest.activeIndex;
        return { ...latest, entries: nextEntries, activeIndex: nextActiveIndex };
      });
    } finally {
      setBusy(false);
    }
  };

  const handleJumpInTurn = async (index: number) => {
    if (!combat.active || index < 0 || index >= combat.entries.length || busy) return;
    setBusy(true);
    try {
      await executeReadyJumpInTurn({ combat, index, roster });
    } finally {
      setBusy(false);
    }
  };

  const handleBlockSwap = async (targetIndex: number) => {
    if (!combat.active || busy) return;
    setBusy(true);
    try {
      await executeBlockSwapTurn({ combat, targetIndex, roster });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleHidden = async (tokenId: string, hidden: boolean) => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      await toggleInitiativeEntryHidden({ combat, tokenId, hidden, roster });
    } finally {
      setBusy(false);
    }
  };

  const handleDisguiseAllDormantProps = async () => {
    if (!isGm || busy || !sceneReady) return;
    const propTokens = Object.values(sceneTokens).filter((t) => {
      if (t.state.faction === 'pc') return false;
      const p = roster.characters[t.state.charId];
      return isDefaultDormantPropSkin(p);
    });
    if (propTokens.length === 0) {
      await OBR.notification.show('当前地图上未发现可伪装的活化静物棋子', 'INFO');
      return;
    }
    setBusy(true);
    try {
      const propIds = new Set(propTokens.map((t) => t.id));
      for (const tok of propTokens) {
        if (!tok.state.hiddenFromPlayers) {
          await writeTokenCombat(tok.id, (prev) =>
            prev ? { ...prev, hiddenFromPlayers: true } : prev
          );
        }
      }
      await patchSceneCombat((latest) => {
        if (!latest.entries.some((e) => propIds.has(e.tokenId) && !e.hiddenFromPlayers)) {
          return null;
        }
        const nextEntries = latest.entries.map((e) =>
          propIds.has(e.tokenId) ? { ...e, hiddenFromPlayers: true } : e
        );
        let nextActiveIndex = latest.activeIndex;
        if (latest.active && nextEntries[nextActiveIndex]?.hiddenFromPlayers) {
          const nextVis = nextEntries.findIndex((e, i) => i > nextActiveIndex && !e.hiddenFromPlayers);
          const wrapVis = nextVis >= 0 ? nextVis : nextEntries.findIndex((e) => !e.hiddenFromPlayers);
          if (wrapVis >= 0) nextActiveIndex = wrapVis;
        }
        return { ...latest, entries: nextEntries, activeIndex: nextActiveIndex };
      });
      await syncAllSceneTokensHud({
        combatActive: combat.active,
        combatRound: combat.round,
        roster,
        bestiary,
      });
      await OBR.notification.show(
        `已将场上 ${propTokens.length} 件静物恢复为伪装隐藏状态`,
        'SUCCESS'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevealHidden = async (tokenId: string, ambushJumpIn: boolean) => {
    if (!isGm || busy) return;
    setBusy(true);
    try {
      await revealHiddenInitiativeEntry({ combat, tokenId, roster, ambushJumpIn });
    } finally {
      setBusy(false);
    }
  };

  const handleCycleBossReaction = async (tokenId: string, maxReactions: number, label: string) => {
    const tracked = sceneTokens[tokenId];
    if (!tracked) return;
    setBusy(true);
    try {
      const usedBefore =
        (tracked.state.turn.baseReactionUsed ? 1 : 0) + tracked.state.turn.extraReactionsUsed;
      const nextUsed = usedBefore >= maxReactions ? 0 : usedBefore + 1;
      const nextTurn = {
        ...tracked.state.turn,
        baseReactionUsed: nextUsed >= 1,
        extraReactionsUsed: Math.max(0, nextUsed - 1),
      };
      const nextState = { ...tracked.state, turn: nextTurn };
      await writeTokenCombat(tokenId, () => nextState);
      await syncTokenHud(tokenId, nextState, {
        profile: roster.characters[tracked.state.charId],
        combatActive: combat.active,
      });
      const remain = Math.max(0, maxReactions - nextUsed);
      await broadcastLog(
        'status',
        `${label} 反应额度变更`,
        nextUsed === 0
          ? `反应额度已手动重置为 ${maxReactions}/${maxReactions}`
          : `消耗 1 次反应，本大轮剩余 ${remain}/${maxReactions}${remain === 0 ? '（反应耗尽！）' : ''}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRegenBlock = async (tokenId: string, label: string) => {
    const tracked = sceneTokens[tokenId];
    if (!tracked) return;
    setBusy(true);
    try {
      const nextBlocked = !tracked.state.regenBlocked;
      const wasFlying = Boolean(
        tracked.state.flying || (tracked.state.extraBadges ?? []).includes('flying')
      );
      const breakFlight = nextBlocked && wasFlying;
      const nextState = {
        ...tracked.state,
        regenBlocked: nextBlocked,
        ...(breakFlight
          ? {
              flying: false,
              flyAltitudeFeet: undefined,
              extraBadges: (tracked.state.extraBadges ?? []).filter((b) => b !== 'flying'),
            }
          : {}),
      };
      await writeTokenCombat(tokenId, () => nextState);
      await syncTokenHud(tokenId, nextState, {
        profile: roster.characters[tracked.state.charId],
        combatActive: combat.active,
      });
      await broadcastLog(
        'status',
        `${label} ${nextBlocked ? (breakFlight ? '再生封锁 + 坠地降落' : '再生已封锁') : '再生恢复'}`,
        nextBlocked
          ? breakFlight
            ? '3F 短波收音机调频干扰生效：封锁回合初倒带再生，并强制打断【飞行】坠落地面！'
            : '本单位回合初自动再生已被封锁（3F 干扰/机制克制生效）'
          : '封锁已解除，下次回合初将恢复自动再生'
      );
      if (nextBlocked) {
        void broadcastSfx('act1_shortwave');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTelescopeBreakPhase = async (tokenId: string, label: string) => {
    const tracked = sceneTokens[tokenId];
    if (!tracked) return;
    setBusy(true);
    try {
      const pb = applyPhaseBreakToToken(tracked.state);
      await writeTokenCombat(tokenId, () => pb.nextToken);
      await syncTokenHud(tokenId, pb.nextToken, {
        profile: roster.characters[tracked.state.charId],
        combatActive: combat.active,
      });
      void broadcastSfx('ready_lock');
      await broadcastLog(
        'status',
        `3F 望远镜光学锁帧 -> ${label}${pb.brokeFlight ? '（迫使其坠地失衡）' : '（硬直显形）'}`,
        `强制锁定【${label}】画面：${pb.summaryNote}`,
        undefined,
        true
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSetActiveTurnIndex = async (index: number) => {
    setBusy(true);
    try {
      await patchSceneCombat((latest) => {
        if (!latest.active || index < 0 || index >= latest.entries.length) return null;
        return { ...latest, activeIndex: index };
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePreCombatFullReset = async () => {
    if (!sceneReady || !isGm) return;
    setBusy(true);
    try {
      const updates: Array<{
        tokenId: string;
        updater: (prev: import('../types/metadata').TokenCombatMetadata | undefined) => import('../types/metadata').TokenCombatMetadata | undefined;
      }> = [];
      for (const tok of Object.values(sceneTokens)) {
        const prof = roster.characters[tok.state.charId];
        updates.push({
          tokenId: tok.id,
          updater: (prev) => {
            if (!prev) return prev;
            const maxHp = prof?.stats.maxHp ?? prev.maxHp;
            const stressMax = prof ? Math.max(1, prof.stats.san) : prev.stressMax;
            const nextWeaponStates: typeof prev.weaponStates = {};
            for (const w of prof?.weapons ?? []) {
              const curWs = prev.weaponStates?.[w.id];
              nextWeaponStates[w.id] = {
                ...(curWs ?? {}),
                ammo: typeof w.maxAmmo === 'number' ? w.maxAmmo : curWs?.ammo,
                jammed: false,
                dropped: false,
                thrown: false,
              };
            }
            const cleared = clearRedCircleFromToken({
              ...prev,
              hp: maxHp,
              maxHp,
              stress: 0,
              stressPeak: 0,
              stressMax,
              statuses: [],
              extraBadges: [],
              flying: false,
              flyAltitudeFeet: undefined,
              regenBlocked: false,
              noAoO: false,
              hoodedByTokenId: undefined,
              seizedByTokenId: undefined,
              carryingAlly: undefined,
              ambushReady: false,
              defensiveStance: undefined,
              nextAttackBuff: undefined,
              aidedAttackBonus: false,
              aidedDefenseBonus: false,
              dyingCheckCount: 0,
              firstAidReviveCount: 0,
              thresholdTrauma: undefined,
              overloadTriggered: false,
              anomalyId: undefined,
              anomalyRoundsElapsed: 0,
              redBladeStacks: 0,
              tookRealHpDamageThisCombat: false,
              weaponStates: nextWeaponStates,
              turn: createFreshTurnState(false),
            });
            return cleared;
          },
        });
      }
      if (updates.length > 0) {
        await writeTokensCombatBatch(updates);
        await syncAllSceneTokensHud({
          combatActive: combat.active,
          combatRound: combat.round,
          roster,
          bestiary,
        });
      }
      await broadcastLog(
        'system',
        'KP 一键战前全员复原',
        `已为场上 ${updates.length} 枚棋子恢复满血、清零压力、清除全部异常状态与仇恨锁定并补满弹匣`
      );
      await OBR.notification.show(`已完成 ${updates.length} 枚棋子的战前满血与状态重置`, 'INFO');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDelay = async (index: number) => {
    setBusy(true);
    try {
      await patchSceneCombat((latest) => {
        if (index < 0 || index >= latest.entries.length) return null;
        const nextEntries = latest.entries.map((e, i) =>
          i === index ? { ...e, isDelayed: !e.isDelayed } : e
        );
        return { ...latest, entries: nextEntries };
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEntry = async (tokenId: string) => {
    setBusy(true);
    try {
      await patchSceneCombat((latest) => {
        const removedIdx = latest.entries.findIndex((e) => e.tokenId === tokenId);
        const nextEntries = latest.entries.filter((e) => e.tokenId !== tokenId);
        let nextIndex = latest.activeIndex;
        if (removedIdx !== -1 && removedIdx < latest.activeIndex) {
          nextIndex = Math.max(0, latest.activeIndex - 1);
        }
        nextIndex = Math.min(nextIndex, Math.max(0, nextEntries.length - 1));
        return { ...latest, entries: nextEntries, activeIndex: nextIndex };
      });
    } finally {
      setBusy(false);
    }
  };

  const isDeadEntry = (entry: InitiativeEntry): boolean => {
    const tracked = sceneTokens[entry.tokenId];
    if (!tracked) return entry.faction === 'enemy';
    const profile = roster.characters[entry.charId];
    if (profile?.immuneToDamage) return false;
    if (entry.faction === 'enemy') {
      return tracked.state.hp <= 0;
    }
    // 仅清理已触发【光荣谢幕】正式阵亡(dead)的 PC，绝不误删 0 HP 仍待急救的濒死 PC
    return tracked.state.hp <= 0 && Boolean((tracked.state.extraBadges ?? []).includes('dead'));
  };

  const deadEntries = combat.entries.filter(isDeadEntry);

  const handleClearDeadEntries = async () => {
    if (deadEntries.length === 0) return;
    const deadIdSet = new Set(deadEntries.map((e) => e.tokenId));
    const removedNames = deadEntries.map((e) => {
      const tracked = sceneTokens[e.tokenId];
      const profile = roster.characters[e.charId];
      return tracked?.state.customName ?? profile?.name ?? tracked?.name ?? e.tokenId.slice(0, 6);
    });

    await updateCombat((latest) => {
      const curActiveTokenId = latest.active
        ? latest.entries[latest.activeIndex]?.tokenId
        : undefined;
      const filtered = latest.entries.filter((e) => !deadIdSet.has(e.tokenId));
      if (filtered.length === latest.entries.length) return null;
      let idx = latest.activeIndex;
      if (curActiveTokenId && !deadIdSet.has(curActiveTokenId)) {
        idx = Math.max(0, filtered.findIndex((e) => e.tokenId === curActiveTokenId));
      } else {
        const removedBeforeOrAt = latest.entries
          .slice(0, latest.activeIndex)
          .filter((e) => deadIdSet.has(e.tokenId)).length;
        idx = Math.min(
          Math.max(0, latest.activeIndex - removedBeforeOrAt),
          Math.max(0, filtered.length - 1)
        );
      }
      return { ...latest, entries: filtered, activeIndex: idx };
    });
    await broadcastLog(
      'turn',
      `清理阵亡单位 (${removedNames.length})`,
      `已移出先攻顺位：${removedNames.join('、')}`
    );
  };

  const handleOpenPostCombatModal = async () => {
    const evId = `pcs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const senderId = await OBR.player.getId().catch(() => '');
    void emitCrossIframeEvent({
      type: 'OPEN_POST_COMBAT_MODAL',
      eventId: evId,
      senderId,
    }).catch(() => {});
    await openExtensionModal('post_combat_summary', {});
  };

  const handlePostCombatSettlement = async () => {
    setBusy(true);
    try {
      const results: string[] = [];
      for (const entry of combat.entries) {
        if (entry.faction !== 'pc') continue;
        const tracked = sceneTokens[entry.tokenId];
        if (!tracked) continue;
        const profile = roster.characters[tracked.state.charId];
        if (profile?.kind === 'animal') continue;

        const sanRes = calcPostCombatSanLoss(tracked.state);
        results.push(
          `${profile?.name ?? tracked.name}：峰值 ${tracked.state.stressPeak}/${tracked.state.stressMax} (${sanRes.tierLabel}) => 扣永久 SAN ${sanRes.loss} (${sanRes.formula})`
        );

        const clearedRed = clearRedCircleFromToken(tracked.state);
        const resetToken = {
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
          ambushReady: undefined,
          ambushStealthMeta: undefined,
          animalOrder: undefined,
          animalCourageUnlocked: undefined,
          animalOrderShaken: undefined,
          animalCarriedDrop: undefined,
          hiddenFromPlayers: isDefaultDormantPropSkin(profile) ? true : undefined,
          defensiveStance: undefined,
          nextAttackBuff: undefined,
          aidedAttackBonus: false,
          aidedDefenseBonus: false,
          seizedLivingProp: undefined,
          seizedByTokenId: undefined,
        };
        await writeTokenCombat(entry.tokenId, () => resetToken);
        await syncTokenHud(entry.tokenId, resetToken);
      }

      for (const tok of Object.values(sceneTokens)) {
        if (tok.state.faction !== 'pc') continue;
        const prof = roster.characters[tok.state.charId];
        if (prof?.kind !== 'animal') continue;
        const clearedAnimal = {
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

      await broadcastLog(
        'stress',
        '战后永久 SAN 清算完成',
        results.length > 0 ? results.join('；') : '当前先攻条无可清算的调查员'
      );
    } finally {
      setBusy(false);
    }
  };

  void handleBossAmbient;
  void handlePostCombatSettlement;
  return (
    <div className="stack">
      <section className="card">
        <div className="card-title-row">
          <span>
            {combat.active
              ? combat.round === 0
                ? '突袭轮进行中'
                : `第 ${combat.round} 战斗轮`
              : '战斗未开始'}
          </span>
          {isGm && <span className="badge warn">KP控场</span>}
        </div>

        <div className="btn-grid">
          <button type="button" disabled={busy || !sceneReady} onClick={() => void handleAddSelected()}>
            加入选中棋子 ({selection.length})
          </button>
          <button
            type="button"
            className="accent"
            disabled={busy || !combat.active}
            onClick={() => void handleNextTurn()}
          >
            下一回合 ▶
          </button>
          <button type="button" disabled={busy} onClick={() => void handleToggleCombat(false)}>
            {combat.active ? '结束战斗' : '第 1 轮开战'}
          </button>
          {!combat.active ? (
            <button type="button" disabled={busy} onClick={() => void handleToggleCombat(true)}>
              从突袭轮开战
            </button>
          ) : (
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void handleOpenPostCombatModal()}
            >
              战后清算
            </button>
          )}
        </div>

        {isGm && (
          <div className="form-row" style={{ marginTop: 6 }}>
            <select
              value={insertTokenId || unjoinedTokens[0]?.id || ''}
              onChange={(e) => {
                const tid = e.target.value;
                setInsertTokenId(tid);
                const t = sceneTokens[tid];
                const p = t ? roster.characters[t.state.charId] : undefined;
                setInsertDexText(p ? String(p.stats.dex) : '');
              }}
              style={{ flex: 1, minWidth: 96 }}
              disabled={busy || unjoinedTokens.length === 0}
            >
              {unjoinedTokens.length === 0 ? (
                <option value="">无可插入棋子</option>
              ) : (
                unjoinedTokens.map((t) => {
                  const p = roster.characters[t.state.charId];
                  return (
                    <option key={t.id} value={t.id}>
                      {t.state.customName ?? p?.name ?? t.name} (DEX {p?.stats.dex ?? 50})
                    </option>
                  );
                })
              )}
            </select>
            <input
              type="number"
              value={insertDexText}
              onChange={(e) => setInsertDexText(e.target.value)}
              placeholder="DEX"
              style={{ width: 46 }}
              disabled={busy || unjoinedTokens.length === 0}
            />
            {combat.active && (
              <select
                value={insertMode}
                onChange={(e) => setInsertMode(e.target.value as 'by_dex' | 'after_current')}
                style={{ width: 92 }}
              >
                <option value="by_dex">按敏捷排</option>
                <option value="after_current">插在当前后</option>
              </select>
            )}
            <label
              className="feat-check"
              style={{ margin: 0, fontSize: 11, whiteSpace: 'nowrap' }}
              title="以隐藏先攻位加入：对玩家完全隐藏、切回合自动跳过，随时可点「偷袭现身」插队暴起"
            >
              <input
                type="checkbox"
                checked={insertHidden}
                disabled={busy || unjoinedTokens.length === 0}
                onChange={(e) => setInsertHidden(e.target.checked)}
              />
              <span>隐匿</span>
            </label>
            <button
              type="button"
              className="btn-xs accent"
              disabled={busy || unjoinedTokens.length === 0}
              onClick={() => void handleQuickInsert()}
            >
              插入先攻
            </button>
          </div>
        )}

        <div className="form-row" style={{ marginTop: 6, justifyContent: 'space-between' }}>
          {isGm && (<label className="feat-check">
            <input
              type="checkbox"
              checked={autoFocus}
              onChange={(e) => handleToggleAutoFocus(e.target.checked)}
            />
            <span>回合切换自动聚焦镜头</span>
          </label>)}
          <div className="pill-row">
            {isGm && (
              <>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={busy || !sceneReady}
                  title="一键把场上所有已绑定棋子恢复满血、清零压力、清除仇恨锁定/异常/虚化/飞行并补满弹匣"
                  onClick={() => void handlePreCombatFullReset()}
                >
                  战前全复原
                </button>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={busy || !sceneReady}
                  title="一键将场上所有静物设为伪装隐藏状态并在先攻条中隐匿"
                  onClick={() => void handleDisguiseAllDormantProps()}
                >
                  静物全伪装
                </button>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={busy || !sceneReady}
                  title="按当前战斗状态一键刷新全图棋子的 HP 与 SAN/压力 条"
                  onClick={() => {
                    setBusy(true);
                    void syncAllSceneTokensHud({
                      combatActive: combat.active,
                      combatRound: combat.round,
                      roster,
                      bestiary,
                    }).finally(() => setBusy(false));
                  }}
                >
                  刷新全图血条
                </button>
              </>
            )}
            {combat.active && combat.entries[combat.activeIndex] && (
              <button
                type="button"
                className="btn-xs"
                onClick={() =>
                  void focusViewportOnToken(combat.entries[combat.activeIndex].tokenId, {
                    force: true,
                    showTurnRing: true,
                  })
                }
              >
                定位当前回合
              </button>
            )}
          </div>
        </div>

        
      </section>
      {isGm && <BossGlobalStressCard combat={combat} roster={roster} sceneTokens={sceneTokens} />}

      <section className="card">
        <div className="card-title-row">
          <span>先攻顺位（DEX 降序）</span>
          <div className="pill-row">
            {allBlocks.length > 0 && SHOW_CHAIN_UI && (<span className="badge ok">已识别 {allBlocks.length} 组相邻区块</span>)}
            {isGm && combat.entries.length > 0 && (
              <button
                type="button"
                className={`btn-xs ${deadEntries.length > 0 ? 'danger' : ''}`}
                disabled={busy || deadEntries.length === 0}
                title="一键移除 0 HP 阵亡敌人及已光荣谢幕正式阵亡的调查员（保留 0 HP 待急救濒死队友）"
                onClick={() => void handleClearDeadEntries()}
              >
                清理阵亡({deadEntries.length})
              </button>
            )}
          </div>
        </div>

        {(isGm ? combat.entries : combat.entries.filter((e) => !e.hiddenFromPlayers)).length === 0 ? (
          <div className="muted">{isGm ? '选中地图上已绑定的棋子后，点击「加入选中棋子」。' : '当前尚未开启先攻，请等待 KP 开始战斗轮。'}</div>
        ) : (
          <div className="stack-sm">
            {combat.entries.map((entry, idx) => {
              if (!isGm && entry.hiddenFromPlayers) return null;
              const isHiddenEntry = Boolean(entry.hiddenFromPlayers);
              const tracked = sceneTokens[entry.tokenId];
              const profile = roster.characters[entry.charId];
              const name = tracked?.state.customName ?? profile?.name ?? tracked?.name ?? entry.tokenId.slice(0, 6);
              const isCurrent = combat.active && combat.activeIndex === idx;
              const blockId = blockByEntryIndex.get(idx);
              const curTurnEntry = combat.active ? combat.entries[combat.activeIndex] : undefined;
              const curTurnTok = curTurnEntry ? sceneTokens[curTurnEntry.tokenId] : undefined;
              const curActorMoved = Boolean(
                curTurnTok &&
                  (curTurnTok.state.turn.standardUsed ||
                    curTurnTok.state.turn.moveUsed ||
                    curTurnTok.state.turn.fullRoundUsed ||
                    curTurnTok.state.turn.fiveFootStepUsed ||
                    false)
              );
              const canBlockSwapThis =
                !isHiddenEntry && activeBlockSwap.canSwap && !curActorMoved && swappableIndexSet.has(idx);
              const isOwnReadyUnit =
                !isGm &&
                combat.active &&
                idx !== combat.activeIndex &&
                Boolean(tracked?.state.readyAction?.active) &&
                claimedCharIds.includes(entry.charId);

              return (
                <div
                  key={`${isGm ? 'gm' : 'pc'}_${entry.tokenId}_${entry.turnSlot ?? 1}_${idx}`}
                  className={`init-row ${isCurrent ? 'active' : ''} ${blockId ? 'pc-block' : ''}`}
                  style={
                    isHiddenEntry
                      ? {
                          opacity: 0.72,
                          borderStyle: 'dashed',
                          borderColor: '#7a7a88',
                          background: '#f2f2f6',
                        }
                      : undefined
                  }
                  onClick={() => {
                    void OBR.player.select([entry.tokenId]).catch(() => {});
                    void focusViewportOnToken(entry.tokenId, { force: true });
                  }}
                >
                  <div className="init-main">
                    <div className="init-name">
                      {isCurrent && <span className="turn-arrow">▶</span>}
                      <strong>{name}</strong>
                      {isHiddenEntry && (
                        <span
                          className="mini-tag"
                          style={{ background: '#4a4a58', color: '#fff' }}
                          title="隐藏先攻位：对玩家不可见，切回合自动跳过"
                        >
                          隐匿
                        </span>
                      )}
                      {tracked?.state.ambushReady && (
                        <span
                          className="mini-tag red"
                          title="偷袭就绪：下一次近战/战技或 30 尺内远程攻击令目标措手不及（禁闪避/反击）"
                        >
                          偷袭就绪
                        </span>
                      )}
                      {tracked?.state.defensiveStance === 'total_defense' && (
                        <span
                          className="mini-tag ok-tag"
                          title="全防御：至下回合初闪避 +1 奖励骰、连续反应惩罚骰减 1 级；期间不可反击或借机"
                        >
                          全防御
                        </span>
                      )}
                      {tracked?.state.defensiveStance === 'fighting_defensively' && (
                        <span
                          className="mini-tag ok-tag"
                          title="防御式战斗：至下回合初闪避 +1 奖励骰（本轮攻击 +1 惩罚骰，可正常反击与借机）"
                        >
                          防御式战斗
                        </span>
                      )}
                      {entry.faction !== 'pc' && (
                        <span className={`faction-dot ${entry.faction}`}>
                          {entry.faction === 'enemy' ? '敌' : '中'}
                        </span>
                      )}
                      {blockId && SHOW_CHAIN_UI && (<span className="block-pill" title="同阵营连续相邻区块，区块内未行动队友可自由换先手">区块#{blockId}</span>)}
                      {entry.isDelayed && <span className="delay-pill">延迟</span>}
                      {combat.active && combat.round === 0 && entry.actedInSurprise && <span className="mini-tag red">突袭跳过</span>}
                      {tracked?.state.readyAction?.active && (
                        <span
                          className="delay-pill"
                          title={`触发：${tracked.state.readyAction.triggerText}\n预备：${tracked.state.readyAction.preparedAction}`}
                        >
                          准备
                        </span>
                      )}
                      {isDeadEntry(entry) && <span className="red-pill">阵亡</span>}
                      {tracked?.state.redCircle.active && (
                        <span className="red-pill">
                          {tracked.state.turn.flatFooted.redCircleLocked ? '仇恨锁定：措手不及' : '仇恨锁定'}
                        </span>
                      )}
                    </div>
                    <div className="init-stats">
                      <span>DEX {entry.dex}{entry.turnTotal && entry.turnTotal > 1 ? ` · 第${entry.turnSlot ?? 1}/${entry.turnTotal}动` : ''}</span>
                      {tracked && (
                        <>
                          <span>
                            {!isGm &&
                            entry.faction === 'enemy' &&
                            !isEnemyHpRevealed(entry.charId, bestiary)
                              ? `伤势 ${getWoundFogTier(tracked.state.hp, tracked.state.maxHp).label}`
                              : profile?.immuneToDamage
                              ? 'HP 免疫'
                              : `HP ${tracked.state.hp}/${tracked.state.maxHp}`}
                          </span>
                          {entry.faction === 'enemy' && (
                            <button
                              type="button"
                              className="btn-xs"
                              title="查阅怪物图鉴与已看破情报"
                              style={{ marginLeft: 4, padding: '0 4px', fontSize: 10 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                void openScaledModal({
                                  id: POPOVER_IDS.UTILITY_MODAL,
                                  url: resolveExtensionUrl('modal', {
                                    modal: 'weakness_analyze',
                                    targetId: entry.tokenId,
                                    viewOnly: '1',
                                  }),
                                  height: 600,
                                  width: 540,
                                });
                              }}
                            >
                              图鉴
                            </button>
                          )}
                          {(profile?.reactionsPerRound ?? 0) > 1 &&
                            (entry.turnSlot ?? 1) === 1 && (() => {
                              const maxReac = profile!.reactionsPerRound!;
                              const usedReac =
                                (tracked.state.turn.baseReactionUsed ? 1 : 0) +
                                tracked.state.turn.extraReactionsUsed;
                              const remReac = Math.max(0, maxReac - usedReac);
                              return isGm ? (
                                <button
                                  type="button"
                                  className={`btn-xs ${remReac === 0 ? '' : 'accent'}`}
                                  disabled={busy}
                                  title="点击消耗 1 次首领反应（耗尽后再点重置回满，切回首动自动刷新）"
                                  style={{ marginLeft: 4, padding: '0 4px', fontSize: 10 }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleCycleBossReaction(entry.tokenId, maxReac, name);
                                  }}
                                >
                                  反应 {remReac}/{maxReac}
                                </button>
                              ) : (
                                <span
                                  style={{ marginLeft: 4, fontSize: 10, opacity: remReac === 0 ? 0.55 : 0.9 }}
                                >
                                  反应 {remReac}/{maxReac}
                                </span>
                              );
                            })()}
                          {isGm &&
                            profile?.regenMode &&
                            profile.regenMode !== 'none' &&
                            (entry.turnSlot ?? 1) === 1 && (
                              <button
                                type="button"
                                className={`btn-xs ${tracked.state.regenBlocked ? 'danger' : ''}`}
                                disabled={busy}
                                title={
                                  tracked.state.regenBlocked
                                    ? '当前已封锁回合初自动再生，点击恢复'
                                    : '点击封锁该单位回合初自动再生（如 3F 收音机干扰生效）'
                                }
                                style={{ marginLeft: 4, padding: '0 4px', fontSize: 10 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleRegenBlock(entry.tokenId, name);
                                }}
                              >
                                {tracked.state.regenBlocked ? '已封再生' : '封再生'}
                              </button>
                            )}
                          {isGm &&
                            entry.faction === 'enemy' &&
                            (entry.turnSlot ?? 1) === 1 &&
                            (tracked.state.statuses.some((s) => s.id === 'invisible') ||
                              (tracked.state.extraBadges ?? []).includes('phase_glitch')) && (
                              <button
                                type="button"
                                className="btn-xs accent"
                                disabled={busy}
                                title="3F 望远镜光学锁帧 / 强光照破：解除【虚化/隐形】50% 失手率，强制打断【飞行】坠地并陷入 1 轮【目眩+失衡半速】"
                                style={{ marginLeft: 4, padding: '0 4px', fontSize: 10 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleTelescopeBreakPhase(entry.tokenId, name);
                                }}
                              >
                                望远镜破虚
                              </button>
                            )}
                          {entry.faction !== 'enemy' && profile?.kind !== 'animal' && (
                            <span>
                              压力 {tracked.state.stress}/{tracked.state.stressMax}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {!isGm && (((canBlockSwapThis && (Boolean(curTurnEntry && claimedCharIds.includes(curTurnEntry.charId)) || claimedCharIds.includes(entry.charId))) || isOwnReadyUnit)) && (
                    <div className="init-ops" onClick={(e) => e.stopPropagation()}>
                      {canBlockSwapThis && (Boolean(curTurnEntry && claimedCharIds.includes(curTurnEntry.charId)) || claimedCharIds.includes(entry.charId)) && (
                        <button
                          type="button"
                          className="btn-xs accent"
                          disabled={busy}
                          title="同阵营相邻区块自由切手：由该队友先行动"
                          onClick={() => void handleBlockSwap(idx)}
                        >
                          换先手
                        </button>
                      )}
                      {isOwnReadyUnit && (
                        <button
                          type="button"
                          className="btn-xs accent"
                          disabled={busy}
                          title="触发已声明的准备动作并插队到当前行动位"
                          onClick={() => void handleJumpInTurn(idx)}
                        >
                          触发插队
                        </button>
                      )}
                    </div>
                  )}
                  {isGm && (<div className="init-ops" onClick={(e) => e.stopPropagation()}>
                    {isHiddenEntry ? (
                      <>
                        {combat.active && (entry.turnSlot ?? 1) === 1 && (
                          <button
                            type="button"
                            className="btn-xs danger"
                            disabled={busy}
                            title="取消隐藏并立刻插队到当前行动位，挂偷袭就绪（首击令目标措手不及禁闪避/反击）"
                            onClick={() => void handleRevealHidden(entry.tokenId, true)}
                          >
                            偷袭现身
                          </button>
                        )}
                        {(entry.turnSlot ?? 1) === 1 && (
                          <button
                            type="button"
                            className="btn-xs accent"
                            disabled={busy}
                            title="取消隐藏并留在原有 DEX 顺位等待轮到"
                            onClick={() => void handleRevealHidden(entry.tokenId, false)}
                          >
                            现身
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {canBlockSwapThis && (
                          <button
                            type="button"
                            className="btn-xs accent"
                            disabled={busy}
                            title="同阵营相邻区块自由切手：由该单位先动（原当前顺位顺延）"
                            onClick={() => void handleBlockSwap(idx)}
                          >
                            换先手
                          </button>
                        )}
                        {entry.faction !== 'pc' && (entry.turnSlot ?? 1) === 1 && (
                          <button
                            type="button"
                            className="btn-xs"
                            disabled={busy}
                            title="藏入隐藏先攻位（对玩家不可见、切回合自动跳过）"
                            onClick={() => void handleToggleHidden(entry.tokenId, true)}
                          >
                            隐匿
                          </button>
                        )}
                      </>
                    )}
                    {!isHiddenEntry && combat.active && idx !== combat.activeIndex && (
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={busy}
                        title="直接将当前回合切换给此单位"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void handleSetActiveTurnIndex(idx);
                        }}
                      >
                        ▶
                      </button>
                    )}
                    <button type="button" className="btn-xs" title="上移(延迟/准备改位)" onClick={() => void handleReorder(idx, -1)}>
                      ↑
                    </button>
                    <button type="button" className="btn-xs" title="下移(延迟/准备改位)" onClick={() => void handleReorder(idx, 1)}>
                      ↓
                    </button>
                    {!isHiddenEntry && combat.active && idx !== combat.activeIndex && (
                      entry.isDelayed || Boolean(tracked?.state.readyAction?.active)
                    ) && (
                      <button
                        type="button"
                        className="btn-xs accent"
                        title="立刻插队到当前回合行动"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void handleJumpInTurn(idx);
                        }}
                      >
                        插队
                      </button>
                    )}
                    {!isHiddenEntry && (
                      <button type="button" className="btn-xs" title="标记延迟" onClick={() => void handleToggleDelay(idx)}>
                        延迟
                      </button>
                    )}
                    <button type="button" className="btn-xs danger" title="移出先攻" onClick={() => void handleRemoveEntry(entry.tokenId)}>
                      ×
                    </button>
                  </div>)}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}