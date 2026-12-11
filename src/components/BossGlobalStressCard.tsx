import { useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import type { RoomRosterMetadata, SceneCombatMetadata } from '../types/metadata';
import type { TrackedToken } from '../store/useExtensionStore';
import { rollDiceFormula } from '../rules/diceEngine';
import { applyStressToToken } from '../rules/statusRules';
import { writeTokenCombat } from '../obr/storage';
import { syncTokenHud } from '../obr/tokenHudRenderer';
import { broadcastLog, sendBroadcast } from '../obr/broadcast';

interface Props {
  combat: SceneCombatMetadata;
  roster: RoomRosterMetadata;
  sceneTokens: Record<string, TrackedToken>;
}

export function BossGlobalStressCard({ combat, roster, sceneTokens }: Props) {
  const [formula, setFormula] = useState('1d8');
  const [onlyInCombat, setOnlyInCombat] = useState(true);
  const [excludeAnimals, setExcludeAnimals] = useState(true);
  const [sharedRoll, setSharedRoll] = useState(false);
  const [busy, setBusy] = useState(false);

  const combatTokenIdSet = new Set(combat.entries.map((e) => e.tokenId));
  const filterByInitiative = onlyInCombat && combatTokenIdSet.size > 0;

  const pcTokens = Object.values(sceneTokens).filter((t) => {
    if (t.state.faction !== 'pc') return false;
    if (filterByInitiative && !combatTokenIdSet.has(t.id)) return false;
    if (excludeAnimals) {
      const prof = roster.characters[t.state.charId];
      if (prof?.kind === 'animal') return false;
    }
    return true;
  });

  const handleGlobalStress = async () => {
    if (pcTokens.length === 0) {
      await OBR.notification.show('场景中未找到可施加压力的 PC 棋子', 'WARNING');
      return;
    }
    setBusy(true);
    try {
      const commonRoll = sharedRoll ? rollDiceFormula(formula) : null;
      const lines: string[] = [];

      for (const tok of pcTokens) {
        const profile = roster.characters[tok.state.charId];
        const name = profile?.name ?? tok.name;
        const rolled = commonRoll ?? rollDiceFormula(formula);
        const res = applyStressToToken(tok.state, profile, rolled.total);

        await writeTokenCombat(tok.id, () => res.nextToken);
        await syncTokenHud(tok.id, res.nextToken, {
          profile,
          combatRound: combat.round,
        });

        let flag = '';
        if (res.triggeredThreshold50) {
          flag = ' [50%重伤]';
          await sendBroadcast({
            type: 'PROMPT_THRESHOLD_50',
            targetTokenId: tok.id,
            options: ['deafened', 'dazzled', 'nauseated', 'exhausted'],
          });
        } else if (res.triggeredOverload100 && res.overloadAnomaly) {
          flag = ` [过载:${res.overloadAnomaly.name}]`;
          await sendBroadcast({
            type: 'PROMPT_OVERLOAD_100',
            targetTokenId: tok.id,
            anomalyId: res.overloadAnomaly.id,
            solidified: res.solidifiedUsed,
          });
        }

        lines.push(`${name} +${rolled.total}(${res.nextToken.stress}/${res.nextToken.stressMax})${flag}`);
      }

      await broadcastLog(
        'stress',
        `首领战全局压力 (${formula}${sharedRoll && commonRoll ? `=${commonRoll.total}` : ' 逐人投骰'})`,
        lines.join('；')
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack-sm">
      <div className="card-title-row">
        <span>首领战 · 全局给压力 (KP)</span>
        <span className="muted">目标 {pcTokens.length} 名PC</span>
      </div>
      <div className="form-row">
        <input
          value={formula}
          onChange={(e) => setFormula(e.target.value)}
          style={{ width: 64 }}
          placeholder="如 1d6"
        />
        {(['1d3', '1d6', '1d8', '2d6'] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={`btn-xs ${formula === f ? 'accent' : ''}`}
            onClick={() => setFormula(f)}
          >
            {f}
          </button>
        ))}
        <button
          type="button"
          className="btn-xs danger"
          disabled={busy || pcTokens.length === 0}
          style={{ marginLeft: 'auto' }}
          onClick={() => void handleGlobalStress()}
        >
          全员加压
        </button>
      </div>
      <div className="pill-row">
        <label className="feat-check" title="勾选后仅对当前先攻表内参战 PC 施加压力，避免误伤场外棋子">
          <input
            type="checkbox"
            checked={onlyInCombat}
            onChange={(e) => setOnlyInCombat(e.target.checked)}
          />
          <span>仅先攻内PC</span>
        </label>
        <label className="feat-check">
          <input
            type="checkbox"
            checked={excludeAnimals}
            onChange={(e) => setExcludeAnimals(e.target.checked)}
          />
          <span>排除动物伙伴</span>
        </label>
        <label className="feat-check">
          <input
            type="checkbox"
            checked={sharedRoll}
            onChange={(e) => setSharedRoll(e.target.checked)}
          />
          <span>全员统一出目</span>
        </label>
      </div>
    </section>
  );
}
