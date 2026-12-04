import { describe, expect, it } from 'vitest';
import type { CharacterProfile, TokenCombatMetadata } from '../types/metadata';
import { createFreshTurnState } from './constants';
import { applyRedCircleResolution } from './statusRules';
import { computeActionsMeta } from './actionStateMachine';
import {
  isRedCircleSoloDodgePenaltyActive,
  resolveStealRedCircleCheck,
} from './redCircleRules';

function makeProfile(overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return {
    id: 'pc1',
    name: '比尔',
    kind: 'pc',
    sizeGrids: 1,
    vision: 'normal',
    feats: [],
    bonds: [],
    weapons: [],
    skills: { fighting_brawl: 60, intimidate: 50 },
    featPoints: 0,
    damocles: 'inactive',
    stats: {
      str: 65, con: 60, siz: 65, dex: 55, app: 50, int: 60, pow: 60, edu: 70,
      mov: 8, maxHp: 12, san: 60, luck: 60, armor: 0, db: '0',
    },
    ...overrides,
  };
}

function makeToken(overrides: Record<string, unknown> = {}): TokenCombatMetadata {
  return {
    version: 1,
    charId: 'pc1',
    faction: 'pc',
    hp: 12,
    maxHp: 12,
    armor: 0,
    stress: 0,
    stressMax: 60,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    dyingCheckCount: 0,
    firstAidReviveCount: 0,
    receivedStressRelief: false,
    usedSelfBreathe: false,
    usedLuckImprovisedCount: 0,
    usedGigaChad: false,
    usedSixthSense: false,
    usedComicRelief: false,
    usedDesperateGamble: false,
    usedGoToParis: false,
    usedSelfHarm: false,
    redBladeStacks: 0,
    tookRealHpDamageThisCombat: false,
    onHighGround: false,
    inDifficultTerrain: false,
    weaponStates: {},
    statuses: [],
    redCircle: { active: false, penaltyOnLockerAttack: false },
    turn: createFreshTurnState(false),
    ...overrides,
  } as unknown as TokenCombatMetadata;
}

describe('redCircleRules & POW reality check pipeline', () => {
  it('sets penaltyOnLockerAttack accurately and enforces solo dodge penalty rules', () => {
    const prof = makeProfile();
    const resNormal = applyRedCircleResolution(makeToken(), prof, 'elite', true, false, false, 'boss_1');
    expect(resNormal.nextToken.redCircle.penaltyOnLockerAttack).toBe(true);
    expect(resNormal.nextToken.turn.flatFooted.redCircleLocked).toBe(false);

    // 孤身闪避锁定者攻击 -> 生效
    expect(
      isRedCircleSoloDodgePenaltyActive({
        defenderState: resNormal.nextToken,
        defenderProfile: prof,
        attackerTokenId: 'boss_1',
        defenseMode: 'dodge',
        defenderNearbyAllies: 0,
      })
    ).toBe(true);

    // 2 格内有队友或持有【钢铁意志】 -> 免惩
    expect(
      isRedCircleSoloDodgePenaltyActive({
        defenderState: resNormal.nextToken,
        defenderProfile: prof,
        attackerTokenId: 'boss_1',
        defenseMode: 'dodge',
        defenderNearbyAllies: 1,
      })
    ).toBe(false);
    expect(
      isRedCircleSoloDodgePenaltyActive({
        defenderState: resNormal.nextToken,
        defenderProfile: makeProfile({ feats: ['solo_iron_will'] }),
        attackerTokenId: 'boss_1',
        defenseMode: 'dodge',
        defenderNearbyAllies: 0,
      })
    ).toBe(false);

    // 大成功 01 -> 不挂惩骰标记
    const resCrit = applyRedCircleResolution(makeToken(), prof, 'boss', true, true, false, 'boss_1');
    expect(resCrit.nextToken.redCircle.penaltyOnLockerAttack).toBe(false);
  });

  it('keeps reality_check_react enabled even while redCircleLocked flat-footed is active', () => {
    const prof = makeProfile();
    const locked = applyRedCircleResolution(makeToken(), prof, 'boss', false, false, false, 'boss_1').nextToken;
    expect(locked.turn.flatFooted.redCircleLocked).toBe(true);

    const evalRes = computeActionsMeta({
      token: locked,
      profile: prof,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const realityAct = evalRes.actions.find((a) => a.id === 'reality_check_react');
    const otherReactions = evalRes.actions.filter((a) => a.slot === 'reaction' && a.id !== 'reality_check_react');
    expect(evalRes.limits.isFlatFooted).toBe(true);
    expect(realityAct?.enabled).toBe(true);
    expect(otherReactions.every((a) => !a.enabled)).toBe(true);
  });

  it('resolves steal_red_circle transfer cleanly on victory', () => {
    const rescuerProf = makeProfile({
      stats: { ...makeProfile().stats, str: 99 },
      feats: ['solidified_madness'],
    });
    const rescuerState = makeToken({ anomalyId: 'altruism' });
    const allyState = applyRedCircleResolution(
      makeToken({ charId: 'pc2' }),
      makeProfile({ id: 'pc2' }),
      'elite',
      false,
      false,
      false,
      'boss_1'
    ).nextToken;

    // 强迫必胜场景（救援方 99 + 利他奖骰 VS 敌方 POW 5）至少尝试若干次验证成功路径
    let won = false;
    for (let i = 0; i < 10; i += 1) {
      const out = resolveStealRedCircleCheck({
        rescuerState,
        rescuerProfile: rescuerProf,
        allyState,
        skillKey: 'str',
        lockerPow: 5,
        lockerTokenId: 'boss_1',
        transferLockToRescuer: true,
      });
      if (out.success) {
        won = true;
        expect(out.nextAllyState.redCircle.active).toBe(false);
        expect(out.nextAllyState.turn.flatFooted.redCircleLocked).toBe(false);
        if (!out.cleanBreakWithoutTransfer) {
          expect(out.nextRescuerState.redCircle.active).toBe(true);
          expect(out.nextRescuerState.redCircle.lockerTokenId).toBe('boss_1');
        }
        break;
      }
    }
    expect(won).toBe(true);
  });
});
