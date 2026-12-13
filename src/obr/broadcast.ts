import OBR from '@owlbear-rodeo/sdk';
import {
  BROADCAST_CHANNEL,
  type BroadcastPayload,
  type CombatLogEntry,
  type LogEntryKind,
} from '../types/broadcast';

const MAX_LOG_ENTRIES = 200;

function getLogStorageKey(roomId: string): string {
  return `mzb_combat_logs_${roomId}`;
}

export function loadCachedLogs(roomId: string): CombatLogEntry[] {
  try {
    const raw = sessionStorage.getItem(getLogStorageKey(roomId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CombatLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedLogs(roomId: string, logs: CombatLogEntry[]): void {
  try {
    const trimmed = logs.slice(-MAX_LOG_ENTRIES);
    sessionStorage.setItem(getLogStorageKey(roomId), JSON.stringify(trimmed));
  } catch {
    // 忽略容量或无痕模式限制
  }
}

function waitForObrReady(): Promise<void> {
  if (OBR.isReady !== false || typeof OBR.onReady !== 'function') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, 8000);
    try {
      OBR.onReady(() => {
        clearTimeout(timer);
        done();
      });
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}

let cachedSenderName: string | null = null;
let fastLocalChannel: BroadcastChannel | null = null;

function getFastLocalChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!fastLocalChannel) {
    try {
      fastLocalChannel = new BroadcastChannel('mzb_fast_local_bus_v1');
    } catch {
      return null;
    }
  }
  return fastLocalChannel;
}

function postFastLocal(payload: BroadcastPayload): void {
  if (payload.type !== 'PLAY_SFX' && payload.type !== 'LOG') return;
  try {
    getFastLocalChannel()?.postMessage(payload);
  } catch {
    // 忽略沙盒或隐私模式限制
  }
}

async function resolveSenderNameFast(): Promise<string> {
  if (cachedSenderName) return cachedSenderName;
  const name = await OBR.player.getName().catch(() => '未知');
  const safeName = typeof name === 'string' && name.trim() ? name : '未知';
  if (safeName !== '未知') {
    cachedSenderName = safeName;
  }
  return safeName;
}

export async function sendBroadcast(payload: BroadcastPayload): Promise<void> {
  postFastLocal(payload);
  await waitForObrReady();
  if (OBR.isReady === false) return;
  await OBR.broadcast.sendMessage(BROADCAST_CHANNEL, payload, { destination: 'ALL' });
}

export async function broadcastLog(
  kind: LogEntryKind,
  title: string,
  detail: string,
  roll?: CombatLogEntry['roll'],
  primarySfxHandled?: boolean,
  weaponSfxSlots?: string[]
): Promise<void> {
  const fastCached = cachedSenderName;
  const senderName: string = fastCached
    ? fastCached
    : await waitForObrReady().then(() => resolveSenderNameFast());
  const entry: CombatLogEntry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ts: Date.now(),
    senderName,
    kind,
    title,
    detail,
    ...(roll ? { roll } : {}),
    ...(primarySfxHandled ? { primarySfxHandled: true } : {}),
    ...(weaponSfxSlots && weaponSfxSlots.length > 0 ? { weaponSfxSlots } : {}),
  };
  await sendBroadcast({ type: 'LOG', entry });
}

export function subscribeBroadcast(handler: (payload: BroadcastPayload) => void): () => void {
  const seenFastIds = new Set<string>();
  const dispatchDeduped = (data: BroadcastPayload | undefined) => {
    if (!data || typeof data !== 'object' || !('type' in data)) return;
    const dedupKey =
      data.type === 'PLAY_SFX'
        ? `sfx:${data.eventId}`
        : data.type === 'LOG'
        ? `log:${data.entry.id}`
        : '';
    if (dedupKey) {
      if (seenFastIds.has(dedupKey)) return;
      seenFastIds.add(dedupKey);
      if (seenFastIds.size > 400) seenFastIds.clear();
    }
    handler(data);
  };

  let localBc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      localBc = new BroadcastChannel('mzb_fast_local_bus_v1');
      localBc.onmessage = (ev) => {
        dispatchDeduped(ev.data as BroadcastPayload | undefined);
      };
    } catch {
      localBc = null;
    }
  }

  const cleanupAll = (unsubObr?: (() => void) | null) => {
    try {
      unsubObr?.();
    } catch {
      // ignore
    }
    try {
      localBc?.close();
    } catch {
      // ignore
    }
    localBc = null;
  };

  const attach = () => {
    try {
      return OBR.broadcast.onMessage(BROADCAST_CHANNEL, (event) => {
        dispatchDeduped(event.data as BroadcastPayload | undefined);
      });
    } catch {
      return () => {};
    }
  };

  if (OBR.isReady === false && typeof OBR.onReady === 'function') {
    let disposed = false;
    let unsub: (() => void) | null = null;
    try {
      OBR.onReady(() => {
        if (disposed) return;
        void resolveSenderNameFast();
        unsub = attach();
      });
    } catch {
      // 忽略极端未挂载环境
    }
    return () => {
      disposed = true;
      cleanupAll(unsub);
      unsub = null;
    };
  }

  void resolveSenderNameFast();
  const unsubNow = attach();
  return () => cleanupAll(unsubNow);
}

export async function broadcastSfx(slot: string, toastText?: string): Promise<void> {
  const eventId = `sfx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await sendBroadcast({
    type: 'PLAY_SFX',
    eventId,
    slot,
    ...(toastText ? { toastText } : {}),
  });
}

/**
 * 弹窗内独立投骰（尚未发最终结算 LOG 时）的 A1 骰停揭晓广播：
 * - 常规出目：0ms dice_roll
 * - 大成功(01)：0ms dice_roll -> +220ms roll_crit
 * - 大失败(96-100)：0ms dice_roll -> +220ms roll_fumble
 */
export async function broadcastRollRevealSfx(
  rollLevel?: string,
  extraActionSlot?: string
): Promise<void> {
  const cues: Array<{ slot: string; delayMs: number }> = [{ slot: 'dice_roll', delayMs: 0 }];
  const isCrit = rollLevel === 'critical';
  const isFumble = rollLevel === 'fumble';
  if (isCrit) {
    cues.push({ slot: 'roll_crit', delayMs: 220 });
  } else if (isFumble) {
    cues.push({ slot: 'roll_fumble', delayMs: 220 });
  }
  if (extraActionSlot) {
    cues.push({ slot: extraActionSlot, delayMs: isCrit || isFumble ? 360 : 220 });
  }
  const eventId = `sfx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await sendBroadcast({
    type: 'PLAY_SFX',
    eventId,
    slot: cues[0].slot,
    cues,
  });
}
