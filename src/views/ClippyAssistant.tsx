import { useEffect, useMemo, useRef, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS } from '../types/metadata';
import { countNearbyHumanAllies, useExtensionStore } from '../store/useExtensionStore';
import { buildTokenGeoList, doesThreatenCell } from '../geometry/gridMath';
import { deriveTurnLimits, pushUndoSnapshot } from '../rules/actionStateMachine';
import { applyStressToToken } from '../rules/statusRules';
import { rollDiceFormula } from '../rules/diceEngine';
import { writeTokenCombat } from '../obr/storage';
import { broadcastLog } from '../obr/broadcast';
import { emitCrossIframeEvent } from '../obr/crossIframeBridge';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import {
  closeClippyPopover,
  openBottomHudPopover,
  openExtensionModal,
} from '../obr/background';
import {
  ClippySprite,
  type ClippyAgentId,
  type ClippyPose,
} from '../components/ClippySprite';
import {
  buildContextDictionary,
  CLIPPY_AGENTS,
  evaluateAutoTrigger,
  evaluateRollQuip,
  pickLine,
  type ClippyBubbleButton,
  type ClippyBubbleMessage,
  type ClippyDictItem,
} from '../rules/clippyBrain';

type ClippyMode = 'standard' | 'silent' | 'hidden';

const KEY_AGENT = 'mzb_clippy_agent';
const KEY_MODE = 'mzb_clippy_mode';
const KEY_BONZI_HIJACK = 'mzb_clippy_bonzi_hijack';
const KEY_SHOWN_SESSION = 'mzb_clippy_shown_keys';
const KEY_GREETED_SESSION = 'mzb_clippy_greeted';

function readShownKeys(): Set<string> {
  try {
    const raw = sessionStorage.getItem(KEY_SHOWN_SESSION);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveShownKeys(keys: Set<string>): void {
  try {
    sessionStorage.setItem(KEY_SHOWN_SESSION, JSON.stringify(Array.from(keys).slice(-120)));
  } catch {
    // ignore
  }
}

function readInitialPose(): ClippyPose {
  try {
    if (sessionStorage.getItem(KEY_GREETED_SESSION) === '1') return 'idle';
    sessionStorage.setItem(KEY_GREETED_SESSION, '1');
  } catch {
    // ignore
  }
  return 'greet';
}

const COMPACT_W = 152;
const COMPACT_H = 152;
const EXPANDED_W = 356;
const EXPANDED_H = 404;

function readSavedAgent(): ClippyAgentId {
  try {
    const v = localStorage.getItem(KEY_AGENT);
    if (v === 'clippy' || v === 'merlin' || v === 'rover' || v === 'bonzi') return v;
  } catch {
    // ignore
  }
  return 'clippy';
}

function readSavedMode(): ClippyMode {
  try {
    const v = localStorage.getItem(KEY_MODE);
    if (v === 'standard' || v === 'silent' || v === 'hidden') return v;
  } catch {
    // ignore
  }
  return 'standard';
}

function readBonziHijack(): boolean {
  try {
    const v = localStorage.getItem(KEY_BONZI_HIJACK);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

export function ClippyAssistant() {
  const {
    obrReady,
    playerRole,
    simulatePcView,
    claimedCharIds,
    selection,
    roster,
    combat,
    sceneTokens,
    gridDpi,
    latestBroadcast,
    pendingPrompt,
    initObrListeners,
    clearPendingPrompt,
  } = useExtensionStore();

  const [agentId, setAgentId] = useState<ClippyAgentId>(readSavedAgent);
  const [mode, setMode] = useState<ClippyMode>(readSavedMode);
  const [bonziHijackEnabled, setBonziHijackEnabled] = useState<boolean>(readBonziHijack);
  const [bubble, setBubble] = useState<ClippyBubbleMessage | null>(null);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [pose, setPose] = useState<ClippyPose>(readInitialPose);
  const [poseNonce, setPoseNonce] = useState<number>(0);

  const shownKeysRef = useRef<Set<string>>(readShownKeys());
  const seenLogIdsRef = useRef<Set<string>>(new Set());
  const spectateTimerRef = useRef<number | null>(null);
  const lastSizeRef = useRef<string>('');

  const isGm = playerRole === 'GM' && !simulatePcView;

  useEffect(() => {
    document.documentElement.classList.add('hud-transparent');
    document.body.classList.add('hud-transparent');
    const unsub = initObrListeners();
    return () => {
      document.documentElement.classList.remove('hud-transparent');
      document.body.classList.remove('hud-transparent');
      unsub();
    };
  }, [initObrListeners]);

  // 同步跨 iframe localStorage 设置变更
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === KEY_AGENT) setAgentId(readSavedAgent());
      if (ev.key === KEY_MODE) setMode(readSavedMode());
      if (ev.key === KEY_BONZI_HIJACK) setBonziHijackEnabled(readBonziHijack());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // 动态调整右下角独立悬浮窗尺寸：无气泡时自动缩成迷你贴角
  const isExpanded = Boolean(bubble || menuOpen);
  useEffect(() => {
    if (!obrReady) return;
    const w = isExpanded ? EXPANDED_W : COMPACT_W;
    const h = isExpanded ? EXPANDED_H : COMPACT_H;
    const sig = `${w}x${h}`;
    if (sig === lastSizeRef.current) return;
    lastSizeRef.current = sig;
    void Promise.all([
      OBR.popover.setWidth(POPOVER_IDS.CLIPPY_ASSISTANT, w),
      OBR.popover.setHeight(POPOVER_IDS.CLIPPY_ASSISTANT, h),
    ]).catch(() => {});
  }, [obrReady, isExpanded]);

  const activeTurnEntry =
    combat.active && combat.entries[combat.activeIndex]
      ? combat.entries[combat.activeIndex]
      : undefined;
  const activeTurnTracked = activeTurnEntry ? sceneTokens[activeTurnEntry.tokenId] : undefined;
  const selectedTracked = selection.length > 0 ? sceneTokens[selection[0]] : undefined;

  const isMyTurn = Boolean(
    !isGm &&
      combat.active &&
      activeTurnTracked &&
      activeTurnTracked.state.faction !== 'enemy' &&
      claimedCharIds.includes(activeTurnTracked.state.charId)
  );
  const isSpectating = Boolean(!isGm && combat.active && activeTurnTracked && !isMyTurn);

  const myBoundToken = useMemo(() => {
    if (claimedCharIds.length === 0) return undefined;
    return Object.values(sceneTokens).find((t) => claimedCharIds.includes(t.state.charId));
  }, [sceneTokens, claimedCharIds]);

  const focusToken = isGm
    ? selectedTracked ?? activeTurnTracked
    : isMyTurn
    ? activeTurnTracked
    : myBoundToken ?? activeTurnTracked;

  const focusProfile = focusToken ? roster.characters[focusToken.state.charId] : undefined;

  const nearbyAllies = useMemo(() => {
    if (!focusToken) return 0;
    return countNearbyHumanAllies(focusToken.id, sceneTokens, roster, gridDpi);
  }, [focusToken, sceneTokens, roster, gridDpi]);

  const threateningCount = useMemo(() => {
    if (!focusToken) return 0;
    const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = geos.find((g) => g.id === focusToken.id);
    if (!selfGeo) return 0;
    let count = 0;
    for (const enemy of geos) {
      if (enemy.id === selfGeo.id || enemy.faction === selfGeo.faction) continue;
      const tok = sceneTokens[enemy.id];
      if (!tok || tok.state.hp <= 0) continue;
      const incapacitated = tok.state.statuses.some(
        (st) =>
          st.id === 'dying' ||
          st.id === 'helpless' ||
          st.id === 'paralyzed' ||
          st.id === 'dazed'
      );
      if (incapacitated || tok.state.turn.flatFooted.reactionExhausted) continue;
      if (selfGeo.cells.some((c) => doesThreatenCell(enemy, c))) {
        count += 1;
      }
    }
    return count;
  }, [focusToken, sceneTokens, roster, gridDpi]);

  const limits = useMemo(() => {
    if (!focusToken) return null;
    return deriveTurnLimits({
      token: focusToken.state,
      profile: focusProfile,
      nearbyHumanAllies: nearbyAllies,
      isSurpriseRound: combat.active && combat.round === 0,
      receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
  }, [
    focusToken,
    focusProfile,
    nearbyAllies,
    combat.active,
    combat.round,
    combat.sharedTeamFeat,
  ]);

  const isTokenOverloaded = Boolean(
    focusToken &&
      (focusToken.state.anomalyId || focusToken.state.stress >= focusToken.state.stressMax)
  );
  const bonziHijackActive = Boolean(
    bonziHijackEnabled &&
      (bubble?.hijackedByBonzi ||
        pendingPrompt?.type === 'PROMPT_OVERLOAD_100' ||
        isTokenOverloaded)
  );
  const displayAgentId: ClippyAgentId = bonziHijackActive ? 'bonzi' : agentId;
  const displayMeta = CLIPPY_AGENTS[displayAgentId];

  const triggerPose = (nextPose: ClippyPose) => {
    setPose(nextPose);
    setPoseNonce((n) => n + 1);
  };

  const showBubble = (msg: ClippyBubbleMessage) => {
    setMenuOpen(false);
    setBubble((prev) => {
      if (prev && prev.priority < msg.priority) return prev;
      triggerPose(msg.pose);
      return msg;
    });
  };

  // 自动评估 P0 / P1 / P2 提醒
  useEffect(() => {
    if (!obrReady || mode !== 'standard') return;
    const candidate = evaluateAutoTrigger(
      {
        isGm,
        isMyTurn,
        isSpectating,
        combat,
        token: focusToken,
        profile: focusProfile,
        limits,
        nearbyAllies,
        threateningCount,
        pendingPrompt,
        bonziHijackEnabled,
        agentId,
      },
      shownKeysRef.current
    );
    if (!candidate) return;
    shownKeysRef.current.add(candidate.id);
    saveShownKeys(shownKeysRef.current);
    showBubble(candidate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    obrReady,
    mode,
    isGm,
    isMyTurn,
    isSpectating,
    combat.active,
    combat.round,
    combat.activeIndex,
    focusToken?.id,
    focusToken?.state.hp,
    focusToken?.state.stress,
    focusToken?.state.anomalyId,
    focusToken?.state.inDifficultTerrain,
    focusToken?.state.turn.moveUsed,
    focusToken?.state.turn.standardUsed,
    focusToken?.state.turn.halfMoveBonusUsed,
    focusToken?.state.turn.parisTriggeredThisTurn,
    threateningCount,
    nearbyAllies,
    pendingPrompt,
    bonziHijackEnabled,
  ]);

  // 监听大成功 / 大失败战报吐槽（P3）
  useEffect(() => {
    if (!obrReady || mode !== 'standard' || !latestBroadcast) return;
    const quip = evaluateRollQuip(latestBroadcast, displayAgentId, seenLogIdsRef.current);
    seenLogIdsRef.current.add(latestBroadcast.id);
    if (seenLogIdsRef.current.size > 160) seenLogIdsRef.current.clear();
    if (quip) {
      showBubble(quip);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obrReady, mode, latestBroadcast?.id, displayAgentId]);

  // 非己方回合观战待机：切打盹姿态，35s 后低频冒泡一次
  useEffect(() => {
    if (spectateTimerRef.current !== null) {
      window.clearTimeout(spectateTimerRef.current);
      spectateTimerRef.current = null;
    }
    if (!obrReady || !isSpectating || mode !== 'standard') return;
    setPose('sleep');
    const key = `spectate:r${combat.round}:${combat.activeIndex}`;
    if (shownKeysRef.current.has(key)) return;
    spectateTimerRef.current = window.setTimeout(() => {
      if (shownKeysRef.current.has(key)) return;
      shownKeysRef.current.add(key);
      saveShownKeys(shownKeysRef.current);
      const meta = CLIPPY_AGENTS[displayAgentId];
      showBubble({
        id: key,
        priority: 3,
        title: `${meta.name} · 观战摸鱼中`,
        body: pickLine(meta.spectateLines, combat.round + combat.activeIndex),
        pose: 'sleep',
        buttons: [
          { label: '查一下当前规则', action: { kind: 'open_dict' } },
          { label: '继续安静待机', action: { kind: 'dismiss' } },
        ],
      });
    }, 35000);
    return () => {
      if (spectateTimerRef.current !== null) {
        window.clearTimeout(spectateTimerRef.current);
        spectateTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obrReady, isSpectating, mode, combat.round, combat.activeIndex, displayAgentId]);

  const openContextDict = () => {
    const items = buildContextDictionary({
      isGm,
      isMyTurn,
      isSpectating,
      combat,
      token: focusToken,
      profile: focusProfile,
      limits,
      nearbyAllies,
      threateningCount,
      pendingPrompt,
      bonziHijackEnabled,
      agentId: displayAgentId,
    });
    const meta = CLIPPY_AGENTS[displayAgentId];
    setMenuOpen(false);
    triggerPose('write');
    setBubble({
      id: `dict:${Date.now()}`,
      priority: 1,
      title: bonziHijackActive
        ? `${meta.name} [精神劫持] · 当前处境速查`
        : `${meta.name} · 您当前需要什么帮助？`,
      body: pickLine(meta.greetLines, Date.now()),
      pose: 'write',
      dictItems: items,
      buttons: [
        { label: '打开底部动作栏', accent: true, action: { kind: 'open_hud' } },
        { label: '收起气泡', action: { kind: 'dismiss' } },
      ],
    });
  };

  const handleOpenPendingPrompt = async () => {
    if (!pendingPrompt) return;
    if (pendingPrompt.type === 'PROMPT_RED_CIRCLE') {
      await openExtensionModal('red_circle', { tokenId: pendingPrompt.targetTokenId });
    } else if (pendingPrompt.type === 'PROMPT_THRESHOLD_50') {
      await openExtensionModal('threshold50', { tokenId: pendingPrompt.targetTokenId });
    } else if (pendingPrompt.type === 'PROMPT_OVERLOAD_100') {
      await openExtensionModal('overload100', {
        tokenId: pendingPrompt.targetTokenId,
        anomalyId: pendingPrompt.anomalyId,
        solidified: pendingPrompt.solidified ? '1' : '0',
      });
    } else if (pendingPrompt.type === 'PROMPT_DYING_CHECK') {
      await openExtensionModal('dying_check', {
        tokenId: pendingPrompt.targetTokenId,
        difficulty: pendingPrompt.difficulty,
        reason: pendingPrompt.reason,
      });
    }
    clearPendingPrompt();
    setBubble(null);
  };

  const handleQuickParis = async (slot: 'standard' | 'move') => {
    if (!focusToken) return;
    const r = rollDiceFormula('1d10');
    const sr = applyStressToToken(focusToken.state, focusProfile, r.total);
    const nextTurn = pushUndoSnapshot(sr.nextToken.turn);
    nextTurn.parisExtraSlotAvailable = slot;
    nextTurn.parisTriggeredThisTurn = true;
    nextTurn.turnRecords = [
      ...(nextTurn.turnRecords ?? []),
      `去巴黎(+1${slot === 'standard' ? '标' : '移'}, 压+${r.total})`,
    ];
    const nextState = { ...sr.nextToken, turn: nextTurn };
    await writeTokenCombat(focusToken.id, () => nextState);
    await syncTokenHud(focusToken.id, nextState, {
      profile: focusProfile,
      combatRound: combat.round,
    });
    const name = focusProfile?.name ?? focusToken.name;
    await broadcastLog(
      'stress',
      `${name} 发动【去巴黎】(+1 ${slot === 'standard' ? '标准' : '移动'}动作)`,
      `压力 +${r.total}（${r.breakdown}），当前 ${nextState.stress}/${nextState.stressMax}；下轮仅剩半速移动`
    );
    await openBottomHudPopover();
    setBubble(null);
  };

  const handleButtonAction = async (btn: ClippyBubbleButton) => {
    const act = btn.action;
    if (act.kind === 'dismiss') {
      setBubble(null);
      return;
    }
    if (act.kind === 'open_dict') {
      openContextDict();
      return;
    }
    if (act.kind === 'open_hud') {
      setBubble(null);
      await openBottomHudPopover();
      return;
    }
    if (act.kind === 'open_pending') {
      await handleOpenPendingPrompt();
      return;
    }
    if (act.kind === 'paris') {
      await handleQuickParis(act.slot);
      return;
    }
    if (act.kind === 'focus_action') {
      setBubble(null);
      await openBottomHudPopover();
      try {
        const myId = await OBR.player.getId();
        await emitCrossIframeEvent({
          type: 'CLIPPY_FOCUS_ACTION',
          actionId: act.actionId,
          senderId: myId,
        });
      } catch {
        // ignore
      }
      return;
    }
    if (act.kind === 'show_detail') {
      triggerPose('write');
      const btns: ClippyBubbleButton[] = [];
      if (act.followActionId) {
        btns.push({
          label: act.followLabel || '前往执行',
          accent: true,
          action: { kind: 'focus_action', actionId: act.followActionId },
        });
      }
      btns.push({ label: '返回列表', action: { kind: 'open_dict' } });
      btns.push({ label: '关闭', action: { kind: 'dismiss' } });
      setBubble({
        id: `detail:${Date.now()}`,
        priority: 1,
        title: act.title,
        body: act.body,
        pose: 'write',
        buttons: btns,
      });
    }
  };

  const handleDictClick = (item: ClippyDictItem) => {
    void handleButtonAction({
      label: item.question,
      action: {
        kind: 'show_detail',
        title: item.question,
        body: item.answer,
        followActionId: item.actionId,
        followLabel: item.actionLabel,
      },
    });
  };

  const pickAgent = (next: ClippyAgentId) => {
    setAgentId(next);
    try {
      localStorage.setItem(KEY_AGENT, next);
    } catch {
      // ignore
    }
    setMenuOpen(false);
    triggerPose('greet');
  };

  const pickMode = (next: ClippyMode) => {
    setMode(next);
    try {
      localStorage.setItem(KEY_MODE, next);
    } catch {
      // ignore
    }
    setMenuOpen(false);
    if (next === 'hidden') {
      setBubble(null);
      void closeClippyPopover();
    } else if (next === 'silent') {
      setBubble(null);
      triggerPose('sleep');
    } else {
      triggerPose('knock');
    }
  };

  const toggleBonziHijack = () => {
    const next = !bonziHijackEnabled;
    setBonziHijackEnabled(next);
    try {
      localStorage.setItem(KEY_BONZI_HIJACK, next ? '1' : '0');
    } catch {
      // ignore
    }
    setMenuOpen(false);
  };

  return (
    <div
      className="clippy-stage"
      onContextMenu={(e) => {
        e.preventDefault();
        setBubble(null);
        setMenuOpen((prev) => !prev);
      }}
    >
      {bubble && (
        <div className={`clippy-bubble ${bonziHijackActive ? 'bonzi-hijack' : ''}`}>
          <div className="clippy-bubble-head">
            <span className="clippy-bubble-title">{bubble.title}</span>
            <button
              type="button"
              className="win98-ctrl-btn"
              onClick={() => setBubble(null)}
              title="收起气泡"
            >
              ×
            </button>
          </div>

          <div className="clippy-bubble-scroll">
            <div className="clippy-bubble-body">{bubble.body}</div>

            {bubble.dictItems && bubble.dictItems.length > 0 && (
              <div className="clippy-dict-list">
                {bubble.dictItems.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="clippy-bullet-btn"
                    onClick={() => handleDictClick(item)}
                  >
                    <span className="clippy-bullet-dot">•</span>
                    <span>{item.question}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {bubble.buttons && bubble.buttons.length > 0 && (
            <div className="clippy-bubble-actions">
              {bubble.buttons.map((b, i) => (
                <button
                  key={i}
                  type="button"
                  className={`btn-xs ${b.danger ? 'danger' : b.accent ? 'accent' : ''}`}
                  onClick={() => void handleButtonAction(b)}
                >
                  {b.label}
                </button>
              ))}
            </div>
          )}
          <div className="clippy-bubble-tail" />
        </div>
      )}

      {menuOpen && (
        <div className="clippy-ctx-menu">
          <div className="clippy-ctx-title">桌面助手设置（右键菜单）</div>
          <div className="clippy-ctx-section">切换助手皮肤：</div>
          <div className="clippy-ctx-grid">
            {(['clippy', 'merlin', 'rover', 'bonzi'] as ClippyAgentId[]).map((id) => (
              <button
                key={id}
                type="button"
                className={`btn-xs ${agentId === id ? 'accent' : ''}`}
                onClick={() => pickAgent(id)}
              >
                {agentId === id ? '✓ ' : ''}
                {CLIPPY_AGENTS[id].name}
              </button>
            ))}
          </div>

          <div className="clippy-ctx-section">提醒模式：</div>
          <div className="clippy-ctx-col">
            <button
              type="button"
              className={`btn-xs ${mode === 'standard' ? 'accent' : ''}`}
              onClick={() => pickMode('standard')}
            >
              {mode === 'standard' ? '✓ ' : ''}标准助手（关键防呆自动提醒）
            </button>
            <button
              type="button"
              className={`btn-xs ${mode === 'silent' ? 'accent' : ''}`}
              onClick={() => pickMode('silent')}
            >
              {mode === 'silent' ? '✓ ' : ''}静音字典（仅左键点击时说话）
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={toggleBonziHijack}
            >
              {bonziHijackEnabled ? '[✓] ' : '[ ] '}100% 异化时 Bonzi 精神劫持彩蛋
            </button>
          </div>

          <div className="clippy-ctx-row">
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                setMenuOpen(false);
                const poses: ClippyPose[] = ['celebrate', 'knock', 'write', 'twist', 'alert'];
                triggerPose(poses[Math.floor(Math.random() * poses.length)]);
              }}
            >
              随机演个动作
            </button>
            <button
              type="button"
              className="btn-xs danger"
              onClick={() => pickMode('hidden')}
            >
              收进回收站
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() => setMenuOpen(false)}
            >
              关闭
            </button>
          </div>
        </div>
      )}

      <div
        className="clippy-mascot-hit"
        title={`${displayMeta.name}（左键查当前规则 / 右键换皮肤与静音）`}
        onClick={() => {
          if (menuOpen) {
            setMenuOpen(false);
            return;
          }
          if (bubble) {
            setBubble(null);
          } else {
            openContextDict();
          }
        }}
      >
        {pendingPrompt && !bubble && <span className="clippy-badge-dot">[!]</span>}
        <ClippySprite
          agentId={displayAgentId}
          pose={pose}
          poseNonce={poseNonce}
          boxWidth={140}
          boxHeight={126}
        />
        <div className="clippy-nameplate">
          {bonziHijackActive ? 'Bonzi[!]' : displayMeta.name}
          {mode === 'silent' ? '·静' : ''}
        </div>
      </div>
    </div>
  );
}
