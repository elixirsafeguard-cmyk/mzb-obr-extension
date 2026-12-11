import { isCurve, isImage, isLine, isPath, isShape, type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, type EnvTagMetadata } from '../types/metadata';
import type { CoverLevel } from '../types/rules';
import type { WorldPoint } from './gridMath';
import {
  inferFloorLevelFromName,
  type SceneFloorLink,
  type SceneFloorZone,
} from './floorDistance';

export type WallKind = 'solid' | 'low_wall' | 'glass_window' | 'iron_grate' | 'door_open' | 'door_closed';

export interface WallSegment {
  id: string;
  itemId: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  kind: WallKind;
  coverOverride?: CoverLevel;
  source: 'mzb_tag' | 'smoke_parasitic';
}

export interface ParsedLightSource {
  itemId: string;
  name: string;
  position: WorldPoint;
  tier: 'dim_only' | 'normal' | 'bright';
  /** 照明半径（格）：仅昏暗光源为 0 */
  radiusGrids: number;
  /** 延伸区域半径（格） */
  extendGrids: number;
  shape: 'circle' | 'cone';
  directionDeg: number;
  coneAngleDeg: number;
  source: 'mzb_tag' | 'smoke_parasitic' | 'inventory_carried' | 'inventory_dropped';
  ownerTokenId?: string;
  inventoryItemId?: string;
}

export interface ObscurementZone {
  itemId: string;
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  concealment: 'normal_20' | 'total_50';
}

export interface ParsedSceneEnvironment {
  dpi: number;
  walls: WallSegment[];
  lights: ParsedLightSource[];
  obscurementZones?: ObscurementZone[];
  floorZones?: SceneFloorZone[];
  floorLinks?: SceneFloorLink[];
}

export interface LightPreset {
  id: string;
  label: string;
  tier: 'dim_only' | 'normal' | 'bright';
  radiusGrids: number;
  extendGrids: number;
  shape: 'circle' | 'cone';
  coneAngleDeg: number;
}

/** 规则书 p.28 标准光源预设表 */
export const LIGHT_PRESETS: LightPreset[] = [
  { id: 'match', label: '火柴/打火机 (昏暗1格)', tier: 'dim_only', radiusGrids: 0, extendGrids: 1, shape: 'circle', coneAngleDeg: 360 },
  { id: 'candle', label: '蜡烛 (昏暗1格)', tier: 'dim_only', radiusGrids: 0, extendGrids: 1, shape: 'circle', coneAngleDeg: 360 },
  { id: 'glowstick', label: '荧光棒 (昏暗2格)', tier: 'dim_only', radiusGrids: 0, extendGrids: 2, shape: 'circle', coneAngleDeg: 360 },
  { id: 'torch', label: '火把/油灯 (常光4/昏暗8)', tier: 'normal', radiusGrids: 4, extendGrids: 8, shape: 'circle', coneAngleDeg: 360 },
  { id: 'lantern', label: '普通提灯/露营灯 (常光6/昏暗12)', tier: 'normal', radiusGrids: 6, extendGrids: 12, shape: 'circle', coneAngleDeg: 360 },
  { id: 'flashlight', label: '普通手电筒 (锥形常光6/昏暗12)', tier: 'normal', radiusGrids: 6, extendGrids: 12, shape: 'cone', coneAngleDeg: 60 },
  { id: 'tac_light', label: '强光战术手电 (锥形强光12/常光24)', tier: 'bright', radiusGrids: 12, extendGrids: 24, shape: 'cone', coneAngleDeg: 55 },
  { id: 'flare', label: '照明弹/强光探照灯 (强光12/常光24)', tier: 'bright', radiusGrids: 12, extendGrids: 24, shape: 'circle', coneAngleDeg: 360 },
];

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

function extractRawSegments(item: Item, sceneDpi = 150): Array<{ a: WorldPoint; b: WorldPoint }> {
  const origin = item.position;
  const rot = item.rotation ?? 0;
  const scale = item.scale ?? { x: 1, y: 1 };
  const segs: Array<{ a: WorldPoint; b: WorldPoint }> = [];

  if (isLine(item)) {
    segs.push({
      a: transformLocalPoint(item.startPosition, origin, rot, scale),
      b: transformLocalPoint(item.endPosition, origin, rot, scale),
    });
    return segs;
  }

  if (isCurve(item) && item.points.length >= 2) {
    const worldPts = item.points.map((p) => transformLocalPoint(p, origin, rot, scale));
    for (let i = 0; i < worldPts.length - 1; i += 1) {
      segs.push({ a: worldPts[i], b: worldPts[i + 1] });
    }
    if (item.style?.closed && worldPts.length >= 3) {
      segs.push({ a: worldPts[worldPts.length - 1], b: worldPts[0] });
    }
    return segs;
  }

  if (isPath(item) && item.commands.length >= 2) {
    let startPt: WorldPoint | null = null;
    let curPt: WorldPoint | null = null;

    for (const cmd of item.commands) {
      const op = cmd[0];
      if (op === 0 && cmd.length >= 3) {
        const p = transformLocalPoint({ x: cmd[1], y: cmd[2] }, origin, rot, scale);
        startPt = p;
        curPt = p;
      } else if (op === 1 && cmd.length >= 3) {
        const next = transformLocalPoint({ x: cmd[1], y: cmd[2] }, origin, rot, scale);
        if (curPt) segs.push({ a: curPt, b: next });
        curPt = next;
      } else if ((op === 2 || op === 3) && cmd.length >= 5) {
        const next = transformLocalPoint({ x: cmd[3], y: cmd[4] }, origin, rot, scale);
        if (curPt) segs.push({ a: curPt, b: next });
        curPt = next;
      } else if (op === 4 && cmd.length >= 7) {
        const next = transformLocalPoint({ x: cmd[5], y: cmd[6] }, origin, rot, scale);
        if (curPt) segs.push({ a: curPt, b: next });
        curPt = next;
      } else if (op === 5 && curPt && startPt) {
        segs.push({ a: curPt, b: startPt });
        curPt = startPt;
      }
    }
    return segs;
  }

  if (isShape(item) && item.shapeType === 'RECTANGLE') {
    const w = item.width;
    const h = item.height;
    const corners = [
      transformLocalPoint({ x: 0, y: 0 }, origin, rot, scale),
      transformLocalPoint({ x: w, y: 0 }, origin, rot, scale),
      transformLocalPoint({ x: w, y: h }, origin, rot, scale),
      transformLocalPoint({ x: 0, y: h }, origin, rot, scale),
    ];
    segs.push({ a: corners[0], b: corners[1] });
    segs.push({ a: corners[1], b: corners[2] });
    segs.push({ a: corners[2], b: corners[3] });
    segs.push({ a: corners[3], b: corners[0] });
    return segs;
  }

  if (isImage(item) && item.image?.width && item.image?.height && item.grid?.dpi) {
    const unit = Math.max(10, sceneDpi) / item.grid.dpi;
    const offX = (item.grid.offset?.x ?? item.image.width / 2) * unit;
    const offY = (item.grid.offset?.y ?? item.image.height / 2) * unit;
    const x0 = -offX;
    const y0 = -offY;
    const x1 = item.image.width * unit - offX;
    const y1 = item.image.height * unit - offY;
    const corners = [
      transformLocalPoint({ x: x0, y: y0 }, origin, rot, scale),
      transformLocalPoint({ x: x1, y: y0 }, origin, rot, scale),
      transformLocalPoint({ x: x1, y: y1 }, origin, rot, scale),
      transformLocalPoint({ x: x0, y: y1 }, origin, rot, scale),
    ];
    segs.push({ a: corners[0], b: corners[1] });
    segs.push({ a: corners[1], b: corners[2] });
    segs.push({ a: corners[2], b: corners[3] });
    segs.push({ a: corners[3], b: corners[0] });
  }

  return segs;
}

function readFlatMetaProps(item: Item): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(item.metadata ?? {})) {
    const lk = key.toLowerCase();
    flat[lk] = val;
    const slashIdx = lk.lastIndexOf('/');
    if (slashIdx >= 0) {
      flat[lk.slice(slashIdx + 1)] = val;
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      for (const [subK, subV] of Object.entries(val as Record<string, unknown>)) {
        flat[subK.toLowerCase()] = subV;
      }
    }
  }
  return flat;
}

function readBoolProp(flat: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const k of keys) {
    const v = flat[k];
    if (typeof v === 'boolean') return v;
  }
  return undefined;
}

function readNumberProp(flat: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = flat[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      const n = parseFloat(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

function detectWallSpec(
  item: Item
): { kind: WallKind; coverOverride?: CoverLevel; source: 'mzb_tag' | 'smoke_parasitic' } | null {
  if (item.metadata?.[META_KEYS.LIGHT_AURA]) return null;
  const tag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  if (tag?.wallKind) {
    return {
      kind: tag.wallKind,
      coverOverride: tag.coverOverride,
      source: 'mzb_tag',
    };
  }

  // 仅从几何线条/折线/路径识别寄生墙体（避免误把普通地图贴图当墙）
  if (!isLine(item) && !isCurve(item) && !isPath(item)) {
    return null;
  }

  const metaKeys = Object.keys(item.metadata ?? {});
  const hasSmokeOrFogKey = metaKeys.some((k) => /smoke|fog|vision|wall|door|obstruction/i.test(k));
  const isFogLayer = item.layer === 'FOG';

  if (!hasSmokeOrFogKey && !isFogLayer) {
    return null;
  }

  const flat = readFlatMetaProps(item);

  // Smoke & Spectre! 常见禁用 / 开门标记
  const isDisabled = readBoolProp(flat, ['disabled', 'isdisabled', 'disablevision']);
  const isDoorOpen = readBoolProp(flat, ['dooropen', 'isopen', 'open', 'unlockedopen']);
  if (isDisabled || isDoorOpen) {
    return { kind: 'door_open', source: 'smoke_parasitic' };
  }

  const isDoor =
    readBoolProp(flat, ['isdoor', 'door', 'doorlocked']) ||
    /door|门/i.test(item.name ?? '');
  if (isDoor) {
    return { kind: 'door_closed', source: 'smoke_parasitic' };
  }

  if (/glass|玻璃/i.test(item.name ?? '')) {
    return { kind: 'glass_window', source: 'smoke_parasitic' };
  }
  if (/grate|bars|fence|栅栏|铁丝网/i.test(item.name ?? '')) {
    return { kind: 'iron_grate', source: 'smoke_parasitic' };
  }
  const isWindowOrLow =
    readBoolProp(flat, ['iswindow', 'window', 'lowwall']) ||
    /window|low|矮墙|窗/i.test(item.name ?? '');
  if (isWindowOrLow) {
    return { kind: 'low_wall', source: 'smoke_parasitic' };
  }

  const isVisionLine =
    readBoolProp(flat, ['isvisionline', 'visionline', 'blocksvision', 'iswall']) ?? isFogLayer;

  if (isVisionLine) {
    return { kind: 'solid', source: 'smoke_parasitic' };
  }

  return null;
}

function normalizeRangeToGrids(rawRange: number, gridScaleFt: number): number {
  const safeScale = Math.max(1, gridScaleFt);
  if (rawRange <= 0) return 0;
  // Smoke & Spectre! 通常按尺(ft)存储（如 20/30/60），按场景网格比例换算为格数
  if (rawRange >= safeScale) {
    return Math.max(1, Math.round((rawRange / safeScale) * 2) / 2);
  }
  return Math.max(0.5, rawRange);
}

function detectLightSpec(item: Item, gridScaleFt: number): ParsedLightSource | null {
  if (item.metadata?.[META_KEYS.LIGHT_AURA]) return null;
  const tag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  if (tag?.lightOverride) {
    const lo = tag.lightOverride;
    return {
      itemId: item.id,
      name: item.name?.trim() || '标注光源',
      position: item.position,
      tier: lo.tier,
      radiusGrids: lo.tier === 'dim_only' ? 0 : Math.max(0, lo.radiusGrids),
      extendGrids: Math.max(lo.radiusGrids, lo.extendGrids),
      shape: lo.shape,
      directionDeg: item.rotation ?? 0,
      coneAngleDeg: lo.coneAngleDeg ?? 60,
      source: 'mzb_tag',
    };
  }

  const metaKeys = Object.keys(item.metadata ?? {});
  const hasLightOrSmokeKey = metaKeys.some((k) => /smoke|light|torch|lamp|fog/i.test(k));
  if (!hasLightOrSmokeKey) return null;

  const flat = readFlatMetaProps(item);
  const disabled = readBoolProp(flat, ['disabled', 'lightdisabled', 'off']);
  if (disabled) return null;

  // 避免把角色棋子自身的个人视野(hasVision)误当成公开照亮全场的灯具
  const explicitLight =
    readBoolProp(flat, ['islight', 'haslight', 'light', 'lightsource', 'emitslight']) ||
    flat['sourcetype'] === 'light' ||
    flat['visiontype'] === 'light' ||
    /light|torch|lamp|lantern|flare|手电|提灯|火把|探照|照明|蜡烛/i.test(item.name ?? '');

  const isNonCharVisionSource =
    item.layer !== 'CHARACTER' &&
    Boolean(readBoolProp(flat, ['hasvision', 'visionenabled']));

  if (!explicitLight && !isNonCharVisionSource) {
    return null;
  }

  const rawInner = readNumberProp(flat, [
    'lightrange',
    'brightrange',
    'visionrange',
    'range',
    'radius',
    'visionsourcerange',
  ]);
  const rawFalloff = readNumberProp(flat, ['visionfalloff', 'dimrange', 'falloff', 'attenuation']);
  if (rawInner === undefined && rawFalloff === undefined) {
    return null;
  }

  const innerGrids = normalizeRangeToGrids(rawInner ?? 0, gridScaleFt);
  const outerGrids =
    rawFalloff !== undefined && rawFalloff > (rawInner ?? 0)
      ? normalizeRangeToGrids(rawFalloff, gridScaleFt)
      : Math.max(1, innerGrids * 2);

  const rawAngle = readNumberProp(flat, ['visionangle', 'lightangle', 'angle', 'coneangle']);
  const isCone = rawAngle !== undefined && rawAngle > 0 && rawAngle < 350;

  // 默认按常规光源（照明半径内常光、延伸区昏暗）；若名称含强光/照明弹则按强光级
  const isBright = /flare|searchlight|强光|照明弹|探照灯/i.test(item.name ?? '');
  const isDimOnly = /candle|match|lighter|glowstick|蜡烛|火柴|打火机|荧光棒/i.test(item.name ?? '');

  const tier: ParsedLightSource['tier'] = isBright
    ? 'bright'
    : isDimOnly
    ? 'dim_only'
    : 'normal';

  return {
    itemId: item.id,
    name: item.name?.trim() || '场景光源',
    position: item.position,
    tier,
    radiusGrids: tier === 'dim_only' ? 0 : innerGrids,
    extendGrids: outerGrids,
    shape: isCone ? 'cone' : 'circle',
    directionDeg: item.rotation ?? 0,
    coneAngleDeg: isCone ? (rawAngle as number) : 360,
    source: 'smoke_parasitic',
  };
}

const OBSCUREMENT_NAME_RE = /蒸汽|浓烟|迷雾|烟雾|干粉|\bsmoke\b|\bsteam\b/i;
const HEAVY_OBSCUREMENT_NAME_RE = /重浓烟|全隐蔽|50%隐蔽|thick.?smoke/i;

function detectObscurementZone(item: Item, sceneDpi: number): ObscurementZone | null {
  if (!item.visible) return null;
  if (
    item.layer === 'CHARACTER' ||
    item.layer === 'ATTACHMENT' ||
    item.layer === 'TEXT' ||
    item.layer === 'POINTER' ||
    item.layer === 'CONTROL'
  ) {
    return null;
  }
  const meta = item.metadata;
  if (
    meta?.[META_KEYS.HUD_PART] ||
    meta?.[META_KEYS.LIGHT_AURA] ||
    meta?.[META_KEYS.DROPPED_WEAPON]
  ) {
    return null;
  }
  const rawName = item.name ?? '';
  if (/^(HP条:|MZB-)/i.test(rawName)) return null;
  const tag = meta?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  const name = tag?.terrainLabel || rawName;
  const isSmokeOrSteam = tag?.terrainKind === 'gas' || OBSCUREMENT_NAME_RE.test(name);
  if (!isSmokeOrSteam) return null;

  const safeDpi = Math.max(10, sceneDpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  let minX = item.position.x - safeDpi * 0.5;
  let maxX = item.position.x + safeDpi * 0.5;
  let minY = item.position.y - safeDpi * 0.5;
  let maxY = item.position.y + safeDpi * 0.5;

  if (isImage(item) && item.image?.width && item.image?.height && item.grid?.dpi) {
    const unitX = (safeDpi / item.grid.dpi) * sx;
    const unitY = (safeDpi / item.grid.dpi) * sy;
    const wPx = item.image.width * unitX;
    const hPx = item.image.height * unitY;
    const offX = (item.grid.offset?.x ?? item.image.width / 2) * unitX;
    const offY = (item.grid.offset?.y ?? item.image.height / 2) * unitY;
    minX = item.position.x - offX;
    maxX = minX + wPx;
    minY = item.position.y - offY;
    maxY = minY + hPx;
  } else if (isShape(item)) {
    const wPx = Math.abs(item.width * sx);
    const hPx = Math.abs(item.height * sy);
    if (item.shapeType === 'CIRCLE') {
      minX = item.position.x - wPx / 2;
      maxX = item.position.x + wPx / 2;
      minY = item.position.y - hPx / 2;
      maxY = item.position.y + hPx / 2;
    } else {
      minX = item.position.x;
      maxX = item.position.x + wPx;
      minY = item.position.y;
      maxY = item.position.y + hPx;
    }
  }

  return {
    itemId: item.id,
    name: name || '蒸汽/烟雾区',
    minX,
    maxX,
    minY,
    maxY,
    concealment: HEAVY_OBSCUREMENT_NAME_RE.test(name) ? 'total_50' : 'normal_20',
  };
}

function extractMapFloorZone(item: Item, safeDpi: number): SceneFloorZone | null {
  if (item.layer !== 'MAP' || !isImage(item)) return null;
  const imgW = item.image?.width ?? 0;
  const imgH = item.image?.height ?? 0;
  if (imgW <= 0 || imgH <= 0) return null;
  const imgDpi = Math.max(10, item.grid?.dpi || safeDpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  const unitX = (safeDpi / imgDpi) * sx;
  const unitY = (safeDpi / imgDpi) * sy;
  const widthPx = imgW * unitX;
  const heightPx = imgH * unitY;
  const offX = (item.grid?.offset?.x ?? imgW / 2) * unitX;
  const offY = (item.grid?.offset?.y ?? imgH / 2) * unitY;
  const minX = item.position.x - offX;
  const minY = item.position.y - offY;
  const name = item.name || item.id;
  const { floorLevel, elevationFeet } = inferFloorLevelFromName(name);
  return {
    id: item.id,
    name,
    minX,
    minY,
    maxX: minX + widthPx,
    maxY: minY + heightPx,
    floorLevel,
    elevationFeet,
  };
}

function getEnvZoneCenter(item: Item): WorldPoint {
  if (isShape(item) && item.shapeType === 'RECTANGLE') {
    return transformLocalPoint(
      { x: item.width / 2, y: item.height / 2 },
      item.position,
      item.rotation ?? 0,
      item.scale ?? { x: 1, y: 1 }
    );
  }
  if (isCurve(item) && item.points.length > 0) {
    let sx = 0;
    let sy = 0;
    const pts = item.points.map((p) =>
      transformLocalPoint(p, item.position, item.rotation ?? 0, item.scale ?? { x: 1, y: 1 })
    );
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / pts.length, y: sy / pts.length };
  }
  return item.position;
}

const NIGHT_MAP_NAME_RE = /\bnight\b|夜晚|夜版|黑夜|夜间/i;

function dedupeOverlappingFloorZones(zones: SceneFloorZone[], safeDpi: number): SceneFloorZone[] {
  if (zones.length <= 1) return zones;
  const kept: SceneFloorZone[] = [];
  const centerTol = Math.max(safeDpi * 3, 240);

  for (const z of zones) {
    const cx = (z.minX + z.maxX) / 2;
    const cy = (z.minY + z.maxY) / 2;
    const area = Math.max(1, (z.maxX - z.minX) * (z.maxY - z.minY));
    const dupIdx = kept.findIndex((k) => {
      const kcx = (k.minX + k.maxX) / 2;
      const kcy = (k.minY + k.maxY) / 2;
      if (Math.hypot(cx - kcx, cy - kcy) > centerTol) return false;
      const kArea = Math.max(1, (k.maxX - k.minX) * (k.maxY - k.minY));
      const ratio = Math.max(area, kArea) / Math.min(area, kArea);
      return ratio <= 1.35;
    });
    if (dupIdx < 0) {
      kept.push(z);
      continue;
    }
    const existing = kept[dupIdx];
    const existingNight = NIGHT_MAP_NAME_RE.test(existing.name);
    const curNight = NIGHT_MAP_NAME_RE.test(z.name);
    // 同位置叠图优先保留非夜晚（白天）底图
    if (existingNight && !curNight) {
      kept[dupIdx] = z;
    } else if (existingNight === curNight && /\bday\b|白天/i.test(z.name) && !/\bday\b|白天/i.test(existing.name)) {
      kept[dupIdx] = z;
    }
  }
  return kept;
}

/** 从场景物件快照解析全部寄生墙体、开关门、光源、蒸汽/烟雾隐蔽区及多楼层地图映射（纯函数，无额外 IPC） */
export function extractSceneEnvironment(
  items: Item[],
  dpi: number,
  gridScaleFt = 5
): ParsedSceneEnvironment {
  const safeDpi = Math.max(10, dpi);
  const walls: WallSegment[] = [];
  const lights: ParsedLightSource[] = [];
  const obscurementZones: ObscurementZone[] = [];
  const rawFloorZones: SceneFloorZone[] = [];
  const floorLinks: SceneFloorLink[] = [];

  for (const item of items) {
    const envTag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
    if (envTag?.portal?.landingPos) {
      floorLinks.push({
        fromPos: getEnvZoneCenter(item),
        toPos: envTag.portal.landingPos,
        kind: 'portal',
      });
    }
    if (envTag?.fallZone?.landingPos) {
      floorLinks.push({
        fromPos: getEnvZoneCenter(item),
        toPos: envTag.fallZone.landingPos,
        heightFeet: envTag.fallZone.heightFeet,
        kind: 'fall_zone',
      });
    }

    if (item.visible === false) {
      // Smoke & Spectre! 墙体往往本身不可见(visible=false)，因此仅当非墙体隐藏时跳过底图与光源
      const wallSpec = detectWallSpec(item);
      if (wallSpec) {
        const rawSegs = extractRawSegments(item, dpi);
        rawSegs.forEach((s, idx) => {
          if (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) < 2) return;
          walls.push({
            id: `${item.id}_${idx}`,
            itemId: item.id,
            ax: s.a.x,
            ay: s.a.y,
            bx: s.b.x,
            by: s.b.y,
            kind: wallSpec.kind,
            coverOverride: wallSpec.coverOverride,
            source: wallSpec.source,
          });
        });
      }
      continue;
    }

    const fz = extractMapFloorZone(item, safeDpi);
    if (fz) {
      rawFloorZones.push(fz);
    }

    const wallSpec = detectWallSpec(item);
    if (wallSpec) {
      const rawSegs = extractRawSegments(item, dpi);
      rawSegs.forEach((s, idx) => {
        if (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) < 2) return;
        walls.push({
          id: `${item.id}_${idx}`,
          itemId: item.id,
          ax: s.a.x,
          ay: s.a.y,
          bx: s.b.x,
          by: s.b.y,
          kind: wallSpec.kind,
          coverOverride: wallSpec.coverOverride,
          source: wallSpec.source,
        });
      });
    }

    const lightSpec = detectLightSpec(item, gridScaleFt);
    if (lightSpec) {
      lights.push(lightSpec);
    }

    const obscure = detectObscurementZone(item, safeDpi);
    if (obscure) {
      obscurementZones.push(obscure);
    }
  }

  const floorZones = dedupeOverlappingFloorZones(rawFloorZones, safeDpi);

  return {
    dpi: safeDpi,
    walls,
    lights,
    obscurementZones,
    floorZones,
    floorLinks,
  };
}