import { markProgrammaticTokenMoveLocal, startSceneGuardRuntime } from './plGuardRuntime';
import {
  getBottomHudMetrics,
  getClippyBaseMetrics,
  openScaledModal,
  syncActionPopoverSize,
} from '../rules/uiScale';
import OBR, { isImage, type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, POPOVER_IDS, type RoomRosterMetadata, type TokenCombatMetadata } from '../types/metadata';
import { resolveExtensionUrl, writeTokenCombat } from './storage';
import { broadcastLog, subscribeBroadcast } from './broadcast';
import { subscribeCrossIframeEvent } from './crossIframeBridge';
import { clearRedCircleFromToken } from '../rules/statusRules';
import { syncTokenHud } from './tokenHudRenderer';
import { focusViewportOnToken } from './cameraFocus';
import { handleResumePausedMove, registerTacticalMoveTool, renderSpectatorMovePreview, clearSpectatorMovePreviewLocal } from './moveTool';
import { registerShotgunConeTool } from './shotgunConeTool';
import { registerAoeCircleTool } from './aoeCircleTool';
import {
  collectDifficultTerrainCellSet,
  doesFootprintHitDifficultTerrain,
} from '../rules/difficultTerrain';
import { extractRoomRoster } from './storage';
import { inferSfxPlanFromLogEntry, playSfx, playSfxPlan, refreshRoomSfxConfig } from '../rules/sfxEngine';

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
  | 'post_combat_summary';

export async function openExtensionModal(
  modal: ModalRouteType,
  params: Record<string, string>
): Promise<void> {
  const isWide =
    modal === 'aoe_dodge' || modal === 'aoo_prompt' || modal === 'opposed_roll' || modal === 'combat_loadout' || modal === 'surprise_check' || modal === 'opening_sc' || modal === 'aggro_check' || modal === 'inventory' || modal === 'sfx_studio' || modal === 'weakness_analyze';
  await openScaledModal({
    id: POPOVER_IDS.MODAL_ROUTER,
    url: resolveExtensionUrl('modal', { modal, ...params }),
    width: isWide ? 580 : 450,
    height: isWide ? 610 : 520,
  });
}

export async function openBottomHudPopover(): Promise<void> {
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
    anchorPosition,
    anchorOrigin: {
      horizontal: 'CENTER',
      vertical: 'BOTTOM',
    },
    transformOrigin: {
      horizontal: 'CENTER',
      vertical: 'BOTTOM',
    },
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
  await OBR.popover.close(POPOVER_IDS.BOTTOM_HUD);
}

export async function openClippyPopover(): Promise<void> {
  const [vw, vh] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight(),
  ]);
  const { width, height, anchorPosition } = getClippyBaseMetrics(vw, vh, 152, 152);
  await OBR.popover.open({
    id: POPOVER_IDS.CLIPPY_ASSISTANT,
    url: resolveExtensionUrl('clippy'),
    width,
    height,
    anchorPosition,
    anchorOrigin: {
      horizontal: 'RIGHT',
      vertical: 'BOTTOM',
    },
    transformOrigin: {
      horizontal: 'RIGHT',
      vertical: 'BOTTOM',
    },
    disableClickAway: true,
    hidePaper: true,
  });
}

export async function closeClippyPopover(): Promise<void> {
  await OBR.popover.close(POPOVER_IDS.CLIPPY_ASSISTANT);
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

export function startBackgroundRuntime(): void {
  if (!OBR.isAvailable) return;

  OBR.onReady(async () => {
    void syncActionPopoverSize();
    const iconUrl = new URL('icons/app-icon.svg', window.location.href).toString();
    const role = await OBR.player.getRole();
    const myPlayerId = await OBR.player.getId();

    await registerTacticalMoveTool();
    await registerShotgunConeTool();
    await registerAoeCircleTool();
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
    window.setTimeout(() => {
      try {
        if (localStorage.getItem('mzb_clippy_mode') !== 'hidden') {
          void openClippyPopover().catch(() => {});
        }
      } catch {
        void openClippyPopover().catch(() => {});
      }
    }, 800);

    const seenToastIds = new Set<string>();
    const seenSfxEventIds = new Set<string>();
    subscribeBroadcast((payload) => {
      if (payload.type === 'FOCUS_TOKEN') {
        void clearSpectatorMovePreviewLocal();
        void focusViewportOnToken(payload.tokenId, { showTurnRing: true });
      } else if (payload.type === 'PLAY_SFX') {
        if (seenSfxEventIds.has(payload.eventId)) return;
        seenSfxEventIds.add(payload.eventId);
        if (seenSfxEventIds.size > 200) seenSfxEventIds.clear();
        void playSfx(payload.slot);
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
        void handleResumePausedMove(payload.pauseId, payload.action);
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
        void openExtensionModal('aggro_check', {
          monsterTokenId: payload.monsterTokenId,
        });
        return;
      }

      if (payload.type === 'OPEN_WEAKNESS_MODAL') {
        if (payload.senderId === myPlayerId) return;
        if (seenModalEventIds.has(payload.eventId)) return;
        seenModalEventIds.add(payload.eventId);
        void openExtensionModal('weakness_analyze', {
          actorId: payload.actorId,
          targetId: payload.targetId,
          viewOnly: '1',
          spectate: '1',
          eventId: payload.eventId,
        });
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
        void openExtensionModal('aoo_prompt', modalParams);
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

        void openExtensionModal('opposed_roll', {
          ...payload.params,
          eventId: payload.eventId,
          readOnly: canOperate ? '0' : '1',
        });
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

    if (role === 'GM') {
      await OBR.contextMenu.create({
        id: CONTEXT_MENU_RED_CIRCLE,
        icons: [
          {
            icon: iconUrl,
            label: '套上 / 解除红圈锁定',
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
              `${target.name || '目标'} 红圈锁定已解除`,
              '已移除红圈外环并解除绑定于红圈的措手不及状态'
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
        if (diffSyncing) return;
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
