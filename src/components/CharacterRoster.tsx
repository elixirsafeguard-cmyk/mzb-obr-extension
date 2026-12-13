import { useRef } from 'react';
import { dedupeInventoryAgainstWeapons, inferInventoryCategoryAndLight, makeInventoryId, parseItemNameAndQty } from '../rules/inventoryRules';
import { buildProfileFromParsedXlsx, parseXlsxCharacterCard } from '../rules/xlsxCardParser';
import { getEffectiveScFormula, hasRedCircleMechanism } from '../rules/scRules';
import { canProfileUseCharge } from '../rules/monsterAbilities';
import {
  getDefaultCategoryTexts,
  getEffectiveEnemyIntel,
  INTEL_CATEGORY_LABELS,
  INTEL_CATEGORY_ORDER,
  KNOWLEDGE_DOMAINS,
  normalizeIntelCategory,
  RARITY_LABELS,
} from '../rules/weaknessRules';
import type {
  CustomIntelEntry,
  EnemyIntelProfile,
  EnemyRarity,
  IntelCategory,
  KnowledgeDomainId,
} from '../types/metadata';
import { useMemo, useState } from 'react';
import OBR, { isImage } from '@owlbear-rodeo/sdk';
import { META_KEYS, type CharacterProfile, type RoomRosterMetadata, type TokenCombatMetadata, type WeaponProfile } from '../types/metadata';
import type { AnomalyId, EntityKind, FeatId, SkillKey } from '../types/rules';
import {
  createInitialTokenCombat,
  getMovRuler,
  SKILL_LABELS,
} from '../rules/constants';
import { ANOMALY_TABLE } from '../rules/statusRules';
import { computeEffectiveEquipment } from '../rules/equipmentRules';
import { findSkinKeyByName, isDefaultDormantPropSkin, TOKEN_SKIN_LIST } from '../rules/tokenSkins';
import { FEAT_TIP_OVERRIDES } from '../rules/ruleDescriptions';
import {
  instantiateWeaponPreset,
  WEAPON_CATALOG,
  WEAPON_GROUP_LABELS,
  type WeaponCatalogGroupId,
} from '../rules/weaponCatalog';
import {
  FEAT_CATALOG,
  FEAT_CATEGORY_LABELS,
  type FeatCategory,
} from '../rules/featCatalog';
import { createPresetPartyProfiles } from '../rules/presetRoster';
import { useExtensionStore } from '../store/useExtensionStore';
import { openExtensionModal } from '../obr/background';
import {
  measureRosterStorageBytes,
  patchRoomRoster,
  writeTokenCombat,
} from '../obr/storage';
import { broadcastLog } from '../obr/broadcast';
import { syncTokenHud, syncTokensHudByCharId } from '../obr/tokenHudRenderer';

interface Props {
  roster: RoomRosterMetadata;
  selection: string[];
  sceneReady: boolean;
  isGm: boolean;
  claimedCharIds: string[];
  onToggleClaimChar: (charId: string) => void;
}

const CORE_SKILL_KEYS: SkillKey[] = [
  'fighting_brawl',
  'firearms_handgun',
  'firearms_rifle',
  'firearms_shotgun',
  'throw',
  'dodge',
  'first_aid',
  'psychoanalysis',
  'spot_hidden',
  'listen',
  'stealth',
  'intimidate',
  'animal_handling',
];

const WEAPON_PRESETS: Array<{ label: string; build: () => WeaponProfile }> = [
  {
    label: '+手枪(.38)',
    build: () => ({
      id: `w_hg_${Date.now().toString(36)}`,
      name: '.38左轮手枪',
      category: 'handgun',
      skill: 'firearms_handgun',
      damage: '1d10',
      baseRangeGrids: 6,
      maxAmmo: 6,
      impale: true,
    }),
  },
  {
    label: '+步枪(30-06)',
    build: () => ({
      id: `w_rf_${Date.now().toString(36)}`,
      name: '栓动步枪',
      category: 'rifle',
      skill: 'firearms_rifle',
      damage: '2d6+4',
      baseRangeGrids: 20,
      maxAmmo: 5,
      impale: true,
    }),
  },
  {
    label: '+12号霰弹枪',
    build: () => ({
      id: `w_sg_${Date.now().toString(36)}`,
      name: '12号泵动霰弹枪',
      category: 'shotgun',
      skill: 'firearms_shotgun',
      damage: '4d6',
      baseRangeGrids: 3,
      maxAmmo: 5,
      impale: true,
      isBraceWeapon: true,
    }),
  },
  {
    label: '+铅弹霰弹',
    build: () => ({
      id: `w_sl_${Date.now().toString(36)}`,
      name: '霰弹枪(实心铅弹)',
      category: 'shotgun_slug',
      skill: 'firearms_shotgun',
      damage: '1d10+6',
      baseRangeGrids: 10,
      maxAmmo: 5,
      impale: true,
    }),
  },
  {
    label: '+长柄(10尺)',
    build: () => ({
      id: `w_rc_${Date.now().toString(36)}`,
      name: '长柄迎击武器',
      category: 'melee_reach',
      skill: 'fighting_brawl',
      damage: '1d6+db',
      baseRangeGrids: 2,
      impale: true,
      isBraceWeapon: true,
    }),
  },
];

const FEAT_MAP = new Map(FEAT_CATALOG.map((f) => [f.id, f]));

function snapCoordToGrid(coord: number, sizeGrids: number, sceneDpi: number): number {
  if (sizeGrids < 1) {
    const subStep = sceneDpi * Math.max(0.25, sizeGrids);
    const idx = Math.round(coord / subStep - 0.5);
    return (idx + 0.5) * subStep;
  }
  const anchor = Math.round(coord / sceneDpi - sizeGrids / 2);
  return (anchor + sizeGrids / 2) * sceneDpi;
}

async function applyTokenGridScale(tokenIds: string[], sizeGrids: number): Promise<void> {
  if (tokenIds.length === 0) return;
  const sceneDpi = await OBR.scene.grid.getDpi().catch(() => 150);
  await OBR.scene.items.updateItems(tokenIds, (drafts) => {
    for (const d of drafts) {
      if (!isImage(d)) continue;
      const w = d.image?.width ?? 0;
      const h = d.image?.height ?? 0;
      const imgDpi = d.grid?.dpi && d.grid.dpi > 0 ? d.grid.dpi : sceneDpi;
      const sx = (d.scale?.x ?? 1) < 0 ? -1 : 1;
      const sy = (d.scale?.y ?? 1) < 0 ? -1 : 1;
      if (w > 0 && h > 0 && imgDpi > 0) {
        const baseSpan = Math.max(w, h) / imgDpi;
        if (baseSpan > 0.01) {
          const factor = sizeGrids / baseSpan;
          d.scale = { x: sx * factor, y: sy * factor };
        } else {
          d.scale = { x: sx * sizeGrids, y: sy * sizeGrids };
        }
      } else {
        d.scale = { x: sx * sizeGrids, y: sy * sizeGrids };
      }
      if (d.position) {
        d.position = {
          x: snapCoordToGrid(d.position.x, sizeGrids, sceneDpi),
          y: snapCoordToGrid(d.position.y, sizeGrids, sceneDpi),
        };
      }
    }
  });
}
function createBlankProfile(kind: EntityKind): CharacterProfile {
  const prefix = kind === 'pc' ? 'pc' : kind === 'animal' ? 'pet' : 'npc';
  return {
    id: `${prefix}_${Date.now().toString(36)}`,
    name: kind === 'pc' ? '新调查员' : kind === 'animal' ? '动物伙伴' : '敌方单位',
    kind,
    sizeGrids: 1,
    stats: {
      str: 60,
      con: 60,
      siz: 60,
      dex: 65,
      app: 50,
      int: 60,
      pow: 60,
      edu: 65,
      mov: kind === 'animal' ? 12 : 7,
      maxHp: 12,
      san: 60,
      luck: 50,
      armor: 0,
      db: '0',
    },
    vision: 'normal',
    skills: {
      fighting_brawl: 50,
      firearms_handgun: 50,
      dodge: 40,
      first_aid: 40,
      spot_hidden: 55,
      listen: 50,
    },
    weapons: [],
    feats: [],
    bonds: [],
    featPoints: 0,
    damocles: 'inactive',
  };
}

export function CharacterRoster({ roster, selection, sceneReady, isGm, claimedCharIds, onToggleClaimChar }: Props) {
  const isInCombatNow = useExtensionStore((s) => s.combat.active);

  const handleRetrainAllFeats = () => {
    if (!editing || isInCombatNow || editing.feats.length === 0) return;
    const lockedFeats = editing.feats.filter(
      (id) => id === 'damocles' && (editing.damocles === 'activated' || editing.damocles === 'fallen')
    );
    const refundable = editing.feats.filter((id) => !lockedFeats.includes(id));
    if (refundable.length === 0) return;
    const prevCoin = editing.bentCoinFeatPoints ?? 0;
    const prevEarned = Math.max(editing.totalFeatPointsEarned ?? 0, editing.feats.length);
    setEditing({
      ...editing,
      feats: lockedFeats,
      featPoints: (editing.featPoints ?? 0) + refundable.length,
      bentCoinFeatPoints: prevCoin + refundable.length,
      totalFeatPointsEarned: Math.max(prevEarned, editing.feats.length),
    });
  };

    const [editing, setEditing] = useState<CharacterProfile | null>(null);
  const [viewing, setViewing] = useState<CharacterProfile | null>(null);
  const [featSearch, setFeatSearch] = useState('');
  const [featCat, setFeatCat] = useState<'all' | FeatCategory>('all');
  const [weaponGroupFilter, setWeaponGroupFilter] = useState<'all' | WeaponCatalogGroupId>('all');
  const [weaponSearch, setWeaponSearch] = useState('');
  const [selectedWeaponKey, setSelectedWeaponKey] = useState<string>(WEAPON_CATALOG[0]?.key ?? '');
  const [bondPartnerId, setBondPartnerId] = useState('');
  const [bondTier, setBondTier] = useState<1 | 2 | 3>(1);
  const [scLostSan, setScLostSan] = useState<number>(0);
  const [scFailed, setScFailed] = useState<boolean>(false);
  const [busy, setBusy] = useState(false);
  const [newInvName, setNewInvName] = useState('');
  const [newInvLoc, setNewInvLoc] = useState<'carried' | 'backpack'>('carried');
  const [xlsxNotice, setXlsxNotice] = useState<string | null>(null);
  const [batchJson, setBatchJson] = useState('');
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const newCardXlsxRef = useRef<HTMLInputElement | null>(null);
  const editInvXlsxRef = useRef<HTMLInputElement | null>(null);

  const allList = Object.values(roster.characters);
  const visibleList = isGm ? allList : allList.filter((ch) => ch.kind !== 'npc');

  const filteredFeats = useMemo(() => {
    const q = featSearch.trim().toLowerCase();
    return FEAT_CATALOG.filter((f) => {
      if (featCat !== 'all' && f.category !== featCat) return false;
      if (!q) return true;
      return (
        f.label.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.id.toLowerCase().includes(q)
      );
    });
  }, [featSearch, featCat]);

  const handleSyncPresets = async () => {
    if (!isGm) return;
    setBusy(true);
    try {
      const presets = createPresetPartyProfiles();
      let addedPresets: CharacterProfile[] = [];
      await patchRoomRoster((latest) => {
        const missing = presets.filter((p) => !latest.characters[p.id]);
        addedPresets = missing;
        if (missing.length === 0) return null;
        const nextChars = { ...latest.characters };
        for (const p of missing) {
          nextChars[p.id] = p;
        }
        return { ...latest, characters: nextChars };
      });
      if (addedPresets.length === 0) {
        await OBR.notification.show('当前房间已包含全部内置预设档案', 'INFO');
        return;
      }
      await OBR.notification.show(
        `已补全 ${addedPresets.length} 个内置预设：${addedPresets.map((p) => p.name).join('、')}`,
        'SUCCESS'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!editing || !isGm) return;
    setBusy(true);
    try {
      const prevSizeGrids = roster.characters[editing.id]?.sizeGrids;
      await patchRoomRoster((latest) => ({
        ...latest,
        characters: {
          ...latest.characters,
          [editing.id]: editing,
        },
      }));
      if (sceneReady) {
        const items = await OBR.scene.items.getItems((it) => it.layer === 'CHARACTER');
        const boundTokens: Array<{ id: string; st: TokenCombatMetadata }> = [];
        for (const it of items) {
          const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
          if (st && st.version === 1 && st.charId === editing.id) {
            boundTokens.push({ id: it.id, st });
          }
        }
        if (boundTokens.length > 0 && prevSizeGrids !== editing.sizeGrids) {
          await applyTokenGridScale(
            boundTokens.map((b) => b.id),
            editing.sizeGrids
          );
        }
        for (const { id, st } of boundTokens) {
          await syncTokenHud(id, st, { profile: editing });
        }
      }
      await broadcastLog('system', '档案已保存', `更新了【${editing.name}】常驻档案${editing.immuneToDamage ? '（已开启无法被伤害）' : ''}`);
      setEditing(null);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (charId: string, name: string) => {
    if (!isGm) return;
    setBusy(true);
    try {
      await patchRoomRoster((latest) => {
        if (!latest.characters[charId]) return null;
        const nextChars = { ...latest.characters };
        delete nextChars[charId];
        return { ...latest, characters: nextChars };
      });
      await broadcastLog('system', '删除档案', `已从房间档案移除【${name}】`);
    } finally {
      setBusy(false);
    }
  };

  const handleBindSelected = async (profile: CharacterProfile) => {
    if (!isGm) return;
    if (!sceneReady || selection.length === 0) {
      await OBR.notification.show('请先在地图上选中至少 1 个角色棋子', 'WARNING');
      return;
    }
    setBusy(true);
    try {
      const lost = Math.max(0, Math.floor(scLostSan));
      const remainingSan = Math.max(1, profile.stats.san - lost);
      const initStress = scFailed ? lost * 2 : 0;
      const faction = profile.kind === 'npc' ? 'enemy' : 'pc';

      await applyTokenGridScale(selection, profile.sizeGrids);

      // 同模敌方杂兵自动编号（#1, #2, #3...），唯一首领不加后缀
      const assignedNames = new Map<string, string>();
      const existingRenameMap = new Map<string, string>();

      if (profile.kind === 'npc') {
        const allChars = await OBR.scene.items.getItems((it) => it.layer === 'CHARACTER');
        const selectionSet = new Set(selection);
        const existingSame: Array<{ id: string; label: string }> = [];

        for (const it of allChars) {
          if (selectionSet.has(it.id)) continue;
          const st = it.metadata[META_KEYS.TOKEN_STATE] as TokenCombatMetadata | undefined;
          if (st && st.version === 1 && st.charId === profile.id) {
            existingSame.push({
              id: it.id,
              label: st.customName ?? it.name ?? '',
            });
          }
        }

        const shouldNumber = selection.length > 1 || existingSame.length > 0;
        if (shouldNumber) {
          const usedNums = new Set<number>();
          const unnumberedExisting: string[] = [];
          for (const ex of existingSame) {
            const m = ex.label.match(/#(\d+)\s*$/);
            if (m) usedNums.add(Number(m[1]));
            else unnumberedExisting.push(ex.id);
          }

          const nextFreeNum = () => {
            let n = 1;
            while (usedNums.has(n)) n += 1;
            usedNums.add(n);
            return n;
          };

          for (const exId of unnumberedExisting) {
            const label = `${profile.name} #${nextFreeNum()}`;
            existingRenameMap.set(exId, label);
          }
          for (const tokenId of selection) {
            const label = `${profile.name} #${nextFreeNum()}`;
            assignedNames.set(tokenId, label);
          }

          const allRenames = new Map<string, string>([
            ...existingRenameMap.entries(),
            ...assignedNames.entries(),
          ]);
          if (allRenames.size > 0) {
            await OBR.scene.items.updateItems(Array.from(allRenames.keys()), (drafts) => {
              for (const d of drafts) {
                const label = allRenames.get(d.id);
                if (!label) continue;
                d.name = label;
                if (isImage(d) && d.text) {
                  d.text.plainText = label;
                  d.text.type = 'PLAIN';
                }
              }
            });
          }
          for (const [exId, label] of existingRenameMap.entries()) {
            await writeTokenCombat(exId, (prev) =>
              prev ? { ...prev, customName: label } : prev
            );
          }
        }
      }

      const startDormantProp = faction !== 'pc' && isDefaultDormantPropSkin(profile);
      for (const tokenId of selection) {
        const customName = assignedNames.get(tokenId);
        const eqSummary = computeEffectiveEquipment(profile);
        const initBase = createInitialTokenCombat(profile, faction, initStress, remainingSan);
        const tokenState: TokenCombatMetadata = {
          ...initBase,
          armor: Math.max(initBase.armor, eqSummary.totalArmor),
          ...(startDormantProp ? { hiddenFromPlayers: true } : {}),
          ...(customName ? { customName } : {}),
        };
        await writeTokenCombat(tokenId, () => tokenState);
        await syncTokenHud(tokenId, tokenState, { profile });
      }

      const numberedNote =
        assignedNames.size > 0
          ? `；自动编号：${Array.from(assignedNames.values()).join('、')}`
          : '';
      if (startDormantProp) {
        await OBR.notification.show(
          `已秘密绑定静物【${profile.name}】(${selection.length}枚)：初始对玩家伪装隐藏（先攻点「现身/偷袭现身」自动活化）`,
          'INFO'
        );
      } else {
        await broadcastLog(
          'system',
          `棋子绑定：${profile.name}`,
          `已绑定 ${selection.length} 枚棋子（${profile.immuneToDamage ? 'HP 免疫' : `HP ${profile.stats.maxHp}`}${faction === 'enemy' ? '' : `，压力 ${initStress}/${remainingSan}`}，标尺 ${profile.stats.mov}/${Math.floor(profile.stats.mov / 2)}）${numberedNote}`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  if (!isGm && viewing) {
    const ruler = getMovRuler(viewing.stats.mov);
    return (
      <section className="card stack-sm">
        <div className="card-title-row">
          <span>档案详情（只读）：{viewing.name}</span>
          <button type="button" className="btn-xs" onClick={() => setViewing(null)}>
            返回
          </button>
        </div>
        <div className="geo-summary">
          STR {viewing.stats.str} · CON {viewing.stats.con} · SIZ {viewing.stats.siz} · DEX {viewing.stats.dex} · POW {viewing.stats.pow} · INT {viewing.stats.int}
          <br />
          HP {viewing.stats.maxHp} · SAN {viewing.stats.san} · 幸运 {viewing.stats.luck} · 护甲 {viewing.stats.armor} · DB {viewing.stats.db} · 标尺 {ruler.full}/{ruler.half}
          {!viewing.id.startsWith('preset_') && typeof viewing.stats.pow === 'number' && viewing.stats.pow > 0 && (
            <>
              {' '}
              <button
                type="button"
                className="btn-xs"
                disabled={busy}
                title={`将当前 SAN 恢复为初始理智值 (POW = ${Math.max(0, viewing.stats.pow)})`}
                onClick={() => {
                  const initSan = Math.max(0, viewing.stats.pow);
                  const targetId = viewing.id;
                  setViewing({
                    ...viewing,
                    stats: { ...viewing.stats, san: initSan },
                  });
                  void patchRoomRoster((latest) => {
                    const cur = latest.characters[targetId];
                    if (!cur) return null;
                    return {
                      ...latest,
                      characters: {
                        ...latest.characters,
                        [targetId]: {
                          ...cur,
                          stats: { ...cur.stats, san: initSan },
                        },
                      },
                    };
                  });
                }}
              >
                重置SAN({Math.max(0, viewing.stats.pow)})
              </button>
            </>
          )}
        </div>
        <div className="sub-heading">携带武器 ({viewing.weapons.length})</div>
        <div className="pill-row">
          {viewing.weapons.length === 0 ? (
            <span className="muted">无记录武器</span>
          ) : (
            viewing.weapons.map((w) => (
              <span key={w.id} className="mini-tag">
                {w.name} ({w.damage}
                {typeof w.maxAmmo === 'number' ? ` · 弹${w.maxAmmo}` : ''})
              </span>
            ))
          )}
        </div>
        <div className="sub-heading">随身物品 ({(viewing.inventory ?? []).length})</div>
        <div className="pill-row">
          {(viewing.inventory ?? []).length === 0 ? (
            <span className="muted">无记录物品</span>
          ) : (
            (viewing.inventory ?? []).map((it) => (
              <span key={it.id} className="mini-tag">
                {it.name}{it.qty > 1 ? ` x${it.qty}` : ''}
                {it.location === 'backpack' ? ' [包]' : it.concealed ? ' [隐]' : ''}
              </span>
            ))
          )}
        </div>
        <div className="sub-heading">核心技能</div>
        <div className="pill-row">
          {CORE_SKILL_KEYS.filter((k) => (viewing.skills[k] ?? 0) > 0).map((k) => (
            <span key={k} className="mini-tag">
              {SKILL_LABELS[k]} {viewing.skills[k]}
            </span>
          ))}
        </div>
        <div className="sub-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>已解锁专长 ({viewing.feats.length}){viewing.kind === 'pc' ? ` · 可用 ${viewing.featPoints ?? 0} 点` : ''}</span>
          {viewing.kind === 'pc' && (isGm || claimedCharIds.includes(viewing.id)) && (
            <button
              type="button"
              className={`btn-xs ${!isInCombatNow && (viewing.featPoints ?? 0) > 0 ? 'accent' : ''}`}
              onClick={() => void openExtensionModal('feat_select', { charId: viewing.id })}
            >
              {isInCombatNow ? '查看专长(战中锁定)' : `专长配置(${viewing.featPoints ?? 0}点)`}
            </button>
          )}
        </div>
        <div className="pill-row">
          {viewing.feats.length === 0 ? (
            <span className="muted">无</span>
          ) : (
            viewing.feats.map((fid) => {
              const info = FEAT_MAP.get(fid);
              return (
                <span
                  key={fid}
                  className="mini-tag ok-tag"
                  data-tip-title={info?.label ?? fid}
                  data-tip={FEAT_TIP_OVERRIDES[fid] ?? info?.summary ?? fid}
                >
                  {info?.label ?? fid}
                </span>
              );
            })
          )}
        </div>
      </section>
    );
  }

  if (isGm && editing) {
    const toggleFeat = (fid: string) => {
      if (isInCombatNow) return;
      const castId = fid as FeatId;
      const has = editing.feats.includes(castId);
      setEditing({
        ...editing,
        feats: has ? editing.feats.filter((f) => f !== castId) : [...editing.feats, castId],
      });
    };

    const setStat = (key: keyof CharacterProfile['stats'], value: string) => {
      if (key === 'db') {
        setEditing({ ...editing, stats: { ...editing.stats, db: value } });
        return;
      }
      const num = parseInt(value, 10);
      setEditing({
        ...editing,
        stats: { ...editing.stats, [key]: Number.isNaN(num) ? 0 : num },
      });
    };

    const updateWeapon = (id: string, patch: Partial<WeaponProfile>) => {
      setEditing({
        ...editing,
        weapons: editing.weapons.map((w) => (w.id === id ? { ...w, ...patch } : w)),
      });
    };

    const otherChars = allList.filter((c) => c.id !== editing.id);

    const handleAddBond = () => {
      if (!bondPartnerId) return;
      const filtered = editing.bonds.filter((b) => b.partnerCharId !== bondPartnerId);
      setEditing({
        ...editing,
        bonds: [...filtered, { partnerCharId: bondPartnerId, tier: bondTier }],
      });
      setBondPartnerId('');
    };

    return (
      <section className="card">
        <div className="card-title-row">
          <span>编辑档案：{editing.name}</span>
          <button type="button" className="btn-xs" onClick={() => setEditing(null)}>
            返回
          </button>
        </div>

        <div className="form-row">
          <label>名称</label>
          <input
            value={editing.name}
            style={{ flex: 1 }}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
          <select
            value={editing.kind}
            onChange={(e) => setEditing({ ...editing, kind: e.target.value as EntityKind })}
          >
            <option value="pc">调查员</option>
            <option value="animal">动物伙伴</option>
            <option value="npc">敌方NPC</option>
          </select>
        </div>

        <div className="form-row" style={{ marginTop: 6 }}>
          <label>视觉</label>
          <select
            value={editing.vision}
            onChange={(e) =>
              setEditing({ ...editing, vision: e.target.value as CharacterProfile['vision'] })
            }
          >
            <option value="normal">普通视觉</option>
            <option value="low_light">昏暗视觉(光径×2)</option>
            <option value="darkvision">黑暗视觉(12格)</option>
          </select>
          <label>体型</label>
          <select
            value={editing.sizeGrids}
            onChange={(e) =>
              setEditing({ ...editing, sizeGrids: Number(e.target.value) as 0.5 | 1 | 2 | 3 })
            }
          >
            <option value={0.5}>小型 0.5×0.5</option>
            <option value={1}>中型 1×1</option>
            <option value={2}>大型 2×2 (10尺触及)</option>
            <option value={3}>巨型 3×3 (10尺触及)</option>
          </select>
        </div>

        {editing.kind === 'animal' && (
          <div className="form-row" style={{ marginTop: 6 }}>
            <label>归属主人</label>
            <select
              value={editing.ownerCharId ?? ''}
              style={{ flex: 1 }}
              onChange={(e) =>
                setEditing({ ...editing, ownerCharId: e.target.value || undefined })
              }
            >
              <option value="">未绑定主人</option>
              {allList
                .filter((c) => c.kind === 'pc')
                .map((pc) => (
                  <option key={pc.id} value={pc.id}>
                    {pc.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        {editing.kind === 'npc' && (
          <div className="stack-sm" style={{ marginTop: 6 }}>
            <div className="form-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label>每轮行动</label>
              <select
                value={editing.turnsPerRound ?? 1}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    turnsPerRound: Number(e.target.value) as 1 | 2 | 3,
                  })
                }
              >
                <option value={1}>1动 (常规)</option>
                <option value={2}>2动 (首领双顺位)</option>
                <option value={3}>3动 (史诗三顺位)</option>
              </select>
              <label>每轮反应</label>
              <select
                value={editing.reactionsPerRound ?? 0}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setEditing({
                    ...editing,
                    reactionsPerRound: v > 0 ? v : undefined,
                  });
                }}
              >
                <option value={0}>标准(随邻接同伴)</option>
                <option value={1}>固定 1 次</option>
                <option value={2}>首领 2 次</option>
                <option value={3}>首领 3 次</option>
                <option value={4}>史诗 4 次</option>
              </select>
              <label>开局 SC</label>
              <input
                value={editing.scFormula ?? getEffectiveScFormula(editing)}
                placeholder="如 0/1d6 或 1/1d10，留空免 SC"
                style={{ width: 145 }}
                onChange={(e) =>
                  setEditing({ ...editing, scFormula: e.target.value })
                }
              />
            </div>
            <div className="form-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label>回合初再生</label>
              <select
                value={editing.regenMode ?? 'none'}
                onChange={(e) => {
                  const m = e.target.value as 'none' | 'fixed' | 'full';
                  setEditing({
                    ...editing,
                    regenMode: m === 'none' ? undefined : m,
                    regenAmount: m === 'fixed' ? (editing.regenAmount ?? 4) : undefined,
                  });
                }}
              >
                <option value="none">无自动再生</option>
                <option value="fixed">固定值回血</option>
                <option value="full">直接倒带回满</option>
              </select>
              {editing.regenMode === 'fixed' && (
                <>
                  <label>每轮回血</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    style={{ width: 54 }}
                    value={editing.regenAmount ?? 4}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        regenAmount: Math.max(1, parseInt(e.target.value, 10) || 1),
                      })
                    }
                  />
                </>
              )}
              {editing.regenMode && editing.regenMode !== 'none' && (
                <input
                  value={editing.regenLabel ?? ''}
                  placeholder="再生名称(如VHS满血倒带)"
                  style={{ width: 150 }}
                  onChange={(e) =>
                    setEditing({ ...editing, regenLabel: e.target.value || undefined })
                  }
                />
              )}
              <label title="可选：仅特定刺客型怪物或专长配置，留空默认 0（偷袭只锁死守方闪避/反击）">
                偷袭附伤
              </label>
              <input
                value={editing.sneakDamageFormula ?? ''}
                placeholder="默认0(如1d4)"
                style={{ width: 92 }}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    sneakDamageFormula: e.target.value.trim() || undefined,
                  })
                }
              />
            </div>
            <div className="form-row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <label className="feat-check">
                <input
                  type="checkbox"
                  checked={hasRedCircleMechanism(editing)}
                  onChange={(e) =>
                    setEditing({ ...editing, hasRedCircle: e.target.checked })
                  }
                />
                <span>拥有仇恨锁定机制（需过 SC / 首领，二遇免 SC 仍保留）</span>
              
            
          </label>
              <label className="feat-check">
                <input
                  type="checkbox"
                  checked={Boolean(editing.immuneToDamage)}
                  onChange={(e) =>
                    setEditing({ ...editing, immuneToDamage: e.target.checked })
                  }
                />
                <span>无法被伤害（免疫全部 HP 伤害）</span>
              </label>
              <label className="feat-check">
                <input
                  type="checkbox"
                  checked={!canProfileUseCharge(editing)}
                  onChange={(e) =>
                    setEditing({ ...editing, disableCharge: e.target.checked })
                  }
                />
                <span>禁止冲锋（移除底栏冲锋按钮）</span>
              </label>
            </div>
          </div>
        )}

        {editing.kind === 'pc' && (
          <div className="form-row" style={{ marginTop: 6 }}>
            <label>专家学科</label>
            <select
              value={editing.expertSkill ?? ''}
              style={{ flex: 1 }}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  expertSkill: (e.target.value || undefined) as SkillKey | undefined,
                })
              }
            >
              <option value="">（无 / 未习得专家专长）</option>
              {KNOWLEDGE_DOMAINS.flatMap((d) => d.skills).map((sk) => (
                <option key={sk} value={sk}>
                  {SKILL_LABELS[sk] ?? sk}
                </option>
              ))}
            </select>
          </div>
        )}

        {editing.kind === 'npc' && (() => {
          const curIntel: EnemyIntelProfile = editing.intel ?? getEffectiveEnemyIntel(editing);
          const updateIntel = (patch: Partial<EnemyIntelProfile>) => {
            setEditing({
              ...editing,
              intel: { ...curIntel, ...patch },
            });
          };
          const domains = curIntel.domains ?? [];
          const entries: CustomIntelEntry[] = curIntel.customEntries ?? [];
          return (
            <details style={{ marginTop: 8, border: '1px solid #999', padding: '6px 8px', background: '#f7f7f7' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 12 }}>
                怪物图鉴与弱点档案（{entries.length} 条自定义细分子项）
              </summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6, fontSize: 11 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <b>适用学科：</b>
                  {KNOWLEDGE_DOMAINS.map((dom) => {
                    const checked = domains.includes(dom.id);
                    return (
                      <label key={dom.id} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next: KnowledgeDomainId[] = e.target.checked
                              ? [...domains, dom.id]
                              : domains.filter((x) => x !== dom.id);
                            updateIntel({ domains: next });
                          }}
                        />
                        {dom.shortLabel}
                      </label>
                    );
                  })}
                </div>

                <div className="form-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <label>稀有度</label>
                  <select
                    value={curIntel.rarity ?? 'standard'}
                    onChange={(e) => updateIntel({ rarity: e.target.value as EnemyRarity })}
                  >
                    {(Object.keys(RARITY_LABELS) as EnemyRarity[]).map((r) => (
                      <option key={r} value={r}>
                        {RARITY_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  <label className="feat-check">
                    <input
                      type="checkbox"
                      checked={Boolean(curIntel.preCombatClue)}
                      onChange={(e) => updateIntel({ preCombatClue: e.target.checked })}
                    />
                    <span>战前已获线索（免除稀有 +1 惩罚骰）</span>
                  </label>
                </div>

                <div className="form-row">
                  <label>表层仇恨</label>
                  <input
                    type="text"
                    style={{ flex: 1 }}
                    placeholder="研判失败时也会透露的显性仇恨倾向"
                    value={curIntel.surfaceAggro ?? ''}
                    onChange={(e) => updateIntel({ surfaceAggro: e.target.value })}
                  />
                </div>

                {(() => {
                  const defaultTexts = getDefaultCategoryTexts(editing);
                  const curTexts = curIntel.categoryTexts ?? {};
                  const SINGLE_CATS: IntelCategory[] = [
                    'hp',
                    'attributes',
                    'base_skills',
                    'aggro_mechanism',
                    'mobility',
                  ];
                  const MULTI_CATS: Array<{
                    cat: IntelCategory;
                    emptyHint: string;
                    titlePlaceholder: string;
                    contentPlaceholder: string;
                  }> = [
                    {
                      cat: 'special_abilities',
                      emptyHint: '未配置分条时将自动显示感官与再生摘要；添加任意分条后即按每条能力独立解锁',
                      titlePlaceholder: '能力标题（如：VHS满血倒带再生 / 隐形跳帧50%失手）',
                      contentPlaceholder: '填写该项特殊能力的具体规则与效果',
                    },
                    {
                      cat: 'special_attacks',
                      emptyHint: '未配置分条时回退显示武器列表；添加任意分条后即取代武器拼接，每招独立解锁',
                      titlePlaceholder: '攻击/招式标题（如：紧急插播 / 信号覆写 / 仇恨凝视）',
                      contentPlaceholder: '填写该招式的射程、伤害/压力与具体效果说明',
                    },
                    {
                      cat: 'core_weakness',
                      emptyHint: '可添加 1 条或多条核心弱点（解锁任意 1 条即激活全队针对弱点 +1 奖励骰）',
                      titlePlaceholder: '核心弱点线索标题（如：3F短波收音机断再生）',
                      contentPlaceholder: '填写具体破解方法与弱点收益',
                    },
                  ];
                  const multiCatSet = new Set<IntelCategory>(MULTI_CATS.map((m) => m.cat));
                  const otherEntries = entries.filter(
                    (ce) => !multiCatSet.has(normalizeIntelCategory(ce.category))
                  );

                  const addEntryForCat = (cat: IntelCategory, hintTitle = '', content = '') => {
                    const nextEntry: CustomIntelEntry = {
                      id: `intel_${cat}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                      category: cat,
                      hintTitle,
                      content,
                    };
                    updateIntel({ customEntries: [...entries, nextEntry] });
                  };

                  const updateEntryById = (id: string, patch: Partial<CustomIntelEntry>) => {
                    updateIntel({
                      customEntries: entries.map((x) => (x.id === id ? { ...x, ...patch } : x)),
                    });
                  };

                  const removeEntryById = (id: string) => {
                    updateIntel({ customEntries: entries.filter((x) => x.id !== id) });
                  };

                  return (
                    <>
                      <div
                        style={{
                          border: '1px solid #bdbdbd',
                          background: '#f7f7f7',
                          padding: 6,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 5,
                        }}
                      >
                        <b>基础 5 项情报（留空自动读取档案数值，填写可自定义）</b>
                        {SINGLE_CATS.map((cat) => {
                          const val = curTexts[cat] ?? '';
                          const defVal = defaultTexts[cat] ?? '';
                          return (
                            <div key={cat} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontWeight: 700, color: '#1b3a5c' }}>
                                  {INTEL_CATEGORY_LABELS[cat]}
                                  {val.trim() ? ' [已自定义]' : ' [自动生成]'}
                                </span>
                                {!val.trim() && defVal && (
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    style={{ padding: '1px 5px', fontSize: 10 }}
                                    title="把当前系统自动生成的文本复制到输入框中以便修改"
                                    onClick={() =>
                                      updateIntel({
                                        categoryTexts: { ...curTexts, [cat]: defVal },
                                      })
                                    }
                                  >
                                    填入默认以便修改
                                  </button>
                                )}
                                {val.trim() && (
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    style={{ padding: '1px 5px', fontSize: 10 }}
                                    onClick={() => {
                                      const nextTexts = { ...curTexts };
                                      delete nextTexts[cat];
                                      updateIntel({ categoryTexts: nextTexts });
                                    }}
                                  >
                                    恢复自动
                                  </button>
                                )}
                              </div>
                              <textarea
                                rows={2}
                                style={{ width: '100%', fontSize: 11, resize: 'vertical', boxSizing: 'border-box' }}
                                placeholder={`留空自动显示：${defVal}`}
                                value={val}
                                onChange={(e) =>
                                  updateIntel({
                                    categoryTexts: { ...curTexts, [cat]: e.target.value },
                                  })
                                }
                              />
                            </div>
                          );
                        })}
                      </div>

                      {MULTI_CATS.map(({ cat, emptyHint, titlePlaceholder, contentPlaceholder }) => {
                        const catEntries = entries.filter(
                          (ce) => normalizeIntelCategory(ce.category) === cat
                        );
                        const legacyExtra =
                          cat === 'special_abilities'
                            ? curIntel.sensesDetail?.trim()
                            : cat === 'special_attacks'
                            ? curIntel.redCircleDetail?.trim()
                            : '';
                        return (
                          <div
                            key={cat}
                            style={{
                              border: `1px solid ${cat === 'core_weakness' ? '#c98a8a' : '#bdbdbd'}`,
                              background: cat === 'core_weakness' ? '#fff7f7' : '#f7f7f7',
                              padding: 6,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 5,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                              <b style={{ color: cat === 'core_weakness' ? '#9c1d1d' : '#1b3a5c' }}>
                                {INTEL_CATEGORY_LABELS[cat]} · 分条情报（当前 {catEntries.length} 条）
                              </b>
                              <div style={{ display: 'flex', gap: 4 }}>
                                {cat === 'special_attacks' && editing.weapons.length > 0 && (
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    style={{ padding: '1px 5px', fontSize: 10 }}
                                    title="把上方武器/招式列表按条拆成独立的特殊攻击槽位，方便逐条填写具体效果"
                                    onClick={() => {
                                      const existingTitles = new Set(
                                        catEntries.map((x) => (x.hintTitle ?? '').trim())
                                      );
                                      const toAdd: CustomIntelEntry[] = [];
                                      editing.weapons.forEach((w, i) => {
                                        if (existingTitles.has(w.name.trim())) return;
                                        const dmgNote =
                                          w.damage && w.damage.trim() !== '0'
                                            ? `伤害 ${w.damage}，`
                                            : '';
                                        toAdd.push({
                                          id: `intel_atk_${Date.now().toString(36)}_${i}`,
                                          category: 'special_attacks',
                                          hintTitle: w.name,
                                          content: `${dmgNote}射程 ${w.baseRangeGrids} 格${w.impale ? '（贯穿）' : ''}：请补充具体效果`,
                                        });
                                      });
                                      if (toAdd.length > 0) {
                                        updateIntel({ customEntries: [...entries, ...toAdd] });
                                      }
                                    }}
                                  >
                                    按武器一键拆条
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn-xs accent"
                                  style={{ padding: '1px 6px', fontSize: 10 }}
                                  onClick={() => addEntryForCat(cat)}
                                >
                                  + 新增一条
                                </button>
                              </div>
                            </div>

                            {legacyExtra && (
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: 6,
                                  background: '#fffbe6',
                                  border: '1px dashed #b89f28',
                                  padding: '3px 5px',
                                  fontSize: 10,
                                }}
                              >
                                <span style={{ flex: 1 }}>
                                  旧版记录({cat === 'special_abilities' ? '感官盲区' : '仇恨锁定机制'})：{legacyExtra}
                                </span>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  style={{ padding: '1px 5px', fontSize: 10 }}
                                  onClick={() => {
                                    const nextEntry: CustomIntelEntry = {
                                      id: `intel_${cat}_${Date.now().toString(36)}_leg`,
                                      category: cat,
                                      hintTitle: cat === 'special_abilities' ? '感官与环境特性' : '仇恨锁定与精神压力',
                                      content: legacyExtra,
                                    };
                                    updateIntel({
                                      customEntries: [...entries, nextEntry],
                                      ...(cat === 'special_abilities'
                                        ? { sensesDetail: '' }
                                        : { redCircleDetail: '' }),
                                    });
                                  }}
                                >
                                  转为独立分条
                                </button>
                              </div>
                            )}

                            {catEntries.length === 0 ? (
                              <div className="muted" style={{ fontSize: 10 }}>
                                {emptyHint}
                              </div>
                            ) : (
                              catEntries.map((ce, idx) => (
                                <div
                                  key={ce.id}
                                  style={{
                                    border: '1px solid #c4c4c4',
                                    padding: 5,
                                    background: '#fff',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 4,
                                  }}
                                >
                                  <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                                    <span style={{ fontWeight: 700, fontSize: 10, color: '#666' }}>
                                      #{idx + 1}
                                    </span>
                                    <input
                                      type="text"
                                      style={{ flex: 1 }}
                                      placeholder={titlePlaceholder}
                                      value={ce.hintTitle ?? ''}
                                      onChange={(e) =>
                                        updateEntryById(ce.id, { hintTitle: e.target.value })
                                      }
                                    />
                                    <button
                                      type="button"
                                      className="btn-xs"
                                      onClick={() => removeEntryById(ce.id)}
                                    >
                                      删
                                    </button>
                                  </div>
                                  <textarea
                                    rows={2}
                                    style={{ width: '100%', fontSize: 11, resize: 'vertical', boxSizing: 'border-box' }}
                                    placeholder={contentPlaceholder}
                                    value={ce.content}
                                    onChange={(e) =>
                                      updateEntryById(ce.id, { content: e.target.value })
                                    }
                                  />
                                </div>
                              ))
                            )}
                          </div>
                        );
                      })}

                      {otherEntries.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <b>其它分类补充条目</b>
                          {otherEntries.map((ce) => (
                            <div
                              key={ce.id}
                              style={{
                                border: '1px solid #c4c4c4',
                                padding: 5,
                                background: '#fff',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                <select
                                  value={normalizeIntelCategory(ce.category)}
                                  onChange={(e) =>
                                    updateEntryById(ce.id, {
                                      category: e.target.value as IntelCategory,
                                    })
                                  }
                                >
                                  {INTEL_CATEGORY_ORDER.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {INTEL_CATEGORY_LABELS[cat]}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  style={{ flex: 1 }}
                                  placeholder="标题"
                                  value={ce.hintTitle ?? ''}
                                  onChange={(e) =>
                                    updateEntryById(ce.id, { hintTitle: e.target.value })
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={() => removeEntryById(ce.id)}
                                >
                                  删
                                </button>
                              </div>
                              <input
                                type="text"
                                placeholder="完整规则说明"
                                value={ce.content}
                                onChange={(e) =>
                                  updateEntryById(ce.id, { content: e.target.value })
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </details>
          );
        })()}

        <div className="form-row" style={{ marginTop: 6 }}>
          <label>5态皮肤</label>
          <select
            value={editing.skinKey ?? ''}
            style={{ flex: 1 }}
            onChange={(e) =>
              setEditing({ ...editing, skinKey: e.target.value || undefined })
            }
          >
            <option value="">不自动切换立绘</option>
            {TOKEN_SKIN_LIST.map((s) => (
              <option key={s.key} value={s.key}>
                {s.key} ({Object.keys(s.files).length}态)
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-xs"
            onClick={() => {
              const matched = findSkinKeyByName(editing.name);
              if (matched) setEditing({ ...editing, skinKey: matched });
            }}
          >
            按名匹配
          </button>
        </div>

        <div className="stat-grid">
          {(
            [
              ['dex', 'DEX'],
              ['con', 'CON'],
              ['pow', 'POW'],
              ['int', 'INT'],
              ['mov', 'MOV'],
              ['maxHp', 'HP'],
              ['san', 'SAN'],
              ['luck', '幸运'],
              ['armor', '护甲'],
              ['db', 'DB'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="mini-field">
              <span>{label}</span>
              <input
                type={k === 'db' ? 'text' : 'number'}
                value={editing.stats[k]}
                onChange={(e) => setStat(k, e.target.value)}
              />
            </label>
          ))}
        </div>
            {editing && !editing.id.startsWith('preset_') && typeof editing.stats.pow === 'number' && editing.stats.pow > 0 && (
              <div className="form-row" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={busy}
                  onClick={() => {
                    const initSan = Math.max(0, editing.stats.pow);
                    const updatedEditing = {
                      ...editing,
                      stats: { ...editing.stats, san: initSan },
                    };
                    setEditing(updatedEditing);
                    void patchRoomRoster((latest) => {
                      const cur = latest.characters[updatedEditing.id] ?? updatedEditing;
                      return {
                        ...latest,
                        characters: {
                          ...latest.characters,
                          [updatedEditing.id]: {
                            ...cur,
                            stats: { ...cur.stats, san: initSan },
                          },
                        },
                      };
                    });
                    void syncTokensHudByCharId(updatedEditing.id, { profile: updatedEditing });
                  }}
                >
                  重置当前档案SAN至意志 ({Math.max(0, editing.stats.pow)})
                </button>
              </div>
            )}

        <div className="form-row" style={{ marginTop: 8 }}>
          <label>专长点</label>
          <input
            type="number"
            style={{ width: 58 }}
            value={editing.featPoints}
            onChange={(e) =>
              setEditing({ ...editing, featPoints: Math.max(0, parseInt(e.target.value, 10) || 0) })
            }
          />
          <label>达摩克里斯</label>
          <select
            value={editing.damocles}
            onChange={(e) =>
              setEditing({
                ...editing,
                damocles: e.target.value as CharacterProfile['damocles'],
              })
            }
          >
            <option value="inactive">未开启</option>
            <option value="armed">已开启(待受伤)</option>
            <option value="activated">已激活(每轮末判)</option>
            <option value="fallen">已落剑失效</option>
          </select>
        
                  <button
                    type="button"
                    className="btn-xs"
                    disabled={isInCombatNow || (editing.feats?.length ?? 0) === 0}
                    title={
                      isInCombatNow
                        ? '战斗进行中无法重训，请在非战斗阶段洗点'
                        : '退还已选专长点数（退还点数不计入硬币可投额度；已激活/落剑达摩克里斯不可退）'
                    }
                    onClick={() => handleRetrainAllFeats()}
                  >
                    非战斗一键重训
                  </button>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {isInCombatNow ? '战斗中禁洗点' : '非战斗可自由攒点/洗点'}
                  </span></div>

        <div className="sub-heading">搭档羁绊阶位（1–3 阶）</div>
        <div className="form-row">
          <select
            value={bondPartnerId}
            onChange={(e) => setBondPartnerId(e.target.value)}
            style={{ flex: 1 }}
          >
            <option value="">选择搭档档案...</option>
            {otherChars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={bondTier}
            onChange={(e) => setBondTier(Number(e.target.value) as 1 | 2 | 3)}
          >
            <option value={1}>一阶搭档</option>
            <option value={2}>二阶搭档</option>
            <option value={3}>三阶搭档</option>
          </select>
          <button type="button" className="btn-xs" onClick={handleAddBond}>
            添加
          </button>
        </div>
        {editing.bonds.length > 0 && (
          <div className="pill-row" style={{ marginTop: 4 }}>
            {editing.bonds.map((b) => {
              const pName = roster.characters[b.partnerCharId]?.name ?? b.partnerCharId;
              return (
                <span key={b.partnerCharId} className="mini-tag ok-tag">
                  {pName} · {b.tier}阶{' '}
                  <button
                    type="button"
                    className="btn-xs"
                    style={{ padding: '0 3px', marginLeft: 2 }}
                    onClick={() =>
                      setEditing({
                        ...editing,
                        bonds: editing.bonds.filter((x) => x.partnerCharId !== b.partnerCharId),
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="sub-heading">携带武器与枪械（内置 66 款 CoC 7e 武器）</div>
        <div className="form-row" style={{ marginBottom: 4 }}>
          <select
            value={weaponGroupFilter}
            onChange={(e) => {
              const g = e.target.value as 'all' | WeaponCatalogGroupId;
              setWeaponGroupFilter(g);
              const first = WEAPON_CATALOG.find((w) => g === 'all' || w.group === g);
              if (first) setSelectedWeaponKey(first.key);
            }}
            style={{ width: 120 }}
          >
            <option value="all">全部分类 ({WEAPON_CATALOG.length})</option>
            {(Object.keys(WEAPON_GROUP_LABELS) as WeaponCatalogGroupId[]).map((gid) => (
              <option key={gid} value={gid}>
                {WEAPON_GROUP_LABELS[gid]}
              </option>
            ))}
          </select>
          <input
            value={weaponSearch}
            onChange={(e) => setWeaponSearch(e.target.value)}
            placeholder="搜武器名..."
            style={{ flex: 1, minWidth: 72 }}
          />
        </div>
        {(() => {
          const kw = weaponSearch.trim().toLowerCase();
          const filteredWeapons = WEAPON_CATALOG.filter((w) => {
            if (weaponGroupFilter !== 'all' && w.group !== weaponGroupFilter) return false;
            if (kw && !w.name.toLowerCase().includes(kw)) return false;
            return true;
          });
          const curEntry =
            filteredWeapons.find((w) => w.key === selectedWeaponKey) ?? filteredWeapons[0];
          return (
            <div className="form-row" style={{ marginBottom: 6 }}>
              <select
                value={curEntry?.key ?? ''}
                onChange={(e) => setSelectedWeaponKey(e.target.value)}
                style={{ flex: 1, minWidth: 120 }}
                disabled={filteredWeapons.length === 0}
              >
                {filteredWeapons.length === 0 ? (
                  <option value="">无匹配武器</option>
                ) : (
                  filteredWeapons.map((w) => (
                    <option key={w.key} value={w.key}>
                      {w.name}｜{w.damage}｜{w.category === 'shotgun' ? `3/6/${w.maxRangeGrids ?? 15}格` : `${w.baseRangeGrids}格`}
                      {typeof w.maxAmmo === 'number' ? `｜${w.maxAmmo}发` : ''}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                className="btn-xs accent"
                disabled={!curEntry}
                onClick={() => {
                  if (!curEntry) return;
                  setEditing({
                    ...editing,
                    weapons: [...editing.weapons, instantiateWeaponPreset(curEntry)],
                  });
                }}
              >
                +加入武器
              </button>
            </div>
          );
        })()}
        <div className="pill-row" style={{ marginBottom: 6 }}>
          {WEAPON_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="btn-xs"
              onClick={() =>
                setEditing({ ...editing, weapons: [...editing.weapons, p.build()] })
              }
            >
              {p.label}
            </button>
          ))}
        </div>
        {editing.weapons.length > 0 && (
          <div className="stack-sm">
            {editing.weapons.map((w) => (
              <div key={w.id} className="form-row">
                <input
                  value={w.name}
                  style={{ flex: 1, minWidth: 96 }}
                  onChange={(e) => updateWeapon(w.id, { name: e.target.value })}
                />
                <input
                  value={w.damage}
                  style={{ width: 58 }}
                  title="伤害骰"
                  onChange={(e) => updateWeapon(w.id, { damage: e.target.value })}
                />
                <input
                  type="number"
                  min={1}
                  style={{ width: 42 }}
                  title="基础射程(格)"
                  value={w.baseRangeGrids}
                  onChange={(e) =>
                    updateWeapon(w.id, {
                      baseRangeGrids: Math.max(1, parseInt(e.target.value, 10) || 1),
                    })
                  }
                />
                {typeof w.maxAmmo === 'number' && (
                  <input
                    type="number"
                    min={1}
                    style={{ width: 46 }}
                    title="弹匣容量"
                    value={w.maxAmmo}
                    onChange={(e) =>
                      updateWeapon(w.id, { maxAmmo: Math.max(1, parseInt(e.target.value, 10) || 1) })
                    }
                  />
                )}
                {typeof w.maxAmmo === 'number' && (
                  <input
                    type="number"
                    min={0}
                    style={{ width: 46 }}
                    title="备用弹药总数（留空不追踪）"
                    placeholder="备弹"
                    value={typeof w.reserveAmmo === 'number' ? w.reserveAmmo : ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateWeapon(w.id, {
                        reserveAmmo: raw === '' ? undefined : Math.max(0, parseInt(raw, 10) || 0),
                      });
                    }}
                  />
                )}
                <button
                  type="button"
                  className="btn-xs danger"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      weapons: editing.weapons.filter((x) => x.id !== w.id),
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="sub-heading">常用技能值</div>
        <div className="skill-grid">
          {CORE_SKILL_KEYS.map((sk) => (
            <label key={sk} className="mini-field">
              <span>{SKILL_LABELS[sk]}</span>
              <input
                type="number"
                value={editing.skills[sk] ?? 0}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    skills: {
                      ...editing.skills,
                      [sk]: Math.max(0, Math.min(100, parseInt(e.target.value, 10) || 0)),
                    },
                  })
                }
              />
            </label>
          ))}
        </div>

        <div className="sub-heading">
          专长目录（已选 {editing.feats.length} 项 · 悬停查看规则效果）
        </div>
        <div className="form-row" style={{ marginBottom: 4 }}>
          <input
            value={featSearch}
            onChange={(e) => setFeatSearch(e.target.value)}
            placeholder="搜索专长名/关键词..."
            style={{ flex: 1 }}
          />
          <select
            value={featCat}
            onChange={(e) => setFeatCat(e.target.value as 'all' | FeatCategory)}
          >
            <option value="all">全部分类 ({FEAT_CATALOG.length})</option>
            {(Object.keys(FEAT_CATEGORY_LABELS) as FeatCategory[]).map((k) => (
              <option key={k} value={k}>
                {FEAT_CATEGORY_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="feat-grid">
          {filteredFeats.map((f) => (
            <label
              key={f.id}
              className="feat-check"
              data-tip-title={f.label}
              data-tip={FEAT_TIP_OVERRIDES[f.id] ?? f.summary}
            >
              <input
                type="checkbox"
                checked={editing.feats.includes(f.id as FeatId)}
                onChange={() => toggleFeat(f.id)}
              />
              <span>{f.label}</span>
            </label>
          ))}
        </div>

        {editing.feats.includes('solidified_madness') && (
          <div className="form-row" style={{ marginTop: 8 }}>
            <label>【固定疯狂】预设症状</label>
            <select
              value={editing.solidifiedAnomaly ?? 'flee'}
              onChange={(e) =>
                setEditing({ ...editing, solidifiedAnomaly: e.target.value as AnomalyId })
              }
            >
              {ANOMALY_TABLE.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}（{a.solidifiedBonus}）
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="sub-heading" style={{ marginTop: 10 }}>
          随身物品与战术道具 ({(editing.inventory ?? []).length})
        </div>
        <div className="pill-row" style={{ marginBottom: 6 }}>
          <input
            ref={editInvXlsxRef}
            type="file"
            accept=".xlsx"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void (async () => {
                try {
                  const parsed = await parseXlsxCharacterCard(await f.arrayBuffer(), f.name);
                  const { filtered, matchedWeaponNames } = dedupeInventoryAgainstWeapons(
                    parsed.inventory,
                    editing.weapons
                  );
                  setEditing({
                    ...editing,
                    inventory: [...(editing.inventory ?? []), ...filtered],
                  });
                  setXlsxNotice(
                    `已从 ${f.name} 导入 ${filtered.length} 件物品` +
                      (matchedWeaponNames.length > 0
                        ? `（跳过武器表重复：${matchedWeaponNames.join('、')}）`
                        : '')
                  );
                } catch (err) {
                  setXlsxNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
                }
              })();
            }}
          />
          <button
            type="button"
            className="btn-xs accent"
            onClick={() => editInvXlsxRef.current?.click()}
          >
            从 .xlsx 导入随身物品
          </button>
          <input
            value={newInvName}
            placeholder="新增物品（如 手电筒 / 三幅手铐）"
            style={{ flex: 1, minWidth: 120 }}
            onChange={(e) => setNewInvName(e.target.value)}
          />
          <select
            value={newInvLoc}
            onChange={(e) => setNewInvLoc(e.target.value as 'carried' | 'backpack')}
          >
            <option value="carried">身上</option>
            <option value="backpack">背包</option>
          </select>
          <button
            type="button"
            className="btn-xs"
            disabled={!newInvName.trim()}
            onClick={() => {
              const parsed = parseItemNameAndQty(newInvName);
              if (!parsed.name) return;
              const meta = inferInventoryCategoryAndLight(parsed.name);
              setEditing({
                ...editing,
                inventory: [
                  ...(editing.inventory ?? []),
                  {
                    id: makeInventoryId('inv'),
                    name: parsed.name,
                    qty: parsed.qty,
                    category: meta.category,
                    location: newInvLoc,
                    quickCombat: meta.quickCombat,
                    equipSlot: meta.equipSlot,
                    armorValue: meta.armorValue,
                    movPenalty: meta.movPenalty,
                    lightSpec: meta.lightSpec,
                    nvgSpec: meta.nvgSpec,
                  },
                ],
              });
              setNewInvName('');
            }}
          >
            +添加
          </button>
        </div>
        {xlsxNotice && (
          <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
            {xlsxNotice}
          </div>
        )}
        {(editing.inventory ?? []).length > 0 && (
          <div className="stack-sm" style={{ maxHeight: 160, overflowY: 'auto', marginBottom: 6 }}>
            {(editing.inventory ?? []).map((it) => (
              <div key={it.id} className="form-row" style={{ fontSize: 11 }}>
                <input
                  value={it.name}
                  style={{ flex: 1, minWidth: 90 }}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      inventory: (editing.inventory ?? []).map((x) =>
                        x.id === it.id ? { ...x, name: e.target.value } : x
                      ),
                    })
                  }
                />
                <input
                  type="number"
                  min={1}
                  value={it.qty}
                  style={{ width: 42 }}
                  title="数量"
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      inventory: (editing.inventory ?? []).map((x) =>
                        x.id === it.id
                          ? { ...x, qty: Math.max(1, parseInt(e.target.value, 10) || 1) }
                          : x
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className={`btn-xs ${it.quickCombat ? 'accent' : ''}`}
                  title="切换战场快捷显示"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      inventory: (editing.inventory ?? []).map((x) =>
                        x.id === it.id ? { ...x, quickCombat: !x.quickCombat } : x
                      ),
                    })
                  }
                >
                  {it.quickCombat ? '快捷' : '普通'}
                </button>
                <span className="mini-tag">
                  {it.location === 'backpack' ? '背包' : it.concealed ? '隐' : '显'}
                </span>
                <button
                  type="button"
                  className="btn-xs"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      inventory: (editing.inventory ?? []).filter((x) => x.id !== it.id),
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="btn-grid" style={{ marginTop: 10 }}>
          <button type="button" className="accent" disabled={busy} onClick={handleSave}>
            保存常驻档案
          </button>
          <button type="button" onClick={() => setEditing(null)}>
            取消
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="stack">
      {isGm && (
        <section className="card">
          <div className="card-title-row">
            <span>开局 .sc 绑定参数（当前选中 {selection.length} 棋子）</span>
          </div>
          <div className="form-row">
            <label>开局掉SAN</label>
            <input
              type="number"
              min={0}
              style={{ width: 60 }}
              value={scLostSan}
              onChange={(e) => setScLostSan(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
            <label className="feat-check">
              <input
                type="checkbox"
                checked={scFailed}
                onChange={(e) => setScFailed(e.target.checked)}
              />
              <span>.sc 失败(掉SAN×2记初始压力)</span>
            </label>
          </div>
          <div className="pill-row" style={{ marginTop: 8 }}>
            <button type="button" className="btn-xs accent" onClick={() => setEditing(createBlankProfile('pc'))}>
              + 调查员
            </button>
            <input
              ref={newCardXlsxRef}
              type="file"
              accept=".xlsx"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                void (async () => {
                  try {
                    const parsed = await parseXlsxCharacterCard(await f.arrayBuffer(), f.name);
                    const profile = buildProfileFromParsedXlsx(parsed);
                    setXlsxNotice(
                      `已解析 ${f.name}（${parsed.template === 'classic' ? '经典人物卡' : 'v3.1.2角色卡'}）：提取 ${parsed.inventory.length} 件物品` +
                        (parsed.weapons.length > 0 ? `、${parsed.weapons.length} 件武器` : '')
                    );
                    setEditing(profile);
                  } catch (err) {
                    setXlsxNotice(`解析失败：${err instanceof Error ? err.message : String(err)}`);
                  }
                })();
              }}
            />
            <button
              type="button"
              className="btn-xs accent"
              onClick={() => newCardXlsxRef.current?.click()}
            >
              + 导入.xlsx卡
            </button>
            <button type="button" className="btn-xs" onClick={() => setEditing(createBlankProfile('animal'))}>
              + 动物伙伴
            </button>
            <button type="button" className="btn-xs" onClick={() => setEditing(createBlankProfile('npc'))}>
              + 敌方NPC
            </button>
            <button type="button" disabled={busy} onClick={() => void handleSyncPresets()}>
              ↻ 补全内置预设
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-title">
          {isGm ? `房间常驻档案 (${visibleList.length})` : `己方档案 (${visibleList.length})`}
        </div>
        {visibleList.length === 0 ? (
          <div className="muted">尚未建立档案。</div>
        ) : (
          <div className="stack-sm">
            {visibleList.map((ch) => {
              const ruler = getMovRuler(ch.stats.mov);
              return (
                <div key={ch.id} className="roster-card">
                  <div className="roster-top">
                    <strong>
                      {ch.name}{' '}
                      <span className="muted">
                        [{ch.kind === 'pc' ? 'PC' : ch.kind === 'animal' ? '宠' : 'NPC'}]
                      </span>
                    </strong>
                    <span className="muted">
                      DEX {ch.stats.dex} · HP {ch.stats.maxHp} · 标尺 {ruler.full}/{ruler.half}
                    </span>
                  </div>
                  <div className="roster-meta">
                    <span>
                      {ch.kind === 'npc' ? (ch.immuneToDamage ? '无法伤害 · 甲' : '甲') : `SAN ${ch.stats.san} · 甲`} {ch.stats.armor} · 武器 {ch.weapons.length} · 专长 {ch.feats.length}
                      {ch.bonds.length > 0 ? ` · 搭档 ${ch.bonds.length}` : ''}
                      {ch.damocles === 'activated' ? ' · 达摩激活' : ''}{(ch.turnsPerRound ?? 1) > 1 ? ` · ${ch.turnsPerRound}动` : ''}{(ch.reactionsPerRound ?? 0) > 1 ? ` · ${ch.reactionsPerRound}反` : ''}{ch.regenMode === 'full' ? ' · 满血再生' : ch.regenMode === 'fixed' && (ch.regenAmount ?? 0) > 0 ? ` · 回${ch.regenAmount}` : ''}{ch.kind === 'npc' && hasRedCircleMechanism(ch) ? ' · 仇恨锁定' : ''}{ch.kind === 'npc' && getEffectiveScFormula(ch) ? ` · SC:${getEffectiveScFormula(ch)}` : ''}
                    </span>
                  </div>
                  <div className="pill-row" style={{ marginTop: 6 }}>
                    {isGm ? (
                      <>
                        <button
                          type="button"
                          className="btn-xs accent"
                          disabled={busy || selection.length === 0}
                          onClick={() => void handleBindSelected(ch)}
                        >
                          绑定到选中棋子
                        </button>
                        {!ch.id.startsWith('preset_') && typeof ch.stats.pow === 'number' && ch.stats.pow > 0 && (
                          <button
                            type="button"
                            className="btn-xs"
                            disabled={busy}
                            title={`恢复 SAN 至意志上限 (POW = ${Math.max(0, ch.stats.pow)})`}
                            onClick={() => {
                              const initSan = Math.max(0, ch.stats.pow);
                              const updatedCh = {
                                ...ch,
                                stats: {
                                  ...ch.stats,
                                  san: initSan,
                                },
                              };
                              void patchRoomRoster((latest) => {
                                const cur = latest.characters[ch.id] ?? updatedCh;
                                return {
                                  ...latest,
                                  characters: {
                                    ...latest.characters,
                                    [ch.id]: {
                                      ...cur,
                                      stats: { ...cur.stats, san: initSan },
                                    },
                                  },
                                };
                              });
                              void syncTokensHudByCharId(ch.id, { profile: updatedCh });
                            }}
                          >
                            重置SAN({Math.max(0, ch.stats.pow)})
                          </button>
                        )}
                        <button type="button" className="btn-xs" onClick={() => setEditing(ch)}>
                          编辑
                        </button>
                        {ch.kind === 'pc' && (
                          <button
                            type="button"
                            className={`btn-xs ${!isInCombatNow && (ch.featPoints ?? 0) > 0 ? 'accent' : ''}`}
                            disabled={busy}
                            title={
                              isInCombatNow
                                ? '战斗中仅可查看专长（禁止解锁与重训）'
                                : '打开专长配置与免费重训弹窗'
                            }
                            onClick={() => void openExtensionModal('feat_select', { charId: ch.id })}
                          >
                            {isInCombatNow ? '专长' : `专长(${ch.featPoints ?? 0}点)`}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-xs danger"
                          disabled={busy}
                          onClick={() => void handleDelete(ch.id, ch.name)}
                        >
                          删
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={`btn-xs ${claimedCharIds.includes(ch.id) ? 'claimed-btn' : 'accent'}`}
                          data-tip-title={claimedCharIds.includes(ch.id) ? '已绑定为你的棋子' : '绑定为你的棋子'}
                          data-tip={
                            claimedCharIds.includes(ch.id)
                              ? '轮到该角色回合时将自动为你开放底部动作栏（再次点击可解除绑定）。'
                              : '绑定后，仅在轮到该角色回合时为你开放并自动弹出底部动作栏。'
                          }
                          onClick={() => onToggleClaimChar(ch.id)}
                        >
                          {claimedCharIds.includes(ch.id) ? '我的棋子' : '绑定为我的棋子'}
                        </button>
                        <button type="button" className="btn-xs" onClick={() => setViewing(ch)}>
                          查看详情
                        </button>
                        {ch.kind === 'pc' && claimedCharIds.includes(ch.id) && (
                          <button
                            type="button"
                            className={`btn-xs ${!isInCombatNow && (ch.featPoints ?? 0) > 0 ? 'accent' : ''}`}
                            title={
                              isInCombatNow
                                ? '战斗轮进行中禁止切换或重训专长（仅可只读查看）'
                                : '非战斗期随时花点解锁专长或免费重训'
                            }
                            onClick={() => void openExtensionModal('feat_select', { charId: ch.id })}
                          >
                            {isInCombatNow ? '查看专长' : `专长(${ch.featPoints ?? 0}点)`}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {isGm && (
        <section className="card stack-sm">
          <div className="card-title-row">
            <span>批量导入 / 导出档案 JSON</span>
            <span className="muted">KP 专用</span>
          </div>
          <div className="pill-row">
            <button
              type="button"
              className="btn-xs"
              disabled={busy}
              onClick={() => {
                const payload = JSON.stringify(Object.values(roster.characters), null, 2);
                setBatchJson(payload);
                const bytes = measureRosterStorageBytes(roster);
                setBatchNotice(`已导出当前 ${Object.keys(roster.characters).length} 份档案（容量占用约 ${Math.round((bytes / 16384) * 100)}%）`);
              }}
            >
              导出当前档案
            </button>
            <button
              type="button"
              className="btn-xs accent"
              disabled={busy || !batchJson.trim()}
              onClick={() => {
                void (async () => {
                  setBusy(true);
                  try {
                    const parsed = JSON.parse(batchJson) as unknown;
                    let incoming: unknown[] = [];
                    if (Array.isArray(parsed)) {
                      incoming = parsed;
                    } else if (parsed && typeof parsed === 'object') {
                      const obj = parsed as Record<string, unknown>;
                      if (Array.isArray(obj.characters)) {
                        incoming = obj.characters;
                      } else if (obj.characters && typeof obj.characters === 'object') {
                        incoming = Object.values(obj.characters as Record<string, unknown>);
                      } else if (typeof obj.id === 'string' && typeof obj.name === 'string') {
                        incoming = [obj];
                      }
                    }
                    if (incoming.length === 0) {
                      setBatchNotice('导入失败：未找到有效档案数组或对象（需包含 id / name / stats）');
                      return;
                    }
                    const nextChars: Record<string, CharacterProfile> = { ...roster.characters };
                    let added = 0;
                    let updated = 0;
                    for (const raw of incoming) {
                      if (!raw || typeof raw !== 'object') continue;
                      const c = raw as Partial<CharacterProfile>;
                      if (!c.id || !c.name || !c.stats) continue;
                      const existed = Boolean(nextChars[c.id]);
                      const normalized: CharacterProfile = {
                        id: String(c.id),
                        name: String(c.name),
                        kind: c.kind === 'pc' || c.kind === 'animal' || c.kind === 'npc' ? c.kind : 'npc',
                        sizeGrids:
                          c.sizeGrids === 0.5 || c.sizeGrids === 1 || c.sizeGrids === 2 || c.sizeGrids === 3
                            ? c.sizeGrids
                            : 1,
                        stats: {
                          str: Number(c.stats.str ?? 50),
                          con: Number(c.stats.con ?? 50),
                          siz: Number(c.stats.siz ?? 50),
                          dex: Number(c.stats.dex ?? 50),
                          app: Number(c.stats.app ?? 0),
                          int: Number(c.stats.int ?? 40),
                          pow: Number(c.stats.pow ?? 50),
                          edu: Number(c.stats.edu ?? 0),
                          mov: Number(c.stats.mov ?? 7),
                          maxHp: Number(c.stats.maxHp ?? 10),
                          san: Number(c.stats.san ?? 0),
                          luck: Number(c.stats.luck ?? 0),
                          armor: Number(c.stats.armor ?? 0),
                          db: String(c.stats.db ?? '0'),
                        },
                        vision:
                          c.vision === 'darkvision' || c.vision === 'low_light' || c.vision === 'normal'
                            ? c.vision
                            : 'normal',
                        skills: c.skills ?? {},
                        weapons: Array.isArray(c.weapons) ? c.weapons : [],
                        inventory: Array.isArray(c.inventory) ? c.inventory : undefined,
                        equippedGear: c.equippedGear,
                        feats: Array.isArray(c.feats) ? c.feats : [],
                        bonds: Array.isArray(c.bonds) ? c.bonds : [],
                        featPoints: Number(c.featPoints ?? 0),
                        damocles: c.damocles ?? 'inactive',
                        skinKey: c.skinKey ?? findSkinKeyByName(String(c.name)),
                        turnsPerRound:
                          c.turnsPerRound === 1 || c.turnsPerRound === 2 || c.turnsPerRound === 3
                            ? c.turnsPerRound
                            : 1,
                        reactionsPerRound:
                          typeof c.reactionsPerRound === 'number' && c.reactionsPerRound > 0
                            ? Math.floor(c.reactionsPerRound)
                            : undefined,
                        regenMode:
                          c.regenMode === 'fixed' || c.regenMode === 'full' ? c.regenMode : undefined,
                        regenAmount:
                          c.regenMode === 'fixed' && typeof c.regenAmount === 'number' && c.regenAmount > 0
                            ? Math.floor(c.regenAmount)
                            : undefined,
                        regenLabel: c.regenLabel ? String(c.regenLabel) : undefined,
                        sneakDamageFormula: c.sneakDamageFormula
                          ? String(c.sneakDamageFormula).trim() || undefined
                          : undefined,
                        immuneToDamage: Boolean(c.immuneToDamage),
                        disableCharge:
                          typeof c.disableCharge === 'boolean' ? c.disableCharge : undefined,
                        voiceType: c.voiceType,
                        customHurtSfxSlot: c.customHurtSfxSlot,
                        customHurtFiles: c.customHurtFiles,
                        hasRedCircle: c.hasRedCircle,
                        scFormula: c.scFormula,
                        intel: c.intel,
                        ownerCharId: c.ownerCharId,
                      };
                      nextChars[normalized.id] = normalized;
                      if (existed) updated += 1;
                      else added += 1;
                    }
                    if (added + updated === 0) {
                      setBatchNotice('导入失败：档案条目缺少 id / name / stats 字段');
                      return;
                    }
                    const savedRoster = await patchRoomRoster((latest) => ({
                      ...latest,
                      version: 1,
                      characters: {
                        ...latest.characters,
                        ...nextChars,
                      },
                    }));
                    const writtenBytes = measureRosterStorageBytes(savedRoster);
                    const totalCount = Object.keys(savedRoster.characters).length;
                    const summary = `批量导入成功：新增 ${added} 份 / 更新 ${updated} 份（房间共 ${totalCount} 份，容量占用 ${Math.round((writtenBytes / 16384) * 100)}%）`;
                    setBatchNotice(summary);
                    await broadcastLog('system', '批量导入角色/怪物档案', summary);
                    await OBR.notification.show(summary, 'SUCCESS').catch(() => {});
                  } catch (err) {
                    setBatchNotice(`JSON 解析或写入失败：${err instanceof Error ? err.message : String(err)}`);
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              合并导入档案
            </button>
          </div>
          <textarea
            rows={4}
            value={batchJson}
            onChange={(e) => setBatchJson(e.target.value)}
            placeholder="粘贴档案数据（JSON）一键导入怪物卡或角色卡..."
            style={{ width: '100%', fontFamily: 'Consolas, monospace', fontSize: 10.5 }}
          />
          {batchNotice && <div className="muted">{batchNotice}</div>}
        </section>
      )}
    </div>
  );
}
