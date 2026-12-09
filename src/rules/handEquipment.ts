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
    if (!profile) return state.equippedHands;
    const invIds = new Set((profile.inventory ?? []).map((x) => x.id));
    const sanitizeSlot = (slotId: string | null): string | null => {
      if (!slotId) return null;
      if (slotId.startsWith('inv_') && !invIds.has(slotId)) return null;
      return slotId;
    };
    const left = sanitizeSlot(state.equippedHands.left);
    const right = sanitizeSlot(state.equippedHands.right);
    if (left === state.equippedHands.left && right === state.equippedHands.right) {
      return state.equippedHands;
    }
    return { left, right, initialized: true };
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

const NATURAL_ATTACK_RE = /撕咬|利爪|爪击|啃咬|触手|扑咬|毒牙|尾击|角顶|啮咬|bite|claw/i;

/** 统一识别徒手/拳脚类武器，避免在下拉框与近战子栏中与兜底「徒手 (1d3+db)」重复或误标[未拔出] */
export function isUnarmedWeaponProfile(
  w?: Pick<WeaponProfile, 'id' | 'name' | 'category'>
): boolean {
  if (!w) return false;
  const n = (w.name ?? '').trim();
  // 动物/怪物天生攻击（如撕咬、利爪）自带专属伤害与技能，不可视同人类默认 1d3+db 徒手过滤掉
  if (NATURAL_ATTACK_RE.test(n)) return false;
  if (w.category === 'unarmed') return true;
  return /^(徒手|徒手格斗|拳脚|空手)/.test(n) || (w.id ?? '').includes('brawl');
}

/** 解析武器名称或备注中显式标注的技能百分比（如 "手斧 (斧60%)" -> 60） */
export function parseInlineWeaponSkillPercent(
  weapon?: Pick<WeaponProfile, 'name' | 'notes'>
): number | null {
  if (!weapon) return null;
  const hay = `${weapon.name ?? ''} ${weapon.notes ?? ''}`;
  const m = hay.match(/(?:^|[^0-9])(\d{1,3})\s*%/);
  if (!m) return null;
  const val = parseInt(m[1], 10);
  if (!Number.isFinite(val) || val < 1 || val > 99) return null;
  return val;
}

/** 解析武器在对抗/攻击中的默认技能值：优先采用武器名标注百分比，其次档案技能值，最后回退值 */
export function resolveWeaponSkillValue(
  weapon: WeaponProfile | undefined,
  profile: CharacterProfile | undefined,
  fallback: number
): number {
  const inline = parseInlineWeaponSkillPercent(weapon);
  if (inline !== null) return inline;
  if (weapon && profile?.skills) {
    const val = profile.skills[weapon.skill];
    if (typeof val === 'number' && !Number.isNaN(val) && val > 0) return val;
  }
  const brawl = profile?.skills?.fighting_brawl;
  if (typeof brawl === 'number' && !Number.isNaN(brawl) && brawl > 0) return brawl;
  return fallback;
}

/** 按行动类型智能排序急救 / 安抚 / 援助目标：急救优先相邻濒死/流血/受伤队友，安抚优先高压/疯狂队友 */
export function rankSupportTargets<
  T extends { id: string; position: { x: number; y: number }; state: TokenCombatMetadata },
>(
  targets: T[],
  selfToken: T,
  kind: 'first_aid' | 'psychoanalysis' | 'aid_another',
  gridDpi: number
): T[] {
  const dpi = Math.max(10, gridDpi || 150);
  const selfPos = selfToken.position;
  const distGrids = (t: T) => Math.hypot(t.position.x - selfPos.x, t.position.y - selfPos.y) / dpi;

  const firstAidUrgency = (t: T): number => {
    const st = t.state;
    const isDying = st.hp <= 0 || st.statuses.some((s) => s.id === 'dying');
    const isBleeding = st.statuses.some(
      (s) => s.id === 'arterial_bleeding' || s.id === 'bleeding'
    );
    const isInjured = st.hp < st.maxHp;
    const adjacent = distGrids(t) <= 1.65;
    if (isDying && adjacent) return 0;
    if (isBleeding && adjacent) return 1;
    if (isInjured && adjacent) return 2;
    if (isDying) return 3;
    if (isBleeding) return 4;
    if (isInjured) return 5;
    return 6;
  };

  const psychoUrgency = (t: T): number => {
    const st = t.state;
    const criticalMental =
      Boolean(st.anomalyId) ||
      st.overloadTriggered ||
      st.statuses.some(
        (s) =>
          s.id === 'confused' ||
          s.id === 'panicked' ||
          s.id === 'fascinated' ||
          s.id === 'frightened'
      );
    const ratio = st.stressMax > 0 ? st.stress / st.stressMax : 0;
    const adjacent = distGrids(t) <= 1.65;
    if (criticalMental && adjacent) return 0;
    if (ratio >= 0.5 && adjacent) return 1;
    if (st.stress > 0 && adjacent) return 2;
    if (criticalMental) return 3;
    if (ratio >= 0.5) return 4;
    if (st.stress > 0) return 5;
    return 6;
  };

  return [...targets].sort((a, b) => {
    if (kind === 'first_aid') {
      const ua = firstAidUrgency(a);
      const ub = firstAidUrgency(b);
      if (ua !== ub) return ua - ub;
      const da = distGrids(a);
      const db = distGrids(b);
      if (Math.abs(da - db) > 0.25) return da - db;
      return a.state.hp - b.state.hp;
    }
    if (kind === 'psychoanalysis') {
      if (a.id === selfToken.id) return 1;
      if (b.id === selfToken.id) return -1;
      const ua = psychoUrgency(a);
      const ub = psychoUrgency(b);
      if (ua !== ub) return ua - ub;
      const da = distGrids(a);
      const db = distGrids(b);
      if (Math.abs(da - db) > 0.25) return da - db;
      return b.state.stress - a.state.stress;
    }
    if (a.id === selfToken.id) return 1;
    if (b.id === selfToken.id) return -1;
    return distGrids(a) - distGrids(b);
  });
}
