import type { ReadyActionState, TokenCombatMetadata } from './metadata';

export type ActionSlotType = 'standard' | 'move' | 'full_round' | 'reaction' | 'free';

export type CombatActionId =
  | 'melee_attack'
  | 'combat_maneuver'
  | 'point_blank_shot'
  | 'ranged_shot'
  | 'suppressive_fire_act'
  | 'throw_or_shatter'
  | 'first_aid'
  | 'psychoanalysis'
  | 'spot_listen_intim_talk'
  | 'spot_hidden_act'
  | 'listen_act'
  | 'intimidate_act'
  | 'weakness_analyze'
  | 'draw_hidden_weapon'
  | 'escape_grapple'
  | 'cast_spell'
  | 'aid_another'
  | 'ready_action'
  | 'total_defense'
  | 'use_item'
  | 'share_team_feat'
  | 'seize_initiative_act'
  | 'comic_relief_act'
  | 'animal_special_cmd'
  | 'self_breathe_pow'
  | 'coop_execute_std'
  | 'master_mechanic_repair'
  | 'move_distance'
  | 'secondary_move'
  | 'jump_act'
  | 'draw_weapon'
  | 'reload_weapon'
  | 'open_close_door'
  | 'animal_basic_cmd'
  | 'move_heavy_object'
  | 'pickup_item'
  | 'stand_up_prone'
  | 'stealth_act'
  | 'enter_exit_hiding'
  | 'unjam_weapon'
  | 'clear_dirty_trick'
  | 'battlefield_recon_move'
  | 'feint_master_move'
  | 'make_do_move'
  | 'hunt_breathe_move'
  | 'charge'
  | 'run'
  | 'coup_de_grace'
  | 'escape_trap_or_fire'
  | 'complex_skill_check'
  | 'minimal_move_1_grid'
  | 'hold_breath_full'
  | 'dodge_or_fight_back'
  | 'aoo_attack'
  | 'reality_check_react'
  | 'team_cover_react'
  | 'team_take_hit_react'
  | 'team_flank_react'
  | 'overwatch_snap_react'
  | 'step_up_react'
  | 'intercept_stop_react'
  | 'trade_blows_react'
  | 'five_foot_step'
  | 'lucky_find'
  | 'drop_prone'
  | 'find_improvised_weapon'
  | 'quick_reload_free'
  | 'desperate_gamble_free'
  | 'go_to_paris_free'
  | 'self_harm_free'
  | 'damocles_arm_free'
  | 'free_speak'
  | 'dual_pistols_volley'
  | 'carry_ally'
  | 'drag_ally'
  | 'drop_ally'
  | 'fly_toggle_act'
  | 'martial_flexibility_move'
  | 'play_dead_free'
  | 'team_tactical_swap_move'
  | 'animal_drop_item';

export interface FlatFootedSources {
  surprise: boolean;
  reactionExhausted: boolean;
  redCircleLocked: boolean;
  feint: boolean;
  statusLock: boolean;
}

export interface UndoTokenStateSnapshot {
  readyAction?: ReadyActionState;
  defensiveStance?: TokenCombatMetadata['defensiveStance'];
  ambushReady?: boolean;
  ambushStealthMeta?: TokenCombatMetadata['ambushStealthMeta'];
  flying?: boolean;
  flyAltitudeFeet?: number;
  extraBadges?: string[];
  usedGoToParis?: boolean;
}

export interface TurnActionSnapshot {
  standardUsed: boolean;
  moveUsed: boolean;
  fullRoundUsed: boolean;
  usedStandardAsMove: boolean;
  stoodUpThisTurn?: boolean;
  distanceMoved: number;
  fiveFootStepUsed: boolean;
  halfMoveBonusUsed: boolean;
  baseReactionUsed: boolean;
  extraReactionsUsed: number;
  quickReloadUsedThisTurn: boolean;
  parisExtraSlotAvailable: 'none' | 'standard' | 'move';
  parisTriggeredThisTurn?: boolean;
  parisPenaltyThisTurn: boolean;
  flatFooted: FlatFootedSources;
  /** 拔武/换手操作压入撤回栈时的手部持械快照，供「撤回」完整回滚 */
  equippedHandsSnapshot?: {
    left: string | null;
    right: string | null;
    initialized?: boolean;
  };
  /** 准备动作/全防御/潜行/飞行/去巴黎等棋子表层状态快照，供「撤回」完整回滚 */
  tokenStateSnapshot?: UndoTokenStateSnapshot;
}

export interface TurnActionState extends TurnActionSnapshot {
  /** 准备动作插队：仅限单个标准或移动动作（禁整轮，标/移互斥） */
  readySingleActionOnly?: boolean;
  turnRecords?: string[];
  undoStack: TurnActionSnapshot[];
}

export interface ComputedActionMeta {
  id: CombatActionId;
  slot: ActionSlotType;
  enabled: boolean;
  disabledReason?: string;
  provokesAoO: boolean;
  canUseHalfMoveBonus: boolean;
  triggersDyingRuptureWarning: boolean;
}

export interface TurnDerivedLimits {
  baseFullMove: number;
  baseHalfMove: number;
  effectiveFullMove: number;
  effectiveHalfMove: number;
  maxAllowedMoveNow: number;
  remainingMoveGrids: number;
  slowdownCount: number;
  isMultipleSlowdown: boolean;
  isHalfMoveSurplusActive: boolean;
  isIsolated: boolean;
  extraReactionsMax: number;
  nextReactionPenaltyDice: 0 | 1 | 2;
  isFlatFooted: boolean;
  flatFootedReasons: (keyof FlatFootedSources)[];
}