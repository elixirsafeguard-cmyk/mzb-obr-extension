import { vi } from 'vitest';
import {
  META_KEYS,
  type CharacterProfile,
  type RoomRosterMetadata,
  type SceneCombatMetadata,
  type TokenCombatMetadata,
} from '../src/types/metadata';
import type { BroadcastPayload } from '../src/types/broadcast';
import { createEmptyRoster, createEmptySceneCombat, createFreshTurnState } from '../src/rules/constants';
import { hydrateRosterFromRaw } from '../src/rules/rosterCodec';

export interface VirtualItem {
  id: string;
  name: string;
  type: string;
  layer: string;
  position: { x: number; y: number };
  rotation: number;
  scale: { x: number; y: number };
  attachedTo?: string;
  disableAttachmentBehavior?: string[];
  metadata: Record<string, unknown>;
}

export interface TimelineRecord {
  seq: number;
  kind: 'token_write' | 'room_write' | 'scene_write' | 'broadcast';
  tokenId?: string;
  hpAfter?: number;
  dyingCheckCountAfter?: number;
  broadcastType?: string;
  payload?: unknown;
}

/**
 * 内存虚拟枭熊沙盒（Virtual OBR Harness）：
 * 在 Node/Vitest 内存中真实维护 room.metadata、scene.metadata、scene.items 与 broadcast 队列，
 * 并记录所有落盘与广播的精确序号，用于无浏览器全自动端到端战斗轮回归测试。
 */
export class VirtualObrHarness {
  roomMetadata: Record<string, unknown> = {};
  sceneMetadata: Record<string, unknown> = {};
  items = new Map<string, VirtualItem>();
  broadcasts: BroadcastPayload[] = [];
  timeline: TimelineRecord[] = [];
  notifications: Array<{ message: string; variant?: string }> = [];
  gridDpi = 150;
  private seqCounter = 0;
  private broadcastListeners = new Map<string, Array<(ev: { data: unknown }) => void>>();

  reset(): void {
    this.roomMetadata = {
      [META_KEYS.ROOM_ROSTER]: createEmptyRoster(),
    };
    this.sceneMetadata = {
      [META_KEYS.SCENE_COMBAT]: createEmptySceneCombat(),
    };
    this.items.clear();
    this.broadcasts = [];
    this.timeline = [];
    this.notifications = [];
    this.seqCounter = 0;
    this.broadcastListeners.clear();
  }

  seedRoster(profiles: CharacterProfile[]): RoomRosterMetadata {
    const roster = createEmptyRoster();
    for (const p of profiles) {
      roster.characters[p.id] = structuredClone(p);
    }
    this.roomMetadata[META_KEYS.ROOM_ROSTER] = roster;
    return roster;
  }

  seedSceneCombat(combat: SceneCombatMetadata): void {
    this.sceneMetadata[META_KEYS.SCENE_COMBAT] = structuredClone(combat);
  }

  addToken(params: {
    id: string;
    name: string;
    position?: { x: number; y: number };
    state: TokenCombatMetadata;
  }): VirtualItem {
    const item: VirtualItem = {
      id: params.id,
      name: params.name,
      type: 'IMAGE',
      layer: 'CHARACTER',
      position: params.position ?? { x: 0, y: 0 },
      rotation: 0,
      scale: { x: 1, y: 1 },
      metadata: {
        [META_KEYS.TOKEN_STATE]: structuredClone(params.state),
      },
    };
    this.items.set(item.id, item);
    return item;
  }

  getTokenState(tokenId: string): TokenCombatMetadata {
    const item = this.items.get(tokenId);
    if (!item) throw new Error(`Virtual token not found: ${tokenId}`);
    const st = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
    if (!st) throw new Error(`Token ${tokenId} has no TOKEN_STATE metadata`);
    return st;
  }

  getRoster(): RoomRosterMetadata {
    return hydrateRosterFromRaw(this.roomMetadata[META_KEYS.ROOM_ROSTER]) ?? createEmptyRoster();
  }

  getSceneCombat(): SceneCombatMetadata {
    return (
      (this.sceneMetadata[META_KEYS.SCENE_COMBAT] as SceneCombatMetadata) ??
      createEmptySceneCombat()
    );
  }

  /**
   * 校验全局战斗不变量：
   * 1) 0 <= hp <= maxHp
   * 2) hp > 0 绝不残留 dying 或 paralyzed
   * 3) PC/非敌方 hp === 0 且曾受实质伤害时必须具备 dying + paralyzed
   * 4) redBladeStacks 落在 [0, 3]
   * 5) stress >= 0 且 stressPeak >= stress
   * 6) 若角色已受实质伤害且曾武装达摩克里斯，名册绝不可仍停留在 armed
   */
  assertGlobalInvariants(armedCharIdsAtStart: Set<string> = new Set()): void {
    const roster = this.getRoster();
    for (const [id, item] of this.items.entries()) {
      const st = item.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
      if (!st) continue;

      if (st.hp < 0 || st.hp > st.maxHp) {
        throw new Error(`Invariant violated on ${id}: hp=${st.hp} out of [0, ${st.maxHp}]`);
      }
      const statusIds = new Set(st.statuses.map((s) => s.id));
      if (st.hp > 0 && (statusIds.has('dying') || statusIds.has('paralyzed'))) {
        throw new Error(
          `Invariant violated on ${id}: hp=${st.hp} > 0 but still has dying/paralyzed (${[...statusIds].join(',')})`
        );
      }
      if (st.faction !== 'enemy' && st.hp === 0 && st.tookRealHpDamageThisCombat) {
        if (!statusIds.has('dying') || !statusIds.has('paralyzed')) {
          throw new Error(
            `Invariant violated on ${id}: PC at 0 HP missing dying/paralyzed (${[...statusIds].join(',')})`
          );
        }
      }
      if (st.redBladeStacks < 0 || st.redBladeStacks > 3) {
        throw new Error(`Invariant violated on ${id}: redBladeStacks=${st.redBladeStacks}`);
      }
      if (st.stress < 0 || st.stressPeak < st.stress) {
        throw new Error(
          `Invariant violated on ${id}: stress=${st.stress}, stressPeak=${st.stressPeak}`
        );
      }

      if (st.tookRealHpDamageThisCombat && armedCharIdsAtStart.has(st.charId)) {
        const prof = roster.characters[st.charId];
        if (prof && prof.damocles === 'armed') {
          throw new Error(
            `Invariant violated on ${id} (${st.charId}): took real HP damage while damocles remained 'armed'`
          );
        }
      }
    }
  }

  /** 构建可注入 vi.mock('@owlbear-rodeo/sdk') 的完整 OBR Mock 对象 */
  createObrMock() {
    return {
      isAvailable: true,
      onReady: (cb: () => void) => cb(),
      room: {
        id: 'virtual-obr-room',
        getMetadata: vi.fn(async () => structuredClone(this.roomMetadata)),
        setMetadata: vi.fn(async (patch: Record<string, unknown>) => {
          this.roomMetadata = { ...this.roomMetadata, ...structuredClone(patch) };
          this.timeline.push({
            seq: ++this.seqCounter,
            kind: 'room_write',
          });
        }),
        onMetadataChange: vi.fn(() => () => {}),
      },
      player: {
        getId: vi.fn(async () => 'gm-tester'),
        getName: vi.fn(async () => 'VirtualKP'),
        getRole: vi.fn(async () => 'GM'),
        getSelection: vi.fn(async () => []),
        onChange: vi.fn(() => () => {}),
      },
      notification: {
        show: vi.fn(async (message: string, variant?: string) => {
          this.notifications.push({ message, variant });
        }),
      },
      popover: {
        open: vi.fn(async () => {}),
        close: vi.fn(async () => {}),
      },
      broadcast: {
        sendMessage: vi.fn(async (channel: string, payload: unknown) => {
          const cloned = structuredClone(payload) as BroadcastPayload;
          this.broadcasts.push(cloned);
          this.timeline.push({
            seq: ++this.seqCounter,
            kind: 'broadcast',
            broadcastType:
              cloned && typeof cloned === 'object' && 'type' in cloned
                ? String(cloned.type)
                : 'unknown',
            payload: cloned,
          });
          const listeners = this.broadcastListeners.get(channel) ?? [];
          for (const fn of listeners) {
            fn({ data: cloned });
          }
        }),
        onMessage: vi.fn((channel: string, cb: (ev: { data: unknown }) => void) => {
          const list = this.broadcastListeners.get(channel) ?? [];
          list.push(cb);
          this.broadcastListeners.set(channel, list);
          return () => {
            const arr = this.broadcastListeners.get(channel) ?? [];
            const idx = arr.indexOf(cb);
            if (idx >= 0) arr.splice(idx, 1);
          };
        }),
      },
      scene: {
        isReady: vi.fn(async () => true),
        onReadyChange: vi.fn(() => () => {}),
        getMetadata: vi.fn(async () => structuredClone(this.sceneMetadata)),
        setMetadata: vi.fn(async (patch: Record<string, unknown>) => {
          this.sceneMetadata = { ...this.sceneMetadata, ...structuredClone(patch) };
          this.timeline.push({
            seq: ++this.seqCounter,
            kind: 'scene_write',
          });
        }),
        onMetadataChange: vi.fn(() => () => {}),
        grid: {
          getDpi: vi.fn(async () => this.gridDpi),
          onChange: vi.fn(() => () => {}),
        },
        items: {
          getItems: vi.fn(async (filter?: string[] | ((item: VirtualItem) => boolean)) => {
            const all = [...this.items.values()];
            if (!filter) return all.map((x) => structuredClone(x));
            if (Array.isArray(filter)) {
              const idSet = new Set(filter);
              return all.filter((x) => idSet.has(x.id)).map((x) => structuredClone(x));
            }
            return all.filter(filter).map((x) => structuredClone(x));
          }),
          updateItems: vi.fn(async (ids: string[], updater: (drafts: VirtualItem[]) => void) => {
            const targets = ids
              .map((id) => this.items.get(id))
              .filter((x): x is VirtualItem => Boolean(x))
              .map((x) => structuredClone(x));
            updater(targets);
            for (const updated of targets) {
              this.items.set(updated.id, updated);
              const st = updated.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
              this.timeline.push({
                seq: ++this.seqCounter,
                kind: 'token_write',
                tokenId: updated.id,
                hpAfter: st?.hp,
                dyingCheckCountAfter: st?.dyingCheckCount,
              });
            }
          }),
          addItems: vi.fn(async (newItems: VirtualItem[]) => {
            for (const it of newItems) {
              this.items.set(it.id, structuredClone(it));
            }
          }),
          deleteItems: vi.fn(async (ids: string[]) => {
            for (const id of ids) {
              this.items.delete(id);
            }
          }),
          onChange: vi.fn(() => () => {}),
        },
      },
    };
  }
}

export function makeSimProfile(
  id: string,
  name: string,
  kind: 'pc' | 'npc',
  overrides: Partial<CharacterProfile> = {}
): CharacterProfile {
  return {
    id,
    name,
    kind,
    sizeGrids: 1,
    vision: 'normal',
    combatTier: kind === 'npc' ? 'elite' : undefined,
    stats: {
      str: 65,
      con: 60,
      siz: 65,
      dex: 65,
      app: 50,
      int: 60,
      pow: 70,
      edu: 65,
      luck: 55,
      mov: 8,
      maxHp: kind === 'npc' ? 24 : 14,
      san: 70,
      armor: kind === 'npc' ? 2 : 1,
      db: '+1d4',
      build: 1,
    },
    skills: {
      fighting_brawl: 65,
      firearms_handgun: 65,
      dodge: 50,
      first_aid: 60,
      psychoanalysis: 50,
    },
    weapons: [],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
    ...overrides,
  } as CharacterProfile;
}

export function makeSimTokenState(
  charId: string,
  faction: 'pc' | 'enemy',
  overrides: Partial<TokenCombatMetadata> = {}
): TokenCombatMetadata {
  const maxHp = overrides.maxHp ?? (faction === 'enemy' ? 24 : 14);
  return {
    version: 1,
    charId,
    faction,
    hp: overrides.hp ?? maxHp,
    maxHp,
    armor: overrides.armor ?? (faction === 'enemy' ? 2 : 1),
    stress: 0,
    stressMax: 70,
    stressPeak: 0,
    thresholdTriggered: false,
    overloadTriggered: false,
    statuses: [],
    redCircle: { active: false },
    redBladeStacks: 0,
    dyingCheckCount: 0,
    firstAidReviveCount: 0,
    usedSixthSense: false,
    usedSelfBreathe: false,
    usedComicRelief: false,
    usedDesperateGamble: false,
    usedGoToParis: false,
    usedSelfHarm: false,
    tookRealHpDamageThisCombat: false,
    weaponStates: {},
    turn: createFreshTurnState(false),
    ...overrides,
  };
}
