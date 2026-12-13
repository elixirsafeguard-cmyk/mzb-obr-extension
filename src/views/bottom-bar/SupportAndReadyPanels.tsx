import OBR from '@owlbear-rodeo/sdk';
import type { TargetActionReachResult } from '../../geometry/floorDistance';
import type { ParsedSceneEnvironment } from '../../geometry/parasiticAdapter';
import { segmentIntersectsWall } from '../../geometry/raycastCover';
import { openExtensionModal } from '../../obr/background';
import { broadcastLog, sendBroadcast } from '../../obr/broadcast';
import { emitCrossIframeEvent } from '../../obr/crossIframeBridge';
import { writeTokenCombat } from '../../obr/storage';
import { syncTokenHud } from '../../obr/tokenHudRenderer';
import { consumeActionInTurn } from '../../rules/actionStateMachine';
import {
  formatHandsSummary,
  getEffectiveHands,
  isTwoHandedTempWeapon,
  isTwoHandedWeapon,
  rankSupportTargets,
  READY_TEMPLATES,
} from '../../rules/handEquipment';
import { inferMonsterAbilitySpec } from '../../rules/monsterAbilities';
import { clearRedCircleFromToken } from '../../rules/statusRules';
import { getWoundFogTier, isEnemyHpRevealed } from '../../rules/weaknessRules';
import type { TrackedToken } from '../../store/useExtensionStore';
import type { ComputedActionMeta } from '../../types/actionStateMachine';
import type {
  CharacterProfile,
  RoomBestiaryMetadata,
  RoomRosterMetadata,
  TempWeaponInstance,
  TokenCombatMetadata,
  WeaponProfile,
} from '../../types/metadata';
import type { InlineConfirmState } from './bottomBarTypes';

export type ReadyTemplateKind =
  | 'brace_charge'
  | 'watch_cell'
  | 'door_peek'
  | 'interrupt_action'
  | 'block_move'
  | 'custom';

export type ReadyWatchTriggerKind =
  | 'enter_los'
  | 'enter_cell'
  | 'move'
  | 'action'
  | 'stand_up'
  | 'ally_hurt'
  | 'any';

interface SupportAndReadyPanelsProps {
  confirmState: Extract<
    NonNullable<InlineConfirmState>,
    | { type: 'support_pick' }
    | { type: 'draw_weapon_pick' }
    | { type: 'ready_pick' }
    | { type: 'monster_weapon_pick' }
    | { type: 'monster_red_circle_pick' }
  >;
  targetToken: TrackedToken;
  profile: CharacterProfile | undefined;
  displayName: string;
  roundPrefix: string;
  combatRound: number;
  baseFullMove: number;
  isGm: boolean;
  busy: boolean;
  gridDpi: number;
  roster: RoomRosterMetadata;
  bestiary: RoomBestiaryMetadata;
  sceneTokens: Record<string, TrackedToken>;
  sceneEnv: ParsedSceneEnvironment;
  supportableTargets: TrackedToken[];
  attackableTargets: TrackedToken[];
  allRegularWeapons: WeaponProfile[];
  tempWeapons: TempWeaponInstance[];
  tokenDistMap: Record<string, number>;
  tokenReach: Record<string, TargetActionReachResult>;
  supportReach: Record<string, TargetActionReachResult>;
  redCircleReach: Record<string, TargetActionReachResult>;
  supportTargetId: string;
  attackTargetId: string;
  firstAidModDice: -1 | 0 | 1;
  psychoModDice: -1 | 0 | 1;
  readyTemplate: ReadyTemplateKind;
  readyWatchTargetId: string;
  readyWatchTriggerKind: ReadyWatchTriggerKind;
  readyWatchRadius: 0 | 1;
  readyWeaponId: string;
  rollDmgOnAttack: boolean;
  onChangeSupportTargetId: (id: string) => void;
  onChangeAttackTargetId: (id: string) => void;
  onChangeFirstAidModDice: (val: -1 | 0 | 1) => void;
  onChangePsychoModDice: (val: -1 | 0 | 1) => void;
  onChangeReadyTemplate: (val: ReadyTemplateKind) => void;
  onChangeReadyWatchTargetId: (id: string) => void;
  onChangeReadyWatchTriggerKind: (kind: ReadyWatchTriggerKind) => void;
  onChangeReadyWatchRadius: (rad: 0 | 1) => void;
  onChangeReadyWeaponId: (id: string) => void;
  onClosePanel: () => void;
  getSelectedTargetName: () => string | undefined;
  onExecuteSupport: (
    kind: 'first_aid' | 'psychoanalysis' | 'aid_another',
    action: ComputedActionMeta,
    mode: 'success' | 'enhanced' | 'fail' | 'aid_atk' | 'aid_def'
  ) => Promise<void>;
  onEquipHandAction: (
    action: ComputedActionMeta,
    itemId: string | null,
    itemName: string,
    twoHanded: boolean,
    slot: 'left' | 'right' | 'both',
    mode: 'equip' | 'unequip'
  ) => Promise<void>;
  onFreeDropWeapon: (itemId: string) => Promise<void>;
  onConfirmReadyAction: (action: ComputedActionMeta) => Promise<void>;
  onOpenAttackReactionModal: (
    action: ComputedActionMeta,
    opts: {
      kind: 'melee_attack' | 'charge_attack';
      weaponName?: string;
      weaponId?: string;
      damageExpr?: string;
      overrideTargetId?: string;
    }
  ) => Promise<boolean>;
  onExecuteFallbackMonsterAttack: (
    action: ComputedActionMeta,
    applyDyingRupture: boolean,
    weaponOverride: {
      weapon: WeaponProfile;
      targetName?: string;
      damageExpr?: string;
      rollDamage?: boolean;
    }
  ) => Promise<void>;
  onCommitTokenUpdate: (
    nextState: TokenCombatMetadata,
    logTitle?: string,
    logDetail?: string,
    logKind?: 'turn' | 'damage' | 'stress' | 'status' | 'roll'
  ) => Promise<void>;
}

export function SupportAndReadyPanels({
  confirmState,
  targetToken,
  profile,
  displayName,
  roundPrefix,
  combatRound,
  baseFullMove,
  isGm,
  busy,
  gridDpi,
  roster,
  bestiary,
  sceneTokens,
  sceneEnv,
  supportableTargets,
  attackableTargets,
  allRegularWeapons,
  tempWeapons,
  tokenDistMap,
  tokenReach,
  supportReach,
  redCircleReach,
  supportTargetId,
  attackTargetId,
  firstAidModDice,
  psychoModDice,
  readyTemplate,
  readyWatchTargetId,
  readyWatchTriggerKind,
  readyWatchRadius,
  readyWeaponId,
  rollDmgOnAttack,
  onChangeSupportTargetId,
  onChangeAttackTargetId,
  onChangeFirstAidModDice,
  onChangePsychoModDice,
  onChangeReadyTemplate,
  onChangeReadyWatchTargetId,
  onChangeReadyWatchTriggerKind,
  onChangeReadyWatchRadius,
  onChangeReadyWeaponId,
  onClosePanel,
  getSelectedTargetName,
  onExecuteSupport,
  onEquipHandAction,
  onFreeDropWeapon,
  onConfirmReadyAction,
  onOpenAttackReactionModal,
  onExecuteFallbackMonsterAttack,
  onCommitTokenUpdate,
}: SupportAndReadyPanelsProps) {
  if (confirmState.type === 'support_pick') {
    const kind = confirmState.kind;
    const act = confirmState.action;
    const list =
      kind === 'first_aid'
        ? supportableTargets
        : supportableTargets.filter((t) => t.id !== targetToken.id);
    const effectiveList = rankSupportTargets(
      list.length > 0 ? list : supportableTargets,
      targetToken,
      kind,
      gridDpi
    );
    return (
      <div className="stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <div className="form-row">
            <label>
              {kind === 'first_aid'
                ? '急救目标'
                : kind === 'psychoanalysis'
                ? '安抚目标'
                : '援助目标'}
            </label>
            <select
              value={supportTargetId}
              onChange={(e) => onChangeSupportTargetId(e.target.value)}
              style={{ maxWidth: 215 }}
            >
              {!effectiveList.some((t) => supportReach[t.id]?.reachable) && (
                <option value="" disabled>
                  （触及范围内无可选目标）
                </option>
              )}
              {effectiveList.map((t) => {
                const reach = supportReach[t.id];
                const n =
                  t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
                const isSelf = t.id === targetToken.id;
                const isEn = t.state.faction === 'enemy';
                const maxRevives = profile?.feats.includes('enhanced_first_aid') ? 2 : 1;
                const revCnt = t.state.firstAidReviveCount ?? 0;
                const reviveSuffix =
                  kind === 'first_aid' && revCnt > 0
                    ? `，拉起${revCnt}/${maxRevives}${revCnt >= maxRevives ? '上限' : ''}`
                    : '';
                const statTxt =
                  kind === 'psychoanalysis'
                    ? `压力${t.state.stress}/${t.state.stressMax}`
                    : !isGm && isEn && !isEnemyHpRevealed(t.state.charId, bestiary)
                    ? `伤势:${getWoundFogTier(t.state.hp, t.state.maxHp).label}`
                    : `HP${t.state.hp}/${t.state.maxHp}${reviveSuffix}`;
                return (
                  <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                    {n}
                    {isSelf ? '(自身)' : reach?.tagText ?? ''} [{statTxt}]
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
          {kind === 'first_aid' && (
            <>
              <select
                value={firstAidModDice}
                onChange={(e) => onChangeFirstAidModDice(Number(e.target.value) as -1 | 0 | 1)}
                style={{ width: 82 }}
              >
                <option value={0}>无奖惩</option>
                <option value={1}>+1 奖励骰</option>
                <option value={-1}>+1 惩罚骰</option>
              </select>
              <button
                type="button"
                className="btn-xs accent"
                disabled={busy || !supportTargetId}
                onClick={() => void onExecuteSupport('first_aid', act, 'success')}
              >
                投掷急救检定 (技能 {profile?.skills.first_aid ?? 30})
              </button>
              <span className="muted" style={{ fontSize: 10 }}>
                {profile?.feats.includes('enhanced_first_aid')
                  ? '强化急救：成功止血 +1d3 HP（免借机），大失败 -1 HP'
                  : '成功止血 +1 HP，大成功 +1d3 HP，大失败 -1 HP'}
              </span>
            </>
          )}
          {kind === 'psychoanalysis' && (
            <>
              <select
                value={psychoModDice}
                onChange={(e) => onChangePsychoModDice(Number(e.target.value) as -1 | 0 | 1)}
                style={{ width: 82 }}
              >
                <option value={0}>无奖惩</option>
                <option value={1}>+1 奖励骰</option>
                <option value={-1}>+1 惩罚骰</option>
              </select>
              <button
                type="button"
                className="btn-xs accent"
                disabled={busy || !supportTargetId}
                onClick={() => void onExecuteSupport('psychoanalysis', act, 'success')}
              >
                投掷精神分析安抚 (技能 {profile?.skills.psychoanalysis ?? 1})
              </button>
              <span className="muted" style={{ fontSize: 10 }}>
                常规/困难 -2d10 压力，极难/大成功 -3d10 压力，大失败 +1d6 压力
              </span>
            </>
          )}
          {kind === 'aid_another' && (
            <>
              <button
                type="button"
                className="btn-xs accent"
                disabled={busy || !supportTargetId}
                onClick={() => void onExecuteSupport('aid_another', act, 'aid_atk')}
              >
                援助攻击（+1 奖励骰）
              </button>
              <button
                type="button"
                className="btn-xs accent"
                disabled={busy || !supportTargetId}
                onClick={() => void onExecuteSupport('aid_another', act, 'aid_def')}
              >
                援助防御（+1 奖励骰）
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (confirmState.type === 'draw_weapon_pick') {
    const curHands = getEffectiveHands(targetToken.state, profile);
    const allRegular = allRegularWeapons.filter(
      (w) =>
        !Boolean(
          targetToken.state.weaponStates[w.id]?.thrown ||
            targetToken.state.weaponStates[w.id]?.dropped
        )
    );
    return (
      <div className="stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <span>
            <strong>拔出 / 切换武器</strong>（当前：{formatHandsSummary(targetToken.state, profile)}）
          </span>
          <div className="pill-row">
            <button
              type="button"
              className="btn-xs"
              onClick={() =>
                void onEquipHandAction(
                  confirmState.action,
                  null,
                  '左手',
                  false,
                  'left',
                  'unequip'
                )
              }
            >
              清左手
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() =>
                void onEquipHandAction(
                  confirmState.action,
                  null,
                  '右手',
                  false,
                  'right',
                  'unequip'
                )
              }
            >
              清右手
            </button>
            <button type="button" className="btn-xs" onClick={onClosePanel}>
              返回
            </button>
          </div>
        </div>
        <div className="pill-row">
          {allRegular.map((w) => {
            const twoH = isTwoHandedWeapon(w);
            const inL = curHands.left === w.id;
            const inR = curHands.right === w.id;
            return (
              <div
                key={w.id}
                className="pill-row"
                style={{ border: '1px solid #999', padding: '1px 4px' }}
              >
                <span style={{ fontSize: 11 }}>
                  {w.name}
                  {twoH ? '[双手]' : ''}
                </span>
                {twoH ? (
                  <button
                    type="button"
                    className={`btn-xs ${inL && inR ? '' : 'accent'}`}
                    onClick={() =>
                      void onEquipHandAction(
                        confirmState.action,
                        w.id,
                        w.name,
                        true,
                        'both',
                        inL && inR ? 'unequip' : 'equip'
                      )
                    }
                  >
                    {inL && inR ? '收起' : '双手拔出'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`btn-xs ${inR ? '' : 'accent'}`}
                      onClick={() =>
                        void onEquipHandAction(
                          confirmState.action,
                          w.id,
                          w.name,
                          false,
                          'right',
                          inR ? 'unequip' : 'equip'
                        )
                      }
                    >
                      {inR ? '收右手' : '右手拔'}
                    </button>
                    <button
                      type="button"
                      className={`btn-xs ${inL ? '' : 'accent'}`}
                      onClick={() =>
                        void onEquipHandAction(
                          confirmState.action,
                          w.id,
                          w.name,
                          false,
                          'left',
                          inL ? 'unequip' : 'equip'
                        )
                      }
                    >
                      {inL ? '收左手' : '左手拔'}
                    </button>
                  </>
                )}
                {(inL || inR) && (
                  <button
                    type="button"
                    className="btn-xs danger"
                    title="自由动作：不耗行动槽，直接松手扔在脚下并生成地图掉落物"
                    onClick={() => void onFreeDropWeapon(w.id)}
                  >
                    扔地上(自由)
                  </button>
                )}
              </div>
            );
          })}
          {tempWeapons.map((tw) => {
            const twoH = isTwoHandedTempWeapon(tw);
            const inL = curHands.left === tw.id;
            const inR = curHands.right === tw.id;
            return (
              <div
                key={tw.id}
                className="pill-row"
                style={{ border: '1px dashed #666', padding: '1px 4px' }}
              >
                <span style={{ fontSize: 11 }}>
                  [临]{tw.name}
                  {twoH ? '[双手]' : ''}
                </span>
                {twoH ? (
                  <button
                    type="button"
                    className={`btn-xs ${inL && inR ? '' : 'accent'}`}
                    onClick={() =>
                      void onEquipHandAction(
                        confirmState.action,
                        tw.id,
                        tw.name,
                        true,
                        'both',
                        inL && inR ? 'unequip' : 'equip'
                      )
                    }
                  >
                    {inL && inR ? '收起' : '双手握持'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`btn-xs ${inR ? '' : 'accent'}`}
                      onClick={() =>
                        void onEquipHandAction(
                          confirmState.action,
                          tw.id,
                          tw.name,
                          false,
                          'right',
                          inR ? 'unequip' : 'equip'
                        )
                      }
                    >
                      {inR ? '收右手' : '右手拿'}
                    </button>
                    <button
                      type="button"
                      className={`btn-xs ${inL ? '' : 'accent'}`}
                      onClick={() =>
                        void onEquipHandAction(
                          confirmState.action,
                          tw.id,
                          tw.name,
                          false,
                          'left',
                          inL ? 'unequip' : 'equip'
                        )
                      }
                    >
                      {inL ? '收左手' : '左手拿'}
                    </button>
                  </>
                )}
                {(inL || inR) && (
                  <button
                    type="button"
                    className="btn-xs danger"
                    title="自由动作：不耗行动槽，直接松手扔在脚下并生成地图掉落物"
                    onClick={() => void onFreeDropWeapon(tw.id)}
                  >
                    扔地上(自由)
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (confirmState.type === 'ready_pick') {
    return (
      <div className="stack-sm">
        <div
          className="form-row"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}
        >
          <div className="form-row" style={{ flexWrap: 'wrap', gap: 4 }}>
            <label>准备模板</label>
            <select
              value={readyTemplate}
              onChange={(e) => {
                const k = e.target.value as ReadyTemplateKind;
                onChangeReadyTemplate(k);
                onChangeReadyWatchTriggerKind(
                  k === 'watch_cell'
                    ? 'enter_cell'
                    : k === 'door_peek'
                    ? 'enter_los'
                    : k === 'block_move'
                    ? 'move'
                    : k === 'interrupt_action'
                    ? 'action'
                    : 'any'
                );
              }}
              style={{ maxWidth: 165 }}
            >
              {READY_TEMPLATES.map((t) => (
                <option key={t.kind} value={t.kind}>
                  {t.label}
                </option>
              ))}
            </select>
            {readyTemplate !== 'brace_charge' && (
              <>
                <select
                  value={readyWatchTargetId}
                  onChange={(e) => onChangeReadyWatchTargetId(e.target.value)}
                  style={{ maxWidth: 126 }}
                  data-tip-title="监测目标"
                  data-tip="选择要盯防的对象；满足右侧触发条件时将自动弹出插队拦截窗。"
                >
                  <option value="">目标：任意敌方</option>
                  <option value="__any_ally__">目标：任意友军</option>
                  {Object.values(sceneTokens)
                    .filter((tk) => tk.id !== targetToken.id && tk.state.hp > 0)
                    .map((tk) => {
                      const nm =
                        tk.state.customName ??
                        roster.characters[tk.state.charId]?.name ??
                        tk.name;
                      return (
                        <option key={tk.id} value={tk.id}>
                          目标：{nm}
                        </option>
                      );
                    })}
                </select>
                <select
                  value={readyWatchTriggerKind}
                  onChange={(e) =>
                    onChangeReadyWatchTriggerKind(e.target.value as ReadyWatchTriggerKind)
                  }
                  style={{ maxWidth: 132 }}
                  data-tip-title="自动触发条件"
                  data-tip="选「经过指定格子」可在地图点选架枪警戒格，敌人移动踏入或穿过该格时自动急停并弹出射击/拦截窗。"
                >
                  <option value="enter_cell">条件：经过指定格子</option>
                  <option value="enter_los">条件：进入视野</option>
                  <option value="move">条件：发生移动</option>
                  <option value="action">条件：执行动作</option>
                  <option value="stand_up">条件：俯卧站起</option>
                  <option value="ally_hurt">条件：掉血/濒死</option>
                  <option value="any">条件：任意行动</option>
                </select>
                {readyWatchTriggerKind === 'enter_cell' && (
                  <select
                    value={readyWatchRadius}
                    onChange={(e) =>
                      onChangeReadyWatchRadius(Number(e.target.value) === 1 ? 1 : 0)
                    }
                    style={{ maxWidth: 102 }}
                    data-tip-title="警戒范围大小"
                    data-tip="单格适合卡门口或窄道，3×3 区域适合封锁走廊路口（进入地图选格后也可按 R 键切换）。"
                  >
                    <option value={0}>范围：单格</option>
                    <option value={1}>范围：3×3</option>
                  </select>
                )}
              </>
            )}
            {(readyTemplate === 'brace_charge' || readyWatchTriggerKind === 'enter_cell') &&
              (profile?.weapons.length ?? 0) > 0 && (
                <select
                  value={readyWeaponId}
                  onChange={(e) => onChangeReadyWeaponId(e.target.value)}
                  style={{ maxWidth: 126 }}
                >
                  {(profile?.weapons ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.damage})
                    </option>
                  ))}
                </select>
              )}
          </div>
          <div className="form-row" style={{ gap: 4 }}>
            <button
              type="button"
              className="btn-xs accent"
              onClick={() => void onConfirmReadyAction(confirmState.action)}
            >
              {readyTemplate !== 'brace_charge' && readyWatchTriggerKind === 'enter_cell'
                ? '地图选格并准备'
                : '确认进入准备态'}
            </button>
            <button type="button" className="btn-xs" onClick={onClosePanel}>
              返回
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (confirmState.type === 'monster_weapon_pick') {
    const mw = confirmState.weapon;
    const mAct = confirmState.action;
    const mwSpec = inferMonsterAbilitySpec(mw, profile);
    const isChargeAbility = Boolean(mwSpec?.isChargeAttack) || mAct.id === 'charge';
    const rangeGrids = Math.max(1, mw.baseRangeGrids || 1);
    const maxChargeGrids = baseFullMove * 2;
    const effectiveMaxDist = isChargeAbility ? maxChargeGrids + rangeGrids : rangeGrids;
    const isAoeSuggested =
      !isChargeAbility &&
      (Boolean(mwSpec?.preferAoe) ||
        /震荡|冲击|横扫|范围|波|吐息|喷|AOE|抛炭|热炭/i.test(`${mw.name} ${mw.notes ?? ''}`));
    const spawnFireOnAoe = Boolean(mwSpec?.onResolveSpawnFire);
    const opposingTargets = attackableTargets.filter(
      (t) => t.state.faction !== targetToken.state.faction
    );
    const effectiveTargetId =
      attackTargetId && tokenReach[attackTargetId]?.reachable ? attackTargetId : '';
    return (
      <div className="stack-sm">
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <span>
            <strong>
              {isChargeAbility ? '[怪物冲锋招式]' : '[怪物招式]'} {mw.name}
            </strong>{' '}
            ({mw.damage}，
            {isChargeAbility
              ? `整轮直线冲锋 ≤${effectiveMaxDist}格`
              : `触及/范围 ${rangeGrids}格`}
            {mwSpec?.shortBadge ? `，${mwSpec.shortBadge}` : ''})
          </span>
          <button type="button" className="btn-xs" onClick={onClosePanel}>
            返回
          </button>
        </div>
        {mwSpec?.summary && (
          <div className="muted" style={{ fontSize: 10 }}>
            自动特效：{mwSpec.summary}
          </div>
        )}
        <div className="form-row" style={{ flexWrap: 'wrap' }}>
          <label>目标</label>
          <select
            value={effectiveTargetId}
            onChange={(e) => onChangeAttackTargetId(e.target.value)}
            style={{ maxWidth: 195 }}
          >
            {!effectiveTargetId && (
              <option value="" disabled>
                （招式范围内无可选目标）
              </option>
            )}
            {attackableTargets.map((t) => {
              const reach = tokenReach[t.id];
              const n = t.state.customName ?? roster.characters[t.state.charId]?.name ?? t.name;
              return (
                <option key={t.id} value={t.id} disabled={!reach?.reachable}>
                  {n}
                  {reach?.tagText ?? ''}
                </option>
              );
            })}
          </select>
          <button
            type="button"
            className={`btn-xs ${effectiveTargetId ? 'accent' : 'is-disabled'}`}
            disabled={!effectiveTargetId || busy}
            onClick={() => {
              if (!effectiveTargetId) return;
              onChangeAttackTargetId(effectiveTargetId);
              void onOpenAttackReactionModal(mAct, {
                kind: isChargeAbility ? 'charge_attack' : 'melee_attack',
                weaponName: mw.name,
                weaponId: mw.id,
                damageExpr: mw.damage,
                overrideTargetId: effectiveTargetId,
              }).then((opened) => {
                if (!opened) {
                  onClosePanel();
                  void onExecuteFallbackMonsterAttack(mAct, mAct.triggersDyingRuptureWarning, {
                    weapon: mw,
                    targetName: getSelectedTargetName(),
                    damageExpr: mw.damage,
                    rollDamage: rollDmgOnAttack,
                  });
                }
              });
            }}
          >
            {isChargeAbility
              ? `发起直线冲锋撞击 (${mw.damage}，+1 奖励骰)`
              : `发起单体对抗 (${mw.damage})`}
          </button>
          {!isChargeAbility && (
            <button
              type="button"
              className={`btn-xs ${isAoeSuggested ? 'danger' : ''}`}
              disabled={busy}
              onClick={() => {
                const blockingWalls = sceneEnv.walls.filter(
                  (wall) => wall.kind === 'solid' || wall.kind === 'door_closed'
                );
                const inRangeIds = opposingTargets
                  .filter((t) => {
                    const d = tokenDistMap[t.id];
                    if (typeof d !== 'number' || d > Math.max(2, rangeGrids)) {
                      return false;
                    }
                    return !blockingWalls.some((wall) =>
                      segmentIntersectsWall(targetToken.position, t.position, wall)
                    );
                  })
                  .map((t) => t.id);
                const aoeTargets =
                  inRangeIds.length > 0
                    ? inRangeIds
                    : effectiveTargetId
                    ? [effectiveTargetId]
                    : [];
                onClosePanel();
                void (async () => {
                  const nextTurn = consumeActionInTurn(targetToken.state.turn, mAct);
                  nextTurn.turnRecords = [
                    ...(nextTurn.turnRecords ?? []),
                    `${mw.name}(范围AOE)`,
                  ];
                  await onCommitTokenUpdate(
                    {
                      ...targetToken.state,
                      turn: nextTurn,
                      ambushReady: undefined,
                      ambushStealthMeta: undefined,
                    },
                    `${roundPrefix}${displayName} 发动范围招式【${mw.name}】`,
                    `已弹出范围闪避结算窗口（基础伤害 ${mw.damage}，抓取 ${aoeTargets.length} 名目标）`,
                    'turn'
                  );
                  const aoeEventId = `aoe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                  const aoeParams: Record<string, string> = {
                    targets: aoeTargets.join(','),
                    source: `${displayName}：${mw.name}`,
                    damage: mw.damage || '2d6',
                    shooterId: targetToken.id,
                    eventId: aoeEventId,
                    ...(spawnFireOnAoe ? { spawnFire: '1' } : {}),
                    ...(mwSpec?.sfxSlot ? { sfxSlot: mwSpec.sfxSlot } : {}),
                  };
                  const myId = await OBR.player.getId().catch(() => '');
                  void emitCrossIframeEvent({
                    type: 'OPEN_AOE_MODAL',
                    eventId: aoeEventId,
                    params: aoeParams,
                    senderId: myId,
                  }).catch(() => {});
                  await openExtensionModal('aoe_dodge', aoeParams);
                })();
              }}
            >
              {spawnFireOnAoe
                ? `范围闪避 + 留燃烧火海 (${mw.damage})`
                : `范围闪避 / AOE (${mw.damage})`}
            </button>
          )}
        </div>
      </div>
    );
  }

  // monster_red_circle_pick
  const pcTargets = Object.values(sceneTokens)
    .filter((t) => t.id !== targetToken.id && t.state.faction === 'pc')
    .sort((a, b) => {
      const da = tokenDistMap[a.id] ?? 99;
      const db = tokenDistMap[b.id] ?? 99;
      return da - db;
    });
  return (
    <div className="stack-sm">
      <div className="form-row" style={{ justifyContent: 'space-between' }}>
        <span>
          <strong>[仇恨锁定]</strong> 选择调查员施加/解除【{displayName}】的仇恨锁定
        </span>
        <button type="button" className="btn-xs" onClick={onClosePanel}>
          返回
        </button>
      </div>
      {pcTargets.length === 0 ? (
        <span className="muted">场景中暂无已绑定的调查员棋子。</span>
      ) : (
        <div className="pill-row">
          {pcTargets.map((pc) => {
            const pcProf = roster.characters[pc.state.charId];
            const pcName = pc.state.customName ?? pcProf?.name ?? pc.name;
            const reach = redCircleReach[pc.id];
            const canLockPc = Boolean(reach?.reachable);
            const locked = Boolean(pc.state.redCircle?.active);
            return (
              <div key={pc.id} className="pill-row">
                <button
                  type="button"
                  className={`btn-xs ${!canLockPc ? 'is-disabled' : locked ? '' : 'danger'}`}
                  disabled={busy || !canLockPc}
                  onClick={() => {
                    if (!canLockPc) return;
                    onClosePanel();
                    void (async () => {
                      const lockNonce = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                      await writeTokenCombat(pc.id, (prev) =>
                        prev
                          ? {
                              ...prev,
                              redCircle: {
                                ...prev.redCircle,
                                powChecked: false,
                                pendingCheckNonce: lockNonce,
                              },
                            }
                          : prev
                      );
                      await sendBroadcast({
                        type: 'PROMPT_RED_CIRCLE',
                        targetTokenId: pc.id,
                        lockerTokenId: targetToken.id,
                        lockNonce,
                      });
                      await openExtensionModal('red_circle', {
                        tokenId: pc.id,
                        lockerTokenId: targetToken.id,
                        lockNonce,
                      });
                    })();
                  }}
                >
                  {locked ? `重判:${pcName}` : `锁定:${pcName}`}
                  {reach?.tagText ?? ''}
                </button>
                {locked && (
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={busy}
                    onClick={() => {
                      void (async () => {
                        const cleared = clearRedCircleFromToken(pc.state);
                        await writeTokenCombat(pc.id, () => cleared);
                        await syncTokenHud(pc.id, cleared, {
                          profile: pcProf,
                          combatRound,
                        });
                        await broadcastLog(
                          'red_circle',
                          `${pcName} 仇恨锁定解除`,
                          `已解除来自【${displayName}】的仇恨锁定`
                        );
                      })();
                    }}
                  >
                    解锁
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
