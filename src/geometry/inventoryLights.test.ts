import { describe, expect, it, vi } from 'vitest';
vi.mock('@owlbear-rodeo/sdk', () => ({
  isCurve: () => false,
  isImage: () => false,
  isLine: () => false,
  isPath: () => false,
  isShape: () => false,
}));
import type { CharacterProfile, RoomRosterMetadata, TokenCombatMetadata } from '../types/metadata';
import { createFreshTurnState } from '../rules/constants';
import { evaluateTargetLighting } from './lightingCalc';
import { extractSceneEnvironment, type ParsedSceneEnvironment } from './parasiticAdapter';
import type { Item } from '@owlbear-rodeo/sdk';
import { getEffectiveHands } from '../rules/handEquipment';
import type { TokenGeo } from './gridMath';
import {
  computeAimAngleDeg,
  formatCompassDirection,
  mergeDynamicInventoryLights,
} from './inventoryLights';

function makeState(overrides: Record<string, unknown> = {}): TokenCombatMetadata {
  return {
    version: 1,
    charId: 'pc1',
    faction: 'pc',
    hp: 12,
    maxHp: 12,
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
    turn: createFreshTurnState(false),
    ...overrides,
  } as unknown as TokenCombatMetadata;
}

describe('inventoryLights integration', () => {
  it('merges lit carried & dropped inventory lights and ignores unlit ones', () => {
    const baseEnv: ParsedSceneEnvironment = { dpi: 150, walls: [], lights: [] };
    const roster: RoomRosterMetadata = {
      version: 1,
      characters: {
        pc1: {
          id: 'pc1',
          name: '汤马西',
          kind: 'pc',
          sizeGrids: 1,
          vision: 'normal',
          feats: [],
          bonds: [],
          weapons: [],
          skills: {},
          featPoints: 0,
          damocles: 'inactive',
          stats: {
            str: 40, con: 50, siz: 70, dex: 40, app: 70, int: 60, pow: 70, edu: 80,
            mov: 7, maxHp: 12, san: 70, luck: 70, armor: 0, db: '0',
          },
          inventory: [
            {
              id: 'lit_tac',
              name: '强光战术手电',
              qty: 1,
              category: 'light',
              location: 'carried',
              lightSpec: {
                brightRadiusGrids: 12,
                dimRadiusGrids: 24,
                isStrongLight: true,
                isCone: true,
                directionDeg: 0,
                lit: true,
              },
            },
            {
              id: 'off_lighter',
              name: '打火机',
              qty: 1,
              category: 'light',
              location: 'carried',
              lightSpec: { brightRadiusGrids: 0, dimRadiusGrids: 1, lit: false },
            },
          ],
        },
      },
    };

    const merged = mergeDynamicInventoryLights(
      baseEnv,
      {
        tok1: { id: 'tok1', name: '汤马西', position: { x: 0, y: 0 }, rotation: 90, state: makeState() },
      },
      {
        drop1: {
          id: 'drop1',
          name: '照明弹',
          position: { x: 900, y: 0 },
          meta: {
            version: 1,
            kind: 'item',
            droppedByName: '比尔',
            inventoryItem: {
              id: 'fl1',
              name: '照明弹',
              qty: 1,
              category: 'light',
              location: 'backpack',
              lightSpec: { brightRadiusGrids: 12, dimRadiusGrids: 24, isStrongLight: true, lit: true },
            },
          },
        },
      },
      roster
    );

    expect(merged.lights).toHaveLength(2);
    expect(merged.lights[0].source).toBe('inventory_carried');
    expect(merged.lights[0].shape).toBe('cone');
    expect(merged.lights[0].directionDeg).toBe(0);
    expect(merged.lights[1].source).toBe('inventory_dropped');
    expect(merged.lights[1].tier).toBe('bright');
  });

  it('breaks invisibility 50% miss rate only when strong tactical flashlight cone aims at target', () => {
    const dpi = 150;
    const attackerProfile = { id: 'pc1', name: '汤马西', vision: 'normal', feats: [] } as unknown as CharacterProfile;
    const attackerGeo: TokenGeo = {
      id: 'tok1',
      name: '汤马西',
      faction: 'pc',
      position: { x: 0, y: 0 },
      gx: 0,
      gy: 0,
      sizeGrids: 1,
      visualSpanGrids: 1,
      cells: [{ x: 0, y: 0 }],
      state: makeState(),
      profile: attackerProfile,
    };
    const invisibleEnemy: TokenGeo = {
      id: 'enemy1',
      name: '隐形怪',
      faction: 'enemy',
      position: { x: 4 * dpi, y: 0 }, // 正东 4 格
      gx: 4,
      gy: 0,
      sizeGrids: 1,
      visualSpanGrids: 1,
      cells: [{ x: 4, y: 0 }],
      state: makeState({
        charId: 'npc1',
        faction: 'enemy',
        statuses: [{ id: 'invisible' }],
      }),
    };

    const rosterEast: RoomRosterMetadata = {
      version: 1,
      characters: {
        pc1: {
          ...attackerProfile,
          inventory: [
            {
              id: 'tac1',
              name: '强光战术手电',
              qty: 1,
              category: 'light',
              location: 'carried',
              lightSpec: {
                brightRadiusGrids: 12,
                dimRadiusGrids: 24,
                isStrongLight: true,
                isCone: true,
                directionDeg: 0, // 朝正东直射
                lit: true,
              },
            },
          ],
        },
      },
    };

    const envEast = mergeDynamicInventoryLights(
      { dpi, walls: [], lights: [] },
      { tok1: { id: 'tok1', name: '汤马西', position: { x: 0, y: 0 }, state: attackerGeo.state } },
      {},
      rosterEast
    );
    const evalHit = evaluateTargetLighting(attackerGeo, invisibleEnemy, 'dark', envEast.lights, [], dpi);
    expect(evalHit.rawLight).toBe('bright');
    expect(evalHit.concealment).toBe('none');
    expect(evalHit.missRatePct).toBe(0);

    // 转到正北（-90°），目标不在光锥内 -> 回到黑暗 + 隐形 50%
    rosterEast.characters.pc1.inventory![0].lightSpec!.directionDeg = -90;
    const envNorth = mergeDynamicInventoryLights(
      { dpi, walls: [], lights: [] },
      { tok1: { id: 'tok1', name: '汤马西', position: { x: 0, y: 0 }, state: attackerGeo.state } },
      {},
      rosterEast
    );
    const evalMiss = evaluateTargetLighting(attackerGeo, invisibleEnemy, 'dark', envNorth.lights, [], dpi);
    expect(evalMiss.rawLight).toBe('dark');
    expect(evalMiss.concealment).toBe('total_50');
    expect(evalMiss.missRatePct).toBe(50);
  });

  it('computes compass aim angles cleanly', () => {
    expect(computeAimAngleDeg({ x: 0, y: 0 }, { x: 100, y: 0 })).toBe(0);
    expect(computeAimAngleDeg({ x: 0, y: 0 }, { x: 0, y: 100 })).toBe(90);
    expect(computeAimAngleDeg({ x: 0, y: 0 }, { x: 0, y: -100 })).toBe(-90);
    expect(formatCompassDirection(-90)).toContain('北');
    expect(formatCompassDirection(undefined)).toBe('跟随棋子');
  });

  it('applies 20% normal concealment when target stands inside steam/smoke obscurement zone', () => {
    const dpi = 150;
    const attackerGeo: TokenGeo = {
      id: 'atk',
      name: '调查员',
      faction: 'pc',
      position: { x: 0, y: 0 },
      gx: 0,
      gy: 0,
      cells: [{ x: 0, y: 0 }],
      sizeGrids: 1,
      visualSpanGrids: 1,
      state: makeState({ faction: 'pc' }),
    };
    const enemyGeo: TokenGeo = {
      id: 'enm',
      name: '敌人',
      faction: 'enemy',
      position: { x: 3 * dpi, y: 0 },
      gx: 3,
      gy: 0,
      cells: [{ x: 3, y: 0 }],
      sizeGrids: 1,
      visualSpanGrids: 1,
      state: makeState({ faction: 'enemy' }),
    };
    const steamZones = [
      {
        itemId: 'steam-1',
        name: '浓密蒸汽(20%隐蔽)',
        minX: 2.5 * dpi,
        maxX: 3.5 * dpi,
        minY: -0.5 * dpi,
        maxY: 0.5 * dpi,
        concealment: 'normal_20' as const,
      },
    ];
    const evalNormal = evaluateTargetLighting(attackerGeo, enemyGeo, 'normal', [], [], dpi, steamZones);
    expect(evalNormal.concealment).toBe('normal_20');
    expect(evalNormal.missRatePct).toBe(20);
    expect(evalNormal.reasons.some((r) => r.includes('浓密蒸汽'))).toBe(true);

    // 黑暗环境 50% 隐蔽仍优先于 20% 蒸汽（取最高不叠加）
    const evalDark = evaluateTargetLighting(attackerGeo, enemyGeo, 'dark', [], [], dpi, steamZones);
    expect(evalDark.concealment).toBe('total_50');
    expect(evalDark.missRatePct).toBe(50);
  });

  it('ignores HP条:fog HUD attachments when extracting obscurement zones and strips dangling hand IDs', () => {
    const fakeHudFog = {
      id: 'hud-fog-1',
      name: 'HP条:fog',
      layer: 'ATTACHMENT',
      visible: true,
      position: { x: 150, y: 150 },
      scale: { x: 1, y: 1 },
      metadata: {},
    } as unknown as Item;
    const env = extractSceneEnvironment([fakeHudFog], 150);
    expect(env.obscurementZones ?? []).toHaveLength(0);

    const profile: CharacterProfile = {
      id: 'pc1',
      name: '特工A',
      kind: 'pc',
      sizeGrids: 1,
      vision: 'normal',
      stats: { str: 50, con: 50, siz: 50, dex: 60, app: 50, int: 50, pow: 50, edu: 50, mov: 7, maxHp: 12, san: 60, luck: 50, armor: 0, db: '0' },
      skills: {},
      weapons: [{ id: 'w1', name: '左轮', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: 6, impale: true }],
      feats: [],
      bonds: [],
      featPoints: 0,
      damocles: 'inactive',
      inventory: [],
    };
    const st = makeState({
      equippedHands: { left: 'inv_deleted_flashlight', right: 'w1', initialized: true },
    });
    const hands = getEffectiveHands(st, profile);
    expect(hands.left).toBeNull();
    expect(hands.right).toBe('w1');
  });
});
