import OBR from '@owlbear-rodeo/sdk';
import { META_KEYS, type RoomRosterMetadata } from '../types/metadata';
import type { CombatLogEntry } from '../types/broadcast';

export type SfxSlotId =
  | 'ui_click'
  | 'ui_error'
  | 'clippy_pop'
  | 'turn_start'
  | 'dice_roll'
  | 'roll_crit'
  | 'roll_fumble'
  | 'gun_handgun'
  | 'gun_rifle'
  | 'gun_shotgun'
  | 'gun_reload'
  | 'gun_empty'
  | 'melee_blunt'
  | 'melee_slash'
  | 'melee_pierce'
  | 'melee_unarmed'
  | 'melee_bite'
  | 'weapon_drop'
  | 'hurt_male'
  | 'hurt_female'
  | 'stress_alert'
  | 'red_circle';

export interface SfxSlotMeta {
  id: SfxSlotId;
  group: 'UI 与助手' | '掷骰判定' | '枪械' | '近战武器分支' | '受击与危机';
  label: string;
  desc: string;
}

export const SFX_SLOTS: SfxSlotMeta[] = [
  { id: 'ui_click', group: 'UI 与助手', label: '按钮点击', desc: '动作栏有效按钮点击' },
  { id: 'ui_error', group: 'UI 与助手', label: '操作受阻', desc: '点击置灰/不可用按钮' },
  { id: 'clippy_pop', group: 'UI 与助手', label: 'Clippy 冒泡', desc: '桌面助手弹出规则气泡' },
  { id: 'turn_start', group: 'UI 与助手', label: '回合切换 (短音)', desc: '战斗开始 / 切换先攻轮次' },
  { id: 'dice_roll', group: '掷骰判定', label: '常规掷骰', desc: '普通技能检定与对抗掷骰' },
  { id: 'roll_crit', group: '掷骰判定', label: '大成功 (魂3弹反)', desc: '出目 01 大成功提示' },
  { id: 'roll_fumble', group: '掷骰判定', label: '大失败', desc: '出目 96-100 大失败 / 卡壳' },
  { id: 'gun_handgun', group: '枪械', label: '手枪开火 (随机)', desc: '手枪 / 左轮开火，支持多变体随机' },
  { id: 'gun_rifle', group: '枪械', label: '步枪开火 (随机)', desc: '步枪 / 狙击枪开火，支持多变体随机' },
  { id: 'gun_shotgun', group: '枪械', label: '霰弹枪 (随机)', desc: '霰弹 / 独头弹开火，支持多变体随机' },
  { id: 'gun_reload', group: '枪械', label: '换弹 / 排障', desc: '装填弹药与排除卡壳' },
  { id: 'gun_empty', group: '枪械', label: '空枪 / 卡壳', desc: '弹匣归零或扣扳机卡壳咔嗒' },
  { id: 'melee_blunt', group: '近战武器分支', label: '钝击 / 重击', desc: '撬棍 / 球棒 / 铁管 / 重锤 / 默认近战' },
  { id: 'melee_slash', group: '近战武器分支', label: '利刃 / 斩击', desc: '消防斧 / 砍刀 / 长剑 / 锯刃劈砍' },
  { id: 'melee_pierce', group: '近战武器分支', label: '穿刺 / 突刺', desc: '匕首突刺 / 长矛 / 标枪 / 贯穿' },
  { id: 'melee_unarmed', group: '近战武器分支', label: '徒手 / 拳脚', desc: '挥拳 / 踢踹 / 擒抱重摔' },
  { id: 'melee_bite', group: '近战武器分支', label: '撕咬 / 爪击', desc: '野兽 / 怪物啃咬与利爪扑击' },
  { id: 'weapon_drop', group: '近战武器分支', label: '掉落 / 拾取', desc: '缴械掉落 / 自由丢弃 / 拾取' },
  { id: 'hurt_male', group: '受击与危机', label: '男角色受击 (随机)', desc: '男声线掉血时随机抽取（魂1/魂3/法环/黑环）' },
  { id: 'hurt_female', group: '受击与危机', label: '女角色受击 (随机)', desc: '女声线掉血时随机抽取（魂3/法环/黑环）' },
  { id: 'stress_alert', group: '受击与危机', label: '压力 / 濒死', desc: '50% 战损 / 100% 异化 / 0 HP 濒死' },
  { id: 'red_circle', group: '受击与危机', label: '红圈锁定 (危)', desc: '附加红圈与现实检定预警（只狼危）' },
];

export interface RoomSfxMetadata {
  version: 1;
  baseUrl: string;
}

export interface SfxCue {
  slot: SfxSlotId;
  delayMs?: number;
}

interface SfxManifest {
  variants?: Partial<Record<SfxSlotId, string[]>>;
}

const KEY_VOLUME = 'mzb_sfx_volume';
const KEY_MUTED = 'mzb_sfx_muted';

let audioCtx: AudioContext | null = null;
let cachedRoomBaseUrl = '';
let manifestLoadedForUrl = '';
let manifestVariants: Partial<Record<SfxSlotId, string[]>> = {};

const lastPlayedAt = new Map<SfxSlotId, number>();
const lastVariantIdx = new Map<SfxSlotId, number>();
const lastVariantTag = new Map<SfxSlotId, string>();
const extUrlCache = new Map<string, string | null>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function getSfxVolume(): number {
  try {
    const raw = localStorage.getItem(KEY_VOLUME);
    if (raw === null) return 0.7;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.7;
  } catch {
    return 0.7;
  }
}

export function setSfxVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, vol));
  try {
    localStorage.setItem(KEY_VOLUME, String(clamped));
  } catch {
    // ignore
  }
}

export function isSfxMuted(): boolean {
  try {
    return localStorage.getItem(KEY_MUTED) === '1';
  } catch {
    return false;
  }
}

export function setSfxMuted(muted: boolean): void {
  try {
    localStorage.setItem(KEY_MUTED, muted ? '1' : '0');
  } catch {
    // ignore
  }
}

export function normalizeSfxBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export function setCachedRoomSfxBaseUrl(url: string): void {
  const next = normalizeSfxBaseUrl(url);
  if (next !== cachedRoomBaseUrl) {
    cachedRoomBaseUrl = next;
    manifestLoadedForUrl = '';
    manifestVariants = {};
    extUrlCache.clear();
    lastVariantIdx.clear();
    lastVariantTag.clear();
  }
}

export function getCachedRoomSfxBaseUrl(): string {
  return cachedRoomBaseUrl;
}

export function getSlotVariantCount(slot: SfxSlotId): number {
  return manifestVariants[slot]?.length ?? 0;
}

export function getLastVariantTag(slot: SfxSlotId): string | undefined {
  return lastVariantTag.get(slot);
}

export async function reloadRoomSfxManifest(force = false): Promise<void> {
  const base = cachedRoomBaseUrl;
  if (!base) {
    manifestVariants = {};
    manifestLoadedForUrl = '';
    return;
  }
  if (!force && manifestLoadedForUrl === base) return;
  manifestLoadedForUrl = base;
  if (force) {
    extUrlCache.clear();
  }
  try {
    const resp = await fetch(`${base}manifest.json`, { cache: 'no-store' });
    if (!resp.ok) {
      manifestVariants = {};
      return;
    }
    const data = (await resp.json()) as SfxManifest;
    const cleaned: Partial<Record<SfxSlotId, string[]>> = {};
    if (data && data.variants && typeof data.variants === 'object') {
      for (const [k, v] of Object.entries(data.variants)) {
        if (Array.isArray(v)) {
          const valid = v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
          if (valid.length > 0) {
            cleaned[k as SfxSlotId] = valid;
          }
        }
      }
    }
    manifestVariants = cleaned;
  } catch {
    manifestVariants = {};
  }
}

export async function refreshRoomSfxConfig(): Promise<string> {
  if (!OBR.isAvailable) return cachedRoomBaseUrl;
  try {
    const meta = await OBR.room.getMetadata();
    const cfg = meta[META_KEYS.ROOM_SFX] as RoomSfxMetadata | undefined;
    const next = normalizeSfxBaseUrl(cfg?.baseUrl ?? '');
    setCachedRoomSfxBaseUrl(next);
    if (next) {
      await reloadRoomSfxManifest(false);
    }
    return next;
  } catch {
    return cachedRoomBaseUrl;
  }
}

export async function saveRoomSfxBaseUrl(rawUrl: string): Promise<string> {
  const clean = normalizeSfxBaseUrl(rawUrl);
  setCachedRoomSfxBaseUrl(clean);
  if (OBR.isAvailable) {
    await OBR.room.setMetadata({
      [META_KEYS.ROOM_SFX]: {
        version: 1,
        baseUrl: clean,
      } satisfies RoomSfxMetadata,
    });
  }
  if (clean) {
    await reloadRoomSfxManifest(true);
  }
  return clean;
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function tone(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    type: OscillatorType;
    freq: number;
    endFreq?: number;
    start: number;
    dur: number;
    gain: number;
  }
): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freq, opts.start);
  if (typeof opts.endFreq === 'number') {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), opts.start + opts.dur);
  }
  g.gain.setValueAtTime(0.0001, opts.start);
  g.gain.linearRampToValueAtTime(opts.gain, opts.start + Math.min(0.01, opts.dur * 0.2));
  g.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);
  osc.connect(g);
  g.connect(master);
  osc.start(opts.start);
  osc.stop(opts.start + opts.dur + 0.02);
}

function noiseBurst(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    start: number;
    dur: number;
    gain: number;
    filterType: BiquadFilterType;
    freq: number;
    endFreq?: number;
    q?: number;
  }
): void {
  const src = ctx.createBufferSource();
  src.buffer = createNoiseBuffer(ctx, opts.dur + 0.02);
  const flt = ctx.createBiquadFilter();
  flt.type = opts.filterType;
  flt.frequency.setValueAtTime(opts.freq, opts.start);
  if (typeof opts.endFreq === 'number') {
    flt.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), opts.start + opts.dur);
  }
  if (opts.q) flt.Q.setValueAtTime(opts.q, opts.start);

  const g = ctx.createGain();
  g.gain.setValueAtTime(opts.gain, opts.start);
  g.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);

  src.connect(flt);
  flt.connect(g);
  g.connect(master);
  src.start(opts.start);
  src.stop(opts.start + opts.dur + 0.02);
}

/** 内置复古 Web Audio 合成器（未配置外链或单文件缺失时无缝兜底） */
function playSynthSlot(slot: SfxSlotId, volume: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.005;
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0.001, volume * 0.65), now);
  master.connect(ctx.destination);
  const jitter = 0.94 + Math.random() * 0.12;

  switch (slot) {
    case 'ui_click':
      tone(ctx, master, { type: 'square', freq: 920, endFreq: 480, start: now, dur: 0.032, gain: 0.25 });
      break;
    case 'ui_error':
      tone(ctx, master, { type: 'sawtooth', freq: 185, endFreq: 165, start: now, dur: 0.14, gain: 0.28 });
      tone(ctx, master, { type: 'square', freq: 138, endFreq: 128, start: now + 0.05, dur: 0.15, gain: 0.24 });
      break;
    case 'clippy_pop':
      tone(ctx, master, { type: 'triangle', freq: 660, endFreq: 880, start: now, dur: 0.06, gain: 0.3 });
      tone(ctx, master, { type: 'triangle', freq: 1046, endFreq: 1175, start: now + 0.065, dur: 0.075, gain: 0.26 });
      break;
    case 'turn_start':
      tone(ctx, master, { type: 'triangle', freq: 523.25, start: now, dur: 0.09, gain: 0.3 });
      tone(ctx, master, { type: 'triangle', freq: 659.25, start: now + 0.08, dur: 0.14, gain: 0.32 });
      break;
    case 'dice_roll':
      [0, 0.048, 0.095, 0.145].forEach((off, idx) => {
        const f = 1200 + ((idx * 310) % 700);
        noiseBurst(ctx, master, {
          start: now + off,
          dur: 0.032,
          gain: 0.32 - idx * 0.04,
          filterType: 'bandpass',
          freq: f,
          q: 3.2,
        });
      });
      break;
    case 'roll_crit':
      tone(ctx, master, { type: 'triangle', freq: 120, endFreq: 52, start: now, dur: 0.24, gain: 0.72 });
      tone(ctx, master, { type: 'sine', freq: 980, endFreq: 740, start: now, dur: 0.38, gain: 0.38 });
      noiseBurst(ctx, master, { start: now, dur: 0.12, gain: 0.45, filterType: 'highpass', freq: 1900 });
      break;
    case 'roll_fumble':
      tone(ctx, master, { type: 'sawtooth', freq: 311, endFreq: 277, start: now, dur: 0.18, gain: 0.28 });
      tone(ctx, master, { type: 'sawtooth', freq: 233, endFreq: 185, start: now + 0.16, dur: 0.32, gain: 0.3 });
      break;
    case 'gun_handgun':
      noiseBurst(ctx, master, { start: now, dur: 0.14, gain: 0.72, filterType: 'bandpass', freq: 1450 * jitter, endFreq: 320, q: 0.9 });
      tone(ctx, master, { type: 'triangle', freq: 210 * jitter, endFreq: 48, start: now, dur: 0.09, gain: 0.65 });
      break;
    case 'gun_rifle':
      noiseBurst(ctx, master, { start: now, dur: 0.22, gain: 0.85, filterType: 'highpass', freq: 420 * jitter, endFreq: 180 });
      tone(ctx, master, { type: 'sawtooth', freq: 260 * jitter, endFreq: 42, start: now, dur: 0.13, gain: 0.6 });
      break;
    case 'gun_shotgun':
      noiseBurst(ctx, master, { start: now, dur: 0.24, gain: 0.95, filterType: 'bandpass', freq: 1900 * jitter, endFreq: 280, q: 0.6 });
      tone(ctx, master, { type: 'triangle', freq: 185 * jitter, endFreq: 38, start: now, dur: 0.18, gain: 0.85 });
      break;
    case 'gun_reload':
      noiseBurst(ctx, master, { start: now, dur: 0.04, gain: 0.38, filterType: 'bandpass', freq: 2400, q: 4 });
      noiseBurst(ctx, master, { start: now + 0.11, dur: 0.055, gain: 0.45, filterType: 'bandpass', freq: 1750, q: 3.5 });
      tone(ctx, master, { type: 'square', freq: 720, endFreq: 980, start: now + 0.11, dur: 0.04, gain: 0.18 });
      break;
    case 'gun_empty':
      noiseBurst(ctx, master, { start: now, dur: 0.028, gain: 0.48, filterType: 'highpass', freq: 2200 });
      tone(ctx, master, { type: 'square', freq: 1350, endFreq: 600, start: now, dur: 0.025, gain: 0.22 });
      break;
    case 'melee_blunt':
      noiseBurst(ctx, master, { start: now, dur: 0.11, gain: 0.62, filterType: 'lowpass', freq: 680, endFreq: 140 });
      tone(ctx, master, { type: 'sine', freq: 155, endFreq: 44, start: now, dur: 0.12, gain: 0.76 });
      break;
    case 'melee_slash':
      noiseBurst(ctx, master, { start: now, dur: 0.13, gain: 0.68, filterType: 'bandpass', freq: 2800, endFreq: 950, q: 1.8 });
      tone(ctx, master, { type: 'sawtooth', freq: 920, endFreq: 310, start: now, dur: 0.08, gain: 0.22 });
      break;
    case 'melee_pierce':
      noiseBurst(ctx, master, { start: now, dur: 0.08, gain: 0.7, filterType: 'highpass', freq: 1700 });
      tone(ctx, master, { type: 'triangle', freq: 420, endFreq: 95, start: now, dur: 0.09, gain: 0.52 });
      break;
    case 'melee_unarmed':
      noiseBurst(ctx, master, { start: now, dur: 0.085, gain: 0.55, filterType: 'lowpass', freq: 520, endFreq: 120 });
      tone(ctx, master, { type: 'sine', freq: 130, endFreq: 38, start: now, dur: 0.1, gain: 0.8 });
      break;
    case 'melee_bite':
      noiseBurst(ctx, master, { start: now, dur: 0.07, gain: 0.68, filterType: 'bandpass', freq: 1350, q: 2.2 });
      noiseBurst(ctx, master, { start: now + 0.05, dur: 0.09, gain: 0.58, filterType: 'lowpass', freq: 720 });
      tone(ctx, master, { type: 'sawtooth', freq: 165, endFreq: 75, start: now, dur: 0.11, gain: 0.35 });
      break;
    case 'weapon_drop':
      tone(ctx, master, { type: 'triangle', freq: 860, endFreq: 410, start: now, dur: 0.07, gain: 0.32 });
      noiseBurst(ctx, master, { start: now + 0.055, dur: 0.06, gain: 0.36, filterType: 'bandpass', freq: 1850, q: 2.5 });
      break;
    case 'hurt_male':
      tone(ctx, master, { type: 'sawtooth', freq: 155 * jitter, endFreq: 98, start: now, dur: 0.22, gain: 0.34 });
      noiseBurst(ctx, master, { start: now, dur: 0.16, gain: 0.18, filterType: 'bandpass', freq: 540, q: 2.8 });
      break;
    case 'hurt_female':
      tone(ctx, master, { type: 'triangle', freq: 410 * jitter, endFreq: 265, start: now, dur: 0.19, gain: 0.36 });
      noiseBurst(ctx, master, { start: now, dur: 0.13, gain: 0.15, filterType: 'bandpass', freq: 1200, q: 2.4 });
      break;
    case 'stress_alert':
      tone(ctx, master, { type: 'sine', freq: 92, endFreq: 68, start: now, dur: 0.18, gain: 0.65 });
      tone(ctx, master, { type: 'sine', freq: 96, endFreq: 62, start: now + 0.22, dur: 0.22, gain: 0.7 });
      tone(ctx, master, { type: 'sawtooth', freq: 440, endFreq: 415, start: now, dur: 0.38, gain: 0.12 });
      break;
    case 'red_circle':
      tone(ctx, master, { type: 'sawtooth', freq: 620, endFreq: 560, start: now, dur: 0.42, gain: 0.38 });
      tone(ctx, master, { type: 'square', freq: 311, endFreq: 288, start: now, dur: 0.45, gain: 0.28 });
      noiseBurst(ctx, master, { start: now, dur: 0.18, gain: 0.45, filterType: 'highpass', freq: 1600 });
      break;
  }
}

async function tryPlayExternalUrl(url: string, volume: number): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const audio = new Audio(url);
      audio.volume = Math.max(0, Math.min(1, volume));
      audio.preload = 'auto';
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      audio.addEventListener('error', () => done(false), { once: true });
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => done(true)).catch(() => done(false));
      } else {
        done(true);
      }
      window.setTimeout(() => done(false), 1200);
    } catch {
      resolve(false);
    }
  });
}

function pickRandomIndexAvoidRepeat(slot: SfxSlotId, len: number): number {
  if (len <= 1) return 0;
  const prev = lastVariantIdx.get(slot);
  let idx = Math.floor(Math.random() * len);
  if (idx === prev) {
    idx = (idx + 1 + Math.floor(Math.random() * (len - 1))) % len;
  }
  lastVariantIdx.set(slot, idx);
  return idx;
}

export async function playSfx(
  slot: SfxSlotId,
  opts?: { force?: boolean }
): Promise<'external' | 'synth' | 'muted'> {
  if (!opts?.force && isSfxMuted()) return 'muted';
  const vol = getSfxVolume();
  if (!opts?.force && vol <= 0.001) return 'muted';

  const nowMs = Date.now();
  const prevMs = lastPlayedAt.get(slot) ?? 0;
  if (!opts?.force && nowMs - prevMs < 60) return 'muted';
  lastPlayedAt.set(slot, nowMs);

  const base = cachedRoomBaseUrl;
  if (base) {
    if (manifestLoadedForUrl !== base) {
      await reloadRoomSfxManifest(false);
    }

    // 1. 优先走 manifest.json 声明的多变体池随机轮播
    const variants = manifestVariants[slot];
    if (variants && variants.length > 0) {
      const pickedIdx = pickRandomIndexAvoidRepeat(slot, variants.length);
      const entry = variants[pickedIdx];
      const url = /^https?:\/\//i.test(entry) ? entry : `${base}${entry}`;
      const ok = await tryPlayExternalUrl(url, vol);
      if (ok) {
        lastVariantTag.set(
          slot,
          variants.length > 1 ? `外链 #${pickedIdx + 1}/${variants.length}` : '外链'
        );
        return 'external';
      }
    }

    // 2. 无 manifest.json 或未声明该槽位时，自动探测单文件
    const cacheKey = `${base}|${slot}`;
    const known = extUrlCache.get(cacheKey);
    if (typeof known === 'string') {
      const ok = await tryPlayExternalUrl(known, vol);
      if (ok) {
        lastVariantTag.set(slot, '外链');
        return 'external';
      }
    } else if (known === undefined) {
      for (const ext of ['mp3', 'ogg', 'wav']) {
        const candidate = `${base}${slot}.${ext}`;
        const ok = await tryPlayExternalUrl(candidate, vol);
        if (ok) {
          extUrlCache.set(cacheKey, candidate);
          lastVariantTag.set(slot, '外链');
          return 'external';
        }
      }
      extUrlCache.set(cacheKey, null);
    }
  }

  lastVariantTag.delete(slot);
  playSynthSlot(slot, vol);
  return 'synth';
}

export function playSfxPlan(cues: SfxCue[]): void {
  for (const cue of cues) {
    if (cue.delayMs && cue.delayMs > 0) {
      window.setTimeout(() => {
        void playSfx(cue.slot);
      }, cue.delayMs);
    } else {
      void playSfx(cue.slot);
    }
  }
}

function inferMeleeBranch(text: string): SfxSlotId {
  if (/撕咬|啃咬|咬|扑咬|利爪|爪击|触手|野兽|猎犬|恶犬|狼/.test(text)) return 'melee_bite';
  if (/穿刺|突刺|捅|戳|贯穿|长矛|标枪|匕首|短刀|冰锥|尖刺|针|弩|箭/.test(text)) return 'melee_pierce';
  if (/砍|斩|斧|刀|剑|镰|电锯|锯|碎玻璃|利刃|割|劈/.test(text)) return 'melee_slash';
  if (/徒手|挥拳|拳|踢|踹|擒抱|摔|头槌|肘击|膝撞|冲撞|撞击|格斗/.test(text)) return 'melee_unarmed';
  return 'melee_blunt';
}

function resolveHurtVoiceFromLog(
  text: string,
  roster?: RoomRosterMetadata
): 'hurt_male' | 'hurt_female' | null {
  if (!roster) return null;
  const chars = Object.values(roster.characters).filter(
    (c) => c.name && (c.voiceType === 'male' || c.voiceType === 'female')
  );
  if (chars.length === 0) return null;

  const scored: Array<{ voice: 'male' | 'female'; score: number }> = [];
  for (const ch of chars) {
    const idx = text.indexOf(ch.name);
    if (idx === -1) continue;
    const before = text.slice(Math.max(0, idx - 8), idx);
    const after = text.slice(idx + ch.name.length, idx + ch.name.length + 12);
    let score = 1;
    if (/(?:命中|击中|伤及|对|→|->)\s*$/.test(before)) score += 10;
    if (/^\s*(?:受到|受伤|掉血|HP|损失|濒死|被)/.test(after)) score += 10;
    if (/^\s*(?:使用|挥舞|发动|对|攻击|射击|开火)/.test(after)) score -= 5;
    scored.push({ voice: ch.voiceType as 'male' | 'female', score });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  if (scored[0].score <= 0) return null;
  return scored[0].voice === 'male' ? 'hurt_male' : 'hurt_female';
}

export function inferSfxPlanFromLogEntry(
  entry: CombatLogEntry,
  roster?: RoomRosterMetadata
): SfxCue[] {
  const text = `${entry.title} ${entry.detail}`;
  const cues: SfxCue[] = [];

  const isMiss = /落空|闪避成功|未命中|挥空/.test(text);

  if (entry.roll?.level === 'critical') {
    cues.push({ slot: 'roll_crit' });
  } else if (entry.roll?.level === 'fumble') {
    cues.push({ slot: 'roll_fumble' });
  } else if (entry.kind === 'red_circle') {
    cues.push({ slot: 'red_circle' });
  } else if (entry.kind === 'turn') {
    cues.push({ slot: 'turn_start' });
  } else if (entry.kind === 'stress') {
    cues.push({ slot: 'stress_alert' });
  } else if (/卡壳|空枪|弹药不足|弹药耗尽/.test(text)) {
    cues.push({ slot: 'gun_empty' });
  } else if (/换弹|装填|排障/.test(text)) {
    cues.push({ slot: 'gun_reload' });
  } else if (/缴械|扔地上|丢弃|拾取|掉落/.test(text)) {
    cues.push({ slot: 'weapon_drop' });
  } else if (/霰弹|独头弹/.test(text)) {
    cues.push({ slot: 'gun_shotgun' });
  } else if (/步枪|狙击|冲锋枪/.test(text)) {
    cues.push({ slot: 'gun_rifle' });
  } else if (/手枪|左轮|射击|开火|抵近/.test(text)) {
    cues.push({ slot: 'gun_handgun' });
  } else if (/濒死|异化|战损/.test(text)) {
    cues.push({ slot: 'stress_alert' });
  } else if (!isMiss && (entry.kind === 'damage' || /命中|撕咬|造成\s*\d+\s*点?.*伤害/.test(text))) {
    cues.push({ slot: inferMeleeBranch(text) });
  } else if (!isMiss && entry.kind === 'roll') {
    cues.push({ slot: 'dice_roll' });
  }

  const dealtDamage =
    !isMiss &&
    (entry.kind === 'damage' || /受到\s*[1-9]\d*\s*点|造成\s*[1-9]\d*\s*点?.*伤害|HP\s*-\s*[1-9]/.test(text));
  if (dealtDamage) {
    const hurtSlot = resolveHurtVoiceFromLog(text, roster);
    if (hurtSlot) {
      cues.push({ slot: hurtSlot, delayMs: cues.length > 0 ? 110 : 0 });
    }
  }

  return cues;
}
