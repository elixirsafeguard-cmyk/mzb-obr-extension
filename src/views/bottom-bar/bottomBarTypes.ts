import { ACTION_CATALOG } from '../../rules/actionStateMachine';
import type { CarryMode } from '../../rules/carryRules';
import type { ActionSlotType, ComputedActionMeta } from '../../types/actionStateMachine';
import type { WeaponProfile } from '../../types/metadata';

export type HotbarTab = 'common' | ActionSlotType;

export const ACTION_DEF_MAP = new Map(ACTION_CATALOG.map((d) => [d.id, d]));

export const COMMON_PRIORITY_IDS = new Set([
  'melee_attack',
  'combat_maneuver',
  'ranged_shot',
  'throw_or_shatter',
  'first_aid',
  'psychoanalysis',
  'spot_hidden_act',
  'listen_act',
  'intimidate_act',
  'aid_another',
  'ready_action',
  'weakness_analyze',
  'total_defense',
  'stealth_act',
  'move_distance',
  'jump_act',
  'secondary_move',
  'draw_weapon',
  'reload_weapon',
  'pickup_item',
  'stand_up_prone',
  'clear_dirty_trick',
  'charge',
  'coup_de_grace',
  'five_foot_step',
  'fly_toggle_act',
  'lucky_find',
  'quick_reload_free',
  'go_to_paris_free',
  'desperate_gamble_free',
  'self_harm_free',
  'martial_flexibility_move',
  'drop_ally',
  'animal_drop_item',
]);

export const MONSTER_COMMON_PRIORITY_IDS = new Set([
  'combat_maneuver',
  'charge',
  'coup_de_grace',
  'move_distance',
  'jump_act',
  'secondary_move',
  'stand_up_prone',
  'five_foot_step',
  'fly_toggle_act',
  'ready_action',
  'total_defense',
  'stealth_act',
  'spot_hidden_act',
  'listen_act',
  'intimidate_act',
  'reload_weapon',
]);

export const MELEE_OR_ATTACK_IDS = new Set([
  'melee_attack',
  'charge',
  'coup_de_grace',
]);

export type InlineConfirmState =
  | { type: 'dying_rupture'; action: ComputedActionMeta }
  | { type: 'reaction_outcome'; action: ComputedActionMeta }
  | { type: 'paris_choice'; action: ComputedActionMeta }
  | { type: 'ranged_weapon_pick'; action: ComputedActionMeta }
  | { type: 'melee_attack_pick'; action: ComputedActionMeta }
  | { type: 'throw_pick'; action: ComputedActionMeta }
  | { type: 'maneuver_pick'; action: ComputedActionMeta }
  | { type: 'speak_pick'; action: ComputedActionMeta }
  | { type: 'aoo_pick'; action: ComputedActionMeta }
  | { type: 'pickup_or_lucky'; action: ComputedActionMeta; mode: 'pickup' | 'lucky' }
  | {
      type: 'support_pick';
      action: ComputedActionMeta;
      kind: 'first_aid' | 'psychoanalysis' | 'aid_another';
    }
  | { type: 'intimidate_pick'; action: ComputedActionMeta }
  | { type: 'draw_weapon_pick'; action: ComputedActionMeta }
  | { type: 'ready_pick'; action: ComputedActionMeta }
  | { type: 'animal_cmd_pick'; action: ComputedActionMeta; mode: 'basic' | 'special' }
  | { type: 'monster_weapon_pick'; weapon: WeaponProfile; action: ComputedActionMeta }
  | { type: 'monster_red_circle_pick' }
  | { type: 'carry_pick'; action: ComputedActionMeta; mode: CarryMode }
  | { type: 'tactical_swap_pick'; action: ComputedActionMeta }
  | { type: 'stealth_pick'; action: ComputedActionMeta }
  | { type: 'suppressive_pick'; action: ComputedActionMeta }
  | { type: 'escape_fire_pick'; action: ComputedActionMeta }
  | { type: 'complex_skill_pick'; action: ComputedActionMeta }
  | null;

export type DirtyTrickStatus =
  | 'blinded'
  | 'dazzled'
  | 'deafened'
  | 'entangled'
  | 'shaken'
  | 'sickened';

export type ManeuverKind =
  | 'bull_rush'
  | 'overrun'
  | 'trip'
  | 'disarm'
  | 'grapple'
  | 'pin'
  | 'dirty_trick'
  | 'feint'
  | 'escape_grapple';

export const DIRTY_TRICK_OPTIONS: Array<{ id: DirtyTrickStatus; label: string }> = [
  { id: 'blinded', label: '目盲' },
  { id: 'dazzled', label: '目眩' },
  { id: 'deafened', label: '耳聋' },
  { id: 'entangled', label: '纠缠' },
  { id: 'shaken', label: '战栗' },
  { id: 'sickened', label: '不适' },
];

export function isFirearmWeapon(w: WeaponProfile): boolean {
  return (
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug'
  );
}

export function hasFeatByKeyword(
  feats: readonly string[] | undefined,
  keywords: string[]
): boolean {
  if (!feats || feats.length === 0) return false;
  return feats.some((id) => keywords.some((kw) => id.toLowerCase().includes(kw)));
}

export function isUnarmedWeapon(w: WeaponProfile): boolean {
  const n = w.name.toLowerCase();
  return n.includes('徒手') || n.includes('拳') || n.includes('撕咬') || w.id.includes('brawl');
}
