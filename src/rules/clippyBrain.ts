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
  fumbleLines: string[];
  critLines: string[];
  spectateLines: string[];
}

export const CLIPPY_AGENTS: Record<ClippyAgentId, ClippyAgentMeta> = {
  clippy: {
    id: 'clippy',
    name: 'Clippy',
    title: 'Word 97 战术回形针',
    greetLines: [
      '看起来您正在参与一场极易减员的克苏鲁战斗！需要我为您打开规则向导吗？',
      '您好！我已为您准备好战术合规检查表。左键点我查当下规则，右键可切换皮肤或让我闭嘴。',
    ],
    fumbleLines: [
      '看起来您刚刚把整件事彻底搞砸了。需要我帮您起草一份《遗书模板.doc》，还是看看【孤注一掷】？',
      '系统捕获到一个严重异常（大失败）。建议立刻深呼吸，或者假装这回合根本没发生过。',
    ],
    critLines: [
      '令人印象深刻的季度绩效（01 大成功）！建议按 Ctrl+S 永久保存，接下来三轮大概率没这么顺了。',
      '完美无瑕的格式与出目！我已自动将其标记为优秀员工范本。',
    ],
    spectateLines: [
      '您当前处于只读审阅模式。趁同事在前面替您挨打，要不要点我复习一下当下规则？',
      '办公室午休时间：队友正在思考战术。如果您嫌我碍眼，右键可以把我收进回收站。',
    ],
  },
  merlin: {
    id: 'merlin',
    name: 'Merlin',
    title: '老派神秘学巫师',
    greetLines: [
      '命运的星盘已经展开，旅者。若有规则疑难或理智动摇，轻点老夫的长袍即可。',
      '又是一场沾染不可名状气息的搏杀……保持冷静，左键点我可随时查阅当前处境解法。',
    ],
    fumbleLines: [
      '哎呀……星象在此刻彻底崩塌了（大失败）。老夫建议你做好迎接最坏结果的心理准备。',
      '荒谬绝伦的失误！这简直像是被旧日支配者亲自握住了骰子。',
    ],
    critLines: [
      '不可思议的奇迹（01 大成功）！连老夫的占卜水晶都在为这一击震颤！',
      '神乎其技！这记出目足以载入禁书目录的扉页。',
    ],
    spectateLines: [
      '静观其变也是大法师的美德。趁他人行动时，不妨盘算好下一轮的站位。',
      '呼……老夫先翻翻羊皮卷。轮到你时我会敲醒你的。',
    ],
  },
  rover: {
    id: 'rover',
    name: 'Rover',
    title: 'XP 搜索小黄狗',
    greetLines: [
      '汪！我是 Rover，专门帮你嗅出快被忘掉的半速留余、夹击红利和借机危险！',
      '汪汪！随时左键点我，我立刻把你现在最需要知道的规则刨出来！',
    ],
    fumbleLines: [
      '呜……这颗骰子滚进泥坑里找不回来了（大失败）！快想想怎么补救吧，汪！',
      '汪呜！？这下麻烦大了，要不要赶紧让队友过来救场？',
    ],
    critLines: [
      '汪汪汪！01 大成功！叼到了全场最棒的大骨头！',
      '太帅了！尾巴摇成螺旋桨了，这下对面肯定扛不住！',
    ],
    spectateLines: [
      '趴在角落里替你盯着战场呢，汪……有借机或挨打我会立刻叫你。',
      '（正在地板上刨坑消磨时间，顺便数队友还剩几格步数）',
    ],
  },
  bonzi: {
    id: 'bonzi',
    name: 'Bonzi',
    title: '千禧年紫猩猩',
    greetLines: [
      '嘿，我最亲爱的朋友！想免费下载一套《全自动无痛降压浏览器工具栏》吗？',
      '哈哈，很高兴认识你！别管那些晦涩规则了，点我一下，我保证不会偷偷改你的浏览器主页！',
    ],
    fumbleLines: [
      '哈哈哈哈！你刚掷出了一个大失败！快点击下方链接领取你的《免费防倒霉加速器》吧，朋友！',
      '噢天哪，多惨的出目！看起来你的运气感染了 99 个流氓插件，需要我帮你清理吗？',
    ],
    critLines: [
      '哇哦！01 大成功！朋友，你简直比我的 MIDI 歌声还要迷人！',
      '太棒了！作为奖励，我决定在你的桌面多待三回合，绝不收费！',
    ],
    spectateLines: [
      '嘿朋友，别人打架好无聊啊，要不要听我唱一首《Daisy Bell》？',
      '别管队友了，我刚刚在你的记忆深处发现了一些非常有趣的秘密……',
    ],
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
}

/** 根据当前角色状态动态生成左键规则速查菜单 */
export function buildContextDictionary(snap: ClippyContextSnapshot): ClippyDictItem[] {
  const items: ClippyDictItem[] = [];
  const tok = snap.token;
  const prof = snap.profile;
  const lim = snap.limits;

  if (!tok) {
    return [
      {
        question: '如何开始使用这套战斗轮插件？',
        answer:
          '玩家先在侧栏「档案」页点击【绑定为我的棋子】认领角色；GM 在「先攻」页点击开始战斗轮后，底部动作栏与反应对抗弹窗都会自动联动。',
      },
      {
        question: '什么时候会弹出反应对抗窗口？',
        answer:
          '近战攻击（格斗/冲锋/致命一击）、投掷/碎裂投掷与战技对抗会自动弹窗给被攻击方的 PL 与 GM；枪械与霰弹枪不弹反应窗，直接承受结算。',
      },
      {
        question: '移动遇上红圈会发生什么？',
        answer:
          '使用战术移动离开敌方威胁格时，棋子会自动急停在第一个红圈处并弹借机窗；若未被绊摔/擒抱或敌方放行，可一键继续走完剩余步数。',
      },
    ];
  }

  const hasStatus = (id: string) => tok.state.statuses.some((s) => s.id === id);

  if (hasStatus('grappled') || hasStatus('pinned')) {
    items.push({
      question: '我被【擒抱/压制】了，怎么脱身？',
      answer:
        '擒抱会锁死移动且破除隐形。消耗 1 个标准动作发起【战技 · 挣脱擒抱】做格斗对抗（同级平局比技能值高者胜），成功即可立即解除。',
      actionId: 'combat_maneuver',
      actionLabel: '打开战技(挣脱擒抱)',
    });
  }

  if (hasStatus('prone')) {
    items.push({
      question: '我处于【俯卧】倒地状态，怎么起身？',
      answer:
        '消耗 1 个移动动作执行【起身】即可清除俯卧（若本轮触发了半速留余也可免费附带），注意在敌方威胁格内起身会引发借机攻击。',
      actionId: 'stand_up',
      actionLabel: '执行起身',
    });
  }

  if (hasStatus('bleeding') || hasStatus('arterial_bleeding') || tok.state.hp <= 0) {
    items.push({
      question: '正在流血 / 0 HP 濒死，该怎么处理？',
      answer:
        '消耗标准动作执行【急救】可止血并回复 1 HP（强化成功 +1d3 HP）；0 HP 濒死时强行执行标准动作会触发伤口崩裂（无甲 -1 HP 并立刻做 CON 濒死检定），务必谨慎。',
      actionId: 'first_aid',
      actionLabel: '打开急救',
    });
  }

  if (tok.state.stress >= Math.ceil(tok.state.stressMax * 0.5) || tok.state.anomalyId) {
    items.push({
      question: '压力太高 / 已经异化了，有哪些降压或压制手段？',
      answer:
        '可用【POW 深呼吸】或让队友【精神分析/安抚】降低压力；若已触发异化或迷魂困惑，可消耗自由动作【自残 (1d3 HP)】立即清醒并压制异化 1 轮。',
      actionId: 'psychoanalysis',
      actionLabel: '查看安抚/减压动作',
    });
  }

  if (tok.state.inDifficultTerrain) {
    items.push({
      question: '踩在【困难地形】上有什么惩罚？',
      answer:
        '移动标尺自动折半，且本回合无法使用【5 尺快步】脱离威胁格；如果同时叠加其他减速进入多重减速，整轮只能艰难挪动 1 格。',
    });
  }

  const hasThrownWeapon = Object.values(tok.state.weaponStates ?? {}).some((ws) =>
    Boolean((ws as Record<string, unknown> | undefined)?.thrown)
  );
  if (hasThrownWeapon) {
    items.push({
      question: '刚才把武器扔出去了，怎么捡回来？',
      answer:
        '移动走到武器落点附近，点击移动动作里的【拾取物品】，即可把标有 [已掷出] 的随身武器一键捡回重新装备。',
      actionId: 'pickup_item',
      actionLabel: '打开拾取物品',
    });
  }

  if (lim) {
    const stdTxt = tok.state.turn.standardUsed ? '已用' : '可用';
    const movTxt = tok.state.turn.moveUsed
      ? lim.isHalfMoveSurplusActive && !tok.state.turn.halfMoveBonusUsed
        ? '已走(半速留余可白嫖 1 次非距离移动!)'
        : '已用'
      : `可用(剩 ${lim.remainingMoveGrids} 格)`;
    const reactTxt = tok.state.turn.flatFooted.reactionExhausted
      ? '已锁死(措手不及)'
      : `可用(下一次连反惩骰 +${lim.nextReactionPenaltyDice})`;
    items.push({
      question: '讲讲本回合我还能做什么（实时槽位体检）',
      answer: `【${prof?.name ?? tok.name}】当前槽位：标准动作 ${stdTxt}｜移动动作 ${movTxt}｜反应动作 ${reactTxt}。${
        snap.nearbyAllies > 0 ? ' 身边有清醒同伴，战技对抗自动 +1 奖励骰！' : ''
      }${snap.threateningCount > 0 ? ` 当前处于 ${snap.threateningCount} 名敌方威胁格内，动作请注意借机。` : ''}`,
    });
  }

  return items.slice(0, 5);
}

/** 自动扫描当前状态，按 P0 -> P1 -> P2 优先级返回最高优先级的主动提醒 */
export function evaluateAutoTrigger(
  snap: ClippyContextSnapshot,
  shownKeys: ReadonlySet<string>
): ClippyBubbleMessage | null {
  const roundTag = snap.combat.active ? `r${snap.combat.round}` : 'r0';
  const tokId = snap.token?.id ?? 'none';
  const makeKey = (tag: string) => `${roundTag}:${tokId}:${tag}`;

  // P0: 待处理强制结算（红圈 / 50%战损 / 100%异化 / 濒死检定）
  if (snap.pendingPrompt) {
    const p = snap.pendingPrompt;
    const pKey = `p0:${p.type}:${p.targetTokenId}`;
    if (!shownKeys.has(pKey)) {
      if (p.type === 'PROMPT_DYING_CHECK') {
        return {
          id: pKey,
          priority: 0,
          title: '紧急工伤预警 · 濒死检定',
          body: `检测到待处理的【CON 濒死检定】（原因：${p.reason}）。根据人体工程学，请先完成本次存活检定再继续办公！`,
          pose: 'knock',
          buttons: [
            { label: '立即打开濒死检定', danger: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_RED_CIRCLE') {
        return {
          id: pKey,
          priority: 0,
          title: '高优先级审阅 · 红圈现实检定',
          body: '看起来有单位已被未知存在标红加粗并设为紧急待办！请立即打开【POW 现实检定向导】，失败将锁死反应区。',
          pose: 'knock',
          buttons: [
            { label: '立即处理红圈检定', danger: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_THRESHOLD_50') {
        return {
          id: pKey,
          priority: 0,
          title: '文档损坏 > 50% · 生理战损',
          body: '心理承受文档已损坏超过 50%！在继续推进 KPI 前，请先指派 1 项躯体化生理战损。',
          pose: 'twist',
          buttons: [
            { label: '立即指派生理战损', accent: true, action: { kind: 'open_pending' } },
            { label: '稍后', action: { kind: 'dismiss' } },
          ],
        };
      }
      if (p.type === 'PROMPT_OVERLOAD_100') {
        return {
          id: pKey,
          priority: 0,
          title: snap.bonziHijackEnabled
            ? 'Bonzi 免费理智清理向导 (100% 异化!)'
            : '理智缓存溢出 · 100% 压力异化',
          body: snap.bonziHijackEnabled
            ? '哈哈朋友，你的理智已经 100% 爆表啦！快点击下方按钮结算压力异化，顺便让我帮你的大脑安装免费插件吧！'
            : '警告：理智缓存已达 100% 上限，系统正在强制切换至异化模式，请立即打开异化结算窗！',
          pose: 'twist',
          hijackedByBonzi: snap.bonziHijackEnabled,
          buttons: [
            { label: '立即结算 100% 异化', danger: true, action: { kind: 'open_pending' } },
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

  // P1: 100% 异化状态（含 Bonzi 精神劫持）
  const isOverloaded =
    Boolean(tok.state.anomalyId) || tok.state.stress >= tok.state.stressMax;
  if (isOverloaded) {
    const k = makeKey('stress_overload_rescue');
    if (!shownKeys.has(k)) {
      const hijack = snap.bonziHijackEnabled;
      return {
        id: k,
        priority: 1,
        title: hijack ? 'Bonzi 接管中 · 精神过载警告' : '认知紊乱 · 建议恢复办公效率',
        body: hijack
          ? '嘿朋友！检测到你已经 100% 异化了，你的脑子现在归我管啦！或者你也可以去动作栏执行一次【自残】把我赶出去？'
          : '看起来您正在经历严重的压力异化！手册建议：执行自由动作【自残 (1d3 HP)】可压制异化 1 轮并立刻清醒。',
        pose: 'twist',
        hijackedByBonzi: hijack,
        buttons: [
          { label: '打开动作栏处理', accent: true, action: { kind: 'open_hud' } },
          { label: '我还能撑住', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P1: 0 HP 濒死提醒
  if (tok.state.hp <= 0) {
    const k = makeKey('dying_rupture_warn');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 1,
        title: '0 HP 带病加班预警',
        body: '看起来您打算在 0 HP 的状态下坚持工作！强行执行标准动作会引发伤口崩裂（无甲 -1 HP 并立刻触发 CON 濒死检定）。',
        pose: 'alert',
        buttons: [
          { label: '查看自救/急救规则', accent: true, action: { kind: 'open_dict' } },
          { label: '知道了', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P1: 半速留余已亮绿灯尚未报销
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
        title: '检测到未报销的【半速留余】！',
        body: '本回合步数未超半速，您现在白嫖着 1 次免费的非距离移动动作（换弹、拾取物品、拔武或起身），别直接点结束回合浪费了！',
        pose: 'knock',
        buttons: [
          { label: '顺手换弹', accent: true, action: { kind: 'focus_action', actionId: 'reload_weapon' } },
          { label: '拾取物品', action: { kind: 'focus_action', actionId: 'pickup_item' } },
          { label: '不用了', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  // P2: 行动槽耗尽，可「去巴黎」
  if (
    tok.state.turn.standardUsed &&
    tok.state.turn.moveUsed &&
    !tok.state.turn.parisTriggeredThisTurn &&
    tok.state.faction !== 'enemy'
  ) {
    const k = makeKey('out_of_slots_paris');
    if (!shownKeys.has(k)) {
      return {
        id: k,
        priority: 2,
        title: '工作量排不下了？试试【去巴黎】',
        body: '标准与移动动作已耗尽。要透支 1d10 压力申请加急通道，立刻再拿 1 个额外行动槽吗？（代价：下轮移动速度减半）',
        pose: 'write',
        buttons: [
          { label: '去巴黎 (+1标准)', accent: true, action: { kind: 'paris', slot: 'standard' } },
          { label: '去巴黎 (+1移动)', action: { kind: 'paris', slot: 'move' } },
          { label: '正常结束回合', action: { kind: 'dismiss' } },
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
        title: '地面不符合 5S 标准（困难地形）',
        body: '您当前位于困难地形中：移动标尺已自动折半，且【5 尺快步】快捷方式暂不可用。',
        pose: 'write',
        buttons: [{ label: '知道了', action: { kind: 'dismiss' } }],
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
        title: `高危作业提示（${snap.threateningCount} 名敌人贴脸）`,
        body: '在敌方威胁范围内射击、投掷、换弹、急救或直接走开都会引发借机攻击；不踩困难地形时可先用【5 尺快步】安全脱身。',
        pose: 'alert',
        buttons: [
          { label: '执行 5 尺快步', accent: true, action: { kind: 'focus_action', actionId: 'five_foot_step' } },
          { label: '知道了', action: { kind: 'dismiss' } },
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
        title: '跨部门协作红利生效！',
        body: `身边有 ${snap.nearbyAllies} 名清醒同伴协同，您发起【战技对抗】（绊摔/擒抱/缴械/虚招）自动享有 +1 奖励骰！`,
        pose: 'idle',
        buttons: [
          { label: '打开战技面板', accent: true, action: { kind: 'focus_action', actionId: 'combat_maneuver' } },
          { label: '知道了', action: { kind: 'dismiss' } },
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
        title: `弹药耗尽提示：${emptyGun.name}`,
        body: `检测到【${emptyGun.name}】弹匣已空（0/${emptyGun.maxAmmo}），开火前记得先换弹或切换备用近战武器。`,
        pose: 'knock',
        buttons: [
          { label: '立即换弹', accent: true, action: { kind: 'focus_action', actionId: 'reload_weapon' } },
          { label: '知道了', action: { kind: 'dismiss' } },
        ],
      };
    }
  }

  return null;
}

/** 战报大成功 / 大失败 P3 黑幽默触发 */
export function evaluateRollQuip(
  entry: CombatLogEntry | null,
  agentId: ClippyAgentId,
  seenLogIds: ReadonlySet<string>
): ClippyBubbleMessage | null {
  if (!entry || !entry.roll || seenLogIds.has(entry.id)) return null;
  const meta = CLIPPY_AGENTS[agentId];
  const seed = entry.ts;

  if (entry.roll.level === 'fumble') {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: `${meta.name} 捕获到大失败 (${String(entry.roll.total).padStart(2, '0')})`,
      body: pickLine(meta.fumbleLines, seed),
      pose: 'twist',
      buttons: [
        { label: '查一下补救规则', action: { kind: 'open_dict' } },
        { label: '闭嘴', action: { kind: 'dismiss' } },
      ],
    };
  }

  if (entry.roll.level === 'critical') {
    return {
      id: `log:${entry.id}`,
      priority: 3,
      title: `${meta.name} 贺电 · 01 大成功！`,
      body: pickLine(meta.critLines, seed),
      pose: 'celebrate',
      buttons: [{ label: '记入光荣榜', accent: true, action: { kind: 'dismiss' } }],
    };
  }

  return null;
}
