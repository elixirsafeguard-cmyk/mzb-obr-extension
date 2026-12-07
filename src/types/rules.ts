export type CombatTier = 'minion' | 'elite' | 'boss';

export type EntityKind = 'pc' | 'animal' | 'npc';

export type SkillKey =
  | 'fighting_brawl'
  | 'firearms_handgun'
  | 'firearms_rifle'
  | 'firearms_shotgun'
  | 'throw'
  | 'dodge'
  | 'first_aid'
  | 'medicine'
  | 'psychoanalysis'
  | 'spot_hidden'
  | 'listen'
  | 'stealth'
  | 'jump'
  | 'climb'
  | 'intimidate'
  | 'fast_talk'
  | 'charm'
  | 'psychology'
  | 'sleight_of_hand'
  | 'art_acting'
  | 'disguise'
  | 'animal_handling'
  | 'mech_repair'
  | 'elec_repair'
  | 'electronics'
  | 'computer_use'
  | 'natural_world'
  | 'survival'
  | 'occult'
  | 'history'
  | 'anthropology'
  | 'library_use'
  | 'science'
  | 'cthulhu_mythos';

export type WeaponCategory =
  | 'unarmed'
  | 'melee_blunt'
  | 'melee_blade'
  | 'melee_reach'
  | 'handgun'
  | 'rifle'
  | 'shotgun'
  | 'shotgun_slug'
  | 'thrown_fragile'
  | 'spray_device'
  | 'binding_gear';

export type StatusId =
  | 'bleeding'
  | 'arterial_bleeding'
  | 'blinded'
  | 'confused'
  | 'cowering'
  | 'dazzled'
  | 'deafened'
  | 'entangled'
  | 'fascinated'
  | 'fatigued'
  | 'exhausted'
  | 'shaken'
  | 'frightened'
  | 'panicked'
  | 'grappled'
  | 'pinned'
  | 'helpless'
  | 'invisible'
  | 'incorporeal'
  | 'prone'
  | 'sickened'
  | 'nauseated'
  | 'paralyzed'
  | 'dying'
  | 'dazed'
  | 'burning'
  | 'suppressed'
  | 'squeezing_half'
  | 'squeezing_tight';

export type PhysiologicalTraumaId = 'deafened' | 'dazzled' | 'nauseated' | 'exhausted';

export type AnomalyId =
  | 'flee'
  | 'hallucination'
  | 'obsession'
  | 'paranoia'
  | 'outburst'
  | 'berserk'
  | 'compulsion'
  | 'phototropism'
  | 'dissociation'
  | 'hoarding'
  | 'altruism'
  | 'mimicry'
  | 'adrenaline'
  | 'startle'
  | 'overload';

export type TeamFeatId =
  | 'team_hold_the_line'
  | 'team_close_cover'
  | 'team_take_the_hit'
  | 'team_coordinated_press'
  | 'team_flank_followup'
  | 'team_coop_execute'
  | 'team_sentry_share'
  | 'team_escape_route'
  | 'team_swap_step'
  | 'team_share_ability';

export type SoloFeatId =
  | 'solo_iron_will'
  | 'solo_close_quarters'
  | 'solo_hunt';

export type PersonalFeatId =
  | 'quick_reload'
  | 'suppressive_fire'
  | 'blind_fight'
  | 'prefire'
  | 'impact_close_shot'
  | 'friendly_fire_safe'
  | 'battlefield_recon'
  | 'overwatch_snap'
  | 'dirty_trick_master'
  | 'feint_master'
  | 'step_up'
  | 'intercept_stop'
  | 'reposition_throw'
  | 'enhanced_throw'
  | 'seize_initiative'
  | 'barbed_wedge'
  | 'light_load'
  | 'trade_blows'
  | 'red_tear'
  | 'red_blade'
  | 'gigachad'
  | 'refuse_death'
  | 'enhanced_first_aid'
  | 'retaliate'
  | 'master_mechanic'
  | 'expert_analyst'
  | 'animal_friend'
  | 'ghost_stealth'
  | 'white_knight'
  | 'make_do'
  | 'sixth_sense'
  | 'hold_breath'
  | 'light_fingers'
  | 'solidified_madness'
  | 'comic_relief'
  | 'play_dead'
  | 'desperate_gamble'
  | 'go_to_paris'
  | 'self_harm'
  | 'relentless_pursuit'
  | 'bent_coin'
  | 'damocles';

export type FeatId = TeamFeatId | SoloFeatId | PersonalFeatId
  | 'martial_flexibility'
  | 'gun_parry'
  | 'point_blank_master'
  | 'field_counselor'
  | 'team_vanguard_step'
  | 'team_tactical_swap'
  | 'deadeye_aim'
  | 'quick_draw'
  | 'grenadier'
  | 'double_tap'
  | 'ricochet_shot'
  | 'improvised_brawler'
  | 'dirty_fighter'
  | 'grapple_master'
  | 'trip_disarm_pro'
  | 'barbed_strike'
  | 'parkour_vault'
  | 'weakpoint_hunter'
  | 'nerves_of_steel'
  | 'scavenger_luck'
  | 'guardian_body';

export type SuccessLevel = 'fumble' | 'fail' | 'regular' | 'hard' | 'extreme' | 'critical';

export type CoverLevel = 'none' | 'soft' | 'normal' | 'improved' | 'total';

export type LightTier = 'bright' | 'normal' | 'dim' | 'dark';

export type ConcealmentLevel = 'none' | 'normal_20' | 'total_50';

export interface DiceRollResult {
  tensCandidates: number[];
  chosenTen: number;
  units: number;
  total: number;
  target: number;
  netModifier: -2 | -1 | 0 | 1 | 2;
  level: SuccessLevel;
  concealment?: {
    level: ConcealmentLevel;
    roll: number;
    missed: boolean;
    rerolledByBlindFight?: boolean;
  };
}