import { useEffect, useMemo, useState, type Ref } from 'react';
import type { ExhibitAsset, SpatialPin } from '../state/types';
import { prefetchSessionReceiptEmblem } from './asset-prefetch';
import { PlayIcon, StopIcon } from './Icons';

export interface GlossCueStep {
  readonly label: string;
  readonly gloss: string;
}

const PIN_GLOSS_SEQUENCES: Record<string, readonly GlossCueStep[]> = {
  'jwst-primary': [
    { label: 'Primary Mirror', gloss: '18 GOLD HEXAGON MIRROR' },
    { label: 'Beryllium', gloss: 'fs-B-E-R-Y-L-L-I-U-M COLD METAL' },
    { label: 'Infrared', gloss: 'COLLECT FAINT IR STARLIGHT' },
  ],
  'jwst-secondary': [
    { label: 'Tripod Struts', gloss: '3 CARBON STRUTS HOLD FRONT' },
    { label: 'Secondary Fold', gloss: 'CONVEX MIRROR BOUNCE BACK' },
    { label: 'Optical Path', gloss: 'GUIDE BEAM TO AFT OPTICS' },
  ],
  'jwst-aos': [
    { label: 'Aft Optics', gloss: 'BEHIND MAIN MIRROR FOCUS' },
    { label: 'NIRCam & MIRI', gloss: 'fs-N-I-R-C-A-M + fs-M-I-R-I' },
    { label: 'Cryogenic Cold', gloss: 'STABLE NEAR 40 KELVIN' },
  ],
  'jwst-sunshield': [
    { label: 'Kapton Shield', gloss: '5 LAYER fs-K-A-P-T-O-N' },
    { label: 'Thermal Drop', gloss: '380 KELVIN BLOCK SOLAR HEAT' },
    { label: 'Cold Side', gloss: 'KEEP OPTICS 40 KELVIN' },
  ],
  'dna-helicase': [
    { label: 'Helicase', gloss: 'fs-H-E-L-I-C-A-S-E UNZIP HELIX' },
    { label: 'Base Pairs', gloss: 'BREAK HYDROGEN BONDS' },
    { label: 'Fork Opens', gloss: 'Y-SHAPE REPLICATION FORK' },
  ],
  'dna-leading': [
    { label: 'DNA Pol III', gloss: 'fs-D-N-A fs-P-O-L-3 TRACK' },
    { label: 'Leading Strand', gloss: 'CONTINUOUS SMOOTH COPY' },
    { label: 'Polarity', gloss: '5-PRIME TO 3-PRIME' },
  ],
  'dna-lagging': [
    { label: 'Antiparallel', gloss: 'OPPOSITE STRAND DIRECTION' },
    { label: 'RNA Primase', gloss: 'fs-R-N-A PRIMER START' },
    { label: 'Okazaki', gloss: 'SHORT BURSTS BACKWARD' },
  ],
  'dna-ligase': [
    { label: 'DNA Ligase', gloss: 'fs-L-I-G-A-S-E SEAL NICKS' },
    { label: 'Backbone', gloss: 'JOIN PHOSPHATE BONDS' },
    { label: 'Complete', gloss: 'ONE INTACT DNA STRAND' },
  ],
};

export function resolveGlossSteps(exhibit: ExhibitAsset, activePin: SpatialPin): readonly GlossCueStep[] {
  const curated = PIN_GLOSS_SEQUENCES[activePin.id];
  if (curated) return curated;
  if (exhibit.id === 'jwst-optics' || exhibit.id === 'dna-replication') {
    const terms = activePin.glossaryTerms.length > 0 ? activePin.glossaryTerms : exhibit.glossary.slice(0, 3);
    return terms.slice(0, 3).map((term) => ({ label: term, gloss: `${term.toUpperCase()} · SPATIAL SIGN` }));
  }
  return [];
}

export interface GlossStepperCardProps {
  liveCardRef?: Ref<HTMLDivElement>;
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  side?: 'left' | 'right' | 'bottom';
  dockedBelowStage: boolean;
  previewPlaybackRate: number;
  resetSignal: number;
  onStartLiveSession?: () => void;
}

export function GlossStepperCard({
  liveCardRef,
  exhibit,
  activePin,
  side = 'right',
  dockedBelowStage,
  previewPlaybackRate,
  resetSignal,
  onStartLiveSession,
}: GlossStepperCardProps) {
  const [glossPlaying, setGlossPlaying] = useState(false);
  const [glossStepIdx, setGlossStepIdx] = useState(0);

  const glossSteps = useMemo(() => resolveGlossSteps(exhibit, activePin), [exhibit, activePin]);

  useEffect(() => {
    setGlossStepIdx(0);
    setGlossPlaying(false);
  }, [exhibit.id, activePin.id, resetSignal]);

  useEffect(() => {
    if (!glossPlaying || glossSteps.length <= 1) return;
    const stepMs = Math.max(700, Math.round(1700 / Math.max(0.5, previewPlaybackRate)));
    const timer = window.setInterval(() => {
      setGlossStepIdx((prev) => (prev + 1) % glossSteps.length);
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [glossPlaying, glossSteps.length, previewPlaybackRate]);

  const activeGlossCue = glossSteps[glossStepIdx] ?? glossSteps[0];

  return (
    <div
      className="avatar-preview-frame is-live-first"
      data-exhibit={exhibit.id}
      data-side={side}
      data-poster-ready="true"
      data-live-avatar-ready="true"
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
            <span
              className="gloss-mobile-badge tabular-nums"
              data-testid="jwst-dna-gloss-stepper"
              aria-label={`ASL gloss step ${glossStepIdx + 1} of ${glossSteps.length}`}
            >
              {glossStepIdx + 1}/{glossSteps.length}
            </span>
          ) : null
        ) : (
          <>
            <p className="avatar-live-first-title">Live ASL Avatar Ready</p>
            <p className="avatar-live-first-sub">
              Sign-Speak slg.3 for {exhibit.shortLabel}
            </p>

            {activeGlossCue ? (
              <div
                className="gloss-stepper-rail"
                data-testid="jwst-dna-gloss-stepper"
                data-playing={glossPlaying ? 'true' : 'false'}
                aria-live="polite"
              >
                <div className="gloss-stepper-head">
                  <span className="gloss-step-label">{activeGlossCue.label}</span>
                  <span className="gloss-step-count tabular-nums">
                    {glossStepIdx + 1}/{glossSteps.length}
                  </span>
                </div>
                <p key={`${activePin.id}-${glossStepIdx}`} className="gloss-stepper-cue">
                  {activeGlossCue.gloss}
                </p>
                <div className="gloss-stepper-dots" role="group" aria-label="ASL gloss sequence steps">
                  {glossSteps.map((step, idx) => (
                    <button
                      key={step.label}
                      type="button"
                      className="gloss-step-dot"
                      aria-label={`Jump to gloss step ${idx + 1}: ${step.label}`}
                      aria-current={idx === glossStepIdx ? 'step' : undefined}
                      onClick={() => setGlossStepIdx(idx)}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            <div className="avatar-live-first-actions">
              {activeGlossCue ? (
                <button
                  type="button"
                  className="btn-matte-pill gloss-preview-btn"
                  data-testid="gloss-preview-btn"
                  aria-pressed={glossPlaying}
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
