import { hasStatus } from '../rules/statusRules';
import {
  activateDamoclesInRoster,
  applyDyingRuptureInTransaction,
} from './damagePipeline';
import { segmentIntersectsWall } from '../geometry/raycastCover';
import { extractSceneEnvironment, type WallSegment } from '../geometry/parasiticAdapter';
import { recordCombatStat } from './combatStatsTracker';
import { openScaledModal } from '../rules/uiScale';
import OBR, {
  buildShape,
  buildText,
  isCurve,
  isImage,
  isPath,
  isShape,
  type BoundingBox,
  type Item,
} from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import {
  getShotgunConeCells,
  type ConeDirection8,
  type GridCell,
  type WorldPoint,
} from '../geometry/gridMath';
import { pushUndoSnapshot } from '../rules/actionStateMachine';
import {
  extractRoomRoster,
  extractSceneCombat,
  readRoomRoster,
  resolveExtensionUrl,
  writeTokenCombat,
} from './storage';
import { broadcastLog, broadcastSfx, sendBroadcast } from './broadcast';
import { emitCrossIframeEvent } from './crossIframeBridge';
import { syncTokenHud } from './tokenHudRenderer';
import { META_KEYS as M_KEYS, type EnvTagMetadata } from '../types/metadata';
import { extinguishFireInArea } from '../rules/fireExtinguish';

export const SHOTGUN_CONE_TOOL_ID = 'mzb/shotgun-cone-tool';
const SHOTGUN_CONE_MODE_ID = 'mzb/shotgun-cone-mode';
const ACTION_EXIT_CONE_ID = 'mzb/cone-exit';
const CONTEXT_MENU_AOE_CAPTURE_ID = 'mzb/ctx-aoe-capture';
const CONTEXT_MENU_CANCEL_CONE_ID = 'mzb/ctx-cancel-cone';
const LOCAL_CONE_OVERLAY_KEY = 'mzb/local-cone-overlay';
const OBR_DEFAULT_MOVE_TOOL_ID = 'rodeo.owl.tool.move';
const PENDING_CONE_KEY = 'mzb_pending_cone_shot';

export interface PendingConeShot {
  shooterId: string;
  weaponId?: string;
  weaponName: string;
  damage: string;
  consumeStandard: boolean;
  extinguishFire?: boolean;
  triggerDyingRupture?: boolean;
  roomId?: string;
  createdAt?: number;
}

const PENDING_CONE_TTL_MS = 5 * 60 * 1000;

export function setPendingConeShot(shot: PendingConeShot | null): void {
  try {
    if (!shot) {
      localStorage.removeItem(PENDING_CONE_KEY);
    } else {
      const enriched: PendingConeShot = {
        ...shot,
        roomId: shot.roomId ?? (OBR.isAvailable ? OBR.room.id : undefined),
        createdAt: shot.createdAt ?? Date.now(),
      };
      localStorage.setItem(PENDING_CONE_KEY, JSON.stringify(enriched));
    }
  } catch {
    // 忽略无痕模式存储限制
  }
}

function readPendingConeShot(): PendingConeShot | null {
  try {
    const raw = localStorage.getItem(PENDING_CONE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingConeShot;
    if (
      typeof parsed.createdAt === 'number' &&
      Date.now() - parsed.createdAt > PENDING_CONE_TTL_MS
    ) {
      localStorage.removeItem(PENDING_CONE_KEY);
      return null;
    }
    if (
      OBR.isAvailable &&
      parsed.roomId &&
      OBR.room.id &&
      parsed.roomId !== OBR.room.id
    ) {
      localStorage.removeItem(PENDING_CONE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface ConeTokenSnap {
  id: string;
  name: string;
  position: WorldPoint;
  cells: GridCell[];
}

interface ConeContext {
  dpi: number;
  shooterId: string;
  shooterName: string;
  shooterPos: WorldPoint;
  shooterProfile?: CharacterProfile;
  combatActive: boolean;
  combatRound: number;
  originCell: GridCell;
  tokens: ConeTokenSnap[];
  blockingWalls: WallSegment[];
}

function isBlockedByWall(
  a: WorldPoint,
  b: WorldPoint,
  walls: WallSegment[],
  ignoreItemId?: string
): boolean {
  if (walls.length === 0) return false;
  return walls.some(
    (w) => (!ignoreItemId || w.itemId !== ignoreItemId) && segmentIntersectsWall(a, b, w)
  );
}

const coneSession: {
  active: boolean;
  ctx: ConeContext | null;
  dir: ConeDirection8;
  activeOverlayIds: string[];
  capturedIds: string[];
} = {
  active: false,
  ctx: null,
  dir: 0,
  activeOverlayIds: [],
  capturedIds: [],
};

let coneDrawBusy = false;
let coneDrawDirty = false;

function computeItemSpanGrids(item: Item, sizeGrids: number, dpi: number): number {
  const safeDpi = Math.max(10, dpi);
  if (isImage(item) && item.image?.width && item.grid?.dpi) {
    const w = (item.image.width / item.grid.dpi) * safeDpi * Math.abs(item.scale?.x ?? 1);
    const h = (item.image.height / item.grid.dpi) * safeDpi * Math.abs(item.scale?.y ?? 1);
    if (w > 10 && h > 10) {
      return Math.max(sizeGrids, Math.round(Math.min(w, h) / safeDpi));
    }
  }
  return sizeGrids;
}

function getFootprintFromPos(pos: WorldPoint, span: number, dpi: number): GridCell[] {
  const safeDpi = Math.max(10, dpi);
  const size = Math.max(1, Math.round(span));
  const minX = Math.round(pos.x / safeDpi - size / 2);
  const minY = Math.round(pos.y / safeDpi - size / 2);
  const cells: GridCell[] = [];
  for (let dx = 0; dx < size; dx += 1) {
    for (let dy = 0; dy < size; dy += 1) {
      cells.push({ x: minX + dx, y: minY + dy });
    }
  }
  return cells;
}

function pointInPolygon(pt: WorldPoint, poly: WorldPoint[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function transformLocalPoints(pts: WorldPoint[], item: Item): WorldPoint[] {
  const rad = (item.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = item.scale?.x ?? 1;
  const sy = item.scale?.y ?? 1;
  return pts.map((p) => {
    const lx = p.x * sx;
    const ly = p.y * sy;
    return {
      x: item.position.x + lx * cos - ly * sin,
      y: item.position.y + lx * sin + ly * cos,
    };
  });
}

function extractPathLocalVertices(commands: ReadonlyArray<ReadonlyArray<number>>): WorldPoint[] {
  const pts: WorldPoint[] = [];
  for (const cmd of commands) {
    const op = cmd[0];
    if ((op === 0 || op === 1) && cmd.length >= 3) {
      pts.push({ x: cmd[1], y: cmd[2] });
    } else if ((op === 2 || op === 4) && cmd.length >= 5) {
      pts.push({ x: cmd[3], y: cmd[4] });
    } else if (op === 3 && cmd.length >= 7) {
      pts.push({ x: cmd[5], y: cmd[6] });
    }
  }
  return pts;
}

function toLocalPoint(
  worldPt: WorldPoint,
  origin: WorldPoint,
  rotationDeg: number,
  scale: { x: number; y: number }
): WorldPoint {
  const dx = worldPt.x - origin.x;
  const dy = worldPt.y - origin.y;
  const rad = (-rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  const sx = Math.abs(scale.x) > 1e-4 ? scale.x : 1;
  const sy = Math.abs(scale.y) > 1e-4 ? scale.y : 1;
  return { x: rx / sx, y: ry / sy };
}

function isPointInsideItemGeometry(
  pt: WorldPoint,
  item: Item,
  bounds: BoundingBox,
  padPx: number
): boolean {
  if (isPath(item)) {
    const localPts = extractPathLocalVertices(item.commands);
    if (localPts.length >= 3) {
      const worldPoly = transformLocalPoints(localPts, item);
      if (pointInPolygon(pt, worldPoly)) return true;
      for (const v of worldPoly) {
        if (Math.hypot(pt.x - v.x, pt.y - v.y) <= padPx) return true;
      }
      return false;
    }
  }

  if (isCurve(item) && item.points.length >= 3) {
    const worldPoly = transformLocalPoints(item.points, item);
    if (pointInPolygon(pt, worldPoly)) return true;
    for (const v of worldPoly) {
      if (Math.hypot(pt.x - v.x, pt.y - v.y) <= padPx) return true;
    }
    return false;
  }

  if (isShape(item)) {
    const local = toLocalPoint(pt, item.position, item.rotation, item.scale ?? { x: 1, y: 1 });
    const w = Math.abs(item.width);
    const h = Math.abs(item.height);

    if (item.shapeType === 'CIRCLE') {
      const rx = Math.max(1, w / 2 + padPx);
      const ry = Math.max(1, h / 2 + padPx);
      return (local.x * local.x) / (rx * rx) + (local.y * local.y) / (ry * ry) <= 1.02;
    }
    if (item.shapeType === 'RECTANGLE') {
      return (
        local.x >= -padPx &&
        local.x <= w + padPx &&
        local.y >= -padPx &&
        local.y <= h + padPx
      );
    }
    if (item.shapeType === 'TRIANGLE') {
      const tri: WorldPoint[] = [
        { x: w / 2, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ];
      if (pointInPolygon(local, tri)) return true;
    }
  }

  return (
    pt.x >= bounds.min.x - padPx &&
    pt.x <= bounds.max.x + padPx &&
    pt.y >= bounds.min.y - padPx &&
    pt.y <= bounds.max.y + padPx
  );
}

async function openAoeDodgeModal(params: {
  targetIds: string[];
  sourceLabel: string;
  damage: string;
  shooterId?: string;
}): Promise<void> {
  const aoeEventId = `aoe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const extra: Record<string, string> = {
    modal: 'aoe_dodge',
    targets: params.targetIds.join(','),
    source: params.sourceLabel,
    damage: params.damage,
    eventId: aoeEventId,
  };
  if (params.shooterId) {
    extra.shooterId = params.shooterId;
  }
  const myId = await OBR.player.getId().catch(() => '');
  const broadcastParams = { ...extra };
  delete broadcastParams.modal;
  void emitCrossIframeEvent({
    type: 'OPEN_AOE_MODAL',
    eventId: aoeEventId,
    params: broadcastParams,
    senderId: myId,
  }).catch(() => {});
  await openScaledModal({
    id: POPOVER_IDS.MODAL_ROUTER,
    url: resolveExtensionUrl('modal', extra),
    width: 540,
    height: 580,
  });
}

export async function captureTokensInAoeItems(aoeItems: Item[]): Promise<void> {
  if (aoeItems.length === 0) return;

  const [dpi, allItems, sceneMeta, role] = await Promise.all([
    OBR.scene.grid.getDpi(),
    OBR.scene.items.getItems(),
    OBR.scene.getMetadata(),
    OBR.player.getRole(),
  ]);
  const combat = extractSceneCombat(sceneMeta);
  const hiddenEntryIds = new Set(
    combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
  );
  const isGm = role === 'GM';

  const rootIds = new Set(aoeItems.map((i) => i.id));
  const shapesToTest: Item[] = [...aoeItems];
  for (const it of allItems) {
    if (it.attachedTo && rootIds.has(it.attachedTo) && !rootIds.has(it.id)) {
      if (isShape(it) || isCurve(it) || isPath(it)) {
        shapesToTest.push(it);
      }
    }
  }

  const boundsList = await Promise.all(
    shapesToTest.map((s) => OBR.scene.items.getItemBounds([s.id]))
  );

  const env = extractSceneEnvironment(allItems, dpi);
  const blockingWalls = env.walls.filter((w) => w.kind === 'solid' || w.kind === 'door_closed');
  const shapeCenters = boundsList.map((b) => ({
    x: (b.min.x + b.max.x) / 2,
    y: (b.min.y + b.max.y) / 2,
  }));

  const padPx = Math.max(8, dpi * 0.14);
  const capturedIds: string[] = [];

  for (const item of allItems) {
    if (item.layer !== 'CHARACTER') continue;
    const state = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!state || state.version !== 1) continue;
    if ((state.extraBadges ?? []).includes('dead')) continue;
    if (state.faction === 'enemy' && state.hp <= 0) continue;
    if (state.seizedByTokenId) continue;
    if (!isGm && (state.hiddenFromPlayers || hiddenEntryIds.has(item.id))) continue;

    const pt = item.position;
    let hit = false;
    for (let i = 0; i < shapesToTest.length; i += 1) {
      if (
        isPointInsideItemGeometry(pt, shapesToTest[i], boundsList[i], padPx) &&
        !isBlockedByWall(shapeCenters[i], pt, blockingWalls)
      ) {
        hit = true;
        break;
      }
    }
    if (hit) {
      capturedIds.push(item.id);
    }
  }

  const label = aoeItems[0].name?.trim() || 'AoE 范围模板';
  if (capturedIds.length === 0) {
    await OBR.notification.show(`未在【${label}】内检测到已绑定档案的棋子（可在弹窗手动补选）`, 'INFO');
  }

  await openAoeDodgeModal({
    targetIds: capturedIds,
    sourceLabel: `范围结算：${label}`,
    damage: '4d6',
  });
}

async function clearConeOverlays(): Promise<void> {
  coneSession.activeOverlayIds = [];
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const old = await OBR.scene.local.getItems((it) => Boolean(it.metadata[LOCAL_CONE_OVERLAY_KEY]));
    if (old.length > 0) {
      await OBR.scene.local.deleteItems(old.map((i) => i.id));
    }
  } catch {
    // 忽略瞬时场景切换异常
  }
}

async function loadConeContext(preferredShooterId?: string): Promise<ConeContext | null> {
  const ready = await OBR.scene.isReady();
  if (!ready) return null;

  const [dpi, roomMeta, sceneMeta, allItems, selection, role] = await Promise.all([
    OBR.scene.grid.getDpi(),
    OBR.room.getMetadata(),
    OBR.scene.getMetadata(),
    OBR.scene.items.getItems(),
    OBR.player.getSelection(),
    OBR.player.getRole(),
  ]);

  const roster: RoomRosterMetadata = extractRoomRoster(roomMeta);
  const combat: SceneCombatMetadata = extractSceneCombat(sceneMeta);
  const hiddenEntryIds = new Set(
    combat.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
  );
  const isGm = role === 'GM';
  const env = extractSceneEnvironment(allItems, dpi);
  const blockingWalls = env.walls.filter((w) => w.kind === 'solid' || w.kind === 'door_closed');

  const profileByTokenId = new Map<string, CharacterProfile | undefined>();
  const allSnapById = new Map<string, ConeTokenSnap>();
  const tokens: ConeTokenSnap[] = [];
  for (const it of allItems) {
    if (it.layer !== 'CHARACTER') continue;
    const state = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!state || state.version !== 1) continue;
    const profile: CharacterProfile | undefined = roster.characters[state.charId];
    profileByTokenId.set(it.id, profile);
    const span = computeItemSpanGrids(it, profile?.sizeGrids ?? 1, dpi);
    const snap: ConeTokenSnap = {
      id: it.id,
      name: state.customName ?? profile?.name ?? it.name ?? it.id.slice(0, 6),
      position: it.position,
      cells: getFootprintFromPos(it.position, span, dpi),
    };
    allSnapById.set(it.id, snap);
    if ((state.extraBadges ?? []).includes('dead')) continue;
    if (state.faction === 'enemy' && state.hp <= 0) continue;
    if (state.seizedByTokenId) continue;
    if (!isGm && (state.hiddenFromPlayers || hiddenEntryIds.has(it.id))) continue;
    tokens.push(snap);
  }

  let shooter = preferredShooterId ? allSnapById.get(preferredShooterId) : undefined;
  if (!shooter && selection && selection.length > 0) {
    shooter = allSnapById.get(selection[0]);
  }
  if (!shooter && combat.active && combat.entries[combat.activeIndex]) {
    shooter = allSnapById.get(combat.entries[combat.activeIndex].tokenId);
  }
  if (!shooter) return null;

  const originCell = {
    x: Math.floor(shooter.position.x / dpi),
    y: Math.floor(shooter.position.y / dpi),
  };

  return {
    dpi,
    shooterId: shooter.id,
    shooterName: shooter.name,
    shooterPos: shooter.position,
    shooterProfile: profileByTokenId.get(shooter.id),
    combatActive: combat.active,
    combatRound: combat.round,
    originCell,
    tokens,
    blockingWalls,
  };
}

function pointerToDir8(originWorld: WorldPoint, pointer: WorldPoint): ConeDirection8 {
  const angle = Math.atan2(pointer.y - originWorld.y, pointer.x - originWorld.x);
  const octant = Math.round(angle / (Math.PI / 4));
  const normalized = ((octant % 8) + 8) % 8;
  return normalized as ConeDirection8;
}

async function redrawConeOverlays(): Promise<void> {
  const ctx = coneSession.ctx;
  if (!coneSession.active || !ctx) {
    await clearConeOverlays();
    return;
  }

  const { dpi, originCell, shooterPos, tokens, shooterId, blockingWalls } = ctx;
  const rawConeCells = getShotgunConeCells(originCell, coneSession.dir);
  const coneCells = rawConeCells.filter(
    (c) => !isBlockedByWall(shooterPos, { x: (c.x + 0.5) * dpi, y: (c.y + 0.5) * dpi }, blockingWalls)
  );
  const blockedCellCount = rawConeCells.length - coneCells.length;
  const cellSet = new Set(coneCells.map((c) => `${c.x},${c.y}`));

  const hitTokens = tokens.filter((t) => {
    if (t.id === shooterId) return false;
    const inVisibleCell = t.cells.some((c) => cellSet.has(`${c.x},${c.y}`));
    if (!inVisibleCell) return false;
    if (t.cells.length <= 1) {
      return !isBlockedByWall(shooterPos, t.position, blockingWalls);
    }
    return t.cells.some(
      (c) =>
        cellSet.has(`${c.x},${c.y}`) &&
        !isBlockedByWall(shooterPos, { x: (c.x + 0.5) * dpi, y: (c.y + 0.5) * dpi }, blockingWalls)
    );
  });
  coneSession.capturedIds = hitTokens.map((t) => t.id);

  const meta = { [LOCAL_CONE_OVERLAY_KEY]: true };
  const pad = Math.round(dpi * 0.04);
  const size = dpi - pad * 2;
  const overlays: Item[] = [];

  for (const c of coneCells) {
    overlays.push(
      buildShape()
        .shapeType('RECTANGLE')
        .position({ x: c.x * dpi + pad, y: c.y * dpi + pad })
        .width(size)
        .height(size)
        .fillColor('#ef4444')
        .fillOpacity(0.24)
        .strokeColor('#f87171')
        .strokeOpacity(0.85)
        .strokeWidth(2.5)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  for (const ht of hitTokens) {
    overlays.push(
      buildShape()
        .shapeType('CIRCLE')
        .position(ht.position)
        .width(dpi * 0.92)
        .height(dpi * 0.92)
        .fillColor('#f59e0b')
        .fillOpacity(0.16)
        .strokeColor('#fbbf24')
        .strokeWidth(4)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  const anchorCell = coneCells[coneCells.length - 1] ?? rawConeCells[rawConeCells.length - 1] ?? originCell;
  overlays.push(
    buildText()
      .plainText(
        `霰弹 15尺锥形 (${coneCells.length}格${blockedCellCount > 0 ? `·墙挡${blockedCellCount}格` : ''}) | 覆盖 ${hitTokens.length} 目标 | 左键开火 · Esc取消`
      )
      .textType('PLAIN')
      .fontSize(Math.max(12, Math.round(dpi * 0.12)))
      .fontWeight(700)
      .fillColor('#fef08a')
      .strokeColor('#090b10')
      .strokeWidth(3.5)
      .textAlign('CENTER')
      .width(dpi * 4.0)
      .position({
        x: (anchorCell.x + 0.5) * dpi - dpi * 2.0,
        y: anchorCell.y * dpi - dpi * 0.45,
      })
      .layer('ATTACHMENT')
      .locked(true)
      .disableHit(true)
      .metadata(meta)
      .build()
  );

  const oldIds = coneSession.activeOverlayIds;
  await OBR.scene.local.addItems(overlays);
  coneSession.activeOverlayIds = overlays.map((i) => i.id);
  if (oldIds.length > 0) {
    await OBR.scene.local.deleteItems(oldIds);
  }
}

function scheduleConeRedraw(): void {
  if (coneDrawBusy) {
    coneDrawDirty = true;
    return;
  }
  coneDrawBusy = true;
  void (async () => {
    try {
      do {
        coneDrawDirty = false;
        await redrawConeOverlays();
      } while (coneDrawDirty && coneSession.active);
    } finally {
      coneDrawBusy = false;
    }
  })();
}

export async function activateShotgunConeTool(): Promise<void> {
  await OBR.tool.activateTool(SHOTGUN_CONE_TOOL_ID);
}

export async function exitShotgunConeTool(): Promise<void> {
  coneSession.active = false;
  coneSession.ctx = null;
  setPendingConeShot(null);
  await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_CONE_ID).catch(() => {});
  await clearConeOverlays();
  try {
    await OBR.tool.activateTool(OBR_DEFAULT_MOVE_TOOL_ID);
  } catch {
    // 忽略宿主版本差异
  }
}

export async function registerShotgunConeTool(): Promise<void> {
  const coneIcon = new URL('icons/shotgun-cone.svg', window.location.href).toString();

  // 修复：使用 coordinator: '||' 正确匹配 SHAPE || CURVE || PATH（左键选中 AoE 形状后出现在悬浮图标条）
  await OBR.contextMenu.create({
    id: CONTEXT_MENU_AOE_CAPTURE_ID,
    icons: [
      {
        icon: coneIcon,
        label: '抓取范围内棋子：批量范围闪避',
        filter: {
          some: [
            { key: 'type', value: 'SHAPE', coordinator: '||' },
            { key: 'type', value: 'CURVE', coordinator: '||' },
            { key: 'type', value: 'PATH' },
          ],
        },
      },
    ],
    onClick: async (context) => {
      await captureTokensInAoeItems(context.items);
    },
  });

  await OBR.tool.create({
    id: SHOTGUN_CONE_TOOL_ID,
    icons: [
      {
        icon: coneIcon,
        label: '霰弹枪 15尺锥形 (8格 · 批量范围闪避)',
      },
    ],
    defaultMode: SHOTGUN_CONE_MODE_ID,
  });

  await OBR.tool.createMode({
    id: SHOTGUN_CONE_MODE_ID,
    icons: [
      {
        icon: coneIcon,
        label: '15尺锥形瞄准 (移动旋转 · 左键开火 · Esc退出)',
        filter: { activeTools: [SHOTGUN_CONE_TOOL_ID] },
      },
    ],
    preventDrag: { dragging: true },
    onActivate: async () => {
      coneSession.active = true;
      coneSession.dir = 0;
      await clearConeOverlays();
      await OBR.contextMenu.create({
        id: CONTEXT_MENU_CANCEL_CONE_ID,
        icons: [{ icon: coneIcon, label: '取消霰弹枪锥形瞄准' }],
        onClick: async () => {
          await exitShotgunConeTool();
        },
      });
      const pending = readPendingConeShot();
      coneSession.ctx = await loadConeContext(pending?.shooterId);
      if (coneSession.ctx) {
        scheduleConeRedraw();
        await OBR.notification.show(
          `霰弹锥形瞄准 [${coneSession.ctx.shooterName}]：移动鼠标旋转，左键开火结算，Esc 取消`,
          'INFO'
        );
      } else {
        await OBR.notification.show('请先选中 1 枚已绑定档案的射手棋子', 'WARNING');
      }
    },
    onDeactivate: async () => {
      coneSession.active = false;
      coneSession.ctx = null;
      await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_CONE_ID).catch(() => {});
      await clearConeOverlays();
    },
    onToolMove: async (_context, event) => {
      const ctx = coneSession.ctx;
      if (!coneSession.active || !ctx) return;
      const originWorld = {
        x: (ctx.originCell.x + 0.5) * ctx.dpi,
        y: (ctx.originCell.y + 0.5) * ctx.dpi,
      };
      const nextDir = pointerToDir8(originWorld, event.pointerPosition);
      if (nextDir !== coneSession.dir) {
        coneSession.dir = nextDir;
        scheduleConeRedraw();
      }
    },
    onToolClick: async () => {
      const ctx = coneSession.ctx;
      if (!ctx) return;
      const pending = readPendingConeShot();
      const shooterId = ctx.shooterId;
      const shooterName = ctx.shooterName;
      const weaponName = pending?.weaponName || '霰弹枪';
      const rawConeCells = getShotgunConeCells(ctx.originCell, coneSession.dir);
      const rawCellSet = new Set(rawConeCells.map((c) => `${c.x},${c.y}`));
      const coneCells = rawConeCells.filter(
        (c) =>
          !isBlockedByWall(
            ctx.shooterPos,
            { x: (c.x + 0.5) * ctx.dpi, y: (c.y + 0.5) * ctx.dpi },
            ctx.blockingWalls
          )
      );
      const cellSet = new Set(coneCells.map((c) => `${c.x},${c.y}`));
      const sceneItems = await OBR.scene.items.getItems(
        (it) =>
          it.layer !== 'ATTACHMENT' &&
          Boolean(
            (it.metadata?.[M_KEYS.ENV_TAG] as EnvTagMetadata | undefined)?.destructible?.enabled
          )
      );
      const hitDestrIds: string[] = [];
      for (const dItem of sceneItems) {
        const cx = Math.floor(dItem.position.x / ctx.dpi);
        const cy = Math.floor(dItem.position.y / ctx.dpi);
        if (
          rawCellSet.has(`${cx},${cy}`) &&
          !isBlockedByWall(ctx.shooterPos, dItem.position, ctx.blockingWalls, dItem.id)
        ) {
          hitDestrIds.push(dItem.id);
        }
      }
      const ids = Array.from(new Set([...coneSession.capturedIds, ...hitDestrIds]));
      if (pending?.extinguishFire) {
        await extinguishFireInArea({
          sourceLabel: `${shooterName} · ${weaponName}`,
          predicates: [
            (pt) => {
              const gx = Math.floor(pt.x / ctx.dpi);
              const gy = Math.floor(pt.y / ctx.dpi);
              return (
                cellSet.has(`${gx},${gy}`) &&
                !isBlockedByWall(ctx.shooterPos, pt, ctx.blockingWalls)
              );
            },
          ],
        });
      }
      const damage = pending?.damage || '4d6';

      // 若由底部动作栏「射击 -> 霰弹锥形」触发，确认开火时自动消耗标准动作并扣 1 发弹药
      if (pending?.consumeStandard && pending.shooterId === shooterId) {
        const items = await OBR.scene.items.getItems([shooterId]);
        const shooterItem = items[0];
        const prevState = shooterItem?.metadata[META_KEYS.TOKEN_STATE] as
          | TokenCombatMetadata
          | undefined;
        if (prevState) {
          const nextTurn = pushUndoSnapshot(prevState.turn);
          if (nextTurn.parisExtraSlotAvailable === 'standard') {
            nextTurn.parisExtraSlotAvailable = 'none';
          } else {
            nextTurn.standardUsed = true;
          }
          const nextWeaponStates = { ...prevState.weaponStates };
          let ammoNote = '';
          if (pending.weaponId) {
            const ws = nextWeaponStates[pending.weaponId] ?? {};
            const weaponDef = ctx.shooterProfile?.weapons.find((w) => w.id === pending.weaponId);
            const curAmmo =
              typeof ws.ammo === 'number'
                ? ws.ammo
                : typeof weaponDef?.maxAmmo === 'number'
                ? weaponDef.maxAmmo
                : undefined;
            if (typeof curAmmo === 'number') {
              const nextAmmo = Math.max(0, curAmmo - 1);
              nextWeaponStates[pending.weaponId] = { ...ws, ammo: nextAmmo };
              ammoNote = `（剩余弹药 ${nextAmmo}）`;
              if (curAmmo > nextAmmo && prevState.faction === 'pc') {
                void recordCombatStat({
                  tokenId: shooterId,
                  charId: prevState.charId,
                  name: shooterName,
                  faction: 'pc',
                  delta: { ammoSpent: curAmmo - nextAmmo },
                });
              }
            }
          }
          nextTurn.turnRecords = [
            ...(nextTurn.turnRecords ?? []),
            `【${weaponName}】近距15尺锥形散射${ammoNote}`,
          ];
          let finalState: TokenCombatMetadata = {
            ...prevState,
            weaponStates: nextWeaponStates,
            turn: nextTurn,
            ambushReady: undefined,
            ambushStealthMeta: undefined,
          };
          const shouldRupture =
            pending.triggerDyingRupture ??
            Boolean(
              prevState.faction !== 'enemy' &&
                ctx.shooterProfile?.kind !== 'npc' &&
                (prevState.hp <= 0 || hasStatus(prevState, 'dying')) &&
                !ctx.shooterProfile?.feats.includes('refuse_death')
            );
          let ruptureNotes: string[] = [];
          let ruptureDyingDiff: 'regular' | 'hard' | 'extreme' | undefined;
          let effectiveShooterProf = ctx.shooterProfile;
          if (shouldRupture) {
            const rup = applyDyingRuptureInTransaction(finalState, effectiveShooterProf);
            finalState = rup.nextToken;
            ruptureNotes = rup.notes;
            ruptureDyingDiff = rup.dyingDifficulty;
            if (rup.damoclesShouldActivate && effectiveShooterProf) {
              const { roster: latestRoster } = await readRoomRoster();
              const damRes = await activateDamoclesInRoster(
                latestRoster,
                effectiveShooterProf,
                true
              );
              if (damRes.updatedProfile) {
                effectiveShooterProf = damRes.updatedProfile;
              }
            }
          }
          let conePrimarySfxPlayed = false;
          if (/喷火|火焰|火焰喷射/.test(weaponName)) {
            void broadcastSfx('fx_fire');
            conePrimarySfxPlayed = true;
          } else if (/灭火/.test(weaponName)) {
            void broadcastSfx('fx_extinguish');
            conePrimarySfxPlayed = true;
          } else if (!/蒸汽|喷口|吐息|酸液|毒雾/.test(weaponName)) {
            void broadcastSfx('gun_shotgun');
            conePrimarySfxPlayed = true;
          }
          await writeTokenCombat(shooterId, () => finalState);
          await syncTokenHud(shooterId, finalState, {
            profile: effectiveShooterProf,
            combatRound: ctx.combatRound,
            ...(ctx.combatActive ? { combatActive: true } : {}),
          });
          await broadcastLog(
            'turn',
            `${shooterName} 发动【${weaponName}】近距 15尺锥形散射`,
            `消耗标准动作${ammoNote}，覆盖 ${ids.length} 名目标，进入批量范围闪避结算${
              ruptureNotes.length > 0 ? `；${ruptureNotes.join('；')}` : ''
            }`,
            undefined,
            conePrimarySfxPlayed
          );
          if (ruptureDyingDiff) {
            await sendBroadcast({
              type: 'PROMPT_DYING_CHECK',
              targetTokenId: shooterId,
              difficulty: ruptureDyingDiff,
              reason: '0 HP 濒死强做标准动作导致伤口崩裂',
            });
          }
        }
      }

      await exitShotgunConeTool();
      await openAoeDodgeModal({
        targetIds: ids,
        sourceLabel: `${shooterName} · ${weaponName} 近距锥形(15尺)`,
        damage,
        shooterId,
      });
    },
    onKeyDown: async (_context, event) => {
      if (event.key === 'Escape') {
        await exitShotgunConeTool();
      } else if (event.key === 'r' || event.key === 'R') {
        coneSession.dir = ((coneSession.dir + 1) % 8) as ConeDirection8;
        scheduleConeRedraw();
      }
    },
  });

  await OBR.tool.createAction({
    id: ACTION_EXIT_CONE_ID,
    icons: [
      {
        icon: coneIcon,
        label: '退出霰弹锥形模式',
        filter: { activeTools: [SHOTGUN_CONE_TOOL_ID] },
      },
    ],
    onClick: async () => {
      await exitShotgunConeTool();
    },
  });
}