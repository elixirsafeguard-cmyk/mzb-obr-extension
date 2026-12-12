import { commitDamageToToken } from '../obr/damagePipeline';
import { useEffect, useState } from 'react';
import type { RoomRosterMetadata, SceneCombatMetadata } from '../types/metadata';
import type { ConcealmentLevel, DiceRollResult, LightTier, StatusId } from '../types/rules';
import { findFloorZoneForPoint, getShortFloorLabel } from '../geometry/floorDistance';
import { flyTokenToFloorZone } from '../obr/crossFloorFlight';
import { useExtensionStore, type TrackedToken } from '../store/useExtensionStore';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';
import type { ParsedSceneEnvironment } from '../geometry/parasiticAdapter';
import { formatRollSummary, rollCoCCheck, rollDiceFormula } from '../rules/diceEngine';
import { addOrRefreshStatus, applyHealToToken, applyStressToToken, clearRedCircleFromToken, getAnomalyById, hasStatus, removeStatus, STATUS_LABELS } from '../rules/statusRules';
import {
  ANOMALY_ICON_MAP,
  resolveAssetUrl,
  STATUS_ICON_MAP,
  TACTICAL_BADGE_OPTIONS,
} from '../rules/pixelAssets';
import { SKILL_LABELS } from '../rules/constants';
import {
  findSkinKeyByName,
  resolveTokenSkinVariant,
  SKIN_VARIANT_LABELS,
  type TokenSkinOverride,
} from '../rules/tokenSkins';
import {
  getBadgeTooltip,
  getStatusTooltip,
  SIDEBAR_TIPS,
} from '../rules/ruleDescriptions';
import { patchSceneCombat, writeTokenCombat } from '../obr/storage';
import { broadcastLog, sendBroadcast } from '../obr/broadcast';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { openExtensionModal } from '../obr/background';
import { TacticalRelationCard } from './TacticalRelationCard';

interface Props {
  roster: RoomRosterMetadata;
  combat: SceneCombatMetadata;
  sceneTokens: Record<string, TrackedToken>;
  sceneEnv: ParsedSceneEnvironment;
  selection: string[];
  gridDpi: number;
  isGm: boolean;
  selectedToken?: TrackedToken;
}

const QUICK_STATUSES: StatusId[] = [
  'bleeding',
  'arterial_bleeding',
  'prone',
  'dazed',
  'entangled',
  'fatigued',
  'exhausted',
  'nauseated',
  'sickened',
  'shaken',
  'frightened',
  'panicked',
  'grappled',
  'pinned',
  'helpless',
  'burning',
  'blinded',
  'dazzled',
  'deafened',
  'confused',
  'fascinated',
  'cowering',
  'suppressed',
  'invisible',
  'incorporeal',
];

export function DiceRollerPanel({
  roster,
  combat,
  sceneTokens,
  sceneEnv,
  selection,
  gridDpi,
  isGm,
  selectedToken,
}: Props) {
  const bestiary = useExtensionStore((s) => s.bestiary);
  const profile = selectedToken ? roster.characters[selectedToken.state.charId] : undefined;
  const canReadProfileSkills = Boolean(
    profile && (isGm || selectedToken?.state.faction !== 'enemy')
  );
  const displayName = profile?.name ?? selectedToken?.name ?? '未选中棋子';

  const [checkLabel, setCheckLabel] = useState('常规检定');
  const [targetVal, setTargetVal] = useState(50);
  const [bonusDice, setBonusDice] = useState(0);
  const [penaltyDice, setPenaltyDice] = useState(0);
  const [concealment, setConcealment] = useState<ConcealmentLevel>('none');
  const [lastRoll, setLastRoll] = useState<DiceRollResult | null>(null);

  const [dmgInput, setDmgInput] = useState('4');
  const [ignoreArmor, setIgnoreArmor] = useState(false);
  const [fromEnemy, setFromEnemy] = useState(true);
  const [stressInput, setStressInput] = useState('1d6');
  const [directHp, setDirectHp] = useState<string>('');
  const [directMaxHp, setDirectMaxHp] = useState<string>('');
  const [directStress, setDirectStress] = useState<string>('');
  const [directStressMax, setDirectStressMax] = useState<string>('');

  const profileId = profile?.id;
  const defaultBrawlTarget = profile?.skills.fighting_brawl ?? profile?.stats.dex ?? 50;
  useEffect(() => {
    if (profileId && canReadProfileSkills) {
      setTargetVal(defaultBrawlTarget);
      setCheckLabel('格斗(斗殴)');
    }
  }, [profileId, defaultBrawlTarget, canReadProfileSkills]);

  const handleUpdateAmbientLight = async (tier: LightTier) => {
    if (!isGm) return;
    await patchSceneCombat((latest) => ({ ...latest, ambientLight: tier }));
  };

  const handleRoll = async () => {
    const hasBlindFight = Boolean(profile?.feats.includes('blind_fight'));
    const res = rollCoCCheck({
      target: targetVal,
      bonusDice,
      penaltyDice,
      concealment,
      hasBlindFight,
    });
    setLastRoll(res);
    await broadcastLog(
      'roll',
      `${displayName} · ${checkLabel}`,
      formatRollSummary(res),
      res
    );
  };

  const handleApplyDamage = async () => {
    if (!isGm || !selectedToken) return;
    const rolled = rollDiceFormula(dmgInput, '0');
    const res = await commitDamageToToken({
      targetTokenId: selectedToken.id,
      targetState: selectedToken.state,
      targetProfile: profile,
      targetName: displayName,
      rawDamage: rolled.total,
      ignoreArmor,
      fromEnemyAttack: fromEnemy,
      sourceLabel: selectedToken.state.hp <= 0 ? '濒死受创' : 'KP 手动扣血',
      combatRound: combat.round,
      combatActive: combat.active,
      roster,
    });
    const out = res.outcome;

    const isEnemyFog =
      (selectedToken.state.faction === 'enemy' || profile?.kind === 'npc') &&
      !isEnemyHpRevealed(selectedToken.state.charId, bestiary);
    const hpLogTag = isEnemyFog
      ? `伤势：${getWoundFogTier(out.nextToken.hp, out.nextToken.maxHp).label}`
      : `当前 HP ${out.nextToken.hp}/${out.nextToken.maxHp}`;

    await broadcastLog(
      'damage',
      `${displayName} 承受伤害 (${dmgInput}=${rolled.total})`,
      `实际掉血 ${out.actualHpLoss}，${hpLogTag}${out.notes.length ? '；' + out.notes.join('；') : ''}`
    );

    if (out.triggeredDyingCheck && out.dyingDifficulty) {
      await openExtensionModal('dying_check', {
        tokenId: selectedToken.id,
        difficulty: out.dyingDifficulty,
        reason: selectedToken.state.hp <= 0 ? '0 HP 濒死再受创' : 'KP 伤害导致濒死',
      });
    }
  };

  const handleFirstAidHeal = async () => {
    if (!isGm || !selectedToken) return;
    const enhanced = Boolean(profile?.feats.includes('enhanced_first_aid'));
    const amount = enhanced ? rollDiceFormula('1d3').total : 1;
    const res = applyHealToToken(selectedToken.state, amount, {
      clearBleeding: true,
      isFirstAidRevive: true,
      enhancedFirstAid: enhanced,
    });

    await writeTokenCombat(selectedToken.id, () => res.nextToken);
    await syncTokenHud(selectedToken.id, res.nextToken, {
      profile,
      combatRound: combat.round,
    });
    await broadcastLog(
      'status',
      `${displayName} 接受急救`,
      res.notes.join('；') || `HP ${res.nextToken.hp}/${res.nextToken.maxHp}`
    );
  };

  const selTokenId = selectedToken?.id;
  const selHp = selectedToken?.state.hp;
  const selMaxHp = selectedToken?.state.maxHp;
  const selStress = selectedToken?.state.stress;
  const selStressMax = selectedToken?.state.stressMax;
  useEffect(() => {
    if (!selTokenId) return;
    setDirectHp(String(selHp ?? 0));
    setDirectMaxHp(String(selMaxHp ?? 0));
    setDirectStress(String(selStress ?? 0));
    setDirectStressMax(String(selStressMax ?? 0));
  }, [selTokenId, selHp, selMaxHp, selStress, selStressMax]);

  const handleSetDirectHp = async () => {
    if (!isGm || !selectedToken) return;
    const nextMax = Math.max(1, parseInt(directMaxHp, 10) || selectedToken.state.maxHp || 1);
    const parsedHp = parseInt(directHp, 10);
    const nextHp = Math.max(0, Math.min(nextMax, Number.isFinite(parsedHp) ? parsedHp : selectedToken.state.hp));
    const nextStatuses =
      nextHp > 0
        ? selectedToken.state.statuses.filter((s) => s.id !== 'dying' && s.id !== 'paralyzed')
        : selectedToken.state.statuses;
    const nextToken = {
      ...selectedToken.state,
      hp: nextHp,
      maxHp: nextMax,
      statuses: nextStatuses,
    };
    await writeTokenCombat(selectedToken.id, () => nextToken);
    await syncTokenHud(selectedToken.id, nextToken, { profile, combatRound: combat.round });
    const isEnemyFog =
      (selectedToken.state.faction === 'enemy' || profile?.kind === 'npc') &&
      !isEnemyHpRevealed(selectedToken.state.charId, bestiary);
    await broadcastLog(
      'status',
      `${displayName} HP 已由 KP 设定`,
      isEnemyFog ? `伤势：${getWoundFogTier(nextHp, nextMax).label}` : `当前 HP ${nextHp}/${nextMax}`
    );
  };

  const handleSetDirectStress = async () => {
    if (!isGm || !selectedToken || selectedToken.state.faction === 'enemy') return;
    const nextMax = Math.max(1, parseInt(directStressMax, 10) || selectedToken.state.stressMax || 50);
    const parsedSt = parseInt(directStress, 10);
    const nextSt = Math.max(0, Number.isFinite(parsedSt) ? parsedSt : selectedToken.state.stress);
    const nextToken = {
      ...selectedToken.state,
      stress: nextSt,
      stressMax: nextMax,
      stressPeak: Math.max(selectedToken.state.stressPeak, nextSt),
    };
    await writeTokenCombat(selectedToken.id, () => nextToken);
    await syncTokenHud(selectedToken.id, nextToken, { profile, combatRound: combat.round });
    await broadcastLog(
      'stress',
      `${displayName} 压力已由 KP 设定`,
      `当前压力 ${nextSt}/${nextMax}`
    );
  };

  const handleApplyStress = async (sign: 1 | -1) => {
    if (!isGm || !selectedToken) return;
    const rolled = rollDiceFormula(stressInput, '0');
    const delta = sign * rolled.total;
    const res = applyStressToToken(selectedToken.state, profile, delta);

    await writeTokenCombat(selectedToken.id, () => res.nextToken);
    await syncTokenHud(selectedToken.id, res.nextToken, {
      profile,
      combatRound: combat.round,
    });
    await broadcastLog(
      'stress',
      `${displayName} 压力 ${sign > 0 ? '+' : '-'}${rolled.total} (${stressInput})`,
      res.notes.join('；')
    );

    if (res.triggeredThreshold50) {
      await sendBroadcast({
        type: 'PROMPT_THRESHOLD_50',
        targetTokenId: selectedToken.id,
        options: ['deafened', 'dazzled', 'nauseated', 'exhausted'],
      });
      await openExtensionModal('threshold50', { tokenId: selectedToken.id });
    } else if (res.triggeredOverload100 && res.overloadAnomaly) {
      await sendBroadcast({
        type: 'PROMPT_OVERLOAD_100',
        targetTokenId: selectedToken.id,
        anomalyId: res.overloadAnomaly.id,
        solidified: res.solidifiedUsed,
      });
      await openExtensionModal('overload100', {
        tokenId: selectedToken.id,
        anomalyId: res.overloadAnomaly.id,
        solidified: res.solidifiedUsed ? '1' : '0',
      });
    }
  };

  const handleToggleRedCircle = async () => {
    if (!isGm || !selectedToken) return;
    if (selectedToken.state.redCircle.active) {
      const cleared = clearRedCircleFromToken(selectedToken.state);
      await writeTokenCombat(selectedToken.id, () => cleared);
      await syncTokenHud(selectedToken.id, cleared, { profile, combatRound: combat.round });
      await broadcastLog('red_circle', `${displayName} 仇恨锁定解除`, '已解除仇恨锁定与措手不及');
    } else {
      const lockNonce = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await writeTokenCombat(selectedToken.id, (prev) =>
        prev
          ? {
              ...prev,
              redCircle: {
                ...prev.redCircle,
                powChecked: false,
                pendingCheckNonce: lockNonce,
              },
            }
          : prev
      );
      await openExtensionModal('red_circle', {
        tokenId: selectedToken.id,
        tier: combat.tier,
        lockNonce,
      });
    }
  };

  const handleToggleStatus = async (statusId: StatusId) => {
    if (!isGm || !selectedToken) return;
    const had = hasStatus(selectedToken.state, statusId);
    const nextStatuses = had
      ? removeStatus(selectedToken.state.statuses, statusId)
      : addOrRefreshStatus(selectedToken.state.statuses, { id: statusId });

    const nextExtraBadges =
      statusId === 'invisible' && had
        ? (selectedToken.state.extraBadges ?? []).filter((b) => b !== 'phase_glitch')
        : selectedToken.state.extraBadges;

    const nextState = {
      ...selectedToken.state,
      statuses: nextStatuses,
      extraBadges: nextExtraBadges,
    };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, { profile, combatRound: combat.round });
    await broadcastLog(
      'status',
      `${displayName} ${had ? '移除' : '附加'}【${STATUS_LABELS[statusId]}】`,
      `当前状态：${nextStatuses.map((s) => STATUS_LABELS[s.id]).join('、') || '无'}`
    );
  };

  const handleToggleTacticalBadge = async (badgeKey: string, mutexGroup?: string) => {
    if (!isGm || !selectedToken) return;
    const current = selectedToken.state.extraBadges ?? [];
    const isEnemyUnit = selectedToken.state.faction === 'enemy' || profile?.kind === 'npc';
    const hasInvisibleStatus = selectedToken.state.statuses.some((s) => s.id === 'invisible');
    const isPhaseActive =
      badgeKey === 'phase_glitch' && (current.includes('phase_glitch') || (isEnemyUnit && hasInvisibleStatus));
    const isFlyingActive =
      badgeKey === 'flying' && (current.includes('flying') || Boolean(selectedToken.state.flying));

    const exists =
      badgeKey === 'phase_glitch'
        ? isPhaseActive
        : badgeKey === 'flying'
        ? isFlyingActive
        : current.includes(badgeKey);
    let next = current.filter((k) => k !== badgeKey);
    if (!exists) {
      if (mutexGroup) {
        const peers = new Set(
          TACTICAL_BADGE_OPTIONS.filter((o) => o.mutexGroup === mutexGroup).map((o) => o.key)
        );
        next = next.filter((k) => !peers.has(k));
      }
      next.push(badgeKey);
    }

    let nextStatuses = selectedToken.state.statuses;
    if (badgeKey === 'flying' && !exists) {
      nextStatuses = nextStatuses.filter((s) => s.id !== 'prone');
    } else if (badgeKey === 'phase_glitch') {
      // 虚化徽章与敌方 invisible 跳帧隐形态双向联动：摘除虚化时同步移除 invisible，避免标摘不掉
      if (exists) {
        nextStatuses = removeStatus(nextStatuses, 'invisible');
      } else if (isEnemyUnit) {
        nextStatuses = addOrRefreshStatus(nextStatuses, { id: 'invisible' });
      }
    }

    const nextState = {
      ...selectedToken.state,
      extraBadges: next,
      statuses: nextStatuses,
      ...(badgeKey === 'flying'
        ? {
            flying: !exists,
            flyAltitudeFeet: !exists ? selectedToken.state.flyAltitudeFeet ?? 10 : undefined,
            inDifficultTerrain: !exists ? false : selectedToken.state.inDifficultTerrain,
          }
        : {}),
    };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, { profile, combatRound: combat.round });
    if (badgeKey === 'phase_glitch') {
      await broadcastLog(
        'status',
        `${displayName} ${exists ? '解除【虚化/隐形】' : '进入【虚化/隐形】'}`,
        exists ? '已解除虚化隐形状态，50% 失手率解除' : '已进入虚化隐形状态（50% 失手率）'
      );
    }
  };

  const handleSetFlyAltitude = async (nextFeet: number) => {
    if (!isGm || !selectedToken) return;
    const clamped = Math.max(0, Math.min(200, Math.round(nextFeet)));
    const curBadges = selectedToken.state.extraBadges ?? [];
    const nextBadges = curBadges.includes('flying') ? curBadges : [...curBadges, 'flying'];
    const nextState = {
      ...selectedToken.state,
      flying: true,
      flyAltitudeFeet: clamped,
      inDifficultTerrain: false,
      extraBadges: nextBadges,
      statuses: selectedToken.state.statuses.filter((s) => s.id !== 'prone'),
    };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, { profile, combatRound: combat.round });
  };

  const handleToggleMadnessCalm = async () => {
    if (!isGm || !selectedToken || !selectedToken.state.anomalyId) return;
    const nextCalmed = !selectedToken.state.madnessCalmed;
    const nextState = {
      ...selectedToken.state,
      madnessCalmed: nextCalmed,
      anomalySuppressedUntilRound: nextCalmed ? combat.round + 1 : undefined,
    };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, { profile, combatRound: combat.round });
    const mad = getAnomalyById(selectedToken.state.anomalyId);
    await broadcastLog(
      'stress',
      `${displayName} 疯狂【${mad.name}】${nextCalmed ? '精神分析压制 1 轮' : '恢复疯狂发作'}`,
      nextCalmed ? '疯狂症状已暂时压制，下回合自动恢复' : '压制已解除'
    );
  };

  const handleSetSkinOverride = async (mode: TokenSkinOverride) => {
    if (!isGm || !selectedToken) return;
    const nextState = { ...selectedToken.state, skinOverride: mode };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, { profile, combatRound: combat.round });
  };

  const handleToggleDisguiseHidden = async () => {
    if (!isGm || !selectedToken) return;
    const nextHidden = !selectedToken.state.hiddenFromPlayers;
    const nextState = {
      ...selectedToken.state,
      hiddenFromPlayers: nextHidden ? true : undefined,
    };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, {
      profile,
      combatRound: combat.round,
      combatActive: combat.active,
    });
  };

  const handleToggleHudStyle = async (field: 'barPos' | 'badgeLayout') => {
    if (!isGm || !selectedToken) return;
    const nextState =
      field === 'barPos'
        ? {
            ...selectedToken.state,
            barPos: (selectedToken.state.barPos === 'under_name' ? 'tight' : 'under_name') as
              | 'tight'
              | 'under_name',
          }
        : {
            ...selectedToken.state,
            badgeLayout: (selectedToken.state.badgeLayout === 'bottom' ? 'rim' : 'bottom') as
              | 'rim'
              | 'bottom',
          };
    await writeTokenCombat(selectedToken.id, () => nextState);
    await syncTokenHud(selectedToken.id, nextState, { profile, combatRound: combat.round });
  };

  const activeAnomalyMeta = selectedToken?.state.anomalyId
    ? ANOMALY_ICON_MAP[selectedToken.state.anomalyId]
    : null;

  return (
    <div className="stack">
      <TacticalRelationCard
        roster={roster}
        combat={combat}
        sceneTokens={sceneTokens}
        sceneEnv={sceneEnv}
        selection={selection}
        gridDpi={gridDpi}
        isGm={isGm}
        onUpdateAmbientLight={(tier) => void handleUpdateAmbientLight(tier)}
        onApplyModifiers={(b, p, lbl, c) => {
          setBonusDice(b);
          setPenaltyDice(p);
          setCheckLabel(lbl);
          setConcealment(c);
        }}
      />

      <section className="card">
        <div className="card-title-row">
          <span>检定</span>
          <span className="muted">{displayName}</span>
        </div>

        {profile && canReadProfileSkills && (
          <div className="pill-row" style={{ marginBottom: 8 }}>
            {(
              [
                ['CON', profile.stats.con],
                ['POW', profile.stats.pow],
                ['DEX', profile.stats.dex],
                ['INT', profile.stats.int],
                ['幸运', profile.stats.luck],
              ] as const
            ).map(([label, val]) => (
              <button
                key={label}
                type="button"
                className="btn-xs"
                onClick={() => {
                  setCheckLabel(`${label} 检定`);
                  setTargetVal(val);
                }}
              >
                {label} {val}
              </button>
            ))}
            {Object.entries(profile.skills)
              .filter(([, v]) => typeof v === 'number' && v > 0)
              .slice(0, 8)
              .map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  className="btn-xs"
                  onClick={() => {
                    setCheckLabel(SKILL_LABELS[k as keyof typeof SKILL_LABELS]);
                    setTargetVal(v as number);
                  }}
                >
                  {SKILL_LABELS[k as keyof typeof SKILL_LABELS]} {v}
                </button>
              ))}
          </div>
        )}

        <div className="form-row">
          <input
            value={checkLabel}
            onChange={(e) => setCheckLabel(e.target.value)}
            style={{ flex: 1 }}
            placeholder="检定名称"
          />
          <label>目标</label>
          <input
            type="number"
            min={1}
            max={100}
            style={{ width: 58 }}
            value={targetVal}
            onChange={(e) => setTargetVal(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)))}
          />
        </div>

        <div className="form-row" style={{ marginTop: 6 }}>
          <label>奖励骰</label>
          <input
            type="number"
            min={0}
            max={5}
            style={{ width: 46 }}
            value={bonusDice}
            onChange={(e) => setBonusDice(Math.max(0, parseInt(e.target.value, 10) || 0))}
          />
          <label>惩罚骰</label>
          <input
            type="number"
            min={0}
            max={5}
            style={{ width: 46 }}
            value={penaltyDice}
            onChange={(e) => setPenaltyDice(Math.max(0, parseInt(e.target.value, 10) || 0))}
          />
          <select
            value={concealment}
            onChange={(e) => setConcealment(e.target.value as ConcealmentLevel)}
            style={{ flex: 1 }}
          >
            <option value="none">无隐蔽</option>
            <option value="normal_20">普通隐蔽 20%</option>
            <option value="total_50">全隐蔽 50%</option>
          </select>
        </div>

        <button
          type="button"
          className="full-width accent"
          style={{ marginTop: 8 }}
          onClick={() => void handleRoll()}
        >
          投掷 d100（抵消封顶 ±2）
        </button>

        {lastRoll && <div className="roll-banner">{formatRollSummary(lastRoll)}</div>}
      </section>

      {isGm ? (
        <section className="card">
          <div className="card-title-row">
            <span>选中棋子状态管理 (KP)</span>
            {selectedToken && (
              <div className="pill-row">
                <button
                  type="button"
                  className="btn-xs"
                  data-tip-title={SIDEBAR_TIPS.barPosToggle.title}
                  data-tip={SIDEBAR_TIPS.barPosToggle.body}
                  onClick={() => void handleToggleHudStyle('barPos')}
                >
                  {selectedToken.state.barPos === 'under_name' ? '血条:名牌下' : '血条:贴底'}
                </button>
                <button
                  type="button"
                  className="btn-xs"
                  data-tip-title={SIDEBAR_TIPS.badgeLayoutToggle.title}
                  data-tip={SIDEBAR_TIPS.badgeLayoutToggle.body}
                  onClick={() => void handleToggleHudStyle('badgeLayout')}
                >
                  {selectedToken.state.badgeLayout === 'bottom' ? '图标:底排' : '图标:绕边'}
                </button>
              </div>
            )}
          </div>

          {!selectedToken ? (
            <div className="muted">请在地图上选中 1 枚已绑定档案的棋子。</div>
          ) : (
            <div className="stack-sm">
              <div className="form-row">
                <label>设定 HP</label>
                <input
                  type="number"
                  min={0}
                  style={{ width: 46 }}
                  value={directHp}
                  onChange={(e) => setDirectHp(e.target.value)}
                />
                <span>/</span>
                <input
                  type="number"
                  min={1}
                  style={{ width: 46 }}
                  value={directMaxHp}
                  onChange={(e) => setDirectMaxHp(e.target.value)}
                />
                <button type="button" className="btn-xs" onClick={() => void handleSetDirectHp()}>
                  设HP
                </button>
              </div>
              {selectedToken.state.faction !== 'enemy' && (
                <div className="form-row">
                  <label>设定压力</label>
                  <input
                    type="number"
                    min={0}
                    style={{ width: 46 }}
                    value={directStress}
                    onChange={(e) => setDirectStress(e.target.value)}
                  />
                  <span>/</span>
                  <input
                    type="number"
                    min={1}
                    style={{ width: 46 }}
                    value={directStressMax}
                    onChange={(e) => setDirectStressMax(e.target.value)}
                  />
                  <button type="button" className="btn-xs" onClick={() => void handleSetDirectStress()}>
                    设压力
                  </button>
                </div>
              )}
              <div className="form-row">
                <input
                  value={dmgInput}
                  onChange={(e) => setDmgInput(e.target.value)}
                  style={{ width: 70 }}
                  placeholder="如 1d6+2"
                />
                <button type="button" className="danger" onClick={() => void handleApplyDamage()}>
                  扣血
                </button>
                <button type="button" onClick={() => void handleFirstAidHeal()}>
                  急救回血/止血
                </button>
                <button
                  type="button"
                  className={selectedToken.state.redCircle.active ? 'danger' : 'accent'}
                  onClick={() => void handleToggleRedCircle()}
                >
                  {selectedToken.state.redCircle.active ? '解除锁定' : '仇恨锁定'}
                </button>
              </div>
              <div className="pill-row">
                <label className="feat-check">
                  <input
                    type="checkbox"
                    checked={ignoreArmor}
                    onChange={(e) => setIgnoreArmor(e.target.checked)}
                  />
                  <span>无视护甲</span>
                </label>
                <label className="feat-check">
                  <input
                    type="checkbox"
                    checked={fromEnemy}
                    onChange={(e) => setFromEnemy(e.target.checked)}
                  />
                  <span>敌方攻击(第六感/红刀)</span>
                </label>
              </div>

              <div className="form-row">
                <input
                  value={stressInput}
                  onChange={(e) => setStressInput(e.target.value)}
                  style={{ width: 70 }}
                  placeholder="如 2d6"
                />
                <button type="button" className="danger" onClick={() => void handleApplyStress(1)}>
                  +压力
                </button>
                <button type="button" onClick={() => void handleApplyStress(-1)}>
                  -减压
                </button>
                {(['1d6', '2d6', '3d6', '2d10', '3d10'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className="btn-xs"
                    onClick={() => setStressInput(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>

              {activeAnomalyMeta && (
                <div className="mad-strip">
                  <img
                    className="px-icon"
                    src={resolveAssetUrl(
                      `icons/${selectedToken.state.madnessCalmed ? activeAnomalyMeta.calmFile : activeAnomalyMeta.file}`
                    )}
                    alt={activeAnomalyMeta.label}
                  />
                  <span style={{ flex: 1 }}>
                    疯狂【{activeAnomalyMeta.label}】
                    {selectedToken.state.madnessCalmed ? '（已压制1轮）' : ''}
                  </span>
                  <button
                    type="button"
                    className={`btn-xs ${selectedToken.state.madnessCalmed ? 'accent' : ''}`}
                    onClick={() => void handleToggleMadnessCalm()}
                  >
                    {selectedToken.state.madnessCalmed ? '恢复疯狂' : '精神分析压制1轮'}
                  </button>
                </div>
              )}

              {(profile?.skinKey || (profile?.name && findSkinKeyByName(profile.name))) && (
                <div>
                  <div className="sub-heading">
                    棋子 5 态立绘（当前：{SKIN_VARIANT_LABELS[resolveTokenSkinVariant(selectedToken.state)]}
                    {selectedToken.state.skinOverride && selectedToken.state.skinOverride !== 'auto'
                      ? ' · 手动'
                      : ' · 自动'}
                    ）
                  </div>
                  <div className="pill-row">
                    {selectedToken.state.faction !== 'pc' && (
                      <button
                        type="button"
                        className={`btn-xs ${selectedToken.state.hiddenFromPlayers ? 'danger' : ''}`}
                        title="隐匿伪装：对玩家隐藏血条、状态图标并伪装为普通静物；解除后立即现形"
                        onClick={() => void handleToggleDisguiseHidden()}
                      >
                        {selectedToken.state.hiddenFromPlayers
                          ? '解除伪装(亮血条+活化)'
                          : '隐匿伪装(藏血条+静物)'}
                      </button>
                    )}
                    {(
                      [
                        ['auto', '自动'],
                        ['dormant', '静物/未活化'],
                        ['normal', '普通/活化'],
                        ['normal_locked', '仇恨锁定'],
                        ['dying', '濒死/失活'],
                        ['madness', '疯狂'],
                        ['madness_locked', '疯狂+锁'],
                      ] as const
                    ).map(([val, lbl]) => {
                      const cur = selectedToken.state.skinOverride ?? 'auto';
                      return (
                        <button
                          key={val}
                          type="button"
                          className={`btn-xs ${cur === val ? 'accent' : ''}`}
                          onClick={() => void handleSetSkinOverride(val)}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="sub-heading">异常状态（点击开关）</div>
              <div className="px-badge-grid">
                {QUICK_STATUSES.map((st) => {
                  const on = hasStatus(selectedToken.state, st);
                  const file = STATUS_ICON_MAP[st];
                  const stTip = getStatusTooltip(st, STATUS_LABELS[st]);
                  return (
                    <button
                      key={st}
                      type="button"
                      className={`px-btn ${on ? 'danger' : ''}`}
                      data-tip-title={`${stTip.title}${on ? ' [已生效]' : ''}`}
                      data-tip={stTip.body}
                      onClick={() => void handleToggleStatus(st)}
                    >
                      {file && (
                        <img className="px-icon" src={resolveAssetUrl(`icons/${file}`)} alt={STATUS_LABELS[st]} />
                      )}
                      <span>
                        {st === 'invisible' && (selectedToken.state.faction === 'enemy' || profile?.kind === 'npc')
                          ? '隐形/虚化'
                          : STATUS_LABELS[st]}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="sub-heading">战术 / 专长 / 计数像素徽章</div>
              <div className="px-badge-grid">
                {TACTICAL_BADGE_OPTIONS.map((opt) => {
                  const isEnemyUnit = selectedToken.state.faction === 'enemy' || profile?.kind === 'npc';
                  const on =
                    opt.key === 'phase_glitch'
                      ? (selectedToken.state.extraBadges ?? []).includes('phase_glitch') ||
                        (isEnemyUnit && selectedToken.state.statuses.some((s) => s.id === 'invisible'))
                      : opt.key === 'flying'
                      ? Boolean(selectedToken.state.flying) ||
                        (selectedToken.state.extraBadges ?? []).includes('flying')
                      : (selectedToken.state.extraBadges ?? []).includes(opt.key);
                  const bTip = getBadgeTooltip(opt.key, opt.label);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      className={`px-btn ${on ? 'accent' : ''}`}
                      data-tip-title={`${bTip.title}${on ? ' [已显示]' : ''}`}
                      data-tip={bTip.body}
                      onClick={() => void handleToggleTacticalBadge(opt.key, opt.mutexGroup)}
                    >
                      <img className="px-icon" src={resolveAssetUrl(`icons/${opt.file}`)} alt={opt.label} />
                      <span>
                        {opt.key === 'flying' && on
                          ? `飞行(${selectedToken.state.flyAltitudeFeet ?? 10}尺)`
                          : opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              {(selectedToken.state.flying || (selectedToken.state.extraBadges ?? []).includes('flying')) && (() => {
                const sortedFloors = [...(sceneEnv.floorZones ?? [])].sort(
                  (a, b) => a.floorLevel - b.floorLevel || a.name.localeCompare(b.name)
                );
                const curFloor = findFloorZoneForPoint(selectedToken.position, sortedFloors);
                const otherFloors = sortedFloors.filter((fz) => fz.id !== curFloor?.id);
                return (
                <div className="stack-sm" style={{ marginTop: 4, fontSize: 10.5 }}>
                  <div className="pill-row" style={{ alignItems: 'center' }}>
                    <span style={{ fontWeight: 700, color: '#0369a1' }}>
                      飞行高度：{selectedToken.state.flyAltitudeFeet ?? 10} 尺
                    </span>
                    {[5, 10, 15, 20, 30].map((ft) => (
                      <button
                        key={ft}
                        type="button"
                        className={`btn-xs ${(selectedToken.state.flyAltitudeFeet ?? 10) === ft ? 'accent' : ''}`}
                        onClick={() => void handleSetFlyAltitude(ft)}
                      >
                        {ft}尺
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => void handleSetFlyAltitude((selectedToken.state.flyAltitudeFeet ?? 10) - 5)}
                    >
                      -5
                    </button>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => void handleSetFlyAltitude((selectedToken.state.flyAltitudeFeet ?? 10) + 5)}
                    >
                      +5
                    </button>
                  </div>
                  {otherFloors.length > 0 && (
                    <div className="pill-row" style={{ alignItems: 'center' }}>
                      <span style={{ fontWeight: 700, color: '#075985' }}>跨层飞往：</span>
                      {otherFloors.map((fz) => (
                        <button
                          key={fz.id}
                          type="button"
                          className="btn-xs accent"
                          onClick={() =>
                            void flyTokenToFloorZone({
                              tokenId: selectedToken.id,
                              tokenName: displayName,
                              tokenPos: selectedToken.position,
                              tokenState: selectedToken.state,
                              profile,
                              targetZone: fz,
                              floorZones: sortedFloors,
                              floorLinks: sceneEnv.floorLinks,
                              dpi: gridDpi,
                              combatRound: combat.round,
                              combatActive: combat.active,
                            })
                          }
                        >
                          {getShortFloorLabel(fz.name)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                );
              })()}
            </div>
          )}
        </section>
      ) : (
        <section className="card stack-sm">
          <div className="card-title-row">
            <span>选中棋子状态速览（PC 只读）</span>
            <span className="muted">{displayName}</span>
          </div>
          {!selectedToken ? (
            <div className="muted">选中地图棋子可悬停查看其当前生效状态说明。</div>
          ) : (
            <>
              <div className="pill-row">
                {selectedToken.state.redCircle.active && (
                  <span className="mini-tag red">仇恨锁定</span>
                )}
                {activeAnomalyMeta && (
                  <span className="mini-tag warn">疯狂：{activeAnomalyMeta.label}</span>
                )}
                {selectedToken.state.statuses.map((s) => {
                  const tip = getStatusTooltip(s.id, STATUS_LABELS[s.id]);
                  return (
                    <span
                      key={s.id}
                      className="mini-tag warn"
                      data-tip-title={tip.title}
                      data-tip={tip.body}
                    >
                      {STATUS_LABELS[s.id]}
                    </span>
                  );
                })}
                {(selectedToken.state.extraBadges ?? []).map((bk) => {
                  const opt = TACTICAL_BADGE_OPTIONS.find((o) => o.key === bk);
                  if (!opt) return null;
                  const tip = getBadgeTooltip(opt.key, opt.label);
                  return (
                    <span
                      key={bk}
                      className="mini-tag"
                      data-tip-title={tip.title}
                      data-tip={tip.body}
                    >
                      {opt.label}
                    </span>
                  );
                })}
                {!selectedToken.state.redCircle.active &&
                  !activeAnomalyMeta &&
                  selectedToken.state.statuses.length === 0 &&
                  (selectedToken.state.extraBadges ?? []).length === 0 && (
                    <span className="muted">当前无附加异常状态或徽章。</span>
                  )}
              </div>
              <div className="muted">伤压扣减、仇恨锁定与状态修改仅限 KP 操作。</div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
