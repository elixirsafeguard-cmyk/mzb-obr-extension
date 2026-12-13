import OBR from '@owlbear-rodeo/sdk';
import { formatAnimalOrderSummary } from '../../rules/animalCommandRules';
import { formatHandsSummary } from '../../rules/handEquipment';
import { formatTip, getStatusTooltip, HUD_TIPS } from '../../rules/ruleDescriptions';
import { STATUS_LABELS } from '../../rules/statusRules';
import { TEMP_WEAPON_CATEGORIES } from '../../rules/tempWeapons';
import { getWoundFogTier, isEnemyHpRevealed } from '../../rules/weaknessRules';
import type { TrackedToken } from '../../store/useExtensionStore';
import type { TurnDerivedLimits } from '../../types/actionStateMachine';
import type {
  CharacterProfile,
  RoomBestiaryMetadata,
  RoomRosterMetadata,
  TempWeaponInstance,
} from '../../types/metadata';

interface PortraitStatusColumnProps {
  targetToken: TrackedToken;
  profile: CharacterProfile | undefined;
  displayName: string;
  isGm: boolean;
  isPinnedCurrent: boolean;
  isViewingActiveTurn: boolean;
  isOffTurnPlMode: boolean;
  combatActive: boolean;
  hpPct: number;
  stressPct: number;
  bestiary: RoomBestiaryMetadata;
  roster: RoomRosterMetadata;
  ownerTokenOnScene: TrackedToken | undefined;
  ownedAnimalTokens: TrackedToken[];
  limits: TurnDerivedLimits;
  nearbyAllies: number;
  tempWeapons: TempWeaponInstance[];
  activeFlankNotes: string[];
  onTogglePinCurrent: () => void;
  onSelectControlledAnimal: (animalId: string | null) => void;
}

export function PortraitStatusColumn({
  targetToken,
  profile,
  displayName,
  isGm,
  isPinnedCurrent,
  isViewingActiveTurn,
  isOffTurnPlMode,
  combatActive,
  hpPct,
  stressPct,
  bestiary,
  roster,
  ownerTokenOnScene,
  ownedAnimalTokens,
  limits,
  nearbyAllies,
  tempWeapons,
  activeFlankNotes,
  onTogglePinCurrent,
  onSelectControlledAnimal,
}: PortraitStatusColumnProps) {
  const turnBadgeTip = isViewingActiveTurn
    ? HUD_TIPS.activeTurnBadge
    : HUD_TIPS.selectedTokenBadge;

  const redCircleTip = targetToken.state.turn.flatFooted.redCircleLocked
    ? HUD_TIPS.redCircleLocked
    : HUD_TIPS.redCircleActive;

  return (
    <div className="bg3-portrait-col">
      <div className="bg3-name-row">
        <strong className="bg3-name">{displayName}</strong>
        {isGm ? (
          <button
            type="button"
            className={`btn-xs ${isPinnedCurrent ? 'accent' : ''}`}
            title={
              isPinnedCurrent
                ? '已锁定当前棋子界面；点击解锁以恢复随选中切换'
                : '点击锁定当前棋子界面（点别处或其他棋子都不会切走）'
            }
            onClick={onTogglePinCurrent}
          >
            {isPinnedCurrent ? '已锁定' : isViewingActiveTurn ? '回合·锁定' : '锁定当前'}
          </button>
        ) : (
          <span
            className={`badge ${isViewingActiveTurn ? 'ok' : 'warn'}`}
            data-tip-title={turnBadgeTip.title}
            data-tip={turnBadgeTip.body}
          >
            {isViewingActiveTurn
              ? '当前回合'
              : isOffTurnPlMode && combatActive
              ? '跨回合·自由/反应'
              : '已选棋子'}
          </span>
        )}
      </div>

      <div
        className="vital-bar"
        data-tip-title={
          profile?.immuneToDamage
            ? '无法被伤害（免疫全部 HP 伤害）'
            : formatTip(HUD_TIPS.hpBar.title, {
                hp: targetToken.state.hp,
                maxHp: targetToken.state.maxHp,
              })
        }
        data-tip={
          profile?.immuneToDamage
            ? '该敌方单位免疫所有常规攻击、流血、着火与地形 HP 伤害。'
            : formatTip(HUD_TIPS.hpBar.body, {
                armor: targetToken.state.armor,
              })
        }
      >
        {(() => {
          const isEnemyTarget =
            targetToken.state.faction === 'enemy' || profile?.kind === 'npc';
          const fogged =
            !isGm && isEnemyTarget && !isEnemyHpRevealed(targetToken.state.charId, bestiary);
          const fog = fogged ? getWoundFogTier(targetToken.state.hp, targetToken.state.maxHp) : null;
          return (
            <>
              <div
                className="vital-fill hp"
                style={{
                  width: fogged || profile?.immuneToDamage ? '100%' : `${hpPct}%`,
                  ...(fog
                    ? { background: fog.fill }
                    : profile?.immuneToDamage
                    ? { background: '#6c4fd6' }
                    : {}),
                }}
              />
              <span>
                {fog
                  ? `伤势：${fog.label}`
                  : profile?.immuneToDamage
                  ? 'HP 免疫（无法伤害）'
                  : `HP ${targetToken.state.hp}/${targetToken.state.maxHp}${
                      targetToken.state.armor > 0 ? `，护甲 ${targetToken.state.armor}` : ''
                    }`}
              </span>
            </>
          );
        })()}
      </div>

      {targetToken.state.faction !== 'enemy' &&
        profile?.kind !== 'npc' &&
        profile?.kind !== 'animal' && (
          <div
            className="vital-bar"
            data-tip-title={formatTip(HUD_TIPS.stressBar.title, {
              stress: targetToken.state.stress,
              stressMax: targetToken.state.stressMax,
            })}
            data-tip={HUD_TIPS.stressBar.body}
          >
            <div
              className={`vital-fill ${
                stressPct >= 100 ? 'overload' : stressPct >= 50 ? 'threshold' : 'stress'
              }`}
              style={{ width: `${stressPct}%` }}
            />
            <div className="threshold-tick" />
            <span>
              压力 {targetToken.state.stress}/{targetToken.state.stressMax}
            </span>
          </div>
        )}

      {profile?.kind !== 'animal' && (
        <div
          className="muted"
          style={{
            fontSize: 10,
            marginTop: 2,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={`当前持械：${formatHandsSummary(targetToken.state, profile)}`}
        >
          持：{formatHandsSummary(targetToken.state, profile)}
        </div>
      )}

      {ownedAnimalTokens.length > 0 && (
        <div className="pill-row" style={{ marginTop: 3 }}>
          {ownerTokenOnScene && (
            <button
              type="button"
              className={`btn-xs ${targetToken.id === ownerTokenOnScene.id ? 'accent' : ''}`}
              onClick={() => {
                onSelectControlledAnimal(null);
                void OBR.player.select([ownerTokenOnScene.id]).catch(() => {});
              }}
            >
              {roster.characters[ownerTokenOnScene.state.charId]?.name ?? ownerTokenOnScene.name}
            </button>
          )}
          {ownedAnimalTokens.map((pet) => {
            const pName =
              pet.state.customName ?? roster.characters[pet.state.charId]?.name ?? pet.name;
            const ordered = Boolean(pet.state.animalOrder?.active);
            const shaken = Boolean(pet.state.animalOrderShaken);
            const isControlling = targetToken.id === pet.id;
            const canSwitch = isGm || ordered;
            const ordSummary = formatAnimalOrderSummary(
              pet.state.animalOrder,
              pet.state.animalCarriedDrop?.label,
              pet.state.animalOrderShaken
            );
            return (
              <button
                key={pet.id}
                type="button"
                aria-disabled={!canSwitch}
                className={`btn-xs ${
                  isControlling
                    ? 'accent'
                    : shaken && !ordered
                    ? 'danger'
                    : !canSwitch
                    ? 'is-disabled'
                    : ''
                }`}
                title={
                  ordered
                    ? `持续指令：${ordSummary}（点击切换操控）`
                    : shaken
                    ? `${pName} 刚遭受重伤受惊动摇，请由主人使用【特殊指令】重新收束`
                    : '尚未下达持续指令，请先由主人使用【普通指令】或【特殊指令】下令'
                }
                onClick={() => {
                  if (!canSwitch) return;
                  onSelectControlledAnimal(pet.id);
                  void OBR.player.select([pet.id]).catch(() => {});
                }}
              >
                {pName}
                {ordered ? '●' : shaken ? '!' : '○'}
              </button>
            );
          })}
        </div>
      )}

      <div className="bg3-tags">
        {profile?.kind === 'animal' && (
          <>
            <span
              className={`mini-tag ${
                targetToken.state.animalOrder?.active
                  ? 'ok-tag'
                  : targetToken.state.animalOrderShaken
                  ? 'red'
                  : ''
              }`}
              data-tip-title="动物伙伴指令状态"
              data-tip={
                targetToken.state.animalOrder?.active
                  ? `当前维持指令：${formatAnimalOrderSummary(
                      targetToken.state.animalOrder,
                      targetToken.state.animalCarriedDrop?.label,
                      targetToken.state.animalOrderShaken
                    )}。\n持续指令在每轮主人回合初自动维持并刷新行动槽，直至锁定目标倒下、脱离视野或主人切换指令。`
                  : targetToken.state.animalOrderShaken
                  ? '动物伙伴因遭受重伤处于受惊动摇，原持续指令已中断，需主人使用【特殊指令】通过驯兽检定重新安抚收束。'
                  : '当前无持续指令，请切回主人下达【普通指令】或【特殊指令】。'
              }
            >
              指令：
              {formatAnimalOrderSummary(
                targetToken.state.animalOrder,
                targetToken.state.animalCarriedDrop?.label,
                targetToken.state.animalOrderShaken
              )}
            </span>
            {targetToken.state.animalCourageUnlocked && (
              <span
                className="mini-tag ok-tag"
                data-tip-title="无畏怪谈"
                data-tip="本场战斗已通过主人的特殊指令克服对超自然怪谈与首领的本能畏惧，后续普通追击指令亦可直接扑咬超自然目标。"
              >
                无畏怪谈
              </span>
            )}
            {targetToken.state.animalCarriedDrop && (
              <span
                className="mini-tag warn"
                data-tip-title="口中叼着物品"
                data-tip={`当前叼着【${targetToken.state.animalCarriedDrop.label}】；叼物期间暂停撕咬攻击，跑回同伴身旁后可点自由动作【放下物品】交接。`}
              >
                叼着：{targetToken.state.animalCarriedDrop.label}
              </span>
            )}
          </>
        )}
        <span
          className="mini-tag"
          data-tip-title={
            limits.isIsolated
              ? HUD_TIPS.isolatedTag.title
              : formatTip(HUD_TIPS.alliesTag.title, { allies: nearbyAllies })
          }
          data-tip={
            limits.isIsolated
              ? HUD_TIPS.isolatedTag.body
              : formatTip(HUD_TIPS.alliesTag.body, { allies: nearbyAllies })
          }
        >
          {limits.isIsolated ? '孤立' : `邻接同伴 ${nearbyAllies}`}
        </span>
        {tempWeapons.length > 0 && (
          <span
            className="mini-tag"
            data-tip-title={`随手临时武器 (${tempWeapons.length})`}
            data-tip={tempWeapons
              .map(
                (tw) =>
                  `${tw.name} (${TEMP_WEAPON_CATEGORIES[tw.category].label}，耐久 ${tw.durability}/${tw.maxDurability}${tw.broken ? '，已破损' : ''})`
              )
              .join('\n')}
          >
            临时武器 {tempWeapons.length}
          </span>
        )}
        {activeFlankNotes.length > 0 && (
          <span
            className="mini-tag ok-tag"
            data-tip-title={HUD_TIPS.flankTag.title}
            data-tip={formatTip(HUD_TIPS.flankTag.body, {
              targets: activeFlankNotes.join('、'),
            })}
          >
            夹击 +1 奖励骰
          </span>
        )}
        {targetToken.state.carryingAlly && (
          <span
            className="mini-tag warn"
            data-tip-title={`正在${targetToken.state.carryingAlly.mode === 'carry' ? '抱起' : '拖行'}队友`}
            data-tip={`正在带着【${targetToken.state.carryingAlly.targetName}】随行：移速减半、闪避 +1 惩罚骰，使用自由动作「放下队友」可随时放下。`}
          >
            {targetToken.state.carryingAlly.mode === 'carry' ? '抱起' : '拖行'}:
            {targetToken.state.carryingAlly.targetName}
          </span>
        )}
        {targetToken.state.carriedByTokenId && (
          <span className="mini-tag ok-tag">被队友携行中</span>
        )}
        {targetToken.state.ambushReady && (
          <span
            className="mini-tag red"
            data-tip-title="偷袭就绪"
            data-tip="由潜行成功或隐匿现身触发：下一次近战/战技或 30 尺内远程首击令目标陷入【措手不及】（禁闪避与反击，命中无额外奖励骰），攻击结算后自动显形。"
          >
            偷袭就绪
          </span>
        )}
        {targetToken.state.defensiveStance === 'total_defense' && (
          <span
            className="mini-tag ok-tag"
            data-tip-title="全防御姿态"
            data-tip="持续至你下回合开始：闪避对抗与范围闪避 +1 奖励骰，额外反应惩罚骰减 1 级（第 1 次免除惩罚骰，第 2 次起仅 +1 惩罚骰）；期间禁止反击与发动借机攻击。"
          >
            全防御
          </span>
        )}
        {targetToken.state.defensiveStance === 'fighting_defensively' && (
          <span
            className="mini-tag ok-tag"
            data-tip-title="防御式战斗姿态"
            data-tip="持续至你下回合开始：本轮主动攻击 +1 惩罚骰，闪避对抗与范围闪避 +1 奖励骰（可正常反击与借机）。"
          >
            防御式战斗
          </span>
        )}
        {targetToken.state.nextAttackBuff && (
          <span
            className="mini-tag red"
            data-tip-title={`【${targetToken.state.nextAttackBuff.label}】强化已激活`}
            data-tip={`下一次攻击自动计入 +${targetToken.state.nextAttackBuff.bonusDice} 奖励骰，命中伤害额外 +${targetToken.state.nextAttackBuff.extraDamage}（结算后消耗）。`}
          >
            {targetToken.state.nextAttackBuff.label}(+{targetToken.state.nextAttackBuff.bonusDice} 奖励骰 / +
            {targetToken.state.nextAttackBuff.extraDamage} 伤害)
          </span>
        )}
        {targetToken.state.seizedLivingProp && (
          <span
            className="mini-tag warn"
            data-tip-title={`强行夺械：${targetToken.state.seizedLivingProp.propName}`}
            data-tip={`已作为临时武器握持在手（攻击报幕员全额伤）；每到你回合初自动与该道具过 STR 对抗（当前第 ${targetToken.state.seizedLivingProp.roundsHeld}/${targetToken.state.seizedLivingProp.maxRounds} 轮，落败或满轮自动脱手）。`}
          >
            夺械:{targetToken.state.seizedLivingProp.propName}(
            {targetToken.state.seizedLivingProp.roundsHeld}/
            {targetToken.state.seizedLivingProp.maxRounds})
          </span>
        )}
        {targetToken.state.redCircle.active && (
          <span
            className="mini-tag red"
            data-tip-title={redCircleTip.title}
            data-tip={redCircleTip.body}
          >
            {targetToken.state.turn.flatFooted.redCircleLocked ? '仇恨锁定：措手不及' : '仇恨锁定'}
          </span>
        )}
        {targetToken.state.inDifficultTerrain && (
          <span
            className="mini-tag warn"
            data-tip-title="处于困难地形"
            data-tip="由地图地形自动判定：移动力减半，且禁用 5 尺快步、冲锋与奔跑（飞行或【翻越跑酷】可豁免）。"
          >
            困难地形
          </span>
        )}
        {targetToken.state.onHighGround && (
          <span
            className="mini-tag ok-tag"
            data-tip-title="占据高台优势"
            data-tip="由地图高台自动判定：攻击低处目标获得 +1 奖励骰，且无视低矮墙体与生物软掩蔽。"
          >
            高台
          </span>
        )}
        {targetToken.state.statuses.slice(0, 3).map((s) => {
          const tip = getStatusTooltip(s.id, STATUS_LABELS[s.id]);
          return (
            <span
              key={s.id}
              className="mini-tag warn"
              data-tip-title={tip.title}
              data-tip={tip.body}
            >
              {STATUS_LABELS[s.id]}
            </span>
          );
        })}
      </div>
    </div>
  );
}
