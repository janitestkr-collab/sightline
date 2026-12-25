import {
  BYOK_KEY_REGEX,
  evaluateSafetyGuardrail,
  getSightlineEngine,
} from './engine-bridge';
import { computeWordDiff } from './export-bridge';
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

export interface InteractionActionContext {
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
  gazeAbortRef: React.MutableRefObject<AbortController | null>;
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

export async function runTriggerGazeRefinement(ctx: InteractionActionContext): Promise<void> {
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement('Cannot run IRIS 5 Gaze while banned-domain guardrail is active.');
    return;
  }

  ctx.gazeAbortRef.current?.abort();
  const controller = new AbortController();
  ctx.gazeAbortRef.current = controller;

  const liveSlrText = ctx.activeSegments
    .filter((s) => s.source === 'slr_realtime' || s.source === 'slr_batch')
    .map((s) => s.text)
    .join(' ')
    .trim();

  const glanceDraft =
    (ctx.engineOriginRef.current === 'live_api' && liveSlrText) ||
    ctx.activeExhibit.sampleDraftText ||
    liveSlrText ||
    ctx.activePin.signingScript;

  const annotationId = `ann_${Date.now()}`;
  const pendingAnnotation: PinAnnotation = {
    id: annotationId,
    createdAt: new Date().toISOString(),
    glanceText: glanceDraft,
    activeText: glanceDraft,
    status: 'refining',
    segments: ctx.activeSegments,
  };

  ctx.updatePin(ctx.activePin.id, { annotations: [pendingAnnotation, ...ctx.activePin.annotations] }, false);
  ctx.setPoliteAnnouncement('Refining ASL transcript with IRIS 5 Gaze in the background.');

  try {
    const result = await getSightlineEngine().refineWithGaze({
      sampleVideoUrl: ctx.activeExhibit.sampleVideo,
      hint: ctx.activeGlossaryHint,
      byokKey: ctx.byokKey,
      fallbackDraft: glanceDraft,
      fallbackRefined: ctx.activeExhibit.sampleRefinedText,
      signal: controller.signal,
    });

    ctx.sessionGazeRefinementsRef.current += 1;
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

    ctx.setExhibits((prev) =>
      prev.map((e) =>
        e.id === ctx.activeExhibit.id
          ? {
              ...e,
              pins: e.pins.map((p) =>
                p.id === ctx.activePin.id
                  ? {
                      ...p,
                      annotations: p.annotations.map((a) => (a.id === annotationId ? completed : a)),
                    }
                  : p,
              ),
            }
          : e,
      ),
    );
    ctx.setEngineState((prev) => ({
      ...prev,
      segments: result.segments.length > 0 ? result.segments : prev.segments,
    }));
    ctx.setPoliteAnnouncement(
      result.origin === 'live_api'
        ? 'Sign-Speak IRIS 5 Gaze refinement ready to review.'
        : 'Local offline editorial preview ready (Sign-Speak API not active).',
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      ctx.setPoliteAnnouncement('Canceled IRIS 5 Gaze refinement.');
    }
  }
}

export function runPinCurrentAnnotation(ctx: InteractionActionContext): void {
  const latest = ctx.activePin.annotations[0];
  const text = latest?.gazeText ?? ctx.activeCaptionText;
  if (!text) return;
  const baseDraft =
    latest?.glanceText ?? ctx.activeCaptionText ?? ctx.activeExhibit.sampleDraftText ?? text;
  const pinned: PinAnnotation = {
    id: `ann_pinned_${Date.now()}`,
    createdAt: new Date().toISOString(),
    glanceText: baseDraft,
    gazeText: text,
    activeText: text,
    status: 'gaze_accepted',
    diffTokens: computeWordDiff(baseDraft, text),
    segments: ctx.activeSegments,
  };
  ctx.commitExhibitMutation((prev) =>
    prev.map((e) =>
      e.id === ctx.activeExhibit.id
        ? {
            ...e,
            pins: e.pins.map((p) =>
              p.id === ctx.activePin.id
                ? { ...p, signingScript: text, annotations: [pinned, ...p.annotations] }
                : p,
            ),
          }
        : e,
    ),
  );
  ctx.setPoliteAnnouncement(`Pinned ASL annotation to ${ctx.activePin.title}.`);
}

export async function runPlayKaraokeTts(
  ctx: InteractionActionContext,
  textOverride?: string,
): Promise<void> {
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Voice confirmation blocked under ${ctx.guardrail.policyClause}.`,
    );
    return;
  }
  const text = (textOverride ?? ctx.activeCaptionText).trim();
  if (!text) return;
  ctx.setEngineState((prev) => ({ ...prev, isSpeakingTts: true, activeKaraokeWordIndex: 0 }));
  await getSightlineEngine().speakKaraoke({
    text,
    byokKey: ctx.byokKey,
    onOrigin: (origin) => ctx.setEngineState((prev) => ({ ...prev, ttsOrigin: origin })),
    onWordIndex: (idx) => ctx.setEngineState((prev) => ({ ...prev, activeKaraokeWordIndex: idx })),
    onEnd: () =>
      ctx.setEngineState((prev) => ({
        ...prev,
        isSpeakingTts: false,
        ttsOrigin: 'idle',
        activeKaraokeWordIndex: -1,
      })),
  });
}

export async function runSubmitHearingReply(
  ctx: InteractionActionContext,
  replyText: string,
  options?: { saveToPinThread?: boolean },
): Promise<void> {
  const clean = replyText.trim();
  if (!clean) return;
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Blocked under ${ctx.guardrail.policyClause}.`,
    );
    return;
  }
  const check = evaluateSafetyGuardrail([clean]);
  if (check.blocked) {
    ctx.setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
    return;
  }
  if (BYOK_KEY_REGEX.test(clean) || EMBEDDED_BYOK_KEY_RE.test(clean)) {
    ctx.setAssertiveAnnouncement('API keys cannot be sent in hearing replies.');
    return;
  }
  ctx.setHearingReplyDraft('');
  ctx.setReplyTrayOpen(false);
  await getSightlineEngine().renderAvatarScript(clean);
  ctx.sessionSegmentsCountRef.current += 1;
  ctx.setEngineState((prev) => ({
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
      deckId: ctx.activeExhibit.cloudDeckId,
      pinId: ctx.activePin.id,
      authorRole: 'hearing_partner',
      authorLabel: 'Hearing Partner',
      language: ctx.targetLanguage,
      bodyText: clean,
      sourceModality: ctx.micActive ? 'asr_voice' : 'typed_reply',
      slgSigned: true,
      createdAtMs: Date.now(),
    };
    ctx.setExhibits((prev) =>
      prev.map((e) =>
        e.id === ctx.activeExhibit.id ? { ...e, threads: [...(e.threads ?? []), localMsg] } : e,
      ),
    );
    if (ctx.activeExhibit.cloudDeckId) {
      void getV2Engines()
        .deckStore.postPinThread?.({
          deckId: ctx.activeExhibit.cloudDeckId,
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

  ctx.setPoliteAnnouncement(
    options?.saveToPinThread
      ? 'Sent hearing reply to the spatial ASL avatar and saved to Pin Q&A.'
      : 'Sent hearing reply to the spatial ASL avatar.',
  );
}

export async function runAddPinThreadMessage(
  ctx: InteractionActionContext,
  params: {
    pinId?: string;
    authorRole: ThreadAuthorRole;
    authorLabel: string;
    bodyText: string;
    sourceModality?: ThreadSourceModality;
    signOnAvatar?: boolean;
  },
): Promise<boolean> {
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
    ctx.setAssertiveAnnouncement('API keys cannot be posted into pin Q&A threads.');
    return false;
  }
  const check = evaluateSafetyGuardrail([authorLabel, bodyText]);
  if (check.blocked) {
    ctx.setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
    return false;
  }

  const targetPinId = params.pinId ?? ctx.activePin.id;
  const sourceModality: ThreadSourceModality =
    params.sourceModality ?? (params.authorRole === 'deaf_signer' ? 'slr_live' : 'typed_reply');
  const localId = `thr_local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const msg: PinThreadMessage = {
    threadId: localId,
    deckId: ctx.activeExhibit.cloudDeckId,
    pinId: targetPinId,
    authorRole: params.authorRole,
    authorLabel: authorLabel.slice(0, 48),
    language: ctx.targetLanguage,
    bodyText: bodyText.slice(0, 1200),
    sourceModality,
    slgSigned: Boolean(params.signOnAvatar && !ctx.guardrail.blocked),
    createdAtMs: Date.now(),
  };

  ctx.setExhibits((prev) =>
    prev.map((e) =>
      e.id === ctx.activeExhibit.id ? { ...e, threads: [...(e.threads ?? []), msg] } : e,
    ),
  );

  if (params.signOnAvatar && !ctx.guardrail.blocked) {
    await getSightlineEngine().renderAvatarScript(msg.bodyText);
    ctx.sessionSegmentsCountRef.current += 1;
    ctx.setEngineState((prev) => ({ ...prev, slgState: 'signing' }));
  }

  if (ctx.activeExhibit.cloudDeckId) {
    try {
      const posted = await getV2Engines().deckStore.postPinThread?.({
        deckId: ctx.activeExhibit.cloudDeckId,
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
        ctx.setExhibits((prev) =>
          prev.map((e) =>
            e.id === ctx.activeExhibit.id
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
      ctx.setPoliteAnnouncement('Saved Q&A message locally (cloud deck sync offline).');
      return true;
    }
  }

  ctx.setPoliteAnnouncement(
    params.signOnAvatar
      ? `Posted message from ${msg.authorLabel} and sent to ASL avatar.`
      : `Posted message from ${msg.authorLabel} to Pin ${ctx.activePin.index} Q&A.`,
  );
  return true;
}

export async function runSignThreadMessage(
  ctx: InteractionActionContext,
  message: PinThreadMessage,
): Promise<void> {
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Avatar signing blocked under ${ctx.guardrail.policyClause}.`,
    );
    return;
  }
  const check = evaluateSafetyGuardrail([message.bodyText]);
  if (check.blocked) {
    ctx.setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
    return;
  }
  await getSightlineEngine().renderAvatarScript(message.bodyText);
  ctx.sessionSegmentsCountRef.current += 1;
  ctx.setEngineState((prev) => ({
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
  ctx.setExhibits((prev) =>
    prev.map((e) =>
      e.id === ctx.activeExhibit.id
        ? {
            ...e,
            threads: (e.threads ?? []).map((t) =>
              t.threadId === message.threadId ? { ...t, slgSigned: true } : t,
            ),
          }
        : e,
    ),
  );
  ctx.setPoliteAnnouncement(`Signing message from ${message.authorLabel} on the ASL avatar.`);
}

export async function runSubmitSegmentFeedback(
  ctx: InteractionActionContext,
  segmentId: string,
  rating: 'good' | 'bad',
  correction?: string,
): Promise<boolean> {
  const seg = ctx.activeSegments.find((s) => s.id === segmentId);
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
      ctx.setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
      return false;
    }
  }

  const result = await getSightlineEngine().sendFeedback({
    segmentId: seg.id,
    source: seg.source,
    rating,
    correction: trimmedCorrection || undefined,
    byokKey: ctx.byokKey,
  });

  const nextText = trimmedCorrection || seg.text;
  ctx.setEngineState((prev) => ({
    ...prev,
    segments: prev.segments.map((s) =>
      s.id === segmentId
        ? { ...s, text: nextText, feedbackSent: rating, feedbackOrigin: result.origin }
        : s,
    ),
  }));

  if (trimmedCorrection) {
    ctx.setExhibits((prev) =>
      prev.map((e) =>
        e.id === ctx.activeExhibit.id
          ? {
              ...e,
              pins: e.pins.map((p) =>
                p.id === ctx.activePin.id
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
    ctx.setPoliteAnnouncement(
      rating === 'good'
        ? 'Confirmed transcript accuracy via Sign-Speak feedback API.'
        : 'Saved correction and sent feedback via Sign-Speak API.',
    );
  } else {
    ctx.setPoliteAnnouncement(
      'Saved edit locally only (Sign-Speak API offline — feedback not transmitted).',
    );
  }
  return result.ok;
}
