import type { ReactNode } from 'react';
import { useCallback, useId, useRef, useState } from 'react';
import type { ExhibitAsset, SafeQuadrantLayout, SpatialPin } from '../state/types';

export interface ExhibitStageOverlayProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  quadrant: SafeQuadrantLayout;
  addPinMode: boolean;
  compactMobile?: boolean;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  vectorAnnotations?: ReactNode;
}

export function ExhibitStageOverlay({
  exhibit,
  activePin,
  quadrant,
  addPinMode,
  compactMobile = false,
  onSelectPin,
  onMovePin,
  onCreatePinAt,
  vectorAnnotations,
}: ExhibitStageOverlayProps) {
  const maskId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingPinId, setDraggingPinId] = useState<string | null>(null);
  const dragMovedRef = useRef<boolean>(false);

  const viewW = 1600;
  const viewH = 900;

  const clientToNormalized = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.min(0.94, Math.max(0.06, (clientX - rect.left) / rect.width));
    const y = Math.min(0.94, Math.max(0.06, (clientY - rect.top) / rect.height));
    return { x, y };
  }, []);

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

  const pinPx = activePin.x * viewW;
  const pinPy = activePin.y * viewH;
  const spotR = Math.max(110, Math.round(activePin.radius * viewW));

  const tetherPath = [
    `M ${Math.round(quadrant.tetherStart.x * viewW)} ${Math.round(quadrant.tetherStart.y * viewH)}`,
    `L ${Math.round(quadrant.tetherElbow.x * viewW)} ${Math.round(quadrant.tetherElbow.y * viewH)}`,
    `L ${Math.round(quadrant.tetherEnd.x * viewW)} ${Math.round(quadrant.tetherEnd.y * viewH)}`,
  ].join(' ');

  const labelOnRight = activePin.x < 0.48;
  const labelX = labelOnRight ? pinPx + 28 : pinPx - 28;
  const labelAnchor = labelOnRight ? 'start' : 'end';

  return (
    <svg
      ref={svgRef}
      className="exhibit-svg-root"
      viewBox={compactMobile ? '40 0 1080 900' : `0 0 ${viewW} ${viewH}`}
      preserveAspectRatio={compactMobile ? 'xMinYMid slice' : 'xMidYMid slice'}
      role="img"
      aria-label={`${exhibit.title}. Active pin ${activePin.index}: ${activePin.title}. ${exhibit.plateAlt}`}
      onClick={handleStageClick}
      onDoubleClick={handleStageDoubleClick}
    >
      <defs>
        <mask id={maskId}>
          <rect x="0" y="0" width={viewW} height={viewH} fill="#ffffff" />
          <circle cx={pinPx} cy={pinPy} r={spotR} fill="#000000" />
        </mask>
      </defs>

      {/* High-resolution museum exhibit plate or uploaded slide/PDF */}
      <image
        href={exhibit.plateImage}
        x="0"
        y="0"
        width={viewW}
        height={viewH}
        preserveAspectRatio="xMidYMid slice"
      />

      {/* Crisp geometric exhibit-specific vector annotations */}
      {vectorAnnotations}

      {/* Smooth 35% spotlight dimming veil around non-active regions (zero CSS blur/shadow) */}
      <rect
        className="exhibit-spotlight-veil"
        x="0"
        y="0"
        width={viewW}
        height={viewH}
        fill="#000000"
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
        stroke="#2997ff"
        strokeOpacity="0.45"
        strokeWidth="1"
        strokeDasharray="4 6"
        pointerEvents="none"
      />

      {/* Single 1px #2997ff Sightline Tether connecting active pin to avatar near shoulder */}
      <path className="exhibit-tether" d={tetherPath} />
      <circle
        cx={Math.round(quadrant.tetherEnd.x * viewW)}
        cy={Math.round(quadrant.tetherEnd.y * viewH)}
        r="3.5"
        fill="#2997ff"
        pointerEvents="none"
      />

      {/* Active pin floating concise callout label — positioned cleanly above the 1px sightline tether */}
      <g pointerEvents="none">
        <text
          x={labelX}
          y={pinPy - 28}
          textAnchor={labelAnchor}
          className="exhibit-pin-label"
        >
          {activePin.title}
        </text>
        {activePin.metricsLabel ? (
          <text
            x={labelX}
            y={pinPy - 9}
            textAnchor={labelAnchor}
            className="exhibit-pin-sub"
          >
            {activePin.metricsLabel}
          </text>
        ) : null}
      </g>

      {/* Clickable & draggable normalized spatial pins */}
      {exhibit.pins.map((pin) => {
        const cx = Math.round(pin.x * viewW);
        const cy = Math.round(pin.y * viewH);
        const isActive = pin.id === activePin.id;
        const isDragging = draggingPinId === pin.id;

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
            {/* >= 44px equivalent accessible hit target */}
            <circle cx={cx} cy={cy} r="28" fill="transparent" />
            <circle
              className="exhibit-pin-circle"
              cx={cx}
              cy={cy}
              r={isActive ? 20 : 16}
            />
            <text className="exhibit-pin-number" x={cx} y={cy}>
              {pin.index}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
