import type {
  CharacterProfile,
  MonsterAbilitySpec,
  TokenCombatMetadata,
  WeaponProfile,
} from '../types/metadata';
import type { ConcealmentLevel, LightTier } from '../types/rules';
import { isTokenFlatFooted } from './sneakRules';
import { addOrRefreshStatus, hasStatus } from './statusRules';

/**
 * 推导怪物招式的自动化结算配置：
 * - 若档案武器已显式配置 `weapon.abilitySpec` 则优先使用；
 * - 否则自动识别第一战（报幕员 5 招 + 6 件活化静物）及通用命名模式，确保已录入房间的档案开箱即自动结算。
 */
export function inferMonsterAbilitySpec(
  weapon: WeaponProfile,
  ownerProfile?: Pick<CharacterProfile, 'name' | 'skinKey'>
): MonsterAbilitySpec | null {
  if (weapon.abilitySpec) return weapon.abilitySpec;

  const wText = `${weapon.name} ${weapon.notes ?? ''}`;
  const ownerText = `${ownerProfile?.name ?? ''} ${ownerProfile?.skinKey ?? ''}`;
  const isZeroDamage = !weapon.damage || weapon.damage.trim() === '0';

  // 1. 报幕员 / 群体 POW 压力波（紧急插播 · 1kHz 校准音 + 诡异罐头笑声）
  if (/紧急插播|校准音|童谣共振|全场POW/i.test(wText)) {
    return {
      kind: 'pow_stress_wave',
      shortBadge: '群体加压',
      summary: '全场人类 PC 过 POW 检定：失败 +3d6 压力、成功 +1d6 压力（首轮硬上限不过半，不会直接崩压）',
      sfxSlot: 'act1_canned_laugh',
      scope: 'all_pcs',
      failStressFormula: '3d6',
      passStressFormula: '1d6',
      capBelowHalf: true,
    };
  }

  // 2. 报幕员 / 唤醒活化道具（载波覆写）
  if (/覆写|唤醒|牵丝/i.test(wText)) {
    return {
      kind: 'awaken_props',
      shortBadge: '唤醒',
      summary: '唤醒场上未活化的静物道具并加入先攻（每次最多 2 件，同场最多存活 3 件）',
      sfxSlot: 'act1_canned_laugh',
      maxAwakenPerCast: 2,
      maxActiveOnField: 3,
    };
  }

  // 3. 报幕员 / 群体强化 + 红圈噪音压力（功率过载）
  if (/过载|狂欢|全道具/i.test(wText)) {
    return {
      kind: 'overload_buff',
      shortBadge: '全增益',
      summary: '全体已活化友方道具下次攻击自动获得 +1 奖励骰与 +2 伤害，同时对被仇恨锁定的调查员施加 +2d6 噪音压力',
      sfxSlot: 'act1_canned_laugh',
      buffBonusDice: 1,
      buffExtraDamage: 2,
      redCircleStressFormula: '2d6',
    };
  }

  // 4. 报幕员 / 单体精神高压（死屏凝视）
  if (/凝视|死屏/i.test(wText)) {
    return {
      kind: 'pow_stress_wave',
      shortBadge: '单体加压',
      summary: '8 格内指定单个调查员过 POW 检定：失败 +3d6 压力、成功 +1d6 压力',
      sfxSlot: 'act1_announcer_hurt',
      scope: 'single',
      failStressFormula: '3d6',
      passStressFormula: '1d6',
      capBelowHalf: false,
    };
  }

  // 5. 报幕员 / 自身跳帧隐形（信号虚化）
  if (/虚化|隐形|跳帧/i.test(wText)) {
    return {
      kind: 'self_status',
      shortBadge: '隐形',
      summary: '消耗 1 个动作进入【隐形】状态：敌人攻击你时自动计算 50% 失手率（被破除后需再耗 1 个动作重开）',
      sfxSlot: 'act1_vhs_rewind',
      selfStatusId: 'invisible',
    };
  }

  // 6. 活化 BBQ 烧烤架：第 1 招抛洒热炭（范围闪避 + 原位留 3×3 燃烧火海）；第 2 招炙热铁盖砸击（极难着火）
  if (
    weapon.id === 'w_bq1' ||
    /热炭|炭火|抛炭|喷溅|火海|火焰/i.test(wText) ||
    (/烧烤架|炭炉|BBQ/i.test(ownerText) &&
      (weapon.category === 'thrown_fragile' || weapon.skill === 'throw' || /抛|喷|洒|火|炭/i.test(wText)))
  ) {
    return {
      kind: 'attack_with_effect',
      shortBadge: 'AOE火海',
      summary: '范围闪避结算火焰伤害，并在落点自动生成 3×3 燃烧火海（可被灭火器或积水扑灭生成 20% 隐蔽蒸汽）',
      sfxSlot: 'act1_bbq_grill',
      preferAoe: true,
      onResolveSpawnFire: true,
    };
  }
  if ((weapon.id === 'w_bq2' || /铁盖|炙热/i.test(wText)) && /烧烤架|炭炉|BBQ/i.test(ownerText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '极难着火',
      summary: '灼热重砸：极难/大成功命中时自动引燃目标【着火】',
      sfxSlot: 'act1_bbq_grill',
      onHitExtremeStatus: 'burning',
    };
  }

  // 7. 活化 2F 拉链书包：第 1 招扑脸套头擒抱+致盲；第 2 招喷吐弹珠粉笔灰（即使房主改名为「倒在地上！」等也按 ID/投掷射程精准识别）
  const isBagHoodName = weapon.id === 'w_bag_hood' || /套头|套在头|致盲|扑脸|裹头/i.test(wText);
  if (
    !isBagHoodName &&
    (weapon.id === 'w_bag_spit' ||
      /弹珠|粉笔|倒在地|滑倒|喷吐/i.test(wText) ||
      (/书包|背包/i.test(ownerText) &&
        (weapon.category === 'thrown_fragile' || weapon.skill === 'throw' || (weapon.baseRangeGrids ?? 1) >= 2)))
  ) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '目眩1d3+弹珠',
      summary: '2 格喷吐弹珠与粉笔灰：命中自动附加【目眩(1d3轮)】（可耗移动动作【解除阴招】提前擦除），并在目标脚下散落 1×1【散落弹珠】困难地形',
      sfxSlot: 'fx_throw',
      onHitStatus: 'dazzled',
      onHitStatusRoundsFormula: '1d3',
      onHitSpawnDifficultLabel: '散落弹珠(困难地形)',
    };
  }
  if (
    weapon.id === 'w_bag_hood' ||
    /套头|套在头|致盲|扑脸|裹头/i.test(wText) ||
    /书包|背包/i.test(ownerText)
  ) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '套头擒抱',
      summary: '近战对抗命中时自动套住目标头部，同时挂载【擒抱】与【目盲】（目标消耗标准动作执行【挣脱】胜出可扯下书包并同步解除目盲）',
      sfxSlot: 'act1_zipper_bag',
      onHitStatus: 'blinded',
      onHitStatuses: ['grappled', 'blinded'],
      onHitHoodTarget: true,
    };
  }

  // 8. 活化红黄玩具车：第 1 招高速冲锋撞击（整轮直线冲锋 + 冲锋+1奖骰 + 命中击退 1 格，可推落高台/坠落区）；第 2 招车头猛顶（纯钝击）
  if (weapon.id === 'w_car1' || /冲锋|冲撞|推撞/i.test(wText) || (/玩具车/i.test(ownerText) && /冲|撞/i.test(wText))) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '冲锋·击退',
      summary:
        '整轮直线冲锋（至多 2 倍全速推进，遇实墙/其他单位/困难地形阻挡，触发迎击检测，攻击 +1 奖励骰），命中时自动击退目标 1 格（推下高处边缘自动结算坠落伤害）',
      sfxSlot: 'act1_toy_car',
      onHitKnockbackGrids: 1,
      isChargeAttack: true,
    };
  }
  if (weapon.id === 'w_car2' || /玩具车/i.test(ownerText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: weapon.damage,
      summary: '车头猛顶（纯物理钝击，无借机攻击）',
      sfxSlot: 'act1_toy_car',
    };
  }

  // 9. 活化手推割草机：第 1 招钢齿旋刃（极难流血）；第 2 招厚铁底盘顶撞（纯钝击）
  if (weapon.id === 'w_mow1' || /旋刃|钢齿|啃咬|割草/i.test(wText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '极难出血',
      summary: '高速旋刃攻击：极难/大成功命中时自动附加【出血】状态',
      sfxSlot: 'act1_lawnmower',
      onHitExtremeStatus: 'bleeding',
    };
  }
  if (weapon.id === 'w_mow2' || /割草机|除草机/i.test(ownerText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: weapon.damage,
      summary: '厚铁底盘钝击冲顶（无借机攻击）',
      sfxSlot: 'act1_lawnmower',
    };
  }

  // 10. 活化花园水管：第 1 招铜嘴白手鞭抽（极难纠缠）；第 2 招白手蛇缠擒抱（命中同时挂擒抱 + 纠缠）
  if (weapon.id === 'w_hs2' || /蛇缠|擒抱|缠绕|绞索|捆/i.test(wText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '擒抱+纠缠',
      summary: '2 格（10 尺）触及缠绕：命中自动同时附加【擒抱】与【纠缠】（目标可用【挣脱】解除）',
      sfxSlot: 'act1_hose_pump',
      onHitStatus: 'entangled',
      onHitStatuses: ['grappled', 'entangled'],
    };
  }
  if (weapon.id === 'w_hs1' || /水管/i.test(ownerText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: '极难纠缠1d2',
      summary: '2 格（10 尺）铜嘴高压鞭抽：极难/大成功命中时附带【纠缠(1d2轮)】（水泵打爆后失压失去 10 尺借机）',
      sfxSlot: 'act1_hose_pump',
      onHitExtremeStatus: 'entangled',
      onHitExtremeStatusRoundsFormula: '1d2',
    };
  }

  // 11. 活化木工锯锤：专属音效
  if (/锯|锤|斧/i.test(wText) && /锯锤|锯斧/i.test(ownerText)) {
    return {
      kind: 'attack_with_effect',
      shortBadge: weapon.damage,
      summary: '近战物理攻击（调查员可用类似擒抱的对抗将其夺下化为己用）',
      sfxSlot: 'act1_saw_hammer',
    };
  }

  // 兜底：若其它自定义 0 伤害压力招式包含「压力/POW」，自动走单体 POW 压力窗
  if (isZeroDamage && /压力|POW|精神/i.test(wText)) {
    return {
      kind: 'pow_stress_wave',
      shortBadge: '精神加压',
      summary: '过 POW 检定结算压力伤害',
      scope: /全场|全体|群体/i.test(wText) ? 'all_pcs' : 'single',
      failStressFormula: '3d6',
      passStressFormula: '1d6',
      capBelowHalf: /不过半/i.test(wText),
    };
  }

  return null;
}

/** 计算加压增量：若开启 capBelowHalf，则严格保证结算后压力不超过 50% 阈值下限（防止首轮直接过半） */
export function computeCappedStressDelta(
  token: Pick<TokenCombatMetadata, 'stress' | 'stressMax'>,
  rawDelta: number,
  capBelowHalf: boolean
): { appliedDelta: number; wasCapped: boolean } {
  const safeRaw = Math.max(0, Math.round(rawDelta));
  if (!capBelowHalf || token.stressMax <= 0) {
    return { appliedDelta: safeRaw, wasCapped: false };
  }
  // 50% 阈值判定为 stress * 2 >= stressMax，因此严格不过半的上限为 Math.ceil(stressMax / 2) - 1
  const maxSafeStress = Math.max(0, Math.ceil(token.stressMax / 2) - 1);
  if (token.stress >= maxSafeStress) {
    return { appliedDelta: 0, wasCapped: safeRaw > 0 };
  }
  const headroom = maxSafeStress - token.stress;
  if (safeRaw > headroom) {
    return { appliedDelta: headroom, wasCapped: true };
  }
  return { appliedDelta: safeRaw, wasCapped: false };
}

/** 为怪物棋子挂载下次攻击增幅（如功率过载 +1 奖骰 / +2 伤害） */
export function applyNextAttackBuffToToken(
  token: TokenCombatMetadata,
  buff: { bonusDice: number; extraDamage: number; label: string }
): TokenCombatMetadata {
  const prev = token.nextAttackBuff;
  return {
    ...token,
    nextAttackBuff: {
      bonusDice: Math.min(3, Math.max(prev?.bonusDice ?? 0, buff.bonusDice)),
      extraDamage: Math.max(prev?.extraDamage ?? 0, buff.extraDamage),
      label: buff.label,
    },
  };
}

/** 计算底部动作栏按钮右侧短角标（彻底消除 0 伤害技能显示“0”的迷惑表现） */
export function formatMonsterWeaponBadge(
  weapon: WeaponProfile,
  spec: MonsterAbilitySpec | null,
  ammo?: number
): string {
  if (weapon.category === 'shotgun') {
    return typeof weapon.maxAmmo === 'number' ? `锥[${ammo ?? weapon.maxAmmo}/${weapon.maxAmmo}]` : '锥形';
  }
  if (typeof weapon.maxAmmo === 'number') {
    return `[${ammo ?? weapon.maxAmmo}/${weapon.maxAmmo}]`;
  }
  if (spec?.shortBadge) return spec.shortBadge;
  if (!weapon.damage || weapon.damage.trim() === '0') return '特殊';
  return weapon.damage;
}

/**
 * 判定目标身上的「隐形 / 虚化」50% 失手率是否已被【无助】或【措手不及】破除：
 * - 目标陷入 helpless / pinned / paralyzed / dying（无助/失能）→ 破除 50% 失手率；
 * - 目标陷入措手不及（isTokenFlatFooted：虚招/反应耗尽/红圈锁/突袭/受控）→ 破除 50% 失手率。
 */
export function isInvisibleBypassedByCondition(
  target: TokenCombatMetadata | undefined,
  rawLight?: LightTier
): { bypassed: boolean; reason?: string } {
  if (!target) return { bypassed: false };
  const isHelpless =
    hasStatus(target, 'helpless') ||
    hasStatus(target, 'pinned') ||
    hasStatus(target, 'paralyzed') ||
    hasStatus(target, 'dying');
  if (isHelpless) {
    return { bypassed: true, reason: '目标处于无助态，自动破除虚化/隐形 50% 失手率' };
  }
  const brokenByControl =
    hasStatus(target, 'entangled') ||
    hasStatus(target, 'prone') ||
    hasStatus(target, 'blinded') ||
    hasStatus(target, 'dazed') ||
    hasStatus(target, 'grappled');
  if (brokenByControl) {
    return { bypassed: true, reason: '目标处于倒地/受控状态，自动破除虚化/隐形 50% 失手率' };
  }
  if (rawLight === 'bright' || (target.extraBadges ?? []).includes('lit')) {
    return { bypassed: true, reason: '目标受强光直射显形，自动破除虚化/隐形 50% 失手率' };
  }
  if (isTokenFlatFooted(target)) {
    return { bypassed: true, reason: '目标处于措手不及，自动破除虚化/隐形 50% 失手率' };
  }
  return { bypassed: false };
}

/** 结合环境光照隐蔽与目标隐形/虚化状态，推导最终生效的隐蔽失手档位 */
export function getEffectiveTargetConcealment(
  baseConcealment: ConcealmentLevel,
  target: TokenCombatMetadata | undefined,
  rawLight?: LightTier
): {
  concealment: ConcealmentLevel;
  invisibleActive: boolean;
  invisibleBypassedReason?: string;
} {
  const hasInvisible = Boolean(target && hasStatus(target, 'invisible'));
  if (!hasInvisible) {
    return { concealment: baseConcealment, invisibleActive: false };
  }
  const bypass = isInvisibleBypassedByCondition(target, rawLight);
  if (bypass.bypassed) {
    return {
      concealment: baseConcealment,
      invisibleActive: false,
      invisibleBypassedReason: bypass.reason,
    };
  }
  return {
    concealment: 'total_50',
    invisibleActive: true,
  };
}

/** 判断某单位档案是否具备物理近战武器（用于自动过滤纯法术/纯远程/0伤 Boss 的冲锋按钮） */
function hasPhysicalMeleeWeapon(
  profile: Pick<CharacterProfile, 'name' | 'skinKey' | 'weapons'>
): boolean {
  const weapons = profile.weapons ?? [];
  if (weapons.length === 0) return true;
  return weapons.some((w) => {
    const dmg = (w.damage ?? '').trim();
    if (!dmg || dmg === '0') return false;
    const spec = inferMonsterAbilitySpec(w, profile);
    if (spec?.isChargeAttack) return true;
    if (
      spec &&
      (spec.kind === 'pow_stress_wave' ||
        spec.kind === 'awaken_props' ||
        spec.kind === 'overload_buff' ||
        spec.kind === 'self_status')
    ) {
      return false;
    }
    return (
      w.category === 'melee_blade' ||
      w.category === 'melee_blunt' ||
      w.category === 'melee_reach' ||
      w.category === 'unarmed'
    );
  });
}

/**
 * 判定单位按理来说是否允许使用「直线冲锋 (charge)」动作：
 * - 显式 `disableCharge: true` 或 `mov <= 0`：禁止冲锋；
 * - 显式 `disableCharge: false`（且 `mov > 0`）：允许冲锋；
 * - 未显式配置时，对怪物/NPC 自动禁用：
 *   1. 固着/拴住/笨重底座类活化物品（花园水管、BBQ 烧烤架/炭炉、秋千绞索、固定电视/水泵等）；
 *   2. 纯 0 物理直伤/纯特殊能力或纯远程怪物（如报幕员）。
 */
export function canProfileUseCharge(
  profile?: Pick<
    CharacterProfile,
    'kind' | 'name' | 'skinKey' | 'stats' | 'weapons' | 'disableCharge'
  >
): boolean {
  if (!profile) return true;
  if ((profile.stats?.mov ?? 0) <= 0) return false;
  if (profile.disableCharge === true) return false;
  if (profile.disableCharge === false) return true;
  if (profile.kind !== 'npc') return true;

  const ownerText = `${profile.name ?? ''} ${profile.skinKey ?? ''}`;
  // 拴在水泵/墙体/架子上或笨重炉灶类活化物品不可执行 2x 全速直线冲锋
  if (/水管|水龙带|秋千|绞索|绞绳|电视|水泵|烤架|烧烤架|炭炉|BBQ/i.test(ownerText)) {
    return false;
  }
  if (!hasPhysicalMeleeWeapon(profile)) {
    return false;
  }
  return true;
}

/** 判断某敌方棋子是否为可被 PC 强行夺械化为己用的活化武器道具（如 1F 活化木工锯锤） */
export function isSeizableLivingWeapon(
  profile: Pick<CharacterProfile, 'name' | 'skinKey'> | undefined,
  tokenName?: string
): boolean {
  const text = `${profile?.name ?? ''} ${profile?.skinKey ?? ''} ${tokenName ?? ''}`;
  return /锯锤|锯斧|木工锯|活化锯/i.test(text);
}

/**
 * 强光手电 / 照明弹 / 3F 望远镜光学锁帧 破除【虚化/隐形】的统一状态结算：
 * 1. 剥除 invisible 与 phase_glitch（50% 失手率立刻解除）；
 * 2. 若目标正处于飞行态，强制打断飞行坠地（清 flying 与高度角标）；
 * 3. 施加 1 轮【目眩(dazzled)】+【失衡半速(entangled)】并挂【破绽】徽章，创造集火围捕/擒抱窗口。
 */
export function applyPhaseBreakToToken(target: TokenCombatMetadata): {
  nextToken: TokenCombatMetadata;
  brokeFlight: boolean;
  hadPhase: boolean;
  summaryNote: string;
} {
  const hadPhase = Boolean(
    hasStatus(target, 'invisible') || (target.extraBadges ?? []).includes('phase_glitch')
  );
  const brokeFlight = Boolean(target.flying || (target.extraBadges ?? []).includes('flying'));

  let nextStatuses = target.statuses.filter((s) => s.id !== 'invisible');
  nextStatuses = addOrRefreshStatus(nextStatuses, { id: 'dazzled', remainingRounds: 1 });
  nextStatuses = addOrRefreshStatus(nextStatuses, { id: 'entangled', remainingRounds: 1 });

  const nextBadges = Array.from(
    new Set([
      ...(target.extraBadges ?? []).filter((b) => b !== 'phase_glitch' && b !== 'flying'),
      'weakspot',
    ])
  );

  const nextToken: TokenCombatMetadata = {
    ...target,
    flying: false,
    flyAltitudeFeet: undefined,
    statuses: nextStatuses,
    extraBadges: nextBadges,
  };

  const parts: string[] = ['解除【虚化/隐形】(50%失手失效)'];
  if (brokeFlight) {
    parts.push('强制打断【飞行】坠落地面');
  }
  parts.push('陷入 1 轮【目眩】与【纠缠】（移速减半，攻防与闪避 +1 惩罚骰）');
  parts.push('附带【破绽】标记');

  return {
    nextToken,
    brokeFlight,
    hadPhase,
    summaryNote: parts.join('｜'),
  };
}

export const TEMP_DIRTY_TRICK_STATUS_IDS = new Set([
  'dazzled',
  'blinded',
  'deafened',
  'entangled',
  'shaken',
  'sickened',
]);

/**
 * 返回当前可由移动动作【解除阴招】一键擦除/摆脱的临时负面状态列表：
 * - 必须带有明确有限回合数（避免误删 50% 压力重伤生理创伤目眩/耳聋）；
 * - 若正被书包套头擒抱(hoodedByTokenId)，保留 blinded 须过标准动作【挣脱】；
 * - 若正处于擒抱(grappled)中，保留 entangled 须先【挣脱】。
 */
export function getClearableDirtyTrickStatuses(
  token: Pick<TokenCombatMetadata, 'statuses' | 'hoodedByTokenId'>
): Array<TokenCombatMetadata['statuses'][number]> {
  const isGrappled = token.statuses.some((s) => s.id === 'grappled' || s.id === 'pinned');
  const isHooded = Boolean(token.hoodedByTokenId);
  return token.statuses.filter((s) => {
    if (!TEMP_DIRTY_TRICK_STATUS_IDS.has(s.id)) return false;
    if (typeof s.remainingRounds !== 'number' || s.remainingRounds <= 0) return false;
    if (s.id === 'blinded' && isHooded) return false;
    if (s.id === 'entangled' && isGrappled) return false;
    return true;
  });
}

/** 移动动作【清除阴招状态/解除阴招】的统一纯状态结算 */
export function clearTemporaryDirtyTrickStatuses(token: TokenCombatMetadata): {
  nextToken: TokenCombatMetadata;
  clearedIds: TokenCombatMetadata['statuses'][number]['id'][];
} {
  const clearable = getClearableDirtyTrickStatuses(token);
  if (clearable.length === 0) {
    return { nextToken: token, clearedIds: [] };
  }
  const clearSet = new Set(clearable.map((s) => s.id));
  return {
    nextToken: {
      ...token,
      statuses: token.statuses.filter((s) => !clearSet.has(s.id)),
    },
    clearedIds: clearable.map((s) => s.id),
  };
}
