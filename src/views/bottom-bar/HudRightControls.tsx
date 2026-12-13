import { closeBottomHudPopover } from '../../obr/background';
import { HUD_TIPS } from '../../rules/ruleDescriptions';
import { playSfx, setSfxMuted } from '../../rules/sfxEngine';
import {
  cycleUiScalePref,
  formatUiScaleShort,
  syncAllUiWindowSizes,
  type UiScalePref,
} from '../../rules/uiScale';

interface HudRightControlsProps {
  canEndTurn: boolean;
  combatActive: boolean;
  sfxMuted: boolean;
  uiScale: number;
  uiScalePref: UiScalePref;
  onEndTurn: () => void;
  onChangeSfxMuted: (next: boolean) => void;
  onChangeUiScale: (pref: UiScalePref, scale: number) => void;
}

export function HudRightControls({
  canEndTurn,
  combatActive,
  sfxMuted,
  uiScale,
  uiScalePref,
  onEndTurn,
  onChangeSfxMuted,
  onChangeUiScale,
}: HudRightControlsProps) {
  return (
    <div className="bg3-right-col">
      <button
        type="button"
        className={`end-turn-btn ${!canEndTurn ? 'is-disabled' : ''}`}
        aria-disabled={!canEndTurn}
        data-tip-title={HUD_TIPS.endTurn.title}
        data-tip={HUD_TIPS.endTurn.body}
        data-tip-warn={!combatActive ? HUD_TIPS.endTurn.warnInactive : undefined}
        onClick={() => {
          if (canEndTurn) onEndTurn();
        }}
      >
        <span>结束</span>
        <span>回合 ▶</span>
      </button>
      <div style={{ display: 'flex', gap: 3 }}>
        <button
          type="button"
          className={`btn-xs ${sfxMuted ? 'danger' : ''}`}
          style={{ flex: 1, padding: '2px 4px' }}
          title={sfxMuted ? '取消静音' : '一键静音'}
          onClick={() => {
            const next = !sfxMuted;
            onChangeSfxMuted(next);
            setSfxMuted(next);
            if (!next) void playSfx('ui_click');
          }}
        >
          {sfxMuted ? '静音' : '音效'}
        </button>
        <button
          type="button"
          className="btn-xs"
          style={{ flex: 1, padding: '2px 2px', fontSize: 10, whiteSpace: 'nowrap' }}
          title={`界面缩放：当前 ${Math.round(uiScale * 100)}%（仅对自己生效，点击切换档位，适配 2K/4K 大屏）`}
          onClick={() => {
            const next = cycleUiScalePref();
            onChangeUiScale(next.pref, next.scale);
            void syncAllUiWindowSizes();
          }}
        >
          {formatUiScaleShort(uiScalePref, uiScale)}
        </button>
      </div>
      <button
        type="button"
        className="btn-xs"
        data-tip-title={HUD_TIPS.collapseBtn.title}
        data-tip={HUD_TIPS.collapseBtn.body}
        onClick={() => void closeBottomHudPopover()}
      >
        收起
      </button>
    </div>
  );
}
