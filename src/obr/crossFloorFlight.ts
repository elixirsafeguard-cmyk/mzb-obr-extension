import OBR from '@owlbear-rodeo/sdk';
import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import type { WorldPoint } from '../geometry/gridMath';
import {
  projectPointBetweenFloors,
  type SceneFloorLink,
  type SceneFloorZone,
} from '../geometry/floorDistance';
import { computeCarriedTokenPosition } from '../rules/carryRules';
import { markProgrammaticTokenMove } from './plGuardRuntime';
import { withObrRetry, writeTokenCombat } from './storage';
import { syncTokenHud, syncTokensHudBatch } from './tokenHudRenderer';
import { broadcastLog, broadcastSfx } from './broadcast';

/** 仅切换当前客户端本地镜头至指定楼层板块（零同步副作用，绝不干扰其他玩家视角） */
export async function focusViewportOnFloorZone(zone: SceneFloorZone): Promise<void> {
  try {
    const padX = Math.max(40, (zone.maxX - zone.minX) * 0.04);
    const padY = Math.max(40, (zone.maxY - zone.minY) * 0.04);
    const min = { x: zone.minX - padX, y: zone.minY - padY };
    const max = { x: zone.maxX + padX, y: zone.maxY + padY };
    await OBR.viewport.animateToBounds({
      min,
      max,
      width: max.x - min.x,
      height: max.y - min.y,
      center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 },
    });
  } catch {
    // ignore viewport errors
  }
}

/** 将飞行中的棋子沿锚点投影跨层飞往目标楼层板块，保持飞行态与高度角标并同步镜头 */
export async function flyTokenToFloorZone(params: {
  tokenId: string;
  tokenName: string;
  tokenPos: WorldPoint;
  tokenState: TokenCombatMetadata;
  profile?: CharacterProfile;
  targetZone: SceneFloorZone;
  floorZones: SceneFloorZone[];
  floorLinks?: SceneFloorLink[];
  dpi: number;
  combatRound: number;
  combatActive: boolean;
}): Promise<TokenCombatMetadata> {
  const {
    tokenId,
    tokenName,
    tokenPos,
    tokenState,
    profile,
    targetZone,
    floorZones,
    floorLinks,
    dpi,
    combatRound,
    combatActive,
  } = params;

  const proj = projectPointBetweenFloors({
    pos: tokenPos,
    targetZone,
    dpi,
    floorZones,
    floorLinks,
    currentAltitudeFeet: tokenState.flyAltitudeFeet,
  });

  const curBadges = tokenState.extraBadges ?? [];
  const nextBadges = curBadges.includes('flying') ? curBadges : [...curBadges, 'flying'];
  const nextState: TokenCombatMetadata = {
    ...tokenState,
    flying: true,
    flyAltitudeFeet: proj.recommendedAltitudeFeet,
    inDifficultTerrain: false,
    extraBadges: nextBadges,
    statuses: tokenState.statuses.filter((s) => s.id !== 'prone'),
  };

  markProgrammaticTokenMove(tokenId);
  await withObrRetry(() =>
    OBR.scene.items.updateItems([tokenId], (drafts) => {
      for (const d of drafts) {
        d.position = proj.destPos;
      }
    })
  );

  // 若正携行队友，一并带飞跨层
  const carried = tokenState.carryingAlly;
  if (carried?.targetTokenId) {
    const allyPos = computeCarriedTokenPosition(proj.destPos, dpi, carried.mode);
    markProgrammaticTokenMove(carried.targetTokenId);
    await withObrRetry(() =>
      OBR.scene.items.updateItems([carried.targetTokenId], (drafts) => {
        for (const d of drafts) {
          d.position = allyPos;
          d.attachedTo = tokenId;
          d.disableAttachmentBehavior = ['ROTATION', 'SCALE'];
        }
      })
    ).catch(() => {});
  }

  await writeTokenCombat(tokenId, () => nextState);
  await syncTokenHud(tokenId, nextState, {
    profile,
    combatRound,
    combatActive,
  });
  if (carried?.targetTokenId) {
    await syncTokensHudBatch({
      tokenIds: [carried.targetTokenId],
      combatRound,
      combatActive,
    }).catch(() => {});
  }

  void focusViewportOnFloorZone(targetZone);
  void broadcastSfx('move_tactical');

  const routeText = proj.fromFloorLabel
    ? `${proj.fromFloorLabel} → ${proj.toFloorLabel}`
    : `飞往 ${proj.toFloorLabel}`;
  await broadcastLog(
    'status',
    `${tokenName} 跨层飞行（${routeText}）`,
    `已穿层飞至【${proj.toFloorLabel}】上空（高度 ${proj.recommendedAltitudeFeet} 尺，保持【飞行】态）`
  );
  await OBR.notification
    .show(`${tokenName} 已飞往【${proj.toFloorLabel}】（高度 ${proj.recommendedAltitudeFeet} 尺）`, 'INFO')
    .catch(() => {});

  return nextState;
}
