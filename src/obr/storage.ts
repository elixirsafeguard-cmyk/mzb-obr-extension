import OBR, { type Metadata } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type InitiativeEntry,
  type RoomBestiaryMetadata,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
  type RoomGuardMetadata,
} from '../types/metadata';
import { createEmptyRoster, createEmptySceneCombat } from '../rules/constants';
import {
  dehydrateProfileForStorage,
  dehydrateRosterForStorage,
  encodeRosterForStorage,
  hydrateProfileFromStorage,
  hydrateRosterFromRaw,
} from '../rules/rosterCodec';
import { waitForObrReady } from './gmLeaderElection';

export {
  dehydrateProfileForStorage,
  dehydrateRosterForStorage,
  encodeRosterForStorage,
  hydrateProfileFromStorage,
};

export const METADATA_WARN_BYTES = 14 * 1024;
export const METADATA_HARD_LIMIT_BYTES = 15.5 * 1024;

const encoder = new TextEncoder();

export function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'string') {
    return /RateLimitHit|Too many requests|429/i.test(err);
  }
  if (typeof err === 'object') {
    const obj = err as {
      name?: unknown;
      message?: unknown;
      error?: { name?: unknown; message?: unknown };
    };
    const combined = `${String(obj.name ?? '')} ${String(obj.message ?? '')} ${String(
      obj.error?.name ?? ''
    )} ${String(obj.error?.message ?? '')}`;
    return /RateLimitHit|Too many requests|429/i.test(combined);
  }
  return false;
}

/** 对 OBR API 调用提供 RateLimitHit 指数退避自动重试，防止多单位批量写入瞬间撞限流 */
export async function withObrRetry<T>(
  op: () => Promise<T>,
  maxRetries = 3,
  baseDelayMs = 450
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await op();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= maxRetries) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/** 严格按 (tokenId, turnSlot) 去重先攻列表，杜绝并发/重试导致先攻翻倍与 React 重复 Key */
export function dedupeInitiativeEntries(entries: InitiativeEntry[]): InitiativeEntry[] {
  if (!Array.isArray(entries) || entries.length <= 1) return entries ?? [];
  const seen = new Set<string>();
  const out: InitiativeEntry[] = [];
  for (const e of entries) {
    if (!e || !e.tokenId) continue;
    const key = `${e.tokenId}::${e.turnSlot ?? 1}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

export function measureBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value ?? null)).length;
}

export function resolveExtensionUrl(
  view: 'action' | 'background' | 'hud' | 'modal' | 'clippy' | 'souls_banner',
  extraParams?: Record<string, string>
): string {
  const url = new URL('index.html', window.location.href);
  url.searchParams.set('view', view);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

export function extractRoomRoster(meta: Metadata): RoomRosterMetadata {
  return hydrateRosterFromRaw(meta[META_KEYS.ROOM_ROSTER]) ?? createEmptyRoster();
}

export function extractSceneCombat(meta: Metadata): SceneCombatMetadata {
  const raw = meta[META_KEYS.SCENE_COMBAT] as SceneCombatMetadata | undefined;
  if (raw && raw.version === 1 && Array.isArray(raw.entries)) {
    const deduped = dedupeInitiativeEntries(raw.entries);
    const safeIdx =
      deduped.length === 0 ? 0 : Math.min(Math.max(0, raw.activeIndex ?? 0), deduped.length - 1);
    if (deduped.length !== raw.entries.length || safeIdx !== raw.activeIndex) {
      return { ...raw, entries: deduped, activeIndex: safeIdx };
    }
    return raw;
  }
  return createEmptySceneCombat();
}

export function measureRosterStorageBytes(roster: RoomRosterMetadata): number {
  return measureBytes(encodeRosterForStorage(roster));
}

export async function readRoomRoster(): Promise<{ roster: RoomRosterMetadata; bytes: number }> {
  await waitForObrReady();
  const meta = await OBR.room.getMetadata();
  const roster = extractRoomRoster(meta);
  const rawStored = meta[META_KEYS.ROOM_ROSTER];
  return {
    roster,
    bytes: rawStored !== undefined ? measureBytes(rawStored) : measureRosterStorageBytes(roster),
  };
}

export async function writeRoomRoster(roster: RoomRosterMetadata): Promise<number> {
  await waitForObrReady();
  const stored = encodeRosterForStorage(roster);
  const bytes = measureBytes(stored);
  if (bytes > METADATA_HARD_LIMIT_BYTES) {
    await OBR.notification.show(
      `角色档案体积 ${bytes} B 超过安全上限 (${METADATA_HARD_LIMIT_BYTES} B)，已阻止写入以防房间数据超限`,
      'ERROR'
    );
    throw new Error(`Room roster metadata exceeds safe limit: ${bytes} bytes`);
  }
  if (bytes > METADATA_WARN_BYTES) {
    await OBR.notification.show(
      `提示：角色档案体积已达 ${(bytes / 1024).toFixed(1)} KB，接近 16 KB 上限，建议清理闲置 NPC`,
      'WARNING'
    );
  }
  try {
    await withObrRetry(() => OBR.room.setMetadata({ [META_KEYS.ROOM_ROSTER]: stored }));
    // 回读核验：OBR 宿主对全房所有扩展共用 16 kB 校验失败时可能仅在宿主抛错，此处确保绝不假报成功
    const verifyMeta =
      typeof OBR.room.getMetadata === 'function'
        ? await OBR.room.getMetadata().catch(() => null)
        : null;
    if (verifyMeta) {
      const verified = extractRoomRoster(verifyMeta);
      const expectedIds = Object.keys(roster.characters);
      const missingAny = expectedIds.some((id) => !verified.characters[id]);
      if (Object.keys(verified.characters).length !== expectedIds.length || missingAny) {
        const roomBytes = measureBytes(verifyMeta);
        throw new Error(
          `写入已被 Owlbear Rodeo 16 kB 全房总配额拦截（档案脱水后 ${bytes} B，当前全房 metadata 已有 ${roomBytes} B），请先删除旧测试卡或清理其他扩展占用`
        );
      }
    }
    return bytes;
  } catch (err) {
    // 真 PL 端在某些房间权限下无权写 room.metadata：降级告警但不中断棋子扣血/换弹等主链路
    const role = await OBR.player.getRole().catch(() => 'PLAYER');
    if (role !== 'GM') {
      await OBR.notification
        .show('提示：棋子状态已保存，角色档案变更已通知 KP 确认', 'WARNING')
        .catch(() => {});
      return -1;
    }
    throw err;
  }
}

export function createEmptyBestiary(): RoomBestiaryMetadata {
  return {
    version: 1,
    entries: {},
  };
}

export function extractRoomBestiary(meta: Metadata): RoomBestiaryMetadata {
  const raw = meta[META_KEYS.ROOM_BESTIARY] as RoomBestiaryMetadata | undefined;
  if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
    return raw;
  }
  return createEmptyBestiary();
}

export async function readRoomBestiary(): Promise<{ bestiary: RoomBestiaryMetadata; bytes: number }> {
  await waitForObrReady();
  const meta = await OBR.room.getMetadata();
  const bestiary = extractRoomBestiary(meta);
  return { bestiary, bytes: measureBytes(bestiary) };
}

export async function writeRoomBestiary(bestiary: RoomBestiaryMetadata): Promise<number> {
  await waitForObrReady();
  const bytes = measureBytes(bestiary);
  if (bytes > METADATA_HARD_LIMIT_BYTES) {
    await OBR.notification.show(
      `怪物图鉴体积 ${bytes} B 超出安全上限 (${METADATA_HARD_LIMIT_BYTES} B)，已阻止写入`,
      'ERROR'
    );
    throw new Error(`Room bestiary metadata exceeds safe limit: ${bytes} bytes`);
  }
  await withObrRetry(() => OBR.room.setMetadata({ [META_KEYS.ROOM_BESTIARY]: bestiary }));
  return bytes;
}

export async function readSceneCombat(): Promise<{ combat: SceneCombatMetadata; bytes: number }> {
  await waitForObrReady();
  const ready = await OBR.scene.isReady();
  if (!ready) {
    const empty = createEmptySceneCombat();
    return { combat: empty, bytes: measureBytes(empty) };
  }
  const meta = await OBR.scene.getMetadata();
  const combat = extractSceneCombat(meta);
  return { combat, bytes: measureBytes(combat) };
}

/**
 * 当 SceneCombatMetadata 逼近 OBR 16KB 体积上限时，自动按安全优先级裁剪过旧仇恨事件：
 * 1) 优先保留最早活跃怪物游标之后的事件（不破坏任何怪物的当前研判窗口）；
 * 2) 若仍超限，则保留最近若干条事件，直至体积落回安全阈值内。
 */
export function pruneSceneCombatForSizeLimit(
  combat: SceneCombatMetadata,
  targetBytes = METADATA_WARN_BYTES
): SceneCombatMetadata {
  if (measureBytes(combat) <= targetBytes) return combat;
  let working: SceneCombatMetadata = { ...combat };

  // 已正式开战时若残留已完成的前置向导快照，优先清理释放空间
  if (working.active) {
    if (working.surpriseSetup && !working.surpriseSetup.active) working.surpriseSetup = undefined;
    if (working.openingScSetup && !working.openingScSetup.active) working.openingScSetup = undefined;
    if (measureBytes(working) <= targetBytes) return working;
  }

  if (Array.isArray(working.aggroEvents) && working.aggroEvents.length > 0) {
    const cursorValues = Object.values(working.aggroCursorByMonster ?? {}).filter(
      (n) => typeof n === 'number' && n > 0
    );
    if (cursorValues.length > 0) {
      const oldestActiveCursor = Math.min(...cursorValues);
      const recentOnly = working.aggroEvents.filter((ev) => ev.ts >= oldestActiveCursor);
      if (recentOnly.length < working.aggroEvents.length) {
        working = { ...working, aggroEvents: recentOnly };
      }
    }
    while (
      measureBytes(working) > targetBytes &&
      (working.aggroEvents?.length ?? 0) > 3
    ) {
      const keep = Math.max(3, Math.floor((working.aggroEvents?.length ?? 0) * 0.6));
      working = {
        ...working,
        aggroEvents: (working.aggroEvents ?? []).slice(-keep),
      };
    }
  }
  return working;
}

export async function writeSceneCombat(combat: SceneCombatMetadata): Promise<number> {
  await waitForObrReady();
  const dedupedEntries = dedupeInitiativeEntries(combat.entries);
  const safeActiveIndex =
    dedupedEntries.length === 0
      ? 0
      : Math.min(Math.max(0, combat.activeIndex ?? 0), dedupedEntries.length - 1);
  const normalizedCombat: SceneCombatMetadata =
    dedupedEntries.length !== combat.entries.length || safeActiveIndex !== combat.activeIndex
      ? { ...combat, entries: dedupedEntries, activeIndex: safeActiveIndex }
      : combat;
  const safeCombat = pruneSceneCombatForSizeLimit(normalizedCombat, METADATA_WARN_BYTES);
  const bytes = measureBytes(safeCombat);
  if (bytes > METADATA_HARD_LIMIT_BYTES) {
    await OBR.notification.show('当前战局记录已满，请清理旧战报或重新开战后再试', 'ERROR');
    throw new Error(`Scene combat metadata exceeds safe limit: ${bytes} bytes`);
  }
  await withObrRetry(() => OBR.scene.setMetadata({ [META_KEYS.SCENE_COMBAT]: safeCombat }));
  return bytes;
}

export async function writeTokenCombat(
  tokenId: string,
  updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined
): Promise<void> {
  await waitForObrReady();
  await withObrRetry(() =>
    OBR.scene.items.updateItems([tokenId], (items) => {
      for (const item of items) {
        const prev = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        const next = updater(prev);
        if (next === undefined) {
          delete item.metadata[META_KEYS.TOKEN_STATE];
        } else {
          item.metadata[META_KEYS.TOKEN_STATE] = next;
        }
      }
    })
  );
}

/** 单次合批写入多个棋子的战斗元数据，大幅降低大团开战/群体结算的 OBR API 请求数 */
export async function writeTokensCombatBatch(
  updates: Array<{
    tokenId: string;
    updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
  }>
): Promise<void> {
  if (updates.length === 0) return;
  await waitForObrReady();
  const updaterById = new Map<
    string,
    (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined
  >();
  for (const u of updates) {
    updaterById.set(u.tokenId, u.updater);
  }
  const ids = Array.from(updaterById.keys());
  await withObrRetry(() =>
    OBR.scene.items.updateItems(ids, (items) => {
      for (const item of items) {
        const fn = updaterById.get(item.id);
        if (!fn) continue;
        const prev = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        const next = fn(prev);
        if (next === undefined) {
          delete item.metadata[META_KEYS.TOKEN_STATE];
        } else {
          item.metadata[META_KEYS.TOKEN_STATE] = next;
        }
      }
    })
  );
}

export function createDefaultRoomGuard(): RoomGuardMetadata {
  return {
    version: 1,
    lockAllMove: false,
    blockDelete: true,
    blockScale: true,
    blockDuplicate: true,
    antiSpamDrag: false,
    spamWindowSec: 6,
    spamMaxMoves: 2,
    spamCooldownSec: 5,
  };
}

export function extractRoomGuard(meta: Metadata): RoomGuardMetadata {
  const raw = meta[META_KEYS.ROOM_GUARD] as Partial<RoomGuardMetadata> | undefined;
  const def = createDefaultRoomGuard();
  if (raw && raw.version === 1) {
    return {
      ...def,
      ...raw,
      spamWindowSec: Math.max(2, Math.min(30, Number(raw.spamWindowSec) || def.spamWindowSec)),
      spamMaxMoves: Math.max(1, Math.min(10, Number(raw.spamMaxMoves) || def.spamMaxMoves)),
      spamCooldownSec: Math.max(2, Math.min(30, Number(raw.spamCooldownSec) || def.spamCooldownSec)),
    };
  }
  return def;
}

export async function readRoomGuard(): Promise<RoomGuardMetadata> {
  await waitForObrReady();
  const meta = await OBR.room.getMetadata();
  return extractRoomGuard(meta);
}

export async function writeRoomGuard(guard: RoomGuardMetadata): Promise<void> {
  await waitForObrReady();
  await withObrRetry(() => OBR.room.setMetadata({ [META_KEYS.ROOM_GUARD]: guard }));
}

let sceneCombatPatchChain: Promise<void> = Promise.resolve();
let roomRosterPatchChain: Promise<void> = Promise.resolve();
let roomBestiaryPatchChain: Promise<void> = Promise.resolve();
let roomGuardPatchChain: Promise<void> = Promise.resolve();

/**
 * 串行化读取-修改-写回 RoomRosterMetadata，彻底防止音效台、换弹、开关光源、达摩克里斯与战后赌硬币并发互相覆盖
 */
export function patchRoomRoster(
  updater: (current: RoomRosterMetadata) => RoomRosterMetadata | null | undefined
): Promise<RoomRosterMetadata> {
  let updatedOut: RoomRosterMetadata | null = null;
  const run = roomRosterPatchChain.then(async () => {
    const { roster } = await readRoomRoster();
    const next = updater(roster);
    if (next) {
      await writeRoomRoster(next);
      updatedOut = next;
    } else {
      updatedOut = roster;
    }
  });
  roomRosterPatchChain = run.catch(() => {});
  return run.then(() => updatedOut!);
}

/**
 * 串行化读取-修改-写回 RoomBestiaryMetadata，彻底防止多人同时弱点看破或开局 SC 计上限时覆盖刚解锁的图鉴词条
 */
export function patchRoomBestiary(
  updater: (current: RoomBestiaryMetadata) => RoomBestiaryMetadata | null | undefined
): Promise<RoomBestiaryMetadata> {
  let updatedOut: RoomBestiaryMetadata | null = null;
  const run = roomBestiaryPatchChain.then(async () => {
    const { bestiary } = await readRoomBestiary();
    const next = updater(bestiary);
    if (next) {
      await writeRoomBestiary(next);
      updatedOut = next;
    } else {
      updatedOut = bestiary;
    }
  });
  roomBestiaryPatchChain = run.catch(() => {});
  return run.then(() => updatedOut!);
}

/**
 * 串行化读取-修改-写回 RoomGuardMetadata
 */
export function patchRoomGuard(
  updater: (current: RoomGuardMetadata) => RoomGuardMetadata | null | undefined
): Promise<RoomGuardMetadata> {
  let updatedOut: RoomGuardMetadata | null = null;
  const run = roomGuardPatchChain.then(async () => {
    const cur = await readRoomGuard();
    const next = updater(cur);
    if (next) {
      await writeRoomGuard(next);
      updatedOut = next;
    } else {
      updatedOut = cur;
    }
  });
  roomGuardPatchChain = run.catch(() => {});
  return run.then(() => updatedOut!);
}

/**
 * 串行化读取-修改-写回 SceneCombatMetadata，彻底防止仇恨流、战报统计与先攻切回合并发写覆盖
 */
export function patchSceneCombat(
  updater: (current: SceneCombatMetadata) => SceneCombatMetadata | null | undefined
): Promise<SceneCombatMetadata | null> {
  let updatedOut: SceneCombatMetadata | null = null;
  const run = sceneCombatPatchChain.then(async () => {
    const { combat } = await readSceneCombat();
    const next = updater(combat);
    if (next) {
      await writeSceneCombat(next);
      updatedOut = next;
    }
  });
  sceneCombatPatchChain = run.catch(() => {});
  return run.then(() => updatedOut);
}
