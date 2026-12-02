import { useEffect, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS } from '../types/metadata';
import {
  getCachedRoomSfxBaseUrl,
  getSfxVolume,
  isSfxMuted,
  playSfx,
  refreshRoomSfxConfig,
  saveRoomSfxBaseUrl,
  setSfxMuted,
  setSfxVolume,
  SFX_SLOTS,
  type SfxSlotId,
} from '../rules/sfxEngine';

const GROUPS = ['UI 与助手', '掷骰判定', '枪械', '近战与掉落', '危机与恐怖'] as const;

export function SfxStudioModal() {
  const [volume, setVolume] = useState<number>(getSfxVolume);
  const [muted, setMuted] = useState<boolean>(isSfxMuted);
  const [isGm, setIsGm] = useState<boolean>(false);
  const [baseUrl, setBaseUrl] = useState<string>(getCachedRoomSfxBaseUrl);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [lastSource, setLastSource] = useState<Partial<Record<SfxSlotId, 'external' | 'synth'>>>({});

  useEffect(() => {
    if (!OBR.isAvailable) return;
    OBR.onReady(() => {
      void OBR.player.getRole().then((r) => setIsGm(r === 'GM'));
      void refreshRoomSfxConfig().then((u) => setBaseUrl(u));
    });
  }, []);

  const handleVolumeChange = (next: number) => {
    setVolume(next);
    setSfxVolume(next);
    if (muted && next > 0) {
      setMuted(false);
      setSfxMuted(false);
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    setSfxMuted(next);
  };

  const handlePreview = async (slot: SfxSlotId) => {
    const src = await playSfx(slot, { force: true });
    if (src === 'external' || src === 'synth') {
      setLastSource((prev) => ({ ...prev, [slot]: src }));
    }
  };

  const handleSaveUrl = async () => {
    try {
      const saved = await saveRoomSfxBaseUrl(baseUrl);
      setBaseUrl(saved);
      setLastSource({});
      setStatusMsg(saved ? '已同步至房间，全桌玩家自动切换外链声库。' : '已清空外链，恢复内置复古合成音。');
    } catch {
      setStatusMsg('保存失败，请确认处于有效房间内。');
    }
  };

  return (
    <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #808080', paddingBottom: 6 }}>
        <strong>音效调音台与试听室</strong>
        <button
          type="button"
          className="btn-xs"
          onClick={() => void OBR.modal.close(POPOVER_IDS.MODAL_ROUTER)}
        >
          关闭
        </button>
      </div>

      {/* 本地音量控制 */}
      <div className="win98-inset" style={{ padding: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn-xs ${muted ? 'danger' : 'accent'}`}
          onClick={handleToggleMute}
        >
          {muted ? '🔇 已静音' : '🔊 声音开启'}
        </button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 160 }}>
          <span>本地主音量：</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
            style={{ flex: 1 }}
          />
          <span style={{ width: 34, textAlign: 'right' }}>{Math.round(volume * 100)}%</span>
        </label>
      </div>

      {/* KP 自定义外链声库配置 */}
      <div className="win98-inset" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontWeight: 700 }}>
          自定义外链音效目录（全桌同步 · 可混搭游戏原声）
        </div>
        <div style={{ fontSize: 11, color: '#333', lineHeight: 1.4 }}>
          填入静态目录 URL（例如 <code>https://your-host/sfx/</code>），引擎将按下方标准文件名自动加载
          <code>.mp3 / .ogg / .wav</code>；未配置或缺少的文件自动回落到内置复古合成音。
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            type="text"
            value={baseUrl}
            disabled={!isGm}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={isGm ? '留空则使用内置 Win98 合成音' : '仅 KP 可修改房间共享声库地址'}
            style={{ flex: 1, fontSize: 11, padding: '2px 5px' }}
          />
          {isGm && (
            <>
              <button type="button" className="btn-xs accent" onClick={() => void handleSaveUrl()}>
                保存同步
              </button>
              <button
                type="button"
                className="btn-xs"
                onClick={() => {
                  setBaseUrl('');
                  void saveRoomSfxBaseUrl('').then(() => {
                    setLastSource({});
                    setStatusMsg('已恢复默认内置合成音。');
                  });
                }}
              >
                恢复默认
              </button>
            </>
          )}
        </div>
        {statusMsg && <div style={{ fontSize: 11, color: '#000080' }}>{statusMsg}</div>}
      </div>

      {/* 17 个槽位分组试听 */}
      <div style={{ maxHeight: 330, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
        {GROUPS.map((grp) => (
          <div key={grp} className="win98-inset" style={{ padding: 6 }}>
            <div style={{ fontWeight: 700, marginBottom: 5, color: '#000080' }}>{grp}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 5 }}>
              {SFX_SLOTS.filter((s) => s.group === grp).map((s) => {
                const src = lastSource[s.id];
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="btn-xs"
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', textAlign: 'left' }}
                    title={`${s.desc}（文件名：${s.id}.mp3）`}
                    onClick={() => void handlePreview(s.id)}
                  >
                    <span>▶ {s.label}</span>
                    <span style={{ fontSize: 10, color: src === 'external' ? '#15803d' : '#555' }}>
                      {src === 'external' ? '外链' : `${s.id}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
