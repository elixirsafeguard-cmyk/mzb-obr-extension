import { useEffect, useRef, useState } from 'react';
import type { CombatLogEntry } from '../types/broadcast';
import { broadcastLog } from '../obr/broadcast';
import { rollDiceFormula } from '../rules/diceEngine';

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

export function CombatLogPanel({
  logs,
  playerName,
  isGm,
  selectedSpeakerName,
  onClear,
}: Props) {
  const [draft, setDraft] = useState('');
  const [useTokenAlias, setUseTokenAlias] = useState(true);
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
        <span>聊天室</span>
        {isGm && (
          <button type="button" className="btn-xs" onClick={onClear}>
            清屏
          </button>
        )}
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
            return (
              <div key={item.id} className={`y2k-msg ${isPlayerChat ? 'y2k-msg-chat' : ''}`}>
                <div className="y2k-msg-head">
                  <span className="y2k-time">[{formatTime(getEntryTimeMs(item))}]</span>
                  {isPlayerChat ? (
                    <>
                      <span className="y2k-nick kind-chat">&lt;{chatSender}&gt;</span>
                      <span className="y2k-msg-title">{item.detail}</span>
                    </>
                  ) : (
                    <>
                      <span className={`y2k-nick kind-${item.kind}`}>
                        {KIND_NICK[item.kind] ?? '<频道>'}
                      </span>
                      <span className="y2k-msg-title">{item.title}</span>
                    </>
                  )}
                </div>
                {!isPlayerChat && item.detail && (
                  <div className="y2k-msg-body">{item.detail}</div>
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
