import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: {},
  buildImage: vi.fn(),
}));

import {
  ALL_DROP_ICON_KINDS,
  getDropGridScale,
  resolveDropIconKind,
} from '../src/obr/droppedWeapons';

describe('droppedWeapons icons & grid scale', () => {
  it('ships a 128x128 PNG asset on disk for every DropIconKind', () => {
    const dir = resolve(process.cwd(), 'public', 'drop-icons');
    for (const kind of ALL_DROP_ICON_KINDS) {
      const file = resolve(dir, `${kind}.png`);
      expect(existsSync(file), `missing public/drop-icons/${kind}.png`).toBe(true);
      const buf = readFileSync(file);
      // PNG IHDR width/height bytes 16..24
      expect(buf.readUInt32BE(16)).toBe(128);
      expect(buf.readUInt32BE(20)).toBe(128);
    }
  });

  it('keeps drop grid scales compact (strictly smaller than 1 grid cell)', () => {
    for (const kind of ALL_DROP_ICON_KINDS) {
      const s = getDropGridScale(kind);
      expect(s).toBeGreaterThanOrEqual(0.32);
      expect(s).toBeLessThanOrEqual(0.6);
    }
    expect(getDropGridScale('flashlight_lit')).toBeLessThan(0.45);
  });

  it('maps inventory items (lit/unlit flashlight, NVG, extinguisher, medkit, etc.) to dedicated icons', () => {
    expect(
      resolveDropIconKind(undefined, undefined, {
        id: 'inv_1',
        name: '普通手电筒',
        qty: 1,
        category: 'light',
        location: 'carried',
        lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, isCone: true, lit: true },
      })
    ).toBe('flashlight_lit');

    expect(
      resolveDropIconKind(undefined, undefined, {
        id: 'inv_2',
        name: '强光战术手电',
        qty: 1,
        category: 'light',
        location: 'carried',
        lightSpec: { brightRadiusGrids: 12, dimRadiusGrids: 24, isCone: true, lit: false },
      })
    ).toBe('flashlight');

    expect(
      resolveDropIconKind(undefined, undefined, {
        id: 'inv_3',
        name: '干粉灭火器',
        qty: 1,
        category: 'tactical',
        location: 'carried',
      })
    ).toBe('extinguisher');

    expect(
      resolveDropIconKind(undefined, undefined, {
        id: 'inv_4',
        name: '夜视仪(NVG)',
        qty: 1,
        category: 'tactical',
        location: 'carried',
        nvgSpec: { visionRangeGrids: 12, active: false },
      })
    ).toBe('nvg');

    expect(
      resolveDropIconKind(undefined, undefined, {
        id: 'inv_5',
        name: '医疗包',
        qty: 1,
        category: 'tactical',
        location: 'backpack',
      })
    ).toBe('medkit');

    expect(
      resolveDropIconKind(undefined, undefined, {
        id: 'inv_6',
        name: '手铐',
        qty: 1,
        category: 'tactical',
        location: 'carried',
      })
    ).toBe('handcuffs');
  });

  it('maps all 13 investigator weapons (hatchet, revolvers, pistols, rifles, knives, batons) to dedicated sprites', () => {
    const mkW = (name: string, category: import('../src/types/rules').WeaponCategory): import('../src/types/metadata').WeaponProfile => ({
      id: `w_${name}`,
      name,
      category,
      skill: 'fighting_brawl',
      damage: '1d6',
      baseRangeGrids: 1,
      impale: false,
    });
    expect(resolveDropIconKind(mkW('手斧 (斧60%)', 'melee_blunt'))).toBe('hatchet');
    expect(resolveDropIconKind(mkW('.38左轮手枪', 'handgun'))).toBe('revolver_38');
    expect(resolveDropIconKind(mkW('.357马格南左轮', 'handgun'))).toBe('revolver_357');
    expect(resolveDropIconKind(mkW('格洛克17', 'handgun'))).toBe('glock_17');
    expect(resolveDropIconKind(mkW('贝瑞塔M9', 'handgun'))).toBe('beretta_m9');
    expect(resolveDropIconKind(mkW('12号半自动霰弹枪', 'shotgun'))).toBe('shotgun_12g');
    expect(resolveDropIconKind(mkW('SKS半自动步枪', 'rifle'))).toBe('sks_rifle');
    expect(resolveDropIconKind(mkW('鲁格Mini-14步枪', 'rifle'))).toBe('mini14_rifle');
    expect(resolveDropIconKind(mkW('丛林砍刀', 'melee_blade'))).toBe('machete');
    expect(resolveDropIconKind(mkW('中型刀具', 'melee_blade'))).toBe('medium_knife');
    expect(resolveDropIconKind(mkW('小刀', 'melee_blade'))).toBe('pocket_knife');
    expect(resolveDropIconKind(mkW('伸缩警棍', 'melee_blunt'))).toBe('expandable_baton');
    expect(resolveDropIconKind(mkW('警棍', 'melee_blunt'))).toBe('tonfa_baton');
  });
});
