import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSightlineEngine,
  readSessionByokKey,
  writeSessionByokKey,
} from './engine-bridge';
import { useInteractionSlice } from './interaction-slice';
import {
  INITIAL_ENGINE_SNAPSHOT,
  computeRealtimeModalities,
  enableHearingMicWithUpgrade,
  mergeEngineStatePatch,
  needsAsrSessionUpgrade,
  type EnableHearingMicDeps,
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
  TargetLanguage,
  TranscriptSegment,
  UsageSummary,
  VideoSourceMode,
} from './types';

export {
  computeRealtimeModalities,
  enableHearingMicWithUpgrade,
  mergeEngineStatePatch,
  needsAsrSessionUpgrade,
  type EnableHearingMicDeps,
};

const PIN_RENDER_DEBOUNCE_MS = 350;
const SYNTHETIC_SAMPLE_SEG_RE = /^seg_(?:noaa|westwing|ada|jwst|dna)_01$/;

export interface UseSessionSliceParams {
  activeExhibit: ExhibitAsset;
  activePin: SpatialPin;
  guardrail: GuardrailResult;
  guardrailBlockedRef: React.MutableRefObject<boolean>;
  activeGlossaryHint: string;
  avatarSubject: AvatarSubjectId;
  slgBacking: SlgBackingMode;
  contrastMode: ContrastMode;
  targetLanguage: TargetLanguage;
  setExhibits: React.Dispatch<React.SetStateAction<ExhibitAsset[]>>;
  commitExhibitMutation: (
    mutator: (prev: ExhibitAsset[]) => ExhibitAsset[],
    nextExhibitId?: string,
    nextPinId?: string,
  ) => void;
  updatePin: (
    pinId: string,
    patch: Partial<SpatialPin>,
    recordHistory?: boolean | 'debounced',
  ) => void;
  setConsentOpen: (open: boolean) => void;
  openSessionReceipt: (receipt: SessionReceiptSnapshot | null) => void;
  setHearingReplyDraft: (val: string) => void;
  setReplyTrayOpen: (val: boolean) => void;
  setAssertiveAnnouncement: (msg: string) => void;
  setPoliteAnnouncement: (msg: string) => void;
}

/**
 * Live IRIS 5 session lifecycle, connecting/receipt telemetry, webcam/mic consent,
 * translation cache, and BYOK budget slice (<620 lines).
 */
export function useSessionSlice({
  activeExhibit,
  activePin,
  guardrail,
  guardrailBlockedRef,
  activeGlossaryHint,
  avatarSubject,
  slgBacking,
  contrastMode,
  targetLanguage,
  setExhibits,
  commitExhibitMutation,
  updatePin,
  setConsentOpen,
  openSessionReceipt,
  setHearingReplyDraft,
  setReplyTrayOpen,
  setAssertiveAnnouncement,
  setPoliteAnnouncement,
}: UseSessionSliceParams) {
  const [stageMode, setStageMode] = useState<StageMode>('explore');
  const [videoSource, setVideoSource] = useState<VideoSourceMode>('sample');
  const [manualSigningActive, setManualSigningActive] = useState<boolean>(false);
  const [micActive, setMicActive] = useState<boolean>(false);
  const [biometricConsented, setBiometricConsented] = useState<boolean>(false);
  const [pendingConsentAction, setPendingConsentAction] = useState<(() => void) | null>(null);
  const [byokKey, setByokKeyState] = useState<string | null>(() => readSessionByokKey());
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);

  const [engineState, setEngineState] = useState<EngineSessionSnapshot>(INITIAL_ENGINE_SNAPSHOT);
  const [translatedCaption, setTranslatedCaption] = useState<string>('');
  const [translationOrigin, setTranslationOrigin] = useState<
    'idle' | 'live_api' | 'offline_fallback'
  >('idle');
  const [usageSummary, setUsageSummary] = useState<UsageSummary>({
    mode: byokKey ? 'byok' : 'demo',
    available: false,
    signSpeakKeyConfigured: false,
    liveSessionSeconds: 0,
    demoWindow: {
      dailyCapCr: 64,
      dailyUsedCr: 0,
      ipCapCr: 10,
      ipUsedCr: 0,
      activeSessions: 0,
      maxSessions: 2,
    },
    accountRolling30d: {
      inputSecondsUsed: 0,
      inputSecondsCap: 36000,
      creditsUsed: 0,
      creditsBudget: 400,
    },
  });

  const webcamStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const pinRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const translationCacheRef = useRef<
    Map<string, { text: string; origin: 'live_api' | 'offline_fallback' }>
  >(new Map());

  const stageModeRef = useRef<StageMode>(stageMode);
  stageModeRef.current = stageMode;
  const enginePhaseRef = useRef<EngineSessionSnapshot['phase']>(engineState.phase);
  enginePhaseRef.current = engineState.phase;
  const engineOriginRef = useRef<EngineSessionSnapshot['sessionOrigin']>(engineState.sessionOrigin);
  engineOriginRef.current = engineState.sessionOrigin;
  const engineInputSecsRef = useRef<number>(engineState.liveInputSeconds);
  engineInputSecsRef.current = engineState.liveInputSeconds;
  const biometricConsentedRef = useRef<boolean>(biometricConsented);
  biometricConsentedRef.current = biometricConsented;
  const activeSessionModalitiesRef = useRef<Array<'slr' | 'slg' | 'asr'>>([]);

  // Session lifecycle receipt metrics
  const sessionStartMsRef = useRef<number>(0);
  const sessionPinsVisitedRef = useRef<Set<string>>(new Set());
  const sessionGazeRefinementsRef = useRef<number>(0);
  const sessionSegmentsCountRef = useRef<number>(0);

  const sessionConnecting =
    engineState.phase === 'minting' ||
    engineState.phase === 'connecting' ||
    engineState.phase === 'waiting' ||
    engineState.phase === 'admitted';

  useEffect(() => {
    return () => {
      if (pinRenderTimerRef.current) clearTimeout(pinRenderTimerRef.current);
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (sessionStartMsRef.current > 0 || engineState.sessionOrigin !== 'idle') {
      sessionPinsVisitedRef.current.add(activePin.id);
    }
  }, [activePin.id, engineState.sessionOrigin]);

  const refreshUsageSummary = useCallback(
    async (overrideKey?: string | null) => {
      const key = overrideKey !== undefined ? overrideKey : byokKey;
      const summary = await getSightlineEngine().fetchUsageSummary(key);
      setUsageSummary(summary);
    },
    [byokKey],
  );

  useEffect(() => {
    void refreshUsageSummary();
  }, [refreshUsageSummary]);

  const activeSegments: TranscriptSegment[] = useMemo(() => {
    if (stageMode === 'explore') {
      const hearingReplySegments = engineState.segments.filter(
        (seg) => seg.source === 'asr_realtime',
      );
      if (hearingReplySegments.length > 0) return hearingReplySegments;
      return [
        {
          id: `seg_pin_${activePin.id}`,
          text: activePin.signingScript,
          state: 'final',
          source: 'avatar_script',
          feedbackEligible: false,
        },
      ];
    }

    if (engineState.segments.length > 0) {
      return engineState.segments.map((seg) =>
        SYNTHETIC_SAMPLE_SEG_RE.test(seg.id) && engineState.sessionOrigin !== 'live_api'
          ? { ...seg, feedbackEligible: false }
          : seg,
      );
    }
    return [
      {
        id: `seg_pin_${activePin.id}`,
        text: activePin.signingScript,
        state: 'final',
        source: 'avatar_script',
        feedbackEligible: false,
      },
    ];
  }, [stageMode, engineState.segments, engineState.sessionOrigin, activePin]);

  const activeCaptionText = useMemo(
    () => activeSegments.map((s) => s.text).join(' ').trim(),
    [activeSegments],
  );

  useEffect(() => {
    if (engineState.segments.length > 0) {
      sessionSegmentsCountRef.current = Math.max(
        sessionSegmentsCountRef.current,
        engineState.segments.length,
      );
    }
  }, [engineState.segments.length]);

  useEffect(() => {
    if (targetLanguage === 'en' || !activeCaptionText || guardrail.blocked) {
      setTranslatedCaption('');
      setTranslationOrigin('idle');
      return;
    }

    const cacheKey = `${targetLanguage}::${activeCaptionText}`;
    const cached = translationCacheRef.current.get(cacheKey);
    if (cached) {
      setTranslatedCaption(cached.text);
      setTranslationOrigin(cached.origin);
      return;
    }

    let cancelled = false;
    void Promise.all([
      import('../exhibits/offline-translations'),
      getSightlineEngine().translateText({ text: activeCaptionText, targetLanguage, byokKey }),
    ]).then(([translationsMod, result]) => {
      if (cancelled) return;
      const offlineHit = translationsMod.OFFLINE_TRANSLATIONS[activePin.id]?.[targetLanguage];
      if (result.origin === 'live_api' && result.text) {
        translationCacheRef.current.set(cacheKey, { text: result.text, origin: 'live_api' });
        setTranslatedCaption(result.text);
        setTranslationOrigin('live_api');
      } else if (offlineHit) {
        translationCacheRef.current.set(cacheKey, {
          text: offlineHit,
          origin: 'offline_fallback',
        });
        setTranslatedCaption(offlineHit);
        setTranslationOrigin('offline_fallback');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeCaptionText,
    activePin.id,
    activePin.signingScript,
    targetLanguage,
    byokKey,
    guardrail.blocked,
  ]);

  const stopWebcam = useCallback(() => {
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
    }
  }, []);

  const stopHearingMic = useCallback(async () => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setMicActive(false);
    const engine = getSightlineEngine();
    await engine.attachAudioTrack?.(null);
    engine.setAsrMuted(true);
    setEngineState((prev) => ({ ...prev, asrMuted: true }));
  }, []);

  const startLiveSession = useCallback(
    async (
      overrideSource?: VideoSourceMode,
      overrideStageMode?: StageMode,
      options?: { forceIncludeAsr?: boolean },
    ) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${guardrail.policyClause}.`,
        );
        return;
      }

      const targetMode = overrideStageMode ?? stageModeRef.current;
      const source = overrideSource ?? videoSource;
      if (targetMode === 'bidirectional' && source === 'webcam' && !biometricConsentedRef.current) {
        setPendingConsentAction(() => () => {
          void startLiveSession('webcam', 'bidirectional', options);
        });
        setConsentOpen(true);
        return;
      }

      if (sessionStartMsRef.current === 0) {
        sessionStartMsRef.current = Date.now();
        sessionPinsVisitedRef.current = new Set([activePin.id]);
        sessionGazeRefinementsRef.current = 0;
        sessionSegmentsCountRef.current = 1;
      }

      const localSampleSegments: TranscriptSegment[] = (
        activeExhibit.sampleSegments ?? [
          {
            id: `seg_local_${Date.now()}`,
            text: activeExhibit.sampleDraftText ?? activePin.signingScript,
            state: 'final',
            source: 'slr_realtime',
            feedbackEligible: false,
            startSec: 0,
            endSec: 4.2,
          },
        ]
      ).map((seg) => ({ ...seg, feedbackEligible: false }));

      const liveAudioTrack = micStreamRef.current?.getAudioTracks()[0] ?? null;
      const activeModalities = computeRealtimeModalities(
        targetMode,
        Boolean(liveAudioTrack),
        Boolean(options?.forceIncludeAsr),
      );
      activeSessionModalitiesRef.current = activeModalities;

      if (targetMode === 'explore') {
        setEngineState((prev) => ({
          ...prev,
          segments: prev.segments.filter(
            (seg) => seg.source !== 'slr_realtime' && seg.source !== 'slr_batch',
          ),
        }));
      }

      await getSightlineEngine().startRealtimeSession(
        {
          avatar: avatarSubject,
          slgBackground: slgBacking,
          stageBgHex: contrastMode === 'theater' ? '#000000' : '#11151e',
          asrHint: activeGlossaryHint,
          initialScript: activePin.signingScript,
          videoSource: source,
          sampleVideoUrl: activeExhibit.sampleVideo,
          sampleVideoCrop: activeExhibit.sampleVideo?.includes('noaa-lightning-asl')
            ? 'noaa'
            : 'center',
          webcamStream:
            targetMode === 'bidirectional' && source === 'webcam' ? webcamStreamRef.current : null,
          audioTrack: liveAudioTrack,
          byokKey,
          modalities: activeModalities,
        },
        {
          onState: (patch) => {
            setEngineState((prev) =>
              mergeEngineStatePatch(prev, patch, targetMode, localSampleSegments),
            );
          },
        },
      );

      if (liveAudioTrack) {
        setEngineState((prev) => ({ ...prev, asrMuted: false }));
      }
      setPoliteAnnouncement('Spatial ASL stage session updated.');
    },
    [
      guardrail,
      videoSource,
      activeExhibit,
      activePin.id,
      activePin.signingScript,
      avatarSubject,
      slgBacking,
      contrastMode,
      activeGlossaryHint,
      byokKey,
      setConsentOpen,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
  );

  const interactions = useInteractionSlice({
    activeExhibit,
    activePin,
    activeSegments,
    activeCaptionText,
    activeGlossaryHint,
    guardrail,
    byokKey,
    targetLanguage,
    micActive,
    enginePhaseRef,
    engineOriginRef,
    sessionGazeRefinementsRef,
    sessionSegmentsCountRef,
    setEngineState,
    setExhibits,
    commitExhibitMutation,
    updatePin,
    startLiveSession,
    setHearingReplyDraft,
    setReplyTrayOpen,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  });

  const resetOnExhibitSwitch = useCallback(() => {
    if (pinRenderTimerRef.current) {
      clearTimeout(pinRenderTimerRef.current);
      pinRenderTimerRef.current = null;
    }
    interactions.clearGlossaryHighlight();
    setEngineState((prev) => ({ ...prev, segments: [], activeKaraokeWordIndex: -1 }));
  }, [interactions.clearGlossaryHighlight]);

  const handlePinSelectedLive = useCallback(
    (target: SpatialPin) => {
      interactions.clearGlossaryHighlight();
      const canRenderLive =
        (enginePhaseRef.current === 'admitted' || enginePhaseRef.current === 'active') &&
        !guardrailBlockedRef.current;

      if (!canRenderLive) return;
      if (pinRenderTimerRef.current) clearTimeout(pinRenderTimerRef.current);
      sessionSegmentsCountRef.current += 1;
      setEngineState((prev) => ({
        ...prev,
        slgState: 'signing',
        segments: [
          {
            id: `seg_pin_${target.id}`,
            text: target.signingScript,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
      }));

      pinRenderTimerRef.current = setTimeout(() => {
        pinRenderTimerRef.current = null;
        if (guardrailBlockedRef.current) return;
        void getSightlineEngine().renderAvatarScript(target.signingScript);
      }, PIN_RENDER_DEBOUNCE_MS);
    },
    [guardrailBlockedRef, interactions.clearGlossaryHighlight],
  );

  const toggleHearingMic = useCallback(async () => {
    if (micActive) {
      await stopHearingMic();
      setPoliteAnnouncement('Hearing microphone muted.');
      return;
    }
    if (guardrail.blocked) {
      setAssertiveAnnouncement(
        `${guardrail.title ?? 'Blocked domain'}: Live ASR microphone blocked under ${guardrail.policyClause}.`,
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const audioTrack = stream.getAudioTracks()[0] ?? null;
      if (!audioTrack) {
        stream.getTracks().forEach((t) => t.stop());
        setAssertiveAnnouncement('No audio track returned by microphone.');
        return;
      }
      micStreamRef.current = stream;
      setMicActive(true);
      const engine = getSightlineEngine();
      await enableHearingMicWithUpgrade({
        audioTrack,
        phase: enginePhaseRef.current,
        activeModalities: activeSessionModalitiesRef.current,
        startOrUpgradeSessionWithAsr: () =>
          startLiveSession(undefined, undefined, { forceIncludeAsr: true }),
        attachAudioTrack: (track) => engine.attachAudioTrack?.(track),
        setAsrMuted: (muted) => engine.setAsrMuted(muted),
      });
      setEngineState((prev) => ({ ...prev, asrMuted: false }));
      setPoliteAnnouncement('Hearing microphone active for Sign-Speak ASR.');
    } catch {
      setAssertiveAnnouncement(
        'Microphone access unavailable. You can still type a hearing reply below.',
      );
    }
  }, [
    micActive,
    stopHearingMic,
    guardrail,
    startLiveSession,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  ]);

  const requestWebcamSource = useCallback(async () => {
    const startCam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
          audio: false,
        });
        webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setVideoSource('webcam');
        setStageMode('bidirectional');
        const videoTrack = stream.getVideoTracks()[0] ?? null;
        if (engineOriginRef.current === 'live_api') {
          if (activeSessionModalitiesRef.current.includes('slr')) {
            await getSightlineEngine().replaceVideoTrack?.(videoTrack);
          } else {
            await startLiveSession('webcam', 'bidirectional');
          }
        }
        setPoliteAnnouncement('Webcam ready at 640 by 480.');
      } catch {
        setAssertiveAnnouncement(
          'Camera access unavailable. Switched to zero-biometric Public Domain 18s sample.',
        );
        setVideoSource('sample');
        setStageMode('bidirectional');
      }
    };

    if (!biometricConsentedRef.current) {
      setPendingConsentAction(() => startCam);
      setConsentOpen(true);
      return;
    }
    await startCam();
  }, [startLiveSession, setConsentOpen, setAssertiveAnnouncement, setPoliteAnnouncement]);

  const confirmBiometricConsent = useCallback(() => {
    biometricConsentedRef.current = true;
    setBiometricConsented(true);
    setConsentOpen(false);
    const fn = pendingConsentAction;
    setPendingConsentAction(null);
    if (fn) fn();
  }, [pendingConsentAction, setConsentOpen]);

  const chooseZeroBiometricSample = useCallback(() => {
    setConsentOpen(false);
    setPendingConsentAction(null);
    stopWebcam();
    setVideoSource('sample');
    setStageMode('bidirectional');
    if (engineOriginRef.current === 'live_api') {
      if (activeSessionModalitiesRef.current.includes('slr')) {
        void getSightlineEngine().replaceVideoTrack?.(null, activeExhibit.sampleVideo);
      } else {
        void startLiveSession('sample', 'bidirectional');
      }
    }
    setPoliteAnnouncement('Switched to zero-biometric Public Domain 18-second ASL sample.');
  }, [
    stopWebcam,
    activeExhibit.sampleVideo,
    startLiveSession,
    setConsentOpen,
    setPoliteAnnouncement,
  ]);

  const startManualSigning = useCallback(async () => {
    if (guardrail.blocked) return;
    setManualSigningActive(true);
    await getSightlineEngine().startManualSigning?.();
    setEngineState((prev) => ({ ...prev, sadState: 'signing' }));
    setPoliteAnnouncement('Manual ASL signing capture started.');
  }, [guardrail.blocked, setPoliteAnnouncement]);

  const stopManualSigning = useCallback(async () => {
    setManualSigningActive(false);
    await getSightlineEngine().stopManualSigning?.();
    setEngineState((prev) => ({ ...prev, sadState: 'idle' }));
    setPoliteAnnouncement('Finished manual ASL signing capture.');
  }, [setPoliteAnnouncement]);

  // Mandate #3: Wire post-session receipt modal on endLiveSession() with 2x2 tabular-nums stats
  const endLiveSession = useCallback(
    async (options?: { skipReceipt?: boolean }) => {
      if (pinRenderTimerRef.current) {
        clearTimeout(pinRenderTimerRef.current);
        pinRenderTimerRef.current = null;
      }

      const startedAt = sessionStartMsRef.current;
      const origin = engineOriginRef.current;
      const shouldShowReceipt = !options?.skipReceipt && (startedAt > 0 || origin !== 'idle');

      const durationSec =
        engineInputSecsRef.current > 0
          ? Math.max(1, Math.round(engineInputSecsRef.current))
          : startedAt > 0
            ? Math.max(1, Math.round((Date.now() - startedAt) / 1000))
            : 1;

      const receiptSnapshot: SessionReceiptSnapshot | null = shouldShowReceipt
        ? {
            exhibitTitle: activeExhibit.title,
            durationSec,
            pinsVisited: Math.max(1, sessionPinsVisitedRef.current.size),
            segmentsCaptured: Math.max(1, sessionSegmentsCountRef.current),
            gazeRefinements: sessionGazeRefinementsRef.current,
            creditsUsedLabel:
              origin === 'local_preview'
                ? '0.00 cr (Local)'
                : `${usageSummary.demoWindow.dailyUsedCr.toFixed(2)} / ${usageSummary.demoWindow.dailyCapCr} cr`,
            origin,
            endedAtIso: new Date().toISOString(),
          }
        : null;

      sessionStartMsRef.current = 0;
      sessionPinsVisitedRef.current.clear();
      sessionGazeRefinementsRef.current = 0;
      sessionSegmentsCountRef.current = 0;
      activeSessionModalitiesRef.current = [];
      setManualSigningActive(false);

      await getSightlineEngine().stopRealtimeSession();
      stopWebcam();
      await stopHearingMic();
      setEngineState(INITIAL_ENGINE_SNAPSHOT);

      if (receiptSnapshot) {
        openSessionReceipt(receiptSnapshot);
        void refreshUsageSummary();
      }
      setPoliteAnnouncement('Live session ended.');
    },
    [
      activeExhibit.title,
      usageSummary.demoWindow.dailyUsedCr,
      usageSummary.demoWindow.dailyCapCr,
      stopWebcam,
      stopHearingMic,
      openSessionReceipt,
      refreshUsageSummary,
      setPoliteAnnouncement,
    ],
  );

  const cancelConnectingSession = useCallback(async () => {
    await endLiveSession({ skipReceipt: true });
    setPoliteAnnouncement('Canceled live session connection.');
  }, [endLiveSession, setPoliteAnnouncement]);

  const openAskInAsl = useCallback(
    async (source: VideoSourceMode) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      if (source === 'webcam') {
        await requestWebcamSource();
        return;
      }
      stopWebcam();
      setVideoSource('sample');
      setStageMode('bidirectional');
      const phase = enginePhaseRef.current;
      const sessionRunning =
        phase === 'active' ||
        phase === 'admitted' ||
        phase === 'connecting' ||
        phase === 'minting' ||
        phase === 'waiting';
      const hasSlr = activeSessionModalitiesRef.current.includes('slr');
      if (!sessionRunning || !hasSlr) {
        await startLiveSession('sample', 'bidirectional');
      }
    },
    [guardrail, requestWebcamSource, stopWebcam, startLiveSession, setAssertiveAnnouncement],
  );

  const saveByokKey = useCallback(
    (key: string | null) => {
      writeSessionByokKey(key);
      setByokKeyState(key);
      void refreshUsageSummary(key);
      setPoliteAnnouncement(key ? 'Saved session BYOK key.' : 'Cleared session BYOK key.');
    },
    [refreshUsageSummary, setPoliteAnnouncement],
  );

  return {
    stageMode,
    stageModeRef,
    videoSource,
    webcamStream,
    engineState,
    enginePhaseRef,
    sessionConnecting,
    manualSigningActive,
    micActive,
    activeGlossaryTerm: interactions.activeGlossaryTerm,
    biometricConsented,
    byokKey,
    usageSummary,
    activeSegments,
    activeCaptionText,
    translatedCaption,
    translationOrigin,

    setStageMode,
    resetOnExhibitSwitch,
    handlePinSelectedLive,
    confirmBiometricConsent,
    chooseZeroBiometricSample,
    requestWebcamSource,
    toggleHearingMic,
    startManualSigning,
    stopManualSigning,
    startLiveSession,
    endLiveSession,
    cancelConnectingSession,
    openAskInAsl,
    triggerGazeRefinement: interactions.triggerGazeRefinement,
    cancelGazeRefinement: interactions.cancelGazeRefinement,
    acceptGazeAnnotation: interactions.acceptGazeAnnotation,
    revertGazeAnnotation: interactions.revertGazeAnnotation,
    pinCurrentAnnotation: interactions.pinCurrentAnnotation,
    playKaraokeTts: interactions.playKaraokeTts,
    stopKaraokeTts: interactions.stopKaraokeTts,
    submitHearingReply: interactions.submitHearingReply,
    signGlossaryTerm: interactions.signGlossaryTerm,
    addPinThreadMessage: interactions.addPinThreadMessage,
    signThreadMessage: interactions.signThreadMessage,
    submitSegmentFeedback: interactions.submitSegmentFeedback,
    saveByokKey,
    refreshUsageSummary,
  };
}
