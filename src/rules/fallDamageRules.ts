import { rollDiceFormula } from './diceEngine';

export interface Pf1eFallInput {
  /** 坠落高度（英尺，1 层 = 10 尺，2 层 = 20 尺，3 层 = 30 尺） */
  heightFeet: number;
  /** 主动跳落（PF1e：首 10 尺不造成致命伤，若再过受身检定可再减 10 尺） */
  deliberateJump?: boolean;
  /** 是否通过跳跃 / DEX 受身检定（PF1e Acrobatics DC 15：等效少摔 10 尺） */
  acrobaticsPassed?: boolean;
  /** 落点是否为柔软缓冲物（PF1e 缓冲规则：如蹦床/水池/深雪，前 20 尺免伤，超出部分伤害减半） */
  cushionedLanding?: boolean;
}

export interface Pf1eFallPlan {
  rawHeightFeet: number;
  effectiveHeightFeet: number;
  diceCount: number;
  damageExpr: string;
  halfFinalDamage: boolean;
  reductionReasons: string[];
}

export interface Pf1eFallResolution {
  plan: Pf1eFallPlan;
  rawRollTotal: number;
  rollBreakdown: string;
  finalDamage: number;
  inflictProne: boolean;
}

/**
 * PF1e 标准坠落伤害计算（每 10 尺 1d6，上限 20d6）：
 * - 主动跳落：直接减 10 尺；
 * - 受身检定（跳跃/DEX）成功：再减 10 尺；
 * - 柔软缓冲物（蹦床/水池/软垫）：减 20 尺，且剩余高度伤害减半（向下取整）；
 * - 最终造成 >= 1 点伤害时落地附带【俯卧】，0 伤则稳稳着陆不倒地。
 */
export function computePf1eFallPlan(input: Pf1eFallInput): Pf1eFallPlan {
  const safeHeight = Number.isFinite(input.heightFeet) ? input.heightFeet : 0;
  const rawHeightFeet = Math.max(0, Math.round(safeHeight));
  let eff = rawHeightFeet;
  const reasons: string[] = [];

  if (input.deliberateJump && eff > 0) {
    eff = Math.max(0, eff - 10);
    reasons.push('主动跳落(-10尺)');
  }
  if (input.acrobaticsPassed && eff > 0) {
    eff = Math.max(0, eff - 10);
    reasons.push('受身检定成功(-10尺)');
  }
  let halfFinalDamage = false;
  if (input.cushionedLanding && eff > 0) {
    eff = Math.max(0, eff - 20);
    halfFinalDamage = true;
    reasons.push('缓冲落点(-20尺且余伤减半)');
  }

  const diceCount = Math.min(20, Math.floor(eff / 10));
  return {
    rawHeightFeet,
    effectiveHeightFeet: eff,
    diceCount,
    damageExpr: diceCount > 0 ? `${diceCount}d6` : '0',
    halfFinalDamage,
    reductionReasons: reasons,
  };
}

export function resolvePf1eFallDamage(
  input: Pf1eFallInput,
  rollFn: (expr: string) => { total: number; breakdown: string } = (expr) => {
    const r = rollDiceFormula(expr);
    return { total: r.total, breakdown: r.breakdown };
  }
): Pf1eFallResolution {
  const plan = computePf1eFallPlan(input);
  if (plan.diceCount <= 0) {
    return {
      plan,
      rawRollTotal: 0,
      rollBreakdown: '0',
      finalDamage: 0,
      inflictProne: false,
    };
  }

  const rolled = rollFn(plan.damageExpr);
  const finalDamage = plan.halfFinalDamage
    ? Math.floor(rolled.total / 2)
    : Math.max(0, rolled.total);

  return {
    plan,
    rawRollTotal: rolled.total,
    rollBreakdown: rolled.breakdown,
    finalDamage,
    inflictProne: finalDamage > 0,
  };
}
