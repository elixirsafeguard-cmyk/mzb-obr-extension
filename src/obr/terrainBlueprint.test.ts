import { describe, expect, it, vi } from 'vitest';
import type { Image, Item } from '@owlbear-rodeo/sdk';

vi.mock('@owlbear-rodeo/sdk', () => {
  const makeBuilder = (kind: 'LINE' | 'SHAPE' | 'CURVE') => {
    const obj: Record<string, unknown> = { id: `${kind}_1`, type: kind, metadata: {} };
    const b: Record<string, unknown> = {
      build: () => obj,
    };
    for (const m of [
      'shapeType',
      'position',
      'width',
      'height',
      'rotation',
      'points',
      'closed',
      'tension',
      'startPosition',
      'endPosition',
      'fillColor',
      'fillOpacity',
      'strokeColor',
      'strokeOpacity',
      'strokeWidth',
      'strokeDash',
      'layer',
      'name',
      'visible',
      'locked',
      'metadata',
    ]) {
      b[m] = (val: unknown) => {
        obj[m] = val;
        return b;
      };
    }
    return b;
  };
  return {
    default: { isAvailable: false },
    isImage: (it: { type?: string }) => it?.type === 'IMAGE',
    buildShape: () => makeBuilder('SHAPE'),
    buildLine: () => makeBuilder('LINE'),
    buildCurve: () => makeBuilder('CURVE'),
  };
});

import {
  buildBlueprintObrItems,
  extractSceneLayoutFromItems,
  type TerrainBlueprintDoc,
} from './terrainBlueprint';
import { isDifficultTerrainItem } from '../rules/difficultTerrain';
import { META_KEYS, type EnvTagMetadata } from '../types/metadata';

function makeMockMapImage(opts: {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  imgDpi: number;
}): Image {
  return {
    id: opts.id,
    name: opts.name,
    type: 'IMAGE',
    layer: 'MAP',
    visible: true,
    locked: true,
    zIndex: 0,
    lastModified: '0',
    lastModifiedUserId: 'gm',
    createdUserId: 'gm',
    position: { x: opts.x, y: opts.y },
    rotation: 0,
    scale: { x: 1, y: 1 },
    metadata: {},
    image: {
      width: opts.width,
      height: opts.height,
      mime: 'image/png',
      url: 'https://example.test/map.png',
    },
    grid: {
      dpi: opts.imgDpi,
      offset: { x: opts.width / 2, y: opts.height / 2 },
    },
    text: {
      richText: [],
      plainText: '',
      style: {
        padding: 0,
        fontFamily: 'Roboto',
        fontSize: 16,
        fontWeight: 400,
        textAlign: 'CENTER',
        textAlignVertical: 'MIDDLE',
        fillColor: '#fff',
        fillOpacity: 1,
        strokeColor: '#000',
        strokeOpacity: 1,
        strokeWidth: 0,
        lineHeight: 1.2,
      },
      type: 'PLAIN',
      width: 'AUTO',
      height: 'AUTO',
    },
    textItemType: 'LABEL',
  } as unknown as Image;
}

describe('terrainBlueprint 地图坐标导出与蓝图批量生成', () => {
  it('准确计算地图世界包围盒与格数，并统计各图内 FOG 墙体数', () => {
    const map1 = makeMockMapImage({
      id: 'm1',
      name: 'Treehouse 1F Oct10AM Day',
      x: 1200,
      y: 1050,
      width: 4096,
      height: 3584,
      imgDpi: 256,
    });
    const fogInside = {
      id: 'f1',
      type: 'LINE',
      layer: 'FOG',
      position: { x: 1100, y: 1000 },
      metadata: {},
    } as unknown as Item;

    const layout = extractSceneLayoutFromItems([map1, fogInside], 150);
    expect(layout.maps).toHaveLength(1);
    expect(layout.maps[0].cols).toBe(16);
    expect(layout.maps[0].rows).toBe(14);
    expect(layout.maps[0].minX).toBe(0);
    expect(layout.maps[0].minY).toBe(0);
    expect(layout.maps[0].fogWallCount).toBe(1);
  });

  it('按相对网格坐标生成带 mzb/env 元数据且锁定的墙体/矮墙/困难地形/高台', () => {
    const map1 = makeMockMapImage({
      id: 'm1',
      name: 'Treehouse 1F Oct10AM Day',
      x: 1200,
      y: 1050,
      width: 4096,
      height: 3584,
      imgDpi: 256,
    });
    const mapGround = makeMockMapImage({
      id: 'm2',
      name: 'Laura House 446 Sandy St Oct10AM Day',
      x: 3300,
      y: 2550,
      width: 6600,
      height: 5100,
      imgDpi: 150,
    });
    const layout = extractSceneLayoutFromItems([map1, mapGround], 150);

    const doc: TerrainBlueprintDoc = {
      blueprintId: 'treehouse_day_v1',
      maps: [
        {
          mapName: 'Treehouse 1F Oct10AM Day',
          refCols: 16,
          refRows: 14,
          items: [
            { kind: 'difficult', shape: 'polygon', points: [[6, 3], [10, 3], [10, 5], [6, 5]], tension: 0.2, label: '木板吊桥' },
            { kind: 'low_wall', shape: 'circle', x: 1, y: 2, w: 2, h: 2, label: '圆木桌' },
            { kind: 'glass_window', x1: 3, y1: 1, x2: 4, y2: 1, label: '北窗' },
            {
              kind: 'fall_zone',
              x: 10,
              y: 13,
              w: 5,
              h: 1,
              label: '1层坠落边缘',
              fall: {
                heightFeet: 10,
                targetMapName: 'Laura House 446 Sandy St Oct10AM Day',
                targetRefCols: 44,
                targetRefRows: 34,
                landingX: 31,
                landingY: 13,
                landingLabel: '后院蹦床',
                cushionedLanding: true,
              },
            },
            {
              kind: 'portal',
              x: 9,
              y: 6,
              w: 1,
              h: 1.5,
              label: '1层东木梯→2层',
              portal: {
                targetMapName: 'Laura House 446 Sandy St Oct10AM Day',
                targetRefCols: 44,
                targetRefRows: 34,
                landingX: 21.5,
                landingY: 12,
                landingLabel: '后院大树梯脚',
              },
            },
          ],
        },
        {
          mapName: 'NonExistent Map',
          items: [],
        },
      ],
    };

    const res = buildBlueprintObrItems(doc, layout);
    expect(res.missingMaps).toEqual(['NonExistent Map']);
    expect(res.items).toHaveLength(5);
    expect(res.items.every((it) => it.locked)).toBe(true);
    expect(res.items.every((it) => it.visible === false)).toBe(true);
    // 对 PL 隐藏(visible=false)的蓝图困难地形区仍应正常触发减速判定
    expect(isDifficultTerrainItem(res.items[0])).toBe(true);
    expect(res.items[0].type).toBe('CURVE');
    expect((res.items[1] as unknown as { shapeType: string }).shapeType).toBe('CIRCLE');

    const tags = res.items.map((it) => it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata);
    expect(tags[0].difficultTerrain).toBe(true);
    expect(tags[0].blueprintId).toBe('treehouse_day_v1');
    expect(tags[1].wallKind).toBe('low_wall');
    expect(tags[2].wallKind).toBe('glass_window');
    expect(tags[3].terrainKind).toBe('fall_zone');
    expect(tags[3].fallZone?.heightFeet).toBe(10);
    expect(tags[3].fallZone?.cushionedLanding).toBe(true);
    expect(tags[3].fallZone?.landingPos).toEqual({ x: 4650, y: 1950 });
    expect(tags[4].terrainKind).toBe('portal');
    expect(tags[4].portal?.landingLabel).toBe('后院大树梯脚');
    expect(tags[4].portal?.landingPos).toEqual({ x: 3225, y: 1800 });
  });
});
