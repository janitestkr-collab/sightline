import { useEffect, useRef, useState } from 'react';
import { computeWordDiff } from '../state/engine-bridge';
import type {
  EngineSessionSnapshot,
  ExhibitAsset,
  SpatialPin,
  TranscriptSegment,
  VideoSourceMode,
} from '../state/types';
import {
  CameraIcon,
  CheckIcon,
  EditIcon,
  PinIcon,
  PlayIcon,
  StopIcon,
  WaveformIcon,
} from './Icons';

const DARK_STAGE_POSTER =
  'data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 9%22%3E%3Crect width=%2216%22 height=%229%22 fill=%22%230c1018%22/%3E%3C/svg%3E';

export interface BidirectionalStagePaneProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  segments: TranscriptSegment[];
  videoSource: VideoSourceMode;
  webcamStream: MediaStream | null;
  engineState: EngineSessionSnapshot;
  manualSigningActive: boolean;
  activeCaptionText: string;
  onOpenPinDrawer: () => void;
  onRequestWebcam: () => void;
  onSwitchToSample: () => void;
  onStartManualSigning: () => void;
  onStopManualSigning: () => void;
  onTriggerGaze: () => void;
  onCancelGaze: (jobId?: string) => void;
  onAcceptGaze: (annotationId: string) => void;
  onRevertGaze: (annotationId: string) => void;
  onPinAnnotation: () => void;
  onSubmitFeedback: (segmentId: string, rating: 'good' | 'bad', correction?: string) => Promise<boolean>;
  onPlayKaraoke: () => void;
  onStopKaraoke: () => void;
  onExitBidirectional: () => void;
}

export function BidirectionalStagePane({
  exhibit,
  activePin,
  segments,
  videoSource,
  webcamStream,
  engineState,
  manualSigningActive,
  activeCaptionText,
  onOpenPinDrawer,
  onRequestWebcam,
  onSwitchToSample,
  onStartManualSigning,
  onStopManualSigning,
  onTriggerGaze,
  onCancelGaze,
  onAcceptGaze,
  onRevertGaze,
  onPinAnnotation,
  onSubmitFeedback,
  onPlayKaraoke,
  onStopKaraoke,
  onExitBidirectional,
}: BidirectionalStagePaneProps) {
  const bidirectionalVideoRef = useRef<HTMLVideoElement | null>(null);
  const [mirrorCamera, setMirrorCamera] = useState(true);
  const [biThumbFallback, setBiThumbFallback] = useState(false);
  const [showWordDiff, setShowWordDiff] = useState(false);
  const [biFeedbackOpen, setBiFeedbackOpen] = useState(false);
  const [biFeedbackDraft, setBiFeedbackDraft] = useState('');
  const [biFeedbackSending, setBiFeedbackSending] = useState(false);
  const [biFeedbackNotice, setBiFeedbackNotice] = useState<string | null>(null);

  useEffect(() => {
    setBiThumbFallback(false);
  }, [exhibit.id, exhibit.plateImage]);

  // Bind webcam or PD sample video to Bidirectional 640x480 viewport (NEVER fall back to NOAA clip on JWST/DNA)
  useEffect(() => {
    const vid = bidirectionalVideoRef.current;
    if (!vid) return;
    if (videoSource === 'webcam' && webcamStream) {
      vid.srcObject = webcamStream;
      vid.removeAttribute('src');
      void vid.play().catch(() => {});
    } else if (exhibit.sampleVideo) {
      vid.srcObject = null;
      vid.src = exhibit.sampleVideo;
      vid.loop = true;
      vid.muted = true;
      void vid.play().catch(() => {});
    } else {
      vid.srcObject = null;
      vid.removeAttribute('src');
      vid.pause();
    }
  }, [videoSource, webcamStream, exhibit.sampleVideo]);

  const latestAnnotation = activePin.annotations[0];
  const liveSlrText = segments
    .filter((s) => s.source === 'slr_realtime' || s.source === 'slr_batch')
    .map((s) => s.text)
    .join(' ')
    .trim();
  const glanceText =
    latestAnnotation?.glanceText ??
    ((engineState.sessionOrigin === 'live_api' && liveSlrText) ||
      exhibit.sampleDraftText ||
      liveSlrText ||
      activePin.signingScript);
  const gazeText =
    latestAnnotation?.gazeText ?? exhibit.sampleRefinedText ?? activePin.signingScript;
  const diffTokens = latestAnnotation?.diffTokens ?? computeWordDiff(glanceText, gazeText);
  const isRefining = latestAnnotation?.status === 'refining';

  const totalTokens = Math.max(1, diffTokens.length);
  const changedTokens = diffTokens.filter((t) => t.op !== 'equal').length;
  const heavyRewrite = changedTokens / totalTokens > 0.5;
  const renderInlineDiff = showWordDiff || !heavyRewrite;

  const groupedDiffTokens: Array<{ op: 'equal' | 'add' | 'remove'; text: string }> = [];
  for (const tok of diffTokens) {
    const prev = groupedDiffTokens[groupedDiffTokens.length - 1];
    if (prev && prev.op === tok.op) {
      prev.text = `${prev.text} ${tok.text}`;
    } else {
      groupedDiffTokens.push({ op: tok.op, text: tok.text });
    }
  }

  const feedbackTarget = [...segments].reverse().find((s) => s.feedbackEligible) ?? null;

  const statusBadgeText =
    engineState.phase === 'waiting' && engineState.queuePosition !== null
      ? `Sign-Speak Queue (#${engineState.queuePosition})`
      : engineState.sessionOrigin === 'live_api'
        ? engineState.sadState === 'signing' || manualSigningActive
          ? 'Signing (Live)'
          : 'Live Ready'
        : engineState.sessionOrigin === 'local_preview'
          ? videoSource === 'webcam'
            ? 'Local Preview: Webcam'
            : 'Local Preview: Sample 18s'
          : videoSource === 'webcam'
            ? 'Webcam Ready'
            : exhibit.sampleVideo
              ? 'Sample 18s Preview'
              : 'Live Camera Ready';

  const gazeSourceBadge =
    latestAnnotation?.sourceOrigin === 'live_api'
      ? 'Sign-Speak Gaze'
      : latestAnnotation?.sourceOrigin === 'local_preview'
        ? 'Local Preview'
        : 'Reference';

  const ttsSourceBadge =
    engineState.ttsOrigin === 'live_api'
      ? 'Sign-Speak TTS'
      : engineState.ttsOrigin === 'local_preview'
        ? 'Visual Sweep'
        : 'Voice confirmation';

  const ttsWords = (activeCaptionText || gazeText).trim().split(/\s+/).filter(Boolean);

  const plateW = Math.max(100, exhibit.aspectWidth || 1600);
  const plateH = Math.max(100, exhibit.aspectHeight || 900);
  const thumbW = Math.round(plateW * 0.4);
  const thumbH = Math.round(plateH * 0.29);
  const thumbX = Math.round(Math.min(plateW - thumbW, Math.max(0, activePin.x * plateW - thumbW / 2)));
  const thumbY = Math.round(Math.min(plateH - thumbH, Math.max(0, activePin.y * plateH - thumbH / 2)));

  const handleBiConfirmGood = async () => {
    if (!feedbackTarget) return;
    setBiFeedbackSending(true);
    const ok = await onSubmitFeedback(feedbackTarget.id, 'good');
    setBiFeedbackSending(false);
    if (ok) {
      setBiFeedbackNotice(null);
      setBiFeedbackOpen(false);
    } else {
      setBiFeedbackNotice('Saved locally (Sign-Speak API offline).');
    }
  };

  const handleBiSendCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackTarget) return;
    setBiFeedbackSending(true);
    const ok = await onSubmitFeedback(feedbackTarget.id, 'bad', biFeedbackDraft);
    setBiFeedbackSending(false);
    if (ok) {
      setBiFeedbackNotice(null);
      setBiFeedbackOpen(false);
    } else {
      setBiFeedbackNotice('Saved locally (Sign-Speak API offline).');
    }
  };

  return (
    <section className="bidirectional-stage" aria-label="Bidirectional ASL live workspace">
      <div className="bidirectional-grid">
        <div className="bidirectional-camera-pane">
          <div className="camera-pane-header">
            <h2 className="camera-pane-title">Camera Input (ASL)</h2>
            <span className="camera-live-indicator" aria-live="polite">
              <span className="status-dot-dark" aria-hidden="true" />
              <span>{statusBadgeText}</span>
            </span>
          </div>

          <div className="camera-frame-box">
            {videoSource === 'webcam' || exhibit.sampleVideo ? (
              <video
                ref={bidirectionalVideoRef}
                poster={DARK_STAGE_POSTER}
                className={`camera-video${videoSource === 'webcam' && mirrorCamera ? ' is-mirrored' : ''}`}
                playsInline
                muted
                aria-label={
                  videoSource === 'webcam'
                    ? 'Live 640 by 480 upper-torso ASL signing camera feed'
                    : `Public Domain 18-second ASL sample video for ${exhibit.shortLabel}`
                }
              />
            ) : (
              <div className="camera-no-clip-placeholder" data-testid="bidirectional-live-ready">
                <span className="avatar-live-first-emblem" aria-hidden="true">
                  <CameraIcon size={24} />
                </span>
                <p className="avatar-live-first-title">Live Camera Ready for {exhibit.shortLabel}</p>
                <p className="avatar-live-first-sub">
                  No pre-recorded Public Domain ASL clip ships for this exhibit. Enable your 640×480 webcam for live signing, or use Refine with Gaze below.
                </p>
                <button
                  type="button"
                  className="btn-matte-pill"
                  onClick={onRequestWebcam}
                >
                  <CameraIcon size={15} />
                  <span>Enable Webcam (640×480)</span>
                </button>
              </div>
            )}

            <svg className="torso-guide-svg" viewBox="0 0 640 480" aria-hidden="true">
              <path d="M22 60V22h38" fill="none" stroke="var(--ink-1)" strokeOpacity="0.68" strokeWidth="2" strokeLinecap="round" />
              <path d="M580 22h38v38" fill="none" stroke="var(--ink-1)" strokeOpacity="0.68" strokeWidth="2" strokeLinecap="round" />
              <path d="M22 420v38h38" fill="none" stroke="var(--ink-1)" strokeOpacity="0.68" strokeWidth="2" strokeLinecap="round" />
              <path d="M580 458h38v-38" fill="none" stroke="var(--ink-1)" strokeOpacity="0.68" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </div>

          <div className="camera-capsule-wrap">
            <div className="camera-toggle-pill" role="group" aria-label="Signing camera source">
              <button
                type="button"
                className="camera-capsule-btn"
                aria-pressed={videoSource === 'sample'}
                onClick={onSwitchToSample}
              >
                Sample 18s
              </button>
              <button
                type="button"
                className="camera-capsule-btn"
                aria-pressed={videoSource === 'webcam'}
                onClick={onRequestWebcam}
              >
                <CameraIcon size={15} />
                <span>Webcam</span>
              </button>
              {videoSource === 'webcam' ? (
                <button
                  type="button"
                  className="camera-capsule-btn"
                  aria-pressed={mirrorCamera}
                  onClick={() => setMirrorCamera((m) => !m)}
                >
                  Mirror
                </button>
              ) : null}
              <button
                type="button"
                className="camera-capsule-btn"
                aria-pressed={manualSigningActive}
                onClick={manualSigningActive ? onStopManualSigning : onStartManualSigning}
              >
                {manualSigningActive ? 'Finish Signing' : 'Start Signing'}
              </button>
            </div>
          </div>
        </div>

        <div className="bidirectional-context-pane">
          <div className="pin-context-card">
            <div className="pin-context-thumb">
              <span className="cream-pin-badge">
                <PinIcon size={13} />
                <span>
                  Pin {activePin.index}: {activePin.title}
                </span>
              </span>
              <span className="cream-pin-tag tabular-nums">
                {Math.round(activePin.x * 100)}%, {Math.round(activePin.y * 100)}%
              </span>

              <svg
                className="pin-thumb-svg"
                viewBox={`${thumbX} ${thumbY} ${thumbW} ${thumbH}`}
                preserveAspectRatio="xMidYMid slice"
                role="img"
                aria-label={`Zoomed view of Pin ${activePin.index}: ${activePin.title}`}
              >
                <image
                  href={
                    biThumbFallback && exhibit.plateFallbackImage
                      ? exhibit.plateFallbackImage
                      : exhibit.plateImage
                  }
                  x="0"
                  y="0"
                  width={plateW}
                  height={plateH}
                  preserveAspectRatio={exhibit.sourceKind === 'custom' ? 'xMidYMid meet' : 'xMidYMid slice'}
                  onError={() => {
                    if (!biThumbFallback && exhibit.plateFallbackImage) {
                      setBiThumbFallback(true);
                    }
                  }}
                />
                <circle
                  cx={Math.round(activePin.x * plateW)}
                  cy={Math.round(activePin.y * plateH)}
                  r={Math.max(18, Math.round(Math.min(plateW, plateH) * 0.025))}
                  fill="var(--accent-sky)"
                  stroke="var(--ink-1)"
                  strokeWidth="2.5"
                />
                <text
                  x={Math.round(activePin.x * plateW)}
                  y={Math.round(activePin.y * plateH)}
                  fill="var(--on-sky)"
                  className="exhibit-pin-number"
                >
                  {activePin.index}
                </text>
              </svg>
            </div>

            <div className="dual-pass-grid">
              <div className="dual-pass-col">
                <h3 className="dual-pass-heading">Glance Live Draft</h3>
                <p className="dual-pass-text">{glanceText}</p>
              </div>

              <div className="dual-pass-col">
                <div className="dual-pass-heading-row">
                  <h3 className="dual-pass-heading">
                    <CheckIcon size={15} />
                    <span>Gaze Refined</span>
                  </h3>
                  <span className="dual-pass-source">{gazeSourceBadge}</span>
                  {heavyRewrite ? (
                    <button
                      type="button"
                      className="btn-cream-inline"
                      aria-pressed={showWordDiff}
                      onClick={() => setShowWordDiff((v) => !v)}
                    >
                      {showWordDiff ? 'Hide diff' : 'Word diff'}
                    </button>
                  ) : null}
                </div>

                {renderInlineDiff ? (
                  <p className="dual-pass-text">
                    {groupedDiffTokens.map((tok, i) => (
                      <span key={`${tok.op}-${i}`}>
                        <span
                          className={
                            tok.op === 'remove'
                              ? 'diff-removed'
                              : tok.op === 'add'
                                ? 'diff-added'
                                : undefined
                          }
                        >
                          {tok.text}
                        </span>{' '}
                      </span>
                    ))}
                  </p>
                ) : (
                  <p className="dual-pass-text">{gazeText}</p>
                )}

                <div className="dual-pass-actions">
                  {isRefining ? (
                    <button
                      type="button"
                      className="btn-cream-inline"
                      onClick={() => onCancelGaze(latestAnnotation?.gazeJobId)}
                    >
                      Cancel Gaze
                    </button>
                  ) : (
                    <button type="button" className="btn-cream-inline" onClick={onTriggerGaze}>
                      Refine with Gaze
                    </button>
                  )}
                  {latestAnnotation?.gazeText ? (
                    <>
                      <button
                        type="button"
                        className="btn-cream-inline"
                        onClick={() => onAcceptGaze(latestAnnotation.id)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn-cream-inline"
                        onClick={() => onRevertGaze(latestAnnotation.id)}
                      >
                        Revert
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          <div className="tts-confirm-bar" aria-label="Voice confirmation karaoke">
            <div className="tts-confirm-header">
              <span className="tts-confirm-label">{ttsSourceBadge}</span>
            </div>
            <div className="tts-confirm-row">
              <button
                type="button"
                className="tts-play-pill"
                onClick={engineState.isSpeakingTts ? onStopKaraoke : onPlayKaraoke}
              >
                {engineState.isSpeakingTts ? <StopIcon size={14} /> : <PlayIcon size={14} />}
                <span>{engineState.isSpeakingTts ? 'Stop Voice' : 'Play Voice'}</span>
              </button>
              <span
                className="tts-waveform"
                data-speaking={engineState.isSpeakingTts ? 'true' : 'false'}
                aria-hidden="true"
              >
                <WaveformIcon size={22} />
              </span>
              <p className="tts-confirm-text">
                {ttsWords.map((word, idx) => (
                  <span
                    key={`${word}-${idx}`}
                    className="karaoke-word"
                    data-spoken={idx === engineState.activeKaraokeWordIndex ? 'active' : 'idle'}
                  >
                    {word}{' '}
                  </span>
                ))}
              </p>
            </div>
          </div>

          {biFeedbackOpen && feedbackTarget ? (
            <form className="feedback-card" onSubmit={handleBiSendCorrection}>
              <div className="feedback-card-row">
                <label htmlFor="bi-slr-feedback-input" className="form-label feedback-label-dark">
                  Verify or correct segment ({feedbackTarget.id})
                </label>
                <button
                  type="button"
                  className="btn-feedback-dark"
                  disabled={biFeedbackSending}
                  onClick={handleBiConfirmGood}
                >
                  <span className="accent-icon-dark">
                    <CheckIcon size={15} />
                  </span>
                  <span>Mark Accurate</span>
                </button>
              </div>
              <div className="feedback-card-row">
                <input
                  id="bi-slr-feedback-input"
                  type="text"
                  className="feedback-input"
                  value={biFeedbackDraft}
                  onChange={(e) => setBiFeedbackDraft(e.target.value)}
                  required
                />
                <button type="submit" className="btn-feedback-dark" disabled={biFeedbackSending}>
                  Save Correction
                </button>
                <button
                  type="button"
                  className="btn-feedback-dark"
                  onClick={() => setBiFeedbackOpen(false)}
                >
                  Close
                </button>
              </div>
              {biFeedbackNotice ? (
                <p className="feedback-notice-dark" role="status">
                  {biFeedbackNotice}
                </p>
              ) : null}
            </form>
          ) : null}

          <div className="bidirectional-footer-actions">
            <div className="camera-controls-group">
              <button type="button" className="btn-cream-pill" onClick={onExitBidirectional}>
                Back to Stage
              </button>
              <button type="button" className="btn-cream-pill" onClick={onOpenPinDrawer}>
                Pin Studio
              </button>
              {feedbackTarget ? (
                <button
                  type="button"
                  className="btn-cream-pill"
                  aria-expanded={biFeedbackOpen}
                  onClick={() => {
                    setBiFeedbackDraft(feedbackTarget.text);
                    setBiFeedbackNotice(null);
                    setBiFeedbackOpen((v) => !v);
                  }}
                >
                  <EditIcon size={15} />
                  <span>
                    {feedbackTarget.feedbackSent
                      ? feedbackTarget.feedbackOrigin === 'live_api'
                        ? 'Verified'
                        : 'Saved locally'
                      : 'Edit / Feedback'}
                  </span>
                </button>
              ) : null}
            </div>
            <button type="button" className="btn-primary-pill" onClick={onPinAnnotation}>
              Pin Annotation
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
