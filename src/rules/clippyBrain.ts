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
  '您想要执行什么操作？',
  '您似乎正在进行一场战斗。需要帮助吗？',
];

const COMMON_SPECTATE_LINES = [
  '当前不是您的操作回合。您可以点击我查阅规则，或右键隐藏助手。',
  '正在等待其他单位完成当前回合。',
];

const COMMON_FUMBLE_LINES = [
  '刚才的检定结果为【大失败】。此操作无法撤销。',
  '您似乎掷出了一个大失败。需要查阅补救说明吗？',
];

const COMMON_CRIT_LINES = [
  '刚才的检定结果为【大成功 (01)】。',
  '操作已完成（出目 01，大成功）。',
];

const COMMON_DOWN_LINES = [
  '场景中有一名单位生命值已归零。需要查阅【急救】说明吗？',
  '检测到单位倒地。您可以按规则执行急救或继续当前回合。',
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
  isKP: boolean;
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
}

/** 根据当前角色状态动态生成左键帮助主题 */
export function buildContextDictionary(snap: ClippyContextSnapshot): ClippyDictItem[] {
  const items: ClippyDictItem[] = [];
  const tok = snap.token;
  const prof = snap.profile;
  const lim = snap.limits;

  if (!tok) {
    return [
      {
        question: '如何开始使用战斗轮扩展？',
        answer:
          '玩家请在侧栏「档案」页点击【绑定为我的棋子】认领角色；KP 在「先攻」页开始战斗轮后，底部动作栏与受击反应窗将自动同步。',
      },
      {
        question: '哪些攻击会自动弹出反应对抗窗口？',
        answer:
          '近战攻击（格斗、冲锋、致命一击）、投掷与战技对抗会自动向防守方与 KP 弹出对抗窗口；枪械与霰弹枪不触发反应窗口，直接结算。',
      },
      {
        question: '战术移动经过红圈时会发生什么？',
        answer:
          '离开敌方威胁格时，棋子将自动停在第一个红圈处并弹出借机确认窗口；若未被绊摔、擒抱或打断，可继续完成剩余移动。',
      },
    ];
  }

  const hasStatus = (id: string) => tok.state.statuses.some((s) => s.id === id);

  if (hasStatus('grappled') || hasStatus('pinned')) {
    items.push({
      question: '如何解除【擒抱 / 压制】状态？',
      answer:
        '擒抱会锁定移动并破除隐形。请消耗 1 个标准动作发起【战技 · 挣脱擒抱】进行格斗对抗（同级平局比技能值高者胜），成功即可解除。',
      actionId: 'combat_maneuver',
      actionLabel: '打开战技(挣脱擒抱)',
    });
  }

  if (hasStatus('prone')) {
    items.push({
      question: '如何在【俯卧】状态下起身？',
      answer:
        '消耗 1 个移动动作执行【起身】即可清除俯卧（本回合触发半速留余时可免费附带）。在敌方威胁格内起身将引发借机攻击。',
      actionId: 'stand_up',
      actionLabel: '执行起身',
    });
  }

  if (hasStatus('bleeding') || hasStatus('arterial_bleeding') || tok.state.hp <= 0) {
    items.push({
      question: '如何处理流血或 0 HP 濒死状态？',
      answer:
        '消耗标准动作执行【急救】可止血并回复 1 HP（强化成功 +1d3 HP）。0 HP 状态下执行标准动作会触发伤口崩裂（无甲 -1 HP 并立即进行 CON 濒死检定）。',
      actionId: 'first_aid',
      actionLabel: '打开急救',
    });
  }

  if (tok.state.stress >= Math.ceil(tok.state.stressMax * 0.5) || tok.state.anomalyId) {
    items.push({
      question: '如何降低压力或压制压力异化？',
      answer:
        '常规降压可使用【POW 深呼吸】或由同伴执行【精神分析 / 安抚】。若已进入异化或迷魂状态，可执行自由动作【自残 (1d3 HP)】压制异化 1 轮。',
      actionId: 'psychoanalysis',
      actionLabel: '打开安抚/减压',
    });
  }

  if (tok.state.inDifficultTerrain) {
    items.push({
      question: '困难地形有哪些限制？',
      answer:
        '移动标尺自动折半，且本回合无法使用【5 尺快步】。若同时叠加其他减速形成多重减速，整轮仅可移动 1 格。',
    });
  }

  const hasThrownWeapon = Object.values(tok.state.weaponStates ?? {}).some((ws) =>
    Boolean((ws as Record<string, unknown> | undefined)?.thrown)
  );
  if (hasThrownWeapon) {
    items.push({
      question: '如何取回已掷出的武器？',
      answer:
        '移动至武器落点附近后，点击移动动作中的【拾取物品】，即可取回标记为 [已掷出] 的随身武器。',
      actionId: 'pickup_item',
      actionLabel: '打开拾取物品',
    });
  }

  if (lim) {
    const stdTxt = tok.state.turn.standardUsed ? '已用' : '可用';
    const movTxt = tok.state.turn.moveUsed
      ? lim.isHalfMoveSurplusActive && !tok.state.turn.halfMoveBonusUsed
        ? '已用（含 1 次未使用的半速留余）'
        : '已用'
      : `可用（剩余 ${lim.remaininKPoveGrids} 格）`;
    const reactTxt = tok.state.turn.flatFooted.reactionExhausted
      ? '已锁定（措手不及）'
      : `可用（连反惩骰 +${lim.nextReactionPenaltyDice}）`;
    items.push({
      question: '查看本回合剩余可用动作',
      answer: `单位【${prof?.name ?? tok.name}】：标准动作 ${stdTxt}｜移动动作 ${movTxt}｜反应动作 ${reactTxt}。${
        snap.nearbyAllies > 0 ? ' 附近存在清醒同伴（战技 +1 奖励骰）。' : ''
      }${snap.threateningCount > 0 ? ` 当前处于 ${snap.threateningCount} 名敌方威胁格内。` : ''}`,
    });
  }

  return items.slice(0, 5);
}

/** 自动扫描当前状态，按 P0 -> P1 -> P2 优先级返回帮助提示 */
export function evaluateAutoTrigger(
  snap: ClippyContextSnapshot,
  shownKeys: ReadonlySet<string>
): ClippyBubbleMessage | null {
  const roundTag = snap.combat.active ? `r${snap.combat.round}` : 'r0';
  const tokId = snap.token?.id ?? 'none';
  const makeKey = (tag: string) => `${roundTag}:${tokId}:${tag}`;

  const isTokenOverloaded = Boolean(
    snap.token &&
      (snap.token.state.anomalyId || snap.token.state.stress >= snap.token.state.stressMax)
  );

  // P0: 待处理强制结算（红圈 / 50%战损 / 100%异化 / 濒死检定）
  if (snap.pendingPrompt) {
    const p = snap.pendingPrompt;
    const pKey = `p0:${p.type}:${p.targetTokenId}`;
    if (!shownKeys.has(pKey)) {
      if (p.type === 'PROMPT_DYING_CHECK') {
        return {
          id: pKey,
          priority: 0,
          title: '濒死检定提示',
          body: `您似乎已进入濒死状态（原因：${p.reason}）。继续操作前，请先完成【CON 濒死检定】。`,
          pose: 'knock',
          buttons: [
            { label: '打开濒死检定', danger: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_RED_CIRCLE') {
        return {
          id: pKey,
          priority: 0,
          title: '红圈现实检定提示',
          body: '目标已附加红圈标记。请立即执行【POW 现实检定】，检定失败将锁定反应动作。',
          pose: 'knock',
          buttons: [
            { label: '打开现实检定', danger: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_THRESHOLD_50') {
        return {
          id: pKey,
          priority: 0,
          title: '50% 压力阈值提示',
          body: '当前压力值已达到 50%。请选择 1 项生理战损以继续。',
          pose: 'twist',
          buttons: [
            { label: '选择生理战损', accent: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_OVERLOAD_100') {
        return {
          id: pKey,
          priority: 0,
          title: snap.bonziHijackEnabled ? 'Bonzi · 100% 压力异化' : '100% 压力异化提示',
          body: snap.bonziHijackEnabled
            ? '压力值已达到 100%，当前助手组件已被 Bonzi 接管。请先完成压力异化结算。'
            : '当前压力值已达到上限（100%）。请立即完成压力异化结算。',
          pose: 'twist',
          hijackedByBonzi: snap.bonziHijackEnabled,
          buttons: [
            { label: '结算压力异化', danger: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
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

  // P1: 100% 异化状态（含 Bonzi 接管提示）
  if (isTokenOverloaded) {
    const k = makeKey('stress_overload_rescue');
    if (!shownKeys.has(k)) {
      const hijack = snap.bonziHijackEnabled;
      return {
        id: k,
        priority: 1,
        title: hijack ? 'Bonzi · 会话已接管' : '压力异化状态',
        body: hijack
          ? '当前会话已由 Bonzi 接管（100% 压力异化）。执行自由动作【自残 (1d3 HP)】可压制异化 1 轮。'
          : '您似乎正处于压力异化状态。执行自由动作【自残 (1d3 HP)】可压制异化 1 轮。',
        pose: 'twist',
        hijackedByBonzi: hijack,
        buttons: [
          { label: '打开动作栏', accent: true, action: { kind: 'open_hud' } },
          { label: '取消', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P1: 0 HP 濒死提醒（仅非敌方）
  if (tok.state.hp <= 0 && tok.state.faction !== 'enemy') {
    const k = makeKey('dying_rupture_warn');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 1,
        title: '0 HP 伤口崩裂警告',
        body: '您似乎打算在 0 HP 状态下继续行动。执行标准动作将触发伤口崩裂（无甲 -1 HP 并立即进行 CON 濒死检定）。',
        pose: 'alert',
        buttons: [
          { label: '查阅急救说明', accent: true, action: { kind: 'open_dict' } },
          { label: '确定', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P1: 半速留余已亮绿灯尚未用掉
  if (
    tok.state.turn.moveUsed &&
    lim.isHalfMoveSurplusActive &&
    !tok.state.turn.halfMoveBonusUsed
  ) {
    const k = makeKey('half_move_surplus');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 1,
        title: '半速留余可用',
        body: '您似乎尚有未使用的【半速留余】。本回合可免费附带 1 次非距离移动动作（换弹、拾取、拔武或起身）。',
        pose: 'knock',
        buttons: [
          { label: '装填弹药', accent: true, action: { kind: 'focus_action', actionId: 'reload_weapon' } },
          { label: '拾取物品', action: { kind: 'focus_action', actionId: 'pickup_item' } },
          { label: '忽略', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P2: 行动槽耗尽，且拥有【去巴黎】专长未使用时提示
  if (
    tok.state.turn.standardUsed &&
    tok.state.turn.moveUsed &&
    !tok.state.turn.parisTriggeredThisTurn &&
    !tok.state.usedGoToParis &&
    tok.state.faction !== 'enemy' &&
    Boolean(snap.profile?.feats.includes('go_to_paris'))
  ) {
    const k = makeKey('out_of_slots_paris');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 2,
        title: '常规行动槽已用尽',
        body: '本回合标准与移动动作已全部用尽。是否消耗 1d10 压力启用【去巴黎】获取 1 个额外槽位？（下回合移动速度减半）',
        pose: 'write',
        buttons: [
          { label: '去巴黎 (+1标准)', accent: true, action: { kind: 'paris', slot: 'standard' } },
          { label: '去巴黎 (+1移动)', action: { kind: 'paris', slot: 'move' } },
          { label: '取消', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P2: 踩入困难地形
  if (tok.state.inDifficultTerrain) {
    const k = makeKey('difficult_terrain_enter');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 2,
        title: '困难地形提示',
        body: '您似乎位于困难地形中。移动标尺已自动折半，且本回合无法使用【5 尺快步】。',
        pose: 'write',
        buttons: [{ label: '确定', action: { kind: 'dismiss' } }],
      };
    }
  }

  // P2: 站在敌方威胁格内提醒借机
  if (snap.threateningCount > 0 && !tok.state.turn.standardUsed) {
    const k = makeKey('in_threat_warn');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 2,
        title: '威胁范围提示',
        body: `您当前处于 ${snap.threateningCount} 名敌方单位的威胁范围内。射击、投掷、换弹、急救或直接离开将引发借机攻击。`,
        pose: 'alert',
        buttons: [
          { label: '执行 5 尺快步', accent: true, action: { kind: 'focus_action', actionId: 'five_foot_step' } },
          { label: '确定', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P2: 同伴邻接战技红利
  if (snap.nearbyAllies > 0 && !tok.state.turn.standardUsed && snap.threateningCount > 0) {
    const k = makeKey('tactical_bonus_ready');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 2,
        title: '同伴协同提示',
        body: `附近存在 ${snap.nearbyAllies} 名清醒同伴。发起战技对抗时将自动获得 +1 奖励骰。`,
        pose: 'idle',
        buttons: [
          { label: '打开战技', accent: true, action: { kind: 'focus_action', actionId: 'combat_maneuver' } },
          { label: '确定', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P2: 主枪械弹药归零
  const emptyGun = (snap.profile?.weapons ?? []).find((w) => {
    if (typeof w.maxAmmo !== 'number') return false;
    const ws = tok.state.weaponStates[w.id];
    const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
    return ammo <= 0;
  });
  if (emptyGun) {
    const k = makeKey(`low_ammo_${emptyGun.id}`);
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 2,
        title: '弹药耗尽提示',
        body: `【${emptyGun.name}】弹药已耗尽（0/${emptyGun.maxAmmo}）。射击前请先装填弹药。`,
        pose: 'knock',
        buttons: [
          { label: '装填弹药', accent: true, action: { kind: 'focus_action', actionId: 'reload_weapon' } },
          { label: '确定', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  return null;
}

/** 战报提示：大成功 / 大失败 / 单位倒地归零（P3） */
export function evaluateRollQuip(
  entry: CombatLogEntry | null,
  _agentId: ClippyAgentId,
  seenLogIds: ReadonlySet<string>
): ClippyBubbleMessage | null {
  if (!entry || seenLogIds.has(entry.id)) return null;
  const seed = entry.ts;

  if (entry.roll?.level === 'fumble') {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: `检定结果：大失败 (${String(entry.roll.total).padStart(2, '0')})`,
      body: pickLine(COMMON_FUMBLE_LINES, seed),
      pose: 'twist',
      buttons: [
        { label: '查阅帮助', action: { kind: 'open_dict' } },
        { label: '确定', action: { kind: 'dismiss' } },
      ],
    };
  }

  if (entry.roll?.level === 'critical') {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: '检定结果：大成功 (01)',
      body: pickLine(COMMON_CRIT_LINES, seed),
      pose: 'celebrate',
      buttons: [{ label: '确定', accent: true, action: { kind: 'dismiss' } }],
    };
  }

  if (
    entry.kind === 'damage' &&
    entry.detail &&
    (entry.detail.includes('剩余 0/') || entry.detail.includes('倒地') || entry.detail.includes('濒死'))
  ) {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: '单位状态变更提示',
      body: pickLine(COMMON_DOWN_LINES, seed),
      pose: 'alert',
      buttons: [
        { label: '查阅急救说明', action: { kind: 'open_dict' } },
        { label: '确定', action: { kind: 'dismiss' } },
      ],
    };
  }

  if (
    entry.detail &&
    (entry.detail.includes('[破洞]') ||
      entry.detail.includes('[破损') ||
      entry.detail.includes('[已摧毁]'))
  ) {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: '物件 / 掩体状态变更提示',
      body: '场景中的门或掩体已进入破损或损毁状态，对应的掩蔽等级、硬度或困难地形属性已更新。',
      pose: 'alert',
      buttons: [{ label: '确定', action: { kind: 'dismiss' } }],
    };
  }

  return null;
}
