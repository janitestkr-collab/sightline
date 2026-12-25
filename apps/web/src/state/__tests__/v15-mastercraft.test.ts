import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppErrorBoundary } from '../../components/AppErrorBoundary';
import { DeafStudyDialog } from '../../components/DeafStudyDialog';
import { SpatialStage, type SpatialStageProps } from '../../components/SpatialStage';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { ExhibitStageOverlay } from '../../exhibits/ExhibitStageOverlay';
import { OFFLINE_TRANSLATIONS } from '../../exhibits/offline-translations';
import { evaluateSafetyGuardrail, solveSafeQuadrant } from '../engine-bridge';
import { computePreviewSourceCrop } from '../preview-matte';
import type { EngineSessionSnapshot, TargetLanguage } from '../types';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(HERE, '../../..');

const IDLE_ENGINE: EngineSessionSnapshot = {
  phase: 'idle',
  sessionOrigin: 'idle',
  queuePosition: null,
  sadState: 'idle',
  sadAvailable: true,
  slgState: 'idle',
  asrMuted: true,
  compositorTier: 'preview',
  segments: [],
  activeKaraokeWordIndex: -1,
  isSpeakingTts: false,
  ttsOrigin: 'idle',
  liveInputSeconds: 0,
  statusMessage: null,
  errorMessage: null,
  allowByokRecovery: false,
};

function makeStageProps(overrides: Partial<SpatialStageProps> = {}): SpatialStageProps {
  const noaa = BUILTIN_EXHIBITS[0]!;
  return {
    exhibit: noaa,
    activePin: noaa.pins[1]!,
    visiblePins: noaa.pins,
    segments: [],
    stageMode: 'explore',
    videoSource: 'sample',
    webcamStream: null,
    engineState: IDLE_ENGINE,
    avatarSubject: 'v2-subject-1',
    avatarScale: 1,
    slgBacking: 'transparent',
    contrastMode: 'standard',
    dragAnchorEnabled: false,
    addPinMode: false,
    manualSigningActive: false,
    activeCaptionText: noaa.pins[1]!.signingScript,
    previewPlaybackRate: 1,
    previewMirrored: false,
    previewLoop: true,
    onSelectPin: () => {},
    onMovePin: () => {},
    onCreatePinAt: () => {},
    onCancelAddPin: () => {},
    onSetManualAnchor: () => {},
    onToggleDragAnchor: () => {},
    onCycleAvatarScale: () => {},
    onCycleAvatarSubject: () => {},
    onToggleSlgBacking: () => {},
    onChangePlaybackRate: () => {},
    onToggleMirror: () => {},
    onStopSigning: () => {},
    onStartLiveSession: () => {},
    onOpenPinDrawer: () => {},
    onOpenStudyDialog: () => {},
    onDropArtifactFile: () => {},
    onRequestWebcam: () => {},
    onSwitchToSample: () => {},
    onStartManualSigning: () => {},
    onStopManualSigning: () => {},
    onTriggerGaze: () => {},
    onCancelGaze: () => {},
    onAcceptGaze: () => {},
    onRevertGaze: () => {},
    onPinAnnotation: () => {},
    onSubmitFeedback: async () => false,
    onPlayKaraoke: () => {},
    onStopKaraoke: () => {},
    onExitBidirectional: () => {},
    ...overrides,
  };
}

describe('Sightline v1.5 P0 Crash Fix, SpatialStage Split, Mobile Tether, Polish & 6-Pin Flagship', () => {
  it('Mandate #1 & #5: SpatialStage splits into bounded <600-line modules with ZERO hooks after early return & renders Explore + Bidirectional cleanly', () => {
    const files: Array<[string, number]> = [
      ['src/components/SpatialStage.tsx', 150],
      ['src/components/ExploreStagePane.tsx', 600],
      ['src/components/AvatarStageLayer.tsx', 500],
      ['src/components/StageFloatingToolbar.tsx', 300],
    ];
    for (const [rel, limit] of files) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), 'utf8');
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount, `${rel} exceeded ${limit} lines (${lineCount})`).toBeLessThan(limit);
    }

    // Router SpatialStage.tsx must contain zero React hook calls
    const routerSrc = fs.readFileSync(path.join(WEB_ROOT, 'src/components/SpatialStage.tsx'), 'utf8');
    expect(routerSrc).not.toMatch(/\buse(?:State|Effect|LayoutEffect|Memo|Callback|Ref)\s*\(/);

    // Rendering Explore then Bidirectional succeeds with zero React #300 hook mismatch
    const exploreHtml = renderToStaticMarkup(createElement(SpatialStage, makeStageProps({ stageMode: 'explore' })));
    const biHtml = renderToStaticMarkup(
      createElement(SpatialStage, makeStageProps({ stageMode: 'bidirectional' })),
    );
    expect(exploreHtml).toContain('stage-dark');
    expect(typeof biHtml).toBe('string');
  });

  it('Mandate #1: AppErrorBoundary derives matte error state and renders [data-testid="app-error-boundary"] recovery UI', () => {
    const derived = AppErrorBoundary.getDerivedStateFromError(new Error('Simulated stage fault'));
    expect(derived.hasError).toBe(true);
    expect(derived.errorMessage).toContain('Simulated stage fault');

    class ForcedErrorBoundary extends AppErrorBoundary {
      state = { hasError: true, errorMessage: 'Simulated stage fault' };
    }
    const html = renderToStaticMarkup(
      createElement(ForcedErrorBoundary, null, createElement('div', null, 'child')),
    );
    expect(html).toContain('data-testid="app-error-boundary"');
    expect(html).toContain('Reset View');
    expect(html).toContain('Reload Studio');
    expect(html).toContain('Simulated stage fault');
  });

  it('Mandate #3: mobile SVG tether targets left portrait PiP (not VIEW_W/2), exposes exhibit-tether-line hook, and preview-matte widens portrait sw to 0.44', () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const mobileSvg = renderToStaticMarkup(
      createElement(ExhibitStageOverlay, {
        exhibit: noaa,
        activePin: noaa.pins[1]!,
        quadrant: solveSafeQuadrant({
          pinX: noaa.pins[1]!.x,
          pinY: noaa.pins[1]!.y,
          avatarScale: 1,
          compactMobile: true,
        }),
        addPinMode: false,
        compactMobile: true,
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
      }),
    );

    expect(mobileSvg).toContain('data-testid="exhibit-tether-line"');
    expect(mobileSvg).toContain('exhibit-tether-line');
    // Endpoint dot aims toward left portrait PiP (~300px in 1600 viewBox), never dead center 800
    const dotMatch = mobileSvg.match(/data-testid="exhibit-tether-dot"[^>]*cx="(\d+)"/);
    expect(dotMatch).toBeTruthy();
    const dotX = Number(dotMatch![1]);
    expect(dotX).toBeLessThan(420);
    expect(dotX).not.toBe(800);

    // Wide 0.44 portrait crop prevents elbow clipping while preserving >=240px portrait draw height
    const portraitCrop = computePreviewSourceCrop(1280, 720, 240, 320, 'noaa');
    expect(portraitCrop.sw).toBe(Math.round(1280 * 0.44));
    expect(portraitCrop.dh).toBeGreaterThanOrEqual(240);
    expect(portraitCrop.dw).toBeLessThanOrEqual(240);

    // Portrait poster metadata defined cleanly on all 3 PD sample exhibits
    expect(noaa.samplePosterPortrait).toBe('/samples/noaa-poster-portrait.webp');
    expect(BUILTIN_EXHIBITS.find((e) => e.id === 'west-wing')?.samplePosterPortrait).toBe(
      '/samples/westwing-poster-portrait.webp',
    );
    expect(BUILTIN_EXHIBITS.find((e) => e.id === 'ada-capitol')?.samplePosterPortrait).toBe(
      '/samples/ada-poster-portrait.webp',
    );
  });

  it('Mandate #4 & #7: scrubs internal studyProgress.v1 key from DeafStudyDialog and ships <1.2 KB obsidian boot shell in index.html', () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const studyHtml = renderToStaticMarkup(
      createElement(DeafStudyDialog, {
        open: true,
        exhibit: noaa,
        previewPlaybackRate: 1,
        previewMirrored: false,
        previewLoop: true,
        studyProgress: {
          exhibitId: noaa.id,
          masteredPinIds: noaa.pins.map((p) => p.id),
          masteredCardIds: noaa.glossary.map((_, idx) => `card_${noaa.id}_${idx}`),
          quizAttempts: 6,
          quizCorrect: 6,
          bestStreak: 6,
          updatedAtMs: Date.now(),
        },
        onChangePlaybackRate: () => {},
        onToggleMirror: () => {},
        onToggleLoop: () => {},
        onSelectPin: () => {},
        onSignText: () => {},
        onClose: () => {},
      }),
    );

    expect(studyHtml).not.toContain('studyProgress.v1');
    expect(studyHtml).toContain('Saved locally across reloads');

    const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
    const styleMatch = indexHtml.match(/<style>[\s\S]*?<\/style>/);
    const rootShellMatch = indexHtml.match(/<div id="root">([\s\S]*?)<\/div>\s*<script/);
    expect(styleMatch).toBeTruthy();
    expect(rootShellMatch).toBeTruthy();
    const inlineShellBytes = Buffer.byteLength(
      `${styleMatch![0]}${rootShellMatch![1]}`,
      'utf8',
    );
    expect(inlineShellBytes).toBeLessThan(1200);
  });

  it('Mandate #8: JWST & DNA mount interactive ASL Gloss Stepper, and NOAA Physics expands to 6 pins + 2 seeded Deaf/Hearing Q&A threads', () => {
    for (const id of ['jwst-optics', 'dna-replication'] as const) {
      const ex = BUILTIN_EXHIBITS.find((e) => e.id === id)!;
      const html = renderToStaticMarkup(
        createElement(
          SpatialStage,
          makeStageProps({ exhibit: ex, activePin: ex.pins[0]!, visiblePins: ex.pins }),
        ),
      );
      expect(html).toContain('data-testid="jwst-dna-gloss-stepper"');
      expect(html).toContain('data-testid="gloss-preview-btn"');
      expect(html).toContain('Preview Gloss');
    }

    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning')!;
    expect(noaa.pins).toHaveLength(6);
    expect(noaa.pins[4]?.title).toContain('Return Stroke');
    expect(noaa.pins[5]?.title).toContain('Indoor Conduit');

    const pin2Threads = (noaa.threads ?? []).filter((t) => t.pinId === 'noaa-leader');
    const pin4Threads = (noaa.threads ?? []).filter((t) => t.pinId === 'noaa-shelter');
    expect(pin2Threads.some((t) => t.authorRole === 'deaf_signer')).toBe(true);
    expect(pin2Threads.some((t) => t.authorRole === 'hearing_partner')).toBe(true);
    expect(pin4Threads.some((t) => t.authorRole === 'deaf_signer')).toBe(true);
    expect(pin4Threads.some((t) => t.authorRole === 'hearing_partner')).toBe(true);

    // Zero safety guardrail false positives across all 6 NOAA pins + seeded threads
    const check = evaluateSafetyGuardrail([
      noaa.title,
      noaa.subtitle,
      ...noaa.glossary,
      ...noaa.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...p.glossaryTerms]),
      ...(noaa.threads ?? []).map((t) => `${t.authorLabel} ${t.bodyText}`),
    ]);
    expect(check.blocked).toBe(false);

    // Offline translations complete for Pin 5 & Pin 6 across es/ko/fr/zh
    const langs: TargetLanguage[] = ['es', 'ko', 'fr', 'zh'];
    for (const pinId of ['noaa-return-stroke', 'noaa-conduit']) {
      for (const lang of langs) {
        expect(OFFLINE_TRANSLATIONS[pinId]?.[lang]?.length ?? 0).toBeGreaterThan(10);
      }
    }
  });
});
