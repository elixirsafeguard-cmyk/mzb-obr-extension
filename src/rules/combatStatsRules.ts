import type { CombatUnitStats } from '../types/metadata';
import type { CombatTier } from '../types/rules';

export type BadgeTier = 'gold' | 'silver' | 'bronze' | 'fun';

export interface AwardedBadge {
  id: string;
  title: string;
  tier: BadgeTier;
  reason: string;
  priority: number;
}

/**
 * 所有结算徽章文案集中在此，后续可按需自由改名
 */
export const BADGE_LABELS = {
  // 金表彰（团队竞争 No.1）
  dmgNo1: '火力倾泻 No.1',
  killsNo1: '终结者 No.1',
  spotlightNo1: '夺目时间 No.1',
  healerNo1: '治愈者 No.1',
  debuffNo1: '弱化专家 No.1',
  teamNo1: '团队型选手 No.1',
  nodeBreakerNo1: '破局者 No.1',
  scholarNo1: '博学者 No.1',

  // 银表彰（特色 No.1 & 核心榜 No.2 保底）
  firstBlood: '先声夺人',
  dmgTakenNo1: '承受伤害 No.1',
  armorNo1: '铁壁防线 No.1',
  moveNo1: '疾风步履 No.1',
  ammoNo1: '弹药倾泻 No.1',
  dmgNo2: '火力倾泻 No.2',
  teamNo2: '团队型选手 No.2',
  spotlightNo2: '夺目时间 No.2',

  // 个人行为里程碑（铜 / 银 / 金三档）
  bigHit: '一发入魂',
  luckyStar: '天命所归',
  clutchSurvivor: '丝血生还',
  untouched: '毫发无伤',
  ironNerves: '神经钢铁',

  // 娱乐彩蛋（不挤占金银高光）
  fumbleKing: '厄运缠身',
} as const;

export function createEmptyUnitStats(
  tokenId: string,
  charId: string,
  name: string
): CombatUnitStats {
  return {
    tokenId,
    charId,
    name,
    damageDealt: 0,
    maxSingleHit: 0,
    attacks: 0,
    hits: 0,
    kills: 0,
    firstBlood: false,
    damageTaken: 0,
    armorBlocked: 0,
    healingDone: 0,
    stressHealed: 0,
    debuffsApplied: 0,
    teamAssists: 0,
    redCirclesTaken: 0,
    redCirclePowPassed: 0,
    gridsMoved: 0,
    ammoSpent: 0,
    nodesDestroyed: 0,
    knowledgeResults: 0,
    crits: 0,
    extremes: 0,
    fumbles: 0,
    dyingSurvived: 0,
  };
}

export interface CombatStatDelta {
  damageDealt?: number;
  singleHitDamage?: number;
  singleHitWeapon?: string;
  attacks?: number;
  hits?: number;
  kills?: number;
  firstBlood?: boolean;
  damageTaken?: number;
  armorBlocked?: number;
  healingDone?: number;
  stressHealed?: number;
  debuffsApplied?: number;
  teamAssists?: number;
  redCirclesTaken?: number;
  redCirclePowPassed?: number;
  gridsMoved?: number;
  ammoSpent?: number;
  nodesDestroyed?: number;
  knowledgeResults?: number;
  crits?: number;
  extremes?: number;
  fumbles?: number;
  dyingSurvived?: number;
}

export function mergeUnitStatsDelta(
  base: CombatUnitStats,
  delta: CombatStatDelta
): CombatUnitStats {
  const next: CombatUnitStats = {
    ...base,
    damageDealt: base.damageDealt + (delta.damageDealt ?? 0),
    attacks: base.attacks + (delta.attacks ?? 0),
    hits: base.hits + (delta.hits ?? 0),
    kills: base.kills + (delta.kills ?? 0),
    firstBlood: base.firstBlood || Boolean(delta.firstBlood),
    damageTaken: base.damageTaken + (delta.damageTaken ?? 0),
    armorBlocked: base.armorBlocked + (delta.armorBlocked ?? 0),
    healingDone: base.healingDone + (delta.healingDone ?? 0),
    stressHealed: base.stressHealed + (delta.stressHealed ?? 0),
    debuffsApplied: base.debuffsApplied + (delta.debuffsApplied ?? 0),
    teamAssists: base.teamAssists + (delta.teamAssists ?? 0),
    redCirclesTaken: base.redCirclesTaken + (delta.redCirclesTaken ?? 0),
    redCirclePowPassed: base.redCirclePowPassed + (delta.redCirclePowPassed ?? 0),
    gridsMoved: base.gridsMoved + (delta.gridsMoved ?? 0),
    ammoSpent: base.ammoSpent + (delta.ammoSpent ?? 0),
    nodesDestroyed: base.nodesDestroyed + (delta.nodesDestroyed ?? 0),
    knowledgeResults: base.knowledgeResults + (delta.knowledgeResults ?? 0),
    crits: base.crits + (delta.crits ?? 0),
    extremes: base.extremes + (delta.extremes ?? 0),
    fumbles: base.fumbles + (delta.fumbles ?? 0),
    dyingSurvived: base.dyingSurvived + (delta.dyingSurvived ?? 0),
  };

  if (typeof delta.singleHitDamage === 'number' && delta.singleHitDamage > next.maxSingleHit) {
    next.maxSingleHit = delta.singleHitDamage;
    if (delta.singleHitWeapon) {
      next.maxSingleHitWeapon = delta.singleHitWeapon;
    }
  }
  return next;
}

export interface CombatReportUnitInput {
  stats: CombatUnitStats;
  hp: number;
  maxHp: number;
  stressPeak: number;
  stressMax: number;
  thresholdTriggered: boolean;
  overloadTriggered: boolean;
  aggroScore?: number;
}

export interface EvaluatedUnitReport extends CombatReportUnitInput {
  allBadges: AwardedBadge[];
  featuredBadges: AwardedBadge[];
  hitRatePct: number | null;
}

const TIER_WEIGHT: Record<BadgeTier, number> = {
  gold: 400,
  silver: 300,
  bronze: 200,
  fun: 100,
};

/**
 * 综合喷喷 3（每人精选前 3 枚、金银保底）与杀戮尖塔 2（联机竞争 + 三档里程碑）颁发结算徽章
 */
export function evaluateCombatBadges(
  units: CombatReportUnitInput[]
): EvaluatedUnitReport[] {
  const badgeMap = new Map<string, AwardedBadge[]>();
  for (const u of units) {
    badgeMap.set(u.stats.tokenId, []);
  }

  const pushBadge = (tokenId: string, badge: AwardedBadge) => {
    const arr = badgeMap.get(tokenId);
    if (arr) arr.push(badge);
  };

  const awardTop1AndOptionalNo2 = (opts: {
    id1: string;
    title1: string;
    id2?: string;
    title2?: string;
    tier1: BadgeTier;
    priority1: number;
    minVal: number;
    getter: (u: CombatReportUnitInput) => number;
    reasonFmt: (val: number) => string;
  }) => {
    const ranked = units
      .map((u) => ({ u, val: opts.getter(u) }))
      .filter((x) => x.val >= opts.minVal)
      .sort((a, b) => b.val - a.val);
    if (ranked.length === 0) return;

    const topVal = ranked[0].val;
    for (const item of ranked) {
      if (item.val === topVal) {
        pushBadge(item.u.stats.tokenId, {
          id: opts.id1,
          title: opts.title1,
          tier: opts.tier1,
          reason: opts.reasonFmt(item.val),
          priority: opts.priority1,
        });
      }
    }

    if (opts.id2 && opts.title2 && units.length >= 3) {
      const rest = ranked.filter((x) => x.val < topVal);
      if (rest.length > 0 && rest[0].val >= opts.minVal) {
        const secondVal = rest[0].val;
        for (const item of rest) {
          if (item.val === secondVal) {
            pushBadge(item.u.stats.tokenId, {
              id: opts.id2,
              title: opts.title2,
              tier: 'silver',
              reason: opts.reasonFmt(item.val),
              priority: Math.max(10, opts.priority1 - 25),
            });
          }
        }
      }
    }
  };

  // 1. 团队竞争 · 金表彰（含 No.2 银表彰保底）
  awardTop1AndOptionalNo2({
    id1: 'dmg_no1',
    title1: BADGE_LABELS.dmgNo1,
    id2: 'dmg_no2',
    title2: BADGE_LABELS.dmgNo2,
    tier1: 'gold',
    priority1: 95,
    minVal: 1,
    getter: (u) => u.stats.damageDealt,
    reasonFmt: (v) => `累计有效伤害 ${v}`,
  });

  awardTop1AndOptionalNo2({
    id1: 'kills_no1',
    title1: BADGE_LABELS.killsNo1,
    tier1: 'gold',
    priority1: 90,
    minVal: 1,
    getter: (u) => u.stats.kills,
    reasonFmt: (v) => `完成击倒 ${v} 名敌方`,
  });

  awardTop1AndOptionalNo2({
    id1: 'node_breaker_no1',
    title1: BADGE_LABELS.nodeBreakerNo1,
    tier1: 'gold',
    priority1: 88,
    minVal: 1,
    getter: (u) => u.stats.nodesDestroyed,
    reasonFmt: (v) => `摧毁场地/机制节点 ${v} 次`,
  });

  awardTop1AndOptionalNo2({
    id1: 'scholar_no1',
    title1: BADGE_LABELS.scholarNo1,
    tier1: 'gold',
    priority1: 86,
    minVal: 1,
    getter: (u) => u.stats.knowledgeResults,
    reasonFmt: (v) => `知识/弱点解析获得 ${v} 条情报`,
  });

  awardTop1AndOptionalNo2({
    id1: 'healer_no1',
    title1: BADGE_LABELS.healerNo1,
    tier1: 'gold',
    priority1: 84,
    minVal: 1,
    getter: (u) => u.stats.healingDone + u.stats.stressHealed,
    reasonFmt: (v) => `治疗与稳心总量 ${v}`,
  });

  awardTop1AndOptionalNo2({
    id1: 'debuff_no1',
    title1: BADGE_LABELS.debuffNo1,
    tier1: 'gold',
    priority1: 82,
    minVal: 1,
    getter: (u) => u.stats.debuffsApplied,
    reasonFmt: (v) => `成功施加控制/弱化 ${v} 次`,
  });

  awardTop1AndOptionalNo2({
    id1: 'team_no1',
    title1: BADGE_LABELS.teamNo1,
    id2: 'team_no2',
    title2: BADGE_LABELS.teamNo2,
    tier1: 'gold',
    priority1: 80,
    minVal: 1,
    getter: (u) => u.stats.teamAssists,
    reasonFmt: (v) => `团队救援与协作 ${v} 次`,
  });

  awardTop1AndOptionalNo2({
    id1: 'spotlight_no1',
    title1: BADGE_LABELS.spotlightNo1,
    id2: 'spotlight_no2',
    title2: BADGE_LABELS.spotlightNo2,
    tier1: 'gold',
    priority1: 78,
    minVal: 1,
    getter: (u) => u.stats.redCirclesTaken * 3 + (u.aggroScore ?? 0),
    reasonFmt: (v) => `吸引敌方红圈与仇恨指数 ${v}`,
  });

  // 2. 团队竞争 · 银表彰
  for (const u of units) {
    if (u.stats.firstBlood) {
      pushBadge(u.stats.tokenId, {
        id: 'first_blood',
        title: BADGE_LABELS.firstBlood,
        tier: 'silver',
        reason: '全场首位造成有效伤害',
        priority: 70,
      });
    }
  }

  awardTop1AndOptionalNo2({
    id1: 'dmg_taken_no1',
    title1: BADGE_LABELS.dmgTakenNo1,
    tier1: 'silver',
    priority1: 66,
    minVal: 1,
    getter: (u) => (u.hp > 0 ? u.stats.damageTaken + u.stats.armorBlocked : 0),
    reasonFmt: (v) => `承受与抵挡总伤害 ${v} 且存活`,
  });

  awardTop1AndOptionalNo2({
    id1: 'armor_no1',
    title1: BADGE_LABELS.armorNo1,
    tier1: 'silver',
    priority1: 64,
    minVal: 3,
    getter: (u) => u.stats.armorBlocked,
    reasonFmt: (v) => `护甲/盾牌抵挡 ${v} 点伤害`,
  });

  awardTop1AndOptionalNo2({
    id1: 'move_no1',
    title1: BADGE_LABELS.moveNo1,
    tier1: 'silver',
    priority1: 60,
    minVal: 6,
    getter: (u) => u.stats.gridsMoved,
    reasonFmt: (v) => `全场奔袭 ${v} 格`,
  });

  awardTop1AndOptionalNo2({
    id1: 'ammo_no1',
    title1: BADGE_LABELS.ammoNo1,
    tier1: 'silver',
    priority1: 58,
    minVal: 3,
    getter: (u) => u.stats.ammoSpent,
    reasonFmt: (v) => `累计倾泻弹药 ${v} 发`,
  });

  // 3. 个人行为里程碑（铜 / 银 / 金三档升级）
  const dmgTop2Ids = new Set(
    [...units]
      .filter((u) => u.stats.damageDealt > 0)
      .sort((a, b) => b.stats.damageDealt - a.stats.damageDealt)
      .slice(0, 2)
      .map((u) => u.stats.tokenId)
  );

  for (const u of units) {
    const st = u.stats;
    // 一发入魂
    if (st.maxSingleHit >= 8) {
      const tier: BadgeTier = st.maxSingleHit >= 22 ? 'gold' : st.maxSingleHit >= 14 ? 'silver' : 'bronze';
      pushBadge(st.tokenId, {
        id: 'big_hit',
        title: BADGE_LABELS.bigHit,
        tier,
        reason: `${st.maxSingleHitWeapon ? `${st.maxSingleHitWeapon} ` : ''}单发打出 ${st.maxSingleHit} 点伤害`,
        priority: 52,
      });
    }

    // 天命所归
    const luckScore = st.crits * 2 + st.extremes;
    if (luckScore >= 2) {
      const tier: BadgeTier = luckScore >= 6 ? 'gold' : luckScore >= 4 ? 'silver' : 'bronze';
      pushBadge(st.tokenId, {
        id: 'lucky_star',
        title: BADGE_LABELS.luckyStar,
        tier,
        reason: `大成功 ${st.crits} 次 / 极难 ${st.extremes} 次`,
        priority: 48,
      });
    }

    // 丝血生还
    if (u.hp > 0 && (st.dyingSurvived > 0 || u.hp <= Math.max(1, Math.floor(u.maxHp / 2)))) {
      const tier: BadgeTier = st.dyingSurvived >= 2 ? 'gold' : st.dyingSurvived >= 1 ? 'silver' : 'bronze';
      pushBadge(st.tokenId, {
        id: 'clutch_survivor',
        title: BADGE_LABELS.clutchSurvivor,
        tier,
        reason:
          st.dyingSurvived > 0
            ? `挺过 ${st.dyingSurvived} 次濒死检定并生还`
            : `负伤至 ${u.hp}/${u.maxHp} 仍坚持完赛`,
        priority: 46,
      });
    }

    // 毫发无伤
    const contributed =
      st.damageDealt > 0 ||
      st.healingDone + st.stressHealed > 0 ||
      st.teamAssists > 0 ||
      st.nodesDestroyed > 0 ||
      st.knowledgeResults > 0;
    if (st.damageTaken === 0 && u.hp >= u.maxHp && contributed) {
      const tier: BadgeTier = dmgTop2Ids.has(st.tokenId) ? 'gold' : 'silver';
      pushBadge(st.tokenId, {
        id: 'untouched',
        title: BADGE_LABELS.untouched,
        tier,
        reason: '全场 0 掉血且有实战贡献',
        priority: 45,
      });
    }

    // 神经钢铁
    if (st.redCirclePowPassed >= 2 || (u.thresholdTriggered && !u.overloadTriggered) || st.redCirclePowPassed >= 1) {
      const tier: BadgeTier =
        st.redCirclePowPassed >= 2
          ? 'gold'
          : u.thresholdTriggered && !u.overloadTriggered
          ? 'silver'
          : 'bronze';
      pushBadge(st.tokenId, {
        id: 'iron_nerves',
        title: BADGE_LABELS.ironNerves,
        tier,
        reason:
          st.redCirclePowPassed >= 2
            ? `连过 ${st.redCirclePowPassed} 次红圈 POW 检定`
            : u.thresholdTriggered && !u.overloadTriggered
            ? '压力越过临界点仍稳住未崩溃'
            : `通过 ${st.redCirclePowPassed} 次红圈 POW 检定`,
        priority: 42,
      });
    }

    // 娱乐彩蛋：厄运缠身
    if (st.fumbles >= 1) {
      pushBadge(st.tokenId, {
        id: 'fumble_king',
        title: BADGE_LABELS.fumbleKing,
        tier: 'fun',
        reason: `全场触发 ${st.fumbles} 次大失败/卡壳`,
        priority: 10,
      });
    }
  }

  return units
    .map((u) => {
      const all = (badgeMap.get(u.stats.tokenId) ?? []).sort(
        (a, b) => TIER_WEIGHT[b.tier] + b.priority - (TIER_WEIGHT[a.tier] + a.priority)
      );
      const featured = all.slice(0, 3);
      const hitRatePct =
        u.stats.attacks > 0 ? Math.round((u.stats.hits / u.stats.attacks) * 100) : null;
      return {
        ...u,
        allBadges: all,
        featuredBadges: featured,
        hitRatePct,
      };
    })
    .sort((a, b) => b.stats.damageDealt - a.stats.damageDealt);
}

export function formatCombatReportMarkdown(params: {
  reports: EvaluatedUnitReport[];
  round: number;
  tier: CombatTier;
}): string {
  const { reports, round, tier } = params;
  const tierTxt = tier === 'boss' ? '首领战' : tier === 'elite' ? '精英战' : '遭遇战';
  const totalDmg = reports.reduce((s, r) => s + r.stats.damageDealt, 0);
  const totalNodes = reports.reduce((s, r) => s + r.stats.nodesDestroyed, 0);
  const totalIntel = reports.reduce((s, r) => s + r.stats.knowledgeResults, 0);

  const lines: string[] = [
    `### 战斗结算战报（${tierTxt} · 共 ${Math.max(1, round)} 轮）`,
    `全队总伤害 **${totalDmg}** | 摧毁节点 **${totalNodes}** | 知识解析 **${totalIntel}**`,
    '',
  ];

  for (const r of reports) {
    const st = r.stats;
    const badgeStr =
      r.featuredBadges.length > 0
        ? r.featuredBadges.map((b) => `[${b.title}]`).join(' ')
        : '[完成战斗]';
    lines.push(`- **${st.name}** ${badgeStr}`);
    const parts: string[] = [`伤害 ${st.damageDealt}`];
    if (st.maxSingleHit > 0) {
      parts.push(`最高单发 ${st.maxSingleHit}${st.maxSingleHitWeapon ? `(${st.maxSingleHitWeapon})` : ''}`);
    }
    if (st.kills > 0) parts.push(`击倒 ${st.kills}`);
    if (st.damageTaken > 0 || st.armorBlocked > 0) {
      parts.push(`承伤 ${st.damageTaken}/护甲挡 ${st.armorBlocked}`);
    }
    if (st.healingDone + st.stressHealed > 0) {
      parts.push(`治疗/稳心 ${st.healingDone}/${st.stressHealed}`);
    }
    if (st.nodesDestroyed > 0) parts.push(`破节点 ${st.nodesDestroyed}`);
    if (st.knowledgeResults > 0) parts.push(`知识解析 ${st.knowledgeResults}`);
    if (st.gridsMoved > 0) parts.push(`移动 ${st.gridsMoved}格`);
    lines.push(`  - ${parts.join(' · ')}`);
  }

  return lines.join('\n');
}
