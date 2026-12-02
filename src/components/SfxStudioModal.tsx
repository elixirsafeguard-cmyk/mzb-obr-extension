import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
} from '../types/metadata';
import { sendBroadcast } from '../obr/broadcast';
import {
  getCachedRoomSfxBaseUrl,
  getEffectiveSfxBaseUrl,
  getCustomSlotEntries,
  getLastVariantTag,
  getSfxVolume,
  getSlotVariantCount,
  isSfxMuted,
  playSfx,
  PRATTLING_PATES,
  refreshRoomSfxConfig,
  reloadRoomSfxManifest,
  saveRoomSfxBaseUrl,
  setSfxMuted,
  setSfxVolume,
  SFX_SLOTS,
  SYNTH_ONLY_SENTINEL,
  type CustomSlotEntry,
  type SfxSlotId,
} from '../rules/sfxEngine';

const GROUPS = ['UI 与助手', '掷骰判定', '枪械', '近战武器分支', '战术与交互', '受击与危机'] as const;

const BOARD_CATS: Array<{ key: CustomSlotEntry['category']; title: string }> = [
  { key: 'pate', title: '🗣 唤声泥颅（快速发声）' },
  { key: 'monster', title: '👹 怪物与恐怖氛围' },
  { key: 'combat', title: '💥 战斗与交互扩展' },
  { key: 'other', title: '✨ 其他自定义点子' },
];

export function SfxStudioModal() {
  const [tab, setTab] = useState<'studio' | 'soundboard'>('studio');
  const [volume, setVolume] = useState<number>(getSfxVolume);
  const [muted, setMuted] = useState<boolean>(isSfxMuted);
  const [isGm, setIsGm] = useState<boolean>(false);
  const [baseUrl, setBaseUrl] = useState<string>(getCachedRoomSfxBaseUrl);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [lastBadge, setLastBadge] = useState<Record<string, string>>({});
  const [roster, setRoster] = useState<RoomRosterMetadata | null>(null);
  const [customSlots, setCustomSlots] = useState<CustomSlotEntry[]>(() => getCustomSlotEntries());
  const [boardQuery, setBoardQuery] = useState<string>('');

  const syncCustomList = () => {
    setCustomSlots(getCustomSlotEntries());
  };

  useEffect(() => {
    if (!OBR.isAvailable) return;
    OBR.onReady(() => {
      void OBR.player.getRole().then((r) => setIsGm(r === 'GM'));
      void refreshRoomSfxConfig().then((u) => {
        setBaseUrl(u);
        syncCustomList();
      });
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

  const handleBroadcastSlot = async (slot: string, label: string) => {
    if (!OBR.isAvailable || !isGm) {
      await handlePreview(slot);
      return;
    }
    const eventId = `kp_sfx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await sendBroadcast({
      type: 'PLAY_SFX',
      eventId,
      slot,
    });
    setStatusMsg(`已全桌广播音效：【${label}】(${slot})`);
  };

  const handleSaveUrl = async () => {
    try {
      const saved = await saveRoomSfxBaseUrl(baseUrl);
      setBaseUrl(saved);
      setLastBadge({});
      syncCustomList();
      const loadedCustom = getCustomSlotEntries().length;
      const eff = getEffectiveSfxBaseUrl();
      setStatusMsg(
        saved === SYNTH_ONLY_SENTINEL
          ? '已切换为纯内置复古合成音（全桌同步）。'
          : `已同步声库（${eff ? (saved ? '自定义外链' : '同仓库默认 ./sfx_pack/') : '内置合成'}），读取到 ${loadedCustom} 个自定义音板。`
      );
    } catch {
      setStatusMsg('保存失败，请确认处于有效房间内。');
    }
  };

  const handleReloadManifest = async () => {
    await reloadRoomSfxManifest(true);
    setLastBadge({});
    syncCustomList();
    const loadedCustom = getCustomSlotEntries().length;
    setStatusMsg(`已重载 manifest.json（当前读取到 ${loadedCustom} 个自定义音板）。`);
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

  const filteredCustomSlots = useMemo(() => {
    const q = boardQuery.trim().toLowerCase();
    if (!q) return customSlots;
    return customSlots.filter(
      (s) => s.label.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)
    );
  }, [customSlots, boardQuery]);

  return (
    <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #808080', paddingBottom: 6, gap: 6 }}>
        <strong>音效调音台与氛围音板</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={`btn-xs ${tab === 'studio' ? 'accent' : ''}`}
            onClick={() => setTab('studio')}
          >
            🎛 调音与槽位 (28)
          </button>
          <button
            type="button"
            className={`btn-xs ${tab === 'soundboard' ? 'accent' : ''}`}
            onClick={() => {
              syncCustomList();
              setTab('soundboard');
            }}
          >
            📢 {isGm ? '全桌音板' : '自定义音板'} ({customSlots.length})
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={() => void OBR.modal.close(POPOVER_IDS.MODAL_ROUTER)}
          >
            关闭
          </button>
        </div>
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

      {statusMsg && <div style={{ fontSize: 11, color: '#000080', padding: '0 2px' }}>{statusMsg}</div>}

      {tab === 'studio' ? (
        <>
          {/* KP 自定义外链声库配置 */}
          <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontWeight: 700 }}>自定义外链音效目录（全桌同步 · 自动识别 manifest.json）</div>
            <div style={{ display: 'flex', gap: 5 }}>
              <input
                type="text"
                value={baseUrl}
                disabled={!isGm}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={isGm ? '留空自动使用本仓库 ./sfx_pack/（也可填自定义外链 URL）' : '仅 KP 可修改共享声库地址'}
                style={{ flex: 1, fontSize: 11, padding: '2px 5px' }}
              />
              {isGm && (
                <>
                  <button type="button" className="btn-xs accent" onClick={() => void handleSaveUrl()}>
                    保存同步
                  </button>
                  <button type="button" className="btn-xs" onClick={() => void handleReloadManifest()}>
                    重载清单
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    title="清空自定义地址，自动使用本仓库打包的 ./sfx_pack/"
                    onClick={() => {
                      setBaseUrl('');
                      void saveRoomSfxBaseUrl('').then(() => {
                        setLastBadge({});
                        syncCustomList();
                        setStatusMsg(`已恢复同仓库默认声库（读取到 ${getCustomSlotEntries().length} 个音板）。`);
                      });
                    }}
                  >
                    仓库声库
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    title="禁用外链与仓库音频，仅使用纯 Web Audio 合成音"
                    onClick={() => {
                      setBaseUrl(SYNTH_ONLY_SENTINEL);
                      void saveRoomSfxBaseUrl(SYNTH_ONLY_SENTINEL).then(() => {
                        setLastBadge({});
                        syncCustomList();
                        setStatusMsg('已切换为纯复古合成音。');
                      });
                    }}
                  >
                    纯合成音
                  </button>
                </>
              )}
            </div>
          </div>

          <div style={{ maxHeight: 390, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
            {charList.length > 0 && (
              <div className="win98-inset" style={{ padding: 6 }}>
                <div style={{ fontWeight: 700, marginBottom: 4, color: '#000080' }}>
                  角色受击声线配置（掉血时自动触发男/女受击音；动物默认走动物受伤）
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
                        title={`${s.desc}（主文件：${s.id}.mp3 / .ogg）`}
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
        </>
      ) : (
        /* Tab 2：KP 全桌同步氛围音板 */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div className="win98-inset" style={{ padding: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="text"
              value={boardQuery}
              onChange={(e) => setBoardQuery(e.target.value)}
              placeholder="搜索音板（如：食尸鬼 / 血肉 / 电波 / 狗 / 吼叫）..."
              style={{ flex: 1, fontSize: 11, padding: '2px 5px' }}
            />
            <button type="button" className="btn-xs" onClick={() => void handleReloadManifest()}>
              刷新清单
            </button>
          </div>
          <div style={{ fontSize: 11, color: '#333' }}>
            {isGm
              ? 'KP 模式：点击左侧按钮将向【全桌玩家】同步广播该音效；点击右侧 🎧 仅本地私下试听。'
              : '玩家模式：点击按钮仅在本地试听；战斗内发声请使用底部栏「自由 → 说话（唤声泥颅）」。'}
          </div>

          <div style={{ maxHeight: 400, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
            {customSlots.length === 0 ? (
              <div className="win98-inset" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ color: '#444' }}>
                  尚未读取到外链 <code>manifest.json</code> 中的自定义音板。请先在「调音与槽位」页签填入声库目录 URL 并点击「保存同步」。
                </div>
                <div style={{ fontWeight: 700, color: '#000080' }}>默认唤声泥颅槽位快捷试听：</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
                  {PRATTLING_PATES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="btn-xs"
                      onClick={() => void handleBroadcastSlot(p.id, p.label)}
                    >
                      🗣 {p.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              BOARD_CATS.map(({ key, title }) => {
                const items = filteredCustomSlots.filter((s) => s.category === key);
                if (items.length === 0) return null;
                return (
                  <div key={key} className="win98-inset" style={{ padding: 6 }}>
                    <div style={{ fontWeight: 700, marginBottom: 5, color: '#000080' }}>
                      {title}（{items.length}）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4 }}>
                      {items.map((item) => (
                        <div key={item.id} style={{ display: 'flex', gap: 2 }}>
                          <button
                            type="button"
                            className="btn-xs"
                            style={{ flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 6px', textAlign: 'left', overflow: 'hidden' }}
                            title={isGm ? `点击向全桌同步播放「${item.label}」(${item.id})` : `本地试听「${item.label}」`}
                            onClick={() => void handleBroadcastSlot(item.id, item.label)}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {isGm ? '📢' : '▶'} {item.label}
                            </span>
                            {item.count > 1 && (
                              <span style={{ fontSize: 10, color: '#15803d', flexShrink: 0, marginLeft: 4 }}>
                                ×{item.count}
                              </span>
                            )}
                          </button>
                          {isGm && (
                            <button
                              type="button"
                              className="btn-xs"
                              style={{ padding: '3px 5px', flexShrink: 0 }}
                              title="仅自己本地私下试听"
                              onClick={() => void handlePreview(item.id)}
                            >
                              🎧
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
