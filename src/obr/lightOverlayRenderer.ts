import OBR, { buildCurve, type Curve, type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type DroppedWeaponMetadata,
  type InventoryItem,
  type RoomRosterMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';

interface LightAuraMeta {
  ownerItemId: string;
  inventoryItemId: string;
  ring: 'inner' | 'outer';
}

function buildCirclePoints(radiusPx: number, segments = 32): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < segments; i++) {
    const rad = (i / segments) * Math.PI * 2;
    pts.push({ x: Math.cos(rad) * radiusPx, y: Math.sin(rad) * radiusPx });
  }
  return pts;
}

function buildConePoints(
  radiusPx: number,
  directionDeg: number,
  coneAngleDeg: number,
  arcSteps = 12
): Array<{ x: number; y: number }> {
  const half = coneAngleDeg / 2;
  const startDeg = directionDeg - half;
  const pts: Array<{ x: number; y: number }> = [{ x: 0, y: 0 }];
  for (let i = 0; i <= arcSteps; i++) {
    const deg = startDeg + (coneAngleDeg * i) / arcSteps;
    const rad = (deg * Math.PI) / 180;
    pts.push({ x: Math.cos(rad) * radiusPx, y: Math.sin(rad) * radiusPx });
  }
  return pts;
}

function buildCurvesForLitItem(params: {
  ownerItemId: string;
  ownerPos: { x: number; y: number };
  ownerRotation: number;
  dpi: number;
  invItem: InventoryItem;
}): Curve[] {
  const { ownerItemId, ownerPos, ownerRotation, dpi, invItem } = params;
  const spec = invItem.lightSpec;
  if (!spec || !spec.lit) return [];

  const safeDpi = Math.max(10, dpi);
  const isStrong = Boolean(spec.isStrongLight);
  const isDimOnly = !isStrong && spec.brightRadiusGrids <= 0;
  const isCone = Boolean(spec.isCone);
  const coneAngle = spec.coneAngleDeg ?? (isStrong ? 55 : 60);
  const hasExplicitDir =
    typeof spec.directionDeg === 'number' && Number.isFinite(spec.directionDeg);
  const localDirDeg = hasExplicitDir ? (spec.directionDeg as number) : 0;
  const itemRotation = hasExplicitDir ? 0 : ownerRotation;
  const disableBehaviors: Array<'ROTATION' | 'SCALE'> = hasExplicitDir
    ? ['ROTATION', 'SCALE']
    : ['SCALE'];

  const curves: Curve[] = [];

  // 外圈延伸区（昏暗或强光延伸常光）
  const outerGrids = Math.max(spec.brightRadiusGrids, Math.max(1, spec.dimRadiusGrids));
  const outerPx = outerGrids * safeDpi;
  const outerPts = isCone
    ? buildConePoints(outerPx, localDirDeg, coneAngle)
    : buildCirclePoints(outerPx);

  const outerMeta: LightAuraMeta = {
    ownerItemId,
    inventoryItemId: invItem.id,
    ring: 'outer',
  };
  curves.push(
    buildCurve()
      .points(outerPts)
      .tension(0)
      .closed(true)
      .fillColor(isStrong ? '#fef3c7' : isDimOnly ? '#fed7aa' : '#fde68a')
      .fillOpacity(isStrong ? 0.08 : isDimOnly ? 0.11 : 0.06)
      .strokeColor(isStrong ? '#d97706' : isDimOnly ? '#ea580c' : '#ca8a04')
      .strokeOpacity(0.42)
      .strokeWidth(2)
      .strokeDash([8, 6])
      .position(ownerPos)
      .rotation(itemRotation)
      .layer('DRAWING')
      .attachedTo(ownerItemId)
      .disableAttachmentBehavior(disableBehaviors)
      .locked(true)
      .disableHit(true)
      .name(`[光晕外圈] ${invItem.name}`)
      .metadata({ [META_KEYS.LIGHT_AURA]: outerMeta })
      .build()
  );

  // 内圈基础照明区（常光或强光）
  if (!isDimOnly && spec.brightRadiusGrids > 0) {
    const innerPx = spec.brightRadiusGrids * safeDpi;
    const innerPts = isCone
      ? buildConePoints(innerPx, localDirDeg, coneAngle)
      : buildCirclePoints(innerPx);
    const innerMeta: LightAuraMeta = {
      ownerItemId,
      inventoryItemId: invItem.id,
      ring: 'inner',
    };
    curves.push(
      buildCurve()
        .points(innerPts)
        .tension(0)
        .closed(true)
        .fillColor(isStrong ? '#fffbeb' : '#fef9c3')
        .fillOpacity(isStrong ? 0.16 : 0.12)
        .strokeColor(isStrong ? '#f59e0b' : '#eab308')
        .strokeOpacity(0.65)
        .strokeWidth(2.5)
        .position(ownerPos)
        .rotation(itemRotation)
        .layer('DRAWING')
        .attachedTo(ownerItemId)
        .disableAttachmentBehavior(disableBehaviors)
        .locked(true)
        .disableHit(true)
        .name(`[光晕内圈] ${invItem.name}`)
        .metadata({ [META_KEYS.LIGHT_AURA]: innerMeta })
        .build()
    );
  }

  return curves;
}

/** 同步单个棋子或掉落物在地图上的光圈/光锥叠加层 */
export async function syncOwnerLightOverlays(params: {
  ownerItemId: string;
  ownerPos: { x: number; y: number };
  ownerRotation?: number;
  dpi: number;
  litItems: InventoryItem[];
}): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;

    const existing = await OBR.scene.items.getItems((it: Item) => {
      const m = it.metadata?.[META_KEYS.LIGHT_AURA] as LightAuraMeta | undefined;
      return Boolean(m && m.ownerItemId === params.ownerItemId);
    });
    if (existing.length > 0) {
      await OBR.scene.items.deleteItems(existing.map((e) => e.id));
    }

    const toAdd: Curve[] = [];
    for (const invItem of params.litItems) {
      if (!invItem.lightSpec?.lit) continue;
      toAdd.push(
        ...buildCurvesForLitItem({
          ownerItemId: params.ownerItemId,
          ownerPos: params.ownerPos,
          ownerRotation: params.ownerRotation ?? 0,
          dpi: params.dpi,
          invItem,
        })
      );
    }

    if (toAdd.length > 0) {
      await OBR.scene.items.addItems(toAdd);
    }
  } catch {
    // 非关键视觉层，静默兜底
  }
}

/** 全图重新同步所有已开启手持/落地光源的地图光圈（适合 KP 切场景或整理图层时使用） */
export async function resyncAllSceneLightOverlays(
  roster: RoomRosterMetadata,
  dpi: number
): Promise<number> {
  if (!OBR.isAvailable) return 0;
  const ready = await OBR.scene.isReady();
  if (!ready) return 0;

  const allItems = await OBR.scene.items.getItems();
  const oldAuraIds = allItems
    .filter((it) => Boolean(it.metadata?.[META_KEYS.LIGHT_AURA]))
    .map((it) => it.id);
  if (oldAuraIds.length > 0) {
    await OBR.scene.items.deleteItems(oldAuraIds);
  }

  const toAdd: Curve[] = [];
  for (const it of allItems) {
    if (it.layer === 'CHARACTER') {
      const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      if (!st || st.version !== 1) continue;
      const prof = roster.characters[st.charId];
      if (!prof?.inventory) continue;
      for (const invItem of prof.inventory) {
        if (!invItem.lightSpec?.lit) continue;
        toAdd.push(
          ...buildCurvesForLitItem({
            ownerItemId: it.id,
            ownerPos: it.position,
            ownerRotation: it.rotation ?? 0,
            dpi,
            invItem,
          })
        );
      }
    } else {
      const dm = it.metadata?.[META_KEYS.DROPPED_WEAPON] as DroppedWeaponMetadata | undefined;
      if (dm?.version === 1 && dm.kind === 'item' && dm.inventoryItem?.lightSpec?.lit) {
        toAdd.push(
          ...buildCurvesForLitItem({
            ownerItemId: it.id,
            ownerPos: it.position,
            ownerRotation: it.rotation ?? 0,
            dpi,
            invItem: dm.inventoryItem,
          })
        );
      }
    }
  }

  if (toAdd.length > 0) {
    await OBR.scene.items.addItems(toAdd);
  }
  return toAdd.length;
}
