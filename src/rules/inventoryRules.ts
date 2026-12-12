import type {
  EquipmentSlotType,
  InventoryCategory,
  InventoryItem,
  InventoryLightSpec,
  InventoryLocation,
  InventoryNvgSpec,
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
      equipSlot: 'hand',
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
      equipSlot: 'hand',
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
      equipSlot: 'hand',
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
    key: 'extinguisher',
    label: '+灭火器',
    item: {
      name: '干粉灭火器',
      qty: 1,
      category: 'tactical',
      location: 'carried',
      concealed: false,
      bodySlot: '提握/背负',
      quickCombat: true,
      notes: '喷射扑灭 3 格内火海与着火状态，并在原位生成 20% 隐蔽蒸汽/干粉烟雾',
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
      notes: '驯兽特殊指令 +1 奖励骰且可远距传令（制造声源仇恨）',
    },
  },
  {
    key: 'headlamp',
    label: '+头灯(头戴)',
    item: {
      name: '战术头灯',
      qty: 1,
      category: 'light',
      equipSlot: 'head',
      location: 'carried',
      concealed: false,
      bodySlot: '头部',
      quickCombat: true,
      lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, isCone: true, lit: false },
      notes: '头戴不占双手、免常规武器缴械（常光6格/昏暗12格锥形）',
    },
  },
  {
    key: 'nvg',
    label: '+夜视仪(NVG)',
    item: {
      name: '夜视仪(NVG)',
      qty: 1,
      category: 'tactical',
      equipSlot: 'head',
      location: 'carried',
      concealed: false,
      bodySlot: '头部',
      quickCombat: true,
      nvgSpec: { active: false, visionRangeGrids: 12, irBoost: false, irRangeGrids: 24 },
      notes: '12格内黑暗/昏暗视同常光（可开IR至24格）；遇强光/手电直射过载致盲',
    },
  },
  {
    key: 'leather_jacket',
    label: '+皮夹克(1甲)',
    item: {
      name: '厚重皮夹克',
      qty: 1,
      category: 'armor',
      equipSlot: 'torso',
      armorValue: 1,
      movPenalty: 0,
      location: 'carried',
      bodySlot: '躯干',
      quickCombat: true,
      notes: '护甲 +1，MOV 惩罚 0',
    },
  },
  {
    key: 'kevlar_vest',
    label: '+防弹衣(6甲)',
    item: {
      name: '常规防弹衣',
      qty: 1,
      category: 'armor',
      equipSlot: 'torso',
      armorValue: 6,
      movPenalty: 0,
      location: 'carried',
      bodySlot: '躯干',
      quickCombat: true,
      notes: '护甲 +6，不影响移动力（穿戴后【轻装】专长失效）',
    },
  },
  {
    key: 'tac_helmet',
    label: '+战术头盔(5甲)',
    item: {
      name: '现代战术头盔',
      qty: 1,
      category: 'armor',
      equipSlot: 'head',
      armorValue: 5,
      movPenalty: 0,
      location: 'carried',
      bodySlot: '头部',
      quickCombat: true,
      notes: '护甲 +5，MOV 惩罚 0',
    },
  },
  {
    key: 'heavy_suit',
    label: '+重装/防化服(-1MOV)',
    item: {
      name: '重装防护服',
      qty: 1,
      category: 'armor',
      equipSlot: 'torso',
      armorValue: 4,
      movPenalty: 1,
      location: 'carried',
      bodySlot: '全身',
      quickCombat: true,
      notes: '护甲 +4，重甲 MOV -1',
    },
  },
  {
    key: 'riot_shield',
    label: '+防暴盾(9甲/-1MOV)',
    item: {
      name: '透明防暴盾',
      qty: 1,
      category: 'armor',
      equipSlot: 'hand',
      armorValue: 9,
      movPenalty: 1,
      location: 'carried',
      bodySlot: '手持',
      quickCombat: true,
      notes: '单手持盾：护甲 +9，MOV -1，可被缴械',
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

/** 自动推断物品分类、装备槽、护甲/MOV 惩罚、夜视仪及第三章光源规格 */
export function inferInventoryCategoryAndLight(name: string): {
  category: InventoryCategory;
  quickCombat: boolean;
  equipSlot?: EquipmentSlotType;
  armorValue?: number;
  movPenalty?: number;
  lightSpec?: InventoryLightSpec;
  nvgSpec?: InventoryNvgSpec;
} {
  const s = name.trim();

  // 1. 夜视仪 (NVG)
  if (/夜视仪|夜视镜|nvg/i.test(s)) {
    return {
      category: 'tactical',
      quickCombat: true,
      equipSlot: 'head',
      nvgSpec: { active: false, visionRangeGrids: 12, irBoost: false, irRangeGrids: 24 },
    };
  }

  // 2. 头戴光源（头灯/矿灯/头盔灯）
  if (/头灯|矿灯|帽灯|头盔灯/.test(s)) {
    const strong = /强光|战术/.test(s);
    return {
      category: 'light',
      quickCombat: true,
      equipSlot: 'head',
      lightSpec: strong
        ? { brightRadiusGrids: 12, dimRadiusGrids: 24, isStrongLight: true, isCone: true, lit: false }
        : { brightRadiusGrids: 6, dimRadiusGrids: 12, isCone: true, lit: false },
    };
  }

  // 3. 手持与投掷光源
  if (/强光.*手电|战术手电/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      equipSlot: 'hand',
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
      equipSlot: /探照灯/.test(s) ? 'hand' : undefined,
      lightSpec: { brightRadiusGrids: 12, dimRadiusGrids: 24, isStrongLight: true, lit: false },
    };
  }
  if (/手电筒|手电/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      equipSlot: 'hand',
      lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, isCone: true, lit: false },
    };
  }
  if (/提灯|露营灯|煤油灯|马灯|电石灯/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      equipSlot: 'hand',
      lightSpec: { brightRadiusGrids: 6, dimRadiusGrids: 12, lit: false },
    };
  }
  if (/火把|油灯/.test(s)) {
    return {
      category: 'light',
      quickCombat: true,
      equipSlot: 'hand',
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
      equipSlot: 'hand',
      lightSpec: { brightRadiusGrids: 0, dimRadiusGrids: 1, lit: false },
    };
  }

  // 4. 防具与手持盾牌（对齐 CoC 7e 防具表护甲与 MOV 惩罚）
  if (/防弹钢盾|圆铁盾/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'hand', armorValue: 20, movPenalty: 2 };
  }
  if (/防暴盾|镇暴盾|圆木盾|筝形盾/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'hand', armorValue: 9, movPenalty: 1 };
  }
  if (/重型凯芙拉|重型防弹/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'torso', armorValue: 8, movPenalty: 0 };
  }
  if (/防弹衣|防弹背心|凯芙拉/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'torso', armorValue: 6, movPenalty: 0 };
  }
  if (/防刺西服/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'torso', armorValue: 5, movPenalty: 1 };
  }
  if (/防刺服|防刺背心/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'torso', armorValue: 4, movPenalty: 0 };
  }
  if (/防化服|板甲|锁子甲|扎甲|鳞甲|胴丸|米兰盔甲/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'torso', armorValue: 4, movPenalty: 1 };
  }
  if (/厚重皮夹克|皮夹克|皮衣|护胸板/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'torso', armorValue: /护胸/.test(s) ? 3 : 1, movPenalty: 0 };
  }
  if (/美军头盔|战术头盔|防弹头盔/.test(s)) {
    return { category: 'armor', quickCombat: true, equipSlot: 'head', armorValue: 5, movPenalty: 0 };
  }
  if (/钢盔|摩托.*盔|头盔|安全帽|电焊面罩|冰球面罩|防毒面具/.test(s)) {
    const val = /防毒面具/.test(s) ? 0 : /安全帽/.test(s) ? 1 : 2;
    return { category: 'armor', quickCombat: true, equipSlot: 'head', armorValue: val, movPenalty: 0 };
  }

  if (
    /医疗包|急救|绷带|止血|手铐|绳索|绳子|胶带|狗哨|对讲机|无线电|喷雾|灭火器|开锁|撬棍|工具箱|铅弹|弹匣|子弹|燃烧瓶|汽油|金酒|酒精|相机|摄像/.test(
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
          equipSlot: meta.equipSlot,
          armorValue: meta.armorValue,
          movPenalty: meta.movPenalty,
          lightSpec: meta.lightSpec,
          nvgSpec: meta.nvgSpec,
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
          equipSlot: meta.equipSlot,
          armorValue: meta.armorValue,
          movPenalty: meta.movPenalty,
          lightSpec: meta.lightSpec,
          nvgSpec: meta.nvgSpec,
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
        equipSlot: meta.equipSlot,
        armorValue: meta.armorValue,
        movPenalty: meta.movPenalty,
        lightSpec: meta.lightSpec,
        nvgSpec: meta.nvgSpec,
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


export interface ReloadAmmoResult {
  loaded: number;
  hadReservePool: boolean;
  remainingPool: number;
  usedItemNames: string[];
  nextInventory: InventoryItem[];
}

export function isReserveAmmoItem(it: InventoryItem): boolean {
  const low = `${it.name} ${it.notes ?? ''}`.toLowerCase();
  if (/照明弹|闪光弹|烟雾弹|手雷|手榴弹|燃烧瓶/.test(low)) return false;
  return /(子弹|弹药|备弹|弹匣|鹿弹|独头弹|霰弹|手枪弹|步枪弹|ammo|bullet|shell|9mm|\.45|\.38|12g|7\.62|5\.56|\.308)/.test(low);
}

function getWeaponAmmoKeywords(weapon: WeaponProfile): string[] {
  const kws: string[] = [];
  const wName = weapon.name.toLowerCase();
  if (weapon.category === 'shotgun' || /霰弹|猎枪|shotgun|12g/.test(wName)) {
    kws.push('霰弹', '12g', '鹿弹', '独头弹', 'shotgun');
  } else if (weapon.category === 'rifle' || /步枪|狙击|卡宾|rifle|7\.62|5\.56|\.308|\.30-06/.test(wName)) {
    kws.push('步枪', '7.62', '5.56', '.308', '.30', 'rifle');
  } else if (weapon.category === 'handgun' || /手枪|左轮|冲锋|9mm|\.45|\.38|pistol|smg/.test(wName)) {
    kws.push('手枪', '9mm', '.45', '.38', '左轮', '冲锋', 'pistol');
  }
  return kws;
}

/**
 * 换弹时从角色背包的 ammo 类物品中扣减备弹：
 * - 若背包中没有任何 ammo 类物品（hadReservePool = false），保持向下兼容按需补满；
 * - 若存在 ammo 类物品，优先消耗匹配枪种/口径的弹药，其次消耗通用弹药，并清理归零堆叠。
 */
export function consumeReserveAmmoForReload(
  inventory: InventoryItem[] | undefined,
  weapon: WeaponProfile,
  needed: number
): ReloadAmmoResult {
  const list = inventory ? inventory.map((it) => ({ ...it })) : [];
  if (needed <= 0) {
    return {
      loaded: 0,
      hadReservePool: list.some((it) => isReserveAmmoItem(it) && it.qty > 0),
      remainingPool: list.filter((it) => isReserveAmmoItem(it)).reduce((s, it) => s + Math.max(0, it.qty), 0),
      usedItemNames: [],
      nextInventory: list,
    };
  }

  const ammoItems = list.filter((it) => isReserveAmmoItem(it) && it.qty > 0);
  if (ammoItems.length === 0) {
    return {
      loaded: needed,
      hadReservePool: false,
      remainingPool: 0,
      usedItemNames: [],
      nextInventory: list,
    };
  }

  const kws = getWeaponAmmoKeywords(weapon);
  const scored = ammoItems.map((it) => {
    const low = `${it.name} ${it.notes ?? ''}`.toLowerCase();
    const matched = kws.some((k) => low.includes(k));
    const isGeneric = /通用|弹药|子弹|备弹|ammo/.test(low) && !/(霰弹|步枪|手枪|12g|9mm|\.45|7\.62|5\.56)/.test(low);
    const score = matched ? 2 : isGeneric ? 1 : 0;
    return { item: it, score };
  });

  // 若存在精确匹配或通用弹药，优先按匹配度排序；否则允许消耗任意备弹兜底
  const hasPreferred = scored.some((s) => s.score > 0);
  const candidates = scored
    .filter((s) => !hasPreferred || s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.item);

  let leftToLoad = needed;
  const usedNames = new Set<string>();
  for (const it of candidates) {
    if (leftToLoad <= 0) break;
    const take = Math.min(it.qty, leftToLoad);
    if (take > 0) {
      it.qty -= take;
      leftToLoad -= take;
      usedNames.add(it.name);
    }
  }

  const nextInventory = list.filter((it) => !(isReserveAmmoItem(it) && it.qty <= 0));
  const remainingPool = nextInventory
    .filter((it) => isReserveAmmoItem(it))
    .reduce((s, it) => s + Math.max(0, it.qty), 0);

  return {
    loaded: needed - leftToLoad,
    hadReservePool: true,
    remainingPool,
    usedItemNames: Array.from(usedNames),
    nextInventory,
  };
}
