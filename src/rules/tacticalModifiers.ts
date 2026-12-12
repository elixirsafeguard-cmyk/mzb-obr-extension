import { analyzeTacticalRelation, type TacticalAnalysis, type TokenGeo } from '../geometry/gridMath';
import type { ParsedSceneEnvironment } from '../geometry/parasiticAdapter';
import { COVER_RANK, coverLevelLabel, evaluateWallCover } from '../geometry/raycastCover';
import { evaluateTargetLighting } from '../geometry/lightingCalc';
import { getEffectiveTargetConcealment } from './monsterAbilities';
import type { ConcealmentLevel, CoverLevel, LightTier } from '../types/rules';

export interface UnifiedTacticalResult {
  base: TacticalAnalysis;
  wallCover: ReturnType<typeof evaluateWallCover>;
  lighting: ReturnType<typeof evaluateTargetLighting>;
  effectiveCover: CoverLevel;
  effectiveConcealment: ConcealmentLevel;
  finalMeleeBonus: number;
  finalMeleePenalty: number;
  finalRangedBonus: number;
  finalRangedPenalty: number;
  meleeNotes: string[];
  rangedNotes: string[];
}

export function computeUnifiedTacticalModifiers(params: {
  attackerGeo: TokenGeo;
  targetGeo: TokenGeo;
  allGeos: TokenGeo[];
  sceneEnv: ParsedSceneEnvironment;
  ambientLight: LightTier;
  gridDpi: number;
  sharedTeamFeat: boolean;
  coverOverride?: 'auto' | CoverLevel;
  concealOverride?: 'auto' | ConcealmentLevel;
}): UnifiedTacticalResult {
  const {
    attackerGeo,
    targetGeo,
    allGeos,
    sceneEnv,
    ambientLight,
    gridDpi,
    sharedTeamFeat,
    coverOverride = 'auto',
    concealOverride = 'auto',
  } = params;

  const base = analyzeTacticalRelation(attackerGeo, targetGeo, allGeos, sharedTeamFeat);
  const wallCover = evaluateWallCover(attackerGeo, targetGeo, sceneEnv.walls, gridDpi);
  const lighting = evaluateTargetLighting(
    attackerGeo,
    targetGeo,
    ambientLight,
    sceneEnv.lights,
    sceneEnv.walls,
    gridDpi,
    sceneEnv.obscurementZones
  );

  const baseRangedWithoutSoft = Math.max(
    0,
    base.rangedPenalty - (base.softCover.hasSoftCover ? 1 : 0)
  );
  const autoCoverLevel: CoverLevel =
    COVER_RANK[wallCover.level] >= (base.softCover.hasSoftCover ? COVER_RANK.soft : COVER_RANK.none)
      ? wallCover.level
      : 'soft';

  const effectiveCover: CoverLevel = coverOverride === 'auto' ? autoCoverLevel : coverOverride;
  const invisEval = getEffectiveTargetConcealment(lighting.concealment, targetGeo.state);
  const effectiveConcealment: ConcealmentLevel =
    concealOverride === 'auto' ? invisEval.concealment : concealOverride;

  const coverPenalty =
    effectiveCover === 'improved' || effectiveCover === 'total'
      ? 2
      : effectiveCover === 'normal' || effectiveCover === 'soft'
      ? 1
      : 0;

  const meleeWallPenalty =
    base.distanceGrids <= 1 && (effectiveCover === 'normal' || effectiveCover === 'improved')
      ? 1
      : 0;

  const aidedBonus = attackerGeo.state.aidedAttackBonus ? 1 : 0;

  const finalMeleeBonus = base.meleeBonus + aidedBonus;
  const finalMeleePenalty = base.meleePenalty + meleeWallPenalty;
  const finalRangedBonus = base.rangedBonus + aidedBonus;
  const finalRangedPenalty = baseRangedWithoutSoft + coverPenalty;

  const meleeNotes = [...base.meleeReasons];
  if (aidedBonus > 0) {
    meleeNotes.push('同伴援助攻击 +1 奖励骰');
  }
  if (meleeWallPenalty > 0) {
    meleeNotes.push(`隔矮墙/墙角近战 +${meleeWallPenalty} 惩罚骰`);
  }

  if (invisEval.invisibleActive && concealOverride === 'auto') {
    meleeNotes.push('目标虚化/隐形(50%失手)');
  } else if (invisEval.invisibleBypassedReason && concealOverride === 'auto') {
    meleeNotes.push(invisEval.invisibleBypassedReason);
  }

  const rangedNotes = base.rangedReasons.filter((r) => !r.startsWith('软掩蔽'));
  if (aidedBonus > 0) {
    rangedNotes.push('同伴援助攻击 +1 奖励骰');
  }
  if (effectiveCover !== 'none') {
    rangedNotes.push(
      `${coverOverride !== 'auto' ? '[手动]' : ''}${coverLevelLabel(effectiveCover)}`
    );
  }
  if (wallCover.ignoredLowWallReasons.length > 0 && coverOverride === 'auto') {
    rangedNotes.push(wallCover.ignoredLowWallReasons.join('；'));
  }
  if (invisEval.invisibleBypassedReason && concealOverride === 'auto') {
    rangedNotes.push(invisEval.invisibleBypassedReason);
  }
  if (effectiveConcealment !== 'none') {
    rangedNotes.push(
      `${concealOverride !== 'auto' ? '[手动]' : ''}${
        effectiveConcealment === 'total_50'
          ? invisEval.invisibleActive
            ? '虚化/全隐蔽50%失手'
            : '全隐蔽50%失手'
          : '普通隐蔽20%失手'
      }`
    );
  }

  return {
    base,
    wallCover,
    lighting,
    effectiveCover,
    effectiveConcealment,
    finalMeleeBonus,
    finalMeleePenalty,
    finalRangedBonus,
    finalRangedPenalty,
    meleeNotes,
    rangedNotes,
  };
}
