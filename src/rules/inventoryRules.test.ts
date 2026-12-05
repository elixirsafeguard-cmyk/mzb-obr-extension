import { describe, expect, it } from 'vitest';
import type { WeaponProfile } from '../types/metadata';
import {
  computeReloadWithReserve,
  dedupeInventoryAgainstWeapons,
  inferInventoryCategoryAndLight,
  parseBatchInventoryText,
  parseItemNameAndQty,
  consumeReserveAmmoForReload,
} from './inventoryRules';

describe('inventoryRules', () => {
  it('parses Chinese/Arabic quantities and preserves model numbers', () => {
    expect(parseItemNameAndQty('三幅手铐')).toEqual({ name: '手铐', qty: 3 });
    expect(parseItemNameAndQty('七盒牛肉罐头')).toEqual({ name: '牛肉罐头', qty: 7 });
    expect(parseItemNameAndQty('20个证物袋')).toEqual({ name: '证物袋', qty: 20 });
    expect(parseItemNameAndQty('弹力发绳（两根）')).toEqual({ name: '弹力发绳', qty: 2 });
    expect(parseItemNameAndQty('照明弹×2')).toEqual({ name: '照明弹', qty: 2 });
    expect(parseItemNameAndQty('9mm 格洛克 17')).toEqual({ name: '9mm 格洛克 17', qty: 1 });
  });

  it('infers light specs aligned with Rulebook Ch.3 and categorizes tactical gear', () => {
    const flash = inferInventoryCategoryAndLight('手电筒');
    expect(flash.category).toBe('light');
    expect(flash.lightSpec?.brightRadiusGrids).toBe(6);
    expect(flash.lightSpec?.isCone).toBe(true);

    const strong = inferInventoryCategoryAndLight('强光战术手电');
    expect(strong.lightSpec?.isStrongLight).toBe(true);
    expect(strong.lightSpec?.brightRadiusGrids).toBe(12);

    const med = inferInventoryCategoryAndLight('医疗包');
    expect(med.category).toBe('tactical');
    expect(med.quickCombat).toBe(true);
  });

  it('deduplicates items already listed in weapons table and parses Excel TSV paste', () => {
    const pasted = parseBatchInventoryText(
      '隐藏\t胯\t9mm 格洛克 17（警局配枪）\n显露\t胸前\t对讲机\n手电筒、三幅手铐'
    );
    expect(pasted).toHaveLength(4);
    expect(pasted[1].concealed).toBe(false);
    expect(pasted[1].bodySlot).toBe('胸前');

    const weapons = [
      { id: 'w1', name: '9mm 格洛克 17', category: 'handgun' },
    ] as unknown as WeaponProfile[];
    const { filtered, matchedWeaponNames } = dedupeInventoryAgainstWeapons(pasted, weapons);
    expect(matchedWeaponNames).toEqual(['9mm 格洛克 17（警局配枪）']);
    expect(filtered).toHaveLength(3);
  });

  it('computes reload with optional reserve ammo deduction', () => {
    // 无备弹追踪：直接补满
    expect(computeReloadWithReserve(3, 15, undefined)).toEqual({
      nextAmmo: 15,
      nextReserve: undefined,
      loadedRounds: 12,
      noReserveLeft: false,
    });
    // 备弹充足：按缺口扣减
    expect(computeReloadWithReserve(10, 15, 20)).toEqual({
      nextAmmo: 15,
      nextReserve: 15,
      loadedRounds: 5,
      noReserveLeft: false,
    });
    // 备弹不足：装入剩余全部
    expect(computeReloadWithReserve(2, 15, 4)).toEqual({
      nextAmmo: 6,
      nextReserve: 0,
      loadedRounds: 4,
      noReserveLeft: false,
    });
    // 备弹耗尽
    expect(computeReloadWithReserve(0, 15, 0).noReserveLeft).toBe(true);
  });
});


describe('consumeReserveAmmoForReload', () => {
  it('deducts matching reserve ammo first and cleans up depleted stacks', () => {
    const inv = [
      { id: 'a1', name: '9mm手枪弹', qty: 4, category: 'tactical' as const, location: 'carried' as const, quickCombat: true },
      { id: 'a2', name: '12G霰弹', qty: 6, category: 'tactical' as const, location: 'backpack' as const, quickCombat: true },
    ];
    const pistol = {
      id: 'w1',
      name: '9mm自动手枪',
      category: 'handgun' as const,
      skill: 'firearms_handgun' as const,
      impale: true,
      damage: '1d10',
      baseRangeGrids: 10,
      maxAmmo: 8,
    };

    const res = consumeReserveAmmoForReload(inv, pistol, 6);
    expect(res.hadReservePool).toBe(true);
    expect(res.loaded).toBe(4);
    expect(res.remainingPool).toBe(6);
    expect(res.nextInventory.some((it) => it.id === 'a1')).toBe(false);
    expect(res.nextInventory.find((it) => it.id === 'a2')?.qty).toBe(6);
  });

  it('falls back to full reload when no reserve ammo is registered in inventory', () => {
    const pistol = {
      id: 'w1',
      name: '左轮手枪',
      category: 'handgun' as const,
      skill: 'firearms_handgun' as const,
      impale: true,
      damage: '1d10',
      baseRangeGrids: 10,
      maxAmmo: 6,
    };
    const res = consumeReserveAmmoForReload([], pistol, 6);
    expect(res.hadReservePool).toBe(false);
    expect(res.loaded).toBe(6);
  });
});
