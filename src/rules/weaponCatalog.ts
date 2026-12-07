import type { WeaponProfile } from '../types/metadata';
import type { SkillKey, WeaponCategory } from '../types/rules';

export type WeaponCatalogGroupId =
  | 'handgun'
  | 'rifle'
  | 'shotgun'
  | 'smg'
  | 'mg'
  | 'melee_throw_heavy';

export interface WeaponPresetEntry {
  key: string;
  group: WeaponCatalogGroupId;
  name: string;
  category: WeaponCategory;
  skill: SkillKey;
  damage: string;
  baseRangeGrids: number;
  maxRangeGrids?: number;
  shotgunMidDamage?: string;
  shotgunFarDamage?: string;
  maxAmmo?: number;
  impale: boolean;
  malfunction?: number;
  isBraceWeapon?: boolean;
  notes?: string;
}

export const WEAPON_GROUP_LABELS: Record<WeaponCatalogGroupId, string> = {
  handgun: '手枪 (17)',
  rifle: '步枪与突击步枪 (21)',
  shotgun: '霰弹枪 (9)',
  smg: '冲锋枪 (6)',
  mg: '机枪 (8)',
  melee_throw_heavy: '近战 / 投掷 / 重武器 (5)',
};

const yd = (yards: number) => Math.max(1, Math.round((yards * 3) / 5));

export const WEAPON_CATALOG: WeaponPresetEntry[] = [
  // === 手枪 (17) ===
  { key: 'taser_ranged', group: 'handgun', name: '电击枪(远程)', category: 'handgun', skill: 'firearms_handgun', damage: '1d3', baseRangeGrids: 3, maxAmmo: 3, impale: false, malfunction: 95, notes: '命中附带眩晕(15英尺)' },
  { key: 'flintlock', group: 'handgun', name: '遂发枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d6+1', baseRangeGrids: yd(10), maxAmmo: 1, impale: true, malfunction: 95, notes: '射速 1/4' },
  { key: 'pistol_22', group: 'handgun', name: '.22(5.6mm)小型自动手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d6', baseRangeGrids: yd(10), maxAmmo: 6, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'derringer_25', group: 'handgun', name: '.25(6.35mm)短口手枪(单管)', category: 'handgun', skill: 'firearms_handgun', damage: '1d6', baseRangeGrids: yd(3), maxAmmo: 1, impale: true, malfunction: 100 },
  { key: 'rev_32', group: 'handgun', name: '.32(7.65mm)左轮手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d8', baseRangeGrids: yd(15), maxAmmo: 6, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'auto_32', group: 'handgun', name: '.32(7.65mm)自动手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d8', baseRangeGrids: yd(15), maxAmmo: 8, impale: true, malfunction: 99, notes: '射速 1(3)' },
  { key: 'mag_357', group: 'handgun', name: '.357马格南左轮', category: 'handgun', skill: 'firearms_handgun', damage: '1d8+1d4', baseRangeGrids: yd(15), maxAmmo: 6, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'rev_38', group: 'handgun', name: '.38(9mm)左轮手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 6, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'auto_38', group: 'handgun', name: '.38(9mm)自动手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 8, impale: true, malfunction: 99, notes: '射速 1(3)' },
  { key: 'beretta_m9', group: 'handgun', name: '贝瑞塔 M9', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 15, impale: true, malfunction: 98, notes: '射速 1(3)' },
  { key: 'glock_17', group: 'handgun', name: '9mm 格洛克 17', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 17, impale: true, malfunction: 98, notes: '射速 1(3)' },
  { key: 'luger_p08', group: 'handgun', name: '9mm 鲁格 P08', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 8, impale: true, malfunction: 99, notes: '射速 1(3)' },
  { key: 'rev_41', group: 'handgun', name: '.41(10.4mm)左轮手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 8, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'mag_44', group: 'handgun', name: '.44(11.2mm)马格南左轮手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d10+1d4+2', baseRangeGrids: yd(15), maxAmmo: 6, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'rev_45', group: 'handgun', name: '.45(11.43mm)左轮手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d10+2', baseRangeGrids: yd(15), maxAmmo: 6, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'auto_45', group: 'handgun', name: '.45(11.43mm)自动手枪', category: 'handgun', skill: 'firearms_handgun', damage: '1d10+2', baseRangeGrids: yd(15), maxAmmo: 7, impale: true, malfunction: 100, notes: '射速 1(3)' },
  { key: 'desert_eagle', group: 'handgun', name: 'IMI 沙漠之鹰', category: 'handgun', skill: 'firearms_handgun', damage: '1d10+1d6+3', baseRangeGrids: yd(15), maxAmmo: 7, impale: true, malfunction: 94, notes: '射速 1(3)' },
  { key: 'flare_gun', group: 'handgun', name: '信号枪(信号弹枪)', category: 'handgun', skill: 'firearms_handgun', damage: '1d10+1d3', baseRangeGrids: yd(10), maxAmmo: 1, impale: true, malfunction: 100, notes: '命中附带燃烧，射速 1/2' },

  // === 步枪与突击步枪 (21) ===
  { key: 'springfield_1855', group: 'rifle', name: '.58(14.7mm)1855年式春田步枪', category: 'rifle', skill: 'firearms_rifle', damage: '1d10+4', baseRangeGrids: yd(60), maxAmmo: 1, impale: true, malfunction: 95, notes: '射速 1/4' },
  { key: 'rifle_22_bolt', group: 'rifle', name: '.22(5.6mm)栓式枪机步枪', category: 'rifle', skill: 'firearms_rifle', damage: '1d6+1', baseRangeGrids: yd(30), maxAmmo: 6, impale: true, malfunction: 99 },
  { key: 'rifle_30_lever', group: 'rifle', name: '.30(7.62mm)杠杆式枪机步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(50), maxAmmo: 6, impale: true, malfunction: 98 },
  { key: 'martini_henry', group: 'rifle', name: '.45 马提尼·亨利步枪', category: 'rifle', skill: 'firearms_rifle', damage: '1d8+1d6+3', baseRangeGrids: yd(80), maxAmmo: 1, impale: true, malfunction: 100, notes: '射速 1/3' },
  { key: 'moran_air', group: 'rifle', name: '莫兰上校的气动步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+1', baseRangeGrids: yd(20), maxAmmo: 1, impale: true, malfunction: 88, notes: '射速 1/3' },
  { key: 'garand_m1', group: 'rifle', name: '加兰德M1、M2步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 8, impale: true, malfunction: 100 },
  { key: 'sks_56', group: 'rifle', name: 'SKS 半自动步枪(56半)', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+1', baseRangeGrids: yd(90), maxAmmo: 10, impale: true, malfunction: 97, notes: '射速 1(2)' },
  { key: 'lee_enfield', group: 'rifle', name: '.303(7.7mm)李·恩菲尔德', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 5, impale: true, malfunction: 100 },
  { key: 'rifle_3006_bolt', group: 'rifle', name: '.30-06(7.62mm)栓式枪机步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 5, impale: true, malfunction: 100 },
  { key: 'rifle_3006_semi', group: 'rifle', name: '.30-06(7.62mm)半自动步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 5, impale: true, malfunction: 100 },
  { key: 'marlin_444', group: 'rifle', name: '.444(11.28mm)马林步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d8+4', baseRangeGrids: yd(110), maxAmmo: 5, impale: true, malfunction: 98 },
  { key: 'elephant_gun', group: 'rifle', name: '猎象枪(双管)', category: 'rifle', skill: 'firearms_rifle', damage: '3d6+4', baseRangeGrids: yd(100), maxAmmo: 2, impale: true, malfunction: 100, notes: '射速 1 or 2' },
  { key: 'ak47', group: 'rifle', name: 'AK-47 或 AKM', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+1', baseRangeGrids: yd(100), maxAmmo: 30, impale: true, malfunction: 100, notes: '1(2) or 全自动' },
  { key: 'ak74', group: 'rifle', name: 'AK-74', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+1', baseRangeGrids: yd(110), maxAmmo: 30, impale: true, malfunction: 97, notes: '1(2) or 全自动' },
  { key: 'barrett_m82', group: 'rifle', name: '巴雷特M82', category: 'rifle', skill: 'firearms_rifle', damage: '2d10+1d8+6', baseRangeGrids: yd(250), maxAmmo: 11, impale: true, malfunction: 96 },
  { key: 'fn_fal', group: 'rifle', name: 'FN FAL', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 20, impale: true, malfunction: 97, notes: '1(2) or 3连射' },
  { key: 'galil', group: 'rifle', name: '加利尔突击步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(110), maxAmmo: 20, impale: true, malfunction: 98, notes: '1(2) or 连射' },
  { key: 'm16a2', group: 'rifle', name: 'M16A2', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(110), maxAmmo: 30, impale: true, malfunction: 97, notes: '1(2) or 3连射' },
  { key: 'm4', group: 'rifle', name: 'M4', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(90), maxAmmo: 30, impale: true, malfunction: 97, notes: '1 or 3连射' },
  { key: 'steyr_aug', group: 'rifle', name: '斯泰尔 AUG', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(110), maxAmmo: 30, impale: true, malfunction: 99, notes: '1(2) or 全自动' },
  { key: 'beretta_m70', group: 'rifle', name: '贝雷塔 M70/90', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(110), maxAmmo: 30, impale: true, malfunction: 99, notes: '1 or 全自动' },

  // === 霰弹枪 (9) — 3格全伤 / 4-6格半伤 / 7-15格1/4伤 ===
  { key: 'sg_20_db', group: 'shotgun', name: '20号霰弹枪(双管)', category: 'shotgun', skill: 'firearms_shotgun', damage: '2d6', shotgunMidDamage: '1d6', shotgunFarDamage: '1d3', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 2, impale: false, malfunction: 100, isBraceWeapon: true, notes: '1 or 2' },
  { key: 'sg_16_db', group: 'shotgun', name: '16号霰弹枪(双管)', category: 'shotgun', skill: 'firearms_shotgun', damage: '2d6+2', shotgunMidDamage: '1d6+1', shotgunFarDamage: '1d4', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 2, impale: false, malfunction: 100, isBraceWeapon: true, notes: '1 or 2' },
  { key: 'sg_12_db', group: 'shotgun', name: '12号霰弹枪(双管)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6', shotgunMidDamage: '2d6', shotgunFarDamage: '1d6', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 2, impale: false, malfunction: 100, isBraceWeapon: true, notes: '1 or 2' },
  { key: 'sg_12_pump', group: 'shotgun', name: '12号霰弹枪(泵动)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6', shotgunMidDamage: '2d6', shotgunFarDamage: '1d6', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 5, impale: false, malfunction: 100, isBraceWeapon: true },
  { key: 'sg_12_semi', group: 'shotgun', name: '12号霰弹枪(半自动)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6', shotgunMidDamage: '2d6', shotgunFarDamage: '1d6', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 5, impale: false, malfunction: 100, isBraceWeapon: true, notes: '1(2)' },
  { key: 'sg_12_sawed', group: 'shotgun', name: '12号霰弹枪(双管,锯短)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6', shotgunMidDamage: '1d6', baseRangeGrids: 3, maxRangeGrids: 6, maxAmmo: 2, impale: false, malfunction: 100, notes: '锯短上限6格，1 or 2' },
  { key: 'sg_10_db', group: 'shotgun', name: '10号霰弹枪(双管)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6+2', shotgunMidDamage: '2d6+1', shotgunFarDamage: '1d4', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 2, impale: false, malfunction: 100, isBraceWeapon: true, notes: '1 or 2' },
  { key: 'sg_benelli_m3', group: 'shotgun', name: '12号贝里尼 M3(折叠式枪托)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6', shotgunMidDamage: '2d6', shotgunFarDamage: '1d6', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 7, impale: false, malfunction: 100, isBraceWeapon: true, notes: '1(2)' },
  { key: 'sg_spas12', group: 'shotgun', name: '12号 SPAS(折叠式枪托)', category: 'shotgun', skill: 'firearms_shotgun', damage: '4d6', shotgunMidDamage: '2d6', shotgunFarDamage: '1d6', baseRangeGrids: 3, maxRangeGrids: 15, maxAmmo: 8, impale: false, malfunction: 98, isBraceWeapon: true },

  // === 冲锋枪 (6) ===
  { key: 'mp18_28', group: 'smg', name: 'MP18I/MP28II', category: 'rifle', skill: 'firearms_rifle', damage: '1d10', baseRangeGrids: yd(20), maxAmmo: 32, impale: true, malfunction: 96, notes: '1(2) or 全自动，弹匣20/30/32' },
  { key: 'mp5', group: 'smg', name: 'MP5', category: 'rifle', skill: 'firearms_rifle', damage: '1d10', baseRangeGrids: yd(20), maxAmmo: 30, impale: true, malfunction: 97, notes: '1(2) or 全自动，弹匣15/30' },
  { key: 'mac11', group: 'smg', name: 'MAC-11', category: 'rifle', skill: 'firearms_rifle', damage: '1d10', baseRangeGrids: yd(15), maxAmmo: 32, impale: true, malfunction: 96, notes: '1(3) or 全自动' },
  { key: 'skorpion', group: 'smg', name: '蝎式冲锋枪', category: 'rifle', skill: 'firearms_rifle', damage: '1d8', baseRangeGrids: yd(15), maxAmmo: 20, impale: true, malfunction: 96, notes: '1(3) or 全自动' },
  { key: 'thompson', group: 'smg', name: '汤普森冲锋枪', category: 'rifle', skill: 'firearms_rifle', damage: '1d10+2', baseRangeGrids: yd(20), maxAmmo: 30, impale: true, malfunction: 96, notes: '1 or 全自动，弹匣20/30/50' },
  { key: 'uzi', group: 'smg', name: '乌兹微型冲锋枪', category: 'rifle', skill: 'firearms_rifle', damage: '1d10', baseRangeGrids: yd(20), maxAmmo: 32, impale: true, malfunction: 98, notes: '1(2) or 全自动' },

  // === 机枪 (8) ===
  { key: 'gatling_1882', group: 'mg', name: '1882年式加特林', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(100), maxAmmo: 200, impale: true, malfunction: 96, notes: '全自动' },
  { key: 'bar_m1918', group: 'mg', name: 'M1918式勃朗宁自动步枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(90), maxAmmo: 20, impale: true, malfunction: 100, notes: '1(2) or 全自动' },
  { key: 'browning_m1917', group: 'mg', name: '勃朗宁 M1917A1(7.62mm)', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(150), maxAmmo: 250, impale: true, malfunction: 96, notes: '全自动' },
  { key: 'bren_lmg', group: 'mg', name: '布伦轻机枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 30, impale: true, malfunction: 96, notes: '1 or 全自动，弹匣30/100' },
  { key: 'lewis_mg', group: 'mg', name: '路易斯 I型机枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 97, impale: true, malfunction: 96, notes: '全自动，弹盘27/97' },
  { key: 'ge_m134', group: 'mg', name: 'GE M134式7.62mm速射机枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(200), maxAmmo: 4000, impale: true, malfunction: 98, notes: '全自动' },
  { key: 'fn_minimi', group: 'mg', name: 'FN 米尼米(5.56mm)', category: 'rifle', skill: 'firearms_rifle', damage: '2d6', baseRangeGrids: yd(110), maxAmmo: 200, impale: true, malfunction: 99, notes: '全自动，弹匣30/200' },
  { key: 'vickers_303', group: 'mg', name: '维克斯.303机枪', category: 'rifle', skill: 'firearms_rifle', damage: '2d6+4', baseRangeGrids: yd(110), maxAmmo: 250, impale: true, malfunction: 99, notes: '全自动' },

  // === 近战 / 投掷 / 重武器 (4，与电击枪/信号枪合计 66 款) ===
  { key: 'boomerang', group: 'melee_throw_heavy', name: '战斗回力镖', category: 'thrown_fragile', skill: 'throw', damage: '1d8', baseRangeGrids: yd(20), impale: false, notes: '投掷，另加半DB' },
  { key: 'wood_axe', group: 'melee_throw_heavy', name: '伐木斧', category: 'melee_blade', skill: 'fighting_brawl', damage: '1d8+2+db', baseRangeGrids: 1, impale: true, notes: '接触近战/劈门克制工具' },
  { key: 'molotov', group: 'melee_throw_heavy', name: '莫洛托夫燃烧瓶', category: 'thrown_fragile', skill: 'throw', damage: '2d6', baseRangeGrids: 6, maxAmmo: 1, impale: true, malfunction: 95, notes: '投掷 STR/5码，命中附带燃烧，一次性' },
  { key: 'm79_gl', group: 'melee_throw_heavy', name: 'M79 40mm榴弹发射器', category: 'rifle', skill: 'firearms_rifle', damage: '3d10', baseRangeGrids: yd(20), maxAmmo: 1, impale: true, malfunction: 99, notes: '2码范围爆炸，射速 1/3' },
];

export function instantiateWeaponPreset(entry: WeaponPresetEntry): WeaponProfile {
  return {
    id: `w_${entry.key}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: entry.name,
    category: entry.category,
    skill: entry.skill,
    damage: entry.damage,
    baseRangeGrids: entry.baseRangeGrids,
    maxRangeGrids: entry.maxRangeGrids,
    shotgunMidDamage: entry.shotgunMidDamage,
    shotgunFarDamage: entry.shotgunFarDamage,
    maxAmmo: entry.maxAmmo,
    impale: entry.impale,
    malfunction: entry.malfunction,
    isBraceWeapon: entry.isBraceWeapon,
    notes: entry.notes,
  };
}

function scaleDiceFallback(expr: string, factor: 0.5 | 0.25): string {
  const clean = expr.replace(/\s+/g, '').toLowerCase();
  const m = clean.match(/^(\d+)d(\d+)([+-]\d+)?$/);
  if (!m) return expr;
  const cnt = parseInt(m[1], 10);
  const sides = parseInt(m[2], 10);
  const flat = m[3] ? parseInt(m[3], 10) : 0;
  const scaledCnt = Math.max(1, Math.floor(cnt * factor));
  const scaledSides = cnt * factor < 1 ? Math.max(2, Math.floor(sides * (cnt * factor))) : sides;
  const scaledFlat = Math.trunc(flat * factor);
  return `${scaledCnt}d${scaledSides}${scaledFlat > 0 ? `+${scaledFlat}` : scaledFlat < 0 ? `${scaledFlat}` : ''}`;
}

export interface WeaponRangeEval {
  inRange: boolean;
  isLongRange: boolean;
  rangePenaltyDice: number;
  baseRangeGrids: number;
  maxRangeGrids: number;
  effectiveDamageExpr: string;
  rangeLabel: string;
}

/** 投掷专家（grenadier）落点偏移减半计算 */
export function computeThrowDeviationGrids(
  rawDeviationGrids: number,
  hasGrenadier = false
): number {
  const safe = Math.max(0, Math.floor(rawDeviationGrids));
  if (!hasGrenadier) return safe;
  return Math.floor(safe / 2);
}

/**
 * 方案 A 射程判定：
 * - 常规枪械：≤基础射程全伤，(基础, 2x基础] 远距 +1 惩骰，>2x基础 超程禁用
 * - 霰弹枪：≤3格全伤，4-6格半伤，7-15格1/4伤，>15格超程禁用（锯短上限6格）
 * - 投掷物：按武器射程或 STR 换算，1x~2x 为远距 +1 惩骰，>2x 超程禁用
 */
export function evaluateWeaponRange(
  weapon: WeaponProfile | null,
  distanceGrids: number | null,
  options: { attackerStr?: number; isThrow?: boolean; isPointBlank?: boolean; hasGrenadier?: boolean } = {}
): WeaponRangeEval {
  const defaultDmg = weapon?.damage || (options.isThrow ? '1d6' : '1d10');

  if (weapon?.category === 'shotgun') {
    const isSawedOff = weapon.maxRangeGrids === 6 || /锯短/.test(weapon.name);
    const maxG = weapon.maxRangeGrids ?? (isSawedOff ? 6 : 15);
    if (distanceGrids === null) {
      return {
        inRange: true,
        isLongRange: false,
        rangePenaltyDice: 0,
        baseRangeGrids: 3,
        maxRangeGrids: maxG,
        effectiveDamageExpr: weapon.damage,
        rangeLabel: `≤3全/4-6半${isSawedOff ? '' : '/7-15(1/4)'}`,
      };
    }
    if (distanceGrids <= 3) {
      return {
        inRange: true,
        isLongRange: false,
        rangePenaltyDice: 0,
        baseRangeGrids: 3,
        maxRangeGrids: maxG,
        effectiveDamageExpr: weapon.damage,
        rangeLabel: `全伤(${weapon.damage})`,
      };
    }
    if (distanceGrids <= 6) {
      const mid = weapon.shotgunMidDamage || scaleDiceFallback(weapon.damage, 0.5);
      return {
        inRange: true,
        isLongRange: false,
        rangePenaltyDice: 0,
        baseRangeGrids: 3,
        maxRangeGrids: maxG,
        effectiveDamageExpr: mid,
        rangeLabel: `半伤(${mid})`,
      };
    }
    if (!isSawedOff && distanceGrids <= maxG) {
      const far = weapon.shotgunFarDamage || scaleDiceFallback(weapon.damage, 0.25);
      return {
        inRange: true,
        isLongRange: false,
        rangePenaltyDice: 0,
        baseRangeGrids: 3,
        maxRangeGrids: maxG,
        effectiveDamageExpr: far,
        rangeLabel: `1/4伤(${far})`,
      };
    }
    return {
      inRange: false,
      isLongRange: true,
      rangePenaltyDice: 0,
      baseRangeGrids: 3,
      maxRangeGrids: maxG,
      effectiveDamageExpr: weapon.damage,
      rangeLabel: `超程(${distanceGrids}>${maxG}格)`,
    };
  }

  let baseG: number;
  const isThrowEval = Boolean(options.isThrow || weapon?.category === 'thrown_fragile');
  if (isThrowEval) {
    const strGrids = Math.max(2, Math.round(((options.attackerStr ?? 50) / 5) * 0.6));
    const rawBase =
      weapon && weapon.category === 'thrown_fragile' && weapon.baseRangeGrids > 1
        ? weapon.baseRangeGrids
        : strGrids;
    baseG = options.hasGrenadier ? Math.ceil(rawBase * 1.5) : rawBase;
  } else if (weapon) {
    baseG = Math.max(
      1,
      weapon.baseRangeGrids ||
        (weapon.category === 'handgun'
          ? 9
          : weapon.category === 'shotgun_slug'
          ? 10
          : 30)
    );
  } else {
    baseG = 9;
  }

  const rawMax = weapon?.maxRangeGrids ?? baseG * 2;
  const maxG =
    isThrowEval && options.hasGrenadier
      ? Math.max(baseG * 2, Math.ceil(rawMax * 1.5))
      : rawMax;
  const grenadierSuffix = isThrowEval && options.hasGrenadier ? '·投掷专家×1.5' : '';
  if (distanceGrids === null) {
    return {
      inRange: true,
      isLongRange: false,
      rangePenaltyDice: 0,
      baseRangeGrids: baseG,
      maxRangeGrids: maxG,
      effectiveDamageExpr: defaultDmg,
      rangeLabel: `射程${baseG}/${maxG}格${grenadierSuffix}`,
    };
  }

  if (options.isPointBlank && distanceGrids > 1) {
    return {
      inRange: false,
      isLongRange: true,
      rangePenaltyDice: 0,
      baseRangeGrids: 1,
      maxRangeGrids: 1,
      effectiveDamageExpr: defaultDmg,
      rangeLabel: `非抵近(${distanceGrids}>1格)`,
    };
  }

  if (distanceGrids <= baseG) {
    return {
      inRange: true,
      isLongRange: false,
      rangePenaltyDice: 0,
      baseRangeGrids: baseG,
      maxRangeGrids: maxG,
      effectiveDamageExpr: defaultDmg,
      rangeLabel: `基础射程(${distanceGrids}/${baseG}格${grenadierSuffix})`,
    };
  }
  if (distanceGrids <= maxG) {
    return {
      inRange: true,
      isLongRange: true,
      rangePenaltyDice: 1,
      baseRangeGrids: baseG,
      maxRangeGrids: maxG,
      effectiveDamageExpr: defaultDmg,
      rangeLabel: `远距+1惩(${distanceGrids}/${maxG}格${grenadierSuffix})`,
    };
  }
  return {
    inRange: false,
    isLongRange: true,
    rangePenaltyDice: 1,
    baseRangeGrids: baseG,
    maxRangeGrids: maxG,
    effectiveDamageExpr: defaultDmg,
    rangeLabel: `超程(${distanceGrids}>${maxG}格${grenadierSuffix})`,
  };
}
