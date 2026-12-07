import { describe, expect, it } from 'vitest';
import { applyDamageToToken } from '../src/rules/statusRules';
import { buildAggroTargetSummaries } from '../src/rules/aggroRules';
import { FEAT_CATALOG } from '../src/rules/featCatalog';
import { createEmptyUnitStats, mergeUnitStatsDelta } from '../src/rules/combatStatsRules';
import type { CharacterProfile, TokenCombatMetadata } from '../src/types/metadata';
import type { DiceRollResult } from '../src/types/rules';

function makeDummyToken(overrides: Partial<TokenCombatMetadata> = {}): TokenCombatMetadata {
  return {
    version: 1,
    charId: 'pc_bill',
    faction: 'pc',
    hp: 15,
    maxHp: 15,
    armor: 0,
    stress: 0,
    stressMax: 75,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    statuses: [],
    redCircle: { active: false },
    redBladeStacks: 0,
    dyingCheckCount: 0,
    usedSixthSense: false,
    usedSelfBreathe: false,
    usedComicRelief: false,
    usedDesperateGamble: false,
    usedGoToParis: false,
    usedSelfHarm: false,
    tookRealHpDamageThisCombat: false,
    weaponStates: {},
    turn: {
      standardUsed: false,
      moveUsed: false,
      fullRoundUsed: false,
      baseReactionUsed: false,
      extraReactionsUsed: 0,
      fiveFootStepUsed: false,
      distanceMoved: 0,
      halfMoveBonusUsed: false,
      stoodUpThisTurn: false,
      usedStandardAsMove: false,
      flatFooted: {
        surpriseUnaware: false,
        reactionExhausted: false,
        redCircleLocked: false,
        feinted: false,
      },
      undoStack: [],
    },
    ...overrides,
  } as TokenCombatMetadata;
}

function makeDummyProfile(overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return {
    id: 'pc_bill',
    name: '比尔',
    kind: 'pc',
    sizeGrids: 1,
    vision: 'normal',
    stats: {
      str: 65,
      con: 60,
      siz: 65,
      dex: 60,
      app: 50,
      int: 60,
      pow: 75,
      edu: 65,
      luck: 55,
      mov: 8,
      maxHp: 15,
      san: 75,
      armor: 0,
      db: '+1d4',
      build: 1,
    },
    skills: {
      fighting_brawl: 60,
      dodge: 50,
    },
    weapons: [],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
    ...overrides,
  } as CharacterProfile;
}

function makeRoll(total: number, target: number, level: DiceRollResult['level']): DiceRollResult {
  return {
    tensCandidates: [Math.floor(total / 10) * 10],
    chosenTen: Math.floor(total / 10) * 10,
    units: total % 10,
    total,
    target,
    level,
    netModifierDice: 0,
  };
}

describe('战斗规则核心契约回归测试 (Batch 34)', () => {
  it('重伤契约：单次实扣 >= maxHp/2 且 CON 检定失败 -> 自动挂载 prone + bleeding', () => {
    const tok = makeDummyToken({ hp: 15, maxHp: 15 });
    const prof = makeDummyProfile();
    const out = applyDamageToToken(tok, prof, 8, {
      fromEnemyAttack: true,
      majorWoundRollOverride: makeRoll(85, 60, 'fail'),
    });
    expect(out.actualHpLoss).toBe(8);
    expect(out.triggeredMajorWound).toBe(true);
    expect(out.majorWoundCheckPassed).toBe(false);
    const ids = out.nextToken.statuses.map((s) => s.id);
    expect(ids).toContain('prone');
    expect(ids).toContain('bleeding');
  });

  it('重伤契约：单次实扣 >= maxHp/2 且 CON 检定成功 -> 不挂载 prone 与 bleeding', () => {
    const tok = makeDummyToken({ hp: 15, maxHp: 15 });
    const prof = makeDummyProfile();
    const out = applyDamageToToken(tok, prof, 8, {
      fromEnemyAttack: true,
      majorWoundRollOverride: makeRoll(25, 60, 'hard'),
    });
    expect(out.triggeredMajorWound).toBe(true);
    expect(out.majorWoundCheckPassed).toBe(true);
    const ids = out.nextToken.statuses.map((s) => s.id);
    expect(ids).not.toContain('prone');
    expect(ids).not.toContain('bleeding');
  });

  it('第六感与红刀契约：来自敌方近战攻击 (fromEnemyAttack: true) 正常触发', () => {
    const profSixth = makeDummyProfile({ feats: ['sixth_sense'] });
    const resSixth = applyDamageToToken(makeDummyToken(), profSixth, 7, { fromEnemyAttack: true });
    expect(resSixth.blockedBySixthSense).toBe(true);
    expect(resSixth.actualHpLoss).toBe(0);
    expect(resSixth.nextToken.usedSixthSense).toBe(true);

    const profRed = makeDummyProfile({ feats: ['red_blade'] });
    const resRed = applyDamageToToken(makeDummyToken(), profRed, 4, {
      fromEnemyAttack: true,
      majorWoundRollOverride: makeRoll(20, 60, 'hard'),
    });
    expect(resRed.nextToken.redBladeStacks).toBe(1);
  });

  it('濒死契约：HP 归零挂 dying + paralyzed；濒死再受伤触发递增难度濒死检定', () => {
    const tok = makeDummyToken({ hp: 5, maxHp: 15 });
    const prof = makeDummyProfile();
    const first = applyDamageToToken(tok, prof, 6, {
      majorWoundRollOverride: makeRoll(20, 60, 'hard'),
    });
    expect(first.enteredDyingNow).toBe(true);
    expect(first.nextToken.statuses.map((s) => s.id)).toEqual(expect.arrayContaining(['dying', 'paralyzed']));

    const second = applyDamageToToken(first.nextToken, prof, 1, { ignoreArmor: true });
    expect(second.triggeredDyingCheck).toBe(true);
    expect(second.dyingDifficulty).toBe('regular');
    expect(second.nextToken.dyingCheckCount).toBe(1);
  });

  it('仇恨时间窗契约：怪物回合开始记录游标后，本回合内遭受的近战反击实扣伤必定计入下次研判', () => {
    const monsterTurn1Start = 1_700_000_000_000;
    const counterAttackTs = monsterTurn1Start + 5_000;

    const { rows, windowEvents } = buildAggroTargetSummaries({
      monsterTokenId: 'tok_warden',
      monsterReachGrids: 1,
      candidates: [
        {
          tokenId: 'tok_bill',
          charId: 'pc_bill',
          name: '比尔',
          kind: 'pc',
          state: makeDummyToken(),
          distanceGrids: 1,
        },
      ],
      events: [
        {
          id: 'ev_counter_1',
          ts: counterAttackTs,
          round: 0,
          actorTokenId: 'tok_bill',
          actorName: '比尔',
          targetTokenId: 'tok_warden',
          targetName: '锈钟典狱长',
          kind: 'damage',
          amount: 3,
          summary: '反击实扣 3 HP',
        },
      ],
      sinceTs: monsterTurn1Start,
    });

    expect(windowEvents.length).toBe(1);
    expect(rows[0].damageToMonster).toBe(3);
    expect(rows[0].damageTotal).toBe(3);
  });

  it('专长目录与战报统计合并契约：无 play_dead_feat / retaliate_feat / brace_expert 错配且统计合并守恒', () => {
    const ids = new Set(FEAT_CATALOG.map((f) => f.id));
    expect(ids.has('play_dead')).toBe(true);
    expect(ids.has('retaliate')).toBe(true);
    expect(ids.has('play_dead_feat')).toBe(false);
    expect(ids.has('retaliate_feat')).toBe(false);
    expect(ids.has('brace_expert')).toBe(false);

    const a = mergeUnitStatsDelta(createEmptyUnitStats('tok_1', 'pc_bill', '比尔'), {
      damageDealt: 11,
      singleHitDamage: 6,
    });
    const b = mergeUnitStatsDelta(a, {
      damageDealt: 3,
      singleHitDamage: 3,
    });
    expect(b.damageDealt).toBe(14);
    expect(b.maxSingleHit).toBe(6);
  });
});
