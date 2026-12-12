import OBR, {
  buildLine,
  buildShape,
  buildText,
  type Item,
} from '@owlbear-rodeo/sdk';
import type { GridCell, WorldPoint } from '../geometry/gridMath';
import { extractSceneEnvironment, type WallSegment } from '../geometry/parasiticAdapter';
import { segmentIntersectsWall } from '../geometry/raycastCover';
import { consumeActionInTurn } from '../rules/actionStateMachine';
import type { ComputedActionMeta } from '../types/actionStateMachine';
import {
  META_KEYS,
  type CharacterProfile,
  type ReadyTriggerKind,
  type ReadyWatchCellZone,
  type TokenCombatMetadata,
} from '../types/metadata';
import { AOE_CIRCLE_TOOL_ID } from './aoeCircleTool';
import { broadcastLog, broadcastSfx, sendBroadcast } from './broadcast';
import { activateDamoclesInRoster, applyDyingRuptureInTransaction } from './damagePipeline';
import {
  extractRoomRoster,
  extractSceneCombat,
  withObrRetry,
  writeTokenCombat,
} from './storage';
import { syncTokenHud } from './tokenHudRenderer';

export const READY_WATCH_ZONE_MODE_ID = 'mzb/ready-watch-zone-mode';
export const READY_WATCH_ZONE_META_KEY = 'mzb/ready-watch-zone';
const LOCAL_READY_PREVIEW_KEY = 'mzb/local-ready-watch-preview';
const CONTEXT_MENU_CANCEL_READY_WATCH_ID = 'mzb/ctx-cancel-ready-watch';
const OBR_DEFAULT_MOVE_TOOL_ID = 'rodeo.owl.tool.move';
const PENDING_READY_WATCH_KEY = 'mzb_pending_ready_watch';

export interface PendingReadyWatchSetup {
  watcherTokenId: string;
  watcherName: string;
  watchTargetId?: string;
  watchTargetLabel?: string;
  radiusGrids: 0 | 1;
  triggerKind: ReadyTriggerKind;
  actionMeta: ComputedActionMeta;
  weaponId?: string;
  weaponName?: string;
  damageExpr?: string;
}

export function setPendingReadyWatchSetup(cfg: PendingReadyWatchSetup | null): void {
  try {
    if (!cfg) localStorage.removeItem(PENDING_READY_WATCH_KEY);
    else localStorage.setItem(PENDING_READY_WATCH_KEY, JSON.stringify(cfg));
  } catch {
    // 忽略存储限制
  }
}

function readPendingReadyWatchSetup(): PendingReadyWatchSetup | null {
  try {
    const raw = localStorage.getItem(PENDING_READY_WATCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingReadyWatchSetup>;
    if (!parsed || !parsed.watcherTokenId || !parsed.actionMeta) return null;
    return {
      watcherTokenId: parsed.watcherTokenId,
      watcherName: parsed.watcherName || '调查员',
      watchTargetId: parsed.watchTargetId,
      watchTargetLabel: parsed.watchTargetLabel,
      radiusGrids: parsed.radiusGrids === 1 ? 1 : 0,
      triggerKind: parsed.triggerKind ?? 'watch_cell',
      actionMeta: parsed.actionMeta,
      weaponId: parsed.weaponId,
      weaponName: parsed.weaponName,
      damageExpr: parsed.damageExpr,
    };
  } catch {
    return null;
  }
}

/** 判断单个网格坐标是否落在警戒区内 */
export function doesCellFallInWatchZone(cell: GridCell, zone: ReadyWatchCellZone): boolean {
  const r = zone.radiusGrids === 1 ? 1 : 0;
  return Math.abs(cell.x - zone.col) <= r && Math.abs(cell.y - zone.row) <= r;
}

/** 判断移动棋子的占地矩形是否触碰警戒区 */
export function doesTokenFootprintHitWatchZone(
  anchorCell: GridCell,
  spanGrids: number,
  zone: ReadyWatchCellZone
): boolean {
  const span = Math.max(1, Math.round(spanGrids));
  const r = zone.radiusGrids === 1 ? 1 : 0;
  const minAx = anchorCell.x;
  const maxAx = anchorCell.x + span - 1;
  const minAy = anchorCell.y;
  const maxAy = anchorCell.y + span - 1;

  const minZx = zone.col - r;
  const maxZx = zone.col + r;
  const minZy = zone.row - r;
  const maxZy = zone.row + r;

  return !(maxAx < minZx || minAx > maxZx || maxAy < minZy || minAy > maxZy);
}

/**
 * 检测从 oldPos 到 curPos 的位移线段是否踏入或穿过警戒区（支持自由拖拽一步跨过门口警戒格）
 */
export function doesSegmentCrossWatchZone(
  oldPos: WorldPoint,
  curPos: WorldPoint,
  zone: ReadyWatchCellZone,
  dpi: number,
  moverSizeGrids = 1
): { crossed: boolean; entryCell: GridCell | null } {
  const safeDpi = Math.max(10, dpi);
  const distPx = Math.hypot(curPos.x - oldPos.x, curPos.y - oldPos.y);
  if (distPx <= 12) {
    return { crossed: false, entryCell: null };
  }

  const r = zone.radiusGrids === 1 ? 1 : 0;
  const halfMoverPad = Math.max(0, (Math.max(1, Math.round(moverSizeGrids)) - 1) * 0.5 * safeDpi);
  // 收缩 4% 避免擦边误触相邻平行走廊格
  const inset = safeDpi * 0.04;
  const minX = (zone.col - r) * safeDpi - halfMoverPad + inset;
  const maxX = (zone.col + r + 1) * safeDpi + halfMoverPad - inset;
  const minY = (zone.row - r) * safeDpi - halfMoverPad + inset;
  const maxY = (zone.row + r + 1) * safeDpi + halfMoverPad - inset;

  const startInside =
    oldPos.x >= minX && oldPos.x <= maxX && oldPos.y >= minY && oldPos.y <= maxY;
  if (startInside) {
    // 起点已在警戒区内：仅当在警戒区内继续移动超过半格时触发，防止原地微调误触
    if (distPx < safeDpi * 0.45) {
      return { crossed: false, entryCell: null };
    }
    const curCell: GridCell = {
      x: Math.floor(curPos.x / safeDpi),
      y: Math.floor(curPos.y / safeDpi),
    };
    const clamped: GridCell = {
      x: Math.max(zone.col - r, Math.min(zone.col + r, curCell.x)),
      y: Math.max(zone.row - r, Math.min(zone.row + r, curCell.y)),
    };
    return { crossed: true, entryCell: clamped };
  }

  // Liang-Barsky 线段与 AABB 相交测试
  const dx = curPos.x - oldPos.x;
  const dy = curPos.y - oldPos.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const u = q / p;
    if (p < 0) {
      if (u > t1) return false;
      if (u > t0) t0 = u;
    } else {
      if (u < t0) return false;
      if (u < t1) t1 = u;
    }
    return true;
  };

  if (
    !clip(-dx, oldPos.x - minX) ||
    !clip(dx, maxX - oldPos.x) ||
    !clip(-dy, oldPos.y - minY) ||
    !clip(dy, maxY - oldPos.y)
  ) {
    return { crossed: false, entryCell: null };
  }

  const entryX = oldPos.x + dx * Math.min(1, t0 + 0.01);
  const entryY = oldPos.y + dy * Math.min(1, t0 + 0.01);
  const rawCell: GridCell = {
    x: Math.floor(entryX / safeDpi),
    y: Math.floor(entryY / safeDpi),
  };
  const entryCell: GridCell = {
    x: Math.max(zone.col - r, Math.min(zone.col + r, rawCell.x)),
    y: Math.max(zone.row - r, Math.min(zone.row + r, rawCell.y)),
  };
  return { crossed: true, entryCell };
}

export function formatWatchZoneLabel(zone: ReadyWatchCellZone): string {
  const scope = zone.radiusGrids === 1 ? '3×3警戒区' : '警戒格';
  return `${scope}(${zone.col}, ${zone.row})`;
}

/** 清理指定观察者（或全场所有观察者）遗留在地图上的警戒格叠加框 */
export async function clearReadyWatchZoneOverlay(watcherTokenId?: string): Promise<void> {
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const matched = await OBR.scene.items.getItems((it) => {
      const meta = it.metadata?.[READY_WATCH_ZONE_META_KEY] as
        | { watcherTokenId?: string }
        | undefined;
      if (!meta) return false;
      return watcherTokenId ? meta.watcherTokenId === watcherTokenId : true;
    });
    if (matched.length > 0) {
      await withObrRetry(() => OBR.scene.items.deleteItems(matched.map((i) => i.id)));
    }
  } catch {
    // 忽略无权限或切场异常
  }
}

/** 在地图上生成架枪警戒区持久可视化框 */
export async function spawnReadyWatchZoneOverlay(params: {
  watcherTokenId: string;
  watcherName: string;
  zone: ReadyWatchCellZone;
  dpi: number;
  createdRound: number;
}): Promise<void> {
  const { watcherTokenId, watcherName, zone, dpi, createdRound } = params;
  const safeDpi = Math.max(10, dpi);
  await clearReadyWatchZoneOverlay(watcherTokenId);

  const r = zone.radiusGrids === 1 ? 1 : 0;
  const span = r * 2 + 1;
  const pad = Math.round(safeDpi * 0.04);
  const topLeftX = (zone.col - r) * safeDpi + pad;
  const topLeftY = (zone.row - r) * safeDpi + pad;
  const boxSize = span * safeDpi - pad * 2;
  const cx = (zone.col + 0.5) * safeDpi;
  const cy = (zone.row + 0.5) * safeDpi;
  const arm = Math.round(safeDpi * 0.24);

  const sharedMeta = {
    [READY_WATCH_ZONE_META_KEY]: {
      watcherTokenId,
      createdRound,
    },
  };

  const rectItem = buildShape()
    .name(`警戒区：${watcherName}`)
    .shapeType('RECTANGLE')
    .position({ x: topLeftX, y: topLeftY })
    .width(boxSize)
    .height(boxSize)
    .fillColor('#f59e0b')
    .fillOpacity(0.14)
    .strokeColor('#dc2626')
    .strokeOpacity(0.9)
    .strokeWidth(3)
    .strokeDash([10, 6])
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata(sharedMeta)
    .build();

  const crossH = buildLine()
    .startPosition({ x: cx - arm, y: cy })
    .endPosition({ x: cx + arm, y: cy })
    .strokeColor('#dc2626')
    .strokeOpacity(0.88)
    .strokeWidth(2.5)
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata(sharedMeta)
    .build();

  const crossV = buildLine()
    .startPosition({ x: cx, y: cy - arm })
    .endPosition({ x: cx, y: cy + arm })
    .strokeColor('#dc2626')
    .strokeOpacity(0.88)
    .strokeWidth(2.5)
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata(sharedMeta)
    .build();

  const labelText = buildText()
    .textType('PLAIN')
    .plainText(`架枪警戒：${watcherName}`)
    .position({ x: topLeftX, y: topLeftY - Math.round(safeDpi * 0.2) })
    .fontSize(Math.max(14, Math.round(safeDpi * 0.14)))
    .fontWeight(700)
    .fillColor('#fef08a')
    .strokeColor('#7f1d1d')
    .strokeWidth(3)
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata(sharedMeta)
    .build();

  try {
    await withObrRetry(() => OBR.scene.items.addItems([rectItem, crossH, crossV, labelText]));
  } catch {
    // 忽略只读权限降级
  }
}

const watchSession: {
  active: boolean;
  dpi: number;
  watcherPos: WorldPoint | null;
  walls: WallSegment[];
  hoverCell: GridCell | null;
  radiusGrids: 0 | 1;
  previewIds: string[];
  executing: boolean;
} = {
  active: false,
  dpi: 150,
  watcherPos: null,
  walls: [],
  hoverCell: null,
  radiusGrids: 0,
  previewIds: [],
  executing: false,
};

let previewBusy = false;
let previewDirty = false;

async function clearLocalWatchPreview(): Promise<void> {
  const tracked = [...watchSession.previewIds];
  watchSession.previewIds = [];
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const found = await OBR.scene.local.getItems((it) => Boolean(it.metadata?.[LOCAL_READY_PREVIEW_KEY]));
    const ids = Array.from(new Set([...tracked, ...found.map((i) => i.id)]));
    if (ids.length > 0) {
      await OBR.scene.local.deleteItems(ids);
    }
  } catch {
    // ignore
  }
}

async function redrawWatchPreview(): Promise<void> {
  if (!watchSession.active || !watchSession.hoverCell) {
    await clearLocalWatchPreview();
    return;
  }
  const { dpi, hoverCell, radiusGrids, watcherPos, walls } = watchSession;
  const safeDpi = Math.max(10, dpi);
  const r = radiusGrids;
  const span = r * 2 + 1;
  const pad = Math.round(safeDpi * 0.04);
  const topLeftX = (hoverCell.x - r) * safeDpi + pad;
  const topLeftY = (hoverCell.y - r) * safeDpi + pad;
  const boxSize = span * safeDpi - pad * 2;
  const center: WorldPoint = {
    x: (hoverCell.x + 0.5) * safeDpi,
    y: (hoverCell.y + 0.5) * safeDpi,
  };

  const blocked =
    watcherPos !== null &&
    walls.some((wall) => segmentIntersectsWall(watcherPos, center, wall));

  const meta = { [LOCAL_READY_PREVIEW_KEY]: true };
  const strokeColor = blocked ? '#9ca3af' : '#dc2626';
  const fillColor = blocked ? '#6b7280' : '#f59e0b';
  const scopeTxt = r === 1 ? '3×3警戒区' : '单格警戒';
  const tipTxt = blocked
    ? `${scopeTxt} (${hoverCell.x},${hoverCell.y}) [视线被墙阻挡]`
    : `点击锁定${scopeTxt} (${hoverCell.x},${hoverCell.y}) [按R切范围 / Esc取消]`;

  const rect = buildShape()
    .shapeType('RECTANGLE')
    .position({ x: topLeftX, y: topLeftY })
    .width(boxSize)
    .height(boxSize)
    .fillColor(fillColor)
    .fillOpacity(0.24)
    .strokeColor(strokeColor)
    .strokeOpacity(0.95)
    .strokeWidth(3)
    .strokeDash([8, 5])
    .layer('ATTACHMENT')
    .locked(true)
    .disableHit(true)
    .metadata(meta)
    .build();

  const items: Item[] = [rect];
  if (watcherPos) {
    items.push(
      buildLine()
        .startPosition(watcherPos)
        .endPosition(center)
        .strokeColor(strokeColor)
        .strokeOpacity(0.65)
        .strokeWidth(2)
        .strokeDash([6, 6])
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }
  items.push(
    buildText()
      .textType('PLAIN')
      .plainText(tipTxt)
      .position({ x: topLeftX, y: topLeftY - Math.round(safeDpi * 0.24) })
      .fontSize(Math.max(14, Math.round(safeDpi * 0.14)))
      .fontWeight(700)
      .fillColor(blocked ? '#e5e7eb' : '#fef08a')
      .strokeColor('#111827')
      .strokeWidth(3)
      .layer('ATTACHMENT')
      .locked(true)
      .disableHit(true)
      .metadata(meta)
      .build()
  );

  await clearLocalWatchPreview();
  if (!watchSession.active) return;
  watchSession.previewIds = items.map((i) => i.id);
  await OBR.scene.local.addItems(items);
}

function scheduleWatchPreviewRedraw(): void {
  if (previewBusy) {
    previewDirty = true;
    return;
  }
  previewBusy = true;
  void (async () => {
    try {
      do {
        previewDirty = false;
        await redrawWatchPreview();
      } while (previewDirty);
    } finally {
      previewBusy = false;
    }
  })();
}

export async function activateReadyWatchZoneTool(cfg: PendingReadyWatchSetup): Promise<void> {
  setPendingReadyWatchSetup(cfg);
  await OBR.tool.activateTool(AOE_CIRCLE_TOOL_ID);
  await OBR.tool.activateMode(AOE_CIRCLE_TOOL_ID, READY_WATCH_ZONE_MODE_ID);
}

export async function exitReadyWatchZoneTool(toastText?: string): Promise<void> {
  const wasActive = watchSession.active;
  watchSession.active = false;
  watchSession.hoverCell = null;
  setPendingReadyWatchSetup(null);
  try {
    await OBR.tool.activateTool(OBR_DEFAULT_MOVE_TOOL_ID);
  } catch {
    // ignore
  }
  await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_READY_WATCH_ID).catch(() => {});
  await clearLocalWatchPreview();
  if (toastText && wasActive) {
    await OBR.notification.show(toastText, 'INFO').catch(() => {});
  }
}

async function commitReadyWatchCellSelection(cell: GridCell): Promise<void> {
  if (watchSession.executing) return;
  const setup = readPendingReadyWatchSetup();
  if (!setup) {
    await exitReadyWatchZoneTool();
    return;
  }

  watchSession.executing = true;
  try {
    const [dpi, roomMeta, sceneMeta, watcherItems] = await Promise.all([
      OBR.scene.grid.getDpi().catch(() => 150),
      OBR.room.getMetadata(),
      OBR.scene.getMetadata(),
      OBR.scene.items.getItems([setup.watcherTokenId]),
    ]);
    const watcherItem = watcherItems[0];
    const state = watcherItem?.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!watcherItem || !state || state.version !== 1) {
      await exitReadyWatchZoneTool('未找到架枪角色棋子');
      return;
    }

    const safeDpi = Math.max(10, dpi);
    const center: WorldPoint = {
      x: (cell.x + 0.5) * safeDpi,
      y: (cell.y + 0.5) * safeDpi,
    };
    const blocked = watchSession.walls.some((wall) =>
      segmentIntersectsWall(watcherItem.position, center, wall)
    );
    if (blocked) {
      void broadcastSfx('ui_error');
      await OBR.notification.show('视线被实墙或关闭的门阻挡，无法架枪盯住该格', 'WARNING');
      return;
    }

    const roster = extractRoomRoster(roomMeta);
    const combat = extractSceneCombat(sceneMeta);
    const profile: CharacterProfile | undefined = roster.characters[state.charId];
    const zone: ReadyWatchCellZone = {
      col: cell.x,
      row: cell.y,
      radiusGrids: watchSession.radiusGrids,
    };
    const zoneLabel = formatWatchZoneLabel(zone);
    const targetDesc = setup.watchTargetLabel || '任意敌方';
    const trigText = `${targetDesc}经过${zoneLabel}`;
    const actText = setup.weaponName
      ? `使用【${setup.weaponName}】立即拦截`
      : '立即插队执行预备拦截';

    const nextTurn = consumeActionInTurn(state.turn, setup.actionMeta);
    nextTurn.turnRecords = [...(nextTurn.turnRecords ?? []), `准备动作(${trigText})`];

    let nextState: TokenCombatMetadata = {
      ...state,
      readyAction: {
        active: true,
        triggerKind: setup.triggerKind,
        triggerText: trigText,
        preparedAction: actText,
        weaponId: setup.weaponId,
        weaponName: setup.weaponName,
        damageExpr: setup.damageExpr,
        createdRound: combat.round,
        watchTargetId: setup.watchTargetId || undefined,
        watchTriggerKind: 'enter_cell',
        watchCell: zone,
        hadMovedBeforeReady: Boolean(
          state.turn.moveUsed ||
            (state.turn.distanceMoved ?? 0) > 0 ||
            state.turn.fiveFootStepUsed
        ),
      },
      turn: nextTurn,
    };

    let effectiveProf = profile;
    let rupNotes: string[] = [];
    let rupDiff: 'regular' | 'hard' | 'extreme' | undefined;
    if (setup.actionMeta.triggersDyingRuptureWarning) {
      const rup = applyDyingRuptureInTransaction(nextState, effectiveProf);
      nextState = rup.nextToken;
      rupNotes = rup.notes;
      rupDiff = rup.dyingDifficulty;
      if (rup.damoclesShouldActivate) {
        const damRes = await activateDamoclesInRoster(roster, effectiveProf, true);
        if (damRes.updatedProfile) effectiveProf = damRes.updatedProfile;
      }
    }

    void broadcastSfx('ready_lock');
    await writeTokenCombat(watcherItem.id, () => nextState);
    await syncTokenHud(watcherItem.id, nextState, {
      profile: effectiveProf,
      combatRound: combat.round,
      ...(combat.active ? { combatActive: true } : {}),
    });
    await spawnReadyWatchZoneOverlay({
      watcherTokenId: watcherItem.id,
      watcherName: setup.watcherName,
      zone,
      dpi: safeDpi,
      createdRound: combat.round,
    });

    const roundPrefix = combat.active ? `[第${combat.round}轮] ` : '';
    await broadcastLog(
      'status',
      `${roundPrefix}${setup.watcherName} 声明【准备动作：架枪警戒】`,
      `警戒位置：${zoneLabel}｜监测目标：${targetDesc}｜预备动作：${actText}${
        rupNotes.length > 0 ? `；${rupNotes.join('；')}` : ''
      }（目标踏入或穿过该区域时自动弹出拦截窗）`,
      undefined,
      true
    );

    if (rupDiff) {
      await sendBroadcast({
        type: 'PROMPT_DYING_CHECK',
        targetTokenId: watcherItem.id,
        difficulty: rupDiff,
        reason: '0 HP 濒死强做标准动作导致伤口崩裂',
      });
    }

    await exitReadyWatchZoneTool();
  } finally {
    watchSession.executing = false;
  }
}

export async function registerReadyWatchZoneMode(): Promise<void> {
  const iconUrl = new URL('icons/app-icon.svg', window.location.href).toString();

  await OBR.tool.createMode({
    id: READY_WATCH_ZONE_MODE_ID,
    icons: [
      {
        icon: iconUrl,
        label: '点击地图格子设置架枪警戒 (按 R 切换单格/3×3，Esc 取消)',
        filter: { activeTools: [AOE_CIRCLE_TOOL_ID] },
      },
    ],
    preventDrag: { dragging: true },
    onActivate: async () => {
      const setup = readPendingReadyWatchSetup();
      watchSession.active = true;
      watchSession.hoverCell = null;
      watchSession.radiusGrids = setup?.radiusGrids === 1 ? 1 : 0;
      await clearLocalWatchPreview();

      const [dpi, allItems] = await Promise.all([
        OBR.scene.grid.getDpi().catch(() => 150),
        OBR.scene.items.getItems().catch(() => [] as Item[]),
      ]);
      const safeDpi = Math.max(10, dpi);
      watchSession.dpi = safeDpi;
      const env = extractSceneEnvironment(allItems, safeDpi);
      watchSession.walls = (env.walls ?? []).filter(
        (w) => w.kind === 'solid' || w.kind === 'door_closed'
      );
      const watcherItem = setup
        ? allItems.find((i) => i.id === setup.watcherTokenId)
        : undefined;
      watchSession.watcherPos = watcherItem ? watcherItem.position : null;

      await OBR.contextMenu.create({
        id: CONTEXT_MENU_CANCEL_READY_WATCH_ID,
        icons: [{ icon: iconUrl, label: '取消架枪选格' }],
        onClick: async () => {
          await exitReadyWatchZoneTool('已取消架枪选格');
        },
      });

      await OBR.notification
        .show(
          `请在地图点击要盯防的格子（当前：${watchSession.radiusGrids === 1 ? '3×3区域' : '单格'}；按 R 切换大小，Esc 取消）`,
          'INFO'
        )
        .catch(() => {});
    },
    onDeactivate: async () => {
      watchSession.active = false;
      watchSession.hoverCell = null;
      await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_READY_WATCH_ID).catch(() => {});
      await clearLocalWatchPreview();
    },
    onToolMove: async (_context, event) => {
      if (!watchSession.active) return;
      const safeDpi = Math.max(10, watchSession.dpi);
      const nextCell: GridCell = {
        x: Math.floor(event.pointerPosition.x / safeDpi),
        y: Math.floor(event.pointerPosition.y / safeDpi),
      };
      if (
        watchSession.hoverCell &&
        watchSession.hoverCell.x === nextCell.x &&
        watchSession.hoverCell.y === nextCell.y
      ) {
        return;
      }
      watchSession.hoverCell = nextCell;
      scheduleWatchPreviewRedraw();
    },
    onToolClick: async (_context, event) => {
      if (!watchSession.active) return;
      const safeDpi = Math.max(10, watchSession.dpi);
      const clickedCell: GridCell = {
        x: Math.floor(event.pointerPosition.x / safeDpi),
        y: Math.floor(event.pointerPosition.y / safeDpi),
      };
      await commitReadyWatchCellSelection(clickedCell);
    },
    onKeyDown: async (_context, event) => {
      if (event.key === 'Escape' || event.key === 'Esc') {
        await exitReadyWatchZoneTool('已取消架枪选格');
      } else if (event.key === 'r' || event.key === 'R') {
        watchSession.radiusGrids = watchSession.radiusGrids === 1 ? 0 : 1;
        scheduleWatchPreviewRedraw();
      }
    },
  });
}
