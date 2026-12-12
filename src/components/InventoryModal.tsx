import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useMemo, useRef, useState } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type CharacterProfile,
  type DroppedWeaponMetadata,
  type InventoryCategory,
  type InventoryItem,
  type InventoryLocation,
  type RoomRosterMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import {
  QUICK_ITEM_PRESETS,
  computeReloadWithReserve,
  dedupeInventoryAgainstWeapons,
  formatLightSpecShort,
  getEffectiveReserveAmmo,
  inferInventoryCategoryAndLight,
  makeInventoryId,
  parseBatchInventoryText,
  parseItemNameAndQty,
} from '../rules/inventoryRules';
import { parseXlsxCharacterCard } from '../rules/xlsxCardParser';
import { computeEdgeGridDistance } from '../rules/aggroRules';
import { extractRoomRoster, writeTokenCombat } from '../obr/storage';
import {
  transferInventoryItemBetweenChars,
  updateCharacterInRoomRoster,
} from '../obr/inventorySync';
import { spawnDroppedWeaponToken } from '../obr/droppedWeapons';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog } from '../obr/broadcast';
import { recordAggroEvent } from '../obr/aggroTracker';
import {
  applyLightCostToTurn,
  computeEffectiveEquipment,
  findEmptyHandSlot,
  getItemEquipSlot,
  planLightActivation,
} from '../rules/equipmentRules';
import {
  equipItemToHand,
  formatHandsSummary,
  getEffectiveHands,
  unequipItemFromHands,
} from '../rules/handEquipment';
import { deriveTurnLimits } from '../rules/actionStateMachine';
import { addOrRefreshStatus, removeStatus } from '../rules/statusRules';
import { extinguishFireAndSpawnSteam } from '../obr/fireExtinguish';
import { evaluateSelfNvgOverload } from '../geometry/lightingCalc';
import { syncOwnerLightOverlays } from '../obr/lightOverlayRenderer';
import {
  COMPASS_DIRECTIONS,
  computeAimAngleDeg,
  formatCompassDirection,
} from '../geometry/inventoryLights';
import { evaluateTargetActionReach } from '../geometry/floorDistance';
import { evaluateWeaponRange } from '../rules/weaponCatalog';

interface LiveTokenInfo {
  id: string;
  name: string;
  position: { x: number; y: number };
  rotation?: number;
  state: TokenCombatMetadata;
}

interface LiveDroppedItem {
  id: string;
  position: { x: number; y: number };
  rotation?: number;
  meta: DroppedWeaponMetadata;
}

interface Props {
  tokenId?: string;
}

type InvFilter = 'all' | 'quick' | 'light' | 'armor' | 'carried' | 'backpack';

const CAT_LABELS: Record<InventoryCategory, string> = {
  light: '光源',
  armor: '防具',
  tactical: '战术',
  key: '关键',
  personal: '随身',
};

export function InventoryModal({ tokenId = '' }: Props) {
  const {
    playerRole,
    simulatePcView,
    claimedCharIds,
    roster,
    combat,
    sceneTokens,
    sceneDroppedWeapons,
    sceneEnv,
    gridDpi,
  } = useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const [fallbackTokens, setFallbackTokens] = useState<Record<string, LiveTokenInfo>>({});
  const [fallbackRoster, setFallbackRoster] = useState<RoomRosterMetadata>(roster);
  const [fallbackDrops, setFallbackDrops] = useState<Record<string, LiveDroppedItem>>({});
  const [fallbackDpi, setFallbackDpi] = useState<number>(gridDpi || 150);
  const [loadingLive, setLoadingLive] = useState(true);
  const [filter, setFilter] = useState<InvFilter>('all');
  const [handoverItemId, setHandoverItemId] = useState<string | null>(null);
  const [aimLightItemId, setAimLightItemId] = useState<string | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [newName, setNewName] = useState('');
  const [newQty, setNewQty] = useState(1);
  const [newLoc, setNewLoc] = useState<InventoryLocation>('carried');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const xlsxInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadNow = async () => {
      try {
        await new Promise<void>((resolve) => {
          if (OBR.isReady) resolve();
          else OBR.onReady(() => resolve());
        });
        const ready = await OBR.scene.isReady();
        if (!ready || cancelled) {
          setLoadingLive(false);
          return;
        }
        const [roomMeta, items, dpi] = await Promise.all([
          OBR.room.getMetadata(),
          OBR.scene.items.getItems(
            (it: Item) => it.layer === 'CHARACTER' || it.layer === 'PROP'
          ),
          OBR.scene.grid.getDpi().catch(() => 150),
        ]);
        if (cancelled) return;
        const tMap: Record<string, LiveTokenInfo> = {};
        const dMap: Record<string, LiveDroppedItem> = {};
        for (const it of items) {
          const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
          if (st && st.version === 1) {
            tMap[it.id] = {
              id: it.id,
              name: it.name || it.id.slice(0, 6),
              position: it.position,
              rotation: it.rotation ?? 0,
              state: st,
            };
          }
          const dm = it.metadata[META_KEYS.DROPPED_WEAPON] as DroppedWeaponMetadata | undefined;
          if (dm && dm.version === 1) {
            dMap[it.id] = { id: it.id, position: it.position, rotation: it.rotation ?? 0, meta: dm };
          }
        }
        setFallbackTokens(tMap);
        setFallbackDrops(dMap);
        setFallbackRoster(extractRoomRoster(roomMeta));
        setFallbackDpi(dpi || 150);
      } finally {
        if (!cancelled) setLoadingLive(false);
      }
    };
    void loadNow();
    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveRoster =
    Object.keys(roster.characters).length > 0 ? roster : fallbackRoster;
  const effectiveDpi = gridDpi > 10 ? gridDpi : fallbackDpi;

  const effectiveTokens = useMemo(() => {
    const merged: Record<string, LiveTokenInfo> = { ...fallbackTokens };
    for (const [id, t] of Object.entries(sceneTokens)) {
      merged[id] = { id: t.id, name: t.name, position: t.position, rotation: t.rotation ?? 0, state: t.state };
    }
    return merged;
  }, [fallbackTokens, sceneTokens]);

  const effectiveDrops = useMemo(() => {
    const merged: Record<string, LiveDroppedItem> = { ...fallbackDrops };
    for (const [id, d] of Object.entries(sceneDroppedWeapons)) {
      merged[id] = { id: d.id, position: d.position, rotation: d.rotation ?? 0, meta: d.meta };
    }
    return merged;
  }, [fallbackDrops, sceneDroppedWeapons]);

  const token = tokenId ? effectiveTokens[tokenId] : undefined;
  const profile: CharacterProfile | undefined = token
    ? effectiveRoster.characters[token.state.charId]
    : undefined;
  const displayName = token?.state.customName ?? profile?.name ?? token?.name ?? '角色';
  const canEdit = Boolean(
    profile && (isGm || claimedCharIds.includes(profile.id))
  );

  const inventory = useMemo(() => profile?.inventory ?? [], [profile?.inventory]);
  const firearms = useMemo(
    () => (profile?.weapons ?? []).filter((w) => typeof w.maxAmmo === 'number' && w.maxAmmo > 0),
    [profile?.weapons]
  );

  const filteredItems = useMemo(() => {
    return inventory.filter((it) => {
      if (filter === 'quick') return Boolean(it.quickCombat || it.category === 'light');
      if (filter === 'light') return it.category === 'light';
      if (filter === 'armor') return it.category === 'armor' || typeof it.armorValue === 'number';
      if (filter === 'carried') return it.location === 'carried';
      if (filter === 'backpack') return it.location === 'backpack';
      return true;
    });
  }, [inventory, filter]);

  const equipSummary = useMemo(
    () => computeEffectiveEquipment(profile, token?.state),
    [profile, token?.state]
  );

  const handsNow = useMemo(
    () => (token ? getEffectiveHands(token.state, profile) : { left: null, right: null }),
    [token, profile]
  );

  const activeTurnTokenId = combat.active ? combat.entries[combat.activeIndex]?.tokenId : undefined;
  const isOffTurn = Boolean(combat.active && token && activeTurnTokenId !== token.id);

  const selfNvgOverload = useMemo(() => {
    if (!token || !profile) return { hasActiveNvg: false, overloaded: false };
    return evaluateSelfNvgOverload(
      { position: token.position, profile },
      combat.ambientLight,
      sceneEnv.lights,
      sceneEnv.walls,
      effectiveDpi
    );
  }, [token, profile, combat.ambientLight, sceneEnv.lights, sceneEnv.walls, effectiveDpi]);

  const allyRecipients = useMemo(() => {
    if (!token) return [];
    const maxThrowRange = evaluateWeaponRange(null, null, {
      attackerStr: profile?.stats.str,
      isThrow: true,
      hasGrenadier: Boolean(profile?.feats.includes('grenadier')),
    }).maxRangeGrids;
    const list: Array<{
      tokenId: string;
      charId: string;
      name: string;
      dist: number;
      isAdjacent: boolean;
      canHandover: boolean;
      tagText: string;
    }> = [];
    for (const other of Object.values(effectiveTokens)) {
      if (other.id === token.id || other.state.faction !== 'pc') continue;
      if ((other.state.extraBadges ?? []).includes('dead')) continue;
      const op = effectiveRoster.characters[other.state.charId];
      if (!op) continue;
      const adjReach = evaluateTargetActionReach({
        mode: 'melee',
        maxRangeGrids: 1,
        attackerPos: token.position,
        targetPos: other.position,
        dpi: effectiveDpi,
        attackerSizeGrids: profile?.sizeGrids ?? 1,
        targetSizeGrids: op.sizeGrids ?? 1,
        floorZones: sceneEnv.floorZones,
        floorLinks: sceneEnv.floorLinks,
        walls: sceneEnv.walls,
      });
      const throwReach = evaluateTargetActionReach({
        mode: 'ranged',
        maxRangeGrids: maxThrowRange,
        attackerPos: token.position,
        targetPos: other.position,
        dpi: effectiveDpi,
        attackerSizeGrids: profile?.sizeGrids ?? 1,
        targetSizeGrids: op.sizeGrids ?? 1,
        floorZones: sceneEnv.floorZones,
        floorLinks: sceneEnv.floorLinks,
        walls: sceneEnv.walls,
      });
      const canHandover = adjReach.reachable || throwReach.reachable;
      list.push({
        tokenId: other.id,
        charId: op.id,
        name: other.state.customName ?? op.name ?? other.name,
        dist: adjReach.reachable ? adjReach.distanceGrids : throwReach.distanceGrids,
        isAdjacent: adjReach.reachable,
        canHandover,
        tagText: throwReach.tagText,
      });
    }
    return list.sort((a, b) => {
      if (a.canHandover !== b.canHandover) return a.canHandover ? -1 : 1;
      return a.dist - b.dist;
    });
  }, [
    token,
    effectiveTokens,
    effectiveRoster.characters,
    profile?.sizeGrids,
    profile?.stats.str,
    profile?.feats,
    effectiveDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
  ]);

  const aimableTokens = useMemo(() => {
    if (!token) return [];
    const aimedItem = aimLightItemId
      ? (profile?.inventory ?? []).find((x) => x.id === aimLightItemId)
      : undefined;
    const maxLightRange = Math.max(
      4,
      aimedItem?.lightSpec?.dimRadiusGrids ||
        aimedItem?.lightSpec?.brightRadiusGrids ||
        14
    );
    return Object.values(effectiveTokens)
      .filter((o) => o.id !== token.id && !(o.state.extraBadges ?? []).includes('dead'))
      .map((o) => {
        const op = effectiveRoster.characters[o.state.charId];
        const reach = evaluateTargetActionReach({
          mode: 'ranged',
          maxRangeGrids: maxLightRange,
          attackerPos: token.position,
          targetPos: o.position,
          dpi: effectiveDpi,
          attackerSizeGrids: profile?.sizeGrids ?? 1,
          targetSizeGrids: op?.sizeGrids ?? 1,
          floorZones: sceneEnv.floorZones,
          floorLinks: sceneEnv.floorLinks,
          walls: sceneEnv.walls,
        });
        return {
          id: o.id,
          name: o.state.customName ?? op?.name ?? o.name,
          faction: o.state.faction,
          position: o.position,
          dist: reach.distanceGrids,
          inRange: reach.reachable,
          tagText: reach.tagText,
        };
      })
      .sort((a, b) => {
        if (a.inRange !== b.inRange) return a.inRange ? -1 : 1;
        if (a.faction !== b.faction) return a.faction === 'enemy' ? -1 : 1;
        return a.dist - b.dist;
      });
  }, [
    token,
    aimLightItemId,
    profile?.inventory,
    effectiveTokens,
    effectiveRoster.characters,
    profile?.sizeGrids,
    effectiveDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
  ]);

  const nearbyGroundItems = useMemo(() => {
    if (!token) return [];
    return Object.values(effectiveDrops)
      .filter((d) => d.meta.kind === 'item' && d.meta.inventoryItem)
      .map((d) => ({
        ...d,
        dist: computeEdgeGridDistance(
          token.position,
          profile?.sizeGrids ?? 1,
          d.position,
          0.5,
          effectiveDpi
        ),
      }))
      .filter((d) => d.dist <= 2)
      .sort((a, b) => a.dist - b.dist);
  }, [token, effectiveDrops, profile?.sizeGrids, effectiveDpi]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const mutateInventory = async (
    updater: (prev: InventoryItem[]) => InventoryItem[],
    logTitle?: string,
    logDetail?: string
  ) => {
    if (!profile || !canEdit || busy) return;
    setBusy(true);
    try {
      const updated = await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        inventory: updater(prev.inventory ?? []),
      }));
      if (updated) {
        setFallbackRoster((prev) => ({
          ...prev,
          characters: { ...prev.characters, [updated.id]: updated },
        }));
        if (token) {
          void syncOwnerLightOverlays({
            ownerItemId: token.id,
            ownerPos: token.position,
            ownerRotation: token.rotation ?? 0,
            dpi: effectiveDpi,
            litItems: (updated.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
          });
        }
      }
      if (logTitle && logDetail) {
        await broadcastLog('system', logTitle, logDetail);
      }
    } finally {
      setBusy(false);
    }
  };

  const syncTokenArmorFromProfile = async (updatedProfile: CharacterProfile, baseState?: TokenCombatMetadata) => {
    if (!token) return;
    const st = baseState ?? token.state;
    const eq = computeEffectiveEquipment(updatedProfile, st);
    if (st.armor !== eq.totalArmor) {
      const nextSt: TokenCombatMetadata = { ...st, armor: eq.totalArmor };
      await writeTokenCombat(token.id, () => nextSt);
      await syncTokenHud(token.id, nextSt, { profile: updatedProfile, combatRound: combat.round });
      setFallbackTokens((prev) => ({
        ...prev,
        [token.id]: { ...token, state: nextSt },
      }));
    }
  };

  const handleEquipHeadOrTorso = async (it: InventoryItem, slot: 'head' | 'torso') => {
    if (!profile || !token || !canEdit || busy) return;
    const isWearing = profile.equippedGear?.[slot] === it.id;
    setBusy(true);
    try {
      const updated = await updateCharacterInRoomRoster(profile.id, (prev) => {
        const prevGear = prev.equippedGear ?? { head: null, torso: null };
        const nextGear = { ...prevGear, [slot]: isWearing ? null : it.id };
        // 若卸下头灯或夜视仪，顺带关闭其激活状态
        const nextInv = (prev.inventory ?? []).map((x) => {
          if (isWearing && x.id === it.id) {
            return {
              ...x,
              ...(x.lightSpec ? { lightSpec: { ...x.lightSpec, lit: false } } : {}),
              ...(x.nvgSpec ? { nvgSpec: { ...x.nvgSpec, active: false } } : {}),
            };
          }
          return x;
        });
        return { ...prev, equippedGear: nextGear, inventory: nextInv };
      });
      if (updated) {
        setFallbackRoster((prev) => ({
          ...prev,
          characters: { ...prev.characters, [updated.id]: updated },
        }));
        await syncTokenArmorFromProfile(updated);
        await syncOwnerLightOverlays({
          ownerItemId: token.id,
          ownerPos: token.position,
          ownerRotation: token.rotation ?? 0,
          dpi: effectiveDpi,
          litItems: (updated.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
        });
        const eq = computeEffectiveEquipment(updated, token.state);
        await broadcastLog(
          'system',
          `${displayName} ${isWearing ? '卸下' : '穿戴'}${slot === 'head' ? '头部' : '躯干'}装备【${it.name}】`,
          `当前总护甲 ${eq.totalArmor}，有效 MOV ${eq.effectiveMov}${eq.totalMovPenalty > 0 ? `（重甲 -${eq.totalMovPenalty}）` : ''}`
        );
        setStatusMsg(`${isWearing ? '已卸下' : '已穿戴'}【${it.name}】 · 总护甲 ${eq.totalArmor} / 有效 MOV ${eq.effectiveMov}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleHandHoldItem = async (it: InventoryItem) => {
    if (!profile || !token || !canEdit || busy) return;
    const curHands = getEffectiveHands(token.state, profile);
    const isHeld = curHands.left === it.id || curHands.right === it.id;
    let nextHands = curHands;
    if (isHeld) {
      nextHands = unequipItemFromHands(curHands, it.id) ?? { left: null, right: null, initialized: true };
    } else {
      const empty = findEmptyHandSlot(curHands);
      if (!empty) {
        setStatusMsg(`双手已满（${formatHandsSummary(token.state, profile)}），请先收起一件手中武器`);
        return;
      }
      nextHands = equipItemToHand(curHands, it.id, false, empty);
    }
    setBusy(true);
    try {
      let updatedProf: CharacterProfile | null = profile;
      // 收回手持光源时自动关灯
      if (isHeld && it.lightSpec?.lit) {
        updatedProf = await updateCharacterInRoomRoster(profile.id, (prev) => ({
          ...prev,
          inventory: (prev.inventory ?? []).map((x) =>
            x.id === it.id && x.lightSpec ? { ...x, lightSpec: { ...x.lightSpec, lit: false } } : x
          ),
        }));
        if (updatedProf) {
          setFallbackRoster((prev) => ({
            ...prev,
            characters: { ...prev.characters, [updatedProf!.id]: updatedProf! },
          }));
          await syncOwnerLightOverlays({
            ownerItemId: token.id,
            ownerPos: token.position,
            ownerRotation: token.rotation ?? 0,
            dpi: effectiveDpi,
            litItems: (updatedProf.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
          });
        }
      }
      const nextSt: TokenCombatMetadata = {
        ...token.state,
        equippedHands: { ...nextHands, initialized: true },
      };
      const eq = computeEffectiveEquipment(updatedProf ?? profile, nextSt);
      nextSt.armor = eq.totalArmor;
      await writeTokenCombat(token.id, () => nextSt);
      await syncTokenHud(token.id, nextSt, { profile: updatedProf ?? profile, combatRound: combat.round });
      setFallbackTokens((prev) => ({ ...prev, [token.id]: { ...token, state: nextSt } }));
      await broadcastLog(
        'system',
        `${displayName} ${isHeld ? '收起' : '拿在手中'}【${it.name}】`,
        `当前持械：${formatHandsSummary(nextSt, updatedProf ?? profile)}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleNvg = async (it: InventoryItem, toggleIr = false) => {
    if (!it.nvgSpec || !profile || !token || !canEdit || busy) return;
    setBusy(true);
    try {
      const isWorn = profile.equippedGear?.head === it.id;
      const nextActive = toggleIr ? true : !it.nvgSpec.active;
      const nextIr = !nextActive
        ? false
        : toggleIr
        ? !it.nvgSpec.irBoost
        : Boolean(it.nvgSpec.irBoost);
      if (!isWorn && nextActive && profile.equippedGear?.head) {
        const wornName = (profile.inventory ?? []).find((x) => x.id === profile.equippedGear?.head)?.name ?? '头部装备';
        setStatusMsg(`头部槽已被【${wornName}】占用，请先卸下再开启夜视仪`);
        return;
      }
      const updated = await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        equippedGear: {
          head: nextActive ? it.id : prev.equippedGear?.head ?? null,
          torso: prev.equippedGear?.torso ?? null,
        },
        inventory: (prev.inventory ?? []).map((x) =>
          x.id === it.id && x.nvgSpec
            ? { ...x, nvgSpec: { ...x.nvgSpec, active: nextActive, irBoost: nextIr } }
            : x
        ),
      }));
      if (updated) {
        setFallbackRoster((prev) => ({
          ...prev,
          characters: { ...prev.characters, [updated.id]: updated },
        }));
        let clearedBlind = false;
        if (!nextActive && token.state.statuses.some((st) => st.id === 'blinded')) {
          const nextTokenSt: TokenCombatMetadata = {
            ...token.state,
            statuses: removeStatus(token.state.statuses, 'blinded'),
          };
          await writeTokenCombat(token.id, () => nextTokenSt);
          await syncTokenHud(token.id, nextTokenSt, { profile: updated, combatRound: combat.round });
          setFallbackTokens((prev) => ({ ...prev, [token.id]: { ...token, state: nextTokenSt } }));
          clearedBlind = true;
        }
        const overload = evaluateSelfNvgOverload(
          { position: token.position, profile: updated },
          combat.ambientLight,
          sceneEnv.lights,
          sceneEnv.walls,
          effectiveDpi
        );
        await broadcastLog(
          'system',
          `${displayName} ${toggleIr ? (nextIr ? '开启夜视仪 IR 补光' : '关闭夜视仪 IR 补光') : nextActive ? '开启夜视仪(NVG)' : '关闭夜视仪(NVG)'}（自由动作）`,
          overload.overloaded && overload.warningText
            ? overload.warningText
            : nextActive
            ? `有效视距 ${nextIr ? it.nvgSpec.irRangeGrids ?? 24 : it.nvgSpec.visionRangeGrids} 格（黑暗/昏暗视同常光${nextIr ? '；IR 红外光柱可能被具备夜视的敌人察觉' : ''}）`
            : clearedBlind
            ? '已切换回常规视觉，并同步解除夜视仪过载导致的【目盲】状态'
            : '已切换回常规视觉'
        );
        if (nextActive && nextIr && combat.active && token.state.faction === 'pc') {
          void recordAggroEvent({
            actorTokenId: token.id,
            actorName: displayName,
            kind: 'sound_light',
            amount: 1,
            summary: '开启夜视仪 IR 红外补光（对具备特殊/夜视视觉的敌方暴露）',
          });
        }
        setStatusMsg(
          overload.overloaded && overload.warningText
            ? overload.warningText
            : nextActive
            ? `夜视仪已开启（${nextIr ? `IR补光 ${it.nvgSpec.irRangeGrids ?? 24} 格` : `微光 ${it.nvgSpec.visionRangeGrids} 格`}）`
            : clearedBlind
            ? '夜视仪已关闭，已自动解除【目盲】'
            : '夜视仪已关闭'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApplyNvgOverloadBlind = async () => {
    if (!token || !profile || !canEdit || busy) return;
    setBusy(true);
    try {
      const nextSt: TokenCombatMetadata = {
        ...token.state,
        statuses: addOrRefreshStatus(token.state.statuses, { id: 'blinded', remainingRounds: 1 }),
      };
      await writeTokenCombat(token.id, () => nextSt);
      await syncTokenHud(token.id, nextSt, { profile, combatRound: combat.round });
      setFallbackTokens((prev) => ({ ...prev, [token.id]: { ...token, state: nextSt } }));
      await broadcastLog(
        'status',
        `${displayName} 夜视仪强光过载致盲`,
        'CON/DEX 检定失败，陷入 1 轮【目盲】（50% 失手率且禁借机；可用自由动作关闭夜视仪恢复）'
      );
      setStatusMsg('已施加 1 轮【目盲】状态');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLight = async (it: InventoryItem) => {
    if (!it.lightSpec || !profile || !token || !canEdit || busy) return;
    const nextLit = !it.lightSpec.lit;

    let nextTokenState: TokenCombatMetadata | null = null;
    let autoWearHead = false;
    let costNote = '自由动作';

    if (nextLit) {
      const limits = deriveTurnLimits({
        token: token.state,
        profile,
        nearbyHumanAllies: 0,
        isSurpriseRound: combat.active && combat.round === 0,
      });
      const plan = planLightActivation({
        item: it,
        profile,
        state: token.state,
        combatActive: combat.active,
        isOffTurn,
        isGm,
        limits,
      });
      if (!plan.allowed) {
        setStatusMsg(plan.reason ?? '当前无法开启该光源');
        return;
      }
      autoWearHead = Boolean(plan.autoWearHead);
      if (plan.costKind === 'move') costNote = '消耗1次移动动作掏出并点亮';
      else if (plan.costKind === 'half_move_surplus') costNote = '半速移动留余顺带掏出并点亮';
      else if (plan.costKind === 'paris_move') costNote = '去巴黎额外移动掏出并点亮';

      if (plan.targetHand || plan.costKind !== 'free') {
        const curHands = getEffectiveHands(token.state, profile);
        const nextHands = plan.targetHand
          ? equipItemToHand(curHands, it.id, false, plan.targetHand)
          : curHands;
        nextTokenState = {
          ...token.state,
          equippedHands: { ...nextHands, initialized: true },
          turn: applyLightCostToTurn(token.state.turn, plan.costKind, it.name),
        };
      }
    }

    setBusy(true);
    try {
      const updated = await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        ...(autoWearHead
          ? {
              equippedGear: {
                head: it.id,
                torso: prev.equippedGear?.torso ?? null,
              },
            }
          : {}),
        inventory: (prev.inventory ?? []).map((x) =>
          x.id === it.id && x.lightSpec
            ? { ...x, lightSpec: { ...x.lightSpec, lit: nextLit } }
            : x
        ),
      }));
      if (nextTokenState) {
        await writeTokenCombat(token.id, () => nextTokenState!);
        await syncTokenHud(token.id, nextTokenState, {
          profile: updated ?? profile,
          combatRound: combat.round,
        });
        setFallbackTokens((prev) => ({
          ...prev,
          [token.id]: { ...token, state: nextTokenState! },
        }));
      }
      if (updated) {
        setFallbackRoster((prev) => ({
          ...prev,
          characters: { ...prev.characters, [updated.id]: updated },
        }));
        await syncOwnerLightOverlays({
          ownerItemId: token.id,
          ownerPos: token.position,
          ownerRotation: token.rotation ?? 0,
          dpi: effectiveDpi,
          litItems: (updated.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
        });
        const ownNvgWarn =
          nextLit &&
          evaluateSelfNvgOverload(
            { position: token.position, profile: updated },
            combat.ambientLight,
            sceneEnv.lights,
            sceneEnv.walls,
            effectiveDpi
          ).warningText;

        await broadcastLog(
          'system',
          `${displayName} ${nextLit ? '开启光源' : '关闭光源'}【${it.name}】（${costNote}）`,
          ownNvgWarn
            ? ownNvgWarn
            : nextLit
            ? `当前照明范围：${formatLightSpecShort(it.lightSpec)}${it.lightSpec.isStrongLight ? '（强光光源，显著吸引声光仇恨）' : ''}`
            : '已熄灭该光源'
        );
        if (nextLit && combat.active && token.state.faction === 'pc') {
          void recordAggroEvent({
            actorTokenId: token.id,
            actorName: displayName,
            kind: 'sound_light',
            amount: it.lightSpec.isStrongLight ? 2 : 1,
            summary: `开启光源【${it.name}】`,
          });
        }
        setStatusMsg(
          ownNvgWarn
            ? ownNvgWarn
            : nextLit
            ? `已开启【${it.name}】（${costNote}）`
            : `已关闭【${it.name}】`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSetConeDirection = async (
    it: InventoryItem,
    nextDeg: number | undefined,
    aimTargetLabel?: string
  ) => {
    if (!it.lightSpec || !profile || !token || !canEdit || busy) return;
    const autoLit = true;
    await mutateInventory(
      (prev) =>
        prev.map((x) =>
          x.id === it.id && x.lightSpec
            ? { ...x, lightSpec: { ...x.lightSpec, lit: autoLit, directionDeg: nextDeg } }
            : x
        ),
      `${displayName} 调整【${it.name}】光束朝向`,
      aimTargetLabel
        ? `直射瞄准【${aimTargetLabel}】（${formatCompassDirection(nextDeg)}）`
        : `当前朝向：${formatCompassDirection(nextDeg)}`
    );
    setStatusMsg(
      aimTargetLabel
        ? `已将【${it.name}】直射瞄准 ${aimTargetLabel}`
        : `已将【${it.name}】朝向设为 ${formatCompassDirection(nextDeg)}`
    );
  };

  const handleHandover = async (
    it: InventoryItem,
    recipient: { tokenId: string; charId: string; name: string; dist: number; isAdjacent?: boolean }
  ) => {
    if (!profile || !canEdit || busy) return;
    setBusy(true);
    try {
      const res = await transferInventoryItemBetweenChars({
        fromCharId: profile.id,
        toCharId: recipient.charId,
        itemId: it.id,
        transferQty: 1,
      });
      if (res) {
        if (it.lightSpec?.lit && token) {
          const freshRoster = extractRoomRoster(await OBR.room.getMetadata());
          const myUpdated = freshRoster.characters[profile.id];
          const recUpdated = freshRoster.characters[recipient.charId];
          const recTok = effectiveTokens[recipient.tokenId];
          if (myUpdated) {
            void syncOwnerLightOverlays({
              ownerItemId: token.id,
              ownerPos: token.position,
              ownerRotation: token.rotation ?? 0,
              dpi: effectiveDpi,
              litItems: (myUpdated.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
            });
          }
          if (recUpdated && recTok) {
            void syncOwnerLightOverlays({
              ownerItemId: recTok.id,
              ownerPos: recTok.position,
              ownerRotation: recTok.rotation ?? 0,
              dpi: effectiveDpi,
              litItems: (recUpdated.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
            });
          }
        }
        const modeTxt = recipient.isAdjacent ? '邻接递交' : `抛掷传递(${recipient.dist}格)`;
        await broadcastLog(
          'system',
          `${displayName} ${modeTxt}【${res.itemName}】-> ${recipient.name}`,
          `已移入【${recipient.name}】的物品栏（数量 ${res.movedQty}）`
        );
        setStatusMsg(`已将【${res.itemName}】交给 ${recipient.name}`);
      }
      setHandoverItemId(null);
    } finally {
      setBusy(false);
    }
  };

  const handleUseExtinguisher = async (it: InventoryItem) => {
    if (!profile || !token || !canEdit || busy) return;
    setBusy(true);
    try {
      const res = await extinguishFireAndSpawnSteam({
        mode: 'extinguisher',
        sceneTokens: effectiveTokens,
        roster: effectiveRoster,
        combatRound: combat.round,
        actorPos: token.position,
        radiusGrids: 3,
        steamLabel: '干粉蒸汽烟雾(20%隐蔽)',
      });
      const parts: string[] = [];
      if (res.extinguishedFires > 0) parts.push(`扑灭 3 格内 ${res.extinguishedFires} 处燃烧火海`);
      if (res.extinguishedNames.length > 0) {
        parts.push(`扑灭【${res.extinguishedNames.join('、')}】着火状态`);
      }
      if (res.steamSpawned > 0) {
        parts.push(`原地生成 ${res.steamSpawned} 处干粉蒸汽烟雾（提供 20% 普通隐蔽）`);
      }
      await broadcastLog(
        'status',
        `${displayName} 喷射【${it.name}】灭火生雾`,
        parts.join('；') || '已在周围喷射干粉蒸汽烟雾（20% 普通隐蔽）'
      );
      setStatusMsg(parts.join('；') || '已喷射灭火并生成 20% 隐蔽烟雾');
    } finally {
      setBusy(false);
    }
  };

  const handleDropToGround = async (it: InventoryItem, forceLit = false) => {
    if (!profile || !token || !canEdit || busy) return;
    setBusy(true);
    try {
      const droppedCopy: InventoryItem = {
        ...it,
        qty: 1,
        ...(it.lightSpec && forceLit
          ? { lightSpec: { ...it.lightSpec, lit: true } }
          : {}),
      };
      const dropRotationDeg =
        typeof droppedCopy.lightSpec?.directionDeg === 'number' &&
        Number.isFinite(droppedCopy.lightSpec.directionDeg)
          ? droppedCopy.lightSpec.directionDeg
          : (token.rotation ?? 0);
      await spawnDroppedWeaponToken({
        position: token.position,
        gridDpi: effectiveDpi,
        rotationDeg: dropRotationDeg,
        metadata: {
          version: 1,
          kind: 'item',
          inventoryItem: {
            ...droppedCopy,
            ...(droppedCopy.lightSpec ? { lightSpec: { ...droppedCopy.lightSpec, directionDeg: undefined } } : {}),
          },
          originTokenId: token.id,
          originCharId: profile.id,
          droppedByName: displayName,
        },
      });
      const updatedChar = await updateCharacterInRoomRoster(profile.id, (prev) => {
        const list = [...(prev.inventory ?? [])];
        const idx = list.findIndex((x) => x.id === it.id);
        if (idx >= 0) {
          if (list[idx].qty <= 1) list.splice(idx, 1);
          else list[idx] = { ...list[idx], qty: list[idx].qty - 1 };
        }
        return { ...prev, inventory: list };
      });
      if (updatedChar) {
        const stillInInv = (updatedChar.inventory ?? []).some((x) => x.id === it.id);
        if (
          !stillInInv &&
          (token.state.equippedHands?.left === it.id || token.state.equippedHands?.right === it.id)
        ) {
          const nextHands = unequipItemFromHands(token.state.equippedHands, it.id);
          const nextSt: TokenCombatMetadata = { ...token.state, equippedHands: nextHands };
          await writeTokenCombat(token.id, () => nextSt);
          setFallbackTokens((prev) => ({ ...prev, [token.id]: { ...token, state: nextSt } }));
        }
        void syncOwnerLightOverlays({
          ownerItemId: token.id,
          ownerPos: token.position,
          ownerRotation: token.rotation ?? 0,
          dpi: effectiveDpi,
          litItems: (updatedChar.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
        });
      }
      if (droppedCopy.lightSpec?.lit) {
        if (combat.active && token.state.faction === 'pc') {
          void recordAggroEvent({
            actorTokenId: token.id,
            actorName: displayName,
            kind: 'sound_light',
            amount: droppedCopy.lightSpec.isStrongLight ? 2 : 1,
            summary: `点亮并投出光源【${droppedCopy.name}】`,
          });
        }
      }
      await broadcastLog(
        'system',
        droppedCopy.lightSpec?.lit
          ? `${displayName} 将点亮的【${it.name}】扔在脚下`
          : `${displayName} 将【${it.name}】扔在脚下`,
        droppedCopy.lightSpec?.lit
          ? `地面持续照明：${formatLightSpecShort(droppedCopy.lightSpec)}`
          : '已在地图当前方格生成掉落物品，邻接同伴可随时拾取'
      );
      setStatusMsg(
        droppedCopy.lightSpec?.lit
          ? `已在脚下点亮并放置【${it.name}】`
          : `已在地图脚下放下【${it.name}】`
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePickupGroundItem = async (drop: LiveDroppedItem) => {
    if (!profile || !canEdit || busy || !drop.meta.inventoryItem) return;
    setBusy(true);
    try {
      const item = drop.meta.inventoryItem;
      await syncOwnerLightOverlays({
        ownerItemId: drop.id,
        ownerPos: drop.position,
        dpi: effectiveDpi,
        litItems: [],
      });
      await OBR.scene.items.deleteItems([drop.id]);
      const updatedAfterPickup = await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        inventory: [
          ...(prev.inventory ?? []),
          { ...item, id: makeInventoryId('inv'), location: 'carried', bodySlot: '拾取' },
        ],
      }));
      if (updatedAfterPickup && token && item.lightSpec?.lit) {
        void syncOwnerLightOverlays({
          ownerItemId: token.id,
          ownerPos: token.position,
          ownerRotation: token.rotation ?? 0,
          dpi: effectiveDpi,
          litItems: (updatedAfterPickup.inventory ?? []).filter((x) => Boolean(x.lightSpec?.lit)),
        });
      }
      setFallbackDrops((prev) => {
        const copy = { ...prev };
        delete copy[drop.id];
        return copy;
      });
      await broadcastLog(
        'system',
        `${displayName} 拾取了地上的【${item.name}】`,
        '已收纳至随身物品栏并移除地图掉落物'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleQuickReloadFirearm = async (weaponId: string) => {
    if (!profile || !token || !canEdit || busy) return;
    const w = firearms.find((x) => x.id === weaponId);
    if (!w || typeof w.maxAmmo !== 'number') return;
    const ws = token.state.weaponStates[w.id] ?? {};
    const curAmmo = typeof ws.ammo === 'number' ? ws.ammo : w.maxAmmo;
    const curRes = getEffectiveReserveAmmo(w, ws);
    const res = computeReloadWithReserve(curAmmo, w.maxAmmo, curRes);
    if (res.noReserveLeft) {
      setStatusMsg(`【${w.name}】备用弹药已耗尽，无法换弹`);
      return;
    }
    if (res.loadedRounds <= 0) {
      setStatusMsg(`【${w.name}】弹匣已满`);
      return;
    }

    setBusy(true);
    try {
      const nextTurn =
        combat.active && !isOffTurn
          ? {
              ...token.state.turn,
              turnRecords: [
                ...(token.state.turn.turnRecords ?? []),
                `换弹【${w.name}】(+${res.loadedRounds}发)`,
              ],
            }
          : token.state.turn;
      const nextState: TokenCombatMetadata = {
        ...token.state,
        turn: nextTurn,
        weaponStates: {
          ...token.state.weaponStates,
          [w.id]: {
            ...ws,
            ammo: res.nextAmmo,
            ...(typeof res.nextReserve === 'number' ? { reserveAmmo: res.nextReserve } : {}),
          },
        },
      };
      await writeTokenCombat(token.id, () => nextState);
      await syncTokenHud(token.id, nextState, { profile, combatRound: combat.round });
      if (typeof res.nextReserve === 'number') {
        await updateCharacterInRoomRoster(profile.id, (prev) => ({
          ...prev,
          weapons: prev.weapons.map((xw) =>
            xw.id === w.id ? { ...xw, reserveAmmo: res.nextReserve } : xw
          ),
        }));
      }
      await broadcastLog(
        'turn',
        `${displayName} 为【${w.name}】更换弹药`,
        `装填 ${res.loadedRounds} 发 → 弹匣 ${res.nextAmmo}/${w.maxAmmo}${typeof res.nextReserve === 'number' ? `，剩余备弹 ${res.nextReserve}` : ''}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustReserve = async (weaponId: string, delta: number) => {
    if (!profile || !token || !isGm || busy) return;
    const w = firearms.find((x) => x.id === weaponId);
    if (!w) return;
    const ws = token.state.weaponStates[w.id] ?? {};
    const cur = getEffectiveReserveAmmo(w, ws) ?? 0;
    const nextRes = Math.max(0, cur + delta);
    setBusy(true);
    try {
      const nextState: TokenCombatMetadata = {
        ...token.state,
        weaponStates: {
          ...token.state.weaponStates,
          [w.id]: { ...ws, reserveAmmo: nextRes },
        },
      };
      await writeTokenCombat(token.id, () => nextState);
      await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        weapons: prev.weapons.map((xw) =>
          xw.id === w.id ? { ...xw, reserveAmmo: nextRes } : xw
        ),
      }));
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustom = () => {
    if (!isGm) return;
    const parsed = parseItemNameAndQty(newName);
    if (!parsed.name) return;
    const meta = inferInventoryCategoryAndLight(parsed.name);
    const qty = Math.max(1, newQty > 1 ? newQty : parsed.qty);
    const created: InventoryItem = {
      id: makeInventoryId('inv'),
      name: parsed.name,
      qty,
      category: meta.category,
      location: newLoc,
      quickCombat: meta.quickCombat,
      equipSlot: meta.equipSlot,
      armorValue: meta.armorValue,
      movPenalty: meta.movPenalty,
      lightSpec: meta.lightSpec,
      nvgSpec: meta.nvgSpec,
    };
    setNewName('');
    setNewQty(1);
    void mutateInventory(
      (prev) => [...prev, created],
      `${displayName} 新增物品【${created.name}】`,
      `数量 ${created.qty}（${created.location === 'carried' ? '身上携带' : '背包'}）`
    );
  };

  const handleImportXlsx = async (file: File) => {
    if (!profile || !isGm) return;
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseXlsxCharacterCard(buf, file.name);
      const { filtered, matchedWeaponNames } = dedupeInventoryAgainstWeapons(
        parsed.inventory,
        profile.weapons
      );
      if (filtered.length === 0) {
        setStatusMsg('未从表格中提取到新的随身物品（可能均与武器表重复或为空）。');
        return;
      }
      await updateCharacterInRoomRoster(profile.id, (prev) => ({
        ...prev,
        inventory: [...(prev.inventory ?? []), ...filtered],
      }));
      setStatusMsg(
        `已从 ${file.name} 导入 ${filtered.length} 件物品` +
          (matchedWeaponNames.length > 0
            ? `（已自动去重武器：${matchedWeaponNames.join('、')}）`
            : '')
      );
    } catch (err) {
      setStatusMsg(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImportPaste = () => {
    if (!profile || !isGm || !pasteText.trim()) return;
    const raw = parseBatchInventoryText(pasteText, 'backpack');
    const { filtered } = dedupeInventoryAgainstWeapons(raw, profile.weapons);
    if (filtered.length === 0) return;
    setPasteText('');
    setShowPasteBox(false);
    void mutateInventory((prev) => [...prev, ...filtered]);
    setStatusMsg(`已批量导入 ${filtered.length} 件物品`);
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>
          物品栏与交接 · {displayName}
          {!canEdit ? '（只读）' : ''}
        </h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {loadingLive && !profile ? (
        <p className="muted">正在加载角色物品与地图掉落物...</p>
      ) : !profile || !token ? (
        <p className="muted">未找到对应的角色档案，请先在地图上绑定角色棋子。</p>
      ) : (
        <div className="stack" style={{ flex: 1, overflowY: 'auto' }}>
          {statusMsg && (
            <div className="roll-banner" style={{ padding: '4px 8px', fontSize: 11.5 }}>
              {statusMsg}
            </div>
          )}

          {/* 零、4 槽位装备面板（左手/右手/头部/躯干 + 护甲/MOV + 夜视仪） */}
          <section className="card stack-sm">
            <div className="card-title-row" style={{ flexWrap: 'wrap', gap: 4 }}>
              <span>身上装备（护甲与照明/夜视）</span>
              <div className="pill-row">
                <span className="mini-tag">
                  总护甲 {equipSummary.totalArmor}
                  {equipSummary.gearArmor > 0 ? ` (基础 ${equipSummary.baseArmor} + 装备 ${equipSummary.gearArmor})` : ''}
                </span>
                <span className={`mini-tag ${equipSummary.totalMovPenalty > 0 ? 'warn' : ''}`}>
                  有效 MOV {equipSummary.effectiveMov}
                  {equipSummary.totalMovPenalty > 0 ? ` (重甲-${equipSummary.totalMovPenalty})` : ''}
                </span>
              </div>
            </div>

            <div className="geo-summary" style={{ fontSize: 11.5 }}>
              <strong>双手：</strong>
              {formatHandsSummary(token.state, profile)}
              <br />
              <strong>头部：</strong>
              {equipSummary.headItem ? (
                <>
                  {equipSummary.headItem.name}
                  {typeof equipSummary.headItem.armorValue === 'number' && equipSummary.headItem.armorValue > 0
                    ? ` (+${equipSummary.headItem.armorValue}甲)`
                    : ''}
                  {equipSummary.headItem.lightSpec?.lit ? ' [照明中]' : ''}
                  {equipSummary.headItem.nvgSpec?.active
                    ? ` [夜视仪开启:${equipSummary.headItem.nvgSpec.irBoost ? `红外 ${equipSummary.headItem.nvgSpec.irRangeGrids ?? 24}格` : `${equipSummary.headItem.nvgSpec.visionRangeGrids}格`}]`
                    : ''}
                  {canEdit && (
                    <button
                      type="button"
                      className="btn-xs"
                      style={{ marginLeft: 6 }}
                      disabled={busy}
                      onClick={() => void handleEquipHeadOrTorso(equipSummary.headItem!, 'head')}
                    >
                      卸下
                    </button>
                  )}
                </>
              ) : (
                <span className="muted">空（可戴头灯 / 头盔 / 夜视仪）</span>
              )}
              <br />
              <strong>躯干：</strong>
              {equipSummary.torsoItem ? (
                <>
                  {equipSummary.torsoItem.name}
                  {typeof equipSummary.torsoItem.armorValue === 'number' && equipSummary.torsoItem.armorValue > 0
                    ? ` (+${equipSummary.torsoItem.armorValue}甲)`
                    : ''}
                  {typeof equipSummary.torsoItem.movPenalty === 'number' && equipSummary.torsoItem.movPenalty > 0
                    ? ` (MOV -${equipSummary.torsoItem.movPenalty})`
                    : ''}
                  {canEdit && (
                    <button
                      type="button"
                      className="btn-xs"
                      style={{ marginLeft: 6 }}
                      disabled={busy}
                      onClick={() => void handleEquipHeadOrTorso(equipSummary.torsoItem!, 'torso')}
                    >
                      卸下
                    </button>
                  )}
                </>
              ) : (
                <span className="muted">空（可穿防弹衣 / 皮夹克 / 重装防护服）</span>
              )}
            </div>

            {equipSummary.headItem?.nvgSpec && canEdit && (
              <div className="pill-row">
                <button
                  type="button"
                  className={`btn-xs ${equipSummary.headItem.nvgSpec.active ? 'danger' : 'accent'}`}
                  disabled={busy}
                  onClick={() => void handleToggleNvg(equipSummary.headItem!, false)}
                >
                  {equipSummary.headItem.nvgSpec.active ? '关闭夜视仪(自由)' : '开启夜视仪(12格常光)'}
                </button>
                {equipSummary.headItem.nvgSpec.active && (
                  <button
                    type="button"
                    className={`btn-xs ${equipSummary.headItem.nvgSpec.irBoost ? 'accent' : ''}`}
                    disabled={busy}
                    onClick={() => void handleToggleNvg(equipSummary.headItem!, true)}
                  >
                    {equipSummary.headItem.nvgSpec.irBoost ? '关闭 IR 补光' : '开启 IR 补光(24格)'}
                  </button>
                )}
              </div>
            )}

            {selfNvgOverload.overloaded && selfNvgOverload.warningText && (
              <div
                style={{
                  border: '2px solid #dc2626',
                  background: '#fef2f2',
                  color: '#991b1b',
                  padding: '5px 7px',
                  fontSize: 11.5,
                }}
              >
                <div><strong>{selfNvgOverload.warningText}</strong></div>
                {canEdit && (
                  <div className="pill-row" style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn-xs danger"
                      disabled={busy}
                      onClick={() => void handleApplyNvgOverloadBlind()}
                    >
                      检定失败：施加1轮目盲
                    </button>
                    {equipSummary.headItem?.nvgSpec && (
                      <button
                        type="button"
                        className="btn-xs accent"
                        disabled={busy}
                        onClick={() => void handleToggleNvg(equipSummary.headItem!, false)}
                      >
                        自由动作关闭夜视仪
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 一、枪械弹匣与备弹速览 */}
          {firearms.length > 0 && (
            <section className="card stack-sm">
              <div className="card-title-row">
                <span>1. 枪械弹匣与备用弹药</span>
              </div>
              <div className="stack-sm">
                {firearms.map((w) => {
                  const ws = token.state.weaponStates[w.id];
                  const curAmmo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo ?? 0;
                  const resAmmo = getEffectiveReserveAmmo(w, ws);
                  return (
                    <div
                      key={w.id}
                      className="form-row"
                      style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                    >
                      <span>
                        <strong>{w.name}</strong>：弹匣 {curAmmo}/{w.maxAmmo} · 备弹{' '}
                        <strong>{typeof resAmmo === 'number' ? resAmmo : '未追踪'}</strong>
                      </span>
                      {canEdit && (
                        <div className="pill-row">
                          <button
                            type="button"
                            className="btn-xs accent"
                            disabled={busy || curAmmo >= (w.maxAmmo ?? 0)}
                            onClick={() => void handleQuickReloadFirearm(w.id)}
                          >
                            换弹(扣备弹)
                          </button>
                          {isGm && (
                            <>
                              <button
                                type="button"
                                className="btn-xs"
                                disabled={busy}
                                onClick={() => void handleAdjustReserve(w.id, 1)}
                              >
                                备弹+1
                              </button>
                              <button
                                type="button"
                                className="btn-xs"
                                disabled={busy || (resAmmo ?? 0) <= 0}
                                onClick={() => void handleAdjustReserve(w.id, -1)}
                              >
                                -1
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 二、附近地上掉落物品（2格内可直接拾取） */}
          {nearbyGroundItems.length > 0 && (
            <section className="card stack-sm">
              <div className="card-title-row">
                <span>附近地上掉落物品（2格内 · {nearbyGroundItems.length} 件）</span>
              </div>
              <div className="pill-row">
                {nearbyGroundItems.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className="btn-xs accent"
                    disabled={busy || !canEdit}
                    onClick={() => void handlePickupGroundItem(d)}
                  >
                    拾取：{d.meta.inventoryItem?.name}
                    {d.dist <= 1 ? '(邻接)' : `(${d.dist}格)`}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 三、随身物品与战术道具列表 */}
          <section className="card stack-sm">
            <div className="card-title-row" style={{ flexWrap: 'wrap', gap: 4 }}>
              <span>2. 随身物品与战术道具（共 {inventory.length} 项）</span>
              <div className="pill-row">
                {(
                  [
                    ['all', '全部'],
                    ['quick', '战场快捷'],
                    ['light', '光源'],
                    ['armor', '防具'],
                    ['carried', '身上'],
                    ['backpack', '背包'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className={`btn-xs ${filter === k ? 'accent' : ''}`}
                    onClick={() => setFilter(k)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="muted" style={{ fontSize: 11 }}>
                {isGm
                  ? '当前分类下暂无物品，可在下方快速添加或直接导入人物卡 .xlsx。'
                  : '当前分类下暂无物品（新增道具、备弹调整与导入人物卡仅限 KP 操作）。'}
              </div>
            ) : (
              <div className="stack-sm">
                {filteredItems.map((it) => {
                  const isLit = Boolean(it.lightSpec?.lit);
                  const pickingHandover = handoverItemId === it.id;
                  return (
                    <div
                      key={it.id}
                      style={{
                        border: isLit ? '2px solid #b45309' : '1px solid #808080',
                        padding: '5px 7px',
                        background: isLit ? '#fffbeb' : '#f7f7f7',
                      }}
                    >
                      <div
                        className="form-row"
                        style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                      >
                        <div className="pill-row">
                          <strong>
                            {it.name}
                            {it.qty > 1 ? ` x${it.qty}` : ''}
                          </strong>
                          <span className="mini-tag">{CAT_LABELS[it.category]}</span>
                          <span className="mini-tag">
                            {it.location === 'backpack'
                              ? '背包'
                              : `${it.concealed ? '隐藏' : '显露'}${it.bodySlot ? `·${it.bodySlot}` : ''}`}
                          </span>
                          {typeof it.armorValue === 'number' && it.armorValue > 0 && (
                            <span className="mini-tag ok">+{it.armorValue}甲</span>
                          )}
                          {typeof it.movPenalty === 'number' && it.movPenalty > 0 && (
                            <span className="mini-tag warn">MOV-{it.movPenalty}</span>
                          )}
                          {profile.equippedGear?.head === it.id && (
                            <span className="mini-tag ok">已戴头部</span>
                          )}
                          {profile.equippedGear?.torso === it.id && (
                            <span className="mini-tag ok">已穿躯干</span>
                          )}
                          {(handsNow.left === it.id || handsNow.right === it.id) && (
                            <span className="mini-tag ok">手中握持</span>
                          )}
                          {it.nvgSpec?.active && (
                            <span className="mini-tag warn">夜视仪开启</span>
                          )}
                          {it.quickCombat && <span className="mini-tag ok">快捷</span>}
                          {isLit && <span className="mini-tag warn">照明中</span>}
                        </div>

                        {canEdit && (
                          <div className="pill-row">
                            {(() => {
                              const slot = getItemEquipSlot(it);
                              if (slot === 'head' || slot === 'torso') {
                                const worn = profile.equippedGear?.[slot] === it.id;
                                return (
                                  <button
                                    type="button"
                                    className={`btn-xs ${worn ? 'danger' : 'accent'}`}
                                    disabled={busy}
                                    onClick={() => void handleEquipHeadOrTorso(it, slot)}
                                  >
                                    {worn ? '卸下' : slot === 'head' ? '戴头部' : '穿躯干'}
                                  </button>
                                );
                              }
                              if (slot === 'hand') {
                                const held = handsNow.left === it.id || handsNow.right === it.id;
                                return (
                                  <button
                                    type="button"
                                    className={`btn-xs ${held ? '' : 'accent'}`}
                                    disabled={busy}
                                    onClick={() => void handleToggleHandHoldItem(it)}
                                  >
                                    {held ? '收回' : '握在手'}
                                  </button>
                                );
                              }
                              return null;
                            })()}
                            {it.nvgSpec && (
                              <button
                                type="button"
                                className={`btn-xs ${it.nvgSpec.active ? 'danger' : 'accent'}`}
                                disabled={busy}
                                onClick={() => void handleToggleNvg(it, false)}
                              >
                                {it.nvgSpec.active ? '关夜视仪' : '开夜视仪'}
                              </button>
                            )}
                            {it.lightSpec && (
                              <button
                                type="button"
                                className={`btn-xs ${isLit ? 'danger' : 'accent'}`}
                                disabled={busy}
                                onClick={() => void handleToggleLight(it)}
                              >
                                {isLit ? '关灯' : '开灯'}
                              </button>
                            )}
                            {it.lightSpec?.isCone && (
                              <button
                                type="button"
                                className={`btn-xs ${aimLightItemId === it.id ? 'accent' : ''}`}
                                disabled={busy}
                                onClick={() =>
                                  setAimLightItemId(aimLightItemId === it.id ? null : it.id)
                                }
                              >
                                光束朝向
                              </button>
                            )}
                            {it.lightSpec && !isLit && (
                              <button
                                type="button"
                                className="btn-xs"
                                disabled={busy}
                                title="立即点亮并扔到脚下照亮周围"
                                onClick={() => void handleDropToGround(it, true)}
                              >
                                点亮扔地
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-xs"
                              disabled={busy || allyRecipients.length === 0}
                              onClick={() =>
                                setHandoverItemId(pickingHandover ? null : it.id)
                              }
                            >
                              交接
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              disabled={busy}
                              onClick={() => void handleDropToGround(it)}
                            >
                              扔脚下
                            </button>
                            {/灭火器|干粉|extinguisher/i.test(it.name) && (
                              <button
                                type="button"
                                className="btn-xs accent"
                                disabled={busy}
                                onClick={() => void handleUseExtinguisher(it)}
                              >
                                喷射灭火(生蒸汽)
                              </button>
                            )}
                            {isGm && (
                              <>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  disabled={busy}
                                  onClick={() =>
                                    void mutateInventory((prev) =>
                                      prev.map((x) =>
                                        x.id === it.id ? { ...x, qty: x.qty + 1 } : x
                                      )
                                    )
                                  }
                                >
                                  +1
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  disabled={busy}
                                  onClick={() =>
                                    void mutateInventory((prev) =>
                                      it.qty <= 1
                                        ? prev.filter((x) => x.id !== it.id)
                                        : prev.map((x) =>
                                            x.id === it.id ? { ...x, qty: x.qty - 1 } : x
                                          )
                                    )
                                  }
                                >
                                  {it.qty <= 1 ? '删' : '-1'}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {(it.lightSpec || it.notes) && (
                        <div className="muted" style={{ fontSize: 10.5, marginTop: 2 }}>
                          {it.lightSpec
                            ? `[${formatLightSpecShort(it.lightSpec)}${it.lightSpec.isCone ? ` · 朝向:${formatCompassDirection(it.lightSpec.directionDeg)}` : ''}] `
                            : ''}
                          {it.notes ?? ''}
                        </div>
                      )}

                      {aimLightItemId === it.id && it.lightSpec?.isCone && canEdit && (
                        <div
                          className="stack-sm"
                          style={{
                            marginTop: 5,
                            paddingTop: 5,
                            borderTop: '1px dashed #b45309',
                          }}
                        >
                          <div className="pill-row">
                            <span className="muted" style={{ fontSize: 11 }}>
                              罗盘朝向：
                            </span>
                            <button
                              type="button"
                              className={`btn-xs ${typeof it.lightSpec.directionDeg !== 'number' ? 'accent' : ''}`}
                              disabled={busy}
                              onClick={() => void handleSetConeDirection(it, undefined)}
                            >
                              跟随棋子旋转
                            </button>
                            {COMPASS_DIRECTIONS.map((dir) => (
                              <button
                                key={dir.label}
                                type="button"
                                className={`btn-xs ${it.lightSpec?.directionDeg === dir.deg ? 'accent' : ''}`}
                                disabled={busy}
                                onClick={() => void handleSetConeDirection(it, dir.deg)}
                              >
                                {dir.label}
                              </button>
                            ))}
                          </div>
                          {aimableTokens.length > 0 && (
                            <div className="pill-row">
                              <span className="muted" style={{ fontSize: 11 }}>
                                直射目标：
                              </span>
                              {aimableTokens.slice(0, 8).map((at) => (
                                <button
                                  key={at.id}
                                  type="button"
                                  className={`btn-xs ${!at.inRange ? 'is-disabled' : at.faction === 'enemy' ? 'danger' : ''}`}
                                  disabled={busy || !at.inRange}
                                  onClick={() => {
                                    if (!token || !at.inRange) return;
                                    const deg = computeAimAngleDeg(token.position, at.position);
                                    void handleSetConeDirection(it, deg, at.name);
                                  }}
                                >
                                  直射 {at.name}{at.tagText}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {pickingHandover && (
                        <div
                          className="pill-row"
                          style={{
                            marginTop: 5,
                            paddingTop: 4,
                            borderTop: '1px dashed #999',
                          }}
                        >
                          <span className="muted" style={{ fontSize: 11 }}>
                            递交/抛给：
                          </span>
                          {allyRecipients.map((r) => (
                            <button
                              key={r.tokenId}
                              type="button"
                              className={`btn-xs ${!r.canHandover ? 'is-disabled' : r.isAdjacent ? 'accent' : ''}`}
                              disabled={busy || !r.canHandover}
                              onClick={() => {
                                if (!r.canHandover) return;
                                void handleHandover(it, r);
                              }}
                            >
                              {r.name}
                              {!r.canHandover
                                ? r.tagText
                                : r.isAdjacent
                                ? ' (邻接递交)'
                                : ` (抛递${r.dist}格)`}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 四、快捷添加与 .xlsx / 文本导入（仅 KP 可操作） */}
          {isGm && (
            <section className="card stack-sm">
              <div className="card-title-row">
                <span>3. 新增道具与卡面导入</span>
                <div className="pill-row">
                  <input
                    ref={xlsxInputRef}
                    type="file"
                    accept=".xlsx"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleImportXlsx(f);
                    }}
                  />
                  <button
                    type="button"
                    className="btn-xs accent"
                    disabled={busy}
                    onClick={() => xlsxInputRef.current?.click()}
                  >
                    从 .xlsx 导入物品
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={busy}
                    onClick={() => setShowPasteBox((v) => !v)}
                  >
                    {showPasteBox ? '收起粘贴框' : '粘贴批量导入'}
                  </button>
                </div>
              </div>

              <div className="pill-row">
                {QUICK_ITEM_PRESETS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className="btn-xs"
                    disabled={busy}
                    onClick={() =>
                      void mutateInventory((prev) => [
                        ...prev,
                        { ...p.item, id: makeInventoryId('inv') },
                      ])
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="form-row" style={{ flexWrap: 'wrap' }}>
                <input
                  value={newName}
                  placeholder="物品名（如 三幅手铐 / 车钥匙 / 强光手电）"
                  style={{ flex: 1, minWidth: 140 }}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddCustom();
                  }}
                />
                <input
                  type="number"
                  min={1}
                  value={newQty}
                  style={{ width: 46 }}
                  title="数量"
                  onChange={(e) => setNewQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                />
                <select
                  value={newLoc}
                  onChange={(e) => setNewLoc(e.target.value as InventoryLocation)}
                >
                  <option value="carried">身上</option>
                  <option value="backpack">背包</option>
                </select>
                <button
                  type="button"
                  className="btn-xs accent"
                  disabled={busy || !newName.trim()}
                  onClick={handleAddCustom}
                >
                  添加
                </button>
              </div>

              {showPasteBox && (
                <div className="stack-sm">
                  <textarea
                    rows={3}
                    value={pasteText}
                    placeholder="直接从 Excel 复制随身栏/背包格，或用换行/顿号分隔粘贴到这里..."
                    onChange={(e) => setPasteText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-xs accent"
                    disabled={busy || !pasteText.trim()}
                    onClick={handleImportPaste}
                  >
                    解析并加入物品栏
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
