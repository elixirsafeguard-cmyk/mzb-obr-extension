import type {
  CharacterProfile,
  EquipmentSlotType,
  EquippedHandsState,
  InventoryItem,
  InventoryNvgSpec,
  TokenCombatMetadata,
} from '../types/metadata';
import type { TurnActionState, TurnDerivedLimits } from '../types/actionStateMachine';
import { getEffectiveHands } from './handEquipment';

export interface ActiveNvgInfo {
  item: InventoryItem;
  spec: InventoryNvgSpec;
  effectiveRangeGrids: number;
}

export interface EffectiveEquipmentSummary {
  baseArmor: number;
  gearArmor: number;
  totalArmor: number;
  totalMovPenalty: number;
  effectiveMov: number;
  headItem?: InventoryItem;
  torsoItem?: InventoryItem;
  heldInventoryItems: InventoryItem[];
  activeNvg?: ActiveNvgInfo;
}

export function getItemEquipSlot(item: InventoryItem): EquipmentSlotType | undefined {
  if (item.equipSlot) return item.equipSlot;
  if (item.nvgSpec) return 'head';
  if (item.lightSpec) {
    if (/头灯|矿灯|帽灯|头盔灯/.test(item.name)) return 'head';
    if (/照明弹|荧光棒/.test(item.name)) return undefined;
    return 'hand';
  }
  return undefined;
}

export function getActiveHeadNvg(profile?: CharacterProfile): ActiveNvgInfo | undefined {
  if (!profile) return undefined;
  const headId = profile.equippedGear?.head;
  if (!headId) return undefined;
  const headItem = (profile.inventory ?? []).find((x) => x.id === headId);
  if (!headItem?.nvgSpec?.active) return undefined;
  const spec = headItem.nvgSpec;
  const effectiveRangeGrids = spec.irBoost
    ? Math.max(1, spec.irRangeGrids ?? 24)
    : Math.max(1, spec.visionRangeGrids || 12);
  return { item: headItem, spec, effectiveRangeGrids };
}

/** 汇总 4 槽位装备带来的护甲、重甲 MOV 惩罚与夜视仪激活状态 */
export function computeEffectiveEquipment(
  profile?: CharacterProfile,
  state?: TokenCombatMetadata
): EffectiveEquipmentSummary {
  const baseArmor = Math.max(0, profile?.stats.armor ?? 0);
  const inv = profile?.inventory ?? [];
  const headId = profile?.equippedGear?.head ?? null;
  const torsoId = profile?.equippedGear?.torso ?? null;

  const headItem = headId ? inv.find((x) => x.id === headId) : undefined;
  const torsoItem = torsoId ? inv.find((x) => x.id === torsoId) : undefined;

  const heldIds = new Set<string>();
  if (state && profile?.kind !== 'animal') {
    const hands = getEffectiveHands(state, profile);
    if (hands.left) heldIds.add(hands.left);
    if (hands.right) heldIds.add(hands.right);
  }
  const heldInventoryItems = inv.filter((x) => heldIds.has(x.id));

  // 去重汇总已穿戴头部/躯干与手持物品的护甲和 MOV 惩罚
  const counted = new Map<string, InventoryItem>();
  if (headItem) counted.set(headItem.id, headItem);
  if (torsoItem) counted.set(torsoItem.id, torsoItem);
  for (const hi of heldInventoryItems) {
    counted.set(hi.id, hi);
  }

  let gearArmor = 0;
  let totalMovPenalty = 0;
  for (const item of counted.values()) {
    if (typeof item.armorValue === 'number' && item.armorValue > 0) {
      gearArmor += item.armorValue;
    }
    if (typeof item.movPenalty === 'number' && item.movPenalty > 0) {
      totalMovPenalty += item.movPenalty;
    }
  }

  const baseMov = profile?.stats.mov ?? 7;
  const effectiveMov = Math.max(1, baseMov - totalMovPenalty);
  const activeNvg = getActiveHeadNvg(profile);

  return {
    baseArmor,
    gearArmor,
    totalArmor: baseArmor + gearArmor,
    totalMovPenalty,
    effectiveMov,
    headItem,
    torsoItem,
    heldInventoryItems,
    activeNvg,
  };
}

/** 查找可用空手（优先选左手以保留右手主武器；若双空则左手） */
export function findEmptyHandSlot(hands: EquippedHandsState): 'left' | 'right' | null {
  if (!hands.left) return 'left';
  if (!hands.right) return 'right';
  return null;
}

export type LightActionCostKind = 'free' | 'move' | 'half_move_surplus' | 'paris_move';

export interface LightActivationPlan {
  allowed: boolean;
  reason?: string;
  costKind: LightActionCostKind;
  targetHand?: 'left' | 'right';
  autoWearHead?: boolean;
}

/**
 * 判定点亮光源道具时的装备槽占手与动作经济：
 * - 头戴光源（头灯）：已佩戴则自由动作；未佩戴且头部空则自动佩戴（战斗中同样需按身上/背包耗移动动作）
 * - 手持光源（手电/提灯/打火机）：
 *   - 已在手中：自由动作（跨回合可用）
 *   - 未在手中：自动拿进空手（双手已满拦截）；战斗中身上衣兜=移动动作（可半速留余），背包=移动动作（不可半速留余）
 */
export function planLightActivation(params: {
  item: InventoryItem;
  profile?: CharacterProfile;
  state: TokenCombatMetadata;
  combatActive: boolean;
  isOffTurn: boolean;
  isGm: boolean;
  limits?: Pick<TurnDerivedLimits, 'isHalfMoveSurplusActive'>;
}): LightActivationPlan {
  const { item, profile, state, combatActive, isOffTurn, isGm, limits } = params;
  const slot = getItemEquipSlot(item);

  // 投掷类无槽位光源（照明弹/荧光棒）
  if (!slot) {
    return { allowed: true, costKind: 'free' };
  }

  // 头戴光源（头灯）
  if (slot === 'head') {
    const headId = profile?.equippedGear?.head ?? null;
    if (headId === item.id) {
      return { allowed: true, costKind: 'free' };
    }
    if (headId && headId !== item.id) {
      const wornName = (profile?.inventory ?? []).find((x) => x.id === headId)?.name ?? '头部装备';
      return {
        allowed: false,
        costKind: 'free',
        reason: `头部槽已被【${wornName}】占用，请先在装备槽卸下再佩戴头灯`,
      };
    }
    // 头部为空：自动佩戴头灯
    if (!combatActive) {
      return { allowed: true, costKind: 'free', autoWearHead: true };
    }
    if (isOffTurn && !isGm) {
      return {
        allowed: false,
        costKind: 'move',
        reason: '非本人回合无法掏出并佩戴未戴好的头灯（已戴在头上的头灯可随时自由开关）',
      };
    }
    return evaluateDrawMoveCost(item, state.turn, limits, { autoWearHead: true });
  }

  // 手持光源（手电/提灯/火把/打火机）
  const hands = getEffectiveHands(state, profile);
  if (hands.left === item.id || hands.right === item.id) {
    return { allowed: true, costKind: 'free' };
  }

  const emptyHand = findEmptyHandSlot(hands);
  if (!emptyHand) {
    return {
      allowed: false,
      costKind: 'free',
      reason: '双手已满，请先收起或丢弃手中一件武器再拿取并开启手持光源',
    };
  }

  if (!combatActive) {
    return { allowed: true, costKind: 'free', targetHand: emptyHand };
  }

  if (isOffTurn && !isGm) {
    return {
      allowed: false,
      costKind: 'move',
      reason: '非本人回合无法消耗移动动作掏出收起的手持光源（已握在手中时可随时自由开关）',
    };
  }

  return evaluateDrawMoveCost(item, state.turn, limits, { targetHand: emptyHand });
}

function evaluateDrawMoveCost(
  item: InventoryItem,
  turn: TurnActionState,
  limits: Pick<TurnDerivedLimits, 'isHalfMoveSurplusActive'> | undefined,
  extra: { targetHand?: 'left' | 'right'; autoWearHead?: boolean }
): LightActivationPlan {
  if (!turn.moveUsed && !turn.fullRoundUsed) {
    return { allowed: true, costKind: 'move', ...extra };
  }
  if (item.location === 'carried' && limits?.isHalfMoveSurplusActive) {
    return { allowed: true, costKind: 'half_move_surplus', ...extra };
  }
  if (turn.parisExtraSlotAvailable === 'move') {
    return { allowed: true, costKind: 'paris_move', ...extra };
  }
  return {
    allowed: false,
    costKind: 'move',
    reason:
      item.location === 'backpack'
        ? '本轮移动动作已耗尽，无法翻背包掏出光源（背包物品不可半速留余）'
        : '本轮移动动作已耗尽且未触发半速留余，无法掏出收起的光源',
  };
}

import { pushUndoSnapshot } from './actionStateMachine';

/** 将光源掏出消耗应用到本回合动作状态（自动压入撤回栈与手部快照） */
export function applyLightCostToTurn(
  turn: TurnActionState,
  costKind: LightActionCostKind,
  itemName: string,
  prevHandsSnapshot?: { left: string | null; right: string | null; initialized?: boolean }
): TurnActionState {
  if (costKind === 'free') return turn;
  const pushed = pushUndoSnapshot(turn, prevHandsSnapshot);
  const next: TurnActionState = {
    ...pushed,
    flatFooted: { ...pushed.flatFooted },
    turnRecords: [...(pushed.turnRecords ?? [])],
  };
  if (costKind === 'move') {
    next.moveUsed = true;
    next.turnRecords!.push(`移动动作取出并开启【${itemName}】`);
  } else if (costKind === 'half_move_surplus') {
    next.halfMoveBonusUsed = true;
    next.turnRecords!.push(`半速留余顺带取出并开启【${itemName}】`);
  } else if (costKind === 'paris_move') {
    next.parisExtraSlotAvailable = 'none';
    next.turnRecords!.push(`去巴黎额外移动取出并开启【${itemName}】`);
  }
  return next;
}
