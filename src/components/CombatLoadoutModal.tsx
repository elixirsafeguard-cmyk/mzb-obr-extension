import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS, type EquippedHandsState } from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { createFreshTurnState } from '../rules/constants';
import {
  equipItemToHand,
  formatHandsSummary,
  getDefaultEquippedHands,
  isTwoHandedWeapon,
} from '../rules/handEquipment';
import { writeSceneCombat, writeTokenCombat } from '../obr/storage';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog } from '../obr/broadcast';
import { broadcastFocusToken } from '../obr/turnSettlement';

interface Props {
  surpriseStart: boolean;
}

export function CombatLoadoutModal({ surpriseStart }: Props) {
  const { obrReady, roster, combat, sceneTokens } = useExtensionStore();
  const [handsMap, setHandsMap] = useState<Record<string, EquippedHandsState>>({});
  const [busy, setBusy] = useState(false);

  const participants = useMemo(() => {
    return combat.entries
      .map((entry) => {
        const tok = sceneTokens[entry.tokenId];
        const prof = roster.characters[entry.charId];
        return { entry, tok, prof };
      })
      .filter((x) => Boolean(x.tok) && x.prof?.kind !== 'animal');
  }, [combat.entries, sceneTokens, roster.characters]);

  useEffect(() => {
    if (!obrReady || participants.length === 0) return;
    setHandsMap((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const { entry, tok, prof } of participants) {
        if (!next[entry.tokenId]) {
          next[entry.tokenId] = tok?.state.equippedHands?.initialized
            ? { ...tok.state.equippedHands }
            : getDefaultEquippedHands(prof);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [obrReady, participants]);

  const closeModal = () => void OBR.modal.close(POPOVER_IDS.MODAL_ROUTER);

  const handleSetAllDefault = () => {
    const next: Record<string, EquippedHandsState> = {};
    for (const { entry, prof } of participants) {
      next[entry.tokenId] = getDefaultEquippedHands(prof);
    }
    setHandsMap(next);
  };

  const handleSetAllEmpty = () => {
    const next: Record<string, EquippedHandsState> = {};
    for (const { entry } of participants) {
      next[entry.tokenId] = { left: null, right: null, initialized: true };
    }
    setHandsMap(next);
  };

  const handleConfirmStart = async () => {
    if (combat.entries.length === 0) {
      closeModal();
      return;
    }
    setBusy(true);
    try {
      const nextRound = surpriseStart ? 0 : 1;
      const summaries: string[] = [];

      for (const entry of combat.entries) {
        const tracked = sceneTokens[entry.tokenId];
        if (!tracked) continue;
        const prof = roster.characters[tracked.state.charId];
        const chosenHands: EquippedHandsState =
          prof?.kind === 'animal'
            ? { left: null, right: null, initialized: true }
            : handsMap[entry.tokenId] ?? getDefaultEquippedHands(prof);

        const resetState = {
          ...tracked.state,
          usedGoToParis: false,
          usedDesperateGamble: false,
          usedLuckyFind: false,
          usedSelfHarm: false,
          tookRealHpDamageThisCombat: false,
          aidedAttackBonus: false,
          aidedDefenseBonus: false,
          readyAction: undefined,
          equippedHands: { ...chosenHands, initialized: true },
          turn: createFreshTurnState(),
        };
        await writeTokenCombat(entry.tokenId, () => resetState);
        await syncTokenHud(entry.tokenId, resetState, {
          profile: prof,
          combatRound: nextRound,
        });
        if (prof?.kind !== 'animal') {
          const name = tracked.state.customName ?? prof?.name ?? tracked.name;
          summaries.push(`${name}[${formatHandsSummary(resetState, prof)}]`);
        }
      }

      // 同步重置场上所有动物伙伴回合状态与旧指令
      for (const tok of Object.values(sceneTokens)) {
        const prof = roster.characters[tok.state.charId];
        if (prof?.kind !== 'animal') continue;
        const petReset = {
          ...tok.state,
          readyAction: undefined,
          animalOrder: undefined,
          turn: createFreshTurnState(),
        };
        await writeTokenCombat(tok.id, () => petReset);
        await syncTokenHud(tok.id, petReset, { profile: prof, combatRound: nextRound });
      }

      await writeSceneCombat({
        ...combat,
        active: true,
        round: nextRound,
        activeIndex: 0,
      });

      const first = combat.entries[0];
      if (first) {
        const firstName =
          sceneTokens[first.tokenId]?.state.customName ??
          roster.characters[first.charId]?.name;
        await broadcastFocusToken(first.tokenId, firstName);
      }

      await broadcastLog(
        'turn',
        surpriseStart ? '══ 进入突袭轮（仅 1 标准或 1 移动）══' : '══ 第 1 战斗轮正式开始 ══',
        `参战单位 ${combat.entries.length} 名｜开场持械：${summaries.join('；') || '空手'}`
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>开战持械声明（左右手 / 双手武器）</h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          取消
        </button>
      </header>

      <section className="card stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <span className="muted">
            请确认各参战单位开场手持武器；步枪 / 霰弹枪 / 长柄武器自动占满双手，未拔出的武器将在动作栏置灰。
          </span>
          <div className="pill-row">
            <button type="button" className="btn-xs" onClick={handleSetAllDefault}>
              默认主武
            </button>
            <button type="button" className="btn-xs" onClick={handleSetAllEmpty}>
              全员空手
            </button>
          </div>
        </div>

        <div className="stack-sm" style={{ maxHeight: 380, overflowY: 'auto' }}>
          {participants.map(({ entry, tok, prof }) => {
            if (!tok) return null;
            const name = tok.state.customName ?? prof?.name ?? tok.name;
            const hands = handsMap[entry.tokenId] ?? getDefaultEquippedHands(prof);
            const weapons = prof?.weapons ?? [];
            const isBothSame = Boolean(hands.left && hands.right && hands.left === hands.right);
            const bothWeapon = isBothSame ? weapons.find((w) => w.id === hands.right) : undefined;

            const setHand = (slot: 'left' | 'right', weaponId: string) => {
              if (!weaponId) {
                setHandsMap((prev) => {
                  const cur = prev[entry.tokenId] ?? getDefaultEquippedHands(prof);
                  if (cur.left && cur.left === cur.right) {
                    return { ...prev, [entry.tokenId]: { left: null, right: null, initialized: true } };
                  }
                  return {
                    ...prev,
                    [entry.tokenId]: {
                      ...cur,
                      [slot]: null,
                      initialized: true,
                    },
                  };
                });
                return;
              }
              const w = weapons.find((x) => x.id === weaponId);
              const twoH = w ? isTwoHandedWeapon(w) : false;
              setHandsMap((prev) => {
                const cur = prev[entry.tokenId] ?? getDefaultEquippedHands(prof);
                return {
                  ...prev,
                  [entry.tokenId]: equipItemToHand(cur, weaponId, twoH, twoH ? 'both' : slot),
                };
              });
            };

            return (
              <div
                key={entry.tokenId}
                className="stack-sm"
                style={{
                  border: '1px solid #808080',
                  padding: 6,
                  background: '#ececec',
                }}
              >
                <div className="form-row" style={{ justifyContent: 'space-between' }}>
                  <strong>
                    {name}
                    {entry.faction === 'enemy' ? ' [敌]' : ' [PC]'}
                  </strong>
                  {isBothSame && bothWeapon && (
                    <span className="mini-tag warn">双手占用：{bothWeapon.name}</span>
                  )}
                </div>

                {weapons.length === 0 ? (
                  <span className="muted">无随身武器（默认空手/徒手）</span>
                ) : (
                  <div className="form-row">
                    <label>右手</label>
                    <select
                      value={hands.right ?? ''}
                      onChange={(e) => setHand('right', e.target.value)}
                      style={{ flex: 1, minWidth: 110 }}
                    >
                      <option value="">(空手)</option>
                      {weapons.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                          {isTwoHandedWeapon(w) ? ' [双手]' : ' [单手]'}
                        </option>
                      ))}
                    </select>
                    <label>左手</label>
                    <select
                      value={isBothSame ? hands.left ?? '' : hands.left ?? ''}
                      disabled={isBothSame}
                      onChange={(e) => setHand('left', e.target.value)}
                      style={{ flex: 1, minWidth: 110 }}
                    >
                      <option value="">{isBothSame ? '(双手占用中)' : '(空手)'}</option>
                      {weapons.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                          {isTwoHandedWeapon(w) ? ' [双手]' : ' [单手]'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="btn-grid" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="accent"
            disabled={busy || !obrReady}
            onClick={() => void handleConfirmStart()}
          >
            {surpriseStart ? '确认持械 · 进入突袭轮' : '确认持械 · 正式开战'}
          </button>
          <button type="button" disabled={busy} onClick={closeModal}>
            返回
          </button>
        </div>
      </section>
    </div>
  );
}
