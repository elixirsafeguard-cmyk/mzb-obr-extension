import type { ConcealmentLevel, DiceRollResult, SuccessLevel } from '../types/rules';

export function randomInt(min: number, max: number): number {
  const range = max - min + 1;
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return min + (arr[0] % range);
  }
  return min + Math.floor(Math.random() * range);
}

export function rollDie(sides: number): number {
  return randomInt(1, Math.max(1, Math.floor(sides)));
}

export function clampDiceModifier(bonusDice: number, penaltyDice: number): -2 | -1 | 0 | 1 | 2 {
  const net = Math.trunc(bonusDice) - Math.trunc(penaltyDice);
  if (net >= 2) return 2;
  if (net === 1) return 1;
  if (net === -1) return -1;
  if (net <= -2) return -2;
  return 0;
}

export function evaluateSuccessLevel(total: number, target: number): SuccessLevel {
  const safeTarget = Math.max(1, Math.floor(target));
  if (total === 1) return 'critical';
  const fumbleThreshold = safeTarget < 50 ? 96 : 100;
  if (total >= fumbleThreshold) return 'fumble';
  if (total <= Math.floor(safeTarget / 5)) return 'extreme';
  if (total <= Math.floor(safeTarget / 2)) return 'hard';
  if (total <= safeTarget) return 'regular';
  return 'fail';
}

export function successLevelLabel(level: SuccessLevel): string {
  switch (level) {
    case 'critical':
      return '大成功';
    case 'extreme':
      return '极难成功';
    case 'hard':
      return '困难成功';
    case 'regular':
      return '常规成功';
    case 'fail':
      return '失败';
    case 'fumble':
      return '大失败';
  }
}

export function isSuccessLevel(level: SuccessLevel): boolean {
  return level === 'critical' || level === 'extreme' || level === 'hard' || level === 'regular';
}

export function meetsDifficulty(
  level: SuccessLevel,
  required: 'regular' | 'hard' | 'extreme'
): boolean {
  if (required === 'regular') return isSuccessLevel(level);
  if (required === 'hard') return level === 'critical' || level === 'extreme' || level === 'hard';
  return level === 'critical' || level === 'extreme';
}

export function rollConcealmentMiss(
  level: ConcealmentLevel,
  hasBlindFight = false
): { level: ConcealmentLevel; roll: number; missed: boolean; rerolledByBlindFight?: boolean } {
  if (level === 'none') {
    return { level, roll: 100, missed: false };
  }
  const threshold = level === 'total_50' ? 50 : 20;
  let roll = rollDie(100);
  let missed = roll <= threshold;
  let rerolledByBlindFight = false;

  if (missed && hasBlindFight) {
    const second = rollDie(100);
    rerolledByBlindFight = true;
    if (second > roll) {
      roll = second;
      missed = roll <= threshold;
    }
  }

  return { level, roll, missed, rerolledByBlindFight };
}

export interface RollCheckOptions {
  target: number;
  bonusDice?: number;
  penaltyDice?: number;
  concealment?: ConcealmentLevel;
  hasBlindFight?: boolean;
}

export function rollCoCCheck(options: RollCheckOptions): DiceRollResult {
  const rawTarget = Number.isFinite(options.target) ? options.target : 1;
  const target = Math.max(1, Math.min(100, Math.floor(rawTarget)));
  const netModifier = clampDiceModifier(options.bonusDice ?? 0, options.penaltyDice ?? 0);
  const units = randomInt(0, 9);
  const tensCount = 1 + Math.abs(netModifier);
  const tensCandidates: number[] = [];

  for (let i = 0; i < tensCount; i++) {
    tensCandidates.push(randomInt(0, 9));
  }

  const candidateTotals = tensCandidates.map((t) => {
    const val = t * 10 + units;
    return val === 0 ? 100 : val;
  });

  let chosenIdx = 0;
  for (let i = 1; i < candidateTotals.length; i++) {
    if (netModifier > 0 && candidateTotals[i] < candidateTotals[chosenIdx]) {
      chosenIdx = i;
    } else if (netModifier < 0 && candidateTotals[i] > candidateTotals[chosenIdx]) {
      chosenIdx = i;
    }
  }

  const total = candidateTotals[chosenIdx];
  const chosenTen = tensCandidates[chosenIdx];
  const level = evaluateSuccessLevel(total, target);

  let concealment: DiceRollResult['concealment'];
  if (options.concealment && options.concealment !== 'none' && isSuccessLevel(level)) {
    concealment = rollConcealmentMiss(options.concealment, options.hasBlindFight);
  }

  return {
    tensCandidates,
    chosenTen,
    units,
    total,
    target,
    netModifier,
    level,
    concealment,
  };
}

export interface FormulaRollResult {
  expression: string;
  total: number;
  breakdown: string;
}

/** 解析并投掷骰子表达式，如 "1d6+db", "4d6", "1d3+1", "2d6-1" */
export function rollDiceFormula(expression: string, db = '0'): FormulaRollResult {
  const normalized = expression
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/db/g, db.trim().toLowerCase() || '0')
    .replace(/\+\+/g, '+')
    .replace(/\+-/g, '-')
    .replace(/-\+/g, '-');

  const tokens = normalized.match(/[+-]?[^+-]+/g) ?? ['0'];
  let total = 0;
  const parts: string[] = [];

  for (const rawToken of tokens) {
    const sign = rawToken.startsWith('-') ? -1 : 1;
    const body = rawToken.replace(/^[+-]/, '');
    const diceMatch = body.match(/^(\d*)d(\d+)$/);

    if (diceMatch) {
      const count = diceMatch[1] ? Math.min(50, Math.max(1, parseInt(diceMatch[1], 10))) : 1;
      const sides = Math.min(1000, Math.max(1, parseInt(diceMatch[2], 10)));
      const rolls: number[] = [];
      let subtotal = 0;
      for (let i = 0; i < count; i++) {
        const r = rollDie(sides);
        rolls.push(r);
        subtotal += r;
      }
      total += sign * subtotal;
      parts.push(`${sign < 0 ? '-' : parts.length > 0 ? '+' : ''}[${rolls.join(',')}]`);
    } else {
      const num = parseInt(body, 10);
      if (!Number.isNaN(num)) {
        total += sign * num;
        parts.push(`${sign < 0 ? '-' : parts.length > 0 ? '+' : ''}${num}`);
      }
    }
  }

  return {
    expression,
    total: Math.max(0, total),
    breakdown: parts.join('') || '0',
  };
}

export function formatRollSummary(result: DiceRollResult): string {
  const modStr =
    result.netModifier > 0
      ? `+${result.netModifier} 奖励骰`
      : result.netModifier < 0
      ? `+${Math.abs(result.netModifier)} 惩罚骰`
      : '无修正';
  const tensStr = result.tensCandidates.map((t) => `${t}0`).join('/');
  let text = `出目 ${String(result.total).padStart(2, '0')} / 目标 ${result.target}（${modStr}，十位[${tensStr}] 个位${result.units}）=> 【${successLevelLabel(result.level)}】`;
  if (result.concealment) {
    const tag = result.concealment.level === 'total_50' ? '全隐蔽50%' : '普通隐蔽20%';
    const reroll = result.concealment.rerolledByBlindFight ? '(盲斗重投)' : '';
    text += ` | ${tag}失手检定 d100=${result.concealment.roll}${reroll} => ${result.concealment.missed ? '失手落空' : '穿透命中'}`;
  }
  return text;
}