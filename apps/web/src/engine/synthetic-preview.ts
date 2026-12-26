import type {
  CompositorTier as UiCompositorTier,
  EngineSessionSnapshot,
  StartSessionOptions,
} from '../state/types';
import {
  clamp01,
  generateSyntheticDoubleHeightFrame,
  type VideoFrameSourceLike,
} from './alpha-compositor';
import type { LocalClipRecorderHandle, createLocalClipRecorder } from './gaze-refiner';
import {
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
  type PreviewCropMode,
  type PreviewMatteTuning,
} from './matte-kernel';
import type {
  SampleStreamController,
  SampleStreamControllerOptions,
} from './sample-stream';

export interface DoubleHeightCanvasSource extends VideoFrameSourceLike {
  readonly canvas: HTMLCanvasElement;
}

function getReducedMotionMediaQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)');
  } catch {
    return null;
  }
}

/**
 * Generates a real double-height RGB+Alpha canvas frame matching Sign-Speak's slg.3
 * transparent layout (top = signer RGB, bottom = clean bottom-anchored grayscale alpha matte)
 * so WebGL2 AlphaCompositor runs genuinely even when no Sign-Speak API key is active yet.
 */
export class SyntheticDoubleHeightPreviewSource {
  private readonly width = 480;
  private readonly avatarHeight = 360;
  private readonly stackedHeight = 720;

  private stackedCanvas: HTMLCanvasElement | null = null;
  private stackedCtx: CanvasRenderingContext2D | null = null;
  private matteCanvas: HTMLCanvasElement | null = null;
  private dynamicMatteImageData: ImageData | null = null;
  private fallbackTopCanvas: HTMLCanvasElement | null = null;
  private previewVideo: HTMLVideoElement | null = null;
  private sampleUrl: string | null = null;
  private cropMode: PreviewCropMode = 'center';
  private matteTuning: PreviewMatteTuning = {};
  private rafId: number | null = null;
  private running = false;
  private pausedByVisibility = false;
  private pausedByReducedMotion = false;
  private reducedMotionMql: MediaQueryList | null = null;
  private lastDrawMs = 0;
  private onFrame: ((source: VideoFrameSourceLike, nowMs: number) => void) | null = null;

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    this.pausedByVisibility = document.visibilityState === 'hidden';
  };

  private cancelRaf(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public isRafActive(): boolean {
    return this.rafId !== null;
  }

  private readonly handleReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.pausedByReducedMotion = Boolean(event.matches);
    if (this.pausedByReducedMotion) {
      this.cancelRaf();
      this.previewVideo?.pause();
    } else if (this.running && this.onFrame && this.sampleUrl) {
      if (this.previewVideo) {
        void this.previewVideo.play().catch(() => {});
      }
      this.scheduleLoop();
    }
  };

  private ensureCanvases(): boolean {
    if (typeof document === 'undefined') return false;
    if (!this.stackedCanvas) {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.stackedHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return false;
      this.stackedCanvas = canvas;
      this.stackedCtx = ctx;
      Object.defineProperties(canvas, {
        videoWidth: { get: () => this.width, configurable: true },
        videoHeight: { get: () => this.stackedHeight, configurable: true },
        readyState: { get: () => 4, configurable: true },
      });
    }

    if (!this.matteCanvas) {
      const matte = document.createElement('canvas');
      matte.width = this.width;
      matte.height = this.avatarHeight;
      const mctx = matte.getContext('2d');
      if (mctx) {
        const img = mctx.createImageData(this.width, this.avatarHeight);
        const data = img.data;
        for (let y = 0; y < this.avatarHeight; y++) {
          for (let x = 0; x < this.width; x++) {
            const alpha = computeBottomAnchoredPortraitAlpha(
              x,
              y,
              this.width,
              this.avatarHeight,
            );
            const byte = Math.round(clamp01(alpha) * 255);
            const idx = (y * this.width + x) * 4;
            data[idx] = byte;
            data[idx + 1] = byte;
            data[idx + 2] = byte;
            data[idx + 3] = 255;
          }
        }
        mctx.putImageData(img, 0, 0);
        this.matteCanvas = matte;
      }
    }

    if (!this.fallbackTopCanvas) {
      const synthetic = generateSyntheticDoubleHeightFrame({
        width: this.width,
        avatarHeight: this.avatarHeight,
      });
      const top = document.createElement('canvas');
      top.width = this.width;
      top.height = this.avatarHeight;
      const tctx = top.getContext('2d');
      if (tctx) {
        const topImg = tctx.createImageData(this.width, this.avatarHeight);
        topImg.data.set(synthetic.rgba.subarray(0, this.width * this.avatarHeight * 4));
        tctx.putImageData(topImg, 0, 0);
        this.fallbackTopCanvas = top;
      }
    }

    return true;
  }

  public configure(sampleUrl?: string | null, cropMode: PreviewCropMode = 'center'): void {
    const normalizedUrl = sampleUrl ?? null;
    const urlChanged = normalizedUrl !== this.sampleUrl;
    const cropChanged = cropMode !== this.cropMode;
    this.cropMode = cropMode;

    if (urlChanged) {
      this.sampleUrl = normalizedUrl;

      if (this.previewVideo) {
        this.previewVideo.pause();
        this.previewVideo.src = '';
        this.previewVideo = null;
      }

      if (!normalizedUrl) {
        this.cancelRaf();
      } else if (typeof document !== 'undefined') {
        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.muted = true;
        video.playsInline = true;
        video.loop = true;
        video.preload = 'auto';
        video.src = normalizedUrl;
        this.previewVideo = video;
        if (this.running && !this.pausedByReducedMotion) {
          void video.play().catch(() => {});
          this.scheduleLoop();
        }
      }
    }

    if ((urlChanged || cropChanged) && this.running && this.onFrame && this.sampleUrl) {
      this.renderOnce(this.onFrame);
    }
  }

  public setMatteTuning(tuning: PreviewMatteTuning): void {
    const next: PreviewMatteTuning = {
      ...(typeof tuning.alphaLow === 'number' && Number.isFinite(tuning.alphaLow)
        ? { alphaLow: tuning.alphaLow }
        : {}),
      ...(typeof tuning.alphaHigh === 'number' && Number.isFinite(tuning.alphaHigh)
        ? { alphaHigh: tuning.alphaHigh }
        : {}),
      ...(typeof tuning.despillStrength === 'number' && Number.isFinite(tuning.despillStrength)
        ? { despillStrength: tuning.despillStrength }
        : {}),
    };
    const changed =
      next.alphaLow !== this.matteTuning.alphaLow ||
      next.alphaHigh !== this.matteTuning.alphaHigh ||
      next.despillStrength !== this.matteTuning.despillStrength;
    this.matteTuning = next;
    if (changed && this.running && this.onFrame) {
      this.renderOnce(this.onFrame);
    }
  }

  public getSampleUrl(): string | null {
    return this.sampleUrl;
  }

  public getMatteTuning(): PreviewMatteTuning {
    return { ...this.matteTuning };
  }

  public renderOnce(callback: (source: VideoFrameSourceLike, nowMs: number) => void): void {
    if (!this.ensureCanvases() || !this.stackedCtx || !this.stackedCanvas) return;
    this.composeStackedFrame();
    callback(
      this.stackedCanvas as unknown as DoubleHeightCanvasSource,
      typeof performance !== 'undefined' ? performance.now() : Date.now(),
    );
  }

  private writeDarkCurtainMatte(contentLeft: number, contentRight: number): boolean {
    const ctx = this.stackedCtx;
    if (
      !ctx ||
      typeof ctx.getImageData !== 'function' ||
      typeof ctx.putImageData !== 'function' ||
      typeof ctx.createImageData !== 'function'
    ) {
      return false;
    }

    try {
      const topData = ctx.getImageData(0, 0, this.width, this.avatarHeight).data;
      if (
        !this.dynamicMatteImageData ||
        this.dynamicMatteImageData.width !== this.width ||
        this.dynamicMatteImageData.height !== this.avatarHeight
      ) {
        this.dynamicMatteImageData = ctx.createImageData(this.width, this.avatarHeight);
      }
      const out = this.dynamicMatteImageData.data;

      for (let y = 0; y < this.avatarHeight; y++) {
        for (let x = 0; x < this.width; x++) {
          const idx = (y * this.width + x) * 4;
          const alpha = computeDarkCurtainMatteAlpha(
            topData[idx] ?? 0,
            topData[idx + 1] ?? 0,
            topData[idx + 2] ?? 0,
            x,
            y,
            contentLeft,
            contentRight,
            this.matteTuning,
          );
          const byte = Math.round(alpha * 255);
          out[idx] = byte;
          out[idx + 1] = byte;
          out[idx + 2] = byte;
          out[idx + 3] = 255;
        }
      }

      ctx.putImageData(this.dynamicMatteImageData, 0, this.avatarHeight);
      return true;
    } catch {
      return false;
    }
  }

  private composeStackedFrame(): void {
    if (!this.stackedCtx) return;
    const ctx = this.stackedCtx;
    ctx.clearRect(0, 0, this.width, this.stackedHeight);

    const vid = this.previewVideo;
    let wroteDynamicMatte = false;

    if (vid && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
      const crop = computePreviewSourceCrop(
        vid.videoWidth,
        vid.videoHeight,
        this.width,
        this.avatarHeight,
        this.cropMode,
      );

      if (this.cropMode === 'noaa') {
        // Fill side margins with dark curtain neutral so chroma/luma key isolates signer cleanly
        ctx.fillStyle = '#101222';
        ctx.fillRect(0, 0, this.width, this.avatarHeight);
      }

      ctx.drawImage(
        vid,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        crop.dx,
        crop.dy,
        crop.dw,
        crop.dh,
      );

      if (this.cropMode === 'noaa') {
        wroteDynamicMatte = this.writeDarkCurtainMatte(crop.dx, crop.dx + crop.dw);
      }
    } else if (this.fallbackTopCanvas) {
      ctx.drawImage(this.fallbackTopCanvas, 0, 0, this.width, this.avatarHeight);
    }

    if (!wroteDynamicMatte && this.matteCanvas) {
      ctx.drawImage(this.matteCanvas, 0, this.avatarHeight, this.width, this.avatarHeight);
    }
  }

  private scheduleLoop(): void {
    if (!this.running || this.pausedByReducedMotion || !this.sampleUrl || this.rafId !== null) return;
    if (typeof requestAnimationFrame !== 'function') return;

    const tick = (nowMs: number) => {
      this.rafId = null;
      if (!this.running || this.pausedByReducedMotion || !this.sampleUrl) return;
      if (!this.pausedByVisibility && nowMs - this.lastDrawMs >= 33) {
        this.lastDrawMs = nowMs;
        if (this.stackedCanvas && this.onFrame) {
          this.composeStackedFrame();
          this.onFrame(this.stackedCanvas as unknown as DoubleHeightCanvasSource, nowMs);
        }
      }
      if (
        this.running &&
        !this.pausedByReducedMotion &&
        this.sampleUrl &&
        typeof requestAnimationFrame === 'function'
      ) {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public start(onFrame: (source: VideoFrameSourceLike, nowMs: number) => void): void {
    if (!this.ensureCanvases()) return;
    this.stop();
    this.onFrame = onFrame;
    this.running = true;
    this.pausedByVisibility =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    this.reducedMotionMql = getReducedMotionMediaQuery();
    this.pausedByReducedMotion = Boolean(this.reducedMotionMql?.matches);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.reducedMotionMql?.addEventListener?.('change', this.handleReducedMotionChange);

    if (this.previewVideo) {
      if (this.pausedByReducedMotion) {
        this.previewVideo.pause();
      } else {
        void this.previewVideo.play().catch(() => {});
      }
    }

    // Render frame 0 immediately so the stage NEVER shows a dark empty frame
    this.renderOnce(onFrame);

    // Pause rAF loop strictly when prefers-reduced-motion: reduce is active or exhibit has no sample clip
    if (!this.pausedByReducedMotion && this.sampleUrl) {
      this.scheduleLoop();
    }
  }

  public stop(): void {
    this.running = false;
    this.onFrame = null;
    this.cancelRaf();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.reducedMotionMql?.removeEventListener?.('change', this.handleReducedMotionChange);
    this.reducedMotionMql = null;
    if (this.previewVideo) {
      this.previewVideo.pause();
    }
  }

  public dispose(): void {
    this.stop();
    if (this.previewVideo) {
      this.previewVideo.src = '';
      this.previewVideo = null;
    }
    this.stackedCanvas = null;
    this.stackedCtx = null;
    this.matteCanvas = null;
    this.dynamicMatteImageData = null;
    this.fallbackTopCanvas = null;
    this.sampleUrl = null;
  }
}

export interface LocalPreviewFallbackParams {
  readonly opts: StartSessionOptions;
  readonly hasActiveMic: boolean;
  readonly resolvedTier: UiCompositorTier;
  readonly createSampleStreamController: (
    opts: SampleStreamControllerOptions,
  ) => SampleStreamController;
  readonly createClipRecorder: typeof createLocalClipRecorder;
  readonly onState: (patch: Partial<EngineSessionSnapshot>) => void;
  readonly signal?: AbortSignal;
}

export interface LocalPreviewFallbackResources {
  readonly sampleStreamController: SampleStreamController | null;
  readonly activeClipSourceStream: MediaStream | null;
  readonly clipRecorder: LocalClipRecorderHandle | null;
  readonly timerId: ReturnType<typeof setInterval> | undefined;
  readonly aborted?: boolean;
}

/**
 * Starts honest Local WebGL2 Preview fallback when no Sign-Speak key or Worker API is active,
 * optionally wiring bundled SampleStreamController + LocalClipRecorder in Bidirectional mode.
 */
export async function startLocalPreviewFallback(
  params: LocalPreviewFallbackParams,
): Promise<LocalPreviewFallbackResources> {
  const {
    opts,
    hasActiveMic,
    resolvedTier,
    createSampleStreamController,
    createClipRecorder,
    onState,
    signal,
  } = params;

  if (signal?.aborted) {
    return {
      sampleStreamController: null,
      activeClipSourceStream: null,
      clipRecorder: null,
      timerId: undefined,
      aborted: true,
    };
  }

  const slrRequested = opts.modalities.includes('slr');
  let sampleStreamController: SampleStreamController | null = null;
  let activeClipSourceStream: MediaStream | null = null;
  let clipRecorder: LocalClipRecorderHandle | null = null;

  if (
    slrRequested &&
    opts.videoSource === 'sample' &&
    opts.sampleVideoUrl &&
    typeof document !== 'undefined'
  ) {
    try {
      const ctrl = createSampleStreamController({});
      const handle = await ctrl.prepare(opts.sampleVideoUrl);
      if (signal?.aborted) {
        await ctrl.dispose();
        return {
          sampleStreamController: null,
          activeClipSourceStream: null,
          clipRecorder: null,
          timerId: undefined,
          aborted: true,
        };
      }
      sampleStreamController = ctrl;
      activeClipSourceStream = handle.stream;
      try {
        clipRecorder = createClipRecorder(handle.stream, { maxDurationSec: 60 });
      } catch {
        // Headless/restricted MediaRecorder optional in local preview
      }
    } catch {
      // Keep preview running cleanly even if captureStream is unavailable
    }
  }

  if (signal?.aborted) {
    clipRecorder?.cancel();
    await sampleStreamController?.dispose();
    return {
      sampleStreamController: null,
      activeClipSourceStream: null,
      clipRecorder: null,
      timerId: undefined,
      aborted: true,
    };
  }

  onState({
    phase: 'active',
    sessionOrigin: 'local_preview',
    queuePosition: null,
    sadState:
      slrRequested && (opts.videoSource === 'sample' || Boolean(opts.webcamStream))
        ? 'signing'
        : 'idle',
    slgState: 'signing',
    asrMuted: !hasActiveMic,
    compositorTier: resolvedTier,
    statusMessage: 'Local WebGL2 Preview (No Sign-Speak API key active)',
    errorMessage: null,
    allowByokRecovery: false,
  });

  const startedAt = Date.now();
  const timerId = setInterval(() => {
    if (signal?.aborted) {
      clearInterval(timerId);
      return;
    }
    onState({
      liveInputSeconds: Math.round(((Date.now() - startedAt) / 1000) * 10) / 10,
    });
  }, 1000);

  return {
    sampleStreamController,
    activeClipSourceStream,
    clipRecorder,
    timerId,
  };
}
