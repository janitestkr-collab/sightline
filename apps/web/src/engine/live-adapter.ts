import { BYOK_KEY_REGEX } from '@sightline/shared/constants';
import type {
  AttachAvatarOptions,
  CompositorTier as UiCompositorTier,
  EngineSessionSnapshot,
  SightlineEngineAdapter,
  StartSessionOptions,
} from '../state/types';
import {
  AlphaCompositor,
  DEFAULT_ALPHA_SHADER_PARAMS,
  DEFAULT_MATTE_STAGE_BG_HEX,
  type CompositorCanvasLike,
} from './alpha-compositor';
import {
  type GazeRefiner,
  createLocalClipRecorder,
  type LocalClipRecorderHandle,
} from './gaze-refiner';
import {
  IDLE_SESSION_SNAPSHOT_PATCH,
  KaraokePlaybackController,
  type RestClientContext,
  buildConnectionErrorPatch,
  deriveClipFilename,
  executeCancelGazeJob,
  executeExportVoiceoverMp3,
  executeFetchUsageSummary,
  executeRefineWithGaze,
  executeSendFeedback,
  executeTranslateText,
  hangupRealtimeSession,
  mapFsmStateToSnapshot,
  normalizeStageBg,
  requestRealtimeSessionToken,
  resolveDefaultApiBaseUrl,
  resolveFsmStatusMessage,
  resolveHangupStatusMessage,
  routeLiveDataChannelMessage,
} from './live-adapter-rest';
import {
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
  type PreviewCropMode,
  type PreviewMatteTuning,
  type PreviewSourceCropRect,
} from './matte-kernel';
import {
  SampleStreamController,
  type SampleStreamControllerOptions,
} from './sample-stream';
import { SessionFsmController } from './session-fsm';
import {
  SyntheticDoubleHeightPreviewSource,
  startLocalPreviewFallback,
} from './synthetic-preview';
import type {
  SlgRenderDoneEvent,
  StageSurfaceHex,
} from './types';
import { WhipClient, WhipError, type WhipClientOptions } from './whip-client';

export {
  SyntheticDoubleHeightPreviewSource,
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
  deriveClipFilename,
  normalizeStageBg,
  type PreviewCropMode,
  type PreviewMatteTuning,
  type PreviewSourceCropRect,
};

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
  let detachLiveVideoReady: (() => void) | null = null;
  let currentStageBg: StageSurfaceHex = DEFAULT_MATTE_STAGE_BG_HEX;
  let currentHighContrastBacking = false;
  let currentAlphaLow = DEFAULT_ALPHA_SHADER_PARAMS.alphaLow;
  let currentAlphaHigh = DEFAULT_ALPHA_SHADER_PARAMS.alphaHigh;
  let currentDespillStrength = DEFAULT_ALPHA_SHADER_PARAMS.despillStrength;
  let currentSessionOrigin: 'idle' | 'live_api' | 'local_preview' = 'idle';
  let sessionGeneration = 0;
  let sessionAbortController: AbortController | null = null;
  let currentCallbacks: {
    onState: (patch: Partial<EngineSessionSnapshot>) => void;
    onAvatarStream?: (stream: MediaStream) => void;
  } | null = null;

  const syntheticPreview = new SyntheticDoubleHeightPreviewSource();
  const karaokeController = new KaraokePlaybackController();
  const slgRenderDoneListeners = new Set<(ev: SlgRenderDoneEvent) => void>();
  let localPreviewTimerId: ReturnType<typeof setInterval> | null = null;

  const restCtx: RestClientContext = {
    apiBaseUrl,
    fetchFn,
    getActiveByokKey: () => activeByokKey,
  };

  const abortActiveSessionConnect = (): number => {
    sessionGeneration += 1;
    if (sessionAbortController) {
      sessionAbortController.abort();
      sessionAbortController = null;
    }
    return sessionGeneration;
  };

  const isStaleSession = (gen: number, signal: AbortSignal): boolean =>
    gen !== sessionGeneration || signal.aborted;

  const stopLocalPreviewTimer = (): void => {
    if (localPreviewTimerId !== null) {
      clearInterval(localPreviewTimerId);
      localPreviewTimerId = null;
    }
  };

  const clearDisconnectGraceTimer = (): void => {
    if (disconnectGraceTimer !== null) {
      clearTimeout(disconnectGraceTimer);
      disconnectGraceTimer = null;
    }
  };

  const clearLiveVideoReady = (): void => {
    if (detachLiveVideoReady) {
      detachLiveVideoReady();
      detachLiveVideoReady = null;
    }
  };

  const syncCompositorPipeline = (): void => {
    clearLiveVideoReady();
    if (!compositor || !compositorCanvasEl) return;
    compositor.setShaderParams({
      stageBg: currentStageBg,
      alphaLow: currentAlphaLow,
      alphaHigh: currentAlphaHigh,
      despillStrength: currentDespillStrength,
    });
    compositor.setHighContrastBacking(currentHighContrastBacking);

    if (currentSessionOrigin === 'live_api' && remoteAvatarStream && avatarVideoEl) {
      if (avatarVideoEl.srcObject !== remoteAvatarStream) {
        avatarVideoEl.srcObject = remoteAvatarStream;
      }
      void avatarVideoEl.play().catch(() => {});

      const activateLiveVideo = (): void => {
        if (currentSessionOrigin !== 'live_api' || !avatarVideoEl || !compositor) return;
        if (avatarVideoEl.readyState < 2 || avatarVideoEl.videoWidth <= 0 || avatarVideoEl.videoHeight <= 0) return;
        clearLiveVideoReady();
        syntheticPreview.stop();
        compositor.renderFrame(avatarVideoEl);
        compositor.start(avatarVideoEl);
      };

      if (avatarVideoEl.readyState >= 2 && avatarVideoEl.videoWidth > 0 && avatarVideoEl.videoHeight > 0) {
        activateLiveVideo();
      } else {
        syntheticPreview.start((source, nowMs) => compositor?.renderFrame(source, nowMs));
        const vid = avatarVideoEl;
        vid.addEventListener('loadeddata', activateLiveVideo);
        vid.addEventListener('canplay', activateLiveVideo);
        detachLiveVideoReady = () => {
          vid.removeEventListener?.('loadeddata', activateLiveVideo);
          vid.removeEventListener?.('canplay', activateLiveVideo);
        };
      }
      return;
    }

    if (currentSessionOrigin === 'local_preview') {
      compositor.stop();
      if (!currentSampleVideoUrl) {
        syntheticPreview.stop();
        return;
      }
      syntheticPreview.start((source, nowMs) => compositor?.renderFrame(source, nowMs));
      return;
    }

    syntheticPreview.stop();
    compositor.stop();
  };

  const disposeCompositor = (): void => {
    clearLiveVideoReady();
    syntheticPreview.stop();
    compositor?.dispose();
    compositor = null;
  };

  const ensureCompositorOnCanvas = (canvasEl: HTMLCanvasElement | null): void => {
    if (!canvasEl) {
      disposeCompositor();
      compositorCanvasEl = null;
      return;
    }
    if (compositorCanvasEl !== canvasEl) {
      disposeCompositor();
      compositorCanvasEl = canvasEl;
      compositor = new AlphaCompositor(canvasEl as unknown as CompositorCanvasLike, {
        stageBg: currentStageBg,
        alphaLow: currentAlphaLow,
        alphaHigh: currentAlphaHigh,
        despillStrength: currentDespillStrength,
        highContrastBacking: currentHighContrastBacking,
        onTierChange: (tier) => {
          currentCallbacks?.onState({ compositorTier: tier as UiCompositorTier });
        },
      });
    }
    syncCompositorPipeline();
  };

  const prepareSampleSource = async (sampleUrl: string, onEndedGuard?: () => boolean) => {
    const ctrl = createSampleStreamController({
      onEnded: () => {
        if ((!onEndedGuard || onEndedGuard()) && currentSessionOrigin === 'live_api' && fsmController) {
          fsmController.requestSlrStop();
        }
      },
    });
    const handle = await ctrl.prepare(sampleUrl);
    return { ctrl, handle };
  };

  const startRecorderSafe = (stream: MediaStream | null): void => {
    if (!stream || clipRecorder) return;
    try {
      clipRecorder = createClipRecorder(stream, { maxDurationSec: 60 });
    } catch {
      // Optional in-memory Gaze clip capture
    }
  };

  const stopAndHarvestRecorder = async (): Promise<Blob | undefined> => {
    if (!clipRecorder) return undefined;
    const activeRecorder = clipRecorder;
    clipRecorder = null;
    try {
      const harvested = await activeRecorder.stop();
      if (harvested.size > 0) {
        lastRecordedClipBlob = harvested;
        return harvested;
      }
    } catch {
      activeRecorder.cancel();
    }
    return undefined;
  };

  const cleanupSessionResources = async (bumpGeneration = true): Promise<void> => {
    if (bumpGeneration) {
      abortActiveSessionConnect();
    }
    clearDisconnectGraceTimer();
    clearLiveVideoReady();
    stopLocalPreviewTimer();
    syntheticPreview.stop();

    await stopAndHarvestRecorder();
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

    remoteAvatarStream = null;
    if (avatarVideoEl) {
      avatarVideoEl.srcObject = null;
    }
    compositor?.stop();
    currentSessionOrigin = 'idle';
  };

  return {
    async startRealtimeSession(opts, callbacks) {
      const gen = abortActiveSessionConnect();
      const abortController = new AbortController();
      sessionAbortController = abortController;
      const { signal } = abortController;

      await cleanupSessionResources(false);
      if (isStaleSession(gen, signal)) return;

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
      syntheticPreview.configure(opts.sampleVideoUrl ?? null, opts.sampleVideoCrop ?? 'center');

      callbacks.onState({
        phase: 'minting',
        sessionOrigin: 'idle',
        errorMessage: null,
        allowByokRecovery: false,
        statusMessage: 'Requesting Sign-Speak realtime token...',
      });

      const hasValidByok = Boolean(opts.byokKey && BYOK_KEY_REGEX.test(opts.byokKey.trim()));
      if (!hasValidByok && serverKeyConfigured === null) {
        const usageResult = await executeFetchUsageSummary(restCtx, null, signal);
        if (isStaleSession(gen, signal) || usageResult.aborted) return;
        serverKeyConfigured = usageResult.serverKeyConfigured;
      }
      if (isStaleSession(gen, signal)) return;
      const hasUsableKey = hasValidByok || serverKeyConfigured === true;

      const sessionResult = hasUsableKey
        ? await requestRealtimeSessionToken(restCtx, opts, signal)
        : ({
            ok: false,
            kind: 'offline_or_unconfigured',
            reason: 'No Sign-Speak API key configured on Worker or BYOK session.',
          } as const);

      if (isStaleSession(gen, signal)) {
        if (sessionResult.ok) {
          await hangupRealtimeSession(restCtx, sessionResult.data.sessionLeaseId, opts.byokKey);
        }
        return;
      }

      if (!sessionResult.ok && sessionResult.kind === 'aborted') return;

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

      if (!sessionResult.ok) {
        const resolvedTier: UiCompositorTier = currentHighContrastBacking
          ? 'solid'
          : (compositor?.getMetrics().tier ?? 'webgl2');

        const localResources = await startLocalPreviewFallback({
          opts,
          hasActiveMic,
          resolvedTier,
          createSampleStreamController,
          createClipRecorder,
          onState: (patch) => {
            if (!isStaleSession(gen, signal)) callbacks.onState(patch);
          },
          signal,
        });
        if (isStaleSession(gen, signal) || localResources.aborted) {
          if (localResources.timerId !== undefined) clearInterval(localResources.timerId);
          localResources.clipRecorder?.cancel();
          await localResources.sampleStreamController?.dispose();
          return;
        }
        currentSessionOrigin = 'local_preview';
        sessionHasSlr = opts.modalities.includes('slr');
        sampleStreamController = localResources.sampleStreamController;
        activeClipSourceStream = localResources.activeClipSourceStream;
        clipRecorder = localResources.clipRecorder;
        localPreviewTimerId = localResources.timerId ?? null;
        syncCompositorPipeline();
        return;
      }

      let activeMinted = sessionResult.data;
      sessionHasSlr = activeMinted.lockedConfig.modalities.includes('slr');
      const initialScript = (
        opts as StartSessionOptions & { readonly initialScript?: string }
      ).initialScript?.trim();
      const admittedHandled = { value: false };

      let videoTrack: MediaStreamTrack | null = null;
      let micTrack: MediaStreamTrack | null = opts.audioTrack ?? null;

      if (sessionHasSlr) {
        if (opts.videoSource === 'sample' && opts.sampleVideoUrl) {
          const { ctrl, handle } = await prepareSampleSource(
            opts.sampleVideoUrl,
            () => !isStaleSession(gen, signal),
          );
          if (isStaleSession(gen, signal)) {
            await ctrl.dispose();
            await hangupRealtimeSession(restCtx, activeMinted.sessionLeaseId, opts.byokKey);
            return;
          }
          sampleStreamController = ctrl;
          activeClipSourceStream = handle.stream;
          videoTrack = handle.videoTrack;
          if (!micTrack) micTrack = handle.audioTrack;
        } else if (opts.webcamStream) {
          videoTrack = opts.webcamStream.getVideoTracks()[0] ?? null;
          if (!micTrack) micTrack = opts.webcamStream.getAudioTracks()[0] ?? null;
          activeClipSourceStream = opts.webcamStream;
          startRecorderSafe(opts.webcamStream);
        }
      }

      if (isStaleSession(gen, signal)) {
        await hangupRealtimeSession(restCtx, activeMinted.sessionLeaseId, opts.byokKey);
        return;
      }

      currentSessionOrigin = 'live_api';
      const client = createWhipClient({
        apiBaseUrl,
        fetchFn,
        byokKeyProvider: () => activeByokKey,
        onMessage: (rawJson) => {
          if (isStaleSession(gen, signal)) return;
          routeLiveDataChannelMessage({
            rawJson,
            fsmController,
            activeMinted,
            opts,
            hasActiveMic,
            initialScript,
            admittedHandled,
            sampleStreamController,
            startSampleRecorder: () => startRecorderSafe(activeClipSourceStream),
            callbacks: callbacks as { onSlgRenderDone?: (ev: SlgRenderDoneEvent) => void },
            slgRenderDoneListeners,
          });
        },
        onTrack: (track, streams) => {
          if (isStaleSession(gen, signal) || track.kind !== 'video') return;
          const incomingStream = streams[0] ?? new MediaStream([track]);
          remoteAvatarStream = incomingStream;
          callbacks.onAvatarStream?.(incomingStream);
          syncCompositorPipeline();
        },
        onConnectionStateChange: (connectionState) => {
          if (isStaleSession(gen, signal) || currentSessionOrigin !== 'live_api') return;

          if (connectionState === 'connected') {
            clearDisconnectGraceTimer();
            callbacks.onState({ statusMessage: 'Sign-Speak IRIS 5 Live', errorMessage: null });
            return;
          }

          if (connectionState === 'disconnected') {
            callbacks.onState({
              statusMessage: 'Connection interrupted — attempting WebRTC recovery...',
            });
            if (disconnectGraceTimer === null) {
              disconnectGraceTimer = setTimeout(() => {
                disconnectGraceTimer = null;
                if (isStaleSession(gen, signal) || currentSessionOrigin !== 'live_api') return;
                void cleanupSessionResources();
                callbacks.onState(buildConnectionErrorPatch('dropped'));
              }, disconnectGraceMs);
            }
            return;
          }

          if (connectionState === 'failed') {
            clearDisconnectGraceTimer();
            void cleanupSessionResources();
            callbacks.onState(buildConnectionErrorPatch('failed'));
          }
        },
        onHangup: (reason) => {
          clearDisconnectGraceTimer();
          if (reason !== 'user' && !isStaleSession(gen, signal)) {
            callbacks.onState({
              phase: 'ended',
              sessionOrigin: 'idle',
              slgState: 'idle',
              sadState: 'idle',
              statusMessage: resolveHangupStatusMessage(reason),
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
        if (isStaleSession(gen, signal)) return;
        client.updateUsageTelemetry(nextState.usageInputSeconds, 0);
        callbacks.onState({
          ...mapFsmStateToSnapshot(nextState),
          sessionOrigin: 'live_api',
          statusMessage: resolveFsmStatusMessage(nextState),
        });
      });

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
        await client.connect(activeMinted, { micTrack, videoTrack, signal });
      } catch (err) {
        if (isStaleSession(gen, signal)) {
          await client.hangup('user').catch(() => {});
          return;
        }
        if (err instanceof WhipError && err.needsRemint) {
          const retrySession = await requestRealtimeSessionToken(restCtx, opts, signal);
          if (isStaleSession(gen, signal)) {
            if (retrySession.ok) {
              await hangupRealtimeSession(restCtx, retrySession.data.sessionLeaseId, opts.byokKey);
            }
            return;
          }
          if (retrySession.ok) {
            activeMinted = retrySession.data;
            await client.connect(activeMinted, { micTrack, videoTrack, signal });
            if (isStaleSession(gen, signal)) {
              await client.hangup('user').catch(() => {});
              return;
            }
            syncCompositorPipeline();
            return;
          }
        }
        if (isStaleSession(gen, signal)) return;
        await cleanupSessionResources();
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to connect direct WebRTC call to Sign-Speak.';
        callbacks.onState({
          phase: 'error',
          sessionOrigin: 'idle',
          errorMessage: message,
          allowByokRecovery: err instanceof WhipError && (err.status === 401 || err.status === 402),
        });
        return;
      }

      if (isStaleSession(gen, signal)) {
        await client.hangup('user').catch(() => {});
        return;
      }

      syncCompositorPipeline();
    },

    async stopRealtimeSession() {
      const cb = currentCallbacks;
      const stopGen = abortActiveSessionConnect();
      await cleanupSessionResources(false);
      karaokeController.stop();
      if (sessionGeneration === stopGen) {
        cb?.onState(IDLE_SESSION_SNAPSHOT_PATCH);
      }
    },

    async renderAvatarScript(text: string) {
      if (currentSessionOrigin === 'live_api') fsmController?.requestSlgRender(text);
    },

    async cancelAvatarSigning() {
      if (currentSessionOrigin !== 'live_api' || !fsmController) return;
      const st = fsmController.getState();
      if (st.slgState === 'signing' || st.pendingSlgText !== null) fsmController.requestSlgCancel();
    },

    subscribeSlgRenderDone(listener: (ev: SlgRenderDoneEvent) => void): () => void {
      slgRenderDoneListeners.add(listener);
      return () => {
        slgRenderDoneListeners.delete(listener);
      };
    },

    async startManualSigning() {
      if (currentSessionOrigin === 'live_api') fsmController?.requestSlrStart();
      else if (currentSessionOrigin === 'local_preview') currentCallbacks?.onState({ sadState: 'signing' });
    },

    async stopManualSigning() {
      if (currentSessionOrigin === 'live_api') fsmController?.requestSlrStop();
      else if (currentSessionOrigin === 'local_preview') currentCallbacks?.onState({ sadState: 'idle' });
    },

    async replaceVideoTrack(track: MediaStreamTrack | null) {
      await stopAndHarvestRecorder();
      if (currentSessionOrigin !== 'live_api' || !whipClient) return;

      if (track) {
        sampleStreamController?.pause();
        await whipClient.replaceOutgoingVideoTrack(track);
        if (typeof MediaStream !== 'undefined') {
          try {
            const nextStream = new MediaStream([track]);
            activeClipSourceStream = nextStream;
            startRecorderSafe(nextStream);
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
        const { ctrl, handle } = await prepareSampleSource(currentSampleVideoUrl);
        sampleStreamController = ctrl;
        activeClipSourceStream = handle.stream;
        await whipClient.replaceOutgoingVideoTrack(handle.videoTrack);
        fsmController?.requestSlrStart();
        void ctrl.play().catch(() => {});
        startRecorderSafe(handle.stream);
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
      if (currentSessionOrigin === 'live_api') fsmController?.requestAsrMute(muted);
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
      if (attachOptions?.highContrastBacking !== undefined) currentHighContrastBacking = attachOptions.highContrastBacking;
      if (attachOptions?.alphaLow !== undefined) currentAlphaLow = attachOptions.alphaLow;
      if (attachOptions?.alphaHigh !== undefined) currentAlphaHigh = attachOptions.alphaHigh;
      if (attachOptions?.despillStrength !== undefined) currentDespillStrength = attachOptions.despillStrength;
      syntheticPreview.setMatteTuning({
        alphaLow: currentAlphaLow,
        alphaHigh: currentAlphaHigh,
        despillStrength: currentDespillStrength,
      });
      currentSampleVideoUrl = attachOptions?.sampleVideoUrl ?? null;
      syntheticPreview.configure(
        attachOptions?.sampleVideoUrl ?? null,
        attachOptions?.sampleVideoCrop ?? 'center',
      );
      ensureCompositorOnCanvas(canvasEl);
    },

    refineWithGaze(params) {
      return executeRefineWithGaze(restCtx, params, {
        harvestActiveClip: async () => {
          const harvested = await stopAndHarvestRecorder();
          if (
            currentSessionOrigin === 'live_api' &&
            activeClipSourceStream?.getVideoTracks().some((t) => t.readyState !== 'ended')
          ) {
            startRecorderSafe(activeClipSourceStream);
          }
          return harvested ?? lastRecordedClipBlob ?? undefined;
        },
        setActiveRefiner: (refiner) => { activeGazeRefiner = refiner; },
        getActiveRefiner: () => activeGazeRefiner,
      });
    },

    cancelGazeJob: (jobId, byokKey) => executeCancelGazeJob(restCtx, activeGazeRefiner, jobId, byokKey),
    speakKaraoke: (params) => karaokeController.speak(restCtx, params),
    stopKaraoke: () => karaokeController.stop(),
    translateText: (params) => executeTranslateText(restCtx, params),
    sendFeedback: (params) => executeSendFeedback(restCtx, params),

    async fetchUsageSummary(byokKey) {
      const result = await executeFetchUsageSummary(restCtx, byokKey);
      serverKeyConfigured = result.serverKeyConfigured;
      return result.summary;
    },

    exportVoiceoverMp3: (params) => executeExportVoiceoverMp3(restCtx, params),
  };
}
