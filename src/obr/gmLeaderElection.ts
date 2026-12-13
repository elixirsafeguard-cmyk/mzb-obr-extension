import OBR, { type Player } from '@owlbear-rodeo/sdk';

/**
 * 等待 OBR SDK 完成 iframe postMessage 握手。
 * - 真实浏览器未握手时 `OBR.isReady === false`，调用 SDK 会直接抛 `Unable to send message: not ready`；
 * - 离屏 / Vitest 虚拟沙盒中 `OBR.isReady` 为 `true` 或 `undefined`，直接立即放行。
 */
export function waitForObrReady(timeoutMs = 8000): Promise<boolean> {
  if (typeof OBR === 'undefined' || !OBR) {
    return Promise.resolve(false);
  }
  if (OBR.isAvailable === false && typeof OBR.onReady !== 'function') {
    return Promise.resolve(false);
  }
  if (OBR.isReady !== false || typeof OBR.onReady !== 'function') {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = globalThis.setTimeout(() => finish(OBR.isReady !== false), timeoutMs);
    try {
      OBR.onReady(() => {
        globalThis.clearTimeout(timer);
        finish(true);
      });
    } catch {
      globalThis.clearTimeout(timer);
      finish(false);
    }
  });
}

/**
 * 安全执行 OBR 事件退订，防止组件在握手完成前或 iframe 销毁期调用 `unsub()` 触发同步 `not ready` 崩溃。
 */
export function safeObrUnsub(unsub?: (() => void) | null): void {
  if (typeof unsub !== 'function') return;
  try {
    if (OBR.isReady === false) return;
    unsub();
  } catch {
    // 忽略 iframe 卸载或握手期退订异常
  }
}

/**
 * 纯函数：根据自身 ID/角色与当前房间在线同伴列表，确定性选出全房唯一的主控 GM（按 playerId 字典序取最小）。
 * 当房间内同时存在 2 名以上 GM（如主副 KP 同房，或单 KP 双开浏览器标签页）时，
 * 所有后台自动守护（地形同步、传送门瞬移、防作弊回弹、HUD 自愈、全灭自动结战）仅由唯一主控 GM 执行，彻底根除双份抢写。
 */
export function computeIsPrimaryGmLeader(
  myId: string,
  myRole: 'GM' | 'PLAYER',
  partyPlayers: ReadonlyArray<{ id: string; role?: 'GM' | 'PLAYER' }>
): boolean {
  if (myRole !== 'GM') return false;
  if (!myId) return true;
  const gmIds = new Set<string>([myId]);
  for (const p of partyPlayers) {
    if (p && p.role === 'GM' && p.id) {
      gmIds.add(p.id);
    }
  }
  const sorted = Array.from(gmIds).sort();
  return sorted[0] === myId;
}

let leaderElectionStarted = false;
let cachedMyId = '';
let cachedMyRole: 'GM' | 'PLAYER' = 'PLAYER';
let cachedPartyPlayers: Player[] = [];
let cachedIsPrimaryGm = false;

function recomputeLeaderCache(): void {
  cachedIsPrimaryGm = computeIsPrimaryGmLeader(cachedMyId, cachedMyRole, cachedPartyPlayers);
}

/**
 * 在当前 iframe 启动唯一主控 GM 实时选举监听（幂等单例，多处调用仅初始化一次）。
 */
export function initGmLeaderElection(): void {
  if (leaderElectionStarted) return;
  if (typeof OBR === 'undefined' || OBR.isAvailable === false) return;
  leaderElectionStarted = true;

  void waitForObrReady().then(async (ready) => {
    if (!ready) return;
    try {
      const [id, role, party] = await Promise.all([
        OBR.player.getId().catch(() => ''),
        OBR.player.getRole().catch(() => 'PLAYER' as const),
        typeof OBR.party?.getPlayers === 'function'
          ? OBR.party.getPlayers().catch(() => [] as Player[])
          : Promise.resolve([] as Player[]),
      ]);
      cachedMyId = id;
      cachedMyRole = role === 'GM' ? 'GM' : 'PLAYER';
      cachedPartyPlayers = Array.isArray(party) ? party : [];
      recomputeLeaderCache();

      if (typeof OBR.player?.onChange === 'function') {
        OBR.player.onChange((me) => {
          cachedMyId = me.id || cachedMyId;
          cachedMyRole = me.role === 'GM' ? 'GM' : 'PLAYER';
          recomputeLeaderCache();
        });
      }
      if (typeof OBR.party?.onChange === 'function') {
        OBR.party.onChange((players) => {
          cachedPartyPlayers = Array.isArray(players) ? players : [];
          recomputeLeaderCache();
        });
      }
    } catch {
      // 忽略初始化瞬时错误
    }
  });
}

/**
 * 同步读取当前客户端是否为全房唯一主控 GM（若选举尚未初始化完成，退化按 fallbackIsGm 判定）。
 */
export function isPrimaryGmLeader(fallbackIsGm = false): boolean {
  initGmLeaderElection();
  if (!cachedMyId) return fallbackIsGm;
  return cachedIsPrimaryGm;
}

/**
 * 异步精确核验当前客户端是否为全房唯一主控 GM。
 */
export async function checkIsPrimaryGmLeader(): Promise<boolean> {
  const ready = await waitForObrReady();
  if (!ready) return false;
  if (!cachedMyId) {
    try {
      const [id, role, party] = await Promise.all([
        OBR.player.getId().catch(() => ''),
        OBR.player.getRole().catch(() => 'PLAYER' as const),
        typeof OBR.party?.getPlayers === 'function'
          ? OBR.party.getPlayers().catch(() => [] as Player[])
          : Promise.resolve([] as Player[]),
      ]);
      cachedMyId = id;
      cachedMyRole = role === 'GM' ? 'GM' : 'PLAYER';
      cachedPartyPlayers = Array.isArray(party) ? party : [];
      recomputeLeaderCache();
    } catch {
      return false;
    }
  }
  return cachedIsPrimaryGm;
}
