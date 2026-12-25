import {
  ACCOUNT_LIMITS,
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
} from '@sightline/shared/constants';
import { evaluateSafetyGuardrail } from '@sightline/shared/safety-guardrail';
import type {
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
  DEFAULT_MATTE_STAGE_BG_HEX,
  normalizeStageBgHex,
} from './alpha-compositor';
import { exportTimedVoiceoverMp3 } from './bundle-exporter';
import { GazeRefiner } from './gaze-refiner';
import {
  KaraokeTtsPlayer,
  buildKaraokeTimeline,
  requestSpeechMp3,
} from './karaoke-tts';
import type { SampleStreamController } from './sample-stream';
import type { SessionFsmController } from './session-fsm';
import type {
  RealtimeSessionResponse,
  SessionFsmState,
  SlgRenderDoneEvent,
  StageSurfaceHex,
  TranscriptSegment as EngineTranscriptSegment,
} from './types';

export interface RestClientContext {
  readonly apiBaseUrl: string;
  readonly fetchFn: typeof fetch;
  readonly getActiveByokKey: () => string | null;
}

export type RealtimeTokenRequestResult =
  | { ok: true; data: RealtimeSessionResponse }
  | { ok: false; kind: 'budget_or_policy'; status: number; message: string; allowByok: boolean }
  | { ok: false; kind: 'offline_or_unconfigured'; reason: string }
  | { ok: false; kind: 'aborted'; reason: string };

export function deriveClipFilename(blob: Blob, sourceUrl?: string): string {
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('webm')) return 'sightline-clip.webm';
  if (mime.includes('mp4') || mime.includes('quicktime')) return 'sightline-clip.mp4';
  if (sourceUrl?.toLowerCase().endsWith('.mp4')) return 'sightline-clip.mp4';
  return 'sightline-clip.webm';
}

export function resolveDefaultApiBaseUrl(): string {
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

export function buildAuthHeaders(byokKey?: string | null): Record<string, string> {
  const trimmed = byokKey?.trim();
  if (trimmed && BYOK_KEY_REGEX.test(trimmed)) {
    return { [BYOK_HEADER_NAME]: trimmed };
  }
  return {};
}

export function mapEngineSegmentToUi(seg: EngineTranscriptSegment): UiTranscriptSegment {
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

export function mapFsmStateToSnapshot(fsmState: SessionFsmState): Partial<EngineSessionSnapshot> {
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

export const IDLE_SESSION_SNAPSHOT_PATCH: Partial<EngineSessionSnapshot> = {
  phase: 'idle',
  sessionOrigin: 'idle',
  queuePosition: null,
  sadState: 'idle',
  slgState: 'idle',
  errorMessage: null,
  statusMessage: null,
};

export function buildConnectionErrorPatch(kind: 'dropped' | 'failed'): Partial<EngineSessionSnapshot> {
  return {
    phase: 'error',
    sessionOrigin: 'idle',
    slgState: 'idle',
    sadState: 'idle',
    statusMessage: kind === 'dropped' ? 'WebRTC connection dropped.' : 'WebRTC connection failed.',
    errorMessage:
      kind === 'dropped'
        ? 'WebRTC media connection dropped. Reconnect or continue with IRIS 5 Gaze refinement.'
        : 'Direct WebRTC connection failed (network or firewall blocked media). Retry live session or use IRIS 5 Gaze refinement.',
    allowByokRecovery: false,
  };
}

export function routeLiveDataChannelMessage(params: {
  readonly rawJson: string;
  readonly fsmController: SessionFsmController | null;
  readonly activeMinted: RealtimeSessionResponse;
  readonly opts: StartSessionOptions;
  readonly hasActiveMic: boolean;
  readonly initialScript?: string;
  readonly admittedHandled: { value: boolean };
  readonly sampleStreamController: SampleStreamController | null;
  readonly startSampleRecorder: () => void;
  readonly callbacks: { readonly onSlgRenderDone?: (ev: SlgRenderDoneEvent) => void };
  readonly slgRenderDoneListeners: ReadonlySet<(ev: SlgRenderDoneEvent) => void>;
}): void {
  const {
    rawJson,
    fsmController,
    activeMinted,
    opts,
    hasActiveMic,
    initialScript,
    admittedHandled,
    sampleStreamController,
    startSampleRecorder,
    callbacks,
    slgRenderDoneListeners,
  } = params;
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

  if (event.type === 'session.admitted' && !admittedHandled.value) {
    admittedHandled.value = true;
    if (!hasActiveMic && asrEnabled) fsmController.requestAsrMute(true);
    if (initialScript && slgEnabled) fsmController.requestSlgRender(initialScript);
    if (slrEnabled) {
      if (opts.videoSource === 'sample' && sampleStreamController) {
        fsmController.requestSlrStart();
        void sampleStreamController.play().catch(() => {});
        startSampleRecorder();
      } else if (!sadEnabled) {
        fsmController.requestSlrStart();
      }
    }
  }

  if (event.type === 'asr.transcript.done' && slgEnabled) {
    const spokenText = event.text.trim();
    if (spokenText && !evaluateSafetyGuardrail(spokenText).blocked) {
      fsmController.requestSlgRender(spokenText);
    }
  }

  if (event.type === 'slg.render.done') {
    const doneEv: SlgRenderDoneEvent = { itemId: event.item_id, status: event.status };
    try {
      callbacks.onSlgRenderDone?.(doneEv);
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
}

export function resolveFsmStatusMessage(nextState: SessionFsmState): string {
  if (nextState.phase === 'waiting' && nextState.queuePosition !== null) {
    return `Sign-Speak Waiting Room (#${nextState.queuePosition})`;
  }
  if (nextState.phase === 'active' || nextState.phase === 'admitted') {
    return 'Sign-Speak IRIS 5 Live';
  }
  return 'Connecting to Sign-Speak...';
}

export function resolveHangupStatusMessage(reason: string): string {
  if (reason === 'idle_timeout') {
    return 'Sign-Speak session ended after 60s idle timeout.';
  }
  if (reason === 'max_duration') {
    return 'Sign-Speak session reached 120s demo ceiling.';
  }
  return 'Sign-Speak session ended.';
}

export async function hangupRealtimeSession(
  ctx: RestClientContext,
  sessionLeaseId: string,
  byokKey?: string | null,
  callId?: string | null,
): Promise<void> {
  if (!sessionLeaseId) return;
  try {
    await ctx.fetchFn(`${ctx.apiBaseUrl}/api/realtime/hangup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(byokKey ?? ctx.getActiveByokKey()),
      },
      body: JSON.stringify({
        sessionLeaseId,
        ...(callId ? { callId } : {}),
        reportedInputSeconds: 0,
        reportedSlgSeconds: 0,
      }),
      keepalive: true,
    });
  } catch {
    // Best-effort lease hangup on canceled connect
  }
}

export async function requestRealtimeSessionToken(
  ctx: RestClientContext,
  opts: StartSessionOptions,
  signal?: AbortSignal,
): Promise<RealtimeTokenRequestResult> {
  if (signal?.aborted) {
    return { ok: false, kind: 'aborted', reason: 'Realtime session request aborted.' };
  }
  try {
    const response = await ctx.fetchFn(`${ctx.apiBaseUrl}/api/realtime/session`, {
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
      ...(signal ? { signal } : {}),
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        kind: 'offline_or_unconfigured',
        reason: `Worker API not running on ${ctx.apiBaseUrl || 'local origin'} (HTTP ${response.status}).`,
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
    if (signal?.aborted) {
      return {
        ok: false,
        kind: 'aborted',
        reason: 'Realtime session request aborted.',
      };
    }
    return {
      ok: false,
      kind: 'offline_or_unconfigured',
      reason: 'Worker API unreachable; running local WebGL2 alpha preview.',
    };
  }
}

export async function executeRefineWithGaze(
  ctx: RestClientContext,
  params: Parameters<SightlineEngineAdapter['refineWithGaze']>[0],
  hooks: {
    readonly harvestActiveClip: () => Promise<Blob | undefined>;
    readonly setActiveRefiner: (refiner: GazeRefiner | null) => void;
    readonly getActiveRefiner: () => GazeRefiner | null;
  },
): Promise<GazeRefineResult> {
  const { blob, sampleVideoUrl, hint, byokKey, fallbackDraft, fallbackRefined, signal } = params;
  const refiner = new GazeRefiner({
    apiBaseUrl: ctx.apiBaseUrl,
    fetchFn: ctx.fetchFn,
    byokKeyProvider: () => byokKey ?? ctx.getActiveByokKey(),
  });
  hooks.setActiveRefiner(refiner);

  const onAbort = () => {
    void refiner.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    let mediaBlob = blob ?? (await hooks.harvestActiveClip());
    if (!mediaBlob && sampleVideoUrl) {
      const mediaRes = await ctx.fetchFn(sampleVideoUrl, { signal });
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
    if (hooks.getActiveRefiner() === refiner) {
      hooks.setActiveRefiner(null);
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
}

export async function executeCancelGazeJob(
  ctx: RestClientContext,
  activeRefiner: GazeRefiner | null,
  jobId: string,
  byokKey?: string | null,
): Promise<void> {
  if (!jobId || jobId.startsWith('slrtx_local_')) return;
  const refiner =
    activeRefiner ??
    new GazeRefiner({
      apiBaseUrl: ctx.apiBaseUrl,
      fetchFn: ctx.fetchFn,
      byokKeyProvider: () => byokKey ?? ctx.getActiveByokKey(),
    });
  await refiner.cancel(jobId).catch(() => {});
}

export class KaraokePlaybackController {
  private karaokePlayer: KaraokeTtsPlayer | null = null;
  private karaokeFallbackTimerId: ReturnType<typeof setInterval> | null = null;

  public stop(): void {
    if (this.karaokeFallbackTimerId !== null) {
      clearInterval(this.karaokeFallbackTimerId);
      this.karaokeFallbackTimerId = null;
    }
    if (this.karaokePlayer) {
      this.karaokePlayer.stop();
      this.karaokePlayer = null;
    }
  }

  public async speak(
    ctx: RestClientContext,
    params: Parameters<SightlineEngineAdapter['speakKaraoke']>[0],
  ): Promise<void> {
    this.stop();
    const { text, segments, byokKey, onOrigin, onWordIndex, onEnd } = params;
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
        apiBaseUrl: ctx.apiBaseUrl,
        fetchFn: ctx.fetchFn,
        byokKeyProvider: () => byokKey ?? ctx.getActiveByokKey(),
      });

      const player = new KaraokeTtsPlayer({
        onActiveWordChange: (idx) => onWordIndex(idx),
        onEnded: () => {
          onWordIndex(-1);
          onEnd();
        },
      });
      this.karaokePlayer = player;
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
    this.karaokeFallbackTimerId = setInterval(() => {
      idx += 1;
      if (idx >= words.length) {
        this.stop();
        onWordIndex(-1);
        onEnd();
      } else {
        onWordIndex(idx);
      }
    }, stepMs);
  }
}

export async function executeTranslateText(
  ctx: RestClientContext,
  params: Parameters<SightlineEngineAdapter['translateText']>[0],
): Promise<TranslateTextResult> {
  const { text, targetLanguage, byokKey } = params;
  if (targetLanguage === 'en' || !text.trim()) {
    return { text, origin: 'offline_fallback' };
  }
  try {
    const resp = await ctx.fetchFn(`${ctx.apiBaseUrl}/api/text-translate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(byokKey ?? ctx.getActiveByokKey()),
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
}

export async function executeSendFeedback(
  ctx: RestClientContext,
  params: Parameters<SightlineEngineAdapter['sendFeedback']>[0],
): Promise<FeedbackSendResult> {
  const { segmentId, source, rating, correction, byokKey } = params;
  try {
    const resp = await ctx.fetchFn(`${ctx.apiBaseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(byokKey ?? ctx.getActiveByokKey()),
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
}

export async function executeFetchUsageSummary(
  ctx: RestClientContext,
  byokKey?: string | null,
  signal?: AbortSignal,
): Promise<{ summary: UsageSummary; serverKeyConfigured: boolean; aborted?: boolean }> {
  const mode: 'demo' | 'byok' = byokKey ? 'byok' : 'demo';
  if (!signal?.aborted) {
    try {
      const resp = await ctx.fetchFn(`${ctx.apiBaseUrl}/api/usage-summary`, {
        headers: buildAuthHeaders(byokKey),
        ...(signal ? { signal } : {}),
      });
      const contentType = resp.headers.get('content-type') ?? '';
      if (resp.ok && contentType.includes('application/json')) {
        const data = (await resp.json()) as {
          demoWindow?: UsageSummary['demoWindow'];
          accountRolling30d?: UsageSummary['accountRolling30d'];
          signSpeakKeyConfigured?: boolean;
        };
        if (data.demoWindow && data.accountRolling30d) {
          const configured = data.signSpeakKeyConfigured ?? false;
          return {
            serverKeyConfigured: configured,
            summary: {
              mode,
              available: true,
              signSpeakKeyConfigured: configured,
              liveSessionSeconds: 0,
              demoWindow: data.demoWindow,
              accountRolling30d: data.accountRolling30d,
            },
          };
        }
      }
    } catch {
      // Worker offline or aborted — return honest unavailable telemetry matching policy caps
    }
  }

  return {
    serverKeyConfigured: false,
    ...(signal?.aborted ? { aborted: true } : {}),
    summary: {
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
    },
  };
}

export async function executeExportVoiceoverMp3(
  ctx: RestClientContext,
  params: Parameters<SightlineEngineAdapter['exportVoiceoverMp3']>[0],
): Promise<Blob> {
  const { exhibitSlug, segments, byokKey } = params;
  const result = await exportTimedVoiceoverMp3(
    {
      exhibitSlug: exhibitSlug ?? 'sightline-exhibit',
      segments,
      voice: 'default-female',
      language: 'en',
    },
    {
      apiBaseUrl: ctx.apiBaseUrl,
      fetchFn: ctx.fetchFn,
      byokKeyProvider: () => byokKey ?? ctx.getActiveByokKey(),
    },
  );
  return result.blob;
}
