import { useEffect, useMemo, useRef, useState } from 'react';

export type ClippyAgentId = 'clippy' | 'merlin' | 'rover' | 'bonzi';
export type ClippyPose =
  | 'idle'
  | 'knock'
  | 'alert'
  | 'write'
  | 'twist'
  | 'sleep'
  | 'celebrate'
  | 'greet';

interface AgentBranch {
  frameIndex: number;
  weight: number;
}

interface AgentFrame {
  duration?: number;
  images?: Array<[number, number]>;
  branching?: { branches: AgentBranch[] };
  exitBranch?: number;
}

interface AgentAnimation {
  frames: AgentFrame[];
}

interface AgentData {
  overlayCount: number;
  framesize: [number, number];
  animations: Record<string, AgentAnimation>;
}

const POSE_ANIM_MAP: Record<ClippyAgentId, Record<ClippyPose, string[]>> = {
  clippy: {
    idle: ['Idle1_1', 'IdleEyeBrowRaise', 'IdleFingerTap', 'IdleHeadScratch', 'IdleSideToSide', 'IdleAtom'],
    knock: ['GetAttention', 'Alert', 'Wave'],
    alert: ['Alert', 'CheckingSomething', 'Searching'],
    write: ['Writing', 'Explain', 'Processing', 'Print'],
    twist: ['IdleRopePile', 'Thinking', 'EmptyTrash'],
    sleep: ['IdleSnooze', 'RestPose'],
    celebrate: ['Congratulate', 'GetWizardy', 'GetArtsy'],
    greet: ['Greeting', 'Wave', 'Show'],
  },
  merlin: {
    idle: ['Idle1_1', 'Idle1_2', 'Idle1_3', 'Idle1_4', 'Blink'],
    knock: ['GetAttention', 'Announce', 'Wave'],
    alert: ['Alert', 'Surprised', 'Suggest'],
    write: ['Writing', 'Write', 'Read', 'Reading', 'Explain'],
    twist: ['Confused', 'Uncertain', 'DontRecognize', 'Sad'],
    sleep: ['Idle3_1', 'Idle3_2', 'RestPose'],
    celebrate: ['Congratulate', 'Congratulate_2', 'DoMagic1', 'DoMagic2', 'Pleased'],
    greet: ['Greet', 'Wave', 'Show'],
  },
  rover: {
    idle: ['Idle', 'LookUp', 'LookUpLeft', 'RestPose'],
    knock: ['GetAttention', 'GetAttentionMinor', 'ClickedOn'],
    alert: ['Surprised', 'Searching', 'ImageSearching'],
    write: ['Writing', 'Books', 'Thinking'],
    twist: ['Embarrassed', 'Thinking', 'Surprised'],
    sleep: ['Idle', 'RestPose'],
    celebrate: ['Congratulate', 'CharacterSucceeds', 'Pleased', 'Celebrity'],
    greet: ['Greet', 'ClickedOn', 'Show'],
  },
  bonzi: {
    idle: ['Idle1_1', 'Idle1_2', 'Idle1_3', 'Idle1_4', 'Blink'],
    knock: ['GetAttention', 'GetAttention2', 'Announce', 'Wave'],
    alert: ['Alert', 'Surprised', 'Suggest'],
    write: ['Writing', 'Write', 'Read', 'Reading', 'Explain'],
    twist: ['Confused', 'Uncertain', 'Decline', 'Sad'],
    sleep: ['Idle3_1', 'Idle3_2', 'Idle3_3', 'RestPose'],
    celebrate: ['Congratulate', 'DoMagic1', 'DoMagic2', 'Pleased'],
    greet: ['Greet', 'Wave', 'Show'],
  },
};

const agentCache = new Map<ClippyAgentId, AgentData>();

function assetUrl(relPath: string): string {
  return new URL(relPath, window.location.href).href;
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export interface ClippySpriteProps {
  agentId: ClippyAgentId;
  pose: ClippyPose;
  poseNonce: number;
  boxWidth?: number;
  boxHeight?: number;
}

const AGENT_RENDER_TUNING: Record<
  ClippyAgentId,
  { fixedScale: number; offsetX?: number; offsetY?: number }
> = {
  clippy: { fixedScale: 1.08, offsetY: 2 },
  merlin: { fixedScale: 1.0, offsetY: 4 },
  rover: { fixedScale: 1.45, offsetY: 2 },
  bonzi: { fixedScale: 1.12, offsetY: 8 },
};

export function ClippySprite({
  agentId,
  pose,
  poseNonce,
  boxWidth = 140,
  boxHeight = 126,
}: ClippySpriteProps) {
  const [data, setData] = useState<AgentData | null>(() => agentCache.get(agentId) ?? null);
  const [currentFrame, setCurrentFrame] = useState<AgentFrame | null>(null);
  const timerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);

  const mapUrl = useMemo(() => assetUrl(`clippy/${agentId}/map.png`), [agentId]);

  useEffect(() => {
    let cancelled = false;
    const cached = agentCache.get(agentId);
    if (cached) {
      setData(cached);
      return;
    }
    setData(null);
    fetch(assetUrl(`clippy/${agentId}/agent.json`))
      .then((res) => res.json() as Promise<AgentData>)
      .then((json) => {
        agentCache.set(agentId, json);
        if (!cancelled) setData(json);
      })
      .catch(() => {
        // ignore load failure
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  useEffect(() => {
    if (!data) return;

    const clearTimers = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };

    const findRestFrame = (): AgentFrame | null => {
      const rest =
        data.animations['RestPose'] ??
        data.animations['Idle'] ??
        data.animations['Idle1_1'] ??
        Object.values(data.animations)[0];
      return rest?.frames?.[0] ?? null;
    };

    const resolveAnimName = (targetPose: ClippyPose): string | null => {
      const candidates = POSE_ANIM_MAP[agentId][targetPose].filter((n) =>
        Boolean(data.animations[n]?.frames?.length)
      );
      if (candidates.length > 0) return pickRandom(candidates);
      const keys = Object.keys(data.animations);
      return keys.length > 0 ? keys[0] : null;
    };

    const playAnimation = (animName: string, onDone: () => void) => {
      const anim = data.animations[animName];
      if (!anim || anim.frames.length === 0) {
        onDone();
        return;
      }

      let frameIndex = 0;
      let steps = 0;
      const maxSteps = Math.max(anim.frames.length * 3, 45);

      const tick = () => {
        if (frameIndex < 0 || frameIndex >= anim.frames.length || steps >= maxSteps) {
          onDone();
          return;
        }
        const frame = anim.frames[frameIndex];
        setCurrentFrame(frame);
        steps += 1;

        const duration = Math.max(40, Math.min(2400, frame.duration ?? 100));
        let nextIndex = frameIndex + 1;

        if (frame.branching?.branches && frame.branching.branches.length > 0) {
          if (steps > anim.frames.length + 6 && typeof frame.exitBranch === 'number') {
            nextIndex = frame.exitBranch;
          } else {
            let roll = Math.random() * 100;
            for (const b of frame.branching.branches) {
              if (roll <= b.weight) {
                nextIndex = b.frameIndex;
                break;
              }
              roll -= b.weight;
            }
          }
        }

        frameIndex = nextIndex;
        timerRef.current = window.setTimeout(tick, duration);
      };

      tick();
    };

    const scheduleAmbientIdle = () => {
      const delay = 8500 + Math.floor(Math.random() * 7500);
      idleTimerRef.current = window.setTimeout(() => {
        const nextPose: ClippyPose = pose === 'sleep' ? 'sleep' : 'idle';
        const animName = resolveAnimName(nextPose);
        if (!animName) return;
        playAnimation(animName, () => {
          setCurrentFrame(findRestFrame());
          scheduleAmbientIdle();
        });
      }, delay);
    };

    clearTimers();
    const initialAnim = resolveAnimName(pose);
    if (initialAnim) {
      playAnimation(initialAnim, () => {
        setCurrentFrame(findRestFrame());
        scheduleAmbientIdle();
      });
    } else {
      setCurrentFrame(findRestFrame());
    }

    return clearTimers;
  }, [data, agentId, pose, poseNonce]);

  if (!data) {
    return (
      <div
        style={{
          width: boxWidth,
          height: boxHeight,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 11,
          color: '#222',
        }}
      >
        ...
      </div>
    );
  }

  const [fw, fh] = data.framesize;
  const tuning = AGENT_RENDER_TUNING[agentId];
  const scale = tuning.fixedScale;
  const scaledW = Math.round(fw * scale);
  const scaledH = Math.round(fh * scale);
  const viewW = Math.min(boxWidth, scaledW);
  const viewH = Math.min(boxHeight, scaledH);
  const shiftX = Math.round((viewW - scaledW) / 2) + (tuning.offsetX ?? 0);
  const shiftY = Math.round((viewH - scaledH) / 2) + (tuning.offsetY ?? 0);
  const overlayCount = Math.max(1, data.overlayCount || 1);
  const images = currentFrame?.images ?? [];

  return (
    <div
      style={{
        width: boxWidth,
        height: boxHeight,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          width: viewW,
          height: viewH,
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: fw,
            height: fh,
            position: 'absolute',
            left: shiftX,
            top: shiftY,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            imageRendering: scale >= 0.9 ? 'pixelated' : 'auto',
          }}
        >
          {Array.from({ length: overlayCount }).map((_, idx) => {
            const offset = images[idx];
            if (!offset) return null;
            return (
              <div
                key={idx}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: fw,
                  height: fh,
                  backgroundImage: `url("${mapUrl}")`,
                  backgroundRepeat: 'no-repeat',
                  backgroundPosition: `${-offset[0]}px ${-offset[1]}px`,
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
