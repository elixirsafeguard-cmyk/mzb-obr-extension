import { closeScaledModal } from '../rules/uiScale';
import { recordAggroEventsBatch, type NewAggroEventInput } from '../obr/aggroTracker';
import { classifyActionLogToAggro } from '../rules/aggroRules';
import {
  getRevealedCoreWeaknesses,
  getWoundFogTier,
  hasCoreWeaknessRevealed,
  isEnemyHpRevealed,
} from '../rules/weaknessRules';
import { useEffect, useMemo, useRef, useState } from 'react';
import OBR, { buildShape, type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type EnvTagMetadata,
  type TokenCombatMetadata,
  type WeaponProfile,
} from '../types/metadata';
import type { ComputedActionMeta } from '../types/actionStateMachine';
import type { SkillKey } from '../types/rules';
import { countNearbyHumanAllies, useExtensionStore } from '../store/useExtensionStore';
import { partitionModalResultLines } from '../rules/logSummaryFormatter';
import {
  formatRollSummary,
  isSuccessLevel,
  rollCoCCheck,
  rollConcealmentMiss,
  rollDiceFormula,
  successLevelLabel,
} from '../rules/diceEngine';
import { resolveOpposedCheck, type OpposedTieMode } from '../rules/opposedRoll';
import {
  applyReactionResult,
  consumeActionInTurn,
  deriveTurnLimits,
  getDefensiveStanceAttackPenalty,
  getDefensiveStanceDodgeBonus,
  isTotalDefenseBlockingOffenseReaction,
  shouldGrappleMakeAttackerFlatFooted,
} from '../rules/actionStateMachine';
import {
  addOrRefreshStatus,
  applyDamageToToken,
  removeStatus,
  clearRedCircleFromToken,
  STATUS_LABELS,
} from '../rules/statusRules';
import {
  getEffectiveTargetConcealment,
  inferMonsterAbilitySpec,
  isSeizableLivingWeapon,
} from '../rules/monsterAbilities';
import { buildTokenGeoList, doesThreatenCell } from '../geometry/gridMath';
import { segmentIntersectsWall } from '../geometry/raycastCover';
import { findFirstFallZoneOnStepPath } from '../geometry/zoneGeometry';
import { computeUnifiedTacticalModifiers } from '../rules/tacticalModifiers';
import {
  autoEquipPickedItem,
  getAllRegularWeapons,
  getAnimalOwnerCharId,
  isItemHeldInHands,
  isUnarmedWeaponProfile,
  resolveWeaponSkillValue,
  unequipItemFromHands,
} from '../rules/handEquipment';
import {
  isBestiaryBaseSkillsUnlocked,
  resolveOpposedModalAuth,
} from '../rules/opposedModalAuth';
import {
  computeKnockbackDropPosition,
  detachWeaponForDrop,
  getHeldWeaponsForDisarm,
  spawnDroppedWeaponToken,
} from '../obr/droppedWeapons';
import { withObrRetry, writeTokenCombat } from '../obr/storage';
import { openExtensionModal } from '../obr/background';
import { markProgrammaticTokenMove } from '../obr/plGuardRuntime';
import { tryClaimEventResolutionLock } from '../obr/modalConflictGuard';
import {
  evaluateSneakAttack,
  getFlatFootedReasons,
  isTokenFlatFooted,
} from '../rules/sneakRules';
import {
  activateDamoclesInRoster,
  applyDyingRuptureInTransaction,
  releaseRedCirclesLockedByDeadEnemy,
} from '../obr/damagePipeline';
import { broadcastLog, sendBroadcast } from '../obr/broadcast';
import { resolveGunSfxSlot } from '../rules/sfxEngine';
import { emitCrossIframeEvent, subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { isRedCircleSoloDodgePenaltyActive } from '../rules/redCircleRules';
import { updateCharacterInRoomRoster } from '../obr/inventorySync';
import { syncOwnerLightOverlays } from '../obr/lightOverlayRenderer';
import { computeAimAngleDeg } from '../geometry/inventoryLights';
import { computeEffectiveEquipment } from '../rules/equipmentRules';
import { evaluateTargetActionReach } from '../geometry/floorDistance';
import { evaluateWeaponRange } from '../rules/weaponCatalog';

export type OpposedKind =
  | 'melee_attack'
  | 'charge_attack'
  | 'brace_charge'
  | 'coup_de_grace'
  | 'throw_attack'
  | 'aoo_normal'
  | 'aoo_trip'
  | 'aoo_grapple'
  | 'trip'
  | 'grapple'
  | 'pin'
  | 'bull_rush'
  | 'overrun'
  | 'disarm'
  | 'feint'
  | 'dirty_trick'
  | 'escape_grapple'
  | 'intimidate';

type DefenseMode = 'dodge' | 'fight_back' | 'maneuver_def' | 'none';
type DirtyTrickStatus = 'blinded' | 'dazzled' | 'deafened' | 'entangled' | 'shaken' | 'sickened';

const DIRTY_TRICK_OPTIONS: Array<{ id: DirtyTrickStatus; label: string }> = [
  { id: 'blinded', label: '目盲' },
  { id: 'dazzled', label: '目眩' },
  { id: 'deafened', label: '耳聋' },
  { id: 'entangled', label: '纠缠' },
  { id: 'shaken', label: '战栗' },
  { id: 'sickened', label: '不适' },
];

const KIND_LABELS: Record<OpposedKind, string> = {
  melee_attack: '近战格斗对抗',
  charge_attack: '冲锋近战对抗',
  brace_charge: '准备迎击冲锋',
  coup_de_grace: '致命一击',
  throw_attack: '投掷 / 碎裂投掷对抗',
  aoo_normal: '借机攻击',
  aoo_trip: '借机攻击：绊摔留人',
  aoo_grapple: '借机攻击：擒抱留人',
  trip: '战技：绊摔',
  grapple: '战技：擒抱',
  pin: '战技：压制',
  bull_rush: '战技：推撞',
  overrun: '战技：闯越',
  disarm: '战技：缴械',
  feint: '战技：虚招',
  dirty_trick: '战技：阴招',
  escape_grapple: '战技：挣脱擒抱',
  intimidate: '恐吓：挫败士气',
};

function isFirearm(w: WeaponProfile): boolean {
  return (
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug'
  );
}

function getProfileSkill(
  profile: CharacterProfile | undefined,
  key: SkillKey,
  fallback: number
): number {
  const p = profile as unknown as Record<string, unknown> | undefined;
  const skills = p?.skills as Record<string, number> | undefined;
  const val = skills?.[key];
  return typeof val === 'number' && !Number.isNaN(val) && val > 0 ? val : fallback;
}

function getProfileStat(
  profile: CharacterProfile | undefined,
  key: string,
  fallback: number
): number {
  const p = profile as unknown as Record<string, unknown> | undefined;
  const stats = p?.stats as Record<string, number> | undefined;
  const val = stats?.[key] ?? stats?.[key.toUpperCase()];
  return typeof val === 'number' && !Number.isNaN(val) && val > 0 ? val : fallback;
}

function getProfileDb(profile: CharacterProfile | undefined): string {
  const p = profile as unknown as Record<string, unknown> | undefined;
  const stats = p?.stats as Record<string, unknown> | undefined;
  const raw = p?.damageBonus ?? p?.db ?? stats?.db ?? stats?.damageBonus;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : '0';
}

function defaultDodgeValue(profile: CharacterProfile | undefined): number {
  const dexHalf = Math.max(1, Math.floor(getProfileStat(profile, 'dex', 50) / 2));
  return getProfileSkill(profile, 'dodge', dexHalf);
}

function isAoOKind(kind: OpposedKind): boolean {
  return kind === 'aoo_normal' || kind === 'aoo_trip' || kind === 'aoo_grapple';
}

function isIntimidateKind(kind: OpposedKind): boolean {
  return kind === 'intimidate';
}

function isThrowKind(kind: OpposedKind): boolean {
  return kind === 'throw_attack';
}

function isDamageAttackKind(kind: OpposedKind): boolean {
  return (
    kind === 'melee_attack' ||
    kind === 'charge_attack' ||
    kind === 'brace_charge' ||
    kind === 'coup_de_grace' ||
    kind === 'throw_attack' ||
    kind === 'aoo_normal'
  );
}

function canDefenderFightBack(kind: OpposedKind): boolean {
  return kind === 'melee_attack' || kind === 'charge_attack' || kind === 'aoo_normal';
}

function isManeuverKind(kind: OpposedKind): boolean {
  return (
    kind === 'aoo_trip' ||
    kind === 'aoo_grapple' ||
    kind === 'trip' ||
    kind === 'grapple' ||
    kind === 'pin' ||
    kind === 'bull_rush' ||
    kind === 'overrun' ||
    kind === 'disarm' ||
    kind === 'feint' ||
    kind === 'dirty_trick' ||
    kind === 'escape_grapple'
  );
}

export interface OpposedCombatModalProps {
  modalMode: 'aoo_prompt' | 'opposed_roll';
  initialEventId?: string;
  initialPauseId?: string;
  initialRemainingSteps?: number;
  initialProvokerId?: string;
  initialAttackerIds?: string[];
  initialAttackerId?: string;
  initialDefenderId?: string;
  initialOpposedKind?: string;
  initialReason?: string;
  initialDirtyTrick?: string;
  initialWeaponName?: string;
  initialWeaponId?: string;
  initialDamageExpr?: string;
  initialTempWeaponId?: string;
  initialTempMode?: string;
  initialMarkThrown?: boolean;
  initialActionId?: string;
  initialDyingRupture?: boolean;
  initialReadOnly?: boolean;
}

export function OpposedCombatModal({
  modalMode,
  initialEventId = '',
  initialPauseId = '',
  initialRemainingSteps = 0,
  initialProvokerId = '',
  initialAttackerIds = [],
  initialAttackerId = '',
  initialDefenderId = '',
  initialOpposedKind = '',
  initialReason = '',
  initialDirtyTrick = '',
  initialWeaponName = '',
  initialWeaponId = '',
  initialDamageExpr = '',
  initialTempWeaponId = '',
  initialTempMode = '',
  initialMarkThrown = false,
  initialActionId = '',
  initialDyingRupture = false,
  initialReadOnly = false,
}: OpposedCombatModalProps) {
  const {
    obrReady,
    playerName,
    claimedCharIds,
    roster,
    bestiary,
    combat,
    sceneTokens,
    gridDpi,
    sceneEnv,
    playerRole,
    simulatePcView,
  } = useExtensionStore();
  const isGmForFog = playerRole === 'GM' && !simulatePcView;

  const isAoOMode = modalMode === 'aoo_prompt';
  const myPlayerIdRef = useRef('');
  const suppressAtkSyncRef = useRef(false);
  const suppressDefSyncRef = useRef(false);
  const lastAtkSyncSigRef = useRef<string | null>(null);
  const lastDefSyncSigRef = useRef<string | null>(null);
  const remoteAttackerOverrideRef = useRef<{
    selectedAtkWeaponId?: string;
    attackerDamageExpr?: string;
    attackerSkill?: number;
    attackerBonus?: number;
    attackerPenalty?: number;
    useCoreWeaknessBonus?: boolean;
    useFightingDefensively?: boolean;
  } | null>(null);
  const remoteDefenderOverrideRef = useRef<{
    defenderDamageExpr?: string;
    defenderSkill?: number;
    defenderBonus?: number;
    defenderPenalty?: number;
  } | null>(null);
  const lastWeaponInitSigRef = useRef('');
  const defaultKind: OpposedKind =
    initialOpposedKind && initialOpposedKind in KIND_LABELS
      ? (initialOpposedKind as OpposedKind)
      : isAoOMode
      ? 'aoo_normal'
      : 'melee_attack';

  const [kind, setKind] = useState<OpposedKind>(defaultKind);
  const [attackerId, setAttackerId] = useState<string>(
    isAoOMode ? initialAttackerIds[0] ?? initialAttackerId : initialAttackerId
  );
  const [defenderId, setDefenderId] = useState<string>(
    isAoOMode ? initialProvokerId || initialDefenderId : initialDefenderId
  );

  // 过滤未唤醒静物（对 PL 保密）以及远端备用地图同名冗余棋子（开战时优先保留已入先攻棋子与当前已选棋子）
  const allTokens = useMemo(() => {
    const hiddenEntryIds = new Set(
      combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
    );
    const activeEntryIds = new Set(combat.entries.map((e) => e.tokenId));
    const filterByActive = combat.active && activeEntryIds.size > 0;
    const pinnedIds = new Set([attackerId, defenderId, initialAttackerId, initialDefenderId].filter(Boolean));
    return Object.values(sceneTokens).filter((t) => {
      if (pinnedIds.has(t.id)) return true;
      if (!isGmForFog && (t.state.hiddenFromPlayers || hiddenEntryIds.has(t.id))) {
        return false;
      }
      if (filterByActive && !activeEntryIds.has(t.id)) {
        return false;
      }
      return true;
    });
  }, [sceneTokens, combat.active, combat.entries, isGmForFog, attackerId, defenderId, initialAttackerId, initialDefenderId]);
  const [defenseMode, setDefenseMode] = useState<DefenseMode>(
    isManeuverKind(defaultKind)
      ? 'maneuver_def'
      : defaultKind === 'coup_de_grace'
      ? 'none'
      : 'dodge'
  );
  const [dirtyTrick, setDirtyTrick] = useState<DirtyTrickStatus>(
    DIRTY_TRICK_OPTIONS.some((o) => o.id === initialDirtyTrick)
      ? (initialDirtyTrick as DirtyTrickStatus)
      : 'blinded'
  );
  const [disarmTargetItemId, setDisarmTargetItemId] = useState<string>('');

  const [attackerSkill, setAttackerSkill] = useState<number>(50);
  const [defenderSkill, setDefenderSkill] = useState<number>(35);
  const [attackerBonus, setAttackerBonus] = useState<number>(
    initialTempMode === 'shatter' ? 1 : 0
  );
  const [attackerPenalty, setAttackerPenalty] = useState<number>(0);
  const [defenderBonus, setDefenderBonus] = useState<number>(0);
  const [defenderPenalty, setDefenderPenalty] = useState<number>(0);

  const [attackerDamageExpr, setAttackerDamageExpr] = useState<string>(
    initialDamageExpr || '1d3+db'
  );
  const [selectedAtkWeaponId, setSelectedAtkWeaponId] = useState<string>(initialWeaponId || '');
  const [defenderDamageExpr, setDefenderDamageExpr] = useState<string>('1d3+db');
  const [useGunParry, setUseGunParry] = useState<boolean>(false);
  const [selectedGunParryWeaponId, setSelectedGunParryWeaponId] = useState<string>('');

  const [consumeAttackerSlot, setConsumeAttackerSlot] = useState<boolean>(true);
  const [consumeDefenderReaction, setConsumeDefenderReaction] = useState<boolean>(
    !isManeuverKind(defaultKind) && defaultKind !== 'coup_de_grace'
  );

  const [unitStatusMap, setUnitStatusMap] = useState<Record<string, 'resolved' | 'passed'>>({});
  const [moverBlockedByAoO, setMoverBlockedByAoO] = useState<boolean>(false);
  const [moveResumed, setMoveResumed] = useState<boolean>(false);
  const [remoteResolved, setRemoteResolved] = useState<boolean>(false);
  const [resultLines, setResultLines] = useState<string[]>([]);
  const [winnerBanner, setWinnerBanner] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  // 订阅跨端/跨 iframe 同步事件（防止 GM 与 PL 重复掷骰，实时同步攻守双方各自的参数与应对选择）
  useEffect(() => {
    if (!obrReady) return;
    void OBR.player
      .getId()
      .then((id) => {
        myPlayerIdRef.current = id;
      })
      .catch(() => {});
  }, [obrReady]);

  useEffect(() => {
    if (!obrReady || !initialEventId) return;
    return subscribeCrossIframeEvent((payload) => {
      if (payload.type === 'COMBAT_MODAL_RESOLVED' && payload.eventId === initialEventId) {
        setWinnerBanner(`${payload.winnerBanner}（由 ${payload.resolvedBy} 结算）`);
        setResultLines(payload.lines);
        setRemoteResolved(true);
      } else if (payload.type === 'AOO_UNIT_DONE' && payload.eventId === initialEventId) {
        setUnitStatusMap((prev) => ({ ...prev, [payload.attackerId]: payload.outcome }));
        if (payload.moverBlocked) setMoverBlockedByAoO(true);
      } else if (
        payload.type === 'COMBAT_MODAL_SYNC' &&
        payload.eventId === initialEventId
      ) {
        if (payload.senderId && myPlayerIdRef.current && payload.senderId === myPlayerIdRef.current) {
          return;
        }
        const scope = payload.syncScope ?? 'both';
        if (scope === 'attacker' || scope === 'both') {
          suppressAtkSyncRef.current = true;
          remoteAttackerOverrideRef.current = {
            selectedAtkWeaponId: payload.selectedAtkWeaponId,
            attackerDamageExpr: payload.attackerDamageExpr,
            attackerSkill: payload.attackerSkill,
            attackerBonus: payload.attackerBonus,
            attackerPenalty: payload.attackerPenalty,
            useCoreWeaknessBonus: payload.useCoreWeaknessBonus,
            useFightingDefensively: payload.useFightingDefensively,
          };
          if (payload.kind && payload.kind in KIND_LABELS) {
            setKind(payload.kind as OpposedKind);
          }
          if (payload.attackerId) setAttackerId(payload.attackerId);
          if (payload.defenderId) setDefenderId(payload.defenderId);
          if (typeof payload.selectedAtkWeaponId === 'string') {
            setSelectedAtkWeaponId(payload.selectedAtkWeaponId);
          }
          if (typeof payload.attackerDamageExpr === 'string' && payload.attackerDamageExpr) {
            setAttackerDamageExpr(payload.attackerDamageExpr);
          }
          if (typeof payload.attackerSkill === 'number' && Number.isFinite(payload.attackerSkill)) {
            setAttackerSkill(payload.attackerSkill);
          }
          if (typeof payload.attackerBonus === 'number' && Number.isFinite(payload.attackerBonus)) {
            setAttackerBonus(payload.attackerBonus);
          }
          if (typeof payload.attackerPenalty === 'number' && Number.isFinite(payload.attackerPenalty)) {
            setAttackerPenalty(payload.attackerPenalty);
          }
          if (
            payload.dirtyTrick &&
            DIRTY_TRICK_OPTIONS.some((o) => o.id === payload.dirtyTrick)
          ) {
            setDirtyTrick(payload.dirtyTrick as DirtyTrickStatus);
          }
          if (typeof payload.disarmTargetItemId === 'string') {
            setDisarmTargetItemId(payload.disarmTargetItemId);
          }
        }
        if (scope === 'defender' || scope === 'both') {
          suppressDefSyncRef.current = true;
          remoteDefenderOverrideRef.current = {
            defenderDamageExpr: payload.defenderDamageExpr,
            defenderSkill: payload.defenderSkill,
            defenderBonus: payload.defenderBonus,
            defenderPenalty: payload.defenderPenalty,
          };
          if (
            payload.defenseMode === 'dodge' ||
            payload.defenseMode === 'fight_back' ||
            payload.defenseMode === 'maneuver_def' ||
            payload.defenseMode === 'none'
          ) {
            setDefenseMode(payload.defenseMode);
            setConsumeDefenderReaction(
              payload.defenseMode === 'dodge' || payload.defenseMode === 'fight_back'
            );
          }
          if (typeof payload.useGunParry === 'boolean') {
            setUseGunParry(payload.useGunParry);
          }
          if (typeof payload.selectedGunParryWeaponId === 'string') {
            setSelectedGunParryWeaponId(payload.selectedGunParryWeaponId);
          }
          if (typeof payload.defenderDamageExpr === 'string' && payload.defenderDamageExpr) {
            setDefenderDamageExpr(payload.defenderDamageExpr);
          }
          if (typeof payload.defenderSkill === 'number' && Number.isFinite(payload.defenderSkill)) {
            setDefenderSkill(payload.defenderSkill);
          }
          if (typeof payload.defenderBonus === 'number' && Number.isFinite(payload.defenderBonus)) {
            setDefenderBonus(payload.defenderBonus);
          }
          if (typeof payload.defenderPenalty === 'number' && Number.isFinite(payload.defenderPenalty)) {
            setDefenderPenalty(payload.defenderPenalty);
          }
        }
      } else if (
        payload.type === 'RESUME_TACTICAL_MOVE' &&
        initialPauseId &&
        payload.pauseId === initialPauseId
      ) {
        setMoveResumed(true);
      }
    });
  }, [obrReady, initialEventId, initialPauseId]);

  // 自动识别威胁列表（借机模式）：实时过滤掉已阵亡(HP<=0)或失能单位，彻底防止死尸借机
  const threateningAttackers = useMemo(() => {
    if (!isAoOMode) return [];
    const isAliveCapable = (tok: NonNullable<(typeof sceneTokens)[string]>) => {
      if (tok.state.hp <= 0) return false;
      return !tok.state.statuses.some(
        (st) =>
          st.id === 'dying' ||
          st.id === 'helpless' ||
          st.id === 'paralyzed' ||
          st.id === 'dazed'
      );
    };
    const ids = new Set<string>(
      initialAttackerIds.filter((id) => {
        const tok = sceneTokens[id];
        return Boolean(tok && isAliveCapable(tok));
      })
    );
    const provoker = defenderId ? sceneTokens[defenderId] : undefined;
    if (provoker && ids.size === 0) {
      const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
      const selfGeo = geos.find((g) => g.id === provoker.id);
      if (selfGeo) {
        for (const other of geos) {
          if (other.id === selfGeo.id || other.faction === selfGeo.faction) continue;
          const tok = sceneTokens[other.id];
          if (!tok || !isAliveCapable(tok)) continue;
          if (selfGeo.cells.some((c) => doesThreatenCell(other, c))) {
            ids.add(other.id);
          }
        }
      }
    }
    return Array.from(ids)
      .map((id) => sceneTokens[id])
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [isAoOMode, initialAttackerIds, defenderId, sceneTokens, roster, gridDpi]);

  // 自动补齐默认攻防双方（如果是 PL，优先默认选中自己绑定的拦截棋子）
  useEffect(() => {
    if (!obrReady || allTokens.length === 0) return;
    if (!attackerId || !sceneTokens[attackerId]) {
      const myBoundAttacker = threateningAttackers.find((t) =>
        claimedCharIds.includes(t.state.charId)
      );
      const candidate =
        myBoundAttacker ??
        threateningAttackers[0] ??
        allTokens.find((t) => t.id !== defenderId) ??
        allTokens[0];
      if (candidate) setAttackerId(candidate.id);
    }
    if (!defenderId || !sceneTokens[defenderId]) {
      const atkTok = attackerId ? sceneTokens[attackerId] : undefined;
      const opp =
        allTokens.find(
          (t) => t.id !== attackerId && (!atkTok || t.state.faction !== atkTok.state.faction)
        ) ?? allTokens.find((t) => t.id !== attackerId);
      if (opp) setDefenderId(opp.id);
    }
  }, [obrReady, allTokens, attackerId, defenderId, sceneTokens, threateningAttackers, claimedCharIds]);

  // 如果打开借机弹窗时当前玩家绑定了列表中的某一枚，优先切到自己的棋子
  useEffect(() => {
    if (!isAoOMode || threateningAttackers.length <= 1 || claimedCharIds.length === 0) return;
    const mine = threateningAttackers.find((t) => claimedCharIds.includes(t.state.charId));
    if (mine && attackerId !== mine.id && !unitStatusMap[mine.id]) {
      setAttackerId(mine.id);
    }
    // 仅在初始加载时执行一次切换
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAoOMode, obrReady]);

  const attackerTok = attackerId ? sceneTokens[attackerId] : undefined;
  const defenderTok = defenderId ? sceneTokens[defenderId] : undefined;
  const attackerProf = attackerTok ? roster.characters[attackerTok.state.charId] : undefined;
  const defenderProf = defenderTok ? roster.characters[defenderTok.state.charId] : undefined;

  const attackerName = attackerTok
    ? attackerTok.state.customName ?? attackerProf?.name ?? attackerTok.name
    : '未选攻方';
  const defenderName = defenderTok
    ? defenderTok.state.customName ?? defenderProf?.name ?? defenderTok.name
    : '未选守方';

  const isMyDefender = Boolean(defenderTok && claimedCharIds.includes(defenderTok.state.charId));

  const attackerMeleeWeapons = useMemo(() => {
    const state = attackerTok?.state;
    const allowBraceFirearms = kind === 'brace_charge';
    const allowPinnedId = initialWeaponId || '';
    const reg = getAllRegularWeapons(state, attackerProf).filter((w) => {
      const ws = state?.weaponStates?.[w.id];
      if (ws?.dropped || ws?.thrown) return false;
      if (isFirearm(w)) {
        if (!allowBraceFirearms) return false;
        if (ws?.jammed) return false;
        const curAmmo = ws?.ammo ?? w.maxAmmo;
        if (typeof w.maxAmmo === 'number' && typeof curAmmo === 'number' && curAmmo <= 0) {
          return false;
        }
      }
      if (isUnarmedWeaponProfile(w)) return true;
      if (allowPinnedId && w.id === allowPinnedId) return true;
      if (state && !isItemHeldInHands(w.id, state, attackerProf)) return false;
      return true;
    });
    const tempProfiles: WeaponProfile[] = (state?.tempWeapons ?? [])
      .filter(
        (tw) =>
          tw.durability > 0 &&
          ((initialTempWeaponId && tw.id === initialTempWeaponId) ||
            (state ? isItemHeldInHands(tw.id, state, attackerProf) : true))
      )
      .map((tw) => ({
        id: tw.id,
        name: tw.name,
        category: tw.category === 'long_reach' ? 'melee_reach' : 'melee_blunt',
        skill: 'fighting_brawl',
        damage: tw.damage,
        baseRangeGrids: tw.category === 'long_reach' ? 2 : 1,
        impale: tw.category === 'light_blade',
      }));
    return [...reg, ...tempProfiles];
  }, [attackerTok?.state, attackerProf, kind, initialWeaponId, initialTempWeaponId]);

  const defenderMeleeWeapons = useMemo(() => {
    const state = defenderTok?.state;
    const reg = getAllRegularWeapons(state, defenderProf).filter((w) => {
      if (isFirearm(w)) return false;
      const ws = state?.weaponStates?.[w.id];
      if (ws?.dropped || ws?.thrown) return false;
      if (isUnarmedWeaponProfile(w)) return true;
      if (state && !isItemHeldInHands(w.id, state, defenderProf)) return false;
      return true;
    });
    const tempProfiles: WeaponProfile[] = (state?.tempWeapons ?? [])
      .filter((tw) => tw.durability > 0 && (state ? isItemHeldInHands(tw.id, state, defenderProf) : true))
      .map((tw) => ({
        id: tw.id,
        name: tw.name,
        category: tw.category === 'long_reach' ? 'melee_reach' : 'melee_blunt',
        skill: 'fighting_brawl',
        damage: tw.damage,
        baseRangeGrids: tw.category === 'long_reach' ? 2 : 1,
        impale: tw.category === 'light_blade',
      }));
    return [...reg, ...tempProfiles];
  }, [defenderTok?.state, defenderProf]);

  // 【枪反】专长可用火器：守方拥有 gun_parry 且手持已上膛、未卡壳、未掉落的单手枪/霰弹枪
  const defenderGunParryWeapons = useMemo(() => {
    if (!defenderTok || !defenderProf?.feats.includes('gun_parry')) return [];
    return getAllRegularWeapons(defenderTok.state, defenderProf).filter((w) => {
      if (w.category !== 'handgun' && w.category !== 'shotgun' && w.category !== 'shotgun_slug') {
        return false;
      }
      if (!isItemHeldInHands(w.id, defenderTok.state, defenderProf)) return false;
      const ws = defenderTok.state.weaponStates?.[w.id];
      if (ws?.dropped || ws?.thrown || ws?.jammed) return false;
      const ammo = ws?.ammo ?? w.maxAmmo;
      if (typeof w.maxAmmo === 'number' && typeof ammo === 'number' && ammo <= 0) return false;
      return true;
    });
  }, [defenderTok, defenderProf]);

  const activeGunParryWeapon = useMemo(
    () =>
      defenderGunParryWeapons.find((w) => w.id === selectedGunParryWeaponId) ??
      defenderGunParryWeapons[0],
    [defenderGunParryWeapons, selectedGunParryWeaponId]
  );

  useEffect(() => {
    if (defenderGunParryWeapons.length === 0) {
      if (useGunParry) setUseGunParry(false);
      if (selectedGunParryWeaponId) setSelectedGunParryWeaponId('');
    } else if (!defenderGunParryWeapons.some((w) => w.id === selectedGunParryWeaponId)) {
      setSelectedGunParryWeaponId(defenderGunParryWeapons[0].id);
    }
  }, [defenderGunParryWeapons, selectedGunParryWeaponId, useGunParry]);

  const defenderHeldTargets = useMemo(() => {
    if (!defenderTok) return [];
    return getHeldWeaponsForDisarm(defenderTok.state, defenderProf);
  }, [defenderTok, defenderProf]);

  useEffect(() => {
    if (kind !== 'disarm') return;
    if (defenderHeldTargets.length === 0) {
      setDisarmTargetItemId('');
    } else if (!defenderHeldTargets.some((h) => h.itemId === disarmTargetItemId)) {
      setDisarmTargetItemId(defenderHeldTargets[0].itemId);
    }
  }, [kind, defenderHeldTargets, disarmTargetItemId]);

  const attackerLimits = useMemo(() => {
    if (!attackerTok) return null;
    return deriveTurnLimits({
      token: attackerTok.state,
      profile: attackerProf,
      nearbyHumanAllies: countNearbyHumanAllies(attackerTok.id, sceneTokens, roster, gridDpi),
      isSurpriseRound: combat.active && combat.round === 0,
      receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
  }, [
    attackerTok,
    attackerProf,
    sceneTokens,
    roster,
    gridDpi,
    combat.active,
    combat.round,
    combat.sharedTeamFeat,
  ]);

  const defenderLimits = useMemo(() => {
    if (!defenderTok) return null;
    return deriveTurnLimits({
      token: defenderTok.state,
      profile: defenderProf,
      nearbyHumanAllies: countNearbyHumanAllies(defenderTok.id, sceneTokens, roster, gridDpi),
      isSurpriseRound: combat.active && combat.round === 0,
      receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
  }, [
    defenderTok,
    defenderProf,
    sceneTokens,
    roster,
    gridDpi,
    combat.active,
    combat.round,
    combat.sharedTeamFeat,
  ]);

  const attackerNearbyAllies = useMemo(() => {
    if (!attackerTok) return 0;
    return countNearbyHumanAllies(attackerTok.id, sceneTokens, roster, gridDpi);
  }, [attackerTok, sceneTokens, roster, gridDpi]);

  const defenderNearbyAllies = useMemo(() => {
    if (!defenderTok) return 0;
    return countNearbyHumanAllies(defenderTok.id, sceneTokens, roster, gridDpi);
  }, [defenderTok, sceneTokens, roster, gridDpi]);

  const [autoClearRedCircleOnResolve, setAutoClearRedCircleOnResolve] = useState(true);
  const isRedCircleLockerAttack = Boolean(
    defenderTok?.state.redCircle.active &&
      attackerTok &&
      attackerTok.state.faction === 'enemy' &&
      (!defenderTok.state.redCircle.lockerTokenId ||
        defenderTok.state.redCircle.lockerTokenId === attackerTok.id)
  );
  const redCircleDodgePenaltyActive = useMemo(
    () =>
      isRedCircleSoloDodgePenaltyActive({
        defenderState: defenderTok?.state,
        defenderProfile: defenderProf,
        attackerTokenId: attackerTok?.id,
        defenseMode,
        defenderNearbyAllies,
      }),
    [defenderTok?.state, defenderProf, attackerTok?.id, defenseMode, defenderNearbyAllies]
  );

  const attackerIncapacitatedForAoO = Boolean(
    (isAoOMode || isAoOKind(kind)) &&
      attackerTok &&
      (attackerTok.state.hp <= 0 ||
        isTotalDefenseBlockingOffenseReaction(attackerTok.state) ||
        attackerTok.state.statuses.some(
          (st) =>
            st.id === 'dying' ||
            st.id === 'helpless' ||
            st.id === 'paralyzed' ||
            st.id === 'dazed'
        ))
  );

  const defenderIncapacitated = Boolean(
    defenderTok?.state.statuses.some(
      (st) =>
        st.id === 'dying' ||
        st.id === 'helpless' ||
        st.id === 'paralyzed' ||
        st.id === 'dazed'
    )
  );
  const revealedCoreWeaknesses = useMemo(
    () => getRevealedCoreWeaknesses(defenderProf, bestiary),
    [defenderProf, bestiary]
  );
  const coreWeaknessActive = useMemo(
    () => hasCoreWeaknessRevealed(defenderProf, bestiary, combat.exposedWeaknessCharIds),
    [defenderProf, bestiary, combat.exposedWeaknessCharIds]
  );
  const spotterBonusActive = useMemo(() => {
    if (!defenderTok || !attackerProf) return false;
    const mark = combat.spotterMarks?.[defenderTok.state.charId];
    if (!mark || mark.round !== combat.round) return false;
    const markerProf = roster.characters[mark.byCharId];
    const hasTier3Spotter =
      attackerProf.feats.includes('team_coop_execute') &&
      attackerProf.bonds.some((b) => b.partnerCharId === mark.byCharId && b.tier >= 3);
    const hasWeakpointHunter = Boolean((markerProf?.feats as readonly string[] | undefined)?.includes('weakpoint_hunter'));
    return hasTier3Spotter || hasWeakpointHunter;
  }, [defenderTok, attackerProf, combat.spotterMarks, combat.round, roster.characters]);
  const deadeyeWeaknessActive = Boolean(
    coreWeaknessActive && (attackerProf?.feats as readonly string[] | undefined)?.includes('deadeye_aim')
  );
  const [useCoreWeaknessBonus, setUseCoreWeaknessBonus] = useState(false);
  const canToggleFightingDefensively =
    !isIntimidateKind(kind) &&
    !isAoOMode &&
    !isAoOKind(kind) &&
    kind !== 'brace_charge' &&
    kind !== 'coup_de_grace';
  const [useFightingDefensively, setUseFightingDefensively] = useState(false);

  useEffect(() => {
    setUseCoreWeaknessBonus(coreWeaknessActive && !isIntimidateKind(kind));
  }, [coreWeaknessActive, defenderTok?.id, kind]);

  useEffect(() => {
    setUseFightingDefensively(
      canToggleFightingDefensively &&
        attackerTok?.state.defensiveStance === 'fighting_defensively'
    );
  }, [attackerTok?.id, attackerTok?.state.defensiveStance, canToggleFightingDefensively]);

  const unifiedTactical = useMemo(() => {
    if (!attackerTok || !defenderTok || attackerTok.id === defenderTok.id) return null;
    const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const aGeo = geos.find((g) => g.id === attackerTok.id);
    const dGeo = geos.find((g) => g.id === defenderTok.id);
    if (!aGeo || !dGeo) return null;
    return computeUnifiedTacticalModifiers({
      attackerGeo: aGeo,
      targetGeo: dGeo,
      allGeos: geos,
      sceneEnv,
      ambientLight: combat.ambientLight,
      gridDpi,
      sharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
  }, [
    attackerTok,
    defenderTok,
    sceneTokens,
    roster,
    gridDpi,
    sceneEnv,
    combat.ambientLight,
    combat.sharedTeamFeat,
  ]);

  const sneakEval = useMemo(() => {
    if (isIntimidateKind(kind)) {
      return evaluateSneakAttack({});
    }
    return evaluateSneakAttack({
      attackerState: attackerTok?.state,
      attackerProfile: attackerProf,
      defenderState: defenderTok?.state,
      isRanged: isThrowKind(kind),
      distanceGrids: unifiedTactical?.base.distanceGrids ?? 1,
      isFlanked: Boolean(unifiedTactical?.base.flanking.flanked),
      targetTotalConcealment:
        getEffectiveTargetConcealment(
          unifiedTactical?.lighting.concealment ?? 'none',
          defenderTok?.state,
          unifiedTactical?.lighting.rawLight
        ).concealment === 'total_50',
    });
  }, [
    kind,
    attackerTok?.state,
    attackerProf,
    defenderTok?.state,
    unifiedTactical,
  ]);

  const defenderFlatFootedReasons = useMemo(
    () => getFlatFootedReasons(defenderTok?.state),
    [defenderTok?.state]
  );

  const defenderReactionLocked =
    isTokenFlatFooted(defenderTok?.state) ||
    defenderIncapacitated ||
    sneakEval.forceDefenderFlatFooted;
  const defenderTotalDefenseBlocksCounter = isTotalDefenseBlockingOffenseReaction(
    defenderTok?.state
  );
  const effectiveDefenseLocked = isIntimidateKind(kind)
    ? defenderIncapacitated
    : defenderReactionLocked;

  const remainingAoOAttackers = useMemo(
    () => threateningAttackers.filter((t) => !unitStatusMap[t.id]),
    [threateningAttackers, unitStatusMap]
  );
  const allAoODone =
    isAoOMode && threateningAttackers.length > 0 && remainingAoOAttackers.length === 0;
  const currentAoODone = Boolean(isAoOMode && attackerTok && unitStatusMap[attackerTok.id]);

  const modalAuth = useMemo(
    () =>
      resolveOpposedModalAuth({
        modalMode,
        initialReadOnly: Boolean(initialReadOnly),
        isGm: isGmForFog,
        claimedCharIds,
        attackerCharId: attackerTok?.state.charId,
        attackerOwnerCharId:
          attackerProf?.kind === 'animal' ? getAnimalOwnerCharId(attackerProf) : undefined,
        attackerFaction: attackerTok?.state.faction,
        attackerKind: attackerProf?.kind,
        attackerName,
        defenderCharId: defenderTok?.state.charId,
        defenderOwnerCharId:
          defenderProf?.kind === 'animal' ? getAnimalOwnerCharId(defenderProf) : undefined,
        defenderFaction: defenderTok?.state.faction,
        defenderKind: defenderProf?.kind,
        defenderName,
        defenderReactionLocked: effectiveDefenseLocked,
        threateningAttackerCharIds: threateningAttackers.map((t) => t.state.charId),
        remainingAttackerCharIds: remainingAoOAttackers.map((t) => t.state.charId),
        allAoODone,
        moverBlockedByAoO,
        hasPauseId: Boolean(initialPauseId),
        attackerSkillsUnlocked: isBestiaryBaseSkillsUnlocked(
          attackerTok?.state.charId,
          bestiary
        ),
        defenderSkillsUnlocked: isBestiaryBaseSkillsUnlocked(
          defenderTok?.state.charId,
          bestiary
        ),
      }),
    [
      modalMode,
      initialReadOnly,
      isGmForFog,
      claimedCharIds,
      attackerTok?.state.charId,
      attackerTok?.state.faction,
      attackerProf,
      attackerName,
      defenderTok?.state.charId,
      defenderTok?.state.faction,
      defenderProf,
      defenderName,
      effectiveDefenseLocked,
      threateningAttackers,
      remainingAoOAttackers,
      allAoODone,
      moverBlockedByAoO,
      initialPauseId,
      bestiary,
    ]
  );

  const isReadOnly = modalAuth.isEffectiveReadOnly;

  // 若移动借机已被借机方全部直接放行（0 次出刀）且移动已自动恢复，被借机方窗口自动关闭免多点一次
  useEffect(() => {
    if (
      !isAoOMode ||
      !modalAuth.isDefenderOnlyInAoO ||
      !moveResumed ||
      threateningAttackers.length === 0 ||
      resultLines.length > 0
    ) {
      return;
    }
    const allPassedWithoutRoll = threateningAttackers.every(
      (t) => unitStatusMap[t.id] === 'passed'
    );
    if (allPassedWithoutRoll) {
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);
    }
  }, [
    isAoOMode,
    modalAuth.isDefenderOnlyInAoO,
    moveResumed,
    threateningAttackers,
    unitStatusMap,
    resultLines.length,
  ]);

  // 攻方参数同步（仅拥有攻方编辑权的一端向外同步攻方参数，首次挂载只记录基线不盲发）
  useEffect(() => {
    if (!obrReady || !initialEventId || !modalAuth.canEditAttacker) return;
    const sig = [
      kind,
      attackerId,
      defenderId,
      selectedAtkWeaponId,
      attackerDamageExpr,
      attackerSkill,
      attackerBonus,
      attackerPenalty,
      dirtyTrick,
      disarmTargetItemId,
      useCoreWeaknessBonus ? '1' : '0',
      useFightingDefensively ? '1' : '0',
    ].join('|');
    if (suppressAtkSyncRef.current) {
      suppressAtkSyncRef.current = false;
      lastAtkSyncSigRef.current = sig;
      return;
    }
    if (lastAtkSyncSigRef.current === null) {
      lastAtkSyncSigRef.current = sig;
      return;
    }
    if (sig === lastAtkSyncSigRef.current) return;
    lastAtkSyncSigRef.current = sig;
    const sendNow = async () => {
      const myId = myPlayerIdRef.current || (await OBR.player.getId().catch(() => ''));
      await emitCrossIframeEvent({
        type: 'COMBAT_MODAL_SYNC',
        eventId: initialEventId,
        syncScope: 'attacker',
        kind,
        attackerId,
        defenderId,
        selectedAtkWeaponId,
        attackerDamageExpr,
        attackerSkill,
        attackerBonus,
        attackerPenalty,
        dirtyTrick,
        disarmTargetItemId,
        useCoreWeaknessBonus,
        useFightingDefensively,
        senderId: myId,
      });
    };
    void sendNow().catch(() => {});
  }, [
    obrReady,
    initialEventId,
    modalAuth.canEditAttacker,
    kind,
    attackerId,
    defenderId,
    selectedAtkWeaponId,
    attackerDamageExpr,
    attackerSkill,
    attackerBonus,
    attackerPenalty,
    dirtyTrick,
    disarmTargetItemId,
    useCoreWeaknessBonus,
    useFightingDefensively,
  ]);

  // 守方应对同步（仅拥有守方编辑权的一端向外同步应对选择，附带 650ms 幂等重播防止对端弹窗尚在加载）
  useEffect(() => {
    if (!obrReady || !initialEventId || !modalAuth.canEditDefender) return;
    const sig = [
      defenseMode,
      useGunParry ? '1' : '0',
      selectedGunParryWeaponId,
      defenderDamageExpr,
      defenderSkill,
      defenderBonus,
      defenderPenalty,
    ].join('|');
    if (suppressDefSyncRef.current) {
      suppressDefSyncRef.current = false;
      lastDefSyncSigRef.current = sig;
      return;
    }
    if (lastDefSyncSigRef.current === null) {
      lastDefSyncSigRef.current = sig;
      return;
    }
    if (sig === lastDefSyncSigRef.current) return;
    lastDefSyncSigRef.current = sig;
    const sendNow = async () => {
      const myId = myPlayerIdRef.current || (await OBR.player.getId().catch(() => ''));
      await emitCrossIframeEvent({
        type: 'COMBAT_MODAL_SYNC',
        eventId: initialEventId,
        syncScope: 'defender',
        defenseMode,
        useGunParry,
        selectedGunParryWeaponId,
        defenderDamageExpr,
        defenderSkill,
        defenderBonus,
        defenderPenalty,
        senderId: myId,
      });
    };
    void sendNow().catch(() => {});
    const replayTimer = window.setTimeout(() => {
      void sendNow().catch(() => {});
    }, 650);
    return () => window.clearTimeout(replayTimer);
  }, [
    obrReady,
    initialEventId,
    modalAuth.canEditDefender,
    defenseMode,
    useGunParry,
    selectedGunParryWeaponId,
    defenderDamageExpr,
    defenderSkill,
    defenderBonus,
    defenderPenalty,
  ]);

  useEffect(() => {
    if (effectiveDefenseLocked && defenseMode !== 'none') {
      setDefenseMode('none');
    } else if (defenderTotalDefenseBlocksCounter && defenseMode === 'fight_back') {
      setUseGunParry(false);
      setDefenseMode('dodge');
    }
  }, [effectiveDefenseLocked, defenderTotalDefenseBlocksCounter, defenseMode]);

  useEffect(() => {
    if (isIntimidateKind(kind)) {
      setDefenseMode(defenderIncapacitated ? 'none' : 'maneuver_def');
      setConsumeDefenderReaction(false);
    } else if (isManeuverKind(kind)) {
      setDefenseMode(defenderReactionLocked ? 'none' : 'maneuver_def');
      setConsumeDefenderReaction(false);
    } else if (kind === 'coup_de_grace' || defenderReactionLocked) {
      setDefenseMode('none');
      setConsumeDefenderReaction(false);
    } else {
      setDefenseMode('dodge');
      setConsumeDefenderReaction(true);
    }
  }, [kind, defenderTok?.id, defenderReactionLocked, defenderIncapacitated]);

  useEffect(() => {
    if (!attackerTok) return;
    const usePresetWeapon =
      (!initialAttackerId || attackerTok.id === initialAttackerId) &&
      Boolean(initialWeaponId || initialWeaponName || initialDamageExpr);

    const presetIsUnarmed = Boolean(
      initialWeaponName && isUnarmedWeaponProfile({ id: initialWeaponId || '', name: initialWeaponName, category: 'melee_blunt' })
    );
    const matchedPresetWeapon = usePresetWeapon
      ? attackerMeleeWeapons.find(
          (w) =>
            (initialWeaponId && w.id === initialWeaponId) ||
            (initialWeaponName && w.name === initialWeaponName) ||
            (presetIsUnarmed && isUnarmedWeaponProfile(w)) ||
            (!presetIsUnarmed && initialDamageExpr && w.damage === initialDamageExpr)
        )
      : undefined;
    const defaultMeleeWeapon = presetIsUnarmed
      ? matchedPresetWeapon
      : matchedPresetWeapon ?? attackerMeleeWeapons[0];

    const weaponInitSig = `${attackerTok.id}|${kind}|${initialWeaponId}|${initialWeaponName}|${initialDamageExpr}`;
    const shouldResetWeaponSelection = lastWeaponInitSigRef.current !== weaponInitSig;
    if (shouldResetWeaponSelection) {
      lastWeaponInitSigRef.current = weaponInitSig;
      if (isIntimidateKind(kind)) {
        setAttackerSkill(getProfileSkill(attackerProf, 'intimidate', 15));
      } else if (isThrowKind(kind)) {
        setAttackerSkill(getProfileSkill(attackerProf, 'throw', 20));
      } else if (defaultMeleeWeapon) {
        setAttackerSkill(resolveWeaponSkillValue(defaultMeleeWeapon, attackerProf, 50));
      } else {
        setAttackerSkill(getProfileSkill(attackerProf, 'fighting_brawl', 50));
      }

      if (usePresetWeapon && initialDamageExpr) {
        setAttackerDamageExpr(initialDamageExpr);
        setSelectedAtkWeaponId(
          matchedPresetWeapon
            ? matchedPresetWeapon.id
            : presetIsUnarmed
            ? '__unarmed__'
            : '__preset__'
        );
      } else if (defaultMeleeWeapon) {
        setAttackerDamageExpr(defaultMeleeWeapon.damage || '1d3+db');
        setSelectedAtkWeaponId(defaultMeleeWeapon.id);
      } else {
        setAttackerDamageExpr('1d3+db');
        setSelectedAtkWeaponId('__unarmed__');
      }
    }
    const isShatter =
      initialTempMode === 'shatter' &&
      (!initialAttackerId || attackerTok.id === initialAttackerId);

    const existingFightingDefPen = canToggleFightingDefensively
      ? getDefensiveStanceAttackPenalty(attackerTok.state, false)
      : 0;
    if (isIntimidateKind(kind)) {
      setAttackerBonus(0);
      setAttackerPenalty(0);
    } else if (isThrowKind(kind)) {
      const tactBonus = unifiedTactical?.finalRangedBonus ?? (attackerTok.state.aidedAttackBonus ? 1 : 0);
      const tactPen = unifiedTactical?.finalRangedPenalty ?? 0;
      const weakBonus = (coreWeaknessActive ? 1 : 0) + (spotterBonusActive ? 1 : 0);
      const overloadBonus = attackerTok.state.nextAttackBuff?.bonusDice ?? 0;
      const improvisedNonProfPenalty =
        isShatter && Boolean(initialTempWeaponId) && !attackerProf?.feats.includes('improvised_brawler')
          ? 1
          : 0;
      setAttackerBonus(Math.min(3, tactBonus + (isShatter ? 1 : 0) + weakBonus + overloadBonus));
      setAttackerPenalty(Math.min(3, tactPen + improvisedNonProfPenalty + existingFightingDefPen));
    } else {
      const tactBonus = unifiedTactical?.finalMeleeBonus ?? (attackerTok.state.aidedAttackBonus ? 1 : 0);
      const tactPen = unifiedTactical?.finalMeleePenalty ?? 0;
      const featManeuverBonus =
        ((kind === 'grapple' || kind === 'pin') && attackerProf?.feats.includes('grapple_master') ? 1 : 0) +
        ((kind === 'trip' || kind === 'disarm') && attackerProf?.feats.includes('trip_disarm_pro') ? 1 : 0);
      const extraBonus =
        (kind === 'charge_attack' || kind === 'brace_charge' ? 1 : 0) +
        (isManeuverKind(kind) && attackerNearbyAllies > 0 ? 1 : 0) +
        featManeuverBonus;
      const weakBonus = (coreWeaknessActive ? 1 : 0) + (spotterBonusActive ? 1 : 0);
      const overloadBonus = attackerTok.state.nextAttackBuff?.bonusDice ?? 0;
      setAttackerBonus(Math.min(3, tactBonus + extraBonus + weakBonus + overloadBonus));
      setAttackerPenalty(Math.min(3, tactPen + existingFightingDefPen));
    }
    if (remoteAttackerOverrideRef.current) {
      const ov = remoteAttackerOverrideRef.current;
      remoteAttackerOverrideRef.current = null;
      if (typeof ov.selectedAtkWeaponId === 'string') setSelectedAtkWeaponId(ov.selectedAtkWeaponId);
      if (typeof ov.attackerDamageExpr === 'string' && ov.attackerDamageExpr) {
        setAttackerDamageExpr(ov.attackerDamageExpr);
      }
      if (typeof ov.attackerSkill === 'number' && Number.isFinite(ov.attackerSkill)) {
        setAttackerSkill(ov.attackerSkill);
      }
      if (typeof ov.attackerBonus === 'number' && Number.isFinite(ov.attackerBonus)) {
        setAttackerBonus(ov.attackerBonus);
      }
      if (typeof ov.attackerPenalty === 'number' && Number.isFinite(ov.attackerPenalty)) {
        setAttackerPenalty(ov.attackerPenalty);
      }
      if (typeof ov.useCoreWeaknessBonus === 'boolean') {
        setUseCoreWeaknessBonus(ov.useCoreWeaknessBonus);
      }
      if (typeof ov.useFightingDefensively === 'boolean') {
        setUseFightingDefensively(ov.useFightingDefensively);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在攻方切换或受援状态变化时重置表单默认值
  }, [
    attackerTok?.id,
    attackerTok?.state.aidedAttackBonus,
    attackerProf,
    attackerMeleeWeapons,
    kind,
    attackerNearbyAllies,
    initialDamageExpr,
    initialAttackerId,
    initialTempMode,
    unifiedTactical,
    coreWeaknessActive,
    spotterBonusActive,
  ]);

  const defenderTokId = defenderTok?.id;
  const defenderAidedDef = defenderTok?.state.aidedDefenseBonus;
  const defenderDefensiveStance = defenderTok?.state.defensiveStance;
  const defenderCarryingAlly = Boolean(defenderTok?.state.carryingAlly);
  const defenderSqueezePen = defenderTok
    ? defenderTok.state.statuses.some((s) => s.id === 'squeezing_tight')
      ? 2
      : defenderTok.state.statuses.some((s) => s.id === 'squeezing_half')
      ? 1
      : 0
    : 0;

  useEffect(() => {
    if (!defenderTokId) return;
    const fightVal = getProfileSkill(defenderProf, 'fighting_brawl', 45);
    const dodgeVal = defaultDodgeValue(defenderProf);
    const aidedDef = defenderAidedDef ? 1 : 0;
    const stanceDodgeBonus = getDefensiveStanceDodgeBonus({
      defensiveStance: defenderDefensiveStance,
    });
    const squeezeDefPen = defenderSqueezePen;
    if (defenseMode === 'dodge') {
      setDefenderSkill(dodgeVal);
      setDefenderBonus(Math.min(3, aidedDef + stanceDodgeBonus));
      setDefenderPenalty(
        Math.min(
          3,
          (defenderLimits?.nextReactionPenaltyDice ?? 0) +
            (redCircleDodgePenaltyActive ? 1 : 0) +
            (defenderCarryingAlly ? 1 : 0) +
            squeezeDefPen
        )
      );
    } else if (defenseMode === 'fight_back') {
      if (useGunParry && activeGunParryWeapon) {
        setDefenderSkill(resolveWeaponSkillValue(activeGunParryWeapon, defenderProf, 50));
      } else {
        setDefenderSkill(fightVal);
      }
      setDefenderBonus(aidedDef);
      setDefenderPenalty(
        Math.min(3, (defenderLimits?.nextReactionPenaltyDice ?? 0) + squeezeDefPen)
      );
    } else if (defenseMode === 'maneuver_def') {
      setDefenderSkill(
        isIntimidateKind(kind)
          ? getProfileStat(defenderProf, 'pow', 50)
          : Math.max(fightVal, dodgeVal)
      );
      const guardianResistBonus =
        (kind === 'bull_rush' || kind === 'overrun') &&
        defenderProf?.feats.includes('guardian_body')
          ? 1
          : 0;
      setDefenderBonus(isIntimidateKind(kind) ? 0 : Math.min(3, aidedDef + guardianResistBonus));
      setDefenderPenalty(0);
    } else {
      setDefenderBonus(0);
      setDefenderPenalty(0);
    }
    const firstDefW = defenderMeleeWeapons[0];
    setDefenderDamageExpr(firstDefW?.damage || '1d3+db');
    if (remoteDefenderOverrideRef.current) {
      const ov = remoteDefenderOverrideRef.current;
      remoteDefenderOverrideRef.current = null;
      if (typeof ov.defenderDamageExpr === 'string' && ov.defenderDamageExpr) {
        setDefenderDamageExpr(ov.defenderDamageExpr);
      }
      if (typeof ov.defenderSkill === 'number' && Number.isFinite(ov.defenderSkill)) {
        setDefenderSkill(ov.defenderSkill);
      }
      if (typeof ov.defenderBonus === 'number' && Number.isFinite(ov.defenderBonus)) {
        setDefenderBonus(ov.defenderBonus);
      }
      if (typeof ov.defenderPenalty === 'number' && Number.isFinite(ov.defenderPenalty)) {
        setDefenderPenalty(ov.defenderPenalty);
      }
    }
  }, [
    defenderTokId,
    defenderAidedDef,
    defenderDefensiveStance,
    defenderProf,
    kind,
    defenseMode,
    defenderLimits?.nextReactionPenaltyDice,
    defenderMeleeWeapons,
    redCircleDodgePenaltyActive,
    defenderCarryingAlly,
    defenderSqueezePen,
    useGunParry,
    activeGunParryWeapon,
  ]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const selectDefenseMode = (next: DefenseMode, gunParryMode = false) => {
    if (!modalAuth.canEditDefender) return;
    setDefenseMode(next);
    setUseGunParry(next === 'fight_back' && gunParryMode);
    if (next === 'dodge' || next === 'fight_back') {
      setConsumeDefenderReaction(true);
    } else {
      setConsumeDefenderReaction(false);
    }
  };

  const triggerMoveResume = async (action: 'resume' | 'cancel', forceAllDone = false) => {
    if (isReadOnly) {
      closeModal();
      return;
    }
    if (!initialPauseId || !defenderId || moveResumed) {
      closeModal();
      return;
    }
    if (
      !forceAllDone &&
      !allAoODone &&
      !moverBlockedByAoO &&
      !modalAuth.canPassAllAoOAndResume
    ) {
      return;
    }
    setMoveResumed(true);
    try {
      const myId = await OBR.player.getId();
      await emitCrossIframeEvent({
        type: 'RESUME_TACTICAL_MOVE',
        pauseId: initialPauseId,
        moverTokenId: defenderId,
        action,
        senderId: myId,
      });
    } catch {
      // ignore
    }
    closeModal();
  };

  const handlePassCurrentAoO = async () => {
    if (isReadOnly || !modalAuth.canPassCurrentAoO) return;
    if (!attackerTok) return;
    const nextMap: Record<string, 'resolved' | 'passed'> = {
      ...unitStatusMap,
      [attackerTok.id]: 'passed',
    };
    setUnitStatusMap(nextMap);

    if (initialEventId) {
      try {
        const myId = await OBR.player.getId();
        await emitCrossIframeEvent({
          type: 'AOO_UNIT_DONE',
          eventId: initialEventId,
          attackerId: attackerTok.id,
          outcome: 'passed',
          senderId: myId,
        });
      } catch {
        // ignore
      }
    }

    const nextPending = threateningAttackers.find((t) => !nextMap[t.id]);
    if (nextPending) {
      setAttackerId(nextPending.id);
      setResultLines([]);
      setWinnerBanner('');
    } else if (initialPauseId && !moverBlockedByAoO) {
      await triggerMoveResume('resume', true);
    } else if (!initialPauseId) {
      closeModal();
    }
  };

  const handleRollAndResolve = async () => {
    if (isReadOnly || !modalAuth.canExecuteRoll || busy) return;
    if (!attackerTok || !defenderTok || !attackerLimits || !defenderLimits) return;
    if (attackerIncapacitatedForAoO) return;
    if (!isAoOMode && remoteResolved) return;
    const lockKey = isAoOMode
      ? initialEventId
        ? `${initialEventId}:${attackerTok.id}`
        : undefined
      : initialEventId;
    if (!tryClaimEventResolutionLock(lockKey)) {
      return;
    }
    setBusy(true);
    try {
      const opposedWeaponSfxSlots: string[] = [];
      const aRoll = rollCoCCheck({
        target: attackerSkill,
        bonusDice: attackerBonus,
        penaltyDice: attackerPenalty,
      });
      const activeAtkWeapon = attackerMeleeWeapons.find((w) => w.id === selectedAtkWeaponId);
      const braceGunProfile =
        kind === 'brace_charge'
          ? activeAtkWeapon && isFirearm(activeAtkWeapon)
            ? activeAtkWeapon
            : attackerProf?.weapons.find(
                (w) =>
                  isFirearm(w) &&
                  ((initialWeaponId && w.id === initialWeaponId) ||
                    (initialWeaponName && w.name === initialWeaponName))
              )
          : undefined;
      const atkBraceGunJammed = Boolean(
        braceGunProfile?.malfunction && aRoll.total >= braceGunProfile.malfunction
      );
      let braceGunAmmoNote = '';
      if (kind === 'brace_charge') {
        const braceGunName =
          braceGunProfile?.name ||
          new URLSearchParams(window.location.search).get('weaponName') ||
          '';
        if (
          braceGunProfile ||
          /霰弹|独头弹|猎枪|步枪|狙击|冲锋枪|手枪|左轮|格洛克|柯尔特/i.test(braceGunName)
        ) {
          if (atkBraceGunJammed) {
            opposedWeaponSfxSlots.push('gun_empty');
          } else {
            opposedWeaponSfxSlots.push(
              resolveGunSfxSlot(
                braceGunProfile?.category,
                braceGunProfile?.skill,
                braceGunProfile?.name || braceGunName
              )
            );
          }
        }
      }

      const isOpposed = defenseMode !== 'none';
      const dRoll = isOpposed
        ? rollCoCCheck({
            target: defenderSkill,
            bonusDice: defenderBonus,
            penaltyDice: defenderPenalty,
          })
        : null;

      const defGunParryJammed = Boolean(
        isOpposed &&
          defenseMode === 'fight_back' &&
          useGunParry &&
          activeGunParryWeapon &&
          dRoll &&
          activeGunParryWeapon.malfunction &&
          dRoll.total >= activeGunParryWeapon.malfunction
      );

      let winner: 'attacker' | 'defender' | 'none' | 'tie' = 'none';
      let verdictReason = '';

      if (atkBraceGunJammed && braceGunProfile) {
        if (
          isOpposed &&
          dRoll &&
          defenseMode === 'fight_back' &&
          !defGunParryJammed &&
          isSuccessLevel(dRoll.level)
        ) {
          winner = 'defender';
          verdictReason = `攻方【${braceGunProfile.name}】出目 ${aRoll.total} ≥ 故障值 ${braceGunProfile.malfunction} 卡壳！守方反击胜出`;
        } else {
          winner = 'none';
          verdictReason = `攻方【${braceGunProfile.name}】出目 ${aRoll.total} ≥ 故障值 ${braceGunProfile.malfunction} 武器卡壳落空`;
        }
      } else if (defGunParryJammed && activeGunParryWeapon && dRoll) {
        if (isSuccessLevel(aRoll.level)) {
          winner = 'attacker';
          verdictReason = `守方【枪反】(${activeGunParryWeapon.name}) 出目 ${dRoll.total} ≥ 故障值 ${activeGunParryWeapon.malfunction} 卡壳失败，攻方【${successLevelLabel(aRoll.level)}】命中！`;
        } else {
          winner = 'none';
          verdictReason = `守方【枪反】卡壳且攻方【${successLevelLabel(aRoll.level)}】未命中`;
        }
      } else if (!isOpposed || !dRoll) {
        if (isSuccessLevel(aRoll.level)) {
          winner = 'attacker';
          verdictReason = `未作反应：攻方【${successLevelLabel(aRoll.level)}】命中`;
        } else {
          winner = 'none';
          verdictReason = `未作反应：攻方【${successLevelLabel(aRoll.level)}】落空`;
        }
      } else {
        const tieMode: OpposedTieMode =
          defenseMode === 'dodge'
            ? 'dodge'
            : defenseMode === 'fight_back'
            ? 'fight_back'
            : 'maneuver';
        const res = resolveOpposedCheck(aRoll, dRoll, tieMode);
        winner = res.winner;
        verdictReason = res.reason;
      }

      const displayAtkWeaponName =
        activeAtkWeapon?.name ||
        (initialWeaponName && (!initialAttackerId || attackerTok.id === initialAttackerId)
          ? initialWeaponName
          : '');
      const weaponTag = displayAtkWeaponName ? `【${displayAtkWeaponName}】` : '';
      const actionLabel = `${KIND_LABELS[kind]}${weaponTag}`;

      const lines: string[] = [];
      lines.push(`攻方【${attackerName}】：${formatRollSummary(aRoll)}`);
      if (dRoll) {
        const defTag =
          defenseMode === 'dodge'
            ? '闪避'
            : defenseMode === 'fight_back'
            ? '反击'
            : isIntimidateKind(kind) ? '意志抵抗(POW)' : '战技抵抗';
        lines.push(`守方【${defenderName}】(${defTag})：${formatRollSummary(dRoll)}`);
      } else {
        lines.push(`守方【${defenderName}】：未作反应`);
      }
      lines.push(`判定：${verdictReason}`);

      let nextAttacker: TokenCombatMetadata = {
        ...attackerTok.state,
        statuses: [...attackerTok.state.statuses],
        weaponStates: { ...attackerTok.state.weaponStates },
        tempWeapons: [...(attackerTok.state.tempWeapons ?? [])],
        turn: { ...attackerTok.state.turn },
      };
      let nextDefender: TokenCombatMetadata = {
        ...defenderTok.state,
        statuses: [...defenderTok.state.statuses],
        turn: { ...defenderTok.state.turn },
      };

      let attackerDirty = false;
      let defenderDirty = false;
      let blockedNow = false;
      let logKind: 'roll' | 'damage' | 'status' | 'turn' = 'roll';
      let braceGunAmmoSpent = 0;
      let defenderGunParryAmmoSpent = 0;
      let defenderGunParryStunned = false;

      if (kind === 'brace_charge' && braceGunProfile) {
        const prevBraceWs = nextAttacker.weaponStates[braceGunProfile.id] ?? {};
        const maxBraceAmmo = braceGunProfile.maxAmmo;
        const curBraceAmmo = prevBraceWs.ammo ?? maxBraceAmmo;
        const nextBraceAmmo =
          typeof maxBraceAmmo === 'number' && typeof curBraceAmmo === 'number'
            ? Math.max(0, curBraceAmmo - 1)
            : curBraceAmmo;
        if (typeof curBraceAmmo === 'number' && typeof nextBraceAmmo === 'number' && curBraceAmmo > nextBraceAmmo) {
          braceGunAmmoSpent = curBraceAmmo - nextBraceAmmo;
          braceGunAmmoNote = `弹药 ${curBraceAmmo}→${nextBraceAmmo}/${maxBraceAmmo}`;
          lines.push(`迎击火器【${braceGunProfile.name}】${braceGunAmmoNote}${atkBraceGunJammed ? '（武器卡壳！）' : ''}`);
        } else if (atkBraceGunJammed) {
          lines.push(`迎击火器【${braceGunProfile.name}】卡壳！`);
        }
        nextAttacker.weaponStates[braceGunProfile.id] = {
          ...prevBraceWs,
          ...(typeof nextBraceAmmo === 'number' ? { ammo: nextBraceAmmo } : {}),
          ...(atkBraceGunJammed ? { jammed: true } : {}),
        };
        attackerDirty = true;
      }

      // 1. 消耗攻方行动槽
      if (consumeAttackerSlot) {
        if (isAoOKind(kind)) {
          nextAttacker.turn = applyReactionResult(
            nextAttacker.turn,
            attackerLimits.extraReactionsMax,
            true
          );
          nextAttacker.turn.turnRecords = [
            ...(nextAttacker.turn.turnRecords ?? []),
            `${actionLabel}→${defenderName}(${winner === 'attacker' ? '胜' : '未果'})`,
          ];
          lines.push(`已消耗【${attackerName}】1 次反应动作`);
          attackerDirty = true;
        } else {
          const actId =
            initialActionId ||
            (kind === 'throw_attack'
              ? 'throw_or_shatter'
              : kind === 'charge_attack'
              ? 'charge'
              : kind === 'coup_de_grace'
              ? 'coup_de_grace'
              : kind === 'melee_attack'
              ? 'melee_attack'
              : 'combat_maneuver');
          const slotType =
            actId === 'charge' || actId === 'coup_de_grace' ? 'full_round' : 'standard';
          const syntheticAct = {
            id: actId,
            slot: slotType,
            enabled: true,
            provokesAoO: actId === 'throw_or_shatter' || actId === 'coup_de_grace',
            canUseHalfMoveBonus: false,
            triggersDyingRuptureWarning: false,
          } as unknown as ComputedActionMeta;
          nextAttacker.turn = consumeActionInTurn(nextAttacker.turn, syntheticAct);
          nextAttacker.turn.turnRecords = [
            ...(nextAttacker.turn.turnRecords ?? []),
            `${actionLabel}→${defenderName}(${winner === 'attacker' ? '胜' : '未果'})`,
          ];
          lines.push(
            `已消耗【${attackerName}】1 次${slotType === 'full_round' ? '整轮' : '标准'}动作`
          );
          attackerDirty = true;
        }
      }

      // 1.5 投掷脱手 / 临时武器耐久 / 濒死强做崩裂
      const isInitialAttacker = !initialAttackerId || attackerTok.id === initialAttackerId;
      if (isInitialAttacker && initialMarkThrown && initialWeaponId) {
        const dropInfo = detachWeaponForDrop({
          tokenId: attackerTok.id,
          tokenName: attackerName,
          state: nextAttacker,
          profile: attackerProf,
          itemId: initialWeaponId,
        });
        if (dropInfo) {
          nextAttacker = dropInfo.nextState;
          if (nextAttacker.weaponStates[initialWeaponId]) {
            nextAttacker.weaponStates[initialWeaponId] = {
              ...nextAttacker.weaponStates[initialWeaponId],
              thrown: true,
              dropped: true,
            };
          }
          await spawnDroppedWeaponToken({
            position: defenderTok.position,
            gridDpi,
            metadata: dropInfo.metadata,
          });
          lines.push(`【${dropInfo.weaponName}】已掷出落地并生成地图掉落物（走近至1格内可拾取）`);
        } else {
          nextAttacker.equippedHands = unequipItemFromHands(nextAttacker.equippedHands, initialWeaponId);
          const prevWs = nextAttacker.weaponStates[initialWeaponId] ?? {};
          nextAttacker.weaponStates[initialWeaponId] = {
            ...prevWs,
            thrown: true,
          };
          lines.push(`【${initialWeaponName || '武器'}】已掷出脱手（走近后可用「拾取物品」捡回）`);
        }
        attackerDirty = true;
      }

      if (isInitialAttacker && initialTempWeaponId && initialTempMode) {
        const list = [...(nextAttacker.tempWeapons ?? [])];
        const idx = list.findIndex((tw) => tw.id === initialTempWeaponId);
        if (idx >= 0) {
          const tw = list[idx];
          if (initialTempMode === 'shatter') {
            list.splice(idx, 1);
            nextAttacker.tempWeapons = list;
            lines.push(`碎裂投掷：【${tw.name}】耗尽剩余耐久彻底报废`);
            attackerDirty = true;
          } else if (initialTempMode === 'full_power') {
            const nextDur = tw.durability - 1;
            if (nextDur <= 0) {
              list.splice(idx, 1);
              lines.push(`全力挥击：【${tw.name}】耐久归零已彻底损毁`);
            } else {
              list[idx] = { ...tw, durability: nextDur, broken: true };
              lines.push(`全力挥击：【${tw.name}】-1 耐久并进入破损态（余 ${nextDur}/${tw.maxDurability}）`);
            }
            nextAttacker.tempWeapons = list;
            attackerDirty = true;
          }
        }
      }

      const dyingPrompts: Array<{
        tokenId: string;
        difficulty: 'regular' | 'hard' | 'extreme';
        reason: string;
      }> = [];
      let workingRoster = roster;
      let effectiveAttackerProf = attackerProf;
      let effectiveDefenderProf = defenderProf;

      if (isInitialAttacker && initialDyingRupture) {
        const rup = applyDyingRuptureInTransaction(nextAttacker, effectiveAttackerProf);
        nextAttacker = rup.nextToken;
        attackerDirty = true;
        lines.push(...rup.notes);
        if (rup.damoclesShouldActivate) {
          const damRes = await activateDamoclesInRoster(
            workingRoster,
            effectiveAttackerProf,
            true
          );
          if (damRes.updatedRoster) workingRoster = damRes.updatedRoster;
          if (damRes.updatedProfile) effectiveAttackerProf = damRes.updatedProfile;
        }
        if (rup.dyingDifficulty) {
          dyingPrompts.push({
            tokenId: attackerTok.id,
            difficulty: rup.dyingDifficulty,
            reason: '濒死强做标准动作崩裂',
          });
        }
      }

      // 2. 消耗守方反应槽
      if (consumeDefenderReaction && (defenseMode === 'dodge' || defenseMode === 'fight_back')) {
        const defSucceeded = winner === 'defender';
        nextDefender.turn = applyReactionResult(
          nextDefender.turn,
          defenderLimits.extraReactionsMax,
          defSucceeded
        );
        const lockedNow = nextDefender.turn.flatFooted.reactionExhausted;
        nextDefender.turn.turnRecords = [
          ...(nextDefender.turn.turnRecords ?? []),
          `反应[${defenseMode === 'dodge' ? '闪避' : '反击'}]${defSucceeded ? '成功' : '失败'}`,
        ];
        lines.push(
          `已消耗【${defenderName}】1 次反应动作${
            lockedNow ? '（失败或耗尽，立即陷入【措手不及】）' : ''
          }`
        );
        defenderDirty = true;
      }

      // 3. 结算伤害或状态（含隐形/虚化 50% 失手率与措手不及/无助自动破虚化）
      if (sneakEval.forceDefenderFlatFooted) {
        lines.push(
          `【偷袭】(${sneakEval.reasons.join('、') || '隐匿偷袭'})：目标本击陷入措手不及，无法闪避与反击`
        );
      }
      if (
        winner === 'attacker' &&
        kind !== 'coup_de_grace' &&
        !isIntimidateKind(kind) &&
        kind !== 'escape_grapple'
      ) {
        const concealEval = getEffectiveTargetConcealment(
          unifiedTactical?.lighting.concealment ?? 'none',
          defenderTok.state,
          unifiedTactical?.lighting.rawLight
        );
        if (concealEval.invisibleBypassedReason) {
          lines.push(`[破虚化] ${concealEval.invisibleBypassedReason}`);
        } else if (concealEval.concealment !== 'none') {
          const missPct = concealEval.concealment === 'total_50' ? 50 : 20;
          const hasBlindFight = Boolean(attackerProf?.feats.includes('blind_fight'));
          const cCheck = rollConcealmentMiss(concealEval.concealment, hasBlindFight);
          const bfNote = cCheck.rerolledByBlindFight ? '（含盲战重投）' : '';
          if (cCheck.missed) {
            winner = 'none';
            verdictReason = concealEval.invisibleActive
              ? `虚化失手 (d100=${cCheck.roll}${bfNote} ≤ ${missPct}%)`
              : `隐蔽失手 (d100=${cCheck.roll}${bfNote} ≤ ${missPct}%)`;
            lines.push(
              `【${concealEval.invisibleActive ? '虚化跳帧失手' : '隐蔽失手'}】d100=${cCheck.roll}${bfNote} ≤ ${missPct}%：攻击穿透残影落空！`
            );
          } else {
            lines.push(
              `【穿透${concealEval.invisibleActive ? '虚化' : '隐蔽'}】d100=${cCheck.roll}${bfNote} > ${missPct}%：成功锁定实体！`
            );
          }
        }
      }
      if (winner === 'attacker') {
        if (isDamageAttackKind(kind)) {
          const atkDb = getProfileDb(attackerProf);
          const dmgRoll = rollDiceFormula(attackerDamageExpr || '1d3+db', atkDb);
          const sneakRoll = sneakEval.extraDamageFormula
            ? rollDiceFormula(sneakEval.extraDamageFormula)
            : null;
          const overloadExtraDmg = nextAttacker.nextAttackBuff?.extraDamage ?? 0;
          const combinedRawDmg = dmgRoll.total + (sneakRoll?.total ?? 0) + overloadExtraDmg;
          const isExtremeImpale = aRoll.level === 'extreme' || aRoll.level === 'critical';
          const dmgRes = applyDamageToToken(nextDefender, effectiveDefenderProf, combinedRawDmg, {
            fromEnemyAttack: attackerTok.state.faction === 'enemy',
            sourceLabel: `${attackerName}·${actionLabel}`,
          });
          nextDefender = dmgRes.nextToken;
          defenderDirty = true;
          logKind = 'damage';
          if (dmgRes.damoclesShouldActivate) {
            const damRes = await activateDamoclesInRoster(
              workingRoster,
              effectiveDefenderProf,
              true
            );
            if (damRes.updatedRoster) workingRoster = damRes.updatedRoster;
            if (damRes.updatedProfile) effectiveDefenderProf = damRes.updatedProfile;
          }
          if (nextDefender.hp <= 0) blockedNow = true;
          if (
            isExtremeImpale &&
            dmgRes.actualHpLoss > 0 &&
            attackerProf?.feats.includes('barbed_strike')
          ) {
            nextDefender = {
              ...nextDefender,
              statuses: addOrRefreshStatus(nextDefender.statuses, { id: 'arterial_bleeding' }),
            };
            lines.push(`【倒刺重创】极难/大成功撕裂伤口，【${defenderName}】陷入【动脉出血】！`);
          }
          const atkWeaponMatch =
            attackerMeleeWeapons.find((w) => w.id === selectedAtkWeaponId) ??
            attackerMeleeWeapons.find((w) => w.damage === attackerDamageExpr);
          const atkWeaponSpec = atkWeaponMatch
            ? inferMonsterAbilitySpec(atkWeaponMatch, effectiveAttackerProf)
            : null;
          if (atkWeaponSpec?.kind === 'attack_with_effect') {
            if (atkWeaponSpec.sfxSlot) {
              opposedWeaponSfxSlots.push(atkWeaponSpec.sfxSlot);
            }
            const hitStatuses = atkWeaponSpec.onHitStatuses?.length
              ? atkWeaponSpec.onHitStatuses
              : atkWeaponSpec.onHitStatus
              ? [atkWeaponSpec.onHitStatus]
              : [];
            if (hitStatuses.length > 0) {
              const durRoll = atkWeaponSpec.onHitStatusRoundsFormula
                ? rollDiceFormula(atkWeaponSpec.onHitStatusRoundsFormula)
                : null;
              const roundsNum = durRoll ? Math.max(1, durRoll.total) : undefined;
              let stList = nextDefender.statuses;
              for (const sid of hitStatuses) {
                stList = addOrRefreshStatus(
                  stList,
                  roundsNum ? { id: sid, remainingRounds: roundsNum } : { id: sid }
                );
              }
              nextDefender = {
                ...nextDefender,
                statuses: stList,
                ...(atkWeaponSpec.onHitHoodTarget ? { hoodedByTokenId: attackerTok.id } : {}),
              };
              const stNames = hitStatuses.map((sid) => `【${STATUS_LABELS[sid] ?? sid}】`).join('与');
              const durText =
                durRoll && roundsNum
                  ? `（持续 ${roundsNum} 轮 [${atkWeaponSpec.onHitStatusRoundsFormula}=${durRoll.total}]）`
                  : '';
              lines.push(
                atkWeaponSpec.onHitHoodTarget
                  ? `【套头擒抱】命中扣住头部，附加${stNames}（可用标准动作【挣脱】解除）！`
                  : `【招式特效】命中附加${stNames}${durText}！`
              );
            }
            if (atkWeaponSpec.onHitSpawnDifficultLabel) {
              const safeDpi = Math.max(10, gridDpi || 150);
              const marbleZone = buildShape()
                .shapeType('CIRCLE')
                .position(defenderTok.position)
                .width(safeDpi * 1.15)
                .height(safeDpi * 1.15)
                .fillColor('#a855f7')
                .fillOpacity(0.18)
                .strokeColor('#c084fc')
                .strokeOpacity(0.85)
                .strokeWidth(2.5)
                .strokeDash([6, 4])
                .layer('DRAWING')
                .name(atkWeaponSpec.onHitSpawnDifficultLabel)
                .metadata({
                  [META_KEYS.ENV_TAG]: {
                    difficultTerrain: true,
                    terrainKind: 'difficult',
                    terrainLabel: atkWeaponSpec.onHitSpawnDifficultLabel,
                  } satisfies EnvTagMetadata,
                })
                .build();
              await withObrRetry(() => OBR.scene.items.addItems([marbleZone])).catch(() => {});
              nextDefender = { ...nextDefender, inDifficultTerrain: true };
              lines.push(`【地形散落】已在【${defenderName}】脚下生成 1×1「${atkWeaponSpec.onHitSpawnDifficultLabel}」`);
            }
            if (atkWeaponSpec.onHitExtremeStatus && isExtremeImpale) {
              const extDurRoll = atkWeaponSpec.onHitExtremeStatusRoundsFormula
                ? rollDiceFormula(atkWeaponSpec.onHitExtremeStatusRoundsFormula)
                : null;
              const extRounds = extDurRoll ? Math.max(1, extDurRoll.total) : undefined;
              nextDefender = {
                ...nextDefender,
                statuses: addOrRefreshStatus(
                  nextDefender.statuses,
                  extRounds
                    ? { id: atkWeaponSpec.onHitExtremeStatus, remainingRounds: extRounds }
                    : { id: atkWeaponSpec.onHitExtremeStatus }
                ),
              };
              const extDurText =
                extDurRoll && extRounds
                  ? `（持续 ${extRounds} 轮 [${atkWeaponSpec.onHitExtremeStatusRoundsFormula}=${extDurRoll.total}]）`
                  : '';
              lines.push(
                `【极难撕裂】自动附加【${STATUS_LABELS[atkWeaponSpec.onHitExtremeStatus] ?? atkWeaponSpec.onHitExtremeStatus}】${extDurText}！`
              );
            }
            if (atkWeaponSpec.onHitKnockbackGrids && atkWeaponSpec.onHitKnockbackGrids > 0) {
              const safeDpi = Math.max(10, gridDpi);
              const dx = defenderTok.position.x - attackerTok.position.x;
              const dy = defenderTok.position.y - attackerTok.position.y;
              const stepX = Math.abs(dx) < safeDpi * 0.25 ? 0 : dx > 0 ? 1 : -1;
              const stepY = Math.abs(dy) < safeDpi * 0.25 ? 0 : dy > 0 ? 1 : -1;
              if (stepX !== 0 || stepY !== 0) {
                const solidWalls = sceneEnv.walls.filter(
                  (w) => w.kind === 'solid' || w.kind === 'door_closed'
                );
                const structuralWalls = solidWalls.filter((w) => w.source === 'mzb_tag');
                const fallZones: Array<{ item: Item; tag: EnvTagMetadata }> = [];
                try {
                  const allItems = await OBR.scene.items.getItems();
                  for (const it of allItems) {
                    const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
                    if (tag?.terrainKind === 'fall_zone') fallZones.push({ item: it, tag });
                  }
                } catch {
                  // ignore
                }
                let curPos = { ...defenderTok.position };
                let actualGrids = 0;
                const stepPath: Array<{ x: number; y: number }> = [];
                for (let step = 1; step <= atkWeaponSpec.onHitKnockbackGrids; step += 1) {
                  const nextPos = { x: curPos.x + stepX * safeDpi, y: curPos.y + stepY * safeDpi };
                  if (structuralWalls.some((w) => segmentIntersectsWall(curPos, nextPos, w))) break;
                  curPos = nextPos;
                  stepPath.push(curPos);
                  actualGrids += 1;
                }
                const firstHit = findFirstFallZoneOnStepPath(
                  defenderTok.position,
                  stepPath,
                  fallZones,
                  safeDpi
                );
                if (firstHit) {
                  curPos = firstHit.pos;
                  actualGrids = firstHit.stepIndex + 1;
                }
                if (actualGrids > 0) {
                  markProgrammaticTokenMove(defenderTok.id);
                  await withObrRetry(() =>
                    OBR.scene.items.updateItems([defenderTok.id], (drafts) => {
                      for (const d of drafts) d.position = curPos;
                    })
                  );
                  lines.push(`【冲撞击退】已将【${defenderName}】自动击退 ${actualGrids} 格！`);
                }
                if (firstHit) {
                  const fz = firstHit.tag.fallZone;
                  lines.push(
                    `[!] 【${defenderName}】已被撞入【${firstHit.tag.terrainLabel || firstHit.item.name || '高空坠落区'}】，即将弹出坠落结算窗！`
                  );
                  const fallParams: Record<string, string> = {
                    tokenId: defenderTok.id,
                    heightFeet: String(fz?.heightFeet ?? 10),
                    reason: `${attackerName}冲撞击退落入${firstHit.tag.terrainLabel || '高空坠落区'}`,
                  };
                  if (fz?.landingPos) {
                    fallParams.landingX = String(fz.landingPos.x);
                    fallParams.landingY = String(fz.landingPos.y);
                  }
                  if (fz?.landingLabel) fallParams.landingLabel = fz.landingLabel;
                  if (fz?.cushionedLanding) fallParams.cushioned = '1';
                  window.setTimeout(() => {
                    void openExtensionModal('fall_damage', fallParams);
                  }, 320);
                }
              }
            }
          }
          const atkWeaponTag = atkWeaponMatch
            ? `【${atkWeaponMatch.name}】`
            : /^1d3(?:\+db)?$/i.test((attackerDamageExpr || '1d3+db').trim())
            ? '【徒手】'
            : '';
          const overloadDmgSuffix =
            overloadExtraDmg > 0
              ? ` + 【${nextAttacker.nextAttackBuff?.label ?? '功率过载'}】+${overloadExtraDmg}`
              : '';
          const sneakDmgSuffix = sneakRoll
            ? ` + 偷袭精准伤 ${sneakRoll.expression}(${sneakRoll.breakdown})=${sneakRoll.total}`
            : '';
          const totalTail =
            overloadExtraDmg > 0 || sneakRoll ? ` => 共 ${combinedRawDmg}` : '';
          lines.push(
            `${atkWeaponTag}伤害掷骰 ${dmgRoll.expression} (${dmgRoll.breakdown}) = ${dmgRoll.total}${overloadDmgSuffix}${sneakDmgSuffix}${totalTail}${
              isExtremeImpale ? ' [极难/大成功，若武器贯穿可按规则补满伤]' : ''
            }`
          );
          lines.push(
            `【${defenderName}】受损：${
              dmgRes.notes.join('，') ||
              ((defenderTok.state.faction === 'enemy' || defenderProf?.kind === 'npc') &&
        !isEnemyHpRevealed(defenderTok.state.charId, bestiary)
          ? `-${dmgRes.actualHpLoss} HP (伤势：${getWoundFogTier(nextDefender.hp, nextDefender.maxHp).label})`
          : ((defenderTok.state.faction === 'enemy' || defenderProf?.kind === 'npc') &&
        !isEnemyHpRevealed(defenderTok.state.charId, bestiary)
          ? `-${dmgRes.actualHpLoss} HP (伤势：${getWoundFogTier(nextDefender.hp, nextDefender.maxHp).label})`
          : `-${dmgRes.actualHpLoss} HP (剩余 ${nextDefender.hp}/${nextDefender.maxHp})`))
            }`
          );
          if (dmgRes.dyingDifficulty) {
            dyingPrompts.push({
              tokenId: defenderTok.id,
              difficulty: dmgRes.dyingDifficulty,
              reason: `${attackerName}·${actionLabel}`,
            });
          }
          if (kind === 'brace_charge') {
            nextDefender.turn = {
              ...nextDefender.turn,
              standardUsed: true,
              moveUsed: true,
              fullRoundUsed: true,
              turnRecords: [
                ...(nextDefender.turn.turnRecords ?? []),
                `冲锋被【${attackerName}】迎击强行刹车`,
              ],
            };
            lines.push(
              `[强制刹车] 迎击命中！【${defenderName}】的冲锋被强行拦截打断，本次冲锋攻击已取消！`
            );
          }
        } else if (kind === 'overrun') {
          blockedNow = true;
          logKind = 'status';
          if (aRoll.level === 'critical' || aRoll.level === 'extreme') {
            nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, { id: 'prone' });
            defenderDirty = true;
            lines.push(`闯越极难/大成功：可直接穿过【${defenderName}】占据格，并顺带将其撞入【俯卧】状态`);
          } else {
            lines.push(`闯越成功：可直接穿过【${defenderName}】占据方格`);
          }
        } else if (kind === 'aoo_trip' || kind === 'trip') {
          nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, { id: 'prone' });
          defenderDirty = true;
          blockedNow = true;
          logKind = 'status';
          lines.push(`【${defenderName}】已自动施加【俯卧】状态`);
        } else if (kind === 'aoo_grapple' || kind === 'grapple') {
          if (
            kind === 'grapple' &&
            attackerTok.state.faction === 'pc' &&
            defenderTok.state.faction === 'enemy' &&
            isSeizableLivingWeapon(defenderProf, defenderName)
          ) {
            const seizedTempId = `seized_${defenderTok.id}_${Date.now().toString(36)}`;
            const sawDmg = defenderProf?.weapons[0]?.damage || '1d8+db';
            const seizedTemp = {
              id: seizedTempId,
              name: `夺来的${defenderName}`,
              category: 'light_blade' as const,
              damage: sawDmg,
              durability: 3,
              maxDurability: 3,
              broken: false,
            };
            nextAttacker = {
              ...nextAttacker,
              tempWeapons: [...(nextAttacker.tempWeapons ?? []), seizedTemp],
              equippedHands: autoEquipPickedItem(
                nextAttacker.equippedHands,
                seizedTempId,
                false
              ),
              seizedLivingProp: {
                propTokenId: defenderTok.id,
                propName: defenderName,
                propStr: defenderProf?.stats.str ?? 50,
                tempWeaponId: seizedTempId,
                roundsHeld: 0,
                maxRounds: 3,
              },
            };
            attackerDirty = true;
            nextDefender = {
              ...nextDefender,
              seizedByTokenId: attackerTok.id,
              hiddenFromPlayers: true,
              statuses: addOrRefreshStatus(nextDefender.statuses, { id: 'grappled' }),
            };
            defenderDirty = true;
            blockedNow = true;
            logKind = 'status';
            opposedWeaponSfxSlots.push('act1_saw_hammer');
            try {
              await withObrRetry(() =>
                OBR.scene.items.updateItems([defenderTok.id], (drafts) => {
                  for (const d of drafts) d.visible = false;
                })
              );
            } catch {
              // ignore visibility update error
            }
            lines.push(
              `【夺械成功】${attackerName} 夺下并握持【${defenderName}】（伤害 ${sawDmg}），已加入临时武器栏（每回合初自动过力量对抗，满 3 轮或落败脱手）`
            );
          } else {
            nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, { id: 'grappled' });
            defenderDirty = true;
            blockedNow = true;
            logKind = 'status';
            if (shouldGrappleMakeAttackerFlatFooted(effectiveAttackerProf)) {
              nextAttacker.turn = {
                ...nextAttacker.turn,
                flatFooted: { ...nextAttacker.turn.flatFooted, reactionExhausted: true },
              };
              attackerDirty = true;
              lines.push(`【${defenderName}】已自动施加【擒抱】状态（锁死移动）；【${attackerName}】维持擒抱陷入【措手不及】`);
            } else {
              lines.push(`【${defenderName}】已自动施加【擒抱】状态（锁死移动）；【关节擒拿】免除自身陷入措手不及`);
            }
          }
        } else if (kind === 'pin') {
          nextDefender.statuses = addOrRefreshStatus(
            addOrRefreshStatus(nextDefender.statuses, { id: 'pinned' }),
            { id: 'helpless' }
          );
          defenderDirty = true;
          blockedNow = true;
          logKind = 'status';
          if (shouldGrappleMakeAttackerFlatFooted(effectiveAttackerProf)) {
            nextAttacker.turn = {
              ...nextAttacker.turn,
              flatFooted: { ...nextAttacker.turn.flatFooted, reactionExhausted: true },
            };
            attackerDirty = true;
            lines.push(`【${defenderName}】已自动施加【压制】与【无助】状态；【${attackerName}】维持压制陷入【措手不及】`);
          } else {
            lines.push(`【${defenderName}】已自动施加【压制】与【无助】状态；【关节擒拿】免除自身陷入措手不及`);
          }
        } else if (kind === 'feint') {
          nextDefender.turn = {
            ...nextDefender.turn,
            flatFooted: { ...nextDefender.turn.flatFooted, reactionExhausted: true },
          };
          defenderDirty = true;
          logKind = 'status';
          lines.push(`【${defenderName}】虚招得手，已陷入【措手不及】锁死反应区`);
        } else if (kind === 'dirty_trick') {
          const hasDirtyFighter = Boolean(attackerProf?.feats.includes('dirty_fighter'));
          const dirtyDur = hasDirtyFighter ? 2 : 1;
          nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, {
            id: dirtyTrick,
            remainingRounds: dirtyDur,
          });
          defenderDirty = true;
          logKind = 'status';
          const opt = DIRTY_TRICK_OPTIONS.find((o) => o.id === dirtyTrick);
          lines.push(
            `【${defenderName}】已自动施加阴招状态【${opt?.label ?? dirtyTrick}】(持续 ${dirtyDur} 轮${
              hasDirtyFighter ? '·阴招老手延长' : ''
            })`
          );
        } else if (kind === 'escape_grapple') {
          const isHoodedEscape = Boolean(
            nextAttacker.hoodedByTokenId ||
              (nextAttacker.statuses.some((s) => s.id === 'blinded') && /书包|背包/.test(defenderName))
          );
          const isEntangledByGrapple = Boolean(
            nextAttacker.statuses.some((s) => s.id === 'entangled') &&
              (/水管|藤|触手|绳|网/.test(defenderName) ||
                nextAttacker.statuses.some((s) => s.id === 'entangled' && !s.remainingRounds))
          );
          let clearedStatuses = removeStatus(
            removeStatus(nextAttacker.statuses, 'grappled'),
            'pinned'
          );
          if (isHoodedEscape) {
            clearedStatuses = removeStatus(clearedStatuses, 'blinded');
          }
          if (isEntangledByGrapple) {
            clearedStatuses = removeStatus(clearedStatuses, 'entangled');
          }
          nextAttacker = {
            ...nextAttacker,
            statuses: clearedStatuses,
            ...(isHoodedEscape ? { hoodedByTokenId: undefined } : {}),
          };
          attackerDirty = true;
          logKind = 'status';
          if (isHoodedEscape) {
            // 若书包正叠在受害者头顶同一格，挣脱后自动将其甩开 1 格
            const hoodTokenId = attackerTok.state.hoodedByTokenId || defenderTok.id;
            const hoodTok = sceneTokens[hoodTokenId];
            const safeDpi = Math.max(10, gridDpi || 150);
            if (
              hoodTok &&
              Math.hypot(
                hoodTok.position.x - attackerTok.position.x,
                hoodTok.position.y - attackerTok.position.y
              ) <
                safeDpi * 0.75
            ) {
              const throwPos = {
                x: attackerTok.position.x + safeDpi,
                y: attackerTok.position.y,
              };
              markProgrammaticTokenMove(hoodTok.id);
              await withObrRetry(() =>
                OBR.scene.items.updateItems([hoodTok.id], (drafts) => {
                  for (const d of drafts) {
                    d.position = throwPos;
                  }
                })
              );
            }
            lines.push(`【${attackerName}】挣脱成功！一把扯下头顶的【${defenderName}】，同步解除【擒抱】与【目盲】`);
          } else {
            lines.push(`【${attackerName}】已成功挣脱，解除【擒抱/压制】状态`);
          }
        } else if (kind === 'bull_rush') {
          logKind = 'status';
          const knockGrids = aRoll.level === 'regular' ? 1 : 2;
          const safeDpi = Math.max(10, gridDpi || 150);
          const dx = defenderTok.position.x - attackerTok.position.x;
          const dy = defenderTok.position.y - attackerTok.position.y;
          const dist = Math.hypot(dx, dy);
          const stepX = dist > 1 ? Math.round(dx / dist) : 1;
          const stepY = dist > 1 ? Math.round(dy / dist) : 0;
          const solidWalls = sceneEnv.walls.filter(
            (w) => w.kind === 'solid' || w.kind === 'door_closed'
          );
          const structuralWalls = solidWalls.filter((w) => w.source === 'mzb_tag');

          // 先拉取场景内所有单向高空坠落边缘区，以便推撞经过露台/阳台边沿的迷雾外框(smoke_parasitic)时允许翻越坠落，不被迷雾框误判撞实心墙
          const fallZones: Array<{ item: Item; tag: EnvTagMetadata }> = [];
          try {
            const allItems = await OBR.scene.items.getItems();
            for (const it of allItems) {
              const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
              if (tag?.terrainKind === 'fall_zone') {
                fallZones.push({ item: it, tag });
              }
            }
          } catch {
            // ignore
          }

          let curPos = { ...defenderTok.position };
          let actualGrids = 0;
          let hitWall = false;
          const stepPath: Array<{ x: number; y: number }> = [];
          for (let step = 1; step <= knockGrids; step += 1) {
            const nextPos = {
              x: curPos.x + stepX * safeDpi,
              y: curPos.y + stepY * safeDpi,
            };
            // 若该步被显式标注的建筑实心墙/关闭门阻挡，立即撞停
            if (structuralWalls.some((w) => segmentIntersectsWall(curPos, nextPos, w))) {
              hitWall = true;
              break;
            }
            // 若仅碰到迷雾外框(smoke_parasitic)，仅在下一步并未落入高空坠落区时才视为撞墙
            const hitsFogWall = solidWalls.some(
              (w) => w.source !== 'mzb_tag' && segmentIntersectsWall(curPos, nextPos, w)
            );
            if (hitsFogWall) {
              const landsInFall = Boolean(
                findFirstFallZoneOnStepPath(curPos, [nextPos], fallZones, safeDpi)
              );
              if (!landsInFall) {
                hitWall = true;
                break;
              }
            }
            curPos = nextPos;
            stepPath.push(curPos);
            actualGrids += 1;
          }

          // 沿推撞每步（含中点）检测是否踏入单向高空坠落边缘区，避免推 2 格跨过 1 格宽坠落缘
          let triggeredFallZone: { itemName: string; tag: EnvTagMetadata } | null = null;
          const firstHit = findFirstFallZoneOnStepPath(
            defenderTok.position,
            stepPath,
            fallZones,
            safeDpi
          );
          if (firstHit) {
            curPos = firstHit.pos;
            actualGrids = firstHit.stepIndex + 1;
            triggeredFallZone = {
              itemName: firstHit.item.name || '高空坠落区',
              tag: firstHit.tag,
            };
          }

          if (actualGrids > 0) {
            markProgrammaticTokenMove(defenderTok.id);
            await withObrRetry(() =>
              OBR.scene.items.updateItems([defenderTok.id], (drafts) => {
                for (const d of drafts) {
                  d.position = curPos;
                }
              })
            );
          }

          lines.push(
            `推撞成功：已将【${defenderName}】击退 ${actualGrids} 格（${actualGrids * 5} 尺）${
              hitWall ? '，撞击实心墙体止步' : ''
            }`
          );

          if (triggeredFallZone) {
            const fz = triggeredFallZone.tag.fallZone;
            lines.push(
              `[!] 【${defenderName}】已被推入【${
                triggeredFallZone.tag.terrainLabel || triggeredFallZone.itemName
              }】，即将进入高空坠落结算！`
            );
            const fallParams: Record<string, string> = {
              tokenId: defenderTok.id,
              heightFeet: String(fz?.heightFeet ?? 10),
              reason: `被【${attackerName}】推撞推落（${
                triggeredFallZone.tag.terrainLabel || triggeredFallZone.itemName
              }）`,
            };
            if (fz?.landingPos) {
              fallParams.landingX = String(fz.landingPos.x);
              fallParams.landingY = String(fz.landingPos.y);
            }
            if (fz?.landingLabel) fallParams.landingLabel = fz.landingLabel;
            if (fz?.cushionedLanding) fallParams.cushioned = '1';
            window.setTimeout(() => {
              void openExtensionModal('fall_damage', fallParams);
            }, 350);
          }
        } else if (kind === 'disarm') {
          logKind = 'status';
          if (
            attackerTok.state.faction === 'pc' &&
            defenderTok.state.faction === 'enemy' &&
            isSeizableLivingWeapon(defenderProf, defenderName)
          ) {
            const seizedTempId = `seized_${defenderTok.id}_${Date.now().toString(36)}`;
            const sawDmg = defenderProf?.weapons[0]?.damage || '1d8+db';
            const seizedTemp = {
              id: seizedTempId,
              name: `夺来的${defenderName}`,
              category: 'light_blade' as const,
              damage: sawDmg,
              durability: 3,
              maxDurability: 3,
              broken: false,
            };
            nextAttacker = {
              ...nextAttacker,
              tempWeapons: [...(nextAttacker.tempWeapons ?? []), seizedTemp],
              equippedHands: autoEquipPickedItem(
                nextAttacker.equippedHands,
                seizedTempId,
                false
              ),
              seizedLivingProp: {
                propTokenId: defenderTok.id,
                propName: defenderName,
                propStr: defenderProf?.stats.str ?? 50,
                tempWeaponId: seizedTempId,
                roundsHeld: 0,
                maxRounds: 3,
              },
            };
            attackerDirty = true;
            nextDefender = {
              ...nextDefender,
              seizedByTokenId: attackerTok.id,
              hiddenFromPlayers: true,
              statuses: addOrRefreshStatus(nextDefender.statuses, { id: 'grappled' }),
            };
            defenderDirty = true;
            blockedNow = true;
            opposedWeaponSfxSlots.push('act1_saw_hammer');
            try {
              await withObrRetry(() =>
                OBR.scene.items.updateItems([defenderTok.id], (drafts) => {
                  for (const d of drafts) d.visible = false;
                })
              );
            } catch {
              // ignore visibility update error
            }
            lines.push(
              `【夺械成功】${attackerName} 缴获并握持【${defenderName}】（伤害 ${sawDmg}），已加入临时武器栏（每回合初自动过力量对抗，满 3 轮或落败脱手）`
            );
          } else {
            const heldList = getHeldWeaponsForDisarm(nextDefender, defenderProf);
          const isCrit = aRoll.level === 'critical';
          const baseKnockDeg = computeAimAngleDeg(attackerTok.position, defenderTok.position);
          const finalizeDetachedInv = async (invItemId: string) => {
            if (!defenderProf) return;
            const updatedDef = await updateCharacterInRoomRoster(defenderProf.id, (prev) => {
              const list = [...(prev.inventory ?? [])];
              const idx = list.findIndex((x) => x.id === invItemId);
              if (idx >= 0) {
                if (list[idx].qty <= 1) list.splice(idx, 1);
                else list[idx] = { ...list[idx], qty: list[idx].qty - 1 };
              }
              return { ...prev, inventory: list };
            });
            if (updatedDef) {
              const eq = computeEffectiveEquipment(updatedDef, nextDefender);
              nextDefender.armor = eq.totalArmor;
              await syncOwnerLightOverlays({
                ownerItemId: defenderTok.id,
                ownerPos: defenderTok.position,
                ownerRotation: defenderTok.rotation ?? 0,
                dpi: gridDpi,
                litItems: (updatedDef.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
              });
            }
          };

          if (heldList.length === 0) {
            lines.push(`缴械命中，但【${defenderName}】当前两手空空`);
          } else if (isCrit && heldList.length >= 2) {
            const droppedNames: string[] = [];
            for (let idx = 0; idx < heldList.length; idx += 1) {
              const targetItem = heldList[idx];
              const det = detachWeaponForDrop({
                tokenId: defenderTok.id,
                tokenName: defenderName,
                state: nextDefender,
                profile: defenderProf,
                itemId: targetItem.itemId,
              });
              if (det) {
                nextDefender = det.nextState;
                defenderDirty = true;
                droppedNames.push(det.weaponName);
                const dropRot = baseKnockDeg + (idx === 0 ? -25 : 25);
                if (det.detachedInventoryItemId) {
                  await finalizeDetachedInv(det.detachedInventoryItemId);
                }
                await spawnDroppedWeaponToken({
                  position: defenderTok.position,
                  gridDpi,
                  metadata: det.metadata,
                  offsetIndex: idx,
                  rotationDeg: dropRot,
                });
              }
            }
            lines.push(
              `【大成功·双手同缴！】一次性击落【${defenderName}】双持的【${droppedNames.join('】与【')}】，已掉落在地（亮着的手电将在地面继续投射扇形光束）`
            );
          } else {
            const picked =
              heldList.find((h) => h.itemId === disarmTargetItemId) ?? heldList[0];
            const det = detachWeaponForDrop({
              tokenId: defenderTok.id,
              tokenName: defenderName,
              state: nextDefender,
              profile: defenderProf,
              itemId: picked.itemId,
            });
            if (det) {
              nextDefender = det.nextState;
              defenderDirty = true;
              const dropPos = isCrit
                ? computeKnockbackDropPosition(
                    attackerTok.position,
                    defenderTok.position,
                    2,
                    sceneEnv.walls,
                    gridDpi
                  )
                : defenderTok.position;
              const jitter = Math.round((Math.random() - 0.5) * 40);
              if (det.detachedInventoryItemId) {
                await finalizeDetachedInv(det.detachedInventoryItemId);
              }
              await spawnDroppedWeaponToken({
                position: dropPos,
                gridDpi,
                metadata: det.metadata,
                rotationDeg: baseKnockDeg + jitter,
              });
              const isLitConeDrop = Boolean(
                det.metadata.kind === 'item' &&
                  det.metadata.inventoryItem?.lightSpec?.lit &&
                  det.metadata.inventoryItem?.lightSpec?.isCone
              );
              lines.push(
                isCrit
                  ? `【大成功·击飞！】将【${defenderName}】的【${det.weaponName}】击飞 2 格落地！${isLitConeDrop ? '（扇形光束已在地面继续投射，旋转掉落图标可调整光束方向）' : ''}`
                  : `缴械成功：【${defenderName}】的【${det.weaponName}】已掉落至脚下${isLitConeDrop ? '（地面保留扇形光束，旋转掉落图标即可转动光锥）' : ''}`
              );
            }
          }
          }
        } else if (kind === 'intimidate') {
          const isExtremeIntim = aRoll.level === 'critical' || aRoll.level === 'extreme';
          const alreadyFrightened = nextDefender.statuses.some((s) => s.id === 'frightened');
          const nextFearId =
            isExtremeIntim && alreadyFrightened
              ? 'panicked'
              : isExtremeIntim
              ? 'frightened'
              : 'shaken';
          const dur = isExtremeIntim ? 2 : 1;
          nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, {
            id: nextFearId,
            remainingRounds: dur,
          });
          defenderDirty = true;
          logKind = 'status';
          lines.push(
            nextFearId === 'panicked'
              ? `恐吓极难/大成功叠加恐惧：【${defenderName}】彻底崩溃，由【惊惧】升级为【恐慌】(持续 ${dur} 轮，禁主动进攻)`
              : nextFearId === 'frightened'
              ? `恐吓极难/大成功：【${defenderName}】彻底胆寒，陷入【惊惧】(持续 ${dur} 轮)`
              : `恐吓成功：【${defenderName}】士气受挫，陷入【战栗】(持续 ${dur} 轮，检定承受惩罚骰)`
          );
        }
      } else if (kind === 'brace_charge') {
        lines.push(
          `迎击未能拦停！请关闭本窗并点击底部动作栏横幅继续【${defenderName}】的冲锋攻击。`
        );
      } else if (winner === 'defender' && defenseMode === 'fight_back') {
        if (useGunParry && activeGunParryWeapon) {
          const gpWs = nextDefender.weaponStates?.[activeGunParryWeapon.id] ?? {};
          const gpMax = activeGunParryWeapon.maxAmmo;
          const gpCur = gpWs.ammo ?? gpMax;
          const gpNextAmmo =
            typeof gpMax === 'number' && typeof gpCur === 'number'
              ? Math.max(0, gpCur - 1)
              : gpCur;
          if (typeof gpCur === 'number' && typeof gpNextAmmo === 'number' && gpCur > gpNextAmmo) {
            defenderGunParryAmmoSpent = gpCur - gpNextAmmo;
          }
          const gpJammed = Boolean(
            dRoll &&
              activeGunParryWeapon.malfunction &&
              dRoll.total >= activeGunParryWeapon.malfunction
          );
          nextDefender.weaponStates = {
            ...(nextDefender.weaponStates ?? {}),
            [activeGunParryWeapon.id]: {
              ...gpWs,
              ...(typeof gpNextAmmo === 'number' ? { ammo: gpNextAmmo } : {}),
              jammed: gpJammed || gpWs.jammed,
            },
          };
          defenderDirty = true;
          opposedWeaponSfxSlots.push(
            gpJammed
              ? 'gun_empty'
              : resolveGunSfxSlot(
                  activeGunParryWeapon.category,
                  activeGunParryWeapon.skill,
                  activeGunParryWeapon.name
                )
          );

          if (gpJammed) {
            lines.push(
              `【枪反】使用【${activeGunParryWeapon.name}】出目 ${dRoll?.total} ≥ 故障值 ${activeGunParryWeapon.malfunction}，武器卡壳未能打断！`
            );
          } else {
            defenderGunParryStunned = true;
            nextAttacker.statuses = addOrRefreshStatus(nextAttacker.statuses, {
              id: 'dazed',
              remainingRounds: 1,
            });
            nextAttacker.turn = {
              ...nextAttacker.turn,
              turnRecords: [
                ...(nextAttacker.turn.turnRecords ?? []),
                `攻击被【${defenderName}】枪反打断并陷入晕眩`,
              ],
            };
            attackerDirty = true;
            logKind = 'status';
            lines.push(
              `【枪反】命中！【${activeGunParryWeapon.name}】无伤强行打断【${attackerName}】攻击，自动施加【晕眩】(1 轮)！${
                typeof gpMax === 'number' && typeof gpNextAmmo === 'number'
                  ? `（弹药 ${gpCur}→${gpNextAmmo}/${gpMax}）`
                  : ''
              }`
            );
          }
        } else {
          const defDb = getProfileDb(defenderProf);
          const counterRoll = rollDiceFormula(defenderDamageExpr || '1d3+db', defDb);
          const dmgRes = applyDamageToToken(nextAttacker, effectiveAttackerProf, counterRoll.total, {
            fromEnemyAttack: defenderTok.state.faction === 'enemy',
            sourceLabel: `${defenderName}·反击`,
          });
          nextAttacker = dmgRes.nextToken;
          attackerDirty = true;
          logKind = 'damage';
          if (dmgRes.damoclesShouldActivate) {
            const damRes = await activateDamoclesInRoster(
              workingRoster,
              effectiveAttackerProf,
              true
            );
            if (damRes.updatedRoster) workingRoster = damRes.updatedRoster;
            if (damRes.updatedProfile) effectiveAttackerProf = damRes.updatedProfile;
          }
          const defWeaponMatch = defenderMeleeWeapons.find((w) => w.damage === defenderDamageExpr);
          const defWeaponTag = defWeaponMatch
            ? `【${defWeaponMatch.name}】`
            : /^1d3(?:\+db)?$/i.test((defenderDamageExpr || '1d3+db').trim())
            ? '【徒手】'
            : '';
          lines.push(
            `反击命中！${defWeaponTag}伤害 ${counterRoll.expression} (${counterRoll.breakdown}) = ${counterRoll.total}`
          );
          lines.push(
            `【${attackerName}】受损：${
              dmgRes.notes.join('，') ||
              ((attackerTok.state.faction === 'enemy' || attackerProf?.kind === 'npc') &&
              !isEnemyHpRevealed(attackerTok.state.charId, bestiary)
                ? `-${dmgRes.actualHpLoss} HP (伤势：${getWoundFogTier(nextAttacker.hp, nextAttacker.maxHp).label})`
                : `-${dmgRes.actualHpLoss} HP (剩余 ${nextAttacker.hp}/${nextAttacker.maxHp})`)
            }`
          );
          if (dmgRes.dyingDifficulty) {
            dyingPrompts.push({
              tokenId: attackerTok.id,
              difficulty: dmgRes.dyingDifficulty,
              reason: `${defenderName}·反击`,
            });
          }
        }
      }
      if (
        winner !== 'defender' &&
        defenseMode === 'fight_back' &&
        useGunParry &&
        activeGunParryWeapon
      ) {
        // 枪反未胜出或卡壳时同样消耗 1 发弹药并更新卡壳状态
        const gpWs = nextDefender.weaponStates?.[activeGunParryWeapon.id] ?? {};
        const gpMax = activeGunParryWeapon.maxAmmo;
        const gpCur = gpWs.ammo ?? gpMax;
        const gpNextAmmo =
          typeof gpMax === 'number' && typeof gpCur === 'number'
            ? Math.max(0, gpCur - 1)
            : gpCur;
        if (typeof gpCur === 'number' && typeof gpNextAmmo === 'number' && gpCur > gpNextAmmo) {
          defenderGunParryAmmoSpent = gpCur - gpNextAmmo;
        }
        const gpJammed = Boolean(
          dRoll &&
            activeGunParryWeapon.malfunction &&
            dRoll.total >= activeGunParryWeapon.malfunction
        );
        nextDefender.weaponStates = {
          ...(nextDefender.weaponStates ?? {}),
          [activeGunParryWeapon.id]: {
            ...gpWs,
            ...(typeof gpNextAmmo === 'number' ? { ammo: gpNextAmmo } : {}),
            jammed: gpJammed || gpWs.jammed,
          },
        };
        defenderDirty = true;
        opposedWeaponSfxSlots.push(
          gpJammed
            ? 'gun_empty'
            : resolveGunSfxSlot(
                activeGunParryWeapon.category,
                activeGunParryWeapon.skill,
                activeGunParryWeapon.name
              )
        );
        lines.push(
          `【枪反】开火未拦截成功（${activeGunParryWeapon.name}${
            typeof gpMax === 'number' && typeof gpNextAmmo === 'number'
              ? ` 弹药 ${gpCur}→${gpNextAmmo}/${gpMax}`
              : ''
          }${gpJammed ? '，武器卡壳' : ''}）`
        );
      }
      if (
        winner === 'defender' &&
        defenseMode === 'dodge' &&
        dRoll &&
        (dRoll.level === 'extreme' || dRoll.level === 'critical') &&
        defenderProf?.feats.includes('retaliate')
      ) {
        const defDb = getProfileDb(defenderProf);
        const retRoll = rollDiceFormula(defenderDamageExpr || '1d3+db', defDb);
        const dmgRes = applyDamageToToken(nextAttacker, effectiveAttackerProf, retRoll.total, {
          fromEnemyAttack: defenderTok.state.faction === 'enemy',
          sourceLabel: `${defenderName}·Retaliate!`,
        });
        nextAttacker = dmgRes.nextToken;
        attackerDirty = true;
        logKind = 'damage';
        if (dmgRes.damoclesShouldActivate) {
          const damRes = await activateDamoclesInRoster(
            workingRoster,
            effectiveAttackerProf,
            true
          );
          if (damRes.updatedRoster) workingRoster = damRes.updatedRoster;
          if (damRes.updatedProfile) effectiveAttackerProf = damRes.updatedProfile;
        }
        const defWeaponMatch = defenderMeleeWeapons.find((w) => w.damage === defenderDamageExpr);
        const defWeaponTag = defWeaponMatch
          ? `【${defWeaponMatch.name}】`
          : /^1d3(?:\+db)?$/i.test((defenderDamageExpr || '1d3+db').trim())
          ? '【徒手】'
          : '';
        lines.push(
          `【Retaliate!】闪避${dRoll.level === 'critical' ? '大成功' : '极难成功'}触发免费反击！${defWeaponTag}伤害 ${retRoll.expression} (${retRoll.breakdown}) = ${retRoll.total}`
        );
        lines.push(
          `【${attackerName}】受损：${
            dmgRes.notes.join('，') ||
            ((attackerTok.state.faction === 'enemy' || attackerProf?.kind === 'npc') &&
            !isEnemyHpRevealed(attackerTok.state.charId, bestiary)
              ? `-${dmgRes.actualHpLoss} HP (伤势：${getWoundFogTier(nextAttacker.hp, nextAttacker.maxHp).label})`
              : `-${dmgRes.actualHpLoss} HP (剩余 ${nextAttacker.hp}/${nextAttacker.maxHp})`)
          }`
        );
        if (dmgRes.dyingDifficulty) {
          dyingPrompts.push({
            tokenId: attackerTok.id,
            difficulty: dmgRes.dyingDifficulty,
            reason: `${defenderName}·Retaliate!反击`,
          });
        }
      }

      if (!isIntimidateKind(kind) && nextAttacker.aidedAttackBonus) {
        nextAttacker.aidedAttackBonus = false;
        attackerDirty = true;
        lines.push(`已消耗【${attackerName}】的援助攻击(+1 奖励骰)`);
      }
      if (!isIntimidateKind(kind) && isOpposed && nextDefender.aidedDefenseBonus) {
        nextDefender.aidedDefenseBonus = false;
        defenderDirty = true;
        lines.push(`已消耗【${defenderName}】的援助防御(+1 奖励骰)`);
      }

      const defenderMadeOffenseReaction =
        defenseMode === 'fight_back' ||
        Boolean(
          winner === 'defender' &&
            defenseMode === 'dodge' &&
            dRoll &&
            (dRoll.level === 'extreme' || dRoll.level === 'critical') &&
            defenderProf?.feats.includes('retaliate')
        );
      if (defenderMadeOffenseReaction && nextDefender.ambushReady) {
        nextDefender = {
          ...nextDefender,
          ambushReady: undefined,
          ambushStealthMeta: undefined,
        };
        defenderDirty = true;
      }
      if (nextAttacker.ambushReady) {
        nextAttacker = {
          ...nextAttacker,
          ambushReady: undefined,
          ambushStealthMeta: undefined,
        };
        attackerDirty = true;
      }
      if (!isIntimidateKind(kind) && nextAttacker.nextAttackBuff) {
        lines.push(`已消耗【${attackerName}】的【${nextAttacker.nextAttackBuff.label}】单次攻击强化`);
        nextAttacker = { ...nextAttacker, nextAttackBuff: undefined };
        attackerDirty = true;
      }
      if (
        canToggleFightingDefensively &&
        (useFightingDefensively || nextAttacker.defensiveStance === 'fighting_defensively') &&
        nextAttacker.defensiveStance !== 'total_defense'
      ) {
        nextAttacker = { ...nextAttacker, defensiveStance: 'fighting_defensively' };
        attackerDirty = true;
        lines.push(`【${attackerName}】激活【防御式战斗】(至下回合初)：闪避对抗与范围闪避 +1 奖励骰`);
      }
      if (attackerDirty) {
        try {
          await writeTokenCombat(attackerTok.id, () => nextAttacker);
          await syncTokenHud(attackerTok.id, nextAttacker, {
            profile: effectiveAttackerProf,
            combatRound: combat.round,
          });
        } catch {
          lines.push(`提示：【${attackerName}】棋子已锁定，请 KP 手动更新其状态/血条`);
        }
      }
      if (isRedCircleLockerAttack && autoClearRedCircleOnResolve && nextDefender.redCircle.active) {
        nextDefender = clearRedCircleFromToken(nextDefender);
        defenderDirty = true;
        lines.push(`仇恨锁定攻击已结算，自动解除【${defenderName}】的仇恨锁定与措手不及`);
      }
      if (defenderDirty) {
        try {
          await writeTokenCombat(defenderTok.id, () => nextDefender);
          await syncTokenHud(defenderTok.id, nextDefender, {
            profile: effectiveDefenderProf,
            combatRound: combat.round,
          });
        } catch {
          lines.push(`提示：【${defenderName}】棋子已锁定，请 KP 手动更新其状态/血条`);
        }
      }

      if (
        defenderTok.state.faction === 'enemy' &&
        defenderTok.state.hp > 0 &&
        nextDefender.hp <= 0
      ) {
        await releaseRedCirclesLockedByDeadEnemy(defenderTok.id, combat.round, combat.active);
      }
      if (
        attackerTok.state.faction === 'enemy' &&
        attackerTok.state.hp > 0 &&
        nextAttacker.hp <= 0
      ) {
        await releaseRedCirclesLockedByDeadEnemy(attackerTok.id, combat.round, combat.active);
      }

      const roundPrefix = combat.active ? `[第${combat.round}轮] ` : '';
      const winnerShort =
        winner === 'attacker'
          ? `${attackerName} 胜出`
          : winner === 'defender'
          ? `${defenderName} 防守/反击胜出`
          : winner === 'tie'
          ? '同级同技能平手'
          : '双方均未命中';

      const effectiveRollForSfx =
        winner === 'defender' && dRoll ? dRoll : aRoll;

      await broadcastLog(
        logKind,
        `${roundPrefix}${actionLabel}：${attackerName} VS ${defenderName} => ${winnerShort}`,
        lines.join(' | '),
        effectiveRollForSfx,
        false,
        opposedWeaponSfxSlots.length > 0 ? opposedWeaponSfxSlots : undefined
      );

      // 战报统计埋点（仅记录我方 PC 与宠物）
      const defHpDrop = Math.max(0, defenderTok.state.hp - nextDefender.hp);
      const atkHpDrop = Math.max(0, attackerTok.state.hp - nextAttacker.hp);
      if (attackerTok.state.faction === 'pc') {
        const isDebuffAct = isManeuverKind(kind) || isIntimidateKind(kind);
        void recordCombatStat({
          tokenId: attackerTok.id,
          charId: attackerTok.state.charId,
          name: attackerName,
          faction: 'pc',
          delta: {
            attacks: 1,
            hits: winner === 'attacker' ? 1 : 0,
            ammoSpent: braceGunAmmoSpent,
            damageDealt: defHpDrop,
            singleHitDamage: defHpDrop,
            singleHitWeapon: displayAtkWeaponName || KIND_LABELS[kind],
            kills: defenderTok.state.hp > 0 && nextDefender.hp <= 0 ? 1 : 0,
            debuffsApplied: isDebuffAct && winner === 'attacker' ? 1 : 0,
            damageTaken: atkHpDrop,
            crits: aRoll.level === 'critical' ? 1 : 0,
            extremes: aRoll.level === 'extreme' ? 1 : 0,
            fumbles: aRoll.level === 'fumble' ? 1 : 0,
          },
        });
      }
      if (defenderTok.state.faction === 'pc') {
        void recordCombatStat({
          tokenId: defenderTok.id,
          charId: defenderTok.state.charId,
          name: defenderName,
          faction: 'pc',
          delta: {
            damageTaken: defHpDrop,
            damageDealt: atkHpDrop,
            singleHitDamage: atkHpDrop,
            singleHitWeapon: useGunParry && activeGunParryWeapon ? activeGunParryWeapon.name : '反击',
            ammoSpent: defenderGunParryAmmoSpent,
            debuffsApplied: defenderGunParryStunned ? 1 : 0,
            kills: attackerTok.state.hp > 0 && nextAttacker.hp <= 0 ? 1 : 0,
            crits: dRoll?.level === 'critical' ? 1 : 0,
            extremes: dRoll?.level === 'extreme' ? 1 : 0,
            fumbles: dRoll?.level === 'fumble' ? 1 : 0,
          },
        });
      }

      // 记录多维仇恨事件（实扣伤害 / 枪火声响 / 战技控制 / 拉仇）
      {
        const aggroBatch: NewAggroEventInput[] = [];
        const dmgToDef = defHpDrop;
        const dmgToAtk = atkHpDrop;
        if (dmgToDef > 0 && attackerTok.state.faction === 'pc') {
          aggroBatch.push({
            actorTokenId: attackerTok.id,
            actorName: attackerName,
            targetTokenId: defenderTok.id,
            targetName: defenderName,
            kind: 'damage',
            amount: dmgToDef,
            summary: `${actionLabel} 实扣 ${dmgToDef} HP`,
          });
        }
        if (dmgToAtk > 0 && defenderTok.state.faction === 'pc') {
          aggroBatch.push({
            actorTokenId: defenderTok.id,
            actorName: defenderName,
            targetTokenId: attackerTok.id,
            targetName: attackerName,
            kind: 'damage',
            amount: dmgToAtk,
            summary: `反击实扣 ${dmgToAtk} HP`,
          });
        }
        if (
          defenderTok.state.faction === 'pc' &&
          defenseMode === 'fight_back' &&
          useGunParry &&
          activeGunParryWeapon
        ) {
          if (!defGunParryJammed) {
            aggroBatch.push({
              actorTokenId: defenderTok.id,
              actorName: defenderName,
              targetTokenId: attackerTok.id,
              targetName: attackerName,
              kind: 'sound_light',
              amount:
                activeGunParryWeapon.category === 'shotgun' ||
                activeGunParryWeapon.category === 'shotgun_slug'
                  ? 2
                  : 1,
              summary: '枪反开火声响',
            });
          }
          if (defenderGunParryStunned) {
            aggroBatch.push({
              actorTokenId: defenderTok.id,
              actorName: defenderName,
              targetTokenId: attackerTok.id,
              targetName: attackerName,
              kind: 'control_mech',
              amount: 2,
              summary: '枪反无伤打断并致晕眩',
            });
          }
        }
        if (attackerTok.state.faction === 'pc') {
          const extras = classifyActionLogToAggro(actionLabel, lines.join(' '));
          for (const ex of extras) {
            aggroBatch.push({
              actorTokenId: attackerTok.id,
              actorName: attackerName,
              targetTokenId: defenderTok.id,
              targetName: defenderName,
              kind: ex.kind,
              amount: ex.amount,
              summary: ex.summary,
            });
          }
        }
        if (aggroBatch.length > 0) {
          await recordAggroEventsBatch(aggroBatch);
        }
      }

      for (const dp of dyingPrompts) {
        await sendBroadcast({
          type: 'PROMPT_DYING_CHECK',
          targetTokenId: dp.tokenId,
          difficulty: dp.difficulty,
          reason: dp.reason,
        });
      }

      setWinnerBanner(winnerShort);
      setResultLines(lines);

      const myId = await OBR.player.getId().catch(() => '');
      if (isAoOMode) {
        const nextMap: Record<string, 'resolved' | 'passed'> = {
          ...unitStatusMap,
          [attackerTok.id]: 'resolved',
        };
        setUnitStatusMap(nextMap);
        if (blockedNow) setMoverBlockedByAoO(true);
        if (initialEventId) {
          await emitCrossIframeEvent({
            type: 'AOO_UNIT_DONE',
            eventId: initialEventId,
            attackerId: attackerTok.id,
            outcome: 'resolved',
            moverBlocked: blockedNow,
            summary: winnerShort,
            senderId: myId,
          });
        }
      } else {
        setRemoteResolved(true);
        if (initialEventId) {
          await emitCrossIframeEvent({
            type: 'COMBAT_MODAL_RESOLVED',
            eventId: initialEventId,
            winnerBanner: winnerShort,
            lines,
            resolvedBy: playerName || '玩家',
            senderId: myId,
          });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return (
      <div className="panel">
        <header className="panel-header">
          <h1>{isAoOMode ? '借机攻击拦截窗口' : '受击反应 / 对抗结算窗口'}</h1>
          <button type="button" className="btn-xs" onClick={closeModal}>
            关闭
          </button>
        </header>
        <p className="muted">正在读取场景棋子数据...</p>
      </div>
    );
  }

  const attackerReactionLocked = Boolean(attackerTok?.state.turn.flatFooted.reactionExhausted);
  const nextReactPenalty = defenderLimits?.nextReactionPenaltyDice ?? 0;
  const resolvedOrPassedCount = threateningAttackers.length - remainingAoOAttackers.length;
  const currentDefenseLabel =
    defenseMode === 'dodge'
      ? '闪避'
      : defenseMode === 'fight_back'
      ? useGunParry
        ? `枪反打断${activeGunParryWeapon ? `（${activeGunParryWeapon.name}）` : ''}`
        : '反击'
      : defenseMode === 'maneuver_def'
      ? isIntimidateKind(kind)
        ? '意志抵抗'
        : '战技抵抗'
      : '不反应';
  const canCancelPausedMoveFromHeader =
    !isReadOnly &&
    Boolean(initialPauseId) &&
    !moveResumed &&
    (modalAuth.canPassAllAoOAndResume || modalAuth.canConfirmMoveAfterAoO);

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>{modalAuth.windowTitle}</h1>
        <button
          type="button"
          className="btn-xs"
          onClick={() => {
            if (canCancelPausedMoveFromHeader) {
              void triggerMoveResume('cancel');
            } else {
              closeModal();
            }
          }}
        >
          {canCancelPausedMoveFromHeader ? '停在原地并关闭' : '关闭'}
        </button>
      </header>

      {isReadOnly && (
        <section
          className="card"
          style={{ background: '#ffffe1', border: '1px solid #000080', padding: '5px 8px' }}
        >
          <strong>[观战只读]</strong>{' '}
          {remoteResolved
            ? '本次对抗已由当事方结算完毕，您可查看下方出目结果后关闭窗口。'
            : '正在实时同步当事双方的应对选择与掷骰结果（非当事方不可操作）。'}
        </section>
      )}

      <fieldset
        disabled={isReadOnly}
        style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
      >

      {isAoOMode && modalAuth.isDefenderOnlyInAoO && (
        <section
          className="card stack-sm"
          style={{ background: '#eef6ff', border: '2px solid #000080' }}
        >
          <div>
            <strong>
              [被借机应对] {initialPauseId ? '移动诱发了敌方借机拦截：' : '行动诱发了敌方借机：'}
            </strong>
            {defenderName}
            {initialReason ? `（${initialReason}）` : ''}
          </div>
          {threateningAttackers.length > 0 && (
            <div className="pill-row">
              <span className="muted">威胁你的拦截者：</span>
              {threateningAttackers.map((t) => {
                const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                const st = unitStatusMap[t.id];
                const locked = Boolean(t.state.turn.flatFooted.reactionExhausted);
                return (
                  <span
                    key={t.id}
                    className={`mini-tag ${attackerId === t.id ? 'warn' : ''}`}
                    style={{ fontWeight: attackerId === t.id ? 700 : 500 }}
                  >
                    {n}
                    {st === 'resolved'
                      ? ' [已借机]'
                      : st === 'passed'
                      ? ' [已放行]'
                      : locked
                      ? ' [反应已锁]'
                      : ' [待对方裁定]'}
                  </span>
                );
              })}
            </div>
          )}
          <div style={{ fontSize: 11.5, color: '#0f172a' }}>
            {moveResumed ? (
              <strong>借机裁定已结束，你的移动已继续执行。</strong>
            ) : moverBlockedByAoO ? (
              <strong style={{ color: '#991b1b' }}>
                你已被敌方借机战技截停在触发位置，本次剩余移动终止。
              </strong>
            ) : allAoODone ? (
              <strong style={{ color: '#166534' }}>
                所有借机单位均已裁定完毕（{resolvedOrPassedCount}/{threateningAttackers.length}）！你现在可以继续移动或选择停在原地。
              </strong>
            ) : (
              <span>
                请先在下方<strong>【被拦截方】</strong>区域选择你的应对方式（当前已同步：
                <strong>{currentDefenseLabel}</strong>
                ），等待借机方决定是否出击或放行（已裁定 {resolvedOrPassedCount}/
                {threateningAttackers.length}）...
              </span>
            )}
          </div>
          {initialPauseId && (allAoODone || moverBlockedByAoO) && !moveResumed && (
            <div className="pill-row">
              {!moverBlockedByAoO ? (
                <>
                  <button
                    type="button"
                    className="btn-xs accent"
                    onClick={() => void triggerMoveResume('resume')}
                  >
                    借机裁定完毕，继续移动 {initialRemainingSteps} 格 ▶
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => void triggerMoveResume('cancel')}
                  >
                    放弃剩余步数，停在原地
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-xs danger"
                  onClick={() => void triggerMoveResume('cancel')}
                >
                  已被借机留住，结束移动并关闭
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {isAoOMode && !modalAuth.isDefenderOnlyInAoO && (
        <section className="card stack-sm">
          <div>
            <strong>[!] {initialPauseId ? '移动触发借机拦截：' : '诱发借机：'}</strong>
            {defenderName}
            {initialReason ? `（${initialReason}）` : ''}
          </div>
          {threateningAttackers.length > 0 && (
            <div className="pill-row">
              <span className="muted">可拦截单位：</span>
              {threateningAttackers.map((t) => {
                const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                const st = unitStatusMap[t.id];
                const isMine = claimedCharIds.includes(t.state.charId);
                const locked = Boolean(t.state.turn.flatFooted.reactionExhausted);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`btn-xs ${attackerId === t.id ? 'accent' : ''}`}
                    disabled={!modalAuth.canSwitchAttackerTab}
                    onClick={() => {
                      setAttackerId(t.id);
                      setResultLines([]);
                      setWinnerBanner('');
                    }}
                  >
                    {isMine ? '[我]' : ''}
                    {n}
                    {st === 'resolved'
                      ? ' [已借机]'
                      : st === 'passed'
                      ? ' [已放行]'
                      : locked
                      ? ' [反应已锁]'
                      : ''}
                  </button>
                );
              })}
            </div>
          )}
          {initialPauseId && (
            <div className="pill-row">
              {!moverBlockedByAoO ? (
                allAoODone ? (
                  <button
                    type="button"
                    className="btn-xs accent"
                    disabled={moveResumed || !modalAuth.canConfirmMoveAfterAoO}
                    onClick={() => void triggerMoveResume('resume')}
                  >
                    确认完毕，继续移动 {initialRemainingSteps} 格 ▶
                  </button>
                ) : modalAuth.canPassAllAoOAndResume ? (
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={moveResumed}
                    onClick={() => void triggerMoveResume('resume')}
                  >
                    全部放行，继续移动 {initialRemainingSteps} 格 ▶
                  </button>
                ) : (
                  <span className="muted" style={{ fontSize: 11 }}>
                    尚有其他借机单位待裁定（已裁定 {resolvedOrPassedCount}/{threateningAttackers.length}）
                  </span>
                )
              ) : (
                <button
                  type="button"
                  className="btn-xs danger"
                  disabled={moveResumed || !modalAuth.canConfirmMoveAfterAoO}
                  onClick={() => void triggerMoveResume('cancel')}
                >
                  已被借机留住，结束移动并关闭
                </button>
              )}
            </div>
          )}
        </section>
      )}

      <section className="card stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <div className="form-row">
            <label>结算类型</label>
            <select
              value={kind}
              disabled={!modalAuth.canEditAttacker}
              onChange={(e) => setKind(e.target.value as OpposedKind)}
              style={{ maxWidth: 220 }}
            >
              {isAoOMode ? (
                <>
                  <option value="aoo_normal">{KIND_LABELS.aoo_normal}</option>
                  <option value="aoo_trip">{KIND_LABELS.aoo_trip}</option>
                  <option value="aoo_grapple">{KIND_LABELS.aoo_grapple}</option>
                </>
              ) : (
                (Object.keys(KIND_LABELS) as OpposedKind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))
              )}
            </select>
          </div>
          {initialWeaponName && <span className="mini-tag">武器：{initialWeaponName}</span>}
          {kind === 'dirty_trick' && (
            <div className="form-row">
              <label>阴招状态</label>
              <select
                value={dirtyTrick}
                disabled={!modalAuth.canEditAttacker}
                onChange={(e) => setDirtyTrick(e.target.value as DirtyTrickStatus)}
              >
                {DIRTY_TRICK_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* 攻方配置 */}
        <div
          className="stack-sm"
          style={{
            border: '1px solid #808080',
            padding: 6,
            background: '#ececec',
          }}
        >
          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
            <div className="form-row">
              <label>
                <strong>{isAoOMode ? '借机方' : '发起方'}</strong>
              </label>
              <select
                value={attackerId}
                disabled={!modalAuth.canSwitchAttackerTab}
                onChange={(e) => setAttackerId(e.target.value)}
                style={{ maxWidth: 165 }}
              >
                {allTokens.map((t) => {
                  const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                  return (
                    <option key={t.id} value={t.id}>
                      {n} ({!isGmForFog && (t.state.faction === 'enemy' || roster.characters[t.state.charId]?.kind === 'npc') && !isEnemyHpRevealed(t.state.charId, bestiary) ? `伤势:${getWoundFogTier(t.state.hp, t.state.maxHp).label}` : `HP ${t.state.hp}/${t.state.maxHp}`})
                    </option>
                  );
                })}
              </select>
              {!modalAuth.canEditAttacker && !isReadOnly && (
                <span className="muted" style={{ fontSize: 10.5 }}>
                  （由{isAoOMode ? '借机方' : '发起方'} / KP 控制）
                </span>
              )}
            </div>
            <div className="pill-row">
              {isAoOKind(kind) && attackerReactionLocked && (
                <span className="mini-tag" style={{ color: '#991b1b' }}>
                  [!] 反应已锁
                </span>
              )}
              {isManeuverKind(kind) && attackerNearbyAllies > 0 && (
                <span className="mini-tag ok-tag">同伴邻接 +1 奖励骰</span>
              )}
              {kind === 'grapple' && attackerTok && Boolean(attackerTok.state.equippedHands?.left) && Boolean(attackerTok.state.equippedHands?.right) && (
                <span className="mini-tag" style={{ color: '#991b1b' }}>
                  [!] 擒抱需空出 1 只手
                </span>
              )}
              {kind === 'dirty_trick' && attackerTok && !attackerTok.state.equippedHands?.left && !attackerTok.state.equippedHands?.right && (
                <span className="mini-tag warn">
                  空手借环境施展阴招
                </span>
              )}
              {initialTempMode === 'shatter' && (
                <span className="mini-tag ok-tag">碎裂投掷 +1 奖励骰</span>
              )}
              {!isIntimidateKind(kind) && unifiedTactical && (() => {
                const posBonus = isThrowKind(kind)
                  ? unifiedTactical.finalRangedBonus
                  : unifiedTactical.finalMeleeBonus;
                const posPenalty = isThrowKind(kind)
                  ? unifiedTactical.finalRangedPenalty
                  : unifiedTactical.finalMeleePenalty;
                return (
                  <>
                    <span className="mini-tag">距离 {unifiedTactical.base.distanceGrids} 格</span>
                    {posBonus > 0 && (
                      <span className="mini-tag ok-tag">站位 +{posBonus} 奖励骰</span>
                    )}
                    {posPenalty > 0 && (
                      <span className="mini-tag warn">站位 +{posPenalty} 惩罚骰</span>
                    )}
                  </>
                );
              })()}
            </div>
          </div>

          <div className="form-row">
            <label>{isIntimidateKind(kind) ? '恐吓技能' : isThrowKind(kind) ? '投掷技能' : '格斗技能'}</label>
            {modalAuth.hideAttackerStats ? (
              <input
                type="text"
                readOnly
                disabled
                style={{ width: 54, textAlign: 'center' }}
                value="??"
                title="该敌人基础技能尚未看破（数值由 KP 与系统暗骰判定）"
              />
            ) : (
              <input
                type="number"
                min={1}
                max={100}
                disabled={!modalAuth.canEditAttacker}
                style={{ width: 54 }}
                value={attackerSkill}
                onChange={(e) =>
                  setAttackerSkill(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)))
                }
              />
            )}
            <label>奖励骰</label>
            <input
              type="number"
              min={0}
              max={3}
              disabled={!modalAuth.canEditAttacker}
              style={{ width: 44 }}
              value={attackerBonus}
              onChange={(e) => setAttackerBonus(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
            <label>惩罚骰</label>
            <input
              type="number"
              min={0}
              max={3}
              disabled={!modalAuth.canEditAttacker}
              style={{ width: 44 }}
              value={attackerPenalty}
              onChange={(e) => setAttackerPenalty(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
          
            {(coreWeaknessActive || spotterBonusActive) && !isIntimidateKind(kind) && (
              <div
                style={{
                  width: '100%',
                  marginTop: 4,
                  padding: '4px 6px',
                  background: '#fff3f0',
                  border: '1px solid #c94a4a',
                  fontSize: 11,
                }}
              >
                {coreWeaknessActive && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#9c1d1d' }}>
                    <input
                      type="checkbox"
                      checked={useCoreWeaknessBonus}
                      disabled={!modalAuth.canEditAttacker}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setUseCoreWeaknessBonus(checked);
                        setAttackerBonus((prev) => Math.max(0, Math.min(3, prev + (checked ? 1 : -1))));
                      }}
                    />
                    针对核心弱点（+1 奖励骰）
                  </label>
                )}
                {revealedCoreWeaknesses.map((w) => (
                  <div key={w.id} style={{ color: '#444', marginTop: 2 }}>
                    <b>{w.title}</b>：{w.content}
                  </div>
                ))}
                {spotterBonusActive && (
                  <div style={{ color: '#0b5c8a', fontWeight: 700, marginTop: 2 }}>
                    [协同] 弱点洞察生效：已计入 +1 奖励骰（无视普通掩蔽）
                  </div>
                )}
                {deadeyeWeaknessActive && (
                  <div style={{ color: '#0b6b2f', marginTop: 2 }}>
                    [专长] 精准狙击生效：无视普通掩蔽 1 个惩罚骰
                  </div>
                )}
              </div>
            )}
            {attackerTok?.state.nextAttackBuff && !isIntimidateKind(kind) && (
              <div
                style={{
                  width: '100%',
                  marginTop: 4,
                  padding: '4px 6px',
                  background: '#fff3e0',
                  border: '1px solid #d97706',
                  fontSize: 11,
                  color: '#9a3412',
                  fontWeight: 600,
                }}
              >
                【{attackerTok.state.nextAttackBuff.label}】生效：已计入 +
                {attackerTok.state.nextAttackBuff.bonusDice} 奖励骰，命中伤害 +
                {attackerTok.state.nextAttackBuff.extraDamage}
              </div>
            )}
            {canToggleFightingDefensively && (
              <div
                style={{
                  width: '100%',
                  marginTop: 4,
                  padding: '3px 6px',
                  background: useFightingDefensively ? '#eef7ff' : '#f5f5f5',
                  border: `1px solid ${useFightingDefensively ? '#2563eb' : '#c6c6c6'}`,
                  fontSize: 11,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
                data-tip-title="防御式战斗"
                data-tip-badge="战斗姿态"
                data-tip-slot="standard"
                data-tip-flavor="收紧防线谨慎出击，宁可牺牲准度也不露破绽。"
                data-tip="本次主动攻击承受 +1 惩罚骰；结算后至你下回合开始，所有闪避对抗与范围闪避获得 +1 奖励骰，且仍可正常发动反击与借机攻击。"
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={
                      useFightingDefensively ||
                      attackerTok?.state.defensiveStance === 'fighting_defensively'
                    }
                    disabled={
                      !modalAuth.canEditAttacker ||
                      attackerTok?.state.defensiveStance === 'fighting_defensively'
                    }
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setUseFightingDefensively(checked);
                      setAttackerPenalty((prev) =>
                        Math.max(0, Math.min(3, prev + (checked ? 1 : -1)))
                      );
                    }}
                  />
                  <span>开启防御式战斗</span>
                </label>
                <span className="muted" style={{ fontSize: 10.5 }}>
                  本击 +1 惩罚骰，至下回合初闪避 +1 奖励骰
                </span>
              </div>
            )}
            {!isIntimidateKind(kind) &&
              (sneakEval.triggered ||
                sneakEval.blockedByRange ||
                sneakEval.precisionBlockedByConcealment) && (
              <div
                style={{
                  width: '100%',
                  marginTop: 4,
                  padding: '4px 6px',
                  background: '#fff6e8',
                  border: '1px solid #c86a18',
                  fontSize: 11,
                  color: '#9a3412',
                }}
              >
                {sneakEval.blockedByRange ? (
                  <div>
                    <strong>【偷袭未生效】</strong>超出 6 格（30 尺）远程偷袭距离上限
                  </div>
                ) : (
                  <div>
                    <strong>【偷袭】</strong>（{sneakEval.reasons.join('、') || '隐匿'}）：
                    {sneakEval.forceDefenderFlatFooted
                      ? '目标陷入措手不及，禁闪避与反击'
                      : '触发精准打击'}
                    {sneakEval.extraDamageFormula
                      ? `；命中附加 +${sneakEval.extraDamageFormula} 伤害`
                      : ''}
                    {sneakEval.precisionBlockedByConcealment
                      ? '（目标完全隐蔽，额外精准伤不生效）'
                      : ''}
                  </div>
                )}
              </div>
            )}</div>

          {isDamageAttackKind(kind) && (() => {
            if (modalAuth.hideAttackerStats) {
              const activeAtkWeapon =
                selectedAtkWeaponId === '__unarmed__'
                  ? { name: '徒手' }
                  : attackerMeleeWeapons.find((w) => w.id === selectedAtkWeaponId);
              const rawWeaponLabel =
                activeAtkWeapon?.name || initialWeaponName || attackerMeleeWeapons[0]?.name || '近战攻击';
              const cleanWeaponLabel = rawWeaponLabel.replace(/\s*\([^)]*\)\s*$/, '').trim() || rawWeaponLabel;
              return (
                <div className="form-row">
                  <label>武器/伤害</label>
                  <span className="mini-tag">{cleanWeaponLabel}</span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    （敌方伤害公式未看破，由系统自动结算）
                  </span>
                </div>
              );
            }
            const presetIsUnarmed = Boolean(
              initialWeaponName &&
                isUnarmedWeaponProfile({
                  id: initialWeaponId || '',
                  name: initialWeaponName,
                  category: 'melee_blunt',
                })
            );
            const hasMatchingRegularWeapon = Boolean(
              initialDamageExpr &&
                attackerMeleeWeapons.some(
                  (w) =>
                    (initialWeaponId && w.id === initialWeaponId) ||
                    (initialWeaponName && w.name === initialWeaponName) ||
                    (presetIsUnarmed && isUnarmedWeaponProfile(w)) ||
                    (!initialWeaponId && !initialWeaponName && w.damage === initialDamageExpr)
                )
            );
            const showExtraPresetOption =
              Boolean(initialDamageExpr) && !presetIsUnarmed && !hasMatchingRegularWeapon;
            const hasRegularUnarmed = attackerMeleeWeapons.some((w) => isUnarmedWeaponProfile(w));
            return (
              <div className="form-row">
                <label>武器/伤害</label>
                {attackerMeleeWeapons.length > 0 && !isThrowKind(kind) && (
                  <select
                    value={selectedAtkWeaponId}
                    disabled={!modalAuth.canEditAttacker}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedAtkWeaponId(val);
                      if (val === '__unarmed__') {
                        setAttackerDamageExpr('1d3+db');
                        setAttackerSkill(getProfileSkill(attackerProf, 'fighting_brawl', 50));
                        return;
                      }
                      if (val === '__preset__' && initialDamageExpr) {
                        setAttackerDamageExpr(initialDamageExpr);
                        return;
                      }
                      const picked = attackerMeleeWeapons.find((w) => w.id === val);
                      if (picked) {
                        setAttackerDamageExpr(picked.damage);
                        setAttackerSkill(resolveWeaponSkillValue(picked, attackerProf, 50));
                      }
                    }}
                    style={{ maxWidth: 150 }}
                  >
                    {showExtraPresetOption && (
                      <option value="__preset__">
                        {initialWeaponName || '当前武器'} ({initialDamageExpr})
                      </option>
                    )}
                    {attackerMeleeWeapons.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.damage})
                      </option>
                    ))}
                    {!hasRegularUnarmed && (
                      <option value="__unarmed__">徒手 (1d3+db)</option>
                    )}
                  </select>
                )}
                <input
                  type="text"
                  style={{ width: 96 }}
                  disabled={!modalAuth.canEditAttacker}
                  value={attackerDamageExpr}
                  onChange={(e) => setAttackerDamageExpr(e.target.value)}
                  placeholder="1d3+db"
                />
                <span className="muted">DB:{getProfileDb(attackerProf)}</span>
              </div>
            );
          })()}

          {kind === 'disarm' && (
            <div className="stack-sm" style={{ marginTop: 4 }}>
              <div className="form-row">
                <label>
                  <strong>限定缴械目标</strong>
                </label>
                {defenderHeldTargets.length === 0 ? (
                  <span className="mini-tag red">守方当前空手，无武器可缴</span>
                ) : (
                  <div className="pill-row">
                    {defenderHeldTargets.map((h) => (
                      <button
                        key={h.itemId}
                        type="button"
                        disabled={!modalAuth.canEditAttacker}
                        className={`btn-xs ${disarmTargetItemId === h.itemId ? 'accent' : ''}`}
                        onClick={() => setDisarmTargetItemId(h.itemId)}
                      >
                        {h.slot === 'both' ? '双手' : h.slot === 'right' ? '右手' : '左手'}：{h.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="muted" style={{ fontSize: 10 }}>
                常规成功：击落至脚下；大成功：双持同缴，或将武器击飞 2 格。
              </span>
            </div>
          )}
        </div>

        {/* 守方配置：醒目“是否使用反应动作进行对抗”按钮组 */}
        <div
          className="stack-sm"
          style={{
            border: modalAuth.canEditDefender && !isGmForFog ? '2px solid #000080' : '1px solid #808080',
            padding: 6,
            background: '#ececec',
          }}
        >
          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
            <div className="form-row">
              <label>
                <strong>
                  {isAoOMode
                    ? modalAuth.isDefenderOnlyInAoO
                      ? '[选择应对] 被拦截方'
                      : '被拦截方'
                    : isMyDefender
                    ? '[我方受击]'
                    : '防守方'}
                </strong>
              </label>
              <select
                value={defenderId}
                disabled={!modalAuth.canSwitchDefenderTarget}
                onChange={(e) => setDefenderId(e.target.value)}
                style={{ maxWidth: 185 }}
              >
                {allTokens.map((t) => {
                  const tp = roster.characters[t.state.charId];
                  const n = t.state.customName ?? tp?.name ?? t.name;
                  let dis = t.id === attackerId;
                  let reachTag = '';
                  if (!dis && attackerTok && t.id !== initialDefenderId) {
                    const isThrow = isThrowKind(kind);
                    const isIntim = isIntimidateKind(kind);
                    const isChg = kind === 'charge_attack';
                    const reachGrids =
                      (attackerProf?.sizeGrids ?? 1) >= 2 ||
                      attackerMeleeWeapons.some(
                        (w) => w.category === 'melee_reach' && (w.baseRangeGrids ?? 1) >= 2
                      )
                        ? 2
                        : 1;
                    const maxRange = isThrow
                      ? evaluateWeaponRange(null, null, {
                          attackerStr: getProfileStat(attackerProf, 'str', 50),
                          isThrow: true,
                          hasGrenadier: Boolean(attackerProf?.feats.includes('grenadier')),
                        }).maxRangeGrids
                      : isIntim
                      ? 6
                      : isChg
                      ? (attackerLimits?.baseFullMove ?? 6) * 2 + reachGrids
                      : reachGrids;
                    const reach = evaluateTargetActionReach({
                      mode: isThrow || isIntim ? 'ranged' : isChg ? 'charge' : 'melee',
                      maxRangeGrids: maxRange,
                      minRangeGrids: isChg ? 2 : 0,
                      attackerPos: attackerTok.position,
                      targetPos: t.position,
                      dpi: gridDpi || 150,
                      attackerSizeGrids: attackerProf?.sizeGrids ?? 1,
                      targetSizeGrids: tp?.sizeGrids ?? 1,
                      floorZones: sceneEnv.floorZones,
                      floorLinks: sceneEnv.floorLinks,
                      walls: sceneEnv.walls,
                    });
                    if (!reach.reachable) {
                      dis = true;
                      reachTag = reach.tagText;
                    }
                  }
                  return (
                    <option key={t.id} value={t.id} disabled={dis}>
                      {n} ({!isGmForFog && (t.state.faction === 'enemy' || tp?.kind === 'npc') && !isEnemyHpRevealed(t.state.charId, bestiary) ? `伤势:${getWoundFogTier(t.state.hp, t.state.maxHp).label}` : `HP ${t.state.hp}/${t.state.maxHp}`}){reachTag}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="pill-row">
              {defenderReactionLocked ? (
                <span
                  className="mini-tag"
                  style={{ color: '#991b1b' }}
                  data-tip-title="无法使用反应"
                  data-tip={
                    sneakEval.forceDefenderFlatFooted
                      ? '遭到偷袭陷入措手不及，本次攻击无法闪避或反击。'
                      : defenderIncapacitated
                      ? '处于失能或无助状态，无法作出任何反应。'
                      : `当前处于措手不及状态${
                          defenderFlatFootedReasons.length > 0
                            ? `（原因：${defenderFlatFootedReasons.join('、')}）`
                            : ''
                        }，无法消耗反应闪避或反击。`
                  }
                >
                  [!] {sneakEval.forceDefenderFlatFooted
                    ? '偷袭：不可反应'
                    : defenderIncapacitated
                    ? '失能：不可反应'
                    : '措手不及：不可反应'}
                </span>
              ) : (
                <>
                  <span className="mini-tag ok-tag">反应可用</span>
                  {nextReactPenalty > 0 && (
                    <span
                      className="mini-tag warn"
                      data-tip-title="连续反应惩罚"
                      data-tip={`本轮已用过反应动作，本次额外反应自动承受 +${nextReactPenalty} 惩罚骰。`}
                    >
                      连续反应 +{nextReactPenalty} 惩罚骰
                    </span>
                  )}
                  {defenderDefensiveStance === 'total_defense' && (
                    <span
                      className="mini-tag ok-tag"
                      data-tip-title="全防御姿态生效"
                      data-tip="闪避获得 +1 奖励骰，连续反应惩罚骰减轻 1 级；期间禁止反击。"
                    >
                      全防御
                    </span>
                  )}
                  {defenderDefensiveStance === 'fighting_defensively' && (
                    <span
                      className="mini-tag ok-tag"
                      data-tip-title="防御式战斗姿态生效"
                      data-tip="闪避对抗获得 +1 奖励骰。"
                    >
                      防御式战斗
                    </span>
                  )}
                  {defenderCarryingAlly && (
                    <span
                      className="mini-tag warn"
                      data-tip-title="携行同伴负担"
                      data-tip="背负或拖行同伴期间，闪避自动承受 +1 惩罚骰。"
                    >
                      携行 +1 惩罚骰
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          {(() => {
            const defenderLockedByAuth = !modalAuth.canEditDefender;
            const hideDefenderSkillNum = modalAuth.hideDefenderStats;
            const isEnemyDefender =
              defenderTok?.state.faction === 'enemy' || defenderProf?.kind === 'npc';
            return (
          <>
          {isManeuverKind(kind) || isIntimidateKind(kind) ? (
            <div className="pill-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <div className="pill-row">
                <button
                  type="button"
                  className={`btn-xs ${defenseMode === 'maneuver_def' ? 'accent' : ''}`}
                  disabled={effectiveDefenseLocked || defenderLockedByAuth}
                  data-tip-title={isIntimidateKind(kind) ? '意志抵抗' : '战技抵抗'}
                  data-tip-badge="被动抵抗"
                  data-tip-slot="free"
                  data-tip={
                    isIntimidateKind(kind)
                      ? '不消耗反应动作，以自身意志（POW）抵抗恐吓；成功等级相同时比较双方数值高低。'
                      : '不消耗反应动作，使用格斗或闪避技能抵抗战技；成功等级相同时比较双方技能值高低。'
                  }
                  onClick={() => selectDefenseMode('maneuver_def')}
                >
                  {isIntimidateKind(kind) ? '意志抵抗' : '战技抵抗'}
                </button>
                <button
                  type="button"
                  className={`btn-xs ${defenseMode === 'none' ? 'danger' : ''}`}
                  disabled={defenderLockedByAuth}
                  data-tip-title="放弃抵抗"
                  data-tip="放弃对抗检定，只要攻方单方检定成功即直接生效。"
                  onClick={() => selectDefenseMode('none')}
                >
                  放弃抵抗
                </button>
              </div>
              <span className="muted" style={{ fontSize: 10.5 }}>
                {defenderLockedByAuth
                  ? isEnemyDefender
                    ? '由 KP 选择敌方应对'
                    : `守方当前选择：${currentDefenseLabel}`
                  : defenseMode === 'none'
                  ? '仅攻方单掷判定'
                  : '不耗反应，平局比数值高低'}
              </span>
            </div>
          ) : (
            <div className="pill-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <div className="pill-row">
                <button
                  type="button"
                  className={`btn-xs ${defenseMode === 'dodge' ? 'accent' : ''}`}
                  disabled={defenderReactionLocked || kind === 'coup_de_grace' || defenderLockedByAuth}
                  data-tip-title="闪避"
                  data-tip-badge="反应动作"
                  data-tip-slot="reaction"
                  data-tip-flavor="侧身避开锋芒，全身而退。"
                  data-tip="消耗 1 次反应动作尝试闪开本次攻击。\n成功等级相同时由守方胜出，完全免受伤害；若落败或反应耗尽将陷入措手不及。"
                  onClick={() => selectDefenseMode('dodge')}
                >
                  闪避
                </button>
                {canDefenderFightBack(kind) && (
                  <button
                    type="button"
                    className={`btn-xs ${defenseMode === 'fight_back' && !useGunParry ? 'accent' : ''}`}
                    disabled={defenderReactionLocked || defenderTotalDefenseBlocksCounter || defenderLockedByAuth}
                    data-tip-title="反击"
                    data-tip-badge="反应动作"
                    data-tip-slot="reaction"
                    data-tip-flavor="迎着来袭的兵刃正面硬拼，以攻代守。"
                    data-tip="消耗 1 次反应动作反击攻方。\n成功等级相同时由攻方胜出；你必须取得更高成功等级才能免伤并反过来重创对手。"
                    data-tip-warn={
                      defenderTotalDefenseBlocksCounter
                        ? '处于【全防御】姿态：禁止反击'
                        : undefined
                    }
                    onClick={() => selectDefenseMode('fight_back', false)}
                  >
                    反击
                  </button>
                )}
                {canDefenderFightBack(kind) && defenderGunParryWeapons.length > 0 && (
                  <button
                    type="button"
                    className={`btn-xs ${defenseMode === 'fight_back' && useGunParry ? 'accent' : ''}`}
                    disabled={defenderReactionLocked || defenderTotalDefenseBlocksCounter || defenderLockedByAuth}
                    data-tip-title="枪反打断"
                    data-tip-badge="专长反应"
                    data-tip-slot="reaction"
                    data-tip-flavor="在对手出手破绽暴露的瞬间扣响扳机，轰断其攻势。"
                    data-tip="消耗 1 次反应与 1 发弹药开火迎击。\n胜出时虽不造成生命值伤害，但强行打断攻方本次攻击，并令其陷入【晕眩】1 轮。"
                    data-tip-warn={
                      defenderTotalDefenseBlocksCounter
                        ? '处于【全防御】姿态：禁止反击'
                        : undefined
                    }
                    onClick={() => selectDefenseMode('fight_back', true)}
                  >
                    枪反打断
                  </button>
                )}
                <button
                  type="button"
                  className={`btn-xs ${defenseMode === 'none' ? 'danger' : ''}`}
                  disabled={defenderLockedByAuth}
                  data-tip-title="不反应"
                  data-tip-badge="保留反应"
                  data-tip-slot="free"
                  data-tip="不消耗反应动作（也不会因反应失败陷入措手不及），直接由攻方单掷判定是否命中。"
                  onClick={() => selectDefenseMode('none')}
                >
                  不反应
                </button>
              </div>
              <span className="muted" style={{ fontSize: 10.5 }}>
                {defenderLockedByAuth
                  ? isEnemyDefender
                    ? '敌方反应由 KP 裁定'
                    : `守方当前应对：${currentDefenseLabel}`
                  : defenseMode === 'dodge'
                  ? '消耗反应，平局守方胜'
                  : defenseMode === 'fight_back'
                  ? useGunParry
                    ? '消耗反应与 1 弹，平局攻方胜'
                    : '消耗反应，平局攻方胜'
                  : isThrowKind(kind)
                  ? '投掷不可反击，攻方单掷'
                  : '不耗反应，攻方单掷命中'}
              </span>
            </div>
          )}

          {defenseMode !== 'none' && (
            <div className="form-row">
              <label>
                {defenseMode === 'dodge'
                  ? '守方闪避'
                  : defenseMode === 'fight_back'
                  ? useGunParry
                    ? '守方枪反(射击)'
                    : '守方格斗'
                  : isIntimidateKind(kind) ? '守方意志(POW)' : '守方技能'}
              </label>
              {hideDefenderSkillNum ? (
                <input
                  type="text"
                  readOnly
                  disabled
                  style={{ width: 54, textAlign: 'center' }}
                  value="??"
                  title="该敌人基础技能尚未看破（数值由 KP 与系统暗骰判定）"
                />
              ) : (
                <input
                  type="number"
                  min={1}
                  max={100}
                  disabled={defenderLockedByAuth}
                  style={{ width: 54 }}
                  value={defenderSkill}
                  onChange={(e) =>
                    setDefenderSkill(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)))
                  }
                />
              )}
              {isManeuverKind(kind) && defenderProf && !defenderLockedByAuth && (
                <>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() =>
                      setDefenderSkill(getProfileSkill(defenderProf, 'fighting_brawl', 45))
                    }
                  >
                    用格斗
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => setDefenderSkill(defaultDodgeValue(defenderProf))}
                  >
                    用闪避
                  </button>
                </>
              )}
              <label>奖励骰</label>
              <input
                type="number"
                min={0}
                max={3}
                disabled={defenderLockedByAuth}
                style={{ width: 44 }}
                value={defenderBonus}
                onChange={(e) => setDefenderBonus(Math.max(0, parseInt(e.target.value, 10) || 0))}
              />
              <label>惩罚骰</label>
              <input
                type="number"
                min={0}
                max={3}
                disabled={defenderLockedByAuth}
                style={{ width: 44 }}
                value={defenderPenalty}
                onChange={(e) => setDefenderPenalty(Math.max(0, parseInt(e.target.value, 10) || 0))}
              />
            </div>
          )}
          </>
            );
          })()}

          {defenseMode === 'fight_back' && useGunParry && activeGunParryWeapon && (
            <div className="form-row">
              <label>枪反火器</label>
              <select
                value={activeGunParryWeapon.id}
                disabled={!modalAuth.canEditDefender}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedGunParryWeaponId(nextId);
                  const w = defenderGunParryWeapons.find((x) => x.id === nextId);
                  if (w) {
                    setDefenderSkill(resolveWeaponSkillValue(w, defenderProf, 50));
                  }
                }}
                style={{ maxWidth: 180 }}
              >
                {defenderGunParryWeapons.map((w) => {
                  const ws = defenderTok?.state.weaponStates?.[w.id];
                  const curA = ws?.ammo ?? w.maxAmmo;
                  return (
                    <option key={w.id} value={w.id}>
                      {w.name}
                      {typeof w.maxAmmo === 'number' ? ` (${curA}/${w.maxAmmo})` : ''}
                    </option>
                  );
                })}
              </select>
              <span className="mini-tag ok-tag">胜出：无伤打断 + 攻方【晕眩】1轮（耗 1 弹）</span>
            </div>
          )}

          {defenseMode === 'fight_back' && !useGunParry && (
            <div className="form-row">
              <label>反击伤害</label>
              {modalAuth.hideDefenderStats ? (
                <span className="muted" style={{ fontSize: 11 }}>
                  （敌方反击伤害未看破，由系统自动结算）
                </span>
              ) : (
                <>
                  {defenderMeleeWeapons.length > 0 && (
                    <select
                      disabled={!modalAuth.canEditDefender}
                      onChange={(e) => {
                        if (e.target.value) setDefenderDamageExpr(e.target.value);
                      }}
                      value={defenderDamageExpr}
                      style={{ maxWidth: 140 }}
                    >
                      {defenderMeleeWeapons.map((w) => (
                        <option key={w.id} value={w.damage}>
                          {w.name} ({w.damage})
                        </option>
                      ))}
                      {!defenderMeleeWeapons.some((w) => isUnarmedWeaponProfile(w)) && (
                        <option value="1d3+db">徒手 (1d3+db)</option>
                      )}
                    </select>
                  )}
                  <input
                    type="text"
                    style={{ width: 96 }}
                    disabled={!modalAuth.canEditDefender}
                    value={defenderDamageExpr}
                    onChange={(e) => setDefenderDamageExpr(e.target.value)}
                    placeholder="1d3+db"
                  />
                  <span className="muted">DB:{getProfileDb(defenderProf)}</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* 仇恨锁定提示与动作槽微调 */}
        {isRedCircleLockerAttack && (
          <div className="pill-row" style={{ justifyContent: 'space-between' }}>
            <span className={`mini-tag ${redCircleDodgePenaltyActive ? 'danger' : 'ok'}`}>
              {redCircleDodgePenaltyActive
                ? '仇恨锁定：孤身闪避 +1 惩罚骰（已计入）'
                : defenderNearbyAllies > 0
                ? '仇恨锁定（邻接队友免除孤身惩罚骰）'
                : defenderProf?.feats.includes('solo_iron_will')
                ? '仇恨锁定（钢铁意志免除孤身惩罚骰）'
                : '仇恨锁定攻击'}
            </span>
            <label className="checkbox-inline" style={{ fontSize: 11 }}>
              <input
                type="checkbox"
                checked={autoClearRedCircleOnResolve}
                disabled={!modalAuth.canEditAttacker}
                onChange={(e) => setAutoClearRedCircleOnResolve(e.target.checked)}
              />
              结算后解除仇恨锁定
            </label>
          </div>
        )}
        <details style={{ fontSize: 11 }}>
          <summary style={{ cursor: 'pointer', color: '#475569', userSelect: 'none' }}>
            动作槽消耗微调（默认自动扣减）
          </summary>
          <div className="form-row" style={{ flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
            <label className="feat-check">
              <input
                type="checkbox"
                checked={consumeAttackerSlot}
                disabled={!modalAuth.canEditAttacker}
                onChange={(e) => setConsumeAttackerSlot(e.target.checked)}
              />
              <span>
                消耗【{attackerName}】
                {isAoOKind(kind)
                  ? '1 次反应动作'
                  : kind === 'charge_attack' || kind === 'coup_de_grace'
                  ? '1 次整轮动作'
                  : '1 次标准动作'}
              </span>
            </label>
            {(defenseMode === 'dodge' || defenseMode === 'fight_back') && (
              <label className="feat-check">
                <input
                  type="checkbox"
                  checked={consumeDefenderReaction}
                  disabled={!modalAuth.canEditDefender}
                  onChange={(e) => setConsumeDefenderReaction(e.target.checked)}
                />
                <span>
                  消耗【{defenderName}】1 次反应动作
                </span>
              </label>
            )}
          </div>
        </details>

        {modalAuth.isDefenderOnlyInAoO ? (
          <div
            className="card"
            style={{
              background: allAoODone ? '#f0fdf4' : '#f8fafc',
              border: `1px solid ${allAoODone ? '#16a34a' : '#64748b'}`,
              padding: '6px 8px',
              fontSize: 11.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span>
              {moveResumed
                ? '借机方已放行或结算完毕，你的移动已继续执行。'
                : allAoODone
                ? '所有借机单位均已裁定完毕。'
                : currentAoODone
                ? `【${attackerName}】已完成借机裁定，等待其余拦截者处理...`
                : `已同步你的应对方式：【${currentDefenseLabel}】 — 等待借机方【${attackerName}】决定出击或放行...`}
            </span>
            {(moveResumed || (allAoODone && !initialPauseId)) && (
              <button type="button" className="btn-xs accent" onClick={closeModal}>
                关闭窗口
              </button>
            )}
          </div>
        ) : (
          <div className="form-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="danger"
              style={{ flex: 2 }}
              disabled={
                busy ||
                !modalAuth.canExecuteRoll ||
                !attackerTok ||
                !defenderTok ||
                attackerId === defenderId ||
                attackerIncapacitatedForAoO ||
                (!isAoOMode && remoteResolved) ||
                currentAoODone
              }
              onClick={() => void handleRollAndResolve()}
            >
              {attackerIncapacitatedForAoO
                ? `${attackerName} 已失能，无法执行借机`
                : !isAoOMode && remoteResolved
                ? '已完成结算'
                : currentAoODone
                ? `${attackerName} 已处理`
                : !modalAuth.canExecuteRoll
                ? isAoOMode
                  ? `等待【${attackerName}】控制者决定借机或放行...`
                  : `等待守方【${defenderName}】确认反应后结算...`
                : isAoOKind(kind)
                ? '执行借机掷骰'
                : defenseMode === 'none'
                ? '直接掷骰结算'
                : !isGmForFog && modalAuth.canEditDefender && !modalAuth.canEditAttacker
                ? `确认【${currentDefenseLabel}】并掷骰结算`
                : '双方掷骰结算'}
            </button>

            {isAoOMode && modalAuth.canPassCurrentAoO && (
              <button
                type="button"
                className="btn-xs"
                style={{ flex: 1, minHeight: 28 }}
                disabled={busy || !attackerTok || currentAoODone}
                onClick={() => void handlePassCurrentAoO()}
              >
                放弃借机 / 放行
              </button>
            )}
          </div>
        )}

        {resultLines.length > 0 && (() => {
          const { primaryLines, detailLines } = partitionModalResultLines(resultLines);
          return (
          <div className="roll-banner stack-sm">
            <div style={{ fontSize: 12.5, borderBottom: '1px solid #cbd5e1', paddingBottom: 3 }}>
              <strong>结算结果：{winnerBanner}</strong>
            </div>
            <div className="stack-sm" style={{ gap: 3 }}>
              {primaryLines.map((line, i) => {
                const isHurtOrCrit = /受损|伤害|附加|陷入|击退|打断|夺械|濒死|重伤/.test(line);
                return (
                  <div
                    key={i}
                    style={{
                      fontWeight: isHurtOrCrit ? 700 : 600,
                      fontSize: 11.5,
                      color: isHurtOrCrit ? '#7f1d1d' : '#0f172a',
                      paddingLeft: 6,
                      borderLeft: `2px solid ${isHurtOrCrit ? '#dc2626' : '#64748b'}`,
                    }}
                  >
                    {line}
                  </div>
                );
              })}
            </div>
            {detailLines.length > 0 && (
              <details style={{ fontSize: 11, marginTop: 2 }}>
                <summary style={{ cursor: 'pointer', color: '#475569', fontWeight: 600 }}>
                  查看动作消耗与判定明细（{detailLines.length} 项）
                </summary>
                <div className="stack-sm" style={{ marginTop: 4, paddingLeft: 6, color: '#334155' }}>
                  {detailLines.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              </details>
            )}
            <div className="pill-row" style={{ marginTop: 4 }}>
              {isAoOMode && remainingAoOAttackers.length > 0 ? (
                modalAuth.canSwitchAttackerTab ? (
                  <button
                    type="button"
                    className="btn-xs accent"
                    onClick={() => {
                      setAttackerId(remainingAoOAttackers[0].id);
                      setResultLines([]);
                      setWinnerBanner('');
                    }}
                  >
                    下一位拦截者 ({remainingAoOAttackers.length}) ▶
                  </button>
                ) : (
                  <span className="muted" style={{ fontSize: 11 }}>
                    尚有 {remainingAoOAttackers.length} 位拦截者等待裁定...
                  </span>
                )
              ) : isAoOMode && initialPauseId && !moverBlockedByAoO && !moveResumed ? (
                modalAuth.canConfirmMoveAfterAoO ? (
                  <button
                    type="button"
                    className="btn-xs accent"
                    onClick={() => void triggerMoveResume('resume')}
                  >
                    继续移动 {initialRemainingSteps} 格 ▶
                  </button>
                ) : null
              ) : isAoOMode && initialPauseId && moverBlockedByAoO && !moveResumed ? (
                modalAuth.canConfirmMoveAfterAoO ? (
                  <button
                    type="button"
                    className="btn-xs danger"
                    onClick={() => void triggerMoveResume('cancel')}
                  >
                    已被留住，结束移动并关闭
                  </button>
                ) : null
              ) : !isReadOnly ? (
                <button type="button" className="btn-xs accent" onClick={closeModal}>
                  完成并关闭
                </button>
              ) : null}
            </div>
          </div>
          );
        })()}
      </section>
      </fieldset>
      {isReadOnly && resultLines.length > 0 && (
        <div className="pill-row" style={{ marginTop: 6, justifyContent: 'flex-end' }}>
          <button type="button" className="btn-xs accent" onClick={closeModal}>
            关闭观战窗口
          </button>
        </div>
      )}
    </div>
  );
}
