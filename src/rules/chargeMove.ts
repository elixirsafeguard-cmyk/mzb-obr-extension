import OBR from '@owlbear-rodeo/sdk';
import {
  buildTokenGeoList,
  cellChebyshevDist,
  doesThreatenCell,
  isConsciousForTactics,
  type GridCell,
  type TokenGeo,
  type WorldPoint,
} from '../geometry/gridMath';
import type { ParsedSceneEnvironment } from '../geometry/parasiticAdapter';
import type { RoomRosterMetadata } from '../types/metadata';
import type { TrackedToken } from '../store/useExtensionStore';
import {
  collectDifficultTerrainCellSet,
  doesFootprintHitDifficultTerrain,
} from './difficultTerrain';

function getAnchorCell(pos: WorldPoint, spanGrids: number, dpi: number): GridCell {
  const safeDpi = Math.max(10, dpi);
  const span = Math.max(1, Math.round(spanGrids));
  return {
    x: Math.round(pos.x / safeDpi - span / 2),
    y: Math.round(pos.y / safeDpi - span / 2),
  };
}

function anchorToWorldCenter(anchor: GridCell, spanGrids: number, dpi: number): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  const span = Math.max(1, Math.round(spanGrids));
  return {
    x: (anchor.x + span / 2) * safeDpi,
    y: (anchor.y + span / 2) * safeDpi,
  };
}

function getFootprint(anchor: GridCell, spanGrids: number): GridCell[] {
  const size = Math.max(1, Math.round(spanGrids));
  const out: GridCell[] = [];
  for (let dx = 0; dx < size; dx += 1) {
    for (let dy = 0; dy < size; dy += 1) {
      out.push({ x: anchor.x + dx, y: anchor.y + dy });
    }
  }
  return out;
}

function traceStraightCells(from: GridCell, to: GridCell): GridCell[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps === 0) return [];
  const out: GridCell[] = [];
  for (let i = 1; i <= steps; i += 1) {
    out.push({
      x: from.x + Math.round((dx * i) / steps),
      y: from.y + Math.round((dy * i) / steps),
    });
  }
  return out;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (ry - py) * (qx - px) - (qy - py) * (rx - px);
  const d1 = ccw(ax, ay, bx, by, cx, cy);
  const d2 = ccw(ax, ay, bx, by, dx, dy);
  const d3 = ccw(cx, cy, dx, dy, ax, ay);
  const d4 = ccw(cx, cy, dx, dy, bx, by);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export interface ChargePlanResult {
  ok: boolean;
  reason?: string;
  stepsMoved: number;
  destinationAnchor: GridCell;
  destinationWorldPos: WorldPoint;
  braceDefender?: TrackedToken;
}

export async function planStraightLineCharge(params: {
  chargerId: string;
  targetId: string;
  maxChargeGrids: number;
  reachGrids: number;
  sceneTokens: Record<string, TrackedToken>;
  roster: RoomRosterMetadata;
  sceneEnv: ParsedSceneEnvironment;
  gridDpi: number;
}): Promise<ChargePlanResult> {
  const {
    chargerId,
    targetId,
    maxChargeGrids,
    reachGrids,
    sceneTokens,
    roster,
    sceneEnv,
    gridDpi,
  } = params;

  const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
  const chargerGeo = geos.find((g) => g.id === chargerId);
  const targetGeo = geos.find((g) => g.id === targetId);

  if (!chargerGeo || !targetGeo) {
    return {
      ok: false,
      reason: '未找到冲锋发起方或目标棋子',
      stepsMoved: 0,
      destinationAnchor: { x: 0, y: 0 },
      destinationWorldPos: { x: 0, y: 0 },
    };
  }

  const span = Math.max(1, Math.round(chargerGeo.visualSpanGrids));
  const startAnchor = getAnchorCell(chargerGeo.position, span, gridDpi);
  const startWorld = anchorToWorldCenter(startAnchor, span, gridDpi);

  const items = await OBR.scene.items.getItems();
  const difficultCells = collectDifficultTerrainCellSet(items, gridDpi);

  // 收集其他存活单位占地格
  const occupiedKeys = new Set<string>();
  for (const g of geos) {
    if (g.id === chargerId || g.id === targetId) continue;
    if (g.state.hp <= 0) continue;
    for (const c of g.cells) {
      occupiedKeys.add(`${c.x},${c.y}`);
    }
  }
  const targetCellKeys = new Set(targetGeo.cells.map((c) => `${c.x},${c.y}`));

  const blockingWalls = sceneEnv.walls.filter(
    (w) => w.kind === 'solid' || w.kind === 'door_closed'
  );

  const isCellFootprintValid = (anchor: GridCell): boolean => {
    const fp = getFootprint(anchor, span);
    for (const c of fp) {
      const k = `${c.x},${c.y}`;
      if (occupiedKeys.has(k) || targetCellKeys.has(k)) return false;
    }
    if (doesFootprintHitDifficultTerrain(fp, difficultCells)) return false;
    return true;
  };

  const footprintDistanceToTarget = (anchor: GridCell): number => {
    const fp = getFootprint(anchor, span);
    let best = Infinity;
    for (const c1 of fp) {
      for (const c2 of targetGeo.cells) {
        const d = cellChebyshevDist(c1, c2);
        if (d < best) best = d;
      }
    }
    return best;
  };

  // 搜索目标周围可攻击邻格，挑直线距离最短的合法落点
  const minTx = Math.min(...targetGeo.cells.map((c) => c.x)) - reachGrids - span;
  const maxTx = Math.max(...targetGeo.cells.map((c) => c.x)) + reachGrids + 1;
  const minTy = Math.min(...targetGeo.cells.map((c) => c.y)) - reachGrids - span;
  const maxTy = Math.max(...targetGeo.cells.map((c) => c.y)) + reachGrids + 1;

  interface Candidate {
    anchor: GridCell;
    steps: number;
    euclid: number;
    path: GridCell[];
  }
  const candidates: Candidate[] = [];

  for (let x = minTx; x <= maxTx; x += 1) {
    for (let y = minTy; y <= maxTy; y += 1) {
      const cand: GridCell = { x, y };
      const distToTarget = footprintDistanceToTarget(cand);
      if (distToTarget < 1 || distToTarget > reachGrids) continue;
      if (!isCellFootprintValid(cand)) continue;
      const steps = cellChebyshevDist(startAnchor, cand);
      if (steps > maxChargeGrids) continue;
      const path = traceStraightCells(startAnchor, cand);
      const dx = cand.x - startAnchor.x;
      const dy = cand.y - startAnchor.y;
      candidates.push({
        anchor: cand,
        steps,
        euclid: Math.hypot(dx, dy),
        path,
      });
    }
  }

  candidates.sort((a, b) => (a.steps !== b.steps ? a.steps - b.steps : a.euclid - b.euclid));

  let chosen: Candidate | null = null;
  let lastBlockReason = '目标超出 2 倍全速冲锋距离或周围无落脚格';

  for (const cand of candidates) {
    const endWorld = anchorToWorldCenter(cand.anchor, span, gridDpi);
    let wallBlocked = false;
    for (const w of blockingWalls) {
      if (
        segmentsIntersect(
          startWorld.x,
          startWorld.y,
          endWorld.x,
          endWorld.y,
          w.ax,
          w.ay,
          w.bx,
          w.by
        )
      ) {
        wallBlocked = true;
        break;
      }
    }
    if (wallBlocked) {
      lastBlockReason = '冲锋直线路径被实墙或关闭门阻挡';
      continue;
    }

    let pathBlocked = false;
    for (const stepCell of cand.path) {
      if (!isCellFootprintValid(stepCell)) {
        pathBlocked = true;
        break;
      }
    }
    if (pathBlocked) {
      lastBlockReason = '冲锋直线路径经过困难地形或其他单位阻挡';
      continue;
    }

    chosen = cand;
    break;
  }

  if (!chosen) {
    return {
      ok: false,
      reason: lastBlockReason,
      stepsMoved: 0,
      destinationAnchor: startAnchor,
      destinationWorldPos: startWorld,
    };
  }

  const destWorld = anchorToWorldCenter(chosen.anchor, span, gridDpi);
  const destFootprint = getFootprint(chosen.anchor, span);

  // 检测目标或落点威胁范围内的「迎击冲锋」准备单位
  let braceDefender: TrackedToken | undefined;
  const checkBracer = (g: TokenGeo): boolean => {
    if (g.id === chargerId || g.faction === chargerGeo.faction) return false;
    const tok = sceneTokens[g.id];
    if (!tok || tok.state.hp <= 0 || !isConsciousForTactics(tok.state)) return false;
    const ra = tok.state.readyAction;
    if (!ra?.active || ra.triggerKind !== 'brace_charge') return false;
    if (g.id === targetId) return true;
    return destFootprint.some((c) => doesThreatenCell(g, c));
  };

  if (checkBracer(targetGeo)) {
    braceDefender = sceneTokens[targetGeo.id];
  } else {
    const otherBracer = geos.find(checkBracer);
    if (otherBracer) {
      braceDefender = sceneTokens[otherBracer.id];
    }
  }

  return {
    ok: true,
    stepsMoved: chosen.steps,
    destinationAnchor: chosen.anchor,
    destinationWorldPos: destWorld,
    braceDefender,
  };
}
