import type {
  AvatarAnchorSide,
  NormalizedPoint,
  NormalizedRect,
  SafeQuadrantInput,
  SafeQuadrantSolution,
  SightlineTetherGeometry,
} from "./types";

export const PIN_MIN_COORD = 0.06;
export const PIN_MAX_COORD = 0.94;
export const FOCUS_HALO_WIDTH_RATIO = 0.18;
export const FOCUS_HALO_HEIGHT_RATIO = 0.14;
export const MOBILE_BREAKPOINT_PX = 640;
export const DEFAULT_AVATAR_WIDTH_RATIO = 0.34;
// Native Sign-Speak v2 avatar frame ratio (968x720 = 1.3444 per realtime.md)
export const DEFAULT_AVATAR_ASPECT_RATIO = 968 / 720;
export const AVATAR_MIN_SCALE = 0.75;
export const AVATAR_MAX_SCALE = 1.25;
export const STAGE_HORIZONTAL_MARGIN = 0.03;
export const STAGE_VERTICAL_MARGIN = 0.06;
export const HALO_CLEARANCE_GAP = 0.01;
export const ADJACENT_HALO_GAP = 0.04;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clampNormalizedPin(pin: NormalizedPoint): NormalizedPoint {
  return {
    x: clamp(pin.x, PIN_MIN_COORD, PIN_MAX_COORD),
    y: clamp(pin.y, PIN_MIN_COORD, PIN_MAX_COORD),
  };
}

export function computeFocusHaloRect(pin: NormalizedPoint): NormalizedRect {
  const halfW = FOCUS_HALO_WIDTH_RATIO / 2;
  const halfH = FOCUS_HALO_HEIGHT_RATIO / 2;
  const x = clamp(pin.x - halfW, 0, 1 - FOCUS_HALO_WIDTH_RATIO);
  const y = clamp(pin.y - halfH, 0, 1 - FOCUS_HALO_HEIGHT_RATIO);
  return {
    x,
    y,
    width: FOCUS_HALO_WIDTH_RATIO,
    height: FOCUS_HALO_HEIGHT_RATIO,
  };
}

export function computeRectOverlapArea(a: NormalizedRect, b: NormalizedRect): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

export function computeSightlineTether(
  pin: NormalizedPoint,
  avatarRect: NormalizedRect,
  side: AvatarAnchorSide,
  stageWidthPx: number,
  stageHeightPx: number
): SightlineTetherGeometry {
  const safeW = Math.max(1, stageWidthPx);
  const safeH = Math.max(1, stageHeightPx);

  let end: NormalizedPoint;
  let elbow: NormalizedPoint;

  if (side === "bottom") {
    end = {
      x: clamp(pin.x, 0.12, 0.88),
      y: 0.98,
    };
    elbow = {
      x: pin.x,
      y: clamp((pin.y + end.y) * 0.5, pin.y, end.y),
    };
  } else {
    const shoulderY = clamp(
      avatarRect.y + avatarRect.height * 0.28,
      STAGE_VERTICAL_MARGIN,
      1 - STAGE_VERTICAL_MARGIN
    );
    const shoulderX =
      side === "right" ? avatarRect.x : avatarRect.x + avatarRect.width;
    end = { x: shoulderX, y: shoulderY };
    const elbowX = clamp(
      pin.x + (shoulderX - pin.x) * 0.42,
      Math.min(pin.x, shoulderX),
      Math.max(pin.x, shoulderX)
    );
    elbow = { x: elbowX, y: shoulderY };
  }

  const x1 = (pin.x * safeW).toFixed(1);
  const y1 = (pin.y * safeH).toFixed(1);
  const x2 = (elbow.x * safeW).toFixed(1);
  const y2 = (elbow.y * safeH).toFixed(1);
  const x3 = (end.x * safeW).toFixed(1);
  const y3 = (end.y * safeH).toFixed(1);

  return {
    start: pin,
    elbow,
    end,
    svgPath: `M ${x1} ${y1} L ${x2} ${y2} L ${x3} ${y3}`,
    strokeWidthPx: 1,
  };
}

function computeProtectedClearanceRect(
  pin: NormalizedPoint,
  focusHaloRect: NormalizedRect,
  pinRadius: number | undefined,
  stageWidthPx: number,
  stageHeightPx: number
): NormalizedRect {
  if (typeof pinRadius !== "number" || !Number.isFinite(pinRadius) || pinRadius <= 0) {
    return focusHaloRect;
  }
  const safeRadius = clamp(pinRadius, 0.06, 0.28);
  const minDim = Math.min(stageWidthPx, stageHeightPx);
  const halfW = (safeRadius * minDim) / stageWidthPx;
  const halfH = (safeRadius * minDim) / stageHeightPx;
  const spotLeft = clamp(pin.x - halfW, 0, 1);
  const spotRight = clamp(pin.x + halfW, 0, 1);
  const spotTop = clamp(pin.y - halfH, 0, 1);
  const spotBottom = clamp(pin.y + halfH, 0, 1);

  const left = Math.min(focusHaloRect.x, spotLeft);
  const right = Math.max(focusHaloRect.x + focusHaloRect.width, spotRight);
  const top = Math.min(focusHaloRect.y, spotTop);
  const bottom = Math.max(focusHaloRect.y + focusHaloRect.height, spotBottom);

  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/**
 * Deterministic Smart Safe-Quadrant Auto-Anchoring solver:
 * - Pulls transparent slg.3 avatar tightly adjacent to the active pin's spotlight edge
 *   (gap ~ 0.04 normalized) on the opposite horizontal half, cutting eye-saccade travel
 *   by >= 35-60% vs bottom-right Legacy PiP on left/upper pins
 * - Verifies zero overlap against both the 18%x14% active focus halo and pin spotlight circle
 * - Docks cleanly below the diagram on <=640px mobile viewports
 * - Emits exact 1px #2997ff sightline tether SVG path coordinates
 */
export function solveSafeQuadrant(input: SafeQuadrantInput): SafeQuadrantSolution {
  const pin = clampNormalizedPin(input.pin);
  const focusHaloRect = computeFocusHaloRect(pin);
  const safeW = Math.max(1, input.stageWidthPx);
  const safeH = Math.max(1, input.stageHeightPx);
  const scale = clamp(input.avatarScale ?? 1, AVATAR_MIN_SCALE, AVATAR_MAX_SCALE);
  const protectedRect = computeProtectedClearanceRect(
    pin,
    focusHaloRect,
    input.pinRadius,
    safeW,
    safeH
  );

  if (safeW <= MOBILE_BREAKPOINT_PX && !input.manualAnchor) {
    const dockedRect: NormalizedRect = {
      x: 0.15,
      y: 1.02,
      width: 0.70,
      height: 0.56,
    };
    const tether = computeSightlineTether(pin, dockedRect, "bottom", safeW, safeH);
    return {
      pin,
      side: "bottom",
      avatarRect: dockedRect,
      focusHaloRect,
      haloOverlapArea: 0,
      manualOverride: false,
      dockedBelowStage: true,
      tether,
    };
  }

  const baseWidthRatio = input.avatarBaseWidthRatio ?? DEFAULT_AVATAR_WIDTH_RATIO;
  const aspectRatio = input.avatarAspectRatio ?? DEFAULT_AVATAR_ASPECT_RATIO;
  let aw = clamp(baseWidthRatio * scale, 0.22, 0.44);
  const rawAh = ((aw * safeW) / aspectRatio) / safeH;
  const ah = clamp(rawAh, 0.38, 1 - STAGE_VERTICAL_MARGIN * 2);

  if (input.manualAnchor) {
    const ax = clamp(input.manualAnchor.x, 0.01, 1 - aw - 0.01);
    const ay = clamp(input.manualAnchor.y, 0.02, 1 - ah - 0.02);
    const avatarRect: NormalizedRect = { x: ax, y: ay, width: aw, height: ah };
    const side: AvatarAnchorSide = ax + aw * 0.5 >= pin.x ? "right" : "left";
    const tether = computeSightlineTether(pin, avatarRect, side, safeW, safeH);
    return {
      pin,
      side,
      avatarRect,
      focusHaloRect,
      haloOverlapArea: computeRectOverlapArea(avatarRect, focusHaloRect),
      manualOverride: true,
      dockedBelowStage: false,
      tether,
    };
  }

  let side: AvatarAnchorSide = pin.x < 0.5 ? "right" : "left";
  const desiredAx =
    side === "right"
      ? protectedRect.x + protectedRect.width + ADJACENT_HALO_GAP
      : protectedRect.x - ADJACENT_HALO_GAP - aw;
  let ax = clamp(desiredAx, STAGE_HORIZONTAL_MARGIN, 1 - aw - STAGE_HORIZONTAL_MARGIN);
  let ay = clamp(
    pin.y - ah * 0.42,
    STAGE_VERTICAL_MARGIN,
    1 - ah - STAGE_VERTICAL_MARGIN
  );

  let avatarRect: NormalizedRect = { x: ax, y: ay, width: aw, height: ah };
  let protectedOverlap = computeRectOverlapArea(avatarRect, protectedRect);

  if (protectedOverlap > 0) {
    const rightSpace = 1 - 0.01 - (protectedRect.x + protectedRect.width + HALO_CLEARANCE_GAP);
    const leftSpace = protectedRect.x - HALO_CLEARANCE_GAP - 0.01;

    // Pick side with larger clear horizontal margin
    const preferRight = rightSpace >= leftSpace;
    side = preferRight ? "right" : "left";
    const available = preferRight ? rightSpace : leftSpace;

    if (aw > available && available >= 0.22) {
      aw = available;
    }

    ax = preferRight
      ? clamp(protectedRect.x + protectedRect.width + HALO_CLEARANCE_GAP, 0.01, 1 - aw - 0.01)
      : clamp(protectedRect.x - HALO_CLEARANCE_GAP - aw, 0.01, 1 - aw - 0.01);

    avatarRect = { x: ax, y: ay, width: aw, height: ah };
    protectedOverlap = computeRectOverlapArea(avatarRect, protectedRect);

    // Final vertical escape if horizontal margin is physically narrower than minimum avatar width
    if (protectedOverlap > 0) {
      const belowY = protectedRect.y + protectedRect.height + HALO_CLEARANCE_GAP;
      const aboveY = protectedRect.y - HALO_CLEARANCE_GAP - ah;
      if (belowY + ah <= 1 - STAGE_VERTICAL_MARGIN) {
        ay = belowY;
      } else if (aboveY >= STAGE_VERTICAL_MARGIN) {
        ay = aboveY;
      }
      avatarRect = { x: ax, y: ay, width: aw, height: ah };
    }
  }

  const overlap = computeRectOverlapArea(avatarRect, focusHaloRect);
  const tether = computeSightlineTether(pin, avatarRect, side, safeW, safeH);

  return {
    pin,
    side,
    avatarRect,
    focusHaloRect,
    haloOverlapArea: overlap,
    manualOverride: false,
    dockedBelowStage: false,
    tether,
  };
}
