import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';

/** 判定守方在面对此次攻击时是否承受仇恨锁定孤身闪避 +1 惩罚骰 */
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
