import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { ExhibitAsset, SpatialPin } from '../state/types';
import { prefetchSessionReceiptEmblem } from './asset-prefetch';
import { PlayIcon, StopIcon } from './Icons';

export interface GlossCueStep {
  readonly label: string;
  readonly gloss: string;
}

export type PinGlossSequenceMap = Record<string, readonly GlossCueStep[]>;

let cachedPinGlossSequences: PinGlossSequenceMap | null = null;
let pinGlossLoadPromise: Promise<PinGlossSequenceMap> | null = null;

export function loadPinGlossSequences(): Promise<PinGlossSequenceMap> {
  if (cachedPinGlossSequences) return Promise.resolve(cachedPinGlossSequences);
  if (!pinGlossLoadPromise) {
    pinGlossLoadPromise = import('./pin-gloss-sequences').then((mod) => {
      cachedPinGlossSequences = mod.PIN_GLOSS_SEQUENCES;
      return mod.PIN_GLOSS_SEQUENCES;
    });
  }
  return pinGlossLoadPromise;
}

export function usePinGlossSequences(enabled: boolean): PinGlossSequenceMap | null {
  const [sequences, setSequences] = useState<PinGlossSequenceMap | null>(
    () => cachedPinGlossSequences,
  );

  useEffect(() => {
    if (!enabled || cachedPinGlossSequences) {
      if (cachedPinGlossSequences && sequences !== cachedPinGlossSequences) {
        setSequences(cachedPinGlossSequences);
      }
      return;
    }
    let cancelled = false;
    void loadPinGlossSequences().then((loaded) => {
      if (!cancelled) setSequences(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, sequences]);

  return sequences;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return reduced;
}

export function resolveGlossSteps(
  exhibit: ExhibitAsset,
  activePin: SpatialPin,
  sequences: PinGlossSequenceMap | null = cachedPinGlossSequences,
): readonly GlossCueStep[] {
  const curated = sequences?.[activePin.id];
  if (curated) return curated;
  if (!exhibit.sampleVideo) {
    const mergedTerms = Array.from(
      new Set([...activePin.glossaryTerms, ...exhibit.glossary].filter(Boolean)),
    ).slice(0, 3);
    if (mergedTerms.length > 0) {
      return mergedTerms.map((term) => ({
        label: term,
        gloss: `${term.toUpperCase()} · SPATIAL SIGN`,
      }));
    }
    const cleanTitle = activePin.title.trim() || exhibit.shortLabel;
    return [{ label: cleanTitle, gloss: cleanTitle.toUpperCase().slice(0, 28) }];
  }
  return [];
}

export function advanceGlossStepRef(
  stepIdxRef: { current: number },
  stepCount: number,
): number {
  if (stepCount <= 0) return 0;
  const nextIdx = (stepIdxRef.current + 1) % stepCount;
  stepIdxRef.current = nextIdx;
  return nextIdx;
}

export interface GlossStepperCardProps {
  liveCardRef?: Ref<HTMLDivElement>;
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  side?: 'left' | 'right' | 'bottom';
  dockedBelowStage: boolean;
  localPreviewActive?: boolean;
  previewPlaybackRate: number;
  resetSignal: number;
  stepIdx?: number;
  onStepIdxChange?: (nextIdx: number) => void;
  onStopPreview?: () => void;
  onStartLiveSession?: () => void;
}

export function GlossStepperCard({
  liveCardRef,
  exhibit,
  activePin,
  side = 'right',
  dockedBelowStage,
  localPreviewActive = false,
  previewPlaybackRate,
  resetSignal,
  stepIdx,
  onStepIdxChange,
  onStopPreview,
  onStartLiveSession,
}: GlossStepperCardProps) {
  const [glossPlaying, setGlossPlaying] = useState(false);
  const [internalStepIdx, setInternalStepIdx] = useState(0);
  const prefersReducedMotion = usePrefersReducedMotion();
  const sequences = usePinGlossSequences(true);

  const glossSteps = useMemo(
    () => resolveGlossSteps(exhibit, activePin, sequences),
    [exhibit, activePin, sequences],
  );
  const stepCount = glossSteps.length;
  const currentStepIdx = stepCount > 0 ? (stepIdx ?? internalStepIdx) % stepCount : 0;
  const stepIdxRef = useRef<number>(currentStepIdx);
  stepIdxRef.current = currentStepIdx;

  const setActiveStepIdx = useCallback(
    (next: number) => {
      const normalized = stepCount > 0 ? ((next % stepCount) + stepCount) % stepCount : 0;
      stepIdxRef.current = normalized;
      if (onStepIdxChange) onStepIdxChange(normalized);
      else setInternalStepIdx(normalized);
    },
    [onStepIdxChange, stepCount],
  );

  useEffect(() => {
    stepIdxRef.current = 0;
    if (onStepIdxChange) onStepIdxChange(0);
    else setInternalStepIdx(0);
    setGlossPlaying(false);
  }, [exhibit.id, activePin.id, resetSignal, onStepIdxChange]);

  const autoStepping = localPreviewActive ? !prefersReducedMotion : glossPlaying;

  useEffect(() => {
    if (!autoStepping || stepCount <= 1) return;
    const baseMs = localPreviewActive ? 2400 : 1700;
    const stepMs = Math.max(700, Math.round(baseMs / Math.max(0.5, previewPlaybackRate)));
    const timer = window.setInterval(() => {
      const nextIdx = advanceGlossStepRef(stepIdxRef, stepCount);
      if (onStepIdxChange) onStepIdxChange(nextIdx);
      else setInternalStepIdx(nextIdx);
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [autoStepping, localPreviewActive, stepCount, previewPlaybackRate, onStepIdxChange]);

  const activeGlossCue = glossSteps[currentStepIdx] ?? glossSteps[0];

  return (
    <div
      className="avatar-preview-frame is-live-first"
      data-exhibit={exhibit.id}
      data-side={side}
      data-poster-ready="true"
      data-live-avatar-ready="true"
      data-local-preview={localPreviewActive ? 'true' : 'false'}
    >
      <div ref={liveCardRef} className="avatar-live-first-card">
        <img
          src="/plates/empty-upload-emblem.webp"
          width={48}
          height={48}
          decoding="async"
          alt=""
          className="emblem-plate-img avatar-live-first-plate"
        />

        {dockedBelowStage ? (
          activeGlossCue ? (
            <button
              type="button"
              className="gloss-mobile-badge tabular-nums"
              data-testid="jwst-dna-gloss-stepper"
              data-local-preview={localPreviewActive ? 'true' : 'false'}
              aria-label={`ASL gloss step ${currentStepIdx + 1}/${stepCount}. Next step`}
              onClick={() => setActiveStepIdx(currentStepIdx + 1)}
            >
              <span className="gloss-mobile-badge-pill">
                {currentStepIdx + 1}/{stepCount}
              </span>
            </button>
          ) : null
        ) : (
          <>
            {localPreviewActive ? (
              <span
                className="gloss-local-preview-pill"
                data-testid="local-gloss-preview-pill"
              >
                <span className="status-dot-dark" aria-hidden="true" />
                <span>Local Gloss Preview</span>
              </span>
            ) : (
              <p className="avatar-live-first-title">Live ASL Avatar Ready</p>
            )}
            <p className="avatar-live-first-sub">
              {localPreviewActive
                ? `Offline gloss walkthrough · ${exhibit.shortLabel}`
                : `Sign-Speak slg.3 for ${exhibit.shortLabel}`}
            </p>

            {activeGlossCue ? (
              <div
                className="gloss-stepper-rail"
                data-testid="jwst-dna-gloss-stepper"
                data-playing={autoStepping ? 'true' : 'false'}
                data-local-preview={localPreviewActive ? 'true' : 'false'}
                aria-live="polite"
              >
                <div className="gloss-stepper-head">
                  <span className="gloss-step-label">{activeGlossCue.label}</span>
                  <span className="gloss-step-count tabular-nums">
                    {currentStepIdx + 1}/{stepCount}
                  </span>
                </div>
                <p key={`${activePin.id}-${currentStepIdx}`} className="gloss-stepper-cue">
                  {activeGlossCue.gloss}
                </p>
                <div className="gloss-stepper-dots" role="group" aria-label="ASL gloss sequence steps">
                  {glossSteps.map((step, idx) => (
                    <button
                      key={step.label}
                      type="button"
                      className="gloss-step-dot"
                      aria-label={`Jump to gloss step ${idx + 1}: ${step.label}`}
                      aria-current={idx === currentStepIdx ? 'step' : undefined}
                      onClick={() => setActiveStepIdx(idx)}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            <div className="avatar-live-first-actions">
              {localPreviewActive && onStopPreview ? (
                <button
                  type="button"
                  className="btn-matte-pill gloss-preview-btn"
                  data-testid="gloss-stop-preview-btn"
                  onClick={onStopPreview}
                >
                  <StopIcon size={14} />
                  <span>Stop Preview</span>
                </button>
              ) : activeGlossCue ? (
                <button
                  type="button"
                  className="btn-matte-pill gloss-preview-btn"
                  data-testid="gloss-preview-btn"
                  onClick={() => setGlossPlaying((prev) => !prev)}
                >
                  {glossPlaying ? <StopIcon size={14} /> : <PlayIcon size={14} />}
                  <span>{glossPlaying ? 'Pause Gloss' : 'Preview Gloss'}</span>
                </button>
              ) : null}
              {onStartLiveSession ? (
                <button
                  type="button"
                  className="avatar-play-btn"
                  data-testid="live-first-start-btn"
                  aria-label="Start Live Session"
                  onMouseEnter={prefetchSessionReceiptEmblem}
                  onFocus={prefetchSessionReceiptEmblem}
                  onClick={onStartLiveSession}
                >
                  <PlayIcon size={14} />
                  <span>Start Live</span>
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
