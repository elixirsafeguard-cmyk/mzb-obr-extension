import type { ConcealmentLevel, LightTier } from '../types/rules';
import { tokenGridDistance, type TokenGeo, type WorldPoint } from './gridMath';
import type { ObscurementZone, ParsedLightSource, WallSegment } from './parasiticAdapter';
import { segmentIntersectsWall } from './raycastCover';
import { hasStatus } from '../rules/statusRules';
import { getActiveHeadNvg } from '../rules/equipmentRules';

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

export interface PointLightResult {
  tier: LightTier;
  illuminatedBy: string;
}

/** 计算指定地图坐标在公共光源与墙体阻断下的客观光照等级 */
export function computePointObjectiveLight(
  point: WorldPoint,
  ambientLight: LightTier,
  lights: ParsedLightSource[],
  walls: WallSegment[],
  dpi: number,
  radiusMult = 1
): PointLightResult {
  const safeDpi = Math.max(10, dpi);
  const lightBlockingWalls = walls.filter((w) => w.kind === 'solid' || w.kind === 'door_closed');

  let bestLight: LightTier = ambientLight;
  let illuminatedBy = `全局底光(${lightTierLabel(ambientLight)})`;

  for (const light of lights) {
    const dx = point.x - light.position.x;
    const dy = point.y - light.position.y;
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
      lightBlockingWalls.some((w) => segmentIntersectsWall(light.position, point, w))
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

  return { tier: bestLight, illuminatedBy };
}

export interface NvgOverloadCheck {
  hasActiveNvg: boolean;
  overloaded: boolean;
  triggerSource?: string;
  warningText?: string;
}

/** 检测佩戴并开启夜视仪的角色是否触发强光过载（强光区 / 强光手电直射 / 自身开可见灯） */
export function evaluateSelfNvgOverload(
  actor: Pick<TokenGeo, 'position' | 'profile'>,
  ambientLight: LightTier,
  lights: ParsedLightSource[],
  walls: WallSegment[],
  dpi: number
): NvgOverloadCheck {
  const activeNvg = getActiveHeadNvg(actor.profile);
  if (!activeNvg) {
    return { hasActiveNvg: false, overloaded: false };
  }

  // 1. 自身同时点亮了任意可见光源（手电/打火机/头灯等）
  const ownLitLight = (actor.profile?.inventory ?? []).find((x) => Boolean(x.lightSpec?.lit));
  if (ownLitLight) {
    const src = `自身点亮了【${ownLitLight.name}】`;
    return {
      hasActiveNvg: true,
      overloaded: true,
      triggerSource: src,
      warningText: `【夜视仪强光过载】${src}！请过 CON/DEX 检定，失败陷入 1 轮【目盲】（自由动作关闭夜视仪恢复）`,
    };
  }

  // 2. 所在格处于强光区域或被强光手电/照明弹/探照灯直射
  const selfObj = computePointObjectiveLight(actor.position, ambientLight, lights, walls, dpi, 1);
  if (selfObj.tier === 'bright') {
    return {
      hasActiveNvg: true,
      overloaded: true,
      triggerSource: selfObj.illuminatedBy,
      warningText: `【夜视仪强光过载】遭受强光直射（${selfObj.illuminatedBy}）！请过 CON/DEX 检定，失败陷入 1 轮【目盲】（自由动作关闭夜视仪恢复）`,
    };
  }

  return { hasActiveNvg: true, overloaded: false };
}

export interface LightingEvaluation {
  rawLight: LightTier;
  effectiveLight: LightTier;
  concealment: ConcealmentLevel;
  missRatePct: 0 | 20 | 50;
  illuminatedBy: string;
  stealthBlockedByBright: boolean;
  nvgOverloadWarning?: string;
  reasons: string[];
}

export function evaluateTargetLighting(
  attacker: TokenGeo,
  target: TokenGeo,
  ambientLight: LightTier,
  lights: ParsedLightSource[],
  walls: WallSegment[],
  dpi: number,
  obscurementZones: ObscurementZone[] = [],
  distanceGridsOverride?: number
): LightingEvaluation {
  const vision = attacker.profile?.vision ?? 'normal';
  const radiusMult = vision === 'low_light' ? 2 : 1;

  const { tier: bestLight, illuminatedBy } = computePointObjectiveLight(
    target.position,
    ambientLight,
    lights,
    walls,
    dpi,
    radiusMult
  );

  const reasons: string[] = [`目标光照：${lightTierLabel(bestLight)}（来源：${illuminatedBy}）`];
  let effectiveLight: LightTier = bestLight;
  const distToTarget =
    typeof distanceGridsOverride === 'number' && distanceGridsOverride > 0
      ? distanceGridsOverride
      : tokenGridDistance(attacker, target);

  // 检查攻方头戴夜视仪（NVG）及其强光过载
  const activeNvg = getActiveHeadNvg(attacker.profile);
  const nvgCheck = evaluateSelfNvgOverload(attacker, ambientLight, lights, walls, dpi);
  const nvgOverloadWarning = nvgCheck.overloaded ? nvgCheck.warningText : undefined;

  if (vision === 'low_light') {
    reasons.push('攻方具【昏暗视觉】：光源照射半径已 ×2 计算');
  } else if (vision === 'darkvision' && distToTarget <= 12 && effectiveLight === 'dark') {
    effectiveLight = 'normal';
    reasons.push('攻方具【黑暗视觉】且距离 ≤12 格：黑暗视同常光');
  }

  if (activeNvg) {
    if (nvgCheck.overloaded && nvgCheck.warningText) {
      reasons.push(nvgCheck.warningText);
    } else if (
      distToTarget <= activeNvg.effectiveRangeGrids &&
      (effectiveLight === 'dark' || effectiveLight === 'dim')
    ) {
      effectiveLight = 'normal';
      reasons.push(
        `攻方开启【${activeNvg.item.name}${activeNvg.spec.irBoost ? '+IR补光' : ''}】且距离 ≤${activeNvg.effectiveRangeGrids} 格：黑暗/昏暗视同常光（不破隐形）`
      );
    }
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

    // 3. 蒸汽 / 浓烟 / 干粉视觉遮蔽区（目标位于区域内提供 20% 普通隐蔽或 50% 重烟全隐蔽）
    if (obscurementZones.length > 0) {
      const hitZone = obscurementZones.find(
        (z) =>
          target.position.x >= z.minX &&
          target.position.x <= z.maxX &&
          target.position.y >= z.minY &&
          target.position.y <= z.maxY
      );
      if (hitZone) {
        if (hitZone.concealment === 'total_50') {
          concealment = 'total_50';
          reasons.push(`目标处于【${hitZone.name}】：重度烟雾全隐蔽 50% 失手率 (01–50)`);
        } else if (concealment === 'none') {
          concealment = 'normal_20';
          reasons.push(`目标处于【${hitZone.name}】：蒸汽/烟雾普通隐蔽 20% 失手率 (01–20)`);
        }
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
    nvgOverloadWarning,
    reasons,
  };
}
