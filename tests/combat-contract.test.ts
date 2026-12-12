import {
  ACTION_CATALOG,
  computeActionsMeta,
  deriveTurnLimits,
  doesCombatManeuverProvokeAoO,
  filterAoOThreatenersForRangedShot,
  getDefensiveStanceAttackPenalty,
  getDefensiveStanceDodgeBonus,
  isTotalDefenseBlockingOffenseReaction,
  pushUndoSnapshot,
  shouldGrappleMakeAttackerFlatFooted,
  undoTurnActionWithHands,
} from '../src/rules/actionStateMachine';
import { computeThrowDeviationGrids, evaluateWeaponRange } from '../src/rules/weaponCatalog';
import {
  analyzeTacticalRelation,
  canRicochetBypassTotalCover,
  computeRicochetCoverDiscount,
} from '../src/geometry/gridMath';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@owlbear-rodeo/sdk', () => ({ default: { isAvailable: false } }));
import { applyDamageToToken, applyHealToToken, applyTurnStartRegen, STATUS_LABELS } from '../src/rules/statusRules';
import { evaluateSneakAttack, getFlatFootedReasons, isTokenFlatFooted } from '../src/rules/sneakRules';
import { encodeRosterForStorage, hydrateRosterFromRaw } from '../src/rules/rosterCodec';
import { buildAggroTargetSummaries } from '../src/rules/aggroRules';
import {
  computeSpecialAnimalOrderDiceModifiers,
  evaluateSustainedAnimalOrderOnOwnerTurnStart,
  isSupernaturalEntity,
} from '../src/rules/animalCommandRules';
import {
  doesPerceptionBreakStealth,
  evaluatePerceptionAbility,
} from '../src/rules/sneakRules';
import { FEAT_CATALOG } from '../src/rules/featCatalog';
import {
  getFeatPointBreakdown,
  refundFeatForFree,
  retrainAllFeatsForFree,
  unlockFeatWithPoint,
} from '../src/rules/featProgressionRules';
import { createEmptyUnitStats, mergeUnitStatsDelta } from '../src/rules/combatStatsRules';
import {
  isUnarmedWeaponProfile,
  parseInlineWeaponSkillPercent,
  rankSupportTargets,
  resolveWeaponSkillValue,
} from '../src/rules/handEquipment';
import { dedupeInitiativeEntries, withObrRetry } from '../src/obr/storage';
import {
  findSkinKeyByName,
  isDefaultDormantPropSkin,
  resolveTokenSkinMeta,
  resolveTokenSkinVariant,
  TOKEN_SKIN_LIST,
} from '../src/rules/tokenSkins';
import {
  applyNextAttackBuffToToken,
  canProfileUseCharge,
  computeCappedStressDelta,
  formatMonsterWeaponBadge,
  getEffectiveTargetConcealment,
  inferMonsterAbilitySpec,
  isInvisibleBypassedByCondition,
  isSeizableLivingWeapon,
} from '../src/rules/monsterAbilities';
import { existsSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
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

  it('Batch 35 持续伤与达摩克里斯契约：出血/着火无视护甲扣血应激活已武装达摩克里斯并触发濒死检定', () => {
    const armedProf = makeDummyProfile({ damocles: 'armed' });
    const burnRes = applyDamageToToken(makeDummyToken({ hp: 10, maxHp: 15, armor: 4 }), armedProf, 3, {
      ignoreArmor: true,
      sourceLabel: '着火',
    });
    expect(burnRes.actualHpLoss).toBe(3);
    expect(burnRes.damoclesShouldActivate).toBe(true);

    const dyingTok = makeDummyToken({
      hp: 0,
      maxHp: 15,
      statuses: [{ id: 'dying' }, { id: 'paralyzed' }],
    });
    const bleedRes = applyDamageToToken(dyingTok, armedProf, 1, {
      ignoreArmor: true,
      sourceLabel: '出血',
    });
    expect(bleedRes.triggeredDyingCheck).toBe(true);
    expect(bleedRes.dyingDifficulty).toBe('regular');
  });

  it('Batch 35 友伤与敌攻隔离契约：友军范围误伤 (fromEnemyAttack: false) 不消耗第六感也不叠红刀', () => {
    const prof = makeDummyProfile({ feats: ['sixth_sense', 'red_blade'] });
    const friendlyHit = applyDamageToToken(makeDummyToken({ hp: 15, maxHp: 15 }), prof, 4, {
      fromEnemyAttack: false,
      sourceLabel: '友军霰弹误伤',
    });
    expect(friendlyHit.blockedBySixthSense).toBe(false);
    expect(friendlyHit.actualHpLoss).toBe(4);
    expect(friendlyHit.nextToken.usedSixthSense).toBe(false);
    expect(friendlyHit.nextToken.redBladeStacks).toBe(0);
  });

  it('Batch 35 连续双枪叠加契约：两发连续命中正确累计红刀层数与单发重伤状态', () => {
    const prof = makeDummyProfile({ feats: ['red_blade'] });
    const shot1 = applyDamageToToken(makeDummyToken({ hp: 15, maxHp: 15 }), prof, 3, {
      fromEnemyAttack: true,
    });
    expect(shot1.nextToken.redBladeStacks).toBe(1);
    const shot2 = applyDamageToToken(shot1.nextToken, prof, 8, {
      fromEnemyAttack: true,
      majorWoundRollOverride: makeRoll(90, 60, 'fail'),
    });
    expect(shot2.nextToken.redBladeStacks).toBe(2);
    expect(shot2.triggeredMajorWound).toBe(true);
    expect(shot2.nextToken.statuses.map((x) => x.id)).toEqual(
      expect.arrayContaining(['prone', 'bleeding'])
    );
  });

  it('Batch 36 投掷专家契约：hasGrenadier 将投掷射程延长 1.5 倍', () => {
    const baseEval = evaluateWeaponRange(null, 8, { attackerStr: 50, isThrow: true });
    const grenEval = evaluateWeaponRange(null, 8, {
      attackerStr: 50,
      isThrow: true,
      hasGrenadier: true,
    });
    expect(grenEval.baseRangeGrids).toBeGreaterThan(baseEval.baseRangeGrids);
    expect(grenEval.maxRangeGrids).toBeGreaterThan(baseEval.maxRangeGrids);
  });

  it('Batch 36 专长动作状态机契约：装死脱仇、翻越跑酷、快手拔枪按规则解锁', () => {
    const prof = makeDummyProfile({
      feats: ['play_dead', 'parkour_vault', 'quick_draw'],
    });
    const tok = makeDummyToken({
      inDifficultTerrain: true,
    });
    const derived = computeActionsMeta({
      token: tok,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const byId = new Map((derived.actions).map((a) => [a.id, a]));
    expect(byId.get('play_dead_free')?.enabled).toBe(true);
    expect(byId.get('five_foot_step')?.enabled).toBe(true);
    expect(byId.get('charge')?.enabled).toBe(true);

    const movedTok = makeDummyToken({
      turn: { ...tok.turn, moveUsed: true },
    });
    const afterMove = computeActionsMeta({
      token: movedTok,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const drawAct = (afterMove.actions).find((a) => a.id === 'draw_weapon');
    expect(drawAct?.enabled).toBe(true);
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

  it('Batch 37 急救回血契约：0 HP 濒死拉起时必须同步清除 dying 与 paralyzed 并计入拉起上限', () => {
    const dyingTok = makeDummyToken({
      hp: 0,
      maxHp: 15,
      firstAidReviveCount: 0,
      dyingCheckCount: 2,
      statuses: [{ id: 'dying' }, { id: 'paralyzed' }, { id: 'bleeding' }],
    });
    const revive1 = applyHealToToken(dyingTok, 1, {
      clearBleeding: true,
      isFirstAidRevive: true,
      enhancedFirstAid: false,
    });
    expect(revive1.healed).toBe(1);
    expect(revive1.nextToken.hp).toBe(1);
    expect(revive1.nextToken.firstAidReviveCount).toBe(1);
    expect(revive1.nextToken.dyingCheckCount).toBe(2);
    const ids1 = revive1.nextToken.statuses.map((s) => s.id);
    expect(ids1).not.toContain('dying');
    expect(ids1).not.toContain('paralyzed');
    expect(ids1).not.toContain('bleeding');

    // 普通急救每战仅拉起/回血 1 次，第二次仅止血不回血
    const revive2 = applyHealToToken(revive1.nextToken, 1, {
      clearBleeding: true,
      isFirstAidRevive: true,
      enhancedFirstAid: false,
    });
    expect(revive2.healed).toBe(0);

    // 强化急救上限提升至 2 次
    const revive2Enhanced = applyHealToToken(revive1.nextToken, 2, {
      clearBleeding: true,
      isFirstAidRevive: true,
      enhancedFirstAid: true,
    });
    expect(revive2Enhanced.healed).toBe(2);
    expect(revive2Enhanced.nextToken.firstAidReviveCount).toBe(2);
  });

  it('Batch 37 专长边界与新接通专长契约：trip_disarm_pro / grapple_master / grenadier / ricochet_shot / team_vanguard_step / team_tactical_swap', () => {
    const baseProf = makeDummyProfile({ feats: [] });
    const proProf = makeDummyProfile({
      feats: [
        'trip_disarm_pro',
        'grapple_master',
        'grenadier',
        'ricochet_shot',
        'team_vanguard_step',
        'team_tactical_swap',
      ],
    });

    // 绊摔/缴械免借机
    expect(doesCombatManeuverProvokeAoO('trip', baseProf)).toBe(true);
    expect(doesCombatManeuverProvokeAoO('disarm', baseProf)).toBe(true);
    expect(doesCombatManeuverProvokeAoO('trip', proProf)).toBe(false);
    expect(doesCombatManeuverProvokeAoO('disarm', proProf)).toBe(false);

    // 关节擒拿免自身措手不及
    expect(shouldGrappleMakeAttackerFlatFooted(baseProf)).toBe(true);
    expect(shouldGrappleMakeAttackerFlatFooted(proProf)).toBe(false);

    // 投掷专家偏移减半 + 射程延长
    expect(computeThrowDeviationGrids(3, false)).toBe(3);
    expect(computeThrowDeviationGrids(3, true)).toBe(1);
    const gEval = evaluateWeaponRange(null, 8, {
      attackerStr: 50,
      isThrow: true,
      hasGrenadier: true,
    });
    expect(gEval.rangeLabel).toContain('投掷专家×1.5');

    // 跳弹压制破全掩蔽禁选 + 减 1 级掩蔽惩骰
    expect(canRicochetBypassTotalCover(baseProf)).toBe(false);
    expect(canRicochetBypassTotalCover(proProf)).toBe(true);
    expect(computeRicochetCoverDiscount('normal', baseProf)).toBe(0);
    expect(computeRicochetCoverDiscount('normal', proProf)).toBe(1);
    expect(computeRicochetCoverDiscount('improved', proProf)).toBe(1);

    // 协同推进(机1)邻接同伴时全速 +1 格 & 换位掩护(机3)解锁动作
    const tok = makeDummyToken();
    const baseDerived = computeActionsMeta({
      token: tok,
      profile: baseProf,
      nearbyHumanAllies: 1,
      isSurpriseRound: false,
    });
    const proDerived = computeActionsMeta({
      token: tok,
      profile: proProf,
      nearbyHumanAllies: 1,
      isSurpriseRound: false,
    });
    expect(proDerived.limits.effectiveFullMove).toBe(baseDerived.limits.effectiveFullMove + 1);
    expect(proDerived.actions.find((a) => a.id === 'team_tactical_swap_move')?.enabled).toBe(true);
  });

  it('Batch 37 特殊状态契约：panicked（恐慌）禁主动进攻，fatigued（疲乏）禁冲锋与奔跑', () => {
    const prof = makeDummyProfile();
    const panickedTok = makeDummyToken({
      statuses: [{ id: 'panicked', remainingRounds: 2 }],
    });
    const panickedDerived = computeActionsMeta({
      token: panickedTok,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const pById = new Map(panickedDerived.actions.map((a) => [a.id, a]));
    expect(pById.get('melee_attack')?.enabled).toBe(false);
    expect(pById.get('ranged_shot')?.enabled).toBe(false);
    expect(pById.get('move_distance')?.enabled).toBe(true);

    const fatiguedTok = makeDummyToken({
      statuses: [{ id: 'fatigued' }],
    });
    const fatiguedDerived = computeActionsMeta({
      token: fatiguedTok,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const fById = new Map(fatiguedDerived.actions.map((a) => [a.id, a]));
    expect(fById.get('charge')?.enabled).toBe(false);
    expect(fById.get('run')?.enabled).toBe(false);
    expect(fById.get('melee_attack')?.enabled).toBe(true);
  });

  it('Batch 40 契约：先攻去重防翻倍、RateLimitHit 指数退避重试、武器内联技能解析与急救目标优先相邻伤员', async () => {
    // 1. 先攻去重：保留多动 Boss 第 1/2 动，过滤重复插入的同一顺位
    const deduped = dedupeInitiativeEntries([
      { tokenId: 'boss1', charId: 'npc_boss', dex: 65, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false, turnSlot: 1, turnTotal: 2 },
      { tokenId: 'boss1', charId: 'npc_boss', dex: 65, tieBreaker: 2, faction: 'enemy', isDelayed: false, actedInSurprise: false, turnSlot: 1, turnTotal: 2 },
      { tokenId: 'boss1', charId: 'npc_boss', dex: 32, tieBreaker: 3, faction: 'enemy', isDelayed: false, actedInSurprise: false, turnSlot: 2, turnTotal: 2 },
      { tokenId: 'pc1', charId: 'pc_bill', dex: 85, tieBreaker: 4, faction: 'pc', isDelayed: false, actedInSurprise: false },
      { tokenId: 'pc1', charId: 'pc_bill', dex: 85, tieBreaker: 5, faction: 'pc', isDelayed: false, actedInSurprise: false },
    ]);
    expect(deduped).toHaveLength(3);
    expect(deduped.map((e) => `${e.tokenId}:${e.turnSlot ?? 1}`)).toEqual([
      'boss1:1',
      'boss1:2',
      'pc1:1',
    ]);

    // 2. RateLimitHit 自动退避重试并成功返回
    let attempts = 0;
    const retryRes = await withObrRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw { error: { name: 'RateLimitHit', message: 'Too many requests' } };
        }
        return 'ok';
      },
      3,
      5
    );
    expect(retryRes).toBe('ok');
    expect(attempts).toBe(3);

    // 3. 武器内联技能百分比解析：手斧 (斧60%) 应优先返回 60 而非基础格斗 54
    const luisaProf = makeDummyProfile({ skills: { fighting_brawl: 54 } });
    const handAxe = {
      id: 'w_luisa_axe',
      name: '手斧 (斧60%)',
      category: 'melee_blade' as const,
      skill: 'fighting_brawl' as const,
      damage: '1d6+1+db',
      baseRangeGrids: 1,
      impale: true,
    };
    expect(parseInlineWeaponSkillPercent(handAxe)).toBe(60);
    expect(resolveWeaponSkillValue(handAxe, luisaProf, 50)).toBe(60);

    // 4. 急救目标默认排序：相邻受伤队友（路易莎 6/14）必须排在同样相邻的满血队友（雷蒙德 16/16）之前
    const tomasi = {
      id: 'tok_tomasi',
      position: { x: 0, y: 0 },
      state: makeDummyToken({ hp: 14, maxHp: 14 }),
    };
    const raymondFull = {
      id: 'tok_raymond',
      position: { x: 140, y: 0 },
      state: makeDummyToken({ hp: 16, maxHp: 16 }),
    };
    const luisaHurt = {
      id: 'tok_luisa',
      position: { x: 150, y: 0 },
      state: makeDummyToken({ hp: 6, maxHp: 14, statuses: [{ id: 'bleeding' }] }),
    };
    const ranked = rankSupportTargets([raymondFull, luisaHurt, tomasi], tomasi, 'first_aid', 150);
    expect(ranked[0].id).toBe('tok_luisa');
  });

  it('Batch 41 契约：高台近战高打低 +1 奖骰、撤回同步回滚持械手部状态', () => {
    // 1. 高台对低地近战与远程均获得 +1 奖励骰
    const highTok = makeDummyToken({ onHighGround: true, faction: 'pc' });
    const lowTok = makeDummyToken({ onHighGround: false, faction: 'enemy', charId: 'npc_1' });
    const prof = makeDummyProfile();
    const atkGeo = {
      id: 'atk',
      name: '高台角色',
      faction: 'pc' as const,
      state: highTok,
      profile: prof,
      gx: 1.5,
      gy: 1.5,
      sizeGrids: 1,
      visualSpanGrids: 1,
      cells: [{ x: 1, y: 1 }],
      reachGrids: 1,
    };
    const tgtGeo = {
      id: 'tgt',
      name: '低地敌人',
      faction: 'enemy' as const,
      state: lowTok,
      profile: prof,
      gx: 2.5,
      gy: 1.5,
      sizeGrids: 1,
      visualSpanGrids: 1,
      cells: [{ x: 2, y: 1 }],
      reachGrids: 1,
    };
    const rel = analyzeTacticalRelation(atkGeo, tgtGeo, [atkGeo, tgtGeo], false);
    expect(rel.meleeBonus).toBeGreaterThanOrEqual(1);
    expect(rel.meleeReasons.some((r) => r.includes('高台高打低'))).toBe(true);
    expect(rel.rangedBonus).toBeGreaterThanOrEqual(1);

    // 2. 撤回拔武同步回滚 equippedHandsSnapshot
    const tok = makeDummyToken();
    const prevHands = { left: null, right: 'w_pistol', initialized: true };
    const pushed = pushUndoSnapshot(tok.turn, prevHands);
    pushed.moveUsed = true;
    const { nextTurn, restoredHands } = undoTurnActionWithHands(pushed);
    expect(nextTurn.moveUsed).toBe(false);
    expect(restoredHands).toEqual(prevHands);
  });

  it('Batch 42 契约：5尺快步执行后必须双向锁定距离移动与冲锋，徒手武器识别统一去重', () => {
    const prof = makeDummyProfile();
    const afterStep = makeDummyToken();
    afterStep.turn.fiveFootStepUsed = true;

    const derived = computeActionsMeta({
      token: afterStep,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    expect(derived.limits.remainingMoveGrids).toBe(0);
    expect(derived.limits.maxAllowedMoveNow).toBe(0);
    const byId = new Map(derived.actions.map((a) => [a.id, a]));
    expect(byId.get('move_distance')?.enabled).toBe(false);
    expect(byId.get('charge')?.enabled).toBe(false);
    expect(byId.get('run')?.enabled).toBe(false);
    expect(byId.get('secondary_move')?.enabled).toBe(false);
    expect(byId.get('draw_weapon')?.enabled).toBe(true);

    expect(isUnarmedWeaponProfile({ id: 'w_frost_brawl', name: '徒手格斗', category: 'unarmed' })).toBe(true);
    expect(isUnarmedWeaponProfile({ id: 'custom_1', name: '徒手 (1d3+db)', category: 'melee_blunt' })).toBe(true);
    expect(isUnarmedWeaponProfile({ id: 'w_axe', name: '手斧 (斧60%)', category: 'melee_blade' })).toBe(false);
  });

  it('首领自动化契约：多反应额度、回合初满血倒带再生/封锁与 v2 压缩无损透传', () => {
    const bossProf: CharacterProfile = {
      ...makeDummyProfile(),
      id: 'npc_puppet_17',
      name: '报幕员',
      kind: 'npc',
      turnsPerRound: 2,
      reactionsPerRound: 3,
      regenMode: 'full',
      regenLabel: 'VHS帧回滚倒带',
      stats: { ...makeDummyProfile().stats, maxHp: 18, armor: 0 },
    };

    // 1. 多反应额度：reactionsPerRound = 3 => extraReactionsMax = 2 (共 3 次反应)
    const bossTok = makeDummyToken({ charId: 'npc_puppet_17', faction: 'enemy', hp: 18, maxHp: 18 });
    const derived = computeActionsMeta({
      token: bossTok,
      profile: bossProf,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    expect(derived.limits.extraReactionsMax).toBe(2);

    // 2. 0 HP 未封锁/未处决时回合初触发 VHS 满血倒带复活并清掉 dying/paralyzed
    const downedBoss = makeDummyToken({
      charId: 'npc_puppet_17',
      faction: 'enemy',
      hp: 0,
      maxHp: 18,
      statuses: [{ id: 'dying' }, { id: 'paralyzed' }],
    });
    const revived = applyTurnStartRegen(downedBoss, bossProf);
    expect(revived.healed).toBe(18);
    expect(revived.revivedFromZero).toBe(true);
    expect(revived.nextToken.hp).toBe(18);
    expect(revived.nextToken.statuses.some((s) => s.id === 'dying' || s.id === 'paralyzed')).toBe(false);

    // 3. 3F 收音机封锁再生（regenBlocked）或正式阵亡（dead 徽章）时严格跳过再生
    const blocked = applyTurnStartRegen({ ...downedBoss, regenBlocked: true }, bossProf);
    expect(blocked.healed).toBe(0);
    expect(blocked.blocked).toBe(true);
    expect(blocked.nextToken.hp).toBe(0);

    const executed = applyTurnStartRegen({ ...downedBoss, extraBadges: ['dead'] }, bossProf);
    expect(executed.healed).toBe(0);
    expect(executed.blocked).toBe(true);

    // 4. 固定值再生模式
    const fixedProf: CharacterProfile = { ...bossProf, regenMode: 'fixed', regenAmount: 5 };
    const fixedRes = applyTurnStartRegen({ ...bossTok, hp: 7 }, fixedProf);
    expect(fixedRes.healed).toBe(5);
    expect(fixedRes.nextToken.hp).toBe(12);

    // 5. v2 压缩编解码 100% 无损保留新字段
    const encoded = encodeRosterForStorage({ version: 1, characters: { npc_puppet_17: bossProf } });
    const restored = hydrateRosterFromRaw(encoded);
    expect(restored?.characters.npc_puppet_17.reactionsPerRound).toBe(3);
    expect(restored?.characters.npc_puppet_17.regenMode).toBe('full');
    expect(restored?.characters.npc_puppet_17.regenLabel).toBe('VHS帧回滚倒带');
  });

  it('措手不及全 4 来源统一判定 + PF1e 偷袭方案 A（无命中奖励骰、默认 0 附伤、锁死守方反应）与挤行新人话命名', () => {
    expect(STATUS_LABELS.squeezing_half).toBe('狭窄受限');
    expect(STATUS_LABELS.squeezing_tight).toBe('极度拥挤');

    // 1. 4 种措手不及来源（突袭/反应耗尽/红圈锁/受控状态）均应判定为 flat-footed
    const normalTok = makeDummyToken();
    expect(isTokenFlatFooted(normalTok)).toBe(false);

    const surprisedTok = makeDummyToken({
      turn: {
        ...normalTok.turn,
        flatFooted: { ...normalTok.turn.flatFooted, surprise: true },
      },
    });
    expect(isTokenFlatFooted(surprisedTok)).toBe(true);
    expect(getFlatFootedReasons(surprisedTok)).toContain('突袭未察觉');

    const redLockedTok = makeDummyToken({
      turn: {
        ...normalTok.turn,
        flatFooted: { ...normalTok.turn.flatFooted, redCircleLocked: true },
      },
    });
    expect(isTokenFlatFooted(redLockedTok)).toBe(true);
    expect(getFlatFootedReasons(redLockedTok)).toContain('仇恨锁定措手不及');
    expect(ACTION_CATALOG.some((a) => (a.id as string) === 'steal_red_circle')).toBe(false);

    const dazedTok = makeDummyToken({ statuses: [{ id: 'dazed' }] });
    expect(isTokenFlatFooted(dazedTok)).toBe(true);
    expect(getFlatFootedReasons(dazedTok)).toContain('受控失防');

    // 2. 偷袭方案 A：隐匿现身暴起锁死守方闪避/反击，但绝不给攻方加命中奖励骰，默认也不附带额外伤害
    const ambusher = makeDummyToken({ faction: 'enemy', ambushReady: true });
    const baseProf = makeDummyProfile();
    const resA = evaluateSneakAttack({
      attackerState: ambusher,
      attackerProfile: baseProf,
      defenderState: normalTok,
      isRanged: false,
      distanceGrids: 1,
    });
    expect(resA.triggered).toBe(true);
    expect(resA.forceDefenderFlatFooted).toBe(true);
    expect(resA.hitBonusDice).toBe(0);
    expect(resA.extraDamageFormula).toBeUndefined();

    // 3. 远程偷袭超过 30 尺（6 格）自动失效
    const farRes = evaluateSneakAttack({
      attackerState: ambusher,
      attackerProfile: baseProf,
      defenderState: normalTok,
      isRanged: true,
      distanceGrids: 7,
    });
    expect(farRes.triggered).toBe(false);
    expect(farRes.forceDefenderFlatFooted).toBe(false);
    expect(farRes.blockedByRange).toBe(true);

    // 4. 可选刺客精准附伤（档案配置 sneakDamageFormula）对措手不及/偷袭生效，但遇完全隐蔽不生效，且编解码无损保留
    const assassinProf: CharacterProfile = { ...baseProf, sneakDamageFormula: '1d4' };
    const precRes = evaluateSneakAttack({
      attackerState: normalTok,
      attackerProfile: assassinProf,
      defenderState: surprisedTok,
      isRanged: true,
      distanceGrids: 6,
      targetTotalConcealment: false,
    });
    expect(precRes.triggered).toBe(true);
    expect(precRes.forceDefenderFlatFooted).toBe(false);
    expect(precRes.hitBonusDice).toBe(0);
    expect(precRes.extraDamageFormula).toBe('1d4');

    const concealedRes = evaluateSneakAttack({
      attackerState: normalTok,
      attackerProfile: assassinProf,
      defenderState: surprisedTok,
      isRanged: false,
      distanceGrids: 1,
      targetTotalConcealment: true,
    });
    expect(concealedRes.extraDamageFormula).toBeUndefined();
    expect(concealedRes.precisionBlockedByConcealment).toBe(true);

    const encoded = encodeRosterForStorage({ version: 1, characters: { assassin: assassinProf } });
    const restored = hydrateRosterFromRaw(encoded);
    expect(restored?.characters.assassin.sneakDamageFormula).toBe('1d4');
  });

  it('战后与休整期专长配置：允许留点缓选、免费单条/全部重训、防刷硬币点、达摩克里斯激活锁与战斗中严禁切换', () => {
    const base: CharacterProfile = {
      ...makeDummyProfile(),
      feats: [],
      featPoints: 2,
      bentCoinFeatPoints: 1, // 1 点普通 + 1 点硬币
      totalFeatPointsEarned: 2,
      damocles: 'inactive',
    };

    // 1. 战斗轮进行中严禁解锁、退还或重训
    const blockedUnlock = unlockFeatWithPoint(base, 'quick_draw', { combatActive: true });
    expect(blockedUnlock.ok).toBe(false);
    expect(blockedUnlock.nextProfile.feats).toEqual([]);
    expect(blockedUnlock.nextProfile.featPoints).toBe(2);

    // 2. 非战斗期解锁优先消耗硬币点，保留可投硬币的普通点
    const u1 = unlockFeatWithPoint(base, 'quick_draw', { combatActive: false });
    expect(u1.ok).toBe(true);
    expect(u1.nextProfile.feats).toEqual(['quick_draw']);
    expect(u1.nextProfile.featPoints).toBe(1);
    expect(u1.nextProfile.bentCoinFeatPoints).toBe(0);
    expect(getFeatPointBreakdown(u1.nextProfile).normalPoints).toBe(1);

    const u2 = unlockFeatWithPoint(u1.nextProfile, 'damocles', { combatActive: false });
    expect(u2.ok).toBe(true);
    expect(u2.nextProfile.feats).toEqual(['quick_draw', 'damocles']);
    expect(u2.nextProfile.featPoints).toBe(0);

    // 3. 战斗中禁止退还与重训
    expect(refundFeatForFree(u2.nextProfile, 'quick_draw', { combatActive: true }).ok).toBe(false);
    expect(retrainAllFeatsForFree(u2.nextProfile, { combatActive: true }).ok).toBe(false);

    // 4. 非战斗期免费退还单条专长：返还 1 点且计入不可再投硬币额度（防重训刷硬币）
    const r1 = refundFeatForFree(u2.nextProfile, 'quick_draw', { combatActive: false });
    expect(r1.ok).toBe(true);
    expect(r1.nextProfile.feats).toEqual(['damocles']);
    expect(r1.nextProfile.featPoints).toBe(1);
    expect(r1.nextProfile.bentCoinFeatPoints).toBe(1);
    expect(getFeatPointBreakdown(r1.nextProfile).normalPoints).toBe(0);

    // 5. 已激活的达摩克里斯不可免费退还，但同角色其余专长仍可一键免费重训
    const armedAndActivated: CharacterProfile = {
      ...r1.nextProfile,
      feats: ['damocles', 'gun_parry'],
      featPoints: 0,
      damocles: 'activated',
    };
    expect(refundFeatForFree(armedAndActivated, 'damocles', { combatActive: false }).ok).toBe(false);
    const retrainRes = retrainAllFeatsForFree(armedAndActivated, { combatActive: false });
    expect(retrainRes.ok).toBe(true);
    expect(retrainRes.nextProfile.feats).toEqual(['damocles']);
    expect(retrainRes.nextProfile.featPoints).toBe(1);
    expect(retrainRes.nextProfile.bentCoinFeatPoints).toBe(1);
    expect(getFeatPointBreakdown(retrainRes.nextProfile).normalPoints).toBe(0);
  });

  it('抵近射击借机过滤契约：贴脸射 A 时未学抵近精通仅旁侧 B 借机，射远处 C 时 A/B 全借机，学抵近精通则全豁免', () => {
    const threateners = [
      { id: 'enemy_a', name: '敌人A', charId: 'npc_a' },
      { id: 'enemy_b', name: '敌人B', charId: 'npc_b' },
    ];

    // 1. 无抵近精通，贴脸 1 格对 A 抵近开枪 -> 排除被顶着脑门的 A，仅旁侧 B 触发借机
    const pbNoMaster = filterAoOThreatenersForRangedShot({
      actionId: 'ranged_shot',
      threateningEnemies: threateners,
      targetTokenId: 'enemy_a',
      targetDistanceGrids: 1,
      hasPointBlankMaster: false,
    });
    expect(pbNoMaster.map((x) => x.id)).toEqual(['enemy_b']);

    // 2. 无抵近精通，顶着 A/B 威胁格偏头射 4 格外的 C -> A 和 B 全部触发借机
    const farShot = filterAoOThreatenersForRangedShot({
      actionId: 'ranged_shot',
      threateningEnemies: threateners,
      targetTokenId: 'enemy_c',
      targetDistanceGrids: 4,
      hasPointBlankMaster: false,
    });
    expect(farShot.map((x) => x.id)).toEqual(['enemy_a', 'enemy_b']);

    // 3. 习得抵近精通，贴脸 1 格对 A 开枪 -> A 和 B 全部豁免借机
    const pbWithMaster = filterAoOThreatenersForRangedShot({
      actionId: 'ranged_shot',
      threateningEnemies: threateners,
      targetTokenId: 'enemy_a',
      targetDistanceGrids: 1,
      hasPointBlankMaster: true,
    });
    expect(pbWithMaster).toEqual([]);

    // 4. 双枪齐射贴脸 1 格射 A 同理仅 B 借机
    const dualPb = filterAoOThreatenersForRangedShot({
      actionId: 'dual_pistols_volley',
      threateningEnemies: threateners,
      targetTokenId: 'enemy_a',
      targetDistanceGrids: 1,
      hasPointBlankMaster: false,
    });
    expect(dualPb.map((x) => x.id)).toEqual(['enemy_b']);
  });

  it('潜行、全防御（档位 B）与防御式战斗契约：动作槽位/半速留余/闪避奖骰/连反减惩/禁反击借机与攻方惩骰', () => {
    const prof = makeDummyProfile();
    const baseTok = makeDummyToken();

    // 1. 动作目录校验：stealth_act 为移动动作且可半速留余不引借机；total_defense 为标准动作不引借机
    const stealthDef = ACTION_CATALOG.find((a) => a.id === 'stealth_act');
    const totalDef = ACTION_CATALOG.find((a) => a.id === 'total_defense');
    expect(stealthDef?.slot).toBe('move');
    expect(stealthDef?.halfMoveSurplusEligible).toBe(true);
    expect(stealthDef?.baseProvokesAoO).toBe(false);
    expect(totalDef?.slot).toBe('standard');
    expect(totalDef?.baseProvokesAoO).toBe(false);

    // 半速移动留余时潜行可免费附带执行
    const halfMovedTok = makeDummyToken({
      turn: { ...baseTok.turn, moveUsed: true, distanceMoved: 2 },
    });
    const halfActions = computeActionsMeta({ token: halfMovedTok, profile: prof });
    const stealthMeta = halfActions.actions.find((a) => a.id === 'stealth_act');
    expect(stealthMeta?.enabled).toBe(true);
    expect(stealthMeta?.canUseHalfMoveBonus).toBe(true);

    // 2. 全防御（档位 B）：闪避 +1 奖骰，连反惩骰从 0/1/2 降为 0/0/1，禁止反击与借机，不影响攻方惩骰
    const tdTok0 = makeDummyToken({
      defensiveStance: 'total_defense',
      turn: { ...baseTok.turn, baseReactionUsed: false, extraReactionsUsed: 0 },
    });
    const tdTok1 = makeDummyToken({
      defensiveStance: 'total_defense',
      turn: { ...baseTok.turn, baseReactionUsed: true, extraReactionsUsed: 0 },
    });
    const tdTok2 = makeDummyToken({
      defensiveStance: 'total_defense',
      turn: { ...baseTok.turn, baseReactionUsed: true, extraReactionsUsed: 1 },
    });
    expect(getDefensiveStanceDodgeBonus(tdTok0)).toBe(1);
    expect(isTotalDefenseBlockingOffenseReaction(tdTok0)).toBe(true);
    expect(deriveTurnLimits({ token: tdTok0, profile: prof }).nextReactionPenaltyDice).toBe(0);
    expect(deriveTurnLimits({ token: tdTok1, profile: prof }).nextReactionPenaltyDice).toBe(0);
    expect(deriveTurnLimits({ token: tdTok2, profile: prof }).nextReactionPenaltyDice).toBe(1);

    // 对照常态连反惩骰为 0/1/2
    const normTok1 = makeDummyToken({
      turn: { ...baseTok.turn, baseReactionUsed: true, extraReactionsUsed: 0 },
    });
    const normTok2 = makeDummyToken({
      turn: { ...baseTok.turn, baseReactionUsed: true, extraReactionsUsed: 1 },
    });
    expect(deriveTurnLimits({ token: normTok1, profile: prof }).nextReactionPenaltyDice).toBe(1);
    expect(deriveTurnLimits({ token: normTok2, profile: prof }).nextReactionPenaltyDice).toBe(2);

    // 3. 防御式战斗：主动勾选或已处于姿态时攻方 +1 惩骰，闪避 +1 奖骰，且不禁止反击与借机
    const fdTok = makeDummyToken({ defensiveStance: 'fighting_defensively' });
    expect(getDefensiveStanceAttackPenalty(baseTok, false)).toBe(0);
    expect(getDefensiveStanceAttackPenalty(baseTok, true)).toBe(1);
    expect(getDefensiveStanceAttackPenalty(fdTok, false)).toBe(1);
    expect(getDefensiveStanceDodgeBonus(fdTok)).toBe(1);
    expect(isTotalDefenseBlockingOffenseReaction(fdTok)).toBe(false);
    expect(deriveTurnLimits({ token: fdTok, profile: prof }).nextReactionPenaltyDice).toBe(0);
  });

  it('第一战怪物皮肤包契约：全部 7 种怪物自动按名称匹配、保持真实像素比例且磁盘贴图零缺失', () => {
    expect(findSkinKeyByName('报幕员')).toBe('11_报幕员');
    expect(findSkinKeyByName('活化红黄玩具车')).toBe('12_活化玩具车');
    expect(findSkinKeyByName('玩具车')).toBe('12_活化玩具车');
    expect(findSkinKeyByName('活化手推割草机')).toBe('13_活化割草机');
    expect(findSkinKeyByName('活化除草机')).toBe('13_活化割草机');
    expect(findSkinKeyByName('活化烧烤架')).toBe('14_活化烧烤架');
    expect(findSkinKeyByName('活化书包')).toBe('15_活化书包');
    expect(findSkinKeyByName('活化花园水管')).toBe('16_活化花园水管');
    expect(findSkinKeyByName('活化木工锯锤')).toBe('17_活化木工锯锤');
    expect(findSkinKeyByName('活化锯斧')).toBe('17_活化木工锯锤');

    const carMeta = resolveTokenSkinMeta('12_活化玩具车', 'normal');
    expect(carMeta?.width).toBe(498);
    expect(carMeta?.height).toBe(320);
    expect(carMeta?.dpi).toBe(498);
    expect(carMeta?.url).toContain('tokens/act1-weirdcore/toy_car_original.png');

    const mowerAwake = resolveTokenSkinMeta('13_活化割草机', 'normal');
    const mowerStill = resolveTokenSkinMeta('13_活化割草机', 'dying');
    const mowerDormant = resolveTokenSkinMeta('13_活化割草机', 'dormant');
    expect(mowerAwake?.url).toContain('lawnmower_awake.png');
    expect(mowerStill?.url).toContain('lawnmower_still.png');
    expect(mowerDormant?.url).toContain('lawnmower_still.png');
    expect(mowerAwake?.width).toBe(192);
    expect(mowerAwake?.height).toBe(192);

    // 隐匿未活化态自动推导为 dormant（无五官静物），现身清除 hiddenFromPlayers 后自动切回 normal（活化有五官）
    const hiddenTok = makeDummyToken({ faction: 'enemy', hiddenFromPlayers: true });
    expect(resolveTokenSkinVariant(hiddenTok)).toBe('dormant');
    expect(resolveTokenSkinVariant({ ...hiddenTok, hiddenFromPlayers: undefined })).toBe('normal');

    // 6 件活化道具均默认以静物潜伏（绑定/入列/战后默认无五官+藏血条），报幕员与调查员不默认潜伏
    expect(isDefaultDormantPropSkin({ name: '活化手推割草机' })).toBe(true);
    expect(isDefaultDormantPropSkin({ name: '活化红黄玩具车' })).toBe(true);
    expect(isDefaultDormantPropSkin({ name: '活化烧烤架' })).toBe(true);
    expect(isDefaultDormantPropSkin({ name: '活化书包' })).toBe(true);
    expect(isDefaultDormantPropSkin({ name: '活化花园水管' })).toBe(true);
    expect(isDefaultDormantPropSkin({ name: '活化木工锯锤' })).toBe(true);
    expect(isDefaultDormantPropSkin({ name: '报幕员' })).toBe(false);
    expect(isDefaultDormantPropSkin({ name: '比尔' })).toBe(false);

    // 磁盘零缺失校验：所有皮肤包引用的 PNG 必须存在于 public/ 目录
    for (const pack of TOKEN_SKIN_LIST) {
      const dir = pack.baseDir ?? 'tokens/characters/';
      for (const file of Object.values(pack.files)) {
        if (!file) continue;
        const abs = resolvePath(process.cwd(), 'public', dir, file);
        expect(existsSync(abs), `缺失皮肤贴图: ${abs}`).toBe(true);
      }
    }
  });

  it('怪物特殊招式自动化契约：报幕员 5 招与 6 件活化道具自动推导、首轮不过半截断与功率过载真增幅', () => {
    const mkW = (name: string, damage = '0'): import('../src/types/metadata').WeaponProfile => ({
      id: `w_${name}`,
      name,
      category: 'thrown',
      skill: 'intimidate',
      damage,
      baseRangeGrids: 12,
      impale: false,
    });

    const toneSpec = inferMonsterAbilitySpec(mkW('紧急插播'), { name: '报幕员' });
    expect(toneSpec?.kind).toBe('pow_stress_wave');
    expect(toneSpec?.scope).toBe('all_pcs');
    expect(toneSpec?.failStressFormula).toBe('3d6');
    expect(toneSpec?.passStressFormula).toBe('1d6');
    expect(toneSpec?.capBelowHalf).toBe(true);
    expect(formatMonsterWeaponBadge(mkW('紧急插播'), toneSpec)).toBe('群体加压');

    const ovwSpec = inferMonsterAbilitySpec(mkW('覆写'), { name: '报幕员' });
    expect(ovwSpec?.kind).toBe('awaken_props');
    expect(ovwSpec?.maxAwakenPerCast).toBe(2);
    expect(ovwSpec?.maxActiveOnField).toBe(3);

    const ampSpec = inferMonsterAbilitySpec(mkW('过载'), { name: '报幕员' });
    expect(ampSpec?.kind).toBe('overload_buff');
    expect(ampSpec?.buffBonusDice).toBe(1);
    expect(ampSpec?.buffExtraDamage).toBe(2);
    expect(ampSpec?.redCircleStressFormula).toBe('2d6');

    const gazeSpec = inferMonsterAbilitySpec(mkW('凝视'), { name: '报幕员' });
    expect(gazeSpec?.kind).toBe('pow_stress_wave');
    expect(gazeSpec?.scope).toBe('single');
    expect(gazeSpec?.capBelowHalf).toBe(false);

    const invisSpec = inferMonsterAbilitySpec(mkW('虚化'), { name: '报幕员' });
    expect(invisSpec?.kind).toBe('self_status');
    expect(invisSpec?.selfStatusId).toBe('invisible');

    expect(inferMonsterAbilitySpec(mkW('抛洒热炭', '1d8'), { name: '活化烧烤架' })?.onResolveSpawnFire).toBe(true);
    expect(inferMonsterAbilitySpec(mkW('扑脸套头', '1d4'), { name: '活化书包' })?.onHitStatus).toBe('blinded');
    const toyCarCharge = inferMonsterAbilitySpec(mkW('直线冲撞', '1d8'), { name: '活化红黄玩具车' });
    expect(toyCarCharge?.onHitKnockbackGrids).toBe(1);
    expect(toyCarCharge?.isChargeAttack).toBe(true);
    expect(toyCarCharge?.shortBadge).toBe('冲锋·击退');
    const toyCarRam = inferMonsterAbilitySpec(mkW('车头猛顶', '1d6+1'), { name: '活化红黄玩具车' });
    expect(toyCarRam?.isChargeAttack).toBeFalsy();

    // 不能冲锋的活化物品/无物理近战怪物自动禁用并隐藏冲锋，可冲锋活化物品保留
    const baseStats = makeDummyProfile().stats;
    const mkMelee = (name: string, damage: string): import('../src/types/metadata').WeaponProfile => ({
      id: `w_${name}`,
      name,
      category: 'melee_blunt',
      skill: 'fighting_brawl',
      damage,
      baseRangeGrids: 1,
      impale: false,
    });
    expect(
      canProfileUseCharge({
        kind: 'npc',
        name: '活化花园水管',
        stats: baseStats,
        weapons: [mkMelee('铜嘴鞭抽', '1d6+1')],
      })
    ).toBe(false);
    expect(
      canProfileUseCharge({
        kind: 'npc',
        name: '活化BBQ烧烤架',
        stats: baseStats,
        weapons: [mkMelee('炙热铁盖砸击', '1d6+2')],
      })
    ).toBe(false);
    expect(
      canProfileUseCharge({
        kind: 'npc',
        name: '报幕员',
        stats: baseStats,
        weapons: [mkW('紧急插播', '0'), mkW('覆写', '0'), mkW('虚化', '0')],
      })
    ).toBe(false);
    expect(
      canProfileUseCharge({
        kind: 'npc',
        name: '活化红黄玩具车',
        stats: baseStats,
        weapons: [mkMelee('高速冲锋撞击', '1d8+2')],
      })
    ).toBe(true);
    expect(
      canProfileUseCharge({
        kind: 'npc',
        name: '活化手推割草机',
        stats: baseStats,
        weapons: [mkMelee('高速旋刃', '1d10')],
      })
    ).toBe(true);
    expect(
      canProfileUseCharge({
        kind: 'npc',
        name: '活化花园水管',
        stats: baseStats,
        weapons: [mkMelee('铜嘴鞭抽', '1d6+1')],
        disableCharge: false,
      })
    ).toBe(true);
    const hoseProfile = makeDummyProfile({
      kind: 'npc',
      name: '活化花园水管',
      weapons: [mkMelee('铜嘴鞭抽', '1d6+1')],
    });
    const hoseActions = computeActionsMeta({
      token: makeDummyToken({ faction: 'enemy' }),
      profile: hoseProfile,
    });
    expect(hoseActions.actions.find((a) => a.id === 'charge')?.enabled).toBe(false);
    expect(inferMonsterAbilitySpec(mkW('高速旋刃', '1d10'), { name: '活化手推割草机' })?.onHitExtremeStatus).toBe('bleeding');
    expect(inferMonsterAbilitySpec(mkW('蛇缠鞭抽', '1d6'), { name: '活化花园水管' })?.onHitStatus).toBe('entangled');

    const capped = computeCappedStressDelta({ stress: 20, stressMax: 55 }, 15, true);
    expect(capped.appliedDelta).toBe(7);
    expect(capped.wasCapped).toBe(true);
    const uncapped = computeCappedStressDelta({ stress: 20, stressMax: 55 }, 15, false);
    expect(uncapped.appliedDelta).toBe(15);
    expect(uncapped.wasCapped).toBe(false);

    const buffed = applyNextAttackBuffToToken(makeDummyToken({ faction: 'enemy' }), {
      bonusDice: 1,
      extraDamage: 2,
      label: '功率过载',
    });
    expect(buffed.nextAttackBuff).toEqual({ bonusDice: 1, extraDamage: 2, label: '功率过载' });

    // 5. 虚化/隐形 50% 失手率：常规生效；一旦目标陷入无助或措手不及自动破除 50% 失手
    const invBoss = makeDummyToken({ faction: 'enemy', statuses: [{ id: 'invisible' }] });
    expect(getEffectiveTargetConcealment('none', invBoss).concealment).toBe('total_50');
    expect(getEffectiveTargetConcealment('none', invBoss).invisibleActive).toBe(true);

    const helplessInvBoss = makeDummyToken({
      faction: 'enemy',
      statuses: [{ id: 'invisible' }, { id: 'helpless' }],
    });
    expect(isInvisibleBypassedByCondition(helplessInvBoss).bypassed).toBe(true);
    expect(getEffectiveTargetConcealment('none', helplessInvBoss).concealment).toBe('none');
    expect(getEffectiveTargetConcealment('normal_20', helplessInvBoss).concealment).toBe('normal_20');

    const ffInvBoss = makeDummyToken({
      faction: 'enemy',
      statuses: [{ id: 'invisible' }],
      turn: {
        ...invBoss.turn,
        flatFooted: { ...invBoss.turn.flatFooted, reactionExhausted: true },
      },
    });
    expect(isInvisibleBypassedByCondition(ffInvBoss).bypassed).toBe(true);
    expect(getEffectiveTargetConcealment('none', ffInvBoss).concealment).toBe('none');

    // 6. 可夺械活化武器识别
    expect(isSeizableLivingWeapon({ name: '活化木工锯锤' })).toBe(true);
    expect(isSeizableLivingWeapon({ name: '活化锯斧' })).toBe(true);
    expect(isSeizableLivingWeapon({ name: '报幕员' })).toBe(false);
    expect(isSeizableLivingWeapon({ name: '活化烧烤架' })).toBe(false);
  });

  it('动物指令契约：动物之友半速留余与驯兽奖励骰、超自然识别、重伤动摇及目标倒下自动待命', () => {
    const ownerProf = makeDummyProfile({
      id: 'pc_bill',
      name: '比尔',
      feats: ['animal_friend'],
      skills: { animal_handling: 60 },
    });
    const movedOwner = makeDummyToken({
      charId: 'pc_bill',
      turn: {
        ...makeDummyToken().turn,
        moveUsed: true,
        distanceMoved: 2,
      },
    });
    const ownerMeta = computeActionsMeta({
      token: movedOwner,
      profile: ownerProf,
    });
    const basicCmd = ownerMeta.actions.find((a) => a.id === 'animal_basic_cmd');
    expect(basicCmd?.enabled).toBe(true);
    expect(basicCmd?.canUseHalfMoveBonus).toBe(true);

    const mods = computeSpecialAnimalOrderDiceModifiers({
      ownerProfile: ownerProf,
      ownerState: movedOwner,
      useWhistle: false,
    });
    expect(mods.skillTarget).toBe(60);
    expect(mods.bonusDice).toBe(1);
    expect(isSupernaturalEntity(makeDummyProfile({ kind: 'npc', name: '报幕员', scFormula: '1/1d8' }))).toBe(true);

    const petProf = makeDummyProfile({ id: 'pet_dog', name: '克里斯汀', kind: 'animal' });
    const petTok = makeDummyToken({
      charId: 'pet_dog',
      hp: 10,
      maxHp: 10,
      animalOrder: {
        active: true,
        kind: 'attack',
        label: '追击扑咬 → 劫匪',
        ownerCharId: 'pc_bill',
        assignedRound: 1,
        targetTokenId: 'tok_e1',
        targetName: '劫匪',
      },
    });
    const expired = evaluateSustainedAnimalOrderOnOwnerTurnStart({
      petState: petTok,
      petName: '克里斯汀',
      tokensById: { tok_e1: { state: makeDummyToken({ hp: 0, faction: 'enemy' }), visible: true } },
    });
    expect(expired.shouldContinue).toBe(false);

    const majorPet = applyDamageToToken(petTok, petProf, 6, { fromEnemyAttack: true });
    expect(majorPet.nextToken.animalOrder).toBeUndefined();
    expect(majorPet.nextToken.animalOrderShaken).toBe(true);
  });

  it('感官限制与潜行对抗破隐契约：耳聋禁聆听、目盲禁侦查、目眩侦查 +1 惩罚骰及察觉成功等级破隐', () => {
    const prof = makeDummyProfile({
      feats: ['battlefield_recon'],
      skills: { spot_hidden: 60, listen: 70, stealth: 50 },
    });

    const deafTok = makeDummyToken({ statuses: [{ id: 'deafened' }] });
    const deafActions = computeActionsMeta({ token: deafTok, profile: prof }).actions;
    expect(deafActions.find((a) => a.id === 'listen_act')?.enabled).toBe(false);
    expect(deafActions.find((a) => a.id === 'spot_hidden_act')?.enabled).toBe(true);
    expect(deafActions.find((a) => a.id === 'battlefield_recon_move')?.enabled).toBe(true);

    const blindTok = makeDummyToken({ statuses: [{ id: 'blinded' }] });
    const blindActions = computeActionsMeta({ token: blindTok, profile: prof }).actions;
    expect(blindActions.find((a) => a.id === 'spot_hidden_act')?.enabled).toBe(false);
    expect(blindActions.find((a) => a.id === 'listen_act')?.enabled).toBe(true);

    const bothBlockedTok = makeDummyToken({
      statuses: [{ id: 'blinded' }, { id: 'deafened' }],
    });
    const bothActions = computeActionsMeta({ token: bothBlockedTok, profile: prof }).actions;
    expect(bothActions.find((a) => a.id === 'battlefield_recon_move')?.enabled).toBe(false);

    const dazzledEval = evaluatePerceptionAbility(
      makeDummyToken({ statuses: [{ id: 'dazzled' }] }),
      'spot_hidden'
    );
    expect(dazzledEval.blocked).toBe(false);
    expect(dazzledEval.penaltyDice).toBe(1);

    // 潜行破隐对抗：困难侦查破常规潜行；同为常规时按技能值高低比较；失败绝不破隐
    expect(
      doesPerceptionBreakStealth({
        observerLevel: 'hard',
        observerSkill: 40,
        stealtherMeta: { level: 'regular', rollTotal: 45, skillTarget: 80 },
      })
    ).toBe(true);
    expect(
      doesPerceptionBreakStealth({
        observerLevel: 'regular',
        observerSkill: 60,
        stealtherMeta: { level: 'regular', rollTotal: 40, skillTarget: 55 },
      })
    ).toBe(true);
    expect(
      doesPerceptionBreakStealth({
        observerLevel: 'regular',
        observerSkill: 45,
        stealtherMeta: { level: 'regular', rollTotal: 40, skillTarget: 80 },
      })
    ).toBe(false);
    expect(
      doesPerceptionBreakStealth({
        observerLevel: 'fail',
        observerSkill: 90,
        stealtherMeta: { level: 'regular', rollTotal: 40, skillTarget: 30 },
      })
    ).toBe(false);
  });
});
