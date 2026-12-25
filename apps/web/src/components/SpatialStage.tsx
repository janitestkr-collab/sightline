import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AdaCapitolSvg } from '../exhibits/AdaCapitolSvg';
import { DnaReplicationSvg } from '../exhibits/DnaReplicationSvg';
import { ExhibitStageOverlay } from '../exhibits/ExhibitStageOverlay';
import { JwstOpticsSvg } from '../exhibits/JwstOpticsSvg';
import { NoaaLightningSvg } from '../exhibits/NoaaLightningSvg';
import { WestWingPlanSvg } from '../exhibits/WestWingPlanSvg';
import { getSightlineEngine, solveSafeQuadrant } from '../state/engine-bridge';
import {
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
} from '../state/preview-matte';
import { getV2Engines } from '../state/v2-engine-registry';
import type {
  AlphaMattePresetId,
  AlphaTunerParams,
  AvatarAnchor,
  AvatarPlacementMode,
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
  BookOpenIcon,
  CompareIcon,
  MoveIcon,
  PlayIcon,
  ScaleIcon,
  SlidersIcon,
  SparkTuneIcon,
  StopIcon,
} from './Icons';

const BidirectionalStagePane = lazy(() =>
  import('./BidirectionalStagePane').then((m) => ({ default: m.BidirectionalStagePane })),
);
const AlphaTunerPanel = lazy(() =>
  import('./AlphaTunerPanel').then((m) => ({ default: m.AlphaTunerPanel })),
);

export interface SpatialStageProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  visiblePins?: SpatialPin[];
  segments: TranscriptSegment[];
  stageMode: StageMode;
  videoSource: VideoSourceMode;
  webcamStream: MediaStream | null;
  engineState: EngineSessionSnapshot;
  avatarSubject: AvatarSubjectId;
  avatarScale: number;
  slgBacking: SlgBackingMode;
  alphaTuner?: AlphaTunerParams;
  contrastMode: ContrastMode;
  compareLegacyPip?: boolean;
  avatarPlacementMode?: AvatarPlacementMode;
  dragAnchorEnabled: boolean;
  addPinMode: boolean;
  kioskMode?: boolean;
  manualSigningActive: boolean;
  activeCaptionText: string;
  pdfThumbnails?: Record<number, string>;
  previewPlaybackRate?: number;
  previewMirrored?: boolean;
  previewLoop?: boolean;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  onCancelAddPin: () => void;
  onSetManualAnchor: (anchor: AvatarAnchor | null, commit?: boolean) => void;
  onToggleDragAnchor: () => void;
  onToggleCompareLegacyPip?: () => void;
  onSetAvatarPlacementMode?: (mode: AvatarPlacementMode) => void;
  onCycleAvatarScale: () => void;
  onCycleAvatarSubject: () => void;
  onToggleSlgBacking: () => void;
  onChangeAlphaTunerParam?: (
    key: 'alphaLow' | 'alphaHigh' | 'despillStrength',
    value: number,
  ) => void;
  onApplyAlphaPreset?: (preset: AlphaMattePresetId) => void;
  onStopSigning: () => void;
  onStartLiveSession?: () => void;
  onOpenPinDrawer: () => void;
  onOpenPinQa?: (pinId: string) => void;
  onOpenStudyDialog?: () => void;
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

const DEFAULT_ALPHA_TUNER: AlphaTunerParams = {
  alphaLow: 0.06,
  alphaHigh: 0.94,
  despillStrength: 0.25,
  preset: 'dark_studio',
};

function readInitialStageDims(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1440, height: 640 };
  const w = Math.max(320, window.innerWidth || 1440);
  if (w <= 640) {
    const stageW = Math.max(296, w - 24);
    return { width: stageW, height: Math.round((stageW * 9) / 16) };
  }
  const h = Math.max(480, Math.round((window.innerHeight || 900) * 0.615));
  return { width: Math.min(1360, w - 48), height: Math.min(576, h) };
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
  visiblePins,
  segments,
  stageMode,
  videoSource,
  webcamStream,
  engineState,
  avatarSubject,
  avatarScale,
  slgBacking,
  alphaTuner = DEFAULT_ALPHA_TUNER,
  contrastMode,
  compareLegacyPip = false,
  avatarPlacementMode = 'spatial',
  dragAnchorEnabled,
  addPinMode,
  kioskMode = false,
  manualSigningActive,
  activeCaptionText,
  pdfThumbnails,
  previewPlaybackRate = 1,
  previewMirrored = false,
  previewLoop = true,
  onSelectPin,
  onMovePin,
  onCreatePinAt,
  onCancelAddPin,
  onSetManualAnchor,
  onToggleDragAnchor,
  onToggleCompareLegacyPip,
  onSetAvatarPlacementMode,
  onCycleAvatarScale,
  onCycleAvatarSubject,
  onToggleSlgBacking,
  onChangeAlphaTunerParam,
  onApplyAlphaPreset,
  onStopSigning,
  onStartLiveSession,
  onOpenPinDrawer,
  onOpenPinQa,
  onOpenStudyDialog,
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
  const avatarAnchorRef = useRef<HTMLDivElement | null>(null);
  const ghostAnchorRef = useRef<HTMLDivElement | null>(null);
  const liveCardRef = useRef<HTMLDivElement | null>(null);
  const staticPosterImgRef = useRef<HTMLImageElement | null>(null);
  const samplePreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const idlePosterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const lastDrawnVideoTimeRef = useRef<number>(-1);
  const controlsMenuRef = useRef<HTMLDivElement | null>(null);
  const avatarTriggerRef = useRef<HTMLButtonElement | null>(null);
  const avatarPopoverRef = useRef<HTMLDivElement | null>(null);

  // Eval-v1.2 Mandate #1 FIX: Initialize stageDims synchronously from window.innerWidth to prevent 360x800 desktop->mobile video remount race
  const [stageDims, setStageDims] = useState(readInitialStageDims);
  const [draggingAvatar, setDraggingAvatar] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const latestManualAnchorRef = useRef<AvatarAnchor | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [posterReady, setPosterReady] = useState(false);
  const [staticPosterLoaded, setStaticPosterLoaded] = useState(false);
  const [staticPosterFailed, setStaticPosterFailed] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [alphaTunerOpen, setAlphaTunerOpen] = useState(false);
  const [avatarShoulderClient, setAvatarShoulderClient] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [legacyTargetClient, setLegacyTargetClient] = useState<{ x: number; y: number } | null>(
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

  // Dismiss Avatar Controls popover on Escape (restoring focus to trigger) or outside pointer
  useEffect(() => {
    if (!avatarMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setAvatarMenuOpen(false);
        avatarTriggerRef.current?.focus();
      }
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

  const handleAvatarMenuKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      avatarPopoverRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
    );
    if (items.length === 0) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIdx =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : current < 0
            ? 0
            : (current + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[nextIdx]?.focus();
  }, []);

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

  const isNoaaSampleClip = Boolean(exhibit.sampleVideo?.includes('noaa-lightning-asl'));

  // Attach W3-B WebGL2 / Canvas2D alpha compositor refs + fine-tuner shader params cleanly
  useEffect(() => {
    const stageBgHex = contrastMode === 'theater' ? '#000000' : '#11151e';
    getSightlineEngine().attachAvatarElements(
      avatarVideoRef.current,
      avatarCanvasRef.current,
      stageBgHex,
      {
        sampleVideoUrl: exhibit.sampleVideo,
        sampleVideoCrop: isNoaaSampleClip ? 'noaa' : 'center',
        highContrastBacking: slgBacking === 'solid',
        alphaLow: alphaTuner.alphaLow,
        alphaHigh: alphaTuner.alphaHigh,
        despillStrength: alphaTuner.despillStrength,
      },
    );
  }, [
    contrastMode,
    slgBacking,
    alphaTuner.alphaLow,
    alphaTuner.alphaHigh,
    alphaTuner.despillStrength,
    stageMode,
    quadrant.dockedBelowStage,
    showLiveCanvas,
    engineState.compositorTier,
    engineState.phase,
    engineState.sessionOrigin,
    exhibit.sampleVideo,
    isNoaaSampleClip,
  ]);

  // GPU-composited transform placement anchored flush to stage floor (bottom: 0) on desktop
  const isLiveFirstCard = !showLiveCanvas && !exhibit.sampleVideo;
  const spatialAvatarWidthPx = Math.round(quadrant.avatarW * stageDims.width);
  const spatialAvatarHeightPx = Math.round(quadrant.avatarH * stageDims.height);
  const baseSpatialTranslateX = Math.round(quadrant.avatarX * stageDims.width);
  // Mandate #1: Keep JWST Live-Avatar-first card in far upper-right obsidian margin
  // clear of both the Kapton sunshield rear flap (Pin 2) and Pin 4's callout pill
  const spatialAvatarTranslateX =
    isLiveFirstCard &&
    exhibit.id === 'jwst-optics' &&
    !activePin.manualAvatarAnchor &&
    !quadrant.dockedBelowStage
      ? Math.max(
          baseSpatialTranslateX,
          Math.max(12, stageDims.width - spatialAvatarWidthPx - 16),
        )
      : baseSpatialTranslateX;
  const spatialFloorTopPx = Math.max(0, stageDims.height - spatialAvatarHeightPx);
  const spatialAvatarTopPx = activePin.manualAvatarAnchor
    ? Math.round(quadrant.avatarY * stageDims.height)
    : spatialFloorTopPx;

  // Real DOM visual-attention split geometry using actual exhibit aspect dimensions (Mandate #2/#7)
  const attentionMetrics = useMemo(() => {
    if (!compareLegacyPip || stageDims.width <= 0 || stageDims.height <= 0) return null;
    const plateW = Math.max(100, exhibit.aspectWidth || 1600);
    const plateH = Math.max(100, exhibit.aspectHeight || 900);
    const scale = Math.min(stageDims.width / plateW, stageDims.height / plateH);
    const drawW = plateW * scale;
    const drawH = plateH * scale;
    const ox = (stageDims.width - drawW) / 2;
    const oy = (stageDims.height - drawH) / 2;
    const pinCenterPx = {
      x: ox + activePin.x * drawW,
      y: oy + activePin.y * drawH,
    };
    return getV2Engines().computeAttentionSplitMetrics({
      stageRect: { x: 0, y: 0, width: stageDims.width, height: stageDims.height },
      pinCenterPx,
      spatialAvatarRectPx: {
        x: spatialAvatarTranslateX,
        y: spatialAvatarTopPx,
        width: spatialAvatarWidthPx,
        height: spatialAvatarHeightPx,
      },
    });
  }, [
    compareLegacyPip,
    exhibit.aspectWidth,
    exhibit.aspectHeight,
    stageDims.width,
    stageDims.height,
    activePin.x,
    activePin.y,
    spatialAvatarTranslateX,
    spatialAvatarTopPx,
    spatialAvatarWidthPx,
    spatialAvatarHeightPx,
  ]);

  const usingLegacyPipPlacement =
    compareLegacyPip &&
    avatarPlacementMode === 'legacy_pip' &&
    !quadrant.dockedBelowStage &&
    Boolean(attentionMetrics);

  const avatarWidthPx = usingLegacyPipPlacement
    ? Math.round(attentionMetrics!.legacyPipRectPx.width)
    : spatialAvatarWidthPx;
  const avatarHeightPx = usingLegacyPipPlacement
    ? Math.round(attentionMetrics!.legacyPipRectPx.height)
    : spatialAvatarHeightPx;
  const avatarTranslateX = usingLegacyPipPlacement
    ? Math.round(attentionMetrics!.legacyPipRectPx.x)
    : spatialAvatarTranslateX;
  const floorTopPx = Math.max(0, stageDims.height - avatarHeightPx);
  const avatarTopPx = usingLegacyPipPlacement
    ? Math.round(attentionMetrics!.legacyPipRectPx.y)
    : spatialAvatarTopPx;
  const avatarTranslateY = avatarTopPx - floorTopPx;

  // Sync desktop avatar anchor geometry via CSS custom properties (ZERO inline style= in JSX)
  useLayoutEffect(() => {
    const el = avatarAnchorRef.current;
    if (!el || quadrant.dockedBelowStage) return;
    el.style.setProperty('--anchor-w', `${avatarWidthPx}px`);
    el.style.setProperty('--anchor-h', `${avatarHeightPx}px`);
    el.style.setProperty('--anchor-x', `${avatarTranslateX}px`);
    el.style.setProperty('--anchor-y', `${avatarTranslateY}px`);
  }, [
    quadrant.dockedBelowStage,
    avatarWidthPx,
    avatarHeightPx,
    avatarTranslateX,
    avatarTranslateY,
  ]);

  // Eval-v1.2 Mandate #1 FIX: Clamp .spatial-anchor-ghost strictly clear of active pin callout (.exhibit-pin-label-bg) & inside .stage-dark
  useLayoutEffect(() => {
    const ghostEl = ghostAnchorRef.current;
    const stageEl = stageBoxRef.current;
    if (!ghostEl || !stageEl || !usingLegacyPipPlacement) return;

    const stageRect = stageEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    const pad = 10;
    const maxW = Math.max(120, stageRect.width - pad * 2);
    const maxH = Math.max(96, stageRect.height - pad * 2);
    let gW = Math.min(spatialAvatarWidthPx, maxW);
    let gH = Math.min(spatialAvatarHeightPx, maxH);
    let gL = Math.max(pad, Math.min(stageRect.width - gW - pad, spatialAvatarTranslateX));
    let gT = Math.max(pad, Math.min(stageRect.height - gH - pad, spatialAvatarTopPx));

    const calloutNode = stageEl.querySelector<SVGElement>('.exhibit-pin-label-bg');
    if (calloutNode) {
      const cr = calloutNode.getBoundingClientRect();
      const cL = cr.left - stageRect.left;
      const cT = cr.top - stageRect.top;
      const cR = cr.right - stageRect.left;
      const cB = cr.bottom - stageRect.top;
      const gap = 14;
      const overlaps =
        gL < cR + gap && gL + gW > cL - gap && gT < cB + gap && gT + gH > cT - gap;

      if (overlaps) {
        const rightSpace = stageRect.width - pad - (cR + gap);
        const belowSpace = stageRect.height - pad - (cB + gap);
        const aboveSpace = cT - gap - pad;
        const leftSpace = cL - gap - pad;

        if (rightSpace >= 156) {
          gL = Math.round(cR + gap);
          gW = Math.min(gW, Math.round(rightSpace));
        } else if (belowSpace >= 96) {
          gT = Math.round(cB + gap);
          gH = Math.min(gH, Math.round(belowSpace));
        } else if (aboveSpace >= 96) {
          gH = Math.min(gH, Math.round(aboveSpace));
          gT = Math.max(pad, Math.round(cT - gap - gH));
        } else if (leftSpace >= 156) {
          gW = Math.min(gW, Math.round(leftSpace));
          gL = Math.max(pad, Math.round(cL - gap - gW));
        }
      }
    }

    // Final strict clamp inside .stage-viewport bounds
    gL = Math.max(pad, Math.min(stageRect.width - gW - pad, gL));
    gT = Math.max(pad, Math.min(stageRect.height - gH - pad, gT));
    gW = Math.max(96, Math.min(stageRect.width - gL - pad, gW));
    gH = Math.max(80, Math.min(stageRect.height - gT - pad, gH));

    ghostEl.style.setProperty('--ghost-x', `${Math.round(gL)}px`);
    ghostEl.style.setProperty('--ghost-y', `${Math.round(gT)}px`);
    ghostEl.style.setProperty('--ghost-w', `${Math.round(gW)}px`);
    ghostEl.style.setProperty('--ghost-h', `${Math.round(gH)}px`);
  }, [
    usingLegacyPipPlacement,
    spatialAvatarWidthPx,
    spatialAvatarHeightPx,
    spatialAvatarTranslateX,
    spatialAvatarTopPx,
    activePin.id,
    stageDims.width,
    stageDims.height,
  ]);

  const effectivePosterReady = posterReady || staticPosterLoaded;

  // Mandate #1 FIX: Compute JWST/DNA tether endpoint deterministically from
  // (spatialAvatarTranslateX, spatialAvatarTopPx, width, height) so there is ZERO
  // getBoundingClientRect() race during .avatar-stage-anchor's 380ms CSS transform transition
  // (gapToLeftEdge <= 2px immediately on exhibit switch).
  useLayoutEffect(() => {
    if (stageMode !== 'explore' || quadrant.dockedBelowStage || !stageBoxRef.current) {
      setAvatarShoulderClient(null);
      setLegacyTargetClient(null);
      return;
    }
    const updateAnchors = () => {
      const box = stageBoxRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0 || box.height <= 0) return;

      if (isLiveFirstCard) {
        const pad = 12;
        const topPad = exhibit.id === 'jwst-optics' ? 16 : pad;
        const cardW =
          liveCardRef.current?.offsetWidth ||
          Math.min(Math.max(0, spatialAvatarWidthPx - pad * 2), 248);
        const cardH = liveCardRef.current?.offsetHeight || 256;
        const cardLeft =
          quadrant.side === 'left'
            ? spatialAvatarTranslateX + pad
            : spatialAvatarTranslateX + spatialAvatarWidthPx - pad - cardW;
        const cardRight = cardLeft + cardW;
        const cardTop =
          exhibit.id === 'jwst-optics'
            ? spatialAvatarTopPx + topPad
            : spatialAvatarTopPx + Math.max(pad, (spatialAvatarHeightPx - cardH) / 2);
        const shoulderX = box.left + (quadrant.side === 'left' ? cardRight : cardLeft);
        const shoulderY = box.top + cardTop + cardH * 0.46;
        setAvatarShoulderClient({ x: shoulderX, y: shoulderY });
      } else {
        const avatarLeft = box.left + spatialAvatarTranslateX;
        const avatarRight = avatarLeft + spatialAvatarWidthPx;
        const avatarTop = box.top + spatialAvatarTopPx;
        const transparentSigner =
          (showLiveCanvas && slgBacking === 'transparent') ||
          (!showLiveCanvas && effectivePosterReady);
        const insetPx = transparentSigner ? spatialAvatarWidthPx * 0.26 : 2;
        const shoulderX =
          quadrant.side === 'right' ? avatarLeft + insetPx : avatarRight - insetPx;
        const shoulderY = avatarTop + spatialAvatarHeightPx * 0.36;
        setAvatarShoulderClient({ x: shoulderX, y: shoulderY });
      }

      if (compareLegacyPip && attentionMetrics) {
        setLegacyTargetClient({
          x: box.left + attentionMetrics.legacyTargetPx.x,
          y: box.top + attentionMetrics.legacyTargetPx.y,
        });
      } else {
        setLegacyTargetClient(null);
      }
    };
    updateAnchors();
    const cardObserver =
      isLiveFirstCard && liveCardRef.current && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(updateAnchors)
        : null;
    if (cardObserver && liveCardRef.current) {
      cardObserver.observe(liveCardRef.current);
    }
    window.addEventListener('scroll', updateAnchors, { passive: true });
    window.addEventListener('resize', updateAnchors, { passive: true });
    return () => {
      cardObserver?.disconnect();
      window.removeEventListener('scroll', updateAnchors);
      window.removeEventListener('resize', updateAnchors);
    };
  }, [
    stageMode,
    exhibit.id,
    isLiveFirstCard,
    quadrant.dockedBelowStage,
    quadrant.side,
    spatialAvatarTranslateX,
    spatialAvatarTopPx,
    spatialAvatarWidthPx,
    spatialAvatarHeightPx,
    showLiveCanvas,
    effectivePosterReady,
    slgBacking,
    compareLegacyPip,
    attentionMetrics,
    stageDims.width,
    stageDims.height,
  ]);

  // Reset idle poster state cleanly when exhibit changes + detect already-cached instant WebP poster
  useEffect(() => {
    setPosterReady(false);
    setStaticPosterFailed(false);
    setPreviewPlaying(false);
    lastDrawnVideoTimeRef.current = -1;
    const img = staticPosterImgRef.current;
    if (exhibit.samplePoster && img && img.complete && img.naturalWidth > 0) {
      setStaticPosterLoaded(true);
    } else {
      setStaticPosterLoaded(false);
    }
  }, [exhibit.sampleVideo, exhibit.samplePoster, exhibit.id]);

  // Keep Deaf Study replay controls (speed + loop) synced to preview video
  useEffect(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid) return;
    vid.playbackRate = previewPlaybackRate;
    vid.loop = previewLoop;
  }, [previewPlaybackRate, previewLoop, exhibit.sampleVideo, exhibit.id]);

  // Draw a cleanly cropped, alpha-keyed signer frame onto the idle/playing preview canvas (Mandate #1)
  const drawCroppedIdleFrame = useCallback(
    (vid: HTMLVideoElement, applyCurtainKey: boolean): boolean => {
      const canvas = idlePosterCanvasRef.current;
      if (!canvas || vid.readyState < 2 || vid.videoWidth <= 0 || vid.videoHeight <= 0) {
        return false;
      }
      // Mandate #4: 3:4 portrait signing canvas on mobile (240x320) vs 4:3 desktop (420x315)
      const targetW = quadrant.dockedBelowStage ? 240 : 420;
      const targetH = quadrant.dockedBelowStage ? 320 : 315;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: applyCurtainKey });
      if (!ctx) return false;

      const cropMode = isNoaaSampleClip ? 'noaa' : 'center';
      const crop = computePreviewSourceCrop(
        vid.videoWidth,
        vid.videoHeight,
        targetW,
        targetH,
        cropMode,
      );

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.save();
      if (previewMirrored) {
        ctx.translate(targetW, 0);
        ctx.scale(-1, 1);
      }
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
      ctx.restore();

      if (applyCurtainKey) {
        try {
          const img = ctx.getImageData(0, 0, targetW, targetH);
          const data = img.data;
          const contentLeft = crop.dx;
          const contentRight = crop.dx + crop.dw;
          if (cropMode === 'noaa') {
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
                  alphaTuner,
                );
                data[idx + 3] = Math.round(alpha * 255);
              }
            }
          } else {
            for (let y = 0; y < targetH; y++) {
              for (let x = 0; x < targetW; x++) {
                const idx = (y * targetW + x) * 4;
                const alpha = computeBottomAnchoredPortraitAlpha(x, y, targetW, targetH);
                data[idx + 3] = Math.round(((data[idx + 3] ?? 255) / 255) * alpha * 255);
              }
            }
          }
          ctx.putImageData(img, 0, 0);
        } catch {
          // Keep cleanly cropped drawImage frame if pixel readback is restricted
        }
      }
      return true;
    },
    [
      isNoaaSampleClip,
      quadrant.dockedBelowStage,
      previewMirrored,
      alphaTuner.alphaLow,
      alphaTuner.alphaHigh,
      alphaTuner.despillStrength,
    ],
  );

  // Mandate #1: Include exhibit.id in poster effect + work seamlessly with preload="metadata"
  useEffect(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid || !exhibit.sampleVideo || stageMode !== 'explore' || showLiveCanvas) return;
    let cancelled = false;

    const paintPoster = () => {
      if (cancelled) return;
      if (drawCroppedIdleFrame(vid, true)) {
        lastDrawnVideoTimeRef.current = vid.currentTime;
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

    const handleLoadedMetadata = () => {
      seekToSignerFrame();
    };

    const handleLoadedData = () => {
      if (!cancelled && !previewPlaying) {
        if (Number.isFinite(vid.duration) && vid.duration > 2.2 && vid.currentTime < 0.5) {
          seekToSignerFrame();
        } else {
          paintPoster();
        }
      }
    };

    vid.addEventListener('seeked', handleSeeked);
    vid.addEventListener('loadedmetadata', handleLoadedMetadata);
    vid.addEventListener('loadeddata', handleLoadedData);
    vid.addEventListener('canplay', handleLoadedData);
    if (vid.readyState >= 2) {
      seekToSignerFrame();
    } else if (vid.readyState >= 1) {
      seekToSignerFrame();
    }
    return () => {
      cancelled = true;
      vid.removeEventListener('seeked', handleSeeked);
      vid.removeEventListener('loadedmetadata', handleLoadedMetadata);
      vid.removeEventListener('loadeddata', handleLoadedData);
      vid.removeEventListener('canplay', handleLoadedData);
    };
  }, [
    exhibit.sampleVideo,
    exhibit.id,
    stageMode,
    showLiveCanvas,
    previewPlaying,
    drawCroppedIdleFrame,
  ]);

  // Mandate #1: Keep dark-curtain alpha keying ACTIVE during Play ASL (applyCurtainKey=true)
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
      if (vid.readyState >= 2 && vid.currentTime !== lastDrawnVideoTimeRef.current) {
        if (drawCroppedIdleFrame(vid, true)) {
          lastDrawnVideoTimeRef.current = vid.currentTime;
          setPosterReady(true);
        }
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

  // Lazy-loaded Bidirectional Full-Torso Live Signing Stage (keeps critical Explore index.js <220 kB)
  if (stageMode === 'bidirectional') {
    return (
      <Suspense fallback={null}>
        <BidirectionalStagePane
          exhibit={exhibit}
          activePin={activePin}
          segments={segments}
          videoSource={videoSource}
          webcamStream={webcamStream}
          engineState={engineState}
          manualSigningActive={manualSigningActive}
          activeCaptionText={activeCaptionText}
          onOpenPinDrawer={onOpenPinDrawer}
          onRequestWebcam={onRequestWebcam}
          onSwitchToSample={onSwitchToSample}
          onStartManualSigning={onStartManualSigning}
          onStopManualSigning={onStopManualSigning}
          onTriggerGaze={onTriggerGaze}
          onCancelGaze={onCancelGaze}
          onAcceptGaze={onAcceptGaze}
          onRevertGaze={onRevertGaze}
          onPinAnnotation={onPinAnnotation}
          onSubmitFeedback={onSubmitFeedback}
          onPlayKaraoke={onPlayKaraoke}
          onStopKaraoke={onStopKaraoke}
          onExitBidirectional={onExitBidirectional}
        />
      </Suspense>
    );
  }

  // Explore Mode — Dark Museum Stage + Transparent/Solid WebGL2 Avatar Stage (Shot A & Shot C)
  const pagePins = visiblePins && visiblePins.length > 0 ? visiblePins : exhibit.pins;
  const overlayProps = {
    exhibit,
    activePin,
    visiblePins: pagePins,
    quadrant,
    addPinMode,
    compactMobile,
    kioskMode,
    compareLegacyPip,
    avatarShoulderClient,
    legacyTargetClient,
    onSelectPin,
    onMovePin,
    onCreatePinAt,
    onOpenPinQa,
  };

  // Rule 3: <video ref={avatarVideoRef}> stays visually-hidden ALWAYS; <canvas> stays mounted for transparent AND solid backing
  const hasSamplePreview = Boolean(exhibit.sampleVideo);
  const showInstantStaticPoster =
    Boolean(exhibit.samplePoster) && !staticPosterFailed && !previewPlaying && !posterReady;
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
      ) : hasSamplePreview ? (
        <div
          className="avatar-preview-frame"
          data-poster-ready={effectivePosterReady ? 'true' : 'false'}
          data-playing={previewPlaying ? 'true' : 'false'}
        >
          <video
            ref={samplePreviewVideoRef}
            key={exhibit.sampleVideo}
            poster={DARK_STAGE_POSTER}
            className={`avatar-preview-video${isNoaaSampleClip ? ' is-noaa-crop' : ''}${effectivePosterReady ? ' is-canvas-backed' : ''}`}
            src={exhibit.sampleVideo}
            playsInline
            muted
            loop={previewLoop}
            preload="metadata"
            aria-label={`${exhibit.sampleLabel ?? 'Public Domain ASL signer clip'} for ${exhibit.shortLabel}`}
          />
          {showInstantStaticPoster && exhibit.samplePoster ? (
            <img
              ref={staticPosterImgRef}
              src={exhibit.samplePoster}
              alt=""
              decoding="async"
              fetchPriority="high"
              className={`avatar-instant-poster${staticPosterLoaded ? ' is-ready' : ''}`}
              onLoad={() => setStaticPosterLoaded(true)}
              onError={() => {
                setStaticPosterFailed(true);
                setStaticPosterLoaded(false);
              }}
            />
          ) : null}
          <canvas
            ref={idlePosterCanvasRef}
            className={`avatar-poster-canvas${posterReady ? ' is-ready' : ''}`}
            aria-hidden="true"
          />
          {!quadrant.dockedBelowStage ? (
            <div
              className={`avatar-idle-overlay${previewPlaying ? ' is-playing' : ''}${effectivePosterReady ? ' has-poster' : ''}`}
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
              {!previewPlaying && !effectivePosterReady ? (
                <span className="avatar-idle-caption">Spatial ASL preview</span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className="avatar-preview-frame is-live-first"
          data-exhibit={exhibit.id}
          data-side={quadrant.side}
          data-poster-ready="true"
          data-live-avatar-ready="true"
        >
          <div ref={liveCardRef} className="avatar-live-first-card">
            <img
              src="/plates/empty-upload-emblem.webp"
              width={112}
              height={112}
              decoding="async"
              alt=""
              className="emblem-plate-img avatar-live-first-plate"
            />
            <p className="avatar-live-first-title">Live ASL Avatar Ready</p>
            <p className="avatar-live-first-sub">
              Real-time Sign-Speak slg.3 for {exhibit.shortLabel}
            </p>
            {!quadrant.dockedBelowStage && onStartLiveSession ? (
              <button
                type="button"
                className="avatar-play-btn"
                onClick={onStartLiveSession}
              >
                <PlayIcon size={14} />
                <span>Start Live Session</span>
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );

  const stageControlsToolbar = (
    <div
      className="stage-floating-controls"
      role="toolbar"
      aria-label="Spatial avatar stage controls"
      ref={controlsMenuRef}
    >
      <div className="stage-popover-anchor">
        <button
          ref={avatarTriggerRef}
          type="button"
          className="stage-pill-control"
          aria-expanded={avatarMenuOpen}
          aria-haspopup="menu"
          aria-controls="avatar-controls-popover"
          aria-label="Avatar Controls: drag position, scale, signer subject, and 21 to 1 backing"
          onClick={() => setAvatarMenuOpen((prev) => !prev)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setAvatarMenuOpen(true);
              requestAnimationFrame(() => {
                avatarPopoverRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
              });
            }
          }}
        >
          <AvatarIcon size={16} />
          <span>Avatar</span>
        </button>

        {avatarMenuOpen ? (
          <div
            ref={avatarPopoverRef}
            id="avatar-controls-popover"
            className="stage-controls-popover"
            role="menu"
            aria-label="Avatar stage settings"
            onKeyDown={handleAvatarMenuKeyDown}
          >
            {/* Hide no-op Drag Avatar on <=640px mobile & Kiosk Mode */}
            {!compactMobile && !kioskMode ? (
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
                  setAvatarMenuOpen(false);
                }}
              >
                <MoveIcon size={16} />
                <span>Drag Avatar</span>
                <span className="stage-popover-val">{dragAnchorEnabled ? 'On' : 'Off'}</span>
              </button>
            ) : null}

            <button
              type="button"
              role="menuitem"
              className="stage-popover-item"
              onClick={() => {
                onCycleAvatarScale();
                setAvatarMenuOpen(false);
              }}
            >
              <ScaleIcon size={16} />
              <span>Avatar Scale</span>
              <span className="stage-popover-val tabular-nums">{avatarScale}×</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="stage-popover-item"
              onClick={() => {
                onCycleAvatarSubject();
                setAvatarMenuOpen(false);
              }}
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
              onClick={() => {
                onToggleSlgBacking();
                setAvatarMenuOpen(false);
              }}
            >
              <BackingIcon size={16} />
              <span>21:1 Solid Backing</span>
              <span className="stage-popover-val">
                {slgBacking === 'solid' ? 'On' : 'Off'}
              </span>
            </button>

            {onToggleCompareLegacyPip && !compactMobile ? (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={compareLegacyPip}
                className="stage-popover-item"
                onClick={() => {
                  onToggleCompareLegacyPip();
                  setAvatarMenuOpen(false);
                }}
              >
                <CompareIcon size={16} />
                <span>Compare Legacy PiP</span>
                <span className="stage-popover-val">
                  {compareLegacyPip ? 'On' : 'Off'}
                </span>
              </button>
            ) : null}

            {/* Mandate #8: WebGL2 Alpha Matte Fine-Tuner (alphaLow / alphaHigh / despillStrength + 3 presets) */}
            {onChangeAlphaTunerParam && onApplyAlphaPreset ? (
              <div className="alpha-tuner-section">
                <button
                  type="button"
                  className="stage-popover-item"
                  aria-expanded={alphaTunerOpen}
                  aria-controls="alpha-tuner-panel"
                  onClick={() => setAlphaTunerOpen((prev) => !prev)}
                >
                  <SparkTuneIcon size={16} />
                  <span>Alpha Matte Tuner</span>
                  <span className="stage-popover-val">
                    {alphaTunerOpen ? 'Hide' : alphaTuner.preset === 'dark_studio' ? 'Studio' : alphaTuner.preset === 'bright_pdf' ? 'PDF' : alphaTuner.preset === 'solid_21' ? '21:1' : 'Custom'}
                  </span>
                </button>

                {alphaTunerOpen ? (
                  <Suspense fallback={null}>
                    <AlphaTunerPanel
                      alphaTuner={alphaTuner}
                      onChangeAlphaTunerParam={onChangeAlphaTunerParam}
                      onApplyAlphaPreset={onApplyAlphaPreset}
                    />
                  </Suspense>
                ) : null}
              </div>
            ) : null}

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

      {!kioskMode ? (
        <button
          type="button"
          className="stage-pill-control"
          aria-label="Open Pin Studio drawer for pins, Q&A, glossary, and undo history"
          onClick={() => {
            setAvatarMenuOpen(false);
            onOpenPinDrawer();
          }}
        >
          <SlidersIcon size={16} />
          <span>Pin Studio</span>
        </button>
      ) : null}

      {onOpenStudyDialog && !kioskMode ? (
        <button
          type="button"
          className="stage-pill-control"
          aria-label="Open Deaf Study Studio for Pin Quiz and ASL Glossary Flashcards"
          onClick={() => {
            setAvatarMenuOpen(false);
            onOpenStudyDialog();
          }}
        >
          <BookOpenIcon size={16} />
          <span>Study</span>
        </button>
      ) : null}
    </div>
  );

  const pageCount = exhibit.pageCount ?? 1;
  const currentPage = exhibit.currentPage ?? 1;

  useEffect(() => {
    if (addPinMode || pageCount > 1) {
      void import('../styles/dialogs.css');
    }
  }, [addPinMode, pageCount]);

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
                Page {currentPage} / {pageCount} ({pagePins.length} pins)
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

          {/* Real DOM Saccade Pixel Reduction HUD (strictly visible when Compare Legacy PiP is On) */}
          {compareLegacyPip && attentionMetrics ? (
            <div
              className={`saccade-compare-hud${pageCount > 1 ? ' is-below-stepper' : ''}`}
              role="region"
              aria-label="Visual attention split comparison"
            >
              <div className="saccade-mode-toggle" role="group" aria-label="Avatar placement mode">
                <button
                  type="button"
                  className="saccade-mode-btn"
                  aria-pressed={avatarPlacementMode === 'spatial'}
                  onClick={() => onSetAvatarPlacementMode?.('spatial')}
                >
                  Spatial
                </button>
                <button
                  type="button"
                  className="saccade-mode-btn"
                  aria-pressed={avatarPlacementMode === 'legacy_pip'}
                  onClick={() => onSetAvatarPlacementMode?.('legacy_pip')}
                >
                  Legacy PiP
                </button>
              </div>
              <span className="saccade-delta-readout tabular-nums">
                {attentionMetrics.savedPixelsPx > 0
                  ? `-${attentionMetrics.savedPixelsPx} px (${attentionMetrics.reductionPercent}% less travel)`
                  : attentionMetrics.savedPixelsPx === 0
                    ? `0 px (${attentionMetrics.spatialVisualAngleDeg} deg equal)`
                    : `+${Math.abs(attentionMetrics.savedPixelsPx)} px (${attentionMetrics.spatialVisualAngleDeg} deg vs ${attentionMetrics.legacyVisualAngleDeg} deg)`}
              </span>
            </div>
          ) : null}

          {/* Interactive Museum Exhibit SVG Overlay Stage */}
          {exhibit.id === 'noaa-lightning' ? (
            <NoaaLightningSvg {...overlayProps} />
          ) : exhibit.id === 'west-wing' ? (
            <WestWingPlanSvg {...overlayProps} />
          ) : exhibit.id === 'ada-capitol' ? (
            <AdaCapitolSvg {...overlayProps} />
          ) : exhibit.id === 'jwst-optics' ? (
            <JwstOpticsSvg {...overlayProps} />
          ) : exhibit.id === 'dna-replication' ? (
            <DnaReplicationSvg {...overlayProps} />
          ) : (
            <ExhibitStageOverlay {...overlayProps} />
          )}

          {/* Spatial anchor ghost outline clamped strictly clear of pin callout & inside .stage-dark */}
          {usingLegacyPipPlacement ? (
            <div
              ref={ghostAnchorRef}
              className="spatial-anchor-ghost"
              aria-hidden="true"
            >
              <span className="spatial-ghost-label">Spatial Safe Quadrant</span>
            </div>
          ) : null}

          {/* Desktop Safe-Quadrant Transparent / Solid WebGL2 Avatar Stage */}
          {!quadrant.dockedBelowStage ? (
            <div
              ref={avatarAnchorRef}
              className={`avatar-stage-anchor${dragAnchorEnabled ? ' is-drag-enabled' : ''}${draggingAvatar ? ' is-dragging' : ''}${usingLegacyPipPlacement ? ' is-legacy-pip' : ''}`}
              data-placement={usingLegacyPipPlacement ? 'legacy_pip' : 'spatial'}
              onPointerDown={handleAvatarPointerDown}
              onPointerMove={handleAvatarPointerMove}
              onPointerUp={handleAvatarPointerUp}
              onPointerCancel={handleAvatarPointerUp}
            >
              {avatarFrameContent}
            </div>
          ) : null}
        </div>

        {/* Mandate #4: Mobile (<=640px) 3:4 Portrait Signer PiP beside compact vertical controls */}
        {quadrant.dockedBelowStage ? (
          <div className="avatar-mobile-dock">
            <div
              className="avatar-stage-anchor is-mobile-docked mobile-portrait-pip"
              data-testid="mobile-portrait-pip"
            >
              {avatarFrameContent}
            </div>
            <div className="mobile-portrait-controls">
              {!showLiveCanvas && hasSamplePreview ? (
                <button
                  type="button"
                  className="avatar-play-btn mobile-dock-play-btn"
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
              ) : !showLiveCanvas && !hasSamplePreview && onStartLiveSession ? (
                <button
                  type="button"
                  className="avatar-play-btn mobile-dock-play-btn"
                  onClick={onStartLiveSession}
                >
                  <PlayIcon size={14} />
                  <span>Start Live</span>
                </button>
              ) : null}
              {stageControlsToolbar}
            </div>
          </div>
        ) : null}

        {/* Multi-page PDF Thumbnail Strip (Mandate #7: visual quick-jump strip for multi-page PDFs) */}
        {pageCount > 1 && onSelectPdfPage ? (
          <div className="pdf-thumb-strip" role="navigation" aria-label="PDF page thumbnails">
            {Array.from({ length: Math.min(pageCount, 12) }, (_, idx) => {
              const pNum = idx + 1;
              const isCurrent = pNum === currentPage;
              const pagePinCount = exhibit.pins.filter((p) => (p.pageNumber ?? 1) === pNum).length;
              const thumbSrc = pdfThumbnails?.[pNum];
              return (
                <button
                  key={pNum}
                  type="button"
                  className="pdf-thumb-btn"
                  aria-current={isCurrent ? 'page' : undefined}
                  aria-label={`Jump to PDF page ${pNum} (${pagePinCount} pins)`}
                  onClick={() => onSelectPdfPage(pNum)}
                >
                  {thumbSrc ? (
                    <img src={thumbSrc} alt="" className="pdf-thumb-img" />
                  ) : (
                    <span className="pdf-thumb-placeholder tabular-nums">P{pNum}</span>
                  )}
                  <span className="pdf-thumb-meta tabular-nums">
                    P{pNum} · {pagePinCount}p
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Desktop Matte Labeled Stage Pills (Avatar + Pin Studio + Study) */}
        {!quadrant.dockedBelowStage ? stageControlsToolbar : null}
      </section>
    </div>
  );
}
