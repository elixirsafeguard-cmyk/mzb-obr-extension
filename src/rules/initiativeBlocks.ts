import type {
  InitiativeEntry,
  SceneCombatMetadata,
  TokenCombatMetadata,
} from '../types/metadata';

export interface ContiguousFactionBlock {
  blockId: number;
  faction: 'pc' | 'enemy' | 'neutral';
  startIndex: number;
  endIndex: number;
  entryIndices: number[];
  tokenIds: string[];
}

/** 识别先攻队列中所有同阵营连续相邻区块（长度 >= 2） */
export function detectContiguousBlocks(entries: InitiativeEntry[]): ContiguousFactionBlock[] {
  const blocks: ContiguousFactionBlock[] = [];
  let blockId = 1;
  let i = 0;

  while (i < entries.length) {
    const faction = entries[i].faction;
    const start = i;
    const entryIndices: number[] = [];
    const tokenIds: string[] = [];
    while (i < entries.length && entries[i].faction === faction) {
      entryIndices.push(i);
      tokenIds.push(entries[i].tokenId);
      i += 1;
    }
    if (entryIndices.length >= 2) {
      blocks.push({
        blockId,
        faction,
        startIndex: start,
        endIndex: i - 1,
        entryIndices,
        tokenIds,
      });
      blockId += 1;
    }
  }

  return blocks;
}

export function hasUnitSpentTurnActions(state?: TokenCombatMetadata): boolean {
  if (!state) return false;
  const t = state.turn;
  return Boolean(
    t.standardUsed ||
      t.moveUsed ||
      t.fullRoundUsed ||
      t.usedStandardAsMove ||
      t.distanceMoved > 0
  );
}

export interface ActiveBlockSwapInfo {
  activeBlock: ContiguousFactionBlock | null;
  currentHasActed: boolean;
  canSwap: boolean;
  candidates: Array<{ index: number; entry: InitiativeEntry }>;
}

/** 计算当前行动位所在相邻区块内可一键换先手的后续同伴列表 */
export function getActiveBlockSwapCandidates(params: {
  combat: SceneCombatMetadata;
  activeTokenState?: TokenCombatMetadata;
  isGm: boolean;
  sceneTokens?: Record<string, { state: TokenCombatMetadata }>;
}): ActiveBlockSwapInfo {
  const { combat, activeTokenState, isGm, sceneTokens } = params;
  if (!combat.active || combat.entries.length < 2) {
    return { activeBlock: null, currentHasActed: false, canSwap: false, candidates: [] };
  }

  const activeEntry = combat.entries[combat.activeIndex];
  if (!activeEntry) {
    return { activeBlock: null, currentHasActed: false, canSwap: false, candidates: [] };
  }

  const blocks = detectContiguousBlocks(combat.entries);
  const activeBlock =
    blocks.find((b) => combat.activeIndex >= b.startIndex && combat.activeIndex <= b.endIndex) ??
    null;

  if (!activeBlock) {
    return { activeBlock: null, currentHasActed: false, canSwap: false, candidates: [] };
  }

  const currentHasActed = hasUnitSpentTurnActions(activeTokenState);
  const isSurpriseRound = combat.round === 0;
  const surprisedSet = new Set((combat as { surprisedTokenIds?: string[] }).surprisedTokenIds ?? []);

  if (
    isSurpriseRound &&
    (activeEntry.actedInSurprise ||
      surprisedSet.has(activeEntry.tokenId) ||
      Boolean(activeTokenState?.turn.flatFooted.surprise))
  ) {
    return { activeBlock, currentHasActed, canSwap: false, candidates: [] };
  }

  const seenKeys = new Set<string>();
  const candidates: Array<{ index: number; entry: InitiativeEntry }> = [];
  for (let idx = combat.activeIndex + 1; idx <= activeBlock.endIndex; idx += 1) {
    const entry = combat.entries[idx];
    if (!entry) continue;
    if (entry.hiddenFromPlayers) continue;
    if (entry.tokenId === activeEntry.tokenId) continue;
    if (entry.charId && activeEntry.charId && entry.charId === activeEntry.charId) continue;
    const candTok = sceneTokens ? sceneTokens[entry.tokenId] : undefined;
    if (sceneTokens && !candTok) continue;
    if (candTok?.state.hiddenFromPlayers || candTok?.state.seizedByTokenId) continue;
    if (
      candTok &&
      candTok.state.hp <= 0 &&
      (entry.faction === 'enemy' || (candTok.state.extraBadges ?? []).includes('dead'))
    ) {
      continue;
    }
    if (
      isSurpriseRound &&
      (entry.actedInSurprise ||
        surprisedSet.has(entry.tokenId) ||
        Boolean(candTok?.state.turn.flatFooted.surprise))
    ) {
      continue;
    }
    const dedupKey = entry.charId ? `char:${entry.charId}` : `tok:${entry.tokenId}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    candidates.push({ index: idx, entry });
  }

  const canSwap =
    candidates.length > 0 && (isGm || (activeBlock.faction === 'pc' && !currentHasActed));

  return {
    activeBlock,
    currentHasActed,
    canSwap,
    candidates,
  };
}

/**
 * 在同区块内将后续顺位 targetIndex 提到当前 activeIndex 先动；
 * 原 activeIndex 顺延至 activeIndex + 1，区块边界与每人本轮行动次数严格守恒。
 */
export function swapBlockEntryToActive(
  entries: InitiativeEntry[],
  activeIndex: number,
  targetIndex: number
): InitiativeEntry[] {
  if (
    activeIndex < 0 ||
    targetIndex <= activeIndex ||
    targetIndex >= entries.length
  ) {
    return entries;
  }
  const next = [...entries];
  const [picked] = next.splice(targetIndex, 1);
  next.splice(activeIndex, 0, { ...picked, isDelayed: false });
  return next;
}
