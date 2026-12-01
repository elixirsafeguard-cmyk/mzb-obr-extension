import { useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import {
  POPOVER_IDS,
  type CharacterProfile,
  type TokenCombatMetadata,
  type WeaponProfile,
} from '../types/metadata';
import type { ComputedActionMeta } from '../types/actionStateMachine';
import type { SkillKey } from '../types/rules';
import { countNearbyHumanAllies, useExtensionStore } from '../store/useExtensionStore';
import {
  formatRollSummary,
  isSuccessLevel,
  rollCoCCheck,
  rollDiceFormula,
  successLevelLabel,
} from '../rules/diceEngine';
import { resolveOpposedCheck, type OpposedTieMode } from '../rules/opposedRoll';
import {
  applyReactionResult,
  consumeActionInTurn,
  deriveTurnLimits,
} from '../rules/actionStateMachine';
import {
  addOrRefreshStatus,
  applyDamageToToken,
  removeStatus,
} from '../rules/statusRules';
import { buildTokenGeoList, doesThreatenCell } from '../geometry/gridMath';
import { writeTokenCombat } from '../obr/storage';
import { broadcastLog, sendBroadcast } from '../obr/broadcast';
import { syncTokenHud } from '../obr/tokenHudRenderer';

export type OpposedKind =
  | 'melee_attack'
  | 'aoo_normal'
  | 'aoo_trip'
  | 'aoo_grapple'
  | 'trip'
  | 'grapple'
  | 'pin'
  | 'bull_rush'
  | 'disarm'
  | 'feint'
  | 'dirty_trick'
  | 'escape_grapple';

type DefenseMode = 'dodge' | 'fight_back' | 'maneuver_def' | 'none';
type DirtyTrickStatus = 'blinded' | 'dazzled' | 'deafened' | 'entangled' | 'shaken' | 'sickened';

const DIRTY_TRICK_OPTIONS: Array<{ id: DirtyTrickStatus; label: string }> = [
  { id: 'blinded', label: '目盲' },
  { id: 'dazzled', label: '目眩' },
  { id: 'deafened', label: '耳聋' },
  { id: 'entangled', label: '纠缠' },
  { id: 'shaken', label: '战栗' },
  { id: 'sickened', label: '不适' },
];

const KIND_LABELS: Record<OpposedKind, string> = {
  melee_attack: '近战格斗对抗',
  aoo_normal: '借机攻击 · 常规伤害',
  aoo_trip: '借机攻击 · 绊摔留人(→俯卧)',
  aoo_grapple: '借机攻击 · 擒抱留人(→擒抱)',
  trip: '战技 · 绊摔(→俯卧)',
  grapple: '战技 · 擒抱',
  pin: '战技 · 压制(→无助)',
  bull_rush: '战技 · 推撞(5-10尺)',
  disarm: '战技 · 缴械',
  feint: '战技 · 虚招(→措手不及)',
  dirty_trick: '战技 · 阴招(施加状态)',
  escape_grapple: '战技 · 挣脱擒抱',
};

function isFirearm(w: WeaponProfile): boolean {
  return (
    w.category === 'handgun' ||
    w.category === 'rifle' ||
    w.category === 'shotgun' ||
    w.category === 'shotgun_slug'
  );
}

function getProfileSkill(
  profile: CharacterProfile | undefined,
  key: SkillKey,
  fallback: number
): number {
  const p = profile as unknown as Record<string, unknown> | undefined;
  const skills = p?.skills as Record<string, number> | undefined;
  const val = skills?.[key];
  return typeof val === 'number' && !Number.isNaN(val) && val > 0 ? val : fallback;
}

function getProfileStat(
  profile: CharacterProfile | undefined,
  key: string,
  fallback: number
): number {
  const p = profile as unknown as Record<string, unknown> | undefined;
  const stats = p?.stats as Record<string, number> | undefined;
  const val = stats?.[key] ?? stats?.[key.toUpperCase()];
  return typeof val === 'number' && !Number.isNaN(val) && val > 0 ? val : fallback;
}

function getProfileDb(profile: CharacterProfile | undefined): string {
  const p = profile as unknown as Record<string, unknown> | undefined;
  const stats = p?.stats as Record<string, unknown> | undefined;
  const raw = p?.damageBonus ?? p?.db ?? stats?.db ?? stats?.damageBonus;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : '0';
}

function defaultDodgeValue(profile: CharacterProfile | undefined): number {
  const dexHalf = Math.max(1, Math.floor(getProfileStat(profile, 'dex', 50) / 2));
  return getProfileSkill(profile, 'dodge', dexHalf);
}

function isAoOKind(kind: OpposedKind): boolean {
  return kind === 'aoo_normal' || kind === 'aoo_trip' || kind === 'aoo_grapple';
}

function isManeuverKind(kind: OpposedKind): boolean {
  return (
    kind === 'aoo_trip' ||
    kind === 'aoo_grapple' ||
    kind === 'trip' ||
    kind === 'grapple' ||
    kind === 'pin' ||
    kind === 'bull_rush' ||
    kind === 'disarm' ||
    kind === 'feint' ||
    kind === 'dirty_trick' ||
    kind === 'escape_grapple'
  );
}

export interface OpposedCombatModalProps {
  modalMode: 'aoo_prompt' | 'opposed_roll';
  initialProvokerId?: string;
  initialAttackerIds?: string[];
  initialAttackerId?: string;
  initialDefenderId?: string;
  initialOpposedKind?: string;
  initialReason?: string;
  initialDirtyTrick?: string;
}

export function OpposedCombatModal({
  modalMode,
  initialProvokerId = '',
  initialAttackerIds = [],
  initialAttackerId = '',
  initialDefenderId = '',
  initialOpposedKind = '',
  initialReason = '',
  initialDirtyTrick = '',
}: OpposedCombatModalProps) {
  const { obrReady, roster, combat, sceneTokens, gridDpi } = useExtensionStore();

  const allTokens = useMemo(() => Object.values(sceneTokens), [sceneTokens]);

  const isAoOMode = modalMode === 'aoo_prompt';
  const defaultKind: OpposedKind =
    initialOpposedKind && initialOpposedKind in KIND_LABELS
      ? (initialOpposedKind as OpposedKind)
      : isAoOMode
      ? 'aoo_normal'
      : 'melee_attack';

  const [kind, setKind] = useState<OpposedKind>(defaultKind);
  const [attackerId, setAttackerId] = useState<string>(
    isAoOMode ? initialAttackerIds[0] ?? initialAttackerId : initialAttackerId
  );
  const [defenderId, setDefenderId] = useState<string>(
    isAoOMode ? initialProvokerId || initialDefenderId : initialDefenderId
  );
  const [defenseMode, setDefenseMode] = useState<DefenseMode>(
    isManeuverKind(defaultKind) ? 'maneuver_def' : isAoOMode ? 'none' : 'dodge'
  );
  const [dirtyTrick, setDirtyTrick] = useState<DirtyTrickStatus>(
    DIRTY_TRICK_OPTIONS.some((o) => o.id === initialDirtyTrick)
      ? (initialDirtyTrick as DirtyTrickStatus)
      : 'blinded'
  );

  const [attackerSkill, setAttackerSkill] = useState<number>(50);
  const [defenderSkill, setDefenderSkill] = useState<number>(35);
  const [attackerBonus, setAttackerBonus] = useState<number>(0);
  const [attackerPenalty, setAttackerPenalty] = useState<number>(0);
  const [defenderBonus, setDefenderBonus] = useState<number>(0);
  const [defenderPenalty, setDefenderPenalty] = useState<number>(0);

  const [attackerDamageExpr, setAttackerDamageExpr] = useState<string>('1d3+db');
  const [defenderDamageExpr, setDefenderDamageExpr] = useState<string>('1d3+db');

  const [consumeAttackerSlot, setConsumeAttackerSlot] = useState<boolean>(true);
  const [consumeDefenderReaction, setConsumeDefenderReaction] = useState<boolean>(
    !isAoOMode && !isManeuverKind(defaultKind)
  );

  const [resolvedAttackerIds, setResolvedAttackerIds] = useState<string[]>([]);
  const [resultLines, setResultLines] = useState<string[]>([]);
  const [winnerBanner, setWinnerBanner] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  // 自动识别威胁列表（借机模式）
  const threateningAttackers = useMemo(() => {
    if (!isAoOMode) return [];
    const ids = new Set<string>(initialAttackerIds.filter((id) => Boolean(sceneTokens[id])));
    const provoker = defenderId ? sceneTokens[defenderId] : undefined;
    if (provoker && ids.size === 0) {
      const geos = buildTokenGeoList(sceneTokens, roster, gridDpi);
      const selfGeo = geos.find((g) => g.id === provoker.id);
      if (selfGeo) {
        for (const other of geos) {
          if (other.id === selfGeo.id || other.faction === selfGeo.faction) continue;
          const tok = sceneTokens[other.id];
          if (!tok || tok.state.hp <= 0) continue;
          const incapacitated = tok.state.statuses.some(
            (st) =>
              st.id === 'dying' ||
              st.id === 'helpless' ||
              st.id === 'paralyzed' ||
              st.id === 'dazed'
          );
          if (incapacitated) continue;
          if (selfGeo.cells.some((c) => doesThreatenCell(other, c))) {
            ids.add(other.id);
          }
        }
      }
    }
    return Array.from(ids)
      .map((id) => sceneTokens[id])
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [isAoOMode, initialAttackerIds, defenderId, sceneTokens, roster, gridDpi]);

  // 自动补齐默认攻防双方
  useEffect(() => {
    if (!obrReady || allTokens.length === 0) return;
    if (!attackerId || !sceneTokens[attackerId]) {
      const candidate =
        threateningAttackers[0] ??
        allTokens.find((t) => t.id !== defenderId) ??
        allTokens[0];
      if (candidate) setAttackerId(candidate.id);
    }
    if (!defenderId || !sceneTokens[defenderId]) {
      const atkTok = attackerId ? sceneTokens[attackerId] : undefined;
      const opp =
        allTokens.find((t) => t.id !== attackerId && (!atkTok || t.state.faction !== atkTok.state.faction)) ??
        allTokens.find((t) => t.id !== attackerId);
      if (opp) setDefenderId(opp.id);
    }
  }, [obrReady, allTokens, attackerId, defenderId, sceneTokens, threateningAttackers]);

  const attackerTok = attackerId ? sceneTokens[attackerId] : undefined;
  const defenderTok = defenderId ? sceneTokens[defenderId] : undefined;
  const attackerProf = attackerTok ? roster.characters[attackerTok.state.charId] : undefined;
  const defenderProf = defenderTok ? roster.characters[defenderTok.state.charId] : undefined;

  const attackerName = attackerTok
    ? attackerTok.state.customName ?? attackerProf?.name ?? attackerTok.name
    : '未选攻方';
  const defenderName = defenderTok
    ? defenderTok.state.customName ?? defenderProf?.name ?? defenderTok.name
    : '未选守方';

  const attackerMeleeWeapons = useMemo(() => {
    const list = (attackerProf?.weapons ?? []).filter((w) => !isFirearm(w));
    return list;
  }, [attackerProf]);

  const defenderMeleeWeapons = useMemo(() => {
    const list = (defenderProf?.weapons ?? []).filter((w) => !isFirearm(w));
    return list;
  }, [defenderProf]);

  const attackerLimits = useMemo(() => {
    if (!attackerTok) return null;
    return deriveTurnLimits({
      token: attackerTok.state,
      profile: attackerProf,
      nearbyHumanAllies: countNearbyHumanAllies(attackerTok.id, sceneTokens, roster, gridDpi),
      isSurpriseRound: combat.active && combat.round === 0,
      receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
  }, [attackerTok, attackerProf, sceneTokens, roster, gridDpi, combat.active, combat.round, combat.sharedTeamFeat]);

  const defenderLimits = useMemo(() => {
    if (!defenderTok) return null;
    return deriveTurnLimits({
      token: defenderTok.state,
      profile: defenderProf,
      nearbyHumanAllies: countNearbyHumanAllies(defenderTok.id, sceneTokens, roster, gridDpi),
      isSurpriseRound: combat.active && combat.round === 0,
      receivingSharedTeamFeat: Boolean(combat.sharedTeamFeat),
    });
  }, [defenderTok, defenderProf, sceneTokens, roster, gridDpi, combat.active, combat.round, combat.sharedTeamFeat]);

  const attackerNearbyAllies = useMemo(() => {
    if (!attackerTok) return 0;
    return countNearbyHumanAllies(attackerTok.id, sceneTokens, roster, gridDpi);
  }, [attackerTok, sceneTokens, roster, gridDpi]);

  // 切换动作种类时自动匹配默认防守模式与消耗勾选
  useEffect(() => {
    if (isManeuverKind(kind)) {
      setDefenseMode('maneuver_def');
      setConsumeDefenderReaction(false);
    } else if (kind === 'aoo_normal') {
      const defLocked = Boolean(defenderTok?.state.turn.flatFooted.reactionExhausted);
      setDefenseMode(defLocked ? 'none' : 'dodge');
      setConsumeDefenderReaction(false);
    } else {
      const defLocked = Boolean(defenderTok?.state.turn.flatFooted.reactionExhausted);
      setDefenseMode(defLocked ? 'none' : 'dodge');
      setConsumeDefenderReaction(!defLocked);
    }
  }, [kind, defenderTok?.id, defenderTok?.state.turn.flatFooted.reactionExhausted]);

  // 自动填充攻防技能与默认近战伤害表达式
  useEffect(() => {
    if (!attackerTok) return;
    setAttackerSkill(getProfileSkill(attackerProf, 'fighting_brawl', 50));
    const firstW = attackerMeleeWeapons[0];
    setAttackerDamageExpr(firstW?.damage || '1d3+db');
    setAttackerBonus(isManeuverKind(kind) && attackerNearbyAllies > 0 ? 1 : 0);
    setAttackerPenalty(0);
  }, [attackerTok?.id, attackerProf, attackerMeleeWeapons, kind, attackerNearbyAllies]);

  useEffect(() => {
    if (!defenderTok) return;
    const fightVal = getProfileSkill(defenderProf, 'fighting_brawl', 45);
    const dodgeVal = defaultDodgeValue(defenderProf);
    if (defenseMode === 'dodge') {
      setDefenderSkill(dodgeVal);
      setDefenderPenalty(defenderLimits?.nextReactionPenaltyDice ?? 0);
    } else if (defenseMode === 'fight_back') {
      setDefenderSkill(fightVal);
      setDefenderPenalty(defenderLimits?.nextReactionPenaltyDice ?? 0);
    } else if (defenseMode === 'maneuver_def') {
      setDefenderSkill(Math.max(fightVal, dodgeVal));
      setDefenderPenalty(0);
    } else {
      setDefenderPenalty(0);
    }
    const firstDefW = defenderMeleeWeapons[0];
    setDefenderDamageExpr(firstDefW?.damage || '1d3+db');
  }, [defenderTok?.id, defenderProf, defenseMode, defenderLimits?.nextReactionPenaltyDice, defenderMeleeWeapons]);

  const closeModal = () => void OBR.modal.close(POPOVER_IDS.MODAL_ROUTER);

  const handleRollAndResolve = async () => {
    if (!attackerTok || !defenderTok || !attackerLimits || !defenderLimits) return;
    setBusy(true);
    try {
      const aRoll = rollCoCCheck({
        target: attackerSkill,
        bonusDice: attackerBonus,
        penaltyDice: attackerPenalty,
      });

      const isOpposed = defenseMode !== 'none';
      const dRoll = isOpposed
        ? rollCoCCheck({
            target: defenderSkill,
            bonusDice: defenderBonus,
            penaltyDice: defenderPenalty,
          })
        : null;

      let winner: 'attacker' | 'defender' | 'none' | 'tie' = 'none';
      let verdictReason = '';

      if (!isOpposed || !dRoll) {
        if (isSuccessLevel(aRoll.level)) {
          winner = 'attacker';
          verdictReason = `无闪避直击：攻方【${successLevelLabel(aRoll.level)}】命中`;
        } else {
          winner = 'none';
          verdictReason = `无闪避直击：攻方【${successLevelLabel(aRoll.level)}】落空`;
        }
      } else {
        const tieMode: OpposedTieMode =
          defenseMode === 'dodge'
            ? 'dodge'
            : defenseMode === 'fight_back'
            ? 'fight_back'
            : 'maneuver';
        const res = resolveOpposedCheck(aRoll, dRoll, tieMode);
        winner = res.winner;
        verdictReason = res.reason;
      }

      const lines: string[] = [];
      lines.push(`攻方【${attackerName}】：${formatRollSummary(aRoll)}`);
      if (dRoll) {
        const defTag =
          defenseMode === 'dodge'
            ? '闪避'
            : defenseMode === 'fight_back'
            ? '反击'
            : '战技抵抗';
        lines.push(`守方【${defenderName}】(${defTag})：${formatRollSummary(dRoll)}`);
      }
      lines.push(`判定：${verdictReason}`);

      let nextAttacker: TokenCombatMetadata = {
        ...attackerTok.state,
        statuses: [...attackerTok.state.statuses],
        turn: { ...attackerTok.state.turn },
      };
      let nextDefender: TokenCombatMetadata = {
        ...defenderTok.state,
        statuses: [...defenderTok.state.statuses],
        turn: { ...defenderTok.state.turn },
      };

      const actionLabel = KIND_LABELS[kind];
      let attackerDirty = false;
      let defenderDirty = false;
      let logKind: 'roll' | 'damage' | 'status' | 'turn' = 'roll';

      // 1. 消耗攻方行动槽（借机耗反应 / 常规格斗或战技耗标准）
      if (consumeAttackerSlot) {
        if (isAoOKind(kind)) {
          nextAttacker.turn = applyReactionResult(
            nextAttacker.turn,
            attackerLimits.extraReactionsMax,
            true
          );
          nextAttacker.turn.turnRecords = [
            ...(nextAttacker.turn.turnRecords ?? []),
            `${actionLabel}→${defenderName}(${winner === 'attacker' ? '胜' : '未果'})`,
          ];
          lines.push(`已消耗【${attackerName}】1 次反应动作`);
          attackerDirty = true;
        } else {
          const syntheticStd = {
            id: kind === 'melee_attack' ? 'melee_attack' : 'combat_maneuver',
            slot: 'standard',
            enabled: true,
            provokesAoO: false,
            canUseHalfMoveBonus: false,
            triggersDyingRuptureWarning: false,
          } as unknown as ComputedActionMeta;
          nextAttacker.turn = consumeActionInTurn(nextAttacker.turn, syntheticStd);
          nextAttacker.turn.turnRecords = [
            ...(nextAttacker.turn.turnRecords ?? []),
            `${actionLabel}→${defenderName}(${winner === 'attacker' ? '胜' : '未果'})`,
          ];
          lines.push(`已消耗【${attackerName}】1 次标准动作`);
          attackerDirty = true;
        }
      }

      // 2. 消耗守方反应槽（闪避 / 反击）
      if (consumeDefenderReaction && (defenseMode === 'dodge' || defenseMode === 'fight_back')) {
        const defSucceeded = winner === 'defender';
        nextDefender.turn = applyReactionResult(
          nextDefender.turn,
          defenderLimits.extraReactionsMax,
          defSucceeded
        );
        const lockedNow = nextDefender.turn.flatFooted.reactionExhausted;
        nextDefender.turn.turnRecords = [
          ...(nextDefender.turn.turnRecords ?? []),
          `反应[${defenseMode === 'dodge' ? '闪避' : '反击'}]${defSucceeded ? '成功' : '失败'}`,
        ];
        lines.push(
          `已消耗【${defenderName}】1 次反应动作${
            lockedNow ? '（失败或耗尽，立即陷入【措手不及】）' : ''
          }`
        );
        defenderDirty = true;
      }

      // 3. 结算伤害或状态
      const dyingPrompts: Array<{
        tokenId: string;
        difficulty: 'regular' | 'hard' | 'extreme';
        reason: string;
      }> = [];

      if (winner === 'attacker') {
        if (kind === 'melee_attack' || kind === 'aoo_normal') {
          const atkDb = getProfileDb(attackerProf);
          const dmgRoll = rollDiceFormula(attackerDamageExpr || '1d3+db', atkDb);
          const isExtremeImpale = aRoll.level === 'extreme' || aRoll.level === 'critical';
          const dmgRes = applyDamageToToken(nextDefender, defenderProf, dmgRoll.total, {
            sourceLabel: `${attackerName}·${actionLabel}`,
          });
          nextDefender = dmgRes.nextToken;
          defenderDirty = true;
          logKind = 'damage';
          lines.push(
            `伤害掷骰 ${dmgRoll.expression} (${dmgRoll.breakdown}) = ${dmgRoll.total}${
              isExtremeImpale ? ' [极难/大成功，若武器贯穿可按规则补满伤]' : ''
            }`
          );
          lines.push(
            `【${defenderName}】血条已同步：${
              dmgRes.notes.join('，') ||
              `-${dmgRes.actualHpLoss} HP (剩余 ${nextDefender.hp}/${nextDefender.maxHp})`
            }`
          );
          if (dmgRes.dyingDifficulty) {
            dyingPrompts.push({
              tokenId: defenderTok.id,
              difficulty: dmgRes.dyingDifficulty,
              reason: `${attackerName}·${actionLabel}`,
            });
          }
        } else if (kind === 'aoo_trip' || kind === 'trip') {
          nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, { id: 'prone' });
          defenderDirty = true;
          logKind = 'status';
          lines.push(`【${defenderName}】已自动施加【俯卧】状态`);
        } else if (kind === 'aoo_grapple' || kind === 'grapple') {
          nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, { id: 'grappled' });
          defenderDirty = true;
          logKind = 'status';
          lines.push(`【${defenderName}】已自动施加【擒抱】状态（锁死移动）`);
        } else if (kind === 'pin') {
          nextDefender.statuses = addOrRefreshStatus(
            addOrRefreshStatus(nextDefender.statuses, { id: 'pinned' }),
            { id: 'helpless' }
          );
          defenderDirty = true;
          logKind = 'status';
          lines.push(`【${defenderName}】已自动施加【压制】与【无助】状态`);
        } else if (kind === 'feint') {
          nextDefender.turn = {
            ...nextDefender.turn,
            flatFooted: { ...nextDefender.turn.flatFooted, reactionExhausted: true },
          };
          defenderDirty = true;
          logKind = 'status';
          lines.push(`【${defenderName}】虚招得手，已陷入【措手不及】锁死反应区`);
        } else if (kind === 'dirty_trick') {
          nextDefender.statuses = addOrRefreshStatus(nextDefender.statuses, { id: dirtyTrick });
          defenderDirty = true;
          logKind = 'status';
          const opt = DIRTY_TRICK_OPTIONS.find((o) => o.id === dirtyTrick);
          lines.push(`【${defenderName}】已自动施加阴招状态【${opt?.label ?? dirtyTrick}】`);
        } else if (kind === 'escape_grapple') {
          nextAttacker.statuses = removeStatus(
            removeStatus(nextAttacker.statuses, 'grappled'),
            'pinned'
          );
          attackerDirty = true;
          logKind = 'status';
          lines.push(`【${attackerName}】已成功挣脱，解除【擒抱/压制】状态`);
        } else if (kind === 'bull_rush') {
          logKind = 'status';
          lines.push(`推撞成功：可将【${defenderName}】击退 1–2 格（5–10 尺）`);
        } else if (kind === 'disarm') {
          logKind = 'status';
          lines.push(`缴械成功：【${defenderName}】手持武器/道具被击落`);
        }
      } else if (winner === 'defender' && defenseMode === 'fight_back') {
        const defDb = getProfileDb(defenderProf);
        const counterRoll = rollDiceFormula(defenderDamageExpr || '1d3+db', defDb);
        const dmgRes = applyDamageToToken(nextAttacker, attackerProf, counterRoll.total, {
          sourceLabel: `${defenderName}·反击`,
        });
        nextAttacker = dmgRes.nextToken;
        attackerDirty = true;
        logKind = 'damage';
        lines.push(
          `反击命中！伤害 ${counterRoll.expression} (${counterRoll.breakdown}) = ${counterRoll.total}`
        );
        lines.push(
          `【${attackerName}】血条已同步：${
            dmgRes.notes.join('，') ||
            `-${dmgRes.actualHpLoss} HP (剩余 ${nextAttacker.hp}/${nextAttacker.maxHp})`
          }`
        );
        if (dmgRes.dyingDifficulty) {
          dyingPrompts.push({
            tokenId: attackerTok.id,
            difficulty: dmgRes.dyingDifficulty,
            reason: `${defenderName}·反击`,
          });
        }
      }

      // 4. 写回地图棋子与血条 HUD
      if (attackerDirty) {
        try {
          await writeTokenCombat(attackerTok.id, () => nextAttacker);
          await syncTokenHud(attackerTok.id, nextAttacker, {
            profile: attackerProf,
            combatRound: combat.round,
          });
        } catch {
          lines.push(`提示：【${attackerName}】棋子已锁定，请 GM 手动更新其状态/血条`);
        }
      }
      if (defenderDirty) {
        try {
          await writeTokenCombat(defenderTok.id, () => nextDefender);
          await syncTokenHud(defenderTok.id, nextDefender, {
            profile: defenderProf,
            combatRound: combat.round,
          });
        } catch {
          lines.push(`提示：【${defenderName}】棋子已锁定，请 GM 手动更新其状态/血条`);
        }
      }

      const roundPrefix = combat.active ? `[第${combat.round}轮] ` : '';
      const winnerShort =
        winner === 'attacker'
          ? `${attackerName} 胜出`
          : winner === 'defender'
          ? `${defenderName} 防守/反击胜出`
          : winner === 'tie'
          ? '同级同技能平手'
          : '双方均未命中';

      await broadcastLog(
        logKind,
        `${roundPrefix}${actionLabel}：${attackerName} VS ${defenderName} => ${winnerShort}`,
        lines.join(' | '),
        aRoll
      );

      for (const dp of dyingPrompts) {
        await sendBroadcast({
          type: 'PROMPT_DYING_CHECK',
          targetTokenId: dp.tokenId,
          difficulty: dp.difficulty,
          reason: dp.reason,
        });
      }

      setWinnerBanner(winnerShort);
      setResultLines(lines);
      if (isAoOMode && !resolvedAttackerIds.includes(attackerTok.id)) {
        setResolvedAttackerIds((prev) => [...prev, attackerTok.id]);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!obrReady) {
    return (
      <div className="panel">
        <header className="panel-header">
          <h1>{isAoOMode ? '借机攻击拦截窗口' : '对抗检定结算窗口'}</h1>
          <button type="button" className="btn-xs" onClick={closeModal}>
            关闭
          </button>
        </header>
        <p className="muted">正在读取场景棋子数据...</p>
      </div>
    );
  }

  const attackerReactionLocked = Boolean(attackerTok?.state.turn.flatFooted.reactionExhausted);
  const defenderReactionLocked = Boolean(defenderTok?.state.turn.flatFooted.reactionExhausted);

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>
          {isAoOMode
            ? '借机攻击触发 · 自动掷骰拦截'
            : '对抗检定 · 标准 CoC 7e 结算窗口'}
        </h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {isAoOMode && (
        <section className="card stack-sm">
          <div>
            <strong>[!] 诱发借机：</strong>
            {defenderName}
            {initialReason ? `（${initialReason}）` : ''}
          </div>
          {threateningAttackers.length > 0 && (
            <div className="pill-row">
              <span className="muted">可拦截单位：</span>
              {threateningAttackers.map((t) => {
                const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                const done = resolvedAttackerIds.includes(t.id);
                const locked = Boolean(t.state.turn.flatFooted.reactionExhausted);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`btn-xs ${attackerId === t.id ? 'accent' : ''}`}
                    onClick={() => {
                      setAttackerId(t.id);
                      setResultLines([]);
                      setWinnerBanner('');
                    }}
                  >
                    {n}
                    {done ? ' [已借机✓]' : locked ? ' [反应已锁]' : ''}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="card stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <div className="form-row">
            <label>结算类型</label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as OpposedKind)}
              style={{ maxWidth: 220 }}
            >
              {isAoOMode ? (
                <>
                  <option value="aoo_normal">{KIND_LABELS.aoo_normal}</option>
                  <option value="aoo_trip">{KIND_LABELS.aoo_trip}</option>
                  <option value="aoo_grapple">{KIND_LABELS.aoo_grapple}</option>
                </>
              ) : (
                (Object.keys(KIND_LABELS) as OpposedKind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))
              )}
            </select>
          </div>
          {kind === 'dirty_trick' && (
            <div className="form-row">
              <label>阴招状态</label>
              <select
                value={dirtyTrick}
                onChange={(e) => setDirtyTrick(e.target.value as DirtyTrickStatus)}
              >
                {DIRTY_TRICK_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* 攻方配置 */}
        <div
          className="stack-sm"
          style={{
            border: '1px solid #808080',
            padding: 6,
            background: '#ececec',
          }}
        >
          <div className="form-row" style={{ justifyContent: 'space-between' }}>
            <div className="form-row">
              <label>
                <strong>{isAoOMode ? '借机拦截方' : '进攻/发起方'}</strong>
              </label>
              <select
                value={attackerId}
                onChange={(e) => setAttackerId(e.target.value)}
                style={{ maxWidth: 160 }}
              >
                {allTokens.map((t) => {
                  const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                  return (
                    <option key={t.id} value={t.id}>
                      {n} (HP {t.state.hp}/{t.state.maxHp})
                    </option>
                  );
                })}
              </select>
            </div>
            {isAoOKind(kind) && attackerReactionLocked && (
              <span className="mini-tag" style={{ color: '#991b1b' }}>
                [!] 反应区已锁
              </span>
            )}
            {isManeuverKind(kind) && attackerNearbyAllies > 0 && (
              <span className="mini-tag ok-tag">同伴邻接 +1奖骰</span>
            )}
          </div>

          <div className="form-row">
            <label>技能值</label>
            <input
              type="number"
              min={1}
              max={100}
              style={{ width: 54 }}
              value={attackerSkill}
              onChange={(e) =>
                setAttackerSkill(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)))
              }
            />
            <label>奖骰</label>
            <input
              type="number"
              min={0}
              max={3}
              style={{ width: 44 }}
              value={attackerBonus}
              onChange={(e) => setAttackerBonus(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
            <label>惩骰</label>
            <input
              type="number"
              min={0}
              max={3}
              style={{ width: 44 }}
              value={attackerPenalty}
              onChange={(e) => setAttackerPenalty(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
          </div>

          {(kind === 'melee_attack' || kind === 'aoo_normal') && (
            <div className="form-row">
              <label>武器/伤害</label>
              {attackerMeleeWeapons.length > 0 && (
                <select
                  onChange={(e) => {
                    if (e.target.value) setAttackerDamageExpr(e.target.value);
                  }}
                  defaultValue={attackerMeleeWeapons[0]?.damage || '1d3+db'}
                  style={{ maxWidth: 140 }}
                >
                  {attackerMeleeWeapons.map((w) => (
                    <option key={w.id} value={w.damage}>
                      {w.name} ({w.damage})
                    </option>
                  ))}
                  <option value="1d3+db">徒手 (1d3+db)</option>
                </select>
              )}
              <input
                type="text"
                style={{ width: 96 }}
                value={attackerDamageExpr}
                onChange={(e) => setAttackerDamageExpr(e.target.value)}
                placeholder="1d3+db"
              />
              <span className="muted">DB:{getProfileDb(attackerProf)}</span>
            </div>
          )}
        </div>

        {/* 守方配置 */}
        <div
          className="stack-sm"
          style={{
            border: '1px solid #808080',
            padding: 6,
            background: '#ececec',
          }}
        >
          <div className="form-row" style={{ justifyContent: 'space-between' }}>
            <div className="form-row">
              <label>
                <strong>{isAoOMode ? '被拦截目标' : '防守/对抗目标'}</strong>
              </label>
              <select
                value={defenderId}
                onChange={(e) => setDefenderId(e.target.value)}
                style={{ maxWidth: 160 }}
              >
                {allTokens.map((t) => {
                  const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                  return (
                    <option key={t.id} value={t.id}>
                      {n} (HP {t.state.hp}/{t.state.maxHp})
                    </option>
                  );
                })}
              </select>
            </div>
            {defenderReactionLocked && (
              <span className="mini-tag" style={{ color: '#991b1b' }}>
                [!] 守方措手不及
              </span>
            )}
          </div>

          <div className="form-row">
            <label>应对方式</label>
            <select
              value={defenseMode}
              onChange={(e) => setDefenseMode(e.target.value as DefenseMode)}
            >
              {isManeuverKind(kind) ? (
                <>
                  <option value="maneuver_def">战技抵抗 (平局比技能值高者胜)</option>
                  <option value="none">不抵抗 (仅攻方单掷)</option>
                </>
              ) : (
                <>
                  <option value="dodge">闪避对抗 (平局守方胜)</option>
                  <option value="fight_back">反击对抗 (平局攻方胜)</option>
                  <option value="none">不闪避 / 措手不及 (仅攻方单掷)</option>
                </>
              )}
            </select>
          </div>

          {defenseMode !== 'none' && (
            <div className="form-row">
              <label>守方技能</label>
              <input
                type="number"
                min={1}
                max={100}
                style={{ width: 54 }}
                value={defenderSkill}
                onChange={(e) =>
                  setDefenderSkill(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)))
                }
              />
              {isManeuverKind(kind) && defenderProf && (
                <>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() =>
                      setDefenderSkill(getProfileSkill(defenderProf, 'fighting_brawl', 45))
                    }
                  >
                    用格斗
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => setDefenderSkill(defaultDodgeValue(defenderProf))}
                  >
                    用闪避
                  </button>
                </>
              )}
              <label>奖骰</label>
              <input
                type="number"
                min={0}
                max={3}
                style={{ width: 44 }}
                value={defenderBonus}
                onChange={(e) => setDefenderBonus(Math.max(0, parseInt(e.target.value, 10) || 0))}
              />
              <label>惩骰</label>
              <input
                type="number"
                min={0}
                max={3}
                style={{ width: 44 }}
                value={defenderPenalty}
                onChange={(e) => setDefenderPenalty(Math.max(0, parseInt(e.target.value, 10) || 0))}
              />
            </div>
          )}

          {defenseMode === 'fight_back' && (
            <div className="form-row">
              <label>反击伤害</label>
              {defenderMeleeWeapons.length > 0 && (
                <select
                  onChange={(e) => {
                    if (e.target.value) setDefenderDamageExpr(e.target.value);
                  }}
                  defaultValue={defenderMeleeWeapons[0]?.damage || '1d3+db'}
                  style={{ maxWidth: 140 }}
                >
                  {defenderMeleeWeapons.map((w) => (
                    <option key={w.id} value={w.damage}>
                      {w.name} ({w.damage})
                    </option>
                  ))}
                  <option value="1d3+db">徒手 (1d3+db)</option>
                </select>
              )}
              <input
                type="text"
                style={{ width: 96 }}
                value={defenderDamageExpr}
                onChange={(e) => setDefenderDamageExpr(e.target.value)}
                placeholder="1d3+db"
              />
              <span className="muted">DB:{getProfileDb(defenderProf)}</span>
            </div>
          )}
        </div>

        {/* 行动槽消耗选项 */}
        <div className="form-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <label className="feat-check">
            <input
              type="checkbox"
              checked={consumeAttackerSlot}
              onChange={(e) => setConsumeAttackerSlot(e.target.checked)}
            />
            <span>
              消耗【{attackerName}】{isAoOKind(kind) ? '1 次反应动作' : '1 次标准动作'}
            </span>
          </label>
          {(defenseMode === 'dodge' || defenseMode === 'fight_back') && (
            <label className="feat-check">
              <input
                type="checkbox"
                checked={consumeDefenderReaction}
                onChange={(e) => setConsumeDefenderReaction(e.target.checked)}
              />
              <span>
                消耗【{defenderName}】1 次反应动作 (连反惩骰 +{defenderLimits?.nextReactionPenaltyDice ?? 0})
              </span>
            </label>
          )}
        </div>

        <button
          type="button"
          className="danger full-width"
          disabled={busy || !attackerTok || !defenderTok || attackerId === defenderId}
          onClick={() => void handleRollAndResolve()}
        >
          {isAoOKind(kind)
            ? '自动掷骰执行借机拦截（消耗反应并同步血条/状态）'
            : '自动双方掷骰并结算对抗结果'}
        </button>

        {resultLines.length > 0 && (
          <div className="roll-banner stack-sm">
            <div>
              <strong>结算结果：{winnerBanner}</strong>
            </div>
            {resultLines.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
            <div className="pill-row" style={{ marginTop: 4 }}>
              <button type="button" className="btn-xs accent" onClick={closeModal}>
                完成并关闭
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
