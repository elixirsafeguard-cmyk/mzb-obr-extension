export type FeatCategory =
  | 'team'
  | 'solo'
  | 'psych'
  | 'personal_firearm'
  | 'personal_melee'
  | 'personal_tactics'
  | 'personal_survival';

export interface FeatCatalogEntry {
  id: string;
  label: string;
  category: FeatCategory;
  summary: string;
}

export const FEAT_CATEGORY_LABELS: Record<FeatCategory, string> = {
  team: '团队专长',
  solo: '独行专长',
  psych: '心理专长',
  personal_firearm: '个人·枪械远程',
  personal_melee: '个人·近战战技',
  personal_tactics: '个人·战术机动',
  personal_survival: '个人·生存辅助',
};

export const FEAT_CATALOG: FeatCatalogEntry[] = [
  // === 团队专长 ===
  { id: 'team_hold_the_line', label: '稳住阵脚(防1)', category: 'team', summary: '5尺内有清醒人类同伴时，红圈 POW 现实检定 +1 奖励骰' },
  { id: 'team_close_cover', label: '贴身掩护(防2)', category: 'team', summary: '反应动作：替 5 尺内同伴掩护，令敌方该次攻击 +1 惩罚骰' },
  { id: 'team_take_the_hit', label: '挺身代受(防3)', category: 'team', summary: '三阶搭档反应：强行替邻接同伴承受本次攻击全部伤害' },
  { id: 'team_coordinated_press', label: '交叉火力(火1)', category: 'team', summary: '远程射击免除 1 个交战或软掩蔽惩罚骰' },
  { id: 'team_flank_followup', label: '侧翼包抄(火2)', category: 'team', summary: '反应动作：夹击或同伴命中后追击补射/补刀' },
  { id: 'team_coop_execute', label: '协同处决(火3)', category: 'team', summary: '标准动作对受控/无助目标发动协同致命一击' },
  { id: 'team_vanguard_step', label: '协同推进(机1)', category: 'team', summary: '相邻 PC 区块内与同伴同步前压时共享步数节奏' },
  { id: 'team_escape_route', label: '撤离路线(机2)', category: 'team', summary: '每轮 1 次：贴着或穿过清醒同伴离开敌方威胁格时免借机' },
  { id: 'team_tactical_swap', label: '换位掩护(机3)', category: 'team', summary: '与 5 尺内同伴互换位置且不引发借机攻击' },
  { id: 'team_share_ability', label: '共享团队专长', category: 'team', summary: '标准动作：将自身 1 项团队专长共享给全队至下回合初' },

  // === 独行专长 ===
  { id: 'solo_iron_will', label: '钢铁意志(独1)', category: 'solo', summary: '孤立时通过红圈 POW 现实检定，免除下轮孤身闪避惩骰' },
  { id: 'solo_close_quarters', label: '近身周旋(独2)', category: 'solo', summary: '孤立状态下额外反应上限提升至 2 次' },
  { id: 'solo_hunt', label: '猎杀(独3)', category: 'solo', summary: '孤立攻孤立目标 +1 奖；移动动作深呼吸缓解 3d10 压力' },

  // === 心理专长 ===
  { id: 'solidified_madness', label: '固定疯狂', category: 'psych', summary: '100% 过载直通预设疯狂，并解锁对应专属 +1 奖励骰' },
  { id: 'comic_relief', label: '幽你一默', category: 'psych', summary: '每战 1 次标准动作：吸引仇恨，30 尺内同伴 -1d8 压力' },
  { id: 'desperate_gamble', label: '孤注一掷', category: 'psych', summary: '每战 1 次自由动作：+2d6 压力并进措手不及，强行重投' },
  { id: 'go_to_paris', label: '去巴黎', category: 'psych', summary: '每战 1 次自由动作：+1d10 压力立刻获 1 额外动作，下轮半速' },
  { id: 'self_harm', label: '自残', category: 'psych', summary: '每战 1 次自由动作：自损 1d3 HP，解迷魂/困惑并压制疯狂 1 轮' },
  { id: 'damocles', label: '达摩克里斯', category: 'psych', summary: '开启后受伤激活，每回合末 d100(01-05) 落剑濒死' },

  // === 个人专长 (42 项完整目录) ===
  // 1. 枪械与远程 (10)
  { id: 'quick_reload', label: '快速装填', category: 'personal_firearm', summary: '每轮 1 次自由动作换弹，且换弹不引发借机攻击' },
  { id: 'suppressive_fire', label: '火力压制', category: 'personal_firearm', summary: '标准动作消耗 2 弹，令扇区内敌人陷入【受压制】' },
  { id: 'friendly_fire_safe', label: '善意之枪', category: 'personal_firearm', summary: '霰弹锥形或范围射击时，可豁免至多 1 名清醒同伴' },
  { id: 'overwatch_snap', label: '警戒快射', category: 'personal_firearm', summary: '反应动作：3 格内有敌移动/施法时以 +1 惩快射拦截' },
  { id: 'point_blank_master', label: '抵近精通', category: 'personal_firearm', summary: '抵近射击不触发借机且穿透伤害判定放宽' },
  { id: 'deadeye_aim', label: '精准狙击', category: 'personal_firearm', summary: '配合弱点看破/瞄准时无视普通掩蔽 1 个惩骰' },
  { id: 'quick_draw', label: '快手拔枪', category: 'personal_firearm', summary: '拔出常规或隐藏手枪改为自由动作' },
  { id: 'grenadier', label: '投掷专家', category: 'personal_firearm', summary: '投掷/碎裂投掷射程延长且落点偏移减半' },
  { id: 'double_tap', label: '连发稳控', category: 'personal_firearm', summary: '手枪/步枪连射时减轻 1 级后坐力惩骰' },
  { id: 'gun_parry', label: '枪反', category: 'personal_firearm', summary: '准备动作：持已上膛单手枪/霰弹拦截敌方行动，魂游无伤必打断并挂晕眩 1 轮' },
  { id: 'ricochet_shot', label: '跳弹压制', category: 'personal_firearm', summary: '可借助硬质墙面折射迫使掩体后目标暴露' },

  // 2. 近战与战技 (11)
  { id: 'blind_fight', label: '盲斗', category: 'personal_melee', summary: '因隐蔽失手时可重投一次失手率检定并取高值' },
  { id: 'red_blade', label: '红刀', category: 'personal_melee', summary: '受敌方实质伤害叠层(上限+3)，提升近战/抵近伤害' },
  { id: 'step_up', label: '贴身而上', category: 'personal_melee', summary: '反应动作：邻接敌人 5 尺快步脱离时紧跟 1 格' },
  { id: 'intercept_stop', label: '截停', category: 'personal_melee', summary: '借机攻击可改为战技直接打断敌方剩余移动' },
  { id: 'trade_blows', label: '以伤换伤', category: 'personal_melee', summary: '反应动作：放弃闪避硬吃伤害换取 +1 奖反击重创' },
  { id: 'brace_expert', label: '长柄迎击', category: 'personal_melee', summary: '持长柄/霰弹准备迎击冲锋时伤害骰加倍或敌闪避 +1 惩' },
  { id: 'improvised_brawler', label: '顺手兵器', category: 'personal_melee', summary: '临时武器耐久 +1 且碎裂投掷不承受非熟练惩骰' },
  { id: 'dirty_fighter', label: '阴招老手', category: 'personal_melee', summary: '战技阴招附加的目眩/反胃持续时间延长' },
  { id: 'grapple_master', label: '关节擒拿', category: 'personal_melee', summary: '发动擒抱/压制战技 +1 奖，且自身不陷入措手不及' },
  { id: 'trip_disarm_pro', label: '绊摔缴械', category: 'personal_melee', summary: '绊摔或缴械战技不引发借机且对抗 +1 奖' },
  { id: 'martial_flexibility', label: '千招百式', category: 'personal_melee', summary: '移动动作(禁半速留余)：每战 max(1,⌊累计专长点/2⌋) 次，临时获得 1 项枪械/近战专长' },
  { id: 'barbed_strike', label: '倒刺重创', category: 'personal_melee', summary: '利刃/穿刺命中极难时直接附加【动脉出血】(1d3/轮)' },

  // 3. 战术与机动 (10)
  { id: 'battlefield_recon', label: '战场侦察', category: 'personal_tactics', summary: '移动动作执行侦查/聆听且 +1 奖（不可半速留余）' },
  { id: 'feint_master', label: '欺诈虚招', category: 'personal_tactics', summary: '移动动作虚招令邻接目标下攻前陷入措手不及' },
  { id: 'seize_initiative', label: '克敌机先', category: 'personal_tactics', summary: '标准动作研判局势，下轮首次攻击/战技 +2 奖' },
  { id: 'light_load', label: '轻装', category: 'personal_tactics', summary: '物理护甲为 0 时，全速移动标尺永久 +1 格' },
  { id: 'red_tear', label: '红泪', category: 'personal_tactics', summary: 'HP ≤ 最大值 1/3 时，全速/半速均 +1 且近战 +1 奖' },
  { id: 'hold_breath', label: '屏息静默', category: 'personal_tactics', summary: '整轮动作压低呼吸与声源，对抗侦查/聆听 +1 奖' },
  { id: 'parkour_vault', label: '翻越跑酷', category: 'personal_tactics', summary: '跨越矮墙、攀爬高台或涉过单格困难地形不额外耗步' },
  { id: 'play_dead_feat', label: '装死脱仇', category: 'personal_tactics', summary: '主动卧倒并伪装失能，迫使敌方转移仇恨焦点' },
  { id: 'retaliate_feat', label: 'Retaliate!', category: 'personal_tactics', summary: '闪避大成功或极难成功时免费附带一次反击' },
  { id: 'weakpoint_hunter', label: '弱点洞察', category: 'personal_tactics', summary: '弱点看破成功后令全队对该目标首击获得破绽增益' },

  // 4. 生存、医疗与工具 (11)
  { id: 'gigachad', label: 'GigaChad', category: 'personal_survival', summary: '每战 1 次：0 HP 濒死 CON 检定失败时立即重投' },
  { id: 'refuse_death', label: '拒绝死亡', category: 'personal_survival', summary: '0 HP 濒死态执行标准动作不触发伤口崩裂扣血' },
  { id: 'enhanced_first_aid', label: '强化急救', category: 'personal_survival', summary: '急救不引发借机，回血改 1d3 且单人每战可拉起 2 次' },
  { id: 'sixth_sense', label: '第六感', category: 'personal_survival', summary: '每战 1 次：将一次敌方攻击的实质 HP 伤害直接归零' },
  { id: 'animal_friend', label: '动物之友', category: 'personal_survival', summary: '动物伙伴常规指令允许通过【半速留余】免费附带' },
  { id: 'make_do', label: '凑合', category: 'personal_survival', summary: '移动动作以胶带/铁丝临时修复破损武器或道具' },
  { id: 'master_mechanic', label: '大技霸', category: 'personal_survival', summary: '标准动作快速抢修复杂机械、电源或场地机制节点' },
  { id: 'field_counselor', label: '战地安抚', category: 'personal_survival', summary: '精神分析安抚同伴压力时额外降低 1d6 压力' },
  { id: 'nerves_of_steel', label: '钢铁神经', category: 'personal_survival', summary: '承受 50% 重伤时可自选重伤项而非随机指派' },
  { id: 'scavenger_luck', label: '幸运拾荒', category: 'personal_survival', summary: '幸运找物消耗减半，且更易找到带特性临时武器' },
  { id: 'guardian_body', label: '硬汉体格', category: 'personal_survival', summary: '重伤 CON 检定与抗击退/推撞对抗 +1 奖励骰' },
];