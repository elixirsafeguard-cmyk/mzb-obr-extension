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
const RESOLVED_EVENTS_KEY = 'mzb_resolved_event_locks_v1';
const ACTIVE_MODAL_TTL_MS = 12_000;
const RESOLVED_EVENT_TTL_MS = 120_000;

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
  } catch {
    // ignore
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
