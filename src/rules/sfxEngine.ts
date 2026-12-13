import OBR from '@owlbear-rodeo/sdk';
import { META_KEYS, type RoomRosterMetadata } from '../types/metadata';

export type BuiltInSfxSlotId =
  // 1. UI 与助手（保留）
  | 'ui_click'
  | 'ui_error'
  | 'clippy_pop'
  | 'turn_start'
  // 2. 掷骰判定（保留）
  | 'dice_roll'
  | 'roll_crit'
  | 'roll_fumble'
  // 3. 受击与危机（保留并拆分男女危机声线）
  | 'hurt_male'
  | 'hurt_female'
  | 'stress_alert'
  | 'stress_male'
  | 'stress_female'
  | 'red_circle'
  // 4. 枪械与射击
  | 'gun_handgun'
  | 'gun_rifle'
  | 'gun_shotgun'
  | 'gun_suppress'
  | 'gun_reload'
  | 'gun_empty'
  // 5. 近战与对抗
  | 'melee_blunt'
  | 'melee_slash'
  | 'melee_pierce'
  | 'melee_unarmed'
  | 'melee_bite'
  | 'melee_dodge'
  | 'melee_clash'
  | 'melee_stagger'
  // 6. 投掷、爆破与元素
  | 'fx_throw'
  | 'fx_explosion'
  | 'fx_fire'
  | 'fx_extinguish'
  | 'fx_electric'
  // 7. 战术移动与装备
  | 'equip_draw'
  | 'weapon_pickup'
  | 'weapon_drop'
  | 'move_tactical'
  | 'move_stance'
  | 'move_water'
  | 'ready_lock'
  // 8. 支援、交互与动物
  | 'heal_relief'
  | 'door_action'
  | 'env_break'
  | 'use_item_bind'
  | 'light_toggle'
  | 'animal_order'
  | 'animal_bark'
  | 'animal_hurt'
  // 9. 怪物音效库（供怪物卡与 KP 音板）
  | 'monster_roar'
  | 'monster_screech'
  | 'monster_flesh'
  | 'monster_whisper'
  | 'monster_hurt'
  | 'monster_death'
  // 10. 模拟恐怖与第一战拟音（BBC 广播级精剪）
  | 'act1_canned_laugh'
  | 'act1_vhs_rewind'
  | 'act1_announcer_hurt'
  | 'act1_toy_car'
  | 'act1_lawnmower'
  | 'act1_bbq_grill'
  | 'act1_zipper_bag'
  | 'act1_hose_pump'
  | 'act1_saw_hammer'
  | 'act1_shortwave';

export type SfxSlotId = BuiltInSfxSlotId | (string & {});

export type SfxSlotGroup =
  | 'UI 与助手'
  | '掷骰判定'
  | '受击与危机'
  | '枪械与射击'
  | '近战与对抗'
  | '投掷、爆破与元素'
  | '战术移动与装备'
  | '支援、交互与动物'
  | '怪物音效库'
  | '模拟恐怖与第一战';

export const SFX_SLOT_GROUPS: readonly SfxSlotGroup[] = [
  'UI 与助手',
  '掷骰判定',
  '受击与危机',
  '枪械与射击',
  '近战与对抗',
  '投掷、爆破与元素',
  '战术移动与装备',
  '支援、交互与动物',
  '怪物音效库',
  '模拟恐怖与第一战',
] as const;

export interface SfxSlotMeta {
  id: BuiltInSfxSlotId;
  group: SfxSlotGroup;
  label: string;
  desc: string;
}

export const SFX_SLOTS: SfxSlotMeta[] = [
  // 1. UI 与助手（保留）
  { id: 'ui_click', group: 'UI 与助手', label: '按钮点击', desc: '展开子面板时的轻点击音（音量自动柔化）' },
  { id: 'ui_error', group: 'UI 与助手', label: '操作受阻', desc: '点击置灰按钮 / 门锁死' },
  { id: 'clippy_pop', group: 'UI 与助手', label: 'Clippy 冒泡', desc: '桌面助手弹出规则气泡' },
  { id: 'turn_start', group: 'UI 与助手', label: '回合切换', desc: '切换先攻轮次提示音' },

  // 2. 掷骰判定（保留）
  { id: 'dice_roll', group: '掷骰判定', label: '常规掷骰', desc: '普通技能检定掷骰提示' },
  { id: 'roll_crit', group: '掷骰判定', label: '大成功 (01)', desc: '出目 01 大成功' },
  { id: 'roll_fumble', group: '掷骰判定', label: '大失败 (96-100)', desc: '出目 96-100 大失败' },

  // 3. 受击与危机（保留并拆分男女危机声线）
  { id: 'hurt_male', group: '受击与危机', label: '男角色受击声', desc: '男声掉血音效（可为单个角色指定专属配音）' },
  { id: 'hurt_female', group: '受击与危机', label: '女角色受击声', desc: '女声掉血音效（可为单个角色指定专属配音）' },
  { id: 'stress_alert', group: '受击与危机', label: '压力 / 濒死 (通用氛围)', desc: '无性别压迫氛围警报（怪物或未设性别角色）' },
  { id: 'stress_male', group: '受击与危机', label: '压力 / 濒死 (男声)', desc: '男角色重伤 / 疯狂发作 / 濒死语音' },
  { id: 'stress_female', group: '受击与危机', label: '压力 / 濒死 (女声)', desc: '女角色重伤 / 疯狂发作 / 濒死语音' },
  { id: 'red_circle', group: '受击与危机', label: '仇恨锁定 (危)', desc: '施加仇恨锁定与现实检定预警（解除时不响）' },

  // 4. 枪械与射击
  { id: 'gun_handgun', group: '枪械与射击', label: '手枪 / 左轮开火', desc: '手枪、左轮、双枪齐射主副手开火' },
  { id: 'gun_rifle', group: '枪械与射击', label: '步枪 / 冲锋枪开火', desc: '步枪、狙击枪、冲锋枪单发/点射' },
  { id: 'gun_shotgun', group: '枪械与射击', label: '霰弹枪 / 独头弹', desc: '霰弹枪锥形散射与独头弹轰击' },
  { id: 'gun_suppress', group: '枪械与射击', label: '火力压制 / 连射', desc: '火力压制扫射与连续爆裂弹幕' },
  { id: 'gun_reload', group: '枪械与射击', label: '换弹 / 快装 / 排障', desc: '装填弹匣、快速装填与排除卡壳' },
  { id: 'gun_empty', group: '枪械与射击', label: '空枪 / 卡壳', desc: '弹匣归零或扣扳机触发卡壳故障' },

  // 5. 近战与对抗
  { id: 'melee_blunt', group: '近战与对抗', label: '钝击 / 重击', desc: '撬棍、球棒、铁管、重锤与默认近战' },
  { id: 'melee_slash', group: '近战与对抗', label: '利刃 / 斩击', desc: '消防斧、砍刀、长剑、利刃劈砍' },
  { id: 'melee_pierce', group: '近战与对抗', label: '穿刺 / 突刺 / 处决', desc: '匕首突刺、长矛、弓弩与致命一击' },
  { id: 'melee_unarmed', group: '近战与对抗', label: '徒手 / 拳脚 / 擒抱', desc: '徒手格斗、挥拳、踢踹与擒抱重摔' },
  { id: 'melee_bite', group: '近战与对抗', label: '撕咬 / 爪击', desc: '猎犬、野兽与怪物啃咬扑击' },
  { id: 'melee_dodge', group: '近战与对抗', label: '闪避 / 挥空破风', desc: '攻击落空、闪避成功时的破空呼啸' },
  { id: 'melee_clash', group: '近战与对抗', label: '格挡 / 招架 / 弹反', desc: '兵器相交、未破防、反击弹反成功' },
  { id: 'melee_stagger', group: '近战与对抗', label: '击倒 / 绊摔 / 晕眩', desc: '绊摔、缴械、枪反晕眩与目标失衡' },

  // 6. 投掷、爆破与元素
  { id: 'fx_throw', group: '投掷、爆破与元素', label: '投掷破空 / 碎裂', desc: '投掷武器、碎裂投掷玻璃瓶砸碎' },
  { id: 'fx_explosion', group: '投掷、爆破与元素', label: '手雷 / 油桶爆炸', desc: '圆形 AOE 引爆、油桶爆燃与炸药轰鸣' },
  { id: 'fx_fire', group: '投掷、爆破与元素', label: '烈焰 / 喷火 / 燃烧', desc: '喷火器、燃烧瓶、引燃火海与着火' },
  { id: 'fx_extinguish', group: '投掷、爆破与元素', label: '灭火器 / 蒸汽烟雾', desc: '干粉灭火器喷射、火遇积水生蒸汽' },
  { id: 'fx_electric', group: '投掷、爆破与元素', label: '电击 / 电弧 / 电锯', desc: '电击枪、泰瑟电流、高压电弧与电锯' },

  // 7. 战术移动与装备
  { id: 'equip_draw', group: '战术移动与装备', label: '拔出武器 / 切手', desc: '拔出/收起武器、快手拔枪出鞘' },
  { id: 'weapon_pickup', group: '战术移动与装备', label: '拾取武器与道具', desc: '拾取地图掉落武器或随身道具' },
  { id: 'weapon_drop', group: '战术移动与装备', label: '丢弃 / 掉落地上', desc: '自由动作扔地上或被缴械脱手' },
  { id: 'move_tactical', group: '战术移动与装备', label: '冲锋 / 奔跑 / 翻越 / 跳跃', desc: '战术奔跑、冲锋突进、跳跃与跑酷翻越脚步' },
  { id: 'move_stance', group: '战术移动与装备', label: '架势 / 起身 / 卧倒 / 潜行', desc: '全防御架势、潜行伏低、卧倒与起身翻滚' },
  { id: 'move_water', group: '战术移动与装备', label: '涉水 / 积水脚步', desc: '踩入浅水积涝或积水地形时的水花声' },
  { id: 'ready_lock', group: '战术移动与装备', label: '蓄势戒备 / 架枪 / 开战', desc: '正式开战与声明准备动作架枪提示' },

  // 8. 支援、交互与动物
  { id: 'heal_relief', group: '支援、交互与动物', label: '急救 / 深呼吸 / 安抚', desc: '急救包扎、回血、精神分析与深呼吸减压' },
  { id: 'door_action', group: '支援、交互与动物', label: '开关门 / 门栓', desc: '推拉木门、铁门与机关启闭' },
  { id: 'env_break', group: '支援、交互与动物', label: '掩体破坏 / 玻璃碎', desc: '可破坏掩体化为瓦砾、破门成功与玻璃碎裂' },
  { id: 'use_item_bind', group: '支援、交互与动物', label: '用道具 / 手铐捆绑', desc: '使用复杂道具、上手铐与绳索捆绑' },
  { id: 'light_toggle', group: '支援、交互与动物', label: '手电 / 夜视仪开关', desc: '开关手电筒、强光照明与夜视仪' },
  { id: 'animal_order', group: '支援、交互与动物', label: '动物指令 (口哨)', desc: '主人下达普通指令 / 特殊指令哨声' },
  { id: 'animal_bark', group: '支援、交互与动物', label: '宠物狗吠叫 / 低吼', desc: '宠物狗汪汪叫、低吼威慑与咆哮' },
  { id: 'animal_hurt', group: '支援、交互与动物', label: '宠物狗受击', desc: '动物伙伴掉血受击呜咽声' },

  // 9. 怪物音效库（供怪物卡与 KP 音板）
  { id: 'monster_roar', group: '怪物音效库', label: '怪物咆哮 / 低吼', desc: '巨兽、丧尸与深渊魔物威慑吼叫' },
  { id: 'monster_screech', group: '怪物音效库', label: '怪物尖啸 / 异界号角', desc: '食尸鬼尖叫、高音异响与神话警报' },
  { id: 'monster_flesh', group: '怪物音效库', label: '血肉蠕动 / 黏液', desc: '腐肉、触手、虫群与血肉畸变声' },
  { id: 'monster_whisper', group: '怪物音效库', label: '诡异电波 / 虚体低语', desc: '虚体闪现、深渊潜伏与不可名状回响' },
  { id: 'monster_hurt', group: '怪物音效库', label: '怪物受击惨叫', desc: '怪物掉血痛呼（可在角色声线里指定给怪物卡）' },
  { id: 'monster_death', group: '怪物音效库', label: '怪物击杀 / 崩解倒地', desc: '敌方 HP 归零击杀与大型怪物倒地崩解' },

  // 10. 模拟恐怖与第一战拟音（BBC 广播级精剪）
  { id: 'act1_canned_laugh', group: '模拟恐怖与第一战', label: '罐头笑声 / 演播室掌声', desc: '慢放诡异罐头笑声与演播室掌声（KP 气氛音板）' },
  { id: 'act1_vhs_rewind', group: '模拟恐怖与第一战', label: '报幕员 · 录像带倒带与雪花', desc: '录像带高速倒带与雪花噪点（回合初再生自动播放）' },
  { id: 'act1_announcer_hurt', group: '模拟恐怖与第一战', label: '报幕员 · 受击 (雪花/娃娃)', desc: '电视白噪雪花与老式发声洋娃娃（报幕员受击声）' },
  { id: 'act1_toy_car', group: '模拟恐怖与第一战', label: '活化红黄玩具车', desc: '发条赛车急冲、玩具挤压吱吱叫、硬空壳重摔（绑定给玩具车）' },
  { id: 'act1_lawnmower', group: '模拟恐怖与第一战', label: '活化手推割草机', desc: '割草机拉绳发动、短促急推与引擎熄火骤停（绑定给割草机）' },
  { id: 'act1_bbq_grill', group: '模拟恐怖与第一战', label: '活化 BBQ 炭炉', desc: '厚铁桶盖哐当砸地与滑稽厚金属撞击（绑定给 BBQ 炭炉）' },
  { id: 'act1_zipper_bag', group: '模拟恐怖与第一战', label: '活化 2F 拉链书包', desc: '厚布料呼啸撕拉猛扑与帆布急促抽拉（绑定给拉链书包）' },
  { id: 'act1_hose_pump', group: '模拟恐怖与第一战', label: '活化花园水管 / 水泵', desc: '高压开阀喷涌与水柱浇灭火海滋啦蒸汽（水泵爆裂自动触发）' },
  { id: 'act1_saw_hammer', group: '模拟恐怖与第一战', label: '活化木工锯锤', desc: '手锯卡锯钢片颤音与木工铁锤干脆重砸（绑定给木工锯锤）' },
  { id: 'act1_shortwave', group: '模拟恐怖与第一战', label: '3F 蓝色短波收音机', desc: '短波收音机调台啸叫（KP 点击「封再生」开启干扰自动播放）' },
];

export interface PrattlingPateOption {
  id: string;
  label: string;
  quote: string;
}

/** 自由动作「说话」对应的 8 个唤声泥颅（完整保留） */
export const PRATTLING_PATES: PrattlingPateOption[] = [
  { id: 'custom_64', label: '你好', quote: '你好！' },
  { id: 'custom_1', label: '太棒了！', quote: '太棒了！' },
  { id: 'custom_53', label: '谢谢你', quote: '谢谢你。' },
  { id: 'custom_54', label: '你长得很好看', quote: '你长得很好看。' },
  { id: 'custom_36', label: '我爱你', quote: '我爱你。' },
  { id: 'custom_26', label: '对不起', quote: '对不起……' },
  { id: 'custom_20', label: '我们开始吧', quote: '我们开始吧！' },
  { id: 'custom_52', label: '救命啊……', quote: '救命啊……' },
];

export const PRATTLING_PATE_ID_SET = new Set<string>(PRATTLING_PATES.map((p) => p.id));

/** 动物棋子自由动作「吠叫」对应的发声选项（使用全新精选犬类音效子槽） */
export const ANIMAL_BARK_OPTIONS: PrattlingPateOption[] = [
  { id: 'animal_bark_woof', label: '汪汪叫', quote: '汪！汪汪！' },
  { id: 'animal_bark_growl', label: '低吼哈气', quote: '呜……（露出獠牙低吼）' },
  { id: 'animal_bark_howl', label: '凶猛咆哮', quote: '嗷呜——！' },
];

export const ANIMAL_BARK_ID_SET = new Set<string>(ANIMAL_BARK_OPTIONS.map((p) => p.id));

/** 历史旧槽位别名兼容映射（平滑指向新精选槽位，避免老档案/旧广播失效） */
const MERGED_SLOT_POOLS: Record<string, { sources: string[]; fallback?: BuiltInSfxSlotId }> = {
  fx_chainsaw: { sources: ['fx_electric'], fallback: 'fx_electric' },
  fx_flamethrower: { sources: ['fx_fire'], fallback: 'fx_fire' },
  fx_taser: { sources: ['fx_electric'], fallback: 'fx_electric' },
  fx_combat_start: { sources: ['ready_lock'], fallback: 'turn_start' },
  fx_enemy_kill: { sources: ['monster_death'], fallback: 'monster_death' },
  fx_equip: { sources: ['equip_draw'], fallback: 'equip_draw' },
  fx_unequip: { sources: ['equip_draw'], fallback: 'equip_draw' },
  fx_special_terrain: { sources: ['move_stance'], fallback: 'move_stance' },
  fx_coup_de_grace: { sources: ['melee_pierce'], fallback: 'melee_pierce' },
  fx_parry_counter: { sources: ['melee_clash'], fallback: 'melee_clash' },
  fx_stagger: { sources: ['melee_stagger'], fallback: 'melee_stagger' },
  fx_dog_hurt: { sources: ['animal_hurt'], fallback: 'animal_hurt' },
  kp_ambient: { sources: ['monster_whisper'], fallback: 'monster_whisper' },
};

export interface SfxBindingEntry {
  id: string;
  group:
    | 'UI 与战局节点'
    | '掷骰与危机'
    | '枪械系统'
    | '近战与对抗'
    | '投掷、爆破与元素'
    | '移动、装备与交互'
    | '受击、动物与怪物'
    | '自由动作 · 语音台词与吠叫';
  feature: string;
  triggerDesc: string;
  slot: SfxSlotId;
  externalOnly?: boolean;
}

/** 全部功能 -> 音效槽位绑定总表（用于 KP 绑定排查页签） */
export const SFX_BINDING_CATALOG: SfxBindingEntry[] = [
  { id: 'b_ui_click', group: 'UI 与战局节点', feature: '点击二级菜单按钮', triggerDesc: '展开二级选择面板时轻响', slot: 'ui_click' },
  { id: 'b_ui_error', group: 'UI 与战局节点', feature: '点击置灰按钮 / 破门失败 / 锁死', triggerDesc: '点击不可用按钮，或破门失败/门已锁死时播放', slot: 'ui_error' },
  { id: 'b_clippy', group: 'UI 与战局节点', feature: 'Clippy 助手弹出提示', triggerDesc: '桌面助手弹出提示气泡时播放', slot: 'clippy_pop' },
  { id: 'b_combat_start', group: 'UI 与战局节点', feature: '正式开战 / 进入战斗', triggerDesc: '开启战斗轮或进入突袭轮时播放', slot: 'ready_lock' },
  { id: 'b_turn_start', group: 'UI 与战局节点', feature: '先攻回合切换', triggerDesc: '先攻切换回合或进入新一轮时播放', slot: 'turn_start' },

  { id: 'b_dice', group: '掷骰与危机', feature: '常规技能掷骰', triggerDesc: '常规技能检定掷骰时播放', slot: 'dice_roll' },
  { id: 'b_crit', group: '掷骰与危机', feature: '大成功 (01)', triggerDesc: '任意检定投出大成功 (01) 时优先播放', slot: 'roll_crit' },
  { id: 'b_fumble', group: '掷骰与危机', feature: '大失败 (96-100)', triggerDesc: '任意检定投出大失败 (96-100) 时优先播放', slot: 'roll_fumble' },
  { id: 'b_red_circle', group: '掷骰与危机', feature: '仇恨锁定 / 现实检定', triggerDesc: '施加仇恨锁定或现实检定时播放（解除时不响）', slot: 'red_circle' },
  { id: 'b_stress', group: '掷骰与危机', feature: '压力 / 濒死 (通用氛围)', triggerDesc: '无性别角色或怪物触发压力 / 濒死警报', slot: 'stress_alert' },
  { id: 'b_stress_m', group: '掷骰与危机', feature: '压力 / 濒死 (男声自动分流)', triggerDesc: '男声角色触发重伤 / 疯狂发作 / 濒死', slot: 'stress_male' },
  { id: 'b_stress_f', group: '掷骰与危机', feature: '压力 / 濒死 (女声自动分流)', triggerDesc: '女声角色触发重伤 / 疯狂发作 / 濒死', slot: 'stress_female' },

  { id: 'b_gun_hg', group: '枪械系统', feature: '手枪 / 左轮 / 默认射击', triggerDesc: '手枪或左轮开火掷骰时同步播放', slot: 'gun_handgun' },
  { id: 'b_gun_rf', group: '枪械系统', feature: '步枪 / 狙击 / 冲锋枪', triggerDesc: '步枪、狙击枪或冲锋枪开火掷骰时同步播放', slot: 'gun_rifle' },
  { id: 'b_gun_sg', group: '枪械系统', feature: '霰弹枪 / 独头弹', triggerDesc: '霰弹枪散射或独头弹开火时同步播放', slot: 'gun_shotgun' },
  { id: 'b_gun_sup', group: '枪械系统', feature: '火力压制 / 连射弹幕', triggerDesc: '发动火力压制时播放', slot: 'gun_suppress' },
  { id: 'b_gun_rl', group: '枪械系统', feature: '换弹 / 快速装填 / 排除卡壳', triggerDesc: '换弹、快速装填或排除卡壳时播放', slot: 'gun_reload' },
  { id: 'b_gun_em', group: '枪械系统', feature: '空枪 / 卡壳 / 弹药耗尽', triggerDesc: '弹药耗尽或触发卡壳故障时播放', slot: 'gun_empty' },

  { id: 'b_m_blunt', group: '近战与对抗', feature: '近战·钝击 / 重击（默认近战）', triggerDesc: '钝器近战命中或默认近战伤害时播放', slot: 'melee_blunt' },
  { id: 'b_m_slash', group: '近战与对抗', feature: '近战·利刃 / 斩击', triggerDesc: '刀、斧、剑、锯等利刃近战命中时播放', slot: 'melee_slash' },
  { id: 'b_m_pierce', group: '近战与对抗', feature: '近战·穿刺 / 突刺 / 处决', triggerDesc: '匕首、长矛、弓弩穿刺或致命一击命中时播放', slot: 'melee_pierce' },
  { id: 'b_m_unarm', group: '近战与对抗', feature: '近战·徒手 / 拳脚 / 擒抱', triggerDesc: '徒手拳脚格斗或擒抱重摔命中时播放', slot: 'melee_unarmed' },
  { id: 'b_m_bite', group: '近战与对抗', feature: '近战·撕咬 / 爪击 / 野兽', triggerDesc: '猎犬、野兽或怪物撕咬/爪击命中时播放', slot: 'melee_bite' },
  { id: 'b_m_dodge', group: '近战与对抗', feature: '闪避成功 / 攻击挥空', triggerDesc: '闪避成功、攻击落空或挥空时播放', slot: 'melee_dodge' },
  { id: 'b_m_clash', group: '近战与对抗', feature: '招架 / 格挡 / 反击 / 未破防', triggerDesc: '格挡、反击胜出或伤害被护甲完全挡下时播放', slot: 'melee_clash' },
  { id: 'b_stagger', group: '近战与对抗', feature: '绊摔 / 击倒 / 晕眩', triggerDesc: '绊摔、击倒、晕眩或枪反打断成功时播放', slot: 'melee_stagger' },

  { id: 'b_throw', group: '投掷、爆破与元素', feature: '投掷武器 / 碎裂投掷', triggerDesc: '投掷武器或发动碎裂投掷时播放', slot: 'fx_throw' },
  { id: 'b_boom', group: '投掷、爆破与元素', feature: '手雷 / 油桶爆炸 / 爆破', triggerDesc: '手雷、炸药或油桶爆炸时播放', slot: 'fx_explosion' },
  { id: 'b_flame', group: '投掷、爆破与元素', feature: '喷火器 / 着火燃烧 / 燃烧瓶', triggerDesc: '喷火器、燃烧瓶引燃或触发着火时播放', slot: 'fx_fire' },
  { id: 'b_ext', group: '投掷、爆破与元素', feature: '灭火器 / 火遇积水生蒸汽', triggerDesc: '使用灭火器灭火或火海遇水产生蒸汽时播放', slot: 'fx_extinguish' },
  { id: 'b_elec', group: '投掷、爆破与元素', feature: '电击枪 / 高压电弧 / 电锯', triggerDesc: '电击枪、高压电弧或电锯命中时播放', slot: 'fx_electric' },

  { id: 'b_equip', group: '移动、装备与交互', feature: '拔出 / 切换 / 收起武器', triggerDesc: '拔出、切换或收起武器时播放', slot: 'equip_draw', externalOnly: true },
  { id: 'b_pickup', group: '移动、装备与交互', feature: '拾取 / 捡起武器与物品', triggerDesc: '从地图拾取掉落武器或物品时播放', slot: 'weapon_pickup' },
  { id: 'b_drop', group: '移动、装备与交互', feature: '武器掉落 / 扔地上 / 缴械', triggerDesc: '主动扔地上或被缴械武器脱手时播放', slot: 'weapon_drop' },
  { id: 'b_mv_tac', group: '移动、装备与交互', feature: '冲锋 / 奔跑 / 跳跃 / 翻越', triggerDesc: '执行冲锋、奔跑、跳跃、飞行或换位掩护时播放', slot: 'move_tactical', externalOnly: true },
  { id: 'b_mv_st', group: '移动、装备与交互', feature: '全防御 / 潜行 / 卧倒起身', triggerDesc: '进入全防御、潜行成功、卧倒或起身时播放', slot: 'move_stance', externalOnly: true },
  { id: 'b_mv_water', group: '移动、装备与交互', feature: '涉水 / 踩入积水区', triggerDesc: '移动踩入浅水积涝或积水地形时播放', slot: 'move_water', externalOnly: true },
  { id: 'b_env_brk', group: '移动、装备与交互', feature: '掩体破坏 / 破门成功 / 玻璃碎', triggerDesc: '掩体摧毁、破门成功或玻璃碎裂时播放', slot: 'env_break' },
  { id: 'b_door', group: '移动、装备与交互', feature: '开关门 / 启动机关', triggerDesc: '开关门或操作场景机关时播放', slot: 'door_action' },
  { id: 'b_bind', group: '移动、装备与交互', feature: '用道具 / 手铐 / 捆绑', triggerDesc: '使用道具、上手铐或绳索捆绑时播放', slot: 'use_item_bind' },
  { id: 'b_light', group: '移动、装备与交互', feature: '开关手电 / 夜视仪 / 照明弹', triggerDesc: '开关手电、夜视仪或点亮照明弹时播放', slot: 'light_toggle' },
  { id: 'b_heal', group: '移动、装备与交互', feature: '急救 / 回血 / 精神分析 / 深呼吸', triggerDesc: '急救止血回血、精神分析安抚或深呼吸减压成功时播放', slot: 'heal_relief' },

  { id: 'b_animal', group: '受击、动物与怪物', feature: '动物普通 / 特殊指令', triggerDesc: '主人对动物伙伴下达普通或特殊指令时播放', slot: 'animal_order' },
  { id: 'b_hurt_m', group: '受击、动物与怪物', feature: '男角色掉血受击（+240ms）', triggerDesc: '男声角色掉血时播放（支持单人专属配音）', slot: 'hurt_male' },
  { id: 'b_hurt_f', group: '受击、动物与怪物', feature: '女角色掉血受击（+240ms）', triggerDesc: '女声角色掉血时播放（支持单人专属配音）', slot: 'hurt_female' },
  { id: 'b_hurt_dog', group: '受击、动物与怪物', feature: '宠物狗掉血受击（+240ms）', triggerDesc: '动物伙伴掉血时播放', slot: 'animal_hurt', externalOnly: true },
  { id: 'b_hurt_mon', group: '受击、动物与怪物', feature: '怪物掉血受击（+240ms）', triggerDesc: '怪物掉血时播放（按档案设置的受击声）', slot: 'monster_hurt', externalOnly: true },
  { id: 'b_kill', group: '受击、动物与怪物', feature: '目标 HP 归零 / 击杀（+500ms）', triggerDesc: '目标生命值归零倒下时播放', slot: 'monster_death', externalOnly: true },
  { id: 'b_act1_vhs', group: '受击、动物与怪物', feature: '报幕员 · 回合初 VHS 倒带再生', triggerDesc: '回合初满血倒带再生生效时自动播放', slot: 'act1_vhs_rewind', externalOnly: true },
  { id: 'b_act1_radio', group: '受击、动物与怪物', feature: '3F 短波收音机 · 封锁再生干扰', triggerDesc: 'KP 在先攻条点击「封再生」开启干扰时自动播放', slot: 'act1_shortwave', externalOnly: true },
  { id: 'b_act1_pump', group: '受击、动物与怪物', feature: '水泵爆裂涌水 / 浇灭火海蒸汽', triggerDesc: '水泵被打爆涌水或浇灭火海产生蒸汽时自动播放', slot: 'act1_hose_pump', externalOnly: true },

  ...PRATTLING_PATES.map((p) => ({
    id: `b_pate_${p.id}`,
    group: '自由动作 · 语音台词与吠叫' as const,
    feature: `说话 →「${p.label}」`,
    triggerDesc: `底部栏「自由 → 说话」点击后全桌播放`,
    slot: p.id,
  })),
  ...ANIMAL_BARK_OPTIONS.map((p) => ({
    id: `b_bark_${p.id}`,
    group: '自由动作 · 语音台词与吠叫' as const,
    feature: `宠物狗吠叫 →「${p.label}」`,
    triggerDesc: `动物棋子点击「吠叫」后全桌播放`,
    slot: p.id,
  })),
];

export interface SfxUserOverrides {
  /** 按槽位追加的变体（仓库文件名或 http/https 外链 URL） */
  addedVariants: Record<string, string[]>;
  /** 按槽位移除的默认变体（仅影响对应槽位，可随时恢复） */
  removedSlotFiles: Record<string, string[]>;
  /** KP 新建的自定义音效槽位（slotId -> 中文标题） */
  customSlots: Record<string, string>;
  /** 单条音频文件的中文别名覆写（fileOrUrl -> 中文名） */
  fileLabels: Record<string, string>;
}

export interface RoomSfxMetadata {
  version: 1 | 2;
  baseUrl: string;
  blockedFiles?: string[];
  addedVariants?: Record<string, string[]>;
  removedSlotFiles?: Record<string, string[]>;
  customSlots?: Record<string, string>;
  fileLabels?: Record<string, string>;
}

export interface SfxCue {
  slot: SfxSlotId;
  delayMs?: number;
  externalOnly?: boolean;
  /** 可选：精确指定本次随机抽取的文件列表（如按 PC 指定的专属受击变体） */
  files?: string[];
}

export interface SfxLogInput {
  kind: string;
  title: string;
  detail: string;
  roll?: { level?: string };
  primarySfxHandled?: boolean;
  weaponSfxSlots?: string[];
}

export interface SfxPlaybackMetric {
  planId: string;
  stepIndex: number;
  slot: string;
  url?: string;
  rawVolume: number;
  effectiveVolume: number;
  targetDelayMs: number;
  actualElapsedMs: number;
  jitterMs: number;
  source: 'external' | 'synth' | 'muted';
  ts: number;
}

export interface SfxHealthCheckReport {
  baseUrl: string;
  totalSlots: number;
  coveredSlots: number;
  emptySlots: string[];
  totalFiles: number;
  okFiles: number;
  failedFiles: Array<{ file: string; url: string; reason: string }>;
  durationMs: number;
}

export interface SfxPrefsSnapshot {
  volume: number;
  muted: boolean;
  autoplayBlocked: boolean;
}

export interface SfxDiagnosisResult {
  matchedRule: string;
  cues: SfxCue[];
}

export interface SfxTraceRecord {
  at: number;
  kind: string;
  title: string;
  detail: string;
  matchedRule: string;
  cues: SfxCue[];
}

export interface ResolvedBindingFile {
  file: string;
  sourceSlot: string;
  sourceLabel: string;
  fileLabel: string;
  isUserAdded?: boolean;
  isRemovedInSlot?: boolean;
}

export interface CatalogSfxFileEntry {
  file: string;
  label: string;
  slotId: string;
  slotLabel: string;
  group: string;
}

interface SfxManifest {
  variants?: Record<string, string[]>;
  customLabels?: Record<string, string>;
  fileLabels?: Record<string, string>;
}

export interface CustomSlotEntry {
  id: string;
  label: string;
  count: number;
  category: 'pate' | 'monster' | 'animal' | 'user' | 'other';
  isUserCreated?: boolean;
}

const KEY_VOLUME = 'mzb_sfx_volume';
const KEY_MUTED = 'mzb_sfx_muted';
const KEY_AUTOPLAY_BLOCKED = 'mzb_sfx_autoplay_blocked';
const KEY_TRACE = 'mzb_sfx_trace_v1';
const KEY_BLOCKED_FILES = 'mzb_sfx_blocked_files_v1';
const KEY_OVERRIDES = 'mzb_sfx_overrides_v2';
const MAX_TRACE_ITEMS = 25;
const MAX_PLAYBACK_METRICS = 60;
const MAX_PREWARM_POOL = 48;

const BUILTIN_ID_SET = new Set<string>(SFX_SLOTS.map((s) => s.id));
const BUILTIN_LABEL_MAP = new Map<string, string>(SFX_SLOTS.map((s) => [s.id, s.label]));
const BUILTIN_GROUP_MAP = new Map<string, SfxSlotGroup>(SFX_SLOTS.map((s) => [s.id, s.group]));

let audioCtx: AudioContext | null = null;
let cachedRoomBaseUrl = '';
let manifestLoadedForUrl = '';
let manifestVariants: Record<string, string[]> = {};
let manifestCustomLabels: Record<string, string> = {};
let manifestFileLabels: Record<string, string> = {};
let activeUiClickAudio: HTMLAudioElement | null = null;

const lastPlayedAt = new Map<string, number>();
const lastVariantIdx = new Map<string, number>();
const lastVariantTag = new Map<string, string>();
const extUrlCache = new Map<string, string | null>();

function emptyOverrides(): SfxUserOverrides {
  return {
    addedVariants: {},
    removedSlotFiles: {},
    customSlots: {},
    fileLabels: {},
  };
}

function sanitizeStringArrayMap(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || !Array.isArray(v)) continue;
    const clean = Array.from(
      new Set(v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()))
    );
    if (clean.length > 0) out[key] = clean;
  }
  return out;
}

function sanitizeStringMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || typeof v !== 'string') continue;
    const val = v.trim();
    if (val) out[key] = val;
  }
  return out;
}

function sanitizeOverrides(raw?: Partial<SfxUserOverrides> | null): SfxUserOverrides {
  if (!raw || typeof raw !== 'object') return emptyOverrides();
  return {
    addedVariants: sanitizeStringArrayMap(raw.addedVariants),
    removedSlotFiles: sanitizeStringArrayMap(raw.removedSlotFiles),
    customSlots: sanitizeStringMap(raw.customSlots),
    fileLabels: sanitizeStringMap(raw.fileLabels),
  };
}

let overridesCache: SfxUserOverrides | null = null;

function loadOverrides(): SfxUserOverrides {
  if (overridesCache) return overridesCache;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(KEY_OVERRIDES);
      if (raw) {
        overridesCache = sanitizeOverrides(JSON.parse(raw) as Partial<SfxUserOverrides>);
        return overridesCache;
      }
    }
  } catch {
    // ignore storage errors
  }
  overridesCache = emptyOverrides();
  return overridesCache;
}

function persistOverrides(next: SfxUserOverrides): void {
  overridesCache = sanitizeOverrides(next);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(KEY_OVERRIDES, JSON.stringify(overridesCache));
    }
  } catch {
    // ignore storage errors
  }
}

export function getSfxUserOverrides(): SfxUserOverrides {
  const cur = loadOverrides();
  return {
    addedVariants: { ...cur.addedVariants },
    removedSlotFiles: { ...cur.removedSlotFiles },
    customSlots: { ...cur.customSlots },
    fileLabels: { ...cur.fileLabels },
  };
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

let memoryFallbackVolume = 0.35;
let memoryFallbackMuted = false;
let memoryFallbackAutoplayBlocked = false;

export function getSfxVolume(): number {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const raw = localStorage.getItem(KEY_VOLUME);
      if (raw !== null) {
        const n = Number(raw);
        if (Number.isFinite(n)) {
          memoryFallbackVolume = Math.max(0, Math.min(1, n));
        }
      }
    }
  } catch {
    // ignore
  }
  return memoryFallbackVolume;
}

export function isSfxMuted(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const raw = localStorage.getItem(KEY_MUTED);
      if (raw !== null) {
        memoryFallbackMuted = raw === '1';
      }
    }
  } catch {
    // ignore
  }
  return memoryFallbackMuted;
}

export function isSfxAutoplayBlocked(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const raw = localStorage.getItem(KEY_AUTOPLAY_BLOCKED);
      if (raw !== null) {
        memoryFallbackAutoplayBlocked = raw === '1';
      }
    }
  } catch {
    // ignore
  }
  return memoryFallbackAutoplayBlocked;
}

type SfxPrefsListener = (prefs: SfxPrefsSnapshot) => void;
const localPrefsListeners = new Set<SfxPrefsListener>();
let sfxPrefsBc: BroadcastChannel | null = null;
let sfxPrefsStorageBound = false;

export function getSfxPrefsSnapshot(): SfxPrefsSnapshot {
  return {
    volume: getSfxVolume(),
    muted: isSfxMuted(),
    autoplayBlocked: isSfxAutoplayBlocked(),
  };
}

function notifySfxPrefsChanged(broadcastToOtherFrames = true): void {
  const snap = getSfxPrefsSnapshot();
  for (const fn of localPrefsListeners) {
    try {
      fn(snap);
    } catch {
      // ignore
    }
  }
  if (broadcastToOtherFrames && typeof BroadcastChannel !== 'undefined') {
    try {
      if (!sfxPrefsBc) {
        sfxPrefsBc = new BroadcastChannel('mzb_sfx_prefs_v1');
      }
      sfxPrefsBc.postMessage(snap);
    } catch {
      // ignore
    }
  }
}

function ensureSfxPrefsInterFrameSync(): void {
  if (sfxPrefsStorageBound || typeof window === 'undefined') return;
  sfxPrefsStorageBound = true;
  window.addEventListener('storage', (ev) => {
    if (
      ev.key === KEY_VOLUME ||
      ev.key === KEY_MUTED ||
      ev.key === KEY_AUTOPLAY_BLOCKED
    ) {
      notifySfxPrefsChanged(false);
    }
  });
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      if (!sfxPrefsBc) {
        sfxPrefsBc = new BroadcastChannel('mzb_sfx_prefs_v1');
      }
      sfxPrefsBc.onmessage = () => {
        notifySfxPrefsChanged(false);
      };
    } catch {
      // ignore
    }
  }
}

export function subscribeSfxPrefsChange(listener: SfxPrefsListener): () => void {
  ensureSfxPrefsInterFrameSync();
  localPrefsListeners.add(listener);
  return () => {
    localPrefsListeners.delete(listener);
  };
}

export function setSfxAutoplayBlocked(blocked: boolean): void {
  const prev = isSfxAutoplayBlocked();
  if (prev === blocked) return;
  memoryFallbackAutoplayBlocked = blocked;
  try {
    if (typeof localStorage !== 'undefined') {
      if (blocked) {
        localStorage.setItem(KEY_AUTOPLAY_BLOCKED, '1');
      } else {
        localStorage.removeItem(KEY_AUTOPLAY_BLOCKED);
      }
    }
  } catch {
    // ignore
  }
  notifySfxPrefsChanged(true);
}

export function setSfxVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, vol));
  memoryFallbackVolume = clamped;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(KEY_VOLUME, String(clamped));
    }
  } catch {
    // ignore
  }
  notifySfxPrefsChanged(true);
}

export function setSfxMuted(muted: boolean): void {
  memoryFallbackMuted = muted;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(KEY_MUTED, muted ? '1' : '0');
    }
  } catch {
    // ignore
  }
  notifySfxPrefsChanged(true);
}

/** 在用户手势回调中解锁浏览器音频上下文并清除自动播放拦截警告 */
export function unlockSfxAudioGesture(): void {
  getAudioContext();
  setSfxAutoplayBlocked(false);
}

export const SYNTH_ONLY_SENTINEL = '__SYNTH__';

export function getBundledSfxBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const basePath = window.location.pathname.replace(/[^/]*$/, '');
  return `${window.location.origin}${basePath}sfx_pack/`;
}

export function normalizeSfxBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === SYNTH_ONLY_SENTINEL) return SYNTH_ONLY_SENTINEL;
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export function getEffectiveSfxBaseUrl(): string {
  if (cachedRoomBaseUrl === SYNTH_ONLY_SENTINEL) return '';
  return cachedRoomBaseUrl || getBundledSfxBaseUrl();
}

export function setCachedRoomSfxBaseUrl(url: string): void {
  const next = normalizeSfxBaseUrl(url);
  if (next !== cachedRoomBaseUrl) {
    cachedRoomBaseUrl = next;
    manifestLoadedForUrl = '';
    manifestVariants = {};
    manifestCustomLabels = {};
    manifestFileLabels = {};
    extUrlCache.clear();
    lastVariantIdx.clear();
    lastVariantTag.clear();
  }
}

export function getCachedRoomSfxBaseUrl(): string {
  return cachedRoomBaseUrl;
}

export function getSlotDisplayLabel(slot: string): string {
  const ov = loadOverrides();
  return ov.customSlots[slot] ?? BUILTIN_LABEL_MAP.get(slot) ?? manifestCustomLabels[slot] ?? slot;
}

export function getSfxFileLabel(file: string): string {
  const ov = loadOverrides();
  if (ov.fileLabels[file]) return ov.fileLabels[file];
  if (manifestFileLabels[file]) return manifestFileLabels[file];
  if (/^https?:\/\//i.test(file)) {
    const tail = file.split('/').pop() ?? file;
    return tail.slice(0, 32);
  }
  return file;
}

export function getMergedSourceSlots(slot: string): string[] {
  return MERGED_SLOT_POOLS[slot]?.sources ?? [slot];
}

let blockedFilesCache: Set<string> | null = null;

function loadBlockedFilesSet(): Set<string> {
  if (blockedFilesCache) return blockedFilesCache;
  const set = new Set<string>();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(KEY_BLOCKED_FILES);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string' && item.trim()) set.add(item);
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  blockedFilesCache = set;
  return set;
}

function persistBlockedFilesSet(set: Set<string>): void {
  blockedFilesCache = set;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(KEY_BLOCKED_FILES, JSON.stringify(Array.from(set)));
    }
  } catch {
    // ignore storage errors
  }
}

export function getBlockedSfxFiles(): string[] {
  return Array.from(loadBlockedFilesSet());
}

export function isSfxFileBlocked(file: string): boolean {
  return loadBlockedFilesSet().has(file);
}

export function setSfxFileBlocked(file: string, blocked: boolean): string[] {
  const next = new Set(loadBlockedFilesSet());
  if (blocked) next.add(file);
  else next.delete(file);
  persistBlockedFilesSet(next);
  return Array.from(next);
}

export function clearBlockedSfxFiles(): string[] {
  const next = new Set<string>();
  persistBlockedFilesSet(next);
  return [];
}

/** 构造同步到 OBR 房间的轻量元数据载荷 */
function buildRoomSfxPayload(): RoomSfxMetadata {
  const ov = loadOverrides();
  const payload: RoomSfxMetadata = {
    version: 2,
    baseUrl: cachedRoomBaseUrl,
    blockedFiles: getBlockedSfxFiles(),
  };
  if (Object.keys(ov.addedVariants).length > 0) payload.addedVariants = ov.addedVariants;
  if (Object.keys(ov.removedSlotFiles).length > 0) payload.removedSlotFiles = ov.removedSlotFiles;
  if (Object.keys(ov.customSlots).length > 0) payload.customSlots = ov.customSlots;
  if (Object.keys(ov.fileLabels).length > 0) payload.fileLabels = ov.fileLabels;
  return payload;
}

export async function syncRoomSfxMetadataToObr(): Promise<void> {
  if (!OBR.isAvailable) return;
  await OBR.room.setMetadata({
    [META_KEYS.ROOM_SFX]: buildRoomSfxPayload(),
  });
}

export async function saveRoomSfxOverrides(next: SfxUserOverrides, syncObr = false): Promise<SfxUserOverrides> {
  persistOverrides(next);
  if (syncObr) {
    await syncRoomSfxMetadataToObr();
  }
  return getSfxUserOverrides();
}

export async function addVariantToSfxSlot(
  slot: string,
  fileOrUrl: string,
  customLabel?: string,
  syncObr = false
): Promise<SfxUserOverrides> {
  const cleanFile = fileOrUrl.trim();
  if (!cleanFile) return getSfxUserOverrides();
  const ov = getSfxUserOverrides();
  // 若该文件之前在本槽被移除，则恢复它
  const rem = (ov.removedSlotFiles[slot] ?? []).filter((f) => f !== cleanFile);
  if (rem.length > 0) ov.removedSlotFiles[slot] = rem;
  else delete ov.removedSlotFiles[slot];

  // 如果不在默认清单里，则加入 addedVariants
  const baseFiles = manifestVariants[slot] ?? [];
  if (!baseFiles.includes(cleanFile)) {
    const cur = ov.addedVariants[slot] ?? [];
    if (!cur.includes(cleanFile)) {
      ov.addedVariants[slot] = [...cur, cleanFile];
    }
  }
  if (customLabel && customLabel.trim()) {
    ov.fileLabels[cleanFile] = customLabel.trim();
  }
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function removeVariantFromSfxSlot(
  slot: string,
  fileOrUrl: string,
  syncObr = false
): Promise<SfxUserOverrides> {
  const cleanFile = fileOrUrl.trim();
  const ov = getSfxUserOverrides();
  const added = ov.addedVariants[slot] ?? [];
  if (added.includes(cleanFile)) {
    const nextAdded = added.filter((f) => f !== cleanFile);
    if (nextAdded.length > 0) ov.addedVariants[slot] = nextAdded;
    else delete ov.addedVariants[slot];
  } else {
    const rem = ov.removedSlotFiles[slot] ?? [];
    if (!rem.includes(cleanFile)) {
      ov.removedSlotFiles[slot] = [...rem, cleanFile];
    }
  }
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function restoreVariantInSfxSlot(
  slot: string,
  fileOrUrl: string,
  syncObr = false
): Promise<SfxUserOverrides> {
  const cleanFile = fileOrUrl.trim();
  const ov = getSfxUserOverrides();
  const rem = (ov.removedSlotFiles[slot] ?? []).filter((f) => f !== cleanFile);
  if (rem.length > 0) ov.removedSlotFiles[slot] = rem;
  else delete ov.removedSlotFiles[slot];
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function restoreSfxSlotDefaults(slot: string, syncObr = false): Promise<SfxUserOverrides> {
  const ov = getSfxUserOverrides();
  delete ov.addedVariants[slot];
  delete ov.removedSlotFiles[slot];
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function setSfxFileLabelOverride(
  fileOrUrl: string,
  label: string,
  syncObr = false
): Promise<SfxUserOverrides> {
  const ov = getSfxUserOverrides();
  const trimmed = label.trim();
  if (trimmed) ov.fileLabels[fileOrUrl] = trimmed;
  else delete ov.fileLabels[fileOrUrl];
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function createUserSfxSlot(label: string, syncObr = false): Promise<{ slotId: string; overrides: SfxUserOverrides }> {
  const cleanLabel = label.trim() || '自定义音效';
  const ov = getSfxUserOverrides();
  let idx = Object.keys(ov.customSlots).length + 1;
  let slotId = `user_sfx_${idx}`;
  while (ov.customSlots[slotId] || BUILTIN_ID_SET.has(slotId) || manifestVariants[slotId]) {
    idx += 1;
    slotId = `user_sfx_${idx}`;
  }
  ov.customSlots[slotId] = cleanLabel;
  const saved = await saveRoomSfxOverrides(ov, syncObr);
  return { slotId, overrides: saved };
}

export async function renameUserSfxSlot(
  slotId: string,
  nextLabel: string,
  syncObr = false
): Promise<SfxUserOverrides> {
  const ov = getSfxUserOverrides();
  const trimmed = nextLabel.trim();
  if (trimmed) ov.customSlots[slotId] = trimmed;
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function deleteUserSfxSlot(slotId: string, syncObr = false): Promise<SfxUserOverrides> {
  const ov = getSfxUserOverrides();
  delete ov.customSlots[slotId];
  delete ov.addedVariants[slotId];
  delete ov.removedSlotFiles[slotId];
  return saveRoomSfxOverrides(ov, syncObr);
}

export async function resetAllSfxOverrides(syncObr = false): Promise<SfxUserOverrides> {
  clearBlockedSfxFiles();
  return saveRoomSfxOverrides(emptyOverrides(), syncObr);
}

export function exportSfxConfigJson(): string {
  const ov = getSfxUserOverrides();
  return JSON.stringify(
    {
      version: 2,
      blockedFiles: getBlockedSfxFiles(),
      ...ov,
    },
    null,
    2
  );
}

export async function importSfxConfigJson(raw: string, syncObr = false): Promise<SfxUserOverrides> {
  const parsed = JSON.parse(raw) as Partial<RoomSfxMetadata>;
  if (Array.isArray(parsed.blockedFiles)) {
    persistBlockedFilesSet(
      new Set(parsed.blockedFiles.filter((f): f is string => typeof f === 'string' && f.trim().length > 0))
    );
  }
  const ov = sanitizeOverrides(parsed);
  return saveRoomSfxOverrides(ov, syncObr);
}

export function getBindingResolvedFiles(slot: string, includeRemoved = false): ResolvedBindingFile[] {
  const sources = getMergedSourceSlots(slot);
  const ov = loadOverrides();
  const out: ResolvedBindingFile[] = [];
  const seen = new Set<string>();

  for (const srcId of sources) {
    const label = getSlotDisplayLabel(srcId);
    const removedSet = new Set(ov.removedSlotFiles[srcId] ?? []);
    const baseFiles = manifestVariants[srcId] ?? [];
    for (const file of baseFiles) {
      const isRemovedInSlot = removedSet.has(file);
      if (isRemovedInSlot && !includeRemoved) continue;
      if (seen.has(file)) continue;
      seen.add(file);
      out.push({
        file,
        sourceSlot: srcId,
        sourceLabel: label,
        fileLabel: getSfxFileLabel(file),
        isUserAdded: false,
        isRemovedInSlot,
      });
    }
    const addedFiles = ov.addedVariants[srcId] ?? [];
    for (const file of addedFiles) {
      if (seen.has(file)) continue;
      seen.add(file);
      out.push({
        file,
        sourceSlot: srcId,
        sourceLabel: label,
        fileLabel: getSfxFileLabel(file),
        isUserAdded: true,
        isRemovedInSlot: false,
      });
    }
  }
  return out;
}

function collectMergedVariants(slot: string): string[] {
  const blocked = loadBlockedFilesSet();
  const ov = loadOverrides();
  const sources = getMergedSourceSlots(slot);
  const out: string[] = [];
  const seen = new Set<string>();

  for (const srcId of sources) {
    const removedSet = new Set(ov.removedSlotFiles[srcId] ?? []);
    const baseArr = manifestVariants[srcId] ?? [];
    for (const f of baseArr) {
      if (blocked.has(f) || removedSet.has(f) || seen.has(f)) continue;
      seen.add(f);
      out.push(f);
    }
    const addedArr = ov.addedVariants[srcId] ?? [];
    for (const f of addedArr) {
      if (blocked.has(f) || seen.has(f)) continue;
      seen.add(f);
      out.push(f);
    }
  }
  return out;
}

export function getSlotVariantCount(slot: string): number {
  return collectMergedVariants(slot).length;
}

export function getLastVariantTag(slot: string): string | undefined {
  return lastVariantTag.get(slot);
}

/** 列出当前仓库清单与用户自添的全部音频文件（供「跨槽添加音效」和「给 PC 指定受击音」挑选） */
export function getAllAvailableSfxFiles(): CatalogSfxFileEntry[] {
  const ov = loadOverrides();
  const out: CatalogSfxFileEntry[] = [];
  const seen = new Set<string>();

  // 1. 先按 SFX_SLOTS 顺序收录全部内置槽位文件
  for (const meta of SFX_SLOTS) {
    const files = [...(manifestVariants[meta.id] ?? []), ...(ov.addedVariants[meta.id] ?? [])];
    for (const file of files) {
      if (seen.has(file)) continue;
      seen.add(file);
      out.push({
        file,
        label: getSfxFileLabel(file),
        slotId: meta.id,
        slotLabel: meta.label,
        group: meta.group,
      });
    }
  }

  // 2. 收录唤声泥颅与用户新建槽位中的文件
  const extraSlots = new Set<string>([
    ...Object.keys(manifestVariants),
    ...Object.keys(ov.customSlots),
    ...Object.keys(ov.addedVariants),
  ]);
  for (const slotId of extraSlots) {
    if (BUILTIN_ID_SET.has(slotId) || ANIMAL_BARK_ID_SET.has(slotId)) continue;
    const files = [...(manifestVariants[slotId] ?? []), ...(ov.addedVariants[slotId] ?? [])];
    const slotLabel = getSlotDisplayLabel(slotId);
    const group = PRATTLING_PATE_ID_SET.has(slotId)
      ? '唤声泥颅'
      : ov.customSlots[slotId]
      ? '自定义槽位'
      : '其他音板';
    for (const file of files) {
      if (seen.has(file)) continue;
      seen.add(file);
      out.push({
        file,
        label: getSfxFileLabel(file),
        slotId,
        slotLabel,
        group,
      });
    }
  }

  return out;
}

export function getCustomSlotEntries(): CustomSlotEntry[] {
  const ov = loadOverrides();
  const entries: CustomSlotEntry[] = [];
  const added = new Set<string>();

  // 1. 唤声泥颅（保留）
  for (const p of PRATTLING_PATES) {
    const cnt = getSlotVariantCount(p.id);
    if (cnt > 0 || (manifestVariants[p.id]?.length ?? 0) > 0) {
      added.add(p.id);
      entries.push({
        id: p.id,
        label: p.label,
        count: Math.max(cnt, manifestVariants[p.id]?.length ?? 0),
        category: 'pate',
      });
    }
  }

  // 2. 怪物音效库 + 模拟恐怖与第一战专属拟音（内置槽位）
  for (const meta of SFX_SLOTS) {
    if (meta.group === '怪物音效库' || meta.group === '模拟恐怖与第一战') {
      added.add(meta.id);
      entries.push({
        id: meta.id,
        label: meta.label,
        count: getSlotVariantCount(meta.id),
        category: 'monster',
      });
    }
  }

  // 3. 宠物狗发声与受击
  for (const slotId of ['animal_bark', 'animal_hurt', 'animal_order']) {
    if (!added.has(slotId)) {
      added.add(slotId);
      entries.push({
        id: slotId,
        label: getSlotDisplayLabel(slotId),
        count: getSlotVariantCount(slotId),
        category: 'animal',
      });
    }
  }

  // 4. KP 新建的自定义槽位
  for (const [id, label] of Object.entries(ov.customSlots)) {
    if (added.has(id)) continue;
    added.add(id);
    entries.push({
      id,
      label,
      count: getSlotVariantCount(id),
      category: 'user',
      isUserCreated: true,
    });
  }

  // 5. 清单中其他未归类槽位
  for (const [id, files] of Object.entries(manifestVariants)) {
    if (added.has(id) || BUILTIN_ID_SET.has(id) || ANIMAL_BARK_ID_SET.has(id) || !files || files.length === 0) {
      continue;
    }
    added.add(id);
    entries.push({
      id,
      label: getSlotDisplayLabel(id),
      count: getSlotVariantCount(id),
      category: 'other',
    });
  }

  const order: Record<CustomSlotEntry['category'], number> = {
    monster: 0,
    user: 1,
    animal: 2,
    pate: 3,
    other: 4,
  };
  entries.sort((a, b) => {
    const co = order[a.category] - order[b.category];
    if (co !== 0) return co;
    return a.label.localeCompare(b.label, 'zh-CN');
  });
  return entries;
}

export function getSlotGroupName(slotId: string): string {
  const ov = loadOverrides();
  if (ov.customSlots[slotId]) return '自定义槽位';
  return BUILTIN_GROUP_MAP.get(slotId) ?? (PRATTLING_PATE_ID_SET.has(slotId) ? '唤声泥颅' : '其他');
}

export function getRecentSfxTraces(): SfxTraceRecord[] {
  try {
    const raw = localStorage.getItem(KEY_TRACE);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as SfxTraceRecord[]) : [];
  } catch {
    return [];
  }
}

export function clearRecentSfxTraces(): void {
  try {
    localStorage.removeItem(KEY_TRACE);
  } catch {
    // ignore
  }
}

function appendSfxTrace(record: SfxTraceRecord): void {
  try {
    const prev = getRecentSfxTraces();
    const next = [record, ...prev].slice(0, MAX_TRACE_ITEMS);
    localStorage.setItem(KEY_TRACE, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export async function reloadRoomSfxManifest(force = false): Promise<void> {
  const base = getEffectiveSfxBaseUrl();
  if (!base) {
    manifestVariants = {};
    manifestCustomLabels = {};
    manifestFileLabels = {};
    manifestLoadedForUrl = '';
    return;
  }
  if (!force && manifestLoadedForUrl === base) return;
  manifestLoadedForUrl = base;
  if (force) {
    extUrlCache.clear();
  }
  try {
    const resp = await fetch(`${base}manifest.json`, { cache: 'no-store' });
    if (!resp.ok) {
      manifestVariants = {};
      manifestCustomLabels = {};
      manifestFileLabels = {};
      return;
    }
    const data = (await resp.json()) as SfxManifest;
    manifestVariants = sanitizeStringArrayMap(data?.variants);
    manifestCustomLabels = sanitizeStringMap(data?.customLabels);
    manifestFileLabels = sanitizeStringMap(data?.fileLabels);
  } catch {
    manifestVariants = {};
    manifestCustomLabels = {};
    manifestFileLabels = {};
  }
}

export async function refreshRoomSfxConfig(): Promise<string> {
  if (!OBR.isAvailable) return cachedRoomBaseUrl;
  try {
    const meta = await OBR.room.getMetadata();
    const cfg = meta[META_KEYS.ROOM_SFX] as RoomSfxMetadata | undefined;
    const next = normalizeSfxBaseUrl(cfg?.baseUrl ?? '');
    setCachedRoomSfxBaseUrl(next);
    if (Array.isArray(cfg?.blockedFiles)) {
      persistBlockedFilesSet(
        new Set(cfg.blockedFiles.filter((f): f is string => typeof f === 'string' && f.trim().length > 0))
      );
    }
    if (cfg && (cfg.version === 2 || cfg.addedVariants || cfg.removedSlotFiles || cfg.customSlots || cfg.fileLabels)) {
      persistOverrides(sanitizeOverrides(cfg));
    }
    await reloadRoomSfxManifest(false);
    return next;
  } catch {
    return cachedRoomBaseUrl;
  }
}

export async function saveRoomSfxBaseUrl(rawUrl: string): Promise<string> {
  const clean = normalizeSfxBaseUrl(rawUrl);
  setCachedRoomSfxBaseUrl(clean);
  if (OBR.isAvailable) {
    await syncRoomSfxMetadataToObr();
  }
  await reloadRoomSfxManifest(true);
  return clean;
}

export async function saveRoomBlockedSfxFiles(files: string[]): Promise<void> {
  const cleanList = Array.from(new Set(files.filter((f) => typeof f === 'string' && f.trim().length > 0)));
  persistBlockedFilesSet(new Set(cleanList));
  if (OBR.isAvailable) {
    await syncRoomSfxMetadataToObr();
  }
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function tone(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    type: OscillatorType;
    freq: number;
    endFreq?: number;
    start: number;
    dur: number;
    gain: number;
  }
): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freq, opts.start);
  if (typeof opts.endFreq === 'number') {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), opts.start + opts.dur);
  }
  g.gain.setValueAtTime(0.0001, opts.start);
  g.gain.linearRampToValueAtTime(opts.gain, opts.start + Math.min(0.01, opts.dur * 0.2));
  g.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);
  osc.connect(g);
  g.connect(master);
  osc.start(opts.start);
  osc.stop(opts.start + opts.dur + 0.02);
}

function noiseBurst(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    start: number;
    dur: number;
    gain: number;
    filterType: BiquadFilterType;
    freq: number;
    endFreq?: number;
    q?: number;
  }
): void {
  const src = ctx.createBufferSource();
  src.buffer = createNoiseBuffer(ctx, opts.dur + 0.02);
  const flt = ctx.createBiquadFilter();
  flt.type = opts.filterType;
  flt.frequency.setValueAtTime(opts.freq, opts.start);
  if (typeof opts.endFreq === 'number') {
    flt.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), opts.start + opts.dur);
  }
  if (opts.q) flt.Q.setValueAtTime(opts.q, opts.start);

  const g = ctx.createGain();
  g.gain.setValueAtTime(opts.gain, opts.start);
  g.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);

  src.connect(flt);
  flt.connect(g);
  g.connect(master);
  src.start(opts.start);
  src.stop(opts.start + opts.dur + 0.02);
}

/** 内置复古 Web Audio 合成器（未配置外链或单文件缺失时无缝兜底） */
function playSynthSlot(slot: string, volume: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.005;
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0.001, volume * 0.65), now);
  master.connect(ctx.destination);
  const jitter = 0.94 + Math.random() * 0.12;

  const target = MERGED_SLOT_POOLS[slot]?.fallback ?? slot;

  switch (target) {
    case 'ui_click':
      tone(ctx, master, { type: 'square', freq: 920, endFreq: 480, start: now, dur: 0.028, gain: 0.16 });
      break;
    case 'ui_error':
      tone(ctx, master, { type: 'sawtooth', freq: 185, endFreq: 165, start: now, dur: 0.14, gain: 0.28 });
      tone(ctx, master, { type: 'square', freq: 138, endFreq: 128, start: now + 0.05, dur: 0.15, gain: 0.24 });
      break;
    case 'clippy_pop':
      tone(ctx, master, { type: 'triangle', freq: 660, endFreq: 880, start: now, dur: 0.06, gain: 0.3 });
      tone(ctx, master, { type: 'triangle', freq: 1046, endFreq: 1175, start: now + 0.065, dur: 0.075, gain: 0.26 });
      break;
    case 'turn_start':
      tone(ctx, master, { type: 'sine', freq: 1046.5, endFreq: 1040, start: now, dur: 0.24, gain: 0.32 });
      tone(ctx, master, { type: 'triangle', freq: 1567.98, endFreq: 1560, start: now + 0.02, dur: 0.28, gain: 0.18 });
      break;
    case 'dice_roll':
      [0, 0.048, 0.095, 0.145].forEach((off, idx) => {
        const f = 1200 + ((idx * 310) % 700);
        noiseBurst(ctx, master, {
          start: now + off,
          dur: 0.032,
          gain: 0.32 - idx * 0.04,
          filterType: 'bandpass',
          freq: f,
          q: 3.2,
        });
      });
      break;
    case 'roll_crit':
      [0, 0.24, 0.36, 0.49, 0.74, 1.15, 1.36].forEach((off, idx) => {
        const f = idx >= 5 ? 215 : 195;
        tone(ctx, master, { type: 'triangle', freq: f, endFreq: 95, start: now + off, dur: 0.065, gain: 0.65 });
        noiseBurst(ctx, master, { start: now + off, dur: 0.03, gain: 0.45, filterType: 'bandpass', freq: 720, q: 2.2 });
      });
      break;
    case 'roll_fumble':
      tone(ctx, master, { type: 'sawtooth', freq: 293.66, endFreq: 288, start: now, dur: 0.24, gain: 0.24 });
      tone(ctx, master, { type: 'sawtooth', freq: 277.18, endFreq: 271, start: now + 0.26, dur: 0.24, gain: 0.24 });
      tone(ctx, master, { type: 'sawtooth', freq: 261.63, endFreq: 255, start: now + 0.52, dur: 0.24, gain: 0.25 });
      tone(ctx, master, { type: 'sawtooth', freq: 246.94, endFreq: 218, start: now + 0.78, dur: 0.62, gain: 0.28 });
      break;
    case 'gun_handgun':
      noiseBurst(ctx, master, { start: now, dur: 0.14, gain: 0.72, filterType: 'bandpass', freq: 1450 * jitter, endFreq: 320, q: 0.9 });
      tone(ctx, master, { type: 'triangle', freq: 210 * jitter, endFreq: 48, start: now, dur: 0.09, gain: 0.65 });
      break;
    case 'gun_rifle':
      noiseBurst(ctx, master, { start: now, dur: 0.22, gain: 0.85, filterType: 'highpass', freq: 420 * jitter, endFreq: 180 });
      tone(ctx, master, { type: 'sawtooth', freq: 260 * jitter, endFreq: 42, start: now, dur: 0.13, gain: 0.6 });
      break;
    case 'gun_shotgun':
      noiseBurst(ctx, master, { start: now, dur: 0.24, gain: 0.95, filterType: 'bandpass', freq: 1900 * jitter, endFreq: 280, q: 0.6 });
      tone(ctx, master, { type: 'triangle', freq: 185 * jitter, endFreq: 38, start: now, dur: 0.18, gain: 0.85 });
      break;
    case 'gun_suppress':
      [0, 0.09, 0.18].forEach((off) => {
        noiseBurst(ctx, master, { start: now + off, dur: 0.08, gain: 0.75, filterType: 'bandpass', freq: 1650 * jitter, endFreq: 280, q: 0.9 });
      });
      break;
    case 'gun_reload':
      noiseBurst(ctx, master, { start: now, dur: 0.04, gain: 0.38, filterType: 'bandpass', freq: 2400, q: 4 });
      noiseBurst(ctx, master, { start: now + 0.11, dur: 0.055, gain: 0.45, filterType: 'bandpass', freq: 1750, q: 3.5 });
      tone(ctx, master, { type: 'square', freq: 720, endFreq: 980, start: now + 0.11, dur: 0.04, gain: 0.18 });
      break;
    case 'gun_empty':
    case 'light_toggle':
      noiseBurst(ctx, master, { start: now, dur: 0.028, gain: 0.48, filterType: 'highpass', freq: 2200 });
      tone(ctx, master, { type: 'square', freq: 1350, endFreq: 600, start: now, dur: 0.025, gain: 0.22 });
      break;
    case 'melee_blunt':
    case 'melee_stagger':
      noiseBurst(ctx, master, { start: now, dur: 0.11, gain: 0.62, filterType: 'lowpass', freq: 680, endFreq: 140 });
      tone(ctx, master, { type: 'sine', freq: 155, endFreq: 44, start: now, dur: 0.12, gain: 0.76 });
      break;
    case 'melee_slash':
    case 'melee_dodge':
    case 'fx_throw':
      noiseBurst(ctx, master, { start: now, dur: 0.13, gain: 0.68, filterType: 'bandpass', freq: 2800, endFreq: 950, q: 1.8 });
      tone(ctx, master, { type: 'sawtooth', freq: 920, endFreq: 310, start: now, dur: 0.08, gain: 0.22 });
      break;
    case 'melee_pierce':
      noiseBurst(ctx, master, { start: now, dur: 0.08, gain: 0.7, filterType: 'highpass', freq: 1700 });
      tone(ctx, master, { type: 'triangle', freq: 420, endFreq: 95, start: now, dur: 0.09, gain: 0.52 });
      break;
    case 'melee_unarmed':
      noiseBurst(ctx, master, { start: now, dur: 0.085, gain: 0.55, filterType: 'lowpass', freq: 520, endFreq: 120 });
      tone(ctx, master, { type: 'sine', freq: 130, endFreq: 38, start: now, dur: 0.1, gain: 0.8 });
      break;
    case 'melee_bite':
      noiseBurst(ctx, master, { start: now, dur: 0.07, gain: 0.68, filterType: 'bandpass', freq: 1350, q: 2.2 });
      noiseBurst(ctx, master, { start: now + 0.05, dur: 0.09, gain: 0.58, filterType: 'lowpass', freq: 720 });
      tone(ctx, master, { type: 'sawtooth', freq: 165, endFreq: 75, start: now, dur: 0.11, gain: 0.35 });
      break;
    case 'melee_clash':
    case 'equip_draw':
    case 'ready_lock':
      tone(ctx, master, { type: 'triangle', freq: 1850 * jitter, endFreq: 1120, start: now, dur: 0.16, gain: 0.36 });
      tone(ctx, master, { type: 'sine', freq: 2680 * jitter, endFreq: 1940, start: now, dur: 0.22, gain: 0.24 });
      noiseBurst(ctx, master, { start: now, dur: 0.055, gain: 0.42, filterType: 'highpass', freq: 2600 });
      break;
    case 'weapon_drop':
      tone(ctx, master, { type: 'triangle', freq: 860, endFreq: 410, start: now, dur: 0.07, gain: 0.32 });
      noiseBurst(ctx, master, { start: now + 0.055, dur: 0.06, gain: 0.36, filterType: 'bandpass', freq: 1850, q: 2.5 });
      break;
    case 'weapon_pickup':
    case 'use_item_bind':
    case 'move_stance':
      tone(ctx, master, { type: 'triangle', freq: 460, endFreq: 820, start: now, dur: 0.06, gain: 0.28 });
      tone(ctx, master, { type: 'sine', freq: 920, endFreq: 1180, start: now + 0.055, dur: 0.07, gain: 0.22 });
      break;
    case 'move_tactical':
    case 'move_water':
      noiseBurst(ctx, master, { start: now, dur: 0.09, gain: 0.38, filterType: 'bandpass', freq: 950, q: 1.6 });
      noiseBurst(ctx, master, { start: now + 0.11, dur: 0.08, gain: 0.32, filterType: 'bandpass', freq: 1150, q: 1.6 });
      break;
    case 'env_break':
    case 'fx_explosion':
      noiseBurst(ctx, master, { start: now, dur: 0.24, gain: 0.78, filterType: 'bandpass', freq: 2100, endFreq: 420, q: 0.7 });
      tone(ctx, master, { type: 'sawtooth', freq: 160, endFreq: 45, start: now, dur: 0.18, gain: 0.62 });
      break;
    case 'fx_fire':
    case 'fx_extinguish':
      noiseBurst(ctx, master, { start: now, dur: 0.32, gain: 0.52, filterType: 'bandpass', freq: 1400, endFreq: 600, q: 0.8 });
      break;
    case 'fx_electric':
      noiseBurst(ctx, master, { start: now, dur: 0.18, gain: 0.55, filterType: 'highpass', freq: 3200 });
      tone(ctx, master, { type: 'sawtooth', freq: 620, endFreq: 1200, start: now, dur: 0.14, gain: 0.25 });
      break;
    case 'door_action':
      tone(ctx, master, { type: 'sawtooth', freq: 140, endFreq: 95, start: now, dur: 0.18, gain: 0.28 });
      noiseBurst(ctx, master, { start: now + 0.12, dur: 0.06, gain: 0.35, filterType: 'lowpass', freq: 620 });
      break;
    case 'animal_order':
      tone(ctx, master, { type: 'sine', freq: 1480, endFreq: 2150, start: now, dur: 0.16, gain: 0.28 });
      tone(ctx, master, { type: 'sine', freq: 2150, endFreq: 1760, start: now + 0.16, dur: 0.14, gain: 0.24 });
      break;
    case 'heal_relief':
      tone(ctx, master, { type: 'sine', freq: 392, endFreq: 523.25, start: now, dur: 0.14, gain: 0.26 });
      tone(ctx, master, { type: 'triangle', freq: 587.33, endFreq: 783.99, start: now + 0.1, dur: 0.18, gain: 0.22 });
      break;
    case 'hurt_male':
      tone(ctx, master, { type: 'sawtooth', freq: 155 * jitter, endFreq: 98, start: now, dur: 0.22, gain: 0.34 });
      noiseBurst(ctx, master, { start: now, dur: 0.16, gain: 0.18, filterType: 'bandpass', freq: 540, q: 2.8 });
      break;
    case 'hurt_female':
      tone(ctx, master, { type: 'triangle', freq: 410 * jitter, endFreq: 265, start: now, dur: 0.19, gain: 0.36 });
      noiseBurst(ctx, master, { start: now, dur: 0.13, gain: 0.15, filterType: 'bandpass', freq: 1200, q: 2.4 });
      break;
    case 'stress_alert':
    case 'stress_male':
    case 'stress_female':
      tone(ctx, master, { type: 'sine', freq: 92, endFreq: 68, start: now, dur: 0.18, gain: 0.65 });
      tone(ctx, master, { type: 'sine', freq: 96, endFreq: 62, start: now + 0.22, dur: 0.22, gain: 0.7 });
      tone(ctx, master, { type: 'sawtooth', freq: 440, endFreq: 415, start: now, dur: 0.38, gain: 0.12 });
      break;
    case 'red_circle':
      tone(ctx, master, { type: 'sawtooth', freq: 620, endFreq: 560, start: now, dur: 0.42, gain: 0.38 });
      tone(ctx, master, { type: 'square', freq: 311, endFreq: 288, start: now, dur: 0.45, gain: 0.28 });
      noiseBurst(ctx, master, { start: now, dur: 0.18, gain: 0.45, filterType: 'highpass', freq: 1600 });
      break;
    case 'monster_roar':
    case 'monster_hurt':
    case 'monster_death':
    case 'monster_whisper':
      tone(ctx, master, { type: 'sawtooth', freq: 88, endFreq: 54, start: now, dur: 0.42, gain: 0.36 });
      noiseBurst(ctx, master, { start: now, dur: 0.36, gain: 0.22, filterType: 'lowpass', freq: 420 });
      break;
    default:
      tone(ctx, master, { type: 'triangle', freq: 440, endFreq: 554, start: now, dur: 0.09, gain: 0.22 });
      tone(ctx, master, { type: 'triangle', freq: 554, endFreq: 493, start: now + 0.09, dur: 0.11, gain: 0.18 });
      break;
  }
}

function stopActiveUiClick(): void {
  if (activeUiClickAudio) {
    try {
      activeUiClickAudio.pause();
      activeUiClickAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeUiClickAudio = null;
  }
}

const prewarmedAudioPool = new Map<string, HTMLAudioElement>();
const recentPlaybackMetrics: SfxPlaybackMetric[] = [];

function exposeDiagnosticsToWindow(): void {
  if (typeof window === 'undefined') return;
  try {
    (
      window as unknown as {
        __MZB_SFX_DIAG__?: {
          getMetrics: () => SfxPlaybackMetric[];
          clearMetrics: () => void;
          getPrefs: () => SfxPrefsSnapshot;
          runHealthCheck: typeof runFullSfxHealthCheck;
        };
      }
    ).__MZB_SFX_DIAG__ = {
      getMetrics: () => [...recentPlaybackMetrics],
      clearMetrics: () => {
        recentPlaybackMetrics.length = 0;
      },
      getPrefs: getSfxPrefsSnapshot,
      runHealthCheck: runFullSfxHealthCheck,
    };
  } catch {
    // ignore
  }
}

function recordPlaybackMetric(metric: SfxPlaybackMetric): void {
  recentPlaybackMetrics.push(metric);
  if (recentPlaybackMetrics.length > MAX_PLAYBACK_METRICS) {
    recentPlaybackMetrics.splice(0, recentPlaybackMetrics.length - MAX_PLAYBACK_METRICS);
  }
  exposeDiagnosticsToWindow();
}

export function getRecentSfxPlaybackMetrics(): SfxPlaybackMetric[] {
  return [...recentPlaybackMetrics];
}

export function clearRecentSfxPlaybackMetrics(): void {
  recentPlaybackMetrics.length = 0;
}

/** 预先拉取并解码缓存指定音频 URL，消除多重连招后半拍的网络冷启动延迟 */
export function prewarmAudioUrl(url: string): void {
  if (!url || typeof Audio === 'undefined') return;
  if (prewarmedAudioPool.has(url)) return;
  try {
    if (prewarmedAudioPool.size >= MAX_PREWARM_POOL) {
      const oldestKey = prewarmedAudioPool.keys().next().value;
      if (oldestKey) prewarmedAudioPool.delete(oldestKey);
    }
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = url;
    audio.load();
    prewarmedAudioPool.set(url, audio);
  } catch {
    // ignore
  }
}

async function tryPlayExternalUrl(
  url: string,
  volume: number,
  trackAsUiClick = false
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const audio = new Audio(url);
      audio.volume = Math.max(0, Math.min(1, volume));
      audio.preload = 'auto';
      if (trackAsUiClick) {
        stopActiveUiClick();
        activeUiClickAudio = audio;
        audio.addEventListener(
          'ended',
          () => {
            if (activeUiClickAudio === audio) activeUiClickAudio = null;
          },
          { once: true }
        );
      }
      let settled = false;
      let timerId: number | undefined;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (timerId !== undefined) window.clearTimeout(timerId);
        if (!ok) {
          try {
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
          } catch {
            // ignore
          }
        } else {
          setSfxAutoplayBlocked(false);
          if (!prewarmedAudioPool.has(url) && prewarmedAudioPool.size < MAX_PREWARM_POOL) {
            prewarmedAudioPool.set(url, audio);
          }
        }
        resolve(ok);
      };
      audio.addEventListener('error', () => done(false), { once: true });
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => done(true)).catch((err: unknown) => {
          const errName = (err as { name?: string } | null)?.name;
          if (errName === 'NotAllowedError') {
            setSfxAutoplayBlocked(true);
          }
          done(false);
        });
      } else {
        done(true);
      }
      timerId = window.setTimeout(() => done(false), 5000);
    } catch {
      resolve(false);
    }
  });
}

/** 直接试听某个具体的音频文件名或外链 URL */
export async function playSpecificSfxFile(fileEntry: string): Promise<boolean> {
  const isAbsUrl = /^https?:\/\//i.test(fileEntry);
  const base = getEffectiveSfxBaseUrl();
  if (!isAbsUrl && !base) return false;
  const vol = Math.max(0.03, Math.min(1, getSfxVolume() * 0.62));
  const url = isAbsUrl ? fileEntry : `${base}${fileEntry}`;
  return tryPlayExternalUrl(url, vol);
}

function pickRandomIndexAvoidRepeat(slot: string, len: number): number {
  if (len <= 1) return 0;
  const prev = lastVariantIdx.get(slot);
  let idx = Math.floor(Math.random() * len);
  if (idx === prev) {
    idx = (idx + 1 + Math.floor(Math.random() * (len - 1))) % len;
  }
  lastVariantIdx.set(slot, idx);
  return idx;
}

function computeEffectiveSlotVolume(slot: string, rawVol: number): number {
  const isUiClick = slot === 'ui_click';
  const isLoudSlot =
    slot.startsWith('act1_') ||
    slot.startsWith('gun_') ||
    slot.startsWith('monster_') ||
    slot === 'fx_explosion' ||
    slot === 'fx_fire' ||
    slot === 'red_circle';
  // 保持随个人音量滑块 0%~100% 完全线性正比缩放，同时对高响度枪炮与广播音效做舒适归一化柔化
  const factor = isUiClick ? 0.42 : isLoudSlot ? 0.48 : 0.62;
  return Math.max(0, Math.min(1, rawVol * factor));
}

function pickVariantUrlForCue(
  slot: SfxSlotId,
  base: string,
  overrideFiles?: string[]
): { url: string; tag: string } | null {
  if (overrideFiles && overrideFiles.length > 0) {
    const blocked = loadBlockedFilesSet();
    const usable = overrideFiles.filter((f) => f && !blocked.has(f));
    const pool = usable.length > 0 ? usable : overrideFiles;
    const pickedIdx = pickRandomIndexAvoidRepeat(`files_${slot}`, pool.length);
    const entry = pool[pickedIdx];
    const isAbs = /^https?:\/\//i.test(entry);
    if (isAbs || base) {
      return {
        url: isAbs ? entry : `${base}${entry}`,
        tag: `专属 #${pickedIdx + 1}/${pool.length} (${getSfxFileLabel(entry)})`,
      };
    }
  }
  if (!base) return null;
  const variants = collectMergedVariants(slot);
  if (variants.length > 0) {
    const pickedIdx = pickRandomIndexAvoidRepeat(slot, variants.length);
    const entry = variants[pickedIdx];
    const url = /^https?:\/\//i.test(entry) ? entry : `${base}${entry}`;
    return {
      url,
      tag:
        variants.length > 1
          ? `声库 #${pickedIdx + 1}/${variants.length} (${getSfxFileLabel(entry)})`
          : `声库 (${getSfxFileLabel(entry)})`,
    };
  }
  return null;
}

export async function playSfx(
  slot: SfxSlotId,
  opts?: {
    force?: boolean;
    externalOnly?: boolean;
    overrideFiles?: string[];
    bypassThrottle?: boolean;
    prepicked?: { url: string; tag: string } | null;
    planMetricMeta?: {
      planId: string;
      stepIndex: number;
      targetDelayMs: number;
      t0: number;
    };
  }
): Promise<'external' | 'synth' | 'muted'> {
  const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const rawVol = getSfxVolume();
  const vol = computeEffectiveSlotVolume(slot, opts?.force && rawVol <= 0.001 ? 0.35 : rawVol);

  const emitMetric = (source: 'external' | 'synth' | 'muted', url?: string) => {
    const endPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const meta = opts?.planMetricMeta;
    const actualElapsedMs = meta ? Math.max(0, Math.round((endPerf - meta.t0) * 10) / 10) : 0;
    const targetDelayMs = meta ? meta.targetDelayMs : 0;
    recordPlaybackMetric({
      planId: meta?.planId ?? `single_${Date.now()}`,
      stepIndex: meta?.stepIndex ?? 0,
      slot,
      url,
      rawVolume: rawVol,
      effectiveVolume: Math.round(vol * 1000) / 1000,
      targetDelayMs,
      actualElapsedMs,
      jitterMs: Math.round((actualElapsedMs - targetDelayMs) * 10) / 10,
      source,
      ts: Date.now(),
    });
  };

  if (!opts?.force && isSfxMuted()) {
    emitMetric('muted');
    return 'muted';
  }
  if (!opts?.force && rawVol <= 0.001) {
    emitMetric('muted');
    return 'muted';
  }

  const isUiClick = slot === 'ui_click';
  if (!isUiClick) {
    stopActiveUiClick();
  }

  const nowMs = Date.now();
  const prevMs = lastPlayedAt.get(slot) ?? 0;
  if (!opts?.force && !opts?.bypassThrottle && nowMs - prevMs < 60) {
    return 'muted';
  }
  lastPlayedAt.set(slot, nowMs);

  const base = getEffectiveSfxBaseUrl();
  if (base && manifestLoadedForUrl !== base) {
    await reloadRoomSfxManifest(false);
  }

  const chosen =
    opts?.prepicked !== undefined
      ? opts.prepicked
      : pickVariantUrlForCue(slot, base, opts?.overrideFiles);

  if (chosen) {
    const ok = await tryPlayExternalUrl(chosen.url, vol, isUiClick);
    if (ok) {
      lastVariantTag.set(slot, chosen.tag);
      emitMetric('external', chosen.url);
      return 'external';
    }
  }

  if (
    base &&
    !slot.startsWith('fx_') &&
    !slot.startsWith('custom_') &&
    !slot.startsWith('user_sfx_')
  ) {
    const cacheKey = `${base}|${slot}`;
    const known = extUrlCache.get(cacheKey);
    if (typeof known === 'string') {
      const ok = await tryPlayExternalUrl(known, vol, isUiClick);
      if (ok) {
        lastVariantTag.set(slot, '声库');
        emitMetric('external', known);
        return 'external';
      }
    } else if (known === undefined) {
      for (const ext of ['mp3', 'ogg', 'wav']) {
        const candidate = `${base}${slot}.${ext}`;
        const ok = await tryPlayExternalUrl(candidate, vol, isUiClick);
        if (ok) {
          extUrlCache.set(cacheKey, candidate);
          lastVariantTag.set(slot, '声库');
          emitMetric('external', candidate);
          return 'external';
        }
      }
      extUrlCache.set(cacheKey, null);
    }
  }

  if (opts?.externalOnly || slot.startsWith('custom_') || slot.startsWith('user_sfx_')) {
    emitMetric('muted');
    return 'muted';
  }
  lastVariantTag.delete(slot);
  playSynthSlot(slot, Math.max(0.02, vol));
  emitMetric('synth');
  void nowPerf;
  return 'synth';
}

/**
 * 并发预热 + 绝对时钟锚定播音计划：
 * 1. 先一次性预选并并行预缓冲本次连招的所有音频文件，彻底消除冷启动缓冲累加；
 * 2. 以第 0 拍开始发声的瞬间锚定基准 t0，后续各拍严格按 t0 + delayMs 准点触发，误差稳定在个位数毫秒。
 */
export async function playSfxPlan(cues: SfxCue[], opts?: { force?: boolean }): Promise<void> {
  if (!cues || cues.length === 0) return;
  exposeDiagnosticsToWindow();

  const base = getEffectiveSfxBaseUrl();
  if (base && manifestLoadedForUrl !== base) {
    await reloadRoomSfxManifest(false);
  }

  const sorted = [...cues].sort((a, b) => (a.delayMs ?? 0) - (b.delayMs ?? 0));
  const prepickedList = sorted.map((cue) => {
    const picked = pickVariantUrlForCue(cue.slot, base, cue.files);
    if (picked) {
      prewarmAudioUrl(picked.url);
    }
    return picked;
  });

  const planId = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const nowFn = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const firstDelay = Math.max(0, sorted[0].delayMs ?? 0);
  if (firstDelay > 0) {
    await new Promise<void>((r) => globalThis.setTimeout(r, firstDelay));
  }

  const t0Init = nowFn() - firstDelay;
  // 启动第 0 拍：最多等待 160ms 让第 0 拍起音以对齐锚点，超时立即放行后续时间轴防止慢网拖垮节奏
  const firstPlayPromise = playSfx(sorted[0].slot, {
    force: opts?.force,
    externalOnly: sorted[0].externalOnly,
    overrideFiles: sorted[0].files,
    bypassThrottle: true,
    prepicked: prepickedList[0],
    planMetricMeta: {
      planId,
      stepIndex: 0,
      targetDelayMs: firstDelay,
      t0: t0Init,
    },
  });

  await Promise.race([
    firstPlayPromise,
    new Promise<void>((r) => globalThis.setTimeout(r, 160)),
  ]);
  const t0 = nowFn() - firstDelay;

  if (sorted.length === 1) {
    await firstPlayPromise;
    return;
  }

  const restPromises = sorted.slice(1).map((cue, idx) => {
    const stepIndex = idx + 1;
    const targetDelay = Math.max(0, cue.delayMs ?? 0);
    const waitMs = Math.max(0, targetDelay - (nowFn() - t0));
    return new Promise<void>((resolve) => {
      globalThis.setTimeout(() => {
        void playSfx(cue.slot, {
          force: opts?.force,
          externalOnly: cue.externalOnly,
          overrideFiles: cue.files,
          bypassThrottle: true,
          prepicked: prepickedList[stepIndex],
          planMetricMeta: {
            planId,
            stepIndex,
            targetDelayMs: targetDelay,
            t0,
          },
        }).finally(() => resolve());
      }, waitMs);
    });
  });

  await Promise.all([firstPlayPromise, ...restPromises]);
}

/**
 * 一键全声库在线健康体检：
 * - 检查全部 68 个业务功能槽位（57 内置 + 8 唤声泥颅 + 3 动物吠叫）是否均绑定了有效变体；
 * - 并发对全部收录音频文件发起真实 HTTP 请求校验状态码与非空载荷，定位任何 404 或损坏文件。
 */
export async function runFullSfxHealthCheck(
  onProgress?: (done: number, total: number) => void
): Promise<SfxHealthCheckReport> {
  const startedAt = Date.now();
  const base = getEffectiveSfxBaseUrl();
  if (base) {
    await reloadRoomSfxManifest(true);
  }

  const allSlotsToVerify = [
    ...SFX_SLOTS.map((s) => s.id),
    ...PRATTLING_PATES.map((p) => p.id),
    ...ANIMAL_BARK_OPTIONS.map((b) => b.id),
  ];
  const emptySlots: string[] = [];
  for (const slotId of allSlotsToVerify) {
    if (getSlotVariantCount(slotId) <= 0) {
      emptySlots.push(slotId);
    }
  }

  const allFileEntries = getAllAvailableSfxFiles();
  const uniqueFiles = Array.from(new Set(allFileEntries.map((e) => e.file)));
  const failedFiles: Array<{ file: string; url: string; reason: string }> = [];
  let okFiles = 0;
  let completed = 0;

  if (base && typeof fetch === 'function') {
    const concurrency = 12;
    let cursor = 0;
    const worker = async () => {
      while (cursor < uniqueFiles.length) {
        const idx = cursor;
        cursor += 1;
        const file = uniqueFiles[idx];
        const url = /^https?:\/\//i.test(file) ? file : `${base}${file}`;
        try {
          const res = await fetch(url, { method: 'GET' });
          if (!res.ok) {
            failedFiles.push({ file, url, reason: `HTTP ${res.status}` });
          } else {
            const buf = await res.arrayBuffer();
            if (buf.byteLength < 64) {
              failedFiles.push({ file, url, reason: `文件过小 (${buf.byteLength} B)` });
            } else {
              okFiles += 1;
            }
          }
        } catch (err) {
          failedFiles.push({
            file,
            url,
            reason: err instanceof Error ? err.message : '网络请求失败',
          });
        } finally {
          completed += 1;
          onProgress?.(completed, uniqueFiles.length);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, uniqueFiles.length)) }, () => worker())
    );
  }

  return {
    baseUrl: base || SYNTH_ONLY_SENTINEL,
    totalSlots: allSlotsToVerify.length,
    coveredSlots: allSlotsToVerify.length - emptySlots.length,
    emptySlots,
    totalFiles: uniqueFiles.length,
    okFiles,
    failedFiles,
    durationMs: Date.now() - startedAt,
  };
}

exposeDiagnosticsToWindow();

function inferMeleeBranch(rawText: string): { slot: SfxSlotId; subRule: string } {
  const text = rawText
    .replace(/\[[^\]]*若武器贯穿[^\]]*\]/g, '')
    .replace(/（[^）]*若武器贯穿[^）]*）/g, '');

  if (/电锯|链锯/.test(text)) return { slot: 'fx_electric', subRule: '近战分支:电锯/电弧' };
  if (/撕咬|啃咬|咬|扑咬|利爪|爪击|触手|野兽|猎犬|恶犬|狼/.test(text)) return { slot: 'melee_bite', subRule: '近战分支:撕咬爪击' };
  if (/穿刺|突刺|捅|戳|贯穿|长矛|标枪|匕首|短刀|冰锥|尖刺|针|弩|箭/.test(text)) return { slot: 'melee_pierce', subRule: '近战分支:穿刺突刺' };
  if (/砍|斩|斧|刀|剑|镰|锯|碎玻璃|利刃|割|劈/.test(text)) return { slot: 'melee_slash', subRule: '近战分支:利刃斩击' };
  if (/徒手|空手|赤手|1d3\s*\+\s*db|挥拳|拳|踢|踹|擒抱|摔|头槌|肘击|膝撞|冲撞|撞击|格斗/i.test(text)) {
    return { slot: 'melee_unarmed', subRule: '近战分支:徒手拳脚' };
  }
  return { slot: 'melee_blunt', subRule: '近战分支:默认钝击' };
}

function resolveHurtTargetCueFromLog(
  text: string,
  roster?: RoomRosterMetadata
): { slot: SfxSlotId; files?: string[]; externalOnly?: boolean; charName: string } | null {
  if (!roster) return null;
  const chars = Object.values(roster.characters).filter((c) => {
    if (!c.name) return false;
    if (c.voiceType === 'none') return false;
    if (c.customHurtFiles && c.customHurtFiles.length > 0) return true;
    if (c.voiceType === 'custom') return Boolean(c.customHurtSfxSlot);
    return c.kind === 'animal' || c.voiceType === 'male' || c.voiceType === 'female';
  });
  if (chars.length === 0) return null;

  const scored: Array<{
    cue: { slot: SfxSlotId; files?: string[]; externalOnly?: boolean; charName: string };
    score: number;
  }> = [];

  for (const ch of chars) {
    let bestScore = -999;
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(ch.name, from);
      if (idx === -1) break;
      from = idx + ch.name.length;

      const before = text.slice(Math.max(0, idx - 14), idx);
      const after = text.slice(idx + ch.name.length, idx + ch.name.length + 32);
      let s = 0;

      if (/^】?\s*血条已同步[：:]\s*-[1-9]/.test(after)) s += 60;
      if (/^】?\s*-\s*[1-9]\d*\s*HP\b/i.test(after)) s += 45;
      if (/^】?\s*(?:承受伤害|受到\s*[1-9]|受伤|掉血|损失\s*[1-9]|失去\s*[1-9]|濒死|被击中|被命中|闪避失败)/.test(after)) s += 35;
      if (/^】?\s*[：:].*(?:实扣\s*[1-9]|掉血\s*[1-9]|失去\s*[1-9])/.test(after)) s += 35;
      if (/^】?\s*回合末【(?:动脉)?出血】/.test(after)) s += 35;
      if (/(?:命中|击中|伤及|目标)\s*【?$/.test(before)) s += 20;
      if (/VS\s*$/.test(before) && !/防守\/反击胜出/.test(text)) s += 8;

      if (/攻方【?$/.test(before)) s -= 40;
      if (/^】?\s*(?:执行|使用|挥舞|发动|攻击|射击|开火|投掷|胜出|闪避成功|VS\b)/.test(after)) s -= 35;
      if (/^】?\s*血条已同步[：:].*(?:-0\s*HP|实际掉血\s*0|免疫|未破防)/.test(after)) s -= 60;

      if (s > bestScore) bestScore = s;
    }

    if (bestScore > 0) {
      const baseSlot: SfxSlotId =
        ch.voiceType === 'custom' && ch.customHurtSfxSlot
          ? (ch.customHurtSfxSlot as SfxSlotId)
          : ch.voiceType === 'male'
          ? 'hurt_male'
          : ch.voiceType === 'female'
          ? 'hurt_female'
          : 'animal_hurt';

      const customFiles =
        ch.customHurtFiles && ch.customHurtFiles.length > 0 ? ch.customHurtFiles : undefined;

      const cue = {
        slot: baseSlot,
        ...(customFiles ? { files: customFiles } : {}),
        ...(ch.voiceType === 'custom' || baseSlot === 'animal_hurt' ? { externalOnly: true } : {}),
        charName: ch.name,
      };
      scored.push({ cue, score: bestScore });
    }
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  return scored[0].cue;
}

function resolveStressSlotForLog(
  text: string,
  roster?: RoomRosterMetadata
): 'stress_male' | 'stress_female' | 'stress_alert' {
  if (!roster) return 'stress_alert';
  let bestSlot: 'stress_male' | 'stress_female' | 'stress_alert' = 'stress_alert';
  let bestPos = Number.POSITIVE_INFINITY;
  for (const ch of Object.values(roster.characters)) {
    if (!ch.name || (ch.voiceType !== 'male' && ch.voiceType !== 'female')) continue;
    const idx = text.indexOf(ch.name);
    if (idx !== -1 && idx < bestPos) {
      bestPos = idx;
      bestSlot = ch.voiceType === 'male' ? 'stress_male' : 'stress_female';
    }
  }
  return bestSlot;
}

export function diagnoseSfxPlanFromLogEntry(
  entry: SfxLogInput,
  roster?: RoomRosterMetadata
): SfxDiagnosisResult {
  const text = `${entry.title} ${entry.detail}`;
  const cues: SfxCue[] = [];
  const reasons: string[] = [];

  if (entry.kind === 'system' && /唤声泥颅|发出吠叫/.test(text)) {
    return { matchedRule: '忽略：唤声泥颅/吠叫系统日志（已由 PLAY_SFX 独立播音）', cues };
  }
  if (
    entry.kind === 'system' &&
    /开场持械已锁定|进入突袭察觉对抗|进入开局\s*SC\s*检定|突袭察觉对抗完成/.test(text)
  ) {
    return { matchedRule: '忽略：开战筹备/持械锁定过渡日志（防武器名误触发枪声）', cues };
  }
  if (entry.kind === 'turn' && /回合行动小结/.test(entry.title)) {
    return { matchedRule: '忽略：回合行动小结日志（动作音效已在执行时播报）', cues };
  }
  if (/声明【准备|准备[·:：]迎击冲锋/.test(text) && !/触发插队|触发准备动作/.test(text)) {
    return { matchedRule: '忽略：准备动作声明日志（由动作入口显式播 ready_lock，防武器名误触枪声）', cues };
  }

  // 濒死检定（A1 时间轴：0ms 掷骰 -> +220ms 大成功/大失败/危机警报）
  if (/濒死检定/.test(entry.title) && !/回合初触发【濒死检定】/.test(entry.title)) {
    cues.push({ slot: 'dice_roll', delayMs: 0 });
    if (entry.roll?.level === 'critical') {
      cues.push({ slot: 'roll_crit', delayMs: 220 });
      return { matchedRule: 'A1:濒死检定(0ms dice_roll -> +220ms roll_crit)', cues };
    }
    if (entry.roll?.level === 'fumble') {
      cues.push({ slot: 'roll_fumble', delayMs: 220 });
      if (/检定失败|光荣谢幕/.test(text)) {
        const stressSlot = resolveStressSlotForLog(text, roster);
        cues.push({ slot: stressSlot, delayMs: 360 });
      }
      return { matchedRule: 'A1:濒死检定大失败(0ms dice_roll -> +220ms roll_fumble)', cues };
    }
    if (/检定失败|光荣谢幕/.test(text)) {
      const stressSlot = resolveStressSlotForLog(text, roster);
      cues.push({ slot: stressSlot, delayMs: 220 });
      return { matchedRule: `A1:濒死检定失败(0ms dice_roll -> +220ms ${stressSlot})`, cues };
    }
    return { matchedRule: 'A1:濒死检定通过(0ms dice_roll)', cues };
  }

  const isMiss = /落空|闪避成功|未命中|挥空|隐蔽失手|子弹偏失/.test(text);
  const isDamageLog = entry.kind === 'damage';
  const isCombatText = isDamageLog || /\bVS\b|伤害掷骰/.test(text);
  const zeroDamage = /实际掉血\s*0\b|造成\s*0\s*点|-0\s*HP|伤害归零|未破防|免疫所有/.test(text);
  const dealtDamage =
    !isMiss &&
    !zeroDamage &&
    (isDamageLog ||
      /受到\s*[1-9]\d*\s*点|造成\s*[1-9]\d*\s*点?.*伤害|HP\s*-\s*[1-9]|-[1-9]\d*\s*HP|失去\s*[1-9]\d*\s*HP/.test(
        text
      ));

  const isNonMeleeSelfOrMedicalHurt =
    /(?:回合末【(?:动脉)?出血】|动脉出血|自残|自损\s*\d+\s*HP|伤口崩裂|加重伤势|包扎失误)/.test(
      text
    );
  const isPassiveBleedOrSelfHarm =
    /(?:回合末【(?:动脉)?出血】|动脉出血|自残|自损\s*\d+\s*HP|伤口崩裂)/.test(text) && !entry.roll;

  // primarySfxHandled=true：前导动作音已由外部独立 PLAY_SFX 发出，仅追加受击痛呼与危机/击杀尾音
  if (entry.primarySfxHandled) {
    reasons.push('主动作音已由 PLAY_SFX 播报（仅保留受击/击杀尾音）');
    if (dealtDamage) {
      const hurtCue = resolveHurtTargetCueFromLog(text, roster);
      if (hurtCue) {
        cues.push({
          slot: hurtCue.slot,
          ...(hurtCue.files ? { files: hurtCue.files } : {}),
          delayMs: 240,
          externalOnly: hurtCue.externalOnly,
        });
        reasons.push(
          hurtCue.files
            ? `受击专属声线(${hurtCue.charName}→${hurtCue.files.length}条指定音)`
            : `受击声线(${hurtCue.charName}→${hurtCue.slot})`
        );
      }
      const crisisText = text.replace(/加重伤势/g, '');
      if (isDamageLog && /濒死|异化|战损|疯狂发作|重伤/.test(crisisText)) {
        const stressSlot =
          hurtCue?.slot === 'hurt_male'
            ? 'stress_male'
            : hurtCue?.slot === 'hurt_female'
            ? 'stress_female'
            : resolveStressSlotForLog(text, roster);
        cues.push({ slot: stressSlot, delayMs: 360 });
        reasons.push(`伤害触发濒死/重伤追加(${stressSlot})`);
      }
      if (/HP\s*归零|击杀|倒下|死亡|HP\s*[:=→>]\s*0\b|剩余\s*0\//.test(text)) {
        cues.push({ slot: 'monster_death', delayMs: 500, externalOnly: true });
        reasons.push('击杀/归零追加');
      }
    }
    return { matchedRule: reasons.join(' + '), cues };
  }

  const explicitWeaponSlots = (entry.weaponSfxSlots ?? []).filter(Boolean);
  const hasRealityCheckRoll =
    entry.kind === 'red_circle' &&
    /现实检定/.test(entry.title) &&
    (Boolean(entry.roll) || /1d100\s*=/i.test(entry.detail));

  const hasCheckRoll =
    !isPassiveBleedOrSelfHarm &&
    !(entry.kind === 'red_circle' && !hasRealityCheckRoll) &&
    (Boolean(entry.roll) ||
      entry.kind === 'roll' ||
      explicitWeaponSlots.length > 0 ||
      hasRealityCheckRoll ||
      /\bVS\b|1d100\s*=|射击检定|双枪齐射|近距\s*15尺锥形散射|^范围闪避结算|恐吓[：:\s·]*挫败士气|战技[：:\s·]/.test(
        text
      ));

  const isCrit =
    entry.roll?.level === 'critical' ||
    (!entry.roll && hasCheckRoll && /(?:=>|[(\[【\s])大成功[)\]】\s！!，,]/.test(text));
  const isFumble =
    entry.roll?.level === 'fumble' ||
    (!entry.roll &&
      hasCheckRoll &&
      /(?:=>|[(\[【\s])大失败[)\]】\s！!，,]|急救大失败|安抚大失败/.test(text));

  // 辅助：推导动作本身产生的主音效槽列表（不含前导骰子声与大成功揭晓音）
  const deriveActionCues = (): Array<{ slot: SfxSlotId; externalOnly?: boolean }> => {
    if (explicitWeaponSlots.length > 0) {
      reasons.push(`显式武器/招式槽(${explicitWeaponSlots.join(',')})`);
      return explicitWeaponSlots.map((slot) => ({ slot }));
    }
    if (hasRealityCheckRoll) {
      if (/措手不及/.test(text) && !/已解除/.test(text)) {
        const stressSlot = resolveStressSlotForLog(text, roster);
        reasons.push(`现实检定失败承压(${stressSlot})`);
        return [{ slot: stressSlot }];
      }
      reasons.push('现实检定通过');
      return [];
    }
    if (entry.kind === 'red_circle') {
      if (!/解除|清除|移除|维持现状/.test(text)) {
        reasons.push('仇恨锁定预警');
        return [{ slot: 'red_circle' }];
      }
      reasons.push('仇恨锁定解除或维持（静音）');
      return [];
    }
    if (/战斗开始|开启战斗|进入战斗|进入突袭轮|正式开战|第\s*1\s*战斗轮正式开始/.test(text)) {
      reasons.push('关键词:战斗开始');
      return [{ slot: 'ready_lock' }];
    }
    if (/灭火器|干粉灭火|浓密蒸汽|蒸汽烟雾|扑灭.*火/.test(text)) {
      reasons.push('关键词:灭火器/蒸汽');
      return [{ slot: 'fx_extinguish' }];
    }
    if (/掩体.*(?:破坏|摧毁|瓦砾)|破门成功|碎裂|击碎|打碎|耐久归零|化为瓦砾/.test(text)) {
      reasons.push('关键词:掩体/玻璃破碎');
      return [{ slot: 'env_break' }];
    }
    if (/破门失败|打不开|锁死/.test(text)) {
      reasons.push('关键词:破门失败/锁死');
      return [{ slot: 'ui_error' }];
    }
    if (/开关门|推开门|拉开门|开门|关门|启动机关|打开机关/.test(text)) {
      reasons.push('关键词:开关门/机关');
      return [{ slot: 'door_action' }];
    }
    if (
      /吹响狗哨|高声呼哨/.test(text) ||
      (!/(?:驯兽检定失败|指令未生效|畏缩不前|拒绝执行)/.test(text) &&
        /宠物令|驯兽令|普通指令|特殊指令|动物.*指令|下达.*指令|下达指令/.test(text))
    ) {
      reasons.push('关键词:动物指令');
      return [{ slot: 'animal_order' }];
    }
    if (
      !/(?:检定失败|安抚失败|安抚大失败|急救大失败|未能止血|未能安抚|未能恢复|包扎失误|加重伤势|未果)/.test(
        text
      ) &&
      /急救|止血|拉起|回血|恢复\s*\d+\s*点?\s*HP|深呼吸|安抚|精神分析|减压|幽你一默|喝血瓶|吃药/.test(
        text
      )
    ) {
      reasons.push('关键词:急救/缓压/回血');
      return [{ slot: 'heal_relief' }];
    }
    if (/手铐|捆绑|绑缚|用道具|凑合.*修/.test(text)) {
      reasons.push('关键词:用道具/手铐捆绑');
      return [{ slot: 'use_item_bind' }];
    }
    if (
      /(?:开启|关闭|点亮|熄灭)(?:光源)?\s*【?[^】]*(?:手电|头灯|打火机|提灯|照明弹|荧光棒|探照灯|油灯|蜡烛|光源)|开启手电|关闭手电|点亮手电|熄灭手电|开启光源|关闭光源|强光照破|夜视仪|IR\s*补光|红外补光|照明弹/.test(
        text
      )
    ) {
      reasons.push('关键词:手电/光源/夜视仪开关');
      return [{ slot: 'light_toggle' }];
    }
    if (/卡壳|空枪|弹药不足|弹药耗尽/.test(text) && !/双枪齐射/.test(text)) {
      reasons.push('关键词:空枪/卡壳');
      return [{ slot: 'gun_empty' }];
    }
    if (/换弹|更换弹药|装填|排障|排除卡壳|快装/.test(text)) {
      reasons.push('关键词:换弹/排障');
      return [{ slot: 'gun_reload' }];
    }
    if (/火力压制/.test(text) && !/开场持械/.test(text)) {
      reasons.push('关键词:火力压制');
      return [{ slot: 'gun_suppress' }];
    }
    if (/拾起|拾取|捡起|捡回/.test(text)) {
      reasons.push('关键词:拾取/捡起');
      return [{ slot: 'weapon_pickup' }];
    }
    if (/缴械|扔地上|扔在脚下|松手丢弃|丢弃|掉落/.test(text)) {
      reasons.push('关键词:掉落/丢弃/缴械');
      return [{ slot: 'weapon_drop' }];
    }
    if (
      !isCombatText &&
      /拔出|装备|左手拔|右手拔|双手持|切出|拿在手中|收起|卸下|穿戴|收左手|收右手|取消装备/.test(
        text
      )
    ) {
      reasons.push('关键词:拔出/切手/收起武器');
      return [{ slot: 'equip_draw', externalOnly: true }];
    }
    if (/涉水|积水区|踩入积水|浅水积涝/.test(text) && !isDamageLog) {
      reasons.push('关键词:真实涉水/积水区');
      return [{ slot: 'move_water', externalOnly: true }];
    }
    if (/起身|卧倒|匍匐|全防御|装死脱仇|潜行】成功/.test(text) && !isDamageLog) {
      reasons.push('关键词:起身/卧倒/全防御/潜行姿态切换');
      return [{ slot: 'move_stance', externalOnly: true }];
    }
    if (
      !isCombatText &&
      /冲锋|奔跑|全速移动|翻越|跑酷|进入【飞行】|结束【飞行】|换位掩护/.test(text)
    ) {
      reasons.push('关键词:战术冲锋/飞行/换位/翻越');
      return [{ slot: 'move_tactical', externalOnly: true }];
    }
    if (/反击成功|反击命中|防守\/反击胜出|弹反|防反/.test(text)) {
      if (/【枪反】/.test(text) && !/卡壳/.test(text)) {
        const gpSlot = resolveGunSfxSlot(undefined, undefined, text);
        reasons.push(`枪反开火(${gpSlot})`);
        return [{ slot: gpSlot }];
      }
      reasons.push('关键词:反击命中/弹反');
      return [{ slot: 'melee_clash' }];
    }
    if (
      /招架|格挡|弹开|未破防|护甲完全抵消|硬度完全抵消|造成\s*0\s*点|实际掉血\s*0\b|-0\s*HP/.test(
        text
      ) &&
      !/^范围闪避结算/.test(entry.title)
    ) {
      reasons.push('关键词:招架/格挡/未破防');
      return [{ slot: 'melee_clash' }];
    }
    if (
      entry.kind === 'turn' &&
      /轮到|回合开始|进入第\s*\d+\s*战斗?轮|先攻|准备动作触发插队|结束回合|战斗自动结束|战斗轮暂停/.test(
        text
      )
    ) {
      reasons.push('先攻回合切换');
      return [{ slot: 'turn_start' }];
    }
    if (/^范围闪避结算/.test(entry.title)) {
      if (!dealtDamage && /闪避成功|实扣\s*0\s*HP/.test(text)) {
        reasons.push('范围闪避结算（全员成功闪避破风）');
        return [{ slot: 'melee_dodge' }];
      }
      reasons.push('范围闪避结算');
      return [];
    }
    if (!/开场持械/.test(text) && !isMiss && /爆炸|爆燃|手雷|手榴弹|炸药|炸弹|爆破|油桶/.test(text)) {
      reasons.push('关键词:爆炸/手雷/油桶');
      return [{ slot: 'fx_explosion' }];
    }
    if (!/开场持械/.test(text) && !isMiss && /喷火器|火焰喷射|着火|燃烧|引燃|火海|燃烧瓶/.test(text)) {
      reasons.push('关键词:喷火器/燃烧');
      return [{ slot: 'fx_fire' }];
    }
    if (!/开场持械/.test(text) && !isMiss && /电击枪|泰瑟|电弧|高压电|特斯拉|电锯|链锯/.test(text)) {
      reasons.push('关键词:电击/电弧/电锯');
      return [{ slot: 'fx_electric' }];
    }
    if (
      !/开场持械/.test(text) &&
      /射击检定|双枪齐射|近距\s*15尺锥形散射|枪反|霰弹|独头弹|步枪|狙击|冲锋枪|手枪|左轮|抵近射击|远程射击/.test(
        text
      )
    ) {
      const gunSlot = resolveGunSfxSlot(undefined, undefined, text);
      if (/双枪齐射/.test(text)) {
        reasons.push(`双枪齐射(${gunSlot}×2)`);
        return [{ slot: gunSlot }, { slot: gunSlot }];
      }
      reasons.push(`枪械射击(${gunSlot})`);
      return [{ slot: gunSlot }];
    }
    if (!isMiss && /投掷|掷出|碎裂投掷/.test(text)) {
      reasons.push('关键词:投掷/碎裂投掷');
      return [{ slot: 'fx_throw' }];
    }
    if (!isMiss && /致命一击|协同处决|处决/.test(text)) {
      reasons.push('关键词:致命一击/处决');
      return [{ slot: 'melee_pierce' }];
    }
    if (
      (entry.kind === 'stress' && !isFumble && !isCrit) ||
      (!isDamageLog && !hasCheckRoll && /濒死|异化|战损|疯狂发作|重伤/.test(text))
    ) {
      const stressSlot = resolveStressSlotForLog(text, roster);
      reasons.push(`压力/濒死警报(${stressSlot})`);
      return [{ slot: stressSlot }];
    }
    if (!isMiss && /削韧|绊摔|绊倒|击倒|眩晕|晕眩|失衡/.test(text)) {
      reasons.push('关键词:削韧/绊摔/击倒/晕眩');
      return [{ slot: 'melee_stagger' }];
    }
    if (!isMiss && /战技[：:\s·]*(?:擒抱|压制|推撞|闯越|挣脱擒抱)|擒抱留人/.test(entry.title)) {
      reasons.push('战技对抗:擒抱/推撞/闯越');
      return [{ slot: 'melee_unarmed' }];
    }
    if (!isMiss && /战技[：:\s·]*(?:阴招|虚招)/.test(entry.title)) {
      reasons.push('战技对抗:阴招/虚招');
      return [{ slot: 'melee_stagger' }];
    }
    if (/恐吓[：:\s·]*挫败士气/.test(entry.title)) {
      if (!isMiss && /惊惧|恐慌/.test(text)) {
        const stressSlot = resolveStressSlotForLog(text, roster);
        reasons.push(`恐吓极难惊惧(${stressSlot})`);
        return [{ slot: stressSlot }];
      }
      reasons.push('恐吓对抗检定');
      return [];
    }
    if (isNonMeleeSelfOrMedicalHurt) {
      reasons.push('持续流血/自伤/包扎失误（免武器钝击音）');
      return [];
    }
    if (!isMiss && (isDamageLog || /命中|撕咬|造成\s*[1-9]\d*\s*点?.*伤害/.test(text))) {
      const m = inferMeleeBranch(text);
      reasons.push(m.subRule);
      return [{ slot: m.slot }];
    }
    if ((isMiss || /平手|均未命中/.test(entry.title)) && isCombatText) {
      reasons.push('对抗未命中/闪避破风');
      return [{ slot: 'melee_dodge' }];
    }
    return [];
  };

  if (hasCheckRoll) {
    // A1 骰停揭晓制：0ms 掷骰 -> (+220ms 大成功/大失败揭晓) -> (+220/+360ms 武器/动作结果) -> (+240ms 受击痛呼) -> (+240ms 危机/击杀)
    cues.push({ slot: 'dice_roll', delayMs: 0 });
    reasons.push('A1前奏:0ms掷骰(dice_roll)');

    if (isCrit) {
      cues.push({ slot: 'roll_crit', delayMs: 220 });
      reasons.push('A1揭晓:+220ms大成功(roll_crit)');
    } else if (isFumble) {
      cues.push({ slot: 'roll_fumble', delayMs: 220 });
      reasons.push('A1揭晓:+220ms大失败(roll_fumble)');
    }

    const actionCues = deriveActionCues();
    const actionStartMs = isCrit || isFumble ? 360 : 220;
    actionCues.forEach((ac, idx) => {
      cues.push({
        slot: ac.slot,
        delayMs: actionStartMs + idx * 160,
        ...(ac.externalOnly ? { externalOnly: true } : {}),
      });
    });
  } else {
    // 无检定瞬发动作或被动持续效果：0ms 直接触发
    const actionCues = deriveActionCues();
    actionCues.forEach((ac, idx) => {
      cues.push({
        slot: ac.slot,
        delayMs: idx * 160,
        ...(ac.externalOnly ? { externalOnly: true } : {}),
      });
    });
  }

  if (dealtDamage) {
    let tailAnchorMs =
      cues.length > 0 ? cues.reduce((mx, c) => Math.max(mx, c.delayMs ?? 0), 0) : -240;
    const hurtCue = resolveHurtTargetCueFromLog(text, roster);
    if (hurtCue) {
      const hurtDelay = Math.max(0, tailAnchorMs + 240);
      cues.push({
        slot: hurtCue.slot,
        ...(hurtCue.files ? { files: hurtCue.files } : {}),
        delayMs: hurtDelay,
        externalOnly: hurtCue.externalOnly,
      });
      tailAnchorMs = hurtDelay;
      reasons.push(
        hurtCue.files
          ? `受击专属声线(${hurtCue.charName}→${hurtCue.files.length}条指定音@${hurtDelay}ms)`
          : `受击声线(${hurtCue.charName}→${hurtCue.slot}@${hurtDelay}ms)`
      );
    }
    const crisisText = text.replace(/加重伤势/g, '');
    if (isDamageLog && /濒死|异化|战损|疯狂发作|重伤/.test(crisisText)) {
      const stressSlot =
        hurtCue?.slot === 'hurt_male'
          ? 'stress_male'
          : hurtCue?.slot === 'hurt_female'
          ? 'stress_female'
          : resolveStressSlotForLog(text, roster);
      const stressDelay = Math.max(240, tailAnchorMs + 240);
      cues.push({ slot: stressSlot, delayMs: stressDelay });
      reasons.push(`伤害触发濒死/重伤追加(${stressSlot}@${stressDelay}ms)`);
    }
    if (/HP\s*归零|击杀|倒下|死亡|HP\s*[:=→>]\s*0\b|剩余\s*0\//.test(text)) {
      const deathDelay = Math.max(360, tailAnchorMs + 260);
      cues.push({ slot: 'monster_death', delayMs: deathDelay, externalOnly: true });
      reasons.push(`击杀/归零追加(@${deathDelay}ms)`);
    }
  }

  return {
    matchedRule: reasons.length > 0 ? reasons.join(' + ') : '未命中任何规则（静音）',
    cues,
  };
}

export function resolveGunSfxSlot(
  category?: string,
  skillKey?: string,
  weaponName?: string
): 'gun_shotgun' | 'gun_rifle' | 'gun_handgun' {
  if (
    category === 'shotgun' ||
    category === 'shotgun_slug' ||
    skillKey === 'firearms_shotgun' ||
    (weaponName && /霰弹|独头弹|猎枪|shotgun/i.test(weaponName))
  ) {
    return 'gun_shotgun';
  }
  if (
    category === 'rifle' ||
    skillKey === 'firearms_rifle' ||
    (weaponName && /步枪|狙击|冲锋枪|卡宾|机枪|rifle|smg/i.test(weaponName))
  ) {
    return 'gun_rifle';
  }
  return 'gun_handgun';
}

export function inferSfxPlanFromLogEntry(
  entry: SfxLogInput,
  roster?: RoomRosterMetadata
): SfxCue[] {
  const diag = diagnoseSfxPlanFromLogEntry(entry, roster);
  appendSfxTrace({
    at: Date.now(),
    kind: entry.kind,
    title: entry.title,
    detail: entry.detail,
    matchedRule: diag.matchedRule,
    cues: diag.cues,
  });
  return diag.cues;
}
