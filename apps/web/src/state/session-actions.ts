import { getSightlineEngine } from './engine-bridge';
import {
  INITIAL_ENGINE_SNAPSHOT,
  computeRealtimeModalities,
  enableHearingMicWithUpgrade,
  mergeEngineStatePatch,
} from './session-helpers';
import type {
  AvatarSubjectId,
  ContrastMode,
  EngineSessionSnapshot,
  ExhibitAsset,
  GuardrailResult,
  SessionReceiptSnapshot,
  SlgBackingMode,
  SpatialPin,
  StageMode,
  TranscriptSegment,
  UsageSummary,
  VideoSourceMode,
} from './types';

export interface SessionActionContext {
  activeExhibit: ExhibitAsset;
  activePin: SpatialPin;
  guardrail: GuardrailResult;
  activeGlossaryHint: string;
  avatarSubject: AvatarSubjectId;
  slgBacking: SlgBackingMode;
  contrastMode: ContrastMode;
  videoSource: VideoSourceMode;
  micActive: boolean;
  byokKey: string | null;
  usageSummary: UsageSummary;
  stageModeRef: React.MutableRefObject<StageMode>;
  enginePhaseRef: React.MutableRefObject<EngineSessionSnapshot['phase']>;
  engineOriginRef: React.MutableRefObject<EngineSessionSnapshot['sessionOrigin']>;
  engineInputSecsRef: React.MutableRefObject<number>;
  biometricConsentedRef: React.MutableRefObject<boolean>;
  activeSessionModalitiesRef: React.MutableRefObject<Array<'slr' | 'slg' | 'asr'>>;
  webcamStreamRef: React.MutableRefObject<MediaStream | null>;
  micStreamRef: React.MutableRefObject<MediaStream | null>;
  pinRenderTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  sessionStartMsRef: React.MutableRefObject<number>;
  sessionPinsVisitedRef: React.MutableRefObject<Set<string>>;
  sessionGazeRefinementsRef: React.MutableRefObject<number>;
  sessionSegmentsCountRef: React.MutableRefObject<number>;
  setEngineState: React.Dispatch<React.SetStateAction<EngineSessionSnapshot>>;
  setWebcamStream: React.Dispatch<React.SetStateAction<MediaStream | null>>;
  setVideoSource: React.Dispatch<React.SetStateAction<VideoSourceMode>>;
  setStageMode: React.Dispatch<React.SetStateAction<StageMode>>;
  setMicActive: React.Dispatch<React.SetStateAction<boolean>>;
  setManualSigningActive: React.Dispatch<React.SetStateAction<boolean>>;
  setPendingConsentAction: React.Dispatch<React.SetStateAction<(() => void) | null>>;
  setConsentOpen: (open: boolean) => void;
  openSessionReceipt: (receipt: SessionReceiptSnapshot | null) => void;
  stopWebcam: () => void;
  stopHearingMic: () => Promise<void>;
  refreshUsageSummary: (overrideKey?: string | null) => Promise<void>;
  startLiveSession: (
    overrideSource?: VideoSourceMode,
    overrideStageMode?: StageMode,
    options?: { forceIncludeAsr?: boolean },
  ) => Promise<void>;
  setAssertiveAnnouncement: (msg: string) => void;
  setPoliteAnnouncement: (msg: string) => void;
}

export async function runStartLiveSession(
  ctx: SessionActionContext,
  overrideSource?: VideoSourceMode,
  overrideStageMode?: StageMode,
  options?: { forceIncludeAsr?: boolean },
): Promise<void> {
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${ctx.guardrail.policyClause}.`,
    );
    return;
  }

  const targetMode = overrideStageMode ?? ctx.stageModeRef.current;
  const source = overrideSource ?? ctx.videoSource;
  if (targetMode === 'bidirectional' && source === 'webcam' && !ctx.biometricConsentedRef.current) {
    ctx.setPendingConsentAction(() => () => {
      void ctx.startLiveSession('webcam', 'bidirectional', options);
    });
    ctx.setConsentOpen(true);
    return;
  }

  if (ctx.sessionStartMsRef.current === 0) {
    ctx.sessionStartMsRef.current = Date.now();
    ctx.sessionPinsVisitedRef.current = new Set([ctx.activePin.id]);
    ctx.sessionGazeRefinementsRef.current = 0;
    ctx.sessionSegmentsCountRef.current = 1;
  }

  const localSampleSegments: TranscriptSegment[] = (
    ctx.activeExhibit.sampleSegments ?? [
      {
        id: `seg_local_${Date.now()}`,
        text: ctx.activeExhibit.sampleDraftText ?? ctx.activePin.signingScript,
        state: 'final',
        source: 'slr_realtime',
        feedbackEligible: false,
        startSec: 0,
        endSec: 4.2,
      },
    ]
  ).map((seg) => ({ ...seg, feedbackEligible: false }));

  const liveAudioTrack = ctx.micStreamRef.current?.getAudioTracks()[0] ?? null;
  const activeModalities = computeRealtimeModalities(
    targetMode,
    Boolean(liveAudioTrack),
    Boolean(options?.forceIncludeAsr),
  );
  ctx.activeSessionModalitiesRef.current = activeModalities;

  if (targetMode === 'explore') {
    ctx.setEngineState((prev) => ({
      ...prev,
      segments: prev.segments.filter(
        (seg) => seg.source !== 'slr_realtime' && seg.source !== 'slr_batch',
      ),
    }));
  }

  await getSightlineEngine().startRealtimeSession(
    {
      avatar: ctx.avatarSubject,
      slgBackground: ctx.slgBacking,
      stageBgHex: ctx.contrastMode === 'theater' ? '#000000' : '#11151e',
      asrHint: ctx.activeGlossaryHint,
      initialScript: ctx.activePin.signingScript,
      videoSource: source,
      sampleVideoUrl: ctx.activeExhibit.sampleVideo,
      sampleVideoCrop: ctx.activeExhibit.sampleVideo?.includes('noaa-lightning-asl')
        ? 'noaa'
        : 'center',
      webcamStream:
        targetMode === 'bidirectional' && source === 'webcam' ? ctx.webcamStreamRef.current : null,
      audioTrack: liveAudioTrack,
      byokKey: ctx.byokKey,
      modalities: activeModalities,
    },
    {
      onState: (patch) => {
        ctx.setEngineState((prev) =>
          mergeEngineStatePatch(prev, patch, targetMode, localSampleSegments),
        );
      },
    },
  );

  if (liveAudioTrack) {
    ctx.setEngineState((prev) => ({ ...prev, asrMuted: false }));
  }
  ctx.setPoliteAnnouncement('Spatial ASL stage session updated.');
}

export async function runToggleHearingMic(ctx: SessionActionContext): Promise<void> {
  if (ctx.micActive) {
    await ctx.stopHearingMic();
    ctx.setPoliteAnnouncement('Hearing microphone muted.');
    return;
  }
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Live ASR microphone blocked under ${ctx.guardrail.policyClause}.`,
    );
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const audioTrack = stream.getAudioTracks()[0] ?? null;
    if (!audioTrack) {
      stream.getTracks().forEach((t) => t.stop());
      ctx.setAssertiveAnnouncement('No audio track returned by microphone.');
      return;
    }
    ctx.micStreamRef.current = stream;
    ctx.setMicActive(true);
    const engine = getSightlineEngine();
    await enableHearingMicWithUpgrade({
      audioTrack,
      phase: ctx.enginePhaseRef.current,
      activeModalities: ctx.activeSessionModalitiesRef.current,
      startOrUpgradeSessionWithAsr: () =>
        ctx.startLiveSession(undefined, undefined, { forceIncludeAsr: true }),
      attachAudioTrack: (track) => engine.attachAudioTrack?.(track),
      setAsrMuted: (muted) => engine.setAsrMuted(muted),
    });
    ctx.setEngineState((prev) => ({ ...prev, asrMuted: false }));
    ctx.setPoliteAnnouncement('Hearing microphone active for Sign-Speak ASR.');
  } catch {
    ctx.setAssertiveAnnouncement(
      'Microphone access unavailable. You can still type a hearing reply below.',
    );
  }
}

export async function runRequestWebcamSource(ctx: SessionActionContext): Promise<void> {
  const startCam = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      ctx.webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      ctx.webcamStreamRef.current = stream;
      ctx.setWebcamStream(stream);
      ctx.setVideoSource('webcam');
      ctx.setStageMode('bidirectional');
      const videoTrack = stream.getVideoTracks()[0] ?? null;
      if (ctx.engineOriginRef.current === 'live_api') {
        if (ctx.activeSessionModalitiesRef.current.includes('slr')) {
          await getSightlineEngine().replaceVideoTrack?.(videoTrack);
        } else {
          await ctx.startLiveSession('webcam', 'bidirectional');
        }
      }
      ctx.setPoliteAnnouncement('Webcam ready at 640 by 480.');
    } catch {
      ctx.setAssertiveAnnouncement(
        'Camera access unavailable. Switched to zero-biometric Public Domain 18s sample.',
      );
      ctx.setVideoSource('sample');
      ctx.setStageMode('bidirectional');
    }
  };

  if (!ctx.biometricConsentedRef.current) {
    ctx.setPendingConsentAction(() => startCam);
    ctx.setConsentOpen(true);
    return;
  }
  await startCam();
}

export async function runEndLiveSession(
  ctx: SessionActionContext,
  options?: { skipReceipt?: boolean },
): Promise<void> {
  if (ctx.pinRenderTimerRef.current) {
    clearTimeout(ctx.pinRenderTimerRef.current);
    ctx.pinRenderTimerRef.current = null;
  }

  const startedAt = ctx.sessionStartMsRef.current;
  const origin = ctx.engineOriginRef.current;
  const shouldShowReceipt = !options?.skipReceipt && (startedAt > 0 || origin !== 'idle');

  const durationSec =
    ctx.engineInputSecsRef.current > 0
      ? Math.max(1, Math.round(ctx.engineInputSecsRef.current))
      : startedAt > 0
        ? Math.max(1, Math.round((Date.now() - startedAt) / 1000))
        : 1;

  const receiptSnapshot: SessionReceiptSnapshot | null = shouldShowReceipt
    ? {
        exhibitTitle: ctx.activeExhibit.title,
        durationSec,
        pinsVisited: Math.max(1, ctx.sessionPinsVisitedRef.current.size),
        segmentsCaptured: Math.max(1, ctx.sessionSegmentsCountRef.current),
        gazeRefinements: ctx.sessionGazeRefinementsRef.current,
        creditsUsedLabel:
          origin === 'local_preview'
            ? '0.00 cr (Local)'
            : `${ctx.usageSummary.demoWindow.dailyUsedCr.toFixed(2)} / ${ctx.usageSummary.demoWindow.dailyCapCr} cr`,
        origin,
        endedAtIso: new Date().toISOString(),
      }
    : null;

  ctx.sessionStartMsRef.current = 0;
  ctx.sessionPinsVisitedRef.current.clear();
  ctx.sessionGazeRefinementsRef.current = 0;
  ctx.sessionSegmentsCountRef.current = 0;
  ctx.activeSessionModalitiesRef.current = [];
  ctx.setManualSigningActive(false);

  await getSightlineEngine().stopRealtimeSession();
  ctx.stopWebcam();
  await ctx.stopHearingMic();
  ctx.setEngineState(INITIAL_ENGINE_SNAPSHOT);

  if (receiptSnapshot) {
    ctx.openSessionReceipt(receiptSnapshot);
    void ctx.refreshUsageSummary();
  }
  ctx.setPoliteAnnouncement('Live session ended.');
}

export async function runOpenAskInAsl(
  ctx: SessionActionContext,
  source: VideoSourceMode,
): Promise<void> {
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${ctx.guardrail.policyClause}.`,
    );
    return;
  }
  if (source === 'webcam') {
    await runRequestWebcamSource(ctx);
    return;
  }
  ctx.stopWebcam();
  ctx.setVideoSource('sample');
  ctx.setStageMode('bidirectional');
  const phase = ctx.enginePhaseRef.current;
  const sessionRunning =
    phase === 'active' ||
    phase === 'admitted' ||
    phase === 'connecting' ||
    phase === 'minting' ||
    phase === 'waiting';
  const hasSlr = ctx.activeSessionModalitiesRef.current.includes('slr');
  if (!sessionRunning || !hasSlr) {
    await runStartLiveSession(ctx, 'sample', 'bidirectional');
  }
}
