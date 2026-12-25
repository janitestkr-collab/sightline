export type AvatarPlacementMode = "spatial" | "legacy_pip";

export interface DomRectLike {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AttentionComparatorInput {
  readonly stageRect: DomRectLike;
  readonly pinCenterPx: { readonly x: number; readonly y: number };
  readonly spatialAvatarRectPx: DomRectLike;
  readonly legacyPipRectPx?: DomRectLike;
}

export interface AttentionComparatorMetrics {
  readonly spatialDistancePx: number;
  readonly legacyPipDistancePx: number;
  readonly savedPixelsPx: number; // honest signed delta (legacy - spatial)
  readonly reductionPercent: number; // clamped -99..99, honest 0 when pin sits inside corner PiP
  readonly spatialVisualAngleDeg: number; // 96 CSS px/in at 24 in viewing distance
  readonly legacyVisualAngleDeg: number;
  readonly legacyPipRectPx: DomRectLike;
  readonly spatialTargetPx: { readonly x: number; readonly y: number };
  readonly legacyTargetPx: { readonly x: number; readonly y: number };
}

const CSS_PX_PER_INCH = 96;
const STANDARD_VIEWING_DISTANCE_INCHES = 24;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function safeDim(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function safeCoord(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Standard broadcast / webinar bottom-right corner Picture-in-Picture interpreter frame
 * occupying 22% width x 28% height anchored at (75%, 67%) of the stage rectangle.
 */
export function computeLegacyPipRect(stageRect: DomRectLike): DomRectLike {
  const x0 = safeCoord(stageRect.x);
  const y0 = safeCoord(stageRect.y);
  const w = safeDim(stageRect.width);
  const h = safeDim(stageRect.height);
  return {
    x: round2(x0 + w * 0.75),
    y: round2(y0 + h * 0.67),
    width: round2(w * 0.22),
    height: round2(h * 0.28),
  };
}

/**
 * Converts a CSS pixel eye-saccade span into horizontal visual angle (degrees)
 * at standard 96 CSS px/in and 24-inch desktop viewing distance, rounded to 1 decimal.
 */
export function computeVisualAngleDeg(distancePx: number): number {
  const safePx = safeDim(distancePx);
  if (safePx === 0) return 0;
  const angleDeg =
    (2 * Math.atan(safePx / CSS_PX_PER_INCH / (2 * STANDARD_VIEWING_DISTANCE_INCHES)) * 180) /
    Math.PI;
  return Math.round(angleDeg * 10) / 10;
}

/**
 * Computes real DOM pixel Euclidean gaze-jump distances and visual angles comparing
 * Sightline's pin-adjacent Spatial placement against a fixed bottom-right Legacy PiP frame.
 */
export function computeAttentionSplitMetrics(
  input: AttentionComparatorInput,
): AttentionComparatorMetrics {
  const legacyPipRectPx = input.legacyPipRectPx ?? computeLegacyPipRect(input.stageRect);

  const spatialTargetPx = {
    x: safeCoord(input.spatialAvatarRectPx.x) + safeDim(input.spatialAvatarRectPx.width) * 0.5,
    y: safeCoord(input.spatialAvatarRectPx.y) + safeDim(input.spatialAvatarRectPx.height) * 0.42,
  };

  const legacyTargetPx = {
    x: safeCoord(legacyPipRectPx.x) + safeDim(legacyPipRectPx.width) * 0.5,
    y: safeCoord(legacyPipRectPx.y) + safeDim(legacyPipRectPx.height) * 0.42,
  };

  const pinX = safeCoord(input.pinCenterPx.x);
  const pinY = safeCoord(input.pinCenterPx.y);

  const rawSpatial = Math.hypot(pinX - spatialTargetPx.x, pinY - spatialTargetPx.y);
  const rawLegacy = Math.hypot(pinX - legacyTargetPx.x, pinY - legacyTargetPx.y);

  const spatialDistancePx = Math.round(rawSpatial);
  const legacyPipDistancePx = Math.round(rawLegacy);
  const savedPixelsPx = legacyPipDistancePx - spatialDistancePx;

  const reductionPercent =
    rawLegacy < 1
      ? 0
      : clamp(Math.round(((rawLegacy - rawSpatial) / rawLegacy) * 100), -99, 99);

  return {
    spatialDistancePx,
    legacyPipDistancePx,
    savedPixelsPx,
    reductionPercent,
    spatialVisualAngleDeg: computeVisualAngleDeg(spatialDistancePx),
    legacyVisualAngleDeg: computeVisualAngleDeg(legacyPipDistancePx),
    legacyPipRectPx,
    spatialTargetPx,
    legacyTargetPx,
  };
}
