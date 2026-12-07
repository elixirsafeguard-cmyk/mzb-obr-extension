import { emitCrossIframeEvent, subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  POPOVER_IDS,
  type IntelCategory,
  type RoomBestiaryMetadata,
  type SceneCombatMetadata,
} from '../types/metadata';
import type { SkillKey } from '../types/rules';
import { useExtensionStore } from '../store/useExtensionStore';
import { ACTION_CATALOG, consumeActionInTurn } from '../rules/actionStateMachine';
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
  isNoCoreWeaknessConfirmed,
  NO_CORE_WEAKNESS_CONFIRMED_ID,
  KNOWLEDGE_DOMAINS,
  RARITY_LABELS,
  type IntelSlot,
} from '../rules/weaknessRules';
import { patchSceneCombat, writeRoomBestiary, writeSceneCombat, writeTokenCombat, readSceneCombat } from '../obr/storage';
import { broadcastLog } from '../obr/broadcast';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { syncTokenHud, syncTokensHudByCharId } from '../obr/tokenHudRenderer';

interface WeaknessAnalyzeModalProps {
  initialActorId: string;
  initialTargetId: string;
  initialViewOnly?: boolean;
  initialEventId?: string;
  initialSpectate?: boolean;
}

const CATEGORY_ORDER: IntelCategory[] = [
  'aggro_senses',
  'defense_hp',
  'special_red',
  'core_weakness',
];

const LEVEL_LABELS: Record<string, string> = {
  critical: '大成功 (01)',
  extreme: '极难成功',
  hard: '困难成功',
  regular: '常规成功',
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
    initObrListeners,
  } = useExtensionStore();

  useEffect(() => {
    return initObrListeners();
  }, [initObrListeners]);

  const isGm = playerRole === 'GM' && !simulatePcView;

  const enemyTokens = useMemo(() => {
    return Object.values(sceneTokens)
      .filter((t) => {
        const p = roster.characters[t.state.charId];
        return t.state.faction === 'enemy' || p?.kind === 'npc';
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sceneTokens, roster.characters]);

  const [targetTokenId, setTargetTokenId] = useState(initialTargetId);
  const [selectedSkillKey, setSelectedSkillKey] = useState<string>('');
  const [manualBonus, setManualBonus] = useState(0);
  const [manualPenalty, setManualPenalty] = useState(0);
  const [aidedCheck, setAidedCheck] = useState(false);
  const [consumeAction, setConsumeAction] = useState(!initialViewOnly);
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
    if (!initialEventId || initialViewOnly || initialSpectate) return;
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

  useEffect(() => {
    if (targetTokenId && sceneTokens[targetTokenId]) return;
    if (initialTargetId && sceneTokens[initialTargetId]) {
      setTargetTokenId(initialTargetId);
      return;
    }
    if (enemyTokens.length > 0) {
      setTargetTokenId(enemyTokens[0].id);
    }
  }, [targetTokenId, initialTargetId, sceneTokens, enemyTokens]);

  useEffect(() => {
    if (!initialEventId || initialViewOnly || initialSpectate || !targetTokenId) return;
    emitWeaknessSync({ targetId: targetTokenId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTokenId]);

  const actorToken = initialActorId ? sceneTokens[initialActorId] : undefined;
  const actorProfile = actorToken ? roster.characters[actorToken.state.charId] : undefined;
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
    () => collectAnalyzeSkillOptions(actorProfile, targetProfile),
    [actorProfile, targetProfile]
  );

  const allSkillOptions = useMemo(
    () => [...skillGroups.trainedOptions, ...skillGroups.generalOptions],
    [skillGroups]
  );

  useEffect(() => {
    if (allSkillOptions.length === 0) return;
    if (!allSkillOptions.some((o) => `${o.isTrainedDeep ? 't' : 'g'}:${o.key}` === selectedSkillKey)) {
      const first = allSkillOptions[0];
      setSelectedSkillKey(`${first.isTrainedDeep ? 't' : 'g'}:${first.key}`);
    }
  }, [allSkillOptions, selectedSkillKey]);

  const activeSkillOption = useMemo(() => {
    return (
      allSkillOptions.find((o) => `${o.isTrainedDeep ? 't' : 'g'}:${o.key}` === selectedSkillKey) ??
      allSkillOptions[0]
    );
  }, [allSkillOptions, selectedSkillKey]);

  const autoMods = useMemo(() => {
    if (!activeSkillOption) {
      return { bonusDice: 0, penaltyDice: 0, netDice: 0, reasons: [], preCombatClueActive: false };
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
      targetProfile &&
      activeSkillOption &&
      !alreadyAttempted &&
      pendingPicks === 0
  );

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const handleRollAnalyze = async () => {
    if (!actorToken || !targetToken || !targetProfile || !activeSkillOption || busy) return;
    setBusy(true);
    try {
      const roll = rollCoCCheck({
        target: activeSkillOption.value,
        bonusDice: finalBonusDice,
        penaltyDice: finalPenaltyDice,
      });

      // 1. 消耗标准动作
      if (consumeAction) {
        const def = ACTION_CATALOG.find((a) => a.id === 'weakness_analyze');
        if (def) {
          const computedMeta = {
            ...def,
            enabled: true,
            provokesAoO: false,
            triggersDyingRuptureWarning: false,
            canUseHalfMoveBonus: false,
          };
          const nextTurn = consumeActionInTurn(actorToken.state.turn, computedMeta);
          const nextState = { ...actorToken.state, turn: nextTurn };
          await writeTokenCombat(actorToken.id, () => nextState);
          await syncTokenHud(actorToken.id, nextState, {
            profile: actorProfile,
            combatRound: combat.round,
            bestiary,
          });
        }
      }

      // 2. 记录本场冷却 & 成功时挂上校射点杀同轮标记
      const prevAttempts = combat.weaknessAttempts ?? {};
      const list = prevAttempts[targetCharId] ?? [];
      const nextList = list.includes(actorToken.state.charId)
        ? list
        : [...list, actorToken.state.charId];
      const { combat: latestCombat } = await readSceneCombat();
      const baseCombat =
        latestCombat.entries.length > 0 || latestCombat.active ? latestCombat : combat;
      const nextCombat: SceneCombatMetadata = {
        ...baseCombat,
        weaknessAttempts: {
          ...(baseCombat.weaknessAttempts ?? prevAttempts),
          [targetCharId]: nextList,
        },
        ...(isSuccessLevel(roll.level)
          ? {
              spotterMarks: {
                ...(baseCombat.spotterMarks ?? {}),
                [targetCharId]: {
                  byCharId: actorToken.state.charId,
                  round: baseCombat.round,
                },
              },
            }
          : {}),
      };
      await writeSceneCombat(nextCombat);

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
          const mergedConfirm = Array.from(
            new Set([...bestiaryEntry.unlockedIds, NO_CORE_WEAKNESS_CONFIRMED_ID])
          );
          await writeRoomBestiary({
            version: 1,
            entries: {
              ...bestiary.entries,
              [targetCharId]: {
                ...bestiaryEntry,
                unlockedIds: mergedConfirm,
              },
            },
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
            `弱点看破 · ${targetDisplayName}`,
            `${actorDisplayName} 以【${activeSkillOption.label}】执行${modeLabel}【${levelTxt}】(${summary})${freeNoWeaknessNote || '；可看破条目均已解锁。'}`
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
          `弱点看破未果 · ${targetDisplayName}`,
          `${actorDisplayName} 以【${activeSkillOption.label}】执行${modeLabel}【${levelTxt}】(${summary})｜表层仇恨倾向：${hint}`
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
      const mergedIds = Array.from(new Set([...bestiaryEntry.unlockedIds, ...pickedSlotIds]));
      const nextBestiary: RoomBestiaryMetadata = {
        version: 1,
        entries: {
          ...bestiary.entries,
          [targetCharId]: {
            ...bestiaryEntry,
            unlockedIds: mergedIds,
          },
        },
      };
      await writeRoomBestiary(nextBestiary);

      const newlyUnlocked = allSlots.filter((s) => pickedSlotIds.includes(s.id));
      const hpJustRevealed = pickedSlotIds.includes('hp');
      const coreJustRevealed = newlyUnlocked.some((s) => s.isCoreWeakness);

      if (coreJustRevealed) {
        const { combat: latestCombat2 } = await readSceneCombat();
        const baseCombat2 =
          latestCombat2.entries.length > 0 || latestCombat2.active ? latestCombat2 : combat;
        if (!baseCombat2.exposedWeaknessCharIds.includes(targetCharId)) {
          await writeSceneCombat({
            ...baseCombat2,
            exposedWeaknessCharIds: [...baseCombat2.exposedWeaknessCharIds, targetCharId],
          });
        }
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
        detailLines.push('[迷雾驱散] 已驱散 HP 迷雾：场上所有同类单位立即显示精确像素血条。');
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
      const exists = unlockedSet.has(slot.id);
      const nextIds = exists
        ? bestiaryEntry.unlockedIds.filter((id) => id !== slot.id)
        : [...bestiaryEntry.unlockedIds, slot.id];
      const nextBestiary: RoomBestiaryMetadata = {
        version: 1,
        entries: {
          ...bestiary.entries,
          [targetCharId]: {
            ...bestiaryEntry,
            unlockedIds: nextIds,
          },
        },
      };
      await writeRoomBestiary(nextBestiary);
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
      const nextBestiary: RoomBestiaryMetadata = {
        version: 1,
        entries: {
          ...bestiary.entries,
          [targetCharId]: {
            ...bestiaryEntry,
            preCombatClue: nextVal,
          },
        },
      };
      await writeRoomBestiary(nextBestiary);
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
      const nextBestiary: RoomBestiaryMetadata = {
        version: 1,
        entries: {
          ...bestiary.entries,
          [targetCharId]: {
            ...bestiaryEntry,
            unlockedIds: nextIds,
          },
        },
      };
      await writeRoomBestiary(nextBestiary);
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
        正在连接 OBR 房间数据…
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
            {enemyTokens.map((t) => {
              const p = roster.characters[t.state.charId];
              const name = t.state.customName ?? p?.name ?? t.name;
              const tSlots = p ? buildMonsterIntelSlots(p) : [];
              const uCount = countUnlockedIntelSlots(tSlots, getBestiaryEntry(t.state.charId, bestiary));
              const tCount = tSlots.length;
              return (
                <option key={t.id} value={t.id}>
                  {name}（已看破 {uCount}/{tCount}）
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
            {autoMods.preCombatClueActive && <span style={{ color: '#0b6b2f', fontWeight: 700 }}>[免惩] 战前线索已免惩</span>}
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
                          {o.label} ({o.value}%){o.isExpert ? ' [专家+1奖]' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="[通用] 行为研判（仅可开仇恨 / 感官 / 精确HP）">
                    {skillGroups.generalOptions.map((o) => (
                      <option key={`g:${o.key}`} value={`g:${o.key}`}>
                        {o.label} ({o.value}%)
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
                  同伴援助(+1奖)
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
                <span>自动修正：{autoMods.reasons.join(' · ') || '无'}</span>
                <label>
                  手动+奖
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
                  手动+惩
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

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={consumeAction}
                    disabled={pendingPicks > 0}
                    onChange={(e) => setConsumeAction(e.target.checked)}
                  />
                  消耗 1 个标准动作（不引发借机）
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canRunCheck || busy}
                  onClick={() => void handleRollAnalyze()}
                >
                  投掷看破检定（常1 / 困2 / 极3 / 大成4）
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
            <strong>[全桌观战同步]</strong>{' '}
            {spectateResolved
              ? `${actorDisplayName} 已完成本次弱点看破，图鉴情报已全队同步。`
              : `正在实时同步【${actorDisplayName}】对【${targetDisplayName}】的弱点看破与情报揭露（只读）...`}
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
                {pendingTrainedDeep ? '受训深度看破：可任选下方未解锁项' : '通用研判：仅可选标记 [通用可选] 的槽位'}）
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
            {autoMods.preCombatClueActive ? '取消战前线索' : '标记战前线索(免惩)'}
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
                                核心弱点·全队+1奖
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
