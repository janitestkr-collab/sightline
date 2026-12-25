import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdaCapitolSvg } from '../exhibits/AdaCapitolSvg';
import { ExhibitStageOverlay } from '../exhibits/ExhibitStageOverlay';
import { NoaaLightningSvg } from '../exhibits/NoaaLightningSvg';
import { WestWingPlanSvg } from '../exhibits/WestWingPlanSvg';
import { computeWordDiff, getSightlineEngine, solveSafeQuadrant } from '../state/engine-bridge';
import type {
  AvatarAnchor,
  AvatarSubjectId,
  ContrastMode,
  EngineSessionSnapshot,
  ExhibitAsset,
  SlgBackingMode,
  SpatialPin,
  StageMode,
  VideoSourceMode,
} from '../state/types';
import {
  AvatarIcon,
  BackingIcon,
  CameraIcon,
  CheckIcon,
  MoveIcon,
  PlayIcon,
  ScaleIcon,
  SlidersIcon,
  StopIcon,
  VolumeIcon,
} from './Icons';

export interface SpatialStageProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  stageMode: StageMode;
  videoSource: VideoSourceMode;
  webcamStream: MediaStream | null;
  engineState: EngineSessionSnapshot;
  avatarSubject: AvatarSubjectId;
  avatarScale: number;
  slgBacking: SlgBackingMode;
  contrastMode: ContrastMode;
  dragAnchorEnabled: boolean;
  addPinMode: boolean;
  activeCaptionText: string;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  onCancelAddPin: () => void;
  onSetManualAnchor: (anchor: AvatarAnchor | null) => void;
  onToggleDragAnchor: () => void;
  onCycleAvatarScale: () => void;
  onCycleAvatarSubject: () => void;
  onToggleSlgBacking: () => void;
  onStopSigning: () => void;
  onOpenPinDrawer: () => void;
  onDropArtifactFile: (file: File) => void;
  onRequestWebcam: () => void;
  onSwitchToSample: () => void;
  onTriggerGaze: () => void;
  onCancelGaze: (jobId?: string) => void;
  onAcceptGaze: (annotationId: string) => void;
  onRevertGaze: (annotationId: string) => void;
  onPinAnnotation: () => void;
  onPlayKaraoke: () => void;
  onStopKaraoke: () => void;
  onExitBidirectional: () => void;
}

const DARK_STAGE_POSTER =
  'data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 9%22%3E%3Crect width=%2216%22 height=%229%22 fill=%22%23252527%22/%3E%3C/svg%3E';

const AVATAR_LABELS: Record<AvatarSubjectId, string> = {
  'v2-subject-1': 'Avatar 1',
  'v2-subject-2': 'Avatar 2',
  'v2-subject-3': 'Avatar 3',
};

export function SpatialStage({
  exhibit,
  activePin,
  stageMode,
  videoSource,
  webcamStream,
  engineState,
  avatarSubject,
  avatarScale,
  slgBacking,
  contrastMode,
  dragAnchorEnabled,
  addPinMode,
  activeCaptionText,
  onSelectPin,
  onMovePin,
  onCreatePinAt,
  onCancelAddPin,
  onSetManualAnchor,
  onToggleDragAnchor,
  onCycleAvatarScale,
  onCycleAvatarSubject,
  onToggleSlgBacking,
  onStopSigning,
  onOpenPinDrawer,
  onDropArtifactFile,
  onRequestWebcam,
  onSwitchToSample,
  onTriggerGaze,
  onCancelGaze,
  onAcceptGaze,
  onRevertGaze,
  onPinAnnotation,
  onPlayKaraoke,
  onStopKaraoke,
  onExitBidirectional,
}: SpatialStageProps) {
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const avatarVideoRef = useRef<HTMLVideoElement | null>(null);
  const avatarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplePreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const bidirectionalVideoRef = useRef<HTMLVideoElement | null>(null);

  const [stageDims, setStageDims] = useState({ width: 1440, height: 640 });
  const [draggingAvatar, setDraggingAvatar] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [mirrorCamera, setMirrorCamera] = useState(true);

  // Measure viewport dimensions without layout thrashing
  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageDims({ width: rect.width, height: rect.height });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [stageMode]);

  // Attach W3-B WebGL2 / Canvas2D / solid alpha compositor refs cleanly
  // (also re-runs whenever desktop <-> mobile dockedBelowStage remounts the canvas)
  const compactMobile = stageDims.width <= 640;

  const quadrant = useMemo(
    () =>
      solveSafeQuadrant({
        pinX: activePin.x,
        pinY: activePin.y,
        avatarScale,
        manualAnchor: activePin.manualAvatarAnchor,
        compactMobile,
        stageWidthPx: stageDims.width,
        stageHeightPx: stageDims.height,
      }),
    [
      activePin.x,
      activePin.y,
      activePin.manualAvatarAnchor,
      avatarScale,
      compactMobile,
      stageDims.width,
      stageDims.height,
    ],
  );

  useEffect(() => {
    const stageBgHex = contrastMode === 'theater' ? '#000000' : '#272729';
    getSightlineEngine().attachAvatarElements(
      avatarVideoRef.current,
      avatarCanvasRef.current,
      stageBgHex,
      {
        sampleVideoUrl: exhibit.sampleVideo,
        sampleVideoCrop: exhibit.id === 'noaa-lightning' ? 'noaa' : 'center',
        highContrastBacking: slgBacking === 'solid',
      },
    );
  }, [
    contrastMode,
    slgBacking,
    stageMode,
    quadrant.dockedBelowStage,
    engineState.compositorTier,
    engineState.phase,
    engineState.sessionOrigin,
    exhibit.sampleVideo,
    exhibit.id,
  ]);

  // Bind webcam or PD sample video to Bidirectional 640x480 viewport
  useEffect(() => {
    const vid = bidirectionalVideoRef.current;
    if (!vid || stageMode !== 'bidirectional') return;
    if (videoSource === 'webcam' && webcamStream) {
      vid.srcObject = webcamStream;
      vid.removeAttribute('src');
      void vid.play().catch(() => {});
    } else {
      vid.srcObject = null;
      if (exhibit.sampleVideo) {
        vid.src = exhibit.sampleVideo;
        vid.loop = true;
        vid.muted = true;
        void vid.play().catch(() => {});
      }
    }
  }, [stageMode, videoSource, webcamStream, exhibit.sampleVideo]);

  // Prime first frame of the Public Domain ASL signer preview cleanly at t=0 without requiring HTTP Range seeks
  const showLiveCanvas =
    engineState.compositorTier !== 'preview' && slgBacking === 'transparent';
  const showLiveSolidVideo =
    engineState.sessionOrigin === 'live_api' && slgBacking === 'solid';

  useEffect(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid || stageMode !== 'explore' || showLiveCanvas || showLiveSolidVideo) return;
    let cancelled = false;
    const primeFrame = () => {
      if (cancelled) return;
      void vid
        .play()
        .then(() => {
          if (cancelled) return;
          window.setTimeout(() => {
            if (!cancelled && !previewPlaying) vid.pause();
          }, 180);
        })
        .catch(() => {});
    };
    if (vid.readyState >= 2) {
      primeFrame();
    } else {
      vid.addEventListener('loadeddata', primeFrame, { once: true });
    }
    return () => {
      cancelled = true;
      vid.removeEventListener('loadeddata', primeFrame);
    };
  }, [exhibit.sampleVideo, stageMode, showLiveCanvas, showLiveSolidVideo, previewPlaying]);

  // GPU-composited transform placement (zero left/top animation!)
  const avatarWidthPx = Math.round(quadrant.avatarW * stageDims.width);
  const avatarHeightPx = Math.round(quadrant.avatarH * stageDims.height);
  const avatarTranslateX = Math.round(quadrant.avatarX * stageDims.width);
  const avatarTranslateY = Math.round(quadrant.avatarY * stageDims.height);

  const handleAvatarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragAnchorEnabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = stageBoxRef.current?.getBoundingClientRect();
    if (!box) return;
    setDragOffset({
      dx: e.clientX - box.left - avatarTranslateX,
      dy: e.clientY - box.top - avatarTranslateY,
    });
    setDraggingAvatar(true);
  };

  const handleAvatarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingAvatar || !stageBoxRef.current) return;
    const box = stageBoxRef.current.getBoundingClientRect();
    const nx = (e.clientX - box.left - dragOffset.dx) / box.width;
    const ny = (e.clientY - box.top - dragOffset.dy) / box.height;
    onSetManualAnchor({ x: nx, y: ny });
  };

  const handleAvatarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingAvatar) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraggingAvatar(false);
  };

  const toggleSamplePreview = useCallback(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().then(() => setPreviewPlaying(true)).catch(() => {});
    } else {
      vid.pause();
      setPreviewPlaying(false);
    }
  }, []);

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsFileDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onDropArtifactFile(file);
  };

  // Bidirectional Full-Torso Live Signing Stage (Shot B faithful layout)
  if (stageMode === 'bidirectional') {
    const latestAnnotation = activePin.annotations[0];
    const glanceText = latestAnnotation?.glanceText ?? exhibit.sampleDraftText ?? activePin.signingScript;
    const gazeText = latestAnnotation?.gazeText ?? exhibit.sampleRefinedText ?? activePin.signingScript;
    const diffTokens = latestAnnotation?.diffTokens ?? computeWordDiff(glanceText, gazeText);
    const isRefining = latestAnnotation?.status === 'refining';

    const statusBadgeText =
      engineState.phase === 'waiting' && engineState.queuePosition !== null
        ? `Sign-Speak Queue (#${engineState.queuePosition})`
        : engineState.sessionOrigin === 'live_api'
          ? engineState.sadState === 'signing'
            ? 'Sign-Speak Live: Signing (SAD)'
            : 'Sign-Speak Live: Ready'
          : engineState.sessionOrigin === 'local_preview'
            ? videoSource === 'webcam'
              ? 'Local Preview: Webcam'
              : 'Local Preview: Sample 18s'
            : videoSource === 'webcam'
              ? 'Webcam Ready (Offline)'
              : 'Sample 18s Preview';

    const gazeSourceBadge =
      latestAnnotation?.sourceOrigin === 'live_api'
        ? 'Sign-Speak Gaze API'
        : latestAnnotation?.sourceOrigin === 'local_preview'
          ? 'Local Offline Preview'
          : 'Sample Reference Diff';

    const ttsSourceBadge =
      engineState.ttsOrigin === 'live_api'
        ? 'Sign-Speak TTS API'
        : engineState.ttsOrigin === 'local_preview'
          ? 'Local Visual Sweep (API Offline)'
          : 'Voice confirmation';

    const ttsWords = (activeCaptionText || gazeText).trim().split(/\s+/).filter(Boolean);

    return (
      <section className="bidirectional-stage" aria-label="Bidirectional ASL live workspace">
        <div className="bidirectional-grid">
          <div className="bidirectional-camera-pane">
            <div className="camera-frame-box">
              <div className="camera-status-pill" aria-live="polite">
                <CameraIcon size={16} />
                <span>{statusBadgeText}</span>
              </div>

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

              {/* Full upper-torso, face & hands non-manual-marker framing brackets */}
              <svg className="torso-guide-svg" viewBox="0 0 640 480" aria-hidden="true">
                <path d="M24 58V24h34" fill="none" stroke="var(--color-body-on-dark)" strokeOpacity="0.65" strokeWidth="2" />
                <path d="M582 24h34v34" fill="none" stroke="var(--color-body-on-dark)" strokeOpacity="0.65" strokeWidth="2" />
                <path d="M24 422v34h34" fill="none" stroke="var(--color-body-on-dark)" strokeOpacity="0.65" strokeWidth="2" />
                <path d="M582 456h34v-34" fill="none" stroke="var(--color-body-on-dark)" strokeOpacity="0.65" strokeWidth="2" />
                <ellipse
                  cx="320"
                  cy="248"
                  rx="210"
                  ry="194"
                  fill="none"
                  stroke="var(--color-primary-on-dark)"
                  strokeOpacity="0.28"
                  strokeWidth="1.25"
                  strokeDasharray="6 6"
                />
              </svg>
            </div>

            <div className="camera-controls-bar">
              <div className="camera-controls-group">
                <button
                  type="button"
                  className="btn-pearl"
                  aria-pressed={videoSource === 'sample'}
                  onClick={onSwitchToSample}
                >
                  Sample 18s PD Clip
                </button>
                <button
                  type="button"
                  className="btn-pearl"
                  aria-pressed={videoSource === 'webcam'}
                  onClick={onRequestWebcam}
                >
                  <CameraIcon size={16} />
                  <span>Live Webcam 640×480</span>
                </button>
                {videoSource === 'webcam' ? (
                  <button
                    type="button"
                    className="btn-pearl"
                    aria-pressed={mirrorCamera}
                    onClick={() => setMirrorCamera((m) => !m)}
                  >
                    Mirror
                  </button>
                ) : null}
              </div>

              <span className="form-hint tabular-nums">
                Full torso framing (640×480)
              </span>
            </div>
          </div>

          <div className="bidirectional-context-pane">
            <div className="pin-context-card">
              <div className="pin-context-header">
                <h2 className="pin-context-title">
                  Pin {activePin.index}: {activePin.title}
                </h2>
                <span className="pin-context-meta tabular-nums">
                  ({Math.round(activePin.x * 100)}%, {Math.round(activePin.y * 100)}%)
                </span>
              </div>
              <p className="pin-context-summary">{activePin.summary}</p>
              {activePin.metricsLabel ? (
                <p className="pin-context-meta">{activePin.metricsLabel}</p>
              ) : null}

              {/* Dual-Pass Editorial Pipeline: Glance live draft vs Gaze refined */}
              <div className="dual-pass-grid">
                <div className="dual-pass-col">
                  <h3 className="dual-pass-heading">Glance Live Draft</h3>
                  <p className="dual-pass-text">{glanceText}</p>
                </div>

                <div className="dual-pass-col">
                  <h3 className="dual-pass-heading">
                    <CheckIcon size={15} />
                    <span>Gaze Refined ({gazeSourceBadge})</span>
                  </h3>
                  <p className="dual-pass-text">
                    {diffTokens.map((tok, i) => (
                      <span
                        key={`${tok.op}-${i}`}
                        className={
                          tok.op === 'remove'
                            ? 'diff-removed'
                            : tok.op === 'add'
                              ? 'diff-added'
                              : undefined
                        }
                      >
                        {tok.text}{' '}
                      </span>
                    ))}
                  </p>
                  <div className="dual-pass-actions">
                    {isRefining ? (
                      <button
                        type="button"
                        className="btn-pearl"
                        onClick={() => onCancelGaze(latestAnnotation?.gazeJobId)}
                      >
                        Cancel Gaze
                      </button>
                    ) : (
                      <button type="button" className="btn-pearl" onClick={onTriggerGaze}>
                        Refine with IRIS 5 Gaze
                      </button>
                    )}
                    {latestAnnotation?.gazeText ? (
                      <>
                        <button
                          type="button"
                          className="btn-pearl"
                          onClick={() => onAcceptGaze(latestAnnotation.id)}
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          className="btn-pearl"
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

            {/* 21:1 TTS Voice Confirmation Bar */}
            <div className="tts-confirm-bar" aria-label="Voice confirmation karaoke">
              <div className="bidirectional-footer-actions">
                <span className="tts-confirm-label">
                  <VolumeIcon size={16} />
                  <span>{ttsSourceBadge}</span>
                </span>
                <button
                  type="button"
                  className="btn-feedback-dark"
                  onClick={engineState.isSpeakingTts ? onStopKaraoke : onPlayKaraoke}
                >
                  {engineState.isSpeakingTts ? 'Stop Voice' : 'Play Voice Confirmation'}
                </button>
              </div>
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

            <div className="bidirectional-footer-actions">
              <div className="camera-controls-group">
                <button type="button" className="btn-pearl" onClick={onExitBidirectional}>
                  Back to Spatial Stage
                </button>
                <button type="button" className="btn-pearl" onClick={onOpenPinDrawer}>
                  Pin Studio
                </button>
              </div>
              <button type="button" className="btn-dark-utility" onClick={onPinAnnotation}>
                Pin Annotation
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Explore Mode — 68% Viewport Museum Stage + Transparent Avatar Stage (Shot A & Shot C)
  const overlayProps = {
    exhibit,
    activePin,
    quadrant,
    addPinMode,
    compactMobile,
    onSelectPin,
    onMovePin,
    onCreatePinAt,
  };

  const avatarFrameContent = (
    <div
      className="avatar-frame"
      data-backing={slgBacking}
      data-tier={engineState.compositorTier}
    >
      {/* Hidden raw WebRTC slg.3 video track backing the WebGL2 alpha shader (visible directly in live solid mode) */}
      <video
        ref={avatarVideoRef}
        poster={DARK_STAGE_POSTER}
        className={showLiveSolidVideo ? 'avatar-canvas' : 'visually-hidden'}
        playsInline
        muted
        autoPlay
        aria-hidden={showLiveSolidVideo ? undefined : 'true'}
        aria-label={showLiveSolidVideo ? `Live solid ASL avatar (${AVATAR_LABELS[avatarSubject]})` : undefined}
      />

      {showLiveCanvas ? (
        <>
          <canvas
            ref={avatarCanvasRef}
            className="avatar-canvas"
            aria-label={`Transparent spatial ASL avatar (${AVATAR_LABELS[avatarSubject]})`}
          />
          <span className="avatar-source-tag">
            {engineState.sessionOrigin === 'live_api'
              ? `Sign-Speak Live (${AVATAR_LABELS[avatarSubject]})`
              : `Local WebGL2 Preview (${AVATAR_LABELS[avatarSubject]})`}
          </span>
        </>
      ) : !showLiveSolidVideo ? (
        <div className="avatar-preview-frame">
          {exhibit.sampleVideo ? (
            <video
              ref={samplePreviewVideoRef}
              key={exhibit.sampleVideo}
              poster={DARK_STAGE_POSTER}
              className={`avatar-preview-video${exhibit.id === 'noaa-lightning' ? ' is-noaa-crop' : ''}`}
              src={exhibit.sampleVideo}
              playsInline
              muted
              loop
              preload="auto"
              aria-label={`${exhibit.sampleLabel ?? 'Public Domain ASL signer clip'} for ${exhibit.shortLabel}`}
            />
          ) : null}
          <span className="avatar-source-tag">
            {slgBacking === 'solid'
              ? `${AVATAR_LABELS[avatarSubject]} (Solid Preview)`
              : `${AVATAR_LABELS[avatarSubject]} (Local PD Sample)`}
          </span>
          {exhibit.sampleVideo ? (
            <button
              type="button"
              className="avatar-play-overlay"
              aria-label={previewPlaying ? 'Pause Public Domain ASL sample preview' : 'Play Public Domain ASL sample preview'}
              onClick={toggleSamplePreview}
            >
              {previewPlaying ? <StopIcon size={14} /> : <PlayIcon size={14} />}
              <span>{previewPlaying ? 'Pause' : 'Sample ASL'}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  const stageModeLabel =
    engineState.sessionOrigin === 'live_api'
      ? 'Sign-Speak Live API'
      : engineState.sessionOrigin === 'local_preview'
        ? 'Local WebGL2 Preview'
        : 'Offline Exhibit Preview';

  return (
    <section
      className={`stage-dark${isFileDragOver ? ' is-drag-over' : ''}`}
      aria-label={`${exhibit.title} interactive spatial stage`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsFileDragOver(true);
      }}
      onDragLeave={() => setIsFileDragOver(false)}
      onDrop={handleDrop}
    >
      <div className="stage-viewport" ref={stageBoxRef}>
        {/* Top-left quiet pin status chip + honest live vs preview badge */}
        <div className="stage-top-hint">
          <span className="stage-pin-chip">
            <span className="tabular-nums">Pin {activePin.index}</span>
            <span className="stage-pin-chip-sub">{activePin.title}</span>
          </span>
          <span className="stage-mode-chip">{stageModeLabel}</span>
        </div>

        {addPinMode ? (
          <div className="stage-add-pin-banner" role="status">
            <span>Click anywhere on exhibit to place a spatial pin</span>
            <button type="button" className="btn-pearl" onClick={onCancelAddPin}>
              Cancel
            </button>
          </div>
        ) : null}

        {/* Interactive Museum Exhibit SVG Overlay Stage */}
        {exhibit.id === 'noaa-lightning' ? (
          <NoaaLightningSvg {...overlayProps} />
        ) : exhibit.id === 'west-wing' ? (
          <WestWingPlanSvg {...overlayProps} />
        ) : exhibit.id === 'ada-capitol' ? (
          <AdaCapitolSvg {...overlayProps} />
        ) : (
          <ExhibitStageOverlay {...overlayProps} />
        )}

        {/* Desktop Safe-Quadrant Transparent SLG.3 Avatar Stage */}
        {!quadrant.dockedBelowStage ? (
          <div
            className={`avatar-stage-anchor${draggingAvatar ? ' is-dragging' : ''}`}
            style={{
              width: `${avatarWidthPx}px`,
              height: `${avatarHeightPx}px`,
              transform: `translate3d(${avatarTranslateX}px, ${avatarTranslateY}px, 0)`,
            }}
            onPointerDown={handleAvatarPointerDown}
            onPointerMove={handleAvatarPointerMove}
            onPointerUp={handleAvatarPointerUp}
            onPointerCancel={handleAvatarPointerUp}
          >
            {avatarFrameContent}
          </div>
        ) : null}

        {/* Bottom-left 44x44px Apple Circular Controls (Drag / Scale / Avatar / Backing / Stop / Studio) */}
        <div className="stage-floating-controls" role="toolbar" aria-label="Spatial avatar stage controls">
          <button
            type="button"
            className="btn-stage-circle"
            aria-pressed={dragAnchorEnabled}
            aria-label={
              dragAnchorEnabled
                ? 'Disable avatar dragging and lock position'
                : 'Enable avatar drag repositioning'
            }
            onClick={() => {
              if (dragAnchorEnabled && activePin.manualAvatarAnchor) {
                onSetManualAnchor(null);
              }
              onToggleDragAnchor();
            }}
          >
            <MoveIcon size={18} />
          </button>

          <button
            type="button"
            className="btn-stage-circle"
            aria-label={`Avatar scale ${avatarScale}x. Activate to cycle scale.`}
            onClick={onCycleAvatarScale}
          >
            <ScaleIcon size={18} />
          </button>

          <button
            type="button"
            className="btn-stage-circle"
            aria-label={`Switch signing avatar. Current: ${AVATAR_LABELS[avatarSubject]}`}
            onClick={onCycleAvatarSubject}
          >
            <AvatarIcon size={18} />
          </button>

          <button
            type="button"
            className="btn-stage-circle"
            aria-pressed={slgBacking === 'solid'}
            aria-label={
              slgBacking === 'solid'
                ? 'Switch avatar to transparent compositing'
                : 'Enable high-contrast solid avatar backing'
            }
            onClick={onToggleSlgBacking}
          >
            <BackingIcon size={18} />
          </button>

          <button
            type="button"
            className="btn-stage-circle"
            aria-label="Stop avatar signing and voice playback"
            onClick={() => {
              if (samplePreviewVideoRef.current && !samplePreviewVideoRef.current.paused) {
                samplePreviewVideoRef.current.pause();
                setPreviewPlaying(false);
              }
              onStopSigning();
            }}
          >
            <StopIcon size={18} />
          </button>

          <button
            type="button"
            className="btn-stage-circle"
            aria-label="Open Pin Studio drawer for pins, glossary, and undo history"
            onClick={onOpenPinDrawer}
          >
            <SlidersIcon size={18} />
          </button>
        </div>
      </div>

      {/* Mobile (<=640px) Docked Avatar Strip below exhibit diagram per Stage 2 §5 */}
      {quadrant.dockedBelowStage ? (
        <div className="avatar-mobile-dock">
          <div className="avatar-stage-anchor is-mobile-docked">
            {avatarFrameContent}
          </div>
        </div>
      ) : null}
    </section>
  );
}
