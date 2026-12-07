import { patchSceneCombat } from './storage';
import {
  createEmptyUnitStats,
  mergeUnitStatsDelta,
  type CombatStatDelta,
} from '../rules/combatStatsRules';

/**
 * 向 SceneCombatMetadata.combatStats 累加我方单位战斗数据（与仇恨流共用串行队列锁，彻底防并发覆盖）
 */
export async function recordCombatStat(params: {
  tokenId: string;
  charId: string;
  name: string;
  faction?: 'pc' | 'enemy' | 'neutral';
  delta: CombatStatDelta;
}): Promise<void> {
  const { tokenId, charId, name, faction = 'pc', delta } = params;
  if (faction !== 'pc' || !tokenId) return;

  try {
    await patchSceneCombat((combat) => {
      if (!combat.active) return null;
      const prevMap = combat.combatStats ?? {};
      const existing = prevMap[tokenId] ?? createEmptyUnitStats(tokenId, charId, name);
      const someoneHasFirstBlood = Object.values(prevMap).some((s) => s.firstBlood);
      const enrichedDelta: CombatStatDelta = {
        ...delta,
        ...(typeof delta.damageDealt === 'number' &&
        delta.damageDealt > 0 &&
        !someoneHasFirstBlood
          ? { firstBlood: true }
          : {}),
      };
      const updated = mergeUnitStatsDelta({ ...existing, name }, enrichedDelta);
      return {
        ...combat,
        combatStats: {
          ...prevMap,
          [tokenId]: updated,
        },
      };
    });
  } catch {
    // 统计写入失败不影响主结算流
  }
}
