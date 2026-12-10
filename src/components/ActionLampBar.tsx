import type { TurnActionState, TurnDerivedLimits } from '../types/actionStateMachine';
import type { ManualLampKey } from '../rules/actionStateMachine';
import { formatTip, LAMP_BAR_TIPS } from '../rules/ruleDescriptions';

interface Props {
  turn: TurnActionState;
  limits: TurnDerivedLimits;
  inDifficultTerrain: boolean;
  onHighGround: boolean;
  isMoveToolActive: boolean;
  isConeToolActive: boolean;
  isGm: boolean;
  isOffTurn?: boolean;
  onToggleLamp: (key: ManualLampKey) => void;
  onToggleMoveTool: () => void;
  onExitConeTool: () => void;
  onAdjustMoveSteps: (delta: number) => void;
  onToggleTerrain: (field: 'inDifficultTerrain' | 'onHighGround') => void;
  onUndo: () => void;
  onResetTurn: () => void;
}

export function ActionLampBar({
  turn,
  limits,
  inDifficultTerrain,
  onHighGround,
  isMoveToolActive,
  isConeToolActive,
  isGm,
  isOffTurn = false,
  onToggleLamp,
  onToggleMoveTool,
  onExitConeTool,
  onAdjustMoveSteps,
  onToggleTerrain,
  onUndo,
  onResetTurn,
}: Props) {
  const extraRemain = Math.max(0, limits.extraReactionsMax - turn.extraReactionsUsed);
  const undoDisabled = turn.undoStack.length === 0 || isOffTurn;
  const moveTip = isMoveToolActive ? LAMP_BAR_TIPS.moveToolOn : LAMP_BAR_TIPS.moveToolOff;

  const tryToggleLamp = (key: ManualLampKey) => {
    if (isGm) onToggleLamp(key);
  };

  return (
    <div className="lamp-bar">
      <div className="lamp-group">
        <button
          type="button"
          className={`lamp-btn lamp-std ${turn.standardUsed ? 'spent' : ''} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={LAMP_BAR_TIPS.standard.title}
          data-tip={formatTip(LAMP_BAR_TIPS.standard.body, {
            status: turn.standardUsed ? '已消耗' : '可用',
          })}
          onClick={() => tryToggleLamp('standard')}
        >
          标
        </button>
        <button
          type="button"
          className={`lamp-btn lamp-mov ${turn.moveUsed ? 'spent' : ''} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={LAMP_BAR_TIPS.move.title}
          data-tip={formatTip(LAMP_BAR_TIPS.move.body, {
            status: turn.moveUsed ? '已消耗' : '可用',
          })}
          onClick={() => tryToggleLamp('move')}
        >
          移
        </button>
        <button
          type="button"
          className={`lamp-btn lamp-rea ${turn.baseReactionUsed || limits.isFlatFooted ? 'spent' : ''} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={LAMP_BAR_TIPS.baseReaction.title}
          data-tip={LAMP_BAR_TIPS.baseReaction.body}
          data-tip-warn={limits.isFlatFooted ? LAMP_BAR_TIPS.baseReaction.warnFlatFooted : undefined}
          onClick={() => tryToggleLamp('baseReaction')}
        >
          反
        </button>
        <button
          type="button"
          className={`lamp-btn lamp-ext ${extraRemain === 0 || limits.isFlatFooted ? 'spent' : ''} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={formatTip(LAMP_BAR_TIPS.extraReaction.title, {
            remain: extraRemain,
            max: limits.extraReactionsMax,
          })}
          data-tip={formatTip(LAMP_BAR_TIPS.extraReaction.body, {
            nextPenalty: limits.nextReactionPenaltyDice,
          })}
          data-tip-warn={limits.isFlatFooted ? LAMP_BAR_TIPS.extraReaction.warnFlatFooted : undefined}
          onClick={() => tryToggleLamp('extraReaction')}
        >
          额{extraRemain}
        </button>
        <button
          type="button"
          className={`lamp-btn lamp-step ${turn.fiveFootStepUsed || turn.distanceMoved > 0 || inDifficultTerrain ? 'spent' : ''} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={LAMP_BAR_TIPS.fiveFootStep.title}
          data-tip={LAMP_BAR_TIPS.fiveFootStep.body}
          data-tip-warn={
            inDifficultTerrain
              ? LAMP_BAR_TIPS.fiveFootStep.warnDifficult
              : turn.distanceMoved > 0
              ? LAMP_BAR_TIPS.fiveFootStep.warnMoved
              : undefined
          }
          onClick={() => tryToggleLamp('fiveFootStep')}
        >
          步
        </button>
        <button
          type="button"
          className={`lamp-btn lamp-surplus ${limits.isHalfMoveSurplusActive ? 'glow' : 'spent'} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={LAMP_BAR_TIPS.halfMoveBonus.title}
          data-tip={formatTip(LAMP_BAR_TIPS.halfMoveBonus.body, {
            halfMove: limits.effectiveHalfMove,
          })}
          onClick={() => tryToggleLamp('halfMoveBonus')}
        >
          留
        </button>
        <button
          type="button"
          className={`lamp-btn lamp-ff ${limits.isFlatFooted ? 'locked' : 'spent'} ${!isGm ? 'lamp-readonly' : ''}`}
          data-tip-title={LAMP_BAR_TIPS.flatFooted.title}
          data-tip={formatTip(LAMP_BAR_TIPS.flatFooted.body, {
            reasons: limits.flatFootedReasons.join('、') || '无',
          })}
          onClick={() => tryToggleLamp('reactionFlatFooted')}
        >
          措
        </button>
      </div>

      <div className="hud-meter-strip">
        <span
          className="ruler-pill"
          data-tip-title={LAMP_BAR_TIPS.ruler.title}
          data-tip={formatTip(LAMP_BAR_TIPS.ruler.body, {
            moved: turn.distanceMoved,
            maxNow: limits.maxAllowedMoveNow,
            full: limits.effectiveFullMove,
            half: limits.effectiveHalfMove,
          })}
        >
          步 {turn.distanceMoved}/{limits.maxAllowedMoveNow}
          <em className="muted"> ({limits.effectiveFullMove}/{limits.effectiveHalfMove})</em>
        </span>
        <button
          type="button"
          className={`btn-xs ${isMoveToolActive ? 'danger' : 'accent'}`}
          disabled={
            !isMoveToolActive &&
            (isOffTurn || turn.fiveFootStepUsed || limits.remainingMoveGrids <= 0)
          }
          data-tip-title={moveTip.title}
          data-tip={
            isOffTurn
              ? '当前为回合外，无法使用路径移动测距（仅限反应、跨回合自由动作与物品栏）'
              : turn.fiveFootStepUsed
              ? '本轮已使用【5 尺快步】，与距离路径移动互斥'
              : limits.remainingMoveGrids <= 0
              ? '本轮剩余可用移动格数为 0（突袭轮单动作已耗尽或受控锁死）'
              : moveTip.body
          }
          onClick={onToggleMoveTool}
        >
          {isMoveToolActive ? '退出移动' : '路径移动'}
        </button>
        {isConeToolActive && (
          <button
            type="button"
            className="btn-xs danger"
            data-tip-title={LAMP_BAR_TIPS.exitCone.title}
            data-tip={LAMP_BAR_TIPS.exitCone.body}
            onClick={onExitConeTool}
          >
            ✕ 退出锥形
          </button>
        )}
        {isGm && (
          <>
            <button
              type="button"
              className="btn-xs"
              data-tip-title={LAMP_BAR_TIPS.stepMinus.title}
              data-tip={LAMP_BAR_TIPS.stepMinus.body}
              onClick={() => onAdjustMoveSteps(-1)}
            >
              -1
            </button>
            <button
              type="button"
              className="btn-xs"
              data-tip-title={LAMP_BAR_TIPS.stepPlus.title}
              data-tip={LAMP_BAR_TIPS.stepPlus.body}
              onClick={() => onAdjustMoveSteps(1)}
            >
              +1
            </button>
            <button
              type="button"
              className={`btn-xs ${inDifficultTerrain ? 'danger' : ''}`}
              data-tip-title={LAMP_BAR_TIPS.difficultTerrain.title}
              data-tip={LAMP_BAR_TIPS.difficultTerrain.body}
              onClick={() => onToggleTerrain('inDifficultTerrain')}
            >
              困难地形
            </button>
            <button
              type="button"
              className={`btn-xs ${onHighGround ? 'accent' : ''}`}
              data-tip-title={LAMP_BAR_TIPS.highGround.title}
              data-tip={LAMP_BAR_TIPS.highGround.body}
              onClick={() => onToggleTerrain('onHighGround')}
            >
              高台
            </button>
          </>
        )}
      </div>

      <div className="lamp-ops">
        <button
          type="button"
          className={`btn-xs ${undoDisabled ? 'is-disabled' : ''}`}
          aria-disabled={undoDisabled}
          data-tip-title={LAMP_BAR_TIPS.undo.title}
          data-tip={LAMP_BAR_TIPS.undo.body}
          data-tip-warn={
            isOffTurn
              ? '当前为回合外，不可撤回其他回合动作'
              : undoDisabled
              ? LAMP_BAR_TIPS.undo.warnEmpty
              : undefined
          }
          onClick={() => {
            if (!undoDisabled) onUndo();
          }}
        >
          ↶ 撤回({turn.undoStack.length})
        </button>
        {isGm && (
          <button
            type="button"
            className="btn-xs"
            data-tip-title={LAMP_BAR_TIPS.resetTurn.title}
            data-tip={LAMP_BAR_TIPS.resetTurn.body}
            onClick={onResetTurn}
          >
            ↺ 重置
          </button>
        )}
      </div>
    </div>
  );
}
