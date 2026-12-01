import { useEffect, useState } from 'react';
import OBR, { type Item } from '@owlbear-rodeo/sdk';
import { META_KEYS, POPOVER_IDS, type EnvTagMetadata } from '../types/metadata';
import {
  LIGHT_PRESETS,
  type WallKind,
} from '../geometry/parasiticAdapter';
import { broadcastLog } from '../obr/broadcast';

interface Props {
  itemId: string;
}

export function EnvTagModal({ itemId }: Props) {
  const [item, setItem] = useState<Item | null>(null);
  const [wallKind, setWallKind] = useState<'none' | WallKind>('none');
  const [lightMode, setLightMode] = useState<'none' | 'dim_only' | 'normal' | 'bright'>('none');
  const [radiusGrids, setRadiusGrids] = useState<number>(6);
  const [extendGrids, setExtendGrids] = useState<number>(12);
  const [lightShape, setLightShape] = useState<'circle' | 'cone'>('circle');
  const [coneAngleDeg, setConeAngleDeg] = useState<number>(60);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!OBR.isAvailable || !itemId) return;
    OBR.onReady(async () => {
      const found = await OBR.scene.items.getItems([itemId]);
      const target = found[0] ?? null;
      setItem(target);
      if (target) {
        const tag = target.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined;
        if (tag?.wallKind) {
          setWallKind(tag.wallKind);
        }
        if (tag?.lightOverride) {
          setLightMode(tag.lightOverride.tier);
          setRadiusGrids(tag.lightOverride.radiusGrids);
          setExtendGrids(tag.lightOverride.extendGrids);
          setLightShape(tag.lightOverride.shape);
          setConeAngleDeg(tag.lightOverride.coneAngleDeg ?? 60);
        }
      }
    });
  }, [itemId]);

  const closeModal = () => void OBR.modal.close(POPOVER_IDS.MODAL_ROUTER);

  const applyPreset = (presetId: string) => {
    const p = LIGHT_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setLightMode(p.tier);
    setRadiusGrids(p.radiusGrids);
    setExtendGrids(p.extendGrids);
    setLightShape(p.shape);
    setConeAngleDeg(p.coneAngleDeg);
  };

  const handleSave = async () => {
    if (!item) return;
    setBusy(true);
    try {
      const nextTag: EnvTagMetadata = {
        ...((item.metadata?.[META_KEYS.ENV_TAG] as EnvTagMetadata | undefined) ?? {}),
      };

      if (wallKind === 'none') {
        delete nextTag.wallKind;
      } else {
        nextTag.wallKind = wallKind;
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

      await OBR.scene.items.updateItems([item.id], (drafts) => {
        for (const d of drafts) {
          if (Object.keys(nextTag).length === 0) {
            delete d.metadata[META_KEYS.ENV_TAG];
          } else {
            d.metadata[META_KEYS.ENV_TAG] = nextTag;
          }
        }
      });

      const parts: string[] = [];
      if (nextTag.wallKind) parts.push(`墙体=${nextTag.wallKind}`);
      if (nextTag.lightOverride) {
        parts.push(
          `光源=${nextTag.lightOverride.tier}(${nextTag.lightOverride.radiusGrids}/${nextTag.lightOverride.extendGrids}格)`
        );
      }

      await broadcastLog(
        'system',
        `🏷️ 环境标注更新：${item.name || item.id.slice(0, 6)}`,
        parts.length > 0 ? parts.join('，') : '已清除手动标注（恢复默认寄生识别）'
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <header className="panel-header">
        <h1>🏷️ 墙体 / 门 / 光源标注</h1>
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
              <span className="muted">[{item.layer} / {item.type}]</span>
            </div>

            <div className="sub-heading">1. 墙体与门遮挡属性</div>
            <select
              value={wallKind}
              onChange={(e) => setWallKind(e.target.value as 'none' | WallKind)}
            >
              <option value="none">未手动标注（走 Smoke & Spectre! 自动识别）</option>
              <option value="solid">实心墙体（阻断射线与光照）</option>
              <option value="low_wall">半人高矮墙/窗框（仅对6格内有效/近者无视）</option>
              <option value="door_closed">关闭的门（视同实心墙阻断）</option>
              <option value="door_open">敞开的门（不阻断视线与光照）</option>
            </select>

            <div className="sub-heading">2. 光源属性与规则书标准预设</div>
            <div className="pill-row">
              {LIGHT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn-xs"
                  onClick={() => applyPreset(p.id)}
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
                      onChange={(e) => setConeAngleDeg(Math.max(15, parseInt(e.target.value, 10) || 60))}
                    />
                  </>
                )}
              </div>
            )}

            <div className="sub-heading">3. 底层属性诊断（用于适配 Full Suite 自动识别）</div>
            <pre
              style={{
                margin: 0,
                padding: 6,
                background: '#0d0f14',
                border: '1px solid var(--border-subtle)',
                borderRadius: 4,
                fontSize: 10.5,
                maxHeight: 110,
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