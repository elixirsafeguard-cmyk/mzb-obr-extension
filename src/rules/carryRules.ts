import type { SuccessLevel } from '../types/rules';
import type { TokenCombatMetadata } from '../types/metadata';
import type { WorldPoint } from '../geometry/gridMath';
import { hasStatus } from './statusRules';

export type CarryMode = 'carry' | 'drag';
export type CarryDifficulty = 'auto' | 'regular' | 'hard' | 'extreme';

export interface CarryPlan {
  mode: CarryMode;
  difficulty: CarryDifficulty;
  difficultyLabel: string;
  rescuerStr: number;
  targetSiz: number;
  summary: string;
}

export function evaluateCarryDifficulty(
  rescuerStr: number,
  targetSiz: number,
  mode: CarryMode
): CarryPlan {
  const safeStr = Math.max(1, Math.round(rescuerStr));
  const safeSiz = Math.max(1, Math.round(targetSiz));

  if (mode === 'drag') {
    if (safeStr >= safeSiz) {
      return {
        mode,
        difficulty: 'auto',
        difficultyLabel: '免检定',
        rescuerStr: safeStr,
        targetSiz: safeSiz,
        summary: `STR ${safeStr} ≥ 目标 SIZ ${safeSiz}：免检定直接拖行`,
      };
    }
    if (safeStr >= Math.floor(safeSiz / 2)) {
      return {
        mode,
        difficulty: 'regular',
        difficultyLabel: '常规 STR',
        rescuerStr: safeStr,
        targetSiz: safeSiz,
        summary: `STR ${safeStr} vs SIZ ${safeSiz}：常规 STR 检定拖行`,
      };
    }
    return {
      mode,
      difficulty: 'hard',
      difficultyLabel: '困难 STR',
      rescuerStr: safeStr,
      targetSiz: safeSiz,
      summary: `STR ${safeStr} < 目标 SIZ/2 (${Math.floor(safeSiz / 2)})：困难 STR 检定拖行`,
    };
  }

  if (safeStr >= safeSiz + 15) {
    return {
      mode,
      difficulty: 'auto',
      difficultyLabel: '免检定',
      rescuerStr: safeStr,
      targetSiz: safeSiz,
      summary: `STR ${safeStr} ≥ SIZ+15 (${safeSiz + 15})：免检定直接抱起/扛起`,
    };
  }
  if (safeStr >= safeSiz - 10) {
    return {
      mode,
      difficulty: 'regular',
      difficultyLabel: '常规 STR',
      rescuerStr: safeStr,
      targetSiz: safeSiz,
      summary: `STR ${safeStr} vs SIZ ${safeSiz}：常规 STR 检定抱起`,
    };
  }
  if (safeStr >= safeSiz - 25) {
    return {
      mode,
      difficulty: 'hard',
      difficultyLabel: '困难 STR',
      rescuerStr: safeStr,
      targetSiz: safeSiz,
      summary: `STR ${safeStr} 低于 SIZ ${safeSiz} 超过 10 点：困难 STR 检定抱起`,
    };
  }
  return {
    mode,
    difficulty: 'extreme',
    difficultyLabel: '极难 STR',
    rescuerStr: safeStr,
    targetSiz: safeSiz,
    summary: `STR ${safeStr} 远低于 SIZ ${safeSiz}：极难 STR 检定抱起（建议改用移动动作拖行）`,
  };
}

export function isCarryCheckPassed(
  level: SuccessLevel,
  difficulty: CarryDifficulty
): boolean {
  if (difficulty === 'auto') return true;
  if (difficulty === 'regular') {
    return level === 'critical' || level === 'extreme' || level === 'hard' || level === 'regular';
  }
  if (difficulty === 'hard') {
    return level === 'critical' || level === 'extreme' || level === 'hard';
  }
  return level === 'critical' || level === 'extreme';
}

export function isEligibleCarryTarget(state: TokenCombatMetadata): boolean {
  if (state.carriedByTokenId) return false;
  return (
    state.hp <= 0 ||
    hasStatus(state, 'dying') ||
    hasStatus(state, 'helpless') ||
    hasStatus(state, 'paralyzed') ||
    hasStatus(state, 'prone')
  );
}

export function computeCarriedTokenPosition(
  carrierPos: WorldPoint,
  dpi: number,
  mode: CarryMode
): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  if (mode === 'drag') {
    return {
      x: carrierPos.x,
      y: carrierPos.y + safeDpi * 0.42,
    };
  }
  return {
    x: carrierPos.x + safeDpi * 0.26,
    y: carrierPos.y - safeDpi * 0.24,
  };
}

export function computeDropAllyPosition(
  carrierPos: WorldPoint,
  dpi: number
): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  const gx = Math.floor(carrierPos.x / safeDpi);
  const gy = Math.floor(carrierPos.y / safeDpi);
  return {
    x: (gx + 1.5) * safeDpi,
    y: (gy + 0.5) * safeDpi,
  };
}
