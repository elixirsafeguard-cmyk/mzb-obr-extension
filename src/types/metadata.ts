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
  SuccessLevel,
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
  ROOM_BESTIARY: 'mzb/bestiary',
  LIGHT_AURA: 'mzb/light-aura',
  ROOM_GUARD: 'mzb/guard',
  CROSS_FLOOR_VISION: 'mzb/cross-floor-vision',
} as const;

export const POPOVER_IDS = {
  BOTTOM_HUD: 'mzb/bottom-hud',
  MODAL_ROUTER: 'mzb/modal-router',
  UTILITY_MODAL: 'mzb/utility-modal',
  CLIPPY_ASSISTANT: 'mzb/clippy-assistant',
  SOULS_BANNER: 'mzb/souls-banner',
} as const;

export interface RoomGuardMetadata {
  version: 1;
  /** 全员棋子移动总锁（过场/讲剧情一键禁动，仅限 PL） */
  lockAllMove: boolean;
  /** 禁止 PL 删除已绑定角色棋子 */
  blockDelete: boolean;
  /** 禁止 PL 放大/缩小已绑定角色棋子 */
  blockScale: boolean;
  /** 禁止 PL 复制已绑定角色棋子 */
  blockDuplicate: boolean;
  /** 防 PL 短时间高频乱拖棋子 */
  antiSpamDrag: boolean;
  /** 高频判定时间窗（秒，默认 6） */
  spamWindowSec: number;
  /** 时间窗内允许的最大手动拖动次数（默认 2） */
  spamMaxMoves: number;
  /** 触发超频后的回弹冷却时长（秒，默认 5） */
  spamCooldownSec: number;
}

export type MonsterAbilityKind =
  | 'pow_stress_wave'
  | 'awaken_props'
  | 'overload_buff'
  | 'self_status'
  | 'attack_with_effect';

export interface MonsterAbilitySpec {
  kind: MonsterAbilityKind;
  /** 招式中文短标（用于底栏角标与弹窗标题） */
  shortBadge?: string;
  /** 详细效果说明（展示在结算弹窗中） */
  summary?: string;
  /** 触发时广播的音效槽位 */
  sfxSlot?: string;
  /** pow_stress_wave：全场 PC 或单体 */
  scope?: 'all_pcs' | 'single';
  failStressFormula?: string;
  passStressFormula?: string;
  /** 是否限制单次加压不超过 50% 崩压阈值（如首轮紧急插播不过半） */
  capBelowHalf?: boolean;
  /** awaken_props：每次最多唤醒几件 & 场上最多同时存活几件 */
  maxAwakenPerCast?: number;
  maxActiveOnField?: number;
  /** overload_buff：全体友方道具下次攻击增益与红圈目标压力 */
  buffBonusDice?: number;
  buffExtraDamage?: number;
  redCircleStressFormula?: string;
  /** self_status：给自己挂载的状态（如 invisible） */
  selfStatusId?: StatusId;
  /** attack_with_effect：活化物品攻击特效 */
  preferAoe?: boolean;
  onHitStatus?: StatusId;
  /** 命中附加状态的持续轮数公式（如 '1d3'；未设则持续至手动/挣脱解除） */
  onHitStatusRoundsFormula?: string;
  /** 命中同时附加多个状态（如拉链书包套头同时附加 grappled + blinded） */
  onHitStatuses?: StatusId[];
  /** 命中套头擒抱（记录套头来源棋子，目标挣脱擒抱时同步解除目盲） */
  onHitHoodTarget?: boolean;
  /** 命中在目标脚下撒出 1x1 困难地形（如书包喷吐弹珠粉笔灰） */
  onHitSpawnDifficultLabel?: string;
  onHitExtremeStatus?: StatusId;
  /** 极难附加状态的持续轮数公式（如 '1d2'；流血/着火等持续至止血/灭火的保持未设） */
  onHitExtremeStatusRoundsFormula?: string;
  onHitKnockbackGrids?: number;
  /** 该招式本身即一次整轮直线冲锋（自动走 2x 全速直线位移、困难地形拦截、迎击刹车检测、冲锋 +1 奖励骰并消耗整轮动作） */
  isChargeAttack?: boolean;
  onResolveSpawnFire?: boolean;
}

export interface WeaponProfile {
  id: string;
  name: string;
  category: WeaponCategory;
  skill: SkillKey;
  damage: string;
  baseRangeGrids: number;
  maxAmmo?: number;
  /** 备用弹药总数（留空表示不追踪备弹） */
  reserveAmmo?: number;
  impale: boolean;
  isBraceWeapon?: boolean;
  isImprovised?: boolean;
  durabilityMax?: number;
  maxRangeGrids?: number;
  shotgunMidDamage?: string;
  shotgunFarDamage?: string;
  malfunction?: number;
  /** 怪物特殊招式自动化配置（留空也可由名称自动推断第一战全套招式） */
  abilitySpec?: MonsterAbilitySpec;
  notes?: string;
}

export type InventoryCategory = 'light' | 'armor' | 'tactical' | 'key' | 'personal';

export type EquipmentSlotType = 'hand' | 'head' | 'torso';

export interface InventoryNvgSpec {
  active: boolean;
  /** 常规微光常光视距（格，默认 12 格 = 60 尺） */
  visionRangeGrids: number;
  /** 是否开启 IR 红外补光（扩展至 24 格，可能被敌方夜视察觉） */
  irBoost?: boolean;
  irRangeGrids?: number;
}

export interface EquippedGearState {
  head: string | null;
  torso: string | null;
}

export type InventoryLocation = 'carried' | 'backpack';

export interface InventoryLightSpec {
  /** 基础照明半径（格）；火柴/蜡烛/荧光棒为 0（仅延伸昏暗） */
  brightRadiusGrids: number;
  /** 延伸区域半径（格） */
  dimRadiusGrids: number;
  /** 强光光源（照明半径内强光，延伸区常光） */
  isStrongLight?: boolean;
  /** 锥形手电光束（否则为全向圆形） */
  isCone?: boolean;
  /** 锥形光束展开角度（默认普通手电 60° / 强光手电 55°） */
  coneAngleDeg?: number;
  /** 锥形光束朝向角度（0°=东，90°=南，180°=西，-90°=北；留空表示跟随棋子旋转） */
  directionDeg?: number;
  /** 是否当前已开启照明 */
  lit: boolean;
}

export interface InventoryItem {
  id: string;
  name: string;
  qty: number;
  category: InventoryCategory;
  location: InventoryLocation;
  /** 身上携带时是否隐藏（对应卡面 显露/隐藏） */
  concealed?: boolean;
  /** 佩戴或存放部位（如 面部/衣兜/胸前/胯/背包） */
  bodySlot?: string;
  /** 是否在战场快捷视图置顶显示 */
  quickCombat?: boolean;
  /** 装备槽位（手持 / 头部 / 躯干） */
  equipSlot?: EquipmentSlotType;
  /** 物理护甲值（穿戴或持盾生效） */
  armorValue?: number;
  /** 重甲/大型盾牌 MOV 减值（默认 0，防化服/板甲/防暴盾=1，防弹钢盾=2） */
  movPenalty?: number;
  /** 光源参数（预埋供动态光源整合使用） */
  lightSpec?: InventoryLightSpec;
  /** 夜视仪参数（穿戴在头部槽生效） */
  nvgSpec?: InventoryNvgSpec;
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
  /** 随身物品与战术道具栏（跨战斗常驻） */
  inventory?: InventoryItem[];
  /** 头部/躯干穿戴槽位（跨战斗常驻） */
  equippedGear?: EquippedGearState;
  feats: FeatId[];
  bonds: BondLink[];
  featPoints: number;
  /** 累计获得专长点（用于计算千招百式每战次数） */
  totalFeatPointsEarned?: number;
  /** 通过「被掰弯的硬币」获得的专长点（不可再次投入硬币） */
  bentCoinFeatPoints?: number;
  damocles: DamoclesState;
  solidifiedAnomaly?: AnomalyId;
  skinKey?: string;
  quickReloadWeaponId?: string;
  expertSkill?: SkillKey;
  /** 敌方免疫全部 HP 伤害开关 */
  immuneToDamage?: boolean;
  /** 显式开关是否禁止使用冲锋动作（true 强制隐藏并禁用冲锋；false 强制允许；未设则按单位构造与武器自动判定） */
  disableCharge?: boolean;
  /** 每轮先攻行动次数（默认 1；首领可设为 2 或 3 生成多顺位） */
  turnsPerRound?: 1 | 2 | 3;
  /** 每大轮自定义总反应额度（默认按标准规则；首领可设为 2~4 自动追踪与刷新） */
  reactionsPerRound?: number;
  /** 回合初（每大轮第 1 动）自动再生模式：none=无 / fixed=回复固定值 / full=直接倒带回满 */
  regenMode?: 'none' | 'fixed' | 'full';
  /** regenMode === 'fixed' 时每大轮第 1 动回复的 HP 数值 */
  regenAmount?: number;
  /** 回合初再生战报自定义名称（如「VHS帧回滚倒带」） */
  regenLabel?: string;
  /** 偷袭命中附加精准伤害表达式（可选，默认空表示方案 A：偷袭仅锁死守方闪避/反击，不加额外伤害） */
  sneakDamageFormula?: string;
  /** 受击声线（男/女/自定义槽位/无） */
  voiceType?: 'male' | 'female' | 'custom' | 'none';
  /** 当 voiceType === 'custom' 时绑定的自定义受击音效槽位 ID（如 monster_hurt / animal_hurt / 自建槽位） */
  customHurtSfxSlot?: string;
  /** 角色专属精确受击音效文件列表（单条或多条文件名/外链 URL；设置后受击优先从中随机抽取） */
  customHurtFiles?: string[];
  /** 是否拥有红圈锁定与仇恨切换机制（与二遇免 SC 解耦） */
  hasRedCircle?: boolean;
  /** 开局理智检定表达式（如 0/1d6、1/1d10，留空表示无需 SC） */
  scFormula?: string;
  /** 怪物图鉴与弱点看破细分情报档案 */
  intel?: EnemyIntelProfile;
}

export type KnowledgeDomainId =
  | 'mechanical'
  | 'natural'
  | 'psychology'
  | 'occult'
  | 'mythos';

export type EnemyRarity = 'common' | 'standard' | 'rare';

/** 兼容历史怪物卡的旧 4 分类编码（运行期自动无损映射至新 8 分类） */
export type LegacyIntelCategory = 'aggro_senses' | 'defense_hp' | 'special_red';

export type IntelCategory =
  | 'hp'
  | 'attributes'
  | 'base_skills'
  | 'special_abilities'
  | 'special_attacks'
  | 'aggro_mechanism'
  | 'mobility'
  | 'core_weakness';

export interface CustomIntelEntry {
  id: string;
  category: IntelCategory | LegacyIntelCategory;
  /** 做法 A 表象暗语标题（留空则显示默认分类槽位名） */
  hintTitle?: string;
  /** 揭露后展示的详细规则或战术情报 */
  content: string;
}

export interface EnemyIntelProfile {
  /** 适用知识学科领域（支持多选，如 机械 + 神秘） */
  domains?: KnowledgeDomainId[];
  /** 目标稀有度：common(+1奖) / standard(无修) / rare(+1惩) */
  rarity?: EnemyRarity;
  /** 通用研判失败时也会透露的表层仇恨倾向 */
  surfaceAggro?: string;
  /** 详细仇恨优先级 */
  aggroDetail?: string;
  /** 感官特性与盲区补充 */
  sensesDetail?: string;
  /** 红圈锁定、压力与反制机制 */
  redCircleDetail?: string;
  /** 战前调查已获取关键档案（免除稀有目标 +1 惩罚骰） */
  preCombatClue?: boolean;
  /** 按 8 大情报分类自定义覆盖文本（留空则自动根据档案数值生成默认文本；core_weakness 填写即生效全队 +1 奖励骰） */
  categoryTexts?: Partial<Record<IntelCategory, string>>;
  /** KP 自定义细分子条目（特殊能力、特殊攻击、核心弱点等额外拆条） */
  customEntries?: CustomIntelEntry[];
}

export interface BestiaryEntry {
  unlockedIds: string[];
  preCombatClue?: boolean;
  /** CoC 7e 同类生物累计失 SAN 记录：pcCharId -> 已累计扣除点数 */
  scLostByPc?: Record<string, number>;
}

export interface RoomBestiaryMetadata {
  version: 1;
  /** 按 charId 索引，房间级跨战斗永久继承 */
  entries: Record<string, BestiaryEntry>;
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
  /** 隐藏先攻位：对玩家完全不可见，切回合自动静默跳过，由 KP 随时现身或偷袭插队 */
  hiddenFromPlayers?: boolean;
}

export type SurpriseEnvMode = 'open' | 'visual_blocked' | 'audio_blocked';

export type SurpriseBenchmarkMode = 'lowest_stealth' | 'leader_stealth' | 'fixed_difficulty';

export type SurpriseFixedDiff = 'regular' | 'hard' | 'extreme';

export type SurpriseRollLevel =
  | 'critical'
  | 'extreme'
  | 'hard'
  | 'regular'
  | 'fail'
  | 'fumble';

export interface SurpriseAmbushRoll {
  mode: SurpriseBenchmarkMode;
  skillValue?: number;
  leaderName?: string;
  fixedDifficulty?: SurpriseFixedDiff;
  bonusDice: number;
  penaltyDice: number;
  rollTotal?: number;
  level: SurpriseRollLevel;
  summary: string;
  ambushFailedExposed: boolean;
}

export interface SurpriseDefenderRoll {
  tokenId: string;
  charId: string;
  skill: 'spot_hidden' | 'listen';
  skillValue: number;
  bonusDice: number;
  penaltyDice: number;
  rollTotal: number;
  level: SurpriseRollLevel;
  summary: string;
  aware: boolean;
  reason: string;
  manualOverride?: boolean;
}

export interface SurpriseCheckSession {
  active: boolean;
  ambusherTokenIds: string[];
  envMode: SurpriseEnvMode;
  benchmarkMode: SurpriseBenchmarkMode;
  leaderTokenId?: string;
  fixedDifficulty: SurpriseFixedDiff;
  ambushBonusDice: number;
  ambushPenaltyDice: number;
  bothFailCancelsAmbush: boolean;
  ambushRoll?: SurpriseAmbushRoll;
  defenderRolls: Record<string, SurpriseDefenderRoll>;
}

export interface OpeningScPcRoll {
  tokenId: string;
  charId: string;
  currentSanBefore: number;
  rollTotal: number;
  outcome: 'critical' | 'success' | 'fail' | 'fumble' | 'immune';
  rawLoss: number;
  actualSanLoss: number;
  sanAfter: number;
  initialStress: number;
  stressMaxAfter: number;
  cappedBySpeciesMax: boolean;
  priorSpeciesLost: number;
  speciesMaxLoss: number;
  summary: string;
}

export interface OpeningScSession {
  active: boolean;
  nextRound: 0 | 1;
  sourceCharId: string;
  sourceName: string;
  scFormula: string;
  surprisedTokenIds?: string[];
  firstActiveIdx?: number;
  surpriseSummary?: string;
  skippedPcTokenIds: string[];
  pcRolls: Record<string, OpeningScPcRoll>;
}

export type AggroEventKind =
  | 'damage'
  | 'sound_light'
  | 'taunt'
  | 'control_mech'
  | 'support'
  | 'deaggro';

export interface AggroEventRecord {
  id: string;
  ts: number;
  round: number;
  actorTokenId: string;
  actorName: string;
  targetTokenId?: string;
  targetName?: string;
  kind: AggroEventKind;
  /** 数值权重：damage 为实扣 HP 点数；sound_light 为 1(中)/2(高)/3(极高)；其余默认 1 */
  amount: number;
  summary: string;
}

export interface AggroCheckDecision {
  action: 'keep' | 'switch' | 'clear';
  targetTokenId?: string;
  targetName?: string;
  note?: string;
  lockNonce?: string;
  decidedAt: number;
}

export interface AggroCheckSession {
  active: boolean;
  monsterTokenId: string;
  monsterCharId: string;
  monsterName: string;
  round: number;
  sinceTs: number;
  decision?: AggroCheckDecision;
}

export interface CombatUnitStats {
  tokenId: string;
  charId: string;
  name: string;
  damageDealt: number;
  maxSingleHit: number;
  maxSingleHitWeapon?: string;
  attacks: number;
  hits: number;
  kills: number;
  firstBlood: boolean;
  damageTaken: number;
  healingDone: number;
  stressHealed: number;
  debuffsApplied: number;
  teamAssists: number;
  redCirclesTaken: number;
  redCirclePowPassed: number;
  gridsMoved: number;
  ammoSpent: number;
  nodesDestroyed: number;
  knowledgeResults: number;
  crits: number;
  extremes: number;
  fumbles: number;
  dyingSurvived: number;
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
  /** 本场战斗看破冷却：目标 charId -> 已尝试过的角色 charId 列表 */
  weaknessAttempts?: Record<string, string[]>;
  /** 校射点杀 / 弱点洞察同轮标记：目标 charId -> 触发者记录 */
  spotterMarks?: Record<string, { byCharId: string; round: number }>;
  ambientLight: LightTier;
  /** 突袭轮前侦查/聆听 vs 潜行对抗会话（全员实时同步） */
  surpriseSetup?: SurpriseCheckSession;
  /** 开局理智检定（SC）与初始压力换算会话（全员实时同步） */
  openingScSetup?: OpeningScSession;
  /** 本场战斗多维仇恨事件流（最近 60 条，全员同步） */
  aggroEvents?: AggroEventRecord[];
  /** 每个红圈怪物上次行动结束时间戳（用于界定“自上次行动以来”的窗口） */
  aggroCursorByMonster?: Record<string, number>;
  /** 红圈敌人回合初仇恨切换研判会话（KP 裁定 / PL 只读围观） */
  aggroCheckSetup?: AggroCheckSession;
  /** 本场战斗我方单位数据统计（用于战后战报大屏与徽章颁奖） */
  combatStats?: Record<string, CombatUnitStats>;
}

export interface StatusInstance {
  id: StatusId;
  remainingRounds?: number;
  sourceTokenId?: string;
  fromThreshold?: boolean;
}

export interface RedCircleState {
  powChecked?: boolean;
    pendingCheckNonce?: string;
    checkedNonce?: string;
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
  | 'watch_cell'
  | 'door_peek'
  | 'interrupt_action'
  | 'block_move'
  | 'custom';

export interface ReadyWatchCellZone {
  col: number;
  row: number;
  /** 0 = 单格(5尺)，1 = 3×3区域(15尺) */
  radiusGrids?: 0 | 1;
}

export interface ReadyActionState {
  active: boolean;
  triggerKind: ReadyTriggerKind;
  triggerText: string;
  preparedAction: string;
  weaponId?: string;
  weaponName?: string;
  damageExpr?: string;
  createdRound: number;
  /** 触发目标 tokenId（留空=任意敌方，'__any_ally__'=任意友军） */
  watchTargetId?: string;
  /** 自动触发监测类型 */
  watchTriggerKind?: 'enter_los' | 'enter_cell' | 'move' | 'action' | 'stand_up' | 'ally_hurt' | 'any';
  /** 地图指定警戒格 / 区域（当 watchTriggerKind === 'enter_cell' 时生效） */
  watchCell?: ReadyWatchCellZone;
  /** 声明准备动作前本轮是否已移动（未移动则插队时保留 1 次 5 尺快步） */
  hadMovedBeforeReady?: boolean;
}

export type AnimalOrderKind =
  | 'attack'
  | 'guard'
  | 'recall'
  | 'special_mythos'
  | 'special_maneuver'
  | 'special_fetch'
  | 'special_smash_prop'
  | 'special_regroup'
  // 兼容旧存档枚举
  | 'move_heel'
  | 'watch'
  | 'special';

export interface AnimalOrderState {
  active: boolean;
  kind: AnimalOrderKind;
  label: string;
  ownerCharId: string;
  assignedRound: number;
  /** 锁定的敌方目标或护卫同伴棋子 ID */
  targetTokenId?: string;
  /** 锁定的彩色场地道具 / 可破坏物件 ID */
  targetDestructibleId?: string;
  /** 锁定的地面掉落物 ID（留空代表允许叼取任意邻接掉落物） */
  targetDropId?: string;
  /** 目标显示名称（用于指令标签与目标倒下/脱离视野播报） */
  targetName?: string;
  /** 复杂战技指令的首选战技类型 */
  maneuverFocus?: 'trip' | 'grapple';
  /** 下达该指令时是否使用了狗哨/呼哨 */
  usedDogWhistle?: boolean;
}

export interface DroppedWeaponMetadata {
  version: 1;
  kind: 'regular' | 'temp' | 'item';
  weapon?: WeaponProfile;
  tempWeapon?: TempWeaponInstance;
  inventoryItem?: InventoryItem;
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
  /** 本战已使用千招百式次数 */
  martialFlexUses?: number;
  /** 千招百式当前临时激活的专长 ID */
  tempFlexFeatId?: FeatId;
  animalOrder?: AnimalOrderState;
  /** 本战动物伙伴已通过特殊指令克服超自然实体畏惧，后续普通追击亦可锁定怪谈 */
  animalCourageUnlocked?: boolean;
  /** 动物伙伴遭受重伤后受惊动摇，需主人通过特殊指令过驯兽检定重新收束 */
  animalOrderShaken?: boolean;
  /** 动物伙伴在叼取指令下口中叼着的掉落武器或道具 */
  animalCarriedDrop?: {
    label: string;
    dropMeta: DroppedWeaponMetadata;
  };
  carryingAlly?: {
    targetTokenId: string;
    targetName: string;
    mode: 'carry' | 'drag';
  };
  carriedByTokenId?: string;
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
  /** 是否封锁本单位回合初自动再生（如 3F 收音机干扰或克制机制触发） */
  regenBlocked?: boolean;
  /** 潜行成功或隐匿偷袭现身就绪：下一次攻击按偷袭结算（目标措手不及无法闪避/反击），攻击结算后自动消耗 */
  ambushReady?: boolean;
  /** 本次潜行检定的成功等级与技能基准（供敌方执行【侦查/聆听】时自动对抗识破破隐使用） */
  ambushStealthMeta?: {
    level: SuccessLevel;
    rollTotal: number;
    skillTarget: number;
    round: number;
  };
  /** 是否处于对玩家隐匿/未活化静物态（同步隐藏地图血条/状态徽章并自动切换为无五官静物立绘） */
  hiddenFromPlayers?: boolean;
  /** 防御姿态：total_defense(全防御：闪避+1奖、连反惩骰-1、禁借机与反击) / fighting_defensively(防御式战斗：攻击+1惩换闪避+1奖)；下回合初自动清除 */
  defensiveStance?: 'total_defense' | 'fighting_defensively';
  /** 怪物群体增幅带来的下次攻击强化（如报幕员【功率过载】：+1 奖励骰、+2 伤害，攻击结算后自动消耗） */
  nextAttackBuff?: {
    bonusDice: number;
    extraDamage: number;
    label: string;
  };
  /** PC 强行夺械并握持的活化道具（如 1F 活化木工锯锤：每轮初自动结算 STR 挣扎，失败或满 3 轮自动脱手回归战场） */
  seizedLivingProp?: {
    propTokenId: string;
    propName: string;
    propStr: number;
    tempWeaponId: string;
    roundsHeld: number;
    maxRounds: number;
  };
  /** 活化道具当前被某名 PC 强行夺械压制中（切回合自动跳过该道具自身行动） */
  seizedByTokenId?: string;
  onHighGround: boolean;
  inDifficultTerrain: boolean;
  /** 是否处于飞行/浮空态（绕边亮出飞行徽章，全程无视地面困难地形与坠落边缘） */
  flying?: boolean;
  /** 飞行高度（尺，默认 10 尺，显示于飞行徽章右下角） */
  flyAltitudeFeet?: number;
  /** 被活化书包等套头擒抱的来源棋子 ID（挣脱擒抱成功时同步解除目盲并甩开来源棋子） */
  hoodedByTokenId?: string;
  /** 明确禁止发动借机攻击（如无借机活化道具、或水泵打爆后失压断水的花园水管） */
  noAoO?: boolean;
  barPos?: 'tight' | 'under_name';
  badgeLayout?: 'rim' | 'bottom';
  extraBadges?: string[];
  skinOverride?: 'auto' | 'normal' | 'normal_locked' | 'dying' | 'madness' | 'madness_locked' | 'dormant';
  weaponStates: Record<
    string,
    { ammo?: number; reserveAmmo?: number; durability?: number; broken?: boolean; jammed?: boolean; thrown?: boolean; dropped?: boolean; droppedItemId?: string }
  >;
  statuses: StatusInstance[];
  redCircle: RedCircleState;
  turn: TurnActionState;
}

export interface HudAttachmentMetadata {
  ownerId: string;
  part: string;
  batchId?: string;
  createdAt?: number;
  /** 生成时相对于父棋子 position 的精确偏移量，用于 0 误判检测血条与棋子坐标脱钩 */
  relX?: number;
  relY?: number;
}

export interface EnvTagMetadata {
  difficultTerrain?: boolean;
  terrainLabel?: string;
  /** 批量蓝图铺设 ID，用于按批次安全一键清理/重建 */
  blueprintId?: string;
  wallKind?: 'solid' | 'low_wall' | 'glass_window' | 'iron_grate' | 'door_open' | 'door_closed';
  coverOverride?: CoverLevel;
  lightOverride?: {
    tier: 'dim_only' | 'normal' | 'bright';
    radiusGrids: number;
    extendGrids: number;
    shape: 'circle' | 'cone';
    coneAngleDeg?: number;
  };
  terrainKind?:
    | 'difficult'
    | 'high_ground'
    | 'fall_zone'
    | 'portal'
    | 'flammable'
    | 'water'
    | 'gas'
    | 'burning'
    | 'squeeze_half'
    | 'squeeze_tight'
    | 'hiding_spot';
  /** 狭窄挤行触发所需的最小体型 SIZ（如 70 / 80；留空或 <=0 则对所有体型生效） */
  squeezeMinSiz?: number;
  /** 同一狭窄区域内直接升级为【极度拥挤】所需的最小 SIZ（可选） */
  squeezeTightMinSiz?: number;
  /** 狭窄区域内触发体型的存活单位数超过该上限时，大体型（SIZ >= max(80, minSiz)）自动升级为【极度拥挤】（可选） */
  squeezeCrowdLimit?: number;
  /** 单向高空坠落边缘区配置（进入后弹出 PF1e 坠落确认窗，确认后单向瞬移至地面落点并扣血） */
  fallZone?: {
    heightFeet: number;
    landingPos?: { x: number; y: number };
    landingLabel?: string;
    cushionedLanding?: boolean;
  };
  /** 楼梯 / 梯子跨图传送门配置（棋子移入后自动瞬移至目标楼层出口安全落点，豁免防作弊守卫且防乒乓） */
  portal?: {
    landingPos: { x: number; y: number };
    landingLabel?: string;
  };
  prop?: {
    color: 'orange_red' | 'yellow_white' | 'cyan_purple';
    reinforced: boolean;
    hitsTaken: number;
    destroyed: boolean;
    label: string;
    /** 摧毁后原位自动生成 3×3 介质区（water 会自动扑灭相邻火海并生成 20% 隐蔽蒸汽） */
    onDestroySpawn?: 'water' | 'steam' | 'fire';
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
  /** 摧毁后原位自动生成 3×3 介质区（water 会自动扑灭相邻火海并生成 20% 隐蔽蒸汽） */
  onDestroySpawn?: 'water' | 'steam' | 'fire';
  originalWallKind?: 'solid' | 'low_wall' | 'glass_window' | 'iron_grate' | 'door_closed';
  originalCover?: CoverLevel;
  brokenNotified?: boolean;
  destroyed?: boolean;
}