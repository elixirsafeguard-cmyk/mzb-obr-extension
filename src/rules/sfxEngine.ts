import OBR from '@owlbear-rodeo/sdk';
import { META_KEYS } from '../types/metadata';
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
  | 'melee_hit'
  | 'melee_miss'
  | 'weapon_drop'
  | 'stress_alert'
  | 'red_circle';

export interface SfxSlotMeta {
  id: SfxSlotId;
  group: 'UI 与助手' | '掷骰判定' | '枪械' | '近战与掉落' | '危机与恐怖';
  label: string;
  desc: string;
}

export const SFX_SLOTS: SfxSlotMeta[] = [
  { id: 'ui_click', group: 'UI 与助手', label: '按钮点击', desc: '动作栏有效按钮点击' },
  { id: 'ui_error', group: 'UI 与助手', label: '操作受阻', desc: '点击置灰/不可用按钮' },
  { id: 'clippy_pop', group: 'UI 与助手', label: 'Clippy 冒泡', desc: '桌面助手弹出规则气泡' },
  { id: 'turn_start', group: 'UI 与助手', label: '回合切换', desc: '战斗开始 / 切换先攻轮次' },
  { id: 'dice_roll', group: '掷骰判定', label: '常规掷骰', desc: '普通技能检定与对抗掷骰' },
  { id: 'roll_crit', group: '掷骰判定', label: '大成功 (01)', desc: '出目 01 大成功提示' },
  { id: 'roll_fumble', group: '掷骰判定', label: '大失败', desc: '出目 96-100 大失败 / 卡壳' },
  { id: 'gun_handgun', group: '枪械', label: '手枪开火', desc: '手枪 / 左轮单射与连射' },
  { id: 'gun_rifle', group: '枪械', label: '步枪开火', desc: '步枪 / 狙击枪射击' },
  { id: 'gun_shotgun', group: '枪械', label: '霰弹枪开火', desc: '霰弹锥形 / 独头弹开火' },
  { id: 'gun_reload', group: '枪械', label: '换弹 / 排障', desc: '装填弹药与排除卡壳' },
  { id: 'gun_empty', group: '枪械', label: '空枪 / 卡壳', desc: '弹匣归零或扣扳机卡壳咔嗒' },
  { id: 'melee_hit', group: '近战与掉落', label: '近战命中', desc: '格斗 / 冲锋 / 撕咬 / 伤害结算' },
  { id: 'melee_miss', group: '近战与掉落', label: '近战落空', desc: '挥空 / 闪避成功' },
  { id: 'weapon_drop', group: '近战与掉落', label: '掉落 / 拾取', desc: '缴械掉落 / 自由丢弃 / 拾取' },
  { id: 'stress_alert', group: '危机与恐怖', label: '压力 / 濒死', desc: '50% 战损 / 100% 异化 / 0 HP 濒死' },
  { id: 'red_circle', group: '危机与恐怖', label: '红圈锁定', desc: '附加红圈与现实检定预警' },
];

export interface RoomSfxMetadata {
  version: 1;
  baseUrl: string;
}

const KEY_VOLUME = 'mzb_sfx_volume';
const KEY_MUTED = 'mzb_sfx_muted';

let audioCtx: AudioContext | null = null;
let cachedRoomBaseUrl = '';
const lastPlayedAt = new Map<SfxSlotId, number>();
const extUrlCache = new Map<string, string | null>(); // `${baseUrl}|${slot}` -> resolved url or null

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
    extUrlCache.clear();
  }
}

export function getCachedRoomSfxBaseUrl(): string {
  return cachedRoomBaseUrl;
}

export async function refreshRoomSfxConfig(): Promise<string> {
  if (!OBR.isAvailable) return cachedRoomBaseUrl;
  try {
    const meta = await OBR.room.getMetadata();
    const cfg = meta[META_KEYS.ROOM_SFX] as RoomSfxMetadata | undefined;
    const next = normalizeSfxBaseUrl(cfg?.baseUrl ?? '');
    setCachedRoomSfxBaseUrl(next);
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

/** 内置复古 Win98 / 低保真 Web Audio 合成器（公开仓库零版权风险） */
function playSynthSlot(slot: SfxSlotId, volume: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.005;
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0.001, volume * 0.65), now);
  master.connect(ctx.destination);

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
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        tone(ctx, master, {
          type: 'triangle',
          freq: f,
          start: now + idx * 0.065,
          dur: idx === 3 ? 0.32 : 0.11,
          gain: 0.34,
        });
      });
      break;
    case 'roll_fumble':
      tone(ctx, master, { type: 'sawtooth', freq: 311, endFreq: 277, start: now, dur: 0.18, gain: 0.28 });
      tone(ctx, master, { type: 'sawtooth', freq: 233, endFreq: 185, start: now + 0.16, dur: 0.32, gain: 0.3 });
      break;
    case 'gun_handgun':
      noiseBurst(ctx, master, { start: now, dur: 0.14, gain: 0.72, filterType: 'bandpass', freq: 1450, endFreq: 320, q: 0.9 });
      tone(ctx, master, { type: 'triangle', freq: 210, endFreq: 48, start: now, dur: 0.09, gain: 0.65 });
      break;
    case 'gun_rifle':
      noiseBurst(ctx, master, { start: now, dur: 0.22, gain: 0.85, filterType: 'highpass', freq: 420, endFreq: 180 });
      tone(ctx, master, { type: 'sawtooth', freq: 260, endFreq: 42, start: now, dur: 0.13, gain: 0.6 });
      break;
    case 'gun_shotgun':
      noiseBurst(ctx, master, { start: now, dur: 0.34, gain: 0.95, filterType: 'lowpass', freq: 1600, endFreq: 210 });
      tone(ctx, master, { type: 'sine', freq: 145, endFreq: 34, start: now, dur: 0.2, gain: 0.85 });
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
    case 'melee_hit':
      noiseBurst(ctx, master, { start: now, dur: 0.11, gain: 0.62, filterType: 'lowpass', freq: 720, endFreq: 160 });
      tone(ctx, master, { type: 'sine', freq: 150, endFreq: 42, start: now, dur: 0.12, gain: 0.72 });
      break;
    case 'melee_miss':
      noiseBurst(ctx, master, { start: now, dur: 0.14, gain: 0.34, filterType: 'bandpass', freq: 620, endFreq: 240, q: 1.5 });
      break;
    case 'weapon_drop':
      tone(ctx, master, { type: 'triangle', freq: 860, endFreq: 410, start: now, dur: 0.07, gain: 0.32 });
      noiseBurst(ctx, master, { start: now + 0.055, dur: 0.06, gain: 0.36, filterType: 'bandpass', freq: 1850, q: 2.5 });
      break;
    case 'stress_alert':
      tone(ctx, master, { type: 'sine', freq: 92, endFreq: 68, start: now, dur: 0.18, gain: 0.65 });
      tone(ctx, master, { type: 'sine', freq: 96, endFreq: 62, start: now + 0.22, dur: 0.22, gain: 0.7 });
      tone(ctx, master, { type: 'sawtooth', freq: 440, endFreq: 415, start: now, dur: 0.38, gain: 0.12 });
      break;
    case 'red_circle':
      tone(ctx, master, { type: 'sawtooth', freq: 110, endFreq: 98, start: now, dur: 0.48, gain: 0.34 });
      tone(ctx, master, { type: 'sawtooth', freq: 116.5, endFreq: 103, start: now, dur: 0.48, gain: 0.32 });
      noiseBurst(ctx, master, { start: now, dur: 0.42, gain: 0.18, filterType: 'bandpass', freq: 980, q: 5 });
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

/** 播放指定槽位音效，返回实际播放来源（外链或内置合成） */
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
    const cacheKey = `${base}|${slot}`;
    const known = extUrlCache.get(cacheKey);
    if (typeof known === 'string') {
      const ok = await tryPlayExternalUrl(known, vol);
      if (ok) return 'external';
    } else if (known === undefined) {
      for (const ext of ['mp3', 'ogg', 'wav']) {
        const candidate = `${base}${slot}.${ext}`;
        const ok = await tryPlayExternalUrl(candidate, vol);
        if (ok) {
          extUrlCache.set(cacheKey, candidate);
          return 'external';
        }
      }
      extUrlCache.set(cacheKey, null);
    }
  }

  playSynthSlot(slot, vol);
  return 'synth';
}

/** 从战报条目自动推断最合适的战斗音效槽位 */
export function inferSfxFromLogEntry(entry: CombatLogEntry): SfxSlotId | null {
  const text = `${entry.title} ${entry.detail}`;

  if (entry.roll?.level === 'critical') return 'roll_crit';
  if (entry.roll?.level === 'fumble') return 'roll_fumble';
  if (entry.kind === 'red_circle') return 'red_circle';
  if (entry.kind === 'turn') return 'turn_start';
  if (entry.kind === 'stress') return 'stress_alert';

  if (/卡壳|空枪|弹药不足|弹药耗尽/.test(text)) return 'gun_empty';
  if (/换弹|装填|排障/.test(text)) return 'gun_reload';
  if (/缴械|扔地上|丢弃|拾取|掉落/.test(text)) return 'weapon_drop';
  if (/霰弹|独头弹/.test(text)) return 'gun_shotgun';
  if (/步枪|狙击|冲锋枪/.test(text)) return 'gun_rifle';
  if (/手枪|左轮|射击|开火|抵近/.test(text)) return 'gun_handgun';
  if (/濒死|异化|战损/.test(text)) return 'stress_alert';
  if (entry.kind === 'damage' || /命中|撕咬|造成 .* 伤害/.test(text)) return 'melee_hit';
  if (/落空|闪避成功|未命中/.test(text)) return 'melee_miss';
  if (entry.kind === 'roll') return 'dice_roll';

  return null;
}
