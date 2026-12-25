import type { CSSProperties } from 'react';
import { useMemo, useState } from 'react';
import type {
  EngineSessionSnapshot,
  StageMode,
  TargetLanguage,
  TranscriptSegment,
} from '../state/types';
import { CheckIcon, EditIcon } from './Icons';

export interface CaptionKaraokeRailProps {
  segments: TranscriptSegment[];
  translatedCaption: string;
  translationOrigin: 'idle' | 'live_api' | 'offline_fallback';
  targetLanguage: TargetLanguage;
  engineState: EngineSessionSnapshot;
  apiAvailable: boolean;
  stageMode?: StageMode;
  glossaryTerms?: string[];
  activeGlossaryTerm?: string | null;
  guardrailBlocked?: boolean;
  onSignGlossaryTerm?: (term: string) => void;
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
  stageMode = 'explore',
  glossaryTerms = [],
  activeGlossaryTerm = null,
  guardrailBlocked = false,
  onSignGlossaryTerm,
  onSubmitFeedback,
  onOpenByok,
}: CaptionKaraokeRailProps) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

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

  const statusLabel = (() => {
    if (engineState.phase === 'error') return 'Session Paused';
    if (engineState.phase === 'waiting' && engineState.queuePosition !== null) {
      return `Sign-Speak Queue #${engineState.queuePosition}`;
    }
    if (engineState.isSpeakingTts) {
      return engineState.ttsOrigin === 'live_api' ? 'Voice Playing' : 'Visual Sweep';
    }
    if (engineState.sessionOrigin === 'live_api') {
      if (engineState.slgState === 'signing') return 'Avatar Signing';
      if (stageMode !== 'explore' && engineState.sadState === 'signing') return 'Live Signing';
      return 'Live Ready';
    }
    if (engineState.sessionOrigin === 'local_preview') {
      return engineState.compositorTier === 'webgl2' ? 'Local WebGL2' : 'Local Preview';
    }
    return apiAvailable ? 'API Ready' : 'Exhibit Preview';
  })();

  const visibleGlossaryTerms = useMemo(
    () => Array.from(new Set(glossaryTerms.filter(Boolean))).slice(0, 5),
    [glossaryTerms],
  );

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

  return (
    <section className="caption-rail" aria-label="Live captions and status">
      <div className="caption-rail-inner">
        <div className="caption-copy-stack" aria-live="polite" aria-atomic="false">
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
                  key={`${word}-${idx}`}
                  className="karaoke-word"
                  data-spoken={idx === engineState.activeKaraokeWordIndex ? 'active' : 'idle'}
                >
                  {word}{' '}
                </span>
              ))}
            </p>
          ) : (
            <p className="caption-live-line" key={fullText}>
              {visibleSegments.map((seg) => {
                const segWords = seg.text.trim().split(/\s+/).filter(Boolean);
                return (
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
                    {segWords.map((word, wordIdx) => (
                      <span
                        key={`${seg.id}-${wordIdx}`}
                        className="caption-word-tok"
                        data-tok-reveal="true"
                        style={{ '--tok-i': Math.min(wordIdx, 7) } as CSSProperties}
                      >
                        {word}
                        {'\u00A0'}
                      </span>
                    ))}
                  </span>
                );
              })}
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
            <div className="caption-glossary-strip" role="group" aria-label="Sign glossary terms in ASL">
              {visibleGlossaryTerms.map((term) => {
                const pressed = activeGlossaryTerm === term;
                return (
                  <button
                    key={term}
                    type="button"
                    className="glossary-sign-chip"
                    aria-pressed={pressed}
                    aria-label={`Sign glossary term ${term} on ASL avatar`}
                    disabled={guardrailBlocked}
                    onClick={() => onSignGlossaryTerm(term)}
                  >
                    {term}
                  </button>
                );
              })}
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
