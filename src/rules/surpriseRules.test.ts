import { describe, expect, it } from 'vitest';
import type { CharacterProfile, SurpriseAmbushRoll } from '../types/metadata';
import {
  compareSurpriseOpposed,
  decideSurpriseOutcome,
  evaluateSurpriseSkillModifier,
  pickLowestStealthAmbusher,
} from './surpriseRules';

function makeProfile(overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return {
    id: 'p1',
    name: '测试单位',
    kind: 'pc',
    sizeGrids: 1,
    stats: {
      str: 50,
      con: 50,
      siz: 50,
      dex: 50,
      app: 50,
      int: 50,
      pow: 50,
      edu: 50,
      mov: 7,
      maxHp: 10,
      san: 50,
      luck: 50,
      armor: 0,
      db: '0',
    },
    vision: 'normal',
    skills: { spot_hidden: 55, listen: 40, stealth: 35 },
    weapons: [],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
    ...overrides,
  };
}

describe('surpriseRules', () => {
  it('applies visual/audio environment penalties, darkvision exemption, and animal bonus', () => {
    const human = makeProfile({ vision: 'normal' });
    const darkvisionMob = makeProfile({ vision: 'darkvision' });
    const dog = makeProfile({ kind: 'animal', skills: { spot_hidden: 60, listen: 70 } });

    expect(evaluateSurpriseSkillModifier('visual_blocked', 'spot_hidden', human).penaltyDice).toBe(1);
    expect(evaluateSurpriseSkillModifier('visual_blocked', 'spot_hidden', darkvisionMob).penaltyDice).toBe(0);
    expect(evaluateSurpriseSkillModifier('visual_blocked', 'listen', human).penaltyDice).toBe(0);
    expect(evaluateSurpriseSkillModifier('audio_blocked', 'listen', human).penaltyDice).toBe(1);
    expect(evaluateSurpriseSkillModifier('open', 'listen', dog).bonusDice).toBe(1);
  });

  it('picks the lowest stealth ambusher as collective benchmark', () => {
    const picked = pickLowestStealthAmbusher([
      { tokenId: 't1', charId: 'c1', name: '潜伏者', faction: 'enemy', profile: makeProfile({ skills: { stealth: 70 } }) },
      { tokenId: 't2', charId: 'c2', name: '锈钟典狱长', faction: 'enemy', profile: makeProfile({ skills: { stealth: 15 } }) },
    ]);
    expect(picked?.unit.tokenId).toBe('t2');
    expect(picked?.stealth).toBe(15);
  });

  it('resolves opposed grades, tie-breakers, and both-fail ambush exposure', () => {
    const ambHard60: SurpriseAmbushRoll = {
      mode: 'lowest_stealth',
      skillValue: 60,
      bonusDice: 0,
      penaltyDice: 0,
      rollTotal: 25,
      level: 'hard',
      summary: '困难成功',
      ambushFailedExposed: false,
    };

    expect(
      compareSurpriseOpposed({
        defenderLevel: 'extreme',
        defenderSkillValue: 50,
        ambushRoll: ambHard60,
        bothFailCancelsAmbush: true,
      }).aware
    ).toBe(true);

    expect(
      compareSurpriseOpposed({
        defenderLevel: 'hard',
        defenderSkillValue: 65,
        ambushRoll: ambHard60,
        bothFailCancelsAmbush: true,
      }).aware
    ).toBe(true);

    expect(
      compareSurpriseOpposed({
        defenderLevel: 'hard',
        defenderSkillValue: 60,
        ambushRoll: ambHard60,
        bothFailCancelsAmbush: true,
      }).aware
    ).toBe(false);

    const ambFail: SurpriseAmbushRoll = {
      ...ambHard60,
      level: 'fail',
      ambushFailedExposed: true,
    };
    expect(
      compareSurpriseOpposed({
        defenderLevel: 'fail',
        defenderSkillValue: 30,
        ambushRoll: ambFail,
        bothFailCancelsAmbush: true,
      }).aware
    ).toBe(true);

    expect(
      compareSurpriseOpposed({
        defenderLevel: 'fail',
        defenderSkillValue: 30,
        ambushRoll: { ...ambFail, ambushFailedExposed: false },
        bothFailCancelsAmbush: false,
      }).aware
    ).toBe(false);
  });

  it('cancels surprise round if all defenders are aware or ambush is exposed', () => {
    const allAware = decideSurpriseOutcome({
      allTokenIds: ['e1', 'p1', 'p2'],
      ambusherTokenIds: ['e1'],
      awareDefenderTokenIds: ['p1', 'p2'],
    });
    expect(allAware.shouldSkipSurpriseRound).toBe(true);
    expect(allAware.surprisedTokenIds).toEqual([]);

    const partial = decideSurpriseOutcome({
      allTokenIds: ['e1', 'p1', 'p2'],
      ambusherTokenIds: ['e1'],
      awareDefenderTokenIds: ['p1'],
    });
    expect(partial.shouldSkipSurpriseRound).toBe(false);
    expect(partial.activeTokenIds).toEqual(['e1', 'p1']);
    expect(partial.surprisedTokenIds).toEqual(['p2']);
  });
});
