import { useCallback, useEffect, useRef, useState } from 'react';
import { evaluateSafetyGuardrail, getSightlineEngine } from './engine-bridge';
import type {
  EngineSessionSnapshot,
  ExhibitAsset,
  GuardrailResult,
  PinThreadMessage,
  SpatialPin,
  StageMode,
  TargetLanguage,
  ThreadAuthorRole,
  ThreadSourceModality,
  TranscriptSegment,
  VideoSourceMode,
} from './types';

export interface UseInteractionSliceParams {
  activeExhibit: ExhibitAsset;
  activePin: SpatialPin;
  activeSegments: TranscriptSegment[];
  activeCaptionText: string;
  activeGlossaryHint: string;
  guardrail: GuardrailResult;
  byokKey: string | null;
  targetLanguage: TargetLanguage;
  micActive: boolean;
  enginePhaseRef: React.MutableRefObject<EngineSessionSnapshot['phase']>;
  engineOriginRef: React.MutableRefObject<EngineSessionSnapshot['sessionOrigin']>;
  sessionGazeRefinementsRef: React.MutableRefObject<number>;
  sessionSegmentsCountRef: React.MutableRefObject<number>;
  setEngineState: React.Dispatch<React.SetStateAction<EngineSessionSnapshot>>;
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
  startLiveSession: (
    overrideSource?: VideoSourceMode,
    overrideStageMode?: StageMode,
    options?: { forceIncludeAsr?: boolean },
  ) => Promise<void>;
  setHearingReplyDraft: (val: string) => void;
  setReplyTrayOpen: (val: boolean) => void;
  setAssertiveAnnouncement: (msg: string) => void;
  setPoliteAnnouncement: (msg: string) => void;
}

/**
 * Thin Dual-Pass Gaze, Karaoke TTS, Hearing Reply, Pin Q&A, and Feedback hook delegating
 * heavy async flows lazily to interaction-actions.ts so initial index.js stays < 195 kB.
 */
export function useInteractionSlice(params: UseInteractionSliceParams) {
  const {
    activeExhibit,
    activePin,
    guardrail,
    byokKey,
    enginePhaseRef,
    sessionSegmentsCountRef,
    setEngineState,
    commitExhibitMutation,
    startLiveSession,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  } = params;

  const [activeGlossaryTerm, setActiveGlossaryTerm] = useState<string | null>(null);
  const gazeAbortRef = useRef<AbortController | null>(null);
  const glossaryClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ctxRef = useRef({ ...params, gazeAbortRef });
  ctxRef.current = { ...params, gazeAbortRef };

  useEffect(() => {
    return () => {
      if (glossaryClearTimerRef.current) clearTimeout(glossaryClearTimerRef.current);
    };
  }, []);

  const clearGlossaryHighlight = useCallback(() => {
    if (glossaryClearTimerRef.current) {
      clearTimeout(glossaryClearTimerRef.current);
      glossaryClearTimerRef.current = null;
    }
    setActiveGlossaryTerm(null);
  }, []);

  const triggerGazeRefinement = useCallback(async () => {
    const mod = await import('./interaction-actions');
    await mod.runTriggerGazeRefinement(ctxRef.current);
  }, []);

  const cancelGazeRefinement = useCallback(
    (jobId?: string) => {
      gazeAbortRef.current?.abort();
      if (jobId) void getSightlineEngine().cancelGazeJob(jobId, byokKey);
    },
    [byokKey],
  );

  const acceptGazeAnnotation = useCallback(
    (annotationId: string) => {
      const ann = activePin.annotations.find((a) => a.id === annotationId);
      if (!ann || !ann.gazeText) return;
      commitExhibitMutation((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) =>
                  p.id === activePin.id
                    ? {
                        ...p,
                        signingScript: ann.gazeText!,
                        annotations: p.annotations.map((a) =>
                          a.id === annotationId
                            ? { ...a, activeText: ann.gazeText!, status: 'gaze_accepted' }
                            : a,
                        ),
                      }
                    : p,
                ),
              }
            : e,
        ),
      );
      setPoliteAnnouncement('Accepted IRIS 5 Gaze refined transcript.');
    },
    [activeExhibit.id, activePin, commitExhibitMutation, setPoliteAnnouncement],
  );

  const revertGazeAnnotation = useCallback(
    (annotationId: string) => {
      const ann = activePin.annotations.find((a) => a.id === annotationId);
      if (!ann) return;
      commitExhibitMutation((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) =>
                  p.id === activePin.id
                    ? {
                        ...p,
                        signingScript: ann.glanceText,
                        annotations: p.annotations.map((a) =>
                          a.id === annotationId
                            ? { ...a, activeText: ann.glanceText, status: 'gaze_reverted' }
                            : a,
                        ),
                      }
                    : p,
                ),
              }
            : e,
        ),
      );
      setPoliteAnnouncement('Reverted to live Glance draft.');
    },
    [activeExhibit.id, activePin, commitExhibitMutation, setPoliteAnnouncement],
  );

  const pinCurrentAnnotation = useCallback(() => {
    void import('./interaction-actions').then((mod) => mod.runPinCurrentAnnotation(ctxRef.current));
  }, []);

  const playKaraokeTts = useCallback(async (textOverride?: string) => {
    const mod = await import('./interaction-actions');
    await mod.runPlayKaraokeTts(ctxRef.current, textOverride);
  }, []);

  const stopKaraokeTts = useCallback(() => {
    getSightlineEngine().stopKaraoke();
    setEngineState((prev) => ({
      ...prev,
      isSpeakingTts: false,
      ttsOrigin: 'idle',
      activeKaraokeWordIndex: -1,
    }));
  }, [setEngineState]);

  const submitHearingReply = useCallback(
    async (replyText: string, options?: { saveToPinThread?: boolean }) => {
      const mod = await import('./interaction-actions');
      await mod.runSubmitHearingReply(ctxRef.current, replyText, options);
    },
    [],
  );

  const signGlossaryTerm = useCallback(
    async (term: string, options?: { startSessionIfIdle?: boolean }) => {
      const clean = term.trim();
      if (!clean) return;
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Glossary signing blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const check = evaluateSafetyGuardrail([clean]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return;
      }

      setActiveGlossaryTerm(clean);
      if (glossaryClearTimerRef.current) clearTimeout(glossaryClearTimerRef.current);
      glossaryClearTimerRef.current = setTimeout(() => setActiveGlossaryTerm(null), 4200);

      const isCurrentlyLive =
        enginePhaseRef.current === 'active' || enginePhaseRef.current === 'admitted';
      if (!isCurrentlyLive && options?.startSessionIfIdle) {
        await startLiveSession(undefined, 'explore');
      }

      await getSightlineEngine().renderAvatarScript(`${clean}.`);
      sessionSegmentsCountRef.current += 1;
      setEngineState((prev) => ({ ...prev, slgState: 'signing' }));
      setPoliteAnnouncement(`Signing glossary term ${clean} on the spatial ASL avatar.`);
    },
    [
      guardrail,
      enginePhaseRef,
      startLiveSession,
      sessionSegmentsCountRef,
      setEngineState,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
  );

  const addPinThreadMessage = useCallback(
    async (msgParams: {
      pinId?: string;
      authorRole: ThreadAuthorRole;
      authorLabel: string;
      bodyText: string;
      sourceModality?: ThreadSourceModality;
      signOnAvatar?: boolean;
    }): Promise<boolean> => {
      const mod = await import('./interaction-actions');
      return mod.runAddPinThreadMessage(ctxRef.current, msgParams);
    },
    [],
  );

  const signThreadMessage = useCallback(async (message: PinThreadMessage) => {
    const mod = await import('./interaction-actions');
    await mod.runSignThreadMessage(ctxRef.current, message);
  }, []);

  const submitSegmentFeedback = useCallback(
    async (segmentId: string, rating: 'good' | 'bad', correction?: string) => {
      const mod = await import('./interaction-actions');
      return mod.runSubmitSegmentFeedback(ctxRef.current, segmentId, rating, correction);
    },
    [],
  );

  return {
    activeGlossaryTerm,
    clearGlossaryHighlight,
    triggerGazeRefinement,
    cancelGazeRefinement,
    acceptGazeAnnotation,
    revertGazeAnnotation,
    pinCurrentAnnotation,
    playKaraokeTts,
    stopKaraokeTts,
    submitHearingReply,
    signGlossaryTerm,
    addPinThreadMessage,
    signThreadMessage,
    submitSegmentFeedback,
  };
}
