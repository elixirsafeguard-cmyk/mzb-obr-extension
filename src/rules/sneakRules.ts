import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import { hasStatus } from './statusRules';

/** 远程偷袭最大有效距离：30 尺（6 格） */
export const SNEAK_ATTACK_MAX_RANGED_GRIDS = 6;

/** 统一检查全部 4 种措手不及来源（突袭未察觉 / 反应耗尽 / 红圈锁定 / 受控失防状态） */
export function isTokenFlatFooted(token: TokenCombatMetadata | undefined): boolean {
  if (!token) return false;
  const ff = token.turn?.flatFooted;
  const statusLock =
    Boolean(ff?.statusLock) ||
    hasStatus(token, 'helpless') ||
    hasStatus(token, 'pinned') ||
    hasStatus(token, 'cowering') ||
    hasStatus(token, 'dazed') ||
    token.anomalyId === 'berserk';
  return Boolean(
    ff?.surprise || ff?.reactionExhausted || ff?.redCircleLocked || statusLock
  );
}

/** 返回措手不及的人话原因列表，用于对抗窗与战报提示 */
export function getFlatFootedReasons(token: TokenCombatMetadata | undefined): string[] {
  if (!token) return [];
  const reasons: string[] = [];
  const ff = token.turn?.flatFooted;
  if (ff?.surprise) reasons.push('突袭未察觉');
  if (ff?.reactionExhausted) reasons.push('反应耗尽/失衡');
  if (ff?.redCircleLocked) reasons.push('仇恨锁定措手不及');
  if (
    ff?.statusLock ||
    hasStatus(token, 'helpless') ||
    hasStatus(token, 'pinned') ||
    hasStatus(token, 'cowering') ||
    hasStatus(token, 'dazed') ||
    token.anomalyId === 'berserk'
  ) {
    reasons.push('受控失防');
  }
  return reasons;
}

export interface SneakAttackContext {
  attackerState?: TokenCombatMetadata;
  attackerProfile?: CharacterProfile;
  defenderState?: TokenCombatMetadata;
  isRanged?: boolean;
  distanceGrids?: number;
  /** 可选外部偷袭标记（常规实战由潜行动作或隐匿现身写入 ambushReady 自动驱动） */
  manualAmbush?: boolean;
  /** 目标是否被近战夹击（仅在攻方配置了可选偷袭附伤时作为精准伤触发条件） */
  isFlanked?: boolean;
  /** 目标是否处于完全隐蔽（如 50% 隐形/全黑暗，按 PF1e 精准伤不可对完全隐蔽目标生效） */
  targetTotalConcealment?: boolean;
}

export interface SneakAttackEvaluation {
  /** 是否触发偷袭（暴起暗算或满足精准伤条件） */
  triggered: boolean;
  /** 是否属于「潜伏/未察觉暴起」（本击强制令目标陷入措手不及，无法闪避与反击） */
  forceDefenderFlatFooted: boolean;
  /** 可选精准附加伤害表达式（方案 A 默认 undefined，仅当角色卡明确配置了 sneakDamageFormula 且非全隐蔽时生效） */
  extraDamageFormula?: string;
  /** 攻方命中奖励骰（方案 A 严格为 0，不乱送命中奖励骰） */
  hitBonusDice: 0;
  /** 是否因超过 30 尺（6 格）远程限制而失效 */
  blockedByRange: boolean;
  /** 是否因目标完全隐蔽而取消可选精准伤 */
  precisionBlockedByConcealment: boolean;
  /** 中文原因摘要 */
  reasons: string[];
}

/**
 * PF1e 风格偷袭（方案 A）纯规则判定：
 * - 绝不给攻方命中加奖励骰；
 * - 潜伏/隐匿暴起（ambushReady / 隐形首击 / 手动偷袭）强制锁死目标本击闪避与反击（措手不及）；
 * - 额外精准伤默认关闭（仅当档案明确配置了 sneakDamageFormula 且远程 <= 6 格、非全隐蔽时附带）。
 */
export function evaluateSneakAttack(ctx: SneakAttackContext): SneakAttackEvaluation {
  const {
    attackerState,
    attackerProfile,
    defenderState,
    isRanged = false,
    distanceGrids = 1,
    manualAmbush = false,
    isFlanked = false,
    targetTotalConcealment = false,
  } = ctx;

  const ambushSources: string[] = [];
  if (attackerState?.ambushReady) ambushSources.push('潜行偷袭');
  if (attackerState && hasStatus(attackerState, 'invisible')) ambushSources.push('隐形偷袭');
  if (manualAmbush) ambushSources.push('偷袭');

  const isAmbush = ambushSources.length > 0;
  const defenderFlatFooted = isTokenFlatFooted(defenderState);
  const defenderBlinded = Boolean(defenderState && hasStatus(defenderState, 'blinded'));
  const configuredFormula = attackerProfile?.sneakDamageFormula?.trim() || undefined;

  if (isRanged && distanceGrids > SNEAK_ATTACK_MAX_RANGED_GRIDS) {
    return {
      triggered: false,
      forceDefenderFlatFooted: false,
      extraDamageFormula: undefined,
      hitBonusDice: 0,
      blockedByRange: isAmbush || Boolean(configuredFormula && (defenderFlatFooted || defenderBlinded)),
      precisionBlockedByConcealment: false,
      reasons: isAmbush
        ? [`超 30 尺(${SNEAK_ATTACK_MAX_RANGED_GRIDS}格)无法触发远程偷袭`]
        : [],
    };
  }

  const reasons: string[] = [];
  if (isAmbush) {
    reasons.push(...ambushSources);
  }
  if (defenderFlatFooted) {
    const ffReasons = getFlatFootedReasons(defenderState);
    reasons.push(ffReasons.length > 0 ? `目标措手不及(${ffReasons.join('/')})` : '目标措手不及');
  } else if (defenderBlinded) {
    reasons.push('目标目盲失防');
  } else if (isFlanked && !isRanged) {
    reasons.push('近战夹击');
  }

  const precisionEligible =
    Boolean(configuredFormula) &&
    (isAmbush || defenderFlatFooted || defenderBlinded || (isFlanked && !isRanged));
  const precisionBlockedByConcealment = precisionEligible && targetTotalConcealment;
  const extraDamageFormula =
    precisionEligible && !targetTotalConcealment ? configuredFormula : undefined;

  const triggered = isAmbush || Boolean(extraDamageFormula);

  return {
    triggered,
    forceDefenderFlatFooted: isAmbush,
    extraDamageFormula,
    hitBonusDice: 0,
    blockedByRange: false,
    precisionBlockedByConcealment,
    reasons,
  };
}
