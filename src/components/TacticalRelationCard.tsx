import { useMemo, useState } from 'react';
import type { RoomRosterMetadata, SceneCombatMetadata } from '../types/metadata';
import type { ConcealmentLevel, CoverLevel, LightTier } from '../types/rules';
import type { TrackedToken } from '../store/useExtensionStore';
import { buildTokenGeoList } from '../geometry/gridMath';
import type { ParsedSceneEnvironment } from '../geometry/parasiticAdapter';
import { coverLevelLabel } from '../geometry/raycastCover';
import { lightTierLabel } from '../geometry/lightingCalc';
import { resyncAllSceneLightOverlays } from '../obr/lightOverlayRenderer';
import { computeUnifiedTacticalModifiers } from '../rules/tacticalModifiers';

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
    return computeUnifiedTacticalModifiers({
      attackerGeo,
      targetGeo,
      allGeos,
      sceneEnv,
      ambientLight: combat.ambientLight,
      gridDpi,
      sharedTeamFeat: Boolean(combat.sharedTeamFeat),
      coverOverride: effectiveCoverOverride,
      concealOverride: effectiveConcealOverride,
    });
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
        <span>站位 · 掩蔽 · 光照</span>
        <div className="pill-row">
          <span className="mini-tag">光源 {sceneEnv.lights.length}</span>
          {isGm && (
            <button
              type="button"
              className="btn-xs"
              title="按当前角色与地上已开启的光源重新绘制全图光圈"
              onClick={() => void resyncAllSceneLightOverlays(roster, gridDpi)}
            >
              刷新光照
            </button>
          )}
        </div>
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
      {sceneEnv.lights.length > 0 && (
        <div className="pill-row" style={{ marginBottom: 6 }}>
          {sceneEnv.lights.slice(0, 6).map((lt) => (
            <span
              key={lt.itemId}
              className={`mini-tag ${lt.tier === 'bright' ? 'warn' : ''}`}
            >
              {lt.name}({lt.tier === 'bright' ? '强' : lt.tier === 'normal' ? '常' : '昏'}
              {lt.shape === 'cone' ? '锥' : ''})
            </span>
          ))}
        </div>
      )}

      {!attackerGeo || otherTargets.length === 0 ? (
        <div className="muted">场景中需至少 2 枚已绑定棋子以测算夹击、掩蔽与光照。</div>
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
                {computed.lighting.nvgOverloadWarning && (
                  <span className="mini-tag danger" title={computed.lighting.nvgOverloadWarning}>
                    夜视仪过载致盲风险
                  </span>
                )}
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
                {computed.base.isPointBlank && <span className="mini-tag ok-tag">抵近 +1 奖励骰</span>}
                {computed.base.flanking.flanked && (
                  <span className="mini-tag ok-tag">夹击 +1 奖励骰</span>
                )}
                {computed.base.shootingIntoMelee.inMelee && (
                  <span className={`mini-tag ${computed.base.shootingIntoMelee.exemptBySize ? 'ok-tag' : 'red'}`}>
                    {computed.base.shootingIntoMelee.exemptBySize ? '交战(大体型免除惩罚骰)' : '射向交战 +1 惩罚骰'}
                  </span>
                )}
              </div>

              {computed.effectiveCover === 'total' && (
                <div className="roll-banner" style={{ marginTop: 0 }}>
                  视线被实墙或关闭门完全挡住（全掩蔽）：无法直接选为单体目标！
                </div>
              )}

              {isGm && (
                <div className="form-row">
                  <label>手动掩蔽</label>
                  <select
                    value={coverOverride}
                    onChange={(e) => setCoverOverride(e.target.value as 'auto' | CoverLevel)}
                  >
                    <option value="auto">自动测算</option>
                    <option value="none">强制无掩蔽</option>
                    <option value="soft">软掩蔽(+1 惩罚骰)</option>
                    <option value="normal">普通掩蔽(+1 惩罚骰)</option>
                    <option value="improved">强化掩蔽(+2 惩罚骰)</option>
                    <option value="total">全掩蔽(不可直接瞄准)</option>
                  </select>
                  <label>手动隐蔽</label>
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
                      computed.finalMeleeBonus,
                      computed.finalMeleePenalty,
                      `近战攻 ${targetGeo.name}`,
                      computed.effectiveConcealment
                    )
                  }
                >
                  套用近战 (奖{computed.finalMeleeBonus}/惩{computed.finalMeleePenalty})
                </button>
                <button
                  type="button"
                  className="btn-xs accent"
                  onClick={() =>
                    onApplyModifiers(
                      computed.finalRangedBonus,
                      computed.finalRangedPenalty,
                      `射击 ${targetGeo.name}`,
                      computed.effectiveConcealment
                    )
                  }
                >
                  套用远程 (奖{computed.finalRangedBonus}/惩{computed.finalRangedPenalty})
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
