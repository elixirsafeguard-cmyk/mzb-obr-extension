import { assessCrossFloorShot } from '../geometry/floorDistance';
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

  const crossFloor = assessCrossFloorShot({
    attackerPos: attackerGeo.position,
    targetPos: targetGeo.position,
    dpi: gridDpi,
    floorZones: sceneEnv.floorZones,
    floorLinks: sceneEnv.floorLinks,
  });

  const rawBase = analyzeTacticalRelation(attackerGeo, targetGeo, allGeos, sharedTeamFeat);

  // 跨楼层平铺地图修正：采用锚点对齐后的真实 3D 立体格距，清除画布中间跨图误扫产生的假软掩蔽与假近战关系
  let base: TacticalAnalysis = rawBase;
  if (crossFloor?.isCrossFloor) {
    const crossDist = Math.max(1, crossFloor.estimatedDistanceGrids);
    const hadFakeSoft = rawBase.softCover.hasSoftCover;
    const inMeleePenalty =
      rawBase.shootingIntoMelee.inMelee && !rawBase.shootingIntoMelee.exemptBySize;
    const hasCrossfire = Boolean(attackerGeo.profile?.feats.includes('team_coordinated_press'));
    // 若原先同时有交战与假软掩蔽且有交叉火力，原 meleeOrSoftPenalty 为 (1+1-1)=1，去假软掩蔽后交战被交叉火力抵消为 0；
    // 若无交叉火力或无交战，去假软掩蔽直接减 1。
    let softDelta = 0;
    if (hadFakeSoft) {
      softDelta = hasCrossfire && !inMeleePenalty ? 0 : 1;
    }
    const crossHighAdd = crossFloor.isHighToLow && !rawBase.highGroundAdvantage ? 1 : 0;
    const filteredRangedReasons = rawBase.rangedReasons.filter(
      (r) => !r.startsWith('软掩蔽') && !r.startsWith('抵近射击')
    );
    if (crossHighAdd > 0) {
      filteredRangedReasons.unshift('跨楼层高打低 +1 奖励骰');
    }
    base = {
      ...rawBase,
      distanceGrids: crossDist,
      distanceFeet: crossDist * 5,
      isPointBlank: false,
      flanking: { flanked: false, allyNames: [] },
      softCover: { hasSoftCover: false, ignoredByHighGround: false, blockerNames: [] },
      highGroundAdvantage: rawBase.highGroundAdvantage || crossFloor.isHighToLow,
      rangedBonus: Math.max(0, rawBase.rangedBonus - (rawBase.isPointBlank ? 1 : 0) + crossHighAdd),
      rangedPenalty: Math.max(0, rawBase.rangedPenalty - softDelta),
      rangedReasons: filteredRangedReasons,
    };
  }

  const wallCover: ReturnType<typeof evaluateWallCover> = crossFloor?.isCrossFloor
    ? {
        level: 'none',
        blockedRays: 0,
        totalRays: 4,
        ignoredLowWallReasons: [],
        reasons: [],
      }
    : evaluateWallCover(attackerGeo, targetGeo, sceneEnv.walls, gridDpi);

  const lighting = evaluateTargetLighting(
    attackerGeo,
    targetGeo,
    ambientLight,
    sceneEnv.lights,
    sceneEnv.walls,
    gridDpi,
    sceneEnv.obscurementZones,
    crossFloor?.isCrossFloor ? base.distanceGrids : undefined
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
  const invisEval = getEffectiveTargetConcealment(
    lighting.concealment,
    targetGeo.state,
    lighting.rawLight
  );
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
