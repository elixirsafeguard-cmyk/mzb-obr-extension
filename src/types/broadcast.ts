import type { AnomalyId, DiceRollResult, PhysiologicalTraumaId } from './rules';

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
}

export type BroadcastPayload =
  | { type: 'LOG'; entry: CombatLogEntry }
  | { type: 'FOCUS_TOKEN'; tokenId: string; displayName?: string }
  | { type: 'PROMPT_RED_CIRCLE'; targetTokenId: string; lockerTokenId?: string }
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
    }
  | {
      type: 'OPEN_AOO_MODAL';
      provokerId: string;
      attackerIds: string[];
      reason: string;
      senderId?: string;
    }
  | {
      type: 'OPEN_REACTION_MODAL';
      params: Record<string, string>;
      senderId?: string;
    };