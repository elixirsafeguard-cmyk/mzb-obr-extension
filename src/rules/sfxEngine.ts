import OBR from '@owlbear-rodeo/sdk';
import { META_KEYS, type RoomRosterMetadata } from '../types/metadata';

export type BuiltInSfxSlotId =
  | 'ui_click'
  | 'ui_error'
  | 'clippy_pop'
  | 'turn_start'
  | 'dice_roll'
  | 'roll_crit'
  | 'roll_fumble'
  | 'gun_handgun'
  | 'gun_rifle'
  | 'gun_shotgun'
  | 'gun_reload'
  | 'gun_empty'
  | 'melee_blunt'
  | 'melee_slash'
  | 'melee_pierce'
  | 'melee_unarmed'
  | 'melee_bite'
  | 'melee_clash'
  | 'weapon_drop'
  | 'weapon_pickup'
  | 'env_break'
  | 'door_action'
  | 'animal_order'
  | 'heal_relief'
  | 'hurt_male'
  | 'hurt_female'
  | 'stress_alert'
  | 'red_circle'
  | 'kp_ambient';

export type SfxSlotId = BuiltInSfxSlotId | (string & {});

export interface SfxSlotMeta {
  id: BuiltInSfxSlotId;
  group: 'UI 与助手' | '掷骰判定' | '枪械' | '近战武器分支' | '战术与交互' | '受击与危机';
  label: string;
  desc: string;
}

export const SFX_SLOTS: SfxSlotMeta[] = [
  { id: 'ui_click', group: 'UI 与助手', label: '按钮点击', desc: '展开子面板时的轻点击音（音量自动柔化）' },
  { id: 'ui_error', group: 'UI 与助手', label: '操作受阻', desc: '点击置灰按钮 / 门锁死' },
  { id: 'clippy_pop', group: 'UI 与助手', label: 'Clippy 冒泡', desc: '桌面助手弹出规则气泡' },
  { id: 'turn_start', group: 'UI 与助手', label: '回合切换 (桌游木拍)', desc: '切换先攻轮次（短促双拍木琴/棋钟）' },
  { id: 'dice_roll', group: '掷骰判定', label: '常规掷骰', desc: '普通技能检定与对抗挥空提示' },
  { id: 'roll_crit', group: '掷骰判定', label: '大成功 (木琴铜管敲门)', desc: '出目 01 大成功（7 拍敲门节奏·木琴与铜管收尾）' },
  { id: 'roll_fumble', group: '掷骰判定', label: '大失败 (Sad Trombone)', desc: '出目 96-100 大失败' },
  { id: 'gun_handgun', group: '枪械', label: '手枪开火 (随机)', desc: '手枪 / 左轮开火' },
  { id: 'gun_rifle', group: '枪械', label: '步枪开火 (随机)', desc: '步枪 / 狙击枪开火' },
  { id: 'gun_shotgun', group: '枪械', label: '霰弹枪 (随机)', desc: '霰弹 / 独头弹开火' },
  { id: 'gun_reload', group: '枪械', label: '换弹 / 排障', desc: '装填弹药与排除卡壳' },
  { id: 'gun_empty', group: '枪械', label: '空枪 / 卡壳', desc: '弹匣归零或扣扳机卡壳' },
  { id: 'melee_blunt', group: '近战武器分支', label: '钝击 / 重击', desc: '撬棍 / 球棒 / 铁管 / 重锤 / 默认近战' },
  { id: 'melee_slash', group: '近战武器分支', label: '利刃 / 斩击', desc: '消防斧 / 砍刀 / 长剑 / 锯刃劈砍' },
  { id: 'melee_pierce', group: '近战武器分支', label: '穿刺 / 突刺', desc: '匕首突刺 / 长矛 / 标枪 / 贯穿' },
  { id: 'melee_unarmed', group: '近战武器分支', label: '徒手 / 拳脚', desc: '徒手 (1d3+db) / 挥拳 / 踢踹 / 擒抱重摔' },
  { id: 'melee_bite', group: '近战武器分支', label: '撕咬 / 爪击', desc: '野兽 / 怪物啃咬与利爪扑击' },
  { id: 'melee_clash', group: '近战武器分支', label: '招架 / 刀剑碰撞', desc: '兵器相交、格挡或完全未破防' },
  { id: 'weapon_pickup', group: '战术与交互', label: '拾取 / 捡起物品', desc: '拾取地上武器或物品' },
  { id: 'weapon_drop', group: '战术与交互', label: '武器掉落 / 丢弃', desc: '缴械掉落 / 扔地上 / 松手丢弃' },
  { id: 'env_break', group: '战术与交互', label: '掩体 / 玻璃破碎', desc: '掩体化为瓦砾、破门或易碎武器碎裂' },
  { id: 'door_action', group: '战术与交互', label: '开关门 (普通木门)', desc: '普通推拉门开关交互' },
  { id: 'animal_order', group: '战术与交互', label: '动物指令 (哨声)', desc: '向动物伙伴下达战术指令' },
  { id: 'heal_relief', group: '战术与交互', label: '急救 / 吃药缓压', desc: '急救、回血、精神分析与深呼吸' },
  { id: 'kp_ambient', group: '战术与交互', label: 'KP 氛围底音', desc: 'KP 手动场景氛围提示' },
  { id: 'hurt_male', group: '受击与危机', label: '男角色受击 (随机)', desc: '男声线掉血时随机抽取' },
  { id: 'hurt_female', group: '受击与危机', label: '女角色受击 (随机)', desc: '女声线掉血时随机抽取' },
  { id: 'stress_alert', group: '受击与危机', label: '压力 / 濒死', desc: '50% 重伤 / 100% 疯狂发作 / 0 HP 濒死' },
  { id: 'red_circle', group: '受击与危机', label: '红圈锁定 (危)', desc: '附加红圈与现实检定预警（解除时不响）' },
];

export interface PrattlingPateOption {
  id: string;
  label: string;
  quote: string;
}

/** 自由动作「说话」对应的 8 个唤声泥颅 */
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

/** 动物棋子自由动作「吠叫」对应的发声选项（复用 sfx_pack 动物槽位） */
export const ANIMAL_BARK_OPTIONS: PrattlingPateOption[] = [
  { id: 'custom_30', label: '汪汪叫', quote: '汪！汪汪！' },
  { id: 'custom_32', label: '低吼哈气', quote: '呜……（露出獠牙低吼）' },
  { id: 'custom_38', label: '仰天嚎叫', quote: '嗷呜——！' },
];

/** 同类多槽合并随机池（不改动本地文件名，由引擎动态合并候选列表） */
const MERGED_SLOT_POOLS: Record<string, { sources: string[]; fallback?: BuiltInSfxSlotId }> = {
  heal_relief: { sources: ['heal_relief', 'custom_61', 'custom_44', 'custom_8'], fallback: 'heal_relief' },
  fx_chainsaw: { sources: ['custom_14', 'custom_62'], fallback: 'melee_slash' },
  fx_flamethrower: { sources: ['custom_12', 'custom_51', 'custom_2'], fallback: 'stress_alert' },
  fx_taser: { sources: ['custom_10', 'custom_25'], fallback: 'melee_pierce' },
  fx_explosion: { sources: ['custom_7', 'custom_15'], fallback: 'gun_shotgun' },
  fx_combat_start: { sources: ['custom_39'], fallback: 'turn_start' },
  fx_enemy_kill: { sources: ['custom_57'] },
  fx_equip: { sources: ['custom_58', 'custom_3'] },
  fx_unequip: { sources: ['custom_6'] },
  fx_special_terrain: { sources: ['custom_47'] },
  fx_coup_de_grace: { sources: ['custom_4', 'custom_19'], fallback: 'melee_pierce' },
  fx_parry_counter: { sources: ['custom_60', 'custom_50', 'custom_42', 'custom_5'], fallback: 'melee_clash' },
  fx_stagger: { sources: ['custom_43'], fallback: 'melee_blunt' },
  fx_dog_hurt: { sources: ['custom_31'] },
};

export interface SfxBindingEntry {
  id: string;
  group: 'UI 与战局节点' | '掷骰与危机' | '枪械系统' | '近战与特种武器' | '战术与环境交互' | '受击与击杀' | '自由动作 · 唤声泥颅';
  feature: string;
  triggerDesc: string;
  slot: SfxSlotId;
  externalOnly?: boolean;
}

/** 全部功能 -> 音效槽位绑定总表（用于 KP 绑定排查页签） */
export const SFX_BINDING_CATALOG: SfxBindingEntry[] = [
  { id: 'b_ui_click', group: 'UI 与战局节点', feature: '点击二级菜单按钮', triggerDesc: '仅展开二级选择面板时轻响（换弹/开门等直发动作已静音防重）', slot: 'ui_click' },
  { id: 'b_ui_error', group: 'UI 与战局节点', feature: '点击置灰按钮 / 破门失败 / 锁死', triggerDesc: '置灰点击 或 日志含「破门失败|打不开|锁死」', slot: 'ui_error' },
  { id: 'b_clippy', group: 'UI 与战局节点', feature: 'Clippy 助手弹出提示', triggerDesc: 'Clippy 冒泡时直接调用', slot: 'clippy_pop' },
  { id: 'b_combat_start', group: 'UI 与战局节点', feature: '正式开战 / 进入战斗', triggerDesc: '日志含「战斗开始|开启战斗|进入战斗|进入突袭轮|正式开战|第1战斗轮正式开始」', slot: 'fx_combat_start' },
  { id: 'b_turn_start', group: 'UI 与战局节点', feature: '先攻回合切换', triggerDesc: 'turn 类日志含「轮到|回合开始|进入第X轮|先攻|结束回合」', slot: 'turn_start' },

  { id: 'b_dice', group: '掷骰与危机', feature: '常规技能掷骰 / 近战挥空', triggerDesc: 'roll 类日志 或 近战未命中/闪避成功', slot: 'dice_roll' },
  { id: 'b_crit', group: '掷骰与危机', feature: '大成功 (01 · 敲门节奏)', triggerDesc: 'entry.roll.level === "critical"（最高优先级）', slot: 'roll_crit' },
  { id: 'b_fumble', group: '掷骰与危机', feature: '大失败 (96-100 · Sad Trombone)', triggerDesc: 'entry.roll.level === "fumble"（最高优先级）', slot: 'roll_fumble' },
  { id: 'b_red_circle', group: '掷骰与危机', feature: '红圈锁定 / 现实检定', triggerDesc: 'entry.kind === "red_circle"（解除红圈时不触发）', slot: 'red_circle' },
  { id: 'b_stress', group: '掷骰与危机', feature: '压力 / 重伤 / 疯狂发作 / 濒死', triggerDesc: 'stress 类日志，或伤害引发濒死/重伤时延后 360ms 追加', slot: 'stress_alert' },

  { id: 'b_gun_hg', group: '枪械系统', feature: '手枪 / 左轮 / 默认射击', triggerDesc: '日志含「手枪|左轮|射击|开火|抵近」（严格先于受击音）', slot: 'gun_handgun' },
  { id: 'b_gun_rf', group: '枪械系统', feature: '步枪 / 狙击 / 冲锋枪', triggerDesc: '日志含「步枪|狙击|冲锋枪」', slot: 'gun_rifle' },
  { id: 'b_gun_sg', group: '枪械系统', feature: '霰弹枪 / 独头弹', triggerDesc: '日志含「霰弹|独头弹」', slot: 'gun_shotgun' },
  { id: 'b_gun_rl', group: '枪械系统', feature: '换弹 / 排障 / 快装', triggerDesc: '日志含「换弹|装填|排障|快装」（点击时不再叠播点击音）', slot: 'gun_reload' },
  { id: 'b_gun_em', group: '枪械系统', feature: '空枪 / 卡壳 / 弹药耗尽', triggerDesc: '日志含「卡壳|空枪|弹药不足|弹药耗尽」', slot: 'gun_empty' },

  { id: 'b_m_blunt', group: '近战与特种武器', feature: '近战·钝击 / 重击（默认近战）', triggerDesc: 'damage 或 命中/造成伤害 且未命中其他武器关键词', slot: 'melee_blunt' },
  { id: 'b_m_slash', group: '近战与特种武器', feature: '近战·利刃 / 斩击', triggerDesc: '近战命中且含「砍|斩|斧|刀|剑|镰|锯|碎玻璃|利刃|割|劈」', slot: 'melee_slash' },
  { id: 'b_m_pierce', group: '近战与特种武器', feature: '近战·穿刺 / 突刺 / 弓弩', triggerDesc: '近战命中且含「穿刺|突刺|捅|戳|贯穿|长矛|标枪|匕首|短刀|冰锥|尖刺|针|弩|箭」（已排除贯穿规则提示语）', slot: 'melee_pierce' },
  { id: 'b_m_unarm', group: '近战与特种武器', feature: '近战·徒手 / 拳脚 / 擒抱', triggerDesc: '近战命中且含「徒手|空手|赤手|1d3+db|挥拳|拳|踢|踹|擒抱|摔|头槌|肘击|膝撞|冲撞|撞击|格斗」', slot: 'melee_unarmed' },
  { id: 'b_m_bite', group: '近战与特种武器', feature: '近战·撕咬 / 爪击 / 野兽', triggerDesc: '近战命中且含「撕咬|啃咬|咬|扑咬|利爪|爪击|触手|野兽|猎犬|恶犬|狼」', slot: 'melee_bite' },
  { id: 'b_m_clash', group: '近战与特种武器', feature: '招架 / 格挡 / 完全未破防', triggerDesc: '日志含「招架|格挡|弹开|未破防|造成0点|实际掉血0|-0 HP」', slot: 'melee_clash' },
  { id: 'b_parry', group: '近战与特种武器', feature: '反击命中 / 弹反 / 防反', triggerDesc: '日志含「反击成功|反击命中|防守/反击胜出|弹反|防反」', slot: 'fx_parry_counter' },
  { id: 'b_stagger', group: '近战与特种武器', feature: '削韧 / 绊倒 / 击倒 / 眩晕', triggerDesc: '非落空且含「削韧|绊倒|击倒|眩晕|失衡」', slot: 'fx_stagger' },
  { id: 'b_cdg', group: '近战与特种武器', feature: '致命一击 / 协同处决', triggerDesc: '非落空且含「致命一击|协同处决|处决」', slot: 'fx_coup_de_grace' },
  { id: 'b_chainsaw', group: '近战与特种武器', feature: '特种武器·电锯 / 链锯', triggerDesc: '非落空且含「电锯|链锯」', slot: 'fx_chainsaw' },
  { id: 'b_flame', group: '近战与特种武器', feature: '特种武器·喷火器 / 着火燃烧', triggerDesc: '非落空且含「喷火器|火焰喷射|着火|燃烧|引燃|火海」', slot: 'fx_flamethrower' },
  { id: 'b_taser', group: '近战与特种武器', feature: '特种武器·电击枪 / 高压电弧', triggerDesc: '非落空且含「电击枪|泰瑟|电弧|高压电|特斯拉」', slot: 'fx_taser' },
  { id: 'b_boom', group: '近战与特种武器', feature: '特种武器·爆炸 / 手雷 / 燃烧瓶', triggerDesc: '非落空且含「爆炸|手雷|手榴弹|炸药|炸弹|爆破|燃烧瓶」', slot: 'fx_explosion' },

  { id: 'b_env_brk', group: '战术与环境交互', feature: '掩体破坏 / 破门成功 / 易碎碎裂', triggerDesc: '日志含「掩体破坏/摧毁/瓦砾|破门成功|碎裂|击碎|打碎|耐久归零」', slot: 'env_break' },
  { id: 'b_door', group: '战术与环境交互', feature: '开关门 / 启动机关', triggerDesc: '日志含「开关门|推开门|拉开门|开门|关门|启动机关|打开机关」', slot: 'door_action' },
  { id: 'b_pickup', group: '战术与环境交互', feature: '拾取 / 捡起武器与物品', triggerDesc: '日志含「拾起|拾取|捡起|捡回」', slot: 'weapon_pickup' },
  { id: 'b_drop', group: '战术与环境交互', feature: '武器掉落 / 扔地上 / 缴械', triggerDesc: '日志含「缴械|扔地上|松手丢弃|丢弃|掉落」', slot: 'weapon_drop' },
  { id: 'b_equip', group: '战术与环境交互', feature: '拔出 / 装备武器', triggerDesc: '非攻击日志含「拔出|装备|左手拔|右手拔|双手持|切出」', slot: 'fx_equip', externalOnly: true },
  { id: 'b_unequip', group: '战术与环境交互', feature: '收起 / 卸下武器', triggerDesc: '非攻击日志含「收起|卸下|收左手|收右手|取消装备」', slot: 'fx_unequip', externalOnly: true },
  { id: 'b_terrain', group: '战术与环境交互', feature: '踩入困难 / 特殊地形', triggerDesc: '日志含「踩入困难地形|踩入X地形」', slot: 'fx_special_terrain', externalOnly: true },
  { id: 'b_animal', group: '战术与环境交互', feature: '动物常规 / 特殊指令', triggerDesc: '日志含「宠物令|驯兽令|动物指令|下达指令」', slot: 'animal_order' },
  { id: 'b_heal', group: '战术与环境交互', feature: '急救 / 回血 / 精神分析 / 深呼吸', triggerDesc: '日志含「急救|止血|拉起|回血|恢复HP|深呼吸|安抚|精神分析|减压|幽你一默|喝血瓶|吃药」', slot: 'heal_relief' },

  { id: 'b_hurt_m', group: '受击与击杀', feature: '男角色掉血受击（武器起播后 +240ms）', triggerDesc: '造成实际伤害且锁定掉血者声线为「男」', slot: 'hurt_male' },
  { id: 'b_hurt_f', group: '受击与击杀', feature: '女角色掉血受击（武器起播后 +240ms）', triggerDesc: '造成实际伤害且锁定掉血者声线为「女」', slot: 'hurt_female' },
  { id: 'b_hurt_dog', group: '受击与击杀', feature: '动物 / 猎犬掉血受击（+240ms）', triggerDesc: '造成实际伤害且掉血者为默认动物（或可在声线配置里改「自定」怪物音）', slot: 'fx_dog_hurt', externalOnly: true },
  { id: 'b_kill', group: '受击与击杀', feature: '目标 HP 归零 / 击杀（+500ms）', triggerDesc: '造成实际伤害且含「HP归零|击杀|倒下|死亡|HP=0」', slot: 'fx_enemy_kill', externalOnly: true },

  ...PRATTLING_PATES.map((p) => ({
    id: `b_pate_${p.id}`,
    group: '自由动作 · 唤声泥颅' as const,
    feature: `说话 →「${p.label}」`,
    triggerDesc: `底部栏「自由 → 说话」点击后全桌广播 PLAY_SFX("${p.id}")`,
    slot: p.id,
  })),
  ...ANIMAL_BARK_OPTIONS.map((p) => ({
    id: `b_bark_${p.id}`,
    group: '自由动作 · 唤声泥颅' as const,
    feature: `动物吠叫 →「${p.label}」`,
    triggerDesc: `动物棋子点「吠叫」后全桌广播 PLAY_SFX("${p.id}")`,
    slot: p.id,
  })),
];

export interface RoomSfxMetadata {
  version: 1;
  baseUrl: string;
  blockedFiles?: string[];
}

export interface SfxCue {
  slot: SfxSlotId;
  delayMs?: number;
  externalOnly?: boolean;
}

export interface SfxLogInput {
  kind: string;
  title: string;
  detail: string;
  roll?: { level?: string };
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
}

interface SfxManifest {
  variants?: Record<string, string[]>;
  customLabels?: Record<string, string>;
}

export interface CustomSlotEntry {
  id: string;
  label: string;
  count: number;
  category: 'pate' | 'monster' | 'combat' | 'other';
}

const KEY_VOLUME = 'mzb_sfx_volume';
const KEY_MUTED = 'mzb_sfx_muted';
const KEY_TRACE = 'mzb_sfx_trace_v1';
const KEY_BLOCKED_FILES = 'mzb_sfx_blocked_files_v1';
const MAX_TRACE_ITEMS = 25;

const BUILTIN_ID_SET = new Set<string>(SFX_SLOTS.map((s) => s.id));
const BUILTIN_LABEL_MAP = new Map<string, string>(SFX_SLOTS.map((s) => [s.id, s.label]));
const MONSTER_RE = /怪|食尸鬼|血肉|吼|嚎|尖啸|神话|虚体|电波|狗|苍蝇|蚊虫|蝙蝠|末影人|烤火|被发现|隐形|泥怪/;
const COMBAT_EXT_RE = /弹反|防反|削韧|处决|致命|杀死|战斗|回合|装备|掉落|获得|血瓶|回血|喝水|电锯|喷火|电击|爆炸|火|地形|检定/;

let audioCtx: AudioContext | null = null;
let cachedRoomBaseUrl = '';
let manifestLoadedForUrl = '';
let manifestVariants: Record<string, string[]> = {};
let manifestCustomLabels: Record<string, string> = {};
let activeUiClickAudio: HTMLAudioElement | null = null;

const lastPlayedAt = new Map<string, number>();
const lastVariantIdx = new Map<string, number>();
const lastVariantTag = new Map<string, string>();
const extUrlCache = new Map<string, string | null>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function getSfxVolume(): number {
  try {
    const raw = localStorage.getItem(KEY_VOLUME);
    if (raw === null) return 0.7;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.7;
  } catch {
    return 0.7;
  }
}

export function setSfxVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, vol));
  try {
    localStorage.setItem(KEY_VOLUME, String(clamped));
  } catch {
    // ignore
  }
}

export function isSfxMuted(): boolean {
  try {
    return localStorage.getItem(KEY_MUTED) === '1';
  } catch {
    return false;
  }
}

export function setSfxMuted(muted: boolean): void {
  try {
    localStorage.setItem(KEY_MUTED, muted ? '1' : '0');
  } catch {
    // ignore
  }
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
    extUrlCache.clear();
    lastVariantIdx.clear();
    lastVariantTag.clear();
  }
}

export function getCachedRoomSfxBaseUrl(): string {
  return cachedRoomBaseUrl;
}

export function getSlotDisplayLabel(slot: string): string {
  return BUILTIN_LABEL_MAP.get(slot) ?? manifestCustomLabels[slot] ?? slot;
}

export function getMergedSourceSlots(slot: string): string[] {
  return MERGED_SLOT_POOLS[slot]?.sources ?? [slot];
}

export function getBindingResolvedFiles(slot: string): ResolvedBindingFile[] {
  const sources = getMergedSourceSlots(slot);
  const out: ResolvedBindingFile[] = [];
  for (const srcId of sources) {
    const files = manifestVariants[srcId];
    if (!files || files.length === 0) continue;
    const label = getSlotDisplayLabel(srcId);
    for (const file of files) {
      out.push({ file, sourceSlot: srcId, sourceLabel: label });
    }
  }
  return out;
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

function collectMergedVariants(slot: string): string[] {
  const blocked = loadBlockedFilesSet();
  const merged = MERGED_SLOT_POOLS[slot];
  if (merged) {
    const out: string[] = [];
    for (const srcId of merged.sources) {
      const arr = manifestVariants[srcId];
      if (arr && arr.length > 0) {
        for (const f of arr) {
          if (!blocked.has(f)) out.push(f);
        }
      }
    }
    return out;
  }
  return (manifestVariants[slot] ?? []).filter((f) => !blocked.has(f));
}

export function getSlotVariantCount(slot: string): number {
  return collectMergedVariants(slot).length;
}

export function getLastVariantTag(slot: string): string | undefined {
  return lastVariantTag.get(slot);
}

export function getCustomSlotEntries(): CustomSlotEntry[] {
  const entries: CustomSlotEntry[] = [];
  for (const [id, files] of Object.entries(manifestVariants)) {
    if (BUILTIN_ID_SET.has(id) || !files || files.length === 0) continue;
    const label = manifestCustomLabels[id] ?? id;
    const category: CustomSlotEntry['category'] = PRATTLING_PATE_ID_SET.has(id)
      ? 'pate'
      : MONSTER_RE.test(label)
      ? 'monster'
      : COMBAT_EXT_RE.test(label)
      ? 'combat'
      : 'other';
    entries.push({ id, label, count: files.length, category });
  }
  const order: Record<CustomSlotEntry['category'], number> = { pate: 0, monster: 1, combat: 2, other: 3 };
  entries.sort((a, b) => {
    const co = order[a.category] - order[b.category];
    if (co !== 0) return co;
    return a.label.localeCompare(b.label, 'zh-CN');
  });
  return entries;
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
      return;
    }
    const data = (await resp.json()) as SfxManifest;
    const cleaned: Record<string, string[]> = {};
    if (data && data.variants && typeof data.variants === 'object') {
      for (const [k, v] of Object.entries(data.variants)) {
        if (Array.isArray(v)) {
          const valid = v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
          if (valid.length > 0) {
            cleaned[k] = valid;
          }
        }
      }
    }
    const labels: Record<string, string> = {};
    if (data && data.customLabels && typeof data.customLabels === 'object') {
      for (const [k, v] of Object.entries(data.customLabels)) {
        if (typeof v === 'string' && v.trim().length > 0) {
          labels[k] = v.trim();
        }
      }
    }
    manifestVariants = cleaned;
    manifestCustomLabels = labels;
  } catch {
    manifestVariants = {};
    manifestCustomLabels = {};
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
    await OBR.room.setMetadata({
      [META_KEYS.ROOM_SFX]: {
        version: 1,
        baseUrl: clean,
        blockedFiles: getBlockedSfxFiles(),
      } satisfies RoomSfxMetadata,
    });
  }
  await reloadRoomSfxManifest(true);
  return clean;
}

export async function saveRoomBlockedSfxFiles(files: string[]): Promise<void> {
  const cleanList = Array.from(new Set(files.filter((f) => typeof f === 'string' && f.trim().length > 0)));
  persistBlockedFilesSet(new Set(cleanList));
  if (OBR.isAvailable) {
    await OBR.room.setMetadata({
      [META_KEYS.ROOM_SFX]: {
        version: 1,
        baseUrl: cachedRoomBaseUrl,
        blockedFiles: cleanList,
      } satisfies RoomSfxMetadata,
    });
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
    case 'gun_reload':
      noiseBurst(ctx, master, { start: now, dur: 0.04, gain: 0.38, filterType: 'bandpass', freq: 2400, q: 4 });
      noiseBurst(ctx, master, { start: now + 0.11, dur: 0.055, gain: 0.45, filterType: 'bandpass', freq: 1750, q: 3.5 });
      tone(ctx, master, { type: 'square', freq: 720, endFreq: 980, start: now + 0.11, dur: 0.04, gain: 0.18 });
      break;
    case 'gun_empty':
      noiseBurst(ctx, master, { start: now, dur: 0.028, gain: 0.48, filterType: 'highpass', freq: 2200 });
      tone(ctx, master, { type: 'square', freq: 1350, endFreq: 600, start: now, dur: 0.025, gain: 0.22 });
      break;
    case 'melee_blunt':
      noiseBurst(ctx, master, { start: now, dur: 0.11, gain: 0.62, filterType: 'lowpass', freq: 680, endFreq: 140 });
      tone(ctx, master, { type: 'sine', freq: 155, endFreq: 44, start: now, dur: 0.12, gain: 0.76 });
      break;
    case 'melee_slash':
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
      tone(ctx, master, { type: 'triangle', freq: 1850 * jitter, endFreq: 1120, start: now, dur: 0.16, gain: 0.36 });
      tone(ctx, master, { type: 'sine', freq: 2680 * jitter, endFreq: 1940, start: now, dur: 0.22, gain: 0.24 });
      noiseBurst(ctx, master, { start: now, dur: 0.055, gain: 0.42, filterType: 'highpass', freq: 2600 });
      break;
    case 'weapon_drop':
      tone(ctx, master, { type: 'triangle', freq: 860, endFreq: 410, start: now, dur: 0.07, gain: 0.32 });
      noiseBurst(ctx, master, { start: now + 0.055, dur: 0.06, gain: 0.36, filterType: 'bandpass', freq: 1850, q: 2.5 });
      break;
    case 'weapon_pickup':
      tone(ctx, master, { type: 'triangle', freq: 460, endFreq: 820, start: now, dur: 0.06, gain: 0.28 });
      tone(ctx, master, { type: 'sine', freq: 920, endFreq: 1180, start: now + 0.055, dur: 0.07, gain: 0.22 });
      break;
    case 'env_break':
      noiseBurst(ctx, master, { start: now, dur: 0.22, gain: 0.72, filterType: 'bandpass', freq: 2400, endFreq: 680, q: 0.8 });
      tone(ctx, master, { type: 'sawtooth', freq: 180, endFreq: 55, start: now, dur: 0.14, gain: 0.5 });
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
    case 'kp_ambient':
      tone(ctx, master, { type: 'sine', freq: 78, endFreq: 66, start: now, dur: 0.55, gain: 0.35 });
      noiseBurst(ctx, master, { start: now, dur: 0.45, gain: 0.12, filterType: 'lowpass', freq: 320 });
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
      tone(ctx, master, { type: 'sine', freq: 92, endFreq: 68, start: now, dur: 0.18, gain: 0.65 });
      tone(ctx, master, { type: 'sine', freq: 96, endFreq: 62, start: now + 0.22, dur: 0.22, gain: 0.7 });
      tone(ctx, master, { type: 'sawtooth', freq: 440, endFreq: 415, start: now, dur: 0.38, gain: 0.12 });
      break;
    case 'red_circle':
      tone(ctx, master, { type: 'sawtooth', freq: 620, endFreq: 560, start: now, dur: 0.42, gain: 0.38 });
      tone(ctx, master, { type: 'square', freq: 311, endFreq: 288, start: now, dur: 0.45, gain: 0.28 });
      noiseBurst(ctx, master, { start: now, dur: 0.18, gain: 0.45, filterType: 'highpass', freq: 1600 });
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
        }
        resolve(ok);
      };
      audio.addEventListener('error', () => done(false), { once: true });
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => done(true)).catch(() => done(false));
      } else {
        done(true);
      }
      timerId = window.setTimeout(() => done(false), 5000);
    } catch {
      resolve(false);
    }
  });
}

/** 直接试听某个具体的音频文件名（供绑定排查页逐条试听） */
export async function playSpecificSfxFile(fileEntry: string): Promise<boolean> {
  const base = getEffectiveSfxBaseUrl();
  if (!base) return false;
  const vol = Math.max(0.05, getSfxVolume());
  const url = /^https?:\/\//i.test(fileEntry) ? fileEntry : `${base}${fileEntry}`;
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

export async function playSfx(
  slot: SfxSlotId,
  opts?: { force?: boolean; externalOnly?: boolean }
): Promise<'external' | 'synth' | 'muted'> {
  if (!opts?.force && isSfxMuted()) return 'muted';
  const rawVol = getSfxVolume();
  if (!opts?.force && rawVol <= 0.001) return 'muted';

  // 非点击类的真实动作音效一旦触发，立刻切断可能残留的 ui_click 尾音
  const isUiClick = slot === 'ui_click';
  if (!isUiClick) {
    stopActiveUiClick();
  }
  const vol = isUiClick ? Math.max(0.05, rawVol * 0.72) : rawVol;

  const nowMs = Date.now();
  const prevMs = lastPlayedAt.get(slot) ?? 0;
  if (!opts?.force && nowMs - prevMs < 60) return 'muted';
  lastPlayedAt.set(slot, nowMs);

  const base = getEffectiveSfxBaseUrl();
  if (base) {
    if (manifestLoadedForUrl !== base) {
      await reloadRoomSfxManifest(false);
    }

    const variants = collectMergedVariants(slot);
    if (variants.length > 0) {
      const pickedIdx = pickRandomIndexAvoidRepeat(slot, variants.length);
      const entry = variants[pickedIdx];
      const url = /^https?:\/\//i.test(entry) ? entry : `${base}${entry}`;
      const ok = await tryPlayExternalUrl(url, vol, isUiClick);
      if (ok) {
        lastVariantTag.set(
          slot,
          variants.length > 1 ? `外链 #${pickedIdx + 1}/${variants.length} (${entry})` : `外链 (${entry})`
        );
        return 'external';
      }
    }

    if (!slot.startsWith('fx_') && !slot.startsWith('custom_')) {
      const cacheKey = `${base}|${slot}`;
      const known = extUrlCache.get(cacheKey);
      if (typeof known === 'string') {
        const ok = await tryPlayExternalUrl(known, vol, isUiClick);
        if (ok) {
          lastVariantTag.set(slot, '外链');
          return 'external';
        }
      } else if (known === undefined) {
        for (const ext of ['mp3', 'ogg', 'wav']) {
          const candidate = `${base}${slot}.${ext}`;
          const ok = await tryPlayExternalUrl(candidate, vol, isUiClick);
          if (ok) {
            extUrlCache.set(cacheKey, candidate);
            lastVariantTag.set(slot, '外链');
            return 'external';
          }
        }
        extUrlCache.set(cacheKey, null);
      }
    }
  }

  if (opts?.externalOnly || slot.startsWith('custom_')) return 'muted';
  lastVariantTag.delete(slot);
  playSynthSlot(slot, vol);
  return 'synth';
}

/** 串行锚定播音：严格等前一条音效开始发声后，再计入下一条的相对延迟（彻底避免受击音抢在枪声前） */
export async function playSfxPlan(cues: SfxCue[], opts?: { force?: boolean }): Promise<void> {
  let prevDelay = 0;
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const targetDelay = cue.delayMs ?? 0;
    const deltaMs = i === 0 ? targetDelay : Math.max(0, targetDelay - prevDelay);
    if (deltaMs > 0) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, deltaMs));
    }
    await playSfx(cue.slot, { force: opts?.force, externalOnly: cue.externalOnly });
    prevDelay = targetDelay;
  }
}

function inferMeleeBranch(rawText: string): { slot: SfxSlotId; subRule: string } {
  // 剔除规则提示语（如「[极难/大成功，若武器贯穿可按规则补满伤]」），避免“贯穿”把徒手误判为穿刺
  const text = rawText
    .replace(/\[[^\]]*若武器贯穿[^\]]*\]/g, '')
    .replace(/（[^）]*若武器贯穿[^）]*）/g, '');

  if (/电锯|链锯/.test(text)) return { slot: 'fx_chainsaw', subRule: '近战分支:电锯' };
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
): { slot: SfxSlotId; externalOnly?: boolean; charName: string } | null {
  if (!roster) return null;
  const chars = Object.values(roster.characters).filter((c) => {
    if (!c.name) return false;
    if (c.voiceType === 'none') return false;
    if (c.voiceType === 'custom') return Boolean(c.customHurtSfxSlot);
    return c.kind === 'animal' || c.voiceType === 'male' || c.voiceType === 'female';
  });
  if (chars.length === 0) return null;

  const scored: Array<{ cue: { slot: SfxSlotId; externalOnly?: boolean; charName: string }; score: number }> = [];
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

      // 强受击信号：对抗结算的血条同步、承受伤害、出血、闪避失败、范围闪避实扣
      if (/^】?\s*血条已同步[：:]\s*-[1-9]/.test(after)) s += 60;
      if (/^】?\s*(?:承受伤害|受到\s*[1-9]|受伤|掉血|损失\s*[1-9]|失去\s*[1-9]|濒死|被击中|被命中|闪避失败)/.test(after)) s += 35;
      if (/^】?\s*[：:].*(?:实扣\s*[1-9]|掉血\s*[1-9]|失去\s*[1-9])/.test(after)) s += 35;
      if (/^】?\s*回合末【(?:动脉)?出血】/.test(after)) s += 35;
      if (/(?:命中|击中|伤及)\s*【?$/.test(before)) s += 20;
      if (/VS\s*$/.test(before) && !/防守\/反击胜出/.test(text)) s += 8;

      // 强攻击者 / 动作发起者 / 未掉血信号：严防播成攻方惨叫
      if (/攻方【?$/.test(before)) s -= 40;
      if (/^】?\s*(?:执行|使用|挥舞|发动|攻击|射击|开火|投掷|胜出|闪避成功|VS\b)/.test(after)) s -= 35;
      if (/^】?\s*血条已同步[：:].*(?:-0\s*HP|实际掉血\s*0|免疫|未破防)/.test(after)) s -= 60;

      if (s > bestScore) bestScore = s;
    }

    if (bestScore > 0) {
      const cue =
        ch.voiceType === 'custom' && ch.customHurtSfxSlot
          ? { slot: ch.customHurtSfxSlot as SfxSlotId, externalOnly: true, charName: ch.name }
          : ch.voiceType === 'male'
          ? { slot: 'hurt_male' as SfxSlotId, charName: ch.name }
          : ch.voiceType === 'female'
          ? { slot: 'hurt_female' as SfxSlotId, charName: ch.name }
          : { slot: 'fx_dog_hurt' as SfxSlotId, externalOnly: true, charName: ch.name };
      scored.push({ cue, score: bestScore });
    }
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  return scored[0].cue;
}

export function diagnoseSfxPlanFromLogEntry(
  entry: SfxLogInput,
  roster?: RoomRosterMetadata
): SfxDiagnosisResult {
  const text = `${entry.title} ${entry.detail}`;
  const cues: SfxCue[] = [];
  const reasons: string[] = [];
  let gunSfxDeferredToRoll = false;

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
  if (/声明【准备|准备·迎击冲锋/.test(text) && !/触发插队|触发准备动作/.test(text)) {
    return { matchedRule: '忽略：准备动作声明日志（未实际开火，静音）', cues };
  }

  const isMiss = /落空|闪避成功|未命中|挥空/.test(text);
  const isDamageLog = entry.kind === 'damage';
  const isCombatText = isDamageLog || /VS\b|伤害掷骰/.test(text);
  const zeroDamage = /实际掉血\s*0\b|造成\s*0\s*点|-0\s*HP|伤害归零|未破防|免疫所有/.test(text);

  if (entry.roll?.level === 'critical') {
    cues.push({ slot: 'roll_crit' });
    reasons.push('大成功判定(roll.level=critical)');
  } else if (entry.roll?.level === 'fumble') {
    cues.push({ slot: 'roll_fumble' });
    reasons.push('大失败判定(roll.level=fumble)');
  } else if (entry.kind === 'red_circle') {
    if (!/解除|清除|移除/.test(text)) {
      cues.push({ slot: 'red_circle' });
      reasons.push('红圈锁定预警(kind=red_circle)');
    } else {
      reasons.push('红圈解除（静音）');
    }
  } else if (/战斗开始|开启战斗|进入战斗|进入突袭轮|正式开战|第\s*1\s*战斗轮正式开始/.test(text)) {
    cues.push({ slot: 'fx_combat_start' });
    reasons.push('关键词:战斗开始');
  } else if (/掩体.*(?:破坏|摧毁|瓦砾)|破门成功|碎裂|击碎|打碎|耐久归零|化为瓦砾/.test(text)) {
    cues.push({ slot: 'env_break' });
    reasons.push('关键词:掩体/玻璃破碎');
  } else if (/破门失败|打不开|锁死/.test(text)) {
    cues.push({ slot: 'ui_error' });
    reasons.push('关键词:破门失败/锁死');
  } else if (/开关门|推开门|拉开门|开门|关门|启动机关|打开机关/.test(text)) {
    cues.push({ slot: 'door_action' });
    reasons.push('关键词:开关门/机关');
  } else if (/宠物令|驯兽令|普通指令|特殊指令|动物.*指令|下达.*指令/.test(text)) {
    cues.push({ slot: 'animal_order' });
    reasons.push('关键词:动物指令');
  } else if (
    !/(?:检定失败|未能止血|未能安抚|未能恢复|包扎失误|加重伤势)/.test(text) &&
    /急救|止血|拉起|回血|恢复\s*\d+\s*点?\s*HP|深呼吸|安抚|精神分析|减压|幽你一默|喝血瓶|吃药/.test(text)
  ) {
    cues.push({ slot: 'heal_relief' });
    reasons.push('关键词:急救/缓压/回血');
  } else if (/卡壳|空枪|弹药不足|弹药耗尽/.test(text)) {
    cues.push({ slot: 'gun_empty' });
    reasons.push('关键词:空枪/卡壳');
  } else if (/换弹|装填|排障|排除卡壳|快装/.test(text)) {
    cues.push({ slot: 'gun_reload' });
    reasons.push('关键词:换弹/排障');
  } else if (/拾起|拾取|捡起|捡回/.test(text)) {
    cues.push({ slot: 'weapon_pickup' });
    reasons.push('关键词:拾取/捡起');
  } else if (/缴械|扔地上|松手丢弃|丢弃|掉落/.test(text)) {
    cues.push({ slot: 'weapon_drop' });
    reasons.push('关键词:掉落/丢弃/缴械');
  } else if (!isCombatText && /收起|卸下|收左手|收右手|取消装备/.test(text)) {
    cues.push({ slot: 'fx_unequip', externalOnly: true });
    reasons.push('关键词:收起/卸下装备');
  } else if (!isCombatText && /拔出|装备|左手拔|右手拔|双手持|切出/.test(text)) {
    cues.push({ slot: 'fx_equip', externalOnly: true });
    reasons.push('关键词:拔出/装备武器');
  } else if (/踩入困难地形|踩入.*地形/.test(text)) {
    cues.push({ slot: 'fx_special_terrain', externalOnly: true });
    reasons.push('关键词:踩入特殊地形');
  } else if (/反击成功|反击命中|防守\/反击胜出|弹反|防反/.test(text)) {
    cues.push({ slot: 'fx_parry_counter' });
    reasons.push('关键词:反击命中/弹反');
  } else if (/招架|格挡|弹开|未破防|护甲完全抵消|硬度完全抵消|造成\s*0\s*点|实际掉血\s*0\b|-0\s*HP/.test(text)) {
    cues.push({ slot: 'melee_clash' });
    reasons.push('关键词:招架/格挡/未破防');
  } else if (entry.kind === 'turn' && /轮到|回合开始|进入第\s*\d+\s*轮|先攻|准备动作触发插队|结束回合/.test(text)) {
    cues.push({ slot: 'turn_start' });
    reasons.push('先攻回合切换');
  } else if (/^范围闪避结算/.test(entry.title)) {
    reasons.push('范围闪避结算（开火声已播，仅保留受击/击杀）');
  } else if (!/开场持械/.test(text) && !isMiss && /爆炸|手雷|手榴弹|炸药|炸弹|爆破|燃烧瓶/.test(text)) {
    cues.push({ slot: 'fx_explosion' });
    reasons.push('关键词:爆炸/手雷');
  } else if (!/开场持械/.test(text) && !isMiss && /喷火器|火焰喷射|着火|燃烧|引燃|火海/.test(text)) {
    cues.push({ slot: 'fx_flamethrower' });
    reasons.push('关键词:喷火器/燃烧');
  } else if (!/开场持械/.test(text) && !isMiss && /电击枪|泰瑟|电弧|高压电|特斯拉/.test(text)) {
    cues.push({ slot: 'fx_taser' });
    reasons.push('关键词:电击枪/电弧');
  } else if (!/开场持械/.test(text) && !isMiss && /电锯|链锯/.test(text)) {
    cues.push({ slot: 'fx_chainsaw' });
    reasons.push('关键词:电锯');
  } else if (
    !/开场持械/.test(text) &&
    /射击检定|双枪齐射|近距\s*15尺锥形散射|火力压制|枪反|霰弹|独头弹|步枪|狙击|冲锋枪|手枪|左轮|抵近射击|远程射击/.test(
      text
    )
  ) {
    gunSfxDeferredToRoll = true;
    reasons.push('枪械开火音已绑定至射击掷骰后 PLAY_SFX（此处静音并保留受击/击杀）');
  } else if (!isMiss && /致命一击|协同处决|处决/.test(text)) {
    cues.push({ slot: 'fx_coup_de_grace' });
    reasons.push('关键词:致命一击/处决');
  } else if (entry.kind === 'stress' || (!isDamageLog && /濒死|异化|战损|疯狂发作|重伤/.test(text))) {
    cues.push({ slot: 'stress_alert' });
    reasons.push('压力/濒死警报');
  } else if (!isMiss && /削韧|绊倒|击倒|眩晕|失衡/.test(text)) {
    cues.push({ slot: 'fx_stagger' });
    reasons.push('关键词:削韧/击倒');
  } else if (
    /(?:回合末【(?:动脉)?出血】|动脉出血|自残|自损\s*\d+\s*HP|伤口崩裂|加重伤势)/.test(text)
  ) {
    reasons.push('持续流血/自伤（免武器钝击音，直出受击与危机警报）');
  } else if (!isMiss && (isDamageLog || /命中|撕咬|造成\s*[1-9]\d*\s*点?.*伤害/.test(text))) {
    const m = inferMeleeBranch(text);
    cues.push({ slot: m.slot });
    reasons.push(m.subRule);
  } else if (entry.kind === 'roll' || (isMiss && isCombatText)) {
    cues.push({ slot: 'dice_roll' });
    reasons.push(isMiss ? '对抗未命中/挥空(掷骰反馈)' : '常规掷骰(kind=roll)');
  }

  const dealtDamage =
    !isMiss &&
    !zeroDamage &&
    (isDamageLog || /受到\s*[1-9]\d*\s*点|造成\s*[1-9]\d*\s*点?.*伤害|HP\s*-\s*[1-9]|-[1-9]\d*\s*HP|失去\s*[1-9]\d*\s*HP/.test(text));
  if (dealtDamage) {
    const hurtCue = resolveHurtTargetCueFromLog(text, roster);
    if (hurtCue) {
      cues.push({ slot: hurtCue.slot, delayMs: cues.length > 0 || gunSfxDeferredToRoll ? 240 : 0, externalOnly: hurtCue.externalOnly });
      reasons.push(`受击声线(${hurtCue.charName}→${hurtCue.slot})`);
    }
    if (isDamageLog && /濒死|异化|战损|疯狂发作|重伤/.test(text)) {
      cues.push({ slot: 'stress_alert', delayMs: 360 });
      reasons.push('伤害触发濒死/重伤追加');
    }
    if (/HP\s*归零|击杀|倒下|死亡|HP\s*[:=→>]\s*0\b|剩余\s*0\//.test(text)) {
      cues.push({ slot: 'fx_enemy_kill', delayMs: 500, externalOnly: true });
      reasons.push('击杀/归零追加');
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
