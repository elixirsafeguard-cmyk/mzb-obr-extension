import { describe, expect, it, vi } from 'vitest';
import type { RoomRosterMetadata } from '../types/metadata';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: { isAvailable: false },
}));

import {
  addVariantToSfxSlot,
  clearBlockedSfxFiles,
  clearRecentSfxPlaybackMetrics,
  createUserSfxSlot,
  deleteUserSfxSlot,
  diagnoseSfxPlanFromLogEntry,
  exportSfxConfigJson,
  getBindingResolvedFiles,
  getBlockedSfxFiles,
  getCustomSlotEntries,
  getRecentSfxPlaybackMetrics,
  getSfxFileLabel,
  getSfxVolume,
  importSfxConfigJson,
  isSfxFileBlocked,
  isSfxMuted,
  playSfxPlan,
  removeVariantFromSfxSlot,
  resetAllSfxOverrides,
  resolveGunSfxSlot,
  restoreSfxSlotDefaults,
  setSfxFileBlocked,
  setSfxFileLabelOverride,
  setSfxMuted,
  setSfxVolume,
  SFX_BINDING_CATALOG,
  SFX_SLOTS,
  subscribeSfxPrefsChange,
} from './sfxEngine';

const sampleRoster = {
  version: 1,
  characters: {
    pc_bill: { id: 'pc_bill', name: '比尔', kind: 'pc', voiceType: 'male' },
    pc_lily: { id: 'pc_lily', name: '莉莉', kind: 'pc', voiceType: 'female' },
    pet_rex: { id: 'pet_rex', name: '雷克斯', kind: 'animal' },
    npc_warden: { id: 'npc_warden', name: '锈钟典狱长', kind: 'npc', voiceType: 'custom', customHurtSfxSlot: 'custom_56' },
  },
} as unknown as RoomRosterMetadata;

describe('sfxEngine 资产完整性与全场景触发矩阵', () => {
  it('黑名单过滤：屏蔽、检查、取消屏蔽与清空单文件正常生效', () => {
    clearBlockedSfxFiles();
    expect(getBlockedSfxFiles()).toEqual([]);

    setSfxFileBlocked('gun_handgun_02.mp3', true);
    expect(isSfxFileBlocked('gun_handgun_02.mp3')).toBe(true);
    expect(getBlockedSfxFiles()).toContain('gun_handgun_02.mp3');

    setSfxFileBlocked('gun_handgun_02.mp3', false);
    expect(isSfxFileBlocked('gun_handgun_02.mp3')).toBe(false);

    setSfxFileBlocked('hurt_male_01.wav', true);
    clearBlockedSfxFiles();
    expect(getBlockedSfxFiles()).toEqual([]);
  });

  it('音效目录元数据完整性：内置槽位与绑定总表无空缺', () => {
    expect(SFX_SLOTS.length).toBeGreaterThanOrEqual(28);
    expect(SFX_BINDING_CATALOG.length).toBeGreaterThan(30);
  });

  it('枪械槽位分类：手枪/步枪/霰弹枪及中英文武器名正确映射', () => {
    expect(resolveGunSfxSlot('handgun', 'firearms_handgun', '.38左轮')).toBe('gun_handgun');
    expect(resolveGunSfxSlot('rifle', 'firearms_rifle', '春田步枪')).toBe('gun_rifle');
    expect(resolveGunSfxSlot('shotgun', 'firearms_shotgun', '锯短双管霰弹')).toBe('gun_shotgun');
    expect(resolveGunSfxSlot('shotgun_slug', undefined, '独头弹')).toBe('gun_shotgun');
    expect(resolveGunSfxSlot(undefined, undefined, '汤姆逊冲锋枪')).toBe('gun_rifle');
  });

  it('A1 骰停揭晓制：0ms 掷骰 -> +220ms 大成功/大失败揭晓 -> +360ms 武器动作 -> +600ms 受击痛呼', () => {
    const crit = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 锈钟典狱长 => 比尔 胜出',
        detail: '【消防斧】命中，【锈钟典狱长】血条已同步：-8 HP',
        roll: { level: 'critical' },
      },
      sampleRoster
    );
    expect(crit.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'roll_crit', delayMs: 220 },
      { slot: 'melee_slash', delayMs: 360 },
      { slot: 'custom_56', delayMs: 600 },
    ]);

    const fumble = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '比尔 执行【急救】→ 莉莉',
        detail: '急救大失败！包扎失误加重伤势，目标【莉莉】-1 HP',
        roll: { level: 'fumble' },
      },
      sampleRoster
    );
    expect(fumble.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'roll_fumble', delayMs: 220 },
      { slot: 'hurt_female', delayMs: 460 },
    ]);
    expect(fumble.cues.some((c) => c.slot === 'heal_relief' || c.slot === 'melee_blunt')).toBe(
      false
    );
  });

  it('急救成功播治愈音，急救失败严禁误播治愈音', () => {
    const ok = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'status',
        title: '莉莉 执行【急救】→ 比尔',
        detail: '急救成功！目标【比尔】：已止血并恢复 1 HP',
      },
      sampleRoster
    );
    expect(ok.cues.map((c) => c.slot)).toContain('heal_relief');

    const fail = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'turn',
        title: '莉莉 执行【急救】→ 比尔',
        detail: '对【比尔】急救检定失败，未能止血或恢复 HP',
      },
      sampleRoster
    );
    expect(fail.cues.map((c) => c.slot)).not.toContain('heal_relief');
  });

  it('回合末出血 / 动脉出血 / 自残不误播敲闷棍(melee_blunt)，直接出受击声线与危机警报', () => {
    const bleed = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '比尔 回合末【动脉出血】',
        detail: '失去 2 HP (1d3=2)，当前 HP 0/14；HP 归零！进入【濒死】+【瘫痪】',
      },
      sampleRoster
    );
    expect(bleed.cues.map((c) => c.slot)).not.toContain('melee_blunt');
    expect(bleed.cues.map((c) => c.slot)).toContain('hurt_male');
    expect(bleed.cues.map((c) => c.slot)).toContain('stress_male');

    const femStress = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'stress',
        title: '莉莉 压力达到 100% 疯狂发作',
        detail: '陷入疯狂发作并触发达摩克里斯',
      },
      sampleRoster
    );
    expect(femStress.cues.map((c) => c.slot)).toEqual(['stress_female']);

    const genericStress = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'stress',
        title: '锈钟典狱长 陷入重伤危机',
        detail: '怪物压力预警',
      },
      sampleRoster
    );
    expect(genericStress.cues.map((c) => c.slot)).toEqual(['stress_alert']);

    const selfHarm = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '莉莉 执行【自残】',
        detail: '自损 2 HP (1d3=2)，解除迷魂/困惑并压制疯狂 1 轮',
      },
      sampleRoster
    );
    expect(selfHarm.cues.map((c) => c.slot)).not.toContain('melee_blunt');
  });

  it('受击声线严防误判攻方：比尔攻击莉莉时按 A1 依次播掷骰 -> 穿刺 -> 女声受击，绝不误播男声', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 莉莉 => 比尔 胜出',
        detail: '【匕首】伤害掷骰 1d4+1d4 = 5 | 【莉莉】血条已同步：-5 HP (剩余 9/14)',
      },
      sampleRoster
    );
    expect(res.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'melee_pierce', delayMs: 220 },
      { slot: 'hurt_female', delayMs: 460 },
    ]);
    expect(res.cues.map((c) => c.slot)).not.toContain('hurt_male');
  });

  it('近战 5 大分支 + 贯穿规则提示语不误导徒手为穿刺', () => {
    const unarmed = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 锈钟典狱长 => 比尔 胜出',
        detail: '【徒手】伤害掷骰 1d3+1d4 = 5 [极难/大成功，若武器贯穿可按规则补满伤] | 【锈钟典狱长】血条已同步：-3 HP',
      },
      sampleRoster
    );
    expect(unarmed.cues.map((c) => c.slot)).toContain('melee_unarmed');
    expect(unarmed.cues.map((c) => c.slot)).not.toContain('melee_pierce');

    const slash = diagnoseSfxPlanFromLogEntry(
      { kind: 'damage', title: '消防斧挥砍命中', detail: '造成 6 点伤害' },
      sampleRoster
    );
    expect(slash.cues[0]?.slot).toBe('melee_slash');

    const bite = diagnoseSfxPlanFromLogEntry(
      { kind: 'damage', title: '猎犬扑咬撕咬命中', detail: '造成 4 点伤害' },
      sampleRoster
    );
    expect(bite.cues[0]?.slot).toBe('melee_bite');
  });

  it('红圈锁定播放预警，红圈解除静音；准备动作声明与回合小结静音防重播', () => {
    const rcLock = diagnoseSfxPlanFromLogEntry({
      kind: 'red_circle',
      title: '锈钟典狱长 锁定红圈 → 比尔',
      detail: '触发 POW 现实检定',
    });
    expect(rcLock.cues.map((c) => c.slot)).toEqual(['red_circle']);

    const rcClear = diagnoseSfxPlanFromLogEntry({
      kind: 'red_circle',
      title: '红圈已解除',
      detail: '自动解除比尔的红圈锁定',
    });
    expect(rcClear.cues).toEqual([]);

    const summary = diagnoseSfxPlanFromLogEntry({
      kind: 'turn',
      title: '[第1轮] 比尔 回合行动小结',
      detail: '1. 手枪射击 → 锈钟典狱长',
    });
    expect(summary.cues).toEqual([]);

    const readyDeclare = diagnoseSfxPlanFromLogEntry({
      kind: 'turn',
      title: '比尔 声明【准备动作】',
      detail: '条件：敌人靠近，预备动作：霰弹开火',
    });
    expect(readyDeclare.cues).toEqual([]);
  });

  it('枪械单发/双枪 A1 原子时间轴：0ms 掷骰 -> 大成功揭晓(若有) -> 连发枪声 -> 受击声线 -> 击杀音', () => {
    const shot = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '[第1轮] 比尔 发动【双枪齐射】(整轮) → 锈钟典狱长',
        detail: '主手【左轮】命中 → 伤8(实扣6)｜【锈钟典狱长】血条已同步：-6 HP (剩余 0/24)',
        weaponSfxSlots: ['gun_handgun', 'gun_handgun'],
      },
      sampleRoster
    );
    expect(shot.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'gun_handgun', delayMs: 220 },
      { slot: 'gun_handgun', delayMs: 380 },
      { slot: 'custom_56', delayMs: 620 },
      { slot: 'monster_death', delayMs: 880 },
    ]);

    const critSingleShot = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '[第1轮] 比尔 执行【远程射击】 → 锈钟典狱长 (掷伤 10)',
        detail: '射击检定：出目 01 [大成功]；【锈钟典狱长】血条已同步：-10 HP (剩余 14/24)',
        roll: { level: 'critical' },
        weaponSfxSlots: ['gun_rifle'],
      },
      sampleRoster
    );
    expect(critSingleShot.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'roll_crit', delayMs: 220 },
      { slot: 'gun_rifle', delayMs: 360 },
      { slot: 'custom_56', delayMs: 600 },
    ]);
  });

  it('按 PC 精细指定受击变体：同一性别不同角色互不串声线', () => {
    const perPcRoster = {
      version: 1,
      characters: {
        pc_a: {
          id: 'pc_a',
          name: '爱丽丝',
          kind: 'pc',
          voiceType: 'female',
          customHurtFiles: ['hurt_female_4.ogg', 'hurt_female_5.ogg'],
        },
        pc_b: {
          id: 'pc_b',
          name: '伊娃',
          kind: 'pc',
          voiceType: 'female',
          customHurtFiles: ['hurt_female_12.ogg'],
        },
      },
    } as unknown as RoomRosterMetadata;

    const hitA = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战对抗：怪物 VS 爱丽丝 => 怪物 胜出',
        detail: '【爱丽丝】血条已同步：-4 HP (剩余 8/12)',
      },
      perPcRoster
    );
    const hitB = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战对抗：怪物 VS 伊娃 => 怪物 胜出',
        detail: '【伊娃】血条已同步：-3 HP (剩余 9/12)',
      },
      perPcRoster
    );
    expect(hitA.cues.find((c) => c.slot === 'hurt_female')?.files).toEqual([
      'hurt_female_4.ogg',
      'hurt_female_5.ogg',
    ]);
    expect(hitB.cues.find((c) => c.slot === 'hurt_female')?.files).toEqual([
      'hurt_female_12.ogg',
    ]);
  });

  it('自由删改音效槽、自建槽位、改备注名及 JSON 导入导出完整闭环', async () => {
    await resetAllSfxOverrides(false);
    const created = await createUserSfxSlot('深潜者低吼', false);
    await addVariantToSfxSlot(created.slotId, 'https://example.com/deep_one.ogg', '深海咆哮', false);
    await setSfxFileLabelOverride('https://example.com/deep_one.ogg', '深海潮汐咆哮', false);

    expect(getSfxFileLabel('https://example.com/deep_one.ogg')).toBe('深海潮汐咆哮');
    expect(getBindingResolvedFiles(created.slotId).map((f) => f.file)).toEqual([
      'https://example.com/deep_one.ogg',
    ]);

    const snapshot = exportSfxConfigJson();
    await deleteUserSfxSlot(created.slotId, false);
    expect(getBindingResolvedFiles(created.slotId)).toEqual([]);

    await importSfxConfigJson(snapshot, false);
    expect(getBindingResolvedFiles(created.slotId).map((f) => f.file)).toEqual([
      'https://example.com/deep_one.ogg',
    ]);

    await removeVariantFromSfxSlot(created.slotId, 'https://example.com/deep_one.ogg', false);
    expect(getBindingResolvedFiles(created.slotId)).toEqual([]);
    await restoreSfxSlotDefaults(created.slotId, false);
    await resetAllSfxOverrides(false);
  });

  it('新动作关键词路由：火力压制、灭火蒸汽、手电开关与手铐捆绑', () => {
    const sup = diagnoseSfxPlanFromLogEntry({
      kind: 'turn',
      title: '[第2轮] 路易莎 执行【火力压制(-2弹)】',
      detail: 'MP5 消耗 2 弹，目标陷入受压制',
    });
    expect(sup.cues.map((c) => c.slot)).toEqual(['gun_suppress']);

    const ext = diagnoseSfxPlanFromLogEntry({
      kind: 'system',
      title: '使用灭火器扑灭火海',
      detail: '原位生成 2 处浓密蒸汽',
    });
    expect(ext.cues.map((c) => c.slot)).toEqual(['fx_extinguish']);

    const light = diagnoseSfxPlanFromLogEntry({
      kind: 'turn',
      title: '比尔 开启手电筒照明',
      detail: '已生成 60° 锥形手电光束',
    });
    expect(light.cues.map((c) => c.slot)).toEqual(['light_toggle']);

    const bind = diagnoseSfxPlanFromLogEntry({
      kind: 'turn',
      title: '比尔 执行【用道具/捆绑】',
      detail: '使用金属手铐控制目标',
    });
    expect(bind.cues.map((c) => c.slot)).toEqual(['use_item_bind']);
  });

  it('第一战模拟恐怖 BBC 广播级拟音：10 个新槽位已注册且专属受击声线路由正确', () => {
    const act1Slots = [
      'act1_canned_laugh',
      'act1_vhs_rewind',
      'act1_announcer_hurt',
      'act1_toy_car',
      'act1_lawnmower',
      'act1_bbq_grill',
      'act1_zipper_bag',
      'act1_hose_pump',
      'act1_saw_hammer',
      'act1_shortwave',
    ];
    const customIds = new Set(getCustomSlotEntries().map((e) => e.id));
    for (const id of act1Slots) {
      expect(SFX_SLOTS.some((s) => s.id === id)).toBe(true);
      expect(customIds.has(id)).toBe(true);
    }

    const act1Roster = {
      version: 1,
      characters: {
        npc_puppet_17: {
          id: 'npc_puppet_17',
          name: '报幕员',
          kind: 'npc',
          voiceType: 'custom',
          customHurtSfxSlot: 'act1_announcer_hurt',
        },
        npc_mower: {
          id: 'npc_mower',
          name: '活化手推割草机',
          kind: 'npc',
          voiceType: 'custom',
          customHurtSfxSlot: 'act1_lawnmower',
        },
      },
    } as unknown as RoomRosterMetadata;

    const hitAnnouncer = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 报幕员 => 比尔 胜出',
        detail: '【消防斧】命中，【报幕员】血条已同步：-6 HP',
      },
      act1Roster
    );
    expect(hitAnnouncer.cues.some((c) => c.slot === 'act1_announcer_hurt')).toBe(true);

    const hitMower = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 活化手推割草机 => 比尔 胜出',
        detail: '【铁撬棍】命中，【活化手推割草机】血条已同步：-5 HP',
      },
      act1Roster
    );
    expect(hitMower.cues.some((c) => c.slot === 'act1_lawnmower')).toBe(true);
  });

  it('错位与双播防回归：濒死检定禁闷棍音、精神分析失败禁治愈音、现实检定分流、带括号开灯与 primarySfxHandled 去重', () => {
    // 1. 0 HP 濒死检定通过播骰子音、失败播危机警报，即使误传 damage 也绝不播 melee_blunt
    const dyingPass = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'roll',
        title: '比尔 濒死检定（常规难度）',
        detail: '原因：濒死回合初 | 要求：常规难度 CON(60) | 1d100=32 => 屹立不倒！维持 0 HP 存活',
      },
      sampleRoster
    );
    expect(dyingPass.cues.map((c) => c.slot)).toEqual(['dice_roll']);

    const dyingFailLegacyKind = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '比尔 濒死检定（常规难度）',
        detail: '原因：受创 | 要求：常规难度 CON(60) | 1d100=85 => 检定失败！触发【光荣谢幕】',
      },
      sampleRoster
    );
    expect(dyingFailLegacyKind.cues.some((c) => c.slot === 'melee_blunt')).toBe(false);
    expect(dyingFailLegacyKind.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'stress_male', delayMs: 220 },
    ]);

    // 2. 精神分析普通失败与大失败绝不误播 heal_relief
    const psychoFail = diagnoseSfxPlanFromLogEntry({
      kind: 'roll',
      title: '[第2轮] 路易莎 执行【精神分析/安抚】→ 比尔',
      detail: '精神分析(40)：1d100=78；对【比尔】安抚失败，压力未变化',
    });
    expect(psychoFail.cues.map((c) => c.slot)).toEqual(['dice_roll']);

    const psychoFumble = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'stress',
        title: '[第2轮] 路易莎 执行【精神分析/安抚】→ 比尔',
        detail: '安抚大失败！言语刺激适得其反，目标【比尔】压力 +4 (1d6)',
        roll: { level: 'fumble' },
      },
      sampleRoster
    );
    expect(psychoFumble.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'roll_fumble', delayMs: 220 },
    ]);

    // 3. 动作栏带【】括号的一键点亮/关闭光源均稳定触发 light_toggle
    const quickLightOn = diagnoseSfxPlanFromLogEntry({
      kind: 'turn',
      title: '[第1轮] 比尔 点亮【战术手电筒】（自由动作）',
      detail: '照明范围：6格60°锥形',
    });
    expect(quickLightOn.cues.map((c) => c.slot)).toEqual(['light_toggle']);

    const quickLightOff = diagnoseSfxPlanFromLogEntry({
      kind: 'system',
      title: '卡门 关闭【矿工头灯】（自由动作）',
      detail: '已熄灭该光源',
    });
    expect(quickLightOff.cues.map((c) => c.slot)).toEqual(['light_toggle']);

    // 4. 仇恨锁定现实检定：通过播 dice_roll，失败播 stress_*，不再重复炸第二次 red_circle
    const rcPass = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'red_circle',
        title: '比尔 仇恨锁定现实检定',
        detail: '1d100=22 ≤ 55 (常规成功) | 压力：+3 | 孤身闪避该锁定者攻击时承受 +1 惩骰',
      },
      sampleRoster
    );
    expect(rcPass.cues.map((c) => c.slot)).toEqual(['dice_roll']);

    const rcFail = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'red_circle',
        title: '比尔 仇恨锁定现实检定',
        detail: '1d100=88 > 55 (失败) | 压力：+8 | 仇恨锁定导致【措手不及】锁死',
      },
      sampleRoster
    );
    expect(rcFail.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'stress_male', delayMs: 220 },
    ]);

    // 5. primarySfxHandled=true：已由 PLAY_SFX 显式播过专属拟音时，跳过主动作音但完整保留受击痛呼与击杀尾音
    const monsterSpecHit = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '[第2轮] 近战格斗对抗：活化手推割草机 VS 比尔 => 活化手推割草机 胜出',
        detail: '【旋刃碾压】命中！伤害 6｜【比尔】血条已同步：-6 HP (剩余 9/15)',
        roll: { level: 'critical' },
        primarySfxHandled: true,
      },
      sampleRoster
    );
    expect(monsterSpecHit.cues.some((c) => c.slot === 'melee_blunt' || c.slot === 'roll_crit')).toBe(false);
    expect(monsterSpecHit.cues.length).toBe(1);
    expect(monsterSpecHit.cues[0]?.slot).toBe('hurt_male');
    expect(monsterSpecHit.cues[0]?.delayMs).toBe(240);

    // 6. 声明准备动作日志本身静音防误播枪声（由按钮入口显式播 ready_lock），全员成功躲开范围闪避播 melee_dodge，move_water 已登记入 SFX_SLOTS
    const readyDeclare = diagnoseSfxPlanFromLogEntry({
      kind: 'status',
      title: '[第1轮] 比尔 声明【准备动作】',
      detail: '触发条件：任意敌方进入视野时｜预备动作：立即向其射击或投掷（格洛克手枪）',
    });
    expect(readyDeclare.cues).toEqual([]);

    const aoeAllDodged = diagnoseSfxPlanFromLogEntry({
      kind: 'damage',
      title: '范围闪避结算 · 手雷爆破 (4d6=14)',
      detail: '不耗反应/不触发措手不及 | 比尔：闪避成功 → 护甲前 0 / 实扣 0 HP (15/15)',
    });
    expect(aoeAllDodged.cues.map((c) => ({ slot: c.slot, delayMs: c.delayMs }))).toEqual([
      { slot: 'dice_roll', delayMs: 0 },
      { slot: 'melee_dodge', delayMs: 220 },
    ]);

    expect(SFX_SLOTS.some((s) => s.id === 'move_water')).toBe(true);
  });

  it('个人音量调节通知与多重音效时间轴调度遥测正常记录', async () => {
    const events: Array<{ volume: number; muted: boolean }> = [];
    const unsub = subscribeSfxPrefsChange((snap) => {
      events.push({ volume: snap.volume, muted: snap.muted });
    });
    setSfxVolume(0.65);
    setSfxMuted(true);
    setSfxMuted(false);
    unsub();

    expect(getSfxVolume()).toBeCloseTo(0.65, 2);
    expect(isSfxMuted()).toBe(false);
    expect(events.length).toBeGreaterThanOrEqual(3);

    clearRecentSfxPlaybackMetrics();
    await playSfxPlan(
      [
        { slot: 'dice_roll', delayMs: 0 },
        { slot: 'roll_crit', delayMs: 60 },
        { slot: 'gun_handgun', delayMs: 120 },
      ],
      { force: true }
    );
    const metrics = getRecentSfxPlaybackMetrics();
    expect(metrics.map((m) => m.slot)).toEqual(['dice_roll', 'roll_crit', 'gun_handgun']);
    expect(metrics[1].actualElapsedMs).toBeGreaterThanOrEqual(45);
    expect(metrics[2].actualElapsedMs).toBeGreaterThanOrEqual(100);
    setSfxVolume(0.35);
  });
});
