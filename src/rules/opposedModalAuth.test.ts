import { describe, expect, it } from 'vitest';
import {
  canOperatePersonalModal,
  filterVisibleAoeCandidateTokens,
  isBestiaryBaseSkillsUnlocked,
  resolveOpposedModalAuth,
} from './opposedModalAuth';
import type { RoomBestiaryMetadata, RoomRosterMetadata } from '../types/metadata';

describe('opposedModalAuth multi-client role separation & fog', () => {
  it('separates provoked PC (defender-only) from AoO attacker and blocks pass/roll buttons', () => {
    const billAuth = resolveOpposedModalAuth({
      modalMode: 'aoo_prompt',
      initialReadOnly: false,
      isGm: false,
      claimedCharIds: ['pc_bill'],
      attackerCharId: 'npc_clockwork',
      attackerFaction: 'enemy',
      attackerKind: 'npc',
      attackerName: '发条杂兵',
      defenderCharId: 'pc_bill',
      defenderFaction: 'pc',
      defenderKind: 'pc',
      defenderName: '比尔',
      threateningAttackerCharIds: ['npc_clockwork'],
      remainingAttackerCharIds: ['npc_clockwork'],
      allAoODone: false,
      moverBlockedByAoO: false,
      hasPauseId: true,
      attackerSkillsUnlocked: false,
      defenderSkillsUnlocked: true,
    });

    expect(billAuth.viewerRole).toBe('defender');
    expect(billAuth.isDefenderOnlyInAoO).toBe(true);
    expect(billAuth.windowTitle).toBe('移动被借机：比尔');
    expect(billAuth.canEditDefender).toBe(true);
    expect(billAuth.canEditAttacker).toBe(false);
    expect(billAuth.canExecuteRoll).toBe(false);
    expect(billAuth.canPassCurrentAoO).toBe(false);
    expect(billAuth.canPassAllAoOAndResume).toBe(false);
    expect(billAuth.canConfirmMoveAfterAoO).toBe(false);
    expect(billAuth.hideAttackerStats).toBe(true);

    // 一旦借机方全部裁定完毕，被借机移动者即可确认继续走完剩余步数
    const afterDone = resolveOpposedModalAuth({
      modalMode: 'aoo_prompt',
      initialReadOnly: false,
      isGm: false,
      claimedCharIds: ['pc_bill'],
      attackerCharId: 'npc_clockwork',
      attackerFaction: 'enemy',
      attackerKind: 'npc',
      attackerName: '发条杂兵',
      defenderCharId: 'pc_bill',
      defenderFaction: 'pc',
      defenderKind: 'pc',
      defenderName: '比尔',
      threateningAttackerCharIds: ['npc_clockwork'],
      remainingAttackerCharIds: [],
      allAoODone: true,
      moverBlockedByAoO: false,
      hasPauseId: true,
      attackerSkillsUnlocked: true,
      defenderSkillsUnlocked: true,
    });
    expect(afterDone.canConfirmMoveAfterAoO).toBe(true);
    expect(afterDone.hideAttackerStats).toBe(false);
    expect(afterDone.canEditAttacker).toBe(false);
  });

  it('grants full AoO control to KP and unit-scoped AoO control to intercepting PC', () => {
    const gmAuth = resolveOpposedModalAuth({
      modalMode: 'aoo_prompt',
      initialReadOnly: false,
      isGm: true,
      claimedCharIds: [],
      attackerCharId: 'npc_clockwork',
      attackerFaction: 'enemy',
      attackerKind: 'npc',
      attackerName: '发条杂兵',
      defenderCharId: 'pc_bill',
      defenderFaction: 'pc',
      defenderKind: 'pc',
      defenderName: '比尔',
      threateningAttackerCharIds: ['npc_clockwork'],
      remainingAttackerCharIds: ['npc_clockwork'],
      allAoODone: false,
      hasPauseId: true,
    });
    expect(gmAuth.viewerRole).toBe('gm');
    expect(gmAuth.isDefenderOnlyInAoO).toBe(false);
    expect(gmAuth.windowTitle).toBe('借机攻击：移动拦截');
    expect(gmAuth.canExecuteRoll).toBe(true);
    expect(gmAuth.canPassCurrentAoO).toBe(true);
    expect(gmAuth.canPassAllAoOAndResume).toBe(true);
    expect(gmAuth.hideAttackerStats).toBe(false);

    // PC 卡门作为借机方之一，但场上还有另一名未处理的怪物借机者 -> 可放行自己，不可点“全部放行”
    const carmenAuth = resolveOpposedModalAuth({
      modalMode: 'aoo_prompt',
      initialReadOnly: false,
      isGm: false,
      claimedCharIds: ['pc_carmen'],
      attackerCharId: 'pc_carmen',
      attackerFaction: 'pc',
      attackerKind: 'pc',
      attackerName: '卡门',
      defenderCharId: 'npc_runner',
      defenderFaction: 'enemy',
      defenderKind: 'npc',
      defenderName: '玩偶',
      threateningAttackerCharIds: ['pc_carmen', 'pc_bill'],
      remainingAttackerCharIds: ['pc_carmen', 'pc_bill'],
      allAoODone: false,
      hasPauseId: true,
      defenderSkillsUnlocked: false,
    });
    expect(carmenAuth.viewerRole).toBe('attacker');
    expect(carmenAuth.windowTitle).toBe('发动借机拦截：卡门');
    expect(carmenAuth.canEditAttacker).toBe(true);
    expect(carmenAuth.canEditDefender).toBe(false);
    expect(carmenAuth.canExecuteRoll).toBe(true);
    expect(carmenAuth.canPassCurrentAoO).toBe(true);
    expect(carmenAuth.canPassAllAoOAndResume).toBe(false);
    expect(carmenAuth.hideDefenderStats).toBe(true);
  });

  it('enforces spectator read-only and regular opposed_roll side isolation', () => {
    // 无关第三方玩家旁观
    const spectator = resolveOpposedModalAuth({
      modalMode: 'aoo_prompt',
      initialReadOnly: false,
      isGm: false,
      claimedCharIds: ['pc_luisa'],
      attackerCharId: 'npc_clockwork',
      attackerFaction: 'enemy',
      attackerName: '发条杂兵',
      defenderCharId: 'pc_bill',
      defenderFaction: 'pc',
      defenderName: '比尔',
      threateningAttackerCharIds: ['npc_clockwork'],
      remainingAttackerCharIds: ['npc_clockwork'],
    });
    expect(spectator.isEffectiveReadOnly).toBe(true);
    expect(spectator.viewerRole).toBe('spectator');
    expect(spectator.canEditAttacker).toBe(false);
    expect(spectator.canEditDefender).toBe(false);
    expect(spectator.canExecuteRoll).toBe(false);
    expect(spectator.canPassCurrentAoO).toBe(false);

    // 常规近战：怪物主动砍比尔 -> 比尔只能改自己守方反应，看不到怪物技能，选好后可确认掷骰
    const monsterAttacksPc = resolveOpposedModalAuth({
      modalMode: 'opposed_roll',
      initialReadOnly: false,
      isGm: false,
      claimedCharIds: ['pc_bill'],
      attackerCharId: 'npc_boss',
      attackerFaction: 'enemy',
      attackerKind: 'npc',
      attackerName: '报幕员',
      defenderCharId: 'pc_bill',
      defenderFaction: 'pc',
      defenderKind: 'pc',
      defenderName: '比尔',
      attackerSkillsUnlocked: false,
    });
    expect(monsterAttacksPc.windowTitle).toBe('受击反应：比尔');
    expect(monsterAttacksPc.canEditAttacker).toBe(false);
    expect(monsterAttacksPc.hideAttackerStats).toBe(true);
    expect(monsterAttacksPc.canEditDefender).toBe(true);
    expect(monsterAttacksPc.canExecuteRoll).toBe(true);

    // 常规近战：PC 砍另一名清醒 PC -> 攻方不可替守方队友选反应，须等守方队友或 KP 结算
    const pcVsPc = resolveOpposedModalAuth({
      modalMode: 'opposed_roll',
      initialReadOnly: false,
      isGm: false,
      claimedCharIds: ['pc_bill'],
      attackerCharId: 'pc_bill',
      attackerFaction: 'pc',
      attackerKind: 'pc',
      attackerName: '比尔',
      defenderCharId: 'pc_luisa',
      defenderFaction: 'pc',
      defenderKind: 'pc',
      defenderName: '路易莎',
      defenderReactionLocked: false,
    });
    expect(pcVsPc.canEditAttacker).toBe(true);
    expect(pcVsPc.canEditDefender).toBe(false);
    expect(pcVsPc.canExecuteRoll).toBe(false);
  });

  it('guards personal modals (including animal companions) and filters hidden AOE props', () => {
    const roster: RoomRosterMetadata = {
      version: 1,
      characters: {
        pc_kristin: {
          id: 'pc_kristin',
          name: '克里斯汀',
          kind: 'pc',
          stats: { str: 50, con: 50, siz: 50, dex: 60, pow: 50 },
          skills: {},
          maxHp: 12,
          maxSan: 60,
          armor: 0,
          weapons: [],
          feats: [],
          bonds: [],
        },
        pet_chloe: {
          id: 'pet_chloe',
          name: '克洛伊',
          kind: 'animal',
          ownerCharId: 'pc_kristin',
          stats: { str: 45, con: 50, siz: 35, dex: 70, pow: 40 },
          skills: {},
          maxHp: 10,
          maxSan: 0,
          armor: 0,
          weapons: [],
          feats: [],
          bonds: [],
        },
      } as unknown as RoomRosterMetadata['characters'],
    };

    expect(
      canOperatePersonalModal({
        isGm: false,
        claimedCharIds: ['pc_kristin'],
        targetCharId: 'pet_chloe',
        roster,
      })
    ).toBe(true);
    expect(
      canOperatePersonalModal({
        isGm: false,
        claimedCharIds: ['pc_bill'],
        targetCharId: 'pc_kristin',
        roster,
      })
    ).toBe(false);
    expect(
      canOperatePersonalModal({
        isGm: true,
        readOnlyParam: true,
        claimedCharIds: [],
        targetCharId: 'pc_kristin',
        roster,
      })
    ).toBe(false);

    const bestiary: RoomBestiaryMetadata = {
      version: 1,
      entries: {
        npc_unlocked: { unlockedIds: ['hp', 'base_skills'] },
        npc_locked: { unlockedIds: ['hp'] },
      },
    };
    expect(isBestiaryBaseSkillsUnlocked('npc_unlocked', bestiary)).toBe(true);
    expect(isBestiaryBaseSkillsUnlocked('npc_locked', bestiary)).toBe(false);

    const candidateTokens = [
      { id: 't_pc', state: { hiddenFromPlayers: false } },
      { id: 't_dormant_1', state: { hiddenFromPlayers: true } },
      { id: 't_dormant_2', state: { hiddenFromPlayers: false } },
    ];
    const hiddenEntries = new Set(['t_dormant_2']);
    expect(
      filterVisibleAoeCandidateTokens(candidateTokens, [], false, hiddenEntries).map((t) => t.id)
    ).toEqual(['t_pc']);
    expect(
      filterVisibleAoeCandidateTokens(candidateTokens, [], true, hiddenEntries).map((t) => t.id)
    ).toEqual(['t_pc', 't_dormant_1', 't_dormant_2']);
  });
});
