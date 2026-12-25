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
import type { SessionActionContext } from './session-actions';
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
 * translation cache, and BYOK budget slice (heavy async actions lazy-loaded via session-actions.ts).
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

  const actionCtxRef = useRef<SessionActionContext>(null as unknown as SessionActionContext);

  const startLiveSession = useCallback(
    async (
      overrideSource?: VideoSourceMode,
      overrideStageMode?: StageMode,
      options?: { forceIncludeAsr?: boolean },
    ) => {
      const mod = await import('./session-actions');
      await mod.runStartLiveSession(actionCtxRef.current, overrideSource, overrideStageMode, options);
    },
    [],
  );

  actionCtxRef.current = {
    activeExhibit,
    activePin,
    guardrail,
    activeGlossaryHint,
    avatarSubject,
    slgBacking,
    contrastMode,
    videoSource,
    micActive,
    byokKey,
    usageSummary,
    stageModeRef,
    enginePhaseRef,
    engineOriginRef,
    engineInputSecsRef,
    biometricConsentedRef,
    activeSessionModalitiesRef,
    webcamStreamRef,
    micStreamRef,
    pinRenderTimerRef,
    sessionStartMsRef,
    sessionPinsVisitedRef,
    sessionGazeRefinementsRef,
    sessionSegmentsCountRef,
    setEngineState,
    setWebcamStream,
    setVideoSource,
    setStageMode,
    setMicActive,
    setManualSigningActive,
    setPendingConsentAction,
    setConsentOpen,
    openSessionReceipt,
    stopWebcam,
    stopHearingMic,
    refreshUsageSummary,
    startLiveSession,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  };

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
    const mod = await import('./session-actions');
    await mod.runToggleHearingMic(actionCtxRef.current);
  }, []);

  const requestWebcamSource = useCallback(async () => {
    const mod = await import('./session-actions');
    await mod.runRequestWebcamSource(actionCtxRef.current);
  }, []);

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

  const endLiveSession = useCallback(async (options?: { skipReceipt?: boolean }) => {
    const mod = await import('./session-actions');
    await mod.runEndLiveSession(actionCtxRef.current, options);
  }, []);

  const cancelConnectingSession = useCallback(async () => {
    await endLiveSession({ skipReceipt: true });
    setPoliteAnnouncement('Canceled live session connection.');
  }, [endLiveSession, setPoliteAnnouncement]);

  const openAskInAsl = useCallback(async (source: VideoSourceMode) => {
    const mod = await import('./session-actions');
    await mod.runOpenAskInAsl(actionCtxRef.current, source);
  }, []);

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
