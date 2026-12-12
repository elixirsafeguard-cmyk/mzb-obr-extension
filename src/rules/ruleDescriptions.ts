import {
  ACTION_COMMON_TEXTS,
  ACTION_TIPS,
  BADGE_TIPS,
  STATUS_TIPS,
} from './tooltipTexts';

export {
  HUD_TIPS,
  LAMP_BAR_TIPS,
  SIDEBAR_TIPS,
  FEAT_TIP_OVERRIDES,
} from './tooltipTexts';

export interface TooltipPayload {
  title: string;
  badge?: string;
  slot?: string;
  flavor?: string;
  body: string;
  meta?: string;
  warn?: string;
}

/** 将模板中的 {key} 占位符替换为动态数值 */
export function formatTip(
  template: string,
  vars: Record<string, string | number> = {}
): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `{${key}}`
  );
}

export function getActionTooltip(params: {
  id: string;
  label: string;
  shortLabel: string;
  slot: string;
  provokesAoO?: boolean;
  canUseHalfMoveBonus?: boolean;
  triggersDyingRuptureWarning?: boolean;
  disabledReason?: string;
}): TooltipPayload {
  const preset = ACTION_TIPS[params.id];
  const slotNames: Record<string, string> = {
    standard: '标准动作',
    move: '移动动作',
    full_round: '整轮动作',
    reaction: '反应动作',
    free: '自由动作',
  };
  const slotCn = slotNames[params.slot] ?? params.slot;

  const title =
    preset?.title ??
    formatTip(ACTION_COMMON_TEXTS.fallbackTitle, { label: params.label, slotCn });
  const body =
    preset?.body ??
    formatTip(ACTION_COMMON_TEXTS.fallbackBody, { label: params.label, slotCn });

  const metaParts: string[] = [`消耗：${slotCn}`];
  if (preset?.meta && preset.meta.length > 0) {
    metaParts.push(...preset.meta);
  }
  if (params.canUseHalfMoveBonus) {
    metaParts.push(ACTION_COMMON_TEXTS.halfMoveBonus);
  }
  if (!preset?.customAoOTag) {
    metaParts.push(params.provokesAoO ? ACTION_COMMON_TEXTS.provokesAoO : ACTION_COMMON_TEXTS.noAoO);
  }

  const warnParts: string[] = [];
  if (params.triggersDyingRuptureWarning) {
    warnParts.push(ACTION_COMMON_TEXTS.dyingRupture);
  }
  if (params.disabledReason) {
    warnParts.push(
      formatTip(ACTION_COMMON_TEXTS.disabledPrefix, {
        reason: params.disabledReason || ACTION_COMMON_TEXTS.defaultDisabledReason,
      })
    );
  }

  return {
    title,
    badge: slotCn,
    slot: params.slot,
    flavor: preset?.flavor,
    body,
    meta: metaParts.join('|'),
    warn: warnParts.length > 0 ? warnParts.join('\n') : undefined,
  };
}

export function getStatusTooltip(statusId: string, fallbackLabel: string): TooltipPayload {
  const entry = STATUS_TIPS[statusId];
  if (entry) return entry;
  return {
    title: fallbackLabel,
    body: `当前附加状态：【${fallbackLabel}】。`,
  };
}

export function getBadgeTooltip(key: string, label: string): TooltipPayload {
  const k = `${key} ${label}`.toLowerCase();
  let body = formatTip(BADGE_TIPS.fallback, { label });

  if (k.includes('lit') || k.includes('照明') || k.includes('强光')) {
    body = BADGE_TIPS.lit;
  } else if (k.includes('high') || k.includes('高台')) {
    body = BADGE_TIPS.high;
  } else if (k.includes('cover') || k.includes('掩蔽')) {
    body = BADGE_TIPS.cover;
  } else if (k.includes('red_blade') || k.includes('红刀')) {
    body = BADGE_TIPS.red_blade;
  } else if (k.includes('aim') || k.includes('瞄准') || k.includes('弱点')) {
    body = BADGE_TIPS.aim;
  } else if (k.includes('ready') || k.includes('准备') || k.includes('迎击')) {
    body = BADGE_TIPS.ready;
  } else if (k.includes('stealth') || k.includes('潜行') || k.includes('隐蔽')) {
    body = BADGE_TIPS.stealth;
  } else if (k.includes('damocles') || k.includes('达摩')) {
    body = BADGE_TIPS.damocles;
  }

  return {
    title: `标记：${label}`,
    body,
  };
}
