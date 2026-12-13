import { MartialFlexibilityModal } from '../components/MartialFlexibilityModal';
import { FallDamageModal } from '../components/FallDamageModal';
import { FeatSelectModal } from '../components/FeatSelectModal';
import { MonsterAbilityModal } from '../components/MonsterAbilityModal';
import { ReadyTriggerModal } from '../components/ReadyTriggerModal';
import { closeScaledModal } from '../rules/uiScale';
import { SfxStudioModal } from '../components/SfxStudioModal';
import '../utils/win98Tooltip';
import { useEffect, useMemo, useState, useRef } from 'react';
import { POPOVER_IDS } from '../types/metadata';
import type { AnomalyId, PhysiologicalTraumaId } from '../types/rules';
import {
  countNearbyHumanAllies,
  useExtensionStore,
} from '../store/useExtensionStore';
import {
  formatRollSummary,
  isSuccessLevel,
  meetsDifficulty,
  rollCoCCheck,
} from '../rules/diceEngine';
import {
  addOrRefreshStatus,
  ANOMALY_TABLE,
  applyRedCircleResolution,
  clearRedCircleFromToken,
  getAnomalyById,
  removeStatus,
  TRAUMA_OPTIONS,
} from '../rules/statusRules';
import { writeTokenCombat } from '../obr/storage';
import { clearActiveModal, markActiveModal } from '../obr/modalConflictGuard';
import { broadcastLog } from '../obr/broadcast';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { AoeDodgeModal } from '../components/AoeDodgeModal';
import { EnvTagModal } from '../components/EnvTagModal';
import { OpposedCombatModal } from '../components/OpposedCombatModal';
import { CombatLoadoutModal } from '../components/CombatLoadoutModal';
import { SurpriseCheckModal } from '../components/SurpriseCheckModal';
import { OpeningScModal } from '../components/OpeningScModal';
import { AggroCheckModal } from '../components/AggroCheckModal';
import { InventoryModal } from '../components/InventoryModal';
import { WeaknessAnalyzeModal } from '../components/WeaknessAnalyzeModal';
import { PostCombatSummaryModal } from '../components/PostCombatSummaryModal';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { canOperatePersonalModal } from '../rules/opposedModalAuth';

type ActiveModalMode =
  | 'red_circle'
  | 'threshold50'
  | 'overload100'
  | 'dying_check'
  | 'aoe_dodge'
  | 'env_tag'
  | 'aoo_prompt'
  | 'opposed_roll'
  | 'combat_loadout'
  | 'surprise_check'
  | 'opening_sc'
  | 'aggro_check'
  | 'inventory'
  | 'sfx_studio'
  | 'weakness_analyze'
  | 'post_combat_summary'
  | 'ready_trigger'
  | 'martial_flex'
  | 'fall_damage'
  | 'feat_select'
  | 'monster_ability';

export function ModalRouter() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialMode = (params.get('modal') as ActiveModalMode) || 'red_circle';
  const tokenId = params.get('tokenId') ?? '';
  const initialDiff = (params.get('difficulty') as 'regular' | 'hard' | 'extreme') || 'regular';
  const reason = params.get('reason') ?? '承受实质伤害';

  const {
    obrReady,
    playerRole,
    simulatePcView,
    claimedCharIds,
    roster,
    combat,
    sceneTokens,
    gridDpi,
    initObrListeners,
  } = useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;
  const readOnlyParam = params.get('readOnly') === '1' || params.get('spectate') === '1';

  const [mode, setMode] = useState<ActiveModalMode>(initialMode);
  const [bonusOverride, setBonusOverride] = useState(0);
  const [penaltyOverride, setPenaltyOverride] = useState(0);
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<AnomalyId>(
    (params.get('anomalyId') as AnomalyId) || 'flee'
  );
  const [solidifiedFlag, setSolidifiedFlag] = useState(params.get('solidified') === '1');
  const [resultText, setResultText] = useState<string>('');
  const [dyingFailed, setDyingFailed] = useState(false);
  const [gigaChadUsedLocal, setGigaChadUsedLocal] = useState(false);
  const [busy, setBusy] = useState(false);

  const isUtilityPopover = params.get('popoverId') === POPOVER_IDS.UTILITY_MODAL;
  const activePopoverId = isUtilityPopover ? POPOVER_IDS.UTILITY_MODAL : POPOVER_IDS.MODAL_ROUTER;

  useEffect(() => {
    if (isUtilityPopover) return;
    const evId = params.get('eventId') ?? undefined;
    markActiveModal({ modal: mode, eventId: evId, readOnly: readOnlyParam });
    const timer = window.setInterval(() => {
      markActiveModal({ modal: mode, eventId: evId, readOnly: readOnlyParam });
    }, 5_000);
    const onUnload = () => clearActiveModal(mode);
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      clearActiveModal(mode);
    };
  }, [mode, params, isUtilityPopover, readOnlyParam]);

  useEffect(() => {
    return initObrListeners();
  }, [initObrListeners]);

  const token = tokenId ? sceneTokens[tokenId] : undefined;
  const profile = token ? roster.characters[token.state.charId] : undefined;
  const displayName = profile?.name ?? token?.name ?? '目标单位';

  // 任一端（PC 或 KP）完成本次红圈/50%战损/100%过载结算后，全端自动关闭对应弹窗
  const submittingRef = useRef(false);
  const modalLockNonce = params.get('lockNonce') ?? '';
  const tokenRedActive = Boolean(token?.state.redCircle.active);
  const tokenRedChecked = Boolean(token?.state.redCircle.powChecked);
  const tokenPendingNonce = token?.state.redCircle.pendingCheckNonce ?? '';
  const tokenCheckedNonce = token?.state.redCircle.checkedNonce ?? '';
  const isCurrentRedCheckDone = modalLockNonce
    ? tokenCheckedNonce === modalLockNonce
    : Boolean(
        tokenRedActive &&
          tokenRedChecked &&
          (!tokenPendingNonce || tokenCheckedNonce === tokenPendingNonce)
      );
  const tokenTrauma = token?.state.thresholdTrauma;
  const tokenAnomaly = token?.state.anomalyId;
  useEffect(() => {
    if (!obrReady || !token || submittingRef.current) return;
    if (mode === 'red_circle' && !resultText && isCurrentRedCheckDone) {
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
    } else if (mode === 'threshold50' && Boolean(tokenTrauma)) {
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
    } else if (mode === 'overload100' && Boolean(tokenAnomaly)) {
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
    }
  }, [obrReady, token, mode, resultText, isCurrentRedCheckDone, tokenTrauma, tokenAnomaly]);

  const nearbyAllies = useMemo(() => {
    if (!token) return 0;
    return countNearbyHumanAllies(token.id, sceneTokens, roster, gridDpi);
  }, [token, sceneTokens, roster, gridDpi]);

  if (!obrReady) {
    return (
      <div className="panel">
        <header className="panel-header">
          <h1>正在同步战场数据...</h1>
          <button
            type="button"
            className="btn-xs"
            onClick={() => void closeScaledModal(activePopoverId)}
          >
            关闭
          </button>
        </header>
        <p className="muted">正在等待 Owlbear Rodeo 通信就绪...</p>
      </div>
    );
  }

  if (mode === 'combat_loadout') {
    return <CombatLoadoutModal surpriseStart={params.get('surprise') === '1'} />;
  }
  if (mode === 'surprise_check') {
    return <SurpriseCheckModal />;
  }
  if (mode === 'opening_sc') {
    return <OpeningScModal />;
  }
  if (mode === 'aggro_check') {
    return <AggroCheckModal initialMonsterTokenId={params.get('monsterTokenId') ?? ''} />;
  }
  if (mode === 'inventory') {
    return <InventoryModal tokenId={params.get('tokenId') ?? ''} />;
  }
  if (mode === 'sfx_studio') {
    return <SfxStudioModal />;
  }
  if (mode === 'post_combat_summary') {
    return <PostCombatSummaryModal />;
  }
  if (mode === 'feat_select') {
    return (
      <FeatSelectModal
        initialCharId={params.get('charId') ?? undefined}
        fromPostCombat={params.get('from') === 'post_combat'}
      />
    );
  }
  if (mode === 'monster_ability') {
    return (
      <MonsterAbilityModal
        casterId={params.get('casterId') ?? ''}
        weaponId={params.get('weaponId') ?? ''}
        initialTargetId={params.get('targetId') ?? ''}
        eventId={params.get('eventId') ?? ''}
        readOnly={params.get('readOnly') === '1'}
      />
    );
  }
  if (mode === 'martial_flex') {
    return <MartialFlexibilityModal tokenId={params.get('tokenId') ?? ''} />;
  }

  if (mode === 'fall_damage') {
    const hRaw = Number(params.get('heightFeet'));
    const lxRaw = params.get('landingX');
    const lyRaw = params.get('landingY');
    const landingX =
      lxRaw !== null && lxRaw !== '' && Number.isFinite(Number(lxRaw))
        ? Number(lxRaw)
        : undefined;
    const landingY =
      lyRaw !== null && lyRaw !== '' && Number.isFinite(Number(lyRaw))
        ? Number(lyRaw)
        : undefined;
    return (
      <FallDamageModal
        tokenId={params.get('tokenId') ?? ''}
        initialHeightFeet={Number.isFinite(hRaw) && hRaw > 0 ? hRaw : 10}
        initialLandingX={landingX}
        initialLandingY={landingY}
        initialLandingLabel={params.get('landingLabel') ?? undefined}
        initialCushioned={params.get('cushioned') === '1'}
        initialReason={params.get('reason') ?? '高空坠落'}
        readOnly={readOnlyParam}
      />
    );
  }

  if (mode === 'ready_trigger') {
    return (
      <ReadyTriggerModal
        watcherId={params.get('watcherId') ?? ''}
        actorId={params.get('actorId') ?? ''}
        reason={params.get('reason') ?? ''}
        eventId={params.get('eventId') ?? ''}
        readOnly={params.get('readOnly') === '1'}
      />
    );
  }
  if (mode === 'weakness_analyze') {
    return (
      <WeaknessAnalyzeModal
        initialActorId={params.get('actorId') ?? ''}
        initialTargetId={params.get('targetId') ?? ''}
        initialViewOnly={params.get('viewOnly') === '1'}
        initialEventId={params.get('eventId') ?? ''}
        initialSpectate={params.get('spectate') === '1'}
      />
    );
  }


  if (mode === 'env_tag') {
    return <EnvTagModal itemId={params.get('itemId') ?? ''} />;
  }

  if (mode === 'aoe_dodge') {
    const rawTargets = params.get('targets') ?? '';
    const initialTargetIds = rawTargets ? rawTargets.split(',').filter(Boolean) : [];
    return (
      <AoeDodgeModal
        initialTargetIds={initialTargetIds}
        sourceLabel={params.get('source') ?? '范围攻击'}
        initialDamage={params.get('damage') ?? '4d6'}
        shooterId={params.get('shooterId') ?? undefined}
        spawnFireOnResolve={params.get('spawnFire') === '1'}
        sfxSlot={params.get('sfxSlot') ?? undefined}
        eventId={params.get('eventId') ?? undefined}
        readOnly={params.get('readOnly') === '1'}
      />
    );
  }

  if (mode === 'aoo_prompt' || mode === 'opposed_roll') {
    const rawAttackers = params.get('attackers') ?? '';
    const initialAttackerIds = rawAttackers ? rawAttackers.split(',').filter(Boolean) : [];
    return (
      <OpposedCombatModal
        modalMode={mode}
        initialEventId={params.get('eventId') ?? ''}
        initialReadOnly={params.get('readOnly') === '1'}
        initialPauseId={params.get('pauseId') ?? ''}
        initialRemainingSteps={parseInt(params.get('remainingSteps') ?? '0', 10) || 0}
        initialProvokerId={params.get('provokerId') ?? ''}
        initialAttackerIds={initialAttackerIds}
        initialAttackerId={params.get('attackerId') ?? ''}
        initialDefenderId={params.get('defenderId') ?? ''}
        initialOpposedKind={params.get('kind') ?? ''}
        initialReason={params.get('reason') ?? ''}
        initialDirtyTrick={params.get('dirtyTrick') ?? ''}
        initialWeaponName={params.get('weaponName') ?? ''}
        initialWeaponId={params.get('weaponId') ?? ''}
        initialDamageExpr={params.get('damageExpr') ?? ''}
        initialTempWeaponId={params.get('tempWeaponId') ?? ''}
        initialTempMode={params.get('tempMode') ?? ''}
        initialMarkThrown={params.get('markThrown') === '1'}
        initialActionId={params.get('actionId') ?? ''}
        initialDyingRupture={params.get('dyingRupture') === '1'}
      />
    );
  }


  const closeModal = () => void closeScaledModal(activePopoverId);

  if (!obrReady || !token) {
    return (
      <div className="panel">
        <header className="panel-header">
          <h1>规则结算弹窗</h1>
          <button type="button" className="btn-xs" onClick={closeModal}>
            关闭
          </button>
        </header>
        <p className="muted">正在读取棋子信息...</p>
      </div>
    );
  }

  const canOperateTarget = canOperatePersonalModal({
    isGm,
    readOnlyParam,
    claimedCharIds,
    targetCharId: token.state.charId,
    roster,
  });

  if (mode === 'red_circle') {
    const hasHoldLine =
      Boolean(profile?.feats.includes('team_hold_the_line')) && nearbyAllies >= 1;
    const hasSoloIronWill =
      Boolean(profile?.feats.includes('solo_iron_will')) && nearbyAllies === 0;
    const autoBonus = hasHoldLine ? 1 : 0;
    const powTarget = profile?.stats.pow ?? 50;
    const effectiveLockerId = params.get('lockerTokenId') || token.state.redCircle.lockerTokenId || '';
    const lockerTok = effectiveLockerId ? sceneTokens[effectiveLockerId] : undefined;
    const lockerProf = lockerTok ? roster.characters[lockerTok.state.charId] : undefined;
    const lockerDisplayName = lockerTok?.state.customName ?? lockerProf?.name ?? lockerTok?.name ?? '';
    const wasLockedFlatFooted = Boolean(token.state.turn.flatFooted.redCircleLocked);

    const handleRollRedCircle = async () => {
      if (!canOperateTarget || resultText || isCurrentRedCheckDone || submittingRef.current) return;
      submittingRef.current = true;
      setBusy(true);
      try {
        const roll = rollCoCCheck({
          target: powTarget,
          bonusDice: autoBonus + bonusOverride,
          penaltyDice: penaltyOverride,
        });
        const passed = isSuccessLevel(roll.level);
        const res = applyRedCircleResolution(
          token.state,
          profile,
          combat.tier,
          passed,
          roll.level === 'critical',
          roll.level === 'fumble',
          effectiveLockerId || undefined,
          hasSoloIronWill
        );

        const resolvedNonce =
          modalLockNonce || token.state.redCircle.pendingCheckNonce || `done_${Date.now()}`;
        const lockedNextToken = {
          ...res.nextToken,
          redCircle: {
            ...res.nextToken.redCircle,
            powChecked: true,
            pendingCheckNonce: resolvedNonce,
            checkedNonce: resolvedNonce,
          },
        };
        await writeTokenCombat(token.id, () => lockedNextToken);
        const unlockPrefix = passed && wasLockedFlatFooted ? '已解除【仇恨锁定：措手不及】锁死！' : '';
        const soloNote =
          passed && roll.level === 'critical'
            ? `${unlockPrefix}大成功 01：免压力且免除孤身闪避惩罚骰`
            : passed && hasSoloIronWill
            ? `${unlockPrefix}【钢铁意志】免除孤身闪避惩罚骰`
            : passed
            ? `${unlockPrefix}孤身闪避该锁定者攻击时承受 +1 惩罚骰（已自动联动对抗窗）`
            : '仇恨锁定导致【措手不及】锁死（不因切回合清除，直至锁定结算或复检通过）';

        const detail = `${formatRollSummary(roll)} | 压力：${res.stressRollBreakdown}（当前 ${res.nextToken.stress}/${res.nextToken.stressMax}）| ${soloNote}`;
        await Promise.all([
          syncTokenHud(token.id, lockedNextToken, {
            profile,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          }),
          broadcastLog('red_circle', `${displayName} 仇恨锁定现实检定`, detail, roll),
        ]);
        void recordCombatStat({
          tokenId: token.id,
          charId: token.state.charId,
          name: displayName,
          faction: token.state.faction,
          delta: {
            redCirclesTaken: 1,
            redCirclePowPassed: passed ? 1 : 0,
            crits: roll.level === 'critical' ? 1 : 0,
            extremes: roll.level === 'extreme' ? 1 : 0,
            fumbles: roll.level === 'fumble' ? 1 : 0,
          },
        });
        setResultText(detail);

        if (res.stressOutcome.triggeredThreshold50) {
          setMode('threshold50');
        } else if (res.stressOutcome.triggeredOverload100 && res.stressOutcome.overloadAnomaly) {
          setSelectedAnomalyId(res.stressOutcome.overloadAnomaly.id);
          setSolidifiedFlag(res.stressOutcome.solidifiedUsed);
          setMode('overload100');
        } else {
          closeModal();
        }
      } finally {
        submittingRef.current = false;
        setBusy(false);
      }
    };

    return (
      <div className="panel">
        <header className="panel-header">
          <h1>{!canOperateTarget ? '[观战只读] ' : ''}仇恨锁定：POW 现实检定</h1>
          <button type="button" className="btn-xs" onClick={closeModal}>
            关闭
          </button>
        </header>

        {!canOperateTarget && (
          <section
            className="card"
            style={{ background: '#ffffe1', border: '1px solid #000080', padding: '5px 8px', marginBottom: 6 }}
          >
            <strong>[观战只读]</strong> 等待【{displayName}】本人或 KP 投掷现实检定（完成后本窗口将自动关闭）。
          </section>
        )}

        <fieldset
          disabled={!canOperateTarget}
          style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
        >
        <section className="card stack-sm">
          <div>
            <strong>目标：{displayName}</strong>（POW {powTarget} · 当前战斗层级：
            {combat.tier === 'minion' ? '小怪' : combat.tier === 'elite' ? '精英' : '首领'}
            {lockerDisplayName ? ` · 锁定者：${lockerDisplayName}` : ''}）
          </div>
          <div className="muted">
            5 尺清醒人类同伴：{nearbyAllies} 名
            {hasHoldLine ? ' · 已自动套用【稳住阵脚】+1 奖励骰' : ''}
            {hasSoloIronWill ? ' · 孤立【钢铁意志】生效' : ''}
          </div>
          <div className="form-row">
            <label>额外奖励骰</label>
            <input
              type="number"
              min={0}
              max={3}
              style={{ width: 52 }}
              value={bonusOverride}
              onChange={(e) => setBonusOverride(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
            <label>额外惩罚骰</label>
            <input
              type="number"
              min={0}
              max={3}
              style={{ width: 52 }}
              value={penaltyOverride}
              onChange={(e) => setPenaltyOverride(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
          </div>

          {(() => {
            const rcAlreadyDone = Boolean(resultText || isCurrentRedCheckDone);
            return (
              <button
                type="button"
                className="danger full-width"
                disabled={!canOperateTarget || busy || rcAlreadyDone}
                onClick={() => void handleRollRedCircle()}
              >
                {rcAlreadyDone
                  ? '已完成本次仇恨锁定 POW 现实检定（已锁定）'
                  : !canOperateTarget
                  ? `等待【${displayName}】本人或 KP 投骰...`
                  : '确认仇恨锁定并投掷 POW 现实检定'}
              </button>
            );
          })()}

          {resultText && (
            <div className="roll-banner">
              {resultText}
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn-xs accent" onClick={closeModal}>
                  完成并关闭
                </button>
              </div>
            </div>
          )}
        </section>
        </fieldset>
      </div>
    );
  }

  if (mode === 'threshold50') {
    const hasNervesOfSteel = Boolean(profile?.feats.includes('nerves_of_steel'));
    const handlePickTrauma = async (trauma: PhysiologicalTraumaId) => {
      if (!canOperateTarget || busy) return;
      setBusy(true);
      try {
        const nextStatuses = addOrRefreshStatus(token.state.statuses, {
          id: trauma,
          fromThreshold: true,
        });
        const nextState = {
          ...token.state,
          thresholdTrauma: trauma,
          statuses: nextStatuses,
        };
        await writeTokenCombat(token.id, () => nextState);
        await syncTokenHud(token.id, nextState, { profile, combatRound: combat.round, ...(combat.active ? { combatActive: true } : {}) });
        const opt = TRAUMA_OPTIONS.find((t) => t.id === trauma);
        await broadcastLog(
          'stress',
          `${displayName} 50% 重伤：【${opt?.label ?? trauma}】`,
          opt?.desc ?? ''
        );
        closeModal();
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="panel">
        <header className="panel-header">
          <h1>{!canOperateTarget ? '[观战只读] ' : ''}50% 压力临界点：重伤</h1>
          <button type="button" className="btn-xs" onClick={closeModal}>
            稍后
          </button>
        </header>
        {!canOperateTarget && (
          <section
            className="card"
            style={{ background: '#ffffe1', border: '1px solid #000080', padding: '5px 8px', marginBottom: 6 }}
          >
            <strong>[观战只读]</strong> 等待【{displayName}】本人或 KP 抽取或选定重伤条目。
          </section>
        )}
        <fieldset
          disabled={!canOperateTarget}
          style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
        >
        <p className="muted">
          <strong>{displayName}</strong> 首次跨过 50% 压力临界点（{token.state.stress}/
          {token.state.stressMax}）
          {hasNervesOfSteel
            ? '：【钢铁神经】生效，可自由自选 1 项重伤：'
            : '：请随机抽取或由 KP 指派 1 项重伤：'}
        </p>
        {!hasNervesOfSteel && (
          <div style={{ marginBottom: 6 }}>
            <button
              type="button"
              className="btn-xs accent full-width"
              disabled={!canOperateTarget || busy}
              onClick={() => {
                const picked = TRAUMA_OPTIONS[Math.floor(Math.random() * TRAUMA_OPTIONS.length)];
                if (picked) void handlePickTrauma(picked.id);
              }}
            >
              随机抽取 1 项重伤 (1d4)
            </button>
          </div>
        )}
        <div className="stack-sm">
          {TRAUMA_OPTIONS.map((t) => (
            <button
              key={t.id}
              type="button"
              className="trauma-card"
              disabled={!canOperateTarget || busy}
              onClick={() => void handlePickTrauma(t.id)}
            >
              <strong>{t.label}</strong>
              <span className="muted">{t.desc}</span>
            </button>
          ))}
        </div>
        </fieldset>
      </div>
    );
  }

  if (mode === 'overload100') {
    const currentAnomaly = getAnomalyById(selectedAnomalyId);

    const handleConfirmAnomaly = async () => {
      if (!canOperateTarget || busy) return;
      setBusy(true);
      try {
        const nextState = {
          ...token.state,
          overloadTriggered: true,
          anomalyId: currentAnomaly.id,
          anomalyRoundsElapsed: 0,
        };
        await writeTokenCombat(token.id, () => nextState);
        await syncTokenHud(token.id, nextState, { profile, combatRound: combat.round, ...(combat.active ? { combatActive: true } : {}) });
        await broadcastLog(
          'stress',
          `${displayName} 疯狂发作：【${currentAnomaly.name}】`,
          `${currentAnomaly.summary}${solidifiedFlag ? ` | 【固定疯狂】奖励：${currentAnomaly.solidifiedBonus}` : ''}`
        );
        closeModal();
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="panel">
        <header className="panel-header">
          <h1>{!canOperateTarget ? '[观战只读] ' : ''}100% 压力过载：疯狂发作</h1>
          <button type="button" className="btn-xs" onClick={closeModal}>
            关闭
          </button>
        </header>

        {!canOperateTarget && (
          <section
            className="card"
            style={{ background: '#ffffe1', border: '1px solid #000080', padding: '5px 8px', marginBottom: 6 }}
          >
            <strong>[观战只读]</strong> 等待【{displayName}】本人或 KP 确认疯狂发作结果。
          </section>
        )}

        <fieldset
          disabled={!canOperateTarget}
          style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
        >
        <section className="card stack-sm">
          <div className="form-row">
            <strong>{displayName}</strong>
            <span className={`badge ${solidifiedFlag ? 'ok' : 'warn'}`}>
              {solidifiedFlag ? '【固定疯狂】自动触发' : 'd100 随机抽取'}
            </span>
          </div>

          <div className="form-row">
            <label>疯狂条目</label>
            <select
              value={selectedAnomalyId}
              onChange={(e) => setSelectedAnomalyId(e.target.value as AnomalyId)}
              style={{ flex: 1 }}
            >
              {ANOMALY_TABLE.map((a) => (
                <option key={a.id} value={a.id}>
                  [{String(a.minRoll).padStart(2, '0')}-{String(a.maxRoll).padStart(2, '0')}] {a.name}
                </option>
              ))}
            </select>
          </div>

          <div className="roll-banner">
            <div>
              <strong>疯狂发作：</strong>
              {currentAnomaly.summary}
            </div>
            <div style={{ marginTop: 6, color: '#8be0ab' }}>
              <strong>固定疯狂专属奖励骰：</strong>
              {currentAnomaly.solidifiedBonus}
            </div>
          </div>

          <button
            type="button"
            className="accent full-width"
            disabled={!canOperateTarget || busy}
            onClick={() => void handleConfirmAnomaly()}
          >
            {!canOperateTarget
              ? `等待【${displayName}】本人或 KP 确认...`
              : `确认施加【${currentAnomaly.name}】`}
          </button>
        </section>
        </fieldset>
      </div>
    );
  }

  const conTarget = profile?.stats.con ?? 50;
  const diffLabel =
    initialDiff === 'regular' ? '常规难度' : initialDiff === 'hard' ? '困难难度' : '极难难度';
  const canUseGigaChad =
    Boolean(profile?.feats.includes('gigachad')) &&
    !token.state.usedGigaChad &&
    !gigaChadUsedLocal;

  const handleRollDying = async (useGigaChadReroll = false) => {
    if (!canOperateTarget || busy) return;
    if (!useGigaChadReroll && Boolean(resultText)) return;
    if (useGigaChadReroll && (!dyingFailed || !canUseGigaChad)) return;
    setBusy(true);
    try {
      const roll = rollCoCCheck({
        target: conTarget,
        bonusDice: bonusOverride,
        penaltyDice: penaltyOverride,
      });
      const passed = meetsDifficulty(roll.level, initialDiff);

      if (useGigaChadReroll) {
        setGigaChadUsedLocal(true);
        await writeTokenCombat(token.id, (prev) =>
          prev ? { ...prev, usedGigaChad: true } : prev
        );
      }

      const detail = `原因：${reason} | 要求：${diffLabel} CON(${conTarget}) | ${formatRollSummary(roll)} => ${
        passed ? '屹立不倒！维持 0 HP 存活' : '检定失败！触发【光荣谢幕】'
      }`;
      setResultText(detail);
        if (passed) {
          void recordCombatStat({
            tokenId: token.id,
            charId: token.state.charId,
            name: displayName,
            faction: token.state.faction,
            delta: { dyingSurvived: 1 },
          });
        }
      setDyingFailed(!passed);

      await broadcastLog(
        passed ? 'roll' : 'stress',
        `${displayName} 濒死检定（${diffLabel}）${useGigaChadReroll ? '[GigaChad重投]' : ''}`,
        detail,
        roll
      );
    } finally {
      setBusy(false);
    }
  };

  const handleGloriousCurtainCall = async (
    kind: 'aid' | 'toss' | 'entangle',
    actLabel: string
  ) => {
    if (!canOperateTarget || busy) return;
    setBusy(true);
    try {
      // 1. 将该角色正式落盘为阵亡态（清红圈、清濒死、挂无助与 dead 徽章，防下轮再弹濒死检定）
      const cleared = clearRedCircleFromToken(token.state);
      const nextBadges = Array.from(new Set([...(cleared.extraBadges ?? []), 'dead']));
      const deadState = {
        ...cleared,
        hp: 0,
        statuses: addOrRefreshStatus(removeStatus(cleared.statuses, 'dying'), { id: 'helpless' }),
        extraBadges: nextBadges,
      };
      await writeTokenCombat(token.id, () => deadState);
      await syncTokenHud(token.id, deadState, {
        profile,
        combatRound: combat.round,
        ...(combat.active ? { combatActive: true } : {}),
      });

      // 2. 自动落盘邻接战术遗愿效果（纠缠最近邻接敌人 / 援助最近邻接同伴）
      const safeDpi = Math.max(10, gridDpi || 150);
      let extraEffectNote = '';
      if (kind === 'entangle') {
        const nearEnemy = Object.values(sceneTokens)
          .filter(
            (t) =>
              t.id !== token.id &&
              t.state.faction !== token.state.faction &&
              t.state.hp > 0 &&
              Math.hypot(t.position.x - token.position.x, t.position.y - token.position.y) <=
                safeDpi * 1.85
          )
          .sort(
            (a, b) =>
              Math.hypot(a.position.x - token.position.x, a.position.y - token.position.y) -
              Math.hypot(b.position.x - token.position.x, b.position.y - token.position.y)
          )[0];
        if (nearEnemy) {
          const nearProf = roster.characters[nearEnemy.state.charId];
          const nearName = nearEnemy.state.customName ?? nearProf?.name ?? nearEnemy.name;
          const nextEnemy = {
            ...nearEnemy.state,
            statuses: addOrRefreshStatus(nearEnemy.state.statuses, {
              id: 'entangled',
              remainingRounds: 1,
            }),
          };
          await writeTokenCombat(nearEnemy.id, () => nextEnemy);
          await syncTokenHud(nearEnemy.id, nextEnemy, {
            profile: nearProf,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          });
          extraEffectNote = `已自动对邻接敌人【${nearName}】施加 1 轮【纠缠】；`;
        }
      } else if (kind === 'aid') {
        const nearAlly = Object.values(sceneTokens)
          .filter(
            (t) =>
              t.id !== token.id &&
              t.state.faction === token.state.faction &&
              t.state.hp > 0 &&
              Math.hypot(t.position.x - token.position.x, t.position.y - token.position.y) <=
                safeDpi * 1.85
          )
          .sort(
            (a, b) =>
              Math.hypot(a.position.x - token.position.x, a.position.y - token.position.y) -
              Math.hypot(b.position.x - token.position.x, b.position.y - token.position.y)
          )[0];
        if (nearAlly) {
          const nearProf = roster.characters[nearAlly.state.charId];
          const nearName = nearAlly.state.customName ?? nearProf?.name ?? nearAlly.name;
          const nextAlly = {
            ...nearAlly.state,
            aidedAttackBonus: true,
          };
          await writeTokenCombat(nearAlly.id, () => nextAlly);
          await syncTokenHud(nearAlly.id, nextAlly, {
            profile: nearProf,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          });
          extraEffectNote = `已自动为邻接同伴【${nearName}】挂上【援助 +1 奖励骰】；`;
        }
      }

      await broadcastLog(
        'turn',
        `${displayName} 触发【光荣谢幕】`,
        `${extraEffectNote}留下完整遗言，并免费且自动成功执行：【${actLabel}】，随后正式阵亡。`
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>{!canOperateTarget ? '[观战只读] ' : ''}濒死检定 ({diffLabel})</h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {!canOperateTarget && (
        <section
          className="card"
          style={{ background: '#ffffe1', border: '1px solid #000080', padding: '5px 8px', marginBottom: 6 }}
        >
          <strong>[观战只读]</strong> 该角色不由你控制，等待【{displayName}】本人或 KP 投掷濒死检定。
        </section>
      )}

      <fieldset
        disabled={!canOperateTarget}
        style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
      >
      <section className="card stack-sm">
        <div>
          <strong>{displayName}</strong> · 触发原因：{reason}
        </div>
        <div className="muted">
          CON {conTarget} · 本战累计濒死检定次数：{token.state.dyingCheckCount}（急救拉起不清零）
        </div>

        <div className="btn-grid">
          <button
            type="button"
            className="danger"
            disabled={busy || Boolean(resultText)}
            onClick={() => void handleRollDying(false)}
          >
            {resultText ? '已完成本次濒死检定' : `投掷 ${diffLabel} CON 检定`}
          </button>
          {canUseGigaChad && dyingFailed && (
            <button
              type="button"
              className="accent"
              disabled={busy}
              onClick={() => void handleRollDying(true)}
            >
              GigaChad 重投(限1次)
            </button>
          )}
        </div>

        {resultText && <div className="roll-banner">{resultText}</div>}

        {dyingFailed && (
          <div className="card" style={{ borderColor: 'var(--border-gold)' }}>
            <div className="card-title">光荣谢幕（三选一免费自动成功）</div>
            <div className="stack-sm">
              <button
                type="button"
                className="accent"
                disabled={busy}
                onClick={() => void handleGloriousCurtainCall('aid', '对邻接同伴发动援助他人')}
              >
                对邻接同伴发动一次援助他人
              </button>
              <button
                type="button"
                className="accent"
                disabled={busy}
                onClick={() => void handleGloriousCurtainCall('toss', '将手中关键道具抛给同伴')}
              >
                将手中的关键道具抛给同伴
              </button>
              <button
                type="button"
                className="accent"
                disabled={!canOperateTarget || busy}
                onClick={() =>
                  void handleGloriousCurtainCall('entangle', '死死抱住邻接敌人双腿使其本轮陷入纠缠')
                }
              >
                死死抱住邻接敌人双腿（使其本轮纠缠）
              </button>
            </div>
          </div>
        )}
      </section>
      </fieldset>
    </div>
  );
}