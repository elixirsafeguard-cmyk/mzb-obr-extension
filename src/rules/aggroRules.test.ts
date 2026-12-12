import { describe, expect, it } from 'vitest';
import type { AggroEventRecord, CharacterProfile, RoomBestiaryMetadata, TokenCombatMetadata } from '../types/metadata';
import { createFreshTurnState } from './constants';
import {
  buildAggroTargetSummaries,
  classifyActionLogToAggro,
  computeEdgeGridDistance,
  getBestiaryAggroSecrecy,
} from './aggroRules';

function makeTokenState(overrides: Record<string, unknown> = {}) {
  return {
    version: 1 as const,
    charId: 'pc1',
    faction: 'pc' as const,
    hp: 12,
    maxHp: 12,
    stress: 0,
    stressMax: 60,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    dyingChecksCount: 0,
    firstAidReviveUsed: false,
    psychoReliefReceived: false,
    selfBreatheUsed: false,
    luckyFindCount: 0,
    goToParisUsed: false,
    desperateGambleUsed: false,
    selfHarmUsed: false,
    comicReliefUsed: false,
    sixthSenseUsed: false,
    gigaChadUsed: false,
    redBladeStacks: 0,
    inDifficultTerrain: false,
    weaponStates: {},
    statuses: [],
    redCircle: { active: false, penaltyOnLockerAttack: false },
    turn: createFreshTurnState(false),
    ...overrides,
  } as unknown as TokenCombatMetadata;
}

describe('aggroRules', () => {
  it('computes accurate edge-to-edge grid distance for 2x2 boss and 1x1 PC', () => {
    // 2x2 boss center at (150, 150), 1x1 PC adjacent at (375, 150), dpi=150 => dx=1.5 grids => 1 grid (5ft)
    expect(computeEdgeGridDistance({ x: 150, y: 150 }, 2, { x: 375, y: 150 }, 1, 150)).toBe(1);
    // 1 empty square between them: PC center at (525, 150) => dx=2.5 grids => 2 grids (10ft)
    expect(computeEdgeGridDistance({ x: 150, y: 150 }, 2, { x: 525, y: 150 }, 1, 150)).toBe(2);
  });

  it('classifies multi-dimensional combat actions accurately', () => {
    const shotgun = classifyActionLogToAggro('比尔 执行【远程射击】', '使用 12号半自动霰弹枪 造成伤害');
    expect(shotgun.some((e) => e.kind === 'sound_light' && e.amount === 2)).toBe(true);

    const pull = classifyActionLogToAggro('雷蒙德 执行【幽你一默】', '主动吸引怪物仇恨');
    expect(pull.some((e) => e.kind === 'taunt')).toBe(true);

    const heal = classifyActionLogToAggro('路易莎 执行【急救】', '为同伴恢复 1 点 HP');
    expect(heal.some((e) => e.kind === 'support')).toBe(true);

    const silent = classifyActionLogToAggro('卡门 执行【屏息静默】', '仇恨降至最低');
    expect(silent.some((e) => e.kind === 'deaggro')).toBe(true);
  });

  it('aggregates last-round window events, outburst scream, and de-aggro penalties', () => {
    const events: AggroEventRecord[] = [
      // 旧事件（ts <= sinceTs=1000），应被过滤
      {
        id: 'old1',
        ts: 900,
        round: 1,
        actorTokenId: 'p2',
        actorName: '旧伤害者',
        targetTokenId: 'boss1',
        kind: 'damage',
        amount: 20,
        summary: '上上轮旧伤害',
      },
      // 新事件
      {
        id: 'e1',
        ts: 1100,
        round: 2,
        actorTokenId: 'p1',
        actorName: '比尔',
        targetTokenId: 'boss1',
        kind: 'damage',
        amount: 9,
        summary: '霰弹枪实扣 9 HP',
      },
      {
        id: 'e2',
        ts: 1200,
        round: 2,
        actorTokenId: 'p2',
        actorName: '卡门',
        kind: 'deaggro',
        amount: 1,
        summary: '屏息静默（仇恨降至最低）',
      },
    ];

    const { rows, windowEvents } = buildAggroTargetSummaries({
      monsterTokenId: 'boss1',
      monsterReachGrids: 2,
      sinceTs: 1000,
      events,
      candidates: [
        { tokenId: 'p1', charId: 'c1', name: '比尔', kind: 'pc', state: makeTokenState(), distanceGrids: 2 },
        { tokenId: 'p2', charId: 'c2', name: '卡门', kind: 'pc', state: makeTokenState(), distanceGrids: 1 },
        {
          tokenId: 'p3',
          charId: 'c3',
          name: '汤马西',
          kind: 'pc',
          state: makeTokenState({ anomalyId: 'outburst' }),
          distanceGrids: 4,
        },
      ],
    });

    expect(windowEvents).toHaveLength(2);
    expect(rows[0].tokenId).toBe('p1');
    expect(rows[0].isTopDamage).toBe(true);
    expect(rows[0].damageToMonster).toBe(9);

    const tom = rows.find((r) => r.tokenId === 'p3')!;
    expect(tom.hasOutburstScream).toBe(true);
    expect(tom.isTopSound).toBe(true);

    const carmen = rows.find((r) => r.tokenId === 'p2')!;
    expect(carmen.isLowPriorityDeaggro).toBe(true);
    expect(rows[rows.length - 1].tokenId).toBe('p2');
  });

  it('guards monster aggro/redCircle details behind bestiary unlock state for PL view', () => {
    const boss = {
      id: 'boss_x',
      name: '锈钟典狱长',
      kind: 'npc',
      sizeGrids: 2,
      vision: 'darkvision',
      intel: {
        aggroDetail: '优先盯住破甲者',
        redCircleDetail: '丧钟鸣响红圈',
      },
    } as unknown as CharacterProfile;

    const lockedBestiary: RoomBestiaryMetadata = { version: 1, entries: {} };
    const secLocked = getBestiaryAggroSecrecy(boss, lockedBestiary);
    expect(secLocked.aggroUnlocked).toBe(false);
    expect(secLocked.redCircleUnlocked).toBe(false);

    const unlockedBestiary: RoomBestiaryMetadata = {
      version: 1,
      entries: { boss_x: { unlockedIds: ['aggro', 'red_circle'] } },
    };
    const secOpen = getBestiaryAggroSecrecy(boss, unlockedBestiary);
    expect(secOpen.aggroUnlocked).toBe(true);
    expect(secOpen.redCircleUnlocked).toBe(true);
    expect(secOpen.aggroText).toContain('破甲者');
  });
});
