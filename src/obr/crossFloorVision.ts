import OBR, { buildLight, type Item } from '@owlbear-rodeo/sdk';
import { extractSceneEnvironment } from '../geometry/parasiticAdapter';
import {
  computeCrossFloorVisionProjections,
  type CrossFloorVisionProjection,
  type CrossFloorVisionTokenInput,
} from '../geometry/floorDistance';
import { META_KEYS, type TokenCombatMetadata } from '../types/metadata';

const CROSS_FLOOR_VISION_PREF_KEY = 'mzb_cross_floor_vision_v1';
const CROSS_FLOOR_VISION_ID_PREFIX = 'mzb_cfv_';

export function isCrossFloorVisionEnabled(): boolean {
  try {
    return localStorage.getItem(CROSS_FLOOR_VISION_PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setCrossFloorVisionEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CROSS_FLOOR_VISION_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function readLocalClaimedChars(): string[] {
  try {
    const rid = OBR.room.id || 'default';
    const raw = localStorage.getItem(`mzb_claimed_chars_${rid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function isLocalPreviewPcMode(): boolean {
  try {
    return localStorage.getItem('mzb_gm_preview_pc') === '1';
  } catch {
    return false;
  }
}

interface ActiveLocalLightRecord {
  x: number;
  y: number;
  radiusPx: number;
}

/**
 * 启动客户端本地 Dynamic Fog 跨楼层视野自动投影守卫（GM 与 PL 端均运行）：
 * - 基于 OBR 原生 `buildLight()` + `OBR.scene.local`（零网络写盘，原生受下层 Dynamic Fog 墙体遮挡）；
 * - 树屋 3F 全域（望远镜台 22 格 / 普通 16 格）、2F 南侧阳台(14 格)/北窗边(12 格)、1F 吊桥/八角凉亭/露台(12 格)
 *   会自动向白天后院精确镜像投影坐标生成透明不可选的 PRIMARY 动态视野光；
 * - 真 PL 端严格只为自己认领（或本人创建）的 PC 生成视野光，绝不向室内其他 PL 泄露战争迷雾；
 * - 离开俯瞰区、下楼、目盲或关闭开关时自动销毁本地光源。
 */
export function startCrossFloorVisionWatcher(role: 'GM' | 'PLAYER', myPlayerId: string): void {
  const activeRecords = new Map<string, ActiveLocalLightRecord>();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let syncing = false;
  let rerunPending = false;
  let lastSceneItems: Item[] | null = null;

  const clearAllLocalVisionLights = async (): Promise<void> => {
    try {
      const ready = await OBR.scene.isReady();
      if (!ready) {
        activeRecords.clear();
        return;
      }
      const existingLocal = await OBR.scene.local.getItems(
        (it) =>
          it.id.startsWith(CROSS_FLOOR_VISION_ID_PREFIX) ||
          Boolean(it.metadata?.[META_KEYS.CROSS_FLOOR_VISION])
      );
      if (existingLocal.length > 0) {
        await OBR.scene.local.deleteItems(existingLocal.map((it) => it.id));
      }
      activeRecords.clear();
    } catch {
      // ignore cleanup errors
    }
  };

  const syncOnce = async (providedItems?: Item[]): Promise<void> => {
    if (syncing) {
      rerunPending = true;
      return;
    }
    syncing = true;
    try {
      const ready = await OBR.scene.isReady();
      if (!ready) {
        activeRecords.clear();
        return;
      }
      if (!isCrossFloorVisionEnabled()) {
        if (activeRecords.size > 0) {
          await clearAllLocalVisionLights();
        }
        return;
      }

      const [items, dpi] = await Promise.all([
        providedItems ? Promise.resolve(providedItems) : OBR.scene.items.getItems(),
        OBR.scene.grid.getDpi().catch(() => 150),
      ]);
      lastSceneItems = items;
      const safeDpi = Math.max(10, dpi);
      const env = extractSceneEnvironment(items, safeDpi);
      const floorZones = env.floorZones ?? [];

      if (floorZones.length < 2) {
        if (activeRecords.size > 0) {
          await clearAllLocalVisionLights();
        }
        return;
      }

      const effectiveGm = role === 'GM' && !isLocalPreviewPcMode();
      const claimed = readLocalClaimedChars();

      const candidateTokens: CrossFloorVisionTokenInput[] = [];
      for (const it of items) {
        if (it.layer !== 'CHARACTER' || it.visible === false) continue;
        const st = it.metadata?.[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
        if (st && st.version === 1) {
          if (st.faction === 'enemy' || st.hp <= 0) continue;
          const isBlinded = st.statuses.some((s) => s.id === 'blinded');
          if (isBlinded) continue;
          const allowed = effectiveGm
            ? true
            : claimed.length > 0
              ? claimed.includes(st.charId)
              : it.createdUserId === myPlayerId;
          if (!allowed) continue;
          candidateTokens.push({
            tokenId: it.id,
            position: it.position,
            faction: st.faction,
            hp: st.hp,
            blinded: false,
          });
        } else if (!effectiveGm && it.createdUserId === myPlayerId) {
          // 未绑定战斗状态但属于当前玩家的自由棋子也可正常触发俯瞰视野
          candidateTokens.push({
            tokenId: it.id,
            position: it.position,
            faction: 'pc',
            hp: 10,
            blinded: false,
          });
        }
      }

      const desiredList = computeCrossFloorVisionProjections({
        tokens: candidateTokens,
        floorZones,
        floorLinks: env.floorLinks,
        dpi: safeDpi,
      });

      const desiredById = new Map<string, CrossFloorVisionProjection>();
      for (const p of desiredList) {
        desiredById.set(p.id, p);
      }

      const existingLocal = await OBR.scene.local.getItems(
        (it) =>
          it.id.startsWith(CROSS_FLOOR_VISION_ID_PREFIX) ||
          Boolean(it.metadata?.[META_KEYS.CROSS_FLOOR_VISION])
      );
      const existingIds = new Set(existingLocal.map((it) => it.id));

      const toDelete: string[] = [];
      for (const id of existingIds) {
        if (!desiredById.has(id)) {
          toDelete.push(id);
        }
      }

      const toAdd: ReturnType<ReturnType<typeof buildLight>['build']>[] = [];
      const toUpdate: Array<{ id: string; proj: CrossFloorVisionProjection; radiusPx: number }> = [];

      for (const [id, proj] of desiredById.entries()) {
        const radiusPx = Math.round(proj.rangeGrids * safeDpi);
        if (!existingIds.has(id)) {
          const lightItem = buildLight()
            .id(id)
            .name(`跨层俯瞰视野 (${proj.reason})`)
            .position(proj.destPos)
            .attenuationRadius(radiusPx)
            .sourceRadius(Math.max(18, Math.round(safeDpi * 0.35)))
            .falloff(0.85)
            .innerAngle(360)
            .outerAngle(360)
            .lightType('PRIMARY')
            .layer('FOG')
            .visible(true)
            .locked(true)
            .disableHit(true)
            .metadata({
              [META_KEYS.CROSS_FLOOR_VISION]: {
                sourceTokenId: proj.sourceTokenId,
                targetFloorId: proj.targetFloorId,
                rangeGrids: proj.rangeGrids,
                reason: proj.reason,
              },
            })
            .build();
          toAdd.push(lightItem);
          activeRecords.set(id, { x: proj.destPos.x, y: proj.destPos.y, radiusPx });
        } else {
          const prev = activeRecords.get(id);
          const moved =
            !prev ||
            Math.hypot(proj.destPos.x - prev.x, proj.destPos.y - prev.y) >= 4 ||
            Math.abs(radiusPx - prev.radiusPx) >= 4;
          if (moved) {
            toUpdate.push({ id, proj, radiusPx });
          }
        }
      }

      if (toDelete.length > 0) {
        await OBR.scene.local.deleteItems(toDelete);
        for (const id of toDelete) {
          activeRecords.delete(id);
        }
      }

      if (toAdd.length > 0) {
        await OBR.scene.local.addItems(toAdd);
      }

      if (toUpdate.length > 0) {
        const updateMap = new Map(toUpdate.map((u) => [u.id, u]));
        await OBR.scene.local.updateItems(
          toUpdate.map((u) => u.id),
          (drafts) => {
            for (const d of drafts) {
              const entry = updateMap.get(d.id);
              if (!entry) continue;
              d.position = entry.proj.destPos;
              if ('attenuationRadius' in d) {
                (d as { attenuationRadius: number }).attenuationRadius = entry.radiusPx;
              }
              d.metadata[META_KEYS.CROSS_FLOOR_VISION] = {
                sourceTokenId: entry.proj.sourceTokenId,
                targetFloorId: entry.proj.targetFloorId,
                rangeGrids: entry.proj.rangeGrids,
                reason: entry.proj.reason,
              };
            }
          }
        );
        for (const u of toUpdate) {
          activeRecords.set(u.id, {
            x: u.proj.destPos.x,
            y: u.proj.destPos.y,
            radiusPx: u.radiusPx,
          });
        }
      }
    } catch {
      // ignore transient OBR sync errors
    } finally {
      syncing = false;
      if (rerunPending) {
        rerunPending = false;
        void syncOnce(lastSceneItems ?? undefined);
      }
    }
  };

  const scheduleSync = (items?: Item[], delayMs = 180) => {
    if (items) lastSceneItems = items;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void syncOnce(items);
    }, delayMs);
  };

  void syncOnce();

  OBR.scene.onReadyChange((ready) => {
    activeRecords.clear();
    lastSceneItems = null;
    if (ready) {
      scheduleSync(undefined, 250);
    }
  });

  OBR.scene.items.onChange((items) => {
    scheduleSync(items, 180);
  });

  // 响应本地开关、认领角色切换与 GM 预览 PC 模式切换
  window.addEventListener('storage', (ev) => {
    if (
      ev.key === CROSS_FLOOR_VISION_PREF_KEY ||
      ev.key === 'mzb_gm_preview_pc' ||
      (ev.key && ev.key.startsWith('mzb_claimed_chars_'))
    ) {
      scheduleSync(undefined, 60);
    }
  });
}
