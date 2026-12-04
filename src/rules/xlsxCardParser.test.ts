import { describe, expect, it } from 'vitest';
import { parseXlsxCharacterCard } from './xlsxCardParser';

/** 构造最小合法未压缩（method=0）ZIP 包用于零依赖 .xlsx 解析单测 */
function buildStoredZip(files: Record<string, string>): ArrayBuffer {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const dataBytes = enc.encode(content);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(8, 0, true); // stored
    lhv.setUint32(18, dataBytes.length, true);
    lhv.setUint32(22, dataBytes.length, true);
    lhv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint32(20, dataBytes.length, true);
    cdv.setUint32(24, dataBytes.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    localParts.push(lh, dataBytes);
    cdParts.push(cd);
    offset += lh.length + dataBytes.length;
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

  const totalLen = cdOffset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out.buffer;
}

describe('xlsxCardParser', () => {
  it('parses classic 人物卡 template including stats, weapons, conceal/slot & backpack items', async () => {
    const buf = buildStoredZip({
      'xl/workbook.xml':
        '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="人物卡" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml':
        '<sst><si><t>詹姆斯·汤马西</t></si><si><t>9mm 格洛克 17</t></si><si><t>手枪</t></si><si><t>1D10</t></si><si><t>隐藏</t></si><si><t>胯</t></si><si><t>显露</t></si><si><t>胸前</t></si><si><t>对讲机</t></si><si><t>三幅手铐</t></si><si><t>手电筒</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData>' +
        '<row r="3"><c r="E3" t="s"><v>0</v></c><c r="U3"><v>40</v></c><c r="AA3"><v>40</v></c><c r="AG3"><v>70</v></c></row>' +
        '<row r="10"><c r="E10"><v>12</v></c><c r="AF10"><v>7</v></c></row>' +
        '<row r="12"><c r="R12"><v>70</v></c></row>' +
        '<row r="54"><c r="G54" t="s"><v>1</v></c><c r="M54" t="s"><v>2</v></c><c r="W54" t="s"><v>3</v></c><c r="AG54"><v>17</v></c></row>' +
        '<row r="79"><c r="B79" t="s"><v>4</v></c><c r="D79" t="s"><v>5</v></c><c r="F79" t="s"><v>1</v></c><c r="N79" t="s"><v>9</v></c></row>' +
        '<row r="80"><c r="B80" t="s"><v>6</v></c><c r="D80" t="s"><v>7</v></c><c r="F80" t="s"><v>8</v></c><c r="N80" t="s"><v>10</v></c></row>' +
        '</sheetData></worksheet>',
    });

    const parsed = await parseXlsxCharacterCard(buf);
    expect(parsed.template).toBe('classic');
    expect(parsed.name).toBe('詹姆斯·汤马西');
    expect(parsed.stats.pow).toBe(70);
    expect(parsed.stats.maxHp).toBe(12);
    expect(parsed.weapons).toHaveLength(1);
    expect(parsed.weapons[0].maxAmmo).toBe(17);
    expect(parsed.dedupedWeaponMatches).toEqual(['9mm 格洛克 17']);
    expect(parsed.inventory.map((i) => `${i.name}x${i.qty}`)).toEqual([
      '手铐x3',
      '对讲机x1',
      '手电筒x1',
    ]);
    expect(parsed.inventory.find((i) => i.name === '手电筒')?.category).toBe('light');
  });

  it('parses v3.1.2 角色卡 template inventory section', async () => {
    const buf = buildStoredZip({
      'xl/workbook.xml':
        '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="角色卡" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData>' +
        '<row r="49"><c r="B49" t="inlineStr"><is><t>装备和物品</t></is></c></row>' +
        '<row r="50"><c r="B50" t="inlineStr"><is><t>绷带</t></is></c></row>' +
        '<row r="51"><c r="B51" t="inlineStr"><is><t>狗哨</t></is></c></row>' +
        '<row r="52"><c r="B52" t="inlineStr"><is><t>火柴</t></is></c></row>' +
        '<row r="60"><c r="B60" t="inlineStr"><is><t>资产</t></is></c></row>' +
        '</sheetData></worksheet>',
    });

    const parsed = await parseXlsxCharacterCard(buf, '比尔.xlsx');
    expect(parsed.template).toBe('v312');
    expect(parsed.name).toBe('比尔');
    expect(parsed.inventory.map((i) => i.name)).toEqual(['绷带', '狗哨', '火柴']);
    expect(parsed.inventory.find((i) => i.name === '火柴')?.lightSpec?.dimRadiusGrids).toBe(1);
  });
});
