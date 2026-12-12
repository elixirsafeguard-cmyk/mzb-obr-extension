import { markProgrammaticTokenMove } from './plGuardRuntime';
import { computeCarriedTokenPosition } from '../rules/carryRules';
import { openScaledModal } from '../rules/uiScale';
import type { BroadcastPayload } from '../types/broadcast';
import OBR, {
  buildLine,
  buildShape,
  buildText,
  isImage,
  type Item,
} from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type CharacterProfile,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  POPOVER_IDS,
  type TokenCombatMetadata,
} from '../types/metadata';
import {
  cellChebyshevDist,
  doesThreatenCell,
  isConsciousForTactics,
  type GridCell,
  type TokenGeo,
  type WorldPoint,
} from '../geometry/gridMath';
import {
  deriveTurnLimits,
  pushUndoSnapshot,
} from '../rules/actionStateMachine';
import { extractRoomRoster, extractSceneCombat, resolveExtensionUrl, writeTokenCombat } from './storage';
import { broadcastLog } from './broadcast';
import { emitCrossIframeEvent } from './crossIframeBridge';
import { syncTokenHud } from './tokenHudRenderer';
import {
  collectDifficultTerrainCellSet,
  doesFootprintHitDifficultTerrain,
} from '../rules/difficultTerrain';
import { extractSceneEnvironment, type WallSegment } from '../geometry/parasiticAdapter';
import { segmentIntersectsWall } from '../geometry/raycastCover';
import { doesTokenFootprintHitWatchZone, formatWatchZoneLabel } from './readyWatchZoneTool';

export const TACTICAL_MOVE_TOOL_ID = 'mzb/tactical-move-tool';
const TACTICAL_MOVE_MODE_ID = 'mzb/tactical-move-mode';
const ACTION_CONFIRM_MOVE_ID = 'mzb/move-confirm';
const ACTION_UNDO_WAYPOINT_ID = 'mzb/move-undo-wp';
const ACTION_CLEAR_PATH_ID = 'mzb/move-clear-wp';
const ACTION_EXIT_MOVE_ID = 'mzb/move-exit';
const CONTEXT_MENU_CANCEL_MOVE_ID = 'mzb/ctx-cancel-move';
const LOCAL_RANGE_OVERLAY_KEY = 'mzb/local-move-range';
const LOCAL_PATH_OVERLAY_KEY = 'mzb/local-move-path';
const LOCAL_SPECTATE_PATH_KEY = 'mzb/local-spectate-move-path';

let cachedMovePlayerId = '';
let lastSpectateSig = '';
let lastSpectateSentAt = 0;
let lastSpectateWasActive = false;
let spectatorOverlayIds: string[] = [];
let spectatorStaleTimer: ReturnType<typeof setTimeout> | null = null;
let spectatorRenderSeq = 0;

async function syncCarriedAllyAfterMove(
  ctx: SceneMoveContext,
  destCenter: WorldPoint
): Promise<void> {
  const carried = ctx.mover.state.carryingAlly;
  if (!carried?.targetTokenId) return;
  const allyPos = computeCarriedTokenPosition(destCenter, ctx.dpi, carried.mode);
  try {
    markProgrammaticTokenMove(carried.targetTokenId);
    await OBR.scene.items.updateItems([carried.targetTokenId], (drafts) => {
      for (const item of drafts) {
        item.position = allyPos;
        item.attachedTo = ctx.mover.id;
        item.disableAttachmentBehavior = ['ROTATION', 'SCALE'];
      }
    });
    const allyGeo = ctx.geos.find((g) => g.id === carried.targetTokenId);
    if (allyGeo) {
      await syncTokenHud(allyGeo.id, allyGeo.state, {
        profile: allyGeo.profile,
        combatRound: ctx.combat.round,
        ...(ctx.combat.active ? { combatActive: true } : {}),
      });
    }
  } catch {
    // 忽略被携行棋子已被移除等瞬时情况
  }
}

export async function clearSpectatorMovePreviewLocal(): Promise<void> {
  spectatorRenderSeq += 1;
  if (spectatorStaleTimer) {
    clearTimeout(spectatorStaleTimer);
    spectatorStaleTimer = null;
  }
  const tracked = spectatorOverlayIds;
  spectatorOverlayIds = [];
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const matched = await OBR.scene.local.getItems((it) =>
      Boolean(it.metadata[LOCAL_SPECTATE_PATH_KEY])
    );
    const delIds = Array.from(new Set([...tracked, ...matched.map((i) => i.id)]));
    if (delIds.length > 0) {
      await OBR.scene.local.deleteItems(delIds).catch(() => {});
    }
  } catch {
    // ignore
  }
}

async function getMovePlayerId(): Promise<string> {
  if (cachedMovePlayerId) return cachedMovePlayerId;
  try {
    cachedMovePlayerId = await OBR.player.getId();
  } catch {
    cachedMovePlayerId = '';
  }
  return cachedMovePlayerId;
}

async function broadcastClearMovePreview(moverTokenId = '', force = false): Promise<void> {
  if (!lastSpectateWasActive && !force) return;
  lastSpectateWasActive = false;
  lastSpectateSig = '';
  const senderId = await getMovePlayerId();
  try {
    await emitCrossIframeEvent({
      type: 'SPECTATE_MOVE_PREVIEW',
      active: false,
      moverTokenId,
      moverName: '',
      moverSpan: 1,
      dpi: 150,
      startAnchor: { x: 0, y: 0 },
      stepAnchors: [],
      waypoints: [],
      lineColor: '#60a5fa',
      statusText: '',
      aooAlerts: [],
      senderId,
    });
  } catch {
    // ignore broadcast error
  }
}
const OBR_DEFAULT_MOVE_TOOL_ID = 'rodeo.owl.tool.move';

interface AoOAlert {
  cell: GridCell;
  stepIndex: number;
  enemyId: string;
  enemyCharId: string;
  enemyName: string;
  exemptByEscapeRoute: boolean;
}

interface PausedMoveAfterAoO {
  pauseId: string;
  moverTokenId: string;
  remainingAnchors: GridCell[];
  exemptEnemyIds: string[];
}

let pausedMove: PausedMoveAfterAoO | null = null;
const handledPauseIds = new Set<string>();

interface PathEvaluation {
  stepAnchors: GridCell[];
  totalSteps: number;
  maxStepsAllowed: number;
  surplusCapRemaining: number;
  isOverLimit: boolean;
  isMultipleSlowdown: boolean;
  aooAlerts: AoOAlert[];
  hitDifficultTerrain: boolean;
  endsInDifficultTerrain: boolean;
}

interface SceneMoveContext {
  dpi: number;
  roster: RoomRosterMetadata;
  combat: SceneCombatMetadata;
  geos: TokenGeo[];
  mover: TokenGeo;
  moverSpan: number;
  startAnchor: GridCell;
  nearbyHumanAllies: number;
  difficultCells: Set<string>;
  blockingWalls: WallSegment[];
}

interface MoveSession {
  active: boolean;
  moverTokenId: string | null;
  cachedCtx: SceneMoveContext | null;
  waypoints: GridCell[];
  hoverCell: GridCell | null;
  activeRangeIds: string[];
  activePathIds: string[];
}

const session: MoveSession = {
  active: false,
  moverTokenId: null,
  cachedCtx: null,
  waypoints: [],
  hoverCell: null,
  activeRangeIds: [],
  activePathIds: [],
};

let pathDrawBusy = false;
let pathDrawDirty = false;
let moveSessionSeq = 0;

function computeItemSpanGrids(item: Item, sizeGrids: number, dpi: number): number {
  if (sizeGrids < 1) return sizeGrids;
  const safeDpi = Math.max(10, dpi);
  if (isImage(item) && item.image?.width && item.grid?.dpi) {
    const w = (item.image.width / item.grid.dpi) * safeDpi * Math.abs(item.scale?.x ?? 1);
    const h = (item.image.height / item.grid.dpi) * safeDpi * Math.abs(item.scale?.y ?? 1);
    if (w > 10 && h > 10) {
      return Math.max(sizeGrids, Math.round(Math.min(w, h) / safeDpi));
    }
  }
  return sizeGrids;
}

function getAnchorCell(pos: WorldPoint, spanGrids: number, dpi: number): GridCell {
  const safeDpi = Math.max(10, dpi);
  if (spanGrids < 1) {
    return {
      x: Math.floor(pos.x / safeDpi),
      y: Math.floor(pos.y / safeDpi),
    };
  }
  return {
    x: Math.round(pos.x / safeDpi - spanGrids / 2),
    y: Math.round(pos.y / safeDpi - spanGrids / 2),
  };
}

function anchorToWorldCenter(anchor: GridCell, spanGrids: number, dpi: number): WorldPoint {
  const safeDpi = Math.max(10, dpi);
  return {
    x: (anchor.x + spanGrids / 2) * safeDpi,
    y: (anchor.y + spanGrids / 2) * safeDpi,
  };
}

function getFootprintCells(anchor: GridCell, spanGrids: number): GridCell[] {
  const cells: GridCell[] = [];
  const size = Math.max(1, Math.round(spanGrids));
  for (let dx = 0; dx < size; dx += 1) {
    for (let dy = 0; dy < size; dy += 1) {
      cells.push({ x: anchor.x + dx, y: anchor.y + dy });
    }
  }
  return cells;
}

function traceGridSegment(from: GridCell, to: GridCell): GridCell[] {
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

async function clearAllMoveOverlays(): Promise<void> {
  session.activeRangeIds = [];
  session.activePathIds = [];
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const old = await OBR.scene.local.getItems(
      (it) => Boolean(it.metadata[LOCAL_RANGE_OVERLAY_KEY] || it.metadata[LOCAL_PATH_OVERLAY_KEY])
    );
    if (old.length > 0) {
      await OBR.scene.local.deleteItems(old.map((i) => i.id));
    }
  } catch {
    // 忽略场景切换期间的瞬时错误
  }
}

async function loadSceneMoveContext(preferredTokenId: string | null): Promise<SceneMoveContext | null> {
  const ready = await OBR.scene.isReady();
  if (!ready) return null;

  const [dpi, roomMeta, sceneMeta, items, selection] = await Promise.all([
    OBR.scene.grid.getDpi(),
    OBR.room.getMetadata(),
    OBR.scene.getMetadata(),
    OBR.scene.items.getItems(),
    OBR.player.getSelection(),
  ]);

  const roster = extractRoomRoster(roomMeta);
  const combat = extractSceneCombat(sceneMeta);
  const difficultCells = collectDifficultTerrainCellSet(items, dpi);
  const env = extractSceneEnvironment(items, Math.max(10, dpi));
  const blockingWalls = (env.walls ?? []).filter(
    (w) => w.kind === 'solid' || w.kind === 'door_closed'
  );

  const geos: TokenGeo[] = [];
  for (const item of items) {
    if (item.layer !== 'CHARACTER') continue;
    const state = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!state || state.version !== 1) continue;
    const profile: CharacterProfile | undefined = roster.characters[state.charId];
    const sizeGrids = profile?.sizeGrids ?? 1;
    const span = computeItemSpanGrids(item, sizeGrids, dpi);
    const anchor = getAnchorCell(item.position, span, dpi);
    geos.push({
      id: item.id,
      name: state.customName ?? profile?.name ?? item.name ?? item.id.slice(0, 6),
      position: item.position,
      gx: item.position.x / dpi,
      gy: item.position.y / dpi,
      sizeGrids,
      visualSpanGrids: span,
      faction: state.faction,
      state,
      profile,
      cells: getFootprintCells(anchor, span),
    });
  }

  let mover: TokenGeo | undefined;
  if (preferredTokenId) {
    mover = geos.find((g) => g.id === preferredTokenId);
  }
  if (!mover && selection && selection.length > 0) {
    mover = geos.find((g) => g.id === selection[0]);
  }
  if (!mover && combat.active && combat.entries[combat.activeIndex]) {
    mover = geos.find((g) => g.id === combat.entries[combat.activeIndex].tokenId);
  }
  if (!mover) return null;

  let nearbyHumanAllies = 0;
  if (mover.profile?.kind !== 'animal' && mover.state.anomalyId !== 'paranoia') {
    for (const other of geos) {
      if (other.id === mover.id || other.faction !== mover.faction) continue;
      if (other.profile && other.profile.kind !== 'pc') continue;
      if (other.state.anomalyId === 'paranoia') continue;
      if (!isConsciousForTactics(other.state)) continue;
      let minD = Infinity;
      for (const c1 of mover.cells) {
        for (const c2 of other.cells) {
          const d = cellChebyshevDist(c1, c2);
          if (d < minD) minD = d;
        }
      }
      if (minD <= 1) nearbyHumanAllies += 1;
    }
  }

  const moverSpan = Math.max(1, Math.round(mover.visualSpanGrids));
  const startAnchor = getAnchorCell(mover.position, moverSpan, dpi);

  return {
    dpi,
    roster,
    combat,
    geos,
    mover,
    moverSpan,
    startAnchor,
    nearbyHumanAllies,
    difficultCells,
    blockingWalls,
  };
}

function evaluatePath(ctx: SceneMoveContext, previewTargets: GridCell[], exemptEnemyIds?: ReadonlySet<string>): PathEvaluation {
  const { mover, moverSpan, startAnchor, geos, combat, nearbyHumanAllies, difficultCells } = ctx;

  const stepAnchors: GridCell[] = [];
  let cursor = startAnchor;
  for (const wp of previewTargets) {
    const seg = traceGridSegment(cursor, wp);
    for (const c of seg) {
      stepAnchors.push(c);
    }
    if (seg.length > 0) {
      cursor = seg[seg.length - 1];
    }
  }

  const isFlyingMover = Boolean(
    mover.state.flying || (mover.state.extraBadges ?? []).includes('flying')
  );
  const startInDifficult = isFlyingMover
    ? false
    : doesFootprintHitDifficultTerrain(
        getFootprintCells(startAnchor, moverSpan),
        difficultCells
      );
  let stepHitsDifficult = false;
  if (!isFlyingMover) {
    for (const anchor of stepAnchors) {
      if (doesFootprintHitDifficultTerrain(getFootprintCells(anchor, moverSpan), difficultCells)) {
        stepHitsDifficult = true;
        break;
      }
    }
  }
  const endAnchor = stepAnchors.length > 0 ? stepAnchors[stepAnchors.length - 1] : startAnchor;
  const endsInDifficultTerrain = isFlyingMover
    ? false
    : doesFootprintHitDifficultTerrain(
        getFootprintCells(endAnchor, moverSpan),
        difficultCells
      );
  const hitDifficultTerrain = !isFlyingMover && (startInDifficult || stepHitsDifficult);
  const effectiveInDifficult = isFlyingMover
    ? false
    : mover.state.inDifficultTerrain || hitDifficultTerrain;

  const limits = deriveTurnLimits({
    token:
      effectiveInDifficult === mover.state.inDifficultTerrain
        ? mover.state
        : { ...mover.state, inDifficultTerrain: effectiveInDifficult },
    profile: mover.profile,
    nearbyHumanAllies,
    isSurpriseRound: combat.active && combat.round === 0,
    receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
  });

  const maxStepsAllowed = limits.isMultipleSlowdown ? 1 : limits.remainingMoveGrids;
  const surplusCapRemaining =
    !limits.isMultipleSlowdown &&
    !mover.state.turn.usedStandardAsMove &&
    !mover.state.turn.halfMoveBonusUsed
      ? Math.max(0, limits.effectiveHalfMove - mover.state.turn.distanceMoved)
      : 0;

  const totalSteps = stepAnchors.length;
  const isOverLimit = totalSteps > maxStepsAllowed;

  const enemies = geos.filter(
    (g) =>
      g.id !== mover.id &&
      g.faction !== mover.faction &&
      g.state.hp > 0 &&
      isConsciousForTactics(g.state) &&
      !g.state.turn.flatFooted.reactionExhausted &&
      g.state.defensiveStance !== 'total_defense' &&
      !exemptEnemyIds?.has(g.id)
  );
  const allies = geos.filter(
    (g) =>
      g.id !== mover.id &&
      g.faction === mover.faction &&
      (!g.profile || g.profile.kind === 'pc') &&
      isConsciousForTactics(g.state)
  );
  const hasEscapeRoute =
    Boolean(mover.profile?.feats.includes('team_escape_route')) ||
    combat.sharedTeamFeat?.featId === 'team_escape_route';

  const triggeredEnemyIds = new Set<string>();
  let escapeRouteUsed = false;
  const aooAlerts: AoOAlert[] = [];

  let prevAnchor = startAnchor;
  for (let stepIdx = 0; stepIdx < stepAnchors.length; stepIdx += 1) {
    const nextAnchor = stepAnchors[stepIdx];
    const prevCells = getFootprintCells(prevAnchor, moverSpan);
    const nextCells = getFootprintCells(nextAnchor, moverSpan);

    const nearAllyOnPrev =
      hasEscapeRoute &&
      !escapeRouteUsed &&
      allies.some((ally) =>
        prevCells.some((pc) => ally.cells.some((ac) => cellChebyshevDist(pc, ac) <= 1))
      );

    for (const enemy of enemies) {
      if (triggeredEnemyIds.has(enemy.id)) continue;
      const wasThreatened = prevCells.some((c) => doesThreatenCell(enemy, c));
      // 若下一步是直接进入敌方自身占据格（如书包扑到目标头顶，距离=0格），不属于“离开威胁格”，不触发离开型借机
      const entersEnemySpace = nextCells.some((nc) =>
        enemy.cells.some((ec) => cellChebyshevDist(nc, ec) === 0)
      );
      const stillThreatened =
        entersEnemySpace || nextCells.some((c) => doesThreatenCell(enemy, c));

      if (wasThreatened && !stillThreatened) {
        triggeredEnemyIds.add(enemy.id);
        if (nearAllyOnPrev) {
          escapeRouteUsed = true;
          aooAlerts.push({
            cell: prevAnchor,
            stepIndex: stepIdx,
            enemyId: enemy.id,
            enemyCharId: enemy.state.charId,
            enemyName: enemy.name,
            exemptByEscapeRoute: true,
          });
        } else {
          aooAlerts.push({
            cell: prevAnchor,
            stepIndex: stepIdx,
            enemyId: enemy.id,
            enemyCharId: enemy.state.charId,
            enemyName: enemy.name,
            exemptByEscapeRoute: false,
          });
        }
      }
    }

    prevAnchor = nextAnchor;
  }

  return {
    stepAnchors,
    totalSteps,
    maxStepsAllowed,
    surplusCapRemaining,
    isOverLimit,
    isMultipleSlowdown: limits.isMultipleSlowdown,
    aooAlerts,
    hitDifficultTerrain,
    endsInDifficultTerrain,
  };
}

async function redrawRangeGridOnly(ctx: SceneMoveContext): Promise<void> {
  if (!session.active) {
    await clearAllMoveOverlays();
    return;
  }
  const evalRes = evaluatePath(ctx, []);
  const { dpi, startAnchor } = ctx;
  const meta = { [LOCAL_RANGE_OVERLAY_KEY]: true };
  const rangeItems: Item[] = [];

  const rangeCap = evalRes.maxStepsAllowed;
  if (rangeCap > 0) {
    const pad = Math.round(dpi * 0.04);
    const cellSize = dpi - pad * 2;
    for (let dx = -rangeCap; dx <= rangeCap; dx += 1) {
      for (let dy = -rangeCap; dy <= rangeCap; dy += 1) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (d === 0 || d > rangeCap) continue;

        const isSurplus = !evalRes.isMultipleSlowdown && d <= evalRes.surplusCapRemaining;
        const fill = evalRes.isMultipleSlowdown
          ? '#f59e0b'
          : isSurplus
          ? '#22c55e'
          : '#3b82f6';

        rangeItems.push(
          buildShape()
            .shapeType('RECTANGLE')
            .position({
              x: (startAnchor.x + dx) * dpi + pad,
              y: (startAnchor.y + dy) * dpi + pad,
            })
            .width(cellSize)
            .height(cellSize)
            .fillColor(fill)
            .fillOpacity(0.18)
            .strokeColor(fill)
            .strokeOpacity(0.55)
            .strokeWidth(2)
            .layer('ATTACHMENT')
            .locked(true)
            .disableHit(true)
            .metadata(meta)
            .build()
        );
      }
    }
  }

  const oldIds = session.activeRangeIds;
  if (!session.active) {
    await clearAllMoveOverlays();
    return;
  }
  if (rangeItems.length > 0) {
    await OBR.scene.local.addItems(rangeItems);
    session.activeRangeIds = rangeItems.map((i) => i.id);
    if (!session.active) {
      await clearAllMoveOverlays();
      return;
    }
  } else {
    session.activeRangeIds = [];
  }
  if (oldIds.length > 0) {
    await OBR.scene.local.deleteItems(oldIds);
  }
}

async function redrawPathOnly(): Promise<void> {
  const ctx = session.cachedCtx;
  if (!session.active || !ctx) {
    if (session.activePathIds.length > 0) {
      const toDel = session.activePathIds;
      session.activePathIds = [];
      await OBR.scene.local.deleteItems(toDel);
    }
    return;
  }

  const targets = [...session.waypoints];
  if (
    session.hoverCell &&
    (targets.length === 0 ||
      targets[targets.length - 1].x !== session.hoverCell.x ||
      targets[targets.length - 1].y !== session.hoverCell.y)
  ) {
    targets.push(session.hoverCell);
  }

  const evalRes = evaluatePath(ctx, targets);
  const { dpi, startAnchor, moverSpan } = ctx;
  const meta = { [LOCAL_PATH_OVERLAY_KEY]: true };
  const pathItems: Item[] = [];
  let previewLineColor = '#60a5fa';
  let previewStatusText = '';

  if (evalRes.stepAnchors.length > 0) {
    const lineColor = evalRes.isOverLimit
      ? '#ef4444'
      : !evalRes.isMultipleSlowdown && evalRes.totalSteps <= evalRes.surplusCapRemaining
      ? '#4ade80'
      : '#60a5fa';
    previewLineColor = lineColor;

    let prevCenter = anchorToWorldCenter(startAnchor, moverSpan, dpi);
    for (const stepAnchor of evalRes.stepAnchors) {
      const nextCenter = anchorToWorldCenter(stepAnchor, moverSpan, dpi);
      pathItems.push(
        buildLine()
          .startPosition(prevCenter)
          .endPosition(nextCenter)
          .strokeColor(lineColor)
          .strokeWidth(6)
          .layer('ATTACHMENT')
          .locked(true)
          .disableHit(true)
          .metadata(meta)
          .build()
      );
      prevCenter = nextCenter;
    }

    for (const wp of session.waypoints) {
      const wpCenter = anchorToWorldCenter(wp, moverSpan, dpi);
      pathItems.push(
        buildShape()
          .shapeType('CIRCLE')
          .position(wpCenter)
          .width(dpi * 0.24)
          .height(dpi * 0.24)
          .fillColor('#f8fafc')
          .fillOpacity(0.95)
          .strokeColor(lineColor)
          .strokeWidth(3)
          .layer('ATTACHMENT')
          .locked(true)
          .disableHit(true)
          .metadata(meta)
          .build()
      );
    }

    const endAnchor = evalRes.stepAnchors[evalRes.stepAnchors.length - 1];
    const endCenter = anchorToWorldCenter(endAnchor, moverSpan, dpi);
    const statusText = evalRes.isOverLimit
      ? `超步 ${evalRes.totalSteps}/${evalRes.maxStepsAllowed}格 (禁确认)`
      : evalRes.isMultipleSlowdown
      ? `多重减速 ${evalRes.totalSteps}/1格 (整轮)`
      : evalRes.totalSteps <= evalRes.surplusCapRemaining
      ? `${evalRes.totalSteps}/${evalRes.maxStepsAllowed}格 · 半速留余绿灯`
      : `${evalRes.totalSteps}/${evalRes.maxStepsAllowed}格 · 双击或点确认`;
    previewStatusText = statusText;

    pathItems.push(
      buildText()
        .plainText(statusText)
        .textType('PLAIN')
        .fontSize(Math.max(13, Math.round(dpi * 0.13)))
        .fontWeight(700)
        .fillColor(evalRes.isOverLimit ? '#fecaca' : '#f8fafc')
        .strokeColor('#090b10')
        .strokeWidth(4)
        .textAlign('CENTER')
        .width(dpi * 2.6)
        .position({ x: endCenter.x - dpi * 1.3, y: endCenter.y - dpi * 0.68 })
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  for (const alert of evalRes.aooAlerts) {
    const warnCenter = anchorToWorldCenter(alert.cell, moverSpan, dpi);
    const color = alert.exemptByEscapeRoute ? '#22c55e' : '#ef4444';
    pathItems.push(
      buildShape()
        .shapeType('CIRCLE')
        .position(warnCenter)
        .width(dpi * 0.72)
        .height(dpi * 0.72)
        .fillColor(color)
        .fillOpacity(0.24)
        .strokeColor(color)
        .strokeWidth(4)
        .strokeDash([8, 6])
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );

    pathItems.push(
      buildText()
        .plainText(
          alert.exemptByEscapeRoute
            ? `撤离路线免借机(${alert.enemyName})`
            : `借机预警: ${alert.enemyName}`
        )
        .textType('PLAIN')
        .fontSize(Math.max(12, Math.round(dpi * 0.115)))
        .fontWeight(700)
        .fillColor(alert.exemptByEscapeRoute ? '#86efac' : '#fca5a5')
        .strokeColor('#090b10')
        .strokeWidth(3.5)
        .textAlign('CENTER')
        .width(dpi * 2.4)
        .position({ x: warnCenter.x - dpi * 1.2, y: warnCenter.y + dpi * 0.36 })
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  const now = Date.now();
  if (evalRes.stepAnchors.length > 0) {
    const sig = JSON.stringify([
      ctx.mover.id,
      evalRes.stepAnchors,
      session.waypoints,
      previewStatusText,
      evalRes.aooAlerts.length,
    ]);
    if (sig !== lastSpectateSig && now - lastSpectateSentAt >= 90) {
      lastSpectateSig = sig;
      lastSpectateSentAt = now;
      lastSpectateWasActive = true;
      void getMovePlayerId().then((senderId) =>
        emitCrossIframeEvent({
          type: 'SPECTATE_MOVE_PREVIEW',
          active: true,
          moverTokenId: ctx.mover.id,
          moverName: ctx.mover.name,
          moverSpan,
          dpi,
          startAnchor,
          stepAnchors: evalRes.stepAnchors,
          waypoints: session.waypoints,
          lineColor: previewLineColor,
          statusText: previewStatusText,
          aooAlerts: evalRes.aooAlerts.map((a) => ({
            cell: a.cell,
            enemyName: a.enemyName,
            exemptByEscapeRoute: a.exemptByEscapeRoute,
          })),
          senderId,
        }).catch(() => {})
      );
    }
  } else if (lastSpectateWasActive) {
    void broadcastClearMovePreview(ctx.mover.id, true);
  }

  const oldIds = session.activePathIds;
  if (pathItems.length > 0) {
    await OBR.scene.local.addItems(pathItems);
    session.activePathIds = pathItems.map((i) => i.id);
  } else {
    session.activePathIds = [];
  }
  if (oldIds.length > 0) {
    await OBR.scene.local.deleteItems(oldIds);
  }
}

function schedulePathRedraw(): void {
  if (pathDrawBusy) {
    pathDrawDirty = true;
    return;
  }
  pathDrawBusy = true;
  void (async () => {
    try {
      do {
        pathDrawDirty = false;
        await redrawPathOnly();
      } while (pathDrawDirty && session.active);
    } finally {
      pathDrawBusy = false;
    }
  })();
}

async function refreshFullMoveSession(preferredTokenId: string | null): Promise<SceneMoveContext | null> {
  const mySeq = moveSessionSeq;
  if (!session.active) {
    await clearAllMoveOverlays();
    return null;
  }
  const ctx = await loadSceneMoveContext(preferredTokenId);
  if (!session.active || mySeq !== moveSessionSeq) {
    await clearAllMoveOverlays();
    return null;
  }
  session.cachedCtx = ctx;
  session.moverTokenId = ctx?.mover.id ?? null;
  if (!ctx) {
    await clearAllMoveOverlays();
    return null;
  }
  await redrawRangeGridOnly(ctx);
  if (!session.active || mySeq !== moveSessionSeq) {
    await clearAllMoveOverlays();
    return null;
  }
  schedulePathRedraw();
  return ctx;
}

async function executePlannedMoveSteps(
  ctx: SceneMoveContext,
  targets: GridCell[],
  exemptEnemyIds?: ReadonlySet<string>,
  clampToRemaining = false
): Promise<void> {
  const evalRes = evaluatePath(ctx, targets, exemptEnemyIds);
  if (evalRes.totalSteps === 0) return;

  let plannedAnchors = evalRes.stepAnchors;
  let plannedTotalSteps = evalRes.totalSteps;

  if (evalRes.isOverLimit) {
    if (clampToRemaining) {
      if (evalRes.maxStepsAllowed <= 0) {
        await OBR.notification.show('剩余移动标尺不足，停止在当前位置', 'INFO');
        return;
      }
      plannedAnchors = evalRes.stepAnchors.slice(0, evalRes.maxStepsAllowed);
      plannedTotalSteps = plannedAnchors.length;
    } else {
      await OBR.notification.show(
        `总步数 ${evalRes.totalSteps} 格超出本轮剩余标尺 (${evalRes.maxStepsAllowed} 格)，禁止确认！`,
        'ERROR'
      );
      return;
    }
  }

  const triggeredAoos = evalRes.aooAlerts.filter(
    (a) => !a.exemptByEscapeRoute && a.stepIndex < plannedTotalSteps
  );
  const exemptAoos = evalRes.aooAlerts.filter(
    (a) => a.exemptByEscapeRoute && a.stepIndex < plannedTotalSteps
  );

  // 遇到红圈（非豁免借机）时：急停在第一个红圈格，暂存剩余路径并立即弹借机确认窗
  if (triggeredAoos.length > 0) {
    const firstStopIdx = Math.min(...triggeredAoos.map((a) => a.stepIndex));
    const alertsAtStop = triggeredAoos.filter((a) => a.stepIndex === firstStopIdx);
    const remainingAnchors = plannedAnchors.slice(firstStopIdx);

    if (firstStopIdx > 0) {
      const stopAnchor = plannedAnchors[firstStopIdx - 1];
      const stopCenter = anchorToWorldCenter(stopAnchor, ctx.moverSpan, ctx.dpi);
      const stopCells = getFootprintCells(stopAnchor, ctx.moverSpan);
      const moverFlying = Boolean(
        ctx.mover.state.flying || (ctx.mover.state.extraBadges ?? []).includes('flying')
      );
      const stopOnDifficult = moverFlying
        ? false
        : doesFootprintHitDifficultTerrain(stopCells, ctx.difficultCells);

      markProgrammaticTokenMove(ctx.mover.id);
      await OBR.scene.items.updateItems([ctx.mover.id], (drafts) => {
        for (const item of drafts) {
          item.position = stopCenter;
        }
      });

      const partialTurn = pushUndoSnapshot(ctx.mover.state.turn);
      partialTurn.distanceMoved += firstStopIdx;
      partialTurn.moveUsed = true;

      const partialState: TokenCombatMetadata = {
        ...ctx.mover.state,
        turn: partialTurn,
        inDifficultTerrain: moverFlying
          ? false
          : ctx.difficultCells.size > 0
          ? stopOnDifficult
          : ctx.mover.state.inDifficultTerrain,
      };
      await writeTokenCombat(ctx.mover.id, () => partialState);
      await syncTokenHud(ctx.mover.id, partialState, {
        profile: ctx.mover.profile,
        combatRound: ctx.combat.round,
        ...(ctx.combat.active ? { combatActive: true } : {}),
      });
      await syncCarriedAllyAfterMove(ctx, stopCenter);
    }

    const attackerIds = Array.from(new Set(alertsAtStop.map((a) => a.enemyId)));
    const attackerCharIds = Array.from(
      new Set(alertsAtStop.map((a) => a.enemyCharId).filter(Boolean))
    );
    const attackerNames = Array.from(new Set(alertsAtStop.map((a) => a.enemyName)));
    const pauseId = `pause_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const eventId = `aoo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nextExempt = Array.from(
      new Set([...(exemptEnemyIds ? Array.from(exemptEnemyIds) : []), ...attackerIds])
    );

    pausedMove = {
      pauseId,
      moverTokenId: ctx.mover.id,
      remainingAnchors,
      exemptEnemyIds: nextExempt,
    };

    const reason = `触发借机（已走 ${firstStopIdx} 格，剩余 ${remainingAnchors.length} 格待续）`;
    await broadcastLog(
      'turn',
      `${ctx.mover.name} 在借机触发点停下，等待借机确认`,
      `可借机拦截：${attackerNames.join('、')}；已走 ${firstStopIdx} 格，剩余 ${remainingAnchors.length} 格`
    );

    try {
      await openScaledModal({
        id: POPOVER_IDS.MODAL_ROUTER,
        url: resolveExtensionUrl('modal', {
          modal: 'aoo_prompt',
          eventId,
          provokerId: ctx.mover.id,
          attackers: attackerIds.join(','),
          reason,
          pauseId,
          remainingSteps: String(remainingAnchors.length),
        }),
        width: 580,
        height: 640,
      });
    } catch {
      // ignore local modal error
    }

    try {
      const myId = await OBR.player.getId();
      await emitCrossIframeEvent({
        type: 'OPEN_AOO_MODAL',
        eventId,
        provokerId: ctx.mover.id,
        provokerCharId: ctx.mover.state.charId,
        attackerIds,
        attackerCharIds,
        reason,
        pauseId,
        remainingSteps: remainingAnchors.length,
        senderId: myId,
      });
    } catch {
      // ignore broadcast error
    }

    void broadcastClearMovePreview(ctx.mover.id, true);
    session.waypoints = [];
    session.hoverCell = null;
    await clearAllMoveOverlays();
    return;
  }

  // 无新红圈阻挡：检查沿途是否踏入激活的架枪警戒格（若有则精准急停在踏入该警戒格的位置）
  let watchZoneStopNote = '';
  if (!evalRes.isMultipleSlowdown && plannedAnchors.length > 0) {
    const activeCellWatchers = ctx.geos.filter((g) => {
      if (g.id === ctx.mover.id || g.state.hp <= 0) return false;
      const ra = g.state.readyAction;
      if (!ra?.active || ra.watchTriggerKind !== 'enter_cell' || !ra.watchCell) return false;
      if (ra.watchTargetId === '__any_ally__') return g.faction === ctx.mover.faction;
      if (ra.watchTargetId) return ra.watchTargetId === ctx.mover.id;
      return g.faction !== ctx.mover.faction;
    });

    if (activeCellWatchers.length > 0) {
      let prevInSet = new Set<string>();
      for (const w of activeCellWatchers) {
        if (doesTokenFootprintHitWatchZone(ctx.startAnchor, ctx.moverSpan, w.state.readyAction!.watchCell!)) {
          prevInSet.add(w.id);
        }
      }
      for (let idx = 0; idx < plannedAnchors.length; idx += 1) {
        const anchor = plannedAnchors[idx];
        const stepCenter = anchorToWorldCenter(anchor, ctx.moverSpan, ctx.dpi);
        const curInSet = new Set<string>();
        let hitWatcher: TokenGeo | undefined;

        for (const w of activeCellWatchers) {
          const zone = w.state.readyAction!.watchCell!;
          if (doesTokenFootprintHitWatchZone(anchor, ctx.moverSpan, zone)) {
            curInSet.add(w.id);
            const hadBeenInside = prevInSet.has(w.id);
            const blocked = ctx.blockingWalls.some((wall) =>
              segmentIntersectsWall(w.position, stepCenter, wall)
            );
            if (!hadBeenInside && !blocked && !hitWatcher) {
              hitWatcher = w;
            }
          }
        }
        prevInSet = curInSet;
        if (hitWatcher) {
          if (idx < plannedAnchors.length - 1) {
            plannedAnchors = plannedAnchors.slice(0, idx + 1);
            plannedTotalSteps = plannedAnchors.length;
          }
          const zLabel = formatWatchZoneLabel(hitWatcher.state.readyAction!.watchCell!);
          watchZoneStopNote = `踏入【${hitWatcher.name}】的${zLabel}，触发警戒急停`;
          break;
        }
      }
    }
  }

  pausedMove = null;
  const destAnchor = plannedAnchors[plannedAnchors.length - 1];
  const destCenter = anchorToWorldCenter(destAnchor, ctx.moverSpan, ctx.dpi);
  const destCells = getFootprintCells(destAnchor, ctx.moverSpan);
  const moverFlying = Boolean(
    ctx.mover.state.flying || (ctx.mover.state.extraBadges ?? []).includes('flying')
  );
  const destOnDifficult = moverFlying
    ? false
    : doesFootprintHitDifficultTerrain(destCells, ctx.difficultCells);

  markProgrammaticTokenMove(ctx.mover.id);
      await OBR.scene.items.updateItems([ctx.mover.id], (drafts) => {
    for (const item of drafts) {
      item.position = destCenter;
    }
  });

  const nextTurn = pushUndoSnapshot(ctx.mover.state.turn);
  if (evalRes.isMultipleSlowdown) {
    nextTurn.fullRoundUsed = true;
    nextTurn.standardUsed = true;
    nextTurn.moveUsed = true;
    nextTurn.distanceMoved += 1;
  } else {
    nextTurn.distanceMoved += plannedTotalSteps;
    nextTurn.moveUsed = true;
  }

  const nextState: TokenCombatMetadata = {
    ...ctx.mover.state,
    turn: nextTurn,
    inDifficultTerrain: moverFlying
      ? false
      : ctx.difficultCells.size > 0
      ? destOnDifficult
      : ctx.mover.state.inDifficultTerrain,
  };

  await writeTokenCombat(ctx.mover.id, () => nextState);
  await syncTokenHud(ctx.mover.id, nextState, {
    profile: ctx.mover.profile,
    combatRound: ctx.combat.round,
    ...(ctx.combat.active ? { combatActive: true } : {}),
  });
  await syncCarriedAllyAfterMove(ctx, destCenter);

  const notes: string[] = [];
  let exhaustedMoveAfterStep = evalRes.isMultipleSlowdown;
  if (evalRes.isMultipleSlowdown) {
    notes.push('多重减速下消耗整轮动作艰难挪动 1 格');
  } else {
    const newTotal = nextTurn.distanceMoved;
    const limitsAfter = deriveTurnLimits({
      token: nextState,
      profile: ctx.mover.profile,
      nearbyHumanAllies: ctx.nearbyHumanAllies,
      isSurpriseRound: ctx.combat.active && ctx.combat.round === 0,
      receivingSharedTeamFeat: Boolean(ctx.combat.sharedTeamFeat),
    });
    exhaustedMoveAfterStep = limitsAfter.remainingMoveGrids <= 0;
    notes.push(`累计步数 ${newTotal}/${limitsAfter.maxAllowedMoveNow} 格`);
    if (limitsAfter.isHalfMoveSurplusActive) {
      notes.push('触发【半速留余】：可免费附带 1 次非距离移动动作');
    }
  }
  if (exemptAoos.length > 0) {
    notes.push(`撤离路线免疫借机：${exemptAoos.map((a) => a.enemyName).join('、')}`);
  }
  if (watchZoneStopNote) {
    notes.push(watchZoneStopNote);
  }

  await broadcastLog(
    'turn',
    `${ctx.mover.name} 战术移动 ${plannedTotalSteps} 格`,
    notes.join('；')
  );

  void broadcastClearMovePreview(ctx.mover.id, true);
  session.waypoints = [];
  session.hoverCell = null;
  if (exhaustedMoveAfterStep) {
    await exitTacticalMoveTool();
    return;
  }
  try {
    await refreshFullMoveSession(ctx.mover.id);
  } catch {
    // ignore refresh error
  }
}

export async function handleResumePausedMove(
  pauseId: string,
  action: 'resume' | 'cancel',
  moverTokenId?: string
): Promise<void> {
  if (!pauseId || handledPauseIds.has(pauseId)) {
    if (
      action === 'cancel' &&
      session.active &&
      (!moverTokenId || !session.moverTokenId || session.moverTokenId === moverTokenId)
    ) {
      await exitTacticalMoveTool();
    }
    return;
  }
  if (!pausedMove || pausedMove.pauseId !== pauseId) {
    if (
      action === 'cancel' &&
      session.active &&
      (!moverTokenId || !session.moverTokenId || session.moverTokenId === moverTokenId)
    ) {
      await exitTacticalMoveTool();
    }
    return;
  }
  handledPauseIds.add(pauseId);
  if (handledPauseIds.size > 60) handledPauseIds.clear();

  const current = pausedMove;
  pausedMove = null;

  if (action === 'cancel') {
    // 若在起脚 0 格即被借机绊摔/擒抱/失能截停且尚未扣除本轮移动动作，补扣 moveUsed
    try {
      const cancelCtx = await loadSceneMoveContext(current.moverTokenId);
      if (cancelCtx) {
        const st = cancelCtx.mover.state;
        const intercepted =
          st.hp <= 0 ||
          st.statuses.some(
            (s) =>
              s.id === 'prone' ||
              s.id === 'grappled' ||
              s.id === 'pinned' ||
              s.id === 'dazed' ||
              s.id === 'helpless' ||
              s.id === 'paralyzed'
          );
        if (intercepted && !st.turn.moveUsed) {
          const nextTurn = pushUndoSnapshot(st.turn);
          nextTurn.moveUsed = true;
          nextTurn.turnRecords = [
            ...(nextTurn.turnRecords ?? []),
            '移动起脚即被借机截停（消耗移动动作）',
          ];
          const updated: TokenCombatMetadata = { ...st, turn: nextTurn };
          await writeTokenCombat(current.moverTokenId, () => updated);
          await syncTokenHud(current.moverTokenId, updated, {
            profile: cancelCtx.mover.profile,
            combatRound: cancelCtx.combat.round,
            ...(cancelCtx.combat.active ? { combatActive: true } : {}),
          });
        }
      }
    } catch {
      // ignore
    }
    await exitTacticalMoveTool();
    await OBR.notification.show('已在借机触发点停下，取消剩余移动路径', 'INFO');
    return;
  }

  const ctx = await loadSceneMoveContext(current.moverTokenId);
  if (!ctx) {
    await exitTacticalMoveTool();
    return;
  }

  const blocked =
    ctx.mover.state.hp <= 0 ||
    ctx.mover.state.statuses.some(
      (st) =>
        st.id === 'prone' ||
        st.id === 'grappled' ||
        st.id === 'pinned' ||
        st.id === 'helpless' ||
        st.id === 'paralyzed' ||
        st.id === 'dying' ||
        st.id === 'dazed'
    );

  if (blocked) {
    await exitTacticalMoveTool();
    await broadcastLog(
      'status',
      `${ctx.mover.name} 后续移动已被借机打断`,
      '目标已在借机触发点陷入俯卧/擒抱/失能，停止在当前位置'
    );
    return;
  }

  await executePlannedMoveSteps(
    ctx,
    current.remainingAnchors,
    new Set(current.exemptEnemyIds),
    true
  );
}

export async function confirmTacticalMove(): Promise<void> {
  const ctx = await loadSceneMoveContext(session.moverTokenId);
  if (!ctx) {
    await OBR.notification.show('未找到可移动的已绑定棋子', 'WARNING');
    return;
  }

  const targets = [...session.waypoints];
  if (targets.length === 0 && session.hoverCell) {
    targets.push(session.hoverCell);
  }
  if (targets.length === 0) {
    await OBR.notification.show('请先在地图上左键点击规划至少 1 个路径点', 'INFO');
    return;
  }

  pausedMove = null;
  await executePlannedMoveSteps(ctx, targets);
}

export async function activateTacticalMoveTool(): Promise<void> {
  await OBR.tool.activateTool(TACTICAL_MOVE_TOOL_ID);
}

export async function exitTacticalMoveTool(): Promise<void> {
  moveSessionSeq += 1;
  void broadcastClearMovePreview(session.moverTokenId ?? '', true);
  session.active = false;
  session.moverTokenId = null;
  session.cachedCtx = null;
  session.waypoints = [];
  session.hoverCell = null;
  await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_MOVE_ID).catch(() => {});
  await clearAllMoveOverlays();
  try {
    await OBR.tool.activateTool(OBR_DEFAULT_MOVE_TOOL_ID);
  } catch {
    // 忽略宿主版本差异
  }
}

export async function exitTacticalMoveToolIfActive(nextFocusTokenId?: string): Promise<void> {
  if (!session.active) return;
  if (nextFocusTokenId && session.moverTokenId && session.moverTokenId === nextFocusTokenId) {
    return;
  }
  pausedMove = null;
  await exitTacticalMoveTool();
}

export async function renderSpectatorMovePreview(
  payload: Extract<BroadcastPayload, { type: 'SPECTATE_MOVE_PREVIEW' }>
): Promise<void> {
  if (!payload.active || payload.stepAnchors.length === 0) {
    await clearSpectatorMovePreviewLocal();
    return;
  }

  const mySeq = ++spectatorRenderSeq;
  if (spectatorStaleTimer) {
    clearTimeout(spectatorStaleTimer);
    spectatorStaleTimer = null;
  }

  const prevTracked = spectatorOverlayIds;

  const { dpi, startAnchor, moverSpan, lineColor } = payload;
  const meta = { [LOCAL_SPECTATE_PATH_KEY]: true };
  const items: Item[] = [];

  let prevCenter = anchorToWorldCenter(startAnchor, moverSpan, dpi);
  for (const stepAnchor of payload.stepAnchors) {
    const nextCenter = anchorToWorldCenter(stepAnchor, moverSpan, dpi);
    items.push(
      buildLine()
        .startPosition(prevCenter)
        .endPosition(nextCenter)
        .strokeColor(lineColor)
        .strokeOpacity(0.75)
        .strokeWidth(5)
        .strokeDash([10, 6])
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
    prevCenter = nextCenter;
  }

  for (const wp of payload.waypoints) {
    const wpCenter = anchorToWorldCenter(wp, moverSpan, dpi);
    items.push(
      buildShape()
        .shapeType('CIRCLE')
        .position(wpCenter)
        .width(dpi * 0.22)
        .height(dpi * 0.22)
        .fillColor('#f8fafc')
        .fillOpacity(0.85)
        .strokeColor(lineColor)
        .strokeWidth(2.5)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  const endAnchor = payload.stepAnchors[payload.stepAnchors.length - 1];
  const endCenter = anchorToWorldCenter(endAnchor, moverSpan, dpi);
  const cleanStatus = payload.statusText.replace(/\s*·\s*双击或点确认/, '');
  items.push(
    buildText()
      .plainText(`[观战] ${payload.moverName}: ${cleanStatus}`)
      .textType('PLAIN')
      .fontSize(Math.max(12, Math.round(dpi * 0.12)))
      .fontWeight(700)
      .fillColor('#fef08a')
      .strokeColor('#090b10')
      .strokeWidth(3.5)
      .textAlign('CENTER')
      .width(dpi * 3.0)
      .position({ x: endCenter.x - dpi * 1.5, y: endCenter.y - dpi * 0.68 })
      .layer('ATTACHMENT')
      .locked(true)
      .disableHit(true)
      .metadata(meta)
      .build()
  );

  for (const alert of payload.aooAlerts) {
    const warnCenter = anchorToWorldCenter(alert.cell, moverSpan, dpi);
    const color = alert.exemptByEscapeRoute ? '#22c55e' : '#ef4444';
    items.push(
      buildShape()
        .shapeType('CIRCLE')
        .position(warnCenter)
        .width(dpi * 0.7)
        .height(dpi * 0.7)
        .fillColor(color)
        .fillOpacity(0.2)
        .strokeColor(color)
        .strokeWidth(3.5)
        .strokeDash([8, 6])
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
    items.push(
      buildText()
        .plainText(
          alert.exemptByEscapeRoute
            ? `撤离免借机(${alert.enemyName})`
            : `借机预警: ${alert.enemyName}`
        )
        .textType('PLAIN')
        .fontSize(Math.max(11, Math.round(dpi * 0.11)))
        .fontWeight(700)
        .fillColor(alert.exemptByEscapeRoute ? '#86efac' : '#fca5a5')
        .strokeColor('#090b10')
        .strokeWidth(3)
        .textAlign('CENTER')
        .width(dpi * 2.4)
        .position({ x: warnCenter.x - dpi * 1.2, y: warnCenter.y + dpi * 0.36 })
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .metadata(meta)
        .build()
    );
  }

  const newIds = items.map((i) => i.id);
  const newIdSet = new Set(newIds);
  try {
    await OBR.scene.local.addItems(items);
    if (mySeq !== spectatorRenderSeq) {
      await OBR.scene.local.deleteItems(newIds).catch(() => {});
      return;
    }
    spectatorOverlayIds = newIds;
  } catch {
    spectatorOverlayIds = [];
    return;
  }

  try {
    const existingAll = await OBR.scene.local.getItems((it) =>
      Boolean(it.metadata[LOCAL_SPECTATE_PATH_KEY])
    );
    const staleIds = Array.from(
      new Set([
        ...prevTracked.filter((id) => !newIdSet.has(id)),
        ...existingAll.map((i) => i.id).filter((id) => !newIdSet.has(id)),
      ])
    );
    if (staleIds.length > 0) {
      await OBR.scene.local.deleteItems(staleIds).catch(() => {});
    }
  } catch {
    if (prevTracked.length > 0) {
      await OBR.scene.local.deleteItems(prevTracked).catch(() => {});
    }
  }

  spectatorStaleTimer = setTimeout(() => {
    void clearSpectatorMovePreviewLocal();
  }, 12000);
}

export async function registerTacticalMoveTool(): Promise<void> {
  const moveIcon = new URL('icons/move-tool.svg', window.location.href).toString();
  const appIcon = new URL('icons/app-icon.svg', window.location.href).toString();

  await OBR.tool.create({
    id: TACTICAL_MOVE_TOOL_ID,
    icons: [
      {
        icon: moveIcon,
        label: '孟子战术移动 (路径点/借机预警)',
      },
    ],
    defaultMode: TACTICAL_MOVE_MODE_ID,
  });

  await OBR.tool.createMode({
    id: TACTICAL_MOVE_MODE_ID,
    icons: [
      {
        icon: moveIcon,
        label: '路径点移动 (左键加点 · 双击确认 · 右键菜单/Esc退出)',
        filter: {
          activeTools: [TACTICAL_MOVE_TOOL_ID],
        },
      },
    ],
    preventDrag: { dragging: true },
    onActivate: async () => {
      moveSessionSeq += 1;
      session.active = true;
      session.waypoints = [];
      session.hoverCell = null;
      await clearAllMoveOverlays();
      await OBR.contextMenu.create({
        id: CONTEXT_MENU_CANCEL_MOVE_ID,
        icons: [
          {
            icon: moveIcon,
            label: '取消并退出战术移动',
          },
        ],
        onClick: async () => {
          await exitTacticalMoveTool();
        },
      });
      const ctx = await refreshFullMoveSession(null);
      if (ctx) {
        await OBR.notification.show(
          `战术移动已就绪 [${ctx.mover.name}]：左键加点，双击确认；右键棋子/地图或按 Esc 退出移动`,
          'INFO'
        );
      } else {
        await OBR.notification.show('请先点击地图上已绑定的角色棋子作为移动者', 'WARNING');
      }
    },
    onDeactivate: async () => {
      moveSessionSeq += 1;
      void broadcastClearMovePreview(session.moverTokenId ?? '', true);
      session.active = false;
      session.moverTokenId = null;
      session.cachedCtx = null;
      session.waypoints = [];
      session.hoverCell = null;
      await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_MOVE_ID).catch(() => {});
      await clearAllMoveOverlays();
    },
    onToolClick: async (_context, event) => {
      if (event.target && session.waypoints.length === 0) {
        const targetMeta = event.target.metadata[META_KEYS.TOKEN_STATE] as
          | TokenCombatMetadata
          | undefined;
        if (targetMeta && event.target.id !== session.moverTokenId) {
          await OBR.player.select([event.target.id]);
          await refreshFullMoveSession(event.target.id);
          return;
        }
      }

      const ctx = session.cachedCtx ?? (await refreshFullMoveSession(session.moverTokenId));
      if (!ctx) return;

      const clickedAnchor = getAnchorCell(event.pointerPosition, ctx.moverSpan, ctx.dpi);
      const last =
        session.waypoints.length > 0
          ? session.waypoints[session.waypoints.length - 1]
          : ctx.startAnchor;

      if (clickedAnchor.x === last.x && clickedAnchor.y === last.y) {
        return;
      }

      session.waypoints = [...session.waypoints, clickedAnchor];
      schedulePathRedraw();
    },
    onToolMove: async (_context, event) => {
      const ctx = session.cachedCtx;
      if (!session.active || !ctx) return;
      const nextHover = getAnchorCell(event.pointerPosition, ctx.moverSpan, ctx.dpi);
      if (
        session.hoverCell &&
        session.hoverCell.x === nextHover.x &&
        session.hoverCell.y === nextHover.y
      ) {
        return;
      }
      session.hoverCell = nextHover;
      schedulePathRedraw();
    },
    onToolDoubleClick: async () => {
      await confirmTacticalMove();
    },
    onKeyDown: async (_context, event) => {
      if (event.key === 'Escape') {
        if (session.waypoints.length > 0) {
          session.waypoints = [];
          session.hoverCell = null;
          schedulePathRedraw();
        } else {
          await exitTacticalMoveTool();
        }
      } else if (event.key === 'Backspace') {
        session.waypoints = session.waypoints.slice(0, -1);
        schedulePathRedraw();
      } else if (event.key === 'Enter') {
        await confirmTacticalMove();
      }
    },
  });

  await OBR.tool.createAction({
    id: ACTION_CONFIRM_MOVE_ID,
    icons: [
      {
        icon: appIcon,
        label: '确认移动',
        filter: { activeTools: [TACTICAL_MOVE_TOOL_ID] },
      },
    ],
    onClick: async () => {
      await confirmTacticalMove();
    },
  });

  await OBR.tool.createAction({
    id: ACTION_UNDO_WAYPOINT_ID,
    icons: [
      {
        icon: moveIcon,
        label: '↶ 撤销上一路点',
        filter: { activeTools: [TACTICAL_MOVE_TOOL_ID] },
      },
    ],
    onClick: async () => {
      session.waypoints = session.waypoints.slice(0, -1);
      schedulePathRedraw();
    },
  });

  await OBR.tool.createAction({
    id: ACTION_CLEAR_PATH_ID,
    icons: [
      {
        icon: moveIcon,
        label: '清空路径',
        filter: { activeTools: [TACTICAL_MOVE_TOOL_ID] },
      },
    ],
    onClick: async () => {
      session.waypoints = [];
      session.hoverCell = null;
      schedulePathRedraw();
    },
  });

  await OBR.tool.createAction({
    id: ACTION_EXIT_MOVE_ID,
    icons: [
      {
        icon: moveIcon,
        label: '退出移动模式 (切回箭头)',
        filter: { activeTools: [TACTICAL_MOVE_TOOL_ID] },
      },
    ],
    onClick: async () => {
      await exitTacticalMoveTool();
    },
  });
}