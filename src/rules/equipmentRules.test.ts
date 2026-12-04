import { describe, expect, it } from 'vitest';
import type { CharacterProfile, InventoryItem, TokenCombatMetadata } from '../types/metadata';
import { createFreshTurnState } from './constants';
import { deriveTurnLimits } from './actionStateMachine';
import {
  computeEffectiveEquipment,
  planLightActivation,
} from './equipmentRules';
import { evaluateSelfNvgOverload, evaluateTargetLighting } from '../geometry/lightingCalc';
import type { TokenGeo } from '../geometry/gridMath';
import type { ParsedLightSource } from '../geometry/parasiticAdapter';

function makeTokenState(overrides: Record<string, unknown> = {}): TokenCombatMetadata {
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

function makeProfile(overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return {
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
      str: 50, con: 50, siz: 60, dex: 50, app: 50, int: 60, pow: 60, edu: 70,
      mov: 8, maxHp: 12, san: 60, luck: 60, armor: 0, db: '0',
    },
    ...overrides,
  };
}

describe('equipmentRules & NVG integration', () => {
  it('sums base + head + torso + shield armor and applies MOV penalty into deriveTurnLimits', () => {
    const helmet: InventoryItem = {
      id: 'h1', name: '现代战术头盔', qty: 1, category: 'armor',
      equipSlot: 'head', armorValue: 5, movPenalty: 0, location: 'carried',
    };
    const heavySuit: InventoryItem = {
      id: 't1', name: '重装防护服', qty: 1, category: 'armor',
      equipSlot: 'torso', armorValue: 4, movPenalty: 1, location: 'carried',
    };
    const shield: InventoryItem = {
      id: 's1', name: 'PC防暴盾', qty: 1, category: 'armor',
      equipSlot: 'hand', armorValue: 9, movPenalty: 1, location: 'carried',
    };
    const prof = makeProfile({
      feats: ['light_load'],
      inventory: [helmet, heavySuit, shield],
      equippedGear: { head: 'h1', torso: 't1' },
    });
    const st = makeTokenState({
      equippedHands: { left: 's1', right: null, initialized: true },
    });

    const summary = computeEffectiveEquipment(prof, st);
    expect(summary.totalArmor).toBe(18);
    expect(summary.totalMovPenalty).toBe(2);
    expect(summary.effectiveMov).toBe(6);

    // 轻装专长因护甲 > 0 不生效，且 MOV 从 8 降到 6
    const baseLimits = deriveTurnLimits({
      token: makeTokenState(),
      profile: makeProfile({ feats: ['light_load'] }),
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const heavyLimits = deriveTurnLimits({
      token: st,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    expect(heavyLimits.effectiveFullMove).toBeLessThan(baseLimits.effectiveFullMove);
  });

  it('enforces hand-light auto-equip, hands-full blocking, and carried vs backpack move economy', () => {
    const carriedLight: InventoryItem = {
      id: 'fl1', name: '强光战术手电', qty: 1, category: 'light',
      equipSlot: 'hand', location: 'carried',
      lightSpec: { brightRadiusGrids: 12, dimRadiusGrids: 24, isStrongLight: true, isCone: true, lit: false },
    };
    const packLight: InventoryItem = {
      ...carriedLight, id: 'fl2', location: 'backpack',
    };
    const prof = makeProfile({ inventory: [carriedLight, packLight] });

    // 双手已满 -> 拦截
    const fullHandsSt = makeTokenState({
      equippedHands: { left: 'w_shotgun', right: 'w_shotgun', initialized: true },
    });
    const blocked = planLightActivation({
      item: carriedLight, profile: prof, state: fullHandsSt,
      combatActive: true, isOffTurn: false, isGm: false,
    });
    expect(blocked.allowed).toBe(false);

    // 已握在手里 -> 跨回合也能自由动作开灯
    const heldSt = makeTokenState({
      equippedHands: { left: 'fl1', right: 'w_hg', initialized: true },
    });
    const freeOffTurn = planLightActivation({
      item: carriedLight, profile: prof, state: heldSt,
      combatActive: true, isOffTurn: true, isGm: false,
    });
    expect(freeOffTurn.allowed).toBe(true);
    expect(freeOffTurn.costKind).toBe('free');

    // 身上手电在半速留余状态下免费顺带掏出并自动拿进左手；背包手电不可半速留余
    const movedHalfSt = makeTokenState({
      equippedHands: { left: null, right: 'w_hg', initialized: true },
      turn: { ...createFreshTurnState(false), moveUsed: true, distanceMoved: 2 },
    });
    const surplusPlan = planLightActivation({
      item: carriedLight, profile: prof, state: movedHalfSt,
      combatActive: true, isOffTurn: false, isGm: false,
      limits: { isHalfMoveSurplusActive: true },
    });
    expect(surplusPlan.allowed).toBe(true);
    expect(surplusPlan.costKind).toBe('half_move_surplus');
    expect(surplusPlan.targetHand).toBe('left');

    const packBlocked = planLightActivation({
      item: packLight, profile: prof, state: movedHalfSt,
      combatActive: true, isOffTurn: false, isGm: false,
      limits: { isHalfMoveSurplusActive: true },
    });
    expect(packBlocked.allowed).toBe(false);
  });

  it('grants 12-grid dark-to-normal vision for NVG without breaking invisibility, and triggers overload under strong light', () => {
    const dpi = 150;
    const nvg: InventoryItem = {
      id: 'nvg1', name: '夜视仪(NVG)', qty: 1, category: 'tactical',
      equipSlot: 'head', location: 'carried',
      nvgSpec: { active: true, visionRangeGrids: 12, irBoost: false, irRangeGrids: 24 },
    };
    const prof = makeProfile({
      inventory: [nvg],
      equippedGear: { head: 'nvg1', torso: null },
    });
    const attacker: TokenGeo = {
      id: 't1', name: '汤马西', faction: 'pc',
      position: { x: 0, y: 0 }, gx: 0, gy: 0, sizeGrids: 1, visualSpanGrids: 1,
      cells: [{ x: 0, y: 0 }], state: makeTokenState(), profile: prof,
    };
    const darkTarget: TokenGeo = {
      id: 'e1', name: '暗处敌兵', faction: 'enemy',
      position: { x: 8 * dpi, y: 0 }, gx: 8, gy: 0, sizeGrids: 1, visualSpanGrids: 1,
      cells: [{ x: 8, y: 0 }], state: makeTokenState({ faction: 'enemy' }),
    };

    // 黑暗中 8 格内 -> 常光 0% 失手
    const resDark = evaluateTargetLighting(attacker, darkTarget, 'dark', [], [], dpi);
    expect(resDark.effectiveLight).toBe('normal');
    expect(resDark.missRatePct).toBe(0);

    // 隐形目标不被 NVG 破隐 -> 仍是 50% 失手
    const invisTarget: TokenGeo = {
      ...darkTarget,
      state: makeTokenState({ faction: 'enemy', statuses: [{ id: 'invisible' }] }),
    };
    const resInvis = evaluateTargetLighting(attacker, invisTarget, 'dark', [], [], dpi);
    expect(resInvis.missRatePct).toBe(50);

    // 被强光手电直射 -> 触发夜视仪过载告警
    const enemyStrongLight: ParsedLightSource = {
      itemId: 'l_enemy',
      name: '敌方强光手电',
      position: { x: 4 * dpi, y: 0 },
      tier: 'bright',
      radiusGrids: 12,
      extendGrids: 24,
      shape: 'cone',
      directionDeg: 180, // 朝正西直射汤马西
      coneAngleDeg: 55,
      source: 'inventory_carried',
    };
    const overload = evaluateSelfNvgOverload(attacker, 'dark', [enemyStrongLight], [], dpi);
    expect(overload.overloaded).toBe(true);
    expect(overload.warningText).toContain('夜视仪强光过载');
  });
});
