import {
  ACCOUNT_LIMITS,
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
} from '@sightline/shared/constants';
import { evaluateSafetyGuardrail } from '@sightline/shared/safety-guardrail';
import type {
  AttachAvatarOptions,
  CompositorTier as UiCompositorTier,
  EngineSessionSnapshot,
  FeedbackSendResult,
  GazeRefineResult,
  SightlineEngineAdapter,
  StartSessionOptions,
  TranscriptSegment as UiTranscriptSegment,
  TranslateTextResult,
  UsageSummary,
} from '../state/types';
import {
  AlphaCompositor,
  DEFAULT_MATTE_STAGE_BG_HEX,
  clamp01,
  generateSyntheticDoubleHeightFrame,
  normalizeStageBgHex,
  smoothstep,
  type CompositorCanvasLike,
  type VideoFrameSourceLike,
} from './alpha-compositor';
import { exportTimedVoiceoverMp3 } from './bundle-exporter';
import {
  GazeRefiner,
  createLocalClipRecorder,
  type LocalClipRecorderHandle,
} from './gaze-refiner';
import {
  KaraokeTtsPlayer,
  buildKaraokeTimeline,
  requestSpeechMp3,
} from './karaoke-tts';
import {
  SampleStreamController,
  type SampleStreamControllerOptions,
} from './sample-stream';
import { SessionFsmController } from './session-fsm';
import type {
  RealtimeSessionResponse,
  SessionFsmState,
  SlgRenderDoneEvent,
  StageSurfaceHex,
  TranscriptSegment as EngineTranscriptSegment,
} from './types';
import { WhipClient, WhipError, type WhipClientOptions } from './whip-client';

export interface SightlineExtendedEngineAdapter extends SightlineEngineAdapter {
  startManualSigning: () => Promise<void>;
  stopManualSigning: () => Promise<void>;
  replaceVideoTrack: (track: MediaStreamTrack | null) => Promise<void>;
  attachAudioTrack: (track: MediaStreamTrack | null) => Promise<void>;
  subscribeSlgRenderDone: (listener: (ev: SlgRenderDoneEvent) => void) => () => void;
}

export interface LiveAdapterOptions {
  readonly apiBaseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly disconnectGraceMs?: number;
  readonly createWhipClient?: (opts: WhipClientOptions) => WhipClient;
  readonly createSampleStreamController?: (
    opts: SampleStreamControllerOptions,
  ) => SampleStreamController;
  readonly createClipRecorder?: typeof createLocalClipRecorder;
}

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

/**
 * Computes a clean, aspect-preserving, bottom-anchored crop for local preview clips.
 * For NOAA (640x480), the signer spans x in [0.165..0.575]*vw while burned-in broadcast
 * graphics/text start at >=0.60*vw, so a 0.42*vw-wide crop anchored at x=0.145*vw
 * centers the full signer with zero text/graphic bleed and zero letterbox bars.
 */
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
    const sw = Math.min(safeVw, Math.max(1, Math.round(safeVw * 0.42)));
    const sx = Math.max(0, Math.min(safeVw - sw, Math.round(safeVw * 0.145)));
    const sy = Math.max(0, Math.round(safeVh * 0.24));
    const sh = Math.max(1, Math.min(safeVh - sy, Math.round(safeVh * 0.635)));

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

/**
 * Clean bottom-anchored dark-curtain chroma/luma key matte for NOAA studio preview frames.
 * Keys out dark pleated navy backdrop while preserving warm skin tones, neutral sweater,
 * hair, and bottom-anchored torso continuity (zero cheap circular vignette).
 */
export function computeDarkCurtainMatteAlpha(
  r: number,
  g: number,
  b: number,
  x: number,
  y: number,
  contentLeft: number,
  contentRight: number,
): number {
  if (x < contentLeft || x > contentRight) {
    return 0;
  }

  const leftFeather = smoothstep(0, 14, x - contentLeft);
  const rightFeather = smoothstep(0, 14, contentRight - x);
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

  const lumaFg = smoothstep(0.16, 0.27, luma);
  const warmFg = smoothstep(0.025, 0.095, warmth) * smoothstep(0.08, 0.18, rn);
  const curtainSuppress =
    1 - smoothstep(0.02, 0.07, blueExcess) * (1 - smoothstep(0.18, 0.3, luma));

  return clamp01(Math.max(lumaFg, warmFg) * curtainSuppress * edgeMask);
}

/**
 * Clean bottom-anchored rounded-top portrait matte (anchored flush to stage floor,
 * zero mid-air circular radial-gradient porthole).
 */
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

  if (x < left - 2 || x > right + 2 || y < top - 2) {
    return 0;
  }

  let signedDist = Math.min(x - left, right - x, y - top);

  // Smooth rounded top-left and top-right corners; bottom remains flush at full opacity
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

export function deriveClipFilename(blob: Blob, sourceUrl?: string): string {
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('webm')) return 'sightline-clip.webm';
  if (mime.includes('mp4') || mime.includes('quicktime')) return 'sightline-clip.mp4';
  if (sourceUrl?.toLowerCase().endsWith('.mp4')) return 'sightline-clip.mp4';
  return 'sightline-clip.webm';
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

function resolveDefaultApiBaseUrl(): string {
  try {
    const envBase = (import.meta as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE;
    if (typeof envBase === 'string' && envBase.trim().length > 0) {
      return envBase.trim().replace(/\/+$/, '');
    }
  } catch {
    // Non-Vite test runtime
  }
  return '';
}

export function normalizeStageBg(hex: string): StageSurfaceHex {
  return normalizeStageBgHex(hex, DEFAULT_MATTE_STAGE_BG_HEX);
}

function buildAuthHeaders(byokKey?: string | null): Record<string, string> {
  const trimmed = byokKey?.trim();
  if (trimmed && BYOK_KEY_REGEX.test(trimmed)) {
    return { [BYOK_HEADER_NAME]: trimmed };
  }
  return {};
}

function mapEngineSegmentToUi(seg: EngineTranscriptSegment): UiTranscriptSegment {
  return {
    id: seg.id,
    text: seg.text,
    state: seg.status,
    source: seg.source === 'slr' ? 'slr_realtime' : 'asr_realtime',
    feedbackEligible: seg.source === 'slr' && seg.feedbackEligible,
    startSec: seg.start,
    endSec: seg.end,
  };
}

function mapFsmStateToSnapshot(fsmState: SessionFsmState): Partial<EngineSessionSnapshot> {
  const mergedSegments: UiTranscriptSegment[] = [
    ...fsmState.slrSegments.map(mapEngineSegmentToUi),
    ...fsmState.asrSegments.map(mapEngineSegmentToUi),
  ];

  const fatalError = fsmState.lastError?.fatal ? fsmState.lastError : null;
  const allowByok = Boolean(
    fatalError &&
      (fatalError.code === 'quota_exceeded' ||
        fatalError.code === 'insufficient_credits' ||
        fatalError.code === 'demo_budget_exhausted'),
  );

  const patch: Partial<EngineSessionSnapshot> = {
    phase: fatalError ? 'error' : fsmState.phase,
    queuePosition: fsmState.queuePosition,
    sadState: fsmState.sadState,
    slgState: fsmState.slgState === 'signing' ? 'signing' : 'idle',
    asrMuted: fsmState.asrMuted,
    liveInputSeconds: Math.round(fsmState.usageInputSeconds * 10) / 10,
    errorMessage: fatalError ? fatalError.message : null,
    allowByokRecovery: allowByok,
  };

  if (mergedSegments.length > 0) {
    patch.segments = mergedSegments;
  }

  return patch;
}

interface DoubleHeightCanvasSource extends VideoFrameSourceLike {
  readonly canvas: HTMLCanvasElement;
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
  private cropMode: 'noaa' | 'center' = 'center';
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

  private readonly handleReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.pausedByReducedMotion = Boolean(event.matches);
    if (this.pausedByReducedMotion) {
      if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.previewVideo?.pause();
    } else if (this.running && this.onFrame) {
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

  public configure(sampleUrl?: string, cropMode: 'noaa' | 'center' = 'center'): void {
    this.cropMode = cropMode;
    if (sampleUrl === this.sampleUrl) return;
    this.sampleUrl = sampleUrl ?? null;

    if (this.previewVideo) {
      this.previewVideo.pause();
      this.previewVideo.src = '';
      this.previewVideo = null;
    }

    if (sampleUrl && typeof document !== 'undefined') {
      const video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      video.preload = 'auto';
      video.src = sampleUrl;
      this.previewVideo = video;
      if (this.running && !this.pausedByReducedMotion) {
        void video.play().catch(() => {});
      }
    }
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
    if (!this.running || this.pausedByReducedMotion || this.rafId !== null) return;
    if (typeof requestAnimationFrame !== 'function') return;

    const tick = (nowMs: number) => {
      this.rafId = null;
      if (!this.running || this.pausedByReducedMotion) return;
      if (!this.pausedByVisibility && nowMs - this.lastDrawMs >= 33) {
        this.lastDrawMs = nowMs;
        if (this.stackedCanvas && this.onFrame) {
          this.composeStackedFrame();
          this.onFrame(this.stackedCanvas as unknown as DoubleHeightCanvasSource, nowMs);
        }
      }
      if (this.running && !this.pausedByReducedMotion && typeof requestAnimationFrame === 'function') {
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

    // Pause rAF loop strictly when prefers-reduced-motion: reduce is active
    if (!this.pausedByReducedMotion) {
      this.scheduleLoop();
    }
  }

  public stop(): void {
    this.running = false;
    this.onFrame = null;
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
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

export function createSightlineLiveAdapter(
  options: LiveAdapterOptions = {},
): SightlineExtendedEngineAdapter {
  const apiBaseUrl = (options.apiBaseUrl ?? resolveDefaultApiBaseUrl()).replace(/\/+$/, '');
  const fetchFn: typeof fetch = options.fetchFn ?? ((input, init) => fetch(input, init));
  const disconnectGraceMs = options.disconnectGraceMs ?? 5000;
  const createWhipClient =
    options.createWhipClient ?? ((opts: WhipClientOptions) => new WhipClient(opts));
  const createSampleStreamController =
    options.createSampleStreamController ??
    ((opts: SampleStreamControllerOptions) => new SampleStreamController(opts));
  const createClipRecorder = options.createClipRecorder ?? createLocalClipRecorder;

  let activeByokKey: string | null = null;
  let serverKeyConfigured: boolean | null = null;
  let whipClient: WhipClient | null = null;
  let fsmController: SessionFsmController | null = null;
  let fsmUnsubscribe: (() => void) | null = null;
  let sampleStreamController: SampleStreamController | null = null;
  let clipRecorder: LocalClipRecorderHandle | null = null;
  let activeClipSourceStream: MediaStream | null = null;
  let lastRecordedClipBlob: Blob | null = null;
  let activeGazeRefiner: GazeRefiner | null = null;
  let currentSampleVideoUrl: string | null = null;
  let hasActiveMic = false;
  let sessionHasSlr = false;
  let disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;

  let compositor: AlphaCompositor | null = null;
  let compositorCanvasEl: HTMLCanvasElement | null = null;
  let avatarVideoEl: HTMLVideoElement | null = null;
  let remoteAvatarStream: MediaStream | null = null;
  let currentStageBg: StageSurfaceHex = DEFAULT_MATTE_STAGE_BG_HEX;
  let currentHighContrastBacking = false;
  let currentSessionOrigin: 'idle' | 'live_api' | 'local_preview' = 'idle';
  let currentCallbacks: {
    onState: (patch: Partial<EngineSessionSnapshot>) => void;
    onAvatarStream?: (stream: MediaStream) => void;
  } | null = null;

  const syntheticPreview = new SyntheticDoubleHeightPreviewSource();
  const slgRenderDoneListeners = new Set<(ev: SlgRenderDoneEvent) => void>();
  let localPreviewTimerId: ReturnType<typeof setInterval> | null = null;
  let karaokePlayer: KaraokeTtsPlayer | null = null;
  let karaokeFallbackTimerId: ReturnType<typeof setInterval> | null = null;

  const stopLocalPreviewTimer = (): void => {
    if (localPreviewTimerId !== null) {
      clearInterval(localPreviewTimerId);
      localPreviewTimerId = null;
    }
  };

  const stopKaraokePlayback = (): void => {
    if (karaokeFallbackTimerId !== null) {
      clearInterval(karaokeFallbackTimerId);
      karaokeFallbackTimerId = null;
    }
    if (karaokePlayer) {
      karaokePlayer.stop();
      karaokePlayer = null;
    }
  };

  const clearDisconnectGraceTimer = (): void => {
    if (disconnectGraceTimer !== null) {
      clearTimeout(disconnectGraceTimer);
      disconnectGraceTimer = null;
    }
  };

  const syncCompositorPipeline = (): void => {
    if (!compositor || !compositorCanvasEl) return;
    compositor.setStageBg(currentStageBg);
    compositor.setHighContrastBacking(currentHighContrastBacking);

    // Keep rendering through AlphaCompositor even when high-contrast solid backing is enabled
    // so only the top RGB half composited on #272729/#000000 is ever drawn (never raw bottom matte).
    if (currentSessionOrigin === 'live_api' && remoteAvatarStream && avatarVideoEl) {
      if (avatarVideoEl.srcObject !== remoteAvatarStream) {
        avatarVideoEl.srcObject = remoteAvatarStream;
      }
      void avatarVideoEl.play().catch(() => {});

      if (avatarVideoEl.readyState >= 2 && avatarVideoEl.videoWidth > 0) {
        syntheticPreview.stop();
        compositor.start(avatarVideoEl);
      } else {
        // Keep real WebGL2 double-height synthetic frame visible until first remote WebRTC video frame decodes
        syntheticPreview.start((source, nowMs) => {
          compositor?.renderFrame(source, nowMs);
        });
        const onFirstRemoteFrame = () => {
          if (currentSessionOrigin === 'live_api' && avatarVideoEl && compositor) {
            syntheticPreview.stop();
            compositor.start(avatarVideoEl);
          }
        };
        avatarVideoEl.addEventListener('loadeddata', onFirstRemoteFrame, { once: true });
      }
      return;
    }

    if (currentSessionOrigin === 'local_preview') {
      compositor.stop();
      syntheticPreview.start((source, nowMs) => {
        compositor?.renderFrame(source, nowMs);
      });
      return;
    }

    syntheticPreview.stop();
    compositor.stop();
  };

  const ensureCompositorOnCanvas = (canvasEl: HTMLCanvasElement | null): void => {
    if (!canvasEl) {
      syntheticPreview.stop();
      if (compositor) {
        compositor.dispose();
        compositor = null;
      }
      compositorCanvasEl = null;
      return;
    }

    if (compositorCanvasEl !== canvasEl) {
      syntheticPreview.stop();
      if (compositor) {
        compositor.dispose();
        compositor = null;
      }
      compositorCanvasEl = canvasEl;
      compositor = new AlphaCompositor(canvasEl as unknown as CompositorCanvasLike, {
        stageBg: currentStageBg,
        highContrastBacking: currentHighContrastBacking,
        onTierChange: (tier) => {
          currentCallbacks?.onState({ compositorTier: tier as UiCompositorTier });
        },
      });
    }

    syncCompositorPipeline();
  };

  const cleanupSessionResources = async (): Promise<void> => {
    clearDisconnectGraceTimer();
    stopLocalPreviewTimer();
    syntheticPreview.stop();

    if (clipRecorder) {
      try {
        const blob = await clipRecorder.stop();
        if (blob.size > 0) {
          lastRecordedClipBlob = blob;
        }
      } catch {
        clipRecorder.cancel();
      }
      clipRecorder = null;
    }
    activeClipSourceStream = null;
    hasActiveMic = false;
    sessionHasSlr = false;

    if (fsmUnsubscribe) {
      fsmUnsubscribe();
      fsmUnsubscribe = null;
    }
    fsmController = null;

    if (whipClient) {
      const client = whipClient;
      whipClient = null;
      await client.hangup('user');
    }

    if (sampleStreamController) {
      const ctrl = sampleStreamController;
      sampleStreamController = null;
      await ctrl.dispose();
    }

    if (remoteAvatarStream) {
      remoteAvatarStream = null;
    }
    if (avatarVideoEl) {
      avatarVideoEl.srcObject = null;
    }
    compositor?.stop();
    currentSessionOrigin = 'idle';
  };

  const requestRealtimeSessionToken = async (
    opts: StartSessionOptions,
  ): Promise<
    | { ok: true; data: RealtimeSessionResponse }
    | { ok: false; kind: 'budget_or_policy'; status: number; message: string; allowByok: boolean }
    | { ok: false; kind: 'offline_or_unconfigured'; reason: string }
  > => {
    try {
      const response = await fetchFn(`${apiBaseUrl}/api/realtime/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildAuthHeaders(opts.byokKey),
        },
        body: JSON.stringify({
          modalities: opts.modalities,
          avatar: opts.avatar,
          slgBackground: opts.slgBackground,
          ...(opts.slgBackground === 'solid' && opts.stageBgHex
            ? { slgBackgroundColor: normalizeStageBg(opts.stageBgHex) }
            : {}),
          eagerness: 'balanced',
          sadEnabled: opts.modalities.includes('slr'),
          asrHint: opts.asrHint.slice(0, DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS),
        }),
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        return {
          ok: false,
          kind: 'offline_or_unconfigured',
          reason: `Worker API not running on ${apiBaseUrl || 'local origin'} (HTTP ${response.status}).`,
        };
      }

      const payload = (await response.json().catch(() => ({}))) as {
        clientSecret?: string;
        error?: { code?: string; message?: string; allowByok?: boolean };
        message?: string;
      };

      if (response.status === 402 || response.status === 429) {
        return {
          ok: false,
          kind: 'budget_or_policy',
          status: response.status,
          message:
            payload.error?.message ??
            payload.message ??
            'Shared demo credits reached the limit. Add a session BYOK key or continue in local preview.',
          allowByok: payload.error?.allowByok ?? true,
        };
      }

      if (response.status === 400) {
        return {
          ok: false,
          kind: 'budget_or_policy',
          status: 400,
          message:
            payload.error?.message ??
            'Session request rejected by Sign-Speak policy validation.',
          allowByok: payload.error?.code === 'invalid_byok_key',
        };
      }

      if (
        response.status === 503 &&
        (payload.error?.code === 'missing_api_key' ||
          payload.error?.code === 'server_not_configured')
      ) {
        return {
          ok: false,
          kind: 'offline_or_unconfigured',
          reason: 'No Sign-Speak API key is active on the Worker or BYOK session.',
        };
      }

      if (!response.ok || !payload.clientSecret) {
        return {
          ok: false,
          kind: 'offline_or_unconfigured',
          reason: payload.error?.message ?? `Worker API returned HTTP ${response.status}.`,
        };
      }

      return { ok: true, data: payload as unknown as RealtimeSessionResponse };
    } catch {
      return {
        ok: false,
        kind: 'offline_or_unconfigured',
        reason: 'Worker API unreachable; running local WebGL2 alpha preview.',
      };
    }
  };

  return {
    async startRealtimeSession(opts, callbacks) {
      await cleanupSessionResources();
      activeByokKey = opts.byokKey ?? null;
      currentCallbacks = callbacks;
      currentStageBg = normalizeStageBg(opts.stageBgHex ?? currentStageBg);
      currentHighContrastBacking = opts.slgBackground === 'solid';
      currentSampleVideoUrl = opts.sampleVideoUrl ?? null;
      hasActiveMic = Boolean(
        opts.audioTrack ||
          (opts.videoSource === 'webcam' &&
            opts.webcamStream?.getAudioTracks().some((t) => t.readyState !== 'ended')),
      );
      syntheticPreview.configure(opts.sampleVideoUrl, opts.sampleVideoCrop ?? 'center');

      callbacks.onState({
        phase: 'minting',
        sessionOrigin: 'idle',
        errorMessage: null,
        allowByokRecovery: false,
        statusMessage: 'Requesting Sign-Speak realtime token...',
      });

      const hasValidByok = Boolean(opts.byokKey && BYOK_KEY_REGEX.test(opts.byokKey.trim()));
      if (!hasValidByok && serverKeyConfigured === null) {
        await this.fetchUsageSummary(null);
      }
      const hasUsableKey = hasValidByok || serverKeyConfigured === true;

      const sessionResult = hasUsableKey
        ? await requestRealtimeSessionToken(opts)
        : ({
            ok: false,
            kind: 'offline_or_unconfigured',
            reason: 'No Sign-Speak API key configured on Worker or BYOK session.',
          } as const);

      if (!sessionResult.ok && sessionResult.kind === 'budget_or_policy') {
        callbacks.onState({
          phase: 'error',
          sessionOrigin: 'idle',
          errorMessage: sessionResult.message,
          allowByokRecovery: sessionResult.allowByok,
          statusMessage: 'Sign-Speak session blocked',
        });
        return;
      }

      // Honest Local WebGL2 Preview fallback when no Sign-Speak key or Worker API is active
      if (!sessionResult.ok) {
        currentSessionOrigin = 'local_preview';
        const slrRequested = opts.modalities.includes('slr');
        sessionHasSlr = slrRequested;

        // Exercise real SampleStreamController only when SLR input is active (Bidirectional mode)
        if (
          slrRequested &&
          opts.videoSource === 'sample' &&
          opts.sampleVideoUrl &&
          typeof document !== 'undefined'
        ) {
          try {
            const ctrl = createSampleStreamController({});
            const handle = await ctrl.prepare(opts.sampleVideoUrl);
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

        const resolvedTier: UiCompositorTier = currentHighContrastBacking
          ? 'solid'
          : (compositor?.getMetrics().tier ?? 'webgl2');

        callbacks.onState({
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
          statusMessage: `Local WebGL2 Preview (No Sign-Speak API key active)`,
          errorMessage: null,
          allowByokRecovery: false,
        });

        syncCompositorPipeline();

        const startedAt = Date.now();
        localPreviewTimerId = setInterval(() => {
          callbacks.onState({
            liveInputSeconds: Math.round(((Date.now() - startedAt) / 1000) * 10) / 10,
          });
        }, 1000);
        return;
      }

      // Real Sign-Speak Live WebRTC Path (WhipClient + SessionFsmController + SampleStream + AlphaCompositor)
      let activeMinted = sessionResult.data;
      currentSessionOrigin = 'live_api';
      sessionHasSlr = activeMinted.lockedConfig.modalities.includes('slr');
      const initialScript = (
        opts as StartSessionOptions & { readonly initialScript?: string }
      ).initialScript?.trim();
      let admittedHandled = false;

      const startRecorderSafe = (stream: MediaStream | null): void => {
        if (!stream || clipRecorder) return;
        try {
          clipRecorder = createClipRecorder(stream, { maxDurationSec: 60 });
        } catch {
          // Optional in-memory Gaze clip capture
        }
      };

      const client = createWhipClient({
        apiBaseUrl,
        fetchFn,
        byokKeyProvider: () => activeByokKey,
        onMessage: (rawJson) => {
          const event = fsmController?.handleRawMessage(rawJson);
          if (!event || !fsmController) return;

          const modalities = activeMinted.lockedConfig.modalities;
          const slrEnabled = modalities.includes('slr');
          const slgEnabled = modalities.length === 0 || modalities.includes('slg');
          const asrEnabled = modalities.includes('asr') || opts.modalities.includes('asr');
          const sadEnabled =
            activeMinted.betaMode?.sad !== undefined
              ? Boolean(activeMinted.betaMode.sad)
              : Boolean(activeMinted.lockedConfig.slr?.sign_activity_detection?.enabled);

          if (event.type === 'session.admitted' && !admittedHandled) {
            admittedHandled = true;

            // P0-2: Mute ASR on admission when no active user microphone is attached
            if (!hasActiveMic && asrEnabled) {
              fsmController.requestAsrMute(true);
            }

            // P0-1: Emit initial SLG render immediately upon admission if provided
            if (initialScript && slgEnabled) {
              fsmController.requestSlgRender(initialScript);
            }

            // P0-1: Only play SampleStreamController and emit slr.start when SLR is enabled
            // (Explore mode mints SLG-only ['slg'] and never triggers background sample SLR).
            if (slrEnabled) {
              if (opts.videoSource === 'sample' && sampleStreamController) {
                fsmController.requestSlrStart();
                void sampleStreamController.play().catch(() => {});
                startRecorderSafe(activeClipSourceStream);
              } else if (!sadEnabled) {
                fsmController.requestSlrStart();
              }
            }
          }

          // P0-2 / P1-3: Single-owner auto-pipe of finalized live hearing ASR speech into SLG.3
          // transparent avatar, guarded by Sign-Speak Terms §3.5 safety guardrail.
          if (event.type === 'asr.transcript.done' && slgEnabled) {
            const spokenText = event.text.trim();
            if (spokenText && !evaluateSafetyGuardrail(spokenText).blocked) {
              fsmController.requestSlgRender(spokenText);
            }
          }

          // Sightline v2.0 Guided Tour synchronization hook for slg.render.done events
          if (event.type === 'slg.render.done') {
            const doneEv: SlgRenderDoneEvent = {
              itemId: event.item_id,
              status: event.status,
            };
            try {
              (
                callbacks as {
                  onSlgRenderDone?: (ev: SlgRenderDoneEvent) => void;
                }
              ).onSlgRenderDone?.(doneEv);
            } catch {
              // Isolate callback exceptions from WebRTC data channel dispatch
            }
            for (const listener of slgRenderDoneListeners) {
              try {
                listener(doneEv);
              } catch {
                // Isolate listener exceptions from WebRTC data channel dispatch
              }
            }
          }
        },
        onTrack: (track, streams) => {
          if (track.kind === 'video') {
            const incomingStream = streams[0] ?? new MediaStream([track]);
            remoteAvatarStream = incomingStream;
            callbacks.onAvatarStream?.(incomingStream);
            syncCompositorPipeline();
          }
        },
        onConnectionStateChange: (connectionState) => {
          if (currentSessionOrigin !== 'live_api') return;

          if (connectionState === 'connected') {
            clearDisconnectGraceTimer();
            callbacks.onState({
              statusMessage: 'Sign-Speak IRIS 5 Live',
              errorMessage: null,
            });
            return;
          }

          if (connectionState === 'disconnected') {
            callbacks.onState({
              statusMessage: 'Connection interrupted — attempting WebRTC recovery...',
            });
            if (disconnectGraceTimer === null) {
              disconnectGraceTimer = setTimeout(() => {
                disconnectGraceTimer = null;
                if (currentSessionOrigin !== 'live_api') return;
                void cleanupSessionResources();
                callbacks.onState({
                  phase: 'error',
                  sessionOrigin: 'idle',
                  slgState: 'idle',
                  sadState: 'idle',
                  statusMessage: 'WebRTC connection dropped.',
                  errorMessage:
                    'WebRTC media connection dropped. Reconnect or continue with IRIS 5 Gaze refinement.',
                  allowByokRecovery: false,
                });
              }, disconnectGraceMs);
            }
            return;
          }

          if (connectionState === 'failed') {
            clearDisconnectGraceTimer();
            void cleanupSessionResources();
            callbacks.onState({
              phase: 'error',
              sessionOrigin: 'idle',
              slgState: 'idle',
              sadState: 'idle',
              statusMessage: 'WebRTC connection failed.',
              errorMessage:
                'Direct WebRTC connection failed (network or firewall blocked media). Retry live session or use IRIS 5 Gaze refinement.',
              allowByokRecovery: false,
            });
          }
        },
        onHangup: (reason) => {
          clearDisconnectGraceTimer();
          if (reason !== 'user') {
            callbacks.onState({
              phase: 'ended',
              sessionOrigin: 'idle',
              slgState: 'idle',
              sadState: 'idle',
              statusMessage:
                reason === 'idle_timeout'
                  ? 'Sign-Speak session ended after 60s idle timeout.'
                  : reason === 'max_duration'
                    ? 'Sign-Speak session reached 120s demo ceiling.'
                    : 'Sign-Speak session ended.',
            });
          }
        },
      });
      whipClient = client;

      const fsm = new SessionFsmController((payload) => {
        try {
          client.sendEvent(payload);
        } catch {
          // Ignore send if channel closed mid-teardown
        }
      });
      fsmController = fsm;
      fsm.markMinting();

      fsmUnsubscribe = fsm.subscribe((nextState) => {
        client.updateUsageTelemetry(nextState.usageInputSeconds, 0);
        const mapped = mapFsmStateToSnapshot(nextState);
        callbacks.onState({
          ...mapped,
          sessionOrigin: 'live_api',
          statusMessage:
            nextState.phase === 'waiting' && nextState.queuePosition !== null
              ? `Sign-Speak Waiting Room (#${nextState.queuePosition})`
              : nextState.phase === 'active' || nextState.phase === 'admitted'
                ? 'Sign-Speak IRIS 5 Live'
                : 'Connecting to Sign-Speak...',
        });
      });

      // Prepare outgoing media tracks only when SLR is enabled in lockedConfig.modalities.
      // Explore mode mints SLG-only (['slg']), keeping video recvonly with zero sample playback.
      let videoTrack: MediaStreamTrack | null = null;
      let micTrack: MediaStreamTrack | null = opts.audioTrack ?? null;

      if (sessionHasSlr) {
        if (opts.videoSource === 'sample' && opts.sampleVideoUrl) {
          const ctrl = createSampleStreamController({
            onEnded: () => {
              if (currentSessionOrigin === 'live_api' && fsmController) {
                fsmController.requestSlrStop();
              }
            },
          });
          const handle = await ctrl.prepare(opts.sampleVideoUrl);
          sampleStreamController = ctrl;
          activeClipSourceStream = handle.stream;
          videoTrack = handle.videoTrack;
          if (!micTrack) {
            micTrack = handle.audioTrack;
          }
        } else if (opts.webcamStream) {
          videoTrack = opts.webcamStream.getVideoTracks()[0] ?? null;
          if (!micTrack) {
            micTrack = opts.webcamStream.getAudioTracks()[0] ?? null;
          }
          activeClipSourceStream = opts.webcamStream;
          startRecorderSafe(opts.webcamStream);
        }
      }

      fsm.markConnecting();
      callbacks.onState({
        phase: 'connecting',
        sessionOrigin: 'live_api',
        compositorTier: currentHighContrastBacking
          ? 'solid'
          : (compositor?.getMetrics().tier ?? 'webgl2'),
        statusMessage: 'Opening direct WebRTC WHIP call to Sign-Speak...',
      });

      try {
        await client.connect(activeMinted, { micTrack, videoTrack });
      } catch (err) {
        // Single 401 client-secret re-mint per Stage 2 §3.2
        if (err instanceof WhipError && err.needsRemint) {
          const retrySession = await requestRealtimeSessionToken(opts);
          if (retrySession.ok) {
            activeMinted = retrySession.data;
            await client.connect(activeMinted, { micTrack, videoTrack });
            syncCompositorPipeline();
            return;
          }
        }
        await cleanupSessionResources();
        const message =
          err instanceof Error ? err.message : 'Unable to connect direct WebRTC call to Sign-Speak.';
        callbacks.onState({
          phase: 'error',
          sessionOrigin: 'idle',
          errorMessage: message,
          allowByokRecovery: err instanceof WhipError && (err.status === 401 || err.status === 402),
        });
        return;
      }

      syncCompositorPipeline();
    },

    async stopRealtimeSession() {
      await cleanupSessionResources();
      stopKaraokePlayback();
    },

    async renderAvatarScript(text: string) {
      if (currentSessionOrigin === 'live_api' && fsmController) {
        fsmController.requestSlgRender(text);
      }
    },

    async cancelAvatarSigning() {
      if (currentSessionOrigin === 'live_api' && fsmController) {
        const st = fsmController.getState();
        if (st.slgState === 'signing' || st.pendingSlgText !== null) {
          fsmController.requestSlgCancel();
        }
      }
    },

    subscribeSlgRenderDone(listener: (ev: SlgRenderDoneEvent) => void): () => void {
      slgRenderDoneListeners.add(listener);
      return () => {
        slgRenderDoneListeners.delete(listener);
      };
    },

    async startManualSigning() {
      if (currentSessionOrigin === 'live_api' && fsmController) {
        fsmController.requestSlrStart();
      } else if (currentSessionOrigin === 'local_preview') {
        currentCallbacks?.onState({ sadState: 'signing' });
      }
    },

    async stopManualSigning() {
      if (currentSessionOrigin === 'live_api' && fsmController) {
        fsmController.requestSlrStop();
      } else if (currentSessionOrigin === 'local_preview') {
        currentCallbacks?.onState({ sadState: 'idle' });
      }
    },

    async replaceVideoTrack(track: MediaStreamTrack | null) {
      if (clipRecorder) {
        const prevRecorder = clipRecorder;
        clipRecorder = null;
        try {
          const harvested = await prevRecorder.stop();
          if (harvested.size > 0) {
            lastRecordedClipBlob = harvested;
          }
        } catch {
          prevRecorder.cancel();
        }
      }

      if (currentSessionOrigin !== 'live_api' || !whipClient) {
        return;
      }

      if (track) {
        if (sampleStreamController) {
          sampleStreamController.pause();
        }
        await whipClient.replaceOutgoingVideoTrack(track);
        if (typeof MediaStream !== 'undefined') {
          try {
            const nextStream = new MediaStream([track]);
            activeClipSourceStream = nextStream;
            clipRecorder = createClipRecorder(nextStream, { maxDurationSec: 60 });
          } catch {
            // Optional in-memory clip capture
          }
        }
        return;
      }

      if (sessionHasSlr && currentSampleVideoUrl) {
        if (sampleStreamController) {
          await sampleStreamController.dispose();
          sampleStreamController = null;
        }
        const ctrl = createSampleStreamController({
          onEnded: () => {
            if (currentSessionOrigin === 'live_api' && fsmController) {
              fsmController.requestSlrStop();
            }
          },
        });
        const handle = await ctrl.prepare(currentSampleVideoUrl);
        sampleStreamController = ctrl;
        activeClipSourceStream = handle.stream;
        await whipClient.replaceOutgoingVideoTrack(handle.videoTrack);
        fsmController?.requestSlrStart();
        void ctrl.play().catch(() => {});
        try {
          clipRecorder = createClipRecorder(handle.stream, { maxDurationSec: 60 });
        } catch {
          // Optional in-memory clip capture
        }
        return;
      }

      activeClipSourceStream = null;
      await whipClient.replaceOutgoingVideoTrack(null);
    },

    async attachAudioTrack(track: MediaStreamTrack | null) {
      hasActiveMic = Boolean(track);
      if (currentSessionOrigin === 'live_api' && whipClient) {
        await whipClient.replaceOutgoingAudioTrack(track);
        fsmController?.requestAsrMute(!track);
      } else if (currentSessionOrigin === 'local_preview') {
        currentCallbacks?.onState({ asrMuted: !track });
      }
    },

    setAsrMuted(muted: boolean) {
      if (currentSessionOrigin === 'live_api' && fsmController) {
        fsmController.requestAsrMute(muted);
      }
    },

    updateAsrHint(_hint: string) {
      // Sent on next session mint (Sign-Speak locks asr.hint in client_secrets session config)
    },

    attachAvatarElements(
      videoEl: HTMLVideoElement | null,
      canvasEl: HTMLCanvasElement | null,
      stageBgHex: string,
      attachOptions?: AttachAvatarOptions,
    ) {
      avatarVideoEl = videoEl;
      currentStageBg = normalizeStageBg(stageBgHex);
      if (attachOptions?.highContrastBacking !== undefined) {
        currentHighContrastBacking = attachOptions.highContrastBacking;
      }
      if (attachOptions?.sampleVideoUrl !== undefined) {
        syntheticPreview.configure(
          attachOptions.sampleVideoUrl,
          attachOptions.sampleVideoCrop ?? 'center',
        );
      }
      ensureCompositorOnCanvas(canvasEl);
    },

    async refineWithGaze({
      blob,
      sampleVideoUrl,
      hint,
      byokKey,
      fallbackDraft,
      fallbackRefined,
      signal,
    }): Promise<GazeRefineResult> {
      const refiner = new GazeRefiner({
        apiBaseUrl,
        fetchFn,
        byokKeyProvider: () => byokKey ?? activeByokKey,
      });
      activeGazeRefiner = refiner;

      const onAbort = () => {
        void refiner.cancel().catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        // P1-2: Harvest active in-memory clipRecorder blob (e.g. live webcam signing) BEFORE falling back to sample clip
        let mediaBlob = blob;
        if (!mediaBlob && clipRecorder) {
          const activeRecorder = clipRecorder;
          clipRecorder = null;
          try {
            const harvested = await activeRecorder.stop();
            if (harvested.size > 0) {
              lastRecordedClipBlob = harvested;
              mediaBlob = harvested;
            }
          } catch {
            activeRecorder.cancel();
          }

          if (
            currentSessionOrigin === 'live_api' &&
            activeClipSourceStream &&
            activeClipSourceStream.getVideoTracks().some((t) => t.readyState !== 'ended')
          ) {
            try {
              clipRecorder = createClipRecorder(activeClipSourceStream, { maxDurationSec: 60 });
            } catch {
              // Optional in-memory Gaze clip capture
            }
          }
        }

        if (!mediaBlob) {
          mediaBlob = lastRecordedClipBlob ?? undefined;
        }
        if (!mediaBlob && sampleVideoUrl) {
          const mediaRes = await fetchFn(sampleVideoUrl, { signal });
          if (mediaRes.ok) {
            mediaBlob = await mediaRes.blob();
          }
        }

        if (mediaBlob && mediaBlob.size > 0) {
          const refined = await refiner.refine({
            mediaBlob,
            filename: deriveClipFilename(mediaBlob, sampleVideoUrl),
            glanceDraft: fallbackDraft,
            glossaryHint: hint.slice(0, DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS),
            responseFormat: 'json',
          });

          if (refined.job.text) {
            return {
              jobId: refined.job.id,
              text: refined.job.text,
              segments: (refined.job.segments ?? []).map((seg) => ({
                id: seg.id,
                text: seg.text,
                startSec: seg.start,
                endSec: seg.end,
                state: 'final' as const,
                source: 'slr_batch' as const,
                feedbackEligible: true,
              })),
              origin: 'live_api',
            };
          }
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          throw new DOMException('Aborted', 'AbortError');
        }
        // Fall through to honest local editorial preview when Worker API or key is offline
      } finally {
        signal?.removeEventListener('abort', onAbort);
        if (activeGazeRefiner === refiner) {
          activeGazeRefiner = null;
        }
      }

      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const localText =
        fallbackRefined ||
        fallbackDraft
          .trim()
          .replace(/^\w/, (c) => c.toUpperCase())
          .replace(/\bSTEP DOWN\b/gi, 'steps downward')
          .replace(/\bGROUND\b/gi, 'toward the ground')
          .replace(/([^.!?])$/, '$1.');

      return {
        jobId: `slrtx_local_${Date.now()}`,
        text: localText,
        segments: [
          {
            id: `seg_local_gaze_${Date.now()}`,
            text: localText,
            startSec: 0,
            endSec: 4.5,
            state: 'final',
            source: 'slr_batch',
            feedbackEligible: false,
          },
        ],
        origin: 'local_preview',
      };
    },

    async cancelGazeJob(jobId: string, byokKey?: string | null) {
      if (!jobId || jobId.startsWith('slrtx_local_')) return;
      const refiner =
        activeGazeRefiner ??
        new GazeRefiner({
          apiBaseUrl,
          fetchFn,
          byokKeyProvider: () => byokKey ?? activeByokKey,
        });
      await refiner.cancel(jobId).catch(() => {});
    },

    async speakKaraoke({ text, segments, byokKey, onOrigin, onWordIndex, onEnd }) {
      stopKaraokePlayback();
      const words = text.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        onEnd();
        return;
      }

      try {
        const speechRequest =
          segments && segments.length > 0
            ? { segments, voice: 'default-female' as const, language: 'en' }
            : {
                input: text.slice(0, DEMO_BUDGET_POLICY.TTS_MAX_INPUT_CHARS),
                voice: 'default-female' as const,
                language: 'en',
              };

        const mp3 = await requestSpeechMp3(speechRequest, {
          apiBaseUrl,
          fetchFn,
          byokKeyProvider: () => byokKey ?? activeByokKey,
        });

        const player = new KaraokeTtsPlayer({
          onActiveWordChange: (idx) => onWordIndex(idx),
          onEnded: () => {
            onWordIndex(-1);
            onEnd();
          },
        });
        karaokePlayer = player;
        const timelineOrText =
          segments && segments.length > 0 ? buildKaraokeTimeline(segments) : text;
        player.loadAudio(mp3.audioBytes, timelineOrText);
        onOrigin?.('live_api');
        await player.play();
        return;
      } catch {
        // Honest local visual confirmation sweep when Worker / TTS API is offline
      }

      onOrigin?.('local_preview');
      const stepMs = Math.max(180, Math.round((words.length * 320) / words.length));
      let idx = 0;
      onWordIndex(0);
      karaokeFallbackTimerId = setInterval(() => {
        idx += 1;
        if (idx >= words.length) {
          stopKaraokePlayback();
          onWordIndex(-1);
          onEnd();
        } else {
          onWordIndex(idx);
        }
      }, stepMs);
    },

    stopKaraoke() {
      stopKaraokePlayback();
    },

    async translateText({ text, targetLanguage, byokKey }): Promise<TranslateTextResult> {
      if (targetLanguage === 'en' || !text.trim()) {
        return { text, origin: 'offline_fallback' };
      }
      try {
        const resp = await fetchFn(`${apiBaseUrl}/api/text-translate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildAuthHeaders(byokKey ?? activeByokKey),
          },
          body: JSON.stringify({
            text: text.slice(0, 9500),
            targetLanguage,
            sourceLanguage: 'en',
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { text?: string };
          if (data.text) {
            return { text: data.text, origin: 'live_api' };
          }
        }
      } catch {
        // Fall through to offline built-in exhibit translation dictionary
      }
      return { text, origin: 'offline_fallback' };
    },

    async sendFeedback({ segmentId, source, rating, correction, byokKey }): Promise<FeedbackSendResult> {
      try {
        const resp = await fetchFn(`${apiBaseUrl}/api/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildAuthHeaders(byokKey ?? activeByokKey),
          },
          body: JSON.stringify({ segmentId, source, rating, correction }),
        });
        if (resp.ok) {
          return { ok: true, origin: 'live_api' };
        }
      } catch {
        // Worker API offline — never falsely claim feedback was delivered to Sign-Speak
      }
      return { ok: false, origin: 'offline_local' };
    },

    async fetchUsageSummary(byokKey): Promise<UsageSummary> {
      const mode: 'demo' | 'byok' = byokKey ? 'byok' : 'demo';
      try {
        const resp = await fetchFn(`${apiBaseUrl}/api/usage-summary`, {
          headers: buildAuthHeaders(byokKey),
        });
        const contentType = resp.headers.get('content-type') ?? '';
        if (resp.ok && contentType.includes('application/json')) {
          const data = (await resp.json()) as {
            demoWindow?: UsageSummary['demoWindow'];
            accountRolling30d?: UsageSummary['accountRolling30d'];
            signSpeakKeyConfigured?: boolean;
          };
          if (data.demoWindow && data.accountRolling30d) {
            serverKeyConfigured = data.signSpeakKeyConfigured ?? false;
            return {
              mode,
              available: true,
              signSpeakKeyConfigured: serverKeyConfigured,
              liveSessionSeconds: 0,
              demoWindow: data.demoWindow,
              accountRolling30d: data.accountRolling30d,
            };
          }
        }
      } catch {
        // Worker offline — return honest unavailable telemetry matching Stage 2 §3.3 caps
      }

      serverKeyConfigured = false;
      return {
        mode,
        available: false,
        signSpeakKeyConfigured: false,
        liveSessionSeconds: 0,
        demoWindow: {
          dailyCapCr: DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP,
          dailyUsedCr: 0,
          ipCapCr: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
          ipUsedCr: 0,
          activeSessions: 0,
          maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        },
        accountRolling30d: {
          inputSecondsUsed: 0,
          inputSecondsCap: ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP,
          creditsUsed: 0,
          creditsBudget: ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS,
        },
      };
    },

    async exportVoiceoverMp3({ exhibitSlug, segments, byokKey }) {
      const result = await exportTimedVoiceoverMp3(
        {
          exhibitSlug: exhibitSlug ?? 'sightline-exhibit',
          segments,
          voice: 'default-female',
          language: 'en',
        },
        {
          apiBaseUrl,
          fetchFn,
          byokKeyProvider: () => byokKey ?? activeByokKey,
        },
      );
      return result.blob;
    },
  };
}
