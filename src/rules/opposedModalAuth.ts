import type { CharacterProfile, RoomBestiaryMetadata, RoomRosterMetadata } from '../types/metadata';
import { getAnimalOwnerCharId } from './handEquipment';

export type OpposedViewerRole =
  | 'gm'
  | 'attacker'
  | 'defender'
  | 'ally_aoo_waiter'
  | 'spectator';

export interface OpposedModalAuthInput {
  modalMode: 'aoo_prompt' | 'opposed_roll';
  initialReadOnly: boolean;
  isGm: boolean;
  claimedCharIds: string[];
  attackerCharId?: string;
  attackerOwnerCharId?: string;
  attackerFaction?: 'pc' | 'enemy' | 'neutral' | 'npc';
  attackerKind?: 'pc' | 'npc' | 'animal';
  attackerName: string;
  defenderCharId?: string;
  defenderOwnerCharId?: string;
  defenderFaction?: 'pc' | 'enemy' | 'neutral' | 'npc';
  defenderKind?: 'pc' | 'npc' | 'animal';
  defenderName: string;
  defenderReactionLocked?: boolean;
  threateningAttackerCharIds?: string[];
  remainingAttackerCharIds?: string[];
  allAoODone?: boolean;
  moverBlockedByAoO?: boolean;
  hasPauseId?: boolean;
  attackerSkillsUnlocked?: boolean;
  defenderSkillsUnlocked?: boolean;
}

export interface OpposedModalAuthResult {
  viewerRole: OpposedViewerRole;
  isEffectiveReadOnly: boolean;
  /** 借机模式下，本端仅为被借机方（而非当前借机单位控制者或 KP） */
  isDefenderOnlyInAoO: boolean;
  canEditAttacker: boolean;
  canEditDefender: boolean;
  canSwitchAttackerTab: boolean;
  canSwitchDefenderTarget: boolean;
  canExecuteRoll: boolean;
  canPassCurrentAoO: boolean;
  canPassAllAoOAndResume: boolean;
  canConfirmMoveAfterAoO: boolean;
  hideAttackerStats: boolean;
  hideDefenderStats: boolean;
  windowTitle: string;
}

export function canPlayerControlChar(
  isGm: boolean,
  claimedCharIds: readonly string[],
  charId?: string,
  animalOwnerCharId?: string
): boolean {
  if (isGm) return true;
  if (charId && claimedCharIds.includes(charId)) return true;
  if (animalOwnerCharId && claimedCharIds.includes(animalOwnerCharId)) return true;
  return false;
}

export function isBestiaryBaseSkillsUnlocked(
  charId: string | undefined,
  bestiary: RoomBestiaryMetadata
): boolean {
  if (!charId) return false;
  const unlocked = bestiary.entries[charId]?.unlockedIds;
  if (!unlocked) return false;
  return unlocked.includes('base_skills') || unlocked.includes('skills');
}

export function resolveOpposedModalAuth(input: OpposedModalAuthInput): OpposedModalAuthResult {
  const isAoOMode = input.modalMode === 'aoo_prompt';
  const ownsAttacker = canPlayerControlChar(
    input.isGm,
    input.claimedCharIds,
    input.attackerCharId,
    input.attackerOwnerCharId
  );
  const ownsDefender = canPlayerControlChar(
    input.isGm,
    input.claimedCharIds,
    input.defenderCharId,
    input.defenderOwnerCharId
  );

  const threateningCids = input.threateningAttackerCharIds ?? [];
  const remainingCids = input.remainingAttackerCharIds ?? [];
  const ownsAnyThreateningAttacker =
    input.isGm || threateningCids.some((cid) => cid && input.claimedCharIds.includes(cid));

  const isEffectiveReadOnly =
    input.initialReadOnly ||
    (!input.isGm && !ownsAttacker && !ownsDefender && !(isAoOMode && ownsAnyThreateningAttacker));

  const viewerRole: OpposedViewerRole = input.initialReadOnly
    ? 'spectator'
    : input.isGm
    ? 'gm'
    : ownsAttacker
    ? 'attacker'
    : ownsDefender
    ? 'defender'
    : isAoOMode && ownsAnyThreateningAttacker
    ? 'ally_aoo_waiter'
    : 'spectator';

  const canEditAttacker = !isEffectiveReadOnly && ownsAttacker;
  const canEditDefender = !isEffectiveReadOnly && ownsDefender;
  const isDefenderOnlyInAoO = isAoOMode && !canEditAttacker && canEditDefender;

  const isEnemyAttacker =
    input.attackerFaction === 'enemy' || input.attackerKind === 'npc';
  const isEnemyDefender =
    input.defenderFaction === 'enemy' || input.defenderKind === 'npc';

  const canSwitchAttackerTab =
    !isEffectiveReadOnly &&
    (input.isGm || (isAoOMode ? ownsAnyThreateningAttacker : canEditAttacker));
  const canSwitchDefenderTarget = !isEffectiveReadOnly && !isAoOMode && (input.isGm || canEditAttacker);

  // 借机模式下：是否出击必须由当前借机方（或 KP）决定，被借机方仅选应对方式
  // 常规对抗下：KP、受击守方均可点击结算；PC 主动攻击敌方 NPC（或目标已不可反应）时攻方亦可直接点击结算
  const canExecuteRoll = isEffectiveReadOnly
    ? false
    : isAoOMode
    ? canEditAttacker
    : input.isGm ||
      canEditDefender ||
      (canEditAttacker && (isEnemyDefender || Boolean(input.defenderReactionLocked)));

  const canPassCurrentAoO = !isEffectiveReadOnly && isAoOMode && canEditAttacker;

  const ownsAllRemainingAttackers =
    remainingCids.length > 0 &&
    remainingCids.every((cid) => Boolean(cid && input.claimedCharIds.includes(cid)));

  const canPassAllAoOAndResume =
    !isEffectiveReadOnly &&
    isAoOMode &&
    Boolean(input.hasPauseId) &&
    !input.allAoODone &&
    !input.moverBlockedByAoO &&
    (input.isGm || ownsAllRemainingAttackers);

  const canConfirmMoveAfterAoO =
    !isEffectiveReadOnly &&
    isAoOMode &&
    Boolean(input.hasPauseId) &&
    (Boolean(input.allAoODone) || Boolean(input.moverBlockedByAoO)) &&
    (input.isGm || canEditDefender || canEditAttacker);

  const hideAttackerStats =
    !input.isGm &&
    !ownsAttacker &&
    isEnemyAttacker &&
    !input.attackerSkillsUnlocked;

  const hideDefenderStats =
    !input.isGm &&
    !ownsDefender &&
    isEnemyDefender &&
    !input.defenderSkillsUnlocked;

  let windowTitle: string;
  if (isEffectiveReadOnly) {
    windowTitle = isAoOMode
      ? `[观战只读] 借机拦截：${input.attackerName} → ${input.defenderName}`
      : `[观战只读] 近战与战技对抗`;
  } else if (isAoOMode) {
    if (isDefenderOnlyInAoO) {
      windowTitle = input.hasPauseId
        ? `移动被借机：${input.defenderName}`
        : `被借机应对：${input.defenderName}`;
    } else if (input.isGm) {
      windowTitle = input.hasPauseId ? '借机攻击：移动拦截' : '借机攻击裁定';
    } else {
      windowTitle = input.hasPauseId
        ? `发动借机拦截：${input.attackerName}`
        : `发动借机裁定：${input.attackerName}`;
    }
  } else if (!input.isGm && canEditDefender && !canEditAttacker) {
    windowTitle = `受击反应：${input.defenderName}`;
  } else {
    windowTitle = '近战与战技对抗';
  }

  return {
    viewerRole,
    isEffectiveReadOnly,
    isDefenderOnlyInAoO,
    canEditAttacker,
    canEditDefender,
    canSwitchAttackerTab,
    canSwitchDefenderTarget,
    canExecuteRoll,
    canPassCurrentAoO,
    canPassAllAoOAndResume,
    canConfirmMoveAfterAoO,
    hideAttackerStats,
    hideDefenderStats,
    windowTitle,
  };
}

/**
 * 校验个人专属结算弹窗（仇恨锁定 POW、50% 重伤、100% 疯狂发作、濒死检定、高空坠落）的操作权限
 */
export function canOperatePersonalModal(opts: {
  isGm: boolean;
  readOnlyParam?: boolean;
  claimedCharIds: readonly string[];
  targetCharId?: string;
  roster?: RoomRosterMetadata;
}): boolean {
  if (opts.readOnlyParam) return false;
  if (opts.isGm) return true;
  if (!opts.targetCharId) return false;
  const prof: CharacterProfile | undefined = opts.roster?.characters[opts.targetCharId];
  const ownerCid = prof?.kind === 'animal' ? getAnimalOwnerCharId(prof) : undefined;
  return canPlayerControlChar(false, opts.claimedCharIds, opts.targetCharId, ownerCid);
}

/**
 * 范围闪避弹窗：在非 KP 视角下过滤未唤醒/对玩家隐藏的静物棋子，防止补选下拉框剧透
 */
export function filterVisibleAoeCandidateTokens<
  T extends {
    id: string;
    state: {
      hiddenFromPlayers?: boolean;
      hp?: number;
      faction?: string;
      extraBadges?: string[];
      seizedByTokenId?: string;
    };
  }
>(
  tokens: readonly T[],
  targetIds: readonly string[],
  isGm: boolean,
  hiddenEntryTokenIds: ReadonlySet<string>
): T[] {
  const inSet = new Set(targetIds);
  return tokens.filter((t) => {
    if (inSet.has(t.id)) return false;
    if ((t.state.extraBadges ?? []).includes('dead')) return false;
    if (t.state.faction === 'enemy' && typeof t.state.hp === 'number' && t.state.hp <= 0) {
      return false;
    }
    if (t.state.seizedByTokenId) return false;
    if (!isGm && (t.state.hiddenFromPlayers || hiddenEntryTokenIds.has(t.id))) {
      return false;
    }
    return true;
  });
}
