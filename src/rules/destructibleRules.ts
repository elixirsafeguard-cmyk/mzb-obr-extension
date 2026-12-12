import OBR, { isShape } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type BreakDifficulty,
  type DestructibleEnvState,
  type DestructibleKind,
  type EnvTagMetadata,
} from '../types/metadata';
import {
  clearDestructibleHud,
  getDestructibleEffectiveHardness,
  isDestructibleBroken,
  syncDestructibleHud,
} from '../obr/destructibleHudRenderer';
import { spawnMediumOnObjectDestroyed } from '../obr/destroySpawn';

export interface DestructiblePreset {
  id: string;
  label: string;
  kind: DestructibleKind;
  hp: number;
  hardness: number;
  breakDiff: BreakDifficulty;
  onDestroy: 'delete' | 'rubble';
  suggestedWallKind?: 'solid' | 'low_wall' | 'door_closed';
}

export const DESTRUCTIBLE_PRESETS: DestructiblePreset[] = [
  {
    id: 'thin_wood_door',
    label: '薄木门/浴室门',
    kind: 'door',
    hp: 10,
    hardness: 1,
    breakDiff: 'regular',
    onDestroy: 'delete',
    suggestedWallKind: 'door_closed',
  },
  {
    id: 'heavy_wood_door',
    label: '实木门/强化门',
    kind: 'door',
    hp: 18,
    hardness: 2,
    breakDiff: 'hard',
    onDestroy: 'delete',
    suggestedWallKind: 'door_closed',
  },
  {
    id: 'wood_cover',
    label: '木桌/吧台/矮箱',
    kind: 'cover',
    hp: 12,
    hardness: 1,
    breakDiff: 'regular',
    onDestroy: 'rubble',
    suggestedWallKind: 'low_wall',
  },
  {
    id: 'glass_window',
    label: '玻璃窗/玻璃柜',
    kind: 'cover',
    hp: 4,
    hardness: 0,
    breakDiff: 'regular',
    onDestroy: 'delete',
    suggestedWallKind: 'low_wall',
  },
  {
    id: 'heavy_shelf',
    label: '沉重书柜/柜台',
    kind: 'cover',
    hp: 20,
    hardness: 2,
    breakDiff: 'hard',
    onDestroy: 'rubble',
    suggestedWallKind: 'solid',
  },
  {
    id: 'lock_chain',
    label: '门锁/锁链/铁闩',
    kind: 'obstacle',
    hp: 8,
    hardness: 4,
    breakDiff: 'extreme',
    onDestroy: 'delete',
  },
  {
    id: 'iron_door',
    label: '防盗铁门/铁栅栏',
    kind: 'door',
    hp: 30,
    hardness: 5,
    breakDiff: 'extreme',
    onDestroy: 'delete',
    suggestedWallKind: 'door_closed',
  },
  {
    id: 'stone_wall',
    label: '砖墙/承重石柱',
    kind: 'obstacle',
    hp: 45,
    hardness: 6,
    breakDiff: 'impossible',
    onDestroy: 'rubble',
    suggestedWallKind: 'solid',
  },
];

export const BREAK_DIFF_LABELS: Record<BreakDifficulty, string> = {
  regular: '常规 STR',
  hard: '困难 STR',
  extreme: '极难 STR',
  impossible: '无法徒手撞开',
};

export interface DestructibleDamageResult {
  label: string;
  rawDamage: number;
  afterRanged: number;
  hardnessUsed: number;
  actualLoss: number;
  nextHp: number;
  maxHp: number;
  justBroken: boolean;
  nowDestroyed: boolean;
  deleted: boolean;
  notes: string[];
}

function buildDestroyedOrDamagedEnvTag(
  prevTag: EnvTagMetadata,
  nextHp: number
): { nextTag: EnvTagMetadata; justBroken: boolean; nowDestroyed: boolean; stateNotes: string[] } {
  const prevD = prevTag.destructible!;
  const wasBroken = isDestructibleBroken(prevD.hp, prevD.maxHp);
  const nowDestroyed = nextHp <= 0;
  const nowBroken = !nowDestroyed && isDestructibleBroken(nextHp, prevD.maxHp);
  const justBroken = nowBroken && !wasBroken;

  const origWall =
    prevD.originalWallKind ??
    (prevTag.wallKind === 'solid' ||
    prevTag.wallKind === 'low_wall' ||
    prevTag.wallKind === 'door_closed'
      ? prevTag.wallKind
      : undefined);

  const nextD: DestructibleEnvState = {
    ...prevD,
    hp: Math.max(0, nextHp),
    originalWallKind: origWall,
    brokenNotified: prevD.brokenNotified || nowBroken,
    destroyed: nowDestroyed,
  };

  const nextTag: EnvTagMetadata = {
    ...prevTag,
    destructible: nextD,
    ...(nowDestroyed && prevTag.prop
      ? {
          prop: {
            ...prevTag.prop,
            hitsTaken: Math.max(prevTag.prop.reinforced ? 2 : 1, prevTag.prop.hitsTaken + 1),
            destroyed: true,
          },
        }
      : {}),
  };
  const stateNotes: string[] = [];

  if (nowDestroyed) {
    if (prevD.onDestroy === 'rubble') {
      if (prevD.kind === 'door') {
        nextTag.wallKind = 'door_open';
      } else {
        delete nextTag.wallKind;
      }
      nextTag.coverOverride = 'none';
      nextTag.difficultTerrain = true;
      nextTag.terrainLabel = `${prevD.label}残骸`;
      stateNotes.push('[已摧毁] 掩蔽失效，原地残骸已转为困难地形');
    } else {
      stateNotes.push('[已摧毁] 物件与耐久条已从地图自动移除');
    }
  } else if (justBroken) {
    if (origWall === 'door_closed' || origWall === 'solid') {
      nextTag.wallKind = 'low_wall';
      delete nextTag.coverOverride;
      stateNotes.push(
        prevD.kind === 'door'
          ? '[破洞] 耐久≤50%！门板劈出破洞（降为半掩体，视线贯通且可伸手拧锁；蛮力破门 +1 奖励骰）'
          : '[破损] 耐久≤50%！全掩体降级为半掩体（蛮力破坏 +1 奖励骰）'
      );
    } else if (origWall === 'low_wall' || prevD.kind === 'cover') {
      stateNotes.push('[破损，硬度0] 耐久≤50%！掩体摇摇欲坠，有效硬度已归 0（蛮力破坏 +1 奖励骰）');
    } else {
      stateNotes.push('[破损] 耐久≤50%（蛮力破坏 +1 奖励骰）');
    }
  }

  return { nextTag, justBroken, nowDestroyed, stateNotes };
}

export async function applyDestructibleDamageToScene(
  itemId: string,
  rawDamage: number,
  opts: { isRanged: boolean; toolBypass: boolean; isStray?: boolean }
): Promise<DestructibleDamageResult | null> {
  const found = await OBR.scene.items.getItems([itemId]);
  const item = found[0];
  if (!item) return null;

  const prevTag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  const d = prevTag?.destructible;
  if (!prevTag || !d || !d.enabled) return null;

  const safeRaw = Math.max(0, Math.floor(rawDamage));
  const afterRanged =
    opts.isRanged && !opts.toolBypass ? Math.floor(safeRaw / 2) : safeRaw;
  const hardnessUsed = opts.toolBypass ? 0 : getDestructibleEffectiveHardness(prevTag);
  const actualLoss = Math.max(0, afterRanged - hardnessUsed);
  const nextHp = Math.max(0, d.hp - actualLoss);

  const { nextTag, justBroken, nowDestroyed, stateNotes } = buildDestroyedOrDamagedEnvTag(
    prevTag,
    nextHp
  );

  const notes: string[] = [];
  const calcParts: string[] = [`原始伤害 ${safeRaw}`];
  if (opts.isRanged && !opts.toolBypass) {
    calcParts.push(`远程减半→${afterRanged}`);
  } else if (opts.toolBypass) {
    calcParts.push('工具克制/易伤(全伤无视硬度)');
  }
  if (hardnessUsed > 0) {
    calcParts.push(`扣硬度 ${hardnessUsed}`);
  }
  calcParts.push(`实际伤害 ${actualLoss}`);

  notes.push(
    `${opts.isStray ? '流弹击中掩体' : '命中物件'}【${d.label}】：${calcParts.join(' → ')}（剩余 ${nextHp}/${d.maxHp}）`
  );
  notes.push(...stateNotes);

  let deleted = false;
  const spawnKind = d.onDestroySpawn ?? prevTag.prop?.onDestroySpawn;
  if (nowDestroyed && d.onDestroy === 'delete') {
    await clearDestructibleHud(itemId);
    await OBR.scene.items.deleteItems([itemId]);
    deleted = true;
  } else {
    await OBR.scene.items.updateItems([itemId], (drafts) => {
      for (const draft of drafts) {
        draft.metadata[META_KEYS.ENV_TAG] = nextTag;
        if (nowDestroyed && d.onDestroy === 'rubble' && isShape(draft)) {
          draft.style.fillOpacity = Math.min(draft.style.fillOpacity ?? 0.5, 0.28);
        }
      }
    });
    await syncDestructibleHud(itemId, nextTag);
  }
  if (nowDestroyed && spawnKind) {
    await spawnMediumOnObjectDestroyed(item, spawnKind, d.label).catch(() => {});
  }

  return {
    label: d.label,
    rawDamage: safeRaw,
    afterRanged,
    hardnessUsed,
    actualLoss,
    nextHp,
    maxHp: d.maxHp,
    justBroken,
    nowDestroyed,
    deleted,
    notes,
  };
}

export async function applyDestructibleForceBreak(
  itemId: string
): Promise<{ label: string; deleted: boolean; notes: string[] } | null> {
  const found = await OBR.scene.items.getItems([itemId]);
  const item = found[0];
  if (!item) return null;

  const prevTag = item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
  const d = prevTag?.destructible;
  if (!prevTag || !d || !d.enabled) return null;

  const { nextTag, stateNotes } = buildDestroyedOrDamagedEnvTag(prevTag, 0);
  let deleted = false;
  const spawnKind = d.onDestroySpawn ?? prevTag.prop?.onDestroySpawn;

  if (d.onDestroy === 'delete') {
    await clearDestructibleHud(itemId);
    await OBR.scene.items.deleteItems([itemId]);
    deleted = true;
  } else {
    await OBR.scene.items.updateItems([itemId], (drafts) => {
      for (const draft of drafts) {
        draft.metadata[META_KEYS.ENV_TAG] = nextTag;
        if (isShape(draft)) {
          draft.style.fillOpacity = Math.min(draft.style.fillOpacity ?? 0.5, 0.28);
        }
      }
    });
    await syncDestructibleHud(itemId, nextTag);
  }
  if (spawnKind) {
    await spawnMediumOnObjectDestroyed(item, spawnKind, d.label).catch(() => {});
  }

  return {
    label: d.label,
    deleted,
    notes: [`【${d.label}】已被蛮力强行破坏！`, ...stateNotes],
  };
}
