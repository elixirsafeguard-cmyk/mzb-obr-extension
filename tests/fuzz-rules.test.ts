import { describe, expect, it, vi } from 'vitest';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: {
    isAvailable: false,
    onReady: vi.fn(),
    room: { getMetadata: vi.fn(async () => ({})), setMetadata: vi.fn(async () => {}) },
    viewport: { getWidth: vi.fn(async () => 1920), getHeight: vi.fn(async () => 1080) },
    modal: { open: vi.fn(async () => {}), close: vi.fn(async () => {}) },
    popover: { setWidth: vi.fn(async () => {}), setHeight: vi.fn(async () => {}) },
    action: { setWidth: vi.fn(async () => {}), setHeight: vi.fn(async () => {}) },
  },
}));

const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
  },
  configurable: true,
});
Object.defineProperty(globalThis, 'window', {
  value: {
    location: { origin: 'https://example.test', pathname: '/index.html', href: 'https://example.test/index.html' },
    screen: { availWidth: 1920, availHeight: 1080, width: 1920, height: 1080 },
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
  },
  configurable: true,
});
Object.defineProperty(globalThis, 'document', {
  value: { documentElement: { style: { setProperty: vi.fn(), zoom: '' } } },
  configurable: true,
});

import { rollCoCCheck, rollDiceFormula } from '../src/rules/diceEngine';
import { diagnoseSfxPlanFromLogEntry } from '../src/rules/sfxEngine';
import {
  computeAutoUiScale,
  getBottomHudMetrics,
  getClippyBaseMetrics,
  setUiScalePref,
  type UiScalePref,
} from '../src/rules/uiScale';
import { pushUndoSnapshot, undoTurnAction } from '../src/rules/actionStateMachine';
import { createFreshTurnState } from '../src/rules/constants';

// 可复现伪随机数（固定种子，确保任何一次失败都能 100% 复现）
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Fuzzing 1: 骰子公式与 CoC 检定引擎千次脏输入轰炸', () => {
  it('300 次畸形/极端伤害公式绝不抛错且结果始终为有限整数', () => {
    const rng = mulberry32(20261203);
    const dirtyExprs = [
      '', '   ', '0', '-5', '1d0', '0d6', '999d999', '1d6+db', '1d3+半db', '2d6-999',
      'abc', 'd', '1d', '++--', '1d6+1d4+2', 'NaN', 'Infinity', '1d10+db/2', '🔥1d8',
    ];
    const dirtyDbs = ['', '0', '+1d4', '-2', '+1d6', 'NaN', 'abc', '999d100'];

    for (let i = 0; i < 300; i += 1) {
      const expr = i < dirtyExprs.length
        ? dirtyExprs[i]
        : `${Math.floor(rng() * 12) - 2}d${Math.floor(rng() * 20) - 1}${rng() > 0.5 ? '+db' : ''}`;
      const db = dirtyDbs[Math.floor(rng() * dirtyDbs.length)];

      expect(() => {
        const res = rollDiceFormula(expr, db);
        expect(Number.isFinite(res.total), `expr="${expr}" db="${db}" 产出非有限数`).toBe(true);
      }).not.toThrow();
    }
  });

  it('300 次极端技能值与奖惩骰组合检定绝不崩溃', () => {
    const rng = mulberry32(8848);
    const extremeTargets = [-50, 0, 1, 50, 99, 100, 150, Number.NaN];

    for (let i = 0; i < 300; i += 1) {
      const target = i < extremeTargets.length ? extremeTargets[i] : Math.floor(rng() * 140) - 20;
      const bonusDice = Math.floor(rng() * 7) - 1;
      const penaltyDice = Math.floor(rng() * 7) - 1;

      expect(() => {
        const res = rollCoCCheck({ target, bonusDice, penaltyDice });
        expect(Number.isFinite(res.total)).toBe(true);
        expect(res.total).toBeGreaterThanOrEqual(1);
        expect(res.total).toBeLessThanOrEqual(100);
        expect(Number.isFinite(res.target)).toBe(true);
        expect(res.target).toBeGreaterThanOrEqual(1);
        expect(res.target).toBeLessThanOrEqual(100);
      }).not.toThrow();
    }
  });
});

describe('Fuzzing 2: 音效战报路由引擎 400 次随机对抗文本压测', () => {
  it('随机拼接武器/状态/特殊正则符号战报绝不抛错且延迟严格非负递增', () => {
    const rng = mulberry32(1337);
    const kinds = ['damage', 'turn', 'roll', 'stress', 'red_circle', 'status', 'system', 'unknown'];
    const fragments = [
      '比尔', '路易莎', '克里斯汀', '食尸鬼(A)+[1]', '.*+?^${}()|[]\\',
      '手枪', '步枪', '霰弹枪', '消防斧', '徒手', '1d3+db', '电锯', '喷火器', '手雷',
      '命中', '落空', '闪避成功', '反击命中', '护甲完全抵消', '-0 HP', '-6 HP', 'HP归零',
      '换弹', '卡壳', '开关门', '破门失败', '拾取', '掉落', '解除红圈', '濒死', '唤声泥颅',
    ];

    for (let i = 0; i < 400; i += 1) {
      const kind = kinds[Math.floor(rng() * kinds.length)];
      const pick = () => fragments[Math.floor(rng() * fragments.length)];
      const title = `${pick()} ${pick()} ${pick()}`;
      const detail = `${pick()} | ${pick()} | ${pick()}`;

      expect(() => {
        const diag = diagnoseSfxPlanFromLogEntry({ kind, title, detail });
        let prevDelay = -1;
        for (const cue of diag.cues) {
          const d = cue.delayMs ?? 0;
          expect(d).toBeGreaterThanOrEqual(0);
          expect(d).toBeGreaterThanOrEqual(prevDelay);
          prevDelay = d;
        }
      }).not.toThrow();
    }
  });
});

describe('Fuzzing 3: 分辨率与撤回栈极端边界压测', () => {
  it('200 次随机屏幕尺寸与缩放档位下窗口始终合法且不溢出', () => {
    const rng = mulberry32(4096);
    const prefs: UiScalePref[] = ['auto', '0.9', '1', '1.15', '1.25', '1.4', '1.5'];

    for (let i = 0; i < 200; i += 1) {
      const pref = prefs[Math.floor(rng() * prefs.length)];
      setUiScalePref(pref);
      const vw = 800 + Math.floor(rng() * 4400);
      const vh = 600 + Math.floor(rng() * 2200);

      const autoS = computeAutoUiScale(vw, vh);
      expect(autoS).toBeGreaterThanOrEqual(0.9);
      expect(autoS).toBeLessThanOrEqual(1.6);

      const hud = getBottomHudMetrics(vw, vh);
      expect(hud.width).toBeGreaterThan(0);
      expect(hud.width).toBeLessThanOrEqual(vw);
      expect(hud.height).toBeGreaterThan(0);
      expect(hud.height).toBeLessThanOrEqual(vh);

      const clip = getClippyBaseMetrics(vw, vh);
      expect(clip.width).toBeGreaterThan(0);
      expect(clip.width).toBeLessThanOrEqual(vw);
      expect(clip.height).toBeGreaterThan(0);
      expect(clip.height).toBeLessThanOrEqual(vh);
    }
  });

  it('随机交替执行 200 次 pushUndo / undoTurnAction 绝不崩溃或越界', () => {
    const rng = mulberry32(999);
    let st = createFreshTurnState(false);
    for (let i = 0; i < 200; i += 1) {
      if (rng() > 0.45) {
        st = pushUndoSnapshot(st);
        st = { ...st, distanceMoved: st.distanceMoved + 1 };
      } else {
        st = undoTurnAction(st);
      }
      expect(st.undoStack.length).toBeGreaterThanOrEqual(0);
      expect(st.undoStack.length).toBeLessThanOrEqual(20);
    }
  });
});
