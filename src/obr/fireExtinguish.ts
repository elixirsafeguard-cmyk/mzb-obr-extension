import OBR, { buildImage, isImage, isShape, type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type EnvTagMetadata,
  type RoomRosterMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { removeStatus } from '../rules/statusRules';
import { resolveAssetUrl } from '../rules/pixelAssets';
import { writeTokenCombat } from './storage';
import { syncTokenHud } from './tokenHudRenderer';

const FIRE_NAME_RE = /燃烧火海|火海|火焰|明火|burning|terrain_fire/i;
const WATER_NAME_RE = /浅水|积水|积涝|泥泞|water|terrain_water|terrain_mud/i;

export function isFireHazardItem(item: Item): boolean {
  if (!item.visible || item.layer === 'CHARACTER') return false;
  const tag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  if (tag?.terrainKind === 'burning') return true;
  if (tag?.terrainLabel && FIRE_NAME_RE.test(tag.terrainLabel)) return true;
  if (item.name && FIRE_NAME_RE.test(item.name)) return true;
  return false;
}

export function isWaterZoneItem(item: Item): boolean {
  if (!item.visible || item.layer === 'CHARACTER') return false;
  const tag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  if (tag?.terrainKind === 'water') return true;
  if (tag?.terrainLabel && WATER_NAME_RE.test(tag.terrainLabel)) return true;
  if (item.name && WATER_NAME_RE.test(item.name)) return true;
  return false;
}

function estimateItemHalfExtent(item: Item, dpi: number): { halfW: number; halfH: number; cx: number; cy: number } {
  const safeDpi = Math.max(10, dpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  if (isImage(item) && item.image?.width && item.image?.height && item.grid?.dpi) {
    const unit = safeDpi / item.grid.dpi;
    const w = item.image.width * unit * sx;
    const h = item.image.height * unit * sy;
    const offX = (item.grid.offset?.x ?? item.image.width / 2) * unit * sx;
    const offY = (item.grid.offset?.y ?? item.image.height / 2) * unit * sy;
    return {
      halfW: w / 2,
      halfH: h / 2,
      cx: item.position.x - offX + w / 2,
      cy: item.position.y - offY + h / 2,
    };
  }
  if (isShape(item)) {
    const w = Math.abs(item.width * sx);
    const h = Math.abs(item.height * sy);
    if (item.shapeType === 'RECTANGLE') {
      return { halfW: w / 2, halfH: h / 2, cx: item.position.x + w / 2, cy: item.position.y + h / 2 };
    }
    return { halfW: w / 2, halfH: h / 2, cx: item.position.x, cy: item.position.y };
  }
  return { halfW: (safeDpi * sx) / 2, halfH: (safeDpi * sy) / 2, cx: item.position.x, cy: item.position.y };
}

function buildSteamTile(params: {
  pos: { x: number; y: number };
  scaleX: number;
  scaleY: number;
  label: string;
}) {
  return buildImage(
    {
      width: 288,
      height: 288,
      mime: 'image/png',
      url: resolveAssetUrl('terrain/terrain_smoke.png'),
    },
    {
      dpi: 288,
      offset: { x: 144, y: 144 },
    }
  )
    .position(params.pos)
    .scale({ x: Math.max(1, params.scaleX), y: Math.max(1, params.scaleY) })
    .layer('PROP')
    .name(params.label)
    .metadata({
      [META_KEYS.ENV_TAG]: {
        difficultTerrain: false,
        terrainKind: 'gas',
        terrainLabel: params.label,
      } satisfies EnvTagMetadata,
    })
    .build();
}

export interface ExtinguishSteamResult {
  extinguishedFires: number;
  steamSpawned: number;
  extinguishedNames: string[];
}

export interface ExtinguishTokenSnap {
  id: string;
  name: string;
  position: { x: number; y: number };
  state: TokenCombatMetadata;
}

/** 真实扑灭地图火海与角色着火状态，并在原位生成提供 20% 普通隐蔽的蒸汽/烟雾区 */
export async function extinguishFireAndSpawnSteam(params: {
  mode: 'water_macro' | 'extinguisher';
  sceneTokens: Record<string, ExtinguishTokenSnap>;
  roster: RoomRosterMetadata;
  combatRound: number;
  selectedIds?: string[];
  actorPos?: { x: number; y: number };
  radiusGrids?: number;
  steamLabel?: string;
}): Promise<ExtinguishSteamResult> {
  const {
    mode,
    sceneTokens,
    roster,
    combatRound,
    selectedIds = [],
    actorPos,
    radiusGrids = 3,
    steamLabel = mode === 'extinguisher' ? '干粉蒸汽烟雾(20%隐蔽)' : '浓密蒸汽(20%隐蔽)',
  } = params;

  const [items, dpi] = await Promise.all([
    OBR.scene.items.getItems(),
    OBR.scene.grid.getDpi().catch(() => 150),
  ]);
  const safeDpi = Math.max(10, dpi);

  const allFires = items.filter(isFireHazardItem);
  const allWaters = items.filter(isWaterZoneItem);
  const selectedSet = new Set(selectedIds);

  let targetFires: Item[] = [];
  if (mode === 'extinguisher' && actorPos) {
    const maxDistPx = (radiusGrids + 0.6) * safeDpi;
    targetFires = allFires.filter((f) => {
      const ext = estimateItemHalfExtent(f, safeDpi);
      const dist = Math.hypot(ext.cx - actorPos.x, ext.cy - actorPos.y) - Math.max(ext.halfW, ext.halfH);
      return dist <= maxDistPx;
    });
  } else {
    const selectedFires = allFires.filter((f) => selectedSet.has(f.id));
    if (selectedFires.length > 0) {
      targetFires = selectedFires;
    } else if (allFires.length > 0 && allWaters.length > 0) {
      const touching = allFires.filter((f) => {
        const fe = estimateItemHalfExtent(f, safeDpi);
        return allWaters.some((w) => {
          const we = estimateItemHalfExtent(w, safeDpi);
          const dx = Math.abs(fe.cx - we.cx);
          const dy = Math.abs(fe.cy - we.cy);
          return dx <= fe.halfW + we.halfW + safeDpi * 1.1 && dy <= fe.halfH + we.halfH + safeDpi * 1.1;
        });
      });
      targetFires = touching.length > 0 ? touching : allFires;
    } else {
      targetFires = allFires;
    }
  }

  const steamTiles: Item[] = [];
  if (targetFires.length > 0) {
    for (const fire of targetFires) {
      const ext = estimateItemHalfExtent(fire, safeDpi);
      const scaleX = Math.max(1, Math.round((ext.halfW * 2) / safeDpi));
      const scaleY = Math.max(1, Math.round((ext.halfH * 2) / safeDpi));
      steamTiles.push(
        buildSteamTile({
          pos: { x: ext.cx, y: ext.cy },
          scaleX,
          scaleY,
          label: steamLabel,
        })
      );
    }
    await OBR.scene.items.deleteItems(targetFires.map((f) => f.id));
    await OBR.scene.items.addItems(steamTiles);
  } else if (mode === 'extinguisher' && actorPos) {
    steamTiles.push(
      buildSteamTile({
        pos: { x: actorPos.x, y: actorPos.y },
        scaleX: 2,
        scaleY: 2,
        label: steamLabel,
      })
    );
    await OBR.scene.items.addItems(steamTiles);
  } else {
    // 场上无火海块但触发火遇积水宏：在首个选中棋子或视野中心补生一块 2×2 浓密蒸汽
    let spawnPos: { x: number; y: number } | null = null;
    const firstSelectedTok = selectedIds.map((id) => sceneTokens[id]).find(Boolean);
    if (firstSelectedTok) {
      spawnPos = firstSelectedTok.position;
    } else if (allWaters.length > 0) {
      const we = estimateItemHalfExtent(allWaters[0], safeDpi);
      spawnPos = { x: we.cx, y: we.cy };
    } else {
      try {
        const [vw, vh] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
        spawnPos = await OBR.viewport.inverseTransformPoint({ x: vw / 2, y: vh / 2 });
      } catch {
        spawnPos = null;
      }
    }
    if (spawnPos) {
      steamTiles.push(
        buildSteamTile({
          pos: spawnPos,
          scaleX: 2,
          scaleY: 2,
          label: steamLabel,
        })
      );
      await OBR.scene.items.addItems(steamTiles);
    }
  }

  // 同步清除受影响角色身上的着火（burning）状态
  const candidateTokens = Object.values(sceneTokens).filter((tok) => {
    if (!tok.state.statuses.some((st) => st.id === 'burning')) return false;
    if (selectedSet.has(tok.id)) return true;
    if (mode === 'extinguisher' && actorPos) {
      return Math.hypot(tok.position.x - actorPos.x, tok.position.y - actorPos.y) <= (radiusGrids + 0.6) * safeDpi;
    }
    return targetFires.some((f) => {
      const ext = estimateItemHalfExtent(f, safeDpi);
      return (
        Math.abs(tok.position.x - ext.cx) <= ext.halfW + safeDpi * 0.6 &&
        Math.abs(tok.position.y - ext.cy) <= ext.halfH + safeDpi * 0.6
      );
    });
  });

  const extinguishedNames: string[] = [];
  for (const tok of candidateTokens) {
    const nextState = {
      ...tok.state,
      statuses: removeStatus(tok.state.statuses, 'burning'),
    };
    await writeTokenCombat(tok.id, () => nextState);
    await syncTokenHud(tok.id, nextState, {
      profile: roster.characters[tok.state.charId],
      combatRound,
    });
    extinguishedNames.push(
      tok.state.customName ?? roster.characters[tok.state.charId]?.name ?? tok.name
    );
  }

  return {
    extinguishedFires: targetFires.length,
    steamSpawned: steamTiles.length,
    extinguishedNames,
  };
}

/**
 * 检测给定世界坐标是否处在场景已有的浅水/积水地形区内（供身上着火角色在积水区直接翻滚扑灭火焰）
 */
export async function isPositionInWaterZoneOnScene(
  pos: { x: number; y: number },
  dpi: number
): Promise<boolean> {
  if (!OBR.isAvailable) return false;
  try {
    const items = await OBR.scene.items.getItems(isWaterZoneItem);
    const pad = Math.max(12, dpi * 0.25);
    return items.some((w) => {
      const ext = estimateItemHalfExtent(w, dpi);
      return (
        Math.abs(pos.x - ext.cx) <= ext.halfW + pad &&
        Math.abs(pos.y - ext.cy) <= ext.halfH + pad
      );
    });
  } catch {
    return false;
  }
}
