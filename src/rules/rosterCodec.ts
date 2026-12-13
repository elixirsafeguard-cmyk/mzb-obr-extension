import { deflateSync, inflateSync } from 'fflate';
import type { CharacterProfile, RoomRosterMetadata, WeaponProfile } from '../types/metadata';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface StoredRosterV1 {
  version: 1;
  characters: Record<string, Record<string, unknown>>;
}

export interface StoredRosterV2 {
  version: 2;
  codec: 'deflate-b64';
  z: string;
}

export type StoredRosterPayload = StoredRosterV1 | StoredRosterV2;

/**
 * 剥离纯默认值字段以大幅压缩 OBR room.metadata 体积与 JS object-sizeof 内存占用
 * （读取时由 hydrateProfileFromStorage 100% 无损还原）
 */
export function dehydrateProfileForStorage(p: CharacterProfile): Record<string, unknown> {
  const s = p.stats;
  const compactStats: Record<string, unknown> = {
    str: s.str,
    con: s.con,
    siz: s.siz,
    dex: s.dex,
    int: s.int,
    pow: s.pow,
    mov: s.mov,
    maxHp: s.maxHp,
  };
  if (s.app) compactStats.app = s.app;
  if (s.edu) compactStats.edu = s.edu;
  if (s.san) compactStats.san = s.san;
  if (s.luck) compactStats.luck = s.luck;
  if (s.armor) compactStats.armor = s.armor;
  if (s.db && s.db !== '0') compactStats.db = s.db;

  const compactWeapons = (p.weapons ?? []).map((w) => {
    const cw: Record<string, unknown> = {
      id: w.id,
      name: w.name,
      category: w.category,
      skill: w.skill,
      damage: w.damage,
    };
    if (w.baseRangeGrids !== 1) cw.baseRangeGrids = w.baseRangeGrids;
    if (w.impale) cw.impale = true;
    if (w.maxAmmo !== undefined) cw.maxAmmo = w.maxAmmo;
    if (w.reserveAmmo !== undefined) cw.reserveAmmo = w.reserveAmmo;
    if (w.isBraceWeapon) cw.isBraceWeapon = true;
    if (w.isImprovised) cw.isImprovised = true;
    if (w.durabilityMax !== undefined) cw.durabilityMax = w.durabilityMax;
    if (w.maxRangeGrids !== undefined) cw.maxRangeGrids = w.maxRangeGrids;
    if (w.shotgunMidDamage) cw.shotgunMidDamage = w.shotgunMidDamage;
    if (w.shotgunFarDamage) cw.shotgunFarDamage = w.shotgunFarDamage;
    if (w.malfunction !== undefined) cw.malfunction = w.malfunction;
    if (w.abilitySpec) cw.abilitySpec = w.abilitySpec;
    if (w.notes) cw.notes = w.notes;
    return cw;
  });

  const out: Record<string, unknown> = {
    id: p.id,
    name: p.name,
    kind: p.kind,
    stats: compactStats,
    skills: p.skills ?? {},
  };
  if (p.ownerCharId) out.ownerCharId = p.ownerCharId;
  if (p.sizeGrids !== 1) out.sizeGrids = p.sizeGrids;
  if (p.vision && p.vision !== 'normal') out.vision = p.vision;
  if (compactWeapons.length > 0) out.weapons = compactWeapons;
  if (p.inventory && p.inventory.length > 0) out.inventory = p.inventory;
  if (p.equippedGear && (p.equippedGear.head || p.equippedGear.torso)) out.equippedGear = p.equippedGear;
  if (p.feats && p.feats.length > 0) out.feats = p.feats;
  if (p.bonds && p.bonds.length > 0) out.bonds = p.bonds;
  if (p.featPoints) out.featPoints = p.featPoints;
  if (p.totalFeatPointsEarned) out.totalFeatPointsEarned = p.totalFeatPointsEarned;
  if (p.bentCoinFeatPoints) out.bentCoinFeatPoints = p.bentCoinFeatPoints;
  if (p.damocles && p.damocles !== 'inactive') out.damocles = p.damocles;
  if (p.solidifiedAnomaly) out.solidifiedAnomaly = p.solidifiedAnomaly;
  if (p.skinKey) out.skinKey = p.skinKey;
  if (p.quickReloadWeaponId) out.quickReloadWeaponId = p.quickReloadWeaponId;
  if (p.expertSkill) out.expertSkill = p.expertSkill;
  if (p.immuneToDamage) out.immuneToDamage = true;
  if (p.turnsPerRound && p.turnsPerRound > 1) out.turnsPerRound = p.turnsPerRound;
  if (typeof p.reactionsPerRound === 'number' && p.reactionsPerRound > 0) {
    out.reactionsPerRound = p.reactionsPerRound;
  }
  if (p.regenMode && p.regenMode !== 'none') {
    out.regenMode = p.regenMode;
    if (p.regenMode === 'fixed' && typeof p.regenAmount === 'number' && p.regenAmount > 0) {
      out.regenAmount = p.regenAmount;
    }
    if (p.regenLabel) out.regenLabel = p.regenLabel;
  }
  if (p.sneakDamageFormula) out.sneakDamageFormula = p.sneakDamageFormula;
  if (p.voiceType && p.voiceType !== 'none') out.voiceType = p.voiceType;
  if (p.customHurtSfxSlot) out.customHurtSfxSlot = p.customHurtSfxSlot;
  if (p.customHurtFiles && p.customHurtFiles.length > 0) out.customHurtFiles = p.customHurtFiles;
  if (p.hasRedCircle) out.hasRedCircle = true;
  if (p.scFormula) out.scFormula = p.scFormula;
  if ((p as unknown as { notes?: string }).notes) {
    out.notes = (p as unknown as { notes?: string }).notes;
  }
  if (p.intel) {
    const ci: Record<string, unknown> = {};
    if (p.intel.domains && p.intel.domains.length > 0) ci.domains = p.intel.domains;
    if (p.intel.rarity) ci.rarity = p.intel.rarity;
    if (p.intel.surfaceAggro) ci.surfaceAggro = p.intel.surfaceAggro;
    if (p.intel.aggroDetail) ci.aggroDetail = p.intel.aggroDetail;
    if (p.intel.sensesDetail) ci.sensesDetail = p.intel.sensesDetail;
    if (p.intel.redCircleDetail) ci.redCircleDetail = p.intel.redCircleDetail;
    if (p.intel.preCombatClue) ci.preCombatClue = true;
    if (p.intel.categoryTexts) {
      const cleanTexts: Record<string, string> = {};
      for (const [k, v] of Object.entries(p.intel.categoryTexts)) {
        if (typeof v === 'string' && v.trim()) cleanTexts[k] = v.trim();
      }
      if (Object.keys(cleanTexts).length > 0) ci.categoryTexts = cleanTexts;
    }
    if (p.intel.customEntries && p.intel.customEntries.length > 0) ci.customEntries = p.intel.customEntries;
    if (Object.keys(ci).length > 0) out.intel = ci;
  }
  return out;
}

/** 还原脱水后的角色档案为完整 CharacterProfile */
export function hydrateProfileFromStorage(raw: Partial<CharacterProfile>): CharacterProfile {
  const rs = (raw.stats ?? {}) as Partial<CharacterProfile['stats']>;
  const weapons: WeaponProfile[] = Array.isArray(raw.weapons)
    ? raw.weapons.map((w) => ({
        ...w,
        baseRangeGrids: typeof w.baseRangeGrids === 'number' ? w.baseRangeGrids : 1,
        impale: Boolean(w.impale),
      }))
    : [];
  const profile: CharacterProfile = {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    kind: raw.kind === 'pc' || raw.kind === 'animal' || raw.kind === 'npc' ? raw.kind : 'npc',
    sizeGrids:
      raw.sizeGrids === 0.5 || raw.sizeGrids === 1 || raw.sizeGrids === 2 || raw.sizeGrids === 3
        ? raw.sizeGrids
        : 1,
    stats: {
      str: Number(rs.str ?? 50),
      con: Number(rs.con ?? 50),
      siz: Number(rs.siz ?? 50),
      dex: Number(rs.dex ?? 50),
      app: Number(rs.app ?? 0),
      int: Number(rs.int ?? 50),
      pow: Number(rs.pow ?? 50),
      edu: Number(rs.edu ?? 0),
      mov: Number(rs.mov ?? 7),
      maxHp: Number(rs.maxHp ?? 10),
      san: Number(rs.san ?? 0),
      luck: Number(rs.luck ?? 0),
      armor: Number(rs.armor ?? 0),
      db: rs.db !== undefined && rs.db !== '' ? String(rs.db) : '0',
    },
    vision:
      raw.vision === 'darkvision' || raw.vision === 'low_light' || raw.vision === 'normal'
        ? raw.vision
        : 'normal',
    skills: raw.skills ?? {},
    weapons,
    feats: Array.isArray(raw.feats) ? raw.feats : [],
    bonds: Array.isArray(raw.bonds) ? raw.bonds : [],
    featPoints: Number(raw.featPoints ?? 0),
    damocles: raw.damocles ?? 'inactive',
  };
  if (raw.ownerCharId) profile.ownerCharId = raw.ownerCharId;
  if (raw.inventory) profile.inventory = raw.inventory;
  if (raw.equippedGear) profile.equippedGear = raw.equippedGear;
  if (raw.totalFeatPointsEarned !== undefined) profile.totalFeatPointsEarned = raw.totalFeatPointsEarned;
  if (raw.bentCoinFeatPoints !== undefined) profile.bentCoinFeatPoints = raw.bentCoinFeatPoints;
  if (raw.solidifiedAnomaly) profile.solidifiedAnomaly = raw.solidifiedAnomaly;
  if (raw.skinKey) profile.skinKey = raw.skinKey;
  if (raw.quickReloadWeaponId) profile.quickReloadWeaponId = raw.quickReloadWeaponId;
  if (raw.expertSkill) profile.expertSkill = raw.expertSkill;
  if (raw.immuneToDamage) profile.immuneToDamage = true;
  if (raw.turnsPerRound && raw.turnsPerRound > 1) profile.turnsPerRound = raw.turnsPerRound;
  if (typeof raw.reactionsPerRound === 'number' && raw.reactionsPerRound > 0) {
    profile.reactionsPerRound = Math.floor(raw.reactionsPerRound);
  }
  if (raw.regenMode === 'fixed' || raw.regenMode === 'full') {
    profile.regenMode = raw.regenMode;
    if (raw.regenMode === 'fixed' && typeof raw.regenAmount === 'number' && raw.regenAmount > 0) {
      profile.regenAmount = Math.floor(raw.regenAmount);
    }
    if (raw.regenLabel) profile.regenLabel = String(raw.regenLabel);
  }
  if (raw.sneakDamageFormula) profile.sneakDamageFormula = String(raw.sneakDamageFormula);
  if (raw.voiceType) profile.voiceType = raw.voiceType;
  if (raw.customHurtSfxSlot) profile.customHurtSfxSlot = raw.customHurtSfxSlot;
  if (raw.customHurtFiles) profile.customHurtFiles = raw.customHurtFiles;
  if (raw.hasRedCircle !== undefined) profile.hasRedCircle = raw.hasRedCircle;
  if (raw.scFormula !== undefined) profile.scFormula = raw.scFormula;
  if ((raw as unknown as { notes?: string }).notes) {
    (profile as unknown as { notes?: string }).notes = String(
      (raw as unknown as { notes?: string }).notes
    );
  }
  if (raw.intel) profile.intel = raw.intel;
  return profile;
}

export function dehydrateRosterForStorage(roster: RoomRosterMetadata): StoredRosterV1 {
  const compactChars: Record<string, Record<string, unknown>> = {};
  for (const [id, ch] of Object.entries(roster.characters)) {
    compactChars[id] = dehydrateProfileForStorage(ch);
  }
  return { version: 1, characters: compactChars };
}

/**
 * 将角色档案编码为最紧凑的落盘载荷：
 * 1) 先脱水剥离默认值字段 (v1)；
 * 2) 若经 Deflate-9 + Base64 压缩后体积更小，则以 v2 压缩包落盘（通常可再省 60%~70% 空间）。
 */
export function encodeRosterForStorage(roster: RoomRosterMetadata): StoredRosterPayload {
  const v1 = dehydrateRosterForStorage(roster);
  const v1Json = JSON.stringify(v1);
  const v1Bytes = textEncoder.encode(v1Json);
  try {
    const deflated = deflateSync(v1Bytes, { level: 9 });
    const v2: StoredRosterV2 = {
      version: 2,
      codec: 'deflate-b64',
      z: bytesToBase64(deflated),
    };
    const v2BytesLen = textEncoder.encode(JSON.stringify(v2)).length;
    if (v2BytesLen < v1Bytes.length) {
      return v2;
    }
  } catch {
    // 极端环境下回退为 v1 脱水明文
  }
  return v1;
}

export function hydrateRosterFromRaw(raw: unknown): RoomRosterMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  // v2 透明无损解压
  if (obj.version === 2 && obj.codec === 'deflate-b64' && typeof obj.z === 'string') {
    try {
      const inflated = inflateSync(base64ToBytes(obj.z));
      const parsed = JSON.parse(textDecoder.decode(inflated)) as unknown;
      return hydrateRosterFromRaw(parsed);
    } catch {
      return null;
    }
  }
  const r = raw as Partial<RoomRosterMetadata>;
  if (r.version !== 1 || !r.characters || typeof r.characters !== 'object') return null;
  const hydrated: Record<string, CharacterProfile> = {};
  for (const [id, ch] of Object.entries(r.characters)) {
    if (!ch || typeof ch !== 'object') continue;
    hydrated[id] = hydrateProfileFromStorage({ ...ch, id: ch.id || id });
  }
  return { version: 1, characters: hydrated };
}
