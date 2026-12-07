import type {
  CharacterProfile,
  RoomRosterMetadata,
  TokenCombatMetadata,
} from '../types/metadata';
import {
  addOrRefreshStatus,
  applyDamageToToken,
  type DamageOutcome,
} from '../rules/statusRules';
import type { StatusId } from '../types/rules';
import { writeRoomRoster, writeTokenCombat } from './storage';
import { syncTokenHud } from './tokenHudRenderer';
import { sendBroadcast } from './broadcast';
import { recordAggroEventsBatch } from './aggroTracker';

export interface CommitDamageParams {
  targetTokenId: string;
  targetState: TokenCombatMetadata;
  targetProfile?: CharacterProfile;
  targetName: string;
  rawDamage: number;
  ignoreArmor?: boolean;
  fromEnemyAttack?: boolean;
  sourceLabel: string;
  combatRound: number;
  combatActive?: boolean;
  roster?: RoomRosterMetadata;
  extraStatuses?: Array<{ id: StatusId; remainingRounds?: number }>;
  attacker?: {
    tokenId: string;
    name: string;
    faction: 'pc' | 'enemy' | 'neutral';
  };
}

export interface CommitDamageResult {
  outcome: DamageOutcome;
  finalToken: TokenCombatMetadata;
  updatedProfile?: CharacterProfile;
  updatedRoster?: RoomRosterMetadata;
  writeFailed: boolean;
}

/**
 * 统一伤害副作用收口管线：
 * 1) 执行 applyDamageToToken（护甲 / 第六感 / 红刀 / 重伤自动CON挂俯卧+出血 / 濒死）
 * 2) 附加额外状态（如灼烧/晕眩/动脉出血）
 * 3) 激活达摩克里斯并写回棋子 + 串行刷 HUD
 * 4) 只要产生实扣伤且由我方触发，自动记录多维仇恨
 * 5) 触发濒死检定时自动全桌广播 PROMPT_DYING_CHECK
 */
export async function commitDamageToToken(
  params: CommitDamageParams
): Promise<CommitDamageResult> {
  const outcome = applyDamageToToken(params.targetState, params.targetProfile, params.rawDamage, {
    ignoreArmor: params.ignoreArmor,
    fromEnemyAttack: params.fromEnemyAttack,
    sourceLabel: params.sourceLabel,
  });

  let finalToken = outcome.nextToken;
  if (params.extraStatuses && params.extraStatuses.length > 0) {
    let nextStatuses = [...finalToken.statuses];
    for (const st of params.extraStatuses) {
      nextStatuses = addOrRefreshStatus(nextStatuses, st);
    }
    finalToken = { ...finalToken, statuses: nextStatuses };
  }

  let updatedProfile = params.targetProfile;
  let updatedRoster = params.roster;
  if (outcome.damoclesShouldActivate && params.targetProfile && params.roster) {
    updatedProfile = { ...params.targetProfile, damocles: 'activated' };
    updatedRoster = {
      ...params.roster,
      characters: {
        ...params.roster.characters,
        [params.targetProfile.id]: updatedProfile,
      },
    };
    await writeRoomRoster(updatedRoster);
  }

  let writeFailed = false;
  try {
    await writeTokenCombat(params.targetTokenId, () => finalToken);
    await syncTokenHud(params.targetTokenId, finalToken, {
      profile: updatedProfile,
      combatRound: params.combatRound,
      ...(params.combatActive ? { combatActive: true } : {}),
    });
  } catch {
    writeFailed = true;
  }

  if (outcome.actualHpLoss > 0 && params.attacker && params.attacker.faction === 'pc') {
    await recordAggroEventsBatch([
      {
        actorTokenId: params.attacker.tokenId,
        actorName: params.attacker.name,
        targetTokenId: params.targetTokenId,
        targetName: params.targetName,
        kind: 'damage',
        amount: outcome.actualHpLoss,
        summary: `${params.sourceLabel} 实扣 ${outcome.actualHpLoss} HP`,
      },
    ]);
  }

  if (outcome.dyingDifficulty) {
    await sendBroadcast({
      type: 'PROMPT_DYING_CHECK',
      targetTokenId: params.targetTokenId,
      difficulty: outcome.dyingDifficulty,
      reason: params.sourceLabel,
    });
  }

  return {
    outcome,
    finalToken,
    updatedProfile,
    updatedRoster,
    writeFailed,
  };
}
