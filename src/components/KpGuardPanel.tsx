import { useEffect, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import type { RoomGuardMetadata } from '../types/metadata';
import { safeObrUnsub } from '../obr/gmLeaderElection';
import {
  createDefaultRoomGuard,
  extractRoomGuard,
  patchRoomGuard,
  readRoomGuard,
} from '../obr/storage';

export function KpGuardPanel() {
  const [guard, setGuard] = useState<RoomGuardMetadata>(() => createDefaultRoomGuard());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!OBR.isAvailable) return;
    let disposed = false;
    let unsub: (() => void) | null = null;
    const attach = () => {
      if (disposed) return;
      void readRoomGuard().then((g) => {
        if (!disposed) setGuard(g);
      }).catch(() => {});
      try {
        unsub = OBR.room.onMetadataChange((meta) => {
          setGuard(extractRoomGuard(meta));
        });
      } catch {
        unsub = null;
      }
    };
    if (OBR.isReady === false && typeof OBR.onReady === 'function') {
      OBR.onReady(attach);
    } else {
      attach();
    }
    return () => {
      disposed = true;
      safeObrUnsub(unsub);
    };
  }, []);

  const updateGuard = async (patch: Partial<RoomGuardMetadata>) => {
    const optimistic: RoomGuardMetadata = { ...guard, ...patch, version: 1 };
    setGuard(optimistic);
    setSaving(true);
    try {
      const saved = await patchRoomGuard((cur) => ({ ...cur, ...patch, version: 1 }));
      setGuard(saved);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack-sm">
      <section className="card stack-sm">
        <div className="card-title-row">
          <span>KP 专属场控 / 防误触保护</span>
          <span className="mini-tag ok">{saving ? '同步中...' : 'PL 不可见'}</span>
        </div>
        <div className="muted" style={{ fontSize: 11 }}>
          以下开关实时同步至全桌 PL 端并仅对 PL 权限生效，KP 自身操作与战术路径移动均自动豁免。
        </div>

        <label
          className="checkbox-inline"
          style={{
            padding: '6px 8px',
            background: guard.lockAllMove ? '#fee2e2' : '#f8fafc',
            border: `1px solid ${guard.lockAllMove ? '#dc2626' : '#cbd5e1'}`,
            fontWeight: 700,
          }}
        >
          <input
            type="checkbox"
            checked={guard.lockAllMove}
            onChange={(e) => void updateGuard({ lockAllMove: e.target.checked })}
          />
          <span>全员棋子移动总锁（过场/讲剧情一键禁动）</span>
        </label>

        <div className="stack-sm" style={{ padding: '4px 2px', gap: 6 }}>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={guard.blockDelete}
              onChange={(e) => void updateGuard({ blockDelete: e.target.checked })}
            />
            <span>禁止 PL 删除棋子（误删自动原位复活并补回血条）</span>
          </label>

          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={guard.blockScale}
              onChange={(e) => void updateGuard({ blockScale: e.target.checked })}
            />
            <span>禁止 PL 放大/缩小棋子（尺寸变动自动回弹）</span>
          </label>

          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={guard.blockDuplicate}
              onChange={(e) => void updateGuard({ blockDuplicate: e.target.checked })}
            />
            <span>禁止 PL 复制棋子（秒删 Ctrl+C/V 与右键副本）</span>
          </label>

          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={guard.antiSpamDrag}
              onChange={(e) => void updateGuard({ antiSpamDrag: e.target.checked })}
            />
            <span>防止短时间频繁乱拖棋子（触发后弹回并短暂锁定）</span>
          </label>
        </div>

        {guard.antiSpamDrag && (
          <div
            className="geo-summary stack-sm"
            style={{ fontSize: 11, padding: '6px 8px', background: '#fffbeb' }}
          >
            <div className="form-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label>
                时间窗(秒)
                <input
                  type="number"
                  min={2}
                  max={30}
                  style={{ width: 46, marginLeft: 4 }}
                  value={guard.spamWindowSec}
                  onChange={(e) =>
                    void updateGuard({
                      spamWindowSec: Math.max(2, Math.min(30, parseInt(e.target.value, 10) || 6)),
                    })
                  }
                />
              </label>
              <label>
                最多拖动(次)
                <input
                  type="number"
                  min={1}
                  max={10}
                  style={{ width: 46, marginLeft: 4 }}
                  value={guard.spamMaxMoves}
                  onChange={(e) =>
                    void updateGuard({
                      spamMaxMoves: Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 2)),
                    })
                  }
                />
              </label>
              <label>
                锁定时间(秒)
                <input
                  type="number"
                  min={2}
                  max={30}
                  style={{ width: 46, marginLeft: 4 }}
                  value={guard.spamCooldownSec}
                  onChange={(e) =>
                    void updateGuard({
                      spamCooldownSec: Math.max(2, Math.min(30, parseInt(e.target.value, 10) || 5)),
                    })
                  }
                />
              </label>
            </div>
            <div className="muted">
              当前规则：{guard.spamWindowSec} 秒内手动拖动超过 {guard.spamMaxMoves} 次，自动拉回原位并锁定 {guard.spamCooldownSec} 秒。
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
