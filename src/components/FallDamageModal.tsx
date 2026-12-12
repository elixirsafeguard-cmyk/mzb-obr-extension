import { useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS } from '../types/metadata';
import { useExtensionStore } from '../store/useExtensionStore';
import { closeScaledModal } from '../rules/uiScale';
import { computePf1eFallPlan, resolvePf1eFallDamage } from '../rules/fallDamageRules';
import { formatRollSummary, isSuccessLevel, rollCoCCheck } from '../rules/diceEngine';
import { commitDamageToToken } from '../obr/damagePipeline';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog, broadcastSfx } from '../obr/broadcast';
import { markProgrammaticTokenMove } from '../obr/plGuardRuntime';
import { withObrRetry } from '../obr/storage';
import { canOperatePersonalModal } from '../rules/opposedModalAuth';

export interface FallDamageModalProps {
  tokenId: string;
  initialHeightFeet?: number;
  initialLandingX?: number;
  initialLandingY?: number;
  initialLandingLabel?: string;
  initialCushioned?: boolean;
  initialReason?: string;
  readOnly?: boolean;
}

export function FallDamageModal({
  tokenId,
  initialHeightFeet = 10,
  initialLandingX,
  initialLandingY,
  initialLandingLabel,
  initialCushioned = false,
  initialReason = '高空坠落',
  readOnly = false,
}: FallDamageModalProps) {
  const { playerRole, simulatePcView, claimedCharIds, roster, combat, sceneTokens } =
    useExtensionStore();
  const isGm = playerRole === 'GM' && !simulatePcView;
  const token = tokenId ? sceneTokens[tokenId] : undefined;
  const profile = token ? roster.characters[token.state.charId] : undefined;
  const displayName = token?.state.customName ?? profile?.name ?? token?.name ?? '目标单位';
  const canOperate = canOperatePersonalModal({
    isGm,
    readOnlyParam: readOnly,
    claimedCharIds,
    targetCharId: token?.state.charId,
    roster,
  });

  const [heightFeet, setHeightFeet] = useState<number>(Math.max(10, initialHeightFeet));
  const [deliberateJump, setDeliberateJump] = useState<boolean>(false);
  const [acrobaticsPassed, setAcrobaticsPassed] = useState<boolean>(false);
  const [acrobaticsNote, setAcrobaticsNote] = useState<string>('');
  const [cushionedLanding, setCushionedLanding] = useState<boolean>(initialCushioned);
  const [teleportToLanding, setTeleportToLanding] = useState<boolean>(
    typeof initialLandingX === 'number' && typeof initialLandingY === 'number'
  );
  const [busy, setBusy] = useState<boolean>(false);
  const [settledText, setSettledText] = useState<string>('');

  const hasLandingCoords =
    typeof initialLandingX === 'number' &&
    Number.isFinite(initialLandingX) &&
    typeof initialLandingY === 'number' &&
    Number.isFinite(initialLandingY);

  const plan = useMemo(
    () =>
      computePf1eFallPlan({
        heightFeet,
        deliberateJump,
        acrobaticsPassed,
        cushionedLanding,
      }),
    [heightFeet, deliberateJump, acrobaticsPassed, cushionedLanding]
  );

  const dexTarget = profile?.stats.dex ?? 50;

  const handleRollAcrobatics = () => {
    if (!canOperate) return;
    const r = rollCoCCheck({ target: dexTarget, bonusDice: 0, penaltyDice: 0 });
    void broadcastSfx(
      r.level === 'critical'
        ? 'roll_crit'
        : r.level === 'fumble'
        ? 'roll_fumble'
        : 'dice_roll'
    );
    const ok = isSuccessLevel(r.level);
    setAcrobaticsPassed(ok);
    setAcrobaticsNote(
      `DEX 受身检定（目标 ${dexTarget}）：${formatRollSummary(r)} → ${
        ok ? '成功（等效高度 -10 尺）' : '失败（全额承伤）'
      }`
    );
  };

  const handleConfirmFall = async () => {
    if (!canOperate || !token || busy || settledText) return;
    setBusy(true);
    try {
      // 1. 如勾选单向坠落瞬移，先安全落回地面坐标（豁免防作弊守卫）
      let movedNote = '';
      if (teleportToLanding && hasLandingCoords && initialLandingX !== undefined && initialLandingY !== undefined) {
        markProgrammaticTokenMove(token.id);
        await withObrRetry(() =>
          OBR.scene.items.updateItems([token.id], (drafts) => {
            for (const d of drafts) {
              d.position = { x: initialLandingX, y: initialLandingY };
            }
          })
        );
        movedNote = `已落至【${initialLandingLabel || '地面落点'}】；`;
      }

      // 2. 按 PF1e 规则结算坠落伤害
      const res = resolvePf1eFallDamage({
        heightFeet,
        deliberateJump,
        acrobaticsPassed,
        cushionedLanding,
      });

      const reasonParts = [
        `${initialReason}（${res.plan.rawHeightFeet}尺 / ${Math.round(res.plan.rawHeightFeet / 10)}层）`,
        ...(res.plan.reductionReasons.length > 0 ? res.plan.reductionReasons : []),
        ...(acrobaticsNote ? [acrobaticsNote] : []),
      ];

      if (res.finalDamage <= 0) {
        if (movedNote) {
          await syncTokenHud(token.id, token.state, {
            profile,
            combatRound: combat.round,
            ...(combat.active ? { combatActive: true } : {}),
          }).catch(() => {});
        }
        const msg = `${movedNote}最终有效高度 ${res.plan.effectiveHeightFeet} 尺 → 0 点坠落伤害，稳稳着陆未倒地！`;
        setSettledText(msg);
        await broadcastLog(
          'status',
          `[高空坠落] ${displayName} 安全着陆 (0 伤)`,
          `${reasonParts.join('｜')}｜${msg}`
        );
        return;
      }

      void broadcastSfx('melee_stagger');
      const commit = await commitDamageToToken({
        targetTokenId: token.id,
        targetState: token.state,
        targetProfile: profile,
        targetName: displayName,
        rawDamage: res.finalDamage,
        ignoreArmor: true,
        fromEnemyAttack: false,
        sourceLabel: `${initialReason}(${res.plan.rawHeightFeet}尺坠落)`,
        combatRound: combat.round,
        combatActive: combat.active,
        roster,
        extraStatuses: res.inflictProne ? [{ id: 'prone' }] : undefined,
      });

      const hpNote = `受损 -${commit.outcome.actualHpLoss} HP (余 ${commit.finalToken.hp}/${commit.finalToken.maxHp})`;
      const extraFlags: string[] = [];
      if (res.inflictProne) extraFlags.push('附加【俯卧】');
      if (commit.outcome.triggeredMajorWound) extraFlags.push('触发重伤CON检定');
      if (commit.outcome.enteredDyingNow) extraFlags.push('HP归零进入【濒死】');
      if (commit.outcome.damoclesShouldActivate) extraFlags.push('达摩克里斯激活');

      const halfNote = res.plan.halfFinalDamage ? ` ÷2 = ${res.finalDamage}` : '';
      const msg = `${movedNote}掷骰 ${res.plan.damageExpr} (${res.rollBreakdown}${halfNote}) → 【${displayName}】${hpNote}${
        extraFlags.length > 0 ? `｜${extraFlags.join('、')}` : ''
      }`;
      setSettledText(msg);
      await broadcastLog(
        'damage',
        `[高空坠落] ${displayName} 承受 ${commit.outcome.actualHpLoss} 点无视护甲坠落伤`,
        `${reasonParts.join('｜')}｜${msg}`,
        undefined,
        true
      );
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <div className="panel">
        <div className="panel-header">
          <strong>高空坠落结算</strong>
          <button type="button" className="btn-xs" onClick={() => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER)}>
            关闭
          </button>
        </div>
        <div className="card muted">未找到目标棋子，请先在地图上选中已绑定棋子。</div>
      </div>
    );
  }

  return (
    <div className="panel">
      <header className="panel-header">
        <strong>{!canOperate ? '[观战只读] ' : ''}高空坠落结算</strong>
        <button
          type="button"
          className="btn-xs"
          onClick={() => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER)}
        >
          关闭
        </button>
      </header>

      {!canOperate && (
        <section
          className="card"
          style={{ background: '#ffffe1', border: '1px solid #000080', padding: '5px 8px', marginBottom: 6 }}
        >
          <strong>[观战只读]</strong> 等待【{displayName}】本人或 KP 确认高空坠落结算。
        </section>
      )}

      <fieldset
        disabled={!canOperate}
        style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
      >
      <section className="card stack-sm">
        <div className="roster-top">
          <strong>
            {displayName}{' '}
            <span className="mini-tag warn">
              HP {token.state.hp}/{token.state.maxHp}
            </span>
          </strong>
          <span className="muted">{initialReason}</span>
        </div>

        <div className="form-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <span className="muted">坠落高度：</span>
          {[
            { ft: 10, label: '1层 (10尺·1d6)' },
            { ft: 20, label: '2层 (20尺·2d6)' },
            { ft: 30, label: '3层 (30尺·3d6)' },
            { ft: 40, label: '4层 (40尺·4d6)' },
          ].map((opt) => (
            <button
              key={opt.ft}
              type="button"
              className={`btn-xs ${heightFeet === opt.ft ? 'accent' : ''}`}
              disabled={busy || Boolean(settledText)}
              onClick={() => setHeightFeet(opt.ft)}
            >
              {opt.label}
            </button>
          ))}
          <input
            type="number"
            min={0}
            max={200}
            step={10}
            value={heightFeet}
            disabled={busy || Boolean(settledText)}
            onChange={(e) => setHeightFeet(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: 64 }}
            title="自定义坠落英尺数（每10尺1d6）"
          />
          <span className="muted">尺</span>
        </div>

        <div className="stack-sm">
          <label className="feat-check">
            <input
              type="checkbox"
              checked={deliberateJump}
              disabled={busy || Boolean(settledText)}
              onChange={(e) => setDeliberateJump(e.target.checked)}
            />
            <span>主动跳落（前 10 尺免伤）</span>
          </label>
          <label className="feat-check">
            <input
              type="checkbox"
              checked={cushionedLanding}
              disabled={busy || Boolean(settledText)}
              onChange={(e) => setCushionedLanding(e.target.checked)}
            />
            <span>柔软缓冲落点（如后院蹦床/水池：减 20 尺且余伤减半）</span>
          </label>
          <div className="form-row" style={{ justifyContent: 'space-between' }}>
            <label className="feat-check">
              <input
                type="checkbox"
                checked={acrobaticsPassed}
                disabled={busy || Boolean(settledText)}
                onChange={(e) => setAcrobaticsPassed(e.target.checked)}
              />
              <span>受身检定成功（减 10 尺）</span>
            </label>
            <button
              type="button"
              className="btn-xs"
              disabled={busy || Boolean(settledText)}
              onClick={handleRollAcrobatics}
            >
              掷 DEX 受身 ({dexTarget}%)
            </button>
          </div>
          {acrobaticsNote && <div className="muted">{acrobaticsNote}</div>}

          {hasLandingCoords && (
            <label className="feat-check">
              <input
                type="checkbox"
                checked={teleportToLanding}
                disabled={busy || Boolean(settledText)}
                onChange={(e) => setTeleportToLanding(e.target.checked)}
              />
              <span>
                确认时将棋子移至地面落点【{initialLandingLabel || '地面对应位置'}】
              </span>
            </label>
          )}
        </div>

        <div className="roll-banner">
          <div>
            <strong>预计结算：</strong>
            {plan.diceCount <= 0 ? (
              <span>0 伤（安全着陆，不倒地）</span>
            ) : (
              <span>
                {plan.damageExpr}
                {plan.halfFinalDamage ? ' ÷ 2（向下取整）' : ''} 无甲钝击伤 + 落地【俯卧】
              </span>
            )}
          </div>
          {plan.reductionReasons.length > 0 && (
            <div className="muted" style={{ marginTop: 2 }}>
              已计入减免：{plan.reductionReasons.join('、')}（有效高度 {plan.effectiveHeightFeet} 尺）
            </div>
          )}
        </div>

        {settledText ? (
          <>
            <div className="card" style={{ borderColor: 'var(--border-gold)' }}>
              {settledText}
            </div>
            <button
              type="button"
              className="btn-xs accent"
              onClick={() => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER)}
            >
              完成并关闭
            </button>
          </>
        ) : (
          <div className="btn-grid">
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void handleConfirmFall()}
            >
              {busy ? '结算中...' : '确认坠落结算'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER)}
            >
              取消（误拖/不坠落）
            </button>
          </div>
        )}
      </section>
      </fieldset>
    </div>
  );
}
