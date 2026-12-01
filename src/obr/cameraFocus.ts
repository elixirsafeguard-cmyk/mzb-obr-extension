import OBR, { buildShape } from '@owlbear-rodeo/sdk';

const AUTO_FOCUS_STORAGE_KEY = 'mzb_auto_focus_turn';
const LOCAL_TURN_RING_KEY = 'mzb/local-turn-ring';

export function isAutoFocusEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_FOCUS_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function setAutoFocusEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_FOCUS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // 忽略隐私模式写入异常
  }
}

export async function clearTurnRing(): Promise<void> {
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const existing = await OBR.scene.local.getItems((item) => Boolean(item.metadata[LOCAL_TURN_RING_KEY]));
    if (existing.length > 0) {
      await OBR.scene.local.deleteItems(existing.map((i) => i.id));
    }
  } catch {
    // 忽略场景切换中的瞬时错误
  }
}

/** 平滑移动视角将指定棋子居中（类 BG3 回合聚焦）并在脚下渲染本地金色回合环 */
export async function focusViewportOnToken(
  tokenId: string,
  options: { force?: boolean; showTurnRing?: boolean } = {}
): Promise<void> {
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;

    const bounds = await OBR.scene.items.getItemBounds([tokenId]);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

    if (options.showTurnRing) {
      await clearTurnRing();
      const ringSize = Math.max(bounds.width, bounds.height) * 1.12;
      const ring = buildShape()
        .shapeType('CIRCLE')
        .position({ x: bounds.center.x, y: bounds.center.y })
        .width(ringSize)
        .height(ringSize)
        .fillColor('#f5c542')
        .fillOpacity(0.08)
        .strokeColor('#f5c542')
        .strokeWidth(5)
        .attachedTo(tokenId)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .name('MZB-ACTIVE-TURN-RING')
        .metadata({ [LOCAL_TURN_RING_KEY]: tokenId })
        .build();
      await OBR.scene.local.addItems([ring]);
    }

    if (!options.force && !isAutoFocusEnabled()) return;

    const [vw, vh, currentScale] = await Promise.all([
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
      OBR.viewport.getScale(),
    ]);

    // 保留玩家当前习惯倍率，仅在拉得过远或过近时温和夹紧到战术视距
    const targetScale = Math.min(1.65, Math.max(0.6, currentScale));
    // 底部有悬浮动作栏，视角中心略向上偏移 36px 避免棋子被底部动作栏遮挡
    const targetPos = {
      x: vw / 2 - bounds.center.x * targetScale,
      y: vh / 2 - 36 - bounds.center.y * targetScale,
    };

    await OBR.viewport.animateTo({
      position: targetPos,
      scale: targetScale,
    });
  } catch {
    // 忽略目标被删除等异常
  }
}