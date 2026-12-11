import { describe, expect, it } from 'vitest';
import type { CharacterProfile, RoomBestiaryMetadata } from '../types/metadata';
import { createInitialTokenCombat, createSampleInvestigator } from './constants';
import {
  buildMonsterIntelSlots,
  collectAnalyzeSkillOptions,
  computeWeaknessCheckModifiers,
  DEFAULT_PRESET_INTEL,
  getDefaultCategoryTexts,
  getIntelPicksForLevel,
  getWoundFogTier,
  hasCoreWeaknessRevealed,
  INTEL_CATEGORY_ORDER,
  countUnlockedIntelSlots,
  isEnemyHpRevealed,
  isNoCoreWeaknessConfirmed,
  NO_CORE_WEAKNESS_CONFIRMED_ID,
  normalizeIntelCategory,
} from './weaknessRules';
import { ACTION_CATALOG } from './actionStateMachine';
import { encodeRosterForStorage, hydrateRosterFromRaw } from './rosterCodec';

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
  it('maps free-action PF1e recall picks (regular/hard=1, extreme/critical=2) and uses free slot', () => {
    expect(getIntelPicksForLevel('critical')).toBe(2);
    expect(getIntelPicksForLevel('extreme')).toBe(2);
    expect(getIntelPicksForLevel('hard')).toBe(1);
    expect(getIntelPicksForLevel('regular')).toBe(1);
    expect(getIntelPicksForLevel('failure')).toBe(0);
    expect(getIntelPicksForLevel('fumble')).toBe(0);

    const def = ACTION_CATALOG.find((a) => a.id === 'weakness_analyze');
    expect(def?.slot).toBe('free');
    expect(def?.baseProvokesAoO).toBe(false);
  });

  it('computes 4-tier HP fog labels without leaking exact numbers', () => {
    expect(getWoundFogTier(28, 28).label).toBe('完好');
    expect(getWoundFogTier(20, 28).label).toBe('受伤');
    expect(getWoundFogTier(12, 28).label).toBe('重伤');
    expect(getWoundFogTier(5, 28).label).toBe('垂死');
    expect(getWoundFogTier(0, 28).label).toBe('濒死');
  });

  it('builds 8 PF1e-style intel categories and maps legacy 4 categories seamlessly', () => {
    const boss = makeBoss();
    const slots = buildMonsterIntelSlots(boss);
    const categories = new Set(slots.map((s) => s.category));
    expect(INTEL_CATEGORY_ORDER).toEqual([
      'hp',
      'attributes',
      'base_skills',
      'special_abilities',
      'special_attacks',
      'aggro_mechanism',
      'mobility',
      'core_weakness',
    ]);
    for (const cat of INTEL_CATEGORY_ORDER) {
      expect(categories.has(cat)).toBe(true);
    }

    const generalIds = slots.filter((s) => s.generalAllowed).map((s) => s.id);
    expect(generalIds).toEqual(
      expect.arrayContaining(['hp', 'base_skills', 'senses', 'aggro', 'mobility'])
    );
    expect(generalIds).not.toContain('rw_weak_coil');
    expect(slots.some((s) => s.id === 'rw_weak_coil' && s.isCoreWeakness)).toBe(true);

    // 历史怪物卡旧 4 分类向后兼容
    expect(normalizeIntelCategory('defense_hp')).toBe('special_abilities');
    expect(normalizeIntelCategory('special_red')).toBe('special_attacks');
    expect(normalizeIntelCategory('aggro_senses')).toBe('aggro_mechanism');
    expect(normalizeIntelCategory('core_weakness')).toBe('core_weakness');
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

  it('supports custom per-category text overrides and lossless rosterCodec roundtrip', () => {
    const customBoss: CharacterProfile = {
      ...makeBoss(),
      id: 'npc_custom_announcer',
      name: '报幕员',
      intel: {
        domains: ['occult', 'mythos'],
        rarity: 'rare',
        categoryTexts: {
          mobility: '小型飞行体，无视地面困难地形，每轮 2 动 3 反',
          core_weakness: '3F 短波收音机断 VHS 再生，被控无助后致命一击斩杀',
        },
      },
    };
    const defaults = getDefaultCategoryTexts(customBoss);
    expect(defaults.hp).toContain('28 HP');

    const slots = buildMonsterIntelSlots(customBoss);
    const mobSlot = slots.find((s) => s.id === 'mobility');
    const coreSlot = slots.find((s) => s.id === 'core_weakness_main');
    expect(mobSlot?.content).toBe('小型飞行体，无视地面困难地形，每轮 2 动 3 反');
    expect(mobSlot?.autoGenerated).toBe(false);
    expect(coreSlot?.isCoreWeakness).toBe(true);
    expect(coreSlot?.content).toContain('3F 短波收音机');

    // 当特殊攻击配置了独立分条时，有几条就严格分几条，不再塞入自动拼接的 weapons 槽位
    const splitBoss: CharacterProfile = {
      ...customBoss,
      intel: {
        domains: ['occult'],
        rarity: 'rare',
        customEntries: [
          { id: 'atk_1', category: 'special_attacks', hintTitle: '紧急插播', content: '全场 POW 检定，失败 +25% 压力' },
          { id: 'atk_2', category: 'special_attacks', hintTitle: '信号覆写', content: '唤醒并活化场上最多 3 件静物' },
          { id: 'ab_1', category: 'special_abilities', hintTitle: 'VHS满血倒带', content: '每轮初直接回满 HP' },
          { id: 'ab_2', category: 'special_abilities', hintTitle: '隐形跳帧', content: '受攻击自带 50% 失手率' },
        ],
      },
    };
    const splitSlots = buildMonsterIntelSlots(splitBoss);
    const atkSlots = splitSlots.filter((s) => s.category === 'special_attacks');
    const abSlots = splitSlots.filter((s) => s.category === 'special_abilities');
    expect(atkSlots.map((s) => s.title)).toEqual(['紧急插播', '信号覆写']);
    expect(atkSlots.some((s) => s.id === 'weapons')).toBe(false);
    expect(abSlots.map((s) => s.title)).toEqual(['VHS满血倒带', '隐形跳帧']);

    const encoded = encodeRosterForStorage({
      version: 1,
      characters: { npc_custom_announcer: customBoss },
    });
    const restored = hydrateRosterFromRaw(encoded);
    expect(restored?.characters.npc_custom_announcer.intel?.categoryTexts?.mobility).toBe(
      '小型飞行体，无视地面困难地形，每轮 2 动 3 反'
    );
    expect(restored?.characters.npc_custom_announcer.intel?.categoryTexts?.core_weakness).toBe(
      '3F 短波收音机断 VHS 再生，被控无助后致命一击斩杀'
    );
  });

  it('blocks listen when deafened, blocks spot_hidden when blinded, and applies sensory/status penalties', () => {
    const pc = createSampleInvestigator();
    const boss = makeBoss();
    const baseState = createInitialTokenCombat(pc);

    // 耳聋：禁用聆听，且 computeWeaknessCheckModifiers 判 blocked + 惩骰
    const deafState = {
      ...baseState,
      statuses: [{ id: 'deafened' as const, label: '耳聋', source: 'shockwave' }],
    };
    const deafOpts = collectAnalyzeSkillOptions(pc, boss, deafState);
    const listenOpt = deafOpts.generalOptions.find((o) => o.key === 'listen');
    const spotOpt = deafOpts.generalOptions.find((o) => o.key === 'spot_hidden');
    expect(listenOpt?.disabled).toBe(true);
    expect(spotOpt?.disabled).toBeUndefined();

    const deafMod = computeWeaknessCheckModifiers({
      actorToken: { state: deafState },
      actorProfile: pc,
      targetProfile: { ...boss, intel: { ...boss.intel, rarity: 'standard' } },
      skillKey: 'listen',
      isTrainedDeep: false,
    });
    expect(deafMod.blocked).toBe(true);
    expect(deafMod.penaltyDice).toBe(2);

    // 目盲：禁用侦查；目眩：侦查 +1 惩；战栗/力竭：通用 +1 惩
    const blindState = {
      ...baseState,
      statuses: [{ id: 'blinded' as const, label: '目盲', source: 'bag' }],
    };
    const blindOpts = collectAnalyzeSkillOptions(pc, boss, blindState);
    expect(blindOpts.generalOptions.find((o) => o.key === 'spot_hidden')?.disabled).toBe(true);
    expect(blindOpts.generalOptions.find((o) => o.key === 'listen')?.disabled).toBeUndefined();

    const dazzledShakenState = {
      ...baseState,
      statuses: [
        { id: 'dazzled' as const, label: '目眩', source: 'flare' },
        { id: 'shaken' as const, label: '战栗', source: 'fear' },
      ],
    };
    const dzMod = computeWeaknessCheckModifiers({
      actorToken: { state: dazzledShakenState },
      actorProfile: pc,
      targetProfile: { ...boss, intel: { ...boss.intel, rarity: 'standard' } },
      skillKey: 'spot_hidden',
      isTrainedDeep: false,
    });
    expect(dzMod.blocked).toBe(false);
    expect(dzMod.penaltyDice).toBe(2);
    expect(dzMod.reasons.some((r) => r.includes('目眩'))).toBe(true);
    expect(dzMod.reasons.some((r) => r.includes('战栗'))).toBe(true);
  });
});
