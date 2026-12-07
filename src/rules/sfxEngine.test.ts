import { describe, expect, it, vi } from 'vitest';
import type { RoomRosterMetadata } from '../types/metadata';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: { isAvailable: false },
}));

import {
  clearBlockedSfxFiles,
  diagnoseSfxPlanFromLogEntry,
  getBlockedSfxFiles,
  isSfxFileBlocked,
  resolveGunSfxSlot,
  setSfxFileBlocked,
  SFX_BINDING_CATALOG,
  SFX_SLOTS,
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

  it('大成功 / 大失败具有最高优先级，不被武器或普通文案抢占', () => {
    const crit = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 锈钟典狱长 => 比尔 胜出',
        detail: '【消防斧】命中，【锈钟典狱长】血条已同步：-8 HP',
        roll: { level: 'critical' },
      },
      sampleRoster
    );
    expect(crit.cues[0]?.slot).toBe('roll_crit');

    const fumble = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '比尔 执行【急救】→ 莉莉',
        detail: '急救大失败！包扎失误加重伤势，目标【莉莉】-1 HP',
        roll: { level: 'fumble' },
      },
      sampleRoster
    );
    expect(fumble.cues[0]?.slot).toBe('roll_fumble');
    expect(fumble.cues.some((c) => c.slot === 'heal_relief')).toBe(false);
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
    expect(bleed.cues.map((c) => c.slot)).toContain('stress_alert');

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

  it('受击声线严防误判攻方：比尔攻击莉莉时仅播女声受击，不播男声，且不误出 dice_roll', () => {
    const res = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '近战格斗：比尔 VS 莉莉 => 比尔 胜出',
        detail: '【匕首】伤害掷骰 1d4+1d4 = 5 | 【莉莉】血条已同步：-5 HP (剩余 9/14)',
      },
      sampleRoster
    );
    const slots = res.cues.map((c) => c.slot);
    expect(slots).toContain('melee_pierce');
    expect(slots).toContain('hurt_female');
    expect(slots).not.toContain('hurt_male');
    expect(slots).not.toContain('dice_roll');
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
    expect(unarmed.cues[0]?.slot).toBe('melee_unarmed');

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

  it('枪械日志静音前导音（已由 PLAY_SFX 播枪声）并保留 +240ms 受击声线与击杀音', () => {
    const shot = diagnoseSfxPlanFromLogEntry(
      {
        kind: 'damage',
        title: '[第1轮] 比尔 发动【双枪齐射】(整轮) → 锈钟典狱长',
        detail: '主手【左轮】命中 → 伤8(实扣6)｜【锈钟典狱长】血条已同步：-6 HP (剩余 0/24)',
      },
      sampleRoster
    );
    expect(shot.cues.some((c) => c.slot.startsWith('gun_'))).toBe(false);
    const hurt = shot.cues.find((c) => c.slot === 'custom_56');
    expect(hurt?.delayMs).toBe(240);
    expect(shot.cues.some((c) => c.slot === 'fx_enemy_kill')).toBe(true);
  });
});
