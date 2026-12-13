import { describe, expect, it, vi } from 'vitest';
vi.mock('@owlbear-rodeo/sdk', () => ({ default: { isAvailable: false, isReady: true } }));

import {
  buildTokenGeoList,
  detectFlanking,
  detectSoftCover,
  isConsciousForTactics,
} from '../src/geometry/gridMath';
import { computeIsPrimaryGmLeader } from '../src/obr/gmLeaderElection';
import {
  pushUndoSnapshot,
  undoTurnActionWithHands,
} from '../src/rules/actionStateMachine';
import { createFreshTurnState, createSampleInvestigator } from '../src/rules/constants';
import { applyLightCostToTurn } from '../src/rules/equipmentRules';
import { computePf1eFallPlan } from '../src/rules/fallDamageRules';
import { getEffectiveTargetConcealment } from '../src/rules/monsterAbilities';
import { encodeRosterForStorage, hydrateRosterFromRaw } from '../src/rules/rosterCodec';
import {
  applyDamageToToken,
  applyHealToToken,
  applyStressToToken,
} from '../src/rules/statusRules';
import { computeUnifiedTacticalModifiers } from '../src/rules/tacticalModifiers';
import { countNearbyHumanAllies, type TrackedToken } from '../src/store/useExtensionStore';
import type {
  CharacterProfile,
  RoomRosterMetadata,
  TokenCombatMetadata,
} from '../src/types/metadata';

function makeCharProfile(
  id: string,
  name: string,
  kind: 'pc' | 'npc' | 'animal' = 'pc'
): CharacterProfile {
  const sample = createSampleInvestigator();
  return {
    ...sample,
    id,
    name,
    kind,
    weapons: [],
    feats: [],
    bonds: [],
    inventory: [],
  };
}

function makeTokenState(overrides: Partial<TokenCombatMetadata> = {}): TokenCombatMetadata {
  return {
    version: 1,
    charId: 'pc_1',
    faction: 'pc',
    hp: 14,
    maxHp: 14,
    armor: 0,
    stress: 0,
    stressMax: 70,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    statuses: [],
    redCircle: { active: false },
    redBladeStacks: 0,
    dyingCheckCount: 0,
    firstAidReviveCount: 0,
    receivedStressRelief: false,
    usedLuckImprovisedCount: 0,
    usedGigaChad: false,
    usedSixthSense: false,
    usedSelfBreathe: false,
    usedComicRelief: false,
    usedDesperateGamble: false,
    usedGoToParis: false,
    usedSelfHarm: false,
    tookRealHpDamageThisCombat: false,
    onHighGround: false,
    inDifficultTerrain: false,
    weaponStates: {},
    turn: createFreshTurnState(),
    ...overrides,
  };
}

function makeTrackedToken(
  id: string,
  gx: number,
  gy: number,
  stateOverrides: Partial<TokenCombatMetadata> = {},
  dpi = 150
): TrackedToken {
  return {
    id,
    name: id,
    position: { x: (gx + 0.5) * dpi, y: (gy + 0.5) * dpi },
    worldSize: dpi,
    state: makeTokenState(stateOverrides),
  };
}

describe('Scheme 3 stability & combat rule invariants', () => {
  it('elects exactly one primary GM leader deterministically across multiple GMs', () => {
    const partyForA = [
      { id: 'gm_beta', role: 'GM' as const },
      { id: 'pl_1', role: 'PLAYER' as const },
    ];
    const partyForB = [
      { id: 'gm_alpha', role: 'GM' as const },
      { id: 'pl_1', role: 'PLAYER' as const },
    ];

    expect(computeIsPrimaryGmLeader('gm_alpha', 'GM', partyForA)).toBe(true);
    expect(computeIsPrimaryGmLeader('gm_beta', 'GM', partyForB)).toBe(false);
    expect(computeIsPrimaryGmLeader('pl_1', 'PLAYER', [])).toBe(false);
    expect(computeIsPrimaryGmLeader('gm_solo', 'GM', [])).toBe(true);
  });

  it('preserves explicit weapon abilitySpec and character notes through roster dehydration & hydration', () => {
    const boss = makeCharProfile('npc_boss', '活化主播', 'npc');
    (boss as unknown as { notes?: string }).notes = '2F 树屋核心首领备注';
    boss.weapons = [
      {
        id: 'w_custom_wave',
        name: '自定义干扰电波',
        category: 'unarmed',
        skill: 60,
        damage: '0',
        baseRangeGrids: 10,
        impale: false,
        notes: '全场干扰',
        abilitySpec: {
          kind: 'pow_stress_wave',
          shortBadge: 'POW压力',
          summary: '自定义全场 POW 检定压力冲击',
          failStressFormula: '1d10+4',
          passStressFormula: '1d4',
          capBeforeHalf: true,
        },
      },
    ];
    const roster: RoomRosterMetadata = {
      version: 1,
      characters: { [boss.id]: boss },
    };

    const encoded = encodeRosterForStorage(roster);
    const hydrated = hydrateRosterFromRaw(encoded);
    expect(hydrated).not.toBeNull();
    const restored = hydrated!.characters[boss.id];
    expect((restored as unknown as { notes?: string }).notes).toBe('2F 树屋核心首领备注');
    expect(restored.weapons[0].abilitySpec).toEqual(boss.weapons[0].abilitySpec);
    expect(restored.weapons[0].notes).toBe('全场干扰');
  });

  it('excludes 0 HP, dead, dying, paralyzed, and hidden props from flanking, soft cover, and nearby allies', () => {
    const dpi = 150;
    const p1 = makeCharProfile('pc_1', '比尔', 'pc');
    const p2 = makeCharProfile('pc_2', '路易莎', 'pc');
    const enemy = makeCharProfile('npc_1', '怪谈娃娃', 'npc');
    const roster: RoomRosterMetadata = {
      version: 1,
      characters: { pc_1: p1, pc_2: p2, npc_1: enemy },
    };

    expect(isConsciousForTactics(makeTokenState({ hp: 0 }))).toBe(false);
    expect(isConsciousForTactics(makeTokenState({ hp: 5, extraBadges: ['dead'] }))).toBe(false);
    expect(
      isConsciousForTactics(
        makeTokenState({ hp: 5, statuses: [{ id: 'paralyzed' }] })
      )
    ).toBe(false);

    // 1. 0 HP 倒地队友不应提供夹击，也不应计入 30 尺邻接同伴数
    const tokAttacker = makeTrackedToken('t_atk', 1, 2, { charId: 'pc_1', faction: 'pc' }, dpi);
    const tokTarget = makeTrackedToken('t_def', 2, 2, { charId: 'npc_1', faction: 'enemy' }, dpi);
    const tokDownedAlly = makeTrackedToken(
      't_ally',
      3,
      2,
      { charId: 'pc_2', faction: 'pc', hp: 0, statuses: [{ id: 'dying' }] },
      dpi
    );
    const tokensMap = {
      t_atk: tokAttacker,
      t_def: tokTarget,
      t_ally: tokDownedAlly,
    };
    const geos = buildTokenGeoList(tokensMap, roster, dpi);
    const flankRes = detectFlanking(
      geos.find((g) => g.id === 't_atk')!,
      geos.find((g) => g.id === 't_def')!,
      geos
    );
    expect(flankRes.flanked).toBe(false);
    expect(countNearbyHumanAllies('t_atk', tokensMap, roster, dpi)).toBe(0);

    // 2. 射线上躺着的 0 HP 尸体或未觉醒隐藏静物不应产生生物软掩蔽
    const shooter = makeTrackedToken('t_shoot', 0, 2, { charId: 'pc_1', faction: 'pc' }, dpi);
    const corpseMid = makeTrackedToken(
      't_corpse',
      2,
      2,
      { charId: 'npc_1', faction: 'enemy', hp: 0, extraBadges: ['dead'] },
      dpi
    );
    const hiddenPropMid = makeTrackedToken(
      't_prop',
      3,
      2,
      { charId: 'npc_1', faction: 'enemy', hp: 10, hiddenFromPlayers: true },
      dpi
    );
    const farEnemy = makeTrackedToken('t_far', 5, 2, { charId: 'npc_1', faction: 'enemy' }, dpi);
    const lineGeos = buildTokenGeoList(
      { t_shoot: shooter, t_corpse: corpseMid, t_prop: hiddenPropMid, t_far: farEnemy },
      roster,
      dpi
    );
    const soft = detectSoftCover(
      lineGeos.find((g) => g.id === 't_shoot')!,
      lineGeos.find((g) => g.id === 't_far')!,
      lineGeos
    );
    expect(soft.hasSoftCover).toBe(false);
  });

  it('breaks invisible 50% miss chance under bright light, lit badge, or control conditions', () => {
    const dpi = 150;
    const p1 = makeCharProfile('pc_1', '卡门', 'pc');
    const boss = makeCharProfile('npc_boss', '报幕员', 'npc');
    const roster: RoomRosterMetadata = {
      version: 1,
      characters: { pc_1: p1, npc_boss: boss },
    };

    const invNormal = makeTokenState({
      charId: 'npc_boss',
      faction: 'enemy',
      statuses: [{ id: 'invisible' }],
    });
    expect(getEffectiveTargetConcealment('none', invNormal, 'dim').concealment).toBe('total_50');

    // 强光直射破除虚化/隐形 50% 失手率
    const brightRes = getEffectiveTargetConcealment('none', invNormal, 'bright');
    expect(brightRes.concealment).toBe('none');
    expect(brightRes.invisibleActive).toBe(false);

    // 俯卧/纠缠/擒抱破除虚化/隐形 50% 失手率
    const invEntangled = makeTokenState({
      charId: 'npc_boss',
      faction: 'enemy',
      statuses: [{ id: 'invisible' }, { id: 'entangled', remainingRounds: 1 }],
    });
    expect(getEffectiveTargetConcealment('none', invEntangled, 'dim').concealment).toBe('none');

    // 统一战术修正管线在目标所在格存在明亮光源时同样不覆盖回 total_50
    const atkTok = makeTrackedToken('t_atk', 1, 1, { charId: 'pc_1', faction: 'pc' }, dpi);
    const defTok = makeTrackedToken(
      't_def',
      4,
      1,
      { charId: 'npc_boss', faction: 'enemy', statuses: [{ id: 'invisible' }] },
      dpi
    );
    const geos = buildTokenGeoList({ t_atk: atkTok, t_def: defTok }, roster, dpi);
    const unified = computeUnifiedTacticalModifiers({
      attackerGeo: geos[0],
      targetGeo: geos[1],
      allGeos: geos,
      ambientLight: 'dark',
      gridDpi: dpi,
      sharedTeamFeat: false,
      sceneEnv: {
        dpi,
        walls: [],
        lights: [
          {
            id: 'l_bright',
            name: '强光战术手电',
            position: defTok.position,
            tier: 'bright',
            shape: 'circle',
            radiusGrids: 3,
            extendGrids: 6,
            directionDeg: 0,
            coneAngleDeg: 360,
          },
        ],
      },
    });
    expect(unified.effectiveConcealment).toBe('none');
  });

  it('guards against NaN inputs and clears dying/paralyzed when healed above 0 from negative or manual dying', () => {
    const base = makeTokenState({ hp: 10, maxHp: 14, stress: 12, stressMax: 60 });
    expect(applyDamageToToken(base, undefined, Number.NaN).nextToken.hp).toBe(10);
    expect(applyHealToToken(base, Number.NaN).nextToken.hp).toBe(10);
    expect(applyStressToToken(base, undefined, Number.NaN).nextToken.stress).toBe(12);
    expect(computePf1eFallPlan({ heightFeet: Number.NaN }).diceCount).toBe(0);

    // 手动挂 dying 且 hp=0 或负血被急救拉起回正血量时，自动清除 dying + paralyzed 并记录拉起次数
    const manualDying = makeTokenState({
      hp: 0,
      maxHp: 14,
      statuses: [{ id: 'dying' }, { id: 'paralyzed' }, { id: 'bleeding' }],
    });
    const healedRes = applyHealToToken(manualDying, 3, {
      isFirstAidRevive: true,
      clearBleeding: true,
    });
    expect(healedRes.nextToken.hp).toBe(3);
    expect(
      healedRes.nextToken.statuses.some(
        (s) => s.id === 'dying' || s.id === 'paralyzed' || s.id === 'bleeding'
      )
    ).toBe(false);
    expect(healedRes.nextToken.firstAidReviveCount).toBe(1);
  });

  it('restores surface token state and hand equipment cleanly on undo', () => {
    let turn = createFreshTurnState();
    const prevHands = { left: null, right: 'w_pistol', initialized: true };
    turn = pushUndoSnapshot(turn, prevHands, {
      defensiveStance: undefined,
      ambushReady: undefined,
      flying: false,
      usedGoToParis: false,
    });
    turn = { ...turn, standardUsed: true };

    const undone = undoTurnActionWithHands(turn);
    expect(undone.nextTurn.standardUsed).toBe(false);
    expect(undone.restoredHands).toEqual(prevHands);
    expect(undone.restoredTokenState?.defensiveStance).toBeUndefined();
    expect(undone.restoredTokenState?.usedGoToParis).toBe(false);

    // 掏手电筒消耗移动槽自动压入撤回栈并支持完整回滚
    const lightTurn = applyLightCostToTurn(
      createFreshTurnState(),
      'move',
      '战术手电',
      prevHands
    );
    expect(lightTurn.moveUsed).toBe(true);
    expect(lightTurn.undoStack.length).toBe(1);
    const undoneLight = undoTurnActionWithHands(lightTurn);
    expect(undoneLight.nextTurn.moveUsed).toBe(false);
    expect(undoneLight.restoredHands).toEqual(prevHands);
  });
});
