import OBR, { type Item, type Player } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type RoomGuardMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { createDefaultRoomGuard, extractRoomGuard } from './storage';
import { removeTokenHud, syncTokenHud, syncTokensHudBatch } from './tokenHudRenderer';
import { emitCrossIframeEvent } from './crossIframeBridge';
import { isPrimaryGmLeader } from './gmLeaderElection';

const programmaticMoveUntil = new Map<string, number>();

/** 仅在本地标记豁免（用于 KP 收到广播后放行 PL 的战术路径移动） */
export function markProgrammaticTokenMoveLocal(tokenId: string, durationMs = 1800): void {
  if (!tokenId) return;
  programmaticMoveUntil.set(tokenId, Date.now() + durationMs);
}

/** 标记扩展自身触发的棋子位移，并同步通知 KP 端免触发高频乱拖回弹 */
export function markProgrammaticTokenMove(tokenId: string, durationMs = 1800): void {
  if (!tokenId) return;
  markProgrammaticTokenMoveLocal(tokenId, durationMs);
  void emitCrossIframeEvent({
    type: 'GUARD_EXEMPT_MOVE',
    tokenId,
  }).catch(() => {});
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

function recordRecentSelections(
  ids: string[] | undefined,
  targetMap: Map<string, number>
): void {
  if (!ids || ids.length === 0) return;
  const now = Date.now();
  for (const id of ids) {
    targetMap.set(id, now);
  }
  if (targetMap.size > 120) {
    for (const [k, ts] of targetMap) {
      if (now - ts > 15000) targetMap.delete(k);
    }
  }
}

function wasRecentlySelected(map: Map<string, number>, id: string, windowMs = 8000): boolean {
  const ts = map.get(id);
  return typeof ts === 'number' && Date.now() - ts <= windowMs;
}

export function startSceneGuardRuntime(role: 'GM' | 'PLAYER', myPlayerId: string): void {
  const isGm = role === 'GM';
  let guard: RoomGuardMetadata = createDefaultRoomGuard();
  const snapshots = new Map<string, Item>();
  const dragTimestamps = new Map<string, number[]>();
  const lockedUntil = new Map<string, number>();

  const gmPlayerIds = new Set<string>(isGm ? [myPlayerId] : []);
  const gmRecentSelectedAt = new Map<string, number>();
  const plRecentSelectedAt = new Map<string, number>();
  let lastToastAt = 0;
  let enforcing = false;

  const showThrottledToast = (msg: string) => {
    const now = Date.now();
    if (now - lastToastAt < 1800) return;
    lastToastAt = now;
    void OBR.notification.show(msg, 'WARNING');
  };

  const syncPartyRoles = (players: Player[]) => {
    gmPlayerIds.clear();
    if (isGm && myPlayerId) gmPlayerIds.add(myPlayerId);
    for (const pl of players) {
      if (pl.role === 'GM') {
        gmPlayerIds.add(pl.id);
        recordRecentSelections(pl.selection, gmRecentSelectedAt);
      } else {
        recordRecentSelections(pl.selection, plRecentSelectedAt);
      }
    }
  };

  void OBR.room.getMetadata().then((m) => {
    guard = extractRoomGuard(m);
  });
  OBR.room.onMetadataChange((m) => {
    guard = extractRoomGuard(m);
  });

  void OBR.party.getPlayers().then(syncPartyRoles).catch(() => {});
  OBR.party.onChange(syncPartyRoles);

  OBR.player.onChange((player) => {
    recordRecentSelections(
      player.selection,
      isGm ? gmRecentSelectedAt : plRecentSelectedAt
    );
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

    const isNonGmModifier = (userId?: string): boolean => {
      if (!userId) return !isGm;
      return !gmPlayerIds.has(userId);
    };

    // 1. 禁止 PL 删除已绑定棋子（防止双 GM 协作时把另一名 GM 框选删除的棋子误判复活）
    if (guard.blockDelete) {
      const hasMultipleGms = gmPlayerIds.size > 1;
      for (const [id, snap] of snapshots) {
        if (!currentBound.has(id)) {
          const gmTouched = wasRecentlySelected(gmRecentSelectedAt, id);
          const plTouched = wasRecentlySelected(plRecentSelectedAt, id);
          const shouldRestore = hasMultipleGms
            ? plTouched && !gmTouched
            : isGm
            ? !gmTouched
            : plTouched && !gmTouched;
          if (shouldRestore) {
            toRestoreDeleted.push(structuredClone(snap));
          }
        }
      }
    }

    // 2. 禁止 PL 复制已绑定棋子（连同克隆出的血条/步数附件一并删除）
    if (guard.blockDuplicate) {
      const existingCharIds = new Set<string>();
      for (const snap of snapshots.values()) {
        const cid = getTokenCharId(snap);
        if (cid) existingCharIds.add(cid);
      }
      const dupTokenIds = new Set<string>();
      for (const [id, it] of currentBound) {
        if (!snapshots.has(id)) {
          const cid = getTokenCharId(it);
          const nonGm = isNonGmModifier(it.lastModifiedUserId);
          if (cid && existingCharIds.has(cid) && nonGm) {
            dupTokenIds.add(id);
            toDeleteDupIds.push(id);
          }
        }
      }
      if (dupTokenIds.size > 0) {
        for (const it of items) {
          if (it.attachedTo && dupTokenIds.has(it.attachedTo)) {
            toDeleteDupIds.push(it.id);
          }
        }
      }
    }

    // 3. 禁止缩放 / 过场禁动总锁 / 防高频乱拖
    for (const [id, it] of currentBound) {
      const snap = snapshots.get(id);
      if (!snap) continue;
      if (!isNonGmModifier(it.lastModifiedUserId)) continue;
      // PL 端仅对自己的操作做本地即时回弹与提示；KP 端兜底管束全桌所有 PL
      if (!isGm && it.lastModifiedUserId && it.lastModifiedUserId !== myPlayerId) continue;

      if (guard.blockScale && !sameScale(it.scale, snap.scale)) {
        toRevertScale.push({
          id,
          scale: { x: snap.scale?.x ?? 1, y: snap.scale?.y ?? 1 },
        });
      }

      const moved = distPx(it.position, snap.position) > 4;
      if (moved) {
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

    // 唯一写回仲裁：当房间内有在线 GM 时，服务端写回仅由唯一主控 GM 执行，PL 端仅弹本地提示，根除 3 端并发回滚刷重影血条
    const shouldWriteRemediation = isGm
      ? isPrimaryGmLeader(true)
      : gmPlayerIds.size === 0;

    if (!shouldWriteRemediation) {
      if (!isGm) {
        if (toRestoreDeleted.length > 0) {
          showThrottledToast('KP 已开启【禁止删除棋子】，已自动恢复被删棋子');
        } else if (toDeleteDupIds.length > 0) {
          showThrottledToast('KP 已开启【禁止复制棋子】，已移除复制出的棋子副本');
        } else if (toRevertScale.length > 0) {
          showThrottledToast('KP 已开启【禁止缩放棋子】，已恢复棋子原始尺寸');
        } else if (toRevertPos.length > 0) {
          showThrottledToast(toRevertPos[0].reason);
        }
      }
      return;
    }

    enforcing = true;
    void (async () => {
      try {
        if (toRestoreDeleted.length > 0) {
          const liveNow = await OBR.scene.items
            .getItems(toRestoreDeleted.map((x) => x.id))
            .catch(() => [] as Item[]);
          const liveIds = new Set(liveNow.map((x) => x.id));
          const missing = toRestoreDeleted.filter((x) => !liveIds.has(x.id));
          if (missing.length > 0) {
            await OBR.scene.items.addItems(missing).catch(() => {});
            for (const restored of missing) {
              const st = restored.metadata?.[META_KEYS.TOKEN_STATE] as
                | TokenCombatMetadata
                | undefined;
              if (st) {
                void syncTokenHud(restored.id, st).catch(() => {});
              }
            }
            if (!isGm) {
              showThrottledToast('KP 已开启【禁止删除棋子】，已自动恢复被删棋子');
            }
          }
        }

        if (toDeleteDupIds.length > 0) {
          const dupIds = Array.from(new Set(toDeleteDupIds));
          await OBR.scene.items.deleteItems(dupIds).catch(() => {});
          for (const dupId of dupIds) {
            void removeTokenHud(dupId).catch(() => {});
          }
          if (!isGm) {
            showThrottledToast('KP 已开启【禁止复制棋子】，已移除复制出的棋子副本');
          }
        }

        const hudRealignIds = new Set<string>();
        if (toRevertScale.length > 0) {
          const map = new Map(toRevertScale.map((x) => [x.id, x.scale]));
          const scaleIds = toRevertScale.map((x) => x.id);
          await OBR.scene.items
            .updateItems(scaleIds, (drafts) => {
              for (const d of drafts) {
                const sc = map.get(d.id);
                if (sc) d.scale = sc;
              }
            })
            .catch(() => {});
          for (const sid of scaleIds) hudRealignIds.add(sid);
          if (!isGm) {
            showThrottledToast('KP 已开启【禁止缩放棋子】，已恢复棋子原始尺寸');
          }
        }

        if (toRevertPos.length > 0) {
          const map = new Map(toRevertPos.map((x) => [x.id, x.position]));
          const posIds = toRevertPos.map((x) => x.id);
          await OBR.scene.items
            .updateItems(posIds, (drafts) => {
              for (const d of drafts) {
                const pos = map.get(d.id);
                if (pos) d.position = pos;
              }
            })
            .catch(() => {});
          for (const pid of posIds) hudRealignIds.add(pid);
          if (!isGm) {
            showThrottledToast(toRevertPos[0].reason);
          }
        }

        if (hudRealignIds.size > 0) {
          await syncTokensHudBatch({ tokenIds: Array.from(hudRealignIds) }).catch(() => {});
        }
      } finally {
        window.setTimeout(() => {
          enforcing = false;
        }, 140);
      }
    })();
  });
}

/** 兼容旧引用 */
export function startPlGuardRuntime(myPlayerId: string): void {
  startSceneGuardRuntime('PLAYER', myPlayerId);
}
