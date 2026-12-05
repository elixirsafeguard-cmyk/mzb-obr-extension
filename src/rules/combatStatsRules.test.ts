import { describe, expect, it } from 'vitest';
import {
  BADGE_LABELS,
  createEmptyUnitStats,
  evaluateCombatBadges,
  formatCombatReportMarkdown,
  mergeUnitStatsDelta,
  type CombatReportUnitInput,
} from './combatStatsRules';

function makeUnit(
  id: string,
  name: string,
  delta: Parameters<typeof mergeUnitStatsDelta>[1],
  overrides: Partial<CombatReportUnitInput> = {}
): CombatReportUnitInput {
  return {
    stats: mergeUnitStatsDelta(createEmptyUnitStats(id, `c_${id}`, name), delta),
    hp: 10,
    maxHp: 10,
    stressPeak: 10,
    stressMax: 60,
    thresholdTriggered: false,
    overloadTriggered: false,
    ...overrides,
  };
}

describe('combatStatsRules & badge awards', () => {
  it('awards gold badges including Node Breaker and Scholar, plus No.2 silver fallback for 3+ players', () => {
    const units = [
      makeUnit('u1', '汤马西', {
        damageDealt: 26,
        singleHitDamage: 16,
        singleHitWeapon: '霰弹枪',
        kills: 2,
        firstBlood: true,
        nodesDestroyed: 2,
      }),
      makeUnit('u2', '克里斯汀', {
        damageDealt: 14,
        knowledgeResults: 3,
        teamAssists: 2,
        healingDone: 6,
      }),
      makeUnit('u3', '比尔', {
        damageDealt: 8,
        armorBlocked: 9,
        damageTaken: 4,
        gridsMoved: 10,
        fumbles: 2,
      }),
    ];

    const reports = evaluateCombatBadges(units);
    const byId = new Map(reports.map((r) => [r.stats.tokenId, r]));

    // 汤马西拿火力 No.1 + 破局者 No.1 + 终结者 No.1，精选前 3 枚上限生效
    const u1 = byId.get('u1')!;
    expect(u1.featuredBadges).toHaveLength(3);
    expect(u1.allBadges.some((b) => b.title === BADGE_LABELS.dmgNo1 && b.tier === 'gold')).toBe(true);
    expect(u1.allBadges.some((b) => b.title === BADGE_LABELS.nodeBreakerNo1 && b.tier === 'gold')).toBe(true);

    // 克里斯汀拿博学者 No.1 + 治愈者 No.1 + 火力 No.2 银表彰保底
    const u2 = byId.get('u2')!;
    expect(u2.allBadges.some((b) => b.title === BADGE_LABELS.scholarNo1 && b.tier === 'gold')).toBe(true);
    expect(u2.allBadges.some((b) => b.title === BADGE_LABELS.dmgNo2 && b.tier === 'silver')).toBe(true);

    // 比尔拿铁壁防线 No.1 + 疾风步履 No.1 + 厄运缠身彩蛋
    const u3 = byId.get('u3')!;
    expect(u3.allBadges.some((b) => b.title === BADGE_LABELS.armorNo1 && b.tier === 'silver')).toBe(true);
    expect(u3.allBadges.some((b) => b.title === BADGE_LABELS.fumbleKing && b.tier === 'fun')).toBe(true);

    const md = formatCombatReportMarkdown({ reports, round: 4, tier: 'boss' });
    expect(md).toContain('全队总伤害 **48**');
    expect(md).toContain('破节点 2');
    expect(md).toContain('知识解析 3');
  });
});
