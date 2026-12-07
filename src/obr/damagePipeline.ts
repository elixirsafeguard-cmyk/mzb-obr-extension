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
 * 若本次伤害触发已武装【达摩克里斯】激活，则同步写回房间名册并返回更新后的 roster/profile。
 * 供事务式多段结算（如近战对抗、双枪齐射、急救大失败、濒死崩裂）复用，防止只写日志不改名册。
 */
export async function activateDamoclesInRoster(
  roster: RoomRosterMetadata | undefined,
  profile: CharacterProfile | undefined,
  shouldActivate: boolean
): Promise<{
  updatedRoster?: RoomRosterMetadata;
  updatedProfile?: CharacterProfile;
  activated: boolean;
}> {
  if (!shouldActivate || !profile || !roster || profile.damocles !== 'armed') {
    return {
      updatedRoster: roster,
      updatedProfile: profile,
      activated: false,
    };
  }
  const updatedProfile: CharacterProfile = { ...profile, damocles: 'activated' };
  const updatedRoster: RoomRosterMetadata = {
    ...roster,
    characters: {
      ...roster.characters,
      [profile.id]: updatedProfile,
    },
  };
  await writeRoomRoster(updatedRoster);
  return {
    updatedRoster,
    updatedProfile,
    activated: true,
  };
}

/**
 * 统一的「0 HP 濒死强做标准动作伤口崩裂」扣血封装（1 点无甲自伤）。
 * 配合事务式落盘使用，调用方需在落盘后再广播 dyingDifficulty 并处理 damoclesShouldActivate。
 */
export function applyDyingRuptureInTransaction(
  token: TokenCombatMetadata,
  profile: CharacterProfile | undefined
): DamageOutcome {
  return applyDamageToToken(token, profile, 1, {
    ignoreArmor: true,
    fromEnemyAttack: false,
    sourceLabel: '濒死强做标准动作崩裂',
  });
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

  const damoclesRes = await activateDamoclesInRoster(
    params.roster,
    params.targetProfile,
    outcome.damoclesShouldActivate
  );
  const updatedProfile = damoclesRes.updatedProfile;
  const updatedRoster = damoclesRes.updatedRoster;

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
