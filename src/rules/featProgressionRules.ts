import type { CharacterProfile } from '../types/metadata';
import type { AnomalyId, FeatId, SkillKey } from '../types/rules';
import { FEAT_CATALOG } from './featCatalog';

export interface FeatPointBreakdown {
  /** 当前总可用专长点 */
  totalAvailable: number;
  /** 可投入「被掰弯的硬币」的普通专长点 */
  normalPoints: number;
  /** 不可再投硬币的专长点（硬币赌出 + 免费重训退还） */
  nonGamblePoints: number;
  /** 累计获得专长点（供千招百式计算每战次数） */
  totalEarned: number;
  /** 当前已装备专长数量 */
  unlockedCount: number;
}

export interface FeatMutationResult {
  ok: boolean;
  error?: string;
  nextProfile: CharacterProfile;
  summary: string;
}

const FEAT_LABEL_MAP = new Map<string, string>(
  FEAT_CATALOG.map((f) => [f.id, f.label])
);

export function getFeatLabelById(featId: string): string {
  return FEAT_LABEL_MAP.get(featId) ?? featId;
}

/** 仅已激活或已落剑的「达摩克里斯」不可免费退还或重训 */
export function isFeatLockedFromRetrain(
  profile: CharacterProfile,
  featId: FeatId
): boolean {
  return (
    featId === 'damocles' &&
    (profile.damocles === 'activated' || profile.damocles === 'fallen')
  );
}

/** 汇总角色当前专长点明细 */
export function getFeatPointBreakdown(profile: CharacterProfile): FeatPointBreakdown {
  const totalAvailable = Math.max(0, Math.floor(profile.featPoints ?? 0));
  const nonGamblePoints = Math.min(
    totalAvailable,
    Math.max(0, Math.floor(profile.bentCoinFeatPoints ?? 0))
  );
  const normalPoints = Math.max(0, totalAvailable - nonGamblePoints);
  const unlockedCount = profile.feats.length;
  const totalEarned = Math.max(
    Math.floor(profile.totalFeatPointsEarned ?? 0),
    unlockedCount + totalAvailable
  );
  return {
    totalAvailable,
    normalPoints,
    nonGamblePoints,
    totalEarned,
    unlockedCount,
  };
}

/**
 * 非战斗期消耗 1 点专长点解锁指定专长：
 * - 战斗轮进行中严禁学习/切换专长；
 * - 优先扣除不可投硬币的点数（硬币点/重训退还点），对玩家最友好且防止刷硬币漏洞。
 */
export function unlockFeatWithPoint(
  profile: CharacterProfile,
  featId: FeatId,
  opts: {
    combatActive: boolean;
    solidifiedAnomaly?: AnomalyId;
    quickReloadWeaponId?: string;
    expertSkill?: SkillKey;
  }
): FeatMutationResult {
  if (opts.combatActive) {
    return {
      ok: false,
      error: '战斗轮进行中禁止学习或切换专长（临阵变招请使用「千招百式」）',
      nextProfile: profile,
      summary: '',
    };
  }
  if (profile.feats.includes(featId)) {
    return {
      ok: false,
      error: `已掌握专长【${getFeatLabelById(featId)}】`,
      nextProfile: profile,
      summary: '',
    };
  }
  const bd = getFeatPointBreakdown(profile);
  if (bd.totalAvailable < 1) {
    return {
      ok: false,
      error: '当前无可用专长点（可先退还其他非锁定专长免费重训）',
      nextProfile: profile,
      summary: '',
    };
  }

  const nextFeatPoints = bd.totalAvailable - 1;
  const nextNonGamble = Math.max(0, bd.nonGamblePoints - 1);
  const nextFeats: FeatId[] = [...profile.feats, featId];
  const nextEarned = Math.max(bd.totalEarned, nextFeats.length + nextFeatPoints);

  const nextProfile: CharacterProfile = {
    ...profile,
    feats: nextFeats,
    featPoints: nextFeatPoints,
    bentCoinFeatPoints: nextNonGamble,
    totalFeatPointsEarned: nextEarned,
    ...(featId === 'solidified_madness' && opts.solidifiedAnomaly
      ? { solidifiedAnomaly: opts.solidifiedAnomaly }
      : {}),
    ...(featId === 'quick_reload' && opts.quickReloadWeaponId
      ? { quickReloadWeaponId: opts.quickReloadWeaponId }
      : {}),
    ...(opts.expertSkill ? { expertSkill: opts.expertSkill } : {}),
  };

  return {
    ok: true,
    nextProfile,
    summary: `消耗 1 专长点解锁【${getFeatLabelById(featId)}】（剩余可用 ${nextFeatPoints} 点）`,
  };
}

/**
 * 非战斗期免费退还单个专长并返还 1 点专长点：
 * - 战斗轮进行中禁止退还；
 * - 已激活/落剑的达摩克里斯不可退还；
 * - 退还的点数计入不可再投硬币额度，防止无限重训刷「被掰弯的硬币」。
 */
export function refundFeatForFree(
  profile: CharacterProfile,
  featId: FeatId,
  opts: { combatActive: boolean }
): FeatMutationResult {
  if (opts.combatActive) {
    return {
      ok: false,
      error: '战斗轮进行中禁止退还或重训专长',
      nextProfile: profile,
      summary: '',
    };
  }
  if (!profile.feats.includes(featId)) {
    return {
      ok: false,
      error: `当前未装备专长【${getFeatLabelById(featId)}】`,
      nextProfile: profile,
      summary: '',
    };
  }
  if (isFeatLockedFromRetrain(profile, featId)) {
    return {
      ok: false,
      error: '【达摩克里斯】已激活或落剑，不可退还重训',
      nextProfile: profile,
      summary: '',
    };
  }

  const bd = getFeatPointBreakdown(profile);
  const nextFeats = profile.feats.filter((f) => f !== featId);
  const nextFeatPoints = bd.totalAvailable + 1;
  const nextNonGamble = bd.nonGamblePoints + 1;

  const nextProfile: CharacterProfile = {
    ...profile,
    feats: nextFeats,
    featPoints: nextFeatPoints,
    bentCoinFeatPoints: nextNonGamble,
    totalFeatPointsEarned: bd.totalEarned,
    ...(featId === 'solidified_madness' ? { solidifiedAnomaly: undefined } : {}),
    ...(featId === 'quick_reload' ? { quickReloadWeaponId: undefined } : {}),
    ...(featId === 'damocles' ? { damocles: 'inactive' as const } : {}),
  };

  return {
    ok: true,
    nextProfile,
    summary: `免费退还【${getFeatLabelById(featId)}】并返还 1 点专长点（当前可用 ${nextFeatPoints} 点）`,
  };
}

/** 非战斗期一键免费重训全部非锁定专长 */
export function retrainAllFeatsForFree(
  profile: CharacterProfile,
  opts: { combatActive: boolean }
): FeatMutationResult {
  if (opts.combatActive) {
    return {
      ok: false,
      error: '战斗轮进行中禁止重训专长',
      nextProfile: profile,
      summary: '',
    };
  }
  const lockedFeats = profile.feats.filter((fid) => isFeatLockedFromRetrain(profile, fid));
  const refundable = profile.feats.filter((fid) => !lockedFeats.includes(fid));
  if (refundable.length === 0) {
    return {
      ok: false,
      error: lockedFeats.length > 0 ? '当前仅剩已锁定专长，无可退还项' : '当前尚未装备任何专长',
      nextProfile: profile,
      summary: '',
    };
  }

  const bd = getFeatPointBreakdown(profile);
  const nextFeatPoints = bd.totalAvailable + refundable.length;
  const nextNonGamble = bd.nonGamblePoints + refundable.length;
  const refundedSolidified = refundable.includes('solidified_madness');
  const refundedQuickReload = refundable.includes('quick_reload');
  const refundedDamocles = refundable.includes('damocles');

  const nextProfile: CharacterProfile = {
    ...profile,
    feats: lockedFeats,
    featPoints: nextFeatPoints,
    bentCoinFeatPoints: nextNonGamble,
    totalFeatPointsEarned: bd.totalEarned,
    ...(refundedSolidified ? { solidifiedAnomaly: undefined } : {}),
    ...(refundedQuickReload ? { quickReloadWeaponId: undefined } : {}),
    ...(refundedDamocles ? { damocles: 'inactive' as const } : {}),
  };

  return {
    ok: true,
    nextProfile,
    summary: `免费重训退还 ${refundable.length} 项专长，返还 ${refundable.length} 点（当前可用 ${nextFeatPoints} 点${
      lockedFeats.length > 0 ? '；已激活达摩克里斯保留锁定' : ''
    }）`,
  };
}

/** 非战斗期调整专属专长附属选项（固定疯狂预设 / 快速装填指定武器） */
export function updateFeatSubConfig(
  profile: CharacterProfile,
  patch: { solidifiedAnomaly?: AnomalyId; quickReloadWeaponId?: string },
  opts: { combatActive: boolean }
): FeatMutationResult {
  if (opts.combatActive) {
    return {
      ok: false,
      error: '战斗轮进行中禁止修改专长配置',
      nextProfile: profile,
      summary: '',
    };
  }
  const nextProfile: CharacterProfile = {
    ...profile,
    ...(patch.solidifiedAnomaly !== undefined
      ? { solidifiedAnomaly: patch.solidifiedAnomaly }
      : {}),
    ...(patch.quickReloadWeaponId !== undefined
      ? { quickReloadWeaponId: patch.quickReloadWeaponId || undefined }
      : {}),
  };
  return {
    ok: true,
    nextProfile,
    summary: '已更新专长附属配置',
  };
}
