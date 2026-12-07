import OBR, { type Metadata } from '@owlbear-rodeo/sdk';
import { META_KEYS, type RoomBestiaryMetadata, type RoomRosterMetadata, type SceneCombatMetadata, type TokenCombatMetadata, type RoomGuardMetadata } from '../types/metadata';
import { createEmptyRoster, createEmptySceneCombat } from '../rules/constants';

export const METADATA_WARN_BYTES = 14 * 1024;
export const METADATA_HARD_LIMIT_BYTES = 15.5 * 1024;

const encoder = new TextEncoder();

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
  const raw = meta[META_KEYS.ROOM_ROSTER] as RoomRosterMetadata | undefined;
  if (raw && raw.version === 1 && raw.characters) {
    return raw;
  }
  return createEmptyRoster();
}

export function extractSceneCombat(meta: Metadata): SceneCombatMetadata {
  const raw = meta[META_KEYS.SCENE_COMBAT] as SceneCombatMetadata | undefined;
  if (raw && raw.version === 1 && Array.isArray(raw.entries)) {
    return raw;
  }
  return createEmptySceneCombat();
}

export async function readRoomRoster(): Promise<{ roster: RoomRosterMetadata; bytes: number }> {
  const meta = await OBR.room.getMetadata();
  const roster = extractRoomRoster(meta);
  return { roster, bytes: measureBytes(roster) };
}

export async function writeRoomRoster(roster: RoomRosterMetadata): Promise<number> {
  const bytes = measureBytes(roster);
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
  await OBR.room.setMetadata({ [META_KEYS.ROOM_ROSTER]: roster });
  return bytes;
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
  const meta = await OBR.room.getMetadata();
  const bestiary = extractRoomBestiary(meta);
  return { bestiary, bytes: measureBytes(bestiary) };
}

export async function writeRoomBestiary(bestiary: RoomBestiaryMetadata): Promise<number> {
  const bytes = measureBytes(bestiary);
  if (bytes > METADATA_HARD_LIMIT_BYTES) {
    await OBR.notification.show(
      `怪物图鉴体积 ${bytes} B 超出安全上限 (${METADATA_HARD_LIMIT_BYTES} B)，已阻止写入`,
      'ERROR'
    );
    throw new Error(`Room bestiary metadata exceeds safe limit: ${bytes} bytes`);
  }
  await OBR.room.setMetadata({ [META_KEYS.ROOM_BESTIARY]: bestiary });
  return bytes;
}

export async function readSceneCombat(): Promise<{ combat: SceneCombatMetadata; bytes: number }> {
  const ready = await OBR.scene.isReady();
  if (!ready) {
    const empty = createEmptySceneCombat();
    return { combat: empty, bytes: measureBytes(empty) };
  }
  const meta = await OBR.scene.getMetadata();
  const combat = extractSceneCombat(meta);
  return { combat, bytes: measureBytes(combat) };
}

export async function writeSceneCombat(combat: SceneCombatMetadata): Promise<number> {
  const bytes = measureBytes(combat);
  if (bytes > METADATA_HARD_LIMIT_BYTES) {
    await OBR.notification.show(`战斗状态体积 ${bytes} B 超限，已阻止写入`, 'ERROR');
    throw new Error(`Scene combat metadata exceeds safe limit: ${bytes} bytes`);
  }
  await OBR.scene.setMetadata({ [META_KEYS.SCENE_COMBAT]: combat });
  return bytes;
}

export async function writeTokenCombat(
  tokenId: string,
  updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined
): Promise<void> {
  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) {
      const prev = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      const next = updater(prev);
      if (next === undefined) {
        delete item.metadata[META_KEYS.TOKEN_STATE];
      } else {
        item.metadata[META_KEYS.TOKEN_STATE] = next;
      }
    }
  });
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
  const meta = await OBR.room.getMetadata();
  return extractRoomGuard(meta);
}

export async function writeRoomGuard(guard: RoomGuardMetadata): Promise<void> {
  await OBR.room.setMetadata({ [META_KEYS.ROOM_GUARD]: guard });
}

let sceneCombatPatchChain: Promise<void> = Promise.resolve();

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
