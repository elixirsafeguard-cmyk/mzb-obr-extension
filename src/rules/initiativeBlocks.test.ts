import { describe, expect, it } from 'vitest';
import type { InitiativeEntry, SceneCombatMetadata, TokenCombatMetadata } from '../types/metadata';
import { createFreshTurnState } from './constants';
import {
  detectContiguousBlocks,
  getActiveBlockSwapCandidates,
  swapBlockEntryToActive,
} from './initiativeBlocks';

function makeEntry(
  tokenId: string,
  faction: 'pc' | 'enemy' | 'neutral',
  dex: number,
  actedInSurprise = false
): InitiativeEntry {
  return {
    tokenId,
    charId: `c_${tokenId}`,
    dex,
    tieBreaker: 100,
    faction,
    isDelayed: false,
    actedInSurprise,
  };
}

function makeCombat(entries: InitiativeEntry[], activeIndex: number, round = 1): SceneCombatMetadata {
  return {
    version: 1,
    active: true,
    tier: 'elite',
    round,
    activeIndex,
    entries,
    exposedWeaknessCharIds: [],
    ambientLight: 'normal',
  };
}

function makeTokState(spent = false): TokenCombatMetadata {
  return {
    version: 1,
    charId: 'c_a',
    faction: 'pc',
    hp: 10,
    maxHp: 10,
    armor: 0,
    stress: 0,
    stressMax: 60,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    dyingCheckCount: 0,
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
    redBladeStacks: 0,
    tookRealHpDamageThisCombat: false,
    onHighGround: false,
    inDifficultTerrain: false,
    weaponStates: {},
    statuses: [],
    redCircle: { active: false, penaltyOnLockerAttack: false },
    turn: { ...createFreshTurnState(false), standardUsed: spent },
  } as unknown as TokenCombatMetadata;
}

describe('initiativeBlocks', () => {
  it('detects contiguous blocks for both PC and enemy factions', () => {
    const entries = [
      makeEntry('pc1', 'pc', 80),
      makeEntry('pc2', 'pc', 70),
      makeEntry('pc3', 'pc', 60),
      makeEntry('e1', 'enemy', 55),
      makeEntry('e2', 'enemy', 50),
      makeEntry('pc4', 'pc', 40),
    ];
    const blocks = detectContiguousBlocks(entries);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ faction: 'pc', startIndex: 0, endIndex: 2 });
    expect(blocks[1]).toMatchObject({ faction: 'enemy', startIndex: 3, endIndex: 4 });
  });

  it('swaps a waiting teammate to activeIndex and preserves turn order for the original unit', () => {
    const entries = [
      makeEntry('pc1', 'pc', 80),
      makeEntry('pc2', 'pc', 70),
      makeEntry('pc3', 'pc', 60),
      makeEntry('e1', 'enemy', 50),
    ];
    const swapped = swapBlockEntryToActive(entries, 0, 2);
    expect(swapped.map((e) => e.tokenId)).toEqual(['pc3', 'pc1', 'pc2', 'e1']);
  });

  it('enforces PL swap permissions (fresh turn only, PC block only, skips surprised units in round 0)', () => {
    const entries = [
      makeEntry('pc1', 'pc', 80),
      makeEntry('pc2', 'pc', 70, true), // surprised in round 0
      makeEntry('pc3', 'pc', 60, false),
      makeEntry('e1', 'enemy', 50),
    ];

    const r0 = getActiveBlockSwapCandidates({
      combat: makeCombat(entries, 0, 0),
      activeTokenState: makeTokState(false),
      isGm: false,
    });
    expect(r0.canSwap).toBe(true);
    expect(r0.candidates.map((c) => c.entry.tokenId)).toEqual(['pc3']);

    // Already spent action -> PL blocked, GM still allowed
    const spentPl = getActiveBlockSwapCandidates({
      combat: makeCombat(entries, 0, 1),
      activeTokenState: makeTokState(true),
      isGm: false,
    });
    expect(spentPl.canSwap).toBe(false);

    const spentGm = getActiveBlockSwapCandidates({
      combat: makeCombat(entries, 0, 1),
      activeTokenState: makeTokState(true),
      isGm: true,
    });
    expect(spentGm.canSwap).toBe(true);
  });
});
