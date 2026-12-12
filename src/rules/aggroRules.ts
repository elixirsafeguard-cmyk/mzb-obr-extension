import { getEffectiveEnemyIntel } from './weaknessRules';
import type {
  AggroEventKind,
  AggroEventRecord,
  CharacterProfile,
  RoomBestiaryMetadata,
  TokenCombatMetadata,
} from '../types/metadata';

export interface AggroCandidateInput {
  tokenId: string;
  charId: string;
  name: string;
  kind: CharacterProfile['kind'];
  state: TokenCombatMetadata;
  distanceGrids?: number;
}

export interface AggroCandidateSummary {
  tokenId: string;
  charId: string;
  name: string;
  isAnimal: boolean;
  distanceGrids?: number;
  inMeleeReach: boolean;
  isClosest: boolean;
  isCurrentLockedByMonster: boolean;
  isLockedByOther: boolean;
  isRedCircleFlatFooted: boolean;
  /** 自上次行动以来对本怪物造成的累计实扣 HP */
  damageToMonster: number;
  /** 自上次行动以来对敌方阵营造成的总实扣 HP */
  damageTotal: number;
  /** 最高单次对本怪物实扣 HP */
  maxSingleHitToMonster: number;
  /** 声响与强光累计分（0无 / 1中 / 2+高） */
  soundLightScore: number;
  /** 主动拉仇/挑衅次数 */
  tauntCount: number;
  /** 控制/破坏机制/弱点看破次数 */
  controlMechCount: number;
  /** 急救/安抚/援助次数 */
  supportCount: number;
  /** 脱仇行为标记（装死/屏息/潜行） */
  deaggroTags: string[];
  /** 状态与疯狂标签（失控尖叫/爆了/濒死/无助/俯卧） */
  statusTags: string[];
  /** 是否具备最高优先声源疯狂（失控尖叫） */
  hasOutburstScream: boolean;
  /** 是否处于潜行隐匿态（ambushReady，需怪物侦查/聆听识破） */
  isStealthed: boolean;
  /** 是否处于隐形/全隐蔽态 */
  isInvisible: boolean;
  /** 是否处于最低仇恨脱仇态（装死或屏息静默） */
  isLowPriorityDeaggro: boolean;
  /** 触发的具体亮点事件摘要（最多保留 4 条） */
  highlights: string[];
  /** 供排序参考的综合热度提示分（仅作排序参考，不代替 KP 裁定） */
  referenceScore: number;
  isTopDamage: boolean;
  isTopSound: boolean;
}

export interface AggroBestiarySecrecy {
  aggroUnlocked: boolean;
  redCircleUnlocked: boolean;
  sensesUnlocked: boolean;
  aggroText: string;
  redCircleText: string;
  sensesText: string;
}

/** 计算两个棋子（支持 0.5/1/2/3 占据格）的边缘切比雪夫格距 */
export function computeEdgeGridDistance(
  posA: { x: number; y: number },
  sizeA: number,
  posB: { x: number; y: number },
  sizeB: number,
  gridDpi: number
): number {
  const safeDpi = Math.max(10, gridDpi);
  const rawX = Math.abs(posA.x - posB.x) / safeDpi - (sizeA + sizeB) / 2;
  const rawY = Math.abs(posA.y - posB.y) / safeDpi - (sizeA + sizeB) / 2;
  const rawGap = Math.max(rawX, rawY);
  if (rawGap <= -0.5) return 0;
  return Math.max(1, Math.round(rawGap) + 1);
}

/** 将战斗动作标题与详情分类为多维仇恨事件 */
export function classifyActionLogToAggro(
  title: string,
  detail: string
): Array<{ kind: AggroEventKind; amount: number; summary: string }> {
  const text = `${title} ${detail}`;
  const out: Array<{ kind: AggroEventKind; amount: number; summary: string }> = [];

  if (/装死|屏息静默|潜行隐匿|进入潜行/.test(text)) {
    out.push({
      kind: 'deaggro',
      amount: 1,
      summary: /屏息静默/.test(text)
        ? '屏息静默（仇恨降至最低）'
        : /潜行/.test(text)
        ? '潜行隐匿（需侦查/聆听识破）'
        : '装死脱仇',
    });
  }

  if (/强扯红圈|扯红圈|幽你一默|恐吓|挑衅/.test(text)) {
    const label = /强扯红圈|扯红圈/.test(text)
      ? '强扯红圈锁定'
      : /幽你一默/.test(text)
      ? '幽你一默（声源拉仇）'
      : '恐吓/挑衅';
    out.push({ kind: 'taunt', amount: 2, summary: label });
  }

  const isNonFiringAction =
    /声明【准备|准备·迎击冲锋|准备动作|迎击武器|换弹|装填|排障|拔出|收起|卸下|拾取|拾起|捡起|缴械|掉落|扔地上|开场持械/.test(
      text
    );

  if ((!isNonFiringAction && /步枪|霰弹|爆炸|轰鸣/.test(text)) || /照明弹|强光|狗哨/.test(text)) {
    const label =
      !isNonFiringAction && /霰弹/.test(text)
        ? '霰弹枪巨响'
        : !isNonFiringAction && /步枪/.test(text)
        ? '步枪开火巨响'
        : /狗哨/.test(text)
        ? '狗哨高频声源'
        : /照明弹|强光/.test(text)
        ? '强光照明源'
        : '剧烈爆炸声响';
    out.push({ kind: 'sound_light', amount: 2, summary: label });
  } else if (
    (!isNonFiringAction && /射击|开火|抵近射击/.test(text)) ||
    /唤声泥颅|吠叫|碎裂投掷|手电/.test(text)
  ) {
    const label = /唤声泥颅/.test(text)
      ? '唤声泥颅发声'
      : /吠叫/.test(text)
      ? '动物吠叫声源'
      : /手电/.test(text)
      ? '手电光源照射'
      : /碎裂投掷/.test(text)
      ? '投掷物碎裂声响'
      : '火器开火声响';
    out.push({ kind: 'sound_light', amount: 1, summary: label });
  }

  if (/破坏|场地节点|机制节点|推撞|绊摔|擒抱|压制|缴械|阴招|虚招|弱点看破|碎裂投掷/.test(text)) {
    const label = /破坏|节点/.test(text)
      ? '攻击/破坏场地物件'
      : /弱点看破/.test(text)
      ? '弱点看破分析'
      : '战技控制/干扰';
    out.push({ kind: 'control_mech', amount: 1, summary: label });
  }

  if (/急救|精神分析|安抚|援助他人|贴身掩护|挺身代受/.test(text)) {
    const label = /急救/.test(text)
      ? '急救救助同伴'
      : /精神分析|安抚/.test(text)
      ? '精神分析/安抚'
      : '战术支援/护卫';
    out.push({ kind: 'support', amount: 1, summary: label });
  }

  return out;
}

/** 读取怪物图鉴中已向 PL 解锁的仇恨/红圈/感官情报（用于 PL 守密只读视图） */
export function getBestiaryAggroSecrecy(
  monsterProfile: CharacterProfile | undefined,
  bestiary: RoomBestiaryMetadata | undefined
): AggroBestiarySecrecy {
  const unlocked = new Set(
    monsterProfile ? bestiary?.entries[monsterProfile.id]?.unlockedIds ?? [] : []
  );
  const intel = getEffectiveEnemyIntel(monsterProfile);
  // 优先读取用户在图鉴编辑器里改写的玩家版仇恨文案（categoryTexts / customEntries），避免绕过改写吐出旧 KP 内部备注
  const customAggroParts: string[] = [];
  if (intel?.categoryTexts?.aggro_mechanism?.trim()) {
    customAggroParts.push(intel.categoryTexts.aggro_mechanism.trim());
  }
  for (const ce of intel?.customEntries ?? []) {
    if (ce.category === 'aggro_mechanism' && ce.content?.trim()) {
      customAggroParts.push(ce.hintTitle ? `${ce.hintTitle}：${ce.content.trim()}` : ce.content.trim());
    }
  }
  const aggroText =
    customAggroParts.join('｜') ||
    intel?.aggroDetail?.trim() ||
    intel?.surfaceAggro?.trim() ||
    '常规仇恨规律：优先盯住造成伤害最高的人，其次是制造巨响或强光照明的人。';
  const customRedParts: string[] = [];
  for (const ce of intel?.customEntries ?? []) {
    if ((ce.category === 'special_red' || ce.category === 'special_attacks') && /红圈/.test(`${ce.hintTitle ?? ''} ${ce.content ?? ''}`)) {
      customRedParts.push(ce.hintTitle ? `${ce.hintTitle}：${ce.content.trim()}` : ce.content.trim());
    }
  }
  const redCircleText =
    intel?.redCircleDetail?.trim() ||
    customRedParts.join('｜') ||
    '红圈锁定：被盯上的目标须过 POW 现实检定，失败陷入红圈【措手不及】，直到红圈解除或被队友强扯转移。';
  const sensesText =
    intel?.categoryTexts?.mobility?.trim() ||
    intel?.sensesDetail?.trim() ||
    (monsterProfile?.vision === 'darkvision'
      ? '具备 60 尺黑暗视觉。'
      : monsterProfile?.vision === 'low_light'
      ? '具备昏暗视觉（光照范围翻倍）。'
      : '常规视觉，无黑暗视觉。');

  const aggroUnlocked =
    unlocked.has('aggro') ||
    unlocked.has('aggro_mechanism') ||
    (intel?.customEntries ?? []).some((ce) => ce.category === 'aggro_mechanism' && unlocked.has(ce.id));
  const redCircleUnlocked =
    unlocked.has('red_circle') ||
    unlocked.has('special_red') ||
    unlocked.has('special_attacks');
  const sensesUnlocked = unlocked.has('senses') || unlocked.has('mobility');

  return {
    aggroUnlocked,
    redCircleUnlocked,
    sensesUnlocked,
    aggroText,
    redCircleText,
    sensesText,
  };
}

/** 按“自该怪物上次行动以来”的时间窗口汇总全部候选目标的多维仇恨指标 */
export function buildAggroTargetSummaries(params: {
  monsterTokenId: string;
  monsterReachGrids: number;
  candidates: AggroCandidateInput[];
  events: AggroEventRecord[];
  sinceTs: number;
}): {
  rows: AggroCandidateSummary[];
  windowEvents: AggroEventRecord[];
} {
  const { monsterTokenId, monsterReachGrids, candidates, events, sinceTs } = params;
  const windowEvents = events
    .filter((ev) => ev.ts > sinceTs)
    .sort((a, b) => b.ts - a.ts);

  let minLivingDist = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    if (c.state.hp > 0 && typeof c.distanceGrids === 'number' && c.distanceGrids < minLivingDist) {
      minLivingDist = c.distanceGrids;
    }
  }

  const rows: AggroCandidateSummary[] = candidates.map((c) => {
    const myEvents = windowEvents.filter((ev) => ev.actorTokenId === c.tokenId);
    let damageToMonster = 0;
    let damageTotal = 0;
    let maxSingleHitToMonster = 0;
    let soundLightScore = 0;
    let tauntCount = 0;
    let controlMechCount = 0;
    let supportCount = 0;
    const deaggroSet = new Set<string>();
    const highlights: string[] = [];

    for (const ev of myEvents) {
      if (ev.kind === 'damage') {
        damageTotal += ev.amount;
        if (ev.targetTokenId === monsterTokenId) {
          damageToMonster += ev.amount;
          if (ev.amount > maxSingleHitToMonster) maxSingleHitToMonster = ev.amount;
        }
      } else if (ev.kind === 'sound_light') {
        soundLightScore += ev.amount;
      } else if (ev.kind === 'taunt') {
        tauntCount += ev.amount;
      } else if (ev.kind === 'control_mech') {
        controlMechCount += ev.amount;
      } else if (ev.kind === 'support') {
        supportCount += ev.amount;
      } else if (ev.kind === 'deaggro') {
        deaggroSet.add(ev.summary);
      }
      if (highlights.length < 4 && ev.summary) {
        highlights.push(ev.summary);
      }
    }

    const statusIds = new Set(c.state.statuses.map((s) => s.id));
    const statusTags: string[] = [];
    const hasOutburstScream = c.state.anomalyId === 'outburst';

    if (hasOutburstScream) {
      statusTags.push('失控尖叫[最高声源]');
      soundLightScore += 3;
    } else if (c.state.anomalyId === 'berserk') {
      statusTags.push('爆了[狂乱宣泄]');
      soundLightScore += 1;
    } else if (c.state.anomalyId === 'mimicry') {
      statusTags.push('模仿疯狂');
    }

    if (c.state.hp <= 0 || statusIds.has('dying')) statusTags.push('濒死 0HP');
    if (statusIds.has('helpless') || statusIds.has('pinned')) statusTags.push('无助');
    if (statusIds.has('prone')) statusTags.push('俯卧');
    const isStealthed = Boolean(c.state.ambushReady);
    const isInvisible = statusIds.has('invisible');
    if (isStealthed) deaggroSet.add('潜行中（需侦查/聆听识破）');
    if (isInvisible) deaggroSet.add('隐形/全隐蔽');

    const deaggroTags = Array.from(deaggroSet);
    const isLowPriorityDeaggro = deaggroTags.some((t) => /装死|屏息|潜行/.test(t));

    const rc = c.state.redCircle;
    const isCurrentLockedByMonster = Boolean(
      rc?.active && (!rc.lockerTokenId || rc.lockerTokenId === monsterTokenId)
    );
    const isLockedByOther = Boolean(
      rc?.active && rc.lockerTokenId && rc.lockerTokenId !== monsterTokenId
    );
    const isRedCircleFlatFooted = Boolean(rc?.active && c.state.turn.flatFooted.redCircleLocked);

    const inMeleeReach =
      typeof c.distanceGrids === 'number' && c.distanceGrids <= Math.max(1, monsterReachGrids);
    const isClosest =
      c.state.hp > 0 &&
      typeof c.distanceGrids === 'number' &&
      c.distanceGrids === minLivingDist;

    let referenceScore =
      damageToMonster * 10 +
      Math.max(0, damageTotal - damageToMonster) * 4 +
      soundLightScore * 6 +
      tauntCount * 9 +
      controlMechCount * 5 +
      supportCount * 4 +
      (inMeleeReach ? 5 : 0) +
      (isClosest ? 3 : 0) +
      (isCurrentLockedByMonster ? 4 : 0);

    if (isLowPriorityDeaggro) referenceScore -= 30;
    if (isStealthed && !isLowPriorityDeaggro) referenceScore -= 20;
    if (isInvisible) referenceScore -= 25;
    if (c.state.hp <= 0) referenceScore -= 25;
    if (c.kind === 'animal') referenceScore -= 5;

    return {
      tokenId: c.tokenId,
      charId: c.charId,
      name: c.name,
      isAnimal: c.kind === 'animal',
      distanceGrids: c.distanceGrids,
      inMeleeReach,
      isClosest,
      isCurrentLockedByMonster,
      isLockedByOther,
      isRedCircleFlatFooted,
      damageToMonster,
      damageTotal,
      maxSingleHitToMonster,
      soundLightScore,
      tauntCount,
      controlMechCount,
      supportCount,
      deaggroTags,
      statusTags,
      hasOutburstScream,
      isStealthed,
      isInvisible,
      isLowPriorityDeaggro,
      highlights,
      referenceScore,
      isTopDamage: false,
      isTopSound: false,
    };
  });

  const maxDmg = Math.max(0, ...rows.map((r) => r.damageToMonster || r.damageTotal));
  const maxSound = Math.max(0, ...rows.map((r) => r.soundLightScore));
  for (const r of rows) {
    const effDmg = r.damageToMonster > 0 ? r.damageToMonster : r.damageTotal;
    if (maxDmg > 0 && effDmg === maxDmg) r.isTopDamage = true;
    if (maxSound > 0 && r.soundLightScore === maxSound) r.isTopSound = true;
  }

  rows.sort((a, b) => {
    if (b.referenceScore !== a.referenceScore) return b.referenceScore - a.referenceScore;
    return (a.distanceGrids ?? 99) - (b.distanceGrids ?? 99);
  });

  return { rows, windowEvents };
}
