import type { CombatLogEntry } from '../types/broadcast';

export type HighlightTone = 'dmg' | 'heal' | 'crit' | 'fumble' | 'status' | 'warn' | 'ok' | 'info';

export interface CompactHighlightChip {
  text: string;
  tone: HighlightTone;
}

export interface CompactLogSummary {
  /** 极简主标题（重要实体与动作清晰呈现） */
  headline: string;
  /** 最核心的高亮加粗结论标签（伤害、成功等级、附加状态、压力变化等） */
  chips: CompactHighlightChip[];
  /** 一行式精简结论（省略冗长套话，保留核心数值） */
  summaryLine: string;
  /** 完整原文是否包含更多可展开的细节 */
  hasExtraDetail: boolean;
}

function dedupeChips(chips: CompactHighlightChip[]): CompactHighlightChip[] {
  const seen = new Set<string>();
  const out: CompactHighlightChip[] = [];
  for (const c of chips) {
    const key = c.text.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out.slice(0, 5);
}

/** 清理日志里的冗余套话，提炼为精简可读短句 */
function stripVerboseFluff(raw: string): string {
  return raw
    .replace(/血条已同步[：:]\s*/g, '')
    .replace(/已自动施加/g, '附加')
    .replace(/命中自动附加/g, '附加')
    .replace(/\[极难\/大成功，若武器贯穿可按规则补满伤\]/g, '[极难/大成功]')
    .replace(/（命中无额外奖励骰）/g, '')
    .replace(/，攻方命中不加奖励骰/g, '')
    .replace(/（本轮累计移动[^）]*）/g, '')
    .replace(/（目标可用标准动作[^）]*）/g, '')
    .replace(/（可耗移动动作[^）]*）/g, '')
    .replace(/（走近[^）]*(?:可拾取|捡回)）/g, '')
    .replace(/（跨战斗永久收录图鉴）/g, '')
    .replace(/（动作音效已在执行时播报）/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 从任意战斗日志提炼“方案 C”极简结论与高亮加粗芯片（完全不修改原始广播数据） */
export function formatCompactLogEntry(entry: CombatLogEntry): CompactLogSummary {
  const title = (entry.title || '').trim();
  const detail = (entry.detail || '').trim();
  const fullText = `${title} ${detail}`;
  const chips: CompactHighlightChip[] = [];

  // 1. 成功等级芯片（最高优先级）
  if (entry.roll?.level === 'critical' || /大成功/.test(fullText)) {
    chips.push({ text: '大成功', tone: 'crit' });
  } else if (entry.roll?.level === 'fumble' || /大失败/.test(fullText)) {
    chips.push({ text: '大失败', tone: 'fumble' });
  } else if (entry.roll?.level === 'extreme' || /极难成功/.test(fullText)) {
    chips.push({ text: '极难', tone: 'crit' });
  } else if (entry.roll?.level === 'hard' || /困难成功/.test(fullText)) {
    chips.push({ text: '困难', tone: 'ok' });
  } else if (entry.roll?.level === 'regular') {
    chips.push({ text: '成功', tone: 'ok' });
  } else if (entry.roll?.level === 'fail') {
    chips.push({ text: '失败', tone: 'warn' });
  }

  // 2. 伤害 / 回血 / 压力关键数值芯片
  const dmgMatch =
    fullText.match(/实际掉血\s*(\d+)\s*点?/) ??
    fullText.match(/-\s*(\d+)\s*HP/i) ??
    fullText.match(/失去\s*(\d+)\s*HP/i) ??
    fullText.match(/造成\s*(\d+)\s*点(?:实伤|伤害)/);
  if (dmgMatch && Number(dmgMatch[1]) > 0) {
    chips.push({ text: `-${dmgMatch[1]} HP`, tone: 'dmg' });
  } else if (/实际掉血\s*0\b|-0\s*HP|伤害归零|未破防|护甲完全抵消/.test(fullText)) {
    chips.push({ text: '0伤(未破防)', tone: 'info' });
  }

  const healMatch =
    fullText.match(/恢复\s*(\d+)\s*点?\s*HP/i) ??
    fullText.match(/\+\s*(\d+)\s*HP/i);
  if (healMatch && Number(healMatch[1]) > 0) {
    chips.push({ text: `+${healMatch[1]} HP`, tone: 'heal' });
  }

  const stressAddMatch = fullText.match(/(?:实加|压力)\s*\+\s*(\d+)/);
  if (stressAddMatch && Number(stressAddMatch[1]) > 0) {
    chips.push({ text: `+${stressAddMatch[1]} 压力`, tone: 'warn' });
  }
  const stressSubMatch = fullText.match(/(?:压力|减压)\s*-\s*(\d+)/);
  if (stressSubMatch && Number(stressSubMatch[1]) > 0) {
    chips.push({ text: `-${stressSubMatch[1]} 压力`, tone: 'heal' });
  }

  // 3. 命中 / 落空 / 伤势迷雾 / 濒死关键标签
  if (/HP\s*归零|进入【濒死】|重伤濒死/.test(fullText)) {
    chips.push({ text: '濒死!', tone: 'fumble' });
  } else if (/触发重伤|重伤检定失败/.test(fullText)) {
    chips.push({ text: '重伤', tone: 'dmg' });
  }
  const fogMatch = fullText.match(/伤势(?:变为|恢复至)?「([^」]+)」/);
  if (fogMatch) {
    chips.push({ text: fogMatch[1], tone: fogMatch[1] === '完好' ? 'heal' : 'dmg' });
  }
  if (/闪避成功|落空|未命中|50%\s*失手/.test(fullText) && !dmgMatch) {
    chips.push({ text: '未命中', tone: 'info' });
  }

  // 4. 关键状态变化（最多取 2 个）
  const statusRegex =
    /【(俯卧|出血|动脉出血|晕眩|目盲|耳聋|目眩|纠缠|擒抱|压制|无助|着火|虚化|隐形|飞行|措手不及|破绽|战栗|恐惧|恐慌|压制中|中毒|麻痹|疲乏|力竭|反胃|恶心)】/g;
  const statusHits: string[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = statusRegex.exec(fullText)) !== null) {
    if (!statusHits.includes(sm[1])) {
      statusHits.push(sm[1]);
    }
    if (statusHits.length >= 2) break;
  }
  for (const st of statusHits) {
    const isClear = new RegExp(`(?:解除|移除|摘除|破除)[^。；｜]*【${st}`).test(fullText);
    chips.push({
      text: isClear ? `解${st}` : st,
      tone: isClear ? 'heal' : 'status',
    });
  }

  // 5. 生成极简主标题与单行摘要
  const cleanTitle = title.replace(/^\[第\d+轮\]\s*/, '');
  const cleanDetail = stripVerboseFluff(detail);

  // 如果是多段（按分号/竖线/换行切分），极简默认只留首句关键信息
  const segments = cleanDetail
    .split(/[；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let summaryLine = '';
  if (segments.length > 0) {
    const first = segments[0];
    summaryLine = first.length > 56 ? `${first.slice(0, 54)}…` : first;
    if (segments.length > 1) {
      summaryLine = `${summaryLine}（共 ${segments.length} 项）`;
    }
  }

  const hasExtraDetail =
    detail.length > 0 &&
    (detail.length > 52 || segments.length > 1 || detail !== summaryLine);

  return {
    headline: cleanTitle || title,
    chips: dedupeChips(chips),
    summaryLine,
    hasExtraDetail,
  };
}

/** 提炼弹窗多行结算结果（如 OpposedCombatModal / MonsterAbilityModal）的关键结论与折叠详情 */
export function partitionModalResultLines(lines: string[]): {
  primaryLines: string[];
  detailLines: string[];
} {
  if (lines.length <= 2) {
    return { primaryLines: lines.map((l) => stripVerboseFluff(l)), detailLines: [] };
  }
  const primary: string[] = [];
  const rest: string[] = [];

  const isRedundantOrBookkeeping = (line: string): boolean => {
    // 顶部横幅已展示胜负结论，「判定：...」放进明细防重复
    if (/^判定[：:]/.test(line)) return true;
    // 动作槽与单次增益消耗记账放进明细（但若导致陷入措手不及则提炼保留）
    if (/^已消耗【/.test(line) && !/陷入【措手不及】/.test(line)) return true;
    if (/^仇恨锁定攻击已结算/.test(line)) return true;
    return false;
  };

  const isKeyOutcomeLine = (line: string): boolean =>
    /攻方【|守方【|命中|受损|掉血|实扣|实伤|-\d+\s*HP|伤害|伤势|濒死|重伤|附加|陷入|解除|击退|推开|穿过|火海|破除|挣脱|压力|过载|复活|倒带|落空|未命中|失手|闪避|反击|枪反|打断|夺械|缴获|击落|击飞|撞入|推入|刹车/.test(
      line
    );

  for (const l of lines) {
    if (isRedundantOrBookkeeping(l)) {
      rest.push(l);
      continue;
    }
    if (primary.length < 6 && isKeyOutcomeLine(l)) {
      if (/^已消耗【.*陷入【措手不及】/.test(l)) {
        const nameMatch = l.match(/^已消耗【([^】]+)】/);
        primary.push(
          nameMatch ? `【${nameMatch[1]}】反应失败或耗尽，陷入【措手不及】` : stripVerboseFluff(l)
        );
        rest.push(l);
      } else {
        primary.push(stripVerboseFluff(l));
      }
    } else {
      rest.push(l);
    }
  }
  if (primary.length === 0) {
    primary.push(stripVerboseFluff(lines[0]));
    return { primaryLines: primary, detailLines: lines.slice(1) };
  }
  return { primaryLines: primary, detailLines: rest };
}
