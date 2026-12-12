import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import type { SuccessLevel } from '../types/rules';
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

/**
 * 判定角色执行【侦查 (spot_hidden)】或【聆听 (listen)】时的感官受阻与惩罚骰：
 * - 【目盲】禁止视觉侦查；【耳聋】禁止听觉聆听；
 * - 【目眩】进行视觉侦查承受 +1 惩罚骰；
 * - 【惊惧 / 恐慌 / 战栗 / 恶心 / 力竭】承受 +1 惩罚骰。
 */
export function evaluatePerceptionAbility(
  token: TokenCombatMetadata,
  skillKey: 'spot_hidden' | 'listen'
): {
  blocked: boolean;
  disabledReason?: string;
  penaltyDice: number;
  modNotes: string[];
} {
  if (skillKey === 'spot_hidden' && hasStatus(token, 'blinded')) {
    return {
      blocked: true,
      disabledReason: '处于【目盲】状态，无法进行视觉侦查',
      penaltyDice: 0,
      modNotes: [],
    };
  }
  if (skillKey === 'listen' && hasStatus(token, 'deafened')) {
    return {
      blocked: true,
      disabledReason: '处于【耳聋】状态，无法进行听觉聆听',
      penaltyDice: 0,
      modNotes: [],
    };
  }

  let penalty = 0;
  const modNotes: string[] = [];
  if (skillKey === 'spot_hidden' && hasStatus(token, 'dazzled')) {
    penalty += 1;
    modNotes.push('目眩 +1 惩罚骰');
  }
  if (
    hasStatus(token, 'frightened') ||
    hasStatus(token, 'panicked') ||
    hasStatus(token, 'shaken') ||
    hasStatus(token, 'sickened') ||
    hasStatus(token, 'exhausted')
  ) {
    penalty += 1;
    modNotes.push('负面状态干扰 +1 惩罚骰');
  }

  return {
    blocked: false,
    penaltyDice: Math.min(3, penalty),
    modNotes,
  };
}

function getSuccessRank(level: SuccessLevel): number {
  switch (level) {
    case 'critical':
      return 4;
    case 'extreme':
      return 3;
    case 'hard':
      return 2;
    case 'regular':
      return 1;
    default:
      return 0;
  }
}

/**
 * 判定主动【侦查 / 聆听】是否识破敌方【潜行（偷袭就绪）】：
 * - 察觉方未成功（失败/大失败）绝不识破；
 * - 察觉方成功等级高于潜行等级则直接识破；
 * - 成功等级相同时，按 CoC 7e 对抗标准比较双方技能值（察觉方技能 >= 潜行方技能则识破）。
 */
export function doesPerceptionBreakStealth(params: {
  observerLevel: SuccessLevel;
  observerSkill: number;
  stealtherMeta?: {
    level: SuccessLevel;
    rollTotal: number;
    skillTarget: number;
  };
}): boolean {
  const obsRank = getSuccessRank(params.observerLevel);
  if (obsRank <= 0) return false;

  const stealthRank = params.stealtherMeta
    ? getSuccessRank(params.stealtherMeta.level)
    : 1;
  if (obsRank > stealthRank) return true;
  if (obsRank < stealthRank) return false;

  const stealthSkill = params.stealtherMeta?.skillTarget ?? 50;
  return params.observerSkill >= stealthSkill;
}
