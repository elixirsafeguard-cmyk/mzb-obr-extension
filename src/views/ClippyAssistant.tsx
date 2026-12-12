import {
  getEffectiveUiScale,
  queryObrViewport,
  refreshUiScaleFromViewport,
  subscribeUiScaleChanges,
} from '../rules/uiScale';
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS, type WeaponProfile } from '../types/metadata';
import { countNearbyHumanAllies, useExtensionStore } from '../store/useExtensionStore';
import { buildTokenGeoList, cellChebyshevDist, doesThreatenCell } from '../geometry/gridMath';
import { deriveTurnLimits, pushUndoSnapshot } from '../rules/actionStateMachine';
import { applyStressToToken } from '../rules/statusRules';
import { rollDiceFormula } from '../rules/diceEngine';
import { playSfx } from '../rules/sfxEngine';
import {
  getAllRegularWeapons,
  getAnimalOwnerCharId,
  getEffectiveHands,
  isItemHeldInHands,
} from '../rules/handEquipment';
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
  buildGuideBubbleMessage,
  CLIPPY_AGENTS,
  evaluateAutoTrigger,
  evaluateRollQuip,
  pickLine,
  shouldIncomingBubbleReplace,
  type ClippyBubbleButton,
  type ClippyBubbleMessage,
  type ClippyDictItem,
} from '../rules/clippyBrain';

type ClippyMode = 'standard' | 'silent' | 'hidden';

const KEY_AGENT = 'mzb_clippy_agent';
const KEY_MODE = 'mzb_clippy_mode';
const KEY_MUTED_TIPS = 'mzb_clippy_muted_tips';
const KEY_SHOWN_SESSION = 'mzb_clippy_shown_keys';
const KEY_GREETED_SESSION = 'mzb_clippy_greeted';

function isFirearmCategory(cat: WeaponProfile['category']): boolean {
  return cat === 'handgun' || cat === 'rifle' || cat === 'shotgun' || cat === 'shotgun_slug';
}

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
    sessionStorage.setItem(KEY_SHOWN_SESSION, JSON.stringify(Array.from(keys).slice(-160)));
  } catch {
    // ignore
  }
}

function readMutedTips(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY_MUTED_TIPS);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveMutedTips(tips: Set<string>): void {
  try {
    localStorage.setItem(KEY_MUTED_TIPS, JSON.stringify(Array.from(tips)));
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
const EXPANDED_W = 232;
const EXPANDED_H = 492;

function readSavedAgent(): ClippyAgentId {
  try {
    const v = localStorage.getItem(KEY_AGENT);
    if (v === 'clippy' || v === 'merlin' || v === 'rover') return v;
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


const ORB_GRID = [
  '..ooooo..',
  '.oLLMMMo.',
  'oLHHLLMMo',
  'oLHLLMMDo',
  'oLLMMMDDd',
  'oLMMMDDDd',
  'oMMMDDDDd',
  '.oDDDDdd.',
  '..ddddd..',
];

const ORB_PALETTES: Record<'blue' | 'red' | 'purple', Record<string, string>> = {
  blue: {
    o: '#4868a8',
    H: '#e8f6ff',
    L: '#6ea6e8',
    M: '#2d62b8',
    D: '#1a3f8c',
    d: '#102458',
  },
  red: {
    o: '#9e3c3c',
    H: '#ffecec',
    L: '#f07878',
    M: '#c92e2e',
    D: '#8f1919',
    d: '#520c0c',
  },
  purple: {
    o: '#6a44a2',
    H: '#f8f0ff',
    L: '#b884f0',
    M: '#7a34c2',
    D: '#521b82',
    d: '#320c54',
  },
};

function Office97BulletDot({ variant = 'blue' }: { variant?: 'blue' | 'red' | 'purple' }) {
  const pal = ORB_PALETTES[variant];
  const rects: ReactElement[] = [];
  for (let y = 0; y < ORB_GRID.length; y += 1) {
    const row = ORB_GRID[y];
    for (let x = 0; x < row.length; x += 1) {
      const ch = row[x];
      const fill = pal[ch];
      if (fill) {
        rects.push(<rect key={`${x}_${y}`} x={x} y={y} width={1} height={1} fill={fill} />);
      }
    }
  }
  return (
    <svg
      className="clippy-o97-dot-svg"
      width={9}
      height={9}
      viewBox="0 0 9 9"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rects}
    </svg>
  );
}

const TAIL_GRID = [
  'KFFFFFFFFFFK',
  '.KFFFFFFFFFK',
  '..KFFFFFFFFK',
  '..KFFFFFFFFK',
  '...KFFFFFFFK',
  '....KFFFFFFK',
  '.....KFFFFFK',
  '......KFFFFK',
  '.......KFFFK',
  '........KFFK',
  '.........KFK',
  '..........KK',
  '...........K',
];

function Office97Tail() {
  const border = '#000000';
  const fill = '#ffffcc';
  const rects: ReactElement[] = [];
  for (let y = 0; y < TAIL_GRID.length; y += 1) {
    const row = TAIL_GRID[y];
    for (let x = 0; x < row.length; x += 1) {
      const ch = row[x];
      if (ch === 'K') {
        rects.push(<rect key={`${x}_${y}`} x={x} y={y} width={1} height={1} fill={border} />);
      } else if (ch === 'F') {
        rects.push(<rect key={`${x}_${y}`} x={x} y={y} width={1} height={1} fill={fill} />);
      }
    }
  }
  return (
    <svg
      className="clippy-o97-tail-svg"
      width={12}
      height={13}
      viewBox="0 0 12 13"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rects}
    </svg>
  );
}

export function ClippyAssistant() {
  const [uiScale, setUiScale] = useState<number>(() => getEffectiveUiScale());
  useEffect(() => {
    const unsub = subscribeUiScaleChanges((s) => setUiScale(s));
    if (OBR.isAvailable) {
      OBR.onReady(() => {
        void refreshUiScaleFromViewport().then((s) => setUiScale(s));
      });
    }
    return unsub;
  }, []);

  const {
    obrReady,
    playerRole,
    simulatePcView,
    claimedCharIds,
    selection,
    roster,
    combat,
    sceneTokens,
    sceneDroppedWeapons,
    gridDpi,
    latestBroadcast,
    pendingPrompt,
    initObrListeners,
    clearPendingPrompt,
  } = useExtensionStore();

  const [agentId, setAgentId] = useState<ClippyAgentId>(readSavedAgent);
  const [mode, setMode] = useState<ClippyMode>(readSavedMode);
  const [mutedTips, setMutedTips] = useState<Set<string>>(readMutedTips);
  const [dontShowChecked, setDontShowChecked] = useState<boolean>(false);
  const [bubble, setBubble] = useState<ClippyBubbleMessage | null>(null);

  // P0 强制结算提示在其他端/本端完成后，立即自动收起 Clippy 气泡
  useEffect(() => {
    if (!bubble || !bubble.id.startsWith('p0:')) return;
    const expectedId = pendingPrompt ? `p0:${pendingPrompt.type}:${pendingPrompt.targetTokenId}` : null;
    if (bubble.id !== expectedId) {
      setBubble(null);
    }
  }, [bubble, pendingPrompt]);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [pose, setPose] = useState<ClippyPose>(readInitialPose);
  const [poseNonce, setPoseNonce] = useState<number>(0);

  const shownKeysRef = useRef<Set<string>>(readShownKeys());
  const seenLogIdsRef = useRef<Set<string>>(new Set());
  const spectateTimerRef = useRef<number | null>(null);
  const lastSizeRef = useRef<string>('');
  const bubbleScrollRef = useRef<HTMLDivElement | null>(null);

  const isGm = playerRole === 'GM' && !simulatePcView;

  // 每次切换气泡或跳转二级关联专题时自动回顶，避免继承上一页底部 scrollTop
  useEffect(() => {
    if (bubbleScrollRef.current) {
      bubbleScrollRef.current.scrollTop = 0;
    }
  }, [bubble?.id]);

  // 从「预览PC」切回 KP 时，自动关闭 PC 观战气泡
  useEffect(() => {
    if (isGm && bubble?.id.startsWith('spectate:')) {
      setBubble(null);
    }
  }, [isGm, bubble?.id]);

  // 真实挂载状态同步给控制台顶栏按钮，避免刷新后按钮显示「隐藏助手」但屏幕无助手
  useEffect(() => {
    try {
      localStorage.setItem('mzb_clippy_alive', '1');
    } catch {
      // ignore
    }
    const onUnload = () => {
      try {
        localStorage.removeItem('mzb_clippy_alive');
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      onUnload();
    };
  }, []);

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

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === KEY_AGENT) setAgentId(readSavedAgent());
      if (ev.key === KEY_MODE) setMode(readSavedMode());
      if (ev.key === KEY_MUTED_TIPS) setMutedTips(readMutedTips());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    setDontShowChecked(false);
  }, [bubble?.id]);

  const isExpanded = Boolean(bubble || menuOpen);
  useEffect(() => {
    if (!obrReady) return;
    const w = menuOpen ? 296 : bubble ? EXPANDED_W : COMPACT_W;
    const h = isExpanded ? EXPANDED_H : COMPACT_H;
    try {
      sessionStorage.setItem('mzb_clippy_desired_size', JSON.stringify({ w, h }));
    } catch {
      // ignore
    }
    const sig = `${w}x${h}`;
    const scaledSig = `${sig}@${uiScale}`;
    if (scaledSig === lastSizeRef.current) return;
    lastSizeRef.current = scaledSig;
    void (async () => {
      const { vw, vh } = await queryObrViewport();
      const nextW = Math.min(Math.round(w * uiScale), Math.max(110, Math.floor(vw - 20)));
      const nextH = Math.min(Math.round(h * uiScale), Math.max(110, Math.floor(vh - 20)));
      await Promise.all([
        OBR.popover.setWidth(POPOVER_IDS.CLIPPY_ASSISTANT, nextW),
        OBR.popover.setHeight(POPOVER_IDS.CLIPPY_ASSISTANT, nextH),
      ]).catch(() => {});
    })();
  }, [obrReady, isExpanded, menuOpen, bubble, uiScale]);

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

  const canOpenHud = isGm || isMyTurn || Boolean(myBoundToken);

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

  // 聚合站位态势：威胁数、1格内急需急救/安抚队友、脚边掉落物、闲置宠物、持械故障
  const battlefieldSignals = useMemo(() => {
    if (!focusToken) {
      return {
        threateningCount: 0,
        nearbyInjuredAlly: undefined as { id: string; name: string; bleeding: boolean; dying: boolean } | undefined,
        nearbyStressedAlly: undefined as { id: string; name: string; overloaded: boolean } | undefined,
        nearbyDroppedWeapon: undefined as { name: string; distGrids: number } | undefined,
        idleOwnedPets: [] as string[],
        holdingFirearm: false,
        emptyHands: false,
        jammedWeaponName: undefined as string | undefined,
        emptyWeaponName: undefined as string | undefined,
        droppedOwnWeaponName: undefined as string | undefined,
      };
    }

    const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = geos.find((g) => g.id === focusToken.id);
    let threateningCount = 0;
    let nearbyInjuredAlly: { id: string; name: string; bleeding: boolean; dying: boolean } | undefined;
    let nearbyStressedAlly: { id: string; name: string; overloaded: boolean } | undefined;

    if (selfGeo) {
      for (const other of geos) {
        if (other.id === selfGeo.id) continue;
        const tok = sceneTokens[other.id];
        if (!tok) continue;
        const otherProf = roster.characters[tok.state.charId];
        const otherName = tok.state.customName ?? otherProf?.name ?? tok.name;

        if (other.faction !== selfGeo.faction) {
          if (tok.state.hp <= 0) continue;
          const incapacitated = tok.state.statuses.some(
            (st) =>
              st.id === 'dying' ||
              st.id === 'helpless' ||
              st.id === 'paralyzed' ||
              st.id === 'dazed'
          );
          if (!incapacitated && !tok.state.turn.flatFooted.reactionExhausted) {
            if (selfGeo.cells.some((c) => doesThreatenCell(other, c))) {
              threateningCount += 1;
            }
          }
        } else {
          let minD = Infinity;
          for (const c1 of selfGeo.cells) {
            for (const c2 of other.cells) {
              const d = cellChebyshevDist(c1, c2);
              if (d < minD) minD = d;
            }
          }
          if (minD <= 1) {
            const bleeding = tok.state.statuses.some(
              (s) => s.id === 'bleeding' || s.id === 'arterial_bleeding'
            );
            const dying = tok.state.hp <= 0 || tok.state.statuses.some((s) => s.id === 'dying');
            if ((dying || bleeding) && !nearbyInjuredAlly) {
              nearbyInjuredAlly = { id: tok.id, name: otherName, bleeding, dying };
            }
            if (otherProf?.kind !== 'animal') {
              const overloaded = Boolean(tok.state.anomalyId && !tok.state.madnessCalmed);
              const highStress = tok.state.stress >= Math.ceil(tok.state.stressMax * 0.65);
              if ((overloaded || highStress) && !nearbyStressedAlly) {
                nearbyStressedAlly = { id: tok.id, name: otherName, overloaded };
              }
            }
          }
        }
      }
    }

    // 1格内地图掉落武器
    const safeDpi = Math.max(10, gridDpi);
    let nearbyDroppedWeapon: { name: string; distGrids: number } | undefined;
    for (const drop of Object.values(sceneDroppedWeapons)) {
      const dx = Math.abs(focusToken.position.x - drop.position.x) / safeDpi;
      const dy = Math.abs(focusToken.position.y - drop.position.y) / safeDpi;
      const dist = Math.max(dx, dy);
      if (dist <= 1.45) {
        nearbyDroppedWeapon = { name: drop.name, distGrids: Math.round(dist) };
        break;
      }
    }

    // 属于当前角色的闲置宠物（按 charId 去重，避免同场景备用地图的同名宠物重复提示）
    const idleOwnedPetMap = new Map<string, string>();
    if (focusProfile?.kind !== 'animal') {
      for (const t of Object.values(sceneTokens)) {
        if (t.state.hp <= 0) continue;
        const p = roster.characters[t.state.charId];
        if (p?.kind === 'animal' && getAnimalOwnerCharId(p) === focusToken.state.charId) {
          if (!t.state.animalOrder?.active && !idleOwnedPetMap.has(t.state.charId)) {
            idleOwnedPetMap.set(t.state.charId, t.state.customName ?? p.name ?? t.name);
          }
        }
      }
    }
    const idleOwnedPets = Array.from(idleOwnedPetMap.values());

    // 持械与枪械故障检测（仅对人类调查员 PC 提示空手，绝不对怪物/活化静物误报「两手空空」）
    const allWeapons = getAllRegularWeapons(focusToken.state, focusProfile);
    const hands = getEffectiveHands(focusToken.state, focusProfile);
    const hasUsableRegular = allWeapons.some((w) => {
      if (w.category === 'unarmed' || /徒手|撕咬/.test(w.name)) return false;
      const ws = focusToken.state.weaponStates[w.id];
      return !ws?.dropped && !ws?.thrown;
    });
    const hasTemp = (focusToken.state.tempWeapons ?? []).length > 0;
    const emptyHands = Boolean(
      focusToken.state.faction === 'pc' &&
        focusProfile?.kind !== 'animal' &&
        focusProfile?.kind !== 'npc' &&
        focusToken.state.equippedHands?.initialized &&
        !hands.left &&
        !hands.right &&
        (hasUsableRegular || hasTemp)
    );

    let holdingFirearm = false;
    let jammedWeaponName: string | undefined;
    let emptyWeaponName: string | undefined;
    let droppedOwnWeaponName: string | undefined;

    for (const w of allWeapons) {
      const ws = focusToken.state.weaponStates[w.id];
      if ((ws?.dropped || ws?.thrown) && !droppedOwnWeaponName) {
        droppedOwnWeaponName = w.name;
      }
      const held = isItemHeldInHands(w.id, focusToken.state, focusProfile);
      if (isFirearmCategory(w.category) && held && !ws?.dropped && !ws?.thrown) {
        holdingFirearm = true;
      }
      if (ws?.jammed && !ws?.dropped && !jammedWeaponName) {
        jammedWeaponName = w.name;
      }
      if (typeof w.maxAmmo === 'number' && !ws?.dropped && !ws?.thrown) {
        const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
        if (ammo <= 0 && (held || !emptyWeaponName)) {
          emptyWeaponName = w.name;
        }
      }
    }

    return {
      threateningCount,
      nearbyInjuredAlly,
      nearbyStressedAlly,
      nearbyDroppedWeapon,
      idleOwnedPets,
      holdingFirearm,
      emptyHands,
      jammedWeaponName,
      emptyWeaponName,
      droppedOwnWeaponName,
    };
  }, [focusToken, focusProfile, sceneTokens, sceneDroppedWeapons, roster, gridDpi]);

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

  const displayAgentId: ClippyAgentId = agentId;
  const displayMeta = CLIPPY_AGENTS[displayAgentId];

  const triggerPose = (nextPose: ClippyPose) => {
    setPose(nextPose);
    setPoseNonce((n) => n + 1);
  };

  const showBubble = (msg: ClippyBubbleMessage) => {
    setBubble((prev) => {
      if (!shouldIncomingBubbleReplace(prev, msg)) return prev;
      setMenuOpen(false);
      triggerPose(msg.pose);
      void playSfx('clippy_pop');
      return msg;
    });
  };

  const commitMuteIfChecked = () => {
    if (!dontShowChecked || !bubble?.tipCategory) return;
    const cat = bubble.tipCategory;
    setMutedTips((prev) => {
      if (prev.has(cat)) return prev;
      const next = new Set(prev);
      next.add(cat);
      saveMutedTips(next);
      return next;
    });
  };

  const statusSig = (focusToken?.state.statuses ?? []).map((s) => s.id).sort().join(',');
  const handsSig = `${focusToken?.state.equippedHands?.initialized ? '1' : '0'}:${focusToken?.state.equippedHands?.left ?? ''}:${focusToken?.state.equippedHands?.right ?? ''}`;

  // 自动评估 P0 / P1 / P2 规则提醒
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
        threateningCount: battlefieldSignals.threateningCount,
        pendingPrompt,
        agentId,
        nearbyInjuredAlly: battlefieldSignals.nearbyInjuredAlly,
        nearbyStressedAlly: battlefieldSignals.nearbyStressedAlly,
        nearbyDroppedWeapon: battlefieldSignals.nearbyDroppedWeapon,
        idleOwnedPets: battlefieldSignals.idleOwnedPets,
        holdingFirearm: battlefieldSignals.holdingFirearm,
        emptyHands: battlefieldSignals.emptyHands,
        jammedWeaponName: battlefieldSignals.jammedWeaponName,
        emptyWeaponName: battlefieldSignals.emptyWeaponName,
        droppedOwnWeaponName: battlefieldSignals.droppedOwnWeaponName,
      },
      shownKeysRef.current,
      mutedTips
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
    statusSig,
    handsSig,
    battlefieldSignals.threateningCount,
    battlefieldSignals.nearbyInjuredAlly?.id,
    battlefieldSignals.nearbyStressedAlly?.id,
    battlefieldSignals.nearbyDroppedWeapon?.name,
    battlefieldSignals.idleOwnedPets.length,
    battlefieldSignals.holdingFirearm,
    battlefieldSignals.emptyHands,
    battlefieldSignals.jammedWeaponName,
    battlefieldSignals.emptyWeaponName,
    nearbyAllies,
    pendingPrompt,
    mutedTips,
  ]);

  // 切回合或切换焦点角色时，立即清理非深度阅读中的过期自动气泡（防止滞留上一回合/上一名 PC 的建议）
  useEffect(() => {
    setBubble((prev) => {
      if (!prev) return prev;
      if (prev.tipCategory === 'deep_guide' || prev.tipCategory === 'dict') return prev;
      return null;
    });
  }, [combat.round, combat.activeIndex, focusToken?.id]);

  // 监听大成功 / 大失败 / 倒地 / 掩体破损战报（P3）
  useEffect(() => {
    if (!obrReady || mode !== 'standard' || !latestBroadcast) return;
    const quip = evaluateRollQuip(latestBroadcast, displayAgentId, seenLogIdsRef.current, mutedTips);
    seenLogIdsRef.current.add(latestBroadcast.id);
    if (seenLogIdsRef.current.size > 160) seenLogIdsRef.current.clear();
    if (quip) {
      showBubble(quip);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obrReady, mode, latestBroadcast?.id, displayAgentId, mutedTips]);

  // 非己方回合观战待机：切打盹姿态，35s 后低频冒泡一次
  useEffect(() => {
    if (spectateTimerRef.current !== null) {
      window.clearTimeout(spectateTimerRef.current);
      spectateTimerRef.current = null;
    }
    if (!obrReady || !isSpectating || mode !== 'standard' || mutedTips.has('spectate_idle')) return;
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
        title: `${meta.name} · 观战待机`,
        body: pickLine(meta.spectateLines, combat.round + combat.activeIndex),
        ruleNote: '提示：轮到你时动作栏会自动展开；期间可随时左键点我查阅规则，或右键隐藏/静音。',
        questionLine: '需要帮助吗？',
        tipCategory: 'spectate_idle',
        pose: 'sleep',
        buttons: [
          { label: '查阅当前处境规则速查', action: { kind: 'open_dict' } },
          { label: '继续安静等待轮次', action: { kind: 'dismiss' } },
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
  }, [obrReady, isSpectating, mode, combat.round, combat.activeIndex, displayAgentId, mutedTips]);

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
      threateningCount: battlefieldSignals.threateningCount,
      pendingPrompt,
      agentId: displayAgentId,
      nearbyInjuredAlly: battlefieldSignals.nearbyInjuredAlly,
      nearbyStressedAlly: battlefieldSignals.nearbyStressedAlly,
      nearbyDroppedWeapon: battlefieldSignals.nearbyDroppedWeapon,
      idleOwnedPets: battlefieldSignals.idleOwnedPets,
      holdingFirearm: battlefieldSignals.holdingFirearm,
      emptyHands: battlefieldSignals.emptyHands,
      jammedWeaponName: battlefieldSignals.jammedWeaponName,
      emptyWeaponName: battlefieldSignals.emptyWeaponName,
      droppedOwnWeaponName: battlefieldSignals.droppedOwnWeaponName,
    });
    const meta = CLIPPY_AGENTS[displayAgentId];
    setMenuOpen(false);
    triggerPose('write');
    setBubble({
      id: `dict:${Date.now()}`,
      priority: 1,
      title: `${meta.name} · 规则速查`,
      body: pickLine(meta.greetLines, Date.now()),
      questionLine: '请选择想深入查阅的规则主题：',
      pose: 'write',
      dictItems: items,
      userInitiated: true,
      buttons: [
        ...(canOpenHud
          ? [
              {
                label: isGm || isMyTurn ? '打开底部战术动作栏' : '打开回合外动作栏（反应 / 自由 / 物品）',
                accent: true,
                action: { kind: 'open_hud' as const },
              },
            ]
          : []),
        { label: '不用了，我直接操作', action: { kind: 'dismiss' } },
      ],
    });
  };

  const handleOpenPendingPrompt = async () => {
    if (!pendingPrompt) return;
    if (pendingPrompt.type === 'PROMPT_RED_CIRCLE') {
      await openExtensionModal('red_circle', { tokenId: pendingPrompt.targetTokenId, ...(pendingPrompt.lockerTokenId ? { lockerTokenId: pendingPrompt.lockerTokenId } : {}), ...(pendingPrompt.lockNonce ? { lockNonce: pendingPrompt.lockNonce } : {}) });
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
    const name = focusToken.state.customName ?? focusProfile?.name ?? focusToken.name;
    await broadcastLog(
      'stress',
      `${name} 发动【去巴黎】(+1 ${slot === 'standard' ? '标准' : '移动'}动作)`,
      `压力 +${r.total}（${r.breakdown}），当前 ${nextState.stress}/${nextState.stressMax}；下轮仅剩半速移动`
    );
    await openBottomHudPopover();
    setBubble(null);
  };

  const handleButtonAction = async (btn: ClippyBubbleButton) => {
    commitMuteIfChecked();
    const act = btn.action;
    if (act.kind === 'dismiss') {
      setBubble(null);
      return;
    }
    if (act.kind === 'open_dict') {
      openContextDict();
      return;
    }
    if (act.kind === 'open_guide') {
      setMenuOpen(false);
      triggerPose('write');
      setBubble(buildGuideBubbleMessage(act.guideId, displayAgentId));
      return;
    }
    if (act.kind === 'open_hud') {
      setBubble(null);
      if (canOpenHud) {
        await openBottomHudPopover();
      }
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
      if (act.guideId) {
        setMenuOpen(false);
        triggerPose('write');
        setBubble(buildGuideBubbleMessage(act.guideId, displayAgentId));
        return;
      }
      triggerPose('write');
      const btns: ClippyBubbleButton[] = [];
      if (act.followActionId) {
        btns.push({
          label: act.followLabel || '前往执行该动作',
          accent: true,
          action: { kind: 'focus_action', actionId: act.followActionId },
        });
      }
      btns.push({ label: '返回规则主题列表', action: { kind: 'open_dict' } });
      btns.push({ label: '关闭帮助气泡', action: { kind: 'dismiss' } });
      setBubble({
        id: `detail:${Date.now()}`,
        priority: 1,
        title: act.title,
        body: '规则详解与操作建议如下：',
        ruleNote: act.body,
        questionLine: '接下来要怎么做？',
        pose: 'write',
        buttons: btns,
        userInitiated: true,
      });
    }
  };

  const handleDictClick = (item: ClippyDictItem) => {
    void handleButtonAction({
      label: item.question,
      action: item.guideId
        ? { kind: 'open_guide', guideId: item.guideId }
        : {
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

  const resetMutedTips = () => {
    const empty = new Set<string>();
    setMutedTips(empty);
    saveMutedTips(empty);
    shownKeysRef.current.clear();
    saveShownKeys(shownKeysRef.current);
    setMenuOpen(false);
    triggerPose('greet');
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
        <div className="clippy-bubble clippy-o97">
          <div className="clippy-bubble-scroll" ref={bubbleScrollRef}>
            <div className="clippy-o97-lead">{bubble.body}</div>

            {bubble.ruleNote && (
              <div className="clippy-o97-rule">{bubble.ruleNote}</div>
            )}

            <div className="clippy-o97-question">
              {bubble.questionLine ?? '需要帮助吗？'}
            </div>

            <div className="clippy-o97-options">
              {bubble.dictItems &&
                bubble.dictItems.map((item, idx) => (
                  <button
                    key={`d_${idx}`}
                    type="button"
                    className="clippy-o97-option"
                    onClick={() => handleDictClick(item)}
                  >
                    <Office97BulletDot variant="blue" />
                    <span>{item.question}</span>
                  </button>
                ))}

              {bubble.buttons &&
                bubble.buttons.map((b, i) => (
                  <button
                    key={`b_${i}`}
                    type="button"
                    className={`clippy-o97-option ${b.danger ? 'is-danger' : ''}`}
                    onClick={() => void handleButtonAction(b)}
                  >
                    <Office97BulletDot variant={b.danger ? 'red' : 'blue'} />
                    <span>{b.label}</span>
                  </button>
                ))}
            </div>

            {bubble.tipCategory && (
              <label className="clippy-o97-check">
                <input
                  type="checkbox"
                  checked={dontShowChecked}
                  onChange={(e) => setDontShowChecked(e.target.checked)}
                />
                <span>不再提示此类建议</span>
              </label>
            )}
          </div>

          <Office97Tail />
        </div>
      )}

      {menuOpen && (
        <div className="clippy-ctx-menu">
          <div className="clippy-ctx-title">桌面助手设置（右键菜单）</div>
          <div className="clippy-ctx-section">切换助手皮肤：</div>
          <div className="clippy-ctx-grid">
            {(['clippy', 'merlin', 'rover'] as ClippyAgentId[]).map((id) => (
              <button
                key={id}
                type="button"
                className={`btn-xs ${agentId === id ? 'accent' : ''}`}
                onClick={() => pickAgent(id)}
              >
                {agentId === id ? '[当前] ' : ''}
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
              {mode === 'standard' ? '[当前] ' : ''}标准（实时规则提醒）
            </button>
            <button
              type="button"
              className={`btn-xs ${mode === 'silent' ? 'accent' : ''}`}
              onClick={() => pickMode('silent')}
            >
              {mode === 'silent' ? '[当前] ' : ''}静音（仅左键主动查规则）
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={resetMutedTips}
            >
              恢复全部已屏蔽提示 ({mutedTips.size})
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
            {isGm && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                setMenuOpen(false);
                void openExtensionModal('sfx_studio', {});
              }}
            >
              音效台
            </button>
            )}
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
        title={`${displayMeta.name}（左键查当前规则 / 右键换皮肤与管理提示）`}
        onClick={() => {
          if (menuOpen) {
            setMenuOpen(false);
            return;
          }
          if (bubble) {
            commitMuteIfChecked();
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
          boxWidth={132}
          boxHeight={104}
        />
        <div className="clippy-nameplate">
          {displayMeta.name}
          {mode === 'silent' ? '·静' : ''}
        </div>
      </div>
    </div>
  );
}
