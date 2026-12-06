import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type RoomGuardMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { createDefaultRoomGuard, extractRoomGuard } from './storage';
import { syncTokenHud } from './tokenHudRenderer';

const programmaticMoveUntil = new Map<string, number>();

/** 标记由扩展自身（如战术路径移动）触发的棋子位移，免受高频乱拖误伤 */
export function markProgrammaticTokenMove(tokenId: string, durationMs = 1400): void {
  if (!tokenId) return;
  programmaticMoveUntil.set(tokenId, Date.now() + durationMs);
}

function isProgrammaticMove(tokenId: string): boolean {
  const until = programmaticMoveUntil.get(tokenId);
  if (!until) return false;
  if (Date.now() <= until) return true;
  programmaticMoveUntil.delete(tokenId);
  return false;
}

function isBoundCharacterToken(item: Item): boolean {
  if (item.layer !== 'CHARACTER') return false;
  const st = item.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  return Boolean(st && st.version === 1);
}

function getTokenCharId(item: Item): string {
  const st = item.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  return st?.charId ?? '';
}

function sameScale(a?: { x: number; y: number }, b?: { x: number; y: number }): boolean {
  const ax = a?.x ?? 1;
  const ay = a?.y ?? 1;
  const bx = b?.x ?? 1;
  const by = b?.y ?? 1;
  return Math.abs(ax - bx) < 1e-3 && Math.abs(ay - by) < 1e-3;
}

function distPx(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function startPlGuardRuntime(myPlayerId: string): void {
  let guard: RoomGuardMetadata = createDefaultRoomGuard();
  const snapshots = new Map<string, Item>();
  const dragTimestamps = new Map<string, number[]>();
  const lockedUntil = new Map<string, number>();
  let recentSelectedIds = new Set<string>();
  let prevSelectedIds = new Set<string>();
  let lastToastAt = 0;
  let enforcing = false;

  const showThrottledToast = (msg: string) => {
    const now = Date.now();
    if (now - lastToastAt < 1800) return;
    lastToastAt = now;
    void OBR.notification.show(msg, 'WARNING');
  };

  void OBR.room.getMetadata().then((m) => {
    guard = extractRoomGuard(m);
  });
  OBR.room.onMetadataChange((m) => {
    guard = extractRoomGuard(m);
  });

  OBR.player.onChange((player) => {
    const next = new Set(player.selection ?? []);
    if (next.size > 0) {
      prevSelectedIds = new Set(recentSelectedIds);
      recentSelectedIds = next;
    } else {
      // 保留上一次选中集短暂窗口，用于识别 PL 刚按下 Delete 删除的棋子
      const keep = new Set(recentSelectedIds);
      prevSelectedIds = keep;
      window.setTimeout(() => {
        if (prevSelectedIds === keep) {
          prevSelectedIds = new Set();
        }
      }, 1500);
      recentSelectedIds = new Set();
    }
  });

  const seedSnapshots = async () => {
    try {
      const ready = await OBR.scene.isReady();
      if (!ready) return;
      const items = await OBR.scene.items.getItems();
      snapshots.clear();
      for (const it of items) {
        if (isBoundCharacterToken(it)) {
          snapshots.set(it.id, structuredClone(it));
        }
      }
    } catch {
      // ignore
    }
  };

  void seedSnapshots();
  OBR.scene.onReadyChange((ready) => {
    if (ready) {
      dragTimestamps.clear();
      lockedUntil.clear();
      void seedSnapshots();
    } else {
      snapshots.clear();
    }
  });

  OBR.scene.items.onChange((items) => {
    if (enforcing) return;
    const anyEnabled =
      guard.lockAllMove ||
      guard.blockDelete ||
      guard.blockScale ||
      guard.blockDuplicate ||
      guard.antiSpamDrag;

    const currentBound = new Map<string, Item>();
    for (const it of items) {
      if (isBoundCharacterToken(it)) {
        currentBound.set(it.id, it);
      }
    }

    if (!anyEnabled) {
      snapshots.clear();
      for (const [id, it] of currentBound) {
        snapshots.set(id, structuredClone(it));
      }
      return;
    }

    const now = Date.now();
    const toRestoreDeleted: Item[] = [];
    const toDeleteDupIds: string[] = [];
    const toRevertScale: Array<{ id: string; scale: { x: number; y: number } }> = [];
    const toRevertPos: Array<{ id: string; position: { x: number; y: number }; reason: string }> = [];

    // 1. 禁止 PL 删除已绑定棋子（仅当该棋子在 PL 刚选中的列表中，避免误复活 KP 主动删除的单位）
    if (guard.blockDelete) {
      for (const [id, snap] of snapshots) {
        if (!currentBound.has(id)) {
          if (recentSelectedIds.has(id) || prevSelectedIds.has(id)) {
            toRestoreDeleted.push(structuredClone(snap));
          }
        }
      }
    }

    // 2. 禁止 PL 复制已绑定棋子（新增且场上已有同 charId，且操作者是本 PL）
    if (guard.blockDuplicate) {
      const existingCharIds = new Set<string>();
      for (const snap of snapshots.values()) {
        const cid = getTokenCharId(snap);
        if (cid) existingCharIds.add(cid);
      }
      for (const [id, it] of currentBound) {
        if (!snapshots.has(id)) {
          const cid = getTokenCharId(it);
          const modifiedByMe = !it.lastModifiedUserId || it.lastModifiedUserId === myPlayerId;
          if (cid && existingCharIds.has(cid) && modifiedByMe) {
            toDeleteDupIds.push(id);
          }
        }
      }
    }

    // 3. 禁止缩放 / 过场总锁 / 防高频乱拖
    for (const [id, it] of currentBound) {
      const snap = snapshots.get(id);
      if (!snap) continue;
      const modifiedByMe = it.lastModifiedUserId === myPlayerId;

      if (guard.blockScale && modifiedByMe && !sameScale(it.scale, snap.scale)) {
        toRevertScale.push({
          id,
          scale: { x: snap.scale?.x ?? 1, y: snap.scale?.y ?? 1 },
        });
      }

      const moved = distPx(it.position, snap.position) > 4;
      if (moved && modifiedByMe) {
        if (guard.lockAllMove) {
          toRevertPos.push({
            id,
            position: { ...snap.position },
            reason: 'KP 已开启【过场禁动锁】，当前禁止移动棋子',
          });
        } else if (guard.antiSpamDrag && !isProgrammaticMove(id)) {
          const until = lockedUntil.get(id) ?? 0;
          if (now < until) {
            const leftSec = Math.max(1, Math.ceil((until - now) / 1000));
            toRevertPos.push({
              id,
              position: { ...snap.position },
              reason: `拖动过于频繁，已触发防乱拖保护（请等待 ${leftSec} 秒）`,
            });
          } else {
            const winMs = guard.spamWindowSec * 1000;
            const hist = (dragTimestamps.get(id) ?? []).filter((ts) => now - ts <= winMs);
            hist.push(now);
            dragTimestamps.set(id, hist);
            if (hist.length > guard.spamMaxMoves) {
              lockedUntil.set(id, now + guard.spamCooldownSec * 1000);
              dragTimestamps.set(id, []);
              toRevertPos.push({
                id,
                position: { ...snap.position },
                reason: `短时间内连续拖动超过 ${guard.spamMaxMoves} 次，已回弹并冷却 ${guard.spamCooldownSec} 秒`,
              });
            }
          }
        }
      }
    }

    // 更新未触发回滚的正常快照
    const revertedPosIds = new Set(toRevertPos.map((x) => x.id));
    const revertedScaleIds = new Set(toRevertScale.map((x) => x.id));
    const deletedDupSet = new Set(toDeleteDupIds);
    const restoredIdSet = new Set(toRestoreDeleted.map((x) => x.id));

    for (const id of Array.from(snapshots.keys())) {
      if (!currentBound.has(id) && !restoredIdSet.has(id)) {
        snapshots.delete(id);
      }
    }
    for (const [id, it] of currentBound) {
      if (deletedDupSet.has(id)) continue;
      const prev = snapshots.get(id);
      const nextSnap = structuredClone(it);
      if (prev && revertedPosIds.has(id)) {
        nextSnap.position = { ...prev.position };
      }
      if (prev && revertedScaleIds.has(id)) {
        nextSnap.scale = { ...(prev.scale ?? { x: 1, y: 1 }) };
      }
      snapshots.set(id, nextSnap);
    }

    if (
      toRestoreDeleted.length === 0 &&
      toDeleteDupIds.length === 0 &&
      toRevertScale.length === 0 &&
      toRevertPos.length === 0
    ) {
      return;
    }

    enforcing = true;
    void (async () => {
      try {
        if (toRestoreDeleted.length > 0) {
          await OBR.scene.items.addItems(toRestoreDeleted).catch(() => {});
          for (const restored of toRestoreDeleted) {
            const st = restored.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
            if (st) {
              void syncTokenHud(restored.id, st).catch(() => {});
            }
          }
          showThrottledToast('KP 已开启【禁止删除棋子】，已自动恢复被删棋子');
        }
        if (toDeleteDupIds.length > 0) {
          await OBR.scene.items.deleteItems(toDeleteDupIds).catch(() => {});
          showThrottledToast('KP 已开启【禁止复制棋子】，已移除复制出的棋子副本');
        }
        if (toRevertScale.length > 0) {
          const map = new Map(toRevertScale.map((x) => [x.id, x.scale]));
          await OBR.scene.items
            .updateItems(
              toRevertScale.map((x) => x.id),
              (drafts) => {
                for (const d of drafts) {
                  const sc = map.get(d.id);
                  if (sc) d.scale = sc;
                }
              }
            )
            .catch(() => {});
          showThrottledToast('KP 已开启【禁止缩放棋子】，已恢复棋子原始尺寸');
        }
        if (toRevertPos.length > 0) {
          const map = new Map(toRevertPos.map((x) => [x.id, x.position]));
          await OBR.scene.items
            .updateItems(
              toRevertPos.map((x) => x.id),
              (drafts) => {
                for (const d of drafts) {
                  const pos = map.get(d.id);
                  if (pos) d.position = pos;
                }
              }
            )
            .catch(() => {});
          showThrottledToast(toRevertPos[0].reason);
        }
      } finally {
        window.setTimeout(() => {
          enforcing = false;
        }, 120);
      }
    })();
  });
}
