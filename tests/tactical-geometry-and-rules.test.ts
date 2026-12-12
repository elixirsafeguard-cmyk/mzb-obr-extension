import { describe, expect, it, vi } from 'vitest';
import { buildTokenGeoList } from '../src/geometry/gridMath';
import { evaluateWallCover } from '../src/geometry/raycastCover';
import { computePointObjectiveLight, evaluateTargetLighting } from '../src/geometry/lightingCalc';
import type { ParsedLightSource, ParsedSceneEnvironment, WallSegment } from '../src/geometry/parasiticAdapter';
import {
  shouldIncomingModalPreempt,
  tryClaimEventResolutionLock,
} from '../src/obr/modalConflictGuard';
import {
  measureBytes,
  METADATA_WARN_BYTES,
  pruneSceneCombatForSizeLimit,
} from '../src/obr/storage';
import { createEmptySceneCombat } from '../src/rules/constants';
import { makeSimProfile, makeSimTokenState } from './virtual-obr-harness';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: {
    isAvailable: false,
    scene: {
      items: { getItems: vi.fn(async () => []) },
    },
  },
}));

import { planStraightLineCharge } from '../src/rules/chargeMove';
import {
  doesCellFallInWatchZone,
  doesSegmentCrossWatchZone,
  doesTokenFootprintHitWatchZone,
} from '../src/obr/readyWatchZoneTool';
import { partitionModalResultLines } from '../src/rules/logSummaryFormatter';

const DPI = 150;

function cellCenter(cx: number, cy: number) {
  return { x: (cx + 0.5) * DPI, y: (cy + 0.5) * DPI };
}

describe('包 A & 包 C · 几何掩蔽、光照隐蔽、冲锋迎击、多端弹窗锁与 16KB 体积裁剪', () => {
  it('墙体射线掩蔽：无墙无掩蔽、实心墙全掩蔽(4/4阻断)、开门透射无掩蔽', () => {
    const pA = makeSimProfile('pc_a', '射手', 'pc');
    const pE = makeSimProfile('npc_e', '目标', 'npc');
    const roster = { version: 1 as const, characters: { pc_a: pA, npc_e: pE } };
    const tokens = {
      tok_a: {
        id: 'tok_a',
        name: '射手',
        position: cellCenter(0, 0),
        state: makeSimTokenState('pc_a', 'pc'),
      },
      tok_e: {
        id: 'tok_e',
        name: '目标',
        position: cellCenter(4, 0),
        state: makeSimTokenState('npc_e', 'enemy'),
      },
    };
    const geos = buildTokenGeoList(tokens, roster, DPI);
    const atk = geos.find((g) => g.id === 'tok_a')!;
    const def = geos.find((g) => g.id === 'tok_e')!;

    // 1) 无墙
    expect(evaluateWallCover(atk, def, [], DPI).level).toBe('none');

    // 2) 中间横亘一整堵实心墙（x = 2*DPI, y ∈ [-2*DPI, 3*DPI]）-> 全掩蔽
    const solidWall: WallSegment = {
      id: 'w_solid',
      ax: 2 * DPI,
      ay: -2 * DPI,
      bx: 2 * DPI,
      by: 3 * DPI,
      kind: 'solid',
    };
    const totalRes = evaluateWallCover(atk, def, [solidWall], DPI);
    expect(totalRes.level).toBe('total');
    expect(totalRes.blockedRays).toBe(4);

    // 3) 若该墙段为已打开的门（door_open）-> 无掩蔽
    const openDoor: WallSegment = { ...solidWall, id: 'w_open', kind: 'door_open' };
    expect(evaluateWallCover(atk, def, [openDoor], DPI).level).toBe('none');
  });

  it('光照与隐蔽失手：黑暗 50%、手电光锥照亮降为 0%、实心墙隔光、黑暗视觉≤12格破暗、隐形强制 50%', () => {
    const pHuman = makeSimProfile('pc_h', '人类', 'pc', { vision: 'normal' });
    const pDarkVis = makeSimProfile('pc_d', '暗视者', 'pc', { vision: 'darkvision' });
    const pEnemy = makeSimProfile('npc_e', '潜伏怪', 'npc');
    const roster = {
      version: 1 as const,
      characters: { pc_h: pHuman, pc_d: pDarkVis, npc_e: pEnemy },
    };

    const tokens = {
      tok_h: { id: 'tok_h', name: '人类', position: cellCenter(0, 0), state: makeSimTokenState('pc_h', 'pc') },
      tok_d: { id: 'tok_d', name: '暗视者', position: cellCenter(0, 0), state: makeSimTokenState('pc_d', 'pc') },
      tok_e: { id: 'tok_e', name: '潜伏怪', position: cellCenter(3, 0), state: makeSimTokenState('npc_e', 'enemy') },
      tok_inv: {
        id: 'tok_inv',
        name: '隐形怪',
        position: cellCenter(2, 0),
        state: makeSimTokenState('npc_e', 'enemy', { statuses: [{ id: 'invisible' }] }),
      },
    };
    const geos = buildTokenGeoList(tokens, roster, DPI);
    const human = geos.find((g) => g.id === 'tok_h')!;
    const darkVis = geos.find((g) => g.id === 'tok_d')!;
    const enemy = geos.find((g) => g.id === 'tok_e')!;
    const invisibleEnemy = geos.find((g) => g.id === 'tok_inv')!;

    // 1) 全暗环境无光源 -> 人类看目标 50% 全隐蔽
    const darkEval = evaluateTargetLighting(human, enemy, 'dark', [], [], DPI);
    expect(darkEval.concealment).toBe('total_50');

    // 2) 朝正东(0°)打手电光锥照射目标 -> 常光无失手
    const flashlight: ParsedLightSource = {
      id: 'light_1',
      name: '强光手电',
      position: cellCenter(0, 0),
      shape: 'cone',
      directionDeg: 0,
      coneAngleDeg: 60,
      radiusGrids: 4,
      extendGrids: 6,
      tier: 'bright',
    };
    const litEval = evaluateTargetLighting(human, enemy, 'dark', [flashlight], [], DPI);
    expect(litEval.concealment).toBe('none');

    // 3) 光锥被实心墙挡住 -> 目标仍处于黑暗
    const blockingWall: WallSegment = {
      id: 'w1',
      ax: 1.5 * DPI,
      ay: -2 * DPI,
      bx: 1.5 * DPI,
      by: 2 * DPI,
      kind: 'solid',
    };
    const blockedLight = computePointObjectiveLight(enemy.position, 'dark', [flashlight], [blockingWall], DPI);
    expect(blockedLight.tier).toBe('dark');

    // 4) 黑暗视觉在 3 格内视同常光 -> 无隐蔽
    const dvEval = evaluateTargetLighting(darkVis, enemy, 'dark', [], [], DPI);
    expect(dvEval.concealment).toBe('none');

    // 5) 常光环境下目标处于【隐形】-> 强制 50% 全隐蔽；强光直射则按规则书 p.29 破除隐形归零
    const invNormalEval = evaluateTargetLighting(human, invisibleEnemy, 'normal', [], [], DPI);
    expect(invNormalEval.concealment).toBe('total_50');
    const invBrightEval = evaluateTargetLighting(human, invisibleEnemy, 'bright', [], [], DPI);
    expect(invBrightEval.concealment).toBe('none');
  });

  it('直线冲锋规划：空旷直线冲到目标 1 格内，若目标已声明【迎击冲锋】则自动标记拦截刹车', async () => {
    const pBill = makeSimProfile('pc_bill', '比尔', 'pc');
    const pBoss = makeSimProfile('npc_boss', '持矛典狱长', 'npc');
    const roster = { version: 1 as const, characters: { pc_bill: pBill, npc_boss: pBoss } };
    const emptyEnv: ParsedSceneEnvironment = {
      ambientLight: 'normal',
      walls: [],
      lights: [],
      zones: [],
      doors: [],
    };

    const sceneTokens = {
      tok_bill: {
        id: 'tok_bill',
        name: '比尔',
        position: cellCenter(0, 0),
        state: makeSimTokenState('pc_bill', 'pc'),
      },
      tok_boss: {
        id: 'tok_boss',
        name: '持矛典狱长',
        position: cellCenter(4, 0),
        state: makeSimTokenState('npc_boss', 'enemy', {
          readyAction: {
            active: true,
            triggerKind: 'brace_charge',
            triggerText: '敌人直线冲锋靠近',
            preparedAction: '长矛迎击冲锋',
            hadMovedBeforeReady: false,
          },
        }),
      },
    };

    const plan = await planStraightLineCharge({
      chargerId: 'tok_bill',
      targetId: 'tok_boss',
      maxChargeGrids: 6,
      reachGrids: 1,
      sceneTokens,
      roster,
      sceneEnv: emptyEnv,
      gridDpi: DPI,
    });
    expect(plan.ok).toBe(true);
    expect(plan.stepsMoved).toBe(3);
    expect(plan.braceDefender?.id).toBe('tok_boss');
  });

  it('多端弹窗冲突仲裁与幂等防重锁：低优/旁观窗不得顶掉危急结算窗，同一 eventId 仅允许结算一次', () => {
    const now = 1_700_000_000_000;
    const dyingActive = { modal: 'dying_check' as const, updatedAt: now - 5_000 };

    // P2 旁观弱点窗 / 只读对抗窗不得覆盖正在填的 P0 濒死窗
    expect(
      shouldIncomingModalPreempt(dyingActive, { modal: 'weakness_analyze', readOnly: true }, now)
    ).toBe(false);
    expect(
      shouldIncomingModalPreempt(dyingActive, { modal: 'opposed_roll', readOnly: true }, now)
    ).toBe(false);
    expect(
      shouldIncomingModalPreempt(dyingActive, { modal: 'aggro_check', readOnly: false }, now)
    ).toBe(false);

    // 另一同级 P0 窗（如红圈现实检定）允许切换；或旧窗口超 90 秒过期后允许覆盖
    expect(
      shouldIncomingModalPreempt(dyingActive, { modal: 'red_circle', readOnly: false }, now)
    ).toBe(true);
    expect(
      shouldIncomingModalPreempt(
        { modal: 'dying_check', updatedAt: now - 100_000 },
        { modal: 'weakness_analyze', readOnly: true },
        now
      )
    ).toBe(true);

    // 幂等结算锁：同一 eventId 首次抢锁成功，二次重复点击被拦截
    const memSession = new Map<string, string>();
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: {
        getItem: (k: string) => (memSession.has(k) ? memSession.get(k)! : null),
        setItem: (k: string, v: string) => memSession.set(k, String(v)),
        removeItem: (k: string) => memSession.delete(k),
      },
      configurable: true,
    });
    expect(tryClaimEventResolutionLock('evt_opposed_01', now)).toBe(true);
    expect(tryClaimEventResolutionLock('evt_opposed_01', now + 500)).toBe(false);
    expect(tryClaimEventResolutionLock('evt_opposed_02', now + 500)).toBe(true);
  });

  it('16KB 体积保护：超长战斗 aggroEvents 自动裁剪到安全阈值且绝不裁掉活跃怪物游标之后的新仇恨', () => {
    const base = createEmptySceneCombat();
    const events = [];
    for (let i = 0; i < 120; i += 1) {
      events.push({
        id: `ag_${i}`,
        ts: 1_000_000 + i * 1000,
        round: Math.floor(i / 10) + 1,
        actorTokenId: 'tok_bill',
        actorName: '比尔',
        targetTokenId: 'tok_boss',
        targetName: '锈钟典狱长',
        kind: 'damage' as const,
        amount: 5,
        summary: `第 ${i} 次高伤害长描述战术打击事件用于触发元数据体积自动滑动窗口裁剪测试`,
      });
    }
    const bloated = {
      ...base,
      active: true,
      round: 12,
      aggroCursorByMonster: { tok_boss: 1_000_000 + 110 * 1000 },
      aggroEvents: events,
    };
    expect(measureBytes(bloated)).toBeGreaterThan(METADATA_WARN_BYTES);

    const pruned = pruneSceneCombatForSizeLimit(bloated, METADATA_WARN_BYTES);
    expect(measureBytes(pruned)).toBeLessThanOrEqual(METADATA_WARN_BYTES);
    // 游标之后的最近 10 条（ts >= 1_110_000）必须 100% 保留
    const keptAfterCursor = (pruned.aggroEvents ?? []).filter((e) => e.ts >= 1_110_000);
    expect(keptAfterCursor.length).toBe(10);
  });

  it('准备动作架枪警戒格：单格/3×3 占地命中与自由拖拽跨格线段穿越检测', () => {
    const singleZone = { col: 4, row: 5, radiusGrids: 0 as const };
    const area3x3 = { col: 4, row: 5, radiusGrids: 1 as const };

    expect(doesCellFallInWatchZone({ x: 4, y: 5 }, singleZone)).toBe(true);
    expect(doesCellFallInWatchZone({ x: 5, y: 5 }, singleZone)).toBe(false);
    expect(doesCellFallInWatchZone({ x: 5, y: 6 }, area3x3)).toBe(true);

    // 2×2 大体积怪物只要边缘一角踏入单格警戒区即命中
    expect(doesTokenFootprintHitWatchZone({ x: 3, y: 4 }, 2, singleZone)).toBe(true);
    expect(doesTokenFootprintHitWatchZone({ x: 2, y: 4 }, 2, singleZone)).toBe(false);

    // 自由拖拽从门外 (1, 5) 一把拖到屋里 (7, 5)，中途穿过门口警戒格 (4, 5) 必须被精准捕获
    const dragAcross = doesSegmentCrossWatchZone(
      cellCenter(1, 5),
      cellCenter(7, 5),
      singleZone,
      DPI,
      1
    );
    expect(dragAcross.crossed).toBe(true);
    expect(dragAcross.entryCell).toEqual({ x: 4, y: 5 });

    // 平行走廊从 (1, 3) 拖到 (7, 3)，未触碰 (4, 5) 不得误触发
    const parallelMiss = doesSegmentCrossWatchZone(
      cellCenter(1, 3),
      cellCenter(7, 3),
      singleZone,
      DPI,
      1
    );
    expect(parallelMiss.crossed).toBe(false);
  });

  it('对抗窗口结算摘要分层：出目、伤害、扣血与附加状态直接置顶展示，动作槽消耗与重复胜负说明归入明细', () => {
    const rawLines = [
      '攻方【比尔】：1d100=24 ≤ 60 (困难成功)',
      '守方【活化手推割草机】(闪避)：1d100=71 > 40 (失败)',
      '判定：攻方困难成功 vs 守方失败 -> 攻方胜出',
      '已消耗【比尔】1 次标准动作',
      '已消耗【活化手推割草机】1 次反应动作（失败或耗尽，立即陷入【措手不及】）',
      '【消防斧】伤害掷骰 1d8+2+1d4 (6+2+3) = 11',
      '【活化手推割草机】受损：-9 HP (剩余 5/14)',
      '【倒刺重创】极难/大成功撕裂伤口，【活化手推割草机】陷入【动脉出血】！',
    ];
    const { primaryLines, detailLines } = partitionModalResultLines(rawLines);
    // 核心区必须完整包含双方出目、陷入措手不及、伤害、扣血与附加状态
    expect(primaryLines.some((l) => l.includes('攻方【比尔】'))).toBe(true);
    expect(primaryLines.some((l) => l.includes('守方【活化手推割草机】'))).toBe(true);
    expect(primaryLines.some((l) => l.includes('伤害掷骰'))).toBe(true);
    expect(primaryLines.some((l) => l.includes('受损：-9 HP'))).toBe(true);
    expect(primaryLines.some((l) => l.includes('动脉出血'))).toBe(true);
    // 冗余的「判定：...」和纯动作槽记账「已消耗【比尔】1 次标准动作」归入明细折叠栏
    expect(primaryLines.some((l) => l.startsWith('判定：'))).toBe(false);
    expect(primaryLines.some((l) => l.includes('1 次标准动作'))).toBe(false);
    expect(detailLines.some((l) => l.startsWith('判定：'))).toBe(true);
    expect(detailLines.some((l) => l.includes('1 次标准动作'))).toBe(true);
  });
});
