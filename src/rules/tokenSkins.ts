import type { TokenCombatMetadata } from '../types/metadata';
import { hasStatus } from './statusRules';

export type TokenSkinVariant =
  | 'normal'
  | 'normal_locked'
  | 'dying'
  | 'madness'
  | 'madness_locked'
  | 'dormant';

export type TokenSkinOverride = 'auto' | TokenSkinVariant;

export interface TokenSkinPack {
  key: string;
  label: string;
  /** 相对于扩展根目录的贴图目录，默认 'tokens/characters/' */
  baseDir?: string;
  /** 贴图实际像素宽（默认 512） */
  imageWidth?: number;
  /** 贴图实际像素高（默认 512） */
  imageHeight?: number;
  /** 自动按名称匹配时的别名关键词 */
  aliases?: string[];
  /** 是否属于场上平时伪装为普通静物的活化道具（绑定棋子、加入先攻及战后默认无五官+藏血条） */
  defaultDormant?: boolean;
  files: Partial<Record<TokenSkinVariant, string>>;
}

export interface ResolvedTokenSkinMeta {
  url: string;
  width: number;
  height: number;
  dpi: number;
  offsetX: number;
  offsetY: number;
}

export const SKIN_VARIANT_LABELS: Record<TokenSkinVariant, string> = {
  normal: '普通',
  normal_locked: '红圈锁定',
  dying: '濒死黑白',
  madness: '疯狂无锁',
  madness_locked: '疯狂锁定',
  dormant: '静物/未活化',
};

export const TOKEN_SKIN_PACKS: Record<string, TokenSkinPack> = {
  '01_比尔': {
    key: '01_比尔',
    label: '比尔',
    files: {
      normal: '01_比尔_01_普通.png',
      normal_locked: '01_比尔_02_普通_锁定.png',
      dying: '01_比尔_03_濒死_黑白.png',
      madness: '01_比尔_04_疯狂_无锁定.png',
      madness_locked: '01_比尔_05_疯狂_锁定.png'
    },
  },
  '02_雷蒙德': {
    key: '02_雷蒙德',
    label: '雷蒙德',
    files: {
      normal: '02_雷蒙德_01_普通.png',
      normal_locked: '02_雷蒙德_02_普通_锁定.png',
      dying: '02_雷蒙德_03_濒死_黑白.png',
      madness: '02_雷蒙德_04_疯狂_无锁定.png',
      madness_locked: '02_雷蒙德_05_疯狂_锁定.png'
    },
  },
  '03_路易莎': {
    key: '03_路易莎',
    label: '路易莎',
    files: {
      normal: '03_路易莎_01_普通.png',
      normal_locked: '03_路易莎_02_普通_锁定.png',
      dying: '03_路易莎_03_濒死_黑白.png',
      madness: '03_路易莎_04_疯狂_无锁定.png',
      madness_locked: '03_路易莎_05_疯狂_锁定.png'
    },
  },
  '04_弗罗斯特': {
    key: '04_弗罗斯特',
    label: '弗罗斯特',
    files: {
      normal: '04_弗罗斯特_01_普通.png',
      normal_locked: '04_弗罗斯特_02_普通_锁定.png',
      dying: '04_弗罗斯特_03_濒死_黑白.png',
      madness: '04_弗罗斯特_04_疯狂_无锁定.png',
      madness_locked: '04_弗罗斯特_05_疯狂_锁定.png'
    },
  },
  '05_卡门': {
    key: '05_卡门',
    label: '卡门',
    files: {
      normal: '05_卡门_01_普通.png',
      normal_locked: '05_卡门_02_普通_锁定.png',
      dying: '05_卡门_03_濒死_黑白.png',
      madness: '05_卡门_04_疯狂_无锁定.png',
      madness_locked: '05_卡门_05_疯狂_锁定.png'
    },
  },
  '06_汤马西': {
    key: '06_汤马西',
    label: '汤马西',
    files: {
      normal: '06_汤马西_01_普通.png',
      normal_locked: '06_汤马西_02_普通_锁定.png',
      dying: '06_汤马西_03_濒死_黑白.png',
      madness: '06_汤马西_04_疯狂_无锁定.png',
      madness_locked: '06_汤马西_05_疯狂_锁定.png'
    },
  },
  '07_克里斯汀': {
    key: '07_克里斯汀',
    label: '克里斯汀',
    files: {
      normal: '07_克里斯汀_01_普通.png',
      normal_locked: '07_克里斯汀_02_普通_锁定.png',
      dying: '07_克里斯汀_03_濒死_黑白.png',
      madness: '07_克里斯汀_04_疯狂_无锁定.png',
      madness_locked: '07_克里斯汀_05_疯狂_锁定.png'
    },
  },
  '08_弗洛伊德': {
    key: '08_弗洛伊德',
    label: '弗洛伊德',
    files: {
      normal: '08_弗洛伊德_01_普通.png',
      normal_locked: '08_弗洛伊德_02_普通_锁定.png',
      dying: '08_弗洛伊德_03_濒死_黑白.png',
      madness: '08_弗洛伊德_04_疯狂_无锁定.png',
      madness_locked: '08_弗洛伊德_05_疯狂_锁定.png'
    },
  },
  '09_锈钟典狱长': {
    key: '09_锈钟典狱长',
    label: '锈钟典狱长',
    files: {
      normal: '09_锈钟典狱长_01_普通.png',
      normal_locked: '09_锈钟典狱长_02_普通_锁定.png',
      dying: '09_锈钟典狱长_03_濒死_黑白.png',
    },
  },
  '10_发条杂兵': {
    key: '10_发条杂兵',
    label: '发条杂兵',
    files: {
      normal: '10_发条杂兵_01_普通.png',
      normal_locked: '10_发条杂兵_02_普通_锁定.png',
      dying: '10_发条杂兵_03_濒死_黑白.png',
    },
  },
  '11_报幕员': {
    key: '11_报幕员',
    label: '报幕员',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 192,
    imageHeight: 192,
    aliases: ['报幕员', '鬼娃娃', '人偶'],
    files: {
      normal: 'announcer_live.png',
      normal_locked: 'announcer_live.png',
      dying: 'announcer_standby.png',
      dormant: 'announcer_standby.png',
      madness: 'announcer_live.png',
      madness_locked: 'announcer_live.png',
    },
  },
  '12_活化玩具车': {
    key: '12_活化玩具车',
    label: '活化玩具车',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 498,
    imageHeight: 320,
    aliases: ['玩具车', '红黄玩具车', '童车', '碰碰车'],
    defaultDormant: true,
    files: {
      normal: 'toy_car_original.png',
      normal_locked: 'toy_car_original.png',
      dying: 'toy_car_original.png',
      dormant: 'toy_car_original.png',
    },
  },
  '13_活化割草机': {
    key: '13_活化割草机',
    label: '活化割草机',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 192,
    imageHeight: 192,
    aliases: ['割草机', '除草机'],
    defaultDormant: true,
    files: {
      normal: 'lawnmower_awake.png',
      normal_locked: 'lawnmower_awake.png',
      dying: 'lawnmower_still.png',
      dormant: 'lawnmower_still.png',
    },
  },
  '14_活化烧烤架': {
    key: '14_活化烧烤架',
    label: '活化烧烤架',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 192,
    imageHeight: 192,
    aliases: ['烧烤架', '炭炉', '烤炉', 'BBQ'],
    defaultDormant: true,
    files: {
      normal: 'bbq_grill_awake.png',
      normal_locked: 'bbq_grill_awake.png',
      dying: 'bbq_grill_still.png',
      dormant: 'bbq_grill_still.png',
    },
  },
  '15_活化书包': {
    key: '15_活化书包',
    label: '活化书包',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 192,
    imageHeight: 192,
    aliases: ['书包', '背包', '帆布包'],
    defaultDormant: true,
    files: {
      normal: 'backpack_awake.png',
      normal_locked: 'backpack_awake.png',
      dying: 'backpack_still.png',
      dormant: 'backpack_still.png',
    },
  },
  '16_活化花园水管': {
    key: '16_活化花园水管',
    label: '活化花园水管',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 192,
    imageHeight: 192,
    aliases: ['花园水管', '水管', '水龙带'],
    defaultDormant: true,
    files: {
      normal: 'garden_hose_awake.png',
      normal_locked: 'garden_hose_awake.png',
      dying: 'garden_hose_still.png',
      dormant: 'garden_hose_still.png',
    },
  },
  '17_活化木工锯锤': {
    key: '17_活化木工锯锤',
    label: '活化木工锯锤',
    baseDir: 'tokens/act1-weirdcore/',
    imageWidth: 192,
    imageHeight: 192,
    aliases: ['锯锤', '锯斧', '手锯', '铁锤', '木工锯'],
    defaultDormant: true,
    files: {
      normal: 'saw_hammer_awake.png',
      normal_locked: 'saw_hammer_awake.png',
      dying: 'saw_hammer_still.png',
      dormant: 'saw_hammer_still.png',
    },
  },
};

export const TOKEN_SKIN_LIST: TokenSkinPack[] = Object.values(TOKEN_SKIN_PACKS);

export function findSkinKeyByName(name: string): string | undefined {
  const clean = name.trim();
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  const exact = TOKEN_SKIN_LIST.find((s) => s.label === clean || s.key === clean);
  if (exact) return exact.key;
  const byAlias = TOKEN_SKIN_LIST.find((s) =>
    s.aliases?.some((kw) => lower.includes(kw.toLowerCase()))
  );
  if (byAlias) return byAlias.key;
  const partial = TOKEN_SKIN_LIST.find(
    (s) => clean.includes(s.label) || s.label.includes(clean)
  );
  return partial?.key;
}

/** 判断该角色档案是否属于默认以普通静物潜伏的活化道具（绑定/入列/战后默认无五官+隐藏血条） */
export function isDefaultDormantPropSkin(
  profile: { skinKey?: string; name?: string } | undefined
): boolean {
  if (!profile) return false;
  const key = profile.skinKey || (profile.name ? findSkinKeyByName(profile.name) : undefined);
  return Boolean(key && TOKEN_SKIN_PACKS[key]?.defaultDormant);
}

/** 按当前生命、压力过载、红圈锁定与隐匿静物态自动推导立绘档位 */
export function resolveTokenSkinVariant(token: TokenCombatMetadata): TokenSkinVariant {
  if (token.skinOverride && token.skinOverride !== 'auto') {
    return token.skinOverride;
  }
  if (token.hiddenFromPlayers) {
    return 'dormant';
  }
  if (token.hp <= 0 || hasStatus(token, 'dying')) {
    return 'dying';
  }
  const isMad =
    Boolean(token.anomalyId) ||
    token.overloadTriggered ||
    (token.stressMax > 0 && token.stress >= token.stressMax);
  const isLocked = Boolean(token.redCircle.active);

  if (isMad && isLocked) return 'madness_locked';
  if (isMad) return 'madness';
  if (isLocked) return 'normal_locked';
  return 'normal';
}

export function resolveTokenSkinMeta(
  skinKey: string | undefined,
  variant: TokenSkinVariant
): ResolvedTokenSkinMeta | null {
  if (!skinKey) return null;
  const pack = TOKEN_SKIN_PACKS[skinKey];
  if (!pack) return null;
  const file = pack.files[variant] ?? pack.files.normal;
  if (!file) return null;
  const dir = pack.baseDir ?? 'tokens/characters/';
  const baseHref = typeof window !== 'undefined' ? window.location.href : 'https://example.invalid/';
  const url = new URL(dir + encodeURIComponent(file), baseHref).href;
  const width = pack.imageWidth ?? 512;
  const height = pack.imageHeight ?? 512;
  const dpi = Math.max(width, height);
  return {
    url,
    width,
    height,
    dpi,
    offsetX: width / 2,
    offsetY: height / 2,
  };
}

export function resolveTokenSkinUrl(
  skinKey: string | undefined,
  variant: TokenSkinVariant
): string | null {
  return resolveTokenSkinMeta(skinKey, variant)?.url ?? null;
}
