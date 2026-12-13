import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS } from '../types/metadata';
import { waitForObrReady } from '../obr/gmLeaderElection';
import {
  clearActiveModal,
  clearModalReturnStack,
  isUtilityModalRoute,
  popModalReturnEntry,
  recordPrimaryModalOpen,
  type GuardedModalType,
} from '../obr/modalConflictGuard';

export type UiScalePref = 'auto' | '0.9' | '1' | '1.15' | '1.25' | '1.4' | '1.5';

export interface UiScaleOption {
  value: UiScalePref;
  label: string;
}

export const UI_SCALE_OPTIONS: UiScaleOption[] = [
  { value: 'auto', label: '自动' },
  { value: '0.9', label: '90%' },
  { value: '1', label: '100%' },
  { value: '1.15', label: '115%' },
  { value: '1.25', label: '125%' },
  { value: '1.4', label: '140%' },
  { value: '1.5', label: '150%' },
];

const KEY_SCALE_PREF = 'mzb_ui_scale_pref_v1';
const KEY_VIEWPORT_CACHE = 'mzb_ui_viewport_cache_v1';
const EVENT_NAME = 'mzb-ui-scale-change';
const VALID_PREFS = new Set<string>(UI_SCALE_OPTIONS.map((o) => o.value));

interface ViewportCache {
  vw: number;
  vh: number;
}

let cachedViewport: ViewportCache | null = null;

function readCachedViewport(): ViewportCache {
  if (cachedViewport) return cachedViewport;
  try {
    const raw = localStorage.getItem(KEY_VIEWPORT_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ViewportCache>;
      if (
        typeof parsed.vw === 'number' &&
        typeof parsed.vh === 'number' &&
        parsed.vw >= 400 &&
        parsed.vh >= 300
      ) {
        cachedViewport = { vw: parsed.vw, vh: parsed.vh };
        return cachedViewport;
      }
    }
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.screen) {
    return {
      vw: window.screen.availWidth || window.screen.width || 1920,
      vh: window.screen.availHeight || window.screen.height || 1080,
    };
  }
  return { vw: 1920, vh: 1080 };
}

function writeCachedViewport(vw: number, vh: number): void {
  if (!Number.isFinite(vw) || !Number.isFinite(vh) || vw < 400 || vh < 300) return;
  cachedViewport = { vw, vh };
  try {
    localStorage.setItem(KEY_VIEWPORT_CACHE, JSON.stringify(cachedViewport));
  } catch {
    // ignore
  }
}

export async function queryObrViewport(): Promise<ViewportCache> {
  if (OBR.isAvailable) {
    try {
      const [vw, vh] = await Promise.all([
        OBR.viewport.getWidth(),
        OBR.viewport.getHeight(),
      ]);
      if (vw >= 400 && vh >= 300) {
        writeCachedViewport(vw, vh);
        return { vw, vh };
      }
    } catch {
      // fallback to cache
    }
  }
  return readCachedViewport();
}

export function getUiScalePref(): UiScalePref {
  try {
    const raw = localStorage.getItem(KEY_SCALE_PREF);
    if (raw && VALID_PREFS.has(raw)) {
      return raw as UiScalePref;
    }
  } catch {
    // ignore
  }
  return 'auto';
}

/** 根据画布 CSS 像素分辨率自动推导舒适倍率（适配 1080p / 2K / 4K） */
export function computeAutoUiScale(vw: number, vh: number): number {
  if (vw >= 3300 && vh >= 1700) return 1.5;
  if (vw >= 2750 && vh >= 1450) return 1.35;
  if (vw >= 2300 && vh >= 1200) return 1.25;
  if (vw >= 2050 && vh >= 1050) return 1.15;
  return 1;
}

export function getEffectiveUiScale(vw?: number, vh?: number): number {
  const pref = getUiScalePref();
  if (pref !== 'auto') {
    const n = Number(pref);
    if (Number.isFinite(n) && n >= 0.75 && n <= 2) return n;
  }
  const vp = typeof vw === 'number' && typeof vh === 'number' ? { vw, vh } : readCachedViewport();
  return computeAutoUiScale(vp.vw, vp.vh);
}

export function applyUiScaleToDocument(scale?: number): number {
  const s = typeof scale === 'number' ? scale : getEffectiveUiScale();
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.setProperty('--ui-scale', String(s));
    root.style.zoom = Math.abs(s - 1) < 0.001 ? '' : String(s);
  }
  return s;
}

export function setUiScalePref(pref: UiScalePref): number {
  try {
    localStorage.setItem(KEY_SCALE_PREF, pref);
  } catch {
    // ignore
  }
  const scale = applyUiScaleToDocument();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { pref, scale } }));
  }
  return scale;
}

const CYCLE_ORDER: UiScalePref[] = ['auto', '1', '1.15', '1.25', '1.4', '1.5', '0.9'];

export function cycleUiScalePref(): { pref: UiScalePref; scale: number } {
  const cur = getUiScalePref();
  const idx = CYCLE_ORDER.indexOf(cur);
  const nextPref = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
  const scale = setUiScalePref(nextPref);
  return { pref: nextPref, scale };
}

export function formatUiScaleShort(pref: UiScalePref, scale: number): string {
  if (pref === 'auto') {
    return scale === 1 ? '自动' : `自${Math.round(scale * 100)}%`;
  }
  return `${Math.round(scale * 100)}%`;
}

export function subscribeUiScaleChanges(
  cb: (scale: number, pref: UiScalePref) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const notify = () => {
    const pref = getUiScalePref();
    const scale = applyUiScaleToDocument();
    cb(scale, pref);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY_SCALE_PREF || e.key === KEY_VIEWPORT_CACHE || e.key === null) {
      notify();
    }
  };
  window.addEventListener(EVENT_NAME, notify);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT_NAME, notify);
    window.removeEventListener('storage', onStorage);
  };
}

export async function refreshUiScaleFromViewport(): Promise<number> {
  const { vw, vh } = await queryObrViewport();
  return applyUiScaleToDocument(getEffectiveUiScale(vw, vh));
}

/** 初始化任意可见视图（action / hud / modal / clippy）的缩放与跨窗口监听 */
export function initUiScaleForView(): void {
  applyUiScaleToDocument();
  subscribeUiScaleChanges(() => {
    // applyUiScaleToDocument 已在监听器内部执行
  });
  if (OBR.isAvailable) {
    OBR.onReady(() => {
      void refreshUiScaleFromViewport();
    });
  }
}

export function getBottomHudMetrics(vw: number, vh: number) {
  const safeVw = Math.max(320, Math.floor(vw || 1280));
  const safeVh = Math.max(300, Math.floor(vh || 720));
  const scale = getEffectiveUiScale(safeVw, safeVh);
  // 桌面宽度下为右下角 Clippy（含 296px 右键/规则气泡展开态）预留专属安全走廊，彻底 0px 重叠
  const clippyReserve = safeVw >= 920 ? Math.round(316 * scale) : 0;
  const maxUsableWidth = Math.max(280, Math.floor(safeVw - clippyReserve - 16));
  const width = Math.min(Math.round(860 * scale), maxUsableWidth);
  // 预留先攻区块提示条与左侧 HP/压力条的充裕垂直空间，消除 1~4px 微裁，同时在矮屏下不溢出
  const height = Math.min(
    Math.round(234 * scale),
    Math.max(168, Math.floor(safeVh * 0.42)),
    Math.max(168, safeVh - 24)
  );
  const rawCenterX =
    clippyReserve > 0
      ? Math.round((safeVw - clippyReserve) / 2)
      : Math.round(safeVw / 2);
  const halfW = Math.round(width / 2);
  const safeCenterX = Math.max(halfW + 8, Math.min(safeVw - halfW - 8, rawCenterX));
  return {
    scale,
    width,
    height,
    anchorPosition: {
      left: safeCenterX,
      top: Math.max(height + 8, safeVh - 8),
    },
  };
}

export function getClippyBaseMetrics(vw: number, vh: number, baseW = 152, baseH = 152) {
  const safeVw = Math.max(320, Math.floor(vw || 1280));
  const safeVh = Math.max(300, Math.floor(vh || 720));
  const scale = getEffectiveUiScale(safeVw, safeVh);
  const width = Math.min(Math.round(baseW * scale), Math.max(110, Math.floor(safeVw - 20)));
  const height = Math.min(Math.round(baseH * scale), Math.max(110, Math.floor(safeVh - 20)));
  const rightEdge = Math.max(width + 8, safeVw - 14);
  // 极窄半屏（<760px）且视口高度允许时，将紧凑态 Clippy 上移至底部动作栏顶边上方，0px 遮挡结束回合/音效列
  const narrowHudAvoidance =
    safeVw < 760 && safeVh >= 500 && baseH <= 180
      ? Math.min(244, Math.floor(safeVh * 0.38))
      : 0;
  const bottomEdge = Math.max(height + 8, safeVh - 16 - narrowHudAvoidance);
  return {
    scale,
    width,
    height,
    anchorPosition: {
      left: Math.min(safeVw - 6, rightEdge),
      top: Math.min(safeVh - 6, bottomEdge),
    },
  };
}

export async function syncActionPopoverSize(): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    const { vw, vh } = await queryObrViewport();
    const scale = getEffectiveUiScale(vw, vh);
    const width = Math.min(Math.round(400 * scale), Math.max(340, Math.floor(vw - 24)));
    const height = Math.min(Math.round(680 * scale), Math.max(460, Math.floor(vh - 76)));
    await Promise.all([
      OBR.action.setWidth(width),
      OBR.action.setHeight(height),
    ]);
  } catch {
    // ignore
  }
}

export async function syncBottomHudPopoverSize(): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    const { vw, vh } = await queryObrViewport();
    const { width, height } = getBottomHudMetrics(vw, vh);
    await Promise.all([
      OBR.popover.setWidth(POPOVER_IDS.BOTTOM_HUD, width),
      OBR.popover.setHeight(POPOVER_IDS.BOTTOM_HUD, height),
    ]);
  } catch {
    // 动作栏当前未打开时静默忽略
  }
}

export async function syncAllUiWindowSizes(): Promise<void> {
  await Promise.all([
    syncActionPopoverSize(),
    syncBottomHudPopoverSize(),
  ]);
}

type ObrModalOpenArg = Parameters<typeof OBR.modal.open>[0];

function parseUrlQuerySafe(rawUrl: string): URLSearchParams {
  try {
    const qIdx = rawUrl.indexOf('?');
    if (qIdx < 0) return new URLSearchParams();
    const hashIdx = rawUrl.indexOf('#', qIdx);
    const qs = hashIdx >= 0 ? rawUrl.slice(qIdx + 1, hashIdx) : rawUrl.slice(qIdx + 1);
    return new URLSearchParams(qs);
  } catch {
    return new URLSearchParams();
  }
}

function appendQueryParamIfMissing(rawUrl: string, key: string, value: string): string {
  const sp = parseUrlQuerySafe(rawUrl);
  if (sp.get(key) === value) return rawUrl;
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

export async function openScaledModal(
  opts: ObrModalOpenArg,
  internalOpts?: { restoringFromStack?: boolean }
): Promise<void> {
  const query = parseUrlQuerySafe(opts.url);
  const modalName = query.get('modal') ?? '';
  const shouldUseUtilityLayer =
    opts.id === POPOVER_IDS.UTILITY_MODAL ||
    (opts.id === POPOVER_IDS.MODAL_ROUTER && isUtilityModalRoute(modalName, query));

  const effectiveId = shouldUseUtilityLayer ? POPOVER_IDS.UTILITY_MODAL : opts.id;
  const effectiveUrl =
    effectiveId === POPOVER_IDS.UTILITY_MODAL
      ? appendQueryParamIfMissing(opts.url, 'popoverId', POPOVER_IDS.UTILITY_MODAL)
      : opts.url;

  if (
    effectiveId === POPOVER_IDS.MODAL_ROUTER &&
    modalName &&
    !internalOpts?.restoringFromStack
  ) {
    const readOnly = query.get('readOnly') === '1' || query.get('spectate') === '1';
    recordPrimaryModalOpen({
      modal: modalName as GuardedModalType,
      url: effectiveUrl,
      width: opts.width,
      height: opts.height,
      readOnly,
    });
  }

  const { vw, vh } = await queryObrViewport();
  const scale = getEffectiveUiScale(vw, vh);
  const baseW = opts.fullScreen ? Math.max(360, Math.floor(vw - 28)) : (opts.width ?? 580);
  const baseH = opts.fullScreen ? Math.max(360, Math.floor(vh - 28)) : (opts.height ?? 610);
  const width = Math.min(Math.round(baseW * scale), Math.max(360, Math.floor(vw - 28)));
  const height = Math.min(Math.round(baseH * scale), Math.max(360, Math.floor(vh - 28)));

  // 辅助工具/图鉴浮层向右下轻微错开 18px（严格限制在可视视口内），让玩家直观看到底下主窗口仍在
  const offsetPx = effectiveId === POPOVER_IDS.UTILITY_MODAL ? 18 : 0;
  const halfW = Math.round(width / 2);
  const halfH = Math.round(height / 2);
  const minLeft = Math.min(Math.round(vw / 2), halfW + 8);
  const maxLeft = Math.max(Math.round(vw / 2), vw - halfW - 8);
  const minTop = Math.min(Math.round(vh / 2), halfH + 8);
  const maxTop = Math.max(Math.round(vh / 2), vh - halfH - 8);
  const anchorLeft = Math.max(minLeft, Math.min(maxLeft, Math.round(vw / 2) + offsetPx));
  const anchorTop = Math.max(minTop, Math.min(maxTop, Math.round(vh / 2) + offsetPx));

  const ready = await waitForObrReady();
  if (!ready || OBR.isAvailable === false) return;

  await OBR.popover
    .open({
      id: effectiveId,
      url: effectiveUrl,
      width,
      height,
      anchorReference: 'POSITION',
      anchorPosition: {
        left: anchorLeft,
        top: anchorTop,
      },
      anchorOrigin: {
        horizontal: 'CENTER',
        vertical: 'CENTER',
      },
      transformOrigin: {
        horizontal: 'CENTER',
        vertical: 'CENTER',
      },
      disableClickAway: true,
      ...(opts.hidePaper !== undefined ? { hidePaper: opts.hidePaper } : {}),
    })
    .catch(() => {});
}

export async function closeScaledModal(
  id: string,
  options?: { skipRestore?: boolean }
): Promise<void> {
  // 若当前组件本身渲染在独立的 UTILITY_MODAL 浮层内，调用默认 closeModal 时只关自身浮层，绝不误关底下的主流程窗口
  let targetId = id;
  if (id === POPOVER_IDS.MODAL_ROUTER && typeof window !== 'undefined') {
    try {
      const selfParams = new URLSearchParams(window.location.search);
      const selfPopoverId = selfParams.get('popoverId');
      if (selfPopoverId === POPOVER_IDS.UTILITY_MODAL) {
        targetId = POPOVER_IDS.UTILITY_MODAL;
      }
    } catch {
      // ignore
    }
  }

  if (targetId === POPOVER_IDS.UTILITY_MODAL) {
    const ready = await waitForObrReady();
    if (!ready) return;
    await Promise.all([
      OBR.popover.close(POPOVER_IDS.UTILITY_MODAL).catch(() => {}),
      OBR.modal.close(POPOVER_IDS.UTILITY_MODAL).catch(() => {}),
    ]);
    return;
  }

  if (targetId === POPOVER_IDS.MODAL_ROUTER) {
    if (options?.skipRestore) {
      clearModalReturnStack();
    } else {
      const prevPrimary = popModalReturnEntry();
      if (prevPrimary) {
        await openScaledModal(
          {
            id: POPOVER_IDS.MODAL_ROUTER,
            url: prevPrimary.url,
            width: prevPrimary.width,
            height: prevPrimary.height,
          },
          { restoringFromStack: true }
        );
        return;
      }
    }
    clearActiveModal();
  }

  const ready = await waitForObrReady();
  if (!ready) return;
  await Promise.all([
    OBR.popover.close(targetId).catch(() => {}),
    OBR.modal.close(targetId).catch(() => {}),
  ]);
}
