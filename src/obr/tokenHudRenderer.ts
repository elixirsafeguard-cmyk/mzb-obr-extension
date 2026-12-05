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
import { extractRoomBestiary, extractRoomRoster, extractSceneCombat } from './storage';
import { findSkinKeyByName, resolveTokenSkinUrl, resolveTokenSkinVariant } from '../rules/tokenSkins';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';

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
  if (cur <= 20) return { bgFile: 'bar_st_norm.png', fill: '#d91432' };
  if (cur <= 50) return { bgFile: 'bar_st_norm.png', fill: '#d68c0c' };
  return { bgFile: 'bar_st_norm.png', fill: '#4f7df3' };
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

  const safeMax = kind === 'san' ? 99 : Math.max(1, Math.round(max));
  const safeCur =
    kind === 'san'
      ? Math.max(0, Math.min(99, Math.round(current)))
      : Math.max(0, Math.round(current));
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

  // 非战斗轮 SAN 条：覆盖底框左侧「压力」标签为「SAN」
  if (kind === 'san') {
    items.push(
      buildShape()
        .shapeType('RECTANGLE')
        .width(26 * px)
        .height(14 * px)
        .position({ x: barLeft + 3 * px, y: barTop + 3 * px })
        .fillColor('#141c2e')
        .fillOpacity(1)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 14)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('SAN条:labelBg')
        .metadata(metaFor('labelBg'))
        .build()
    );
    items.push(
      buildText()
        .plainText('SAN')
        .textType('PLAIN')
        .fontSize(Math.max(6, Math.round(8.5 * px)))
        .fontWeight(700)
        .fillColor('#dbeafe')
        .textAlign('CENTER')
        .textAlignVertical('MIDDLE')
        .width(26 * px)
        .height(14 * px)
        .padding(0)
        .position({ x: barLeft + 3 * px, y: barTop + 2.5 * px })
        .layer('ATTACHMENT')
        .attachedTo(tokenId)
        .zIndex(baseZ + 18)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('SAN条:label')
        .metadata(metaFor('label'))
        .build()
    );
  }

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

  // 3. 异常状态（自动映射到对应像素图标）
  for (const s of tokenState.statuses) {
    const file = STATUS_ICON_MAP[s.id];
    if (file) {
      push(`st_${s.id}`, file, STATUS_LABELS[s.id]);
    }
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

  // 5. 手动勾选的战术/计数像素徽章
  for (const extraKey of tokenState.extraBadges ?? []) {
    const def = TACTICAL_BADGE_BY_KEY[extraKey];
    if (def) {
      push(def.key, def.file, def.label);
    }
  }

  return list;
}

export async function removeTokenHud(tokenId: string): Promise<void> {
  const existing = await OBR.scene.items.getItems((item) => isOwnedHudOrLegacy(item, tokenId));
  if (existing.length > 0) {
    await OBR.scene.items.deleteItems(existing.map((i) => i.id));
  }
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
  const ready = await OBR.scene.isReady();
  if (!ready) return;

  const [existing, tokenItems, bounds, sceneDpi] = await Promise.all([
    OBR.scene.items.getItems((item) => isOwnedHudOrLegacy(item, tokenId)),
    OBR.scene.items.getItems([tokenId]),
    OBR.scene.items.getItemBounds([tokenId]),
    OBR.scene.grid.getDpi(),
  ]);

  if (existing.length > 0) {
    await OBR.scene.items.deleteItems(existing.map((i) => i.id));
  }

  const token = tokenItems[0];
  if (!token || !bounds || bounds.width <= 0 || bounds.height <= 0) return;

  // 若调用方未显式传入 profile / bestiary / combatRound，自动从房间/场景元数据补齐
  let profile = options.profile;
  let combatRound = options.combatRound;
  let combatActive = options.combatActive;
  let bestiary = options.bestiary;
  const needRoomMeta = !profile || (bestiary === undefined && options.hpFogged === undefined);
  const needSceneMeta = combatRound === undefined || combatActive === undefined;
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
      if (combatActive === undefined) combatActive = sc.active;
    }
  }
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

  // 0. 若档案绑定了 5 态立绘皮肤包，原地自动切换棋子本体立绘
  const resolvedVariant = resolveTokenSkinVariant(tokenState);
  const effectiveSkinKey = profile?.skinKey || (profile?.name ? findSkinKeyByName(profile.name) : undefined);
  const skinUrl = resolveTokenSkinUrl(effectiveSkinKey, resolvedVariant);
  const skinHasBuiltInRedRing =
    Boolean(skinUrl) &&
    (resolvedVariant === 'normal_locked' || resolvedVariant === 'madness_locked');

  const targetGrids = profile?.sizeGrids ?? 1;
  const needsSkinSync =
    Boolean(skinUrl) &&
    isImage(activeToken) &&
    (activeToken.image.url !== skinUrl ||
      activeToken.image.width !== 512 ||
      activeToken.image.height !== 512 ||
      activeToken.grid?.dpi !== 512 ||
      activeToken.grid?.offset?.x !== 256 ||
      activeToken.grid?.offset?.y !== 256);

  if (skinUrl && needsSkinSync) {
    await OBR.scene.items.updateItems([tokenId], (drafts) => {
      for (const d of drafts) {
        if (isImage(d)) {
          d.image.url = skinUrl;
          d.image.width = 512;
          d.image.height = 512;
          d.grid = {
            dpi: 512,
            offset: { x: 256, y: 256 },
          };
          const sx = (d.scale?.x ?? 1) < 0 ? -1 : 1;
          const sy = (d.scale?.y ?? 1) < 0 ? -1 : 1;
          d.scale = { x: sx * targetGrids, y: sy * targetGrids };
        }
      }
    });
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
    } else {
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
  const badgeBaseZ = Date.now() + 3000;

  badges.forEach((b, idx) => {
    const off = getSlotOffset(idx, tokenSize, layoutMode);
    toAdd.push(
      buildImage(
        { width: 256, height: 256, mime: 'image/png', url: resolveAssetUrl(`icons/${b.file}`) },
        { dpi: 256, offset: { x: 128, y: 128 } }
      )
        .position({ x: activeBounds.center.x + off.x, y: activeBounds.center.y + off.y })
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
  });

  // 3. 达摩克里斯头顶悬浮/坠落巨剑
  if (profile && profile.damocles !== 'inactive') {
    toAdd.push(buildDamoclesOverheadItem(profile.damocles, tokenId, bounds, tokenSize, sceneDpi));
  }

  // 4. 红圈锁定外环（自带 ● REC 锁定外框的皮肤不再重复叠矢量红圈）
  if (tokenState.redCircle.active && !skinHasBuiltInRedRing) {
    const ringSize = Math.max(bounds.width, bounds.height) * 1.18;
    const isLockedFail = tokenState.turn.flatFooted.redCircleLocked;
    toAdd.push(
      buildShape()
        .shapeType('CIRCLE')
        .position({ x: activeBounds.center.x, y: activeBounds.center.y })
        .width(ringSize)
        .height(ringSize)
        .fillColor('#ef4444')
        .fillOpacity(isLockedFail ? 0.14 : 0.05)
        .strokeColor('#ef4444')
        .strokeWidth(isLockedFail ? 6 : 4)
        .strokeDash(isLockedFail ? [] : [12, 8])
        .zIndex(Date.now() + 1500)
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

  await OBR.scene.items.addItems(toAdd);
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
  const matched: Array<{ id: string; state: TokenCombatMetadata }> = [];
  for (const it of items) {
    const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (st && st.version === 1 && st.charId === charId) {
      matched.push({ id: it.id, state: st });
    }
  }
  if (matched.length === 0) return;
  const needScene = options.combatRound === undefined || options.combatActive === undefined;
  const [roomMeta, sceneMeta] = await Promise.all([
    !options.profile || !options.bestiary ? OBR.room.getMetadata() : Promise.resolve(null),
    needScene ? OBR.scene.getMetadata() : Promise.resolve(null),
  ]);
  const profile =
    options.profile ?? (roomMeta ? extractRoomRoster(roomMeta).characters[charId] : undefined);
  const bestiary =
    options.bestiary ?? (roomMeta ? extractRoomBestiary(roomMeta) : undefined);
  const sc = sceneMeta ? extractSceneCombat(sceneMeta) : undefined;
  const combatRound = options.combatRound ?? sc?.round;
  const combatActive = options.combatActive ?? sc?.active;

  for (const m of matched) {
    await syncTokenHud(m.id, m.state, { profile, combatRound, combatActive, bestiary });
  }
}

/** 批量刷新当前场景所有已绑定棋子 HUD（用于开战 / 结束战斗切换 压力 <-> SAN/99 条） */
export async function syncAllSceneTokensHud(options: {
  combatActive?: boolean;
  combatRound?: number;
  roster?: RoomRosterMetadata;
  bestiary?: RoomBestiaryMetadata;
} = {}): Promise<void> {
  const ready = await OBR.scene.isReady();
  if (!ready) return;
  const needRoom = !options.roster || !options.bestiary;
  const needScene = options.combatActive === undefined || options.combatRound === undefined;
  const [items, roomMeta, sceneMeta] = await Promise.all([
    OBR.scene.items.getItems((it) => it.layer === 'CHARACTER'),
    needRoom ? OBR.room.getMetadata() : Promise.resolve(null),
    needScene ? OBR.scene.getMetadata() : Promise.resolve(null),
  ]);
  const roster = options.roster ?? (roomMeta ? extractRoomRoster(roomMeta) : undefined);
  const bestiary = options.bestiary ?? (roomMeta ? extractRoomBestiary(roomMeta) : undefined);
  const sc = sceneMeta ? extractSceneCombat(sceneMeta) : undefined;
  const combatActive = options.combatActive ?? sc?.active ?? false;
  const combatRound = options.combatRound ?? sc?.round ?? 1;

  for (const it of items) {
    const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!st || st.version !== 1) continue;
    const prof = roster?.characters[st.charId];
    await syncTokenHud(it.id, st, {
      profile: prof,
      combatRound,
      combatActive,
      bestiary,
    });
  }
}
