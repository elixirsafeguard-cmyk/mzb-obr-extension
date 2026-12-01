import type { BroadcastPayload } from '../types/broadcast';
import { sendBroadcast, subscribeBroadcast } from './broadcast';

const BRIDGE_STORAGE_KEY = 'mzb_iframe_bridge_v1';

export async function emitCrossIframeEvent(payload: BroadcastPayload): Promise<void> {
  try {
    const packet = JSON.stringify({
      nonce: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      payload,
    });
    localStorage.setItem(BRIDGE_STORAGE_KEY, packet);
  } catch {
    // 忽略无痕模式或存储受限
  }
  await sendBroadcast(payload);
}

export function subscribeCrossIframeEvent(
  handler: (payload: BroadcastPayload) => void
): () => void {
  const unsubObr = subscribeBroadcast(handler);

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== BRIDGE_STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as { payload?: BroadcastPayload };
      if (parsed?.payload && typeof parsed.payload.type === 'string') {
        handler(parsed.payload);
      }
    } catch {
      // 忽略损坏数据
    }
  };

  window.addEventListener('storage', onStorage);
  return () => {
    unsubObr();
    window.removeEventListener('storage', onStorage);
  };
}
