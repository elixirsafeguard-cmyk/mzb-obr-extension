import type { ClippyAgentId, ClippyPose } from '../components/ClippySprite';
import type { PendingPromptPayload, TrackedToken } from '../store/useExtensionStore';
import type { CharacterProfile, SceneCombatMetadata } from '../types/metadata';
import type { CombatLogEntry } from '../types/broadcast';
import type { deriveTurnLimits } from './actionStateMachine';

type DerivedTurnLimits = ReturnType<typeof deriveTurnLimits>;

export interface ClippyAgentMeta {
  id: ClippyAgentId;
  name: string;
  title: string;
  greetLines: string[];
  spectateLines: string[];
}

const COMMON_GREET_LINES = [
  '看上去你正在经历一场需要翻阅规则书的战斗。',
  '看上去你正在经历几个不太妙的战术抉择。',
];

const COMMON_SPECTATE_LINES = [
  '看上去你正在经历漫长的等待他人回合。',
  '看上去你正在经历暂时轮不到自己动手的空白时刻。',
];

const COMMON_FUMBLE_LINES = [
  '看上去你正在经历骰运的彻底背叛（大失败）。',
  '看上去你正在经历一次无法撤回的大失败。',
];

const COMMON_CRIT_LINES = [
  '看上去你正在经历统计学上的微小奇迹（大成功 01）。',
  '看上去你正在经历命运罕见的慈悲（大成功 01）。',
];

const COMMON_DOWN_LINES = [
  '看上去你正在经历有人在场上生命值归零的瞬间。',
  '看上去你正在经历同伴或目标彻底倒下的时刻。',
];

export const CLIPPY_AGENTS: Record<ClippyAgentId, ClippyAgentMeta> = {
  clippy: {
    id: 'clippy',
    name: 'Clippy',
    title: 'Office 助手',
    greetLines: COMMON_GREET_LINES,
    spectateLines: COMMON_SPECTATE_LINES,
  },
  merlin: {
    id: 'merlin',
    name: 'Merlin',
    title: 'Office 助手',
    greetLines: COMMON_GREET_LINES,
    spectateLines: COMMON_SPECTATE_LINES,
  },
  rover: {
    id: 'rover',
    name: 'Rover',
    title: '搜索助手',
    greetLines: COMMON_GREET_LINES,
    spectateLines: COMMON_SPECTATE_LINES,
  },
  bonzi: {
    id: 'bonzi',
    name: 'Bonzi',
    title: '桌面助手',
    greetLines: COMMON_GREET_LINES,
    spectateLines: COMMON_SPECTATE_LINES,
  },
};

export type ClippyButtonAction =
  | { kind: 'open_pending' }
  | { kind: 'open_hud' }
  | { kind: 'focus_action'; actionId: string }
  | { kind: 'paris'; slot: 'standard' | 'move' }
  | { kind: 'open_dict' }
  | { kind: 'show_detail'; title: string; body: string; followActionId?: string; followLabel?: string }
  | { kind: 'dismiss' };

export interface ClippyBubbleButton {
  label: string;
  accent?: boolean;
  danger?: boolean;
  action: ClippyButtonAction;
}

export interface ClippyDictItem {
  question: string;
  answer: string;
  actionId?: string;
  actionLabel?: string;
}

export interface ClippyBubbleMessage {
  id: string;
  priority: 0 | 1 | 2 | 3;
  title: string;
  body: string;
  /** 醒目的规则要点说明，保证规则提醒核心功能不打折 */
  ruleNote?: string;
  /** Office 97 经典二段问句（默认“需要帮助吗？”） */
  questionLine?: string;
  /** 若提供，将在底部渲染“不再提示此类建议”复选框 */
  tipCategory?: string;
  pose: ClippyPose;
  buttons?: ClippyBubbleButton[];
  dictItems?: ClippyDictItem[];
  hijackedByBonzi?: boolean;
}

export function pickLine(lines: string[], seed = 0): string {
  if (lines.length === 0) return '';
  return lines[Math.abs(seed) % lines.length];
}

export interface ClippyContextSnapshot {
  isGm: boolean;
  isMyTurn: boolean;
  isSpectating: boolean;
  combat: SceneCombatMetadata;
  token?: TrackedToken;
  profile?: CharacterProfile;
  limits: DerivedTurnLimits | null;
  nearbyAllies: number;
  threateningCount: number;
  pendingPrompt: PendingPromptPayload | null;
  bonziHijackEnabled: boolean;
  agentId: ClippyAgentId;
  nearbyInjuredAlly?: { id: string; name: string; bleeding: boolean; dying: boolean };
  nearbyStressedAlly?: { id: string; name: string; overloaded: boolean };
  nearbyDroppedWeapon?: { name: string; distGrids: number };
  idleOwnedPets?: string[];
  holdingFirearm?: boolean;
  emptyHands?: boolean;
  jammedWeaponName?: string;
  emptyWeaponName?: string;
  droppedOwnWeaponName?: string;
}

/** 根据当前角色状态动态生成左键规则速查词典 */
export function buildContextDictionary(snap: ClippyContextSnapshot): ClippyDictItem[] {
  const items: ClippyDictItem[] = [];
  const tok = snap.token;
  const prof = snap.profile;
  const lim = snap.limits;

  if (!tok) {
    return [
      {
        question: '如何开始使用战斗轮与声明持械？',
        answer:
          '玩家请在侧栏「档案」页绑定角色；KP 开战时将同步弹出「开战持械声明」，双方确认左/右手或双手武器后即可进入战斗轮。',
      },
      {
        question: '哪些攻击会自动弹出反应对抗窗口？',
        answer:
          '近战格斗、冲锋、致命一击、投掷、战技与恐吓会自动弹出对抗窗；枪械单射与霰弹锥形直接按掩蔽与射程结算。',
      },
      {
        question: '什么情况会引发借机攻击 (AoO)？',
        answer:
          '在敌方威胁格内执行射击、投掷、换弹、急救、安抚、拾取、起身、排障或直接移动离开均会触发借机窗；使用【5 尺快步】移动 1 格可安全脱离。',
      },
      {
        question: '准备动作与「迎击冲锋」怎么运作？',
        answer:
          '消耗标准动作声明【准备】并选定触发条件；触发后先攻永久提至触发者之前。若是【迎击冲锋】，敌方冲锋贴脸时自动抢先迎击（+1 奖），命中直接强制刹车取消对方冲锋攻击。',
      },
    ];
  }

  const hasStatus = (id: string) => tok.state.statuses.some((s) => s.id === id);

  if (hasStatus('grappled') || hasStatus('pinned')) {
    items.push({
      question: '如何解除【擒抱 / 压制】状态？',
      answer:
        '擒抱会锁死移动并破除隐形；压制还会附带【无助】。请消耗 1 个标准动作发起【战技 · 挣脱擒抱】进行格斗对抗（同级平局比技能值高者胜），胜出立刻解除。',
      actionId: 'combat_maneuver',
      actionLabel: '打开战技（挣脱擒抱）',
    });
  }

  if (hasStatus('prone')) {
    items.push({
      question: '如何在【俯卧】状态下起身？',
      answer:
        '消耗 1 个移动动作执行【起身】清除俯卧（触发半速留余时可免费附带）。注意：在敌方威胁格内起身会引发借机攻击。',
      actionId: 'stand_up_prone',
      actionLabel: '立刻执行起身',
    });
  }

  if (hasStatus('bleeding') || hasStatus('arterial_bleeding') || tok.state.hp <= 0) {
    items.push({
      question: '流血、动脉出血与 0 HP 濒死怎么处理？',
      answer:
        '消耗标准动作执行【急救】可止血并回复 1 HP（强化成功 +1d3 HP）。0 HP 濒死状态下强做标准动作会触发伤口崩裂（无甲 -1 HP 并立即进行 CON 濒死检定）。',
      actionId: 'first_aid',
      actionLabel: '打开急救面板',
    });
  }

  if (snap.jammedWeaponName) {
    items.push({
      question: `【${snap.jammedWeaponName}】卡壳了怎么排除？`,
      answer:
        '大失败卡壳的枪械无法射击，须消耗 1 个移动动作执行【排障】（在敌方威胁格内会引发借机），或先自由动作扔地上再拔副武器。',
      actionId: 'unjam_weapon',
      actionLabel: '执行卡壳排障',
    });
  }

  if (snap.emptyWeaponName) {
    items.push({
      question: `【${snap.emptyWeaponName}】弹匣已空如何处理？`,
      answer:
        '消耗 1 个移动动作执行【换弹】（威胁格内引发借机；半速留余可免费附带）。也可在「拔武」面板点【扔地上(自由)】直接松手，再用移动动作拔副武器。',
      actionId: 'reload_weapon',
      actionLabel: '打开换弹动作',
    });
  }

  if (snap.emptyHands) {
    items.push({
      question: '左右手空置与双手武器怎么切换？',
      answer:
        '未持握在手中的常规武器在格斗/射击/投掷中会置灰禁用。消耗 1 个移动动作执行【拔武】指定左手、右手或双手拔出；步枪/霰弹枪/长柄会自动占满双手。',
      actionId: 'draw_weapon',
      actionLabel: '打开拔武选单',
    });
  }

  if (snap.nearbyDroppedWeapon || snap.droppedOwnWeaponName) {
    items.push({
      question: '如何拾取地上的掉落武器？',
      answer:
        '移动至地图掉落武器 Token 的 1 格内，消耗移动动作【拾取】即可直接收入空手并继承剩余弹药/耐久（跨人拾取也生效；敌方威胁格内拾取会引发借机）。',
      actionId: 'pickup_item',
      actionLabel: '打开拾取面板',
    });
  }

  if (tok.state.stress >= Math.ceil(tok.state.stressMax * 0.5) || tok.state.anomalyId) {
    items.push({
      question: '如何降低压力或压制 100% 疯狂发作？',
      answer:
        '常规降压可用标准动作【POW 深呼吸 (-2d10 压)】或请 1 格内同伴执行【精神分析/安抚】。若已疯狂发作，可用自由动作【自残 (1d3 HP)】压制疯狂 1 轮。',
      actionId: 'self_breathe_pow',
      actionLabel: '执行 POW 深呼吸',
    });
  }

  if (tok.state.readyAction?.active) {
    items.push({
      question: '当前【准备动作】如何触发插队？',
      answer: `已声明条件「${tok.state.readyAction.triggerText}」→「${tok.state.readyAction.preparedAction}」。条件达成时 KP 在先攻条点【插队】即可永久提先攻并开放动作槽；若是迎击冲锋则自动拦截。`,
    });
  }

  if (snap.idleOwnedPets && snap.idleOwnedPets.length > 0) {
    items.push({
      question: `如何驱动动物伙伴（${snap.idleOwnedPets.join('、')}）？`,
      answer:
        '消耗 1 次移动动作【宠物令】下达持续指令后，今后每轮轮到主人回合都会自动刷新宠物行动槽，点底部栏左下角宠物名字即可切过去移动与撕咬，无需重复耗主人动作。',
      actionId: 'animal_basic_cmd',
      actionLabel: '下达宠物持续指令',
    });
  }

  if (tok.state.inDifficultTerrain) {
    items.push({
      question: '困难地形有哪些惩罚？',
      answer:
        '移动标尺折半，禁用【5 尺快步】与【冲锋/奔跑】。若叠加其他减速构成多重减速，整轮只能移动 1 格。',
    });
  }

  if (lim) {
    const stdTxt = tok.state.turn.standardUsed ? '已用' : '可用';
    const movTxt = tok.state.turn.moveUsed
      ? lim.isHalfMoveSurplusActive && !tok.state.turn.halfMoveBonusUsed
        ? '已用（含 1 次半速留余）'
        : '已用'
      : `可用（余 ${lim.remainingMoveGrids} 格）`;
    const reactTxt = tok.state.turn.flatFooted.reactionExhausted
      ? '已锁（措手不及）'
      : `可用（下反惩 +${lim.nextReactionPenaltyDice}）`;
    items.push({
      question: '查看本回合剩余动作槽与站位红利',
      answer: `【${tok.state.customName ?? prof?.name ?? tok.name}】标准：${stdTxt}｜移动：${movTxt}｜反应：${reactTxt}。${
        snap.nearbyAllies > 0 ? ` 5 尺内有 ${snap.nearbyAllies} 名清醒同伴（战技 +1 奖励骰）。` : ''
      }${snap.threateningCount > 0 ? ` 当前处于 ${snap.threateningCount} 名敌方威胁格内。` : ''}`,
    });
  }

  if (items.length < 3) {
    items.push({
      question: '缴械战技与武器掉落怎么判定？',
      answer:
        '发动【战技 · 缴械】时须指定缴下守方左手、右手或双手武器；常规/困难/极难胜出掉在脚下，大成功时双持会双手同缴，单持或双手武则击飞 2 格。',
      actionId: 'combat_maneuver',
      actionLabel: '打开战技面板',
    });
  }

  return items.slice(0, 5);
}

/** 自动扫描当前状态，按 P0 -> P1 -> P2 优先级返回规则提示 */
export function evaluateAutoTrigger(
  snap: ClippyContextSnapshot,
  shownKeys: ReadonlySet<string>,
  mutedTips: ReadonlySet<string> = new Set()
): ClippyBubbleMessage | null {
  const roundTag = snap.combat.active ? `r${snap.combat.round}` : 'r0';
  const tokId = snap.token?.id ?? 'none';
  const makeKey = (tag: string) => `${roundTag}:${tokId}:${tag}`;
  const isBlocked = (key: string, category?: string) =>
    shownKeys.has(key) || Boolean(category && mutedTips.has(category));

  const isTokenOverloaded = Boolean(
    snap.token &&
      (snap.token.state.anomalyId || snap.token.state.stress >= snap.token.state.stressMax)
  );

  // =========================================================================
  // P0: 待处理强制结算（不可被“不再提示”跳过，保障核心规则流程不卡死）
  // =========================================================================
  if (snap.pendingPrompt) {
    const p = snap.pendingPrompt;
    const pKey = `p0:${p.type}:${p.targetTokenId}`;
    if (!shownKeys.has(pKey)) {
      if (p.type === 'PROMPT_DYING_CHECK') {
        return {
          id: pKey,
          priority: 0,
          title: '濒死检定',
          body: '看上去你正在经历一次临床意义上的死亡。',
          ruleNote: `规则提醒：因【${p.reason}】触发濒死，继续行动前必须先完成 CON 濒死检定。`,
          questionLine: '需要帮助吗？',
          pose: 'knock',
          buttons: [
            { label: '立刻打开 CON 濒死检定', danger: true, action: { kind: 'open_pending' } },
            { label: '稍后处理（保持倒地）', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_RED_CIRCLE') {
        return {
          id: pKey,
          priority: 0,
          title: '红圈现实检定',
          body: '看上去你正在经历某种无法移开视线的凝视。',
          ruleNote: '规则提醒：已被附加红圈锁定，须立刻过 POW 现实检定；失败将锁死反应区【措手不及】直至解除。',
          questionLine: '需要帮助吗？',
          pose: 'knock',
          buttons: [
            { label: '立刻执行 POW 现实检定', danger: true, action: { kind: 'open_pending' } },
            { label: '先假装它没有看着我', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_THRESHOLD_50') {
        return {
          id: pKey,
          priority: 0,
          title: '50% 压力阈值',
          body: '看上去你正在经历躯体的第一次过载报警。',
          ruleNote: '规则提醒：压力值已达到 50% 阈值，必须立刻在 4 项重伤中选择 1 项承受。',
          questionLine: '需要帮助吗？',
          pose: 'twist',
          buttons: [
            { label: '选择一项重伤', accent: true, action: { kind: 'open_pending' } },
            { label: '稍后再选', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_OVERLOAD_100') {
        return {
          id: pKey,
          priority: 0,
          title: snap.bonziHijackEnabled ? 'Bonzi · 100% 疯狂发作' : '100% 疯狂发作',
          body: snap.bonziHijackEnabled
            ? '看上去你正在经历理智满载——顺便，助手已被 Bonzi 接管。'
            : '看上去你正在经历一场无法撤回的现实解离。',
          ruleNote: '规则提醒：压力已达 100% 上限，须立刻完成疯狂发作结算；后续可用自由动作【自残 (1d3 HP)】压制 1 轮。',
          questionLine: '需要帮助吗？',
          pose: 'twist',
          hijackedByBonzi: snap.bonziHijackEnabled,
          buttons: [
            { label: '立刻结算 100% 疯狂发作', danger: true, action: { kind: 'open_pending' } },
            { label: '继续凝视深渊', action: { kind: 'dismiss' } },
          ],
        };
      }
    }
  }

  const tok = snap.token;
  const lim = snap.limits;
  if (!tok || !lim || !snap.combat.active || snap.isSpectating) {
    return null;
  }

  const hasStatus = (id: string) => tok.state.statuses.some((s) => s.id === id);
  const isEnemy = tok.state.faction === 'enemy';
  const isAnimal = snap.profile?.kind === 'animal';

  // =========================================================================
  // P1: 危急状态 / 武器受阻 / 免费动作红利
  // =========================================================================
  if (isTokenOverloaded && !isEnemy && !isAnimal) {
    const cat = 'stress_overload';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      const hijack = snap.bonziHijackEnabled;
      return {
        id: k,
        priority: 1,
        title: hijack ? 'Bonzi · 疯狂接管' : '疯狂发作中',
        body: '看上去你正在经历一场失控的认知崩塌。',
        ruleNote:
          '规则提醒：当前处于疯狂发作态，须遵守疯狂行为约束；执行自由动作【自残 (1d3 HP)】可强制压制疯狂 1 轮，或由同伴安抚。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'twist',
        hijackedByBonzi: hijack,
        buttons: [
          { label: '执行自由动作【自残压制】', danger: true, action: { kind: 'focus_action', actionId: 'self_harm_free' } },
          { label: '查阅减压与疯狂规则', action: { kind: 'open_dict' } },
          { label: '不用了，我想顺从这份疯狂', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (tok.state.hp <= 0 && !isEnemy) {
    const cat = 'dying_rupture';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '0 HP 伤口崩裂警告',
        body: '看上去你正在经历在 0 HP 边缘强行起身的冲动。',
        ruleNote: '规则提醒：0 HP 濒死状态下执行标准动作会触发伤口崩裂（无甲 -1 HP 并立刻过 CON 濒死检定），请优先等待急救。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'alert',
        buttons: [
          { label: '查阅急救与濒死规则', accent: true, action: { kind: 'open_dict' } },
          { label: '我知道风险，继续操作', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (hasStatus('arterial_bleeding') || hasStatus('bleeding') || hasStatus('burning')) {
    const cat = 'bleed_or_burn';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      const burning = hasStatus('burning');
      const arterial = hasStatus('arterial_bleeding');
      return {
        id: k,
        priority: 1,
        title: burning ? '着火警示' : '持续失血警示',
        body: burning
          ? '看上去你正在经历一场非计划内的自燃。'
          : '看上去你正在经历体液的非正常流失。',
        ruleNote: burning
          ? '规则提醒：处于【着火】状态，回合末将持续承受火焰伤害；消耗整轮动作【脱困/灭火】或翻滚可扑灭。'
          : `规则提醒：处于【${arterial ? '动脉出血' : '出血'}】状态，每回合末持续扣血；消耗标准动作【急救】即可止血并回血。`,
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'alert',
        buttons: [
          burning
            ? { label: '执行整轮动作【脱困/灭火】', danger: true, action: { kind: 'focus_action', actionId: 'escape_trap_or_fire' } }
            : { label: '立刻打开【急救】止血', danger: true, action: { kind: 'focus_action', actionId: 'first_aid' } },
          { label: '先无视温热的触感', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (hasStatus('grappled') || hasStatus('pinned')) {
    const cat = 'grappled_escape';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '被擒抱 / 压制',
        body: '看上去你正在经历一段令人窒息的近距离拥抱。',
        ruleNote: '规则提醒：【擒抱】锁死全部移动并破除隐形；消耗 1 个标准动作发起【挣脱擒抱】格斗对抗胜出即可脱身。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'twist',
        buttons: [
          { label: '立刻发起【挣脱擒抱】', accent: true, action: { kind: 'focus_action', actionId: 'escape_grapple' } },
          { label: '暂时先被按着', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (hasStatus('prone')) {
    const cat = 'prone_stand';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '俯卧状态',
        body: '看上去你正在经历与地板的过度亲密接触。',
        ruleNote: '规则提醒：【俯卧】在近战对抗中处于劣势；消耗 1 个移动动作【起身】（威胁格内起身会引发借机；半速留余可免费附带）。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'knock',
        buttons: [
          { label: '消耗移动动作【起身】', accent: true, action: { kind: 'focus_action', actionId: 'stand_up_prone' } },
          { label: '觉得地上也挺舒服的', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.jammedWeaponName) {
    const cat = 'weapon_jammed';
    const k = makeKey(`jam_${snap.jammedWeaponName}`);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '枪械卡壳',
        body: `看上去你正在经历【${snap.jammedWeaponName}】枪栓死死卡住的僵局。`,
        ruleNote: '规则提醒：卡壳武器无法射击，须耗 1 个移动动作【排障】（威胁格内引发借机），或先自由动作扔地上再拔副武。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'knock',
        buttons: [
          { label: '立刻执行【排障】', accent: true, action: { kind: 'focus_action', actionId: 'unjam_weapon' } },
          { label: '打开【拔武】切换副武器', action: { kind: 'focus_action', actionId: 'draw_weapon' } },
          { label: '不用了，我盯着枪口发会儿呆', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.emptyWeaponName) {
    const cat = 'low_ammo';
    const k = makeKey(`ammo_${snap.emptyWeaponName}`);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '弹匣归零',
        body: '看上去你正在经历扣动扳机却只听到“咔嗒”声的尴尬时刻。',
        ruleNote: `规则提醒：【${snap.emptyWeaponName}】弹药已耗尽（0 发）。可耗移动动作【换弹】（威胁格内引发借机），或自由动作扔枪后拔副武。`,
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'knock',
        buttons: [
          { label: '消耗移动动作【换弹】', accent: true, action: { kind: 'focus_action', actionId: 'reload_weapon' } },
          { label: '打开【拔武】扔枪 / 换副武', action: { kind: 'focus_action', actionId: 'draw_weapon' } },
          { label: '不用了，我打算徒手硬扛', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (
    tok.state.turn.moveUsed &&
    lim.isHalfMoveSurplusActive &&
    !tok.state.turn.halfMoveBonusUsed
  ) {
    const cat = 'half_move_surplus';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '半速留余可用',
        body: '看上去你正在经历走完半速后白捡一个动作的战术红利。',
        ruleNote: '规则提醒：本回合移动未超半速且未消耗留余，可免费附带 1 次【换弹 / 拔武 / 拾取 / 起身 / 开关门】。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'knock',
        buttons: [
          { label: '免费【换弹】', accent: true, action: { kind: 'focus_action', actionId: 'reload_weapon' } },
          { label: '免费【拔武】或【拾取】', action: { kind: 'focus_action', actionId: 'draw_weapon' } },
          { label: '不用了，浪费掉也无所谓', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.emptyHands && !isAnimal) {
    const cat = 'empty_hands';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '两手空空',
        body: '看上去你正在经历手无寸铁面对敌人的赤裸危机。',
        ruleNote: '规则提醒：当前左右手皆空，未拔出的随身武器无法在格斗/射击中选用；可耗移动动作【拔武】，或拾取脚边掉落武器。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'alert',
        buttons: [
          { label: '消耗移动动作【拔武】', accent: true, action: { kind: 'focus_action', actionId: 'draw_weapon' } },
          ...(snap.nearbyDroppedWeapon
            ? [{ label: `拾取脚边的【${snap.nearbyDroppedWeapon.name}】`, action: { kind: 'focus_action' as const, actionId: 'pickup_item' } }]
            : []),
          { label: '不用了，我今天只用拳头', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.nearbyDroppedWeapon && !isAnimal) {
    const cat = 'nearby_dropped';
    const k = makeKey(`drop_${snap.nearbyDroppedWeapon.name}`);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 1,
        title: '脚边发现掉落武器',
        body: `看上去你正在经历脚边正躺着一把无人看管的【${snap.nearbyDroppedWeapon.name}】。`,
        ruleNote: '规则提醒：距掉落武器 1 格内可耗移动动作【拾取】收入空手并继承余弹/耐久（注意：在敌方威胁格内弯腰会引发借机）。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'knock',
        buttons: [
          { label: `打开【拾取】捡起 ${snap.nearbyDroppedWeapon.name}`, accent: true, action: { kind: 'focus_action', actionId: 'pickup_item' } },
          { label: '不用了，让它继续躺在地上', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // =========================================================================
  // P2: 站位警告 / 队友救助 / 宠物指令 / 压力与回合收尾
  // =========================================================================
  if (snap.threateningCount > 0 && !tok.state.turn.standardUsed) {
    const cat = snap.holdingFirearm ? 'threat_with_gun' : 'in_threat_warn';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: snap.holdingFirearm ? '贴脸端枪风险' : '处于敌方威胁格内',
        body: snap.holdingFirearm
          ? '看上去你正在经历在敌人怀里端起枪管的危险尝试。'
          : '看上去你正在经历处于敌方触及范围内的借机风险。',
        ruleNote: snap.holdingFirearm
          ? `规则提醒：正被 ${snap.threateningCount} 名敌人近身威胁。常规远程射击/换弹会引发借机；可用【5 尺快步】安全后撤；邻接【抵近射击 (+1 奖)】在敌方威胁格内仍会触发借机（习得【抵近精通】可免）。`
          : `规则提醒：正处于 ${snap.threateningCount} 名敌方威胁格内。射击、投掷、换弹、急救、拾取或直接走开均会引发借机，可用【5 尺快步】安全脱身。`,
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'alert',
        buttons: [
          ...(snap.holdingFirearm
            ? [{ label: '使用【抵近射击 (+1 奖)】', accent: true, action: { kind: 'focus_action' as const, actionId: 'point_blank_shot' } }]
            : []),
          { label: '执行【5 尺快步】安全撤离', accent: !snap.holdingFirearm, action: { kind: 'focus_action', actionId: 'five_foot_step' } },
          { label: '不用了，我想硬吃这次借机', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.nearbyInjuredAlly && !tok.state.turn.standardUsed && !isAnimal) {
    const cat = 'ally_need_first_aid';
    const k = makeKey(`aid_${snap.nearbyInjuredAlly.id}`);
    if (!isBlocked(k, cat)) {
      const a = snap.nearbyInjuredAlly;
      return {
        id: k,
        priority: 2,
        title: '同伴急需急救',
        body: a.dying
          ? `看上去你正在经历同伴【${a.name}】在脚边慢慢变冷的瞬间。`
          : `看上去你正在经历同伴【${a.name}】正不断流血的紧急状况。`,
        ruleNote: '规则提醒：1 格内可消耗标准动作执行【急救】为其止血并拉回 1 HP（强化成功 +1d3 HP；敌方威胁格内会引发借机）。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'alert',
        buttons: [
          { label: `立刻对【${a.name}】执行急救`, danger: true, action: { kind: 'focus_action', actionId: 'first_aid' } },
          { label: '先冷静地处理眼前的敌人', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.nearbyStressedAlly && !tok.state.turn.standardUsed && !isAnimal && !isEnemy) {
    const cat = 'ally_need_psycho';
    const k = makeKey(`psy_${snap.nearbyStressedAlly.id}`);
    if (!isBlocked(k, cat)) {
      const a = snap.nearbyStressedAlly;
      return {
        id: k,
        priority: 2,
        title: '同伴压力告急',
        body: `看上去你正在经历同伴【${a.name}】在耳边即将崩溃的漫长一秒。`,
        ruleNote: '规则提醒：1 格内可消耗标准动作【精神分析 / 安抚】真掷骰为其降压并压制疯狂（解除惊惧/恐慌/困惑）。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'write',
        buttons: [
          { label: `立刻对【${a.name}】执行安抚`, accent: true, action: { kind: 'focus_action', actionId: 'psychoanalysis' } },
          { label: '捂住耳朵继续按原计划行动', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (
    !isEnemy &&
    !isAnimal &&
    !isTokenOverloaded &&
    tok.state.stress >= Math.ceil(tok.state.stressMax * 0.5) &&
    !tok.state.turn.standardUsed
  ) {
    const cat = 'stress_half_warn';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: '压力过半预警',
        body: '看上去你正在经历理智防线发出金属疲劳声响的时刻。',
        ruleNote: `规则提醒：当前压力 ${tok.state.stress}/${tok.state.stressMax}（已过半）。消耗标准动作【POW 深呼吸】可减 2d10 压力，避免满载 100% 触发疯狂发作。`,
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'write',
        buttons: [
          { label: '执行【POW 深呼吸 (-2d10 压)】', accent: true, action: { kind: 'focus_action', actionId: 'self_breathe_pow' } },
          { label: '不用了，我觉得我还能撑住', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.idleOwnedPets && snap.idleOwnedPets.length > 0 && !tok.state.turn.moveUsed) {
    const cat = 'idle_animal_pet';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: '动物伙伴待命中',
        body: `看上去你正在经历【${snap.idleOwnedPets.join('、')}】正沉默地盯着你等待口令。`,
        ruleNote: '规则提醒：消耗 1 次移动动作【宠物令】下达持续指令后，今后每轮自动刷新宠物行动槽，点左下角切换即可直接操控，无需重复耗主人动作。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'knock',
        buttons: [
          { label: '立刻打开【宠物令】下达持续指令', accent: true, action: { kind: 'focus_action', actionId: 'animal_basic_cmd' } },
          { label: '让它们自己思考一会儿狗生', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (snap.nearbyAllies > 0 && !tok.state.turn.standardUsed && snap.threateningCount > 0) {
    const cat = 'tactical_bonus_ready';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: '同伴协同红利',
        body: '看上去你正在经历一场教科书级别的以多打少。',
        ruleNote: `规则提醒：5 尺内有 ${snap.nearbyAllies} 名清醒同伴，发起【战技（绊摔/缴械/擒抱/推撞/阴招）】自动获得 +1 奖励骰且额外反应上限提升。`,
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'idle',
        buttons: [
          { label: '打开【战技】利用 +1 奖励骰', accent: true, action: { kind: 'focus_action', actionId: 'combat_maneuver' } },
          { label: '不用了，我就想平 A', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (tok.state.inDifficultTerrain) {
    const cat = 'difficult_terrain_enter';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: '困难地形提示',
        body: '看上去你正在经历每一步都像踩在湿水泥里的艰难跋涉。',
        ruleNote: '规则提醒：身处困难地形时移动标尺折半，且本回合禁用【5 尺快步】与【冲锋 / 奔跑】。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'write',
        buttons: [
          { label: '知道了，继续规划路线', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (
    tok.state.turn.standardUsed &&
    tok.state.turn.moveUsed &&
    !tok.state.turn.parisTriggeredThisTurn &&
    !tok.state.usedGoToParis &&
    !isEnemy &&
    Boolean(snap.profile?.feats.includes('go_to_paris'))
  ) {
    const cat = 'out_of_slots_paris';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: '去巴黎透支可用',
        body: '看上去你正在经历常规行动槽已彻底见底的紧迫时刻。',
        ruleNote: '规则提醒：你拥有【去巴黎】专长，可主动承受 1d10 压力换取 1 个额外标准或移动动作（下回合仅剩半速移动）。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'write',
        buttons: [
          { label: '发动【去巴黎】换 +1 标准动作', accent: true, action: { kind: 'paris', slot: 'standard' } },
          { label: '发动【去巴黎】换 +1 移动动作', action: { kind: 'paris', slot: 'move' } },
          { label: '不用了，直接准备结束回合', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  if (tok.state.turn.standardUsed && tok.state.turn.moveUsed && !isEnemy) {
    const cat = 'out_of_slots_end';
    const k = makeKey(cat);
    if (!isBlocked(k, cat)) {
      return {
        id: k,
        priority: 2,
        title: '本回合行动已耗尽',
        body: '看上去你正在经历行动槽全部见底的漫长空白。',
        ruleNote: '规则提醒：标准与移动动作均已用完；若无需执行自由动作（寻找临时武器 / 自由丢弃），可点击右侧「结束回合」交棒。',
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'idle',
        buttons: [
          { label: '打开底部动作栏（收尾 / 结束回合）', accent: true, action: { kind: 'open_hud' } },
          { label: '知道了，我自己点结束', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  return null;
}

/** 战报提示：大成功 / 大失败 / 单位倒地 / 掩体破损（P3） */
export function evaluateRollQuip(
  entry: CombatLogEntry | null,
  _agentId: ClippyAgentId,
  seenLogIds: ReadonlySet<string>,
  mutedTips: ReadonlySet<string> = new Set()
): ClippyBubbleMessage | null {
  if (!entry || seenLogIds.has(entry.id)) return null;
  const seed = entry.ts;

  if (entry.roll?.level === 'fumble' && !mutedTips.has('roll_fumble')) {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: `大失败 (${String(entry.roll.total).padStart(2, '0')})`,
      body: pickLine(COMMON_FUMBLE_LINES, seed),
      ruleNote: `规则提醒：出目 ${String(entry.roll.total).padStart(2, '0')} 触发大失败；若为枪械射击请检查是否卡壳（须耗移动动作排障）。`,
      questionLine: '需要帮助吗？',
      tipCategory: 'roll_fumble',
      pose: 'twist',
      buttons: [
        { label: '查阅补救与排障规则', action: { kind: 'open_dict' } },
        { label: '不用了，我想独自承受这一切', action: { kind: 'dismiss' } },
      ],
    };
  }

  if (entry.roll?.level === 'critical' && !mutedTips.has('roll_critical')) {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: '大成功 (01)',
      body: pickLine(COMMON_CRIT_LINES, seed),
      ruleNote: '规则提醒：出目 01 大成功！贯穿武器可按规则结算极难/满额贯穿伤害；缴械大成功触发双手同缴或击飞 2 格。',
      questionLine: '需要帮助吗？',
      tipCategory: 'roll_critical',
      pose: 'celebrate',
      buttons: [
        { label: '收下这份好运', accent: true, action: { kind: 'dismiss' } },
      ],
    };
  }

  if (
    !mutedTips.has('log_unit_down') &&
    entry.kind === 'damage' &&
    entry.detail &&
    (entry.detail.includes('剩余 0/') || entry.detail.includes('倒地') || entry.detail.includes('濒死'))
  ) {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: '单位生命值归零',
      body: pickLine(COMMON_DOWN_LINES, seed),
      ruleNote: '规则提醒：我方 0 HP 单位须完成 CON 濒死检定，邻格同伴可用标准动作【急救】稳伤拉回 1 HP；敌方归零直接阵亡。',
      questionLine: '需要帮助吗？',
      tipCategory: 'log_unit_down',
      pose: 'alert',
      buttons: [
        { label: '查阅急救与濒死规则', action: { kind: 'open_dict' } },
        { label: '知道了，继续推进战局', action: { kind: 'dismiss' } },
      ],
    };
  }

  if (
    !mutedTips.has('log_cover_break') &&
    entry.detail &&
    (entry.detail.includes('[破洞]') ||
      entry.detail.includes('[破损') ||
      entry.detail.includes('[已摧毁]'))
  ) {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: '掩体 / 物件损毁',
      body: '看上去你正在经历脚边的掩体逐渐化为木屑的过程。',
      ruleNote: '规则提醒：场景门或掩体已破损/摧毁，其提供的掩蔽等级、视线阻挡与困难地形状态已自动更新。',
      questionLine: '需要帮助吗？',
      tipCategory: 'log_cover_break',
      pose: 'alert',
      buttons: [
        { label: '知道了，重新找掩体', action: { kind: 'dismiss' } },
      ],
    };
  }

  return null;
}
