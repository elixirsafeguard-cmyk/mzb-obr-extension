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
  /** 2D 轴向仿射变换：x' = sx * x + tx, y' = sy * y + ty（支持纯平移与水平/垂直镜像翻转） */
  sx: 1 | -1;
  sy: 1 | -1;
  tx: number;
  ty: number;
  /** 从 from 到 to 的高度变化（ft，向上为正，向下为负） */
  dzFeet: number;
}

function zoneGridPoint(
  zone: SceneFloorZone,
  refCols: number,
  refRows: number,
  gx: number,
  gy: number
): WorldPoint {
  const cw = (zone.maxX - zone.minX) / Math.max(1, refCols);
  const ch = (zone.maxY - zone.minY) / Math.max(1, refRows);
  return {
    x: zone.minX + gx * cw,
    y: zone.minY + gy * ch,
  };
}

function makeAffinePairEdges(params: {
  fromZoneId: string;
  toZoneId: string;
  fromAnchor: WorldPoint;
  toAnchor: WorldPoint;
  sx: 1 | -1;
  sy: 1 | -1;
  dzFeet: number;
}): [FloorEdge, FloorEdge] {
  const { fromZoneId, toZoneId, fromAnchor, toAnchor, sx, sy, dzFeet } = params;
  // toAnchor.x = sx * fromAnchor.x + tx => tx = toAnchor.x - sx * fromAnchor.x
  const tx = toAnchor.x - sx * fromAnchor.x;
  const ty = toAnchor.y - sy * fromAnchor.y;
  // 逆变换：x = sx * x' - sx * tx（因 1 / sx === sx）
  const invTx = -sx * tx;
  const invTy = -sy * ty;
  return [
    { fromZoneId, toZoneId, sx, sy, tx, ty, dzFeet },
    { fromZoneId: toZoneId, toZoneId: fromZoneId, sx, sy, tx: invTx, ty: invTy, dzFeet: -dzFeet },
  ];
}

const NIGHT_FLOOR_NAME_RE = /\bnight\b|夜晚|夜版|黑夜|夜间/i;
const TREEHOUSE_NAME_RE = /树屋|tree\s*house/i;
const YARD_NAME_RE = /laura\s*house|后院|院子|yard|ground/i;

function scoreYardCandidate(z: SceneFloorZone): number {
  let s = 0;
  if (!NIGHT_FLOOR_NAME_RE.test(z.name)) s += 100;
  if (/\bday\b|白天/i.test(z.name)) s += 50;
  if (/laura\s*house|后院|院子/i.test(z.name)) s += 30;
  // 院子大地图面积远大于室内小图
  const area = (z.maxX - z.minX) * (z.maxY - z.minY);
  s += Math.min(20, Math.log10(Math.max(10, area)));
  return s;
}

function scoreTreehouseCandidate(z: SceneFloorZone): number {
  let s = 0;
  if (!NIGHT_FLOOR_NAME_RE.test(z.name)) s += 100;
  if (/\bday\b|白天/i.test(z.name)) s += 30;
  return s;
}

function pickBestZone(list: SceneFloorZone[], scorer: (z: SceneFloorZone) => number): SceneFloorZone | undefined {
  if (list.length === 0) return undefined;
  return [...list].sort((a, b) => scorer(b) - scorer(a))[0];
}

function buildPresetTreehouseMirrorEdges(zones: SceneFloorZone[]): FloorEdge[] {
  const yardZone = pickBestZone(
    zones.filter((z) => YARD_NAME_RE.test(z.name) && z.floorLevel === 0),
    scoreYardCandidate
  );
  const f1Zone = pickBestZone(
    zones.filter((z) => TREEHOUSE_NAME_RE.test(z.name) && z.floorLevel === 1),
    scoreTreehouseCandidate
  );
  const f2Zone = pickBestZone(
    zones.filter((z) => TREEHOUSE_NAME_RE.test(z.name) && z.floorLevel === 2),
    scoreTreehouseCandidate
  );
  const f3Zone = pickBestZone(
    zones.filter((z) => TREEHOUSE_NAME_RE.test(z.name) && z.floorLevel === 3),
    scoreTreehouseCandidate
  );

  const edges: FloorEdge[] = [];

  // 1. 树屋 1F ↔ 后院地面：同向不镜像，以中央大树心为精确锚点（1F 16×14: (4.95, 9.9) ↔ 后院 44×34: (21.5, 8.1)）
  if (f1Zone && yardZone) {
    const a1f = zoneGridPoint(f1Zone, 16, 14, 4.95, 9.9);
    const aYard = zoneGridPoint(yardZone, 44, 34, 21.5, 8.1);
    edges.push(
      ...makeAffinePairEdges({
        fromZoneId: f1Zone.id,
        toZoneId: yardZone.id,
        fromAnchor: a1f,
        toAnchor: aYard,
        sx: 1,
        sy: 1,
        dzFeet: -10,
      })
    );
  }

  // 2. 树屋 2F ↔ 树屋 1F：水平左右镜像 (sx = -1, sy = +1)，精确以 2F 滑轮水桶 (5.6, 11.1) ↔ 1F 吊绳水桶 (13.7, 10.6) 对齐
  if (f2Zone && f1Zone) {
    const bucket2f = zoneGridPoint(f2Zone, 16, 14, 5.6, 11.1);
    const bucket1f = zoneGridPoint(f1Zone, 16, 14, 13.7, 10.6);
    edges.push(
      ...makeAffinePairEdges({
        fromZoneId: f2Zone.id,
        toZoneId: f1Zone.id,
        fromAnchor: bucket2f,
        toAnchor: bucket1f,
        sx: -1,
        sy: 1,
        dzFeet: -10,
      })
    );
  } else if (f2Zone && yardZone) {
    // 若场景未放置 1F，仍按 2F 水桶镜像直连后院对应点 (30.25, 8.8)
    const bucket2f = zoneGridPoint(f2Zone, 16, 14, 5.6, 11.1);
    const bucketYard = zoneGridPoint(yardZone, 44, 34, 30.25, 8.8);
    edges.push(
      ...makeAffinePairEdges({
        fromZoneId: f2Zone.id,
        toZoneId: yardZone.id,
        fromAnchor: bucket2f,
        toAnchor: bucketYard,
        sx: -1,
        sy: 1,
        dzFeet: -20,
      })
    );
  }

  // 3. 树屋 3F ↔ 树屋 2F：同向叠合（因此 3F 经由 2F 相对 1F/后院自动保持水平镜像），以中央树干 (8.1, 6.8) ↔ (8.2, 6.7) 对齐
  if (f3Zone && f2Zone) {
    const trunk3f = zoneGridPoint(f3Zone, 16, 14, 8.1, 6.8);
    const trunk2f = zoneGridPoint(f2Zone, 16, 14, 8.2, 6.7);
    edges.push(
      ...makeAffinePairEdges({
        fromZoneId: f3Zone.id,
        toZoneId: f2Zone.id,
        fromAnchor: trunk3f,
        toAnchor: trunk2f,
        sx: 1,
        sy: 1,
        dzFeet: -10,
      })
    );
  } else if (f3Zone && f1Zone) {
    // 若场景缺 2F，3F 直接相对 1F 做水平镜像对齐
    const ref3f = zoneGridPoint(f3Zone, 16, 14, 5.5, 11.2);
    const ref1f = zoneGridPoint(f1Zone, 16, 14, 13.7, 10.6);
    edges.push(
      ...makeAffinePairEdges({
        fromZoneId: f3Zone.id,
        toZoneId: f1Zone.id,
        fromAnchor: ref3f,
        toAnchor: ref1f,
        sx: -1,
        sy: 1,
        dzFeet: -20,
      })
    );
  }

  return edges;
}

function buildFloorGraphEdges(
  zones: SceneFloorZone[],
  links: SceneFloorLink[]
): FloorEdge[] {
  // 优先注入精确校准的树屋水桶镜像对齐边（BFS 最短路径优先采用），再追加场景中的通用传送门/坠落区边
  const edges: FloorEdge[] = [...buildPresetTreehouseMirrorEdges(zones)];
  const presetPairs = new Set(edges.map((e) => `${e.fromZoneId}->${e.toZoneId}`));
  // 已纳入精确树屋镜像连通图（后院 ↔ 1F ↔ 2F ↔ 3F）的全部板块 ID：
  // 禁止近似 fall_zone/portal 捷径跳过水桶镜像翻转链（否则 Yard->3F 会走非镜像坠落捷径把坐标投偏回灌木丛）
  const presetZoneIds = new Set<string>();
  for (const e of edges) {
    presetZoneIds.add(e.fromZoneId);
    presetZoneIds.add(e.toZoneId);
  }

  for (const lk of links) {
    const zFrom = findFloorZoneForPoint(lk.fromPos, zones);
    const zTo = findFloorZoneForPoint(lk.toPos, zones);
    if (!zFrom || !zTo || zFrom.id === zTo.id) continue;
    if (presetPairs.has(`${zFrom.id}->${zTo.id}`)) continue;
    if (presetZoneIds.has(zFrom.id) && presetZoneIds.has(zTo.id)) continue;
    const dzFeet =
      typeof lk.heightFeet === 'number' && lk.heightFeet > 0
        ? -lk.heightFeet
        : zTo.elevationFeet - zFrom.elevationFeet;
    edges.push(
      ...makeAffinePairEdges({
        fromZoneId: zFrom.id,
        toZoneId: zTo.id,
        fromAnchor: lk.fromPos,
        toAnchor: lk.toPos,
        sx: 1,
        sy: 1,
        dzFeet,
      })
    );
  }
  return edges;
}

/** 使用 BFS 在楼层仿射图上查找两张地图的精确复合变换（支持平移 + 镜像翻转）与高度差 */
function resolveZoneTransform(
  fromZoneId: string,
  toZoneId: string,
  edges: FloorEdge[]
): { sx: 1 | -1; sy: 1 | -1; tx: number; ty: number; dzFeet: number } | null {
  if (fromZoneId === toZoneId) return { sx: 1, sy: 1, tx: 0, ty: 0, dzFeet: 0 };
  const visited = new Set<string>([fromZoneId]);
  const queue: Array<{
    zoneId: string;
    sx: 1 | -1;
    sy: 1 | -1;
    tx: number;
    ty: number;
    dzFeet: number;
  }> = [{ zoneId: fromZoneId, sx: 1, sy: 1, tx: 0, ty: 0, dzFeet: 0 }];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.fromZoneId !== cur.zoneId || visited.has(e.toZoneId)) continue;
      const nextSx = (e.sx * cur.sx) as 1 | -1;
      const nextSy = (e.sy * cur.sy) as 1 | -1;
      const next = {
        zoneId: e.toZoneId,
        sx: nextSx,
        sy: nextSy,
        tx: e.sx * cur.tx + e.tx,
        ty: e.sy * cur.ty + e.ty,
        dzFeet: cur.dzFeet + e.dzFeet,
      };
      if (e.toZoneId === toZoneId) {
        return {
          sx: next.sx,
          sy: next.sy,
          tx: next.tx,
          ty: next.ty,
          dzFeet: next.dzFeet,
        };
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
    const projectedAttackerX = transform.sx * attackerPos.x + transform.tx;
    const projectedAttackerY = transform.sy * attackerPos.y + transform.ty;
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

/** 将长地图名提炼为紧凑的楼层短标签（供快捷切换与跨层飞行按钮使用） */
export function getShortFloorLabel(name: string): string {
  const n = name.trim();
  if (!n) return '未命名层';
  if (/地下|负一|B1|basement|cellar/i.test(n)) return '地下层';
  const fMatch = n.match(/(?:^|[^a-zA-Z0-9])([1-9])\s*[fF](?:$|[^a-zA-Z0-9])/);
  if (fMatch) {
    const prefix = /树屋|tree\s*house/i.test(n) ? '树屋' : '';
    return `${prefix}${fMatch[1]}F`;
  }
  const cnMatch = n.match(/([一二三四五六七八九1-9])\s*[楼层]/);
  if (cnMatch) {
    const prefix = /树屋|tree\s*house/i.test(n) ? '树屋' : '';
    return `${prefix}${cnMatch[1]}层`;
  }
  if (/后院|院|day|night|yard|ground|house/i.test(n)) return '后院(白天)';
  return n.length > 8 ? `${n.slice(0, 8)}…` : n;
}

/**
 * 筛选用于「切楼层镜头」与「跨层飞行」的主楼层列表：
 * - 若场景包含树屋楼层，精准只保留 1 张白天后院 + 树屋 1F/2F/3F（排除夜晚版本、主屋楼层与地下层）；
 * - 若为其他非树屋模组场景，则过滤掉夜晚叠图后按楼层排序返回。
 */
export function selectCameraFloorZones(zones: SceneFloorZone[] | undefined): SceneFloorZone[] {
  if (!zones || zones.length === 0) return [];
  const nonNight = zones.filter((z) => !NIGHT_FLOOR_NAME_RE.test(z.name));
  const pool = nonNight.length > 0 ? nonNight : zones;

  const treeFloors = pool.filter((z) => TREEHOUSE_NAME_RE.test(z.name) && z.floorLevel >= 1 && z.floorLevel <= 3);
  if (treeFloors.length > 0) {
    const out: SceneFloorZone[] = [];
    const yard = pickBestZone(
      pool.filter((z) => z.floorLevel === 0 && !TREEHOUSE_NAME_RE.test(z.name)),
      scoreYardCandidate
    );
    if (yard) out.push(yard);
    for (const lv of [1, 2, 3]) {
      const picked = pickBestZone(
        treeFloors.filter((z) => z.floorLevel === lv),
        scoreTreehouseCandidate
      );
      if (picked) out.push(picked);
    }
    return out;
  }

  return [...pool].sort((a, b) => a.floorLevel - b.floorLevel || a.name.localeCompare(b.name));
}

export interface CrossFloorVisionTokenInput {
  tokenId: string;
  position: WorldPoint;
  faction: 'pc' | 'enemy' | 'neutral';
  hp: number;
  blinded?: boolean;
}

export interface CrossFloorVisionProjection {
  /** 稳定的本地 Light ID：mzb_cfv_<sourceTokenId>_<targetFloorId> */
  id: string;
  sourceTokenId: string;
  targetFloorId: string;
  destPos: WorldPoint;
  /** 投射到目标层的 Dynamic Fog 动态视野半径（格） */
  rangeGrids: number;
  reason: string;
  sourceFloorLabel: string;
  targetFloorLabel: string;
}

/**
 * 计算当前站在树屋高处（3F 全域、2F 南阳台/北窗边、1F 吊桥/凉亭/露台/外圈栏杆）的棋子
 * 向白天后院自动投射的 Dynamic Fog 跨层动态视野列表。
 */
export function computeCrossFloorVisionProjections(params: {
  tokens: CrossFloorVisionTokenInput[];
  floorZones: SceneFloorZone[] | undefined;
  floorLinks?: SceneFloorLink[];
  dpi: number;
}): CrossFloorVisionProjection[] {
  const { tokens, floorZones, floorLinks, dpi } = params;
  if (!floorZones || floorZones.length < 2 || tokens.length === 0) return [];

  const primaryFloors = selectCameraFloorZones(floorZones);
  const yardZone = primaryFloors.find((z) => z.floorLevel === 0);
  if (!yardZone) return [];

  const out: CrossFloorVisionProjection[] = [];
  const yardCellW = (yardZone.maxX - yardZone.minX) / 44;
  const yardCellH = (yardZone.maxY - yardZone.minY) / 34;
  const yardTrunk = zoneGridPoint(yardZone, 44, 34, 21.5, 8.1);

  for (const tk of tokens) {
    if (tk.faction === 'enemy' || tk.hp <= 0 || tk.blinded) continue;
    const curZone = findFloorZoneForPoint(tk.position, primaryFloors);
    if (!curZone || curZone.id === yardZone.id) continue;

    let rangeGrids = 0;
    let reason = '';

    const isTreehouse = TREEHOUSE_NAME_RE.test(curZone.name);
    if (isTreehouse) {
      const gx = ((tk.position.x - curZone.minX) / Math.max(1, curZone.maxX - curZone.minX)) * 16;
      const gy = ((tk.position.y - curZone.minY) / Math.max(1, curZone.maxY - curZone.minY)) * 14;

      if (curZone.floorLevel === 3) {
        // 树屋 3F 为全露天瞭望台：左侧望远镜台旁 (gx <= 4.5, gy 4.2~8.8) 视野大幅延展
        if (gx <= 4.5 && gy >= 4.2 && gy <= 8.8) {
          rangeGrids = 22;
          reason = '3F望远镜瞭望';
        } else {
          rangeGrids = 16;
          reason = '3F露天俯瞰';
        }
      } else if (curZone.floorLevel === 2) {
        // 树屋 2F：南侧露天大阳台 (gy >= 9.5) 或北侧两扇窗户边 (gy <= 3.7, gx 3.0~9.6)
        if (gy >= 9.5) {
          rangeGrids = 14;
          reason = '2F露天阳台俯瞰';
        } else if (gy <= 3.7 && gx >= 3.0 && gx <= 9.6) {
          rangeGrids = 12;
          reason = '2F窗边俯瞰';
        }
      } else if (curZone.floorLevel === 1) {
        // 树屋 1F：两座露天吊桥 + 八角吊床凉亭 + 右下水桶露台 (gx >= 5.5) 或外圈围栏边
        if (gx >= 5.5) {
          rangeGrids = 12;
          reason = '1F吊桥/露台俯瞰';
        } else if (gx <= 2.2 || gy <= 2.2 || gy >= 11.8) {
          rangeGrids = 10;
          reason = '1F外圈栏杆俯瞰';
        }
      }
    } else if (curZone.floorLevel >= 1) {
      // 通用非树屋高楼层兜底（需有锚点连向地面）
      rangeGrids = 12;
      reason = `${getShortFloorLabel(curZone.name)}高处俯瞰`;
    }

    if (rangeGrids <= 0) continue;

    const proj = projectPointBetweenFloors({
      pos: tk.position,
      targetZone: yardZone,
      dpi,
      floorZones: primaryFloors,
      floorLinks,
    });
    if (!proj.alignedByAnchor && !isTreehouse) continue;

    // 防止紧贴 3F/2F 大树干站立时投影点掉进后院大树干墙体内部被闷黑：自动外推至树干外沿
    let destX = proj.destPos.x;
    let destY = proj.destPos.y;
    if (isTreehouse && YARD_NAME_RE.test(yardZone.name)) {
      const dx = destX - yardTrunk.x;
      const dy = destY - yardTrunk.y;
      const minClear = Math.max(yardCellW, yardCellH) * 1.75;
      const dist = Math.hypot(dx, dy);
      if (dist < minClear) {
        const ux = dist > 2 ? dx / dist : 0;
        const uy = dist > 2 ? dy / dist : 1; // 默认偏向大树南侧开阔草地
        destX = Math.round(yardTrunk.x + ux * minClear);
        destY = Math.round(yardTrunk.y + uy * minClear);
      }
    }

    out.push({
      id: `mzb_cfv_${tk.tokenId}_${yardZone.id}`,
      sourceTokenId: tk.tokenId,
      targetFloorId: yardZone.id,
      destPos: { x: destX, y: destY },
      rangeGrids,
      reason,
      sourceFloorLabel: getShortFloorLabel(curZone.name),
      targetFloorLabel: getShortFloorLabel(yardZone.name),
    });
  }

  return out;
}

export interface CrossFloorProjectionResult {
  destPos: WorldPoint;
  alignedByAnchor: boolean;
  recommendedAltitudeFeet: number;
  fromFloorLabel?: string;
  toFloorLabel: string;
}

/** 将源楼层坐标通过传送门/坠落区锚点精准垂直投影至目标楼层，供飞行跨层瞬移使用 */
export function projectPointBetweenFloors(params: {
  pos: WorldPoint;
  targetZone: SceneFloorZone;
  dpi: number;
  floorZones: SceneFloorZone[];
  floorLinks?: SceneFloorLink[];
  currentAltitudeFeet?: number;
}): CrossFloorProjectionResult {
  const { pos, targetZone, dpi, floorZones, floorLinks, currentAltitudeFeet } = params;
  const safeDpi = Math.max(10, dpi);
  const pad = Math.min(
    safeDpi * 0.75,
    (targetZone.maxX - targetZone.minX) * 0.2,
    (targetZone.maxY - targetZone.minY) * 0.2
  );
  const clampToTarget = (pt: WorldPoint): WorldPoint => ({
    x: Math.round(Math.max(targetZone.minX + pad, Math.min(targetZone.maxX - pad, pt.x))),
    y: Math.round(Math.max(targetZone.minY + pad, Math.min(targetZone.maxY - pad, pt.y))),
  });

  const fromZone = findFloorZoneForPoint(pos, floorZones);
  const toFloorLabel = getShortFloorLabel(targetZone.name);

  if (fromZone && fromZone.id !== targetZone.id) {
    const edges = buildFloorGraphEdges(floorZones, floorLinks ?? []);
    const transform = resolveZoneTransform(fromZone.id, targetZone.id, edges);
    if (transform) {
      const projected = clampToTarget({
        x: transform.sx * pos.x + transform.tx,
        y: transform.sy * pos.y + transform.ty,
      });
      // 从高层飞向低层户外（如 2F 穿窗飞至后院），默认保持悬空高度（如 10~15 尺）；飞进室内默认 5~10 尺
      const goingDown = transform.dzFeet < -1 || fromZone.elevationFeet > targetZone.elevationFeet;
      const dropFt = Math.abs(transform.dzFeet) || Math.abs(fromZone.elevationFeet - targetZone.elevationFeet);
      const recommendedAltitudeFeet = goingDown
        ? Math.max(10, Math.min(20, Math.round(dropFt / 5) * 5 || 15))
        : Math.max(5, Math.min(15, currentAltitudeFeet ?? 10));
      return {
        destPos: projected,
        alignedByAnchor: true,
        recommendedAltitudeFeet,
        fromFloorLabel: getShortFloorLabel(fromZone.name),
        toFloorLabel,
      };
    }
  }

  // 无直连锚点时落至目标楼层中央区域
  const center = clampToTarget({
    x: (targetZone.minX + targetZone.maxX) / 2,
    y: (targetZone.minY + targetZone.maxY) / 2,
  });
  const goingDown = fromZone ? fromZone.elevationFeet > targetZone.elevationFeet : false;
  return {
    destPos: center,
    alignedByAnchor: false,
    recommendedAltitudeFeet: goingDown ? 15 : currentAltitudeFeet ?? 10,
    fromFloorLabel: fromZone ? getShortFloorLabel(fromZone.name) : undefined,
    toFloorLabel,
  };
}
