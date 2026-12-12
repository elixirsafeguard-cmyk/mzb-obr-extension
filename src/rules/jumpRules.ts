import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import { getMovRuler } from './constants';
import { hasStatus } from './statusRules';
import type { GridCell, WorldPoint } from '../geometry/gridMath';
import type { WallSegment } from '../geometry/parasiticAdapter';
import { segmentIntersectsWall } from '../geometry/raycastCover';

export interface JumpProfile {
  /** 是否允许起跳（俯卧/被擒抱/被压制/瘫痪/无助/纠缠等禁止） */
  canJump: boolean;
  disabledReason?: string;
  /** 无需掷骰即可稳稳落地的安全跳距（格） */
  safeGrids: number;
  /** 需要过 CoC【跳跃】检定的极限飞跃距（格） */
  maxGrids: number;
  /** 角色跳跃技能值（默认 CoC 7e 基础值 20） */
  jumpSkill: number;
  /** 是否习得【跑酷大师】专长 */
  hasParkour: boolean;
  /** 跳跃检定自动奖励骰 */
  bonusDice: number;
  /** 跳跃检定自动惩罚骰 */
  penaltyDice: number;
  /** 修正来源说明 */
  modNotes: string[];
}

export interface JumpLandingEvaluation {
  valid: boolean;
  blockedReason?: string;
  /** 起跳格到落点格的切比雪夫格距 */
  distanceGrids: number;
  /** 是否需要掷 CoC 跳跃检定 */
  requiresCheck: boolean;
  /** 跳跃检定需要的额外难度惩骰（超安全距 2+ 格时 +1 惩） */
  extraDistancePenalty: number;
  /** 最终净奖/惩骰（>0 为奖骰，<0 为惩骰） */
  netDice: number;
  bonusDice: number;
  penaltyDice: number;
  modNotes: string[];
  /** 是否越过了矮墙或窗框（跳过中间障碍） */
  vaultedLowObstacle: boolean;
  /** 检定失败时的中途迫降格（起点与目标之间向下取整约一半距离） */
  failLandingAnchor: GridCell;
}

/** 根据角色属性、专长与当前状态推导 BG3 风格跳跃能力面板 */
export function computeJumpProfile(
  profile: CharacterProfile | undefined,
  state: TokenCombatMetadata
): JumpProfile {
  const hasParkour = Boolean(profile?.feats.includes('parkour_vault'));
  const jumpSkill = Math.max(1, profile?.skills.jump ?? 20);
  const str = profile?.stats.str ?? 50;
  const mov = profile?.stats.mov ?? 8;
  const ruler = getMovRuler(mov);

  if (hasStatus(state, 'helpless') || hasStatus(state, 'paralyzed') || hasStatus(state, 'pinned')) {
    return {
      canJump: false,
      disabledReason: '当前处于无助/麻痹/压制态，无法起跳',
      safeGrids: 0,
      maxGrids: 0,
      jumpSkill,
      hasParkour,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: [],
    };
  }
  if (hasStatus(state, 'grappled')) {
    return {
      canJump: false,
      disabledReason: '被擒抱中无法起跳，请先挣脱擒抱',
      safeGrids: 0,
      maxGrids: 0,
      jumpSkill,
      hasParkour,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: [],
    };
  }
  if (hasStatus(state, 'prone')) {
    return {
      canJump: false,
      disabledReason: '俯卧状态无法直接起跳，请先起身',
      safeGrids: 0,
      maxGrids: 0,
      jumpSkill,
      hasParkour,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: [],
    };
  }
  if (hasStatus(state, 'entangled')) {
    return {
      canJump: false,
      disabledReason: '被纠缠束缚中，无法起跳',
      safeGrids: 0,
      maxGrids: 0,
      jumpSkill,
      hasParkour,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: [],
    };
  }
  if (state.turn.fiveFootStepUsed) {
    return {
      canJump: false,
      disabledReason: '本轮已执行 5 尺快步，不可再跳跃/距离移动',
      safeGrids: 0,
      maxGrids: 0,
      jumpSkill,
      hasParkour,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: [],
    };
  }

  // 安全立定/短助跑跳距（免检定，按力量档位翻倍）：STR < 60 => 2格(10尺)，STR 60~94 => 4格(20尺)，STR 95+ => 6格(30尺)；跑酷 +1 格
  let safeGrids = str >= 95 ? 6 : str >= 60 ? 4 : 2;
  if (hasParkour) safeGrids += 1;

  // 极限飞跃距（需过跳跃检定）：在翻倍安全跳距基础上按跳跃技能延伸（不被小 MOV 砍断安全跳距）
  const skillExtra = jumpSkill >= 75 ? 3 : jumpSkill >= 45 ? 2 : 1;
  let maxGrids = Math.max(Math.min(Math.max(4, ruler.full), safeGrids + skillExtra), safeGrids + skillExtra);

  // 携行队友或严重疲劳时缩短跳距
  if (state.carryingAlly?.targetTokenId) {
    safeGrids = Math.max(1, safeGrids - 1);
    maxGrids = Math.max(safeGrids, maxGrids - 1);
  }
  if (hasStatus(state, 'exhausted')) {
    safeGrids = Math.min(safeGrids, 2);
    maxGrids = Math.min(maxGrids, 3);
  }

  let bonusDice = 0;
  let penaltyDice = 0;
  const modNotes: string[] = [];
  if (hasParkour) {
    bonusDice += 1;
    modNotes.push('翻越跑酷(+1 奖励骰，安全距+1格)');
  }
  if (state.carryingAlly?.targetTokenId) {
    penaltyDice += 1;
    modNotes.push('携行队友(+1 惩罚骰)');
  }
  if (hasStatus(state, 'fatigued') || hasStatus(state, 'exhausted')) {
    penaltyDice += 1;
    modNotes.push(hasStatus(state, 'exhausted') ? '力竭(+1 惩罚骰)' : '疲乏(+1 惩罚骰)');
  }
  if (hasStatus(state, 'shaken') || hasStatus(state, 'frightened') || hasStatus(state, 'panicked')) {
    penaltyDice += 1;
    modNotes.push('战栗/恐惧(+1 惩罚骰)');
  }
  if (hasStatus(state, 'sickened') || hasStatus(state, 'nauseated')) {
    penaltyDice += 1;
    modNotes.push('反胃/恶心(+1 惩罚骰)');
  }
  if (hasStatus(state, 'blinded')) {
    penaltyDice += 2;
    modNotes.push('目盲(+2 惩罚骰)');
  }

  return {
    canJump: true,
    safeGrids,
    maxGrids: Math.max(safeGrids, maxGrids),
    jumpSkill,
    hasParkour,
    bonusDice,
    penaltyDice,
    modNotes,
  };
}

/** 评估目标落点是否合法、是否被实体全墙阻断以及所需检定修正 */
export function evaluateJumpLanding(params: {
  startAnchor: GridCell;
  targetAnchor: GridCell;
  startCenter: WorldPoint;
  targetCenter: WorldPoint;
  jumpProfile: JumpProfile;
  walls: WallSegment[];
  occupiedCellKeys: Set<string>;
  moverSpan: number;
}): JumpLandingEvaluation {
  const {
    startAnchor,
    targetAnchor,
    startCenter,
    targetCenter,
    jumpProfile,
    walls,
    occupiedCellKeys,
    moverSpan,
  } = params;

  const dist = Math.max(
    Math.abs(targetAnchor.x - startAnchor.x),
    Math.abs(targetAnchor.y - startAnchor.y)
  );

  // 计算失败中途迫降格
  const failAnchor: GridCell =
    dist <= 1
      ? startAnchor
      : {
          x: startAnchor.x + Math.round((targetAnchor.x - startAnchor.x) * 0.5),
          y: startAnchor.y + Math.round((targetAnchor.y - startAnchor.y) * 0.5),
        };

  if (!jumpProfile.canJump) {
    return {
      valid: false,
      blockedReason: jumpProfile.disabledReason ?? '当前无法起跳',
      distanceGrids: dist,
      requiresCheck: false,
      extraDistancePenalty: 0,
      netDice: 0,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: jumpProfile.modNotes,
      vaultedLowObstacle: false,
      failLandingAnchor: failAnchor,
    };
  }

  if (dist < 1) {
    return {
      valid: false,
      blockedReason: '请选择至少 1 格以外的落点',
      distanceGrids: 0,
      requiresCheck: false,
      extraDistancePenalty: 0,
      netDice: 0,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: jumpProfile.modNotes,
      vaultedLowObstacle: false,
      failLandingAnchor: startAnchor,
    };
  }

  if (dist > jumpProfile.maxGrids) {
    return {
      valid: false,
      blockedReason: `超出极限跳距（最远 ${jumpProfile.maxGrids} 格，当前 ${dist} 格）`,
      distanceGrids: dist,
      requiresCheck: true,
      extraDistancePenalty: 1,
      netDice: 0,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: jumpProfile.modNotes,
      vaultedLowObstacle: false,
      failLandingAnchor: failAnchor,
    };
  }

  // 检查落点是否被其他单位占据
  const size = Math.max(1, Math.round(moverSpan));
  for (let dx = 0; dx < size; dx += 1) {
    for (let dy = 0; dy < size; dy += 1) {
      if (occupiedCellKeys.has(`${targetAnchor.x + dx},${targetAnchor.y + dy}`)) {
        return {
          valid: false,
          blockedReason: '落点格已被其他单位占据',
          distanceGrids: dist,
          requiresCheck: dist > jumpProfile.safeGrids,
          extraDistancePenalty: 0,
          netDice: 0,
          bonusDice: 0,
          penaltyDice: 0,
          modNotes: jumpProfile.modNotes,
          vaultedLowObstacle: false,
          failLandingAnchor: failAnchor,
        };
      }
    }
  }

  // 墙体穿越检测：实墙/关着的门/玻璃窗不可直接飞穿；矮墙/低栏杆允许飞跃越过！
  let vaultedLowObstacle = false;
  for (const w of walls) {
    if (!segmentIntersectsWall(startCenter, targetCenter, w)) continue;
    if (w.kind === 'low_wall') {
      vaultedLowObstacle = true;
      continue;
    }
    if (w.kind === 'door_open') continue;
    return {
      valid: false,
      blockedReason:
        w.kind === 'door_closed'
          ? '路径被紧闭房门阻挡，无法飞跃'
          : w.kind === 'glass_window'
          ? '路径被完整玻璃窗阻挡'
          : '路径被实体高墙阻挡，无法飞跃',
      distanceGrids: dist,
      requiresCheck: dist > jumpProfile.safeGrids,
      extraDistancePenalty: 0,
      netDice: 0,
      bonusDice: 0,
      penaltyDice: 0,
      modNotes: jumpProfile.modNotes,
      vaultedLowObstacle: false,
      failLandingAnchor: failAnchor,
    };
  }

  const requiresCheck = dist > jumpProfile.safeGrids;
  const extraDistancePenalty = dist > jumpProfile.safeGrids + 1 ? 1 : 0;
  const modNotes = [...jumpProfile.modNotes];
  if (extraDistancePenalty > 0) {
    modNotes.push('远距极限飞跃(+1 惩罚骰)');
  }
  const rawNet = jumpProfile.bonusDice - (jumpProfile.penaltyDice + extraDistancePenalty);
  const netDice = Math.max(-2, Math.min(2, rawNet));

  return {
    valid: true,
    distanceGrids: dist,
    requiresCheck,
    extraDistancePenalty,
    netDice,
    bonusDice: netDice > 0 ? netDice : 0,
    penaltyDice: netDice < 0 ? -netDice : 0,
    modNotes,
    vaultedLowObstacle,
    failLandingAnchor: failAnchor,
  };
}

/** 生成 BG3 风格起跳抛物线视觉采样点（在屏幕上方弓起一道优雅弧线） */
export function sampleJumpArcPoints(
  start: WorldPoint,
  end: WorldPoint,
  dpi: number,
  segments = 16
): WorldPoint[] {
  const safeDpi = Math.max(10, dpi);
  const distPx = Math.hypot(end.x - start.x, end.y - start.y);
  // 抛物线顶点相对连线中点向上抬升（像素）
  const arcHeight = Math.max(safeDpi * 0.45, Math.min(safeDpi * 1.45, distPx * 0.32));
  const pts: WorldPoint[] = [];
  const count = Math.max(4, segments);
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const x = start.x + (end.x - start.x) * t;
    const linearY = start.y + (end.y - start.y) * t;
    const lift = 4 * t * (1 - t) * arcHeight;
    pts.push({ x, y: linearY - lift });
  }
  return pts;
}
