import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyRoster, createEmptySceneCombat } from '../src/rules/constants';
import { isUnarmedWeaponProfile } from '../src/rules/handEquipment';
import { parseXlsxCharacterCard } from '../src/rules/xlsxCardParser';
import type { CharacterProfile, SceneCombatMetadata } from '../src/types/metadata';

const notifyMock = vi.fn(async () => {});
const setRoomMetaMock = vi.fn(async () => {});
const setSceneMetaMock = vi.fn(async () => {});

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: {
    notification: { show: (...args: unknown[]) => notifyMock(...args) },
    room: { setMetadata: (...args: unknown[]) => setRoomMetaMock(...args) },
    scene: { setMetadata: (...args: unknown[]) => setSceneMetaMock(...args) },
    player: { getRole: async () => 'GM' },
  },
}));

import {
  METADATA_HARD_LIMIT_BYTES,
  METADATA_WARN_BYTES,
  dehydrateRosterForStorage,
  encodeRosterForStorage,
  extractRoomRoster,
  measureBytes,
  measureRosterStorageBytes,
  pruneSceneCombatForSizeLimit,
  writeRoomRoster,
  writeSceneCombat,
} from '../src/obr/storage';
import { META_KEYS } from '../src/types/metadata';

/** 构造真实 Excel 同款 DEFLATE (method=8) 压缩的 .xlsx ZIP 二进制包 */
function buildDeflatedXlsx(files: Record<string, string>): ArrayBuffer {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const rawBytes = enc.encode(content);
    const compBytes = new Uint8Array(deflateRawSync(rawBytes));

    const lh = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(8, 8, true); // DEFLATE
    lhv.setUint32(18, compBytes.length, true);
    lhv.setUint32(22, rawBytes.length, true);
    lhv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(10, 8, true); // DEFLATE
    cdv.setUint32(20, compBytes.length, true);
    cdv.setUint32(24, rawBytes.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    localParts.push(lh, compBytes);
    cdParts.push(cd);
    offset += lh.length + compBytes.length;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, cdParts.length, true);
  ev.setUint16(10, cdParts.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const out = new Uint8Array(cdOffset + cdSize + eocd.length);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out.buffer;
}

function makeHighEntropyString(len: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let seed = 0x13579bdf;
  let out = '';
  for (let i = 0; i < len; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    out += alphabet[(seed >>> 20) & 63];
  }
  return out;
}

function makeDummyChar(id: string, padLen = 0, highEntropy = false): CharacterProfile {
  return {
    id,
    name: `调查员_${id}`,
    kind: 'pc',
    sizeGrids: 1,
    vision: 'normal',
    stats: {
      str: 60,
      con: 60,
      siz: 60,
      dex: 65,
      app: 50,
      int: 65,
      pow: 60,
      edu: 70,
      mov: 8,
      maxHp: 12,
      san: 60,
      luck: 55,
      armor: 0,
      db: '0',
    },
    skills: {
      firearms_handgun: 70,
      dodge: 50,
      spot_hidden: 65,
    },
    weapons: [
      {
        id: `w_${id}`,
        name: '左轮手枪',
        category: 'handgun',
        skill: 'firearms_handgun',
        damage: '1d10',
        baseRangeGrids: 6,
        maxAmmo: 6,
        impale: true,
      },
    ],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
    notes: highEntropy ? makeHighEntropyString(padLen) : 'x'.repeat(padLen),
  };
}

describe('Blindspot #7: .xlsx deflated import & 16KB storage limit stress tests', () => {
  it('inflates real DEFLATE-compressed .xlsx binary and rejects corrupted non-ZIP files cleanly', async () => {
    const buf = buildDeflatedXlsx({
      'xl/workbook.xml':
        '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="人物卡" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml':
        '<sst><si><t>测试调查员Z</t></si><si><t>.38左轮手枪</t></si><si><t>手枪</t></si><si><t>1d10</t></si><si><t>强光手电</t></si><si><t>干粉灭火器</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData>' +
        '<row r="3"><c r="E3" t="s"><v>0</v></c><c r="U3"><v>55</v></c><c r="AA3"><v>65</v></c><c r="AG3"><v>75</v></c></row>' +
        '<row r="10"><c r="E10"><v>13</v></c><c r="AF10"><v>8</v></c></row>' +
        '<row r="12"><c r="R12"><v>75</v></c></row>' +
        '<row r="54"><c r="G54" t="s"><v>1</v></c><c r="M54" t="s"><v>2</v></c><c r="W54" t="s"><v>3</v></c><c r="AG54"><v>6</v></c></row>' +
        '<row r="79"><c r="F79" t="s"><v>4</v></c><c r="N79" t="s"><v>5</v></c></row>' +
        '</sheetData></worksheet>',
    });

    const parsed = await parseXlsxCharacterCard(buf, '测试调查员Z.xlsx');
    expect(parsed.template).toBe('classic');
    expect(parsed.name).toBe('测试调查员Z');
    expect(parsed.stats.maxHp).toBe(13);
    expect(parsed.stats.pow).toBe(75);
    expect(parsed.weapons).toHaveLength(1);
    expect(parsed.weapons[0].maxAmmo).toBe(6);
    expect(parsed.inventory.some((i) => i.name.includes('手电') && i.category === 'light')).toBe(true);
    expect(parsed.inventory.some((i) => i.name.includes('灭火器'))).toBe(true);

    const bogus = new TextEncoder().encode('not-a-zip-file').buffer;
    await expect(parseXlsxCharacterCard(bogus, 'broken.xlsx')).rejects.toThrow('有效的 Excel');
  });

  it('warns above 14KB and hard-blocks above 15.5KB in writeRoomRoster', async () => {
    notifyMock.mockClear();
    setRoomMetaMock.mockClear();

    // 构造经编码后约 14.5 KB 高熵名册：应触发 WARNING 通知并正常落盘
    const warnRoster = createEmptyRoster();
    warnRoster.characters.c1 = makeDummyChar('c1', 14200, true);
    const warnStoredBytes = measureRosterStorageBytes(warnRoster);
    expect(warnStoredBytes).toBeGreaterThan(METADATA_WARN_BYTES);
    expect(warnStoredBytes).toBeLessThan(METADATA_HARD_LIMIT_BYTES);

    const written = await writeRoomRoster(warnRoster);
    expect(written).toBe(warnStoredBytes);
    expect(setRoomMetaMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith(expect.stringContaining('接近 16 KB 上限'), 'WARNING');

    // 构造经编码后超过 15.5 KB 高熵名册：应触发 ERROR 通知并抛出拒绝写入，绝不炸房
    notifyMock.mockClear();
    setRoomMetaMock.mockClear();
    const overRoster = createEmptyRoster();
    overRoster.characters.c1 = makeDummyChar('c1', 16500, true);
    expect(measureRosterStorageBytes(overRoster)).toBeGreaterThan(METADATA_HARD_LIMIT_BYTES);

    await expect(writeRoomRoster(overRoster)).rejects.toThrow('exceeds safe limit');
    expect(setRoomMetaMock).not.toHaveBeenCalled();
    expect(notifyMock).toHaveBeenCalledWith(expect.stringContaining('超过安全上限'), 'ERROR');
  });

  it('prunes bloated 20KB+ combat aggro logs and completed wizard snapshots cleanly below 14KB while keeping active cursor events', async () => {
    setSceneMetaMock.mockClear();
    const base = createEmptySceneCombat();
    const events = Array.from({ length: 180 }, (_, idx) => ({
      id: `ev_${idx}`,
      ts: 1000 + idx * 10,
      round: Math.floor(idx / 10) + 1,
      actorTokenId: `pc_${idx % 4}`,
      actorName: `测试特工_${idx % 4}`,
      targetTokenId: 'boss_1',
      targetName: '锈钟典狱长',
      kind: 'damage' as const,
      amount: 5,
      summary: `第${idx}次火力压制与重创命中记录_${'A'.repeat(40)}`,
    }));

    const bloated: SceneCombatMetadata = {
      ...base,
      active: true,
      round: 18,
      aggroCursorByMonster: { boss_1: 1000 + 165 * 10 }, // 仅最后 15 条在活跃窗口内
      aggroEvents: events,
      surpriseSetup: {
        active: false,
        ambusherTokenIds: ['boss_1'],
        benchmarkMode: 'lowest_stealth',
        fixedDifficulty: 'regular',
        envMode: 'normal',
        ambushBonusDice: 0,
        ambushPenaltyDice: 0,
        bothFailCancelsAmbush: true,
        defenderRolls: {},
      },
    };

    expect(measureBytes(bloated)).toBeGreaterThan(20 * 1024);

    const pruned = pruneSceneCombatForSizeLimit(bloated, METADATA_WARN_BYTES);
    expect(measureBytes(pruned)).toBeLessThanOrEqual(METADATA_WARN_BYTES);
    expect(pruned.surpriseSetup).toBeUndefined();
    // 活跃怪物游标之后的新仇恨事件被完整保留
    expect((pruned.aggroEvents ?? []).every((ev) => ev.ts >= 1000 + 165 * 10)).toBe(true);
    expect(pruned.aggroEvents?.length).toBe(15);

    const writtenBytes = await writeSceneCombat(bloated);
    expect(writtenBytes).toBeLessThanOrEqual(METADATA_WARN_BYTES);
    expect(setSceneMetaMock).toHaveBeenCalledTimes(1);
  });

  it('keeps natural animal bite attacks distinct from generic unarmed fallback', () => {
    expect(
      isUnarmedWeaponProfile({ id: 'w_bite', name: '撕咬', category: 'unarmed' })
    ).toBe(false);
    expect(
      isUnarmedWeaponProfile({ id: 'w_claw', name: '利爪扑击', category: 'unarmed' })
    ).toBe(false);
    expect(
      isUnarmedWeaponProfile({ id: 'w_brawl', name: '徒手格斗', category: 'unarmed' })
    ).toBe(true);
  });

  it('dehydrates default roster fields significantly and restores 100% lossless profiles via extractRoomRoster', () => {
    const r = createEmptyRoster();
    for (let i = 0; i < 8; i++) {
      r.characters[`npc_${i}`] = {
        ...makeDummyChar(`npc_${i}`),
        kind: 'npc',
        stats: {
          ...makeDummyChar(`npc_${i}`).stats,
          app: 0,
          edu: 0,
          san: 0,
          luck: 0,
          armor: 2,
          db: '0',
        },
        voiceType: 'none',
        hasRedCircle: false,
        scFormula: '',
        turnsPerRound: 1,
      };
    }
    const rawBytes = measureBytes(r);
    const dehydrated = dehydrateRosterForStorage(r);
    const compactBytes = measureBytes(dehydrated);
    expect(compactBytes).toBeLessThan(rawBytes * 0.8);

    const restored = extractRoomRoster({ [META_KEYS.ROOM_ROSTER]: dehydrated });
    expect(Object.keys(restored.characters)).toHaveLength(8);
    expect(restored.characters.npc_0.stats.armor).toBe(2);
    expect(restored.characters.npc_0.stats.db).toBe('0');
    expect(restored.characters.npc_0.feats).toEqual([]);
    expect(restored.characters.npc_0.bonds).toEqual([]);
    expect(restored.characters.npc_0.damocles).toBe('inactive');
  });

  it('compresses 18-character Chinese roster via v2 deflate-b64 below 45% and restores 100% lossless', () => {
    const r = createEmptyRoster();
    for (let i = 0; i < 18; i += 1) {
      const base = makeDummyChar(`unit_${i}`);
      r.characters[`unit_${i}`] = {
        ...base,
        name: `第一战测试单位_${i}`,
        kind: i < 8 ? 'pc' : 'npc',
        hasRedCircle: i >= 8,
        scFormula: i === 8 ? '1/1d6' : '',
        intel:
          i >= 8
            ? {
                domains: ['occult', 'mechanical'],
                rarity: i === 8 ? 'rare' : 'common',
                surfaceAggro: '盯持同频道具与靠近3F短波收音机者',
                aggroDetail: '同场最多三件活化道具，轮换功率过载与死屏凝视',
                sensesDetail: '浮空无视困难地形，50%跳帧失手率，措手不及可破重影',
                redCircleDetail: '红圈目标额外承受压力冲击，无助态可发动致命一击',
                customEntries: [
                  {
                    id: `e_${i}_1`,
                    category: 'defense_hp',
                    hintTitle: 'VHS帧回滚再生',
                    content: '回合初直接倒带回满血量，需控住致命一击或3F调频打断',
                  },
                ],
              }
            : undefined,
      };
    }
    const rawBytes = measureBytes(r);
    const v1Bytes = measureBytes(dehydrateRosterForStorage(r));
    const encoded = encodeRosterForStorage(r);
    const v2Bytes = measureBytes(encoded);

    expect(rawBytes).toBeGreaterThan(12000);
    expect(encoded.version).toBe(2);
    expect(v2Bytes).toBeLessThan(v1Bytes * 0.45);

    const restored = extractRoomRoster({ [META_KEYS.ROOM_ROSTER]: encoded });
    expect(Object.keys(restored.characters)).toHaveLength(18);
    expect(restored.characters.unit_8.name).toBe('第一战测试单位_8');
    expect(restored.characters.unit_8.scFormula).toBe('1/1d6');
    expect(restored.characters.unit_8.intel?.customEntries?.[0]?.hintTitle).toBe('VHS帧回滚再生');
    expect(restored.characters.unit_0.kind).toBe('pc');
  });
});
