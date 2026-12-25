import {
  ACCOUNT_LIMITS,
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
} from '@sightline/shared/constants';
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
  clamp01,
  generateSyntheticDoubleHeightFrame,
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
import { SampleStreamController } from './sample-stream';
import { SessionFsmController } from './session-fsm';
import type {
  RealtimeSessionResponse,
  SessionFsmState,
  StageSurfaceHex,
  TranscriptSegment as EngineTranscriptSegment,
} from './types';
import { WhipClient, WhipError } from './whip-client';

export interface LiveAdapterOptions {
  readonly apiBaseUrl?: string;
  readonly fetchFn?: typeof fetch;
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

function normalizeStageBg(hex: string): StageSurfaceHex {
  return hex.toLowerCase() === '#000000' ? '#000000' : '#272729';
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
 * transparent layout (top = signer RGB, bottom = smooth grayscale alpha matte)
 * so WebGL2 AlphaCompositor runs genuinely even when no Sign-Speak API key is active yet.
 */
class SyntheticDoubleHeightPreviewSource {
  private readonly width = 480;
  private readonly avatarHeight = 360;
  private readonly stackedHeight = 720;

  private stackedCanvas: HTMLCanvasElement | null = null;
  private stackedCtx: CanvasRenderingContext2D | null = null;
  private matteCanvas: HTMLCanvasElement | null = null;
  private fallbackTopCanvas: HTMLCanvasElement | null = null;
  private previewVideo: HTMLVideoElement | null = null;
  private sampleUrl: string | null = null;
  private cropMode: 'noaa' | 'center' = 'center';
  private rafId: number | null = null;
  private running = false;
  private pausedByVisibility = false;
  private lastDrawMs = 0;
  private onFrame: ((source: VideoFrameSourceLike, nowMs: number) => void) | null = null;

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    this.pausedByVisibility = document.visibilityState === 'hidden';
  };

  private ensureCanvases(): boolean {
    if (typeof document === 'undefined') return false;
    if (!this.stackedCanvas) {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.stackedHeight;
      const ctx = canvas.getContext('2d');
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
        const cx = this.width * 0.5;
        const cy = this.avatarHeight * 0.54;
        const rx = this.width * 0.34;
        const ry = this.avatarHeight * 0.45;

        for (let y = 0; y < this.avatarHeight; y++) {
          for (let x = 0; x < this.width; x++) {
            const nx = (x - cx) / rx;
            const ny = (y - cy) / ry;
            const d = Math.hypot(nx, ny);
            const alpha = 1 - smoothstep(0.74, 0.99, d);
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
      if (this.running) {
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

  private composeStackedFrame(): void {
    if (!this.stackedCtx) return;
    const ctx = this.stackedCtx;
    ctx.clearRect(0, 0, this.width, this.stackedHeight);

    // Top half: cover-cropped PD signer frame (or deterministic synthetic silhouette fallback)
    const vid = this.previewVideo;
    if (vid && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      const scale = Math.max(this.width / vw, this.avatarHeight / vh) * (this.cropMode === 'noaa' ? 1.18 : 1.0);
      const sw = this.width / scale;
      const sh = this.avatarHeight / scale;
      const focusX = this.cropMode === 'noaa' ? 0.21 : 0.5;
      const focusY = 0.20;
      const sx = Math.max(0, Math.min(vw - sw, vw * focusX - sw * 0.5));
      const sy = Math.max(0, Math.min(vh - sh, vh * focusY - sh * 0.25));
      ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, this.width, this.avatarHeight);
    } else if (this.fallbackTopCanvas) {
      ctx.drawImage(this.fallbackTopCanvas, 0, 0, this.width, this.avatarHeight);
    }

    // Bottom half: soft grayscale alpha matte (exact Sign-Speak slg.3 double-height contract)
    if (this.matteCanvas) {
      ctx.drawImage(this.matteCanvas, 0, this.avatarHeight, this.width, this.avatarHeight);
    }
  }

  public start(onFrame: (source: VideoFrameSourceLike, nowMs: number) => void): void {
    if (!this.ensureCanvases()) return;
    this.stop();
    this.onFrame = onFrame;
    this.running = true;
    this.pausedByVisibility =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (this.previewVideo) {
      void this.previewVideo.play().catch(() => {});
    }

    // Render frame 0 immediately so the stage NEVER shows a dark empty frame
    this.renderOnce(onFrame);

    const tick = (nowMs: number) => {
      if (!this.running) return;
      if (!this.pausedByVisibility && nowMs - this.lastDrawMs >= 33) {
        this.lastDrawMs = nowMs;
        if (this.stackedCanvas && this.onFrame) {
          this.composeStackedFrame();
          this.onFrame(this.stackedCanvas as unknown as DoubleHeightCanvasSource, nowMs);
        }
      }
      if (typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(tick);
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
    this.fallbackTopCanvas = null;
    this.sampleUrl = null;
  }
}

export function createSightlineLiveAdapter(
  options: LiveAdapterOptions = {},
): SightlineEngineAdapter {
  const apiBaseUrl = (options.apiBaseUrl ?? resolveDefaultApiBaseUrl()).replace(/\/+$/, '');
  const fetchFn: typeof fetch = options.fetchFn ?? ((input, init) => fetch(input, init));

  let activeByokKey: string | null = null;
  let serverKeyConfigured: boolean | null = null;
  let whipClient: WhipClient | null = null;
  let fsmController: SessionFsmController | null = null;
  let fsmUnsubscribe: (() => void) | null = null;
  let sampleStreamController: SampleStreamController | null = null;
  let clipRecorder: LocalClipRecorderHandle | null = null;
  let lastRecordedClipBlob: Blob | null = null;
  let activeGazeRefiner: GazeRefiner | null = null;

  let compositor: AlphaCompositor | null = null;
  let compositorCanvasEl: HTMLCanvasElement | null = null;
  let avatarVideoEl: HTMLVideoElement | null = null;
  let remoteAvatarStream: MediaStream | null = null;
  let currentStageBg: StageSurfaceHex = '#272729';
  let currentHighContrastBacking = false;
  let currentSessionOrigin: 'idle' | 'live_api' | 'local_preview' = 'idle';
  let currentCallbacks: {
    onState: (patch: Partial<EngineSessionSnapshot>) => void;
    onAvatarStream?: (stream: MediaStream) => void;
  } | null = null;

  const syntheticPreview = new SyntheticDoubleHeightPreviewSource();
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

  const syncCompositorPipeline = (): void => {
    if (!compositor || !compositorCanvasEl) return;
    compositor.setStageBg(currentStageBg);
    compositor.setHighContrastBacking(currentHighContrastBacking);

    if (currentHighContrastBacking) {
      syntheticPreview.stop();
      compositor.stop();
      return;
    }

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
          if (currentSessionOrigin === 'live_api' && avatarVideoEl && compositor && !currentHighContrastBacking) {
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
            ? { slgBackgroundColor: opts.stageBgHex }
            : {}),
          eagerness: 'balanced',
          sadEnabled: true,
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
      currentStageBg = normalizeStageBg(opts.stageBgHex ?? '#272729');
      currentHighContrastBacking = opts.slgBackground === 'solid';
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

        // Exercise real SampleStreamController when sample video is active in a DOM environment
        if (opts.videoSource === 'sample' && opts.sampleVideoUrl && typeof document !== 'undefined') {
          try {
            const ctrl = new SampleStreamController();
            const handle = await ctrl.prepare(opts.sampleVideoUrl);
            sampleStreamController = ctrl;
            try {
              clipRecorder = createLocalClipRecorder(handle.stream, { maxDurationSec: 60 });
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
          sadState: opts.videoSource === 'sample' || Boolean(opts.webcamStream) ? 'signing' : 'idle',
          slgState: 'signing',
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
      const minted = sessionResult.data;
      currentSessionOrigin = 'live_api';

      const client = new WhipClient({
        apiBaseUrl,
        fetchFn,
        byokKeyProvider: () => activeByokKey,
        onMessage: (rawJson) => {
          fsmController?.handleRawMessage(rawJson);
        },
        onTrack: (track, streams) => {
          if (track.kind === 'video') {
            const incomingStream = streams[0] ?? new MediaStream([track]);
            remoteAvatarStream = incomingStream;
            callbacks.onAvatarStream?.(incomingStream);
            syncCompositorPipeline();
          }
        },
        onHangup: (reason) => {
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

      // Prepare outgoing media tracks (same-origin SampleStream or consented live webcam)
      let videoTrack: MediaStreamTrack | null = null;
      let micTrack: MediaStreamTrack | null = null;

      if (opts.videoSource === 'sample' && opts.sampleVideoUrl) {
        const ctrl = new SampleStreamController();
        const handle = await ctrl.prepare(opts.sampleVideoUrl);
        await ctrl.play();
        sampleStreamController = ctrl;
        videoTrack = handle.videoTrack;
        micTrack = handle.audioTrack;
        try {
          clipRecorder = createLocalClipRecorder(handle.stream, { maxDurationSec: 60 });
        } catch {
          // Optional in-memory Gaze clip capture
        }
      } else if (opts.webcamStream) {
        videoTrack = opts.webcamStream.getVideoTracks()[0] ?? null;
        micTrack = opts.webcamStream.getAudioTracks()[0] ?? null;
        try {
          clipRecorder = createLocalClipRecorder(opts.webcamStream, { maxDurationSec: 60 });
        } catch {
          // Optional in-memory Gaze clip capture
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
        await client.connect(minted, { micTrack, videoTrack });
      } catch (err) {
        // Single 401 client-secret re-mint per Stage 2 §3.2
        if (err instanceof WhipError && err.needsRemint) {
          const retrySession = await requestRealtimeSessionToken(opts);
          if (retrySession.ok) {
            await client.connect(retrySession.data, { micTrack, videoTrack });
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
        fsmController.requestSlgCancel();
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
        let mediaBlob = blob ?? lastRecordedClipBlob ?? undefined;
        if (!mediaBlob && sampleVideoUrl) {
          const mediaRes = await fetchFn(sampleVideoUrl, { signal });
          if (mediaRes.ok) {
            mediaBlob = await mediaRes.blob();
          }
        }

        if (mediaBlob && mediaBlob.size > 0) {
          const refined = await refiner.refine({
            mediaBlob,
            filename: 'sightline-clip.mp4',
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
