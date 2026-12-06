import { describe, expect, it } from 'vitest';
import {
  computeCarriedTokenPosition,
  evaluateCarryDifficulty,
  isCarryCheckPassed,
} from './carryRules';

describe('carryRules', () => {
  it('evaluates carry STR/SIZ difficulty tiers accurately', () => {
    expect(evaluateCarryDifficulty(80, 60, 'carry').difficulty).toBe('auto');
    expect(evaluateCarryDifficulty(55, 65, 'carry').difficulty).toBe('regular');
    expect(evaluateCarryDifficulty(45, 65, 'carry').difficulty).toBe('hard');
    expect(evaluateCarryDifficulty(30, 75, 'carry').difficulty).toBe('extreme');
  });

  it('evaluates drag STR/SIZ difficulty tiers accurately', () => {
    expect(evaluateCarryDifficulty(65, 65, 'drag').difficulty).toBe('auto');
    expect(evaluateCarryDifficulty(40, 70, 'drag').difficulty).toBe('regular');
    expect(evaluateCarryDifficulty(25, 70, 'drag').difficulty).toBe('hard');
  });

  it('checks pass levels against difficulty thresholds', () => {
    expect(isCarryCheckPassed('regular', 'regular')).toBe(true);
    expect(isCarryCheckPassed('regular', 'hard')).toBe(false);
    expect(isCarryCheckPassed('hard', 'hard')).toBe(true);
    expect(isCarryCheckPassed('hard', 'extreme')).toBe(false);
    expect(isCarryCheckPassed('extreme', 'extreme')).toBe(true);
    expect(isCarryCheckPassed('fumble', 'auto')).toBe(true);
  });

  it('offsets carried token position relative to carrier', () => {
    const pos = computeCarriedTokenPosition({ x: 300, y: 300 }, 150, 'carry');
    expect(pos.x).toBeGreaterThan(300);
    expect(pos.y).toBeLessThan(300);
    const dragPos = computeCarriedTokenPosition({ x: 300, y: 300 }, 150, 'drag');
    expect(dragPos.y).toBeGreaterThan(300);
  });
});
