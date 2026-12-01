import OBR, { buildShape, buildText, type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type EnvTagMetadata,
  type HudAttachmentMetadata,
} from '../types/metadata';

export function isDestructibleBroken(hp: number, maxHp: number): boolean {
  return hp > 0 && hp <= Math.floor(Math.max(1, maxHp) / 2);
}

export function getDestructibleEffectiveHardness(
  envTag?: EnvTagMetadata
): number {
  const d = envTag?.destructible;
  if (!d || !d.enabled || d.destroyed || d.hp <= 0) return 0;
  const broken = isDestructibleBroken(d.hp, d.maxHp);
  const wasHalfCover =
    d.originalWallKind === 'low_wall' ||
    (d.kind === 'cover' && d.originalWallKind !== 'solid' && d.originalWallKind !== 'door_closed');
  if (broken && wasHalfCover) {
    return 0;
  }
  return Math.max(0, d.hardness);
}

export async function clearDestructibleHud(itemId: string): Promise<void> {
  const oldParts = await OBR.scene.items.getItems((it) => {
    if (it.layer !== 'ATTACHMENT') return false;
    const tag = it.metadata?.[META_KEYS.HUD_PART] as HudAttachmentMetadata | undefined;
    return Boolean(tag && tag.ownerId === itemId && tag.part.startsWith('destr_'));
  });
  if (oldParts.length > 0) {
    await OBR.scene.items.deleteItems(oldParts.map((p) => p.id));
  }
}

export async function syncDestructibleHud(
  itemId: string,
  envTagOverride?: EnvTagMetadata
): Promise<void> {
  await clearDestructibleHud(itemId);

  const items = await OBR.scene.items.getItems([itemId]);
  const target = items[0];
  if (!target) return;

  const envTag =
    envTagOverride ?? (target.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined);
  const d = envTag?.destructible;
  if (!d || !d.enabled) return;

  const [bounds, sceneDpi] = await Promise.all([
    OBR.scene.items.getItemBounds([itemId]),
    OBR.scene.grid.getDpi(),
  ]);
  const dpi = Math.max(40, sceneDpi || 150);

  const barW = Math.max(dpi * 0.72, Math.min(Math.max(bounds.width * 0.88, dpi * 0.72), dpi * 1.45));
  const barH = Math.max(10, Math.round(dpi * 0.095));
  const barLeft = bounds.center.x - barW / 2;
  const barTop = bounds.min.y - barH - Math.max(6, dpi * 0.05);

  const safeMax = Math.max(1, Math.round(d.maxHp));
  const safeHp = Math.max(0, Math.round(d.hp));
  const ratio = Math.max(0, Math.min(1, safeHp / safeMax));
  const broken = isDestructibleBroken(safeHp, safeMax);
  const destroyed = Boolean(d.destroyed || safeHp <= 0);
  const effHardness = getDestructibleEffectiveHardness(envTag);

  const fillColor = destroyed
    ? '#6b7280'
    : broken
    ? '#dc2626'
    : d.kind === 'door'
    ? '#b45309'
    : '#475569';

  const statusTag = destroyed
    ? d.onDestroy === 'rubble'
      ? ' [已摧毁·困难地形]'
      : ' [已摧毁]'
    : broken
    ? d.kind === 'door' || d.originalWallKind === 'solid' || d.originalWallKind === 'door_closed'
      ? ' [破洞·半掩]'
      : ' [破损·硬0]'
    : ` 硬${effHardness}`;

  const labelText = `${d.label} ${safeHp}/${safeMax}${statusTag}`;
  const baseZ = Date.now() + 2600;
  const toAdd: Item[] = [];

  const metaFor = (part: string) => ({
    [META_KEYS.HUD_PART]: { ownerId: itemId, part } satisfies HudAttachmentMetadata,
  });

  // 1. 耐久条底框
  toAdd.push(
    buildShape()
      .shapeType('RECTANGLE')
      .position({ x: barLeft, y: barTop })
      .width(barW)
      .height(barH)
      .fillColor('#111827')
      .fillOpacity(0.86)
      .strokeColor(broken ? '#f59e0b' : '#e5e7eb')
      .strokeWidth(Math.max(1.5, dpi * 0.012))
      .layer('ATTACHMENT')
      .attachedTo(itemId)
      .zIndex(baseZ + 10)
      .locked(true)
      .disableHit(true)
      .disableAttachmentBehavior(['ROTATION'])
      .name(`耐久条:${d.label}:bg`)
      .metadata(metaFor('destr_bg'))
      .build()
  );

  // 2. 耐久条填充
  if (ratio > 0) {
    const pad = Math.max(1.5, dpi * 0.014);
    const fillW = Math.max(2, (barW - pad * 2) * ratio);
    toAdd.push(
      buildShape()
        .shapeType('RECTANGLE')
        .position({ x: barLeft + pad, y: barTop + pad })
        .width(fillW)
        .height(Math.max(4, barH - pad * 2))
        .fillColor(fillColor)
        .fillOpacity(0.96)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(itemId)
        .zIndex(baseZ + 20)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name(`耐久条:${d.label}:fill`)
        .metadata(metaFor('destr_fill'))
        .build()
    );
  }

  // 3. 精简铭牌文字
  const fontSize = Math.max(11, Math.round(dpi * 0.1));
  const textW = Math.max(barW + dpi * 0.7, dpi * 1.6);
  const textH = Math.max(18, Math.round(fontSize * 1.5));
  toAdd.push(
    buildText()
      .plainText(labelText)
      .fontSize(fontSize)
      .fontWeight(700)
      .fillColor(destroyed ? '#d1d5db' : broken ? '#fde047' : '#ffffff')
      .strokeColor('#000000')
      .strokeWidth(Math.max(2, dpi * 0.018))
      .textAlign('CENTER')
      .width(textW)
      .height(textH)
      .position({
        x: bounds.center.x - textW / 2,
        y: barTop - textH - 2,
      })
      .layer('ATTACHMENT')
      .attachedTo(itemId)
      .zIndex(baseZ + 30)
      .locked(true)
      .disableHit(true)
      .disableAttachmentBehavior(['ROTATION'])
      .name(`耐久条:${d.label}:txt`)
      .metadata(metaFor('destr_txt'))
      .build()
  );

  await OBR.scene.items.addItems(toAdd);
}
