import { describe, expect, it } from 'vitest';
import {
  buildGuideBubbleMessage,
  CLIPPY_DEEP_GUIDES,
  evaluateRollQuip,
  shouldIncomingBubbleReplace,
  type ClippyBubbleMessage,
  type ClippyGuideId,
} from './clippyBrain';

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
});
