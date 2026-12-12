import type { TargetActionReachResult } from '../geometry/floorDistance';
import type {
  AnimalOrderState,
  CharacterProfile,
  TokenCombatMetadata,
} from '../types/metadata';
import type { CombatActionId } from '../types/actionStateMachine';
import { hasStatus } from './statusRules';

/** CoC 7e 驯兽技能未受训基础值 */
export const DEFAULT_ANIMAL_HANDLING_BASE = 5;

/** 常规口令/手势最大传令距离（格，需视线） */
export const BASIC_VOICE_ORDER_RANGE_GRIDS = 12;

/** 高声呼哨（无狗哨道具）隔障传令最大距离（格） */
export const LOUD_WHISTLE_ORDER_RANGE_GRIDS = 18;

/** 专用狗哨道具隔障传令最大距离（格） */
export const DOG_WHISTLE_GEAR_RANGE_GRIDS = 24;

/** 宠物耳聋时近距手势传令最大距离（格，需视线） */
export const DEAF_GESTURE_ORDER_RANGE_GRIDS = 2;

export type BasicAnimalSubOrder = 'attack' | 'guard' | 'recall';

export type SpecialAnimalSubOrder =
  | 'special_mythos'
  | 'special_maneuver'
  | 'special_fetch'
  | 'special_smash_prop'
  | 'special_regroup';

/**
 * 读取角色【驯兽】技能成功率（未填写时回退至 CoC 7e 标准基础值 5%）
 */
export function resolveAnimalHandlingSkill(profile?: CharacterProfile): number {
  const val = profile?.skills?.animal_handling;
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.min(99, Math.max(1, Math.round(val)));
  }
  return DEFAULT_ANIMAL_HANDLING_BASE;
}

/**
 * 检测主人随身物品栏中是否持有【狗哨】等专用传令哨具
 */
export function hasDogWhistleItem(profile?: CharacterProfile): boolean {
  const inv = profile?.inventory ?? [];
  return inv.some(
    (item) => (item.qty ?? 1) > 0 && /狗哨|犬哨|哨子|驯兽哨|whistle/i.test(item.name)
  );
}

/**
 * 判定目标单位是否属于超自然怪谈或不可名状实体
 * （规则书第五章：常规动物伙伴首次直面并扑咬、牵制超自然实体时，必须使用【特殊指令】过驯兽检定）
 */
export function isSupernaturalEntity(
  targetProfile?: CharacterProfile,
  targetState?: TokenCombatMetadata
): boolean {
  if (!targetProfile && !targetState) return false;
  if (targetProfile?.scFormula && targetProfile.scFormula.trim().length > 0) {
    return true;
  }
  if (targetProfile?.hasRedCircle) {
    return true;
  }
  if (
    targetProfile?.intel?.domains?.some(
      (domain) => domain === 'mythos' || domain === 'occult'
    )
  ) {
    return true;
  }
  if (targetState && hasStatus(targetState, 'incorporeal')) {
    return true;
  }
  if (
    targetProfile?.name &&
    /活化|怪谈|报幕员|幻象|恶灵|幽灵|不可名状|神话/.test(targetProfile.name)
  ) {
    return true;
  }
  return false;
}

/**
 * 判定当前重新下达指令是否因「宠物重伤动摇」或「主人临界点战损 / 压力过载发作」而必须改用【特殊指令】收束
 */
export function requiresSpecialRegroupForBasicCommand(params: {
  ownerState: TokenCombatMetadata;
  petState?: TokenCombatMetadata;
}): { blocked: boolean; reason?: string } {
  const { ownerState, petState } = params;
  if (petState?.animalOrderShaken) {
    return {
      blocked: true,
      reason: '该动物伙伴刚遭受重伤受惊动摇，请改用【特殊指令】通过驯兽检定重新安抚收束',
    };
  }
  if (
    ownerState.overloadTriggered &&
    ownerState.anomalyId &&
    !ownerState.madnessCalmed
  ) {
    return {
      blocked: true,
      reason: '主人正处于压力过载异化发作中，口令失态，须改用【特殊指令】通过驯兽检定下令',
    };
  }
  if (ownerState.thresholdTriggered) {
    return {
      blocked: true,
      reason: '主人已触发临界点战损，气息不稳，重新切换指令须改用【特殊指令】通过驯兽检定收束',
    };
  }
  return { blocked: false };
}

/**
 * 计算【特殊指令】驯兽检定的目标值、奖励骰与惩罚骰明细
 */
export function computeSpecialAnimalOrderDiceModifiers(params: {
  ownerProfile?: CharacterProfile;
  ownerState: TokenCombatMetadata;
  useWhistle: boolean;
  extraBonus?: number;
  extraPenalty?: number;
}): {
  skillTarget: number;
  bonusDice: number;
  penaltyDice: number;
  hasDogWhistleGear: boolean;
  modifierTags: string[];
} {
  const {
    ownerProfile,
    ownerState,
    useWhistle,
    extraBonus = 0,
    extraPenalty = 0,
  } = params;

  const skillTarget = resolveAnimalHandlingSkill(ownerProfile);
  const hasDogWhistleGear = hasDogWhistleItem(ownerProfile);
  let bonus = Math.max(0, Math.trunc(extraBonus));
  let penalty = Math.max(0, Math.trunc(extraPenalty));
  const modifierTags: string[] = [];

  if (ownerProfile?.feats?.includes('animal_friend')) {
    bonus += 1;
    modifierTags.push('【动物之友】+1 奖励骰');
  }
  if (useWhistle && hasDogWhistleGear) {
    bonus += 1;
    modifierTags.push('【狗哨】+1 奖励骰');
  }

  if (hasStatus(ownerState, 'frightened') || hasStatus(ownerState, 'panicked')) {
    penalty += 1;
    modifierTags.push('主人惊惧/恐慌 +1 惩罚骰');
  } else if (hasStatus(ownerState, 'shaken') || hasStatus(ownerState, 'sickened')) {
    penalty += 1;
    modifierTags.push('主人战栗/恶心 +1 惩罚骰');
  }

  return {
    skillTarget,
    bonusDice: Math.min(3, bonus),
    penaltyDice: Math.min(3, penalty),
    hasDogWhistleGear,
    modifierTags,
  };
}

/**
 * 综合评估主人对指定动物伙伴的传令可达性（结合视线、跨楼层距离、耳聋手势限制与狗哨/呼哨隔障传令）
 */
export function evaluateAnimalCommandReach(params: {
  sightReach: TargetActionReachResult;
  noLosReach: TargetActionReachResult;
  petState: TokenCombatMetadata;
  useWhistle: boolean;
  hasDogWhistleGear: boolean;
}): TargetActionReachResult {
  const { sightReach, noLosReach, petState, useWhistle, hasDogWhistleGear } = params;
  const dist = noLosReach.distanceGrids;

  if (
    petState.hp <= 0 ||
    hasStatus(petState, 'dying') ||
    (petState.extraBadges ?? []).includes('dead')
  ) {
    return {
      ...sightReach,
      reachable: false,
      reason: '宠物已倒下',
      tagText: ' [已倒下]',
    };
  }

  if (
    hasStatus(petState, 'helpless') ||
    hasStatus(petState, 'paralyzed') ||
    hasStatus(petState, 'cowering')
  ) {
    return {
      ...sightReach,
      reachable: false,
      reason: '宠物失能无法响应指令',
      tagText: ' [失能无法响应]',
    };
  }

  // 宠物耳聋时无法听取口令或狗哨，仅限 2 格视线内用手势下令
  if (hasStatus(petState, 'deafened')) {
    const canGesture = sightReach.reachable && sightReach.distanceGrids <= DEAF_GESTURE_ORDER_RANGE_GRIDS;
    if (canGesture) {
      return {
        ...sightReach,
        reachable: true,
        tagText: ` (${sightReach.distanceGrids}格，近距手势)`,
      };
    }
    return {
      ...sightReach,
      reachable: false,
      reason: `宠物耳聋，需贴近 ${DEAF_GESTURE_ORDER_RANGE_GRIDS} 格视线内手势传令`,
      tagText: ` [宠物耳聋：需 ${DEAF_GESTURE_ORDER_RANGE_GRIDS} 格视线内手势]`,
    };
  }

  // 启用狗哨或高声呼哨：允许穿透跨层与墙体阻隔传令
  if (useWhistle) {
    const maxWhistleRange = hasDogWhistleGear
      ? DOG_WHISTLE_GEAR_RANGE_GRIDS
      : LOUD_WHISTLE_ORDER_RANGE_GRIDS;
    if (dist <= maxWhistleRange) {
      const throughWall = !sightReach.reachable;
      return {
        reachable: true,
        isCrossFloor: noLosReach.isCrossFloor,
        distanceGrids: dist,
        tagText: ` (${dist}格${throughWall ? '，哨音隔障传令' : ''})`,
      };
    }
    return {
      reachable: false,
      isCrossFloor: noLosReach.isCrossFloor,
      distanceGrids: dist,
      reason: `超出哨音传令距离 (${dist}/${maxWhistleRange}格)`,
      tagText: ` [超距 ${dist}/${maxWhistleRange}格]`,
    };
  }

  // 常规口令（12 格且需视线）：若仅因隔墙/跨层无视线被挡且在哨音可达距离内，给出吹哨引导
  if (!sightReach.reachable && dist <= DOG_WHISTLE_GEAR_RANGE_GRIDS) {
    const isBlockedByLos = sightReach.reason?.includes('视线') || dist <= BASIC_VOICE_ORDER_RANGE_GRIDS;
    if (isBlockedByLos) {
      return {
        ...sightReach,
        tagText: ` (${dist}格) [视线受阻，可勾选吹哨传令]`,
      };
    }
  }

  return sightReach;
}

/**
 * 主人回合开始时，校验动物伙伴身上的持续指令是否继续自动维持
 * （规则书第五章：持续指令免费维持，直至目标倒下、脱离视野或主人重新切换指令为止）
 */
export function evaluateSustainedAnimalOrderOnOwnerTurnStart(params: {
  petState: TokenCombatMetadata;
  petName: string;
  tokensById: Record<
    string,
    {
      state: TokenCombatMetadata;
      visible?: boolean;
    }
  >;
  activeDestructibleIds?: Set<string>;
  droppedItemIds?: Set<string>;
}): { shouldContinue: boolean; expireReason?: string } {
  const {
    petState,
    petName,
    tokensById,
    activeDestructibleIds,
    droppedItemIds,
  } = params;
  const order = petState.animalOrder;
  if (!order?.active) {
    return { shouldContinue: false };
  }

  if (petState.animalOrderShaken) {
    return {
      shouldContinue: false,
      expireReason: `【${petName}】因遭受重伤受惊动摇，原持续指令已中断，等待主人以特殊指令重新收束`,
    };
  }

  // 追击扑咬、强推扑咬怪谈、复杂战技牵制：检查锁定的敌方目标是否已倒下或脱离视野
  if (
    (order.kind === 'attack' ||
      order.kind === 'special_mythos' ||
      order.kind === 'special_maneuver') &&
    order.targetTokenId
  ) {
    const target = tokensById[order.targetTokenId];
    const tName = order.targetName ?? '锁定目标';
    if (
      !target ||
      target.state.hp <= 0 ||
      (target.state.extraBadges ?? []).includes('dead')
    ) {
      return {
        shouldContinue: false,
        expireReason: `目标【${tName}】已倒下，【${petName}】解除追击转入待命`,
      };
    }
    if (
      target.visible === false ||
      target.state.hiddenFromPlayers ||
      hasStatus(target.state, 'invisible')
    ) {
      return {
        shouldContinue: false,
        expireReason: `目标【${tName}】已脱离视野，【${petName}】失去目标转入待命`,
      };
    }
  }

  // 警戒护卫：若被护卫的同伴彻底阵亡退场或离开场景，则解除指令（濒死倒地仍继续护主）
  if (order.kind === 'guard' && order.targetTokenId) {
    const ward = tokensById[order.targetTokenId];
    const wName = order.targetName ?? '护卫对象';
    if (!ward || (ward.state.extraBadges ?? []).includes('dead')) {
      return {
        shouldContinue: false,
        expireReason: `护卫对象【${wName}】已不在战列，【${petName}】转入待命`,
      };
    }
  }

  // 撞击彩色场地道具：若该场地道具已被破坏，自动完成指令转入待命
  if (
    order.kind === 'special_smash_prop' &&
    order.targetDestructibleId &&
    activeDestructibleIds
  ) {
    if (!activeDestructibleIds.has(order.targetDestructibleId)) {
      const pName = order.targetName ?? '场地物件';
      return {
        shouldContinue: false,
        expireReason: `目标物件【${pName}】已被摧毁，【${petName}】完成指令转入待命`,
      };
    }
  }

  // 穿越险境叼取物品：若尚未叼起物品，且锁定的地面掉落物已被他人捡走，则解除指令
  if (
    order.kind === 'special_fetch' &&
    !petState.animalCarriedDrop &&
    order.targetDropId &&
    droppedItemIds
  ) {
    if (!droppedItemIds.has(order.targetDropId)) {
      const dName = order.targetName ?? '目标掉落物';
      return {
        shouldContinue: false,
        expireReason: `地面上的【${dName}】已被拾走，【${petName}】转入待命`,
      };
    }
  }

  return { shouldContinue: true };
}

/**
 * 判断动物伙伴在当前指令状态下是否解锁「叼起物品 (pickup_item)」动作
 */
export function canAnimalUseFetchPickup(token: TokenCombatMetadata): boolean {
  return (
    token.animalOrder?.active === true &&
    token.animalOrder.kind === 'special_fetch' &&
    !token.animalCarriedDrop
  );
}

/**
 * 判断动物伙伴在当前指令下某项动作是否因指令纪律被锁定（例如【撤退召回】期间禁止主动进攻）
 */
export function getAnimalOrderActionRestriction(
  token: TokenCombatMetadata,
  actionId: CombatActionId
): string | undefined {
  const order = token.animalOrder;
  if (!order?.active) return undefined;

  if (order.kind === 'recall' || order.kind === 'move_heel') {
    const offensiveSet = new Set<CombatActionId>([
      'melee_attack',
      'combat_maneuver',
      'charge',
      'coup_de_grace',
    ]);
    if (offensiveSet.has(actionId)) {
      return '当前执行【撤退召回】指令：禁止主动进攻，请移动返回主人身边或开启【全防御】安全撤离';
    }
  }

  if (
    actionId === 'combat_maneuver' &&
    !hasStatus(token, 'grappled') &&
    order.kind !== 'special_maneuver' &&
    order.kind !== 'special'
  ) {
    return '常规指令仅支持基础撕咬与护卫，执行绊摔或擒抱等复杂战技需主人下达【特殊指令：战技牵制】';
  }

  return undefined;
}

/**
 * 生成动物伙伴当前指令的直观短徽章文案
 */
export function formatAnimalOrderSummary(
  order?: AnimalOrderState,
  carriedDropLabel?: string,
  shaken?: boolean
): string {
  if (shaken && !order?.active) {
    return '重伤动摇（需特殊指令收束）';
  }
  if (!order?.active) {
    return carriedDropLabel ? `待命（叼着：${carriedDropLabel}）` : '原地待命';
  }
  const targetSuffix = order.targetName ? ` → ${order.targetName}` : '';
  switch (order.kind) {
    case 'attack':
      return order.targetName ? `追击扑咬${targetSuffix}` : '自由追击';
    case 'guard':
      return `警戒护卫${targetSuffix || '（主人）'}`;
    case 'recall':
    case 'move_heel':
      return `撤退召回${targetSuffix}`;
    case 'watch':
      return '警戒待命';
    case 'special_mythos':
      return order.targetName ? `无畏扑咬${targetSuffix}` : '自由追击（无畏怪谈）';
    case 'special_maneuver': {
      const mLabel = order.maneuverFocus === 'grapple' ? '擒抱牵制' : '绊摔牵制';
      return order.targetName ? `${mLabel}${targetSuffix}` : `${mLabel}（自由目标）`;
    }
    case 'special_fetch':
      return carriedDropLabel
        ? `寻回中（已叼起：${carriedDropLabel}）`
        : `叼取寻回${targetSuffix}`;
    case 'special_smash_prop':
      return `撞击物件${targetSuffix}`;
    case 'special_regroup':
      return `重收束护卫${targetSuffix}`;
    case 'special':
    default:
      return order.label || '特殊指令';
  }
}
