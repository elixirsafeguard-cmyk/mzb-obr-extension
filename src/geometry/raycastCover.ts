import type { CoverLevel } from '../types/rules';
import {
  tokenGridDistance,
  type GridCell,
  type TokenGeo,
  type WorldPoint,
} from './gridMath';
import type { WallSegment } from './parasiticAdapter';

const EPS = 1e-6;

export const COVER_RANK: Record<CoverLevel, number> = {
  none: 0,
  soft: 1,
  normal: 2,
  improved: 3,
  total: 4,
};

export function coverLevelLabel(level: CoverLevel): string {
  switch (level) {
    case 'none':
      return '无掩蔽';
    case 'soft':
      return '软掩蔽(+1 惩罚骰)';
    case 'normal':
      return '普通掩蔽(+1 惩罚骰，免借机)';
    case 'improved':
      return '强化掩蔽(+2 惩罚骰，免借机)';
    case 'total':
      return '全掩蔽(不可直接瞄准)';
  }
}

export function pointToSegmentDistance(pt: WorldPoint, wall: WallSegment): number {
  const vx = wall.bx - wall.ax;
  const vy = wall.by - wall.ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= EPS) return Math.hypot(pt.x - wall.ax, pt.y - wall.ay);
  const t = Math.max(0, Math.min(1, ((pt.x - wall.ax) * vx + (pt.y - wall.ay) * vy) / lenSq));
  const px = wall.ax + t * vx;
  const py = wall.ay + t * vy;
  return Math.hypot(pt.x - px, pt.y - py);
}

/** 判定射线 AB 是否被墙体线段 wall 阻断（排除端点微小擦角误差） */
export function segmentIntersectsWall(
  a: WorldPoint,
  b: WorldPoint,
  wall: WallSegment
): boolean {
  const rdx = b.x - a.x;
  const rdy = b.y - a.y;
  const wdx = wall.bx - wall.ax;
  const wdy = wall.by - wall.ay;

  const denom = rdx * wdy - rdy * wdx;
  if (Math.abs(denom) <= EPS) {
    return false;
  }

  const qpx = wall.ax - a.x;
  const qpy = wall.ay - a.y;
  const t = (qpx * wdy - qpy * wdx) / denom;
  const u = (qpx * rdy - qpy * rdx) / denom;

  return t > 1e-4 && t < 1 - 1e-4 && u >= -1e-4 && u <= 1 + 1e-4;
}

function getInsetCellCorners(cell: GridCell, dpi: number): WorldPoint[] {
  const inset = dpi * 0.04;
  const x0 = cell.x * dpi + inset;
  const x1 = (cell.x + 1) * dpi - inset;
  const y0 = cell.y * dpi + inset;
  const y1 = (cell.y + 1) * dpi - inset;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x0, y: y1 },
    { x: x1, y: y1 },
  ];
}

function getInsetTokenBoxCorners(token: TokenGeo, dpi: number): WorldPoint[] {
  const half = (token.visualSpanGrids * dpi) / 2;
  const inset = Math.min(half * 0.12, dpi * 0.05);
  return [
    { x: token.position.x - half + inset, y: token.position.y - half + inset },
    { x: token.position.x + half - inset, y: token.position.y - half + inset },
    { x: token.position.x - half + inset, y: token.position.y + half - inset },
    { x: token.position.x + half - inset, y: token.position.y + half - inset },
  ];
}

function isLowWallIgnored(
  wall: WallSegment,
  attacker: TokenGeo,
  target: TokenGeo,
  dpi: number
): { ignored: boolean; reason?: string } {
  if (wall.kind !== 'low_wall') return { ignored: false };

  // 规则书 p.24：高台向平地攻击无视地面低矮掩体
  if (attacker.state.onHighGround && !target.state.onHighGround) {
    return { ignored: true, reason: '高台无视地面矮墙' };
  }

  const distTarget = pointToSegmentDistance(target.position, wall);
  const distAttacker = pointToSegmentDistance(attacker.position, wall);

  // 规则书 p.26：矮墙仅对周围 30 尺(6 格)内的目标有效
  if (distTarget > 6 * dpi + dpi * 0.15) {
    return { ignored: true, reason: '目标距矮墙超 6 格' };
  }

  // 规则书 p.26：攻方距矮墙更近时无视矮墙掩蔽
  if (distAttacker + dpi * 0.08 < distTarget) {
    return { ignored: true, reason: '攻方紧贴矮墙(近者无视)' };
  }

  return { ignored: false };
}

export interface WallCoverResult {
  level: CoverLevel;
  blockedRays: number;
  totalRays: number;
  ignoredLowWallReasons: string[];
  reasons: string[];
}

/**
 * 评估墙体/门/矮墙提供的实体掩蔽等级：
 * - 远程/触及：从己方任一格的一角连向目标任一格的四角，取对攻方最有利的角（最小遮挡）
 * - 邻接近战：检测中心与四角连线是否被墙体/门/矮墙阻隔
 */
export function evaluateWallCover(
  attacker: TokenGeo,
  target: TokenGeo,
  walls: WallSegment[],
  dpi: number
): WallCoverResult {
  const blockingWalls = walls.filter((w) => w.kind !== 'door_open');
  if (blockingWalls.length === 0) {
    return {
      level: 'none',
      blockedRays: 0,
      totalRays: 4,
      ignoredLowWallReasons: [],
      reasons: [],
    };
  }

  const distGrids = tokenGridDistance(attacker, target);
  const ignoredReasons = new Set<string>();

  const activeWallsForPair = blockingWalls.filter((w) => {
    const check = isLowWallIgnored(w, attacker, target, dpi);
    if (check.ignored) {
      if (check.reason) ignoredReasons.add(check.reason);
      return false;
    }
    return true;
  });

  if (activeWallsForPair.length === 0) {
    return {
      level: 'none',
      blockedRays: 0,
      totalRays: 4,
      ignoredLowWallReasons: Array.from(ignoredReasons),
      reasons: Array.from(ignoredReasons),
    };
  }

  // 邻接近战掩蔽判定（规则书 p.26）
  if (distGrids <= 1) {
    let centerHitSolid = false;
    let centerHitLow = false;
    for (const w of activeWallsForPair) {
      if (segmentIntersectsWall(attacker.position, target.position, w)) {
        if (w.kind === 'low_wall') centerHitLow = true;
        else centerHitSolid = true;
      }
    }
    if (centerHitSolid) {
      return {
        level: 'total',
        blockedRays: 4,
        totalRays: 4,
        ignoredLowWallReasons: Array.from(ignoredReasons),
        reasons: ['邻接间隔实心墙/关闭门：全掩蔽(不可直接瞄准)'],
      };
    }
    if (centerHitLow) {
      return {
        level: 'normal',
        blockedRays: 2,
        totalRays: 4,
        ignoredLowWallReasons: Array.from(ignoredReasons),
        reasons: ['隔矮墙/窗框近战：普通掩蔽(+1 惩罚骰)'],
      };
    }

    const aCorners = getInsetTokenBoxCorners(attacker, dpi);
    const tCorners = getInsetTokenBoxCorners(target, dpi);
    let blockedPairLines = 0;
    for (const ac of aCorners) {
      for (const tc of tCorners) {
        if (activeWallsForPair.some((w) => segmentIntersectsWall(ac, tc, w))) {
          blockedPairLines += 1;
          break;
        }
      }
    }
    if (blockedPairLines > 0) {
      return {
        level: 'normal',
        blockedRays: Math.min(3, blockedPairLines),
        totalRays: 4,
        ignoredLowWallReasons: Array.from(ignoredReasons),
        reasons: ['邻接近战经过墙角/门框阻隔：普通掩蔽(+1 惩罚骰)'],
      };
    }
    return {
      level: 'none',
      blockedRays: 0,
      totalRays: 4,
      ignoredLowWallReasons: Array.from(ignoredReasons),
      reasons: [],
    };
  }

  // 远程 / 长柄触及：己方一角连目标四角（大型生物取己方任一格与目标任一格的最优解）
  const attackerCornerSets: WorldPoint[][] =
    attacker.sizeGrids > 1 && attacker.cells.length <= 9
      ? attacker.cells.map((c) => getInsetCellCorners(c, dpi))
      : [getInsetTokenBoxCorners(attacker, dpi)];

  const targetCornerSets: WorldPoint[][] =
    target.sizeGrids > 1 && target.cells.length <= 9
      ? target.cells.map((c) => getInsetCellCorners(c, dpi))
      : [getInsetTokenBoxCorners(target, dpi)];

  let bestLevel: CoverLevel = 'total';
  let bestBlocked = 4;
  let bestReasons: string[] = [];

  for (const aSet of attackerCornerSets) {
    for (const sc of aSet) {
      for (const tSet of targetCornerSets) {
        let blockedCount = 0;
        let hitOnlyLowWalls = true;
        let overrideLevel: CoverLevel | undefined;

        for (const ec of tSet) {
          let rayBlocked = false;
          for (const w of activeWallsForPair) {
            if (segmentIntersectsWall(sc, ec, w)) {
              rayBlocked = true;
              if (w.kind !== 'low_wall') {
                hitOnlyLowWalls = false;
              }
              if (
                w.coverOverride &&
                (!overrideLevel || COVER_RANK[w.coverOverride] > COVER_RANK[overrideLevel])
              ) {
                overrideLevel = w.coverOverride;
              }
            }
          }
          if (rayBlocked) {
            blockedCount += 1;
          }
        }

        let level: CoverLevel = 'none';
        if (blockedCount === 0) {
          level = 'none';
        } else if (overrideLevel) {
          level = overrideLevel;
        } else if (blockedCount >= 4) {
          // 纯半人高矮墙不提供完全无法选中的全掩蔽，封顶强化掩蔽
          level = hitOnlyLowWalls ? 'improved' : 'total';
        } else if (blockedCount === 3) {
          level = hitOnlyLowWalls ? 'normal' : 'improved';
        } else {
          level = 'normal';
        }

        if (
          COVER_RANK[level] < COVER_RANK[bestLevel] ||
          (COVER_RANK[level] === COVER_RANK[bestLevel] && blockedCount < bestBlocked)
        ) {
          bestLevel = level;
          bestBlocked = blockedCount;
          if (level === 'none') {
            bestReasons = [];
          } else {
            const wallDesc = hitOnlyLowWalls ? '矮墙' : '实墙/关闭门';
            bestReasons = [
              `四角射线 ${blockedCount}/4 被${wallDesc}阻断：${coverLevelLabel(level)}`,
            ];
          }
        }

        if (bestLevel === 'none') {
          return {
            level: 'none',
            blockedRays: 0,
            totalRays: 4,
            ignoredLowWallReasons: Array.from(ignoredReasons),
            reasons: Array.from(ignoredReasons),
          };
        }
      }
    }
  }

  return {
    level: bestLevel,
    blockedRays: bestBlocked,
    totalRays: 4,
    ignoredLowWallReasons: Array.from(ignoredReasons),
    reasons: [...bestReasons, ...Array.from(ignoredReasons)],
  };
}