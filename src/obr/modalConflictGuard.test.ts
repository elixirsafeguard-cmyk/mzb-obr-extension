import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearActiveModal,
  clearModalReturnStack,
  isSequentialModalTransition,
  isUtilityModalRoute,
  markActiveModal,
  popModalReturnEntry,
  readModalReturnStack,
  recordPrimaryModalOpen,
} from './modalConflictGuard';

describe('弹窗隔离路由与主通道返回栈 (modalConflictGuard)', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('isUtilityModalRoute 准确隔离图鉴查阅与个人工具窗，同时保留主流程与跨端观战窗在主通道', () => {
    // 先攻栏【图鉴】纯查阅模式 -> 独立 UTILITY_MODAL 浮层
    expect(
      isUtilityModalRoute('weakness_analyze', new URLSearchParams('modal=weakness_analyze&targetId=t1&viewOnly=1'))
    ).toBe(true);
    expect(isUtilityModalRoute('weakness_analyze', { targetId: 't1', viewOnly: '1' })).toBe(true);

    // 跨端旁观别人做弱点看破（spectate=1）与本人主动投骰看破 -> 留在主通道 MODAL_ROUTER
    expect(
      isUtilityModalRoute(
        'weakness_analyze',
        new URLSearchParams('modal=weakness_analyze&targetId=t1&viewOnly=1&spectate=1')
      )
    ).toBe(false);
    expect(
      isUtilityModalRoute('weakness_analyze', new URLSearchParams('modal=weakness_analyze&actorId=a1&targetId=t1'))
    ).toBe(false);

    // 物品栏、音效台、专长、地形标签、千招百式 -> 全部走独立 UTILITY_MODAL 浮层
    expect(isUtilityModalRoute('inventory', { tokenId: 't1' })).toBe(true);
    expect(isUtilityModalRoute('sfx_studio', {})).toBe(true);
    expect(isUtilityModalRoute('feat_select', { charId: 'c1' })).toBe(true);
    expect(isUtilityModalRoute('env_tag', { itemId: 'i1' })).toBe(true);
    expect(isUtilityModalRoute('martial_flex', { tokenId: 't1' })).toBe(true);

    // 核心战斗流程与对抗结算窗 -> 全部走主通道 MODAL_ROUTER
    expect(isUtilityModalRoute('combat_loadout', { surprise: '0' })).toBe(false);
    expect(isUtilityModalRoute('surprise_check', {})).toBe(false);
    expect(isUtilityModalRoute('opening_sc', {})).toBe(false);
    expect(isUtilityModalRoute('opposed_roll', {})).toBe(false);
    expect(isUtilityModalRoute('dying_check', {})).toBe(false);
    expect(isUtilityModalRoute('post_combat_summary', {})).toBe(false);
  });

  it('主通道发生非串联临时覆盖时自动压栈，关闭临时窗口后精准恢复原主窗口', () => {
    const t0 = 1_000_000;
    // 1. 打开开战持械声明并激活心跳
    recordPrimaryModalOpen(
      {
        modal: 'combat_loadout',
        url: 'https://example.test/?view=modal&modal=combat_loadout&surprise=0',
        width: 580,
        height: 520,
        readOnly: false,
      },
      t0
    );
    markActiveModal({ modal: 'combat_loadout', readOnly: false });

    // 2. 临时在主通道打开了非串联的主动弱点看破窗口
    recordPrimaryModalOpen(
      {
        modal: 'weakness_analyze',
        url: 'https://example.test/?view=modal&modal=weakness_analyze&actorId=a1&targetId=e1',
        width: 560,
        height: 620,
        readOnly: false,
      },
      Date.now()
    );

    expect(readModalReturnStack().length).toBe(1);
    expect(readModalReturnStack()[0].modal).toBe('combat_loadout');

    // 3. 关闭弱点看破窗口时，自动弹出并恢复之前的开战持械声明窗口
    const restored = popModalReturnEntry();
    expect(restored?.modal).toBe('combat_loadout');
    expect(restored?.url).toContain('modal=combat_loadout');
    expect(popModalReturnEntry()).toBeNull();
  });

  it('正常串联流程推进（如开战持械 -> 突袭 -> 开局SC -> 仇恨研判 -> 锁红圈）不压栈，关闭时不倒退回过时窗口', () => {
    expect(isSequentialModalTransition('combat_loadout', 'surprise_check')).toBe(true);
    expect(isSequentialModalTransition('surprise_check', 'opening_sc')).toBe(true);
    expect(isSequentialModalTransition('opening_sc', 'aggro_check')).toBe(true);
    expect(isSequentialModalTransition('aggro_check', 'red_circle')).toBe(true);
    expect(isSequentialModalTransition('ready_trigger', 'opposed_roll')).toBe(true);
    expect(isSequentialModalTransition('opposed_roll', 'fall_damage')).toBe(true);

    recordPrimaryModalOpen({
      modal: 'combat_loadout',
      url: 'https://example.test/?view=modal&modal=combat_loadout',
      width: 580,
      height: 520,
    });
    markActiveModal({ modal: 'combat_loadout', readOnly: false });

    // 串联进入开局 SC
    recordPrimaryModalOpen({
      modal: 'opening_sc',
      url: 'https://example.test/?view=modal&modal=opening_sc',
      width: 580,
      height: 610,
    });
    expect(readModalReturnStack()).toEqual([]);
    expect(popModalReturnEntry()).toBeNull();

    clearModalReturnStack();
    clearActiveModal();
  });
});
