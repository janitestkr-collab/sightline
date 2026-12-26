import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { getSightlineEngine } from '../state/engine-bridge';
import type {
  AlphaTunerParams,
  AvatarSubjectId,
  ContrastMode,
  EngineSessionSnapshot,
  ExhibitAsset,
  SlgBackingMode,
  SpatialPin,
} from '../state/types';
import { GlossStepperCard } from './GlossStepperCard';
import { PlayIcon, StopIcon } from './Icons';
import { paintCroppedIdleFrame } from './stage-layout-helpers';

const DARK_STAGE_POSTER =
  'data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 9%22%3E%3Crect width=%2216%22 height=%229%22 fill=%22%230c1018%22/%3E%3C/svg%3E';

const AVATAR_LABELS: Record<AvatarSubjectId, string> = {
  'v2-subject-1': 'Avatar 1',
  'v2-subject-2': 'Avatar 2',
  'v2-subject-3': 'Avatar 3',
};

function resolvePortraitPosterUrl(exhibit: ExhibitAsset): string | undefined {
  if (exhibit.samplePosterPortrait) return exhibit.samplePosterPortrait;
  return exhibit.samplePoster?.replace(/-poster\.webp$/i, '-poster-portrait.webp');
}

export interface AvatarStageLayerHandle {
  toggleSamplePreview: () => void;
  pauseSamplePreview: () => void;
}

export interface AvatarStageLayerProps {
  controlRef?: Ref<AvatarStageLayerHandle>;
  liveCardRef?: Ref<HTMLDivElement>;
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  engineState: EngineSessionSnapshot;
  avatarSubject: AvatarSubjectId;
  slgBacking: SlgBackingMode;
  alphaTuner: AlphaTunerParams;
  contrastMode: ContrastMode;
  quadrantSide?: 'left' | 'right' | 'bottom';
  dockedBelowStage: boolean;
  showLiveCanvas: boolean;
  localPreviewActive?: boolean;
  glossStepIdx?: number;
  previewPlaying: boolean;
  previewPlaybackRate: number;
  previewMirrored: boolean;
  previewLoop: boolean;
  onGlossStepIdxChange?: (nextIdx: number) => void;
  onPreviewPlayingChange: (playing: boolean) => void;
  onEffectivePosterReadyChange: (ready: boolean) => void;
  onStopPreview?: () => void;
  onStartLiveSession?: () => void;
}

export function AvatarStageLayer({
  controlRef,
  liveCardRef,
  exhibit,
  activePin,
  engineState,
  avatarSubject,
  slgBacking,
  alphaTuner,
  contrastMode,
  quadrantSide = 'right',
  dockedBelowStage,
  showLiveCanvas,
  localPreviewActive = false,
  glossStepIdx,
  previewPlaying,
  previewPlaybackRate,
  previewMirrored,
  previewLoop,
  onGlossStepIdxChange,
  onPreviewPlayingChange,
  onEffectivePosterReadyChange,
  onStopPreview,
  onStartLiveSession,
}: AvatarStageLayerProps) {
  const avatarVideoRef = useRef<HTMLVideoElement | null>(null);
  const avatarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticPosterImgRef = useRef<HTMLImageElement | null>(null);
  const samplePreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const idlePosterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const lastDrawnVideoTimeRef = useRef<number>(-1);

  const [posterReady, setPosterReady] = useState(false);
  const [staticPosterLoaded, setStaticPosterLoaded] = useState(false);
  const [staticPosterFailed, setStaticPosterFailed] = useState(false);
  const [portraitPosterFallback, setPortraitPosterFallback] = useState(false);
  const [glossResetSignal, setGlossResetSignal] = useState(0);

  const hasSamplePreview = Boolean(exhibit.sampleVideo);
  const isNoaaSampleClip = Boolean(exhibit.sampleVideo?.includes('noaa-lightning-asl'));
  const effectivePosterReady = posterReady || staticPosterLoaded;
  const portraitPosterUrl = resolvePortraitPosterUrl(exhibit);
  const activeStaticPosterSrc =
    dockedBelowStage && portraitPosterUrl && !portraitPosterFallback
      ? portraitPosterUrl
      : exhibit.samplePoster;

  useEffect(() => {
    onEffectivePosterReadyChange(effectivePosterReady);
  }, [effectivePosterReady, onEffectivePosterReadyChange]);

  useEffect(() => {
    const stageBgHex = contrastMode === 'theater' ? '#000000' : '#11151e';
    getSightlineEngine().attachAvatarElements(avatarVideoRef.current, avatarCanvasRef.current, stageBgHex, {
      sampleVideoUrl: exhibit.sampleVideo,
      sampleVideoCrop: isNoaaSampleClip ? 'noaa' : 'center',
      highContrastBacking: slgBacking === 'solid',
      alphaLow: alphaTuner.alphaLow,
      alphaHigh: alphaTuner.alphaHigh,
      despillStrength: alphaTuner.despillStrength,
    });
  }, [
    contrastMode,
    slgBacking,
    alphaTuner.alphaLow,
    alphaTuner.alphaHigh,
    alphaTuner.despillStrength,
    dockedBelowStage,
    showLiveCanvas,
    engineState.compositorTier,
    engineState.phase,
    engineState.sessionOrigin,
    exhibit.sampleVideo,
    isNoaaSampleClip,
  ]);

  useEffect(() => {
    setPosterReady(false);
    setStaticPosterFailed(false);
    setPortraitPosterFallback(false);
    onPreviewPlayingChange(false);
    lastDrawnVideoTimeRef.current = -1;
    const img = staticPosterImgRef.current;
    setStaticPosterLoaded(Boolean(exhibit.samplePoster && img && img.complete && img.naturalWidth > 0));
  }, [exhibit.sampleVideo, exhibit.samplePoster, exhibit.id, dockedBelowStage, onPreviewPlayingChange]);

  useEffect(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid) return;
    vid.playbackRate = previewPlaybackRate;
    vid.loop = previewLoop;
  }, [previewPlaybackRate, previewLoop, exhibit.sampleVideo, exhibit.id]);

  const drawFrame = useCallback(
    (vid: HTMLVideoElement, applyCurtainKey: boolean) =>
      paintCroppedIdleFrame({
        canvas: idlePosterCanvasRef.current,
        vid,
        dockedBelowStage,
        isNoaaSampleClip,
        previewMirrored,
        alphaTuner,
        applyCurtainKey,
      }),
    [dockedBelowStage, isNoaaSampleClip, previewMirrored, alphaTuner],
  );

  useEffect(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid || !exhibit.sampleVideo || showLiveCanvas) return;
    let cancelled = false;

    const paintPoster = () => {
      if (!cancelled && drawFrame(vid, true)) {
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
          // Fall through and paint current frame
        }
      }
      if (vid.readyState >= 2) paintPoster();
    };

    const handleSeeked = () => {
      if (!cancelled && !previewPlaying) paintPoster();
    };
    const handleLoadedData = () => {
      if (cancelled || previewPlaying) return;
      if (Number.isFinite(vid.duration) && vid.duration > 2.2 && vid.currentTime < 0.5) {
        seekToSignerFrame();
      } else {
        paintPoster();
      }
    };

    vid.addEventListener('seeked', handleSeeked);
    vid.addEventListener('loadedmetadata', seekToSignerFrame);
    vid.addEventListener('loadeddata', handleLoadedData);
    vid.addEventListener('canplay', handleLoadedData);
    if (vid.readyState >= 1) seekToSignerFrame();
    return () => {
      cancelled = true;
      vid.removeEventListener('seeked', handleSeeked);
      vid.removeEventListener('loadedmetadata', seekToSignerFrame);
      vid.removeEventListener('loadeddata', handleLoadedData);
      vid.removeEventListener('canplay', handleLoadedData);
    };
  }, [exhibit.sampleVideo, exhibit.id, showLiveCanvas, previewPlaying, drawFrame]);

  useEffect(() => {
    if (!previewPlaying || showLiveCanvas) {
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
        if (drawFrame(vid, true)) {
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
  }, [previewPlaying, showLiveCanvas, drawFrame]);

  const toggleSamplePreview = useCallback(() => {
    const vid = samplePreviewVideoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().then(() => onPreviewPlayingChange(true)).catch(() => {});
    } else {
      vid.pause();
      onPreviewPlayingChange(false);
    }
  }, [onPreviewPlayingChange]);

  const pauseSamplePreview = useCallback(() => {
    const vid = samplePreviewVideoRef.current;
    if (vid && !vid.paused) vid.pause();
    onPreviewPlayingChange(false);
    setGlossResetSignal((n) => n + 1);
  }, [onPreviewPlayingChange]);

  useImperativeHandle(controlRef, () => ({ toggleSamplePreview, pauseSamplePreview }), [
    toggleSamplePreview,
    pauseSamplePreview,
  ]);

  const showInstantStaticPoster =
    Boolean(activeStaticPosterSrc) && !staticPosterFailed && !previewPlaying && !posterReady;

  return (
    <div className="avatar-frame" data-backing={slgBacking} data-tier={engineState.compositorTier}>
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
          className={`avatar-canvas${previewMirrored ? ' is-mirrored' : ''}`}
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
          {showInstantStaticPoster && activeStaticPosterSrc ? (
            <img
              ref={staticPosterImgRef}
              src={activeStaticPosterSrc}
              alt=""
              decoding="async"
              fetchPriority="high"
              className={`avatar-instant-poster${staticPosterLoaded ? ' is-ready' : ''}${previewMirrored ? ' is-mirrored' : ''}`}
              onLoad={() => setStaticPosterLoaded(true)}
              onError={() => {
                if (
                  dockedBelowStage &&
                  portraitPosterUrl &&
                  !portraitPosterFallback &&
                  exhibit.samplePoster &&
                  exhibit.samplePoster !== portraitPosterUrl
                ) {
                  setPortraitPosterFallback(true);
                  setStaticPosterLoaded(false);
                } else {
                  setStaticPosterFailed(true);
                  setStaticPosterLoaded(false);
                }
              }}
            />
          ) : null}
          <canvas
            ref={idlePosterCanvasRef}
            className={`avatar-poster-canvas${posterReady ? ' is-ready' : ''}`}
            aria-hidden="true"
          />
          {!dockedBelowStage ? (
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
        <GlossStepperCard
          liveCardRef={liveCardRef}
          exhibit={exhibit}
          activePin={activePin}
          side={quadrantSide}
          dockedBelowStage={dockedBelowStage}
          localPreviewActive={localPreviewActive}
          previewPlaybackRate={previewPlaybackRate}
          resetSignal={glossResetSignal}
          stepIdx={glossStepIdx}
          onStepIdxChange={onGlossStepIdxChange}
          onStopPreview={onStopPreview}
          onStartLiveSession={onStartLiveSession}
        />
      )}
    </div>
  );
}
