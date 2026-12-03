import type { TokenCombatMetadata } from '../types/metadata';
import { hasStatus } from './statusRules';

export type TokenSkinVariant =
  | 'normal'
  | 'normal_locked'
  | 'dying'
  | 'madness'
  | 'madness_locked';

export type TokenSkinOverride = 'auto' | TokenSkinVariant;

export interface TokenSkinPack {
  key: string;
  label: string;
  files: Partial<Record<TokenSkinVariant, string>>;
}

export const SKIN_VARIANT_LABELS: Record<TokenSkinVariant, string> = {
  normal: '普通',
  normal_locked: '红圈锁定',
  dying: '濒死黑白',
  madness: '疯狂无锁',
  madness_locked: '疯狂锁定',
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
};

export const TOKEN_SKIN_LIST: TokenSkinPack[] = Object.values(TOKEN_SKIN_PACKS);

export function findSkinKeyByName(name: string): string | undefined {
  const clean = name.trim();
  if (!clean) return undefined;
  const exact = TOKEN_SKIN_LIST.find((s) => s.label === clean || s.key === clean);
  if (exact) return exact.key;
  const partial = TOKEN_SKIN_LIST.find(
    (s) => clean.includes(s.label) || s.label.includes(clean)
  );
  return partial?.key;
}

/** 按当前生命、压力过载与红圈锁定状态自动推导 5 态立绘档位 */
export function resolveTokenSkinVariant(token: TokenCombatMetadata): TokenSkinVariant {
  if (token.skinOverride && token.skinOverride !== 'auto') {
    return token.skinOverride;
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

export function resolveTokenSkinUrl(
  skinKey: string | undefined,
  variant: TokenSkinVariant
): string | null {
  if (!skinKey) return null;
  const pack = TOKEN_SKIN_PACKS[skinKey];
  if (!pack) return null;
  const file = pack.files[variant] ?? pack.files.normal;
  if (!file) return null;
  return new URL('tokens/characters/' + encodeURIComponent(file), window.location.href).href;
}
