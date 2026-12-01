import type { TempWeaponCategory, TempWeaponInstance } from '../types/metadata';

export interface TempWeaponCategoryMeta {
  id: TempWeaponCategory;
  label: string;
  defaultDurability: number;
  defaultDamage: string;
  placeholder: string;
  brokenNote: string;
  shatterNote: string;
  isMeleeHalfOnBroken: boolean;
}

export const TEMP_WEAPON_CATEGORIES: Record<TempWeaponCategory, TempWeaponCategoryMeta> = {
  heavy_blunt: {
    id: 'heavy_blunt',
    label: '重型钝器',
    defaultDurability: 2,
    defaultDamage: '1d8+db',
    placeholder: '如 铁管 / 灭火器 / 撬棍',
    brokenNote: '已破损：挥击承受 +1 惩罚骰且伤害减半',
    shatterNote: '碎裂投掷 (+1奖励骰)：命中击退 1 格并可打断蓄力',
    isMeleeHalfOnBroken: true,
  },
  light_blade: {
    id: 'light_blade',
    label: '轻型利器',
    defaultDurability: 2,
    defaultDamage: '1d4+db',
    placeholder: '如 碎玻璃 / 剪刀 / 餐刀',
    brokenNote: '已破损：挥击承受 +1 惩罚骰且伤害减半',
    shatterNote: '碎裂投掷 (+1奖励骰)：命中击退 1 格并可打断蓄力',
    isMeleeHalfOnBroken: true,
  },
  long_reach: {
    id: 'long_reach',
    label: '长柄阻隔物',
    defaultDurability: 2,
    defaultDamage: '1d6+db',
    placeholder: '如 拖把杆 / 铁锹 / 晾衣杆',
    brokenNote: '已破损：挥击承受 +1 惩罚骰且伤害减半',
    shatterNote: '碎裂投掷 (+1奖励骰)：命中击退 1 格并阻隔推进',
    isMeleeHalfOnBroken: true,
  },
  spray: {
    id: 'spray',
    label: '喷射器材',
    defaultDurability: 2,
    defaultDamage: '1d4',
    placeholder: '如 灭火器 / 杀虫剂 / 防狼喷雾',
    brokenNote: '已破损：每次使用消耗双倍余量/弹药',
    shatterNote: '碎裂投掷 (+1奖励骰)：罐体爆裂制造控制/视线遮蔽',
    isMeleeHalfOnBroken: false,
  },
  binding: {
    id: 'binding',
    label: '束缚杂物',
    defaultDurability: 2,
    defaultDamage: '0',
    placeholder: '如 绳索 / 渔网 / 窗帘布',
    brokenNote: '已破损：束缚战技承受 +1 惩罚骰',
    shatterNote: '碎裂投掷 (+1奖励骰)：强行缠绕目标制造【纠缠】或打断蓄力',
    isMeleeHalfOnBroken: false,
  },
  fragile: {
    id: 'fragile',
    label: '易碎投掷物',
    defaultDurability: 1,
    defaultDamage: '1d6',
    placeholder: '如 酒瓶 / 花盆 / 砖块',
    brokenNote: '已破损：随时碎裂',
    shatterNote: '碎裂投掷 (+1奖励骰)：命中击退 1 格并可打断部分蓄力',
    isMeleeHalfOnBroken: true,
  },
};

export const TEMP_WEAPON_CATEGORY_LIST: TempWeaponCategoryMeta[] = Object.values(
  TEMP_WEAPON_CATEGORIES
);

export function createTempWeapon(params: {
  category: TempWeaponCategory;
  name: string;
  damage: string;
  hasImprovisedBrawler: boolean;
}): TempWeaponInstance {
  const meta = TEMP_WEAPON_CATEGORIES[params.category];
  const maxDurability = meta.defaultDurability + (params.hasImprovisedBrawler ? 1 : 0);
  return {
    id: `tw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: params.name.trim() || meta.label,
    category: params.category,
    damage: params.damage.trim() || meta.defaultDamage,
    durability: maxDurability,
    maxDurability,
    broken: false,
  };
}
