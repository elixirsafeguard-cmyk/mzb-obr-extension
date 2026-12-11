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

export async function sendBroadcast(payload: BroadcastPayload): Promise<void> {
  await waitForObrReady();
  if (OBR.isReady === false) return;
  await OBR.broadcast.sendMessage(BROADCAST_CHANNEL, payload, { destination: 'ALL' });
}

export async function broadcastLog(
  kind: LogEntryKind,
  title: string,
  detail: string,
  roll?: CombatLogEntry['roll']
): Promise<void> {
  await waitForObrReady();
  const senderName = await OBR.player.getName().catch(() => '未知');
  const entry: CombatLogEntry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ts: Date.now(),
    senderName,
    kind,
    title,
    detail,
    roll,
  };
  await sendBroadcast({ type: 'LOG', entry });
}

export function subscribeBroadcast(handler: (payload: BroadcastPayload) => void): () => void {
  const attach = () => {
    try {
      return OBR.broadcast.onMessage(BROADCAST_CHANNEL, (event) => {
        const data = event.data as BroadcastPayload | undefined;
        if (data && typeof data === 'object' && 'type' in data) {
          handler(data);
        }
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
        unsub = attach();
      });
    } catch {
      // 忽略极端未挂载环境
    }
    return () => {
      disposed = true;
      try {
        unsub?.();
      } catch {
        // ignore
      }
      unsub = null;
    };
  }

  return attach();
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
