import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  POPOVER_IDS,
  type CharacterProfile,
  type RoomRosterMetadata,
} from '../types/metadata';
import type { AnomalyId, FeatId } from '../types/rules';
import { useExtensionStore } from '../store/useExtensionStore';
import {
  FEAT_CATALOG,
  FEAT_CATEGORY_LABELS,
  type FeatCategory,
} from '../rules/featCatalog';
import { ANOMALY_TABLE } from '../rules/statusRules';
import {
  getFeatPointBreakdown,
  isFeatLockedFromRetrain,
  refundFeatForFree,
  retrainAllFeatsForFree,
  unlockFeatWithPoint,
  updateFeatSubConfig,
} from '../rules/featProgressionRules';
import { closeScaledModal } from '../rules/uiScale';
import { readActiveModal } from '../obr/modalConflictGuard';
import { extractRoomRoster, writeRoomRoster } from '../obr/storage';
import { broadcastLog, sendBroadcast } from '../obr/broadcast';
import { openExtensionModal } from '../obr/background';

interface Props {
  initialCharId?: string;
  fromPostCombat?: boolean;
}

const CAT_ORDER: Array<'all' | FeatCategory> = [
  'all',
  'personal_firearm',
  'personal_melee',
  'personal_tactics',
  'personal_survival',
  'team',
  'solo',
  'psych',
];

const FEAT_MAP = new Map(FEAT_CATALOG.map((f) => [f.id, f]));

export function FeatSelectModal({ initialCharId, fromPostCombat }: Props) {
  const { obrReady, roster, combat, playerRole, simulatePcView, claimedCharIds } =
    useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;
  const combatLocked = Boolean(combat.active);

  const [fallbackRoster, setFallbackRoster] = useState<RoomRosterMetadata>({
    version: 1,
    characters: {},
  });
  const [selectedCharId, setSelectedCharId] = useState<string>(initialCharId || '');
  const [catFilter, setCatFilter] = useState<'all' | FeatCategory>('all');
  const [search, setSearch] = useState('');
  const [onlyOwned, setOnlyOwned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!obrReady) return;
    let cancelled = false;
    void (async () => {
      try {
        const meta = await OBR.room.getMetadata();
        if (!cancelled) setFallbackRoster(extractRoomRoster(meta));
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [obrReady]);

  const effectiveRoster =
    Object.keys(roster.characters).length > 0 ? roster : fallbackRoster;

  const pcCharacters = useMemo(() => {
    const all = Object.values(effectiveRoster.characters).filter((c) => c.kind === 'pc');
    if (isGm) return all;
    const mine = all.filter((c) => claimedCharIds.includes(c.id));
    return mine.length > 0 ? mine : all;
  }, [effectiveRoster.characters, isGm, claimedCharIds]);

  useEffect(() => {
    if (selectedCharId && effectiveRoster.characters[selectedCharId]) return;
    if (initialCharId && effectiveRoster.characters[initialCharId]) {
      setSelectedCharId(initialCharId);
      return;
    }
    if (pcCharacters[0]) {
      setSelectedCharId(pcCharacters[0].id);
    }
  }, [selectedCharId, initialCharId, effectiveRoster.characters, pcCharacters]);

  const activeProfile: CharacterProfile | undefined = selectedCharId
    ? effectiveRoster.characters[selectedCharId]
    : pcCharacters[0];

  const canEditThisChar = Boolean(
    activeProfile &&
      !combatLocked &&
      (isGm || claimedCharIds.includes(activeProfile.id))
  );

  const breakdown = useMemo(
    () => (activeProfile ? getFeatPointBreakdown(activeProfile) : null),
    [activeProfile]
  );

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FEAT_CATALOG.filter((f) => {
      if (onlyOwned && activeProfile && !activeProfile.feats.includes(f.id as FeatId)) {
        return false;
      }
      if (catFilter !== 'all' && f.category !== catFilter) return false;
      if (!q) return true;
      return (
        f.label.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.id.toLowerCase().includes(q)
      );
    });
  }, [catFilter, search, onlyOwned, activeProfile]);

  const commitProfileChange = async (nextProfile: CharacterProfile, summaryText: string) => {
    if (combatLocked) {
      setNotice({ kind: 'err', text: '战斗轮进行中已锁定，禁止学习或重训专长。' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const latestMeta = await OBR.room.getMetadata().catch(() => null);
      const latestRoster = latestMeta ? extractRoomRoster(latestMeta) : effectiveRoster;
      const merged: RoomRosterMetadata = {
        ...latestRoster,
        characters: {
          ...latestRoster.characters,
          [nextProfile.id]: nextProfile,
        },
      };
      try {
        await writeRoomRoster(merged);
        setFallbackRoster(merged);
        await broadcastLog('system', `专长配置 · ${nextProfile.name}`, summaryText);
        setNotice({ kind: 'ok', text: `已保存：${summaryText}` });
      } catch {
        // 真 PL 端无房间 metadata 写权限时，自动发广播请求 KP 一键批准落盘
        const senderName = await OBR.player.getName().catch(() => '玩家');
        await sendBroadcast({
          type: 'REQUEST_FEAT_PROGRESSION',
          eventId: `feat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          charId: nextProfile.id,
          charName: nextProfile.name,
          requestedBy: senderName,
          summary: summaryText,
          feats: nextProfile.feats,
          featPoints: nextProfile.featPoints,
          bentCoinFeatPoints: nextProfile.bentCoinFeatPoints ?? 0,
          totalFeatPointsEarned: nextProfile.totalFeatPointsEarned ?? 0,
          solidifiedAnomaly: nextProfile.solidifiedAnomaly,
          quickReloadWeaponId: nextProfile.quickReloadWeaponId,
          damocles: nextProfile.damocles,
        });
        setNotice({
          kind: 'warn',
          text: `已向 KP 发送专长变更申请（${summaryText}），请 KP 在侧栏顶部点「批准生效」即可完成！`,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (featId: FeatId) => {
    if (!activeProfile || busy) return;
    const res = unlockFeatWithPoint(activeProfile, featId, {
      combatActive: combatLocked,
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error ?? '解锁失败' });
      return;
    }
    await commitProfileChange(res.nextProfile, res.summary);
  };

  const handleRefund = async (featId: FeatId) => {
    if (!activeProfile || busy) return;
    const res = refundFeatForFree(activeProfile, featId, {
      combatActive: combatLocked,
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error ?? '退还失败' });
      return;
    }
    await commitProfileChange(res.nextProfile, res.summary);
  };

  const handleRetrainAll = async () => {
    if (!activeProfile || busy) return;
    const res = retrainAllFeatsForFree(activeProfile, {
      combatActive: combatLocked,
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error ?? '重训失败' });
      return;
    }
    await commitProfileChange(res.nextProfile, res.summary);
  };

  const handleSubConfigChange = async (patch: {
    solidifiedAnomaly?: AnomalyId;
    quickReloadWeaponId?: string;
  }) => {
    if (!activeProfile || busy) return;
    const res = updateFeatSubConfig(activeProfile, patch, {
      combatActive: combatLocked,
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error ?? '更新失败' });
      return;
    }
    await commitProfileChange(res.nextProfile, res.summary);
  };

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const firearmWeapons = (activeProfile?.weapons ?? []).filter((w) =>
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug'
  );

  return (
    <div className="modal-shell stack">
      <div className="modal-header-bar">
        <div className="title">专长配置与免费重训</div>
        <div className="pill-row">
          {fromPostCombat && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                closeModal();
                if (readActiveModal()?.modal !== 'post_combat_summary') {
                  void openExtensionModal('post_combat_summary', {});
                }
              }}
            >
              ← 返回战后清算
            </button>
          )}
          <button type="button" className="btn-xs" onClick={closeModal}>
            稍后再选 / 关闭
          </button>
        </div>
      </div>

      {combatLocked ? (
        <div
          className="geo-summary"
          style={{
            background: '#fff0f0',
            borderColor: '#c94a4a',
            color: '#991b1b',
            fontWeight: 700,
            fontSize: 12,
          }}
        >
          [锁定] 战斗轮进行中：已锁定专长解锁与免费重训（仅可只读查看已装备专长；临阵换招请使用【千招百式】）。
        </div>
      ) : (
        <div className="muted" style={{ fontSize: 11.5, padding: '0 2px' }}>
          休整期随时开放：可先留点以后再选，也可随时免费退还单项或一键重训（退还点数不可再投硬币；已激活达摩克里斯不可退）。开战后自动锁定。
        </div>
      )}

      <section className="card stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="form-row">
            <label>
              <strong>角色</strong>
            </label>
            <select
              value={activeProfile?.id ?? ''}
              onChange={(e) => {
                setSelectedCharId(e.target.value);
                setNotice(null);
              }}
              style={{ minWidth: 145 }}
            >
              {pcCharacters.length === 0 ? (
                <option value="">暂无调查员档案</option>
              ) : (
                pcCharacters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}（可用 {c.featPoints ?? 0} 点 / 已学 {c.feats.length}）
                  </option>
                ))
              )}
            </select>
          </div>

          {activeProfile && breakdown && (
            <div className="pill-row">
              <span className={`badge ${breakdown.totalAvailable > 0 ? 'ok' : ''}`}>
                可用 {breakdown.totalAvailable} 点
              </span>
              <span className="mini-tag" title="普通点数可投被掰弯的硬币；硬币/重训返还点仅用于学专长">
                普通 {breakdown.normalPoints} / 重训&硬币 {breakdown.nonGamblePoints}
              </span>
              <span className="mini-tag">累计 {breakdown.totalEarned}</span>
              <button
                type="button"
                className="btn-xs danger"
                disabled={busy || !canEditThisChar || activeProfile.feats.length === 0}
                title="非战斗期免费退还全部非锁定专长并原额返还点数"
                onClick={() => void handleRetrainAll()}
              >
                免费重训全部
              </button>
            </div>
          )}
        </div>

        {notice && (
          <div
            className="geo-summary"
            style={{
              fontSize: 11.5,
              background:
                notice.kind === 'ok'
                  ? '#eefcf3'
                  : notice.kind === 'warn'
                  ? '#fff8e6'
                  : '#fff0f0',
              borderColor:
                notice.kind === 'ok'
                  ? '#2f9e62'
                  : notice.kind === 'warn'
                  ? '#d97706'
                  : '#c94a4a',
              color:
                notice.kind === 'ok'
                  ? '#14532d'
                  : notice.kind === 'warn'
                  ? '#92400e'
                  : '#991b1b',
            }}
          >
            {notice.text}
          </div>
        )}

        {activeProfile && !isGm && !claimedCharIds.includes(activeProfile.id) && (
          <div className="muted" style={{ fontSize: 11 }}>
            提示：当前角色尚未认领为你的角色，处于只读预览模式（请先在「档案」认领自己的角色卡）。
          </div>
        )}
      </section>

      {activeProfile && (
        <section className="card stack-sm">
          <div className="card-title-row">
            <span>已装备专长 ({activeProfile.feats.length})</span>
            <span className="muted" style={{ fontSize: 11 }}>
              点击「退还」免费返还 1 点专长点
            </span>
          </div>

          {activeProfile.feats.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>
              当前尚未装备专长——可以从下方 62 项图鉴挑选，或先保留点数稍后再选。
            </div>
          ) : (
            <div className="pill-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {activeProfile.feats.map((fid) => {
                const info = FEAT_MAP.get(fid);
                const locked = isFeatLockedFromRetrain(activeProfile, fid);
                return (
                  <div
                    key={fid}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '3px 7px',
                      border: '1px solid #4d8a64',
                      background: '#edf9f1',
                      fontSize: 11.5,
                    }}
                    data-tip-title={info?.label ?? fid}
                    data-tip={info?.summary ?? fid}
                  >
                    <strong>{info?.label ?? fid}</strong>
                    {locked ? (
                      <span className="mini-tag red" title="达摩克里斯已激活或落剑，不可退还">
                        已锁定
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn-xs"
                        style={{ padding: '0 5px', fontSize: 10 }}
                        disabled={busy || !canEditThisChar}
                        onClick={() => void handleRefund(fid)}
                      >
                        退还
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {activeProfile.feats.includes('solidified_madness') && (
            <div className="form-row" style={{ marginTop: 4 }}>
              <label>【固定疯狂】预设异化</label>
              <select
                value={activeProfile.solidifiedAnomaly ?? ANOMALY_TABLE[0].id}
                disabled={busy || !canEditThisChar}
                onChange={(e) =>
                  void handleSubConfigChange({
                    solidifiedAnomaly: e.target.value as AnomalyId,
                  })
                }
              >
                {ANOMALY_TABLE.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}（{a.solidifiedBonus}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeProfile.feats.includes('quick_reload') && firearmWeapons.length > 0 && (
            <div className="form-row" style={{ marginTop: 4 }}>
              <label>【快速装填】指定枪械</label>
              <select
                value={activeProfile.quickReloadWeaponId ?? ''}
                disabled={busy || !canEditThisChar}
                onChange={(e) =>
                  void handleSubConfigChange({
                    quickReloadWeaponId: e.target.value,
                  })
                }
              >
                <option value="">通用（当前手持任意枪械）</option>
                {firearmWeapons.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>
      )}

      {activeProfile && (
        <section className="card stack-sm" style={{ flex: 1, minHeight: 220 }}>
          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <strong>专长图鉴与解锁 ({filteredCatalog.length}/{FEAT_CATALOG.length})</strong>
            <div className="form-row">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索专长名或效果关键词..."
                style={{ width: 170 }}
              />
              <label className="feat-check" style={{ margin: 0, fontSize: 11 }}>
                <input
                  type="checkbox"
                  checked={onlyOwned}
                  onChange={(e) => setOnlyOwned(e.target.checked)}
                />
                <span>仅看已装备</span>
              </label>
            </div>
          </div>

          <div className="pill-row" style={{ flexWrap: 'wrap', gap: 4 }}>
            {CAT_ORDER.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`btn-xs ${catFilter === cat ? 'accent' : ''}`}
                onClick={() => setCatFilter(cat)}
              >
                {cat === 'all' ? '全部' : FEAT_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div
            className="stack-sm"
            style={{ maxHeight: 270, overflowY: 'auto', paddingRight: 4 }}
          >
            {filteredCatalog.map((feat) => {
              const fid = feat.id as FeatId;
              const owned = activeProfile.feats.includes(fid);
              const locked = isFeatLockedFromRetrain(activeProfile, fid);
              const hasPoint = (breakdown?.totalAvailable ?? 0) >= 1;
              return (
                <div
                  key={feat.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    border: `1px solid ${owned ? '#4d8a64' : '#b8b8b8'}`,
                    background: owned ? '#f1fbf4' : '#f8f8f8',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 12.5 }}>{feat.label}</strong>
                      <span className="mini-tag" style={{ fontSize: 10 }}>
                        {FEAT_CATEGORY_LABELS[feat.category]}
                      </span>
                      {owned && (
                        <span className="mini-tag ok-tag" style={{ fontSize: 10 }}>
                          已装备
                        </span>
                      )}
                    </div>
                    <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                      {feat.summary}
                    </div>
                  </div>
                  <div style={{ flexShrink: 0 }}>
                    {owned ? (
                      locked ? (
                        <span className="mini-tag red">已锁定</span>
                      ) : (
                        <button
                          type="button"
                          className="btn-xs"
                          disabled={busy || !canEditThisChar}
                          onClick={() => void handleRefund(fid)}
                        >
                          免费退还
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        className={`btn-xs ${canEditThisChar && hasPoint ? 'accent' : ''}`}
                        disabled={busy || !canEditThisChar || !hasPoint}
                        title={
                          combatLocked
                            ? '战斗中禁止解锁专长'
                            : !hasPoint
                            ? '无可用专长点，可先退还其他专长'
                            : '消耗 1 点专长点立即解锁'
                        }
                        onClick={() => void handleUnlock(fid)}
                      >
                        {combatLocked ? '战中锁定' : hasPoint ? '花 1 点解锁' : '点数不足'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
