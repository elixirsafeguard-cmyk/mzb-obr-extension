import { type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, type EnvTagMetadata } from '../types/metadata';
import type { GridCell } from '../geometry/gridMath';
import { getItemWorldBounds, isPointInZoneGeometry } from '../geometry/zoneGeometry';

export interface DifficultTerrainPreset {
  id: string;
  label: string;
  file: string;
}

export const DIFFICULT_TERRAIN_PRESETS: DifficultTerrainPreset[] = [
  { id: 'rubble', label: '碎石瓦砾', file: 'terrain/terrain_rubble.png' },
  { id: 'mud', label: '泥泞积水', file: 'terrain/terrain_mud.png' },
  { id: 'glass', label: '碎玻璃渣', file: 'terrain/terrain_glass.png' },
  { id: 'clutter', label: '倾倒杂物', file: 'terrain/terrain_clutter.png' },
  { id: 'ichor', label: '诡异黏液', file: 'terrain/terrain_ichor.png' },
  { id: 'barbed_wire', label: '铁丝网', file: 'terrain/terrain_barbed_wire.png' },
  { id: 'fire', label: '燃烧火海', file: 'terrain/terrain_fire.png' },
  { id: 'water', label: '浅水积涝', file: 'terrain/terrain_water.png' },
  { id: 'blood', label: '血泊残骸', file: 'terrain/terrain_blood.png' },
  { id: 'smoke', label: '浓烟迷雾', file: 'terrain/terrain_smoke.png' },
  { id: 'ice', label: '结冰滑面', file: 'terrain/terrain_ice.png' },
  { id: 'cables', label: '散落电缆', file: 'terrain/terrain_cables.png' },
  { id: 'snow', label: '深雪积灰', file: 'terrain/terrain_snow.png' },
  { id: 'vines', label: '畸变藤蔓', file: 'terrain/terrain_vines.png' },
];

const DIFFICULT_NAME_RE =
  /困难地形|difficult|terrain_(rubble|mud|glass|clutter|ichor|barbed_wire|fire|water|blood|smoke|ice|cables|snow|vines)/i;

export function isDifficultTerrainItem(item: Item): boolean {
  const tag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  // 对 PL 隐藏（visible=false）的 DRAWING 逻辑标注区或蓝图地形区仍需生效；普通 PROP 视觉贴图隐藏时才停用
  if (!item.visible) {
    if (tag?.difficultTerrain && (Boolean(tag.blueprintId) || item.layer === 'DRAWING')) {
      return true;
    }
    return false;
  }
  if (tag?.difficultTerrain) return true;
  if (item.layer !== 'CHARACTER' && item.name && DIFFICULT_NAME_RE.test(item.name)) {
    return true;
  }
  return false;
}

export function gridCellKey(cell: GridCell): string {
  return `${cell.x},${cell.y}`;
}

export function collectDifficultTerrainCellSet(items: Item[], dpi: number): Set<string> {
  const safeDpi = Math.max(10, dpi);
  const out = new Set<string>();

  for (const item of items) {
    if (!isDifficultTerrainItem(item)) continue;

    const { minX, maxX, minY, maxY } = getItemWorldBounds(item, safeDpi);
    const startCx = Math.floor(minX / safeDpi);
    const endCx = Math.ceil(maxX / safeDpi) - 1;
    const startCy = Math.floor(minY / safeDpi);
    const endCy = Math.ceil(maxY / safeDpi) - 1;

    let addedAny = false;
    for (let cx = startCx; cx <= endCx; cx += 1) {
      const centerX = (cx + 0.5) * safeDpi;
      for (let cy = startCy; cy <= endCy; cy += 1) {
        const centerY = (cy + 0.5) * safeDpi;
        if (!isPointInZoneGeometry({ x: centerX, y: centerY }, item, safeDpi)) continue;
        out.add(`${cx},${cy}`);
        addedAny = true;
      }
    }

    if (!addedAny) {
      const cx = Math.floor(((minX + maxX) * 0.5) / safeDpi);
      const cy = Math.floor(((minY + maxY) * 0.5) / safeDpi);
      out.add(`${cx},${cy}`);
    }
  }

  return out;
}

export function doesFootprintHitDifficultTerrain(
  cells: GridCell[],
  difficultCells: Set<string>
): boolean {
  if (difficultCells.size === 0) return false;
  for (const c of cells) {
    if (difficultCells.has(`${c.x},${c.y}`)) return true;
  }
  return false;
}
