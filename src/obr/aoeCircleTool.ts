import { openScaledModal } from '../rules/uiScale';
import OBR, {
  buildShape,
  buildText,
  type Item,
} from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import type { WorldPoint } from '../geometry/gridMath';
import { extractRoomRoster, resolveExtensionUrl } from './storage';
import { extinguishFireInArea } from '../rules/fireExtinguish';

export const AOE_CIRCLE_TOOL_ID = 'mzb/aoe-circle-tool';
const AOE_CIRCLE_MODE_ID = 'mzb/aoe-circle-mode';
const ACTION_EXIT_CIRCLE_ID = 'mzb/aoe-circle-exit';
const LOCAL_CIRCLE_OVERLAY_KEY = 'mzb/local-aoe-circle-overlay';
const OBR_DEFAULT_MOVE_TOOL_ID = 'rodeo.owl.tool.move';
const PENDING_CIRCLE_KEY = 'mzb_pending_circle_aoe';

export interface PendingCircleAoe {
  radiusGrids: number;
  sourceLabel: string;
  damage: string;
  extinguishFire?: boolean;
}

const DEFAULT_CIRCLE_AOE: PendingCircleAoe = {
  radiusGrids: 2,
  sourceLabel: '圆形范围爆燃',
  damage: '2d6',
};

export function setPendingCircleAoe(cfg: PendingCircleAoe | null): void {
  try {
    if (!cfg) localStorage.removeItem(PENDING_CIRCLE_KEY);
    else localStorage.setItem(PENDING_CIRCLE_KEY, JSON.stringify(cfg));
  } catch {
    // 忽略无痕模式存储限制
  }
}

function readPendingCircleAoe(): PendingCircleAoe {
  try {
    const raw = localStorage.getItem(PENDING_CIRCLE_KEY);
    if (!raw) return DEFAULT_CIRCLE_AOE;
    const parsed = JSON.parse(raw) as Partial<PendingCircleAoe>;
    return {
      radiusGrids:
        typeof parsed.radiusGrids === 'number' && parsed.radiusGrids > 0
          ? parsed.radiusGrids
          : 2,
      sourceLabel: parsed.sourceLabel?.trim() || DEFAULT_CIRCLE_AOE.sourceLabel,
      damage: parsed.damage?.trim() || DEFAULT_CIRCLE_AOE.damage,
    };
  } catch {
    return DEFAULT_CIRCLE_AOE;
  }
}

interface CircleTokenSnap {
  id: string;
  name: string;
  position: WorldPoint;
}

interface CircleContext {
  dpi: number;
  cfg: PendingCircleAoe;
  tokens: CircleTokenSnap[];
}

const circleSession: {
  active: boolean;
  ctx: CircleContext | null;
  center: WorldPoint | null;
  activeOverlayIds: string[];
  capturedIds: string[];
} = {
  active: false,
  ctx: null,
  center: null,
  activeOverlayIds: [],
  capturedIds: [],
};

let circleDrawBusy = false;
let circleDrawDirty = false;

async function clearCircleOverlays(): Promise<void> {
  circleSession.activeOverlayIds = [];
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const old = await OBR.scene.local.getItems((it) =>
      Boolean(it.metadata[LOCAL_CIRCLE_OVERLAY_KEY])
    );
    if (old.length > 0) {
      await OBR.scene.local.deleteItems(old.map((i) => i.id));
    }
  } catch {
    // 忽略场景切换瞬时错误
  }
}

async function loadCircleContext(): Promise<CircleContext | null> {
  const ready = await OBR.scene.isReady();
  if (!ready) return null;

  const [dpi, roomMeta, items] = await Promise.all([
    OBR.scene.grid.getDpi(),
    OBR.room.getMetadata(),
    OBR.scene.items.getItems((i) => i.layer === 'CHARACTER'),
  ]);

  const roster: RoomRosterMetadata = extractRoomRoster(roomMeta);
  const allDestrItems = await OBR.scene.items.getItems(
    (i) => i.layer !== 'ATTACHMENT' && Boolean((i.metadata?.[META_KEYS.ENV_TAG] as { destructible?: { enabled?: boolean; destroyed?: boolean } } | undefined)?.destructible?.enabled)
  );
  const destructibles: CircleTokenSnap[] = [];
  for (const di of allDestrItems) {
    const dTag = di.metadata?.[META_KEYS.ENV_TAG] as { destructible?: { enabled?: boolean; destroyed?: boolean; label?: string } } | undefined;
    if (!dTag?.destructible?.enabled || dTag.destructible.destroyed) continue;
    destructibles.push({
      id: di.id,
      name: `[物件] ${dTag.destructible.label || di.name || di.id.slice(0, 6)}`,
      position: di.position,
    });
  }
  const tokens: CircleTokenSnap[] = [];

  for (const it of items) {
    const state = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!state || state.version !== 1) continue;
    const profile: CharacterProfile | undefined = roster.characters[state.charId];
    tokens.push({
      id: it.id,
      name: state.customName ?? profile?.name ?? it.name ?? it.id.slice(0, 6),
      position: it.position,
    });
  }

  return {
    dpi: Math.max(10, dpi),
    cfg: readPendingCircleAoe(),
    tokens,
    destructibles,
  } as CircleContext;
}

async function redrawCircleOverlays(): Promise<void> {
  const ctx = circleSession.ctx;
  const center = circleSession.center;
  if (!circleSession.active || !ctx || !center) {
    await clearCircleOverlays();
    return;
  }

  const { dpi, cfg, tokens } = ctx;
  const radiusPx = cfg.radiusGrids * dpi;
  const padPx = dpi * 0.16;

  const hitTokens = tokens.filter(
    (t) => Math.hypot(t.position.x - center.x, t.position.y - center.y) <= radiusPx + padPx
  );
  const hitDestr = (ctx as CircleContext & { destructibles?: CircleTokenSnap[] }).destructibles?.filter(
    (d) => Math.hypot(d.position.x - center.x, d.position.y - center.y) <= radiusPx + padPx
  ) ?? [];
  circleSession.capturedIds = [...hitTokens.map((t) => t.id), ...hitDestr.map((d) => d.id)];

  const meta = { [LOCAL_CIRCLE_OVERLAY_KEY]: true };
  const overlays: Item[] = [];

  overlays.push(
    buildShape()
      .shapeType('CIRCLE')
      .position(center)
      .width(radiusPx * 2)
      .height(radiusPx * 2)
      .fillColor('#ef4444')
      .fillOpacity(0.22)
      .strokeColor('#f87171')
      .strokeOpacity(0.92)
      .strokeWidth(3)
      .layer('ATTACHMENT')
      .locked(true)
      .disableHit(true)
      .metadata(meta)
      .build()
  );

  for (const ht of hitTokens) {
    overlays.push(
      buildShape()
        .shapeType('CIRCLE')
        .position(ht.position)
        .width(dpi * 0.92)
        .height(dpi * 0.92)
        .fillColor('#f59e0b')
        .fillOpacity(0.18)
        .strokeColor('#fbbf24')
        .strokeWidth(4)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  const radiusFt = Math.round(cfg.radiusGrids * 5);
  overlays.push(
    buildText()
      .plainText(
        `${cfg.sourceLabel} (半径 ${radiusFt}尺/${cfg.radiusGrids}格 · ${cfg.damage}) | 覆盖 ${hitTokens.length} 目标 | 左键引爆 · Esc取消`
      )
      .textType('PLAIN')
      .fontSize(Math.max(12, Math.round(dpi * 0.12)))
      .fontWeight(700)
      .fillColor('#fef08a')
      .strokeColor('#090b10')
      .strokeWidth(3.5)
      .textAlign('CENTER')
      .width(dpi * 4.6)
      .position({
        x: center.x - dpi * 2.3,
        y: center.y - radiusPx - dpi * 0.42,
      })
      .layer('ATTACHMENT')
      .locked(true)
      .disableHit(true)
      .metadata(meta)
      .build()
  );

  const oldIds = circleSession.activeOverlayIds;
  await OBR.scene.local.addItems(overlays);
  circleSession.activeOverlayIds = overlays.map((i) => i.id);
  if (oldIds.length > 0) {
    await OBR.scene.local.deleteItems(oldIds);
  }
}

function scheduleCircleRedraw(): void {
  if (circleDrawBusy) {
    circleDrawDirty = true;
    return;
  }
  circleDrawBusy = true;
  void (async () => {
    try {
      do {
        circleDrawDirty = false;
        await redrawCircleOverlays();
      } while (circleDrawDirty);
    } finally {
      circleDrawBusy = false;
    }
  })();
}

export async function exitAoeCircleTool(): Promise<void> {
  circleSession.active = false;
  circleSession.ctx = null;
  circleSession.center = null;
  circleSession.capturedIds = [];
  await clearCircleOverlays();
  try {
    await OBR.tool.activateTool(OBR_DEFAULT_MOVE_TOOL_ID);
  } catch {
    // 忽略切换工具异常
  }
}

export async function activateAoeCircleTool(cfg: PendingCircleAoe): Promise<void> {
  setPendingCircleAoe(cfg);
  await OBR.tool.activateTool(AOE_CIRCLE_TOOL_ID);
  await OBR.tool.activateMode(AOE_CIRCLE_TOOL_ID, AOE_CIRCLE_MODE_ID);
}

export async function registerAoeCircleTool(): Promise<void> {
  const iconUrl = new URL('icons/app-icon.svg', window.location.href).toString();

  await OBR.tool.create({
    id: AOE_CIRCLE_TOOL_ID,
    icons: [{ icon: iconUrl, label: '圆形范围瞄准' }],
    defaultMode: AOE_CIRCLE_MODE_ID,
  });

  await OBR.tool.createAction({
    id: ACTION_EXIT_CIRCLE_ID,
    icons: [
      {
        icon: iconUrl,
        label: '退出圆形瞄准',
        filter: { activeTools: [AOE_CIRCLE_TOOL_ID] },
      },
    ],
    onClick: async () => {
      await exitAoeCircleTool();
    },
  });

  await OBR.tool.createMode({
    id: AOE_CIRCLE_MODE_ID,
    icons: [
      {
        icon: iconUrl,
        label: '选点引爆',
        filter: { activeTools: [AOE_CIRCLE_TOOL_ID] },
      },
    ],
    cursors: [{ cursor: 'crosshair' }],
    onActivate: async () => {
      const ctx = await loadCircleContext();
      if (!ctx) {
        await exitAoeCircleTool();
        return;
      }
      circleSession.active = true;
      circleSession.ctx = ctx;
      circleSession.center = null;
      circleSession.capturedIds = [];
    },
    onDeactivate: async () => {
      circleSession.active = false;
      circleSession.ctx = null;
      circleSession.center = null;
      await clearCircleOverlays();
    },
    onToolMove: (_context, event) => {
      if (!circleSession.active || !circleSession.ctx) return;
      circleSession.center = event.pointerPosition;
      scheduleCircleRedraw();
    },
    onToolClick: async (_context, event) => {
      if (!circleSession.active || !circleSession.ctx) return;
      circleSession.center = event.pointerPosition;
      await redrawCircleOverlays();

      const cfg = circleSession.ctx.cfg;
      const targetIds = [...circleSession.capturedIds];
      const clickCenter = { ...event.pointerPosition };
      const radiusPx = cfg.radiusGrids * circleSession.ctx.dpi;
      if (cfg.extinguishFire) {
        await extinguishFireInArea({
          sourceLabel: cfg.sourceLabel,
          predicates: [
            (pt) => Math.hypot(pt.x - clickCenter.x, pt.y - clickCenter.y) <= radiusPx,
          ],
        });
      }
      await exitAoeCircleTool();

      if (targetIds.length === 0) {
        await OBR.notification.show(
          `【${cfg.sourceLabel}】范围内未命中已绑定棋子（可在弹窗中手动补选）`,
          'INFO'
        );
      }

      await openScaledModal({
        id: POPOVER_IDS.MODAL_ROUTER,
        url: resolveExtensionUrl('modal', {
          modal: 'aoe_dodge',
          targets: targetIds.join(','),
          source: cfg.sourceLabel,
          damage: cfg.damage,
        }),
        width: 540,
        height: 580,
      });
    },
    onKeyDown: async (_context, event) => {
      if (event.key === 'Escape') {
        await exitAoeCircleTool();
      }
    },
  });
}
