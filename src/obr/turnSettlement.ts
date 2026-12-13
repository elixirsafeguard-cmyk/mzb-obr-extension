import { resolveConfusionTable } from '../rules/batch28Rules';
import { hasRedCircleMechanism } from '../rules/scRules';
import { emitCrossIframeEvent } from './crossIframeBridge';
import { openExtensionModal } from './background';
import OBR from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type EnvTagMetadata,
  type InitiativeEntry,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
} from '../types/metadata';
import {
  evaluateSustainedAnimalOrderOnOwnerTurnStart,
  formatAnimalOrderSummary,
} from '../rules/animalCommandRules';
import { createFreshTurnState } from '../rules/constants';
import { detectContiguousBlocks, swapBlockEntryToActive } from '../rules/initiativeBlocks';
import { getAnimalOwnerCharId, unequipItemFromHands } from '../rules/handEquipment';
import { formatRollSummary, rollCoCCheck, rollDiceFormula, rollDie, successLevelLabel } from '../rules/diceEngine';
import { resolveOpposedCheck } from '../rules/opposedRoll';
import { markProgrammaticTokenMove } from './plGuardRuntime';
import {
  addOrRefreshStatus,
  applyDamageToToken,
  applyStressToToken,
  applyTurnStartRegen,
  hasStatus,
  removeStatus,
} from '../rules/statusRules';
import {
  patchSceneCombat,
  readRoomBestiary,
  writeRoomRoster,
  writeTokenCombat,
  writeTokensCombatBatch,
} from './storage';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';
import { clearReadyWatchZoneOverlay } from './readyWatchZoneTool';
import { broadcastLog, broadcastSfx, sendBroadcast } from './broadcast';
import { syncTokenHud, syncTokensHudBatch } from './tokenHudRenderer';
import { recordCombatStat } from './combatStatsTracker';

export function buildInitiativeEntriesForToken(params: {
  tokenId: string;
  charId: string;
  dex: number;
  faction: 'pc' | 'enemy' | 'neutral';
  turnsPerRound?: number;
  hiddenFromPlayers?: boolean;
}): InitiativeEntry[] {
  const total = Math.max(1, Math.min(3, Math.floor(params.turnsPerRound ?? 1)));
  const baseDex = Number.isFinite(params.dex) ? Math.max(1, Math.floor(params.dex)) : 50;
  const entries: InitiativeEntry[] = [];
  for (let i = 0; i < total; i += 1) {
    const slotDex =
      i === 0 ? baseDex : Math.max(1, Math.floor((baseDex * (total - i)) / total));
    entries.push({
      tokenId: params.tokenId,
      charId: params.charId,
      dex: slotDex,
      tieBreaker: Math.floor(Math.random() * 1000),
      faction: params.faction,
      isDelayed: false,
      actedInSurprise: false,
      ...(total > 1 ? { turnSlot: i + 1, turnTotal: total } : {}),
      ...(params.hiddenFromPlayers ? { hiddenFromPlayers: true } : {}),
    });
  }
  return entries;
}

export function sortInitiativeEntries(entries: InitiativeEntry[]): InitiativeEntry[] {
  return [...entries].sort((a, b) => {
    if (b.dex !== a.dex) return b.dex - a.dex;
    return b.tieBreaker - a.tieBreaker;
  });
}

export interface ContiguousPcBlock {
  blockId: number;
  startIndex: number;
  endIndex: number;
  tokenIds: string[];
}

export function detectPcBlocks(entries: InitiativeEntry[]): ContiguousPcBlock[] {
  const blocks: ContiguousPcBlock[] = [];
  let blockId = 1;
  let i = 0;

  while (i < entries.length) {
    if (entries[i].faction !== 'pc') {
      i += 1;
      continue;
    }
    const start = i;
    const tokenIds: string[] = [];
    while (i < entries.length && entries[i].faction === 'pc') {
      tokenIds.push(entries[i].tokenId);
      i += 1;
    }
    if (tokenIds.length >= 2) {
      blocks.push({
        blockId,
        startIndex: start,
        endIndex: i - 1,
        tokenIds,
      });
      blockId += 1;
    }
  }

  return blocks;
}

export async function broadcastFocusToken(tokenId: string, displayName?: string): Promise<void> {
  await sendBroadcast({ type: 'FOCUS_TOKEN', tokenId, displayName });
}

async function settleEndOfTurn(
  entry: InitiativeEntry,
  roster: RoomRosterMetadata
): Promise<void> {
  // 多动单位仅在每轮最后一次行动结束时结算流血/状态倒计时，避免一轮重复扣血
  if (entry.turnTotal && entry.turnTotal > 1 && (entry.turnSlot ?? 1) < entry.turnTotal) {
    return;
  }
  const items = await OBR.scene.items.getItems([entry.tokenId]);
  const item = items[0];
  if (!item) return;

  const token = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  if (!token) return;

  const profile = roster.characters[token.charId];
  const displayName = token?.customName ?? profile?.name ?? item.name ?? '未知单位';
  const isEnemyUnit = token.faction === 'enemy' || profile?.kind === 'npc';
  const formatSafeHpLabel = async (hpVal: number, maxHpVal: number): Promise<string> => {
    if (!isEnemyUnit) return `当前 HP ${hpVal}/${maxHpVal}`;
    const { bestiary } = await readRoomBestiary().catch(() => ({ bestiary: { version: 1 as const, entries: {} } }));
    if (isEnemyHpRevealed(token.charId, bestiary)) {
      return `当前 HP ${hpVal}/${maxHpVal}`;
    }
    return `伤势：${getWoundFogTier(hpVal, maxHpVal).label}`;
  };
  let current = { ...token, statuses: [...token.statuses] };
  let currentRoster = roster;
  let nextProfile = profile;
  let mutated = false;
  const dyingPrompts: Array<{ difficulty: 'regular' | 'hard' | 'extreme'; reason: string }> = [];

  const activateDamoclesIfNeeded = async (shouldActivate: boolean) => {
    if (!shouldActivate || !nextProfile) return;
    nextProfile = { ...nextProfile, damocles: 'activated' };
    currentRoster = {
      ...currentRoster,
      characters: {
        ...currentRoster.characters,
        [nextProfile.id]: nextProfile,
      },
    };
    await writeRoomRoster(currentRoster);
  };

  if (hasStatus(current, 'arterial_bleeding')) {
    const r = rollDiceFormula('1d3');
    const dmg = applyDamageToToken(current, nextProfile, r.total, {
      ignoreArmor: true,
      sourceLabel: '动脉出血',
    });
    current = dmg.nextToken;
    mutated = true;
    await activateDamoclesIfNeeded(dmg.damoclesShouldActivate);
    const hpTag = await formatSafeHpLabel(current.hp, current.maxHp);
    await broadcastLog(
      'damage',
      `${displayName} 回合末【动脉出血】`,
      `失去 ${dmg.actualHpLoss} HP (1d3=${r.total})，${hpTag}${dmg.notes.length ? '；' + dmg.notes.join('；') : ''}`
    );
    if (dmg.triggeredDyingCheck && dmg.dyingDifficulty) {
      dyingPrompts.push({ difficulty: dmg.dyingDifficulty, reason: '回合末动脉出血扣血' });
    }
  } else if (hasStatus(current, 'bleeding')) {
    const dmg = applyDamageToToken(current, nextProfile, 1, {
      ignoreArmor: true,
      sourceLabel: '出血',
    });
    current = dmg.nextToken;
    mutated = true;
    await activateDamoclesIfNeeded(dmg.damoclesShouldActivate);
    const hpTag = await formatSafeHpLabel(current.hp, current.maxHp);
    await broadcastLog(
      'damage',
      `${displayName} 回合末【出血】`,
      `失去 1 HP，${hpTag}${dmg.notes.length ? '；' + dmg.notes.join('；') : ''}`
    );
    if (dmg.triggeredDyingCheck && dmg.dyingDifficulty) {
      dyingPrompts.push({ difficulty: dmg.dyingDifficulty, reason: '回合末出血扣血' });
    }
  }

  if (hasStatus(current, 'burning')) {
    const r = rollDiceFormula('1d6');
    const dmg = applyDamageToToken(current, nextProfile, r.total, {
      ignoreArmor: true,
      sourceLabel: '着火',
    });
    current = dmg.nextToken;
    mutated = true;
    await activateDamoclesIfNeeded(dmg.damoclesShouldActivate);
    const hpTag = await formatSafeHpLabel(current.hp, current.maxHp);
    await broadcastLog(
      'damage',
      `${displayName} 回合末【着火】`,
      `承受 ${dmg.actualHpLoss} 点火焰伤害 (1d6=${r.total})，${hpTag}（需耗整轮动作或踏入积水扑灭）${dmg.notes.length ? '；' + dmg.notes.join('；') : ''}`
    );
    if (dmg.triggeredDyingCheck && dmg.dyingDifficulty) {
      dyingPrompts.push({ difficulty: dmg.dyingDifficulty, reason: '回合末着火火焰伤害' });
    }
  }

  const thresholdNausea = current.statuses.find((s) => s.id === 'nauseated' && s.fromThreshold);
  if (thresholdNausea) {
    current.statuses = removeStatus(current.statuses, 'nauseated');
    current.statuses = addOrRefreshStatus(current.statuses, { id: 'sickened' });
    mutated = true;
    await broadcastLog('status', `${displayName} 状态变化`, '临界点【反胃】满 1 轮，自动降级为【恶心】');
  }

  if (current.anomalyId === 'adrenaline') {
    const nextElapsed = (current.anomalyRoundsElapsed ?? 0) + 1;
    current.anomalyRoundsElapsed = nextElapsed;
    mutated = true;
    if (nextElapsed === 3) {
      current.statuses = addOrRefreshStatus(current.statuses, { id: 'exhausted' });
      await broadcastLog('status', `${displayName} 【亢奋】透支`, '进入第 3 轮，神经彻底透支并陷入【力竭】且禁额外反应');
    }
  }

  const updatedStatuses = [];
  for (const s of current.statuses) {
    if (typeof s.remainingRounds === 'number') {
      if (s.remainingRounds > 1) {
        updatedStatuses.push({ ...s, remainingRounds: s.remainingRounds - 1 });
      }
      mutated = true;
    } else {
      updatedStatuses.push(s);
    }
  }
  current.statuses = updatedStatuses;

  if (nextProfile && nextProfile.damocles === 'activated') {
    const roll = rollDie(100);
    if (roll <= 5) {
      current.hp = 0;
      current.statuses = addOrRefreshStatus(current.statuses, { id: 'dying' });
      current.statuses = addOrRefreshStatus(current.statuses, { id: 'paralyzed' });
      current.dyingCheckCount += 1;
      mutated = true;

      nextProfile = { ...nextProfile, damocles: 'fallen' };
      currentRoster = {
        ...currentRoster,
        characters: {
          ...currentRoster.characters,
          [nextProfile.id]: nextProfile,
        },
      };
      await writeRoomRoster(currentRoster);

      await broadcastLog(
        'damage',
        `${displayName} 【达摩克里斯】落剑！(d100=${String(roll).padStart(2, '0')})`,
        '出目 01–05！HP 瞬间归零进入濒死，强制触发【困难难度】CON 濒死检定！该专长本模组永久失效。'
      );
      dyingPrompts.push({
        difficulty: 'hard',
        reason: '达摩克里斯落剑 (d100 01-05)',
      });
    } else {
      await broadcastLog(
        'turn',
        `${displayName} 【达摩克里斯】判定安全`,
        `不可改判 d100 = ${String(roll).padStart(2, '0')}（>05，悬剑未落）`
      );
    }
  }

  if (mutated) {
    await writeTokenCombat(entry.tokenId, () => current);
    await syncTokenHud(entry.tokenId, current, { profile: nextProfile, combatActive: true });
  }
  for (const dp of dyingPrompts) {
    await sendBroadcast({
      type: 'PROMPT_DYING_CHECK',
      targetTokenId: entry.tokenId,
      difficulty: dp.difficulty,
      reason: dp.reason,
    });
  }
}

async function settleStartOfTurn(
  entry: InitiativeEntry,
  roster: RoomRosterMetadata
): Promise<string> {
  const items = await OBR.scene.items.getItems([entry.tokenId]);
  const item = items[0];
  if (!item) return '未知单位';

  const token = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  const profile = token ? roster.characters[token.charId] : undefined;
  const displayName = token?.customName ?? profile?.name ?? item.name ?? '未知单位';
  if (!token) return displayName;

  const keepRedCircleLock = token.turn.flatFooted.redCircleLocked;
  const freshTurn = createFreshTurnState(keepRedCircleLock);
  freshTurn.parisPenaltyThisTurn = Boolean(token.turn.parisTriggeredThisTurn);

  if (hasStatus(token, 'confused')) {
    const cRoll = rollDie(100);
    const cOut = resolveConfusionTable(cRoll);
    const cName = token.customName ?? profile?.name ?? item.name ?? '角色';
    await broadcastLog(
      'roll',
      `${cName} 回合初【困惑】检定 (d100=${cOut.roll}) → ${cOut.title}`,
      `${cOut.detail}（同伴可耗标准动作进行精神分析/安抚唤醒）`
    );
  }

  const isFirstTurnSlot = !(entry.turnTotal && entry.turnTotal > 1 && (entry.turnSlot ?? 1) > 1);
  // 多动首领在同大轮第 2/3 动时仅刷新标准/移动动作，保留本大轮已消耗的反应额度（防止 1 轮刷双倍反应）
  if (!isFirstTurnSlot) {
    freshTurn.baseReactionUsed = token.turn.baseReactionUsed;
    freshTurn.extraReactionsUsed = token.turn.extraReactionsUsed;
  }

  const expiredReady = Boolean(token.readyAction?.active);
  if (expiredReady) {
    void clearReadyWatchZoneOverlay(entry.tokenId);
  }
  const expiredDefensive = isFirstTurnSlot ? token.defensiveStance : undefined;
  let nextToken: TokenCombatMetadata = {
    ...token,
    madnessCalmed: false,
    anomalySuppressedUntilRound: undefined,
    readyAction: undefined,
    defensiveStance: isFirstTurnSlot ? undefined : token.defensiveStance,
    turn: freshTurn,
  };

  // 每次轮到该单位行动（回合初）均自动结算怪物/首领再生（固定回血或 VHS 满血倒带）
  let regenNote = '';
  if (profile?.regenMode && profile.regenMode !== 'none') {
    const regenRes = applyTurnStartRegen(nextToken, profile);
    nextToken = regenRes.nextToken;
    if (regenRes.healed > 0) {
      const isEnemyUnit = nextToken.faction === 'enemy' || profile.kind === 'npc';
      let safeHpDesc = `HP ${nextToken.hp}/${nextToken.maxHp}`;
      if (isEnemyUnit) {
        const { bestiary } = await readRoomBestiary().catch(() => ({
          bestiary: { version: 1 as const, entries: {} },
        }));
        if (!isEnemyHpRevealed(nextToken.charId, bestiary)) {
          safeHpDesc = `伤势恢复至「${getWoundFogTier(nextToken.hp, nextToken.maxHp).label}」`;
        }
      }
      const isVhsRewind = profile.regenMode === 'full' || /VHS|倒带/i.test(regenRes.label);
      const vhsClue = isVhsRewind
        ? '｜[线索] 与此同时，树屋 3F 蓝色短波收音机与 2F CH17 电视同步迸发出刺耳的磁带倒带电流啸叫！'
        : '';
      regenNote = regenRes.revivedFromZero
        ? `｜【${regenRes.label}】强制倒带复活！${safeHpDesc}`
        : `｜【${regenRes.label}】生效，${safeHpDesc}`;
      if (isVhsRewind) {
        void broadcastSfx('act1_vhs_rewind');
      }
      await broadcastLog(
        'status',
        `${displayName} 回合初触发【${regenRes.label}】`,
        (regenRes.revivedFromZero
          ? `未遭处决/封锁，强制倒带复活！（${safeHpDesc}）`
          : `伤口如录像带般倒转复原（${safeHpDesc}）`) + vhsClue,
        undefined,
        isVhsRewind
      );
    } else if (regenRes.blocked && nextToken.hp < nextToken.maxHp) {
      regenNote = `｜【${regenRes.label}】已被封锁`;
      await broadcastLog(
        'status',
        `${displayName} 【${regenRes.label}】被封锁`,
        '再生已被封锁或目标已阵亡，本轮未恢复生命值'
      );
    }
  }

  // 夺械活化木工锯锤：持有 PC 回合初自动结算 STR 对抗挣扎（满 3 轮或落败即脱手回归战场）
  let seizedNote = '';
  if (isFirstTurnSlot && nextToken.seizedLivingProp) {
    const sp = nextToken.seizedLivingProp;
    const nextHeld = sp.roundsHeld + 1;
    const pcStr = profile?.stats.str ?? 50;
    const pcRoll = rollCoCCheck({ target: pcStr, bonusDice: 0, penaltyDice: 0 });
    const propRoll = rollCoCCheck({ target: sp.propStr, bonusDice: 0, penaltyDice: 0 });
    const opposed = resolveOpposedCheck(pcRoll, propRoll, 'maneuver');
    const pcWon = opposed.winner === 'attacker';
    const reachedLimit = nextHeld >= sp.maxRounds;

    if (!pcWon || reachedLimit) {
      nextToken = {
        ...nextToken,
        seizedLivingProp: undefined,
        tempWeapons: (nextToken.tempWeapons ?? []).filter((w) => w.id !== sp.tempWeaponId),
        equippedHands: unequipItemFromHands(nextToken.equippedHands, sp.tempWeaponId),
      };
      // 将锯锤棋子释放回持有者脚边 1 格并恢复显形与血条
      try {
        const dpi = await OBR.scene.grid.getDpi().catch(() => 150);
        const propItems = await OBR.scene.items.getItems([sp.propTokenId]);
        const propItem = propItems[0];
        if (propItem) {
          const propSt = propItem.metadata?.[META_KEYS.TOKEN_STATE] as
            | TokenCombatMetadata
            | undefined;
          const dropPos = { x: item.position.x + Math.max(40, dpi), y: item.position.y };
          markProgrammaticTokenMove(sp.propTokenId);
          await OBR.scene.items.updateItems([sp.propTokenId], (drafts) => {
            for (const d of drafts) {
              d.position = dropPos;
              d.visible = true;
              if (propSt) {
                d.metadata[META_KEYS.TOKEN_STATE] = {
                  ...propSt,
                  seizedByTokenId: undefined,
                  hiddenFromPlayers: undefined,
                  statuses: removeStatus(propSt.statuses, 'grappled'),
                };
              }
            }
          });
          if (propSt) {
            const releasedState: TokenCombatMetadata = {
              ...propSt,
              seizedByTokenId: undefined,
              hiddenFromPlayers: undefined,
              statuses: removeStatus(propSt.statuses, 'grappled'),
            };
            await syncTokenHud(sp.propTokenId, releasedState, {
              profile: roster.characters[propSt.charId],
              combatActive: true,
            });
          }
        }
      } catch {
        // ignore prop release error
      }
      void broadcastSfx('act1_saw_hammer');
      const reasonTxt = reachedLimit
        ? `已达握持极限（第 ${nextHeld}/${sp.maxRounds} 轮）`
        : `STR 对抗落败（${displayName} ${formatRollSummary(pcRoll)}[${successLevelLabel(pcRoll.level)}] vs ${sp.propName} ${formatRollSummary(propRoll)}[${successLevelLabel(propRoll.level)}]）`;
      seizedNote = `｜【${sp.propName}脱手回归！】${reasonTxt}`;
      await broadcastLog(
        'status',
        `【夺械挣脱】${sp.propName} 从 ${displayName} 手中震脱！`,
        `${reasonTxt}；已自动移出临时武器栏并在 ${displayName} 旁重新现身恢复敌方行动`,
        undefined,
        true
      );
    } else {
      nextToken = {
        ...nextToken,
        seizedLivingProp: { ...sp, roundsHeld: nextHeld },
      };
      seizedNote = `｜稳稳压制【${sp.propName}】(第 ${nextHeld}/${sp.maxRounds} 轮)`;
      await broadcastLog(
        'roll',
        `【夺械压制】${displayName} 牢牢按住 ${sp.propName}（第 ${nextHeld}/${sp.maxRounds} 轮）`,
        `STR 对抗胜出（${displayName} ${formatRollSummary(pcRoll)} vs ${sp.propName} ${formatRollSummary(propRoll)}），本轮可继续挥舞攻击报幕员`,
        pcRoll
      );
    }
  }

  await writeTokenCombat(entry.tokenId, () => nextToken);
  await syncTokenHud(entry.tokenId, nextToken, { profile, combatActive: true });

  // 自动校验并刷新属于当前角色且拥有持续指令的动物伙伴行动槽（目标倒下/脱离视野/重伤动摇时按规则自动转入待命）
  const refreshedPets: string[] = [];
  const expiredPetNotes: string[] = [];
  if (profile?.kind !== 'animal') {
    const allSceneItems = await OBR.scene.items.getItems();
    const charItems = allSceneItems.filter((it) => it.layer === 'CHARACTER');
    const tokensById: Record<string, { state: TokenCombatMetadata; visible?: boolean }> = {};
    for (const ci of charItems) {
      const st = ci.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      if (st && st.version === 1) {
        tokensById[ci.id] = {
          state: ci.id === entry.tokenId ? nextToken : st,
          visible: ci.visible !== false,
        };
      }
    }
    const activeDestructibleIds = new Set<string>();
    const droppedItemIds = new Set<string>();
    for (const si of allSceneItems) {
      const env = si.metadata[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
      if (
        (env?.prop && !env.prop.destroyed) ||
        (env?.destructible?.enabled &&
          !env.destructible.destroyed &&
          (env.destructible.hp ?? 1) > 0)
      ) {
        activeDestructibleIds.add(si.id);
      }
      if (si.metadata[META_KEYS.DROPPED_WEAPON]) {
        droppedItemIds.add(si.id);
      }
    }

    for (const it of charItems) {
      const petState = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      if (!petState || petState.version !== 1 || petState.hp <= 0) continue;
      const petProf = roster.characters[petState.charId];
      if (petProf?.kind !== 'animal') continue;
      if (getAnimalOwnerCharId(petProf) !== token.charId) continue;
      if (!petState.animalOrder?.active) continue;
      const petName = petState.customName ?? petProf.name;
      const check = evaluateSustainedAnimalOrderOnOwnerTurnStart({
        petState,
        petName,
        tokensById,
        activeDestructibleIds,
        droppedItemIds,
      });
      if (!check.shouldContinue) {
        const clearedPet: TokenCombatMetadata = {
          ...petState,
          animalOrder: undefined,
          defensiveStance: undefined,
        };
        await writeTokenCombat(it.id, () => clearedPet);
        await syncTokenHud(it.id, clearedPet, { profile: petProf, combatActive: true });
        if (check.expireReason) {
          expiredPetNotes.push(check.expireReason);
        }
        continue;
      }
      const petFresh = createFreshTurnState(petState.turn.flatFooted.redCircleLocked);
      const nextPet: TokenCombatMetadata = {
        ...petState,
        defensiveStance: undefined,
        turn: petFresh,
      };
      await writeTokenCombat(it.id, () => nextPet);
      await syncTokenHud(it.id, nextPet, { profile: petProf, combatActive: true });
      refreshedPets.push(
        `${petName}(${formatAnimalOrderSummary(
          petState.animalOrder,
          petState.animalCarriedDrop?.label,
          petState.animalOrderShaken
        )})`
      );
    }
  }

  const isOfficiallyDead = Boolean((nextToken.extraBadges ?? []).includes('dead'));
  const isUnstabilizedDying =
    isFirstTurnSlot &&
    !isOfficiallyDead &&
    nextToken.faction !== 'enemy' &&
    profile?.kind !== 'npc' &&
    (nextToken.hp <= 0 || hasStatus(nextToken, 'dying'));

  const lockNote = keepRedCircleLock ? '（仇恨锁定措手不及保持不解除）' : '';
  const parisNote = freshTurn.parisPenaltyThisTurn ? '（去巴黎透支：本轮仅剩半速移动）' : '';
  const readyNote = expiredReady ? '（上轮准备动作未触发已失效）' : '';
  const defensiveNote =
    expiredDefensive === 'total_defense'
      ? '（上轮全防御姿态已结束）'
      : expiredDefensive === 'fighting_defensively'
      ? '（上轮防御式战斗姿态已结束）'
      : '';
  const dyingNote = isUnstabilizedDying ? '（0 HP 濒死未急救：须先过回合初常规 CON 濒死检定）' : '';
  const petNote =
    (refreshedPets.length > 0 ? `｜持续指令宠物就绪：${refreshedPets.join('、')}` : '') +
    (expiredPetNotes.length > 0 ? `｜宠物待命：${expiredPetNotes.join('；')}` : '');
  await broadcastLog('turn', `▶ 轮到 ${displayName} 行动`, `${isFirstTurnSlot ? '行动点与反应额度已刷新' : '多动顺位行动点已刷新'}${lockNote}${parisNote}${readyNote}${defensiveNote}${dyingNote}${regenNote}${seizedNote}${petNote}`);

  if (isUnstabilizedDying) {
    const checkNonce = `die_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await sendBroadcast({
      type: 'PROMPT_DYING_CHECK',
      targetTokenId: entry.tokenId,
      difficulty: 'regular',
      reason: '回合初濒死检定（未急救止血）',
      autoOpen: true,
      checkNonce,
    });
    await broadcastLog(
      'stress',
      `${displayName} 回合初触发【濒死检定】`,
      '处于 0 HP 濒死且尚未接受急救，请立即进行常规 CON 濒死检定（已急救回血后自动免检定）'
    );
  }
  return displayName;
}

let advanceTurnInFlight = false;

export async function advanceCombatTurn(
  combat: SceneCombatMetadata,
  roster: RoomRosterMetadata
): Promise<SceneCombatMetadata> {
  if (advanceTurnInFlight) return combat;
  advanceTurnInFlight = true;
  try {
    return await advanceCombatTurnInner(combat, roster);
  } finally {
    advanceTurnInFlight = false;
  }
}

async function advanceCombatTurnInner(
  combat: SceneCombatMetadata,
  roster: RoomRosterMetadata
): Promise<SceneCombatMetadata> {
  if (combat.active && combat.entries[combat.activeIndex]) {
    const finishingEntry = combat.entries[combat.activeIndex];
    const finishingItems = await OBR.scene.items.getItems([finishingEntry.tokenId]);
    const finishingItem = finishingItems[0];
    const finishingState = finishingItem?.metadata?.[META_KEYS.TOKEN_STATE] as
      | TokenCombatMetadata
      | undefined;
    const records = finishingState?.turn?.turnRecords;
    const movedSteps = finishingState?.turn?.distanceMoved ?? 0;
    const summaryParts = [...(records ?? [])];
    if (movedSteps > 0) {
      summaryParts.unshift(`移动 ${movedSteps} 格`);
      if (finishingEntry.faction === 'pc' && finishingState) {
        const fProf = roster.characters[finishingState.charId];
        void recordCombatStat({
          tokenId: finishingEntry.tokenId,
          charId: finishingState.charId,
          name: finishingState.customName ?? fProf?.name ?? finishingItem?.name ?? '角色',
          faction: 'pc',
          delta: { gridsMoved: movedSteps },
        });
      }
    }
    const fTurn = finishingState?.turn;
    if (fTurn?.fiveFootStepUsed && !summaryParts.some((r) => r.includes('5尺快步'))) {
      summaryParts.push('5尺快步(免借机)');
    }
    if (summaryParts.length === 0 && fTurn) {
      if (fTurn.fullRoundUsed) {
        summaryParts.push('整轮动作');
      } else {
        if (fTurn.standardUsed) summaryParts.push('标准动作');
        if (fTurn.moveUsed) summaryParts.push('移动动作');
      }
    }
    if (summaryParts.length > 0) {
      const fProfile = roster.characters[finishingState?.charId ?? ''];
      const fName = finishingState?.customName ?? fProfile?.name ?? finishingItem?.name ?? '角色';
      await broadcastLog(
        'turn',
        `[第${combat.round}轮] ${fName} 回合行动小结`,
        summaryParts.map((r, idx) => `${idx + 1}. ${r}`).join(' → ')
      );
    }
  }

  if (!combat.active || combat.entries.length === 0) return combat;

  const currentEntry = combat.entries[combat.activeIndex];
  if (currentEntry) {
    await settleEndOfTurn(currentEntry, roster);
  }

  let nextIndex = combat.activeIndex + 1;
  let nextRound = combat.round;
  let nextEntries = combat.entries;
  let wrappedToNewRound = false;

  // 批量查询当前地图存活棋子，用于自动跳过被删除的棋子与已阵亡（HP<=0）的敌方单位
  const allEntryTokenIds = Array.from(new Set(nextEntries.map((e) => e.tokenId)));
  const existingItems = await OBR.scene.items.getItems(allEntryTokenIds);
  const itemById = new Map(existingItems.map((it) => [it.id, it]));

  const shouldSkipEntry = (entry: InitiativeEntry, curRound: number): boolean => {
    if (entry.hiddenFromPlayers) return true; // 隐藏先攻位静默跳过，绝不向玩家剧透
    if (curRound === 0 && entry.actedInSurprise) return true;
    const item = itemById.get(entry.tokenId);
    if (!item) return true; // 棋子已被 KP 从地图删除
    const st = item.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    const entryProf = roster.characters[entry.charId];
    const hasPendingRegen = Boolean(
      entryProf?.regenMode &&
        entryProf.regenMode !== 'none' &&
        st &&
        !st.regenBlocked &&
        !(st.extraBadges ?? []).includes('dead')
    );
    if (st?.seizedByTokenId) return true; // 当前被 PC 强行夺械压制在手，跳过该活化道具自身行动
    if (entry.faction === 'enemy' && st && st.hp <= 0 && !hasPendingRegen) return true; // 已阵亡且无待倒带再生的敌方自动跳过
    if (st && st.hp <= 0 && (st.extraBadges ?? []).includes('dead')) return true; // 已正式阵亡/处决单位自动跳过
    return false;
  };

  let foundPlayableEntry = false;
  let roundAdvanceCount = 0;
  for (let guard = 0; guard < nextEntries.length; guard += 1) {
    if (nextIndex >= nextEntries.length) {
      nextIndex = 0;
      if (roundAdvanceCount === 0) {
        const prevRound = nextRound;
        nextRound = prevRound === 0 ? 1 : prevRound + 1;
        wrappedToNewRound = true;
        roundAdvanceCount += 1;
        if (prevRound === 0) {
          nextEntries = nextEntries.map((e) =>
            e.actedInSurprise ? { ...e, actedInSurprise: false } : e
          );
        }
      }
    }
    const candidate = nextEntries[nextIndex];
    if (candidate && !shouldSkipEntry(candidate, nextRound)) {
      foundPlayableEntry = true;
      break;
    }
    nextIndex += 1;
  }

  if (!foundPlayableEntry) {
    if (roundAdvanceCount === 0 && nextRound === 0) {
      nextRound = 1;
      wrappedToNewRound = true;
      roundAdvanceCount += 1;
      nextEntries = nextEntries.map((e) =>
        e.actedInSurprise ? { ...e, actedInSurprise: false } : e
      );
      const firstAfterSurprise = nextEntries.findIndex((e) => !shouldSkipEntry(e, nextRound));
      if (firstAfterSurprise >= 0) {
        nextIndex = firstAfterSurprise;
        foundPlayableEntry = true;
      }
    }
    if (!foundPlayableEntry) {
      nextIndex =
        nextEntries.length > 0
          ? Math.min(Math.max(0, combat.activeIndex), nextEntries.length - 1)
          : 0;
    }
  }

  if (wrappedToNewRound) {
    await broadcastLog(
      'turn',
      `══ 进入第 ${nextRound} 战斗轮 ══`,
      combat.tier === 'boss'
        ? '提示：首领战请 KP 在每轮末尾点击侧栏的「全员加压」(1d8)'
        : combat.round === 0
        ? '突袭轮结束，正式进入第 1 常规轮（未察觉者将于轮到自己行动时解除措手不及）'
        : '新的一轮开始'
    );
  }

  const nextEntry = foundPlayableEntry ? nextEntries[nextIndex] : undefined;
  let nextShared = combat.sharedTeamFeat;
  if (nextShared && nextEntry && nextShared.expiresBeforeTokenId === nextEntry.tokenId) {
    nextShared = undefined;
  }

  // 游标保留至怪物下一回合开始生成完本次仇恨窗后再推进，防止切掉其回合内吃到的反击/借机/迎击伤
  const nextCursors: Record<string, number> = { ...(combat.aggroCursorByMonster ?? {}) };

  let nextAggroCheck = undefined;
  let shouldOpenAggroModal = false;
  if (nextEntry && nextEntry.faction === 'enemy') {
    const nextProf = roster.characters[nextEntry.charId];
    if (hasRedCircleMechanism(nextProf)) {
      const nextItems = await OBR.scene.items.getItems([nextEntry.tokenId]);
      const nextState = nextItems[0]?.metadata?.[META_KEYS.TOKEN_STATE] as
        | TokenCombatMetadata
        | undefined;
      if (!nextState || nextState.hp > 0) {
        const mName =
          nextState?.customName ?? nextProf?.name ?? nextItems[0]?.name ?? '仇恨锁定敌人';
        nextAggroCheck = {
          active: true,
          monsterTokenId: nextEntry.tokenId,
          monsterCharId: nextEntry.charId,
          monsterName: mName,
          round: nextRound,
          sinceTs: nextCursors[nextEntry.tokenId] ?? 0,
        };
        shouldOpenAggroModal = true;
      }
    }
  }

  if (nextEntry && nextEntry.faction === 'enemy') {
    nextCursors[nextEntry.tokenId] = Date.now();
  }

  const patchedCombat = await patchSceneCombat((latest) => {
    const mergedCursors: Record<string, number> = {
      ...(latest.aggroCursorByMonster ?? {}),
      ...nextCursors,
    };
    return {
      ...latest,
      round: nextRound,
      activeIndex: nextIndex,
      entries: nextEntries,
      sharedTeamFeat: nextShared,
      aggroCursorByMonster: mergedCursors,
      aggroCheckSetup: nextAggroCheck,
    };
  });

  const nextCombat: SceneCombatMetadata = patchedCombat ?? {
    ...combat,
    round: nextRound,
    activeIndex: nextIndex,
    entries: nextEntries,
    sharedTeamFeat: nextShared,
    aggroCursorByMonster: nextCursors,
    aggroCheckSetup: nextAggroCheck,
  };

  if (nextEntry) {
    // 若下顺位是带红圈机制的存活敌方，在 sceneCombat 落盘后立刻弹出仇恨研判窗口，不被后续 HUD 刷新延迟或异常阻塞
    if (shouldOpenAggroModal) {
      try {
        const myId = await OBR.player.getId();
        await emitCrossIframeEvent({
          type: 'OPEN_AGGRO_MODAL',
          eventId: `agg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          monsterTokenId: nextEntry.tokenId,
          senderId: myId,
        });
      } catch {
        // ignore
      }
      await openExtensionModal('aggro_check', {
        monsterTokenId: nextEntry.tokenId,
      }).catch(() => {});
    }
    let displayName = roster.characters[nextEntry.charId]?.name ?? '目标单位';
    try {
      displayName = await settleStartOfTurn(nextEntry, roster);
    } catch {
      // ignore non-fatal HUD refresh errors so turn focus still fires
    }
    await broadcastFocusToken(nextEntry.tokenId, displayName).catch(() => {});
  }

  return nextCombat;
}

export async function applyBossAmbientStress(
  combat: SceneCombatMetadata,
  roster: RoomRosterMetadata
): Promise<number> {
  const rolled = rollDie(8);
  const pcEntries = combat.entries.filter((e) => e.faction === 'pc');
  const items = await OBR.scene.items.getItems(Array.from(new Set(pcEntries.map((e) => e.tokenId))));

  const summaries: string[] = [];
  const batchUpdates: Array<{
    tokenId: string;
    updater: (prev: TokenCombatMetadata | undefined) => TokenCombatMetadata | undefined;
  }> = [];
  const updatedTokenIds: string[] = [];
  const pendingPrompts: Array<
    | { type: 'PROMPT_THRESHOLD_50'; targetTokenId: string }
    | {
        type: 'PROMPT_OVERLOAD_100';
        targetTokenId: string;
        anomalyId: NonNullable<TokenCombatMetadata['anomalyId']>;
        solidified: boolean;
      }
  > = [];

  for (const item of items) {
    const token = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!token) continue;
    if ((token.extraBadges ?? []).includes('dead')) continue;
    const profile = roster.characters[token.charId];
    if (profile?.kind === 'animal') continue;

    const res = applyStressToToken(token, profile, rolled);
    batchUpdates.push({ tokenId: item.id, updater: () => res.nextToken });
    updatedTokenIds.push(item.id);

    const name = token.customName ?? profile?.name ?? item.name;
    summaries.push(`${name}(${res.nextToken.stress}/${res.nextToken.stressMax})`);

    if (res.triggeredThreshold50) {
      pendingPrompts.push({
        type: 'PROMPT_THRESHOLD_50',
        targetTokenId: item.id,
      });
    }
    if (res.triggeredOverload100 && res.overloadAnomaly) {
      pendingPrompts.push({
        type: 'PROMPT_OVERLOAD_100',
        targetTokenId: item.id,
        anomalyId: res.overloadAnomaly.id,
        solidified: res.solidifiedUsed,
      });
    }
  }

  if (batchUpdates.length > 0) {
    await writeTokensCombatBatch(batchUpdates);
    await syncTokensHudBatch({
      tokenIds: updatedTokenIds,
      combatActive: true,
      combatRound: combat.round,
      roster,
    });
  }

  for (const p of pendingPrompts) {
    if (p.type === 'PROMPT_THRESHOLD_50') {
      await sendBroadcast({
        type: 'PROMPT_THRESHOLD_50',
        targetTokenId: p.targetTokenId,
        options: ['deafened', 'dazzled', 'nauseated', 'exhausted'],
      });
    } else {
      await sendBroadcast({
        type: 'PROMPT_OVERLOAD_100',
        targetTokenId: p.targetTokenId,
        anomalyId: p.anomalyId,
        solidified: p.solidified,
      });
    }
  }

  await broadcastLog(
    'stress',
    `首领战环境底噪 +${rolled} (1d8 穿透)`,
    summaries.length > 0 ? `全员压力叠加：${summaries.join('、')}` : '当前先攻条内无已绑定的调查员'
  );

  return rolled;
}

/** 同阵营相邻区块内自由切手：将区块内后续未行动同伴提前至当前行动位 */
export async function executeBlockSwapTurn(params: {
  combat: SceneCombatMetadata;
  targetIndex: number;
  roster: RoomRosterMetadata;
}): Promise<SceneCombatMetadata> {
  const { combat, targetIndex, roster } = params;
  if (!combat.active || targetIndex <= combat.activeIndex || targetIndex >= combat.entries.length) {
    return combat;
  }

  const blocks = detectContiguousBlocks(combat.entries);
  const block = blocks.find(
    (b) =>
      combat.activeIndex >= b.startIndex &&
      combat.activeIndex <= b.endIndex &&
      targetIndex >= b.startIndex &&
      targetIndex <= b.endIndex
  );
  if (!block) return combat;

  const prevEntry = combat.entries[combat.activeIndex];
  const targetEntry = combat.entries[targetIndex];
  const surprisedSet = new Set(
    (combat as { surprisedTokenIds?: string[] }).surprisedTokenIds ?? []
  );
  if (
    combat.round === 0 &&
    targetEntry &&
    (targetEntry.actedInSurprise || surprisedSet.has(targetEntry.tokenId))
  ) {
    return combat;
  }

  const nextEntries = swapBlockEntryToActive(combat.entries, combat.activeIndex, targetIndex);
  const patchedCombat = await patchSceneCombat((latest) => ({
    ...latest,
    entries: nextEntries,
  }));
  const nextCombat: SceneCombatMetadata = patchedCombat ?? {
    ...combat,
    entries: nextEntries,
  };

  const pickedEntry = nextEntries[combat.activeIndex];
  const prevItems = prevEntry ? await OBR.scene.items.getItems([prevEntry.tokenId]) : [];
  const prevTokState = prevItems[0]?.metadata?.[META_KEYS.TOKEN_STATE] as
    | TokenCombatMetadata
    | undefined;
  const prevName =
    prevTokState?.customName ??
    roster.characters[prevEntry?.charId ?? '']?.name ??
    prevItems[0]?.name ??
    '原行动者';
  const pickedName = await settleStartOfTurn(pickedEntry, roster);
  await broadcastFocusToken(pickedEntry.tokenId, pickedName);
  await broadcastLog(
    'turn',
    `先攻区块#${block.blockId} 切手：${pickedName} 抢先行动`,
    `同阵营相邻区块内自由换手（${prevName} 顺延至本区块下一顺位，总行动次数不变）`
  );
  return nextCombat;
}

/** 准备动作 / 延迟触发插队：将目标顺位永久提前至当前行动位之前并完整刷新其本轮行动槽 */
export async function executeReadyJumpInTurn(params: {
  combat: SceneCombatMetadata;
  index: number;
  roster: RoomRosterMetadata;
  autoReturnToActive?: boolean;
  resolvedNote?: string;
  tokenStatePatch?: (cur: TokenCombatMetadata) => TokenCombatMetadata;
}): Promise<{
  nextCombat: SceneCombatMetadata;
  movedEntry: InitiativeEntry | null;
  dispName: string;
  hadReady: boolean;
  readyTriggerText?: string;
  readyPreparedAction?: string;
}> {
  const { combat, index, roster } = params;
  if (!combat.active || index < 0 || index >= combat.entries.length || index === combat.activeIndex) {
    return { nextCombat: combat, movedEntry: null, dispName: '', hadReady: false };
  }

  const targetIdx = index < combat.activeIndex ? combat.activeIndex - 1 : combat.activeIndex;
  const nextEntries = [...combat.entries];
  const [moved] = nextEntries.splice(index, 1);
  nextEntries.splice(targetIdx, 0, { ...moved, isDelayed: false });

  const items = await OBR.scene.items.getItems([moved.tokenId]);
  const item = items[0];
  const token = item?.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  const profile = roster.characters[moved.charId];
  const dispName = token?.customName ?? profile?.name ?? item?.name ?? moved.tokenId.slice(0, 6);
  const readyInfo = token?.readyAction;
  const hadReady = Boolean(readyInfo?.active);

  if (token) {
    const keepLock = token.turn.flatFooted.redCircleLocked;
    const freshTurn = createFreshTurnState(keepLock);
    if (params.autoReturnToActive) {
      // 已在准备触发窗内直接完成过骰结算：消耗本次插队动作并交回回合给原行动者
      freshTurn.standardUsed = true;
      freshTurn.moveUsed = true;
      freshTurn.fullRoundUsed = true;
      freshTurn.readySingleActionOnly = false;
      if (readyInfo?.hadMovedBeforeReady) {
        freshTurn.fiveFootStepUsed = true;
      }
      freshTurn.turnRecords = [
        params.resolvedNote
          ? `准备插队已结算（${params.resolvedNote}）`
          : `准备动作已结算（${readyInfo?.preparedAction ?? '预备动作'}）`,
      ];
    } else {
      if (hadReady) {
        // 准备动作插队：仅限单个标准或移动动作（禁整轮，标/移互斥）；若准备前本轮已移动则禁用 5 尺快步
        freshTurn.readySingleActionOnly = true;
        if (readyInfo?.hadMovedBeforeReady) {
          freshTurn.fiveFootStepUsed = true;
        }
      }
      freshTurn.turnRecords = hadReady
        ? [
            `准备动作触发插队（${readyInfo?.preparedAction ?? '预备动作'}；单动作${
              readyInfo?.hadMovedBeforeReady ? '' : '+可5尺快步'
            }）`,
          ]
        : ['解除延迟插队行动'];
    }
    const baseTok = params.tokenStatePatch ? params.tokenStatePatch(token) : token;
    const updatedTok: TokenCombatMetadata = {
      ...baseTok,
      readyAction: undefined,
      turn: freshTurn,
    };
    await writeTokenCombat(moved.tokenId, () => updatedTok);
    void clearReadyWatchZoneOverlay(moved.tokenId);
    await syncTokenHud(moved.tokenId, updatedTok, {
      profile,
      combatRound: combat.round,
      combatActive: true,
    });
  }

  const finalActiveIdx = params.autoReturnToActive
    ? Math.min(nextEntries.length - 1, targetIdx + 1)
    : targetIdx;
  const patchedCombat = await patchSceneCombat((latest) => ({
    ...latest,
    entries: nextEntries,
    activeIndex: finalActiveIdx,
  }));
  const nextCombat: SceneCombatMetadata = patchedCombat ?? {
    ...combat,
    entries: nextEntries,
    activeIndex: finalActiveIdx,
  };
  if (!params.autoReturnToActive) {
    await broadcastFocusToken(moved.tokenId, dispName);
  }
  await broadcastLog(
    'turn',
    params.autoReturnToActive
      ? `准备插队已结算：${dispName}`
      : hadReady
      ? `准备动作触发插队：${dispName}`
      : `先攻插队：${dispName}`,
    params.autoReturnToActive
      ? `${params.resolvedNote ? `${params.resolvedNote}｜` : ''}先攻顺位已永久提至原行动者之前，本轮准备动作已消耗并自动交回回合`
      : hadReady
      ? `触发条件【${readyInfo?.triggerText}】已达成，先攻顺位永久提至当前位，可执行单个标准或移动动作【${readyInfo?.preparedAction}】`
      : '已解除延迟并立刻切入当前行动位（原当前行动者顺延至下一位）'
  );

  return {
    nextCombat,
    movedEntry: moved,
    dispName,
    hadReady,
    readyTriggerText: readyInfo?.triggerText,
    readyPreparedAction: readyInfo?.preparedAction,
  };
}

/** 切换先攻条中指定单位（含多动全部顺位）的隐藏状态；同步隐藏/恢复地图血条并切换静物/活化立绘，不发全桌广播防止剧透 */
export async function toggleInitiativeEntryHidden(params: {
  combat: SceneCombatMetadata;
  tokenId: string;
  hidden: boolean;
  roster?: RoomRosterMetadata;
}): Promise<SceneCombatMetadata> {
  const { combat, tokenId, hidden, roster } = params;
  const patched = await patchSceneCombat((latest) => {
    const hasTarget = latest.entries.some((e) => e.tokenId === tokenId);
    if (!hasTarget) return null;
    const nextEntries = latest.entries.map((e) =>
      e.tokenId === tokenId
        ? hidden
          ? { ...e, hiddenFromPlayers: true }
          : { ...e, hiddenFromPlayers: undefined }
        : e
    );
    let nextActiveIndex = latest.activeIndex;
    if (latest.active && nextEntries[nextActiveIndex]?.hiddenFromPlayers) {
      const nextVisible = nextEntries.findIndex(
        (e, idx) => idx > nextActiveIndex && !e.hiddenFromPlayers
      );
      const wrapVisible =
        nextVisible >= 0 ? nextVisible : nextEntries.findIndex((e) => !e.hiddenFromPlayers);
      if (wrapVisible >= 0) nextActiveIndex = wrapVisible;
    }
    return {
      ...latest,
      entries: nextEntries,
      activeIndex: nextActiveIndex,
    };
  });

  // 同步棋子隐匿标记并立即刷新 HUD 与静物/活化双差分立绘
  const items = await OBR.scene.items.getItems([tokenId]).catch(() => []);
  const item = items[0];
  const token = item?.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  if (token) {
    const updatedTok: TokenCombatMetadata = {
      ...token,
      hiddenFromPlayers: hidden ? true : undefined,
    };
    await writeTokenCombat(tokenId, () => updatedTok);
    const profile = roster?.characters[token.charId];
    await syncTokenHud(tokenId, updatedTok, {
      profile,
      combatRound: (patched ?? combat).round,
      combatActive: (patched ?? combat).active,
    });
  }

  return patched ?? combat;
}

/** 隐藏先攻位现身：支持普通现身（留原位）或偷袭现身（立刻插队至当前行动位并挂 ambushReady 首击措手不及） */
export async function revealHiddenInitiativeEntry(params: {
  combat: SceneCombatMetadata;
  tokenId: string;
  roster: RoomRosterMetadata;
  ambushJumpIn: boolean;
}): Promise<{ nextCombat: SceneCombatMetadata; dispName: string }> {
  const { combat, tokenId, roster, ambushJumpIn } = params;
  const items = await OBR.scene.items.getItems([tokenId]);
  const item = items[0];
  const token = item?.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
  const profile = token ? roster.characters[token.charId] : undefined;
  const dispName = token?.customName ?? profile?.name ?? item?.name ?? tokenId.slice(0, 6);

  if (!ambushJumpIn || !combat.active) {
    const patched = await patchSceneCombat((latest) => {
      if (!latest.entries.some((e) => e.tokenId === tokenId)) return null;
      const nextEntries = latest.entries.map((e) =>
        e.tokenId === tokenId ? { ...e, hiddenFromPlayers: undefined } : e
      );
      return { ...latest, entries: nextEntries };
    });
    if (token) {
      const updatedTok: TokenCombatMetadata = {
        ...token,
        hiddenFromPlayers: undefined,
      };
      await writeTokenCombat(tokenId, () => updatedTok);
      await syncTokenHud(tokenId, updatedTok, {
        profile,
        combatRound: (patched ?? combat).round,
        combatActive: (patched ?? combat).active,
      });
    }
    await broadcastLog(
      'turn',
      `【现身】${dispName} 活化暴露于战场`,
      '已解除隐匿显露真身，将按原有敏捷顺位加入战斗'
    );
    return { nextCombat: patched ?? combat, dispName };
  }

  let nextActiveIdxAfter = combat.activeIndex;
  const patched = await patchSceneCombat((latest) => {
    const firstSlotIdx = latest.entries.findIndex((e) => e.tokenId === tokenId);
    if (firstSlotIdx < 0) return null;
    const unhidden = latest.entries.map((e) =>
      e.tokenId === tokenId ? { ...e, hiddenFromPlayers: undefined, isDelayed: false } : e
    );
    if (firstSlotIdx === latest.activeIndex) {
      nextActiveIdxAfter = latest.activeIndex;
      return { ...latest, entries: unhidden };
    }
    const targetIdx =
      firstSlotIdx < latest.activeIndex ? latest.activeIndex - 1 : latest.activeIndex;
    const nextEntries = [...unhidden];
    const [moved] = nextEntries.splice(firstSlotIdx, 1);
    nextEntries.splice(targetIdx, 0, moved);
    nextActiveIdxAfter = targetIdx;
    return {
      ...latest,
      entries: nextEntries,
      activeIndex: targetIdx,
    };
  });

  if (token) {
    const freshTurn = createFreshTurnState(token.turn.flatFooted.redCircleLocked);
    freshTurn.turnRecords = ['隐匿偷袭现身插队（首击按措手不及结算，禁闪避/反击）'];
    const updatedTok: TokenCombatMetadata = {
      ...token,
      hiddenFromPlayers: undefined,
      ambushReady: true,
      turn: freshTurn,
    };
    await writeTokenCombat(tokenId, () => updatedTok);
    await syncTokenHud(tokenId, updatedTok, {
      profile,
      combatRound: combat.round,
      combatActive: true,
    });
  }

  await broadcastFocusToken(tokenId, dispName).catch(() => {});
  await broadcastLog(
    'turn',
    `【偷袭现身】${dispName} 突然现身插队！`,
    '已从隐匿先攻位切入当前行动位（本击目标视为【措手不及】，无法闪避与反击；不加命中奖励骰；原行动者顺延至下一位）'
  );

  return {
    nextCombat: patched ?? { ...combat, activeIndex: nextActiveIdxAfter },
    dispName,
  };
}
