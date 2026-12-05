import { readSceneCombat, writeSceneCombat } from './storage';
import {
  createEmptyUnitStats,
  mergeUnitStatsDelta,
  type CombatStatDelta,
} from '../rules/combatStatsRules';

/**
 * 向 SceneCombatMetadata.combatStats 累加我方单位战斗数据（仅战斗激活期间有效）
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
    const { combat } = await readSceneCombat();
    if (!combat.active) return;

    const prevMap = combat.combatStats ?? {};
    const existing = prevMap[tokenId] ?? createEmptyUnitStats(tokenId, charId, name);

    // 若本战尚无人触发首血且本次造成有效伤害，则标记 firstBlood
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
}
