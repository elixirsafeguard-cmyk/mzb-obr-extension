import {
  doesPerceptionBreakStealth,
  evaluatePerceptionAbility,
  evaluateSneakAttack,
  isTokenFlatFooted,
} from '../rules/sneakRules';
import {
  applyPhaseBreakToToken,
  canProfileUseCharge,
  clearTemporaryDirtyTrickStatuses,
  formatMonsterWeaponBadge,
  getEffectiveTargetConcealment,
  inferMonsterAbilitySpec,
} from '../rules/monsterAbilities';
import {
  activateDamoclesInRoster,
  applyDyingRuptureInTransaction,
  commitDamageToToken,
} from '../obr/damagePipeline';
import { computeCarriedTokenPosition, computeDropAllyPosition, evaluateCarryDifficulty, isCarryCheckPassed, isEligibleCarryTarget, type CarryMode } from '../rules/carryRules';
import { segmentIntersectsWall } from '../geometry/raycastCover';
import { consumeReserveAmmoForReload } from '../rules/inventoryRules';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { executeBlockSwapTurn } from '../obr/turnSettlement';
import { getActiveBlockSwapCandidates } from '../rules/initiativeBlocks';
import { applyLightCostToTurn, computeEffectiveEquipment, findEmptyHandSlot, getItemEquipSlot, planLightActivation } from '../rules/equipmentRules';
import { makeInventoryId } from '../rules/inventoryRules';
import { updateCharacterInRoomRoster } from '../obr/inventorySync';
import { syncOwnerLightOverlays } from '../obr/lightOverlayRenderer';
import { formatLightSpecShort } from '../rules/inventoryRules';
import { recordAggroEvent } from '../obr/aggroTracker';
import { recordAggroEventsBatch } from '../obr/aggroTracker';
import { classifyActionLogToAggro } from '../rules/aggroRules';
import { hasRedCircleMechanism } from '../rules/scRules';
import {
  getRevealedCoreWeaknesses,
  getWoundFogTier,
  hasCoreWeaknessRevealed,
  isEnemyHpRevealed,
} from '../rules/weaknessRules';
import { cycleUiScalePref, formatUiScaleShort, getEffectiveUiScale, getUiScalePref, refreshUiScaleFromViewport, subscribeUiScaleChanges, syncAllUiWindowSizes, syncBottomHudPopoverSize, type UiScalePref, openScaledModal } from '../rules/uiScale';
import OBR from '@owlbear-rodeo/sdk';
import { useEffect, useMemo, useState } from 'react';
import '../utils/win98Tooltip';
import {
  countNearbyHumanAllies,
  useExtensionStore,
} from '../store/useExtensionStore';
import type { ActionSlotType, ComputedActionMeta } from '../types/actionStateMachine';
import type { SkillKey } from '../types/rules';
import {
  META_KEYS,
  POPOVER_IDS,
  type TempWeaponCategory,
  type TempWeaponInstance,
  type TokenCombatMetadata,
  type WeaponProfile,
} from '../types/metadata';
import {
  ACTION_CATALOG,
  applyReactionResult,
  computeActionsMeta,
  consumeActionInTurn,
  doesCombatManeuverProvokeAoO,
  filterAoOThreatenersForRangedShot,
  getDefensiveStanceAttackPenalty,
  isTotalDefenseBlockingOffenseReaction,
  pushUndoSnapshot,
  resetTurnActionKeepingRedCircle,
  shouldGrappleMakeAttackerFlatFooted,
  toggleLampManually,
  undoTurnActionWithHands,
  type ActionContextualChecks,
  type ManualLampKey,
} from '../rules/actionStateMachine';
import {
  addOrRefreshStatus,
  applyDamageToToken,
  applyHealToToken,
  applyStressToToken,
  clearRedCircleFromToken,
  hasStatus,
  removeStatus,
  STATUS_LABELS,
} from '../rules/statusRules';
import {
  formatTip,
  getActionTooltip,
  getStatusTooltip,
  HUD_TIPS,
} from '../rules/ruleDescriptions';
import {
  createTempWeapon,
  TEMP_WEAPON_CATEGORIES,
  TEMP_WEAPON_CATEGORY_LIST,
} from '../rules/tempWeapons';
import { rollDiceFormula, formatRollSummary, isSuccessLevel, meetsDifficulty, rollCoCCheck, successLevelLabel } from '../rules/diceEngine';
import {
  applyDestructibleDamageToScene,
  applyDestructibleForceBreak,
  BREAK_DIFF_LABELS,
} from '../rules/destructibleRules';
import {
  getDestructibleEffectiveHardness,
  isDestructibleBroken,
} from '../obr/destructibleHudRenderer';
import { activateAoeCircleTool, AOE_CIRCLE_TOOL_ID } from '../obr/aoeCircleTool';

import { patchSceneCombat, withObrRetry, writeRoomRoster, writeSceneCombat, writeTokenCombat, resolveExtensionUrl } from '../obr/storage';
import { broadcastLog, sendBroadcast, broadcastSfx } from '../obr/broadcast';
import { emitCrossIframeEvent, subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { advanceCombatTurn } from '../obr/turnSettlement';
import { closeBottomHudPopover, openExtensionModal } from '../obr/background';
import { ANIMAL_BARK_OPTIONS, isSfxMuted, playSfx, PRATTLING_PATES, setSfxMuted, resolveGunSfxSlot } from '../rules/sfxEngine';
import { ActionLampBar } from '../components/ActionLampBar';
import {
  analyzeTacticalRelation,
  buildTokenGeoList,
  canRicochetBypassTotalCover,
  computeRicochetCoverDiscount,
  detectFlanking,
  doesThreatenCell,
  doesThreatenToken,
  tokenGridDistance,
} from '../geometry/gridMath';
import { computeUnifiedTacticalModifiers } from '../rules/tacticalModifiers';
import { computeThrowDeviationGrids, evaluateWeaponRange } from '../rules/weaponCatalog';
import {
  assessCrossFloorShot,
  computeCrossFloorVisionProjections,
  evaluateTargetActionReach,
  findFloorZoneForPoint,
  getShortFloorLabel,
  selectCameraFloorZones,
  type TargetActionReachResult,
  type TargetReachMode,
} from '../geometry/floorDistance';
import {
  flyTokenToFloorZone,
  focusViewportOnFloorZone,
} from '../obr/crossFloorFlight';
import {
  isCrossFloorVisionEnabled,
  setCrossFloorVisionEnabled,
} from '../obr/crossFloorVision';
import { autoEquipPickedItem, clearHandSlot, equipItemToHand, formatHandsSummary, getAnimalOwnerCharId, getAllRegularWeapons, getEffectiveHands, isItemHeldInHands, isTwoHandedTempWeapon, isTwoHandedWeapon, isUnarmedWeaponProfile, rankSupportTargets, READY_TEMPLATES, unequipItemFromHands, getDualWieldedFirearms, isOneHandedFirearm } from '../rules/handEquipment';
import { planStraightLineCharge } from '../rules/chargeMove';
import {
  applyPickupDroppedWeapon,
  detachWeaponForDrop,
  getHeldWeaponsForDisarm,
  spawnDroppedWeaponToken,
} from '../obr/droppedWeapons';
import { createFreshTurnState, SKILL_LABELS } from '../rules/constants';
import { isPositionInWaterZoneOnScene } from '../obr/fireExtinguish';
import {
  activateTacticalMoveTool,
  exitTacticalMoveTool,
  TACTICAL_MOVE_TOOL_ID,
} from '../obr/moveTool';
import { markProgrammaticTokenMove } from '../obr/plGuardRuntime';
import {
  activateShotgunConeTool,
  exitShotgunConeTool,
  setPendingConeShot,
  SHOTGUN_CONE_TOOL_ID,
} from '../obr/shotgunConeTool';
import {
  activateTacticalJumpTool,
  exitTacticalJumpTool,
  TACTICAL_JUMP_TOOL_ID,
} from '../obr/jumpTool';
import {
  activateReadyWatchZoneTool,
  clearReadyWatchZoneOverlay,
  exitReadyWatchZoneTool,
} from '../obr/readyWatchZoneTool';
import {
  BASIC_VOICE_ORDER_RANGE_GRIDS,
  computeSpecialAnimalOrderDiceModifiers,
  DOG_WHISTLE_GEAR_RANGE_GRIDS,
  evaluateAnimalCommandReach,
  formatAnimalOrderSummary,
  hasDogWhistleItem,
  isSupernaturalEntity,
  LOUD_WHISTLE_ORDER_RANGE_GRIDS,
  requiresSpecialRegroupForBasicCommand,
  type BasicAnimalSubOrder,
  type SpecialAnimalSubOrder,
} from '../rules/animalCommandRules';

type HotbarTab = 'common' | ActionSlotType;

const ACTION_DEF_MAP = new Map(ACTION_CATALOG.map((d) => [d.id, d]));

const COMMON_PRIORITY_IDS = new Set([
  'melee_attack',
  'combat_maneuver',
  'ranged_shot',
  'throw_or_shatter',
  'first_aid',
  'psychoanalysis',
  'spot_hidden_act',
  'listen_act',
  'intimidate_act',
  'aid_another',
  'ready_action',
  'weakness_analyze',
  'total_defense',
  'stealth_act',
  'move_distance',
  'jump_act',
  'secondary_move',
  'draw_weapon',
  'reload_weapon',
  'pickup_item',
  'stand_up_prone',
  'clear_dirty_trick',
  'charge',
  'coup_de_grace',
  'five_foot_step',
  'fly_toggle_act',
  'lucky_find',
  'quick_reload_free',
  'go_to_paris_free',
  'desperate_gamble_free',
  'self_harm_free',
  'martial_flexibility_move',
  'drop_ally',
  'animal_drop_item',
]);


const MONSTER_COMMON_PRIORITY_IDS = new Set([
  'combat_maneuver',
  'charge',
  'coup_de_grace',
  'move_distance',
  'jump_act',
  'secondary_move',
  'stand_up_prone',
  'five_foot_step',
  'fly_toggle_act',
  'ready_action',
  'total_defense',
  'stealth_act',
  'spot_hidden_act',
  'listen_act',
  'intimidate_act',
  'reload_weapon',
]);

const MELEE_OR_ATTACK_IDS = new Set([
  'melee_attack',
  'charge',
  'coup_de_grace',
]);

type InlineConfirmState =
  | { type: 'dying_rupture'; action: ComputedActionMeta }
  | { type: 'reaction_outcome'; action: ComputedActionMeta }
  | { type: 'paris_choice'; action: ComputedActionMeta }
  | { type: 'ranged_weapon_pick'; action: ComputedActionMeta }
  | { type: 'melee_attack_pick'; action: ComputedActionMeta }
  | { type: 'throw_pick'; action: ComputedActionMeta }
  | { type: 'maneuver_pick'; action: ComputedActionMeta }
  | { type: 'speak_pick'; action: ComputedActionMeta }
  | { type: 'aoo_pick'; action: ComputedActionMeta }
  | { type: 'pickup_or_lucky'; action: ComputedActionMeta; mode: 'pickup' | 'lucky' }
  | { type: 'support_pick'; action: ComputedActionMeta; kind: 'first_aid' | 'psychoanalysis' | 'aid_another' }
  | { type: 'intimidate_pick'; action: ComputedActionMeta }
  | { type: 'draw_weapon_pick'; action: ComputedActionMeta }
  | { type: 'ready_pick'; action: ComputedActionMeta }
  | { type: 'animal_cmd_pick'; action: ComputedActionMeta; mode: 'basic' | 'special' }
  | { type: 'monster_weapon_pick'; weapon: WeaponProfile; action: ComputedActionMeta }
  | { type: 'monster_red_circle_pick' }
  | { type: 'carry_pick'; action: ComputedActionMeta; mode: CarryMode }
  | { type: 'tactical_swap_pick'; action: ComputedActionMeta }
  | { type: 'stealth_pick'; action: ComputedActionMeta }
  | { type: 'suppressive_pick'; action: ComputedActionMeta }
  | { type: 'escape_fire_pick'; action: ComputedActionMeta }
  | { type: 'complex_skill_pick'; action: ComputedActionMeta }
  | null;

type DirtyTrickStatus = 'blinded' | 'dazzled' | 'deafened' | 'entangled' | 'shaken' | 'sickened';
type ManeuverKind =
  | 'bull_rush'
  | 'overrun'
  | 'trip'
  | 'disarm'
  | 'grapple'
  | 'pin'
  | 'dirty_trick'
  | 'feint'
  | 'escape_grapple';

const DIRTY_TRICK_OPTIONS: Array<{ id: DirtyTrickStatus; label: string }> = [
  { id: 'blinded', label: '目盲' },
  { id: 'dazzled', label: '目眩' },
  { id: 'deafened', label: '耳聋' },
  { id: 'entangled', label: '纠缠' },
  { id: 'shaken', label: '战栗' },
  { id: 'sickened', label: '不适' },
];

function isFirearmWeapon(w: WeaponProfile): boolean {
  return (
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug'
  );
}

function hasFeatByKeyword(feats: readonly string[] | undefined, keywords: string[]): boolean {
  if (!feats || feats.length === 0) return false;
  return feats.some((id) => keywords.some((kw) => id.toLowerCase().includes(kw)));
}

function isUnarmedWeapon(w: WeaponProfile): boolean {
  const n = w.name.toLowerCase();
  return n.includes('徒手') || n.includes('拳') || n.includes('撕咬') || w.id.includes('brawl');
}

export function BottomActionBar() {
  const {
    obrReady,
    playerRole,
    simulatePcView,
    claimedCharIds,
    claimChar,
    activeToolId,
    selection,
    roster,
    combat,
    sceneTokens,
    sceneDestructibles,
    gridDpi,
    initObrListeners,
    sceneEnv,
    sceneDroppedWeapons,
    bestiary, } = useExtensionStore();

  const [sfxMuted, setSfxMutedState] = useState<boolean>(isSfxMuted);
  const [crossFloorVisionOn, setCrossFloorVisionOn] = useState<boolean>(isCrossFloorVisionEnabled);
  const [uiScalePref, setUiScalePrefState] = useState<UiScalePref>(() => getUiScalePref());
  const [uiScale, setUiScaleState] = useState<number>(() => getEffectiveUiScale());
  useEffect(() => {
    try {
      localStorage.setItem('mzb_bottom_hud_alive', '1');
    } catch {
      // ignore
    }
    const clearAlive = () => {
      try {
        localStorage.removeItem('mzb_bottom_hud_alive');
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', clearAlive);
    const unsub = subscribeUiScaleChanges((s, p) => {
      setUiScaleState(s);
      setUiScalePrefState(p);
      void syncBottomHudPopoverSize();
    });
    if (OBR.isAvailable) {
      OBR.onReady(() => {
        void refreshUiScaleFromViewport().then((s) => {
          setUiScaleState(s);
          void syncBottomHudPopoverSize();
        });
      });
    }
    return () => {
      window.removeEventListener('beforeunload', clearAlive);
      clearAlive();
      unsub();
    };
  }, []);
  const [hotbarTab, setHotbarTab] = useState<HotbarTab>('common');
  const [confirmState, setConfirmState] = useState<InlineConfirmState>(null);
  const [attackTargetId, setAttackTargetId] = useState<string>('');
  const [toolBypassHardness, setToolBypassHardness] = useState<boolean>(false);
  const [strayCoverId, setStrayCoverId] = useState<string>('');
  const [breakMod, setBreakMod] = useState<'none' | 'crowbar' | 'barred'>('none');
  const [supportTargetId, setSupportTargetId] = useState<string>('');
  const [rollDmgOnAttack, setRollDmgOnAttack] = useState<boolean>(true);
  const [useRangedCoreWeakness, setUseRangedCoreWeakness] = useState(true);
  const [useFightingDefensively, setUseFightingDefensively] = useState(false);
  const [stealthPace, setStealthPace] = useState<'half' | 'full'>('half');
  const [stealthBonus, setStealthBonus] = useState<number>(0);
  const [stealthPenalty, setStealthPenalty] = useState<number>(0);
  const [maneuverSucceeded, setManeuverSucceeded] = useState<boolean>(true);
  const [dirtyTrickStatus, setDirtyTrickStatus] = useState<DirtyTrickStatus>('blinded');
  const [customThrowName, setCustomThrowName] = useState('投掷道具/石块');
  const [customThrowDmg, setCustomThrowDmg] = useState('1d6');

  const [newTempCat, setNewTempCat] = useState<TempWeaponCategory>('heavy_blunt');
  const [newTempName, setNewTempName] = useState('');
  const [newTempDmg, setNewTempDmg] = useState(TEMP_WEAPON_CATEGORIES.heavy_blunt.defaultDamage);
  const [busy, setBusy] = useState(false);
  const [stickyTokenId, setStickyTokenId] = useState<string | null>(null);
  const [pinnedTokenId, setPinnedTokenId] = useState<string | null>(null);
  const [pendingAoOTrigger, setPendingAoOTrigger] = useState<{
    provokerId: string;
    provokerName: string;
    attackerIds: string[];
    reason: string;
  } | null>(null);
  const [psychoModDice, setPsychoModDice] = useState<-1 | 0 | 1>(0);
  const [firstAidModDice, setFirstAidModDice] = useState<-1 | 0 | 1>(0);
  const [controlledAnimalId, setControlledAnimalId] = useState<string | null>(null);
  const [readyTemplate, setReadyTemplate] = useState<'brace_charge' | 'watch_cell' | 'door_peek' | 'interrupt_action' | 'block_move' | 'custom'>('brace_charge');
  const [readyWatchTargetId, setReadyWatchTargetId] = useState<string>('');
  const [readyWatchTriggerKind, setReadyWatchTriggerKind] = useState<'enter_los' | 'enter_cell' | 'move' | 'action' | 'stand_up' | 'ally_hurt' | 'any'>('enter_los');
  const [readyWatchRadius, setReadyWatchRadius] = useState<0 | 1>(0);
  const [readyWeaponId, setReadyWeaponId] = useState<string>('');
  const [animalCmdTargetId, setAnimalCmdTargetId] = useState<string>('');
  const [animalBasicSub, setAnimalBasicSub] = useState<BasicAnimalSubOrder>('attack');
  const [animalSpecialSub, setAnimalSpecialSub] = useState<SpecialAnimalSubOrder>('special_mythos');
  const [animalOrderFocusId, setAnimalOrderFocusId] = useState<string>('');
  const [animalManeuverFocus, setAnimalManeuverFocus] = useState<'trip' | 'grapple'>('trip');
  const [animalUseWhistle, setAnimalUseWhistle] = useState<boolean>(false);
  const [animalExtraBonus, setAnimalExtraBonus] = useState<number>(0);
  const [animalExtraPenalty, setAnimalExtraPenalty] = useState<number>(0);
  const [escapeStatKind, setEscapeStatKind] = useState<'dex' | 'str'>('dex');
  const [escapeDropProneRoll, setEscapeDropProneRoll] = useState<boolean>(true);
  const [complexSkillKey, setComplexSkillKey] = useState<SkillKey>('mech_repair');
  const [complexModDice, setComplexModDice] = useState<-2 | -1 | 0 | 1 | 2>(0);
  const [repairTempWeaponId, setRepairTempWeaponId] = useState<string>('');
  const [carryTargetId, setCarryTargetId] = useState<string>('');
  const [carryAssist, setCarryAssist] = useState<boolean>(false);
  const [carryBonus, setCarryBonus] = useState<number>(0);
  const [carryPenalty, setCarryPenalty] = useState<number>(0);
  const [pendingChargeAfterBrace, setPendingChargeAfterBrace] = useState<{
    action: ComputedActionMeta;
    targetId: string;
    targetLabel: string;
    weaponName?: string;
    weaponId?: string;
    damageExpr?: string;
    tempWeaponId?: string;
    tempMode?: 'normal' | 'full_power' | 'shatter';
  } | null>(null);
  const [pendingPostAoOAttack, setPendingPostAoOAttack] = useState<{
    eventId: string;
    defenderTokenId: string;
    defenderCharId: string;
    params: Record<string, string>;
    label: string;
  } | null>(null);

  const isGm = playerRole === 'GM' && !simulatePcView;
  const isMoveToolActive = activeToolId === TACTICAL_MOVE_TOOL_ID;
  const isConeToolActive = activeToolId === SHOTGUN_CONE_TOOL_ID;
  const isJumpToolActive = activeToolId === TACTICAL_JUMP_TOOL_ID;
  const isCircleOrWatchActive = activeToolId === AOE_CIRCLE_TOOL_ID;

  useEffect(() => {
    if (!isJumpToolActive && !isMoveToolActive && !isConeToolActive && !isCircleOrWatchActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      e.preventDefault();
      if (isJumpToolActive) {
        void exitTacticalJumpTool('已退出跳跃模式');
      } else if (isConeToolActive) {
        void exitShotgunConeTool();
      } else if (isCircleOrWatchActive) {
        void exitReadyWatchZoneTool('已取消地图瞄准');
      } else if (isMoveToolActive) {
        void exitTacticalMoveTool();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isJumpToolActive, isMoveToolActive, isConeToolActive, isCircleOrWatchActive]);

  const activeTurnTokForBlock = combat.active && combat.entries[combat.activeIndex]
    ? sceneTokens[combat.entries[combat.activeIndex].tokenId]
    : undefined;
  const activeBlockSwap = useMemo(
    () =>
      getActiveBlockSwapCandidates({
        combat,
        activeTokenState: activeTurnTokForBlock?.state,
        isGm,
        sceneTokens,
      }),
    [combat, activeTurnTokForBlock?.state, isGm, sceneTokens]
  );


  useEffect(() => {
    document.documentElement.classList.add('hud-transparent');
    document.body.classList.add('hud-transparent');
    const unsub = initObrListeners();
    return () => {
      document.documentElement.classList.remove('hud-transparent');
      document.body.classList.remove('hud-transparent');
      unsub();
    };
  }, [initObrListeners]);

  const [queuedClippyActionId, setQueuedClippyActionId] = useState<string | null>(null);
  const [crossFloorMode, setCrossFloorMode] = useState<'auto' | 'on' | 'off'>('auto');
  const [crossFloorCustomDist, setCrossFloorCustomDist] = useState<number | null>(null);
  const [crossFloorHighBonusOverride, setCrossFloorHighBonusOverride] = useState<boolean | null>(null);

  const activeTurnEntry =
    combat.active && combat.entries[combat.activeIndex]
      ? combat.entries[combat.activeIndex]
      : undefined;

  const selectedTracked = selection.length > 0 ? sceneTokens[selection[0]] : undefined;
  const activeTurnTracked = activeTurnEntry ? sceneTokens[activeTurnEntry.tokenId] : undefined;

  const selectedTrackedId = selectedTracked?.id;
  useEffect(() => {
    if (selectedTrackedId) {
      setStickyTokenId(selectedTrackedId);
    }
  }, [selectedTrackedId]);

  useEffect(() => {
    if (combat.active && activeTurnEntry?.tokenId) {
      setStickyTokenId(null);
      setControlledAnimalId(null);
    }
  }, [combat.active, activeTurnEntry?.tokenId]);

  useEffect(() => {
    if (stickyTokenId && !sceneTokens[stickyTokenId]) {
      setStickyTokenId(null);
    }
    if (pinnedTokenId && !sceneTokens[pinnedTokenId]) {
      setPinnedTokenId(null);
    }
  }, [sceneTokens, stickyTokenId, pinnedTokenId]);

  const pinnedTracked = pinnedTokenId ? sceneTokens[pinnedTokenId] : undefined;
  const stickyTracked = stickyTokenId ? sceneTokens[stickyTokenId] : undefined;

  const isMyTurn = Boolean(
    !isGm &&
      combat.active &&
      activeTurnTracked &&
      activeTurnTracked.state.faction !== 'enemy' &&
      claimedCharIds.includes(activeTurnTracked.state.charId)
  );

  const myClaimedTokenOnScene = useMemo(() => {
    if (isGm || claimedCharIds.length === 0) return undefined;
    if (selectedTracked && claimedCharIds.includes(selectedTracked.state.charId)) {
      return selectedTracked;
    }
    if (stickyTracked && claimedCharIds.includes(stickyTracked.state.charId)) {
      return stickyTracked;
    }
    // 优先匹配已加入先攻表的现役棋子，防止回退绑定到同场景备用地图(如 WSHP 1F)的同名旧棋子
    const entryTokenIds = new Set(combat.entries.map((e) => e.tokenId));
    const inCombatMatch = Object.values(sceneTokens).find(
      (t) => entryTokenIds.has(t.id) && claimedCharIds.includes(t.state.charId)
    );
    if (inCombatMatch) return inCombatMatch;
    return Object.values(sceneTokens).find((t) => claimedCharIds.includes(t.state.charId));
  }, [isGm, claimedCharIds, selectedTracked, stickyTracked, sceneTokens, combat.entries]);

  const isOffTurnPlMode = Boolean(!isGm && !isMyTurn && myClaimedTokenOnScene);

  const baseOwnerToken = isGm
    ? combat.active
      ? pinnedTracked ?? activeTurnTracked ?? selectedTracked ?? stickyTracked
      : pinnedTracked ?? selectedTracked ?? stickyTracked ?? activeTurnTracked
    : isMyTurn
    ? activeTurnTracked
    : myClaimedTokenOnScene;

  const ownerCharIdForPets = useMemo(() => {
    if (!baseOwnerToken) return undefined;
    const bp = roster.characters[baseOwnerToken.state.charId];
    if (bp?.kind === 'animal') return getAnimalOwnerCharId(bp);
    return baseOwnerToken.state.charId;
  }, [baseOwnerToken, roster.characters]);

  const ownerTokenOnScene = useMemo(() => {
    if (!ownerCharIdForPets) return undefined;
    const entryTokenIds = new Set(combat.entries.map((e) => e.tokenId));
    return (
      Object.values(sceneTokens).find(
        (t) => entryTokenIds.has(t.id) && t.state.charId === ownerCharIdForPets
      ) ?? Object.values(sceneTokens).find((t) => t.state.charId === ownerCharIdForPets)
    );
  }, [ownerCharIdForPets, sceneTokens, combat.entries]);

  const ownedAnimalTokens = useMemo(() => {
    if (!ownerCharIdForPets) return [];
    const anchorPos = baseOwnerToken?.position ?? ownerTokenOnScene?.position;
    const bestByCharId = new Map<string, { tok: (typeof sceneTokens)[string]; dist: number }>();
    for (const t of Object.values(sceneTokens)) {
      const p = roster.characters[t.state.charId];
      if (!(p?.kind === 'animal' && getAnimalOwnerCharId(p) === ownerCharIdForPets)) continue;
      const dist = anchorPos
        ? Math.hypot(t.position.x - anchorPos.x, t.position.y - anchorPos.y)
        : 0;
      const prev = bestByCharId.get(t.state.charId);
      if (!prev || dist < prev.dist) {
        bestByCharId.set(t.state.charId, { tok: t, dist });
      }
    }
    return Array.from(bestByCharId.values()).map((x) => x.tok);
  }, [ownerCharIdForPets, sceneTokens, roster.characters, baseOwnerToken?.position, ownerTokenOnScene?.position]);

  const controlledAnimalTracked =
    controlledAnimalId && sceneTokens[controlledAnimalId]
      ? sceneTokens[controlledAnimalId]
      : undefined;

  const canControlSwitchedAnimal = Boolean(
    controlledAnimalTracked &&
      (isGm ||
        (isMyTurn &&
          ownedAnimalTokens.some((a) => a.id === controlledAnimalTracked.id) &&
          controlledAnimalTracked.state.animalOrder?.active))
  );

  const targetToken = canControlSwitchedAnimal ? controlledAnimalTracked : baseOwnerToken;

  const isPinnedCurrent = Boolean(
    isGm && targetToken && pinnedTokenId === targetToken.id
  );

  const isViewingActiveTurn = Boolean(
    targetToken && activeTurnEntry && targetToken.id === activeTurnEntry.tokenId
  );

  const canEndTurn = Boolean(combat.active && !busy && (isGm || isMyTurn));

  const profile = targetToken ? roster.characters[targetToken.state.charId] : undefined;
  const displayName = profile?.name ?? targetToken?.name ?? '未绑定棋子';

  const fallbackTurnTok = activeTurnEntry ? sceneTokens[activeTurnEntry.tokenId] : undefined;
  const resolvedTurnTok = activeTurnTracked ?? fallbackTurnTok;
  const activeTurnName = resolvedTurnTok
    ? resolvedTurnTok.state.customName ??
      roster.characters[resolvedTurnTok.state.charId]?.name ??
      resolvedTurnTok.name
    : activeTurnEntry
    ? '当前单位'
    : '未知单位';

  const allRegularWeapons = useMemo(
    () => getAllRegularWeapons(targetToken?.state, profile),
    [targetToken?.state, profile]
  );

  const carriedFirearms = useMemo(
    () => allRegularWeapons.filter(isFirearmWeapon),
    [allRegularWeapons]
  );

  const oneHandedFirearms = useMemo(
    () => carriedFirearms.filter(isOneHandedFirearm),
    [carriedFirearms]
  );

  const dualWieldGuns = useMemo(
    () => getDualWieldedFirearms(targetToken?.state, profile),
    [targetToken?.state, profile]
  );

  const dualWieldLoaded = useMemo(() => {
    if (!dualWieldGuns || !targetToken) return false;
    const isGunReady = (w: WeaponProfile) => {
      const ws = targetToken.state.weaponStates[w.id];
      if (ws?.jammed || ws?.dropped || ws?.thrown) return false;
      const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
      return typeof ammo === 'number' ? ammo > 0 : true;
    };
    return isGunReady(dualWieldGuns.primary) && isGunReady(dualWieldGuns.secondary);
  }, [dualWieldGuns, targetToken]);

  const carriedMeleeWeapons = useMemo(
    () => allRegularWeapons.filter((w) => !isFirearmWeapon(w)),
    [allRegularWeapons]
  );

  const nearbyDroppedWeapons = useMemo(() => {
    if (!targetToken) return { inReach: [] as Array<{ item: (typeof sceneDroppedWeapons)[string]; distGrids: number }>, nearHint: 0 };
    const safeDpi = Math.max(10, gridDpi);
    const inReach: Array<{ item: (typeof sceneDroppedWeapons)[string]; distGrids: number }> = [];
    let nearHint = 0;
    for (const drop of Object.values(sceneDroppedWeapons)) {
      const dx = Math.abs(targetToken.position.x - drop.position.x) / safeDpi;
      const dy = Math.abs(targetToken.position.y - drop.position.y) / safeDpi;
      const distGrids = Math.round(Math.max(dx, dy));
      if (Math.max(dx, dy) <= 1.45) {
        inReach.push({ item: drop, distGrids });
      } else if (Math.max(dx, dy) <= 3.45) {
        nearHint += 1;
      }
    }
    inReach.sort((a, b) => a.distGrids - b.distGrids);
    return { inReach, nearHint };
  }, [targetToken, sceneDroppedWeapons, gridDpi]);

  const throwableRegularWeapons = useMemo(
    () => carriedMeleeWeapons.filter((w) => !isUnarmedWeapon(w)),
    [carriedMeleeWeapons]
  );

  const thrownRegularWeapons = useMemo(() => {
    if (!targetToken) return [];
    const onMapIds = new Set(
      Object.values(sceneDroppedWeapons)
        .filter((d) => d.meta.originTokenId === targetToken.id)
        .map((d) => d.meta.originWeaponId)
    );
    return allRegularWeapons.filter((w) => {
      const ws = targetToken.state.weaponStates[w.id];
      return Boolean(ws?.thrown || ws?.dropped) && !onMapIds.has(w.id);
    });
  }, [targetToken, allRegularWeapons, sceneDroppedWeapons]);

  const tempWeapons: TempWeaponInstance[] = useMemo(
    () => targetToken?.state.tempWeapons ?? [],
    [targetToken?.state.tempWeapons]
  );

  const sanitizeDestructibleLabel = (raw: string): string => {
    if (isGm) return raw;
    // 对 PL 剥离括号内的机制/攻略提示（如「后院加压水泵(打爆断水管10尺借机+生积水灭炭炉火)」->「后院加压水泵」）
    const cleaned = raw.replace(/[（(][^）)]*(?:打爆|借机|灭|失手|看破|锁帧|再生|弱点|反光|生积水|蒸汽)[^）)]*[）)]/g, '').trim();
    return cleaned || raw;
  };

  const attackableTargets = useMemo(() => {
    if (!targetToken) return [];
    const hiddenEntryIds = new Set(
      combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
    );
    const activeEntryIds = new Set(combat.entries.map((e) => e.tokenId));
    const filterByActive = combat.active && activeEntryIds.size > 0;
    const sp = targetToken.position;
    return Object.values(sceneTokens)
      .filter((t) => {
        if (t.id === targetToken.id) return false;
        // 对 PL 严格过滤未唤醒隐匿静物，彻底消除下拉框剧透
        if (!isGm && (t.state.hiddenFromPlayers || hiddenEntryIds.has(t.id))) {
          return false;
        }
        // 开战时过滤未入先攻的远端备用地图冗余棋子（如 WSHP 1F 备用同名棋子）
        if (filterByActive && !activeEntryIds.has(t.id)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aOpp = a.state.faction !== targetToken.state.faction ? 0 : 1;
        const bOpp = b.state.faction !== targetToken.state.faction ? 0 : 1;
        if (aOpp !== bOpp) return aOpp - bOpp;
        const cfA = assessCrossFloorShot({
          attackerPos: sp,
          targetPos: a.position,
          dpi: gridDpi || 150,
          floorZones: sceneEnv.floorZones,
          floorLinks: sceneEnv.floorLinks,
        });
        const cfB = assessCrossFloorShot({
          attackerPos: sp,
          targetPos: b.position,
          dpi: gridDpi || 150,
          floorZones: sceneEnv.floorZones,
          floorLinks: sceneEnv.floorLinks,
        });
        const da = cfA?.isCrossFloor
          ? cfA.estimatedDistanceGrids * Math.max(10, gridDpi || 150)
          : Math.hypot(a.position.x - sp.x, a.position.y - sp.y);
        const db = cfB?.isCrossFloor
          ? cfB.estimatedDistanceGrids * Math.max(10, gridDpi || 150)
          : Math.hypot(b.position.x - sp.x, b.position.y - sp.y);
        return da - db;
      });
  }, [targetToken, sceneTokens, combat.active, combat.entries, isGm, gridDpi, sceneEnv.floorZones, sceneEnv.floorLinks]);

  const activeDestructibles = useMemo(() => {
    const list = Object.values(sceneDestructibles).filter(
      (d) => !d.destructible.destroyed && d.destructible.hp > 0
    );
    if (!targetToken) return list;
    const sp = targetToken.position;
    return list.sort((a, b) => {
      const da = Math.hypot(a.position.x - sp.x, a.position.y - sp.y);
      const db = Math.hypot(b.position.x - sp.x, b.position.y - sp.y);
      return da - db;
    });
  }, [sceneDestructibles, targetToken]);

  const selectedDestructible = attackTargetId ? sceneDestructibles[attackTargetId] : undefined;

  useEffect(() => {
    if (confirmState !== null) return;
    const validToken = attackableTargets.some((t) => t.id === attackTargetId);
    const validDestr = activeDestructibles.some((d) => d.id === attackTargetId);
    if (!validToken && !validDestr) {
      if (attackableTargets.length > 0) {
        setAttackTargetId(attackableTargets[0].id);
      } else if (activeDestructibles.length > 0) {
        setAttackTargetId(activeDestructibles[0].id);
      }
    }
  }, [attackableTargets, activeDestructibles, attackTargetId, confirmState]);

  // 自动吸附受击单位 1.8 格内最近的掩体作为流弹磨血默认选项
  useEffect(() => {
    const defenderTok = attackTargetId ? sceneTokens[attackTargetId] : undefined;
    if (!defenderTok || activeDestructibles.length === 0) {
      setStrayCoverId('');
      return;
    }
    const dpi = Math.max(40, gridDpi || 150);
    let nearestId = '';
    let nearestDist = dpi * 1.85;
    for (const d of activeDestructibles) {
      const dist = Math.hypot(
        d.position.x - defenderTok.position.x,
        d.position.y - defenderTok.position.y
      );
      if (dist <= nearestDist) {
        nearestDist = dist;
        nearestId = d.id;
      }
    }
    setStrayCoverId(nearestId);
  }, [attackTargetId, sceneTokens, activeDestructibles, gridDpi]);

  const supportableTargets = useMemo(() => {
    if (!targetToken) return [];
    const selfPos = targetToken.position;
    return Object.values(sceneTokens)
      .filter((t) => t.state.faction === targetToken.state.faction)
      .sort((a, b) => {
        if (a.id === targetToken.id) return 1;
        if (b.id === targetToken.id) return -1;
        const da = Math.hypot(a.position.x - selfPos.x, a.position.y - selfPos.y);
        const db = Math.hypot(b.position.x - selfPos.x, b.position.y - selfPos.y);
        return da - db;
      });
  }, [targetToken, sceneTokens]);

  useEffect(() => {
    if (confirmState?.type === 'support_pick') return;
    if (
      supportableTargets.length > 0 &&
      !supportableTargets.some((t) => t.id === supportTargetId)
    ) {
      setSupportTargetId(supportableTargets[0].id);
    }
  }, [supportableTargets, supportTargetId, confirmState?.type]);

  const carryableAllies = useMemo(() => {
    if (!targetToken) return [];
    const selfSize = profile?.sizeGrids ?? 1;
    return Object.values(sceneTokens)
      .filter((t) => {
        if (t.id === targetToken.id) return false;
        if (t.state.faction !== targetToken.state.faction) return false;
        const p = roster.characters[t.state.charId];
        if (p?.kind === 'animal') return false;
        return isEligibleCarryTarget(t.state);
      })
      .map((t) => {
        const p = roster.characters[t.state.charId];
        const reach = evaluateTargetActionReach({
          mode: 'melee',
          maxRangeGrids: 1,
          attackerPos: targetToken.position,
          targetPos: t.position,
          dpi: gridDpi || 150,
          attackerSizeGrids: selfSize,
          targetSizeGrids: p?.sizeGrids ?? 1,
          floorZones: sceneEnv.floorZones,
          floorLinks: sceneEnv.floorLinks,
          walls: sceneEnv.walls,
        });
        return {
          token: t,
          profile: p,
          name: t.state.customName ?? p?.name ?? t.name,
          siz: p?.stats.siz ?? 55,
          distGrids: reach.distanceGrids,
          isCrossFloor: reach.isCrossFloor,
          reachReason: reach.reason,
          inRange: reach.reachable,
        };
      })
      .sort((a, b) => {
        if (a.inRange !== b.inRange) return a.inRange ? -1 : 1;
        return a.distGrids - b.distGrids;
      });
  }, [
    targetToken,
    profile?.sizeGrids,
    sceneTokens,
    roster.characters,
    gridDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
  ]);
  const hasCarryableAdjacentAlly = useMemo(() => carryableAllies.some((a) => a.inRange), [carryableAllies]);

  const threateningEnemies = useMemo(() => {
    if (!targetToken) return [];
    const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = geos.find((g) => g.id === targetToken.id);
    if (!selfGeo) return [];
    const list: Array<{ id: string; name: string; charId: string }> = [];
    for (const enemy of geos) {
      if (enemy.id === selfGeo.id || enemy.faction === selfGeo.faction) continue;
      const tok = sceneTokens[enemy.id];
      if (!tok || tok.state.hp <= 0) continue;
      const incapacitated = tok.state.statuses.some(
        (st) =>
          st.id === 'dying' ||
          st.id === 'helpless' ||
          st.id === 'paralyzed' ||
          st.id === 'dazed'
      );
      if (
        incapacitated ||
        isTokenFlatFooted(tok.state) ||
        isTotalDefenseBlockingOffenseReaction(tok.state)
      ) {
        continue;
      }
      if (doesThreatenToken(enemy, selfGeo) || selfGeo.cells.some((c) => doesThreatenCell(enemy, c))) {
        list.push({ id: enemy.id, name: enemy.name, charId: tok.state.charId });
      }
    }
    return list;
  }, [targetToken, sceneTokens, roster, gridDpi]);

  const nearbyAllies = useMemo(() => {
    if (!targetToken) return 0;
    return countNearbyHumanAllies(targetToken.id, sceneTokens, roster, gridDpi);
  }, [targetToken, sceneTokens, roster, gridDpi]);

  const tacticalGeoBundle = useMemo(() => {
    const empty = {
      allGeos: [] as ReturnType<typeof buildTokenGeoList>,
      selfGeo: undefined as ReturnType<typeof buildTokenGeoList>[number] | undefined,
      tokenDistMap: {} as Record<string, number>,
      tokenPointBlankMap: {} as Record<string, boolean>,
      destrDistMap: {} as Record<string, number>,
      meleeReachGrids: 1,
      selectedTactical: null as ReturnType<typeof computeUnifiedTacticalModifiers> | null,
    };
    if (!targetToken) return empty;
    const allGeos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = allGeos.find((g) => g.id === targetToken.id);
    if (!selfGeo) return empty;
    const sharedFeat = Boolean(combat.sharedTeamFeat);
    const tokenDistMap: Record<string, number> = {};
    const tokenPointBlankMap: Record<string, boolean> = {};
    for (const g of allGeos) {
      if (g.id === selfGeo.id) continue;
      tokenDistMap[g.id] = tokenGridDistance(selfGeo, g);
      const rel = analyzeTacticalRelation(selfGeo, g, allGeos, sharedFeat);
      tokenPointBlankMap[g.id] = rel.isPointBlank;
    }
    const destrDistMap: Record<string, number> = {};
    const safeDpi = Math.max(10, gridDpi);
    for (const d of activeDestructibles) {
      const dx = Math.abs(selfGeo.gx - d.position.x / safeDpi);
      const dy = Math.abs(selfGeo.gy - d.position.y / safeDpi);
      destrDistMap[d.id] = Math.max(1, Math.round(Math.max(dx, dy)));
    }
    const hasReachWeapon =
      carriedMeleeWeapons.some(
        (w) =>
          w.category === 'melee_reach' &&
          w.baseRangeGrids >= 2 &&
          !Boolean((targetToken.state.weaponStates[w.id] as Record<string, unknown> | undefined)?.thrown)
      ) || tempWeapons.some((tw) => tw.category === 'long_reach');
    const meleeReachGrids = (profile?.sizeGrids ?? 1) >= 2 || hasReachWeapon ? 2 : 1;

    const targetGeo = attackTargetId ? allGeos.find((g) => g.id === attackTargetId) : undefined;
    const selectedTactical = targetGeo
      ? computeUnifiedTacticalModifiers({
          attackerGeo: selfGeo,
          targetGeo,
          allGeos,
          sceneEnv,
          ambientLight: combat.ambientLight,
          gridDpi,
          sharedTeamFeat: sharedFeat,
        })
      : null;

    return {
      allGeos,
      selfGeo,
      tokenDistMap,
      tokenPointBlankMap,
      destrDistMap,
      meleeReachGrids,
      selectedTactical,
    };
  }, [
    targetToken,
    sceneTokens,
    roster,
    gridDpi,
    combat.sharedTeamFeat,
    combat.ambientLight,
    sceneEnv,
    activeDestructibles,
    carriedMeleeWeapons,
    tempWeapons,
    profile?.sizeGrids,
    attackTargetId,
  ]);

  const selectedTargetDist: number | null = useMemo(() => {
    if (!attackTargetId) return null;
    if (typeof tacticalGeoBundle.tokenDistMap[attackTargetId] === 'number') {
      return tacticalGeoBundle.tokenDistMap[attackTargetId];
    }
    if (typeof tacticalGeoBundle.destrDistMap[attackTargetId] === 'number') {
      return tacticalGeoBundle.destrDistMap[attackTargetId];
    }
    return null;
  }, [attackTargetId, tacticalGeoBundle]);

  const crossFloorInfo = useMemo(() => {
    if (!targetToken || !attackTargetId) return null;
    const tPos =
      sceneTokens[attackTargetId]?.position ?? sceneDestructibles[attackTargetId]?.position;
    if (!tPos) return null;
    return assessCrossFloorShot({
      attackerPos: targetToken.position,
      targetPos: tPos,
      dpi: gridDpi,
      floorZones: sceneEnv.floorZones,
      floorLinks: sceneEnv.floorLinks,
    });
  }, [targetToken, attackTargetId, sceneTokens, sceneDestructibles, gridDpi, sceneEnv.floorZones, sceneEnv.floorLinks]);

  useEffect(() => {
    setCrossFloorMode('auto');
    setCrossFloorCustomDist(null);
    setCrossFloorHighBonusOverride(null);
  }, [attackTargetId, targetToken?.id]);

  const isCrossFloorActive =
    crossFloorMode === 'on' || (crossFloorMode === 'auto' && Boolean(crossFloorInfo?.isCrossFloor));
  const effectiveRangedDist: number | null = isCrossFloorActive
    ? Math.max(1, crossFloorCustomDist ?? crossFloorInfo?.estimatedDistanceGrids ?? 6)
    : selectedTargetDist;
  const crossFloorHighBonusActive =
    isCrossFloorActive &&
    (crossFloorHighBonusOverride ?? Boolean(crossFloorInfo?.isHighToLow));

  const activeFlankNotes = useMemo(() => {
    if (!targetToken) return [];
    const allGeos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = allGeos.find((g) => g.id === targetToken.id);
    if (!selfGeo) return [];
    const hits: string[] = [];
    for (const enemy of allGeos) {
      if (enemy.id === selfGeo.id || enemy.faction === selfGeo.faction) continue;
      const res = detectFlanking(selfGeo, enemy, allGeos);
      if (res.flanked) {
        hits.push(`${enemy.name}(与${res.allyNames.join('/')})`);
      }
    }
    return hits;
  }, [targetToken, sceneTokens, roster, gridDpi]);

  const actionContext = useMemo<ActionContextualChecks | undefined>(() => {
    if (!targetToken) return undefined;
    const allGeos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = allGeos.find((g) => g.id === targetToken.id);
    const sharedFeat = Boolean(combat.sharedTeamFeat);

    const hasFirearm = carriedFirearms.length > 0;
    const hasLoadedFirearm = carriedFirearms.some((w) => {
      const ws = targetToken.state.weaponStates[w.id];
      if (ws?.jammed) return false;
      if (typeof w.maxAmmo !== 'number') return true;
      const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
      return ammo > 0;
    });
    const hasReloadableFirearm = carriedFirearms.some(
      (w) =>
        typeof w.maxAmmo === 'number' ||
        Boolean(targetToken.state.weaponStates[w.id]?.jammed)
    );
    const needsReload = carriedFirearms.some((w) => {
      const ws = targetToken.state.weaponStates[w.id];
      if (ws?.jammed) return true;
      if (typeof w.maxAmmo !== 'number') return false;
      const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
      return ammo < w.maxAmmo;
    });

    const hasReachWeapon =
      carriedMeleeWeapons.some(
        (w) =>
          w.category === 'melee_reach' &&
          w.baseRangeGrids >= 2 &&
          !Boolean((targetToken.state.weaponStates[w.id] as Record<string, unknown> | undefined)?.thrown)
      ) || tempWeapons.some((tw) => tw.category === 'long_reach');
    const meleeReachGrids = (profile?.sizeGrids ?? 1) >= 2 || hasReachWeapon ? 2 : 1;

    const isUncalmedMadness = Boolean(
      targetToken.state.anomalyId && !targetToken.state.madnessCalmed
    );

    let hasPointBlankTarget = false;
    let hasMeleeTarget = false;
    let hasHelplessMeleeTarget = false;
    let hasFirstAidTarget =
      targetToken.state.hp < targetToken.state.maxHp ||
      targetToken.state.statuses.some(
        (s) => s.id === 'bleeding' || s.id === 'arterial_bleeding' || s.id === 'dying'
      );
    let hasPsychoTarget = false;
    let hasAdjacentAlly = false;
    let hasNearbyAlly30ft = false;

    if (selfGeo) {
      for (const otherGeo of allGeos) {
        if (otherGeo.id === selfGeo.id) continue;
        const otherTok = sceneTokens[otherGeo.id];
        if (!otherTok) continue;
        const rel = analyzeTacticalRelation(selfGeo, otherGeo, allGeos, sharedFeat);
        const isHostile = otherGeo.faction !== selfGeo.faction;
        const isSameFaction = otherGeo.faction === selfGeo.faction;

        if (isHostile || isUncalmedMadness) {
          if (rel.isPointBlank) hasPointBlankTarget = true;
          if (rel.distanceGrids <= meleeReachGrids) {
            hasMeleeTarget = true;
            if (otherTok.state.statuses.some((s) => s.id === 'helpless')) {
              hasHelplessMeleeTarget = true;
            }
          }
        }

        if (isSameFaction) {
          const otherConscious = !otherTok.state.statuses.some(
            (s) =>
              s.id === 'helpless' ||
              s.id === 'dazed' ||
              s.id === 'cowering' ||
              s.id === 'pinned' ||
              s.id === 'fascinated'
          );
          if (rel.distanceGrids <= 1) {
            if (otherConscious) hasAdjacentAlly = true;
            if (
              otherTok.state.hp < otherTok.state.maxHp ||
              otherTok.state.statuses.some(
                (s) => s.id === 'bleeding' || s.id === 'arterial_bleeding' || s.id === 'dying'
              )
            ) {
              hasFirstAidTarget = true;
            }
            if (
              otherTok.state.stress > 0 ||
              (Boolean(otherTok.state.anomalyId) && !otherTok.state.madnessCalmed)
            ) {
              hasPsychoTarget = true;
            }
          }
          if (rel.distanceGrids <= 6 && otherConscious) {
            const otherProf = roster.characters[otherTok.state.charId];
            if (!otherProf || otherProf.kind === 'pc') {
              hasNearbyAlly30ft = true;
            }
          }
        }
      }
    }

    return {
      hasFirearm,
      hasLoadedFirearm,
      hasReloadableFirearm,
      needsReload,
      meleeReachGrids,
      hasPointBlankTarget,
      hasMeleeTarget,
      hasHelplessMeleeTarget,
      hasFirstAidTarget,
      hasPsychoTarget,
      hasAdjacentAlly,
      hasNearbyAlly30ft,
    };
  }, [
    targetToken,
    profile,
    sceneTokens,
    roster,
    gridDpi,
    combat.sharedTeamFeat,
    carriedFirearms,
    carriedMeleeWeapons,
    tempWeapons,
  ]);

  const computed = useMemo(() => {
    if (!targetToken) return null;
    return computeActionsMeta({
      token: targetToken.state,
      profile,
      nearbyHumanAllies: nearbyAllies,
      isSurpriseRound: combat.active && combat.round === 0,
      receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
      sharedTeamFeatId: combat.sharedTeamFeat?.featId,
      context: actionContext ? { ...actionContext, hasCarryableAdjacentAlly, hasDualPistolsEquipped: Boolean(dualWieldGuns), hasDualPistolsLoaded: dualWieldLoaded } : undefined,
    });
  }, [targetToken, profile, nearbyAllies, combat.active, combat.round, combat.sharedTeamFeat, actionContext, hasCarryableAdjacentAlly, dualWieldGuns, dualWieldLoaded]);

  // 统一计算当前动作面板下所有候选目标的可达性（超出触及/射程或无视线的目标全部置灰禁选）
  const actionTargetReachBundle = useMemo(() => {
    const empty = {
      tokenReach: {} as Record<string, TargetActionReachResult>,
      destrReach: {} as Record<string, TargetActionReachResult>,
      supportReach: {} as Record<string, TargetActionReachResult>,
      petReach: {} as Record<string, TargetActionReachResult>,
      redCircleReach: {} as Record<string, TargetActionReachResult>,
      maxRangedGrids: 18,
      maxThrowGrids: 12,
    };
    if (!targetToken) return empty;

    const selfSize = profile?.sizeGrids ?? 1;
    const hasRicochet = canRicochetBypassTotalCover(profile);
    const hasGrenadier = Boolean(profile?.feats.includes('grenadier'));
    const meleeReach = tacticalGeoBundle.meleeReachGrids;
    const maxChargeDist = (computed?.limits.baseFullMove ?? 6) * 2 + meleeReach;

    const activeFirearms = carriedFirearms.filter(
      (w) =>
        !Boolean(
          targetToken.state.weaponStates[w.id]?.dropped ||
            targetToken.state.weaponStates[w.id]?.thrown
        )
    );
    const heldFirearms = activeFirearms.filter((w) =>
      isItemHeldInHands(w.id, targetToken.state, profile)
    );
    const firearmPool = heldFirearms.length > 0 ? heldFirearms : activeFirearms;
    const maxRangedGrids =
      firearmPool.length > 0
        ? Math.max(
            1,
            ...firearmPool.map(
              (w) =>
                evaluateWeaponRange(w, null, {
                  attackerStr: profile?.stats.str,
                  hasGrenadier,
                }).maxRangeGrids
            )
          )
        : evaluateWeaponRange(null, null).maxRangeGrids;

    const baseThrowMax = evaluateWeaponRange(null, null, {
      attackerStr: profile?.stats.str,
      isThrow: true,
      hasGrenadier,
    }).maxRangeGrids;
    const activeThrownWeapons = throwableRegularWeapons.filter(
      (w) =>
        !Boolean(
          targetToken.state.weaponStates[w.id]?.thrown ||
            targetToken.state.weaponStates[w.id]?.dropped
        )
    );
    const maxThrowGrids = Math.max(
      baseThrowMax,
      ...activeThrownWeapons.map(
        (w) =>
          evaluateWeaponRange(w, null, {
            attackerStr: profile?.stats.str,
            isThrow: true,
            hasGrenadier,
          }).maxRangeGrids
      )
    );

    let mode: TargetReachMode = 'ranged';
    let maxRange = maxRangedGrids;
    let minRange = 0;
    let allowRicochetForMode = false;
    let requireHelpless = false;
    let disallowDeadToken = false;

    if (confirmState?.type === 'melee_attack_pick') {
      if (confirmState.action.id === 'charge') {
        mode = 'charge';
        minRange = 2;
        maxRange = maxChargeDist;
      } else {
        mode = 'melee';
        maxRange = meleeReach;
        if (confirmState.action.id === 'coup_de_grace') {
          requireHelpless = true;
        }
      }
    } else if (confirmState?.type === 'ranged_weapon_pick') {
      if (confirmState.action.id === 'point_blank_shot') {
        mode = 'point_blank';
        maxRange = 1;
      } else {
        mode = 'ranged';
        maxRange = maxRangedGrids;
        allowRicochetForMode = hasRicochet;
      }
    } else if (confirmState?.type === 'suppressive_pick') {
      const supGun = heldFirearms[0] ?? activeFirearms[0] ?? carriedFirearms[0] ?? null;
      mode = 'ranged';
      maxRange = evaluateWeaponRange(supGun, null, {
        attackerStr: profile?.stats.str,
      }).maxRangeGrids;
      allowRicochetForMode = hasRicochet;
      disallowDeadToken = true;
    } else if (confirmState?.type === 'throw_pick') {
      mode = 'ranged';
      maxRange = maxThrowGrids;
    } else if (confirmState?.type === 'maneuver_pick' || confirmState?.type === 'aoo_pick') {
      mode = 'melee';
      maxRange = meleeReach;
      disallowDeadToken = true;
    } else if (confirmState?.type === 'intimidate_pick') {
      mode = 'ranged';
      maxRange = 6;
      disallowDeadToken = true;
    } else if (confirmState?.type === 'monster_weapon_pick') {
      const mw = confirmState.weapon;
      const mwSpec = inferMonsterAbilitySpec(mw, profile);
      const isChargeAb = Boolean(mwSpec?.isChargeAttack) || confirmState.action.id === 'charge';
      const wRange = Math.max(1, mw.baseRangeGrids || 1);
      const mChargeMax = (computed?.limits.baseFullMove ?? 6) * 2 + wRange;
      if (isChargeAb) {
        mode = 'charge';
        minRange = 2;
        maxRange = mChargeMax;
      } else if (wRange <= 2 && !isFirearmWeapon(mw)) {
        mode = 'melee';
        maxRange = wRange;
      } else {
        mode = 'ranged';
        maxRange = mw.maxRangeGrids ?? wRange;
      }
      disallowDeadToken = true;
    }

    const evalReach = (
      tPos: { x: number; y: number },
      tSize: number,
      m: TargetReachMode,
      maxG: number,
      minG = 0,
      isSelf = false,
      allowSelf = false,
      ricochet = false,
      checkLos = true
    ) =>
      evaluateTargetActionReach({
        mode: m,
        maxRangeGrids: maxG,
        minRangeGrids: minG,
        isSelf,
        allowSelf,
        attackerPos: targetToken.position,
        targetPos: tPos,
        dpi: gridDpi || 150,
        attackerSizeGrids: selfSize,
        targetSizeGrids: tSize,
        floorZones: sceneEnv.floorZones,
        floorLinks: sceneEnv.floorLinks,
        walls: sceneEnv.walls,
        checkLineOfSight: checkLos,
        allowRicochet: ricochet,
      });

    const tokenReach: Record<string, TargetActionReachResult> = {};
    for (const t of attackableTargets) {
      const tp = roster.characters[t.state.charId];
      let res = evalReach(
        t.position,
        tp?.sizeGrids ?? 1,
        mode,
        maxRange,
        minRange,
        t.id === targetToken.id,
        false,
        allowRicochetForMode
      );
      if (
        res.reachable &&
        disallowDeadToken &&
        (t.state.hp <= 0 || (t.state.extraBadges ?? []).includes('dead'))
      ) {
        res = {
          ...res,
          reachable: false,
          reason: '已倒下',
          tagText: ' [已倒下]',
        };
      } else if (res.reachable && requireHelpless) {
        const isHelplessTarget =
          t.state.hp <= 0 ||
          t.state.statuses.some((s) =>
            ['helpless', 'pinned', 'paralyzed', 'dying'].includes(s.id)
          );
        if (!isHelplessTarget) {
          res = {
            ...res,
            reachable: false,
            reason: '需目标处于无助状态',
            tagText: ` [非无助 ${res.distanceGrids}格]`,
          };
        }
      } else if (
        res.reachable &&
        profile?.kind === 'animal' &&
        (confirmState?.type === 'melee_attack_pick' || confirmState?.type === 'maneuver_pick') &&
        !targetToken.state.animalCourageUnlocked &&
        targetToken.state.animalOrder?.kind !== 'special_mythos' &&
        targetToken.state.animalOrder?.kind !== 'special_maneuver' &&
        isSupernaturalEntity(tp, t.state)
      ) {
        res = {
          ...res,
          reachable: false,
          reason: '超自然实体：首次直面扑咬需主人下达【特殊指令】克服畏惧',
          tagText: `${res.tagText} [畏惧超自然：需特殊指令]`,
        };
      }
      tokenReach[t.id] = res;
    }

    const destrReach: Record<string, TargetActionReachResult> = {};
    for (const d of activeDestructibles) {
      if (requireHelpless) {
        destrReach[d.id] = {
          reachable: false,
          isCrossFloor: false,
          distanceGrids: tacticalGeoBundle.destrDistMap[d.id] ?? 1,
          reason: '仅限角色目标',
          tagText: ' [不可处决物件]',
        };
      } else {
        destrReach[d.id] = evalReach(
          d.position,
          1,
          mode,
          maxRange,
          minRange,
          false,
          false,
          allowRicochetForMode
        );
      }
    }

    const supportKind = confirmState?.type === 'support_pick' ? confirmState.kind : 'first_aid';
    const supportMax = supportKind === 'aid_another' ? meleeReach : 1;
    const supportAllowSelf = supportKind === 'first_aid';
    const supportReach: Record<string, TargetActionReachResult> = {};
    for (const t of supportableTargets) {
      const tp = roster.characters[t.state.charId];
      supportReach[t.id] = evalReach(
        t.position,
        tp?.sizeGrids ?? 1,
        'melee',
        supportMax,
        0,
        t.id === targetToken.id,
        supportAllowSelf,
        false
      );
    }

    const petReach: Record<string, TargetActionReachResult> = {};
    const ownerHasDogWhistle = hasDogWhistleItem(profile);
    for (const pet of ownedAnimalTokens) {
      const pp = roster.characters[pet.state.charId];
      const petSize = pp?.sizeGrids ?? 1;
      const sightReach = evalReach(
        pet.position,
        petSize,
        'ranged',
        BASIC_VOICE_ORDER_RANGE_GRIDS,
        0,
        false,
        false,
        false,
        true
      );
      const noLosReach = evalReach(
        pet.position,
        petSize,
        'ranged',
        DOG_WHISTLE_GEAR_RANGE_GRIDS,
        0,
        false,
        false,
        false,
        false
      );
      petReach[pet.id] = evaluateAnimalCommandReach({
        sightReach,
        noLosReach,
        petState: pet.state,
        useWhistle: animalUseWhistle,
        hasDogWhistleGear: ownerHasDogWhistle,
      });
    }

    const redCircleReach: Record<string, TargetActionReachResult> = {};
    for (const tk of Object.values(sceneTokens)) {
      if (tk.id === targetToken.id || tk.state.faction !== 'pc') continue;
      const pp = roster.characters[tk.state.charId];
      let res = evalReach(
        tk.position,
        pp?.sizeGrids ?? 1,
        'ranged',
        16,
        0,
        false,
        false,
        false
      );
      if (res.reachable && (tk.state.hp <= 0 || (tk.state.extraBadges ?? []).includes('dead'))) {
        res = { ...res, reachable: false, reason: '已倒下', tagText: ' [已倒下]' };
      }
      redCircleReach[tk.id] = res;
    }

    return {
      tokenReach,
      destrReach,
      supportReach,
      petReach,
      redCircleReach,
      maxRangedGrids,
      maxThrowGrids,
    };
  }, [
    targetToken,
    profile,
    tacticalGeoBundle.meleeReachGrids,
    tacticalGeoBundle.destrDistMap,
    computed?.limits.baseFullMove,
    carriedFirearms,
    throwableRegularWeapons,
    confirmState,
    attackableTargets,
    activeDestructibles,
    supportableTargets,
    ownedAnimalTokens,
    sceneTokens,
    roster.characters,
    gridDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
    animalUseWhistle,
  ]);

  // 当打开或切换动作子面板时，若当前选中目标超出该动作触及/射程被禁选，自动切换至第一个合法目标；无合法目标则置空
  useEffect(() => {
    if (!confirmState || !targetToken) return;
    if (
      confirmState.type === 'melee_attack_pick' ||
      confirmState.type === 'ranged_weapon_pick' ||
      confirmState.type === 'throw_pick' ||
      confirmState.type === 'suppressive_pick' ||
      confirmState.type === 'maneuver_pick' ||
      confirmState.type === 'aoo_pick' ||
      confirmState.type === 'intimidate_pick' ||
      confirmState.type === 'monster_weapon_pick'
    ) {
      const allowDestr =
        (confirmState.type === 'melee_attack_pick' &&
          confirmState.action.id !== 'coup_de_grace') ||
        confirmState.type === 'ranged_weapon_pick' ||
        confirmState.type === 'throw_pick';
      const curTokenOk = Boolean(
        attackTargetId && actionTargetReachBundle.tokenReach[attackTargetId]?.reachable
      );
      const curDestrOk = Boolean(
        allowDestr &&
          attackTargetId &&
          actionTargetReachBundle.destrReach[attackTargetId]?.reachable
      );
      if (curTokenOk || curDestrOk) return;

      const firstHostile = attackableTargets.find(
        (t) =>
          t.state.faction !== targetToken.state.faction &&
          actionTargetReachBundle.tokenReach[t.id]?.reachable
      );
      if (firstHostile) {
        setAttackTargetId(firstHostile.id);
        return;
      }
      const firstAnyTok = attackableTargets.find(
        (t) => actionTargetReachBundle.tokenReach[t.id]?.reachable
      );
      if (firstAnyTok) {
        setAttackTargetId(firstAnyTok.id);
        return;
      }
      if (allowDestr) {
        const firstDestr = activeDestructibles.find(
          (d) => actionTargetReachBundle.destrReach[d.id]?.reachable
        );
        if (firstDestr) {
          setAttackTargetId(firstDestr.id);
          return;
        }
      }
      if (attackTargetId !== '') {
        setAttackTargetId('');
      }
    } else if (confirmState.type === 'support_pick') {
      const pool =
        confirmState.kind === 'first_aid'
          ? supportableTargets
          : supportableTargets.filter((t) => t.id !== targetToken.id);
      const ranked = rankSupportTargets(
        pool.length > 0 ? pool : supportableTargets,
        targetToken,
        confirmState.kind,
        gridDpi
      );
      const curOk = Boolean(
        supportTargetId &&
          ranked.some((t) => t.id === supportTargetId) &&
          actionTargetReachBundle.supportReach[supportTargetId]?.reachable
      );
      if (curOk) return;
      const firstReachable = ranked.find(
        (t) => actionTargetReachBundle.supportReach[t.id]?.reachable
      );
      const nextId = firstReachable?.id ?? '';
      if (supportTargetId !== nextId) {
        setSupportTargetId(nextId);
      }
    } else if (confirmState.type === 'animal_cmd_pick') {
      const curId = animalCmdTargetId;
      const curOk = Boolean(curId && actionTargetReachBundle.petReach[curId]?.reachable);
      if (curOk) return;
      const firstPet = ownedAnimalTokens.find(
        (p) => actionTargetReachBundle.petReach[p.id]?.reachable
      );
      const nextId = firstPet?.id ?? '';
      if (animalCmdTargetId !== nextId) {
        setAnimalCmdTargetId(nextId);
      }
    }
  }, [
    confirmState,
    targetToken,
    attackTargetId,
    supportTargetId,
    animalCmdTargetId,
    attackableTargets,
    activeDestructibles,
    supportableTargets,
    ownedAnimalTokens,
    actionTargetReachBundle,
    gridDpi,
  ]);

  const isMonsterActor = Boolean(
    targetToken && (profile?.kind === 'npc' || targetToken.state.faction === 'enemy')
  );
  const canUseRedCircle = isMonsterActor && hasRedCircleMechanism(profile);

  const monsterSignatureWeapons = useMemo(
    () => (isMonsterActor ? allRegularWeapons.filter((w) => !isUnarmedWeapon(w)) : []),
    [isMonsterActor, allRegularWeapons]
  );

  const monsterStdActionMeta = useMemo<ComputedActionMeta | undefined>(() => {
    if (!computed) return undefined;
    const base =
      computed.actions.find((a) => a.id === 'ready_action') ??
      computed.actions.find((a) => a.slot === 'standard');
    if (!base) return undefined;
    return {
      id: 'melee_attack',
      slot: 'standard',
      enabled: base.enabled,
      disabledReason: base.disabledReason,
      provokesAoO: false,
      canUseHalfMoveBonus: false,
      triggersDyingRuptureWarning: base.triggersDyingRuptureWarning,
    };
  }, [computed]);

  const monsterChargeActionMeta = useMemo<ComputedActionMeta | undefined>(() => {
    if (!computed) return undefined;
    return computed.actions.find((a) => a.id === 'charge');
  }, [computed]);

  const canActorCharge = useMemo(() => canProfileUseCharge(profile), [profile]);
  const hasMonsterSignatureCharge = useMemo(
    () =>
      isMonsterActor &&
      monsterSignatureWeapons.some((w) => Boolean(inferMonsterAbilitySpec(w, profile)?.isChargeAttack)),
    [isMonsterActor, monsterSignatureWeapons, profile]
  );

  const visibleActions = useMemo(() => {
    if (!computed) return [];
    const hideGenericCharge = !canActorCharge || hasMonsterSignatureCharge;
    if (hotbarTab === 'common') {
      if (isMonsterActor) {
        return computed.actions.filter((a) => {
          const def = ACTION_DEF_MAP.get(a.id);
          if (a.id === 'charge' && hideGenericCharge) {
            return false;
          }
          if (a.id === 'reload_weapon' && !actionContext?.hasReloadableFirearm) {
            return false;
          }
          return MONSTER_COMMON_PRIORITY_IDS.has(a.id) || Boolean(def?.requiredFeat);
        });
      }
      const showPetCmd = ownedAnimalTokens.length > 0 && profile?.kind !== 'animal';
      return computed.actions.filter((a) => {
        const def = ACTION_DEF_MAP.get(a.id);
        if (a.id === 'charge' && hideGenericCharge) {
          return false;
        }
        if (isOffTurnPlMode && combat.active) {
          return a.slot === 'reaction' || Boolean(def?.allowOffTurn);
        }
        return (
          COMMON_PRIORITY_IDS.has(a.id) ||
          Boolean(def?.requiredFeat) ||
          Boolean(def?.allowOffTurn) ||
          (showPetCmd && (a.id === 'animal_basic_cmd' || a.id === 'animal_special_cmd')) ||
          (profile?.kind === 'animal' && a.id === 'free_speak')
        );
      });
    }
    return computed.actions.filter(
      (a) =>
        a.slot === hotbarTab &&
        a.id !== 'point_blank_shot' &&
        a.id !== 'dual_pistols_volley' &&
        !(a.id === 'charge' && hideGenericCharge)
    );
  }, [
    computed,
    hotbarTab,
    isMonsterActor,
    canActorCharge,
    hasMonsterSignatureCharge,
    actionContext?.hasReloadableFirearm,
    profile?.kind,
    ownedAnimalTokens.length,
    combat.active,
    isOffTurnPlMode,
  ]);

  const roundPrefix = combat.active ? `[第${combat.round}轮] ` : '';

  const commitTokenUpdate = async (
    nextState: NonNullable<typeof targetToken>['state'],
    logTitle?: string,
    logDetail?: string,
    logKind: 'turn' | 'damage' | 'stress' | 'status' | 'roll' = 'turn',
    profileOverride = profile,
    rollObj?: ReturnType<typeof rollCoCCheck>,
    primarySfxHandled?: boolean
  ) => {
    if (!targetToken) return;
    setBusy(true);
    try {
      await writeTokenCombat(targetToken.id, () => nextState);
      await Promise.all([
        syncTokenHud(targetToken.id, nextState, {
          profile: profileOverride,
          combatRound: combat.round,
        }),
        logTitle && logDetail
          ? broadcastLog(logKind, logTitle, logDetail, rollObj, primarySfxHandled)
          : Promise.resolve(),
      ]);
      if (logTitle && logDetail) {
        if (combat.active && targetToken.state.faction === 'pc') {
          const classified = classifyActionLogToAggro(logTitle, logDetail);
          if (classified.length > 0) {
            void recordAggroEventsBatch(
              classified.map((c) => ({
                actorTokenId: targetToken.id,
                actorName: displayName,
                kind: c.kind,
                amount: c.amount,
                summary: c.summary,
              }))
            );
          }
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMoveTool = async () => {
    if (!targetToken) return;
    if (isOffTurnPlMode && combat.active && !isMoveToolActive) return;
    if (isMoveToolActive) {
      await exitTacticalMoveTool();
    } else {
      await OBR.player.select([targetToken.id]).catch(() => {});
      await activateTacticalMoveTool();
    }
  };

  const handleToggleJumpTool = async () => {
    if (!targetToken) return;
    if (isOffTurnPlMode && combat.active && !isJumpToolActive) return;
    if (isJumpToolActive) {
      await exitTacticalJumpTool();
    } else {
      await OBR.player.select([targetToken.id]).catch(() => {});
      await activateTacticalJumpTool();
    }
  };

  const handleToggleLamp = async (key: ManualLampKey) => {
    if (!isGm || !targetToken || !computed) return;
    const nextTurn = toggleLampManually(targetToken.state.turn, key, computed.limits.extraReactionsMax);
    await commitTokenUpdate({ ...targetToken.state, turn: nextTurn });
  };

  const handleAdjustMoveSteps = async (delta: number) => {
    if (!isGm || !targetToken || !computed) return;
    const prev = targetToken.state.turn;
    const nextDist = Math.max(0, prev.distanceMoved + delta);
    const nextTurn = pushUndoSnapshot(prev);
    nextTurn.distanceMoved = nextDist;
    if (nextDist > 0) {
      nextTurn.moveUsed = true;
    }
    await commitTokenUpdate({ ...targetToken.state, turn: nextTurn });
  };

  const handleUndo = async () => {
    if (!targetToken) return;
    if (isOffTurnPlMode && combat.active) return;
    const records = targetToken.state.turn.turnRecords ?? [];
    const lastRecord = records[records.length - 1] ?? '';
    const shouldReleaseCarry = Boolean(
      targetToken.state.carryingAlly &&
        /抱起|拖行|carry|drag/i.test(lastRecord) &&
        !/放下/.test(lastRecord)
    );
    const { nextTurn, restoredHands } = undoTurnActionWithHands(targetToken.state.turn);
    const nextState: TokenCombatMetadata = {
      ...targetToken.state,
      ...(restoredHands ? { equippedHands: restoredHands } : {}),
      turn: nextTurn,
    };
    if (shouldReleaseCarry && targetToken.state.carryingAlly) {
      const carried = targetToken.state.carryingAlly;
      const allyTok = sceneTokens[carried.targetTokenId];
      const allyProf = allyTok ? roster.characters[allyTok.state.charId] : undefined;
      delete nextState.carryingAlly;
      if (allyTok) {
        const dropPos = computeDropAllyPosition(targetToken.position, gridDpi || 150);
        try {
          markProgrammaticTokenMove(allyTok.id);
          await withObrRetry(() =>
            OBR.scene.items.updateItems([allyTok.id], (drafts) => {
              for (const d of drafts) {
                delete d.attachedTo;
                delete d.disableAttachmentBehavior;
                d.position = dropPos;
              }
            })
          );
          const nextAllyState: TokenCombatMetadata = { ...allyTok.state };
          delete nextAllyState.carriedByTokenId;
          await writeTokenCombat(allyTok.id, () => nextAllyState);
          await syncTokenHud(allyTok.id, nextAllyState, {
            profile: allyProf,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          });
        } catch {
          // 即使远端解绑偶发失败，也确保施救者自身状态回滚干净
        }
      }
    }
    await commitTokenUpdate(nextState);
  };

  const handleResetTurn = async () => {
    if (!isGm || !targetToken) return;
    const nextTurn = resetTurnActionKeepingRedCircle(targetToken.state.turn);
    await commitTokenUpdate(
      { ...targetToken.state, turn: nextTurn },
      `${roundPrefix}${displayName} 重置本轮行动点`,
      '已重置全部行动灯（仇恨锁定措手不及保持锁定）'
    );
  };

  const getSelectedTargetName = (): string | undefined => {
    if (!attackTargetId) return undefined;
    const tok = sceneTokens[attackTargetId];
    if (tok) return roster.characters[tok.state.charId]?.name ?? tok.name;
    const destr = sceneDestructibles[attackTargetId];
    if (destr) return destr.destructible.label;
    return undefined;
  };

  const triggerAoOFromAction = async (
    provokerId: string,
    provokerCharId: string,
    attackers: Array<{ id: string; name: string; charId: string }>,
    reason: string
  ) => {
    if (attackers.length === 0) return;
    // 实时复核 OBR 最新血量与状态，彻底阻止已被本次动作击倒(0 HP)或失能的单位再发动借机攻击
    let liveAttackers = attackers;
    try {
      const liveItems = await OBR.scene.items.getItems(attackers.map((a) => a.id));
      const aliveIds = new Set<string>();
      for (const it of liveItems) {
        const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (!st || st.version !== 1 || st.hp <= 0) continue;
        const incap = st.statuses.some(
          (s) => s.id === 'dying' || s.id === 'helpless' || s.id === 'paralyzed' || s.id === 'dazed'
        );
        if (!incap && !isTotalDefenseBlockingOffenseReaction(st)) aliveIds.add(it.id);
      }
      liveAttackers = attackers.filter((a) => aliveIds.has(a.id));
    } catch {
      // 兜底使用本地快照过滤
      liveAttackers = attackers.filter((a) => {
        const tok = sceneTokens[a.id];
        if (!tok || tok.state.hp <= 0) return false;
        if (isTotalDefenseBlockingOffenseReaction(tok.state)) return false;
        return !tok.state.statuses.some(
          (s) => s.id === 'dying' || s.id === 'helpless' || s.id === 'paralyzed' || s.id === 'dazed'
        );
      });
    }
    if (liveAttackers.length === 0) return;

    const eventId = `aoo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const attackerIds = liveAttackers.map((a) => a.id);
    const attackerCharIds = Array.from(new Set(liveAttackers.map((a) => a.charId).filter(Boolean)));
    await openExtensionModal('aoo_prompt', {
      eventId,
      provokerId,
      attackers: attackerIds.join(','),
      reason,
    });
    try {
      const myId = await OBR.player.getId();
      await emitCrossIframeEvent({
        type: 'OPEN_AOO_MODAL',
        eventId,
        provokerId,
        provokerCharId,
        attackerIds,
        attackerCharIds,
        reason,
        senderId: myId,
      });
    } catch {
      // ignore broadcast error
    }
  };

  const openAttackReactionModal = async (
    action: ComputedActionMeta,
    opts: {
      kind:
        | 'melee_attack'
        | 'charge_attack'
        | 'coup_de_grace'
        | 'throw_attack'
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
      weaponName?: string;
      weaponId?: string;
      damageExpr?: string;
      tempWeaponId?: string;
      tempMode?: 'normal' | 'full_power' | 'shatter';
      markThrown?: boolean;
      dirtyTrick?: DirtyTrickStatus;
      skipChargeMove?: boolean;
      overrideTargetId?: string;
    }
  ): Promise<boolean> => {
    const resolvedTargetId = opts.overrideTargetId || attackTargetId;
    if (!targetToken || !resolvedTargetId || !sceneTokens[resolvedTargetId]) {
      return false;
    }
    const defenderTok = sceneTokens[resolvedTargetId];

    // 冲锋直线最短距离位移 + 自动检测【准备动作 · 迎击冲锋】强制刹车
    if (opts.kind === 'charge_attack' && !opts.skipChargeMove && computed) {
      const maxChargeGrids = computed.limits.baseFullMove * 2;
      const plan = await planStraightLineCharge({
        chargerId: targetToken.id,
        targetId: defenderTok.id,
        maxChargeGrids,
        reachGrids: (() => {
          if ((profile?.sizeGrids ?? 1) >= 2) return 2;
          if (opts.weaponId) {
            const w = profile?.weapons.find((x) => x.id === opts.weaponId);
            if (w) return w.category === 'melee_reach' && w.baseRangeGrids >= 2 ? 2 : 1;
          }
          if (opts.tempWeaponId) {
            const tw = (targetToken.state.tempWeapons ?? []).find((x) => x.id === opts.tempWeaponId);
            if (tw) return tw.category === 'long_reach' ? 2 : 1;
          }
          return 1;
        })(),
        sceneTokens,
        roster,
        sceneEnv,
        gridDpi,
      });
      if (!plan.ok) {
        await OBR.notification.show(
          `冲锋受阻：${plan.reason ?? '无法沿直线贴近目标'}`,
          'WARNING'
        );
        return true;
      }

      const defLabel =
        defenderTok.state.customName ??
        roster.characters[defenderTok.state.charId]?.name ??
        defenderTok.name;

      if (plan.stepsMoved > 0) {
        markProgrammaticTokenMove(targetToken.id);
        await OBR.scene.items.updateItems([targetToken.id], (drafts) => {
          for (const d of drafts) {
            d.position = plan.destinationWorldPos;
          }
        });
        const movedState: TokenCombatMetadata = {
          ...targetToken.state,
          turn: {
            ...targetToken.state.turn,
            distanceMoved: targetToken.state.turn.distanceMoved + plan.stepsMoved,
            moveUsed: true,
          },
        };
        await writeTokenCombat(targetToken.id, () => movedState);
        await syncTokenHud(targetToken.id, movedState, {
          profile,
          combatRound: combat.round,
        });
        await broadcastLog(
          'turn',
          `${roundPrefix}${displayName} 直线冲锋推进 ${plan.stepsMoved} 格`,
          `沿最短直线冲至【${defLabel}】贴脸位置（冲锋攻击 +1 奖励骰）`
        );
      }

      if (plan.braceDefender) {
        const bracer = plan.braceDefender;
        const bracerProf = roster.characters[bracer.state.charId];
        const bracerName = bracer.state.customName ?? bracerProf?.name ?? bracer.name;
        const bracerReady = bracer.state.readyAction;

        // 迎击方先攻顺位自动提到冲锋者之前
        if (combat.active) {
          const bIdx = combat.entries.findIndex((e) => e.tokenId === bracer.id);
          const cIdx = combat.entries.findIndex((e) => e.tokenId === targetToken.id);
          if (bIdx !== -1 && cIdx !== -1 && bIdx !== cIdx) {
            const nextEntries = [...combat.entries];
            const [movedEntry] = nextEntries.splice(bIdx, 1);
            const insertAt = bIdx < cIdx ? cIdx - 1 : cIdx;
            nextEntries.splice(insertAt, 0, { ...movedEntry, isDelayed: false });
            await writeSceneCombat({
              ...combat,
              entries: nextEntries,
              activeIndex: insertAt + 1,
            });
          }
        }

        const clearedBracer = { ...bracer.state, readyAction: undefined };
        await writeTokenCombat(bracer.id, () => clearedBracer);
        await syncTokenHud(bracer.id, clearedBracer, {
          profile: bracerProf,
          combatRound: combat.round,
        });

        await broadcastLog(
          'status',
          `${roundPrefix}【${bracerName}】触发准备动作 · 迎击冲锋！`,
          `先攻顺位已提至【${displayName}】之前，抢先迎击（+1 奖励骰，命中直接强制刹车打断冲锋）`
        );

        setConfirmState(null);
        setPendingChargeAfterBrace({
          action,
          targetId: defenderTok.id,
          targetLabel: defLabel,
          weaponName: opts.weaponName,
          weaponId: opts.weaponId,
          damageExpr: opts.damageExpr,
          tempWeaponId: opts.tempWeaponId,
          tempMode: opts.tempMode,
        });

        const braceEventId = `brace_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const braceWeapon =
          bracerProf?.weapons.find((w) => w.id === bracerReady?.weaponId) ??
          bracerProf?.weapons.find((w) => w.isBraceWeapon) ??
          bracerProf?.weapons[0];
        const braceParams: Record<string, string> = {
          eventId: braceEventId,
          attackerId: bracer.id,
          defenderId: targetToken.id,
          kind: 'brace_charge',
          weaponName: bracerReady?.weaponName || braceWeapon?.name || '迎击武器',
          damageExpr: bracerReady?.damageExpr || braceWeapon?.damage || '1d6+db',
        };
        await openExtensionModal('opposed_roll', braceParams);
        try {
          const myId = await OBR.player.getId();
          await emitCrossIframeEvent({
            type: 'OPEN_REACTION_MODAL',
            eventId: braceEventId,
            defenderTokenId: targetToken.id,
            defenderCharId: targetToken.state.charId,
            params: braceParams,
            senderId: myId,
          });
        } catch {
          // ignore
        }
        return true;
      }
    }
    const eventId = `react_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const params: Record<string, string> = {
      eventId,
      attackerId: targetToken.id,
      defenderId: resolvedTargetId,
      kind: opts.kind,
      actionId: action.id,
    };
    if (opts.weaponName) params.weaponName = opts.weaponName;
    if (opts.damageExpr) params.damageExpr = opts.damageExpr;
    if (opts.weaponId) params.weaponId = opts.weaponId;
    if (opts.tempWeaponId) params.tempWeaponId = opts.tempWeaponId;
    if (opts.tempMode) params.tempMode = opts.tempMode;
    if (opts.markThrown) params.markThrown = '1';
    if (opts.dirtyTrick) params.dirtyTrick = opts.dirtyTrick;
    if (action.triggersDyingRuptureWarning) params.dyingRupture = '1';

    const maneuverProvokesAoO = doesCombatManeuverProvokeAoO(opts.kind, profile);
    if ((action.provokesAoO || maneuverProvokesAoO) && threateningEnemies.length > 0) {
      const aooReason = `${opts.weaponName ?? ACTION_DEF_MAP.get(action.id)?.shortLabel ?? action.id}`;
      setConfirmState(null);
      setPendingPostAoOAttack({
        eventId,
        defenderTokenId: defenderTok.id,
        defenderCharId: defenderTok.state.charId,
        params,
        label: aooReason,
      });
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        aooReason
      );
      return true;
    }

    setConfirmState(null);
    await openExtensionModal('opposed_roll', params);
    try {
      const myId = await OBR.player.getId();
      await emitCrossIframeEvent({
        type: 'OPEN_REACTION_MODAL',
        eventId,
        defenderTokenId: defenderTok.id,
        defenderCharId: defenderTok.state.charId,
        params,
        senderId: myId,
      });
    } catch {
      // ignore broadcast error
    }
    return true;
  };

  const handleForceBreakDestructible = async (action: ComputedActionMeta) => {
    if (!targetToken || !computed || !selectedDestructible) return;
    const d = selectedDestructible.destructible;
    if (d.breakDiff === 'impossible') return;

    const brokenBonus = isDestructibleBroken(d.hp, d.maxHp) ? 1 : 0;
    const bonusDice = brokenBonus + (breakMod === 'crowbar' ? 1 : 0);
    const penaltyDice = breakMod === 'barred' ? 1 : 0;
    const strVal = profile?.stats.str ?? 50;
    const roll = rollCoCCheck({ target: strVal, bonusDice, penaltyDice });
    const passed = meetsDifficulty(roll.level, d.breakDiff);

    let nextState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };
    const notes: string[] = [
      `目标：【${d.label}】(${BREAK_DIFF_LABELS[d.breakDiff]})`,
      `STR ${strVal} 检定：${formatRollSummary(roll)}`,
    ];
    if (brokenBonus > 0) notes.push('物件已破损(≤50%)：自动 +1 奖励骰');
    if (breakMod === 'crowbar') notes.push('撬棍/助力：+1 奖励骰');
    if (breakMod === 'barred') notes.push('上闩/门内抵门：+1 惩罚骰');

    if (passed) {
      const res = await applyDestructibleForceBreak(selectedDestructible.id);
      if (res) notes.push(...res.notes);
    } else {
      notes.push(`蛮力破门失败，【${d.label}】依然稳固`);
    }

    nextState.turn = {
      ...nextState.turn,
      turnRecords: [
        ...(nextState.turn.turnRecords ?? []),
        `蛮力破门→${d.label}(${passed ? '成功' : '失败'})`,
      ],
    };
    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 蛮力破门【${d.label}】${passed ? '成功' : '失败'}`,
      notes.join('；'),
      passed ? 'damage' : 'turn',
      profile,
      roll
    );
  };

  const executeStandardOrMoveAction = async (
    action: ComputedActionMeta,
    applyDyingRupture = false,
    weaponOverride?: {
      weapon: WeaponProfile | null;
      modeLabel?: string;
      targetName?: string;
      damageExpr?: string;
      rollDamage?: boolean;
      markRegularThrown?: boolean;
      tempWeapon?: TempWeaponInstance;
      tempMode?: 'normal' | 'full_power' | 'shatter';
      fightingDefensively?: boolean;
      rangedAutoRoll?: {
        skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun';
        bonusDice: number;
        penaltyDice: number;
        concealment: 'none' | 'normal_20' | 'total_50';
        rangeNote: string;
        modNotes: string[];
      };
    }
  ) => {
    if (!targetToken || !computed) return;
    const def = ACTION_DEF_MAP.get(action.id);
    const baseLabel = def?.label ?? action.id;

    let label = baseLabel;
    if (weaponOverride?.tempWeapon) {
      const tw = weaponOverride.tempWeapon;
      const modeText =
        weaponOverride.tempMode === 'shatter'
          ? '碎裂投掷'
          : weaponOverride.tempMode === 'full_power'
          ? '全力重击'
          : '常规使用';
      label = `${tw.name} · ${modeText}`;
    } else if (weaponOverride?.weapon) {
      label = `${weaponOverride.weapon.name} · ${weaponOverride.modeLabel ?? baseLabel}`;
    } else if (weaponOverride?.modeLabel) {
      label = weaponOverride.modeLabel;
    }

    let nextState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      weaponStates: { ...targetToken.state.weaponStates },
      tempWeapons: [...(targetToken.state.tempWeapons ?? [])] as TempWeaponInstance[],
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };
    let nextProfile = profile;

    const extraNotes: string[] = [];
    let dmgSummary = '';
    let logKind: 'turn' | 'damage' | 'stress' | 'status' = 'turn';

    if (weaponOverride?.targetName) {
      extraNotes.push(`目标：【${weaponOverride.targetName}】`);
    }

    // 临时武器耐久与破损结算
    let halveBrokenMeleeDmg = false;
    if (weaponOverride?.tempWeapon) {
      const tw = weaponOverride.tempWeapon;
      const meta = TEMP_WEAPON_CATEGORIES[tw.category];
      if (tw.broken && weaponOverride.tempMode !== 'shatter') {
        extraNotes.push(`${meta.brokenNote}`);
        if (meta.isMeleeHalfOnBroken) {
          halveBrokenMeleeDmg = true;
        }
      }
      if (weaponOverride.tempMode === 'shatter') {
        nextState.tempWeapons = (nextState.tempWeapons ?? []).filter((x) => x.id !== tw.id);
        nextState.equippedHands = unequipItemFromHands(nextState.equippedHands, tw.id);
        extraNotes.push(`耗尽剩余耐久并报废！${meta.shatterNote}`);
      } else if (weaponOverride.tempMode === 'full_power') {
        const nextDur = tw.durability - 1;
        if (nextDur <= 0) {
          nextState.tempWeapons = (nextState.tempWeapons ?? []).filter((x) => x.id !== tw.id);
          extraNotes.push(`耐久归零，【${tw.name}】彻底损毁`);
        } else {
          nextState.tempWeapons = (nextState.tempWeapons ?? []).map((x) =>
            x.id === tw.id ? { ...x, durability: nextDur, broken: true } : x
          );
          extraNotes.push(`消耗 1 点耐久（余 ${nextDur}/${tw.maxDurability}），进入【破损】态`);
        }
      } else {
        extraNotes.push(`常规使用不耗耐久（余 ${tw.durability}/${tw.maxDurability}）`);
      }
    }

    let effectiveRollDamage = Boolean(weaponOverride?.rollDamage);
    let rangedPrimarySfxPlayed = false;
    let rangedRollForLog: ReturnType<typeof rollCoCCheck> | undefined;
    if (weaponOverride?.rangedAutoRoll && effectiveRollDamage) {
      const rCfg = weaponOverride.rangedAutoRoll;
      const skillVal = profile?.skills[rCfg.skillKey] ?? 20;
      const hitRoll = rollCoCCheck({
        target: skillVal,
        bonusDice: rCfg.bonusDice,
        penaltyDice: rCfg.penaltyDice,
      });
      rangedRollForLog = hitRoll;
      if (nextState.aidedAttackBonus) {
        nextState.aidedAttackBonus = false;
      }
      extraNotes.push(
        `射击检定(${rCfg.rangeNote}${rCfg.modNotes.length ? '｜' + rCfg.modNotes.join('、') : ''})：${formatRollSummary(hitRoll)}`
      );
      let jammedNow = false;
      if (
        weaponOverride.weapon?.malfunction &&
        hitRoll.total >= weaponOverride.weapon.malfunction
      ) {
        jammedNow = true;
        const wid = weaponOverride.weapon.id;
        nextState.weaponStates[wid] = { ...(nextState.weaponStates[wid] ?? {}), jammed: true };
        extraNotes.push(`出目 ${hitRoll.total} ≥ 故障值 ${weaponOverride.weapon.malfunction}：武器卡壳！`);
      }
      if (!jammedNow) {
        void broadcastSfx(
          resolveGunSfxSlot(
            weaponOverride.weapon?.category,
            rCfg.skillKey,
            weaponOverride.weapon?.name
          )
        );
        rangedPrimarySfxPlayed = true;
      }
      let concealedMiss = false;
      if (isSuccessLevel(hitRoll.level) && rCfg.concealment !== 'none') {
        const missPct = rCfg.concealment === 'total_50' ? 50 : 20;
        const cRoll = Math.floor(Math.random() * 100) + 1;
        if (cRoll <= missPct) {
          concealedMiss = true;
          extraNotes.push(`隐蔽失手检定 d100=${cRoll} ≤ ${missPct}%：子弹偏失！`);
        } else {
          extraNotes.push(`隐蔽失手检定 d100=${cRoll} > ${missPct}%：穿透隐蔽`);
        }
      }
      if (!isSuccessLevel(hitRoll.level) || concealedMiss) {
        effectiveRollDamage = false;
        dmgSummary = concealedMiss ? '隐蔽失手' : `未命中(${hitRoll.total})`;
      }
    }

    if (effectiveRollDamage && weaponOverride?.damageExpr && weaponOverride.damageExpr !== '0') {
      const dmgRoll = rollDiceFormula(weaponOverride.damageExpr, profile?.stats.db ?? '0');
      const finalDmg = halveBrokenMeleeDmg ? Math.max(1, Math.floor(dmgRoll.total / 2)) : dmgRoll.total;
      dmgSummary = `掷伤 ${finalDmg}`;
      extraNotes.push(
        halveBrokenMeleeDmg
          ? `破损半伤：原 ${dmgRoll.total} → 预计造成 ${finalDmg} 点伤害 (${weaponOverride.damageExpr})`
          : `预计造成 ${finalDmg} 点伤害 (${weaponOverride.damageExpr})`
      );
      logKind = 'damage';
    } else if (weaponOverride && weaponOverride.rollDamage === false) {
      extraNotes.push('仅宣告行动/未命中（未掷伤害）');
    }

    if (action.canUseHalfMoveBonus && targetToken.state.turn.moveUsed) {
      extraNotes.push('触发【半速留余】免费附带执行');
    }
    const effectiveAoOThreateners = filterAoOThreatenersForRangedShot({
      actionId: action.id,
      threateningEnemies,
      targetTokenId: attackTargetId || undefined,
      targetDistanceGrids: selectedTargetDist ?? undefined,
      hasPointBlankMaster: Boolean(profile?.feats.includes('point_blank_master')),
    });
    const shouldAutoTriggerAoO = Boolean(
      action.provokesAoO && effectiveAoOThreateners.length > 0
    );
    if (action.provokesAoO && effectiveAoOThreateners.length > 0) {
      extraNotes.push('若在敌方威胁范围内，引发借机攻击');
    }

    if (weaponOverride?.weapon) {
      const w = weaponOverride.weapon;
      const ws = nextState.weaponStates[w.id] ?? { ammo: w.maxAmmo };
      if (weaponOverride.markRegularThrown) {
        const dropPos =
          attackTargetId && sceneTokens[attackTargetId]
            ? sceneTokens[attackTargetId].position
            : targetToken.position;
        const det = detachWeaponForDrop({
          tokenId: targetToken.id,
          tokenName: displayName,
          state: nextState,
          profile,
          itemId: w.id,
        });
        if (det) {
          nextState = det.nextState;
          if (nextState.weaponStates[w.id]) {
            nextState.weaponStates[w.id] = { ...nextState.weaponStates[w.id], thrown: true, dropped: true };
          }
          await spawnDroppedWeaponToken({
            position: dropPos,
            gridDpi,
            metadata: det.metadata,
          });
          extraNotes.push(`【${det.weaponName}】已掷出落地并生成地图掉落物（走近至1格内可拾取）`);
        } else {
          nextState.weaponStates[w.id] = { ...ws, thrown: true };
          nextState.equippedHands = unequipItemFromHands(nextState.equippedHands, w.id);
          extraNotes.push(`【${w.name}】已掷出脱手（走近后可用「拾取物品」捡回）`);
        }
      } else if (typeof w.maxAmmo === 'number') {
        const curAmmo = typeof ws.ammo === 'number' ? ws.ammo : w.maxAmmo;
        const nextAmmo = Math.max(0, curAmmo - 1);
        nextState.weaponStates[w.id] = { ...ws, ammo: nextAmmo };
        extraNotes.push(`弹药 ${curAmmo}→${nextAmmo}/${w.maxAmmo}`);
        if (curAmmo > nextAmmo && targetToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: targetToken.id,
            charId: targetToken.state.charId,
            name: displayName,
            faction: 'pc',
            delta: { ammoSpent: curAmmo - nextAmmo },
          });
        }
      }
      if (w.category === 'handgun') {
        extraNotes.push('单手枪：可在移动中途拆分步数穿插开火');
      } else if (w.category === 'rifle') {
        extraNotes.push('步枪：单发直击可直接破坏加固机制节点');
      } else if (w.category === 'shotgun') {
        extraNotes.push('霰弹三段衰减：≤3格全伤 / 4–6格半伤 / 7–15格1/4伤');
      }
    }

    if (action.id === 'reload_weapon' || action.id === 'quick_reload_free') {
      let workingInv = profile?.inventory ? [...profile.inventory] : undefined;
      let invChanged = false;
      const reloadLogs: string[] = [];

      for (const w of carriedFirearms) {
        if (typeof w.maxAmmo === 'number') {
          const curWs = nextState.weaponStates[w.id];
          const curAmmo = typeof curWs?.ammo === 'number' ? curWs.ammo : w.maxAmmo;
          const needed = Math.max(0, w.maxAmmo - curAmmo);
          if (needed === 0 && !curWs?.jammed) continue;

          const ammoRes = consumeReserveAmmoForReload(workingInv, w, needed);
          if (ammoRes.hadReservePool) {
            workingInv = ammoRes.nextInventory;
            invChanged = true;
          }
          const finalAmmo = Math.min(w.maxAmmo, curAmmo + ammoRes.loaded);
          nextState.weaponStates[w.id] = {
            ...(curWs ?? {}),
            ammo: finalAmmo,
            jammed: false,
          };
          if (ammoRes.hadReservePool) {
            if (ammoRes.loaded < needed) {
              reloadLogs.push(`${w.name} 仅装填 ${ammoRes.loaded}/${needed} 发（备弹耗尽）`);
            } else if (needed > 0) {
              reloadLogs.push(`${w.name} 装填 ${ammoRes.loaded} 发（余备弹 ${ammoRes.remainingPool}）`);
            } else {
              reloadLogs.push(`${w.name} 排除卡壳`);
            }
          } else if (needed > 0) {
            reloadLogs.push(`${w.name} 补满至 ${finalAmmo}/${w.maxAmmo}`);
          }
        }
      }

      if (invChanged && profile && workingInv) {
        nextProfile = { ...profile, inventory: workingInv };
        await writeRoomRoster({
          ...roster,
          characters: {
            ...roster.characters,
            [profile.id]: nextProfile,
          },
        });
      }

      if (reloadLogs.length > 0) {
        extraNotes.push(reloadLogs.join('；'));
      } else if (carriedFirearms.length > 0) {
        extraNotes.push('枪械弹匣已满');
      }
    }

    let selfHarmDyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
    if (action.id === 'drop_prone') {
      nextState.statuses = addOrRefreshStatus(nextState.statuses, { id: 'prone' });
      extraNotes.push('已附加【俯卧】');
    } else if (action.id === 'fly_toggle_act') {
      const wasFlying = Boolean(
        nextState.flying || (nextState.extraBadges ?? []).includes('flying')
      );
      const nextFlying = !wasFlying;
      const cleanedBadges = (nextState.extraBadges ?? []).filter((b) => b !== 'flying');
      nextState.flying = nextFlying;
      nextState.flyAltitudeFeet = nextFlying ? nextState.flyAltitudeFeet ?? 10 : undefined;
      nextState.extraBadges = nextFlying ? [...cleanedBadges, 'flying'] : cleanedBadges;
      if (nextFlying) {
        nextState.inDifficultTerrain = false;
        nextState.statuses = nextState.statuses.filter((s) => s.id !== 'prone');
        extraNotes.push(
          `已升空进入【飞行】状态（高度 ${nextState.flyAltitudeFeet ?? 10} 尺）：亮出飞行徽章，无视地面困难地形与高空坠落边缘`
        );
      } else {
        extraNotes.push('已降落地面，结束【飞行】状态');
      }
      logKind = 'status';
    } else if (action.id === 'play_dead_free') {
      nextState.statuses = addOrRefreshStatus(nextState.statuses, { id: 'prone' });
      extraNotes.push('【装死脱仇】主动卧倒并伪装失能，仇恨焦点降至最低');
      logKind = 'status';
      if (targetToken.state.faction === 'pc') {
        await recordAggroEventsBatch([
          {
            actorTokenId: targetToken.id,
            actorName: displayName,
            kind: 'deaggro',
            amount: 2,
            summary: '装死脱仇（主动卧倒伪装失能）',
          },
        ]);
      }
    } else if (action.id === 'suppressive_fire_act') {
      const suppressGun =
        carriedFirearms.find((w) => isItemHeldInHands(w.id, targetToken.state, profile)) ??
        carriedFirearms[0];
      if (suppressGun && typeof suppressGun.maxAmmo === 'number') {
        const curWs = nextState.weaponStates[suppressGun.id] ?? {};
        const curAmmo = typeof curWs.ammo === 'number' ? curWs.ammo : suppressGun.maxAmmo;
        const spent = Math.min(2, curAmmo);
        const nextAmmo = Math.max(0, curAmmo - 2);
        nextState.weaponStates[suppressGun.id] = { ...curWs, ammo: nextAmmo };
        extraNotes.push(
          `【${suppressGun.name}】火力压制消耗 ${spent} 弹 (${curAmmo}→${nextAmmo}/${suppressGun.maxAmmo})`
        );
        if (spent > 0 && targetToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: targetToken.id,
            charId: targetToken.state.charId,
            name: displayName,
            faction: 'pc',
            delta: { ammoSpent: spent },
          });
        }
      }
      const supTargetTok =
        attackTargetId && attackTargetId !== targetToken.id ? sceneTokens[attackTargetId] : undefined;
      if (supTargetTok) {
        const supProf = roster.characters[supTargetTok.state.charId];
        const supName = supTargetTok.state.customName ?? supProf?.name ?? supTargetTok.name;
        const nextSupState: TokenCombatMetadata = {
          ...supTargetTok.state,
          statuses: addOrRefreshStatus(supTargetTok.state.statuses, {
            id: 'suppressed',
            remainingRounds: 1,
          }),
        };
        try {
          await writeTokenCombat(supTargetTok.id, () => nextSupState);
          await syncTokenHud(supTargetTok.id, nextSupState, {
            profile: supProf,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          });
          extraNotes.push(`【${supName}】已自动陷入【受压制】(1 轮，禁 5 尺快步，还击承受惩罚骰)`);
          logKind = 'status';
          if (targetToken.state.faction === 'pc') {
            await recordAggroEventsBatch([
              {
                actorTokenId: targetToken.id,
                actorName: displayName,
                targetTokenId: supTargetTok.id,
                targetName: supName,
                kind: 'control_mech',
                amount: 1,
                summary: '火力压制钉死目标',
              },
              {
                actorTokenId: targetToken.id,
                actorName: displayName,
                targetTokenId: supTargetTok.id,
                targetName: supName,
                kind: 'sound_light',
                amount: 2,
                summary: '火力压制连续枪声',
              },
            ]);
          }
        } catch {
          extraNotes.push(`目标【${supName}】棋子已锁定，请 KP 手动附加【受压制】`);
        }
      } else {
        extraNotes.push('提示：先在动作栏选定敌方目标再点火力压制，可自动为其挂【受压制】');
      }
    } else if (action.id === 'stand_up_prone') {
      nextState.statuses = removeStatus(nextState.statuses, 'prone');
      extraNotes.push('已解除【俯卧】（本轮移速改看半速标尺）');
    } else if (action.id === 'clear_dirty_trick') {
      const res = clearTemporaryDirtyTrickStatuses(nextState);
      nextState = res.nextToken;
      if (res.clearedIds.length > 0) {
        const labels = res.clearedIds.map((id) => `【${STATUS_LABELS[id] ?? id}】`).join('、');
        extraNotes.push(`擦除/摆脱临时负面状态：已解除 ${labels}`);
      } else {
        extraNotes.push('当前无带轮数的临时阴招/目眩状态可清除');
      }
    } else if (action.id === 'damocles_arm_free' && profile) {
      nextProfile = { ...profile, damocles: 'armed' };
      await writeRoomRoster({
        ...roster,
        characters: {
          ...roster.characters,
          [profile.id]: nextProfile,
        },
      });
      extraNotes.push('【达摩克里斯】已跨战斗开启，下次承受任意实质 HP 伤害即正式激活');
    } else if (action.id === 'self_harm_free') {
      const r = rollDiceFormula('1d3');
      const dmg = applyDamageToToken(nextState, profile, r.total, {
        ignoreArmor: true,
        fromEnemyAttack: false,
        sourceLabel: '自残',
      });
      nextState = {
        ...dmg.nextToken,
        usedSelfHarm: true,
        madnessCalmed: true,
        anomalySuppressedUntilRound: combat.round + 1,
      };
      nextState.statuses = removeStatus(removeStatus(nextState.statuses, 'fascinated'), 'confused');
      const damRes = await activateDamoclesInRoster(roster, profile, dmg.damoclesShouldActivate);
      if (damRes.updatedProfile) {
        nextProfile = damRes.updatedProfile;
      }
      extraNotes.push(
        `自损 ${dmg.actualHpLoss} HP (1d3=${r.total})，解除迷魂/困惑并压制疯狂 1 轮${
          dmg.notes.length > 0 ? `｜${dmg.notes.join('；')}` : ''
        }`
      );
      if (dmg.dyingDifficulty) {
        selfHarmDyingDiff = dmg.dyingDifficulty;
      }
    } else if (action.id === 'desperate_gamble_free') {
      const r = rollDiceFormula('2d6');
      const sr = applyStressToToken(nextState, profile, r.total);
      nextState = {
        ...sr.nextToken,
        usedDesperateGamble: true,
        turn: {
          ...sr.nextToken.turn,
          flatFooted: { ...sr.nextToken.turn.flatFooted, reactionExhausted: true },
        },
      };
      extraNotes.push(`强行重投：+${r.total} 压力 (2d6) 并陷入措手不及`);
      logKind = 'stress';
    } else if (action.id === 'self_breathe_pow' || action.id === 'hunt_breathe_move') {
      const formula = action.id === 'hunt_breathe_move' ? '3d10' : '2d10';
      const r = rollDiceFormula(formula);
      const sr = applyStressToToken(nextState, profile, -r.total);
      nextState = { ...sr.nextToken, usedSelfBreathe: true };
      extraNotes.push(`深呼吸成功（请确认 POW 过检）：压力 -${r.total} (${formula})`);
      logKind = 'stress';
    } else if (action.id === 'comic_relief_act') {
      const r = rollDiceFormula('1d8');
      nextState.usedComicRelief = true;
      extraNotes.push(`【幽你一默】声源吸引仇恨，30 尺内清醒人类同伴降低 ${r.total} 点压力 (1d8)`);
      logKind = 'stress';
    } else if (action.id === 'total_defense') {
      nextState.defensiveStance = 'total_defense';
      extraNotes.push(
        '进入【全防御】(至下回合初)：闪避对抗与范围闪避 +1 奖励骰，连续额外反应的惩罚骰减 1 级；期间禁止反击与借机攻击'
      );
      logKind = 'status';
    }

    let dyingDiff: 'regular' | 'hard' | 'extreme' | undefined = selfHarmDyingDiff;
    let dyingReason = selfHarmDyingDiff ? '自残导致濒死检定' : '0 HP 濒死强做标准动作导致伤口崩裂';
    if (applyDyingRupture) {
      const dmg = applyDyingRuptureInTransaction(nextState, nextProfile ?? profile);
      nextState = dmg.nextToken;
      if (dmg.dyingDifficulty) {
        dyingDiff = dmg.dyingDifficulty;
        dyingReason = '0 HP 濒死强做标准动作导致伤口崩裂';
      }
      if (dmg.damoclesShouldActivate) {
        const damRes = await activateDamoclesInRoster(roster, nextProfile ?? profile, true);
        if (damRes.updatedProfile) nextProfile = damRes.updatedProfile;
      }
      extraNotes.push(...dmg.notes);
    }

    const isRangedDirectAttack =
      action.id === 'ranged_shot' ||
      action.id === 'point_blank_shot' ||
      Boolean(weaponOverride?.weapon && isFirearmWeapon(weaponOverride.weapon));
    const rangedTargetTok =
      attackTargetId && attackTargetId !== targetToken.id ? sceneTokens[attackTargetId] : undefined;
    const rangedSneakEval =
      isRangedDirectAttack && rangedTargetTok
        ? evaluateSneakAttack({
            attackerState: targetToken.state,
            attackerProfile: nextProfile ?? profile,
            defenderState: rangedTargetTok.state,
            isRanged: true,
            distanceGrids:
              effectiveRangedDist ?? tacticalGeoBundle.tokenDistMap[rangedTargetTok.id] ?? 1,
            targetTotalConcealment:
              getEffectiveTargetConcealment(
                tacticalGeoBundle.selectedTactical?.lighting.concealment ?? 'none',
                rangedTargetTok.state
              ).concealment === 'total_50',
          })
        : null;
    if (rangedSneakEval?.forceDefenderFlatFooted) {
      extraNotes.push(
        `【偷袭】(${rangedSneakEval.reasons.join('、') || '隐匿偷袭'})：目标本击措手不及（禁闪避/反击，命中无额外奖励骰）`
      );
    } else if (rangedSneakEval?.blockedByRange && targetToken.state.ambushReady) {
      extraNotes.push('提示：目标超出 30 尺（6 格），本次远程射击无法触发偷袭');
    }

    if (
      effectiveRollDamage &&
      dmgSummary &&
      attackTargetId &&
      attackTargetId !== targetToken.id
    ) {
      const targetTok = sceneTokens[attackTargetId];
      if (targetTok) {
        const dmgMatch =
          dmgSummary.match(/(?:=>|=|＝)\s*(\d+)/) ?? dmgSummary.match(/(\d+)\s*$/);
        let rawDmg = dmgMatch ? parseInt(dmgMatch[1], 10) : 0;
        if (rawDmg > 0 && rangedSneakEval?.extraDamageFormula) {
          const sneakRoll = rollDiceFormula(rangedSneakEval.extraDamageFormula);
          rawDmg += sneakRoll.total;
          extraNotes.push(
            `偷袭精准伤 ${sneakRoll.expression}(${sneakRoll.breakdown})=${sneakRoll.total}（合并总伤 ${rawDmg}）`
          );
        }
        if (rawDmg > 0) {
          const targetProf = roster.characters[targetTok.state.charId];
          const targetLabel =
            targetTok.state.customName ?? targetProf?.name ?? targetTok.name;
          const dmgCommit = await commitDamageToToken({
            targetTokenId: targetTok.id,
            targetState: targetTok.state,
            targetProfile: targetProf,
            targetName: targetLabel,
            rawDamage: rawDmg,
            fromEnemyAttack: targetToken.state.faction === 'enemy',
            sourceLabel: `${displayName}·${label}`,
            combatRound: combat.round,
            combatActive: combat.active,
            roster,
            attacker: {
              tokenId: targetToken.id,
              name: displayName,
              faction: targetToken.state.faction,
            },
          });
          const dmgRes = dmgCommit.outcome;
          if (!dmgCommit.writeFailed) {
            const isEnemyDmgTarget =
              targetTok.state.faction === 'enemy' || targetProf?.kind === 'npc';
            const hpFoggedLog =
              isEnemyDmgTarget && !isEnemyHpRevealed(targetTok.state.charId, bestiary);
            const hpTail = hpFoggedLog
              ? `-${dmgRes.actualHpLoss} HP (伤势：${getWoundFogTier(dmgRes.nextToken.hp, dmgRes.nextToken.maxHp).label})`
              : `-${dmgRes.actualHpLoss} HP (剩余 ${dmgRes.nextToken.hp}/${dmgRes.nextToken.maxHp})`;
            extraNotes.push(
              `【${targetLabel}】受损：${dmgRes.notes.join('，') || hpTail}`
            );
            logKind = 'damage';
            if (targetToken.state.faction === 'pc') {
              const dealt = Math.max(0, dmgRes.actualHpLoss);
              await recordCombatStat({
                tokenId: targetToken.id,
                charId: targetToken.state.charId,
                name: displayName,
                faction: 'pc',
                delta: {
                  attacks: 1,
                  hits: 1,
                  damageDealt: dealt,
                  singleHitDamage: dealt,
                  singleHitWeapon: weaponOverride?.weapon?.name ?? weaponOverride?.tempWeapon?.name ?? label,
                  kills: targetTok.state.hp > 0 && dmgRes.nextToken.hp <= 0 ? 1 : 0,
                },
              });
            }
          } else {
            extraNotes.push(`目标【${targetLabel}】棋子已锁定，请 KP 手动扣除 ${rawDmg} 点伤害`);
          }
        }
      } else if (sceneDestructibles[attackTargetId]) {
        const dmgMatch =
          dmgSummary.match(/(?:=>|=|＝)\s*(\d+)/) ?? dmgSummary.match(/(\d+)\s*$/);
        const rawDmg = dmgMatch ? parseInt(dmgMatch[1], 10) : 0;
        if (rawDmg > 0) {
          const isRangedHit =
            action.id === 'point_blank_shot' ||
            Boolean(weaponOverride?.markRegularThrown) ||
            weaponOverride?.tempMode === 'shatter' ||
            Boolean(weaponOverride?.weapon && isFirearmWeapon(weaponOverride.weapon)) ||
            /shoot|ranged|throw/i.test(action.id);
          const res = await applyDestructibleDamageToScene(attackTargetId, rawDmg, {
            isRanged: isRangedHit,
            toolBypass: toolBypassHardness,
          });
          if (res) {
            extraNotes.push(...res.notes);
            logKind = 'damage';
            if (res.nowDestroyed && targetToken.state.faction === 'pc') {
              await recordCombatStat({
                tokenId: targetToken.id,
                charId: targetToken.state.charId,
                name: displayName,
                faction: 'pc',
                delta: { nodesDestroyed: 1 },
              });
            }
          }
        }
      }
    } else if (
      weaponOverride &&
      !effectiveRollDamage &&
      (action.id === 'point_blank_shot' ||
        Boolean(weaponOverride?.weapon && isFirearmWeapon(weaponOverride.weapon)) ||
        /shoot|ranged/i.test(action.id)) &&
      strayCoverId &&
      sceneDestructibles[strayCoverId]
    ) {
      const strayExpr = weaponOverride?.damageExpr || weaponOverride?.weapon?.damage;
      if (strayExpr && strayExpr !== '0') {
        const strayRoll = rollDiceFormula(strayExpr, '0');
        const res = await applyDestructibleDamageToScene(strayCoverId, strayRoll.total, {
          isRanged: true,
          toolBypass: false,
          isStray: true,
        });
        if (res) {
          dmgSummary = `流弹→${res.label}(-${res.actualLoss})`;
          extraNotes.push(...res.notes);
          logKind = 'damage';
        }
      }
    }

    if (isRangedDirectAttack && nextState.ambushReady) {
      nextState = { ...nextState, ambushReady: undefined, ambushStealthMeta: undefined };
    }
    if (weaponOverride?.fightingDefensively && nextState.defensiveStance !== 'total_defense') {
      nextState = { ...nextState, defensiveStance: 'fighting_defensively' };
      extraNotes.push('【防御式战斗】已激活(至下回合初)：闪避对抗与范围闪避 +1 奖励骰');
    }

    const recordEntry = `${label}${weaponOverride?.targetName ? `→${weaponOverride.targetName}` : ''}${dmgSummary ? `(${dmgSummary})` : ''}`;
    nextState.turn = {
      ...nextState.turn,
      turnRecords: [...(nextState.turn.turnRecords ?? []), recordEntry],
    };

    const titleTarget = weaponOverride?.targetName ? ` → ${weaponOverride.targetName}` : '';
    const titleDmg = dmgSummary ? ` (${dmgSummary})` : '';

    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 执行【${label}】${titleTarget}${titleDmg}`,
      extraNotes.join('；') || '已扣减对应行动槽',
      logKind,
      nextProfile,
      rangedRollForLog,
      rangedPrimarySfxPlayed
    );

    if (shouldAutoTriggerAoO) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        effectiveAoOThreateners,
        label
      );
    }

    if (dyingDiff) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: dyingReason,
      });
      await openExtensionModal('dying_check', {
        tokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: dyingReason,
      });
    }
  };

  const handleExecuteAoO = async (
    kind: 'normal' | 'trip' | 'grapple',
    action: ComputedActionMeta
  ) => {
    if (!targetToken || !computed) return;
    if (attackTargetId && sceneTokens[attackTargetId]) {
      const aooKind =
        kind === 'trip' ? 'aoo_trip' : kind === 'grapple' ? 'aoo_grapple' : 'aoo_normal';
      const eventId = `aoo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setConfirmState(null);
      await openExtensionModal('aoo_prompt', {
        eventId,
        provokerId: attackTargetId,
        attackers: targetToken.id,
        attackerId: targetToken.id,
        kind: aooKind,
        reason: '借机拦截',
      });
      return;
    }
    const targetTok = attackTargetId ? sceneTokens[attackTargetId] : undefined;
    const targetProf = targetTok ? roster.characters[targetTok.state.charId] : undefined;
    const targetName = targetTok
      ? targetTok.state.customName ?? targetProf?.name ?? targetTok.name
      : undefined;

    let nextSelfState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };

    let nextTargetState: TokenCombatMetadata | null = null;
    const notes: string[] = [];
    let label = '借机攻击';

    if (kind === 'normal') {
      label = '借机攻击 · 常规';
      if (targetName) notes.push(`目标：【${targetName}】`);
      notes.push(
        maneuverSucceeded
          ? '命中目标（请在检定器或目标血条结算武器伤害）'
          : '借机攻击未命中'
      );
    } else if (kind === 'trip') {
      label = '借机攻击 · 绊摔留人';
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          nextTargetState = {
            ...targetTok.state,
            statuses: addOrRefreshStatus(targetTok.state.statuses, { id: 'prone' }),
          };
        }
        notes.push('对抗成功：目标陷入【俯卧】并被迫中止移动');
      } else {
        notes.push('对抗失败：未能绊倒留住目标');
      }
    } else if (kind === 'grapple') {
      label = '借机攻击 · 擒抱留人';
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          nextTargetState = {
            ...targetTok.state,
            statuses: addOrRefreshStatus(targetTok.state.statuses, { id: 'grappled' }),
          };
        }
        notes.push('对抗成功：目标陷入【擒抱】（无法移动、破除隐形）');
      } else {
        notes.push('对抗失败：未能擒抱住目标');
      }
    }

    if (nextTargetState && targetTok) {
      const stateToWrite = nextTargetState;
      try {
        await writeTokenCombat(targetTok.id, () => stateToWrite);
        await syncTokenHud(targetTok.id, stateToWrite, {
          profile: targetProf,
          combatRound: combat.round,
        });
      } catch {
        notes.push('目标棋子已锁定，请 KP 手动更新对应状态');
      }
    }

    const recordTarget = targetName ? `→${targetName}` : '';
    nextSelfState.turn = {
      ...nextSelfState.turn,
      turnRecords: [
        ...(nextSelfState.turn.turnRecords ?? []),
        `${label}${recordTarget}(${maneuverSucceeded ? '成功' : '失败'})`,
      ],
    };

    const maneuverProvokesAoO = doesCombatManeuverProvokeAoO(kind, profile);
    setConfirmState(null);
    await commitTokenUpdate(
      nextSelfState,
      `${roundPrefix}${displayName} 执行【${label}】${recordTarget}（${maneuverSucceeded ? '成功' : '失败'}）`,
      notes.join('；'),
      maneuverSucceeded ? 'status' : 'turn'
    );
    if (maneuverProvokesAoO && threateningEnemies.length > 0) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        label
      );
    }
  };

  const handleExecuteSupport = async (
    kind: 'first_aid' | 'psychoanalysis' | 'aid_another',
    action: ComputedActionMeta,
    mode: 'success' | 'enhanced' | 'fail' | 'aid_atk' | 'aid_def'
  ) => {
    if (!targetToken || !computed) return;
    const targetTok = supportTargetId ? sceneTokens[supportTargetId] : undefined;
    const targetProf = targetTok ? roster.characters[targetTok.state.charId] : undefined;
    const targetName = targetTok
      ? targetTok.state.customName ?? targetProf?.name ?? targetTok.name
      : '未指定目标';

    let nextSelfState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };

    const isSelfTarget = Boolean(targetTok && targetTok.id === targetToken.id);
    let nextTargetState: TokenCombatMetadata | null = null;
    const notes: string[] = [];
    let label = '支援动作';
    let logKind: 'turn' | 'status' | 'stress' | 'damage' | 'roll' = 'status';
    let targetDyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
    let supportRoll: ReturnType<typeof rollCoCCheck> | undefined;

    if (kind === 'first_aid') {
      label = '急救';
      const firstAidSkill = profile?.skills.first_aid ?? 30;
      const rollRes = rollCoCCheck({
        target: firstAidSkill,
        bonusDice: firstAidModDice > 0 ? firstAidModDice : 0,
        penaltyDice: firstAidModDice < 0 ? -firstAidModDice : 0,
      });
      supportRoll = rollRes;
      notes.push(`急救(${firstAidSkill})：${formatRollSummary(rollRes)}`);
      if (
        targetTok &&
        (rollRes.level === 'critical' ||
          rollRes.level === 'extreme' ||
          rollRes.level === 'hard' ||
          rollRes.level === 'regular')
      ) {
        const base = isSelfTarget
          ? nextSelfState
          : { ...targetTok.state, statuses: [...targetTok.state.statuses] };
        const hasEnhancedFeat = Boolean(profile?.feats.includes('enhanced_first_aid'));
        const useD3 = rollRes.level === 'critical' || hasEnhancedFeat;
        const healRoll = useD3 ? rollDiceFormula('1d3') : null;
        const healAmt = healRoll ? healRoll.total : 1;
        const healRes = applyHealToToken(base, healAmt, {
          clearBleeding: true,
          isFirstAidRevive: true,
          enhancedFirstAid: hasEnhancedFeat,
        });
        const actualHeal = healRes.healed;
        if (targetToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: targetToken.id,
            charId: targetToken.state.charId,
            name: displayName,
            faction: 'pc',
            delta: {
              healingDone: Math.max(1, actualHeal),
              teamAssists: isSelfTarget ? 0 : 1,
              crits: rollRes.level === 'critical' ? 1 : 0,
              extremes: rollRes.level === 'extreme' ? 1 : 0,
            },
          });
        }
        if (isSelfTarget) {
          nextSelfState = healRes.nextToken;
        } else {
          nextTargetState = healRes.nextToken;
        }
        const tag = rollRes.level === 'critical' ? '大成功' : hasEnhancedFeat ? '强化急救' : '';
        notes.push(
          `急救成功${tag ? `(${tag})` : ''}！目标【${targetName}】：${
            healRes.notes.join('；') || `当前 HP ${healRes.nextToken.hp}/${healRes.nextToken.maxHp}`
          }${healRoll && actualHeal > 0 ? ` (1d3=${healRoll.total})` : ''}`
        );
      } else if (targetTok && rollRes.level === 'fumble') {
        logKind = 'damage';
        const base = isSelfTarget
          ? nextSelfState
          : { ...targetTok.state, statuses: [...targetTok.state.statuses] };
        const dmgRes = applyDamageToToken(base, targetProf, 1, {
          ignoreArmor: true,
          fromEnemyAttack: false,
          sourceLabel: '急救大失败加重伤势',
        });
        if (isSelfTarget) {
          nextSelfState = dmgRes.nextToken;
        } else {
          nextTargetState = dmgRes.nextToken;
        }
        if (dmgRes.damoclesShouldActivate) {
          await activateDamoclesInRoster(roster, targetProf, true);
        }
        targetDyingDiff = dmgRes.dyingDifficulty;
        if (targetToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: targetToken.id,
            charId: targetToken.state.charId,
            name: displayName,
            faction: 'pc',
            delta: { fumbles: 1 },
          });
        }
        notes.push(
          `急救大失败！包扎失误加重伤势，目标【${targetName}】-1 HP（当前 ${dmgRes.nextToken.hp}/${dmgRes.nextToken.maxHp}）${
            dmgRes.notes.length > 0 ? `｜${dmgRes.notes.join('；')}` : ''
          }`
        );
      } else {
        notes.push(`对【${targetName}】急救检定失败，未能止血或恢复 HP`);
        logKind = 'roll';
      }
    } else if (kind === 'psychoanalysis') {
      label = '精神分析/安抚';
      logKind = 'stress';
      const psychoSkill = profile?.skills.psychoanalysis ?? 1;
      const rollRes = rollCoCCheck({
        target: psychoSkill,
        bonusDice: psychoModDice > 0 ? psychoModDice : 0,
        penaltyDice: psychoModDice < 0 ? -psychoModDice : 0,
      });
      supportRoll = rollRes;
      notes.push(`精神分析(${psychoSkill})：${formatRollSummary(rollRes)}`);
      if (targetTok && (rollRes.level === 'critical' || rollRes.level === 'extreme' || rollRes.level === 'hard' || rollRes.level === 'regular')) {
        const base = isSelfTarget ? nextSelfState : { ...targetTok.state, statuses: [...targetTok.state.statuses] };
        const formula = rollRes.level === 'critical' || rollRes.level === 'extreme' ? '3d10' : '2d10';
        const r = rollDiceFormula(formula);
        const hasFieldCounselor = Boolean(!isSelfTarget && profile?.feats.includes('field_counselor'));
        const extraCounselor = hasFieldCounselor ? rollDiceFormula('1d6') : null;
        const totalStressDrop = r.total + (extraCounselor ? extraCounselor.total : 0);
        const sr = applyStressToToken(base, targetProf, -totalStressDrop);
        let nextStatuses = sr.nextToken.statuses;
        for (const st of ['panicked', 'frightened', 'confused', 'fascinated'] as const) {
          nextStatuses = removeStatus(nextStatuses, st);
        }
        const updated: TokenCombatMetadata = {
          ...sr.nextToken,
          statuses: nextStatuses,
          madnessCalmed: true,
        };
        if (isSelfTarget) {
          nextSelfState = updated;
        } else {
          nextTargetState = updated;
        }
        notes.push(
          `安抚成功！目标【${targetName}】：-${totalStressDrop} 压力 (${formula}${extraCounselor ? `+战地安抚1d6=${extraCounselor.total}` : ''})，当前压力 ${updated.stress}/${updated.stressMax}，已压制疯狂并解除惊惧/恐慌/困惑`
        );
        if (targetToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: targetToken.id,
            charId: targetToken.state.charId,
            name: displayName,
            faction: 'pc',
            delta: {
              stressHealed: Math.max(1, totalStressDrop),
              teamAssists: isSelfTarget ? 0 : 1,
              crits: rollRes.level === 'critical' ? 1 : 0,
              extremes: rollRes.level === 'extreme' ? 1 : 0,
            },
          });
        }
      } else if (targetTok && rollRes.level === 'fumble') {
        const base = isSelfTarget ? nextSelfState : { ...targetTok.state, statuses: [...targetTok.state.statuses] };
        const r = rollDiceFormula('1d6');
        const sr = applyStressToToken(base, targetProf, r.total);
        if (isSelfTarget) {
          nextSelfState = sr.nextToken;
        } else {
          nextTargetState = sr.nextToken;
        }
        notes.push(
          `安抚大失败！言语刺激适得其反，目标【${targetName}】压力 +${r.total} (1d6)，当前 ${sr.nextToken.stress}/${sr.nextToken.stressMax}`
        );
        if (sr.triggeredThreshold50) {
          await sendBroadcast({ type: 'PROMPT_THRESHOLD_50', targetTokenId: targetTok.id, options: ['deafened', 'dazzled', 'nauseated', 'exhausted'] });
        }
        if (sr.triggeredOverload100 && sr.overloadAnomaly) {
          await sendBroadcast({
            type: 'PROMPT_OVERLOAD_100',
            targetTokenId: targetTok.id,
            anomalyId: sr.overloadAnomaly.id,
            solidified: sr.solidifiedUsed,
          });
        }
      } else {
        notes.push(`对【${targetName}】安抚失败，压力未变化`);
        logKind = 'roll';
      }
    } else if (kind === 'aid_another') {
      label = mode === 'aid_def' ? '援助他人 · 防御' : '援助他人 · 攻击';
      if (targetTok && !isSelfTarget) {
        const base = { ...targetTok.state, statuses: [...targetTok.state.statuses] };
        nextTargetState =
          mode === 'aid_def'
            ? { ...base, aidedDefenseBonus: true }
            : { ...base, aidedAttackBonus: true };
      }
      notes.push(
        mode === 'aid_def'
          ? `援助成功：【${targetName}】下次防御/闪避检定自动 +1 奖励骰`
          : `援助成功：【${targetName}】下次攻击检定自动 +1 奖励骰`
      );
    }

    if (nextTargetState && targetTok) {
      const stateToWrite = nextTargetState;
      try {
        await writeTokenCombat(targetTok.id, () => stateToWrite);
        await syncTokenHud(targetTok.id, stateToWrite, {
          profile: targetProf,
          combatRound: combat.round,
        });
      } catch {
        notes.push(`目标【${targetName}】棋子已锁定，请 KP 手动更新血条/压力条`);
      }
    }

    let dyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
    if (action.triggersDyingRuptureWarning) {
      const dmg = applyDyingRuptureInTransaction(nextSelfState, profile);
      nextSelfState = dmg.nextToken;
      dyingDiff = dmg.dyingDifficulty;
      if (dmg.damoclesShouldActivate) {
        await activateDamoclesInRoster(roster, profile, true);
      }
      notes.push(...dmg.notes);
    }

    nextSelfState.turn = {
      ...nextSelfState.turn,
      turnRecords: [
        ...(nextSelfState.turn.turnRecords ?? []),
        `${label}→${targetName}`,
      ],
    };

    if (action.provokesAoO && threateningEnemies.length > 0) {
      void triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        label
      );
    }

    setConfirmState(null);
    await commitTokenUpdate(
      nextSelfState,
      `${roundPrefix}${displayName} 执行【${label}】→ ${targetName}`,
      notes.join('；'),
      logKind,
      profile,
      supportRoll
    );

    if (targetDyingDiff && targetTok) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: targetTok.id,
        difficulty: targetDyingDiff,
        reason: `${displayName} 急救大失败加重伤势`,
      });
    }

    if (dyingDiff) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: '濒死强做标准动作崩裂',
      });
    }
  };

  const handleExecuteManeuver = async (kind: ManeuverKind, action: ComputedActionMeta) => {
    if (!targetToken || !computed) return;
    if (attackTargetId && sceneTokens[attackTargetId]) {
      const opened = await openAttackReactionModal(action, {
        kind,
        dirtyTrick: kind === 'dirty_trick' ? dirtyTrickStatus : undefined,
      });
      if (opened) return;
    }
    const targetTok = attackTargetId ? sceneTokens[attackTargetId] : undefined;
    const targetProf = targetTok ? roster.characters[targetTok.state.charId] : undefined;
    const targetName = targetTok ? targetTok.state.customName ?? targetProf?.name ?? targetTok.name : undefined;

    let nextSelfState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };

    let nextTargetState: TokenCombatMetadata | null = null;
    const notes: string[] = [];
    let label = '战技';

    if (nearbyAllies > 0) {
      notes.push('同伴邻接协同：战技对抗 +1 奖励骰');
    }

    if (kind === 'escape_grapple') {
      label = '战技 · 挣脱擒抱';
      if (maneuverSucceeded) {
        nextSelfState.statuses = removeStatus(
          removeStatus(nextSelfState.statuses, 'grappled'),
          'pinned'
        );
        notes.push('对抗成功：已解除自身【擒抱】状态');
      } else {
        notes.push('对抗失败：仍处于【擒抱】状态');
      }
    } else if (kind === 'bull_rush') {
      label = '战技 · 推撞';
      if (targetName) notes.push(`目标：【${targetName}】`);
      notes.push(
        maneuverSucceeded
          ? '对抗成功：将目标推开 5–10 尺（1–2 格）'
          : '对抗失败：未能撼动目标站位'
      );
    } else if (kind === 'overrun') {
      label = '战技 · 闯越';
      if (targetName) notes.push(`目标：【${targetName}】`);
      notes.push(
        maneuverSucceeded
          ? '对抗成功：可直接穿过目标方格（若目标主动让路可免对抗通过）'
          : '对抗失败：被迫停在目标面前的方格内'
      );
    } else if (kind === 'trip') {
      label = '战技 · 绊摔';
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          nextTargetState = {
            ...targetTok.state,
            statuses: addOrRefreshStatus(targetTok.state.statuses, { id: 'prone' }),
          };
        }
        notes.push('对抗成功：目标陷入【俯卧】状态');
      } else {
        notes.push('对抗失败：未能绊倒目标');
      }
    } else if (kind === 'disarm') {
      label = '战技 · 缴械';
      if (targetName) notes.push(`目标：【${targetName}】`);
      notes.push(
        maneuverSucceeded
          ? '对抗成功：击落或夺取目标手持武器/关键物品（由 DM 裁定掉落位置）'
          : '对抗失败：目标牢牢握住了物品'
      );
    } else if (kind === 'grapple') {
      label = '战技 · 擒抱';
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          nextTargetState = {
            ...targetTok.state,
            statuses: addOrRefreshStatus(targetTok.state.statuses, { id: 'grappled' }),
          };
        }
        if (shouldGrappleMakeAttackerFlatFooted(profile)) {
          nextSelfState.turn = {
            ...nextSelfState.turn,
            flatFooted: { ...nextSelfState.turn.flatFooted, reactionExhausted: true },
          };
          notes.push('对抗成功：目标陷入【擒抱】（无法移动、破除隐形，下轮可继续压制）；自身维持擒抱陷入【措手不及】');
        } else {
          notes.push('对抗成功：目标陷入【擒抱】（无法移动、破除隐形）；【关节擒拿】免除自身陷入措手不及');
        }
      } else {
        notes.push('对抗失败：未能控住目标');
      }
    } else if (kind === 'pin') {
      label = '战技 · 压制';
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          const withPinned = addOrRefreshStatus(targetTok.state.statuses, { id: 'pinned' });
          nextTargetState = {
            ...targetTok.state,
            statuses: addOrRefreshStatus(withPinned, { id: 'helpless' }),
          };
        }
        if (shouldGrappleMakeAttackerFlatFooted(profile)) {
          nextSelfState.turn = {
            ...nextSelfState.turn,
            flatFooted: { ...nextSelfState.turn.flatFooted, reactionExhausted: true },
          };
          notes.push('对抗成功：二阶段压制生效，目标陷入【压制】与【无助】状态；自身维持压制陷入【措手不及】');
        } else {
          notes.push('对抗成功：二阶段压制生效，目标陷入【压制】与【无助】状态；【关节擒拿】免除自身陷入措手不及');
        }
      } else {
        notes.push('对抗失败：未能完成压制');
      }
    } else if (kind === 'dirty_trick') {
      const stLabel = STATUS_LABELS[dirtyTrickStatus];
      label = `战技 · 阴招(${stLabel})`;
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          nextTargetState = {
            ...targetTok.state,
            statuses: addOrRefreshStatus(targetTok.state.statuses, { id: dirtyTrickStatus }),
          };
        }
        notes.push(`对抗成功：目标陷入【${stLabel}】状态`);
      } else {
        notes.push('对抗失败：阴招被目标识破');
      }
    } else if (kind === 'feint') {
      label = '战技 · 虚招';
      if (targetName) notes.push(`目标：【${targetName}】`);
      if (maneuverSucceeded) {
        if (targetTok) {
          nextTargetState = {
            ...targetTok.state,
            turn: {
              ...targetTok.state.turn,
              flatFooted: {
                ...targetTok.state.turn.flatFooted,
                reactionExhausted: true,
              },
            },
          };
        }
        notes.push('对抗成功：假动作骗出破绽，目标陷入【措手不及】');
      } else {
        notes.push('对抗失败：目标识破了虚招');
      }
    }

    if (nextTargetState && targetTok) {
      const stateToWrite = nextTargetState;
      try {
        await writeTokenCombat(targetTok.id, () => stateToWrite);
        await syncTokenHud(targetTok.id, stateToWrite, {
          profile: targetProf,
          combatRound: combat.round,
        });
      } catch {
        notes.push('目标棋子已锁定，请 KP 手动更新对应状态');
      }
    }

    let dyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
    if (action.triggersDyingRuptureWarning) {
      const dmg = applyDyingRuptureInTransaction(nextSelfState, profile);
      nextSelfState = dmg.nextToken;
      dyingDiff = dmg.dyingDifficulty;
      if (dmg.damoclesShouldActivate) {
        await activateDamoclesInRoster(roster, profile, true);
      }
      notes.push(...dmg.notes);
    }

    const recordTarget = kind === 'escape_grapple' || !targetName ? '' : `→${targetName}`;
    nextSelfState.turn = {
      ...nextSelfState.turn,
      turnRecords: [
        ...(nextSelfState.turn.turnRecords ?? []),
        `${label}${recordTarget}(${maneuverSucceeded ? '成功' : '失败'})`,
      ],
    };

    const maneuverProvokesAoO = doesCombatManeuverProvokeAoO(kind, profile);
    setConfirmState(null);
    await commitTokenUpdate(
      nextSelfState,
      `${roundPrefix}${displayName} 执行【${label}】${recordTarget}（${maneuverSucceeded ? '成功' : '失败'}）`,
      notes.join('；'),
      maneuverSucceeded ? 'status' : 'turn'
    );
    if (maneuverProvokesAoO && threateningEnemies.length > 0) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        label
      );
    }

    if (dyingDiff) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: '0 HP 濒死强做标准动作导致伤口崩裂',
      });
      await openExtensionModal('dying_check', {
        tokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: '0 HP 濒死强做标准动作导致伤口崩裂',
      });
    }
  };

  const handleFreeDropWeapon = async (itemId: string) => {
    if (!targetToken) return;
    const det = detachWeaponForDrop({
      tokenId: targetToken.id,
      tokenName: displayName,
      state: targetToken.state,
      profile,
      itemId,
    });
    if (!det) return;
    await spawnDroppedWeaponToken({
      position: targetToken.position,
      gridDpi,
      metadata: det.metadata,
    });
    const nextState: TokenCombatMetadata = {
      ...det.nextState,
      turn: {
        ...det.nextState.turn,
        turnRecords: [...(det.nextState.turn.turnRecords ?? []), `自由丢弃【${det.weaponName}】`],
      },
    };
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 松手丢弃【${det.weaponName}】（自由动作）`,
      `已掉落在脚下并生成地图掉落物（不消耗行动槽），当前持械：${formatHandsSummary(nextState, profile)}`,
      'turn'
    );
  };

  const handlePickupGroundWeapon = async (
    drop: (typeof sceneDroppedWeapons)[string],
    action: ComputedActionMeta
  ) => {
    if (!targetToken || !computed) return;
    if (profile?.kind === 'animal') {
      if (targetToken.state.animalCarriedDrop) {
        await OBR.notification.show('口中已叼有物品，请先使用自由动作【放下物品】', 'WARNING');
        return;
      }
      await syncOwnerLightOverlays({
        ownerItemId: drop.id,
        ownerPos: drop.position,
        dpi: gridDpi || 150,
        litItems: [],
      });
      await OBR.scene.items.deleteItems([drop.id]).catch(() => {});
      const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
      nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), `叼起【${drop.name}】`];
      const nextState: TokenCombatMetadata = {
        ...targetToken.state,
        animalCarriedDrop: {
          label: drop.name,
          dropMeta: drop.meta,
        },
        turn: nextTurn,
      };
      setConfirmState(null);
      await commitTokenUpdate(
        nextState,
        `${roundPrefix}${displayName} 叼起地上的【${drop.name}】`,
        '已稳稳叼在口中（叼物期间暂停撕咬攻击；移动至主人或同伴身旁后可用自由动作【放下物品】交接）',
        'turn'
      );
      if (drop.meta.kind === 'item' && drop.meta.inventoryItem?.lightSpec?.lit) {
        await syncOwnerLightOverlays({
          ownerItemId: targetToken.id,
          ownerPos: targetToken.position,
          ownerRotation: targetToken.rotation ?? 0,
          dpi: gridDpi || 150,
          litItems: [drop.meta.inventoryItem],
        });
      }
      if (action.provokesAoO && threateningEnemies.length > 0) {
        await triggerAoOFromAction(
          targetToken.id,
          targetToken.state.charId,
          threateningEnemies,
          `叼起【${drop.name}】`
        );
      }
      return;
    }
    if (drop.meta.kind === 'item' && drop.meta.inventoryItem && profile) {
      const groundItem = drop.meta.inventoryItem;
      const newInvId = makeInventoryId('inv');
      const pickedItem = {
        ...groundItem,
        id: newInvId,
        location: 'carried' as const,
        bodySlot: '拾取',
      };
      await syncOwnerLightOverlays({
        ownerItemId: drop.id,
        ownerPos: drop.position,
        dpi: gridDpi || 150,
        litItems: [],
      });
      await OBR.scene.items.deleteItems([drop.id]).catch(() => {});
      const updatedProf = await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        inventory: [...(prev.inventory ?? []), pickedItem],
      }));
      const curHands = getEffectiveHands(targetToken.state, updatedProf ?? profile);
      const emptyHand = findEmptyHandSlot(curHands);
      const shouldHold = getItemEquipSlot(pickedItem) === 'hand' && emptyHand;
      const nextHands = shouldHold
        ? equipItemToHand(curHands, newInvId, false, emptyHand)
        : curHands;
      const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
      nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), `拾取【${pickedItem.name}】`];
      const nextState: TokenCombatMetadata = {
        ...targetToken.state,
        equippedHands: { ...nextHands, initialized: true },
        turn: nextTurn,
      };
      const eq = computeEffectiveEquipment(updatedProf ?? profile, nextState);
      nextState.armor = eq.totalArmor;
      setConfirmState(null);
      await commitTokenUpdate(
        nextState,
        `${roundPrefix}${displayName} 拾起地上的【${pickedItem.name}】`,
        `已收纳至物品栏${shouldHold ? '并自动握入手中' : ''}，当前持械：${formatHandsSummary(nextState, updatedProf ?? profile)}`,
        'turn'
      );
      if (updatedProf && pickedItem.lightSpec?.lit) {
        await syncOwnerLightOverlays({
          ownerItemId: targetToken.id,
          ownerPos: targetToken.position,
          ownerRotation: targetToken.rotation ?? 0,
          dpi: gridDpi || 150,
          litItems: (updatedProf.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
        });
      }
      if (action.provokesAoO && threateningEnemies.length > 0) {
        await triggerAoOFromAction(
          targetToken.id,
          targetToken.state.charId,
          threateningEnemies,
          `拾取【${pickedItem.name}】`
        );
      }
      return;
    }
    const res = applyPickupDroppedWeapon({
      pickerTokenId: targetToken.id,
      state: targetToken.state,
      profile,
      dropMeta: drop.meta,
    });
    const nextTurn = consumeActionInTurn(res.nextState.turn, action);
    nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), `拾取【${res.weaponName}】`];
    const nextState: TokenCombatMetadata = {
      ...res.nextState,
      turn: nextTurn,
    };
    await OBR.scene.items.deleteItems([drop.id]).catch(() => {});
    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 拾起地上的【${res.weaponName}】`,
      `${res.recoveredOwn ? '已收回原有武器' : '已跨人拾取并继承剩余弹药与耐久'}，当前持械：${formatHandsSummary(nextState, profile)}`,
      'turn'
    );
    if (action.provokesAoO && threateningEnemies.length > 0) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        `拾取【${res.weaponName}】`
      );
    }
  };

  const handleAnimalDropCarriedItem = async (action: ComputedActionMeta) => {
    if (!targetToken || !computed || !targetToken.state.animalCarriedDrop) return;
    const carried = targetToken.state.animalCarriedDrop;
    setBusy(true);
    try {
      await syncOwnerLightOverlays({
        ownerItemId: targetToken.id,
        ownerPos: targetToken.position,
        dpi: gridDpi || 150,
        litItems: [],
      });
      await spawnDroppedWeaponToken({
        position: targetToken.position,
        gridDpi: gridDpi || 150,
        metadata: carried.dropMeta,
        rotationDeg: targetToken.rotation ?? 0,
      });
    } finally {
      setBusy(false);
    }
    const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
    nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), `放下【${carried.label}】`];
    const nextState: TokenCombatMetadata = {
      ...targetToken.state,
      animalCarriedDrop: undefined,
      turn: nextTurn,
    };
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 放下口中的【${carried.label}】（自由动作）`,
      '物品已放回当前格地面供邻接同伴拾取，同时恢复撕咬攻击能力',
      'turn'
    );
  };

  const handleRetrieveThrownWeapon = async (weapon: WeaponProfile, action: ComputedActionMeta) => {
    if (!targetToken) return;
    const nextState = {
      ...targetToken.state,
      weaponStates: {
        ...targetToken.state.weaponStates,
        [weapon.id]: {
          ...(targetToken.state.weaponStates[weapon.id] ?? {}),
          thrown: false,
          dropped: false,
        },
      },
      equippedHands: autoEquipPickedItem(targetToken.state.equippedHands, weapon.id, isTwoHandedWeapon(weapon)),
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };
    nextState.turn = {
      ...nextState.turn,
      turnRecords: [...(nextState.turn.turnRecords ?? []), `捡回【${weapon.name}】`],
    };
    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 捡回【${weapon.name}】`,
      '武器已重新握持恢复可用（若在敌方威胁格内弯腰拾取将引发借机攻击）',
      'turn'
    );
  };

  const handleCreateTempWeapon = async (action: ComputedActionMeta, mode: 'pickup' | 'lucky', freeKpAssign = false) => {
    if (!targetToken) return;
    const hasBrawler = Boolean(
      profile?.feats.includes('improvised_brawler') ||
        hasFeatByKeyword(profile?.feats, ['improvised', 'brawler', 'temp_weapon', 'handy'])
    );
    const hasScavenger = Boolean(
      profile?.feats.includes('scavenger_luck') ||
        hasFeatByKeyword(profile?.feats, ['scavenger', 'luck_find', 'lucky'])
    );
    const luckCost = freeKpAssign ? 0 : hasScavenger ? 5 : 10;

    const item = createTempWeapon({
      category: newTempCat,
      name: newTempName,
      damage: newTempDmg,
      hasImprovisedBrawler: hasBrawler,
    });
    const catMeta = TEMP_WEAPON_CATEGORIES[newTempCat];

    let nextProfile = profile;
    if (mode === 'lucky' && profile && isGm) {
      const nextLuck = Math.max(0, profile.stats.luck - luckCost);
      nextProfile = { ...profile, stats: { ...profile.stats, luck: nextLuck } };
      await writeRoomRoster({
        ...roster,
        characters: { ...roster.characters, [profile.id]: nextProfile },
      });
    }

    const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
    nextTurn.turnRecords = [
      ...(nextTurn.turnRecords ?? []),
      `${mode === 'lucky' ? '寻找临时武器' : '拾取临时武器'}【${item.name}】`,
    ];

    const nextState = {
      ...targetToken.state,
      usedLuckyFind: mode === 'lucky' && !freeKpAssign ? true : targetToken.state.usedLuckyFind,
      tempWeapons: [...(targetToken.state.tempWeapons ?? []), item],
      equippedHands: autoEquipPickedItem(targetToken.state.equippedHands, item.id, isTwoHandedTempWeapon(item)),
      turn: nextTurn,
    };

    setConfirmState(null);
    setNewTempName('');

    const title =
      mode === 'lucky'
        ? `${roundPrefix}${displayName} 发动【寻找临时武器】获得【${item.name}】`
        : `${roundPrefix}${displayName} 拾取临时武器【${item.name}】`;
    const detail =
      mode === 'lucky'
        ? freeKpAssign ? `检定成功 · KP指定（0幸运）｜类型：${catMeta.label}，伤害 ${item.damage}，耐久 ${item.durability}/${item.maxDurability}` : `消耗 ${luckCost} 点幸运${hasScavenger ? '(幸运拾荒减半)' : ''}｜类型：${catMeta.label}，伤害 ${item.damage}，耐久 ${item.durability}/${item.maxDurability}`
        : `类型：${catMeta.label}，伤害 ${item.damage}，耐久 ${item.durability}/${item.maxDurability}（在敌方威胁格内拾取引发借机）`;

    await commitTokenUpdate(nextState, title, detail, 'turn', nextProfile);
    if (mode === 'pickup' && action.provokesAoO && threateningEnemies.length > 0) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        `拾取【${item.name}】`
      );
    }
  };

  const handleEquipHandAction = async (
    action: ComputedActionMeta,
    itemId: string | null,
    itemName: string,
    twoHanded: boolean,
    slot: 'left' | 'right' | 'both',
    mode: 'equip' | 'unequip'
  ) => {
    if (!targetToken || !computed) return;
    const curHands = getEffectiveHands(targetToken.state, profile);
    const nextHands =
      mode === 'unequip'
        ? itemId
          ? unequipItemFromHands(curHands, itemId) ?? { left: null, right: null, initialized: true }
          : clearHandSlot(curHands, slot)
        : itemId
        ? equipItemToHand(curHands, itemId, twoHanded, slot)
        : clearHandSlot(curHands, slot);

    const equippedWeaponObj = itemId ? profile?.weapons.find((w) => w.id === itemId) : undefined;
    const isQuickDrawFree = Boolean(
      mode === 'equip' &&
        profile?.feats.includes('quick_draw') &&
        equippedWeaponObj?.category === 'handgun'
    );
    const nextTurn = isQuickDrawFree
      ? {
          ...pushUndoSnapshot(targetToken.state.turn, curHands),
          turnRecords: [...(targetToken.state.turn.turnRecords ?? [])],
        }
      : (() => {
          const consumed = consumeActionInTurn(targetToken.state.turn, action);
          if (consumed.undoStack.length > 0) {
            const topIdx = consumed.undoStack.length - 1;
            consumed.undoStack = consumed.undoStack.map((snap, idx) =>
              idx === topIdx ? { ...snap, equippedHandsSnapshot: { ...curHands } } : snap
            );
          }
          return consumed;
        })();
    const desc =
      mode === 'unequip'
        ? `收起${itemId ? `【${itemName}】` : slot === 'both' ? '双手武器' : slot === 'left' ? '左手武器' : '右手武器'}`
        : `${twoHanded || slot === 'both' ? '双手' : slot === 'left' ? '左手' : '右手'}${
            isQuickDrawFree ? '快手拔出(自由)' : '拔出'
          }【${itemName}】`;
    nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), desc];

    const nextState: TokenCombatMetadata = {
      ...targetToken.state,
      equippedHands: { ...nextHands, initialized: true },
      turn: nextTurn,
    };
    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} ${desc}`,
      `当前持械：${formatHandsSummary(nextState, profile)}`,
      'turn'
    );
  };

  const handleConfirmReadyAction = async (action: ComputedActionMeta) => {
    if (!targetToken || !computed) return;
    const tpl = READY_TEMPLATES.find((t) => t.kind === readyTemplate) ?? READY_TEMPLATES[0];
    const pickedW =
      profile?.weapons.find((w) => w.id === readyWeaponId) ??
      profile?.weapons.find((w) => isItemHeldInHands(w.id, targetToken.state, profile));

    const watchTargetLabel =
      readyWatchTargetId === '__any_ally__'
        ? '任意友军'
        : readyWatchTargetId && sceneTokens[readyWatchTargetId]
        ? sceneTokens[readyWatchTargetId].state.customName ??
          roster.characters[sceneTokens[readyWatchTargetId].state.charId]?.name ??
          sceneTokens[readyWatchTargetId].name
        : '任意敌方';

    if (readyTemplate !== 'brace_charge' && readyWatchTriggerKind === 'enter_cell') {
      setConfirmState(null);
      await activateReadyWatchZoneTool({
        watcherTokenId: targetToken.id,
        watcherName: displayName,
        watchTargetId: readyWatchTargetId || undefined,
        watchTargetLabel,
        radiusGrids: readyWatchRadius,
        triggerKind: readyTemplate,
        actionMeta: action,
        weaponId: pickedW?.id,
        weaponName: pickedW?.name,
        damageExpr: pickedW?.damage,
      });
      return;
    }

    const condLabels: Record<string, string> = {
      enter_los: '进入视野时',
      move: '在视野内移动时',
      action: '在视野内执行动作时',
      stand_up: '从俯卧站起时',
      ally_hurt: '受伤或濒死时',
      any: '在视野内行动时',
    };
    const trig =
      readyTemplate === 'brace_charge'
        ? tpl.defaultTrigger
        : `${watchTargetLabel}${condLabels[readyWatchTriggerKind] ?? tpl.defaultTrigger}`;
    const actTxt = pickedW
      ? `${tpl.defaultAction}（${pickedW.name}）`
      : tpl.defaultAction;

    const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
    const shortTag = readyTemplate === 'brace_charge' ? '准备：迎击冲锋' : '准备动作';
    nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), `${shortTag}(${trig})`];

    const nextState: TokenCombatMetadata = {
      ...targetToken.state,
      readyAction: {
        active: true,
        watchTargetId: readyWatchTargetId || undefined,
        watchTriggerKind: readyTemplate === 'brace_charge' ? undefined : readyWatchTriggerKind,
        hadMovedBeforeReady: Boolean(
          targetToken?.state.turn.moveUsed ||
            (targetToken?.state.turn.distanceMoved ?? 0) > 0 ||
            targetToken?.state.turn.fiveFootStepUsed
        ),
        triggerKind: readyTemplate,
        triggerText: trig,
        preparedAction: actTxt,
        weaponId: pickedW?.id,
        weaponName: pickedW?.name,
        damageExpr: pickedW?.damage,
        createdRound: combat.round,
      },
      turn: nextTurn,
    };
    setConfirmState(null);
    void broadcastSfx('ready_lock');
    void clearReadyWatchZoneOverlay(targetToken.id);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 声明【${shortTag}】`,
      `触发条件：${trig}｜预备动作：${actTxt}${
        readyTemplate === 'brace_charge' && pickedW ? `｜迎击武器：${pickedW.name}(${pickedW.damage})` : ''
      }（触发后先攻将提至触发者之前）`,
      'status'
    );
  };

  const handleIssueAnimalOrder = async (params: {
    action: ComputedActionMeta;
    petId: string;
    mode: 'basic' | 'special' | 'cancel';
    basicKind?: BasicAnimalSubOrder;
    specialKind?: SpecialAnimalSubOrder;
    focusId?: string;
    maneuverFocus?: 'trip' | 'grapple';
    useWhistle?: boolean;
  }) => {
    if (!targetToken || !computed) return;
    const {
      action,
      petId,
      mode,
      basicKind = 'attack',
      specialKind = 'special_mythos',
      focusId = '',
      maneuverFocus = 'trip',
      useWhistle = false,
    } = params;
    const petTok = sceneTokens[petId];
    if (!petTok) return;
    const petProf = roster.characters[petTok.state.charId];
    const petName = petTok.state.customName ?? petProf?.name ?? petTok.name;

    // 停止持续指令：转入原地待命
    if (mode === 'cancel') {
      const nextOwnerTurn = consumeActionInTurn(targetToken.state.turn, action);
      nextOwnerTurn.turnRecords = [
        ...(nextOwnerTurn.turnRecords ?? []),
        `停止宠物指令【${petName}】`,
      ];
      const nextOwnerState: TokenCombatMetadata = {
        ...targetToken.state,
        turn: nextOwnerTurn,
      };
      const nextPetState: TokenCombatMetadata = {
        ...petTok.state,
        animalOrder: undefined,
      };
      await writeTokenCombat(petTok.id, () => nextPetState);
      await syncTokenHud(petTok.id, nextPetState, {
        profile: petProf,
        combatRound: combat.round,
      });
      setConfirmState(null);
      await commitTokenUpdate(
        nextOwnerState,
        `${roundPrefix}${displayName} 解除【${petName}】的持续指令`,
        `【${petName}】已停止原行动并转入原地待命。`,
        'status'
      );
      return;
    }

    // 常规指令前置校验：宠物受重伤动摇或主人临界/过载时须改用特殊指令收束
    if (mode === 'basic') {
      const regroupGate = requiresSpecialRegroupForBasicCommand({
        ownerState: targetToken.state,
        petState: petTok.state,
      });
      if (regroupGate.blocked) {
        await OBR.notification.show(regroupGate.reason ?? '请改用【特殊指令】过驯兽检定下令', 'WARNING');
        return;
      }
    }

    const ownerHasWhistleGear = hasDogWhistleItem(profile);
    const whistleNote = useWhistle
      ? ownerHasWhistleGear
        ? '吹响狗哨（远距隔障传令，制造高频声源仇恨）'
        : '高声呼哨（隔障传令，制造声源仇恨）'
      : '';

    // 解析目标信息
    let targetTokenId: string | undefined;
    let targetDestructibleId: string | undefined;
    let targetDropId: string | undefined;
    let targetName: string | undefined;
    let resolvedKind: NonNullable<TokenCombatMetadata['animalOrder']>['kind'] = 'attack';
    let label = '追击扑咬';

    if (mode === 'basic') {
      resolvedKind = basicKind;
      if (basicKind === 'attack') {
        if (!focusId) {
          label = '自由追击';
        } else {
          const enemy = attackableTargets.find((t) => t.id === focusId);
          if (!enemy) {
            await OBR.notification.show('所选追击目标已不在场上', 'WARNING');
            return;
          }
          const eProf = roster.characters[enemy.state.charId];
          if (!petTok.state.animalCourageUnlocked && isSupernaturalEntity(eProf, enemy.state)) {
            await OBR.notification.show('该目标为超自然实体，首次指挥扑咬须使用【特殊指令】通过驯兽检定', 'WARNING');
            return;
          }
          targetTokenId = enemy.id;
          targetName = enemy.state.customName ?? eProf?.name ?? enemy.name;
          label = `追击扑咬 → ${targetName}`;
        }
      } else if (basicKind === 'guard') {
        const ward =
          focusId === targetToken.id || !focusId
            ? targetToken
            : sceneTokens[focusId] ?? targetToken;
        const wProf = roster.characters[ward.state.charId];
        targetTokenId = ward.id;
        targetName = ward.state.customName ?? wProf?.name ?? ward.name;
        label = `警戒护卫 → ${targetName}`;
      } else {
        targetTokenId = targetToken.id;
        targetName = displayName;
        label = `撤退召回 → ${displayName}`;
      }
    } else {
      resolvedKind = specialKind;
      if (specialKind === 'special_mythos') {
        if (!focusId) {
          label = '自由追击（无畏怪谈）';
        } else {
          const enemy = attackableTargets.find((t) => t.id === focusId);
          if (!enemy) {
            await OBR.notification.show('所选敌方目标已不在场上', 'WARNING');
            return;
          }
          const eProf = roster.characters[enemy.state.charId];
          targetTokenId = enemy.id;
          targetName = enemy.state.customName ?? eProf?.name ?? enemy.name;
          label = `无畏扑咬 → ${targetName}`;
        }
      } else if (specialKind === 'special_maneuver') {
        const mLabel = maneuverFocus === 'grapple' ? '擒抱牵制' : '绊摔牵制';
        if (!focusId) {
          label = `${mLabel}（自由目标）`;
        } else {
          const enemy = attackableTargets.find((t) => t.id === focusId);
          if (!enemy) {
            await OBR.notification.show('所选战技牵制目标已不在场上', 'WARNING');
            return;
          }
          const eProf = roster.characters[enemy.state.charId];
          targetTokenId = enemy.id;
          targetName = enemy.state.customName ?? eProf?.name ?? enemy.name;
          label = `${mLabel} → ${targetName}`;
        }
      } else if (specialKind === 'special_fetch') {
        const dropItem = focusId ? sceneDroppedWeapons[focusId] : undefined;
        if (dropItem) {
          targetDropId = dropItem.id;
          targetName = dropItem.name;
          label = `叼取寻回 → ${dropItem.name}`;
        } else {
          label = '叼取寻回（任意地面掉落物）';
        }
      } else if (specialKind === 'special_smash_prop') {
        const destr = activeDestructibles.find((d) => d.id === focusId);
        if (!destr) {
          await OBR.notification.show('场上当前没有可指定的场地物件', 'WARNING');
          return;
        }
        targetDestructibleId = destr.id;
        targetName = sanitizeDestructibleLabel(destr.destructible.label);
        label = `撞击物件 → ${targetName}`;
      } else {
        targetTokenId = targetToken.id;
        targetName = displayName;
        label = `重收束护卫 → ${displayName}`;
      }
    }

    // 若为特殊指令，真实投掷主人的【驯兽】检定
    let animalRoll: ReturnType<typeof rollCoCCheck> | undefined;
    let checkDetailNote = '免检定自动生效';
    let extremeInspire = false;

    if (mode === 'special') {
      const modInfo = computeSpecialAnimalOrderDiceModifiers({
        ownerProfile: profile,
        ownerState: targetToken.state,
        useWhistle,
        extraBonus: animalExtraBonus,
        extraPenalty: animalExtraPenalty,
      });
      animalRoll = rollCoCCheck({
        target: modInfo.skillTarget,
        bonusDice: modInfo.bonusDice,
        penaltyDice: modInfo.penaltyDice,
      });
      const modTxt = modInfo.modifierTags.length > 0 ? `｜${modInfo.modifierTags.join('，')}` : '';
      checkDetailNote = `驯兽(${modInfo.skillTarget}%${modTxt})：${formatRollSummary(animalRoll)}（${successLevelLabel(animalRoll.level)}）`;

      if (!isSuccessLevel(animalRoll.level)) {
        const isFumble = animalRoll.level === 'fumble';
        const nextOwnerTurn = consumeActionInTurn(targetToken.state.turn, action);
        nextOwnerTurn.turnRecords = [
          ...(nextOwnerTurn.turnRecords ?? []),
          `特殊指令失败→${petName}`,
        ];
        const nextOwnerState: TokenCombatMetadata = {
          ...targetToken.state,
          ambushReady: useWhistle ? undefined : targetToken.state.ambushReady,
          ambushStealthMeta: useWhistle ? undefined : targetToken.state.ambushStealthMeta,
          turn: nextOwnerTurn,
        };
        if (isFumble) {
          const shakenPet: TokenCombatMetadata = {
            ...petTok.state,
            statuses: addOrRefreshStatus(petTok.state.statuses, { id: 'shaken', remainingRounds: 1 }),
          };
          await writeTokenCombat(petTok.id, () => shakenPet);
          await syncTokenHud(petTok.id, shakenPet, {
            profile: petProf,
            combatRound: combat.round,
          });
        }
        setConfirmState(null);
        await commitTokenUpdate(
          nextOwnerState,
          `${roundPrefix}${displayName} 对【${petName}】下达特殊指令失败${useWhistle ? (ownerHasWhistleGear ? '（吹响狗哨）' : '（高声呼哨）') : ''}`,
          `${checkDetailNote} → 驯兽检定失败，指令未生效（【${petName}】畏缩不前${isFumble ? '，大失败受惊陷入【战栗】1 轮' : ''}）${whistleNote ? `；${whistleNote}` : ''}`,
          'roll',
          profile,
          animalRoll
        );
        return;
      }

      extremeInspire = animalRoll.level === 'extreme' || animalRoll.level === 'critical';
    }

    const nextOwnerTurn = consumeActionInTurn(targetToken.state.turn, action);
    const usedSurplus = Boolean(action.canUseHalfMoveBonus && targetToken.state.turn.moveUsed);
    nextOwnerTurn.turnRecords = [
      ...(nextOwnerTurn.turnRecords ?? []),
      `${mode === 'special' ? '特殊指令' : '普通指令'}→${petName}(${label})`,
    ];
    const brokeStealth = Boolean(useWhistle && targetToken.state.ambushReady);
    const nextOwnerState: TokenCombatMetadata = {
      ...targetToken.state,
      ambushReady: useWhistle ? undefined : targetToken.state.ambushReady,
      ambushStealthMeta: useWhistle ? undefined : targetToken.state.ambushStealthMeta,
      turn: nextOwnerTurn,
    };

    const targetEnemyForCourage = targetTokenId ? sceneTokens[targetTokenId] : undefined;
    const unlockCourageNow =
      Boolean(petTok.state.animalCourageUnlocked) ||
      specialKind === 'special_mythos' ||
      (mode === 'special' &&
        specialKind === 'special_maneuver' &&
        (!targetEnemyForCourage ||
          isSupernaturalEntity(
            roster.characters[targetEnemyForCourage.state.charId],
            targetEnemyForCourage.state
          )));

    const cleanedPetStatuses =
      mode === 'special' && specialKind === 'special_regroup'
        ? removeStatus(petTok.state.statuses, 'shaken')
        : petTok.state.statuses;

    const nextPetState: TokenCombatMetadata = {
      ...petTok.state,
      statuses: cleanedPetStatuses,
      animalOrderShaken: mode === 'special' ? undefined : petTok.state.animalOrderShaken,
      animalCourageUnlocked: unlockCourageNow ? true : petTok.state.animalCourageUnlocked,
      nextAttackBuff: extremeInspire
        ? {
            bonusDice: 1,
            extraDamage: 0,
            label: '精妙训令激励',
          }
        : petTok.state.nextAttackBuff,
      animalOrder: {
        active: true,
        kind: resolvedKind,
        label,
        ownerCharId: targetToken.state.charId,
        assignedRound: combat.round,
        targetTokenId,
        targetDestructibleId,
        targetDropId,
        targetName,
        maneuverFocus:
          mode === 'special' && specialKind === 'special_maneuver'
            ? maneuverFocus
            : undefined,
        usedDogWhistle: useWhistle || undefined,
      },
      turn:
        petTok.state.animalOrder?.assignedRound === combat.round
          ? petTok.state.turn
          : createFreshTurnState(petTok.state.turn.flatFooted.redCircleLocked),
    };

    await writeTokenCombat(petTok.id, () => nextPetState);
    await syncTokenHud(petTok.id, nextPetState, {
      profile: petProf,
      combatRound: combat.round,
    });

    setConfirmState(null);
    const detailParts: string[] = [checkDetailNote];
    if (usedSurplus) {
      detailParts.push('触发【动物之友】半速留余免费附带');
    }
    if (whistleNote) {
      detailParts.push(whistleNote);
    }
    if (brokeStealth) {
      detailParts.push('哨音暴露位置，解除潜行偷袭就绪');
    }
    if (!petTok.state.animalCourageUnlocked && unlockCourageNow) {
      detailParts.push(`【${petName}】本战已克服超自然实体畏惧`);
    }
    if (petTok.state.animalOrderShaken && mode === 'special') {
      detailParts.push(`已安抚解除【${petName}】的重伤受惊动摇`);
    }
    if (extremeInspire) {
      detailParts.push(`极难训令振奋：【${petName}】下次攻击或战技获得 +1 奖励骰`);
    }
    detailParts.push(
      `持续指令已生效：此后每到【${displayName}】回合自动维持并刷新行动槽，直至目标倒下、脱离视野或切换指令`
    );

    await commitTokenUpdate(
      nextOwnerState,
      `${roundPrefix}${displayName} 对【${petName}】下达${mode === 'special' ? '特殊指令' : '普通指令'}：${label}${useWhistle ? (ownerHasWhistleGear ? '（吹响狗哨）' : '（高声呼哨）') : ''}`,
      detailParts.join('；'),
      'status',
      profile,
      animalRoll
    );

    if (targetDestructibleId) {
      setAttackTargetId(targetDestructibleId);
    } else if (
      targetTokenId &&
      (resolvedKind === 'attack' ||
        resolvedKind === 'special_mythos' ||
        resolvedKind === 'special_maneuver')
    ) {
      setAttackTargetId(targetTokenId);
    }
    setControlledAnimalId(petTok.id);
    await OBR.player.select([petTok.id]).catch(() => {});
  };

  const handleExecutePerception = async (
    skillKey: 'spot_hidden' | 'listen',
    action: ComputedActionMeta
  ) => {
    if (!targetToken || !computed) return;
    const percEval = evaluatePerceptionAbility(targetToken.state, skillKey);
    if (percEval.blocked) {
      await OBR.notification.show(percEval.disabledReason ?? '当前感官受限无法执行该检定', 'WARNING');
      return;
    }
    const isSpot = skillKey === 'spot_hidden';
    const label =
      action.id === 'battlefield_recon_move'
        ? `战场侦察（${isSpot ? '侦查' : '聆听'}）`
        : isSpot
        ? '侦查'
        : '聆听';
    const skillVal = profile?.skills[skillKey] ?? (isSpot ? 25 : 20);
    const roll = rollCoCCheck({
      target: skillVal,
      bonusDice: 0,
      penaltyDice: percEval.penaltyDice,
    });
    let nextState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };
    const modSuffix = percEval.modNotes.length > 0 ? `｜${percEval.modNotes.join('，')}` : '';
    const notes: string[] = [
      `${label}(${skillVal}%${modSuffix})：${formatRollSummary(roll)}（${successLevelLabel(roll.level)}）`,
    ];

    // 自动对抗破隐：扫描感知范围内的敌对潜行单位（严禁触碰 hiddenFromPlayers 未活化静物）
    const exposedNames: string[] = [];
    if (isSuccessLevel(roll.level)) {
      const selfSize = profile?.sizeGrids ?? 1;
      for (const other of Object.values(sceneTokens)) {
        if (other.id === targetToken.id) continue;
        if (other.state.faction === targetToken.state.faction) continue;
        if (other.state.hp <= 0 || other.state.hiddenFromPlayers) continue;
        if (!other.state.ambushReady) continue;
        const otherProf = roster.characters[other.state.charId];
        const reach = evaluateTargetActionReach({
          mode: 'ranged',
          maxRangeGrids: isSpot ? 18 : 12,
          attackerPos: targetToken.position,
          targetPos: other.position,
          dpi: gridDpi || 150,
          attackerSizeGrids: selfSize,
          targetSizeGrids: otherProf?.sizeGrids ?? 1,
          floorZones: sceneEnv.floorZones,
          floorLinks: sceneEnv.floorLinks,
          walls: sceneEnv.walls,
          checkLineOfSight: isSpot,
        });
        if (!reach.reachable) continue;
        const broken = doesPerceptionBreakStealth({
          observerLevel: roll.level,
          observerSkill: skillVal,
          stealtherMeta: other.state.ambushStealthMeta,
        });
        if (broken) {
          const sName = other.state.customName ?? otherProf?.name ?? other.name;
          const nextOther: TokenCombatMetadata = {
            ...other.state,
            ambushReady: undefined,
            ambushStealthMeta: undefined,
          };
          await writeTokenCombat(other.id, () => nextOther);
          await syncTokenHud(other.id, nextOther, {
            profile: otherProf,
            combatRound: combat.round,
          });
          exposedNames.push(sName);
        }
      }
    }
    if (exposedNames.length > 0) {
      notes.push(`识破潜行！揪出了暗处的【${exposedNames.join('、')}】，已自动解除其【偷袭就绪】`);
    }

    let dyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
    if (action.triggersDyingRuptureWarning) {
      const dmg = applyDyingRuptureInTransaction(nextState, profile);
      nextState = dmg.nextToken;
      dyingDiff = dmg.dyingDifficulty;
      if (dmg.damoclesShouldActivate) {
        await activateDamoclesInRoster(roster, profile, true);
      }
      notes.push(...dmg.notes);
    }
    nextState.turn = {
      ...nextState.turn,
      turnRecords: [
        ...(nextState.turn.turnRecords ?? []),
        `${label}(${roll.total}/${skillVal}，${successLevelLabel(roll.level)}${exposedNames.length > 0 ? `，识破${exposedNames.join('、')}` : ''})`,
      ],
    };
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 执行【${label}】(${successLevelLabel(roll.level)})${exposedNames.length > 0 ? ` — 识破【${exposedNames.join('、')}】潜行！` : ''}`,
      notes.join('；'),
      exposedNames.length > 0 ? 'status' : 'roll',
      profile,
      roll
    );
    if (dyingDiff) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: '濒死强做标准动作崩裂',
      });
    }
  };

  const handleExecuteStealth = async (action: ComputedActionMeta) => {
    if (!targetToken || !computed) return;
    const skillVal = profile?.skills.stealth ?? 20;
    const totalPenalty = Math.min(3, stealthPenalty + (stealthPace === 'full' ? 1 : 0));
    const totalBonus = Math.min(3, stealthBonus);
    const roll = rollCoCCheck({
      target: skillVal,
      bonusDice: totalBonus,
      penaltyDice: totalPenalty,
    });
    const succeeded = isSuccessLevel(roll.level);

    let nextState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: [...targetToken.state.statuses],
      turn: consumeActionInTurn(targetToken.state.turn, action),
      ambushReady: succeeded ? true : undefined,
      ambushStealthMeta: succeeded
        ? {
            level: roll.level,
            rollTotal: roll.total,
            skillTarget: skillVal,
            round: combat.round,
          }
        : undefined,
    };

    const notes: string[] = [
      `潜行(${skillVal}${stealthPace === 'full' ? '｜全速 +1 惩罚骰' : '｜半速常规'})：${formatRollSummary(roll)}（${successLevelLabel(roll.level)}）`,
    ];
    if (action.canUseHalfMoveBonus && targetToken.state.turn.moveUsed) {
      notes.push('触发【半速留余】免费附带执行');
    }
    if (succeeded) {
      notes.push(
        `潜行成功（${successLevelLabel(roll.level)}，敌方需侦查/聆听对抗识破）：进入【偷袭就绪】，下次近战/战技或 30 尺内远程首击将令目标措手不及`
      );
    } else {
      notes.push('潜行失败：身形暴露，未能进入偷袭就绪');
    }

    nextState.turn = {
      ...nextState.turn,
      turnRecords: [
        ...(nextState.turn.turnRecords ?? []),
        `潜行(${succeeded ? `成功·${successLevelLabel(roll.level)}` : '失败'})`,
      ],
    };
    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 执行【潜行】${succeeded ? `成功 (${successLevelLabel(roll.level)})` : '失败'}`,
      notes.join('；'),
      succeeded ? 'status' : 'roll',
      profile,
      roll
    );
  };

  const handleExecuteEscapeTrapOrFire = async (action: ComputedActionMeta) => {
    if (!targetToken || !computed) return;
    const wasBurning = hasStatus(targetToken.state, 'burning');
    const wasEntangled = hasStatus(targetToken.state, 'entangled');
    const inWater = wasBurning
      ? await isPositionInWaterZoneOnScene(targetToken.position, gridDpi || 150)
      : false;

    const statVal =
      escapeStatKind === 'str'
        ? profile?.stats.str ?? 50
        : profile?.stats.dex ?? 50;
    const statLabel = escapeStatKind === 'str' ? '力量(STR)' : '敏捷(DEX)';
    const willDropProne =
      wasBurning && !inWater && escapeDropProneRoll && !hasStatus(targetToken.state, 'prone');
    const bonusDice = willDropProne ? 1 : 0;

    let nextStatuses = [...targetToken.state.statuses];
    if (willDropProne) {
      nextStatuses = addOrRefreshStatus(nextStatuses, { id: 'prone' });
    }

    let roll: ReturnType<typeof rollCoCCheck> | undefined;
    let succeeded = false;
    const notes: string[] = [];

    if (wasBurning && inWater) {
      succeeded = true;
      nextStatuses = removeStatus(nextStatuses, 'burning');
      void broadcastSfx('fx_extinguish');
      notes.push('身处浅水/积水区翻滚：免检定直接扑灭身上的【燃烧】火焰');
      if (wasEntangled) {
        roll = rollCoCCheck({ target: statVal, bonusDice: 0, penaltyDice: 0 });
        if (isSuccessLevel(roll.level)) {
          nextStatuses = removeStatus(nextStatuses, 'entangled');
          notes.push(
            `同时挣脱束缚 ${statLabel}(${statVal}%)：${formatRollSummary(roll)} → 成功解除【纠缠】`
          );
        } else {
          notes.push(
            `尝试挣脱束缚 ${statLabel}(${statVal}%)：${formatRollSummary(roll)} → 未能挣脱【纠缠】`
          );
        }
      }
    } else {
      roll = rollCoCCheck({
        target: statVal,
        bonusDice,
        penaltyDice: 0,
      });
      succeeded = isSuccessLevel(roll.level);
      notes.push(
        `${statLabel}(${statVal}%${willDropProne ? '｜主动俯卧翻滚 +1 奖励骰' : ''})：${formatRollSummary(roll)}（${successLevelLabel(roll.level)}）`
      );
      if (succeeded) {
        if (wasBurning) {
          nextStatuses = removeStatus(nextStatuses, 'burning');
          void broadcastSfx('fx_extinguish');
          notes.push('成功扑灭身上的【燃烧】状态');
        }
        if (wasEntangled) {
          nextStatuses = removeStatus(nextStatuses, 'entangled');
          notes.push('成功挣脱并解除【纠缠】束缚');
        }
        if (!wasBurning && !wasEntangled) {
          notes.push('成功脱离现场机关/陷阱阻碍');
        }
      } else {
        if (wasBurning) {
          notes.push('未能扑灭火焰，【燃烧】状态仍在持续');
        } else if (wasEntangled) {
          notes.push('未能挣开束缚，【纠缠】状态仍在持续');
        } else {
          notes.push('脱困检定失败，未能挣脱陷阱');
        }
      }
    }

    const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
    const actShort = wasBurning ? '翻滚灭火' : wasEntangled ? '挣脱纠缠' : '挣脱陷阱';
    nextTurn.turnRecords = [
      ...(nextTurn.turnRecords ?? []),
      `${actShort}(${succeeded ? '成功' : '失败'})`,
    ];

    const nextState: TokenCombatMetadata = {
      ...targetToken.state,
      statuses: nextStatuses,
      turn: nextTurn,
    };

    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 执行【${actShort}】=> ${succeeded ? '成功' : '失败'}`,
      notes.join('；'),
      succeeded && (wasBurning || wasEntangled) ? 'status' : 'roll',
      profile,
      roll,
      Boolean(wasBurning && succeeded)
    );

    if (action.provokesAoO && threateningEnemies.length > 0) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        actShort
      );
    }
  };

  const resolveComplexSkillDefaultBase = (sk: SkillKey): number => {
    switch (sk) {
      case 'climb':
      case 'jump':
      case 'throw':
      case 'sleight_of_hand':
      case 'mech_repair':
      case 'elec_repair':
      case 'survival':
        return 10;
      case 'first_aid':
        return 30;
      case 'natural_world':
        return 10;
      case 'occult':
      case 'computer_use':
        return 5;
      case 'electronics':
      case 'science':
      case 'medicine':
        return 1;
      default:
        return 15;
    }
  };

  const handleExecuteComplexSkillOrRepair = async (
    action: ComputedActionMeta,
    mode: 'skill' | 'repair_temp'
  ) => {
    if (!targetToken || !computed) return;
    const isFastMechanic = action.id === 'master_mechanic_repair';
    const bonusDice = complexModDice > 0 ? complexModDice : 0;
    const penaltyDice = complexModDice < 0 ? -complexModDice : 0;

    let skillLabel = SKILL_LABELS[complexSkillKey] ?? complexSkillKey;
    let skillVal =
      profile?.skills[complexSkillKey] ?? resolveComplexSkillDefaultBase(complexSkillKey);

    if (mode === 'repair_temp') {
      const mechVal = profile?.skills.mech_repair ?? 10;
      const sleightVal = profile?.skills.sleight_of_hand ?? 10;
      const intHalf = Math.max(10, Math.floor((profile?.stats.int ?? 50) / 2));
      skillVal = Math.max(mechVal, sleightVal, intHalf);
      skillLabel =
        mechVal >= sleightVal && mechVal >= intHalf
          ? '机械维修'
          : sleightVal >= intHalf
          ? '妙手抢修'
          : '应急抢修(INT/2)';
    }

    const roll = rollCoCCheck({
      target: skillVal,
      bonusDice,
      penaltyDice,
    });
    const succeeded = isSuccessLevel(roll.level);

    let nextTemps = [...(targetToken.state.tempWeapons ?? [])];
    const modTag =
      bonusDice > 0
        ? `｜+${bonusDice} 奖励骰`
        : penaltyDice > 0
        ? `｜+${penaltyDice} 惩罚骰`
        : '';
    const notes: string[] = [
      `${skillLabel}(${skillVal}%${modTag})：${formatRollSummary(roll)}（${successLevelLabel(roll.level)}）`,
    ];

    let titleLabel = isFastMechanic ? `快速抢修【${skillLabel}】` : `复杂检定【${skillLabel}】`;

    if (mode === 'repair_temp') {
      const idx = nextTemps.findIndex((tw) => tw.id === repairTempWeaponId);
      if (idx >= 0) {
        const targetTw = nextTemps[idx];
        titleLabel = `${isFastMechanic ? '快速抢修' : '抢修武器'}【${targetTw.name}】`;
        if (succeeded) {
          const nextDur = Math.min(targetTw.maxDurability, targetTw.durability + 1);
          nextTemps[idx] = {
            ...targetTw,
            broken: false,
            durability: Math.max(1, nextDur),
          };
          notes.push(
            `抢修成功！【${targetTw.name}】已解除破损状态，耐久恢复至 ${nextTemps[idx].durability}/${targetTw.maxDurability}`
          );
        } else {
          notes.push(`抢修失败，【${targetTw.name}】未能修复`);
        }
      }
    }

    let nextState: TokenCombatMetadata = {
      ...targetToken.state,
      tempWeapons: nextTemps,
      turn: consumeActionInTurn(targetToken.state.turn, action),
    };

    let dyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
    if (action.triggersDyingRuptureWarning) {
      const dmg = applyDyingRuptureInTransaction(nextState, profile);
      nextState = dmg.nextToken;
      dyingDiff = dmg.dyingDifficulty;
      if (dmg.damoclesShouldActivate) {
        await activateDamoclesInRoster(roster, profile, true);
      }
      notes.push(...dmg.notes);
    }

    nextState.turn = {
      ...nextState.turn,
      turnRecords: [
        ...(nextState.turn.turnRecords ?? []),
        `${titleLabel}(${succeeded ? '成功' : '失败'})`,
      ],
    };

    setConfirmState(null);
    await commitTokenUpdate(
      nextState,
      `${roundPrefix}${displayName} 执行${titleLabel} => ${succeeded ? `成功 (${successLevelLabel(roll.level)})` : '失败'}`,
      notes.join('；'),
      mode === 'repair_temp' && succeeded ? 'status' : 'roll',
      profile,
      roll
    );

    if (dyingDiff) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: targetToken.id,
        difficulty: dyingDiff,
        reason: '濒死强做标准动作崩裂',
      });
    }

    if (action.provokesAoO && threateningEnemies.length > 0) {
      await triggerAoOFromAction(
        targetToken.id,
        targetToken.state.charId,
        threateningEnemies,
        titleLabel
      );
    }
  };

  const handleSpeakPate = async (pate: (typeof PRATTLING_PATES)[number]) => {
    if (!targetToken) return;
    const isAnimalActor = profile?.kind === 'animal';
    setConfirmState(null);
    const eventId = `sfx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await sendBroadcast({
      type: 'PLAY_SFX',
      eventId,
      slot: pate.id,
      toastText: isAnimalActor ? `[吠叫] ${displayName}：「${pate.quote}」` : `[发言] ${displayName}：「${pate.quote}」`,
    });
    await broadcastLog(
      'system',
      isAnimalActor
        ? `${roundPrefix}${displayName} 发出吠叫：「${pate.quote}」`
        : `${roundPrefix}${displayName} 说出：「${pate.quote}」`,
      '自由动作'
    );
  };

  const handleConfirmCarryOrDrag = async (action: ComputedActionMeta, mode: CarryMode) => {
    if (!targetToken || !computed) return;
    const picked =
      carryableAllies.find((a) => a.token.id === carryTargetId && a.inRange) ??
      carryableAllies.find((a) => a.inRange);
    if (!picked) {
      await OBR.notification.show('需贴身 1 格内才可抱起或拖行濒死/倒地队友', 'WARNING');
      return;
    }

    setBusy(true);
    try {
      const rescuerStr = profile?.stats.str ?? 50;
      const plan = evaluateCarryDifficulty(rescuerStr, picked.siz, mode);
      const actLabel = mode === 'carry' ? '抱起队友' : '拖行队友';
      let succeeded = true;
      let isFumble = false;
      let rollSummary = '免检定自动成功';
      let carryRoll: ReturnType<typeof rollCoCCheck> | undefined;

      if (plan.difficulty !== 'auto') {
        const roll = rollCoCCheck({
          target: rescuerStr,
          bonusDice: Math.min(3, (carryAssist ? 1 : 0) + carryBonus),
          penaltyDice: Math.min(3, carryPenalty),
        });
        carryRoll = roll;
        succeeded = isCarryCheckPassed(roll.level, plan.difficulty);
        isFumble = roll.level === 'fumble';
        rollSummary = `STR(${rescuerStr}·${plan.difficultyLabel})：${formatRollSummary(roll)}`;
      }

      const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
      nextTurn.turnRecords = [
        ...(nextTurn.turnRecords ?? []),
        succeeded
          ? `${actLabel}【${picked.name}】`
          : `尝试${actLabel}【${picked.name}】失败`,
      ];

      let nextCarrierState: TokenCombatMetadata = {
        ...targetToken.state,
        turn: nextTurn,
        ...(succeeded
          ? {
              carryingAlly: {
                targetTokenId: picked.token.id,
                targetName: picked.name,
                mode,
              },
            }
          : {}),
      };

      const notes: string[] = [rollSummary];
      let carrierDyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
      if (action.triggersDyingRuptureWarning) {
        const rup = applyDyingRuptureInTransaction(nextCarrierState, profile);
        nextCarrierState = rup.nextToken;
        carrierDyingDiff = rup.dyingDifficulty;
        if (rup.damoclesShouldActivate) {
          await activateDamoclesInRoster(roster, profile, true);
        }
        notes.push(...rup.notes);
      }

      if (succeeded) {
        const carriedPos = computeCarriedTokenPosition(
          targetToken.position,
          gridDpi || 150,
          mode
        );
        markProgrammaticTokenMove(picked.token.id);
        await OBR.scene.items.updateItems([picked.token.id], (drafts) => {
          for (const d of drafts) {
            d.position = carriedPos;
            d.attachedTo = targetToken.id;
            d.disableAttachmentBehavior = ['ROTATION', 'SCALE'];
          }
        });
        let nextAllyStatuses = [...picked.token.state.statuses];
        if (mode === 'carry') {
          nextAllyStatuses = removeStatus(nextAllyStatuses, 'prone');
        } else {
          nextAllyStatuses = addOrRefreshStatus(nextAllyStatuses, { id: 'prone' });
        }
        const nextAllyState: TokenCombatMetadata = {
          ...picked.token.state,
          statuses: nextAllyStatuses,
          carriedByTokenId: targetToken.id,
        };
        await writeTokenCombat(picked.token.id, () => nextAllyState);
        await syncTokenHud(picked.token.id, nextAllyState, {
          profile: picked.profile,
          combatRound: combat.round,
          ...(combat.active ? { combatActive: true } : {}),
        });
        notes.push(
          mode === 'carry'
            ? `已抱起【${picked.name}】一起移动（移速减半、占满双手、闪避 +1 惩罚骰，自由动作可随时放下）`
            : `已拽住【${picked.name}】拖行（移速减半、目标保持俯卧、闪避 +1 惩罚骰，自由动作可随时放下）`
        );
        if (combat.active && targetToken.state.faction === 'pc') {
          void recordCombatStat({
            tokenId: targetToken.id,
            charId: targetToken.state.charId,
            name: displayName,
            faction: 'pc',
            delta: { teamAssists: 1 },
          });
        }
      } else if (isFumble) {
        notes.push(`大失败脱手震动伤员【${picked.name}】！`);
      } else {
        notes.push(`未能${mode === 'carry' ? '抱起' : '拖起'}【${picked.name}】，伤员未受额外伤害`);
      }

      setConfirmState(null);
      await commitTokenUpdate(
        nextCarrierState,
        `${roundPrefix}${displayName} ${actLabel}【${picked.name}】=> ${succeeded ? '成功' : isFumble ? '大失败' : '失败'}`,
        notes.join('；'),
        succeeded ? 'status' : carryRoll ? 'roll' : 'turn',
        profile,
        carryRoll
      );

      if (action.provokesAoO && threateningEnemies.length > 0) {
        await triggerAoOFromAction(
          targetToken.id,
          targetToken.state.charId,
          threateningEnemies,
          `${actLabel}【${picked.name}】`
        );
      }

      if (carrierDyingDiff) {
        await sendBroadcast({
          type: 'PROMPT_DYING_CHECK',
          targetTokenId: targetToken.id,
          difficulty: carrierDyingDiff,
          reason: '0 HP 濒死强做标准动作导致伤口崩裂',
        });
      }

      if (isFumble && (picked.token.state.hp <= 0 || picked.token.state.statuses.some((st) => st.id === 'dying'))) {
        await sendBroadcast({
          type: 'PROMPT_DYING_CHECK',
          targetTokenId: picked.token.id,
          difficulty: 'regular',
          reason: `${displayName} 抱起/拖行大失败震动伤员`,
          autoOpen: true,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDropCarriedAlly = async (action: ComputedActionMeta) => {
    if (!targetToken || !targetToken.state.carryingAlly) return;
    setBusy(true);
    try {
      const carried = targetToken.state.carryingAlly;
      const allyTok = sceneTokens[carried.targetTokenId];
      const allyProf = allyTok ? roster.characters[allyTok.state.charId] : undefined;
      const dropPos = computeDropAllyPosition(targetToken.position, gridDpi || 150);

      if (allyTok) {
        try {
          markProgrammaticTokenMove(allyTok.id);
          await withObrRetry(() =>
            OBR.scene.items.updateItems([allyTok.id], (drafts) => {
              for (const d of drafts) {
                delete d.attachedTo;
                delete d.disableAttachmentBehavior;
                d.position = dropPos;
              }
            })
          );
          const nextAllyState: TokenCombatMetadata = { ...allyTok.state };
          delete nextAllyState.carriedByTokenId;
          await writeTokenCombat(allyTok.id, () => nextAllyState);
          await syncTokenHud(allyTok.id, nextAllyState, {
            profile: allyProf,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          });
        } catch (err) {
          console.error('[MZB] 放下队友时解绑同伴棋子异常，将继续解除施救者携行态', err);
        }
      }

      const nextTurn = consumeActionInTurn(targetToken.state.turn, action);
      nextTurn.turnRecords = [
        ...(nextTurn.turnRecords ?? []),
        `自由放下【${carried.targetName}】`,
      ];
      const nextCarrierState: TokenCombatMetadata = {
        ...targetToken.state,
        turn: nextTurn,
      };
      delete nextCarrierState.carryingAlly;
      setConfirmState(null);
      await commitTokenUpdate(
        nextCarrierState,
        `${roundPrefix}${displayName} 放下队友【${carried.targetName}】（自由动作）`,
        '已解除棋子绑定并放至身旁邻接格，移速与双手操作恢复正常',
        'status'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleActionClick = async (action: ComputedActionMeta) => {
    if (!targetToken || !action.enabled || busy) return;

    if (action.id === 'reality_check_react') {
      await openExtensionModal('red_circle', {
        tokenId: targetToken.id,
        lockerTokenId: targetToken.state.redCircle.lockerTokenId ?? '',
      });
      return;
    }

    if (action.id === 'escape_grapple') {
      await handleExecuteManeuver('escape_grapple', action);
      return;
    }

    if (action.id === 'carry_ally' || action.id === 'drag_ally') {
      const firstNear = carryableAllies.find((a) => a.inRange) ?? carryableAllies[0];
      setCarryTargetId(firstNear?.token.id ?? '');
      setCarryAssist(nearbyAllies >= 2);
      setCarryBonus(0);
      setCarryPenalty(0);
      setConfirmState({
        type: 'carry_pick',
        action,
        mode: action.id === 'carry_ally' ? 'carry' : 'drag',
      });
      return;
    }

    if (action.id === 'drop_ally') {
      await handleDropCarriedAlly(action);
      return;
    }
    if (action.id === 'animal_drop_item') {
      await handleAnimalDropCarriedItem(action);
      return;
    }

    if (action.id === 'team_tactical_swap_move') {
      setConfirmState({ type: 'tactical_swap_pick', action });
      return;
    }

    if (action.id === 'free_speak') {
      setConfirmState({ type: 'speak_pick', action });
      return;
    }

    if (action.id === 'move_distance' || action.id === 'minimal_move_1_grid') {
      await handleToggleMoveTool();
      return;
    }
    if (action.id === 'jump_act') {
      await handleToggleJumpTool();
      return;
    }
    if (action.id === 'ranged_shot' || action.id === 'point_blank_shot') {
      setUseFightingDefensively(targetToken.state.defensiveStance === 'fighting_defensively');
      setConfirmState({ type: 'ranged_weapon_pick', action });
      return;
    }
    if (action.id === 'stealth_act') {
      setStealthPace(
        targetToken.state.turn.distanceMoved > (computed?.limits.effectiveHalfMove ?? 3)
          ? 'full'
          : 'half'
      );
      setStealthBonus(0);
      setStealthPenalty(0);
      setConfirmState({ type: 'stealth_pick', action });
      return;
    }
    if (action.id === 'throw_or_shatter') {
      setConfirmState({ type: 'throw_pick', action });
      return;
    }
    if (action.id === 'combat_maneuver') {
      // 动物伙伴若带有锁定战技目标且在触及内，优先预选该锁定目标；否则自动切到触及内最近敌人
      const selfReach = Math.max(
        1,
        ...(profile?.weapons ?? [])
          .filter((w) => w.category === 'melee_reach')
          .map((w) => w.baseRangeGrids || 1)
      );
      const lockedEnemyId =
        profile?.kind === 'animal' ? targetToken.state.animalOrder?.targetTokenId : undefined;
      if (
        lockedEnemyId &&
        sceneTokens[lockedEnemyId] &&
        sceneTokens[lockedEnemyId].state.hp > 0 &&
        (tacticalGeoBundle.tokenDistMap[lockedEnemyId] ?? 999) <= selfReach
      ) {
        setAttackTargetId(lockedEnemyId);
      } else {
        const curDist = attackTargetId ? tacticalGeoBundle.tokenDistMap[attackTargetId] : undefined;
        if (typeof curDist !== 'number' || curDist > selfReach) {
          const nearestInReach = Object.values(sceneTokens)
            .filter(
              (t) =>
                t.id !== targetToken.id &&
                t.state.faction !== targetToken.state.faction &&
                t.state.hp > 0
            )
            .map((t) => ({ t, d: tacticalGeoBundle.tokenDistMap[t.id] ?? 999 }))
            .filter((x) => x.d <= selfReach)
            .sort((a, b) => a.d - b.d)[0];
          if (nearestInReach) {
            setAttackTargetId(nearestInReach.t.id);
          }
        }
      }
      setConfirmState({ type: 'maneuver_pick', action });
      return;
    }
    if (action.id === 'spot_hidden_act') {
      await handleExecutePerception('spot_hidden', action);
      return;
    }
    if (action.id === 'listen_act') {
      await handleExecutePerception('listen', action);
      return;
    }
    if (action.id === 'battlefield_recon_move') {
      const spotOk = !evaluatePerceptionAbility(targetToken.state, 'spot_hidden').blocked;
      const listenOk = !evaluatePerceptionAbility(targetToken.state, 'listen').blocked;
      const spotVal = profile?.skills.spot_hidden ?? 25;
      const listenVal = profile?.skills.listen ?? 20;
      const chosenKey: 'spot_hidden' | 'listen' =
        spotOk && (!listenOk || spotVal >= listenVal) ? 'spot_hidden' : 'listen';
      await handleExecutePerception(chosenKey, action);
      return;
    }
    if (action.id === 'escape_trap_or_fire') {
      const isBurning = hasStatus(targetToken.state, 'burning');
      setEscapeStatKind(isBurning ? 'dex' : (profile?.stats.str ?? 50) >= (profile?.stats.dex ?? 50) ? 'str' : 'dex');
      setEscapeDropProneRoll(!hasStatus(targetToken.state, 'prone'));
      setConfirmState({ type: 'escape_fire_pick', action });
      return;
    }
    if (action.id === 'complex_skill_check' || action.id === 'master_mechanic_repair') {
      const damagedTemps = (targetToken.state.tempWeapons ?? []).filter(
        (tw) => tw.broken || tw.durability < tw.maxDurability
      );
      setRepairTempWeaponId(damagedTemps[0]?.id ?? '');
      setComplexModDice(0);
      setConfirmState({ type: 'complex_skill_pick', action });
      return;
    }
    if (action.id === 'intimidate_act') {
      setConfirmState({ type: 'intimidate_pick', action });
      return;
    }
    if (action.id === 'weakness_analyze') {
      const firstEnemy = Object.values(sceneTokens).find((t) => {
        const p = roster.characters[t.state.charId];
        return t.id !== targetToken.id && (t.state.faction === 'enemy' || p?.kind === 'npc');
      });
      const eventId = `wa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        const myId = await OBR.player.getId();
        await emitCrossIframeEvent({
          type: 'OPEN_WEAKNESS_MODAL',
          eventId,
          actorId: targetToken.id,
          targetId: firstEnemy?.id ?? '',
          senderId: myId,
        });
      } catch {
        // ignore broadcast error
      }
      await openScaledModal({
        id: POPOVER_IDS.MODAL_ROUTER,
        url: resolveExtensionUrl('modal', {
          modal: 'weakness_analyze',
          actorId: targetToken.id,
          targetId: firstEnemy?.id ?? '',
          eventId,
        }),
        height: 620,
        width: 560,
      });
      return;
    }
    if (action.id === 'draw_weapon') {
      setConfirmState({ type: 'draw_weapon_pick', action });
      return;
    }
    if (action.id === 'martial_flexibility_move') {
      if (targetToken) {
        await openExtensionModal('martial_flex', { tokenId: targetToken.id });
      }
      return;
    }
    if (action.id === 'ready_action') {
      const heldW = profile?.weapons.find((w) => isItemHeldInHands(w.id, targetToken.state, profile));
      const holdingGun = Boolean(heldW && isFirearmWeapon(heldW));
      setReadyTemplate(holdingGun ? 'watch_cell' : 'brace_charge');
      setReadyWatchTargetId('');
      setReadyWatchTriggerKind(holdingGun ? 'enter_cell' : 'enter_los');
      setReadyWatchRadius(0);
      setReadyWeaponId(heldW?.id ?? profile?.weapons[0]?.id ?? '');
      setConfirmState({ type: 'ready_pick', action });
      return;
    }
    if (action.id === 'animal_basic_cmd' || action.id === 'animal_special_cmd') {
      const nextMode = action.id === 'animal_special_cmd' ? 'special' : 'basic';
      let pickedPet = ownedAnimalTokens.find((a) => a.id === animalCmdTargetId);
      if (!pickedPet && ownedAnimalTokens.length > 0) {
        pickedPet =
          ownedAnimalTokens.find((a) => actionTargetReachBundle.petReach[a.id]?.reachable) ??
          ownedAnimalTokens[0];
        setAnimalCmdTargetId(pickedPet.id);
      }
      setAnimalExtraBonus(0);
      setAnimalExtraPenalty(0);
      if (nextMode === 'basic') {
        setAnimalBasicSub('attack');
        setAnimalOrderFocusId('');
      } else {
        if (pickedPet?.state.animalOrderShaken) {
          setAnimalSpecialSub('special_regroup');
          setAnimalOrderFocusId(targetToken.id);
        } else {
          setAnimalSpecialSub('special_mythos');
          setAnimalOrderFocusId('');
        }
      }
      setConfirmState({
        type: 'animal_cmd_pick',
        action,
        mode: nextMode,
      });
      return;
    }
    if (action.id === 'aoo_attack') {
      setConfirmState({ type: 'aoo_pick', action });
      return;
    }
    if (action.id === 'pickup_item') {
      setConfirmState({ type: 'pickup_or_lucky', action, mode: 'pickup' });
      return;
    }
    if (action.id === 'lucky_find') {
      setConfirmState({ type: 'pickup_or_lucky', action, mode: 'lucky' });
      return;
    }
    if (
      action.id === 'first_aid' ||
      action.id === 'psychoanalysis' ||
      action.id === 'aid_another'
    ) {
      if (targetToken) {
        const pool =
          action.id === 'first_aid'
            ? supportableTargets
            : supportableTargets.filter((t) => t.id !== targetToken.id);
        const ranked = rankSupportTargets(
          pool.length > 0 ? pool : supportableTargets,
          targetToken,
          action.id,
          gridDpi
        );
        if (ranked[0]) {
          setSupportTargetId(ranked[0].id);
        }
      }
      setConfirmState({ type: 'support_pick', action, kind: action.id });
      return;
    }
    if (MELEE_OR_ATTACK_IDS.has(action.id)) {
      if (action.id !== 'charge') {
        const selfReach = Math.max(
          1,
          ...(profile?.weapons ?? [])
            .filter((w) => w.category === 'melee_reach')
            .map((w) => w.baseRangeGrids || 1)
        );
        const petOrder = profile?.kind === 'animal' ? targetToken.state.animalOrder : undefined;
        const lockedDestrId = petOrder?.targetDestructibleId;
        const lockedTokId = petOrder?.targetTokenId;
        if (
          lockedDestrId &&
          activeDestructibles.some((d) => d.id === lockedDestrId) &&
          (tacticalGeoBundle.destrDistMap[lockedDestrId] ?? 999) <= selfReach
        ) {
          setAttackTargetId(lockedDestrId);
        } else if (
          lockedTokId &&
          sceneTokens[lockedTokId] &&
          sceneTokens[lockedTokId].state.faction !== targetToken.state.faction &&
          sceneTokens[lockedTokId].state.hp > 0 &&
          (tacticalGeoBundle.tokenDistMap[lockedTokId] ?? 999) <= selfReach
        ) {
          setAttackTargetId(lockedTokId);
        } else {
          const curDist = attackTargetId ? tacticalGeoBundle.tokenDistMap[attackTargetId] : undefined;
          if (typeof curDist !== 'number' || curDist > selfReach) {
            const nearestInReach = Object.values(sceneTokens)
              .filter(
                (t) =>
                  t.id !== targetToken.id &&
                  t.state.faction !== targetToken.state.faction &&
                  t.state.hp > 0
              )
              .map((t) => ({ t, d: tacticalGeoBundle.tokenDistMap[t.id] ?? 999 }))
              .filter((x) => x.d <= selfReach)
              .sort((a, b) => a.d - b.d)[0];
            if (nearestInReach) {
              setAttackTargetId(nearestInReach.t.id);
            }
          }
        }
      }
      setConfirmState({ type: 'melee_attack_pick', action });
      return;
    }
    if (action.triggersDyingRuptureWarning) {
      setConfirmState({ type: 'dying_rupture', action });
      return;
    }
    if (action.slot === 'reaction') {
      setConfirmState({ type: 'reaction_outcome', action });
      return;
    }
    if (action.id === 'go_to_paris_free') {
      setConfirmState({ type: 'paris_choice', action });
      return;
    }

    if (action.id === 'dual_pistols_volley') {
      const rAct = computed?.actions.find((a) => a.id === 'ranged_shot') ?? action;
      setConfirmState({ type: 'ranged_weapon_pick', action: rAct });
      return;
    }

    if (action.id === 'suppressive_fire_act') {
      setConfirmState({ type: 'suppressive_pick', action });
      return;
    }

    await executeStandardOrMoveAction(action, false);
  };

  useEffect(() => {
    // 切换回合、更换行动单位或结束战斗时自动清空上一回合残留的[迎击冲锋拦截]与[借机已触发]全部横幅
    setPendingChargeAfterBrace(null);
    setPendingPostAoOAttack(null);
    setPendingAoOTrigger(null);
  }, [targetToken?.id, combat.round, combat.activeIndex, combat.active]);

  useEffect(() => {
    if (!obrReady) return;
    return subscribeCrossIframeEvent((payload) => {
      if (payload.type === 'CLIPPY_FOCUS_ACTION') {
        setQueuedClippyActionId(payload.actionId);
      } else if (
        payload.type === 'COMBAT_MODAL_RESOLVED' &&
        payload.lines.some((l) => l.includes('强制刹车') || l.includes('冲锋攻击已取消'))
      ) {
        setPendingChargeAfterBrace(null);
      }
    });
  }, [obrReady]);

  useEffect(() => {
    if (!queuedClippyActionId || !(isGm || isMyTurn) || !computed) return;
    const act = computed.actions.find((a) => a.id === queuedClippyActionId);
    setQueuedClippyActionId(null);
    if (act && act.enabled) {
      void handleActionClick(act);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedClippyActionId, isGm, isMyTurn, computed]);

  const handleExecuteDualPistolsVolley = async (cfg: {
    primary: WeaponProfile;
    secondary: WeaponProfile;
    action: ComputedActionMeta;
    targetName?: string;
    rangePrimary: ReturnType<typeof evaluateWeaponRange>;
    rangeSecondary: ReturnType<typeof evaluateWeaponRange>;
    baseBonusDice: number;
    basePenaltyDice: number;
    concealment: 'none' | 'normal_20' | 'total_50';
    modNotes: string[];
    fightingDefensively?: boolean;
  }) => {
    if (!targetToken || !computed) return;
    const {
      primary,
      secondary,
      action,
      targetName,
      rangePrimary,
      rangeSecondary,
      baseBonusDice,
      basePenaltyDice,
      concealment,
      modNotes,
      fightingDefensively,
    } = cfg;

    setBusy(true);
    try {
      const hadAid = Boolean(targetToken.state.aidedAttackBonus);
      let nextState: TokenCombatMetadata = {
        ...targetToken.state,
        statuses: [...targetToken.state.statuses],
        weaponStates: { ...targetToken.state.weaponStates },
        turn: consumeActionInTurn(targetToken.state.turn, action),
      };

      const targetTok =
        attackTargetId && attackTargetId !== targetToken.id ? sceneTokens[attackTargetId] : undefined;
      const targetProf = targetTok ? roster.characters[targetTok.state.charId] : undefined;
      const targetLabel = targetTok
        ? targetTok.state.customName ?? targetProf?.name ?? targetTok.name
        : targetName || '指定目标';
      const targetDestr =
        !targetTok && attackTargetId ? sceneDestructibles[attackTargetId] : undefined;

      let workingRoster = roster;
      let workingTargetProf = targetProf;
      let workingTargetState: TokenCombatMetadata | null = targetTok
        ? { ...targetTok.state, statuses: [...targetTok.state.statuses] }
        : null;
      let targetDirty = false;
      let totalAmmoSpent = 0;
      let hitCount = 0;
      let totalActualLoss = 0;
      let maxSingleHit = 0;
      let critCount = 0;
      let extremeCount = 0;
      let fumbleCount = 0;
      let lastDyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
      let logKind: 'turn' | 'damage' | 'stress' | 'status' = 'turn';
      const extraNotes: string[] = [];

      if (targetName) {
        extraNotes.push(`目标：【${targetLabel}】`);
      }

      const shots = [
        {
          tag: '主手',
          weapon: primary,
          rangeEval: rangePrimary,
          bonusDice: baseBonusDice,
          penaltyDice: Math.min(3, basePenaltyDice + rangePrimary.rangePenaltyDice),
        },
        {
          tag: profile?.feats.includes('double_tap') ? '副手(连发稳控免除惩罚骰)' : '副手(+1 惩罚骰)',
          weapon: secondary,
          rangeEval: rangeSecondary,
          bonusDice: Math.max(0, baseBonusDice - (hadAid ? 1 : 0)),
          penaltyDice: Math.min(3, basePenaltyDice + rangeSecondary.rangePenaltyDice + (profile?.feats.includes('double_tap') ? 0 : 1)),
        },
      ];

      const primaryGunSfx = resolveGunSfxSlot(primary.category, primary.skill, primary.name);
      const secondaryGunSfx = resolveGunSfxSlot(secondary.category, secondary.skill, secondary.name);
      void broadcastSfx(primaryGunSfx);
      window.setTimeout(() => void broadcastSfx(secondaryGunSfx), 170);

      for (const shot of shots) {
        const w = shot.weapon;
        const ws = nextState.weaponStates[w.id] ?? { ammo: w.maxAmmo };
        let ammoTag = '';
        if (typeof w.maxAmmo === 'number') {
          const curAmmo = typeof ws.ammo === 'number' ? ws.ammo : w.maxAmmo;
          const nxtAmmo = Math.max(0, curAmmo - 1);
          nextState.weaponStates[w.id] = { ...ws, ammo: nxtAmmo };
          totalAmmoSpent += Math.max(0, curAmmo - nxtAmmo);
          ammoTag = ` 剩余弹药 ${nxtAmmo}/${w.maxAmmo}`;
        }

        const skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun' =
          w.category === 'shotgun' || w.category === 'shotgun_slug'
            ? 'firearms_shotgun'
            : w.category === 'rifle'
            ? 'firearms_rifle'
            : 'firearms_handgun';
        const skillVal = profile?.skills[skillKey] ?? 20;

        if (!rollDmgOnAttack) {
          extraNotes.push(`${shot.tag}【${w.name}】宣告开火${ammoTag}`);
          if (!targetDestr && strayCoverId && sceneDestructibles[strayCoverId]) {
            const strayRoll = rollDiceFormula(shot.rangeEval.effectiveDamageExpr || w.damage || '1d10', '0');
            const sRes = await applyDestructibleDamageToScene(strayCoverId, strayRoll.total, {
              isRanged: true,
              toolBypass: false,
              isStray: true,
            });
            if (sRes) {
              extraNotes.push(...sRes.notes);
              logKind = 'damage';
            }
          }
          continue;
        }

        if (targetDestr) {
          const dRoll = rollDiceFormula(shot.rangeEval.effectiveDamageExpr || w.damage || '1d10', '0');
          const dRes = await applyDestructibleDamageToScene(targetDestr.id, dRoll.total, {
            isRanged: true,
            toolBypass: toolBypassHardness,
          });
          if (dRes) {
            extraNotes.push(`${shot.tag}【${w.name}】${ammoTag}：${dRes.notes.join('，')}`);
            logKind = 'damage';
            if (dRes.nowDestroyed && targetToken.state.faction === 'pc') {
              await recordCombatStat({
                tokenId: targetToken.id,
                charId: targetToken.state.charId,
                name: displayName,
                faction: 'pc',
                delta: { nodesDestroyed: 1 },
              });
            }
          }
          continue;
        }

        const hitRoll = rollCoCCheck({
          target: skillVal,
          bonusDice: shot.bonusDice,
          penaltyDice: shot.penaltyDice,
        });
        if (nextState.aidedAttackBonus) {
          nextState.aidedAttackBonus = false;
        }
        if (hitRoll.level === 'critical') critCount += 1;
        if (hitRoll.level === 'extreme') extremeCount += 1;
        if (hitRoll.level === 'fumble') fumbleCount += 1;

        let jamNote = '';
        if (w.malfunction && hitRoll.total >= w.malfunction) {
          nextState.weaponStates[w.id] = { ...(nextState.weaponStates[w.id] ?? {}), jammed: true };
          jamNote = ` [故障卡壳≥${w.malfunction}!]`;
        }

        let concealedMiss = false;
        let concealNote = '';
        if (isSuccessLevel(hitRoll.level) && concealment !== 'none') {
          const missPct = concealment === 'total_50' ? 50 : 20;
          const cRoll = Math.floor(Math.random() * 100) + 1;
          if (cRoll <= missPct) {
            concealedMiss = true;
            concealNote = ` [隐蔽失手 d100=${cRoll}≤${missPct}%]`;
          } else {
            concealNote = ` [穿透隐蔽 d100=${cRoll}]`;
          }
        }

        if (isSuccessLevel(hitRoll.level) && !concealedMiss) {
          hitCount += 1;
          logKind = 'damage';
          const dmgExpr = shot.rangeEval.effectiveDamageExpr || w.damage || '1d10';
          const dmgRoll = rollDiceFormula(dmgExpr, profile?.stats.db ?? '0');
          if (targetTok && workingTargetState) {
            const dmgRes = applyDamageToToken(workingTargetState, workingTargetProf, dmgRoll.total, {
              fromEnemyAttack: targetToken.state.faction === 'enemy',
              sourceLabel: `${displayName}·双枪齐射(${shot.tag}·${w.name})`,
            });
            workingTargetState = dmgRes.nextToken;
            targetDirty = true;
            totalActualLoss += dmgRes.actualHpLoss;
            if (dmgRes.actualHpLoss > maxSingleHit) maxSingleHit = dmgRes.actualHpLoss;
            if (dmgRes.dyingDifficulty) lastDyingDiff = dmgRes.dyingDifficulty;
            if (dmgRes.damoclesShouldActivate) {
              const damRes = await activateDamoclesInRoster(
                workingRoster,
                workingTargetProf,
                true
              );
              if (damRes.updatedRoster) workingRoster = damRes.updatedRoster;
              if (damRes.updatedProfile) workingTargetProf = damRes.updatedProfile;
            }
            const dualNotesTail = dmgRes.notes.length > 0 ? ` [${dmgRes.notes.join('；')}]` : '';
            extraNotes.push(
              `${shot.tag}【${w.name}】命中(${formatRollSummary(hitRoll)})${concealNote}${jamNote} → 伤${dmgRoll.total}(实扣${dmgRes.actualHpLoss})${ammoTag}${dualNotesTail}`
            );
          } else {
            extraNotes.push(
              `${shot.tag}【${w.name}】命中(${formatRollSummary(hitRoll)})${concealNote}${jamNote} → 掷伤 ${dmgRoll.total} (${dmgExpr})${ammoTag}`
            );
          }
        } else {
          extraNotes.push(
            `${shot.tag}【${w.name}】${concealedMiss ? '隐蔽失手' : '未命中'}(${formatRollSummary(hitRoll)})${concealNote}${jamNote}${ammoTag}`
          );
          if (strayCoverId && sceneDestructibles[strayCoverId]) {
            const strayRoll = rollDiceFormula(shot.rangeEval.effectiveDamageExpr || w.damage || '1d10', '0');
            const sRes = await applyDestructibleDamageToScene(strayCoverId, strayRoll.total, {
              isRanged: true,
              toolBypass: false,
              isStray: true,
            });
            if (sRes) {
              extraNotes.push(...sRes.notes);
              logKind = 'damage';
            }
          }
        }
      }

      if (modNotes.length > 0) {
        extraNotes.push(`环境修正：${modNotes.join('、')}`);
      }
      if (fightingDefensively && nextState.defensiveStance !== 'total_defense') {
        nextState = { ...nextState, defensiveStance: 'fighting_defensively' };
        extraNotes.push('【防御式战斗】已激活(至下回合初)：闪避对抗与范围闪避 +1 奖励骰');
      }
      if (nextState.ambushReady) {
        nextState = { ...nextState, ambushReady: undefined, ambushStealthMeta: undefined };
      }

      if (targetTok && workingTargetState && targetDirty) {
        try {
          const finalTargetState = workingTargetState;
          await writeTokenCombat(targetTok.id, () => finalTargetState);
          await syncTokenHud(targetTok.id, finalTargetState, {
            profile: workingTargetProf,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          });
          if (totalActualLoss > 0 && targetToken.state.faction === 'pc') {
            await recordAggroEventsBatch([
              {
                actorTokenId: targetToken.id,
                actorName: displayName,
                targetTokenId: targetTok.id,
                targetName: targetTok.state.customName ?? targetProf?.name ?? targetTok.name,
                kind: 'damage',
                amount: totalActualLoss,
                summary: `双枪齐射实扣 ${totalActualLoss} HP`,
              },
            ]);
          }
          const isEnemyDmgTarget =
            targetTok.state.faction === 'enemy' || targetProf?.kind === 'npc';
          const hpFoggedLog =
            isEnemyDmgTarget && !isEnemyHpRevealed(targetTok.state.charId, bestiary);
          const hpTail = hpFoggedLog
            ? `总实扣 ${totalActualLoss} HP (伤势：${getWoundFogTier(finalTargetState.hp, finalTargetState.maxHp).label})`
            : `总实扣 ${totalActualLoss} HP (剩余 ${finalTargetState.hp}/${finalTargetState.maxHp})`;
          extraNotes.push(`【${targetLabel}】受损：${hpTail}`);
          if (lastDyingDiff) {
            await sendBroadcast({
              type: 'PROMPT_DYING_CHECK',
              targetTokenId: targetTok.id,
              difficulty: lastDyingDiff,
              reason: `${displayName}·双枪齐射`,
            });
          }
        } catch {
          extraNotes.push(`目标【${targetLabel}】棋子已锁定，请 KP 手动扣除伤害`);
        }
      }

      if (targetToken.state.faction === 'pc') {
        void recordCombatStat({
          tokenId: targetToken.id,
          charId: targetToken.state.charId,
          name: displayName,
          faction: 'pc',
          delta: {
            ammoSpent: totalAmmoSpent,
            attacks: 2,
            hits: hitCount,
            damageDealt: totalActualLoss,
            singleHitDamage: maxSingleHit,
            singleHitWeapon: `双枪齐射(${primary.name}/${secondary.name})`,
            kills:
              targetTok && workingTargetState && targetTok.state.hp > 0 && workingTargetState.hp <= 0
                ? 1
                : 0,
            crits: critCount,
            extremes: extremeCount,
            fumbles: fumbleCount,
          },
        });
        if (combat.active) {
          const aggroList: Array<{
            actorTokenId: string;
            actorName: string;
            targetTokenId?: string;
            targetName?: string;
            kind: 'damage' | 'sound_light';
            amount: number;
            summary: string;
          }> = [
            {
              actorTokenId: targetToken.id,
              actorName: displayName,
              targetTokenId: targetTok?.id,
              targetName: targetTok ? targetLabel : undefined,
              kind: 'sound_light',
              amount: 1,
              summary: '双枪齐射开火声响',
            },
          ];
          if (totalActualLoss > 0 && targetTok) {
            aggroList.push({
              actorTokenId: targetToken.id,
              actorName: displayName,
              targetTokenId: targetTok.id,
              targetName: targetLabel,
              kind: 'damage',
              amount: totalActualLoss,
              summary: `双枪齐射实扣 ${totalActualLoss} HP`,
            });
          }
          void recordAggroEventsBatch(aggroList);
        }
      }

      nextState.turn = {
        ...nextState.turn,
        turnRecords: [
          ...(nextState.turn.turnRecords ?? []),
          `双枪齐射→${targetLabel}(命中${hitCount}/2${totalActualLoss > 0 ? `·-${totalActualLoss}HP` : ''})`,
        ],
      };

      setConfirmState(null);
      await commitTokenUpdate(
        nextState,
        `${roundPrefix}${displayName} 发动【双枪齐射】(整轮) → ${targetLabel}`,
        extraNotes.join('｜'),
        logKind,
        profile,
        undefined,
        true
      );

      const dualAoOThreateners = filterAoOThreatenersForRangedShot({
        actionId: action.id,
        threateningEnemies,
        targetTokenId: targetTok?.id,
        targetDistanceGrids:
          targetTok
            ? effectiveRangedDist ?? tacticalGeoBundle.tokenDistMap[targetTok.id]
            : undefined,
        hasPointBlankMaster: Boolean(profile?.feats.includes('point_blank_master')),
      });
      if (action.provokesAoO && dualAoOThreateners.length > 0) {
        await triggerAoOFromAction(
          targetToken.id,
          targetToken.state.charId,
          dualAoOThreateners,
          '双枪齐射'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStartShotgunCone = async (weapon: WeaponProfile, action?: ComputedActionMeta) => {
    if (!targetToken) return;
    const triggerRupture =
      action?.triggersDyingRuptureWarning ??
      Boolean(
        targetToken.state.faction !== 'enemy' &&
          profile?.kind !== 'npc' &&
          (targetToken.state.hp <= 0 || targetToken.state.statuses.some((st) => st.id === 'dying')) &&
          !profile?.feats.includes('refuse_death')
      );
    setConfirmState(null);
    setPendingConeShot({
      shooterId: targetToken.id,
      weaponId: weapon.id,
      weaponName: weapon.name,
      damage: weapon.damage || '4d6',
      consumeStandard: true,
      triggerDyingRupture: triggerRupture,
    });
    await activateShotgunConeTool();
  };

  const handleResolveReaction = async (succeeded: boolean) => {
    if (!targetToken || !computed || !confirmState || confirmState.type !== 'reaction_outcome') {
      return;
    }
    const def = ACTION_DEF_MAP.get(confirmState.action.id);
    const penalty = computed.limits.nextReactionPenaltyDice;
    const nextTurn = applyReactionResult(
      targetToken.state.turn,
      computed.limits.extraReactionsMax,
      succeeded
    );
    const lockedNow = nextTurn.flatFooted.reactionExhausted;
    nextTurn.turnRecords = [
      ...(nextTurn.turnRecords ?? []),
      `反应[${def?.shortLabel ?? '反应'}]${succeeded ? '成功' : '失败'}`,
    ];

    setConfirmState(null);
    await commitTokenUpdate(
      { ...targetToken.state, turn: nextTurn },
      `${roundPrefix}${displayName} 反应【${def?.shortLabel ?? '反应'}】${succeeded ? '成功' : '失败'}`,
      `本次惩罚骰 +${penalty}${lockedNow ? '；反应失败或透支耗尽，立即陷入【措手不及】锁死反应区' : ''}`
    );
  };

  const handleResolveParis = async (grantSlot: 'standard' | 'move') => {
    if (!targetToken || !confirmState || confirmState.type !== 'paris_choice') return;
    const r = rollDiceFormula('1d10');
    const sr = applyStressToToken(targetToken.state, profile, r.total);
    const nextTurn = pushUndoSnapshot(sr.nextToken.turn);
    nextTurn.parisExtraSlotAvailable = grantSlot;
    nextTurn.parisTriggeredThisTurn = true;
    nextTurn.turnRecords = [
      ...(nextTurn.turnRecords ?? []),
      `去巴黎(+1 ${grantSlot === 'standard' ? '标准动作' : '移动动作'}, 压力 +${r.total})`,
    ];

    setConfirmState(null);
    await commitTokenUpdate(
      {
        ...sr.nextToken,
        usedGoToParis: true,
        turn: nextTurn,
      },
      `${roundPrefix}${displayName} 发动【去巴黎】`,
      `立刻获得 1 个额外${grantSlot === 'standard' ? '标准动作' : '移动动作'}，压力 +${r.total} (1d10)，下一回合仅剩半速移动`,
      'stress'
    );
  };

  const handleEndTurnFromHud = async () => {
    if (!canEndTurn) return;
    setBusy(true);
    try {
      await advanceCombatTurn(combat, roster);
      if (!isGm) {
        await closeBottomHudPopover();
      }
    } finally {
      setBusy(false);
    }
  };

  const hpPct =
    targetToken && targetToken.state.maxHp > 0
      ? Math.max(0, Math.min(100, Math.round((targetToken.state.hp / targetToken.state.maxHp) * 100)))
      : 0;
  const stressPct =
    targetToken && targetToken.state.stressMax > 0
      ? Math.max(0, Math.min(100, Math.round((targetToken.state.stress / targetToken.state.stressMax) * 100)))
      : 0;

  const turnBadgeTip = isViewingActiveTurn
    ? HUD_TIPS.activeTurnBadge
    : HUD_TIPS.selectedTokenBadge;

  const redCircleTip = targetToken?.state.turn.flatFooted.redCircleLocked
    ? HUD_TIPS.redCircleLocked
    : HUD_TIPS.redCircleActive;

  const canQuickClaimInHud = Boolean(
    !isGm &&
      claimedCharIds.length === 0 &&
      selectedTracked &&
      selectedTracked.state.faction !== 'enemy'
  );
  const quickClaimName = selectedTracked
    ? roster.characters[selectedTracked.state.charId]?.name ?? selectedTracked.name
    : '';

  const previewDurability =
    TEMP_WEAPON_CATEGORIES[newTempCat].defaultDurability +
    (profile?.feats.includes('improvised_brawler') ||
      hasFeatByKeyword(profile?.feats, ['improvised', 'brawler', 'temp_weapon', 'handy'])
      ? 1
      : 0);

  return (
    <div className="hud-stage">
      <div className="bg3-dock">
        <div className="hud-win98-bar">
          <span>
            战术动作快捷栏.exe — {targetToken ? `${displayName}${isPinnedCurrent ? ' [已锁定]' : ''}` : isGm ? '未选中棋子' : '等待回合'}{' '}
            {isGm ? '[KP]' : '[PC]'}
          </span>
          <button
            type="button"
            className="win98-ctrl-btn"
            onClick={() => void closeBottomHudPopover()}
            data-tip-title={HUD_TIPS.closeHud.title}
            data-tip={HUD_TIPS.closeHud.body}
          >
            ×
          </button>
        </div>

        <div className="hud-dock-body">
          {!obrReady ? (
            <div className="hud-empty">
              <div className="muted">正在连接 Owlbear SDK...</div>
              <button type="button" className="hud-close" onClick={() => void closeBottomHudPopover()}>
                ×
              </button>
            </div>
          ) : !isGm && claimedCharIds.length === 0 ? (
            <div className="hud-empty">
              <div>
                <strong>尚未绑定你的角色棋子</strong>
                <div className="muted">
                  请先在左侧「档案」点击【绑定为我的棋子】，轮到你的回合时动作栏将自动开放。
                </div>
              </div>
              <div className="pill-row">
                {canQuickClaimInHud && selectedTracked && (
                  <button
                    type="button"
                    className="btn-xs accent"
                    onClick={() => claimChar(selectedTracked.state.charId)}
                  >
                    绑定【{quickClaimName}】
                  </button>
                )}
                <button type="button" className="btn-xs" onClick={() => void closeBottomHudPopover()}>
                  收起
                </button>
              </div>
            </div>
          ) : !isGm && !isMyTurn && !myClaimedTokenOnScene ? (
            <div className="hud-empty">
              <div>
                <strong>
                  {combat.active ? `当前为【${activeTurnName}】的回合` : '战斗尚未开始'}
                </strong>
                <div className="muted">
                  非本人回合无法查看与操作动作栏，轮到你的回合时会自动为你展开。
                </div>
              </div>
              <button type="button" className="btn-xs" onClick={() => void closeBottomHudPopover()}>
                收起
              </button>
            </div>
          ) : !targetToken || !computed ? (
            <div className="hud-empty">
              <div>
                <strong>孟子的战斗轮 · 底部动作栏</strong>
                <div className="muted">请在地图上选中 1 枚已绑定档案的棋子，或开启先攻战斗轮。</div>
              </div>
              <button type="button" className="hud-close" onClick={() => void closeBottomHudPopover()}>
                ×
              </button>
            </div>
          ) : (
            <>
              <div className="bg3-portrait-col">
                <div className="bg3-name-row">
                  <strong className="bg3-name">{displayName}</strong>
                  {isGm && targetToken ? (
                    <button
                      type="button"
                      className={`btn-xs ${isPinnedCurrent ? 'accent' : ''}`}
                      title={
                        isPinnedCurrent
                          ? '已锁定当前棋子界面；点击解锁以恢复随选中切换'
                          : '点击锁定当前棋子界面（点别处或其他棋子都不会切走）'
                      }
                      onClick={() => {
                        if (pinnedTokenId === targetToken.id) {
                          setPinnedTokenId(null);
                          setStickyTokenId(targetToken.id);
                        } else {
                          setPinnedTokenId(targetToken.id);
                        }
                      }}
                    >
                      {isPinnedCurrent
                        ? '已锁定'
                        : isViewingActiveTurn
                        ? '回合·锁定'
                        : '锁定当前'}
                    </button>
                  ) : (
                    <span
                    className={`badge ${isViewingActiveTurn ? 'ok' : 'warn'}`}
                    data-tip-title={turnBadgeTip.title}
                    data-tip={turnBadgeTip.body}
                  >
                    {isViewingActiveTurn ? '当前回合' : isOffTurnPlMode && combat.active ? '跨回合·自由/反应' : '已选棋子'}
                  </span>
                  )}
                </div>

                <div
                  className="vital-bar"
                  data-tip-title={
                    profile?.immuneToDamage
                      ? '无法被伤害（免疫全部 HP 伤害）'
                      : formatTip(HUD_TIPS.hpBar.title, {
                          hp: targetToken.state.hp,
                          maxHp: targetToken.state.maxHp,
                        })
                  }
                  data-tip={
                    profile?.immuneToDamage
                      ? '该敌方单位免疫所有常规攻击、流血、着火与地形 HP 伤害。'
                      : formatTip(HUD_TIPS.hpBar.body, {
                          armor: targetToken.state.armor,
                        })
                  }
                >
                  {(() => {
                    const isEnemyTarget =
                      targetToken.state.faction === 'enemy' || profile?.kind === 'npc';
                    const fogged =
                      !isGm && isEnemyTarget && !isEnemyHpRevealed(targetToken.state.charId, bestiary);
                    const fog = fogged ? getWoundFogTier(targetToken.state.hp, targetToken.state.maxHp) : null;
                    return (
                      <>
                        <div
                          className="vital-fill hp"
                          style={{
                            width: fogged || profile?.immuneToDamage ? '100%' : `${hpPct}%`,
                            ...(fog
                              ? { background: fog.fill }
                              : profile?.immuneToDamage
                              ? { background: '#6c4fd6' }
                              : {}),
                          }}
                        />
                        <span>
                          {fog
                            ? `伤势：${fog.label}`
                            : profile?.immuneToDamage
                            ? 'HP 免疫（无法伤害）'
                            : `HP ${targetToken.state.hp}/${targetToken.state.maxHp}${
                                targetToken.state.armor > 0 ? ` · 甲${targetToken.state.armor}` : ''
                              }`}
                        </span>
                      </>
                    );
                  })()}
                </div>

                {targetToken.state.faction !== 'enemy' && profile?.kind !== 'npc' && profile?.kind !== 'animal' && (
                <div
                  className="vital-bar"
                  data-tip-title={formatTip(HUD_TIPS.stressBar.title, {
                    stress: targetToken.state.stress,
                    stressMax: targetToken.state.stressMax,
                  })}
                  data-tip={HUD_TIPS.stressBar.body}
                >
                  <div
                    className={`vital-fill ${stressPct >= 100 ? 'overload' : stressPct >= 50 ? 'threshold' : 'stress'}`}
                    style={{ width: `${stressPct}%` }}
                  />
                  <div className="threshold-tick" />
                  <span>
                    压力 {targetToken.state.stress}/{targetToken.state.stressMax}
                  </span>
                </div>
                )}

                {profile?.kind !== 'animal' && (
                  <div
                    className="muted"
                    style={{ fontSize: 10, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                    title={`当前持械：${formatHandsSummary(targetToken.state, profile)}`}
                  >
                    持：{formatHandsSummary(targetToken.state, profile)}
                  </div>
                )}
                {ownedAnimalTokens.length > 0 && (
                  <div className="pill-row" style={{ marginTop: 3 }}>
                    {ownerTokenOnScene && (
                      <button
                        type="button"
                        className={`btn-xs ${targetToken.id === ownerTokenOnScene.id ? 'accent' : ''}`}
                        onClick={() => {
                          setControlledAnimalId(null);
                          void OBR.player.select([ownerTokenOnScene.id]).catch(() => {});
                        }}
                      >
                        {roster.characters[ownerTokenOnScene.state.charId]?.name ?? ownerTokenOnScene.name}
                      </button>
                    )}
                    {ownedAnimalTokens.map((pet) => {
                      const pName = pet.state.customName ?? roster.characters[pet.state.charId]?.name ?? pet.name;
                      const ordered = Boolean(pet.state.animalOrder?.active);
                      const shaken = Boolean(pet.state.animalOrderShaken);
                      const isControlling = targetToken.id === pet.id;
                      const canSwitch = isGm || ordered;
                      const ordSummary = formatAnimalOrderSummary(
                        pet.state.animalOrder,
                        pet.state.animalCarriedDrop?.label,
                        pet.state.animalOrderShaken
                      );
                      return (
                        <button
                          key={pet.id}
                          type="button"
                          aria-disabled={!canSwitch}
                          className={`btn-xs ${isControlling ? 'accent' : shaken && !ordered ? 'danger' : !canSwitch ? 'is-disabled' : ''}`}
                          title={
                            ordered
                              ? `持续指令：${ordSummary}（点击切换操控）`
                              : shaken
                              ? `${pName} 刚遭受重伤受惊动摇，请由主人使用【特殊指令】重新收束`
                              : '尚未下达持续指令，请先由主人使用【普通指令】或【特殊指令】下令'
                          }
                          onClick={() => {
                            if (!canSwitch) return;
                            setControlledAnimalId(pet.id);
                            void OBR.player.select([pet.id]).catch(() => {});
                          }}
                        >
                          {pName}
                          {ordered ? '●' : shaken ? '!' : '○'}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="bg3-tags">
                  {profile?.kind === 'animal' && (
                    <>
                      <span
                        className={`mini-tag ${targetToken.state.animalOrder?.active ? 'ok-tag' : targetToken.state.animalOrderShaken ? 'red' : ''}`}
                        data-tip-title="动物伙伴指令状态"
                        data-tip={
                          targetToken.state.animalOrder?.active
                            ? `当前维持指令：${formatAnimalOrderSummary(
                                targetToken.state.animalOrder,
                                targetToken.state.animalCarriedDrop?.label,
                                targetToken.state.animalOrderShaken
                              )}。\n持续指令在每轮主人回合初自动维持并刷新行动槽，直至锁定目标倒下、脱离视野或主人切换指令。`
                            : targetToken.state.animalOrderShaken
                            ? '动物伙伴因遭受重伤处于受惊动摇，原持续指令已中断，需主人使用【特殊指令】通过驯兽检定重新安抚收束。'
                            : '当前无持续指令，请切回主人下达【普通指令】或【特殊指令】。'
                        }
                      >
                        指令：{formatAnimalOrderSummary(
                          targetToken.state.animalOrder,
                          targetToken.state.animalCarriedDrop?.label,
                          targetToken.state.animalOrderShaken
                        )}
                      </span>
                      {targetToken.state.animalCourageUnlocked && (
                        <span
                          className="mini-tag ok-tag"
                          data-tip-title="无畏怪谈"
                          data-tip="本场战斗已通过主人的特殊指令克服对超自然怪谈与首领的本能畏惧，后续普通追击指令亦可直接扑咬超自然目标。"
                        >
                          无畏怪谈
                        </span>
                      )}
                      {targetToken.state.animalCarriedDrop && (
                        <span
                          className="mini-tag warn"
                          data-tip-title="口中叼着物品"
                          data-tip={`当前叼着【${targetToken.state.animalCarriedDrop.label}】；叼物期间暂停撕咬攻击，跑回同伴身旁后可点自由动作【放下物品】交接。`}
                        >
                          叼着：{targetToken.state.animalCarriedDrop.label}
                        </span>
                      )}
                    </>
                  )}
                  <span
                    className="mini-tag"
                    data-tip-title={
                      computed.limits.isIsolated
                        ? HUD_TIPS.isolatedTag.title
                        : formatTip(HUD_TIPS.alliesTag.title, { allies: nearbyAllies })
                    }
                    data-tip={
                      computed.limits.isIsolated
                        ? HUD_TIPS.isolatedTag.body
                        : formatTip(HUD_TIPS.alliesTag.body, { allies: nearbyAllies })
                    }
                  >
                    {computed.limits.isIsolated ? '孤立' : `邻接同伴 ${nearbyAllies}`}
                  </span>
                  {tempWeapons.length > 0 && (
                    <span
                      className="mini-tag"
                      data-tip-title={`随手临时武器 (${tempWeapons.length})`}
                      data-tip={tempWeapons
                        .map(
                          (tw) =>
                            `${tw.name} (${TEMP_WEAPON_CATEGORIES[tw.category].label} · 耐久 ${tw.durability}/${tw.maxDurability}${tw.broken ? ' · 已破损' : ''})`
                        )
                        .join('\n')}
                    >
                      临时武器 {tempWeapons.length}
                    </span>
                  )}
                  {activeFlankNotes.length > 0 && (
                    <span
                      className="mini-tag ok-tag"
                      data-tip-title={HUD_TIPS.flankTag.title}
                      data-tip={formatTip(HUD_TIPS.flankTag.body, {
                        targets: activeFlankNotes.join('、'),
                      })}
                    >
                      夹击 +1 奖励骰
                    </span>
                  )}
                  {targetToken.state.carryingAlly && (
                    <span
                      className="mini-tag warn"
                      data-tip-title={`正在${targetToken.state.carryingAlly.mode === 'carry' ? '抱起' : '拖行'}队友`}
                      data-tip={`正在带着【${targetToken.state.carryingAlly.targetName}】随行：移速减半、闪避 +1 惩罚骰，使用自由动作「放下队友」可随时放下。`}
                    >
                      {targetToken.state.carryingAlly.mode === 'carry' ? '抱起' : '拖行'}:
                      {targetToken.state.carryingAlly.targetName}
                    </span>
                  )}
                  {targetToken.state.carriedByTokenId && (
                    <span className="mini-tag ok-tag">被队友携行中</span>
                  )}
                  {targetToken.state.ambushReady && (
                    <span
                      className="mini-tag red"
                      data-tip-title="偷袭就绪"
                      data-tip="由潜行成功或隐匿现身触发：下一次近战/战技或 30 尺内远程首击令目标陷入【措手不及】（禁闪避与反击，命中无额外奖励骰），攻击结算后自动显形。"
                    >
                      偷袭就绪
                    </span>
                  )}
                  {targetToken.state.defensiveStance === 'total_defense' && (
                    <span
                      className="mini-tag ok-tag"
                      data-tip-title="全防御姿态"
                      data-tip="持续至你下回合开始：闪避对抗与范围闪避 +1 奖励骰，额外反应惩罚骰减 1 级（第 1 次免除惩罚骰，第 2 次起仅 +1 惩罚骰）；期间禁止反击与发动借机攻击。"
                    >
                      全防御
                    </span>
                  )}
                  {targetToken.state.defensiveStance === 'fighting_defensively' && (
                    <span
                      className="mini-tag ok-tag"
                      data-tip-title="防御式战斗姿态"
                      data-tip="持续至你下回合开始：本轮主动攻击 +1 惩罚骰，闪避对抗与范围闪避 +1 奖励骰（可正常反击与借机）。"
                    >
                      防御式战斗
                    </span>
                  )}
                  {targetToken.state.nextAttackBuff && (
                    <span
                      className="mini-tag red"
                      data-tip-title={`【${targetToken.state.nextAttackBuff.label}】强化已激活`}
                      data-tip={`下一次攻击自动计入 +${targetToken.state.nextAttackBuff.bonusDice} 奖励骰，命中伤害额外 +${targetToken.state.nextAttackBuff.extraDamage}（结算后消耗）。`}
                    >
                      {targetToken.state.nextAttackBuff.label}(+{targetToken.state.nextAttackBuff.bonusDice} 奖励骰 / +{targetToken.state.nextAttackBuff.extraDamage} 伤害)
                    </span>
                  )}
                  {targetToken.state.seizedLivingProp && (
                    <span
                      className="mini-tag warn"
                      data-tip-title={`强行夺械：${targetToken.state.seizedLivingProp.propName}`}
                      data-tip={`已作为临时武器握持在手（攻击报幕员全额伤）；每到你回合初自动与该道具过 STR 对抗（当前第 ${targetToken.state.seizedLivingProp.roundsHeld}/${targetToken.state.seizedLivingProp.maxRounds} 轮，落败或满轮自动脱手）。`}
                    >
                      夺械:{targetToken.state.seizedLivingProp.propName}({targetToken.state.seizedLivingProp.roundsHeld}/{targetToken.state.seizedLivingProp.maxRounds})
                    </span>
                  )}
                  {targetToken.state.redCircle.active && (
                    <span
                      className="mini-tag red"
                      data-tip-title={redCircleTip.title}
                      data-tip={redCircleTip.body}
                    >
                      {targetToken.state.turn.flatFooted.redCircleLocked ? '仇恨锁定：措手不及' : '仇恨锁定'}
                    </span>
                  )}
                  {targetToken.state.inDifficultTerrain && (
                    <span
                      className="mini-tag warn"
                      data-tip-title="处于困难地形"
                      data-tip="由地图地形自动判定：移动力减半，且禁用 5 尺快步、冲锋与奔跑（飞行或【翻越跑酷】可豁免）。"
                    >
                      困难地形
                    </span>
                  )}
                  {targetToken.state.onHighGround && (
                    <span
                      className="mini-tag ok-tag"
                      data-tip-title="占据高台优势"
                      data-tip="由地图高台自动判定：攻击低处目标获得 +1 奖励骰，且无视低矮墙体与生物软掩蔽。"
                    >
                      高台
                    </span>
                  )}
                  {targetToken.state.statuses.slice(0, 3).map((s) => {
                    const tip = getStatusTooltip(s.id, STATUS_LABELS[s.id]);
                    return (
                      <span
                        key={s.id}
                        className="mini-tag warn"
                        data-tip-title={tip.title}
                        data-tip={tip.body}
                      >
                        {STATUS_LABELS[s.id]}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="bg3-center-col">
                <ActionLampBar
                  turn={targetToken.state.turn}
                  limits={computed.limits}
                  inDifficultTerrain={targetToken.state.inDifficultTerrain}
                  isMoveToolActive={isMoveToolActive}
                  isConeToolActive={isConeToolActive}
                  isGm={isGm}
                  isOffTurn={isOffTurnPlMode && combat.active}
                  onToggleLamp={(k) => void handleToggleLamp(k)}
                  onToggleMoveTool={() => void handleToggleMoveTool()}
                  onExitConeTool={() => void exitShotgunConeTool()}
                  onAdjustMoveSteps={(d) => void handleAdjustMoveSteps(d)}
                  onUndo={() => void handleUndo()}
                  onResetTurn={() => void handleResetTurn()}
                />

                {isJumpToolActive && (
                  <div
                    className="roll-banner"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '4px 8px',
                      background: '#ecfdf5',
                      borderColor: '#16a34a',
                      fontSize: 11,
                    }}
                  >
                    <span>
                      <strong>[跳跃选点中]</strong> 绿圈免检定 · 黄圈过跳跃 · 左键点落点起跳 · 按 Esc 退出
                    </span>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => void exitTacticalJumpTool('已退出跳跃模式')}
                    >
                      退出跳跃 (Esc)
                    </button>
                  </div>
                )}

                {(() => {
                  const sortedFloors = selectCameraFloorZones(sceneEnv.floorZones);
                  if (sortedFloors.length < 2) return null;
                  const curFloor = findFloorZoneForPoint(targetToken.position, sortedFloors);
                  const activeVisionProj = crossFloorVisionOn
                    ? computeCrossFloorVisionProjections({
                        tokens: [
                          {
                            tokenId: targetToken.id,
                            position: targetToken.position,
                            faction: targetToken.state.faction,
                            hp: targetToken.state.hp,
                            blinded: targetToken.state.statuses.some((s) => s.id === 'blinded'),
                          },
                        ],
                        floorZones: sortedFloors,
                        floorLinks: sceneEnv.floorLinks,
                        dpi: gridDpi,
                      })[0]
                    : undefined;
                  return (
                    <div
                      className="pill-row"
                      style={{
                        padding: '2px 6px',
                        background: '#f8fafc',
                        border: '1px solid #cbd5e1',
                        fontSize: 10,
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span className="pill-row" style={{ alignItems: 'center' }}>
                        <span className="muted" style={{ fontWeight: 700 }}>切楼层镜头:</span>
                        {sortedFloors.map((fz) => {
                          const isHere = curFloor?.id === fz.id;
                          return (
                            <button
                              key={fz.id}
                              type="button"
                              className={`btn-xs ${isHere ? 'accent' : ''}`}
                              title={`仅将你的本地镜头平滑居中至【${fz.name}】（不影响其他玩家）`}
                              onClick={() => void focusViewportOnFloorZone(fz)}
                            >
                              {getShortFloorLabel(fz.name)}
                              {isHere ? '●' : ''}
                            </button>
                          );
                        })}
                      </span>
                      <button
                        type="button"
                        className={`btn-xs ${crossFloorVisionOn ? (activeVisionProj ? 'accent' : '') : ''}`}
                        style={
                          crossFloorVisionOn && activeVisionProj
                            ? { background: '#0f766e', color: '#fff' }
                            : undefined
                        }
                        title={
                          crossFloorVisionOn
                            ? activeVisionProj
                              ? `当前正在跨层俯瞰【${activeVisionProj.reason} · ${activeVisionProj.rangeGrids}格】至【${activeVisionProj.targetFloorLabel}】（受实墙遮挡）。点击可临时关闭。`
                              : '跨楼层自动视野已开启：走上高处阳台、窗边或露台时，将自动俯瞰低层视野。点击可临时关闭。'
                            : '跨楼层自动视野已关闭。点击开启。'
                        }
                        onClick={() => {
                          const next = !crossFloorVisionOn;
                          setCrossFloorVisionOn(next);
                          setCrossFloorVisionEnabled(next);
                        }}
                      >
                        {crossFloorVisionOn
                          ? activeVisionProj
                            ? `视野：${activeVisionProj.reason}(${activeVisionProj.rangeGrids}格)`
                            : '跨层视野：开'
                          : '跨层视野：关'}
                      </button>
                    </div>
                  );
                })()}

                {(targetToken.state.flying || (targetToken.state.extraBadges ?? []).includes('flying')) && (() => {
                  const sortedFloors = selectCameraFloorZones(sceneEnv.floorZones);
                  const curFloor = findFloorZoneForPoint(targetToken.position, sortedFloors);
                  const otherFloors = sortedFloors.filter((fz) => fz.id !== curFloor?.id);
                  return (
                  <div
                    className="stack-sm"
                    style={{
                      padding: '3px 7px',
                      background: '#e0f2fe',
                      border: '1px solid #0284c7',
                      fontSize: 10.5,
                    }}
                  >
                    <div className="pill-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 700, color: '#0369a1' }}>
                        飞行中：高度 {targetToken.state.flyAltitudeFeet ?? 10} 尺（无视地面困难地形）
                      </span>
                      <span className="pill-row">
                        <button
                          type="button"
                          className="btn-xs"
                          disabled={busy || (isOffTurnPlMode && combat.active)}
                          onClick={() => {
                            const nextAlt = Math.max(0, (targetToken.state.flyAltitudeFeet ?? 10) - 5);
                            void commitTokenUpdate({
                              ...targetToken.state,
                              flying: true,
                              flyAltitudeFeet: nextAlt,
                            });
                          }}
                        >
                          -5尺
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          disabled={busy || (isOffTurnPlMode && combat.active)}
                          onClick={() => {
                            const nextAlt = Math.min(200, (targetToken.state.flyAltitudeFeet ?? 10) + 5);
                            void commitTokenUpdate({
                              ...targetToken.state,
                              flying: true,
                              flyAltitudeFeet: nextAlt,
                            });
                          }}
                        >
                          +5尺
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          disabled={busy || (isOffTurnPlMode && combat.active)}
                          onClick={() => {
                            const cleaned = (targetToken.state.extraBadges ?? []).filter((b) => b !== 'flying');
                            void commitTokenUpdate({
                              ...targetToken.state,
                              flying: false,
                              flyAltitudeFeet: undefined,
                              extraBadges: cleaned,
                            });
                          }}
                        >
                          降落
                        </button>
                      </span>
                    </div>
                    {otherFloors.length > 0 && (
                      <div className="pill-row" style={{ alignItems: 'center' }}>
                        <span style={{ fontWeight: 700, color: '#075985' }}>跨层飞往:</span>
                        {otherFloors.map((fz) => (
                          <button
                            key={fz.id}
                            type="button"
                            className="btn-xs accent"
                            disabled={busy || (isOffTurnPlMode && combat.active)}
                            title={`将【${displayName}】穿窗/跨层飞往【${fz.name}】上空`}
                            onClick={() => {
                              void (async () => {
                                setBusy(true);
                                try {
                                  await flyTokenToFloorZone({
                                    tokenId: targetToken.id,
                                    tokenName: displayName,
                                    tokenPos: targetToken.position,
                                    tokenState: targetToken.state,
                                    profile,
                                    targetZone: fz,
                                    floorZones: sortedFloors,
                                    floorLinks: sceneEnv.floorLinks,
                                    dpi: gridDpi,
                                    combatRound: combat.round,
                                    combatActive: combat.active,
                                  });
                                } finally {
                                  setBusy(false);
                                }
                              })();
                            }}
                          >
                            {getShortFloorLabel(fz.name)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  );
                })()}

                {targetToken.state.faction === 'pc' && (() => {
                  const phasedEnemies = Object.values(sceneTokens).filter(
                    (t) =>
                      t.state.faction === 'enemy' &&
                      t.state.hp > 0 &&
                      !t.state.hiddenFromPlayers &&
                      (t.state.statuses.some((s) => s.id === 'invisible') ||
                        (t.state.extraBadges ?? []).includes('phase_glitch'))
                  );
                  if (phasedEnemies.length === 0) return null;
                  const stdActionMeta = computed.actions.find((a) => a.id === 'spot_hidden_act');
                  const canUseScope = Boolean(stdActionMeta?.enabled && !(isOffTurnPlMode && combat.active));
                  const firstTarget = phasedEnemies[0];
                  const firstProf = roster.characters[firstTarget.state.charId];
                  const firstName = firstTarget.state.customName ?? firstProf?.name ?? firstTarget.name;
                  const activeBrightLightItem = (profile?.inventory ?? []).find(
                    (it) =>
                      Boolean(it.lightSpec?.lit) &&
                      (Boolean(it.lightSpec?.isStrongLight) || /强光|战术手电|照明弹|探照灯/.test(it.name))
                  );
                  // 3F 天文望远镜站位校验：仅位于树屋 3F 或距望远镜物件 ≤ 2.5 格时才开放望远镜破虚，禁止后院/1F 隔空按望远镜
                  const curActorFloor = findFloorZoneForPoint(
                    targetToken.position,
                    selectCameraFloorZones(sceneEnv.floorZones)
                  );
                  const onTreehouse3F = Boolean(
                    curActorFloor &&
                      curActorFloor.floorLevel === 3 &&
                      /树屋|tree\s*house/i.test(curActorFloor.name)
                  );
                  const nearTelescopeProp = activeDestructibles.some(
                    (d) =>
                      /望远镜|telescope/i.test(d.destructible.label) &&
                      Math.hypot(
                        d.position.x - targetToken.position.x,
                        d.position.y - targetToken.position.y
                      ) <=
                        Math.max(40, gridDpi || 150) * 2.5
                  );
                  const canAccessTelescope = isGm || onTreehouse3F || nearTelescopeProp;
                  if (!activeBrightLightItem && !canAccessTelescope) return null;
                  return (
                    <div
                      className="pill-row"
                      style={{
                        padding: '3px 7px',
                        background: '#f5f3ff',
                        border: '1px solid #7c3aed',
                        fontSize: 10.5,
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span style={{ color: '#5b21b6', fontWeight: 700 }}>
                        破虚化机制（【{firstName}】正处于虚化 50% 失手态
                        {firstTarget.state.flying ? '，飞行中，破虚即坠地+1轮失衡' : '，破虚附带1轮目眩失衡'}）
                      </span>
                      <span className="pill-row">
                        {activeBrightLightItem && (
                          <button
                            type="button"
                            className="btn-xs accent"
                            disabled={busy || !canUseScope}
                            title={`使用已点亮的【${activeBrightLightItem.name}】强光直射：免检定破除【虚化/隐形】50% 失手率，强制打断【飞行】坠地并陷入 1 轮【目眩+失衡半速】`}
                            onClick={() => {
                              if (!stdActionMeta || !canUseScope) return;
                              void (async () => {
                                setBusy(true);
                                try {
                                  void broadcastSfx('light_toggle');
                                  const nextActorState: TokenCombatMetadata = {
                                    ...targetToken.state,
                                    turn: consumeActionInTurn(targetToken.state.turn, stdActionMeta),
                                  };
                                  await commitTokenUpdate(nextActorState);
                                  const pb = applyPhaseBreakToToken(firstTarget.state);
                                  await writeTokenCombat(firstTarget.id, () => pb.nextToken);
                                  await syncTokenHud(firstTarget.id, pb.nextToken, {
                                    profile: firstProf,
                                    combatRound: combat.round,
                                    combatActive: combat.active,
                                  });
                                  await broadcastLog(
                                    'status',
                                    `${displayName} 以【${activeBrightLightItem.name}】照破【${firstName}】虚化${pb.brokeFlight ? '并迫使其坠地失衡' : '并打出硬直'}！`,
                                    `强光直射显形：${pb.summaryNote}`,
                                    undefined,
                                    true
                                  );
                                } finally {
                                  setBusy(false);
                                }
                              })();
                            }}
                          >
                            强光照破：{activeBrightLightItem.name}
                          </button>
                        )}
                        {canAccessTelescope && (
                        <button
                          type="button"
                          className="btn-xs accent"
                          disabled={busy || !canUseScope}
                          title="消耗标准动作过侦查(+1 奖励骰)：成功立即破除目标【虚化/隐形】50% 失手率，强制打断【飞行】坠地并陷入 1 轮【目眩+失衡半速】"
                          onClick={() => {
                            if (!stdActionMeta || !canUseScope) return;
                            void (async () => {
                              setBusy(true);
                              try {
                                const spotSkill = profile?.skills.spot_hidden ?? 25;
                                const roll = rollCoCCheck({
                                  target: spotSkill,
                                  bonusDice: 1,
                                  penaltyDice: 0,
                                });
                                const ok = isSuccessLevel(roll.level);
                                if (ok) {
                                  void broadcastSfx('ready_lock');
                                }
                                const nextActorState: TokenCombatMetadata = {
                                  ...targetToken.state,
                                  turn: consumeActionInTurn(targetToken.state.turn, stdActionMeta),
                                };
                                await commitTokenUpdate(nextActorState);
                                if (ok) {
                                  const pb = applyPhaseBreakToToken(firstTarget.state);
                                  await writeTokenCombat(firstTarget.id, () => pb.nextToken);
                                  await syncTokenHud(firstTarget.id, pb.nextToken, {
                                    profile: firstProf,
                                    combatRound: combat.round,
                                    combatActive: combat.active,
                                  });
                                  await broadcastLog(
                                    'roll',
                                    `${displayName} 用望远镜锁帧【${firstName}】成功${pb.brokeFlight ? '（迫使其坠地失衡）' : '（打出硬直）'}！`,
                                    `侦查(${spotSkill}%, +1 奖励骰) ${formatRollSummary(roll)}｜${pb.summaryNote}`,
                                    roll,
                                    true
                                  );
                                } else {
                                  await broadcastLog(
                                    'roll',
                                    `${displayName} 望远镜锁帧【${firstName}】未果`,
                                    `侦查(${spotSkill}%, +1 奖励骰) ${formatRollSummary(roll)}｜未能及时跟焦，目标仍处于虚化态`,
                                    roll
                                  );
                                }
                              } finally {
                                setBusy(false);
                              }
                            })();
                          }}
                        >
                          望远镜破虚
                        </button>
                        )}
                      </span>
                    </div>
                  );
                })()}

                {(() => {
                  if (!activeBlockSwap.canSwap || !activeBlockSwap.activeBlock || !activeTurnEntry) {
                    return null;
                  }
                  const activeTurnSt = activeTurnTracked?.state.turn;
                  if (
                    activeTurnSt &&
                    (activeTurnSt.standardUsed ||
                      activeTurnSt.moveUsed ||
                      activeTurnSt.fullRoundUsed ||
                      activeTurnSt.fiveFootStepUsed)
                  ) {
                    return null;
                  }
                  if (isGm) {
                    if (targetToken.id !== activeTurnEntry.tokenId) return null;
                  } else {
                    const isSelfSurprised =
                      combat.round === 0 && Boolean(targetToken.state.turn.flatFooted.surprise);
                    if (isSelfSurprised) return null;
                  }
                  const visibleCands = activeBlockSwap.candidates.filter((cand) => {
                    if (!cand?.entry?.tokenId || !sceneTokens[cand.entry.tokenId]) return false;
                    if (cand.entry.tokenId === activeTurnEntry.tokenId) return false;
                    if (cand.entry.charId && activeTurnEntry.charId && cand.entry.charId === activeTurnEntry.charId) {
                      return false;
                    }
                    if (!isGm && !isMyTurn) {
                      return claimedCharIds.includes(cand.entry.charId);
                    }
                    return true;
                  });
                  if (visibleCands.length === 0) return null;
                  return (
                    <div
                      className="inline-confirm"
                      style={{ marginBottom: 4, borderColor: '#1d4ed8', background: '#eff6ff' }}
                    >
                      <div className="form-row" style={{ justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: 4 }}>
                        <span style={{ fontSize: 11.5 }}>
                          <strong>[先攻区块#{activeBlockSwap.activeBlock.blockId} 自由切手]</strong> 同阵营相邻未行动队友可直接换先手：
                        </span>
                        <div className="pill-row">
                          {visibleCands.map((cand) => {
                            const cTok = sceneTokens[cand.entry.tokenId];
                            const cProf = roster.characters[cand.entry.charId];
                            const cName = cTok?.state.customName ?? cProf?.name ?? cTok?.name ?? '队友';
                            return (
                              <button
                                key={`${cand.entry.tokenId}_${cand.index}`}
                                type="button"
                                className="btn-xs accent"
                                disabled={busy}
                                onClick={() => {
                                  setBusy(true);
                                  void executeBlockSwapTurn({
                                    combat,
                                    targetIndex: cand.index,
                                    roster,
                                  }).finally(() => setBusy(false));
                                }}
                              >
                                换 {cName} 先动
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()}


                {confirmState?.type === 'carry_pick' && (() => {
                  const mode = confirmState.mode;
                  const actLabel = mode === 'carry' ? '抱起/背起队友（标准动作）' : '紧急拖行队友（移动动作）';
                  const picked =
                    carryableAllies.find((a) => a.token.id === carryTargetId) ??
                    carryableAllies.find((a) => a.inRange) ??
                    carryableAllies[0];
                  const rescuerStr = profile?.stats.str ?? 50;
                  const plan = picked ? evaluateCarryDifficulty(rescuerStr, picked.siz, mode) : null;
                  const canExecute = Boolean(picked && picked.inRange && !busy);
                  return (
                    <div
                      className="inline-confirm"
                      style={{ marginBottom: 4, borderColor: '#0f766e', background: '#f0fdfa' }}
                    >
                      <div className="stack-sm" style={{ width: '100%' }}>
                        <div className="form-row" style={{ justifyContent: 'space-between', width: '100%' }}>
                          <strong>{actLabel} · 限邻接 1 格内 · 成功后随你移动</strong>
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => setConfirmState(null)}
                          >
                            取消
                          </button>
                        </div>
                        {carryableAllies.length === 0 ? (
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            场上暂无濒死、倒地或失能的己方队友。
                          </div>
                        ) : (
                          <>
                            <div className="form-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                              <label style={{ fontSize: 11.5 }}>救援目标</label>
                              <select
                                value={picked?.token.id ?? ''}
                                onChange={(e) => setCarryTargetId(e.target.value)}
                              >
                                {carryableAllies.map((a) => (
                                  <option key={a.token.id} value={a.token.id} disabled={!a.inRange}>
                                    {a.name} (HP {a.token.state.hp}/{a.token.state.maxHp}，SIZ {a.siz})
                                    {a.inRange
                                      ? ` [${a.distGrids}格，可救援]`
                                      : a.isCrossFloor
                                      ? ' [不在同一楼层]'
                                      : ` [超出范围 ${a.distGrids}格，需贴身1格]`}
                                  </option>
                                ))}
                              </select>
                              {plan && (
                                <span className={`mini-tag ${plan.difficulty === 'auto' ? 'ok-tag' : 'warn'}`}>
                                  {plan.summary}
                                </span>
                              )}
                            </div>
                            <div className="form-row" style={{ flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
                              <div className="pill-row">
                                <label className="checkbox-inline" style={{ fontSize: 11 }}>
                                  <input
                                    type="checkbox"
                                    checked={carryAssist}
                                    onChange={(e) => setCarryAssist(e.target.checked)}
                                  />
                                  邻接队友搭把手援助 (+1 奖励骰)
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  奖励骰
                                  <input
                                    type="number"
                                    min={0}
                                    max={3}
                                    style={{ width: 38, marginLeft: 3 }}
                                    value={carryBonus}
                                    onChange={(e) => setCarryBonus(parseInt(e.target.value, 10) || 0)}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  惩罚骰
                                  <input
                                    type="number"
                                    min={0}
                                    max={3}
                                    style={{ width: 38, marginLeft: 3 }}
                                    value={carryPenalty}
                                    onChange={(e) => setCarryPenalty(parseInt(e.target.value, 10) || 0)}
                                  />
                                </label>
                              </div>
                              <button
                                type="button"
                                className={`btn-xs ${canExecute ? 'accent' : 'is-disabled'}`}
                                disabled={!canExecute}
                                onClick={() => void handleConfirmCarryOrDrag(confirmState.action, mode)}
                              >
                                {!picked?.inRange
                                  ? '需先移动至 1 格内'
                                  : plan?.difficulty === 'auto'
                                  ? `免检定直接${mode === 'carry' ? '抱起' : '拖行'}`
                                  : `掷 STR(${rescuerStr}) ${mode === 'carry' ? '抱起' : '拖行'}`}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {pendingChargeAfterBrace && (
                  <div
                    className="inline-confirm"
                    style={{ marginBottom: 4, borderColor: '#800000' }}
                  >
                    <div
                      className="form-row"
                      style={{ justifyContent: 'space-between', width: '100%' }}
                    >
                      <span>
                        <strong>[迎击冲锋拦截]</strong> 若迎击命中则冲锋已强行刹车；若迎击未命中可继续冲锋攻击【
                        {pendingChargeAfterBrace.targetLabel}】
                      </span>
                      <div className="pill-row">
                        <button
                          type="button"
                          className="btn-xs accent"
                          onClick={() => {
                            const pc = pendingChargeAfterBrace;
                            setPendingChargeAfterBrace(null);
                            void openAttackReactionModal(pc.action, {
                              kind: 'charge_attack',
                              weaponName: pc.weaponName,
                              weaponId: pc.weaponId,
                              damageExpr: pc.damageExpr,
                              tempWeaponId: pc.tempWeaponId,
                              tempMode: pc.tempMode,
                              skipChargeMove: true,
                              overrideTargetId: pc.targetId,
                            });
                          }}
                        >
                          迎击落空·继续冲锋攻击
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => setPendingChargeAfterBrace(null)}
                        >
                          已刹车/关闭
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {pendingPostAoOAttack && (() => {
                  const actorSt = targetToken?.state;
                  const actorIncapacitatedAfterAoO = Boolean(
                    !actorSt ||
                      actorSt.hp <= 0 ||
                      actorSt.statuses.some((s) =>
                        ['dying', 'paralyzed', 'helpless', 'pinned', 'dazed', 'cowering', 'fascinated'].includes(s.id)
                      )
                  );
                  return (
                  <div
                    className="inline-confirm"
                    style={{ marginBottom: 4, borderColor: actorIncapacitatedAfterAoO ? '#800000' : '#000080' }}
                  >
                    <div
                      className="form-row"
                      style={{ justifyContent: 'space-between', width: '100%' }}
                    >
                      <span>
                        {actorIncapacitatedAfterAoO ? (
                          <>
                            <strong>[借机打断]</strong> 角色在借机中陷入濒死或失能，原动作【{pendingPostAoOAttack.label}】已中断
                          </>
                        ) : (
                          <>
                            <strong>[借机已触发]</strong> 结算借机后可继续原动作：【{pendingPostAoOAttack.label}】
                          </>
                        )}
                      </span>
                      <div className="pill-row">
                        {!actorIncapacitatedAfterAoO && (
                        <button
                          type="button"
                          className="btn-xs accent"
                          onClick={() => {
                            const p = pendingPostAoOAttack;
                            setPendingPostAoOAttack(null);
                            void (async () => {
                              await openExtensionModal('opposed_roll', p.params);
                              try {
                                const myId = await OBR.player.getId();
                                await emitCrossIframeEvent({
                                  type: 'OPEN_REACTION_MODAL',
                                  eventId: p.eventId,
                                  defenderTokenId: p.defenderTokenId,
                                  defenderCharId: p.defenderCharId,
                                  params: p.params,
                                  senderId: myId,
                                });
                              } catch {
                                // ignore
                              }
                            })();
                          }}
                        >
                          继续原攻击对抗
                        </button>
                        )}
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => setPendingPostAoOAttack(null)}
                        >
                          {actorIncapacitatedAfterAoO ? '关闭' : '取消'}
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })()}

                {pendingAoOTrigger && (
                  <div
                    className="inline-confirm"
                    style={{ marginBottom: 4, borderColor: '#800000' }}
                  >
                    <div
                      className="form-row"
                      style={{ justifyContent: 'space-between', width: '100%' }}
                    >
                      <span>
                        <strong>[!] 触发借机：</strong>
                        {pendingAoOTrigger.provokerName}（{pendingAoOTrigger.reason}）处于{' '}
                        {pendingAoOTrigger.attackerIds.length} 名敌方威胁内
                      </span>
                      <div className="pill-row">
                        <button
                          type="button"
                          className="btn-xs danger"
                          onClick={() => {
                            const trig = pendingAoOTrigger;
                            setPendingAoOTrigger(null);
                            void openExtensionModal('aoo_prompt', {
                              provokerId: trig.provokerId,
                              attackers: trig.attackerIds.join(','),
                              reason: trig.reason,
                            });
                          }}
                        >
                          借机拦截(自动掷骰)
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => setPendingAoOTrigger(null)}
                        >
                          忽略
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {confirmState ? (
                  <div className="inline-confirm">
                    {(confirmState.type === 'ranged_weapon_pick' ||
                      confirmState.type === 'melee_attack_pick' ||
                      confirmState.type === 'throw_pick') && (() => {
                      const allowDestrInSelect =
                        confirmState.type !== 'melee_attack_pick' ||
                        confirmState.action.id !== 'coup_de_grace';
                      const hasAnyReachableTarget =
                        attackableTargets.some(
                          (t) => actionTargetReachBundle.tokenReach[t.id]?.reachable
                        ) ||
                        (allowDestrInSelect &&
                          activeDestructibles.some(
                            (d) => actionTargetReachBundle.destrReach[d.id]?.reachable
                          ));
                      return (
                      <div className="stack-sm">
                        <div className="form-row" style={{ justifyContent: 'space-between' }}>
                          <div className="form-row">
                            <label>目标</label>
                            <select
                              value={attackTargetId}
                              onChange={(e) => setAttackTargetId(e.target.value)}
                              style={{ maxWidth: 185 }}
                            >
                              {!hasAnyReachableTarget && (
                                <option value="" disabled>
                                  （当前范围内无可选目标）
                                </option>
                              )}
                              <optgroup label="── 角色单位 ──">
                                {attackableTargets.map((t) => {
                                  const reach = actionTargetReachBundle.tokenReach[t.id];
                                  const dis = !reach?.reachable;
                                  return (
                                    <option key={t.id} value={t.id} disabled={dis}>
                                      {t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name}
                                      {reach?.tagText ?? ''}
                                    </option>
                                  );
                                })}
                              </optgroup>
                              {activeDestructibles.length > 0 && (
                                <optgroup label="── 可破坏门 / 掩体 ──">
                                  {activeDestructibles.map((d) => {
                                    const dReach = actionTargetReachBundle.destrReach[d.id];
                                    const effH = getDestructibleEffectiveHardness(d.envTag);
                                    const brk = isDestructibleBroken(d.destructible.hp, d.destructible.maxHp);
                                    const dis = !allowDestrInSelect || !dReach?.reachable;
                                    return (
                                      <option key={d.id} value={d.id} disabled={dis}>
                                        [物件] {sanitizeDestructibleLabel(d.destructible.label)} ({d.destructible.hp}/{d.destructible.maxHp} 硬度{effH}{brk ? ' 破损' : ''})
                                        {dReach?.tagText ?? ''}
                                      </option>
                                    );
                                  })}
                                </optgroup>
                              )}
                            </select>
                            <label className="feat-check">
                              <input
                                type="checkbox"
                                checked={rollDmgOnAttack}
                                onChange={(e) => setRollDmgOnAttack(e.target.checked)}
                              />
                              <span>命中并投掷伤害</span>
                            </label>
                          </div>
                          <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                            返回
                          </button>
                        </div>

                        {selectedDestructible && (
                          <div className="form-row" style={{ flexWrap: 'wrap' }}>
                            <label
                              className="feat-check"
                              title="消防斧劈木门、撬棍撬锁、霰弹抵近轰锁等克制工具：造成全额伤害且无视硬度"
                            >
                              <input
                                type="checkbox"
                                checked={toolBypassHardness}
                                onChange={(e) => setToolBypassHardness(e.target.checked)}
                              />
                              <span>工具克制/易伤(无视硬度·远程不减半)</span>
                            </label>
                            {confirmState.type === 'melee_attack_pick' &&
                              selectedDestructible.destructible.breakDiff !== 'impossible' && (
                                <>
                                  <select
                                    value={breakMod}
                                    onChange={(e) =>
                                      setBreakMod(e.target.value as 'none' | 'crowbar' | 'barred')
                                    }
                                    style={{ maxWidth: 112 }}
                                  >
                                    <option value="none">蛮力: 标准</option>
                                    <option value="crowbar">撬棍助力(+1 奖励骰)</option>
                                    <option value="barred">上闩/抵门(+1 惩罚骰)</option>
                                  </select>
                                  <button
                                    type="button"
                                    className="btn-xs danger"
                                    onClick={() =>
                                      void handleForceBreakDestructible(confirmState.action)
                                    }
                                  >
                                    蛮力破门 ({BREAK_DIFF_LABELS[selectedDestructible.destructible.breakDiff]}
                                    {isDestructibleBroken(
                                      selectedDestructible.destructible.hp,
                                      selectedDestructible.destructible.maxHp
                                    )
                                      ? ' +1 奖励骰'
                                      : ''}
                                    )
                                  </button>
                                </>
                              )}
                          </div>
                        )}

                        {confirmState.type === 'ranged_weapon_pick' &&
                          !selectedDestructible &&
                          activeDestructibles.length > 0 && (
                            <div className="form-row">
                              <label>掩体流弹</label>
                              <select
                                value={strayCoverId}
                                onChange={(e) => setStrayCoverId(e.target.value)}
                                style={{ maxWidth: 155 }}
                              >
                                <option value="">无掩体遮挡</option>
                                {activeDestructibles.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    {d.destructible.label} ({d.destructible.hp}/{d.destructible.maxHp})
                                  </option>
                                ))}
                              </select>
                              <span className="muted" style={{ fontSize: 10 }}>
                                {strayCoverId
                                  ? rollDmgOnAttack
                                    ? '若本次未命中，取消勾选「命中」开火即自动流弹磨掩体血'
                                    : '未命中模式：本次开火流弹将自动结算至该掩体'
                                  : '选择掩体后，未命中射击将自动磨掩体耐久'}
                              </span>
                            </div>
                          )}
                      </div>
                      );
                    })()}

                    {confirmState.type === 'melee_attack_pick' && (() => {
                      const hasValidMeleeTarget = Boolean(
                        attackTargetId &&
                          (actionTargetReachBundle.tokenReach[attackTargetId]?.reachable ||
                            (confirmState.action.id !== 'coup_de_grace' &&
                              actionTargetReachBundle.destrReach[attackTargetId]?.reachable))
                      );
                      return (
                      <div className="pill-row">
                        {carriedMeleeWeapons
                          .filter((w) => !isUnarmedWeaponProfile(w))
                          .map((w) => {
                          const isThrown = Boolean(targetToken.state.weaponStates[w.id]?.thrown || targetToken.state.weaponStates[w.id]?.dropped);
                          const isHeld = isItemHeldInHands(w.id, targetToken.state, profile);
                          const isLocked = !hasValidMeleeTarget || isThrown || !isHeld;
                          return (
                            <button
                              key={w.id}
                              type="button"
                              aria-disabled={isLocked}
                              className={`btn-xs ${isLocked ? 'is-disabled' : 'accent'}`}
                              data-tip-title={isThrown ? `${w.name} [已掷出]` : !isHeld ? `${w.name} [未拔出]` : w.name}
                              data-tip={
                                !hasValidMeleeTarget
                                  ? '当前动作触及范围内没有可选目标。'
                                  : isThrown
                                  ? '该武器已投掷脱手，请移动过去使用「拾取物品」捡回。'
                                  : !isHeld
                                  ? '该武器当前未持握在手中，请先使用「拔出武器」动作拔出。'
                                  : `近战伤害：${w.damage}`
                              }
                              onClick={() => {
                                if (isLocked) return;
                                const act = confirmState.action;
                                const meleeKind =
                                  act.id === 'charge'
                                    ? 'charge_attack'
                                    : act.id === 'coup_de_grace'
                                    ? 'coup_de_grace'
                                    : 'melee_attack';
                                void openAttackReactionModal(act, {
                                  kind: meleeKind,
                                  weaponName: w.name,
                                  weaponId: w.id,
                                  damageExpr: w.damage,
                                }).then((opened) => {
                                  if (!opened) {
                                    setConfirmState(null);
                                    void executeStandardOrMoveAction(
                                      act,
                                      act.triggersDyingRuptureWarning,
                                      {
                                        weapon: w,
                                        targetName: getSelectedTargetName(),
                                        damageExpr: w.damage,
                                        rollDamage: rollDmgOnAttack,
                                      }
                                    );
                                  }
                                });
                              }}
                            >
                              {w.name} ({w.damage}){isThrown ? ' [已掷出]' : !isHeld ? ' [未拔出]' : ''}
                            </button>
                          );
                        })}

                        {tempWeapons.map((tw) => {
                          const meta = TEMP_WEAPON_CATEGORIES[tw.category];
                          const isExtinguisher =
                            tw.category === 'spray' && /灭火|extinguish|消防/i.test(tw.name);
                          return (
                            <div key={tw.id} className="pill-row">
                              {isExtinguisher && (
                                <>
                                  <button
                                    type="button"
                                    className="btn-xs accent"
                                    data-tip-title={`灭火器：${tw.name}（扇形喷射）`}
                                    data-tip="按霰弹枪 15 尺锥形喷射：扑灭扇形内燃烧火海，并熄灭范围内角色【着火】状态。"
                                    onClick={() => {
                                      setConfirmState(null);
                                      setPendingConeShot({
                                        shooterId: targetToken.id,
                                        weaponName: `${tw.name}(喷射)`,
                                        damage: tw.damage || '0',
                                        consumeStandard: true,
                                        extinguishFire: true,
                                        triggerDyingRupture: confirmState.action.triggersDyingRuptureWarning,
                                      });
                                      void activateShotgunConeTool();
                                    }}
                                  >
                                    喷射(15尺锥)
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-xs danger"
                                    data-tip-title={`灭火器：${tw.name}（碎裂爆裂）`}
                                    data-tip="投掷砸碎罐体（半径 2.5 格圆心）：扑灭范围内燃烧火海、熄灭【着火】状态并报废罐体。"
                                    onClick={() => {
                                      const act = confirmState.action;
                                      setConfirmState(null);
                                      void (async () => {
                                        const nextTurn = consumeActionInTurn(
                                          targetToken.state.turn,
                                          act
                                        );
                                        let nextState: TokenCombatMetadata = {
                                          ...targetToken.state,
                                          tempWeapons: (targetToken.state.tempWeapons ?? []).filter(
                                            (x) => x.id !== tw.id
                                          ),
                                          turn: nextTurn,
                                        };
                                        let rupNotes: string[] = [];
                                        let rupDiff: 'regular' | 'hard' | 'extreme' | undefined;
                                        if (act.triggersDyingRuptureWarning) {
                                          const rup = applyDyingRuptureInTransaction(nextState, profile);
                                          nextState = rup.nextToken;
                                          rupNotes = rup.notes;
                                          rupDiff = rup.dyingDifficulty;
                                          if (rup.damoclesShouldActivate) {
                                            await activateDamoclesInRoster(roster, profile, true);
                                          }
                                        }
                                        await commitTokenUpdate(
                                          nextState,
                                          `${roundPrefix}${displayName} 掷碎【${tw.name}】爆裂灭火`,
                                          `罐体碎裂报废，进入 2.5 格圆形范围瞄准（扑灭火海与着火状态）${rupNotes.length ? '；' + rupNotes.join('；') : ''}`,
                                          'status'
                                        );
                                        if (rupDiff) {
                                          await sendBroadcast({
                                            type: 'PROMPT_DYING_CHECK',
                                            targetTokenId: targetToken.id,
                                            difficulty: rupDiff,
                                            reason: '0 HP 濒死强做标准动作导致伤口崩裂',
                                          });
                                        }
                                        await activateAoeCircleTool({
                                          radiusGrids: 2.5,
                                          sourceLabel: `${displayName} · ${tw.name} 碎裂爆裂`,
                                          damage: tw.damage || '1d4',
                                          extinguishFire: true,
                                        });
                                      })();
                                    }}
                                  >
                                    碎裂(2.5格圆)
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                aria-disabled={!hasValidMeleeTarget}
                                className={`btn-xs ${!hasValidMeleeTarget ? 'is-disabled' : tw.broken ? 'danger' : ''}`}
                                data-tip-title={`临时武器：${tw.name}（常规使用）`}
                                data-tip={!hasValidMeleeTarget ? '当前动作触及范围内没有可选目标。' : `常规挥击不耗耐久（剩余 ${tw.durability}/${tw.maxDurability}）。${tw.broken ? '\n' + meta.brokenNote : ''}`}
                                onClick={() => {
                                  if (!hasValidMeleeTarget) return;
                                  const act = confirmState.action;
                                  const meleeKind =
                                    act.id === 'charge'
                                      ? 'charge_attack'
                                      : act.id === 'coup_de_grace'
                                      ? 'coup_de_grace'
                                      : 'melee_attack';
                                  void openAttackReactionModal(act, {
                                    kind: meleeKind,
                                    weaponName: `${tw.name}(常规)`,
                                    damageExpr: tw.damage,
                                    tempWeaponId: tw.id,
                                    tempMode: 'normal',
                                  }).then((opened) => {
                                    if (!opened) {
                                      setConfirmState(null);
                                      void executeStandardOrMoveAction(
                                        act,
                                        act.triggersDyingRuptureWarning,
                                        {
                                          weapon: null,
                                          tempWeapon: tw,
                                          tempMode: 'normal',
                                          targetName: getSelectedTargetName(),
                                          damageExpr: tw.damage,
                                          rollDamage: rollDmgOnAttack,
                                        }
                                      );
                                    }
                                  });
                                }}
                              >
                                {tw.name}[{tw.durability}/{tw.maxDurability}] 常规{tw.broken ? '(破损)' : ''}
                              </button>
                              <button
                                type="button"
                                aria-disabled={!hasValidMeleeTarget}
                                className={`btn-xs ${!hasValidMeleeTarget ? 'is-disabled' : 'danger'}`}
                                data-tip-title={`临时武器：${tw.name}（全力使用）`}
                                data-tip={!hasValidMeleeTarget ? '当前动作触及范围内没有可选目标。' : `消耗 1 点耐久（剩余 ${tw.durability}/${tw.maxDurability}）并进入破损态；若归零则彻底损毁。`}
                                onClick={() => {
                                  if (!hasValidMeleeTarget) return;
                                  const act = confirmState.action;
                                  const meleeKind =
                                    act.id === 'charge'
                                      ? 'charge_attack'
                                      : act.id === 'coup_de_grace'
                                      ? 'coup_de_grace'
                                      : 'melee_attack';
                                  void openAttackReactionModal(act, {
                                    kind: meleeKind,
                                    weaponName: `${tw.name}(全力)`,
                                    damageExpr: tw.damage,
                                    tempWeaponId: tw.id,
                                    tempMode: 'full_power',
                                  }).then((opened) => {
                                    if (!opened) {
                                      setConfirmState(null);
                                      void executeStandardOrMoveAction(
                                        act,
                                        act.triggersDyingRuptureWarning,
                                        {
                                          weapon: null,
                                          tempWeapon: tw,
                                          tempMode: 'full_power',
                                          targetName: getSelectedTargetName(),
                                          damageExpr: tw.damage,
                                          rollDamage: rollDmgOnAttack,
                                        }
                                      );
                                    }
                                  });
                                }}
                              >
                                全力(-1 耐久)
                              </button>
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          aria-disabled={!hasValidMeleeTarget}
                          className={`btn-xs ${!hasValidMeleeTarget ? 'is-disabled' : ''}`}
                          onClick={() => {
                            if (!hasValidMeleeTarget) return;
                            const act = confirmState.action;
                            const meleeKind =
                              act.id === 'charge'
                                ? 'charge_attack'
                                : act.id === 'coup_de_grace'
                                ? 'coup_de_grace'
                                : 'melee_attack';
                            void openAttackReactionModal(act, {
                              kind: meleeKind,
                              weaponName: '徒手格斗',
                              damageExpr: '1d3+db',
                            }).then((opened) => {
                              if (!opened) {
                                setConfirmState(null);
                                void executeStandardOrMoveAction(
                                  act,
                                  act.triggersDyingRuptureWarning,
                                  {
                                    weapon: null,
                                    targetName: getSelectedTargetName(),
                                    damageExpr: '1d3+db',
                                    rollDamage: rollDmgOnAttack && act.id !== 'combat_maneuver',
                                  }
                                );
                              }
                            });
                          }}
                        >
                          {confirmState.action.id === 'combat_maneuver'
                            ? '执行战技对抗'
                            : '徒手格斗 (1d3+db)'}
                        </button>
                      </div>
                      );
                    })()}

                    {confirmState.type === 'aoo_pick' && (() => {
                      const hasValidAoOTarget = Boolean(
                        attackTargetId && actionTargetReachBundle.tokenReach[attackTargetId]?.reachable
                      );
                      return (
                      <div className="stack-sm">
                        <div className="form-row" style={{ justifyContent: 'space-between' }}>
                          <div className="form-row">
                            <label>拦截目标</label>
                            <select
                              value={attackTargetId}
                              onChange={(e) => setAttackTargetId(e.target.value)}
                              style={{ maxWidth: 165 }}
                            >
                              {!hasValidAoOTarget && (
                                <option value="" disabled>
                                  （触及范围内无可选目标）
                                </option>
                              )}
                              {attackableTargets.map((t) => {
                                const reach = actionTargetReachBundle.tokenReach[t.id];
                                return (
                                  <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                                    {t.state.customName ??
                                      roster.characters[t.state.charId]?.name ??
                                      t.name}
                                    {reach?.tagText ?? ''}
                                  </option>
                                );
                              })}
                            </select>
                            <label className="feat-check">
                              <input
                                type="checkbox"
                                checked={maneuverSucceeded}
                                onChange={(e) => setManeuverSucceeded(e.target.checked)}
                              />
                              <span>命中/对抗成功(自动结算状态)</span>
                            </label>
                          </div>
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => setConfirmState(null)}
                          >
                            返回
                          </button>
                        </div>

                        <div className="pill-row">
                          <button
                            type="button"
                            disabled={!hasValidAoOTarget || busy}
                            className={`btn-xs ${hasValidAoOTarget ? 'accent' : 'is-disabled'}`}
                            data-tip-title="借机攻击：常规"
                            data-tip-badge="反应动作"
                            data-tip-slot="reaction"
                            data-tip="消耗 1 次反应动作发动常规近战借机攻击。"
                            onClick={() =>
                              void handleExecuteAoO('normal', confirmState.action)
                            }
                          >
                            常规借机攻击
                          </button>
                          <button
                            type="button"
                            disabled={!hasValidAoOTarget || busy}
                            className={`btn-xs ${hasValidAoOTarget ? 'accent' : 'is-disabled'}`}
                            data-tip-title="借机攻击：绊摔留人"
                            data-tip-badge="反应动作"
                            data-tip-slot="reaction"
                            data-tip="消耗 1 次反应动作发动绊摔，成功自动施加【俯卧】强制留人。"
                            onClick={() =>
                              void handleExecuteAoO('trip', confirmState.action)
                            }
                          >
                            绊摔留人
                          </button>
                          <button
                            type="button"
                            disabled={!hasValidAoOTarget || busy}
                            className={`btn-xs ${hasValidAoOTarget ? 'danger' : 'is-disabled'}`}
                            data-tip-title="借机攻击：擒抱留人"
                            data-tip-badge="反应动作"
                            data-tip-slot="reaction"
                            data-tip="消耗 1 次反应动作发动擒抱，成功自动施加【擒抱】锁死目标移动。"
                            onClick={() =>
                              void handleExecuteAoO('grapple', confirmState.action)
                            }
                          >
                            擒抱留人
                          </button>
                        </div>
                      </div>
                      );
                    })()}

                    {confirmState.type === 'support_pick' && (() => {
                      const kind = confirmState.kind;
                      const act = confirmState.action;
                      const list =
                        kind === 'first_aid'
                          ? supportableTargets
                          : supportableTargets.filter((t) => t.id !== targetToken.id);
                      const effectiveList = rankSupportTargets(
                        list.length > 0 ? list : supportableTargets,
                        targetToken,
                        kind,
                        gridDpi
                      );
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <div className="form-row">
                              <label>
                                {kind === 'first_aid'
                                  ? '急救目标'
                                  : kind === 'psychoanalysis'
                                  ? '安抚目标'
                                  : '援助目标'}
                              </label>
                              <select
                                value={supportTargetId}
                                onChange={(e) => setSupportTargetId(e.target.value)}
                                style={{ maxWidth: 215 }}
                              >
                                {!effectiveList.some((t) => actionTargetReachBundle.supportReach[t.id]?.reachable) && (
                                  <option value="" disabled>
                                    （触及范围内无可选目标）
                                  </option>
                                )}
                                {effectiveList.map((t) => {
                                  const reach = actionTargetReachBundle.supportReach[t.id];
                                  const n =
                                    t.state.customName ??
                                    roster.characters[t.state.charId]?.name ??
                                    t.name;
                                  const isSelf = t.id === targetToken.id;
                                  const isEn = t.state.faction === 'enemy';
                                  const maxRevives = profile?.feats.includes('enhanced_first_aid') ? 2 : 1;
                                  const revCnt = t.state.firstAidReviveCount ?? 0;
                                  const reviveSuffix =
                                    kind === 'first_aid' && revCnt > 0
                                      ? `，拉起${revCnt}/${maxRevives}${revCnt >= maxRevives ? '上限' : ''}`
                                      : '';
                                  const statTxt =
                                    kind === 'psychoanalysis'
                                      ? `压力${t.state.stress}/${t.state.stressMax}`
                                      : !isGm && isEn && !isEnemyHpRevealed(t.state.charId, bestiary)
                                      ? `伤势:${getWoundFogTier(t.state.hp, t.state.maxHp).label}`
                                      : `HP${t.state.hp}/${t.state.maxHp}${reviveSuffix}`;
                                  return (
                                    <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                                      {n}
                                      {isSelf ? '(自身)' : reach?.tagText ?? ''} [{statTxt}]
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => setConfirmState(null)}
                            >
                              返回
                            </button>
                          </div>
                          <div className="pill-row">
                            {kind === 'first_aid' && (
                              <>
                                <select
                                  value={firstAidModDice}
                                  onChange={(e) =>
                                    setFirstAidModDice(Number(e.target.value) as -1 | 0 | 1)
                                  }
                                  style={{ width: 82 }}
                                >
                                  <option value={0}>无奖惩</option>
                                  <option value={1}>+1 奖励骰</option>
                                  <option value={-1}>+1 惩罚骰</option>
                                </select>
                                <button
                                  type="button"
                                  className="btn-xs accent"
                                  disabled={busy || !supportTargetId}
                                  onClick={() => void handleExecuteSupport('first_aid', act, 'success')}
                                >
                                  投掷急救检定 (技能 {profile?.skills.first_aid ?? 30})
                                </button>
                                <span className="muted" style={{ fontSize: 10 }}>
                                  {profile?.feats.includes('enhanced_first_aid')
                                    ? '强化急救：成功止血 +1d3 HP（免借机），大失败 -1 HP'
                                    : '成功止血 +1 HP，大成功 +1d3 HP，大失败 -1 HP'}
                                </span>
                              </>
                            )}
                            {kind === 'psychoanalysis' && (
                              <>
                                <select
                                  value={psychoModDice}
                                  onChange={(e) =>
                                    setPsychoModDice(Number(e.target.value) as -1 | 0 | 1)
                                  }
                                  style={{ width: 82 }}
                                >
                                  <option value={0}>无奖惩</option>
                                  <option value={1}>+1 奖励骰</option>
                                  <option value={-1}>+1 惩罚骰</option>
                                </select>
                                <button
                                  type="button"
                                  className="btn-xs accent"
                                  disabled={busy || !supportTargetId}
                                  onClick={() =>
                                    void handleExecuteSupport('psychoanalysis', act, 'success')
                                  }
                                >
                                  投掷精神分析安抚 (技能 {profile?.skills.psychoanalysis ?? 1})
                                </button>
                                <span className="muted" style={{ fontSize: 10 }}>
                                  常规/困难 -2d10 压力，极难/大成功 -3d10 压力，大失败 +1d6 压力
                                </span>
                              </>
                            )}
                            {kind === 'aid_another' && (
                              <>
                                <button
                                  type="button"
                                  className="btn-xs accent"
                                  disabled={busy || !supportTargetId}
                                  onClick={() =>
                                    void handleExecuteSupport('aid_another', act, 'aid_atk')
                                  }
                                >
                                  援助攻击（+1 奖励骰）
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs accent"
                                  disabled={busy || !supportTargetId}
                                  onClick={() =>
                                    void handleExecuteSupport('aid_another', act, 'aid_def')
                                  }
                                >
                                  援助防御（+1 奖励骰）
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {confirmState.type === 'draw_weapon_pick' && (() => {
                      const curHands = getEffectiveHands(targetToken.state, profile);
                      const allRegular = allRegularWeapons.filter(
                        (w) => !Boolean(targetToken.state.weaponStates[w.id]?.thrown || targetToken.state.weaponStates[w.id]?.dropped)
                      );
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <span>
                              <strong>拔出 / 切换武器</strong>（当前：{formatHandsSummary(targetToken.state, profile)}）
                            </span>
                            <div className="pill-row">
                              <button
                                type="button"
                                className="btn-xs"
                                onClick={() =>
                                  void handleEquipHandAction(confirmState.action, null, '左手', false, 'left', 'unequip')
                                }
                              >
                                清左手
                              </button>
                              <button
                                type="button"
                                className="btn-xs"
                                onClick={() =>
                                  void handleEquipHandAction(confirmState.action, null, '右手', false, 'right', 'unequip')
                                }
                              >
                                清右手
                              </button>
                              <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                                返回
                              </button>
                            </div>
                          </div>
                          <div className="pill-row">
                            {allRegular.map((w) => {
                              const twoH = isTwoHandedWeapon(w);
                              const inL = curHands.left === w.id;
                              const inR = curHands.right === w.id;
                              return (
                                <div key={w.id} className="pill-row" style={{ border: '1px solid #999', padding: '1px 4px' }}>
                                  <span style={{ fontSize: 11 }}>
                                    {w.name}
                                    {twoH ? '[双手]' : ''}
                                  </span>
                                  {twoH ? (
                                    <button
                                      type="button"
                                      className={`btn-xs ${inL && inR ? '' : 'accent'}`}
                                      onClick={() =>
                                        void handleEquipHandAction(
                                          confirmState.action,
                                          w.id,
                                          w.name,
                                          true,
                                          'both',
                                          inL && inR ? 'unequip' : 'equip'
                                        )
                                      }
                                    >
                                      {inL && inR ? '收起' : '双手拔出'}
                                    </button>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className={`btn-xs ${inR ? '' : 'accent'}`}
                                        onClick={() =>
                                          void handleEquipHandAction(
                                            confirmState.action,
                                            w.id,
                                            w.name,
                                            false,
                                            'right',
                                            inR ? 'unequip' : 'equip'
                                          )
                                        }
                                      >
                                        {inR ? '收右手' : '右手拔'}
                                      </button>
                                      <button
                                        type="button"
                                        className={`btn-xs ${inL ? '' : 'accent'}`}
                                        onClick={() =>
                                          void handleEquipHandAction(
                                            confirmState.action,
                                            w.id,
                                            w.name,
                                            false,
                                            'left',
                                            inL ? 'unequip' : 'equip'
                                          )
                                        }
                                      >
                                        {inL ? '收左手' : '左手拔'}
                                      </button>
                                    </>
                                  )}
                                  {(inL || inR) && (
                                    <button
                                      type="button"
                                      className="btn-xs danger"
                                      title="自由动作：不耗行动槽，直接松手扔在脚下并生成地图掉落物"
                                      onClick={() => void handleFreeDropWeapon(w.id)}
                                    >
                                      扔地上(自由)
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                            {tempWeapons.map((tw) => {
                              const twoH = isTwoHandedTempWeapon(tw);
                              const inL = curHands.left === tw.id;
                              const inR = curHands.right === tw.id;
                              return (
                                <div key={tw.id} className="pill-row" style={{ border: '1px dashed #666', padding: '1px 4px' }}>
                                  <span style={{ fontSize: 11 }}>
                                    [临]{tw.name}
                                    {twoH ? '[双手]' : ''}
                                  </span>
                                  {twoH ? (
                                    <button
                                      type="button"
                                      className={`btn-xs ${inL && inR ? '' : 'accent'}`}
                                      onClick={() =>
                                        void handleEquipHandAction(
                                          confirmState.action,
                                          tw.id,
                                          tw.name,
                                          true,
                                          'both',
                                          inL && inR ? 'unequip' : 'equip'
                                        )
                                      }
                                    >
                                      {inL && inR ? '收起' : '双手握持'}
                                    </button>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className={`btn-xs ${inR ? '' : 'accent'}`}
                                        onClick={() =>
                                          void handleEquipHandAction(
                                            confirmState.action,
                                            tw.id,
                                            tw.name,
                                            false,
                                            'right',
                                            inR ? 'unequip' : 'equip'
                                          )
                                        }
                                      >
                                        {inR ? '收右手' : '右手拿'}
                                      </button>
                                      <button
                                        type="button"
                                        className={`btn-xs ${inL ? '' : 'accent'}`}
                                        onClick={() =>
                                          void handleEquipHandAction(
                                            confirmState.action,
                                            tw.id,
                                            tw.name,
                                            false,
                                            'left',
                                            inL ? 'unequip' : 'equip'
                                          )
                                        }
                                      >
                                        {inL ? '收左手' : '左手拿'}
                                      </button>
                                    </>
                                  )}
                                  {(inL || inR) && (
                                    <button
                                      type="button"
                                      className="btn-xs danger"
                                      title="自由动作：不耗行动槽，直接松手扔在脚下并生成地图掉落物"
                                      onClick={() => void handleFreeDropWeapon(tw.id)}
                                    >
                                      扔地上(自由)
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {confirmState.type === 'ready_pick' && (
                      <div className="stack-sm">
                        <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
                          <div className="form-row" style={{ flexWrap: 'wrap', gap: 4 }}>
                            <label>准备模板</label>
                            <select
                              value={readyTemplate}
                              onChange={(e) => {
                                const k = e.target.value as typeof readyTemplate;
                                setReadyTemplate(k);
                                setReadyWatchTriggerKind(
                                  k === 'watch_cell'
                                    ? 'enter_cell'
                                    : k === 'door_peek'
                                    ? 'enter_los'
                                    : k === 'block_move'
                                    ? 'move'
                                    : k === 'interrupt_action'
                                    ? 'action'
                                    : 'any'
                                );
                              }}
                              style={{ maxWidth: 165 }}
                            >
                              {READY_TEMPLATES.map((t) => (
                                <option key={t.kind} value={t.kind}>
                                  {t.label}
                                </option>
                              ))}
                            </select>
                            {readyTemplate !== 'brace_charge' && (
                              <>
                                <select
                                  value={readyWatchTargetId}
                                  onChange={(e) => setReadyWatchTargetId(e.target.value)}
                                  style={{ maxWidth: 126 }}
                                  data-tip-title="监测目标"
                                  data-tip="选择要盯防的对象；满足右侧触发条件时将自动弹出插队拦截窗。"
                                >
                                  <option value="">目标：任意敌方</option>
                                  <option value="__any_ally__">目标：任意友军</option>
                                  {Object.values(sceneTokens)
                                    .filter((tk) => tk.id !== targetToken?.id && tk.state.hp > 0)
                                    .map((tk) => {
                                      const nm = tk.state.customName ?? roster.characters[tk.state.charId]?.name ?? tk.name;
                                      return (
                                        <option key={tk.id} value={tk.id}>
                                          目标：{nm}
                                        </option>
                                      );
                                    })}
                                </select>
                                <select
                                  value={readyWatchTriggerKind}
                                  onChange={(e) =>
                                    setReadyWatchTriggerKind(
                                      e.target.value as 'enter_los' | 'enter_cell' | 'move' | 'action' | 'stand_up' | 'ally_hurt' | 'any'
                                    )
                                  }
                                  style={{ maxWidth: 132 }}
                                  data-tip-title="自动触发条件"
                                  data-tip="选「经过指定格子」可在地图点选架枪警戒格，敌人移动踏入或穿过该格时自动急停并弹出射击/拦截窗。"
                                >
                                  <option value="enter_cell">条件：经过指定格子</option>
                                  <option value="enter_los">条件：进入视野</option>
                                  <option value="move">条件：发生移动</option>
                                  <option value="action">条件：执行动作</option>
                                  <option value="stand_up">条件：俯卧站起</option>
                                  <option value="ally_hurt">条件：掉血/濒死</option>
                                  <option value="any">条件：任意行动</option>
                                </select>
                                {readyWatchTriggerKind === 'enter_cell' && (
                                  <select
                                    value={readyWatchRadius}
                                    onChange={(e) => setReadyWatchRadius(Number(e.target.value) === 1 ? 1 : 0)}
                                    style={{ maxWidth: 102 }}
                                    data-tip-title="警戒范围大小"
                                    data-tip="单格适合卡门口或窄道，3×3 区域适合封锁走廊路口（进入地图选格后也可按 R 键切换）。"
                                  >
                                    <option value={0}>范围：单格</option>
                                    <option value={1}>范围：3×3</option>
                                  </select>
                                )}
                              </>
                            )}
                            {(readyTemplate === 'brace_charge' || readyWatchTriggerKind === 'enter_cell') &&
                              (profile?.weapons.length ?? 0) > 0 && (
                                <select
                                  value={readyWeaponId}
                                  onChange={(e) => setReadyWeaponId(e.target.value)}
                                  style={{ maxWidth: 126 }}
                                >
                                  {(profile?.weapons ?? []).map((w) => (
                                    <option key={w.id} value={w.id}>
                                      {w.name} ({w.damage})
                                    </option>
                                  ))}
                                </select>
                              )}
                          </div>
                          <div className="form-row" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="btn-xs accent"
                              onClick={() => void handleConfirmReadyAction(confirmState.action)}
                            >
                              {readyTemplate !== 'brace_charge' && readyWatchTriggerKind === 'enter_cell'
                                ? '地图选格并准备'
                                : '确认进入准备态'}
                            </button>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {confirmState.type === 'animal_cmd_pick' && (() => {
                      const ownerHasWhistle = hasDogWhistleItem(profile);
                      const pid = animalCmdTargetId;
                      const selectedPet = pid ? sceneTokens[pid] : undefined;
                      const petReachInfo = pid ? actionTargetReachBundle.petReach[pid] : undefined;
                      const canReachPet = Boolean(pid && petReachInfo?.reachable && !busy);
                      const regroupGate = requiresSpecialRegroupForBasicCommand({
                        ownerState: targetToken.state,
                        petState: selectedPet?.state,
                      });
                      const specialActionCandidate = computed.actions.find(
                        (a) => a.id === 'animal_special_cmd' && a.enabled
                      );
                      const diceMods = computeSpecialAnimalOrderDiceModifiers({
                        ownerProfile: profile,
                        ownerState: targetToken.state,
                        useWhistle: animalUseWhistle,
                        extraBonus: animalExtraBonus,
                        extraPenalty: animalExtraPenalty,
                      });

                      // 计算各子模式的目标候选与合法性
                      const visibleEnemies = attackableTargets.filter(
                        (t) => t.state.hp > 0 && !t.state.hiddenFromPlayers
                      );
                      const normalAttackValid = (enemyTok: (typeof visibleEnemies)[number]) => {
                        const ep = roster.characters[enemyTok.state.charId];
                        if (
                          !selectedPet?.state.animalCourageUnlocked &&
                          isSupernaturalEntity(ep, enemyTok.state)
                        ) {
                          return {
                            ok: false,
                            tag: ' [超自然实体：首次扑咬需特殊指令]',
                          };
                        }
                        return { ok: true, tag: '' };
                      };
                      const guardCandidates = [
                        targetToken,
                        ...supportableTargets.filter((t) => t.id !== targetToken.id && (t.state.hp > 0 || !t.state.extraBadges?.includes('dead'))),
                      ];
                      const dropList = Object.values(sceneDroppedWeapons);

                      // 解析当前子指令是否具备有效目标（追击与战技默认支持空字符串 = 自由手动追击，不随单怪死亡解除）
                      let effectiveFocusId = animalOrderFocusId;
                      let focusReady = true;
                      if (confirmState.mode === 'basic') {
                        if (animalBasicSub === 'attack') {
                          if (effectiveFocusId) {
                            const curMatch = visibleEnemies.find(
                              (e) => e.id === effectiveFocusId && normalAttackValid(e).ok
                            );
                            effectiveFocusId = curMatch?.id ?? '';
                          }
                          focusReady = true;
                        } else if (animalBasicSub === 'guard') {
                          const curMatch = guardCandidates.find((g) => g.id === effectiveFocusId);
                          effectiveFocusId = (curMatch ?? targetToken).id;
                          focusReady = true;
                        }
                      } else {
                        if (
                          animalSpecialSub === 'special_mythos' ||
                          animalSpecialSub === 'special_maneuver'
                        ) {
                          if (effectiveFocusId) {
                            const curMatch = visibleEnemies.find((e) => e.id === effectiveFocusId);
                            effectiveFocusId = curMatch?.id ?? '';
                          }
                          focusReady = true;
                        } else if (animalSpecialSub === 'special_smash_prop') {
                          const curMatch = activeDestructibles.find((d) => d.id === effectiveFocusId);
                          const chosen = curMatch ?? activeDestructibles[0];
                          effectiveFocusId = chosen?.id ?? '';
                          focusReady = Boolean(chosen);
                        } else if (animalSpecialSub === 'special_fetch') {
                          if (effectiveFocusId && !sceneDroppedWeapons[effectiveFocusId]) {
                            effectiveFocusId = dropList[0]?.id ?? '';
                          }
                          focusReady = true;
                        }
                      }

                      const canSubmitBasic =
                        canReachPet && !regroupGate.blocked && focusReady;
                      const canSubmitSpecial = canReachPet && focusReady;

                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                            <div className="form-row" style={{ flexWrap: 'wrap' }}>
                              <label>宠物</label>
                              {ownedAnimalTokens.length === 0 ? (
                                <span className="muted">场景中暂无归属您的动物伙伴（请在「档案」绑定归属主人）</span>
                              ) : (
                                <select
                                  value={animalCmdTargetId}
                                  onChange={(e) => setAnimalCmdTargetId(e.target.value)}
                                  style={{ maxWidth: 215 }}
                                >
                                  {!ownedAnimalTokens.some((pet) => actionTargetReachBundle.petReach[pet.id]?.reachable) && (
                                    <option value="" disabled>
                                      （传令范围内无可选宠物{!animalUseWhistle ? '，可勾选吹哨隔障传令' : ''}）
                                    </option>
                                  )}
                                  {ownedAnimalTokens.map((pet) => {
                                    const reach = actionTargetReachBundle.petReach[pet.id];
                                    const pName = pet.state.customName ?? roster.characters[pet.state.charId]?.name ?? pet.name;
                                    const curSummary = formatAnimalOrderSummary(
                                      pet.state.animalOrder,
                                      pet.state.animalCarriedDrop?.label,
                                      pet.state.animalOrderShaken
                                    );
                                    return (
                                      <option key={pet.id} value={pet.id} disabled={!reach?.reachable}>
                                        {pName} (HP {pet.state.hp}/{pet.state.maxHp}) [{curSummary}]{reach?.tagText ?? ''}
                                      </option>
                                    );
                                  })}
                                </select>
                              )}
                              {ownedAnimalTokens.length > 0 && (
                                <label
                                  className="feat-check"
                                  title={
                                    ownerHasWhistle
                                      ? `随身持有【狗哨】：传令范围扩至 ${DOG_WHISTLE_GEAR_RANGE_GRIDS} 格且穿透墙体与跨楼层阻隔，特殊指令驯兽检定额外 +1 奖励骰；代价是制造高频声源仇恨${targetToken.state.ambushReady ? '并解除潜行' : ''}`
                                      : `未携带专用【狗哨】道具，改为高声呼哨：传令范围 ${LOUD_WHISTLE_ORDER_RANGE_GRIDS} 格且可穿透隔墙与跨楼层阻隔，制造声源仇恨（在物品栏添加【狗哨】可扩至 ${DOG_WHISTLE_GEAR_RANGE_GRIDS} 格且特殊指令额外 +1 奖励骰）`
                                  }
                                >
                                  <input
                                    type="checkbox"
                                    checked={animalUseWhistle}
                                    onChange={(e) => setAnimalUseWhistle(e.target.checked)}
                                  />
                                  <span>
                                    {ownerHasWhistle
                                      ? `吹响狗哨 (${DOG_WHISTLE_GEAR_RANGE_GRIDS}格隔障，特殊指令+1奖励骰)`
                                      : `高声呼哨 (${LOUD_WHISTLE_ORDER_RANGE_GRIDS}格隔障传令)`}
                                  </span>
                                </label>
                              )}
                            </div>
                            <div className="form-row">
                              {selectedPet?.state.animalOrder?.active && (
                                <button
                                  type="button"
                                  disabled={!canReachPet}
                                  className={`btn-xs ${!canReachPet ? 'is-disabled' : ''}`}
                                  title="解除当前持续指令，让动物伙伴转入原地待命"
                                  onClick={() =>
                                    void handleIssueAnimalOrder({
                                      action: confirmState.action,
                                      petId: pid,
                                      mode: 'cancel',
                                    })
                                  }
                                >
                                  停止指令
                                </button>
                              )}
                              <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                                返回
                              </button>
                            </div>
                          </div>

                          {ownedAnimalTokens.length > 0 && confirmState.mode === 'basic' && regroupGate.blocked && (
                            <div className="form-row" style={{ justifyContent: 'space-between' }}>
                              <span style={{ color: '#991b1b', fontSize: 11, fontWeight: 700 }}>
                                {regroupGate.reason}
                              </span>
                              {specialActionCandidate && (
                                <button
                                  type="button"
                                  className="btn-xs danger"
                                  onClick={() => {
                                    setAnimalSpecialSub('special_regroup');
                                    setAnimalOrderFocusId(targetToken.id);
                                    setConfirmState({
                                      type: 'animal_cmd_pick',
                                      action: specialActionCandidate,
                                      mode: 'special',
                                    });
                                  }}
                                >
                                  切换至【特殊指令】
                                </button>
                              )}
                            </div>
                          )}

                          {ownedAnimalTokens.length > 0 && confirmState.mode === 'basic' && (
                            <>
                              <div className="pill-row">
                                <button
                                  type="button"
                                  className={`btn-xs ${animalBasicSub === 'attack' ? 'accent' : ''}`}
                                  onClick={() => {
                                    setAnimalBasicSub('attack');
                                    setAnimalOrderFocusId('');
                                  }}
                                >
                                  1. 追击扑咬
                                </button>
                                <button
                                  type="button"
                                  className={`btn-xs ${animalBasicSub === 'guard' ? 'accent' : ''}`}
                                  onClick={() => {
                                    setAnimalBasicSub('guard');
                                    setAnimalOrderFocusId(targetToken.id);
                                  }}
                                >
                                  2. 警戒护卫
                                </button>
                                <button
                                  type="button"
                                  className={`btn-xs ${animalBasicSub === 'recall' ? 'accent' : ''}`}
                                  onClick={() => {
                                    setAnimalBasicSub('recall');
                                    setAnimalOrderFocusId(targetToken.id);
                                  }}
                                >
                                  3. 撤退召回
                                </button>
                                {confirmState.action.canUseHalfMoveBonus && targetToken.state.turn.moveUsed && (
                                  <span className="mini-tag ok-tag">动物之友：半速留余免费</span>
                                )}
                              </div>

                              <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                                <div className="form-row">
                                  {animalBasicSub === 'attack' && (
                                    <>
                                      <label>扑咬目标</label>
                                      <select
                                        value={effectiveFocusId}
                                        onChange={(e) => setAnimalOrderFocusId(e.target.value)}
                                        style={{ maxWidth: 235 }}
                                      >
                                        <option value="">
                                          自由追击（不绑定单怪，目标倒下不断指令）
                                        </option>
                                        {visibleEnemies.map((e) => {
                                          const ep = roster.characters[e.state.charId];
                                          const eName = e.state.customName ?? ep?.name ?? e.name;
                                          const check = normalAttackValid(e);
                                          const dist = selectedPet
                                            ? Math.max(
                                                0,
                                                Math.round(
                                                  Math.hypot(
                                                    e.position.x - selectedPet.position.x,
                                                    e.position.y - selectedPet.position.y
                                                  ) / (gridDpi || 150)
                                                )
                                              )
                                            : 0;
                                          return (
                                            <option key={e.id} value={e.id} disabled={!check.ok}>
                                              {eName} (距宠物约 {dist} 格){check.tag}
                                            </option>
                                          );
                                        })}
                                      </select>
                                    </>
                                  )}
                                  {animalBasicSub === 'guard' && (
                                    <>
                                      <label>护卫对象</label>
                                      <select
                                        value={effectiveFocusId}
                                        onChange={(e) => setAnimalOrderFocusId(e.target.value)}
                                        style={{ maxWidth: 210 }}
                                      >
                                        {guardCandidates.map((g) => {
                                          const gp = roster.characters[g.state.charId];
                                          const gName = g.state.customName ?? gp?.name ?? g.name;
                                          const isSelf = g.id === targetToken.id;
                                          return (
                                            <option key={g.id} value={g.id}>
                                              {isSelf ? `[主人] ${gName}` : `[同伴] ${gName}`} (HP {g.state.hp}/{g.state.maxHp})
                                            </option>
                                          );
                                        })}
                                      </select>
                                      <span className="muted" style={{ fontSize: 10 }}>
                                        贴近 1 格待命借机，亦可对其执行【援助】协防
                                      </span>
                                    </>
                                  )}
                                  {animalBasicSub === 'recall' && (
                                    <span className="muted" style={{ fontSize: 11 }}>
                                      脱离交战返回【{displayName}】身边（期间锁定宠物主动进攻动作，可开启全防御安全撤退）
                                    </span>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  disabled={!canSubmitBasic}
                                  className={`btn-xs ${canSubmitBasic ? 'accent' : 'is-disabled'}`}
                                  onClick={() =>
                                    void handleIssueAnimalOrder({
                                      action: confirmState.action,
                                      petId: pid,
                                      mode: 'basic',
                                      basicKind: animalBasicSub,
                                      focusId: effectiveFocusId,
                                      useWhistle: animalUseWhistle,
                                    })
                                  }
                                >
                                  下达普通指令（免检定）
                                </button>
                              </div>
                            </>
                          )}

                          {ownedAnimalTokens.length > 0 && confirmState.mode === 'special' && (
                            <>
                              <div className="pill-row">
                                <button
                                  type="button"
                                  className={`btn-xs ${animalSpecialSub === 'special_mythos' ? 'danger' : ''}`}
                                  onClick={() => {
                                    setAnimalSpecialSub('special_mythos');
                                    setAnimalOrderFocusId('');
                                  }}
                                >
                                  1. 扑咬超自然目标
                                </button>
                                <button
                                  type="button"
                                  className={`btn-xs ${animalSpecialSub === 'special_maneuver' ? 'danger' : ''}`}
                                  onClick={() => {
                                    setAnimalSpecialSub('special_maneuver');
                                    setAnimalOrderFocusId('');
                                  }}
                                >
                                  2. 复杂战技牵制
                                </button>
                                <button
                                  type="button"
                                  className={`btn-xs ${animalSpecialSub === 'special_fetch' ? 'accent' : ''}`}
                                  onClick={() => {
                                    setAnimalSpecialSub('special_fetch');
                                    setAnimalOrderFocusId(dropList[0]?.id ?? '');
                                  }}
                                >
                                  3. 叼取掉落物
                                </button>
                                <button
                                  type="button"
                                  className={`btn-xs ${animalSpecialSub === 'special_smash_prop' ? 'accent' : ''}`}
                                  onClick={() => {
                                    setAnimalSpecialSub('special_smash_prop');
                                    setAnimalOrderFocusId(activeDestructibles[0]?.id ?? '');
                                  }}
                                >
                                  4. 撞击场地物件
                                </button>
                                <button
                                  type="button"
                                  className={`btn-xs ${animalSpecialSub === 'special_regroup' ? 'accent' : ''}`}
                                  onClick={() => {
                                    setAnimalSpecialSub('special_regroup');
                                    setAnimalOrderFocusId(targetToken.id);
                                  }}
                                >
                                  5. 重伤安抚收束
                                </button>
                              </div>

                              <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                                <div className="form-row" style={{ flexWrap: 'wrap' }}>
                                  {(animalSpecialSub === 'special_mythos' ||
                                    animalSpecialSub === 'special_maneuver') && (
                                    <>
                                      <label>目标</label>
                                      <select
                                        value={effectiveFocusId}
                                        onChange={(e) => setAnimalOrderFocusId(e.target.value)}
                                        style={{ maxWidth: 215 }}
                                      >
                                        <option value="">
                                          {animalSpecialSub === 'special_mythos'
                                            ? '自由追击（克服全场超自然畏惧）'
                                            : '自由目标（持续允许施展战技）'}
                                        </option>
                                        {visibleEnemies.map((e) => {
                                          const ep = roster.characters[e.state.charId];
                                          const eName = e.state.customName ?? ep?.name ?? e.name;
                                          const isMythos = isSupernaturalEntity(ep, e.state);
                                          return (
                                            <option key={e.id} value={e.id}>
                                              {eName}{isMythos ? ' [超自然]' : ''}
                                            </option>
                                          );
                                        })}
                                      </select>
                                    </>
                                  )}
                                  {animalSpecialSub === 'special_maneuver' && (
                                    <select
                                      value={animalManeuverFocus}
                                      onChange={(e) =>
                                        setAnimalManeuverFocus(e.target.value as 'trip' | 'grapple')
                                      }
                                      style={{ maxWidth: 105 }}
                                    >
                                      <option value="trip">绊摔放倒</option>
                                      <option value="grapple">擒抱咬锁</option>
                                    </select>
                                  )}
                                  {animalSpecialSub === 'special_fetch' && (
                                    <>
                                      <label>目标物品</label>
                                      <select
                                        value={effectiveFocusId}
                                        onChange={(e) => setAnimalOrderFocusId(e.target.value)}
                                        style={{ maxWidth: 215 }}
                                      >
                                        <option value="">任意邻接地面掉落物</option>
                                        {dropList.map((d) => (
                                          <option key={d.id} value={d.id}>
                                            {d.name}{d.meta.droppedByName ? ` (原:${d.meta.droppedByName})` : ''}
                                          </option>
                                        ))}
                                      </select>
                                    </>
                                  )}
                                  {animalSpecialSub === 'special_smash_prop' && (
                                    <>
                                      <label>场地物件</label>
                                      <select
                                        value={effectiveFocusId}
                                        onChange={(e) => setAnimalOrderFocusId(e.target.value)}
                                        style={{ maxWidth: 215 }}
                                      >
                                        {activeDestructibles.length === 0 && (
                                          <option value="" disabled>
                                            （场上无可破坏物件或交互节点）
                                          </option>
                                        )}
                                        {activeDestructibles.map((d) => (
                                          <option key={d.id} value={d.id}>
                                            {sanitizeDestructibleLabel(d.destructible.label)} ({d.destructible.hp}/{d.destructible.maxHp})
                                          </option>
                                        ))}
                                      </select>
                                    </>
                                  )}
                                  {animalSpecialSub === 'special_regroup' && (
                                    <span className="muted" style={{ fontSize: 10 }}>
                                      解除宠物重伤动摇与临时战栗，收束回身边护卫
                                    </span>
                                  )}

                                  <span className="mini-tag" title="主人的驯兽检定成功率与修正">
                                    驯兽 {diceMods.skillTarget}%
                                    {diceMods.bonusDice > 0 ? ` (+${diceMods.bonusDice}奖励骰)` : ''}
                                    {diceMods.penaltyDice > 0 ? ` (+${diceMods.penaltyDice}惩罚骰)` : ''}
                                  </span>
                                  <select
                                    value={`${animalExtraBonus}_${animalExtraPenalty}`}
                                    onChange={(e) => {
                                      const [b, p] = e.target.value.split('_').map(Number);
                                      setAnimalExtraBonus(b || 0);
                                      setAnimalExtraPenalty(p || 0);
                                    }}
                                    title="环境或 KP 额外临时奖惩骰修正"
                                    style={{ maxWidth: 96 }}
                                  >
                                    <option value="0_0">无额外修正</option>
                                    <option value="1_0">额外 +1 奖励骰</option>
                                    <option value="2_0">额外 +2 奖励骰</option>
                                    <option value="0_1">额外 +1 惩罚骰</option>
                                    <option value="0_2">额外 +2 惩罚骰</option>
                                  </select>
                                </div>

                                <button
                                  type="button"
                                  disabled={!canSubmitSpecial}
                                  className={`btn-xs ${canSubmitSpecial ? 'danger' : 'is-disabled'}`}
                                  onClick={() =>
                                    void handleIssueAnimalOrder({
                                      action: confirmState.action,
                                      petId: pid,
                                      mode: 'special',
                                      specialKind: animalSpecialSub,
                                      focusId: effectiveFocusId,
                                      maneuverFocus: animalManeuverFocus,
                                      useWhistle: animalUseWhistle,
                                    })
                                  }
                                >
                                  投掷驯兽并下令
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })()}

                    {confirmState.type === 'escape_fire_pick' && (() => {
                      const isBurning = hasStatus(targetToken.state, 'burning');
                      const isEntangled = hasStatus(targetToken.state, 'entangled');
                      const isProne = hasStatus(targetToken.state, 'prone');
                      const dexVal = profile?.stats.dex ?? 50;
                      const strVal = profile?.stats.str ?? 50;
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                            <div className="form-row" style={{ flexWrap: 'wrap' }}>
                              <strong>
                                {isBurning && isEntangled
                                  ? '翻滚灭火并挣脱纠缠（整轮动作）'
                                  : isBurning
                                  ? '扑灭身上火焰（整轮动作）'
                                  : isEntangled
                                  ? '挣脱纠缠束缚（整轮动作）'
                                  : '脱离现场机关或陷阱（整轮动作）'}
                              </strong>
                              <select
                                value={escapeStatKind}
                                onChange={(e) => setEscapeStatKind(e.target.value as 'dex' | 'str')}
                                style={{ maxWidth: 145 }}
                              >
                                <option value="dex">敏捷检定 (DEX {dexVal}%)</option>
                                <option value="str">力量检定 (STR {strVal}%)</option>
                              </select>
                              {isBurning && !isProne && (
                                <label
                                  className="feat-check"
                                  title="主动扑倒在地翻滚压灭火焰，本次灭火检定获得 +1 奖励骰（若站在积水区内则免检定直接扑灭）"
                                >
                                  <input
                                    type="checkbox"
                                    checked={escapeDropProneRoll}
                                    onChange={(e) => setEscapeDropProneRoll(e.target.checked)}
                                  />
                                  <span>主动俯卧翻滚 (+1 奖励骰)</span>
                                </label>
                              )}
                            </div>
                            <div className="form-row">
                              <button
                                type="button"
                                disabled={busy}
                                className={`btn-xs ${busy ? 'is-disabled' : 'accent'}`}
                                onClick={() => void handleExecuteEscapeTrapOrFire(confirmState.action)}
                              >
                                {isBurning ? '投掷并扑灭火焰' : '投掷脱困检定'}
                              </button>
                              <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                                返回
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {confirmState.type === 'complex_skill_pick' && (() => {
                      const COMPLEX_SKILLS: SkillKey[] = [
                        'mech_repair',
                        'elec_repair',
                        'electronics',
                        'computer_use',
                        'science',
                        'sleight_of_hand',
                        'medicine',
                        'first_aid',
                        'survival',
                        'natural_world',
                        'occult',
                        'climb',
                      ];
                      const damagedTemps = (targetToken.state.tempWeapons ?? []).filter(
                        (tw) => tw.broken || tw.durability < tw.maxDurability
                      );
                      const isFastRepair = confirmState.action.id === 'master_mechanic_repair';
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                            <div className="form-row" style={{ flexWrap: 'wrap' }}>
                              <label>{isFastRepair ? '快速抢修' : '专业技能'}</label>
                              <select
                                value={complexSkillKey}
                                onChange={(e) => setComplexSkillKey(e.target.value as SkillKey)}
                                style={{ maxWidth: 175 }}
                              >
                                {COMPLEX_SKILLS.map((sk) => {
                                  const val =
                                    profile?.skills[sk] ?? resolveComplexSkillDefaultBase(sk);
                                  return (
                                    <option key={sk} value={sk}>
                                      {SKILL_LABELS[sk]} ({val}%)
                                    </option>
                                  );
                                })}
                              </select>
                              <select
                                value={complexModDice}
                                onChange={(e) =>
                                  setComplexModDice(Number(e.target.value) as -2 | -1 | 0 | 1 | 2)
                                }
                                style={{ maxWidth: 105 }}
                              >
                                <option value={2}>+2 奖励骰</option>
                                <option value={1}>+1 奖励骰</option>
                                <option value={0}>无额外修正</option>
                                <option value={-1}>+1 惩罚骰</option>
                                <option value={-2}>+2 惩罚骰</option>
                              </select>
                              <button
                                type="button"
                                disabled={busy}
                                className={`btn-xs ${busy ? 'is-disabled' : 'accent'}`}
                                onClick={() =>
                                  void handleExecuteComplexSkillOrRepair(confirmState.action, 'skill')
                                }
                              >
                                投掷技能检定
                              </button>
                            </div>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>

                          {damagedTemps.length > 0 && (
                            <div className="form-row" style={{ flexWrap: 'wrap' }}>
                              <label>抢修武器</label>
                              <select
                                value={repairTempWeaponId || damagedTemps[0].id}
                                onChange={(e) => setRepairTempWeaponId(e.target.value)}
                                style={{ maxWidth: 195 }}
                              >
                                {damagedTemps.map((tw) => (
                                  <option key={tw.id} value={tw.id}>
                                    {tw.name} (耐久 {tw.durability}/{tw.maxDurability}{tw.broken ? '，已破损' : ''})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={busy}
                                className={`btn-xs ${busy ? 'is-disabled' : 'accent'}`}
                                onClick={() => {
                                  if (!repairTempWeaponId && damagedTemps[0]) {
                                    setRepairTempWeaponId(damagedTemps[0].id);
                                  }
                                  void handleExecuteComplexSkillOrRepair(
                                    confirmState.action,
                                    'repair_temp'
                                  );
                                }}
                              >
                                投掷抢修（恢复 1 点耐久）
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {confirmState.type === 'intimidate_pick' && (() => {
                      const hasValidIntimidateTarget = Boolean(
                        attackTargetId && actionTargetReachBundle.tokenReach[attackTargetId]?.reachable
                      );
                      return (
                      <div className="stack-sm">
                        <div className="form-row" style={{ justifyContent: 'space-between' }}>
                          <div className="form-row">
                            <label>恐吓目标</label>
                            <select
                              value={attackTargetId}
                              onChange={(e) => setAttackTargetId(e.target.value)}
                              style={{ maxWidth: 190 }}
                            >
                              {!hasValidIntimidateTarget && (
                                <option value="" disabled>
                                  （6格视野内无可选目标）
                                </option>
                              )}
                              {attackableTargets.map((t) => {
                                const reach = actionTargetReachBundle.tokenReach[t.id];
                                return (
                                  <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                                    {t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name}
                                    {reach?.tagText ?? ''}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => setConfirmState(null)}
                          >
                            返回
                          </button>
                        </div>
                        <div className="pill-row">
                          <button
                            type="button"
                            className={`btn-xs ${hasValidIntimidateTarget ? 'accent' : 'is-disabled'}`}
                            disabled={busy || !hasValidIntimidateTarget || !sceneTokens[attackTargetId]}
                            onClick={() => {
                              void openAttackReactionModal(confirmState.action, {
                                kind: 'intimidate',
                                weaponName: '恐吓：挫败士气',
                              });
                            }}
                          >
                            发起恐吓对抗 (恐吓 {profile?.skills.intimidate ?? 15} vs 意志 POW)
                          </button>
                          <span className="muted" style={{ fontSize: 10 }}>
                            限 6 格视野内，胜出令目标陷入【战栗】(常规/困难1轮，极难/大成功升级惊惧)
                          </span>
                        </div>
                      </div>
                      );
                    })()}

                    {confirmState.type === 'maneuver_pick' && (() => {
                      const hasValidManeuverTarget = Boolean(
                        attackTargetId && actionTargetReachBundle.tokenReach[attackTargetId]?.reachable
                      );
                      const pickedTok = hasValidManeuverTarget ? sceneTokens[attackTargetId] : undefined;
                      const targetIsGrappled = Boolean(
                        pickedTok?.state.statuses.some((s) => s.id === 'grappled')
                      );
                      const selfIsGrappled = targetToken.state.statuses.some(
                        (s) => s.id === 'grappled'
                      );
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <div className="form-row">
                              <label>目标</label>
                              <select
                                value={attackTargetId}
                                onChange={(e) => setAttackTargetId(e.target.value)}
                                style={{ maxWidth: 165 }}
                              >
                                {!hasValidManeuverTarget && (
                                  <option value="" disabled>
                                    （触及范围内无可选目标）
                                  </option>
                                )}
                                {attackableTargets.map((t) => {
                                  const reach = actionTargetReachBundle.tokenReach[t.id];
                                  return (
                                    <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                                      {t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name}
                                      {reach?.tagText ?? ''}
                                    </option>
                                  );
                                })}
                              </select>
                              <label className="feat-check">
                                <input
                                  type="checkbox"
                                  checked={maneuverSucceeded}
                                  onChange={(e) => setManeuverSucceeded(e.target.checked)}
                                />
                                <span>对抗成功(自动结算状态)</span>
                              </label>
                            </div>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => setConfirmState(null)}
                            >
                              返回
                            </button>
                          </div>

                          <div className="pill-row">
                            {selfIsGrappled && (
                              <button
                                type="button"
                                className="btn-xs accent"
                                data-tip-title="战技：挣脱擒抱"
                                data-tip-badge="标准动作"
                                data-tip-slot="standard"
                                data-tip="格斗对抗挣脱敌方束缚，成功立即解除自身【擒抱】状态。"
                                onClick={() =>
                                  void handleExecuteManeuver('escape_grapple', confirmState.action)
                                }
                              >
                                挣脱擒抱
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={!hasValidManeuverTarget || busy}
                              className={`btn-xs ${hasValidManeuverTarget ? 'accent' : 'is-disabled'}`}
                              data-tip-title="战技：推撞"
                              data-tip-badge="标准动作"
                              data-tip-slot="standard"
                              data-tip-flavor="沉肩发力猛撞目标，迫使对方退开。"
                              data-tip="以格斗对抗目标；胜出可将目标向后推开 5 至 10 尺（1 至 2 格），适合逼离要道或推入险境。"
                              onClick={() =>
                                void handleExecuteManeuver('bull_rush', confirmState.action)
                              }
                            >
                              推撞
                            </button>
                            <button
                              type="button"
                              disabled={!hasValidManeuverTarget || busy}
                              className={`btn-xs ${hasValidManeuverTarget ? 'accent' : 'is-disabled'}`}
                              data-tip-title="战技：闯越"
                              data-tip-badge="标准动作"
                              data-tip-slot="standard"
                              data-tip-flavor="顶着敌人的阻拦硬闯过去。"
                              data-tip="配合移动以格斗对抗目标；胜出可穿过对方所在格（极难成功时顺带撞倒使其俯卧），落败则停在面前。"
                              onClick={() =>
                                void handleExecuteManeuver('overrun', confirmState.action)
                              }
                            >
                              闯越
                            </button>
                            <button
                              type="button"
                              disabled={!hasValidManeuverTarget || busy}
                              className={`btn-xs ${hasValidManeuverTarget ? 'accent' : 'is-disabled'}`}
                              data-tip-title="战技：绊摔"
                              data-tip-badge="标准动作"
                              data-tip-slot="standard"
                              data-tip-flavor="扫腿钩脚，把敌人放倒在地。"
                              data-tip="以格斗对抗目标；胜出直接令目标陷入【俯卧】状态。未学【绊摔缴械】时可能引发借机。"
                              onClick={() =>
                                void handleExecuteManeuver('trip', confirmState.action)
                              }
                            >
                              绊摔{profile?.kind === 'animal' && targetToken.state.animalOrder?.maneuverFocus === 'trip' ? ' [指令]' : ''}
                            </button>
                            {(() => {
                              const pickedProf = pickedTok ? roster.characters[pickedTok.state.charId] : undefined;
                              const targetHeld = pickedTok ? getHeldWeaponsForDisarm(pickedTok.state, pickedProf) : [];
                              const noWeaponToDisarm = !hasValidManeuverTarget || Boolean(pickedTok && targetHeld.length === 0);
                              return (
                                <button
                                  type="button"
                                  aria-disabled={noWeaponToDisarm}
                                  className={`btn-xs ${noWeaponToDisarm ? 'is-disabled' : 'accent'}`}
                                  data-tip-title="战技：缴械"
                                  data-tip-badge="标准动作"
                                  data-tip-slot="standard"
                                  data-tip-flavor="击打手腕或兵刃，夺下对方的武器。"
                                  data-tip={
                                    !hasValidManeuverTarget
                                      ? '触及范围内无可选目标。'
                                      : noWeaponToDisarm
                                      ? '目标当前两手空空，无手持武器可供缴械。'
                                      : '以格斗对抗夺下目标指定手持武器；大成功时双持同缴，单手或双手武器击飞 2 格。'
                                  }
                                  data-tip-warn={!hasValidManeuverTarget ? '无触及内目标' : noWeaponToDisarm ? '目标当前空手' : undefined}
                                  onClick={() => {
                                    if (noWeaponToDisarm) return;
                                    void handleExecuteManeuver('disarm', confirmState.action);
                                  }}
                                >
                                  缴械
                                </button>
                              );
                            })()}
                            {targetIsGrappled ? (
                              <button
                                type="button"
                                disabled={!hasValidManeuverTarget || busy}
                                className={`btn-xs ${hasValidManeuverTarget ? 'danger' : 'is-disabled'}`}
                                data-tip-title="战技：压制"
                                data-tip-badge="标准动作"
                                data-tip-slot="standard"
                                data-tip-flavor="趁目标已被擒住，彻底锁死其四肢。"
                                data-tip="擒抱二阶段对抗；胜出将目标转为【压制】与【无助】状态，为后续处决或捆绑创造机会。"
                                onClick={() =>
                                  void handleExecuteManeuver('pin', confirmState.action)
                                }
                              >
                                压制
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!hasValidManeuverTarget || busy}
                                className={`btn-xs ${hasValidManeuverTarget ? 'accent' : 'is-disabled'}`}
                                data-tip-title="战技：擒抱"
                                data-tip-badge="标准动作"
                                data-tip-slot="standard"
                                data-tip-flavor="近身抱锁目标，限制其行动。"
                                data-tip="格斗对抗胜出后令目标陷入【擒抱】（无法移动并破除隐形），下回合可进一步压制。未学【关节擒拿】时自身也会措手不及。"
                                onClick={() =>
                                  void handleExecuteManeuver('grapple', confirmState.action)
                                }
                              >
                                擒抱{profile?.kind === 'animal' && targetToken.state.animalOrder?.maneuverFocus === 'grapple' ? ' [指令]' : ''}
                              </button>
                            )}
                            {profile?.kind !== 'animal' && (
                              <button
                                type="button"
                                disabled={!hasValidManeuverTarget || busy}
                                className={`btn-xs ${hasValidManeuverTarget ? 'accent' : 'is-disabled'}`}
                                data-tip-title="战技：虚招"
                                data-tip-badge="标准动作"
                                data-tip-slot="standard"
                                data-tip-flavor="用假动作晃开对方的架势与防线。"
                                data-tip="发起欺诈对抗；胜出令目标在你的下一次攻击前陷入【措手不及】，锁死其闪避与反击。"
                                onClick={() =>
                                  void handleExecuteManeuver('feint', confirmState.action)
                                }
                              >
                                虚招
                              </button>
                            )}
                          </div>

                          {profile?.kind !== 'animal' && (
                            <div className="form-row">
                              <label>阴招状态</label>
                              <select
                                value={dirtyTrickStatus}
                                onChange={(e) =>
                                  setDirtyTrickStatus(e.target.value as DirtyTrickStatus)
                                }
                              >
                                {DIRTY_TRICK_OPTIONS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!hasValidManeuverTarget || busy}
                                className={`btn-xs ${hasValidManeuverTarget ? 'accent' : 'is-disabled'}`}
                                data-tip-title="战技：阴招"
                                data-tip-badge="标准动作"
                                data-tip-slot="standard"
                                data-tip-flavor="扬沙、戳眼、击裆或拉扯衣领，用脏手段打乱敌人节奏。"
                                data-tip="格斗对抗扰乱敌方感官或生理机能，成功自动施加所选异常状态。"
                                onClick={() =>
                                  void handleExecuteManeuver('dirty_trick', confirmState.action)
                                }
                              >
                                施加阴招
                              </button>
                              {nearbyAllies > 0 && (
                                <span className="mini-tag ok-tag">同伴邻接 +1奖励骰</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {confirmState.type === 'tactical_swap_pick' && (() => {
                      const allFactionAllies = Object.values(sceneTokens)
                        .filter((t) => {
                          if (t.id === targetToken.id) return false;
                          if (t.state.faction !== targetToken.state.faction) return false;
                          if ((t.state.extraBadges ?? []).includes('dead')) return false;
                          return true;
                        })
                        .map((ally) => {
                          const allyProf = roster.characters[ally.state.charId];
                          const reach = evaluateTargetActionReach({
                            mode: 'melee',
                            maxRangeGrids: 1,
                            attackerPos: targetToken.position,
                            targetPos: ally.position,
                            dpi: gridDpi || 150,
                            attackerSizeGrids: profile?.sizeGrids ?? 1,
                            targetSizeGrids: allyProf?.sizeGrids ?? 1,
                            floorZones: sceneEnv.floorZones,
                            floorLinks: sceneEnv.floorLinks,
                            walls: sceneEnv.walls,
                          });
                          const incap =
                            ally.state.hp <= 0 ||
                            ally.state.statuses.some(
                              (s) =>
                                s.id === 'helpless' ||
                                s.id === 'dazed' ||
                                s.id === 'cowering' ||
                                s.id === 'pinned' ||
                                s.id === 'fascinated' ||
                                s.id === 'dying'
                            );
                          const canSwap = reach.reachable && !incap;
                          return { ally, allyProf, reach, incap, canSwap };
                        })
                        .sort((a, b) => {
                          if (a.canSwap !== b.canSwap) return a.canSwap ? -1 : 1;
                          return a.reach.distanceGrids - b.reach.distanceGrids;
                        });
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <span style={{ fontSize: 11 }}>
                              <strong>【换位掩护】</strong>选择 5 尺（1 格）内清醒同伴立即互换坐标（消耗移动动作，不引发借机攻击）：
                            </span>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>
                          {allFactionAllies.length === 0 ? (
                            <div className="muted" style={{ fontSize: 11 }}>
                              场上暂无可换位的己方同伴。
                            </div>
                          ) : (
                            <div className="pill-row">
                              {allFactionAllies.map(({ ally, allyProf, reach, incap, canSwap }) => {
                                const allyName = ally.state.customName ?? allyProf?.name ?? ally.name;
                                const hasDupName =
                                  allFactionAllies.filter(({ ally: c, allyProf: cp }) => {
                                    return (c.state.customName ?? cp?.name ?? c.name) === allyName;
                                  }).length > 1;
                                const cellGx = Math.round(ally.position.x / Math.max(10, gridDpi));
                                const cellGy = Math.round(ally.position.y / Math.max(10, gridDpi));
                                const btnName = hasDupName ? `${allyName} (${cellGx},${cellGy})` : allyName;
                                const disabledSuffix = !reach.reachable
                                  ? reach.tagText
                                  : incap
                                  ? ' [倒地或受控]'
                                  : '';
                                return (
                                  <button
                                    key={ally.id}
                                    type="button"
                                    disabled={!canSwap || busy}
                                    className={`btn-xs ${canSwap ? 'accent' : 'is-disabled'}`}
                                    onClick={() => {
                                      if (!canSwap || busy) return;
                                      void (async () => {
                                        const dpi = Math.max(10, gridDpi || 150);
                                        markProgrammaticTokenMove(targetToken.id);
                                        markProgrammaticTokenMove(ally.id);
                                        let swappedSelfPos: { x: number; y: number } = { ...targetToken.position };
                                        let swappedAllyPos: { x: number; y: number } = { ...ally.position };
                                        let wasOverlapped = false;
                                        await withObrRetry(() =>
                                          OBR.scene.items.updateItems(
                                            [targetToken.id, ally.id],
                                            (drafts) => {
                                              const selfDraft = drafts.find(
                                                (d) => d.id === targetToken.id
                                              );
                                              const allyDraft = drafts.find(
                                                (d) => d.id === ally.id
                                              );
                                              if (!selfDraft || !allyDraft) return;
                                              const liveSelf = { ...selfDraft.position };
                                              const liveAlly = { ...allyDraft.position };
                                              wasOverlapped =
                                                Math.hypot(
                                                  liveSelf.x - liveAlly.x,
                                                  liveSelf.y - liveAlly.y
                                                ) < 8;
                                              selfDraft.position = liveAlly;
                                              allyDraft.position = liveSelf;
                                              swappedSelfPos = liveAlly;
                                              swappedAllyPos = liveSelf;
                                            }
                                          )
                                        );
                                        await syncTokenHud(ally.id, ally.state, {
                                          profile: allyProf,
                                          combatRound: combat.round,
                                          combatActive: combat.active,
                                        }).catch(() => {});
                                        const nextTurn = consumeActionInTurn(
                                          targetToken.state.turn,
                                          confirmState.action
                                        );
                                        nextTurn.turnRecords = [
                                          ...(nextTurn.turnRecords ?? []),
                                          `换位掩护↔${allyName}(免借机)`,
                                        ];
                                        const nextState: TokenCombatMetadata = {
                                          ...targetToken.state,
                                          turn: nextTurn,
                                        };
                                        if (combat.active && targetToken.state.faction === 'pc') {
                                          void recordCombatStat({
                                            tokenId: targetToken.id,
                                            charId: targetToken.state.charId,
                                            name: displayName,
                                            faction: 'pc',
                                            delta: { teamAssists: 1 },
                                          });
                                        }
                                        const selfCell = `(${Math.round(swappedSelfPos.x / dpi)},${Math.round(swappedSelfPos.y / dpi)})`;
                                        const allyCell = `(${Math.round(swappedAllyPos.x / dpi)},${Math.round(swappedAllyPos.y / dpi)})`;
                                        setConfirmState(null);
                                        await commitTokenUpdate(
                                          nextState,
                                          `${roundPrefix}${displayName} 与【${allyName}】执行【换位掩护】`,
                                          wasOverlapped
                                            ? '双方原本在同一格，已完成换位（不触发借机）'
                                            : `已互换棋子站位：${displayName}→${selfCell} / ${allyName}→${allyCell}（全程免借机攻击）`,
                                          'status'
                                        );
                                      })();
                                    }}
                                  >
                                    {canSwap ? `与 ${btnName} 互换站位（免借机）` : `${btnName}${disabledSuffix}`}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {confirmState.type === 'throw_pick' && (() => {
                      const hasValidThrowTarget = Boolean(
                        attackTargetId &&
                          (actionTargetReachBundle.tokenReach[attackTargetId]?.reachable ||
                            actionTargetReachBundle.destrReach[attackTargetId]?.reachable)
                      );
                      const hasGrenadier = Boolean(profile?.feats.includes('grenadier'));
                      const hasImprovisedBrawler = Boolean(profile?.feats.includes('improvised_brawler'));
                      const throwRangeEval = evaluateWeaponRange(null, effectiveRangedDist, {
                        attackerStr: profile?.stats.str,
                        isThrow: true,
                        hasGrenadier,
                      });
                      const sampleDev = computeThrowDeviationGrids(2, hasGrenadier);
                      const throwOutOfRange = !hasValidThrowTarget || !throwRangeEval.inRange;
                      return (
                      <div className="stack-sm">
                        <div className="pill-row" style={{ fontSize: 10 }}>
                          <span className={`mini-tag ${throwRangeEval.inRange ? 'ok-tag' : 'red'}`}>
                            投掷射程：{throwRangeEval.rangeLabel}
                            {isCrossFloorActive && effectiveRangedDist !== null
                              ? `（跨层立体距 ${effectiveRangedDist} 格）`
                              : ''}
                          </span>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <input
                              type="checkbox"
                              checked={isCrossFloorActive}
                              onChange={(e) => setCrossFloorMode(e.target.checked ? 'on' : 'off')}
                            />
                            跨层测距
                          </label>
                          {isCrossFloorActive && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              格数
                              <input
                                type="number"
                                min={1}
                                max={60}
                                value={effectiveRangedDist ?? 6}
                                onChange={(e) =>
                                  setCrossFloorCustomDist(Math.max(1, Math.min(60, Number(e.target.value) || 1)))
                                }
                                style={{ width: 42, fontSize: 10 }}
                              />
                            </label>
                          )}
                          {hasGrenadier && (
                            <span className="mini-tag ok-tag">
                              投掷专家：射程×1.5，偏移减半(2格→{sampleDev}格)
                            </span>
                          )}
                          {hasImprovisedBrawler && (
                            <span className="mini-tag ok-tag">顺手兵器：碎裂投掷免除临时武器惩罚骰</span>
                          )}
                        </div>
                        <div className="pill-row">
                          {tempWeapons.map((tw) => {
                            const meta = TEMP_WEAPON_CATEGORIES[tw.category];
                            return (
                              <button
                                key={tw.id}
                                type="button"
                                aria-disabled={throwOutOfRange}
                                className={`btn-xs ${throwOutOfRange ? 'is-disabled' : 'danger'}`}
                                data-tip-title={`碎裂投掷：${tw.name}`}
                                data-tip={throwOutOfRange ? '当前投掷射程内没有可选目标，或目标超出投掷射程。' : `耗尽剩余耐久（${tw.durability}/${tw.maxDurability}）彻底报废。\n${meta.shatterNote}`}
                                onClick={() => {
                                  if (throwOutOfRange) return;
                                  const act = confirmState.action;
                                  void openAttackReactionModal(act, {
                                    kind: 'throw_attack',
                                    weaponName: `碎裂投掷·${tw.name}`,
                                    damageExpr: tw.damage,
                                    tempWeaponId: tw.id,
                                    tempMode: 'shatter',
                                  }).then((opened) => {
                                    if (!opened) {
                                      setConfirmState(null);
                                      void executeStandardOrMoveAction(
                                        act,
                                        act.triggersDyingRuptureWarning,
                                        {
                                          weapon: null,
                                          tempWeapon: tw,
                                          tempMode: 'shatter',
                                          targetName: getSelectedTargetName(),
                                          damageExpr: tw.damage,
                                          rollDamage: rollDmgOnAttack,
                                        }
                                      );
                                    }
                                  });
                                }}
                              >
                                碎裂投掷：{tw.name} ({tw.damage}) [+1 奖励骰，报废]
                              </button>
                            );
                          })}

                          {throwableRegularWeapons.map((w) => {
                            const isThrown = Boolean(targetToken.state.weaponStates[w.id]?.thrown || targetToken.state.weaponStates[w.id]?.dropped);
                            const isHeld = isItemHeldInHands(w.id, targetToken.state, profile);
                            const wRangeEval = evaluateWeaponRange(w, effectiveRangedDist, {
                              attackerStr: profile?.stats.str,
                              isThrow: true,
                              hasGrenadier,
                            });
                            const isLocked = !hasValidThrowTarget || !wRangeEval.inRange || isThrown || !isHeld;
                            return (
                              <button
                                key={w.id}
                                type="button"
                                aria-disabled={isLocked}
                                className={`btn-xs ${isLocked ? 'is-disabled' : 'accent'}`}
                                data-tip-title={isThrown ? `${w.name}（已掷出）` : !isHeld ? `${w.name}（未拔出）` : `投掷武器：${w.name}`}
                                data-tip={
                                  !hasValidThrowTarget || !wRangeEval.inRange
                                    ? '当前投掷射程与视野内没有可选目标。'
                                    : isThrown
                                    ? '该武器已经掷出脱手，需使用「拾取物品」捡回。'
                                    : !isHeld
                                    ? '该武器当前未持握在手中，请先使用「拔出武器」动作拔出。'
                                    : '将随身近战武器掷向目标；掷出后标为【已掷出】，近战暂时不可用，走近后可用「拾取物品」捡回。'
                                }
                                onClick={() => {
                                  if (isLocked) return;
                                  const act = confirmState.action;
                                  void openAttackReactionModal(act, {
                                    kind: 'throw_attack',
                                    weaponName: `投掷·${w.name}`,
                                    weaponId: w.id,
                                    damageExpr: w.damage,
                                    markThrown: true,
                                  }).then((opened) => {
                                    if (!opened) {
                                      setConfirmState(null);
                                      void executeStandardOrMoveAction(
                                        act,
                                        act.triggersDyingRuptureWarning,
                                        {
                                          weapon: w,
                                          modeLabel: '投掷',
                                          targetName: getSelectedTargetName(),
                                          damageExpr: w.damage,
                                          rollDamage: rollDmgOnAttack,
                                          markRegularThrown: true,
                                        }
                                      );
                                    }
                                  });
                                }}
                              >
                                掷出 {w.name} ({w.damage}){isThrown ? ' [已掷出]' : ''}
                              </button>
                            );
                          })}
                        </div>

                        <div className="form-row">
                          <input
                            value={customThrowName}
                            onChange={(e) => setCustomThrowName(e.target.value)}
                            style={{ width: 120 }}
                            placeholder="投掷物名称"
                          />
                          <input
                            value={customThrowDmg}
                            onChange={(e) => setCustomThrowDmg(e.target.value)}
                            style={{ width: 62 }}
                            placeholder="伤害骰"
                          />
                          <button
                            type="button"
                            disabled={throwOutOfRange || busy}
                            className={`btn-xs ${throwOutOfRange ? 'is-disabled' : ''}`}
                            onClick={() => {
                              if (throwOutOfRange) return;
                              const act = confirmState.action;
                              const throwLabel = customThrowName.trim() || '投掷物';
                              void openAttackReactionModal(act, {
                                kind: 'throw_attack',
                                weaponName: `投掷·${throwLabel}`,
                                damageExpr: customThrowDmg || '1d6',
                              }).then((opened) => {
                                if (!opened) {
                                  setConfirmState(null);
                                  void executeStandardOrMoveAction(
                                    act,
                                    act.triggersDyingRuptureWarning,
                                    {
                                      weapon: null,
                                      modeLabel: `投掷 ${throwLabel}`,
                                      targetName: getSelectedTargetName(),
                                      damageExpr: customThrowDmg,
                                      rollDamage: rollDmgOnAttack,
                                    }
                                  );
                                }
                              });
                            }}
                          >
                            掷出随身道具
                          </button>
                        </div>
                      </div>
                      );
                    })()}

                    {confirmState.type === 'speak_pick' && (() => {
                      const isAnimalActor = profile?.kind === 'animal';
                      const voiceOptions = isAnimalActor ? ANIMAL_BARK_OPTIONS : PRATTLING_PATES;
                      return (
                        <div className="stack-sm">
                          <div className="card-title-row" style={{ marginBottom: 0 }}>
                            <span>
                              {isAnimalActor
                                ? '吠叫 · 动物发声（自由动作）'
                                : '说话 · 语音台词（自由动作）'}
                            </span>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: isAnimalActor ? 'repeat(3, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))',
                              gap: 4,
                            }}
                          >
                            {voiceOptions.map((pate) => (
                              <button
                                key={pate.id}
                                type="button"
                                className="btn-xs accent"
                                style={{ padding: '4px 6px', textAlign: 'center' }}
                                title={
                                  isAnimalActor
                                    ? `点击发出动物叫声：「${pate.quote}」`
                                    : `点击说出「${pate.quote}」并播放语音`
                                }
                                onClick={() => void handleSpeakPate(pate)}
                              >
                                {pate.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {confirmState.type === 'pickup_or_lucky' && (
                      <div className="stack-sm">
                        <div className="card-title-row" style={{ marginBottom: 0 }}>
                          <span>
                            {profile?.kind === 'animal'
                              ? '叼起地面掉落物品（移动动作）'
                              : confirmState.mode === 'lucky'
                              ? `寻找临时武器（支付 ${
                        profile?.feats.includes('scavenger_luck') ||
                        hasFeatByKeyword(profile?.feats, ['scavenger', 'luck_find', 'lucky'])
                          ? 5
                          : 10
                      } 幸运，自由动作）`
                              : '拾取物品 / 捡回已掷出武器（移动动作）'}
                          </span>
                          <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                            返回
                          </button>
                        </div>

                        {confirmState.mode === 'pickup' && (nearbyDroppedWeapons.inReach.length > 0 || nearbyDroppedWeapons.nearHint > 0) && (
                          <div className="pill-row">
                            {nearbyDroppedWeapons.inReach.map(({ item, distGrids }) => {
                              const ammoInfo =
                                item.meta.kind === 'regular' && typeof item.meta.weapon?.maxAmmo === 'number'
                                  ? ` [${item.meta.ammo ?? item.meta.weapon.maxAmmo}/${item.meta.weapon.maxAmmo}]`
                                  : item.meta.kind === 'temp' && item.meta.tempWeapon
                                  ? ` [耐久 ${item.meta.tempWeapon.durability}/${item.meta.tempWeapon.maxDurability}]`
                                  : '';
                              const ownerTag = item.meta.droppedByName ? ` (原:${item.meta.droppedByName})` : '';
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  className="btn-xs accent"
                                  title={
                                    profile?.kind === 'animal'
                                      ? `距离 ${distGrids} 格（消耗移动动作叼在口中，移动回同伴身边可用自由动作放下）`
                                      : `距离 ${distGrids} 格（消耗拾取移动动作，威胁格内引发借机，直接收入空手）`
                                  }
                                  onClick={() => void handlePickupGroundWeapon(item, confirmState.action)}
                                >
                                  {profile?.kind === 'animal' ? '叼起' : '拾起'}【{item.name}】{ammoInfo}{ownerTag}
                                </button>
                              );
                            })}
                            {nearbyDroppedWeapons.inReach.length === 0 && nearbyDroppedWeapons.nearHint > 0 && (
                              <span className="muted" style={{ fontSize: 10 }}>
                                附近 2 至 3 格处有 {nearbyDroppedWeapons.nearHint} 件掉落物，移动至 1 格内即可{profile?.kind === 'animal' ? '叼起' : '拾取'}
                              </span>
                            )}
                          </div>
                        )}

                        {profile?.kind === 'animal' &&
                          nearbyDroppedWeapons.inReach.length === 0 &&
                          nearbyDroppedWeapons.nearHint === 0 && (
                            <div className="muted" style={{ fontSize: 11 }}>
                              脚边 1 格内暂无掉落武器或道具，请先控制动物伙伴移动至目标掉落物旁 1 格内再点击叼起。
                            </div>
                          )}

                        {profile?.kind !== 'animal' && confirmState.mode === 'pickup' && thrownRegularWeapons.length > 0 && (
                          <div className="pill-row">
                            {thrownRegularWeapons.map((w) => (
                              <button
                                key={w.id}
                                type="button"
                                className="btn-xs accent"
                                onClick={() => void handleRetrieveThrownWeapon(w, confirmState.action)}
                              >
                                捡回已掷出的【{w.name}】
                              </button>
                            ))}
                          </div>
                        )}

                        {profile?.kind !== 'animal' && (
                          <div className="form-row">
                            <select
                              value={newTempCat}
                              onChange={(e) => {
                                const cat = e.target.value as TempWeaponCategory;
                                setNewTempCat(cat);
                                setNewTempDmg(TEMP_WEAPON_CATEGORIES[cat].defaultDamage);
                              }}
                            >
                              {TEMP_WEAPON_CATEGORY_LIST.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label} (耐久 {c.defaultDurability})
                                </option>
                              ))}
                            </select>
                            <input
                              value={newTempName}
                              onChange={(e) => setNewTempName(e.target.value)}
                              style={{ flex: 1, minWidth: 110 }}
                              placeholder={TEMP_WEAPON_CATEGORIES[newTempCat].placeholder}
                            />
                            <input
                              value={newTempDmg}
                              onChange={(e) => setNewTempDmg(e.target.value)}
                              style={{ width: 62 }}
                              placeholder="伤害骰"
                            />
                            {confirmState.mode === 'lucky' && (
                              <button
                                type="button"
                                className="btn-xs accent"
                                title="通过检定由 KP 指定找到的临时武器，不消耗幸运值"
                                onClick={() =>
                                  void handleCreateTempWeapon(confirmState.action, confirmState.mode, true)
                                }
                              >
                                + 检定成功，KP指定 (0幸运)
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-xs accent"
                              onClick={() =>
                                void handleCreateTempWeapon(confirmState.action, confirmState.mode, false)
                              }
                            >
                              {confirmState.mode === 'lucky' ? `+ 支付幸运指定 (耐久 ${previewDurability})` : `+ 获取 (耐久 ${previewDurability})`}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {confirmState.type === 'ranged_weapon_pick' && (() => {
                      const tact = tacticalGeoBundle.selectedTactical;
                      const hasRicochet = canRicochetBypassTotalCover(profile);
                      // 跨楼层平铺地图间不应用 2D 画布间隔墙体误判全掩蔽
                      const isTotalCover = Boolean(
                        !isCrossFloorActive && tact && tact.effectiveCover === 'total' && !hasRicochet
                      );
                      const ricochetTotalCoverActive = Boolean(
                        !isCrossFloorActive && tact && tact.effectiveCover === 'total' && hasRicochet
                      );
                      const isPbAct = confirmState.action.id === 'point_blank_shot';
                      const targetIsToken = Boolean(attackTargetId && sceneTokens[attackTargetId]);
                      const rangedTargetTok = targetIsToken ? sceneTokens[attackTargetId] : undefined;
                      const rangedTargetProf = rangedTargetTok
                        ? roster.characters[rangedTargetTok.state.charId]
                        : undefined;
                      const rangedCoreWeaknesses = getRevealedCoreWeaknesses(rangedTargetProf, bestiary);
                      const rangedCoreActive = hasCoreWeaknessRevealed(
                        rangedTargetProf,
                        bestiary,
                        combat.exposedWeaknessCharIds
                      );
                      const rangedSpotterMark = rangedTargetTok
                        ? combat.spotterMarks?.[rangedTargetTok.state.charId]
                        : undefined;
                      const rangedSpotterActive = Boolean(
                        rangedSpotterMark &&
                          rangedSpotterMark.round === combat.round &&
                          profile &&
                          ((profile.feats.includes('team_coop_execute') &&
                            profile.bonds.some(
                              (b) => b.partnerCharId === rangedSpotterMark.byCharId && b.tier >= 3
                            )) ||
                            (
                              roster.characters[rangedSpotterMark.byCharId]?.feats as
                                | readonly string[]
                                | undefined
                            )?.includes('weakpoint_hunter'))
                      );
                      const rangedDeadeyeActive = Boolean(
                        rangedCoreActive &&
                          (profile?.feats as readonly string[] | undefined)?.includes('deadeye_aim')
                      );
                      const ignoreNormalCover = Boolean(
                        !isCrossFloorActive &&
                          (rangedSpotterActive || rangedDeadeyeActive) &&
                          tact?.effectiveCover === 'normal'
                      );
                      const ricochetCoverDiscount =
                        !isCrossFloorActive && tact
                          ? computeRicochetCoverDiscount(tact.effectiveCover, profile)
                          : 0;
                      const totalCoverDiscount = Math.max(
                        ignoreNormalCover ? 1 : 0,
                        ricochetCoverDiscount
                      );
                      const alreadyHasHighGroundBonus = Boolean(
                        tact?.rangedNotes.some((n) => n.includes('高打低'))
                      );
                      const extraCrossFloorHighBonus =
                        crossFloorHighBonusActive && !alreadyHasHighGroundBonus ? 1 : 0;
                      const revokeCrossFloorHighBonus =
                        isCrossFloorActive && !crossFloorHighBonusActive && alreadyHasHighGroundBonus ? 1 : 0;
                      const extraRangedBonus =
                        (rangedCoreActive && useRangedCoreWeakness ? 1 : 0) +
                        (rangedSpotterActive ? 1 : 0) +
                        extraCrossFloorHighBonus;
                      const extraRangedModNotes: string[] = [];
                      if (isCrossFloorActive) {
                        const floorPair =
                          crossFloorInfo?.attackerFloorName && crossFloorInfo?.targetFloorName
                            ? `${crossFloorInfo.attackerFloorName}→${crossFloorInfo.targetFloorName}`
                            : '跨层射击';
                        extraRangedModNotes.push(
                          `[${floorPair}]立体距${effectiveRangedDist ?? 6}格${crossFloorHighBonusActive ? '(高打低 +1 奖励骰)' : ''}`
                        );
                      }
                      if (rangedCoreActive && useRangedCoreWeakness) {
                        extraRangedModNotes.push('针对核心弱点 +1 奖励骰');
                      }
                      if (rangedSpotterActive) {
                        extraRangedModNotes.push('校射点杀/洞察 +1 奖励骰');
                      }
                      if (ignoreNormalCover) {
                        extraRangedModNotes.push('无视普通掩蔽(-1 惩罚骰)');
                      } else if (ricochetCoverDiscount > 0) {
                        extraRangedModNotes.push('【跳弹压制】墙面折射削弱掩蔽(-1 惩罚骰)');
                      }
                      if (ricochetTotalCoverActive) {
                        extraRangedModNotes.push('【跳弹压制】折射迫使全掩蔽目标暴露');
                      }
                      const fightingDefActive =
                        useFightingDefensively ||
                        targetToken.state.defensiveStance === 'fighting_defensively';
                      const fightingDefPen = getDefensiveStanceAttackPenalty(
                        targetToken.state,
                        useFightingDefensively
                      );
                      if (fightingDefPen > 0) {
                        extraRangedModNotes.push('防御式战斗(+1 惩罚骰)');
                      }
                      const effectiveRangedBonus = Math.min(
                        3,
                        Math.max(
                          0,
                          (tact?.finalRangedBonus ?? (targetToken.state.aidedAttackBonus ? 1 : 0)) +
                            extraRangedBonus -
                            revokeCrossFloorHighBonus
                        )
                      );
                      // 跨楼层时忽略因平铺画布间隔墙体或棋子产生的 2D 掩蔽惩罚骰，只保留射入近战/状态/防御式战斗等真实惩罚骰
                      const basePenaltyBeforeFloor = tact?.finalRangedPenalty ?? 0;
                      const crossFloorCoverPenaltyStrip = isCrossFloorActive
                        ? tact?.effectiveCover === 'improved' || tact?.effectiveCover === 'total'
                          ? 2
                          : tact?.effectiveCover === 'normal' || tact?.effectiveCover === 'soft'
                          ? 1
                          : 0
                        : 0;
                      const effectiveRangedPenalty = Math.min(
                        3,
                        Math.max(
                          0,
                          basePenaltyBeforeFloor - totalCoverDiscount - crossFloorCoverPenaltyStrip
                        ) + fightingDefPen
                      );
                      const baseRangedNotesFiltered = isCrossFloorActive
                        ? (tact?.rangedNotes ?? []).filter((n) => !/掩蔽|墙体|跨楼层高打低/.test(n))
                        : tact?.rangedNotes ?? [];
                      const combinedModNotes = [
                        ...baseRangedNotesFiltered,
                        ...extraRangedModNotes,
                      ];
                      const buildAutoRoll = (
                        skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun',
                        rangePenaltyDice: number,
                        rangeLabel: string
                      ) =>
                        targetIsToken
                          ? {
                              skillKey,
                              bonusDice: effectiveRangedBonus,
                              penaltyDice: effectiveRangedPenalty + rangePenaltyDice,
                              concealment: tact?.effectiveConcealment ?? ('none' as const),
                              rangeNote: isCrossFloorActive
                                ? `跨层立体距${effectiveRangedDist ?? 6}格 · ${rangeLabel}`
                                : rangeLabel,
                              modNotes: combinedModNotes,
                            }
                          : undefined;

                      return (
                        <div className="stack-sm">
                          {tact && (
                            <div className="pill-row" style={{ fontSize: 10 }}>
                              <span className="mini-tag">
                                {isCrossFloorActive
                                  ? `立体距离 ${effectiveRangedDist ?? 6} 格`
                                  : `距离 ${tact.base.distanceGrids} 格`}
                                ，射击修正：奖励骰 {effectiveRangedBonus} / 惩罚骰 {effectiveRangedPenalty}
                              </span>
                              {combinedModNotes.length > 0 && (
                                <span className="muted">{combinedModNotes.join('，')}</span>
                              )}
                              {isTotalCover && (
                                <span className="mini-tag red">全掩蔽(不可直接瞄准单体)</span>
                              )}
                            </div>
                          )}
                          <div
                            className="pill-row"
                            style={{
                              fontSize: 10.5,
                              padding: '3px 6px',
                              background: isCrossFloorActive ? '#eef6ff' : '#f4f4f4',
                              border: `1px solid ${isCrossFloorActive ? '#3b82f6' : '#c0c0c0'}`,
                            }}
                          >
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: isCrossFloorActive ? 700 : 400, color: isCrossFloorActive ? '#1d4ed8' : undefined }}>
                              <input
                                type="checkbox"
                                checked={isCrossFloorActive}
                                onChange={(e) => setCrossFloorMode(e.target.checked ? 'on' : 'off')}
                              />
                              {crossFloorInfo?.isCrossFloor
                                ? `跨层射击 (${crossFloorInfo.attackerFloorName}→${crossFloorInfo.targetFloorName})`
                                : '跨层/高低差测距'}
                            </label>
                            {isCrossFloorActive && (
                              <>
                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                  实际格数
                                  <input
                                    type="number"
                                    min={1}
                                    max={60}
                                    value={effectiveRangedDist ?? 6}
                                    onChange={(e) =>
                                      setCrossFloorCustomDist(
                                        Math.max(1, Math.min(60, Number(e.target.value) || 1))
                                      )
                                    }
                                    style={{ width: 44, fontSize: 10.5 }}
                                  />
                                </label>
                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                  <input
                                    type="checkbox"
                                    checked={crossFloorHighBonusActive}
                                    onChange={(e) => setCrossFloorHighBonusOverride(e.target.checked)}
                                  />
                                  高打低(+1 奖励骰)
                                </label>
                              </>
                            )}
                          </div>
                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              fontSize: 11,
                              fontWeight: fightingDefActive ? 700 : 400,
                              color: fightingDefActive ? '#0b5c8a' : undefined,
                            }}
                            data-tip-title="防御式战斗（可配合远程射击）"
                            data-tip="开启后本次射击（含双枪齐射）承受 +1 惩罚骰，但自结算起至你下回合开始获得闪避 +1 奖励骰（仍可反击与借机）。"
                          >
                            <input
                              type="checkbox"
                              checked={fightingDefActive}
                              disabled={targetToken.state.defensiveStance === 'fighting_defensively'}
                              onChange={(e) => setUseFightingDefensively(e.target.checked)}
                            />
                            防御式战斗（本击 +1 惩罚骰，至下回合初闪避 +1 奖励骰）
                          </label>
                          {(rangedCoreActive || rangedSpotterActive) && (
                            <div
                              style={{
                                padding: '4px 6px',
                                background: '#fff3f0',
                                border: '1px solid #c94a4a',
                                fontSize: 10,
                              }}
                            >
                              {rangedCoreActive && (
                                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#9c1d1d' }}>
                                  <input
                                    type="checkbox"
                                    checked={useRangedCoreWeakness}
                                    onChange={(e) => setUseRangedCoreWeakness(e.target.checked)}
                                  />
                                  针对已看破的核心弱点 (+1 奖励骰)
                                </label>
                              )}
                              {rangedCoreWeaknesses.map((w) => (
                                <div key={w.id} style={{ color: '#444', marginTop: 2 }}>
                                  · <b>{w.title}</b>：{w.content}
                                </div>
                              ))}
                              {rangedSpotterActive && (
                                <div style={{ color: '#0b5c8a', fontWeight: 700, marginTop: 2 }}>
                                  [协同] 校射点杀 / 弱点洞察生效：已计入 +1 奖励骰{ignoreNormalCover ? '（已自动抵消普通掩蔽惩罚骰）' : '（无视普通掩蔽）'}
                                </div>
                              )}
                              {rangedDeadeyeActive && (
                                <div style={{ color: '#0b6b2f', marginTop: 2 }}>
                                  [专长] 精准狙击生效：{ignoreNormalCover ? '已自动抵消普通掩蔽 1 个惩罚骰' : '配合弱点看破无视普通掩蔽 1 个惩罚骰'}
                                </div>
                              )}
                            </div>
                          )}
                          <div className="pill-row">
                            {(() => {
                              const hasValidRangedTarget = Boolean(
                                attackTargetId &&
                                  (actionTargetReachBundle.tokenReach[attackTargetId]?.reachable ||
                                    actionTargetReachBundle.destrReach[attackTargetId]?.reachable)
                              );
                              const genericRangeEval = evaluateWeaponRange(null, effectiveRangedDist, {
                                attackerStr: profile?.stats.str,
                                isPointBlank: isPbAct,
                              });
                              const genericDisabled =
                                !hasValidRangedTarget || isTotalCover || !genericRangeEval.inRange;
                              return (
                                <>
                            {carriedFirearms.map((w) => {
                              const ws = targetToken.state.weaponStates[w.id];
                              const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
                              const noAmmo = typeof ammo === 'number' && ammo <= 0;
                              const isJammed = Boolean(ws?.jammed);
                              const isDropped = Boolean(ws?.dropped || ws?.thrown);
                              const ammoTxt = typeof w.maxAmmo === 'number' ? ` [${ammo}/${w.maxAmmo}]` : '';
                              const rangeEval = evaluateWeaponRange(w, effectiveRangedDist, {
                                attackerStr: profile?.stats.str,
                                isPointBlank: isPbAct,
                                hasGrenadier: Boolean(profile?.feats.includes('grenadier')),
                              });
                              const isHeld = isItemHeldInHands(w.id, targetToken.state, profile);
                              const disabledCone = isDropped || !isHeld || noAmmo || isJammed;
                              const disabledSingle = !hasValidRangedTarget || isDropped || !isHeld || noAmmo || isJammed || isTotalCover || !rangeEval.inRange;
                              const disReason = !hasValidRangedTarget
                                ? '当前射程与视野内没有可选的单体目标'
                                : isDropped
                                ? '该武器已掉落/脱手在地图上，需靠近至1格内拾回'
                                : !isHeld
                                ? '该武器当前未持握在手中，请先使用「拔出武器」动作拔出'
                                : noAmmo
                                ? '弹匣已空，请先换弹'
                                : isJammed
                                ? '武器卡壳，请先排障'
                                : isTotalCover
                                ? '目标处于全掩蔽(4/4阻断)，禁止直接选为单体目标'
                                : !rangeEval.inRange
                                ? `超出最大射程：${rangeEval.rangeLabel}`
                                : '';
                              const skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun' =
                                w.category === 'handgun'
                                  ? 'firearms_handgun'
                                  : w.category === 'shotgun' || w.category === 'shotgun_slug'
                                  ? 'firearms_shotgun'
                                  : 'firearms_rifle';

                              if (w.category === 'shotgun') {
                                return (
                                  <div key={w.id} className="pill-row">
                                    <button
                                      type="button"
                                      aria-disabled={disabledCone}
                                      className={`btn-xs ${disabledCone ? 'is-disabled' : 'danger'}`}
                                      data-tip-title={formatTip(HUD_TIPS.weaponShotgunCone.title, { name: w.name })}
                                      data-tip={disabledCone ? disReason : HUD_TIPS.weaponShotgunCone.body}
                                      onClick={() => {
                                        if (disabledCone) return;
                                        void handleStartShotgunCone(w, confirmState.action);
                                      }}
                                    >
                                      {w.name} 锥形({w.damage}){ammoTxt}{confirmState.action.triggersDyingRuptureWarning ? ' [崩裂]' : ''}
                                    </button>
                                    <button
                                      type="button"
                                      aria-disabled={disabledSingle}
                                      className={`btn-xs ${disabledSingle ? 'is-disabled' : 'accent'}`}
                                      data-tip-title={formatTip(HUD_TIPS.weaponShotgunSingle.title, { name: w.name })}
                                      data-tip={disabledSingle ? disReason : `${rangeEval.rangeLabel}｜≤3格全伤 / 4-6格半伤 / 7-15格1/4伤`}
                                      onClick={() => {
                                        if (disabledSingle) return;
                                        const act = confirmState.action;
                                        setConfirmState(null);
                                        void executeStandardOrMoveAction(
                                          act,
                                          act.triggersDyingRuptureWarning,
                                          {
                                            weapon: w,
                                            modeLabel: `远程单体·${rangeEval.rangeLabel}`,
                                            targetName: getSelectedTargetName(),
                                            damageExpr: rangeEval.effectiveDamageExpr,
                                            rollDamage: rollDmgOnAttack,
                                            fightingDefensively: fightingDefActive,
                                            rangedAutoRoll: buildAutoRoll(
                                              skillKey,
                                              rangeEval.rangePenaltyDice,
                                              rangeEval.rangeLabel
                                            ),
                                          }
                                        );
                                      }}
                                    >
                                      {w.name} 单体({rangeEval.inRange ? rangeEval.effectiveDamageExpr : rangeEval.rangeLabel}){ammoTxt}
                                    </button>
                                  </div>
                                );
                              }
                              const wTip =
                                w.category === 'handgun'
                                  ? HUD_TIPS.weaponHandgun
                                  : w.category === 'rifle'
                                  ? HUD_TIPS.weaponRifle
                                  : HUD_TIPS.weaponSlug;
                              return (
                                <button
                                  key={w.id}
                                  type="button"
                                  aria-disabled={disabledSingle}
                                  className={`btn-xs ${disabledSingle ? 'is-disabled' : 'accent'}`}
                                  data-tip-title={formatTip(wTip.title, { name: w.name, damage: w.damage })}
                                  data-tip={disabledSingle ? disReason : `${rangeEval.rangeLabel}｜${formatTip(wTip.body, { name: w.name, damage: w.damage })}`}
                                  onClick={() => {
                                    if (disabledSingle) return;
                                    const act = confirmState.action;
                                    setConfirmState(null);
                                    void executeStandardOrMoveAction(
                                      act,
                                      act.triggersDyingRuptureWarning,
                                      {
                                        weapon: w,
                                        modeLabel: rangeEval.isLongRange ? '远距射击(+1 惩罚骰)' : undefined,
                                        targetName: getSelectedTargetName(),
                                        damageExpr: rangeEval.effectiveDamageExpr,
                                        rollDamage: rollDmgOnAttack,
                                        fightingDefensively: fightingDefActive,
                                        rangedAutoRoll: buildAutoRoll(
                                          skillKey,
                                          rangeEval.rangePenaltyDice,
                                          rangeEval.rangeLabel
                                        ),
                                      }
                                    );
                                  }}
                                >
                                  {w.name} ({w.damage}){ammoTxt}
                                  {isDropped ? ' [已掉落]' : !isHeld ? ' [未拔出]' : !rangeEval.inRange ? ' [超出射程]' : rangeEval.isLongRange ? ' [远距 +1 惩罚骰]' : ''}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              aria-disabled={genericDisabled}
                              className={`btn-xs ${genericDisabled ? 'is-disabled' : ''}`}
                              data-tip-title={HUD_TIPS.weaponGeneric.title}
                              data-tip={
                                !hasValidRangedTarget
                                  ? '当前射程与视野内没有可选的单体目标'
                                  : isTotalCover
                                  ? '目标处于全掩蔽，不可直接瞄准'
                                  : !genericRangeEval.inRange
                                  ? `超出通用射击射程：${genericRangeEval.rangeLabel}`
                                  : HUD_TIPS.weaponGeneric.body
                              }
                              onClick={() => {
                                if (genericDisabled) return;
                                const act = confirmState.action;
                                setConfirmState(null);
                                void executeStandardOrMoveAction(act, act.triggersDyingRuptureWarning, {
                                  weapon: null,
                                  targetName: getSelectedTargetName(),
                                  damageExpr: '1d10',
                                  rollDamage: rollDmgOnAttack,
                                  fightingDefensively: fightingDefActive,
                                  rangedAutoRoll: buildAutoRoll('firearms_handgun', 0, '通用射击'),
                                });
                              }}
                            >
                              通用射击(1d10)
                            </button>
                                </>
                              );
                            })()}
                          </div>
                          {(dualWieldGuns || oneHandedFirearms.length >= 2) && (() => {
                            const dualAct = computed?.actions.find((a) => a.id === 'dual_pistols_volley');
                            const hasPair = Boolean(dualWieldGuns);
                            const pGun = dualWieldGuns?.primary;
                            const sGun = dualWieldGuns?.secondary;
                            const rangeP = pGun
                              ? evaluateWeaponRange(pGun, effectiveRangedDist, {
                                  attackerStr: profile?.stats.str,
                                  isPointBlank: isPbAct,
                                })
                              : null;
                            const rangeS = sGun
                              ? evaluateWeaponRange(sGun, effectiveRangedDist, {
                                  attackerStr: profile?.stats.str,
                                  isPointBlank: isPbAct,
                                })
                              : null;
                            const pWs = pGun ? targetToken.state.weaponStates[pGun.id] : undefined;
                            const sWs = sGun ? targetToken.state.weaponStates[sGun.id] : undefined;
                            const pAmmo = pGun
                              ? typeof pWs?.ammo === 'number'
                                ? pWs.ammo
                                : pGun.maxAmmo
                              : undefined;
                            const sAmmo = sGun
                              ? typeof sWs?.ammo === 'number'
                                ? sWs.ammo
                                : sGun.maxAmmo
                              : undefined;
                            const outOfRange = Boolean(
                              (rangeP && !rangeP.inRange) || (rangeS && !rangeS.inRange)
                            );
                            const hasValidDualTarget = Boolean(
                              attackTargetId &&
                                (actionTargetReachBundle.tokenReach[attackTargetId]?.reachable ||
                                  actionTargetReachBundle.destrReach[attackTargetId]?.reachable)
                            );
                            const disabledDual =
                              !hasValidDualTarget ||
                              !hasPair ||
                              !dualAct?.enabled ||
                              !dualWieldLoaded ||
                              isTotalCover ||
                              outOfRange ||
                              busy;
                            const dualReason = !hasValidDualTarget
                              ? '当前射程与视野内没有可选的单体目标'
                              : !hasPair
                              ? '需左右手各持一把不同的单手火器（请先用「拔出武器」双持手枪）'
                              : !dualAct?.enabled
                              ? dualAct?.disabledReason ?? '双枪齐射需整轮动作（本轮标准与移动均未消耗）'
                              : !dualWieldLoaded
                              ? '双枪中至少有一把弹药耗尽或卡壳，请先换弹/排障'
                              : isTotalCover
                              ? '目标处于全掩蔽(4/4阻断)，禁止直接射击'
                              : outOfRange
                              ? '至少有一把手枪超出最大射程'
                              : `消耗整轮动作：主手【${pGun?.name}】常规射击 + 副手【${sGun?.name}】(+1 惩罚骰)齐射目标`;
                            return (
                              <div className="pill-row" style={{ marginTop: 2 }}>
                                <button
                                  type="button"
                                  aria-disabled={disabledDual}
                                  className={`btn-xs ${disabledDual ? 'is-disabled' : 'danger'}`}
                                  data-tip-title="双枪齐射"
                                  data-tip-badge="整轮动作"
                                  data-tip-slot="full_round"
                                  data-tip={dualReason}
                                  onClick={() => {
                                    if (disabledDual || !dualWieldGuns || !dualAct || !rangeP || !rangeS) return;
                                    void handleExecuteDualPistolsVolley({
                                      primary: dualWieldGuns.primary,
                                      secondary: dualWieldGuns.secondary,
                                      action: dualAct,
                                      targetName: getSelectedTargetName(),
                                      rangePrimary: rangeP,
                                      rangeSecondary: rangeS,
                                      baseBonusDice: effectiveRangedBonus,
                                      basePenaltyDice: effectiveRangedPenalty,
                                      concealment: tact?.effectiveConcealment ?? 'none',
                                      modNotes: combinedModNotes,
                                      fightingDefensively: fightingDefActive,
                                    });
                                  }}
                                >
                                  {hasPair && pGun && sGun
                                    ? `双枪齐射(整轮)：右[${pGun.name}${typeof pGun.maxAmmo === 'number' ? ` ${pAmmo}/${pGun.maxAmmo}` : ''}] + 左[${sGun.name}${typeof sGun.maxAmmo === 'number' ? ` ${sAmmo}/${sGun.maxAmmo}` : ''}](+1 惩罚骰)`
                                    : '双枪齐射(整轮) [需左右手双持手枪]'}
                                </button>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}

                    {confirmState.type === 'suppressive_pick' && (() => {
                      const hasValidSupTarget = Boolean(
                        attackTargetId && actionTargetReachBundle.tokenReach[attackTargetId]?.reachable
                      );
                      const suppressGun =
                        carriedFirearms.find((w) => isItemHeldInHands(w.id, targetToken.state, profile)) ??
                        carriedFirearms[0];
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <div className="form-row">
                              <label>压制目标</label>
                              <select
                                value={attackTargetId}
                                onChange={(e) => setAttackTargetId(e.target.value)}
                                style={{ maxWidth: 195 }}
                              >
                                {!hasValidSupTarget && (
                                  <option value="" disabled>
                                    （射程与视野内无可选目标）
                                  </option>
                                )}
                                {attackableTargets.map((t) => {
                                  const reach = actionTargetReachBundle.tokenReach[t.id];
                                  return (
                                    <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                                      {t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name}
                                      {reach?.tagText ?? ''}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>
                          <div className="pill-row">
                            <button
                              type="button"
                              disabled={!hasValidSupTarget || busy}
                              className={`btn-xs ${hasValidSupTarget ? 'accent' : 'is-disabled'}`}
                              onClick={() => {
                                if (!hasValidSupTarget) return;
                                const act = confirmState.action;
                                setConfirmState(null);
                                void executeStandardOrMoveAction(act, act.triggersDyingRuptureWarning);
                              }}
                            >
                              确认火力压制{suppressGun ? `【${suppressGun.name}】` : ''}（消耗 2 发弹药）
                            </button>
                            <span className="muted" style={{ fontSize: 10 }}>
                              自动令目标陷入【受压制】1 轮（禁 5 尺快步，还击承受惩罚骰）
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                    {confirmState.type === 'stealth_pick' && (
                      <>
                        <span>
                          <b>潜行隐匿</b>（移动动作{confirmState.action.canUseHalfMoveBonus ? ' · 可半速留余免费附带' : ''}，技能{' '}
                          {profile?.skills.stealth ?? 20}）：成功后进入【偷袭就绪】
                        </span>
                        <div className="pill-row">
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                            <input
                              type="radio"
                              name="stealth_pace"
                              checked={stealthPace === 'half'}
                              onChange={() => setStealthPace('half')}
                            />
                            半速隐匿（常规）
                          </label>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                            <input
                              type="radio"
                              name="stealth_pace"
                              checked={stealthPace === 'full'}
                              onChange={() => setStealthPace('full')}
                            />
                            全速潜行（+1 惩罚骰）
                          </label>
                          <span style={{ fontSize: 11 }}>
                            奖励骰:
                            <select
                              value={stealthBonus}
                              onChange={(e) => setStealthBonus(Number(e.target.value))}
                              style={{ marginLeft: 3 }}
                            >
                              <option value={0}>0</option>
                              <option value={1}>+1</option>
                              <option value={2}>+2</option>
                            </select>
                          </span>
                          <span style={{ fontSize: 11 }}>
                            额外惩罚骰:
                            <select
                              value={stealthPenalty}
                              onChange={(e) => setStealthPenalty(Number(e.target.value))}
                              style={{ marginLeft: 3 }}
                            >
                              <option value={0}>0</option>
                              <option value={1}>+1</option>
                              <option value={2}>+2</option>
                            </select>
                          </span>
                          <button
                            type="button"
                            className="btn-xs accent"
                            disabled={busy}
                            onClick={() => void handleExecuteStealth(confirmState.action)}
                          >
                            掷潜行检定
                          </button>
                          <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                            取消
                          </button>
                        </div>
                      </>
                    )}
                    {confirmState.type === 'dying_rupture' && (
                      <>
                        <span>
                          0 HP 濒死强行执行标准动作将引发伤口崩裂（无甲扣 1 血 + 触发第{' '}
                          {targetToken.state.dyingCheckCount + 1} 次 CON 濒死检定）！
                        </span>
                        <div className="pill-row">
                          <button
                            type="button"
                            className="btn-xs danger"
                            onClick={() => {
                              const act = confirmState.action;
                              setConfirmState(null);
                              void executeStandardOrMoveAction(act, true);
                            }}
                          >
                            确认强行执行
                          </button>
                          <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                            取消
                          </button>
                        </div>
                      </>
                    )}
                    {confirmState.type === 'reaction_outcome' && (
                      <>
                        <span>
                          反应动作【{ACTION_DEF_MAP.get(confirmState.action.id)?.shortLabel}】结算（本次惩罚骰 +
                          {computed.limits.nextReactionPenaltyDice}）：
                        </span>
                        <div className="pill-row">
                          <button
                            type="button"
                            className="btn-xs danger"
                            onClick={() => {
                              setConfirmState(null);
                              void openExtensionModal('opposed_roll', {
                                attackerId: attackTargetId,
                                defenderId: targetToken.id,
                                kind: 'melee_attack',
                              });
                            }}
                          >
                            自动对抗掷骰窗
                          </button>
                          <button
                            type="button"
                            className="btn-xs accent"
                            onClick={() => void handleResolveReaction(true)}
                          >
                            检定成功
                          </button>
                          <button
                            type="button"
                            className="btn-xs danger"
                            onClick={() => void handleResolveReaction(false)}
                          >
                            失败(进措手不及)
                          </button>
                          <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                            取消
                          </button>
                        </div>
                      </>
                    )}
                    {confirmState.type === 'paris_choice' && (
                      <>
                        <span>【去巴黎】承受 +1d10 压力，立刻获得 1 个额外动作（下轮只能半速移动）：</span>
                        <div className="pill-row">
                          <button
                            type="button"
                            className="btn-xs accent"
                            onClick={() => void handleResolveParis('standard')}
                          >
                            +1 标准动作
                          </button>
                          <button
                            type="button"
                            className="btn-xs accent"
                            onClick={() => void handleResolveParis('move')}
                          >
                            +1 移动动作
                          </button>
                          <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                            取消
                          </button>
                        </div>
                      </>
                    )}
                    {confirmState.type === 'monster_weapon_pick' && (() => {
                      const mw = confirmState.weapon;
                      const mAct = confirmState.action;
                      const mwSpec = inferMonsterAbilitySpec(mw, profile);
                      const isChargeAbility = Boolean(mwSpec?.isChargeAttack) || mAct.id === 'charge';
                      const rangeGrids = Math.max(1, mw.baseRangeGrids || 1);
                      const maxChargeGrids = (computed?.limits.baseFullMove ?? 6) * 2;
                      const effectiveMaxDist = isChargeAbility ? maxChargeGrids + rangeGrids : rangeGrids;
                      const isAoeSuggested =
                        !isChargeAbility &&
                        (Boolean(mwSpec?.preferAoe) ||
                          /震荡|冲击|横扫|范围|波|吐息|喷|AOE|抛炭|热炭/i.test(
                            `${mw.name} ${mw.notes ?? ''}`
                          ));
                      const spawnFireOnAoe = Boolean(mwSpec?.onResolveSpawnFire);
                      const opposingTargets = attackableTargets.filter(
                        (t) => t.state.faction !== targetToken.state.faction
                      );
                      const effectiveTargetId =
                        attackTargetId && actionTargetReachBundle.tokenReach[attackTargetId]?.reachable
                          ? attackTargetId
                          : '';
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <span>
                              <strong>
                                {isChargeAbility ? '[怪物冲锋招式]' : '[怪物招式]'} {mw.name}
                              </strong>{' '}
                              ({mw.damage}，
                              {isChargeAbility
                                ? `整轮直线冲锋 ≤${effectiveMaxDist}格`
                                : `触及/范围 ${rangeGrids}格`}
                              {mwSpec?.shortBadge ? `，${mwSpec.shortBadge}` : ''})
                            </span>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>
                          {mwSpec?.summary && (
                            <div className="muted" style={{ fontSize: 10 }}>
                              自动特效：{mwSpec.summary}
                            </div>
                          )}
                          <div className="form-row" style={{ flexWrap: 'wrap' }}>
                            <label>目标</label>
                            <select
                              value={effectiveTargetId}
                              onChange={(e) => setAttackTargetId(e.target.value)}
                              style={{ maxWidth: 195 }}
                            >
                              {!effectiveTargetId && (
                                <option value="" disabled>
                                  （招式范围内无可选目标）
                                </option>
                              )}
                              {attackableTargets.map((t) => {
                                const reach = actionTargetReachBundle.tokenReach[t.id];
                                const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                                return (
                                  <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                                    {n}{reach?.tagText ?? ''}
                                  </option>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              className={`btn-xs ${effectiveTargetId ? 'accent' : 'is-disabled'}`}
                              disabled={!effectiveTargetId || busy}
                              onClick={() => {
                                if (!effectiveTargetId) return;
                                setAttackTargetId(effectiveTargetId);
                                void openAttackReactionModal(mAct, {
                                  kind: isChargeAbility ? 'charge_attack' : 'melee_attack',
                                  weaponName: mw.name,
                                  weaponId: mw.id,
                                  damageExpr: mw.damage,
                                  overrideTargetId: effectiveTargetId,
                                }).then((opened) => {
                                  if (!opened) {
                                    setConfirmState(null);
                                    void executeStandardOrMoveAction(
                                      mAct,
                                      mAct.triggersDyingRuptureWarning,
                                      {
                                        weapon: mw,
                                        targetName: getSelectedTargetName(),
                                        damageExpr: mw.damage,
                                        rollDamage: rollDmgOnAttack,
                                      }
                                    );
                                  }
                                });
                              }}
                            >
                              {isChargeAbility
                                ? `发起直线冲锋撞击 (${mw.damage}，+1 奖励骰)`
                                : `发起单体对抗 (${mw.damage})`}
                            </button>
                            {!isChargeAbility && (
                            <button
                              type="button"
                              className={`btn-xs ${isAoeSuggested ? 'danger' : ''}`}
                              disabled={busy}
                              onClick={() => {
                                const blockingWalls = sceneEnv.walls.filter(
                                  (wall) => wall.kind === 'solid' || wall.kind === 'door_closed'
                                );
                                const inRangeIds = opposingTargets
                                  .filter((t) => {
                                    const d = tacticalGeoBundle.tokenDistMap[t.id];
                                    if (typeof d !== 'number' || d > Math.max(2, rangeGrids)) {
                                      return false;
                                    }
                                    return !blockingWalls.some((wall) =>
                                      segmentIntersectsWall(targetToken.position, t.position, wall)
                                    );
                                  })
                                  .map((t) => t.id);
                                const aoeTargets = inRangeIds.length > 0
                                  ? inRangeIds
                                  : effectiveTargetId
                                  ? [effectiveTargetId]
                                  : [];
                                setConfirmState(null);
                                void (async () => {
                                  const nextTurn = consumeActionInTurn(targetToken.state.turn, mAct);
                                  nextTurn.turnRecords = [
                                    ...(nextTurn.turnRecords ?? []),
                                    `${mw.name}(范围AOE)`,
                                  ];
                                  await commitTokenUpdate(
                                    { ...targetToken.state, turn: nextTurn },
                                    `${roundPrefix}${displayName} 发动范围招式【${mw.name}】`,
                                    `已弹出范围闪避结算窗口（基础伤害 ${mw.damage}，抓取 ${aoeTargets.length} 名目标）`,
                                    'turn'
                                  );
                                  const aoeEventId = `aoe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                                  const aoeParams: Record<string, string> = {
                                    targets: aoeTargets.join(','),
                                    source: `${displayName}·${mw.name}`,
                                    damage: mw.damage || '2d6',
                                    shooterId: targetToken.id,
                                    eventId: aoeEventId,
                                    ...(spawnFireOnAoe ? { spawnFire: '1' } : {}),
                                    ...(mwSpec?.sfxSlot ? { sfxSlot: mwSpec.sfxSlot } : {}),
                                  };
                                  const myId = await OBR.player.getId().catch(() => '');
                                  void emitCrossIframeEvent({
                                    type: 'OPEN_AOE_MODAL',
                                    eventId: aoeEventId,
                                    params: aoeParams,
                                    senderId: myId,
                                  }).catch(() => {});
                                  await openExtensionModal('aoe_dodge', aoeParams);
                                })();
                              }}
                            >
                              {spawnFireOnAoe
                                ? `范围闪避 + 留燃烧火海 (${mw.damage})`
                                : `范围闪避 / AOE (${mw.damage})`}
                            </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    {confirmState.type === 'monster_red_circle_pick' && (() => {
                      const pcTargets = Object.values(sceneTokens)
                        .filter((t) => t.id !== targetToken.id && t.state.faction === 'pc')
                        .sort((a, b) => {
                          const da = tacticalGeoBundle.tokenDistMap[a.id] ?? 99;
                          const db = tacticalGeoBundle.tokenDistMap[b.id] ?? 99;
                          return da - db;
                        });
                      return (
                        <div className="stack-sm">
                          <div className="form-row" style={{ justifyContent: 'space-between' }}>
                            <span>
                              <strong>[仇恨锁定]</strong> 选择调查员施加/解除【{displayName}】的仇恨锁定
                            </span>
                            <button type="button" className="btn-xs" onClick={() => setConfirmState(null)}>
                              返回
                            </button>
                          </div>
                          {pcTargets.length === 0 ? (
                            <span className="muted">场景中暂无已绑定的调查员棋子。</span>
                          ) : (
                            <div className="pill-row">
                              {pcTargets.map((pc) => {
                                const pcProf = roster.characters[pc.state.charId];
                                const pcName = pc.state.customName ?? pcProf?.name ?? pc.name;
                                const reach = actionTargetReachBundle.redCircleReach[pc.id];
                                const canLockPc = Boolean(reach?.reachable);
                                const locked = Boolean(pc.state.redCircle?.active);
                                return (
                                  <div key={pc.id} className="pill-row">
                                    <button
                                      type="button"
                                      className={`btn-xs ${!canLockPc ? 'is-disabled' : locked ? '' : 'danger'}`}
                                      disabled={busy || !canLockPc}
                                      onClick={() => {
                                        if (!canLockPc) return;
                                        setConfirmState(null);
                                        void (async () => {
                                          const lockNonce = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                                          await writeTokenCombat(pc.id, (prev) =>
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
                                          await sendBroadcast({
                                            type: 'PROMPT_RED_CIRCLE',
                                            targetTokenId: pc.id,
                                            lockerTokenId: targetToken.id,
                                            lockNonce,
                                          });
                                          await openExtensionModal('red_circle', {
                                            tokenId: pc.id,
                                            lockerTokenId: targetToken.id,
                                            lockNonce,
                                          });
                                        })();
                                      }}
                                    >
                                      {locked ? `重判:${pcName}` : `锁定:${pcName}`}
                                      {reach?.tagText ?? ''}
                                    </button>
                                    {locked && (
                                      <button
                                        type="button"
                                        className="btn-xs"
                                        disabled={busy}
                                        onClick={() => {
                                          void (async () => {
                                            const cleared = clearRedCircleFromToken(pc.state);
                                            await writeTokenCombat(pc.id, () => cleared);
                                            await syncTokenHud(pc.id, cleared, {
                                              profile: pcProf,
                                              combatRound: combat.round,
                                            });
                                            await broadcastLog(
                                              'red_circle',
                                              `${pcName} 仇恨锁定解除`,
                                              `已解除来自【${displayName}】的仇恨锁定`
                                            );
                                          })();
                                        }}
                                      >
                                        解锁
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <>
                    <div className="hotbar-tabs">
                      {(
                        [
                          ['common', '常用'],
                          ['standard', '标准'],
                          ['move', '移动'],
                          ['full_round', '整轮'],
                          ['reaction', '反应'],
                          ['free', '自由'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          className={`btn-xs ${hotbarTab === k ? 'accent' : ''}`}
                          data-tip-title={HUD_TIPS.hotbarTabs[k].title}
                          data-tip={HUD_TIPS.hotbarTabs[k].body}
                          onClick={() => setHotbarTab(k)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="hotbar-grid">
                      {isMonsterActor &&
                        (hotbarTab === 'common' || hotbarTab === 'standard' || hotbarTab === 'full_round') &&
                        monsterSignatureWeapons.map((w) => {
                          const ws = targetToken.state.weaponStates[w.id];
                          const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
                          const noAmmo = typeof ammo === 'number' && ammo <= 0;
                          const isJammed = Boolean(ws?.jammed);
                          const isCone = w.category === 'shotgun';
                          const isGun = isFirearmWeapon(w);
                          const wSpec = inferMonsterAbilitySpec(w, profile);
                          const isChargeAbility = Boolean(wSpec?.isChargeAttack);
                          if (hotbarTab === 'standard' && isChargeAbility) return null;
                          if (hotbarTab === 'full_round' && !isChargeAbility) return null;
                          const isSpecialAbilityModal = Boolean(
                            wSpec &&
                              (wSpec.kind === 'pow_stress_wave' ||
                                wSpec.kind === 'awaken_props' ||
                                wSpec.kind === 'overload_buff' ||
                                wSpec.kind === 'self_status')
                          );
                          const boundActionMeta = isChargeAbility
                            ? monsterChargeActionMeta
                            : monsterStdActionMeta;
                          const actionOpen = Boolean(boundActionMeta?.enabled);
                          const isDisabled = !actionOpen || busy || (isGun && (noAmmo || isJammed));
                          const badgeTxt = formatMonsterWeaponBadge(w, wSpec, ammo);
                          const tipBody = isSpecialAbilityModal && wSpec?.summary
                            ? `怪物特殊招式（自动结算窗）：${wSpec.summary}`
                            : isCone
                            ? `怪物专属锥形攻击（${w.damage}）：消耗 1 标准动作，点击后在地图绘制 15 尺扇形触发范围闪避。`
                            : isChargeAbility && wSpec?.summary
                            ? `怪物专属整轮冲锋（${w.damage}，至多 2×全速直线冲锋）：${wSpec.summary}`
                            : wSpec?.summary
                            ? `怪物专属招式（${w.damage}，触及 ${w.baseRangeGrids || 1} 格）：${wSpec.summary}`
                            : `怪物专属招式（${w.damage}，触及 ${w.baseRangeGrids || 1} 格）：消耗 1 标准动作，可发起单体对抗或范围闪避 AOE。`;
                          return (
                            <button
                              key={`m_wpn_${w.id}`}
                              type="button"
                              aria-disabled={isDisabled}
                              className={`act-btn ${isChargeAbility ? 'slot-full_round' : 'slot-standard'} ${isDisabled ? 'is-disabled' : ''}`}
                              style={
                                !isDisabled
                                  ? {
                                      borderColor: isSpecialAbilityModal
                                        ? '#7e22ce'
                                        : isChargeAbility
                                        ? '#b45309'
                                        : '#800000',
                                    }
                                  : undefined
                              }
                              data-tip-title={`怪物招式：${w.name}`}
                              data-tip-badge={isChargeAbility ? '整轮动作' : '标准动作'}
                              data-tip-slot={isChargeAbility ? 'full_round' : 'standard'}
                              data-tip={tipBody}
                              data-tip-warn={
                                isDisabled
                                  ? noAmmo
                                    ? '充能或弹药已耗尽，请先换弹或重置'
                                    : isJammed
                                    ? '机构故障，请先排障'
                                    : boundActionMeta?.disabledReason ??
                                      (isChargeAbility ? '整轮冲锋动作不可用' : '标准动作不可用')
                                  : undefined
                              }
                              onClick={() => {
                                if (isDisabled || !boundActionMeta) {
                                  void playSfx('ui_error');
                                  return;
                                }
                                void playSfx('ui_click');
                                if (isSpecialAbilityModal) {
                                  const evId = `mab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                                  setConfirmState(null);
                                  void OBR.player
                                    .getId()
                                    .catch(() => '')
                                    .then((senderId) =>
                                      emitCrossIframeEvent({
                                        type: 'OPEN_MONSTER_ABILITY_MODAL',
                                        eventId: evId,
                                        casterId: targetToken.id,
                                        weaponId: w.id,
                                        targetId: attackTargetId || '',
                                        senderId,
                                      }).catch(() => {})
                                    );
                                  void openExtensionModal('monster_ability', {
                                    casterId: targetToken.id,
                                    weaponId: w.id,
                                    targetId: attackTargetId || '',
                                    eventId: evId,
                                  });
                                } else if (isCone) {
                                  void handleStartShotgunCone(w);
                                } else if (isGun) {
                                  const rAct =
                                    computed?.actions.find((a) => a.id === 'ranged_shot') ??
                                    boundActionMeta;
                                  setConfirmState({ type: 'ranged_weapon_pick', action: rAct });
                                } else {
                                  setConfirmState({
                                    type: 'monster_weapon_pick',
                                    weapon: w,
                                    action: boundActionMeta,
                                  });
                                }
                              }}
                            >
                              <span className="act-label">{w.name}</span>
                              <span className="surplus-dot">{badgeTxt}</span>
                            </button>
                          );
                        })}

                      {canUseRedCircle &&
                        (hotbarTab === 'common' || hotbarTab === 'standard' || hotbarTab === 'free') && (
                          <button
                            key="m_red_circle"
                            type="button"
                            aria-disabled={busy}
                            className={`act-btn slot-reaction ${busy ? 'is-disabled' : ''}`}
                            style={!busy ? { borderColor: '#990000' } : undefined}
                            data-tip-title="仇恨锁定"
                            data-tip-badge="怪物机制"
                            data-tip-slot="reaction"
                            data-tip-flavor="将充满敌意的注视牢牢钉在目标身上。"
                            data-tip="向指定调查员施加或解除仇恨锁定，并立即弹出意志现实检定与压力结算。"
                            onClick={() => {
                              if (busy) return;
                              void playSfx('ui_click');
                              setConfirmState({ type: 'monster_red_circle_pick' });
                            }}
                          >
                            <span className="act-label">仇恨锁定</span>
                            <span className="aoo-dot">锁定</span>
                          </button>
                        )}

                      {canUseRedCircle &&
                        isGm &&
                        (hotbarTab === 'common' || hotbarTab === 'standard' || hotbarTab === 'free') && (
                          <button
                            key="m_aggro_check"
                            type="button"
                            aria-disabled={busy}
                            className={`act-btn slot-free ${busy ? 'is-disabled' : ''}`}
                            style={!busy ? { borderColor: '#7c2d12' } : undefined}
                            data-tip-title="仇恨研判"
                            data-tip-badge="怪物机制"
                            data-tip-slot="free"
                            data-tip-flavor="审视场上最刺眼的威胁，决定下一个目标。"
                            data-tip="打开仇恨研判窗口，查看各目标的伤害、声光与站位，决定维持或切换仇恨锁定目标。"
                            onClick={() => {
                              if (busy) return;
                              void playSfx('ui_click');
                              void (async () => {
                                await patchSceneCombat((latestCombat) => {
                                  const baseCombat =
                                    latestCombat.entries.length > 0 || latestCombat.active
                                      ? latestCombat
                                      : combat;
                                  const sinceTs =
                                    baseCombat.aggroCheckSetup?.monsterTokenId === targetToken.id
                                      ? baseCombat.aggroCheckSetup.sinceTs
                                      : baseCombat.aggroCursorByMonster?.[targetToken.id] ?? 0;
                                  return {
                                    ...baseCombat,
                                    aggroCheckSetup: {
                                      active: true,
                                      monsterTokenId: targetToken.id,
                                      monsterCharId: targetToken.state.charId,
                                      monsterName: displayName,
                                      round: baseCombat.round,
                                      sinceTs,
                                    },
                                  };
                                });
                                try {
                                  const myId = await OBR.player.getId();
                                  await emitCrossIframeEvent({
                                    type: 'OPEN_AGGRO_MODAL',
                                    eventId: `agg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                                    monsterTokenId: targetToken.id,
                                    senderId: myId,
                                  });
                                } catch {
                                  // ignore
                                }
                                await openExtensionModal('aggro_check', {
                                  monsterTokenId: targetToken.id,
                                });
                              })();
                            }}
                          >
                            <span className="act-label">仇恨研判</span>
                            <span className="surplus-dot">研判</span>
                          </button>
                        )}

                      {!isMonsterActor &&
                        profile?.kind !== 'animal' &&
                        targetToken &&
                        profile &&
                        (hotbarTab === 'common' || hotbarTab === 'free' || hotbarTab === 'move' || hotbarTab === 'standard') && (() => {
                          const invList = profile.inventory ?? [];
                          const litCount = invList.filter((x) => x.lightSpec?.lit).length;
                          return (
                            <button
                              key="pc_inventory_modal"
                              type="button"
                              className="act-btn slot-free"
                              style={litCount > 0 ? { borderColor: '#b45309' } : undefined}
                              data-tip-title="随身物品栏"
                              data-tip-badge="自由动作"
                              data-tip-slot="free"
                              data-tip-flavor="翻看身上的装备、光源与备弹，或与同伴交接物品。"
                              data-tip="查看随身与背包道具、开关光源、管理枪械备弹、向同伴递交或抛递物品、扔到脚下及拾取附近掉落物。"
                              data-tip-meta="支持跨回合操作"
                              onClick={() => {
                                void playSfx('ui_click');
                                void openExtensionModal('inventory', { tokenId: targetToken.id });
                              }}
                            >
                              <span className="act-label">物品栏</span>
                              <span className="surplus-dot">
                                {litCount > 0 ? `亮灯${litCount}` : `${invList.length}件`}
                              </span>
                            </button>
                          );
                        })()}

                      {!isMonsterActor &&
                        targetToken &&
                        profile &&
                        (hotbarTab === 'common' || hotbarTab === 'free') && (() => {
                          const lightItems = (profile.inventory ?? []).filter((x) => Boolean(x.lightSpec));
                          if (lightItems.length === 0) return null;
                          const primary = lightItems.find((x) => x.lightSpec?.lit) ?? lightItems[0];
                          const isLitNow = Boolean(primary.lightSpec?.lit);
                          return (
                            <button
                              key="pc_quick_light_toggle"
                              type="button"
                              aria-disabled={busy}
                              className={`act-btn slot-free ${busy ? 'is-disabled' : ''}`}
                              style={isLitNow ? { borderColor: '#d97706', background: '#fffbeb' } : undefined}
                              data-tip-title={`光源开关：${primary.name}`}
                              data-tip-badge="自由动作"
                              data-tip-slot="free"
                              data-tip-flavor={isLitNow ? '熄灭手边光源，隐入暗处。' : '点亮光源，驱散周围黑暗。'}
                              data-tip={`一键${isLitNow ? '关闭' : '点亮'}【${primary.name}】（${formatLightSpecShort(primary.lightSpec)}），自动同步地图光圈与隐蔽失手率。`}
                              data-tip-meta="支持跨回合操作"
                              onClick={() => {
                                if (busy) return;
                                void playSfx('ui_click');
                                void (async () => {
                                  const nextLit = !isLitNow;
                                  let nextStatePatch: TokenCombatMetadata | null = null;
                                  let autoWearHead = false;
                                  let costText = '自由动作';
                                  if (nextLit) {
                                    const plan = planLightActivation({
                                      item: primary,
                                      profile,
                                      state: targetToken.state,
                                      combatActive: combat.active,
                                      isOffTurn: isOffTurnPlMode,
                                      isGm,
                                      limits: computed?.limits,
                                    });
                                    if (!plan.allowed) {
                                      await broadcastLog(
                                        'system',
                                        `${displayName} 无法开启【${primary.name}】`,
                                        plan.reason ?? '双手已满或本轮行动槽不足'
                                      );
                                      return;
                                    }
                                    autoWearHead = Boolean(plan.autoWearHead);
                                    if (plan.costKind === 'move') costText = '移动动作掏出并点亮';
                                    else if (plan.costKind === 'half_move_surplus') costText = '半速留余顺带掏出并点亮';
                                    else if (plan.costKind === 'paris_move') costText = '去巴黎额外移动掏出并点亮';

                                    if (plan.targetHand || plan.costKind !== 'free') {
                                      const curHands = getEffectiveHands(targetToken.state, profile);
                                      const nextHands = plan.targetHand
                                        ? equipItemToHand(curHands, primary.id, false, plan.targetHand)
                                        : curHands;
                                      nextStatePatch = {
                                        ...targetToken.state,
                                        equippedHands: { ...nextHands, initialized: true },
                                        turn: applyLightCostToTurn(targetToken.state.turn, plan.costKind, primary.name),
                                      };
                                    }
                                  }

                                  const updated = await updateCharacterInRoomRoster(profile.id, (prev) => ({
                                    ...prev,
                                    ...(autoWearHead
                                      ? { equippedGear: { head: primary.id, torso: prev.equippedGear?.torso ?? null } }
                                      : {}),
                                    inventory: (prev.inventory ?? []).map((x) =>
                                      x.id === primary.id && x.lightSpec
                                        ? { ...x, lightSpec: { ...x.lightSpec, lit: nextLit } }
                                        : x
                                    ),
                                  }));
                                  if (nextStatePatch) {
                                    await commitTokenUpdate(
                                      nextStatePatch,
                                      `${roundPrefix}${displayName} ${nextLit ? '点亮' : '关闭'}【${primary.name}】（${costText}）`,
                                      `照明范围：${formatLightSpecShort(primary.lightSpec)} · 当前持械：${formatHandsSummary(nextStatePatch, updated ?? profile)}`,
                                      'turn'
                                    );
                                  } else {
                                    await broadcastLog(
                                      'system',
                                      `${displayName} ${nextLit ? '点亮' : '关闭'}【${primary.name}】（${costText}）`,
                                      nextLit
                                        ? `照明范围：${formatLightSpecShort(primary.lightSpec)}`
                                        : '已熄灭该光源'
                                    );
                                  }
                                  if (updated) {
                                    await syncOwnerLightOverlays({
                                      ownerItemId: targetToken.id,
                                      ownerPos: targetToken.position,
                                      ownerRotation: targetToken.rotation ?? 0,
                                      dpi: gridDpi || 150,
                                      litItems: (updated.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
                                    });
                                  }
                                  if (nextLit && combat.active && targetToken.state.faction === 'pc') {
                                    void recordAggroEvent({
                                      actorTokenId: targetToken.id,
                                      actorName: displayName,
                                      kind: 'sound_light',
                                      amount: primary.lightSpec?.isStrongLight ? 2 : 1,
                                      summary: `开启光源【${primary.name}】`,
                                    });
                                  }
                                })();
                              }}
                            >
                              <span className="act-label">{isLitNow ? '关灯' : '开灯'}</span>
                              <span className="surplus-dot">
                                {primary.name.slice(0, 4)}
                              </span>
                            </button>
                          );
                        })()}

                      {visibleActions.map((act) => {
                        const def = ACTION_DEF_MAP.get(act.id);
                        if (!def) return null;
                        const offTurnBlocked = Boolean(
                          isOffTurnPlMode &&
                            combat.active &&
                            act.slot !== 'reaction' &&
                            !def.allowOffTurn
                        );
                        const isDisabled = !act.enabled || busy || offTurnBlocked;
                        const tip = getActionTooltip({
                          id: act.id,
                          label: def.label,
                          shortLabel: def.shortLabel,
                          slot: act.slot,
                          provokesAoO: act.provokesAoO,
                          canUseHalfMoveBonus: act.canUseHalfMoveBonus,
                          triggersDyingRuptureWarning: act.triggersDyingRuptureWarning,
                          disabledReason: offTurnBlocked
                            ? `当前为【${activeTurnName}】的回合，跨回合仅限自由动作（说话/卧倒/孤注一掷）、反应动作与物品栏`
                            : act.enabled
                            ? undefined
                            : act.disabledReason ?? '本回合动作已用完或状态受限',
                        });
                        return (
                          <button
                            key={act.id}
                            type="button"
                            aria-disabled={isDisabled}
                            className={`act-btn slot-${act.slot} ${isDisabled ? 'is-disabled' : ''} ${act.triggersDyingRuptureWarning ? 'rupture-warn' : ''}`}
                            data-tip-title={tip.title}
                            data-tip-badge={tip.badge}
                            data-tip-slot={tip.slot}
                            data-tip-flavor={tip.flavor}
                            data-tip={tip.body}
                            data-tip-meta={tip.meta}
                            data-tip-warn={tip.warn}
                            onClick={() => {
                              if (isDisabled) {
                                void playSfx('ui_error');
                              } else {
                                const hasOwnDirectSfx =
                                  act.id === 'reload_weapon' ||
                                  act.id === 'unjam_weapon' ||
                                  act.id === 'quick_reload_free' ||
                                  act.id === 'open_close_door' ||
                                  act.id === 'pickup_item' ||
                                  act.id === 'animal_drop_item' ||
                                  act.id === 'first_aid' ||
                                  act.id === 'psychoanalysis' ||
                                  act.id === 'self_breathe_pow' ||
                                  act.id === 'hunt_breathe_move' ||
                                  act.id === 'comic_relief_act' ||
                                  act.id === 'suppressive_fire_act' ||
                                  act.id === 'total_defense' ||
                                  act.id === 'spot_hidden_act' ||
                                  act.id === 'listen_act' ||
                                  act.id === 'battlefield_recon_move' ||
                                  act.id === 'weakness_analyze' ||
                                  act.id === 'play_dead_free' ||
                                  act.id === 'desperate_gamble_free' ||
                                  act.id === 'self_harm_free' ||
                                  act.id === 'fly_toggle_act' ||
                                  act.id === 'clear_dirty_trick' ||
                                  act.id === 'animal_basic_cmd' ||
                                  act.id === 'animal_special_cmd' ||
                                  act.id === 'move_distance' ||
                                  act.id === 'jump_act' ||
                                  act.id === 'secondary_move' ||
                                  act.id === 'run' ||
                                  act.id === 'five_foot_step' ||
                                  act.id === 'stand_up_prone' ||
                                  act.id === 'drop_prone';
                                if (!hasOwnDirectSfx) {
                                  void playSfx('ui_click');
                                }
                                void handleActionClick(act);
                              }
                            }}
                          >
                            <span className="act-label">
                              {act.id === 'free_speak' && profile?.kind === 'animal'
                                ? '吠叫'
                                : act.id === 'pickup_item' && profile?.kind === 'animal'
                                ? '叼起'
                                : act.id === 'fly_toggle_act'
                                ? targetToken.state.flying ||
                                  (targetToken.state.extraBadges ?? []).includes('flying')
                                  ? '降落'
                                  : '飞行'
                                : def.shortLabel}
                            </span>
                            {act.provokesAoO && <span className="aoo-dot">借机</span>}
                            {act.canUseHalfMoveBonus && targetToken.state.turn.moveUsed && (
                              <span className="surplus-dot">留余</span>
                            )}
                            {act.triggersDyingRuptureWarning && (
                              <span className="rupture-dot">崩裂</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <div className="bg3-right-col">
                <button
                  type="button"
                  className={`end-turn-btn ${!canEndTurn ? 'is-disabled' : ''}`}
                  aria-disabled={!canEndTurn}
                  data-tip-title={HUD_TIPS.endTurn.title}
                  data-tip={HUD_TIPS.endTurn.body}
                  data-tip-warn={!combat.active ? HUD_TIPS.endTurn.warnInactive : undefined}
                  onClick={() => {
                    if (canEndTurn) void handleEndTurnFromHud();
                  }}
                >
                  <span>结束</span>
                  <span>回合 ▶</span>
                </button>
                <div style={{ display: 'flex', gap: 3 }}>
                  <button
                    type="button"
                    className={`btn-xs ${sfxMuted ? 'danger' : ''}`}
                    style={{ flex: 1, padding: '2px 4px' }}
                    title={sfxMuted ? '取消静音' : '一键静音'}
                    onClick={() => {
                      const next = !sfxMuted;
                      setSfxMutedState(next);
                      setSfxMuted(next);
                      if (!next) void playSfx('ui_click');
                    }}
                  >
                    {sfxMuted ? '静音' : '音效'}
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    style={{ flex: 1, padding: '2px 2px', fontSize: 10, whiteSpace: 'nowrap' }}
                    title={`界面缩放：当前 ${Math.round(uiScale * 100)}%（仅对自己生效，点击切换档位，适配 2K/4K 大屏）`}
                    onClick={() => {
                      const next = cycleUiScalePref();
                      setUiScalePrefState(next.pref);
                      setUiScaleState(next.scale);
                      void syncAllUiWindowSizes();
                    }}
                  >
                    {formatUiScaleShort(uiScalePref, uiScale)}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-xs"
                  data-tip-title={HUD_TIPS.collapseBtn.title}
                  data-tip={HUD_TIPS.collapseBtn.body}
                  onClick={() => void closeBottomHudPopover()}
                >
                  收起
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
