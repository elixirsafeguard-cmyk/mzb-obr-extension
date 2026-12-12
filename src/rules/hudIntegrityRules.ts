import {
  META_KEYS,
  type HudAttachmentMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';

export const LEGACY_HUD_META_KEYS = [
  'com.mencius.combat.status/badge',
  'com.mencius.combat.status/barPart',
  'com.mencius.combat.status/stressPart',
] as const;

export interface MinimalSceneItemForHudAudit {
  id: string;
  layer: string;
  position: { x: number; y: number };
  rotation?: number;
  attachedTo?: string;
  zIndex?: number;
  metadata: Record<string, unknown>;
  image?: { width: number; height: number };
  grid?: { dpi: number; offset?: { x: number; y: number } };
  scale?: { x: number; y: number };
}

export interface HudIntegrityReport {
  /** 父棋子已被删除、或父棋子已处于对玩家隐藏态、或并发双写产生的多余旧批次 HUD 附件 ID */
  orphanOrDuplicateHudIds: string[];
  /** 缺失血条、或血条与棋子当前位置发生脱钩偏移、需自动重新对齐重绘的存活棋子 ID */
  desyncedTokenIds: string[];
}

export function computeExpectedHpBarAnchor(
  token: MinimalSceneItemForHudAudit,
  barPos: 'tight' | 'under_name' | undefined,
  sceneDpi: number
): { barLeft: number; barTop: number; tokenSize: number } {
  const safeDpi = Math.max(10, sceneDpi || 150);
  let tokenSize = safeDpi;
  let centerX = token.position.x;
  let centerY = token.position.y;
  if (
    token.image &&
    token.image.width > 0 &&
    token.image.height > 0 &&
    token.grid &&
    token.grid.dpi > 0
  ) {
    const rawSx = token.scale?.x ?? 1;
    const rawSy = token.scale?.y ?? 1;
    const sx = Math.abs(rawSx);
    const sy = Math.abs(rawSy);
    const wWorld = (token.image.width / token.grid.dpi) * safeDpi * sx;
    const hWorld = (token.image.height / token.grid.dpi) * safeDpi * sy;
    if (wWorld > 10 && hWorld > 10) {
      tokenSize = Math.min(wWorld, hWorld);
    }
    const ox = token.grid.offset?.x ?? token.image.width / 2;
    const oy = token.grid.offset?.y ?? token.image.height / 2;
    const dx = ((token.image.width / 2 - ox) / token.grid.dpi) * safeDpi * rawSx;
    const dy = ((token.image.height / 2 - oy) / token.grid.dpi) * safeDpi * rawSy;
    const rad = ((token.rotation ?? 0) * Math.PI) / 180;
    centerX += dx * Math.cos(rad) - dy * Math.sin(rad);
    centerY += dx * Math.sin(rad) + dy * Math.cos(rad);
  }
  const px = tokenSize / 128;
  const barW = 110 * px;
  const barLeft = centerX - barW / 2;
  const barTop =
    centerY + tokenSize * ((barPos ?? 'tight') === 'under_name' ? 0.68 : 0.425);
  return { barLeft, barTop, tokenSize };
}

/**
 * 纯函数审计全场棋子与 HUD 附件完整性：
 * 1. 识别父棋子已删除/解绑、或父棋子处于隐匿伪装态的孤儿血条与旧版附件；
 * 2. 识别多端并发双写同一棋子产生的重复批次（保留最新一批次，清理其余重复项）；
 * 3. 识别可见已绑定棋子缺失血条、或程序化位移/防作弊拉回导致血条留在原地的坐标脱钩棋子。
 */
export function inspectSceneHudIntegrity(params: {
  items: readonly MinimalSceneItemForHudAudit[];
  sceneDpi: number;
  hiddenEntryTokenIds?: ReadonlySet<string>;
}): HudIntegrityReport {
  const { items, sceneDpi, hiddenEntryTokenIds } = params;
  const safeDpi = Math.max(10, sceneDpi || 150);

  const boundTokens = new Map<
    string,
    {
      item: MinimalSceneItemForHudAudit;
      state: TokenCombatMetadata;
      isHidden: boolean;
    }
  >();
  const allCharacterIds = new Set<string>();

  for (const it of items) {
    if (it.layer !== 'CHARACTER') continue;
    allCharacterIds.add(it.id);
    const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (st && st.version === 1) {
      const isHidden = Boolean(st.hiddenFromPlayers || hiddenEntryTokenIds?.has(it.id));
      boundTokens.set(it.id, { item: it, state: st, isHidden });
    }
  }

  const orphanOrDuplicateSet = new Set<string>();
  const hudByOwner = new Map<
    string,
    Array<{ item: MinimalSceneItemForHudAudit; tag: HudAttachmentMetadata }>
  >();

  for (const it of items) {
    const tag = it.metadata?.[META_KEYS.HUD_PART] as HudAttachmentMetadata | undefined;
    if (tag && typeof tag.ownerId === 'string') {
      const owner = boundTokens.get(tag.ownerId);
      if (!owner || owner.isHidden) {
        orphanOrDuplicateSet.add(it.id);
        continue;
      }
      if (it.attachedTo && it.attachedTo !== tag.ownerId) {
        orphanOrDuplicateSet.add(it.id);
        continue;
      }
      let arr = hudByOwner.get(tag.ownerId);
      if (!arr) {
        arr = [];
        hudByOwner.set(tag.ownerId, arr);
      }
      arr.push({ item: it, tag });
      continue;
    }

    if (it.layer === 'ATTACHMENT') {
      const hasLegacy = LEGACY_HUD_META_KEYS.some((lk) => Boolean(it.metadata?.[lk]));
      if (hasLegacy) {
        if (!it.attachedTo || !allCharacterIds.has(it.attachedTo)) {
          orphanOrDuplicateSet.add(it.id);
        } else {
          const owner = boundTokens.get(it.attachedTo);
          if (owner?.isHidden) {
            orphanOrDuplicateSet.add(it.id);
          }
        }
      }
    }
  }

  const desyncedSet = new Set<string>();

  for (const [tokenId, owner] of boundTokens.entries()) {
    if (owner.isHidden) continue;
    const parts = hudByOwner.get(tokenId) ?? [];
    if (parts.length === 0) {
      desyncedSet.add(tokenId);
      continue;
    }

    // 1. 多客户端并发双写去重：若存在多个 batchId（或同一 part 重复出现），仅保留时间戳/zIndex 最新的一批
    const batchRanks = new Map<string, number>();
    for (const p of parts) {
      const bKey = p.tag.batchId ?? '__unbatched__';
      const rank = Math.max(p.tag.createdAt ?? 0, p.item.zIndex ?? 0);
      const prev = batchRanks.get(bKey) ?? -1;
      if (rank > prev) batchRanks.set(bKey, rank);
    }

    let keptParts = parts;
    if (batchRanks.size > 1) {
      let bestBatch = '__unbatched__';
      let bestRank = -1;
      for (const [bKey, rank] of batchRanks.entries()) {
        if (rank > bestRank) {
          bestRank = rank;
          bestBatch = bKey;
        }
      }
      keptParts = [];
      for (const p of parts) {
        const bKey = p.tag.batchId ?? '__unbatched__';
        if (bKey !== bestBatch) {
          orphanOrDuplicateSet.add(p.item.id);
        } else {
          keptParts.push(p);
        }
      }
    }

    // 对无 batchId 的历史附件按 part 去重（例如两个 hp_bg 重叠，保留 zIndex 较大的一个）
    const bestByPart = new Map<string, { item: MinimalSceneItemForHudAudit; tag: HudAttachmentMetadata }>();
    for (const p of keptParts) {
      const existing = bestByPart.get(p.tag.part);
      if (!existing) {
        bestByPart.set(p.tag.part, p);
      } else {
        const curRank = Math.max(p.tag.createdAt ?? 0, p.item.zIndex ?? 0);
        const prevRank = Math.max(existing.tag.createdAt ?? 0, existing.item.zIndex ?? 0);
        if (curRank >= prevRank) {
          orphanOrDuplicateSet.add(existing.item.id);
          bestByPart.set(p.tag.part, p);
        } else {
          orphanOrDuplicateSet.add(p.item.id);
        }
      }
    }

    // 2. 检查血条底框 hp_bg 是否存在且紧跟在父棋子脚下（防止程序化位移或防作弊拉回导致血条留在原地）
    const hpBg = bestByPart.get('hp_bg');
    if (!hpBg) {
      desyncedSet.add(tokenId);
      continue;
    }

    const expected = computeExpectedHpBarAnchor(
      owner.item,
      owner.state.barPos,
      safeDpi
    );
    const hasExactRel =
      typeof hpBg.tag.relX === 'number' &&
      Number.isFinite(hpBg.tag.relX) &&
      typeof hpBg.tag.relY === 'number' &&
      Number.isFinite(hpBg.tag.relY);
    const expectedX = hasExactRel
      ? owner.item.position.x + hpBg.tag.relX!
      : expected.barLeft;
    const expectedY = hasExactRel
      ? owner.item.position.y + hpBg.tag.relY!
      : expected.barTop;
    const drift = Math.hypot(
      hpBg.item.position.x - expectedX,
      hpBg.item.position.y - expectedY
    );
    const maxTolerance = hasExactRel
      ? Math.max(16, safeDpi * 0.16)
      : Math.max(36, Math.max(safeDpi, expected.tokenSize) * 0.45);
    if (drift > maxTolerance) {
      desyncedSet.add(tokenId);
    }
  }

  return {
    orphanOrDuplicateHudIds: Array.from(orphanOrDuplicateSet),
    desyncedTokenIds: Array.from(desyncedSet),
  };
}
