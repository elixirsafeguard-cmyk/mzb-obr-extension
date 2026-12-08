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

export type ClippyGuideId =
  | 'dying_and_first_aid'
  | 'stress_and_madness'
  | 'fumble_and_jam'
  | 'red_circle_and_aggro'
  | 'reactions_and_flat_footed'
  | 'cover_and_concealment'
  | 'movement_and_aoo'
  | 'maneuvers_and_grapple'
  | 'ready_and_delay'
  | 'damocles_and_psych_feats';

export interface ClippyDeepGuide {
  id: ClippyGuideId;
  title: string;
  summary: string;
  mechanics: string;
  tips: string;
  followActionId?: string;
  followLabel?: string;
  relatedIds: ClippyGuideId[];
}

export const CLIPPY_DEEP_GUIDES: Record<ClippyGuideId, ClippyDeepGuide> = {
  dying_and_first_aid: {
    id: 'dying_and_first_aid',
    title: '濒死、重伤与急救拉起全解',
    summary: 'HP 归零立即挂【濒死】+【瘫痪】，标准与移动二选一、禁整轮与额外反应；单次实扣 ≥ 最大 HP 一半自动过 CON 重伤检定。',
    mechanics:
      '① 重伤：单次实扣 ≥ maxHp/2 自动掷 CON（【硬汉体格】+1 奖），失败立即附加【俯卧】+【出血】（每回合末无甲 -1 HP）。\n② 濒死崩裂：0 HP 时强做标准动作会无甲 -1 HP 并立刻触发递增难度 CON 濒死检定（常规→困难→极难，【拒绝死亡】可免崩裂，【GigaChad】每战可重投 1 次失败濒死检定）。\n③ 急救：标准动作（默认引发借机，【强化急救】免借机），成功止血并恢复 1 HP（大成功或【强化急救】改 1d3），同时解除【濒死】与【瘫痪】；单人每战限拉起 1 次（【强化急救】2 次），累计濒死检定次数保留不清零。',
    tips: '急救大失败会无甲加重 1 点伤势；若目标已在 0 HP，会立刻触发一次濒死检定。优先清理敌方威胁或使用【贴身掩护】后再贴身施救。',
    followActionId: 'first_aid',
    followLabel: '前往执行【急救】',
    relatedIds: ['stress_and_madness', 'reactions_and_flat_footed'],
  },
  stress_and_madness: {
    id: 'stress_and_madness',
    title: '压力槽、50% 重伤与 100% 疯狂过载',
    summary: '压力上限等于开战后当前 SAN。50% 越线指派生理重伤，100% 过载抽疯狂异化并触发强制行为约束。',
    mechanics:
      '① 50% 临界：首次 ≥ floor(stressMax/2) 指派 1 项生理重伤（耳聋/目眩/反胃/力竭；【钢铁神经】可自选而非随机）。\n② 100% 过载：抽取 d100 疯狂异化（15 种行为约束；【固定疯狂】直通预设并解锁专属 +1 奖骰）。\n③ 减压手段：标准动作【POW 深呼吸】(-2d10，每战 1 次；【猎杀】改移动动作 -3d10)、【精神分析/安抚】解迷魂/困惑/恐慌并减压（【战地安抚】多减 1d6）、【幽你一默】30 尺内同伴 -1d8 压、自由动作【自残】(1d3 无甲伤) 立即解迷魂/困惑并压制疯狂 1 轮。',
    tips: '战后 SAN 结算看本战压力峰值：全程 <50% 失 0 SAN，≥50% 失 1d3，≥100% 失 1d6。尽早稳住压力线比硬扛更划算。',
    followActionId: 'psychoanalysis',
    followLabel: '前往执行【精神分析/安抚】',
    relatedIds: ['damocles_and_psych_feats', 'red_circle_and_aggro'],
  },
  fumble_and_jam: {
    id: 'fumble_and_jam',
    title: '大失败补救、卡壳排障与孤注一掷',
    summary: '技能 <50 时 96-100 为大失败，≥50 时仅 100 为大失败；枪械达到故障值即卡壳，须耗移动动作排障。',
    mechanics:
      '① 卡壳排障：触发枪械故障值后该武器锁定，需耗移动动作【排障】恢复（在敌方威胁格内会触发借机）。\n② 孤注一掷：心理专长自由动作（每战 1 次，可跨回合）：承受 +2d6 压力并立刻进入【措手不及】，强行重投刚掷出的检定。\n③ 拔备用枪/切近战：习得【快手拔枪】可用自由动作拔出副手或隐藏手枪应急，避免在威胁格内硬排障吃借机。',
    tips: '范围闪避大失败会直接倒地挂【俯卧】；急救大失败会反扣目标 1 HP，切勿在 0 HP 无退路时盲目低技能强拉。',
    followActionId: 'unjam_weapon',
    followLabel: '前往执行【排障】',
    relatedIds: ['reactions_and_flat_footed', 'damocles_and_psych_feats'],
  },
  red_circle_and_aggro: {
    id: 'red_circle_and_aggro',
    title: '红圈锁定、POW 现实检定与怪物仇恨窗',
    summary: '精英/首领怪回合初按仇恨时间窗研判目标并附加红圈；被锁者须过 POW 现实检定，否则陷入红圈措手不及。',
    mechanics:
      '① 仇恨窗口：怪物回合开始生成研判窗口后再推进游标，确保怪物回合内吃到的反击、借机与迎击伤害完整计入下轮仇恨。\n② POW 现实检定：5 尺内有清醒同伴且有【稳住阵脚】时 +1 奖骰；成功降低压力骰（精英 1d6/3d6，首领 2d8/3d10），大成功 01 免压且免孤身闪避惩骰，大失败吃满额压力。\n③ 强扯红圈：队友可用标准动作对锁定怪发动【强扯红圈锁定】，把红圈和仇恨从脆皮队友身上拉走。',
    tips: '拥有【装死脱仇】可自由动作卧倒并写入脱仇事件降低焦点；【钢铁意志】孤立通过现实检定可免下轮孤身闪避惩骰。',
    followActionId: 'steal_red_circle',
    followLabel: '前往执行【强扯红圈锁定】',
    relatedIds: ['stress_and_madness', 'reactions_and_flat_footed'],
  },
  reactions_and_flat_footed: {
    id: 'reactions_and_flat_footed',
    title: '反应槽、额外反应与措手不及锁死',
    summary: '每轮默认 1 次基础反应（0 惩）+ 额外反应（第 1 次 +1 惩，第 2 次起 +2 惩）；任意反应失败立即锁死进入【措手不及】。',
    mechanics:
      '① 额外反应上限 = 1 + 5 尺内清醒人类同伴数（动物固定 1；孤立且有【近身周旋】为 2；濒死/瘫痪/亢奋 3 轮起降为 0）。\n② 措手不及来源：突袭未察觉、反应失败或耗尽、红圈现实检定失败、被虚招欺骗、无助/压制/畏缩/晕眩/爆了、以及无【关节擒拿】时发动擒抱/压制。\n③ 反应动作包括：闪避、近战反击、借机攻击，以及【贴身掩护】【挺身代受】【警戒快射】【贴身而上】【截停】【以伤换伤】等专长反应。',
    tips: '【Retaliate!】让你在闪避打出极难或大成功时免费附带一次近战反击，不额外消耗反应槽。',
    relatedIds: ['maneuvers_and_grapple', 'movement_and_aoo'],
  },
  cover_and_concealment: {
    id: 'cover_and_concealment',
    title: '掩蔽等级、跳弹压制与隐蔽失手率',
    summary: '掩蔽加惩罚骰或禁选单体，隐蔽（昏暗/黑暗/隐形）触发独立 d100 失手率检定，二者相互独立。',
    mechanics:
      '① 掩蔽：软掩蔽/射入近战 +1 惩（【交叉火力】免 1 惩）；普通掩蔽 +1 惩（【精准狙击】配合弱点看破可免）；强化掩蔽 +2 惩；全掩蔽(4/4阻断)默认禁直选单体。\n② 跳弹压制：【跳弹压制】允许借硬质墙面折射迫使全掩蔽目标暴露（解除禁选），并对软/普通/强化掩蔽减轻 1 级惩骰。\n③ 隐蔽：昏暗 20% 失手、黑暗/隐形 50% 失手（【盲斗】失手可重投取高值；点亮手电/打火机可照破光锥内黑暗）。',
    tips: '范围闪避时，普通掩蔽成功半伤/失败全伤，强化掩蔽成功直接免伤/失败半伤。',
    followActionId: 'ranged_shot',
    followLabel: '前往执行【远程射击】',
    relatedIds: ['movement_and_aoo', 'ready_and_delay'],
  },
  movement_and_aoo: {
    id: 'movement_and_aoo',
    title: '移动标尺、半速留余与借机攻击 (AoO)',
    summary: '半速内移动触发【半速留余】免费附带 1 次非距离移动动作；离开敌方威胁格或在其内执行高危动作会引发借机。',
    mechanics:
      '① 标尺增益：【轻装】（0 护甲）全速 +1 格；【红泪】（HP ≤ 1/3）全速/半速均 +1 格；【协同推进】（5 尺内有清醒人类同伴）全速 +1 格。\n② 多重减速：困难地形、纠缠、力竭、濒死、目盲、起身、去巴黎次轮、携行队友叠加 ≥2 项时，全轮仅能执行整轮【最小移动挪 1 格】。\n③ 免借机手段：【5 尺快步】（与距离移动互斥，俯卧/受压制/困难地形禁用，【翻越跑酷】豁免困难地形）、【撤离路线】贴同伴离开免借机、【换位掩护】与 5 尺同伴互换坐标免借机。',
    tips: '远程射击、抵近射击（无【抵近精通】）、换弹（无【快速装填】）、急救（无【强化急救】）、绊摔/缴械（无【绊摔缴械】）在敌方威胁格内均会引发借机。',
    followActionId: 'move_distance',
    followLabel: '开启移动测距工具',
    relatedIds: ['maneuvers_and_grapple', 'reactions_and_flat_footed'],
  },
  maneuvers_and_grapple: {
    id: 'maneuvers_and_grapple',
    title: '战技（推/绊/缴/擒/压/阴/虚）全解',
    summary: '所有战技对邻接有清醒同伴的目标自动 +1 奖励骰，控制状态直接由系统结算落盘。',
    mechanics:
      '① 绊摔/缴械：默认引发借机，【绊摔缴械】免借机且 +1 奖；缴械大成功触发双手同缴或击飞 2 格落地。\n② 擒抱/压制：一阶段【擒抱】锁死移动并破隐，二阶段【压制】附加【无助】；常规发动会令自身陷入措手不及，【关节擒拿】+1 奖且免自身措手不及。\n③ 阴招/虚招：阴招施加目眩/目盲/耳聋等异常（【阴招老手】延长至 2 轮）；虚招令目标陷入措手不及（【欺诈虚招】改为移动动作）。\n④ 恐吓阶梯：常规成功挂【战栗】，极难/大成功挂【惊惧】；对已【惊惧】目标再打出极难/大成功将升级为【恐慌】（禁止主动进攻）。',
    tips: '对抗推撞/击退时，【硬汉体格】可为守方提供 +1 奖励骰。',
    followActionId: 'combat_maneuver',
    followLabel: '前往执行【战技】',
    relatedIds: ['reactions_and_flat_footed', 'movement_and_aoo'],
  },
  ready_and_delay: {
    id: 'ready_and_delay',
    title: '准备动作插队、枪反与先攻块切手',
    summary: '准备动作允许你设定触发条件，在敌人行动瞬间永久提前先攻顺位插队执行单个标准/移动动作。',
    mechanics:
      '① 枪反（【枪反】专长）：持已上膛单手枪/霰弹准备拦截，触发窗内命中即无伤强行打断目标并挂【晕眩】1 轮。\n② 迎击冲锋：敌人直线冲锋进入触及范围时自动弹窗迎击，命中即强制刹车取消本次冲锋攻击。\n③ 先攻块切手：先攻条上连续相邻的同阵营 PC 构成区块，可在未行动前自由换手抢先行动，不改变总行动次数。',
    tips: '在准备触发窗内直接完成射击/对抗结算后，系统会自动交回回合给原行动者，无需手动再点结束回合。',
    followActionId: 'ready_action',
    followLabel: '声明【准备动作】',
    relatedIds: ['cover_and_concealment', 'movement_and_aoo'],
  },
  damocles_and_psych_feats: {
    id: 'damocles_and_psych_feats',
    title: '心理专长：达摩克里斯、去巴黎与自残',
    summary: '高风险高回报的心理底牌：每战或每模组限次，状态变更全部自动写回棋子与房间名册。',
    mechanics:
      '① 达摩克里斯：自由动作开启进入【已武装】，此后承受任意实质 HP 伤害（含对抗/反击/双枪/持续伤/自残）即自动激活；激活后每回合末自动掷不可改判 d100，01-05 直接落剑 HP 归零濒死并触发困难 CON 检定，随后本模组永久失效。\n② 去巴黎：自由动作 +1d10 压力立即获 1 个额外标准或移动动作，代价是下回合失去标准动作且移速折半。\n③ 自残：自由动作自损 1d3 无甲 HP，立即解除【迷魂】与【困惑】并压制疯狂行为 1 轮（0 HP 濒死不可用）。',
    tips: '触发达摩克里斯后务必关注每回合末落剑风险，并尽量留好队友急救或【GigaChad】保命。',
    relatedIds: ['stress_and_madness', 'dying_and_first_aid'],
  },
};

export type ClippyButtonAction =
  | { kind: 'open_pending' }
  | { kind: 'open_hud' }
  | { kind: 'focus_action'; actionId: string }
  | { kind: 'paris'; slot: 'standard' | 'move' }
  | { kind: 'open_dict' }
  | { kind: 'open_guide'; guideId: ClippyGuideId }
  | { kind: 'show_detail'; title: string; body: string; followActionId?: string; followLabel?: string; guideId?: ClippyGuideId }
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
  guideId?: ClippyGuideId;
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
  /** 标记由用户主动点开的规则目录/深度讲解，防止被常规自动冒泡顶回初始窗口 */
  userInitiated?: boolean;
}

/**
 * 气泡覆盖仲裁规则：
 * - 用户正在阅读主动打开的规则讲解或目录（userInitiated === true）时，
 *   除最高危 P0 强制结算（priority === 0）或用户新的主动点击外，禁止被自动冒泡顶掉；
 * - 常规自动气泡间按优先级高覆盖低（数值越小优先级越高），同优先级允许新事件刷新。
 */
export function shouldIncomingBubbleReplace(
  prev: ClippyBubbleMessage | null,
  next: ClippyBubbleMessage
): boolean {
  if (!prev) return true;
  if (next.userInitiated) return true;
  if (prev.userInitiated) {
    return next.priority === 0;
  }
  return next.priority <= prev.priority;
}

/** 根据专题 ID 构建深度规则讲解气泡（附带关联专题继续深挖，而非直接跳回初始目录） */
export function buildGuideBubbleMessage(
  guideId: ClippyGuideId,
  agentId: ClippyAgentId = 'clippy'
): ClippyBubbleMessage {
  const guide = CLIPPY_DEEP_GUIDES[guideId];
  const meta = CLIPPY_AGENTS[agentId] ?? CLIPPY_AGENTS.clippy;
  const buttons: ClippyBubbleButton[] = [];
  if (guide.followActionId) {
    buttons.push({
      label: guide.followLabel || '前往执行对应动作',
      accent: true,
      action: { kind: 'focus_action', actionId: guide.followActionId },
    });
  }
  for (const relId of guide.relatedIds.slice(0, 2)) {
    const rel = CLIPPY_DEEP_GUIDES[relId];
    if (rel) {
      buttons.push({
        label: `深入关联：${rel.title}`,
        action: { kind: 'open_guide', guideId: rel.id },
      });
    }
  }
  buttons.push({ label: '返回规则速查目录', action: { kind: 'open_dict' } });
  buttons.push({ label: '关闭帮助气泡', action: { kind: 'dismiss' } });

  return {
    id: `guide:${guide.id}:${Date.now()}`,
    priority: 1,
    title: `${meta.name} · ${guide.title}`,
    body: guide.summary,
    ruleNote: `${guide.mechanics}\n\n💡 实战要点：${guide.tips}`,
    questionLine: '要继续深入关联规则，还是直接执行动作？',
    pose: 'write',
    buttons,
    userInitiated: true,
  };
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
        question: '濒死、重伤与急救拉起怎么算？',
        answer: CLIPPY_DEEP_GUIDES.dying_and_first_aid.summary,
        guideId: 'dying_and_first_aid',
      },
      {
        question: '压力槽、50% 重伤与 100% 疯狂过载',
        answer: CLIPPY_DEEP_GUIDES.stress_and_madness.summary,
        guideId: 'stress_and_madness',
      },
      {
        question: '掩蔽、跳弹压制与隐蔽失手怎么判？',
        answer: CLIPPY_DEEP_GUIDES.cover_and_concealment.summary,
        guideId: 'cover_and_concealment',
      },
      {
        question: '移动标尺、半速留余与借机攻击 (AoO)',
        answer: CLIPPY_DEEP_GUIDES.movement_and_aoo.summary,
        guideId: 'movement_and_aoo',
      },
      {
        question: '战技（推/绊/缴/擒/压/阴/虚）与专长免惩',
        answer: CLIPPY_DEEP_GUIDES.maneuvers_and_grapple.summary,
        guideId: 'maneuvers_and_grapple',
      },
      {
        question: '准备动作插队、枪反与先攻块切手',
        answer: CLIPPY_DEEP_GUIDES.ready_and_delay.summary,
        guideId: 'ready_and_delay',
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

  if (items.length < 6) {
    items.push(
      {
        question: '濒死、重伤与急救拉起怎么算？',
        answer: CLIPPY_DEEP_GUIDES.dying_and_first_aid.summary,
        actionId: 'first_aid',
        actionLabel: '打开急救面板',
        guideId: 'dying_and_first_aid',
      },
      {
        question: '掩蔽、跳弹压制与隐蔽失手怎么判？',
        answer: CLIPPY_DEEP_GUIDES.cover_and_concealment.summary,
        actionId: 'ranged_shot',
        actionLabel: '打开射击面板',
        guideId: 'cover_and_concealment',
      },
      {
        question: '战技（推/绊/缴/擒/压/阴/虚）与专长免惩',
        answer: CLIPPY_DEEP_GUIDES.maneuvers_and_grapple.summary,
        actionId: 'combat_maneuver',
        actionLabel: '打开战技面板',
        guideId: 'maneuvers_and_grapple',
      },
      {
        question: '反应槽、额外反应与措手不及锁死规则',
        answer: CLIPPY_DEEP_GUIDES.reactions_and_flat_footed.summary,
        guideId: 'reactions_and_flat_footed',
      },
      {
        question: '准备动作插队、枪反与先攻块切手',
        answer: CLIPPY_DEEP_GUIDES.ready_and_delay.summary,
        actionId: 'ready_action',
        actionLabel: '声明准备动作',
        guideId: 'ready_and_delay',
      }
    );
  }

  return items.slice(0, 6);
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
          { label: '深入阅读：减压与疯狂规则', action: { kind: 'open_guide', guideId: 'stress_and_madness' } },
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
          { label: '深入阅读：急救与濒死规则', accent: true, action: { kind: 'open_guide', guideId: 'dying_and_first_aid' } },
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
      const hasParkourVault = Boolean(snap.profile?.feats.includes('parkour_vault'));
      const canFiveFoot =
        !hasStatus('prone') &&
        !tok.state.turn.fiveFootStepUsed &&
        tok.state.turn.distanceMoved <= 0 &&
        !(tok.state.inDifficultTerrain && !hasParkourVault) &&
        !hasStatus('suppressed') &&
        !lim.isMultipleSlowdown;
      const stepRuleText = canFiveFoot
        ? '可用【5 尺快步】安全脱身'
        : '当前因困难地形/俯卧/受压制禁用【5 尺快步】，可考虑近战反制、战技推开/绊摔或由队友【换位掩护】';
      return {
        id: k,
        priority: 2,
        title: snap.holdingFirearm ? '贴脸端枪风险' : '处于敌方威胁格内',
        body: snap.holdingFirearm
          ? '看上去你正在经历在敌人怀里端起枪管的危险尝试。'
          : '看上去你正在经历处于敌方触及范围内的借机风险。',
        ruleNote: snap.holdingFirearm
          ? `规则提醒：正被 ${snap.threateningCount} 名敌人近身威胁。常规远程射击/换弹会引发借机；${stepRuleText}；邻接【抵近射击 (+1 奖)】在敌方威胁格内仍会触发借机（习得【抵近精通】可免）。`
          : `规则提醒：正处于 ${snap.threateningCount} 名敌方威胁格内。射击、投掷、换弹、急救、拾取或直接走开均会引发借机；${stepRuleText}。`,
        questionLine: '需要帮助吗？',
        tipCategory: cat,
        pose: 'alert',
        buttons: [
          ...(snap.holdingFirearm
            ? [{ label: '使用【抵近射击 (+1 奖)】', accent: true, action: { kind: 'focus_action' as const, actionId: 'point_blank_shot' } }]
            : []),
          ...(canFiveFoot
            ? [{ label: '执行【5 尺快步】安全撤离', accent: !snap.holdingFirearm, action: { kind: 'focus_action' as const, actionId: 'five_foot_step' } }]
            : [{ label: '打开【战技】尝试推开 / 绊摔', accent: !snap.holdingFirearm, action: { kind: 'focus_action' as const, actionId: 'combat_maneuver' } }]),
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
      const hasParkour = Boolean(snap.profile?.feats.includes('parkour_vault'));
      return {
        id: k,
        priority: 2,
        title: hasParkour ? '困难地形（翻越跑酷生效）' : '困难地形提示',
        body: hasParkour
          ? '看上去你正在经历轻松跃过复杂障碍的跑酷时刻。'
          : '看上去你正在经历每一步都像踩在湿水泥里的艰难跋涉。',
        ruleNote: hasParkour
          ? '规则提醒：已习得【翻越跑酷】，虽仍受困难地形半速标尺影响，但【5 尺快步】与【冲锋】均不受禁用限制，跨越单格障碍不额外耗步。'
          : '规则提醒：身处困难地形时移动标尺折半，且本回合禁用【5 尺快步】与【冲锋 / 奔跑】。',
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
        { label: '深入阅读：补救与排障规则', action: { kind: 'open_guide', guideId: 'fumble_and_jam' } },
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
        { label: '深入阅读：急救与濒死规则', action: { kind: 'open_guide', guideId: 'dying_and_first_aid' } },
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
