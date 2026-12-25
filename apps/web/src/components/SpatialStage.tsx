import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
} from '../engine/live-adapter';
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
  TranscriptSegment,
  VideoSourceMode,
} from '../state/types';
import {
  AvatarIcon,
  BackingIcon,
  CameraIcon,
  CheckIcon,
  EditIcon,
  MoveIcon,
  PinIcon,
  PlayIcon,
  ScaleIcon,
  SlidersIcon,
  StopIcon,
  WaveformIcon,
} from './Icons';

export interface SpatialStageProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  segments: TranscriptSegment[];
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
  manualSigningActive: boolean;
  activeCaptionText: string;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  onCancelAddPin: () => void;
  onSetManualAnchor: (anchor: AvatarAnchor | null, commit?: boolean) => void;
  onToggleDragAnchor: () => void;
  onCycleAvatarScale: () => void;
  onCycleAvatarSubject: () => void;
  onToggleSlgBacking: () => void;
  onStopSigning: () => void;
  onOpenPinDrawer: () => void;
  onSelectPdfPage?: (pageNumber: number) => void;
  onDropArtifactFile: (file: File) => void;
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

const DARK_STAGE_POSTER =
  'data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 9%22%3E%3Crect width=%2216%22 height=%229%22 fill=%22%230c1018%22/%3E%3C/svg%3E';

const AVATAR_LABELS: Record<AvatarSubjectId, string> = {
  'v2-subject-1': 'Avatar 1',
  'v2-subject-2': 'Avatar 2',
  'v2-subject-3': 'Avatar 3',
};

export function SpatialStage({
  exhibit,
  activePin,
  segments,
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
  manualSigningActive,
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
  onSelectPdfPage,
  onDropArtifactFile,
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
}: SpatialStageProps) {
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const avatarVideoRef = useRef<HTMLVideoElement | null>(null);
  const avatarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplePreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const idlePosterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const bidirectionalVideoRef = useRef<HTMLVideoElement | null>(null);
  const controlsMenuRef = useRef<HTMLDivElement | null>(null);

  const [stageDims, setStageDims] = useState({ width: 1440, height: 640 });
  const [draggingAvatar, setDraggingAvatar] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const latestManualAnchorRef = useRef<AvatarAnchor | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [posterReady, setPosterReady] = useState(false);
  const [mirrorCamera, setMirrorCamera] = useState(true);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [showWordDiff, setShowWordDiff] = useState(false);
  const [biFeedbackOpen, setBiFeedbackOpen] = useState(false);
  const [biFeedbackDraft, setBiFeedbackDraft] = useState('');
  const [biFeedbackSending, setBiFeedbackSending] = useState(false);
  const [biFeedbackNotice, setBiFeedbackNotice] = useState<string | null>(null);
  const [avatarShoulderClient, setAvatarShoulderClient] = useState<{ x: number; y: number } | null>(
    null,
  );

  // Measure stage viewport dimensions without layout thrashing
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

  // Dismiss Avatar Controls popover on Escape or outside pointer
  useEffect(() => {
    if (!avatarMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAvatarMenuOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(e.target as Node)) {
        setAvatarMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [avatarMenuOpen]);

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

  // Rule 3: Keep WebGL2 canvas mounted on BOTH transparent and solid backing (NEVER reveal raw <video>)
  const showLiveCanvas =
    engineState.sessionOrigin === 'live_api' ||
    engineState.sessionOrigin === 'local_preview' ||
    engineState.compositorTier !== 'preview';

  // Attach W3-B WebGL2 / Canvas2D alpha compositor refs cleanly
  useEffect(() => {
    const stageBgHex = contrastMode === 'theater' ? '#000000' : '#11151e';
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
    showLiveCanvas,
    engineState.compositorTier,
    engineState.phase,
    engineState.sessionOrigin,
    exhibit.sampleVideo,
    exhibit.id,
  ]);

  // GPU-composited transform placement anchored flush to stage floor (bottom: 0) on desktop
  const avatarWidthPx = Math.round(quadrant.avatarW * stageDims.width);
  const avatarHeightPx = Math.round(quadrant.avatarH * stageDims.height);
  const avatarTranslateX = Math.round(quadrant.avatarX * stageDims.width);
  const floorTopPx = Math.max(0, stageDims.height - avatarHeightPx);
  const avatarTopPx = activePin.manualAvatarAnchor
    ? Math.round(quadrant.avatarY * stageDims.height)
    : floorTopPx;
  const avatarTranslateY = avatarTopPx - floorTopPx;

  // Compute exact desktop avatar near-shoulder client coordinate so SVG tether lands beside the near shoulder
  useLayoutEffect(() => {
    if (stageMode !== 'explore' || quadrant.dockedBelowStage || !stageBoxRef.current) {
      setAvatarShoulderClient(null);
      return;
    }
    const updateShoulder = () => {
      const box = stageBoxRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0 || box.height <= 0) return;
      const avatarLeft = box.left + avatarTranslateX;
      const avatarRight = avatarLeft + avatarWidthPx;
      const avatarTop = box.top + avatarTopPx;
      // Offset projected transparent slg.3 / curtain-keyed idle poster tether inward by 0.26 * width
      // past transparent canvas padding so the #74b3ff dot lands right beside the near shoulder
      const transparentSigner =
        (showLiveCanvas && slgBacking === 'transparent') || (!showLiveCanvas && posterReady);
      const insetPx = transparentSigner ? avatarWidthPx * 0.26 : 2;
      const shoulderX =
        quadrant.side === 'right' ? avatarLeft + insetPx : avatarRight - insetPx;
      const shoulderY = avatarTop + avatarHeightPx * 0.36;
      setAvatarShoulderClient({ x: shoulderX, y: shoulderY });
    };
    updateShoulder();
    window.addEventListener('scroll', updateShoulder, { passive: true });
    window.addEventListener('resize', updateShoulder, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateShoulder);
      window.removeEventListener('resize', updateShoulder);
    };
  }, [
    stageMode,
    exhibit.id,
    quadrant.dockedBelowStage,
    quadrant.side,
    avatarTranslateX,
    avatarTopPx,
    avatarWidthPx,
    avatarHeightPx,
    showLiveCanvas,
    posterReady,
    slgBacking,
    stageDims.width,
    stageDims.height,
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

  // Reset idle poster state cleanly when exhibit changes
  useEffect(() => {
    setPosterReady(false);
    setPreviewPlaying(false);
  }, [exhibit.sampleVideo, exhibit.id]);

  // Draw a cleanly cropped signer frame onto the idle poster canvas (NOAA curtain-keyed when paused)
  const drawCroppedIdleFrame = useCallback(
    (vid: HTMLVideoElement, applyCurtainKey: boolean): boolean => {
      const canvas = idlePosterCanvasRef.current;
      if (!canvas || vid.readyState < 2 || vid.videoWidth <= 0 || vid.videoHeight <= 0) {
        return false;
      }
      const targetW = quadrant.dockedBelowStage ? 360 : 480;
      const targetH = quadrant.dockedBelowStage ? 168 : 360;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: applyCurtainKey });
      if (!ctx) return false;

      const cropMode = exhibit.id === 'noaa-lightning' ? 'noaa' : 'center';
      const crop = computePreviewSourceCrop(
        vid.videoWidth,
        vid.videoHeight,
        targetW,
        targetH,
        cropMode,
      );

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(
        vid,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        crop.dx,
        crop.dy,
        crop.dw,
        crop.dh,
      );

      if (applyCurtainKey && cropMode === 'noaa') {
        try {
          const img = ctx.getImageData(0, 0, targetW, targetH);
          const data = img.data;
          const contentLeft = crop.dx;
          const contentRight = crop.dx + crop.dw;
          for (let y = 0; y < targetH; y++) {
            for (let x = 0; x < targetW; x++) {
              const idx = (y * targetW + x) * 4;
              const alpha = computeDarkCurtainMatteAlpha(
                data[idx] ?? 0,
                data[idx + 1] ?? 0,
                data[idx + 2] ?? 0,
                x,
                y,
                contentLeft,
                contentRight,
              );
              data[idx + 3] = Math.round(alpha * 255);
            }
          }
          ctx.putImageData(img, 0, 0);
        } catch {
          // Keep cleanly cropped drawImage frame if pixel readback is restricted
        }
      }
      return true;
    },
    [exhibit.id, quadrant.dockedBelowStage],
  );

  // Prime a crisp mid-signing still poster frame of the idle Public Domain ASL preview (avoid dark empty box)
  useEffect(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid || stageMode !== 'explore' || showLiveCanvas) return;
    let cancelled = false;

    const paintPoster = () => {
      if (cancelled) return;
      if (drawCroppedIdleFrame(vid, true)) {
        setPosterReady(true);
      }
    };

    const seekToSignerFrame = () => {
      if (cancelled || previewPlaying) return;
      if (Number.isFinite(vid.duration) && vid.duration > 2.2 && vid.currentTime < 0.5) {
        try {
          vid.currentTime = 2.2;
          return;
        } catch {
          // Fall through and paint current decoded frame if range seek is unsupported
        }
      }
      if (vid.readyState >= 2) {
        paintPoster();
      }
    };

    const handleSeeked = () => {
      if (!cancelled && !previewPlaying) {
        paintPoster();
      }
    };

    vid.addEventListener('seeked', handleSeeked);
    if (vid.readyState >= 2) {
      seekToSignerFrame();
    } else {
      vid.addEventListener('loadeddata', seekToSignerFrame, { once: true });
    }
    return () => {
      cancelled = true;
      vid.removeEventListener('seeked', handleSeeked);
      vid.removeEventListener('loadeddata', seekToSignerFrame);
    };
  }, [exhibit.sampleVideo, stageMode, showLiveCanvas, previewPlaying, drawCroppedIdleFrame]);

  // Keep cropped signer canvas in sync while user explicitly plays idle sample preview
  useEffect(() => {
    if (!previewPlaying || stageMode !== 'explore' || showLiveCanvas) {
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
      return;
    }
    const vid = samplePreviewVideoRef.current;
    if (!vid) return;
    let active = true;
    const tick = () => {
      if (!active) return;
      if (drawCroppedIdleFrame(vid, false)) {
        setPosterReady(true);
      }
      previewRafRef.current = requestAnimationFrame(tick);
    };
    previewRafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
    };
  }, [previewPlaying, stageMode, showLiveCanvas, drawCroppedIdleFrame]);

  const handleAvatarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragAnchorEnabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = stageBoxRef.current?.getBoundingClientRect();
    if (!box) return;
    setDragOffset({
      dx: e.clientX - box.left - avatarTranslateX,
      dy: e.clientY - box.top - avatarTopPx,
    });
    latestManualAnchorRef.current = {
      x: quadrant.avatarX,
      y: avatarTopPx / Math.max(1, box.height),
    };
    setDraggingAvatar(true);
  };

  const handleAvatarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingAvatar || !stageBoxRef.current) return;
    const box = stageBoxRef.current.getBoundingClientRect();
    const nx = (e.clientX - box.left - dragOffset.dx) / box.width;
    const ny = (e.clientY - box.top - dragOffset.dy) / box.height;
    const nextAnchor = { x: nx, y: ny };
    latestManualAnchorRef.current = nextAnchor;
    onSetManualAnchor(nextAnchor, false);
  };

  const handleAvatarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingAvatar) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (latestManualAnchorRef.current) {
      onSetManualAnchor(latestManualAnchorRef.current, true);
      latestManualAnchorRef.current = null;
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

  // Bidirectional Full-Torso Live Signing Stage (Shot B faithful layout + PRUNE-1)
  if (stageMode === 'bidirectional') {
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

    // F11: Avoid giant 100%-underlined diff walls; show clean refined sentence unless diff < 50% or toggled
    const totalTokens = Math.max(1, diffTokens.length);
    const changedTokens = diffTokens.filter((t) => t.op !== 'equal').length;
    const heavyRewrite = changedTokens / totalTokens > 0.5;
    const renderInlineDiff = showWordDiff || !heavyRewrite;

    // Group adjacent equal/add/remove tokens into cohesive editorial phrase chips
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
              : 'Sample 18s Preview';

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

    // Zoomed pin thumbnail viewBox centered around activePin (Shot B spatial grounding, F16)
    const thumbW = 640;
    const thumbH = 260;
    const thumbX = Math.round(Math.min(1600 - thumbW, Math.max(0, activePin.x * 1600 - thumbW / 2)));
    const thumbY = Math.round(Math.min(900 - thumbH, Math.max(0, activePin.y * 900 - thumbH / 2)));

    const handleBiConfirmGood = async () => {
      if (!feedbackTarget) return;
      setBiFeedbackSending(true);
      const ok = await onSubmitFeedback(feedbackTarget.id, 'good');
      setBiFeedbackSending(false);
      if (ok) {
        setBiFeedbackNotice(null);
        setBiFeedbackOpen(false);
      } else {
        setBiFeedbackNotice('Saved locally — Sign-Speak API offline.');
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
        setBiFeedbackNotice('Saved locally — Sign-Speak API offline.');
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

              {/* Architectural corner framing reticle for 640x480 upper-torso ASL */}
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
                {/* P0-1: Manual Push-to-Sign slr.start / slr.stop fallback when SAD degrades or user overrides */}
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
              {/* Zoomed exhibit pin thumbnail framed inside Warm Matte Cream card */}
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
                    href={exhibit.plateImage}
                    x="0"
                    y="0"
                    width="1600"
                    height="900"
                    preserveAspectRatio={exhibit.sourceKind === 'custom' ? 'xMidYMid meet' : 'xMidYMid slice'}
                  />
                  <circle
                    cx={Math.round(activePin.x * 1600)}
                    cy={Math.round(activePin.y * 900)}
                    r="22"
                    fill="var(--accent-sky)"
                    stroke="var(--ink-1)"
                    strokeWidth="2.5"
                  />
                  <text
                    x={Math.round(activePin.x * 1600)}
                    y={Math.round(activePin.y * 900)}
                    fill="var(--on-sky)"
                    className="exhibit-pin-number"
                  >
                    {activePin.index}
                  </text>
                </svg>
              </div>

              {/* Dual-Pass Editorial Pipeline: Glance live draft vs Gaze refined */}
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

            {/* Dark Matte Inner Voice Confirmation Karaoke Capsule */}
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

            {/* Inline Bidirectional Feedback Card when opened from footer */}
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

            {/* Footer actions: Warm Cream Pills left + Velvet Sky-Blue Pin Annotation CTA right */}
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

  // Explore Mode — Dark Museum Stage + Transparent/Solid WebGL2 Avatar Stage (Shot A & Shot C)
  const overlayProps = {
    exhibit,
    activePin,
    quadrant,
    addPinMode,
    compactMobile,
    avatarShoulderClient,
    onSelectPin,
    onMovePin,
    onCreatePinAt,
  };

  // Rule 3: <video ref={avatarVideoRef}> stays visually-hidden ALWAYS; <canvas> stays mounted for transparent AND solid backing
  const avatarFrameContent = (
    <div
      className="avatar-frame"
      data-backing={slgBacking}
      data-tier={engineState.compositorTier}
    >
      <video
        ref={avatarVideoRef}
        poster={DARK_STAGE_POSTER}
        className="visually-hidden"
        playsInline
        muted
        autoPlay
        aria-hidden="true"
      />

      {showLiveCanvas ? (
        <canvas
          ref={avatarCanvasRef}
          className="avatar-canvas"
          aria-label={
            slgBacking === 'solid'
              ? `High-contrast solid ASL avatar (${AVATAR_LABELS[avatarSubject]})`
              : `Transparent spatial ASL avatar (${AVATAR_LABELS[avatarSubject]})`
          }
        />
      ) : (
        <div
          className="avatar-preview-frame"
          data-poster-ready={posterReady ? 'true' : 'false'}
          data-playing={previewPlaying ? 'true' : 'false'}
        >
          {exhibit.sampleVideo ? (
            <>
              <video
                ref={samplePreviewVideoRef}
                key={exhibit.sampleVideo}
                poster={DARK_STAGE_POSTER}
                className={`avatar-preview-video${exhibit.id === 'noaa-lightning' ? ' is-noaa-crop' : ''}${posterReady ? ' is-canvas-backed' : ''}`}
                src={exhibit.sampleVideo}
                playsInline
                muted
                loop
                preload="auto"
                aria-label={`${exhibit.sampleLabel ?? 'Public Domain ASL signer clip'} for ${exhibit.shortLabel}`}
              />
              <canvas
                ref={idlePosterCanvasRef}
                className={`avatar-poster-canvas${posterReady ? ' is-ready' : ''}`}
                aria-hidden="true"
              />
            </>
          ) : null}
          {exhibit.sampleVideo ? (
            <div
              className={`avatar-idle-overlay${previewPlaying ? ' is-playing' : ''}${posterReady ? ' has-poster' : ''}`}
            >
              <button
                type="button"
                className="avatar-play-btn"
                aria-label={
                  previewPlaying
                    ? 'Pause Public Domain ASL sample preview'
                    : 'Play Public Domain ASL sample preview'
                }
                onClick={toggleSamplePreview}
              >
                {previewPlaying ? <StopIcon size={14} /> : <PlayIcon size={14} />}
                <span>{previewPlaying ? 'Pause' : 'Play ASL'}</span>
              </button>
              {!previewPlaying && !posterReady ? (
                <span className="avatar-idle-caption">Spatial ASL preview</span>
              ) : null}
            </div>
          ) : (
            <div className="avatar-idle-overlay">
              <span className="avatar-idle-caption">Start Live ASL above</span>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const pageCount = exhibit.pageCount ?? 1;
  const currentPage = exhibit.currentPage ?? 1;

  return (
    <div className="stage-shell">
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
          {/* PRUNE-2: Zero stage-top-hint pills; show only active addPinMode banner or multi-page PDF stepper */}
          {addPinMode ? (
            <div className="stage-add-pin-badge" role="status">
              <span>Click anywhere on exhibit to place a spatial pin</span>
              <button type="button" className="btn-feedback-dark" onClick={onCancelAddPin}>
                Cancel
              </button>
            </div>
          ) : null}

          {pageCount > 1 && onSelectPdfPage ? (
            <div className="stage-stepper-control" role="group" aria-label="Uploaded PDF pages">
              <button
                type="button"
                className="stage-stepper-btn"
                disabled={currentPage <= 1}
                aria-label="Previous PDF page"
                onClick={() => onSelectPdfPage(currentPage - 1)}
              >
                Prev
              </button>
              <span className="stage-stepper-label tabular-nums">
                Page {currentPage} / {pageCount}
              </span>
              <button
                type="button"
                className="stage-stepper-btn"
                disabled={currentPage >= pageCount}
                aria-label="Next PDF page"
                onClick={() => onSelectPdfPage(currentPage + 1)}
              >
                Next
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

          {/* Desktop Safe-Quadrant Transparent / Solid WebGL2 Avatar Stage */}
          {!quadrant.dockedBelowStage ? (
            <div
              className={`avatar-stage-anchor${dragAnchorEnabled ? ' is-drag-enabled' : ''}${draggingAvatar ? ' is-dragging' : ''}`}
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
        </div>

        {/* Mobile (<=640px) Compact Docked Avatar Strip fused cleanly inside stage card */}
        {quadrant.dockedBelowStage ? (
          <div className="avatar-mobile-dock">
            <div className="avatar-stage-anchor is-mobile-docked">
              {avatarFrameContent}
            </div>
          </div>
        ) : null}

        {/* 2 Dark Matte Frosted Labeled Stage Pills (floating bottom-left on desktop, non-occluding footer row on mobile <=640px) */}
        <div
          className="stage-floating-controls"
          role="toolbar"
          aria-label="Spatial avatar stage controls"
          ref={controlsMenuRef}
        >
          <div className="stage-popover-anchor">
            <button
              type="button"
              className="stage-pill-control"
              aria-expanded={avatarMenuOpen}
              aria-haspopup="menu"
              aria-controls="avatar-controls-popover"
              aria-label="Avatar Controls: drag position, scale, signer subject, and 21 to 1 backing"
              onClick={() => setAvatarMenuOpen((prev) => !prev)}
            >
              <AvatarIcon size={16} />
              <span>Avatar</span>
            </button>

            {avatarMenuOpen ? (
              <div
                id="avatar-controls-popover"
                className="stage-controls-popover"
                role="menu"
                aria-label="Avatar stage settings"
              >
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={dragAnchorEnabled}
                  className="stage-popover-item"
                  onClick={() => {
                    if (dragAnchorEnabled && activePin.manualAvatarAnchor) {
                      onSetManualAnchor(null, true);
                    }
                    onToggleDragAnchor();
                  }}
                >
                  <MoveIcon size={16} />
                  <span>Drag Avatar</span>
                  <span className="stage-popover-val">{dragAnchorEnabled ? 'On' : 'Off'}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="stage-popover-item"
                  onClick={onCycleAvatarScale}
                >
                  <ScaleIcon size={16} />
                  <span>Avatar Scale</span>
                  <span className="stage-popover-val tabular-nums">{avatarScale}×</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="stage-popover-item"
                  onClick={onCycleAvatarSubject}
                >
                  <AvatarIcon size={16} />
                  <span>Signer Subject</span>
                  <span className="stage-popover-val">{AVATAR_LABELS[avatarSubject]}</span>
                </button>

                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={slgBacking === 'solid'}
                  className="stage-popover-item"
                  onClick={onToggleSlgBacking}
                >
                  <BackingIcon size={16} />
                  <span>21:1 Solid Backing</span>
                  <span className="stage-popover-val">
                    {slgBacking === 'solid' ? 'On' : 'Off'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="stage-popover-item"
                  onClick={() => {
                    if (samplePreviewVideoRef.current && !samplePreviewVideoRef.current.paused) {
                      samplePreviewVideoRef.current.pause();
                      setPreviewPlaying(false);
                    }
                    setAvatarMenuOpen(false);
                    onStopSigning();
                  }}
                >
                  <StopIcon size={16} />
                  <span>Stop Signing</span>
                  <span className="stage-popover-val">Reset</span>
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="stage-pill-control"
            aria-label="Open Pin Studio drawer for pins, glossary, and undo history"
            onClick={() => {
              setAvatarMenuOpen(false);
              onOpenPinDrawer();
            }}
          >
            <SlidersIcon size={16} />
            <span>Pin Studio</span>
          </button>
        </div>
      </section>
    </div>
  );
}
