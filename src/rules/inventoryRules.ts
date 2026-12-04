import type {
  InventoryCategory,
  InventoryItem,
  InventoryLightSpec,
  InventoryLocation,
  WeaponProfile,
} from '../types/metadata';

export interface QuickItemPreset {
  key: string;
  label: string;
  item: Omit<InventoryItem, 'id'>;
}

export const QUICK_ITEM_PRESETS: QuickItemPreset[] = [
  {
    key: 'lighter',
    label: '+打火机',
    item: {
      name: '打火机',
      qty: 1,
      category: 'light',
      location: 'carried',
      concealed: true,
      bodySlot: '衣兜',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 0, dimRadiusGrids: 1, lit: false },
      notes: '仅提供 5 尺(1格) 昏暗照明',
    },
  },
  {
    key: 'flashlight',
    label: '+普通手电',
    item: {
      name: '普通手电筒',
      qty: 1,
      category: 'light',
      location: 'carried',
      concealed: false,
      bodySlot: '腰侧',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, isCone: true, lit: false },
      notes: '30尺(6格)锥形常光 / 60尺(12格)昏暗',
    },
  },
  {
    key: 'tactical_light',
    label: '+强光手电',
    item: {
      name: '强光战术手电',
      qty: 1,
      category: 'light',
      location: 'carried',
      concealed: false,
      bodySlot: '腰侧',
      quickCombat: true,
      lightSpec: {
        brightRadiusGrids: 12,
        dimRadiusGrids: 24,
        isStrongLight: true,
        isCone: true,
        lit: false,
      },
      notes: '60尺(12格)锥形强光 / 120尺(24格)常光，可直射破隐',
    },
  },
  {
    key: 'flare',
    label: '+照明弹',
    item: {
      name: '照明弹',
      qty: 1,
      category: 'light',
      location: 'backpack',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 12, dimRadiusGrids: 24, isStrongLight: true, lit: false },
      notes: '60尺(12格)强光 / 120尺常光，持续1分钟',
    },
  },
  {
    key: 'medkit',
    label: '+医疗包',
    item: {
      name: '医疗包',
      qty: 1,
      category: 'tactical',
      location: 'backpack',
      quickCombat: true,
      notes: '急救/止血辅助器材',
    },
  },
  {
    key: 'handcuffs',
    label: '+手铐',
    item: {
      name: '手铐',
      qty: 1,
      category: 'tactical',
      location: 'carried',
      concealed: false,
      bodySlot: '腰侧',
      quickCombat: true,
      notes: '二阶压制后标准动作捆绑，维持无助',
    },
  },
  {
    key: 'rope',
    label: '+绳索',
    item: {
      name: '绳索',
      qty: 1,
      category: 'tactical',
      location: 'backpack',
      quickCombat: true,
      notes: '捆绑或攀爬辅助',
    },
  },
  {
    key: 'dog_whistle',
    label: '+狗哨',
    item: {
      name: '狗哨',
      qty: 1,
      category: 'tactical',
      location: 'carried',
      concealed: false,
      bodySlot: '颈部',
      quickCombat: true,
      notes: '驯兽特殊指令 +1 奖骰且可远距传令（制造声源仇恨）',
    },
  },
];

export function makeInventoryId(prefix = 'inv'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  俩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function parseChineseSmallInt(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s in CN_DIGIT_MAP) return CN_DIGIT_MAP[s];
  if (s.length === 2 && s.startsWith('十') && s[1] in CN_DIGIT_MAP) {
    return 10 + CN_DIGIT_MAP[s[1]];
  }
  if (s.length === 2 && s[0] in CN_DIGIT_MAP && s[1] === '十') {
    return CN_DIGIT_MAP[s[0]] * 10;
  }
  if (s.length === 3 && s[0] in CN_DIGIT_MAP && s[1] === '十' && s[2] in CN_DIGIT_MAP) {
    return CN_DIGIT_MAP[s[0]] * 10 + CN_DIGIT_MAP[s[2]];
  }
  return null;
}

const UNIT_CHARS = '个把件根条支副幅盒包瓶袋发颗枚张卷块套对只罐支捆箱组';

/**
 * 解析物品名称与数量：
 * - `三幅手铐` -> { name: '手铐', qty: 3 }
 * - `20个证物袋` -> { name: '证物袋', qty: 20 }
 * - `弹力发绳（两根）` -> { name: '弹力发绳', qty: 2 }
 * - `照明弹×2` / `手电 x3` -> { name: '照明弹', qty: 2 }
 * 注意保留 `500刀现金` / `170度...眼镜` / `9mm 格洛克 17` 等非计数数字。
 */
export function parseItemNameAndQty(raw: string): { name: string; qty: number } {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text) return { name: '', qty: 1 };

  // 1. 末尾 ×2 / *2 / x2
  const mTrailMul = text.match(/^(.*?)\s*[×xX*]\s*(\d+)$/);
  if (mTrailMul && mTrailMul[1].trim()) {
    return {
      name: mTrailMul[1].trim(),
      qty: Math.max(1, parseInt(mTrailMul[2], 10) || 1),
    };
  }

  // 2. 末尾括号数量：如 弹力发绳（两根） / 谷物棒(3根)
  const mParen = text.match(
    new RegExp(`^(.*?)[（(]\\s*([\\d一二两俩三四五六七八九十]+)\\s*[${UNIT_CHARS}]?\\s*[）)]$`)
  );
  if (mParen && mParen[1].trim()) {
    const n = parseChineseSmallInt(mParen[2]);
    if (n && n >= 1 && n <= 999) {
      return { name: mParen[1].trim(), qty: n };
    }
  }

  // 3. 开头中文/数字+量词：如 三幅手铐 / 七盒牛肉罐头 / 20个证物袋
  const mLead = text.match(
    new RegExp(`^([\\d一二两俩三四五六七八九十]{1,3})([${UNIT_CHARS}])(.+)$`)
  );
  if (mLead && mLead[3].trim()) {
    const n = parseChineseSmallInt(mLead[1]);
    if (n && n >= 1 && n <= 999) {
      return { name: mLead[3].trim(), qty: n };
    }
  }

  return { name: text, qty: 1 };
}

/** 自动推断物品分类、是否默认战场快捷，以及标准第三章光源规格 */
export function inferInventoryCategoryAndLight(name: string): {
  category: InventoryCategory;
  quickCombat: boolean;
  lightSpec?: InventoryLightSpec;
} {
  const s = name.trim();
  if (/强光.*手电|战术手电/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: {
        brightRadiusGrids: 12,
        dimRadiusGrids: 24,
        isStrongLight: true,
        isCone: true,
        lit: false,
      },
    };
  }
  if (/照明弹|探照灯|信号火炬/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 12, dimRadiusGrids: 24, isStrongLight: true, lit: false },
    };
  }
  if (/手电筒|手电/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, isCone: true, lit: false },
    };
  }
  if (/提灯|露营灯|煤油灯|马灯|电石灯/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, lit: false },
    };
  }
  if (/火把|油灯/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 4, dimRadiusGrids: 8, lit: false },
    };
  }
  if (/荧光棒/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 0, dimRadiusGrids: 2, lit: false },
    };
  }
  if (/打火机|火柴|蜡烛/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 0, dimRadiusGrids: 1, lit: false },
    };
  }

  if (
    /医疗包|急救|绷带|止血|手铐|绳索|绳子|胶带|狗哨|对讲机|无线电|防毒|喷雾|灭火器|开锁|撬棍|工具箱|铅弹|弹匣|子弹|燃烧瓶|汽油|金酒|酒精|相机|摄像/.test(
      s
    )
  ) {
    return { category: 'tactical', quickCombat: true };
  }

  if (/钥匙|证件|警官证|地图|档案|日记|笔记本|十字架|护身符|证物|密码|芯片|录音/.test(s)) {
    return { category: 'key', quickCombat: false };
  }

  return { category: 'personal', quickCombat: false };
}

/** 格式化光源参数简短说明 */
export function formatLightSpecShort(spec?: InventoryLightSpec): string {
  if (!spec) return '';
  const shape = spec.isCone ? '锥形' : '圆形';
  if (spec.brightRadiusGrids <= 0) {
    return `昏暗${spec.dimRadiusGrids}格`;
  }
  if (spec.isStrongLight) {
    return `${shape}强光${spec.brightRadiusGrids}格/常光${spec.dimRadiusGrids}格`;
  }
  return `${shape}常光${spec.brightRadiusGrids}格/昏暗${spec.dimRadiusGrids}格`;
}

/** 从自由粘贴文本（换行 / 逗号 / 顿号 / Excel 制表符行）批量解析物品 */
export function parseBatchInventoryText(
  text: string,
  defaultLocation: InventoryLocation = 'backpack'
): InventoryItem[] {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const items: InventoryItem[] = [];
  for (const line of lines) {
    // 兼容从 Excel 随身栏复制的三列制表符格式：显露\t面部\t眼镜
    if (line.includes('\t')) {
      const cols = line
        .split('\t')
        .map((c) => c.trim())
        .filter(Boolean);
      if (cols.length >= 3 && (cols[0] === '显露' || cols[0] === '隐藏')) {
        const parsed = parseItemNameAndQty(cols[2]);
        if (!parsed.name) continue;
        const meta = inferInventoryCategoryAndLight(parsed.name);
        items.push({
          id: makeInventoryId(),
          name: parsed.name,
          qty: parsed.qty,
          category: meta.category,
          location: 'carried',
          concealed: cols[0] === '隐藏',
          bodySlot: cols[1],
          quickCombat: meta.quickCombat,
          lightSpec: meta.lightSpec,
        });
        continue;
      }
      for (const col of cols) {
        if (!col || col === '0' || col === '背包') continue;
        const parsed = parseItemNameAndQty(col);
        if (!parsed.name) continue;
        const meta = inferInventoryCategoryAndLight(parsed.name);
        items.push({
          id: makeInventoryId(),
          name: parsed.name,
          qty: parsed.qty,
          category: meta.category,
          location: defaultLocation,
          quickCombat: meta.quickCombat,
          lightSpec: meta.lightSpec,
        });
      }
      continue;
    }

    const parts = line
      .split(/[、,，;；]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      if (part === '背包' || part === '0') continue;
      const parsed = parseItemNameAndQty(part);
      if (!parsed.name) continue;
      const meta = inferInventoryCategoryAndLight(parsed.name);
      items.push({
        id: makeInventoryId(),
        name: parsed.name,
        qty: parsed.qty,
        category: meta.category,
        location: defaultLocation,
        quickCombat: meta.quickCombat,
        lightSpec: meta.lightSpec,
      });
    }
  }
  return items;
}

function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s·.\-_]/g, '');
}

/**
 * 过滤掉已存在于武器表中的重复武器条目（如 格洛克17、贝瑞塔M9、警棍、霰弹枪）
 */
export function dedupeInventoryAgainstWeapons(
  items: InventoryItem[],
  weapons: WeaponProfile[]
): { filtered: InventoryItem[]; matchedWeaponNames: string[] } {
  const weaponNorms = weapons
    .filter((w) => w.category !== 'unarmed')
    .map((w) => ({
      raw: w.name,
      norm: normalizeForMatch(w.name),
      parenHint: (w.name.match(/[（(]([^）)]+)[）)]/)?.[1] ?? '').replace(/等$/, '').trim(),
    }));

  const filtered: InventoryItem[] = [];
  const matchedWeaponNames: string[] = [];

  for (const it of items) {
    const itemNorm = normalizeForMatch(it.name);
    if (!itemNorm || itemNorm === '背包') continue;
    const hit = weaponNorms.find((w) => {
      if (w.norm && (itemNorm === w.norm || itemNorm.includes(w.norm) || w.norm.includes(itemNorm))) {
        return true;
      }
      if (w.parenHint && w.parenHint.length >= 2 && itemNorm.includes(normalizeForMatch(w.parenHint))) {
        return true;
      }
      return false;
    });
    if (hit) {
      matchedWeaponNames.push(it.name);
    } else {
      filtered.push(it);
    }
  }

  return { filtered, matchedWeaponNames };
}

/** 读取武器当前有效备弹（优先 token 运行时值，其次档案默认值） */
export function getEffectiveReserveAmmo(
  weapon: WeaponProfile,
  weaponState?: { reserveAmmo?: number }
): number | undefined {
  if (typeof weaponState?.reserveAmmo === 'number') return Math.max(0, weaponState.reserveAmmo);
  if (typeof weapon.reserveAmmo === 'number') return Math.max(0, weapon.reserveAmmo);
  return undefined;
}

/** 按弹匣缺口与剩余备弹计算换弹结果（未追踪备弹时直接补满） */
export function computeReloadWithReserve(
  currentAmmo: number,
  maxAmmo: number,
  currentReserve?: number
): {
  nextAmmo: number;
  nextReserve?: number;
  loadedRounds: number;
  noReserveLeft: boolean;
} {
  const safeMax = Math.max(1, Math.floor(maxAmmo));
  const safeCur = Math.max(0, Math.min(safeMax, Math.floor(currentAmmo)));
  const missing = Math.max(0, safeMax - safeCur);

  if (typeof currentReserve !== 'number') {
    return {
      nextAmmo: safeMax,
      nextReserve: undefined,
      loadedRounds: missing,
      noReserveLeft: false,
    };
  }

  const safeRes = Math.max(0, Math.floor(currentReserve));
  if (missing === 0) {
    return { nextAmmo: safeCur, nextReserve: safeRes, loadedRounds: 0, noReserveLeft: false };
  }
  if (safeRes <= 0) {
    return { nextAmmo: safeCur, nextReserve: 0, loadedRounds: 0, noReserveLeft: true };
  }

  const loaded = Math.min(missing, safeRes);
  return {
    nextAmmo: safeCur + loaded,
    nextReserve: safeRes - loaded,
    loadedRounds: loaded,
    noReserveLeft: false,
  };
}
