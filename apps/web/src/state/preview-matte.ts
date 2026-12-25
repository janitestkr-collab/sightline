/**
 * Lightweight pure-math preview matte helpers used by SpatialStage.tsx so initial
 * bundle stays decoupled from heavy WebRTC/WebGL2 live-adapter.ts (<220 kB target).
 */
export interface PreviewSourceCropRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

export interface PreviewMatteTuning {
  readonly alphaLow?: number;
  readonly alphaHigh?: number;
  readonly despillStrength?: number;
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function computePreviewSourceCrop(
  vw: number,
  vh: number,
  dstW: number,
  dstH: number,
  cropMode: 'noaa' | 'center',
): PreviewSourceCropRect {
  const safeVw = Math.max(1, vw);
  const safeVh = Math.max(1, vh);

  if (cropMode === 'noaa') {
    const isPortraitDst = dstH > dstW;
    // Mandate #3: Wide 0.44 portrait crop keeps signing elbows & extended hands 100% uncropped
    const sw = Math.min(safeVw, Math.max(1, Math.round(safeVw * (isPortraitDst ? 0.44 : 0.42))));
    const sx = Math.max(
      0,
      Math.min(safeVw - sw, Math.round(safeVw * (isPortraitDst ? 0.135 : 0.145))),
    );
    const sy = Math.max(0, Math.round(safeVh * (isPortraitDst ? 0.15 : 0.24)));
    const sh = Math.max(
      1,
      Math.min(safeVh - sy, Math.round(safeVh * (isPortraitDst ? 0.80 : 0.635))),
    );

    const drawScale = Math.min(dstW / sw, dstH / sh);
    const dw = Math.max(1, Math.round(sw * drawScale));
    const dh = Math.max(1, Math.round(sh * drawScale));
    const dx = Math.floor((dstW - dw) / 2);
    const dy = dstH - dh;
    return { sx, sy, sw, sh, dx, dy, dw, dh };
  }

  const scale = Math.max(dstW / safeVw, dstH / safeVh);
  const sw = Math.min(safeVw, dstW / scale);
  const sh = Math.min(safeVh, dstH / scale);
  const sx = Math.max(0, Math.min(safeVw - sw, safeVw * 0.5 - sw * 0.5));
  const sy = Math.max(0, Math.min(safeVh - sh, safeVh * 0.28 - sh * 0.28));
  return { sx, sy, sw, sh, dx: 0, dy: 0, dw: dstW, dh: dstH };
}

export function computeDarkCurtainMatteAlpha(
  r: number,
  g: number,
  b: number,
  x: number,
  y: number,
  contentLeft: number,
  contentRight: number,
  tuning?: PreviewMatteTuning,
): number {
  if (x < contentLeft || x > contentRight) return 0;

  const leftFeather = smoothstep(0, 14, x - contentLeft);
  const rightFeather = smoothstep(0, 14, contentRight - x);
  const topFeather = smoothstep(0, 18, y);
  const edgeMask = leftFeather * rightFeather * topFeather;
  if (edgeMask <= 0) return 0;

  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const luma = 0.299 * rn + 0.587 * gn + 0.114 * bn;
  const warmth = rn - bn;
  const blueExcess = bn - Math.max(rn, gn);

  const lowShift = ((tuning?.alphaLow ?? 0.06) - 0.06) * 0.65;
  const highShift = ((tuning?.alphaHigh ?? 0.94) - 0.94) * 0.5;
  const lumaFg = smoothstep(
    clamp01(0.16 + lowShift),
    clamp01(Math.max(0.20 + lowShift, 0.27 + highShift)),
    luma,
  );
  const warmFg = smoothstep(0.025, 0.095, warmth) * smoothstep(0.08, 0.18, rn);
  const despillBoost = 1 + ((tuning?.despillStrength ?? 0.25) - 0.25) * 0.55;
  const curtainSuppress = clamp01(
    1 -
      smoothstep(0.02, 0.07, blueExcess * despillBoost) *
        (1 - smoothstep(0.18, 0.3, luma)),
  );

  return clamp01(Math.max(lumaFg, warmFg) * curtainSuppress * edgeMask);
}

export function computeBottomAnchoredPortraitAlpha(
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  const padX = Math.round(width * 0.08);
  const padTop = Math.round(height * 0.04);
  const cornerR = 24;

  const left = padX;
  const right = width - padX;
  const top = padTop;

  if (x < left - 2 || x > right + 2 || y < top - 2) return 0;

  let signedDist = Math.min(x - left, right - x, y - top);
  if (x < left + cornerR && y < top + cornerR) {
    signedDist = cornerR - Math.hypot(x - (left + cornerR), y - (top + cornerR));
  } else if (x > right - cornerR && y < top + cornerR) {
    signedDist = cornerR - Math.hypot(x - (right - cornerR), y - (top + cornerR));
  }

  return clamp01(smoothstep(-2, 4, signedDist));
}
