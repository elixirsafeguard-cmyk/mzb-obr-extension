import type { TurnActionSnapshot, TurnActionState } from '../types/actionStateMachine';
import type {
  CharacterProfile,
  RoomRosterMetadata,
  SceneCombatMetadata,
  TokenCombatMetadata,
} from '../types/metadata';
import type { SkillKey } from '../types/rules';

export const SKILL_LABELS: Record<SkillKey, string> = {
  fighting_brawl: '格斗(斗殴)',
  firearms_handgun: '射击(手枪)',
  firearms_rifle: '射击(步枪)',
  firearms_shotgun: '射击(霰弹枪)',
  throw: '投掷',
  dodge: '闪避',
  first_aid: '急救',
  medicine: '医学',
  psychoanalysis: '精神分析',
  spot_hidden: '侦查',
  listen: '聆听',
  stealth: '潜行',
  jump: '跳跃',
  climb: '攀爬',
  intimidate: '恐吓',
  fast_talk: '话术',
  charm: '取悦',
  psychology: '心理学',
  sleight_of_hand: '妙手',
  art_acting: '表演/歌唱',
  disguise: '乔装',
  animal_handling: '驯兽',
  mech_repair: '机械维修',
  elec_repair: '电气维修',
  electronics: '电子学',
  computer_use: '计算机使用',
  natural_world: '博物学',
  survival: '生存',
  occult: '神秘学',
  history: '历史',
  anthropology: '人类学',
  library_use: '图书馆使用',
  science: '科学',
  cthulhu_mythos: '克苏鲁神话',
};

export function getMovRuler(mov: number): { full: number; half: number } {
  const safeMov = Math.max(1, Math.floor(mov));
  return {
    full: safeMov,
    half: Math.max(1, Math.floor(safeMov / 2)),
  };
}

export function createEmptyRoster(): RoomRosterMetadata {
  return {
    version: 1,
    characters: {},
  };
}

export function createEmptySceneCombat(): SceneCombatMetadata {
  return {
    version: 1,
    active: false,
    tier: 'elite',
    round: 1,
    activeIndex: 0,
    entries: [],
    exposedWeaknessCharIds: [],
    ambientLight: 'normal',
  };
}

export function createFreshTurnSnapshot(keepRedCircleLock = false): TurnActionSnapshot {
  return {
    standardUsed: false,
    moveUsed: false,
    fullRoundUsed: false,
    usedStandardAsMove: false,
    stoodUpThisTurn: false,
    distanceMoved: 0,
    fiveFootStepUsed: false,
    halfMoveBonusUsed: false,
    baseReactionUsed: false,
    extraReactionsUsed: 0,
    quickReloadUsedThisTurn: false,
    parisExtraSlotAvailable: 'none',
    parisPenaltyThisTurn: false,
    flatFooted: {
      surprise: false,
      reactionExhausted: false,
      redCircleLocked: keepRedCircleLock,
      feint: false,
      statusLock: false,
    },
  };
}

export function createFreshTurnState(keepRedCircleLock = false): TurnActionState {
  return {
    ...createFreshTurnSnapshot(keepRedCircleLock),
    undoStack: [],
  };
}

export function createInitialTokenCombat(
  profile: CharacterProfile,
  faction: 'pc' | 'enemy' | 'neutral' = profile.kind === 'npc' ? 'enemy' : 'pc',
  initialStress = 0,
  stressMaxOverride?: number
): TokenCombatMetadata {
  const stressMax = Math.max(1, stressMaxOverride ?? profile.stats.san);
  const weaponStates: TokenCombatMetadata['weaponStates'] = {};
  for (const w of profile.weapons) {
    weaponStates[w.id] = {
      ammo: w.maxAmmo,
      durability: w.durabilityMax,
      broken: false,
      jammed: false,
    };
  }
  return {
    version: 1,
    charId: profile.id,
    faction,
    hp: profile.stats.maxHp,
    maxHp: profile.stats.maxHp,
    armor: profile.stats.armor,
    stress: initialStress,
    stressMax,
    stressPeak: initialStress,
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
    weaponStates,
    statuses: [],
    redCircle: {
      active: false,
      penaltyOnLockerAttack: false,
    },
    turn: createFreshTurnState(false),
  };
}

export function createSampleInvestigator(): CharacterProfile {
  return {
    id: 'pc_bill_sample',
    name: '比尔',
    kind: 'pc',
    sizeGrids: 1,
    stats: {
      str: 70,
      con: 65,
      siz: 75,
      dex: 85,
      app: 55,
      int: 60,
      pow: 65,
      edu: 70,
      mov: 7,
      maxHp: 14,
      san: 65,
      luck: 55,
      armor: 1,
      db: '+1d4',
    },
    vision: 'normal',
    skills: {
      fighting_brawl: 65,
      firearms_handgun: 60,
      firearms_shotgun: 70,
      dodge: 50,
      first_aid: 50,
      spot_hidden: 65,
      listen: 55,
      psychoanalysis: 30,
    },
    weapons: [
      {
        id: 'w_shotgun_12g',
        name: '12号泵动霰弹枪',
        category: 'shotgun',
        skill: 'firearms_shotgun',
        damage: '4d6',
        baseRangeGrids: 3,
        maxAmmo: 5,
        impale: true,
        isBraceWeapon: true,
      },
      {
        id: 'w_crowbar',
        name: '撬棍',
        category: 'melee_blunt',
        skill: 'fighting_brawl',
        damage: '1d6+db',
        baseRangeGrids: 1,
        impale: false,
        isImprovised: true,
        durabilityMax: 2,
      },
    ],
    feats: ['team_hold_the_line', 'quick_reload', 'enhanced_first_aid'],
    bonds: [],
    featPoints: 1,
    damocles: 'inactive',
    quickReloadWeaponId: 'w_shotgun_12g',
  };
}