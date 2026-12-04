import { describe, expect, it } from 'vitest';
import type { CharacterProfile } from '../types/metadata';
import {
  evaluateDiceExprMax,
  hasRedCircleMechanism,
  parseScFormula,
  rollOpeningScForPc,
} from './scRules';

function makeNpc(overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return {
    id: 'npc_test',
    name: '测试敌方',
    kind: 'npc',
    sizeGrids: 1,
    turnsPerRound: 1,
    stats: {
      str: 50, con: 50, siz: 50, dex: 50, app: 0, int: 40, pow: 50, edu: 0,
      mov: 6, maxHp: 10, san: 0, luck: 0, armor: 0, db: '0',
    },
    vision: 'normal',
    skills: {},
    weapons: [],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
    ...overrides,
  };
}

describe('scRules', () => {
  it('parses SC formulas and computes max fail loss accurately', () => {
    expect(evaluateDiceExprMax('0')).toBe(0);
    expect(evaluateDiceExprMax('1d10')).toBe(10);
    expect(evaluateDiceExprMax('2d6+2')).toBe(14);

    const p = parseScFormula('1／1d10');
    expect(p).toEqual({
      raw: '1/1d10',
      successExpr: '1',
      failExpr: '1d10',
      maxFailLoss: 10,
    });
  });

  it('decouples red-circle eligibility from SC immunity while supporting legacy profiles', () => {
    const humanThug = makeNpc({ hasRedCircle: false, scFormula: '' });
    const bossRepeatEncounter = makeNpc({ hasRedCircle: true, scFormula: '' });
    const legacyMythos = makeNpc({ intel: { domains: ['mythos'] } });
    const legacyMinion = makeNpc({ intel: { domains: ['mechanical'] } });

    expect(hasRedCircleMechanism(humanThug)).toBe(false);
    expect(hasRedCircleMechanism(bossRepeatEncounter)).toBe(true);
    expect(hasRedCircleMechanism(legacyMythos)).toBe(true);
    expect(hasRedCircleMechanism(legacyMinion)).toBe(false);
  });

  it('resolves success (0 initial stress), fail (2x stress), fumble (max SAN & 2x stress), and species cap', () => {
    // 1. 成功：扣成功项 1 SAN，但初始压力为 0，剩余 SAN 成压力上限
    const ok = rollOpeningScForPc({
      tokenId: 't1',
      charId: 'pc1',
      currentSan: 60,
      formula: '1/1d10',
      fixedRollTotal: 25,
    });
    expect(ok.outcome).toBe('success');
    expect(ok.actualSanLoss).toBe(1);
    expect(ok.sanAfter).toBe(59);
    expect(ok.initialStress).toBe(0);
    expect(ok.stressMaxAfter).toBe(59);

    // 2. 失败：扣 6 SAN，初始压力翻倍 = 12
    const fail = rollOpeningScForPc({
      tokenId: 't1',
      charId: 'pc1',
      currentSan: 60,
      formula: '1/1d10',
      fixedRollTotal: 78,
      fixedLossValue: 6,
    });
    expect(fail.outcome).toBe('fail');
    expect(fail.actualSanLoss).toBe(6);
    expect(fail.sanAfter).toBe(54);
    expect(fail.initialStress).toBe(12);
    expect(fail.stressMaxAfter).toBe(54);

    // 3. 大失败（SAN < 50 时 96-100）：扣满额 10 SAN，初始压力 = 20
    const fumble = rollOpeningScForPc({
      tokenId: 't1',
      charId: 'pc1',
      currentSan: 45,
      formula: '1/1d10',
      fixedRollTotal: 97,
    });
    expect(fumble.outcome).toBe('fumble');
    expect(fumble.actualSanLoss).toBe(10);
    expect(fumble.sanAfter).toBe(35);
    expect(fumble.initialStress).toBe(20);

    // 4. CoC 7e 同类上限封顶：此前已失 8/10，本次掷出 6 仅实扣 2，初始压力 = 4
    const capped = rollOpeningScForPc({
      tokenId: 't1',
      charId: 'pc1',
      currentSan: 50,
      formula: '1/1d10',
      priorSpeciesLost: 8,
      fixedRollTotal: 80,
      fixedLossValue: 6,
    });
    expect(capped.cappedBySpeciesMax).toBe(true);
    expect(capped.actualSanLoss).toBe(2);
    expect(capped.initialStress).toBe(4);

    // 5. 已满同类上限：自动免疫
    const immune = rollOpeningScForPc({
      tokenId: 't1',
      charId: 'pc1',
      currentSan: 50,
      formula: '1/1d10',
      priorSpeciesLost: 10,
    });
    expect(immune.outcome).toBe('immune');
    expect(immune.actualSanLoss).toBe(0);
    expect(immune.initialStress).toBe(0);
  });
});
