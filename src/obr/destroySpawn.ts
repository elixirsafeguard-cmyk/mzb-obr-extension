import OBR, { buildShape, isImage, isShape, type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, type CharacterProfile, type EnvTagMetadata, type TokenCombatMetadata } from '../types/metadata';
import { extinguishFireInArea } from '../rules/fireExtinguish';
import { broadcastLog, broadcastSfx } from './broadcast';
import { readRoomRoster, withObrRetry, writeTokenCombat } from './storage';
import { syncTokenHud } from './tokenHudRenderer';

function resolveCenter(item: Item, dpi: number): { x: number; y: number } {
  const safeDpi = Math.max(10, dpi);
  const sx = Math.abs(item.scale?.x ?? 1);
  const sy = Math.abs(item.scale?.y ?? 1);
  if (isShape(item)) {
    const wPx = item.width * sx;
    const hPx = item.height * sy;
    if (item.shapeType === 'CIRCLE') {
      return { x: item.position.x, y: item.position.y };
    }
    return { x: item.position.x + wPx / 2, y: item.position.y + hPx / 2 };
  }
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
  return { x: item.position.x, y: item.position.y };
}

/**
 * 当可破坏障碍物或三色场地机制道具被彻底摧毁时，自动在原位生成 3×3 介质区：
 * - water：生成积水困难地形并自动扑灭周围火海/着火；若成功灭火则顺带生成 20% 隐蔽蒸汽区
 * - steam：生成 20% 隐蔽蒸汽区
 * - fire：生成燃烧火海困难地形区
 */
export async function spawnMediumOnObjectDestroyed(
  item: Item,
  spawnKind: 'water' | 'steam' | 'fire',
  sourceLabel: string
): Promise<{ spawnedType: 'water' | 'steam' | 'fire'; generatedSteamFromExtinguish: boolean }> {
  const dpi = await OBR.scene.grid.getDpi().catch(() => 150);
  const safeDpi = Math.max(10, dpi);
  const center = resolveCenter(item, safeDpi);
  const diameter = safeDpi * 3;
  const radius = diameter / 2;

  const styleByKind =
    spawnKind === 'water'
      ? {
          name: `积水区:${sourceLabel}爆裂`,
          fill: '#0ea5e9',
          stroke: '#38bdf8',
          fillOpacity: 0.24,
          envTag: {
            difficultTerrain: true,
            terrainKind: 'water',
            terrainLabel: `${sourceLabel}爆裂积水区`,
          } satisfies EnvTagMetadata,
        }
      : spawnKind === 'steam'
      ? {
          name: `蒸汽隐蔽区(20%失手):${sourceLabel}`,
          fill: '#cbd5e1',
          stroke: '#e2e8f0',
          fillOpacity: 0.3,
          envTag: {
            terrainKind: 'gas',
            terrainLabel: `${sourceLabel}蒸汽隐蔽区(20%)`,
          } satisfies EnvTagMetadata,
        }
      : {
          name: `燃烧火海:${sourceLabel}爆燃`,
          fill: '#f97316',
          stroke: '#fb923c',
          fillOpacity: 0.28,
          envTag: {
            difficultTerrain: true,
            terrainKind: 'burning',
            terrainLabel: `${sourceLabel}爆燃火海`,
          } satisfies EnvTagMetadata,
        };

  const spawned = buildShape()
    .shapeType('CIRCLE')
    .position(center)
    .width(diameter)
    .height(diameter)
    .fillColor(styleByKind.fill)
    .fillOpacity(styleByKind.fillOpacity)
    .strokeColor(styleByKind.stroke)
    .strokeOpacity(0.8)
    .strokeWidth(3)
    .strokeDash([8, 6])
    .layer('DRAWING')
    .name(styleByKind.name)
    .visible(true)
    .locked(false)
    .metadata({ [META_KEYS.ENV_TAG]: styleByKind.envTag })
    .build();

  await withObrRetry(() => OBR.scene.items.addItems([spawned]));

  let generatedSteamFromExtinguish = false;
  const depoweredHoseNames: string[] = [];
  if (spawnKind === 'water') {
    const extRes = await extinguishFireInArea({
      sourceLabel: `【${sourceLabel}】爆裂涌水`,
      predicates: [(pt) => Math.hypot(pt.x - center.x, pt.y - center.y) <= radius + safeDpi * 0.75],
    });
    if (extRes.extinguishedTerrainCount > 0 || extRes.clearedBurnNames.length > 0) {
      generatedSteamFromExtinguish = true;
      const steamShape = buildShape()
        .shapeType('CIRCLE')
        .position(center)
        .width(diameter * 1.1)
        .height(diameter * 1.1)
        .fillColor('#e2e8f0')
        .fillOpacity(0.28)
        .strokeColor('#f8fafc')
        .strokeOpacity(0.82)
        .strokeWidth(3)
        .strokeDash([10, 6])
        .layer('DRAWING')
        .name(`蒸汽隐蔽区(20%失手):${sourceLabel}水灭火`)
        .visible(true)
        .locked(false)
        .metadata({
          [META_KEYS.ENV_TAG]: {
            terrainKind: 'gas',
            terrainLabel: '水灭火蒸汽区(20%普通隐蔽)',
          } satisfies EnvTagMetadata,
        })
        .build();
      await withObrRetry(() => OBR.scene.items.addItems([steamShape]));
    }

    // 联动机制：加压水泵打爆后，自动让场上「活化花园水管」失压断水，永久失去 10 尺借机与长触及威胁
    try {
      const [charItems, rosterRes] = await Promise.all([
        OBR.scene.items.getItems((it) => it.layer === 'CHARACTER'),
        readRoomRoster().catch(() => ({
          roster: { version: 1 as const, characters: {} as Record<string, CharacterProfile> },
        })),
      ]);
      for (const it of charItems) {
        const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (!st || st.version !== 1 || st.faction !== 'enemy') continue;
        const prof = rosterRes.roster.characters[st.charId];
        const unitLabel = `${st.customName ?? ''} ${prof?.name ?? ''} ${prof?.skinKey ?? ''} ${it.name ?? ''}`;
        if (!/水管|hose/i.test(unitLabel) || st.noAoO) continue;
        const nextBadges = Array.from(new Set([...(st.extraBadges ?? []), 'broken']));
        const nextHoseState: TokenCombatMetadata = {
          ...st,
          noAoO: true,
          extraBadges: nextBadges,
        };
        await writeTokenCombat(it.id, () => nextHoseState);
        await syncTokenHud(it.id, nextHoseState, { profile: prof, combatActive: true });
        depoweredHoseNames.push(st.customName ?? prof?.name ?? it.name ?? '活化花园水管');
      }
    } catch {
      // ignore hose lookup failure
    }
  }

  const hoseNote =
    depoweredHoseNames.length > 0
      ? `；【${depoweredHoseNames.join('、')}】水压骤降，已自动剥夺 10 尺借机威胁！`
      : '';
  const desc =
    spawnKind === 'water'
      ? generatedSteamFromExtinguish
        ? `原位爆出 3×3 积水困难地形，并扑灭周边火焰生成 20% 隐蔽蒸汽区！${hoseNote}`
        : `原位爆出 3×3 积水困难地形（踩入半速，遇火焰将自动灭火生蒸汽）${hoseNote}`
      : spawnKind === 'steam'
      ? '原位升腾 3×3 蒸汽区（20% 普通隐蔽失手率）'
      : '原位爆出 3×3 燃烧火海区（踩入半速且回合末 1d6+着火）';

  await broadcastLog('status', `环境联动 · 【${sourceLabel}】毁坏触发介质`, desc);
  if (spawnKind === 'water') {
    void broadcastSfx('act1_hose_pump');
  }
  return { spawnedType: spawnKind, generatedSteamFromExtinguish };
}
