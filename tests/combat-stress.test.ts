import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 轻量模拟 localStorage 与 window，无需额外安装 jsdom
const memStorage = new Map<string, string>();
const localStorageMock = {
  getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
  setItem: (k: string, v: string) => {
    memStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memStorage.delete(k);
  },
  clear: () => memStorage.clear(),
};
Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true });
Object.defineProperty(globalThis, 'window', {
  value: {
    location: { origin: 'https://example.test', pathname: '/mzb-obr-extension/index.html', href: 'https://example.test/mzb-obr-extension/index.html' },
    screen: { availWidth: 1920, availHeight: 1080, width: 1920, height: 1080 },
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
  },
  configurable: true,
});
Object.defineProperty(globalThis, 'document', {
  value: {
    documentElement: { style: { setProperty: vi.fn(), zoom: '' } },
  },
  configurable: true,
});

// 捕获广播回调，用于端到端测试 useExtensionStore 队列
const broadcastHandlers: Array<(payload: unknown) => void> = [];
vi.mock('../src/obr/broadcast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/obr/broadcast')>();
  return {
    ...actual,
    subscribeBroadcast: (cb: (payload: unknown) => void) => {
      broadcastHandlers.push(cb);
      return () => {
        const i = broadcastHandlers.indexOf(cb);
        if (i >= 0) broadcastHandlers.splice(i, 1);
      };
    },
    sendBroadcast: vi.fn(async () => {}),
    broadcastLog: vi.fn(async () => {}),
  };
});

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: {
    isAvailable: true,
    onReady: (cb: () => void) => cb(),
    room: {
      id: 'test-room',
      getMetadata: vi.fn(async () => ({})),
      setMetadata: vi.fn(async () => {}),
      onMetadataChange: vi.fn(() => () => {}),
    },
    player: {
      getId: vi.fn(async () => 'player-1'),
      getName: vi.fn(async () => 'Tester'),
      getRole: vi.fn(async () => 'GM'),
      getSelection: vi.fn(async () => []),
      onChange: vi.fn(() => () => {}),
    },
    scene: {
      isReady: vi.fn(async () => false),
      onReadyChange: vi.fn(() => () => {}),
      getMetadata: vi.fn(async () => ({})),
      setMetadata: vi.fn(async () => {}),
      onMetadataChange: vi.fn(() => () => {}),
      grid: { getDpi: vi.fn(async () => 150), onChange: vi.fn(() => () => {}) },
      items: {
        getItems: vi.fn(async () => []),
        onChange: vi.fn(() => () => {}),
        updateItems: vi.fn(async () => {}),
      },
    },
    viewport: {
      getWidth: vi.fn(async () => 1920),
      getHeight: vi.fn(async () => 1080),
      getScale: vi.fn(async () => 1),
    },
    modal: { open: vi.fn(async () => {}), close: vi.fn(async () => {}) },
    popover: { open: vi.fn(async () => {}), close: vi.fn(async () => {}), setWidth: vi.fn(async () => {}), setHeight: vi.fn(async () => {}) },
    action: { setWidth: vi.fn(async () => {}), setHeight: vi.fn(async () => {}) },
    tool: {
      getActiveTool: vi.fn(async () => 'rodeo.owl.tool.move'),
      onToolChange: vi.fn(() => () => {}),
    },
    notification: { show: vi.fn(async () => {}) },
  },
}));

import {
  ANIMAL_BARK_OPTIONS,
  diagnoseSfxPlanFromLogEntry,
  PRATTLING_PATES,
  SFX_SLOTS,
} from '../src/rules/sfxEngine';
import {
  ACTION_CATALOG,
  ANIMAL_DISALLOWED_ACTIONS,
  pushUndoSnapshot,
  undoTurnAction,
} from '../src/rules/actionStateMachine';
import { createFreshTurnState } from '../src/rules/constants';
import {
  computeAutoUiScale,
  getBottomHudMetrics,
  getClippyBaseMetrics,
  setUiScalePref,
} from '../src/rules/uiScale';
import { useExtensionStore } from '../src/store/useExtensionStore';
import { buildInitiativeEntriesForToken, sortInitiativeEntries } from '../src/obr/turnSettlement';
import { createPresetPartyProfiles } from '../src/rules/presetRoster';
import type { RoomRosterMetadata } from '../src/types/metadata';

const mockRoster: RoomRosterMetadata = {
  version: 1,
  characters: {
    pc_bill: {
      id: 'pc_bill',
      name: '比尔',
      kind: 'pc',
      sizeGrids: 1,
      stats: { str: 55, con: 75, siz: 80, dex: 65, app: 50, int: 60, pow: 60, edu: 60, mov: 8, maxHp: 15, san: 60, luck: 50, armor: 0, db: '0' },
      vision: 'normal',
      skills: {},
      weapons: [],
      feats: [],
      bonds: [],
      featPoints: 0,
      damocles: 'inactive',
      voiceType: 'male',
    },
    pc_luisa: {
      id: 'pc_luisa',
      name: '路易莎',
      kind: 'pc',
      sizeGrids: 1,
      stats: { str: 55, con: 60, siz: 80, dex: 70, app: 60, int: 70, pow: 65, edu: 70, mov: 8, maxHp: 14, san: 65, luck: 50, armor: 0, db: '0' },
      vision: 'normal',
      skills: {},
      weapons: [],
      feats: [],
      bonds: [],
      featPoints: 0,
      damocles: 'inactive',
      voiceType: 'female',
    },
    pet_christine: {
      id: 'pet_christine',
      name: '克里斯汀',
      kind: 'animal',
      ownerCharId: 'pc_bill',
      sizeGrids: 1,
      stats: { str: 45, con: 75, siz: 40, dex: 70, app: 0, int: 20, pow: 50, edu: 0, mov: 12, maxHp: 10, san: 35, luck: 0, armor: 0, db: '0' },
      vision: 'low_light',
      skills: {},
      weapons: [],
      feats: [],
      bonds: [],
      featPoints: 0,
      damocles: 'inactive',
    },
    npc_ghoul: {
      id: 'npc_ghoul',
      name: '食尸鬼(A)+[1]',
      kind: 'npc',
      sizeGrids: 1,
      stats: { str: 80, con: 65, siz: 65, dex: 65, app: 0, int: 65, pow: 65, edu: 0, mov: 9, maxHp: 13, san: 0, luck: 0, armor: 1, db: '+1d4' },
      vision: 'darkvision',
      skills: {},
      weapons: [],
      feats: [],
      bonds: [],
      featPoints: 0,
      damocles: 'inactive',
      voiceType: 'custom',
      customHurtSfxSlot: 'custom_33',
    },
    npc_silent: {
      id: 'npc_silent',
      name: '木偶守卫',
      kind: 'npc',
      sizeGrids: 1,
      stats: { str: 60, con: 60, siz: 60, dex: 50, app: 0, int: 10, pow: 10, edu: 0, mov: 6, maxHp: 12, san: 0, luck: 0, armor: 3, db: '0' },
      vision: 'normal',
      skills: {},
      weapons: [],
      feats: [],
      bonds: [],
      featPoints: 0,
      damocles: 'inactive',
      voiceType: 'none',
    },
  },
};

beforeEach(() => {
  memStorage.clear();
  setUiScalePref('auto');
});

describe('1. public/sfx_pack/manifest.json 资产完整性', () => {
  const sfxDir = path.resolve(process.cwd(), 'public/sfx_pack');
  const mfPath = path.join(sfxDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(mfPath, 'utf-8')) as {
    variants: Record<string, string[]>;
    customLabels?: Record<string, string>;
  };

  it('清单中引用的每个音频文件都真实存在且大于 1 KB', () => {
    const missing: string[] = [];
    const tiny: string[] = [];
    for (const [slot, files] of Object.entries(manifest.variants)) {
      for (const fn of files) {
        const fp = path.join(sfxDir, fn);
        if (!fs.existsSync(fp)) {
          missing.push(`${slot}:${fn}`);
        } else if (fs.statSync(fp).size < 1000) {
          tiny.push(`${slot}:${fn}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(tiny).toEqual([]);
  });

  it('ui_click / ui_error / turn_start / roll_crit / roll_fumble 均为单文件', () => {
    for (const slot of ['ui_click', 'ui_error', 'turn_start', 'roll_crit', 'roll_fumble']) {
      expect(manifest.variants[slot]?.length, `槽位 ${slot} 应为单文件`).toBe(1);
    }
  });

  it('weapon_pickup 与 weapon_drop 已独立拆分且互不重叠', () => {
    const pickup = manifest.variants.weapon_pickup ?? [];
    const drop = manifest.variants.weapon_drop ?? [];
    expect(pickup.length).toBeGreaterThanOrEqual(1);
    expect(drop.length).toBeGreaterThanOrEqual(1);
    const overlap = pickup.filter((f) => drop.includes(f));
    expect(overlap).toEqual([]);
  });

  it('全部 68 个业务槽位（内置 + 唤声泥颅 + 动物吠叫）均在清单中就绪且无空槽', () => {
    for (const p of [...SFX_SLOTS, ...PRATTLING_PATES, ...ANIMAL_BARK_OPTIONS]) {
      expect(manifest.variants[p.id]?.length, `缺少发声槽位 ${p.id} (${p.label})`).toBeGreaterThanOrEqual(1);
    }
  });

  it('清单中引用的全部音频文件均已纳入 Git 版本追踪（防止漏提交导致线上 404）', () => {
    const trackedOut = execFileSync('git', ['ls-files', 'public/sfx_pack'], {
      cwd: process.cwd(),
      encoding: 'utf-8',
    });
    const trackedFiles = new Set(
      trackedOut
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/\\/g, '/'))
        .filter(Boolean)
        .map((rel) => path.posix.basename(rel))
    );
    const untrackedInManifest: string[] = [];
    for (const [slot, files] of Object.entries(manifest.variants)) {
      for (const fn of files) {
        if (!trackedFiles.has(fn)) {
          untrackedInManifest.push(`${slot}:${fn}`);
        }
      }
    }
    expect(untrackedInManifest).toEqual([]);
  });
});

describe('2. 实战战报音效路由与受击声线压测', () => {
  it('手枪射击命中女角色：按 A1 依次播 0ms 掷骰 -> +220ms 手枪开火 -> +460ms 女受击音（绝不误播攻方男声）', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '[第1轮] 手枪射击：比尔 VS 路易莎 => 比尔 胜出',
        detail: '攻方【比尔】命中 | 伤害掷骰 1d10 = 6 | 【路易莎】血条已同步：-6 HP (剩余 8/14)',
      },
      mockRoster
    );
    expect(res.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'gun_handgun', delayMs: 220 },
      { slot: 'hurt_female', delayMs: 460 },
    ]);
  });

  it('特殊符号命名的怪物自定义声线：按 A1 依次播 0ms 掷骰 -> +220ms 步枪开火 -> +460ms 自定义槽位 custom_33', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '步枪射击：比尔 VS 食尸鬼(A)+[1] => 比尔 胜出',
        detail: '伤害掷骰 2d6 = 8 | 【食尸鬼(A)+[1]】血条已同步：-7 HP (剩余 6/13)',
      },
      mockRoster
    );
    expect(res.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'gun_rifle', delayMs: 220 },
      { slot: 'custom_33', delayMs: 460 },
    ]);
  });

  it('声明【准备·迎击冲锋】携带霰弹枪：日志完全静音，绝不误播枪声', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'status',
        title: '[第1轮] 比尔 声明【准备·迎击冲锋】',
        detail: '触发条件：敌方冲锋进入我方攻击/威胁范围时｜预备动作：抢先迎击并强制打断冲锋｜迎击武器：12号霰弹枪(4d6)',
      },
      mockRoster
    );
    expect(res.cues).toEqual([]);
  });

  it('动物伙伴受伤：按 A1 依次触发 dice_roll -> melee_blunt -> animal_hurt', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战攻击：木偶守卫 VS 克里斯汀 => 木偶守卫 胜出',
        detail: '伤害掷骰 1d6 = 3 | 【克里斯汀】血条已同步：-3 HP (剩余 7/10)',
      },
      mockRoster
    );
    expect(res.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'melee_blunt', delayMs: 220 },
      { slot: 'animal_hurt', delayMs: 460 },
    ]);
  });

  it('徒手格斗极难成功带「若武器贯穿」提示语：仍命中 melee_unarmed 而非 melee_pierce', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战对抗：比尔 VS 木偶守卫 => 比尔 胜出',
        detail: '【徒手】伤害掷骰 1d3+db (3) = 3 [极难/大成功，若武器贯穿可按规则补满伤] | 【木偶守卫】血条已同步：-3 HP (剩余 9/12)',
      },
      mockRoster
    );
    expect(res.cues.map((c) => c.slot)).toEqual(['dice_roll', 'melee_unarmed']);
  });

  it('徒手挥空 / 闪避成功：触发 dice_roll -> melee_dodge 破风提示且不播受击音', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'status',
        title: '近战对抗：比尔 VS 路易莎 => 双方均未命中',
        detail: '守方【路易莎】闪避成功，攻方挥空落空',
      },
      mockRoster
    );
    expect(res.cues.map((c) => c.slot)).toEqual(['dice_roll', 'melee_dodge']);
  });

  it('0 伤害 / 护甲完全抵消：播 dice_roll -> melee_clash 且绝不追加受击惨叫', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战攻击：比尔 VS 路易莎 => 比尔 胜出',
        detail: '伤害掷骰 1d3 = 1 | 【路易莎】血条已同步：-0 HP（护甲完全抵消）',
      },
      mockRoster
    );
    expect(res.cues.map((c) => c.slot)).toEqual(['dice_roll', 'melee_clash']);
  });

  it('大成功 (01) 与大失败 (96-100) 按 A1 在 0ms 掷骰后 +220ms 揭晓', () => {
    const crit = diagnoseSfxPlanFromLogEntry({ kind: 'roll', title: '比尔 · 侦查', detail: 'd100=01', roll: { level: 'critical' } }, mockRoster);
    const fumble = diagnoseSfxPlanFromLogEntry({ kind: 'roll', title: '比尔 · 射击', detail: 'd100=99', roll: { level: 'fumble' } }, mockRoster);
    expect(crit.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'roll_crit', delayMs: 220 },
    ]);
    expect(fumble.cues.slice(0, 2).map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'roll_fumble', delayMs: 220 },
    ]);
  });

  it('红圈锁定响警报，解除红圈保持静音', () => {
    const lock = diagnoseSfxPlanFromLogEntry({ kind: 'red_circle', title: '比尔 红圈锁定现实检定', detail: 'POW 检定' }, mockRoster);
    const unlock = diagnoseSfxPlanFromLogEntry({ kind: 'red_circle', title: '比尔 红圈锁定已解除', detail: '已移除红圈外环' }, mockRoster);
    expect(lock.cues.map((c) => c.slot)).toEqual(['red_circle']);
    expect(unlock.cues).toEqual([]);
  });

  it('拾取地上的掉落武器：优先匹配 weapon_pickup 而不误判为 weapon_drop', () => {
    const pickup = diagnoseSfxPlanFromLogEntry({ kind: 'turn', title: '比尔 拾起掉落的左轮手枪', detail: '已收回手中' }, mockRoster);
    const drop = diagnoseSfxPlanFromLogEntry({ kind: 'turn', title: '比尔 扔地上【撬棍】', detail: '已生成地图掉落物' }, mockRoster);
    expect(pickup.cues.map((c) => c.slot)).toEqual(['weapon_pickup']);
    expect(drop.cues.map((c) => c.slot)).toEqual(['weapon_drop']);
  });

  it('反击命中且将攻方打至 0 HP 归零：依次排出 0ms dice_roll -> +220ms melee_clash -> +460ms 攻方受击 -> +720ms monster_death', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战对抗：比尔 VS 路易莎 => 路易莎 防守/反击胜出',
        detail: '反击命中！【消防斧】伤害 1d8 = 7 | 【比尔】血条已同步：-7 HP (剩余 0/15)，HP归零',
      },
      mockRoster
    );
    expect(res.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'melee_clash', delayMs: 220 },
      { slot: 'hurt_male', delayMs: 460 },
      { slot: 'monster_death', delayMs: 720 },
    ]);
  });

  it('唤声泥颅与动物吠叫系统日志不重复播音', () => {
    const pate = diagnoseSfxPlanFromLogEntry({ kind: 'system', title: '比尔 举起唤声泥颅：「你好！」', detail: '自由动作' }, mockRoster);
    const bark = diagnoseSfxPlanFromLogEntry({ kind: 'system', title: '克里斯汀 发出吠叫：「汪！汪汪！」', detail: '自由动作' }, mockRoster);
    expect(pate.cues).toEqual([]);
    expect(bark.cues).toEqual([]);
  });
});

describe('3. 动物伙伴动作过滤与撤回栈边界', () => {
  it('动物过滤集合屏蔽枪械/持械/急救/指挥，同时保留吠叫与近战动作', () => {
    for (const banned of ['point_blank_shot', 'ranged_shot', 'reload_weapon', 'draw_weapon', 'lucky_find', 'first_aid', 'animal_basic_cmd']) {
      expect(ANIMAL_DISALLOWED_ACTIONS.has(banned as never), `${banned} 应对动物隐藏`).toBe(true);
    }
    expect(ANIMAL_DISALLOWED_ACTIONS.has('free_speak')).toBe(false);
    expect(ACTION_CATALOG.some((a) => a.id === 'free_speak')).toBe(true);
  });

  it('连续记录 30 次撤回快照时自动截断上限且能正常回滚', () => {
    let st = createFreshTurnState(false);
    for (let i = 1; i <= 30; i += 1) {
      st = pushUndoSnapshot(st);
      st = { ...st, distanceMoved: i };
    }
    expect(st.undoStack.length).toBeLessThanOrEqual(20);
    const rolledBack = undoTurnAction(st);
    expect(rolledBack.distanceMoved).toBe(29);
  });
});

describe('4. 多目标强制结算队列防覆盖 (useExtensionStore)', () => {
  it('同时涌入多个濒死与战损广播时按 FIFO 排队且自动去重，不互相顶掉', async () => {
    broadcastHandlers.length = 0;
    useExtensionStore.getState().clearAllPendingPrompts();
    const unsub = useExtensionStore.getState().initObrListeners();
    await new Promise((r) => setTimeout(r, 0));
    expect(broadcastHandlers.length).toBeGreaterThanOrEqual(1);

    const emit = (p: unknown) => broadcastHandlers.forEach((h) => h(p));
    emit({ type: 'PROMPT_THRESHOLD_50', targetTokenId: 'tok_bill', options: ['deafened'] });
    emit({ type: 'PROMPT_DYING_CHECK', targetTokenId: 'tok_luisa', difficulty: 'hard', reason: '霰弹枪' });
    // 同目标同类型重复推送应原地更新而不重复堆积
    emit({ type: 'PROMPT_THRESHOLD_50', targetTokenId: 'tok_bill', options: ['exhausted'] });
    emit({ type: 'PROMPT_OVERLOAD_100', targetTokenId: 'tok_bill', anomalyId: 'flee', solidified: false });

    const s1 = useExtensionStore.getState();
    expect(s1.pendingPromptQueue.length).toBe(3);
    expect(s1.pendingPrompt?.targetTokenId).toBe('tok_bill');
    expect(s1.pendingPrompt?.type).toBe('PROMPT_THRESHOLD_50');

    // 处理完第 1 个后顺延到第 2 个（路易莎濒死）
    s1.clearPendingPrompt();
    const s2 = useExtensionStore.getState();
    expect(s2.pendingPromptQueue.length).toBe(2);
    expect(s2.pendingPrompt?.targetTokenId).toBe('tok_luisa');
    expect(s2.pendingPrompt?.type).toBe('PROMPT_DYING_CHECK');

    // 一键全清
    s2.clearAllPendingPrompts();
    expect(useExtensionStore.getState().pendingPrompt).toBeNull();
    expect(useExtensionStore.getState().pendingPromptQueue).toEqual([]);
    unsub();
  });
});

describe('5. 4K/2K 分辨率自适应与窄屏高倍率防溢出', () => {
  it('1080p / 2K / 4K 自动倍率符合预期', () => {
    expect(computeAutoUiScale(1920, 1080)).toBe(1);
    expect(computeAutoUiScale(2560, 1440)).toBe(1.25);
    expect(computeAutoUiScale(3840, 2160)).toBe(1.5);
  });

  it('窄屏 1280×720 强开 150% 缩放时底部动作栏与 Clippy 均不溢出视口', () => {
    setUiScalePref('1.5');
    const hud = getBottomHudMetrics(1280, 720);
    expect(hud.width).toBeLessThanOrEqual(1280 - 28);
    expect(hud.height).toBeLessThanOrEqual(Math.floor(720 * 0.44));
    expect(hud.anchorPosition.top).toBeGreaterThanOrEqual(hud.height);

    const clip = getClippyBaseMetrics(1280, 720, 152, 152);
    expect(clip.width).toBeLessThanOrEqual(1280 - 24);
    expect(clip.height).toBeLessThanOrEqual(720 - 24);
  });
});

describe('6. 首领多动先攻双顺位与内置质检首领', () => {
  it('内置预设包含双动质检首领「锈钟典狱长(原型)+[1]」与静音杂兵', () => {
    const presets = createPresetPartyProfiles();
    const boss = presets.find((p) => p.id === 'npc_rust_warden');
    const minion = presets.find((p) => p.id === 'npc_clockwork_minion');
    expect(boss).toBeDefined();
    expect(boss?.turnsPerRound).toBe(2);
    expect(boss?.sizeGrids).toBe(2);
    expect(boss?.stats.armor).toBe(3);
    expect(boss?.voiceType).toBe('custom');
    expect(minion?.voiceType).toBe('none');
  });

  it('2 动首领自动生成满 DEX 与半 DEX 双顺位，且与 PC 正常交错排序', () => {
    const bossEntries = buildInitiativeEntriesForToken({
      tokenId: 'tok_boss',
      charId: 'npc_rust_warden',
      dex: 65,
      faction: 'enemy',
      turnsPerRound: 2,
    });
    const pcEntries = buildInitiativeEntriesForToken({
      tokenId: 'tok_pc',
      charId: 'pc_luisa',
      dex: 50,
      faction: 'pc',
      turnsPerRound: 1,
    });
    expect(bossEntries.length).toBe(2);
    expect(bossEntries.map((e) => e.dex)).toEqual([65, 32]);
    expect(bossEntries.map((e) => `${e.turnSlot}/${e.turnTotal}`)).toEqual(['1/2', '2/2']);

    const sorted = sortInitiativeEntries([...bossEntries, ...pcEntries]);
    expect(sorted.map((e) => `${e.tokenId}:${e.turnSlot ?? 1}`)).toEqual([
      'tok_boss:1',
      'tok_pc:1',
      'tok_boss:2',
    ]);
  });
});
