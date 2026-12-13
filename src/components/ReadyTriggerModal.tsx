import { syncTokenHud } from '../obr/tokenHudRenderer';
import { writeTokenCombat } from '../obr/storage';
import { addOrRefreshStatus, clearRedCircleFromToken, hasStatus } from '../rules/statusRules';
import { commitDamageToToken } from '../obr/damagePipeline';
import { tryClaimEventResolutionLock } from '../obr/modalConflictGuard';
import { useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { closeScaledModal } from '../rules/uiScale';
import { POPOVER_IDS, type TokenCombatMetadata, type WeaponProfile } from '../types/metadata';
import type { SkillKey } from '../types/rules';
import { useExtensionStore } from '../store/useExtensionStore';
import { executeReadyJumpInTurn } from '../obr/turnSettlement';
import { openBottomHudPopover, openExtensionModal } from '../obr/background';
import { emitCrossIframeEvent } from '../obr/crossIframeBridge';
import { broadcastLog } from '../obr/broadcast';
import { resolveGunSfxSlot } from '../rules/sfxEngine';
import {
  formatRollSummary,
  isSuccessLevel,
  rollCoCCheck,
  rollDiceFormula,
} from '../rules/diceEngine';
import { evaluateWeaponRange } from '../rules/weaponCatalog';
import {
  getAllRegularWeapons,
  isItemHeldInHands,
  isUnarmedWeaponProfile,
  resolveWeaponSkillValue,
} from '../rules/handEquipment';
import { SKILL_LABELS as SKILL_LABELS } from '../rules/constants';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { recordAggroEventsBatch } from '../obr/aggroTracker';
import {
  getWoundFogTier,
  hasCoreWeaknessRevealed,
  isEnemyHpRevealed,
} from '../rules/weaknessRules';
import { evaluateTargetActionReach } from '../geometry/floorDistance';
import {
  buildTokenGeoList,
  canRicochetBypassTotalCover,
  computeRicochetCoverDiscount,
} from '../geometry/gridMath';
import { computeUnifiedTacticalModifiers } from '../rules/tacticalModifiers';
import { getEffectiveTargetConcealment } from '../rules/monsterAbilities';
import {
  canOperatePersonalModal,
  isBestiaryBaseSkillsUnlocked,
} from '../rules/opposedModalAuth';

interface ReadyTriggerModalProps {
  watcherId: string;
  actorId: string;
  reason: string;
  eventId?: string;
  readOnly?: boolean;
}

type ResolveTab = 'shoot' | 'opposed' | 'skill';

const OPPOSED_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'melee_attack', label: '近战格斗对抗' },
  { value: 'brace_charge', label: '迎击冲锋' },
  { value: 'trip', label: '战技：绊摔' },
  { value: 'grapple', label: '战技：擒抱留人' },
  { value: 'bull_rush', label: '战技：推撞' },
  { value: 'disarm', label: '战技：缴械' },
  { value: 'dirty_trick', label: '战技：阴招' },
  { value: 'throw_attack', label: '投掷 / 碎裂投掷' },
];

const QUICK_SKILL_KEYS: SkillKey[] = [
  'spot_hidden',
  'listen',
  'intimidate',
  'first_aid',
  'psychoanalysis',
  'stealth',
  'throw',
  'fighting_brawl',
  'mech_repair',
  'elec_repair',
  'jump',
  'climb',
];

function isFirearmWeapon(w: WeaponProfile): boolean {
  return (
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug'
  );
}

function getFirearmSkillKey(
  w: WeaponProfile
): 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun' {
  if (w.category === 'shotgun' || w.category === 'shotgun_slug') return 'firearms_shotgun';
  if (w.category === 'rifle') return 'firearms_rifle';
  return 'firearms_handgun';
}

function calcGridDist(
  posA: { x: number; y: number },
  sizeA: number,
  posB: { x: number; y: number },
  sizeB: number,
  gridDpi: number
): number {
  const safeDpi = Math.max(10, gridDpi);
  const rawX = Math.abs(posA.x - posB.x) / safeDpi - (sizeA + sizeB) / 2;
  const rawY = Math.abs(posA.y - posB.y) / safeDpi - (sizeA + sizeB) / 2;
  const rawGap = Math.max(rawX, rawY);
  if (rawGap <= -0.5) return 0;
  return Math.max(1, Math.round(rawGap) + 1);
}

function inferDefaultOpposedKind(triggerKind?: string, preparedAction?: string): string {
  if (triggerKind === 'brace_charge') return 'brace_charge';
  if (triggerKind === 'block_move') return 'trip';
  const txt = preparedAction || '';
  if (/绊摔/.test(txt)) return 'trip';
  if (/擒抱/.test(txt)) return 'grapple';
  if (/推撞/.test(txt)) return 'bull_rush';
  if (/缴械/.test(txt)) return 'disarm';
  if (/阴招/.test(txt)) return 'dirty_trick';
  if (/投掷/.test(txt)) return 'throw_attack';
  return 'melee_attack';
}

export function ReadyTriggerModal({
  watcherId,
  actorId,
  reason,
  eventId = '',
  readOnly = false,
}: ReadyTriggerModalProps) {
  const {
    obrReady,
    playerRole,
    simulatePcView,
    claimedCharIds,
    combat,
    roster,
    sceneTokens,
    sceneEnv,
    gridDpi,
    bestiary,
  } = useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;

  const watcherTok = sceneTokens[watcherId];
  const actorTok = sceneTokens[actorId];
  const watcherProf = watcherTok ? roster.characters[watcherTok.state.charId] : undefined;
  const actorProf = actorTok ? roster.characters[actorTok.state.charId] : undefined;
  const ready = watcherTok?.state.readyAction;
  const effectiveReadOnly = !canOperatePersonalModal({
    isGm,
    readOnlyParam: readOnly,
    claimedCharIds,
    targetCharId: watcherTok?.state.charId,
    roster,
  });
  const isEnemyWatcher =
    watcherTok?.state.faction === 'enemy' || watcherProf?.kind === 'npc';
  const hideWatcherStats =
    !isGm &&
    effectiveReadOnly &&
    isEnemyWatcher &&
    !isBestiaryBaseSkillsUnlocked(watcherTok?.state.charId, bestiary);

  const firearms = useMemo(() => {
    const st = watcherTok?.state;
    const allGuns = getAllRegularWeapons(st, watcherProf).filter((w) => {
      if (!isFirearmWeapon(w)) return false;
      const ws = st?.weaponStates?.[w.id];
      if (ws?.dropped || ws?.thrown) return false;
      return true;
    });
    const heldGuns = st
      ? allGuns.filter((w) => isItemHeldInHands(w.id, st, watcherProf))
      : allGuns;
    return heldGuns.length > 0 ? heldGuns : st?.equippedHands?.initialized ? [] : allGuns;
  }, [watcherTok?.state, watcherProf]);

  const meleeWeapons = useMemo(() => {
    const st = watcherTok?.state;
    const regMelee = getAllRegularWeapons(st, watcherProf).filter((w) => {
      if (isFirearmWeapon(w)) return false;
      const ws = st?.weaponStates?.[w.id];
      if (ws?.dropped || ws?.thrown) return false;
      if (isUnarmedWeaponProfile(w)) return true;
      if (st && !isItemHeldInHands(w.id, st, watcherProf)) return false;
      return true;
    });
    const tempMelee: WeaponProfile[] = (st?.tempWeapons ?? [])
      .filter((tw) => tw.durability > 0 && (st ? isItemHeldInHands(tw.id, st, watcherProf) : true))
      .map((tw) => ({
        id: tw.id,
        name: tw.name,
        category: tw.category === 'long_reach' ? 'melee_reach' : 'melee_blunt',
        skill: 'fighting_brawl',
        damage: tw.damage,
        baseRangeGrids: tw.category === 'long_reach' ? 2 : 1,
        impale: tw.category === 'light_blade',
      }));
    return [...regMelee, ...tempMelee];
  }, [watcherTok?.state, watcherProf]);

  const initialTab: ResolveTab = useMemo(() => {
    if (ready?.triggerKind === 'brace_charge') return 'opposed';
    if (
      firearms.length > 0 &&
      (ready?.triggerKind === 'watch_cell' || ready?.triggerKind === 'door_peek')
    ) {
      return 'shoot';
    }
    if (ready?.triggerKind === 'block_move' && firearms.length === 0) return 'opposed';
    const txt = ready?.preparedAction || '';
    if (/绊摔|擒抱|推撞|缴械|阴招|近战|格斗|投掷/.test(txt)) return 'opposed';
    if (/射击|开枪|开火|架枪/.test(txt) && firearms.length > 0) return 'shoot';
    return firearms.length > 0 ? 'shoot' : 'opposed';
  }, [ready?.triggerKind, ready?.preparedAction, firearms.length]);

  const [tab, setTab] = useState<ResolveTab | null>(null);
  const [selectedGunId, setSelectedGunId] = useState<string>('');
  const [selectedOpposedKind, setSelectedOpposedKind] = useState<string>('');
  const [selectedMeleeId, setSelectedMeleeId] = useState<string>('');
  const [selectedSkill, setSelectedSkill] = useState<SkillKey>('spot_hidden');
  const [modDice, setModDice] = useState<-2 | -1 | 0 | 1 | 2>(0);
  const [busy, setBusy] = useState(false);
  const [resultTitle, setResultTitle] = useState('');
  const [resultLines, setResultLines] = useState<string[]>([]);

  const activeTab: ResolveTab = tab ?? initialTab;

  const activeGun = useMemo(() => {
    if (selectedGunId) {
      const hit = firearms.find((w) => w.id === selectedGunId);
      if (hit) return hit;
    }
    if (ready?.weaponId) {
      const hit = firearms.find((w) => w.id === ready.weaponId);
      if (hit) return hit;
    }
    return firearms[0];
  }, [firearms, selectedGunId, ready?.weaponId]);

  const activeOpposedKind =
    selectedOpposedKind || inferDefaultOpposedKind(ready?.triggerKind, ready?.preparedAction);

  const opposedWeapons = useMemo(() => {
    if (activeOpposedKind !== 'brace_charge') return meleeWeapons;
    const braceGuns = firearms.filter((w) => {
      const ws = watcherTok?.state.weaponStates?.[w.id];
      if (ws?.jammed) return false;
      const curAmmo = ws?.ammo ?? w.maxAmmo;
      if (typeof w.maxAmmo === 'number' && typeof curAmmo === 'number' && curAmmo <= 0) {
        return false;
      }
      return true;
    });
    return [...braceGuns, ...meleeWeapons];
  }, [activeOpposedKind, meleeWeapons, firearms, watcherTok?.state.weaponStates]);

  const activeMelee = useMemo(() => {
    if (selectedMeleeId === '__unarmed__') return null;
    if (selectedMeleeId) {
      const hit = opposedWeapons.find((w) => w.id === selectedMeleeId);
      if (hit) return hit;
    }
    if (ready?.weaponId) {
      const hit = opposedWeapons.find((w) => w.id === ready.weaponId);
      if (hit) return hit;
    }
    return opposedWeapons[0] ?? null;
  }, [opposedWeapons, selectedMeleeId, ready?.weaponId]);

  const targetReachForShoot = useMemo(() => {
    if (!watcherTok || !actorTok) return null;
    const gunMax = activeGun
      ? evaluateWeaponRange(activeGun, null, {
          attackerStr: watcherProf?.stats.str,
          hasGrenadier: Boolean(watcherProf?.feats.includes('grenadier')),
        }).maxRangeGrids
      : 18;
    return evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: gunMax,
      attackerPos: watcherTok.position,
      targetPos: actorTok.position,
      dpi: gridDpi || 150,
      attackerSizeGrids: watcherProf?.sizeGrids ?? 1,
      targetSizeGrids: actorProf?.sizeGrids ?? 1,
      floorZones: sceneEnv.floorZones,
      floorLinks: sceneEnv.floorLinks,
      walls: sceneEnv.walls,
      allowRicochet: Boolean(watcherProf?.feats.includes('ricochet_shot')),
    });
  }, [
    watcherTok,
    actorTok,
    activeGun,
    watcherProf?.stats.str,
    watcherProf?.feats,
    watcherProf?.sizeGrids,
    actorProf?.sizeGrids,
    gridDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
  ]);

  const targetReachForOpposed = useMemo(() => {
    if (!watcherTok || !actorTok) return null;
    if (activeOpposedKind === 'throw_attack') {
      const throwMax = evaluateWeaponRange(activeMelee, null, {
        attackerStr: watcherProf?.stats.str,
        isThrow: true,
        hasGrenadier: Boolean(watcherProf?.feats.includes('grenadier')),
      }).maxRangeGrids;
      return evaluateTargetActionReach({
        mode: 'ranged',
        maxRangeGrids: throwMax,
        attackerPos: watcherTok.position,
        targetPos: actorTok.position,
        dpi: gridDpi || 150,
        attackerSizeGrids: watcherProf?.sizeGrids ?? 1,
        targetSizeGrids: actorProf?.sizeGrids ?? 1,
        floorZones: sceneEnv.floorZones,
        floorLinks: sceneEnv.floorLinks,
        walls: sceneEnv.walls,
      });
    }
    if (activeOpposedKind === 'brace_charge' && activeMelee && isFirearmWeapon(activeMelee)) {
      const braceGunMax = evaluateWeaponRange(activeMelee, null, {
        attackerStr: watcherProf?.stats.str,
        hasGrenadier: Boolean(watcherProf?.feats.includes('grenadier')),
      }).maxRangeGrids;
      return evaluateTargetActionReach({
        mode: 'ranged',
        maxRangeGrids: braceGunMax,
        attackerPos: watcherTok.position,
        targetPos: actorTok.position,
        dpi: gridDpi || 150,
        attackerSizeGrids: watcherProf?.sizeGrids ?? 1,
        targetSizeGrids: actorProf?.sizeGrids ?? 1,
        floorZones: sceneEnv.floorZones,
        floorLinks: sceneEnv.floorLinks,
        walls: sceneEnv.walls,
      });
    }
    const meleeReach =
      (watcherProf?.sizeGrids ?? 1) >= 2 ||
      (activeMelee?.category === 'melee_reach' && (activeMelee.baseRangeGrids ?? 1) >= 2)
        ? 2
        : 1;
    return evaluateTargetActionReach({
      mode: 'melee',
      maxRangeGrids: meleeReach,
      attackerPos: watcherTok.position,
      targetPos: actorTok.position,
      dpi: gridDpi || 150,
      attackerSizeGrids: watcherProf?.sizeGrids ?? 1,
      targetSizeGrids: actorProf?.sizeGrids ?? 1,
      floorZones: sceneEnv.floorZones,
      floorLinks: sceneEnv.floorLinks,
      walls: sceneEnv.walls,
    });
  }, [
    watcherTok,
    actorTok,
    activeOpposedKind,
    activeMelee,
    watcherProf?.stats.str,
    watcherProf?.feats,
    watcherProf?.sizeGrids,
    actorProf?.sizeGrids,
    gridDpi,
    sceneEnv.floorZones,
    sceneEnv.floorLinks,
    sceneEnv.walls,
  ]);

  const distGrids = useMemo(() => {
    if (targetReachForShoot) return targetReachForShoot.distanceGrids;
    if (!watcherTok || !actorTok) return null;
    return calcGridDist(
      watcherTok.position,
      watcherProf?.sizeGrids ?? 1,
      actorTok.position,
      actorProf?.sizeGrids ?? 1,
      gridDpi || 150
    );
  }, [targetReachForShoot, watcherTok, actorTok, watcherProf?.sizeGrids, actorProf?.sizeGrids, gridDpi]);

  const shootTactical = useMemo(() => {
    if (!watcherTok || !actorTok) return null;
    const allGeos = buildTokenGeoList(sceneTokens, roster, gridDpi);
    const selfGeo = allGeos.find((g) => g.id === watcherTok.id);
    const targetGeo = allGeos.find((g) => g.id === actorTok.id);
    if (!selfGeo || !targetGeo) return null;
    const tact = computeUnifiedTacticalModifiers({
      attackerGeo: selfGeo,
      targetGeo,
      allGeos,
      sceneEnv,
      ambientLight: combat.ambientLight,
      gridDpi,
      sharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
    const coreRevealed = hasCoreWeaknessRevealed(
      actorProf,
      bestiary,
      combat.exposedWeaknessCharIds
    );
    const hasDeadeye = Boolean(watcherProf?.feats.includes('deadeye_aim'));
    const hasWeakpointHunter = Boolean(watcherProf?.feats.includes('weakpoint_hunter'));
    const spotterActive = coreRevealed && hasWeakpointHunter;
    const ignoreNormalCover =
      (spotterActive || (coreRevealed && hasDeadeye)) &&
      tact.effectiveCover === 'normal';
    const ricochetDiscount = ignoreNormalCover
      ? 0
      : computeRicochetCoverDiscount(tact.effectiveCover, watcherProf);
    const totalCoverBlocked =
      tact.effectiveCover === 'total' && !canRicochetBypassTotalCover(watcherProf);
    const concealEval = getEffectiveTargetConcealment(
      tact.effectiveConcealment,
      actorTok.state,
      tact.lighting.rawLight
    );

    const bonus = Math.min(
      3,
      tact.finalRangedBonus + (coreRevealed ? 1 : 0) + (spotterActive ? 1 : 0)
    );
    const penalty = Math.min(
      3,
      Math.max(
        0,
        tact.finalRangedPenalty - (ignoreNormalCover ? 1 : 0) - ricochetDiscount
      )
    );
    const notes: string[] = [...tact.rangedNotes];
    if (coreRevealed) notes.push('核心弱点 +1 奖励骰');
    if (spotterActive) notes.push('弱点猎手 +1 奖励骰');
    if (ignoreNormalCover) notes.push('无视普通掩蔽(-1 惩罚骰)');
    else if (ricochetDiscount > 0) notes.push('跳弹压制(-1 掩蔽惩罚骰)');
    if (concealEval.invisibleActive) {
      notes.push('目标虚化/隐形(50% 失手率)');
    } else if (concealEval.concealment === 'total_50') {
      notes.push('全隐蔽(50% 失手率)');
    } else if (concealEval.concealment === 'normal_20') {
      notes.push('环境隐蔽(20% 失手率)');
    }

    return {
      tact,
      bonus,
      penalty,
      notes,
      concealment: concealEval.concealment,
      invisibleActive: concealEval.invisibleActive,
      totalCoverBlocked,
    };
  }, [
    watcherTok,
    actorTok,
    sceneTokens,
    roster,
    gridDpi,
    sceneEnv,
    combat.ambientLight,
    combat.sharedTeamFeat,
    combat.exposedWeaknessCharIds,
    actorProf,
    watcherProf,
    bestiary,
  ]);

  const gunRangeEval = useMemo(() => {
    if (!activeGun) return null;
    return evaluateWeaponRange(activeGun, distGrids, {
      attackerStr: watcherProf?.stats.str,
      isPointBlank: distGrids === 1,
      hasGrenadier: Boolean(watcherProf?.feats.includes('grenadier')),
    });
  }, [activeGun, distGrids, watcherProf?.stats.str, watcherProf?.feats]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const watcherName =
    watcherTok?.state.customName ?? watcherProf?.name ?? watcherTok?.name ?? '准备者';
  const actorName =
    actorTok?.state.customName ?? actorProf?.name ?? actorTok?.name ?? '触发目标';

  const watcherIndex = combat.entries.findIndex((e) => e.tokenId === watcherId);
  const canJumpIn = Boolean(
    combat.active && ready?.active && watcherIndex >= 0 && watcherIndex !== combat.activeIndex
  );
  const roundPrefix = combat.active ? `[第${combat.round}轮] ` : '';

  const gunState = activeGun ? watcherTok?.state.weaponStates[activeGun.id] : undefined;
  const gunMaxAmmo = activeGun?.maxAmmo;
  const gunCurAmmo =
    typeof gunMaxAmmo === 'number'
      ? typeof gunState?.ammo === 'number'
        ? gunState.ammo
        : gunMaxAmmo
      : undefined;
  const gunJammed = Boolean(gunState?.jammed);
  const gunOutOfAmmo = typeof gunCurAmmo === 'number' && gunCurAmmo <= 0;
  const hasGunParry = Boolean(watcherProf?.feats.includes('gun_parry'));
  const canGunParryWithGun = Boolean(
    hasGunParry &&
      activeGun &&
      (activeGun.category === 'handgun' ||
        activeGun.category === 'shotgun' ||
        activeGun.category === 'shotgun_slug')
  );

  // 1. 窗内直接开枪掷骰并交回回合
  const handleResolveShootInModal = async () => {
    if (
      effectiveReadOnly ||
      !canJumpIn ||
      busy ||
      !watcherTok ||
      !activeGun ||
      gunJammed ||
      gunOutOfAmmo ||
      shootTactical?.totalCoverBlocked
    ) {
      return;
    }
    if (!tryClaimEventResolutionLock(eventId || undefined)) return;
    setBusy(true);
    try {
      const skillKey = getFirearmSkillKey(activeGun);
      const skillVal = resolveWeaponSkillValue(activeGun, watcherProf, 20);
      const isPb = distGrids === 1;
      const tactBonus = shootTactical ? shootTactical.bonus : isPb ? 1 : 0;
      const tactPenalty = shootTactical ? shootTactical.penalty : 0;
      const rangePenalty = gunRangeEval?.rangePenaltyDice ?? 0;
      const nextAtkBuff = watcherTok.state.nextAttackBuff;
      const buffBonusDice = Math.max(0, nextAtkBuff?.bonusDice ?? 0);
      const netBonus = Math.min(3, tactBonus + buffBonusDice + (modDice > 0 ? modDice : 0));
      const netPenalty = Math.min(
        3,
        tactPenalty + rangePenalty + (modDice < 0 ? -modDice : 0)
      );

      const hitRoll = rollCoCCheck({
        target: skillVal,
        bonusDice: netBonus,
        penaltyDice: netPenalty,
      });

      const jammedNow = Boolean(activeGun.malfunction && hitRoll.total >= activeGun.malfunction);
      const readyShotSfx = jammedNow
        ? 'gun_empty'
        : resolveGunSfxSlot(activeGun.category, skillKey, activeGun.name);

      const lines: string[] = [];
      const modTags: string[] = shootTactical ? [...shootTactical.notes] : [];
      if (!shootTactical && isPb) modTags.push('抵近 1 格 +1 奖励骰');
      if (rangePenalty > 0) modTags.push(`远距 +${rangePenalty} 惩罚骰`);
      if (modDice > 0) modTags.push(`手动 +${modDice} 奖励骰`);
      if (modDice < 0) modTags.push(`手动 +${-modDice} 惩罚骰`);

      lines.push(
        `射击检定【${activeGun.name}】(${gunRangeEval?.rangeLabel ?? '常规射程'}${
          modTags.length > 0 ? `｜${modTags.join('、')}` : ''
        })：${formatRollSummary(hitRoll)}`
      );

      let ammoNote = '';
      let nextAmmoVal: number | undefined;
      if (typeof gunMaxAmmo === 'number' && typeof gunCurAmmo === 'number') {
        nextAmmoVal = Math.max(0, gunCurAmmo - 1);
        ammoNote = `弹药 ${gunCurAmmo}→${nextAmmoVal}/${gunMaxAmmo}`;
        lines.push(ammoNote);
      }
      if (jammedNow) {
        lines.push(`出目 ${hitRoll.total} ≥ 故障值 ${activeGun.malfunction}：武器卡壳！`);
      }

      const concealmentLevel = shootTactical?.concealment ?? 'none';
      const hasBlindFight = Boolean(watcherProf?.feats.includes('blind_fight'));
      let concealedMiss = false;
      if (!jammedNow && isSuccessLevel(hitRoll.level) && concealmentLevel !== 'none') {
        const missPct = concealmentLevel === 'total_50' ? 50 : 20;
        const cRoll1 = Math.floor(Math.random() * 100) + 1;
        if (cRoll1 <= missPct) {
          if (hasBlindFight) {
            const cRoll2 = Math.floor(Math.random() * 100) + 1;
            if (cRoll2 <= missPct) {
              concealedMiss = true;
              lines.push(
                `隐蔽失手检定 d100=${cRoll1}（【盲战】重投 d100=${cRoll2}）≤ ${missPct}%：子弹偏失！`
              );
            } else {
              lines.push(
                `隐蔽失手检定 d100=${cRoll1} → 【盲战】重投 d100=${cRoll2} > ${missPct}%：穿透隐蔽！`
              );
            }
          } else {
            concealedMiss = true;
            lines.push(`隐蔽失手检定 d100=${cRoll1} ≤ ${missPct}%：子弹偏失！`);
          }
        } else {
          lines.push(`隐蔽失手检定 d100=${cRoll1} > ${missPct}%：穿透隐蔽`);
        }
      }

      let hitLanded = false;
      let actualHpLoss = 0;
      let killedTarget = false;
      let logKind: 'roll' | 'damage' = 'roll';

      if (!jammedNow && isSuccessLevel(hitRoll.level) && !concealedMiss) {
        hitLanded = true;
        logKind = 'damage';
        const dmgExpr = gunRangeEval?.effectiveDamageExpr || activeGun.damage || '1d10';
        const dmgRoll = rollDiceFormula(dmgExpr, watcherProf?.stats.db ?? '0');
        const buffExtraDmg = Math.max(0, nextAtkBuff?.extraDamage ?? 0);
        const totalShootRawDmg = dmgRoll.total + buffExtraDmg;
        const buffDmgNote =
          buffExtraDmg > 0 ? ` + 【${nextAtkBuff?.label || '强化'}】+${buffExtraDmg} => 共 ${totalShootRawDmg}` : '';
        const extremeTag =
          hitRoll.level === 'critical' || hitRoll.level === 'extreme'
            ? activeGun.impale
              ? ' [极难/大成功贯穿，可由 KP 按规则补满伤]'
              : ' [极难/大成功]'
            : '';
        lines.push(`命中！伤害 ${dmgRoll.expression} (${dmgRoll.breakdown}) = ${dmgRoll.total}${buffDmgNote}${extremeTag}`);

        if (actorTok && actorTok.id !== watcherTok.id) {
          const shouldReleaseRing = Boolean(
            watcherTok.state.faction === 'enemy' &&
              actorTok.state.redCircle.active &&
              (!actorTok.state.redCircle.lockerTokenId ||
                actorTok.state.redCircle.lockerTokenId === watcherTok.id)
          );
          const preTargetState = shouldReleaseRing
            ? clearRedCircleFromToken(actorTok.state)
            : actorTok.state;
          const dmgCommit = await commitDamageToToken({
            targetTokenId: actorTok.id,
            targetState: preTargetState,
            targetProfile: actorProf,
            targetName: actorName,
            rawDamage: totalShootRawDmg,
            fromEnemyAttack: watcherTok.state.faction === 'enemy',
            sourceLabel: `${watcherName}·准备射击(${activeGun.name})`,
            combatRound: combat.round,
            combatActive: true,
            roster,
            attacker: {
              tokenId: watcherTok.id,
              name: watcherName,
              faction: watcherTok.state.faction,
            },
          });
          const dmgRes = dmgCommit.outcome;
          actualHpLoss = dmgRes.actualHpLoss;
          killedTarget = actorTok.state.hp > 0 && dmgRes.nextToken.hp <= 0;
          const isEnemyActor = actorTok.state.faction === 'enemy' || actorProf?.kind === 'npc';
          const fogged = isEnemyActor && !isEnemyHpRevealed(actorTok.state.charId, bestiary);
          const hpStatusTxt = fogged
            ? `-${dmgRes.actualHpLoss} HP (伤势：${getWoundFogTier(dmgRes.nextToken.hp, dmgRes.nextToken.maxHp).label})`
            : `-${dmgRes.actualHpLoss} HP (剩余 ${dmgRes.nextToken.hp}/${dmgRes.nextToken.maxHp})`;
          lines.push(`【${actorName}】受损：${dmgRes.notes.join('，') || hpStatusTxt}`);
        }
      } else if (!jammedNow && !concealedMiss) {
        lines.push(`未命中（出目 ${hitRoll.total} / 目标 ${skillVal}）`);
      }

      if (watcherTok.state.faction === 'pc') {
        void recordCombatStat({
          tokenId: watcherTok.id,
          charId: watcherTok.state.charId,
          name: watcherName,
          faction: 'pc',
          delta: {
            ammoSpent: typeof gunMaxAmmo === 'number' ? 1 : 0,
            attacks: 1,
            hits: hitLanded ? 1 : 0,
            damageDealt: actualHpLoss,
            singleHitDamage: actualHpLoss,
            singleHitWeapon: activeGun.name,
            kills: killedTarget ? 1 : 0,
            crits: hitRoll.level === 'critical' ? 1 : 0,
            extremes: hitRoll.level === 'extreme' ? 1 : 0,
            fumbles: hitRoll.level === 'fumble' ? 1 : 0,
          },
        });
      }

      const aggroEvents: Array<{
        actorTokenId: string;
        actorName: string;
        targetTokenId?: string;
        targetName?: string;
        kind: 'damage' | 'sound_light';
        amount: number;
        summary: string;
      }> = [];
      if (!jammedNow) {
        const isLoud =
          activeGun.category === 'shotgun' ||
          activeGun.category === 'shotgun_slug' ||
          activeGun.category === 'rifle';
        aggroEvents.push({
          actorTokenId: watcherTok.id,
          actorName: watcherName,
          targetTokenId: actorTok?.id,
          targetName: actorTok ? actorName : undefined,
          kind: 'sound_light',
          amount: isLoud ? 2 : 1,
          summary:
            activeGun.category === 'shotgun' || activeGun.category === 'shotgun_slug'
              ? '霰弹枪巨响'
              : activeGun.category === 'rifle'
              ? '步枪开火巨响'
              : '火器开火声响',
        });
      }
      if (aggroEvents.length > 0) {
        await recordAggroEventsBatch(aggroEvents);
      }

      const outcomeShort = jammedNow
        ? '卡壳'
        : concealedMiss
        ? '隐蔽失手'
        : hitLanded
        ? `命中${actualHpLoss > 0 ? `(-${actualHpLoss} HP)` : ''}`
        : '未命中';

      await broadcastLog(
        logKind,
        `${roundPrefix}${watcherName} 准备射击【${activeGun.name}】→ ${actorName} => ${outcomeShort}`,
        lines.join('｜'),
        hitRoll,
        false,
        [readyShotSfx]
      );

      await executeReadyJumpInTurn({
        combat,
        index: watcherIndex,
        roster,
        autoReturnToActive: true,
        resolvedNote: `射击【${activeGun.name}】→ ${actorName} (${outcomeShort})`,
        tokenStatePatch: (cur: TokenCombatMetadata) => {
          const prevWs = cur.weaponStates[activeGun.id] ?? {};
          return {
            ...cur,
            aidedAttackBonus: false,
            nextAttackBuff: undefined,
            ambushReady: undefined,
            ambushStealthMeta: undefined,
            weaponStates: {
              ...cur.weaponStates,
              [activeGun.id]: {
                ...prevWs,
                ...(typeof nextAmmoVal === 'number' ? { ammo: nextAmmoVal } : {}),
                ...(jammedNow ? { jammed: true } : {}),
              },
            },
          };
        },
      });

      setResultTitle(`准备射击已结算：${outcomeShort}（回合已自动交回原行动者）`);
      setResultLines(lines);
    } finally {
      setBusy(false);
    }
  };

  // 1B. 【枪反】魂游无伤拦截打断：消耗 1 弹，命中不扣血但强制打断并附加【晕眩】1 轮
  const handleResolveGunParryInModal = async () => {
    if (effectiveReadOnly || !canJumpIn || busy || !watcherTok || !actorTok || !activeGun || !canGunParryWithGun || gunJammed || gunOutOfAmmo) {
      return;
    }
    if (!tryClaimEventResolutionLock(eventId || undefined)) return;
    setBusy(true);
    try {
      const skillKey = getFirearmSkillKey(activeGun);
      const skillVal = resolveWeaponSkillValue(activeGun, watcherProf, 20);
      const autoPenalty = gunRangeEval?.rangePenaltyDice ?? 0;
      const aidedBonus = watcherTok.state.aidedAttackBonus ? 1 : 0;
      const netBonus = Math.min(3, aidedBonus + (modDice > 0 ? modDice : 0));
      const netPenalty = autoPenalty + (modDice < 0 ? -modDice : 0);

      const parryRoll = rollCoCCheck({
        target: skillVal,
        bonusDice: netBonus,
        penaltyDice: netPenalty,
      });
      const jammedNow = Boolean(activeGun.malfunction && parryRoll.total >= activeGun.malfunction);
      const parryShotSfx = jammedNow
        ? 'gun_empty'
        : resolveGunSfxSlot(activeGun.category, skillKey, activeGun.name);

      const lines: string[] = [];
      lines.push(`【枪反】拦截检定【${activeGun.name}】：${formatRollSummary(parryRoll)}`);
      let nextAmmoVal: number | undefined;
      if (typeof gunMaxAmmo === 'number' && typeof gunCurAmmo === 'number') {
        nextAmmoVal = Math.max(0, gunCurAmmo - 1);
        lines.push(`弹药 ${gunCurAmmo}→${nextAmmoVal}/${gunMaxAmmo}`);
      }

      const parrySuccess = !jammedNow && isSuccessLevel(parryRoll.level);
      if (jammedNow) {
        lines.push(`出目 ${parryRoll.total} ≥ 故障值 ${activeGun.malfunction}：武器卡壳，枪反失败！`);
      } else if (parrySuccess) {
        const stunnedActor: TokenCombatMetadata = {
          ...actorTok.state,
          statuses: addOrRefreshStatus(actorTok.state.statuses, {
            id: 'dazed',
            remainingRounds: 1,
          }),
          turn: {
            ...actorTok.state.turn,
            standardUsed: true,
            fullRoundUsed: true,
            turnRecords: [
              ...(actorTok.state.turn.turnRecords ?? []),
              `行动被【${watcherName}】枪反打断并陷入晕眩`,
            ],
          },
        };
        await writeTokenCombat(actorTok.id, () => stunnedActor);
        await syncTokenHud(actorTok.id, stunnedActor, {
          profile: actorProf,
          combatRound: combat.round,
          combatActive: true,
        });
        lines.push(`枪反成功！无伤强行打断【${actorName}】当前行动，并自动附加【晕眩】(1 轮)！`);
        if (watcherTok.state.faction === 'pc') {
          await recordAggroEventsBatch([
            {
              actorTokenId: watcherTok.id,
              actorName: watcherName,
              targetTokenId: actorTok.id,
              targetName: actorName,
              kind: 'control_mech',
              amount: 2,
              summary: '枪反无伤打断并致晕眩',
            },
            {
              actorTokenId: watcherTok.id,
              actorName: watcherName,
              targetTokenId: actorTok.id,
              targetName: actorName,
              kind: 'sound_light',
              amount: activeGun.category === 'shotgun' || activeGun.category === 'shotgun_slug' ? 2 : 1,
              summary: '枪反开火声响',
            },
          ]);
        }
      } else {
        lines.push(`枪反未命中（出目 ${parryRoll.total} / 目标 ${skillVal}），未能打断目标`);
      }

      if (watcherTok.state.faction === 'pc') {
        void recordCombatStat({
          tokenId: watcherTok.id,
          charId: watcherTok.state.charId,
          name: watcherName,
          faction: 'pc',
          delta: {
            ammoSpent: typeof gunMaxAmmo === 'number' ? 1 : 0,
            debuffsApplied: parrySuccess ? 1 : 0,
          },
        });
      }

      const outcomeShort = jammedNow ? '卡壳' : parrySuccess ? '打断+晕眩(1轮)' : '未命中';
      await broadcastLog(
        parrySuccess ? 'status' : 'roll',
        `${roundPrefix}${watcherName} 发动【枪反】(${activeGun.name}) → ${actorName} => ${outcomeShort}`,
        lines.join('｜'),
        parryRoll,
        false,
        [parryShotSfx]
      );

      await executeReadyJumpInTurn({
        combat,
        index: watcherIndex,
        roster,
        autoReturnToActive: true,
        resolvedNote: `枪反【${activeGun.name}】→ ${actorName} (${outcomeShort})`,
        tokenStatePatch: (cur: TokenCombatMetadata) => {
          const prevWs = cur.weaponStates[activeGun.id] ?? {};
          return {
            ...cur,
            aidedAttackBonus: false,
            nextAttackBuff: undefined,
            ambushReady: undefined,
            ambushStealthMeta: undefined,
            weaponStates: {
              ...cur.weaponStates,
              [activeGun.id]: {
                ...prevWs,
                ...(typeof nextAmmoVal === 'number' ? { ammo: nextAmmoVal } : {}),
                ...(jammedNow ? { jammed: true } : {}),
              },
            },
          };
        },
      });

      setResultTitle(`枪反已结算：${outcomeShort}（回合已自动交回原行动者）`);
      setResultLines(lines);
    } finally {
      setBusy(false);
    }
  };

  // 2. 插队并直通对抗窗过骰（同时将先攻提至当前前并自动交回原行动者）
  const handleResolveOpposedInModal = async () => {
    if (effectiveReadOnly || !canJumpIn || busy || !watcherTok || !actorTok) return;
    if (!tryClaimEventResolutionLock(eventId || undefined)) return;
    setBusy(true);
    try {
      const chosenLabel =
        OPPOSED_OPTIONS.find((o) => o.value === activeOpposedKind)?.label ?? '对抗';
      await executeReadyJumpInTurn({
        combat,
        index: watcherIndex,
        roster,
        autoReturnToActive: true,
        resolvedNote: `${chosenLabel} → ${actorName}`,
      });

      const eventId = `ready_opp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const params: Record<string, string> = {
        eventId,
        attackerId: watcherTok.id,
        defenderId: actorTok.id,
        kind: activeOpposedKind,
        reason: `准备动作触发：${ready?.preparedAction || chosenLabel}`,
        weaponId: activeMelee?.id ?? '',
        weaponName: activeMelee?.name ?? '徒手',
        damageExpr: activeMelee?.damage ?? '1d3+db',
      };
      await openExtensionModal('opposed_roll', params);
      try {
        const myId = await OBR.player.getId();
        await emitCrossIframeEvent({
          type: 'OPEN_REACTION_MODAL',
          eventId,
          defenderTokenId: actorTok.id,
          defenderCharId: actorTok.state.charId,
          params,
          senderId: myId,
        });
      } catch {
        // ignore
      }
    } finally {
      setBusy(false);
    }
  };

  // 3. 窗内快捷技能检定并交回回合
  const handleResolveSkillInModal = async () => {
    if (effectiveReadOnly || !canJumpIn || busy || !watcherTok) return;
    if (selectedSkill === 'spot_hidden' && hasStatus(watcherTok.state, 'blinded')) {
      await OBR.notification.show('当前处于【目盲】状态，无法进行视觉侦查', 'WARNING');
      return;
    }
    if (selectedSkill === 'listen' && hasStatus(watcherTok.state, 'deafened')) {
      await OBR.notification.show('当前处于【耳聋】状态，无法进行听觉聆听', 'WARNING');
      return;
    }
    if (!tryClaimEventResolutionLock(eventId || undefined)) return;
    setBusy(true);
    try {
      const skillName = SKILL_LABELS[selectedSkill] ?? selectedSkill;
      const skillVal = watcherProf?.skills[selectedSkill] ?? 25;
      const dazzledPen =
        selectedSkill === 'spot_hidden' && hasStatus(watcherTok.state, 'dazzled') ? 1 : 0;
      const rollRes = rollCoCCheck({
        target: skillVal,
        bonusDice: modDice > 0 ? modDice : 0,
        penaltyDice: Math.min(3, (modDice < 0 ? -modDice : 0) + dazzledPen),
      });
      const summary = formatRollSummary(rollRes);
      const passed = isSuccessLevel(rollRes.level);
      const line = `【${skillName}】(${skillVal}${dazzledPen > 0 ? '｜目眩 +1 惩罚骰' : ''})：${summary}`;

      await broadcastLog(
        'roll',
        `${roundPrefix}${watcherName} 准备动作检定【${skillName}】=> ${passed ? '成功' : '失败'}`,
        `${line}｜预备动作：${ready?.preparedAction || '执行准备动作'}`,
        rollRes
      );

      await executeReadyJumpInTurn({
        combat,
        index: watcherIndex,
        roster,
        autoReturnToActive: true,
        resolvedNote: `${skillName}检定(${passed ? '成功' : '失败'})`,
      });

      setResultTitle(`技能检定已结算：${passed ? '成功' : '失败'}（回合已自动交回原行动者）`);
      setResultLines([line]);
    } finally {
      setBusy(false);
    }
  };

  // 4. 仅插队到行动栏（供移动卡位 / 霰弹锥形等地图交互）
  const handleJumpInOnly = async () => {
    if (effectiveReadOnly || !canJumpIn || busy) return;
    if (!tryClaimEventResolutionLock(eventId || undefined)) return;
    setBusy(true);
    try {
      await executeReadyJumpInTurn({ combat, index: watcherIndex, roster });
      closeModal();
      void openBottomHudPopover().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return (
      <div className="panel">
        <p className="muted">正在读取准备动作状态...</p>
      </div>
    );
  }

  return (
    <div className="panel stack">
      <header className="panel-header">
        <div>
          <h1>准备动作触发：立即结算{effectiveReadOnly ? '（只读观战）' : ''}</h1>
          <div className="muted" style={{ fontSize: 11 }}>
            {effectiveReadOnly
              ? `只读观战：等待准备者【${watcherName}】或 KP 决定是否立即插队执行准备动作`
              : '条件已达成，可直接在窗内过骰结算并自动交回回合（或切至行动栏走位）'}
          </div>
        </div>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      <fieldset
        disabled={effectiveReadOnly}
        style={{ border: 'none', padding: 0, margin: 0, display: 'contents' }}
      >

      <section className="card stack-sm">
        <div style={{ fontSize: 12.5 }}>
          <strong>【{actorName}】</strong> {reason || '触发了准备条件'}！
          {distGrids !== null && (
            <span className="mini-tag" style={{ marginLeft: 6 }}>
              当前格距 {distGrids} 格
            </span>
          )}
        </div>
        <div className="geo-summary" style={{ fontSize: 11.5 }}>
          <div>
            <strong>准备角色：</strong>
            {watcherName}
          </div>
          <div>
            <strong>声明条件：</strong>
            {ready?.triggerText || '触发目标满足条件'}
          </div>
          <div>
            <strong>预备动作：</strong>
            {ready?.preparedAction || '立刻插队执行预备动作'}
          </div>
          <div className="muted" style={{ marginTop: 2 }}>
            插队规则：先攻永久提至当前行动者之前，执行 1 次标准或移动动作（禁整轮）
            {ready?.hadMovedBeforeReady ? '；本轮已移动，禁 5 尺快步' : '；本轮未移动，可附带 5 尺快步'}
          </div>
        </div>

        {resultLines.length > 0 ? (
          <div className="roll-banner stack-sm">
            <div>
              <strong>{resultTitle}</strong>
            </div>
            {resultLines.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
            <div style={{ marginTop: 4 }}>
              <button type="button" className="btn-xs accent" onClick={closeModal}>
                完成并关闭
              </button>
            </div>
          </div>
        ) : !ready?.active ? (
          <div className="muted" style={{ fontSize: 11.5 }}>
            该角色的准备状态已消耗或失效。
          </div>
        ) : watcherIndex === combat.activeIndex ? (
          <div className="muted" style={{ fontSize: 11.5 }}>
            当前已是【{watcherName}】的回合，可直接操作底部动作栏。
          </div>
        ) : (
          <div className="stack-sm" style={{ marginTop: 2 }}>
            <div className="pill-row">
              <button
                type="button"
                className={`btn-xs ${activeTab === 'shoot' ? 'accent' : ''}`}
                disabled={firearms.length === 0}
                onClick={() => setTab('shoot')}
              >
                直接开枪 ({firearms.length})
              </button>
              <button
                type="button"
                className={`btn-xs ${activeTab === 'opposed' ? 'accent' : ''}`}
                disabled={!actorTok}
                onClick={() => setTab('opposed')}
              >
                近战 / 战技对抗
              </button>
              <button
                type="button"
                className={`btn-xs ${activeTab === 'skill' ? 'accent' : ''}`}
                onClick={() => setTab('skill')}
              >
                快捷技能检定
              </button>
            </div>

            {activeTab === 'shoot' && activeGun && (
              <div className="card stack-sm" style={{ padding: 6 }}>
                <div className="form-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <label>枪械</label>
                  <select
                    value={activeGun.id}
                    onChange={(e) => setSelectedGunId(e.target.value)}
                    style={{ flex: 1, minWidth: 140 }}
                  >
                    {firearms.map((w) => {
                      const ws = watcherTok?.state.weaponStates[w.id];
                      const curA =
                        typeof w.maxAmmo === 'number'
                          ? typeof ws?.ammo === 'number'
                            ? ws.ammo
                            : w.maxAmmo
                          : undefined;
                      const ammoStr =
                        !hideWatcherStats && typeof curA === 'number'
                          ? ` [${curA}/${w.maxAmmo}]`
                          : '';
                      const dmgStr = hideWatcherStats ? '' : ` (${w.damage})`;
                      return (
                        <option key={w.id} value={w.id}>
                          {w.name}
                          {dmgStr}
                          {ammoStr}
                          {!hideWatcherStats && ws?.jammed ? ' [卡壳]' : ''}
                        </option>
                      );
                    })}
                  </select>
                  <label>奖惩</label>
                  <select
                    value={modDice}
                    onChange={(e) => setModDice(Number(e.target.value) as -2 | -1 | 0 | 1 | 2)}
                    style={{ width: 84 }}
                  >
                    <option value={2}>+2 奖励骰</option>
                    <option value={1}>+1 奖励骰</option>
                    <option value={0}>无奖惩</option>
                    <option value={-1}>+1 惩罚骰</option>
                    <option value={-2}>+2 惩罚骰</option>
                  </select>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  技能：{SKILL_LABELS[getFirearmSkillKey(activeGun)]} (
                  {hideWatcherStats ? '??' : resolveWeaponSkillValue(activeGun, watcherProf, 20)})｜
                  {gunRangeEval?.rangeLabel ?? '常规射程'}
                  {shootTactical && shootTactical.notes.length > 0
                    ? `｜${shootTactical.notes.join('，')}`
                    : distGrids === 1
                    ? '｜抵近 1 格 +1 奖励骰'
                    : ''}
                  {gunRangeEval && !gunRangeEval.inRange ? '｜超出射程' : ''}
                  {shootTactical?.totalCoverBlocked ? '｜全掩蔽阻挡' : ''}
                </div>
                {activeGun.category === 'shotgun' && (
                  <div className="muted" style={{ fontSize: 10.5 }}>
                    提示：此处为单体直射结算；若要拉 15 尺霰弹锥形，请点下方「仅插队到行动栏」。
                  </div>
                )}
                <button
                  type="button"
                  className="accent full-width"
                  disabled={
                    !canJumpIn ||
                    busy ||
                    gunJammed ||
                    gunOutOfAmmo ||
                    Boolean(shootTactical?.totalCoverBlocked) ||
                    Boolean(gunRangeEval && !gunRangeEval.inRange) ||
                    Boolean(targetReachForShoot && !targetReachForShoot.reachable)
                  }
                  onClick={() => void handleResolveShootInModal()}
                >
                  {busy
                    ? '结算中...'
                    : gunJammed
                    ? '该枪械已卡壳（无法开火）'
                    : gunOutOfAmmo
                    ? '弹药已耗尽（请先换弹）'
                    : shootTactical?.totalCoverBlocked
                    ? '无法直接射击（目标处于全掩蔽）'
                    : targetReachForShoot && !targetReachForShoot.reachable
                    ? `无法直接射击（${targetReachForShoot.reason ?? '超出范围'}）`
                    : gunRangeEval && !gunRangeEval.inRange
                    ? `超出枪械射程（${gunRangeEval.rangeLabel}）`
                    : `插队并直接开枪掷骰 → ${actorName}`}
                </button>
                {canGunParryWithGun && actorTok && (
                  <button
                    type="button"
                    className="btn-xs danger full-width"
                    disabled={!canJumpIn || busy || gunJammed || gunOutOfAmmo}
                    onClick={() => void handleResolveGunParryInModal()}
                  >
                    【枪反】无伤打断，使其陷入【晕眩】1 轮
                  </button>
                )}
              </div>
            )}

            {activeTab === 'opposed' && (
              <div className="card stack-sm" style={{ padding: 6 }}>
                <div className="form-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <label>动作</label>
                  <select
                    value={activeOpposedKind}
                    onChange={(e) => setSelectedOpposedKind(e.target.value)}
                    style={{ flex: 1, minWidth: 160 }}
                  >
                    {OPPOSED_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <label>武器</label>
                  <select
                    value={activeMelee?.id ?? '__unarmed__'}
                    onChange={(e) => setSelectedMeleeId(e.target.value)}
                    style={{ flex: 1, minWidth: 160 }}
                  >
                    {opposedWeapons.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                        {hideWatcherStats ? '' : ` (${w.damage})`}
                      </option>
                    ))}
                    <option value="__unarmed__">
                      徒手{hideWatcherStats ? '' : ' (1d3+db)'}
                    </option>
                  </select>
                </div>
                <button
                  type="button"
                  className="accent full-width"
                  disabled={
                    !canJumpIn ||
                    busy ||
                    !actorTok ||
                    Boolean(targetReachForOpposed && !targetReachForOpposed.reachable)
                  }
                  onClick={() => void handleResolveOpposedInModal()}
                >
                  {busy
                    ? '正在打开对抗窗...'
                    : targetReachForOpposed && !targetReachForOpposed.reachable
                    ? `目标超出当前动作触及范围（${targetReachForOpposed.reason ?? '超出范围'}）`
                    : `插队并立刻进入对抗过骰 → ${actorName}`}
                </button>
              </div>
            )}

            {activeTab === 'skill' && (
              <div className="card stack-sm" style={{ padding: 6 }}>
                <div className="form-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <label>技能</label>
                  <select
                    value={selectedSkill}
                    onChange={(e) => setSelectedSkill(e.target.value as SkillKey)}
                    style={{ flex: 1, minWidth: 140 }}
                  >
                    {QUICK_SKILL_KEYS.map((sk) => (
                      <option key={sk} value={sk}>
                        {SKILL_LABELS[sk]} ({hideWatcherStats ? '??' : watcherProf?.skills[sk] ?? 25})
                      </option>
                    ))}
                  </select>
                  <label>奖惩</label>
                  <select
                    value={modDice}
                    onChange={(e) => setModDice(Number(e.target.value) as -2 | -1 | 0 | 1 | 2)}
                    style={{ width: 84 }}
                  >
                    <option value={2}>+2 奖励骰</option>
                    <option value={1}>+1 奖励骰</option>
                    <option value={0}>无奖惩</option>
                    <option value={-1}>+1 惩罚骰</option>
                    <option value={-2}>+2 惩罚骰</option>
                  </select>
                </div>
                <button
                  type="button"
                  className="accent full-width"
                  disabled={!canJumpIn || busy}
                  onClick={() => void handleResolveSkillInModal()}
                >
                  {busy ? '检定中...' : `插队并直接投掷【${SKILL_LABELS[selectedSkill]}】`}
                </button>
              </div>
            )}

            <div className="pill-row" style={{ marginTop: 4, justifyContent: 'space-between' }}>
              <button
                type="button"
                className="btn-xs"
                disabled={!canJumpIn || busy}
                title="需要地图移动卡位、拉霰弹锥形或使用道具时，可切回底部动作栏手动操作"
                onClick={() => void handleJumpInOnly()}
              >
                切到行动栏手动操作（走位/霰弹锥形）
              </button>
              <button type="button" className="btn-xs" disabled={busy} onClick={closeModal}>
                暂不触发（保留准备）
              </button>
            </div>
          </div>
        )}
      </section>
      </fieldset>
    </div>
  );
}
