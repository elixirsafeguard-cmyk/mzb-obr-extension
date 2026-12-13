import { useEffect, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { POPOVER_IDS } from '../types/metadata';
import { waitForObrReady } from '../obr/gmLeaderElection';

type BannerTone = 'crimson' | 'violet' | 'amber';

const TONE_PALETTE: Record<
  BannerTone,
  { titleBarBg: string; accent: string; glow: string; border: string; tag: string }
> = {
  crimson: {
    titleBarBg: 'linear-gradient(90deg, #5c0000 0%, #991b1b 60%, #450a0a 100%)',
    accent: '#ff3b3b',
    glow: '0 0 12px rgba(255, 40, 40, 0.85), 0 0 26px rgba(185, 28, 28, 0.65), 2px 2px 0 #000',
    border: '#b91c1c',
    tag: 'CRITICAL_STATUS.EXE',
  },
  violet: {
    titleBarBg: 'linear-gradient(90deg, #2e1065 0%, #6b21a8 60%, #1e1b4b 100%)',
    accent: '#d8b4fe',
    glow: '0 0 12px rgba(192, 132, 252, 0.9), 0 0 26px rgba(126, 34, 206, 0.7), 2px 2px 0 #000',
    border: '#7e22ce',
    tag: 'SANITY_BREACH.EXE',
  },
  amber: {
    titleBarBg: 'linear-gradient(90deg, #451a03 0%, #b45309 60%, #451a03 100%)',
    accent: '#fde047',
    glow: '0 0 10px rgba(250, 204, 21, 0.85), 0 0 22px rgba(202, 138, 4, 0.65), 2px 2px 0 #000',
    border: '#d97706',
    tag: 'DEBUFF_ALERT.EXE',
  },
};

export function SoulsStatusBanner() {
  const params = new URLSearchParams(window.location.search);
  const title = params.get('title') || '负面状态';
  const actor = params.get('actor') || '';
  const sub = params.get('sub') || '';
  const rawTone = params.get('tone');
  const tone: BannerTone =
    rawTone === 'crimson' || rawTone === 'violet' || rawTone === 'amber'
      ? rawTone
      : 'crimson';
  const pal = TONE_PALETTE[tone];

  const [fading, setFading] = useState(false);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';

    const safeCloseBanner = () => {
      if (!OBR.isAvailable) return;
      void waitForObrReady().then((ready) => {
        if (ready) {
          void OBR.popover.close(POPOVER_IDS.SOULS_BANNER).catch(() => {});
        }
      });
    };

    const tFade = window.setTimeout(() => setFading(true), 1200);
    const tClose = window.setTimeout(safeCloseBanner, 1420);

    return () => {
      window.clearTimeout(tFade);
      window.clearTimeout(tClose);
    };
  }, []);

  const handleDismiss = () => {
    if (OBR.isAvailable) {
      void waitForObrReady().then((ready) => {
        if (ready) {
          void OBR.popover.close(POPOVER_IDS.SOULS_BANNER).catch(() => {});
        }
      });
    }
  };

  return (
    <div
      onClick={handleDismiss}
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        cursor: 'pointer',
        userSelect: 'none',
        fontFamily: 'var(--font-pixel-cn)',
        WebkitFontSmoothing: 'none',
        opacity: fading ? 0 : 1,
        transition: 'opacity 180ms ease-out',
      }}
    >
      <style>{`
        @keyframes mzbSoulsIn {
          0% { opacity: 0; transform: scaleX(0.92) scaleY(0.88); }
          18% { opacity: 1; transform: scaleX(1) scaleY(1); }
          100% { opacity: 1; transform: scaleX(1) scaleY(1); }
        }
        @keyframes mzbSoulsSpread {
          0% { letter-spacing: 0.06em; transform: scale(0.96); }
          100% { letter-spacing: 0.22em; transform: scale(1.03); }
        }
      `}</style>
      <div
        style={{
          width: '96%',
          background: '#c0c0c0',
          borderTop: '2px solid #ffffff',
          borderLeft: '2px solid #ffffff',
          borderRight: '2px solid #404040',
          borderBottom: '2px solid #404040',
          boxShadow: '4px 4px 0 rgba(0, 0, 0, 0.65)',
          padding: 3,
          animation: 'mzbSoulsIn 110ms ease-out forwards',
        }}
      >
        {/* Win98 复古细标题条 */}
        <div
          style={{
            background: pal.titleBarBg,
            color: '#ffffff',
            fontSize: 11,
            fontWeight: 700,
            fontFamily: '"SimSun", "MS Gothic", monospace',
            padding: '2px 6px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            letterSpacing: '0.06em',
          }}
        >
          <span>■ {pal.tag}</span>
          <span style={{ opacity: 0.85 }}>{actor ? `[${actor}]` : '[ALERT]'}</span>
        </div>

        {/* 魂游暗黑横带主体 */}
        <div
          style={{
            marginTop: 2,
            background:
              'linear-gradient(90deg, rgba(8,8,10,0.88) 0%, rgba(16,12,14,0.96) 50%, rgba(8,8,10,0.88) 100%)',
            borderTop: '2px solid #404040',
            borderLeft: '2px solid #404040',
            borderRight: '2px solid #dfdfdf',
            borderBottom: '2px solid #dfdfdf',
            padding: '10px 12px 9px',
            textAlign: 'center',
            position: 'relative',
          }}
        >
          <div
            style={{
              height: 1,
              background: `linear-gradient(90deg, transparent, ${pal.border}, transparent)`,
              marginBottom: 6,
            }}
          />
          <div
            style={{
              color: pal.accent,
              fontFamily: '"Songti SC", "SimSun", "Noto Serif SC", Georgia, serif',
              fontSize: 30,
              fontWeight: 400,
              lineHeight: 1.15,
              textShadow: pal.glow,
              animation: 'mzbSoulsSpread 1.15s ease-out forwards',
              whiteSpace: 'nowrap',
            }}
          >
            ！{title}！
          </div>
          {(actor || sub) && (
            <div
              style={{
                marginTop: 5,
                fontSize: 11,
                color: '#e5e7eb',
                fontFamily: '"SimSun", monospace',
                letterSpacing: '0.08em',
              }}
            >
              {actor ? `${actor}` : ''}
              {actor && sub ? ' · ' : ''}
              {sub}
            </div>
          )}
          <div
            style={{
              height: 1,
              background: `linear-gradient(90deg, transparent, ${pal.border}, transparent)`,
              marginTop: 6,
            }}
          />
        </div>
      </div>
    </div>
  );
}
