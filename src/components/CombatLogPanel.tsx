import { useEffect, useRef, useState } from 'react';
import type { CombatLogEntry } from '../types/broadcast';
import { broadcastLog } from '../obr/broadcast';
import { rollDiceFormula } from '../rules/diceEngine';
import { formatCompactLogEntry, type HighlightTone } from '../rules/logSummaryFormatter';

interface Props {
  logs: CombatLogEntry[];
  playerName: string;
  isGm: boolean;
  selectedSpeakerName?: string;
  onClear: () => void;
}

const KIND_NICK: Record<string, string> = {
  roll: '<骰娘·d100>',
  damage: '<伤害广播>',
  stress: '<精神与压力>',
  red_circle: '<红色锁定>',
  status: '<状态变更>',
  turn: '<行动轮次>',
  system: '<系统频道>',
};

function getEntryTimeMs(entry: CombatLogEntry): number {
  const raw = entry as unknown as Record<string, unknown>;
  for (const key of ['at', 'createdAt', 'ts', 'timestamp', 'time']) {
    const val = raw[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return Date.now();
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

const CHIP_STYLES: Record<HighlightTone, { bg: string; fg: string; border: string }> = {
  dmg: { bg: '#fee2e2', fg: '#991b1b', border: '#dc2626' },
  heal: { bg: '#dcfce7', fg: '#166534', border: '#16a34a' },
  crit: { bg: '#fef3c7', fg: '#92400e', border: '#d97706' },
  fumble: { bg: '#7f1d1d', fg: '#ffffff', border: '#450a0a' },
  status: { bg: '#ede9fe', fg: '#5b21b6', border: '#7c3aed' },
  warn: { bg: '#ffedd5', fg: '#9a3412', border: '#ea580c' },
  ok: { bg: '#e0f2fe', fg: '#075985', border: '#0284c7' },
  info: { bg: '#f1f5f9', fg: '#334155', border: '#94a3b8' },
};

export function CombatLogPanel({
  logs,
  playerName,
  isGm,
  selectedSpeakerName,
  onClear,
}: Props) {
  const [draft, setDraft] = useState('');
  const [useTokenAlias, setUseTokenAlias] = useState(true);
  const [compactMode, setCompactMode] = useState(true);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const screenRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = screenRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs.length]);

  const baseName = isGm ? 'KP' : playerName || '调查员';
  const activeSpeaker =
    useTokenAlias && selectedSpeakerName ? selectedSpeakerName : baseName;

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const diceMatch = text.match(/^[/.。]r\s+(.+)$/i);
      if (diceMatch) {
        const expr = diceMatch[1].trim();
        const rolled = rollDiceFormula(expr);
        const raw = rolled as unknown as Record<string, unknown>;
        const detail =
          typeof raw.breakdown === 'string' && raw.breakdown
            ? `${raw.breakdown} => ${rolled.total}`
            : typeof raw.detail === 'string' && raw.detail
            ? `${raw.detail} => ${rolled.total}`
            : `${expr} => ${rolled.total}`;
        await broadcastLog('roll', `${activeSpeaker} 频道投骰 (${expr})`, detail);
      } else {
        await broadcastLog('system', `[发言] ${activeSpeaker}`, text);
      }
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="y2k-chat-panel">
      <div className="card-title-row" style={{ marginBottom: 4 }}>
        <span>聊天战报</span>
        <span className="pill-row">
          <button
            type="button"
            className={`btn-xs ${compactMode ? 'accent' : ''}`}
            title="方案C：默认极简加粗重点结论，可单条点击展开完整详情"
            onClick={() => setCompactMode((v) => !v)}
          >
            {compactMode ? '极简视图' : '完整视图'}
          </button>
          {isGm && (
            <button type="button" className="btn-xs" onClick={onClear}>
              清屏
            </button>
          )}
        </span>
      </div>

      <div ref={screenRef} className="y2k-chat-screen">
        <div className="y2k-chat-welcome">
          欢迎进入频道
        </div>
        {logs.length === 0 ? (
          <div className="muted">频道内暂无发言记录。</div>
        ) : (
          logs.map((item) => {
            const isLegacyChat = item.kind === 'system' && item.title.startsWith('\uD83D\uDCAC ');
            const isPlayerChat = isLegacyChat || (item.kind === 'system' && item.title.startsWith('[发言] '));
            const chatSender = isLegacyChat ? item.title.slice(3) : isPlayerChat ? item.title.slice(5) : '';
            if (isPlayerChat) {
              return (
                <div key={item.id} className="y2k-msg y2k-msg-chat">
                  <div className="y2k-msg-head">
                    <span className="y2k-time">[{formatTime(getEntryTimeMs(item))}]</span>
                    <span className="y2k-nick kind-chat">&lt;{chatSender}&gt;</span>
                    <span className="y2k-msg-title">{item.detail}</span>
                  </div>
                </div>
              );
            }

            const compact = formatCompactLogEntry(item);
            const isExpanded = !compactMode || Boolean(expandedIds[item.id]);

            return (
              <div key={item.id} className="y2k-msg">
                <div className="y2k-msg-head" style={{ flexWrap: 'wrap', gap: 4 }}>
                  <span className="y2k-time">[{formatTime(getEntryTimeMs(item))}]</span>
                  <span className={`y2k-nick kind-${item.kind}`}>
                    {KIND_NICK[item.kind] ?? '<频道>'}
                  </span>
                  <strong className="y2k-msg-title" style={{ fontWeight: 700 }}>
                    {compactMode ? compact.headline : item.title}
                  </strong>
                  {compactMode &&
                    compact.chips.map((ch) => {
                      const st = CHIP_STYLES[ch.tone];
                      return (
                        <span
                          key={ch.text}
                          style={{
                            display: 'inline-block',
                            padding: '0 4px',
                            fontSize: 10.5,
                            fontWeight: 700,
                            lineHeight: '15px',
                            background: st.bg,
                            color: st.fg,
                            border: `1px solid ${st.border}`,
                          }}
                        >
                          {ch.text}
                        </span>
                      );
                    })}
                  {compactMode && compact.hasExtraDetail && (
                    <button
                      type="button"
                      className="btn-xs"
                      style={{ padding: '0 4px', fontSize: 10, marginLeft: 'auto' }}
                      onClick={() =>
                        setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                    >
                      {isExpanded ? '▾ 收起' : '▸ 详情'}
                    </button>
                  )}
                </div>
                {item.detail && (
                  <div className="y2k-msg-body" style={{ fontSize: isExpanded ? 11 : 10.5 }}>
                    {isExpanded ? item.detail : compact.summaryLine}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="y2k-chat-composer">
        <div className="y2k-chat-speaker-row">
          <span className="muted">
            发言身份：<strong>{activeSpeaker}</strong>
          </span>
          {selectedSpeakerName && selectedSpeakerName !== baseName && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => setUseTokenAlias((v) => !v)}
            >
              切为 {useTokenAlias ? baseName : selectedSpeakerName}
            </button>
          )}
        </div>
        <div className="y2k-chat-input-bar">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="输入聊天内容，或 /r 1d100 ..."
            style={{ flex: 1, minWidth: 0 }}
          />
          <button
            type="button"
            className="accent"
            disabled={sending || !draft.trim()}
            onClick={() => void handleSend()}
          >
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
