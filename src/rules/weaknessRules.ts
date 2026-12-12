import type {
  BestiaryEntry,
  CharacterProfile,
  EnemyIntelProfile,
  EnemyRarity,
  IntelCategory,
  KnowledgeDomainId,
  LegacyIntelCategory,
  RoomBestiaryMetadata,
  TokenCombatMetadata,
} from '../types/metadata';
import type { SkillKey } from '../types/rules';
import { getMovRuler, SKILL_LABELS } from './constants';

export interface KnowledgeDomainDef {
  id: KnowledgeDomainId;
  label: string;
  shortLabel: string;
  skills: SkillKey[];
  description: string;
}

export const KNOWLEDGE_DOMAINS: KnowledgeDomainDef[] = [
  {
    id: 'mechanical',
    label: '机械与电子',
    shortLabel: '机械/电子',
    skills: ['electronics', 'elec_repair', 'mech_repair', 'computer_use'],
    description: '活化器物、机械与电气造物、场景机关与电路弱点',
  },
  {
    id: 'natural',
    label: '博物与血肉',
    shortLabel: '博物/生理',
    skills: ['natural_world', 'survival', 'animal_handling', 'medicine'],
    description: '野兽、植物异变、虫群、血肉寄生生物及常规生理要害',
  },
  {
    id: 'psychology',
    label: '心智与人形',
    shortLabel: '心理/人形',
    skills: ['psychology', 'psychoanalysis'],
    description: '具备心智的人形敌人、异常情绪与精神操控、心理弱点与仇恨意图',
  },
  {
    id: 'occult',
    label: '民俗与灵异',
    shortLabel: '神秘/民俗',
    skills: ['occult', 'history', 'anthropology', 'library_use'],
    description: '民间怪谈、都市传说、仪式邪教、怨灵与灵异媒介',
  },
  {
    id: 'mythos',
    label: '异常与神话',
    shortLabel: '科学/神话',
    skills: ['science', 'cthulhu_mythos'],
    description: '异常物理现象、空间扭曲、不可名状的异界存在',
  },
];

export const INTEL_CATEGORY_ORDER: IntelCategory[] = [
  'hp',
  'attributes',
  'base_skills',
  'special_abilities',
  'special_attacks',
  'aggro_mechanism',
  'mobility',
  'core_weakness',
];

export const INTEL_CATEGORY_LABELS: Record<IntelCategory, string> = {
  hp: 'HP 与护甲',
  attributes: '属性值',
  base_skills: '基础技能值',
  special_abilities: '特殊能力',
  special_attacks: '特殊攻击',
  aggro_mechanism: '仇恨机制',
  mobility: '机动',
  core_weakness: '核心弱点',
};

/** 将旧 4 分类（历史已录入怪物卡）无损归一化至新 8 分类 */
export function normalizeIntelCategory(
  cat: IntelCategory | LegacyIntelCategory | string | undefined
): IntelCategory {
  switch (cat) {
    case 'hp':
    case 'attributes':
    case 'base_skills':
    case 'special_abilities':
    case 'special_attacks':
    case 'aggro_mechanism':
    case 'mobility':
    case 'core_weakness':
      return cat;
    case 'defense_hp':
      return 'special_abilities';
    case 'special_red':
      return 'special_attacks';
    case 'aggro_senses':
      return 'aggro_mechanism';
    default:
      return 'special_abilities';
  }
}

export const RARITY_LABELS: Record<EnemyRarity, string> = {
  common: '常见敌人 (+1 奖励骰)',
  standard: '标准/精英 (无修正)',
  rare: '稀有/首领 (+1 惩罚骰)',
};

/** CoC 7e 知识与研判技能标准基础值（角色技能值严格大于基础值视作已受训） */
export const COC_KNOWLEDGE_BASE_VALUES: Partial<Record<SkillKey, number>> = {
  electronics: 1,
  elec_repair: 10,
  mech_repair: 10,
  computer_use: 5,
  natural_world: 10,
  survival: 10,
  animal_handling: 5,
  medicine: 1,
  psychology: 10,
  psychoanalysis: 1,
  occult: 5,
  history: 5,
  anthropology: 1,
  library_use: 20,
  science: 1,
  cthulhu_mythos: 0,
  spot_hidden: 25,
  listen: 20,
};

export const GENERAL_ASSESSMENT_SKILLS: SkillKey[] = ['spot_hidden', 'listen'];

export const DEFAULT_PRESET_INTEL: Record<string, EnemyIntelProfile> = {
  npc_rust_warden: {
    domains: ['mechanical', 'occult'],
    rarity: 'rare',
    surfaceAggro: '对普通噪音声源反应迟钝，但会死死盯住打出实质破甲伤害的近身攻击者。',
    aggroDetail:
      '① 优先锁定单次造成 ≥4 点实际 HP 伤害的调查员；② 若无人破甲，转向高分贝声源或靠近场地青色共振节点的单位。',
    sensesDetail:
      '具备 60 尺黑暗视觉且对地面震动敏感；因正面铜钟遮挡，从其正背后 3 格内静音潜行不易被察觉。',
    redCircleDetail:
      '【仇恨锁定·丧钟鸣响】被锁须过 POW 现实检定（成 +2d8 / 败 +3d10 压力且锁死措手不及）。破坏青色共振节点或将其打入晕眩/无助可打断。',
    customEntries: [
      {
        id: 'rw_def_shell',
        category: 'special_abilities',
        hintTitle: '厚重锈铜钟壳',
        content: '物理护甲 3；对非极难的常规钝击具备抗震缓冲（伤害额外 -1）。高压蒸汽喷射后会在周边产生 1 轮 20% 隐蔽。',
      },
      {
        id: 'rw_atk_steam',
        category: 'special_attacks',
        hintTitle: '背部泄压铜管',
        content: '【高压蒸汽喷口】15 尺锥形范围 2d6 伤害（范围闪避减半），全战 2 发，喷射区留存 1 轮 20% 蒸汽隐蔽。',
      },
      {
        id: 'rw_atk_wave',
        category: 'special_attacks',
        hintTitle: '胸腔巨型钟摆',
        content: '【钟摆震荡波】每 2 轮蓄力一次，4 格范围 3d6 钝击并附加耳聋 1 轮；蓄力中遭极难命中或击中核心发条可打断。',
      },
      {
        id: 'rw_weak_coil',
        category: 'core_weakness',
        hintTitle: '颈后裸露铜缆与发条槽',
        content:
          '核心弱点：电击伤害或以锐器/长柄直击颈后发条槽可无视 3 点铜壳护甲，且全队针对该弱点攻击/战技 +1 奖励骰；受电击命中额外晕眩 1 轮。',
      },
    ],
  },
  npc_clockwork_minion: {
    domains: ['mechanical'],
    rarity: 'common',
    surfaceAggro: '按固定发条逻辑直奔视野内距离最近的活人围堵。',
    aggroDetail:
      '优先逼近并缠住最近的可视人类调查员；若首领在场，会主动卡位拦截企图破坏场地机制节点的角色。',
    sensesDetail:
      '仅配备常规光学目镜（无黑暗视觉），在昏暗与烟雾中正常承受失手率；无心智造物，不吃语言挑衅。',
    customEntries: [
      {
        id: 'cm_def_mindless',
        category: 'special_abilities',
        hintTitle: '无心智发条躯壳',
        content: '免疫恐吓、话术、虚招与精神控制；具备 1 点铁皮护甲，HP 归零直接散架停机不进濒死。',
      },
      {
        id: 'cm_weak_key',
        category: 'core_weakness',
        hintTitle: '头顶 T 型发条柄',
        content:
          '核心弱点：瞄准头顶 T 型发条柄或以钝器/碎裂投掷卡死齿轮（全队针对该弱点攻击或战技 +1 奖励骰，打出极难成功直接停机）。',
      },
    ],
  },
};

export interface IntelSlot {
  id: string;
  category: IntelCategory;
  /** 做法 A 展示给玩家的槽位标题（未解锁时也可见，作为探索线索） */
  title: string;
  /** 解锁后展示的真实内容 */
  content: string;
  /** 未受训 / 通用研判（侦查/聆听/INT）是否允许选择该槽位 */
  generalAllowed: boolean;
  /** 是否属于核心弱点槽位（揭露后解锁全队针对弱点 +1 奖励骰） */
  isCoreWeakness: boolean;
  /** 是否为系统从角色数值自动生成的只读条目 */
  autoGenerated: boolean;
}

export interface WoundFogTier {
  id: 'unharmed' | 'wounded' | 'heavy' | 'critical' | 'down';
  label: string;
  fill: string;
  /** 用于复用现有像素血条底框贴图的采样比例 (0-100) */
  sampleCur: number;
}

export function getEffectiveEnemyIntel(profile?: CharacterProfile): EnemyIntelProfile {
  if (!profile) return {};
  const preset = DEFAULT_PRESET_INTEL[profile.id];
  if (!profile.intel) return preset ? preset : {};
  if (!preset) return profile.intel;
  return {
    ...preset,
    ...profile.intel,
    surfaceAggro: profile.intel.surfaceAggro?.trim() || preset.surfaceAggro,
    aggroDetail: profile.intel.aggroDetail?.trim() || preset.aggroDetail,
    sensesDetail: profile.intel.sensesDetail?.trim() || preset.sensesDetail,
    redCircleDetail: profile.intel.redCircleDetail?.trim() || preset.redCircleDetail,
    domains: profile.intel.domains?.length ? profile.intel.domains : preset.domains,
    categoryTexts: profile.intel.categoryTexts ?? preset.categoryTexts,
    customEntries: profile.intel.customEntries?.length ? profile.intel.customEntries : preset.customEntries,
  };
}

export function getWoundFogTier(hp: number, maxHp: number): WoundFogTier {
  const safeMax = Math.max(1, Math.round(maxHp));
  const safeCur = Math.max(0, Math.round(hp));
  if (safeCur <= 0) {
    return { id: 'down', label: '濒死', fill: '#7f1d1d', sampleCur: 0 };
  }
  const ratio = safeCur / safeMax;
  if (ratio >= 1) {
    return { id: 'unharmed', label: '完好', fill: '#2e9e5b', sampleCur: 100 };
  }
  if (ratio > 0.5) {
    return { id: 'wounded', label: '受伤', fill: '#b89f28', sampleCur: 75 };
  }
  if (ratio > 0.25) {
    return { id: 'heavy', label: '重伤', fill: '#d97706', sampleCur: 40 };
  }
  return { id: 'critical', label: '垂死', fill: '#c83232', sampleCur: 15 };
}

export function getBestiaryEntry(
  charId: string,
  bestiary?: RoomBestiaryMetadata | null
): BestiaryEntry {
  const entry = bestiary?.entries?.[charId];
  if (entry && Array.isArray(entry.unlockedIds)) {
    return entry;
  }
  return { unlockedIds: [] };
}

export function isEnemyHpRevealed(
  charId: string,
  bestiary?: RoomBestiaryMetadata | null
): boolean {
  return getBestiaryEntry(charId, bestiary).unlockedIds.includes('hp');
}

/** 自由动作 PF1e 节奏：常规/困难选 1 项，极难/大成功选 2 项 */
export function getIntelPicksForLevel(level: string): number {
  switch (level) {
    case 'critical':
      return 2;
    case 'extreme':
      return 2;
    case 'hard':
      return 1;
    case 'regular':
      return 1;
    default:
      return 0;
  }
}

export function isTrainedKnowledgeSkill(
  profile: CharacterProfile | undefined,
  skill: SkillKey
): boolean {
  if (!profile) return false;
  const val = profile.skills[skill];
  if (typeof val !== 'number') return false;
  const base = COC_KNOWLEDGE_BASE_VALUES[skill] ?? 1;
  return val > base;
}

export function getDomainSkillsForTarget(targetProfile?: CharacterProfile): SkillKey[] {
  const intel = getEffectiveEnemyIntel(targetProfile);
  const domains = intel.domains && intel.domains.length > 0 ? intel.domains : [];
  if (domains.length === 0) {
    // 若怪物尚未标注学科领域，开放全部五大学科供受训技能匹配
    return KNOWLEDGE_DOMAINS.flatMap((d) => d.skills);
  }
  const set = new Set<SkillKey>();
  for (const domId of domains) {
    const def = KNOWLEDGE_DOMAINS.find((d) => d.id === domId);
    if (def) {
      for (const sk of def.skills) set.add(sk);
    }
  }
  return Array.from(set);
}

export interface AnalyzeSkillOption {
  key: SkillKey | 'int';
  label: string;
  value: number;
  isTrainedDeep: boolean;
  isExpert: boolean;
  disabled?: boolean;
  disabledReason?: string;
}

export function collectAnalyzeSkillOptions(
  actorProfile: CharacterProfile | undefined,
  targetProfile: CharacterProfile | undefined,
  actorState?: TokenCombatMetadata
): {
  trainedOptions: AnalyzeSkillOption[];
  generalOptions: AnalyzeSkillOption[];
} {
  const allowedDomainSkills = getDomainSkillsForTarget(targetProfile);
  const trainedOptions: AnalyzeSkillOption[] = [];
  const statusIds = new Set((actorState?.statuses ?? []).map((s) => s.id));
  const isDeafened = statusIds.has('deafened');
  const isBlinded = statusIds.has('blinded');

  if (actorProfile) {
    for (const sk of allowedDomainSkills) {
      if (isTrainedKnowledgeSkill(actorProfile, sk)) {
        trainedOptions.push({
          key: sk,
          label: SKILL_LABELS[sk] ?? sk,
          value: actorProfile.skills[sk] ?? 0,
          isTrainedDeep: true,
          isExpert: actorProfile.expertSkill === sk,
        });
      }
    }
    trainedOptions.sort((a, b) => b.value - a.value);
  }

  const generalOptions: AnalyzeSkillOption[] = [
    {
      key: 'spot_hidden',
      label: `${SKILL_LABELS.spot_hidden} (通用研判)`,
      value: actorProfile?.skills.spot_hidden ?? 25,
      isTrainedDeep: false,
      isExpert: false,
      ...(isBlinded
        ? { disabled: true, disabledReason: '目盲状态无法使用侦查进行弱点看破' }
        : {}),
    },
    {
      key: 'listen',
      label: `${SKILL_LABELS.listen} (通用研判)`,
      value: actorProfile?.skills.listen ?? 20,
      isTrainedDeep: false,
      isExpert: false,
      ...(isDeafened
        ? { disabled: true, disabledReason: '耳聋状态无法使用聆听进行弱点看破' }
        : {}),
    },
    {
      key: 'int',
      label: '灵感 / INT (通用研判)',
      value: actorProfile?.stats.int ?? 50,
      isTrainedDeep: false,
      isExpert: false,
    },
  ];

  return { trainedOptions, generalOptions };
}

export interface WeaknessCheckModifiers {
  bonusDice: number;
  penaltyDice: number;
  netDice: number;
  reasons: string[];
  preCombatClueActive: boolean;
  blocked: boolean;
  blockedReason?: string;
}

export function computeWeaknessCheckModifiers(params: {
  actorToken?: { state: TokenCombatMetadata };
  actorProfile?: CharacterProfile;
  targetProfile?: CharacterProfile;
  bestiary?: RoomBestiaryMetadata | null;
  skillKey: SkillKey | 'int';
  isTrainedDeep: boolean;
  aided?: boolean;
}): WeaknessCheckModifiers {
  const { actorToken, actorProfile, targetProfile, bestiary, skillKey, isTrainedDeep, aided } = params;
  const intel = getEffectiveEnemyIntel(targetProfile);
  const rarity: EnemyRarity = intel.rarity ?? 'standard';
  const entry = targetProfile ? getBestiaryEntry(targetProfile.id, bestiary) : undefined;
  const preCombatClueActive = Boolean(entry?.preCombatClue ?? intel.preCombatClue);

  let bonusDice = 0;
  let penaltyDice = 0;
  let blocked = false;
  let blockedReason: string | undefined;
  const reasons: string[] = [];

  if (rarity === 'common') {
    bonusDice += 1;
    reasons.push('常见敌人 +1 奖励骰');
  } else if (rarity === 'rare') {
    if (preCombatClueActive) {
      reasons.push('稀有目标（战前线索免除惩罚骰）');
    } else {
      penaltyDice += 1;
      reasons.push('稀有/不可名状 +1 惩罚骰');
    }
  } else {
    reasons.push('标准目标 无修正');
  }

  if (isTrainedDeep && skillKey !== 'int' && actorProfile?.expertSkill === skillKey) {
    bonusDice += 1;
    reasons.push('专精技能 +1 奖励骰');
  }

  const statusIds = new Set((actorToken?.state.statuses ?? []).map((s) => s.id));
  if (skillKey === 'listen' && statusIds.has('deafened')) {
    blocked = true;
    blockedReason = '耳聋状态无法使用聆听进行弱点看破';
    penaltyDice += 2;
    reasons.push('耳聋禁聆听 (+2 惩罚骰，不可用)');
  }
  if (skillKey === 'spot_hidden' && statusIds.has('blinded')) {
    blocked = true;
    blockedReason = '目盲状态无法使用侦查进行弱点看破';
    penaltyDice += 2;
    reasons.push('目盲禁侦查 (+2 惩罚骰，不可用)');
  } else if (skillKey === 'spot_hidden' && statusIds.has('dazzled')) {
    penaltyDice += 1;
    reasons.push('目眩(视觉检定) +1 惩罚骰');
  }
  if (statusIds.has('shaken') || statusIds.has('frightened') || statusIds.has('panicked')) {
    penaltyDice += 1;
    reasons.push('战栗/恐惧 +1 惩罚骰');
  }
  if (statusIds.has('sickened') || statusIds.has('nauseated')) {
    penaltyDice += 1;
    reasons.push('反胃/恶心 +1 惩罚骰');
  }
  if (statusIds.has('exhausted')) {
    penaltyDice += 1;
    reasons.push('力竭 +1 惩罚骰');
  }

  const anomalyId = actorToken?.state.anomalyId;
  if (
    actorToken?.state.overloadTriggered &&
    anomalyId &&
    actorProfile?.solidifiedAnomaly === anomalyId &&
    (anomalyId === 'compulsion' || anomalyId === 'mimicry')
  ) {
    bonusDice += 1;
    reasons.push(anomalyId === 'compulsion' ? '固定疯狂[强迫] +1 奖励骰' : '固定疯狂[模仿] +1 奖励骰');
  }

  if (aided || actorToken?.state.aidedAttackBonus) {
    bonusDice += 1;
    reasons.push('同伴援助 +1 奖励骰');
  }

  const rawNet = bonusDice - penaltyDice;
  const netDice = Math.max(-2, Math.min(2, rawNet));
  return {
    bonusDice: netDice > 0 ? netDice : 0,
    penaltyDice: netDice < 0 ? -netDice : 0,
    netDice,
    reasons,
    preCombatClueActive,
    blocked,
    ...(blockedReason ? { blockedReason } : {}),
  };
}

/** 根据档案数值与旧字段推导 8 大情报分类的默认显示文案（供研判槽位与档案编辑框 placeholder 共用） */
export function getDefaultCategoryTexts(profile: CharacterProfile): Record<IntelCategory, string> {
  const intel = getEffectiveEnemyIntel(profile);
  const st = profile.stats;
  const visionLabel =
    profile.vision === 'darkvision'
      ? '黑暗视觉 (60尺)'
      : profile.vision === 'low_light'
      ? '昏暗视觉 (光照范围翻倍)'
      : '常规视觉 (无暗视)';
  const mov = getMovRuler(st.mov);
  const turns = profile.turnsPerRound ?? 1;
  const reactionsPerRound = profile.reactionsPerRound;

  const hpText = profile.immuneToDamage
    ? `免疫常规物理/HP 伤害 · 物理护甲 ${st.armor} 点（需通过特定机制或道具削弱）`
    : `最大生命值 ${st.maxHp} HP · 物理护甲 ${st.armor} 点（揭露后场上所有同类敌人将显示具体血量）`;

  const attrText = `STR ${st.str} · CON ${st.con} · SIZ ${st.siz} · DEX ${st.dex} · INT ${st.int} · POW ${st.pow} · DB ${st.db || '0'}`;

  const skillEntries = Object.entries(profile.skills ?? {})
    .filter(([, v]) => typeof v === 'number' && v > 0)
    .sort((a, b) => (b[1] as number) - (a[1] as number))
    .slice(0, 8)
    .map(([k, v]) => `${SKILL_LABELS[k as SkillKey] ?? k} ${v}%`);
  const fallbackDodge = Math.floor((st.dex ?? 50) / 2);
  const skillsText =
    skillEntries.length > 0
      ? skillEntries.join(' · ')
      : `默认闪避 ${fallbackDodge}%（档案未单独标注其它技能）`;

  const abilityParts: string[] = [
    intel.sensesDetail?.trim() ? `${visionLabel}。${intel.sensesDetail.trim()}` : `${visionLabel}，未标注特殊感官盲区`,
  ];
  if (profile.regenMode && profile.regenMode !== 'none') {
    const regenLabel = profile.regenLabel?.trim() || '回合初再生';
    abilityParts.push(
      profile.regenMode === 'full'
        ? `【${regenLabel}】每回合初自动回满 HP（即使归零也会倒带复原），需封锁再生或处决才能击杀`
        : `【${regenLabel}】每回合初自动回复 ${profile.regenAmount ?? 0} 点 HP`
    );
  }
  const abilitiesText = abilityParts.join('；');

  const attackParts: string[] = [];
  if (profile.weapons.length > 0) {
    attackParts.push(
      profile.weapons
        .map((w) => {
          const dmgPart = w.damage && w.damage.trim() !== '0' ? `${w.damage}, ` : '特殊效果（无直接伤害）, ';
          return `${w.name}(${dmgPart}射程${w.baseRangeGrids}格${w.impale ? ', 贯穿' : ''})`;
        })
        .join('；')
    );
  }
  if (intel.redCircleDetail?.trim()) {
    attackParts.push(`仇恨锁定机制：${intel.redCircleDetail.trim()}`);
  }
  const attacksText = attackParts.join('｜') || '无特殊武装/仇恨锁定攻击记录';

  const aggroText =
    intel.aggroDetail?.trim() || '常规仇恨逻辑：第一顺位伤害输出，第二顺位声源与强光照明。';

  const mobilityText = `DEX ${st.dex} · 移动标尺 ${mov.full}/${mov.half} 格 · 体型 ${profile.sizeGrids}×${profile.sizeGrids} 格 · 每轮 ${turns} 动${
    typeof reactionsPerRound === 'number' && reactionsPerRound > 0
      ? ` · 每轮 ${reactionsPerRound} 次反应额度`
      : ''
  }`;

  return {
    hp: hpText,
    attributes: attrText,
    base_skills: skillsText,
    special_abilities: abilitiesText,
    special_attacks: attacksText,
    aggro_mechanism: aggroText,
    mobility: mobilityText,
    core_weakness: '',
  };
}

export function buildMonsterIntelSlots(profile: CharacterProfile): IntelSlot[] {
  const intel = getEffectiveEnemyIntel(profile);
  const defaults = getDefaultCategoryTexts(profile);
  const customTexts = intel.categoryTexts ?? {};
  const slots: IntelSlot[] = [];

  const pickText = (cat: IntelCategory): { text: string; isCustom: boolean } => {
    const custom = customTexts[cat]?.trim();
    if (custom) return { text: custom, isCustom: true };
    return { text: defaults[cat], isCustom: false };
  };

  // 预先归类 KP 自定义分条（自动兼容旧 4 分类映射至新 8 分类）
  const customList = intel.customEntries ?? [];
  const customByCat: Record<IntelCategory, typeof customList> = {
    hp: [],
    attributes: [],
    base_skills: [],
    special_abilities: [],
    special_attacks: [],
    aggro_mechanism: [],
    mobility: [],
    core_weakness: [],
  };
  for (const ce of customList) {
    if (!ce.content?.trim()) continue;
    const normCat = normalizeIntelCategory(ce.category);
    customByCat[normCat].push(ce);
  }

  const pushCustomEntries = (cat: IntelCategory, prefix: string, generalAllowed: boolean) => {
    customByCat[cat].forEach((ce, idx) => {
      slots.push({
        id: ce.id,
        category: cat,
        title: ce.hintTitle?.trim() || `${prefix} #${idx + 1}`,
        content: ce.content.trim(),
        generalAllowed,
        isCoreWeakness: cat === 'core_weakness',
        autoGenerated: false,
      });
    });
  };

  // 1. HP 与护甲（揭开地图 HP 迷雾）
  const hpVal = pickText('hp');
  slots.push({
    id: 'hp',
    category: 'hp',
    title: '精确生命值与护甲（揭开地图 HP 迷雾）',
    content: hpVal.text,
    generalAllowed: true,
    isCoreWeakness: false,
    autoGenerated: !hpVal.isCustom,
  });
  pushCustomEntries('hp', 'HP/防护补充', true);

  // 2. 属性值
  const attrVal = pickText('attributes');
  slots.push({
    id: 'attributes',
    category: 'attributes',
    title: '核心属性值与体格加值',
    content: attrVal.text,
    generalAllowed: false,
    isCoreWeakness: false,
    autoGenerated: !attrVal.isCustom,
  });
  pushCustomEntries('attributes', '属性补充', false);

  // 3. 基础技能值
  const skillVal = pickText('base_skills');
  slots.push({
    id: 'base_skills',
    category: 'base_skills',
    title: '基础技能与攻防数值',
    content: skillVal.text,
    generalAllowed: true,
    isCoreWeakness: false,
    autoGenerated: !skillVal.isCustom,
  });
  pushCustomEntries('base_skills', '技能补充', false);

  // 4. 特殊能力（多槽位：有几条自定义能力就分几条；未配分条时才自动回退感官/再生）
  const customAbilityMain = customTexts.special_abilities?.trim();
  if (customAbilityMain) {
    slots.push({
      id: 'special_abilities_main',
      category: 'special_abilities',
      title: '特殊能力总览',
      content: customAbilityMain,
      generalAllowed: false,
      isCoreWeakness: false,
      autoGenerated: false,
    });
  }
  pushCustomEntries('special_abilities', '特殊能力', false);
  const hasCustomAbilities = Boolean(customAbilityMain) || customByCat.special_abilities.length > 0;
  if (intel.sensesDetail?.trim()) {
    const visionLabel =
      profile.vision === 'darkvision'
        ? '黑暗视觉 (60尺)'
        : profile.vision === 'low_light'
        ? '昏暗视觉 (光照范围翻倍)'
        : '常规视觉 (无暗视)';
    slots.push({
      id: 'senses',
      category: 'special_abilities',
      title: '感官特性与盲区',
      content: `${visionLabel}。${intel.sensesDetail.trim()}`,
      generalAllowed: true,
      isCoreWeakness: false,
      autoGenerated: false,
    });
  } else if (!hasCustomAbilities) {
    slots.push({
      id: 'senses',
      category: 'special_abilities',
      title: '感官特性与被动能力',
      content: defaults.special_abilities,
      generalAllowed: true,
      isCoreWeakness: false,
      autoGenerated: true,
    });
  }

  // 5. 特殊攻击（多槽位：有几招自定义攻击就分几条；一旦配了分条不再拼接废话武器摘要）
  const customAttackMain = customTexts.special_attacks?.trim();
  if (customAttackMain) {
    slots.push({
      id: 'special_attacks_main',
      category: 'special_attacks',
      title: '特殊攻击总览',
      content: customAttackMain,
      generalAllowed: false,
      isCoreWeakness: false,
      autoGenerated: false,
    });
  }
  pushCustomEntries('special_attacks', '特殊攻击', false);
  const hasCustomAttacks = Boolean(customAttackMain) || customByCat.special_attacks.length > 0;
  if (intel.redCircleDetail?.trim()) {
    slots.push({
      id: 'red_circle',
      category: 'special_attacks',
      title: '仇恨锁定与精神压力机制',
      content: intel.redCircleDetail.trim(),
      generalAllowed: false,
      isCoreWeakness: false,
      autoGenerated: false,
    });
  }
  if (!hasCustomAttacks && profile.weapons.length > 0) {
    const weaponText = profile.weapons
      .map((w) => {
        const dmgPart = w.damage && w.damage.trim() !== '0' ? `${w.damage}, ` : '特殊效果（无直接伤害）, ';
        return `${w.name}(${dmgPart}射程${w.baseRangeGrids}格${w.impale ? ', 贯穿' : ''})`;
      })
      .join('；');
    slots.push({
      id: 'weapons',
      category: 'special_attacks',
      title: '常规武装与攻击方式',
      content: weaponText,
      generalAllowed: false,
      isCoreWeakness: false,
      autoGenerated: true,
    });
  }

  // 6. 仇恨机制
  const aggroVal = pickText('aggro_mechanism');
  slots.push({
    id: 'aggro',
    category: 'aggro_mechanism',
    title: '仇恨规律与目标偏好',
    content: aggroVal.text,
    generalAllowed: true,
    isCoreWeakness: false,
    autoGenerated: !aggroVal.isCustom && !intel.aggroDetail?.trim(),
  });
  pushCustomEntries('aggro_mechanism', '仇恨机制', true);

  // 7. 机动
  const mobVal = pickText('mobility');
  slots.push({
    id: 'mobility',
    category: 'mobility',
    title: '移动力、体型与每轮行动/反应次数',
    content: mobVal.text,
    generalAllowed: true,
    isCoreWeakness: false,
    autoGenerated: !mobVal.isCustom,
  });
  pushCustomEntries('mobility', '机动特性', true);

  // 8. 核心弱点（多槽位：主框或任意分条解锁即生效全队 +1 奖励骰）
  const coreMain = customTexts.core_weakness?.trim();
  if (coreMain) {
    slots.push({
      id: 'core_weakness_main',
      category: 'core_weakness',
      title: '核心弱点（揭露后全队 +1 奖励骰）',
      content: coreMain,
      generalAllowed: false,
      isCoreWeakness: true,
      autoGenerated: false,
    });
  }
  pushCustomEntries('core_weakness', '核心弱点', false);

  return slots;
}

export function getRevealedCoreWeaknesses(
  profile: CharacterProfile | undefined,
  bestiary?: RoomBestiaryMetadata | null
): IntelSlot[] {
  if (!profile) return [];
  const unlocked = new Set(getBestiaryEntry(profile.id, bestiary).unlockedIds);
  if (unlocked.size === 0) return [];
  return buildMonsterIntelSlots(profile).filter((s) => s.isCoreWeakness && unlocked.has(s.id));
}

export function hasCoreWeaknessRevealed(
  profile: CharacterProfile | undefined,
  bestiary?: RoomBestiaryMetadata | null,
  legacyExposedCharIds?: string[]
): boolean {
  if (!profile) return false;
  if (getRevealedCoreWeaknesses(profile, bestiary).length > 0) return true;
  if (legacyExposedCharIds?.includes(profile.id)) return true;
  return false;
}

export const NO_CORE_WEAKNESS_CONFIRMED_ID = '__no_core_weakness' as const;

export function isNoCoreWeaknessConfirmed(
  charId: string,
  bestiary?: RoomBestiaryMetadata | null
): boolean {
  return getBestiaryEntry(charId, bestiary).unlockedIds.includes(NO_CORE_WEAKNESS_CONFIRMED_ID);
}

export function countUnlockedIntelSlots(
  slots: IntelSlot[],
  entry: BestiaryEntry
): number {
  const set = new Set(entry.unlockedIds);
  return slots.filter((s) => set.has(s.id)).length;
}
