import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
} from '../types/metadata';
import { sendBroadcast } from '../obr/broadcast';
import { safeObrUnsub } from '../obr/gmLeaderElection';
import { extractRoomRoster, patchRoomRoster } from '../obr/storage';
import {
  addVariantToSfxSlot,
  clearBlockedSfxFiles,
  clearRecentSfxTraces,
  createUserSfxSlot,
  deleteUserSfxSlot,
  diagnoseSfxPlanFromLogEntry,
  exportSfxConfigJson,
  getAllAvailableSfxFiles,
  getBindingResolvedFiles,
  getBlockedSfxFiles,
  getCachedRoomSfxBaseUrl,
  getCustomSlotEntries,
  getEffectiveSfxBaseUrl,
  getLastVariantTag,
  getMergedSourceSlots,
  getRecentSfxTraces,
  getSfxFileLabel,
  getSfxUserOverrides,
  getSfxVolume,
  getSlotVariantCount,
  importSfxConfigJson,
  isSfxMuted,
  playSfx,
  playSfxPlan,
  playSpecificSfxFile,
  PRATTLING_PATES,
  refreshRoomSfxConfig,
  reloadRoomSfxManifest,
  removeVariantFromSfxSlot,
  renameUserSfxSlot,
  resetAllSfxOverrides,
  restoreSfxSlotDefaults,
  restoreVariantInSfxSlot,
  runFullSfxHealthCheck,
  saveRoomBlockedSfxFiles,
  saveRoomSfxBaseUrl,
  setSfxFileBlocked,
  setSfxFileLabelOverride,
  setSfxMuted,
  setSfxVolume,
  SFX_BINDING_CATALOG,
  SFX_SLOT_GROUPS,
  SFX_SLOTS,
  subscribeSfxPrefsChange,
  SYNTH_ONLY_SENTINEL,
  unlockSfxAudioGesture,
  type CatalogSfxFileEntry,
  type CustomSlotEntry,
  type SfxHealthCheckReport,
  type SfxSlotId,
  type SfxTraceRecord,
  type SfxUserOverrides,
} from '../rules/sfxEngine';

const BOARD_CATS: Array<{ key: CustomSlotEntry['category']; title: string }> = [
  { key: 'monster', title: '怪物音效库（写怪物卡 & 氛围广播）' },
  { key: 'user', title: '自定义新建音效槽' },
  { key: 'animal', title: '宠物狗与动物指令' },
  { key: 'pate', title: '唤声泥颅（快速发声 · 已保留）' },
  { key: 'other', title: '其他扩展音板' },
];

const BINDING_GROUPS = [
  'UI 与战局节点',
  '掷骰与危机',
  '枪械系统',
  '近战与对抗',
  '投掷、爆破与元素',
  '移动、装备与交互',
  '受击、动物与怪物',
  '自由动作 · 唤声泥颅与吠叫',
] as const;

type CharVoiceFilter = 'hurt_male' | 'hurt_female' | 'monster' | 'animal' | 'all';

export function SfxStudioModal() {
  const [tab, setTab] = useState<'studio' | 'soundboard' | 'bindings'>('studio');
  const [bindingSubTab, setBindingSubTab] = useState<'catalog' | 'trace' | 'io'>('catalog');
  const [volume, setVolume] = useState<number>(getSfxVolume);
  const [muted, setMuted] = useState<boolean>(isSfxMuted);
  const [isGm, setIsGm] = useState<boolean>(false);
  const [baseUrl, setBaseUrl] = useState<string>(getCachedRoomSfxBaseUrl);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [lastBadge, setLastBadge] = useState<Record<string, string>>({});
  const [roster, setRoster] = useState<RoomRosterMetadata | null>(null);
  const [customSlots, setCustomSlots] = useState<CustomSlotEntry[]>(() => getCustomSlotEntries());
  const [overrides, setOverrides] = useState<SfxUserOverrides>(() => getSfxUserOverrides());
  const [studioQuery, setStudioQuery] = useState<string>('');
  const [boardQuery, setBoardQuery] = useState<string>('');
  const [bindingQuery, setBindingQuery] = useState<string>('');
  const [manifestRev, setManifestRev] = useState<number>(0);
  const [blockedFiles, setBlockedFiles] = useState<string[]>(() => getBlockedSfxFiles());
  const [expandedStudioSlot, setExpandedStudioSlot] = useState<string | null>(null);
  const [expandedBoardSlot, setExpandedBoardSlot] = useState<string | null>(null);
  const [showPickerForSlot, setShowPickerForSlot] = useState<string | null>(null);
  const [pickerQuery, setPickerQuery] = useState<string>('');
  const [pickerGroup, setPickerGroup] = useState<string>('ALL');
  const [addUrlInput, setAddUrlInput] = useState<string>('');
  const [addLabelInput, setAddLabelInput] = useState<string>('');
  const [newSlotName, setNewSlotName] = useState<string>('');
  const [editingLabelFile, setEditingLabelFile] = useState<string | null>(null);
  const [editingLabelDraft, setEditingLabelDraft] = useState<string>('');

  // 角色精细受击音选择器
  const [expandedCharVoiceId, setExpandedCharVoiceId] = useState<string | null>(null);
  const [charVoiceFilter, setCharVoiceFilter] = useState<CharVoiceFilter>('hurt_male');
  const [charVoiceQuery, setCharVoiceQuery] = useState<string>('');

  // 战报模拟 / 导入导出状态
  const [traces, setTraces] = useState<SfxTraceRecord[]>(() => getRecentSfxTraces());
  const [simKind, setSimKind] = useState<string>('damage');
  const [simRollLevel, setSimRollLevel] = useState<string>('none');
  const [simTitle, setSimTitle] = useState<string>('比尔 使用 消防斧 命中 敌方单位');
  const [simDetail, setSimDetail] = useState<string>('造成 6 点伤害');
  const [ioJsonText, setIoJsonText] = useState<string>('');
  const [healthChecking, setHealthChecking] = useState<boolean>(false);
  const [healthProgress, setHealthProgress] = useState<string>('');
  const [healthReport, setHealthReport] = useState<SfxHealthCheckReport | null>(null);

  useEffect(() => {
    return subscribeSfxPrefsChange((snap) => {
      setVolume(snap.volume);
      setMuted(snap.muted);
    });
  }, []);

  const blockedSet = useMemo(() => new Set(blockedFiles), [blockedFiles]);

  const syncAllSfxUi = () => {
    setCustomSlots(getCustomSlotEntries());
    setOverrides(getSfxUserOverrides());
    setBlockedFiles(getBlockedSfxFiles());
    setManifestRev((n) => n + 1);
  };

  useEffect(() => {
    if (!OBR.isAvailable) return;
    let disposed = false;
    let unsubMeta: (() => void) | null = null;
    OBR.onReady(() => {
      if (disposed) return;
      void OBR.player.getRole().then((r) => {
        if (!disposed) setIsGm(r === 'GM');
      });
      void refreshRoomSfxConfig().then((u) => {
        if (disposed) return;
        setBaseUrl(u);
        syncAllSfxUi();
      });
      void OBR.room.getMetadata().then((meta) => {
        if (disposed) return;
        const r = extractRoomRoster(meta);
        if (r && r.characters) setRoster(r);
      });
      try {
        unsubMeta = OBR.room.onMetadataChange((meta) => {
          if (disposed) return;
          const r = extractRoomRoster(meta);
          if (r && r.characters) setRoster(r);
        });
      } catch {
        unsubMeta = null;
      }
    });
    return () => {
      disposed = true;
      safeObrUnsub(unsubMeta);
    };
  }, []);

  const allCatalogFiles: CatalogSfxFileEntry[] = useMemo(() => {
    return getAllAvailableSfxFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifestRev]);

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

  const handlePreview = async (slot: SfxSlotId, overrideFiles?: string[]) => {
    const src = await playSfx(slot, { force: true, overrideFiles });
    if (src === 'external') {
      const tag = getLastVariantTag(slot) ?? '声库';
      setLastBadge((prev) => ({ ...prev, [slot]: tag }));
      setStatusMsg(`试听 ${slot} → ${tag}`);
    } else if (src === 'synth') {
      setLastBadge((prev) => ({ ...prev, [slot]: '内置' }));
      setStatusMsg(`试听 ${slot} → 内置合成兜底`);
    } else {
      setStatusMsg(`试听 ${slot} → 当前无可用音频变体`);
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
        ? `已全局屏蔽变体：${getSfxFileLabel(file)}${syncTag}`
        : `已恢复变体：${getSfxFileLabel(file)}${syncTag}`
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

  const handlePreviewExactFile = async (file: string, sourceHint: string) => {
    const ok = await playSpecificSfxFile(file);
    setStatusMsg(
      ok
        ? `精确试听：${getSfxFileLabel(file)} [${file}]（${sourceHint}）`
        : `无法播放文件：${file}（请检查声库或外链 URL）`
    );
  };

  const handleBroadcastSlot = async (slot: string, label: string, exactFile?: string) => {
    if (!OBR.isAvailable || !isGm) {
      if (exactFile) await handlePreviewExactFile(exactFile, label);
      else await handlePreview(slot);
      return;
    }
    const eventId = `kp_sfx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await sendBroadcast({
      type: 'PLAY_SFX',
      eventId,
      slot,
      ...(exactFile ? { file: exactFile } : {}),
    });
    setStatusMsg(
      exactFile
        ? `已全桌广播单条音效：【${getSfxFileLabel(exactFile)}】(${exactFile})`
        : `已全桌广播音效槽：【${label}】(${slot})`
    );
  };

  const handleAddToSlot = async (slot: string, fileOrUrl: string, customLabel?: string) => {
    await addVariantToSfxSlot(slot, fileOrUrl, customLabel, isGm);
    syncAllSfxUi();
    setStatusMsg(
      `已添加「${customLabel?.trim() || getSfxFileLabel(fileOrUrl)}」到 ${slot}${isGm ? '（已全桌同步）' : '（本地生效）'}`
    );
  };

  const handleRemoveFromSlot = async (slot: string, fileOrUrl: string) => {
    await removeVariantFromSfxSlot(slot, fileOrUrl, isGm);
    syncAllSfxUi();
    setStatusMsg(
      `已从 ${slot} 移除「${getSfxFileLabel(fileOrUrl)}」${isGm ? '（已全桌同步）' : '（本地生效）'}`
    );
  };

  const handleRestoreInSlot = async (slot: string, fileOrUrl: string) => {
    await restoreVariantInSfxSlot(slot, fileOrUrl, isGm);
    syncAllSfxUi();
    setStatusMsg(`已在 ${slot} 恢复「${getSfxFileLabel(fileOrUrl)}」`);
  };

  const handleRestoreSlotDefaults = async (slot: string) => {
    await restoreSfxSlotDefaults(slot, isGm);
    syncAllSfxUi();
    setStatusMsg(`已将 ${slot} 恢复为默认声库列表${isGm ? '（已全桌同步）' : ''}`);
  };

  const handleSaveFileLabel = async (file: string) => {
    await setSfxFileLabelOverride(file, editingLabelDraft, isGm);
    setEditingLabelFile(null);
    setEditingLabelDraft('');
    syncAllSfxUi();
    setStatusMsg(`已更新备注名：${file} → ${editingLabelDraft.trim() || '（恢复默认）'}`);
  };

  const handleCreateUserSlot = async () => {
    const title = newSlotName.trim();
    if (!title) return;
    const res = await createUserSfxSlot(title, isGm);
    setNewSlotName('');
    setExpandedStudioSlot(res.slotId);
    setShowPickerForSlot(res.slotId);
    syncAllSfxUi();
    setStatusMsg(`已新建自定义槽位：【${title}】(${res.slotId})，现在可以往里挑音频或贴外链了`);
  };

  const handleDeleteUserSlot = async (slotId: string, label: string) => {
    await deleteUserSfxSlot(slotId, isGm);
    if (expandedStudioSlot === slotId) setExpandedStudioSlot(null);
    if (showPickerForSlot === slotId) setShowPickerForSlot(null);
    syncAllSfxUi();
    setStatusMsg(`已删除自定义槽位：【${label}】(${slotId})`);
  };

  const handleSaveUrl = async () => {
    try {
      const saved = await saveRoomSfxBaseUrl(baseUrl);
      setBaseUrl(saved);
      setLastBadge({});
      syncAllSfxUi();
      const eff = getEffectiveSfxBaseUrl();
      setStatusMsg(
        saved === SYNTH_ONLY_SENTINEL
          ? '已切换为纯内置复古合成音（全桌同步）。'
          : `已同步声库（${eff ? (saved ? '自定义外链' : '同仓库默认 ./sfx_pack/') : '内置合成'}），共收录 ${getAllAvailableSfxFiles().length} 条音频。`
      );
    } catch {
      setStatusMsg('保存失败，请确认处于有效房间内。');
    }
  };

  const handleReloadManifest = async () => {
    await reloadRoomSfxManifest(true);
    setLastBadge({});
    syncAllSfxUi();
    setStatusMsg(`已重载 manifest.json（当前共 ${getAllAvailableSfxFiles().length} 条音频）。`);
  };

  const defaultMonsterVoiceSlot = 'monster_hurt';

  const customVoiceOptions = useMemo(() => {
    const catOrder: Record<CustomSlotEntry['category'], number> = {
      monster: 0,
      user: 1,
      animal: 2,
      pate: 3,
      other: 4,
    };
    return [...customSlots].sort((a, b) => {
      const c = catOrder[a.category] - catOrder[b.category];
      if (c !== 0) return c;
      return a.label.localeCompare(b.label, 'zh-CN');
    });
  }, [customSlots]);

  const commitCharacterVoice = async (
    charId: string,
    patch: Partial<Pick<CharacterProfile, 'voiceType' | 'customHurtSfxSlot' | 'customHurtFiles'>>,
    previewFn?: () => void
  ) => {
    if (!roster || !OBR.isAvailable) return;
    const prevRoster = roster;
    const prev = prevRoster.characters[charId];
    if (!prev) return;
    try {
      const updated = await patchRoomRoster((latest) => {
        const latestChar = latest.characters[charId];
        if (!latestChar) return null;
        const nextChar: CharacterProfile = { ...latestChar, ...patch };
        if (!nextChar.customHurtFiles || nextChar.customHurtFiles.length === 0) {
          delete nextChar.customHurtFiles;
        }
        return {
          ...latest,
          characters: {
            ...latest.characters,
            [charId]: nextChar,
          },
        };
      });
      setRoster(updated);
    } catch {
      setRoster(prevRoster);
      setStatusMsg('保存声线失败：房间档案体积超过 15.5 KB 安全上限或写入异常。');
      return;
    }
    previewFn?.();
  };

  const handleSetVoice = async (
    charId: string,
    voice: 'male' | 'female' | 'custom' | 'none',
    customSlot?: string
  ) => {
    if (!roster) return;
    const prev = roster.characters[charId];
    if (!prev) return;
    const pickedCustom =
      voice === 'custom'
        ? customSlot ?? prev.customHurtSfxSlot ?? (prev.kind === 'animal' ? 'animal_hurt' : defaultMonsterVoiceSlot)
        : prev.customHurtSfxSlot;
    await commitCharacterVoice(
      charId,
      {
        voiceType: voice,
        ...(voice === 'custom' ? { customHurtSfxSlot: pickedCustom } : {}),
        ...(voice === 'none' ? { customHurtFiles: undefined } : {}),
      },
      () => {
        if (voice === 'male') void playSfx('hurt_male', { force: true });
        if (voice === 'female') void playSfx('hurt_female', { force: true });
        if (voice === 'custom' && pickedCustom) void playSfx(pickedCustom, { force: true });
      }
    );
  };

  const handleToggleCharCustomFile = async (ch: CharacterProfile, file: string) => {
    const cur = ch.customHurtFiles ?? [];
    const exists = cur.includes(file);
    const nextFiles = exists ? cur.filter((f) => f !== file) : [...cur, file];
    const nextVoice = ch.voiceType === 'none' ? 'custom' : ch.voiceType ?? (ch.kind === 'animal' ? 'custom' : 'male');
    await commitCharacterVoice(
      ch.id,
      {
        voiceType: nextVoice,
        customHurtFiles: nextFiles.length > 0 ? nextFiles : undefined,
      },
      () => {
        if (!exists) void playSpecificSfxFile(file);
      }
    );
    setStatusMsg(
      exists
        ? `已从【${ch.name}】移除专属受击音：${getSfxFileLabel(file)}`
        : `已将「${getSfxFileLabel(file)}」绑定给【${ch.name}】作为专属受击音`
    );
  };

  const charList: CharacterProfile[] = roster ? Object.values(roster.characters) : [];

  const filteredCharVoiceCandidates = useMemo(() => {
    const q = charVoiceQuery.trim().toLowerCase();
    return allCatalogFiles.filter((f) => {
      if (charVoiceFilter === 'hurt_male' && f.slotId !== 'hurt_male') return false;
      if (charVoiceFilter === 'hurt_female' && f.slotId !== 'hurt_female') return false;
      if (charVoiceFilter === 'monster' && f.group !== '怪物音效库' && f.group !== '模拟恐怖与第一战') return false;
      if (charVoiceFilter === 'animal' && !f.slotId.startsWith('animal_')) return false;
      if (!q) return true;
      return `${f.label} ${f.file} ${f.slotLabel}`.toLowerCase().includes(q);
    });
  }, [allCatalogFiles, charVoiceFilter, charVoiceQuery]);

  const filteredPickerCandidates = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return allCatalogFiles.filter((f) => {
      if (pickerGroup !== 'ALL' && f.group !== pickerGroup) return false;
      if (!q) return true;
      return `${f.label} ${f.file} ${f.slotLabel} ${f.group}`.toLowerCase().includes(q);
    });
  }, [allCatalogFiles, pickerGroup, pickerQuery]);

  const filteredCustomSlots = useMemo(() => {
    const q = boardQuery.trim().toLowerCase();
    if (!q) return customSlots;
    return customSlots.filter((s) => {
      const files = getBindingResolvedFiles(s.id);
      const hay = `${s.label} ${s.id} ${files.map((f) => f.fileLabel).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customSlots, boardQuery, manifestRev]);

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
        ...files.map((f) => `${f.file} ${f.fileLabel} ${f.sourceLabel}`),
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

  const userCreatedSlots = useMemo(
    () => Object.entries(overrides.customSlots),
    [overrides.customSlots]
  );

  const renderSlotEditorDrawer = (slotId: string, isUserSlot = false) => {
    const files = getBindingResolvedFiles(slotId, true);
    const hasCustomDiff =
      (overrides.addedVariants[slotId]?.length ?? 0) > 0 ||
      (overrides.removedSlotFiles[slotId]?.length ?? 0) > 0;
    const isPicking = showPickerForSlot === slotId;

    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: '6px 7px',
          background: '#f8fafc',
          border: '1px solid #94a3b8',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 10.5, color: '#334155', fontWeight: 700 }}>
            槽位变体管理（{files.filter((f) => !f.isRemovedInSlot && !blockedSet.has(f.file)).length} 条生效）
          </span>
          <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn-xs ${isPicking ? 'accent' : ''}`}
              style={{ fontSize: 10, padding: '1px 6px' }}
              onClick={() => {
                setShowPickerForSlot(isPicking ? null : slotId);
                setPickerQuery('');
              }}
            >
              {isPicking ? '收起添加' : '+ 添加音频 / 外链'}
            </button>
            {hasCustomDiff && !isUserSlot && (
              <button
                type="button"
                className="btn-xs"
                style={{ fontSize: 10, padding: '1px 5px' }}
                onClick={() => void handleRestoreSlotDefaults(slotId)}
              >
                恢复默认
              </button>
            )}
            {isUserSlot && (
              <>
                <button
                  type="button"
                  className="btn-xs"
                  style={{ fontSize: 10, padding: '1px 5px' }}
                  onClick={() => {
                    const next = window.prompt('重命名自定义音效槽：', overrides.customSlots[slotId] ?? slotId);
                    if (next && next.trim()) {
                      void renameUserSfxSlot(slotId, next, isGm).then(() => syncAllSfxUi());
                    }
                  }}
                >
                  重命名
                </button>
                <button
                  type="button"
                  className="btn-xs danger"
                  style={{ fontSize: 10, padding: '1px 5px' }}
                  onClick={() => void handleDeleteUserSlot(slotId, overrides.customSlots[slotId] ?? slotId)}
                >
                  删除槽位
                </button>
              </>
            )}
          </div>
        </div>

        {/* 变体条目列表 */}
        {files.length === 0 ? (
          <div style={{ fontSize: 10.5, color: '#64748b' }}>
            当前槽位暂无音频，点击上方「+ 添加音频 / 外链」从声库挑选或粘贴音频链接。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {files.map((rf) => {
              const isBlk = blockedSet.has(rf.file);
              const isOff = Boolean(rf.isRemovedInSlot || isBlk);
              const isEditingThis = editingLabelFile === rf.file;
              return (
                <div
                  key={`${rf.sourceSlot}_${rf.file}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 4,
                    padding: '2px 5px',
                    border: '1px solid #cbd5e1',
                    background: isOff ? '#f1f5f9' : '#ffffff',
                    opacity: isOff ? 0.6 : 1,
                    fontSize: 10.5,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flex: 1 }}>
                    <button
                      type="button"
                      className="btn-xs"
                      style={{ fontSize: 10, padding: '0 4px', flexShrink: 0 }}
                      onClick={() => void handlePreviewExactFile(rf.file, `${slotId}`)}
                    >
                      ▶
                    </button>
                    {isEditingThis ? (
                      <div style={{ display: 'flex', gap: 3, flex: 1, minWidth: 0 }}>
                        <input
                          type="text"
                          value={editingLabelDraft}
                          onChange={(e) => setEditingLabelDraft(e.target.value)}
                          style={{ flex: 1, fontSize: 10.5, padding: '1px 4px', minWidth: 60 }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveFileLabel(rf.file);
                            if (e.key === 'Escape') setEditingLabelFile(null);
                          }}
                        />
                        <button
                          type="button"
                          className="btn-xs accent"
                          style={{ fontSize: 10, padding: '0 5px' }}
                          onClick={() => void handleSaveFileLabel(rf.file)}
                        >
                          保存
                        </button>
                      </div>
                    ) : (
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          textDecoration: isOff ? 'line-through' : 'none',
                        }}
                        title={rf.file}
                      >
                        <strong>{rf.fileLabel}</strong>
                        <span style={{ color: '#64748b', fontSize: 9.5, marginLeft: 4, fontFamily: 'Consolas, monospace' }}>
                          {rf.isUserAdded ? '[自添] ' : ''}
                          {rf.file.length > 28 ? `${rf.file.slice(0, 26)}…` : rf.file}
                        </span>
                      </span>
                    )}
                  </div>
                  {!isEditingThis && (
                    <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn-xs"
                        style={{ fontSize: 10, padding: '0 4px' }}
                        onClick={() => {
                          setEditingLabelFile(rf.file);
                          setEditingLabelDraft(rf.fileLabel);
                        }}
                      >
                        改名
                      </button>
                      {rf.isRemovedInSlot ? (
                        <button
                          type="button"
                          className="btn-xs"
                          style={{ fontSize: 10, padding: '0 4px', color: '#15803d' }}
                          onClick={() => void handleRestoreInSlot(slotId, rf.file)}
                        >
                          恢复
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-xs"
                          style={{ fontSize: 10, padding: '0 4px', color: '#b91c1c' }}
                          onClick={() => void handleRemoveFromSlot(slotId, rf.file)}
                        >
                          {rf.isUserAdded ? '删除' : '移除'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 添加音频面板（支持从库里挑 + 贴外部 URL） */}
        {isPicking && (
          <div style={{ borderTop: '1px dashed #94a3b8', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <input
                type="text"
                value={addUrlInput}
                onChange={(e) => setAddUrlInput(e.target.value)}
                placeholder="粘贴外链音频 URL (https://...ogg/.mp3/.wav)"
                style={{ flex: 2, minWidth: 150, fontSize: 10.5, padding: '2px 5px' }}
              />
              <input
                type="text"
                value={addLabelInput}
                onChange={(e) => setAddLabelInput(e.target.value)}
                placeholder="中文备注（可选）"
                style={{ flex: 1, minWidth: 85, fontSize: 10.5, padding: '2px 5px' }}
              />
              <button
                type="button"
                className="btn-xs accent"
                style={{ fontSize: 10, padding: '1px 7px' }}
                disabled={!addUrlInput.trim()}
                onClick={() => {
                  const u = addUrlInput.trim();
                  if (!u) return;
                  void handleAddToSlot(slotId, u, addLabelInput);
                  setAddUrlInput('');
                  setAddLabelInput('');
                }}
              >
                + 加入外链
              </button>
            </div>

            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <select
                value={pickerGroup}
                onChange={(e) => setPickerGroup(e.target.value)}
                style={{ fontSize: 10.5, padding: '2px 4px' }}
              >
                <option value="ALL">全库 ({allCatalogFiles.length})</option>
                {SFX_SLOT_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                <option value="唤声泥颅">唤声泥颅</option>
              </select>
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="从现有声库搜索挑选（如：咆哮 / 玻璃 / 弹反 / 女声）..."
                style={{ flex: 1, fontSize: 10.5, padding: '2px 5px' }}
              />
            </div>

            <div style={{ maxHeight: 150, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 3 }}>
              {filteredPickerCandidates.slice(0, 80).map((cand) => {
                const alreadyIn = files.some((x) => x.file === cand.file && !x.isRemovedInSlot);
                return (
                  <div
                    key={cand.file}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 3,
                      padding: '2px 4px',
                      background: alreadyIn ? '#dcfce7' : '#fff',
                      border: '1px solid #cbd5e1',
                      fontSize: 10,
                    }}
                  >
                    <button
                      type="button"
                      className="btn-xs"
                      style={{ fontSize: 9.5, padding: '0 4px', flexShrink: 0 }}
                      onClick={() => void handlePreviewExactFile(cand.file, cand.slotLabel)}
                    >
                      ▶
                    </button>
                    <span
                      style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      title={`${cand.label} (${cand.file} · ${cand.slotLabel})`}
                    >
                      {cand.label}
                    </span>
                    <button
                      type="button"
                      className={`btn-xs ${alreadyIn ? '' : 'accent'}`}
                      style={{ fontSize: 9.5, padding: '0 5px', flexShrink: 0 }}
                      disabled={alreadyIn}
                      onClick={() => void handleAddToSlot(slotId, cand.file)}
                    >
                      {alreadyIn ? '已在' : '+加'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ padding: 10, height: '100vh', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #808080', paddingBottom: 6, gap: 6, flexWrap: 'wrap' }}>
        <strong>音效调音台与角色声线管理</strong>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn-xs ${tab === 'studio' ? 'accent' : ''}`}
            onClick={() => setTab('studio')}
          >
            调音与编辑 ({SFX_SLOTS.length + userCreatedSlots.length})
          </button>
          <button
            type="button"
            className={`btn-xs ${tab === 'soundboard' ? 'accent' : ''}`}
            onClick={() => {
              syncAllSfxUi();
              setTab('soundboard');
            }}
          >
            {isGm ? '全桌音板' : '音板'} ({customSlots.length})
          </button>
          <button
            type="button"
            className={`btn-xs ${tab === 'bindings' ? 'accent' : ''}`}
            onClick={() => {
              syncAllSfxUi();
              setTraces(getRecentSfxTraces());
              setTab('bindings');
            }}
          >
            绑定与导入导出
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={() => void closeScaledModal(POPOVER_IDS.UTILITY_MODAL)}
          >
            关闭
          </button>
        </div>
      </div>

      {/* 本地音量控制 + 一键体检 */}
      <div className="win98-inset" style={{ padding: 7, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn-xs ${muted ? 'danger' : 'accent'}`}
          onClick={() => {
            unlockSfxAudioGesture();
            handleToggleMute();
          }}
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
            onChange={(e) => {
              unlockSfxAudioGesture();
              handleVolumeChange(Number(e.target.value) / 100);
            }}
            style={{ flex: 1 }}
          />
          <span style={{ width: 34, textAlign: 'right' }}>{Math.round(volume * 100)}%</span>
        </label>
        <button
          type="button"
          className="btn-xs"
          title="按当前音量实播一段「0ms 掷骰 -> +220ms 大成功 -> +360ms 手枪开火 -> +600ms 男声受击」A1 连招"
          onClick={() => {
            unlockSfxAudioGesture();
            void playSfxPlan(
              [
                { slot: 'dice_roll', delayMs: 0 },
                { slot: 'roll_crit', delayMs: 220 },
                { slot: 'gun_handgun', delayMs: 360 },
                { slot: 'hurt_male', delayMs: 600 },
              ],
              { force: true }
            );
            setStatusMsg('正在试听 A1 四段连招：0ms 掷骰 → +220ms 大成功 → +360ms 手枪 → +600ms 受击');
          }}
        >
          试听A1连招
        </button>
        <button
          type="button"
          className="btn-xs accent"
          disabled={healthChecking}
          title="并发请求校验全部 68 个业务槽位与 237+ 条音频文件的线上可达性与完整性"
          onClick={() => {
            setHealthChecking(true);
            setHealthProgress('正在准备...');
            void runFullSfxHealthCheck((done, total) => {
              setHealthProgress(`${done}/${total}`);
            })
              .then((rep) => {
                setHealthReport(rep);
              })
              .finally(() => {
                setHealthChecking(false);
                setHealthProgress('');
              });
          }}
        >
          {healthChecking ? `体检中 ${healthProgress}` : '全声库体检'}
        </button>
      </div>

      {healthReport && (
        <div
          style={{
            padding: '5px 8px',
            fontSize: 11,
            background:
              healthReport.emptySlots.length === 0 && healthReport.failedFiles.length === 0
                ? '#dcfce7'
                : '#fee2e2',
            border: `1px solid ${
              healthReport.emptySlots.length === 0 && healthReport.failedFiles.length === 0
                ? '#16a34a'
                : '#dc2626'
            }`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <span>
            <strong>
              {healthReport.emptySlots.length === 0 && healthReport.failedFiles.length === 0
                ? '[体检全绿通过]'
                : '[发现异常项]'}
            </strong>{' '}
            业务槽位 {healthReport.coveredSlots}/{healthReport.totalSlots} 已绑定，音频文件{' '}
            {healthReport.okFiles}/{healthReport.totalFiles} 在线正常（耗时 {healthReport.durationMs}ms）
            {healthReport.emptySlots.length > 0 &&
              `｜空槽位：${healthReport.emptySlots.join(', ')}`}
            {healthReport.failedFiles.length > 0 &&
              `｜异常文件：${healthReport.failedFiles
                .slice(0, 5)
                .map((f) => `${f.file}(${f.reason})`)
                .join(', ')}`}
          </span>
          <button type="button" className="btn-xs" onClick={() => setHealthReport(null)}>
            收起
          </button>
        </div>
      )}

      {blockedFiles.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 6px', background: '#fef3c7', border: '1px solid #d97706', fontSize: 11 }}>
          <span>已全局屏蔽 {blockedFiles.length} 条随机音效变体</span>
          <button type="button" className="btn-xs" onClick={handleRestoreAllBlocked}>
            全部恢复
          </button>
        </div>
      )}
      {statusMsg && <div style={{ fontSize: 11, color: '#000080', padding: '0 2px', wordBreak: 'break-all' }}>{statusMsg}</div>}

      {tab === 'studio' && (
        <>
          <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700 }}>声库来源（全桌同步 · 按需加载零卡顿）</span>
              <span style={{ fontSize: 10.5, color: '#475569' }}>
                共收录 {allCatalogFiles.length} 条精选音频
              </span>
            </div>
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
                    onClick={() => {
                      setBaseUrl('');
                      void saveRoomSfxBaseUrl('').then(() => {
                        setLastBadge({});
                        syncAllSfxUi();
                        setStatusMsg(`已恢复同仓库默认声库（共 ${getAllAvailableSfxFiles().length} 条音频）。`);
                      });
                    }}
                  >
                    仓库声库
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => {
                      setBaseUrl(SYNTH_ONLY_SENTINEL);
                      void saveRoomSfxBaseUrl(SYNTH_ONLY_SENTINEL).then(() => {
                        setLastBadge({});
                        syncAllSfxUi();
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
            {/* 区块 A：按 PC / 怪物 / 宠物精细配置受击声线 */}
            {charList.length > 0 && (
              <div className="win98-inset" style={{ padding: 6 }}>
                <div style={{ fontWeight: 700, marginBottom: 4, color: '#000080' }}>
                  角色与怪物受击声线指定（可粗选男/女/自定，也可点「指定音」为每个 PC 勾选专属受击变体）
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4 }}>
                    {charList.map((ch) => {
                      const v = ch.voiceType ?? (ch.kind === 'animal' ? 'custom' : 'none');
                      const customSlot =
                        ch.customHurtSfxSlot ?? (ch.kind === 'animal' ? 'animal_hurt' : defaultMonsterVoiceSlot);
                      const pinnedCount = ch.customHurtFiles?.length ?? 0;
                      const isExpanded = expandedCharVoiceId === ch.id;
                      const kindTag = ch.kind === 'animal' ? '[宠]' : ch.kind === 'npc' ? '[敌]' : '';

                      return (
                        <div
                          key={ch.id}
                          style={{
                            gridColumn: isExpanded ? '1 / -1' : undefined,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 4,
                            fontSize: 11,
                            padding: '4px 6px',
                            border: isExpanded ? '1px solid #000080' : '1px dotted #999',
                            background: isExpanded ? '#f8fafc' : undefined,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, flexWrap: 'wrap' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700 }}>
                              {kindTag}{ch.name}
                              {pinnedCount > 0 && (
                                <span style={{ marginLeft: 4, fontSize: 10, color: '#15803d', fontWeight: 400 }}>
                                  (专属×{pinnedCount})
                                </span>
                              )}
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
                              {v !== 'none' && (
                                <button
                                  type="button"
                                  disabled={!isGm}
                                  className={`btn-xs ${isExpanded || pinnedCount > 0 ? 'accent' : ''}`}
                                  style={{ padding: '1px 5px', fontSize: 10 }}
                                  title="为该角色精确勾选 1 条或多条受击音效变体，避免不同角色串声线"
                                  onClick={() => {
                                    if (isExpanded) {
                                      setExpandedCharVoiceId(null);
                                    } else {
                                      setExpandedCharVoiceId(ch.id);
                                      setCharVoiceQuery('');
                                      setCharVoiceFilter(
                                        v === 'female'
                                          ? 'hurt_female'
                                          : v === 'male'
                                          ? 'hurt_male'
                                          : ch.kind === 'animal'
                                          ? 'animal'
                                          : 'monster'
                                      );
                                    }
                                  }}
                                >
                                  {isExpanded ? '收起' : pinnedCount > 0 ? `指定(${pinnedCount})` : '指定音'}
                                </button>
                              )}
                            </div>
                          </div>

                          {v === 'custom' && pinnedCount === 0 && (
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
                                      {opt.category === 'monster' ? '[怪] ' : opt.category === 'user' ? '[自建] ' : ''}
                                      {opt.label} ({opt.count})
                                    </option>
                                  ))
                                )}
                              </select>
                              <button
                                type="button"
                                className="btn-xs"
                                style={{ padding: '1px 5px', fontSize: 10, flexShrink: 0 }}
                                title="试听当前绑定的自定义受击音"
                                onClick={() => void handlePreview(customSlot)}
                              >
                                ▶
                              </button>
                            </div>
                          )}

                          {/* 角色专属受击变体精细勾选面板 */}
                          {isExpanded && (
                            <div style={{ borderTop: '1px dashed #94a3b8', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                <span style={{ fontSize: 10.5, color: '#334155' }}>
                                  {pinnedCount > 0
                                    ? `已指定 ${pinnedCount} 条专属受击音（受伤时只从这 ${pinnedCount} 条里随机播放）：`
                                    : '未勾选专属音（当前按上方男/女/自定整池随机）；勾中任意条目即固定绑定给该角色：'}
                                </span>
                                <div style={{ display: 'flex', gap: 3 }}>
                                  <button
                                    type="button"
                                    className="btn-xs accent"
                                    style={{ fontSize: 10, padding: '1px 6px' }}
                                    onClick={() => {
                                      const slotToPlay =
                                        v === 'female' ? 'hurt_female' : v === 'male' ? 'hurt_male' : customSlot;
                                      void handlePreview(slotToPlay, ch.customHurtFiles);
                                    }}
                                  >
                                    ▶ 试听该角色受击
                                  </button>
                                  {pinnedCount > 0 && (
                                    <button
                                      type="button"
                                      className="btn-xs"
                                      style={{ fontSize: 10, padding: '1px 6px' }}
                                      onClick={() =>
                                        void commitCharacterVoice(ch.id, { customHurtFiles: undefined }).then(() =>
                                          setStatusMsg(`已清空【${ch.name}】的专属受击音，恢复整池随机`)
                                        )
                                      }
                                    >
                                      清空回退整池
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div style={{ display: 'flex', gap: 3, alignItems: 'center', flexWrap: 'wrap' }}>
                                {(
                                  [
                                    ['hurt_male', '男受击'],
                                    ['hurt_female', '女受击'],
                                    ['monster', '怪物库'],
                                    ['animal', '宠物狗'],
                                    ['all', '全部'],
                                  ] as const
                                ).map(([fk, fl]) => (
                                  <button
                                    key={fk}
                                    type="button"
                                    className={`btn-xs ${charVoiceFilter === fk ? 'accent' : ''}`}
                                    style={{ fontSize: 10, padding: '1px 6px' }}
                                    onClick={() => setCharVoiceFilter(fk)}
                                  >
                                    {fl}
                                  </button>
                                ))}
                                <input
                                  type="text"
                                  value={charVoiceQuery}
                                  onChange={(e) => setCharVoiceQuery(e.target.value)}
                                  placeholder="搜索备注或文件名..."
                                  style={{ flex: 1, minWidth: 100, fontSize: 10.5, padding: '1px 5px' }}
                                />
                              </div>

                              <div style={{ maxHeight: 165, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 3 }}>
                                {filteredCharVoiceCandidates.slice(0, 90).map((cand) => {
                                  const checked = Boolean(ch.customHurtFiles?.includes(cand.file));
                                  return (
                                    <div
                                      key={cand.file}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 3,
                                        padding: '2px 4px',
                                        border: checked ? '1px solid #15803d' : '1px solid #cbd5e1',
                                        background: checked ? '#dcfce7' : '#ffffff',
                                        fontSize: 10,
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={!isGm}
                                        onChange={() => void handleToggleCharCustomFile(ch, cand.file)}
                                        style={{ margin: 0 }}
                                      />
                                      <span
                                        style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}
                                        title={`${cand.label} (${cand.file})`}
                                        onClick={() => void handleToggleCharCustomFile(ch, cand.file)}
                                      >
                                        {cand.label}
                                      </span>
                                      <button
                                        type="button"
                                        className="btn-xs"
                                        style={{ fontSize: 9.5, padding: '0 4px', flexShrink: 0 }}
                                        onClick={() => void handlePreviewExactFile(cand.file, cand.slotLabel)}
                                      >
                                        ▶
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* 区块 B：搜索 & 新建自定义音效槽 */}
            <div className="win98-inset" style={{ padding: 6, display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                value={studioQuery}
                onChange={(e) => setStudioQuery(e.target.value)}
                placeholder="筛选音效分类 / 槽位 / 音频备注..."
                style={{ flex: 1, minWidth: 140, fontSize: 11, padding: '2px 5px' }}
              />
              {isGm && (
                <>
                  <input
                    type="text"
                    value={newSlotName}
                    onChange={(e) => setNewSlotName(e.target.value)}
                    placeholder="新槽位名（如：深潜者低吼）"
                    style={{ width: 155, fontSize: 11, padding: '2px 5px' }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCreateUserSlot();
                    }}
                  />
                  <button
                    type="button"
                    className="btn-xs accent"
                    disabled={!newSlotName.trim()}
                    onClick={() => void handleCreateUserSlot()}
                  >
                    + 新建音效槽
                  </button>
                </>
              )}
            </div>

            {/* 自定义新建槽位区 */}
            {userCreatedSlots.length > 0 && (
              <div className="win98-inset" style={{ padding: 6 }}>
                <div style={{ fontWeight: 700, marginBottom: 5, color: '#000080' }}>
                  自定义新建音效槽（{userCreatedSlots.length}）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 5 }}>
                  {userCreatedSlots.map(([slotId, label]) => {
                    const cnt = getSlotVariantCount(slotId);
                    const isExp = expandedStudioSlot === slotId;
                    return (
                      <div key={slotId} style={{ gridColumn: isExp ? '1 / -1' : undefined, display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <div style={{ display: 'flex', gap: 3, alignItems: 'stretch' }}>
                          <button
                            type="button"
                            className="btn-xs"
                            style={{ flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', textAlign: 'left', gap: 4, minWidth: 0 }}
                            onClick={() => void handlePreview(slotId)}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>▶ {label}</span>
                            <span style={{ fontSize: 10, color: '#15803d', flexShrink: 0 }}>×{cnt}</span>
                          </button>
                          <button
                            type="button"
                            className={`btn-xs ${isExp ? 'accent' : ''}`}
                            style={{ fontSize: 10, padding: '2px 6px', flexShrink: 0 }}
                            onClick={() => setExpandedStudioSlot(isExp ? null : slotId)}
                          >
                            {isExp ? '收起' : `编辑(${cnt})`}
                          </button>
                        </div>
                        {isExp && renderSlotEditorDrawer(slotId, true)}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 9 大内置分组 */}
            {SFX_SLOT_GROUPS.map((grp) => {
              const q = studioQuery.trim().toLowerCase();
              const slotsInGroup = SFX_SLOTS.filter((s) => {
                if (s.group !== grp) return false;
                if (!q) return true;
                const files = getBindingResolvedFiles(s.id, true);
                const hay = `${grp} ${s.label} ${s.desc} ${s.id} ${files.map((f) => f.fileLabel).join(' ')}`.toLowerCase();
                return hay.includes(q);
              });
              if (slotsInGroup.length === 0) return null;
              return (
                <div key={grp} className="win98-inset" style={{ padding: 6 }}>
                  <div style={{ fontWeight: 700, marginBottom: 5, color: '#000080' }}>
                    {grp}（{slotsInGroup.length}）
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 5 }}>
                    {slotsInGroup.map((s) => {
                      const badge = lastBadge[s.id];
                      const activeCnt = getSlotVariantCount(s.id);
                      const allCnt = getBindingResolvedFiles(s.id, true).length;
                      const isExp = expandedStudioSlot === s.id;
                      const rightText = badge ?? (activeCnt > 0 ? `×${activeCnt}` : '合成');
                      return (
                        <div key={s.id} style={{ gridColumn: isExp ? '1 / -1' : undefined, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div style={{ display: 'flex', gap: 3, alignItems: 'stretch' }}>
                            <button
                              type="button"
                              className="btn-xs"
                              style={{ flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', textAlign: 'left', gap: 4, minWidth: 0 }}
                              title={`${s.desc}（槽位 ID：${s.id}）`}
                              onClick={() => void handlePreview(s.id)}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>▶ {s.label}</span>
                              <span style={{ fontSize: 10, color: activeCnt > 0 ? '#15803d' : '#555', flexShrink: 0, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {rightText}
                              </span>
                            </button>
                            <button
                              type="button"
                              className={`btn-xs ${isExp ? 'accent' : ''}`}
                              style={{ fontSize: 10, padding: '2px 5px', flexShrink: 0 }}
                              title="展开自由增删、改名或跨槽挑选音效变体"
                              onClick={() => setExpandedStudioSlot(isExp ? null : s.id)}
                            >
                              {isExp ? '收起' : `编辑(${activeCnt}/${allCnt})`}
                            </button>
                          </div>
                          {isExp && renderSlotEditorDrawer(s.id, false)}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {tab === 'soundboard' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div className="win98-inset" style={{ padding: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="text"
              value={boardQuery}
              onChange={(e) => setBoardQuery(e.target.value)}
              placeholder="搜索音板（如：咆哮 / 尖啸 / 血肉 / 电波 / 狗 / 泥颅）..."
              style={{ flex: 1, fontSize: 11, padding: '2px 5px' }}
            />
            <button type="button" className="btn-xs" onClick={() => void handleReloadManifest()}>
              刷新清单
            </button>
          </div>
          <div style={{ fontSize: 11, color: '#333' }}>
            {isGm
              ? 'KP 模式：点左侧按钮向全桌随机广播；点「展开」可精确广播单条怪物音；点「试听」仅自己听。'
              : '玩家模式：点击仅在本地试听；战斗内发声请用底部栏「自由 → 说话（唤声泥颅）」。'}
          </div>

          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
            {customSlots.length === 0 ? (
              <div className="win98-inset" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ color: '#444' }}>
                  尚未读取到 <code>manifest.json</code> 中的音板。请点击「刷新清单」。
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
                  {PRATTLING_PATES.map((p) => (
                    <button key={p.id} type="button" className="btn-xs" onClick={() => void handleBroadcastSlot(p.id, p.label)}>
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
                      {items.map((item) => {
                        const isExp = expandedBoardSlot === item.id;
                        const files = isExp ? getBindingResolvedFiles(item.id) : [];
                        return (
                          <div key={item.id} style={{ gridColumn: isExp ? '1 / -1' : undefined, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div style={{ display: 'flex', gap: 2 }}>
                              <button
                                type="button"
                                className="btn-xs"
                                style={{ flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 6px', textAlign: 'left', overflow: 'hidden' }}
                                title={isGm ? `点击向全桌同步播放「${item.label}」` : `本地试听「${item.label}」`}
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
                              {item.count > 1 && (
                                <button
                                  type="button"
                                  className={`btn-xs ${isExp ? 'accent' : ''}`}
                                  style={{ padding: '3px 5px', flexShrink: 0, fontSize: 10 }}
                                  onClick={() => setExpandedBoardSlot(isExp ? null : item.id)}
                                >
                                  {isExp ? '收起' : '展开'}
                                </button>
                              )}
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
                            {isExp && files.length > 0 && (
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 3, padding: 4, background: '#f8fafc', border: '1px solid #cbd5e1' }}>
                                {files.map((f) => (
                                  <div key={f.file} style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                                    <button
                                      type="button"
                                      className="btn-xs"
                                      style={{ flex: 1, textAlign: 'left', fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '2px 5px' }}
                                      onClick={() => void handleBroadcastSlot(item.id, item.label, f.file)}
                                    >
                                      {isGm ? '[播]' : '[听]'} {f.fileLabel}
                                    </button>
                                    {isGm && (
                                      <button
                                        type="button"
                                        className="btn-xs"
                                        style={{ fontSize: 10, padding: '2px 4px', flexShrink: 0 }}
                                        onClick={() => void handlePreviewExactFile(f.file, item.label)}
                                      >
                                        ▶
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'bindings' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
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
              模拟与抓包 ({traces.length})
            </button>
            <button
              type="button"
              className={`btn-xs ${bindingSubTab === 'io' ? 'accent' : ''}`}
              onClick={() => {
                setIoJsonText(exportSfxConfigJson());
                setBindingSubTab('io');
              }}
            >
              导入 / 导出配置
            </button>
            {bindingSubTab === 'catalog' && (
              <input
                type="text"
                value={bindingQuery}
                onChange={(e) => setBindingQuery(e.target.value)}
                placeholder="筛选功能 / 槽位 / 备注..."
                style={{ flex: 1, minWidth: 120, fontSize: 11, padding: '2px 5px' }}
              />
            )}
          </div>

          {bindingSubTab === 'catalog' && (
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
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
                                ? '（当前无匹配声库文件 → 静音跳过）'
                                : '（当前无声库文件 → 自动回退内置合成音）'}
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
                                    textDecoration: blockedSet.has(f.file) ? 'line-through' : 'none',
                                  }}
                                  title={`${f.file}（来源：${f.sourceSlot}）`}
                                  onClick={() => void handlePreviewExactFile(f.file, `${f.sourceSlot}:${f.sourceLabel}`)}
                                >
                                  ▶ {f.fileLabel}
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  style={{ fontSize: 10, padding: '1px 4px', color: blockedSet.has(f.file) ? '#15803d' : '#b91c1c' }}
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
          )}

          {bindingSubTab === 'trace' && (
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
              <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ fontWeight: 700, color: '#000080' }}>战报匹配模拟器（直接测试当前规则与角色专属声线）</div>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  <select value={simKind} onChange={(e) => setSimKind(e.target.value)} style={{ fontSize: 11, padding: '2px 4px' }}>
                    <option value="damage">kind: damage</option>
                    <option value="turn">kind: turn</option>
                    <option value="roll">kind: roll</option>
                    <option value="stress">kind: stress</option>
                    <option value="red_circle">kind: red_circle</option>
                    <option value="status">kind: status</option>
                    <option value="system">kind: system</option>
                  </select>
                  <select value={simRollLevel} onChange={(e) => setSimRollLevel(e.target.value)} style={{ fontSize: 11, padding: '2px 4px' }}>
                    <option value="none">常规出目</option>
                    <option value="critical">大成功 (01)</option>
                    <option value="fumble">大失败 (96-100)</option>
                  </select>
                  <input
                    type="text"
                    value={simTitle}
                    onChange={(e) => setSimTitle(e.target.value)}
                    placeholder="战报标题"
                    style={{ flex: 1, minWidth: 160, fontSize: 11, padding: '2px 5px' }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    type="text"
                    value={simDetail}
                    onChange={(e) => setSimDetail(e.target.value)}
                    placeholder="战报详情"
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
                          .map((c) => `${c.slot}${c.files ? `[指定×${c.files.length}]` : ''}${c.delayMs ? `@+${c.delayMs}ms` : ''}`)
                          .join('  →  ')}
                  </div>
                </div>
              </div>

              <div className="win98-inset" style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ color: '#000080' }}>最近实战触发记录（最多 25 条）</strong>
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
                    暂无战报触发记录。在房间内执行任意动作或攻击后点「刷新」即可查看。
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
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {bindingSubTab === 'io' && (
            <div className="win98-inset" style={{ flex: 1, minHeight: 0, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 700, color: '#000080' }}>
                音效自定义配置备份 / 迁移（含增删变体、自建槽位、中文别名与屏蔽列表）
              </div>
              <textarea
                value={ioJsonText}
                onChange={(e) => setIoJsonText(e.target.value)}
                style={{ flex: 1, fontFamily: 'Consolas, monospace', fontSize: 11, padding: 6, resize: 'none' }}
              />
              <div style={{ display: 'flex', gap: 5, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => {
                      const json = exportSfxConfigJson();
                      setIoJsonText(json);
                      void navigator.clipboard?.writeText(json).catch(() => {});
                      setStatusMsg('已生成最新配置 JSON 并尝试复制到剪贴板');
                    }}
                  >
                    刷新并复制 JSON
                  </button>
                  <button
                    type="button"
                    className="btn-xs accent"
                    onClick={() => {
                      void importSfxConfigJson(ioJsonText, isGm)
                        .then(() => {
                          syncAllSfxUi();
                          setStatusMsg(`配置 JSON 导入成功${isGm ? '（已全桌同步）' : ''}`);
                        })
                        .catch(() => {
                          setStatusMsg('导入失败：JSON 格式无效，请检查内容');
                        });
                    }}
                  >
                    应用导入 JSON
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-xs danger"
                  onClick={() => {
                    void resetAllSfxOverrides(isGm).then(() => {
                      syncAllSfxUi();
                      setIoJsonText(exportSfxConfigJson());
                      setStatusMsg('已一键重置全部音效自定义修改，恢复仓库默认配置');
                    });
                  }}
                >
                  重置全部自定义
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
