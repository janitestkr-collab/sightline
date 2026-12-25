import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BYOK_KEY_REGEX,
  computeWordDiff,
  evaluateSafetyGuardrail,
  getSightlineEngine,
} from './engine-bridge';
import type {
  EngineSessionSnapshot,
  ExhibitAsset,
  GuardrailResult,
  PinAnnotation,
  PinThreadMessage,
  SpatialPin,
  StageMode,
  TargetLanguage,
  ThreadAuthorRole,
  ThreadSourceModality,
  TranscriptSegment,
  VideoSourceMode,
} from './types';
import { getV2Engines } from './v2-engine-registry';

const EMBEDDED_BYOK_KEY_RE = /\bs8k_(?:sk|pk)_[A-Za-z0-9_-]{8,}\b/;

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
 * Dual-Pass Gaze refinement, Karaoke TTS, Hearing Reply, Glossary signing,
 * Pin Q&A threads, and Segment Feedback slice (<550 lines).
 */
export function useInteractionSlice({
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
}: UseInteractionSliceParams) {
  const [activeGlossaryTerm, setActiveGlossaryTerm] = useState<string | null>(null);
  const gazeAbortRef = useRef<AbortController | null>(null);
  const glossaryClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    if (guardrail.blocked) {
      setAssertiveAnnouncement('Cannot run IRIS 5 Gaze while banned-domain guardrail is active.');
      return;
    }

    gazeAbortRef.current?.abort();
    const controller = new AbortController();
    gazeAbortRef.current = controller;

    const liveSlrText = activeSegments
      .filter((s) => s.source === 'slr_realtime' || s.source === 'slr_batch')
      .map((s) => s.text)
      .join(' ')
      .trim();

    const glanceDraft =
      (engineOriginRef.current === 'live_api' && liveSlrText) ||
      activeExhibit.sampleDraftText ||
      liveSlrText ||
      activePin.signingScript;

    const annotationId = `ann_${Date.now()}`;
    const pendingAnnotation: PinAnnotation = {
      id: annotationId,
      createdAt: new Date().toISOString(),
      glanceText: glanceDraft,
      activeText: glanceDraft,
      status: 'refining',
      segments: activeSegments,
    };

    updatePin(activePin.id, { annotations: [pendingAnnotation, ...activePin.annotations] }, false);
    setPoliteAnnouncement('Refining ASL transcript with IRIS 5 Gaze in the background.');

    try {
      const result = await getSightlineEngine().refineWithGaze({
        sampleVideoUrl: activeExhibit.sampleVideo,
        hint: activeGlossaryHint,
        byokKey,
        fallbackDraft: glanceDraft,
        fallbackRefined: activeExhibit.sampleRefinedText,
        signal: controller.signal,
      });

      sessionGazeRefinementsRef.current += 1;
      const diffTokens = computeWordDiff(glanceDraft, result.text);
      const completed: PinAnnotation = {
        ...pendingAnnotation,
        gazeJobId: result.jobId,
        gazeText: result.text,
        diffTokens,
        status: 'gaze_ready',
        sourceOrigin: result.origin,
        segments: result.segments.length > 0 ? result.segments : pendingAnnotation.segments,
      };

      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) =>
                  p.id === activePin.id
                    ? {
                        ...p,
                        annotations: p.annotations.map((a) =>
                          a.id === annotationId ? completed : a,
                        ),
                      }
                    : p,
                ),
              }
            : e,
        ),
      );
      setEngineState((prev) => ({
        ...prev,
        segments: result.segments.length > 0 ? result.segments : prev.segments,
      }));
      setPoliteAnnouncement(
        result.origin === 'live_api'
          ? 'Sign-Speak IRIS 5 Gaze refinement ready to review.'
          : 'Local offline editorial preview ready (Sign-Speak API not active).',
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPoliteAnnouncement('Canceled IRIS 5 Gaze refinement.');
      }
    }
  }, [
    guardrail.blocked,
    activeSegments,
    engineOriginRef,
    activeExhibit,
    activePin,
    activeGlossaryHint,
    byokKey,
    updatePin,
    sessionGazeRefinementsRef,
    setExhibits,
    setEngineState,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  ]);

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
    const latest = activePin.annotations[0];
    const text = latest?.gazeText ?? activeCaptionText;
    if (!text) return;
    const baseDraft =
      latest?.glanceText ?? activeCaptionText ?? activeExhibit.sampleDraftText ?? text;
    const pinned: PinAnnotation = {
      id: `ann_pinned_${Date.now()}`,
      createdAt: new Date().toISOString(),
      glanceText: baseDraft,
      gazeText: text,
      activeText: text,
      status: 'gaze_accepted',
      diffTokens: computeWordDiff(baseDraft, text),
      segments: activeSegments,
    };
    commitExhibitMutation((prev) =>
      prev.map((e) =>
        e.id === activeExhibit.id
          ? {
              ...e,
              pins: e.pins.map((p) =>
                p.id === activePin.id
                  ? { ...p, signingScript: text, annotations: [pinned, ...p.annotations] }
                  : p,
              ),
            }
          : e,
      ),
    );
    setPoliteAnnouncement(`Pinned ASL annotation to ${activePin.title}.`);
  }, [
    activeExhibit,
    activePin,
    activeCaptionText,
    activeSegments,
    commitExhibitMutation,
    setPoliteAnnouncement,
  ]);

  const playKaraokeTts = useCallback(
    async (textOverride?: string) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Voice confirmation blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const text = (textOverride ?? activeCaptionText).trim();
      if (!text) return;
      setEngineState((prev) => ({ ...prev, isSpeakingTts: true, activeKaraokeWordIndex: 0 }));
      await getSightlineEngine().speakKaraoke({
        text,
        byokKey,
        onOrigin: (origin) => setEngineState((prev) => ({ ...prev, ttsOrigin: origin })),
        onWordIndex: (idx) =>
          setEngineState((prev) => ({ ...prev, activeKaraokeWordIndex: idx })),
        onEnd: () =>
          setEngineState((prev) => ({
            ...prev,
            isSpeakingTts: false,
            ttsOrigin: 'idle',
            activeKaraokeWordIndex: -1,
          })),
      });
    },
    [guardrail, activeCaptionText, byokKey, setEngineState, setAssertiveAnnouncement],
  );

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
      const clean = replyText.trim();
      if (!clean) return;
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const check = evaluateSafetyGuardrail([clean]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return;
      }
      if (BYOK_KEY_REGEX.test(clean) || EMBEDDED_BYOK_KEY_RE.test(clean)) {
        setAssertiveAnnouncement('API keys cannot be sent in hearing replies.');
        return;
      }
      setHearingReplyDraft('');
      setReplyTrayOpen(false);
      await getSightlineEngine().renderAvatarScript(clean);
      sessionSegmentsCountRef.current += 1;
      setEngineState((prev) => ({
        ...prev,
        slgState: 'signing',
        segments: [
          {
            id: `seg_asr_${Date.now()}`,
            text: clean,
            state: 'final',
            source: 'asr_realtime',
            feedbackEligible: false,
          },
        ],
      }));

      if (options?.saveToPinThread) {
        const localMsg: PinThreadMessage = {
          threadId: `thr_local_${Date.now()}`,
          deckId: activeExhibit.cloudDeckId,
          pinId: activePin.id,
          authorRole: 'hearing_partner',
          authorLabel: 'Hearing Partner',
          language: targetLanguage,
          bodyText: clean,
          sourceModality: micActive ? 'asr_voice' : 'typed_reply',
          slgSigned: true,
          createdAtMs: Date.now(),
        };
        setExhibits((prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id
              ? { ...e, threads: [...(e.threads ?? []), localMsg] }
              : e,
          ),
        );
        if (activeExhibit.cloudDeckId) {
          void getV2Engines()
            .deckStore.postPinThread?.({
              deckId: activeExhibit.cloudDeckId,
              thread: {
                pinId: localMsg.pinId,
                authorRole: localMsg.authorRole,
                authorLabel: localMsg.authorLabel,
                language: localMsg.language,
                bodyText: localMsg.bodyText,
                sourceModality: localMsg.sourceModality,
                slgSigned: true,
              },
            })
            .catch(() => {});
        }
      }

      setPoliteAnnouncement(
        options?.saveToPinThread
          ? 'Sent hearing reply to the spatial ASL avatar and saved to Pin Q&A.'
          : 'Sent hearing reply to the spatial ASL avatar.',
      );
    },
    [
      guardrail,
      activeExhibit.id,
      activeExhibit.cloudDeckId,
      activePin.id,
      targetLanguage,
      micActive,
      sessionSegmentsCountRef,
      setEngineState,
      setExhibits,
      setHearingReplyDraft,
      setReplyTrayOpen,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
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
    async (params: {
      pinId?: string;
      authorRole: ThreadAuthorRole;
      authorLabel: string;
      bodyText: string;
      sourceModality?: ThreadSourceModality;
      signOnAvatar?: boolean;
    }): Promise<boolean> => {
      const bodyText = params.bodyText.trim();
      const authorLabel =
        params.authorLabel.trim() ||
        (params.authorRole === 'deaf_signer'
          ? 'Deaf Signer'
          : params.authorRole === 'hearing_partner'
            ? 'Hearing Partner'
            : 'Curator');
      if (!bodyText) return false;
      if (
        BYOK_KEY_REGEX.test(bodyText) ||
        BYOK_KEY_REGEX.test(authorLabel) ||
        EMBEDDED_BYOK_KEY_RE.test(bodyText) ||
        EMBEDDED_BYOK_KEY_RE.test(authorLabel)
      ) {
        setAssertiveAnnouncement('API keys cannot be posted into pin Q&A threads.');
        return false;
      }
      const check = evaluateSafetyGuardrail([authorLabel, bodyText]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return false;
      }

      const targetPinId = params.pinId ?? activePin.id;
      const sourceModality: ThreadSourceModality =
        params.sourceModality ??
        (params.authorRole === 'deaf_signer' ? 'slr_live' : 'typed_reply');
      const localId = `thr_local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msg: PinThreadMessage = {
        threadId: localId,
        deckId: activeExhibit.cloudDeckId,
        pinId: targetPinId,
        authorRole: params.authorRole,
        authorLabel: authorLabel.slice(0, 48),
        language: targetLanguage,
        bodyText: bodyText.slice(0, 1200),
        sourceModality,
        slgSigned: Boolean(params.signOnAvatar && !guardrail.blocked),
        createdAtMs: Date.now(),
      };

      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id ? { ...e, threads: [...(e.threads ?? []), msg] } : e,
        ),
      );

      if (params.signOnAvatar && !guardrail.blocked) {
        await getSightlineEngine().renderAvatarScript(msg.bodyText);
        sessionSegmentsCountRef.current += 1;
        setEngineState((prev) => ({ ...prev, slgState: 'signing' }));
      }

      if (activeExhibit.cloudDeckId) {
        try {
          const posted = await getV2Engines().deckStore.postPinThread?.({
            deckId: activeExhibit.cloudDeckId,
            thread: {
              pinId: msg.pinId,
              authorRole: msg.authorRole,
              authorLabel: msg.authorLabel,
              language: msg.language,
              bodyText: msg.bodyText,
              sourceModality: msg.sourceModality,
              slgSigned: msg.slgSigned,
            },
          });
          if (posted?.thread) {
            setExhibits((prev) =>
              prev.map((e) =>
                e.id === activeExhibit.id
                  ? {
                      ...e,
                      threads: (e.threads ?? []).map((t) =>
                        t.threadId === localId ? posted.thread : t,
                      ),
                    }
                  : e,
              ),
            );
          }
        } catch {
          setPoliteAnnouncement('Saved Q&A message locally (cloud deck sync offline).');
          return true;
        }
      }

      setPoliteAnnouncement(
        params.signOnAvatar
          ? `Posted message from ${msg.authorLabel} and sent to ASL avatar.`
          : `Posted message from ${msg.authorLabel} to Pin ${activePin.index} Q&A.`,
      );
      return true;
    },
    [
      activeExhibit.id,
      activeExhibit.cloudDeckId,
      activePin.id,
      activePin.index,
      targetLanguage,
      guardrail.blocked,
      sessionSegmentsCountRef,
      setEngineState,
      setExhibits,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
  );

  const signThreadMessage = useCallback(
    async (message: PinThreadMessage) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Avatar signing blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const check = evaluateSafetyGuardrail([message.bodyText]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return;
      }
      await getSightlineEngine().renderAvatarScript(message.bodyText);
      sessionSegmentsCountRef.current += 1;
      setEngineState((prev) => ({
        ...prev,
        slgState: 'signing',
        segments: [
          {
            id: `seg_thr_${message.threadId}`,
            text: message.bodyText,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
      }));
      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                threads: (e.threads ?? []).map((t) =>
                  t.threadId === message.threadId ? { ...t, slgSigned: true } : t,
                ),
              }
            : e,
        ),
      );
      setPoliteAnnouncement(`Signing message from ${message.authorLabel} on the ASL avatar.`);
    },
    [
      guardrail,
      activeExhibit.id,
      sessionSegmentsCountRef,
      setEngineState,
      setExhibits,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
  );

  const submitSegmentFeedback = useCallback(
    async (segmentId: string, rating: 'good' | 'bad', correction?: string) => {
      const seg = activeSegments.find((s) => s.id === segmentId);
      if (
        !seg ||
        !seg.feedbackEligible ||
        (seg.source !== 'slr_realtime' && seg.source !== 'slr_batch')
      ) {
        return false;
      }
      const trimmedCorrection = correction?.trim();
      if (trimmedCorrection) {
        const check = evaluateSafetyGuardrail([trimmedCorrection]);
        if (check.blocked) {
          setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
          return false;
        }
      }

      const result = await getSightlineEngine().sendFeedback({
        segmentId: seg.id,
        source: seg.source,
        rating,
        correction: trimmedCorrection || undefined,
        byokKey,
      });

      const nextText = trimmedCorrection || seg.text;
      setEngineState((prev) => ({
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === segmentId
            ? { ...s, text: nextText, feedbackSent: rating, feedbackOrigin: result.origin }
            : s,
        ),
      }));

      if (trimmedCorrection) {
        setExhibits((prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id
              ? {
                  ...e,
                  pins: e.pins.map((p) =>
                    p.id === activePin.id
                      ? {
                          ...p,
                          annotations: p.annotations.map((ann) =>
                            ann.segments.some((s) => s.id === segmentId)
                              ? {
                                  ...ann,
                                  activeText: trimmedCorrection,
                                  segments: ann.segments.map((s) =>
                                    s.id === segmentId
                                      ? {
                                          ...s,
                                          text: trimmedCorrection,
                                          feedbackSent: rating,
                                          feedbackOrigin: result.origin,
                                        }
                                      : s,
                                  ),
                                }
                              : ann,
                          ),
                        }
                      : p,
                  ),
                }
              : e,
          ),
        );
      }

      if (result.ok && result.origin === 'live_api') {
        setPoliteAnnouncement(
          rating === 'good'
            ? 'Confirmed transcript accuracy via Sign-Speak feedback API.'
            : 'Saved correction and sent feedback via Sign-Speak API.',
        );
      } else {
        setPoliteAnnouncement(
          'Saved edit locally only (Sign-Speak API offline — feedback not transmitted).',
        );
      }
      return result.ok;
    },
    [
      activeSegments,
      byokKey,
      activeExhibit.id,
      activePin.id,
      setEngineState,
      setExhibits,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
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
