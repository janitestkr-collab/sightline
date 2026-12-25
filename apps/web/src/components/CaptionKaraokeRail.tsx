import { useState } from 'react';
import type { EngineSessionSnapshot, TargetLanguage, TranscriptSegment } from '../state/types';
import { CheckIcon, EditIcon } from './Icons';

export interface CaptionKaraokeRailProps {
  segments: TranscriptSegment[];
  translatedCaption: string;
  translationOrigin: 'idle' | 'live_api' | 'offline_fallback';
  targetLanguage: TargetLanguage;
  engineState: EngineSessionSnapshot;
  apiAvailable: boolean;
  politeAnnouncement: string;
  assertiveAnnouncement: string;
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
  politeAnnouncement,
  assertiveAnnouncement,
  onSubmitFeedback,
  onOpenByok,
}: CaptionKaraokeRailProps) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState('');
  const [sending, setSending] = useState(false);

  // Strict Sign-Speak API rule: only SLR seg_* IDs support POST /v1/feedback (never ASR)
  const feedbackTarget = [...segments].reverse().find((s) => s.feedbackEligible) ?? null;

  const statusLabel = (() => {
    if (engineState.phase === 'error') return 'Session Paused';
    if (engineState.phase === 'waiting' && engineState.queuePosition !== null) {
      return `Sign-Speak Queue #${engineState.queuePosition}`;
    }
    if (engineState.isSpeakingTts) {
      return engineState.ttsOrigin === 'live_api'
        ? 'Sign-Speak TTS Playing'
        : 'Local Visual Sweep';
    }
    if (engineState.sessionOrigin === 'live_api') {
      if (engineState.sadState === 'signing') return 'Sign-Speak Live: Signing';
      if (engineState.slgState === 'signing') return 'Sign-Speak Live: Avatar';
      return 'Sign-Speak Live: Ready';
    }
    if (engineState.sessionOrigin === 'local_preview') {
      return engineState.compositorTier === 'webgl2'
        ? 'Local WebGL2 Preview'
        : 'Local Preview Mode';
    }
    return apiAvailable ? 'Sign-Speak API Ready' : 'Offline Exhibit Preview';
  })();

  const fullText = segments.map((s) => s.text).join(' ').trim();
  const words = fullText.split(/\s+/).filter(Boolean);

  const openEditor = () => {
    if (!feedbackTarget) return;
    setCorrectionDraft(feedbackTarget.text);
    setFeedbackOpen((prev) => !prev);
  };

  const handleConfirmGood = async () => {
    if (!feedbackTarget) return;
    setSending(true);
    await onSubmitFeedback(feedbackTarget.id, 'good');
    setSending(false);
    setFeedbackOpen(false);
  };

  const handleSendCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackTarget) return;
    setSending(true);
    await onSubmitFeedback(feedbackTarget.id, 'bad', correctionDraft);
    setSending(false);
    setFeedbackOpen(false);
  };

  return (
    <section className="caption-rail" aria-label="Live captions and status">
      {/* Centralized screen-reader announcements */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {politeAnnouncement}
      </div>
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true">
        {assertiveAnnouncement || engineState.errorMessage || ''}
      </div>

      <div className="caption-rail-inner">
        <div className="caption-copy-stack" aria-live="polite" aria-atomic="false">
          {engineState.errorMessage ? (
            <p className="caption-live-line">
              {engineState.errorMessage}{' '}
              {engineState.allowByokRecovery ? (
                <button type="button" className="btn-feedback-dark" onClick={onOpenByok}>
                  Add Session BYOK Key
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
            <p className="caption-live-line">
              {segments.map((seg) => (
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
        </div>

        <div className="caption-rail-meta">
          {feedbackTarget ? (
            <button
              type="button"
              className="btn-feedback-dark"
              aria-expanded={feedbackOpen}
              onClick={openEditor}
            >
              <EditIcon size={15} />
              <span>
                {feedbackTarget.feedbackSent
                  ? feedbackTarget.feedbackOrigin === 'live_api'
                    ? 'Feedback Sent to API'
                    : 'Edited Locally'
                  : 'Edit / Send Feedback'}
              </span>
            </button>
          ) : null}

          <span className="status-badge-dark">
            <span>{statusLabel}</span>
            {engineState.liveInputSeconds > 0 ? (
              <span className="tabular-nums">{engineState.liveInputSeconds.toFixed(0)}s</span>
            ) : null}
          </span>
        </div>
      </div>

      {/* Inline 1-tap POST /v1/feedback popover strictly for SLR seg_* */}
      {feedbackOpen && feedbackTarget ? (
        <div className="feedback-popover">
          <form className="feedback-card" onSubmit={handleSendCorrection}>
            <div className="feedback-card-row">
              <label htmlFor="slr-feedback-input" className="form-label" style={{ color: 'var(--color-body-on-dark)' }}>
                Verify or correct IRIS 5 ASL segment ({feedbackTarget.id})
              </label>
              <button
                type="button"
                className="btn-feedback-dark"
                disabled={sending}
                onClick={handleConfirmGood}
              >
                <CheckIcon size={15} />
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
              <button type="submit" className="btn-primary-pill" disabled={sending}>
                Save Correction
              </button>
              <button
                type="button"
                className="btn-feedback-dark"
                onClick={() => setFeedbackOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}
