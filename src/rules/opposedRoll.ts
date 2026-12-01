import type { DiceRollResult, SuccessLevel } from '../types/rules';
import { isSuccessLevel, successLevelLabel } from './diceEngine';

export type OpposedTieMode = 'dodge' | 'fight_back' | 'maneuver';
export type OpposedWinner = 'attacker' | 'defender' | 'none' | 'tie';

export const SUCCESS_RANK: Record<SuccessLevel, number> = {
  critical: 5,
  extreme: 4,
  hard: 3,
  regular: 2,
  fail: 1,
  fumble: 0,
};

export interface OpposedResolution {
  winner: OpposedWinner;
  reason: string;
}

/**
 * 标准 CoC 7e 对抗判定：
 * - 双方均失败 => none
 * - 仅一方成功 => 成功方胜
 * - 双方均成功且等级不同 => 成功等级高者胜
 * - 同成功等级平局：
 *   - dodge（闪避）：守方胜
 *   - fight_back（反击）：攻方胜
 *   - maneuver（战技/常规对抗）：比较技能目标值，高者胜；技能值仍相同则判 tie
 */
export function resolveOpposedCheck(
  attackerRoll: DiceRollResult,
  defenderRoll: DiceRollResult,
  mode: OpposedTieMode
): OpposedResolution {
  const aOk = isSuccessLevel(attackerRoll.level);
  const dOk = isSuccessLevel(defenderRoll.level);

  if (!aOk && !dOk) {
    return { winner: 'none', reason: '双方检定均未成功，攻防落空' };
  }
  if (aOk && !dOk) {
    return {
      winner: 'attacker',
      reason: `攻方【${successLevelLabel(attackerRoll.level)}】压制守方【${successLevelLabel(defenderRoll.level)}】`,
    };
  }
  if (!aOk && dOk) {
    return {
      winner: 'defender',
      reason: `守方【${successLevelLabel(defenderRoll.level)}】压制攻方【${successLevelLabel(attackerRoll.level)}】`,
    };
  }

  const aRank = SUCCESS_RANK[attackerRoll.level];
  const dRank = SUCCESS_RANK[defenderRoll.level];
  if (aRank > dRank) {
    return {
      winner: 'attacker',
      reason: `攻方【${successLevelLabel(attackerRoll.level)}】高于守方【${successLevelLabel(defenderRoll.level)}】`,
    };
  }
  if (dRank > aRank) {
    return {
      winner: 'defender',
      reason: `守方【${successLevelLabel(defenderRoll.level)}】高于攻方【${successLevelLabel(attackerRoll.level)}】`,
    };
  }

  const lvlTxt = successLevelLabel(attackerRoll.level);
  if (mode === 'dodge') {
    return {
      winner: 'defender',
      reason: `同为【${lvlTxt}】平局（标准规则：闪避方优先胜出）`,
    };
  }
  if (mode === 'fight_back') {
    return {
      winner: 'attacker',
      reason: `同为【${lvlTxt}】平局（标准规则：攻击方优先胜出）`,
    };
  }

  if (attackerRoll.target > defenderRoll.target) {
    return {
      winner: 'attacker',
      reason: `同为【${lvlTxt}】平局，比拼技能值：攻方 ${attackerRoll.target} > 守方 ${defenderRoll.target}`,
    };
  }
  if (defenderRoll.target > attackerRoll.target) {
    return {
      winner: 'defender',
      reason: `同为【${lvlTxt}】平局，比拼技能值：守方 ${defenderRoll.target} > 攻方 ${attackerRoll.target}`,
    };
  }
  return {
    winner: 'tie',
    reason: `同为【${lvlTxt}】且技能值相等（${attackerRoll.target}），平手维持现状或可重投`,
  };
}
