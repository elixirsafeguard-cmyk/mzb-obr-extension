import OBR, {
  buildImage,
  buildShape,
  buildText,
  isImage,
  type BoundingBox,
  type Item,
} from '@owlbear-rodeo/sdk';
import { META_KEYS, type CharacterProfile, type RoomBestiaryMetadata, type HudAttachmentMetadata, type TokenCombatMetadata, RoomRosterMetadata } from '../types/metadata';
import {
  ANOMALY_ICON_MAP,
  resolveAssetUrl,
  STATUS_ICON_MAP,
  TACTICAL_BADGE_BY_KEY,
} from '../rules/pixelAssets';
import { STATUS_LABELS } from '../rules/statusRules';
import { extractRoomBestiary, extractRoomRoster, extractSceneCombat, withObrRetry } from './storage';
import { findSkinKeyByName, resolveTokenSkinMeta, resolveTokenSkinVariant } from '../rules/tokenSkins';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';
import { inspectSceneHudIntegrity } from '../rules/hudIntegrityRules';
import { isPrimaryGmLeader } from './gmLeaderElection';

// 旧插件元数据键名，用于自动清理重叠残留的血条与状态图标
const LEGACY_KEYS = [
  'com.mencius.combat.status/badge',
  'com.mencius.combat.status/barPart',
  'com.mencius.combat.status/stressPart',
];

const RIM_SLOTS: ReadonlyArray<readonly [number, number]> = [
  [-0.37, -0.34],
  [-0.45, -0.02],
  [-0.37, 0.30],
  [0.37, 0.30],
  [0.45, -0.02],
  [-0.64, -0.18],
  [-0.64, 0.14],
  [0.64, 0.14],
  [0.64, -0.18],
];

function isOwnedHudOrLegacy(item: Item, ownerId: string): boolean {
  const tag = item.metadata[META_KEYS.HUD_PART] as HudAttachmentMetadata | undefined;
  if (tag && tag.ownerId === ownerId) return true;
  if (item.layer === 'ATTACHMENT' && item.attachedTo === ownerId) {
    for (const lk of LEGACY_KEYS) {
      if (item.metadata[lk]) return true;
    }
  }
  return false;
}

function getTokenWorldSize(token: Item, bounds: BoundingBox, sceneDpi: number): number {
  if (isImage(token) && token.image?.width && token.grid?.dpi && token.scale) {
    const w = (token.image.width / token.grid.dpi) * sceneDpi * Math.abs(token.scale.x ?? 1);
    const h = (token.image.height / token.grid.dpi) * sceneDpi * Math.abs(token.scale.y ?? 1);
    if (w > 10 && h > 10) return Math.min(w, h);
  }
  return Math.min(bounds.width, bounds.height) || sceneDpi;
}

function computeAccurateBounds(token: Item, fallback: BoundingBox, sceneDpi: number): BoundingBox {
  if (isImage(token) && token.image?.width > 0 && token.image?.height > 0 && token.grid?.dpi > 0) {
    const w = token.image.width;
    const h = token.image.height;
    const ox = token.grid.offset?.x ?? w / 2;
    const oy = token.grid.offset?.y ?? h / 2;
    if (Math.abs(ox - w / 2) <= 1 && Math.abs(oy - h / 2) <= 1) {
      const wWorld = (w / token.grid.dpi) * sceneDpi * Math.abs(token.scale?.x ?? 1);
      const hWorld = (h / token.grid.dpi) * sceneDpi * Math.abs(token.scale?.y ?? 1);
      const cx = token.position.x;
      const cy = token.position.y;
      return {
        min: { x: cx - wWorld / 2, y: cy - hWorld / 2 },
        max: { x: cx + wWorld / 2, y: cy + hWorld / 2 },
        center: { x: cx, y: cy },
        width: wWorld,
        height: hWorld,
      };
    }
  }
  return fallback;
}

function getSlotOffset(index: number, tokenSize: number, layoutMode: 'rim' | 'bottom') {
  if (layoutMode === 'bottom') {
    const col = index % 4;
    const row = Math.floor(index / 4);
    return {
      x: (-0.42 + col * 0.28) * tokenSize,
      y: (0.42 + row * 0.28) * tokenSize,
    };
  }
  if (index < RIM_SLOTS.length) {
    return {
      x: RIM_SLOTS[index][0] * tokenSize,
      y: RIM_SLOTS[index][1] * tokenSize,
    };
  }
  const extra = index - RIM_SLOTS.length;
  return {
    x: (-0.42 + (extra % 4) * 0.28) * tokenSize,
    y: (-0.66 - Math.floor(extra / 4) * 0.28) * tokenSize,
  };
}

function getHpVisual(cur: number, max: number) {
  const ratio = max > 0 ? cur / max : 0;
  if (cur <= 0 || cur <= Math.floor(max / 3)) {
    return { bgFile: 'bar_hp_low.png', fill: '#e61938' };
  }
  if (ratio <= 0.5) {
    return { bgFile: 'bar_hp_mid.png', fill: '#e09412' };
  }
  return { bgFile: 'bar_hp_high.png', fill: '#28c268' };
}

function getStressVisual(cur: number, max: number) {
  const ratio = max > 0 ? cur / max : 0;
  if (ratio >= 1.0) return { bgFile: 'bar_st_over.png', fill: '#d91432' };
  if (ratio >= 0.5) return { bgFile: 'bar_st_warn.png', fill: '#d68c0c' };
  return { bgFile: 'bar_st_norm.png', fill: '#1ba3cc' };
}

function getSanVisual(cur: number) {
  if (cur <= 20) return { bgFile: 'bar_san_low.png', fill: '#d91432' };
  if (cur <= 50) return { bgFile: 'bar_san_mid.png', fill: '#d68c0c' };
  return { bgFile: 'bar_san_high.png', fill: '#4f7df3' };
}

function buildPixelBarItems(
  kind: 'hp' | 'stress' | 'san',
  tokenId: string,
  bounds: BoundingBox,
  tokenSize: number,
  current: number,
  max: number,
  slotIndex: number,
  posMode: 'tight' | 'under_name',
  sceneDpi: number,
  immuneToDamage = false,
  hpFogged = false
): Item[] {
  const px = tokenSize / 128;
  const barW = 110 * px;
  const barH = 20 * px;

  const barLeft = bounds.center.x - barW / 2;
  const baseTop = bounds.center.y + tokenSize * (posMode === 'under_name' ? 0.68 : 0.425);
  const barTop = baseTop + slotIndex * (barH + 0.5 * px);

  const numMax = Number.isFinite(max) ? max : 1;
  const numCur = Number.isFinite(current) ? current : 0;
  const safeMax = kind === 'san' ? 99 : Math.max(1, Math.round(numMax));
  const safeCur =
    kind === 'san'
      ? Math.max(0, Math.min(99, Math.round(numCur)))
      : Math.max(0, Math.round(numCur));
  const barLabel = kind === 'hp' ? 'HP条' : kind === 'san' ? 'SAN条' : '压力槽';
  const isFoggedHp = kind === 'hp' && hpFogged;
  const isImmuneHp = kind === 'hp' && immuneToDamage && !isFoggedHp;
  const fogTier = isFoggedHp ? getWoundFogTier(safeCur, safeMax) : null;
  const ratio = isFoggedHp || isImmuneHp ? 1 : Math.max(0, Math.min(1, safeCur / safeMax));
  const vis =
    isFoggedHp && fogTier
      ? { bgFile: getHpVisual(fogTier.sampleCur, 100).bgFile, fill: fogTier.fill }
      : isImmuneHp
      ? { bgFile: 'bar_hp_high.png', fill: '#6c4fd6' }
      : kind === 'hp'
      ? getHpVisual(safeCur, safeMax)
      : kind === 'san'
      ? getSanVisual(safeCur)
      : getStressVisual(safeCur, safeMax);

  const baseZ = Date.now() + 2000 + slotIndex * 100;
  const items: Item[] = [];

  const metaFor = (part: string) => ({
    [META_KEYS.HUD_PART]: { ownerId: tokenId, part: `${kind}_${part}` } satisfies HudAttachmentMetadata,
  });

  // 1. 像素底框 (440x80)
  const bgScale = barW / sceneDpi;
  items.push(
    buildImage(
      { width: 440, height: 80, mime: 'image/png', url: resolveAssetUrl(`bars/${vis.bgFile}`) },
      { dpi: 440, offset: { x: 0, y: 0 } }
    )
      .position({ x: barLeft, y: barTop })
      .scale({ x: bgScale, y: bgScale })
      .layer('ATTACHMENT')
      .attachedTo(tokenId)
      .zIndex(baseZ + 10)
      .locked(true)
      .disableHit(true)
      .disableAttachmentBehavior(['ROTATION'])
      .name(`${barLabel}:bg`)
      .metadata(metaFor('bg'))
      .build()
  );


  // 2. 像素内槽填充 + 高光
  if (ratio > 0) {
    const fillW = Math.max(2 * px, Math.round(73 * ratio) * px);
    items.push(
      buildShape()
        .shapeType('RECTANGLE')
        .width(fillW)
        .height(12 * px)
        .position({ x: barLeft + 32 * px, y: barTop + 3 * px })
        .fillColor(vis.fill)
        .fillOpacity(1)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 20)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`${barLabel}:fill`)
        .metadata(metaFor('fill'))
        .build()
    );

    items.push(
      buildShape()
        .shapeType('RECTANGLE')
        .width(fillW)
        .height(2 * px)
        .position({ x: barLeft + 32 * px, y: barTop + 3 * px })
        .fillColor('#ffffff')
        .fillOpacity(0.28)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 25)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`${barLabel}:hi`)
        .metadata(metaFor('hi'))
        .build()
    );
  }

  if (isImmuneHp) {
    items.push(
      buildText()
        .plainText('无法伤害')
        .textType('PLAIN')
        .fontSize(Math.max(6, Math.round(9.5 * px)))
        .fontWeight(700)
        .fillColor('#ffffff')
        .textAlign('CENTER')
        .textAlignVertical('MIDDLE')
        .width(73 * px)
        .height(14 * px)
        .padding(0)
        .position({ x: barLeft + 32 * px, y: barTop + 2 * px })
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 40)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('HP条:immune')
        .metadata(metaFor('immune'))
        .build()
    );
    return items;
  }

  if (isFoggedHp && fogTier) {
    items.push(
      buildText()
        .plainText(fogTier.label)
        .textType('PLAIN')
        .fontSize(Math.max(6, Math.round(9.5 * px)))
        .fontWeight(700)
        .fillColor('#ffffff')
        .textAlign('CENTER')
        .textAlignVertical('MIDDLE')
        .width(73 * px)
        .height(14 * px)
        .padding(0)
        .position({ x: barLeft + 32 * px, y: barTop + 2 * px })
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 40)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('HP条:fog')
        .metadata(metaFor('fog'))
        .build()
    );
    return items;
  }

  // 3. 临界刻度黄线（HP 1/3 红泪线 = 55px；压力 50% 临界线 = 68px；非战斗轮 SAN 条不绘临界黄线）
  if (kind !== 'san') {
    const tickX = kind === 'hp' ? 55 * px : 68 * px;
    items.push(
      buildShape()
        .shapeType('RECTANGLE')
        .width(2 * px)
        .height(14 * px)
        .position({ x: barLeft + tickX, y: barTop + 2 * px })
        .fillColor('#fff275')
        .fillOpacity(0.95)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 30)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`${barLabel}:tick`)
        .metadata(metaFor('tick'))
        .build()
    );
  }

  // 4. 像素数字精灵拼接
  const chars = `${safeCur}/${safeMax}`.split('');
  const digitStep = chars.length >= 6 ? 8 * px : 9 * px;
  const totalW = (chars.length - 1) * digitStep;
  const wellCx = barLeft + 68.5 * px;
  const wellCy = barTop + 9.0 * px;
  const digitScale = (12 * px) / sceneDpi;

  chars.forEach((ch, idx) => {
    const fname = ch === '/' ? 'd_slash.png' : `d_${ch}.png`;
    items.push(
      buildImage(
        { width: 48, height: 48, mime: 'image/png', url: resolveAssetUrl(`bars/${fname}`) },
        { dpi: 48, offset: { x: 24, y: 24 } }
      )
        .position({ x: wellCx - totalW / 2 + idx * digitStep, y: wellCy })
        .scale({ x: digitScale, y: digitScale })
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 40 + idx)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`${barLabel}:d${idx}`)
        .metadata(metaFor(`d${idx}`))
        .build()
    );
  });

  return items;
}

function buildDamoclesOverheadItem(
  state: 'armed' | 'activated' | 'fallen',
  tokenId: string,
  bounds: BoundingBox,
  tokenSize: number,
  sceneDpi: number
): Item {
  const px = tokenSize / 128;
  const isFallen = state === 'fallen';
  // 注意命名映射：armed(已开启未受伤)=damocles_safe_map, activated(已受实质伤判死)=damocles_armed_map
  const file = isFallen
    ? 'damocles_fallen_map.png'
    : state === 'activated'
    ? 'damocles_armed_map.png'
    : 'damocles_safe_map.png';

  const imgW = 144;
  const imgH = isFallen ? 128 : 224;
  const offset = isFallen ? { x: 72, y: 96 } : { x: 72, y: 224 };
  const wWorld = 36 * (isFallen ? 1.45 : 1.28) * px;
  const scale = wWorld / sceneDpi;
  const position = isFallen
    ? { x: bounds.center.x, y: bounds.center.y - 0.08 * tokenSize }
    : { x: bounds.center.x, y: bounds.center.y - 0.465 * tokenSize };

  return buildImage(
    { width: imgW, height: imgH, mime: 'image/png', url: resolveAssetUrl(`icons/${file}`) },
    { dpi: imgW, offset }
  )
    .position(position)
    .scale({ x: scale, y: scale })
    .zIndex(Date.now() + (isFallen ? 5000 : 4500))
    .layer('ATTACHMENT')
    .attachedTo(tokenId)
    .locked(true)
    .disableHit(true)
    .disableAttachmentBehavior(['ROTATION'])
    .name(`达摩克里斯:${state}`)
    .metadata({
      [META_KEYS.HUD_PART]: { ownerId: tokenId, part: 'damocles_sword' } satisfies HudAttachmentMetadata,
    })
    .build();
}

interface BadgeSpec {
  key: string;
  file: string;
  label: string;
}

function collectTokenBadges(
  tokenState: TokenCombatMetadata,
  profile: CharacterProfile | undefined,
  combatRound: number
): BadgeSpec[] {
  const list: BadgeSpec[] = [];
  const seen = new Set<string>();
  const push = (key: string, file: string, label: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ key, file, label });
  };

  // 1. 疯狂异化 / 压力档位（仅非敌方单位显示）
  const isEnemyUnit = tokenState.faction === 'enemy' || profile?.kind === 'npc';
  if (isEnemyUnit) {
    // 敌方不显示压力与疯狂徽章
  } else if (tokenState.anomalyId) {
    const mad = ANOMALY_ICON_MAP[tokenState.anomalyId];
    const isCalmed =
      Boolean(tokenState.madnessCalmed) ||
      (typeof tokenState.anomalySuppressedUntilRound === 'number' &&
        combatRound < tokenState.anomalySuppressedUntilRound);
    push(
      `mad_${tokenState.anomalyId}`,
      isCalmed ? mad.calmFile : mad.file,
      `${mad.label}${isCalmed ? '(压制)' : ''}`
    );
  } else if (
    tokenState.overloadTriggered ||
    (tokenState.stressMax > 0 && tokenState.stress >= tokenState.stressMax)
  ) {
    push('overload100', 'overload100.png', '100%过载');
  } else if (
    tokenState.thresholdTriggered ||
    (tokenState.stressMax > 0 && tokenState.stress >= Math.floor(tokenState.stressMax / 2))
  ) {
    push('stress50', 'stress50.png', '50%临界');
  }

  // 2. 措手不及（含红圈锁死、常规反应耗尽、突袭、虚招）
  const ff = tokenState.turn.flatFooted;
  if (ff.redCircleLocked || ff.reactionExhausted || ff.surprise || ff.feint) {
    push('flatfooted', 'flatfooted.png', '措手不及');
  } else if (tokenState.turn.baseReactionUsed) {
    push('react_used', 'react_used.png', '反应已用');
  }

  // 3. 异常状态（自动映射到对应像素图标；敌方隐形跳帧自动展示「虚化」徽章）
  for (const s of tokenState.statuses) {
    if (s.id === 'invisible' && isEnemyUnit) {
      push('st_invisible', 'phase_glitch.png', '虚化');
      continue;
    }
    const file = STATUS_ICON_MAP[s.id];
    if (file) {
      push(`st_${s.id}`, file, STATUS_LABELS[s.id]);
    }
  }

  // 3b. 怪物功率过载单次攻击强化自动亮出「过载」像素徽章
  if (tokenState.nextAttackBuff) {
    push('power_overload', 'power_overload.png', tokenState.nextAttackBuff.label || '过载');
  }

  // 4. 专长自动派生图标：红泪、红刀叠层、去巴黎、高台
  if (
    profile?.feats.includes('red_tear') &&
    tokenState.hp <= Math.floor(tokenState.maxHp / 3)
  ) {
    push('red_tear', 'red_tear.png', '红泪');
  }
  if (tokenState.redBladeStacks >= 1) {
    const stack = Math.min(3, tokenState.redBladeStacks);
    push(`red_blade_${stack}`, `red_blade_${stack}.png`, `红刀+${stack}`);
  }
  if (tokenState.turn.parisPenaltyThisTurn || tokenState.turn.parisTriggeredThisTurn) {
    push('go_paris', 'go_paris.png', '去巴黎');
  }
  if (tokenState.onHighGround) {
    push('elev_1f', 'elev_1f.png', '高台');
  }
  if (tokenState.flying) {
    push('flying', 'flying.png', '飞行');
  }

  // 5. 手动勾选的战术/计数像素徽章
  for (const extraKey of tokenState.extraBadges ?? []) {
    const def = TACTICAL_BADGE_BY_KEY[extraKey];
    if (def) {
      push(def.key, def.file, def.label);
    }
  }

  return list;
}

function buildFlyingAltitudeOverlayItem(
  tokenId: string,
  badgeCenter: { x: number; y: number },
  badgeWorldSize: number,
  altitudeFeet: number,
  zIndex: number
): Item {
  const safeAlt = Math.max(0, Math.round(altitudeFeet));
  const fontSize = Math.max(10, Math.round(badgeWorldSize * 0.34));
  const boxW = Math.max(30, Math.round(badgeWorldSize * 0.95));
  const boxH = Math.max(14, Math.round(fontSize * 1.25));
  return buildText()
    .plainText(`${safeAlt}尺`)
    .textType('PLAIN')
    .fontFamily('Silkscreen, monospace')
    .fontSize(fontSize)
    .fontWeight(700)
    .fillColor('#fef08a')
    .strokeColor('#0f172a')
    .strokeWidth(Math.max(2.5, fontSize * 0.24))
    .textAlign('RIGHT')
    .textAlignVertical('BOTTOM')
    .width(boxW)
    .height(boxH)
    .position({
      x: badgeCenter.x + badgeWorldSize * 0.56 - boxW,
      y: badgeCenter.y + badgeWorldSize * 0.58 - boxH,
    })
    .zIndex(zIndex)
    .layer('ATTACHMENT')
    .attachedTo(tokenId)
    .locked(true)
    .disableHit(true)
    .disableAttachmentBehavior(['ROTATION'])
    .name(`状态:飞行高度${safeAlt}尺`)
    .metadata({
      [META_KEYS.HUD_PART]: {
        ownerId: tokenId,
        part: 'badge_flying_alt',
      } satisfies HudAttachmentMetadata,
    })
    .build();
}

const tokenHudOpQueues = new Map<string, Promise<void>>();
let activeHudRenderCount = 0;

function stampHudBatchMeta(items: Item[], ownerToken: Item): void {
  const createdAt = Date.now();
  const batchId = `${createdAt}_${Math.random().toString(36).slice(2, 7)}`;
  for (const it of items) {
    const tag = it.metadata?.[META_KEYS.HUD_PART] as HudAttachmentMetadata | undefined;
    if (!tag) continue;
    it.metadata[META_KEYS.HUD_PART] = {
      ...tag,
      batchId,
      createdAt,
      relX: it.position.x - ownerToken.position.x,
      relY: it.position.y - ownerToken.position.y,
    } satisfies HudAttachmentMetadata;
  }
}

function enqueueTokenHudOp(tokenId: string, op: () => Promise<void>): Promise<void> {
  const prev = tokenHudOpQueues.get(tokenId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      activeHudRenderCount += 1;
      try {
        await op();
      } finally {
        activeHudRenderCount = Math.max(0, activeHudRenderCount - 1);
      }
    })
    .finally(() => {
      if (tokenHudOpQueues.get(tokenId) === next) {
        tokenHudOpQueues.delete(tokenId);
      }
    });
  tokenHudOpQueues.set(tokenId, next);
  return next;
}

export async function removeTokenHud(tokenId: string): Promise<void> {
  return enqueueTokenHudOp(tokenId, async () => {
    const existing = await OBR.scene.items.getItems((item) => isOwnedHudOrLegacy(item, tokenId));
    if (existing.length > 0) {
      await OBR.scene.items.deleteItems(existing.map((i) => i.id));
    }
  });
}

export interface SyncHudOptions {
  profile?: CharacterProfile;
  combatRound?: number;
  combatActive?: boolean;
  bestiary?: RoomBestiaryMetadata;
  hpFogged?: boolean;
}

export async function syncTokenHud(
  tokenId: string,
  tokenState: TokenCombatMetadata,
  options: SyncHudOptions = {}
): Promise<void> {
  return enqueueTokenHudOp(tokenId, () => syncTokenHudInner(tokenId, tokenState, options));
}

async function syncTokenHudInner(
  tokenId: string,
  tokenState: TokenCombatMetadata,
  options: SyncHudOptions = {}
): Promise<void> {
  const ready = await OBR.scene.isReady();
  if (!ready) return;

  const [tokenItems, bounds, sceneDpi] = await Promise.all([
    OBR.scene.items.getItems([tokenId]),
    OBR.scene.items.getItemBounds([tokenId]),
    OBR.scene.grid.getDpi(),
  ]);

  const token = tokenItems[0];
  if (!token || !bounds || bounds.width <= 0 || bounds.height <= 0) {
    const stale = await OBR.scene.items.getItems((item) => isOwnedHudOrLegacy(item, tokenId));
    if (stale.length > 0) {
      await OBR.scene.items.deleteItems(stale.map((i) => i.id));
    }
    return;
  }

  // 若调用方未显式传入 profile / bestiary / combatRound，自动从房间/场景元数据补齐
  let profile = options.profile;
  let combatRound = options.combatRound;
  let combatActive = options.combatActive;
  let bestiary = options.bestiary;
  let hiddenInSceneEntries = false;
  const needRoomMeta = !profile || (bestiary === undefined && options.hpFogged === undefined);
  const needSceneMeta = true;
  if (needRoomMeta || needSceneMeta) {
    const [roomMeta, sceneMeta] = await Promise.all([
      needRoomMeta ? OBR.room.getMetadata() : Promise.resolve(null),
      needSceneMeta ? OBR.scene.getMetadata() : Promise.resolve(null),
    ]);
    if (roomMeta) {
      if (!profile) {
        profile = extractRoomRoster(roomMeta).characters[tokenState.charId];
      }
      if (bestiary === undefined) {
        bestiary = extractRoomBestiary(roomMeta);
      }
    }
    if (sceneMeta) {
      const sc = extractSceneCombat(sceneMeta);
      if (combatRound === undefined) combatRound = sc.round;
      if (combatActive === undefined) {
        combatActive = Boolean(sc.active || sc.aggroCheckSetup?.active);
      }
      hiddenInSceneEntries = sc.entries.some(
        (e) => e.tokenId === tokenId && Boolean(e.hiddenFromPlayers)
      );
    }
  }
  const isHiddenFromPlayers = Boolean(tokenState.hiddenFromPlayers || hiddenInSceneEntries);
  const isEnemyUnit = tokenState.faction === 'enemy' || profile?.kind === 'npc';
  const hpFogged =
    options.hpFogged !== undefined
      ? options.hpFogged
      : isEnemyUnit
      ? !isEnemyHpRevealed(tokenState.charId, bestiary)
      : false;

  let activeToken = token;
  let activeBounds = computeAccurateBounds(activeToken, bounds, sceneDpi);
  let tokenSize = getTokenWorldSize(activeToken, activeBounds, sceneDpi);
  const posMode = tokenState.barPos ?? 'tight';
  const layoutMode = tokenState.badgeLayout ?? 'rim';
  const toAdd: Item[] = [];

  // 0. 若档案绑定了立绘皮肤包，原地自动切换棋子本体立绘（隐匿静物自动切无五官版，活化现身自动切有五官版）
  const resolvedVariant = resolveTokenSkinVariant({
    ...tokenState,
    hiddenFromPlayers: isHiddenFromPlayers,
  });
  const effectiveSkinKey = profile?.skinKey || (profile?.name ? findSkinKeyByName(profile.name) : undefined);
  const skinMeta = resolveTokenSkinMeta(effectiveSkinKey, resolvedVariant);

  const targetGrids = profile?.sizeGrids ?? 1;
  const needsSkinSync =
    Boolean(skinMeta) &&
    isImage(activeToken) &&
    (activeToken.image.url !== skinMeta!.url ||
      activeToken.image.width !== skinMeta!.width ||
      activeToken.image.height !== skinMeta!.height ||
      activeToken.grid?.dpi !== skinMeta!.dpi ||
      activeToken.grid?.offset?.x !== skinMeta!.offsetX ||
      activeToken.grid?.offset?.y !== skinMeta!.offsetY);

  if (skinMeta && needsSkinSync) {
    await withObrRetry(() =>
      OBR.scene.items.updateItems([tokenId], (drafts) => {
        for (const d of drafts) {
          if (isImage(d)) {
            d.image.url = skinMeta.url;
            d.image.width = skinMeta.width;
            d.image.height = skinMeta.height;
            d.grid = {
              dpi: skinMeta.dpi,
              offset: { x: skinMeta.offsetX, y: skinMeta.offsetY },
            };
            const sx = (d.scale?.x ?? 1) < 0 ? -1 : 1;
            const sy = (d.scale?.y ?? 1) < 0 ? -1 : 1;
            d.scale = { x: sx * targetGrids, y: sy * targetGrids };
          }
        }
      })
    );
    const [refreshedItems, refreshedBounds] = await Promise.all([
      OBR.scene.items.getItems([tokenId]),
      OBR.scene.items.getItemBounds([tokenId]),
    ]);
    if (refreshedItems[0]) activeToken = refreshedItems[0];
    const fallbackBounds =
      refreshedBounds && refreshedBounds.width > 0 && refreshedBounds.height > 0
        ? refreshedBounds
        : activeBounds;
    activeBounds = computeAccurateBounds(activeToken, fallbackBounds, sceneDpi);
    tokenSize = getTokenWorldSize(activeToken, activeBounds, sceneDpi);
  }
  // 隐匿先攻/未活化静物：同步清空并隐藏地图上的血条、压力条、红圈与状态徽章，防止向玩家露馅
  if (!isHiddenFromPlayers) {
  // 1. 底部像素 HP 条 + 像素连续压力槽
  toAdd.push(
    ...buildPixelBarItems(
      'hp',
      tokenId,
      activeBounds,
      tokenSize,
      tokenState.hp,
      tokenState.maxHp,
      0,
      posMode,
      sceneDpi, Boolean(profile?.immuneToDamage), hpFogged)
  );
  const isNonEnemyBar = !(tokenState.faction === 'enemy' || profile?.kind === 'npc');
  const isAnimalUnit = profile?.kind === 'animal';
  if (isNonEnemyBar) {
    if (combatActive) {
      toAdd.push(
        ...buildPixelBarItems(
          'stress',
          tokenId,
          activeBounds,
          tokenSize,
          tokenState.stress,
          tokenState.stressMax,
          1,
          posMode,
          sceneDpi
        )
      );
    } else if (!isAnimalUnit) {
      const currentSan = profile?.stats.san ?? tokenState.stressMax ?? 50;
      toAdd.push(
        ...buildPixelBarItems(
          'san',
          tokenId,
          activeBounds,
          tokenSize,
          currentSan,
          99,
          1,
          posMode,
          sceneDpi
        )
      );
    }
  }

  // 2. 绕边/底边像素状态与疯狂异化徽章
  const badges = collectTokenBadges(tokenState, profile, combatRound ?? 1);
  const badgeScale = (tokenSize * 0.27) / sceneDpi;
  const badgeWorldSize = tokenSize * 0.27;
  const badgeBaseZ = Date.now() + 3000;

  badges.forEach((b, idx) => {
    const off = getSlotOffset(idx, tokenSize, layoutMode);
    const centerPos = { x: activeBounds.center.x + off.x, y: activeBounds.center.y + off.y };
    toAdd.push(
      buildImage(
        { width: 256, height: 256, mime: 'image/png', url: resolveAssetUrl(`icons/${b.file}`) },
        { dpi: 256, offset: { x: 128, y: 128 } }
      )
        .position(centerPos)
        .scale({ x: badgeScale, y: badgeScale })
        .zIndex(badgeBaseZ + idx)
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`状态:${b.label}`)
        .metadata({
          [META_KEYS.HUD_PART]: { ownerId: tokenId, part: `badge_${b.key}` } satisfies HudAttachmentMetadata,
        })
        .build()
    );
    if (b.key === 'flying') {
      toAdd.push(
        buildFlyingAltitudeOverlayItem(
          tokenId,
          centerPos,
          badgeWorldSize,
          tokenState.flyAltitudeFeet ?? 10,
          badgeBaseZ + idx + 200
        )
      );
    }
  });

  // 3. 达摩克里斯头顶悬浮/坠落巨剑
  if (profile && profile.damocles !== 'inactive') {
    toAdd.push(buildDamoclesOverheadItem(profile.damocles, tokenId, activeBounds, tokenSize, sceneDpi));
  }

  // 4. 红圈锁定外环（无论是否自带皮肤，均叠加醒目亮红矢量外环，确保画布全局一目了然）
  if (tokenState.redCircle.active) {
    const ringSize = Math.max(activeBounds.width, activeBounds.height) * 1.18;
    const isLockedFail = tokenState.turn.flatFooted.redCircleLocked;
    toAdd.push(
      buildShape()
        .shapeType('CIRCLE')
        .position({ x: activeBounds.center.x, y: activeBounds.center.y })
        .width(ringSize)
        .height(ringSize)
        .fillColor('#ff2424')
        .fillOpacity(isLockedFail ? 0.14 : 0.06)
        .strokeColor('#ff2424')
        .strokeOpacity(1)
        .strokeWidth(isLockedFail ? 8 : 6)
        .strokeDash(isLockedFail ? [] : [14, 8])
        .zIndex(Date.now() + 3800)
        .attachedTo(tokenId)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('MZB-RED-RING')
        .metadata({
          [META_KEYS.HUD_PART]: { ownerId: tokenId, part: 'redRing' } satisfies HudAttachmentMetadata,
        })
        .build()
    );
  }
  }

  const [latestTokens, existing] = await Promise.all([
    OBR.scene.items.getItems([tokenId]),
    OBR.scene.items.getItems((item) => isOwnedHudOrLegacy(item, tokenId)),
  ]);
  if (existing.length > 0) {
    await withObrRetry(() => OBR.scene.items.deleteItems(existing.map((i) => i.id)));
  }
  const latestToken = latestTokens[0];
  if (!latestToken) {
    // 父棋子在异步构建期间已被移除，不再写入新附件，彻底杜绝孤儿血条
    return;
  }
  if (toAdd.length > 0) {
    const dx = latestToken.position.x - activeToken.position.x;
    const dy = latestToken.position.y - activeToken.position.y;
    if (Math.hypot(dx, dy) > 0.5) {
      for (const it of toAdd) {
        it.position = { x: it.position.x + dx, y: it.position.y + dy };
      }
    }
    stampHudBatchMeta(toAdd, latestToken);
    await withObrRetry(() => OBR.scene.items.addItems(toAdd));
  }
}

function buildHudItemsForTokenSnapshot(params: {
  token: Item;
  tokenState: TokenCombatMetadata;
  bounds: BoundingBox;
  sceneDpi: number;
  profile?: CharacterProfile;
  combatRound: number;
  combatActive: boolean;
  hpFogged: boolean;
}): Item[] {
  const { token, tokenState, bounds, sceneDpi, profile, combatRound, combatActive, hpFogged } =
    params;
  const activeBounds = computeAccurateBounds(token, bounds, sceneDpi);
  const tokenSize = getTokenWorldSize(token, activeBounds, sceneDpi);
  const posMode = tokenState.barPos ?? 'tight';
  const layoutMode = tokenState.badgeLayout ?? 'rim';
  const toAdd: Item[] = [];

  toAdd.push(
    ...buildPixelBarItems(
      'hp',
      token.id,
      activeBounds,
      tokenSize,
      tokenState.hp,
      tokenState.maxHp,
      0,
      posMode,
      sceneDpi,
      Boolean(profile?.immuneToDamage),
      hpFogged
    )
  );
  const isNonEnemyBar = !(tokenState.faction === 'enemy' || profile?.kind === 'npc');
  const isAnimalUnit = profile?.kind === 'animal';
  if (isNonEnemyBar) {
    if (combatActive) {
      toAdd.push(
        ...buildPixelBarItems(
          'stress',
          token.id,
          activeBounds,
          tokenSize,
          tokenState.stress,
          tokenState.stressMax,
          1,
          posMode,
          sceneDpi
        )
      );
    } else if (!isAnimalUnit) {
      const currentSan = profile?.stats.san ?? tokenState.stressMax ?? 50;
      toAdd.push(
        ...buildPixelBarItems(
          'san',
          token.id,
          activeBounds,
          tokenSize,
          currentSan,
          99,
          1,
          posMode,
          sceneDpi
        )
      );
    }
  }

  const badges = collectTokenBadges(tokenState, profile, combatRound);
  const badgeScale = (tokenSize * 0.27) / sceneDpi;
  const badgeWorldSize = tokenSize * 0.27;
  const badgeBaseZ = Date.now() + 3000;
  badges.forEach((b, idx) => {
    const off = getSlotOffset(idx, tokenSize, layoutMode);
    const centerPos = { x: activeBounds.center.x + off.x, y: activeBounds.center.y + off.y };
    toAdd.push(
      buildImage(
        { width: 256, height: 256, mime: 'image/png', url: resolveAssetUrl(`icons/${b.file}`) },
        { dpi: 256, offset: { x: 128, y: 128 } }
      )
        .position(centerPos)
        .scale({ x: badgeScale, y: badgeScale })
        .zIndex(badgeBaseZ + idx)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`状态:${b.label}`)
        .metadata({
          [META_KEYS.HUD_PART]: {
            ownerId: token.id,
            part: `badge_${b.key}`,
          } satisfies HudAttachmentMetadata,
        })
        .build()
    );
    if (b.key === 'flying') {
      toAdd.push(
        buildFlyingAltitudeOverlayItem(
          token.id,
          centerPos,
          badgeWorldSize,
          tokenState.flyAltitudeFeet ?? 10,
          badgeBaseZ + idx + 200
        )
      );
    }
  });

  if (profile && profile.damocles !== 'inactive') {
    toAdd.push(
      buildDamoclesOverheadItem(profile.damocles, token.id, activeBounds, tokenSize, sceneDpi)
    );
  }

  if (tokenState.redCircle.active) {
    const ringSize = Math.max(activeBounds.width, activeBounds.height) * 1.18;
    const isLockedFail = tokenState.turn.flatFooted.redCircleLocked;
    toAdd.push(
      buildShape()
        .shapeType('CIRCLE')
        .position({ x: activeBounds.center.x, y: activeBounds.center.y })
        .width(ringSize)
        .height(ringSize)
        .fillColor('#ff2424')
        .fillOpacity(isLockedFail ? 0.14 : 0.06)
        .strokeColor('#ff2424')
        .strokeOpacity(1)
        .strokeWidth(isLockedFail ? 8 : 6)
        .strokeDash(isLockedFail ? [] : [14, 8])
        .zIndex(Date.now() + 3800)
        .attachedTo(token.id)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('MZB-RED-RING')
        .metadata({
          [META_KEYS.HUD_PART]: { ownerId: token.id, part: 'redRing' } satisfies HudAttachmentMetadata,
        })
        .build()
    );
  }

  return toAdd;
}

/** 真正合批刷新指定棋子集合的 HUD：1 次拉图 + 1 次删旧 + 分块写新，避免大团开战触发 RateLimitHit */
export async function syncTokensHudBatch(params: {
  tokenIds?: string[];
  combatActive?: boolean;
  combatRound?: number;
  roster?: RoomRosterMetadata;
  bestiary?: RoomBestiaryMetadata;
}): Promise<void> {
  const ready = await OBR.scene.isReady();
  if (!ready) return;

  activeHudRenderCount += 1;
  try {
  const needRoom = !params.roster || !params.bestiary;
  const [allItems, sceneDpi, roomMeta, sceneMeta] = await Promise.all([
    withObrRetry(() => OBR.scene.items.getItems()),
    OBR.scene.grid.getDpi().catch(() => 150),
    needRoom ? OBR.room.getMetadata() : Promise.resolve(null),
    OBR.scene.getMetadata(),
  ]);

  const roster = params.roster ?? (roomMeta ? extractRoomRoster(roomMeta) : undefined);
  const bestiary = params.bestiary ?? (roomMeta ? extractRoomBestiary(roomMeta) : undefined);
  const sc = sceneMeta ? extractSceneCombat(sceneMeta) : undefined;
  const combatActive = params.combatActive ?? Boolean(sc?.active || sc?.aggroCheckSetup?.active);
  const combatRound = params.combatRound ?? sc?.round ?? 1;
  const hiddenEntryTokenIds = new Set(
    (sc?.entries ?? []).filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
  );

  const filterSet = params.tokenIds ? new Set(params.tokenIds) : null;
  const liveBoundTokenIds = new Set<string>();
  const liveCharacterIds = new Set<string>();
  const targets: Array<{
    item: Item;
    state: TokenCombatMetadata;
    profile?: CharacterProfile;
    isHidden: boolean;
  }> = [];
  for (const it of allItems) {
    if (it.layer !== 'CHARACTER') continue;
    liveCharacterIds.add(it.id);
    const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!st || st.version !== 1) continue;
    liveBoundTokenIds.add(it.id);
    if (filterSet && !filterSet.has(it.id)) continue;
    targets.push({
      item: it,
      state: st,
      profile: roster?.characters[st.charId],
      isHidden: Boolean(st.hiddenFromPlayers || hiddenEntryTokenIds.has(it.id)),
    });
  }

  // 1. 合并需要切换立绘皮肤的棋子，1 次 updateItems 完成全部皮肤同步
  const skinPatches = new Map<
    string,
    { url: string; width: number; height: number; dpi: number; offsetX: number; offsetY: number; targetGrids: number }
  >();
  for (const t of targets) {
    const variant = resolveTokenSkinVariant({
      ...t.state,
      hiddenFromPlayers: t.isHidden,
    });
    const skinKey =
      t.profile?.skinKey || (t.profile?.name ? findSkinKeyByName(t.profile.name) : undefined);
    const skinMeta = resolveTokenSkinMeta(skinKey, variant);
    if (!skinMeta || !isImage(t.item)) continue;
    const needsSync =
      t.item.image.url !== skinMeta.url ||
      t.item.image.width !== skinMeta.width ||
      t.item.image.height !== skinMeta.height ||
      t.item.grid?.dpi !== skinMeta.dpi ||
      t.item.grid?.offset?.x !== skinMeta.offsetX ||
      t.item.grid?.offset?.y !== skinMeta.offsetY;
    if (needsSync) {
      skinPatches.set(t.item.id, {
        ...skinMeta,
        targetGrids: t.profile?.sizeGrids ?? 1,
      });
    }
  }
  if (skinPatches.size > 0) {
    await withObrRetry(() =>
      OBR.scene.items.updateItems(Array.from(skinPatches.keys()), (drafts) => {
        for (const d of drafts) {
          const patch = skinPatches.get(d.id);
          if (!patch || !isImage(d)) continue;
          d.image.url = patch.url;
          d.image.width = patch.width;
          d.image.height = patch.height;
          d.grid = { dpi: patch.dpi, offset: { x: patch.offsetX, y: patch.offsetY } };
          const sx = (d.scale?.x ?? 1) < 0 ? -1 : 1;
          const sy = (d.scale?.y ?? 1) < 0 ? -1 : 1;
          d.scale = { x: sx * patch.targetGrids, y: sy * patch.targetGrids };
        }
      })
    );
    const refreshed = await withObrRetry(() =>
      OBR.scene.items.getItems(Array.from(skinPatches.keys()))
    );
    const refreshedMap = new Map(refreshed.map((it) => [it.id, it]));
    for (const t of targets) {
      const updated = refreshedMap.get(t.item.id);
      if (updated) t.item = updated;
    }
  }

  // 2. 收集全部旧 HUD 附件（同时顺手清理所有父棋子已被删除/解绑的无主孤儿血条）并合批构建新 HUD
  const targetIdSet = new Set(targets.map((t) => t.item.id));
  const oldHudIds: string[] = [];
  for (const it of allItems) {
    const tag = it.metadata[META_KEYS.HUD_PART] as HudAttachmentMetadata | undefined;
    if (tag) {
      const isOrphan =
        !liveBoundTokenIds.has(tag.ownerId) ||
        Boolean(it.attachedTo && it.attachedTo !== tag.ownerId);
      if (isOrphan || targetIdSet.has(tag.ownerId)) {
        oldHudIds.push(it.id);
      }
      continue;
    }
    if (it.layer === 'ATTACHMENT') {
      if (LEGACY_KEYS.some((lk) => Boolean(it.metadata[lk]))) {
        const isLegacyOrphan = !it.attachedTo || !liveCharacterIds.has(it.attachedTo);
        if (isLegacyOrphan || (it.attachedTo && targetIdSet.has(it.attachedTo))) {
          oldHudIds.push(it.id);
        }
      }
    }
  }

  const allNewItems: Item[] = [];
  for (const t of targets) {
    if (t.isHidden) continue;
    const fallbackBounds: BoundingBox = {
      min: { x: t.item.position.x - sceneDpi / 2, y: t.item.position.y - sceneDpi / 2 },
      max: { x: t.item.position.x + sceneDpi / 2, y: t.item.position.y + sceneDpi / 2 },
      center: { x: t.item.position.x, y: t.item.position.y },
      width: sceneDpi,
      height: sceneDpi,
    };
    const accurate = computeAccurateBounds(t.item, fallbackBounds, sceneDpi);
    const isEnemyUnit = t.state.faction === 'enemy' || t.profile?.kind === 'npc';
    const hpFogged = isEnemyUnit ? !isEnemyHpRevealed(t.state.charId, bestiary) : false;
    const tokenHudItems = buildHudItemsForTokenSnapshot({
      token: t.item,
      tokenState: t.state,
      bounds: accurate,
      sceneDpi,
      profile: t.profile,
      combatRound,
      combatActive,
      hpFogged,
    });
    stampHudBatchMeta(tokenHudItems, t.item);
    allNewItems.push(...tokenHudItems);
  }

  // 3. 分块删除旧 HUD + 分块写入新 HUD（避免单次请求过多且彻底消除 N*8 次 RPC 风暴）
  const DELETE_CHUNK = 160;
  for (let i = 0; i < oldHudIds.length; i += DELETE_CHUNK) {
    const chunk = oldHudIds.slice(i, i + DELETE_CHUNK);
    await withObrRetry(() => OBR.scene.items.deleteItems(chunk));
  }
  const ADD_CHUNK = 120;
  for (let i = 0; i < allNewItems.length; i += ADD_CHUNK) {
    const chunk = allNewItems.slice(i, i + ADD_CHUNK);
    await withObrRetry(() => OBR.scene.items.addItems(chunk));
    if (i + ADD_CHUNK < allNewItems.length) {
      await new Promise((r) => setTimeout(r, 80));
    }
  }
  } finally {
    activeHudRenderCount = Math.max(0, activeHudRenderCount - 1);
  }
}

/** 按档案 charId 批量刷新场上全部同模棋子的 HUD（如揭开 HP 迷雾瞬间同步全图血条） */
export async function syncTokensHudByCharId(
  charId: string,
  options: {
    profile?: CharacterProfile;
    combatRound?: number;
    combatActive?: boolean;
    bestiary?: RoomBestiaryMetadata;
  } = {}
): Promise<void> {
  const items = await OBR.scene.items.getItems((it) => it.layer === 'CHARACTER');
  const matchedIds: string[] = [];
  for (const it of items) {
    const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (st && st.version === 1 && st.charId === charId) {
      matchedIds.push(it.id);
    }
  }
  if (matchedIds.length === 0) return;
  await syncTokensHudBatch({
    tokenIds: matchedIds,
    combatRound: options.combatRound,
    combatActive: options.combatActive,
    bestiary: options.bestiary,
  });
}

/** 批量刷新当前场景所有已绑定棋子 HUD（用于开战 / 结束战斗切换 压力 <-> SAN/99 条，并清理孤儿血条） */
export async function syncAllSceneTokensHud(options: {
  combatActive?: boolean;
  combatRound?: number;
  roster?: RoomRosterMetadata;
  bestiary?: RoomBestiaryMetadata;
} = {}): Promise<void> {
  await syncTokensHudBatch({
    combatActive: options.combatActive,
    combatRound: options.combatRound,
    roster: options.roster,
    bestiary: options.bestiary,
  });
}

/**
 * 后台静默 HUD 完整性自愈守护（仅 GM 端运行，带随机抖动防双 GM 客户端碰撞）：
 * 自动清除无主孤儿血条、剔除多客户端并发双写产生的重影批次、并将脱钩留在旧位置的血条重新归位到棋子脚下。
 */
export function startHudIntegrityWatcher(role: 'GM' | 'PLAYER'): void {
  if (role !== 'GM') return;
  let timer: number | null = null;
  let healing = false;
  const recentHealedAt = new Map<string, number>();
  // 每个 GM 客户端固定一个错峰延迟，避免房间内同时有 2 名 GM 时在同一毫秒并发自愈
  const clientJitterMs = 950 + Math.floor(Math.random() * 750);

  const runCheck = async () => {
    if (healing || activeHudRenderCount > 0 || !isPrimaryGmLeader(true)) return;
    const ready = await OBR.scene.isReady().catch(() => false);
    if (!ready || activeHudRenderCount > 0) return;

    healing = true;
    try {
      const [allItems, sceneDpi, sceneMeta] = await Promise.all([
        OBR.scene.items.getItems(),
        OBR.scene.grid.getDpi().catch(() => 150),
        OBR.scene.getMetadata(),
      ]);
      if (activeHudRenderCount > 0) return;

      const sc = extractSceneCombat(sceneMeta);
      const hiddenEntryTokenIds = new Set(
        sc.entries.filter((e) => Boolean(e.hiddenFromPlayers)).map((e) => e.tokenId)
      );
      const auditItems = allItems.map((it) => ({
        id: it.id,
        layer: it.layer,
        position: it.position,
        rotation: it.rotation,
        attachedTo: it.attachedTo,
        zIndex: it.zIndex,
        metadata: it.metadata as Record<string, unknown>,
        ...(isImage(it) ? { image: it.image, grid: it.grid, scale: it.scale } : {}),
      }));

      const report = inspectSceneHudIntegrity({
        items: auditItems,
        sceneDpi,
        hiddenEntryTokenIds,
      });

      if (report.orphanOrDuplicateHudIds.length > 0) {
        const DELETE_CHUNK = 160;
        for (let i = 0; i < report.orphanOrDuplicateHudIds.length; i += DELETE_CHUNK) {
          const chunk = report.orphanOrDuplicateHudIds.slice(i, i + DELETE_CHUNK);
          await withObrRetry(() => OBR.scene.items.deleteItems(chunk)).catch(() => {});
        }
      }

      const now = Date.now();
      const tokensToHeal = report.desyncedTokenIds.filter((tid) => {
        const last = recentHealedAt.get(tid) ?? 0;
        return now - last >= 3200;
      });
      if (tokensToHeal.length > 0) {
        for (const tid of tokensToHeal) {
          recentHealedAt.set(tid, now);
        }
        if (recentHealedAt.size > 120) recentHealedAt.clear();
        await syncTokensHudBatch({ tokenIds: tokensToHeal }).catch(() => {});
      }
    } catch {
      // 忽略场景切换期间的瞬时读取异常
    } finally {
      healing = false;
    }
  };

  const scheduleCheck = (delayMs = clientJitterMs) => {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
    timer = window.setTimeout(() => {
      timer = null;
      void runCheck();
    }, delayMs);
  };

  scheduleCheck(1300 + Math.floor(Math.random() * 500));
  OBR.scene.onReadyChange((ready) => {
    if (ready) {
      scheduleCheck(1300 + Math.floor(Math.random() * 500));
    }
  });
  OBR.scene.items.onChange(() => {
    if (healing) return;
    scheduleCheck(clientJitterMs);
  });
}
