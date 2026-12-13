import { KpGuardPanel } from '../components/KpGuardPanel';
import { syncAllSceneTokensHud } from '../obr/tokenHudRenderer';
import {
  getEffectiveUiScale,
  getUiScalePref,
  openScaledModal,
  refreshUiScaleFromViewport,
  setUiScalePref,
  subscribeUiScaleChanges,
  syncActionPopoverSize,
  syncAllUiWindowSizes,
  UI_SCALE_OPTIONS,
  type UiScalePref,
} from '../rules/uiScale';
import { POPOVER_IDS } from '../types/metadata';
import { broadcastLog, subscribeBroadcast } from '../obr/broadcast';
import { subscribeCrossIframeEvent } from '../obr/crossIframeBridge';
import type { BroadcastPayload } from '../types/broadcast';
import { clearTurnRing } from '../obr/cameraFocus';
import '../utils/win98Tooltip';
import { useEffect, useRef, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { useExtensionStore } from '../store/useExtensionStore';
import {
  METADATA_HARD_LIMIT_BYTES,
  METADATA_WARN_BYTES,
  patchRoomRoster,
  patchSceneCombat,
} from '../obr/storage';
import { isPrimaryGmLeader } from '../obr/gmLeaderElection';
import {
  closeBottomHudPopover,
  closeClippyPopover,
  openBottomHudPopover,
  openClippyPopover,
  openExtensionModal,
} from '../obr/background';
import { exitTacticalJumpTool, TACTICAL_JUMP_TOOL_ID } from '../obr/jumpTool';
import { exitTacticalMoveTool, TACTICAL_MOVE_TOOL_ID } from '../obr/moveTool';
import { exitShotgunConeTool, SHOTGUN_CONE_TOOL_ID } from '../obr/shotgunConeTool';
import { AOE_CIRCLE_TOOL_ID } from '../obr/aoeCircleTool';
import { exitReadyWatchZoneTool } from '../obr/readyWatchZoneTool';
import { InitiativeTracker } from '../components/InitiativeTracker';
import { CharacterRoster } from '../components/CharacterRoster';
import { DiceRollerPanel } from '../components/DiceRollerPanel';
import { TerrainMacroPanel } from '../components/TerrainMacroPanel';
import { CombatLogPanel } from '../components/CombatLogPanel';
import { canOperatePersonalModal } from '../rules/opposedModalAuth';
import {
  getSfxVolume,
  isSfxAutoplayBlocked,
  isSfxMuted,
  playSfxPlan,
  setSfxMuted,
  setSfxVolume,
  subscribeSfxPrefsChange,
  unlockSfxAudioGesture,
} from '../rules/sfxEngine';

type SidebarTab = 'init' | 'roll' | 'roster' | 'env' | 'guard' | 'log';

function uiAsset(name: string): string {
  return new URL(`ui/${name}`, window.location.href).href;
}

export function ActionSidebar() {
  const [uiScalePref, setUiScalePrefState] = useState<UiScalePref>(() => getUiScalePref());
  const [uiScale, setUiScaleState] = useState<number>(() => getEffectiveUiScale());
  const [sfxVol, setSfxVol] = useState<number>(() => getSfxVolume());
  const [sfxMuted, setSfxMutedState] = useState<boolean>(() => isSfxMuted());
  const [sfxAutoplayBlocked, setSfxAutoplayBlockedState] = useState<boolean>(() =>
    isSfxAutoplayBlocked()
  );
  const [showPlVolumeBar, setShowPlVolumeBar] = useState<boolean>(false);

  useEffect(() => {
    return subscribeSfxPrefsChange((snap) => {
      setSfxVol(snap.volume);
      setSfxMutedState(snap.muted);
      setSfxAutoplayBlockedState(snap.autoplayBlocked);
    });
  }, []);
  useEffect(() => {
    const unsub = subscribeUiScaleChanges((s, p) => {
      setUiScaleState(s);
      setUiScalePrefState(p);
      void syncActionPopoverSize();
    });
    if (OBR.isAvailable) {
      OBR.onReady(() => {
        void refreshUiScaleFromViewport().then((s) => {
          setUiScaleState(s);
          void syncActionPopoverSize();
        });
      });
    }
    return unsub;
  }, []);

  const {
    obrReady,
    isAvailable,
    playerName,
    playerRole,
    simulatePcView,
    toggleSimulatePcView,
    claimedCharIds,
    toggleClaimChar,
    claimChar,
    sceneReady,
    gridDpi,
    selection,
    activeToolId,
    roster,
    rosterBytes,
    combat,
    combatBytes,
    sceneTokens,
    sceneEnv,
    logs,
    latestBroadcast,
    pendingPrompt,
    pendingPromptQueue,
    initObrListeners,
    clearLogs,
    clearPendingPrompt,
    clearAllPendingPrompts,
  } = useExtensionStore();

  const [tab, setTab] = useState<SidebarTab>('init');
  const [hudOpen, setHudOpen] = useState(() => {
    try {
      return localStorage.getItem('mzb_bottom_hud_alive') === '1';
    } catch {
      return false;
    }
  });
  const [clippyOpen, setClippyOpen] = useState(() => {
    try {
      return (
        localStorage.getItem('mzb_clippy_mode') !== 'hidden' &&
        localStorage.getItem('mzb_clippy_alive') === '1'
      );
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const syncPopoverStates = () => {
      try {
        const clippyAlive =
          localStorage.getItem('mzb_clippy_mode') !== 'hidden' &&
          localStorage.getItem('mzb_clippy_alive') === '1';
        setClippyOpen(clippyAlive);
        const hudAlive = localStorage.getItem('mzb_bottom_hud_alive') === '1';
        setHudOpen(hudAlive);
      } catch {
        // ignore
      }
    };
    syncPopoverStates();
    const onStorage = (ev: StorageEvent) => {
      if (
        ev.key === 'mzb_clippy_alive' ||
        ev.key === 'mzb_clippy_mode' ||
        ev.key === 'mzb_bottom_hud_alive' ||
        ev.key === null
      ) {
        syncPopoverStates();
      }
    };
    window.addEventListener('storage', onStorage);
    const poll = window.setInterval(syncPopoverStates, 1200);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.clearInterval(poll);
    };
  }, []);
  const hudOpenRef = useRef(hudOpen);
  hudOpenRef.current = hudOpen;
  const prevMyTurnRef = useRef<boolean>(false);
  const autoOpenedDyingNonceRef = useRef<string>('');
  const prevTurnTokenIdRef = useRef<string | undefined>(undefined);
  const prevAliveRef = useRef<{ enemies: number; allies: number; ready: boolean }>({
    enemies: 0,
    allies: 0,
    ready: false,
  });

  const isRealGm = playerRole === 'GM';
  const isGm = isRealGm && !simulatePcView;
  const [pendingFeatReq, setPendingFeatReq] = useState<
    Extract<BroadcastPayload, { type: 'REQUEST_FEAT_PROGRESSION' }> | null
  >(null);
  const [activeLoadoutPrep, setActiveLoadoutPrep] = useState<{ surprise: boolean } | null>(null);

  useEffect(() => {
    if (!obrReady) return;
    const unsubCross = subscribeCrossIframeEvent((payload) => {
      if (payload.type === 'OPEN_LOADOUT_MODAL') {
        setActiveLoadoutPrep({ surprise: Boolean(payload.surprise) });
      } else if (payload.type === 'OPEN_SURPRISE_MODAL' || payload.type === 'OPEN_SC_MODAL') {
        setActiveLoadoutPrep(null);
      }
    });
    const onLocalLoadout = (ev: Event) => {
      const detail = (ev as CustomEvent<{ surprise?: boolean }>).detail;
      setActiveLoadoutPrep({ surprise: Boolean(detail?.surprise) });
    };
    window.addEventListener('mzb-local-loadout-open', onLocalLoadout);
    return () => {
      unsubCross();
      window.removeEventListener('mzb-local-loadout-open', onLocalLoadout);
    };
  }, [obrReady]);

  useEffect(() => {
    if (
      combat.active ||
      combat.entries.length === 0 ||
      combat.surpriseSetup?.active ||
      combat.openingScSetup?.active
    ) {
      if (activeLoadoutPrep) {
        setActiveLoadoutPrep(null);
      }
    }
  }, [
    combat.active,
    combat.entries.length,
    combat.surpriseSetup?.active,
    combat.openingScSetup?.active,
    activeLoadoutPrep,
  ]);

  useEffect(() => {
    if (!obrReady || !isRealGm) return;
    return subscribeBroadcast((payload) => {
      if (payload.type === 'REQUEST_FEAT_PROGRESSION') {
        setPendingFeatReq(payload);
      }
    });
  }, [obrReady, isRealGm]);

  const handleApproveFeatRequest = async () => {
    if (!pendingFeatReq || !isRealGm) return;
    if (combat.active) {
      await OBR.notification.show('战斗进行中无法切换专长', 'WARNING');
      return;
    }
    const req = pendingFeatReq;
    try {
      let missingChar = false;
      await patchRoomRoster((latest) => {
        const cur = latest.characters[req.charId];
        if (!cur) {
          missingChar = true;
          return null;
        }
        const nextChar = {
          ...cur,
          feats: req.feats,
          featPoints: req.featPoints,
          bentCoinFeatPoints: req.bentCoinFeatPoints,
          totalFeatPointsEarned: req.totalFeatPointsEarned,
          solidifiedAnomaly: req.solidifiedAnomaly,
          quickReloadWeaponId: req.quickReloadWeaponId,
          damocles: req.damocles,
        };
        return {
          ...latest,
          characters: { ...latest.characters, [req.charId]: nextChar },
        };
      });
      setPendingFeatReq(null);
      if (missingChar) return;
      await broadcastLog('system', `专长配置 · ${req.charName}（KP 已批准）`, req.summary);
    } catch {
      await OBR.notification.show('保存专长配置失败，请重试', 'ERROR');
    }
  };

  useEffect(() => {
    return initObrListeners();
  }, [initObrListeners]);

  useEffect(() => {
    if (!isGm && (tab === 'env' || tab === 'guard')) {
      setTab('init');
    }
  }, [isGm, tab]);

  // 焦点停留在侧栏时按 Esc 也能立即退出激活的跳跃 / 路径移动 / 霰弹锥形 / 架枪选格模式
  useEffect(() => {
    const isJump = activeToolId === TACTICAL_JUMP_TOOL_ID;
    const isMove = activeToolId === TACTICAL_MOVE_TOOL_ID;
    const isCone = activeToolId === SHOTGUN_CONE_TOOL_ID;
    const isCircleOrWatch = activeToolId === AOE_CIRCLE_TOOL_ID;
    if (!isJump && !isMove && !isCone && !isCircleOrWatch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      e.preventDefault();
      if (isJump) {
        void exitTacticalJumpTool('已退出跳跃模式');
      } else if (isCone) {
        void exitShotgunConeTool();
      } else if (isCircleOrWatch) {
        void exitReadyWatchZoneTool('已取消地图瞄准');
      } else if (isMove) {
        void exitTacticalMoveTool();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [activeToolId]);

  // 回合初未急救濒死检定：自动为本人 PC 与 KP 弹出 CON 濒死检定窗
  useEffect(() => {
    if (!obrReady || !pendingPrompt || pendingPrompt.type !== 'PROMPT_DYING_CHECK') return;
    if (!pendingPrompt.autoOpen) return;
    const nonce = pendingPrompt.checkNonce || `${pendingPrompt.targetTokenId}:${pendingPrompt.reason}`;
    if (autoOpenedDyingNonceRef.current === nonce) return;
    const tok = sceneTokens[pendingPrompt.targetTokenId];
    const isOwner = Boolean(tok && claimedCharIds.includes(tok.state.charId));
    if (!isGm && !isOwner) return;
    autoOpenedDyingNonceRef.current = nonce;
    void openExtensionModal('dying_check', {
      tokenId: pendingPrompt.targetTokenId,
      difficulty: pendingPrompt.difficulty,
      reason: pendingPrompt.reason,
    });
  }, [obrReady, pendingPrompt, isGm, sceneTokens, claimedCharIds]);

  // autoEndCombat：只要开战后曾存在存活敌方或我方，任一阵营存活归零（含清理阵亡移出先攻）即自动结束战斗轮
  // 多 GM 同时在线时仅由唯一主控 GM 执行，彻底消除双份结战广播与双份全场重绘血条
  useEffect(() => {
    if (!obrReady || !sceneReady || !isGm || !isPrimaryGmLeader(isRealGm) || !combat.active) {
      prevAliveRef.current = { enemies: 0, allies: 0, ready: false };
      return;
    }
    const enemyEntries = combat.entries.filter((e) => e.faction === 'enemy');
    const allyEntries = combat.entries.filter((e) => e.faction !== 'enemy');
    const isAlive = (entry: (typeof combat.entries)[number]) => {
      const tok = sceneTokens[entry.tokenId];
      if (!tok) return false;
      const prof = roster.characters[entry.charId];
      if (prof?.immuneToDamage) return true;
      return tok.state.hp > 0;
    };
    const aliveEnemies = enemyEntries.filter(isAlive).length;
    const aliveAllies = allyEntries.filter(isAlive).length;
    const prev = prevAliveRef.current;

    // 敌方阵亡（HP <= 0）自动移出先攻顺位
    const deadEnemyEntries = combat.entries.filter((e) => {
      const tok = sceneTokens[e.tokenId];
      return tok && tok.state.faction === 'enemy' && tok.state.hp <= 0;
    });
    if (deadEnemyEntries.length > 0 && combat.active) {
      const deadIds = new Set(deadEnemyEntries.map((e) => e.tokenId));
      void patchSceneCombat((latest) => {
        const nextEntries = latest.entries.filter((e) => !deadIds.has(e.tokenId));
        if (nextEntries.length === latest.entries.length) return null;
        const nextActiveIdx =
          nextEntries.length === 0 ? 0 : Math.min(latest.activeIndex, nextEntries.length - 1);
        return {
          ...latest,
          entries: nextEntries,
          activeIndex: nextActiveIdx,
        };
      });
    }

    const enemyWiped = prev.ready && prev.enemies > 0 && aliveEnemies === 0;
    const allyWiped = prev.ready && prev.allies > 0 && aliveAllies === 0;

    if (enemyWiped || allyWiped) {
      prevAliveRef.current = { enemies: 0, allies: 0, ready: false };
      const reason = enemyWiped
        ? '所有敌方参战单位均已阵亡，战斗轮已自动结束（可点击「战后清算」）。'
        : '所有我方参战单位均已倒下，战斗轮已自动结束。';
      void (async () => {
        await patchSceneCombat((latest) => ({ ...latest, active: false }));
        await clearTurnRing();
        await syncAllSceneTokensHud({ combatActive: false, combatRound: combat.round });
        await broadcastLog('turn', '══ 战斗自动结束 ══', reason);
        await openExtensionModal('post_combat_summary', {});
      })();
      return;
    }

    prevAliveRef.current = {
      enemies: Math.max(prev.enemies, aliveEnemies),
      allies: Math.max(prev.allies, aliveAllies),
      ready: prev.ready || (aliveEnemies > 0 && aliveAllies > 0),
    };
  }, [obrReady, sceneReady, isRealGm, isGm, combat, sceneTokens, roster.characters]);

  const activeTurnEntry =
    combat.active && combat.entries[combat.activeIndex]
      ? combat.entries[combat.activeIndex]
      : undefined;
  const activeTurnToken = activeTurnEntry ? sceneTokens[activeTurnEntry.tokenId] : undefined;

  const isMyTurn = Boolean(
    !isGm &&
      combat.active &&
      activeTurnToken &&
      activeTurnToken.state.faction !== 'enemy' &&
      claimedCharIds.includes(activeTurnToken.state.charId)
  );

  // PC 端：轮到自己绑定的棋子自动弹出动作栏，离开回合自动收起
  useEffect(() => {
    if (!obrReady || isGm) {
      prevMyTurnRef.current = false;
      prevTurnTokenIdRef.current = undefined;
      return;
    }
    const curTid = activeTurnToken?.id;
    const isNewTurnEntry = isMyTurn && (!prevMyTurnRef.current || prevTurnTokenIdRef.current !== curTid);
    const needsSyncOpen = isMyTurn && !hudOpenRef.current;
    if (isNewTurnEntry || needsSyncOpen) {
      const turnName =
        (activeTurnToken ? roster.characters[activeTurnToken.state.charId]?.name : undefined) ??
        activeTurnToken?.name ??
        '你的角色';
      void openBottomHudPopover().then(() => {
        hudOpenRef.current = true;
        setHudOpen(true);
      });
      if (isNewTurnEntry) {
        void OBR.notification.show(`轮到【${turnName}】的回合！已为你打开动作栏`, 'INFO');
      }
    } else if (!isMyTurn && prevMyTurnRef.current) {
      void closeBottomHudPopover().then(() => {
        hudOpenRef.current = false;
        setHudOpen(false);
      });
    }
    prevMyTurnRef.current = isMyTurn;
    prevTurnTokenIdRef.current = curTid;
  }, [obrReady, isGm, isMyTurn, activeTurnToken?.id, activeTurnToken, roster.characters]);

  const selectedToken = selection.length > 0 ? sceneTokens[selection[0]] : undefined;
  const selectedSpeakerName = selectedToken
    ? selectedToken.state.customName ?? roster.characters[selectedToken.state.charId]?.name ?? selectedToken.name
    : undefined;
  const pcSpeakerName =
    selectedToken && selectedToken.state.faction !== 'enemy'
      ? selectedSpeakerName
      : claimedCharIds.length > 0
      ? roster.characters[claimedCharIds[0]]?.name
      : undefined;

  const canClaimSelected = Boolean(
    !isGm &&
      selectedToken &&
      selectedToken.state.faction !== 'enemy' &&
      !claimedCharIds.includes(selectedToken.state.charId)
  );

  const claimedNames = claimedCharIds
    .map((id) => roster.characters[id]?.name)
    .filter((n): n is string => Boolean(n));

  const hasClaimedTokenOnScene = Boolean(
    !isGm &&
      claimedCharIds.length > 0 &&
      Object.values(sceneTokens).some((t) => claimedCharIds.includes(t.state.charId))
  );

  const canOpenHud = isGm || isMyTurn || hasClaimedTokenOnScene;

  const handleToggleHud = async () => {
    if (!canOpenHud) return;
    if (hudOpen) {
      await closeBottomHudPopover();
      setHudOpen(false);
    } else {
      await openBottomHudPopover();
      setHudOpen(true);
    }
  };

  const canOperatePendingPrompt = pendingPrompt
    ? canOperatePersonalModal({
        isGm,
        claimedCharIds,
        targetCharId: sceneTokens[pendingPrompt.targetTokenId]?.state.charId,
        roster,
      })
    : false;

  const handleOpenPendingPrompt = async () => {
    if (!pendingPrompt) return;
    const readOnlyFlag: Record<string, string> = canOperatePendingPrompt ? {} : { readOnly: '1' };
    if (pendingPrompt.type === 'PROMPT_RED_CIRCLE') {
      await openExtensionModal('red_circle', {
        tokenId: pendingPrompt.targetTokenId,
        ...(pendingPrompt.lockerTokenId ? { lockerTokenId: pendingPrompt.lockerTokenId } : {}),
        ...(pendingPrompt.lockNonce ? { lockNonce: pendingPrompt.lockNonce } : {}),
        ...readOnlyFlag,
      });
    } else if (pendingPrompt.type === 'PROMPT_THRESHOLD_50') {
      await openExtensionModal('threshold50', {
        tokenId: pendingPrompt.targetTokenId,
        ...readOnlyFlag,
      });
    } else if (pendingPrompt.type === 'PROMPT_OVERLOAD_100') {
      await openExtensionModal('overload100', {
        tokenId: pendingPrompt.targetTokenId,
        anomalyId: pendingPrompt.anomalyId,
        solidified: pendingPrompt.solidified ? '1' : '0',
        ...readOnlyFlag,
      });
    } else if (pendingPrompt.type === 'PROMPT_DYING_CHECK') {
      await openExtensionModal('dying_check', {
        tokenId: pendingPrompt.targetTokenId,
        difficulty: pendingPrompt.difficulty,
        reason: pendingPrompt.reason,
        ...readOnlyFlag,
      });
    }
    clearPendingPrompt();
  };

  if (!isAvailable) {
    return (
      <div className="panel">
        <div className="win98-titlebar">
          <div className="win98-title-left">
            <img src={uiAsset('icon_chat98.png')} alt="" />
            <span className="win98-title-text">孟子的战斗轮.exe</span>
          </div>
          <span className="badge warn">独立预览</span>
        </div>
        <div className="tab-body" style={{ marginTop: 4 }}>
          请在 Owlbear Rodeo 2.0 房间内加载 <code>http://localhost:5173/manifest.json</code>。
        </div>
      </div>
    );
  }

  const rosterPct = Math.min(100, Math.round((rosterBytes / METADATA_HARD_LIMIT_BYTES) * 100));
  const visibleRosterCount = isGm
    ? Object.keys(roster.characters).length
    : Object.values(roster.characters).filter((c) => c.kind !== 'npc').length;

  const hudBtnText = isGm
    ? hudOpen
      ? '收起动作栏'
      : '底部动作栏'
    : isMyTurn
    ? hudOpen
      ? '收起动作栏'
      : '我的动作栏'
    : claimedCharIds.length === 0
    ? '请先绑棋子'
    : !hasClaimedTokenOnScene
    ? '棋子未上场'
    : hudOpen
    ? '收起动作栏'
    : '回合外动作栏';

  return (
    <div className={`panel ${isGm ? 'role-gm' : 'role-pc'}`}>
      <div className="win98-titlebar">
        <div className="win98-title-left">
          <img src={uiAsset('icon_chat98.png')} alt="" />
          <span className="win98-title-text">
            {isGm ? '孟子的战斗轮.exe - 控制台' : '孟子的战斗轮.exe'}
          </span>
        </div>
        <div className="win98-win-btns">
          <span
            className="win98-ctrl-btn"
            data-tip-title="CoC 7e 战斗轮助手"
            data-tip="KP 拥有全局控场与编辑权限；PC 绑定自己的棋子后，仅在本人回合可操作动作栏。"
          >
            <img src={uiAsset('btn_help.png')} alt="?" />
          </span>
          <span className="win98-ctrl-btn">
            <img src={uiAsset('btn_min.png')} alt="_" />
          </span>
          <span className="win98-ctrl-btn">
            <img src={uiAsset('btn_close.png')} alt="x" />
          </span>
        </div>
      </div>

      <div className="y2k-presence-bar">
        <div
          className="y2k-presence-left"
          style={{ whiteSpace: 'nowrap', flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}
        >
          <img
            src={uiAsset(combat.active ? 'icon_msn_busy.png' : 'icon_msn_on.png')}
            alt=""
            style={{ flexShrink: 0 }}
          />
          <span
            className="sub"
            style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}
            title={
              obrReady
                ? isGm
                  ? `KP (${combat.active ? `第${combat.round}轮` : '待机'})`
                  : `${playerName || 'PC'}${claimedNames.length > 0 ? ` · ${claimedNames.join('/')}` : ' (未绑棋子)'}`
                : '连接中...'
            }
          >
            {obrReady
              ? isGm
                ? `KP (${combat.active ? `第${combat.round}轮` : '待机'})`
                : `${playerName || 'PC'}${claimedNames.length > 0 ? ` · ${claimedNames.join('/')}` : ' (未绑棋子)'}`
              : '连接中...'}
          </span>
        </div>
        <div className="pill-row" style={{ flexShrink: 0 }}>
          {isRealGm && (
            <button
              type="button"
              className={`btn-xs ${simulatePcView ? 'danger' : ''}`}
              data-tip-title="KP 视角切换"
              data-tip="临时以 PC 玩家视角预览侧栏与底部动作栏权限（真实玩家不可见此按钮）。"
              onClick={toggleSimulatePcView}
            >
              {simulatePcView ? '切回KP' : '预览PC'}
            </button>
          )}
          <button
            type="button"
            className="btn-xs"
            title="呼出或隐藏右下角 Word 97 桌面助手（Clippy / Merlin / Rover）"
            onClick={() => {
              if (!obrReady) return;
              if (clippyOpen) {
                try {
                  localStorage.setItem('mzb_clippy_mode', 'hidden');
                } catch {}
                setClippyOpen(false);
                void closeClippyPopover();
              } else {
                try {
                  if (localStorage.getItem('mzb_clippy_mode') === 'hidden') {
                    localStorage.setItem('mzb_clippy_mode', 'standard');
                  }
                } catch {}
                setClippyOpen(true);
                void openClippyPopover();
              }
            }}
          >
            {clippyOpen ? '隐藏助手' : '呼出助手'}
          </button>
          <select
            className="btn-xs"
            style={{ padding: '1px 2px', fontSize: 11, height: 'auto' }}
            title={`界面缩放（当前 ${Math.round(uiScale * 100)}%，仅对自己生效，适配 2K/4K 大屏）`}
            value={uiScalePref}
            onChange={(e) => {
              const nextPref = e.target.value as UiScalePref;
              const nextScale = setUiScalePref(nextPref);
              setUiScalePrefState(nextPref);
              setUiScaleState(nextScale);
              if (obrReady) {
                void syncAllUiWindowSizes();
              }
            }}
          >
            {UI_SCALE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.value === 'auto' ? `自动(${Math.round(uiScale * 100)}%)` : opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`btn-xs ${
              sfxAutoplayBlocked
                ? 'accent'
                : sfxMuted || sfxVol <= 0.001
                ? 'danger'
                : !isGm && showPlVolumeBar
                ? 'accent'
                : ''
            }`}
            title={
              sfxAutoplayBlocked
                ? '浏览器暂未激活自动播音，点击立即开启声音并调节个人音量'
                : isGm
                ? `音效调音台与氛围音板（当前个人音量 ${sfxMuted ? '静音' : `${Math.round(sfxVol * 100)}%`}）`
                : `调节个人音效音量大小或静音（当前 ${sfxMuted ? '已静音' : `${Math.round(sfxVol * 100)}%`}，仅对自己生效）`
            }
            onClick={() => {
              unlockSfxAudioGesture();
              if (isGm) {
                void openScaledModal({
                  id: POPOVER_IDS.UTILITY_MODAL,
                  url: `${window.location.origin}${window.location.pathname}?view=modal&modal=sfx_studio`,
                  width: 680,
                  height: 620,
                });
              } else {
                setShowPlVolumeBar((prev) => !prev);
              }
            }}
          >
            {sfxAutoplayBlocked
              ? '开启声音'
              : sfxMuted || sfxVol <= 0.001
              ? '静音'
              : isGm
              ? '音效'
              : `音效 ${Math.round(sfxVol * 100)}%`}
          </button>
          {canClaimSelected && selectedToken && (
            <button
              type="button"
              className="btn-xs accent"
              data-tip-title="认领当前选中棋子"
              data-tip={`将【${selectedSpeakerName}】绑定为你的棋子，轮到该角色回合时自动开放动作栏。`}
              onClick={() => claimChar(selectedToken.state.charId)}
            >
              认领{selectedSpeakerName}
            </button>
          )}
          <button
            type="button"
            className={`btn-xs ${!canOpenHud ? 'is-disabled' : hudOpen ? '' : 'accent'}`}
            aria-disabled={!obrReady || !canOpenHud}
            data-tip-title={
              isGm || isMyTurn
                ? '切换底部动作栏'
                : canOpenHud
                ? '回合外动作栏（反应 / 自由 / 物品）'
                : '尚未绑定场上棋子'
            }
            data-tip={
              isGm
                ? '展开或收起底部战斗动作栏。'
                : isMyTurn
                ? '当前为你的回合，可随时展开或收起底部动作栏。'
                : claimedCharIds.length === 0
                ? '请先在「档案」点击【绑定为我的棋子】，或在地图选中己方棋子后点击认领。'
                : !hasClaimedTokenOnScene
                ? '你已认领角色卡，但当前场景地图中尚未放置对应的己方棋子。'
                : '当前为回合外，可展开动作栏使用反应动作、跨回合自由动作（说话/卧倒/孤注一掷）、开关光源及查看物品栏（战斗中标准/移动动作自动锁定）。'
            }
            onClick={() => {
              if (obrReady && canOpenHud) void handleToggleHud();
            }}
          >
            {hudBtnText}
          </button>
        </div>
      </div>

      {((!isGm && showPlVolumeBar) || sfxAutoplayBlocked) && (
        <div
          className="win98-inset"
          style={{
            margin: '3px 0',
            padding: '4px 6px',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            flexWrap: 'wrap',
            fontSize: 11,
            background: sfxAutoplayBlocked ? '#fffbeb' : '#f1f5f9',
          }}
        >
          <button
            type="button"
            className={`btn-xs ${sfxMuted || sfxVol <= 0.001 ? 'danger' : 'accent'}`}
            onClick={() => {
              unlockSfxAudioGesture();
              const nextMuted = !(sfxMuted || sfxVol <= 0.001);
              if (!nextMuted && sfxVol <= 0.001) {
                setSfxVolume(0.35);
              }
              setSfxMuted(nextMuted);
            }}
          >
            {sfxMuted || sfxVol <= 0.001 ? '已静音' : '声音开'}
          </button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flex: '1 1 110px' }}>
            <span>音量</span>
            <input
              type="range"
              aria-label="个人音效音量"
              min={0}
              max={100}
              step={5}
              value={sfxMuted ? 0 : Math.round(sfxVol * 100)}
              onChange={(e) => {
                unlockSfxAudioGesture();
                const pct = Number(e.target.value);
                setSfxVolume(pct / 100);
                if (pct > 0 && sfxMuted) {
                  setSfxMuted(false);
                }
              }}
              style={{ flex: 1, minWidth: 70 }}
            />
            <strong style={{ width: 32, textAlign: 'right' }}>
              {sfxMuted ? '0%' : `${Math.round(sfxVol * 100)}%`}
            </strong>
          </label>
          <button
            type="button"
            className="btn-xs"
            title="按当前个人音量试听一段「掷骰 -> 开枪」音效并激活浏览器声音权限"
            onClick={() => {
              unlockSfxAudioGesture();
              if (sfxMuted) setSfxMuted(false);
              if (sfxVol <= 0.001) setSfxVolume(0.35);
              void playSfxPlan([
                { slot: 'dice_roll', delayMs: 0 },
                { slot: 'gun_handgun', delayMs: 220 },
              ]);
            }}
          >
            试听
          </button>
          {!sfxAutoplayBlocked && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => setShowPlVolumeBar(false)}
            >
              收起
            </button>
          )}
        </div>
      )}

      {!combat.active &&
        (combat.openingScSetup?.active ||
          combat.surpriseSetup?.active ||
          (activeLoadoutPrep && combat.entries.length > 0)) && (
          <div className="prompt-banner" style={{ background: '#eef6ff', borderColor: '#2563eb' }}>
            <span>
              <strong>
                {combat.openingScSetup?.active
                  ? '【开局理智检定进行中】'
                  : combat.surpriseSetup?.active
                  ? '【突袭察觉对抗进行中】'
                  : '【开战持械声明进行中】'}
              </strong>
              若窗口被关闭，可随时重新打开继续选择或投骰
            </span>
            <div className="pill-row">
              <button
                type="button"
                className="btn-xs accent"
                onClick={() => {
                  if (combat.openingScSetup?.active) {
                    void openExtensionModal('opening_sc', {});
                  } else if (combat.surpriseSetup?.active) {
                    void openExtensionModal('surprise_check', {});
                  } else if (activeLoadoutPrep) {
                    void openExtensionModal('combat_loadout', {
                      surprise: activeLoadoutPrep.surprise ? '1' : '0',
                    });
                  }
                }}
              >
                打开窗口
              </button>
              {!combat.openingScSetup?.active &&
                !combat.surpriseSetup?.active &&
                activeLoadoutPrep && (
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => setActiveLoadoutPrep(null)}
                  >
                    收起
                  </button>
                )}
            </div>
          </div>
        )}

      {isGm && pendingFeatReq && (
        <div className="prompt-banner" style={{ background: '#fff8e6', borderColor: '#d97706' }}>
          <span>
            <strong>【专长申请】</strong>
            {pendingFeatReq.charName}（{pendingFeatReq.requestedBy}）：{pendingFeatReq.summary}
          </span>
          <div className="pill-row">
            <button
              type="button"
              className="btn-xs accent"
              disabled={combat.active}
              title={combat.active ? '战斗进行中无法切换专长' : '立即批准并应用玩家选定的专长配置'}
              onClick={() => void handleApproveFeatRequest()}
            >
              {combat.active ? '战中锁定' : '批准生效'}
            </button>
            <button type="button" className="btn-xs" onClick={() => setPendingFeatReq(null)}>
              忽略
            </button>
          </div>
        </div>
      )}

      {pendingPrompt && (
        <div className="prompt-banner">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <img className="px-icon" src={uiAsset('icon_warn98.png')} alt="!" />
            待处理结算{(() => { const t = sceneTokens[pendingPrompt.targetTokenId]; const n = t ? (t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name) : ''; return n ? `【${n}】` : ''; })()}：
            {pendingPrompt.type === 'PROMPT_DYING_CHECK'
              ? '濒死检定'
              : pendingPrompt.type === 'PROMPT_THRESHOLD_50'
              ? '50%重伤'
              : pendingPrompt.type === 'PROMPT_OVERLOAD_100'
              ? '100%疯狂发作'
              : '仇恨锁定现实检定'}
            {pendingPromptQueue.length > 1 && (
              <strong style={{ color: '#b80000' }}>（第 1/{pendingPromptQueue.length} 项）</strong>
            )}
          </span>
          <div className="pill-row">
            <button
              type="button"
              className={`btn-xs ${canOperatePendingPrompt ? 'accent' : ''}`}
              onClick={() => void handleOpenPendingPrompt()}
            >
              {canOperatePendingPrompt ? '立即处理' : '观战查看'}
            </button>
            {pendingPromptQueue.length > 1 && (
              <button type="button" className="btn-xs" title="清空全部待处理结算横幅" onClick={() => clearAllPendingPrompts()}>
                全清({pendingPromptQueue.length})
              </button>
            )}
            <button type="button" className="btn-xs" onClick={clearPendingPrompt}>
              忽略
            </button>
          </div>
        </div>
      )}

      <nav className={`tab-bar ${isGm ? 'tab-bar-5' : ''}`} style={isGm ? { gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' } : undefined}>
        <button type="button" className={tab === 'init' ? 'active' : ''} onClick={() => setTab('init')}>
          先攻({isGm ? combat.entries.length : combat.entries.filter((e) => !e.hiddenFromPlayers).length})
        </button>
        <button type="button" className={tab === 'roll' ? 'active' : ''} onClick={() => setTab('roll')}>
          检定
        </button>
        <button type="button" className={tab === 'roster' ? 'active' : ''} onClick={() => setTab('roster')}>
          档案({visibleRosterCount})
        </button>
        {isGm && (
          <button type="button" className={tab === 'env' ? 'active' : ''} onClick={() => setTab('env')}>
            地形
          </button>
        )}
        {isGm && (
          <button type="button" className={tab === 'guard' ? 'active' : ''} onClick={() => setTab('guard')}>
            场控
          </button>
        )}
        <button type="button" className={tab === 'log' ? 'active' : ''} onClick={() => setTab('log')}>
          聊天({logs.length})
        </button>
      </nav>

      <main className={`tab-body ${tab === 'log' ? 'tab-body-chat' : ''}`}>
        {tab === 'init' && (
          <div className="init-panel-wrap">
            <InitiativeTracker
              combat={combat}
              roster={roster}
              sceneTokens={sceneTokens}
              selection={selection}
              sceneReady={sceneReady}
            />
          </div>
        )}
        {tab === 'roll' && (
          <DiceRollerPanel
            roster={roster}
            combat={combat}
            sceneTokens={sceneTokens}
            sceneEnv={sceneEnv}
            selection={selection}
            gridDpi={gridDpi}
            isGm={isGm}
            selectedToken={selectedToken}
          />
        )}
        {tab === 'roster' && (
          <CharacterRoster
            roster={roster}
            selection={selection}
            sceneReady={sceneReady}
            isGm={isGm}
            claimedCharIds={claimedCharIds}
            onToggleClaimChar={toggleClaimChar}
          />
        )}
        {tab === 'env' && isGm && (
          <TerrainMacroPanel
            combat={combat}
            roster={roster}
            sceneTokens={sceneTokens}
            selection={selection}
            sceneReady={sceneReady}
          />
        )}
        {tab === 'guard' && isGm && <KpGuardPanel />}
        {tab === 'log' && (
          <CombatLogPanel
            logs={logs}
            playerName={playerName}
            isGm={isGm}
            selectedSpeakerName={isGm ? selectedSpeakerName : pcSpeakerName}
            onClear={clearLogs}
          />
        )}
      </main>

      {latestBroadcast && tab !== 'log' && (
        <div
          className="y2k-live-ticker"
          onClick={() => setTab('log')}
          data-tip-title="最新战报（点击查看完整聊天记录）"
          data-tip={`${latestBroadcast.title}${latestBroadcast.detail ? '\n' + latestBroadcast.detail : ''}`}
        >
          <span className="y2k-ticker-tag"></span>
          <span className="y2k-ticker-text">
            {latestBroadcast.title}
            {latestBroadcast.detail ? ` — ${latestBroadcast.detail}` : ''}
          </span>
        </div>
      )}

      <footer className="panel-footer">
        <span className={rosterBytes > METADATA_WARN_BYTES ? 'text-danger' : 'muted'}>
          {isGm
            ? `档案 ${rosterBytes}B (${rosterPct}%) · 战斗 ${combatBytes}B`
            : claimedNames.length > 0
            ? `我的棋子：${claimedNames.join('、')}`
            : '请到「档案」绑定你的棋子'}
        </span>
        <span className="muted">
          选中：{selectedSpeakerName ?? '无'}
        </span>
      </footer>
    </div>
  );
}
