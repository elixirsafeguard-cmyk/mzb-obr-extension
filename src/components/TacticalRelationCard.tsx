import { useMemo, useState } from 'react';
import type { RoomRosterMetadata, SceneCombatMetadata } from '../types/metadata';
import type { ConcealmentLevel, CoverLevel, LightTier } from '../types/rules';
import type { TrackedToken } from '../store/useExtensionStore';
import { analyzeTacticalRelation, buildTokenGeoList } from '../geometry/gridMath';
import type { ParsedSceneEnvironment } from '../geometry/parasiticAdapter';
import { COVER_RANK, coverLevelLabel, evaluateWallCover } from '../geometry/raycastCover';
import { evaluateTargetLighting, lightTierLabel } from '../geometry/lightingCalc';

interface Props {
  roster: RoomRosterMetadata;
  combat: SceneCombatMetadata;
  sceneTokens: Record<string, TrackedToken>;
  sceneEnv: ParsedSceneEnvironment;
  selection: string[];
  gridDpi: number;
  isGm: boolean;
  onUpdateAmbientLight: (tier: LightTier) => void;
  onApplyModifiers: (
    bonus: number,
    penalty: number,
    label: string,
    concealment: ConcealmentLevel
  ) => void;
}

export function TacticalRelationCard({
  roster,
  combat,
  sceneTokens,
  sceneEnv,
  selection,
  gridDpi,
  isGm,
  onUpdateAmbientLight,
  onApplyModifiers,
}: Props) {
  const [manualTargetId, setManualTargetId] = useState<string>('');
  const [coverOverride, setCoverOverride] = useState<'auto' | CoverLevel>('auto');
  const [concealOverride, setConcealOverride] = useState<'auto' | ConcealmentLevel>('auto');

  const allGeos = useMemo(
    () => buildTokenGeoList(sceneTokens, roster, gridDpi),
    [sceneTokens, roster, gridDpi]
  );

  const attackerGeo = useMemo(() => {
    if (selection.length > 0) {
      const found = allGeos.find((g) => g.id === selection[0]);
      if (found) return found;
    }
    if (combat.active && combat.entries[combat.activeIndex]) {
      return allGeos.find((g) => g.id === combat.entries[combat.activeIndex].tokenId);
    }
    return undefined;
  }, [allGeos, selection, combat]);

  const targetGeo = useMemo(() => {
    if (!attackerGeo) return undefined;
    if (selection.length >= 2) {
      const second = allGeos.find((g) => g.id === selection[1] && g.id !== attackerGeo.id);
      if (second) return second;
    }
    if (manualTargetId && manualTargetId !== attackerGeo.id) {
      const picked = allGeos.find((g) => g.id === manualTargetId);
      if (picked) return picked;
    }
    return allGeos.find((g) => g.id !== attackerGeo.id && g.faction !== attackerGeo.faction);
  }, [allGeos, attackerGeo, selection, manualTargetId]);

  const effectiveCoverOverride = isGm ? coverOverride : 'auto';
  const effectiveConcealOverride = isGm ? concealOverride : 'auto';

  const computed = useMemo(() => {
    if (!attackerGeo || !targetGeo) return null;

    const base = analyzeTacticalRelation(
      attackerGeo,
      targetGeo,
      allGeos,
      Boolean(combat.sharedTeamFeat)
    );
    const wallCover = evaluateWallCover(attackerGeo, targetGeo, sceneEnv.walls, gridDpi);
    const lighting = evaluateTargetLighting(
      attackerGeo,
      targetGeo,
      combat.ambientLight,
      sceneEnv.lights,
      sceneEnv.walls,
      gridDpi
    );

    const baseRangedWithoutSoft = Math.max(
      0,
      base.rangedPenalty - (base.softCover.hasSoftCover ? 1 : 0)
    );
    const autoCoverLevel: CoverLevel =
      COVER_RANK[wallCover.level] >= (base.softCover.hasSoftCover ? COVER_RANK.soft : COVER_RANK.none)
        ? wallCover.level
        : 'soft';

    const effectiveCover: CoverLevel =
      effectiveCoverOverride === 'auto' ? autoCoverLevel : effectiveCoverOverride;
    const effectiveConcealment: ConcealmentLevel =
      effectiveConcealOverride === 'auto' ? lighting.concealment : effectiveConcealOverride;

    const coverPenalty =
      effectiveCover === 'improved' || effectiveCover === 'total'
        ? 2
        : effectiveCover === 'normal' || effectiveCover === 'soft'
        ? 1
        : 0;

    const meleeWallPenalty =
      base.distanceGrids <= 1 && (effectiveCover === 'normal' || effectiveCover === 'improved')
        ? 1
        : 0;

    const finalMeleePenalty = base.meleePenalty + meleeWallPenalty;
    const finalRangedPenalty = baseRangedWithoutSoft + coverPenalty;

    const meleeNotes = [...base.meleeReasons];
    if (meleeWallPenalty > 0) {
      meleeNotes.push(`隔矮墙/墙角近战 +${meleeWallPenalty}惩`);
    }

    const rangedNotes = base.rangedReasons.filter((r) => !r.startsWith('软掩蔽'));
    if (effectiveCover !== 'none') {
      rangedNotes.push(
        `${effectiveCoverOverride !== 'auto' ? '[手动]' : ''}${coverLevelLabel(effectiveCover)}`
      );
    }
    if (wallCover.ignoredLowWallReasons.length > 0 && effectiveCoverOverride === 'auto') {
      rangedNotes.push(wallCover.ignoredLowWallReasons.join('；'));
    }
    if (effectiveConcealment !== 'none') {
      rangedNotes.push(
        `${effectiveConcealOverride !== 'auto' ? '[手动]' : ''}${
          effectiveConcealment === 'total_50' ? '全隐蔽50%失手' : '普通隐蔽20%失手'
        }`
      );
    }

    return {
      base,
      wallCover,
      lighting,
      effectiveCover,
      effectiveConcealment,
      finalMeleePenalty,
      finalRangedPenalty,
      meleeNotes,
      rangedNotes,
    };
  }, [
    attackerGeo,
    targetGeo,
    allGeos,
    combat.sharedTeamFeat,
    combat.ambientLight,
    sceneEnv,
    gridDpi,
    effectiveCoverOverride,
    effectiveConcealOverride,
  ]);

  const otherTargets = allGeos.filter((g) => g.id !== attackerGeo?.id);

  return (
    <section className="card">
      <div className="card-title-row">
        <span>📐 站位 · 射线掩蔽 · 四级光照</span>

      </div>

      <div className="form-row" style={{ marginBottom: 6 }}>
        <label>全局底光</label>
        {isGm ? (
          <select
            value={combat.ambientLight}
            onChange={(e) => onUpdateAmbientLight(e.target.value as LightTier)}
          >
            <option value="bright">强光 (禁潜行/破隐形)</option>
            <option value="normal">常光 (0%失手)</option>
            <option value="dim">昏暗 (20%失手)</option>
            <option value="dark">黑暗 (50%失手/禁借机)</option>
          </select>
        ) : (
          <span className="mini-tag">{lightTierLabel(combat.ambientLight)}</span>
        )}
        <span className="muted">Shift选2棋子自动配对</span>
      </div>

      {!attackerGeo || otherTargets.length === 0 ? (
        <div className="muted">场景中需至少 2 枚已绑定棋子以测算夹击、射线掩蔽与光照。</div>
      ) : (
        <div className="stack-sm">
          <div className="form-row">
            <span className="muted">攻方</span>
            <strong>{attackerGeo.name}</strong>
            <span className="muted">→ 目标</span>
            <select
              value={targetGeo?.id ?? ''}
              onChange={(e) => setManualTargetId(e.target.value)}
              style={{ flex: 1 }}
            >
              {otherTargets.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} [{g.faction === 'pc' ? 'PC' : g.faction === 'enemy' ? '敌' : '中'}]
                </option>
              ))}
            </select>
          </div>

          {computed && targetGeo && (
            <>
              <div className="geo-badges">
                <span className="mini-tag">
                  距 {computed.base.distanceGrids} 格 ({computed.base.distanceFeet}尺)
                </span>
                <span className="mini-tag">
                  光照:{lightTierLabel(computed.lighting.effectiveLight)}
                </span>
                {computed.effectiveConcealment !== 'none' && (
                  <span className="mini-tag warn">
                    {computed.effectiveConcealment === 'total_50' ? '50%失手' : '20%失手'}
                  </span>
                )}
                {computed.effectiveCover !== 'none' && (
                  <span className={`mini-tag ${computed.effectiveCover === 'total' ? 'red' : 'warn'}`}>
                    {coverLevelLabel(computed.effectiveCover)}
                  </span>
                )}
                {computed.base.isPointBlank && <span className="mini-tag ok-tag">抵近 +1奖</span>}
                {computed.base.flanking.flanked && (
                  <span className="mini-tag ok-tag">夹击 +1奖</span>
                )}
                {computed.base.shootingIntoMelee.inMelee && (
                  <span className={`mini-tag ${computed.base.shootingIntoMelee.exemptBySize ? 'ok-tag' : 'red'}`}>
                    {computed.base.shootingIntoMelee.exemptBySize ? '交战(大体型免惩)' : '射向交战 +1惩'}
                  </span>
                )}
              </div>

              {computed.effectiveCover === 'total' && (
                <div className="roll-banner" style={{ marginTop: 0 }}>
                  🚫 四角射线 4/4 被实墙/关闭门完全阻断（全掩蔽）：禁止直接选为单体目标！
                </div>
              )}

              {isGm && (
                <div className="form-row">
                  <label>掩蔽覆写</label>
                  <select
                    value={coverOverride}
                    onChange={(e) => setCoverOverride(e.target.value as 'auto' | CoverLevel)}
                  >
                    <option value="auto">自动测算</option>
                    <option value="none">强制无掩蔽</option>
                    <option value="soft">软掩蔽(+1惩)</option>
                    <option value="normal">普通掩蔽(+1惩)</option>
                    <option value="improved">强化掩蔽(+2惩)</option>
                    <option value="total">全掩蔽(禁直选)</option>
                  </select>
                  <label>隐蔽覆写</label>
                  <select
                    value={concealOverride}
                    onChange={(e) => setConcealOverride(e.target.value as 'auto' | ConcealmentLevel)}
                  >
                    <option value="auto">自动测算</option>
                    <option value="none">0%无隐蔽</option>
                    <option value="normal_20">20%普通隐蔽</option>
                    <option value="total_50">50%全隐蔽</option>
                  </select>
                </div>
              )}

              <div className="geo-summary">
                <div>
                  <span className="muted">光照：</span>
                  {computed.lighting.reasons.join('；')}
                </div>
                <div>
                  <span className="muted">近战：</span>
                  {computed.meleeNotes.length > 0 ? computed.meleeNotes.join('；') : '无站位修正'}
                </div>
                <div>
                  <span className="muted">远程：</span>
                  {computed.rangedNotes.length > 0 ? computed.rangedNotes.join('；') : '无站位修正'}
                </div>
              </div>

              <div className="btn-grid">
                <button
                  type="button"
                  className="btn-xs accent"
                  onClick={() =>
                    onApplyModifiers(
                      computed.base.meleeBonus,
                      computed.finalMeleePenalty,
                      `近战攻 ${targetGeo.name}`,
                      computed.effectiveConcealment
                    )
                  }
                >
                  套用近战 (奖{computed.base.meleeBonus}/惩{computed.finalMeleePenalty})
                </button>
                <button
                  type="button"
                  className="btn-xs accent"
                  onClick={() =>
                    onApplyModifiers(
                      computed.base.rangedBonus,
                      computed.finalRangedPenalty,
                      `射击 ${targetGeo.name}`,
                      computed.effectiveConcealment
                    )
                  }
                >
                  套用远程 (奖{computed.base.rangedBonus}/惩{computed.finalRangedPenalty})
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
