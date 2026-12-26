import {
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
} from '../state/preview-matte';
import { getV2Engines } from '../state/v2-engine-registry';
import type {
  AlphaTunerParams,
  AttentionComparatorMetrics,
  ExhibitAsset,
  SafeQuadrantLayout,
  SpatialPin,
} from '../state/types';

export function readInitialStageDims(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1440, height: 640 };
  const w = Math.max(320, window.innerWidth || 1440);
  if (w <= 640) {
    const stageW = Math.max(296, w - 24);
    return { width: stageW, height: Math.round((stageW * 9) / 16) };
  }
  const h = Math.max(480, Math.round((window.innerHeight || 900) * 0.615));
  return { width: Math.min(1360, w - 48), height: Math.min(576, h) };
}

export function computeStageAttentionMetrics(params: {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  stageDims: { width: number; height: number };
  spatialRect: { x: number; y: number; width: number; height: number };
}): AttentionComparatorMetrics {
  const plateW = Math.max(100, params.exhibit.aspectWidth || 1600);
  const plateH = Math.max(100, params.exhibit.aspectHeight || 900);
  const scale = Math.min(params.stageDims.width / plateW, params.stageDims.height / plateH);
  const drawW = plateW * scale;
  const drawH = plateH * scale;
  const ox = (params.stageDims.width - drawW) / 2;
  const oy = (params.stageDims.height - drawH) / 2;
  return getV2Engines().computeAttentionSplitMetrics({
    stageRect: { x: 0, y: 0, width: params.stageDims.width, height: params.stageDims.height },
    pinCenterPx: { x: ox + params.activePin.x * drawW, y: oy + params.activePin.y * drawH },
    spatialAvatarRectPx: params.spatialRect,
  });
}

export function applyClampedGhostRect(
  ghostEl: HTMLDivElement,
  stageEl: HTMLDivElement,
  spatialRect: { x: number; y: number; width: number; height: number },
): void {
  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return;

  const pad = 10;
  const maxW = Math.max(120, stageRect.width - pad * 2);
  const maxH = Math.max(96, stageRect.height - pad * 2);
  let gW = Math.min(spatialRect.width, maxW);
  let gH = Math.min(spatialRect.height, maxH);
  let gL = Math.max(pad, Math.min(stageRect.width - gW - pad, spatialRect.x));
  let gT = Math.max(pad, Math.min(stageRect.height - gH - pad, spatialRect.y));

  const calloutNode = stageEl.querySelector<SVGElement>('.exhibit-pin-label-bg');
  if (calloutNode) {
    const cr = calloutNode.getBoundingClientRect();
    const cL = cr.left - stageRect.left;
    const cT = cr.top - stageRect.top;
    const cR = cr.right - stageRect.left;
    const cB = cr.bottom - stageRect.top;
    const gap = 14;
    if (gL < cR + gap && gL + gW > cL - gap && gT < cB + gap && gT + gH > cT - gap) {
      const rightSpace = stageRect.width - pad - (cR + gap);
      const belowSpace = stageRect.height - pad - (cB + gap);
      const aboveSpace = cT - gap - pad;
      const leftSpace = cL - gap - pad;
      if (rightSpace >= 156) {
        gL = Math.round(cR + gap);
        gW = Math.min(gW, Math.round(rightSpace));
      } else if (belowSpace >= 96) {
        gT = Math.round(cB + gap);
        gH = Math.min(gH, Math.round(belowSpace));
      } else if (aboveSpace >= 96) {
        gH = Math.min(gH, Math.round(aboveSpace));
        gT = Math.max(pad, Math.round(cT - gap - gH));
      } else if (leftSpace >= 156) {
        gW = Math.min(gW, Math.round(leftSpace));
        gL = Math.max(pad, Math.round(cL - gap - gW));
      }
    }
  }

  gL = Math.max(pad, Math.min(stageRect.width - gW - pad, gL));
  gT = Math.max(pad, Math.min(stageRect.height - gH - pad, gT));
  gW = Math.max(96, Math.min(stageRect.width - gL - pad, gW));
  gH = Math.max(80, Math.min(stageRect.height - gT - pad, gH));

  ghostEl.style.setProperty('--ghost-x', `${Math.round(gL)}px`);
  ghostEl.style.setProperty('--ghost-y', `${Math.round(gT)}px`);
  ghostEl.style.setProperty('--ghost-w', `${Math.round(gW)}px`);
  ghostEl.style.setProperty('--ghost-h', `${Math.round(gH)}px`);
}

export function computeSpatialAvatarRect(params: {
  quadrant: SafeQuadrantLayout;
  stageDims: { width: number; height: number };
  hasManualAnchor: boolean;
  isLiveFirstCard: boolean;
}): { x: number; y: number; width: number; height: number } {
  const { quadrant, stageDims, hasManualAnchor, isLiveFirstCard } = params;
  const baseW = Math.round(quadrant.avatarW * stageDims.width);
  const baseH = Math.round(quadrant.avatarH * stageDims.height);
  const width =
    isLiveFirstCard && !quadrant.dockedBelowStage
      ? Math.min(Math.max(0, stageDims.width - 24), Math.max(baseW, 300))
      : baseW;
  const height =
    isLiveFirstCard && !quadrant.dockedBelowStage
      ? Math.min(Math.max(0, stageDims.height - 16), Math.max(baseH, 260))
      : baseH;
  const baseX = Math.round(quadrant.avatarX * stageDims.width);
  const x =
    isLiveFirstCard && !hasManualAnchor && !quadrant.dockedBelowStage
      ? quadrant.side === 'left'
        ? Math.min(baseX, 12)
        : Math.max(baseX, Math.max(12, stageDims.width - width - 12))
      : baseX;
  const y = hasManualAnchor
    ? Math.round(quadrant.avatarY * stageDims.height)
    : isLiveFirstCard && !quadrant.dockedBelowStage
      ? Math.max(8, Math.round((stageDims.height - height) * 0.5))
      : Math.max(0, stageDims.height - height);
  return { x, y, width, height };
}

export function computeDesktopShoulderClient(params: {
  box: DOMRect;
  isLiveFirstCard: boolean;
  liveCardEl: HTMLDivElement | null;
  quadrant: SafeQuadrantLayout;
  spatialRect: { x: number; y: number; width: number; height: number };
  transparentSigner: boolean;
}): { x: number; y: number } {
  const { box, isLiveFirstCard, liveCardEl, quadrant, spatialRect, transparentSigner } = params;
  if (isLiveFirstCard) {
    const pad = 12;
    const cardW = liveCardEl?.offsetWidth || Math.min(Math.max(0, spatialRect.width - pad * 2), 276);
    const cardH = liveCardEl?.offsetHeight || 224;
    const cardLeft =
      quadrant.side === 'left'
        ? spatialRect.x + pad
        : spatialRect.x + spatialRect.width - pad - cardW;
    const cardTop = spatialRect.y + Math.max(pad, (spatialRect.height - cardH) / 2);
    return {
      x: box.left + (quadrant.side === 'left' ? cardLeft + cardW : cardLeft),
      y: box.top + cardTop + cardH * 0.46,
    };
  }
  const avatarLeft = box.left + spatialRect.x;
  const avatarRight = avatarLeft + spatialRect.width;
  const insetPx = transparentSigner ? spatialRect.width * 0.26 : 2;
  return {
    x: quadrant.side === 'right' ? avatarLeft + insetPx : avatarRight - insetPx,
    y: box.top + spatialRect.y + spatialRect.height * 0.36,
  };
}

export function paintCroppedIdleFrame(params: {
  canvas: HTMLCanvasElement | null;
  vid: HTMLVideoElement;
  dockedBelowStage: boolean;
  isNoaaSampleClip: boolean;
  previewMirrored: boolean;
  alphaTuner: AlphaTunerParams;
  applyCurtainKey: boolean;
}): boolean {
  const { canvas, vid, dockedBelowStage, isNoaaSampleClip, previewMirrored, alphaTuner, applyCurtainKey } =
    params;
  if (!canvas || vid.readyState < 2 || vid.videoWidth <= 0 || vid.videoHeight <= 0) return false;
  const targetW = dockedBelowStage ? 240 : 420;
  const targetH = dockedBelowStage ? 320 : 315;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: applyCurtainKey });
  if (!ctx) return false;

  const cropMode = isNoaaSampleClip ? 'noaa' : 'center';
  const crop = computePreviewSourceCrop(vid.videoWidth, vid.videoHeight, targetW, targetH, cropMode);

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.save();
  if (previewMirrored) {
    ctx.translate(targetW, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(vid, crop.sx, crop.sy, crop.sw, crop.sh, crop.dx, crop.dy, crop.dw, crop.dh);
  ctx.restore();

  if (applyCurtainKey) {
    try {
      const img = ctx.getImageData(0, 0, targetW, targetH);
      const data = img.data;
      const contentLeft = crop.dx;
      const contentRight = crop.dx + crop.dw;
      let nonZeroAlphaPx = 0;
      if (cropMode === 'noaa') {
        for (let y = 0; y < targetH; y++) {
          for (let x = 0; x < targetW; x++) {
            const idx = (y * targetW + x) * 4;
            const alpha = computeDarkCurtainMatteAlpha(
              data[idx] ?? 0,
              data[idx + 1] ?? 0,
              data[idx + 2] ?? 0,
              x,
              y,
              contentLeft,
              contentRight,
              alphaTuner,
            );
            const alphaByte = Math.round(alpha * 255);
            data[idx + 3] = alphaByte;
            if (alphaByte > 0) nonZeroAlphaPx += 1;
          }
        }
      } else {
        for (let y = 0; y < targetH; y++) {
          for (let x = 0; x < targetW; x++) {
            const idx = (y * targetW + x) * 4;
            const r = data[idx] ?? 0;
            const g = data[idx + 1] ?? 0;
            const b = data[idx + 2] ?? 0;
            const alpha = computeBottomAnchoredPortraitAlpha(x, y, targetW, targetH);
            const alphaByte = Math.round(((data[idx + 3] ?? 255) / 255) * alpha * 255);
            data[idx + 3] = alphaByte;
            if (alphaByte > 0 && (r | g | b) > 0) nonZeroAlphaPx += 1;
          }
        }
      }
      if (nonZeroAlphaPx <= 500) {
        ctx.clearRect(0, 0, targetW, targetH);
        return false;
      }
      ctx.putImageData(img, 0, 0);
    } catch {
      // Keep cleanly cropped drawImage frame if pixel readback is restricted
    }
  } else {
    try {
      const data = ctx.getImageData(0, 0, targetW, targetH).data;
      let nonZeroAlphaPx = 0;
      for (let idx = 3; idx < data.length; idx += 4) {
        if (
          (data[idx] ?? 0) > 0 &&
          ((data[idx - 3] ?? 0) | (data[idx - 2] ?? 0) | (data[idx - 1] ?? 0)) > 0
        ) {
          nonZeroAlphaPx += 1;
          if (nonZeroAlphaPx > 500) break;
        }
      }
      if (nonZeroAlphaPx <= 500) {
        ctx.clearRect(0, 0, targetW, targetH);
        return false;
      }
    } catch {
      // Keep cleanly cropped drawImage frame if pixel readback is restricted
    }
  }
  return true;
}
