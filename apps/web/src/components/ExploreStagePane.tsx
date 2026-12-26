import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ExhibitStageOverlay } from '../exhibits/ExhibitStageOverlay';
import { NoaaLightningSvg } from '../exhibits/NoaaLightningSvg';
import { solveSafeQuadrant } from '../state/engine-bridge';
import type { AlphaTunerParams, AvatarAnchor } from '../state/types';
import { prefetchSessionReceiptEmblem } from './asset-prefetch';
import { AvatarStageLayer, type AvatarStageLayerHandle } from './AvatarStageLayer';
import { resolveGlossSteps, usePinGlossSequences } from './GlossStepperCard';
import { PlayIcon, StopIcon } from './Icons';
import type { SpatialStageProps } from './SpatialStage';
import { StageFloatingToolbar } from './StageFloatingToolbar';
import { applyClampedGhostRect, computeDesktopShoulderClient, computeSpatialAvatarRect, computeStageAttentionMetrics, readInitialStageDims } from './stage-layout-helpers';

// Lazy-load inactive exhibit SVG vector wrappers out of initial index.js (<=193 kB)
const WestWingPlanSvg = lazy(() => import('../exhibits/WestWingPlanSvg').then((m) => ({ default: m.WestWingPlanSvg })));
const AdaCapitolSvg = lazy(() => import('../exhibits/AdaCapitolSvg').then((m) => ({ default: m.AdaCapitolSvg })));
const JwstOpticsSvg = lazy(() => import('../exhibits/JwstOpticsSvg').then((m) => ({ default: m.JwstOpticsSvg })));
const DnaReplicationSvg = lazy(() => import('../exhibits/DnaReplicationSvg').then((m) => ({ default: m.DnaReplicationSvg })));

const DEFAULT_ALPHA_TUNER: AlphaTunerParams = {
  alphaLow: 0.06,
  alphaHigh: 0.94,
  despillStrength: 0.25,
  preset: 'dark_studio',
};

export type ExploreStagePaneProps = Omit<
  SpatialStageProps,
  | 'stageMode' | 'segments' | 'videoSource' | 'webcamStream' | 'manualSigningActive'
  | 'activeCaptionText' | 'onRequestWebcam' | 'onSwitchToSample' | 'onStartManualSigning'
  | 'onStopManualSigning' | 'onTriggerGaze' | 'onCancelGaze' | 'onAcceptGaze' | 'onRevertGaze'
  | 'onPinAnnotation' | 'onSubmitFeedback' | 'onPlayKaraoke' | 'onStopKaraoke' | 'onExitBidirectional'
>;

export function ExploreStagePane(props: ExploreStagePaneProps) {
  const {
    exhibit, activePin, visiblePins, engineState, avatarSubject, avatarScale, slgBacking,
    alphaTuner = DEFAULT_ALPHA_TUNER, contrastMode, compareLegacyPip = false,
    avatarPlacementMode = 'spatial', dragAnchorEnabled, addPinMode, kioskMode = false,
    pdfThumbnails, previewPlaybackRate = 1, previewMirrored = false, previewLoop = true,
    onSelectPin, onMovePin, onCreatePinAt, onCancelAddPin, onSetManualAnchor, onToggleDragAnchor,
    onToggleCompareLegacyPip, onSetAvatarPlacementMode, onCycleAvatarScale, onCycleAvatarSubject,
    onToggleSlgBacking, onChangePlaybackRate, onToggleMirror, onChangeAlphaTunerParam,
    onApplyAlphaPreset, onStopSigning, onStartLiveSession, onOpenPinDrawer, onOpenPinQa,
    onOpenStudyDialog, onSelectPdfPage, onDropArtifactFile,
  } = props;
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const avatarAnchorRef = useRef<HTMLDivElement | null>(null);
  const mobilePipRef = useRef<HTMLDivElement | null>(null);
  const ghostAnchorRef = useRef<HTMLDivElement | null>(null);
  const liveCardRef = useRef<HTMLDivElement | null>(null);
  const avatarControlRef = useRef<AvatarStageLayerHandle | null>(null);
  const latestManualAnchorRef = useRef<AvatarAnchor | null>(null);

  const [stageDims, setStageDims] = useState(readInitialStageDims);
  const [draggingAvatar, setDraggingAvatar] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [glossStepIdx, setGlossStepIdx] = useState(0);
  const [effectivePosterReady, setEffectivePosterReady] = useState(false);
  const [avatarShoulderClient, setAvatarShoulderClient] = useState<{ x: number; y: number } | null>(null);
  const [legacyTargetClient, setLegacyTargetClient] = useState<{ x: number; y: number } | null>(null);
  const [mobilePipCenterClient, setMobilePipCenterClient] = useState<{ x: number; y: number } | null>(null);

  const pageCount = exhibit.pageCount ?? 1;
  const currentPage = exhibit.currentPage ?? 1;

  useEffect(() => {
    if (addPinMode || pageCount > 1 || compareLegacyPip) {
      void import('../styles/dialogs.css');
    }
  }, [addPinMode, pageCount, compareLegacyPip]);

  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) setStageDims({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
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
    [activePin.x, activePin.y, activePin.manualAvatarAnchor, avatarScale, compactMobile, stageDims.width, stageDims.height],
  );

  const hasSamplePreview = Boolean(exhibit.sampleVideo);
  const isClipLessLocalPreview = engineState.sessionOrigin === 'local_preview' && !hasSamplePreview;
  const showLiveCanvas =
    engineState.sessionOrigin === 'live_api' ||
    (hasSamplePreview &&
      (engineState.sessionOrigin === 'local_preview' || engineState.compositorTier !== 'preview'));
  const isLiveFirstCard = !showLiveCanvas && !hasSamplePreview;
  const pinGlossSequences = usePinGlossSequences(isLiveFirstCard);

  useEffect(() => {
    setGlossStepIdx(0);
  }, [exhibit.id, activePin.id]);

  const spatialRect = useMemo(
    () =>
      computeSpatialAvatarRect({
        quadrant,
        stageDims,
        hasManualAnchor: Boolean(activePin.manualAvatarAnchor),
        isLiveFirstCard,
      }),
    [quadrant, stageDims, activePin.manualAvatarAnchor, isLiveFirstCard],
  );
  const mobileGlossCue = useMemo(() => {
    if (!quadrant.dockedBelowStage || !isLiveFirstCard) return null;
    const steps = resolveGlossSteps(exhibit, activePin, pinGlossSequences);
    return steps.length > 0 ? steps[glossStepIdx % steps.length] ?? steps[0] ?? null : null;
  }, [quadrant.dockedBelowStage, isLiveFirstCard, exhibit, activePin, pinGlossSequences, glossStepIdx]);
  const narrowMobile =
    stageDims.width <= 364 ||
    (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 380);

  const attentionMetrics = useMemo(() => {
    if (!compareLegacyPip || stageDims.width <= 0 || stageDims.height <= 0) return null;
    return computeStageAttentionMetrics({ exhibit, activePin, stageDims, spatialRect });
  }, [compareLegacyPip, exhibit, activePin, stageDims, spatialRect]);

  const usingLegacyPipPlacement =
    compareLegacyPip && avatarPlacementMode === 'legacy_pip' && !quadrant.dockedBelowStage && Boolean(attentionMetrics);
  const avatarWidthPx = usingLegacyPipPlacement ? Math.round(attentionMetrics!.legacyPipRectPx.width) : spatialRect.width;
  const avatarHeightPx = usingLegacyPipPlacement ? Math.round(attentionMetrics!.legacyPipRectPx.height) : spatialRect.height;
  const avatarTranslateX = usingLegacyPipPlacement ? Math.round(attentionMetrics!.legacyPipRectPx.x) : spatialRect.x;
  const avatarTopPx = usingLegacyPipPlacement ? Math.round(attentionMetrics!.legacyPipRectPx.y) : spatialRect.y;
  const avatarTranslateY = avatarTopPx - Math.max(0, stageDims.height - avatarHeightPx);

  useLayoutEffect(() => {
    const el = avatarAnchorRef.current;
    if (!el || quadrant.dockedBelowStage) return;
    el.style.setProperty('--anchor-w', `${avatarWidthPx}px`);
    el.style.setProperty('--anchor-h', `${avatarHeightPx}px`);
    el.style.setProperty('--anchor-x', `${avatarTranslateX}px`);
    el.style.setProperty('--anchor-y', `${avatarTranslateY}px`);
  }, [quadrant.dockedBelowStage, avatarWidthPx, avatarHeightPx, avatarTranslateX, avatarTranslateY]);

  useLayoutEffect(() => {
    if (!ghostAnchorRef.current || !stageBoxRef.current || !usingLegacyPipPlacement) return;
    applyClampedGhostRect(ghostAnchorRef.current, stageBoxRef.current, spatialRect);
  }, [usingLegacyPipPlacement, spatialRect, activePin.id, stageDims.width, stageDims.height]);

  useLayoutEffect(() => {
    if (!stageBoxRef.current) {
      setAvatarShoulderClient(null);
      setLegacyTargetClient(null);
      setMobilePipCenterClient(null);
      return;
    }

    const updateAnchors = () => {
      if (quadrant.dockedBelowStage) {
        setAvatarShoulderClient(null);
        setLegacyTargetClient(null);
        const pipRect = mobilePipRef.current?.getBoundingClientRect();
        setMobilePipCenterClient(
          pipRect && pipRect.width > 0 ? { x: pipRect.left + pipRect.width / 2, y: pipRect.top } : null,
        );
        return;
      }

      setMobilePipCenterClient(null);
      const box = stageBoxRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0 || box.height <= 0) return;
      const transparentSigner =
        (showLiveCanvas && slgBacking === 'transparent') || (!showLiveCanvas && effectivePosterReady);
      setAvatarShoulderClient(
        computeDesktopShoulderClient({
          box,
          isLiveFirstCard,
          liveCardEl: liveCardRef.current,
          quadrant,
          spatialRect,
          transparentSigner,
        }),
      );
      setLegacyTargetClient(
        compareLegacyPip && attentionMetrics
          ? { x: box.left + attentionMetrics.legacyTargetPx.x, y: box.top + attentionMetrics.legacyTargetPx.y }
          : null,
      );
    };

    updateAnchors();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateAnchors) : null;
    if (isLiveFirstCard && liveCardRef.current) ro?.observe(liveCardRef.current);
    if (quadrant.dockedBelowStage && mobilePipRef.current) ro?.observe(mobilePipRef.current);
    window.addEventListener('scroll', updateAnchors, { passive: true });
    window.addEventListener('resize', updateAnchors, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('scroll', updateAnchors);
      window.removeEventListener('resize', updateAnchors);
    };
  }, [
    exhibit.id,
    isLiveFirstCard,
    quadrant,
    spatialRect,
    showLiveCanvas,
    effectivePosterReady,
    slgBacking,
    compareLegacyPip,
    attentionMetrics,
    stageDims.width,
    stageDims.height,
  ]);

  const handleAvatarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragAnchorEnabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = stageBoxRef.current?.getBoundingClientRect();
    if (!box) return;
    setDragOffset({ dx: e.clientX - box.left - avatarTranslateX, dy: e.clientY - box.top - avatarTopPx });
    latestManualAnchorRef.current = { x: quadrant.avatarX, y: avatarTopPx / Math.max(1, box.height) };
    setDraggingAvatar(true);
  };

  const handleAvatarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingAvatar || !stageBoxRef.current) return;
    const box = stageBoxRef.current.getBoundingClientRect();
    const nextAnchor = {
      x: (e.clientX - box.left - dragOffset.dx) / box.width,
      y: (e.clientY - box.top - dragOffset.dy) / box.height,
    };
    latestManualAnchorRef.current = nextAnchor;
    onSetManualAnchor(nextAnchor, false);
  };

  const handleAvatarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingAvatar) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (latestManualAnchorRef.current) {
      onSetManualAnchor(latestManualAnchorRef.current, true);
      latestManualAnchorRef.current = null;
    }
    setDraggingAvatar(false);
  };

  const handleStopPreviewAndSigning = useCallback(() => {
    avatarControlRef.current?.pauseSamplePreview();
    setGlossStepIdx(0);
    onStopSigning();
  }, [onStopSigning]);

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
    mobilePipCenterClient,
    onSelectPin,
    onMovePin,
    onCreatePinAt,
    onOpenPinQa,
  };
  const fallbackOverlay = <ExhibitStageOverlay {...overlayProps} />;

  const avatarLayer = (
    <AvatarStageLayer
      controlRef={avatarControlRef}
      liveCardRef={liveCardRef}
      exhibit={exhibit}
      activePin={activePin}
      engineState={engineState}
      avatarSubject={avatarSubject}
      slgBacking={slgBacking}
      alphaTuner={alphaTuner}
      contrastMode={contrastMode}
      quadrantSide={quadrant.side}
      dockedBelowStage={quadrant.dockedBelowStage}
      showLiveCanvas={showLiveCanvas}
      localPreviewActive={isClipLessLocalPreview}
      glossStepIdx={glossStepIdx}
      previewPlaying={previewPlaying}
      previewPlaybackRate={previewPlaybackRate}
      previewMirrored={previewMirrored}
      previewLoop={previewLoop}
      onGlossStepIdxChange={setGlossStepIdx}
      onPreviewPlayingChange={setPreviewPlaying}
      onEffectivePosterReadyChange={setEffectivePosterReady}
      onStopPreview={handleStopPreviewAndSigning}
      onStartLiveSession={onStartLiveSession}
    />
  );

  const stageToolbar = (
    <StageFloatingToolbar
      activePin={activePin}
      avatarSubject={avatarSubject}
      avatarScale={avatarScale}
      slgBacking={slgBacking}
      alphaTuner={alphaTuner}
      compareLegacyPip={compareLegacyPip}
      dragAnchorEnabled={dragAnchorEnabled}
      compactMobile={compactMobile}
      kioskMode={kioskMode}
      previewPlaybackRate={previewPlaybackRate}
      previewMirrored={previewMirrored}
      onSetManualAnchor={onSetManualAnchor}
      onToggleDragAnchor={onToggleDragAnchor}
      onToggleCompareLegacyPip={onToggleCompareLegacyPip}
      onCycleAvatarScale={onCycleAvatarScale}
      onCycleAvatarSubject={onCycleAvatarSubject}
      onToggleSlgBacking={onToggleSlgBacking}
      onChangePlaybackRate={onChangePlaybackRate}
      onToggleMirror={onToggleMirror}
      onChangeAlphaTunerParam={onChangeAlphaTunerParam}
      onApplyAlphaPreset={onApplyAlphaPreset}
      onStopPreviewAndSigning={handleStopPreviewAndSigning}
      onOpenPinDrawer={onOpenPinDrawer}
      onOpenStudyDialog={onOpenStudyDialog}
    />
  );

  return (
    <div className="stage-shell">
      <section
        className={`stage-dark${isFileDragOver ? ' is-drag-over' : ''}`}
        aria-label={`${exhibit.title} interactive spatial stage`}
        onDragOver={(e) => { e.preventDefault(); setIsFileDragOver(true); }}
        onDragLeave={() => setIsFileDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsFileDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onDropArtifactFile(file);
        }}
      >
        <div className="stage-viewport" ref={stageBoxRef}>
          {addPinMode ? (
            <div className="stage-add-pin-badge" role="status">
              <span>Click anywhere on exhibit to place a spatial pin</span>
              <button type="button" className="btn-feedback-dark" onClick={onCancelAddPin}>Cancel</button>
            </div>
          ) : null}

          {pageCount > 1 && onSelectPdfPage ? (
            <div className="stage-stepper-control" role="group" aria-label="Uploaded PDF pages">
              <button type="button" className="stage-stepper-btn" disabled={currentPage <= 1} aria-label="Previous PDF page" onClick={() => onSelectPdfPage(currentPage - 1)}>Prev</button>
              <span className="stage-stepper-label tabular-nums">Page {currentPage} / {pageCount} ({pagePins.length} {pagePins.length === 1 ? 'pin' : 'pins'})</span>
              <button type="button" className="stage-stepper-btn" disabled={currentPage >= pageCount} aria-label="Next PDF page" onClick={() => onSelectPdfPage(currentPage + 1)}>Next</button>
            </div>
          ) : null}

          {compareLegacyPip && attentionMetrics ? (
            <div className={`saccade-compare-hud${pageCount > 1 ? ' is-below-stepper' : ''}`} role="region" aria-label="Visual attention split comparison">
              <div className="saccade-mode-toggle" role="group" aria-label="Avatar placement mode">
                <button type="button" className="saccade-mode-btn" aria-pressed={avatarPlacementMode === 'spatial'} onClick={() => onSetAvatarPlacementMode?.('spatial')}>Spatial</button>
                <button type="button" className="saccade-mode-btn" aria-pressed={avatarPlacementMode === 'legacy_pip'} onClick={() => onSetAvatarPlacementMode?.('legacy_pip')}>Legacy PiP</button>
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

          {exhibit.id === 'noaa-lightning' ? (
            <NoaaLightningSvg {...overlayProps} />
          ) : exhibit.id === 'west-wing' ? (
            <Suspense fallback={fallbackOverlay}><WestWingPlanSvg {...overlayProps} /></Suspense>
          ) : exhibit.id === 'ada-capitol' ? (
            <Suspense fallback={fallbackOverlay}><AdaCapitolSvg {...overlayProps} /></Suspense>
          ) : exhibit.id === 'jwst-optics' ? (
            <Suspense fallback={fallbackOverlay}><JwstOpticsSvg {...overlayProps} /></Suspense>
          ) : exhibit.id === 'dna-replication' ? (
            <Suspense fallback={fallbackOverlay}><DnaReplicationSvg {...overlayProps} /></Suspense>
          ) : (
            fallbackOverlay
          )}

          {usingLegacyPipPlacement ? (
            <div ref={ghostAnchorRef} className="spatial-anchor-ghost" aria-hidden="true">
              <span className="spatial-ghost-label">Spatial Safe Quadrant</span>
            </div>
          ) : null}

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
              {avatarLayer}
            </div>
          ) : null}
        </div>

        {quadrant.dockedBelowStage ? (
          <div className="avatar-mobile-dock">
            <div ref={mobilePipRef} className="avatar-stage-anchor is-mobile-docked mobile-portrait-pip" data-testid="mobile-portrait-pip">
              {avatarLayer}
            </div>
            <div className="mobile-portrait-controls">
              {mobileGlossCue ? (
                <p className="mobile-gloss-cue" data-testid="mobile-gloss-cue" aria-live="polite">
                  {!narrowMobile ? (
                    <span className="mobile-gloss-cue-prefix">{mobileGlossCue.label}: </span>
                  ) : null}
                  {mobileGlossCue.gloss}
                </p>
              ) : null}
              {!showLiveCanvas && hasSamplePreview ? (
                <button type="button" className="avatar-play-btn mobile-dock-play-btn" aria-label={previewPlaying ? 'Pause Public Domain ASL sample preview' : 'Play Public Domain ASL sample preview'} onClick={() => avatarControlRef.current?.toggleSamplePreview()}>
                  {previewPlaying ? <StopIcon size={14} /> : <PlayIcon size={14} />}
                  <span>{previewPlaying ? 'Pause' : 'Play ASL'}</span>
                </button>
              ) : isClipLessLocalPreview ? (
                <button type="button" className="avatar-play-btn mobile-dock-play-btn" data-testid="mobile-stop-preview-btn" onClick={handleStopPreviewAndSigning}>
                  <StopIcon size={14} /><span>Stop Preview</span>
                </button>
              ) : !showLiveCanvas && !hasSamplePreview && onStartLiveSession ? (
                <button type="button" className="avatar-play-btn mobile-dock-play-btn" onMouseEnter={prefetchSessionReceiptEmblem} onFocus={prefetchSessionReceiptEmblem} onClick={onStartLiveSession}>
                  <PlayIcon size={14} /><span>Start Live</span>
                </button>
              ) : null}
              {stageToolbar}
            </div>
          </div>
        ) : null}

        {pageCount > 1 && onSelectPdfPage ? (
          <div className="pdf-thumb-strip" role="navigation" aria-label="PDF page thumbnails">
            {Array.from({ length: Math.min(pageCount, 12) }, (_, idx) => {
              const pNum = idx + 1;
              const pagePinCount = exhibit.pins.filter((p) => (p.pageNumber ?? 1) === pNum).length;
              const thumbSrc = pdfThumbnails?.[pNum];
              return (
                <button
                  key={pNum}
                  type="button"
                  className="pdf-thumb-btn"
                  aria-current={pNum === currentPage ? 'page' : undefined}
                  aria-label={`Jump to PDF page ${pNum} (${pagePinCount} ${pagePinCount === 1 ? 'pin' : 'pins'})`}
                  onClick={() => onSelectPdfPage(pNum)}
                >
                  {thumbSrc ? <img src={thumbSrc} alt="" className="pdf-thumb-img" /> : <span className="pdf-thumb-placeholder tabular-nums">P{pNum}</span>}
                  <span className="pdf-thumb-meta tabular-nums">P{pNum} · {pagePinCount}p</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {!quadrant.dockedBelowStage ? stageToolbar : null}
      </section>
    </div>
  );
}
