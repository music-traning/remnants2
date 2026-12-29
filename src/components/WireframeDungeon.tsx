import { useI18n } from '../contexts/I18nContext';
import type { ErosionState } from '../types/gameV2';

interface WireframeDungeonProps {
  depth: number;
  steps: number;
  abyssalHeat: number;
  erosion: ErosionState;
  erosionUiEffects: boolean;
  hasEvent: boolean;
}

/**
 * 1作目準拠の 8bit風 ワイヤーフレームSVGダンジョンビュー
 * - 深度・Heat・人格侵食タイプ（erosionUiEffects=true 時）に応じて線色・グリッド密度・微細ノイズを変化
 * - 装飾専用（HP/MP・予測ダメ・クリック判定領域には干渉しない）
 */
export function WireframeDungeon({
  depth,
  steps,
  abyssalHeat,
  erosion,
  erosionUiEffects,
  hasEvent,
}: WireframeDungeonProps) {
  const { t } = useI18n();

  const applyErosion =
    erosionUiEffects && erosion.level >= 2 && erosion.type !== 'NONE';

  let strokeMain = '#ffffff';
  let strokeSub = '#666666';
  if (applyErosion) {
    if (erosion.type === 'MADNESS') {
      strokeMain = erosion.level >= 3 ? '#ff4444' : '#ff8888';
      strokeSub = '#772222';
    } else if (erosion.type === 'META') {
      strokeMain = erosion.level >= 3 ? '#44ffcc' : '#66eeff';
      strokeSub = '#1f6666';
    } else if (erosion.type === 'SILENCE') {
      strokeMain = erosion.level >= 3 ? '#8899bb' : '#bbc4d8';
      strokeSub = '#444b5c';
    }
  } else if (hasEvent) {
    strokeMain = '#ffcc44';
    strokeSub = '#775f22';
  } else if (abyssalHeat >= 100) {
    strokeMain = '#ffaa66';
    strokeSub = '#664422';
  }

  // 深度とHeatに応じて奥行きリング密度を増加（4〜8段階）
  const ringCount = Math.min(
    8,
    4 + Math.floor(depth / 7) + (abyssalHeat >= 100 ? 1 : 0),
  );
  const stepPhase = (steps % 2) * 0.04;

  const rings = Array.from({ length: ringCount }, (_, i) => {
    const ratio = (i + 1) / (ringCount + 1) + stepPhase;
    const clamped = Math.min(0.92, Math.max(0.08, ratio));
    const insetX = clamped * 240;
    const insetY = clamped * 60;
    return {
      x: insetX,
      y: insetY,
      w: 640 - insetX * 2,
      h: 160 - insetY * 2,
      opacity: Math.max(0.2, 1 - clamped * 0.72),
    };
  });

  // 床・天井の縦グリッド本数（深度に応じて密に）
  const floorDivisions = 4 + Math.min(6, Math.floor(depth / 5));
  const floorLines = Array.from({ length: floorDivisions + 1 }, (_, i) => {
    const tPos = i / floorDivisions;
    const xBottom = tPos * 640;
    const xVanish = 220 + tPos * 200;
    return { xBottom, xVanish };
  });

  const statusText =
    depth >= 30
      ? t('wireframe.statusBoss')
      : hasEvent
        ? t('wireframe.statusEvent', { depth })
        : t('wireframe.statusNormal', { depth });

  return (
    <div className="wireframe-frame" aria-hidden="true">
      <div className="wireframe-hud">
        <span style={{ color: strokeMain }}>{statusText}</span>
        <span className="muted">
          {t('wireframe.heatTag', { heat: abyssalHeat })}
        </span>
      </div>
      <svg
        className="wireframe-svg"
        viewBox="0 0 640 160"
        preserveAspectRatio="none"
        role="presentation"
      >
        {/* 外枠と消失点への4隅透視線 */}
        <rect
          x="1"
          y="1"
          width="638"
          height="158"
          fill="#000000"
          stroke={strokeMain}
          strokeWidth="1.5"
        />
        <line x1="0" y1="0" x2="220" y2="55" stroke={strokeSub} strokeWidth="1" />
        <line x1="640" y1="0" x2="420" y2="55" stroke={strokeSub} strokeWidth="1" />
        <line x1="0" y1="160" x2="220" y2="105" stroke={strokeSub} strokeWidth="1" />
        <line x1="640" y1="160" x2="420" y2="105" stroke={strokeSub} strokeWidth="1" />

        {/* 床・天井パースグリッド */}
        {floorLines.map((line, idx) => (
          <g key={idx}>
            <line
              x1={line.xBottom}
              y1="160"
              x2={line.xVanish}
              y2="105"
              stroke={strokeSub}
              strokeWidth="0.8"
              opacity="0.55"
            />
            <line
              x1={line.xBottom}
              y1="0"
              x2={line.xVanish}
              y2="55"
              stroke={strokeSub}
              strokeWidth="0.8"
              opacity="0.35"
            />
          </g>
        ))}

        {/* 奥行き矩形フレーム */}
        {rings.map((r, idx) => (
          <rect
            key={idx}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            fill="none"
            stroke={strokeMain}
            strokeWidth={idx === 0 ? '1.4' : '1'}
            opacity={r.opacity}
          />
        ))}

        {/* 異変・深度30の中央ポータル */}
        {(hasEvent || depth >= 30) && (
          <polygon
            points="320,52 356,80 320,108 284,80"
            fill="none"
            stroke={depth >= 30 ? '#ff5555' : '#ffcc44'}
            strokeWidth="1.8"
          />
        )}

        {/* 侵食タイプ別の微細ノイズ（erosionUiEffects=true 時のみ） */}
        {applyErosion && erosion.type === 'MADNESS' && (
          <g stroke={strokeMain} strokeWidth="1" opacity="0.6">
            <polyline points="85,12 108,34 94,54 126,74" fill="none" />
            <polyline points="555,22 530,44 548,66 518,88" fill="none" />
          </g>
        )}
        {applyErosion && erosion.type === 'META' && (
          <g stroke={strokeMain} strokeWidth="1" opacity="0.65">
            <line x1="20" y1="36" x2="115" y2="36" strokeDasharray="6 4" />
            <line x1="510" y1="122" x2="620" y2="122" strokeDasharray="8 3" />
            <rect x="286" y="70" width="68" height="20" fill="none" strokeDasharray="3 3" />
          </g>
        )}
        {applyErosion && erosion.type === 'SILENCE' && (
          <g stroke={strokeMain} strokeWidth="0.9" opacity="0.4">
            <line x1="160" y1="80" x2="480" y2="80" strokeDasharray="2 10" />
          </g>
        )}
      </svg>
    </div>
  );
}
