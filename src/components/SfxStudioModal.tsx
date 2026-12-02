import { useEffect, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
} from '../types/metadata';
import {
  getCachedRoomSfxBaseUrl,
  getLastVariantTag,
  getSfxVolume,
  getSlotVariantCount,
  reloadRoomSfxManifest,
  isSfxMuted,
  playSfx,
  refreshRoomSfxConfig,
  saveRoomSfxBaseUrl,
  setSfxMuted,
  setSfxVolume,
  SFX_SLOTS,
  type SfxSlotId,
} from '../rules/sfxEngine';

const GROUPS = ['UI 与助手', '掷骰判定', '枪械', '近战武器分支', '受击与危机'] as const;

export function SfxStudioModal() {
  const [volume, setVolume] = useState<number>(getSfxVolume);
  const [muted, setMuted] = useState<boolean>(isSfxMuted);
  const [isGm, setIsGm] = useState<boolean>(false);
  const [baseUrl, setBaseUrl] = useState<string>(getCachedRoomSfxBaseUrl);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [lastBadge, setLastBadge] = useState<Partial<Record<SfxSlotId, string>>>({});
  const [roster, setRoster] = useState<RoomRosterMetadata | null>(null);

  useEffect(() => {
    if (!OBR.isAvailable) return;
    OBR.onReady(() => {
      void OBR.player.getRole().then((r) => setIsGm(r === 'GM'));
      void refreshRoomSfxConfig().then((u) => setBaseUrl(u));
      void OBR.room.getMetadata().then((meta) => {
        const r = meta[META_KEYS.ROOM_ROSTER] as RoomRosterMetadata | undefined;
        if (r && r.characters) setRoster(r);
      });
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
    if (src === 'external') {
      setLastBadge((prev) => ({ ...prev, [slot]: getLastVariantTag(slot) ?? '外链' }));
    } else if (src === 'synth') {
      setLastBadge((prev) => ({ ...prev, [slot]: '内置' }));
    }
  };

  const handleSaveUrl = async () => {
    try {
      const saved = await saveRoomSfxBaseUrl(baseUrl);
      setBaseUrl(saved);
      setLastBadge({});
      setStatusMsg(saved ? '已同步至房间，全桌玩家自动切换外链声库。' : '已清空外链，恢复内置复古合成音。');
    } catch {
      setStatusMsg('保存失败，请确认处于有效房间内。');
    }
  };

  const handleSetVoice = async (charId: string, voice: 'male' | 'female' | 'none') => {
    if (!roster || !OBR.isAvailable) return;
    const prev = roster.characters[charId];
    if (!prev) return;
    const nextRoster: RoomRosterMetadata = {
      ...roster,
      characters: {
        ...roster.characters,
        [charId]: { ...prev, voiceType: voice },
      },
    };
    setRoster(nextRoster);
    await OBR.room.setMetadata({ [META_KEYS.ROOM_ROSTER]: nextRoster });
    if (voice === 'male') void playSfx('hurt_male', { force: true });
    if (voice === 'female') void playSfx('hurt_female', { force: true });
  };

  const charList: CharacterProfile[] = roster ? Object.values(roster.characters) : [];

  return (
    <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #808080', paddingBottom: 6 }}>
        <strong>音效调音台与试听室（22 槽位 · 含武器分支与受击声线）</strong>
        <button
          type="button"
          className="btn-xs"
          onClick={() => void OBR.modal.close(POPOVER_IDS.MODAL_ROUTER)}
        >
          关闭
        </button>
      </div>

      {/* 本地音量控制 */}
      <div className="win98-inset" style={{ padding: 7, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
      <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div style={{ fontWeight: 700 }}>自定义外链音效目录（全桌同步）</div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            type="text"
            value={baseUrl}
            disabled={!isGm}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={isGm ? '留空使用内置合成音；填入目录 URL 自动加载同名 .mp3/.ogg/.wav' : '仅 KP 可修改共享声库地址'}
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
                title="重新读取目录内 manifest.json（增删变体后点此生效）"
                onClick={() => {
                  void reloadRoomSfxManifest(true).then(() => {
                    setLastBadge({});
                    setStatusMsg('已重新加载外链 manifest.json 变体清单。');
                  });
                }}
              >
                重载清单
              </button>
              <button
                type="button"
                className="btn-xs"
                onClick={() => {
                  setBaseUrl('');
                  void saveRoomSfxBaseUrl('').then(() => {
                    setLastBadge({});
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

      {/* 滚动区：槽位试听 + 角色受击声线绑定 */}
      <div style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
        {charList.length > 0 && (
          <div className="win98-inset" style={{ padding: 6 }}>
            <div style={{ fontWeight: 700, marginBottom: 4, color: '#000080' }}>
              角色受击声线配置（掉血时自动触发男/女受击音）
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4 }}>
              {charList.map((ch) => {
                const v = ch.voiceType ?? 'none';
                return (
                  <div
                    key={ch.id}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, fontSize: 11, padding: '2px 4px', border: '1px dotted #999' }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ch.name}</span>
                    <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                      {(
                        [
                          ['male', '男'],
                          ['female', '女'],
                          ['none', '无'],
                        ] as const
                      ).map(([code, lbl]) => (
                        <button
                          key={code}
                          type="button"
                          disabled={!isGm}
                          className={`btn-xs ${v === code ? 'accent' : ''}`}
                          style={{ padding: '1px 5px', fontSize: 10 }}
                          onClick={() => void handleSetVoice(ch.id, code)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {GROUPS.map((grp) => (
          <div key={grp} className="win98-inset" style={{ padding: 6 }}>
            <div style={{ fontWeight: 700, marginBottom: 5, color: '#000080' }}>{grp}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 5 }}>
              {SFX_SLOTS.filter((s) => s.group === grp).map((s) => {
                const badge = lastBadge[s.id];
                const cnt = getSlotVariantCount(s.id);
                const rightText = badge ?? (cnt > 1 ? `${s.id} ×${cnt}` : s.id);
                const isExt = Boolean(badge && badge.startsWith('外链'));
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="btn-xs"
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', textAlign: 'left' }}
                    title={`${s.desc}（主文件：${s.id}.mp3，多变体：${s.id}_2.mp3 等）`}
                    onClick={() => void handlePreview(s.id)}
                  >
                    <span>▶ {s.label}</span>
                    <span style={{ fontSize: 10, color: isExt ? '#15803d' : '#555' }}>
                      {rightText}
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
