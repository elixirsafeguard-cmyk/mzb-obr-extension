import { closeBottomHudPopover } from '../../obr/background';
import { HUD_TIPS } from '../../rules/ruleDescriptions';
import {
  playSfx,
  setSfxMuted,
  setSfxVolume,
  unlockSfxAudioGesture,
} from '../../rules/sfxEngine';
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
  sfxVolume: number;
  uiScale: number;
  uiScalePref: UiScalePref;
  onEndTurn: () => void;
  onChangeSfxMuted: (next: boolean) => void;
  onChangeSfxVolume: (next: number) => void;
  onChangeUiScale: (pref: UiScalePref, scale: number) => void;
}

export function HudRightControls({
  canEndTurn,
  combatActive,
  sfxMuted,
  sfxVolume,
  uiScale,
  uiScalePref,
  onEndTurn,
  onChangeSfxMuted,
  onChangeSfxVolume,
  onChangeUiScale,
}: HudRightControlsProps) {
  const volPct = sfxMuted ? 0 : Math.round(sfxVolume * 100);
  const effectivelyMuted = sfxMuted || sfxVolume <= 0.001;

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
          className={`btn-xs ${effectivelyMuted ? 'danger' : ''}`}
          style={{ flex: 1, padding: '2px 4px' }}
          title={
            effectivelyMuted
              ? '当前已静音，点击恢复音效'
              : `当前个人音量 ${volPct}%（点击一键静音，下方滑块可调音量大小）`
          }
          onClick={() => {
            unlockSfxAudioGesture();
            const next = !effectivelyMuted;
            if (!next && sfxVolume <= 0.001) {
              onChangeSfxVolume(0.35);
              setSfxVolume(0.35);
            }
            onChangeSfxMuted(next);
            setSfxMuted(next);
            if (!next) void playSfx('ui_click');
          }}
        >
          {effectivelyMuted ? '静音' : '音效'}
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
      <input
        type="range"
        aria-label="动作栏个人音效音量"
        min={0}
        max={100}
        step={5}
        value={volPct}
        title={`个人音效音量：${volPct}%（仅对自己生效，拖动调节大小）`}
        onChange={(e) => {
          unlockSfxAudioGesture();
          const nextVol = Number(e.target.value) / 100;
          onChangeSfxVolume(nextVol);
          setSfxVolume(nextVol);
          if (nextVol > 0 && sfxMuted) {
            onChangeSfxMuted(false);
            setSfxMuted(false);
          }
        }}
        onPointerUp={() => {
          if (!isSfxMutedSafe(sfxMuted, sfxVolume)) {
            void playSfx('ui_click');
          }
        }}
        style={{ width: '100%', height: 12, margin: 0, cursor: 'pointer' }}
      />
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

function isSfxMutedSafe(muted: boolean, vol: number): boolean {
  return muted || vol <= 0.001;
}
