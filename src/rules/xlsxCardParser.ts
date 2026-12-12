import type {
  CharacterProfile,
  InventoryItem,
  WeaponProfile,
} from '../types/metadata';
import type { SkillKey, WeaponCategory } from '../types/rules';
import {
  dedupeInventoryAgainstWeapons,
  inferInventoryCategoryAndLight,
  makeInventoryId,
  parseItemNameAndQty,
} from './inventoryRules';

const CN_SKILL_TO_KEY: Record<string, SkillKey> = {
  '斗殴': 'fighting_brawl',
  '格斗': 'fighting_brawl',
  '手枪': 'firearms_handgun',
  '步枪': 'firearms_rifle',
  '霰弹枪': 'firearms_shotgun',
  '步枪/霰弹枪': 'firearms_rifle',
  '闪避': 'dodge',
  '侦查': 'spot_hidden',
  '聆听': 'listen',
  '潜行': 'stealth',
  '急救': 'first_aid',
  '精神分析': 'psychoanalysis',
  '心理学': 'psychology',
  '恐吓': 'intimidate',
  '话术': 'fast_talk',
  '取悦': 'charm',
  '魅惑': 'charm',
  '投掷': 'throw',
  '攀爬': 'climb',
  '跳跃': 'jump',
  '妙手': 'sleight_of_hand',
  '乔装': 'disguise',
  '表演': 'art_acting',
  '驯兽': 'animal_handling',
  '医学': 'medicine',
  '神秘学': 'occult',
  '历史': 'history',
  '人类学': 'anthropology',
  '图书馆使用': 'library_use',
  '科学': 'science',
  '克苏鲁神话': 'cthulhu_mythos',
  '电气维修': 'elec_repair',
  '机械维修': 'mech_repair',
  '电子学': 'electronics',
  '计算机使用': 'computer_use',
  '博物学': 'natural_world',
  '生存': 'survival',
};

export interface ParsedXlsxCharacter {
  template: 'classic' | 'v312' | 'generic';
  name: string;
  stats: Partial<CharacterProfile['stats']>;
  skills: Partial<Record<SkillKey, number>>;
  weapons: WeaponProfile[];
  inventory: InventoryItem[];
  rawItemCount: number;
  dedupedWeaponMatches: string[];
}

// ============================================================================
// 1. 零依赖 ZIP 解压（基于浏览器与 Node 均内置的 DecompressionStream('deflate-raw')）
// ============================================================================
interface ZipCentralEntry {
  name: string;
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  const ab = compressed.buffer.slice(
    compressed.byteOffset,
    compressed.byteOffset + compressed.byteLength
  ) as ArrayBuffer;
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([ab]).stream().pipeThrough(ds);
  const out = await new Response(stream).arrayBuffer();
  return new Uint8Array(out);
}

type ZipEntryMap = Map<string, Uint8Array>;

async function readZipEntries(buffer: ArrayBuffer): Promise<ZipEntryMap> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const len = bytes.length;

  let eocdOffset = -1;
  const minPos = Math.max(0, len - 65557);
  for (let i = len - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('文件不是有效的 Excel（.xlsx）表格，请检查格式后重试');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  const entries: ZipCentralEntry[] = [];
  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > len || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    entries.push({ name, method, compressedSize, localHeaderOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }

  const result = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (!e.name.endsWith('.xml') && !e.name.endsWith('.rels')) continue;
    const lh = e.localHeaderOffset;
    if (lh + 30 > len || view.getUint32(lh, true) !== 0x04034b50) continue;
    const lhNameLen = view.getUint16(lh + 26, true);
    const lhExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + e.compressedSize);
    if (e.method === 0) {
      result.set(e.name, rawSlice);
    } else if (e.method === 8) {
      result.set(e.name, await inflateRawBytes(rawSlice));
    }
  }
  return result;
}

// ============================================================================
// 2. 轻量无 DOM 依赖 XML 单元格提取
// ============================================================================
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10))
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseXmlAttr(attrs: string, name: string): string | undefined {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? decodeXmlEntities(m[1]) : undefined;
}

function parseSharedStringsXml(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const cleaned = m[1].replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, '');
    let text = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(cleaned)) !== null) {
      text += decodeXmlEntities(tm[1]);
    }
    out.push(text);
  }
  return out;
}

function resolveSheetTargets(
  workbookXml: string,
  relsXml: string
): Array<{ name: string; target: string }> {
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*?)\/?>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(relsXml)) !== null) {
    const id = parseXmlAttr(rm[1], 'Id');
    const target = parseXmlAttr(rm[1], 'Target');
    if (id && target) {
      const clean = target.replace(/^\/+/, '');
      relMap.set(id, clean.startsWith('xl/') ? clean : `xl/${clean}`);
    }
  }

  const sheets: Array<{ name: string; target: string }> = [];
  const shRe = /<sheet\b([^>]*?)\/?>/g;
  let sm: RegExpExecArray | null;
  while ((sm = shRe.exec(workbookXml)) !== null) {
    const name = parseXmlAttr(sm[1], 'name') ?? '';
    const rid = parseXmlAttr(sm[1], 'r:id') ?? parseXmlAttr(sm[1], 'id') ?? '';
    const target = relMap.get(rid);
    if (name && target) {
      sheets.push({ name, target });
    }
  }
  return sheets;
}

type SheetCellMap = Map<string, string>;

function parseSheetCells(sheetXml: string, sharedStrings: string[]): SheetCellMap {
  const map: SheetCellMap = new Map();
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(sheetXml)) !== null) {
    const attrs = m[1];
    const body = m[2] ?? '';
    if (!body) continue;
    const ref = parseXmlAttr(attrs, 'r');
    if (!ref) continue;
    const cType = parseXmlAttr(attrs, 't') ?? '';

    let val = '';
    if (cType === 's') {
      const vm = body.match(/<v>([^<]*)<\/v>/);
      if (vm) {
        const idx = parseInt(vm[1], 10);
        if (idx >= 0 && idx < sharedStrings.length) val = sharedStrings[idx];
      }
    } else if (cType === 'inlineStr') {
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(body)) !== null) {
        val += decodeXmlEntities(tm[1]);
      }
    } else {
      const vm = body.match(/<v>([\s\S]*?)<\/v>/);
      if (vm) val = decodeXmlEntities(vm[1]);
    }

    const trimmed = val.trim();
    if (trimmed) map.set(ref.toUpperCase(), trimmed);
  }
  return map;
}

function cellInt(cells: SheetCellMap, ref: string): number | undefined {
  const raw = cells.get(ref.toUpperCase());
  if (!raw) return undefined;
  const n = Math.round(parseFloat(raw));
  return Number.isFinite(n) ? n : undefined;
}

function inferWeaponFromSheetRow(params: {
  name: string;
  skillRaw: string;
  damageRaw: string;
  rangeRaw: string;
  impaleRaw: string;
  ammoRaw: string;
  malfRaw: string;
}): WeaponProfile | null {
  const name = params.name.trim();
  if (!name || name === '无' || name === '肉搏' || name === '0') return null;

  const sk = params.skillRaw.trim();
  let category: WeaponCategory = 'melee_blunt';
  let skill: SkillKey = 'fighting_brawl';
  let baseRangeGrids = 1;

  if (/手枪/.test(sk) || /手枪|格洛克|贝瑞塔|左轮|柯尔特|沙漠之鹰/.test(name)) {
    category = 'handgun';
    skill = 'firearms_handgun';
    baseRangeGrids = 6;
  } else if (/铅弹/.test(name)) {
    category = 'shotgun_slug';
    skill = 'firearms_shotgun';
    baseRangeGrids = 10;
  } else if (/霰弹/.test(sk) || /霰弹/.test(name)) {
    category = 'shotgun';
    skill = 'firearms_shotgun';
    baseRangeGrids = 3;
  } else if (/步枪|冲锋枪|机枪/.test(sk) || /步枪|来复|AK|M16|卡宾/.test(name)) {
    category = 'rifle';
    skill = 'firearms_rifle';
    baseRangeGrids = 20;
  } else if (/投掷/.test(sk)) {
    category = 'thrown_fragile';
    skill = 'throw';
    baseRangeGrids = 4;
  } else if (/刀|剑|斧|刃|匕首|镰/.test(name)) {
    category = 'melee_blade';
    skill = 'fighting_brawl';
    baseRangeGrids = 1;
  } else if (/矛|长枪|长柄|叉|杆/.test(name)) {
    category = 'melee_reach';
    skill = 'fighting_brawl';
    baseRangeGrids = 2;
  }

  const ammoNum = parseInt(params.ammoRaw.replace(/[^\d]/g, ''), 10);
  const maxAmmo = Number.isFinite(ammoNum) && ammoNum > 0 ? ammoNum : undefined;
  const malfNum = parseInt(params.malfRaw.replace(/[^\d]/g, ''), 10);
  const malfunction = Number.isFinite(malfNum) && malfNum >= 50 ? malfNum : undefined;
  const dmg = (params.damageRaw || '1d6').replace(/D/g, 'd').replace(/\s+/g, '');
  const impale =
    /√|是|true|1/i.test(params.impaleRaw) ||
    category === 'handgun' ||
    category === 'rifle' ||
    category === 'melee_blade';

  return {
    id: `w_xlsx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name,
    category,
    skill,
    damage: dmg.toLowerCase().replace(/\+db$/i, '') || '1d6',
    baseRangeGrids,
    maxAmmo,
    impale,
    isBraceWeapon: category === 'shotgun' || category === 'melee_reach',
    malfunction,
  };
}

function parseClassicTemplate(cells: SheetCellMap): ParsedXlsxCharacter {
  const name = cells.get('E3') || '新调查员';
  const stats: Partial<CharacterProfile['stats']> = {
    str: cellInt(cells, 'U3'),
    dex: cellInt(cells, 'AA3'),
    pow: cellInt(cells, 'AG3'),
    con: cellInt(cells, 'U5'),
    app: cellInt(cells, 'AA5'),
    edu: cellInt(cells, 'AG5'),
    siz: cellInt(cells, 'U7'),
    int: cellInt(cells, 'AA7'),
    luck: cellInt(cells, 'AG7'),
    maxHp: cellInt(cells, 'E10') ?? cellInt(cells, 'G10'),
    san: cellInt(cells, 'R12') ?? cellInt(cells, 'N10'),
    mov: cellInt(cells, 'AF10'),
    db: cells.get('AP52') ?? '0',
    armor: 0,
  };

  const skills: Partial<Record<SkillKey, number>> = {};
  for (let r = 16; r <= 49; r++) {
    const leftMain = (cells.get(`F${r}`) ?? '').replace(/[：:Ω①②③\s]/g, '');
    const leftSub = (cells.get(`H${r}`) ?? '').replace(/[：:\s]/g, '');
    const leftVal = cellInt(cells, `R${r}`);
    if (typeof leftVal === 'number' && leftVal > 0) {
      const key = CN_SKILL_TO_KEY[leftSub] ?? CN_SKILL_TO_KEY[leftMain];
      if (key) skills[key] = Math.max(skills[key] ?? 0, leftVal);
    }

    const rightMain = (cells.get(`AB${r}`) ?? '').replace(/[：:Ω①②③\s]/g, '');
    const rightVal = cellInt(cells, `AN${r}`);
    if (typeof rightVal === 'number' && rightVal > 0) {
      const key = CN_SKILL_TO_KEY[rightMain];
      if (key) skills[key] = Math.max(skills[key] ?? 0, rightVal);
    }
  }

  const weapons: WeaponProfile[] = [];
  for (let r = 53; r <= 58; r++) {
    const rawCustom = cells.get(`B${r}`) ?? '';
    const rawType = cells.get(`G${r}`) ?? '';
    const wName = rawCustom && rawCustom !== '无' && rawCustom !== '0' ? rawCustom : rawType;
    if (!wName || wName === '肉搏') continue;
    const w = inferWeaponFromSheetRow({
      name: wName,
      skillRaw: cells.get(`M${r}`) ?? '',
      damageRaw: cells.get(`W${r}`) ?? '1d6',
      rangeRaw: cells.get(`AA${r}`) ?? '',
      impaleRaw: cells.get(`AC${r}`) ?? '',
      ammoRaw: cells.get(`AG${r}`) ?? '',
      malfRaw: cells.get(`AJ${r}`) ?? '',
    });
    if (w) weapons.push(w);
  }

  let startRow = 79;
  for (let r = 70; r <= 90; r++) {
    const bVal = cells.get(`B${r}`) ?? '';
    const nVal = cells.get(`N${r}`) ?? '';
    if (bVal === '状态' || nVal.includes('背包格')) {
      startRow = r + 1;
      break;
    }
  }

  const rawItems: InventoryItem[] = [];
  for (let r = startRow; r <= startRow + 18; r++) {
    const stopMark = cells.get(`B${r}`) ?? '';
    if (stopMark.includes('调查员经历') || stopMark.includes('神话相关')) break;

    const statusStr = cells.get(`B${r}`) ?? '';
    const slotStr = cells.get(`D${r}`) ?? '';
    const carriedRaw = cells.get(`F${r}`) ?? '';
    if (carriedRaw && carriedRaw !== '0' && carriedRaw !== '背包') {
      const parsed = parseItemNameAndQty(carriedRaw);
      if (parsed.name) {
        const meta = inferInventoryCategoryAndLight(parsed.name);
        rawItems.push({
          id: makeInventoryId('inv'),
          name: parsed.name,
          qty: parsed.qty,
          category: meta.category,
          location: 'carried',
          concealed: statusStr === '隐藏',
          bodySlot: slotStr || undefined,
          quickCombat: meta.quickCombat,
          equipSlot: meta.equipSlot,
          armorValue: meta.armorValue,
          movPenalty: meta.movPenalty,
          lightSpec: meta.lightSpec,
          nvgSpec: meta.nvgSpec,
        });
      }
    }

    const packRaw = cells.get(`N${r}`) ?? '';
    if (packRaw && packRaw !== '0' && packRaw !== '背包') {
      const parsed = parseItemNameAndQty(packRaw);
      if (parsed.name) {
        const meta = inferInventoryCategoryAndLight(parsed.name);
        rawItems.push({
          id: makeInventoryId('inv'),
          name: parsed.name,
          qty: parsed.qty,
          category: meta.category,
          location: 'backpack',
          quickCombat: meta.quickCombat,
          equipSlot: meta.equipSlot,
          armorValue: meta.armorValue,
          movPenalty: meta.movPenalty,
          lightSpec: meta.lightSpec,
          nvgSpec: meta.nvgSpec,
        });
      }
    }
  }

  const { filtered, matchedWeaponNames } = dedupeInventoryAgainstWeapons(rawItems, weapons);
  return {
    template: 'classic',
    name,
    stats,
    skills,
    weapons,
    inventory: filtered,
    rawItemCount: rawItems.length,
    dedupedWeaponMatches: matchedWeaponNames,
  };
}

function parseV312Template(cells: SheetCellMap, fallbackName: string): ParsedXlsxCharacter {
  let itemStartRow = 50;
  let itemCol = 'B';
  for (const [ref, val] of cells.entries()) {
    if (val.includes('装备和物品') || val.includes('装备与物品')) {
      const m = ref.match(/^([A-Z]+)(\d+)$/);
      if (m) {
        itemCol = m[1];
        itemStartRow = parseInt(m[2], 10) + 1;
        break;
      }
    }
  }

  const rawItems: InventoryItem[] = [];
  for (let r = itemStartRow; r <= itemStartRow + 16; r++) {
    const val = (cells.get(`${itemCol}${r}`) ?? '').trim();
    if (!val || val === '0') continue;
    if (val === '资产' || val.includes('消费水平') || val.includes('重要线索')) break;
    const parsed = parseItemNameAndQty(val);
    if (!parsed.name) continue;
    const meta = inferInventoryCategoryAndLight(parsed.name);
    rawItems.push({
      id: makeInventoryId('inv'),
      name: parsed.name,
      qty: parsed.qty,
      category: meta.category,
      location: 'carried',
      quickCombat: meta.quickCombat,
      equipSlot: meta.equipSlot,
      armorValue: meta.armorValue,
      movPenalty: meta.movPenalty,
      lightSpec: meta.lightSpec,
      nvgSpec: meta.nvgSpec,
    });
  }

  let name = fallbackName;
  for (const [ref, val] of cells.entries()) {
    if (val === '姓名' || val === '调查员姓名') {
      const m = ref.match(/^([A-Z]+)(\d+)$/);
      if (m) {
        const rowNum = m[2];
        for (const candCol of ['E', 'F', 'G', 'H', 'I', 'C', 'D']) {
          const v = cells.get(`${candCol}${rowNum}`);
          if (v && v !== val && v.length <= 32) {
            name = v;
            break;
          }
        }
      }
      break;
    }
  }

  // 补全 v3.1.2 模板：按中英文标签扫描属性、技能与武器
  const stats: Partial<CharacterProfile['stats']> = {};
  const skills: Partial<Record<SkillKey, number>> = {};
  const weapons: WeaponProfile[] = [];

  const STAT_LABEL_MAP: Array<{ keys: string[]; field: keyof CharacterProfile['stats']; isText?: boolean }> = [
    { keys: ['力量', 'STR'], field: 'str' },
    { keys: ['体质', 'CON'], field: 'con' },
    { keys: ['体型', 'SIZ'], field: 'siz' },
    { keys: ['敏捷', 'DEX'], field: 'dex' },
    { keys: ['外貌', 'APP'], field: 'app' },
    { keys: ['智力', '灵感', 'INT'], field: 'int' },
    { keys: ['意志', 'POW'], field: 'pow' },
    { keys: ['教育', 'EDU'], field: 'edu' },
    { keys: ['移动', '移动力', 'MOV'], field: 'mov' },
    { keys: ['生命', '体力', 'HP', '最大生命'], field: 'maxHp' },
    { keys: ['理智', '理智值', 'SAN'], field: 'san' },
    { keys: ['幸运', 'LUCK'], field: 'luck' },
    { keys: ['护甲', '护甲值', 'ARMOR'], field: 'armor' },
    { keys: ['伤害加值', 'DB'], field: 'db', isText: true },
  ];

  // 按行分组便于同行向右查找数值
  const rowsMap = new Map<number, Array<{ col: number; val: string }>>();
  const colToNum = (colLetters: string) => {
    let n = 0;
    for (let i = 0; i < colLetters.length; i += 1) {
      n = n * 26 + (colLetters.charCodeAt(i) - 64);
    }
    return n;
  };
  for (const [ref, rawVal] of cells.entries()) {
    const m = ref.match(/^([A-Z]+)(\d+)$/);
    if (!m) continue;
    const val = rawVal.trim();
    if (!val) continue;
    const rowNum = parseInt(m[2], 10);
    const colNum = colToNum(m[1]);
    const arr = rowsMap.get(rowNum) ?? [];
    arr.push({ col: colNum, val });
    rowsMap.set(rowNum, arr);
  }

  for (const arr of rowsMap.values()) {
    arr.sort((a, b) => a.col - b.col);
    for (let i = 0; i < arr.length; i += 1) {
      const cell = arr[i];
      const cleanLabel = cell.val.replace(/[：:\s]/g, '').toUpperCase();

      // 1) 属性匹配：向右最多看 3 个非空格，取首个数字（或 DB 文本）
      for (const spec of STAT_LABEL_MAP) {
        if (spec.keys.some((k) => cleanLabel === k.toUpperCase())) {
          if (stats[spec.field] !== undefined) break;
          for (let j = i + 1; j < Math.min(arr.length, i + 4); j += 1) {
            if (arr[j].col - cell.col > 6) break;
            const candidate = arr[j].val.trim();
            if (spec.isText) {
              if (/^[+-]?\d+(d\d+)?$/i.test(candidate)) {
                (stats as Record<string, unknown>)[spec.field] = candidate;
                break;
              }
            } else {
              const num = parseInt(candidate, 10);
              if (!Number.isNaN(num) && num >= 0 && num <= 200) {
                (stats as Record<string, unknown>)[spec.field] = num;
                break;
              }
            }
          }
          break;
        }
      }

      // 2) 技能匹配：命中 CN_SKILL_TO_KEY 时向右取 1..99 数值
      const normalizedCn = cell.val.replace(/[（(].*?[）)]/g, '').replace(/[：:\s]/g, '');
      const skillKey = CN_SKILL_TO_KEY[normalizedCn];
      if (skillKey && skills[skillKey] === undefined) {
        for (let j = i + 1; j < Math.min(arr.length, i + 5); j += 1) {
          if (arr[j].col - cell.col > 8) break;
          const num = parseInt(arr[j].val.trim(), 10);
          if (!Number.isNaN(num) && num >= 1 && num <= 99) {
            skills[skillKey] = num;
            break;
          }
        }
      }

      // 3) 武器匹配：同行出现伤害骰表达式（如 1d10 / 2d6+db / 4d6）且左侧有武器名
      if (i > 0 && /^\d+d\d+(\s*[+-]\s*(\d+|db|半db))?$/i.test(cell.val.replace(/\s+/g, ''))) {
        const wName = arr[i - 1].val.trim();
        if (
          wName &&
          wName.length <= 24 &&
          !/^(伤害|武器|名称|射程|弹药|装弹|damage)$/i.test(wName) &&
          !weapons.some((w) => w.name === wName)
        ) {
          const isShotgun = /霰弹|猎枪|shotgun/i.test(wName);
          const isRifle = /步枪|狙击|卡宾|rifle/i.test(wName);
          const isHandgun = /手枪|左轮|冲锋|pistol|smg|9mm|\.45|\.38/i.test(wName);
          const category: WeaponCategory = isShotgun
            ? 'shotgun'
            : isRifle
            ? 'rifle'
            : isHandgun
            ? 'handgun'
            : 'melee_blunt';
          const wSkill: SkillKey = isShotgun
            ? 'firearms_shotgun'
            : isRifle
            ? 'firearms_rifle'
            : isHandgun
            ? 'firearms_handgun'
            : 'fighting_brawl';
          weapons.push({
            id: `v312_w_${weapons.length + 1}`,
            name: wName,
            category,
            skill: wSkill,
            impale: isShotgun || isRifle || isHandgun || /刀|匕首|剑|矛|斧/.test(wName),
            damage: cell.val.replace(/\s+/g, ''),
            baseRangeGrids: isRifle ? 20 : isShotgun ? 6 : isHandgun ? 10 : 1,
            maxAmmo: isShotgun ? 2 : isRifle ? 10 : isHandgun ? 8 : undefined,
          });
        }
      }
    }
  }

  const deduped = dedupeInventoryAgainstWeapons(rawItems, weapons);

  return {
    template: 'v312',
    name,
    stats,
    skills,
    weapons,
    inventory: deduped.filtered,
    rawItemCount: rawItems.length,
    dedupedWeaponMatches: deduped.matchedWeaponNames,
  };
}

/**
 * 浏览器端零依赖解析 CoC 7e .xlsx 人物卡（同时兼容 人物卡 与 v3.1.2 角色卡 两套模板）
 */
export async function parseXlsxCharacterCard(
  buffer: ArrayBuffer,
  fileName = '调查员'
): Promise<ParsedXlsxCharacter> {
  const zipMap = await readZipEntries(buffer);
  const decoder = new TextDecoder('utf-8');

  const wbBytes = zipMap.get('xl/workbook.xml');
  const relsBytes = zipMap.get('xl/_rels/workbook.xml.rels');
  if (!wbBytes || !relsBytes) {
    throw new Error('表格内容不完整或已损坏，无法识别为有效的 Excel 人物卡');
  }

  const ssBytes = zipMap.get('xl/sharedStrings.xml');
  const sharedStrings = ssBytes ? parseSharedStringsXml(decoder.decode(ssBytes)) : [];
  const sheets = resolveSheetTargets(decoder.decode(wbBytes), decoder.decode(relsBytes));

  const fallbackName =
    fileName
      .replace(/\.xlsx$/i, '')
      .replace(/\s*\(\d+\)\s*$/, '')
      .trim() || '新调查员';

  const classicSheet = sheets.find((s) => s.name === '人物卡');
  if (classicSheet) {
    const sBytes = zipMap.get(classicSheet.target);
    if (sBytes) {
      const cells = parseSheetCells(decoder.decode(sBytes), sharedStrings);
      return parseClassicTemplate(cells);
    }
  }

  const v312Sheet = sheets.find((s) => s.name === '角色卡');
  if (v312Sheet) {
    const sBytes = zipMap.get(v312Sheet.target);
    if (sBytes) {
      const cells = parseSheetCells(decoder.decode(sBytes), sharedStrings);
      return parseV312Template(cells, fallbackName);
    }
  }

  const first = sheets[0];
  if (first) {
    const sBytes = zipMap.get(first.target);
    if (sBytes) {
      const cells = parseSheetCells(decoder.decode(sBytes), sharedStrings);
      return parseV312Template(cells, fallbackName);
    }
  }

  throw new Error('未在表格中找到可识别的「人物卡」或「角色卡」工作表');
}

export function buildProfileFromParsedXlsx(parsed: ParsedXlsxCharacter): CharacterProfile {
  const s = parsed.stats;
  const con = s.con ?? 50;
  const siz = s.siz ?? 60;
  const dex = s.dex ?? 50;
  const pow = s.pow ?? 50;
  const maxHp = s.maxHp ?? Math.max(1, Math.floor((con + siz) / 10));
  const san = s.san ?? pow;

  return {
    id: `pc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: parsed.name || '新调查员',
    kind: 'pc',
    sizeGrids: 1,
    stats: {
      str: s.str ?? 50,
      con,
      siz,
      dex,
      app: s.app ?? 50,
      int: s.int ?? 60,
      pow,
      edu: s.edu ?? 60,
      mov: s.mov ?? 7,
      maxHp,
      san,
      luck: s.luck ?? 50,
      armor: s.armor ?? 0,
      db: s.db ?? '0',
    },
    vision: 'normal',
    skills: parsed.skills,
    weapons: parsed.weapons,
    inventory: parsed.inventory,
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
  };
}
