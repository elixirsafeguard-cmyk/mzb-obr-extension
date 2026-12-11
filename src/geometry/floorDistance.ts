import type { WorldPoint } from './gridMath';

export interface SceneFloorZone {
  id: string;
  name: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** 推断楼层序号（0=地面/后院，1=1F/树屋1层，2=2F，3=3F，-1=地下） */
  floorLevel: number;
  /** 相对地面的估算垂直高度（尺，1层默认按 10 尺估算） */
  elevationFeet: number;
}

export interface SceneFloorLink {
  fromPos: WorldPoint;
  toPos: WorldPoint;
  /** 若由坠落区定义，提供精确垂直落差（尺） */
  heightFeet?: number;
  kind: 'portal' | 'fall_zone';
}

export interface CrossFloorAssessment {
  isCrossFloor: boolean;
  attackerFloorName?: string;
  targetFloorName?: string;
  attackerElevationFeet: number;
  targetElevationFeet: number;
  /** 基于锚点对齐或楼层高度推算的真实 3D 空间距离（格） */
  estimatedDistanceGrids: number;
  /** 水平投影格距（若有锚点对齐则精确，否则为估算） */
  horizontalGrids: number;
  /** 垂直高度差（格，每格 5 尺） */
  verticalGrids: number;
  /** 射手位于更高楼层（高打低，远程可享 +1 奖励骰） */
  isHighToLow: boolean;
  /** 是否通过传送门/坠落区锚点精确对齐 */
  alignedByAnchor: boolean;
}

/** 从地图名称自动推断楼层等级与估算高度（尺） */
export function inferFloorLevelFromName(name: string): { floorLevel: number; elevationFeet: number } {
  const n = name.trim();
  if (/地下|负一|B1|basement|cellar/i.test(n)) {
    return { floorLevel: -1, elevationFeet: -10 };
  }
  const fMatch = n.match(/(?:^|[^a-zA-Z0-9])([1-9])\s*[fF](?:$|[^a-zA-Z0-9])/);
  if (fMatch) {
    const lv = Number(fMatch[1]);
    // 树屋/建筑 1F 若与地面后院并存，1F 高度约 5~10 尺，2F 约 15 尺，3F 约 25 尺
    const isTreehouse = /树屋|tree\s*house/i.test(n);
    if (isTreehouse) {
      return { floorLevel: lv, elevationFeet: lv === 1 ? 10 : lv === 2 ? 20 : lv * 10 };
    }
    return { floorLevel: lv, elevationFeet: Math.max(0, (lv - 1) * 10) };
  }
  const cnMatch = n.match(/([一二三四五六七八九1-9])\s*[楼层]/);
  if (cnMatch) {
    const mapCn: Record<string, number> = {
      一: 1,
      二: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      七: 7,
      八: 8,
      九: 9,
    };
    const lv = mapCn[cnMatch[1]] ?? Number(cnMatch[1]) ?? 1;
    const isTreehouse = /树屋|tree\s*house/i.test(n);
    if (isTreehouse) {
      return { floorLevel: lv, elevationFeet: lv * 10 };
    }
    return { floorLevel: lv, elevationFeet: Math.max(0, (lv - 1) * 10) };
  }
  if (/屋顶|天台|楼顶|阁楼|roof|attic/i.test(n)) {
    return { floorLevel: 3, elevationFeet: 25 };
  }
  return { floorLevel: 0, elevationFeet: 0 };
}

export function findFloorZoneForPoint(
  pt: WorldPoint,
  zones: SceneFloorZone[] | undefined,
  padPx = 20
): SceneFloorZone | undefined {
  if (!zones || zones.length === 0) return undefined;
  // 若有重叠地图块，优先匹配面积更小（更精确）的地图板块
  const matched = zones.filter(
    (z) =>
      pt.x >= z.minX - padPx &&
      pt.x <= z.maxX + padPx &&
      pt.y >= z.minY - padPx &&
      pt.y <= z.maxY + padPx
  );
  if (matched.length === 0) return undefined;
  matched.sort(
    (a, b) =>
      (a.maxX - a.minX) * (a.maxY - a.minY) - (b.maxX - b.minX) * (b.maxY - b.minY)
  );
  return matched[0];
}

interface FloorEdge {
  fromZoneId: string;
  toZoneId: string;
  /** 将 fromZone 坐标映射到 toZone 的位移量 (toPos - fromPos) */
  dx: number;
  dy: number;
  /** 从 from 到 to 的高度变化（ft，向上为正，向下为负） */
  dzFeet: number;
}

function buildFloorGraphEdges(
  zones: SceneFloorZone[],
  links: SceneFloorLink[]
): FloorEdge[] {
  const edges: FloorEdge[] = [];
  for (const lk of links) {
    const zFrom = findFloorZoneForPoint(lk.fromPos, zones);
    const zTo = findFloorZoneForPoint(lk.toPos, zones);
    if (!zFrom || !zTo || zFrom.id === zTo.id) continue;
    const dx = lk.toPos.x - lk.fromPos.x;
    const dy = lk.toPos.y - lk.fromPos.y;
    const dzFeet =
      typeof lk.heightFeet === 'number' && lk.heightFeet > 0
        ? -lk.heightFeet
        : zTo.elevationFeet - zFrom.elevationFeet;
    edges.push({ fromZoneId: zFrom.id, toZoneId: zTo.id, dx, dy, dzFeet });
    edges.push({ fromZoneId: zTo.id, toZoneId: zFrom.id, dx: -dx, dy: -dy, dzFeet: -dzFeet });
  }
  return edges;
}

/** 使用 BFS 在传送门/坠落区图上查找两张楼层地图的精确投影偏移与高度差 */
function resolveZoneTransform(
  fromZoneId: string,
  toZoneId: string,
  edges: FloorEdge[]
): { dx: number; dy: number; dzFeet: number } | null {
  if (fromZoneId === toZoneId) return { dx: 0, dy: 0, dzFeet: 0 };
  const visited = new Set<string>([fromZoneId]);
  const queue: Array<{ zoneId: string; dx: number; dy: number; dzFeet: number }> = [
    { zoneId: fromZoneId, dx: 0, dy: 0, dzFeet: 0 },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.fromZoneId !== cur.zoneId || visited.has(e.toZoneId)) continue;
      const next = {
        zoneId: e.toZoneId,
        dx: cur.dx + e.dx,
        dy: cur.dy + e.dy,
        dzFeet: cur.dzFeet + e.dzFeet,
      };
      if (e.toZoneId === toZoneId) {
        return { dx: next.dx, dy: next.dy, dzFeet: next.dzFeet };
      }
      visited.add(e.toZoneId);
      queue.push(next);
    }
  }
  return null;
}

/** 评估两点是否处于平铺多楼层地图的不同楼层，并推算真实 3D 空间格距与高打低关系 */
export function assessCrossFloorShot(params: {
  attackerPos: WorldPoint;
  targetPos: WorldPoint;
  dpi: number;
  floorZones?: SceneFloorZone[];
  floorLinks?: SceneFloorLink[];
}): CrossFloorAssessment | null {
  const { attackerPos, targetPos, dpi, floorZones, floorLinks } = params;
  if (!floorZones || floorZones.length < 2) return null;

  const safeDpi = Math.max(10, dpi);
  const zA = findFloorZoneForPoint(attackerPos, floorZones);
  const zB = findFloorZoneForPoint(targetPos, floorZones);
  if (!zA || !zB || zA.id === zB.id) return null;

  const edges = buildFloorGraphEdges(floorZones, floorLinks ?? []);
  const transform = resolveZoneTransform(zA.id, zB.id, edges);

  if (transform) {
    const projectedAttackerX = attackerPos.x + transform.dx;
    const projectedAttackerY = attackerPos.y + transform.dy;
    const horizPx = Math.hypot(projectedAttackerX - targetPos.x, projectedAttackerY - targetPos.y);
    const horizontalGrids = Math.max(0, Math.round((horizPx / safeDpi) * 10) / 10);
    const verticalFeet = Math.abs(transform.dzFeet);
    const verticalGrids = Math.max(0, Math.round((verticalFeet / 5) * 10) / 10);
    const dist3d = Math.max(1, Math.round(Math.hypot(horizontalGrids, verticalGrids)));
    const isHighToLow = transform.dzFeet < -1 || zA.elevationFeet > zB.elevationFeet;
    return {
      isCrossFloor: true,
      attackerFloorName: zA.name,
      targetFloorName: zB.name,
      attackerElevationFeet: zA.elevationFeet,
      targetElevationFeet: zB.elevationFeet,
      estimatedDistanceGrids: dist3d,
      horizontalGrids: Math.round(horizontalGrids),
      verticalGrids: Math.round(verticalGrids),
      isHighToLow,
      alignedByAnchor: true,
    };
  }

  // 无传送门/坠落区锚点对齐时，按两张图各自的相对高度差做保守立体估算（仍可手动微调）
  const elevDiffFt = Math.abs(zA.elevationFeet - zB.elevationFeet) || 10;
  const verticalGrids = Math.max(2, Math.round(elevDiffFt / 5));
  const horizontalGrids = 2;
  const estimatedDistanceGrids = Math.max(2, Math.round(Math.hypot(horizontalGrids, verticalGrids)));
  return {
    isCrossFloor: true,
    attackerFloorName: zA.name,
    targetFloorName: zB.name,
    attackerElevationFeet: zA.elevationFeet,
    targetElevationFeet: zB.elevationFeet,
    estimatedDistanceGrids,
    horizontalGrids,
    verticalGrids,
    isHighToLow: zA.elevationFeet > zB.elevationFeet,
    alignedByAnchor: false,
  };
}
