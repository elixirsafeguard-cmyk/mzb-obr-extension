import type { CharacterProfile, RoomRosterMetadata, TokenCombatMetadata } from '../types/metadata';
import type { TrackedToken } from '../store/useExtensionStore';
import { hasStatus } from '../rules/statusRules';

export interface GridCell {
  x: number;
  y: number;
}

export interface WorldPoint {
  x: number;
  y: number;
}

export interface TokenGeo {
  id: string;
  name: string;
  position: WorldPoint;
  gx: number;
  gy: number;
  /** 规则体型（1=中型, 2=大型2x2, 3=巨型3x3），决定触及与体型差豁免 */
  sizeGrids: number;
  /** 画布实际占地跨度（单位：格），自动兼容高密网格或缩放后的棋子 */
  visualSpanGrids: number;
  faction: 'pc' | 'enemy' | 'neutral';
  state: TokenCombatMetadata;
  profile?: CharacterProfile;
  cells: GridCell[];
}

const EPS = 1e-6;

export function worldToCell(pt: WorldPoint, dpi: number): GridCell {
  const safeDpi = Math.max(10, dpi);
  return {
    x: Math.floor(pt.x / safeDpi),
    y: Math.floor(pt.y / safeDpi),
  };
}

export function cellToWorldCenter(cell: GridCell, dpi: number): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  return {
    x: (cell.x + 0.5) * safeDpi,
    y: (cell.y + 0.5) * safeDpi,
  };
}

export function tokenCenterForAnchorCell(
  anchor: GridCell,
  sizeGrids: number,
  dpi: number
): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  return {
    x: (anchor.x + sizeGrids / 2) * safeDpi,
    y: (anchor.y + sizeGrids / 2) * safeDpi,
  };
}

export function getOccupiedCells(pos: WorldPoint, spanGrids: number, dpi: number): GridCell[] {
  const safeDpi = Math.max(10, dpi);
  const size = Math.max(1, Math.round(spanGrids));
  const minX = Math.round(pos.x / safeDpi - size / 2);
  const minY = Math.round(pos.y / safeDpi - size / 2);
  const cells: GridCell[] = [];
  for (let dx = 0; dx < size; dx += 1) {
    for (let dy = 0; dy < size; dy += 1) {
      cells.push({ x: minX + dx, y: minY + dy });
    }
  }
  return cells;
}

export function buildTokenGeoList(
  sceneTokens: Record<string, TrackedToken>,
  roster: RoomRosterMetadata,
  dpi: number
): TokenGeo[] {
  const safeDpi = Math.max(10, dpi);
  return Object.values(sceneTokens).map((t) => {
    const profile = roster.characters[t.state.charId];
    const sizeGrids = profile?.sizeGrids ?? 1;
    const visualSpanGrids = Math.max(sizeGrids, (t.worldSize || safeDpi) / safeDpi);
    return {
      id: t.id,
      name: t.state.customName ?? profile?.name ?? t.name,
      position: t.position,
      gx: t.position.x / safeDpi,
      gy: t.position.y / safeDpi,
      sizeGrids,
      visualSpanGrids,
      faction: t.state.faction,
      state: t.state,
      profile,
      cells: getOccupiedCells(t.position, visualSpanGrids, safeDpi),
    };
  });
}

export function cellChebyshevDist(a: GridCell, b: GridCell): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function tokenGridDistance(a: TokenGeo, b: TokenGeo): number {
  const gapX = Math.max(0, Math.abs(a.gx - b.gx) - (a.visualSpanGrids + b.visualSpanGrids) / 2);
  const gapY = Math.max(0, Math.abs(a.gy - b.gy) - (a.visualSpanGrids + b.visualSpanGrids) / 2);
  const edgeGap = Math.max(gapX, gapY);
  if (edgeGap <= 0.45) return 1;
  return Math.max(2, Math.round(edgeGap) + 1);
}

export function isConsciousForTactics(state: TokenCombatMetadata): boolean {
  if (state.hp <= 0 || (state.extraBadges ?? []).includes('dead')) {
    return false;
  }
  return !(
    hasStatus(state, 'dying') ||
    hasStatus(state, 'paralyzed') ||
    hasStatus(state, 'helpless') ||
    hasStatus(state, 'dazed') ||
    hasStatus(state, 'cowering') ||
    hasStatus(state, 'pinned') ||
    hasStatus(state, 'fascinated')
  );
}

const NO_AOO_ANIMATED_PROP_RE = /玩具车|烧烤架|炭炉|BBQ|书包|背包|割草机|除草机/i;

export function getThreatRange(token: TokenGeo): { min: number; max: number; active: boolean } {
  if (
    !isConsciousForTactics(token.state) ||
    hasStatus(token.state, 'blinded') ||
    Boolean(token.state.noAoO) ||
    Boolean(token.state.hiddenFromPlayers)
  ) {
    return { min: 0, max: 0, active: false };
  }
  const propLabel = `${token.name} ${token.profile?.name ?? ''} ${token.profile?.skinKey ?? ''}`;
  if (token.faction === 'enemy' && NO_AOO_ANIMATED_PROP_RE.test(propLabel)) {
    return { min: 0, max: 0, active: false };
  }
  if (token.sizeGrids >= 2) {
    return { min: 1, max: 2, active: true };
  }
  const hasReach = Boolean(token.profile?.weapons.some((w) => w.category === 'melee_reach' && w.baseRangeGrids >= 2));
  const hasShortMelee = Boolean(
    token.profile?.weapons.some(
      (w) => w.category === 'melee_blunt' || w.category === 'melee_blade' || w.category === 'unarmed'
    )
  );
  if (hasReach && !hasShortMelee) {
    return { min: 2, max: 2, active: true };
  }
  if (hasReach && hasShortMelee) {
    return { min: 1, max: 2, active: true };
  }
  return { min: 1, max: 1, active: true };
}

export function doesThreatenCell(threatener: TokenGeo, cell: GridCell): boolean {
  const tr = getThreatRange(threatener);
  if (!tr.active) return false;
  let minD = Infinity;
  for (const tc of threatener.cells) {
    const d = cellChebyshevDist(tc, cell);
    if (d < minD) minD = d;
  }
  return minD >= tr.min && minD <= tr.max;
}

export function doesThreatenToken(threatener: TokenGeo, target: TokenGeo): boolean {
  const tr = getThreatRange(threatener);
  if (!tr.active) return false;
  const dist = tokenGridDistance(threatener, target);
  return dist >= tr.min && dist <= tr.max;
}

function clipSegmentToBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): { t0: number; t1: number } | null {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;

  const checks: ReadonlyArray<readonly [number, number]> = [
    [-dx, ax - minX],
    [dx, maxX - ax],
    [-dy, ay - minY],
    [dy, maxY - ay],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) < EPS) {
      if (q < -EPS) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1 + EPS) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0 - EPS) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  if (t1 - t0 <= EPS) return null;

  const tm = (t0 + t1) / 2;
  const mx = ax + dx * tm;
  const my = ay + dy * tm;
  if (mx <= minX + EPS || mx >= maxX - EPS || my <= minY + EPS || my >= maxY - EPS) {
    return null;
  }
  return { t0, t1 };
}

function lineCrossesOppositeSidesOfBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): boolean {
  const clip = clipSegmentToBox(ax, ay, bx, by, minX, minY, maxX, maxY);
  if (!clip) return false;

  const ex = ax + (bx - ax) * clip.t0;
  const ey = ay + (by - ay) * clip.t0;
  const lx = ax + (bx - ax) * clip.t1;
  const ly = ay + (by - ay) * clip.t1;

  const tol = 1e-3;
  const hitLeft = (x: number) => Math.abs(x - minX) <= tol;
  const hitRight = (x: number) => Math.abs(x - maxX) <= tol;
  const hitTop = (y: number) => Math.abs(y - minY) <= tol;
  const hitBottom = (y: number) => Math.abs(y - maxY) <= tol;

  const oppositeHorizontal = (hitLeft(ex) && hitRight(lx)) || (hitRight(ex) && hitLeft(lx));
  const oppositeVertical = (hitTop(ey) && hitBottom(ly)) || (hitBottom(ey) && hitTop(ly));
  return oppositeHorizontal || oppositeVertical;
}

export function detectFlanking(
  attacker: TokenGeo,
  target: TokenGeo,
  allTokens: TokenGeo[]
): { flanked: boolean; allyNames: string[] } {
  if (!doesThreatenToken(attacker, target)) {
    return { flanked: false, allyNames: [] };
  }

  const half = target.visualSpanGrids / 2;
  const minX = target.gx - half;
  const maxX = target.gx + half;
  const minY = target.gy - half;
  const maxY = target.gy + half;

  const allyNames: string[] = [];
  for (const ally of allTokens) {
    if (ally.id === attacker.id || ally.id === target.id) continue;
    if (ally.faction !== attacker.faction) continue;
    if (!doesThreatenToken(ally, target)) continue;

    // 1. 连续画布包围盒对边/对角穿线检测（免疫缩放与半格偏移）
    let pairsFlank = lineCrossesOppositeSidesOfBox(
      attacker.gx,
      attacker.gy,
      ally.gx,
      ally.gy,
      minX,
      minY,
      maxX,
      maxY
    );

    // 2. 大型 2x2+ 目标任意单格穿线补充检测（遵循规则书 p.30）
    if (!pairsFlank && target.cells.length > 1) {
      outer: for (const ac of attacker.cells) {
        for (const bc of ally.cells) {
          for (const tc of target.cells) {
            if (
              lineCrossesOppositeSidesOfBox(
                ac.x + 0.5,
                ac.y + 0.5,
                bc.x + 0.5,
                bc.y + 0.5,
                tc.x,
                tc.y,
                tc.x + 1,
                tc.y + 1
              )
            ) {
              pairsFlank = true;
              break outer;
            }
          }
        }
      }
    }

    if (pairsFlank) {
      allyNames.push(ally.name);
    }
  }

  return { flanked: allyNames.length > 0, allyNames };
}

function getTokenCorners(t: TokenGeo): WorldPoint[] {
  const half = t.visualSpanGrids / 2;
  return [
    { x: t.gx - half, y: t.gy - half },
    { x: t.gx + half, y: t.gy - half },
    { x: t.gx - half, y: t.gy + half },
    { x: t.gx + half, y: t.gy + half },
  ];
}

export function detectSoftCover(
  attacker: TokenGeo,
  target: TokenGeo,
  allTokens: TokenGeo[]
): { hasSoftCover: boolean; ignoredByHighGround: boolean; blockerNames: string[] } {
  const others = allTokens.filter(
    (t) =>
      t.id !== attacker.id &&
      t.id !== target.id &&
      t.state.hp > 0 &&
      !(t.state.extraBadges ?? []).includes('dead') &&
      !t.state.hiddenFromPlayers &&
      !t.state.seizedByTokenId &&
      !hasStatus(t.state, 'incorporeal')
  );
  if (others.length === 0) {
    return { hasSoftCover: false, ignoredByHighGround: false, blockerNames: [] };
  }

  const dist = tokenGridDistance(attacker, target);
  if (dist <= 1) {
    return { hasSoftCover: false, ignoredByHighGround: false, blockerNames: [] };
  }

  const startCorners = getTokenCorners(attacker);
  const endCorners = getTokenCorners(target);
  let bestBlockers: string[] | null = null;

  for (const sc of startCorners) {
    const blockersForCorner = new Set<string>();
    for (const ec of endCorners) {
      for (const other of others) {
        const half = other.visualSpanGrids * 0.45;
        if (
          clipSegmentToBox(
            sc.x,
            sc.y,
            ec.x,
            ec.y,
            other.gx - half,
            other.gy - half,
            other.gx + half,
            other.gy + half
          )
        ) {
          blockersForCorner.add(other.name);
        }
      }
    }
    if (blockersForCorner.size === 0) {
      return { hasSoftCover: false, ignoredByHighGround: false, blockerNames: [] };
    }
    if (bestBlockers === null || blockersForCorner.size < bestBlockers.length) {
      bestBlockers = Array.from(blockersForCorner);
    }
  }

  const ignoredByHighGround = attacker.state.onHighGround && !target.state.onHighGround;
  return {
    hasSoftCover: !ignoredByHighGround,
    ignoredByHighGround,
    blockerNames: bestBlockers ?? [],
  };
}

export function detectShootingIntoMelee(
  attacker: TokenGeo,
  target: TokenGeo,
  allTokens: TokenGeo[]
): { inMelee: boolean; exemptBySize: boolean; engagedAllyNames: string[] } {
  const engagedAllyNames: string[] = [];
  let minAllySize = Infinity;

  for (const ally of allTokens) {
    if (ally.id === attacker.id || ally.id === target.id) continue;
    if (ally.faction !== attacker.faction) continue;
    if (!isConsciousForTactics(ally.state)) continue;

    if (doesThreatenToken(ally, target) || doesThreatenToken(target, ally)) {
      engagedAllyNames.push(ally.name);
      if (ally.sizeGrids < minAllySize) {
        minAllySize = ally.sizeGrids;
      }
    }
  }

  if (engagedAllyNames.length === 0) {
    return { inMelee: false, exemptBySize: false, engagedAllyNames: [] };
  }

  const exemptBySize = target.sizeGrids > minAllySize;
  return {
    inMelee: true,
    exemptBySize,
    engagedAllyNames,
  };
}

export interface TacticalAnalysis {
  distanceGrids: number;
  distanceFeet: number;
  nearbyHumanAllies: number;
  isIsolated: boolean;
  isPointBlank: boolean;
  flanking: { flanked: boolean; allyNames: string[] };
  softCover: { hasSoftCover: boolean; ignoredByHighGround: boolean; blockerNames: string[] };
  shootingIntoMelee: { inMelee: boolean; exemptBySize: boolean; engagedAllyNames: string[] };
  highGroundAdvantage: boolean;
  targetHelpless: boolean;
  targetProne: boolean;
  targetDazed: boolean;
  meleeBonus: number;
  meleePenalty: number;
  meleeReasons: string[];
  rangedBonus: number;
  rangedPenalty: number;
  rangedReasons: string[];
}

/** 个人专长【跳弹压制(ricochet_shot)】：允许借助硬质墙面折射迫使全掩蔽目标暴露并解除禁选 */
export function canRicochetBypassTotalCover(profile?: CharacterProfile): boolean {
  return Boolean(profile?.feats.includes('ricochet_shot'));
}

/** 个人专长【跳弹压制(ricochet_shot)】：对处于软/普通/强化掩蔽的远程目标减轻 1 个掩蔽惩骰 */
export function computeRicochetCoverDiscount(
  effectiveCover: 'none' | 'soft' | 'normal' | 'improved' | 'total',
  profile?: CharacterProfile
): number {
  if (!profile?.feats.includes('ricochet_shot')) return 0;
  return effectiveCover === 'soft' || effectiveCover === 'normal' || effectiveCover === 'improved' ? 1 : 0;
}

export function analyzeTacticalRelation(
  attacker: TokenGeo,
  target: TokenGeo,
  allTokens: TokenGeo[],
  receivingSharedTeamFeat = false
): TacticalAnalysis {
  const distanceGrids = tokenGridDistance(attacker, target);
  const distanceFeet = distanceGrids * 5;

  let nearbyHumanAllies = 0;
  if (attacker.profile?.kind !== 'animal' && attacker.state.anomalyId !== 'paranoia') {
    for (const other of allTokens) {
      if (other.id === attacker.id) continue;
      if (other.faction !== attacker.faction) continue;
      if (other.profile && other.profile.kind !== 'pc') continue;
      if (other.state.anomalyId === 'paranoia') continue;
      if (!isConsciousForTactics(other.state)) continue;
      if (tokenGridDistance(attacker, other) <= 1) {
        nearbyHumanAllies += 1;
      }
    }
  }

  const isIsolated =
    attacker.profile?.kind !== 'animal' && nearbyHumanAllies === 0 && !receivingSharedTeamFeat;
  const isPointBlank = distanceGrids === 1;
  const flanking = detectFlanking(attacker, target, allTokens);
  const softCover = detectSoftCover(attacker, target, allTokens);
  const shootingIntoMelee = detectShootingIntoMelee(attacker, target, allTokens);
  const highGroundAdvantage = attacker.state.onHighGround && !target.state.onHighGround;

  const targetHelpless = hasStatus(target.state, 'helpless') || hasStatus(target.state, 'pinned');
  const targetProne = hasStatus(target.state, 'prone');
  const targetDazed = hasStatus(target.state, 'dazed');
  const targetCowering = hasStatus(target.state, 'cowering');

  const feats = new Set(attacker.profile?.feats ?? []);
  const hasCrossfire = feats.has('team_coordinated_press');

  let meleeBonus = 0;
  let meleePenalty = 0;
  const meleeReasons: string[] = [];

  if (flanking.flanked) {
    meleeBonus += 1;
    meleeReasons.push(`夹击(${flanking.allyNames.join('/')}) +1 奖励骰`);
  }
  if (highGroundAdvantage) {
    meleeBonus += 1;
    meleeReasons.push('高台高打低 +1 奖励骰');
  }
  if (targetHelpless || targetCowering) {
    meleeBonus += 2;
    meleeReasons.push('目标无助/畏缩 +2 奖励骰');
  } else if (targetDazed) {
    meleeBonus += 1;
    meleeReasons.push('目标晕眩 +1 奖励骰');
  }
  if (targetProne && distanceGrids <= 1) {
    meleeBonus += 1;
    meleeReasons.push('邻接攻击俯卧目标 +1 奖励骰');
  }
  if (hasStatus(attacker.state, 'prone')) {
    meleePenalty += 1;
    meleeReasons.push('自身俯卧 +1 惩罚骰');
  }
  if (feats.has('red_tear') && attacker.state.hp <= Math.floor(attacker.state.maxHp / 3)) {
    meleeBonus += 1;
    meleeReasons.push('【红泪】近战 +1 奖励骰');
  }

  let rangedBonus = 0;
  let rangedPenalty = 0;
  const rangedReasons: string[] = [];

  if (isPointBlank) {
    rangedBonus += 1;
    rangedReasons.push(
      feats.has('point_blank_master')
        ? '抵近射击 +1 奖励骰（抵近精通免全部借机）'
        : '抵近射击 +1 奖励骰（被瞄准目标不借机，旁侧其他威胁敌人仍可借机）'
    );
  }
  if (highGroundAdvantage) {
    rangedBonus += 1;
    rangedReasons.push('高台高打低 +1 奖励骰');
  }
  if (targetHelpless) {
    rangedBonus += 1;
    rangedReasons.push('目标无助 +1 奖励骰');
  }
  if (targetProne && distanceGrids > 1) {
    rangedPenalty += 1;
    rangedReasons.push('远程射击俯卧目标 +1 惩罚骰');
  }

  let meleeOrSoftPenalty = 0;
  if (shootingIntoMelee.inMelee && !shootingIntoMelee.exemptBySize) {
    meleeOrSoftPenalty += 1;
    rangedReasons.push(`射向近战交战(${shootingIntoMelee.engagedAllyNames.join('/')}) +1 惩罚骰`);
  }
  if (softCover.hasSoftCover) {
    meleeOrSoftPenalty += 1;
    rangedReasons.push(`软掩蔽(${softCover.blockerNames.join('/')}) +1 惩罚骰`);
  }
  if (hasCrossfire && meleeOrSoftPenalty > 0) {
    meleeOrSoftPenalty -= 1;
    rangedReasons.push('【交叉火力】免除 1 个交战/软掩蔽惩罚骰');
  }
  rangedPenalty += meleeOrSoftPenalty;

  if (feats.has('solo_hunt') && isIsolated && !shootingIntoMelee.inMelee) {
    meleeBonus += 1;
    rangedBonus += 1;
    meleeReasons.push('【猎杀】孤立攻击孤立目标 +1 奖励骰');
    rangedReasons.push('【猎杀】孤立攻击孤立目标 +1 奖励骰');
  }

  if (hasStatus(attacker.state, 'dazzled')) {
    rangedPenalty += 1;
    rangedReasons.push('目眩远程 +1 惩罚骰');
  }
  if (
    hasStatus(attacker.state, 'entangled') ||
    hasStatus(attacker.state, 'shaken') ||
    hasStatus(attacker.state, 'frightened') ||
    hasStatus(attacker.state, 'panicked') ||
    hasStatus(attacker.state, 'sickened') ||
    hasStatus(attacker.state, 'exhausted')
  ) {
    meleePenalty += 1;
    rangedPenalty += 1;
    meleeReasons.push('状态减益(纠缠/战栗/惊惧/恐慌/恶心/力竭) +1 惩罚骰');
    rangedReasons.push('状态减益(纠缠/战栗/惊惧/恐慌/恶心/力竭) +1 惩罚骰');
  }
  if (hasStatus(attacker.state, 'squeezing_tight')) {
    meleePenalty += 2;
    rangedPenalty += 2;
    meleeReasons.push('极度拥挤 +2 惩罚骰');
    rangedReasons.push('极度拥挤 +2 惩罚骰');
  } else if (hasStatus(attacker.state, 'squeezing_half')) {
    meleePenalty += 1;
    rangedPenalty += 1;
    meleeReasons.push('狭窄受限 +1 惩罚骰');
    rangedReasons.push('狭窄受限 +1 惩罚骰');
  }

  return {
    distanceGrids,
    distanceFeet,
    nearbyHumanAllies,
    isIsolated,
    isPointBlank,
    flanking,
    softCover,
    shootingIntoMelee,
    highGroundAdvantage,
    targetHelpless,
    targetProne,
    targetDazed,
    meleeBonus,
    meleePenalty,
    meleeReasons,
    rangedBonus,
    rangedPenalty,
    rangedReasons,
  };
}

export type ConeDirection8 = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function getShotgunConeCells(origin: GridCell, dir: ConeDirection8): GridCell[] {
  const eastCardinal: ReadonlyArray<readonly [number, number]> = [
    [1, -1], [1, 0],
    [2, -1], [2, 0],
    [3, -2], [3, -1], [3, 0], [3, 1],
  ];
  const southEastDiag: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [0, 1], [1, 1],
    [2, 0], [2, 1], [1, 2], [0, 2], [2, 2],
  ];

  const rotate90 = (x: number, y: number, times: number): [number, number] => {
    let rx = x;
    let ry = y;
    for (let i = 0; i < times; i += 1) {
      const nx = -ry;
      const ny = rx;
      rx = nx;
      ry = ny;
    }
    return [rx, ry];
  };

  const isCardinal = dir % 2 === 0;
  const turns = Math.floor(dir / 2);
  const template = isCardinal ? eastCardinal : southEastDiag;

  return template.map(([dx, dy]) => {
    const [rx, ry] = rotate90(dx, dy, turns);
    return { x: origin.x + rx, y: origin.y + ry };
  });
}