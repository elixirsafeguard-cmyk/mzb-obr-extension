import OBR, { buildImage } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type CharacterProfile,
  type DroppedWeaponMetadata,
  type InventoryItem,
  type TempWeaponInstance,
  type TokenCombatMetadata,
  type WeaponProfile,
} from '../types/metadata';
import type { WallSegment } from '../geometry/parasiticAdapter';
import { syncOwnerLightOverlays } from './lightOverlayRenderer';
import {
  autoEquipPickedItem,
  getAllRegularWeapons,
  getEffectiveHands,
  isTwoHandedTempWeapon,
  isTwoHandedWeapon,
  unequipItemFromHands,
} from '../rules/handEquipment';

export type DropIconKind =
  | 'handgun'
  | 'rifle'
  | 'shotgun'
  | 'blade'
  | 'blunt'
  | 'thrown'
  | 'hatchet'
  | 'revolver_38'
  | 'revolver_357'
  | 'glock_17'
  | 'beretta_m9'
  | 'shotgun_12g'
  | 'sks_rifle'
  | 'mini14_rifle'
  | 'machete'
  | 'medium_knife'
  | 'pocket_knife'
  | 'expandable_baton'
  | 'tonfa_baton'
  | 'flashlight'
  | 'flashlight_lit'
  | 'flare'
  | 'lighter'
  | 'headlamp'
  | 'nvg'
  | 'medkit'
  | 'extinguisher'
  | 'handcuffs'
  | 'rope'
  | 'misc';

export const ALL_DROP_ICON_KINDS: readonly DropIconKind[] = [
  'handgun',
  'rifle',
  'shotgun',
  'blade',
  'blunt',
  'thrown',
  'hatchet',
  'revolver_38',
  'revolver_357',
  'glock_17',
  'beretta_m9',
  'shotgun_12g',
  'sks_rifle',
  'mini14_rifle',
  'machete',
  'medium_knife',
  'pocket_knife',
  'expandable_baton',
  'tonfa_baton',
  'flashlight',
  'flashlight_lit',
  'flare',
  'lighter',
  'headlamp',
  'nvg',
  'medkit',
  'extinguisher',
  'handcuffs',
  'rope',
  'misc',
];

const DROP_ICON_VER = '233';

export function resolveDropIconKind(
  weapon?: WeaponProfile,
  temp?: TempWeaponInstance,
  inventoryItem?: InventoryItem
): DropIconKind {
  if (weapon) {
    const wName = weapon.name ?? '';
    // 优先按具体武器形制精准匹配 13 把调查员专属像素素材
    if (/手斧|飞斧|投斧|战斧|hatchet|tomahawk|axe/i.test(wName)) return 'hatchet';
    if (/\.?357|马格南|magnum/i.test(wName)) return 'revolver_357';
    if (/\.?38|左轮|转轮|revolver/i.test(wName)) return 'revolver_38';
    if (/格洛克|glock/i.test(wName)) return 'glock_17';
    if (/贝瑞塔|伯莱塔|beretta|\bm9\b|92fs/i.test(wName)) return 'beretta_m9';
    if (/\bsks\b|56半/i.test(wName)) return 'sks_rifle';
    if (/mini.?14|鲁格|ruger/i.test(wName)) return 'mini14_rifle';
    if (/12号|半自动霰弹|霰弹枪|shotgun/i.test(wName)) return 'shotgun_12g';
    if (/丛林砍刀|开山刀|砍刀|machete/i.test(wName)) return 'machete';
    if (/小刀|折刀|口袋刀|pocket.?knife/i.test(wName)) return 'pocket_knife';
    if (/中型刀|猎刀|直刀|匕首|军刀|knife|dagger/i.test(wName)) return 'medium_knife';
    if (/伸缩警棍|甩棍|expandable/i.test(wName)) return 'expandable_baton';
    if (/警棍|拐棍|tonfa|baton/i.test(wName)) return 'tonfa_baton';

    if (weapon.category === 'handgun') return 'handgun';
    if (weapon.category === 'shotgun' || weapon.category === 'shotgun_slug') return 'shotgun';
    if (weapon.category === 'rifle') return 'rifle';
    if (weapon.category === 'thrown_fragile' || weapon.skill === 'throw') return 'thrown';
    if (weapon.category === 'melee_blade') return 'blade';
    if (weapon.category === 'melee_blunt' || weapon.category === 'melee_reach') return 'blunt';
    return 'misc';
  }
  if (temp) {
    if (temp.category === 'light_blade') return 'blade';
    if (temp.category === 'heavy_blunt' || temp.category === 'long_reach') return 'blunt';
    if (temp.category === 'fragile' || temp.category === 'spray') return 'thrown';
    return 'misc';
  }
  if (inventoryItem) {
    const name = inventoryItem.name ?? '';
    if (inventoryItem.nvgSpec || /夜视|nvg/i.test(name)) return 'nvg';
    if (/头灯|headlamp/i.test(name)) return 'headlamp';
    if (/打火机|火柴|zippo|lighter/i.test(name)) return 'lighter';
    if (/照明弹|信号弹|火把|flare|torch/i.test(name)) return 'flare';
    if (/手电|电筒|flashlight/i.test(name) || inventoryItem.lightSpec) {
      return inventoryItem.lightSpec?.lit ? 'flashlight_lit' : 'flashlight';
    }
    if (/灭火器|干粉|extinguisher/i.test(name)) return 'extinguisher';
    if (/医疗|急救|绷带|医药|medkit|first.?aid/i.test(name)) return 'medkit';
    if (/手铐|handcuff/i.test(name)) return 'handcuffs';
    if (/绳|索|rope/i.test(name)) return 'rope';
    if (/手雷|炸弹|燃烧瓶|grenade/i.test(name)) return 'thrown';
    return 'misc';
  }
  return 'misc';
}

/** 返回掉落物在地图上的格占比缩放（图片声明为 128px @ 128dpi，故 scale=1 恰为 1 整格） */
export function getDropGridScale(kind: DropIconKind): number {
  switch (kind) {
    case 'pocket_knife':
    case 'flashlight':
    case 'flashlight_lit':
    case 'lighter':
    case 'flare':
    case 'handcuffs':
    case 'thrown':
      return 0.38;
    case 'rifle':
    case 'shotgun':
    case 'shotgun_12g':
    case 'sks_rifle':
    case 'mini14_rifle':
    case 'machete':
    case 'blunt':
    case 'extinguisher':
      return 0.55;
    default:
      return 0.45;
  }
}

function getDropIconUrl(kind: DropIconKind): string {
  const base = import.meta.env.BASE_URL || '/';
  const url = new URL(`${base}drop-icons/${kind}.png`, window.location.origin);
  url.searchParams.set('v', DROP_ICON_VER);
  return url.href;
}

function segmentIntersectParam(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return t;
  return null;
}

/**
 * 沿背离攻方方向击飞指定格数；若沿途撞上实墙或关门，则停在墙前一点。
 */
export function computeKnockbackDropPosition(
  attackerPos: { x: number; y: number },
  defenderPos: { x: number; y: number },
  grids: number,
  walls: WallSegment[],
  dpi: number
): { x: number; y: number } {
  const safeDpi = Math.max(10, dpi);
  let dx = defenderPos.x - attackerPos.x;
  let dy = defenderPos.y - attackerPos.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) {
    dx = 1;
    dy = 0;
  } else {
    dx /= len;
    dy /= len;
  }
  const dist = grids * safeDpi;
  const sx = defenderPos.x;
  const sy = defenderPos.y;
  const ex = sx + dx * dist;
  const ey = sy + dy * dist;

  let minT = 1;
  for (const w of walls) {
    if (w.kind !== 'solid' && w.kind !== 'door_closed') continue;
    const t = segmentIntersectParam(sx, sy, ex, ey, w.ax, w.ay, w.bx, w.by);
    if (t !== null && t < minT) minT = t;
  }

  const finalT = minT < 1 ? Math.max(0.12, minT - 0.14) : 1;
  return {
    x: sx + (ex - sx) * finalT,
    y: sy + (ey - sy) * finalT,
  };
}

export async function spawnDroppedWeaponToken(params: {
  position: { x: number; y: number };
  gridDpi: number;
  metadata: DroppedWeaponMetadata;
  offsetIndex?: number;
  rotationDeg?: number;
}): Promise<string> {
  const { position, gridDpi, metadata, offsetIndex = 0, rotationDeg = 0 } = params;
  const safeDpi = Math.max(10, gridDpi);
  const iconKind = resolveDropIconKind(metadata.weapon, metadata.tempWeapon, metadata.inventoryItem);
  const iconUrl = getDropIconUrl(iconKind);

  const rawName =
    metadata.weapon?.name ??
    metadata.tempWeapon?.name ??
    metadata.inventoryItem?.name ??
    '掉落物品';
  const suffix =
    metadata.kind === 'regular' && typeof metadata.weapon?.maxAmmo === 'number'
      ? ` [${metadata.ammo ?? metadata.weapon.maxAmmo}/${metadata.weapon.maxAmmo}]`
      : metadata.kind === 'temp' && metadata.tempWeapon
      ? ` [耐久 ${metadata.tempWeapon.durability}/${metadata.tempWeapon.maxDurability}]`
      : metadata.kind === 'item' && metadata.inventoryItem
      ? `${metadata.inventoryItem.qty > 1 ? ` x${metadata.inventoryItem.qty}` : ''}${metadata.inventoryItem.lightSpec?.lit ? ' [亮]' : ''}`
      : '';
  const label = `${rawName}${suffix}`;

  // 同点多个掉落物轻微错开，方便查看与拖拽
  const ox = offsetIndex === 0 ? 0.14 * safeDpi : offsetIndex === 1 ? -0.18 * safeDpi : 0.22 * safeDpi;
  const oy = offsetIndex === 0 ? 0.18 * safeDpi : offsetIndex === 1 ? 0.16 * safeDpi : -0.14 * safeDpi;

  // 图片声明为 128×128 @ 128dpi，OBR 中 scale=1 恰占 1 整格；直接按目标格占比缩放，不乘 safeDpi
  const scale = getDropGridScale(iconKind);

  const item = buildImage(
    {
      height: 128,
      width: 128,
      url: iconUrl,
      mime: 'image/png',
    },
    {
      dpi: 128,
      offset: { x: 64, y: 64 },
    }
  )
    .layer('PROP')
    .name(`[掉落] ${label}`)
    .position({ x: position.x + ox, y: position.y + oy })
    .rotation(rotationDeg)
    .scale({ x: scale, y: scale })
    .plainText(label)
    .textItemType('LABEL')
    .fontSize(12)
    .metadata({
      [META_KEYS.DROPPED_WEAPON]: metadata,
    })
    .build();

  item.text.style.fillColor = '#fffbe6';
  item.text.style.strokeColor = '#111827';
  item.text.style.strokeWidth = 2;

  await OBR.scene.items.addItems([item]);
  if (metadata.kind === 'item' && metadata.inventoryItem?.lightSpec?.lit) {
    await syncOwnerLightOverlays({
      ownerItemId: item.id,
      ownerPos: { x: position.x + ox, y: position.y + oy },
      ownerRotation: rotationDeg,
      dpi: safeDpi,
      litItems: [metadata.inventoryItem],
    });
  }
  return item.id;
}

export interface HeldDisarmTarget {
  slot: 'left' | 'right' | 'both';
  itemId: string;
  name: string;
  isTemp: boolean;
  isInventoryItem?: boolean;
}

export function getHeldWeaponsForDisarm(
  state: TokenCombatMetadata,
  profile?: CharacterProfile
): HeldDisarmTarget[] {
  if (profile?.kind === 'animal') return [];
  const hands = getEffectiveHands(state, profile);
  const regular = getAllRegularWeapons(state, profile);
  const temps = state.tempWeapons ?? [];

  const lookup = (id: string | null): { name: string; isTemp: boolean; isInventoryItem?: boolean } | null => {
    if (!id) return null;
    const w = regular.find((x) => x.id === id);
    if (w) {
      if (w.category === 'unarmed' || /徒手|撕咬/.test(w.name)) return null;
      const ws = state.weaponStates[w.id];
      if (ws?.dropped || ws?.thrown) return null;
      return { name: w.name, isTemp: false };
    }
    const tw = temps.find((x) => x.id === id);
    if (tw) return { name: `[临]${tw.name}`, isTemp: true };
    const inv = (profile?.inventory ?? []).find((x) => x.id === id);
    if (inv) {
      return {
        name: inv.lightSpec?.lit ? `[亮]${inv.name}` : inv.name,
        isTemp: false,
        isInventoryItem: true,
      };
    }
    return null;
  };

  const l = hands.left;
  const r = hands.right;
  if (l && r && l === r) {
    const info = lookup(l);
    return info ? [{ slot: 'both', itemId: l, name: info.name, isTemp: info.isTemp, isInventoryItem: info.isInventoryItem }] : [];
  }
  const out: HeldDisarmTarget[] = [];
  const rInfo = lookup(r);
  if (r && rInfo) out.push({ slot: 'right', itemId: r, name: rInfo.name, isTemp: rInfo.isTemp, isInventoryItem: rInfo.isInventoryItem });
  const lInfo = lookup(l);
  if (l && lInfo) out.push({ slot: 'left', itemId: l, name: lInfo.name, isTemp: lInfo.isTemp, isInventoryItem: lInfo.isInventoryItem });
  return out;
}

export function detachWeaponForDrop(params: {
  tokenId: string;
  tokenName: string;
  state: TokenCombatMetadata;
  profile?: CharacterProfile;
  itemId: string;
}): {
  nextState: TokenCombatMetadata;
  metadata: DroppedWeaponMetadata;
  weaponName: string;
  detachedInventoryItemId?: string;
} | null {
  const { tokenId, tokenName, state, profile, itemId } = params;
  const nextHands = unequipItemFromHands(
    getEffectiveHands(state, profile),
    itemId
  );

  // 1. 临时武器
  const tempIdx = (state.tempWeapons ?? []).findIndex((tw) => tw.id === itemId);
  if (tempIdx >= 0) {
    const tw = (state.tempWeapons ?? [])[tempIdx];
    const nextTemps = (state.tempWeapons ?? []).filter((x) => x.id !== itemId);
    return {
      nextState: {
        ...state,
        tempWeapons: nextTemps,
        equippedHands: nextHands,
      },
      metadata: {
        version: 1,
        kind: 'temp',
        tempWeapon: { ...tw },
        originTokenId: tokenId,
        originCharId: state.charId,
        originWeaponId: tw.id,
        droppedByName: tokenName,
      },
      weaponName: tw.name,
    };
  }

  // 2. 跨人拾取来的武器
  const pickedIdx = (state.pickedWeapons ?? []).findIndex((w) => w.id === itemId);
  if (pickedIdx >= 0) {
    const pw = (state.pickedWeapons ?? [])[pickedIdx];
    const ws = state.weaponStates[pw.id];
    const nextPicked = (state.pickedWeapons ?? []).filter((x) => x.id !== itemId);
    return {
      nextState: {
        ...state,
        pickedWeapons: nextPicked,
        equippedHands: nextHands,
      },
      metadata: {
        version: 1,
        kind: 'regular',
        weapon: { ...pw },
        ammo: typeof ws?.ammo === 'number' ? ws.ammo : pw.maxAmmo,
        jammed: Boolean(ws?.jammed),
        originTokenId: tokenId,
        originCharId: state.charId,
        originWeaponId: pw.id,
        droppedByName: tokenName,
      },
      weaponName: pw.name,
    };
  }

  // 3. 角色档案自带的常规武器
  const ownW = profile?.weapons.find((w) => w.id === itemId);
  if (ownW) {
    const prevWs = state.weaponStates[ownW.id] ?? {};
    const curAmmo = typeof prevWs.ammo === 'number' ? prevWs.ammo : ownW.maxAmmo;
    return {
      nextState: {
        ...state,
        equippedHands: nextHands,
        weaponStates: {
          ...state.weaponStates,
          [ownW.id]: {
            ...prevWs,
            ammo: curAmmo,
            dropped: true,
          },
        },
      },
      metadata: {
        version: 1,
        kind: 'regular',
        weapon: { ...ownW },
        ammo: curAmmo,
        jammed: Boolean(prevWs.jammed),
        originTokenId: tokenId,
        originCharId: state.charId,
        originWeaponId: ownW.id,
        droppedByName: tokenName,
      },
      weaponName: ownW.name,
    };
  }

  // 4. 手持物品栏道具（如普通手电/强光手电/提灯/防暴盾）
  const invItem = (profile?.inventory ?? []).find((x) => x.id === itemId);
  if (invItem) {
    // 若为点亮的锥形手电，落地后清除固定方向，改为跟随掉落道具自身旋转（地图上可直接转手电照不同方向）
    const droppedCopy = {
      ...invItem,
      qty: 1,
      ...(invItem.lightSpec
        ? { lightSpec: { ...invItem.lightSpec, directionDeg: undefined } }
        : {}),
    };
    return {
      nextState: {
        ...state,
        equippedHands: nextHands,
      },
      metadata: {
        version: 1,
        kind: 'item',
        inventoryItem: droppedCopy,
        originTokenId: tokenId,
        originCharId: state.charId,
        droppedByName: tokenName,
      },
      weaponName: invItem.name,
      detachedInventoryItemId: invItem.id,
    };
  }

  return null;
}

export function applyPickupDroppedWeapon(params: {
  pickerTokenId: string;
  state: TokenCombatMetadata;
  profile?: CharacterProfile;
  dropMeta: DroppedWeaponMetadata;
}): {
  nextState: TokenCombatMetadata;
  weaponName: string;
  recoveredOwn: boolean;
} {
  const { state, profile, dropMeta } = params;
  const baseHands = getEffectiveHands(state, profile);

  if (dropMeta.kind === 'temp' && dropMeta.tempWeapon) {
    const tw: TempWeaponInstance = { ...dropMeta.tempWeapon };
    const nextHands = autoEquipPickedItem(baseHands, tw.id, isTwoHandedTempWeapon(tw));
    return {
      nextState: {
        ...state,
        tempWeapons: [...(state.tempWeapons ?? []).filter((x) => x.id !== tw.id), tw],
        equippedHands: nextHands,
      },
      weaponName: tw.name,
      recoveredOwn: false,
    };
  }

  const w = dropMeta.weapon;
  if (!w) {
    return { nextState: state, weaponName: '未知物品', recoveredOwn: false };
  }

  // 如果是原主人捡回自己档案里的武器，直接解除 dropped/thrown 并恢复当时弹药
  const ownMatch = profile?.weapons.find((x) => x.id === (dropMeta.originWeaponId ?? w.id));
  if (ownMatch) {
    const prevWs = state.weaponStates[ownMatch.id] ?? {};
    const nextHands = autoEquipPickedItem(baseHands, ownMatch.id, isTwoHandedWeapon(ownMatch));
    return {
      nextState: {
        ...state,
        equippedHands: nextHands,
        weaponStates: {
          ...state.weaponStates,
          [ownMatch.id]: {
            ...prevWs,
            ammo: typeof dropMeta.ammo === 'number' ? dropMeta.ammo : prevWs.ammo ?? ownMatch.maxAmmo,
            jammed: Boolean(dropMeta.jammed),
            dropped: false,
            thrown: false,
          },
        },
      },
      weaponName: ownMatch.name,
      recoveredOwn: true,
    };
  }

  // 跨人拾取：加入 pickedWeapons 并继承余弹与卡壳态
  const cloneId = `pick_${w.id}_${Date.now().toString(36).slice(-4)}`;
  const cloned: WeaponProfile = { ...w, id: cloneId };
  const nextHands = autoEquipPickedItem(baseHands, cloneId, isTwoHandedWeapon(cloned));
  return {
    nextState: {
      ...state,
      pickedWeapons: [...(state.pickedWeapons ?? []), cloned],
      equippedHands: nextHands,
      weaponStates: {
        ...state.weaponStates,
        [cloneId]: {
          ammo: typeof dropMeta.ammo === 'number' ? dropMeta.ammo : cloned.maxAmmo,
          jammed: Boolean(dropMeta.jammed),
          dropped: false,
          thrown: false,
        },
      },
    },
    weaponName: cloned.name,
    recoveredOwn: false,
  };
}
