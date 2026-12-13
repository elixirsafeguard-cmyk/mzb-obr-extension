import type { AnomalyId, DiceRollResult, FeatId, PhysiologicalTraumaId } from './rules';
import type { DamoclesState } from './metadata';

export const BROADCAST_CHANNEL = 'mzb/events';

export type LogEntryKind =
  | 'roll'
  | 'damage'
  | 'stress'
  | 'turn'
  | 'status'
  | 'red_circle'
  | 'system';

export interface CombatLogEntry {
  id: string;
  ts: number;
  senderName: string;
  kind: LogEntryKind;
  title: string;
  detail: string;
  roll?: DiceRollResult;
  /** 若调用方已显式通过 PLAY_SFX 广播了主动作音效，设为 true 后日志引擎不再重复推断主动作音（仅保留必要的受击/击杀尾音） */
  primarySfxHandled?: boolean;
  /** 可选：显式指定本次检定/攻击对应的武器或招式音效槽序列（如单发枪声、卡壳声、双枪两连射、怪物专属拟音），由日志引擎按 A1 时间轴统一编排 */
  weaponSfxSlots?: string[];
}

export type BroadcastPayload =
  | { type: 'OPEN_LOADOUT_MODAL'; eventId: string; surprise: boolean; senderId: string }
  | {
      type: 'OPEN_SURPRISE_MODAL';
      eventId: string;
      senderId: string;
    }
  | {
      type: 'OPEN_SC_MODAL';
      eventId: string;
      senderId: string;
    }
  | {
      type: 'OPEN_AGGRO_MODAL';
      eventId: string;
      monsterTokenId: string;
      senderId: string;
    }
  | {
      type: 'OPEN_WEAKNESS_MODAL';
      eventId: string;
      actorId: string;
      targetId: string;
      senderId?: string;
    }
  | {
      type: 'WEAKNESS_MODAL_SYNC';
      eventId: string;
      targetId?: string;
      rollBanner?: string;
      surfaceHint?: string;
      pendingPicks?: number;
      pickedSlotIds?: string[];
      resolved?: boolean;
      senderId?: string;
    }
  | {
      type: 'OPEN_AOE_MODAL';
      eventId: string;
      params: Record<string, string>;
      senderId?: string;
    }
  | {
      type: 'AOE_MODAL_RESOLVED';
      eventId: string;
      title: string;
      lines: string[];
      senderId?: string;
    }
  | {
      type: 'OPEN_MONSTER_ABILITY_MODAL';
      eventId: string;
      casterId: string;
      weaponId: string;
      targetId?: string;
      senderId?: string;
    }
  | {
      type: 'MONSTER_ABILITY_RESOLVED';
      eventId: string;
      title: string;
      lines: string[];
      senderId?: string;
    }
  | {
      type: 'OPEN_POST_COMBAT_MODAL';
      eventId: string;
      senderId?: string;
    }
  | {
      type: 'OPEN_READY_TRIGGER_MODAL';
      eventId: string;
      watcherCharId?: string;
      params: Record<string, string>;
      senderId?: string;
    }
  | { type: 'LOG'; entry: CombatLogEntry }
  | { type: 'FOCUS_TOKEN'; tokenId: string; displayName?: string }
  | { type: 'PROMPT_RED_CIRCLE'; targetTokenId: string;
      lockNonce?: string; lockerTokenId?: string }
  | { type: 'PROMPT_THRESHOLD_50'; targetTokenId: string; options: PhysiologicalTraumaId[] }
  | {
      type: 'PROMPT_OVERLOAD_100';
      targetTokenId: string;
      anomalyId: AnomalyId;
      solidified: boolean;
    }
  | {
      type: 'PROMPT_DYING_CHECK';
      targetTokenId: string;
      difficulty: 'regular' | 'hard' | 'extreme';
      reason: string;
      autoOpen?: boolean;
      checkNonce?: string;
    }
  | {
      type: 'OPEN_AOO_MODAL';
      eventId: string;
      provokerId: string;
      provokerCharId?: string;
      attackerIds: string[];
      attackerCharIds: string[];
      reason: string;
      pauseId?: string;
      remainingSteps?: number;
      senderId?: string;
    }
  | {
      type: 'OPEN_REACTION_MODAL';
      eventId: string;
      defenderTokenId: string;
      defenderCharId: string;
      params: Record<string, string>;
      senderId?: string;
    }
  | {
      type: 'COMBAT_MODAL_RESOLVED';
      eventId: string;
      winnerBanner: string;
      lines: string[];
      resolvedBy: string;
      senderId?: string;
    }
  | {
      type: 'AOO_UNIT_DONE';
      eventId: string;
      attackerId: string;
      outcome: 'resolved' | 'passed';
      moverBlocked?: boolean;
      summary?: string;
      senderId?: string;
    }
  | {
      type: 'RESUME_TACTICAL_MOVE';
      pauseId: string;
      moverTokenId: string;
      action: 'resume' | 'cancel';
      senderId?: string;
    }
  | {
      type: 'SPECTATE_TURN_INTENT';
      tokenId: string;
      actorName: string;
      faction: string;
      actionId?: string;
      actionLabel?: string;
      targetName?: string;
      detail?: string;
      ts: number;
      senderId?: string;
    }
  | {
      type: 'SPECTATE_MOVE_PREVIEW';
      active: boolean;
      moverTokenId: string;
      moverName: string;
      moverSpan: number;
      dpi: number;
      startAnchor: { x: number; y: number };
      stepAnchors: Array<{ x: number; y: number }>;
      waypoints: Array<{ x: number; y: number }>;
      lineColor: string;
      statusText: string;
      aooAlerts: Array<{
        cell: { x: number; y: number };
        enemyName: string;
        exemptByEscapeRoute: boolean;
      }>;
      senderId?: string;
    }
  | {
      type: 'COMBAT_MODAL_SYNC';
      eventId: string;
      syncScope?: 'attacker' | 'defender' | 'both';
      kind?: string;
      attackerId?: string;
      defenderId?: string;
      selectedAtkWeaponId?: string;
      attackerDamageExpr?: string;
      attackerSkill?: number;
      attackerBonus?: number;
      attackerPenalty?: number;
      dirtyTrick?: string;
      disarmTargetItemId?: string;
      useCoreWeaknessBonus?: boolean;
      useFightingDefensively?: boolean;
      defenseMode?: string;
      useGunParry?: boolean;
      selectedGunParryWeaponId?: string;
      defenderDamageExpr?: string;
      defenderSkill?: number;
      defenderBonus?: number;
      defenderPenalty?: number;
      senderId?: string;
    }
  | {
      type: 'CLIPPY_FOCUS_ACTION';
      actionId: string;
      senderId?: string;
    }
  | {
      type: 'PLAY_SFX';
      eventId: string;
      slot: string;
      /** 可选：精确指定单条音频文件名或外链 URL（如音板精确广播） */
      file?: string;
      /** 可选：一次性广播按毫秒锚定的组合音效序列（如弹窗内投骰 0ms dice_roll -> +220ms roll_crit） */
      cues?: Array<{
        slot: string;
        delayMs?: number;
        externalOnly?: boolean;
        files?: string[];
      }>;
      toastText?: string;
      senderId?: string;
    }
  | {
      type: 'GUARD_EXEMPT_MOVE';
      tokenId: string;
      senderId?: string;
    }
  | {
      type: 'REQUEST_FEAT_PROGRESSION';
      eventId: string;
      charId: string;
      charName: string;
      requestedBy: string;
      summary: string;
      feats: FeatId[];
      featPoints: number;
      bentCoinFeatPoints: number;
      totalFeatPointsEarned: number;
      solidifiedAnomaly?: AnomalyId;
      quickReloadWeaponId?: string;
      damocles: DamoclesState;
    };
