import {
  computeCrossFloorVisionProjections,
  findFloorZoneForPoint,
  getShortFloorLabel,
  selectCameraFloorZones,
} from '../../geometry/floorDistance';
import type { ParsedSceneEnvironment } from '../../geometry/parasiticAdapter';
import { flyTokenToFloorZone, focusViewportOnFloorZone } from '../../obr/crossFloorFlight';
import { setCrossFloorVisionEnabled } from '../../obr/crossFloorVision';
import type { TrackedToken } from '../../store/useExtensionStore';
import type { CharacterProfile, TokenCombatMetadata } from '../../types/metadata';

interface FloorAndFlightBarProps {
  targetToken: TrackedToken;
  profile: CharacterProfile | undefined;
  displayName: string;
  sceneEnv: ParsedSceneEnvironment;
  gridDpi: number;
  crossFloorVisionOn: boolean;
  onChangeCrossFloorVision: (next: boolean) => void;
  busy: boolean;
  isOffTurnPlMode: boolean;
  combatActive: boolean;
  combatRound: number;
  beginBusy: () => boolean;
  endBusy: () => void;
  commitTokenUpdate: (nextState: TokenCombatMetadata) => Promise<void>;
}

export function FloorAndFlightBar({
  targetToken,
  profile,
  displayName,
  sceneEnv,
  gridDpi,
  crossFloorVisionOn,
  onChangeCrossFloorVision,
  busy,
  isOffTurnPlMode,
  combatActive,
  combatRound,
  beginBusy,
  endBusy,
  commitTokenUpdate,
}: FloorAndFlightBarProps) {
  const sortedFloors = selectCameraFloorZones(sceneEnv.floorZones);
  const curFloor =
    sortedFloors.length > 0 ? findFloorZoneForPoint(targetToken.position, sortedFloors) : undefined;
  const isFlying = Boolean(
    targetToken.state.flying || (targetToken.state.extraBadges ?? []).includes('flying')
  );

  const activeVisionProj =
    sortedFloors.length >= 2 && crossFloorVisionOn
      ? computeCrossFloorVisionProjections({
          tokens: [
            {
              tokenId: targetToken.id,
              position: targetToken.position,
              faction: targetToken.state.faction,
              hp: targetToken.state.hp,
              blinded: targetToken.state.statuses.some((s) => s.id === 'blinded'),
            },
          ],
          floorZones: sortedFloors,
          floorLinks: sceneEnv.floorLinks,
          dpi: gridDpi,
        })[0]
      : undefined;

  const otherFloors = isFlying ? sortedFloors.filter((fz) => fz.id !== curFloor?.id) : [];

  return (
    <>
      {sortedFloors.length >= 2 && (
        <div
          className="pill-row"
          style={{
            padding: '2px 6px',
            background: '#f8fafc',
            border: '1px solid #cbd5e1',
            fontSize: 10,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span className="pill-row" style={{ alignItems: 'center' }}>
            <span className="muted" style={{ fontWeight: 700 }}>
              切楼层镜头:
            </span>
            {sortedFloors.map((fz) => {
              const isHere = curFloor?.id === fz.id;
              return (
                <button
                  key={fz.id}
                  type="button"
                  className={`btn-xs ${isHere ? 'accent' : ''}`}
                  title={`仅将你的本地镜头平滑居中至【${fz.name}】（不影响其他玩家）`}
                  onClick={() => void focusViewportOnFloorZone(fz)}
                >
                  {getShortFloorLabel(fz.name)}
                  {isHere ? '●' : ''}
                </button>
              );
            })}
          </span>
          <button
            type="button"
            className={`btn-xs ${crossFloorVisionOn ? (activeVisionProj ? 'accent' : '') : ''}`}
            style={
              crossFloorVisionOn && activeVisionProj
                ? { background: '#0f766e', color: '#fff' }
                : undefined
            }
            title={
              crossFloorVisionOn
                ? activeVisionProj
                  ? `当前正在跨层俯瞰【${activeVisionProj.reason}，${activeVisionProj.rangeGrids}格】至【${activeVisionProj.targetFloorLabel}】（受实墙遮挡）。点击可临时关闭。`
                  : '跨楼层自动视野已开启：走上高处阳台、窗边或露台时，将自动俯瞰低层视野。点击可临时关闭。'
                : '跨楼层自动视野已关闭。点击开启。'
            }
            onClick={() => {
              const next = !crossFloorVisionOn;
              onChangeCrossFloorVision(next);
              setCrossFloorVisionEnabled(next);
            }}
          >
            {crossFloorVisionOn
              ? activeVisionProj
                ? `视野：${activeVisionProj.reason}(${activeVisionProj.rangeGrids}格)`
                : '跨层视野：开'
              : '跨层视野：关'}
          </button>
        </div>
      )}

      {isFlying && (
        <div
          className="stack-sm"
          style={{
            padding: '3px 7px',
            background: '#e0f2fe',
            border: '1px solid #0284c7',
            fontSize: 10.5,
          }}
        >
          <div className="pill-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontWeight: 700, color: '#0369a1' }}>
              飞行中：高度 {targetToken.state.flyAltitudeFeet ?? 10} 尺（无视地面困难地形）
            </span>
            <span className="pill-row">
              <button
                type="button"
                className="btn-xs"
                disabled={busy || (isOffTurnPlMode && combatActive)}
                onClick={() => {
                  const nextAlt = Math.max(0, (targetToken.state.flyAltitudeFeet ?? 10) - 5);
                  void commitTokenUpdate({
                    ...targetToken.state,
                    flying: true,
                    flyAltitudeFeet: nextAlt,
                  });
                }}
              >
                -5尺
              </button>
              <button
                type="button"
                className="btn-xs"
                disabled={busy || (isOffTurnPlMode && combatActive)}
                onClick={() => {
                  const nextAlt = Math.min(200, (targetToken.state.flyAltitudeFeet ?? 10) + 5);
                  void commitTokenUpdate({
                    ...targetToken.state,
                    flying: true,
                    flyAltitudeFeet: nextAlt,
                  });
                }}
              >
                +5尺
              </button>
              <button
                type="button"
                className="btn-xs"
                disabled={busy || (isOffTurnPlMode && combatActive)}
                onClick={() => {
                  const cleaned = (targetToken.state.extraBadges ?? []).filter((b) => b !== 'flying');
                  void commitTokenUpdate({
                    ...targetToken.state,
                    flying: false,
                    flyAltitudeFeet: undefined,
                    extraBadges: cleaned,
                  });
                }}
              >
                降落
              </button>
            </span>
          </div>
          {otherFloors.length > 0 && (
            <div className="pill-row" style={{ alignItems: 'center' }}>
              <span style={{ fontWeight: 700, color: '#075985' }}>跨层飞往:</span>
              {otherFloors.map((fz) => (
                <button
                  key={fz.id}
                  type="button"
                  className="btn-xs accent"
                  disabled={busy || (isOffTurnPlMode && combatActive)}
                  title={`将【${displayName}】穿窗/跨层飞往【${fz.name}】上空`}
                  onClick={() => {
                    void (async () => {
                      if (!beginBusy()) return;
                      try {
                        await flyTokenToFloorZone({
                          tokenId: targetToken.id,
                          tokenName: displayName,
                          tokenPos: targetToken.position,
                          tokenState: targetToken.state,
                          profile,
                          targetZone: fz,
                          floorZones: sortedFloors,
                          floorLinks: sceneEnv.floorLinks,
                          dpi: gridDpi,
                          combatRound,
                          combatActive,
                        });
                      } finally {
                        endBusy();
                      }
                    })();
                  }}
                >
                  {getShortFloorLabel(fz.name)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
