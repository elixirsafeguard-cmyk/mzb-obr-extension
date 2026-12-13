import type { CrossFloorAssessment, TargetActionReachResult } from '../../geometry/floorDistance';
import {
  canRicochetBypassTotalCover,
  computeRicochetCoverDiscount,
} from '../../geometry/gridMath';
import { getDefensiveStanceAttackPenalty } from '../../rules/actionStateMachine';
import { isItemHeldInHands } from '../../rules/handEquipment';
import { formatTip, HUD_TIPS } from '../../rules/ruleDescriptions';
import type { UnifiedTacticalResult } from '../../rules/tacticalModifiers';
import { evaluateWeaponRange } from '../../rules/weaponCatalog';
import { getRevealedCoreWeaknesses, hasCoreWeaknessRevealed } from '../../rules/weaknessRules';
import type { TrackedToken } from '../../store/useExtensionStore';
import type { ComputedActionMeta } from '../../types/actionStateMachine';
import type {
  CharacterProfile,
  RoomBestiaryMetadata,
  RoomRosterMetadata,
  SceneCombatMetadata,
  WeaponProfile,
} from '../../types/metadata';

interface RangedAutoRollConfig {
  skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun';
  bonusDice: number;
  penaltyDice: number;
  concealment: 'none' | 'normal_20' | 'total_50';
  rangeNote: string;
  modNotes: string[];
}

interface RangedWeaponPanelProps {
  mode: 'ranged_weapon_pick' | 'suppressive_pick';
  action: ComputedActionMeta;
  targetToken: TrackedToken;
  profile: CharacterProfile | undefined;
  combat: SceneCombatMetadata;
  roster: RoomRosterMetadata;
  bestiary: RoomBestiaryMetadata;
  sceneTokens: Record<string, TrackedToken>;
  attackableTargets: TrackedToken[];
  attackTargetId: string;
  selectedTactical: UnifiedTacticalResult | null;
  tokenReach: Record<string, TargetActionReachResult>;
  destrReach: Record<string, TargetActionReachResult>;
  carriedFirearms: WeaponProfile[];
  oneHandedFirearms: WeaponProfile[];
  dualWieldGuns: { primary: WeaponProfile; secondary: WeaponProfile } | null;
  dualWieldLoaded: boolean;
  computedActions: ComputedActionMeta[];
  crossFloorInfo: CrossFloorAssessment | null;
  isCrossFloorActive: boolean;
  effectiveRangedDist: number | null;
  crossFloorHighBonusActive: boolean;
  useRangedCoreWeakness: boolean;
  useFightingDefensively: boolean;
  rollDmgOnAttack: boolean;
  busy: boolean;
  onChangeAttackTargetId: (id: string) => void;
  onChangeCrossFloorMode: (mode: 'auto' | 'on' | 'off') => void;
  onChangeCrossFloorCustomDist: (dist: number) => void;
  onChangeCrossFloorHighBonusOverride: (val: boolean) => void;
  onChangeUseRangedCoreWeakness: (val: boolean) => void;
  onChangeUseFightingDefensively: (val: boolean) => void;
  onClosePanel: () => void;
  getSelectedTargetName: () => string | undefined;
  onStartShotgunCone: (weapon: WeaponProfile, action?: ComputedActionMeta) => Promise<void>;
  onExecuteSingleShot: (
    action: ComputedActionMeta,
    applyDyingRupture: boolean,
    weaponOverride: {
      weapon: WeaponProfile | null;
      modeLabel?: string;
      targetName?: string;
      damageExpr?: string;
      rollDamage?: boolean;
      fightingDefensively?: boolean;
      rangedAutoRoll?: RangedAutoRollConfig;
    }
  ) => Promise<void>;
  onExecuteSuppressiveFire: (action: ComputedActionMeta, applyDyingRupture: boolean) => Promise<void>;
  onExecuteDualPistolsVolley: (cfg: {
    primary: WeaponProfile;
    secondary: WeaponProfile;
    action: ComputedActionMeta;
    targetName?: string;
    rangePrimary: ReturnType<typeof evaluateWeaponRange>;
    rangeSecondary: ReturnType<typeof evaluateWeaponRange>;
    baseBonusDice: number;
    basePenaltyDice: number;
    concealment: 'none' | 'normal_20' | 'total_50';
    modNotes: string[];
    fightingDefensively?: boolean;
  }) => Promise<void>;
}

export function RangedWeaponPanel({
  mode,
  action,
  targetToken,
  profile,
  combat,
  roster,
  bestiary,
  sceneTokens,
  attackableTargets,
  attackTargetId,
  selectedTactical,
  tokenReach,
  destrReach,
  carriedFirearms,
  oneHandedFirearms,
  dualWieldGuns,
  dualWieldLoaded,
  computedActions,
  crossFloorInfo,
  isCrossFloorActive,
  effectiveRangedDist,
  crossFloorHighBonusActive,
  useRangedCoreWeakness,
  useFightingDefensively,
  rollDmgOnAttack,
  busy,
  onChangeAttackTargetId,
  onChangeCrossFloorMode,
  onChangeCrossFloorCustomDist,
  onChangeCrossFloorHighBonusOverride,
  onChangeUseRangedCoreWeakness,
  onChangeUseFightingDefensively,
  onClosePanel,
  getSelectedTargetName,
  onStartShotgunCone,
  onExecuteSingleShot,
  onExecuteSuppressiveFire,
  onExecuteDualPistolsVolley,
}: RangedWeaponPanelProps) {
  if (mode === 'suppressive_pick') {
    const hasValidSupTarget = Boolean(attackTargetId && tokenReach[attackTargetId]?.reachable);
    const suppressGun =
      carriedFirearms.find((w) => isItemHeldInHands(w.id, targetToken.state, profile)) ??
      carriedFirearms[0];
    return (
      <div className="stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <div className="form-row">
            <label>压制目标</label>
            <select
              value={attackTargetId}
              onChange={(e) => onChangeAttackTargetId(e.target.value)}
              style={{ maxWidth: 195 }}
            >
              {!hasValidSupTarget && (
                <option value="" disabled>
                  （射程与视野内无可选目标）
                </option>
              )}
              {attackableTargets.map((t) => {
                const reach = tokenReach[t.id];
                return (
                  <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                    {t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name}
                    {reach?.tagText ?? ''}
                  </option>
                );
              })}
            </select>
          </div>
          <button type="button" className="btn-xs" onClick={onClosePanel}>
            返回
          </button>
        </div>
        <div className="pill-row">
          <button
            type="button"
            disabled={!hasValidSupTarget || busy}
            className={`btn-xs ${hasValidSupTarget ? 'accent' : 'is-disabled'}`}
            onClick={() => {
              if (!hasValidSupTarget) return;
              onClosePanel();
              void onExecuteSuppressiveFire(action, action.triggersDyingRuptureWarning);
            }}
          >
            确认火力压制{suppressGun ? `【${suppressGun.name}】` : ''}（消耗 2 发弹药）
          </button>
          <span className="muted" style={{ fontSize: 10 }}>
            自动令目标陷入【受压制】1 轮（禁 5 尺快步，还击承受惩罚骰）
          </span>
        </div>
      </div>
    );
  }

  const tact = selectedTactical;
  const hasRicochet = canRicochetBypassTotalCover(profile);
  // 跨楼层平铺地图间不应用 2D 画布间隔墙体误判全掩蔽
  const isTotalCover = Boolean(
    !isCrossFloorActive && tact && tact.effectiveCover === 'total' && !hasRicochet
  );
  const ricochetTotalCoverActive = Boolean(
    !isCrossFloorActive && tact && tact.effectiveCover === 'total' && hasRicochet
  );
  const isPbAct = action.id === 'point_blank_shot';
  const targetIsToken = Boolean(attackTargetId && sceneTokens[attackTargetId]);
  const rangedTargetTok = targetIsToken ? sceneTokens[attackTargetId] : undefined;
  const rangedTargetProf = rangedTargetTok
    ? roster.characters[rangedTargetTok.state.charId]
    : undefined;
  const rangedCoreWeaknesses = getRevealedCoreWeaknesses(rangedTargetProf, bestiary);
  const rangedCoreActive = hasCoreWeaknessRevealed(
    rangedTargetProf,
    bestiary,
    combat.exposedWeaknessCharIds
  );
  const rangedSpotterMark = rangedTargetTok
    ? combat.spotterMarks?.[rangedTargetTok.state.charId]
    : undefined;
  const rangedSpotterActive = Boolean(
    rangedSpotterMark &&
      rangedSpotterMark.round === combat.round &&
      profile &&
      ((profile.feats.includes('team_coop_execute') &&
        profile.bonds.some(
          (b) => b.partnerCharId === rangedSpotterMark.byCharId && b.tier >= 3
        )) ||
        (
          roster.characters[rangedSpotterMark.byCharId]?.feats as readonly string[] | undefined
        )?.includes('weakpoint_hunter'))
  );
  const rangedDeadeyeActive = Boolean(
    rangedCoreActive &&
      (profile?.feats as readonly string[] | undefined)?.includes('deadeye_aim')
  );
  const ignoreNormalCover = Boolean(
    !isCrossFloorActive &&
      (rangedSpotterActive || rangedDeadeyeActive) &&
      tact?.effectiveCover === 'normal'
  );
  const ricochetCoverDiscount =
    !isCrossFloorActive && tact
      ? computeRicochetCoverDiscount(tact.effectiveCover, profile)
      : 0;
  const totalCoverDiscount = Math.max(ignoreNormalCover ? 1 : 0, ricochetCoverDiscount);
  const alreadyHasHighGroundBonus = Boolean(
    tact?.rangedNotes.some((n) => n.includes('高打低'))
  );
  const extraCrossFloorHighBonus =
    crossFloorHighBonusActive && !alreadyHasHighGroundBonus ? 1 : 0;
  const revokeCrossFloorHighBonus =
    isCrossFloorActive && !crossFloorHighBonusActive && alreadyHasHighGroundBonus ? 1 : 0;
  const extraRangedBonus =
    (rangedCoreActive && useRangedCoreWeakness ? 1 : 0) +
    (rangedSpotterActive ? 1 : 0) +
    extraCrossFloorHighBonus;
  const extraRangedModNotes: string[] = [];
  if (isCrossFloorActive) {
    const floorPair =
      crossFloorInfo?.attackerFloorName && crossFloorInfo?.targetFloorName
        ? `${crossFloorInfo.attackerFloorName}→${crossFloorInfo.targetFloorName}`
        : '跨层射击';
    extraRangedModNotes.push(
      `[${floorPair}]立体距${effectiveRangedDist ?? 6}格${crossFloorHighBonusActive ? '(高打低 +1 奖励骰)' : ''}`
    );
  }
  if (rangedCoreActive && useRangedCoreWeakness) {
    extraRangedModNotes.push('针对核心弱点 +1 奖励骰');
  }
  if (rangedSpotterActive) {
    extraRangedModNotes.push('校射点杀/洞察 +1 奖励骰');
  }
  if (ignoreNormalCover) {
    extraRangedModNotes.push('无视普通掩蔽(-1 惩罚骰)');
  } else if (ricochetCoverDiscount > 0) {
    extraRangedModNotes.push('【跳弹压制】墙面折射削弱掩蔽(-1 惩罚骰)');
  }
  if (ricochetTotalCoverActive) {
    extraRangedModNotes.push('【跳弹压制】折射迫使全掩蔽目标暴露');
  }
  const fightingDefActive =
    useFightingDefensively || targetToken.state.defensiveStance === 'fighting_defensively';
  const fightingDefPen = getDefensiveStanceAttackPenalty(
    targetToken.state,
    useFightingDefensively
  );
  if (fightingDefPen > 0) {
    extraRangedModNotes.push('防御式战斗(+1 惩罚骰)');
  }
  const effectiveRangedBonus = Math.min(
    3,
    Math.max(
      0,
      (tact?.finalRangedBonus ?? (targetToken.state.aidedAttackBonus ? 1 : 0)) +
        extraRangedBonus -
        revokeCrossFloorHighBonus
    )
  );
  // 跨楼层时忽略因平铺画布间隔墙体或棋子产生的 2D 掩蔽惩罚骰，只保留射入近战/状态/防御式战斗等真实惩罚骰
  const basePenaltyBeforeFloor = tact?.finalRangedPenalty ?? 0;
  const crossFloorCoverPenaltyStrip = isCrossFloorActive
    ? tact?.effectiveCover === 'improved' || tact?.effectiveCover === 'total'
      ? 2
      : tact?.effectiveCover === 'normal' || tact?.effectiveCover === 'soft'
      ? 1
      : 0
    : 0;
  const effectiveRangedPenalty = Math.min(
    3,
    Math.max(0, basePenaltyBeforeFloor - totalCoverDiscount - crossFloorCoverPenaltyStrip) +
      fightingDefPen
  );
  const baseRangedNotesFiltered = isCrossFloorActive
    ? (tact?.rangedNotes ?? []).filter((n) => !/掩蔽|墙体|跨楼层高打低/.test(n))
    : tact?.rangedNotes ?? [];
  const combinedModNotes = [...baseRangedNotesFiltered, ...extraRangedModNotes];
  const buildAutoRoll = (
    skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun',
    rangePenaltyDice: number,
    rangeLabel: string
  ): RangedAutoRollConfig | undefined =>
    targetIsToken
      ? {
          skillKey,
          bonusDice: effectiveRangedBonus,
          penaltyDice: effectiveRangedPenalty + rangePenaltyDice,
          concealment: tact?.effectiveConcealment ?? ('none' as const),
          rangeNote: isCrossFloorActive
            ? `跨层立体距${effectiveRangedDist ?? 6}格，${rangeLabel}`
            : rangeLabel,
          modNotes: combinedModNotes,
        }
      : undefined;

  const hasValidRangedTarget = Boolean(
    attackTargetId &&
      (tokenReach[attackTargetId]?.reachable || destrReach[attackTargetId]?.reachable)
  );
  const genericRangeEval = evaluateWeaponRange(null, effectiveRangedDist, {
    attackerStr: profile?.stats.str,
    isPointBlank: isPbAct,
  });
  const genericDisabled = !hasValidRangedTarget || isTotalCover || !genericRangeEval.inRange;

  return (
    <div className="stack-sm">
      {tact && (
        <div className="pill-row" style={{ fontSize: 10 }}>
          <span className="mini-tag">
            {isCrossFloorActive
              ? `立体距离 ${effectiveRangedDist ?? 6} 格`
              : `距离 ${tact.base.distanceGrids} 格`}
            ，射击修正：奖励骰 {effectiveRangedBonus} / 惩罚骰 {effectiveRangedPenalty}
          </span>
          {combinedModNotes.length > 0 && (
            <span className="muted">{combinedModNotes.join('，')}</span>
          )}
          {isTotalCover && <span className="mini-tag red">全掩蔽(不可直接瞄准单体)</span>}
        </div>
      )}
      <div
        className="pill-row"
        style={{
          fontSize: 10.5,
          padding: '3px 6px',
          background: isCrossFloorActive ? '#eef6ff' : '#f4f4f4',
          border: `1px solid ${isCrossFloorActive ? '#3b82f6' : '#c0c0c0'}`,
        }}
      >
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontWeight: isCrossFloorActive ? 700 : 400,
            color: isCrossFloorActive ? '#1d4ed8' : undefined,
          }}
        >
          <input
            type="checkbox"
            checked={isCrossFloorActive}
            onChange={(e) => onChangeCrossFloorMode(e.target.checked ? 'on' : 'off')}
          />
          {crossFloorInfo?.isCrossFloor
            ? `跨层射击 (${crossFloorInfo.attackerFloorName}→${crossFloorInfo.targetFloorName})`
            : '跨层/高低差测距'}
        </label>
        {isCrossFloorActive && (
          <>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              实际格数
              <input
                type="number"
                min={1}
                max={60}
                value={effectiveRangedDist ?? 6}
                onChange={(e) =>
                  onChangeCrossFloorCustomDist(
                    Math.max(1, Math.min(60, Number(e.target.value) || 1))
                  )
                }
                style={{ width: 44, fontSize: 10.5 }}
              />
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <input
                type="checkbox"
                checked={crossFloorHighBonusActive}
                onChange={(e) => onChangeCrossFloorHighBonusOverride(e.target.checked)}
              />
              高打低(+1 奖励骰)
            </label>
          </>
        )}
      </div>
      <label
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          fontSize: 11,
          fontWeight: fightingDefActive ? 700 : 400,
          color: fightingDefActive ? '#0b5c8a' : undefined,
        }}
        data-tip-title="防御式战斗（可配合远程射击）"
        data-tip="开启后本次射击（含双枪齐射）承受 +1 惩罚骰，但自结算起至你下回合开始获得闪避 +1 奖励骰（仍可反击与借机）。"
      >
        <input
          type="checkbox"
          checked={fightingDefActive}
          disabled={targetToken.state.defensiveStance === 'fighting_defensively'}
          onChange={(e) => onChangeUseFightingDefensively(e.target.checked)}
        />
        防御式战斗（本击 +1 惩罚骰，至下回合初闪避 +1 奖励骰）
      </label>
      {(rangedCoreActive || rangedSpotterActive) && (
        <div
          style={{
            padding: '4px 6px',
            background: '#fff3f0',
            border: '1px solid #c94a4a',
            fontSize: 10,
          }}
        >
          {rangedCoreActive && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 700,
                color: '#9c1d1d',
              }}
            >
              <input
                type="checkbox"
                checked={useRangedCoreWeakness}
                onChange={(e) => onChangeUseRangedCoreWeakness(e.target.checked)}
              />
              针对已看破的核心弱点 (+1 奖励骰)
            </label>
          )}
          {rangedCoreWeaknesses.map((w) => (
            <div key={w.id} style={{ color: '#444', marginTop: 2 }}>
              - <b>{w.title}</b>：{w.content}
            </div>
          ))}
          {rangedSpotterActive && (
            <div style={{ color: '#0b5c8a', fontWeight: 700, marginTop: 2 }}>
              [协同] 校射点杀 / 弱点洞察生效：已计入 +1 奖励骰
              {ignoreNormalCover ? '（已自动抵消普通掩蔽惩罚骰）' : '（无视普通掩蔽）'}
            </div>
          )}
          {rangedDeadeyeActive && (
            <div style={{ color: '#0b6b2f', marginTop: 2 }}>
              [专长] 精准狙击生效：
              {ignoreNormalCover
                ? '已自动抵消普通掩蔽 1 个惩罚骰'
                : '配合弱点看破无视普通掩蔽 1 个惩罚骰'}
            </div>
          )}
        </div>
      )}
      <div className="pill-row">
        {carriedFirearms.map((w) => {
          const ws = targetToken.state.weaponStates[w.id];
          const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
          const noAmmo = typeof ammo === 'number' && ammo <= 0;
          const isJammed = Boolean(ws?.jammed);
          const isDropped = Boolean(ws?.dropped || ws?.thrown);
          const ammoTxt = typeof w.maxAmmo === 'number' ? ` [${ammo}/${w.maxAmmo}]` : '';
          const rangeEval = evaluateWeaponRange(w, effectiveRangedDist, {
            attackerStr: profile?.stats.str,
            isPointBlank: isPbAct,
            hasGrenadier: Boolean(profile?.feats.includes('grenadier')),
          });
          const isHeld = isItemHeldInHands(w.id, targetToken.state, profile);
          const disabledCone = isDropped || !isHeld || noAmmo || isJammed;
          const disabledSingle =
            !hasValidRangedTarget ||
            isDropped ||
            !isHeld ||
            noAmmo ||
            isJammed ||
            isTotalCover ||
            !rangeEval.inRange;
          const disReason = !hasValidRangedTarget
            ? '当前射程与视野内没有可选的单体目标'
            : isDropped
            ? '该武器已掉落/脱手在地图上，需靠近至1格内拾回'
            : !isHeld
            ? '该武器当前未持握在手中，请先使用「拔出武器」动作拔出'
            : noAmmo
            ? '弹匣已空，请先换弹'
            : isJammed
            ? '武器卡壳，请先排障'
            : isTotalCover
            ? '目标处于全掩蔽(4/4阻断)，禁止直接选为单体目标'
            : !rangeEval.inRange
            ? `超出最大射程：${rangeEval.rangeLabel}`
            : '';
          const skillKey: 'firearms_handgun' | 'firearms_rifle' | 'firearms_shotgun' =
            w.category === 'handgun'
              ? 'firearms_handgun'
              : w.category === 'shotgun' || w.category === 'shotgun_slug'
              ? 'firearms_shotgun'
              : 'firearms_rifle';

          if (w.category === 'shotgun') {
            return (
              <div key={w.id} className="pill-row">
                <button
                  type="button"
                  aria-disabled={disabledCone}
                  className={`btn-xs ${disabledCone ? 'is-disabled' : 'danger'}`}
                  data-tip-title={formatTip(HUD_TIPS.weaponShotgunCone.title, { name: w.name })}
                  data-tip={disabledCone ? disReason : HUD_TIPS.weaponShotgunCone.body}
                  onClick={() => {
                    if (disabledCone) return;
                    void onStartShotgunCone(w, action);
                  }}
                >
                  {w.name} 锥形({w.damage}){ammoTxt}
                  {action.triggersDyingRuptureWarning ? ' [崩裂]' : ''}
                </button>
                <button
                  type="button"
                  aria-disabled={disabledSingle}
                  className={`btn-xs ${disabledSingle ? 'is-disabled' : 'accent'}`}
                  data-tip-title={formatTip(HUD_TIPS.weaponShotgunSingle.title, { name: w.name })}
                  data-tip={
                    disabledSingle
                      ? disReason
                      : `${rangeEval.rangeLabel}｜≤3格全伤 / 4-6格半伤 / 7-15格1/4伤`
                  }
                  onClick={() => {
                    if (disabledSingle) return;
                    onClosePanel();
                    void onExecuteSingleShot(action, action.triggersDyingRuptureWarning, {
                      weapon: w,
                      modeLabel: `远程单体，${rangeEval.rangeLabel}`,
                      targetName: getSelectedTargetName(),
                      damageExpr: rangeEval.effectiveDamageExpr,
                      rollDamage: rollDmgOnAttack,
                      fightingDefensively: fightingDefActive,
                      rangedAutoRoll: buildAutoRoll(
                        skillKey,
                        rangeEval.rangePenaltyDice,
                        rangeEval.rangeLabel
                      ),
                    });
                  }}
                >
                  {w.name} 单体(
                  {rangeEval.inRange ? rangeEval.effectiveDamageExpr : rangeEval.rangeLabel})
                  {ammoTxt}
                </button>
              </div>
            );
          }
          const wTip =
            w.category === 'handgun'
              ? HUD_TIPS.weaponHandgun
              : w.category === 'rifle'
              ? HUD_TIPS.weaponRifle
              : HUD_TIPS.weaponSlug;
          return (
            <button
              key={w.id}
              type="button"
              aria-disabled={disabledSingle}
              className={`btn-xs ${disabledSingle ? 'is-disabled' : 'accent'}`}
              data-tip-title={formatTip(wTip.title, { name: w.name, damage: w.damage })}
              data-tip={
                disabledSingle
                  ? disReason
                  : `${rangeEval.rangeLabel}｜${formatTip(wTip.body, { name: w.name, damage: w.damage })}`
              }
              onClick={() => {
                if (disabledSingle) return;
                onClosePanel();
                void onExecuteSingleShot(action, action.triggersDyingRuptureWarning, {
                  weapon: w,
                  modeLabel: rangeEval.isLongRange ? '远距射击(+1 惩罚骰)' : undefined,
                  targetName: getSelectedTargetName(),
                  damageExpr: rangeEval.effectiveDamageExpr,
                  rollDamage: rollDmgOnAttack,
                  fightingDefensively: fightingDefActive,
                  rangedAutoRoll: buildAutoRoll(
                    skillKey,
                    rangeEval.rangePenaltyDice,
                    rangeEval.rangeLabel
                  ),
                });
              }}
            >
              {w.name} ({w.damage}){ammoTxt}
              {isDropped
                ? ' [已掉落]'
                : !isHeld
                ? ' [未拔出]'
                : !rangeEval.inRange
                ? ' [超出射程]'
                : rangeEval.isLongRange
                ? ' [远距 +1 惩罚骰]'
                : ''}
            </button>
          );
        })}
        <button
          type="button"
          aria-disabled={genericDisabled}
          className={`btn-xs ${genericDisabled ? 'is-disabled' : ''}`}
          data-tip-title={HUD_TIPS.weaponGeneric.title}
          data-tip={
            !hasValidRangedTarget
              ? '当前射程与视野内没有可选的单体目标'
              : isTotalCover
              ? '目标处于全掩蔽，不可直接瞄准'
              : !genericRangeEval.inRange
              ? `超出通用射击射程：${genericRangeEval.rangeLabel}`
              : HUD_TIPS.weaponGeneric.body
          }
          onClick={() => {
            if (genericDisabled) return;
            onClosePanel();
            void onExecuteSingleShot(action, action.triggersDyingRuptureWarning, {
              weapon: null,
              targetName: getSelectedTargetName(),
              damageExpr: '1d10',
              rollDamage: rollDmgOnAttack,
              fightingDefensively: fightingDefActive,
              rangedAutoRoll: buildAutoRoll('firearms_handgun', 0, '通用射击'),
            });
          }}
        >
          通用射击(1d10)
        </button>
      </div>
      {(dualWieldGuns || oneHandedFirearms.length >= 2) &&
        (() => {
          const dualAct = computedActions.find((a) => a.id === 'dual_pistols_volley');
          const hasPair = Boolean(dualWieldGuns);
          const pGun = dualWieldGuns?.primary;
          const sGun = dualWieldGuns?.secondary;
          const rangeP = pGun
            ? evaluateWeaponRange(pGun, effectiveRangedDist, {
                attackerStr: profile?.stats.str,
                isPointBlank: isPbAct,
              })
            : null;
          const rangeS = sGun
            ? evaluateWeaponRange(sGun, effectiveRangedDist, {
                attackerStr: profile?.stats.str,
                isPointBlank: isPbAct,
              })
            : null;
          const pWs = pGun ? targetToken.state.weaponStates[pGun.id] : undefined;
          const sWs = sGun ? targetToken.state.weaponStates[sGun.id] : undefined;
          const pAmmo = pGun
            ? typeof pWs?.ammo === 'number'
              ? pWs.ammo
              : pGun.maxAmmo
            : undefined;
          const sAmmo = sGun
            ? typeof sWs?.ammo === 'number'
              ? sWs.ammo
              : sGun.maxAmmo
            : undefined;
          const outOfRange = Boolean((rangeP && !rangeP.inRange) || (rangeS && !rangeS.inRange));
          const disabledDual =
            !hasValidRangedTarget ||
            !hasPair ||
            !dualAct?.enabled ||
            !dualWieldLoaded ||
            isTotalCover ||
            outOfRange ||
            busy;
          const dualReason = !hasValidRangedTarget
            ? '当前射程与视野内没有可选的单体目标'
            : !hasPair
            ? '需左右手各持一把不同的单手火器（请先用「拔出武器」双持手枪）'
            : !dualAct?.enabled
            ? dualAct?.disabledReason ?? '双枪齐射需整轮动作（本轮标准与移动均未消耗）'
            : !dualWieldLoaded
            ? '双枪中至少有一把弹药耗尽或卡壳，请先换弹/排障'
            : isTotalCover
            ? '目标处于全掩蔽(4/4阻断)，禁止直接射击'
            : outOfRange
            ? '至少有一把手枪超出最大射程'
            : `消耗整轮动作：主手【${pGun?.name}】常规射击 + 副手【${sGun?.name}】(+1 惩罚骰)齐射目标`;
          return (
            <div className="pill-row" style={{ marginTop: 2 }}>
              <button
                type="button"
                aria-disabled={disabledDual}
                className={`btn-xs ${disabledDual ? 'is-disabled' : 'danger'}`}
                data-tip-title="双枪齐射"
                data-tip-badge="整轮动作"
                data-tip-slot="full_round"
                data-tip={dualReason}
                onClick={() => {
                  if (disabledDual || !dualWieldGuns || !dualAct || !rangeP || !rangeS) return;
                  void onExecuteDualPistolsVolley({
                    primary: dualWieldGuns.primary,
                    secondary: dualWieldGuns.secondary,
                    action: dualAct,
                    targetName: getSelectedTargetName(),
                    rangePrimary: rangeP,
                    rangeSecondary: rangeS,
                    baseBonusDice: effectiveRangedBonus,
                    basePenaltyDice: effectiveRangedPenalty,
                    concealment: tact?.effectiveConcealment ?? 'none',
                    modNotes: combinedModNotes,
                    fightingDefensively: fightingDefActive,
                  });
                }}
              >
                {hasPair && pGun && sGun
                  ? `双枪齐射(整轮)：右[${pGun.name}${typeof pGun.maxAmmo === 'number' ? ` ${pAmmo}/${pGun.maxAmmo}` : ''}] + 左[${sGun.name}${typeof sGun.maxAmmo === 'number' ? ` ${sAmmo}/${sGun.maxAmmo}` : ''}](+1 惩罚骰)`
                  : '双枪齐射(整轮) [需左右手双持手枪]'}
              </button>
            </div>
          );
        })()}
    </div>
  );
}
