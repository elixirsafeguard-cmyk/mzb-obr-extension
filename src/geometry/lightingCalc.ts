import type { ConcealmentLevel, LightTier } from '../types/rules';
import { tokenGridDistance, type TokenGeo } from './gridMath';
import type { ParsedLightSource, WallSegment } from './parasiticAdapter';
import { segmentIntersectsWall } from './raycastCover';
import { hasStatus } from '../rules/statusRules';

const LIGHT_RANK: Record<LightTier, number> = {
  dark: 0,
  dim: 1,
  normal: 2,
  bright: 3,
};

export function lightTierLabel(tier: LightTier): string {
  switch (tier) {
    case 'bright':
      return '强光';
    case 'normal':
      return '常光';
    case 'dim':
      return '昏暗';
    case 'dark':
      return '黑暗';
  }
}

export function concealmentLabel(level: ConcealmentLevel): string {
  switch (level) {
    case 'none':
      return '0% 无失手';
    case 'normal_20':
      return '20% 普通隐蔽 (01-20失手)';
    case 'total_50':
      return '50% 全隐蔽 (01-50失手)';
  }
}

function angleDiffDeg(a: number, b: number): number {
  let diff = ((a - b + 180) % 360 + 360) % 360 - 180;
  if (diff < -180) diff += 360;
  return Math.abs(diff);
}

export interface LightingEvaluation {
  rawLight: LightTier;
  effectiveLight: LightTier;
  concealment: ConcealmentLevel;
  missRatePct: 0 | 20 | 50;
  illuminatedBy: string;
  stealthBlockedByBright: boolean;
  reasons: string[];
}

export function evaluateTargetLighting(
  attacker: TokenGeo,
  target: TokenGeo,
  ambientLight: LightTier,
  lights: ParsedLightSource[],
  walls: WallSegment[],
  dpi: number
): LightingEvaluation {
  const safeDpi = Math.max(10, dpi);
  const vision = attacker.profile?.vision ?? 'normal';
  const radiusMult = vision === 'low_light' ? 2 : 1;
  const lightBlockingWalls = walls.filter((w) => w.kind === 'solid' || w.kind === 'door_closed');

  let bestLight: LightTier = ambientLight;
  let illuminatedBy = `全局底光(${lightTierLabel(ambientLight)})`;

  for (const light of lights) {
    const dx = target.position.x - light.position.x;
    const dy = target.position.y - light.position.y;
    const distGrids = Math.hypot(dx, dy) / safeDpi;

    const innerR = light.radiusGrids * radiusMult;
    const outerR = light.extendGrids * radiusMult;
    if (distGrids > outerR + 0.25) continue;

    // 锥形光源方向判定（距离极近的同格不判角度）
    if (light.shape === 'cone' && distGrids > 0.35) {
      const targetAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (angleDiffDeg(targetAngleDeg, light.directionDeg) > light.coneAngleDeg / 2 + 4) {
        continue;
      }
    }

    // 实心墙或关闭门阻断光照传播
    if (
      distGrids > 0.15 &&
      lightBlockingWalls.some((w) => segmentIntersectsWall(light.position, target.position, w))
    ) {
      continue;
    }

    let contributed: LightTier = 'dark';
    if (light.tier === 'bright') {
      contributed = distGrids <= innerR + 0.15 ? 'bright' : 'normal';
    } else if (light.tier === 'normal') {
      contributed = distGrids <= innerR + 0.15 ? 'normal' : 'dim';
    } else {
      contributed = 'dim';
    }

    if (LIGHT_RANK[contributed] > LIGHT_RANK[bestLight]) {
      bestLight = contributed;
      illuminatedBy = `${light.name}(${lightTierLabel(contributed)})`;
    }
  }

  const reasons: string[] = [`目标光照：${lightTierLabel(bestLight)}（来源：${illuminatedBy}）`];
  let effectiveLight: LightTier = bestLight;
  const distToTarget = tokenGridDistance(attacker, target);

  if (vision === 'low_light') {
    reasons.push('攻方具【昏暗视觉】：光源照射半径已 ×2 计算');
  } else if (vision === 'darkvision' && distToTarget <= 12 && effectiveLight === 'dark') {
    effectiveLight = 'normal';
    reasons.push('攻方具【黑暗视觉】且距离 ≤12 格：黑暗视同常光');
  }

  // 隐蔽失手率判定（取最高者，不叠加）
  let concealment: ConcealmentLevel = 'none';
  if (hasStatus(attacker.state, 'blinded')) {
    concealment = 'total_50';
    reasons.push('攻方【目盲】：视为对抗全隐蔽 (50% 失手率 + 盲猜格)');
  } else {
    // 1. 光照隐蔽
    if (effectiveLight === 'dark') {
      concealment = 'total_50';
      reasons.push('黑暗区域：全隐蔽 50% 失手率（需聆听标格或盲猜，禁借机）');
    } else if (effectiveLight === 'dim') {
      const hasSolidifiedOverload =
        attacker.state.anomalyId === 'overload' &&
        Boolean(attacker.profile?.feats.includes('solidified_madness'));
      if (hasSolidifiedOverload) {
        reasons.push('【固化疯狂·过载】：无视昏暗 20% 失手率');
      } else {
        concealment = 'normal_20';
        reasons.push('昏暗区域：普通隐蔽 20% 失手率 (01–20)');
      }
    }

    // 2. 目标光学隐形与控制破除规则（规则书 p.29）
    if (hasStatus(target.state, 'invisible')) {
      const brokenByControl =
        hasStatus(target.state, 'entangled') ||
        hasStatus(target.state, 'prone') ||
        hasStatus(target.state, 'blinded') ||
        hasStatus(target.state, 'dazed') ||
        hasStatus(target.state, 'grappled') ||
        hasStatus(target.state, 'pinned');
      const brokenByStrongLight =
        bestLight === 'bright' || (target.state.extraBadges ?? []).includes('lit');

      if (brokenByControl || brokenByStrongLight) {
        reasons.push('目标【隐形】已被强光直射或倒地/控制状态破除，隐形 50% 失手归零');
      } else {
        concealment = 'total_50';
        reasons.push('目标【隐形】：全隐蔽 50% 失手率（01–50）');
      }
    }
  }

  const missRatePct: 0 | 20 | 50 =
    concealment === 'total_50' ? 50 : concealment === 'normal_20' ? 20 : 0;

  return {
    rawLight: bestLight,
    effectiveLight,
    concealment,
    missRatePct,
    illuminatedBy,
    stealthBlockedByBright: bestLight === 'bright',
    reasons,
  };
}