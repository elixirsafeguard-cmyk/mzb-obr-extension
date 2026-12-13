import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useState } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type EquippedHandsState,
  type TokenCombatMetadata,
} from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { createFreshTurnState } from '../rules/constants';
import {
  equipItemToHand,
  formatHandsSummary,
  getDefaultEquippedHands,
  isTwoHandedWeapon,
} from '../rules/handEquipment';
import {
  dedupeInitiativeEntries,
  extractRoomRoster,
  extractSceneCombat,
  patchSceneCombat,
  writeTokenCombat,
  writeTokensCombatBatch,
} from '../obr/storage';
import { syncAllSceneTokensHud } from '../obr/tokenHudRenderer';
import { broadcastLog } from '../obr/broadcast';
import { broadcastFocusToken } from '../obr/turnSettlement';
import { emitCrossIframeEvent } from '../obr/crossIframeBridge';
import { openExtensionModal } from '../obr/background';
import { createInitialSurpriseSession, type SurpriseUnitInfo } from '../rules/surpriseRules';
import {
  createInitialOpeningScSession,
  getEffectiveScFormula,
  hasRedCircleMechanism,
  parseScFormula,
  pickPrimaryScSource,
  type ScSourceCandidate,
} from '../rules/scRules';

interface Props {
  surpriseStart: boolean;
}

interface LiveTokenInfo {
  id: string;
  name: string;
  state: TokenCombatMetadata;
}

export function CombatLoadoutModal({ surpriseStart }: Props) {
  const { obrReady, playerRole, simulatePcView, claimedCharIds, roster, combat, sceneTokens } =
    useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [fallbackTokens, setFallbackTokens] = useState<Record<string, LiveTokenInfo>>({});
  const [fallbackCombat, setFallbackCombat] = useState(combat);
  const [fallbackRoster, setFallbackRoster] = useState(roster);
  const [loadingLive, setLoadingLive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [localHandsOverrides, setLocalHandsOverrides] = useState<Record<string, EquippedHandsState>>({});

  // 弹窗独立 iframe 打开时主动拉取一次最新场景数据，彻底杜绝空列表
  useEffect(() => {
    let cancelled = false;
    const loadNow = async () => {
      try {
        await new Promise<void>((resolve) => {
          if (OBR.isReady) {
            resolve();
          } else {
            OBR.onReady(() => resolve());
          }
        });
        const ready = await OBR.scene.isReady();
        if (!ready || cancelled) {
          setLoadingLive(false);
          return;
        }
        const [roomMeta, sceneMeta, items] = await Promise.all([
          OBR.room.getMetadata(),
          OBR.scene.getMetadata(),
          OBR.scene.items.getItems((it: Item) => it.layer === 'CHARACTER'),
        ]);
        if (cancelled) return;
        const map: Record<string, LiveTokenInfo> = {};
        for (const it of items) {
          const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
          if (st && st.version === 1) {
            map[it.id] = { id: it.id, name: it.name || it.id.slice(0, 6), state: st };
          }
        }
        setFallbackTokens(map);
        setFallbackCombat(extractSceneCombat(sceneMeta));
        setFallbackRoster(extractRoomRoster(roomMeta));
      } finally {
        if (!cancelled) setLoadingLive(false);
      }
    };
    void loadNow();
    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveCombat = combat.entries.length > 0 ? combat : fallbackCombat;
  const effectiveRoster =
    Object.keys(roster.characters).length > 0 ? roster : fallbackRoster;
  const effectiveTokens = useMemo(() => {
    const merged: Record<string, LiveTokenInfo> = { ...fallbackTokens };
    for (const [id, t] of Object.entries(sceneTokens)) {
      merged[id] = { id: t.id, name: t.name, state: t.state };
    }
    return merged;
  }, [fallbackTokens, sceneTokens]);

  // 按 tokenId 去重：多动单位（如 2 动 Boss）在持械声明弹窗仅出现 1 行，避免重复选武与重复 React key
  const participants = useMemo(() => {
    const seen = new Set<string>();
    const all = effectiveCombat.entries
      .filter((entry) => {
        if (seen.has(entry.tokenId)) return false;
        seen.add(entry.tokenId);
        return true;
      })
      .map((entry) => {
        const tok = effectiveTokens[entry.tokenId];
        const prof = effectiveRoster.characters[entry.charId];
        return { entry, tok, prof };
      })
      .filter((x) => Boolean(x.tok) && x.prof?.kind !== 'animal');

    if (isGm) return all;
    return all.filter((x) => claimedCharIds.includes(x.entry.charId));
  }, [effectiveCombat.entries, effectiveTokens, effectiveRoster.characters, isGm, claimedCharIds]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  useEffect(() => {
    if (!loadingLive && effectiveCombat.active) {
      if (isGm && effectiveCombat.aggroCheckSetup?.active) return;
      void closeScaledModal(POPOVER_IDS.MODAL_ROUTER, { skipRestore: true });
    }
  }, [loadingLive, effectiveCombat.active, effectiveCombat.aggroCheckSetup?.active, isGm]);

  const persistHandsForToken = async (tokenId: string, nextHands: EquippedHandsState) => {
    const tok = effectiveTokens[tokenId];
    if (!tok) return;
    const normalized: EquippedHandsState = { ...nextHands, initialized: true };
    setLocalHandsOverrides((prev) => ({ ...prev, [tokenId]: normalized }));
    setFallbackTokens((prev) =>
      prev[tokenId]
        ? {
            ...prev,
            [tokenId]: {
              ...prev[tokenId],
              state: { ...prev[tokenId].state, equippedHands: normalized },
            },
          }
        : prev
    );
    await writeTokenCombat(tokenId, (prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        equippedHands: normalized,
      };
    });
  };

  const handleSetAllDefault = async () => {
    setBusy(true);
    try {
      const updates: Array<{ tokenId: string; hands: EquippedHandsState }> = [];
      for (const { entry, prof } of participants) {
        const hands: EquippedHandsState = { ...getDefaultEquippedHands(prof), initialized: true };
        updates.push({ tokenId: entry.tokenId, hands });
      }
      setLocalHandsOverrides((prev) => {
        const next = { ...prev };
        for (const u of updates) next[u.tokenId] = u.hands;
        return next;
      });
      await writeTokensCombatBatch(
        updates.map((u) => ({
          tokenId: u.tokenId,
          updater: (prev) => (prev ? { ...prev, equippedHands: u.hands } : prev),
        }))
      );
    } catch (err) {
      await OBR.notification
        .show(`批量重置默认主武失败：${err instanceof Error ? err.message : '请稍后重试'}`, 'ERROR')
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const handleSetAllEmpty = async () => {
    setBusy(true);
    try {
      const emptyHands: EquippedHandsState = { left: null, right: null, initialized: true };
      setLocalHandsOverrides((prev) => {
        const next = { ...prev };
        for (const { entry } of participants) next[entry.tokenId] = emptyHands;
        return next;
      });
      await writeTokensCombatBatch(
        participants.map(({ entry }) => ({
          tokenId: entry.tokenId,
          updater: (prev) => (prev ? { ...prev, equippedHands: emptyHands } : prev),
        }))
      );
    } catch (err) {
      await OBR.notification
        .show(`批量设为空手失败：${err instanceof Error ? err.message : '请稍后重试'}`, 'ERROR')
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmStart = async (skipSurpriseContest = false) => {
    if (busy) return;
    if (!isGm) {
      setBusy(true);
      try {
        const updates: Array<{
          tokenId: string;
          updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
        }> = [];
        for (const { entry, tok, prof } of participants) {
          if (!tok) continue;
          const handsToSave: EquippedHandsState =
            localHandsOverrides[entry.tokenId] ??
            (tok.state.equippedHands?.initialized
              ? { ...tok.state.equippedHands, initialized: true }
              : getDefaultEquippedHands(prof));
          updates.push({
            tokenId: entry.tokenId,
            updater: (prev) =>
              prev ? { ...prev, equippedHands: { ...handsToSave, initialized: true } } : prev,
          });
        }
        await writeTokensCombatBatch(updates);
        await OBR.notification.show('已保存你的开战持械声明，请等待 KP 开启战斗轮', 'INFO');
        closeModal();
      } catch (err) {
        await OBR.notification
          .show(`保存持械声明失败：${err instanceof Error ? err.message : '请稍后重试'}`, 'ERROR')
          .catch(() => {});
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      const nextRound = surpriseStart ? 0 : 1;
      const [roomMeta, sceneMeta, latestItems] = await Promise.all([
        OBR.room.getMetadata(),
        OBR.scene.getMetadata(),
        OBR.scene.items.getItems((it: Item) => it.layer === 'CHARACTER'),
      ]);
      const freshRoster = extractRoomRoster(roomMeta);
      const freshCombat = extractSceneCombat(sceneMeta);
      const activeRoster =
        Object.keys(freshRoster.characters).length > 0 ? freshRoster : effectiveRoster;
      const activeCombat =
        freshCombat.entries.length > 0 ? freshCombat : effectiveCombat;
      if (activeCombat.entries.length === 0) {
        closeModal();
        return;
      }

      const latestMap = new Map<string, { name: string; state: TokenCombatMetadata }>();
      for (const it of latestItems) {
        const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (st && st.version === 1) {
          latestMap.set(it.id, { name: it.name || it.id.slice(0, 6), state: st });
        }
      }

      const liveEntries = dedupeInitiativeEntries(
        activeCombat.entries.filter((e) => latestMap.has(e.tokenId))
      );
      if (liveEntries.length === 0) {
        closeModal();
        return;
      }

      // 按唯一 tokenId 合批构造全部参战单位 + 动物伙伴的重置状态（1 次 updateItems 替代 N 次写盘）
      const batchUpdates: Array<{
        tokenId: string;
        updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
      }> = [];
      const seenResetIds = new Set<string>();
      const summaries: string[] = [];

      for (const entry of liveEntries) {
        if (seenResetIds.has(entry.tokenId)) continue;
        seenResetIds.add(entry.tokenId);
        const live = latestMap.get(entry.tokenId);
        if (!live) continue;
        const prof = activeRoster.characters[live.state.charId];
        const chosenHands: EquippedHandsState =
          prof?.kind === 'animal'
            ? { left: null, right: null, initialized: true }
            : localHandsOverrides[entry.tokenId]
            ? { ...localHandsOverrides[entry.tokenId], initialized: true }
            : live.state.equippedHands?.initialized
            ? { ...live.state.equippedHands, initialized: true }
            : getDefaultEquippedHands(prof);

        const resetWeaponStates: TokenCombatMetadata['weaponStates'] = {};
        for (const [wid, ws] of Object.entries(live.state.weaponStates ?? {})) {
          resetWeaponStates[wid] = { ...ws, dropped: false, thrown: false };
        }
        const resetState: TokenCombatMetadata = {
          ...live.state,
          pickedWeapons: [],
          weaponStates: resetWeaponStates,
          usedGoToParis: false,
          usedDesperateGamble: false,
          usedLuckyFind: false,
          usedSelfHarm: false,
          tookRealHpDamageThisCombat: false,
          aidedAttackBonus: false,
          aidedDefenseBonus: false,
          readyAction: undefined,
          ambushReady: undefined,
          ambushStealthMeta: undefined,
          hiddenFromPlayers: entry.hiddenFromPlayers ? true : undefined,
          defensiveStance: undefined,
          nextAttackBuff: undefined,
          seizedLivingProp: undefined,
          seizedByTokenId: undefined,
          equippedHands: { ...chosenHands, initialized: true },
          turn: createFreshTurnState(),
        };
        batchUpdates.push({ tokenId: entry.tokenId, updater: () => resetState });
        if (prof?.kind !== 'animal' && !entry.hiddenFromPlayers) {
          const name = live.state.customName ?? prof?.name ?? live.name;
          summaries.push(`${name}[${formatHandsSummary(resetState, prof)}]`);
        }
      }

      // 同步合批重置场上所有动物伙伴的回合槽与旧指令
      for (const [tid, live] of latestMap.entries()) {
        if (seenResetIds.has(tid)) continue;
        const prof = activeRoster.characters[live.state.charId];
        if (prof?.kind !== 'animal') continue;
        seenResetIds.add(tid);
        const petReset: TokenCombatMetadata = {
          ...live.state,
          readyAction: undefined,
          animalOrder: undefined,
          animalCourageUnlocked: undefined,
          animalOrderShaken: undefined,
          animalCarriedDrop: undefined,
          turn: createFreshTurnState(),
        };
        batchUpdates.push({ tokenId: tid, updater: () => petReset });
      }

      await writeTokensCombatBatch(batchUpdates);

      if (surpriseStart && !skipSurpriseContest) {
        const seenIds = new Set<string>();
        const units: SurpriseUnitInfo[] = [];
        for (const entry of liveEntries) {
          if (seenIds.has(entry.tokenId)) continue;
          const live = latestMap.get(entry.tokenId);
          if (!live) continue;
          seenIds.add(entry.tokenId);
          const prof = activeRoster.characters[entry.charId];
          units.push({
            tokenId: entry.tokenId,
            charId: entry.charId,
            name: live.state.customName ?? prof?.name ?? live.name,
            faction: entry.faction,
            profile: prof,
          });
        }
        const surpriseSetup = createInitialSurpriseSession(units);
        await patchSceneCombat((latest) => ({
          ...latest,
          active: false,
          round: 0,
          activeIndex: 0,
          entries: liveEntries,
          surpriseSetup,
        }));
        await broadcastLog(
          'system',
          '开场持械已锁定 · 进入突袭察觉对抗',
          `开场持械：${summaries.join('；') || '空手'}｜请全员准备侦查/聆听对抗潜行`
        );
        try {
          const myId = await OBR.player.getId();
          await emitCrossIframeEvent({
            type: 'OPEN_SURPRISE_MODAL',
            eventId: `surp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            senderId: myId,
          });
        } catch {
          // ignore
        }
        await openExtensionModal('surprise_check', {});
        return;
      }

      const firstVisibleIdx = Math.max(
        0,
        liveEntries.findIndex((e) => !e.hiddenFromPlayers)
      );

      // 检查先攻中是否存在带 SC 表达式的可见敌方与需要检定的人类调查员
      const scCandidates: ScSourceCandidate[] = [];
      const seenScChars = new Set<string>();
      let hasHumanPc = false;
      for (const entry of liveEntries) {
        if (entry.hiddenFromPlayers) continue;
        const prof = activeRoster.characters[entry.charId];
        if (entry.faction === 'pc' && prof?.kind !== 'animal') {
          hasHumanPc = true;
        }
        if (entry.faction === 'enemy' && prof && !seenScChars.has(prof.id)) {
          seenScChars.add(prof.id);
          const f = getEffectiveScFormula(prof);
          const parsed = parseScFormula(f);
          if (parsed) {
            scCandidates.push({
              charId: prof.id,
              name: prof.name,
              scFormula: parsed.raw,
              maxFailLoss: parsed.maxFailLoss,
              turnsPerRound: prof.turnsPerRound ?? 1,
            });
          }
        }
      }
      const primarySc = hasHumanPc ? pickPrimaryScSource(scCandidates) : null;
      if (primarySc) {
        const openingScSetup = createInitialOpeningScSession({
          source: primarySc,
          nextRound: nextRound as 0 | 1,
          firstActiveIdx: firstVisibleIdx,
        });
        await patchSceneCombat((latest) => ({
          ...latest,
          active: false,
          round: nextRound,
          activeIndex: firstVisibleIdx,
          entries: liveEntries,
          surpriseSetup: undefined,
          openingScSetup,
        }));
        await broadcastLog(
          'system',
          '开场持械已锁定 · 进入开局 SC 检定',
          `开场持械：${summaries.join('；') || '空手'}｜需过 SC：【${primarySc.name}】(${primarySc.scFormula})`
        );
        try {
          const myId = await OBR.player.getId();
          await emitCrossIframeEvent({
            type: 'OPEN_SC_MODAL',
            eventId: `sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            senderId: myId,
          });
        } catch {
          // ignore
        }
        await openExtensionModal('opening_sc', {});
        return;
      }

      const first = liveEntries[firstVisibleIdx];
      const firstProf = first ? activeRoster.characters[first.charId] : undefined;
      const firstLive = first ? latestMap.get(first.tokenId) : undefined;
      const firstName =
        firstLive?.state.customName ?? firstProf?.name ?? firstLive?.name ?? '首动单位';
      const firstIsRedCircleEnemy = Boolean(
        first &&
          !first.hiddenFromPlayers &&
          first.faction === 'enemy' &&
          hasRedCircleMechanism(firstProf) &&
          (!firstLive || firstLive.state.hp > 0)
      );
      const initialAggroCheck = firstIsRedCircleEnemy && first
        ? {
            active: true,
            monsterTokenId: first.tokenId,
            monsterCharId: first.charId,
            monsterName: firstName,
            round: nextRound,
            sinceTs: 0,
          }
        : undefined;

      await patchSceneCombat((latest) => ({
        ...latest,
        active: true,
        round: nextRound,
        activeIndex: firstVisibleIdx,
        entries: liveEntries,
        surpriseSetup: undefined,
        openingScSetup: undefined,
        aggroEvents: [],
        combatStats: {},
        aggroCursorByMonster:
          firstIsRedCircleEnemy && first ? { [first.tokenId]: Date.now() } : {},
        aggroCheckSetup: initialAggroCheck,
      }));

      await syncAllSceneTokensHud({
        combatActive: true,
        combatRound: nextRound,
        roster: activeRoster,
      });

      if (first) {
        await broadcastFocusToken(first.tokenId, firstName);
      }

      const visibleEntriesCount = liveEntries.filter((e) => !e.hiddenFromPlayers).length;
      await broadcastLog(
        'turn',
        surpriseStart ? '══ 进入突袭轮（仅 1 标准或 1 移动）══' : '══ 第 1 战斗轮正式开始 ══',
        `参战顺位 ${visibleEntriesCount} 个｜开场持械：${summaries.join('；') || '空手'}`
      );
      if (firstIsRedCircleEnemy && first) {
        try {
          const myId = await OBR.player.getId();
          await emitCrossIframeEvent({
            type: 'OPEN_AGGRO_MODAL',
            eventId: `agg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            monsterTokenId: first.tokenId,
            senderId: myId,
          });
        } catch {
          // ignore
        }
        await openExtensionModal('aggro_check', { monsterTokenId: first.tokenId });
        return;
      }
      closeModal();
    } catch (err) {
      await OBR.notification
        .show(
          `开战操作繁忙或网络波动：${
            err instanceof Error ? err.message : '请等待 1 秒后重试'
          }`,
          'ERROR'
        )
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>{isGm ? '开战持械声明（KP 总览）' : '开战持械声明（玩家选择）'}</h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          取消
        </button>
      </header>

      <section className="card stack-sm" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <span className="muted">
            {isGm
              ? '各位玩家已收到各自角色的选武窗口，选完后会实时显示在此处；确认无误后点击开战即可进入战斗。'
              : '请选择你绑定角色本场战斗开场手持的武器（默认沿用上一场状态），选完点击确认等待 KP 开战。'}
          </span>
          <div className="pill-row">
            <button
              type="button"
              className="btn-xs"
              disabled={busy || (!obrReady && loadingLive)}
              onClick={() => void handleSetAllDefault()}
            >
              默认主武
            </button>
            <button
              type="button"
              className="btn-xs"
              disabled={busy || (!obrReady && loadingLive)}
              onClick={() => void handleSetAllEmpty()}
            >
              空手
            </button>
          </div>
        </div>

        <div className="stack-sm" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {loadingLive && participants.length === 0 ? (
            <div className="muted">正在读取参战单位与随身武器...</div>
          ) : participants.length === 0 ? (
            <div className="muted">
              {isGm
                ? '先攻条中暂无可声明持械的单位（请确认地图棋子已绑定档案）。'
                : '先攻条中暂无你绑定的调查员角色（请先在侧栏「档案」绑定角色）。'}
            </div>
          ) : (
            participants.map(({ entry, tok, prof }) => {
              if (!tok) return null;
              const name = tok.state.customName ?? prof?.name ?? tok.name;
              const hands =
                localHandsOverrides[entry.tokenId] ??
                (tok.state.equippedHands?.initialized
                  ? tok.state.equippedHands
                  : getDefaultEquippedHands(prof));
              const weapons = (prof?.weapons ?? []).filter((w) => w.category !== 'unarmed');
              const isBothSame = Boolean(hands.left && hands.right && hands.left === hands.right);
              const bothWeapon = isBothSame ? weapons.find((w) => w.id === hands.right) : undefined;

              const setHand = (slot: 'left' | 'right', weaponId: string) => {
                if (!weaponId) {
                  const nextHands: EquippedHandsState =
                    hands.left && hands.left === hands.right
                      ? { left: null, right: null, initialized: true }
                      : { ...hands, [slot]: null, initialized: true };
                  void persistHandsForToken(entry.tokenId, nextHands);
                  return;
                }
                const w = weapons.find((x) => x.id === weaponId);
                const twoH = w ? isTwoHandedWeapon(w) : false;
                const nextHands = equipItemToHand(hands, weaponId, twoH, twoH ? 'both' : slot);
                void persistHandsForToken(entry.tokenId, nextHands);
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
                    <span className="muted">无随身武器（开场空手 / 徒手格斗）</span>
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
                        value={hands.left ?? ''}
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
            })
          )}
        </div>

        <div className="btn-grid" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="accent"
            disabled={busy || (!obrReady && loadingLive)}
            onClick={() => void handleConfirmStart(false)}
          >
            {isGm
              ? surpriseStart
                ? '确认持械 · 突袭察觉对抗'
                : '确认持械 · 正式开战'
              : '确认我的开场持械'}
          </button>
          {isGm && surpriseStart && (
            <button
              type="button"
              disabled={busy || (!obrReady && loadingLive)}
              onClick={() => void handleConfirmStart(true)}
            >
              跳过对抗，直接进突袭轮
            </button>
          )}
          <button type="button" disabled={busy} onClick={closeModal}>
            返回
          </button>
        </div>
      </section>
    </div>
  );
}
