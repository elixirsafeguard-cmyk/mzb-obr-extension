import { describe, expect, it } from 'vitest';
import { getDualWieldedFirearms, isOneHandedFirearm } from './handEquipment';
import { createFreshTurnState } from './constants';
import type { CharacterProfile, TokenCombatMetadata, WeaponProfile } from '../types/metadata';

function makeWeapon(id: string, name: string, category: WeaponProfile['category']): WeaponProfile {
  return {
    id,
    name,
    category,
    skill: category === 'handgun' ? 'firearms_handgun' : category === 'rifle' ? 'firearms_rifle' : 'fighting_brawl',
    damage: '1d10',
    baseRangeGrids: 3,
    maxAmmo: 6,
    impale: category === 'handgun' || category === 'rifle',
  };
}

function makeBaseToken(left: string | null, right: string | null): TokenCombatMetadata {
  return {
    version: 1,
    charId: 'pc_test',
    faction: 'pc',
    hp: 12,
    maxHp: 12,
    armor: 0,
    stress: 0,
    stressMax: 60,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    dyingCheckCount: 0,
    redBladeStacks: 0,
    tookRealHpDamageThisCombat: false,
    firstAidReviveCount: 0,
    receivedStressRelief: false,
    usedSelfBreathe: false,
    usedLuckImprovisedCount: 0,
    usedGigaChad: false,
    usedSixthSense: false,
    usedComicRelief: false,
    usedDesperateGamble: false,
    usedGoToParis: false,
    usedSelfHarm: false,
    statuses: [],
    weaponStates: {},
    equippedHands: { left, right, initialized: true },
    inDifficultTerrain: false,
    onHighGround: false,
    redCircle: { active: false, penaltyOnLockerAttack: false },
    turn: createFreshTurnState(false),
  };
}

describe('dual-wielded firearms validation', () => {
  const pistolA = makeWeapon('w_p1', '.38左轮手枪', 'handgun');
  const pistolB = makeWeapon('w_p2', 'M1911手枪', 'handgun');
  const hatchet = makeWeapon('w_axe', '手斧', 'melee_blade');
  const rifle = makeWeapon('w_rf', '步枪', 'rifle');

  const profile = {
    id: 'pc_test',
    kind: 'pc',
    name: '测试员',
    weapons: [pistolA, pistolB, hatchet, rifle],
  } as unknown as CharacterProfile;

  it('rejects hatchet + pistol or empty hand + pistol', () => {
    expect(isOneHandedFirearm(pistolA)).toBe(true);
    expect(isOneHandedFirearm(hatchet)).toBe(false);
    expect(isOneHandedFirearm(rifle)).toBe(false);

    expect(getDualWieldedFirearms(makeBaseToken('w_axe', 'w_p1'), profile)).toBeNull();
    expect(getDualWieldedFirearms(makeBaseToken(null, 'w_p1'), profile)).toBeNull();
    expect(getDualWieldedFirearms(makeBaseToken('w_rf', 'w_rf'), profile)).toBeNull();
  });

  it('allows two distinct one-handed firearms and maps right=primary, left=secondary', () => {
    const res = getDualWieldedFirearms(makeBaseToken('w_p2', 'w_p1'), profile);
    expect(res).not.toBeNull();
    expect(res?.primary.id).toBe('w_p1');
    expect(res?.secondary.id).toBe('w_p2');
  });
});
