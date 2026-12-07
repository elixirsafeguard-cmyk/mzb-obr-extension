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

export async function sendBroadcast(payload: BroadcastPayload): Promise<void> {
  await OBR.broadcast.sendMessage(BROADCAST_CHANNEL, payload, { destination: 'ALL' });
}

export async function broadcastLog(
  kind: LogEntryKind,
  title: string,
  detail: string,
  roll?: CombatLogEntry['roll']
): Promise<void> {
  const senderName = await OBR.player.getName();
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
  return OBR.broadcast.onMessage(BROADCAST_CHANNEL, (event) => {
    const data = event.data as BroadcastPayload | undefined;
    if (data && typeof data === 'object' && 'type' in data) {
      handler(data);
    }
  });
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
