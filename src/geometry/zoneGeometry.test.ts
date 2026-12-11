import { describe, expect, it, vi } from 'vitest';
import type { Item } from '@owlbear-rodeo/sdk';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: { isAvailable: false },
  isCurve: (it: { type?: string }) => it?.type === 'CURVE',
  isShape: (it: { type?: string }) => it?.type === 'SHAPE',
  isImage: (it: { type?: string }) => it?.type === 'IMAGE',
}));

import {
  evaluateSqueezeForUnit,
  findFirstFallZoneOnStepPath,
  isPointInZoneGeometry,
} from './zoneGeometry';
import type { EnvTagMetadata } from '../types/metadata';

describe('zoneGeometry 自由多边形、正圆与旋转矩形区域判定', () => {
  it('正圆(CIRCLE) 精确排除外接正方形四角，命中圆心附近', () => {
    const circle = {
      id: 'c1',
      type: 'SHAPE',
      shapeType: 'CIRCLE',
      position: { x: 100, y: 100 },
      width: 100,
      height: 100,
      scale: { x: 1, y: 1 },
      rotation: 0,
    } as unknown as Item;

    expect(isPointInZoneGeometry({ x: 100, y: 100 }, circle, 150)).toBe(true);
    expect(isPointInZoneGeometry({ x: 130, y: 130 }, circle, 150)).toBe(true);
    // 距离圆心 hypot(45, 45) = 63.6 > 半径 50
    expect(isPointInZoneGeometry({ x: 145, y: 145 }, circle, 150)).toBe(false);
  });

  it('闭合自由多边形(CURVE / Polygon) 精确支持凹多边形判定', () => {
    // L 形凹多边形：(0,0) -> (200,0) -> (200,100) -> (100,100) -> (100,200) -> (0,200)
    const poly = {
      id: 'p1',
      type: 'CURVE',
      position: { x: 10, y: 20 },
      scale: { x: 1, y: 1 },
      rotation: 0,
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 0 },
        { x: 200, y: 100 },
        { x: 100, y: 100 },
        { x: 100, y: 200 },
        { x: 0, y: 200 },
      ],
    } as unknown as Item;

    expect(isPointInZoneGeometry({ x: 60, y: 70 }, poly, 150)).toBe(true);
    expect(isPointInZoneGeometry({ x: 60, y: 170 }, poly, 150)).toBe(true);
    // 右下凹口区域 (150+10, 150+20) 必须在多边形外部
    expect(isPointInZoneGeometry({ x: 160, y: 170 }, poly, 150)).toBe(false);
  });

  it('旋转 45° 矩形按局部坐标系精确判定', () => {
    const rect = {
      id: 'r1',
      type: 'SHAPE',
      shapeType: 'RECTANGLE',
      position: { x: 0, y: 0 },
      width: 100,
      height: 20,
      scale: { x: 1, y: 1 },
      rotation: 45,
    } as unknown as Item;

    // 沿 45° 轴线中点附近 (35, 45) 在矩形内
    expect(isPointInZoneGeometry({ x: 35, y: 45 }, rect, 150)).toBe(true);
    // 水平轴 (80, 5) 在旋转后已不在矩形内
    expect(isPointInZoneGeometry({ x: 80, y: 5 }, rect, 150)).toBe(false);
  });

  it('按 SIZ 阈值精确过滤树屋狭窄空间，并在拥挤超限时自动升级大体型为极度拥挤', () => {
    const treehouse2fZone: EnvTagMetadata = {
      terrainKind: 'squeeze_half',
      squeezeMinSiz: 70,
      squeezeCrowdLimit: 3,
    };
    const hit = [{ id: 'z_2f', tag: treehouse2fZone }];

    // SIZ <= 60（卡门 50 / 弗罗斯特 60 / 狗子）畅通无阻
    expect(evaluateSqueezeForUnit(hit, 50, new Map([['z_2f', 2]]))).toEqual({
      inHalf: false,
      inTight: false,
    });
    expect(evaluateSqueezeForUnit(hit, 60, new Map([['z_2f', 4]]))).toEqual({
      inHalf: false,
      inTight: false,
    });

    // SIZ 70 & 80 在人数 <= 3 时触发狭窄受限
    expect(evaluateSqueezeForUnit(hit, 70, new Map([['z_2f', 3]]))).toEqual({
      inHalf: true,
      inTight: false,
    });
    expect(evaluateSqueezeForUnit(hit, 80, new Map([['z_2f', 3]]))).toEqual({
      inHalf: true,
      inTight: false,
    });

    // 同屋 SIZ>=70 大人超过 3 人（4 人）时：SIZ 80 自动升级极度拥挤且互斥清除狭窄受限，SIZ 70 保持狭窄受限
    expect(evaluateSqueezeForUnit(hit, 80, new Map([['z_2f', 4]]))).toEqual({
      inHalf: false,
      inTight: true,
    });
    expect(evaluateSqueezeForUnit(hit, 70, new Map([['z_2f', 4]]))).toEqual({
      inHalf: true,
      inTight: false,
    });

    // 未配置 squeezeMinSiz 时保持向下兼容，所有体型均触发
    const legacyZone: EnvTagMetadata = { terrainKind: 'squeeze_half' };
    expect(evaluateSqueezeForUnit([{ id: 'z_legacy', tag: legacyZone }], 30)).toEqual({
      inHalf: true,
      inTight: false,
    });
  });

  it('推撞 2 格经过 1 格宽坠落边缘区时能精确在首步截停命中，绝不跨过漏判', () => {
    const narrowFallEdge = {
      id: 'fz_bridge',
      type: 'SHAPE',
      shapeType: 'RECTANGLE',
      position: { x: 100, y: 0 },
      width: 100,
      height: 200,
      scale: { x: 1, y: 1 },
      rotation: 0,
    } as unknown as Item;
    const fallZones = [
      {
        item: narrowFallEdge,
        tag: {
          terrainKind: 'fall_zone' as const,
          fallZone: { heightFeet: 10, landingLabel: '后院蹦床', cushionedLanding: true },
        },
      },
    ];
    // 起点 (50, 100) 推 2 格：第 1 步 (150, 100) 落入坠落缘，第 2 步 (250, 100) 已飞过坠落缘
    const hit = findFirstFallZoneOnStepPath(
      { x: 50, y: 100 },
      [
        { x: 150, y: 100 },
        { x: 250, y: 100 },
      ],
      fallZones,
      100
    );
    expect(hit).not.toBeNull();
    expect(hit?.stepIndex).toBe(0);
    expect(hit?.pos).toEqual({ x: 150, y: 100 });
    expect(hit?.tag.fallZone?.cushionedLanding).toBe(true);
  });
});
