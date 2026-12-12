import { useState } from 'react';
import { closeScaledModal } from '../rules/uiScale';
import { POPOVER_IDS } from '../types/metadata';
import type { FeatId } from '../types/rules';
import { FEAT_CATALOG } from '../rules/featCatalog';
import { useExtensionStore } from '../store/useExtensionStore';
import { writeTokenCombat } from '../obr/storage';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog } from '../obr/broadcast';

interface Props {
  tokenId: string;
}

export function calcMartialFlexMaxUses(totalEarnedPoints?: number, currentFeatsCount = 0): number {
  const earned = Math.max(totalEarnedPoints ?? 0, currentFeatsCount);
  return Math.max(1, Math.floor(earned / 2));
}

export function MartialFlexibilityModal({ tokenId }: Props) {
  const { obrReady, combat, roster, sceneTokens } = useExtensionStore();
  const [selectedFeat, setSelectedFeat] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const tracked = sceneTokens[tokenId];
  const profile = tracked ? roster.characters[tracked.state.charId] : undefined;
  const actorName = tracked?.state.customName ?? profile?.name ?? tracked?.name ?? '调查员';

  const maxUses = calcMartialFlexMaxUses(profile?.totalFeatPointsEarned, profile?.feats.length ?? 0);
  const used = tracked?.state.martialFlexUses ?? 0;
  const remaining = Math.max(0, maxUses - used);
  const currentTempId = tracked?.state.tempFlexFeatId;
  const currentTempEntry = FEAT_CATALOG.find((f) => f.id === currentTempId);

  const ownedSet = new Set<string>(profile?.feats ?? []);
  const eligibleFeats = FEAT_CATALOG.filter(
    (f) =>
      (f.category === 'personal_firearm' || f.category === 'personal_melee') &&
      f.id !== 'martial_flexibility' &&
      !ownedSet.has(f.id)
  );

  const effectivePick = selectedFeat || eligibleFeats[0]?.id || '';
  const pickedEntry = eligibleFeats.find((f) => f.id === effectivePick);

  const handleActivate = async () => {
    if (!tracked || !effectivePick || remaining <= 0 || busy) return;
    setBusy(true);
    try {
      const nextState = {
        ...tracked.state,
        martialFlexUses: used + 1,
        tempFlexFeatId: effectivePick as FeatId,
        turn: {
          ...tracked.state.turn,
          moveUsed: true,
          turnRecords: [
            ...(tracked.state.turn.turnRecords ?? []),
            `千招百式：临时获得【${pickedEntry?.label ?? effectivePick}】`,
          ],
        },
      };
      await writeTokenCombat(tracked.id, () => nextState);
      await syncTokenHud(tracked.id, nextState, { profile, combatRound: combat.round });
      await broadcastLog(
        'system',
        `${actorName} 发动【千招百式】`,
        `消耗 1 个移动动作（余 ${remaining - 1}/${maxUses} 次），临时获得【${pickedEntry?.label ?? effectivePick}】直至本战结束或再次切换${
          currentTempEntry ? `（已覆盖原【${currentTempEntry.label}】）` : ''
        }`
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady || !tracked) {
    return (
      <div className="panel">
        <p className="muted">正在读取角色千招百式状态...</p>
      </div>
    );
  }

  return (
    <div className="panel stack">
      <header className="panel-header">
        <div>
          <h1>千招百式 · 临时战斗专长</h1>
          <div className="muted" style={{ fontSize: 11 }}>
            移动动作（不可半速留余 · 不引发借机） · 每战次数 = 累计专长点的一半（向下取整，至少 1 次）
          </div>
        </div>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      <section className="card stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <span>
            角色：<strong>{actorName}</strong>
          </span>
          <span>
            本战剩余次数：<strong>{remaining} / {maxUses}</strong>
          </span>
        </div>
        <div className="geo-summary" style={{ fontSize: 11.5 }}>
          当前临时激活：
          <strong>{currentTempEntry ? currentTempEntry.label : '无'}</strong>
          {currentTempEntry ? ` — ${currentTempEntry.summary}` : ''}
        </div>

        <label style={{ fontSize: 11.5, marginTop: 4 }}>选择要临时获得的战斗专长（枪械 / 近战）：</label>
        <select
          value={effectivePick}
          onChange={(e) => setSelectedFeat(e.target.value)}
          disabled={remaining <= 0}
        >
          {eligibleFeats.map((f) => (
            <option key={f.id} value={f.id}>
              [{f.category === 'personal_firearm' ? '枪械' : '近战'}] {f.label}
            </option>
          ))}
        </select>

        {pickedEntry && (
          <div className="muted" style={{ fontSize: 11.5, padding: '4px 6px', border: '1px solid var(--border-subtle)' }}>
            <strong>{pickedEntry.label}：</strong>
            {pickedEntry.summary}
          </div>
        )}

        <div className="pill-row" style={{ marginTop: 6 }}>
          <button
            type="button"
            className="btn-xs accent"
            disabled={busy || remaining <= 0 || !effectivePick}
            onClick={() => void handleActivate()}
          >
            {busy ? '激活中...' : currentTempEntry ? '替换当前临时专长' : '激活临时专长'}
          </button>
          <button type="button" className="btn-xs" onClick={closeModal}>
            取消
          </button>
        </div>
      </section>
    </div>
  );
}
