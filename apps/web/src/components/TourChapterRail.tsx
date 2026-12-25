import type { ExhibitAsset, SpatialPin, TourSnapshot } from '../state/types';
import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon } from './Icons';

export interface TourChapterRailProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  tourSnapshot: TourSnapshot;
  guardrailBlocked: boolean;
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
  onToggleTour,
  onPrevStep,
  onNextStep,
  onJumpToStep,
  onHoverFocusPause,
}: TourChapterRailProps) {
  if (exhibit.pins.length === 0) return null;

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
            <span>{playLabel}</span>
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

        <div className="tour-chapters" role="group" aria-label="Pin chapters">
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
            className="tour-progress-fill"
            style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, progressScale))})` }}
          />
        </div>
      </div>
    </section>
  );
}
