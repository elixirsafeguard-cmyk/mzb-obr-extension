import { closeScaledModal } from '../rules/uiScale';
import { useEffect, useState } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import {
  META_KEYS,
  POPOVER_IDS,
  type BreakDifficulty,
  type DestructibleKind,
  type EnvTagMetadata,
} from '../types/metadata';
import { LIGHT_PRESETS, type WallKind } from '../geometry/parasiticAdapter';
import {
  BREAK_DIFF_LABELS,
  DESTRUCTIBLE_PRESETS,
} from '../rules/destructibleRules';
import { syncDestructibleHud } from '../obr/destructibleHudRenderer';

interface Props {
  itemId: string;
}

export function EnvTagModal({ itemId }: Props) {
  const [item, setItem] = useState<Item | null>(null);
  const [wallKind, setWallKind] = useState<'none' | WallKind>('none');
  const [terrainKind, setTerrainKind] = useState<'none' | NonNullable<EnvTagMetadata['terrainKind']>>('none');
  const [squeezeMinSiz, setSqueezeMinSiz] = useState<string>('');
  const [squeezeCrowdLimit, setSqueezeCrowdLimit] = useState<string>('');
  const [lightMode, setLightMode] = useState<'none' | 'dim_only' | 'normal' | 'bright'>('none');
  const [radiusGrids, setRadiusGrids] = useState<number>(6);
  const [extendGrids, setExtendGrids] = useState<number>(12);
  const [lightShape, setLightShape] = useState<'circle' | 'cone'>('circle');
  const [coneAngleDeg, setConeAngleDeg] = useState<number>(60);

  // 可破坏门 / 掩体 / 障碍物状态
  const [destrEnabled, setDestrEnabled] = useState<boolean>(false);
  const [destrLabel, setDestrLabel] = useState<string>('木门');
  const [destrKind, setDestrKind] = useState<DestructibleKind>('door');
  const [destrHp, setDestrHp] = useState<number>(10);
  const [destrMaxHp, setDestrMaxHp] = useState<number>(10);
  const [destrHardness, setDestrHardness] = useState<number>(1);
  const [destrBreakDiff, setDestrBreakDiff] = useState<BreakDifficulty>('regular');
  const [destrOnDestroy, setDestrOnDestroy] = useState<'delete' | 'rubble'>('delete');
  const [destrSpawn, setDestrSpawn] = useState<'none' | 'water' | 'steam' | 'fire'>('none');

  const [hideFromPlayers, setHideFromPlayers] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!OBR.isAvailable || !itemId) return;
    OBR.onReady(async () => {
      const found = await OBR.scene.items.getItems([itemId]);
      const target = found[0] ?? null;
      setItem(target);
      if (target) {
        setHideFromPlayers(target.visible === false);
        const tag = target.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
        if (tag?.wallKind) {
          setWallKind(tag.wallKind);
        }
        if (tag?.terrainKind) {
          setTerrainKind(tag.terrainKind);
        }
        if (typeof tag?.squeezeMinSiz === 'number' && tag.squeezeMinSiz > 0) {
          setSqueezeMinSiz(String(tag.squeezeMinSiz));
        }
        if (typeof tag?.squeezeCrowdLimit === 'number' && tag.squeezeCrowdLimit > 0) {
          setSqueezeCrowdLimit(String(tag.squeezeCrowdLimit));
        }
        if (tag?.lightOverride) {
          setLightMode(tag.lightOverride.tier);
          setRadiusGrids(tag.lightOverride.radiusGrids);
          setExtendGrids(tag.lightOverride.extendGrids);
          setLightShape(tag.lightOverride.shape);
          setConeAngleDeg(tag.lightOverride.coneAngleDeg ?? 60);
        }
        if (tag?.destructible?.enabled) {
          const d = tag.destructible;
          setDestrEnabled(true);
          setDestrLabel(d.label || target.name || '门/障碍');
          setDestrKind(d.kind);
          setDestrHp(d.hp);
          setDestrMaxHp(d.maxHp);
          setDestrHardness(d.hardness);
          setDestrBreakDiff(d.breakDiff);
          setDestrOnDestroy(d.onDestroy);
          setDestrSpawn(d.onDestroySpawn ?? tag?.prop?.onDestroySpawn ?? 'none');
        } else if (target.name) {
          setDestrLabel(target.name);
        }
      }
    });
  }, [itemId]);

  const closeModal = () => void closeScaledModal(POPOVER_IDS.MODAL_ROUTER);

  const applyLightPreset = (presetId: string) => {
    const p = LIGHT_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setLightMode(p.tier);
    setRadiusGrids(p.radiusGrids);
    setExtendGrids(p.extendGrids);
    setLightShape(p.shape);
    setConeAngleDeg(p.coneAngleDeg);
  };

  const applyDestructiblePreset = (presetId: string) => {
    const p = DESTRUCTIBLE_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setDestrEnabled(true);
    setDestrLabel(p.label.split('/')[0]);
    setDestrKind(p.kind);
    setDestrHp(p.hp);
    setDestrMaxHp(p.hp);
    setDestrHardness(p.hardness);
    setDestrBreakDiff(p.breakDiff);
    setDestrOnDestroy(p.onDestroy);
    if (p.suggestedWallKind && wallKind === 'none') {
      setWallKind(p.suggestedWallKind);
    }
  };

  const handleSave = async () => {
    if (!item) return;
    setBusy(true);
    try {
      const prevTag = (item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {};
      const nextTag: EnvTagMetadata = { ...prevTag };

      if (wallKind === 'none') {
        delete nextTag.wallKind;
      } else {
        nextTag.wallKind = wallKind;
      }

      if (terrainKind === 'none') {
        delete nextTag.terrainKind;
        delete nextTag.squeezeMinSiz;
        delete nextTag.squeezeCrowdLimit;
      } else {
        nextTag.terrainKind = terrainKind;
        if (terrainKind === 'squeeze_half' || terrainKind === 'squeeze_tight') {
          const parsedSiz = parseInt(squeezeMinSiz, 10);
          if (Number.isFinite(parsedSiz) && parsedSiz > 0) {
            nextTag.squeezeMinSiz = parsedSiz;
          } else {
            delete nextTag.squeezeMinSiz;
          }
          const parsedCrowd = parseInt(squeezeCrowdLimit, 10);
          if (terrainKind === 'squeeze_half' && Number.isFinite(parsedCrowd) && parsedCrowd > 0) {
            nextTag.squeezeCrowdLimit = parsedCrowd;
          } else {
            delete nextTag.squeezeCrowdLimit;
          }
        } else {
          delete nextTag.squeezeMinSiz;
          delete nextTag.squeezeCrowdLimit;
        }
      }

      if (lightMode === 'none') {
        delete nextTag.lightOverride;
      } else {
        nextTag.lightOverride = {
          tier: lightMode,
          radiusGrids: lightMode === 'dim_only' ? 0 : Math.max(0, radiusGrids),
          extendGrids: Math.max(lightMode === 'dim_only' ? 1 : radiusGrids, extendGrids),
          shape: lightShape,
          coneAngleDeg: lightShape === 'cone' ? coneAngleDeg : 360,
        };
      }

      if (!destrEnabled) {
        delete nextTag.destructible;
      } else {
        const safeMax = Math.max(1, Math.round(destrMaxHp));
        const safeHp = Math.max(0, Math.min(safeMax, Math.round(destrHp)));
        const origWall =
          wallKind === 'solid' || wallKind === 'low_wall' || wallKind === 'glass_window' || wallKind === 'iron_grate' || wallKind === 'door_closed'
            ? wallKind
            : prevTag.destructible?.originalWallKind;
        nextTag.destructible = {
          enabled: true,
          label: destrLabel.trim() || item.name || '门/障碍',
          kind: destrKind,
          hp: safeHp,
          maxHp: safeMax,
          hardness: Math.max(0, Math.round(destrHardness)),
          breakDiff: destrBreakDiff,
          onDestroy: destrOnDestroy,
          ...(destrSpawn !== 'none' ? { onDestroySpawn: destrSpawn } : {}),
          originalWallKind: origWall,
          originalCover: prevTag.coverOverride,
          destroyed: safeHp <= 0,
        };
      }

      await OBR.scene.items.updateItems([item.id], (drafts) => {
        for (const d of drafts) {
          d.visible = !hideFromPlayers;
          if (Object.keys(nextTag).length === 0) {
            delete d.metadata[META_KEYS.ENV_TAG];
          } else {
            d.metadata[META_KEYS.ENV_TAG] = nextTag;
          }
        }
      });

      await syncDestructibleHud(item.id, nextTag);

      const wallLabelMap: Record<string, string> = {
        solid: '实心墙',
        low_wall: '矮墙',
        glass_window: '玻璃窗',
        iron_grate: '铁栅栏',
        door_closed: '关闭门',
        door_open: '敞开门',
        curtain: '帷幕',
      };
      const terrainLabelMap: Record<string, string> = {
        difficult: '困难地形',
        high_ground: '高台',
        hiding_spot: '藏身处',
        water: '积水区',
        burning: '燃烧火海',
        gas: '毒气/烟雾',
        oil: '油污区',
        squeeze_half: '狭窄受限',
        squeeze_tight: '极度拥挤',
        fall_zone: '坠落边缘',
      };
      const parts: string[] = [];
      if (nextTag.wallKind) parts.push(`墙体=${wallLabelMap[nextTag.wallKind] ?? nextTag.wallKind}`);
      if (nextTag.terrainKind) parts.push(`区域=${terrainLabelMap[nextTag.terrainKind] ?? nextTag.terrainKind}`);
      if (nextTag.destructible?.enabled) {
        const dd = nextTag.destructible;
        parts.push(
          `可破坏[${dd.label}]: ${dd.hp}/${dd.maxHp} HP, 硬度 ${dd.hardness}, 破门=${BREAK_DIFF_LABELS[dd.breakDiff]}, 归零=${dd.onDestroy === 'delete' ? '自动删除' : '转困难地形'}`
        );
      }
      if (nextTag.lightOverride) {
        parts.push(
          `光源=${nextTag.lightOverride.tier}(${nextTag.lightOverride.radiusGrids}/${nextTag.lightOverride.extendGrids}格)`
        );
      }

      await OBR.notification.show(
        `[仅KP] 环境标注已保存：${parts.length > 0 ? parts.join('，') : '已清除标注'}${hideFromPlayers ? '（已对PL隐藏）' : ''}`,
        'INFO'
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>门/掩体血量 · 墙体 · 光源标注</h1>
        <button type="button" className="btn-xs" onClick={closeModal}>
          关闭
        </button>
      </header>

      {!item ? (
        <p className="muted">正在读取选中物件...</p>
      ) : (
        <div className="stack">
          <section className="card stack-sm">
            <div>
              <strong>物件：{item.name || item.id.slice(0, 8)}</strong>{' '}
              <span className="muted">
                [{item.layer} / {item.type}]
              </span>
            </div>

            <div className="sub-heading">1. 墙体与门遮挡属性</div>
            <select
              value={wallKind}
              onChange={(e) => setWallKind(e.target.value as 'none' | WallKind)}
            >
              <option value="none">未手动标注（走 Smoke &amp; Spectre! 自动识别）</option>
              <option value="solid">实心墙体 / 全掩体（阻断射线与光照）</option>
              <option value="low_wall">半人高矮墙 / 半掩体 / 窗框（近者无视）</option>
              <option value="glass_window">玻璃窗 / 玻璃隔断（不挡视线 · 普通掩蔽 · 可击碎）</option>
              <option value="iron_grate">铁栅栏 / 铁丝网（不挡视线 · 隔栏可射 · 禁穿行）</option>
              <option value="door_closed">关闭的门（视同全掩体阻断）</option>
              <option value="door_open">敞开的门（不阻断视线与光照）</option>
            </select>

            <div className="sub-heading">2. 地形与特殊区域（踩入自动生效）</div>
            <select
              value={terrainKind}
              onChange={(e) =>
                setTerrainKind(e.target.value as 'none' | NonNullable<EnvTagMetadata['terrainKind']>)
              }
            >
              <option value="none">无区域 / 介质属性</option>
              <option value="high_ground">高台区域（踩入自动切高台态 · 高打低无视软掩蔽）</option>
              <option value="squeeze_half">狭窄空间（踩入自动挂狭窄受限 · 离开解除）</option>
              <option value="squeeze_tight">极度拥挤区（踩入自动挂极度拥挤 · 离开解除）</option>
              <option value="hiding_spot">可交互藏身处（铁皮柜 / 桌底 / 帘后）</option>
              <option value="water">积水区（导电 / 灭火生雾 自动抓取区内棋子）</option>
              <option value="flammable">易燃介质区（油酒 / 枯草 引燃自动抓取区内棋子）</option>
              <option value="gas">易燃气雾区（遇明火爆燃 自动抓取区内棋子）</option>
              <option value="burning">燃烧格（常光 · 回合末 1d6+着火）</option>
            </select>

            {(terrainKind === 'squeeze_half' || terrainKind === 'squeeze_tight') && (
              <div className="form-row" style={{ marginTop: 4 }}>
                <label title="仅体型 SIZ ≥ 该值的单位触发挤行；留空表示所有体型均触发">
                  最小体型 SIZ
                </label>
                <input
                  type="number"
                  min={0}
                  max={200}
                  placeholder="全员(如70/80)"
                  style={{ width: 92 }}
                  value={squeezeMinSiz}
                  onChange={(e) => setSqueezeMinSiz(e.target.value)}
                />
                {terrainKind === 'squeeze_half' && (
                  <>
                    <label title="区域内触发体型人数超过此值时，大体型(SIZ≥80)自动升级极度拥挤">
                      拥挤上限
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      placeholder="不限(如3)"
                      style={{ width: 72 }}
                      value={squeezeCrowdLimit}
                      onChange={(e) => setSqueezeCrowdLimit(e.target.value)}
                    />
                  </>
                )}
              </div>
            )}

            <div className="sub-heading">2. 可破坏生命值（门 / 掩体 / 障碍）</div>
            <label className="feat-check">
              <input
                type="checkbox"
                checked={destrEnabled}
                onChange={(e) => setDestrEnabled(e.target.checked)}
              />
              <span>
                启用可破坏耐久（不进先攻、无压力条、受击跳过闪避、≤50% 自动破洞/降掩蔽）
              </span>
            </label>

            <div className="pill-row">
              {DESTRUCTIBLE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn-xs"
                  title={`HP ${p.hp} / 硬度 ${p.hardness} / ${BREAK_DIFF_LABELS[p.breakDiff]} / 归零${p.onDestroy === 'delete' ? '自动删除' : '转困难地形'}`}
                  onClick={() => applyDestructiblePreset(p.id)}
                >
                  {p.label.split('/')[0]}
                </button>
              ))}
            </div>

            {destrEnabled && (
              <div className="stack-sm" style={{ paddingTop: 4 }}>
                <div className="form-row">
                  <label>名称</label>
                  <input
                    type="text"
                    style={{ width: 112 }}
                    value={destrLabel}
                    onChange={(e) => setDestrLabel(e.target.value)}
                  />
                  <label>类别</label>
                  <select
                    value={destrKind}
                    onChange={(e) => setDestrKind(e.target.value as DestructibleKind)}
                  >
                    <option value="door">门 (≤50%劈出破洞)</option>
                    <option value="cover">掩体 (≤50%降级/硬度0)</option>
                    <option value="obstacle">障碍物</option>
                  </select>
                </div>

                <div className="form-row">
                  <label>HP</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    style={{ width: 50 }}
                    value={destrHp}
                    onChange={(e) => setDestrHp(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  />
                  <span>/</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    style={{ width: 50 }}
                    value={destrMaxHp}
                    onChange={(e) => {
                      const v = Math.max(1, parseInt(e.target.value, 10) || 1);
                      setDestrMaxHp(v);
                      if (destrHp > v) setDestrHp(v);
                    }}
                  />
                  <label>硬度</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    style={{ width: 44 }}
                    value={destrHardness}
                    onChange={(e) => setDestrHardness(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  />
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => setDestrHp(destrMaxHp)}
                  >
                    回满
                  </button>
                </div>

                <div className="form-row">
                  <label>蛮力破门</label>
                  <select
                    value={destrBreakDiff}
                    onChange={(e) => setDestrBreakDiff(e.target.value as BreakDifficulty)}
                  >
                    <option value="regular">常规 STR</option>
                    <option value="hard">困难 STR</option>
                    <option value="extreme">极难 STR</option>
                    <option value="impossible">无法徒手撞开</option>
                  </select>
                  <label>0 HP 归零</label>
                  <select
                    value={destrOnDestroy}
                    onChange={(e) => setDestrOnDestroy(e.target.value as 'delete' | 'rubble')}
                  >
                    <option value="delete">自动从地图删除</option>
                    <option value="rubble">留残骸并转困难地形</option>
                  </select>
                </div>
                <div className="form-row">
                  <label>摧毁后生成区域</label>
                  <select
                    value={destrSpawn}
                    onChange={(e) =>
                      setDestrSpawn(e.target.value as 'none' | 'water' | 'steam' | 'fire')
                    }
                  >
                    <option value="none">无额外介质</option>
                    <option value="water">积水区（自动灭火生20%蒸汽）</option>
                    <option value="steam">蒸汽区（20%普通隐蔽）</option>
                    <option value="fire">燃烧火海（1d6+着火）</option>
                  </select>
                </div>
              </div>
            )}

            <div className="sub-heading">3. 光源属性与规则书标准预设</div>
            <div className="pill-row">
              {LIGHT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn-xs"
                  onClick={() => applyLightPreset(p.id)}
                >
                  {p.label.split(' ')[0]}
                </button>
              ))}
            </div>

            <div className="form-row" style={{ marginTop: 6 }}>
              <label>光照级</label>
              <select
                value={lightMode}
                onChange={(e) =>
                  setLightMode(e.target.value as 'none' | 'dim_only' | 'normal' | 'bright')
                }
              >
                <option value="none">非手动光源</option>
                <option value="dim_only">仅昏暗光圈</option>
                <option value="normal">常规光源(内常光/外昏暗)</option>
                <option value="bright">强光光源(内强光/外常光)</option>
              </select>
              <label>形状</label>
              <select
                value={lightShape}
                disabled={lightMode === 'none'}
                onChange={(e) => setLightShape(e.target.value as 'circle' | 'cone')}
              >
                <option value="circle">360° 圆形</option>
                <option value="cone">定向锥形</option>
              </select>
            </div>

            {lightMode !== 'none' && (
              <div className="form-row">
                <label>内圈半径(格)</label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  style={{ width: 54 }}
                  value={radiusGrids}
                  onChange={(e) => setRadiusGrids(Math.max(0, parseFloat(e.target.value) || 0))}
                />
                <label>外圈延伸(格)</label>
                <input
                  type="number"
                  min={1}
                  max={80}
                  style={{ width: 54 }}
                  value={extendGrids}
                  onChange={(e) => setExtendGrids(Math.max(1, parseFloat(e.target.value) || 1))}
                />
                {lightShape === 'cone' && (
                  <>
                    <label>张角°</label>
                    <input
                      type="number"
                      min={15}
                      max={180}
                      style={{ width: 52 }}
                      value={coneAngleDeg}
                      onChange={(e) =>
                        setConeAngleDeg(Math.max(15, parseInt(e.target.value, 10) || 60))
                      }
                    />
                  </>
                )}
              </div>
            )}

            <details style={{ marginTop: 8 }}>
              <summary className="muted" style={{ cursor: 'pointer', fontSize: 11 }}>
                展开技术属性详情（调试用）
              </summary>
              <pre
                style={{
                  margin: '4px 0 0',
                  padding: 6,
                  background: '#0d0f14',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 4,
                  fontSize: 10.5,
                  maxHeight: 90,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                }}
              >
                {JSON.stringify(
                  {
                    layer: item.layer,
                    type: item.type,
                    visible: item.visible,
                    metaKeys: Object.keys(item.metadata ?? {}),
                    metadata: item.metadata,
                  },
                  null,
                  2
                )}
              </pre>
            </details>

            <label className="feat-check" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                checked={hideFromPlayers}
                onChange={(e) => setHideFromPlayers(e.target.checked)}
              />
              <span>保存时对 PL 隐藏该物件（仅 KP 半透明可见，自动检测照常生效）</span>
            </label>

            <div className="btn-grid" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="accent"
                disabled={busy}
                onClick={() => void handleSave()}
              >
                保存环境标注
              </button>
              <button type="button" onClick={closeModal}>
                取消
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
