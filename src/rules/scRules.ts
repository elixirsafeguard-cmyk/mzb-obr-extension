import type {
  CharacterProfile,
  OpeningScPcRoll,
  OpeningScSession,
} from '../types/metadata';
import { rollDiceFormula, rollDie } from './diceEngine';

export interface ParsedScFormula {
  raw: string;
  successExpr: string;
  failExpr: string;
  maxFailLoss: number;
}

/** 判定敌人是否拥有红圈锁定与仇恨切换机制（与二遇免 SC 解耦） */
export function hasRedCircleMechanism(profile?: CharacterProfile): boolean {
  if (!profile) return false;
  if (typeof profile.hasRedCircle === 'boolean') return profile.hasRedCircle;
  if (profile.kind !== 'npc') return false;
  // 兼容旧房间存档：显式配置了 SC、多动首领、神话领域或带红圈情报条目默认开启
  return Boolean(
    profile.scFormula?.trim() ||
      (profile.turnsPerRound ?? 1) >= 2 ||
      profile.intel?.domains?.includes('mythos') ||
      profile.intel?.redCircleDetail?.trim()
  );
}

/** 读取敌人有效 SC 表达式（兼容旧存档中未写入 scFormula 的预设锈钟典狱长） */
export function getEffectiveScFormula(profile?: CharacterProfile): string {
  if (!profile || profile.kind !== 'npc') return '';
  if (typeof profile.scFormula === 'string') return profile.scFormula.trim();
  if (profile.id === 'npc_rust_warden') return '1/1d10';
  return '';
}

/** 计算简单骰子表达式的最大可能值（如 1d10 -> 10, 2d6+1 -> 13, 0 -> 0） */
export function evaluateDiceExprMax(expr: string): number {
  const cleaned = expr.replace(/\s+/g, '').toLowerCase();
  if (!cleaned || cleaned === '0') return 0;
  const tokens = cleaned.match(/[+-]?[^+-]+/g);
  if (!tokens) return 0;
  let total = 0;
  for (const tok of tokens) {
    const sign = tok.startsWith('-') ? -1 : 1;
    const body = tok.replace(/^[+-]/, '');
    const dm = body.match(/^(\d*)d(\d+)$/);
    if (dm) {
      const cnt = dm[1] ? parseInt(dm[1], 10) : 1;
      const sides = parseInt(dm[2], 10);
      total += sign * cnt * sides;
    } else if (/^\d+$/.test(body)) {
      total += sign * parseInt(body, 10);
    }
  }
  return Math.max(0, total);
}

/** 解析 SC 表达式（支持 0/1d6、1/1d10、1d3/1d10+1 或全角斜杠） */
export function parseScFormula(formula?: string): ParsedScFormula | null {
  const raw = (formula ?? '').trim().replace(/／/g, '/');
  if (!raw) return null;
  const parts = raw.split('/').map((s) => s.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const maxFailLoss = evaluateDiceExprMax(parts[1]);
  return {
    raw: `${parts[0]}/${parts[1]}`,
    successExpr: parts[0],
    failExpr: parts[1],
    maxFailLoss,
  };
}

function rollSimpleLossExpr(expr: string): { total: number; detail: string } {
  const cleaned = expr.replace(/\s+/g, '').toLowerCase();
  if (!cleaned || cleaned === '0') return { total: 0, detail: '0' };
  if (/^\d+$/.test(cleaned)) {
    const n = parseInt(cleaned, 10);
    return { total: n, detail: String(n) };
  }
  const r = rollDiceFormula(cleaned);
  return { total: Math.max(0, r.total), detail: `${cleaned}=${r.total}` };
}

/**
 * 按《孟子的战斗轮规则 1.0》第七章 + CoC 7e 累计上限结算单名调查员开局 SC：
 * - 成功：按成功项扣 SAN（受同类累计上限封顶），初始压力 = 0
 * - 失败：按失败项掷骰扣 SAN（受同类累计上限封顶），初始压力 = 实扣 SAN * 2
 * - 大失败：扣失败项满额 SAN（受同类累计上限封顶），初始压力 = 实扣 SAN * 2
 * - 剩余实际 SAN 直接作为本场战斗的压力上限 stressMax
 */
export function rollOpeningScForPc(params: {
  tokenId: string;
  charId: string;
  currentSan: number;
  formula: string;
  priorSpeciesLost?: number;
  fixedRollTotal?: number;
  fixedLossValue?: number;
}): OpeningScPcRoll {
  const sanBefore = Math.max(0, Math.floor(params.currentSan));
  const parsed = parseScFormula(params.formula);
  const speciesMaxLoss = parsed?.maxFailLoss ?? 0;
  const priorLost = Math.max(0, Math.floor(params.priorSpeciesLost ?? 0));
  const remainingCap = parsed ? Math.max(0, speciesMaxLoss - priorLost) : 0;

  if (!parsed || (speciesMaxLoss > 0 && remainingCap <= 0)) {
    return {
      tokenId: params.tokenId,
      charId: params.charId,
      currentSanBefore: sanBefore,
      rollTotal: 0,
      outcome: 'immune',
      rawLoss: 0,
      actualSanLoss: 0,
      sanAfter: sanBefore,
      initialStress: 0,
      stressMaxAfter: Math.max(1, sanBefore),
      cappedBySpeciesMax: Boolean(parsed && speciesMaxLoss > 0),
      priorSpeciesLost: priorLost,
      speciesMaxLoss,
      summary: parsed
        ? `对该生物已累计失 SAN ${priorLost}/${speciesMaxLoss}（达上限免 SC）`
        : '无 SC 表达式，免检定',
    };
  }

  const rollTotal =
    typeof params.fixedRollTotal === 'number'
      ? Math.max(1, Math.min(100, Math.floor(params.fixedRollTotal)))
      : rollDie(100);

  const isCritical = rollTotal === 1;
  const isFumble = sanBefore < 50 ? rollTotal >= 96 : rollTotal === 100;
  const passed = !isFumble && (isCritical || rollTotal <= sanBefore);

  let outcome: OpeningScPcRoll['outcome'];
  let rawLoss = 0;
  let lossDetail = '0';

  if (isFumble) {
    outcome = 'fumble';
    rawLoss = speciesMaxLoss;
    lossDetail = `满额${speciesMaxLoss}`;
  } else if (passed) {
    outcome = isCritical ? 'critical' : 'success';
    if (typeof params.fixedLossValue === 'number') {
      rawLoss = Math.max(0, Math.floor(params.fixedLossValue));
      lossDetail = String(rawLoss);
    } else {
      const r = rollSimpleLossExpr(parsed.successExpr);
      rawLoss = r.total;
      lossDetail = r.detail;
    }
  } else {
    outcome = 'fail';
    if (typeof params.fixedLossValue === 'number') {
      rawLoss = Math.max(0, Math.floor(params.fixedLossValue));
      lossDetail = String(rawLoss);
    } else {
      const r = rollSimpleLossExpr(parsed.failExpr);
      rawLoss = r.total;
      lossDetail = r.detail;
    }
  }

  const cappedLoss = Math.min(rawLoss, remainingCap);
  const actualSanLoss = Math.min(sanBefore, cappedLoss);
  const cappedBySpeciesMax = rawLoss > remainingCap;
  const sanAfter = Math.max(0, sanBefore - actualSanLoss);
  const stressMaxAfter = Math.max(1, sanAfter);
  const initialStress = passed ? 0 : actualSanLoss * 2;

  const outcomeLabel =
    outcome === 'critical'
      ? '大成功'
      : outcome === 'success'
      ? '成功'
      : outcome === 'fumble'
      ? '大失败'
      : '失败';
  const capNote = cappedBySpeciesMax
    ? `（受同类上限封顶 ${rawLoss}→${actualSanLoss}）`
    : '';
  const summary = `d100=${String(rollTotal).padStart(2, '0')}/${sanBefore} [${outcomeLabel}]｜扣 SAN -${actualSanLoss} (${lossDetail}${capNote}) → 余 ${sanAfter}｜初始压力 +${initialStress}/${stressMaxAfter}`;

  return {
    tokenId: params.tokenId,
    charId: params.charId,
    currentSanBefore: sanBefore,
    rollTotal,
    outcome,
    rawLoss,
    actualSanLoss,
    sanAfter,
    initialStress,
    stressMaxAfter,
    cappedBySpeciesMax,
    priorSpeciesLost: priorLost,
    speciesMaxLoss,
    summary,
  };
}

export interface ScSourceCandidate {
  charId: string;
  name: string;
  scFormula: string;
  maxFailLoss: number;
  turnsPerRound: number;
}

export function pickPrimaryScSource(
  candidates: ScSourceCandidate[]
): ScSourceCandidate | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    if (b.maxFailLoss !== a.maxFailLoss) return b.maxFailLoss - a.maxFailLoss;
    return b.turnsPerRound - a.turnsPerRound;
  });
  return sorted[0];
}

export function createInitialOpeningScSession(params: {
  source: ScSourceCandidate;
  nextRound: 0 | 1;
  surprisedTokenIds?: string[];
  firstActiveIdx?: number;
  surpriseSummary?: string;
}): OpeningScSession {
  return {
    active: true,
    nextRound: params.nextRound,
    sourceCharId: params.source.charId,
    sourceName: params.source.name,
    scFormula: params.source.scFormula,
    surprisedTokenIds: params.surprisedTokenIds,
    firstActiveIdx: params.firstActiveIdx,
    surpriseSummary: params.surpriseSummary,
    skippedPcTokenIds: [],
    pcRolls: {},
  };
}
