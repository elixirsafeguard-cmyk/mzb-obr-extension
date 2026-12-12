export type GuardedModalType =
  | 'red_circle'
  | 'threshold50'
  | 'overload100'
  | 'dying_check'
  | 'aoe_dodge'
  | 'env_tag'
  | 'aoo_prompt'
  | 'opposed_roll'
  | 'combat_loadout'
  | 'surprise_check'
  | 'opening_sc'
  | 'aggro_check'
  | 'inventory'
  | 'sfx_studio'
  | 'weakness_analyze'
  | 'post_combat_summary'
  | 'ready_trigger'
  | 'martial_flex'
  | 'fall_damage'
  | 'feat_select'
  | 'monster_ability';

export interface ActiveModalSnapshot {
  modal: GuardedModalType;
  eventId?: string;
  readOnly?: boolean;
  updatedAt: number;
}

const ACTIVE_MODAL_KEY = 'mzb_active_modal_snapshot_v1';
const CURRENT_PRIMARY_MODAL_KEY = 'mzb_current_primary_modal_v1';
const MODAL_RETURN_STACK_KEY = 'mzb_modal_return_stack_v1';
const RESOLVED_EVENTS_KEY = 'mzb_resolved_event_locks_v1';
const ACTIVE_MODAL_TTL_MS = 12_000;
const RETURN_STACK_TTL_MS = 180_000;
const MAX_RETURN_STACK_DEPTH = 2;
const RESOLVED_EVENT_TTL_MS = 120_000;

export interface PrimaryModalEntry {
  modal: GuardedModalType;
  url: string;
  width?: number;
  height?: number;
  readOnly?: boolean;
  savedAt: number;
}

/**
 * 判定某个弹窗路由是否属于「辅助查阅 / 个人工具窗」（走独立的 UTILITY_MODAL 浮层，不覆盖主流程窗口 MODAL_ROUTER）：
 * - 随身物品栏 (inventory)、音效调音台 (sfx_studio)、专长配置 (feat_select)、地形属性 (env_tag)、千招百式 (martial_flex)；
 * - 先攻栏点击【图鉴】纯查阅模式（weakness_analyze 且 viewOnly=1 且非跨端观战 spectate=1）。
 */
export function isUtilityModalRoute(
  modal: string,
  params?: Record<string, string | undefined> | URLSearchParams
): boolean {
  if (
    modal === 'inventory' ||
    modal === 'sfx_studio' ||
    modal === 'feat_select' ||
    modal === 'env_tag' ||
    modal === 'martial_flex'
  ) {
    return true;
  }
  if (modal === 'weakness_analyze' && params) {
    const viewOnly =
      params instanceof URLSearchParams ? params.get('viewOnly') : params.viewOnly;
    const spectate =
      params instanceof URLSearchParams ? params.get('spectate') : params.spectate;
    if (viewOnly === '1' && spectate !== '1') {
      return true;
    }
  }
  return false;
}

/**
 * 判定两个主流程弹窗之间是否属于「正常串联推进 / 同类刷新」（前窗使命已结束，不应压入返回栈）：
 * - 同类型刷新（prev === next）；
 * - 开战流程推进：combat_loadout -> surprise_check / opening_sc / aggro_check / red_circle；
 *   surprise_check -> opening_sc / aggro_check / red_circle；
 *   opening_sc -> aggro_check / red_circle；
 * - 仇恨研判切入锁红圈：aggro_check -> red_circle；
 * - 准备触发切入对抗：ready_trigger -> opposed_roll；
 * - 借机结算后继续原对抗：aoo_prompt -> opposed_roll；
 * - 对抗/借机击退切入高空坠落：opposed_roll / aoo_prompt -> fall_damage。
 */
export function isSequentialModalTransition(
  prevModal: GuardedModalType,
  nextModal: GuardedModalType
): boolean {
  if (prevModal === nextModal) return true;
  if (
    prevModal === 'combat_loadout' &&
    (nextModal === 'surprise_check' ||
      nextModal === 'opening_sc' ||
      nextModal === 'aggro_check' ||
      nextModal === 'red_circle')
  ) {
    return true;
  }
  if (
    prevModal === 'surprise_check' &&
    (nextModal === 'opening_sc' ||
      nextModal === 'aggro_check' ||
      nextModal === 'red_circle')
  ) {
    return true;
  }
  if (
    prevModal === 'opening_sc' &&
    (nextModal === 'aggro_check' || nextModal === 'red_circle')
  ) {
    return true;
  }
  if (prevModal === 'aggro_check' && nextModal === 'red_circle') return true;
  if (prevModal === 'ready_trigger' && nextModal === 'opposed_roll') return true;
  if (prevModal === 'aoo_prompt' && nextModal === 'opposed_roll') return true;
  if (
    (prevModal === 'opposed_roll' || prevModal === 'aoo_prompt') &&
    nextModal === 'fall_damage'
  ) {
    return true;
  }
  return false;
}

/**
 * 弹窗优先级（数值越小优先级越高）：
 * 0 = 个人危急/开战强制流程窗（濒死、红圈、50%/100% 压力、开战持械/突袭/SC）
 * 1 = 活跃战术对抗与反应窗（对抗、借机、范围闪避、准备触发、仇恨研判）
 * 2 = 旁观/工具/查表窗（弱点旁观、背包、音效台、地形、千招百式、战后总结）
 */
export function getModalPriority(modal: GuardedModalType, readOnly = false): 0 | 1 | 2 {
  if (readOnly) return 2;
  switch (modal) {
    case 'dying_check':
    case 'red_circle':
    case 'threshold50':
    case 'overload100':
    case 'combat_loadout':
    case 'surprise_check':
    case 'opening_sc':
      return 0;
    case 'opposed_roll':
    case 'aoo_prompt':
    case 'aoe_dodge':
    case 'ready_trigger':
    case 'aggro_check':
    case 'fall_damage':
    case 'monster_ability':
      return 1;
    default:
      return 2;
  }
}

/**
 * 仲裁跨端新弹窗是否允许覆盖当前已打开的 MODAL_ROUTER：
 * - 无活跃弹窗或活跃弹窗已超时过期 -> 允许；
 * - 同类开战串联弹窗（如 combat_loadout -> surprise_check -> opening_sc）-> 允许；
 * - 新窗口优先级高于或等于当前活跃窗口（数值 <=）-> 允许；
 * - 低优先级/旁观窗口试图顶掉正在填写的高优先级危急窗 -> 拒绝覆盖，改走非打断通知！
 */
export function shouldIncomingModalPreempt(
  current: ActiveModalSnapshot | null,
  incoming: { modal: GuardedModalType; readOnly?: boolean },
  nowMs = Date.now()
): boolean {
  if (!current) return true;
  if (nowMs - current.updatedAt > ACTIVE_MODAL_TTL_MS) return true;
  // 若当前仅开着只读/旁观窗，任何新广播窗口均可正常切换更新，不互相卡死
  if (current.readOnly) return true;
  const curPrio = getModalPriority(current.modal, Boolean(current.readOnly));
  const nextPrio = getModalPriority(incoming.modal, Boolean(incoming.readOnly));
  return nextPrio <= curPrio;
}

export function readActiveModal(nowMs = Date.now()): ActiveModalSnapshot | null {
  try {
    const raw = localStorage.getItem(ACTIVE_MODAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveModalSnapshot;
    if (!parsed || typeof parsed.modal !== 'string' || typeof parsed.updatedAt !== 'number') {
      return null;
    }
    if (nowMs - parsed.updatedAt > ACTIVE_MODAL_TTL_MS) {
      localStorage.removeItem(ACTIVE_MODAL_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function markActiveModal(snapshot: Omit<ActiveModalSnapshot, 'updatedAt'>): void {
  try {
    const payload: ActiveModalSnapshot = {
      ...snapshot,
      updatedAt: Date.now(),
    };
    localStorage.setItem(ACTIVE_MODAL_KEY, JSON.stringify(payload));
  } catch {
    // 忽略无痕模式存储限制
  }
}

export function clearActiveModal(expectedModal?: GuardedModalType): void {
  try {
    if (expectedModal) {
      const cur = readActiveModal();
      if (cur && cur.modal !== expectedModal) return;
    }
    localStorage.removeItem(ACTIVE_MODAL_KEY);
    if (!expectedModal) {
      localStorage.removeItem(CURRENT_PRIMARY_MODAL_KEY);
    } else {
      const rawDesc = localStorage.getItem(CURRENT_PRIMARY_MODAL_KEY);
      if (rawDesc) {
        const desc = JSON.parse(rawDesc) as PrimaryModalEntry;
        if (desc?.modal === expectedModal) {
          localStorage.removeItem(CURRENT_PRIMARY_MODAL_KEY);
        }
      }
    }
  } catch {
    // ignore
  }
}

export function readModalReturnStack(nowMs = Date.now()): PrimaryModalEntry[] {
  try {
    const raw = localStorage.getItem(MODAL_RETURN_STACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PrimaryModalEntry =>
        Boolean(item) &&
        typeof item.modal === 'string' &&
        typeof item.url === 'string' &&
        typeof item.savedAt === 'number' &&
        nowMs - item.savedAt <= RETURN_STACK_TTL_MS
    );
  } catch {
    return [];
  }
}

export function clearModalReturnStack(): void {
  try {
    localStorage.removeItem(MODAL_RETURN_STACK_KEY);
    localStorage.removeItem(CURRENT_PRIMARY_MODAL_KEY);
  } catch {
    // ignore
  }
}

/**
 * 当 MODAL_ROUTER 打开一个主窗口时记录描述符；
 * 若当前已有一个正在活跃显示（心跳未过期、非只读）的主窗口，且新窗口不属于它的串联下一步，
 * 则自动将原主窗口压入返回栈，以便新窗口关闭时自动恢复原主窗口。
 */
export function recordPrimaryModalOpen(
  incoming: Omit<PrimaryModalEntry, 'savedAt'>,
  nowMs = Date.now()
): void {
  try {
    const liveSnap = readActiveModal(nowMs);
    const rawPrev = localStorage.getItem(CURRENT_PRIMARY_MODAL_KEY);
    const prevDesc = rawPrev ? (JSON.parse(rawPrev) as PrimaryModalEntry) : null;

    if (
      liveSnap &&
      prevDesc &&
      prevDesc.modal === liveSnap.modal &&
      !liveSnap.readOnly &&
      !prevDesc.readOnly
    ) {
      if (isSequentialModalTransition(prevDesc.modal, incoming.modal)) {
        // 正常流程推进：移除返回栈中已过时的前序步骤
        const cleaned = readModalReturnStack(nowMs).filter(
          (item) => !isSequentialModalTransition(item.modal, incoming.modal)
        );
        if (cleaned.length > 0) {
          localStorage.setItem(MODAL_RETURN_STACK_KEY, JSON.stringify(cleaned));
        } else {
          localStorage.removeItem(MODAL_RETURN_STACK_KEY);
        }
      } else {
        const stack = readModalReturnStack(nowMs).filter(
          (item) => item.modal !== prevDesc.modal && item.modal !== incoming.modal
        );
        stack.push({ ...prevDesc, savedAt: nowMs });
        const trimmed = stack.slice(-MAX_RETURN_STACK_DEPTH);
        localStorage.setItem(MODAL_RETURN_STACK_KEY, JSON.stringify(trimmed));
      }
    }

    const nextEntry: PrimaryModalEntry = {
      ...incoming,
      savedAt: nowMs,
    };
    localStorage.setItem(CURRENT_PRIMARY_MODAL_KEY, JSON.stringify(nextEntry));
  } catch {
    // ignore
  }
}

export function popModalReturnEntry(nowMs = Date.now()): PrimaryModalEntry | null {
  try {
    const stack = readModalReturnStack(nowMs);
    if (stack.length === 0) {
      localStorage.removeItem(MODAL_RETURN_STACK_KEY);
      return null;
    }
    const popped = stack.pop() ?? null;
    if (stack.length > 0) {
      localStorage.setItem(MODAL_RETURN_STACK_KEY, JSON.stringify(stack));
    } else {
      localStorage.removeItem(MODAL_RETURN_STACK_KEY);
    }
    if (popped) {
      localStorage.setItem(
        CURRENT_PRIMARY_MODAL_KEY,
        JSON.stringify({ ...popped, savedAt: nowMs })
      );
    }
    return popped;
  } catch {
    return null;
  }
}

/**
 * 基于 eventId 的幂等结算防重锁：
 * 防止同一对抗事件在短时间内被本端双击或同浏览器多标签/弹窗重复结算扣血。
 */
export function tryClaimEventResolutionLock(eventId: string | undefined, nowMs = Date.now()): boolean {
  if (!eventId || !eventId.trim()) return true;
  try {
    const raw = sessionStorage.getItem(RESOLVED_EVENTS_KEY);
    const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    // 清理过期条目
    for (const [k, ts] of Object.entries(map)) {
      if (nowMs - ts > RESOLVED_EVENT_TTL_MS) {
        delete map[k];
      }
    }
    if (typeof map[eventId] === 'number') {
      return false;
    }
    map[eventId] = nowMs;
    sessionStorage.setItem(RESOLVED_EVENTS_KEY, JSON.stringify(map));
    return true;
  } catch {
    return true;
  }
}
