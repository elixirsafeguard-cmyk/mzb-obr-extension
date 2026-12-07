export interface ConfusionOutcome {
  roll: number;
  code: 'babble' | 'self_harm' | 'smash_prop' | 'attack_nearest';
  title: string;
  detail: string;
}

/** 附录：困惑状态回合初 d% 强制行动表 */
export function resolveConfusionTable(d100: number): ConfusionOutcome {
  const r = Math.max(1, Math.min(100, Math.floor(d100)));
  if (r <= 25) {
    return {
      roll: r,
      code: 'babble',
      title: '原地胡言乱语',
      detail: '本轮原地胡言乱语并空过行动（不可主动移动或攻击）',
    };
  }
  if (r <= 50) {
    return {
      roll: r,
      code: 'self_harm',
      title: '自伤或剧烈干呕',
      detail: '使用手中物品自伤或陷入剧烈干呕（KP 裁定 1d3 自伤或空过）',
    };
  }
  if (r <= 75) {
    return {
      roll: r,
      code: 'smash_prop',
      title: '砸毁照明或场地道具',
      detail: '优先砸毁身边的照明工具或彩色场地交互道具',
    };
  }
  return {
    roll: r,
    code: 'attack_nearest',
    title: '冲向最近生物乱打',
    detail: '冲向距离最近的生物（不分敌我）发动徒手或推撞乱打',
  };
}

export interface KnockbackCollisionSpec {
  kind: 'wall_short' | 'wall_heavy' | 'creature' | 'cliff';
  damageExpr: string;
  extraStatus?: 'dazed' | 'prone';
  extraStatusRounds?: number;
  label: string;
}

/** 第二/三章：推撞/击退地形碰撞规则 */
export function getKnockbackCollisionSpec(
  kind: KnockbackCollisionSpec['kind']
): KnockbackCollisionSpec {
  switch (kind) {
    case 'wall_short':
      return {
        kind,
        damageExpr: '1d4',
        label: '推撞撞墙',
      };
    case 'wall_heavy':
      return {
        kind,
        damageExpr: '1d6',
        extraStatus: 'dazed',
        extraStatusRounds: 1,
        label: '余格撞墙（猛烈碰撞）',
      };
    case 'creature':
      return {
        kind,
        damageExpr: '1d3',
        label: '推撞互撞（双方各受钝击）',
      };
    case 'cliff':
      return {
        kind,
        damageExpr: '1d6',
        extraStatus: 'prone',
        label: '推落高台坠落',
      };
  }
}

/** 第二/六章：顺路牵引免费跟进格数计算 */
export function computePullAlongGrids(params: {
  allyHalfSpeed: number;
  partnerTier?: 0 | 1 | 2 | 3;
  hasInterchange?: boolean;
}): number {
  const half = Math.max(1, Math.floor(params.allyHalfSpeed));
  if ((params.partnerTier ?? 0) >= 3 && params.hasInterchange) {
    return half;
  }
  if ((params.partnerTier ?? 0) >= 1) {
    return 3;
  }
  return 2;
}
