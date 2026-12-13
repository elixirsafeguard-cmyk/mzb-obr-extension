import { emitCrossIframeEvent, subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  POPOVER_IDS,
} from '../types/metadata';
import type { SkillKey } from '../types/rules';
import { useExtensionStore } from '../store/useExtensionStore';
import { formatRollSummary, isSuccessLevel, rollCoCCheck } from '../rules/diceEngine';
import {
  buildMonsterIntelSlots,
  collectAnalyzeSkillOptions,
  computeWeaknessCheckModifiers,
  getBestiaryEntry,
  getEffectiveEnemyIntel,
  getIntelPicksForLevel,
  getWoundFogTier,
  countUnlockedIntelSlots,
  INTEL_CATEGORY_LABELS,
  INTEL_CATEGORY_ORDER,
  isNoCoreWeaknessConfirmed,
  NO_CORE_WEAKNESS_CONFIRMED_ID,
  KNOWLEDGE_DOMAINS,
  RARITY_LABELS,
  type IntelSlot,
} from '../rules/weaknessRules';
import { patchRoomBestiary, patchSceneCombat, writeTokenCombat } from '../obr/storage';
import { broadcastLog, broadcastSfx } from '../obr/broadcast';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { syncTokenHud, syncTokensHudByCharId } from '../obr/tokenHudRenderer';
import { evaluateTargetActionReach } from '../geometry/floorDistance';

interface WeaknessAnalyzeModalProps {
  initialActorId: string;
  initialTargetId: string;
  initialViewOnly?: boolean;
  initialEventId?: string;
  initialSpectate?: boolean;
}

const CATEGORY_ORDER = INTEL_CATEGORY_ORDER;

const LEVEL_LABELS: Record<string, string> = {
  critical: '大成功 (01)',
  extreme: '极难成功',
  hard: '困难成功',
  regular: '常规成功',
  fail: '失败',
  failure: '失败',
  fumble: '大失败',
};

export function WeaknessAnalyzeModal({
  initialActorId,
  initialTargetId,
  initialViewOnly = false,
  initialEventId = '',
  initialSpectate = false,
}: WeaknessAnalyzeModalProps) {
  const {
    obrReady,
    playerRole,
    simulatePcView,
    roster,
    bestiary,
    combat,
    sceneTokens,
    sceneEnv,
    gridDpi,
  } = useExtensionStore();

  const isGm = playerRole === 'GM' && !simulatePcView;

  const enemyTokens = useMemo(() => {
    const hiddenEntryIds = new Set(
      combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
    );
    return Object.values(sceneTokens)
      .filter((t) => {
        const p = roster.characters[t.state.charId];
        const isEnemy = t.state.faction === 'enemy' || p?.kind === 'npc';
        if (!isEnemy) return false;
        // 对 PL 严格隐藏未唤醒/隐匿中的静物道具，防止弱点看破下拉框提前剧透
        if (!isGm && (t.state.hiddenFromPlayers || hiddenEntryIds.has(t.id))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sceneTokens, roster.characters, combat.entries, isGm]);

  const [targetTokenId, setTargetTokenId] = useState(initialTargetId);
  const [selectedSkillKey, setSelectedSkillKey] = useState<string>('');
  const [manualBonus, setManualBonus] = useState(0);
  const [manualPenalty, setManualPenalty] = useState(0);
  const [aidedCheck, setAidedCheck] = useState(false);
  const [kpRevealAllPreview, setKpRevealAllPreview] = useState(true);

  const [busy, setBusy] = useState(false);
  const [rollBanner, setRollBanner] = useState('');
  const [surfaceHint, setSurfaceHint] = useState('');
  const [pendingPicks, setPendingPicks] = useState(0);
  const [pendingTrainedDeep, setPendingTrainedDeep] = useState(false);
  const [pickedSlotIds, setPickedSlotIds] = useState<string[]>([]);
  const [spectateResolved, setSpectateResolved] = useState(false);

  const emitWeaknessSync = (patch: {
    targetId?: string;
    rollBanner?: string;
    surfaceHint?: string;
    pendingPicks?: number;
    pickedSlotIds?: string[];
    resolved?: boolean;
  }) => {
    if (!initialEventId || initialViewOnly || initialSpectate || !obrReady || OBR.isReady === false) return;
    void OBR.player
      .getId()
      .catch(() => '')
      .then((senderId) =>
        emitCrossIframeEvent({
          type: 'WEAKNESS_MODAL_SYNC',
          eventId: initialEventId,
          ...patch,
          senderId,
        }).catch(() => {})
      );
  };

  useEffect(() => {
    if (!initialEventId || !initialSpectate) return;
    return subscribeCrossIframeEvent((payload) => {
      if (payload.type !== 'WEAKNESS_MODAL_SYNC' || payload.eventId !== initialEventId) return;
      if (payload.targetId) setTargetTokenId(payload.targetId);
      if (typeof payload.rollBanner === 'string') setRollBanner(payload.rollBanner);
      if (typeof payload.surfaceHint === 'string') setSurfaceHint(payload.surfaceHint);
      if (typeof payload.pendingPicks === 'number') setPendingPicks(payload.pendingPicks);
      if (Array.isArray(payload.pickedSlotIds)) setPickedSlotIds(payload.pickedSlotIds);
      if (typeof payload.resolved === 'boolean') setSpectateResolved(payload.resolved);
    });
  }, [initialEventId, initialSpectate]);

  const actorToken = initialActorId ? sceneTokens[initialActorId] : undefined;
  const actorProfile = actorToken ? roster.characters[actorToken.state.charId] : undefined;

  const enemyReachMap = useMemo(() => {
    const map: Record<string, { reachable: boolean; tagText: string }> = {};
    for (const t of enemyTokens) {
      if (initialViewOnly || !actorToken) {
        map[t.id] = { reachable: true, tagText: '' };
        continue;
      }
      const tp = roster.characters[t.state.charId];
      const reach = evaluateTargetActionReach({
        mode: 'ranged',
        maxRangeGrids: 24,
        attackerPos: actorToken.position,
        targetPos: t.position,
        dpi: gridDpi || 150,
        attackerSizeGrids: actorProfile?.sizeGrids ?? 1,
        targetSizeGrids: tp?.sizeGrids ?? 1,
        floorZones: sceneEnv.floorZones,
        floorLinks: sceneEnv.floorLinks,
        walls: sceneEnv.walls,
      });
      map[t.id] = { reachable: reach.reachable, tagText: reach.tagText };
    }
    return map;
  }, [
    enemyTokens,
    initialViewOnly,
    actorToken,
    actorProfile?.sizeGrids,
    roster.characters,
    gridDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
  ]);

  useEffect(() => {
    if (
      targetTokenId &&
      sceneTokens[targetTokenId] &&
      (initialViewOnly || enemyReachMap[targetTokenId]?.reachable)
    ) {
      return;
    }
    if (
      initialTargetId &&
      sceneTokens[initialTargetId] &&
      (initialViewOnly || enemyReachMap[initialTargetId]?.reachable)
    ) {
      setTargetTokenId(initialTargetId);
      return;
    }
    const firstReachable = enemyTokens.find((t) => enemyReachMap[t.id]?.reachable);
    if (firstReachable) {
      setTargetTokenId(firstReachable.id);
    } else if (initialViewOnly && enemyTokens.length > 0) {
      setTargetTokenId(enemyTokens[0].id);
    } else if (!initialViewOnly) {
      setTargetTokenId('');
    }
  }, [targetTokenId, initialTargetId, sceneTokens, enemyTokens, enemyReachMap, initialViewOnly]);

  useEffect(() => {
    if (!initialEventId || initialViewOnly || initialSpectate || !targetTokenId || !obrReady) return;
    emitWeaknessSync({ targetId: targetTokenId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTokenId, obrReady]);

  const targetToken = targetTokenId ? sceneTokens[targetTokenId] : undefined;
  const targetProfile = targetToken ? roster.characters[targetToken.state.charId] : undefined;
  const targetCharId = targetToken?.state.charId ?? '';

  const targetDisplayName =
    targetToken?.state.customName ?? targetProfile?.name ?? targetToken?.name ?? '未选择目标';
  const actorDisplayName =
    actorToken?.state.customName ?? actorProfile?.name ?? actorToken?.name ?? '调查员';

  const effectiveIntel = useMemo(
    () => getEffectiveEnemyIntel(targetProfile),
    [targetProfile]
  );

  const allSlots = useMemo(
    () => (targetProfile ? buildMonsterIntelSlots(targetProfile) : []),
    [targetProfile]
  );

  const bestiaryEntry = useMemo(
    () => (targetCharId ? getBestiaryEntry(targetCharId, bestiary) : { unlockedIds: [] }),
    [targetCharId, bestiary]
  );
  const unlockedSet = useMemo(() => new Set(bestiaryEntry.unlockedIds), [bestiaryEntry.unlockedIds]);
  const hasAnyCoreWeaknessSlot = useMemo(
    () => allSlots.some((s) => s.isCoreWeakness),
    [allSlots]
  );
  const noCoreWeaknessConfirmed = useMemo(
    () => isNoCoreWeaknessConfirmed(targetCharId, bestiary),
    [targetCharId, bestiary]
  );
  const realUnlockedCount = useMemo(
    () => countUnlockedIntelSlots(allSlots, bestiaryEntry),
    [allSlots, bestiaryEntry]
  );

  const skillGroups = useMemo(
    () => collectAnalyzeSkillOptions(actorProfile, targetProfile, actorToken?.state),
    [actorProfile, targetProfile, actorToken?.state]
  );

  const allSkillOptions = useMemo(
    () => [...skillGroups.trainedOptions, ...skillGroups.generalOptions],
    [skillGroups]
  );

  useEffect(() => {
    if (allSkillOptions.length === 0) return;
    const current = allSkillOptions.find(
      (o) => `${o.isTrainedDeep ? 't' : 'g'}:${o.key}` === selectedSkillKey
    );
    if (!current || current.disabled) {
      const firstValid = allSkillOptions.find((o) => !o.disabled) ?? allSkillOptions[0];
      setSelectedSkillKey(`${firstValid.isTrainedDeep ? 't' : 'g'}:${firstValid.key}`);
    }
  }, [allSkillOptions, selectedSkillKey]);

  const activeSkillOption = useMemo(() => {
    return (
      allSkillOptions.find((o) => `${o.isTrainedDeep ? 't' : 'g'}:${o.key}` === selectedSkillKey) ??
      allSkillOptions.find((o) => !o.disabled) ??
      allSkillOptions[0]
    );
  }, [allSkillOptions, selectedSkillKey]);

  const autoMods = useMemo(() => {
    if (!activeSkillOption) {
      return {
        bonusDice: 0,
        penaltyDice: 0,
        netDice: 0,
        reasons: [],
        preCombatClueActive: false,
        blocked: false,
      };
    }
    return computeWeaknessCheckModifiers({
      actorToken,
      actorProfile,
      targetProfile,
      bestiary,
      skillKey: activeSkillOption.key as SkillKey | 'int',
      isTrainedDeep: activeSkillOption.isTrainedDeep,
      aided: aidedCheck,
    });
  }, [activeSkillOption, actorToken, actorProfile, targetProfile, bestiary, aidedCheck]);

  const finalNetDice = Math.max(
    -2,
    Math.min(2, autoMods.netDice + manualBonus - manualPenalty)
  );
  const finalBonusDice = finalNetDice > 0 ? finalNetDice : 0;
  const finalPenaltyDice = finalNetDice < 0 ? -finalNetDice : 0;

  const attemptedActors = targetCharId ? combat.weaknessAttempts?.[targetCharId] ?? [] : [];
  const alreadyAttempted = Boolean(
    actorToken && attemptedActors.includes(actorToken.state.charId)
  );

  const canRunCheck = Boolean(
    !initialViewOnly &&
      actorToken &&
      targetToken &&
      enemyReachMap[targetToken.id]?.reachable &&
      targetProfile &&
      activeSkillOption &&
      !activeSkillOption.disabled &&
      !autoMods.blocked &&
      !alreadyAttempted &&
      pendingPicks === 0
  );

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const handleRollAnalyze = async () => {
    if (
      !actorToken ||
      !targetToken ||
      !targetProfile ||
      !activeSkillOption ||
      activeSkillOption.disabled ||
      autoMods.blocked ||
      busy
    ) {
      return;
    }
    setBusy(true);
    try {
      const roll = rollCoCCheck({
        target: activeSkillOption.value,
        bonusDice: finalBonusDice,
        penaltyDice: finalPenaltyDice,
      });
      void broadcastSfx(
        roll.level === 'critical'
          ? 'roll_crit'
          : roll.level === 'fumble'
          ? 'roll_fumble'
          : 'dice_roll'
      );

      // 若本次检定享受了同伴【援助他人】给予的一次性 +1 奖励骰，投骰后立即核销，防止自由动作无限白嫖
      if (actorToken.state.aidedAttackBonus) {
        const nextActorState = { ...actorToken.state, aidedAttackBonus: false };
        await writeTokenCombat(actorToken.id, (prev) =>
          prev ? { ...prev, aidedAttackBonus: false } : prev
        );
        await syncTokenHud(actorToken.id, nextActorState, {
          profile: actorProfile,
          combatRound: combat.round,
          ...(combat.active ? { combatActive: true } : {}),
        });
      }

      // 自由动作（不消耗行动槽）：通过串行锁记录本场冷却 & 成功时挂上校射点杀同轮标记
      const prevAttempts = combat.weaknessAttempts ?? {};
      await patchSceneCombat((latest) => {
        const latestAttempts = latest.weaknessAttempts ?? prevAttempts;
        const list = latestAttempts[targetCharId] ?? [];
        const nextList = list.includes(actorToken.state.charId)
          ? list
          : [...list, actorToken.state.charId];
        return {
          ...latest,
          weaknessAttempts: {
            ...latestAttempts,
            [targetCharId]: nextList,
          },
          ...(isSuccessLevel(roll.level)
            ? {
                spotterMarks: {
                  ...(latest.spotterMarks ?? {}),
                  [targetCharId]: {
                    byCharId: actorToken.state.charId,
                    round: latest.round,
                  },
                },
              }
            : {}),
        };
      });

      const levelTxt = LEVEL_LABELS[roll.level] ?? roll.level;
      const modeLabel = activeSkillOption.isTrainedDeep ? '深度弱点看破' : '通用行为研判';
      const summary = formatRollSummary(roll);

      if (isSuccessLevel(roll.level)) {
        let freeNoWeaknessNote = '';
        if (
          activeSkillOption.isTrainedDeep &&
          !hasAnyCoreWeaknessSlot &&
          !noCoreWeaknessConfirmed
        ) {
          await patchRoomBestiary((latest) => {
            const latestEntry = getBestiaryEntry(targetCharId, latest);
            const mergedConfirm = Array.from(
              new Set([...latestEntry.unlockedIds, NO_CORE_WEAKNESS_CONFIRMED_ID])
            );
            return {
              ...latest,
              version: 1,
              entries: {
                ...latest.entries,
                [targetCharId]: {
                  ...latestEntry,
                  unlockedIds: mergedConfirm,
                },
              },
            };
          });
          freeNoWeaknessNote = '（已免费确认：该目标无特定核心弱点，不消耗情报条数）';
        }

        const rawPicks = getIntelPicksForLevel(roll.level);
        const eligibleLocked = allSlots.filter(
          (s) => !unlockedSet.has(s.id) && (activeSkillOption.isTrainedDeep || s.generalAllowed)
        );
        const actualPicks = Math.min(rawPicks, eligibleLocked.length);
        if (actorToken && actorToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: actorToken.id,
            charId: actorToken.state.charId,
            name: actorDisplayName,
            faction: 'pc',
            delta: {
              knowledgeResults: Math.max(1, actualPicks),
              teamAssists: 1,
              crits: roll.level === 'critical' ? 1 : 0,
              extremes: roll.level === 'extreme' ? 1 : 0,
            },
          });
        }
        setSurfaceHint('');
        if (actualPicks > 0) {
          setPendingPicks(actualPicks);
          setPendingTrainedDeep(activeSkillOption.isTrainedDeep);
          setPickedSlotIds([]);
          const bannerMsg = `[成功] ${actorDisplayName}【${activeSkillOption.label}】${modeLabel} ${levelTxt}（${summary}）！${freeNoWeaknessNote}请在下方勾选 ${actualPicks} 条情报揭露。`;
          setRollBanner(bannerMsg);
          emitWeaknessSync({
            targetId: targetTokenId,
            rollBanner: bannerMsg,
            surfaceHint: '',
            pendingPicks: actualPicks,
            pickedSlotIds: [],
            resolved: false,
          });
        } else {
          const bannerMsg = `[成功] ${actorDisplayName}【${activeSkillOption.label}】${modeLabel} ${levelTxt}（${summary}）${freeNoWeaknessNote || '，目标当前权限下可解锁情报已全部明牌。'}`;
          setRollBanner(bannerMsg);
          emitWeaknessSync({
            targetId: targetTokenId,
            rollBanner: bannerMsg,
            surfaceHint: '',
            pendingPicks: 0,
            pickedSlotIds: [],
            resolved: true,
          });
          await broadcastLog(
            'roll',
            `弱点看破：${targetDisplayName}`,
            `${actorDisplayName} 以【${activeSkillOption.label}】执行${modeLabel}【${levelTxt}】(${summary})${freeNoWeaknessNote || '；可看破条目均已解锁。'}`,
            roll,
            true
          );
        }
      } else {
        const hint =
          effectiveIntel.surfaceAggro?.trim() ||
          '表层仇恨倾向：优先盯住造成高额伤害或发出显著声光威胁的目标。';
        setSurfaceHint(hint);
        const failBanner = `[未果] ${actorDisplayName}【${activeSkillOption.label}】${modeLabel} ${levelTxt}（${summary}）。虽未看破深层机制，但辨识出表层仇恨倾向。`;
        setRollBanner(failBanner);
        emitWeaknessSync({
          targetId: targetTokenId,
          rollBanner: failBanner,
          surfaceHint: hint,
          pendingPicks: 0,
          pickedSlotIds: [],
          resolved: true,
        });
        await broadcastLog(
          'roll',
          `弱点看破未果：${targetDisplayName}`,
          `${actorDisplayName} 以【${activeSkillOption.label}】执行${modeLabel}【${levelTxt}】(${summary})｜表层仇恨倾向：${hint}`,
          roll,
          true
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const togglePickSlot = (slotId: string) => {
    if (initialSpectate) return;
    let nextPicks = pickedSlotIds;
    if (pickedSlotIds.includes(slotId)) {
      nextPicks = pickedSlotIds.filter((id) => id !== slotId);
    } else if (pickedSlotIds.length < pendingPicks) {
      nextPicks = [...pickedSlotIds, slotId];
    }
    setPickedSlotIds(nextPicks);
    emitWeaknessSync({ pickedSlotIds: nextPicks });
  };

  const handleConfirmPicks = async () => {
    if (!targetProfile || pickedSlotIds.length === 0 || busy) return;
    setBusy(true);
    try {
      const nextBestiary = await patchRoomBestiary((latest) => {
        const latestEntry = getBestiaryEntry(targetCharId, latest);
        const mergedIds = Array.from(new Set([...latestEntry.unlockedIds, ...pickedSlotIds]));
        return {
          ...latest,
          version: 1,
          entries: {
            ...latest.entries,
            [targetCharId]: {
              ...latestEntry,
              unlockedIds: mergedIds,
            },
          },
        };
      });

      const newlyUnlocked = allSlots.filter((s) => pickedSlotIds.includes(s.id));
      const hpJustRevealed = pickedSlotIds.includes('hp');
      const coreJustRevealed = newlyUnlocked.some((s) => s.isCoreWeakness);

      if (coreJustRevealed) {
        await patchSceneCombat((latest) => {
          if (latest.exposedWeaknessCharIds.includes(targetCharId)) return null;
          return {
            ...latest,
            exposedWeaknessCharIds: [...latest.exposedWeaknessCharIds, targetCharId],
          };
        });
      }

      if (hpJustRevealed) {
        await syncTokensHudByCharId(targetCharId, {
          profile: targetProfile,
          combatRound: combat.round,
          bestiary: nextBestiary,
        });
      }

      const detailLines = newlyUnlocked.map(
        (s) => `【${INTEL_CATEGORY_LABELS[s.category]} · ${s.title}】${s.content}`
      );
      if (coreJustRevealed) {
        detailLines.push('[核心弱点] 已揭露核心弱点：全队后续针对该弱点发起攻击或战技获得 +1 奖励骰！');
      }
      if (hpJustRevealed) {
        detailLines.push('[生命值看破] 已看破 HP 与护甲：场上所有同类敌人现已显示具体生命值。');
      }

      await broadcastLog(
        'system',
        `情报揭露 · ${targetDisplayName}`,
        `${actorDisplayName} 看破了 ${newlyUnlocked.length} 项情报（跨战斗永久收录图鉴）\n${detailLines.join('\n')}`
      );

      setPendingPicks(0);
      setPickedSlotIds([]);
      const doneBanner = `【${actorDisplayName}】已成功揭露 ${newlyUnlocked.length} 项情报并同步至全队图鉴！`;
      setRollBanner(doneBanner);
      emitWeaknessSync({
        targetId: targetTokenId,
        rollBanner: doneBanner,
        pendingPicks: 0,
        pickedSlotIds: [],
        resolved: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleKpToggleSlot = async (slot: IntelSlot) => {
    if (!isGm || !targetProfile || busy) return;
    setBusy(true);
    try {
      const nextBestiary = await patchRoomBestiary((latest) => {
        const latestEntry = getBestiaryEntry(targetCharId, latest);
        const exists = latestEntry.unlockedIds.includes(slot.id);
        const nextIds = exists
          ? latestEntry.unlockedIds.filter((id) => id !== slot.id)
          : [...latestEntry.unlockedIds, slot.id];
        return {
          ...latest,
          version: 1,
          entries: {
            ...latest.entries,
            [targetCharId]: {
              ...latestEntry,
              unlockedIds: nextIds,
            },
          },
        };
      });
      if (slot.id === 'hp') {
        await syncTokensHudByCharId(targetCharId, {
          profile: targetProfile,
          combatRound: combat.round,
          bestiary: nextBestiary,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleKpToggleClue = async () => {
    if (!isGm || !targetCharId || busy) return;
    setBusy(true);
    try {
      const nextVal = !autoMods.preCombatClueActive;
      await patchRoomBestiary((latest) => {
        const latestEntry = getBestiaryEntry(targetCharId, latest);
        return {
          ...latest,
          version: 1,
          entries: {
            ...latest.entries,
            [targetCharId]: {
              ...latestEntry,
              preCombatClue: nextVal,
            },
          },
        };
      });
    } finally {
      setBusy(false);
    }
  };

  const handleKpResetCooldown = async () => {
    if (!isGm || !targetCharId || busy) return;
    setBusy(true);
    try {
      await patchSceneCombat((latest) => {
        const nextAttempts = { ...(latest.weaknessAttempts ?? {}) };
        delete nextAttempts[targetCharId];
        return { ...latest, weaknessAttempts: nextAttempts };
      });
      await OBR.notification.show(`已重置【${targetDisplayName}】本场看破冷却（新阶段/异状）`, 'SUCCESS');
    } finally {
      setBusy(false);
    }
  };

  const handleKpRevealOrClearAll = async (reveal: boolean) => {
    if (!isGm || !targetProfile || busy) return;
    setBusy(true);
    try {
      const nextIds = reveal ? allSlots.map((s) => s.id) : [];
      const nextBestiary = await patchRoomBestiary((latest) => {
        const latestEntry = getBestiaryEntry(targetCharId, latest);
        return {
          ...latest,
          version: 1,
          entries: {
            ...latest.entries,
            [targetCharId]: {
              ...latestEntry,
              unlockedIds: nextIds,
            },
          },
        };
      });
      await syncTokensHudByCharId(targetCharId, {
        profile: targetProfile,
        combatRound: combat.round,
        bestiary: nextBestiary,
      });
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return (
      <div className="win98-modal" style={{ padding: 14 }}>
        正在加载房间数据…
      </div>
    );
  }

  const domainLabels =
    effectiveIntel.domains && effectiveIntel.domains.length > 0
      ? effectiveIntel.domains
          .map((d) => KNOWLEDGE_DOMAINS.find((k) => k.id === d)?.shortLabel ?? d)
          .join(' / ')
      : '未限定（全五大学科适用）';

  const fogTier = targetToken
    ? getWoundFogTier(targetToken.state.hp, targetToken.state.maxHp)
    : null;
  const hpUnlocked = unlockedSet.has('hp');

  return (
    <div
      className="win98-modal"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        padding: 10,
        boxSizing: 'border-box',
        gap: 8,
        overflow: 'hidden',
      }}
    >
      {/* 顶栏 */}
      <div
        className="win98-titlebar"
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
      >
        <span>
          {initialViewOnly ? '怪物图鉴与已看破情报' : `弱点看破与知识检定 · ${actorDisplayName}`}
        </span>
        <button type="button" className="btn-xs" onClick={closeModal}>
          ×
        </button>
      </div>

      {/* 目标选择与基础信息 */}
      <div className="win98-panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ fontWeight: 700, fontSize: 12 }}>观察目标</label>
          <select
            value={targetTokenId}
            disabled={pendingPicks > 0}
            onChange={(e) => {
              setTargetTokenId(e.target.value);
              setRollBanner('');
              setSurfaceHint('');
            }}
            style={{ flex: 1, minWidth: 160 }}
          >
            {enemyTokens.length === 0 && <option value="">（当前场景无已绑定敌方棋子）</option>}
            {!initialViewOnly &&
              enemyTokens.length > 0 &&
              !enemyTokens.some((t) => enemyReachMap[t.id]?.reachable) && (
                <option value="" disabled>
                  （视野范围内无可选敌方目标）
                </option>
              )}
            {enemyTokens.map((t) => {
              const p = roster.characters[t.state.charId];
              const name = t.state.customName ?? p?.name ?? t.name;
              const tSlots = p ? buildMonsterIntelSlots(p) : [];
              const uCount = countUnlockedIntelSlots(tSlots, getBestiaryEntry(t.state.charId, bestiary));
              const tCount = tSlots.length;
              const reach = enemyReachMap[t.id];
              const dis = !initialViewOnly && !reach?.reachable;
              return (
                <option key={t.id} value={t.id} disabled={dis}>
                  {name}（已看破 {uCount}/{tCount}）{!initialViewOnly ? reach?.tagText ?? '' : ''}
                </option>
              );
            })}
          </select>
          {targetToken && fogTier && (
            <span
              className="badge"
              style={{
                background: hpUnlocked || isGm ? '#1f4e3d' : fogTier.fill,
                color: '#fff',
                padding: '2px 6px',
                fontSize: 11,
              }}
            >
              {hpUnlocked || isGm
                ? targetProfile?.immuneToDamage
                  ? 'HP 免疫'
                  : `HP ${targetToken.state.hp}/${targetToken.state.maxHp}`
                : `伤势：${fogTier.label}`}
            </span>
          )}
        </div>

        {targetProfile && (
          <div className="muted" style={{ fontSize: 11, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <span>适用学科：<b>{domainLabels}</b></span>
            <span>稀有度：<b>{RARITY_LABELS[effectiveIntel.rarity ?? 'standard']}</b></span>
            {autoMods.preCombatClueActive && <span style={{ color: '#0b6b2f', fontWeight: 700 }}>[战前线索] 已免除稀有惩罚骰</span>}
            <span>图鉴进度：<b>{realUnlockedCount}/{allSlots.length}</b>（跨战继承）</span>
          </div>
        )}
      </div>

      {/* 检定操作区（非纯查看模式显示） */}
      {!initialViewOnly && targetProfile && actorToken && (
        <div className="win98-panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {alreadyAttempted && !isGm ? (
            <div style={{ fontSize: 12, color: '#9c2b2b', fontWeight: 700 }}>
              [已冷却] {actorDisplayName} 本场战斗已对【{targetProfile.name}】尝试过看破。需等待目标进入新阶段/暴露异状后由 KP 重置，或由其他同伴尝试。
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ fontWeight: 700, fontSize: 12 }}>检定技能</label>
                <select
                  value={selectedSkillKey}
                  disabled={pendingPicks > 0 || busy}
                  onChange={(e) => setSelectedSkillKey(e.target.value)}
                  style={{ flex: 1, minWidth: 190 }}
                >
                  {skillGroups.trainedOptions.length > 0 && (
                    <optgroup label="[受训] 深度看破（可开全部 4 大类含核心弱点）">
                      {skillGroups.trainedOptions.map((o) => (
                        <option key={`t:${o.key}`} value={`t:${o.key}`}>
                          {o.label} ({o.value}%){o.isExpert ? ' [专家 +1 奖励骰]' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="[通用] 行为研判（仅可开仇恨 / 感官 / 精确HP）">
                    {skillGroups.generalOptions.map((o) => (
                      <option key={`g:${o.key}`} value={`g:${o.key}`} disabled={o.disabled}>
                        {o.label} ({o.value}%){o.disabled ? ` [不可用: ${o.key === 'listen' ? '耳聋' : '目盲'}]` : ''}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 3 }}>
                  <input
                    type="checkbox"
                    checked={aidedCheck}
                    disabled={pendingPicks > 0}
                    onChange={(e) => setAidedCheck(e.target.checked)}
                  />
                  同伴援助(+1 奖励骰)
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
                <span>自动修正：{autoMods.reasons.join('，') || '无'}</span>
                <label>
                  手动奖励骰
                  <input
                    type="number"
                    min={0}
                    max={2}
                    value={manualBonus}
                    disabled={pendingPicks > 0}
                    onChange={(e) => setManualBonus(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                    style={{ width: 38, marginLeft: 4 }}
                  />
                </label>
                <label>
                  手动惩罚骰
                  <input
                    type="number"
                    min={0}
                    max={2}
                    value={manualPenalty}
                    disabled={pendingPicks > 0}
                    onChange={(e) => setManualPenalty(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                    style={{ width: 38, marginLeft: 4 }}
                  />
                </label>
                <span style={{ fontWeight: 700, color: finalNetDice > 0 ? '#0b6b2f' : finalNetDice < 0 ? '#9c2b2b' : '#333' }}>
                  最终：{finalNetDice > 0 ? `+${finalNetDice} 奖励骰` : finalNetDice < 0 ? `+${-finalNetDice} 惩罚骰` : '常规无修正'}
                </span>
              </div>

              {(activeSkillOption?.disabled || autoMods.blocked) && (
                <div style={{ fontSize: 11, color: '#b91c1c', fontWeight: 700 }}>
                  [感官受限] {activeSkillOption?.disabledReason ?? autoMods.blockedReason ?? '当前状态禁止使用该感官技能进行弱点看破，请切换其他技能。'}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, color: '#1d5c2b', fontWeight: 600 }}>
                  [自由动作] 不消耗行动槽、不引发借机（每人对同种怪本战限 1 次）
                </span>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canRunCheck || busy}
                  onClick={() => void handleRollAnalyze()}
                >
                  投掷看破检定（常规/困难 1 项 · 极难/大成功 2 项）
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* 结果横幅与选条目确认栏 */}
      {initialSpectate && (
        <div
          style={{
            background: '#ffffe1',
            border: '1px solid #000080',
            padding: '4px 8px',
            fontSize: 11.5,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <span>
            <strong>[观战中]</strong>{' '}
            {spectateResolved
              ? `${actorDisplayName} 已完成本次弱点看破，图鉴情报已更新。`
              : `${actorDisplayName} 正在看破【${targetDisplayName}】的弱点，请等待结果...`}
          </span>
          <button type="button" className="btn-xs accent" onClick={closeModal}>
            {spectateResolved ? '收起观战窗' : '先关闭'}
          </button>
        </div>
      )}
      {rollBanner && (
        <div
          className="win98-panel"
          style={{
            padding: 8,
            background: pendingPicks > 0 ? '#fffbe6' : '#f3f7ff',
            border: '1px solid #8a7a2c',
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 700 }}>{rollBanner}</div>
          {surfaceHint && (
            <div style={{ marginTop: 4, color: '#444' }}>
              <b>[表层仇恨倾向] </b>{surfaceHint}
            </div>
          )}
          {pendingPicks > 0 && (
            <div style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                已选择 <b>{pickedSlotIds.length} / {pendingPicks}</b> 项（
                {pendingTrainedDeep ? '受训深度看破：可任选下方未解锁项' : '通用研判：仅可选带有 [通用可选] 标记的情报'}）
              </span>
              <button
                type="button"
                className="btn-primary"
                disabled={pickedSlotIds.length === 0 || busy}
                onClick={() => void handleConfirmPicks()}
              >
                确认揭露所选情报 ({pickedSlotIds.length}/{pendingPicks})
              </button>
            </div>
          )}
        </div>
      )}

      {/* KP 专属管理栏 */}
      {isGm && targetProfile && (
        <div
          className="win98-panel"
          style={{
            padding: '5px 8px',
            display: 'flex',
            gap: 6,
            flexWrap: 'wrap',
            alignItems: 'center',
            fontSize: 11,
            background: '#eef2f7',
          }}
        >
          <b>KP 管理：</b>
          <label style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <input
              type="checkbox"
              checked={kpRevealAllPreview}
              onChange={(e) => setKpRevealAllPreview(e.target.checked)}
            />
            KP透视全文
          </label>
          <button type="button" className="btn-xs" disabled={busy} onClick={() => void handleKpToggleClue()}>
            {autoMods.preCombatClueActive ? '取消战前线索' : '标记战前线索(免除惩罚骰)'}
          </button>
          <button type="button" className="btn-xs" disabled={busy} onClick={() => void handleKpResetCooldown()}>
            重置本场冷却({attemptedActors.length}人)
          </button>
          <button type="button" className="btn-xs" disabled={busy} onClick={() => void handleKpRevealOrClearAll(true)}>
            全部公开
          </button>
          <button type="button" className="btn-xs" disabled={busy} onClick={() => void handleKpRevealOrClearAll(false)}>
            清空图鉴
          </button>
        </div>
      )}

      {/* 做法 A 四大类细分子条目图鉴列表 */}
      <div
        className="win98-panel"
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {!targetProfile ? (
          targetToken ? (
            <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
              <strong>【{targetDisplayName}】的原档案已从角色库移除</strong>，当前仅保留地图上的战场状态（
              {isGm
                ? `HP ${targetToken.state.hp}/${targetToken.state.maxHp}`
                : `伤势：${getWoundFogTier(targetToken.state.hp, targetToken.state.maxHp).label}`}
              ）。如需查阅或解锁弱点图鉴，请 KP 在「档案」页将其重新绑定至对应怪物档案。
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 12 }}>
              当前场景没有可查阅的敌方档案。请先在角色库绑定敌方棋子。
            </div>
          )
        ) : (
          CATEGORY_ORDER.map((cat) => {
            const slots = allSlots.filter((s) => s.category === cat);
            if (slots.length === 0 && cat !== 'core_weakness') return null;
            return (
              <div key={cat} style={{ borderBottom: '1px solid #c8c8c8', paddingBottom: 6 }}>
                <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 4, color: cat === 'core_weakness' ? '#9c1d1d' : '#1b3a5c' }}>
                  {cat === 'core_weakness' ? '[核心] ' : '· '}
                  {INTEL_CATEGORY_LABELS[cat]}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {cat === 'core_weakness' && slots.length === 0 && (
                    <div
                      style={{
                        padding: '5px 7px',
                        background: noCoreWeaknessConfirmed ? '#f4f9f4' : '#f2f2f2',
                        border: noCoreWeaknessConfirmed ? '1px solid #88b888' : '1px dashed #a8a8a8',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ fontWeight: 700, color: noCoreWeaknessConfirmed ? '#1d5c2b' : '#444' }}>
                        {noCoreWeaknessConfirmed
                          ? '[已确认] 无特定核心弱点'
                          : '[未知] 核心弱点状况未知'}
                      </div>
                      <div style={{ marginTop: 3, fontSize: 11, color: '#555' }}>
                        {noCoreWeaknessConfirmed
                          ? '经受训深度剖析确认，该目标没有致命死穴或特定媒介弱点（不触发全队针对弱点 +1 奖励骰）。'
                          : isGm && kpRevealAllPreview
                          ? '(仅KP可见) 该档案未配置核心弱点；玩家通过受训深度看破时将自动免费确认「无核心弱点」，不消耗情报条数。'
                          : '尚未通过受训深度看破确认该目标是否存在致命死穴（若目标并无核心弱点，受训看破成功时将自动免费确认，不消耗情报条数）。'}
                      </div>
                    </div>
                  )}
                  {slots.map((slot) => {
                    const isUnlocked = unlockedSet.has(slot.id);
                    const canPickNow =
                      pendingPicks > 0 &&
                      !isUnlocked &&
                      (pendingTrainedDeep || slot.generalAllowed);
                    const isPicked = pickedSlotIds.includes(slot.id);
                    const showContent = isUnlocked || (isGm && kpRevealAllPreview);

                    return (
                      <div
                        key={slot.id}
                        style={{
                          padding: '5px 7px',
                          background: isPicked
                            ? '#fff3c4'
                            : isUnlocked
                            ? slot.isCoreWeakness
                              ? '#fff0f0'
                              : '#f6fff6'
                            : '#f2f2f2',
                          border: isPicked
                            ? '1px solid #c98a00'
                            : isUnlocked
                            ? '1px solid #88b888'
                            : '1px dashed #a8a8a8',
                          fontSize: 12,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            {canPickNow && (
                              <input
                                type="checkbox"
                                checked={isPicked}
                                disabled={!isPicked && pickedSlotIds.length >= pendingPicks}
                                onChange={() => togglePickSlot(slot.id)}
                              />
                            )}
                            <span style={{ fontWeight: 700 }}>
                              {isUnlocked ? '[明牌] ' : '[未知] '}
                              {slot.title}
                            </span>
                            {slot.generalAllowed && !isUnlocked && (
                              <span style={{ fontSize: 10, color: '#24668a', background: '#e2f2fb', padding: '0 4px' }}>
                                通用可选
                              </span>
                            )}
                            {slot.isCoreWeakness && (
                              <span style={{ fontSize: 10, color: '#9c1d1d', background: '#fde4e4', padding: '0 4px' }}>
                                核心弱点：全队 +1 奖励骰
                              </span>
                            )}
                            {!isUnlocked && isGm && kpRevealAllPreview && (
                              <span style={{ fontSize: 10, color: '#666' }}>(仅KP可见)</span>
                            )}
                          </div>
                          {isGm && pendingPicks === 0 && (
                            <button
                              type="button"
                              className="btn-xs"
                              disabled={busy}
                              onClick={() => void handleKpToggleSlot(slot)}
                            >
                              {isUnlocked ? '隐藏' : '公开'}
                            </button>
                          )}
                        </div>
                        <div style={{ marginTop: 3, fontSize: 11, color: showContent ? '#1d1d1d' : '#777' }}>
                          {showContent ? slot.content : '尚未看破——通过弱点看破检定后即可勾选揭露具体内容。'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
