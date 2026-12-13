import type { TargetActionReachResult } from '../../geometry/floorDistance';
import {
  computeSpecialAnimalOrderDiceModifiers,
  DOG_WHISTLE_GEAR_RANGE_GRIDS,
  formatAnimalOrderSummary,
  hasDogWhistleItem,
  isSupernaturalEntity,
  LOUD_WHISTLE_ORDER_RANGE_GRIDS,
  requiresSpecialRegroupForBasicCommand,
  type BasicAnimalSubOrder,
  type SpecialAnimalSubOrder,
} from '../../rules/animalCommandRules';
import type {
  TrackedDestructible,
  TrackedDroppedWeapon,
  TrackedToken,
} from '../../store/useExtensionStore';
import type { ComputedActionMeta } from '../../types/actionStateMachine';
import type { CharacterProfile, RoomRosterMetadata } from '../../types/metadata';
import type { InlineConfirmState } from './bottomBarTypes';

interface AnimalCommandPanelProps {
  targetToken: TrackedToken;
  profile: CharacterProfile | undefined;
  displayName: string;
  action: ComputedActionMeta;
  mode: 'basic' | 'special';
  computedActions: ComputedActionMeta[];
  ownedAnimalTokens: TrackedToken[];
  sceneTokens: Record<string, TrackedToken>;
  attackableTargets: TrackedToken[];
  supportableTargets: TrackedToken[];
  activeDestructibles: TrackedDestructible[];
  sceneDroppedWeapons: Record<string, TrackedDroppedWeapon>;
  roster: RoomRosterMetadata;
  gridDpi: number;
  petReach: Record<string, TargetActionReachResult>;
  busy: boolean;
  animalCmdTargetId: string;
  animalBasicSub: BasicAnimalSubOrder;
  animalSpecialSub: SpecialAnimalSubOrder;
  animalOrderFocusId: string;
  animalManeuverFocus: 'trip' | 'grapple';
  animalUseWhistle: boolean;
  animalExtraBonus: number;
  animalExtraPenalty: number;
  onChangeTargetId: (id: string) => void;
  onChangeBasicSub: (sub: BasicAnimalSubOrder) => void;
  onChangeSpecialSub: (sub: SpecialAnimalSubOrder) => void;
  onChangeOrderFocusId: (id: string) => void;
  onChangeManeuverFocus: (focus: 'trip' | 'grapple') => void;
  onChangeUseWhistle: (next: boolean) => void;
  onChangeExtraMods: (bonus: number, penalty: number) => void;
  onSetConfirmState: (next: InlineConfirmState) => void;
  sanitizeDestructibleLabel: (raw: string) => string;
  onIssueAnimalOrder: (params: {
    action: ComputedActionMeta;
    petId: string;
    mode: 'basic' | 'special' | 'cancel';
    basicKind?: BasicAnimalSubOrder;
    specialKind?: SpecialAnimalSubOrder;
    focusId?: string;
    maneuverFocus?: 'trip' | 'grapple';
    useWhistle?: boolean;
  }) => Promise<void>;
}

export function AnimalCommandPanel({
  targetToken,
  profile,
  displayName,
  action,
  mode,
  computedActions,
  ownedAnimalTokens,
  sceneTokens,
  attackableTargets,
  supportableTargets,
  activeDestructibles,
  sceneDroppedWeapons,
  roster,
  gridDpi,
  petReach,
  busy,
  animalCmdTargetId,
  animalBasicSub,
  animalSpecialSub,
  animalOrderFocusId,
  animalManeuverFocus,
  animalUseWhistle,
  animalExtraBonus,
  animalExtraPenalty,
  onChangeTargetId,
  onChangeBasicSub,
  onChangeSpecialSub,
  onChangeOrderFocusId,
  onChangeManeuverFocus,
  onChangeUseWhistle,
  onChangeExtraMods,
  onSetConfirmState,
  sanitizeDestructibleLabel,
  onIssueAnimalOrder,
}: AnimalCommandPanelProps) {
  const ownerHasWhistle = hasDogWhistleItem(profile);
  const pid = animalCmdTargetId;
  const selectedPet = pid ? sceneTokens[pid] : undefined;
  const petReachInfo = pid ? petReach[pid] : undefined;
  const canReachPet = Boolean(pid && petReachInfo?.reachable && !busy);
  const regroupGate = requiresSpecialRegroupForBasicCommand({
    ownerState: targetToken.state,
    petState: selectedPet?.state,
  });
  const specialActionCandidate = computedActions.find(
    (a) => a.id === 'animal_special_cmd' && a.enabled
  );
  const diceMods = computeSpecialAnimalOrderDiceModifiers({
    ownerProfile: profile,
    ownerState: targetToken.state,
    useWhistle: animalUseWhistle,
    extraBonus: animalExtraBonus,
    extraPenalty: animalExtraPenalty,
  });

  // 计算各子模式的目标候选与合法性
  const visibleEnemies = attackableTargets.filter(
    (t) => t.state.hp > 0 && !t.state.hiddenFromPlayers
  );
  const normalAttackValid = (enemyTok: (typeof visibleEnemies)[number]) => {
    const ep = roster.characters[enemyTok.state.charId];
    if (
      !selectedPet?.state.animalCourageUnlocked &&
      isSupernaturalEntity(ep, enemyTok.state)
    ) {
      return {
        ok: false,
        tag: ' [超自然实体：首次扑咬需特殊指令]',
      };
    }
    return { ok: true, tag: '' };
  };
  const guardCandidates = [
    targetToken,
    ...supportableTargets.filter(
      (t) => t.id !== targetToken.id && (t.state.hp > 0 || !t.state.extraBadges?.includes('dead'))
    ),
  ];
  const dropList = Object.values(sceneDroppedWeapons);

  // 解析当前子指令是否具备有效目标（追击与战技默认支持空字符串 = 自由手动追击，不随单怪死亡解除）
  let effectiveFocusId = animalOrderFocusId;
  let focusReady = true;
  if (mode === 'basic') {
    if (animalBasicSub === 'attack') {
      if (effectiveFocusId) {
        const curMatch = visibleEnemies.find(
          (e) => e.id === effectiveFocusId && normalAttackValid(e).ok
        );
        effectiveFocusId = curMatch?.id ?? '';
      }
      focusReady = true;
    } else if (animalBasicSub === 'guard') {
      const curMatch = guardCandidates.find((g) => g.id === effectiveFocusId);
      effectiveFocusId = (curMatch ?? targetToken).id;
      focusReady = true;
    }
  } else {
    if (
      animalSpecialSub === 'special_mythos' ||
      animalSpecialSub === 'special_maneuver'
    ) {
      if (effectiveFocusId) {
        const curMatch = visibleEnemies.find((e) => e.id === effectiveFocusId);
        effectiveFocusId = curMatch?.id ?? '';
      }
      focusReady = true;
    } else if (animalSpecialSub === 'special_smash_prop') {
      const curMatch = activeDestructibles.find((d) => d.id === effectiveFocusId);
      const chosen = curMatch ?? activeDestructibles[0];
      effectiveFocusId = chosen?.id ?? '';
      focusReady = Boolean(chosen);
    } else if (animalSpecialSub === 'special_fetch') {
      if (effectiveFocusId && !sceneDroppedWeapons[effectiveFocusId]) {
        effectiveFocusId = dropList[0]?.id ?? '';
      }
      focusReady = true;
    }
  }

  const canSubmitBasic = canReachPet && !regroupGate.blocked && focusReady;
  const canSubmitSpecial = canReachPet && focusReady;

  return (
    <div className="stack-sm">
      <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="form-row" style={{ flexWrap: 'wrap' }}>
          <label>宠物</label>
          {ownedAnimalTokens.length === 0 ? (
            <span className="muted">场景中暂无归属您的动物伙伴（请在「档案」绑定归属主人）</span>
          ) : (
            <select
              value={animalCmdTargetId}
              onChange={(e) => onChangeTargetId(e.target.value)}
              style={{ maxWidth: 215 }}
            >
              {!ownedAnimalTokens.some((pet) => petReach[pet.id]?.reachable) && (
                <option value="" disabled>
                  （传令范围内无可选宠物{!animalUseWhistle ? '，可勾选吹哨隔障传令' : ''}）
                </option>
              )}
              {ownedAnimalTokens.map((pet) => {
                const reach = petReach[pet.id];
                const pName =
                  pet.state.customName ?? roster.characters[pet.state.charId]?.name ?? pet.name;
                const curSummary = formatAnimalOrderSummary(
                  pet.state.animalOrder,
                  pet.state.animalCarriedDrop?.label,
                  pet.state.animalOrderShaken
                );
                return (
                  <option key={pet.id} value={pet.id} disabled={!reach?.reachable}>
                    {pName} (HP {pet.state.hp}/{pet.state.maxHp}) [{curSummary}]
                    {reach?.tagText ?? ''}
                  </option>
                );
              })}
            </select>
          )}
          {ownedAnimalTokens.length > 0 && (
            <label
              className="feat-check"
              title={
                ownerHasWhistle
                  ? `随身持有【狗哨】：传令范围扩至 ${DOG_WHISTLE_GEAR_RANGE_GRIDS} 格且穿透墙体与跨楼层阻隔，特殊指令驯兽检定额外 +1 奖励骰；代价是制造高频声源仇恨${targetToken.state.ambushReady ? '并解除潜行' : ''}`
                  : `未携带专用【狗哨】道具，改为高声呼哨：传令范围 ${LOUD_WHISTLE_ORDER_RANGE_GRIDS} 格且可穿透隔墙与跨楼层阻隔，制造声源仇恨（在物品栏添加【狗哨】可扩至 ${DOG_WHISTLE_GEAR_RANGE_GRIDS} 格且特殊指令额外 +1 奖励骰）`
              }
            >
              <input
                type="checkbox"
                checked={animalUseWhistle}
                onChange={(e) => onChangeUseWhistle(e.target.checked)}
              />
              <span>
                {ownerHasWhistle
                  ? `吹响狗哨 (${DOG_WHISTLE_GEAR_RANGE_GRIDS}格隔障，特殊指令+1奖励骰)`
                  : `高声呼哨 (${LOUD_WHISTLE_ORDER_RANGE_GRIDS}格隔障传令)`}
              </span>
            </label>
          )}
        </div>
        <div className="form-row">
          {selectedPet?.state.animalOrder?.active && (
            <button
              type="button"
              disabled={!canReachPet}
              className={`btn-xs ${!canReachPet ? 'is-disabled' : ''}`}
              title="解除当前持续指令，让动物伙伴转入原地待命"
              onClick={() =>
                void onIssueAnimalOrder({
                  action,
                  petId: pid,
                  mode: 'cancel',
                })
              }
            >
              停止指令
            </button>
          )}
          <button type="button" className="btn-xs" onClick={() => onSetConfirmState(null)}>
            返回
          </button>
        </div>
      </div>

      {ownedAnimalTokens.length > 0 && mode === 'basic' && regroupGate.blocked && (
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <span style={{ color: '#991b1b', fontSize: 11, fontWeight: 700 }}>
            {regroupGate.reason}
          </span>
          {specialActionCandidate && (
            <button
              type="button"
              className="btn-xs danger"
              onClick={() => {
                onChangeSpecialSub('special_regroup');
                onChangeOrderFocusId(targetToken.id);
                onSetConfirmState({
                  type: 'animal_cmd_pick',
                  action: specialActionCandidate,
                  mode: 'special',
                });
              }}
            >
              切换至【特殊指令】
            </button>
          )}
        </div>
      )}

      {ownedAnimalTokens.length > 0 && mode === 'basic' && (
        <>
          <div className="pill-row">
            <button
              type="button"
              className={`btn-xs ${animalBasicSub === 'attack' ? 'accent' : ''}`}
              onClick={() => {
                onChangeBasicSub('attack');
                onChangeOrderFocusId('');
              }}
            >
              1. 追击扑咬
            </button>
            <button
              type="button"
              className={`btn-xs ${animalBasicSub === 'guard' ? 'accent' : ''}`}
              onClick={() => {
                onChangeBasicSub('guard');
                onChangeOrderFocusId(targetToken.id);
              }}
            >
              2. 警戒护卫
            </button>
            <button
              type="button"
              className={`btn-xs ${animalBasicSub === 'recall' ? 'accent' : ''}`}
              onClick={() => {
                onChangeBasicSub('recall');
                onChangeOrderFocusId(targetToken.id);
              }}
            >
              3. 撤退召回
            </button>
            {action.canUseHalfMoveBonus && targetToken.state.turn.moveUsed && (
              <span className="mini-tag ok-tag">动物之友：半速留余免费</span>
            )}
          </div>

          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div className="form-row">
              {animalBasicSub === 'attack' && (
                <>
                  <label>扑咬目标</label>
                  <select
                    value={effectiveFocusId}
                    onChange={(e) => onChangeOrderFocusId(e.target.value)}
                    style={{ maxWidth: 235 }}
                  >
                    <option value="">自由追击（不绑定单怪，目标倒下不断指令）</option>
                    {visibleEnemies.map((e) => {
                      const ep = roster.characters[e.state.charId];
                      const eName = e.state.customName ?? ep?.name ?? e.name;
                      const check = normalAttackValid(e);
                      const dist = selectedPet
                        ? Math.max(
                            0,
                            Math.round(
                              Math.hypot(
                                e.position.x - selectedPet.position.x,
                                e.position.y - selectedPet.position.y
                              ) / (gridDpi || 150)
                            )
                          )
                        : 0;
                      return (
                        <option key={e.id} value={e.id} disabled={!check.ok}>
                          {eName} (距宠物约 {dist} 格){check.tag}
                        </option>
                      );
                    })}
                  </select>
                </>
              )}
              {animalBasicSub === 'guard' && (
                <>
                  <label>护卫对象</label>
                  <select
                    value={effectiveFocusId}
                    onChange={(e) => onChangeOrderFocusId(e.target.value)}
                    style={{ maxWidth: 210 }}
                  >
                    {guardCandidates.map((g) => {
                      const gp = roster.characters[g.state.charId];
                      const gName = g.state.customName ?? gp?.name ?? g.name;
                      const isSelf = g.id === targetToken.id;
                      return (
                        <option key={g.id} value={g.id}>
                          {isSelf ? `[主人] ${gName}` : `[同伴] ${gName}`} (HP {g.state.hp}/
                          {g.state.maxHp})
                        </option>
                      );
                    })}
                  </select>
                  <span className="muted" style={{ fontSize: 10 }}>
                    贴近 1 格待命借机，亦可对其执行【援助】协防
                  </span>
                </>
              )}
              {animalBasicSub === 'recall' && (
                <span className="muted" style={{ fontSize: 11 }}>
                  脱离交战返回【{displayName}】身边（期间锁定宠物主动进攻动作，可开启全防御安全撤退）
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={!canSubmitBasic}
              className={`btn-xs ${canSubmitBasic ? 'accent' : 'is-disabled'}`}
              onClick={() =>
                void onIssueAnimalOrder({
                  action,
                  petId: pid,
                  mode: 'basic',
                  basicKind: animalBasicSub,
                  focusId: effectiveFocusId,
                  useWhistle: animalUseWhistle,
                })
              }
            >
              下达普通指令（免检定）
            </button>
          </div>
        </>
      )}

      {ownedAnimalTokens.length > 0 && mode === 'special' && (
        <>
          <div className="pill-row">
            <button
              type="button"
              className={`btn-xs ${animalSpecialSub === 'special_mythos' ? 'danger' : ''}`}
              onClick={() => {
                onChangeSpecialSub('special_mythos');
                onChangeOrderFocusId('');
              }}
            >
              1. 扑咬超自然目标
            </button>
            <button
              type="button"
              className={`btn-xs ${animalSpecialSub === 'special_maneuver' ? 'danger' : ''}`}
              onClick={() => {
                onChangeSpecialSub('special_maneuver');
                onChangeOrderFocusId('');
              }}
            >
              2. 复杂战技牵制
            </button>
            <button
              type="button"
              className={`btn-xs ${animalSpecialSub === 'special_fetch' ? 'accent' : ''}`}
              onClick={() => {
                onChangeSpecialSub('special_fetch');
                onChangeOrderFocusId(dropList[0]?.id ?? '');
              }}
            >
              3. 叼取掉落物
            </button>
            <button
              type="button"
              className={`btn-xs ${animalSpecialSub === 'special_smash_prop' ? 'accent' : ''}`}
              onClick={() => {
                onChangeSpecialSub('special_smash_prop');
                onChangeOrderFocusId(activeDestructibles[0]?.id ?? '');
              }}
            >
              4. 撞击场地物件
            </button>
            <button
              type="button"
              className={`btn-xs ${animalSpecialSub === 'special_regroup' ? 'accent' : ''}`}
              onClick={() => {
                onChangeSpecialSub('special_regroup');
                onChangeOrderFocusId(targetToken.id);
              }}
            >
              5. 重伤安抚收束
            </button>
          </div>

          <div className="form-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div className="form-row" style={{ flexWrap: 'wrap' }}>
              {(animalSpecialSub === 'special_mythos' ||
                animalSpecialSub === 'special_maneuver') && (
                <>
                  <label>目标</label>
                  <select
                    value={effectiveFocusId}
                    onChange={(e) => onChangeOrderFocusId(e.target.value)}
                    style={{ maxWidth: 215 }}
                  >
                    <option value="">
                      {animalSpecialSub === 'special_mythos'
                        ? '自由追击（克服全场超自然畏惧）'
                        : '自由目标（持续允许施展战技）'}
                    </option>
                    {visibleEnemies.map((e) => {
                      const ep = roster.characters[e.state.charId];
                      const eName = e.state.customName ?? ep?.name ?? e.name;
                      const isMythos = isSupernaturalEntity(ep, e.state);
                      return (
                        <option key={e.id} value={e.id}>
                          {eName}
                          {isMythos ? ' [超自然]' : ''}
                        </option>
                      );
                    })}
                  </select>
                </>
              )}
              {animalSpecialSub === 'special_maneuver' && (
                <select
                  value={animalManeuverFocus}
                  onChange={(e) =>
                    onChangeManeuverFocus(e.target.value as 'trip' | 'grapple')
                  }
                  style={{ maxWidth: 105 }}
                >
                  <option value="trip">绊摔放倒</option>
                  <option value="grapple">擒抱咬锁</option>
                </select>
              )}
              {animalSpecialSub === 'special_fetch' && (
                <>
                  <label>目标物品</label>
                  <select
                    value={effectiveFocusId}
                    onChange={(e) => onChangeOrderFocusId(e.target.value)}
                    style={{ maxWidth: 215 }}
                  >
                    <option value="">任意邻接地面掉落物</option>
                    {dropList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {d.meta.droppedByName ? ` (原:${d.meta.droppedByName})` : ''}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {animalSpecialSub === 'special_smash_prop' && (
                <>
                  <label>场地物件</label>
                  <select
                    value={effectiveFocusId}
                    onChange={(e) => onChangeOrderFocusId(e.target.value)}
                    style={{ maxWidth: 215 }}
                  >
                    {activeDestructibles.length === 0 && (
                      <option value="" disabled>
                        （场上无可破坏物件或交互节点）
                      </option>
                    )}
                    {activeDestructibles.map((d) => (
                      <option key={d.id} value={d.id}>
                        {sanitizeDestructibleLabel(d.destructible.label)} ({d.destructible.hp}/
                        {d.destructible.maxHp})
                      </option>
                    ))}
                  </select>
                </>
              )}
              {animalSpecialSub === 'special_regroup' && (
                <span className="muted" style={{ fontSize: 10 }}>
                  解除宠物重伤动摇与临时战栗，收束回身边护卫
                </span>
              )}

              <span className="mini-tag" title="主人的驯兽检定成功率与修正">
                驯兽 {diceMods.skillTarget}%
                {diceMods.bonusDice > 0 ? ` (+${diceMods.bonusDice}奖励骰)` : ''}
                {diceMods.penaltyDice > 0 ? ` (+${diceMods.penaltyDice}惩罚骰)` : ''}
              </span>
              <select
                value={`${animalExtraBonus}_${animalExtraPenalty}`}
                onChange={(e) => {
                  const [b, p] = e.target.value.split('_').map(Number);
                  onChangeExtraMods(b || 0, p || 0);
                }}
                title="环境或 KP 额外临时奖惩骰修正"
                style={{ maxWidth: 96 }}
              >
                <option value="0_0">无额外修正</option>
                <option value="1_0">额外 +1 奖励骰</option>
                <option value="2_0">额外 +2 奖励骰</option>
                <option value="0_1">额外 +1 惩罚骰</option>
                <option value="0_2">额外 +2 惩罚骰</option>
              </select>
            </div>

            <button
              type="button"
              disabled={!canSubmitSpecial}
              className={`btn-xs ${canSubmitSpecial ? 'danger' : 'is-disabled'}`}
              onClick={() =>
                void onIssueAnimalOrder({
                  action,
                  petId: pid,
                  mode: 'special',
                  specialKind: animalSpecialSub,
                  focusId: effectiveFocusId,
                  maneuverFocus: animalManeuverFocus,
                  useWhistle: animalUseWhistle,
                })
              }
            >
              投掷驯兽并下令
            </button>
          </div>
        </>
      )}
    </div>
  );
}
