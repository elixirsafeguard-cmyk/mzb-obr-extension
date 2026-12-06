import { readSceneCombat, writeSceneCombat } from './storage';
import {
  createEmptyUnitStats,
  mergeUnitStatsDelta,
  type CombatStatDelta,
} from '../rules/combatStatsRules';

let statsWriteChain: Promise<void> = Promise.resolve();

/**
 * 向 SceneCombatMetadata.combatStats 累加我方单位战斗数据（串行队列防止并发写覆盖）
 */
export function recordCombatStat(params: {
  tokenId: string;
  charId: string;
  name: string;
  faction?: 'pc' | 'enemy' | 'neutral';
  delta: CombatStatDelta;
}): Promise<void> {
  const { tokenId, charId, name, faction = 'pc', delta } = params;
  if (faction !== 'pc' || !tokenId) return Promise.resolve();

  const task = statsWriteChain.then(async () => {
    try {
      const { combat } = await readSceneCombat();
      if (!combat.active) return;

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
      await writeSceneCombat({
        ...combat,
        combatStats: {
          ...prevMap,
          [tokenId]: updated,
        },
      });
    } catch {
      // 统计写入失败不影响主结算流
    }
  });

  statsWriteChain = task.catch(() => {});
  return task;
}
