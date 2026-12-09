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
});
