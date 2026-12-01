import OBR, { isImage, isShape, type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, type EnvTagMetadata, type TokenCombatMetadata } from '../types/metadata';
import type { WorldPoint } from '../geometry/gridMath';
import { removeStatus } from './statusRules';
import { writeTokenCombat } from '../obr/storage';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog } from '../obr/broadcast';

function isFireTerrainItem(item: Item): boolean {
  if (item.layer === 'ATTACHMENT') return false;
  const tag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  const nameAndLabel = `${item.name ?? ''} ${tag?.terrainLabel ?? ''}`;
  if (tag?.terrainKind === 'flammable' && /火|fire|flame|燃/i.test(nameAndLabel)) {
    return true;
  }
  if (/燃烧火海|terrain_fire|火海|火焰地形/i.test(nameAndLabel)) {
    return true;
  }
  return false;
}

function getItemCenter(item: Item, dpi: number): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  if (isImage(item) && item.image?.width && item.image?.height && item.grid?.dpi) {
    const unitX = (safeDpi / item.grid.dpi) * sx;
    const unitY = (safeDpi / item.grid.dpi) * sy;
    const wPx = item.image.width * unitX;
    const hPx = item.image.height * unitY;
    const offX = (item.grid.offset?.x ?? item.image.width / 2) * unitX;
    const offY = (item.grid.offset?.y ?? item.image.height / 2) * unitY;
    return {
      x: item.position.x - offX + wPx / 2,
      y: item.position.y - offY + hPx / 2,
    };
  }
  if (isShape(item)) {
    const wPx = item.width * sx;
    const hPx = item.height * sy;
    if (item.shapeType === 'CIRCLE') {
      return { x: item.position.x, y: item.position.y };
    }
    return { x: item.position.x + wPx / 2, y: item.position.y + hPx / 2 };
  }
  return { x: item.position.x, y: item.position.y };
}

export async function extinguishFireInArea(opts: {
  sourceLabel: string;
  predicates: Array<(pt: WorldPoint) => boolean>;
}): Promise<{ extinguishedTerrainCount: number; clearedBurnNames: string[] }> {
  const ready = await OBR.scene.isReady();
  if (!ready) return { extinguishedTerrainCount: 0, clearedBurnNames: [] };

  const [dpi, items] = await Promise.all([
    OBR.scene.grid.getDpi(),
    OBR.scene.items.getItems(),
  ]);
  const safeDpi = Math.max(10, dpi);
  const matchesPt = (pt: WorldPoint) => opts.predicates.some((fn) => fn(pt));

  const fireTerrainIds: string[] = [];
  const fireTerrainNames: string[] = [];
  for (const it of items) {
    if (!isFireTerrainItem(it)) continue;
    const center = getItemCenter(it, safeDpi);
    if (matchesPt(center)) {
      fireTerrainIds.push(it.id);
      fireTerrainNames.push(it.name || '燃烧火海');
    }
  }

  if (fireTerrainIds.length > 0) {
    await OBR.scene.items.deleteItems(fireTerrainIds);
  }

  const clearedBurnNames: string[] = [];
  for (const it of items) {
    if (it.layer !== 'CHARACTER') continue;
    const state = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!state || state.version !== 1) continue;
    const hasBurn = state.statuses.some((s) => s.id === 'burning');
    if (!hasBurn) continue;
    if (!matchesPt(it.position)) continue;

    const nextState: TokenCombatMetadata = {
      ...state,
      statuses: removeStatus(state.statuses, 'burning'),
    };
    await writeTokenCombat(it.id, () => nextState);
    await syncTokenHud(it.id, nextState);
    clearedBurnNames.push(state.customName ?? it.name ?? it.id.slice(0, 6));
  }

  if (fireTerrainIds.length > 0 || clearedBurnNames.length > 0) {
    const parts: string[] = [];
    if (fireTerrainIds.length > 0) {
      parts.push(`扑灭火海 ${fireTerrainIds.length} 处(${fireTerrainNames.slice(0, 3).join('、')})`);
    }
    if (clearedBurnNames.length > 0) {
      parts.push(`熄灭【${clearedBurnNames.join('、')}】着火状态`);
    }
    await broadcastLog('status', `${opts.sourceLabel} · 灭火生效`, parts.join('；'));
  }

  return {
    extinguishedTerrainCount: fireTerrainIds.length,
    clearedBurnNames,
  };
}
