import OBR from '@owlbear-rodeo/sdk';
import { recordAggroEvent } from '../../obr/aggroTracker';
import { openExtensionModal } from '../../obr/background';
import { broadcastLog } from '../../obr/broadcast';
import { emitCrossIframeEvent } from '../../obr/crossIframeBridge';
import { updateCharacterInRoomRoster } from '../../obr/inventorySync';
import { syncOwnerLightOverlays } from '../../obr/lightOverlayRenderer';
import { patchSceneCombat } from '../../obr/storage';
import { applyLightCostToTurn, planLightActivation } from '../../rules/equipmentRules';
import {
  equipItemToHand,
  formatHandsSummary,
  getEffectiveHands,
} from '../../rules/handEquipment';
import { formatLightSpecShort } from '../../rules/inventoryRules';
import {
  formatMonsterWeaponBadge,
  inferMonsterAbilitySpec,
} from '../../rules/monsterAbilities';
import { getActionTooltip, HUD_TIPS } from '../../rules/ruleDescriptions';
import { playSfx } from '../../rules/sfxEngine';
import type { TrackedToken } from '../../store/useExtensionStore';
import type {
  ComputedActionMeta,
  TurnDerivedLimits,
} from '../../types/actionStateMachine';
import type {
  CharacterProfile,
  SceneCombatMetadata,
  TokenCombatMetadata,
  WeaponProfile,
} from '../../types/metadata';
import {
  ACTION_DEF_MAP,
  isFirearmWeapon,
  type HotbarTab,
  type InlineConfirmState,
} from './bottomBarTypes';

interface ActionHotbarGridProps {
  targetToken: TrackedToken;
  profile: CharacterProfile | undefined;
  displayName: string;
  roundPrefix: string;
  combat: SceneCombatMetadata;
  gridDpi: number;
  isGm: boolean;
  isMonsterActor: boolean;
  canUseRedCircle: boolean;
  isOffTurnPlMode: boolean;
  activeTurnName: string;
  hotbarTab: HotbarTab;
  busy: boolean;
  attackTargetId: string;
  limits: TurnDerivedLimits | undefined;
  computedActions: ComputedActionMeta[];
  visibleActions: ComputedActionMeta[];
  monsterSignatureWeapons: WeaponProfile[];
  monsterStdActionMeta: ComputedActionMeta | undefined;
  monsterChargeActionMeta: ComputedActionMeta | undefined;
  beginBusy: () => boolean;
  endBusy: () => void;
  onChangeHotbarTab: (tab: HotbarTab) => void;
  onSetConfirmState: (next: InlineConfirmState) => void;
  onStartShotgunCone: (weapon: WeaponProfile, action?: ComputedActionMeta) => Promise<void>;
  onActionClick: (action: ComputedActionMeta) => Promise<void>;
  onCommitTokenUpdate: (
    nextState: TokenCombatMetadata,
    logTitle?: string,
    logDetail?: string,
    logKind?: 'turn' | 'damage' | 'stress' | 'status' | 'roll'
  ) => Promise<void>;
}

export function ActionHotbarGrid({
  targetToken,
  profile,
  displayName,
  roundPrefix,
  combat,
  gridDpi,
  isGm,
  isMonsterActor,
  canUseRedCircle,
  isOffTurnPlMode,
  activeTurnName,
  hotbarTab,
  busy,
  attackTargetId,
  limits,
  computedActions,
  visibleActions,
  monsterSignatureWeapons,
  monsterStdActionMeta,
  monsterChargeActionMeta,
  beginBusy,
  endBusy,
  onChangeHotbarTab,
  onSetConfirmState,
  onStartShotgunCone,
  onActionClick,
  onCommitTokenUpdate,
}: ActionHotbarGridProps) {
  return (
    <>
      <div className="hotbar-tabs">
        {(
          [
            ['common', '常用'],
            ['standard', '标准'],
            ['move', '移动'],
            ['full_round', '整轮'],
            ['reaction', '反应'],
            ['free', '自由'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`btn-xs ${hotbarTab === k ? 'accent' : ''}`}
            data-tip-title={HUD_TIPS.hotbarTabs[k].title}
            data-tip={HUD_TIPS.hotbarTabs[k].body}
            onClick={() => onChangeHotbarTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="hotbar-grid">
        {isMonsterActor &&
          (hotbarTab === 'common' || hotbarTab === 'standard' || hotbarTab === 'full_round') &&
          monsterSignatureWeapons.map((w) => {
            const ws = targetToken.state.weaponStates[w.id];
            const ammo = typeof ws?.ammo === 'number' ? ws.ammo : w.maxAmmo;
            const noAmmo = typeof ammo === 'number' && ammo <= 0;
            const isJammed = Boolean(ws?.jammed);
            const isCone = w.category === 'shotgun';
            const isGun = isFirearmWeapon(w);
            const wSpec = inferMonsterAbilitySpec(w, profile);
            const isChargeAbility = Boolean(wSpec?.isChargeAttack);
            if (hotbarTab === 'standard' && isChargeAbility) return null;
            if (hotbarTab === 'full_round' && !isChargeAbility) return null;
            const isSpecialAbilityModal = Boolean(
              wSpec &&
                (wSpec.kind === 'pow_stress_wave' ||
                  wSpec.kind === 'awaken_props' ||
                  wSpec.kind === 'overload_buff' ||
                  wSpec.kind === 'self_status')
            );
            const boundActionMeta = isChargeAbility
              ? monsterChargeActionMeta
              : monsterStdActionMeta;
            const actionOpen = Boolean(boundActionMeta?.enabled);
            const isDisabled = !actionOpen || busy || (isGun && (noAmmo || isJammed));
            const badgeTxt = formatMonsterWeaponBadge(w, wSpec, ammo);
            const tipBody =
              isSpecialAbilityModal && wSpec?.summary
                ? `怪物特殊招式（自动结算窗）：${wSpec.summary}`
                : isCone
                ? `怪物专属锥形攻击（${w.damage}）：消耗 1 标准动作，点击后在地图绘制 15 尺扇形触发范围闪避。`
                : isChargeAbility && wSpec?.summary
                ? `怪物专属整轮冲锋（${w.damage}，至多 2×全速直线冲锋）：${wSpec.summary}`
                : wSpec?.summary
                ? `怪物专属招式（${w.damage}，触及 ${w.baseRangeGrids || 1} 格）：${wSpec.summary}`
                : `怪物专属招式（${w.damage}，触及 ${w.baseRangeGrids || 1} 格）：消耗 1 标准动作，可发起单体对抗或范围闪避 AOE。`;
            return (
              <button
                key={`m_wpn_${w.id}`}
                type="button"
                aria-disabled={isDisabled}
                className={`act-btn ${isChargeAbility ? 'slot-full_round' : 'slot-standard'} ${isDisabled ? 'is-disabled' : ''}`}
                style={
                  !isDisabled
                    ? {
                        borderColor: isSpecialAbilityModal
                          ? '#7e22ce'
                          : isChargeAbility
                          ? '#b45309'
                          : '#800000',
                      }
                    : undefined
                }
                data-tip-title={`怪物招式：${w.name}`}
                data-tip-badge={isChargeAbility ? '整轮动作' : '标准动作'}
                data-tip-slot={isChargeAbility ? 'full_round' : 'standard'}
                data-tip={tipBody}
                data-tip-warn={
                  isDisabled
                    ? noAmmo
                      ? '充能或弹药已耗尽，请先换弹或重置'
                      : isJammed
                      ? '机构故障，请先排障'
                      : boundActionMeta?.disabledReason ??
                        (isChargeAbility ? '整轮冲锋动作不可用' : '标准动作不可用')
                    : undefined
                }
                onClick={() => {
                  if (isDisabled || !boundActionMeta) {
                    void playSfx('ui_error');
                    return;
                  }
                  void playSfx('ui_click');
                  if (isSpecialAbilityModal) {
                    const evId = `mab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                    onSetConfirmState(null);
                    void OBR.player
                      .getId()
                      .catch(() => '')
                      .then((senderId) =>
                        emitCrossIframeEvent({
                          type: 'OPEN_MONSTER_ABILITY_MODAL',
                          eventId: evId,
                          casterId: targetToken.id,
                          weaponId: w.id,
                          targetId: attackTargetId || '',
                          senderId,
                        }).catch(() => {})
                      );
                    void openExtensionModal('monster_ability', {
                      casterId: targetToken.id,
                      weaponId: w.id,
                      targetId: attackTargetId || '',
                      eventId: evId,
                    });
                  } else if (isCone) {
                    void onStartShotgunCone(w);
                  } else if (isGun) {
                    const rAct =
                      computedActions.find((a) => a.id === 'ranged_shot') ?? boundActionMeta;
                    onSetConfirmState({ type: 'ranged_weapon_pick', action: rAct });
                  } else {
                    onSetConfirmState({
                      type: 'monster_weapon_pick',
                      weapon: w,
                      action: boundActionMeta,
                    });
                  }
                }}
              >
                <span className="act-label">{w.name}</span>
                <span className="surplus-dot">{badgeTxt}</span>
              </button>
            );
          })}

        {canUseRedCircle &&
          (hotbarTab === 'common' || hotbarTab === 'standard' || hotbarTab === 'free') && (
            <button
              key="m_red_circle"
              type="button"
              aria-disabled={busy}
              className={`act-btn slot-reaction ${busy ? 'is-disabled' : ''}`}
              style={!busy ? { borderColor: '#990000' } : undefined}
              data-tip-title="仇恨锁定"
              data-tip-badge="怪物机制"
              data-tip-slot="reaction"
              data-tip-flavor="将充满敌意的注视牢牢钉在目标身上。"
              data-tip="向指定调查员施加或解除仇恨锁定，并立即弹出意志现实检定与压力结算。"
              onClick={() => {
                if (busy) return;
                void playSfx('ui_click');
                onSetConfirmState({ type: 'monster_red_circle_pick' });
              }}
            >
              <span className="act-label">仇恨锁定</span>
              <span className="aoo-dot">锁定</span>
            </button>
          )}

        {canUseRedCircle &&
          isGm &&
          (hotbarTab === 'common' || hotbarTab === 'standard' || hotbarTab === 'free') && (
            <button
              key="m_aggro_check"
              type="button"
              aria-disabled={busy}
              className={`act-btn slot-free ${busy ? 'is-disabled' : ''}`}
              style={!busy ? { borderColor: '#7c2d12' } : undefined}
              data-tip-title="仇恨研判"
              data-tip-badge="怪物机制"
              data-tip-slot="free"
              data-tip-flavor="审视场上最刺眼的威胁，决定下一个目标。"
              data-tip="打开仇恨研判窗口，查看各目标的伤害、声光与站位，决定维持或切换仇恨锁定目标。"
              onClick={() => {
                if (busy) return;
                void playSfx('ui_click');
                void (async () => {
                  await patchSceneCombat((latestCombat) => {
                    const baseCombat =
                      latestCombat.entries.length > 0 || latestCombat.active
                        ? latestCombat
                        : combat;
                    const sinceTs =
                      baseCombat.aggroCheckSetup?.monsterTokenId === targetToken.id
                        ? baseCombat.aggroCheckSetup.sinceTs
                        : baseCombat.aggroCursorByMonster?.[targetToken.id] ?? 0;
                    return {
                      ...baseCombat,
                      aggroCheckSetup: {
                        active: true,
                        monsterTokenId: targetToken.id,
                        monsterCharId: targetToken.state.charId,
                        monsterName: displayName,
                        round: baseCombat.round,
                        sinceTs,
                      },
                    };
                  });
                  try {
                    const myId = await OBR.player.getId();
                    await emitCrossIframeEvent({
                      type: 'OPEN_AGGRO_MODAL',
                      eventId: `agg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      monsterTokenId: targetToken.id,
                      senderId: myId,
                    });
                  } catch {
                    // ignore
                  }
                  await openExtensionModal('aggro_check', {
                    monsterTokenId: targetToken.id,
                  });
                })();
              }}
            >
              <span className="act-label">仇恨研判</span>
              <span className="surplus-dot">研判</span>
            </button>
          )}

        {!isMonsterActor &&
          profile?.kind !== 'animal' &&
          profile &&
          (hotbarTab === 'common' ||
            hotbarTab === 'free' ||
            hotbarTab === 'move' ||
            hotbarTab === 'standard') &&
          (() => {
            const invList = profile.inventory ?? [];
            const litCount = invList.filter((x) => x.lightSpec?.lit).length;
            return (
              <button
                key="pc_inventory_modal"
                type="button"
                className="act-btn slot-free"
                style={litCount > 0 ? { borderColor: '#b45309' } : undefined}
                data-tip-title="随身物品栏"
                data-tip-badge="自由动作"
                data-tip-slot="free"
                data-tip-flavor="翻看身上的装备、光源与备弹，或与同伴交接物品。"
                data-tip="查看随身与背包道具、开关光源、管理枪械备弹、向同伴递交或抛递物品、扔到脚下及拾取附近掉落物。"
                data-tip-meta="支持跨回合操作"
                onClick={() => {
                  void playSfx('ui_click');
                  void openExtensionModal('inventory', { tokenId: targetToken.id });
                }}
              >
                <span className="act-label">物品栏</span>
                <span className="surplus-dot">
                  {litCount > 0 ? `亮灯${litCount}` : `${invList.length}件`}
                </span>
              </button>
            );
          })()}

        {!isMonsterActor &&
          profile &&
          (hotbarTab === 'common' || hotbarTab === 'free') &&
          (() => {
            const lightItems = (profile.inventory ?? []).filter((x) => Boolean(x.lightSpec));
            if (lightItems.length === 0) return null;
            const primary = lightItems.find((x) => x.lightSpec?.lit) ?? lightItems[0];
            const isLitNow = Boolean(primary.lightSpec?.lit);
            return (
              <button
                key="pc_quick_light_toggle"
                type="button"
                aria-disabled={busy}
                className={`act-btn slot-free ${busy ? 'is-disabled' : ''}`}
                style={isLitNow ? { borderColor: '#d97706', background: '#fffbeb' } : undefined}
                data-tip-title={`光源开关：${primary.name}`}
                data-tip-badge="自由动作"
                data-tip-slot="free"
                data-tip-flavor={
                  isLitNow ? '熄灭手边光源，隐入暗处。' : '点亮光源，驱散周围黑暗。'
                }
                data-tip={`一键${isLitNow ? '关闭' : '点亮'}【${primary.name}】（${formatLightSpecShort(primary.lightSpec)}），自动同步地图光圈与隐蔽失手率。`}
                data-tip-meta="支持跨回合操作"
                onClick={() => {
                  if (busy) return;
                  void playSfx('ui_click');
                  void (async () => {
                    if (!beginBusy()) return;
                    try {
                      const nextLit = !isLitNow;
                      let nextStatePatch: TokenCombatMetadata | null = null;
                      let autoWearHead = false;
                      let costText = '自由动作';
                      if (nextLit) {
                        const plan = planLightActivation({
                          item: primary,
                          profile,
                          state: targetToken.state,
                          combatActive: combat.active,
                          isOffTurn: isOffTurnPlMode,
                          isGm,
                          limits,
                        });
                        if (!plan.allowed) {
                          await broadcastLog(
                            'system',
                            `${displayName} 无法开启【${primary.name}】`,
                            plan.reason ?? '双手已满或本轮行动槽不足'
                          );
                          return;
                        }
                        autoWearHead = Boolean(plan.autoWearHead);
                        if (plan.costKind === 'move') costText = '移动动作掏出并点亮';
                        else if (plan.costKind === 'half_move_surplus') {
                          costText = '半速留余顺带掏出并点亮';
                        } else if (plan.costKind === 'paris_move') {
                          costText = '去巴黎额外移动掏出并点亮';
                        }

                        if (plan.targetHand || plan.costKind !== 'free') {
                          const curHands = getEffectiveHands(targetToken.state, profile);
                          const nextHands = plan.targetHand
                            ? equipItemToHand(curHands, primary.id, false, plan.targetHand)
                            : curHands;
                          nextStatePatch = {
                            ...targetToken.state,
                            equippedHands: { ...nextHands, initialized: true },
                            turn: applyLightCostToTurn(
                              targetToken.state.turn,
                              plan.costKind,
                              primary.name,
                              curHands
                            ),
                          };
                        }
                      }

                      const updated = await updateCharacterInRoomRoster(profile.id, (prev) => ({
                        ...prev,
                        ...(autoWearHead
                          ? {
                              equippedGear: {
                                head: primary.id,
                                torso: prev.equippedGear?.torso ?? null,
                              },
                            }
                          : {}),
                        inventory: (prev.inventory ?? []).map((x) =>
                          x.id === primary.id && x.lightSpec
                            ? { ...x, lightSpec: { ...x.lightSpec, lit: nextLit } }
                            : x
                        ),
                      }));
                      if (nextStatePatch) {
                        await onCommitTokenUpdate(
                          nextStatePatch,
                          `${roundPrefix}${displayName} ${nextLit ? '点亮' : '关闭'}【${primary.name}】（${costText}）`,
                          `照明范围：${formatLightSpecShort(primary.lightSpec)}，当前持械：${formatHandsSummary(nextStatePatch, updated ?? profile)}`,
                          'turn'
                        );
                      } else {
                        await broadcastLog(
                          'system',
                          `${displayName} ${nextLit ? '点亮' : '关闭'}【${primary.name}】（${costText}）`,
                          nextLit
                            ? `照明范围：${formatLightSpecShort(primary.lightSpec)}`
                            : '已熄灭该光源'
                        );
                      }
                      if (updated) {
                        await syncOwnerLightOverlays({
                          ownerItemId: targetToken.id,
                          ownerPos: targetToken.position,
                          ownerRotation: targetToken.rotation ?? 0,
                          dpi: gridDpi || 150,
                          litItems: (updated.inventory ?? []).filter((x) =>
                            Boolean(x.lightSpec?.lit)
                          ),
                        });
                      }
                      if (nextLit && combat.active && targetToken.state.faction === 'pc') {
                        void recordAggroEvent({
                          actorTokenId: targetToken.id,
                          actorName: displayName,
                          kind: 'sound_light',
                          amount: primary.lightSpec?.isStrongLight ? 2 : 1,
                          summary: `开启光源【${primary.name}】`,
                        });
                      }
                    } finally {
                      endBusy();
                    }
                  })();
                }}
              >
                <span className="act-label">{isLitNow ? '关灯' : '开灯'}</span>
                <span className="surplus-dot">{primary.name.slice(0, 4)}</span>
              </button>
            );
          })()}

        {visibleActions.map((act) => {
          const def = ACTION_DEF_MAP.get(act.id);
          if (!def) return null;
          const offTurnBlocked = Boolean(
            isOffTurnPlMode && combat.active && act.slot !== 'reaction' && !def.allowOffTurn
          );
          const isDisabled = !act.enabled || busy || offTurnBlocked;
          const tip = getActionTooltip({
            id: act.id,
            label: def.label,
            shortLabel: def.shortLabel,
            slot: act.slot,
            provokesAoO: act.provokesAoO,
            canUseHalfMoveBonus: act.canUseHalfMoveBonus,
            triggersDyingRuptureWarning: act.triggersDyingRuptureWarning,
            disabledReason: offTurnBlocked
              ? `当前为【${activeTurnName}】的回合，跨回合仅限自由动作（说话/卧倒/孤注一掷）、反应动作与物品栏`
              : act.enabled
              ? undefined
              : act.disabledReason ?? '本回合动作已用完或状态受限',
          });
          return (
            <button
              key={act.id}
              type="button"
              aria-disabled={isDisabled}
              className={`act-btn slot-${act.slot} ${isDisabled ? 'is-disabled' : ''} ${act.triggersDyingRuptureWarning ? 'rupture-warn' : ''}`}
              data-tip-title={tip.title}
              data-tip-badge={tip.badge}
              data-tip-slot={tip.slot}
              data-tip-flavor={tip.flavor}
              data-tip={tip.body}
              data-tip-meta={tip.meta}
              data-tip-warn={tip.warn}
              onClick={() => {
                if (isDisabled) {
                  void playSfx('ui_error');
                } else {
                  const hasOwnDirectSfx =
                    act.id === 'reload_weapon' ||
                    act.id === 'unjam_weapon' ||
                    act.id === 'quick_reload_free' ||
                    act.id === 'open_close_door' ||
                    act.id === 'pickup_item' ||
                    act.id === 'animal_drop_item' ||
                    act.id === 'first_aid' ||
                    act.id === 'psychoanalysis' ||
                    act.id === 'self_breathe_pow' ||
                    act.id === 'hunt_breathe_move' ||
                    act.id === 'comic_relief_act' ||
                    act.id === 'suppressive_fire_act' ||
                    act.id === 'total_defense' ||
                    act.id === 'spot_hidden_act' ||
                    act.id === 'listen_act' ||
                    act.id === 'battlefield_recon_move' ||
                    act.id === 'weakness_analyze' ||
                    act.id === 'play_dead_free' ||
                    act.id === 'desperate_gamble_free' ||
                    act.id === 'self_harm_free' ||
                    act.id === 'fly_toggle_act' ||
                    act.id === 'clear_dirty_trick' ||
                    act.id === 'animal_basic_cmd' ||
                    act.id === 'animal_special_cmd' ||
                    act.id === 'move_distance' ||
                    act.id === 'jump_act' ||
                    act.id === 'secondary_move' ||
                    act.id === 'run' ||
                    act.id === 'five_foot_step' ||
                    act.id === 'stand_up_prone' ||
                    act.id === 'drop_prone';
                  if (!hasOwnDirectSfx) {
                    void playSfx('ui_click');
                  }
                  void onActionClick(act);
                }
              }}
            >
              <span className="act-label">
                {act.id === 'free_speak' && profile?.kind === 'animal'
                  ? '吠叫'
                  : act.id === 'pickup_item' && profile?.kind === 'animal'
                  ? '叼起'
                  : act.id === 'fly_toggle_act'
                  ? targetToken.state.flying ||
                    (targetToken.state.extraBadges ?? []).includes('flying')
                    ? '降落'
                    : '飞行'
                  : def.shortLabel}
              </span>
              {act.provokesAoO && <span className="aoo-dot">借机</span>}
              {act.canUseHalfMoveBonus && targetToken.state.turn.moveUsed && (
                <span className="surplus-dot">留余</span>
              )}
              {act.triggersDyingRuptureWarning && <span className="rupture-dot">崩裂</span>}
            </button>
          );
        })}
      </div>
    </>
  );
}
