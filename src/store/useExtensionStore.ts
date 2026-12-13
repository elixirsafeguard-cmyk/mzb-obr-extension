import { create } from 'zustand';
import OBR, { isImage, type Item } from '@owlbear-rodeo/sdk';
import type { BroadcastPayload, CombatLogEntry } from '../types/broadcast';
import {
  META_KEYS,
  type DestructibleEnvState,
  type DroppedWeaponMetadata,
  type EnvTagMetadata,
  type RoomBestiaryMetadata,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { createEmptyRoster, createEmptySceneCombat } from '../rules/constants';
import {
  createEmptyBestiary,
  extractRoomBestiary,
  extractRoomRoster,
  extractSceneCombat,
  measureBytes,
  measureRosterStorageBytes,
} from '../obr/storage';
import { loadCachedLogs, saveCachedLogs, subscribeBroadcast } from '../obr/broadcast';
import { initGmLeaderElection, safeObrUnsub } from '../obr/gmLeaderElection';
import { hasStatus } from '../rules/statusRules';
import {
  extractSceneEnvironment,
  type ParsedSceneEnvironment,
} from '../geometry/parasiticAdapter';
import { mergeDynamicInventoryLights } from '../geometry/inventoryLights';

const PREVIEW_PC_STORAGE_KEY = 'mzb_gm_preview_pc';
let lastBaseSceneEnv: ParsedSceneEnvironment = { dpi: 150, walls: [], lights: [] };
let activeStoreListenerRefs = 0;
let activeStoreCleanup: (() => void) | null = null;

function claimStorageKey(roomId: string): string {
  return `mzb_claimed_chars_${roomId || 'default'}`;
}

function readPreviewPcFlag(): boolean {
  try {
    return localStorage.getItem(PREVIEW_PC_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function readClaimedChars(roomId: string): string[] {
  if (!roomId) return [];
  try {
    const raw = localStorage.getItem(claimStorageKey(roomId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveClaimedChars(roomId: string, ids: string[]): void {
  if (!roomId) return;
  try {
    localStorage.setItem(claimStorageKey(roomId), JSON.stringify(ids));
  } catch {
    // 忽略无痕模式限制
  }
}

export interface TrackedToken {
  id: string;
  name: string;
  position: { x: number; y: number };
  rotation?: number;
  worldSize: number;
  state: TokenCombatMetadata;
}

export interface TrackedDroppedWeapon {
  id: string;
  name: string;
  position: { x: number; y: number };
  rotation?: number;
  meta: DroppedWeaponMetadata;
}

export interface TrackedDestructible {
  id: string;
  name: string;
  position: { x: number; y: number };
  envTag: EnvTagMetadata;
  destructible: DestructibleEnvState;
}

export type PendingPromptPayload = Extract<
  BroadcastPayload,
  | { type: 'PROMPT_RED_CIRCLE' }
  | { type: 'PROMPT_THRESHOLD_50' }
  | { type: 'PROMPT_OVERLOAD_100' }
  | { type: 'PROMPT_DYING_CHECK' }
>;

function pruneResolvedPrompts(
  queue: PendingPromptPayload[],
  tokens: Record<string, TrackedToken>
): PendingPromptPayload[] {
  if (queue.length === 0 || Object.keys(tokens).length === 0) return queue;
  return queue.filter((p) => {
    const t = tokens[p.targetTokenId];
    if (!t) return false;
    if (p.type === 'PROMPT_RED_CIRCLE') {
      const rc = t.state.redCircle;
      if (p.lockNonce) {
        return rc.checkedNonce !== p.lockNonce;
      }
      if (rc.pendingCheckNonce) {
        return rc.checkedNonce !== rc.pendingCheckNonce;
      }
      return !(rc.active && Boolean(rc.powChecked));
    }
    if (p.type === 'PROMPT_THRESHOLD_50') {
      return !t.state.thresholdTrauma;
    }
    if (p.type === 'PROMPT_OVERLOAD_100') {
      return !t.state.anomalyId;
    }
    return true;
  });
}

function prunePromptsByLog(
  queue: PendingPromptPayload[],
  entry: CombatLogEntry,
  tokens: Record<string, TrackedToken>,
  roster: RoomRosterMetadata
): PendingPromptPayload[] {
  if (queue.length === 0) return queue;
  const title = entry.title || '';
  const matchToken = (tid: string) => {
    const t = tokens[tid];
    if (!t) return false;
    const prof = roster.characters[t.state.charId];
    const names = [t.state.customName, prof?.name, t.name].filter(
      (n): n is string => Boolean(n && n.trim())
    );
    return names.some((n) => title.includes(n));
  };
  return queue.filter((p) => {
    if (
      p.type === 'PROMPT_RED_CIRCLE' &&
      entry.kind === 'red_circle' &&
      /仇恨锁定现实检定|仇恨锁定已?解除|红圈锁定现实检定|红圈锁定已?解除/.test(title) &&
      matchToken(p.targetTokenId)
    ) {
      return false;
    }
    if (
      p.type === 'PROMPT_DYING_CHECK' &&
      /濒死检定|光荣谢幕/.test(title) &&
      matchToken(p.targetTokenId)
    ) {
      return false;
    }
    return true;
  });
}

function computeItemWorldSize(item: Item, sceneDpi: number): number {
  const safeDpi = Math.max(10, sceneDpi);
  if (isImage(item) && item.image?.width && item.grid?.dpi) {
    const w = (item.image.width / item.grid.dpi) * safeDpi * Math.abs(item.scale?.x ?? 1);
    const h = (item.image.height / item.grid.dpi) * safeDpi * Math.abs(item.scale?.y ?? 1);
    if (w > 10 && h > 10) return Math.min(w, h);
  }
  return safeDpi;
}

function extractTrackedTokens(items: Item[], sceneDpi: number): Record<string, TrackedToken> {
  const map: Record<string, TrackedToken> = {};
  for (const item of items) {
    if (item.layer !== 'CHARACTER') continue;
    const state = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (state && state.version === 1) {
      map[item.id] = {
        id: item.id,
        name: item.name || item.id.slice(0, 6),
        position: { x: item.position.x, y: item.position.y },
        rotation: item.rotation ?? 0,
        worldSize: computeItemWorldSize(item, sceneDpi),
        state,
      };
    }
  }
  return map;
}

function extractTrackedDroppedWeapons(items: Item[]): Record<string, TrackedDroppedWeapon> {
  const map: Record<string, TrackedDroppedWeapon> = {};
  for (const item of items) {
    const meta = item.metadata?.[META_KEYS.DROPPED_WEAPON] as DroppedWeaponMetadata | undefined;
    if (meta && meta.version === 1) {
      map[item.id] = {
        id: item.id,
        name:
          meta.weapon?.name ??
          meta.tempWeapon?.name ??
          meta.inventoryItem?.name ??
          item.name ??
          '掉落物品',
        position: { x: item.position.x, y: item.position.y },
        rotation: item.rotation ?? 0,
        meta,
      };
    }
  }
  return map;
}

function extractTrackedDestructibles(items: Item[]): Record<string, TrackedDestructible> {
  const map: Record<string, TrackedDestructible> = {};
  for (const item of items) {
    if (item.layer === 'ATTACHMENT') continue;
    const envTag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
    const d = envTag?.destructible;
    if (envTag && d && d.enabled) {
      map[item.id] = {
        id: item.id,
        name: d.label || item.name || item.id.slice(0, 6),
        position: { x: item.position.x, y: item.position.y },
        envTag,
        destructible: d,
      };
    }
  }
  return map;
}

export function countNearbyHumanAllies(
  tokenId: string,
  sceneTokens: Record<string, TrackedToken>,
  roster: RoomRosterMetadata,
  gridDpi: number
): number {
  const self = sceneTokens[tokenId];
  if (!self) return 0;
  const selfProfile = roster.characters[self.state.charId];
  if (selfProfile?.kind === 'animal') return 0;
  const dpi = Math.max(10, gridDpi);
  const selfSpan = Math.max(selfProfile?.sizeGrids ?? 1, self.worldSize / dpi);

  let count = 0;
  for (const other of Object.values(sceneTokens)) {
    if (other.id === tokenId) continue;
    if (other.state.faction !== self.state.faction) continue;

    const otherProfile = roster.characters[other.state.charId];
    if (otherProfile && otherProfile.kind !== 'pc') continue;
    if (other.state.hp <= 0 || (other.state.extraBadges ?? []).includes('dead')) continue;
    if (other.state.anomalyId === 'paranoia') continue;
    if (
      hasStatus(other.state, 'dying') ||
      hasStatus(other.state, 'paralyzed') ||
      hasStatus(other.state, 'helpless') ||
      hasStatus(other.state, 'dazed') ||
      hasStatus(other.state, 'cowering') ||
      hasStatus(other.state, 'pinned') ||
      hasStatus(other.state, 'fascinated')
    ) {
      continue;
    }

    const otherSpan = Math.max(otherProfile?.sizeGrids ?? 1, other.worldSize / dpi);
    const gapX = Math.max(0, Math.abs(other.position.x - self.position.x) / dpi - (selfSpan + otherSpan) / 2);
    const gapY = Math.max(0, Math.abs(other.position.y - self.position.y) / dpi - (selfSpan + otherSpan) / 2);
    if (Math.max(gapX, gapY) <= 0.45) {
      count += 1;
    }
  }
  return count;
}

interface ExtensionStoreState {
  obrReady: boolean;
  isAvailable: boolean;
  roomId: string;
  playerName: string;
  playerRole: 'GM' | 'PLAYER';
  simulatePcView: boolean;
  claimedCharIds: string[];
  sceneReady: boolean;
  gridDpi: number;
  activeToolId: string;
  selection: string[];
  roster: RoomRosterMetadata;
  rosterBytes: number;
  bestiary: RoomBestiaryMetadata;
  bestiaryBytes: number;
  combat: SceneCombatMetadata;
  combatBytes: number;
  sceneTokens: Record<string, TrackedToken>;
  sceneDestructibles: Record<string, TrackedDestructible>;
  sceneDroppedWeapons: Record<string, TrackedDroppedWeapon>;
  sceneEnv: ParsedSceneEnvironment;
  logs: CombatLogEntry[];
  latestBroadcast: CombatLogEntry | null;
  pendingPrompt: PendingPromptPayload | null;
  pendingPromptQueue: PendingPromptPayload[];
  initObrListeners: () => () => void;
  toggleSimulatePcView: () => void;
  toggleClaimChar: (charId: string) => void;
  claimChar: (charId: string) => void;
  appendLog: (entry: CombatLogEntry) => void;
  clearLogs: () => void;
  clearPendingPrompt: () => void;
  clearAllPendingPrompts: () => void;
}

export const useExtensionStore = create<ExtensionStoreState>((set, get) => ({
  obrReady: false,
  isAvailable: OBR.isAvailable,
  roomId: '',
  playerName: '',
  playerRole: 'PLAYER',
  simulatePcView: readPreviewPcFlag(),
  claimedCharIds: [],
  sceneReady: false,
  gridDpi: 150,
  activeToolId: 'rodeo.owl.tool.move',
  selection: [],
  roster: createEmptyRoster(),
  rosterBytes: 0,
  bestiary: createEmptyBestiary(),
  bestiaryBytes: 0,
  combat: createEmptySceneCombat(),
  combatBytes: 0,
  sceneTokens: {},
  sceneDestructibles: {},
  sceneDroppedWeapons: {},
  sceneEnv: { dpi: 150, walls: [], lights: [] },
  logs: [],
  latestBroadcast: null,
  pendingPrompt: null,
  pendingPromptQueue: [],

  toggleSimulatePcView: () => {
    const next = !get().simulatePcView;
    try {
      localStorage.setItem(PREVIEW_PC_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // 忽略无痕模式限制
    }
    set({ simulatePcView: next });
  },

  toggleClaimChar: (charId) => {
    const { roomId, claimedCharIds } = get();
    const exists = claimedCharIds.includes(charId);
    const next = exists
      ? claimedCharIds.filter((id) => id !== charId)
      : [...claimedCharIds, charId];
    saveClaimedChars(roomId, next);
    set({ claimedCharIds: next });
  },

  claimChar: (charId) => {
    const { roomId, claimedCharIds } = get();
    if (claimedCharIds.includes(charId)) return;
    const next = [...claimedCharIds, charId];
    saveClaimedChars(roomId, next);
    set({ claimedCharIds: next });
  },

  appendLog: (entry) => {
    const { roomId, logs } = get();
    if (logs.some((item) => item.id === entry.id)) return;
    const next = [...logs, entry].slice(-200);
    if (roomId) saveCachedLogs(roomId, next);
    set({ logs: next, latestBroadcast: entry });
  },

  clearLogs: () => {
    const { roomId } = get();
    if (roomId) saveCachedLogs(roomId, []);
    set({ logs: [], latestBroadcast: null });
  },

  clearPendingPrompt: () => {
    const nextQueue = get().pendingPromptQueue.slice(1);
    set({
      pendingPromptQueue: nextQueue,
      pendingPrompt: nextQueue[0] ?? null,
    });
  },
  clearAllPendingPrompts: () => set({ pendingPromptQueue: [], pendingPrompt: null }),

  initObrListeners: () => {
    if (!OBR.isAvailable) {
      set({ isAvailable: false, obrReady: false });
      return () => {};
    }

    if (activeStoreListenerRefs > 0 && activeStoreCleanup) {
      activeStoreListenerRefs += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        activeStoreListenerRefs = Math.max(0, activeStoreListenerRefs - 1);
        if (activeStoreListenerRefs === 0 && activeStoreCleanup) {
          const fn = activeStoreCleanup;
          activeStoreCleanup = null;
          fn();
        }
      };
    }

    activeStoreListenerRefs = 1;
    const unsubscribers: Array<() => void> = [];
    let cancelled = false;

    const onStorageSync = (ev: StorageEvent) => {
      if (ev.key === PREVIEW_PC_STORAGE_KEY) {
        set({ simulatePcView: ev.newValue === '1' });
      }
      const rid = get().roomId;
      if (rid && ev.key === claimStorageKey(rid)) {
        set({ claimedCharIds: readClaimedChars(rid) });
      }
    };
    window.addEventListener('storage', onStorageSync);
    unsubscribers.push(() => window.removeEventListener('storage', onStorageSync));

    const hydrateScene = async () => {
      const ready = await OBR.scene.isReady();
      if (cancelled) return;
      if (!ready) {
        const empty = createEmptySceneCombat();
        set({
          sceneReady: false,
          combat: empty,
          combatBytes: measureBytes(empty),
          sceneTokens: {},
          sceneDestructibles: {},
          sceneDroppedWeapons: {},
          sceneEnv: { dpi: 150, walls: [], lights: [] },
        });
        lastBaseSceneEnv = { dpi: 150, walls: [], lights: [] };
        return;
      }
      const [sceneMeta, items, dpi] = await Promise.all([
        OBR.scene.getMetadata(),
        OBR.scene.items.getItems(),
        OBR.scene.grid.getDpi(),
      ]);
      if (cancelled) return;
      const combat = extractSceneCombat(sceneMeta);
      const nextTokens = extractTrackedTokens(items, dpi);
      const nextDrops = extractTrackedDroppedWeapons(items);
      const baseEnv = extractSceneEnvironment(items, dpi);
      lastBaseSceneEnv = baseEnv;
      const prunedHydrate = pruneResolvedPrompts(get().pendingPromptQueue, nextTokens);
      set({
        sceneReady: true,
        gridDpi: dpi,
        combat,
        combatBytes: measureBytes(combat),
        sceneTokens: nextTokens,
        sceneDestructibles: extractTrackedDestructibles(items),
        sceneDroppedWeapons: nextDrops,
        sceneEnv: mergeDynamicInventoryLights(baseEnv, nextTokens, nextDrops, get().roster),
        pendingPromptQueue: prunedHydrate,
        pendingPrompt: prunedHydrate[0] ?? null,
      });
    };

    OBR.onReady(async () => {
      if (cancelled) return;
      initGmLeaderElection();

      const roomId = OBR.room.id;
      const [playerName, playerRole, selection, roomMeta, currentTool] = await Promise.all([
        OBR.player.getName(),
        OBR.player.getRole(),
        OBR.player.getSelection(),
        OBR.room.getMetadata(),
        OBR.tool.getActiveTool(),
      ]);

      if (cancelled) return;
      const roster = extractRoomRoster(roomMeta);
      const bestiary = extractRoomBestiary(roomMeta);
      const cachedLogs = loadCachedLogs(roomId);
      const claimedCharIds = readClaimedChars(roomId);

      set({
        isAvailable: true,
        obrReady: true,
        roomId,
        playerName,
        playerRole,
        simulatePcView: playerRole === 'GM' ? readPreviewPcFlag() : false,
        claimedCharIds,
        activeToolId: currentTool,
        selection: selection ?? [],
        roster,
        rosterBytes:
          roomMeta[META_KEYS.ROOM_ROSTER] !== undefined
            ? measureBytes(roomMeta[META_KEYS.ROOM_ROSTER])
            : measureRosterStorageBytes(roster),
        bestiary,
        bestiaryBytes: measureBytes(bestiary),
        logs: cachedLogs,
        latestBroadcast: cachedLogs.length > 0 ? cachedLogs[cachedLogs.length - 1] : null,
      });

      await hydrateScene();

      // 兜底重检：防止 OBR 重载竞态下初次 isReady() 为 false 且未补发 onReadyChange 导致地形/刷新按钮永久 disabled
      const retryReadyTimer = globalThis.setTimeout(() => {
        if (cancelled || get().sceneReady) return;
        void hydrateScene();
      }, 1200);
      unsubscribers.push(() => globalThis.clearTimeout(retryReadyTimer));

      unsubscribers.push(
        OBR.tool.onToolChange((toolId) => {
          set({ activeToolId: toolId });
        })
      );

      unsubscribers.push(
        OBR.room.onMetadataChange((meta) => {
          const nextRoster = extractRoomRoster(meta);
          const nextBestiary = extractRoomBestiary(meta);
          const stNow = get();
          set({
            roster: nextRoster,
            rosterBytes:
              meta[META_KEYS.ROOM_ROSTER] !== undefined
                ? measureBytes(meta[META_KEYS.ROOM_ROSTER])
                : measureRosterStorageBytes(nextRoster),
            bestiary: nextBestiary,
            bestiaryBytes: measureBytes(nextBestiary),
            sceneEnv: mergeDynamicInventoryLights(
              lastBaseSceneEnv,
              stNow.sceneTokens,
              stNow.sceneDroppedWeapons,
              nextRoster
            ),
          });
        })
      );

      unsubscribers.push(
        OBR.scene.onReadyChange(() => {
          void hydrateScene();
        })
      );

      unsubscribers.push(
        OBR.scene.onMetadataChange((meta) => {
          const nextCombat = extractSceneCombat(meta);
          set({ sceneReady: true, combat: nextCombat, combatBytes: measureBytes(nextCombat) });
        })
      );

      unsubscribers.push(
        OBR.scene.items.onChange((items) => {
          const dpi = get().gridDpi;
          const nextTokens = extractTrackedTokens(items, dpi);
          const nextDrops = extractTrackedDroppedWeapons(items);
          const baseEnv = extractSceneEnvironment(items, dpi);
          lastBaseSceneEnv = baseEnv;
          const prunedQueue = pruneResolvedPrompts(get().pendingPromptQueue, nextTokens);
          set({
            sceneReady: true,
            sceneTokens: nextTokens,
            sceneDestructibles: extractTrackedDestructibles(items),
            sceneDroppedWeapons: nextDrops,
            sceneEnv: mergeDynamicInventoryLights(baseEnv, nextTokens, nextDrops, get().roster),
            pendingPromptQueue: prunedQueue,
            pendingPrompt: prunedQueue[0] ?? null,
          });
        })
      );

      unsubscribers.push(
        OBR.player.onChange((player) => {
          set({
            playerName: player.name,
            playerRole: player.role,
            selection: player.selection ?? [],
          });
        })
      );

      unsubscribers.push(
        subscribeBroadcast((payload) => {
          if (payload.type === 'LOG') {
            get().appendLog(payload.entry);
            const curSt = get();
            const prunedByLog = prunePromptsByLog(
              curSt.pendingPromptQueue,
              payload.entry,
              curSt.sceneTokens,
              curSt.roster
            );
            if (prunedByLog.length !== curSt.pendingPromptQueue.length) {
              set({
                pendingPromptQueue: prunedByLog,
                pendingPrompt: prunedByLog[0] ?? null,
              });
            }
          } else if (payload.type !== 'FOCUS_TOKEN') {
            if (
            payload.type === 'PROMPT_RED_CIRCLE' ||
            payload.type === 'PROMPT_THRESHOLD_50' ||
            payload.type === 'PROMPT_OVERLOAD_100' ||
            payload.type === 'PROMPT_DYING_CHECK'
          ) {
            const prevQueue = get().pendingPromptQueue;
            const dupIdx = prevQueue.findIndex(
              (item) => item.type === payload.type && item.targetTokenId === payload.targetTokenId
            );
            const nextQueue =
              dupIdx >= 0
                ? prevQueue.map((item, idx) => (idx === dupIdx ? payload : item))
                : [...prevQueue, payload].slice(-20);
            set({
              pendingPromptQueue: nextQueue,
              pendingPrompt: nextQueue[0] ?? null,
            });
          }
          }
        })
      );
    });

    const cleanupAll = () => {
      cancelled = true;
      for (const unsub of unsubscribers) {
        safeObrUnsub(unsub);
      }
    };
    activeStoreCleanup = cleanupAll;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeStoreListenerRefs = Math.max(0, activeStoreListenerRefs - 1);
      if (activeStoreListenerRefs === 0 && activeStoreCleanup) {
        const fn = activeStoreCleanup;
        activeStoreCleanup = null;
        fn();
      }
    };
  },
}));
