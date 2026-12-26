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
  kioskMode?: boolean;
  compareLegacyPip?: boolean;
  avatarShoulderClient?: { x: number; y: number } | null;
  legacyTargetClient?: { x: number; y: number } | null;
  mobilePipCenterClient?: { x: number; y: number } | null;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  onOpenPinQa?: (pinId: string) => void;
  vectorAnnotations?: ReactNode;
}

const VIEW_W = 1600;
const VIEW_H = 900;

const DEFAULT_MOBILE_PIP_TARGET_X = 300;

function computeMobileTetherPath(
  activePin: SpatialPin,
  pins: SpatialPin[],
  targetX: number,
): { path: string; endX: number; endY: number } {
  const pinPx = Math.round(activePin.x * VIEW_W);
  const pinPy = Math.round(activePin.y * VIEW_H);
  const endX = Math.max(48, Math.min(VIEW_W - 48, Math.round(targetX)));
  const endY = VIEW_H - 4;

  // Evaluate clear vertical corridors across 0..1600 avoiding other pins while routing cleanly toward left portrait PiP
  const otherPins = pins.filter((p) => p.id !== activePin.id);
  const candidates = [endX, 180, 360, 560, 860, 1120];

  let bestCorridor = endX;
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
    const distancePenalty = Math.abs(cx - pinPx) * 0.18 + Math.abs(cx - endX) * 0.22;
    const score = minPinDist * 2 - distancePenalty;
    if (score > bestScore) {
      bestScore = score;
      bestCorridor = cx;
    }
  }

  const maxLowerPinY = otherPins.reduce((acc, p) => {
    const py = p.y * VIEW_H;
    return py > pinPy - 40 ? Math.max(acc, py) : acc;
  }, pinPy);

  const turnY = Math.min(868, Math.max(pinPy + 72, Math.round(maxLowerPinY) + 92));

  const path = [
    `M ${pinPx} ${pinPy}`,
    `L ${bestCorridor} ${pinPy}`,
    `L ${bestCorridor} ${turnY}`,
    `L ${endX} ${turnY}`,
    `L ${endX} ${endY}`,
  ].join(' ');

  return { path, endX, endY };
}

export function ExhibitStageOverlay({
  exhibit,
  activePin,
  visiblePins,
  quadrant,
  addPinMode,
  compactMobile = false,
  kioskMode = false,
  compareLegacyPip = false,
  avatarShoulderClient = null,
  legacyTargetClient = null,
  mobilePipCenterClient = null,
  onSelectPin,
  onMovePin,
  onCreatePinAt,
  onOpenPinQa,
  vectorAnnotations,
}: ExhibitStageOverlayProps) {
  const renderedPins = visiblePins && visiblePins.length > 0 ? visiblePins : exhibit.pins;
  const threadCountByPin = new Map<string, number>();
  for (const thread of exhibit.threads ?? []) {
    threadCountByPin.set(thread.pinId, (threadCountByPin.get(thread.pinId) ?? 0) + 1);
  }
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
  const [projectedMobilePipX, setProjectedMobilePipX] = useState<number | null>(null);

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

  // Project exact desktop avatar near-shoulder, legacy PiP, & mobile portrait PiP DOM coordinates into SVG viewBox space
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof svg.getScreenCTM !== 'function' || typeof DOMPoint === 'undefined') {
      setProjectedShoulder(null);
      setProjectedLegacyTarget(null);
      setProjectedMobilePipX(null);
      return;
    }
    const ctm = svg.getScreenCTM();
    if (!ctm) {
      setProjectedShoulder(null);
      setProjectedLegacyTarget(null);
      setProjectedMobilePipX(null);
      return;
    }
    const inv = ctm.inverse();
    if (compactMobile) {
      setProjectedShoulder(null);
      setProjectedLegacyTarget(null);
      if (mobilePipCenterClient) {
        const pt = new DOMPoint(mobilePipCenterClient.x, mobilePipCenterClient.y).matrixTransform(inv);
        if (Number.isFinite(pt.x)) {
          setProjectedMobilePipX(Math.round(pt.x));
        }
      } else {
        setProjectedMobilePipX(null);
      }
      return;
    }
    setProjectedMobilePipX(null);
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
    mobilePipCenterClient,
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
    if (kioskMode) return;
    if ((e.target as Element).closest('[data-pin-group]')) return;
    const pos = clientToNormalized(e.clientX, e.clientY);
    if (pos) onCreatePinAt(pos.x, pos.y);
  };

  const startPinDrag = (e: React.PointerEvent<SVGGElement>, pinId: string) => {
    e.stopPropagation();
    onSelectPin(pinId);
    if (kioskMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingPinId(pinId);
    dragMovedRef.current = false;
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
    const mobileTether = computeMobileTetherPath(
      activePin,
      renderedPins,
      projectedMobilePipX ?? DEFAULT_MOBILE_PIP_TARGET_X,
    );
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

  // Dark backing pill + AAA >=13px rendered callout label positioned clear of edges across 360-1440px
  const titleLen = activePin.title.length;
  const subLen = activePin.metricsLabel ? activePin.metricsLabel.length : 0;
  const hasSub = Boolean(activePin.metricsLabel);

  const pillW = compactMobile
    ? Math.min(920, Math.max(360, Math.round(Math.max(titleLen * 36, subLen * 30) + 64)))
    : Math.min(540, Math.max(250, Math.round(Math.max(titleLen * 16.5, subLen * 13.8) + 44)));
  const pillH = compactMobile ? (hasSub ? 158 : 96) : hasSub ? 122 : 88;

  const minBoundX = 24;
  const maxBoundX = VIEW_W - 24 - pillW;
  const minBoundY = 18;
  const maxBoundY = VIEW_H - pillH - 22;
  const preferRight = activePin.x < 0.48;
  const gapX = compactMobile ? 58 : 38;
  const gapYAbove = compactMobile ? 48 : 30;
  const gapYBelow = compactMobile ? 56 : 38;

  const clampRect = (rx: number, ry: number) => ({
    x: Math.round(Math.min(maxBoundX, Math.max(minBoundX, rx))),
    y: Math.round(Math.min(maxBoundY, Math.max(minBoundY, ry))),
  });

  const preferredX = preferRight ? pinPx + gapX : pinPx - gapX - pillW;
  const oppositeX = preferRight ? pinPx - gapX - pillW : pinPx + gapX;
  const aboveY = pinPy - pillH - gapYAbove;
  const belowY = pinPy + gapYBelow;

  const candidates = [
    clampRect(preferredX, pinPy < (compactMobile ? 210 : 165) ? belowY : aboveY),
    clampRect(preferredX, belowY),
    clampRect(pinPx - pillW / 2, belowY),
    clampRect(pinPx - pillW / 2, aboveY),
    clampRect(oppositeX, aboveY),
    clampRect(oppositeX, belowY),
  ];

  const otherPinPoints = renderedPins
    .filter((p) => p.id !== activePin.id)
    .map((p) => ({ x: p.x * VIEW_W, y: p.y * VIEW_H }));
  const pinClearance = compactMobile ? 56 : 40;

  let chosen = candidates[0]!;
  let bestScore = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    let collisions = 0;
    for (const pt of otherPinPoints) {
      if (
        pt.x >= c.x - pinClearance &&
        pt.x <= c.x + pillW + pinClearance &&
        pt.y >= c.y - pinClearance &&
        pt.y <= c.y + pillH + pinClearance
      ) {
        collisions += 1;
      }
    }
    const coversActive =
      pinPx >= c.x - 24 &&
      pinPx <= c.x + pillW + 24 &&
      pinPy >= c.y - 24 &&
      pinPy <= c.y + pillH + 24;
    const overlapsFloatingToolbar = !compactMobile && c.x < 560 && c.y + pillH > 710;
    const score =
      collisions * 100 +
      (coversActive ? 50 : 0) +
      (overlapsFloatingToolbar ? 200 : 0) +
      i;
    if (score < bestScore) {
      bestScore = score;
      chosen = c;
    }
  }

  const pillX = chosen.x;
  const pillY = chosen.y;

  const textPadX = compactMobile ? 28 : 18;
  const titleY = pillY + (compactMobile ? 64 : 74);
  const subY = pillY + (compactMobile ? 128 : 106);

  // Mandate #3/#1: >=46px rendered desktop hit target & >=47px mobile even on 360x640 short viewport
  const hitRadius = compactMobile ? 124 : 48;

  return (
    <svg
      ref={svgRef}
      className={`exhibit-svg-root${compactMobile ? ' is-compact-mobile' : ''}`}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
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

      {/* High-resolution museum exhibit WebP plate */}
      <image
        href={exhibit.plateImage}
        x="0"
        y="0"
        width={VIEW_W}
        height={VIEW_H}
        preserveAspectRatio={exhibit.sourceKind === 'custom' ? 'xMidYMid meet' : 'xMidYMid slice'}
        mask={exhibit.sourceKind === 'builtin' && !compactMobile ? `url(#${plateMaskId})` : undefined}
      />

      {/* Smooth 35% spotlight dimming veil extending edge-to-edge across dark stage (zero letterbox seam) */}
      <rect
        className="exhibit-spotlight-veil"
        x="-800"
        y="-200"
        width={VIEW_W + 1600}
        height={VIEW_H + 400}
        fill="var(--t0-canvas)"
        fillOpacity="0.38"
        mask={`url(#${maskId})`}
        pointerEvents="none"
      />

      {/* Crisp geometric exhibit-specific vector annotations rendered above dimming veil for AAA legibility */}
      {!compactMobile ? vectorAnnotations : null}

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

      {/* Single 1px #74b3ff Sightline Tether connecting active pin to avatar near shoulder / mobile portrait PiP */}
      <path
        className="exhibit-tether exhibit-tether-line"
        data-testid="exhibit-tether-line"
        d={tetherPath}
      />
      <circle
        data-testid="exhibit-tether-dot"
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
              y={pillY + 12}
              width={86}
              height={32}
              rx={8}
            />
            <text
              x={pillX + textPadX + 43}
              y={pillY + 36}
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

      {/* Clickable & draggable normalized spatial pins (>=46x46px hit target at 360px/390px/1440px) */}
      {renderedPins.map((pin) => {
        const cx = Math.round(pin.x * VIEW_W);
        const cy = Math.round(pin.y * VIEW_H);
        const isActive = pin.id === activePin.id;
        const isDragging = draggingPinId === pin.id;
        const visibleR = compactMobile ? (isActive ? 46 : 38) : isActive ? 24 : 20;
        const qaCount = threadCountByPin.get(pin.id) ?? 0;
        const qaGap = compactMobile ? 12 : 8;
        const qaW = compactMobile ? (qaCount > 9 ? 84 : 74) : qaCount > 9 ? 54 : 46;
        const qaH = compactMobile ? 42 : 26;
        const qaR = compactMobile ? 16 : 11;
        const qaTop = Math.max(12, cy - visibleR - qaH + (compactMobile ? 4 : 2));
        const rightQaLeft = cx + visibleR + qaGap;
        const overlapsCalloutRight =
          rightQaLeft < pillX + pillW + 8 &&
          rightQaLeft + qaW > pillX - 8 &&
          qaTop < pillY + pillH + 8 &&
          qaTop + qaH > pillY - 8;
        const qaOnLeft = rightQaLeft + qaW > VIEW_W - 12 || overlapsCalloutRight;
        const qaLeft = qaOnLeft ? Math.max(12, cx - visibleR - qaGap - qaW) : rightQaLeft;
        const tailBase = compactMobile ? 16 : 10;
        const tailOut = compactMobile ? 8 : 5;
        const tailDrop = compactMobile ? 6 : 4;
        const tailRise = compactMobile ? 13 : 8;
        const qaBubblePath = qaOnLeft
          ? `M ${qaLeft + qaR} ${qaTop} H ${qaLeft + qaW - qaR} A ${qaR} ${qaR} 0 0 1 ${qaLeft + qaW} ${qaTop + qaR} V ${qaTop + qaH - tailRise} L ${qaLeft + qaW + tailOut} ${qaTop + qaH + tailDrop} L ${qaLeft + qaW - tailBase} ${qaTop + qaH} H ${qaLeft + qaR} A ${qaR} ${qaR} 0 0 1 ${qaLeft} ${qaTop + qaH - qaR} V ${qaTop + qaR} A ${qaR} ${qaR} 0 0 1 ${qaLeft + qaR} ${qaTop} Z`
          : `M ${qaLeft + qaR} ${qaTop} H ${qaLeft + qaW - qaR} A ${qaR} ${qaR} 0 0 1 ${qaLeft + qaW} ${qaTop + qaR} V ${qaTop + qaH - qaR} A ${qaR} ${qaR} 0 0 1 ${qaLeft + qaW - qaR} ${qaTop + qaH} H ${qaLeft + tailBase} L ${qaLeft - tailOut} ${qaTop + qaH + tailDrop} L ${qaLeft} ${qaTop + qaH - tailRise} V ${qaTop + qaR} A ${qaR} ${qaR} 0 0 1 ${qaLeft + qaR} ${qaTop} Z`;
        const iconX = qaLeft + (compactMobile ? 14 : 9);
        const iconY1 = qaTop + Math.round(qaH * 0.4);
        const iconY2 = qaTop + Math.round(qaH * 0.62);
        const iconLen1 = compactMobile ? 16 : 10;
        const iconLen2 = compactMobile ? 11 : 7;
        const countX = qaLeft + qaW - (compactMobile ? 22 : 14);
        const countY = qaTop + Math.round(qaH * 0.5);

        return (
          <g
            key={pin.id}
            data-pin-group={pin.id}
            data-active={isActive ? 'true' : 'false'}
            className={`exhibit-pin-hit${isDragging ? ' is-dragging' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={`Pin ${pin.index}: ${pin.title}${qaCount > 0 ? `, ${qaCount} Q&A messages` : ''}. Press Enter to select or drag to reposition.`}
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
              <circle className="exhibit-pin-halo" cx={cx} cy={cy} r={visibleR + (compactMobile ? 14 : 10)} />
            ) : null}
            <circle className="exhibit-pin-circle" cx={cx} cy={cy} r={visibleR} />
            <text className="exhibit-pin-number" x={cx} y={cy}>
              {pin.index}
            </text>
            {qaCount > 0 ? (
              <g
                className="exhibit-pin-qa-badge"
                data-pin-qa-badge={pin.id}
                data-badge-shape="speech-pill"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPin(pin.id);
                  onOpenPinQa?.(pin.id);
                }}
              >
                <path className="exhibit-pin-qa-bubble" d={qaBubblePath} />
                <path
                  className="exhibit-pin-qa-icon"
                  d={`M ${iconX} ${iconY1} h ${iconLen1} M ${iconX} ${iconY2} h ${iconLen2}`}
                />
                <text className="exhibit-pin-qa-count" x={countX} y={countY}>
                  {qaCount > 9 ? '9+' : qaCount}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
