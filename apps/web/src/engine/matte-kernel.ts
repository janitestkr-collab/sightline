/**
 * Shared pure-math preview crop & alpha matte kernel for Sightline.
 * Kept dependency-free (zero DOM/WebGL/WebRTC imports) so lightweight bundles
 * and full engine modules share identical framing and dark-curtain key math.
 */

export type PreviewCropMode = 'noaa' | 'center';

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

/** Wide 3:4 portrait source-width ratio so signing elbows and hands never clip. */
export const PORTRAIT_NOAA_CROP_WIDTH_RATIO = 0.44;
/** Desktop 4:3 source-width ratio clear of right-side burned-in broadcast graphics. */
export const DESKTOP_NOAA_CROP_WIDTH_RATIO = 0.42;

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

/**
 * Computes a clean, aspect-preserving, bottom-anchored crop for local preview clips.
 * For NOAA (640x480), burned-in broadcast graphics/text begin at >= 0.60*vw, while
 * the signer's extended elbows span ~[0.18..0.585]*vw. Portrait mode widens the
 * horizontal source window to 0.44*vw anchored at 0.145*vw (ending at 0.585*vw)
 * so hands and elbows remain 100% uncropped with zero graphic bleed.
 */
export function computePreviewSourceCrop(
  vw: number,
  vh: number,
  dstW: number,
  dstH: number,
  cropModeOrPortrait: PreviewCropMode | boolean = 'noaa',
  portraitMode?: boolean,
): PreviewSourceCropRect {
  const safeVw = Math.max(1, vw);
  const safeVh = Math.max(1, vh);
  const safeDstW = Math.max(1, dstW);
  const safeDstH = Math.max(1, dstH);

  const cropMode: PreviewCropMode =
    typeof cropModeOrPortrait === 'boolean' ? 'noaa' : cropModeOrPortrait;
  const isPortraitDst =
    typeof cropModeOrPortrait === 'boolean'
      ? cropModeOrPortrait
      : (portraitMode ?? safeDstH > safeDstW);

  if (cropMode === 'noaa') {
    const widthRatio = isPortraitDst
      ? PORTRAIT_NOAA_CROP_WIDTH_RATIO
      : DESKTOP_NOAA_CROP_WIDTH_RATIO;
    const sw = Math.min(safeVw, Math.max(1, Math.round(safeVw * widthRatio)));
    const sx = Math.max(0, Math.min(safeVw - sw, Math.round(safeVw * 0.145)));
    const sy = Math.max(0, Math.round(safeVh * (isPortraitDst ? 0.09 : 0.24)));
    const sh = Math.max(
      1,
      Math.min(safeVh - sy, Math.round(safeVh * (isPortraitDst ? 0.785 : 0.635))),
    );

    const drawScale = Math.min(safeDstW / sw, safeDstH / sh);
    const dw = Math.max(1, Math.round(sw * drawScale));
    const dh = Math.max(1, Math.round(sh * drawScale));
    const dx = Math.floor((safeDstW - dw) / 2);
    const dy = safeDstH - dh;
    return { sx, sy, sw, sh, dx, dy, dw, dh };
  }

  const scale = Math.max(safeDstW / safeVw, safeDstH / safeVh);
  const sw = Math.min(safeVw, safeDstW / scale);
  const sh = Math.min(safeVh, safeDstH / scale);
  const sx = Math.max(0, Math.min(safeVw - sw, safeVw * 0.5 - sw * 0.5));
  const sy = Math.max(0, Math.min(safeVh - sh, safeVh * 0.28 - sh * 0.28));
  return { sx, sy, sw, sh, dx: 0, dy: 0, dw: safeDstW, dh: safeDstH };
}

/**
 * Bottom-anchored dark-curtain chroma/luma key matte for NOAA studio preview frames.
 * Keys out the dark pleated navy backdrop and letterbox bars while preserving warm
 * skin tones, neutral sweater, hair, and bottom-anchored torso continuity.
 */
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
  if (x < contentLeft || x > contentRight) {
    return 0;
  }

  const contentSpan = Math.max(1, contentRight - contentLeft);
  const sideFeatherPx = Math.max(4, Math.min(14, Math.round(contentSpan * 0.03)));
  const leftFeather = smoothstep(0, sideFeatherPx, x - contentLeft);
  const rightFeather = smoothstep(0, sideFeatherPx, contentRight - x);
  const topFeather = smoothstep(0, 18, y);
  const edgeMask = leftFeather * rightFeather * topFeather;
  if (edgeMask <= 0) {
    return 0;
  }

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
    clamp01(Math.max(0.2 + lowShift, 0.27 + highShift)),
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

/**
 * Bottom-anchored rounded-top portrait matte (anchored flush to stage floor,
 * zero floating circular vignette).
 */
export function computeBottomAnchoredPortraitAlpha(
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  const padX = Math.round(width * 0.08);
  const padTop = Math.round(height * 0.04);
  const cornerR = Math.min(24, Math.max(12, Math.round(Math.min(width, height) * 0.08)));

  const left = padX;
  const right = width - padX;
  const top = padTop;

  if (x < left - 2 || x > right + 2 || y < top - 2) {
    return 0;
  }

  let signedDist = Math.min(x - left, right - x, y - top);

  if (x < left + cornerR && y < top + cornerR) {
    const cx = left + cornerR;
    const cy = top + cornerR;
    signedDist = cornerR - Math.hypot(x - cx, y - cy);
  } else if (x > right - cornerR && y < top + cornerR) {
    const cx = right - cornerR;
    const cy = top + cornerR;
    signedDist = cornerR - Math.hypot(x - cx, y - cy);
  }

  return clamp01(smoothstep(-2, 4, signedDist));
}
