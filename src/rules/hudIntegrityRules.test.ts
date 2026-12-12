import { describe, expect, it } from 'vitest';
import {
  computeExpectedHpBarAnchor,
  inspectSceneHudIntegrity,
  type MinimalSceneItemForHudAudit,
} from './hudIntegrityRules';
import { META_KEYS } from '../types/metadata';

function makeTokenItem(
  id: string,
  x: number,
  y: number,
  hiddenFromPlayers = false
): MinimalSceneItemForHudAudit {
  return {
    id,
    layer: 'CHARACTER',
    position: { x, y },
    image: { width: 256, height: 256 },
    grid: { dpi: 256, offset: { x: 128, y: 128 } },
    scale: { x: 1, y: 1 },
    metadata: {
      [META_KEYS.TOKEN_STATE]: {
        version: 1,
        charId: `char_${id}`,
        faction: 'pc',
        hp: 10,
        maxHp: 10,
        hiddenFromPlayers,
      },
    },
  };
}

describe('hudIntegrityRules orphan cleanup, batch dedupe & drift detection', () => {
  it('detects orphan HUD bars from deleted or hidden tokens', () => {
    const dpi = 150;
    const chloe = makeTokenItem('tok_chloe', 1200, 600);
    const dormant = makeTokenItem('tok_dormant', 300, 300, true);
    const chloeAnchor = computeExpectedHpBarAnchor(chloe, 'tight', dpi);

    const items: MinimalSceneItemForHudAudit[] = [
      chloe,
      dormant,
      // 克洛伊脚下正常的血条
      {
        id: 'hud_chloe_ok',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_chloe',
        position: { x: chloeAnchor.barLeft, y: chloeAnchor.barTop },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_chloe',
            part: 'hp_bg',
            batchId: 'b1',
            createdAt: 100,
            relX: chloeAnchor.barLeft - chloe.position.x,
            relY: chloeAnchor.barTop - chloe.position.y,
          },
        },
      },
      // 已删除棋子遗留在地图上的两条孤儿 HP 10/10 血条
      {
        id: 'hud_orphan_1',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_deleted_1',
        position: { x: 420, y: 650 },
        metadata: {
          [META_KEYS.HUD_PART]: { ownerId: 'tok_deleted_1', part: 'hp_bg' },
        },
      },
      {
        id: 'hud_orphan_2',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_deleted_1',
        position: { x: 452, y: 653 },
        metadata: {
          [META_KEYS.HUD_PART]: { ownerId: 'tok_deleted_1', part: 'hp_fill' },
        },
      },
      // 隐匿静物残留的血条
      {
        id: 'hud_hidden_leak',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_dormant',
        position: { x: 240, y: 365 },
        metadata: {
          [META_KEYS.HUD_PART]: { ownerId: 'tok_dormant', part: 'hp_bg' },
        },
      },
    ];

    const report = inspectSceneHudIntegrity({ items, sceneDpi: dpi });
    expect(report.orphanOrDuplicateHudIds.sort()).toEqual(
      ['hud_hidden_leak', 'hud_orphan_1', 'hud_orphan_2'].sort()
    );
    expect(report.desyncedTokenIds).toEqual([]);
  });

  it('deduplicates concurrent dual-GM HUD batches keeping only the newest batch', () => {
    const dpi = 150;
    const tok = makeTokenItem('tok_bill', 600, 600);
    const anchor = computeExpectedHpBarAnchor(tok, 'tight', dpi);
    const relX = anchor.barLeft - tok.position.x;
    const relY = anchor.barTop - tok.position.y;

    const items: MinimalSceneItemForHudAudit[] = [
      tok,
      {
        id: 'hud_old_bg',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_bill',
        zIndex: 1000,
        position: { x: anchor.barLeft, y: anchor.barTop },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_bill',
            part: 'hp_bg',
            batchId: 'batch_old',
            createdAt: 1000,
            relX,
            relY,
          },
        },
      },
      {
        id: 'hud_old_fill',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_bill',
        zIndex: 1010,
        position: { x: anchor.barLeft + 30, y: anchor.barTop + 3 },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_bill',
            part: 'hp_fill',
            batchId: 'batch_old',
            createdAt: 1000,
          },
        },
      },
      {
        id: 'hud_new_bg',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_bill',
        zIndex: 2000,
        position: { x: anchor.barLeft, y: anchor.barTop },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_bill',
            part: 'hp_bg',
            batchId: 'batch_new',
            createdAt: 2000,
            relX,
            relY,
          },
        },
      },
      {
        id: 'hud_new_fill',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_bill',
        zIndex: 2010,
        position: { x: anchor.barLeft + 30, y: anchor.barTop + 3 },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_bill',
            part: 'hp_fill',
            batchId: 'batch_new',
            createdAt: 2000,
          },
        },
      },
    ];

    const report = inspectSceneHudIntegrity({ items, sceneDpi: dpi });
    expect(report.orphanOrDuplicateHudIds.sort()).toEqual(['hud_old_bg', 'hud_old_fill']);
    expect(report.desyncedTokenIds).toEqual([]);
  });

  it('flags detached/stranded HP bar when token moved without attachment, while ignoring normal synchronized drag', () => {
    const dpi = 150;
    // 1. 克洛伊被拉回右边 (1350, 600)，但血条被甩在左边 (550, 660)
    const chloe = makeTokenItem('tok_chloe', 1350, 600);
    // 2. 弗罗斯特拥有异形非中心锚点立绘，且连同血条一起被鼠标正常拖拽平移了 (+300, +150)
    const frost: MinimalSceneItemForHudAudit = {
      ...makeTokenItem('tok_frost', 900, 750),
      grid: { dpi: 256, offset: { x: 128, y: 210 } },
    };
    const frostRelX = -64.45;
    const frostRelY = 18.2;

    const items: MinimalSceneItemForHudAudit[] = [
      chloe,
      frost,
      {
        id: 'hud_chloe_stranded',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_chloe',
        position: { x: 550, y: 663 },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_chloe',
            part: 'hp_bg',
            batchId: 'b_chloe',
            relX: -64.45,
            relY: 63.75,
          },
        },
      },
      {
        id: 'hud_frost_dragged_together',
        layer: 'ATTACHMENT',
        attachedTo: 'tok_frost',
        position: { x: frost.position.x + frostRelX, y: frost.position.y + frostRelY },
        metadata: {
          [META_KEYS.HUD_PART]: {
            ownerId: 'tok_frost',
            part: 'hp_bg',
            batchId: 'b_frost',
            relX: frostRelX,
            relY: frostRelY,
          },
        },
      },
    ];

    const report = inspectSceneHudIntegrity({ items, sceneDpi: dpi });
    expect(report.desyncedTokenIds).toEqual(['tok_chloe']);
    expect(report.orphanOrDuplicateHudIds).toEqual([]);
  });
});
