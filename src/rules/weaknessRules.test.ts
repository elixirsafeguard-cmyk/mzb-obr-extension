import { describe, expect, it } from 'vitest';
import type { CharacterProfile, RoomBestiaryMetadata } from '../types/metadata';
import { createSampleInvestigator } from './constants';
import {
  buildMonsterIntelSlots,
  collectAnalyzeSkillOptions,
  computeWeaknessCheckModifiers,
  DEFAULT_PRESET_INTEL,
  getIntelPicksForLevel,
  getWoundFogTier,
  hasCoreWeaknessRevealed,
  countUnlockedIntelSlots,
  isEnemyHpRevealed,
  isNoCoreWeaknessConfirmed,
  NO_CORE_WEAKNESS_CONFIRMED_ID,
} from './weaknessRules';

function makeBoss(): CharacterProfile {
  return {
    id: 'npc_rust_warden',
    name: '锈钟典狱长',
    kind: 'npc',
    sizeGrids: 2,
    turnsPerRound: 2,
    stats: {
      str: 85, con: 80, siz: 95, dex: 65, app: 0, int: 60, pow: 75, edu: 0,
      mov: 7, maxHp: 28, san: 0, luck: 0, armor: 3, db: '+1d6',
    },
    vision: 'darkvision',
    skills: { fighting_brawl: 70 },
    weapons: [
      {
        id: 'w1',
        name: '重型锈蚀钩链',
        category: 'melee_reach',
        skill: 'fighting_brawl',
        damage: '1d8+db',
        baseRangeGrids: 2,
        impale: true,
      },
    ],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
    intel: DEFAULT_PRESET_INTEL.npc_rust_warden,
  };
}

describe('weaknessRules', () => {
  it('maps success levels to 1/2/3/4 intel picks', () => {
    expect(getIntelPicksForLevel('critical')).toBe(4);
    expect(getIntelPicksForLevel('extreme')).toBe(3);
    expect(getIntelPicksForLevel('hard')).toBe(2);
    expect(getIntelPicksForLevel('regular')).toBe(1);
    expect(getIntelPicksForLevel('failure')).toBe(0);
    expect(getIntelPicksForLevel('fumble')).toBe(0);
  });

  it('computes 4-tier HP fog labels without leaking exact numbers', () => {
    expect(getWoundFogTier(28, 28).label).toBe('完好');
    expect(getWoundFogTier(20, 28).label).toBe('受伤');
    expect(getWoundFogTier(12, 28).label).toBe('重伤');
    expect(getWoundFogTier(5, 28).label).toBe('垂死');
    expect(getWoundFogTier(0, 28).label).toBe('濒死');
  });

  it('builds Option-A sub-slots and marks general-assessment permissions (aggro/senses/hp)', () => {
    const boss = makeBoss();
    const slots = buildMonsterIntelSlots(boss);
    const generalIds = slots.filter((s) => s.generalAllowed).map((s) => s.id);
    expect(generalIds).toEqual(expect.arrayContaining(['aggro', 'senses', 'hp']));
    expect(generalIds).not.toContain('rw_weak_coil');
    expect(slots.some((s) => s.id === 'rw_weak_coil' && s.isCoreWeakness)).toBe(true);
  });

  it('distinguishes trained domain skills from general assessment options', () => {
    const pc = createSampleInvestigator();
    pc.skills.mech_repair = 60;
    pc.skills.occult = 5;
    pc.expertSkill = 'mech_repair';
    const boss = makeBoss();

    const { trainedOptions, generalOptions } = collectAnalyzeSkillOptions(pc, boss);
    expect(trainedOptions.map((o) => o.key)).toContain('mech_repair');
    expect(trainedOptions.map((o) => o.key)).not.toContain('occult');
    expect(trainedOptions[0]?.isExpert).toBe(true);
    expect(generalOptions.map((o) => o.key)).toEqual(['spot_hidden', 'listen', 'int']);
  });

  it('calculates rarity, pre-combat clue, expert, and aid modifiers accurately', () => {
    const pc = createSampleInvestigator();
    pc.skills.mech_repair = 60;
    pc.expertSkill = 'mech_repair';
    const boss = makeBoss();
    const emptyBestiary: RoomBestiaryMetadata = { version: 1, entries: {} };

    const m1 = computeWeaknessCheckModifiers({
      actorProfile: pc,
      targetProfile: boss,
      bestiary: emptyBestiary,
      skillKey: 'mech_repair',
      isTrainedDeep: true,
    });
    expect(m1.netDice).toBe(0);

    const clueBestiary: RoomBestiaryMetadata = {
      version: 1,
      entries: { npc_rust_warden: { unlockedIds: ['hp', 'rw_weak_coil'], preCombatClue: true } },
    };
    const m2 = computeWeaknessCheckModifiers({
      actorProfile: pc,
      targetProfile: boss,
      bestiary: clueBestiary,
      skillKey: 'mech_repair',
      isTrainedDeep: true,
      aided: true,
    });
    expect(m2.netDice).toBe(2);
    expect(isEnemyHpRevealed('npc_rust_warden', clueBestiary)).toBe(true);
    expect(hasCoreWeaknessRevealed(boss, clueBestiary)).toBe(true);
  });

  it('handles targets with no core weakness without leaking or inflating unlocked counts', () => {
    const plainNpc: CharacterProfile = {
      ...makeBoss(),
      id: 'npc_plain_thug',
      name: '普通打手',
      intel: { domains: ['psychology'], rarity: 'common', customEntries: [] },
    };
    const slots = buildMonsterIntelSlots(plainNpc);
    expect(slots.some((s) => s.isCoreWeakness)).toBe(false);

    const bestiary: RoomBestiaryMetadata = {
      version: 1,
      entries: {
        npc_plain_thug: { unlockedIds: [NO_CORE_WEAKNESS_CONFIRMED_ID, 'hp'] },
      },
    };
    expect(isNoCoreWeaknessConfirmed('npc_plain_thug', bestiary)).toBe(true);
    expect(hasCoreWeaknessRevealed(plainNpc, bestiary)).toBe(false);
    expect(countUnlockedIntelSlots(slots, bestiary.entries.npc_plain_thug)).toBe(1);
  });
});
