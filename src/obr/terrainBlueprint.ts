import OBR, {
  buildCurve,
  buildLine,
  buildShape,
  isImage,
  type Image,
  type Item,
} from '@owlbear-rodeo/sdk';
import { META_KEYS, type EnvTagMetadata } from '../types/metadata';
import { withObrRetry } from './storage';

export interface SceneMapLayoutInfo {
  id: string;
  name: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  widthPx: number;
  heightPx: number;
  colStart: number;
  rowStart: number;
  cols: number;
  rows: number;
  imgWidth: number;
  imgHeight: number;
  imgDpi: number;
  fogWallCount: number;
  envTagCount: number;
}

export interface SceneLayoutExport {
  dpi: number;
  maps: SceneMapLayoutInfo[];
  totalFogItems: number;
  totalEnvTaggedItems: number;
}

export type BlueprintAreaKind =
  | 'difficult'
  | 'low_wall'
  | 'solid'
  | 'high_ground'
  | 'squeeze_half'
  | 'squeeze_tight'
  | 'fall_zone'
  | 'portal'
  | 'hiding_spot'
  | 'water'
  | 'flammable'
  | 'prop';

export type BlueprintItemKind = BlueprintAreaKind | 'glass_window' | 'door_closed';

export interface BlueprintFallSpec {
  heightFeet: number;
  /** 落点所在地图名（如地面层 Laura House Day） */
  targetMapName?: string;
  targetRefCols?: number;
  targetRefRows?: number;
  /** 落点在目标地图内的相对格坐标 */
  landingX?: number;
  landingY?: number;
  landingLabel?: string;
  cushionedLanding?: boolean;
}

export interface BlueprintPortalSpec {
  /** 传送目标地图名（精确或子串匹配） */
  targetMapName: string;
  targetRefCols?: number;
  targetRefRows?: number;
  /** 传送落点在目标地图内的相对格坐标（建议设在出口旁安全平地防乒乓） */
  landingX: number;
  landingY: number;
  landingLabel?: string;
}

export interface BlueprintRectItem {
  kind: BlueprintAreaKind;
  /** 默认为 rect；设为 circle 时以 (x + w/2, y + h/2) 为圆心、(w, h) 为直径生成圆形/椭圆 */
  shape?: 'rect' | 'circle';
  /** 顺时针旋转角度（度），支持斜摆家具如 45° 行军床 */
  rotation?: number;
  /** 相对目标地图左上角的格坐标（支持小数如 0.5） */
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  propColor?: 'orange_red' | 'yellow_white' | 'cyan_purple';
  reinforced?: boolean;
  onDestroySpawn?: 'water' | 'steam' | 'fire';
  fall?: BlueprintFallSpec;
  portal?: BlueprintPortalSpec;
  squeezeMinSiz?: number;
  squeezeTightMinSiz?: number;
  squeezeCrowdLimit?: number;
  destructible?: { hp: number; hardness: number; kind?: 'door' | 'cover' | 'obstacle' };
}

export interface BlueprintPolygonItem {
  kind: BlueprintAreaKind;
  shape: 'polygon';
  /** 相对目标地图左上角的顶点列表 [[x, y], ...]（至少 3 点自动闭合） */
  points: Array<[number, number]>;
  /** 曲线平滑度（0 = 锐利折线多边形，0.35 = 柔和圆润树冠/不规则泥地） */
  tension?: number;
  label: string;
  propColor?: 'orange_red' | 'yellow_white' | 'cyan_purple';
  reinforced?: boolean;
  onDestroySpawn?: 'water' | 'steam' | 'fire';
  fall?: BlueprintFallSpec;
  portal?: BlueprintPortalSpec;
  squeezeMinSiz?: number;
  squeezeTightMinSiz?: number;
  squeezeCrowdLimit?: number;
  destructible?: { hp: number; hardness: number; kind?: 'door' | 'cover' | 'obstacle' };
}

export interface BlueprintLineItem {
  kind: 'solid' | 'low_wall' | 'glass_window' | 'door_closed';
  /** 相对目标地图左上角的起止格坐标 */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  destructible?: { hp: number; hardness: number; kind?: 'door' | 'cover' | 'obstacle' };
}

export type BlueprintEntry = BlueprintRectItem | BlueprintPolygonItem | BlueprintLineItem;

export interface MapBlueprintSection {
  /** 匹配场景内 MAP 图片名称（精确优先，否则不区分大小写子串匹配） */
  mapName: string;
  /** 可选：显式声明原图参考格数，若省略则直接以 sceneDpi 作为 1 格基准 */
  refCols?: number;
  refRows?: number;
  items: BlueprintEntry[];
}

export interface TerrainBlueprintDoc {
  blueprintId: string;
  title?: string;
  /** 是否对玩家可见（默认 false：仅 KP 半透明可见，PL 视角完全无框线干扰） */
  visibleToPlayers?: boolean;
  maps: MapBlueprintSection[];
}

export function isLineBlueprintEntry(entry: BlueprintEntry): entry is BlueprintLineItem {
  return 'x1' in entry && 'y1' in entry && 'x2' in entry && 'y2' in entry;
}

export function isPolygonBlueprintEntry(entry: BlueprintEntry): entry is BlueprintPolygonItem {
  return 'shape' in entry && entry.shape === 'polygon' && Array.isArray(entry.points);
}

export function computeMapBounds(item: Image, sceneDpi: number): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  widthPx: number;
  heightPx: number;
} {
  const safeDpi = Math.max(10, sceneDpi);
  const imgDpi = Math.max(10, item.grid?.dpi || safeDpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  const unitX = (safeDpi / imgDpi) * sx;
  const unitY = (safeDpi / imgDpi) * sy;
  const widthPx = (item.image?.width ?? 0) * unitX;
  const heightPx = (item.image?.height ?? 0) * unitY;
  const offX = (item.grid?.offset?.x ?? (item.image?.width ?? 0) / 2) * unitX;
  const offY = (item.grid?.offset?.y ?? (item.image?.height ?? 0) / 2) * unitY;
  const minX = item.position.x - offX;
  const minY = item.position.y - offY;
  return {
    minX,
    minY,
    maxX: minX + widthPx,
    maxY: minY + heightPx,
    widthPx,
    heightPx,
  };
}

export function extractSceneLayoutFromItems(items: Item[], sceneDpi: number): SceneLayoutExport {
  const safeDpi = Math.max(10, sceneDpi);
  const fogItems = items.filter((it) => it.layer === 'FOG');
  const envItems = items.filter((it) => Boolean(it.metadata?.[META_KEYS.ENV_TAG]));

  const maps: SceneMapLayoutInfo[] = [];
  for (const it of items) {
    if (it.layer !== 'MAP' || !isImage(it)) continue;
    const b = computeMapBounds(it, safeDpi);
    const pad = safeDpi * 0.25;
    const fogWallCount = fogItems.filter(
      (f) =>
        f.position.x >= b.minX - pad &&
        f.position.x <= b.maxX + pad &&
        f.position.y >= b.minY - pad &&
        f.position.y <= b.maxY + pad
    ).length;
    const envTagCount = envItems.filter(
      (e) =>
        e.position.x >= b.minX - pad &&
        e.position.x <= b.maxX + pad &&
        e.position.y >= b.minY - pad &&
        e.position.y <= b.maxY + pad
    ).length;

    maps.push({
      id: it.id,
      name: it.name || it.id,
      minX: Math.round(b.minX * 10) / 10,
      minY: Math.round(b.minY * 10) / 10,
      maxX: Math.round(b.maxX * 10) / 10,
      maxY: Math.round(b.maxY * 10) / 10,
      widthPx: Math.round(b.widthPx * 10) / 10,
      heightPx: Math.round(b.heightPx * 10) / 10,
      colStart: Math.round((b.minX / safeDpi) * 100) / 100,
      rowStart: Math.round((b.minY / safeDpi) * 100) / 100,
      cols: Math.round((b.widthPx / safeDpi) * 100) / 100,
      rows: Math.round((b.heightPx / safeDpi) * 100) / 100,
      imgWidth: it.image?.width ?? 0,
      imgHeight: it.image?.height ?? 0,
      imgDpi: it.grid?.dpi ?? safeDpi,
      fogWallCount,
      envTagCount,
    });
  }

  return {
    dpi: safeDpi,
    maps,
    totalFogItems: fogItems.length,
    totalEnvTaggedItems: envItems.length,
  };
}

export function findMatchingMapLayout(
  maps: SceneMapLayoutInfo[],
  mapName: string
): SceneMapLayoutInfo | undefined {
  const q = mapName.trim().toLowerCase();
  if (!q) return undefined;
  return (
    maps.find((m) => m.name.trim().toLowerCase() === q) ??
    maps.find((m) => m.name.trim().toLowerCase().includes(q))
  );
}

export async function exportSceneMapLayout(): Promise<SceneLayoutExport> {
  const [dpi, items] = await Promise.all([
    OBR.scene.grid.getDpi().catch(() => 150),
    OBR.scene.items.getItems(),
  ]);
  return extractSceneLayoutFromItems(items, dpi);
}

function resolveFallLandingPos(
  fall: BlueprintFallSpec | undefined,
  layout: SceneLayoutExport
): { x: number; y: number } | undefined {
  if (!fall || !fall.targetMapName || typeof fall.landingX !== 'number' || typeof fall.landingY !== 'number') {
    return undefined;
  }
  const targetMap = findMatchingMapLayout(layout.maps, fall.targetMapName);
  if (!targetMap) return undefined;
  const cw = fall.targetRefCols && fall.targetRefCols > 0 ? targetMap.widthPx / fall.targetRefCols : layout.dpi;
  const ch = fall.targetRefRows && fall.targetRefRows > 0 ? targetMap.heightPx / fall.targetRefRows : layout.dpi;
  return {
    x: Math.round((targetMap.minX + fall.landingX * cw) * 10) / 10,
    y: Math.round((targetMap.minY + fall.landingY * ch) * 10) / 10,
  };
}

function makeEnvTagForEntry(
  entry: BlueprintEntry,
  blueprintId: string,
  layout: SceneLayoutExport
): EnvTagMetadata {
  const base: EnvTagMetadata = {
    blueprintId,
    terrainLabel: entry.label,
  };

  if (entry.kind === 'difficult') {
    base.difficultTerrain = true;
    base.terrainKind = 'difficult';
  } else if (entry.kind === 'water') {
    base.difficultTerrain = true;
    base.terrainKind = 'water';
  } else if (entry.kind === 'flammable') {
    base.terrainKind = 'flammable';
  } else if (entry.kind === 'high_ground') {
    base.terrainKind = 'high_ground';
  } else if (entry.kind === 'fall_zone') {
    base.terrainKind = 'fall_zone';
    const fallSpec = !isLineBlueprintEntry(entry) ? entry.fall : undefined;
    base.fallZone = {
      heightFeet: fallSpec?.heightFeet ?? 10,
      landingPos: resolveFallLandingPos(fallSpec, layout),
      landingLabel: fallSpec?.landingLabel,
      cushionedLanding: Boolean(fallSpec?.cushionedLanding),
    };
  } else if (entry.kind === 'portal') {
    base.terrainKind = 'portal';
    const portalSpec = !isLineBlueprintEntry(entry) ? entry.portal : undefined;
    const landingPos = portalSpec
      ? resolveFallLandingPos({ heightFeet: 0, ...portalSpec }, layout)
      : undefined;
    if (landingPos) {
      base.portal = {
        landingPos,
        landingLabel: portalSpec?.landingLabel,
      };
    }
  } else if (entry.kind === 'hiding_spot') {
    base.terrainKind = 'hiding_spot';
    base.wallKind = 'low_wall';
  } else if (entry.kind === 'squeeze_half' || entry.kind === 'squeeze_tight') {
    base.terrainKind = entry.kind;
    if (!isLineBlueprintEntry(entry)) {
      if (typeof entry.squeezeMinSiz === 'number' && entry.squeezeMinSiz > 0) {
        base.squeezeMinSiz = entry.squeezeMinSiz;
      }
      if (typeof entry.squeezeTightMinSiz === 'number' && entry.squeezeTightMinSiz > 0) {
        base.squeezeTightMinSiz = entry.squeezeTightMinSiz;
      }
      if (typeof entry.squeezeCrowdLimit === 'number' && entry.squeezeCrowdLimit > 0) {
        base.squeezeCrowdLimit = entry.squeezeCrowdLimit;
      }
    }
  } else if (entry.kind === 'low_wall') {
    base.wallKind = 'low_wall';
  } else if (entry.kind === 'solid') {
    base.wallKind = 'solid';
  } else if (entry.kind === 'glass_window') {
    base.wallKind = 'glass_window';
  } else if (entry.kind === 'door_closed') {
    base.wallKind = 'door_closed';
  } else if (entry.kind === 'prop') {
    base.wallKind = 'low_wall';
    const spawnKind = !isLineBlueprintEntry(entry) ? entry.onDestroySpawn : undefined;
    base.prop = {
      color: entry.propColor ?? 'orange_red',
      reinforced: Boolean(entry.reinforced),
      hitsTaken: 0,
      destroyed: false,
      label: entry.label,
      ...(spawnKind ? { onDestroySpawn: spawnKind } : {}),
    };
  }

  if (entry.destructible) {
    const spawnKind = !isLineBlueprintEntry(entry) ? entry.onDestroySpawn : undefined;
    base.destructible = {
      enabled: true,
      label: entry.label,
      kind:
        entry.destructible.kind ??
        (entry.kind === 'door_closed' ? 'door' : 'cover'),
      hp: entry.destructible.hp,
      maxHp: entry.destructible.hp,
      hardness: entry.destructible.hardness,
      breakDiff: entry.destructible.hardness >= 3 ? 'hard' : 'regular',
      onDestroy: entry.kind === 'door_closed' || entry.kind === 'glass_window' ? 'delete' : 'rubble',
      ...(spawnKind ? { onDestroySpawn: spawnKind } : {}),
      originalWallKind:
        entry.kind === 'solid' ||
        entry.kind === 'low_wall' ||
        entry.kind === 'glass_window' ||
        entry.kind === 'door_closed'
          ? entry.kind
          : undefined,
    };
  }

  return base;
}

function styleForEntry(entry: BlueprintEntry): {
  fill: string;
  fillOpacity: number;
  stroke: string;
  strokeOpacity: number;
  strokeWidth: number;
  dash: number[];
} {
  switch (entry.kind) {
    case 'solid':
      return { fill: '#ef4444', fillOpacity: 0.14, stroke: '#ef4444', strokeOpacity: 0.72, strokeWidth: 4.5, dash: [] };
    case 'low_wall':
      return { fill: '#f59e0b', fillOpacity: 0.13, stroke: '#f59e0b', strokeOpacity: 0.72, strokeWidth: 3.5, dash: [] };
    case 'glass_window':
      return { fill: '#38bdf8', fillOpacity: 0.15, stroke: '#38bdf8', strokeOpacity: 0.85, strokeWidth: 4.5, dash: [10, 6] };
    case 'door_closed':
      return { fill: '#b45309', fillOpacity: 0.2, stroke: '#f97316', strokeOpacity: 0.9, strokeWidth: 6, dash: [] };
    case 'difficult':
      return { fill: '#a855f7', fillOpacity: 0.15, stroke: '#c084fc', strokeOpacity: 0.72, strokeWidth: 2.5, dash: [10, 6] };
    case 'water':
      return { fill: '#0ea5e9', fillOpacity: 0.2, stroke: '#38bdf8', strokeOpacity: 0.78, strokeWidth: 2.5, dash: [8, 6] };
    case 'flammable':
      return { fill: '#f97316', fillOpacity: 0.18, stroke: '#fb923c', strokeOpacity: 0.8, strokeWidth: 2.5, dash: [8, 5] };
    case 'high_ground':
      return { fill: '#10b981', fillOpacity: 0.08, stroke: '#34d399', strokeOpacity: 0.7, strokeWidth: 2.8, dash: [14, 8] };
    case 'squeeze_half':
      return { fill: '#f59e0b', fillOpacity: 0.1, stroke: '#fbbf24', strokeOpacity: 0.78, strokeWidth: 2.6, dash: [10, 6] };
    case 'squeeze_tight':
      return { fill: '#e11d48', fillOpacity: 0.14, stroke: '#fb7185', strokeOpacity: 0.85, strokeWidth: 3.0, dash: [6, 4] };
    case 'fall_zone':
      return { fill: '#dc2626', fillOpacity: 0.14, stroke: '#f87171', strokeOpacity: 0.85, strokeWidth: 2.5, dash: [6, 6] };
    case 'portal':
      return { fill: '#06b6d4', fillOpacity: 0.18, stroke: '#22d3ee', strokeOpacity: 0.9, strokeWidth: 3.2, dash: [8, 5] };
    case 'hiding_spot':
      return { fill: '#6366f1', fillOpacity: 0.18, stroke: '#818cf8', strokeOpacity: 0.8, strokeWidth: 3, dash: [6, 5] };
    case 'prop':
      return { fill: '#ef4444', fillOpacity: 0.24, stroke: '#fca5a5', strokeOpacity: 0.9, strokeWidth: 3.5, dash: [] };
  }
}

export function buildBlueprintObrItems(
  doc: TerrainBlueprintDoc,
  layout: SceneLayoutExport
): { items: Item[]; missingMaps: string[] } {
  const out: Item[] = [];
  const missingMaps: string[] = [];

  for (const section of doc.maps) {
    const map = findMatchingMapLayout(layout.maps, section.mapName);
    if (!map) {
      missingMaps.push(section.mapName);
      continue;
    }

    const cellW = section.refCols && section.refCols > 0 ? map.widthPx / section.refCols : layout.dpi;
    const cellH = section.refRows && section.refRows > 0 ? map.heightPx / section.refRows : layout.dpi;

    for (const entry of section.items) {
      const st = styleForEntry(entry);
      const envTag = makeEnvTagForEntry(entry, doc.blueprintId, layout);
      const namePrefix =
        entry.kind === 'difficult' || entry.kind === 'water'
          ? '困难地形'
          : entry.kind === 'low_wall'
          ? '矮墙'
          : entry.kind === 'solid'
          ? '实心墙'
          : entry.kind === 'glass_window'
          ? '玻璃窗'
          : entry.kind === 'door_closed'
          ? '门'
          : entry.kind === 'high_ground'
          ? '高台'
          : entry.kind === 'squeeze_half'
          ? '狭窄受限'
          : entry.kind === 'squeeze_tight'
          ? '极度拥挤'
          : entry.kind === 'fall_zone'
          ? '坠落边缘'
          : entry.kind === 'portal'
          ? '传送门'
          : entry.kind === 'hiding_spot'
          ? '躲藏点'
          : entry.kind === 'prop'
          ? '场景机关'
          : '地形';
      const itemName = `${namePrefix}:${entry.label}`;

      const visibleToPlayers = Boolean(doc.visibleToPlayers);

      if (isLineBlueprintEntry(entry)) {
        const ax = map.minX + entry.x1 * cellW;
        const ay = map.minY + entry.y1 * cellH;
        const bx = map.minX + entry.x2 * cellW;
        const by = map.minY + entry.y2 * cellH;
        const line = buildLine()
          .startPosition({ x: ax, y: ay })
          .endPosition({ x: bx, y: by })
          .strokeColor(st.stroke)
          .strokeOpacity(st.strokeOpacity)
          .strokeWidth(st.strokeWidth)
          .strokeDash(st.dash)
          .layer('DRAWING')
          .name(itemName)
          .visible(visibleToPlayers)
          .locked(true)
          .metadata({ [META_KEYS.ENV_TAG]: envTag })
          .build();
        out.push(line);
      } else if (isPolygonBlueprintEntry(entry)) {
        if (entry.points.length < 3) continue;
        const worldPts = entry.points.map(([px, py]) => ({
          x: map.minX + px * cellW,
          y: map.minY + py * cellH,
        }));
        const origin = worldPts[0];
        const relPts = worldPts.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }));
        const curve = buildCurve()
          .position(origin)
          .points(relPts)
          .closed(true)
          .tension(entry.tension ?? 0)
          .fillColor(st.fill)
          .fillOpacity(st.fillOpacity)
          .strokeColor(st.stroke)
          .strokeOpacity(st.strokeOpacity)
          .strokeWidth(st.strokeWidth)
          .strokeDash(st.dash)
          .layer('DRAWING')
          .name(itemName)
          .visible(visibleToPlayers)
          .locked(true)
          .metadata({ [META_KEYS.ENV_TAG]: envTag })
          .build();
        out.push(curve);
      } else if (entry.shape === 'circle') {
        const pw = Math.max(8, entry.w * cellW);
        const ph = Math.max(8, entry.h * cellH);
        const cx = map.minX + (entry.x + entry.w / 2) * cellW;
        const cy = map.minY + (entry.y + entry.h / 2) * cellH;
        const shape = buildShape()
          .shapeType('CIRCLE')
          .position({ x: cx, y: cy })
          .width(pw)
          .height(ph)
          .rotation(entry.rotation ?? 0)
          .fillColor(st.fill)
          .fillOpacity(st.fillOpacity)
          .strokeColor(st.stroke)
          .strokeOpacity(st.strokeOpacity)
          .strokeWidth(st.strokeWidth)
          .strokeDash(st.dash)
          .layer('DRAWING')
          .name(itemName)
          .visible(visibleToPlayers)
          .locked(true)
          .metadata({ [META_KEYS.ENV_TAG]: envTag })
          .build();
        out.push(shape);
      } else {
        const px = map.minX + entry.x * cellW;
        const py = map.minY + entry.y * cellH;
        const pw = Math.max(8, entry.w * cellW);
        const ph = Math.max(8, entry.h * cellH);
        const shape = buildShape()
          .shapeType('RECTANGLE')
          .position({ x: px, y: py })
          .width(pw)
          .height(ph)
          .rotation(entry.rotation ?? 0)
          .fillColor(st.fill)
          .fillOpacity(st.fillOpacity)
          .strokeColor(st.stroke)
          .strokeOpacity(st.strokeOpacity)
          .strokeWidth(st.strokeWidth)
          .strokeDash(st.dash)
          .layer('DRAWING')
          .name(itemName)
          .visible(visibleToPlayers)
          .locked(true)
          .metadata({ [META_KEYS.ENV_TAG]: envTag })
          .build();
        out.push(shape);
      }
    }
  }

  return { items: out, missingMaps };
}

export async function clearTerrainBlueprint(blueprintId?: string): Promise<number> {
  const all = await OBR.scene.items.getItems();
  const ids = all
    .filter((it) => {
      const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
      if (!tag?.blueprintId) return false;
      return blueprintId ? tag.blueprintId === blueprintId : true;
    })
    .map((it) => it.id);
  if (ids.length === 0) return 0;

  const CHUNK = 40;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    await withObrRetry(() => OBR.scene.items.deleteItems(slice));
  }
  return ids.length;
}

export async function applyTerrainBlueprint(
  doc: TerrainBlueprintDoc
): Promise<{ created: number; replaced: number; missingMaps: string[] }> {
  if (!doc || !doc.blueprintId || !Array.isArray(doc.maps)) {
    throw new Error('地形蓝图格式有误：缺少蓝图编号 (blueprintId) 或地图区块列表 (maps)');
  }
  // 先基于当前底图完成全部条目构建与校验，确认无解析错误后再删除旧蓝图，避免报错把现存地形清空
  const layout = await exportSceneMapLayout();
  const { items, missingMaps } = buildBlueprintObrItems(doc, layout);
  const replaced = await clearTerrainBlueprint(doc.blueprintId);

  const CHUNK = 40;
  for (let i = 0; i < items.length; i += CHUNK) {
    const slice = items.slice(i, i + CHUNK);
    await withObrRetry(() => OBR.scene.items.addItems(slice));
  }

  return { created: items.length, replaced, missingMaps };
}
