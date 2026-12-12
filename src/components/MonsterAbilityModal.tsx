import { useEffect, useMemo, useRef, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  POPOVER_IDS,
  type TokenCombatMetadata,
  type WeaponProfile,
} from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { closeScaledModal } from '../rules/uiScale';
import {
  ACTION_CATALOG,
  consumeActionInTurn,
} from '../rules/actionStateMachine';
import { partitionModalResultLines } from '../rules/logSummaryFormatter';
import {
  formatRollSummary,
  isSuccessLevel,
  rollCoCCheck,
  rollDiceFormula,
} from '../rules/diceEngine';
import {
  addOrRefreshStatus,
  applyStressToToken,
  STATUS_LABELS,
} from '../rules/statusRules';
import {
  applyNextAttackBuffToToken,
  computeCappedStressDelta,
  inferMonsterAbilitySpec,
} from '../rules/monsterAbilities';
import {
  dedupeInitiativeEntries,
  patchSceneCombat,
  writeTokenCombat,
  writeTokensCombatBatch,
} from '../obr/storage';
import {
  buildInitiativeEntriesForToken,
  sortInitiativeEntries,
} from '../obr/turnSettlement';
import { syncAllSceneTokensHud, syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog, broadcastSfx, sendBroadcast } from '../obr/broadcast';
import { emitCrossIframeEvent, subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import { tryClaimEventResolutionLock } from '../obr/modalConflictGuard';
import { isDefaultDormantPropSkin } from '../rules/tokenSkins';
import { createFreshTurnState } from '../rules/constants';
import { evaluateTargetActionReach } from '../geometry/floorDistance';

export interface MonsterAbilityModalProps {
  casterId: string;
  weaponId: string;
  initialTargetId?: string;
  eventId?: string;
  readOnly?: boolean;
}

export function MonsterAbilityModal({
  casterId,
  weaponId,
  initialTargetId = '',
  eventId = '',
  readOnly = false,
}: MonsterAbilityModalProps) {
  const { obrReady, roster, bestiary, combat, sceneTokens, sceneEnv, gridDpi, initObrListeners } =
    useExtensionStore();

  useEffect(() => {
    return initObrListeners();
  }, [initObrListeners]);

  const casterTok = sceneTokens[casterId];
  const casterProf = casterTok ? roster.characters[casterTok.state.charId] : undefined;
  const casterName = casterTok
    ? casterTok.state.customName ?? casterProf?.name ?? casterTok.name
    : '未知怪物';

  const weapon: WeaponProfile | undefined = useMemo(() => {
    if (!casterProf) return undefined;
    return casterProf.weapons.find((w) => w.id === weaponId) ?? casterProf.weapons[0];
  }, [casterProf, weaponId]);

  const spec = useMemo(
    () => (weapon ? inferMonsterAbilitySpec(weapon, casterProf) : null),
    [weapon, casterProf]
  );

  // 人类调查员目标池（排除动物伙伴与已阵亡角色）
  // 场上人类 PC 目标池（开战时严格优先取 combat.entries 内的现役 PC，避免远端备用地图同名棋子混入）
  const humanPcTokens = useMemo(() => {
    const activeCombatPcIds = new Set(
      combat.entries.filter((e) => e.faction === 'pc').map((e) => e.tokenId)
    );
    const filterByActiveEntries = combat.active && activeCombatPcIds.size > 0;
    return Object.values(sceneTokens)
      .filter((t) => {
        if (t.state.faction !== 'pc') return false;
        if (filterByActiveEntries && !activeCombatPcIds.has(t.id)) return false;
        const p = roster.characters[t.state.charId];
        if (p?.kind === 'animal') return false;
        if ((t.state.extraBadges ?? []).includes('dead')) return false;
        return true;
      })
      .map((t) => {
        const p = roster.characters[t.state.charId];
        const maxRange =
          weapon?.baseRangeGrids && weapon.baseRangeGrids > 0
            ? weapon.maxRangeGrids ?? weapon.baseRangeGrids
            : 24;
        const reach = casterTok
          ? evaluateTargetActionReach({
              mode: 'ranged',
              maxRangeGrids: maxRange,
              attackerPos: casterTok.position,
              targetPos: t.position,
              dpi: gridDpi || 150,
              attackerSizeGrids: casterProf?.sizeGrids ?? 1,
              targetSizeGrids: p?.sizeGrids ?? 1,
              floorZones: sceneEnv.floorZones,
              floorLinks: sceneEnv.floorLinks,
              walls: sceneEnv.walls,
              checkLineOfSight: spec?.scope === 'single',
            })
          : { reachable: true, distanceGrids: 0, tagText: '' };
        return {
          token: t,
          profile: p,
          name: t.state.customName ?? p?.name ?? t.name,
          pow: p?.stats.pow ?? 50,
          distGrids: reach.distanceGrids,
          inRange: reach.reachable,
          reachTag: reach.tagText,
        };
      })
      .sort((a, b) => {
        if (a.inRange !== b.inRange) return a.inRange ? -1 : 1;
        return a.distGrids - b.distGrids;
      });
  }, [
    sceneTokens,
    roster.characters,
    casterTok,
    casterProf?.sizeGrids,
    weapon,
    spec?.scope,
    gridDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
    combat.active,
    combat.entries,
  ]);

  // 场上敌方友军道具池（用于覆写唤醒 & 功率过载增幅）
  const enemyAllies = useMemo(() => {
    const hiddenEntryIds = new Set(
      combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
    );
    return Object.values(sceneTokens)
      .filter((t) => {
        if (t.id === casterId || t.state.faction !== 'enemy') return false;
        return true;
      })
      .map((t) => {
        const p = roster.characters[t.state.charId];
        const isDormant = Boolean(t.state.hiddenFromPlayers || hiddenEntryIds.has(t.id));
        const isAlive = t.state.hp > 0 && !(t.state.extraBadges ?? []).includes('dead');
        const isProp = isDefaultDormantPropSkin(p);
        return {
          token: t,
          profile: p,
          name: t.state.customName ?? p?.name ?? t.name,
          isDormant,
          isAlive,
          isProp,
        };
      });
  }, [sceneTokens, casterId, roster.characters, combat.entries]);

  const activeLivingAllies = useMemo(
    () => enemyAllies.filter((a) => !a.isDormant && a.isAlive),
    [enemyAllies]
  );
  const dormantProps = useMemo(
    () => enemyAllies.filter((a) => a.isDormant && a.isAlive),
    [enemyAllies]
  );
  const redCircleLockedPcs = useMemo(
    () => humanPcTokens.filter((pc) => pc.token.state.redCircle.active),
    [humanPcTokens]
  );

  // 可调参数状态
  const [selectedPcIds, setSelectedPcIds] = useState<string[]>([]);
  const [selectedPropIds, setSelectedPropIds] = useState<string[]>([]);
  const [failFormula, setFailFormula] = useState('3d6');
  const [passFormula, setPassFormula] = useState('1d6');
  const [capBelowHalf, setCapBelowHalf] = useState(false);
  const [powBonusDice, setPowBonusDice] = useState(0);
  const [powPenaltyDice, setPowPenaltyDice] = useState(0);
  const [buffBonusDice, setBuffBonusDice] = useState(1);
  const [buffExtraDamage, setBuffExtraDamage] = useState(2);
  const [redCircleFormula, setRedCircleFormula] = useState('2d6');
  const [consumeStdAction, setConsumeStdAction] = useState(true);

  const [busy, setBusy] = useState(false);
  const [resolvedLines, setResolvedLines] = useState<string[]>([]);
  const [resolvedTitle, setResolvedTitle] = useState('');
  const initSelectionDoneRef = useRef(false);

  useEffect(() => {
    initSelectionDoneRef.current = false;
  }, [weaponId, spec?.kind]);

  useEffect(() => {
    if (!eventId) return;
    return subscribeCrossIframeEvent((payload) => {
      if (payload.type !== 'MONSTER_ABILITY_RESOLVED' || payload.eventId !== eventId) return;
      setResolvedTitle(payload.title);
      setResolvedLines(payload.lines);
    });
  }, [eventId]);

  const broadcastResolvedToSpectators = (title: string, lines: string[]) => {
    if (!eventId || readOnly) return;
    void OBR.player
      .getId()
      .catch(() => '')
      .then((senderId) =>
        emitCrossIframeEvent({
          type: 'MONSTER_ABILITY_RESOLVED',
          eventId,
          title,
          lines,
          senderId,
        }).catch(() => {})
      );
  };

  useEffect(() => {
    if (!spec) return;
    if (initSelectionDoneRef.current) return;
    if (spec.kind === 'pow_stress_wave') {
      if (humanPcTokens.length === 0) return;
      initSelectionDoneRef.current = true;
      setFailFormula(spec.failStressFormula ?? '3d6');
      setPassFormula(spec.passStressFormula ?? '1d6');
      setCapBelowHalf(Boolean(spec.capBelowHalf));
      if (spec.scope === 'single') {
        const inRangePool = humanPcTokens.filter((x) => x.inRange);
        const defaultSingle =
          (initialTargetId && inRangePool.some((x) => x.token.id === initialTargetId)
            ? initialTargetId
            : inRangePool[0]?.token.id) ?? '';
        setSelectedPcIds(defaultSingle ? [defaultSingle] : []);
      } else {
        setSelectedPcIds(humanPcTokens.filter((x) => x.inRange).map((x) => x.token.id));
      }
    } else if (spec.kind === 'awaken_props') {
      initSelectionDoneRef.current = true;
      const maxActive = spec.maxActiveOnField ?? 3;
      const maxCast = spec.maxAwakenPerCast ?? 2;
      const slotsLeft = Math.max(0, maxActive - activeLivingAllies.length);
      const autoPickCount = Math.min(maxCast, slotsLeft);
      setSelectedPropIds(dormantProps.slice(0, autoPickCount).map((p) => p.token.id));
    } else if (spec.kind === 'overload_buff') {
      initSelectionDoneRef.current = true;
      setBuffBonusDice(spec.buffBonusDice ?? 1);
      setBuffExtraDamage(spec.buffExtraDamage ?? 2);
      setRedCircleFormula(spec.redCircleStressFormula ?? '2d6');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在目标池首次就绪时初始化默认勾选项，避免覆盖用户手动调整
  }, [spec, initialTargetId, humanPcTokens.length, dormantProps.length, activeLivingAllies.length]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const consumeCasterStandardAction = async (recordLabel: string): Promise<TokenCombatMetadata | null> => {
    if (!casterTok) return null;
    if (!consumeStdAction) return casterTok.state;
    const def = ACTION_CATALOG.find((a) => a.id === 'melee_attack');
    if (!def) return casterTok.state;
    const nextTurn = consumeActionInTurn(casterTok.state.turn, {
      ...def,
      enabled: true,
      provokesAoO: false,
      triggersDyingRuptureWarning: false,
      canUseHalfMoveBonus: false,
    });
    nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), recordLabel];
    return { ...casterTok.state, turn: nextTurn };
  };

  const handleResolve = async () => {
    if (!casterTok || !weapon || !spec || busy || resolvedLines.length > 0) return;
    if (eventId && !tryClaimEventResolutionLock(eventId)) return;

    setBusy(true);
    try {
      const roundPrefix = combat.active ? `[第${combat.round}轮] ` : '';
      const lines: string[] = [];

      if (spec.kind === 'pow_stress_wave') {
        const picked = humanPcTokens.filter((pc) => selectedPcIds.includes(pc.token.id));
        if (picked.length === 0) {
          await OBR.notification.show('请至少勾选 1 名调查员目标', 'WARNING');
          setBusy(false);
          return;
        }
        const batchUpdates: Array<{
          tokenId: string;
          updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
        }> = [];
        const casterAfter = await consumeCasterStandardAction(weapon.name);
        if (casterAfter) {
          batchUpdates.push({ tokenId: casterTok.id, updater: () => casterAfter });
        }

        const thresholdPrompts: Array<{ tokenId: string }> = [];
        const overloadPrompts: Array<{
          tokenId: string;
          anomalyId: string;
          solidified: boolean;
        }> = [];

        for (const pc of picked) {
          const check = rollCoCCheck({
            target: pc.pow,
            bonusDice: powBonusDice,
            penaltyDice: powPenaltyDice,
          });
          const passed = isSuccessLevel(check.level);
          const expr = passed ? passFormula : failFormula;
          const rolled = rollDiceFormula(expr);
          const capRes = computeCappedStressDelta(pc.token.state, rolled.total, capBelowHalf);
          const sr = applyStressToToken(pc.token.state, pc.profile, capRes.appliedDelta);
          batchUpdates.push({ tokenId: pc.token.id, updater: () => sr.nextToken });

          const flags: string[] = [];
          if (capRes.wasCapped) flags.push('首次加压不过半保护');
          if (sr.triggeredThreshold50) {
            flags.push('触发50%崩压重伤!');
            thresholdPrompts.push({ tokenId: pc.token.id });
          }
          if (sr.triggeredOverload100 && sr.overloadAnomaly) {
            flags.push(`100%疯狂过载:${sr.overloadAnomaly.name}!`);
            overloadPrompts.push({
              tokenId: pc.token.id,
              anomalyId: sr.overloadAnomaly.id,
              solidified: sr.solidifiedUsed,
            });
          }
          lines.push(
            `${pc.name} POW(${pc.pow}) ${formatRollSummary(check)} → ${expr}=${rolled.total}，实加 +${capRes.appliedDelta} 压力 (${sr.nextToken.stress}/${sr.nextToken.stressMax})${
              flags.length > 0 ? ` [${flags.join('·')}]` : ''
            }`
          );
        }

        if (spec.sfxSlot) {
          void broadcastSfx(spec.sfxSlot as Parameters<typeof broadcastSfx>[0]);
        }
        await writeTokensCombatBatch(batchUpdates);
        await syncAllSceneTokensHud({
          combatActive: combat.active,
          combatRound: combat.round,
          roster,
          bestiary,
        });
        for (const tp of thresholdPrompts) {
          await sendBroadcast({
            type: 'PROMPT_THRESHOLD_50',
            targetTokenId: tp.tokenId,
            options: ['deafened', 'dazzled', 'nauseated', 'exhausted'],
          });
        }
        for (const op of overloadPrompts) {
          await sendBroadcast({
            type: 'PROMPT_OVERLOAD_100',
            targetTokenId: op.tokenId,
            anomalyId: op.anomalyId as import('../types/rules').AnomalyId,
            solidified: op.solidified,
          });
        }

        const title = `${roundPrefix}${casterName} 发动【${weapon.name}】（POW 压力波）`;
        await broadcastLog('stress', title, lines.join('；'), undefined, Boolean(spec.sfxSlot));
        setResolvedTitle(title);
        setResolvedLines(lines);
        broadcastResolvedToSpectators(title, lines);
      } else if (spec.kind === 'awaken_props') {
        const maxActive = spec.maxActiveOnField ?? 3;
        const maxCast = spec.maxAwakenPerCast ?? 2;
        const slotsLeft = Math.max(0, maxActive - activeLivingAllies.length);
        const maxAllowed = Math.min(maxCast, slotsLeft);
        if (maxAllowed <= 0) {
          await OBR.notification.show(
            `场上已同时存活 ${activeLivingAllies.length}/${maxActive} 件活化道具，已达同场上限，无法继续唤醒`,
            'WARNING'
          );
          setBusy(false);
          return;
        }
        const pickedProps = dormantProps
          .filter((p) => selectedPropIds.includes(p.token.id))
          .slice(0, maxAllowed);
        if (pickedProps.length === 0) {
          await OBR.notification.show('请至少勾选 1 件待唤醒的休眠静物', 'WARNING');
          setBusy(false);
          return;
        }
        const batchUpdates: Array<{
          tokenId: string;
          updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
        }> = [];
        const casterAfter = await consumeCasterStandardAction(
          `${weapon.name}(唤醒${pickedProps.length}件)`
        );
        if (casterAfter) {
          batchUpdates.push({ tokenId: casterTok.id, updater: () => casterAfter });
        }

        for (const prop of pickedProps) {
          const awakenedState: TokenCombatMetadata = {
            ...prop.token.state,
            hiddenFromPlayers: undefined,
            turn: createFreshTurnState(prop.token.state.turn.flatFooted.redCircleLocked),
          };
          batchUpdates.push({ tokenId: prop.token.id, updater: () => awakenedState });
          lines.push(`【${prop.name}】已活化苏醒并加入先攻`);
        }

        await writeTokensCombatBatch(batchUpdates);

        // 通过串行锁同步解除先攻隐匿或自动按 DEX 插入先攻顺位，严格保留当前 (tokenId, turnSlot) 防止多动单位指针跳回第 1/2 动
        const pickedIdSet = new Set(pickedProps.map((p) => p.token.id));
        await patchSceneCombat((latest) => {
          const curEntry = latest.active ? latest.entries[latest.activeIndex] : undefined;
          const curActiveId = curEntry?.tokenId;
          const curActiveSlot = curEntry?.turnSlot ?? 1;
          let nextEntries = latest.entries.map((e) =>
            pickedIdSet.has(e.tokenId) ? { ...e, hiddenFromPlayers: undefined } : e
          );
          const existingIds = new Set(nextEntries.map((e) => e.tokenId));
          const additions = pickedProps
            .filter((p) => !existingIds.has(p.token.id))
            .flatMap((p) =>
              buildInitiativeEntriesForToken({
                tokenId: p.token.id,
                charId: p.token.state.charId,
                dex: p.profile?.stats.dex ?? 50,
                faction: p.token.state.faction,
                turnsPerRound: p.profile?.turnsPerRound,
                hiddenFromPlayers: false,
              })
            );
          if (additions.length > 0) {
            nextEntries = dedupeInitiativeEntries(sortInitiativeEntries([...nextEntries, ...additions]));
          }
          const matchedIdx = curActiveId
            ? nextEntries.findIndex(
                (e) => e.tokenId === curActiveId && (e.turnSlot ?? 1) === curActiveSlot
              )
            : -1;
          const fallbackIdx =
            matchedIdx >= 0
              ? matchedIdx
              : curActiveId
              ? nextEntries.findIndex((e) => e.tokenId === curActiveId)
              : latest.activeIndex;
          const nextActiveIndex = fallbackIdx >= 0 ? fallbackIdx : latest.activeIndex;
          return { ...latest, entries: nextEntries, activeIndex: nextActiveIndex };
        });

        if (spec.sfxSlot) {
          void broadcastSfx(spec.sfxSlot as Parameters<typeof broadcastSfx>[0]);
        }
        await syncAllSceneTokensHud({
          combatActive: combat.active,
          combatRound: combat.round,
          roster,
          bestiary,
        });
        const title = `${roundPrefix}${casterName} 发动【${weapon.name}】（唤醒 ${pickedProps.length} 件静物）`;
        await broadcastLog('status', title, lines.join('；'), undefined, Boolean(spec.sfxSlot));
        setResolvedTitle(title);
        setResolvedLines(lines);
        broadcastResolvedToSpectators(title, lines);
      } else if (spec.kind === 'overload_buff') {
        const batchUpdates: Array<{
          tokenId: string;
          updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
        }> = [];
        const casterAfter = await consumeCasterStandardAction(weapon.name);
        if (casterAfter) {
          batchUpdates.push({ tokenId: casterTok.id, updater: () => casterAfter });
        }

        for (const ally of activeLivingAllies) {
          const buffed = applyNextAttackBuffToToken(ally.token.state, {
            bonusDice: buffBonusDice,
            extraDamage: buffExtraDamage,
            label: weapon.name,
          });
          batchUpdates.push({ tokenId: ally.token.id, updater: () => buffed });
          lines.push(
            `友方【${ally.name}】获得【${weapon.name}】强化：下次攻击 +${buffBonusDice} 奖励骰、伤害 +${buffExtraDamage}`
          );
        }
        if (activeLivingAllies.length === 0) {
          lines.push('场上当前无已活化的友方道具可接受增幅');
        }

        const thresholdPrompts: Array<{ tokenId: string }> = [];
        const overloadPrompts: Array<{
          tokenId: string;
          anomalyId: string;
          solidified: boolean;
        }> = [];
        for (const pc of redCircleLockedPcs) {
          const rolled = rollDiceFormula(redCircleFormula);
          const sr = applyStressToToken(pc.token.state, pc.profile, rolled.total);
          batchUpdates.push({ tokenId: pc.token.id, updater: () => sr.nextToken });
          const flags: string[] = [];
          if (sr.triggeredThreshold50) {
            flags.push('触发50%崩压重伤!');
            thresholdPrompts.push({ tokenId: pc.token.id });
          }
          if (sr.triggeredOverload100 && sr.overloadAnomaly) {
            flags.push(`100%疯狂过载:${sr.overloadAnomaly.name}!`);
            overloadPrompts.push({
              tokenId: pc.token.id,
              anomalyId: sr.overloadAnomaly.id,
              solidified: sr.solidifiedUsed,
            });
          }
          lines.push(
            `仇恨锁定目标【${pc.name}】承受噪音压力 ${redCircleFormula}=${rolled.total} (${sr.nextToken.stress}/${sr.nextToken.stressMax})${
              flags.length > 0 ? ` [${flags.join('·')}]` : ''
            }`
          );
        }
        if (redCircleLockedPcs.length === 0) {
          lines.push('场上当前无被仇恨锁定的调查员');
        }

        if (spec.sfxSlot) {
          void broadcastSfx(spec.sfxSlot as Parameters<typeof broadcastSfx>[0]);
        }
        await writeTokensCombatBatch(batchUpdates);
        await syncAllSceneTokensHud({
          combatActive: combat.active,
          combatRound: combat.round,
          roster,
          bestiary,
        });
        for (const tp of thresholdPrompts) {
          await sendBroadcast({
            type: 'PROMPT_THRESHOLD_50',
            targetTokenId: tp.tokenId,
            options: ['deafened', 'dazzled', 'nauseated', 'exhausted'],
          });
        }
        for (const op of overloadPrompts) {
          await sendBroadcast({
            type: 'PROMPT_OVERLOAD_100',
            targetTokenId: op.tokenId,
            anomalyId: op.anomalyId as import('../types/rules').AnomalyId,
            solidified: op.solidified,
          });
        }

        const title = `${roundPrefix}${casterName} 发动【${weapon.name}】`;
        await broadcastLog('stress', title, lines.join('；'), undefined, Boolean(spec.sfxSlot));
        setResolvedTitle(title);
        setResolvedLines(lines);
        broadcastResolvedToSpectators(title, lines);
      } else if (spec.kind === 'self_status') {
        const statusId = spec.selfStatusId ?? 'invisible';
        const baseCaster = (await consumeCasterStandardAction(weapon.name)) ?? casterTok.state;
        const nextCaster: TokenCombatMetadata = {
          ...baseCaster,
          statuses: addOrRefreshStatus(baseCaster.statuses, { id: statusId }),
        };
        if (spec.sfxSlot) {
          void broadcastSfx(spec.sfxSlot as Parameters<typeof broadcastSfx>[0]);
        }
        await writeTokenCombat(casterTok.id, () => nextCaster);
        await syncTokenHud(casterTok.id, nextCaster, {
          profile: casterProf,
          combatRound: combat.round,
          combatActive: combat.active,
        });
        const statusLabel = STATUS_LABELS[statusId] ?? statusId;
        lines.push(
          `【${casterName}】进入【${statusLabel}】状态${
            statusId === 'invisible'
              ? '（所有针对其的攻击自动计算 50% 失手率，被望远镜/强光/控制破除后须重开）'
              : ''
          }`
        );
        const title = `${roundPrefix}${casterName} 发动【${weapon.name}】`;
        await broadcastLog('status', title, lines.join('；'), undefined, Boolean(spec.sfxSlot));
        setResolvedTitle(title);
        setResolvedLines(lines);
        broadcastResolvedToSpectators(title, lines);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return <div className="win98-panel" style={{ padding: 12 }}>正在加载场景数据...</div>;
  }

  if (!casterTok || !weapon || !spec) {
    return (
      <div className="win98-panel" style={{ padding: 12 }}>
        <p>未找到对应的怪物或特殊招式配置。</p>
        <button type="button" className="btn-primary" onClick={closeModal}>
          关闭
        </button>
      </div>
    );
  }

  return (
    <div
      className="win98-window"
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
      }}
    >
      <div className="win98-titlebar">
        <span>
          怪物特殊招式结算 · {casterName} · {weapon.name}
          {readOnly ? '（只读观战）' : ''}
        </span>
        <button type="button" className="win98-close-btn" onClick={closeModal}>
          ×
        </button>
      </div>

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          fontSize: 12,
        }}
      >
        <div
          className="win98-panel"
          style={{ padding: 8, background: '#fff7ed', border: '1px solid #c2410c' }}
        >
          <div style={{ fontWeight: 700, color: '#9a3412' }}>
            【{weapon.name}】{spec.shortBadge ? ` · ${spec.shortBadge}` : ''}
          </div>
          {spec.summary && <div style={{ marginTop: 3, fontSize: 11, color: '#444' }}>{spec.summary}</div>}
        </div>

        {/* 1. POW 压力波（紧急插播 / 死屏凝视） */}
        {spec.kind === 'pow_stress_wave' && (
          <div className="win98-panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <label>
                失败加压:{' '}
                <input
                  type="text"
                  value={failFormula}
                  onChange={(e) => setFailFormula(e.target.value)}
                  style={{ width: 58 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
              <label>
                成功加压:{' '}
                <input
                  type="text"
                  value={passFormula}
                  onChange={(e) => setPassFormula(e.target.value)}
                  style={{ width: 58 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
              <label>
                调查员奖励骰:{' '}
                <input
                  type="number"
                  min={0}
                  max={2}
                  value={powBonusDice}
                  onChange={(e) => setPowBonusDice(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                  style={{ width: 42 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
              <label>
                调查员惩罚骰:{' '}
                <input
                  type="number"
                  min={0}
                  max={2}
                  value={powPenaltyDice}
                  onChange={(e) => setPowPenaltyDice(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                  style={{ width: 42 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="checkbox"
                  checked={capBelowHalf}
                  disabled={readOnly || resolvedLines.length > 0}
                  onChange={(e) => setCapBelowHalf(e.target.checked)}
                />
                首次加压不超过一半上限
              </label>
            </div>

            <div style={{ fontWeight: 700, marginTop: 2 }}>
              勾选受影响的调查员（已选 {selectedPcIds.length}/{humanPcTokens.length}）：
            </div>
            {humanPcTokens.length === 0 ? (
              <div className="muted">场景中暂无存活的人类调查员棋子。</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {humanPcTokens.map((pc) => {
                  const checked = selectedPcIds.includes(pc.token.id);
                  const outOfRange = !pc.inRange;
                  return (
                    <label
                      key={pc.token.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '4px 6px',
                        background: outOfRange ? '#efefef' : checked ? '#eef6ff' : '#f4f4f4',
                        border: '1px solid #c4c4c4',
                        opacity: outOfRange ? 0.52 : 1,
                        cursor: outOfRange ? 'not-allowed' : undefined,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type={spec.scope === 'single' ? 'radio' : 'checkbox'}
                          name="monster_pow_target"
                          checked={checked && !outOfRange}
                          disabled={readOnly || resolvedLines.length > 0 || outOfRange}
                          onChange={(e) => {
                            if (outOfRange) return;
                            if (spec.scope === 'single') {
                              setSelectedPcIds([pc.token.id]);
                            } else if (e.target.checked) {
                              setSelectedPcIds((prev) => [...prev, pc.token.id]);
                            } else {
                              setSelectedPcIds((prev) => prev.filter((id) => id !== pc.token.id));
                            }
                          }}
                        />
                        <b>{pc.name}</b>
                        <span className="muted">
                          POW {pc.pow}，{outOfRange ? pc.reachTag.trim() : `距离 ${pc.distGrids} 格`}
                        </span>
                      </span>
                      <span className="muted">
                        压力 {pc.token.state.stress}/{pc.token.state.stressMax}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 2. 载波覆写 / 唤醒静物 */}
        {spec.kind === 'awaken_props' && (() => {
          const maxActive = spec.maxActiveOnField ?? 3;
          const maxCast = spec.maxAwakenPerCast ?? 2;
          const slotsLeft = Math.max(0, maxActive - activeLivingAllies.length);
          const maxAllowed = Math.min(maxCast, slotsLeft);
          return (
          <div className="win98-panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b>
                {readOnly
                  ? '【载波覆写】正在向周边静物发送异常频段信号...'
                  : `选择要唤醒的休眠静物（已选 ${selectedPropIds.length} / 本次上限 ${maxAllowed} 件）`}
              </b>
              <span className="mini-tag warn">
                场上已活化 {activeLivingAllies.length} / {maxActive} 件（单次 ≤ {maxCast} 件）
              </span>
            </div>
            {readOnly ? (
              <div className="muted" style={{ fontSize: 11 }}>
                {resolvedLines.length > 0
                  ? '以下静物已受诡异频段唤醒（未唤醒静物信息对玩家严格保密）。'
                  : '只读观战中：等待 KP 选定并结算本次唤醒的静物，未唤醒道具的血量与敏捷保持隐藏。'}
              </div>
            ) : maxAllowed <= 0 ? (
              <div className="muted" style={{ color: '#991b1b', fontWeight: 700 }}>
                场上已有 {activeLivingAllies.length}/{maxActive} 件存活活化道具，已达同场上限，需先摧毁至少 1 件才能继续唤醒。
              </div>
            ) : dormantProps.length === 0 ? (
              <div className="muted">
                当前地图上没有处于伪装休眠状态的静物道具（如需先伪装，请在先攻页点「静物全伪装」）。
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {dormantProps.map((prop) => {
                  const checked = selectedPropIds.includes(prop.token.id);
                  const reachedCap = !checked && selectedPropIds.length >= maxAllowed;
                  return (
                    <label
                      key={prop.token.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '5px 6px',
                        background: checked ? '#fff3c4' : '#f4f4f4',
                        border: '1px solid #c4c4c4',
                        opacity: reachedCap ? 0.55 : 1,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={readOnly || resolvedLines.length > 0 || reachedCap}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedPropIds((prev) =>
                                prev.length >= maxAllowed ? prev : [...prev, prop.token.id]
                              );
                            } else {
                              setSelectedPropIds((prev) => prev.filter((id) => id !== prop.token.id));
                            }
                          }}
                        />
                        <b>{prop.name}</b>
                        <span className="muted">
                          HP {prop.token.state.hp}/{prop.token.state.maxHp} · DEX {prop.profile?.stats.dex ?? 50}
                        </span>
                      </span>
                      <span className="mini-tag">唤醒后现形参战</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          );
        })()}

        {/* 3. 功率过载 / 全体活化道具强化 + 红圈压力 */}
        {spec.kind === 'overload_buff' && (
          <div className="win98-panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <label>
                道具下次攻击奖励骰:+
                <input
                  type="number"
                  min={0}
                  max={2}
                  value={buffBonusDice}
                  onChange={(e) => setBuffBonusDice(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                  style={{ width: 42 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
              <label>
                额外伤害:+
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={buffExtraDamage}
                  onChange={(e) => setBuffExtraDamage(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                  style={{ width: 46 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
              <label>
                仇恨锁定目标噪音压力:
                <input
                  type="text"
                  value={redCircleFormula}
                  onChange={(e) => setRedCircleFormula(e.target.value)}
                  style={{ width: 58, marginLeft: 4 }}
                  disabled={readOnly || resolvedLines.length > 0}
                />
              </label>
            </div>
            <div>
              <b>将获得强化的已活化友方道具（{activeLivingAllies.length} 件）：</b>
              <div className="muted" style={{ marginTop: 2 }}>
                {activeLivingAllies.length > 0
                  ? activeLivingAllies.map((a) => a.name).join('、')
                  : '暂无已活化的友方道具'}
              </div>
            </div>
            <div>
              <b>将承受噪音压力的仇恨锁定目标（{redCircleLockedPcs.length} 人）：</b>
              <div className="muted" style={{ marginTop: 2 }}>
                {redCircleLockedPcs.length > 0
                  ? redCircleLockedPcs
                      .map((p) => `${p.name}(压力 ${p.token.state.stress}/${p.token.state.stressMax})`)
                      .join('、')
                  : '暂无被仇恨锁定的调查员'}
              </div>
            </div>
          </div>
        )}

        {/* 4. 信号虚化 / 自身状态 */}
        {spec.kind === 'self_status' && (
          <div className="win98-panel" style={{ padding: 8 }}>
            将为 <b>{casterName}</b> 施加{' '}
            <span className="mini-tag red">
              {STATUS_LABELS[spec.selfStatusId ?? 'invisible'] ?? spec.selfStatusId}
            </span>{' '}
            状态。
          </div>
        )}

        {/* 结算结果回显区（方案C：核心加粗 + 完整明细可折叠） */}
        {resolvedLines.length > 0 && (() => {
          const { primaryLines, detailLines } = partitionModalResultLines(resolvedLines);
          return (
          <div
            className="win98-panel"
            style={{ padding: 8, background: '#f0fdf4', border: '1px solid #15803d' }}
          >
            <div style={{ fontWeight: 700, color: '#166534', marginBottom: 4 }}>
              [已结算] {resolvedTitle}
            </div>
            <div className="stack-sm" style={{ gap: 3 }}>
              {primaryLines.map((line, idx) => (
                <div
                  key={idx}
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    paddingLeft: 6,
                    borderLeft: '2px solid #16a34a',
                  }}
                >
                  {line}
                </div>
              ))}
            </div>
            {detailLines.length > 0 && (
              <details style={{ fontSize: 11, marginTop: 4 }}>
                <summary style={{ cursor: 'pointer', color: '#166534', fontWeight: 600 }}>
                  查看其余 {detailLines.length} 项明细
                </summary>
                <div style={{ marginTop: 3, paddingLeft: 6 }}>
                  {detailLines.map((line, idx) => (
                    <div key={idx} style={{ marginTop: 2 }}>
                      {line}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
          );
        })()}
      </div>

      <div
        className="win98-panel"
        style={{
          padding: 8,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {readOnly ? (
          <span className="muted" style={{ fontSize: 11 }}>
            {resolvedLines.length > 0
              ? 'KP 已完成招式结算（以上结果已同步）'
              : '只读观战中：等待 KP 确认并结算招式...'}
          </span>
        ) : (
          <label style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              type="checkbox"
              checked={consumeStdAction}
              disabled={readOnly || resolvedLines.length > 0}
              onChange={(e) => setConsumeStdAction(e.target.checked)}
            />
            消耗 1 个标准动作
          </label>
        )}
        <div style={{ display: 'flex', gap: 6 }}>
          {!readOnly && resolvedLines.length === 0 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void handleResolve()}
            >
              {busy
                ? '结算中...'
                : spec.kind === 'pow_stress_wave'
                ? '投掷 POW 并结算压力'
                : spec.kind === 'awaken_props'
                ? '确认唤醒并活化入场'
                : spec.kind === 'overload_buff'
                ? '确认发动功率过载'
                : '确认并施加状态'}
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={closeModal}>
              {readOnly ? '关闭观战窗口' : '完成并关闭'}
            </button>
          )}
          {!readOnly && resolvedLines.length === 0 && (
            <button type="button" className="btn-xs" onClick={closeModal}>
              取消
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
