const TOOLTIP_ID = 'mzb-win98-global-tooltip';
const SHOW_DELAY_MS = 95;

let installed = false;
let tipEl: HTMLDivElement | null = null;
let activeTarget: HTMLElement | null = null;
let showTimer: number | null = null;

function ensureTooltipNode(): HTMLDivElement {
  if (tipEl && document.body.contains(tipEl)) return tipEl;
  const existing = document.getElementById(TOOLTIP_ID) as HTMLDivElement | null;
  if (existing) {
    tipEl = existing;
    return existing;
  }
  const el = document.createElement('div');
  el.id = TOOLTIP_ID;
  el.className = 'win98-tooltip';
  el.style.display = 'none';
  el.setAttribute('role', 'tooltip');
  document.body.appendChild(el);
  tipEl = el;
  return el;
}

function clearShowTimer(): void {
  if (showTimer !== null) {
    window.clearTimeout(showTimer);
    showTimer = null;
  }
}

function hideTooltip(): void {
  clearShowTimer();
  activeTarget = null;
  if (tipEl) {
    tipEl.style.display = 'none';
  }
}

function findTooltipHost(start: EventTarget | null): HTMLElement | null {
  if (!(start instanceof Element)) return null;
  const host = start.closest('[data-tip], [data-tip-title], [data-tip-warn], [title]');
  return host instanceof HTMLElement ? host : null;
}

function extractTipContent(el: HTMLElement): { title: string; body: string; warn: string } | null {
  // 自动劫持原生 title，避免系统丑陋气泡与 Win98 像素框重叠
  const nativeTitle = el.getAttribute('title');
  if (nativeTitle && nativeTitle.trim().length > 0) {
    el.setAttribute('data-tip', nativeTitle.trim());
    el.removeAttribute('title');
  }

  const title = (el.getAttribute('data-tip-title') ?? '').trim();
  const body = (el.getAttribute('data-tip') ?? '').trim();
  const warn = (el.getAttribute('data-tip-warn') ?? '').trim();

  if (!title && !body && !warn) return null;
  return { title, body, warn };
}

function positionTooltip(el: HTMLElement, box: HTMLDivElement): void {
  const rawZoom = parseFloat(document.documentElement.style.zoom || '1');
  const zoom = Number.isFinite(rawZoom) && rawZoom > 0 ? rawZoom : 1;
  const rawRect = el.getBoundingClientRect();
  const rect = {
    left: rawRect.left / zoom,
    right: rawRect.right / zoom,
    top: rawRect.top / zoom,
    bottom: rawRect.bottom / zoom,
    width: rawRect.width / zoom,
    height: rawRect.height / zoom,
  };
  const vw = window.innerWidth / zoom;
  const vh = window.innerHeight / zoom;
  const pad = 4;

  // 先测量尺寸
  box.style.left = '0px';
  box.style.top = '0px';
  box.style.visibility = 'hidden';
  box.style.display = 'block';

  const tipW = box.offsetWidth;
  const tipH = box.offsetHeight;

  // 水平：默认左对齐目标，超出右边界则向左贴边
  let x = rect.left;
  if (x + tipW > vw - pad) {
    x = vw - tipW - pad;
  }
  if (x < pad) {
    x = pad;
  }

  // 垂直：优先放目标下方；若下方放不下（例如底部动作栏），自动翻到目标上方
  let y = rect.bottom + 6;
  if (y + tipH > vh - pad) {
    const aboveY = rect.top - tipH - 6;
    if (aboveY >= pad) {
      y = aboveY;
    } else {
      // 上下都不够时（窄 iframe），优先放在控件左右两侧避免遮挡目标
      y = Math.max(pad, Math.min(vh - tipH - pad, rect.top));
      const rightX = rect.right + 8;
      const leftX = rect.left - tipW - 8;
      if (rightX + tipW <= vw - pad) {
        x = rightX;
      } else if (leftX >= pad) {
        x = leftX;
      }
    }
  }

  box.style.left = `${Math.round(x)}px`;
  box.style.top = `${Math.round(y)}px`;
  box.style.visibility = 'visible';
}

function renderAndShow(el: HTMLElement): void {
  if (!document.body.contains(el)) {
    hideTooltip();
    return;
  }
  const content = extractTipContent(el);
  if (!content) {
    hideTooltip();
    return;
  }

  const box = ensureTooltipNode();
  box.textContent = '';

  if (content.title) {
    const titleDiv = document.createElement('div');
    titleDiv.className = 'win98-tip-title';
    titleDiv.textContent = content.title;
    box.appendChild(titleDiv);
  }
  if (content.body) {
    const bodyDiv = document.createElement('div');
    bodyDiv.className = 'win98-tip-body';
    bodyDiv.textContent = content.body;
    box.appendChild(bodyDiv);
  }
  if (content.warn) {
    const warnDiv = document.createElement('div');
    warnDiv.className = 'win98-tip-warn';
    warnDiv.textContent = content.warn;
    box.appendChild(warnDiv);
  }

  positionTooltip(el, box);
}

export function ensureWin98TooltipInstalled(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return;
  installed = true;

  document.addEventListener(
    'pointerover',
    (ev) => {
      const host = findTooltipHost(ev.target);
      if (!host) {
        if (activeTarget) hideTooltip();
        return;
      }
      if (host === activeTarget) return;

      clearShowTimer();
      activeTarget = host;

      // 立即劫持原生 title，防止在 95ms 等待期内弹出浏览器原生气泡
      const nativeTitle = host.getAttribute('title');
      if (nativeTitle && nativeTitle.trim().length > 0) {
        host.setAttribute('data-tip', nativeTitle.trim());
        host.removeAttribute('title');
      }

      showTimer = window.setTimeout(() => {
        if (activeTarget === host) {
          renderAndShow(host);
        }
      }, SHOW_DELAY_MS);
    },
    true
  );

  document.addEventListener(
    'pointerout',
    (ev) => {
      if (!activeTarget) return;
      const related = ev.relatedTarget;
      if (related instanceof Node && activeTarget.contains(related)) return;
      const nextHost = findTooltipHost(related);
      if (nextHost === activeTarget) return;
      hideTooltip();
    },
    true
  );

  document.addEventListener('pointerdown', hideTooltip, true);
  document.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('blur', hideTooltip);
  window.addEventListener('keydown', hideTooltip);
}

ensureWin98TooltipInstalled();