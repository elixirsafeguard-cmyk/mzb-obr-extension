import type {
  CharacterProfile,
  EquippedHandsState,
  ReadyTriggerKind,
  TempWeaponInstance,
  TokenCombatMetadata,
  WeaponProfile,
} from '../types/metadata';

const TWO_HAND_NAME_RE = /步枪|霰弹|机枪|冲锋枪|榴弹|猎象枪|加特林|长矛|消防斧|伐木斧|大锤|铁锹|撬棍|灭火器|长柄|双手/;

export function getAnimalOwnerCharId(profile?: CharacterProfile): string | undefined {
  if (!profile || profile.kind !== 'animal') return undefined;
  if (profile.ownerCharId) return profile.ownerCharId;
  if (profile.id === 'pet_christine' || profile.id === 'pet_floyd') return 'pc_bill';
  return undefined;
}

export function isTwoHandedWeapon(w: WeaponProfile): boolean {
  if (
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug' ||
    (w.category === 'melee_reach' && w.baseRangeGrids >= 2)
  ) {
    return true;
  }
  if (w.category === 'handgun' || w.category === 'unarmed') return false;
  return TWO_HAND_NAME_RE.test(w.name);
}

export function isOneHandedFirearm(w: WeaponProfile): boolean {
  const isGun =
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug';
  return isGun && !isTwoHandedWeapon(w);
}

export function getDualWieldedFirearms(
  state: TokenCombatMetadata | undefined,
  profile?: CharacterProfile
): { primary: WeaponProfile; secondary: WeaponProfile } | null {
  if (!state || profile?.kind === 'animal') return null;
  const hands = getEffectiveHands(state, profile);
  if (!hands.left || !hands.right || hands.left === hands.right) return null;
  const weapons = getAllRegularWeapons(state, profile);
  const rightW = weapons.find((w) => w.id === hands.right);
  const leftW = weapons.find((w) => w.id === hands.left);
  if (!rightW || !leftW) return null;
  if (!isOneHandedFirearm(rightW) || !isOneHandedFirearm(leftW)) return null;
  const rWs = state.weaponStates[rightW.id];
  const lWs = state.weaponStates[leftW.id];
  if (rWs?.dropped || rWs?.thrown || lWs?.dropped || lWs?.thrown) return null;
  return { primary: rightW, secondary: leftW };
}

export function isTwoHandedTempWeapon(tw: TempWeaponInstance): boolean {
  if (tw.category === 'long_reach' || tw.category === 'heavy_blunt' || tw.category === 'spray') {
    return true;
  }
  return TWO_HAND_NAME_RE.test(tw.name);
}

export function getDefaultEquippedHands(profile?: CharacterProfile): EquippedHandsState {
  if (!profile || profile.kind === 'animal' || profile.weapons.length === 0) {
    return { left: null, right: null, initialized: true };
  }
  const realWeapons = profile.weapons.filter((w) => w.category !== 'unarmed');
  if (realWeapons.length === 0) {
    return { left: null, right: null, initialized: true };
  }
  const first = realWeapons[0];
  if (isTwoHandedWeapon(first)) {
    return { left: first.id, right: first.id, initialized: true };
  }
  return { left: null, right: first.id, initialized: true };
}

export function getEffectiveHands(
  state: TokenCombatMetadata,
  profile?: CharacterProfile
): EquippedHandsState {
  if (state.equippedHands?.initialized) {
    return state.equippedHands;
  }
  return getDefaultEquippedHands(profile);
}

export function isItemHeldInHands(
  itemId: string,
  state: TokenCombatMetadata,
  profile?: CharacterProfile
): boolean {
  if (profile?.kind === 'animal') return true;
  if (!state.equippedHands?.initialized) return true;
  return state.equippedHands.left === itemId || state.equippedHands.right === itemId;
}

export function equipItemToHand(
  current: EquippedHandsState,
  itemId: string,
  twoHanded: boolean,
  hand: 'left' | 'right' | 'both'
): EquippedHandsState {
  if (twoHanded || hand === 'both') {
    return { left: itemId, right: itemId, initialized: true };
  }
  let left = current.left;
  let right = current.right;
  // 若当前双手共持同一把武器，切单手武器时需先释放原双手武器
  if (left && right && left === right) {
    left = null;
    right = null;
  }
  if (hand === 'left') {
    if (right === itemId) right = null;
    left = itemId;
  } else {
    if (left === itemId) left = null;
    right = itemId;
  }
  return { left, right, initialized: true };
}

export function unequipItemFromHands(
  current: EquippedHandsState | undefined,
  itemId: string
): EquippedHandsState | undefined {
  if (!current) return current;
  return {
    left: current.left === itemId ? null : current.left,
    right: current.right === itemId ? null : current.right,
    initialized: current.initialized,
  };
}

export function clearHandSlot(
  current: EquippedHandsState,
  slot: 'left' | 'right' | 'both'
): EquippedHandsState {
  if (slot === 'both') {
    return { left: null, right: null, initialized: true };
  }
  if (current.left && current.left === current.right) {
    return { left: null, right: null, initialized: true };
  }
  return {
    left: slot === 'left' ? null : current.left,
    right: slot === 'right' ? null : current.right,
    initialized: true,
  };
}

export function autoEquipPickedItem(
  current: EquippedHandsState | undefined,
  itemId: string,
  twoHanded: boolean
): EquippedHandsState | undefined {
  if (!current?.initialized) return current;
  if (twoHanded) {
    return { left: itemId, right: itemId, initialized: true };
  }
  if (!current.right) {
    return equipItemToHand(current, itemId, false, 'right');
  }
  if (!current.left) {
    return equipItemToHand(current, itemId, false, 'left');
  }
  return equipItemToHand(current, itemId, false, 'right');
}

export function getAllRegularWeapons(
  state: TokenCombatMetadata | undefined,
  profile?: CharacterProfile
): WeaponProfile[] {
  const base = profile?.weapons ?? [];
  const picked = state?.pickedWeapons ?? [];
  if (picked.length === 0) return base;
  const seen = new Set(base.map((w) => w.id));
  const merged = [...base];
  for (const pw of picked) {
    if (!seen.has(pw.id)) {
      seen.add(pw.id);
      merged.push(pw);
    }
  }
  return merged;
}

export function formatHandsSummary(
  state: TokenCombatMetadata,
  profile?: CharacterProfile
): string {
  if (profile?.kind === 'animal') return '天然武器';
  if (!state.equippedHands?.initialized) return '未声明';
  const lookup = (id: string | null): string => {
    if (!id) return '空';
    const w = getAllRegularWeapons(state, profile).find((x) => x.id === id);
    if (w) return w.name;
    const tw = (state.tempWeapons ?? []).find((x) => x.id === id);
    if (tw) return tw.name;
    const inv = (profile?.inventory ?? []).find((x) => x.id === id);
    if (inv) return inv.lightSpec?.lit ? `[亮]${inv.name}` : inv.name;
    return '空';
  };
  const l = state.equippedHands.left;
  const r = state.equippedHands.right;
  if (!l && !r) return '空手';
  if (l && r && l === r) return `双手:${lookup(l)}`;
  return `左:${lookup(l)} / 右:${lookup(r)}`;
}

export const READY_TEMPLATES: Array<{
  kind: ReadyTriggerKind;
  label: string;
  defaultTrigger: string;
  defaultAction: string;
}> = [
  {
    kind: 'brace_charge',
    label: '迎击冲锋 (自动触发·+1奖·命中强制刹车)',
    defaultTrigger: '敌方冲锋进入我方攻击/威胁范围时',
    defaultAction: '抢先迎击并强制打断冲锋',
  },
  {
    kind: 'door_peek',
    label: '守门 / 架枪卡掩体',
    defaultTrigger: '敌方推门或走出掩体露头时',
    defaultAction: '立刻向其射击或投掷',
  },
  {
    kind: 'interrupt_action',
    label: '打断关键动作 / 施法 / 急救',
    defaultTrigger: '目标开始施法、拉雷、急救或互动机关时',
    defaultAction: '立刻发起攻击或战技打断',
  },
  {
    kind: 'block_move',
    label: '阻截移动 / 防止逃脱',
    defaultTrigger: '目标试图移动撤离或绕后包抄时',
    defaultAction: '立刻移动卡位或发起绊摔/擒抱',
  },
  {
    kind: 'custom',
    label: '自定义准备条件',
    defaultTrigger: '当指定事件发生时',
    defaultAction: '立刻插队执行预备动作',
  },
];
