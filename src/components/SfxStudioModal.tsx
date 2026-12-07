import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
} from '../types/metadata';
import { sendBroadcast } from '../obr/broadcast';
import { writeRoomRoster } from '../obr/storage';
import {
  clearBlockedSfxFiles,
  clearRecentSfxTraces,
  getBlockedSfxFiles,
  diagnoseSfxPlanFromLogEntry,
  getBindingResolvedFiles,
  getCachedRoomSfxBaseUrl,
  getCustomSlotEntries,
  getEffectiveSfxBaseUrl,
  getLastVariantTag,
  getMergedSourceSlots,
  getRecentSfxTraces,
  getSfxVolume,
  getSlotVariantCount,
  isSfxMuted,
  playSfx,
  playSfxPlan,
  playSpecificSfxFile,
  PRATTLING_PATES,
  refreshRoomSfxConfig,
  reloadRoomSfxManifest,
  saveRoomBlockedSfxFiles,
  saveRoomSfxBaseUrl,
  setSfxFileBlocked,
  setSfxMuted,
  setSfxVolume,
  SFX_BINDING_CATALOG,
  SFX_SLOTS,
  SYNTH_ONLY_SENTINEL,
  type CustomSlotEntry,
  type SfxSlotId,
  type SfxTraceRecord,
} from '../rules/sfxEngine';

const GROUPS = ['UI 与助手', '掷骰判定', '枪械', '近战武器分支', '战术与交互', '受击与危机'] as const;

const BOARD_CATS: Array<{ key: CustomSlotEntry['category']; title: string }> = [
  { key: 'pate', title: '唤声泥颅（快速发声）' },
  { key: 'monster', title: '怪物与恐怖氛围' },
  { key: 'combat', title: '战斗与交互扩展' },
  { key: 'other', title: '其他自定义点子' },
];

const BINDING_GROUPS = [
  'UI 与战局节点',
  '掷骰与危机',
  '枪械系统',
  '近战与特种武器',
  '战术与环境交互',
  '受击与击杀',
  '自由动作 · 唤声泥颅',
] as const;

export function SfxStudioModal() {
  const [tab, setTab] = useState<'studio' | 'soundboard' | 'bindings'>('studio');
  const [bindingSubTab, setBindingSubTab] = useState<'catalog' | 'trace'>('catalog');
  const [volume, setVolume] = useState<number>(getSfxVolume);
  const [muted, setMuted] = useState<boolean>(isSfxMuted);
  const [isGm, setIsGm] = useState<boolean>(false);
  const [baseUrl, setBaseUrl] = useState<string>(getCachedRoomSfxBaseUrl);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [lastBadge, setLastBadge] = useState<Record<string, string>>({});
  const [roster, setRoster] = useState<RoomRosterMetadata | null>(null);
  const [customSlots, setCustomSlots] = useState<CustomSlotEntry[]>(() => getCustomSlotEntries());
  const [boardQuery, setBoardQuery] = useState<string>('');
  const [bindingQuery, setBindingQuery] = useState<string>('');
  const [manifestRev, setManifestRev] = useState<number>(0);
  const [blockedFiles, setBlockedFiles] = useState<string[]>(() => getBlockedSfxFiles());
  const [expandedStudioSlot, setExpandedStudioSlot] = useState<string | null>(null);
  const blockedSet = useMemo(() => new Set(blockedFiles), [blockedFiles]);

  // 战报模拟与实战抓包状态
  const [traces, setTraces] = useState<SfxTraceRecord[]>(() => getRecentSfxTraces());
  const [simKind, setSimKind] = useState<string>('damage');
  const [simRollLevel, setSimRollLevel] = useState<string>('none');
  const [simTitle, setSimTitle] = useState<string>('比尔 使用 消防斧 命中 敌方单位');
  const [simDetail, setSimDetail] = useState<string>('造成 6 点伤害');

  const syncCustomList = () => {
    setCustomSlots(getCustomSlotEntries());
    setManifestRev((n) => n + 1);
  };

  useEffect(() => {
    if (!OBR.isAvailable) return;
    OBR.onReady(() => {
      void OBR.player.getRole().then((r) => setIsGm(r === 'GM'));
      void refreshRoomSfxConfig().then((u) => {
        setBaseUrl(u);
        setBlockedFiles(getBlockedSfxFiles());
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
      const tag = getLastVariantTag(slot) ?? '外链';
      setLastBadge((prev) => ({ ...prev, [slot]: tag }));
      setStatusMsg(`试听 ${slot} → ${tag}`);
    } else if (src === 'synth') {
      setLastBadge((prev) => ({ ...prev, [slot]: '内置' }));
      setStatusMsg(`试听 ${slot} → 内置合成兜底`);
    }
  };

  const handleToggleBlockFile = (file: string) => {
    const nextBlocked = !blockedSet.has(file);
    const nextList = setSfxFileBlocked(file, nextBlocked);
    setBlockedFiles(nextList);
    setManifestRev((n) => n + 1);
    if (isGm) {
      void saveRoomBlockedSfxFiles(nextList);
    }
    const syncTag = isGm ? '（已全桌同步）' : '（仅本机生效）';
    setStatusMsg(
      nextBlocked
        ? `已屏蔽随机变体：${file}${syncTag}`
        : `已恢复随机变体：${file}${syncTag}`
    );
  };

  const handleRestoreAllBlocked = () => {
    const nextList = clearBlockedSfxFiles();
    setBlockedFiles(nextList);
    setManifestRev((n) => n + 1);
    if (isGm) {
      void saveRoomBlockedSfxFiles(nextList);
    }
    setStatusMsg(isGm ? '已恢复全部被屏蔽的随机音效变体（已全桌同步）' : '已恢复全部被屏蔽的随机音效变体');
  };

  const handlePreviewExactFile = async (file: string, sourceSlot: string) => {
    const ok = await playSpecificSfxFile(file);
    setStatusMsg(ok ? `精确试听文件：${file}（来源槽位：${sourceSlot}）` : `无法播放文件：${file}（请检查声库是否已加载）`);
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

  const defaultMonsterVoiceSlot = useMemo(() => {
    const monster = customSlots.find((s) => s.id === 'custom_27')
      ?? customSlots.find((s) => s.category === 'monster')
      ?? customSlots[0];
    return monster?.id ?? 'custom_27';
  }, [customSlots]);

  const customVoiceOptions = useMemo(() => {
    const catOrder: Record<CustomSlotEntry['category'], number> = { monster: 0, other: 1, combat: 2, pate: 3 };
    return [...customSlots].sort((a, b) => {
      const c = catOrder[a.category] - catOrder[b.category];
      if (c !== 0) return c;
      return a.label.localeCompare(b.label, 'zh-CN');
    });
  }, [customSlots]);

  const handleSetVoice = async (
    charId: string,
    voice: 'male' | 'female' | 'custom' | 'none',
    customSlot?: string
  ) => {
    if (!roster || !OBR.isAvailable) return;
    const prev = roster.characters[charId];
    if (!prev) return;
    const pickedCustom =
      voice === 'custom'
        ? customSlot ?? prev.customHurtSfxSlot ?? (prev.kind === 'animal' ? 'custom_31' : defaultMonsterVoiceSlot)
        : prev.customHurtSfxSlot;
    const nextRoster: RoomRosterMetadata = {
      ...roster,
      characters: {
        ...roster.characters,
        [charId]: {
          ...prev,
          voiceType: voice,
          ...(voice === 'custom' ? { customHurtSfxSlot: pickedCustom } : {}),
        },
      },
    };
    setRoster(nextRoster);
    try {
      await writeRoomRoster(nextRoster);
    } catch {
      setRoster(roster);
      setStatusMsg('保存声线失败：房间档案体积超过 15.5 KB 安全上限或写入异常。');
      return;
    }
    if (voice === 'male') void playSfx('hurt_male', { force: true });
    if (voice === 'female') void playSfx('hurt_female', { force: true });
    if (voice === 'custom' && pickedCustom) void playSfx(pickedCustom, { force: true });
  };

  const charList: CharacterProfile[] = roster ? Object.values(roster.characters) : [];

  const filteredCustomSlots = useMemo(() => {
    const q = boardQuery.trim().toLowerCase();
    if (!q) return customSlots;
    return customSlots.filter(
      (s) => s.label.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)
    );
  }, [customSlots, boardQuery]);

  const filteredBindings = useMemo(() => {
    const q = bindingQuery.trim().toLowerCase();
    return SFX_BINDING_CATALOG.map((item) => {
      const files = getBindingResolvedFiles(item.slot);
      const sources = getMergedSourceSlots(item.slot);
      return { item, files, sources };
    }).filter(({ item, files, sources }) => {
      if (!q) return true;
      const hay = [
        item.group,
        item.feature,
        item.triggerDesc,
        item.slot,
        ...sources,
        ...files.map((f) => `${f.file} ${f.sourceLabel}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindingQuery, manifestRev]);

  const simDiagnosis = useMemo(() => {
    return diagnoseSfxPlanFromLogEntry(
      {
        kind: simKind,
        title: simTitle,
        detail: simDetail,
        roll: simRollLevel === 'none' ? undefined : { level: simRollLevel },
      },
      roster ?? undefined
    );
  }, [simKind, simRollLevel, simTitle, simDetail, roster]);

  return (
    <div style={{ padding: 10, height: '100vh', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #808080', paddingBottom: 6, gap: 6, flexWrap: 'wrap' }}>
        <strong>音效调音台与氛围音板</strong>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn-xs ${tab === 'studio' ? 'accent' : ''}`}
            onClick={() => setTab('studio')}
          >
            调音 ({SFX_SLOTS.length})
          </button>
          <button
            type="button"
            className={`btn-xs ${tab === 'soundboard' ? 'accent' : ''}`}
            onClick={() => {
              syncCustomList();
              setTab('soundboard');
            }}
          >
            {isGm ? '全桌音板' : '音板'} ({customSlots.length})
          </button>
          <button
            type="button"
            className={`btn-xs ${tab === 'bindings' ? 'accent' : ''}`}
            onClick={() => {
              syncCustomList();
              setTraces(getRecentSfxTraces());
              setTab('bindings');
            }}
          >
            绑定排查
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={() => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER)}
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
          {muted ? '已静音' : '声音开启'}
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

      {blockedFiles.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 6px', background: '#fef3c7', border: '1px solid #d97706', fontSize: 11 }}>
          <span>已屏蔽 {blockedFiles.length} 条随机音效变体（随机播放时自动跳过）</span>
          <button type="button" className="btn-xs" onClick={handleRestoreAllBlocked}>
            全部恢复
          </button>
        </div>
      )}
      {statusMsg && <div style={{ fontSize: 11, color: '#000080', padding: '0 2px', wordBreak: 'break-all' }}>{statusMsg}</div>}

      {tab === 'studio' && (
        <>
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

          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
            {charList.length > 0 && (
              <div className="win98-inset" style={{ padding: 6 }}>
                <div style={{ fontWeight: 700, marginBottom: 4, color: '#000080' }}>
                  角色与怪物受击声线配置（支持男/女/自定义怪物音/无；武器起播后 240ms 触发）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4 }}>
                  {charList.map((ch) => {
                    const v = ch.voiceType ?? (ch.kind === 'animal' ? 'custom' : 'none');
                    const customSlot = ch.customHurtSfxSlot ?? (ch.kind === 'animal' ? 'custom_31' : defaultMonsterVoiceSlot);
                    const kindTag = ch.kind === 'animal' ? '[宠]' : ch.kind === 'npc' ? '[敌]' : '';
                    return (
                      <div
                        key={ch.id}
                        style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, padding: '3px 5px', border: '1px dotted #999' }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {kindTag}{ch.name}
                          </span>
                          <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                            {(
                              [
                                ['male', '男'],
                                ['female', '女'],
                                ['custom', '自定'],
                                ['none', '无'],
                              ] as const
                            ).map(([code, lbl]) => (
                              <button
                                key={code}
                                type="button"
                                disabled={!isGm}
                                className={`btn-xs ${v === code ? 'accent' : ''}`}
                                style={{ padding: '1px 4px', fontSize: 10 }}
                                onClick={() => void handleSetVoice(ch.id, code)}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                        {v === 'custom' && (
                          <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                            <select
                              disabled={!isGm}
                              value={customSlot}
                              onChange={(e) => void handleSetVoice(ch.id, 'custom', e.target.value)}
                              style={{ flex: 1, minWidth: 0, fontSize: 10, padding: '1px 3px' }}
                            >
                              {customVoiceOptions.length === 0 ? (
                                <option value={customSlot}>{customSlot}</option>
                              ) : (
                                customVoiceOptions.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.category === 'monster' ? '[怪] ' : ''}{opt.label} ({opt.id})
                                  </option>
                                ))
                              )}
                            </select>
                            <button
                              type="button"
                              className="btn-xs"
                              style={{ padding: '1px 5px', fontSize: 10, flexShrink: 0 }}
                              title="试听当前绑定的自定义受击音"
                              onClick={() => void playSfx(customSlot, { force: true })}
                            >
                              ▶
                            </button>
                          </div>
                        )}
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
                      <div key={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <div style={{ display: 'flex', gap: 3, alignItems: 'stretch' }}>
                          <button
                            type="button"
                            className="btn-xs"
                            style={{ flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', textAlign: 'left', gap: 4, minWidth: 0 }}
                            title={`${s.desc}（主文件：${s.id}.mp3 / .ogg）`}
                            onClick={() => void handlePreview(s.id)}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>▶ {s.label}</span>
                            <span style={{ fontSize: 10, color: isExt ? '#15803d' : '#555', flexShrink: 0 }}>
                              {rightText}
                            </span>
                          </button>
                          {getBindingResolvedFiles(s.id).length > 0 && (
                            <button
                              type="button"
                              className="btn-xs"
                              style={{ fontSize: 10, padding: '2px 5px', flexShrink: 0 }}
                              title="展开单条音频变体，支持逐条试听与屏蔽"
                              onClick={() => setExpandedStudioSlot((prev) => (prev === s.id ? null : s.id))}
                            >
                              {expandedStudioSlot === s.id
                                ? '收起'
                                : `变体(${getSlotVariantCount(s.id)}/${getBindingResolvedFiles(s.id).length})`}
                            </button>
                          )}
                        </div>
                        {expandedStudioSlot === s.id && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '4px 5px', background: '#f8fafc', border: '1px solid #cbd5e1' }}>
                            {getBindingResolvedFiles(s.id).map((rf) => {
                              const isBlk = blockedSet.has(rf.file);
                              return (
                                <span
                                  key={`${rf.sourceSlot}_${rf.file}`}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                    padding: '1px 4px',
                                    border: '1px solid #94a3b8',
                                    background: isBlk ? '#f1f5f9' : '#ffffff',
                                    fontSize: 10,
                                    opacity: isBlk ? 0.55 : 1,
                                  }}
                                >
                                  <span style={{ fontFamily: 'Consolas, monospace', textDecoration: isBlk ? 'line-through' : 'none' }}>
                                    {rf.file}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    style={{ fontSize: 10, padding: '0 4px' }}
                                    onClick={() => void handlePreviewExactFile(rf.file, `${rf.sourceSlot}:${rf.sourceLabel}`)}
                                  >
                                    试听
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    style={{ fontSize: 10, padding: '0 4px', color: isBlk ? '#15803d' : '#b91c1c' }}
                                    onClick={() => handleToggleBlockFile(rf.file)}
                                  >
                                    {isBlk ? '恢复' : '屏蔽'}
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'soundboard' && (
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
              ? 'KP 模式：点击左侧按钮将向【全桌玩家】同步广播该音效；点击右侧「试听」仅本地私下试听。'
              : '玩家模式：点击按钮仅在本地试听；战斗内发声请使用底部栏「自由 → 说话（唤声泥颅）」。'}
          </div>

          <div style={{ maxHeight: 400, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
            {customSlots.length === 0 ? (
              <div className="win98-inset" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ color: '#444' }}>
                  尚未读取到 <code>manifest.json</code> 中的自定义音板。请点击「重载清单」或确认当前仓库 <code>./sfx_pack/manifest.json</code> 已部署完成。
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
                      {p.label}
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
                              {isGm ? '[播]' : '[听]'} {item.label}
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
                              试听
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

      {tab === 'bindings' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <button
              type="button"
              className={`btn-xs ${bindingSubTab === 'catalog' ? 'accent' : ''}`}
              onClick={() => setBindingSubTab('catalog')}
            >
              功能绑定总表 ({SFX_BINDING_CATALOG.length})
            </button>
            <button
              type="button"
              className={`btn-xs ${bindingSubTab === 'trace' ? 'accent' : ''}`}
              onClick={() => {
                setTraces(getRecentSfxTraces());
                setBindingSubTab('trace');
              }}
            >
              战报模拟 & 实战抓包 ({traces.length})
            </button>
            {bindingSubTab === 'catalog' && (
              <input
                type="text"
                value={bindingQuery}
                onChange={(e) => setBindingQuery(e.target.value)}
                placeholder="筛选功能 / 槽位 / 文件名..."
                style={{ flex: 1, fontSize: 11, padding: '2px 5px' }}
              />
            )}
          </div>

          {bindingSubTab === 'catalog' ? (
            <div style={{ maxHeight: 415, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
              {BINDING_GROUPS.map((grp) => {
                const rows = filteredBindings.filter((r) => r.item.group === grp);
                if (rows.length === 0) return null;
                return (
                  <div key={grp} className="win98-inset" style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ fontWeight: 700, color: '#000080' }}>{grp}（{rows.length}）</div>
                    {rows.map(({ item, files, sources }) => (
                      <div
                        key={item.id}
                        style={{ border: '1px solid #b5b5b5', background: '#efefef', padding: '5px 6px', display: 'flex', flexDirection: 'column', gap: 4 }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ fontSize: 11.5 }}>{item.feature}</strong>
                            <span style={{ fontSize: 10, color: '#555', marginLeft: 6, fontFamily: 'Consolas, monospace' }}>
                              {item.slot}
                              {sources.length > 1 ? ` ← [${sources.join(' + ')}]` : ''}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn-xs accent"
                            style={{ flexShrink: 0, padding: '1px 7px' }}
                            onClick={() => void handlePreview(item.slot)}
                          >
                            {files.length > 1 ? `随机 (${files.length})` : '试听'}
                          </button>
                        </div>

                        <div style={{ fontSize: 10.5, color: '#444' }}>触发条件：{item.triggerDesc}</div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                          {files.length === 0 ? (
                            <span style={{ fontSize: 10, color: '#9a3412' }}>
                              {item.externalOnly
                                ? '（当前清单无匹配外链文件 → 静音跳过）'
                                : '（当前清单无外链文件 → 自动回退内置合成音）'}
                            </span>
                          ) : (
                            files.map((f) => (
                              <span
                                key={`${item.id}_${f.file}`}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 2,
                                  opacity: blockedSet.has(f.file) ? 0.5 : 1,
                                }}
                              >
                                <button
                                  type="button"
                                  className="btn-xs"
                                  style={{
                                    fontSize: 10,
                                    padding: '1px 5px',
                                    fontFamily: 'Consolas, monospace',
                                    textDecoration: blockedSet.has(f.file) ? 'line-through' : 'none',
                                  }}
                                  title={`精确试听 ${f.file}（来自槽位 ${f.sourceSlot} · ${f.sourceLabel}）`}
                                  onClick={() => void handlePreviewExactFile(f.file, `${f.sourceSlot}:${f.sourceLabel}`)}
                                >
                                  ▶ {f.file}
                                  {sources.length > 1 ? ` [${f.sourceLabel}]` : ''}
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  style={{ fontSize: 10, padding: '1px 4px', color: blockedSet.has(f.file) ? '#15803d' : '#b91c1c' }}
                                  title={blockedSet.has(f.file) ? '恢复此音效变体' : '屏蔽此随机音效变体'}
                                  onClick={() => handleToggleBlockFile(f.file)}
                                >
                                  {blockedSet.has(f.file) ? '恢复' : '屏蔽'}
                                </button>
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ maxHeight: 415, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
              {/* 战报匹配模拟器 */}
              <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ fontWeight: 700, color: '#000080' }}>战报匹配模拟器（直接测试当前正则优先级）</div>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  <select
                    value={simKind}
                    onChange={(e) => setSimKind(e.target.value)}
                    style={{ fontSize: 11, padding: '2px 4px' }}
                  >
                    <option value="damage">kind: damage</option>
                    <option value="turn">kind: turn</option>
                    <option value="roll">kind: roll</option>
                    <option value="stress">kind: stress</option>
                    <option value="red_circle">kind: red_circle</option>
                    <option value="status">kind: status</option>
                    <option value="system">kind: system</option>
                  </select>
                  <select
                    value={simRollLevel}
                    onChange={(e) => setSimRollLevel(e.target.value)}
                    style={{ fontSize: 11, padding: '2px 4px' }}
                  >
                    <option value="none">常规出目</option>
                    <option value="critical">大成功 (01)</option>
                    <option value="fumble">大失败 (96-100)</option>
                  </select>
                  <input
                    type="text"
                    value={simTitle}
                    onChange={(e) => setSimTitle(e.target.value)}
                    placeholder="战报标题（如：比尔 使用 消防斧 命中 敌方）"
                    style={{ flex: 1, minWidth: 180, fontSize: 11, padding: '2px 5px' }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    type="text"
                    value={simDetail}
                    onChange={(e) => setSimDetail(e.target.value)}
                    placeholder="战报详情（如：造成 6 点伤害，HP归零）"
                    style={{ flex: 1, fontSize: 11, padding: '2px 5px' }}
                  />
                  <button
                    type="button"
                    className="btn-xs accent"
                    disabled={simDiagnosis.cues.length === 0}
                    onClick={() => void playSfxPlan(simDiagnosis.cues, { force: true })}
                  >
                    ▶ 按实战序列试听
                  </button>
                </div>
                <div style={{ fontSize: 11, background: '#fff', border: '1px solid #999', padding: '4px 6px' }}>
                  <div>
                    <strong>命中规则：</strong>
                    <span style={{ color: '#000080' }}>{simDiagnosis.matchedRule}</span>
                  </div>
                  <div style={{ marginTop: 2, fontFamily: 'Consolas, monospace', fontSize: 10.5 }}>
                    <strong>排出队列：</strong>
                    {simDiagnosis.cues.length === 0
                      ? '（无声音）'
                      : simDiagnosis.cues
                          .map((c) => `${c.slot}${c.delayMs ? `@+${c.delayMs}ms` : ''}${c.externalOnly ? '(仅外链)' : ''}`)
                          .join('  →  ')}
                  </div>
                </div>
              </div>

              {/* 最近实战触发抓包 */}
              <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ color: '#000080' }}>最近实战触发记录（最多保留 25 条）</strong>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" className="btn-xs" onClick={() => setTraces(getRecentSfxTraces())}>
                      刷新
                    </button>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        clearRecentSfxTraces();
                        setTraces([]);
                      }}
                    >
                      清空
                    </button>
                  </div>
                </div>
                {traces.length === 0 ? (
                  <div style={{ fontSize: 11, color: '#555' }}>
                    暂无战报触发记录。在房间里执行任意攻击、掷骰、开门或开关回合后，点「刷新」即可查看每条战报实际命中了哪条音效规则。
                  </div>
                ) : (
                  traces.map((tr, idx) => (
                    <div
                      key={`${tr.at}_${idx}`}
                      style={{ border: '1px solid #b5b5b5', background: '#efefef', padding: '4px 6px', fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
                        <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          [{tr.kind}] {tr.title}
                        </span>
                        <button
                          type="button"
                          className="btn-xs"
                          style={{ flexShrink: 0 }}
                          disabled={tr.cues.length === 0}
                          onClick={() => void playSfxPlan(tr.cues, { force: true })}
                        >
                          ▶ 重放
                        </button>
                      </div>
                      {tr.detail && <div style={{ fontSize: 10, color: '#555' }}>{tr.detail}</div>}
                      <div style={{ fontSize: 10.5, color: '#000080' }}>
                        命中：{tr.matchedRule}
                        {tr.cues.length > 0 && (
                          <span style={{ fontFamily: 'Consolas, monospace', color: '#15803d', marginLeft: 6 }}>
                            [{tr.cues.map((c) => `${c.slot}${c.delayMs ? `+${c.delayMs}ms` : ''}`).join(', ')}]
                          </span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
