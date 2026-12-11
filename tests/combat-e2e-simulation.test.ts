import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VirtualObrHarness,
  makeSimProfile,
  makeSimTokenState,
} from './virtual-obr-harness';

// 提前建立共享虚拟枭熊沙盒实例，并注入全局 OBR SDK 与轻量 DOM 环境
const { harness, obrMock } = vi.hoisted(() => {
  // 注意：vi.hoisted 无法直接引用外部类，因此以工厂懒初始化方式挂载
  return {
    harness: { current: null as VirtualObrHarness | null },
    obrMock: { current: null as ReturnType<VirtualObrHarness['createObrMock']> | null },
  };
});

// 轻量浏览器全局替身（用于 crossIframeBridge / storage url 解析）
const memLocal = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (memLocal.has(k) ? memLocal.get(k)! : null),
    setItem: (k: string, v: string) => memLocal.set(k, String(v)),
    removeItem: (k: string) => memLocal.delete(k),
    clear: () => memLocal.clear(),
  },
  configurable: true,
});
Object.defineProperty(globalThis, 'window', {
  value: {
    location: {
      origin: 'https://virtual.obr.test',
      pathname: '/index.html',
      href: 'https://virtual.obr.test/index.html',
    },
    screen: { availWidth: 1920, availHeight: 1080, width: 1920, height: 1080 },
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
  },
  configurable: true,
});

vi.mock('@owlbear-rodeo/sdk', async () => {
  const mod = await import('./virtual-obr-harness');
  const h = new mod.VirtualObrHarness();
  const m = h.createObrMock();
  harness.current = h;
  obrMock.current = m;
  return { default: m };
});

vi.mock('../src/obr/tokenHudRenderer', () => ({
  syncTokenHud: vi.fn(async () => {}),
}));

vi.mock('../src/obr/background', () => ({
  openExtensionModal: vi.fn(async () => {}),
}));

import {
  commitDamageToToken,
  activateDamoclesInRoster,
} from '../src/obr/damagePipeline';
import {
  advanceCombatTurn,
  executeBlockSwapTurn,
  executeReadyJumpInTurn,
  revealHiddenInitiativeEntry,
  toggleInitiativeEntryHidden,
} from '../src/obr/turnSettlement';
import { recordAggroEventsBatch } from '../src/obr/aggroTracker';
import { recordCombatStat } from '../src/obr/combatStatsTracker';
import { writeTokenCombat } from '../src/obr/storage';
import { applyHealToToken, applyStressToToken } from '../src/rules/statusRules';
import { buildAggroTargetSummaries } from '../src/rules/aggroRules';
import { computeActionsMeta, consumeActionInTurn } from '../src/rules/actionStateMachine';
import { createEmptySceneCombat } from '../src/rules/constants';
import { mergeUnitStatsDelta, createEmptyUnitStats } from '../src/rules/combatStatsRules';

function getHarness(): VirtualObrHarness {
  if (!harness.current) throw new Error('VirtualObrHarness not initialized');
  return harness.current;
}

describe('第 2 层内存虚拟枭熊全流程战斗轮模拟测试 (Virtual OBR E2E)', () => {
  beforeEach(() => {
    memLocal.clear();
    getHarness().reset();
    vi.restoreAllMocks();
  });

  it('剧本 1：完整攻防 + 达摩克里斯激活 + 濒死落盘早于广播 + 急救清瘫痪 + 怪物反击仇恨时间窗闭环', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc', {
      feats: ['red_blade', 'damocles'],
      damocles: 'armed',
    });
    const pcLily = makeSimProfile('pc_lily', '莉莉', 'pc', {
      feats: ['enhanced_first_aid', 'team_tactical_swap'],
    });
    const bossWarden = makeSimProfile('npc_warden', '锈钟典狱长', 'npc', {
      combatTier: 'elite',
      hasRedCircle: true,
      scFormula: '1/1d10',
      scBehaviorMode: 'predator',
    });

    const roster = h.seedRoster([pcBill, pcLily, bossWarden]);
    h.addToken({
      id: 'tok_bill',
      name: '比尔',
      position: { x: 0, y: 0 },
      state: makeSimTokenState('pc_bill', 'pc', { hp: 12, maxHp: 14, armor: 1 }),
    });
    h.addToken({
      id: 'tok_lily',
      name: '莉莉',
      position: { x: 150, y: 0 },
      state: makeSimTokenState('pc_lily', 'pc', { hp: 14, maxHp: 14, armor: 0 }),
    });
    h.addToken({
      id: 'tok_warden',
      name: '锈钟典狱长',
      position: { x: 0, y: 150 },
      state: makeSimTokenState('npc_warden', 'enemy', { hp: 24, maxHp: 24, armor: 2 }),
    });

    const initialCombat = {
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      tier: 'elite' as const,
      entries: [
        { tokenId: 'tok_bill', charId: 'pc_bill', dex: 70, tieBreaker: 10, faction: 'pc' as const, isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_warden', charId: 'npc_warden', dex: 60, tieBreaker: 10, faction: 'enemy' as const, isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_lily', charId: 'pc_lily', dex: 50, tieBreaker: 10, faction: 'pc' as const, isDelayed: false, actedInSurprise: false },
      ],
    };
    h.seedSceneCombat(initialCombat);

    // 1) 比尔回合：攻击典狱长实扣 5 HP（原始 7 - 护甲 2），自动记仇恨与战报
    const hitBoss = await commitDamageToToken({
      targetTokenId: 'tok_warden',
      targetState: h.getTokenState('tok_warden'),
      targetProfile: bossWarden,
      targetName: '锈钟典狱长',
      rawDamage: 7,
      fromEnemyAttack: false,
      sourceLabel: '比尔·手枪射击',
      combatRound: 1,
      combatActive: true,
      roster,
      attacker: { tokenId: 'tok_bill', name: '比尔', faction: 'pc' },
    });
    expect(hitBoss.outcome.actualHpLoss).toBe(5);
    expect(h.getTokenState('tok_warden').hp).toBe(19);

    await recordCombatStat({
      tokenId: 'tok_bill',
      charId: 'pc_bill',
      name: '比尔',
      faction: 'pc',
      delta: { attacks: 1, hits: 1, damageDealt: 5, singleHitDamage: 5 },
    });

    // 2) 切到典狱长回合（即便传入旧 initialCombat 快照，patchSceneCombat 仍保留了刚才写的仇恨与战报！）
    const combatOnBossTurn = await advanceCombatTurn(initialCombat, h.getRoster());
    expect(combatOnBossTurn.activeIndex).toBe(1);
    expect((combatOnBossTurn.aggroEvents ?? []).length).toBe(1);
    expect(combatOnBossTurn.combatStats?.['tok_bill']?.damageDealt).toBe(5);

    // 3) 典狱长回合内：攻击比尔，先打掉 12 HP 使其归零进濒死 + 激活达摩克里斯，再补一刀触发濒死检定
    const bossHit1 = await commitDamageToToken({
      targetTokenId: 'tok_bill',
      targetState: h.getTokenState('tok_bill'),
      targetProfile: h.getRoster().characters['pc_bill'],
      targetName: '比尔',
      rawDamage: 13, // 13 - 1护甲 = 12 实扣 -> HP 归零
      fromEnemyAttack: true,
      sourceLabel: '锈钟典狱长·重锤',
      combatRound: 1,
      combatActive: true,
      roster: h.getRoster(),
    });
    expect(bossHit1.outcome.enteredDyingNow).toBe(true);
    expect(h.getRoster().characters['pc_bill'].damocles).toBe('activated');
    expect(h.getTokenState('tok_bill').redBladeStacks).toBe(1);

    // 紧接着典狱长再追击一击触发濒死检定（验证落盘 seq 严格早于 PROMPT_DYING_CHECK 广播 seq）
    const timelineStartLen = h.timeline.length;
    await commitDamageToToken({
      targetTokenId: 'tok_bill',
      targetState: h.getTokenState('tok_bill'),
      targetProfile: h.getRoster().characters['pc_bill'],
      targetName: '比尔',
      rawDamage: 3,
      fromEnemyAttack: true,
      sourceLabel: '锈钟典狱长·踩踏',
      combatRound: 1,
      combatActive: true,
      roster: h.getRoster(),
    });
    const recent = h.timeline.slice(timelineStartLen);
    const writeRec = recent.find((e) => e.kind === 'token_write' && e.tokenId === 'tok_bill');
    const promptRec = recent.find(
      (e) => e.kind === 'broadcast' && e.broadcastType === 'PROMPT_DYING_CHECK'
    );
    expect(writeRec).toBeDefined();
    expect(promptRec).toBeDefined();
    expect(writeRec!.seq).toBeLessThan(promptRec!.seq);
    expect(writeRec!.dyingCheckCountAfter).toBe(1);

    // 怪物回合内：莉莉借机/反击打中典狱长 4 HP（记入仇恨流）
    await new Promise((r) => setTimeout(r, 5));
    await commitDamageToToken({
      targetTokenId: 'tok_warden',
      targetState: h.getTokenState('tok_warden'),
      targetProfile: bossWarden,
      targetName: '锈钟典狱长',
      rawDamage: 6,
      fromEnemyAttack: false,
      sourceLabel: '莉莉·近战反击',
      combatRound: 1,
      combatActive: true,
      roster: h.getRoster(),
      attacker: { tokenId: 'tok_lily', name: '莉莉', faction: 'pc' },
    });

    // 4) 切到莉莉回合：莉莉强化急救拉起比尔 -> 必须同时清除 dying 与 paralyzed
    const combatOnLilyTurn = await advanceCombatTurn(h.getSceneCombat(), h.getRoster());
    expect(combatOnLilyTurn.activeIndex).toBe(2);

    const healRes = applyHealToToken(h.getTokenState('tok_bill'), 2, {
      clearBleeding: true,
      isFirstAidRevive: true,
      enhancedFirstAid: true,
    });
    await writeTokenCombat('tok_bill', () => healRes.nextToken);
    expect(h.getTokenState('tok_bill').hp).toBe(2);
    expect(h.getTokenState('tok_bill').statuses.map((s) => s.id)).not.toContain('dying');
    expect(h.getTokenState('tok_bill').statuses.map((s) => s.id)).not.toContain('paralyzed');
    expect(h.getTokenState('tok_bill').firstAidReviveCount).toBe(1);

    // 5) 轮转回第 2 轮比尔回合 -> 再切到第 2 轮典狱长回合，验证仇恨研判窗口捕获到了第 1 轮怪物回合内的莉莉反击伤害！
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr) => {
      if (arr instanceof Uint32Array) arr[0] = 50; // d100 = 51，避免达摩克里斯落剑
      return arr;
    });
    await advanceCombatTurn(h.getSceneCombat(), h.getRoster()); // -> 第 2 轮比尔
    const combatRound2Boss = await advanceCombatTurn(h.getSceneCombat(), h.getRoster()); // -> 第 2 轮典狱长
    expect(combatRound2Boss.round).toBe(2);
    expect(combatRound2Boss.activeIndex).toBe(1);

    const aggroCheck = combatRound2Boss.aggroCheckSetup;
    expect(aggroCheck?.active).toBe(true);

    const summary = buildAggroTargetSummaries({
      monsterTokenId: 'tok_warden',
      monsterReachGrids: 1,
      candidates: [
        {
          tokenId: 'tok_bill',
          charId: 'pc_bill',
          name: '比尔',
          kind: 'pc',
          state: h.getTokenState('tok_bill'),
          distanceGrids: 1,
        },
        {
          tokenId: 'tok_lily',
          charId: 'pc_lily',
          name: '莉莉',
          kind: 'pc',
          state: h.getTokenState('tok_lily'),
          distanceGrids: 1,
        },
      ],
      events: combatRound2Boss.aggroEvents ?? [],
      sinceTs: aggroCheck?.sinceTs ?? 0,
    });
    const lilyRow = summary.rows.find((r) => r.tokenId === 'tok_lily');
    expect(lilyRow?.damageToMonster).toBe(4);

    h.assertGlobalInvariants(new Set(['pc_bill']));
  });

  it('剧本 2：patchSceneCombat 串行锁并发压测（12 并发仇恨 + 12 并发战报 + 切回合零丢包）', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc');
    const boss = makeSimProfile('npc_boss', '雾中巨影', 'npc');
    h.seedRoster([pcBill, boss]);
    h.addToken({ id: 'tok_bill', name: '比尔', state: makeSimTokenState('pc_bill', 'pc') });
    h.addToken({ id: 'tok_boss', name: '雾中巨影', state: makeSimTokenState('npc_boss', 'enemy') });

    const baseCombat = {
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      entries: [
        { tokenId: 'tok_bill', charId: 'pc_bill', dex: 65, tieBreaker: 1, faction: 'pc' as const, isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_boss', charId: 'npc_boss', dex: 50, tieBreaker: 1, faction: 'enemy' as const, isDelayed: false, actedInSurprise: false },
      ],
    };
    h.seedSceneCombat(baseCombat);

    const tasks: Array<Promise<unknown>> = [];
    for (let i = 0; i < 12; i += 1) {
      tasks.push(
        recordAggroEventsBatch([
          {
            actorTokenId: 'tok_bill',
            actorName: '比尔',
            targetTokenId: 'tok_boss',
            targetName: '雾中巨影',
            kind: 'damage',
            amount: 2,
            summary: `并发打击#${i + 1}`,
          },
        ])
      );
      tasks.push(
        recordCombatStat({
          tokenId: 'tok_bill',
          charId: 'pc_bill',
          name: '比尔',
          faction: 'pc',
          delta: { attacks: 1, hits: 1, damageDealt: 2, singleHitDamage: 2 },
        })
      );
    }
    // 同时以旧快照触发切回合
    tasks.push(advanceCombatTurn(baseCombat, h.getRoster()));
    await Promise.all(tasks);

    const finalCombat = h.getSceneCombat();
    expect((finalCombat.aggroEvents ?? []).length).toBe(12);
    expect(finalCombat.combatStats?.['tok_bill']?.damageDealt).toBe(24);
    expect(finalCombat.combatStats?.['tok_bill']?.attacks).toBe(12);
    expect(finalCombat.activeIndex).toBe(1);
  });

  it('剧本 3：准备动作插队结算交回回合 + 回合末持续伤濒死落盘严格早于广播', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc');
    const enemy = makeSimProfile('npc_ghoul', '食尸鬼', 'npc');
    const roster = h.seedRoster([pcBill, enemy]);

    h.addToken({
      id: 'tok_bill',
      name: '比尔',
      state: makeSimTokenState('pc_bill', 'pc', {
        hp: 0,
        maxHp: 14,
        statuses: [{ id: 'dying' }, { id: 'paralyzed' }, { id: 'bleeding' }],
        readyAction: {
          active: true,
          triggerText: '食尸鬼靠近',
          preparedAction: '开枪射击',
          hadMovedBeforeReady: false,
        },
      }),
    });
    h.addToken({
      id: 'tok_ghoul',
      name: '食尸鬼',
      state: makeSimTokenState('npc_ghoul', 'enemy', { hp: 15, maxHp: 15 }),
    });

    const combat = {
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0, // 当前为食尸鬼行动
      entries: [
        { tokenId: 'tok_ghoul', charId: 'npc_ghoul', dex: 70, tieBreaker: 1, faction: 'enemy' as const, isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_bill', charId: 'pc_bill', dex: 60, tieBreaker: 1, faction: 'pc' as const, isDelayed: false, actedInSurprise: false },
      ],
    };
    h.seedSceneCombat(combat);

    // 1) 比尔触发准备动作插队并自动交回回合给食尸鬼
    const jump = await executeReadyJumpInTurn({
      combat: h.getSceneCombat(),
      index: 1,
      roster,
      autoReturnToActive: true,
      resolvedNote: '准备射击命中',
    });
    expect(jump.nextCombat.entries[0].tokenId).toBe('tok_bill');
    expect(jump.nextCombat.entries[1].tokenId).toBe('tok_ghoul');
    expect(jump.nextCombat.activeIndex).toBe(1); // 回合交回食尸鬼
    expect(h.getTokenState('tok_bill').readyAction).toBeUndefined();

    // 2) 把当前位切到 0 HP 且带 bleeding 的比尔，再执行结束回合 -> 持续出血触发濒死检定且写盘早于广播
    h.seedSceneCombat({ ...jump.nextCombat, activeIndex: 0 });
    const startIdx = h.timeline.length;
    await advanceCombatTurn(h.getSceneCombat(), roster);
    const slice = h.timeline.slice(startIdx);
    const writeEv = slice.find((x) => x.kind === 'token_write' && x.tokenId === 'tok_bill');
    const dyingPromptEv = slice.find(
      (x) => x.kind === 'broadcast' && x.broadcastType === 'PROMPT_DYING_CHECK'
    );
    expect(writeEv).toBeDefined();
    expect(dyingPromptEv).toBeDefined();
    expect(writeEv!.seq).toBeLessThan(dyingPromptEv!.seq);
    expect(writeEv!.dyingCheckCountAfter).toBe(1);
  });

  it('剧本 4：达摩克里斯激活后回合末 d100 落剑(01-05)完整状态跃迁', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc', {
      feats: ['damocles'],
      damocles: 'armed',
    });
    const enemy = makeSimProfile('npc_cultist', '教徒', 'npc');
    const roster = h.seedRoster([pcBill, enemy]);

    h.addToken({
      id: 'tok_bill',
      name: '比尔',
      state: makeSimTokenState('pc_bill', 'pc', { hp: 10, maxHp: 14, armor: 0 }),
    });
    h.addToken({
      id: 'tok_cultist',
      name: '教徒',
      state: makeSimTokenState('npc_cultist', 'enemy', { hp: 12, maxHp: 12 }),
    });
    h.seedSceneCombat({
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      entries: [
        { tokenId: 'tok_bill', charId: 'pc_bill', dex: 65, tieBreaker: 1, faction: 'pc', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_cultist', charId: 'npc_cultist', dex: 50, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false },
      ],
    });

    // 先由统一辅助激活达摩克里斯
    const actRes = await activateDamoclesInRoster(roster, pcBill, true);
    expect(actRes.activated).toBe(true);
    expect(h.getRoster().characters['pc_bill'].damocles).toBe('activated');

    // 锁定随机数使 rollDie(100) === 3（01-05 触发落剑：1 + (2 % 100) = 3）
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr) => {
      if (arr instanceof Uint32Array) arr[0] = 2;
      return arr;
    });
    const startIdx = h.timeline.length;
    await advanceCombatTurn(h.getSceneCombat(), h.getRoster());

    expect(h.getRoster().characters['pc_bill'].damocles).toBe('fallen');
    const billState = h.getTokenState('tok_bill');
    expect(billState.hp).toBe(0);
    expect(billState.statuses.map((s) => s.id)).toEqual(
      expect.arrayContaining(['dying', 'paralyzed'])
    );

    const slice = h.timeline.slice(startIdx);
    const writeEv = slice.find((x) => x.kind === 'token_write' && x.tokenId === 'tok_bill');
    const promptEv = slice.find(
      (x) => x.kind === 'broadcast' && x.broadcastType === 'PROMPT_DYING_CHECK'
    );
    expect(writeEv).toBeDefined();
    expect(promptEv).toBeDefined();
    expect(writeEv!.seq).toBeLessThan(promptEv!.seq);
  });

  it('剧本 5：60 轮多角色随机蒙特卡洛战斗模拟器（全程不变量与并发统计守恒自检）', async () => {
    const h = getHarness();
    // 确定性伪随机生成器（LCG），同时接管 Math.random 与 crypto.getRandomValues 确保 100% 可复现
    let seed = 20261208;
    const nextUint32 = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed;
    };
    const nextRand = () => nextUint32() / 0x100000000;
    vi.spyOn(Math, 'random').mockImplementation(nextRand);
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr) => {
      if (arr instanceof Uint32Array) {
        for (let i = 0; i < arr.length; i += 1) arr[i] = nextUint32();
      }
      return arr;
    });

    const pcA = makeSimProfile('pc_a', '侦探A', 'pc', {
      feats: ['sixth_sense', 'red_blade', 'guardian_body', 'damocles', 'team_vanguard_step'],
      damocles: 'armed',
    });
    const pcB = makeSimProfile('pc_b', '医生B', 'pc', {
      feats: ['enhanced_first_aid', 'grenadier', 'ricochet_shot', 'team_tactical_swap'],
    });
    const enemy1 = makeSimProfile('npc_1', '食尸鬼甲', 'npc', { combatTier: 'minion' });
    const enemy2 = makeSimProfile('npc_2', '典狱长乙', 'npc', {
      combatTier: 'elite',
      hasRedCircle: true,
      scFormula: '1/1d10',
      scBehaviorMode: 'predator',
    });

    h.seedRoster([pcA, pcB, enemy1, enemy2]);
    h.addToken({ id: 'tok_a', name: '侦探A', state: makeSimTokenState('pc_a', 'pc', { hp: 14, maxHp: 14, armor: 1 }) });
    h.addToken({ id: 'tok_b', name: '医生B', state: makeSimTokenState('pc_b', 'pc', { hp: 14, maxHp: 14, armor: 0 }) });
    h.addToken({ id: 'tok_e1', name: '食尸鬼甲', state: makeSimTokenState('npc_1', 'enemy', { hp: 40, maxHp: 40, armor: 1 }) });
    h.addToken({ id: 'tok_e2', name: '典狱长乙', state: makeSimTokenState('npc_2', 'enemy', { hp: 50, maxHp: 50, armor: 2 }) });

    h.seedSceneCombat({
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      tier: 'elite',
      entries: [
        { tokenId: 'tok_a', charId: 'pc_a', dex: 75, tieBreaker: 1, faction: 'pc', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_e1', charId: 'npc_1', dex: 65, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_b', charId: 'pc_b', dex: 60, tieBreaker: 1, faction: 'pc', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_e2', charId: 'npc_2', dex: 50, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false },
      ],
    });

    const armedStart = new Set(['pc_a']);
    let expectedPcADamage = 0;

    for (let step = 0; step < 60; step += 1) {
      const combat = h.getSceneCombat();
      const activeEntry = combat.entries[combat.activeIndex];
      const actorState = h.getTokenState(activeEntry.tokenId);
      const actorProf = h.getRoster().characters[activeEntry.charId];

      // 检验动作状态机在任意中间状态下都可无报错推导
      const meta = computeActionsMeta({
        token: actorState,
        profile: actorProf,
        nearbyHumanAllies: 1,
        isSurpriseRound: false,
      });
      expect(meta.actions.length).toBeGreaterThan(0);

      const roll = nextRand();
      if (activeEntry.faction === 'pc') {
        if (roll < 0.55) {
          // 攻击敌方
          const targetId = nextRand() < 0.5 ? 'tok_e1' : 'tok_e2';
          const targetState = h.getTokenState(targetId);
          if (targetState.hp > 0) {
            const raw = Math.floor(nextRand() * 6) + 2;
            const res = await commitDamageToToken({
              targetTokenId: targetId,
              targetState,
              targetProfile: h.getRoster().characters[targetState.charId],
              targetName: targetId,
              rawDamage: raw,
              fromEnemyAttack: false,
              sourceLabel: `${actorProf.name}·模拟攻击`,
              combatRound: combat.round,
              combatActive: true,
              roster: h.getRoster(),
              attacker: { tokenId: activeEntry.tokenId, name: actorProf.name, faction: 'pc' },
            });
            if (activeEntry.tokenId === 'tok_a') {
              expectedPcADamage += res.outcome.actualHpLoss;
              await recordCombatStat({
                tokenId: 'tok_a',
                charId: 'pc_a',
                name: '侦探A',
                faction: 'pc',
                delta: {
                  attacks: 1,
                  hits: res.outcome.actualHpLoss > 0 ? 1 : 0,
                  damageDealt: res.outcome.actualHpLoss,
                  singleHitDamage: res.outcome.actualHpLoss,
                },
              });
            }
          }
        } else if (roll < 0.8) {
          // 急救队友或自己
          const patientId = h.getTokenState('tok_a').hp < h.getTokenState('tok_b').hp ? 'tok_a' : 'tok_b';
          const healOut = applyHealToToken(h.getTokenState(patientId), 2, {
            clearBleeding: true,
            isFirstAidRevive: true,
            enhancedFirstAid: Boolean(actorProf.feats.includes('enhanced_first_aid')),
          });
          await writeTokenCombat(patientId, () => healOut.nextToken);
        } else {
          // 模拟压力增减与消耗标准动作
          const stressOut = applyStressToToken(actorState, actorProf, Math.floor(nextRand() * 8) - 2);
          const stdAct = meta.actions.find((a) => a.slot === 'standard' && a.enabled);
          const nextTurn = stdAct ? consumeActionInTurn(stressOut.nextToken.turn, stdAct) : stressOut.nextToken.turn;
          await writeTokenCombat(activeEntry.tokenId, () => ({
            ...stressOut.nextToken,
            turn: nextTurn,
          }));
        }
      } else {
        // 敌方行动：随机打一个 PC
        const targetId = nextRand() < 0.5 ? 'tok_a' : 'tok_b';
        const targetState = h.getTokenState(targetId);
        const raw = Math.floor(nextRand() * 5) + 1;
        await commitDamageToToken({
          targetTokenId: targetId,
          targetState,
          targetProfile: h.getRoster().characters[targetState.charId],
          targetName: targetId,
          rawDamage: raw,
          fromEnemyAttack: true,
          sourceLabel: `${actorProf.name}·猛击`,
          combatRound: combat.round,
          combatActive: true,
          roster: h.getRoster(),
        });
      }

      // 每步推进回合前与推进回合后均执行全套全局不变量校验
      h.assertGlobalInvariants(armedStart);
      await advanceCombatTurn(h.getSceneCombat(), h.getRoster());
      h.assertGlobalInvariants(armedStart);
    }

    // 断言 60 轮结束后统计与按 charId 合并守恒
    const finalStats = h.getSceneCombat().combatStats?.['tok_a'];
    expect(finalStats?.damageDealt ?? 0).toBe(expectedPcADamage);
    const merged = mergeUnitStatsDelta(
      createEmptyUnitStats('tok_a', 'pc_a', '侦探A'),
      { damageDealt: finalStats?.damageDealt ?? 0 }
    );
    expect(merged.damageDealt).toBe(expectedPcADamage);

    // 审计全 60 轮时间线中每一条 PROMPT_DYING_CHECK 广播：落盘 seq 必须严格早于广播 seq 且血量为 0
    for (const ev of h.timeline) {
      if (ev.kind === 'broadcast' && ev.broadcastType === 'PROMPT_DYING_CHECK') {
        const payload = ev.payload as { targetTokenId?: string };
        const priorWrites = h.timeline.filter(
          (w) =>
            w.kind === 'token_write' &&
            w.tokenId === payload.targetTokenId &&
            w.seq < ev.seq
        );
        expect(priorWrites.length).toBeGreaterThan(0);
        const lastWriteBeforePrompt = priorWrites[priorWrites.length - 1];
        expect(lastWriteBeforePrompt.hpAfter).toBe(0);
      }
    }
  });

  it('剧本 6：先攻块切手 (executeBlockSwapTurn) 在旧快照下不得覆盖并发写入的仇恨与战报', async () => {
    const h = getHarness();
    const pcA = makeSimProfile('pc_a', '比尔', 'pc');
    const pcB = makeSimProfile('pc_b', '莉莉', 'pc');
    const boss = makeSimProfile('npc_boss', '典狱长', 'npc');
    const roster = h.seedRoster([pcA, pcB, boss]);

    h.addToken({ id: 'tok_a', name: '比尔', state: makeSimTokenState('pc_a', 'pc') });
    h.addToken({ id: 'tok_b', name: '莉莉', state: makeSimTokenState('pc_b', 'pc') });
    h.addToken({ id: 'tok_boss', name: '典狱长', state: makeSimTokenState('npc_boss', 'enemy') });

    const staleCombat = {
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      entries: [
        { tokenId: 'tok_a', charId: 'pc_a', dex: 75, tieBreaker: 1, faction: 'pc' as const, isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_b', charId: 'pc_b', dex: 70, tieBreaker: 1, faction: 'pc' as const, isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_boss', charId: 'npc_boss', dex: 50, tieBreaker: 1, faction: 'enemy' as const, isDelayed: false, actedInSurprise: false },
      ],
    };
    h.seedSceneCombat(staleCombat);

    // 切手前写入一条并发仇恨与战报统计
    await recordAggroEventsBatch([
      {
        actorTokenId: 'tok_a',
        actorName: '比尔',
        targetTokenId: 'tok_boss',
        targetName: '典狱长',
        kind: 'damage',
        amount: 6,
        summary: '开局狙击',
      },
    ]);
    await recordCombatStat({
      tokenId: 'tok_a',
      charId: 'pc_a',
      name: '比尔',
      faction: 'pc',
      delta: { attacks: 1, hits: 1, damageDealt: 6, singleHitDamage: 6 },
    });

    // 使用过期的 staleCombat 快照调用 executeBlockSwapTurn（把莉莉换到当前位）
    const swapped = await executeBlockSwapTurn({
      combat: staleCombat,
      targetIndex: 1,
      roster,
    });
    expect(swapped.entries[0].tokenId).toBe('tok_b');
    expect((swapped.aggroEvents ?? []).length).toBe(1);
    expect(swapped.combatStats?.['tok_a']?.damageDealt).toBe(6);
  });

  it('剧本 7：突袭轮（第 0 轮）自动跳过未察觉单位，第 1 常规轮才解除其突袭措手不及', async () => {
    const h = getHarness();
    const pcAware = makeSimProfile('pc_a', '警觉者', 'pc');
    const pcUnaware = makeSimProfile('pc_b', '懵懂者', 'pc');
    const enemy = makeSimProfile('npc_e', '伏击怪', 'npc');
    const roster = h.seedRoster([pcAware, pcUnaware, enemy]);

    h.addToken({ id: 'tok_a', name: '警觉者', state: makeSimTokenState('pc_a', 'pc') });
    h.addToken({
      id: 'tok_b',
      name: '懵懂者',
      state: makeSimTokenState('pc_b', 'pc', {
        turn: {
          ...makeSimTokenState('pc_b', 'pc').turn,
          flatFooted: {
            surprise: true,
            reactionExhausted: false,
            redCircleLocked: false,
            feint: false,
            statusLock: false,
          },
        },
      }),
    });
    h.addToken({ id: 'tok_e', name: '伏击怪', state: makeSimTokenState('npc_e', 'enemy') });

    h.seedSceneCombat({
      ...createEmptySceneCombat(),
      active: true,
      round: 0,
      activeIndex: 0,
      entries: [
        { tokenId: 'tok_a', charId: 'pc_a', dex: 75, tieBreaker: 1, faction: 'pc', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_b', charId: 'pc_b', dex: 65, tieBreaker: 1, faction: 'pc', isDelayed: false, actedInSurprise: true },
        { tokenId: 'tok_e', charId: 'npc_e', dex: 50, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false },
      ],
    });

    // 第 0 轮：警觉者结束回合 -> 自动跳过懵懂者直达伏击怪，懵懂者保持突袭措手不及
    const step1 = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(step1.round).toBe(0);
    expect(step1.activeIndex).toBe(2);
    expect(h.getTokenState('tok_b').turn.flatFooted.surprise).toBe(true);

    // 伏击怪结束回合 -> 进入第 1 常规轮（activeIndex=0 警觉者），所有 actedInSurprise 重置为 false
    const step2 = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(step2.round).toBe(1);
    expect(step2.activeIndex).toBe(0);
    expect(step2.entries[1].actedInSurprise).toBe(false);

    // 第 1 常规轮警觉者结束 -> 轮到懵懂者，突袭措手不及解除
    const step3 = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(step3.activeIndex).toBe(1);
    expect(h.getTokenState('tok_b').turn.flatFooted.surprise).toBe(false);
  });

  it('剧本 8：多动 Boss (2动/轮) 一轮仅结算 1 次流血 + 切回合自动跳过死怪与地图被删棋子', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc');
    const boss = makeSimProfile('npc_boss', '双动巨怪', 'npc', { turnsPerRound: 2 });
    const minionDead = makeSimProfile('npc_dead', '阵亡小怪', 'npc');
    const roster = h.seedRoster([pcBill, boss, minionDead]);

    h.addToken({ id: 'tok_bill', name: '比尔', state: makeSimTokenState('pc_bill', 'pc') });
    h.addToken({
      id: 'tok_boss',
      name: '双动巨怪',
      state: makeSimTokenState('npc_boss', 'enemy', {
        hp: 20,
        maxHp: 24,
        statuses: [{ id: 'bleeding' }],
      }),
    });
    h.addToken({
      id: 'tok_dead',
      name: '阵亡小怪',
      state: makeSimTokenState('npc_dead', 'enemy', { hp: 0, maxHp: 10 }),
    });
    // tok_deleted 不存在于地图（模拟已被 KP 删除的残余先攻条目）

    h.seedSceneCombat({
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      entries: [
        { tokenId: 'tok_boss', charId: 'npc_boss', dex: 80, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false, turnSlot: 1, turnTotal: 2 },
        { tokenId: 'tok_dead', charId: 'npc_dead', dex: 70, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_deleted', charId: 'npc_dead', dex: 65, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_bill', charId: 'pc_bill', dex: 60, tieBreaker: 1, faction: 'pc', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_boss', charId: 'npc_boss', dex: 40, tieBreaker: 1, faction: 'enemy', isDelayed: false, actedInSurprise: false, turnSlot: 2, turnTotal: 2 },
      ],
    });

    // 1) Boss 第 1 动结束：不应扣流血，且自动跳过已阵亡小怪和已删棋子，直达比尔（activeIndex=3）
    const afterBoss1 = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(h.getTokenState('tok_boss').hp).toBe(20);
    expect(afterBoss1.activeIndex).toBe(3);

    // 2) 比尔结束 -> 切到 Boss 第 2 动（activeIndex=4）
    const onBoss2 = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(onBoss2.activeIndex).toBe(4);

    // 3) Boss 第 2 动（本轮末动）结束：精确扣 1 次流血（20 -> 19），且未看破血量迷雾绝不泄露 "19/24"
    const logLenBefore = h.broadcasts.length;
    const afterBoss2 = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(h.getTokenState('tok_boss').hp).toBe(19);
    expect(afterBoss2.round).toBe(2);
    expect(afterBoss2.activeIndex).toBe(0);

    const bleedLog = h.broadcasts
      .slice(logLenBefore)
      .find(
        (b) =>
          b.type === 'LOG' &&
          'entry' in b &&
          typeof b.entry.title === 'string' &&
          b.entry.title.includes('回合末【出血】')
      );
    expect(bleedLog).toBeDefined();
    if (bleedLog && bleedLog.type === 'LOG') {
      expect(bleedLog.entry.detail).toContain('伤势：');
      expect(bleedLog.entry.detail).not.toContain('19/24');
    }
  });

  it('剧本 9：真 PL 端无房间名册写权限时，达摩克里斯激活降级提示但不中断棋子扣血与濒死广播', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc', {
      feats: ['damocles'],
      damocles: 'armed',
    });
    const roster = h.seedRoster([pcBill]);
    h.addToken({
      id: 'tok_bill',
      name: '比尔',
      state: makeSimTokenState('pc_bill', 'pc', { hp: 0, maxHp: 14, armor: 0, statuses: [{ id: 'dying' }, { id: 'paralyzed' }] }),
    });

    // 模拟真 PL 浏览器角色且 room.setMetadata 抛出权限拒绝
    if (!obrMock.current) throw new Error('obrMock missing');
    obrMock.current.player.getRole.mockResolvedValueOnce('PLAYER');
    obrMock.current.room.setMetadata.mockRejectedValueOnce(new Error('Permission denied: GM only'));

    const res = await commitDamageToToken({
      targetTokenId: 'tok_bill',
      targetState: h.getTokenState('tok_bill'),
      targetProfile: pcBill,
      targetName: '比尔',
      rawDamage: 2,
      fromEnemyAttack: true,
      sourceLabel: '敌方追击',
      combatRound: 1,
      combatActive: true,
      roster,
    });

    // 主链路绝不崩溃：棋子落盘成功、濒死次数递增、PROMPT_DYING_CHECK 正常广播，并给出非阻断告警
    expect(res.writeFailed).toBe(false);
    expect(h.getTokenState('tok_bill').dyingCheckCount).toBe(1);
    expect(h.broadcasts.some((b) => b.type === 'PROMPT_DYING_CHECK')).toBe(true);
    expect(h.notifications.some((n) => n.message.includes('无房间档案写入权限'))).toBe(true);
  });

  it('剧本 10：隐藏敌人先攻位切回合静默跳过不剧透，偷袭现身一键插队并挂 ambushReady', async () => {
    const h = getHarness();
    const pcBill = makeSimProfile('pc_bill', '比尔', 'pc');
    const pcFrost = makeSimProfile('pc_frost', '弗罗斯特', 'pc');
    const hiddenMower = makeSimProfile('npc_mower', '活化割草机', 'npc', { hasRedCircle: true });
    const roster = h.seedRoster([pcBill, pcFrost, hiddenMower]);

    h.addToken({ id: 'tok_bill', name: '比尔', state: makeSimTokenState('pc_bill', 'pc') });
    h.addToken({ id: 'tok_frost', name: '弗罗斯特', state: makeSimTokenState('pc_frost', 'pc') });
    h.addToken({ id: 'tok_mower', name: '活化割草机', state: makeSimTokenState('npc_mower', 'enemy') });

    h.seedSceneCombat({
      ...createEmptySceneCombat(),
      active: true,
      round: 1,
      activeIndex: 0,
      entries: [
        { tokenId: 'tok_bill', charId: 'pc_bill', dex: 75, tieBreaker: 10, faction: 'pc', isDelayed: false, actedInSurprise: false },
        { tokenId: 'tok_mower', charId: 'npc_mower', dex: 65, tieBreaker: 10, faction: 'enemy', isDelayed: false, actedInSurprise: false, hiddenFromPlayers: true },
        { tokenId: 'tok_frost', charId: 'pc_frost', dex: 55, tieBreaker: 10, faction: 'pc', isDelayed: false, actedInSurprise: false },
      ],
    });

    // 1. 比尔结束回合：应静默跳过隐藏的活化割草机，直接切给弗罗斯特，不聚焦也不弹红圈仇恨窗
    const afterSkip = await advanceCombatTurn(h.getSceneCombat(), roster);
    expect(afterSkip.entries[afterSkip.activeIndex].tokenId).toBe('tok_frost');
    expect(afterSkip.aggroCheckSetup).toBeUndefined();
    expect(
      h.broadcasts.some((b) => b.type === 'FOCUS_TOKEN' && b.tokenId === 'tok_mower')
    ).toBe(false);

    // 2. KP 点击「偷袭现身」：活化割草机取消隐藏、插队至当前行动位（弗罗斯特顺延至下一位）并自动挂载 ambushReady
    const revealed = await revealHiddenInitiativeEntry({
      combat: h.getSceneCombat(),
      tokenId: 'tok_mower',
      roster,
      ambushJumpIn: true,
    });
    expect(revealed.nextCombat.entries[revealed.nextCombat.activeIndex].tokenId).toBe('tok_mower');
    expect(revealed.nextCombat.entries[revealed.nextCombat.activeIndex].hiddenFromPlayers).toBeUndefined();
    expect(revealed.nextCombat.entries[revealed.nextCombat.activeIndex + 1].tokenId).toBe('tok_frost');
    expect(h.getTokenState('tok_mower').ambushReady).toBe(true);

    // 3. KP 再次将其隐藏：应静默把行动位顺延给下一个可见单位且不发全桌广播
    const broadcastCountBeforeHide = h.broadcasts.length;
    const reHidden = await toggleInitiativeEntryHidden({
      combat: h.getSceneCombat(),
      tokenId: 'tok_mower',
      hidden: true,
    });
    expect(reHidden.entries[reHidden.activeIndex].tokenId).toBe('tok_frost');
    expect(h.broadcasts.length).toBe(broadcastCountBeforeHide);
  });
});
