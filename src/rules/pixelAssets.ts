import type { AnomalyId, StatusId } from '../types/rules';

const ASSET_VER = '231';

export function resolveAssetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '');
  const url = new URL(clean, window.location.href);
  url.searchParams.set('v', ASSET_VER);
  return url.href;
}

export const STATUS_ICON_MAP: Partial<Record<StatusId, string>> = {
  bleeding: 'bleeding.png',
  arterial_bleeding: 'barb.png',
  blinded: 'blinded.png',
  confused: 'confused.png',
  cowering: 'cowering.png',
  dazzled: 'dazzled.png',
  deafened: 'deafened.png',
  entangled: 'entangled.png',
  fascinated: 'fascinated.png',
  fatigued: 'fatigued.png',
  exhausted: 'exhausted.png',
  shaken: 'shaken.png',
  frightened: 'frightened.png',
  panicked: 'panicked.png',
  grappled: 'grappled.png',
  pinned: 'pinned.png',
  helpless: 'helpless.png',
  invisible: 'invisible.png',
  incorporeal: 'incorporeal.png',
  prone: 'prone.png',
  sickened: 'sickened.png',
  nauseated: 'nauseated.png',
  paralyzed: 'paralyzed.png',
  dying: 'dying.png',
  dazed: 'stunned.png',
  burning: 'burning.png',
  suppressed: 'suppress_fire.png',
};

export const ANOMALY_ICON_MAP: Record<AnomalyId, { file: string; calmFile: string; label: string }> = {
  flee: { file: 'mad_flee.png', calmFile: 'mad_flee_calm.png', label: '惊逃' },
  hallucination: { file: 'mad_illusion.png', calmFile: 'mad_illusion_calm.png', label: '幻象' },
  obsession: { file: 'mad_obsession.png', calmFile: 'mad_obsession_calm.png', label: '执念' },
  paranoia: { file: 'mad_paranoia.png', calmFile: 'mad_paranoia_calm.png', label: '猜疑' },
  outburst: { file: 'mad_outburst.png', calmFile: 'mad_outburst_calm.png', label: '失控' },
  berserk: { file: 'mad_berserk.png', calmFile: 'mad_berserk_calm.png', label: '爆了!' },
  compulsion: { file: 'mad_compulsion.png', calmFile: 'mad_compulsion_calm.png', label: '强迫' },
  phototropism: { file: 'mad_light.png', calmFile: 'mad_light_calm.png', label: '趋光' },
  dissociation: { file: 'mad_dissociation.png', calmFile: 'mad_dissociation_calm.png', label: '解离' },
  hoarding: { file: 'mad_hoarding.png', calmFile: 'mad_hoarding_calm.png', label: '囤积' },
  altruism: { file: 'mad_altruism.png', calmFile: 'mad_altruism_calm.png', label: '利他' },
  mimicry: { file: 'mad_mimicry.png', calmFile: 'mad_mimicry_calm.png', label: '模仿' },
  adrenaline: { file: 'mad_hyper.png', calmFile: 'mad_hyper_calm.png', label: '亢奋' },
  startle: { file: 'mad_startle.png', calmFile: 'mad_startle_calm.png', label: '应激' },
  overload: { file: 'mad_sensory.png', calmFile: 'mad_sensory_calm.png', label: '过载' },
};

export interface TacticalBadgeOption {
  key: string;
  label: string;
  file: string;
  mutexGroup?: string;
}

/** 供侧栏一键开关的战术/专长/计数像素徽章 */
export const TACTICAL_BADGE_OPTIONS: TacticalBadgeOption[] = [
  { key: 'guard', label: '贴身掩护', file: 'guard.png' },
  { key: 'sentry', label: '哨兵共享', file: 'sentry.png' },
  { key: 'share_feat', label: '共享专长', file: 'share_feat.png' },
  { key: 'lit', label: '强光照射', file: 'lit.png' },
  { key: 'weakspot', label: '破绽/失衡', file: 'weakspot.png' },
  { key: 'preempt', label: '克敌机先', file: 'preempt.png' },
  { key: 'retaliate', label: 'Retaliate!', file: 'retaliate.png' },
  { key: 'hold_breath', label: '屏息静默', file: 'hold_breath.png' },
  { key: 'play_dead', label: '装死', file: 'play_dead.png' },
  { key: 'phase_glitch', label: '虚化', file: 'phase_glitch.png' },
  { key: 'power_overload', label: '过载', file: 'power_overload.png' },
  { key: 'flying', label: '飞行', file: 'flying.png' },
  { key: 'broken', label: '破损', file: 'broken.png' },
  { key: 'elev_2f', label: '高处(+20尺)', file: 'elev_2f.png' },
  { key: 'cnt_1', label: '计数1', file: 'cnt_1.png', mutexGroup: 'cnt' },
  { key: 'cnt_2', label: '计数2', file: 'cnt_2.png', mutexGroup: 'cnt' },
  { key: 'cnt_3', label: '计数3', file: 'cnt_3.png', mutexGroup: 'cnt' },
];

export const TACTICAL_BADGE_BY_KEY = Object.fromEntries(
  TACTICAL_BADGE_OPTIONS.map((b) => [b.key, b])
);