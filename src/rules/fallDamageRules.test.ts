import { describe, expect, it } from 'vitest';
import { computePf1eFallPlan, resolvePf1eFallDamage } from './fallDamageRules';

describe('PF1e 坠落伤害计算引擎', () => {
  it('按 10 尺 = 1d6 计算 1/2/3 层坠落伤害，受身检定减 1d6，0 伤不俯卧', () => {
    const p1 = computePf1eFallPlan({ heightFeet: 10 });
    expect(p1.damageExpr).toBe('1d6');

    const p2 = computePf1eFallPlan({ heightFeet: 20, acrobaticsPassed: true });
    expect(p2.damageExpr).toBe('1d6');

    const safe1 = resolvePf1eFallDamage({ heightFeet: 10, acrobaticsPassed: true });
    expect(safe1.finalDamage).toBe(0);
    expect(safe1.inflictProne).toBe(false);

    const p3 = resolvePf1eFallDamage({ heightFeet: 30 }, () => ({ total: 11, breakdown: '3d6=11' }));
    expect(p3.plan.damageExpr).toBe('3d6');
    expect(p3.finalDamage).toBe(11);
    expect(p3.inflictProne).toBe(true);
  });

  it('主动跳落首 10 尺免伤；落到后院蹦床缓冲前 20 尺免伤且超出部分减半', () => {
    const jump1 = resolvePf1eFallDamage({ heightFeet: 10, deliberateJump: true });
    expect(jump1.finalDamage).toBe(0);
    expect(jump1.inflictProne).toBe(false);

    const trampoline2 = resolvePf1eFallDamage({ heightFeet: 20, cushionedLanding: true });
    expect(trampoline2.finalDamage).toBe(0);
    expect(trampoline2.inflictProne).toBe(false);

    const trampoline3 = resolvePf1eFallDamage(
      { heightFeet: 30, cushionedLanding: true },
      () => ({ total: 5, breakdown: '1d6=5' })
    );
    expect(trampoline3.plan.damageExpr).toBe('1d6');
    expect(trampoline3.finalDamage).toBe(2);
    expect(trampoline3.inflictProne).toBe(true);
  });
});
