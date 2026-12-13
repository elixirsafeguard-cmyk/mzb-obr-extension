import type {
  ActionSlotType,
  CombatActionId,
  ComputedActionMeta,
  FlatFootedSources,
  TurnActionSnapshot,
  TurnActionState,
  TurnDerivedLimits,
  UndoTokenStateSnapshot,
} from '../types/actionStateMachine';
import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import type { FeatId } from '../types/rules';
import { createFreshTurnSnapshot, getMovRuler } from './constants';
import { hasStatus } from './statusRules';
import { canProfileUseCharge, getClearableDirtyTrickStatuses } from './monsterAbilities';
import { computeEffectiveEquipment } from './equipmentRules';
import {
  canAnimalUseFetchPickup,
  getAnimalOrderActionRestriction,
} from './animalCommandRules';
import { evaluatePerceptionAbility } from './sneakRules';

const MAX_UNDO_DEPTH = 5;

export interface ActionDefinition {
  id: CombatActionId;
  label: string;
  shortLabel: string;
  slot: ActionSlotType;
  baseProvokesAoO: boolean;
  /** 仅当角色已习得对应专长时才在底部栏显示 */
  requiredFeat?: FeatId;
  /** 是否属于非距离移动动作且允许通过半速留余免费附带 */
  halfMoveSurplusEligible?: boolean;
  /** 动物伙伴常规指令在习得动物之友后可半速留余 */
  isAnimalBasicCmd?: boolean;
  isDistanceMove?: boolean;
  /** 是否允许 PL 在非自己回合跨回合执行（如说话、主动卧倒、孤注一掷） */
  allowOffTurn?: boolean;
}

export const ACTION_CATALOG: ActionDefinition[] = [
  // 标准动作
  { id: 'melee_attack', label: '近战格斗', shortLabel: '格斗', slot: 'standard', baseProvokesAoO: false },
  { id: 'combat_maneuver', label: '战技对抗', shortLabel: '战技', slot: 'standard', baseProvokesAoO: false },
  { id: 'point_blank_shot', label: '抵近射击', shortLabel: '抵近射', slot: 'standard', baseProvokesAoO: true },
  { id: 'ranged_shot', label: '远程射击', shortLabel: '射击', slot: 'standard', baseProvokesAoO: true },
  { id: 'throw_or_shatter', label: '投掷/碎裂投掷', shortLabel: '投掷', slot: 'standard', baseProvokesAoO: true },
  { id: 'first_aid', label: '急救', shortLabel: '急救', slot: 'standard', baseProvokesAoO: true },
  { id: 'psychoanalysis', label: '精神分析/安抚', shortLabel: '安抚', slot: 'standard', baseProvokesAoO: true },
  { id: 'spot_hidden_act', label: '侦查', shortLabel: '侦查', slot: 'standard', baseProvokesAoO: false },
  { id: 'listen_act', label: '聆听', shortLabel: '聆听', slot: 'standard', baseProvokesAoO: false },
  { id: 'intimidate_act', label: '恐吓', shortLabel: '恐吓', slot: 'standard', baseProvokesAoO: false },
  { id: 'weakness_analyze', label: '弱点看破/知识研判', shortLabel: '弱点看破', slot: 'free', baseProvokesAoO: false },
  { id: 'aid_another', label: '援助他人', shortLabel: '援助', slot: 'standard', baseProvokesAoO: false },
  { id: 'carry_ally', label: '抱起/背起队友', shortLabel: '抱起队友', slot: 'standard', baseProvokesAoO: true },
  { id: 'ready_action', label: '准备动作', shortLabel: '准备', slot: 'standard', baseProvokesAoO: false },
  { id: 'total_defense', label: '全防御', shortLabel: '全防御', slot: 'standard', baseProvokesAoO: false },
  { id: 'use_item', label: '使用道具/捆绑', shortLabel: '用道具/捆绑', slot: 'standard', baseProvokesAoO: true },
  { id: 'escape_grapple', label: '挣脱擒抱', shortLabel: '挣脱', slot: 'standard', baseProvokesAoO: false },
  { id: 'self_breathe_pow', label: '深呼吸', shortLabel: '深呼吸', slot: 'standard', baseProvokesAoO: false },
  { id: 'animal_special_cmd', label: '动物特殊/强推指令', shortLabel: '特殊指令', slot: 'standard', baseProvokesAoO: false },
  // 专长按需标准动作
  { id: 'suppressive_fire_act', label: '火力压制', shortLabel: '火力压制', slot: 'standard', baseProvokesAoO: true, requiredFeat: 'suppressive_fire' },
  { id: 'share_team_feat', label: '共享团队专长', shortLabel: '共享专长', slot: 'standard', baseProvokesAoO: false, requiredFeat: 'team_share_ability' },
  { id: 'seize_initiative_act', label: '克敌机先', shortLabel: '克敌机先', slot: 'standard', baseProvokesAoO: false, requiredFeat: 'seize_initiative' },
  { id: 'comic_relief_act', label: '幽你一默', shortLabel: '幽你一默', slot: 'standard', baseProvokesAoO: false, requiredFeat: 'comic_relief' },
  { id: 'coop_execute_std', label: '协同处决', shortLabel: '协同处决', slot: 'standard', baseProvokesAoO: true, requiredFeat: 'team_coop_execute' },
  { id: 'master_mechanic_repair', label: '大技霸抢修', shortLabel: '快速抢修', slot: 'standard', baseProvokesAoO: true, requiredFeat: 'master_mechanic' },

  // 移动动作
  { id: 'move_distance', label: '正常移动', shortLabel: '移动', slot: 'move', baseProvokesAoO: true, isDistanceMove: true },
  { id: 'jump_act', label: '跳跃', shortLabel: '跳跃', slot: 'move', baseProvokesAoO: true, isDistanceMove: true },
  { id: 'secondary_move', label: '二次移动', shortLabel: '二次移动', slot: 'move', baseProvokesAoO: true, isDistanceMove: true },
  { id: 'reload_weapon', label: '更换弹夹', shortLabel: '换弹', slot: 'move', baseProvokesAoO: true, halfMoveSurplusEligible: true },
  { id: 'draw_weapon', label: '拔出常规武器', shortLabel: '拔出武器', slot: 'move', baseProvokesAoO: false, halfMoveSurplusEligible: true },
  { id: 'stand_up_prone', label: '从俯卧起身', shortLabel: '起身', slot: 'move', baseProvokesAoO: true, halfMoveSurplusEligible: true },
  { id: 'stealth_act', label: '潜行', shortLabel: '潜行', slot: 'move', baseProvokesAoO: false, halfMoveSurplusEligible: true },
  { id: 'open_close_door', label: '开关未锁门', shortLabel: '开关门', slot: 'move', baseProvokesAoO: false, halfMoveSurplusEligible: true },
  { id: 'pickup_item', label: '拾取/取出物品', shortLabel: '拾取', slot: 'move', baseProvokesAoO: true, halfMoveSurplusEligible: true },
  { id: 'drag_ally', label: '紧急拖行队友', shortLabel: '拖行队友', slot: 'move', baseProvokesAoO: true, halfMoveSurplusEligible: false },
  { id: 'animal_basic_cmd', label: '动物常规指令', shortLabel: '普通指令', slot: 'move', baseProvokesAoO: false, halfMoveSurplusEligible: false, isAnimalBasicCmd: true },
  { id: 'unjam_weapon', label: '大失败卡壳排障', shortLabel: '排除卡壳', slot: 'move', baseProvokesAoO: true, halfMoveSurplusEligible: false },
  { id: 'clear_dirty_trick', label: '清除阴招状态', shortLabel: '解除阴招', slot: 'move', baseProvokesAoO: false, halfMoveSurplusEligible: false },
  // 专长按需移动动作（均不可半速留余）
  { id: 'battlefield_recon_move', label: '战场侦察', shortLabel: '战场侦察', slot: 'move', baseProvokesAoO: false, requiredFeat: 'battlefield_recon', halfMoveSurplusEligible: false },
  { id: 'feint_master_move', label: '欺诈虚招', shortLabel: '移动虚招', slot: 'move', baseProvokesAoO: false, requiredFeat: 'feint_master', halfMoveSurplusEligible: false },
  { id: 'make_do_move', label: '凑合', shortLabel: '凑合', slot: 'move', baseProvokesAoO: true, requiredFeat: 'make_do', halfMoveSurplusEligible: false },
  { id: 'hunt_breathe_move', label: '猎杀深呼吸', shortLabel: '深呼吸', slot: 'move', baseProvokesAoO: false, requiredFeat: 'solo_hunt', halfMoveSurplusEligible: false },
  { id: 'team_tactical_swap_move', label: '换位掩护', shortLabel: '换位掩护', slot: 'move', baseProvokesAoO: false, requiredFeat: 'team_tactical_swap', halfMoveSurplusEligible: false },

  // 整轮动作
  { id: 'charge', label: '直线冲锋', shortLabel: '冲锋', slot: 'full_round', baseProvokesAoO: true },
  { id: 'run', label: '全力奔跑', shortLabel: '奔跑', slot: 'full_round', baseProvokesAoO: true },
  { id: 'coup_de_grace', label: '致命一击', shortLabel: '致命一击', slot: 'full_round', baseProvokesAoO: true },
  { id: 'escape_trap_or_fire', label: '挣脱陷阱/灭火', shortLabel: '挣脱/灭火', slot: 'full_round', baseProvokesAoO: true },
  { id: 'complex_skill_check', label: '复杂技能/修破损', shortLabel: '复杂检定', slot: 'full_round', baseProvokesAoO: true },
  { id: 'minimal_move_1_grid', label: '艰难挪动 1 格', shortLabel: '挪动1格', slot: 'full_round', baseProvokesAoO: true },
  { id: 'hold_breath_full', label: '屏息静默', shortLabel: '屏息', slot: 'full_round', baseProvokesAoO: false, requiredFeat: 'hold_breath' },
  { id: 'dual_pistols_volley', label: '双枪齐射', shortLabel: '双枪齐射', slot: 'full_round', baseProvokesAoO: true },

  // 反应动作
  { id: 'reality_check_react', label: '现实检定', shortLabel: '现实检定', slot: 'reaction', baseProvokesAoO: false },
  { id: 'team_cover_react', label: '贴身掩护', shortLabel: '贴身掩护', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'team_close_cover' },
  { id: 'team_take_hit_react', label: '挺身代受', shortLabel: '挺身代受', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'team_take_the_hit' },
  { id: 'team_flank_react', label: '侧翼包抄/追击补射', shortLabel: '追击补射', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'team_flank_followup' },
  { id: 'overwatch_snap_react', label: '警戒快射', shortLabel: '警戒快射', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'overwatch_snap' },
  { id: 'step_up_react', label: '贴身而上', shortLabel: '贴身而上', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'step_up' },
  { id: 'intercept_stop_react', label: '截停', shortLabel: '截停', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'intercept_stop' },
  { id: 'trade_blows_react', label: '以伤换伤', shortLabel: '以伤换伤', slot: 'reaction', baseProvokesAoO: false, requiredFeat: 'trade_blows' },

  // 自由动作
  { id: 'five_foot_step', label: '5尺快步', shortLabel: '5尺快步', slot: 'free', baseProvokesAoO: false },
  {
    id: 'lucky_find',
    label: '寻找临时武器',
    shortLabel: '寻找临时武器',
    slot: 'free',
    baseProvokesAoO: false,
  },

  { id: 'drop_prone', label: '主动卧倒', shortLabel: '卧倒', slot: 'free', baseProvokesAoO: false, allowOffTurn: true },
  { id: 'play_dead_free', label: '装死脱仇', shortLabel: '装死', slot: 'free', baseProvokesAoO: false, requiredFeat: 'play_dead' },
  { id: 'quick_reload_free', label: '快速装填', shortLabel: '快速装填', slot: 'free', baseProvokesAoO: false, requiredFeat: 'quick_reload' },
  { id: 'desperate_gamble_free', label: '孤注一掷', shortLabel: '孤注一掷', slot: 'free', baseProvokesAoO: false, requiredFeat: 'desperate_gamble', allowOffTurn: true },
  { id: 'go_to_paris_free', label: '去巴黎', shortLabel: '去巴黎', slot: 'free', baseProvokesAoO: false, requiredFeat: 'go_to_paris' },
  { id: 'martial_flexibility_move', label: '千招百式', shortLabel: '千招百式', slot: 'move', baseProvokesAoO: false, requiredFeat: 'martial_flexibility' },
  { id: 'self_harm_free', label: '自残', shortLabel: '自残', slot: 'free', baseProvokesAoO: false, requiredFeat: 'self_harm' },
  { id: 'damocles_arm_free', label: '开启达摩克里斯', shortLabel: '达摩克里斯', slot: 'free', baseProvokesAoO: false, requiredFeat: 'damocles' },
  { id: 'drop_ally', label: '放下携行队友', shortLabel: '放下队友', slot: 'free', baseProvokesAoO: false },
  { id: 'animal_drop_item', label: '放下口中物品', shortLabel: '放下物品', slot: 'free', baseProvokesAoO: false },
  { id: 'fly_toggle_act', label: '飞行/降落', shortLabel: '飞行', slot: 'free', baseProvokesAoO: false },
  { id: 'free_speak', label: '说话 / 语音台词', shortLabel: '说话', slot: 'free', baseProvokesAoO: false, allowOffTurn: true },
];

/** 动物伙伴（kind === 'animal'）不可用的人类专属动作，将从动作栏直接隐藏 */
export const ANIMAL_DISALLOWED_ACTIONS = new Set<CombatActionId>([
  // 枪械与投掷
  'point_blank_shot',
  'ranged_shot',
  'suppressive_fire_act',
  'reload_weapon',
  'unjam_weapon',
  'quick_reload_free',
  'throw_or_shatter',
  // 人类工具与持械
  'draw_weapon',
  'draw_hidden_weapon',
  'pickup_item',
  'lucky_find',
  'use_item',
  'carry_ally',
  'drag_ally',
  'drop_ally',
  'open_close_door',
  'move_heavy_object',
  'complex_skill_check',
  'master_mechanic_repair',
  'make_do_move',
  // 医疗、心理、法术与指挥其他宠物
  'first_aid',
  'psychoanalysis',
  'weakness_analyze',
  'self_breathe_pow',
  'cast_spell',
  'comic_relief_act',
  'share_team_feat',
  'animal_basic_cmd',
  'animal_special_cmd',
]);


const PANICKED_BLOCKED_OFFENSE_ACTIONS = new Set<CombatActionId>([
  'melee_attack',
  'combat_maneuver',
  'point_blank_shot',
  'ranged_shot',
  'throw_or_shatter',
  'suppressive_fire_act',
  'coop_execute_std',
  'charge',
  'coup_de_grace',
  'dual_pistols_volley',
]);

/** 敌方怪物（kind === 'npc' / faction === 'enemy'）隐藏的调查员专属动作 */
export const NPC_DISALLOWED_ACTIONS = new Set<CombatActionId>([
  'first_aid',
  'psychoanalysis',
  'weakness_analyze',
  'self_breathe_pow',
  'lucky_find',
  'animal_basic_cmd',
  'animal_special_cmd',
]);

export interface DeriveTurnContext {
  token: TokenCombatMetadata;
  profile?: CharacterProfile;
  nearbyHumanAllies: number;
  isSurpriseRound: boolean;
  receivingSharedTeamFeat?: boolean;
  sharedTeamFeatId?: FeatId;
  context?: ActionContextualChecks;
  stoodUpThisTurn?: boolean;
}

/** 战技借机判定：绊摔/缴械在威胁格内默认触发借机，习得【绊摔缴械】专长可免除借机 */
export function doesCombatManeuverProvokeAoO(
  kind: string,
  profile?: CharacterProfile
): boolean {
  if (kind !== 'trip' && kind !== 'disarm') return false;
  return !Boolean(profile?.feats.includes('trip_disarm_pro'));
}

/** 擒抱/压制自身措手不及判定：常规发动擒抱或压制会令自身陷入措手不及，习得【关节擒拿】可免除 */
export function shouldGrappleMakeAttackerFlatFooted(
  profile?: CharacterProfile
): boolean {
  return !Boolean(profile?.feats.includes('grapple_master'));
}

export function extractSnapshot(state: TurnActionState): TurnActionSnapshot {
  const { undoStack: _ignored, ...snap } = state;
  return {
    ...snap,
    flatFooted: { ...snap.flatFooted },
  };
}

export function pushUndoSnapshot(
  state: TurnActionState,
  equippedHandsSnapshot?: { left: string | null; right: string | null; initialized?: boolean },
  tokenStateSnapshot?: UndoTokenStateSnapshot
): TurnActionState {
  const currentSnap = extractSnapshot(state);
  if (equippedHandsSnapshot) {
    currentSnap.equippedHandsSnapshot = { ...equippedHandsSnapshot };
  } else {
    delete currentSnap.equippedHandsSnapshot;
  }
  if (tokenStateSnapshot) {
    currentSnap.tokenStateSnapshot = { ...tokenStateSnapshot };
  } else {
    delete currentSnap.tokenStateSnapshot;
  }
  const nextStack = [...state.undoStack, currentSnap].slice(-MAX_UNDO_DEPTH);
  return {
    ...state,
    flatFooted: { ...state.flatFooted },
    undoStack: nextStack,
  };
}

export function undoTurnAction(state: TurnActionState): TurnActionState {
  if (state.undoStack.length === 0) return state;
  const nextStack = [...state.undoStack];
  const prev = nextStack.pop()!;
  const {
    equippedHandsSnapshot: _ignoredHands,
    tokenStateSnapshot: _ignoredTokenState,
    ...restPrev
  } = prev;
  return {
    ...restPrev,
    flatFooted: { ...prev.flatFooted },
    undoStack: nextStack,
  };
}

/** 撤回一步并同时提取可能保存的持械手部快照与表层棋子状态快照，使拔武/准备/全防御/潜行/飞行/去巴黎撤回后一并回滚 */
export function undoTurnActionWithHands(state: TurnActionState): {
  nextTurn: TurnActionState;
  restoredHands?: { left: string | null; right: string | null; initialized?: boolean };
  restoredTokenState?: UndoTokenStateSnapshot;
} {
  if (state.undoStack.length === 0) {
    return { nextTurn: state };
  }
  const top = state.undoStack[state.undoStack.length - 1];
  const restoredHands = top?.equippedHandsSnapshot
    ? { ...top.equippedHandsSnapshot }
    : undefined;
  const restoredTokenState = top?.tokenStateSnapshot
    ? { ...top.tokenStateSnapshot }
    : undefined;
  return {
    nextTurn: undoTurnAction(state),
    restoredHands,
    restoredTokenState,
  };
}

export function resetTurnActionKeepingRedCircle(state: TurnActionState): TurnActionState {
  const withUndo = pushUndoSnapshot(state);
  const fresh = createFreshTurnSnapshot(state.flatFooted.redCircleLocked);
  return {
    ...fresh,
    undoStack: withUndo.undoStack,
  };
}

export function deriveTurnLimits(ctx: DeriveTurnContext): TurnDerivedLimits {
  const { token, profile, nearbyHumanAllies, receivingSharedTeamFeat, stoodUpThisTurn } = ctx;
  const equipInfo = computeEffectiveEquipment(profile, token);
  const mov = equipInfo.effectiveMov;
  const base = getMovRuler(mov);

  let effectiveFullMove = base.full;
  let effectiveHalfMove = base.half;

  // 个人专长【轻装】：物理护甲为 0，全速 +1
  const effectiveArmor = Math.max(token.armor, equipInfo.totalArmor);
  if (profile?.feats.includes('light_load') && effectiveArmor <= 0) {
    effectiveFullMove += 1;
  }

  // 个人专长【红泪】：当前 HP <= floor(maxHp / 3)，全速与半速均 +1
  if (profile?.feats.includes('red_tear') && token.hp <= Math.floor(token.maxHp / 3)) {
    effectiveFullMove += 1;
    effectiveHalfMove += 1;
  }

  // 团队专长【协同推进】：5尺内有清醒人类同伴时共享推进步数节奏（全速 +1 格）
  const isAnimalForVanguard = profile?.kind === 'animal';
  const vanguardAllies =
    token.anomalyId === 'paranoia' || isAnimalForVanguard ? 0 : Math.max(0, nearbyHumanAllies);
  const hasVanguardStep =
    Boolean(profile?.feats.includes('team_vanguard_step')) ||
    ctx.sharedTeamFeatId === 'team_vanguard_step';
  if (hasVanguardStep && vanguardAllies > 0) {
    effectiveFullMove += 1;
  }

  // 统计移动减半因子（濒死与瘫痪合并记为 1 项；地形困难与狭窄挤行同属地形受限合并计 1 项避免吊桥锁死 0/0；飞行态无视地面困难地形）
  const isFlying = Boolean(token.flying || (token.extraBadges ?? []).includes('flying'));
  let slowdownCount = 0;
  const hasTerrainSlow =
    (token.inDifficultTerrain && !isFlying) ||
    hasStatus(token, 'squeezing_half') ||
    hasStatus(token, 'squeezing_tight');
  if (hasTerrainSlow) slowdownCount += 1;
  if (hasStatus(token, 'entangled')) slowdownCount += 1;
  if (hasStatus(token, 'exhausted')) slowdownCount += 1;
  if (hasStatus(token, 'dying') || hasStatus(token, 'paralyzed')) slowdownCount += 1;
  if (hasStatus(token, 'blinded')) slowdownCount += 1;
  if (token.anomalyId === 'hoarding') slowdownCount += 1;
  const didStandUp = Boolean(stoodUpThisTurn || token.turn.stoodUpThisTurn);
  if (didStandUp) slowdownCount += 1;
  if (token.turn.parisPenaltyThisTurn) slowdownCount += 1;
  if (token.carryingAlly) slowdownCount += 1;

  const isMultipleSlowdown = slowdownCount >= 2;
  const isMoveLocked =
    hasStatus(token, 'grappled') ||
    hasStatus(token, 'pinned') ||
    hasStatus(token, 'helpless') ||
    hasStatus(token, 'cowering') ||
    hasStatus(token, 'dazed') ||
    hasStatus(token, 'fascinated') ||
    Boolean(token.turn.fiveFootStepUsed) ||
    Boolean((ctx.isSurpriseRound || token.turn.readySingleActionOnly) && token.turn.standardUsed);

  let baseAllowed = isMoveLocked
    ? 0
    : isMultipleSlowdown
    ? 0
    : slowdownCount === 1
    ? effectiveHalfMove
    : effectiveFullMove;

  // 若启用了标准代移动（二次移动），额外追加半速标尺；但若本轮已起身（移动槽已耗于起身），标准代移动仅解锁该半速上限而不重复叠加
  if (token.turn.usedStandardAsMove && !isMoveLocked && !isMultipleSlowdown && !didStandUp) {
    baseAllowed += effectiveHalfMove;
  }

  const remainingMoveGrids = Math.max(0, baseAllowed - token.turn.distanceMoved);
  const isHalfMoveSurplusActive =
    token.turn.distanceMoved > 0 &&
    token.turn.distanceMoved <= effectiveHalfMove &&
    !token.turn.halfMoveBonusUsed &&
    !token.turn.usedStandardAsMove &&
    !isMultipleSlowdown;

  // 孤立与额外反应上限
  const isAnimal = profile?.kind === 'animal';
  const effectiveHumanAllies = token.anomalyId === 'paranoia' || isAnimal ? 0 : Math.max(0, nearbyHumanAllies);
  const isIsolated = !isAnimal && effectiveHumanAllies === 0 && !receivingSharedTeamFeat;

  const isDyingOrParalyzed = token.hp <= 0 || hasStatus(token, 'dying') || hasStatus(token, 'paralyzed');
  const adrenalineBurnedOut =
    token.anomalyId === 'adrenaline' && (token.anomalyRoundsElapsed ?? 0) >= 3;

  let extraReactionsMax = 1 + effectiveHumanAllies;
  if (typeof profile?.reactionsPerRound === 'number' && profile.reactionsPerRound >= 1) {
    extraReactionsMax = Math.max(0, Math.floor(profile.reactionsPerRound) - 1);
  } else if (isAnimal) {
    extraReactionsMax = 1;
  } else if (isIsolated && profile?.feats.includes('solo_close_quarters')) {
    extraReactionsMax = 2;
  }
  if (isDyingOrParalyzed || adrenalineBurnedOut) {
    extraReactionsMax = 0;
  }

  const rawNextReactionPenalty: 0 | 1 | 2 = !token.turn.baseReactionUsed
    ? 0
    : token.turn.extraReactionsUsed === 0
    ? 1
    : 2;
  // PF 全防御(档位B)：持续期间连反惩骰减轻 1 级（+1惩 -> 0惩，+2惩 -> +1惩）
  const nextReactionPenaltyDice: 0 | 1 | 2 =
    token.defensiveStance === 'total_defense'
      ? (Math.max(0, rawNextReactionPenalty - 1) as 0 | 1 | 2)
      : rawNextReactionPenalty;

  const statusLockedFlatFooted =
    hasStatus(token, 'helpless') ||
    hasStatus(token, 'pinned') ||
    hasStatus(token, 'cowering') ||
    hasStatus(token, 'dazed') ||
    token.anomalyId === 'berserk';

  const ff: FlatFootedSources = {
    ...token.turn.flatFooted,
    statusLock: statusLockedFlatFooted,
  };

  const flatFootedReasons = (Object.keys(ff) as Array<keyof FlatFootedSources>).filter((k) => ff[k]);

  return {
    baseFullMove: base.full,
    baseHalfMove: base.half,
    effectiveFullMove,
    effectiveHalfMove,
    maxAllowedMoveNow: baseAllowed,
    remainingMoveGrids,
    slowdownCount,
    isMultipleSlowdown,
    isHalfMoveSurplusActive,
    isIsolated,
    extraReactionsMax,
    nextReactionPenaltyDice,
    isFlatFooted: flatFootedReasons.length > 0,
    flatFootedReasons,
  };
}

export interface ActionContextualChecks {
  hasFirearm: boolean;
  hasLoadedFirearm: boolean;
  hasReloadableFirearm: boolean;
  needsReload: boolean;
  meleeReachGrids: number;
  hasPointBlankTarget: boolean;
  hasMeleeTarget: boolean;
  hasHelplessMeleeTarget: boolean;
  hasFirstAidTarget: boolean;
  hasPsychoTarget: boolean;
  hasAdjacentAlly: boolean;
  hasNearbyAlly30ft: boolean;
  hasCarryableAdjacentAlly?: boolean;
  hasDualPistolsEquipped?: boolean;
  hasDualPistolsLoaded?: boolean;
}

export function computeActionsMeta(ctx: DeriveTurnContext): {
  limits: TurnDerivedLimits;
  actions: ComputedActionMeta[];
} {
  const context = ctx.context;
  const limits = deriveTurnLimits(ctx);
  const { token, profile, isSurpriseRound } = ctx;
  const feats = new Set<FeatId>(profile?.feats ?? []);
  const turn = token.turn;

  const isDying = token.hp <= 0 || hasStatus(token, 'dying');
  const isDyingOrParalyzed = isDying || hasStatus(token, 'paralyzed');
  const isNauseated = hasStatus(token, 'nauseated');
  const isHardDisabled =
    hasStatus(token, 'dazed') ||
    hasStatus(token, 'cowering') ||
    hasStatus(token, 'helpless') ||
    hasStatus(token, 'pinned') ||
    hasStatus(token, 'fascinated');

  // 濒死/瘫痪或突袭轮：标准与移动二选一互斥
  const mutexStdMove = isDyingOrParalyzed || isSurpriseRound || Boolean(turn.readySingleActionOnly);
  const hasParisStd = turn.parisExtraSlotAvailable === 'standard';
  const hasParisMove = turn.parisExtraSlotAvailable === 'move';

  const standardSlotOpen =
    !isHardDisabled &&
    !isNauseated &&
    !turn.parisPenaltyThisTurn &&
    ((!turn.standardUsed && !turn.fullRoundUsed && !(mutexStdMove && turn.moveUsed)) || hasParisStd);

  const moveSlotOpen =
    !isHardDisabled &&
    ((!turn.moveUsed && !turn.fullRoundUsed && !(mutexStdMove && turn.standardUsed)) || hasParisMove);

  const fullRoundSlotOpen =
    !isHardDisabled &&
    !isNauseated &&
    !isDyingOrParalyzed &&
    !isSurpriseRound &&
    !turn.readySingleActionOnly &&
    !turn.parisPenaltyThisTurn &&
    !turn.standardUsed &&
    !turn.moveUsed &&
    !turn.fullRoundUsed;

  const reactionsOpen =
    !limits.isFlatFooted &&
    (!turn.baseReactionUsed || turn.extraReactionsUsed < limits.extraReactionsMax);

  const isAnimalActor = profile?.kind === 'animal';
  const isNpcActor = profile?.kind === 'npc' || token.faction === 'enemy';
  const actions: ComputedActionMeta[] = [];

  for (const def of ACTION_CATALOG) {
    if (def.requiredFeat && !feats.has(def.requiredFeat) && ctx.sharedTeamFeatId !== def.requiredFeat) {
      continue;
    }
    if (isAnimalActor && ANIMAL_DISALLOWED_ACTIONS.has(def.id)) {
      if (!(def.id === 'pickup_item' && canAnimalUseFetchPickup(token))) {
        continue;
      }
    }
    if (def.id === 'animal_drop_item' && !(isAnimalActor && token.animalCarriedDrop)) {
      continue;
    }
    if (isNpcActor && NPC_DISALLOWED_ACTIONS.has(def.id)) {
      continue;
    }
    if (def.id === 'drop_ally' && !token.carryingAlly) {
      continue;
    }

    // 习得快速装填后，常规移动换弹仍保留但标注由自由快装替代
    let provokesAoO = def.baseProvokesAoO;
    if (def.id === 'first_aid' && feats.has('enhanced_first_aid')) {
      provokesAoO = false;
    }
    if (def.id === 'reload_weapon' && feats.has('quick_reload')) {
      provokesAoO = false;
    }
    if (def.id === 'point_blank_shot' && feats.has('point_blank_master')) {
      provokesAoO = false;
    }

    let enabled = true;
    let disabledReason: string | undefined;
    let canUseHalfMoveBonus = false;
    let triggersDyingRuptureWarning = false;

    if (def.slot === 'standard') {
      if (!standardSlotOpen) {
        enabled = false;
        disabledReason = isHardDisabled
          ? '状态导致无法行动'
          : isNauseated
          ? '【反胃】禁用标准动作'
          : turn.parisPenaltyThisTurn
          ? '【去巴黎】次轮失去标准动作'
          : mutexStdMove && turn.moveUsed
          ? turn.readySingleActionOnly
            ? '准备动作插队：仅限单个标准或移动动作'
            : '濒死/瘫痪或突袭轮：标准与移动动作只能二选一'
          : '标准动作已耗尽';
      }
      if (enabled && isDying && !feats.has('refuse_death')) {
        triggersDyingRuptureWarning = true;
      }
      if (def.id === 'self_breathe_pow' && token.usedSelfBreathe) {
        enabled = false;
        disabledReason = '本战已用过深呼吸';
      }
      if (def.id === 'comic_relief_act' && token.usedComicRelief) {
        enabled = false;
        disabledReason = '本战已用过幽你一默';
      }
      if (enabled && (def.id === 'spot_hidden_act' || def.id === 'listen_act')) {
        const pEval = evaluatePerceptionAbility(
          token,
          def.id === 'spot_hidden_act' ? 'spot_hidden' : 'listen'
        );
        if (pEval.blocked) {
          enabled = false;
          disabledReason = pEval.disabledReason;
        }
      }
    } else if (def.slot === 'move') {
      if (def.id === 'secondary_move') {
        if (turn.fiveFootStepUsed) {
          enabled = false;
          disabledReason = '本轮已用过【5 尺快步】，不能再正常移动';
        } else if (!turn.moveUsed || !standardSlotOpen || limits.isMultipleSlowdown) {
          enabled = false;
          disabledReason = '需移动已耗尽且标准动作可用';
        }
      } else if (def.isDistanceMove) {
        if (turn.fiveFootStepUsed) {
          enabled = false;
          disabledReason = '本轮已用过【5 尺快步】，不能再正常移动';
        } else if (
          def.id === 'jump_act' &&
          (hasStatus(token, 'prone') ||
            hasStatus(token, 'grappled') ||
            hasStatus(token, 'entangled'))
        ) {
          enabled = false;
          disabledReason = hasStatus(token, 'prone')
            ? '【俯卧】状态无法直接起跳，请先起身'
            : hasStatus(token, 'grappled')
            ? '被擒抱中无法起跳，请先挣脱'
            : '被纠缠束缚中无法起跳';
        } else if (limits.isMultipleSlowdown) {
          enabled = false;
          disabledReason = '多重减速：请改用整轮【艰难挪动 1 格】';
        } else if (!moveSlotOpen && turn.distanceMoved === 0 && !turn.usedStandardAsMove) {
          enabled = false;
          disabledReason = '移动动作已用于非距离移动（可改用【二次移动】消耗标准动作）';
        } else if (!moveSlotOpen && limits.remainingMoveGrids <= 0) {
          enabled = false;
          disabledReason = '移动动作或步数已耗尽';
        }
      } else {
        const allowSurplus =
          limits.isHalfMoveSurplusActive &&
          (Boolean(def.halfMoveSurplusEligible) ||
            (Boolean(def.isAnimalBasicCmd) && feats.has('animal_friend')));
        canUseHalfMoveBonus = allowSurplus;
        const allowQuickDraw =
          !isHardDisabled &&
          (def.id === 'draw_weapon' || def.id === 'draw_hidden_weapon') &&
          feats.has('quick_draw');
        if (!moveSlotOpen && !allowSurplus && !allowQuickDraw) {
          enabled = false;
          disabledReason = isHardDisabled ? '状态导致无法行动' : '移动动作已耗尽（未触发半速留余）';
        } else if (enabled && def.id === 'battlefield_recon_move') {
          const spotEval = evaluatePerceptionAbility(token, 'spot_hidden');
          const listenEval = evaluatePerceptionAbility(token, 'listen');
          if (spotEval.blocked && listenEval.blocked) {
            enabled = false;
            disabledReason = '同时处于【目盲】与【耳聋】，无法进行战场侦察';
          }
        }
      }
    } else if (def.slot === 'full_round') {
      if (!fullRoundSlotOpen) {
        enabled = false;
        disabledReason = isDyingOrParalyzed
          ? '濒死/瘫痪禁整轮动作'
          : isNauseated
          ? '【反胃】禁整轮动作'
          : '需标准与移动动作均未消耗';
      }
      const isFlyingUnit = Boolean(token.flying || (token.extraBadges ?? []).includes('flying'));
      const difficultTerrainBlocked =
        token.inDifficultTerrain && !isFlyingUnit && !feats.has('parkour_vault');
      if (def.id === 'charge' && !canProfileUseCharge(profile)) {
        enabled = false;
        disabledReason = '该单位构造或战斗方式不支持直线冲锋';
      } else if (
        (def.id === 'charge' || def.id === 'run' || def.id === 'minimal_move_1_grid') &&
        turn.fiveFootStepUsed
      ) {
        enabled = false;
        disabledReason = '本轮已使用【5 尺快步】，禁止冲锋/奔跑/距离移动';
      } else if (
        (def.id === 'charge' || def.id === 'run') &&
        (difficultTerrainBlocked ||
          hasStatus(token, 'entangled') ||
          hasStatus(token, 'fatigued') ||
          hasStatus(token, 'exhausted') ||
          hasStatus(token, 'squeezing_half') ||
          hasStatus(token, 'squeezing_tight'))
      ) {
        enabled = false;
        disabledReason = '处于困难地形、狭窄受限、纠缠、疲乏或力竭时，禁止冲锋与奔跑';
      }
      if (enabled && def.id === 'minimal_move_1_grid' && !limits.isMultipleSlowdown) {
        enabled = false;
        disabledReason = '仅多重减速叠加时启用';
      }
    } else if (def.slot === 'reaction') {
      if (def.id === 'reality_check_react') {
        if (!token.redCircle.active) {
          enabled = false;
          disabledReason = '当前未被仇恨锁定，无需执行 POW 现实检定';
        } else if (isHardDisabled) {
          enabled = false;
          disabledReason = '状态导致无法行动';
        }
      } else if (!reactionsOpen) {
        enabled = false;
        disabledReason = limits.isFlatFooted
          ? `【措手不及】锁死反应区`
          : '本轮反应额度已耗尽';
      }
    } else if (def.slot === 'free') {
      if (def.id === 'five_foot_step') {
        const isProneForStep = hasStatus(token, 'prone');
        const isFlyingForStep = Boolean(token.flying || (token.extraBadges ?? []).includes('flying'));
        if (
          isHardDisabled ||
          isProneForStep ||
          turn.fiveFootStepUsed ||
          turn.distanceMoved > 0 ||
          (token.inDifficultTerrain && !isFlyingForStep && !feats.has('parkour_vault')) ||
          hasStatus(token, 'suppressed') ||
          limits.isMultipleSlowdown
        ) {
          enabled = false;
          disabledReason = isProneForStep
            ? '【俯卧】状态下禁止使用 5 尺快步（请先起身）'
            : '已移动过，或处于困难地形/受压制/多重减速时不可用';
        }
      } else if (def.id === 'quick_reload_free' && turn.quickReloadUsedThisTurn) {
        enabled = false;
        disabledReason = '快速装填每轮限 1 次';
      } else if (def.id === 'desperate_gamble_free' && token.usedDesperateGamble) {
        enabled = false;
        disabledReason = '每战限 1 次';
      } else if (def.id === 'go_to_paris_free' && token.usedGoToParis) {
        enabled = false;
        disabledReason = '每战限 1 次';
      }
    if (def.id === 'lucky_find' && token.usedLuckyFind) {
      enabled = false;
      disabledReason = '本场战斗已使用过【寻找临时武器】';
    } else if (def.id === 'self_harm_free' && (token.usedSelfHarm || isDying)) {
        enabled = false;
        disabledReason = isDying ? '0 HP 濒死不可自残' : '每战限 1 次';
      } else if (
        def.id === 'damocles_arm_free' &&
        profile &&
        profile.damocles !== 'inactive'
      ) {
        enabled = false;
        disabledReason =
          profile.damocles === 'armed'
            ? '已宣告开启，受伤后将自动激活'
            : profile.damocles === 'activated'
            ? '已激活，每回合末自动判定落剑'
            : '本模组已落剑失效';
      }
    }


    // === 恐慌状态限制：极度溃逃，禁止主动进攻 ===
    if (enabled && hasStatus(token, 'panicked') && PANICKED_BLOCKED_OFFENSE_ACTIONS.has(def.id)) {
      enabled = false;
      disabledReason = '【恐慌】极度溃逃，禁止主动进攻（仅可逃离/躲避或等待安抚）';
    }

    // === 自身姿态、心理与地图站位/弹药前置条件 ===
    if (enabled) {
      const isProneNow = token.statuses.some((s) => s.id === 'prone');
      if (def.id === 'drop_prone' && isProneNow) {
        enabled = false;
        disabledReason = '当前已处于【俯卧】状态';
      } else if (def.id === 'stand_up_prone' && !isProneNow) {
        enabled = false;
        disabledReason = '当前未处于【俯卧】状态';
      } else if (def.id === 'clear_dirty_trick') {
        const clearable = getClearableDirtyTrickStatuses(token);
        if (clearable.length === 0) {
          enabled = false;
          disabledReason = token.hoodedByTokenId
            ? '当前被套头擒抱，须消耗标准动作【挣脱】扯下（无法靠移动擦眼解除）'
            : '当前没有可擦除的临时阴招异常（50% 压力重伤和套头擒抱无法用移动动作解除）';
        }
      } else if (def.id === 'fly_toggle_act') {
        const alreadyFlying = Boolean(token.flying || (token.extraBadges ?? []).includes('flying'));
        const isHumanPc = token.faction === 'pc' && profile?.kind !== 'npc';
        if (isHumanPc && !alreadyFlying) {
          enabled = false;
          disabledReason = '普通人类无法自行飞行（仅具飞行能力的单位或 KP 手动开启飞行后可用）';
        }
      } else if (def.id === 'self_harm_free') {
        const needsSelfHarm =
          token.statuses.some((s) => s.id === 'confused' || s.id === 'fascinated') ||
          (Boolean(token.anomalyId) && !token.madnessCalmed);
        if (!needsSelfHarm) {
          enabled = false;
          disabledReason = '当前神志清醒，无需自残';
        }
      } else if (
        (def.id === 'self_breathe_pow' || def.id === 'hunt_breathe_move') &&
        token.stress <= 0
      ) {
        enabled = false;
        disabledReason = '当前压力为 0，无需深呼吸';
      }
    }

    if (enabled && token.carryingAlly) {
      if (def.id === 'carry_ally' || def.id === 'drag_ally') {
        enabled = false;
        disabledReason = `已正在携行【${token.carryingAlly.targetName}】，请先使用自由动作放下`;
      } else if (def.id === 'charge' || def.id === 'run') {
        enabled = false;
        disabledReason = '携行队友期间无法发动冲锋或全力奔跑';
      } else if (
        token.carryingAlly.mode === 'carry' &&
        (def.id === 'melee_attack' ||
          def.id === 'ranged_shot' ||
          def.id === 'point_blank_shot' ||
          def.id === 'throw_or_shatter' ||
          def.id === 'dual_pistols_volley' ||
          def.id === 'reload_weapon' ||
          def.id === 'quick_reload_free' ||
          (def.id === 'combat_maneuver' && !token.statuses.some((st) => st.id === 'grappled')))
      ) {
        enabled = false;
        disabledReason = `抱起【${token.carryingAlly.targetName}】占满双手，请先自由动作放下队友`;
      }
    }
    if (enabled && def.id === 'drop_ally' && isHardDisabled) {
      enabled = false;
      disabledReason = '当前失能状态无法操作';
    }
    if (enabled && def.id === 'animal_drop_item' && isHardDisabled) {
      enabled = false;
      disabledReason = '当前失能状态无法放下口中物品';
    }
    if (enabled && isAnimalActor) {
      const orderRestrict = getAnimalOrderActionRestriction(token, def.id);
      if (orderRestrict) {
        enabled = false;
        disabledReason = orderRestrict;
      } else if (
        token.animalCarriedDrop &&
        (def.id === 'melee_attack' || def.id === 'charge' || def.id === 'coup_de_grace')
      ) {
        enabled = false;
        disabledReason = `口中正叼着【${token.animalCarriedDrop.label}】，请先使用自由动作【放下物品】再发起撕咬`;
      }
    }

    if (enabled && context) {
      if (def.id === 'point_blank_shot') {
        if (!context.hasFirearm) {
          enabled = false;
          disabledReason = '未携带枪械';
        } else if (!context.hasLoadedFirearm) {
          enabled = false;
          disabledReason = '枪械弹药耗尽或卡壳，请先换弹';
        } else if (!context.hasPointBlankTarget) {
          enabled = false;
          disabledReason = '抵近射程内无敌方目标';
        }
      } else if (def.id === 'ranged_shot' || def.id === 'suppressive_fire_act') {
        if (!context.hasFirearm) {
          enabled = false;
          disabledReason = '未携带枪械';
        } else if (!context.hasLoadedFirearm) {
          enabled = false;
          disabledReason = '枪械弹药耗尽或卡壳，请先换弹';
        }
      } else if (def.id === 'reload_weapon' || def.id === 'quick_reload_free') {
        if (!context.hasReloadableFirearm) {
          enabled = false;
          disabledReason = '未携带需装填的枪械';
        } else if (!context.needsReload) {
          enabled = false;
          disabledReason = '所有枪械弹匣已满';
        }
      } else if (def.id === 'melee_attack') {
        if (!context.hasMeleeTarget) {
          enabled = false;
          disabledReason = `近战触及范围（${context.meleeReachGrids * 5}尺/${context.meleeReachGrids}格）内无敌方目标`;
        }
      } else if (def.id === 'combat_maneuver') {
        const isGrappledSelf = token.statuses.some((s) => s.id === 'grappled');
        if (!context.hasMeleeTarget && !isGrappledSelf) {
          enabled = false;
          disabledReason = '触及范围内无敌方目标可发动战技';
        }
      } else if (def.id === 'coup_de_grace') {
        if (!context.hasHelplessMeleeTarget) {
          enabled = false;
          disabledReason = '触及范围内无【无助】状态的敌方目标';
        }
      } else if (def.id === 'first_aid') {
        if (!context.hasFirstAidTarget) {
          enabled = false;
          disabledReason = '自身及邻接 5 尺内无受伤或流血同伴';
        }
      } else if (def.id === 'dual_pistols_volley') {
        if (context.hasDualPistolsEquipped === false) {
          enabled = false;
          disabledReason = '需左右手各持一把单手火器（不可混持近战武器、空手或双手枪）';
        } else if (context.hasDualPistolsLoaded === false) {
          enabled = false;
          disabledReason = '双枪中至少有一把弹药耗尽或卡壳，请先换弹/排障';
        } else if (!context.hasFirearm) {
          enabled = false;
          disabledReason = '未携带枪械';
        } else if (!context.hasLoadedFirearm) {
          enabled = false;
          disabledReason = '枪械弹药耗尽或卡壳，请先换弹';
        }
      } else if (def.id === 'psychoanalysis') {
        if (!context.hasPsychoTarget) {
          enabled = false;
          disabledReason = '邻接 5 尺内无需要安抚的同伴';
        }
      } else if (def.id === 'aid_another') {
        if (!context.hasAdjacentAlly) {
          enabled = false;
          disabledReason = '邻接 5 尺内无同伴可援助';
        }
      } else if (def.id === 'team_tactical_swap_move') {
        if (!context.hasAdjacentAlly) {
          enabled = false;
          disabledReason = '邻接 5 尺内无清醒同伴可换位掩护';
        }
      } else if (def.id === 'comic_relief_act') {
        if (!context.hasNearbyAlly30ft) {
          enabled = false;
          disabledReason = '30 尺内无其他清醒同伴';
        }
      }
    }
    actions.push({
      id: def.id,
      slot: def.slot,
      enabled,
      disabledReason,
      provokesAoO,
      canUseHalfMoveBonus,
      triggersDyingRuptureWarning,
    });
  }

  return { limits, actions };
}

export function consumeActionInTurn(
  turn: TurnActionState,
  action: ComputedActionMeta
): TurnActionState {
  const next = pushUndoSnapshot(turn);

  if (action.slot === 'standard') {
    if (next.parisExtraSlotAvailable === 'standard') {
      next.parisExtraSlotAvailable = 'none';
    } else {
      next.standardUsed = true;
    }
  } else if (action.slot === 'move') {
    if (action.id === 'secondary_move') {
      if (next.parisExtraSlotAvailable === 'standard') {
        next.parisExtraSlotAvailable = 'none';
      } else {
        next.standardUsed = true;
      }
      next.usedStandardAsMove = true;
    } else if (action.canUseHalfMoveBonus && next.moveUsed) {
      next.halfMoveBonusUsed = true;
    } else if (next.parisExtraSlotAvailable === 'move') {
      next.parisExtraSlotAvailable = 'none';
    } else {
      next.moveUsed = true;
    }
    if (action.id === 'stand_up_prone') {
      next.stoodUpThisTurn = true;
    }
  } else if (action.slot === 'full_round') {
    next.fullRoundUsed = true;
    next.standardUsed = true;
    next.moveUsed = true;
  } else if (action.slot === 'reaction') {
    if (!next.baseReactionUsed) {
      next.baseReactionUsed = true;
    } else {
      next.extraReactionsUsed += 1;
    }
  } else if (action.slot === 'free') {
    if (action.id === 'five_foot_step') {
      next.fiveFootStepUsed = true;
    } else if (action.id === 'quick_reload_free') {
      next.quickReloadUsedThisTurn = true;
    }
  }

  return next;
}

/** 结算反应检定成败：任意反应失败或透支耗尽立即锁死反应区 */
export function applyReactionResult(
  turn: TurnActionState,
  extraReactionsMax: number,
  succeeded: boolean
): TurnActionState {
  const next = pushUndoSnapshot(turn);
  if (!next.baseReactionUsed) {
    next.baseReactionUsed = true;
  } else {
    next.extraReactionsUsed += 1;
  }

  if (!succeeded || next.extraReactionsUsed >= extraReactionsMax) {
    next.flatFooted = {
      ...next.flatFooted,
      reactionExhausted: true,
    };
  }
  return next;
}

export type ManualLampKey =
  | 'standard'
  | 'move'
  | 'baseReaction'
  | 'extraReaction'
  | 'fiveFootStep'
  | 'halfMoveBonus'
  | 'reactionFlatFooted';

export function toggleLampManually(
  turn: TurnActionState,
  key: ManualLampKey,
  extraReactionsMax: number
): TurnActionState {
  const next = pushUndoSnapshot(turn);
  switch (key) {
    case 'standard':
      next.standardUsed = !next.standardUsed;
      if (!next.standardUsed) next.fullRoundUsed = false;
      break;
    case 'move':
      next.moveUsed = !next.moveUsed;
      if (!next.moveUsed) {
        next.fullRoundUsed = false;
        next.distanceMoved = 0;
        next.usedStandardAsMove = false;
      }
      break;
    case 'baseReaction':
      next.baseReactionUsed = !next.baseReactionUsed;
      break;
    case 'extraReaction':
      if (extraReactionsMax > 0) {
        next.extraReactionsUsed = (next.extraReactionsUsed + 1) % (extraReactionsMax + 1);
      }
      break;
    case 'fiveFootStep':
      next.fiveFootStepUsed = !next.fiveFootStepUsed;
      break;
    case 'halfMoveBonus':
      next.halfMoveBonusUsed = !next.halfMoveBonusUsed;
      break;
    case 'reactionFlatFooted':
      next.flatFooted = {
        ...next.flatFooted,
        reactionExhausted: !next.flatFooted.reactionExhausted,
      };
      break;
  }
  return next;
}

/**
 * 远程枪械射击引发借机攻击（AoO）的敌方名单过滤规则：
 * - 对贴身 1 格目标发动抵近射击（ranged_shot / point_blank_shot / dual_pistols_volley）：
 *   1. 习得【抵近精通 (point_blank_master)】→ 全部威胁敌人均豁免（返回空）；
 *   2. 未习得【抵近精通】→ 仅排除正被枪口顶着的射击目标本人，旁侧其他威胁敌人照常发动借机；
 * - 若对 2 格及以上远方目标开枪 → 身旁所有威胁敌人照常发动借机。
 */
export function filterAoOThreatenersForRangedShot<T extends { id: string }>(params: {
  actionId: CombatActionId;
  threateningEnemies: T[];
  targetTokenId?: string;
  targetDistanceGrids?: number;
  hasPointBlankMaster: boolean;
}): T[] {
  const { actionId, threateningEnemies, targetTokenId, targetDistanceGrids, hasPointBlankMaster } =
    params;
  if (threateningEnemies.length === 0) return [];
  const isGunShot =
    actionId === 'ranged_shot' ||
    actionId === 'point_blank_shot' ||
    actionId === 'dual_pistols_volley';
  if (!isGunShot || targetDistanceGrids !== 1 || !targetTokenId) {
    return threateningEnemies;
  }
  if (hasPointBlankMaster) {
    return [];
  }
  return threateningEnemies.filter((enemy) => enemy.id !== targetTokenId);
}

/** 获取当前防御姿态提供的闪避奖励骰（全防御档位B / 防御式战斗均为 +1 奖） */
export function getDefensiveStanceDodgeBonus(
  token: Pick<TokenCombatMetadata, 'defensiveStance'> | undefined
): 0 | 1 {
  if (!token?.defensiveStance) return 0;
  return token.defensiveStance === 'total_defense' ||
    token.defensiveStance === 'fighting_defensively'
    ? 1
    : 0;
}

/** 获取防御式战斗带来的攻击惩罚骰（开启或本轮已处于防御式战斗态均 +1 惩） */
export function getDefensiveStanceAttackPenalty(
  token: TokenCombatMetadata | undefined,
  activeToggle = false
): 0 | 1 {
  return activeToggle || token?.defensiveStance === 'fighting_defensively' ? 1 : 0;
}

/** 全防御姿态下禁止发动借机攻击（AoO）与近战反击 */
export function isTotalDefenseBlockingOffenseReaction(
  token: TokenCombatMetadata | undefined
): boolean {
  return token?.defensiveStance === 'total_defense';
}