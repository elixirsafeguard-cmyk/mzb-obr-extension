import { describe, expect, it, vi } from 'vitest';
import type { Image, Item } from '@owlbear-rodeo/sdk';

vi.mock('@owlbear-rodeo/sdk', () => {
  const makeBuilder = (kind: 'LINE' | 'SHAPE') => {
    const obj: Record<string, unknown> = { id: `${kind}_1`, type: kind, metadata: {} };
    const b: Record<string, unknown> = {
      build: () => obj,
    };
    for (const m of [
      'shapeType',
      'position',
      'width',
      'height',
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
  };
});

import {
  buildBlueprintObrItems,
  extractSceneLayoutFromItems,
  type TerrainBlueprintDoc,
} from './terrainBlueprint';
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
    const layout = extractSceneLayoutFromItems([map1], 150);

    const doc: TerrainBlueprintDoc = {
      blueprintId: 'treehouse_day_v1',
      maps: [
        {
          mapName: 'Treehouse 1F Oct10AM Day',
          refCols: 16,
          refRows: 14,
          items: [
            { kind: 'difficult', x: 6, y: 3, w: 4, h: 1, label: '木板吊桥' },
            { kind: 'low_wall', x: 1, y: 2, w: 3, h: 1, label: '木工台' },
            { kind: 'glass_window', x1: 3, y1: 1, x2: 4, y2: 1, label: '北窗' },
            { kind: 'high_ground', x: 0, y: 0, w: 16, h: 14, label: '树屋高台' },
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
    expect(res.items).toHaveLength(4);
    expect(res.items.every((it) => it.locked)).toBe(true);

    const tags = res.items.map((it) => it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata);
    expect(tags[0].difficultTerrain).toBe(true);
    expect(tags[0].blueprintId).toBe('treehouse_day_v1');
    expect(tags[1].wallKind).toBe('low_wall');
    expect(tags[2].wallKind).toBe('glass_window');
    expect(tags[3].terrainKind).toBe('high_ground');
  });
});
