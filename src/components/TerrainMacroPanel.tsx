import { commitDamageToToken } from '../obr/damagePipeline';
import { isImage, isShape } from '@owlbear-rodeo/sdk';
import { useEffect, useState } from 'react';
import OBR, { buildImage, type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  type EnvTagMetadata,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
} from '../types/metadata';
import type { LightTier } from '../types/rules';
import { useExtensionStore, type TrackedToken } from '../store/useExtensionStore';
import { getWoundFogTier, isEnemyHpRevealed } from '../rules/weaknessRules';
import { STATUS_LABELS } from '../rules/statusRules';
import { rollDiceFormula } from '../rules/diceEngine';
import { lightTierLabel } from '../geometry/lightingCalc';
import { extinguishFireAndSpawnSteam } from '../obr/fireExtinguish';
import { spawnMediumOnObjectDestroyed } from '../obr/destroySpawn';
import { safeObrUnsub, waitForObrReady } from '../obr/gmLeaderElection';
import { patchSceneCombat } from '../obr/storage';
import { broadcastLog } from '../obr/broadcast';
import { recordCombatStat } from '../obr/combatStatsTracker';
import { openExtensionModal } from '../obr/background';
import { focusViewportOnToken } from '../obr/cameraFocus';
import { activateAoeCircleTool } from '../obr/aoeCircleTool';
import { resolveAssetUrl } from '../rules/pixelAssets';
import {
  DIFFICULT_TERRAIN_PRESETS,
  isDifficultTerrainItem,
  type DifficultTerrainPreset,
} from '../rules/difficultTerrain';
import {
  applyTerrainBlueprint,
  clearTerrainBlueprint,
  exportSceneMapLayout,
  type TerrainBlueprintDoc,
} from '../obr/terrainBlueprint';

interface Props {
  combat: SceneCombatMetadata;
  roster: RoomRosterMetadata;
  sceneTokens: Record<string, TrackedToken>;
  selection: string[];
  sceneReady: boolean;
}

type PropColor = 'orange_red' | 'yellow_white' | 'cyan_purple';

interface TrackedProp {
  id: string;
  name: string;
  prop: NonNullable<EnvTagMetadata['prop']>;
}

const PROP_COLOR_META: Record<PropColor, { label: string; tag: string; effect: string }> = {
  orange_red: {
    label: '橙红·易爆/高危',
    tag: 'red',
    effect: '破坏触发 2d6 爆燃/冲击波范围闪避并引燃易燃物',
  },
  yellow_white: {
    label: '黄白·机械/电源',
    tag: 'warn',
    effect: '破坏触发停电(切黑暗)或漏电 1d8 导电+晕眩',
  },
  cyan_purple: {
    label: '青紫·神秘学节点',
    tag: 'ok-tag',
    effect: '破坏削弱首领机制/解除仇恨锁定，或触发反噬压力',
  },
};

function extractPropsFromItems(items: Item[]): TrackedProp[] {
  const out: TrackedProp[] = [];
  for (const it of items) {
    const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
    if (tag?.prop) {
      out.push({
        id: it.id,
        name: it.name?.trim() || it.id.slice(0, 6),
        prop: tag.prop,
      });
    }
  }
  return out;
}

export function TerrainMacroPanel({
  combat,
  roster,
  sceneTokens,
  selection,
  sceneReady,
}: Props) {
  const bestiary = useExtensionStore((s) => s.bestiary);
  const [propsList, setPropsList] = useState<TrackedProp[]>([]);
  const [difficultCount, setDifficultCount] = useState<number>(0);
  const [terrainSizeGrids, setTerrainSizeGrids] = useState<1 | 2 | 3>(1);
  const [circleRadiusGrids, setCircleRadiusGrids] = useState<number>(2);
  const [circleDamage, setCircleDamage] = useState<string>('2d6');
  const [circleSource, setCircleSource] = useState<string>('手雷/爆燃冲击');
  const [newPropLabel, setNewPropLabel] = useState('汽油桶 / 配电箱');
  const [newPropColor, setNewPropColor] = useState<PropColor>('orange_red');
  const [newPropReinforced, setNewPropReinforced] = useState(false);
  const [blueprintJson, setBlueprintJson] = useState('');
  const [blueprintMsg, setBlueprintMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!OBR.isAvailable || !sceneReady) {
      setPropsList([]);
      return;
    }
    let cancelled = false;
    let unsub: (() => void) | null = null;
    void waitForObrReady().then(() => {
      if (cancelled) return;
      void OBR.scene.items
        .getItems()
        .then((items) => {
          if (!cancelled) {
            setPropsList(extractPropsFromItems(items));
            setDifficultCount(items.filter(isDifficultTerrainItem).length);
          }
        })
        .catch(() => {});
      try {
        unsub = OBR.scene.items.onChange((items) => {
          if (!cancelled) {
            setPropsList(extractPropsFromItems(items));
            setDifficultCount(items.filter(isDifficultTerrainItem).length);
          }
        });
      } catch {
        unsub = null;
      }
    });
    return () => {
      cancelled = true;
      safeObrUnsub(unsub);
    };
  }, [sceneReady]);

  const selectedTrackedTokens = selection
    .map((id) => sceneTokens[id])
    .filter((t): t is TrackedToken => Boolean(t));

  const handleExtinguishWithSteam = async () => {
    if (!sceneReady) return;
    setBusy(true);
    try {
      const res = await extinguishFireAndSpawnSteam({
        mode: 'water_macro',
        sceneTokens,
        roster,
        combatRound: combat.round,
        selectedIds: selection,
      });
      const detailParts: string[] = [];
      if (res.extinguishedFires > 0) {
        detailParts.push(`已扑灭地图上 ${res.extinguishedFires} 处燃烧火海`);
      }
      if (res.extinguishedNames.length > 0) {
        detailParts.push(`已扑灭【${res.extinguishedNames.join('、')}】身上的着火状态`);
      }
      if (res.steamSpawned > 0) {
        detailParts.push(`原位生成 ${res.steamSpawned} 处浓密蒸汽（提供 20% 普通隐蔽，持续 1 轮）`);
      } else {
        detailParts.push('火源与积水交界处产生浓密蒸汽（20% 普通隐蔽）');
      }
      await broadcastLog(
        'status',
        '火遇积水 · 灭火生雾',
        detailParts.join('；')
      );
    } finally {
      setBusy(false);
    }
  };

  const findTokensInMediumZone = async (
    kind: 'water' | 'flammable' | 'gas' | 'burning'
  ): Promise<TrackedToken[]> => {
    if (selectedTrackedTokens.length > 0) return selectedTrackedTokens;
    if (!OBR.isAvailable || !sceneReady) return [];
    const [items, dpi] = await Promise.all([
      OBR.scene.items.getItems(),
      OBR.scene.grid.getDpi().catch(() => 150),
    ]);
    const zones = items.filter((it) => {
      const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
      return tag?.terrainKind === kind;
    });
    if (zones.length === 0) return [];
    return Object.values(sceneTokens).filter((tok) =>
      zones.some((z) => {
        const sx = Math.abs(z.scale?.x ?? 1);
        const sy = Math.abs(z.scale?.y ?? 1);
        let w = dpi * sx;
        let h = dpi * sy;
        let cx = z.position.x;
        let cy = z.position.y;
        if (isShape(z)) {
          w = Math.abs(z.width * sx);
          h = Math.abs(z.height * sy);
          if (z.shapeType === 'RECTANGLE') {
            cx = z.position.x + w / 2;
            cy = z.position.y + h / 2;
          }
        } else if (isImage(z) && z.image?.width && z.image?.height && z.grid?.dpi) {
          const unit = Math.max(10, dpi) / z.grid.dpi;
          w = z.image.width * unit * sx;
          h = z.image.height * unit * sy;
        }
        return (
          tok.position.x >= cx - w / 2 &&
          tok.position.x <= cx + w / 2 &&
          tok.position.y >= cy - h / 2 &&
          tok.position.y <= cy + h / 2
        );
      })
    );
  };

  const openMacroAoeForMedium = async (
    source: string,
    damage: string,
    medium?: 'water' | 'flammable' | 'gas' | 'burning'
  ) => {
    const targets = medium ? await findTokensInMediumZone(medium) : selectedTrackedTokens;
    await openExtensionModal('aoe_dodge', {
      targets: targets.map((t) => t.id).join(','),
      source,
      damage,
    });
  };

  const openMacroAoe = async (source: string, damage: string) => {
    await openExtensionModal('aoe_dodge', {
      targets: selectedTrackedTokens.map((t) => t.id).join(','),
      source,
      damage,
    });
  };

  const applyDirectHazard = async (
    title: string,
    damageExpr: string,
    extraStatus?: 'burning' | 'dazed' | 'prone'
  ) => {
    if (selectedTrackedTokens.length === 0) {
      await openMacroAoe(title, damageExpr);
      return;
    }
    setBusy(true);
    try {
      const rolled = rollDiceFormula(damageExpr);
      let currentRoster = roster;
      const lines: string[] = [];

      for (const tok of selectedTrackedTokens) {
        const profile = currentRoster.characters[tok.state.charId];
        const name = tok.state.customName ?? profile?.name ?? tok.name;
        const res = await commitDamageToToken({
          targetTokenId: tok.id,
          targetState: tok.state,
          targetProfile: profile,
          targetName: name,
          rawDamage: rolled.total,
          ignoreArmor: extraStatus === 'burning' || extraStatus === 'dazed',
          fromEnemyAttack: false,
          sourceLabel: title,
          combatRound: combat.round,
          combatActive: combat.active,
          roster: currentRoster,
          extraStatuses: extraStatus
            ? [{ id: extraStatus, remainingRounds: extraStatus === 'dazed' ? 1 : undefined }]
            : undefined,
        });
        if (res.updatedRoster) {
          currentRoster = res.updatedRoster;
        }
        const extraNote = res.outcome.notes.length > 0 ? ` [${res.outcome.notes.join('；')}]` : '';
        const isEnemyFog =
          (tok.state.faction === 'enemy' || profile?.kind === 'npc') &&
          !isEnemyHpRevealed(tok.state.charId, bestiary);
        const hpSummary = isEnemyFog
          ? `伤势:${getWoundFogTier(res.finalToken.hp, res.finalToken.maxHp).label}`
          : `余${res.finalToken.hp}/${res.finalToken.maxHp}`;
        lines.push(
          profile?.immuneToDamage
            ? `${name} 免疫伤害`
            : `${name} -${res.outcome.actualHpLoss}HP (${hpSummary})${extraNote}`
        );
      }

      await broadcastLog(
        'damage',
        `地形连锁 · ${title} (${damageExpr}=${rolled.total})`,
        `${lines.join('；')}${extraStatus ? ` | 附带状态：${STATUS_LABELS[extraStatus] ?? extraStatus}` : ''}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSetAmbient = async (tier: LightTier, note: string) => {
    await patchSceneCombat((latest) => ({ ...latest, ambientLight: tier }));
    await broadcastLog('system', `场景环境切换：${note}`, `全局底光已切换为【${lightTierLabel(tier)}】`);
  };

  const handleRegisterProp = async () => {
    if (!sceneReady || selection.length === 0) {
      await OBR.notification.show('请先在地图上选中 1 个道具/形状物件', 'WARNING');
      return;
    }
    setBusy(true);
    try {
      const targetId = selection[0];
      await OBR.scene.items.updateItems([targetId], (drafts) => {
        for (const d of drafts) {
          const prev = (d.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
          d.metadata[META_KEYS.ENV_TAG] = {
            ...prev,
            prop: {
              color: newPropColor,
              reinforced: newPropReinforced,
              hitsTaken: 0,
              destroyed: false,
              label: newPropLabel.trim() || d.name || '场地机制节点',
            },
          };
        }
      });
      await broadcastLog(
        'system',
        `登记场地机制道具：${newPropLabel}`,
        `${PROP_COLOR_META[newPropColor].label}${newPropReinforced ? '（加固：需 2 击 / 步枪单发直破）' : '（常规：1 击即破）'}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleHitProp = async (tp: TrackedProp, isRifleDirect: boolean) => {
    setBusy(true);
    try {
      const maxHits = tp.prop.reinforced ? 2 : 1;
      const nextHits = isRifleDirect ? maxHits : Math.min(maxHits, tp.prop.hitsTaken + 1);
      const destroyedNow = nextHits >= maxHits;

      await OBR.scene.items.updateItems([tp.id], (drafts) => {
        for (const d of drafts) {
          const prev = (d.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
          if (!prev.prop) continue;
          d.metadata[META_KEYS.ENV_TAG] = {
            ...prev,
            prop: {
              ...prev.prop,
              hitsTaken: nextHits,
              destroyed: destroyedNow,
            },
          };
        }
      });

      const colorMeta = PROP_COLOR_META[tp.prop.color];
      const spawnEffectDesc =
        tp.prop.onDestroySpawn === 'water'
          ? '爆裂涌水：原位生成 3×3 积水困难地形，并自动扑灭周边火海生出 20% 隐蔽蒸汽！'
          : tp.prop.onDestroySpawn === 'steam'
          ? '泄压喷汽：原位生成 3×3 蒸汽隐蔽区（20% 普通隐蔽失手率）！'
          : tp.prop.onDestroySpawn === 'fire'
          ? '破裂起火：原位生成 3×3 燃烧火海（1d6 + 着火）！'
          : colorMeta.effect;
      await broadcastLog(
        destroyedNow ? 'damage' : 'system',
        `场地道具【${tp.prop.label}】${destroyedNow ? '已被破坏！' : `受损 (${nextHits}/${maxHits})`}`,
        destroyedNow
          ? `${isRifleDirect ? '步枪直击一发贯破！' : ''}${spawnEffectDesc}`
          : '加固节点出现裂损，再承受 1 次攻击即彻底破坏'
      );

      if (destroyedNow && combat.active && combat.entries[combat.activeIndex]) {
        const actEntry = combat.entries[combat.activeIndex];
        if (actEntry.faction === 'pc') {
          const actTok = sceneTokens[actEntry.tokenId];
          const actProf = roster.characters[actEntry.charId];
          void recordCombatStat({
            tokenId: actEntry.tokenId,
            charId: actEntry.charId,
            name: actTok?.state.customName ?? actProf?.name ?? actTok?.name ?? '调查员',
            faction: 'pc',
            delta: { nodesDestroyed: 1 },
          });
        }
      }

      if (destroyedNow && tp.prop.color === 'orange_red') {
        await openMacroAoe(`橙红节点爆燃: ${tp.prop.label}`, '2d6');
      }
      if (destroyedNow && tp.prop.onDestroySpawn) {
        const hitItems = await OBR.scene.items.getItems([tp.id]).catch(() => []);
        if (hitItems[0]) {
          await spawnMediumOnObjectDestroyed(
            hitItems[0],
            tp.prop.onDestroySpawn,
            tp.prop.label
          ).catch(() => {});
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResetOrRemoveProp = async (tp: TrackedProp, remove: boolean) => {
    setBusy(true);
    try {
      await OBR.scene.items.updateItems([tp.id], (drafts) => {
        for (const d of drafts) {
          const prev = (d.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
          if (remove) {
            const copy = { ...prev };
            delete copy.prop;
            if (Object.keys(copy).length === 0) delete d.metadata[META_KEYS.ENV_TAG];
            else d.metadata[META_KEYS.ENV_TAG] = copy;
          } else if (prev.prop) {
            d.metadata[META_KEYS.ENV_TAG] = {
              ...prev,
              prop: { ...prev.prop, hitsTaken: 0, destroyed: false },
            };
          }
        }
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceDifficultTerrain = async (preset: DifficultTerrainPreset) => {
    if (!sceneReady) return;
    setBusy(true);
    try {
      const [dpi, vw, vh] = await Promise.all([
        OBR.scene.grid.getDpi(),
        OBR.viewport.getWidth(),
        OBR.viewport.getHeight(),
      ]);
      const center = await OBR.viewport.inverseTransformPoint({
        x: vw / 2,
        y: vh / 2,
      });
      const gx = Math.round(center.x / dpi - terrainSizeGrids / 2);
      const gy = Math.round(center.y / dpi - terrainSizeGrids / 2);
      const pos = {
        x: (gx + terrainSizeGrids / 2) * dpi,
        y: (gy + terrainSizeGrids / 2) * dpi,
      };
      const presetTerrainKind: EnvTagMetadata['terrainKind'] =
        preset.id === 'fire'
          ? 'burning'
          : preset.id === 'water' || preset.id === 'mud'
          ? 'water'
          : preset.id === 'smoke'
          ? 'gas'
          : 'difficult';
      const tile = buildImage(
        {
          width: 288,
          height: 288,
          mime: 'image/png',
          url: resolveAssetUrl(preset.file),
        },
        {
          dpi: 288,
          offset: { x: 144, y: 144 },
        }
      )
        .position(pos)
        .scale({ x: terrainSizeGrids, y: terrainSizeGrids })
        .layer('PROP')
        .name(`困难地形:${preset.label}`)
        .metadata({
          [META_KEYS.ENV_TAG]: {
            difficultTerrain: true,
            terrainKind: presetTerrainKind,
            terrainLabel: preset.label,
          } satisfies EnvTagMetadata,
        })
        .build();

      await OBR.scene.items.addItems([tile]);
      await OBR.player.select([tile.id]).catch(() => {});
      await broadcastLog(
        'system',
        `放置困难地形：${preset.label} (${terrainSizeGrids}×${terrainSizeGrids})`,
        '棋子移动经过或落入该区域将自动触发半速减速并禁用 5 尺快步'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleMarkSelectedDifficult = async () => {
    if (!sceneReady || selection.length === 0) {
      await OBR.notification.show('请先在地图上选中 1 个或多个物件/区域', 'WARNING');
      return;
    }
    setBusy(true);
    try {
      await OBR.scene.items.updateItems(selection, (drafts) => {
        for (const d of drafts) {
          const prev = (d.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
          const nextFlag = !prev.difficultTerrain;
          d.metadata[META_KEYS.ENV_TAG] = {
            ...prev,
            difficultTerrain: nextFlag,
            terrainLabel: prev.terrainLabel || d.name || '困难地形',
          };
        }
      });
      await OBR.notification.show(`已切换 ${selection.length} 个选中物件的困难地形标记`, 'INFO');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickTagSelectedShape = async (
    mode: 'difficult' | 'low_wall' | 'solid' | 'high_ground' | 'hiding_spot' | 'clear'
  ) => {
    if (!sceneReady || selection.length === 0) {
      await OBR.notification.show('请先用绘图工具画好图形（多边形/圆形）并选中它', 'WARNING');
      return;
    }
    setBusy(true);
    try {
      await OBR.scene.items.updateItems(selection, (drafts) => {
        for (const d of drafts) {
          if (mode === 'clear') {
            delete d.metadata[META_KEYS.ENV_TAG];
            continue;
          }
          const prev = (d.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
          const next: EnvTagMetadata = { ...prev };
          if (mode === 'difficult') {
            next.difficultTerrain = true;
            next.terrainKind = 'difficult';
            next.terrainLabel = next.terrainLabel || '自定义困难地形';
          } else if (mode === 'low_wall') {
            next.wallKind = 'low_wall';
            next.terrainLabel = next.terrainLabel || '自定义矮墙掩体';
          } else if (mode === 'solid') {
            next.wallKind = 'solid';
            next.terrainLabel = next.terrainLabel || '自定义实心墙';
          } else if (mode === 'high_ground') {
            next.terrainKind = 'high_ground';
            next.terrainLabel = next.terrainLabel || '自定义高台';
          } else if (mode === 'hiding_spot') {
            next.terrainKind = 'hiding_spot';
            next.wallKind = 'low_wall';
            next.terrainLabel = next.terrainLabel || '自定义躲藏点';
          }
          d.metadata[META_KEYS.ENV_TAG] = next;
          // 自定义描边区域默认对玩家隐藏（仅 KP 可见，不破坏地图原画美感）
          if (d.layer === 'DRAWING') {
            d.visible = false;
          }
        }
      });
      const labelMap: Record<typeof mode, string> = {
        difficult: '困难地形',
        low_wall: '矮墙掩体',
        solid: '实心墙',
        high_ground: '高台',
        hiding_spot: '躲藏点',
        clear: '已清除地形标记',
      };
      await OBR.notification.show(
        `已为 ${selection.length} 个自定义描边图形设为【${labelMap[mode]}】`,
        'INFO'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOpenFallDamageModal = async () => {
    const firstTok = selectedTrackedTokens[0];
    if (!firstTok) {
      await OBR.notification.show('请先在地图上选中 1 枚已绑定棋子', 'WARNING');
      return;
    }
    await openExtensionModal('fall_damage', {
      tokenId: firstTok.id,
      heightFeet: '10',
      reason: '手动高空坠落结算',
    });
  };

  const handleClearTempBattleTerrain = async () => {
    if (!sceneReady) return;
    setBusy(true);
    try {
      const tempRe = /火海|燃烧|积水区|水泵|蒸汽|浓烟|散落弹珠|干粉|困难地形:/;
      const items = await OBR.scene.items.getItems((it) => {
        const tag = it.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
        const name = `${it.name ?? ''} ${tag?.terrainLabel ?? ''}`;
        if (
          !tag?.difficultTerrain &&
          tag?.terrainKind !== 'gas' &&
          tag?.terrainKind !== 'burning' &&
          tag?.terrainKind !== 'water'
        ) {
          return false;
        }
        return tempRe.test(name);
      });
      if (items.length === 0) {
        await OBR.notification.show('当前场景没有临时战斗地形（火海/积水/弹珠/蒸汽）', 'INFO');
        return;
      }
      await OBR.scene.items.deleteItems(items.map((it) => it.id));
      await broadcastLog(
        'system',
        '清理临时战斗地形',
        `已清理 ${items.length} 处战斗临时生成的火海/积水/弹珠/蒸汽，地图常驻地形完好保留`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleClearDifficultTerrain = async () => {
    if (!sceneReady) return;
    setBusy(true);
    try {
      const items = await OBR.scene.items.getItems(isDifficultTerrainItem);
      if (items.length === 0) return;
      const toDelete = items
        .filter((it) => it.layer === 'PROP' && (it.name ?? '').startsWith('困难地形:'))
        .map((it) => it.id);
      const toUntag = items
        .filter((it) => !toDelete.includes(it.id))
        .map((it) => it.id);
      if (toDelete.length > 0) {
        await OBR.scene.items.deleteItems(toDelete);
      }
      if (toUntag.length > 0) {
        await OBR.scene.items.updateItems(toUntag, (drafts) => {
          for (const d of drafts) {
            const prev = (d.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
            const copy = { ...prev };
            delete copy.difficultTerrain;
            delete copy.terrainLabel;
            if (Object.keys(copy).length === 0) delete d.metadata[META_KEYS.ENV_TAG];
            else d.metadata[META_KEYS.ENV_TAG] = copy;
          }
        });
      }
      await broadcastLog('system', '清空困难地形', `已清理场景内 ${items.length} 处困难地形`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportMapLayout = async () => {
    if (!sceneReady) return;
    setBusy(true);
    try {
      const layout = await exportSceneMapLayout();
      const text = JSON.stringify(layout, null, 2);
      setBlueprintJson(text);
      setBlueprintMsg(
        `已导出 ${layout.maps.length} 张地图布局（含 ${layout.totalFogItems} 条墙体、${layout.totalEnvTaggedItems} 处环境标记）`
      );
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // ignore clipboard denial in iframe
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApplyBlueprint = async () => {
    if (!sceneReady || !blueprintJson.trim()) return;
    setBusy(true);
    try {
      const parsed = JSON.parse(blueprintJson) as TerrainBlueprintDoc;
      const res = await applyTerrainBlueprint(parsed);
      const missText = res.missingMaps.length > 0 ? `；未匹配地图：${res.missingMaps.join(', ')}` : '';
      const msg = `蓝图【${parsed.blueprintId}】铺设完成：新建 ${res.created} 处（覆盖旧 ${res.replaced} 处）${missText}`;
      setBlueprintMsg(msg);
      await broadcastLog('system', '批量铺设场地地形蓝图', msg);
    } catch (err) {
      setBlueprintMsg(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleClearBlueprints = async () => {
    if (!sceneReady) return;
    setBusy(true);
    try {
      let targetId: string | undefined;
      try {
        const parsed = JSON.parse(blueprintJson) as Partial<TerrainBlueprintDoc>;
        if (parsed?.blueprintId) targetId = parsed.blueprintId;
      } catch {
        // clear all blueprint items if textarea is empty/non-blueprint
      }
      const removed = await clearTerrainBlueprint(targetId);
      setBlueprintMsg(`已清理 ${removed} 处蓝图地形${targetId ? `（${targetId}）` : '（全部蓝图）'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <section className="card stack-sm">
        <div className="card-title-row">
          <span>困难地形放置（踩入自动半速）</span>
          <span className="muted">场上 {difficultCount} 处</span>
        </div>

        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <div className="form-row">
            <label>尺寸</label>
            <select
              value={terrainSizeGrids}
              onChange={(e) => setTerrainSizeGrids(Number(e.target.value) as 1 | 2 | 3)}
            >
              <option value={1}>1×1 格</option>
              <option value={2}>2×2 格</option>
              <option value={3}>3×3 格</option>
            </select>
          </div>
          <div className="pill-row">
            <button
              type="button"
              className="btn-xs"
              disabled={busy || !sceneReady}
              onClick={() => void handleMarkSelectedDifficult()}
            >
              选中切换困难
            </button>
            <button
              type="button"
              className="btn-xs"
              disabled={busy || !sceneReady}
              title="仅删除战斗中临时生成的火海、积水、散落弹珠与蒸汽区，不误删地图原有常驻地形"
              onClick={() => void handleClearTempBattleTerrain()}
            >
              清临时地形
            </button>
            <button
              type="button"
              className="btn-xs danger"
              disabled={busy || !sceneReady || difficultCount === 0}
              title="警告：将清空包括地图常驻困难地形在内的全部困难地形标记"
              onClick={() => void handleClearDifficultTerrain()}
            >
              清空全部({difficultCount})
            </button>
          </div>
        </div>

        <div className="btn-grid">
          {DIFFICULT_TERRAIN_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={busy || !sceneReady}
              onClick={() => void handlePlaceDifficultTerrain(preset)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                justifyContent: 'flex-start',
                padding: '3px 6px',
              }}
            >
              <img
                src={resolveAssetUrl(preset.file)}
                alt={preset.label}
                width={20}
                height={20}
                style={{ imageRendering: 'pixelated', background: '#3a3840' }}
              />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
        <div className="muted">
          点击即可在当前视野中心生成困难地形（可自由拖动或拉伸）；棋子走入或拖入该区域将自动触发半速减速。
        </div>
      </section>

      <section className="card stack-sm">
        <div className="card-title-row">
          <span>地形连锁快捷宏</span>
          <span className="muted">已选 {selectedTrackedTokens.length} 棋子</span>
        </div>

        <div className="btn-grid">
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => void openMacroAoeForMedium('燃气/粉尘爆燃', '2d6', 'gas')}
          >
            气雾爆燃 (2d6 范围闪避)
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => void openMacroAoeForMedium('积水漏电导电', '1d8', 'water')}
          >
            积水导电 (1d8 范围闪避)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyDirectHazard('易燃物着火', '1d6', 'burning')}
          >
            选中着火 (1d6+着火)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyDirectHazard('高压电击', '1d8', 'dazed')}
          >
            直接电击 (1d8+晕眩1轮)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyDirectHazard('高空坠落/重物砸击', '1d6', 'prone')}
          >
            砸击/坠落 (1d6+俯卧)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void broadcastLog(
                'status',
                '战场烟雾/粉尘弥漫',
                '烟雾区视同 20% 普通隐蔽（浓烟 50% 全隐蔽），请攻方在检定栏手动选择对应隐蔽'
              )
            }
          >
            广播浓烟隐蔽
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExtinguishWithSteam()}
          >
            火遇积水 (灭火+蒸汽)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const dur = rollDiceFormula('1d3').total;
              void applyDirectHazard(`油酒引燃(燃${dur}轮·常光)`, '1d6', 'burning');
            }}
          >
            油酒引燃 (1d3轮+着火)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyDirectHazard('推撞撞墙', '1d4')}
          >
            推撞撞墙 (1d4)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyDirectHazard('强力撞墙', '1d6', 'dazed')}
          >
            强力撞墙 (1d6+晕眩)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyDirectHazard('推撞生物互撞', '1d3')}
          >
            推撞互撞 (选中各1d3)
          </button>
        </div>

        <div className="sub-heading">圆形范围瞄准（地图选点 → 自动拉起范围闪避）</div>
        <div className="form-row">
          <input
            value={circleSource}
            onChange={(e) => setCircleSource(e.target.value)}
            style={{ flex: 1, minWidth: 90 }}
            placeholder="范围事件名称"
          />
          <select
            value={circleRadiusGrids}
            onChange={(e) => setCircleRadiusGrids(Number(e.target.value))}
          >
            <option value={2}>10尺(2格)</option>
            <option value={3}>15尺(3格)</option>
            <option value={4}>20尺(4格)</option>
          </select>
          <input
            value={circleDamage}
            onChange={(e) => setCircleDamage(e.target.value)}
            style={{ width: 52 }}
            placeholder="2d6"
          />
          <button
            type="button"
            className="btn-xs danger"
            disabled={busy || !sceneReady}
            onClick={() =>
              void activateAoeCircleTool({
                radiusGrids: circleRadiusGrids,
                sourceLabel: circleSource.trim() || '圆形范围冲击',
                damage: circleDamage.trim() || '2d6',
              })
            }
          >
            选点引爆
          </button>
        </div>

        <div className="sub-heading">场景电力 / 光照一键事件</div>
        <div className="pill-row">
          <button
            type="button"
            className="btn-xs danger"
            onClick={() => void handleSetAmbient('dark', '切断总闸 · 全场断电')}
          >
            断电(切黑暗)
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={() => void handleSetAmbient('dim', '备用应急灯亮起')}
          >
            应急灯(切昏暗)
          </button>
          <button
            type="button"
            className="btn-xs accent"
            onClick={() => void handleSetAmbient('normal', '常规照明恢复')}
          >
            复电(切常光)
          </button>
          <button
            type="button"
            className="btn-xs accent"
            onClick={() => void handleSetAmbient('bright', '强光探照/照明弹覆盖')}
          >
            强光(禁潜行)
          </button>
        </div>
      </section>

      <section className="card stack-sm">
        <div className="card-title-row">
          <span>三色场地机制道具 ({propsList.length})</span>
        </div>

        <div className="form-row">
          <input
            value={newPropLabel}
            onChange={(e) => setNewPropLabel(e.target.value)}
            style={{ flex: 1 }}
            placeholder="节点名称（如配电箱/油桶）"
          />
          <select
            value={newPropColor}
            onChange={(e) => setNewPropColor(e.target.value as PropColor)}
          >
            <option value="orange_red">橙红(易爆)</option>
            <option value="yellow_white">黄白(电源/机械)</option>
            <option value="cyan_purple">青紫(神秘节点)</option>
          </select>
        </div>
        <div className="form-row" style={{ justifyContent: 'space-between' }}>
          <label className="feat-check">
            <input
              type="checkbox"
              checked={newPropReinforced}
              onChange={(e) => setNewPropReinforced(e.target.checked)}
            />
            <span>加固节点 (常规需2击 / 步枪1击直破)</span>
          </label>
          <button
            type="button"
            className="btn-xs accent"
            disabled={busy || selection.length === 0}
            onClick={() => void handleRegisterProp()}
          >
            绑定选中物件
          </button>
        </div>

        {propsList.length === 0 ? (
          <div className="muted">在地图上选中任意道具/图标后，点击「绑定选中物件」即可追踪。</div>
        ) : (
          <div className="stack-sm">
            {propsList.map((tp) => {
              const meta = PROP_COLOR_META[tp.prop.color];
              const maxHits = tp.prop.reinforced ? 2 : 1;
              return (
                <div key={tp.id} className="roster-card">
                  <div className="roster-top">
                    <strong>
                      {tp.prop.label}{' '}
                      <span className={`mini-tag ${meta.tag}`}>{meta.label.split('·')[0]}</span>
                    </strong>
                    <span className="muted">
                      {tp.prop.destroyed ? '已破坏' : `受击 ${tp.prop.hitsTaken}/${maxHits}`}
                    </span>
                  </div>
                  <div className="roster-meta">
                    {tp.prop.onDestroySpawn === 'water'
                      ? '打爆原位生成 3×3 积水困难地形，并自动扑灭周边火海生 20% 隐蔽蒸汽'
                      : tp.prop.onDestroySpawn === 'steam'
                      ? '打爆原位生成 3×3 蒸汽隐蔽区（20% 普通隐蔽失手）'
                      : tp.prop.onDestroySpawn === 'fire'
                      ? '打爆原位生成 3×3 燃烧火海区（1d6 + 着火）'
                      : meta.effect}
                  </div>
                  <div className="pill-row" style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn-xs danger"
                      disabled={busy || tp.prop.destroyed}
                      onClick={() => void handleHitProp(tp, false)}
                    >
                      常规+1击
                    </button>
                    <button
                      type="button"
                      className="btn-xs danger"
                      disabled={busy || tp.prop.destroyed}
                      onClick={() => void handleHitProp(tp, true)}
                    >
                      步枪直破
                    </button>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        void focusViewportOnToken(tp.id, { force: true, showTurnRing: false });
                        void OBR.player.select([tp.id]).catch(() => {});
                      }}
                    >
                      定位
                    </button>
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={busy}
                      onClick={() => void handleResetOrRemoveProp(tp, false)}
                    >
                      复原
                    </button>
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={busy}
                      onClick={() => void handleResetOrRemoveProp(tp, true)}
                    >
                      移除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card stack-sm">
        <div className="card-title-row">
          <span>自定义地形标注 & 高空坠落</span>
          <span className="muted">支持多边形 / 圆形</span>
        </div>
        <div className="muted">
          用绘图工具（多边形 / 圆形）圈出地形后，选中并点击下方按钮设置属性：
        </div>
        <div className="pill-row">
          <button
            type="button"
            className="btn-xs"
            disabled={busy || !sceneReady || selection.length === 0}
            onClick={() => void handleQuickTagSelectedShape('difficult')}
          >
            标为困难地形
          </button>
          <button
            type="button"
            className="btn-xs"
            disabled={busy || !sceneReady || selection.length === 0}
            onClick={() => void handleQuickTagSelectedShape('low_wall')}
          >
            标为矮墙
          </button>
          <button
            type="button"
            className="btn-xs"
            disabled={busy || !sceneReady || selection.length === 0}
            onClick={() => void handleQuickTagSelectedShape('solid')}
          >
            标为实心墙
          </button>
          <button
            type="button"
            className="btn-xs"
            disabled={busy || !sceneReady || selection.length === 0}
            onClick={() => void handleQuickTagSelectedShape('high_ground')}
          >
            标为高台
          </button>
          <button
            type="button"
            className="btn-xs"
            disabled={busy || !sceneReady || selection.length === 0}
            onClick={() => void handleQuickTagSelectedShape('hiding_spot')}
          >
            标为躲藏点
          </button>
          <button
            type="button"
            className="btn-xs danger"
            disabled={busy || !sceneReady || selection.length === 0}
            onClick={() => void handleQuickTagSelectedShape('clear')}
          >
            清除标记
          </button>
        </div>
        <div className="pill-row">
          <button
            type="button"
            className="btn-xs accent"
            disabled={busy || !sceneReady || selectedTrackedTokens.length === 0}
            onClick={() => void handleOpenFallDamageModal()}
          >
            高空坠落结算（选中棋子）
          </button>
        </div>
      </section>

      <section className="card stack-sm">
        <div className="card-title-row">
          <span>场景地图坐标与蓝图批量布图</span>
          <span className="muted">KP 专用</span>
        </div>
        <div className="pill-row">
          <button
            type="button"
            className="btn-xs"
            disabled={busy || !sceneReady}
            onClick={() => void handleExportMapLayout()}
          >
            导出地图坐标
          </button>
          <button
            type="button"
            className="btn-xs accent"
            disabled={busy || !sceneReady || !blueprintJson.trim()}
            onClick={() => void handleApplyBlueprint()}
          >
            批量应用蓝图
          </button>
          <button
            type="button"
            className="btn-xs danger"
            disabled={busy || !sceneReady}
            onClick={() => void handleClearBlueprints()}
          >
            清空蓝图地形
          </button>
        </div>
        <textarea
          rows={5}
          value={blueprintJson}
          onChange={(e) => setBlueprintJson(e.target.value)}
          placeholder="点击「导出地图坐标」读取当前场景地图尺寸与 FOG 墙统计，或粘贴地形蓝图 JSON 一键批量铺设..."
          style={{ width: '100%', fontFamily: 'Consolas, monospace', fontSize: 10.5 }}
        />
        {blueprintMsg && <div className="muted">{blueprintMsg}</div>}
      </section>
    </div>
  );
}