import type {
  DroppedWeaponMetadata,
  InventoryItem,
  InventoryLightSpec,
  RoomRosterMetadata,
  TokenCombatMetadata,
} from '../types/metadata';
import type { WorldPoint } from './gridMath';
import type { ParsedLightSource, ParsedSceneEnvironment } from './parasiticAdapter';

export interface LightCarrierTokenSnap {
  id: string;
  name: string;
  position: WorldPoint;
  rotation?: number;
  state: TokenCombatMetadata;
}

export interface LightDroppedSnap {
  id: string;
  name: string;
  position: WorldPoint;
  rotation?: number;
  meta: DroppedWeaponMetadata;
}

export const COMPASS_DIRECTIONS: Array<{ label: string; deg: number }> = [
  { label: '北', deg: -90 },
  { label: '东北', deg: -45 },
  { label: '东', deg: 0 },
  { label: '东南', deg: 45 },
  { label: '南', deg: 90 },
  { label: '西南', deg: 135 },
  { label: '西', deg: 180 },
  { label: '西北', deg: -135 },
];

export function normalizeDeg180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d <= -180) d += 360;
  return Math.round(d);
}

/** 计算从起点指向终点的画布角度（度：0°=东，90°=南，180°=西，-90°=北） */
export function computeAimAngleDeg(from: WorldPoint, to: WorldPoint): number {
  const rad = Math.atan2(to.y - from.y, to.x - from.x);
  return normalizeDeg180((rad * 180) / Math.PI);
}

export function formatCompassDirection(deg?: number): string {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return '跟随棋子';
  const norm = normalizeDeg180(deg);
  let best = COMPASS_DIRECTIONS[0];
  let bestDiff = 999;
  for (const c of COMPASS_DIRECTIONS) {
    let diff = Math.abs(norm - c.deg);
    if (diff > 180) diff = 360 - diff;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return `${best.label}(${norm}°)`;
}

export function inventoryLightToParsedSource(params: {
  item: InventoryItem;
  ownerItemId: string;
  ownerDisplayName: string;
  position: WorldPoint;
  fallbackRotationDeg: number;
  source: 'inventory_carried' | 'inventory_dropped';
}): ParsedLightSource | null {
  const { item, ownerItemId, ownerDisplayName, position, fallbackRotationDeg, source } = params;
  const spec: InventoryLightSpec | undefined = item.lightSpec;
  if (!spec || !spec.lit) return null;

  const tier: ParsedLightSource['tier'] = spec.isStrongLight
    ? 'bright'
    : spec.brightRadiusGrids <= 0
    ? 'dim_only'
    : 'normal';

  const radiusGrids = tier === 'dim_only' ? 0 : Math.max(0, spec.brightRadiusGrids);
  const extendGrids = Math.max(radiusGrids, Math.max(1, spec.dimRadiusGrids));
  const isCone = Boolean(spec.isCone);
  const coneAngleDeg = isCone
    ? spec.coneAngleDeg ?? (spec.isStrongLight ? 55 : 60)
    : 360;
  const directionDeg =
    typeof spec.directionDeg === 'number' && Number.isFinite(spec.directionDeg)
      ? spec.directionDeg
      : fallbackRotationDeg;

  const prefix = source === 'inventory_dropped' ? '[地]' : `${ownerDisplayName}·`;

  return {
    itemId: `${ownerItemId}::${item.id}`,
    ownerTokenId: ownerItemId,
    inventoryItemId: item.id,
    name: `${prefix}${item.name}`,
    position,
    tier,
    radiusGrids,
    extendGrids,
    shape: isCone ? 'cone' : 'circle',
    directionDeg,
    coneAngleDeg,
    source,
  };
}

/** 汇总场景中全部已开启的手持光源与落地光源，并与静态/寄生场景环境合并 */
export function mergeDynamicInventoryLights(
  baseEnv: ParsedSceneEnvironment,
  sceneTokens: Record<string, LightCarrierTokenSnap>,
  sceneDroppedWeapons: Record<string, LightDroppedSnap>,
  roster: RoomRosterMetadata
): ParsedSceneEnvironment {
  const dynamicLights: ParsedLightSource[] = [];

  for (const tok of Object.values(sceneTokens)) {
    const prof = roster.characters[tok.state.charId];
    if (!prof || !prof.inventory || prof.inventory.length === 0) continue;
    const ownerName = tok.state.customName ?? prof.name ?? tok.name;
    for (const invItem of prof.inventory) {
      if (!invItem.lightSpec?.lit) continue;
      const parsed = inventoryLightToParsedSource({
        item: invItem,
        ownerItemId: tok.id,
        ownerDisplayName: ownerName,
        position: tok.position,
        fallbackRotationDeg: tok.rotation ?? 0,
        source: 'inventory_carried',
      });
      if (parsed) dynamicLights.push(parsed);
    }
  }

  for (const drop of Object.values(sceneDroppedWeapons)) {
    if (drop.meta.kind !== 'item' || !drop.meta.inventoryItem?.lightSpec?.lit) continue;
    const parsed = inventoryLightToParsedSource({
      item: drop.meta.inventoryItem,
      ownerItemId: drop.id,
      ownerDisplayName: drop.meta.droppedByName ?? '地面',
      position: drop.position,
      fallbackRotationDeg: drop.rotation ?? 0,
      source: 'inventory_dropped',
    });
    if (parsed) dynamicLights.push(parsed);
  }

  if (dynamicLights.length === 0) {
    return baseEnv;
  }

  return {
    dpi: baseEnv.dpi,
    walls: baseEnv.walls,
    lights: [...baseEnv.lights, ...dynamicLights],
    obscurementZones: baseEnv.obscurementZones,
  };
}
