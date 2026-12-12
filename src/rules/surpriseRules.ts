import type {
  CharacterProfile,
  SurpriseAmbushRoll,
  SurpriseBenchmarkMode,
  SurpriseCheckSession,
  SurpriseEnvMode,
  SurpriseFixedDiff,
  SurpriseRollLevel,
} from '../types/metadata';
import { isSuccessLevel, meetsDifficulty } from './diceEngine';

const SURPRISE_LEVEL_RANK: Record<SurpriseRollLevel, number> = {
  fumble: 0,
  fail: 1,
  regular: 2,
  hard: 3,
  extreme: 4,
  critical: 5,
};

export interface SurpriseUnitInfo {
  tokenId: string;
  charId: string;
  name: string;
  faction: 'pc' | 'enemy' | 'neutral';
  profile?: CharacterProfile;
}

export interface SurpriseSkillModifier {
  skill: 'spot_hidden' | 'listen';
  skillValue: number;
  bonusDice: number;
  penaltyDice: number;
  notes: string[];
}

export const SURPRISE_ENV_LABELS: Record<SurpriseEnvMode, string> = {
  open: '开阔常规（侦查 / 聆听自由二选一）',
  visual_blocked: '视觉受阻（全黑/盲区/浓雾：无暗视侦查 +1 惩罚骰）',
  audio_blocked: '听觉受阻（暴雨/轰鸣/无声潜伏：聆听 +1 惩罚骰）',
};

export const SURPRISE_BENCHMARK_LABELS: Record<SurpriseBenchmarkMode, string> = {
  lowest_stealth: '埋伏组最低潜行（木桶效应，推荐）',
  leader_stealth: '指定领队潜行',
  fixed_difficulty: '固定环境难度（非生物陷阱 / 突发事件）',
};

export const SURPRISE_FIXED_DIFF_LABELS: Record<SurpriseFixedDiff, string> = {
  regular: '常规成功',
  hard: '困难成功',
  extreme: '极难成功',
};

export function getUnitStealthValue(profile?: CharacterProfile): number {
  return profile?.skills.stealth ?? 20;
}

export function getUnitPerceptionValue(
  profile: CharacterProfile | undefined,
  skill: 'spot_hidden' | 'listen'
): number {
  if (skill === 'spot_hidden') return profile?.skills.spot_hidden ?? 25;
  return profile?.skills.listen ?? 20;
}

export function evaluateSurpriseSkillModifier(
  envMode: SurpriseEnvMode,
  skill: 'spot_hidden' | 'listen',
  profile?: CharacterProfile
): SurpriseSkillModifier {
  const skillValue = getUnitPerceptionValue(profile, skill);
  let bonusDice = 0;
  let penaltyDice = 0;
  const notes: string[] = [];

  if (profile?.kind === 'animal') {
    bonusDice += 1;
    notes.push('动物敏锐感官 +1 奖励骰');
  }

  if (envMode === 'visual_blocked' && skill === 'spot_hidden') {
    if (profile?.vision === 'darkvision') {
      notes.push('黑暗视觉豁免视觉受阻');
    } else {
      penaltyDice += 1;
      notes.push('视觉受阻侦查 +1 惩罚骰');
    }
  } else if (envMode === 'audio_blocked' && skill === 'listen') {
    penaltyDice += 1;
    notes.push('听觉受阻聆听 +1 惩罚骰');
  }

  return {
    skill,
    skillValue,
    bonusDice,
    penaltyDice,
    notes,
  };
}

export function pickLowestStealthAmbusher(
  ambushers: SurpriseUnitInfo[]
): { unit: SurpriseUnitInfo; stealth: number } | null {
  if (ambushers.length === 0) return null;
  let best = ambushers[0];
  let bestVal = getUnitStealthValue(best.profile);
  for (let i = 1; i < ambushers.length; i += 1) {
    const val = getUnitStealthValue(ambushers[i].profile);
    if (val < bestVal) {
      best = ambushers[i];
      bestVal = val;
    }
  }
  return { unit: best, stealth: bestVal };
}

export function compareSurpriseOpposed(params: {
  defenderLevel: SurpriseRollLevel;
  defenderSkillValue: number;
  ambushRoll: SurpriseAmbushRoll;
  bothFailCancelsAmbush: boolean;
}): { aware: boolean; reason: string } {
  const { defenderLevel, defenderSkillValue, ambushRoll, bothFailCancelsAmbush } = params;

  if (ambushRoll.mode === 'fixed_difficulty') {
    const diff = ambushRoll.fixedDifficulty ?? 'regular';
    const passed = meetsDifficulty(defenderLevel, diff);
    return {
      aware: passed,
      reason: passed
        ? `达到固定难度【${SURPRISE_FIXED_DIFF_LABELS[diff]}】，察觉危险`
        : `未达固定难度【${SURPRISE_FIXED_DIFF_LABELS[diff]}】，陷入突袭措手不及`,
    };
  }

  const ambushSucceeded = isSuccessLevel(ambushRoll.level);
  const defenderSucceeded = isSuccessLevel(defenderLevel);

  if (!ambushSucceeded) {
    if (bothFailCancelsAmbush) {
      return {
        aware: true,
        reason: '埋伏方潜行失败暴露行踪，直接察觉',
      };
    }
    if (defenderSucceeded) {
      return {
        aware: true,
        reason: '防守方察觉成功且埋伏方潜行失败',
      };
    }
    return {
      aware: false,
      reason: '双方皆败（维持现状），未能反应过来',
    };
  }

  if (!defenderSucceeded) {
    return {
      aware: false,
      reason: '埋伏方潜行成功而防守方未过检，陷入突袭措手不及',
    };
  }

  const defRank = SURPRISE_LEVEL_RANK[defenderLevel];
  const ambRank = SURPRISE_LEVEL_RANK[ambushRoll.level];

  if (defRank > ambRank) {
    return {
      aware: true,
      reason: '防守方成功等级更高，及时识破埋伏',
    };
  }
  if (defRank < ambRank) {
    return {
      aware: false,
      reason: '埋伏方潜行成功等级更高，陷入突袭措手不及',
    };
  }

  const ambSkill = ambushRoll.skillValue ?? 20;
  if (defenderSkillValue > ambSkill) {
    return {
      aware: true,
      reason: `同级平局比技能值（${defenderSkillValue} > ${ambSkill}），防守方识破埋伏`,
    };
  }
  if (defenderSkillValue < ambSkill) {
    return {
      aware: false,
      reason: `同级平局比技能值（${defenderSkillValue} < ${ambSkill}），埋伏方占优`,
    };
  }
  return {
    aware: false,
    reason: `同级且技能值相同（${defenderSkillValue}），埋伏方凭先手优势胜出`,
  };
}

export function decideSurpriseOutcome(params: {
  allTokenIds: string[];
  ambusherTokenIds: string[];
  awareDefenderTokenIds: string[];
  ambushExposed?: boolean;
}): {
  shouldSkipSurpriseRound: boolean;
  activeTokenIds: string[];
  surprisedTokenIds: string[];
} {
  const ambusherSet = new Set(params.ambusherTokenIds);
  const awareSet = new Set(params.awareDefenderTokenIds);
  const defenderIds = params.allTokenIds.filter((id) => !ambusherSet.has(id));

  if (params.ambushExposed || defenderIds.length === 0) {
    return {
      shouldSkipSurpriseRound: true,
      activeTokenIds: [...params.allTokenIds],
      surprisedTokenIds: [],
    };
  }

  const surprisedTokenIds = defenderIds.filter((id) => !awareSet.has(id));
  const shouldSkipSurpriseRound = surprisedTokenIds.length === 0;
  const activeTokenIds = params.allTokenIds.filter((id) => !surprisedTokenIds.includes(id));

  return {
    shouldSkipSurpriseRound,
    activeTokenIds,
    surprisedTokenIds,
  };
}

export function createInitialSurpriseSession(
  units: SurpriseUnitInfo[]
): SurpriseCheckSession {
  const enemyIds = units.filter((u) => u.faction === 'enemy').map((u) => u.tokenId);
  const defaultAmbushers = enemyIds.length > 0 ? enemyIds : [];
  return {
    active: true,
    ambusherTokenIds: defaultAmbushers,
    envMode: 'open',
    benchmarkMode: 'lowest_stealth',
    leaderTokenId: defaultAmbushers[0],
    fixedDifficulty: 'regular',
    ambushBonusDice: 0,
    ambushPenaltyDice: 0,
    bothFailCancelsAmbush: true,
    defenderRolls: {},
  };
}
