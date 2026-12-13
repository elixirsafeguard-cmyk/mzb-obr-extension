import { segmentIntersectsWall } from '../geometry/raycastCover';
import { extractSceneEnvironment } from '../geometry/parasiticAdapter';
import { evaluateSqueezeForUnit, isPointInZoneGeometry } from '../geometry/zoneGeometry';
import { markProgrammaticTokenMove, markProgrammaticTokenMoveLocal, startSceneGuardRuntime } from './plGuardRuntime';
import {
  isUtilityModalRoute,
  readActiveModal,
  shouldIncomingModalPreempt,
  type GuardedModalType,
} from './modalConflictGuard';
import {
  getBottomHudMetrics,
  getClippyBaseMetrics,
  openScaledModal,
  syncActionPopoverSize,
} from '../rules/uiScale';
import OBR, { isImage, type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, POPOVER_IDS, type EnvTagMetadata, type RoomRosterMetadata, type TokenCombatMetadata } from '../types/metadata';
import { resolveExtensionUrl, withObrRetry, writeTokenCombat } from './storage';
import { initGmLeaderElection, isPrimaryGmLeader, waitForObrReady } from './gmLeaderElection';
import { broadcastLog, subscribeBroadcast } from './broadcast';
import { emitCrossIframeEvent, subscribeCrossIframeEvent } from './crossIframeBridge';
import { clearRedCircleFromToken, STATUS_LABELS, getAnomalyById, addOrRefreshStatus, removeStatus } from '../rules/statusRules';
import { startHudIntegrityWatcher, syncTokenHud, syncTokensHudBatch } from './tokenHudRenderer';
import { focusViewportOnToken } from './cameraFocus';
import {
  clearSpectatorMovePreviewLocal,
  exitTacticalMoveToolIfActive,
  handleResumePausedMove,
  registerTacticalMoveTool,
  renderSpectatorMovePreview,
} from './moveTool';
import { registerShotgunConeTool } from './shotgunConeTool';
import { registerTacticalJumpTool } from './jumpTool';
import { registerAoeCircleTool } from './aoeCircleTool';
import {
  doesSegmentCrossWatchZone,
  formatWatchZoneLabel,
  registerReadyWatchZoneMode,
} from './readyWatchZoneTool';
import { startCrossFloorVisionWatcher } from './crossFloorVision';
import {
  collectDifficultTerrainCellSet,
  doesFootprintHitDifficultTerrain,
} from '../rules/difficultTerrain';
import { extractRoomRoster } from './storage';
import {
  inferSfxPlanFromLogEntry,
  playSfx,
  playSfxPlan,
  playSpecificSfxFile,
  refreshRoomSfxConfig,
} from '../rules/sfxEngine';

const CONTEXT_MENU_OPEN_HUD = 'mzb/ctx-toggle-hud';
const CONTEXT_MENU_RED_CIRCLE = 'mzb/ctx-red-circle';
const CONTEXT_MENU_SYNC_HUD = 'mzb/ctx-sync-hud';
const CONTEXT_MENU_ENV_TAG = 'mzb/ctx-env-tag';

export type ModalRouteType =
  | 'red_circle'
  | 'threshold50'
  | 'overload100'
  | 'dying_check'
  | 'aoe_dodge'
  | 'env_tag'
  | 'aoo_prompt'
  | 'opposed_roll'
  | 'combat_loadout'
  | 'surprise_check'
  | 'opening_sc'
  | 'aggro_check'
  | 'inventory'
  | 'sfx_studio'
  | 'weakness_analyze'
  | 'post_combat_summary'
  | 'ready_trigger'
  | 'martial_flex'
  | 'fall_damage'
  | 'feat_select'
  | 'monster_ability';

export async function openExtensionModal(
  modal: ModalRouteType,
  params: Record<string, string>,
  opts?: { fromCrossClient?: boolean; noticeIfDeferred?: string }
): Promise<boolean> {
  const isUtility = isUtilityModalRoute(modal, params);
  if (!isUtility && opts?.fromCrossClient) {
    const readOnly = params.readOnly === '1' || params.spectate === '1';
    const active = readActiveModal();
    if (!shouldIncomingModalPreempt(active, { modal: modal as GuardedModalType, readOnly })) {
      if (opts.noticeIfDeferred) {
        void OBR.notification.show(opts.noticeIfDeferred, 'INFO');
      }
      return false;
    }
  }
  const isWide =
    modal === 'aoe_dodge' || modal === 'aoo_prompt' || modal === 'opposed_roll' || modal === 'combat_loadout' || modal === 'surprise_check' || modal === 'opening_sc' || modal === 'aggro_check' || modal === 'inventory' || modal === 'sfx_studio' || modal === 'weakness_analyze' || modal === 'feat_select' || modal === 'monster_ability';
  const customHeights: Partial<Record<ModalRouteType, number>> = {
    red_circle: 390,
    threshold50: 440,
    overload100: 430,
    dying_check: 430,
    combat_loadout: 520,
    fall_damage: 490,
    feat_select: 620,
    monster_ability: 540,
  };
  const modalHeight = customHeights[modal] ?? (isWide ? 610 : 500);
  await openScaledModal({
    id: isUtility ? POPOVER_IDS.UTILITY_MODAL : POPOVER_IDS.MODAL_ROUTER,
    url: resolveExtensionUrl('modal', { modal, ...params }),
    width: isWide ? 580 : 450,
    height: modalHeight,
  });
  return true;
}

export async function openBottomHudPopover(): Promise<void> {
  const ready = await waitForObrReady();
  if (!ready) return;
  const [vw, vh] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight(),
  ]);
  const { width, height, anchorPosition } = getBottomHudMetrics(vw, vh);

  await OBR.popover.open({
    id: POPOVER_IDS.BOTTOM_HUD,
    url: resolveExtensionUrl('hud'),
    width,
    height,
    anchorReference: 'POSITION',
    anchorPosition,
    anchorOrigin: {
      horizontal: 'CENTER',
      vertical: 'BOTTOM',
    },
    transformOrigin: {
      horizontal: 'CENTER',
      vertical: 'BOTTOM',
    },
    marginThreshold: 6,
    disableClickAway: true,
    hidePaper: true,
  });
  notifyClippyBringToFront();
}

const CLIPPY_ZORDER_CHANNEL = 'mzb_clippy_zorder';
let bringClippyTimer: number | null = null;

function scheduleBringClippyToFront(): void {
  try {
    if (localStorage.getItem('mzb_clippy_mode') === 'hidden') return;
  } catch {
    // ignore
  }
  if (bringClippyTimer !== null) {
    window.clearTimeout(bringClippyTimer);
  }
  bringClippyTimer = window.setTimeout(() => {
    bringClippyTimer = null;
    void (async () => {
      try {
        if (localStorage.getItem('mzb_clippy_mode') === 'hidden') return;
      } catch {
        // ignore
      }
      await OBR.popover.close(POPOVER_IDS.CLIPPY_ASSISTANT).catch(() => {});
      await new Promise((r) => window.setTimeout(r, 40));
      await openClippyPopover().catch(() => {});
    })();
  }, 180);
}

function notifyClippyBringToFront(): void {
  try {
    if (localStorage.getItem('mzb_clippy_mode') === 'hidden') return;
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.location.search.includes('view=background')) {
    scheduleBringClippyToFront();
    return;
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(CLIPPY_ZORDER_CHANNEL);
      ch.postMessage('bring_front');
      ch.close();
    } catch {
      // ignore
    }
  }
}

export async function closeBottomHudPopover(): Promise<void> {
  try {
    localStorage.removeItem('mzb_bottom_hud_alive');
  } catch {
    // ignore
  }
  const ready = await waitForObrReady();
  if (!ready) return;
  await OBR.popover.close(POPOVER_IDS.BOTTOM_HUD).catch(() => {});
}

function readDesiredClippyBaseSize(): { w: number; h: number } {
  try {
    const raw = sessionStorage.getItem('mzb_clippy_desired_size');
    if (raw) {
      const parsed = JSON.parse(raw) as { w?: number; h?: number };
      if (
        typeof parsed.w === 'number' &&
        typeof parsed.h === 'number' &&
        parsed.w >= 110 &&
        parsed.h >= 110
      ) {
        return { w: parsed.w, h: parsed.h };
      }
    }
  } catch {
    // ignore
  }
  return { w: 152, h: 152 };
}

export async function openClippyPopover(customBase?: { w: number; h: number }): Promise<void> {
  const ready = await waitForObrReady();
  if (!ready) return;
  const [vw, vh] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight(),
  ]);
  // 极窄半屏新开 Clippy 时始终从紧凑尺寸起锚，避免残留展开态高度跳过避让计算
  const desired = customBase ?? (vw < 760 ? { w: 152, h: 152 } : readDesiredClippyBaseSize());
  const { width, height, anchorPosition } = getClippyBaseMetrics(vw, vh, desired.w, desired.h);
  await OBR.popover.open({
    id: POPOVER_IDS.CLIPPY_ASSISTANT,
    url: resolveExtensionUrl('clippy'),
    width,
    height,
    anchorReference: 'POSITION',
    anchorPosition,
    anchorOrigin: {
      horizontal: 'RIGHT',
      vertical: 'BOTTOM',
    },
    transformOrigin: {
      horizontal: 'RIGHT',
      vertical: 'BOTTOM',
    },
    marginThreshold: 8,
    disableClickAway: true,
    hidePaper: true,
  });
}

export async function closeClippyPopover(): Promise<void> {
  const ready = await waitForObrReady();
  if (!ready) return;
  await OBR.popover.close(POPOVER_IDS.CLIPPY_ASSISTANT).catch(() => {});
}

function isLocalPreviewPcMode(): boolean {
  try {
    return localStorage.getItem('mzb_gm_preview_pc') === '1';
  } catch {
    return false;
  }
}

function readLocalClaimedChars(): string[] {
  try {
    const rid = OBR.room.id || 'default';
    const raw = localStorage.getItem(`mzb_claimed_chars_${rid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}


const POSITIVE_OR_NEUTRAL_STATUSES = new Set(['invisible', 'incorporeal']);
const CRIMSON_STATUSES = new Set(['bleeding', 'arterial_bleeding', 'dying', 'burning']);
const VIOLET_STATUSES = new Set(['panicked', 'frightened', 'shaken', 'confused', 'fascinated', 'cowering']);

function startSoulsStatusBannerWatcher(
  role: 'GM' | 'PLAYER',
  getRoster: () => RoomRosterMetadata | undefined
): void {
  const prevStatusMap = new Map<string, Set<string>>();
  const prevAnomalyMap = new Map<string, string | undefined>();
  let seeded = false;

  const queue: Array<{ title: string; actor: string; sub: string; tone: 'crimson' | 'violet' | 'amber' }> = [];
  let showing = false;

  const drainQueue = async () => {
    if (showing) return;
    showing = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift()!;
        const [vw, vh] = await Promise.all([
          OBR.viewport.getWidth(),
          OBR.viewport.getHeight(),
        ]).catch(() => [1280, 720]);
        await OBR.popover
          .open({
            id: POPOVER_IDS.SOULS_BANNER,
            url: resolveExtensionUrl('souls_banner', {
              title: next.title,
              actor: next.actor,
              sub: next.sub,
              tone: next.tone,
              t: String(Date.now()),
            }),
            width: Math.min(540, Math.max(360, Math.round(vw * 0.42))),
            height: 126,
            anchorPosition: {
              left: Math.round(vw / 2),
              top: Math.round(vh * 0.22),
            },
            anchorOrigin: { horizontal: 'CENTER', vertical: 'TOP' },
            transformOrigin: { horizontal: 'CENTER', vertical: 'TOP' },
            disableClickAway: true,
            hidePaper: true,
          })
          .catch(() => {});
        await new Promise((r) => window.setTimeout(r, 1500));
      }
    } finally {
      showing = false;
    }
  };

  const seed = async () => {
    try {
      const ready = await OBR.scene.isReady();
      if (!ready) return;
      const items = await OBR.scene.items.getItems();
      prevStatusMap.clear();
      prevAnomalyMap.clear();
      for (const it of items) {
        if (it.layer !== 'CHARACTER') continue;
        const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (!st || st.version !== 1) continue;
        prevStatusMap.set(it.id, new Set(st.statuses.map((x) => x.id)));
        prevAnomalyMap.set(it.id, st.anomalyId);
      }
      seeded = true;
    } catch {
      // ignore
    }
  };

  void seed();
  OBR.scene.onReadyChange((ready) => {
    seeded = false;
    if (ready) void seed();
  });

  OBR.scene.items.onChange((items) => {
    if (!seeded) return;
    const claimed = readLocalClaimedChars();
    const isEffectiveGm = role === 'GM' && !isLocalPreviewPcMode();

    for (const it of items) {
      if (it.layer !== 'CHARACTER') continue;
      const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      if (!st || st.version !== 1) continue;

      const curSet = new Set(st.statuses.map((x) => x.id));
      const oldSet = prevStatusMap.get(it.id);
      const oldAnom = prevAnomalyMap.get(it.id);

      prevStatusMap.set(it.id, curSet);
      prevAnomalyMap.set(it.id, st.anomalyId);

      if (!oldSet) continue;
      const canSee = isEffectiveGm || claimed.includes(st.charId);
      if (!canSee) continue;

      const rosterNow = getRoster();
      const actorName =
        st.customName ?? rosterNow?.characters[st.charId]?.name ?? it.name ?? '调查员';

      // 新增负面状态
      for (const sid of curSet) {
        if (oldSet.has(sid) || POSITIVE_OR_NEUTRAL_STATUSES.has(sid)) continue;
        const label = STATUS_LABELS[sid as keyof typeof STATUS_LABELS] ?? sid;
        const tone: 'crimson' | 'violet' | 'amber' = CRIMSON_STATUSES.has(sid)
          ? 'crimson'
          : VIOLET_STATUSES.has(sid)
          ? 'violet'
          : 'amber';
        queue.push({
          title: label,
          actor: actorName,
          sub: '陷入负面状态',
          tone,
        });
      }

      // 新增疯狂发作
      if (st.anomalyId && st.anomalyId !== oldAnom) {
        const anom = getAnomalyById(st.anomalyId);
        queue.push({
          title: `疯狂发作·${anom.name}`,
          actor: actorName,
          sub: '压力过载 100%',
          tone: 'violet',
        });
      }
    }

    if (queue.length > 0) {
      void drainQueue();
    }
  });
}


function startReadyActionAutoTriggerWatcher(
  role: 'GM' | 'PLAYER',
  getRoster: () => RoomRosterMetadata | undefined
): void {
  const prevSnap = new Map<
    string,
    { x: number; y: number; std: boolean; full: boolean; recLen: number; prone: boolean; hp: number; dying: boolean }
  >();
  const prevLosMap = new Map<string, boolean>();
  const lastTriggerAt = new Map<string, number>();
  let seeded = false;

  const snapOf = (it: Item, st: TokenCombatMetadata) => ({
    x: it.position.x,
    y: it.position.y,
    std: Boolean(st.turn?.standardUsed),
    full: Boolean(st.turn?.fullRoundUsed),
    recLen: st.turn?.turnRecords?.length ?? 0,
    prone: st.statuses.some((x) => x.id === 'prone'),
    hp: st.hp,
    dying: st.statuses.some((x) => x.id === 'dying') || st.hp <= 0,
  });

  const seed = async () => {
    try {
      const ready = await OBR.scene.isReady();
      if (!ready) return;
      const items = await OBR.scene.items.getItems();
      prevSnap.clear();
      prevLosMap.clear();
      for (const it of items) {
        if (it.layer !== 'CHARACTER') continue;
        const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (!st || st.version !== 1) continue;
        prevSnap.set(it.id, snapOf(it, st));
      }
      seeded = true;
    } catch {
      // ignore
    }
  };

  void seed();
  OBR.scene.onReadyChange((ready) => {
    seeded = false;
    if (ready) void seed();
  });

  OBR.scene.items.onChange((items) => {
    if (!seeded) return;
    const boundTokens: Array<{ item: Item; state: TokenCombatMetadata }> = [];
    for (const it of items) {
      if (it.layer !== 'CHARACTER') continue;
      const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      if (st && st.version === 1) {
        boundTokens.push({ item: it, state: st });
      }
    }

    const watchers = boundTokens.filter(
      ({ state }) =>
        state.hp > 0 &&
        state.readyAction?.active &&
        Boolean(state.readyAction.watchTriggerKind)
    );

    const events: Array<{
      item: Item;
      state: TokenCombatMetadata;
      oldPos: { x: number; y: number };
      curPos: { x: number; y: number };
      moved: boolean;
      acted: boolean;
      stoodUp: boolean;
      hurtOrDying: boolean;
    }> = [];

    for (const { item, state } of boundTokens) {
      const old = prevSnap.get(item.id);
      const cur = snapOf(item, state);
      prevSnap.set(item.id, cur);
      if (!old || watchers.length === 0) continue;

      const moved = Math.hypot(cur.x - old.x, cur.y - old.y) > 12;
      const acted =
        (!old.std && cur.std) ||
        (!old.full && cur.full) ||
        cur.recLen > old.recLen;
      const stoodUp = old.prone && !cur.prone;
      const hurtOrDying = cur.hp < old.hp || (!old.dying && cur.dying);

      if (moved || acted || stoodUp || hurtOrDying) {
        events.push({
          item,
          state,
          oldPos: { x: old.x, y: old.y },
          curPos: { x: cur.x, y: cur.y },
          moved,
          acted,
          stoodUp,
          hurtOrDying,
        });
      }
    }

    if (watchers.length === 0 || events.length === 0) return;

    const claimed = readLocalClaimedChars();
    const isEffectiveGm = role === 'GM' && !isLocalPreviewPcMode();
    const now = Date.now();

    void (async () => {
      const dpi = await OBR.scene.grid.getDpi().catch(() => 150);
      const env = extractSceneEnvironment(items, Math.max(10, dpi));
      const walls = (env.walls ?? []).filter((w) => w.kind === 'solid' || w.kind === 'door_closed');

      for (const w of watchers) {
        const isClaimedOwner = claimed.includes(w.state.charId);
        // 双 GM 防风暴：非本人认领角色仅允许全房唯一主控 GM 发起触发；且使用 4s 时间桶确定性 eventId 实现跨端 100% 幂等去重
        const canInitiateTrigger = isClaimedOwner || (isEffectiveGm && isPrimaryGmLeader(true));
        if (!canInitiateTrigger) continue;
        const ra = w.state.readyAction!;
        const kind = ra.watchTriggerKind ?? 'any';

        for (const ev of events) {
          if (ev.item.id === w.item.id) continue;

          // 目标匹配：指定 ID / 任意友军 / 默认任意敌方
          if (ra.watchTargetId === '__any_ally__') {
            if (ev.state.faction !== w.state.faction) continue;
          } else if (ra.watchTargetId) {
            if (ev.item.id !== ra.watchTargetId) continue;
          } else if (ev.state.faction === w.state.faction) {
            continue;
          }

          const losKey = `${w.item.id}->${ev.item.id}`;
          const blockedNow = walls.some((wall) =>
            segmentIntersectsWall(w.item.position, ev.item.position, wall)
          );
          const hadLosBefore = prevLosMap.get(losKey);
          prevLosMap.set(losKey, !blockedNow);

          let reason = '';
          if (kind === 'enter_cell' && ra.watchCell) {
            if (ev.moved) {
              const moverProf = getRoster()?.characters[ev.state.charId];
              const crossRes = doesSegmentCrossWatchZone(
                ev.oldPos,
                ev.curPos,
                ra.watchCell,
                dpi,
                moverProf?.sizeGrids ?? 1
              );
              if (crossRes.crossed && crossRes.entryCell) {
                const entryCenter = {
                  x: (crossRes.entryCell.x + 0.5) * Math.max(10, dpi),
                  y: (crossRes.entryCell.y + 0.5) * Math.max(10, dpi),
                };
                const cellBlocked = walls.some((wall) =>
                  segmentIntersectsWall(w.item.position, entryCenter, wall)
                );
                if (!cellBlocked) {
                  reason = `踏入或穿过了你架枪盯防的${formatWatchZoneLabel(ra.watchCell)}`;
                }
              }
            }
          } else {
            if (blockedNow) continue;
            if (kind === 'enter_los') {
              if (ev.moved && (hadLosBefore === false || hadLosBefore === undefined)) {
                reason = '走出掩体进入了你的视野';
              }
            } else if (kind === 'move') {
              if (ev.moved) reason = '在视野内发生了移动';
            } else if (kind === 'action') {
              if (ev.acted) reason = '在视野内执行了动作';
            } else if (kind === 'stand_up') {
              if (ev.stoodUp) reason = '在视野内从俯卧状态站了起来';
            } else if (kind === 'ally_hurt') {
              if (ev.hurtOrDying) reason = ev.state.hp <= 0 ? '陷入了濒死状态' : '受到了伤害';
            } else {
              if (ev.acted && !ev.moved) reason = '在视野内执行了动作';
              else if (ev.moved && !ev.acted) reason = '在视野内发生了移动';
              else if (ev.stoodUp) reason = '在视野内从俯卧站起';
              else if (ev.moved || ev.acted) reason = '在视野内移动并执行了动作';
            }
          }

          if (!reason) continue;

          const dedupKey = `${w.item.id}:${ev.item.id}`;
          if (now - (lastTriggerAt.get(dedupKey) ?? 0) < 4000) continue;
          lastTriggerAt.set(dedupKey, now);

          const bucket = Math.floor(now / 4000);
          const readyEvId = `rdy_${w.item.id}_${ev.item.id}_${bucket}`;
          const readyParams = {
            eventId: readyEvId,
            watcherId: w.item.id,
            actorId: ev.item.id,
            reason,
          };
          const myId = await OBR.player.getId().catch(() => '');
          void emitCrossIframeEvent({
            type: 'OPEN_READY_TRIGGER_MODAL',
            eventId: readyEvId,
            watcherCharId: w.state.charId,
            params: readyParams,
            senderId: myId,
          }).catch(() => {});
          await openExtensionModal('ready_trigger', readyParams);
          return;
        }
      }
    })();
  });
}


function isPointInZoneItem(pt: { x: number; y: number }, item: Item, dpi: number): boolean {
  return isPointInZoneGeometry(pt, item, dpi);
}

function startZoneEnvAutoSyncWatcher(role: 'GM' | 'PLAYER'): void {
  if (role !== 'GM') return;
  let syncing = false;
  const insideFallZone = new Set<string>();
  const lastFallPromptAt = new Map<string, number>();
  const prevCharPos = new Map<string, { x: number; y: number }>();
  const lastPortalAt = new Map<string, number>();
  let cachedRoster: RoomRosterMetadata | null = null;

  void OBR.room
    .getMetadata()
    .then((meta) => {
      cachedRoster = extractRoomRoster(meta);
    })
    .catch(() => {});
  OBR.room.onMetadataChange((meta) => {
    cachedRoster = extractRoomRoster(meta);
  });

  OBR.scene.onReadyChange(() => {
    insideFallZone.clear();
    lastFallPromptAt.clear();
    prevCharPos.clear();
    lastPortalAt.clear();
  });

  OBR.scene.items.onChange((items) => {
    if (syncing || !isPrimaryGmLeader(true)) return;
    const zones: Array<{
      item: Item;
      kind: 'high_ground' | 'squeeze_half' | 'squeeze_tight' | 'fall_zone' | 'portal';
      tag: EnvTagMetadata;
    }> = [];
    for (const it of items) {
      const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
      if (
        tag?.terrainKind === 'high_ground' ||
        tag?.terrainKind === 'squeeze_half' ||
        tag?.terrainKind === 'squeeze_tight' ||
        tag?.terrainKind === 'fall_zone' ||
        (tag?.terrainKind === 'portal' && Boolean(tag.portal?.landingPos))
      ) {
        zones.push({ item: it, kind: tag.terrainKind, tag });
      }
    }
    if (zones.length === 0) return;

    const allChars: Array<{ item: Item; state?: TokenCombatMetadata }> = [];
    for (const it of items) {
      if (it.layer !== 'CHARACTER') continue;
      const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      allChars.push({ item: it, state: st && st.version === 1 ? st : undefined });
    }
    if (allChars.length === 0) return;

    syncing = true;
    void (async () => {
      try {
        const dpi = await OBR.scene.grid.getDpi().catch(() => 150);
        const now = Date.now();
        if (!cachedRoster) {
          const meta = await OBR.room.getMetadata().catch(() => null);
          if (meta) cachedRoster = extractRoomRoster(meta);
        }

        // 预先统计每个配置了拥挤上限的狭窄区域内，当前满足触发体型的存活单位人数
        const crowdCountByZoneId = new Map<string, number>();
        for (const z of zones) {
          if (z.kind !== 'squeeze_half' || !(z.tag.squeezeCrowdLimit && z.tag.squeezeCrowdLimit > 0)) {
            continue;
          }
          const minSiz = z.tag.squeezeMinSiz && z.tag.squeezeMinSiz > 0 ? z.tag.squeezeMinSiz : 0;
          let count = 0;
          for (const { item: chItem, state: chState } of allChars) {
            if (!chState || chState.hp <= 0) continue;
            if (!isPointInZoneItem({ x: chItem.position.x, y: chItem.position.y }, z.item, dpi)) {
              continue;
            }
            const chSiz = cachedRoster?.characters[chState.charId]?.stats.siz ?? 50;
            if (minSiz === 0 || chSiz >= minSiz) {
              count += 1;
            }
          }
          crowdCountByZoneId.set(z.item.id, count);
        }

        const hasAnySqueezeZone = zones.some(
          (z) => z.kind === 'squeeze_half' || z.kind === 'squeeze_tight'
        );

        for (const { item, state } of allChars) {
          const oldPos = prevCharPos.get(item.id);
          const curPos = { x: item.position.x, y: item.position.y };
          prevCharPos.set(item.id, curPos);
          const movedSincePrev =
            oldPos !== undefined && Math.hypot(curPos.x - oldPos.x, curPos.y - oldPos.y) > 6;

          let inHigh = false;
          const hitSqueezeZones: Array<{ id: string; tag: EnvTagMetadata }> = [];
          let hitFallZone: { item: Item; tag: EnvTagMetadata } | null = null;
          let hitPortal: { item: Item; tag: EnvTagMetadata } | null = null;
          for (const z of zones) {
            if (!isPointInZoneItem(curPos, z.item, dpi)) continue;
            if (z.kind === 'high_ground') inHigh = true;
            if (z.kind === 'squeeze_half' || z.kind === 'squeeze_tight') {
              hitSqueezeZones.push({ id: z.item.id, tag: z.tag });
            }
            if (z.kind === 'fall_zone' && !hitFallZone) hitFallZone = { item: z.item, tag: z.tag };
            if (z.kind === 'portal' && !hitPortal) hitPortal = { item: z.item, tag: z.tag };
          }

          // 1. 楼梯 / 梯子跨图传送门（对所有 CHARACTER 棋子生效，无论是否绑定战斗卡；仅主动移入时触发，防刷新误传与乒乓）
          if (hitPortal?.tag.portal?.landingPos && movedSincePrev) {
            const lastTp = lastPortalAt.get(item.id) ?? 0;
            if (now - lastTp > 1800) {
              const dst = hitPortal.tag.portal.landingPos;
              lastPortalAt.set(item.id, now);
              prevCharPos.set(item.id, { x: dst.x, y: dst.y });
              markProgrammaticTokenMove(item.id);
              await withObrRetry(() =>
                OBR.scene.items.updateItems([item.id], (drafts) => {
                  for (const d of drafts) {
                    d.position = { x: dst.x, y: dst.y };
                  }
                })
              );
              const syncIds: string[] = [];
              if (state) {
                syncIds.push(item.id);
                const carriedId = state.carryingAlly?.targetTokenId;
                if (carriedId) {
                  lastPortalAt.set(carriedId, now);
                  prevCharPos.set(carriedId, { x: dst.x, y: dst.y + Math.round(dpi * 0.22) });
                  markProgrammaticTokenMove(carriedId);
                  await withObrRetry(() =>
                    OBR.scene.items.updateItems([carriedId], (drafts) => {
                      for (const d of drafts) {
                        d.position = { x: dst.x, y: dst.y + Math.round(dpi * 0.22) };
                      }
                    })
                  ).catch(() => {});
                  syncIds.push(carriedId);
                }
              }
              if (syncIds.length > 0) {
                await syncTokensHudBatch({ tokenIds: syncIds }).catch(() => {});
              }
              const actorLabel = state?.customName || item.name || '单位';
              const fromLabel = hitPortal.tag.terrainLabel || hitPortal.item.name || '楼梯/梯子';
              const toLabel = hitPortal.tag.portal.landingLabel || '目标楼层';
              void OBR.notification
                .show(`【${actorLabel}】经由「${fromLabel}」抵达「${toLabel}」`, 'INFO')
                .catch(() => {});
              continue;
            }
          }

          if (!state) continue;

          const isUnitFlying = Boolean(
            state.flying || (state.extraBadges ?? []).includes('flying')
          );
          if (hitFallZone && !isUnitFlying) {
            const pairKey = `${item.id}:${hitFallZone.item.id}`;
            const last = lastFallPromptAt.get(pairKey) ?? 0;
            if (!insideFallZone.has(pairKey) && now - last > 3500) {
              insideFallZone.add(pairKey);
              lastFallPromptAt.set(pairKey, now);
              const fz = hitFallZone.tag.fallZone;
              const params: Record<string, string> = {
                tokenId: item.id,
                heightFeet: String(fz?.heightFeet ?? 10),
                reason: hitFallZone.tag.terrainLabel || hitFallZone.item.name || '踩出高空坠落边缘',
              };
              if (fz?.landingPos) {
                params.landingX = String(fz.landingPos.x);
                params.landingY = String(fz.landingPos.y);
              }
              if (fz?.landingLabel) params.landingLabel = fz.landingLabel;
              if (fz?.cushionedLanding) params.cushioned = '1';
              void openExtensionModal('fall_damage', params, { fromCrossClient: true });
            }
          } else {
            for (const key of Array.from(insideFallZone)) {
              if (key.startsWith(`${item.id}:`)) insideFallZone.delete(key);
            }
          }

          const unitSiz = cachedRoster?.characters[state.charId]?.stats.siz ?? 50;
          const { inHalf, inTight } = evaluateSqueezeForUnit(
            hitSqueezeZones,
            unitSiz,
            crowdCountByZoneId
          );

          const hasHalf = state.statuses.some((x) => x.id === 'squeezing_half');
          const hasTight = state.statuses.some((x) => x.id === 'squeezing_tight');
          const needHighChange = Boolean(state.onHighGround) !== inHigh && zones.some((z) => z.kind === 'high_ground');
          const needHalfChange = hasHalf !== inHalf && hasAnySqueezeZone;
          const needTightChange = hasTight !== inTight && hasAnySqueezeZone;

          if (!needHighChange && !needHalfChange && !needTightChange) continue;

          let latestSyncedState: TokenCombatMetadata | undefined;
          await writeTokenCombat(item.id, (prev) => {
            const base = prev ?? state;
            let nextStatuses = [...base.statuses];
            if (needHalfChange) {
              nextStatuses = inHalf
                ? addOrRefreshStatus(nextStatuses, { id: 'squeezing_half' })
                : removeStatus(nextStatuses, 'squeezing_half');
            }
            if (needTightChange) {
              nextStatuses = inTight
                ? addOrRefreshStatus(nextStatuses, { id: 'squeezing_tight' })
                : removeStatus(nextStatuses, 'squeezing_tight');
            }
            const next: TokenCombatMetadata = {
              ...base,
              onHighGround: needHighChange ? inHigh : base.onHighGround,
              statuses: nextStatuses,
            };
            latestSyncedState = next;
            return next;
          });
          if (latestSyncedState) {
            await syncTokenHud(item.id, latestSyncedState).catch(() => {});
          }

          if ((needTightChange && inTight) || (needHalfChange && inHalf && !hasTight)) {
            const actorLabel = state.customName || cachedRoster?.characters[state.charId]?.name || item.name || '单位';
            const statusName = inTight ? '极度拥挤（半速+攻防2惩）' : '狭窄受限（半速+攻防1惩）';
            void OBR.notification
              .show(`[地形] 【${actorLabel}】(体型 ${unitSiz}) 进入狭窄区域，陷入【${statusName}】`, 'INFO')
              .catch(() => {});
          }
        }
      } finally {
        window.setTimeout(() => {
          syncing = false;
        }, 180);
      }
    })();
  });
}

export function startBackgroundRuntime(): void {
  if (!OBR.isAvailable) return;

  OBR.onReady(async () => {
    initGmLeaderElection();
    void syncActionPopoverSize();
    const iconUrl = new URL('icons/app-icon.svg', window.location.href).toString();
    const role = await OBR.player.getRole();
    const myPlayerId = await OBR.player.getId();

    await registerTacticalMoveTool();
    await registerShotgunConeTool();
    await registerTacticalJumpTool();
    await registerAoeCircleTool();
    await registerReadyWatchZoneMode();
    let cachedSfxRoster: RoomRosterMetadata | undefined;
    void refreshRoomSfxConfig();
    void OBR.room.getMetadata().then((m) => {
      cachedSfxRoster = extractRoomRoster(m);
    });
    OBR.room.onMetadataChange((m) => {
      cachedSfxRoster = extractRoomRoster(m);
      void refreshRoomSfxConfig();
    });
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const zCh = new BroadcastChannel(CLIPPY_ZORDER_CHANNEL);
        zCh.onmessage = (ev) => {
          if (ev.data === 'bring_front') {
            scheduleBringClippyToFront();
          }
        };
      } catch {
        // ignore
      }
    }
    try {
      localStorage.removeItem('mzb_clippy_alive');
    } catch {
      // ignore
    }
    const ensureClippyOpened = () => {
      try {
        if (localStorage.getItem('mzb_clippy_mode') === 'hidden') return;
        if (localStorage.getItem('mzb_clippy_alive') === '1') return;
        void openClippyPopover().catch(() => {});
      } catch {
        void openClippyPopover().catch(() => {});
      }
    };
    window.setTimeout(ensureClippyOpened, 800);
    window.setTimeout(ensureClippyOpened, 2200);

    // 监听视口分辨率/分屏缩放变化，实时把 Clippy 与底部动作栏重新锚定到最新视口内，防止缩放/半屏后飞出屏幕
    let lastVpW = 0;
    let lastVpH = 0;
    const syncPopoversOnViewportChange = async () => {
      try {
        const [vw, vh] = await Promise.all([
          OBR.viewport.getWidth(),
          OBR.viewport.getHeight(),
        ]);
        if (!Number.isFinite(vw) || !Number.isFinite(vh) || vw < 200 || vh < 200) return;
        if (lastVpW === 0 && lastVpH === 0) {
          lastVpW = vw;
          lastVpH = vh;
          return;
        }
        if (Math.abs(vw - lastVpW) < 8 && Math.abs(vh - lastVpH) < 8) return;
        lastVpW = vw;
        lastVpH = vh;
        void syncActionPopoverSize();
        const clippyHidden = (() => {
          try {
            return localStorage.getItem('mzb_clippy_mode') === 'hidden';
          } catch {
            return false;
          }
        })();
        const hudAlive = (() => {
          try {
            return localStorage.getItem('mzb_bottom_hud_alive') === '1';
          } catch {
            return false;
          }
        })();
        if (hudAlive) {
          await OBR.popover.close(POPOVER_IDS.BOTTOM_HUD).catch(() => {});
          await new Promise((r) => window.setTimeout(r, 40));
          await openBottomHudPopover().catch(() => {});
        }
        if (!clippyHidden) {
          await OBR.popover.close(POPOVER_IDS.CLIPPY_ASSISTANT).catch(() => {});
          await new Promise((r) => window.setTimeout(r, 40));
          // 极窄半屏缩放时以紧凑尺寸重锚到底部动作栏上方，确保不遮挡动作栏最右列按钮
          await openClippyPopover(vw < 760 ? { w: 152, h: 152 } : undefined).catch(() => {});
        }
      } catch {
        // ignore transient viewport read errors
      }
    };
    void syncPopoversOnViewportChange();
    window.setInterval(() => {
      void syncPopoversOnViewportChange();
    }, 1200);

    const seenToastIds = new Set<string>();
    const seenSfxEventIds = new Set<string>();
    subscribeBroadcast((payload) => {
      if (payload.type === 'FOCUS_TOKEN') {
        void clearSpectatorMovePreviewLocal();
        void exitTacticalMoveToolIfActive(payload.tokenId);
        void focusViewportOnToken(payload.tokenId, { showTurnRing: true });
      } else if (payload.type === 'PLAY_SFX') {
        if (seenSfxEventIds.has(payload.eventId)) return;
        seenSfxEventIds.add(payload.eventId);
        if (seenSfxEventIds.size > 200) seenSfxEventIds.clear();
        if (payload.cues && payload.cues.length > 0) {
          void playSfxPlan(payload.cues);
        } else if (payload.file) {
          void playSpecificSfxFile(payload.file);
        } else {
          void playSfx(payload.slot);
        }
        if (payload.toastText) {
          void OBR.notification.show(payload.toastText, 'INFO');
        }
      } else if (payload.type === 'LOG') {
        const entry = payload.entry;
        if (seenToastIds.has(entry.id)) return;
        seenToastIds.add(entry.id);
        if (seenToastIds.size > 200) seenToastIds.clear();
        if (
          entry.kind === 'turn' ||
          entry.kind === 'damage' ||
          entry.kind === 'stress' ||
          entry.kind === 'red_circle' ||
          entry.kind === 'roll'
        ) {
          const full = entry.detail ? `${entry.title}｜${entry.detail}` : entry.title;
          const text = full.length > 92 ? `${full.slice(0, 90)}…` : full;
          const variant =
            entry.kind === 'damage' || entry.kind === 'red_circle' ? 'WARNING' : 'INFO';
          void OBR.notification.show(text, variant);
        }
        const sfxPlan = inferSfxPlanFromLogEntry(entry, cachedSfxRoster);
        if (sfxPlan.length > 0) {
          void playSfxPlan(sfxPlan);
        }
      }
    });

    const seenModalEventIds = new Set<string>();
    subscribeCrossIframeEvent((payload) => {
      if (payload.type === 'GUARD_EXEMPT_MOVE') {
        markProgrammaticTokenMoveLocal(payload.tokenId);
        return;
      }

      if (payload.type === 'SPECTATE_MOVE_PREVIEW') {
        if (payload.senderId === myPlayerId) return;
        void renderSpectatorMovePreview(payload);
        return;
      }

      if (payload.type === 'RESUME_TACTICAL_MOVE') {
        void handleResumePausedMove(payload.pauseId, payload.action, payload.moverTokenId);
        return;
      }

      if (payload.type === 'OPEN_LOADOUT_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal('combat_loadout', {
          surprise: payload.surprise ? '1' : '0',
        });
        return;
      }

      if (payload.type === 'OPEN_SURPRISE_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal('surprise_check', {});
        return;
      }

      if (payload.type === 'OPEN_SC_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal('opening_sc', {});
        return;
      }

      if (payload.type === 'OPEN_AGGRO_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal(
          'aggro_check',
          { monsterTokenId: payload.monsterTokenId },
          {
            fromCrossClient: true,
            noticeIfDeferred: '怪物进入仇恨研判窗口（因你正在处理危急检定，已避免覆盖当前窗口）',
          }
        );
        return;
      }

      if (payload.type === 'OPEN_WEAKNESS_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal(
          'weakness_analyze',
          {
            actorId: payload.actorId,
            targetId: payload.targetId,
            viewOnly: '1',
            spectate: '1',
            eventId: payload.eventId,
          },
          {
            fromCrossClient: true,
            noticeIfDeferred: '队友正在进行弱点看破（已保留你当前窗口，不被旁观弹窗打断）',
          }
        );
        return;
      }

      if (payload.type === 'OPEN_AOE_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        const effectiveGm = role === 'GM' && !isLocalPreviewPcMode();
        void openExtensionModal(
          'aoe_dodge',
          {
            ...payload.params,
            eventId: payload.eventId,
            readOnly: effectiveGm ? '0' : '1',
          },
          {
            fromCrossClient: true,
            noticeIfDeferred: '场上触发范围闪避结算（已避免覆盖你当前的危急结算窗）',
          }
        );
        return;
      }

      if (payload.type === 'OPEN_MONSTER_ABILITY_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        const effectiveGm = role === 'GM' && !isLocalPreviewPcMode();
        void openExtensionModal(
          'monster_ability',
          {
            casterId: payload.casterId,
            weaponId: payload.weaponId,
            targetId: payload.targetId ?? '',
            eventId: payload.eventId,
            readOnly: effectiveGm ? '0' : '1',
          },
          {
            fromCrossClient: true,
            noticeIfDeferred: '敌方正在施放特殊招式（已避免覆盖你当前的危急结算窗）',
          }
        );
        return;
      }

      if (payload.type === 'OPEN_POST_COMBAT_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal('post_combat_summary', {}, { fromCrossClient: true });
        return;
      }

      if (payload.type === 'OPEN_READY_TRIGGER_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        const claimed = readLocalClaimedChars();
        const effectiveGm = role === 'GM' && !isLocalPreviewPcMode();
        const canOperate = Boolean(
          effectiveGm || (payload.watcherCharId && claimed.includes(payload.watcherCharId))
        );
        void openExtensionModal(
          'ready_trigger',
          {
            ...payload.params,
            readOnly: canOperate ? '0' : '1',
          },
          {
            fromCrossClient: true,
            noticeIfDeferred: '场上触发准备动作插队（已避免覆盖你当前的危急结算窗）',
          }
        );
        return;
      }

      if (payload.type === 'OPEN_AOO_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        if (seenModalEventIds.size > 120) seenModalEventIds.clear();

        const claimed = readLocalClaimedChars();
        const effectiveGm = role === 'GM' && !isLocalPreviewPcMode();
        const hasBoundAttacker = payload.attackerCharIds.some((cid) =>
          claimed.includes(cid)
        );
        const isBoundProvoker = Boolean(
          payload.provokerCharId && claimed.includes(payload.provokerCharId)
        );
        const canOperate = effectiveGm || hasBoundAttacker || isBoundProvoker;

        const modalParams: Record<string, string> = {
          eventId: payload.eventId,
          provokerId: payload.provokerId,
          attackers: payload.attackerIds.join(','),
          reason: payload.reason,
          readOnly: canOperate ? '0' : '1',
        };
        if (payload.pauseId) modalParams.pauseId = payload.pauseId;
        if (typeof payload.remainingSteps === 'number') {
          modalParams.remainingSteps = String(payload.remainingSteps);
        }
        void openExtensionModal('aoo_prompt', modalParams, {
          fromCrossClient: true,
          noticeIfDeferred: '场上触发借机攻击对抗（已避免覆盖你当前的危急结算窗口）',
        });
        return;
      }

      if (payload.type === 'OPEN_REACTION_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        if (seenModalEventIds.size > 120) seenModalEventIds.clear();

        const claimed = readLocalClaimedChars();
        const effectiveGm = role === 'GM' && !isLocalPreviewPcMode();
        const isBoundDefender = Boolean(
          payload.defenderCharId && claimed.includes(payload.defenderCharId)
        );
        const canOperate = effectiveGm || isBoundDefender;

        void openExtensionModal(
          'opposed_roll',
          {
            ...payload.params,
            eventId: payload.eventId,
            readOnly: canOperate ? '0' : '1',
          },
          {
            fromCrossClient: true,
            noticeIfDeferred: '场上发起近战/战技对抗（已避免覆盖你当前的危急结算窗口）',
          }
        );
      }
    });

    await OBR.contextMenu.create({
      id: CONTEXT_MENU_OPEN_HUD,
      icons: [
        {
          icon: iconUrl,
          label: '打开孟子战斗动作栏',
          filter: {
            every: [{ key: 'layer', value: 'CHARACTER' }],
            max: 1,
          },
        },
      ],
      onClick: async () => {
        await openBottomHudPopover();
      },
    });

    startSceneGuardRuntime(role === 'GM' ? 'GM' : 'PLAYER', myPlayerId);
    startSoulsStatusBannerWatcher(role === 'GM' ? 'GM' : 'PLAYER', () => cachedSfxRoster);
    startReadyActionAutoTriggerWatcher(role === 'GM' ? 'GM' : 'PLAYER', () => cachedSfxRoster);
    startZoneEnvAutoSyncWatcher(role === 'GM' ? 'GM' : 'PLAYER');
    startCrossFloorVisionWatcher(role === 'GM' ? 'GM' : 'PLAYER', myPlayerId);
    startHudIntegrityWatcher(role === 'GM' ? 'GM' : 'PLAYER');

    if (role === 'GM') {
      await OBR.contextMenu.create({
        id: CONTEXT_MENU_RED_CIRCLE,
        icons: [
          {
            icon: iconUrl,
            label: '施加 / 解除仇恨锁定',
            filter: {
              every: [{ key: 'layer', value: 'CHARACTER' }],
              max: 1,
            },
          },
        ],
        onClick: async (context) => {
          const target = context.items[0];
          if (!target) return;
          const tokenState = target.metadata[META_KEYS.TOKEN_STATE] as
            | TokenCombatMetadata
            | undefined;
          if (!tokenState) {
            await OBR.notification.show('该棋子尚未绑定角色档案，请先在侧栏「档案」中绑定', 'WARNING');
            return;
          }
          if (tokenState.redCircle.active) {
            const cleared = clearRedCircleFromToken(tokenState);
            await writeTokenCombat(target.id, () => cleared);
            await syncTokenHud(target.id, cleared);
            await broadcastLog(
              'red_circle',
              `${target.name || '目标'} 仇恨锁定已解除`,
              '已解除仇恨锁定与对应的措手不及状态'
            );
          } else {
            const lockNonce = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            await writeTokenCombat(target.id, (prev) =>
              prev
                ? {
                    ...prev,
                    redCircle: {
                      ...prev.redCircle,
                      powChecked: false,
                      pendingCheckNonce: lockNonce,
                    },
                  }
                : prev
            );
            await openExtensionModal('red_circle', { tokenId: target.id, lockNonce });
          }
        },
      });

      await OBR.contextMenu.create({
        id: CONTEXT_MENU_SYNC_HUD,
        icons: [
          {
            icon: iconUrl,
            label: '刷新血条/SAN/压力条',
            filter: {
              every: [{ key: 'layer', value: 'CHARACTER' }],
            },
          },
        ],
        onClick: async (context) => {
          for (const item of context.items) {
            const tokenState = item.metadata[META_KEYS.TOKEN_STATE] as
              | TokenCombatMetadata
              | undefined;
            if (tokenState) {
              await syncTokenHud(item.id, tokenState);
            }
          }
        },
      });

      await OBR.contextMenu.create({
        id: CONTEXT_MENU_ENV_TAG,
        icons: [
          {
            icon: iconUrl,
            label: '标注门/掩体血量、墙体与光源',
            filter: {
              max: 1,
            },
          },
        ],
        onClick: async (context) => {
          const target = context.items[0];
          if (!target) return;
          await openExtensionModal('env_tag', { itemId: target.id });
        },
      });

      // 监听棋子移动：自动检测踩入/离开困难地形格并切换减速状态
      const lastOnDifficult = new Map<string, boolean>();
      let diffTimer: ReturnType<typeof setTimeout> | null = null;
      let diffSyncing = false;

      const syncDifficultTerrainOverlap = async (items: Item[]) => {
        if (diffSyncing || !isPrimaryGmLeader(true)) return;
        diffSyncing = true;
        try {
          const ready = await OBR.scene.isReady();
          if (!ready) return;
          const [dpi, roomMeta] = await Promise.all([
            OBR.scene.grid.getDpi(),
            OBR.room.getMetadata(),
          ]);
          const safeDpi = Math.max(10, dpi);
          const difficultCells = collectDifficultTerrainCellSet(items, safeDpi);
          const roster = extractRoomRoster(roomMeta);

          for (const item of items) {
            if (item.layer !== 'CHARACTER') continue;
            const state = item.metadata[META_KEYS.TOKEN_STATE] as
              | TokenCombatMetadata
              | undefined;
            if (!state || state.version !== 1) continue;

            const profile = roster.characters[state.charId];
            let span: number = profile?.sizeGrids ?? 1;
            if (span >= 1 && isImage(item) && item.image?.width && item.grid?.dpi) {
              const w = (item.image.width / item.grid.dpi) * safeDpi * Math.abs(item.scale?.x ?? 1);
              const h = (item.image.height / item.grid.dpi) * safeDpi * Math.abs(item.scale?.y ?? 1);
              if (w > 10 && h > 10) {
                span = Math.max(span, Math.round(Math.min(w, h) / safeDpi));
              }
            }
            const cellSpan = span < 1 ? 1 : Math.round(span);
            const ax =
              span < 1
                ? Math.floor(item.position.x / safeDpi)
                : Math.round(item.position.x / safeDpi - cellSpan / 2);
            const ay =
              span < 1
                ? Math.floor(item.position.y / safeDpi)
                : Math.round(item.position.y / safeDpi - cellSpan / 2);
            const cells: Array<{ x: number; y: number }> = [];
            for (let dx = 0; dx < cellSpan; dx += 1) {
              for (let dy = 0; dy < cellSpan; dy += 1) {
                cells.push({ x: ax + dx, y: ay + dy });
              }
            }

            const onNow = doesFootprintHitDifficultTerrain(cells, difficultCells);
            const wasOn = lastOnDifficult.get(item.id) ?? false;
            lastOnDifficult.set(item.id, onNow);

            const name = state.customName ?? profile?.name ?? item.name ?? '角色';
            if (onNow && !state.inDifficultTerrain) {
              await writeTokenCombat(item.id, (prev) => (prev ? { ...prev, inDifficultTerrain: true } : prev));
              await broadcastLog(
                'status',
                `${name} 踩入困难地形`,
                '已自动切换为半速移动标尺并禁用 5 尺快步'
              );
            } else if (!onNow && wasOn && state.inDifficultTerrain) {
              await writeTokenCombat(item.id, (prev) => (prev ? { ...prev, inDifficultTerrain: false } : prev));
              await broadcastLog(
                'status',
                `${name} 离开困难地形`,
                '已恢复常规移动标尺与 5 尺快步'
              );
            }
          }
        } finally {
          diffSyncing = false;
        }
      };

      OBR.scene.items.onChange((items) => {
        if (diffTimer) clearTimeout(diffTimer);
        diffTimer = setTimeout(() => {
          void syncDifficultTerrainOverlap(items);
        }, 220);
      });
    }
  });
}
