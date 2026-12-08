import { describe, expect, it } from 'vitest';
import {
  buildGuideBubbleMessage,
  CLIPPY_DEEP_GUIDES,
  evaluateAutoTrigger,
  evaluateRollQuip,
  shouldIncomingBubbleReplace,
  type ClippyBubbleMessage,
  type ClippyContextSnapshot,
  type ClippyGuideId,
} from './clippyBrain';
import { createEmptySceneCombat, createInitialTokenCombat } from './constants';
import { createPresetPartyProfiles } from './presetRoster';
import { deriveTurnLimits } from './actionStateMachine';

describe('clippyBrain 阅读防打断与深度规则专题', () => {
  it('全部 10 篇深度规则专题均具备完整结构与有效关联专题引用', () => {
    const ids = Object.keys(CLIPPY_DEEP_GUIDES) as ClippyGuideId[];
    expect(ids.length).toBeGreaterThanOrEqual(10);
    for (const id of ids) {
      const g = CLIPPY_DEEP_GUIDES[id];
      expect(g.title.length).toBeGreaterThan(4);
      expect(g.summary.length).toBeGreaterThan(12);
      expect(g.mechanics.length).toBeGreaterThan(40);
      expect(g.tips.length).toBeGreaterThan(10);
      for (const rel of g.relatedIds) {
        expect(CLIPPY_DEEP_GUIDES[rel]).toBeDefined();
      }
      const msg = buildGuideBubbleMessage(id);
      expect(msg.userInitiated).toBe(true);
      expect(msg.buttons?.some((b) => b.action.kind === 'open_guide')).toBe(true);
    }
  });

  it('阅读锁：用户主动打开深度讲解时，常规 P1/P2/P3 自动气泡不得顶掉当前讲解，仅 P0 强制结算可打断', () => {
    const readingGuide = buildGuideBubbleMessage('dying_and_first_aid');
    const p1Auto: ClippyBubbleMessage = {
      id: 'auto:1',
      priority: 1,
      title: '自动提醒',
      body: '测试',
      pose: 'alert',
    };
    const p3Quip: ClippyBubbleMessage = {
      id: 'log:1',
      priority: 3,
      title: '大成功',
      body: '测试',
      pose: 'celebrate',
    };
    const p0Mandatory: ClippyBubbleMessage = {
      id: 'p0:PROMPT_DYING_CHECK:tok_1',
      priority: 0,
      title: '濒死检定',
      body: '必须立刻处理',
      pose: 'alert',
    };

    expect(shouldIncomingBubbleReplace(readingGuide, p1Auto)).toBe(false);
    expect(shouldIncomingBubbleReplace(readingGuide, p3Quip)).toBe(false);
    expect(shouldIncomingBubbleReplace(readingGuide, p0Mandatory)).toBe(true);

    // 用户自己点击跳转到另一篇关联专题必须允许切换
    const nextGuide = buildGuideBubbleMessage('stress_and_madness');
    expect(shouldIncomingBubbleReplace(readingGuide, nextGuide)).toBe(true);
  });

  it('大失败与倒地战报按钮直达对应深度专题，不再错误跳回初始目录 (open_dict)', () => {
    const fumbleMsg = evaluateRollQuip(
      {
        id: 'log_f1',
        ts: 1000,
        senderName: 'KP',
        kind: 'roll',
        title: '射击检定大失败',
        detail: '手枪卡壳',
        roll: {
          tensCandidates: [90],
          chosenTen: 90,
          units: 9,
          total: 99,
          target: 45,
          level: 'fumble',
          netModifier: 0,
        },
      },
      'clippy',
      new Set()
    );
    expect(fumbleMsg?.buttons?.[0]?.action).toEqual({
      kind: 'open_guide',
      guideId: 'fumble_and_jam',
    });

    const downMsg = evaluateRollQuip(
      {
        id: 'log_d1',
        ts: 2000,
        senderName: 'KP',
        kind: 'damage',
        title: '比尔承受重击',
        detail: 'HP 剩余 0/14，进入濒死',
      },
      'clippy',
      new Set()
    );
    expect(downMsg?.buttons?.[0]?.action).toEqual({
      kind: 'open_guide',
      guideId: 'dying_and_first_aid',
    });
  });

  it('困难地形导致 5尺快步 禁用时，敌方威胁格气泡不得推荐执行【5 尺快步】；习得翻越跑酷则允许推荐', () => {
    const billProfile = createPresetPartyProfiles()[0];
    const state = createInitialTokenCombat(billProfile);
    state.inDifficultTerrain = true;
    const lim = deriveTurnLimits({
      token: state,
      profile: billProfile,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });

    const snap: ClippyContextSnapshot = {
      isGm: true,
      isMyTurn: true,
      isSpectating: false,
      combat: { ...createEmptySceneCombat(), active: true, round: 1 },
      token: {
        id: 'tok_bill',
        name: '比尔',
        position: { x: 0, y: 0 },
        worldSize: 150,
        state,
      },
      profile: billProfile,
      limits: lim,
      nearbyAllies: 0,
      threateningCount: 1,
      pendingPrompt: null,
      bonziHijackEnabled: false,
      agentId: 'clippy',
    };

    const msg = evaluateAutoTrigger(snap, new Set());
    expect(msg).not.toBeNull();
    const hasFiveFootBtn = msg?.buttons?.some(
      (b) => b.action.kind === 'focus_action' && b.action.actionId === 'five_foot_step'
    );
    expect(hasFiveFootBtn).toBe(false);
    expect(msg?.ruleNote).toContain('禁用【5 尺快步】');

    // 习得【翻越跑酷】豁免困难地形禁快步后，可正常推荐快步；无威胁格时困难地形提示亦应感知翻越跑酷
    const parkourProfile = { ...billProfile, feats: [...billProfile.feats, 'parkour_vault' as const] };
    const msgParkour = evaluateAutoTrigger({ ...snap, profile: parkourProfile }, new Set());
    const hasFiveFootBtnParkour = msgParkour?.buttons?.some(
      (b) => b.action.kind === 'focus_action' && b.action.actionId === 'five_foot_step'
    );
    expect(hasFiveFootBtnParkour).toBe(true);

    const diffOnlyMsg = evaluateAutoTrigger(
      { ...snap, profile: parkourProfile, threateningCount: 0 },
      new Set()
    );
    expect(diffOnlyMsg?.title).toContain('翻越跑酷');
    expect(diffOnlyMsg?.ruleNote).toContain('不受禁用限制');
  });
});
