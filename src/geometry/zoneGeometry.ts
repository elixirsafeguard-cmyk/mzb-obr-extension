import { isCurve, isImage, isShape, type Item } from '@owlbear-rodeo/sdk';
import type { EnvTagMetadata } from '../types/metadata';
import type { WorldPoint } from './gridMath';

function transformLocalPoint(
  pt: WorldPoint,
  origin: WorldPoint,
  rotationDeg: number,
  scale: { x: number; y: number }
): WorldPoint {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = pt.x * scale.x;
  const ly = pt.y * scale.y;
  return {
    x: origin.x + lx * cos - ly * sin,
    y: origin.y + lx * sin + ly * cos,
  };
}

function inverseRotatePoint(pt: WorldPoint, origin: WorldPoint, rotationDeg: number): WorldPoint {
  const rad = (-rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - origin.x;
  const dy = pt.y - origin.y;
  return {
    x: dx * cos - dy * sin,
    y: dx * sin + dy * cos,
  };
}

/** 射线法判定点是否在多边形内部（含边上容差） */
export function isPointInPolygon(pt: WorldPoint, polygon: WorldPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getCurveWorldPolygon(item: Item): WorldPoint[] | null {
  if (!isCurve(item) || item.points.length < 3) return null;
  const origin = item.position;
  const rot = item.rotation ?? 0;
  const scale = item.scale ?? { x: 1, y: 1 };
  return item.points.map((p) => transformLocalPoint(p, origin, rot, scale));
}

export function getItemWorldBounds(
  item: Item,
  dpi: number
): { minX: number; maxX: number; minY: number; maxY: number } {
  const safeDpi = Math.max(10, dpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  const rot = item.rotation ?? 0;

  if (isCurve(item) && item.points.length >= 2) {
    const origin = item.position;
    const scale = item.scale ?? { x: 1, y: 1 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of item.points) {
      const wp = transformLocalPoint(p, origin, rot, scale);
      if (wp.x < minX) minX = wp.x;
      if (wp.x > maxX) maxX = wp.x;
      if (wp.y < minY) minY = wp.y;
      if (wp.y > maxY) maxY = wp.y;
    }
    return { minX, maxX, minY, maxY };
  }

  if (isShape(item)) {
    const wPx = Math.abs(item.width * sx);
    const hPx = Math.abs(item.height * sy);
    if (item.shapeType === 'CIRCLE') {
      const rx = wPx / 2;
      const ry = hPx / 2;
      const rMax = Math.max(rx, ry);
      if (Math.abs(rot) > 1e-3) {
        return {
          minX: item.position.x - rMax,
          maxX: item.position.x + rMax,
          minY: item.position.y - rMax,
          maxY: item.position.y + rMax,
        };
      }
      return {
        minX: item.position.x - rx,
        maxX: item.position.x + rx,
        minY: item.position.y - ry,
        maxY: item.position.y + ry,
      };
    }

    const scale = item.scale ?? { x: 1, y: 1 };
    const localCorners: WorldPoint[] =
      item.shapeType === 'RECTANGLE'
        ? [
            { x: 0, y: 0 },
            { x: item.width, y: 0 },
            { x: item.width, y: item.height },
            { x: 0, y: item.height },
          ]
        : [
            { x: -item.width / 2, y: -item.height / 2 },
            { x: item.width / 2, y: -item.height / 2 },
            { x: item.width / 2, y: item.height / 2 },
            { x: -item.width / 2, y: item.height / 2 },
          ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of localCorners) {
      const wp = transformLocalPoint(c, item.position, rot, scale);
      if (wp.x < minX) minX = wp.x;
      if (wp.x > maxX) maxX = wp.x;
      if (wp.y < minY) minY = wp.y;
      if (wp.y > maxY) maxY = wp.y;
    }
    return { minX, maxX, minY, maxY };
  }

  if (isImage(item) && item.image?.width && item.image?.height && item.grid?.dpi) {
    const unitX = (safeDpi / item.grid.dpi) * sx;
    const unitY = (safeDpi / item.grid.dpi) * sy;
    const wPx = item.image.width * unitX;
    const hPx = item.image.height * unitY;
    const offX = (item.grid.offset?.x ?? item.image.width / 2) * unitX;
    const offY = (item.grid.offset?.y ?? item.image.height / 2) * unitY;
    const minX = item.position.x - offX;
    const minY = item.position.y - offY;
    return { minX, maxX: minX + wPx, minY, maxY: minY + hPx };
  }

  return {
    minX: item.position.x - (safeDpi * sx) / 2,
    maxX: item.position.x + (safeDpi * sx) / 2,
    minY: item.position.y - (safeDpi * sy) / 2,
    maxY: item.position.y + (safeDpi * sy) / 2,
  };
}

/**
 * 精确判定世界坐标点 pt 是否落在任意区域物件内部：
 * - CURVE（OBR Polygon/Marker 自由多边形）：标准射线法 Point-in-Polygon
 * - CIRCLE：椭圆方程精确判定（支持旋转）
 * - RECTANGLE / 旋转矩形：逆旋转至局部坐标系精确判定
 * - IMAGE / 默认：包围盒判定
 */
export function isPointInZoneGeometry(pt: WorldPoint, item: Item, dpi: number): boolean {
  const safeDpi = Math.max(10, dpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  const rot = item.rotation ?? 0;

  if (isCurve(item) && item.points.length >= 3) {
    const poly = getCurveWorldPolygon(item);
    return poly ? isPointInPolygon(pt, poly) : false;
  }

  if (isShape(item)) {
    const wPx = Math.abs(item.width * sx);
    const hPx = Math.abs(item.height * sy);
    if (wPx <= 1e-4 || hPx <= 1e-4) return false;

    const local = Math.abs(rot) > 1e-3 ? inverseRotatePoint(pt, item.position, rot) : {
      x: pt.x - item.position.x,
      y: pt.y - item.position.y,
    };

    if (item.shapeType === 'CIRCLE') {
      const rx = wPx / 2;
      const ry = hPx / 2;
      const nx = local.x / rx;
      const ny = local.y / ry;
      return nx * nx + ny * ny <= 1.0001;
    }

    if (item.shapeType === 'RECTANGLE') {
      const minLx = (item.scale?.x ?? 1) >= 0 ? 0 : -wPx;
      const minLy = (item.scale?.y ?? 1) >= 0 ? 0 : -hPx;
      return (
        local.x >= minLx &&
        local.x <= minLx + wPx &&
        local.y >= minLy &&
        local.y <= minLy + hPx
      );
    }

    return (
      local.x >= -wPx / 2 &&
      local.x <= wPx / 2 &&
      local.y >= -hPx / 2 &&
      local.y <= hPx / 2
    );
  }

  const b = getItemWorldBounds(item, safeDpi);
  return pt.x >= b.minX && pt.x <= b.maxX && pt.y >= b.minY && pt.y <= b.maxY;
}

/** 判定单个单位在踩中的狭窄区域集合中，是否因体型 SIZ 或室内拥挤触发狭窄受限 / 极度拥挤 */
export function evaluateSqueezeForUnit(
  hitTags: Array<{ id: string; tag: EnvTagMetadata }>,
  unitSiz: number,
  crowdCountByZoneId?: ReadonlyMap<string, number>
): { inHalf: boolean; inTight: boolean } {
  let inHalf = false;
  let inTight = false;

  for (const { id, tag } of hitTags) {
    const minSiz =
      typeof tag.squeezeMinSiz === 'number' && tag.squeezeMinSiz > 0 ? tag.squeezeMinSiz : 0;
    const tightMinSiz =
      typeof tag.squeezeTightMinSiz === 'number' && tag.squeezeTightMinSiz > 0
        ? tag.squeezeTightMinSiz
        : 0;
    const crowdLimit =
      typeof tag.squeezeCrowdLimit === 'number' && tag.squeezeCrowdLimit > 0
        ? tag.squeezeCrowdLimit
        : 0;

    if (tag.terrainKind === 'squeeze_tight') {
      if (minSiz === 0 || unitSiz >= minSiz) {
        inTight = true;
      }
      continue;
    }

    if (tag.terrainKind === 'squeeze_half') {
      if (tightMinSiz > 0 && unitSiz >= tightMinSiz) {
        inTight = true;
        continue;
      }
      if (minSiz === 0 || unitSiz >= minSiz) {
        const crowd = crowdCountByZoneId?.get(id) ?? 0;
        const crowdUpgradeSiz = Math.max(minSiz, 80);
        if (crowdLimit > 0 && crowd > crowdLimit && unitSiz >= crowdUpgradeSiz) {
          inTight = true;
        } else {
          inHalf = true;
        }
      }
    }
  }

  // 极度拥挤自动覆盖狭窄受限，避免同一角色同时叠加两个挤行图标与双重减速
  if (inTight) {
    inHalf = false;
  }
  return { inHalf, inTight };
}

/** 沿击退/推撞步进路径（含中点采样）查找首个命中的单向高空坠落边缘区，防止推 2 格直接跨过 1 格宽坠落缘 */
export function findFirstFallZoneOnStepPath(
  startPos: WorldPoint,
  stepPositions: WorldPoint[],
  fallZones: Array<{ item: Item; tag: EnvTagMetadata }>,
  dpi: number
): { stepIndex: number; pos: WorldPoint; item: Item; tag: EnvTagMetadata } | null {
  if (fallZones.length === 0 || stepPositions.length === 0) return null;
  let prev = startPos;
  for (let i = 0; i < stepPositions.length; i += 1) {
    const cur = stepPositions[i];
    const mid: WorldPoint = { x: (prev.x + cur.x) / 2, y: (prev.y + cur.y) / 2 };
    for (const pt of [mid, cur]) {
      for (const z of fallZones) {
        if (isPointInZoneGeometry(pt, z.item, dpi)) {
          return { stepIndex: i, pos: cur, item: z.item, tag: z.tag };
        }
      }
    }
    prev = cur;
  }
  return null;
}
