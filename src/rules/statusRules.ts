import type { CharacterProfile, StatusInstance, TokenCombatMetadata } from '../types/metadata';
import type { AnomalyId, CombatTier, PhysiologicalTraumaId, StatusId, DiceRollResult } from '../types/rules';
import { rollDiceFormula, rollDie, formatRollSummary, isSuccessLevel, rollCoCCheck } from './diceEngine';

export interface AnomalyDefinition {
  id: AnomalyId;
  name: string;
  minRoll: number;
  maxRoll: number;
  summary: string;
  solidifiedBonus: string;
}

export const ANOMALY_TABLE: AnomalyDefinition[] = [
  { id: 'flee', name: '惊逃', minRoll: 1, maxRoll: 7, summary: '立即冲向最近掩体或暗影潜行藏匿；无处可藏则战栗并措手不及。', solidifiedBonus: '潜行与被迫暴露时首次闪避/反击 +1 奖励骰' },
  { id: 'hallucination', name: '幻象', minRoll: 8, maxRoll: 14, summary: '优先朝 KP 标记的幻影移动或攻击；可耗标准动作过 INT/POW 当轮看穿。', solidifiedBonus: '看穿幻觉的 INT/POW 及当轮下次攻击/侦查 +1 奖励骰' },
  { id: 'obsession', name: '执念', minRoll: 15, maxRoll: 21, summary: '每轮优先靠近指定执念目标并贴身护卫/互动；无法靠近则本轮战栗。', solidifiedBonus: '趋近跳跃/攀爬及目标 5 尺内援助/急救/战技 +1 奖励骰' },
  { id: 'paranoia', name: '猜疑', minRoll: 22, maxRoll: 28, summary: '回合末须远离所有同伴至少 2 格；不计为邻接同伴；无法远离则陷入【力竭】与【措手不及】。', solidifiedBonus: '侦查、聆听与自行闪避 +1 奖励骰' },
  { id: 'outburst', name: '失控', minRoll: 29, maxRoll: 35, summary: '歇斯底里尖叫成最高声源仇恨，破坏周围潜行/聆听，精神检定 +1 惩罚骰。', solidifiedBonus: '恐吓、话术对抗与近战战技 +1 奖励骰' },
  { id: 'berserk', name: '爆了!', minRoll: 36, maxRoll: 42, summary: '每轮向最近威胁全力猛攻且多耗 1 弹/1 耐久，失去自行闪避与贴身掩护。', solidifiedBonus: '所有主动格斗、射击与投掷攻击 +1 奖励骰' },
  { id: 'compulsion', name: '强迫', minRoll: 43, maxRoll: 49, summary: '每轮须耗移动动作执行无意义强迫仪式；违抗则回合末受 1d3 点无视护甲伤害并战栗。', solidifiedBonus: '完成仪式当轮的射击、弱点看破与维修 +1 奖励骰' },
  { id: 'phototropism', name: '趋光', minRoll: 50, maxRoll: 56, summary: '回合末须身处强光/常光或持光源；无法到达则战栗并措手不及。', solidifiedBonus: '身处强光/常光区时侦查、射击、投掷 +1 奖励骰' },
  { id: 'dissociation', name: '解离', minRoll: 57, maxRoll: 63, summary: '无法接收语言协同与自救，不可用撤离路线或主动翻滚。', solidifiedBonus: '重伤/濒死 CON 检定与后续 POW 现实检定 +1 奖励骰' },
  { id: 'hoarding', name: '囤积', minRoll: 64, maxRoll: 70, summary: '优先拾取 3 格内武器或缴械敌人，拒绝丢弃碎裂，强制半速标尺。', solidifiedBonus: '临时武器格斗、缴械战技与妙手 +1 奖励骰' },
  { id: 'altruism', name: '利他', minRoll: 71, maxRoll: 76, summary: '优先冲向负伤或被仇恨锁定的同伴救援掩护，拒绝进掩体。', solidifiedBonus: '急救、精神分析与援助他人 +1 奖励骰' },
  { id: 'mimicry', name: '模仿', minRoll: 77, maxRoll: 82, summary: '必须照搬上一名刚结束回合角色的行动方式；无法照做则嘶鸣招仇恨并陷入【措手不及】。', solidifiedBonus: '弱点看破、心理学与聆听 +1 奖励骰' },
  { id: 'adrenaline', name: '亢奋', minRoll: 83, maxRoll: 88, summary: '前 2 轮移动后可免费再走半速且免疫每轮首次借机，但全检定 +1 惩罚骰；第 3 轮起永久力竭且禁额外反应。', solidifiedBonus: '前 2 轮跳跃/攀爬/翻滚/近战 +1 奖励骰且免除前 2 轮惩罚骰' },
  { id: 'startle', name: '应激', minRoll: 89, maxRoll: 94, summary: '回合末 2 格内有目标须失控前冲推撞并自受 1 点无视护甲的反震伤害。', solidifiedBonus: '失控撞击及本回合冲锋、推撞、闯越 +1 奖励骰' },
  { id: 'overload', name: '过载', minRoll: 95, maxRoll: 100, summary: '每轮初过 POW 检定，失败战栗并 +1d6 压力；不可主动潜行。', solidifiedBonus: '无视昏暗 20% 失手率，侦查与聆听 +1 奖励骰' },
];

export const STATUS_LABELS: Record<StatusId, string> = {
  bleeding: '出血',
  arterial_bleeding: '动脉出血',
  blinded: '目盲',
  confused: '困惑',
  cowering: '畏缩',
  dazzled: '目眩',
  deafened: '耳聋',
  entangled: '纠缠',
  fascinated: '迷魂',
  fatigued: '疲乏',
  exhausted: '力竭',
  shaken: '战栗',
  frightened: '惊惧',
  panicked: '恐慌',
  grappled: '擒抱',
  pinned: '压制',
  helpless: '无助',
  invisible: '隐形',
  incorporeal: '虚体',
  prone: '俯卧',
  sickened: '恶心',
  nauseated: '反胃',
  paralyzed: '瘫痪',
  dying: '濒死',
  dazed: '晕眩',
  burning: '着火',
  suppressed: '受压制',
  squeezing_half: '狭窄受限',
  squeezing_tight: '极度拥挤',
};

export const TRAUMA_OPTIONS: Array<{ id: PhysiologicalTraumaId; label: string; desc: string }> = [
  { id: 'deafened', label: '耳聋', desc: '聆听自动失败；无法接收语音协同与远距安抚（需贴身 5 尺摇晃）' },
  { id: 'dazzled', label: '目眩', desc: '所有远程射击、投掷与视觉侦查承受 1 个惩罚骰' },
  { id: 'nauseated', label: '反胃', desc: '本轮仅能执行 1 个移动动作，失去标准与整轮；1 轮后自动降级为恶心' },
  { id: 'exhausted', label: '力竭', desc: '移动强制锁死半速标尺，禁奔跑/冲锋；格斗/战技/闪避 +1 惩罚骰' },
];

export function getAnomalyById(id: AnomalyId): AnomalyDefinition {
  return ANOMALY_TABLE.find((a) => a.id === id) ?? ANOMALY_TABLE[0];
}

export function lookupAnomalyByRoll(d100: number): AnomalyDefinition {
  const clamped = Math.max(1, Math.min(100, Math.floor(d100)));
  return (
    ANOMALY_TABLE.find((a) => clamped >= a.minRoll && clamped <= a.maxRoll) ?? ANOMALY_TABLE[0]
  );
}

export function hasStatus(token: TokenCombatMetadata, id: StatusId): boolean {
  return token.statuses.some((s) => s.id === id);
}

export function addOrRefreshStatus(
  statuses: StatusInstance[],
  next: StatusInstance
): StatusInstance[] {
  const exists = statuses.find((s) => s.id === next.id);
  if (!exists) return [...statuses, next];
  return statuses.map((s) => (s.id === next.id ? { ...s, ...next } : s));
}

export function removeStatus(statuses: StatusInstance[], id: StatusId): StatusInstance[] {
  return statuses.filter((s) => s.id !== id);
}

export function getNextDyingDifficulty(dyingCheckCount: number): 'regular' | 'hard' | 'extreme' {
  if (dyingCheckCount <= 0) return 'regular';
  if (dyingCheckCount === 1) return 'hard';
  return 'extreme';
}

export interface DamageOutcome {
  nextToken: TokenCombatMetadata;
  rawDamage: number;
  actualHpLoss: number;
  blockedBySixthSense: boolean;
  triggeredMajorWound: boolean;
  majorWoundConRoll?: DiceRollResult;
  majorWoundCheckPassed?: boolean;
  enteredDyingNow: boolean;
  triggeredDyingCheck: boolean;
  dyingDifficulty?: 'regular' | 'hard' | 'extreme';
  damoclesShouldActivate: boolean;
  notes: string[];
}

export function applyDamageToToken(
  token: TokenCombatMetadata,
  profile: CharacterProfile | undefined,
  rawDamage: number,
  options: {
    ignoreArmor?: boolean;
    fromEnemyAttack?: boolean;
    sourceLabel?: string;
    skipMajorWoundCheck?: boolean;
    majorWoundRollOverride?: DiceRollResult;
  } = {}
): DamageOutcome {
  const notes: string[] = [];
  const safeRaw = Number.isFinite(rawDamage) ? Math.max(0, Math.floor(rawDamage)) : 0;
  let next: TokenCombatMetadata = {
    ...token,
    statuses: [...token.statuses],
    turn: { ...token.turn, flatFooted: { ...token.turn.flatFooted } },
  };

  if (profile?.immuneToDamage) {
    notes.push('【无法被伤害】目标免疫所有 HP 伤害');
    return {
      nextToken: next,
      rawDamage: safeRaw,
      actualHpLoss: 0,
      blockedBySixthSense: false,
      triggeredMajorWound: false,
      enteredDyingNow: false,
      triggeredDyingCheck: false,
      damoclesShouldActivate: false,
      notes,
    };
  }

  const hasSixthSense = Boolean(profile?.feats.includes('sixth_sense'));
  if (options.fromEnemyAttack && hasSixthSense && !next.usedSixthSense && safeRaw > 0) {
    next.usedSixthSense = true;
    notes.push('【第六感】触发：本次敌方实质 HP 伤害归零（仍需另行结算压力）');
    return {
      nextToken: next,
      rawDamage: safeRaw,
      actualHpLoss: 0,
      blockedBySixthSense: true,
      triggeredMajorWound: false,
      enteredDyingNow: false,
      triggeredDyingCheck: false,
      damoclesShouldActivate: false,
      notes,
    };
  }

  const rawArmor = Number.isFinite(next.armor) ? next.armor : 0;
  const armorReduction = options.ignoreArmor ? 0 : Math.max(0, Math.floor(rawArmor));
  const actualHpLoss = Math.max(0, safeRaw - armorReduction);
  const wasDying = next.hp <= 0 || hasStatus(next, 'dying');

  if (actualHpLoss === 0) {
    notes.push(`护甲 (${armorReduction}) 完全抵消了 ${safeRaw} 点伤害`);
    return {
      nextToken: next,
      rawDamage: safeRaw,
      actualHpLoss: 0,
      blockedBySixthSense: false,
      triggeredMajorWound: false,
      enteredDyingNow: false,
      triggeredDyingCheck: false,
      damoclesShouldActivate: false,
      notes,
    };
  }

  // 迷魂遇实质伤害自动解除
  if (hasStatus(next, 'fascinated')) {
    next.statuses = removeStatus(next.statuses, 'fascinated');
    notes.push('承受实质伤害，【迷魂】自动解除');
  }

  next.hp = Math.max(0, next.hp - actualHpLoss);
  next.tookRealHpDamageThisCombat = true;

  if (options.fromEnemyAttack && profile?.feats.includes('red_blade') && next.redBladeStacks < 3) {
    next.redBladeStacks += 1;
    notes.push(`【红刀】叠层 +1（当前 +${next.redBladeStacks} 近战/抵近伤害）`);
  }

  const damoclesShouldActivate = profile?.damocles === 'armed';
  if (damoclesShouldActivate) {
    notes.push('【达摩克里斯】已受实质伤害，正式进入激活状态！此后每回合末须投 d100(01-05 落剑)');
  }

  const triggeredMajorWound = actualHpLoss >= next.maxHp / 2;
  let majorWoundConRoll: DiceRollResult | undefined;
  let majorWoundCheckPassed: boolean | undefined;
  if (triggeredMajorWound) {
    if (options.skipMajorWoundCheck) {
      notes.push(`单次掉血 ${actualHpLoss}（达到最大 HP 一半 ${next.maxHp / 2}），触发【重伤】`);
    } else {
      const conTarget = profile?.stats.con ?? 50;
      const hasGuardianBody = Boolean(profile?.feats.includes('guardian_body'));
      majorWoundConRoll =
        options.majorWoundRollOverride ??
        rollCoCCheck({
          target: conTarget,
          bonusDice: hasGuardianBody ? 1 : 0,
          penaltyDice: 0,
        });
      majorWoundCheckPassed = isSuccessLevel(majorWoundConRoll.level);
      const rollTxt = formatRollSummary(majorWoundConRoll);
      const featTag = hasGuardianBody ? '，硬汉体格 +1 奖励骰' : '';
      if (!majorWoundCheckPassed) {
        next.statuses = addOrRefreshStatus(next.statuses, { id: 'prone' });
        next.statuses = addOrRefreshStatus(next.statuses, { id: 'bleeding' });
        notes.push(
          `单次掉血 ${actualHpLoss}（达到最大 HP 一半），自动过重伤 CON(${conTarget}${featTag}) 检定：${rollTxt} → 失败！附加【俯卧】与【出血】`
        );
      } else {
        notes.push(
          `单次掉血 ${actualHpLoss}（达到最大 HP 一半），自动过重伤 CON(${conTarget}${featTag}) 检定：${rollTxt} → 成功，稳住阵脚（免俯卧/出血）`
        );
      }
    }
    if (profile?.kind === 'animal') {
      const hadActiveOrder = Boolean(next.animalOrder?.active);
      next.animalOrderShaken = true;
      next.animalOrder = undefined;
      notes.push(
        hadActiveOrder
          ? '动物伙伴遭受重伤受惊动摇！原持续指令中断转入待命，需主人使用【特殊指令】通过驯兽检定重新收束'
          : '动物伙伴遭受重伤受惊动摇，后续需主人使用【特殊指令】通过驯兽检定重新收束指令'
      );
    }
  }

  let enteredDyingNow = false;
  let triggeredDyingCheck = false;
  let dyingDifficulty: 'regular' | 'hard' | 'extreme' | undefined;

  if (next.faction === 'enemy') {
    if (next.hp === 0) {
      notes.push('敌方单位 HP 归零（已阵亡，跳过濒死检定）');
    }
  } else if (wasDying) {
    triggeredDyingCheck = true;
    dyingDifficulty = getNextDyingDifficulty(next.dyingCheckCount);
    next.dyingCheckCount += 1;
    notes.push(`0 HP 濒死态再受伤害，触发第 ${next.dyingCheckCount} 次【濒死检定】（${dyingDifficulty === 'regular' ? '常规' : dyingDifficulty === 'hard' ? '困难' : '极难'} CON）`);
  } else if (next.hp === 0) {
    enteredDyingNow = true;
    next.statuses = addOrRefreshStatus(next.statuses, { id: 'dying' });
    next.statuses = addOrRefreshStatus(next.statuses, { id: 'paralyzed' });
    notes.push('HP 归零！进入【濒死】+【瘫痪】（标准/移动二选一，禁整轮与额外反应）');
  }

  return {
    nextToken: next,
    rawDamage: safeRaw,
    actualHpLoss,
    blockedBySixthSense: false,
    triggeredMajorWound,
    majorWoundConRoll,
    majorWoundCheckPassed,
    enteredDyingNow,
    triggeredDyingCheck,
    dyingDifficulty,
    damoclesShouldActivate,
    notes,
  };
}

export function applyHealToToken(
  token: TokenCombatMetadata,
  amount: number,
  options: { clearBleeding?: boolean; isFirstAidRevive?: boolean; enhancedFirstAid?: boolean } = {}
): { nextToken: TokenCombatMetadata; healed: number; notes: string[] } {
  const notes: string[] = [];
  let next: TokenCombatMetadata = {
    ...token,
    statuses: [...token.statuses],
  };

  if (options.clearBleeding) {
    if (hasStatus(next, 'bleeding') || hasStatus(next, 'arterial_bleeding')) {
      next.statuses = removeStatus(removeStatus(next.statuses, 'bleeding'), 'arterial_bleeding');
      notes.push('已止血并解除出血状态');
    }
  }

  const maxRevives = options.enhancedFirstAid ? 2 : 1;
  if (options.isFirstAidRevive && next.firstAidReviveCount >= maxRevives) {
    notes.push(`本战急救回血/拉濒死次数已达上限 (${maxRevives} 次)，本次仅止血不回血`);
    return { nextToken: next, healed: 0, notes };
  }

  const safeHeal = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  const before = Number.isFinite(next.hp) ? next.hp : 0;
  const safeMaxHp = Number.isFinite(next.maxHp) ? Math.max(1, next.maxHp) : Math.max(1, before);
  next.maxHp = safeMaxHp;
  next.hp = Math.min(safeMaxHp, Math.max(0, before) + safeHeal);
  const healed = next.hp - Math.max(0, before);

  if (options.isFirstAidRevive && healed > 0) {
    next.firstAidReviveCount += 1;
  }

  if ((before <= 0 || hasStatus(token, 'dying')) && next.hp > 0) {
    next.statuses = removeStatus(removeStatus(next.statuses, 'dying'), 'paralyzed');
    notes.push(`恢复 ${healed} HP 脱离濒死与瘫痪（累计濒死检定次数 ${next.dyingCheckCount} 保留不清零）`);
  } else if (healed > 0) {
    notes.push(`恢复 ${healed} HP（${before} -> ${next.hp}）`);
  }

  return { nextToken: next, healed, notes };
}

export interface StressOutcome {
  nextToken: TokenCombatMetadata;
  delta: number;
  triggeredThreshold50: boolean;
  triggeredOverload100: boolean;
  overloadRoll?: number;
  overloadAnomaly?: AnomalyDefinition;
  solidifiedUsed: boolean;
  notes: string[];
}

export function applyStressToToken(
  token: TokenCombatMetadata,
  profile: CharacterProfile | undefined,
  delta: number
): StressOutcome {
  // 敌方单位不使用压力槽，自动忽略所有压力增减
  if (token.faction === 'enemy' || profile?.kind === 'npc') {
    delta = 0;
  }
  const notes: string[] = [];
  let next: TokenCombatMetadata = {
    ...token,
    statuses: [...token.statuses],
  };

  const prevStress = Number.isFinite(next.stress) ? next.stress : 0;
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  next.stress = Math.max(0, prevStress + safeDelta);
  if (next.stress > next.stressPeak) {
    next.stressPeak = next.stress;
  }

  const threshold = Math.floor(next.stressMax / 2);
  let triggeredThreshold50 = false;
  let triggeredOverload100 = false;
  let overloadRoll: number | undefined;
  let overloadAnomaly: AnomalyDefinition | undefined;
  let solidifiedUsed = false;

  if (!next.thresholdTriggered && next.stress >= threshold && threshold > 0) {
    next.thresholdTriggered = true;
    triggeredThreshold50 = true;
    notes.push(`压力 (${next.stress}/${next.stressMax}) 首次越过 50% 临界点 (${threshold})！请指派 1 项重伤`);
  }

  if (!next.overloadTriggered && next.stress >= next.stressMax && next.stressMax > 0) {
    next.overloadTriggered = true;
    triggeredOverload100 = true;

    const hasSolidified =
      Boolean(profile?.feats.includes('solidified_madness')) && Boolean(profile?.solidifiedAnomaly);

    if (hasSolidified && profile?.solidifiedAnomaly) {
      solidifiedUsed = true;
      overloadAnomaly = getAnomalyById(profile.solidifiedAnomaly);
      notes.push(`触发压力过载！【固定疯狂】直接触发【${overloadAnomaly.name}】并解锁专属奖励骰`);
    } else {
      overloadRoll = rollDie(100);
      overloadAnomaly = lookupAnomalyByRoll(overloadRoll);
      notes.push(`触发压力过载！d100=${overloadRoll} 抽中【${overloadAnomaly.name}】`);
    }

    next.anomalyId = overloadAnomaly.id;
    next.anomalyRoundsElapsed = 0;
  }

  if (delta !== 0 && notes.length === 0) {
    notes.push(`压力 ${delta > 0 ? '+' : ''}${delta}（${prevStress} -> ${next.stress}/${next.stressMax}）`);
  }

  return {
    nextToken: next,
    delta,
    triggeredThreshold50,
    triggeredOverload100,
    overloadRoll,
    overloadAnomaly,
    solidifiedUsed,
    notes,
  };
}

export function getRedCircleStressFormula(tier: CombatTier, passed: boolean): string | null {
  if (tier === 'minion') return null;
  if (tier === 'elite') return passed ? '1d6' : '3d6';
  return passed ? '2d8' : '3d10';
}

export function applyRedCircleResolution(
  token: TokenCombatMetadata,
  profile: CharacterProfile | undefined,
  tier: CombatTier,
  passed: boolean,
  isCritical01: boolean,
  isFumble: boolean,
  lockerTokenId?: string,
  exemptSoloPenalty = false
): { nextToken: TokenCombatMetadata; stressOutcome: StressOutcome; stressRollBreakdown: string } {
  const formula = getRedCircleStressFormula(tier, passed);
  let stressDelta = 0;
  let breakdown = '小怪仇恨锁定不触发压力';

  if (formula) {
    if (isCritical01) {
      stressDelta = 0;
      breakdown = '大成功 01：压力累积归零且免除孤身闪避惩罚骰';
    } else if (isFumble) {
      // 大失败承受满额压力骰
      const m = formula.match(/^(\d+)d(\d+)$/);
      stressDelta = m ? parseInt(m[1], 10) * parseInt(m[2], 10) : 10;
      breakdown = `大失败满额 ${formula} = ${stressDelta}`;
    } else {
      const rolled = rollDiceFormula(formula);
      stressDelta = rolled.total;
      breakdown = `${formula} = ${rolled.breakdown} (${rolled.total})`;
    }
  }

  const withRing: TokenCombatMetadata = {
    ...token,
    redCircle: {
      active: true,
      lockerTokenId: lockerTokenId ?? token.redCircle.lockerTokenId,
      realityCheckPassed: passed,
      penaltyOnLockerAttack:
        tier === 'minion' || isCritical01 || exemptSoloPenalty ? false : true,
    },
    turn: {
      ...token.turn,
      flatFooted: {
        ...token.turn.flatFooted,
        redCircleLocked: tier === 'minion' ? false : !passed,
      },
    },
  };

  const stressOutcome = applyStressToToken(withRing, profile, stressDelta);
  return {
    nextToken: stressOutcome.nextToken,
    stressOutcome,
    stressRollBreakdown: breakdown,
  };
}

export function clearRedCircleFromToken(token: TokenCombatMetadata): TokenCombatMetadata {
  return {
    ...token,
    redCircle: {
      active: false,
      penaltyOnLockerAttack: false,
    },
    turn: {
      ...token.turn,
      flatFooted: {
        ...token.turn.flatFooted,
        redCircleLocked: false,
      },
    },
  };
}

export function calcPostCombatSanLoss(token: TokenCombatMetadata): {
  tierLabel: string;
  formula: string;
  loss: number;
} {
  const threshold = Math.floor(token.stressMax / 2);
  if (token.overloadTriggered || token.stressPeak >= token.stressMax) {
    const r = rollDiceFormula('1d6');
    return { tierLabel: '曾触发压力过载（≥100%）', formula: '1d6', loss: r.total };
  }
  if (token.thresholdTriggered || token.stressPeak >= threshold) {
    const r = rollDiceFormula('1d3');
    return { tierLabel: '曾越过临界点（≥50%）', formula: '1d3', loss: r.total };
  }
  return { tierLabel: '全程未达 50% 临界点', formula: '0', loss: 0 };
}

export interface TurnStartRegenResult {
  nextToken: TokenCombatMetadata;
  healed: number;
  revivedFromZero: boolean;
  blocked: boolean;
  label: string;
}

/**
 * 纯规则：结算怪物/首领每大轮第 1 动回合初的自动再生（固定值或直接倒带回满）。
 * 若已正式阵亡（extraBadges 含 dead）或被封锁再生（regenBlocked === true），则跳过。
 */
export function applyTurnStartRegen(
  token: TokenCombatMetadata,
  profile?: CharacterProfile
): TurnStartRegenResult {
  const mode = profile?.regenMode ?? 'none';
  const label = profile?.regenLabel?.trim() || (mode === 'full' ? '回合初完全再生' : '回合初再生');
  if (mode === 'none') {
    return { nextToken: token, healed: 0, revivedFromZero: false, blocked: false, label };
  }
  const isOfficiallyDead = (token.extraBadges ?? []).includes('dead');
  if (isOfficiallyDead || token.regenBlocked) {
    return { nextToken: token, healed: 0, revivedFromZero: false, blocked: true, label };
  }
  const maxHp = Number.isFinite(token.maxHp) ? Math.max(1, token.maxHp) : 1;
  const curHp = Number.isFinite(token.hp) ? token.hp : 0;
  if (curHp >= maxHp) {
    return { nextToken: token, healed: 0, revivedFromZero: false, blocked: false, label };
  }
  const safeRegenAmt =
    typeof profile?.regenAmount === 'number' && Number.isFinite(profile.regenAmount)
      ? Math.max(1, Math.floor(profile.regenAmount))
      : 1;
  const targetHp =
    mode === 'full' ? maxHp : Math.min(maxHp, Math.max(0, curHp) + safeRegenAmt);
  const healed = Math.max(0, targetHp - Math.max(0, curHp));
  if (healed <= 0) {
    return { nextToken: token, healed: 0, revivedFromZero: false, blocked: false, label };
  }

  const revivedFromZero = token.hp <= 0 && targetHp > 0;
  let nextStatuses = [...token.statuses];
  if (revivedFromZero) {
    nextStatuses = removeStatus(nextStatuses, 'dying');
    nextStatuses = removeStatus(nextStatuses, 'paralyzed');
  }
  return {
    nextToken: {
      ...token,
      hp: targetHp,
      statuses: nextStatuses,
    },
    healed,
    revivedFromZero,
    blocked: false,
    label,
  };
}