import type { ReactNode } from 'react';
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ExhibitAsset, SafeQuadrantLayout, SpatialPin } from '../state/types';

export interface ExhibitStageOverlayProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  visiblePins?: SpatialPin[];
  quadrant: SafeQuadrantLayout;
  addPinMode: boolean;
  compactMobile?: boolean;
  compareLegacyPip?: boolean;
  avatarShoulderClient?: { x: number; y: number } | null;
  legacyTargetClient?: { x: number; y: number } | null;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  vectorAnnotations?: ReactNode;
}

const VIEW_W = 1600;
const VIEW_H = 900;
const MOBILE_VIEW_X = 40;
const MOBILE_VIEW_W = 1080;

function computeMobileTetherPath(
  activePin: SpatialPin,
  pins: SpatialPin[],
): { path: string; endX: number; endY: number } {
  const pinPx = Math.round(activePin.x * VIEW_W);
  const pinPy = Math.round(activePin.y * VIEW_H);
  const centerX = Math.round(MOBILE_VIEW_X + MOBILE_VIEW_W / 2); // 580
  const endY = VIEW_H - 4;

  // Evaluate clear vertical corridors avoiding other pins and the 2 bottom-left floating controls (x < 340)
  const otherPins = pins.filter((p) => p.id !== activePin.id);
  const candidates = [960, 860, 1020, 740];

  let bestCorridor = 940;
  let bestScore = -Infinity;

  for (const cx of candidates) {
    let minPinDist = 9999;
    for (const p of otherPins) {
      const px = p.x * VIEW_W;
      const py = p.y * VIEW_H;
      if (py >= pinPy - 90) {
        minPinDist = Math.min(minPinDist, Math.abs(cx - px));
      }
    }
    const distanceFromPin = Math.abs(cx - pinPx);
    const score = minPinDist * 2 - distanceFromPin * 0.25;
    if (score > bestScore) {
      bestScore = score;
      bestCorridor = cx;
    }
  }

  const maxLowerPinY = otherPins.reduce((acc, p) => {
    const py = p.y * VIEW_H;
    return py > pinPy - 40 ? Math.max(acc, py) : acc;
  }, pinPy);

  const turnY = Math.min(868, Math.max(pinPy + 72, Math.round(maxLowerPinY) + 96));

  const path = [
    `M ${pinPx} ${pinPy}`,
    `L ${bestCorridor} ${pinPy}`,
    `L ${bestCorridor} ${turnY}`,
    `L ${centerX} ${turnY}`,
    `L ${centerX} ${endY}`,
  ].join(' ');

  return { path, endX: centerX, endY };
}

export function ExhibitStageOverlay({
  exhibit,
  activePin,
  visiblePins,
  quadrant,
  addPinMode,
  compactMobile = false,
  compareLegacyPip = false,
  avatarShoulderClient = null,
  legacyTargetClient = null,
  onSelectPin,
  onMovePin,
  onCreatePinAt,
  vectorAnnotations,
}: ExhibitStageOverlayProps) {
  const renderedPins = visiblePins && visiblePins.length > 0 ? visiblePins : exhibit.pins;
  const maskId = useId();
  const plateMaskId = useId();
  const plateGradId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingPinId, setDraggingPinId] = useState<string | null>(null);
  const dragMovedRef = useRef<boolean>(false);
  const [projectedShoulder, setProjectedShoulder] = useState<{ x: number; y: number } | null>(null);
  const [projectedLegacyTarget, setProjectedLegacyTarget] = useState<{ x: number; y: number } | null>(
    null,
  );

  // Exact pointer-to-normalized conversion using SVG CTM inverse across meet/mobile viewBoxes
  const clientToNormalized = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && typeof DOMPoint !== 'undefined') {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      return {
        x: Math.min(0.94, Math.max(0.06, pt.x / VIEW_W)),
        y: Math.min(0.94, Math.max(0.06, pt.y / VIEW_H)),
      };
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.min(0.94, Math.max(0.06, (clientX - rect.left) / rect.width)),
      y: Math.min(0.94, Math.max(0.06, (clientY - rect.top) / rect.height)),
    };
  }, []);

  // Project exact desktop avatar near-shoulder & legacy PiP comparison DOM coordinates into SVG viewBox space
  useLayoutEffect(() => {
    if (compactMobile) {
      setProjectedShoulder(null);
      setProjectedLegacyTarget(null);
      return;
    }
    const svg = svgRef.current;
    if (!svg || typeof svg.getScreenCTM !== 'function' || typeof DOMPoint === 'undefined') {
      setProjectedShoulder(null);
      setProjectedLegacyTarget(null);
      return;
    }
    const ctm = svg.getScreenCTM();
    if (!ctm) {
      setProjectedShoulder(null);
      setProjectedLegacyTarget(null);
      return;
    }
    const inv = ctm.inverse();
    if (avatarShoulderClient) {
      const pt = new DOMPoint(avatarShoulderClient.x, avatarShoulderClient.y).matrixTransform(inv);
      if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        setProjectedShoulder({ x: Math.round(pt.x), y: Math.round(pt.y) });
      }
    } else {
      setProjectedShoulder(null);
    }
    if (compareLegacyPip && legacyTargetClient) {
      const lpt = new DOMPoint(legacyTargetClient.x, legacyTargetClient.y).matrixTransform(inv);
      if (Number.isFinite(lpt.x) && Number.isFinite(lpt.y)) {
        setProjectedLegacyTarget({ x: Math.round(lpt.x), y: Math.round(lpt.y) });
      }
    } else {
      setProjectedLegacyTarget(null);
    }
  }, [
    compactMobile,
    compareLegacyPip,
    avatarShoulderClient,
    legacyTargetClient,
    activePin.id,
    quadrant.avatarX,
    quadrant.avatarY,
    quadrant.side,
  ]);

  const handleStageClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!addPinMode) return;
    const pos = clientToNormalized(e.clientX, e.clientY);
    if (pos) onCreatePinAt(pos.x, pos.y);
  };

  const handleStageDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-pin-group]')) return;
    const pos = clientToNormalized(e.clientX, e.clientY);
    if (pos) onCreatePinAt(pos.x, pos.y);
  };

  const startPinDrag = (e: React.PointerEvent<SVGGElement>, pinId: string) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingPinId(pinId);
    dragMovedRef.current = false;
    onSelectPin(pinId);
  };

  const movePinDrag = (e: React.PointerEvent<SVGGElement>, pinId: string) => {
    if (draggingPinId !== pinId) return;
    const pos = clientToNormalized(e.clientX, e.clientY);
    if (!pos) return;
    dragMovedRef.current = true;
    onMovePin(pinId, pos.x, pos.y, false);
  };

  const endPinDrag = (e: React.PointerEvent<SVGGElement>, pinId: string) => {
    if (draggingPinId !== pinId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const pos = clientToNormalized(e.clientX, e.clientY);
    if (dragMovedRef.current && pos) {
      onMovePin(pinId, pos.x, pos.y, true);
    }
    setDraggingPinId(null);
  };

  const pinPx = Math.round(activePin.x * VIEW_W);
  const pinPy = Math.round(activePin.y * VIEW_H);
  const spotR = Math.max(110, Math.round(activePin.radius * VIEW_W));

  let tetherPath: string;
  let tetherEndX: number;
  let tetherEndY: number;

  if (compactMobile) {
    const mobileTether = computeMobileTetherPath(activePin, renderedPins);
    tetherPath = mobileTether.path;
    tetherEndX = mobileTether.endX;
    tetherEndY = mobileTether.endY;
  } else {
    tetherEndX = projectedShoulder ? projectedShoulder.x : Math.round(quadrant.tetherEnd.x * VIEW_W);
    tetherEndY = projectedShoulder ? projectedShoulder.y : Math.round(quadrant.tetherEnd.y * VIEW_H);
    const elbowX = Math.round(pinPx + (tetherEndX - pinPx) * 0.36);
    tetherPath = `M ${pinPx} ${pinPy} L ${elbowX} ${tetherEndY} L ${tetherEndX} ${tetherEndY}`;
  }

  const legacyLineEndX = projectedLegacyTarget ? projectedLegacyTarget.x : Math.round(0.86 * VIEW_W);
  const legacyLineEndY = projectedLegacyTarget ? projectedLegacyTarget.y : Math.round(0.79 * VIEW_H);

  // Dark backing pill + legible callout label positioned cleanly clear of lightning & viewport edges
  const titleLen = activePin.title.length;
  const subLen = activePin.metricsLabel ? activePin.metricsLabel.length : 0;
  const hasSub = Boolean(activePin.metricsLabel);

  const pillW = compactMobile
    ? Math.min(540, Math.max(260, Math.round(Math.max(titleLen * 23, subLen * 17.5) + 48)))
    : Math.min(380, Math.max(176, Math.round(Math.max(titleLen * 10.8, subLen * 8.4) + 34)));
  const pillH = compactMobile ? (hasSub ? 104 : 62) : hasSub ? 76 : 56;

  const minBoundX = compactMobile ? MOBILE_VIEW_X + 16 : 20;
  const maxBoundX = compactMobile ? MOBILE_VIEW_X + MOBILE_VIEW_W - 16 - pillW : VIEW_W - 20 - pillW;
  const preferRight = activePin.x < 0.48;
  const rawPillX = preferRight
    ? pinPx + (compactMobile ? 46 : 32)
    : pinPx - (compactMobile ? 46 : 32) - pillW;
  const pillX = Math.round(Math.min(maxBoundX, Math.max(minBoundX, rawPillX)));

  const rawPillY = pinPy < (compactMobile ? 180 : 140)
    ? pinPy + (compactMobile ? 48 : 32)
    : pinPy - pillH - (compactMobile ? 42 : 26);
  const pillY = Math.round(Math.min(VIEW_H - pillH - 20, Math.max(18, rawPillY)));

  const textPadX = compactMobile ? 22 : 14;
  const titleY = pillY + (compactMobile ? 44 : 44);
  const subY = pillY + (compactMobile ? 84 : 64);

  const hitRadius = compactMobile ? 104 : 36;

  return (
    <svg
      ref={svgRef}
      className={`exhibit-svg-root${compactMobile ? ' is-compact-mobile' : ''}`}
      viewBox={compactMobile ? `${MOBILE_VIEW_X} 0 ${MOBILE_VIEW_W} ${VIEW_H}` : `0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`${exhibit.title}. Active pin ${activePin.index}: ${activePin.title}. ${exhibit.plateAlt}`}
      onClick={handleStageClick}
      onDoubleClick={handleStageDoubleClick}
    >
      <defs>
        <mask id={maskId}>
          <rect x="-800" y="-200" width={VIEW_W + 1600} height={VIEW_H + 400} fill="white" />
          <circle cx={pinPx} cy={pinPy} r={spotR} fill="black" />
        </mask>
        {exhibit.sourceKind === 'builtin' && !compactMobile ? (
          <>
            <linearGradient id={plateGradId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="black" />
              <stop offset="7%" stopColor="white" />
              <stop offset="93%" stopColor="white" />
              <stop offset="100%" stopColor="black" />
            </linearGradient>
            <mask id={plateMaskId}>
              <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={`url(#${plateGradId})`} />
            </mask>
          </>
        ) : null}
      </defs>

      {/* High-resolution museum exhibit plate or uploaded slide/PDF (meet for custom uploads so portrait PDFs never crop) */}
      <image
        href={exhibit.plateImage}
        x="0"
        y="0"
        width={VIEW_W}
        height={VIEW_H}
        preserveAspectRatio={exhibit.sourceKind === 'custom' ? 'xMidYMid meet' : 'xMidYMid slice'}
        mask={exhibit.sourceKind === 'builtin' && !compactMobile ? `url(#${plateMaskId})` : undefined}
      />

      {/* Crisp geometric exhibit-specific vector annotations (hidden on compactMobile <=640px) */}
      {!compactMobile ? vectorAnnotations : null}

      {/* Smooth 35% spotlight dimming veil extending edge-to-edge across dark stage (zero letterbox seam) */}
      <rect
        className="exhibit-spotlight-veil"
        x="-800"
        y="-200"
        width={VIEW_W + 1600}
        height={VIEW_H + 400}
        fill="var(--color-surface-black)"
        fillOpacity="0.35"
        mask={`url(#${maskId})`}
        pointerEvents="none"
      />

      {/* Active spotlight crisp 1px focus reticle */}
      <circle
        cx={pinPx}
        cy={pinPy}
        r={spotR}
        fill="none"
        stroke="var(--color-primary-on-dark)"
        strokeOpacity="0.45"
        strokeWidth="1"
        strokeDasharray="4 6"
        pointerEvents="none"
      />

      {/* Single 1px #74b3ff Sightline Tether connecting active pin to avatar near shoulder */}
      <path className="exhibit-tether" d={tetherPath} />
      <circle
        cx={tetherEndX}
        cy={tetherEndY}
        r={compactMobile ? 6 : 4}
        fill="var(--color-primary-on-dark)"
        pointerEvents="none"
      />

      {/* Dashed Legacy PiP gaze-jump comparison line (strictly shown when Compare Legacy PiP is On) */}
      {compareLegacyPip && !compactMobile ? (
        <g pointerEvents="none" aria-hidden="true">
          <line
            className="exhibit-legacy-jump"
            x1={pinPx}
            y1={pinPy}
            x2={legacyLineEndX}
            y2={legacyLineEndY}
          />
          <circle
            className="exhibit-legacy-jump-dot"
            cx={legacyLineEndX}
            cy={legacyLineEndY}
            r="5"
          />
        </g>
      ) : null}

      {/* Active pin floating concise callout label with crisp matte backing pill */}
      <g pointerEvents="none">
        <rect
          className="exhibit-pin-label-bg"
          x={pillX}
          y={pillY}
          width={pillW}
          height={pillH}
          rx={compactMobile ? 16 : 12}
        />
        {!compactMobile ? (
          <>
            <rect
              className="exhibit-pin-badge-bg"
              x={pillX + textPadX}
              y={pillY + 10}
              width={48}
              height={18}
              rx={5}
            />
            <text
              x={pillX + textPadX + 24}
              y={pillY + 23}
              textAnchor="middle"
              className="exhibit-pin-badge-text"
            >
              Pin {activePin.index}
            </text>
          </>
        ) : null}
        <text x={pillX + textPadX} y={titleY} textAnchor="start" className="exhibit-pin-label">
          {activePin.title}
        </text>
        {activePin.metricsLabel ? (
          <text x={pillX + textPadX} y={subY} textAnchor="start" className="exhibit-pin-sub">
            {activePin.metricsLabel}
          </text>
        ) : null}
      </g>

      {/* Clickable & draggable normalized spatial pins (>=44x44px hit target at 360px/390px/1440px) */}
      {renderedPins.map((pin) => {
        const cx = Math.round(pin.x * VIEW_W);
        const cy = Math.round(pin.y * VIEW_H);
        const isActive = pin.id === activePin.id;
        const isDragging = draggingPinId === pin.id;
        const visibleR = compactMobile ? (isActive ? 34 : 28) : isActive ? 20 : 16;

        return (
          <g
            key={pin.id}
            data-pin-group={pin.id}
            data-active={isActive ? 'true' : 'false'}
            className={`exhibit-pin-hit${isDragging ? ' is-dragging' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={`Pin ${pin.index}: ${pin.title}. Press Enter to select or drag to reposition.`}
            aria-pressed={isActive}
            onPointerDown={(e) => startPinDrag(e, pin.id)}
            onPointerMove={(e) => movePinDrag(e, pin.id)}
            onPointerUp={(e) => endPinDrag(e, pin.id)}
            onPointerCancel={(e) => endPinDrag(e, pin.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectPin(pin.id);
              }
            }}
          >
            <circle cx={cx} cy={cy} r={hitRadius} fill="transparent" />
            {isActive ? (
              <circle className="exhibit-pin-halo" cx={cx} cy={cy} r={visibleR + (compactMobile ? 12 : 8)} />
            ) : null}
            <circle className="exhibit-pin-circle" cx={cx} cy={cy} r={visibleR} />
            <text className="exhibit-pin-number" x={cx} y={cy}>
              {pin.index}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
