import { useState } from 'react';
import { closeScaledModal } from '../rules/uiScale';
import { POPOVER_IDS } from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { executeReadyJumpInTurn } from '../obr/turnSettlement';
import { openBottomHudPopover } from '../obr/background';

interface ReadyTriggerModalProps {
  watcherId: string;
  actorId: string;
  reason: string;
}

export function ReadyTriggerModal({ watcherId, actorId, reason }: ReadyTriggerModalProps) {
  const { obrReady, combat, roster, sceneTokens } = useExtensionStore();
  const [busy, setBusy] = useState(false);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const watcherTok = sceneTokens[watcherId];
  const actorTok = sceneTokens[actorId];
  const ready = watcherTok?.state.readyAction;

  const watcherName =
    watcherTok?.state.customName ??
    (watcherTok ? roster.characters[watcherTok.state.charId]?.name : undefined) ??
    watcherTok?.name ??
    '准备者';
  const actorName =
    actorTok?.state.customName ??
    (actorTok ? roster.characters[actorTok.state.charId]?.name : undefined) ??
    actorTok?.name ??
    '目标';

  const watcherIndex = combat.entries.findIndex((e) => e.tokenId === watcherId);
  const canJumpIn = Boolean(combat.active && ready?.active && watcherIndex >= 0 && watcherIndex !== combat.activeIndex);

  const handleJumpIn = async () => {
    if (!canJumpIn || busy) return;
    setBusy(true);
    try {
      await executeReadyJumpInTurn({ combat, index: watcherIndex, roster });
      closeModal();
      void openBottomHudPopover().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return (
      <div className="panel">
        <p className="muted">正在读取准备动作状态...</p>
      </div>
    );
  }

  return (
    <div className="panel stack">
      <header className="panel-header">
        <div>
          <h1>准备动作触发提示</h1>
          <div className="muted" style={{ fontSize: 11 }}>
            视野内盯防目标已触发条件 · 可立刻插队执行预备动作
          </div>
        </div>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      <section className="card stack-sm">
        <div style={{ fontSize: 12.5 }}>
          <strong>【{actorName}】</strong> {reason || '在视野内触发了准备条件'}！
        </div>
        <div className="geo-summary" style={{ fontSize: 11.5 }}>
          <div>
            <strong>准备角色：</strong>
            {watcherName}
          </div>
          <div>
            <strong>声明条件：</strong>
            {ready?.triggerText || '目标进入视野并行动'}
          </div>
          <div>
            <strong>预备动作：</strong>
            {ready?.preparedAction || '立刻插队执行预备动作'}
          </div>
        </div>

        {!ready?.active ? (
          <div className="muted" style={{ fontSize: 11.5 }}>
            该角色的准备状态已消耗或失效。
          </div>
        ) : watcherIndex === combat.activeIndex ? (
          <div className="muted" style={{ fontSize: 11.5 }}>
            当前已是【{watcherName}】的回合，可直接操作动作栏。
          </div>
        ) : null}

        <div className="pill-row" style={{ marginTop: 6 }}>
          <button
            type="button"
            className="btn-xs accent"
            disabled={!canJumpIn || busy}
            onClick={() => void handleJumpIn()}
          >
            {busy ? '插队中...' : '立刻插队执行'}
          </button>
          <button type="button" className="btn-xs" disabled={busy} onClick={closeModal}>
            暂不触发（继续盯防）
          </button>
        </div>
      </section>
    </div>
  );
}
