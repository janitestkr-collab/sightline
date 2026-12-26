import { useEffect, useMemo, useRef, useState } from 'react';
import type { GlossaryTermNote } from '../exhibits/glossary-notes';
import type {
  EngineSessionSnapshot,
  ExhibitAsset,
  StageMode,
  TargetLanguage,
  TranscriptSegment,
} from '../state/types';
import { CheckIcon, CloseIcon, EditIcon, SigningHandIcon } from './Icons';

export interface CaptionKaraokeRailProps {
  segments: TranscriptSegment[];
  translatedCaption: string;
  translationOrigin: 'idle' | 'live_api' | 'offline_fallback';
  targetLanguage: TargetLanguage;
  engineState: EngineSessionSnapshot;
  apiAvailable: boolean;
  exhibit?: ExhibitAsset;
  stageMode?: StageMode;
  glossaryTerms?: string[];
  activeGlossaryTerm?: string | null;
  guardrailBlocked?: boolean;
  onSignGlossaryTerm?: (term: string, options?: { startSessionIfIdle?: boolean }) => void;
  onSubmitFeedback: (segmentId: string, rating: 'good' | 'bad', correction?: string) => Promise<boolean>;
  onOpenByok: () => void;
}

export function CaptionKaraokeRail({
  segments,
  translatedCaption,
  translationOrigin,
  targetLanguage,
  engineState,
  apiAvailable,
  exhibit,
  stageMode = 'explore',
  glossaryTerms = [],
  activeGlossaryTerm = null,
  guardrailBlocked = false,
  onSignGlossaryTerm,
  onSubmitFeedback,
  onOpenByok,
}: CaptionKaraokeRailProps) {
  const glossaryWrapRef = useRef<HTMLDivElement | null>(null);
  const glossaryStripRef = useRef<HTMLDivElement | null>(null);
  const lastChipRef = useRef<HTMLButtonElement | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  const [selectedTermPopover, setSelectedTermPopover] = useState<string | null>(null);
  const [popoverNote, setPopoverNote] = useState<GlossaryTermNote | null>(null);
  const [fadeLeft, setFadeLeft] = useState(false);
  const [fadeRight, setFadeRight] = useState(false);

  // Defense-in-depth Explore isolation: never let background SLR deltas overwrite pin captions
  const visibleSegments = useMemo(() => {
    if (stageMode !== 'explore') return segments;
    return segments.filter(
      (seg) => seg.source !== 'slr_realtime' && seg.source !== 'slr_batch',
    );
  }, [segments, stageMode]);

  // Strict Sign-Speak API rule: only eligible live SLR seg_* IDs support POST /v1/feedback (never ASR or Explore scripts)
  const feedbackTarget =
    stageMode === 'explore'
      ? null
      : ([...visibleSegments].reverse().find((s) => s.feedbackEligible) ?? null);

  const isLiveSession = engineState.sessionOrigin === 'live_api';

  const statusLabel = (() => {
    if (engineState.phase === 'error') return 'Session Paused';
    if (engineState.phase === 'waiting' && engineState.queuePosition !== null) {
      return `Sign-Speak Queue #${engineState.queuePosition}`;
    }
    if (engineState.isSpeakingTts) {
      return engineState.ttsOrigin === 'live_api' ? 'Voice Playing' : 'Visual Sweep';
    }
    if (isLiveSession) {
      if (engineState.slgState === 'signing') return 'Avatar Signing';
      if (stageMode !== 'explore' && engineState.sadState === 'signing') return 'Live Signing';
      return 'Live Ready';
    }
    if (engineState.sessionOrigin === 'local_preview') {
      if (exhibit && !exhibit.sampleVideo) return 'Local Gloss';
      return engineState.compositorTier === 'webgl2' ? 'Local WebGL2' : 'Local Preview';
    }
    return apiAvailable ? 'API Ready' : 'Exhibit Preview';
  })();

  const visibleGlossaryTerms = useMemo(
    () => Array.from(new Set(glossaryTerms.filter(Boolean))).slice(0, 5),
    [glossaryTerms],
  );

  // Close inline ASL Term Popover cleanly when exhibit changes or Escape is pressed
  useEffect(() => {
    setSelectedTermPopover(null);
    setPopoverNote(null);
  }, [exhibit?.id]);

  // Lazy-load glossary term definitions & popover styles only when a chip is opened (keeps initial index.css <= 48 kB)
  useEffect(() => {
    if (!selectedTermPopover) {
      setPopoverNote(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      import('../styles/dialogs.css'),
      import('../exhibits/glossary-notes'),
    ]).then(([, mod]) => {
      if (!cancelled) {
        setPopoverNote(mod.lookupGlossaryTermNote(selectedTermPopover, exhibit));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedTermPopover, exhibit]);

  useEffect(() => {
    if (!selectedTermPopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedTermPopover(null);
        lastChipRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (glossaryWrapRef.current && !glossaryWrapRef.current.contains(e.target as Node)) {
        setSelectedTermPopover(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [selectedTermPopover]);

  // Mandate #3: Mobile horizontal scroll-fade cues on glossary chip strip
  useEffect(() => {
    const scroller = glossaryStripRef.current;
    if (!scroller) return;
    const syncFades = () => {
      const maxScroll = scroller.scrollWidth - scroller.clientWidth;
      setFadeLeft(scroller.scrollLeft > 4);
      setFadeRight(maxScroll - scroller.scrollLeft > 4);
    };
    syncFades();
    scroller.addEventListener('scroll', syncFades, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncFades) : null;
    ro?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', syncFades);
      ro?.disconnect();
    };
  }, [visibleGlossaryTerms]);

  const fullText = visibleSegments.map((s) => s.text).join(' ').trim();
  const words = fullText.split(/\s+/).filter(Boolean);

  const openEditor = () => {
    if (!feedbackTarget) return;
    setCorrectionDraft(feedbackTarget.text);
    setFeedbackNotice(null);
    setFeedbackOpen((prev) => !prev);
  };

  const handleConfirmGood = async () => {
    if (!feedbackTarget) return;
    setSending(true);
    const ok = await onSubmitFeedback(feedbackTarget.id, 'good');
    setSending(false);
    if (ok) {
      setFeedbackNotice(null);
      setFeedbackOpen(false);
    } else {
      setFeedbackNotice('Saved locally — Sign-Speak API offline, not transmitted.');
    }
  };

  const handleSendCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackTarget) return;
    setSending(true);
    const ok = await onSubmitFeedback(feedbackTarget.id, 'bad', correctionDraft);
    setSending(false);
    if (ok) {
      setFeedbackNotice(null);
      setFeedbackOpen(false);
    } else {
      setFeedbackNotice('Saved locally — Sign-Speak API offline, not transmitted.');
    }
  };

  const feedbackButtonLabel = feedbackTarget?.feedbackSent
    ? feedbackTarget.feedbackOrigin === 'live_api'
      ? 'Verified'
      : 'Saved locally'
    : 'Edit / Feedback';

  const hasTranslation = targetLanguage !== 'en' && Boolean(translatedCaption);

  return (
    <section
      className="caption-rail"
      data-has-translation={hasTranslation ? 'true' : 'false'}
      aria-label="Live captions and status"
    >
      <div className="caption-rail-inner">
        <div className="caption-copy-stack" aria-live="polite" aria-atomic="false">
          {/* Mandate #8: Single stable <p> node inside aria-live (no key={fullText} remounting) */}
          {engineState.errorMessage ? (
            <p className="caption-live-line">
              {engineState.errorMessage}{' '}
              {engineState.allowByokRecovery ? (
                <button type="button" className="btn-feedback-dark" onClick={onOpenByok}>
                  Add API Key
                </button>
              ) : null}
            </p>
          ) : engineState.isSpeakingTts ? (
            <p className="caption-live-line">
              {words.map((word, idx) => (
                <span
                  key={`${idx}-${word}`}
                  className="karaoke-word"
                  data-spoken={idx === engineState.activeKaraokeWordIndex ? 'active' : 'idle'}
                >
                  {word}{' '}
                </span>
              ))}
            </p>
          ) : (
            <p className="caption-live-line">
              {visibleSegments.map((seg) => (
                <span
                  key={seg.id}
                  className={
                    seg.state === 'tentative'
                      ? 'caption-segment-tentative'
                      : seg.state === 'finalizing'
                        ? 'caption-segment-finalizing'
                        : 'caption-segment-final'
                  }
                >
                  {seg.text}{' '}
                </span>
              ))}
            </p>
          )}

          {targetLanguage !== 'en' && translatedCaption ? (
            <p className="caption-translated-line" lang={targetLanguage}>
              {translatedCaption}{' '}
              <span className="caption-origin-tag">
                ({translationOrigin === 'live_api' ? 'Sign-Speak API' : 'Offline Glossary'})
              </span>
            </p>
          ) : null}

          {visibleGlossaryTerms.length > 0 && onSignGlossaryTerm ? (
            <div className="caption-glossary-wrap" ref={glossaryWrapRef}>
              <div
                ref={glossaryStripRef}
                className="caption-glossary-strip"
                data-fade-left={fadeLeft ? 'true' : 'false'}
                data-fade-right={fadeRight ? 'true' : 'false'}
                role="group"
                aria-label="Inspect or sign glossary terms in ASL"
              >
                {visibleGlossaryTerms.map((term) => {
                  const pressed = activeGlossaryTerm === term || selectedTermPopover === term;
                  return (
                    <button
                      key={term}
                      type="button"
                      className="glossary-sign-chip"
                      aria-pressed={pressed}
                      aria-expanded={selectedTermPopover === term}
                      aria-label={`Inspect or sign glossary term ${term} in ASL`}
                      disabled={guardrailBlocked}
                      onClick={(e) => {
                        lastChipRef.current = e.currentTarget;
                        setSelectedTermPopover((prev) => (prev === term ? null : term));
                        if (isLiveSession) {
                          onSignGlossaryTerm(term);
                        }
                      }}
                    >
                      {term}
                    </button>
                  );
                })}
              </div>

              {/* Eval-v1.2 Mandate #5 FIX: Upward-floating <=460px popover keeping ActionDock above 900px fold */}
              {selectedTermPopover && popoverNote ? (
                <div
                  className="glossary-term-popover"
                  role="region"
                  aria-label={`ASL term details for ${selectedTermPopover}`}
                >
                  <div className="glossary-popover-header">
                    <div className="glossary-popover-title-group">
                      <strong className="glossary-popover-title">{selectedTermPopover}</strong>
                      <span className="glossary-gloss-badge">{popoverNote.aslGloss}</span>
                    </div>
                    <button
                      type="button"
                      className="glossary-popover-close"
                      aria-label={`Close ${selectedTermPopover} term details`}
                      onClick={() => {
                        setSelectedTermPopover(null);
                        lastChipRef.current?.focus();
                      }}
                    >
                      <CloseIcon size={15} />
                    </button>
                  </div>
                  <p className="glossary-popover-def">{popoverNote.definition}</p>
                  <div className="glossary-popover-actions">
                    <button
                      type="button"
                      className="btn-matte-pill"
                      disabled={guardrailBlocked}
                      onClick={() => {
                        const termToSign = selectedTermPopover;
                        setSelectedTermPopover(null);
                        onSignGlossaryTerm(termToSign, { startSessionIfIdle: true });
                      }}
                    >
                      <SigningHandIcon size={15} />
                      <span>{isLiveSession ? 'Sign Again' : 'Sign Live'}</span>
                    </button>
                    <span className="form-hint">
                      {isLiveSession
                        ? 'Sending directly to Sign-Speak slg.3 avatar.'
                        : 'Starts a live Sign-Speak slg.3 session to sign this term.'}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="caption-rail-meta">
          {feedbackTarget ? (
            <button
              type="button"
              className="btn-feedback-dark"
              aria-expanded={feedbackOpen}
              onClick={openEditor}
            >
              <span className="accent-icon-dark">
                <EditIcon size={15} />
              </span>
              <span>{feedbackButtonLabel}</span>
            </button>
          ) : null}

          <span className="status-badge-dark">
            <span className="status-dot-dark" aria-hidden="true" />
            <span>{statusLabel}</span>
            {engineState.liveInputSeconds > 0 ? (
              <span className="tabular-nums">{engineState.liveInputSeconds.toFixed(0)}s</span>
            ) : null}
          </span>
        </div>
      </div>

      {/* Inline 1-tap POST /v1/feedback popover strictly for eligible SLR seg_* */}
      {feedbackOpen && feedbackTarget ? (
        <div className="feedback-popover">
          <form className="feedback-card" onSubmit={handleSendCorrection}>
            <div className="feedback-card-row">
              <label htmlFor="slr-feedback-input" className="form-label feedback-label-dark">
                Verify or correct IRIS 5 ASL segment ({feedbackTarget.id})
              </label>
              <button
                type="button"
                className="btn-feedback-dark"
                disabled={sending}
                onClick={handleConfirmGood}
              >
                <span className="accent-icon-dark">
                  <CheckIcon size={15} />
                </span>
                <span>Mark Accurate</span>
              </button>
            </div>
            <div className="feedback-card-row">
              <input
                id="slr-feedback-input"
                type="text"
                className="feedback-input"
                value={correctionDraft}
                onChange={(e) => setCorrectionDraft(e.target.value)}
                required
              />
              <button type="submit" className="btn-feedback-dark" disabled={sending}>
                Save Correction
              </button>
              <button
                type="button"
                className="btn-feedback-dark"
                onClick={() => setFeedbackOpen(false)}
              >
                Close
              </button>
            </div>
            {feedbackNotice ? (
              <p className="feedback-notice-dark" role="status">
                {feedbackNotice}
              </p>
            ) : null}
          </form>
        </div>
      ) : null}
    </section>
  );
}
