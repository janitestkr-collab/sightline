import { useEffect, useRef, useState } from 'react';
import type { ExhibitAsset, SpatialPin, TourSnapshot } from '../state/types';
import type { TourProgressTick } from '../state/v2-engine-registry';
import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon } from './Icons';

export interface TourChapterRailProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  tourSnapshot: TourSnapshot;
  guardrailBlocked: boolean;
  subscribeTourProgress?: (listener: (tick: TourProgressTick) => void) => () => void;
  onToggleTour: () => void;
  onPrevStep: () => void;
  onNextStep: () => void;
  onJumpToStep: (index: number) => void;
  onHoverFocusPause: (paused: boolean) => void;
}

export function TourChapterRail({
  exhibit,
  activePin,
  tourSnapshot,
  guardrailBlocked,
  subscribeTourProgress,
  onToggleTour,
  onPrevStep,
  onNextStep,
  onJumpToStep,
  onHoverFocusPause,
}: TourChapterRailProps) {
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const chaptersRef = useRef<HTMLDivElement | null>(null);
  const [fadeLeft, setFadeLeft] = useState(false);
  const [fadeRight, setFadeRight] = useState(false);

  const activeIdx = Math.max(
    0,
    exhibit.pins.findIndex((p) => p.id === activePin.id),
  );
  const isPlaying = tourSnapshot.status === 'playing';
  const isHoverPaused =
    tourSnapshot.status === 'paused' && tourSnapshot.pauseReason === 'hover_focus';
  const progressScale =
    tourSnapshot.status === 'idle'
      ? (activeIdx + 1) / Math.max(1, exhibit.pins.length)
      : tourSnapshot.stepProgress;
  const isMultiPage = (exhibit.pageCount ?? 1) > 1;

  // Mandate #4: Animate TourChapterRail scaleX directly via DOM ref (0 React re-renders per 80ms tick)
  useEffect(() => {
    const el = progressFillRef.current;
    if (el) {
      el.style.transform = `scaleX(${Math.max(0.02, Math.min(1, progressScale))})`;
    }
    if (!subscribeTourProgress) return;
    return subscribeTourProgress((tick) => {
      const node = progressFillRef.current;
      if (!node) return;
      const val =
        tourSnapshot.status === 'idle'
          ? (activeIdx + 1) / Math.max(1, exhibit.pins.length)
          : tick.stepProgress;
      node.style.transform = `scaleX(${Math.max(0.02, Math.min(1, val))})`;
    });
  }, [subscribeTourProgress, progressScale, tourSnapshot.status, activeIdx, exhibit.pins.length]);

  // Mandate #3: Mobile horizontal scroll-fade cues + reveal active chapter smoothly
  useEffect(() => {
    const scroller = chaptersRef.current;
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
  }, [exhibit.id, exhibit.pins.length, activePin.id]);

  useEffect(() => {
    const scroller = chaptersRef.current;
    const activeBtn = scroller?.querySelector<HTMLElement>('[aria-current="step"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activePin.id]);

  if (exhibit.pins.length === 0) return null;

  const playLabel = isPlaying
    ? 'Pause'
    : tourSnapshot.status === 'paused'
      ? 'Resume'
      : 'Play Tour';

  return (
    <section
      className="tour-rail-wrap"
      aria-label="Guided spatial ASL tour"
      onMouseEnter={() => onHoverFocusPause(true)}
      onMouseLeave={() => onHoverFocusPause(false)}
      onFocusCapture={() => onHoverFocusPause(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onHoverFocusPause(false);
        }
      }}
    >
      <div className="tour-rail">
        <div className="tour-rail-controls">
          <button
            type="button"
            className="tour-play-btn"
            aria-pressed={isPlaying}
            disabled={guardrailBlocked}
            onClick={onToggleTour}
          >
            {isPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
            <span className="tour-play-label-desktop">{playLabel}</span>
            <span className="tour-play-label-mobile">
              {isPlaying ? 'Pause' : 'Tour'}
            </span>
          </button>

          <button
            type="button"
            className="tour-step-btn"
            aria-label="Previous pin chapter"
            onClick={onPrevStep}
          >
            <ChevronLeftIcon size={16} />
          </button>

          <button
            type="button"
            className="tour-step-btn"
            aria-label="Next pin chapter"
            onClick={onNextStep}
          >
            <ChevronRightIcon size={16} />
          </button>
        </div>

        <div
          ref={chaptersRef}
          className="tour-chapters"
          data-fade-left={fadeLeft ? 'true' : 'false'}
          data-fade-right={fadeRight ? 'true' : 'false'}
          role="group"
          aria-label="Pin chapters"
        >
          {exhibit.pins.map((pin, idx) => {
            const isCurrent = pin.id === activePin.id;
            return (
              <button
                key={pin.id}
                type="button"
                className="tour-chapter-pill"
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`Chapter ${pin.index}: ${pin.title}`}
                onClick={() => onJumpToStep(idx)}
              >
                <span className="tour-chapter-num tabular-nums">{pin.index}</span>
                {isCurrent ? (
                  <span className="tour-chapter-title">{pin.title}</span>
                ) : null}
                {isCurrent && isMultiPage ? (
                  <span className="tour-chapter-page tabular-nums">P{pin.pageNumber ?? 1}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="tour-rail-counter tabular-nums" aria-live="off">
          {isHoverPaused ? <span className="tour-paused-tag">Paused</span> : null}
          <span>
            {activeIdx + 1} / {exhibit.pins.length}
          </span>
        </div>

        <div className="tour-progress-track" aria-hidden="true">
          <div
            ref={progressFillRef}
            className="tour-progress-fill"
            data-progress-transform={`scaleX(${Math.max(0.02, Math.min(1, progressScale))})`}
          />
        </div>
      </div>
    </section>
  );
}
