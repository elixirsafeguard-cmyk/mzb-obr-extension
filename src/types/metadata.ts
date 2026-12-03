import type {
  AnomalyId,
  CombatTier,
  CoverLevel,
  EntityKind,
  FeatId,
  LightTier,
  PhysiologicalTraumaId,
  SkillKey,
  StatusId,
  TeamFeatId,
  WeaponCategory,
} from './rules';
import type { TurnActionState } from './actionStateMachine';

export const META_KEYS = {
  ROOM_ROSTER: 'mzb/roster',
  SCENE_COMBAT: 'mzb/combat',
  TOKEN_STATE: 'mzb/token',
  HUD_PART: 'mzb/hud',
  ENV_TAG: 'mzb/env',
  DROPPED_WEAPON: 'mzb/dropped',
  ROOM_SFX: 'mzb/sfx',
} as const;

export const POPOVER_IDS = {
  BOTTOM_HUD: 'mzb/bottom-hud',
  MODAL_ROUTER: 'mzb/modal-router',
  CLIPPY_ASSISTANT: 'mzb/clippy-assistant',
} as const;

export interface WeaponProfile {
  id: string;
  name: string;
  category: WeaponCategory;
  skill: SkillKey;
  damage: string;
  baseRangeGrids: number;
  maxAmmo?: number;
  impale: boolean;
  isBraceWeapon?: boolean;
  isImprovised?: boolean;
  durabilityMax?: number;
  maxRangeGrids?: number;
  shotgunMidDamage?: string;
  shotgunFarDamage?: string;
  malfunction?: number;
  notes?: string;
}

export interface BondLink {
  partnerCharId: string;
  tier: 1 | 2 | 3;
}

export type DamoclesState = 'inactive' | 'armed' | 'activated' | 'fallen';

export interface CharacterProfile {
  id: string;
  name: string;
  kind: EntityKind;
  ownerCharId?: string;
  sizeGrids: 0.5 | 1 | 2 | 3;
  stats: {
    str: number;
    con: number;
    siz: number;
    dex: number;
    app: number;
    int: number;
    pow: number;
    edu: number;
    mov: number;
    maxHp: number;
    san: number;
    luck: number;
    armor: number;
    db: string;
  };
  vision: 'normal' | 'low_light' | 'darkvision';
  skills: Partial<Record<SkillKey, number>>;
  weapons: WeaponProfile[];
  feats: FeatId[];
  bonds: BondLink[];
  featPoints: number;
  damocles: DamoclesState;
  solidifiedAnomaly?: AnomalyId;
  skinKey?: string;
  quickReloadWeaponId?: string;
  expertSkill?: SkillKey;
  /** 敌方免疫全部 HP 伤害开关 */
  immuneToDamage?: boolean;
  /** 每轮先攻行动次数（默认 1；首领可设为 2 或 3 生成多顺位） */
  turnsPerRound?: 1 | 2 | 3;
  /** 受击声线（男/女/自定义槽位/无） */
  voiceType?: 'male' | 'female' | 'custom' | 'none';
  /** 当 voiceType === 'custom' 时绑定的自定义受击音效槽位 ID（如 custom_33 食尸鬼 / custom_56 吼叫） */
  customHurtSfxSlot?: string;
}

export interface RoomRosterMetadata {
  version: 1;
  characters: Record<string, CharacterProfile>;
}

export interface InitiativeEntry {
  tokenId: string;
  charId: string;
  dex: number;
  tieBreaker: number;
  faction: 'pc' | 'enemy' | 'neutral';
  isDelayed: boolean;
  readyTrigger?: string;
  actedInSurprise: boolean;
  /** 多动单位的顺位序号（从 1 开始） */
  turnSlot?: number;
  /** 多动单位每轮总顺位数 */
  turnTotal?: number;
}

export interface SceneCombatMetadata {
  version: 1;
  active: boolean;
  tier: CombatTier;
  round: number;
  activeIndex: number;
  entries: InitiativeEntry[];
  sharedTeamFeat?: {
    sourceTokenId: string;
    featId: Exclude<TeamFeatId, 'team_share_ability'>;
    expiresBeforeTokenId: string;
  };
  exposedWeaknessCharIds: string[];
  ambientLight: LightTier;
}

export interface StatusInstance {
  id: StatusId;
  remainingRounds?: number;
  sourceTokenId?: string;
  fromThreshold?: boolean;
}

export interface RedCircleState {
  active: boolean;
  lockerTokenId?: string;
  realityCheckPassed?: boolean;
  penaltyOnLockerAttack: boolean;
}

export type TempWeaponCategory =
  | 'heavy_blunt'
  | 'light_blade'
  | 'long_reach'
  | 'spray'
  | 'binding'
  | 'fragile';

export interface TempWeaponInstance {
  id: string;
  name: string;
  category: TempWeaponCategory;
  damage: string;
  durability: number;
  maxDurability: number;
  broken: boolean;
}

export interface EquippedHandsState {
  left: string | null;
  right: string | null;
  initialized?: boolean;
}

export type ReadyTriggerKind =
  | 'brace_charge'
  | 'door_peek'
  | 'interrupt_action'
  | 'block_move'
  | 'custom';

export interface ReadyActionState {
  active: boolean;
  triggerKind: ReadyTriggerKind;
  triggerText: string;
  preparedAction: string;
  weaponId?: string;
  weaponName?: string;
  damageExpr?: string;
  createdRound: number;
}

export type AnimalOrderKind = 'attack' | 'guard' | 'move_heel' | 'watch' | 'special';

export interface AnimalOrderState {
  active: boolean;
  kind: AnimalOrderKind;
  label: string;
  ownerCharId: string;
  assignedRound: number;
}

export interface DroppedWeaponMetadata {
  version: 1;
  kind: 'regular' | 'temp';
  weapon?: WeaponProfile;
  tempWeapon?: TempWeaponInstance;
  ammo?: number;
  jammed?: boolean;
  originTokenId?: string;
  originCharId?: string;
  originWeaponId?: string;
  droppedByName?: string;
}

export interface TokenCombatMetadata {
  /** 同模杂兵自动编号或实例专属显示名 */
  customName?: string;
  tempWeapons?: TempWeaponInstance[];
  pickedWeapons?: WeaponProfile[];
  usedLuckyFind?: boolean;
  aidedAttackBonus?: boolean;
  aidedDefenseBonus?: boolean;
  equippedHands?: EquippedHandsState;
  readyAction?: ReadyActionState;
  animalOrder?: AnimalOrderState;
  version: 1;
  charId: string;
  faction: 'pc' | 'enemy' | 'neutral';
  hp: number;
  maxHp: number;
  armor: number;
  stress: number;
  stressMax: number;
  stressPeak: number;
  thresholdTriggered: boolean;
  thresholdTrauma?: PhysiologicalTraumaId;
  overloadTriggered: boolean;
  anomalyId?: AnomalyId;
  anomalySuppressedUntilRound?: number;
  anomalyRoundsElapsed?: number;
  madnessCalmed?: boolean;
  dyingCheckCount: number;
  firstAidReviveCount: number;
  receivedStressRelief: boolean;
  usedSelfBreathe: boolean;
  usedLuckImprovisedCount: number;
  usedGigaChad: boolean;
  usedSixthSense: boolean;
  usedComicRelief: boolean;
  usedDesperateGamble: boolean;
  usedGoToParis: boolean;
  usedSelfHarm: boolean;
  redBladeStacks: number;
  tookRealHpDamageThisCombat: boolean;
  onHighGround: boolean;
  inDifficultTerrain: boolean;
  barPos?: 'tight' | 'under_name';
  badgeLayout?: 'rim' | 'bottom';
  extraBadges?: string[];
  skinOverride?: 'auto' | 'normal' | 'normal_locked' | 'dying' | 'madness' | 'madness_locked';
  weaponStates: Record<
    string,
    { ammo?: number; durability?: number; broken?: boolean; jammed?: boolean; thrown?: boolean; dropped?: boolean; droppedItemId?: string }
  >;
  statuses: StatusInstance[];
  redCircle: RedCircleState;
  turn: TurnActionState;
}

export interface HudAttachmentMetadata {
  ownerId: string;
  part: string;
}

export interface EnvTagMetadata {
  difficultTerrain?: boolean;
  terrainLabel?: string;
  wallKind?: 'solid' | 'low_wall' | 'door_open' | 'door_closed';
  coverOverride?: CoverLevel;
  lightOverride?: {
    tier: 'dim_only' | 'normal' | 'bright';
    radiusGrids: number;
    extendGrids: number;
    shape: 'circle' | 'cone';
    coneAngleDeg?: number;
  };
  terrainKind?: 'difficult' | 'high_ground' | 'flammable' | 'water' | 'gas';
  prop?: {
    color: 'orange_red' | 'yellow_white' | 'cyan_purple';
    reinforced: boolean;
    hitsTaken: number;
    destroyed: boolean;
    label: string;
  };
  destructible?: DestructibleEnvState;
}

export type DestructibleKind = 'door' | 'cover' | 'obstacle';
export type BreakDifficulty = 'regular' | 'hard' | 'extreme' | 'impossible';

export interface DestructibleEnvState {
  enabled: boolean;
  label: string;
  kind: DestructibleKind;
  hp: number;
  maxHp: number;
  hardness: number;
  breakDiff: BreakDifficulty;
  onDestroy: 'delete' | 'rubble';
  originalWallKind?: 'solid' | 'low_wall' | 'door_closed';
  originalCover?: CoverLevel;
  brokenNotified?: boolean;
  destroyed?: boolean;
}