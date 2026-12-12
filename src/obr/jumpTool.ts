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
  type TokenCombatMetadata,
} from '../types/metadata';
import {
  doesThreatenCell,
  isConsciousForTactics,
  type GridCell,
  type TokenGeo,
  type WorldPoint,
} from '../geometry/gridMath';
import { extractSceneEnvironment, type WallSegment } from '../geometry/parasiticAdapter';
import {
  collectDifficultTerrainCellSet,
  doesFootprintHitDifficultTerrain,
} from '../rules/difficultTerrain';
import {
  computeJumpProfile,
  evaluateJumpLanding,
  sampleJumpArcPoints,
  type JumpProfile,
} from '../rules/jumpRules';
import { computeCarriedTokenPosition } from '../rules/carryRules';
import { deriveTurnLimits, pushUndoSnapshot } from '../rules/actionStateMachine';
import { addOrRefreshStatus } from '../rules/statusRules';
import { formatRollSummary, isSuccessLevel, rollCoCCheck, rollDie } from '../rules/diceEngine';
import {
  extractRoomRoster,
  extractSceneCombat,
  writeTokenCombat,
} from './storage';
import { broadcastLog, broadcastSfx } from './broadcast';
import { syncTokenHud } from './tokenHudRenderer';
import { markProgrammaticTokenMove } from './plGuardRuntime';
import { commitDamageToToken } from './damagePipeline';

export const TACTICAL_JUMP_TOOL_ID = 'mzb/tactical-jump-tool';
const TACTICAL_JUMP_MODE_ID = 'mzb/tactical-jump-mode';
const ACTION_EXIT_JUMP_ID = 'mzb/jump-exit';
const CONTEXT_MENU_CANCEL_JUMP_ID = 'mzb/ctx-cancel-jump';
const LOCAL_JUMP_RANGE_KEY = 'mzb/local-jump-range';
const LOCAL_JUMP_ARC_KEY = 'mzb/local-jump-arc';
const OBR_DEFAULT_MOVE_TOOL_ID = 'rodeo.owl.tool.move';

interface JumpSceneContext {
  dpi: number;
  roster: RoomRosterMetadata;
  combat: SceneCombatMetadata;
  geos: TokenGeo[];
  mover: TokenGeo;
  moverSpan: number;
  startAnchor: GridCell;
  startCenter: WorldPoint;
  jumpProfile: JumpProfile;
  walls: WallSegment[];
  occupiedCellKeys: Set<string>;
  difficultCells: Set<string>;
}

const jumpSession: {
  active: boolean;
  moverTokenId: string | null;
  ctx: JumpSceneContext | null;
  hoverAnchor: GridCell | null;
  rangeIds: string[];
  arcIds: string[];
  executing: boolean;
} = {
  active: false,
  moverTokenId: null,
  ctx: null,
  hoverAnchor: null,
  rangeIds: [],
  arcIds: [],
  executing: false,
};

let arcDrawBusy = false;
let arcDrawDirty = false;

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

async function clearJumpRangeOverlays(): Promise<void> {
  const ids = jumpSession.rangeIds;
  jumpSession.rangeIds = [];
  try {
    const matched = await OBR.scene.local.getItems((it) => Boolean(it.metadata[LOCAL_JUMP_RANGE_KEY]));
    const delIds = Array.from(new Set([...ids, ...matched.map((i) => i.id)]));
    if (delIds.length > 0) {
      await OBR.scene.local.deleteItems(delIds).catch(() => {});
    }
  } catch {
    // ignore
  }
}

async function clearJumpArcOverlays(): Promise<void> {
  const ids = jumpSession.arcIds;
  jumpSession.arcIds = [];
  try {
    const matched = await OBR.scene.local.getItems((it) => Boolean(it.metadata[LOCAL_JUMP_ARC_KEY]));
    const delIds = Array.from(new Set([...ids, ...matched.map((i) => i.id)]));
    if (delIds.length > 0) {
      await OBR.scene.local.deleteItems(delIds).catch(() => {});
    }
  } catch {
    // ignore
  }
}

async function clearAllJumpOverlays(): Promise<void> {
  await Promise.all([clearJumpRangeOverlays(), clearJumpArcOverlays()]);
}

async function buildJumpSceneContext(preferredTokenId?: string | null): Promise<JumpSceneContext | null> {
  const ready = await OBR.scene.isReady();
  if (!ready) return null;

  const [dpi, roomMeta, sceneMeta, items, selection] = await Promise.all([
    OBR.scene.grid.getDpi().catch(() => 150),
    OBR.room.getMetadata(),
    OBR.scene.getMetadata(),
    OBR.scene.items.getItems(),
    OBR.player.getSelection().catch(() => [] as string[]),
  ]);

  const safeDpi = Math.max(10, dpi);
  const roster = extractRoomRoster(roomMeta);
  const combat = extractSceneCombat(sceneMeta);
  const sceneEnv = extractSceneEnvironment(items, safeDpi);
  const difficultCells = collectDifficultTerrainCellSet(items, safeDpi);

  const geos: TokenGeo[] = [];
  const itemById = new Map<string, Item>();
  for (const it of items) {
    itemById.set(it.id, it);
    if (it.layer !== 'CHARACTER') continue;
    const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!st || st.version !== 1) continue;
    const profile: CharacterProfile | undefined = roster.characters[st.charId];
    const sizeGrids = profile?.sizeGrids ?? 1;
    const span = computeItemSpanGrids(it, sizeGrids, safeDpi);
    const anchor = getAnchorCell(it.position, span, safeDpi);
    geos.push({
      id: it.id,
      name: st.customName ?? profile?.name ?? it.name ?? it.id.slice(0, 6),
      position: it.position,
      gx: it.position.x / safeDpi,
      gy: it.position.y / safeDpi,
      sizeGrids,
      visualSpanGrids: span,
      faction: st.faction,
      state: st,
      profile,
      cells: getFootprintCells(anchor, span),
    });
  }

  let mover: TokenGeo | undefined;
  if (preferredTokenId) {
    mover = geos.find((g) => g.id === preferredTokenId);
  }
  if (!mover && selection && selection.length > 0) {
    mover = geos.find((g) => selection.includes(g.id));
  }
  if (!mover && combat.active && combat.entries[combat.activeIndex]) {
    mover = geos.find((g) => g.id === combat.entries[combat.activeIndex].tokenId);
  }
  if (!mover) return null;

  const moverItem = itemById.get(mover.id);
  const moverSpan = moverItem
    ? computeItemSpanGrids(moverItem, mover.sizeGrids, safeDpi)
    : mover.visualSpanGrids;
  const startAnchor = getAnchorCell(mover.position, moverSpan, safeDpi);
  const startCenter = anchorToWorldCenter(startAnchor, moverSpan, safeDpi);

  const jumpProfile = computeJumpProfile(mover.profile, mover.state);

  // 收集其他存活/占格单位的占据格（排除自身与当前携行中的队友）
  const carriedId = mover.state.carryingAlly?.targetTokenId;
  const occupiedCellKeys = new Set<string>();
  for (const g of geos) {
    if (g.id === mover.id || g.id === carriedId) continue;
    if (g.state.hp <= 0 && (g.state.extraBadges ?? []).includes('dead')) continue;
    for (const c of g.cells) {
      occupiedCellKeys.add(`${c.x},${c.y}`);
    }
  }

  return {
    dpi: safeDpi,
    roster,
    combat,
    geos,
    mover,
    moverSpan,
    startAnchor,
    startCenter,
    jumpProfile,
    walls: sceneEnv.walls,
    occupiedCellKeys,
    difficultCells,
  };
}

async function renderJumpRangeRings(ctx: JumpSceneContext): Promise<void> {
  await clearJumpRangeOverlays();
  if (!ctx.jumpProfile.canJump) return;

  const { dpi, startCenter, moverSpan, jumpProfile } = ctx;
  const overlays: Item[] = [];
  const baseRadiusPx = (moverSpan * 0.5) * dpi;

  // 外圈：极限飞跃距（琥珀黄虚线圆）
  if (jumpProfile.maxGrids > jumpProfile.safeGrids) {
    const maxRadius = (jumpProfile.maxGrids + 0.45) * dpi + baseRadiusPx * 0.35;
    const maxRing = buildShape()
      .shapeType('CIRCLE')
      .width(maxRadius * 2)
      .height(maxRadius * 2)
      .position(startCenter)
      .fillColor('#f59e0b')
      .fillOpacity(0.08)
      .strokeColor('#fbbf24')
      .strokeOpacity(0.85)
      .strokeWidth(3)
      .strokeDash([10, 6])
      .layer('DRAWING')
      .locked(true)
      .disableHit(true)
      .metadata({ [LOCAL_JUMP_RANGE_KEY]: true })
      .build();
    overlays.push(maxRing);
  }

  // 内圈：安全免检定跳距（亮绿实线/虚线圆）
  const safeRadius = (jumpProfile.safeGrids + 0.45) * dpi + baseRadiusPx * 0.35;
  const safeRing = buildShape()
    .shapeType('CIRCLE')
    .width(safeRadius * 2)
    .height(safeRadius * 2)
    .position(startCenter)
    .fillColor('#22c55e')
    .fillOpacity(0.11)
    .strokeColor('#4ade80')
    .strokeOpacity(0.95)
    .strokeWidth(3.5)
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata({ [LOCAL_JUMP_RANGE_KEY]: true })
    .build();
  overlays.push(safeRing);

  await OBR.scene.local.addItems(overlays);
  jumpSession.rangeIds = overlays.map((i) => i.id);
}

async function renderJumpArcPreviewNow(): Promise<void> {
  const ctx = jumpSession.ctx;
  const hover = jumpSession.hoverAnchor;
  if (!jumpSession.active || !ctx || !hover) {
    await clearJumpArcOverlays();
    return;
  }

  const targetCenter = anchorToWorldCenter(hover, ctx.moverSpan, ctx.dpi);
  const evalRes = evaluateJumpLanding({
    startAnchor: ctx.startAnchor,
    targetAnchor: hover,
    startCenter: ctx.startCenter,
    targetCenter,
    jumpProfile: ctx.jumpProfile,
    walls: ctx.walls,
    occupiedCellKeys: ctx.occupiedCellKeys,
    moverSpan: ctx.moverSpan,
  });

  const color = !evalRes.valid
    ? '#ef4444'
    : evalRes.requiresCheck
    ? '#f59e0b'
    : '#22c55e';

  const arcPts = sampleJumpArcPoints(ctx.startCenter, targetCenter, ctx.dpi, 14);
  const overlays: Item[] = [];

  // 绘制 BG3 风格抛物线虚线弧
  for (let i = 0; i < arcPts.length - 1; i += 1) {
    const seg = buildLine()
      .startPosition(arcPts[i])
      .endPosition(arcPts[i + 1])
      .strokeColor(color)
      .strokeOpacity(evalRes.valid ? 0.95 : 0.7)
      .strokeWidth(Math.max(3, ctx.dpi * 0.032))
      .strokeDash(evalRes.valid ? [10, 6] : [5, 7])
      .layer('DRAWING')
      .locked(true)
      .disableHit(true)
      .metadata({ [LOCAL_JUMP_ARC_KEY]: true })
      .build();
    overlays.push(seg);
  }

  // 落点高亮圈
  const landingDiameter = Math.max(ctx.dpi * 0.72, ctx.moverSpan * ctx.dpi * 0.85);
  const landingRing = buildShape()
    .shapeType('CIRCLE')
    .width(landingDiameter)
    .height(landingDiameter)
    .position(targetCenter)
    .fillColor(color)
    .fillOpacity(evalRes.valid ? 0.24 : 0.16)
    .strokeColor(color)
    .strokeOpacity(0.98)
    .strokeWidth(3.5)
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata({ [LOCAL_JUMP_ARC_KEY]: true })
    .build();
  overlays.push(landingRing);

  // 抛物线顶点悬浮说明文字
  const midPt = arcPts[Math.floor(arcPts.length / 2)] ?? targetCenter;
  const labelText = !evalRes.valid
    ? `✕ ${evalRes.blockedReason ?? '无法落脚'}`
    : evalRes.requiresCheck
    ? `🦘 飞跃 ${evalRes.distanceGrids}格 · 需过跳跃(${ctx.jumpProfile.jumpSkill}%)${
        evalRes.netDice > 0
          ? ` +${evalRes.netDice}奖`
          : evalRes.netDice < 0
          ? ` +${-evalRes.netDice}惩`
          : ''
      }${evalRes.vaultedLowObstacle ? ' · 越过矮墙' : ''}`
    : `🦘 安全飞跃 ${evalRes.distanceGrids}格 (免检定)${
        evalRes.vaultedLowObstacle ? ' · 越过矮墙' : ''
      }`;

  const label = buildText()
    .plainText(labelText)
    .position({ x: midPt.x - ctx.dpi * 1.1, y: midPt.y - ctx.dpi * 0.35 })
    .fontSize(Math.max(13, Math.round(ctx.dpi * 0.13)))
    .fontWeight(700)
    .fillColor('#ffffff')
    .strokeColor('#0f172a')
    .strokeWidth(3.5)
    .layer('DRAWING')
    .locked(true)
    .disableHit(true)
    .metadata({ [LOCAL_JUMP_ARC_KEY]: true })
    .build();
  overlays.push(label);

  await clearJumpArcOverlays();
  if (!jumpSession.active) return;
  await OBR.scene.local.addItems(overlays);
  jumpSession.arcIds = overlays.map((i) => i.id);
}

function scheduleArcRedraw(): void {
  if (arcDrawBusy) {
    arcDrawDirty = true;
    return;
  }
  arcDrawBusy = true;
  void renderJumpArcPreviewNow()
    .catch(() => {})
    .finally(() => {
      arcDrawBusy = false;
      if (arcDrawDirty) {
        arcDrawDirty = false;
        scheduleArcRedraw();
      }
    });
}

async function refreshJumpSession(preferredTokenId?: string | null): Promise<JumpSceneContext | null> {
  const ctx = await buildJumpSceneContext(preferredTokenId);
  jumpSession.ctx = ctx;
  jumpSession.moverTokenId = ctx?.mover.id ?? null;
  jumpSession.hoverAnchor = null;
  await clearAllJumpOverlays();
  if (ctx) {
    await renderJumpRangeRings(ctx);
  }
  return ctx;
}

async function syncCarriedAllyAfterJump(
  ctx: JumpSceneContext,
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
    // ignore
  }
}

async function executeJumpToAnchor(targetAnchor: GridCell): Promise<void> {
  if (jumpSession.executing) return;
  const ctx = jumpSession.ctx ?? (await refreshJumpSession(jumpSession.moverTokenId));
  if (!ctx) return;

  const targetCenter = anchorToWorldCenter(targetAnchor, ctx.moverSpan, ctx.dpi);
  const evalRes = evaluateJumpLanding({
    startAnchor: ctx.startAnchor,
    targetAnchor,
    startCenter: ctx.startCenter,
    targetCenter,
    jumpProfile: ctx.jumpProfile,
    walls: ctx.walls,
    occupiedCellKeys: ctx.occupiedCellKeys,
    moverSpan: ctx.moverSpan,
  });

  if (!evalRes.valid) {
    await OBR.notification.show(evalRes.blockedReason ?? '该落点无法跳跃到达', 'WARNING');
    return;
  }

  jumpSession.executing = true;
  try {
    const mover = ctx.mover;
    const prevState = mover.state;
    const limits = deriveTurnLimits({
      token: prevState,
      profile: mover.profile,
      nearbyHumanAllies: 0,
      isSurpriseRound: ctx.combat.round === 0,
    });

    // 检查离开起跳格时是否脱离敌方威胁格（用于提醒借机）
    const startCells = getFootprintCells(ctx.startAnchor, ctx.moverSpan);
    const threateningEnemies = ctx.geos.filter(
      (e) =>
        e.id !== mover.id &&
        e.faction !== mover.faction &&
        e.state.hp > 0 &&
        isConsciousForTactics(e.state) &&
        startCells.some((c) => doesThreatenCell(e, c))
    );

    let finalAnchor = targetAnchor;
    let jumpSucceeded = true;
    let isFumble = false;
    let rollSummaryText = '';
    let rollObj: ReturnType<typeof rollCoCCheck> | undefined;

    if (evalRes.requiresCheck) {
      rollObj = rollCoCCheck({
        target: ctx.jumpProfile.jumpSkill,
        bonusDice: evalRes.bonusDice,
        penaltyDice: evalRes.penaltyDice,
      });
      rollSummaryText = formatRollSummary(rollObj);
      jumpSucceeded = isSuccessLevel(rollObj.level);
      isFumble = rollObj.level === 'fumble';
      if (!jumpSucceeded) {
        finalAnchor = evalRes.failLandingAnchor;
      }
    }

    const finalCenter = anchorToWorldCenter(finalAnchor, ctx.moverSpan, ctx.dpi);
    const actualDist = Math.max(
      Math.abs(finalAnchor.x - ctx.startAnchor.x),
      Math.abs(finalAnchor.y - ctx.startAnchor.y)
    );
    const landingCells = getFootprintCells(finalAnchor, ctx.moverSpan);
    const isFlyingMover = Boolean(
      prevState.flying || (prevState.extraBadges ?? []).includes('flying')
    );
    const landedInDifficult = isFlyingMover
      ? false
      : doesFootprintHitDifficultTerrain(landingCells, ctx.difficultCells);

    // 移动动作与步数结算（支持普通移动或标代移）
    const turnWithUndo = pushUndoSnapshot(prevState.turn);
    const needStandardAsMove = prevState.turn.moveUsed && !prevState.turn.standardUsed && prevState.turn.distanceMoved === 0;
    const nextDistanceMoved = prevState.turn.distanceMoved + actualDist;
    const nextTurn = {
      ...turnWithUndo,
      moveUsed: true,
      standardUsed: needStandardAsMove ? true : turnWithUndo.standardUsed,
      usedStandardAsMove: needStandardAsMove ? true : turnWithUndo.usedStandardAsMove,
      distanceMoved: nextDistanceMoved,
      turnRecords: [
        ...(turnWithUndo.turnRecords ?? []),
        jumpSucceeded
          ? `跳跃飞跃 ${actualDist} 格${evalRes.vaultedLowObstacle ? '(越过矮墙)' : ''}`
          : `跳跃失足迫降 ${actualDist} 格(俯卧)`,
      ].slice(-12),
    };

    let nextStatuses = [...prevState.statuses];
    if (!jumpSucceeded) {
      nextStatuses = addOrRefreshStatus(nextStatuses, {
        id: 'prone',
      });
    }

    const updatedState: TokenCombatMetadata = {
      ...prevState,
      inDifficultTerrain: landedInDifficult,
      statuses: nextStatuses,
      turn: nextTurn,
    };

    // 先豁免防作弊并移动棋子，再落盘状态与刷新 HUD
    markProgrammaticTokenMove(mover.id);
    await OBR.scene.items.updateItems([mover.id], (drafts) => {
      for (const d of drafts) {
        d.position = finalCenter;
      }
    });
    await syncCarriedAllyAfterJump(ctx, finalCenter);
    await writeTokenCombat(mover.id, () => updatedState);
    await syncTokenHud(mover.id, updatedState, {
      profile: mover.profile,
      combatRound: ctx.combat.round,
      ...(ctx.combat.active ? { combatActive: true } : {}),
    });

    // 大失败扭伤：统一走伤害管线 commitDamageToToken
    let fumbleDmgNote = '';
    if (isFumble) {
      const fumbleDmg = rollDie(3);
      const dmgRes = await commitDamageToToken({
        targetTokenId: mover.id,
        targetState: updatedState,
        targetProfile: mover.profile,
        targetName: mover.name,
        rawDamage: fumbleDmg,
        ignoreArmor: true,
        fromEnemyAttack: false,
        sourceLabel: '跳跃大失败落地扭伤',
        combatRound: ctx.combat.round,
        combatActive: ctx.combat.active,
        roster: ctx.roster,
      });
      fumbleDmgNote = `｜大失败落地扭伤：承受 ${fumbleDmg} 点伤害（剩余 HP ${dmgRes.finalToken.hp}/${dmgRes.finalToken.maxHp}）`;
    }

    const aooWarn =
      threateningEnemies.length > 0
        ? `｜[借机提醒] 起跳离开【${threateningEnemies.map((e) => e.name).join('、')}】威胁格（若无豁免请结算借机）`
        : '';
    const difficultNote = landedInDifficult
      ? '｜落点处于困难地形'
      : evalRes.vaultedLowObstacle
      ? '｜成功凌空越过低矮障碍/中间困难地形'
      : '｜凌空越过中间格地形';
    const remainingNote =
      limits.effectiveFullMove > nextDistanceMoved
        ? `（本轮累计移动 ${nextDistanceMoved}/${limits.effectiveFullMove} 格）`
        : '';

    const jumpSfxSlot =
      rollObj?.level === 'critical'
        ? 'roll_crit'
        : rollObj?.level === 'fumble'
        ? 'roll_fumble'
        : jumpSucceeded
        ? 'move_tactical'
        : 'melee_stagger';
    void broadcastSfx(jumpSfxSlot);

    await broadcastLog(
      'roll',
      jumpSucceeded
        ? `${mover.name} 执行【跳跃】飞跃 ${actualDist} 格`
        : `${mover.name} 【跳跃】失足摔倒！`,
      evalRes.requiresCheck
        ? `跳跃检定(${ctx.jumpProfile.jumpSkill}%) => ${rollSummaryText}${
            evalRes.modNotes.length > 0 ? ` [${evalRes.modNotes.join('、')}]` : ''
          }${
            jumpSucceeded
              ? `｜稳稳落地 ${actualDist} 格`
              : `｜失足迫降于中途 ${actualDist} 格并陷入【俯卧】`
          }${fumbleDmgNote}${difficultNote}${aooWarn}${remainingNote}`
        : `免检定安全飞跃 ${actualDist} 格${difficultNote}${aooWarn}${remainingNote}`,
      rollObj,
      true
    );

    await OBR.notification.show(
      jumpSucceeded
        ? `${mover.name} 成功飞跃 ${actualDist} 格！`
        : `${mover.name} 跳跃失足，迫降并陷入俯卧！`,
      jumpSucceeded ? 'SUCCESS' : 'WARNING'
    );

    await exitTacticalJumpTool();
  } finally {
    jumpSession.executing = false;
  }
}

export async function activateTacticalJumpTool(): Promise<void> {
  await OBR.tool.activateTool(TACTICAL_JUMP_TOOL_ID);
}

export async function exitTacticalJumpTool(notifyText?: string): Promise<void> {
  jumpSession.active = false;
  jumpSession.ctx = null;
  jumpSession.hoverAnchor = null;
  try {
    await OBR.tool.activateTool(OBR_DEFAULT_MOVE_TOOL_ID);
  } catch {
    // ignore
  }
  await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_JUMP_ID).catch(() => {});
  await clearAllJumpOverlays();
  if (notifyText) {
    await OBR.notification.show(notifyText, 'INFO').catch(() => {});
  }
}

export async function registerTacticalJumpTool(): Promise<void> {
  const jumpIcon = new URL('icons/jump-tool.svg', window.location.href).toString();

  await OBR.tool.create({
    id: TACTICAL_JUMP_TOOL_ID,
    icons: [
      {
        icon: jumpIcon,
        label: '战术跳跃（抛物线选落点）',
      },
    ],
    defaultMode: TACTICAL_JUMP_MODE_ID,
  });

  await OBR.tool.createMode({
    id: TACTICAL_JUMP_MODE_ID,
    icons: [
      {
        icon: jumpIcon,
        label: '选择跳跃落点 (绿圈免检定 · 黄圈过跳跃 · Esc取消)',
        filter: {
          activeTools: [TACTICAL_JUMP_TOOL_ID],
        },
      },
    ],
    preventDrag: { dragging: true },
    onActivate: async () => {
      jumpSession.active = true;
      jumpSession.hoverAnchor = null;
      await clearAllJumpOverlays();
      await OBR.contextMenu.create({
        id: CONTEXT_MENU_CANCEL_JUMP_ID,
        icons: [
          {
            icon: jumpIcon,
            label: '取消并退出跳跃模式',
          },
        ],
        onClick: async () => {
          await exitTacticalJumpTool();
        },
      });
      const ctx = await refreshJumpSession(null);
      if (!ctx) {
        await OBR.notification.show('请先点击地图上已绑定的角色棋子作为起跳者', 'WARNING');
      } else if (!ctx.jumpProfile.canJump) {
        await OBR.notification.show(ctx.jumpProfile.disabledReason ?? '当前状态无法起跳', 'WARNING');
        await exitTacticalJumpTool();
      } else {
        await OBR.notification.show(
          `跳跃已就绪 [${ctx.mover.name}]：绿圈 ≤${ctx.jumpProfile.safeGrids}格免检定，黄圈 ≤${ctx.jumpProfile.maxGrids}格需过跳跃(${ctx.jumpProfile.jumpSkill}%)；点击落点起跳，Esc 退出`,
          'INFO'
        );
      }
    },
    onDeactivate: async () => {
      jumpSession.active = false;
      jumpSession.ctx = null;
      jumpSession.hoverAnchor = null;
      await OBR.contextMenu.remove(CONTEXT_MENU_CANCEL_JUMP_ID).catch(() => {});
      await clearAllJumpOverlays();
    },
    onToolMove: async (_context, event) => {
      const ctx = jumpSession.ctx;
      if (!jumpSession.active || !ctx) return;
      const nextHover = getAnchorCell(event.pointerPosition, ctx.moverSpan, ctx.dpi);
      if (
        jumpSession.hoverAnchor &&
        jumpSession.hoverAnchor.x === nextHover.x &&
        jumpSession.hoverAnchor.y === nextHover.y
      ) {
        return;
      }
      jumpSession.hoverAnchor = nextHover;
      scheduleArcRedraw();
    },
    onToolClick: async (_context, event) => {
      const ctx = jumpSession.ctx ?? (await refreshJumpSession(jumpSession.moverTokenId));
      if (!ctx) return;
      const clickedAnchor = getAnchorCell(event.pointerPosition, ctx.moverSpan, ctx.dpi);
      await executeJumpToAnchor(clickedAnchor);
    },
    onKeyDown: async (_context, event) => {
      if (event.key === 'Escape' || event.key === 'Esc') {
        await exitTacticalJumpTool('已退出跳跃模式');
      }
    },
  });

  await OBR.tool.createAction({
    id: ACTION_EXIT_JUMP_ID,
    icons: [
      {
        icon: jumpIcon,
        label: '退出跳跃模式 (切回箭头)',
        filter: { activeTools: [TACTICAL_JUMP_TOOL_ID] },
      },
    ],
    onClick: async () => {
      await exitTacticalJumpTool();
    },
  });
}
