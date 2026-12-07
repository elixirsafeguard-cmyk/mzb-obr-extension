import { describe, expect, it } from 'vitest';
import {
  computePullAlongGrids,
  getKnockbackCollisionSpec,
  resolveConfusionTable,
} from './batch28Rules';

describe('batch28Rules', () => {
  it('resolves confusion d% brackets accurately', () => {
    expect(resolveConfusionTable(1).code).toBe('babble');
    expect(resolveConfusionTable(25).code).toBe('babble');
    expect(resolveConfusionTable(26).code).toBe('self_harm');
    expect(resolveConfusionTable(50).code).toBe('self_harm');
    expect(resolveConfusionTable(51).code).toBe('smash_prop');
    expect(resolveConfusionTable(75).code).toBe('smash_prop');
    expect(resolveConfusionTable(76).code).toBe('attack_nearest');
    expect(resolveConfusionTable(100).code).toBe('attack_nearest');
  });

  it('returns correct knockback collision damage & statuses', () => {
    expect(getKnockbackCollisionSpec('wall_short').damageExpr).toBe('1d4');
    const heavy = getKnockbackCollisionSpec('wall_heavy');
    expect(heavy.damageExpr).toBe('1d6');
    expect(heavy.extraStatus).toBe('dazed');
    expect(heavy.extraStatusRounds).toBe(1);
    expect(getKnockbackCollisionSpec('creature').damageExpr).toBe('1d3');
  });

  it('computes pull-along grids by partner tier', () => {
    expect(computePullAlongGrids({ allyHalfSpeed: 4, partnerTier: 0 })).toBe(2);
    expect(computePullAlongGrids({ allyHalfSpeed: 4, partnerTier: 1 })).toBe(3);
    expect(computePullAlongGrids({ allyHalfSpeed: 5, partnerTier: 3, hasInterchange: true })).toBe(5);
  });
});
