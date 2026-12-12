import { describe, expect, it } from 'vitest';
import {
  computeSpecialAnimalOrderDiceModifiers,
  evaluateAnimalCommandReach,
  evaluateSustainedAnimalOrderOnOwnerTurnStart,
  formatAnimalOrderSummary,
  hasDogWhistleItem,
  isSupernaturalEntity,
  requiresSpecialRegroupForBasicCommand,
  resolveAnimalHandlingSkill,
} from './animalCommandRules';
import { computeActionsMeta } from './actionStateMachine';
import { classifyActionLogToAggro } from './aggroRules';
import { createInitialTokenCombat, createSampleInvestigator } from './constants';
import { applyDamageToToken } from './statusRules';
import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';

function createPetProfile(): CharacterProfile {
  return {
    id: 'pet_christine',
    name: '克里斯汀',
    kind: 'animal',
    ownerCharId: 'pc_bill',
    sizeGrids: 1,
    stats: {
      str: 45,
      con: 75,
      siz: 25,
      dex: 80,
      app: 50,
      int: 30,
      pow: 35,
      edu: 0,
      mov: 12,
      maxHp: 10,
      san: 35,
      luck: 50,
      armor: 0,
      db: '-1',
    },
    vision: 'low_light',
    skills: {
      fighting_brawl: 52,
      dodge: 74,
    },
    weapons: [
      {
        id: 'w_bite',
        name: '撕咬 (48%)',
        category: 'unarmed',
        skill: 'fighting_brawl',
        damage: '1d4',
        baseRangeGrids: 1,
        impale: false,
      },
    ],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
  };
}

describe('动物指令规则引擎 (animalCommandRules)', () => {
  it('正确解析驯兽技能值、狗哨道具与特殊指令奖惩骰（动物之友 +1 奖励骰，狗哨 +1 奖励骰）', () => {
    const owner = createSampleInvestigator();
    expect(resolveAnimalHandlingSkill(owner)).toBe(5);
    expect(hasDogWhistleItem(owner)).toBe(false);

    const trainedOwner: CharacterProfile = {
      ...owner,
      skills: { ...owner.skills, animal_handling: 60 },
      feats: ['animal_friend'],
      inventory: [
        {
          id: 'inv_whistle',
          name: '狗哨',
          qty: 1,
          category: 'tactical',
          location: 'carried',
        },
      ],
    };
    const ownerState = createInitialTokenCombat(trainedOwner);
    expect(resolveAnimalHandlingSkill(trainedOwner)).toBe(60);
    expect(hasDogWhistleItem(trainedOwner)).toBe(true);

    const noWhistleMods = computeSpecialAnimalOrderDiceModifiers({
      ownerProfile: trainedOwner,
      ownerState,
      useWhistle: false,
    });
    expect(noWhistleMods.skillTarget).toBe(60);
    expect(noWhistleMods.bonusDice).toBe(1);
    expect(noWhistleMods.penaltyDice).toBe(0);

    const whistleMods = computeSpecialAnimalOrderDiceModifiers({
      ownerProfile: trainedOwner,
      ownerState,
      useWhistle: true,
    });
    expect(whistleMods.bonusDice).toBe(2);
    expect(whistleMods.modifierTags).toContain('【动物之友】+1 奖励骰');
    expect(whistleMods.modifierTags).toContain('【狗哨】+1 奖励骰');

    // 主人处于惊惧时增加 +1 惩罚骰
    const frightenedState: TokenCombatMetadata = {
      ...ownerState,
      statuses: [{ id: 'frightened' }],
    };
    const frightenedMods = computeSpecialAnimalOrderDiceModifiers({
      ownerProfile: trainedOwner,
      ownerState: frightenedState,
      useWhistle: true,
    });
    expect(frightenedMods.bonusDice).toBe(2);
    expect(frightenedMods.penaltyDice).toBe(1);
  });

  it('精准区分超自然怪谈实体与常规敌人', () => {
    const owner = createSampleInvestigator();
    const bandit: CharacterProfile = {
      ...owner,
      id: 'npc_bandit',
      name: '武装劫匪',
      kind: 'npc',
      scFormula: '',
      hasRedCircle: false,
      intel: { domains: ['psychology'] },
    };
    const livingMower: CharacterProfile = {
      ...bandit,
      id: 'npc_mower',
      name: '活化手推割草机',
      intel: { domains: ['mechanical', 'occult'] },
    };
    const boss: CharacterProfile = {
      ...bandit,
      id: 'npc_announcer',
      name: '报幕员',
      scFormula: '1/1d8',
      hasRedCircle: true,
    };

    expect(isSupernaturalEntity(bandit)).toBe(false);
    expect(isSupernaturalEntity(livingMower)).toBe(true);
    expect(isSupernaturalEntity(boss)).toBe(true);
  });

  it('传令可达性：跨层隔墙无视线时常规受阻，吹响狗哨可穿透隔障传令，但宠物耳聋时仅限 2 格视线内手势', () => {
    const petProf = createPetProfile();
    const petState = createInitialTokenCombat(petProf);

    const blockedLos = {
      reachable: false,
      isCrossFloor: true,
      distanceGrids: 9,
      reason: '跨层视线受阻',
      tagText: ' [视线受阻]',
    };
    const rawDist9 = {
      reachable: true,
      isCrossFloor: true,
      distanceGrids: 9,
      tagText: ' (9格)',
    };

    // 未吹哨：视线受阻不可达，并附带可勾选吹哨提示
    const voiceRes = evaluateAnimalCommandReach({
      sightReach: blockedLos,
      noLosReach: rawDist9,
      petState,
      useWhistle: false,
      hasDogWhistleGear: true,
    });
    expect(voiceRes.reachable).toBe(false);
    expect(voiceRes.tagText).toContain('可勾选吹哨传令');

    // 吹响狗哨：9 格跨层隔墙传令可达！
    const whistleRes = evaluateAnimalCommandReach({
      sightReach: blockedLos,
      noLosReach: rawDist9,
      petState,
      useWhistle: true,
      hasDogWhistleGear: true,
    });
    expect(whistleRes.reachable).toBe(true);
    expect(whistleRes.tagText).toContain('哨音隔障传令');

    // 宠物耳聋：即使吹狗哨在 5 格内也听不见，必须 2 格视线内手势
    const deafPet: TokenCombatMetadata = {
      ...petState,
      statuses: [{ id: 'deafened' }],
    };
    const deafFar = evaluateAnimalCommandReach({
      sightReach: { reachable: true, isCrossFloor: false, distanceGrids: 5, tagText: ' (5格)' },
      noLosReach: { reachable: true, isCrossFloor: false, distanceGrids: 5, tagText: ' (5格)' },
      petState: deafPet,
      useWhistle: true,
      hasDogWhistleGear: true,
    });
    expect(deafFar.reachable).toBe(false);
    expect(deafFar.tagText).toContain('耳聋');

    const deafCloseGesture = evaluateAnimalCommandReach({
      sightReach: { reachable: true, isCrossFloor: false, distanceGrids: 2, tagText: ' (2格)' },
      noLosReach: { reachable: true, isCrossFloor: false, distanceGrids: 2, tagText: ' (2格)' },
      petState: deafPet,
      useWhistle: false,
      hasDogWhistleGear: false,
    });
    expect(deafCloseGesture.reachable).toBe(true);
    expect(deafCloseGesture.tagText).toContain('近距手势');
  });

  it('持续指令生命周期：目标倒下、脱离视野、物件摧毁或宠物重伤动摇时在主人回合初自动解除指令', () => {
    const petProf = createPetProfile();
    const basePet = createInitialTokenCombat(petProf);
    const enemyAlive = createInitialTokenCombat(createSampleInvestigator(), 'enemy');

    const attackingPet: TokenCombatMetadata = {
      ...basePet,
      animalOrder: {
        active: true,
        kind: 'attack',
        label: '追击扑咬 → 劫匪',
        ownerCharId: 'pc_bill',
        assignedRound: 1,
        targetTokenId: 'tok_enemy',
        targetName: '劫匪',
      },
    };

    // 目标存活可见：继续自动维持
    expect(
      evaluateSustainedAnimalOrderOnOwnerTurnStart({
        petState: attackingPet,
        petName: '克里斯汀',
        tokensById: { tok_enemy: { state: enemyAlive, visible: true } },
      }).shouldContinue
    ).toBe(true);

    // 目标 HP 归零：自动转入待命
    const deadEnemy = { ...enemyAlive, hp: 0 };
    const deadCheck = evaluateSustainedAnimalOrderOnOwnerTurnStart({
      petState: attackingPet,
      petName: '克里斯汀',
      tokensById: { tok_enemy: { state: deadEnemy, visible: true } },
    });
    expect(deadCheck.shouldContinue).toBe(false);
    expect(deadCheck.expireReason).toContain('已倒下');

    // 目标隐形脱离视野：自动转入待命
    const invEnemy: TokenCombatMetadata = {
      ...enemyAlive,
      statuses: [{ id: 'invisible' }],
    };
    const invCheck = evaluateSustainedAnimalOrderOnOwnerTurnStart({
      petState: attackingPet,
      petName: '克里斯汀',
      tokensById: { tok_enemy: { state: invEnemy, visible: true } },
    });
    expect(invCheck.shouldContinue).toBe(false);
    expect(invCheck.expireReason).toContain('脱离视野');

    // 警戒护卫：主人 0 HP 濒死未阵亡时，忠犬依然维持护主不解除
    const ownerDying: TokenCombatMetadata = {
      ...createInitialTokenCombat(createSampleInvestigator()),
      hp: 0,
      statuses: [{ id: 'dying' }],
    };
    const guardingPet: TokenCombatMetadata = {
      ...basePet,
      animalOrder: {
        active: true,
        kind: 'guard',
        label: '警戒护卫 → 比尔',
        ownerCharId: 'pc_bill',
        assignedRound: 1,
        targetTokenId: 'tok_bill',
        targetName: '比尔',
      },
    };
    expect(
      evaluateSustainedAnimalOrderOnOwnerTurnStart({
        petState: guardingPet,
        petName: '克里斯汀',
        tokensById: { tok_bill: { state: ownerDying, visible: true } },
      }).shouldContinue
    ).toBe(true);

    // 自由追击（不绑定单怪 targetTokenId）：单怪死亡不断持续指令
    const freeAttackPet: TokenCombatMetadata = {
      ...basePet,
      animalOrder: {
        active: true,
        kind: 'attack',
        label: '自由追击',
        ownerCharId: 'pc_bill',
        assignedRound: 1,
      },
    };
    expect(
      evaluateSustainedAnimalOrderOnOwnerTurnStart({
        petState: freeAttackPet,
        petName: '克里斯汀',
        tokensById: { tok_enemy: { state: deadEnemy, visible: true } },
      }).shouldContinue
    ).toBe(true);
    expect(formatAnimalOrderSummary(freeAttackPet.animalOrder)).toBe('自由追击');
  });

  it('重伤动摇与临界/过载收束门槛 + 叼取掉落物/撤退召回动作状态机联动', () => {
    const ownerProf = createSampleInvestigator();
    const ownerState = createInitialTokenCombat(ownerProf);
    const petProf = createPetProfile();
    const petWithOrder: TokenCombatMetadata = {
      ...createInitialTokenCombat(petProf),
      animalOrder: {
        active: true,
        kind: 'attack',
        label: '追击扑咬',
        ownerCharId: ownerProf.id,
        assignedRound: 1,
      },
    };

    // 动物伙伴单次掉血 >= 5 (maxHp 10 的一半) 触发重伤：自动中断原指令并标记 animalOrderShaken
    const dmgRes = applyDamageToToken(petWithOrder, petProf, 6, {
      fromEnemyAttack: true,
    });
    expect(dmgRes.triggeredMajorWound).toBe(true);
    expect(dmgRes.nextToken.animalOrder).toBeUndefined();
    expect(dmgRes.nextToken.animalOrderShaken).toBe(true);
    expect(
      requiresSpecialRegroupForBasicCommand({
        ownerState,
        petState: dmgRes.nextToken,
      }).blocked
    ).toBe(true);

    // 撤退召回指令下：禁用主动格斗撕咬
    const recallPet: TokenCombatMetadata = {
      ...createInitialTokenCombat(petProf),
      animalOrder: {
        active: true,
        kind: 'recall',
        label: '撤退召回',
        ownerCharId: ownerProf.id,
        assignedRound: 1,
      },
    };
    const recallMeta = computeActionsMeta({
      token: recallPet,
      profile: petProf,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    expect(recallMeta.actions.find((a) => a.id === 'melee_attack')?.enabled).toBe(false);

    // 叼取掉落物特殊指令：解锁 pickup_item；口中叼起物品后显示 animal_drop_item 且暂停撕咬
    const fetchPet: TokenCombatMetadata = {
      ...createInitialTokenCombat(petProf),
      animalOrder: {
        active: true,
        kind: 'special_fetch',
        label: '叼取寻回 → 手斧',
        ownerCharId: ownerProf.id,
        assignedRound: 1,
        targetName: '手斧',
      },
    };
    const fetchMeta = computeActionsMeta({
      token: fetchPet,
      profile: petProf,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    expect(fetchMeta.actions.some((a) => a.id === 'pickup_item')).toBe(true);
    expect(fetchMeta.actions.some((a) => a.id === 'animal_drop_item')).toBe(false);

    const carryingDropPet: TokenCombatMetadata = {
      ...fetchPet,
      animalCarriedDrop: {
        label: '手斧',
        dropMeta: { version: 1, kind: 'regular' },
      },
    };
    const carriedMeta = computeActionsMeta({
      token: carryingDropPet,
      profile: petProf,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    expect(carriedMeta.actions.find((a) => a.id === 'animal_drop_item')?.enabled).toBe(true);
    expect(carriedMeta.actions.find((a) => a.id === 'melee_attack')?.enabled).toBe(false);
    expect(
      formatAnimalOrderSummary(
        carryingDropPet.animalOrder,
        carryingDropPet.animalCarriedDrop?.label
      )
    ).toContain('已叼起：手斧');

    // 狗哨与高声呼哨写入显著声源仇恨
    const whistleAggro = classifyActionLogToAggro(
      '[第1轮] 比尔 对【克里斯汀】下达特殊指令：无畏扑咬 → 报幕员（吹响狗哨）',
      '吹响狗哨（远距隔障传令，制造高频声源仇恨）'
    );
    expect(whistleAggro.some((e) => e.kind === 'sound_light' && e.amount === 2)).toBe(true);
  });
});
