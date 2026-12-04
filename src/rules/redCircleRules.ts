import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import type { DiceRollResult } from '../types/rules';
import { formatRollSummary, rollCoCCheck } from './diceEngine';
import { resolveOpposedCheck } from './opposedRoll';
import { clearRedCircleFromToken } from './statusRules';

export type StealRedCircleSkillKey = 'str' | 'fighting_brawl' | 'persuade' | 'intimidate';

export const STEAL_RED_CIRCLE_SKILLS: Array<{
  key: StealRedCircleSkillKey;
  label: string;
}> = [
  { key: 'str', label: '力量 STR（强行拽离）' },
  { key: 'fighting_brawl', label: '斗殴（格挡切入）' },
  { key: 'persuade', label: '说服（大喊唤醒）' },
  { key: 'intimidate', label: '恐吓（怒喝抢仇恨）' },
];

export function getRescuerSkillValue(
  profile: CharacterProfile | undefined,
  skillKey: StealRedCircleSkillKey
): number {
  if (!profile) return 50;
  if (skillKey === 'str') return profile.stats.str ?? 50;
  if (skillKey === 'fighting_brawl') return profile.skills.fighting_brawl ?? 50;
  if (skillKey === 'persuade') {
    const skillsMap = profile.skills as Record<string, number | undefined>;
    return skillsMap.persuade ?? skillsMap.psychoanalysis ?? 35;
  }
  return profile.skills.intimidate ?? 30;
}

export function hasAltruismStealBonus(
  state: TokenCombatMetadata,
  profile?: CharacterProfile
): boolean {
  return (
    state.anomalyId === 'altruism' &&
    Boolean(profile?.feats.includes('solidified_madness'))
  );
}

/** 判定守方在面对此次攻击时是否承受红圈孤身闪避 +1 惩罚骰 */
export function isRedCircleSoloDodgePenaltyActive(params: {
  defenderState?: TokenCombatMetadata;
  defenderProfile?: CharacterProfile;
  attackerTokenId?: string;
  defenseMode: string;
  defenderNearbyAllies: number;
}): boolean {
  const {
    defenderState,
    defenderProfile,
    attackerTokenId,
    defenseMode,
    defenderNearbyAllies,
  } = params;
  if (!defenderState?.redCircle.active) return false;
  if (!defenderState.redCircle.penaltyOnLockerAttack) return false;
  if (defenseMode !== 'dodge') return false;
  if (defenderNearbyAllies > 0) return false;
  if (defenderProfile?.feats.includes('solo_iron_will')) return false;
  const lockerId = defenderState.redCircle.lockerTokenId;
  if (lockerId && attackerTokenId && lockerId !== attackerTokenId) return false;
  return true;
}

export interface StealRedCircleOutcome {
  success: boolean;
  cleanBreakWithoutTransfer: boolean;
  rescuerRoll: DiceRollResult;
  lockerRoll: DiceRollResult;
  nextAllyState: TokenCombatMetadata;
  nextRescuerState: TokenCombatMetadata;
  summary: string;
}

/**
 * 结算标准动作【强扯红圈锁定】：
 * - 救援者（STR/斗殴/说服/恐吓，固化疯狂【利他】自动 +1 奖骰）对抗锁定者 POW
 * - 胜出：立刻解除同伴红圈与措手不及；常规胜出将红圈承接转移至救援者（大成功可直接拉脱免承接）
 */
export function resolveStealRedCircleCheck(params: {
  rescuerState: TokenCombatMetadata;
  rescuerProfile?: CharacterProfile;
  allyState: TokenCombatMetadata;
  skillKey: StealRedCircleSkillKey;
  lockerPow: number;
  lockerTokenId?: string;
  bonusDice?: number;
  penaltyDice?: number;
  transferLockToRescuer?: boolean;
}): StealRedCircleOutcome {
  const {
    rescuerState,
    rescuerProfile,
    allyState,
    skillKey,
    lockerPow,
    lockerTokenId,
    bonusDice = 0,
    penaltyDice = 0,
    transferLockToRescuer = true,
  } = params;

  const altruismBonus = hasAltruismStealBonus(rescuerState, rescuerProfile) ? 1 : 0;
  const rescuerTarget = getRescuerSkillValue(rescuerProfile, skillKey);

  const rescuerRoll = rollCoCCheck({
    target: rescuerTarget,
    bonusDice: Math.min(3, Math.max(0, bonusDice) + altruismBonus),
    penaltyDice: Math.min(3, Math.max(0, penaltyDice)),
  });
  const lockerRoll = rollCoCCheck({
    target: Math.max(5, Math.min(99, lockerPow || 60)),
  });

  const opposed = resolveOpposedCheck(rescuerRoll, lockerRoll, 'maneuver');
  const success = opposed.winner === 'attacker';

  if (!success) {
    return {
      success: false,
      cleanBreakWithoutTransfer: false,
      rescuerRoll,
      lockerRoll,
      nextAllyState: allyState,
      nextRescuerState: rescuerState,
      summary: `救援方 ${formatRollSummary(rescuerRoll)} VS 锁定方POW ${formatRollSummary(lockerRoll)} => ${opposed.reason}（强扯未能挣脱，同伴仍处于红圈锁定）`,
    };
  }

  const nextAllyState = clearRedCircleFromToken(allyState);
  const cleanBreakWithoutTransfer =
    rescuerRoll.level === 'critical' || !transferLockToRescuer;
  const effectiveLockerId = lockerTokenId ?? allyState.redCircle.lockerTokenId;

  const nextRescuerState: TokenCombatMetadata = cleanBreakWithoutTransfer
    ? rescuerState
    : {
        ...rescuerState,
        redCircle: {
          active: true,
          lockerTokenId: effectiveLockerId,
          realityCheckPassed: false,
          penaltyOnLockerAttack: true,
        },
      };

  const transferDesc =
    rescuerRoll.level === 'critical'
      ? '【大成功·极限拉脱】成功解除同伴红圈与措手不及，且双方均未承接红圈锁定！'
      : cleanBreakWithoutTransfer
      ? '成功解除同伴红圈与措手不及（未转移锁定）'
      : '成功解除同伴红圈与措手不及，红圈锁定已转移至救援者自身（请紧接着进行 POW 现实检定）';

  return {
    success: true,
    cleanBreakWithoutTransfer,
    rescuerRoll,
    lockerRoll,
    nextAllyState,
    nextRescuerState,
    summary: `救援方 ${formatRollSummary(rescuerRoll)}${altruismBonus > 0 ? '[利他+1奖]' : ''} VS 锁定方POW ${formatRollSummary(lockerRoll)} => ${transferDesc}`,
  };
}
