import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CaptionKaraokeRail } from '../../components/CaptionKaraokeRail';
import { ExploreStagePane, type ExploreStagePaneProps } from '../../components/ExploreStagePane';
import {
  GlossStepperCard,
  loadPinGlossSequences,
  resolveGlossSteps,
} from '../../components/GlossStepperCard';
import { SyntheticDoubleHeightPreviewSource } from '../../engine/synthetic-preview';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { ExhibitStageOverlay } from '../../exhibits/ExhibitStageOverlay';
import { solveSafeQuadrant } from '../engine-bridge';
import type { EngineSessionSnapshot, ExhibitAsset } from '../types';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(HERE, '../../..');

const LOCAL_PREVIEW_ENGINE: EngineSessionSnapshot = {
  phase: 'active',
  sessionOrigin: 'local_preview',
  queuePosition: null,
  sadState: 'idle',
  sadAvailable: true,
  slgState: 'signing',
  asrMuted: true,
  compositorTier: 'webgl2',
  segments: [],
  activeKaraokeWordIndex: -1,
  isSpeakingTts: false,
  ttsOrigin: 'idle',
  liveInputSeconds: 4,
  statusMessage: 'Local WebGL2 Preview (No Sign-Speak API key active)',
  errorMessage: null,
  allowByokRecovery: false,
};

const LIVE_API_ENGINE: EngineSessionSnapshot = {
  ...LOCAL_PREVIEW_ENGINE,
  sessionOrigin: 'live_api',
  statusMessage: 'Sign-Speak IRIS 5 Live',
};

function makeExploreProps(overrides: Partial<ExploreStagePaneProps> = {}): ExploreStagePaneProps {
  const noaa = BUILTIN_EXHIBITS[0]!;
  return {
    exhibit: noaa,
    activePin: noaa.pins[1]!,
    visiblePins: noaa.pins,
    engineState: LOCAL_PREVIEW_ENGINE,
    avatarSubject: 'v2-subject-1',
    avatarScale: 1,
    slgBacking: 'transparent',
    contrastMode: 'standard',
    dragAnchorEnabled: false,
    addPinMode: false,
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
    ...overrides,
  };
}

describe('Sightline v1.7 Mandates #1, #4, #5: Clip-Less Local Preview, Desktop Alpha Tuner, Mobile Gloss & Badge Clarity', () => {
  it('Mandate #1: gates showLiveCanvas during local_preview so DNA, JWST & custom uploads stay on active Local Gloss Preview instead of avatar-canvas, while NOAA & live_api mount canvas', () => {
    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning')!;
    const dna = BUILTIN_EXHIBITS.find((e) => e.id === 'dna-replication')!;
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const customUpload: ExhibitAsset = {
      ...dna,
      id: 'custom_upload_diagram',
      shortLabel: 'Cell Diagram',
      title: 'Uploaded Cell Diagram',
      sourceKind: 'custom',
      sampleVideo: undefined,
      samplePoster: undefined,
      glossary: [],
      pins: [
        {
          ...dna.pins[0]!,
          id: 'custom_pin_1',
          title: 'Mitochondria Membrane',
          glossaryTerms: [],
        },
      ],
    };

    // Clip-backed NOAA in local_preview -> mounts WebGL2 canvas
    const noaaLocalHtml = renderToStaticMarkup(
      createElement(ExploreStagePane, makeExploreProps({ exhibit: noaa, activePin: noaa.pins[1]! })),
    );
    expect(noaaLocalHtml).toContain('class="avatar-canvas"');
    expect(noaaLocalHtml).not.toContain('data-testid="local-gloss-preview-pill"');

    // Clip-less DNA, JWST, and custom upload in local_preview -> ZERO avatar-canvas, active Local Gloss Preview card
    for (const ex of [dna, jwst, customUpload]) {
      const html = renderToStaticMarkup(
        createElement(
          ExploreStagePane,
          makeExploreProps({ exhibit: ex, activePin: ex.pins[0]!, visiblePins: ex.pins }),
        ),
      );
      expect(html).not.toContain('class="avatar-canvas"');
      expect(html).toContain('data-local-preview="true"');
      expect(html).toContain('data-testid="local-gloss-preview-pill"');
      expect(html).toContain('Local Gloss Preview');
      expect(html).toContain('data-testid="gloss-stop-preview-btn"');
      expect(html).toContain('Stop Preview');
      expect(html).toContain('data-testid="live-first-start-btn"');
      expect(html).toContain('Start Live');
    }

    // Clip-less DNA in live_api -> DOES mount avatar-canvas for live Sign-Speak SLG.3 stream
    const dnaLiveApiHtml = renderToStaticMarkup(
      createElement(
        ExploreStagePane,
        makeExploreProps({
          exhibit: dna,
          activePin: dna.pins[0]!,
          visiblePins: dna.pins,
          engineState: LIVE_API_ENGINE,
        }),
      ),
    );
    expect(dnaLiveApiHtml).toContain('class="avatar-canvas"');

    // CaptionKaraokeRail reports honest "Local Gloss" on clip-less exhibits vs "Local WebGL2" on NOAA
    const dnaCaptionHtml = renderToStaticMarkup(
      createElement(CaptionKaraokeRail, {
        segments: [],
        translatedCaption: '',
        translationOrigin: 'idle',
        targetLanguage: 'en',
        engineState: LOCAL_PREVIEW_ENGINE,
        apiAvailable: false,
        exhibit: dna,
        onSubmitFeedback: async () => false,
        onOpenByok: () => {},
      }),
    );
    expect(dnaCaptionHtml).toContain('Local Gloss');
    expect(dnaCaptionHtml).not.toContain('Local WebGL2');

    const noaaCaptionHtml = renderToStaticMarkup(
      createElement(CaptionKaraokeRail, {
        segments: [],
        translatedCaption: '',
        translationOrigin: 'idle',
        targetLanguage: 'en',
        engineState: LOCAL_PREVIEW_ENGINE,
        apiAvailable: false,
        exhibit: noaa,
        onSubmitFeedback: async () => false,
        onOpenByok: () => {},
      }),
    );
    expect(noaaCaptionHtml).toContain('Local WebGL2');
  });

  it('Mandate #1: SyntheticDoubleHeightPreviewSource pauses rAF on clip-less exhibits and resumes cleanly when switching to a clip-backed exhibit', () => {
    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    let nextRafId = 10;
    const rafSpy = vi.fn(() => {
      nextRafId += 1;
      return nextRafId;
    });
    const cancelRafSpy = vi.fn();
    const fakeCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
    };

    (globalThis as unknown as { document: unknown }).document = {
      visibilityState: 'visible',
      createElement: (tag: string) =>
        tag === 'video'
          ? {
              crossOrigin: '',
              muted: false,
              playsInline: false,
              loop: false,
              preload: '',
              src: '',
              readyState: 4,
              videoWidth: 640,
              videoHeight: 480,
              pause: vi.fn(),
              play: vi.fn(async () => {}),
            }
          : { width: 0, height: 0, getContext: () => fakeCtx },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as unknown as { window: unknown }).window = {
      matchMedia: vi.fn(() => ({
        matches: false,
        media: '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    };
    (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = rafSpy;
    (globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = cancelRafSpy;

    try {
      const preview = new SyntheticDoubleHeightPreviewSource();
      const onFrame = vi.fn();

      // 1. Clip-less start (DNA/JWST): rAF MUST stay paused even with normal motion preference
      preview.configure(null, 'center');
      preview.start(onFrame);
      expect(rafSpy).not.toHaveBeenCalled();
      expect(preview.isRafActive()).toBe(false);

      // 2. Switch to clip-backed NOAA exhibit: rAF resumes cleanly
      preview.configure('/samples/noaa-lightning-asl-18s.mp4', 'noaa');
      expect(rafSpy).toHaveBeenCalledTimes(1);
      expect(preview.isRafActive()).toBe(true);

      // 3. Switch back to clip-less DNA exhibit: rAF cancels immediately
      preview.configure(null, 'center');
      expect(cancelRafSpy).toHaveBeenCalledTimes(1);
      expect(preview.isRafActive()).toBe(false);

      preview.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { window: unknown }).window = origWindow;
      (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = origRaf;
      (globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = origCancelRaf;
    }
  });

  it('Mandate #4: applies balanced canvas-clear Alpha Tuner layout across desktop >=960px and trims 1280x680 vertical spacing to zero page overflow', () => {
    const dialogsCss = fs.readFileSync(path.join(WEB_ROOT, 'src/styles/dialogs.css'), 'utf8');
    const appCss = fs.readFileSync(path.join(WEB_ROOT, 'src/styles/app.css'), 'utf8');

    expect(dialogsCss).toMatch(
      /@media\s*\(min-width:\s*960px\)\s*and\s*\(min-height:\s*761px\)[\s\S]*?\.stage-controls-popover\[data-tuner-open="true"\][\s\S]*?grid-template-columns:\s*minmax\(436px,\s*460px\)/,
    );
    expect(dialogsCss).toMatch(
      /@media\s*\(min-width:\s*960px\)\s*and\s*\(min-height:\s*761px\)[\s\S]*?\.stage-controls-popover\[data-tuner-open="true"\]\s+\.stage-popover-primary-col[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(212px,\s*1fr\)\)/,
    );
    expect(dialogsCss).toMatch(
      /@media\s*\(max-height:\s*760px\)\s*and\s*\(min-width:\s*641px\)[\s\S]*?\.stage-controls-popover\[data-tuner-open="true"\][\s\S]*?grid-template-columns:\s*minmax\(436px,\s*460px\)\s+268px/,
    );

    const shortDesktopBlock = appCss.match(
      /@media\s*\(max-height:\s*700px\)\s*and\s*\(min-width:\s*641px\)\s*\{[\s\S]*?\n\}/,
    );
    expect(shortDesktopBlock).toBeTruthy();
    expect(shortDesktopBlock![0]).toContain('.subnav-inner');
    expect(shortDesktopBlock![0]).toContain('.scope-footer-inner');
    expect(shortDesktopBlock![0]).toContain('55dvh');
  });

  it('Mandate #5: mobile gloss badge is an interactive >=44px button syncing cues, <=380px omits label prefix, SVG Q&A badge uses speech-bubble pill, and PIN_GLOSS_SEQUENCES is lazy-split', async () => {
    const sequences = await loadPinGlossSequences();
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const jwstPin2 = jwst.pins[1]!;
    const steps = resolveGlossSteps(jwst, jwstPin2, sequences);
    expect(steps).toHaveLength(3);
    expect(steps[0]!.gloss).toBe('3 CARBON STRUTS HOLD FRONT');
    expect(steps[1]!.gloss).toBe('CONVEX MIRROR BOUNCE BACK');
    expect(steps[2]!.gloss).toBe('GUIDE BEAM TO AFT OPTICS');

    // Mobile GlossStepperCard renders an interactive <button> for cycling 1/3 -> 2/3 -> 3/3
    const step1Html = renderToStaticMarkup(
      createElement(GlossStepperCard, {
        exhibit: jwst,
        activePin: jwstPin2,
        dockedBelowStage: true,
        previewPlaybackRate: 1,
        resetSignal: 0,
        stepIdx: 0,
        onStepIdxChange: () => {},
      }),
    );
    expect(step1Html).toContain('<button type="button" class="gloss-mobile-badge tabular-nums"');
    expect(step1Html).toContain('1/3');

    const step2Html = renderToStaticMarkup(
      createElement(GlossStepperCard, {
        exhibit: jwst,
        activePin: jwstPin2,
        dockedBelowStage: true,
        previewPlaybackRate: 1,
        resetSignal: 0,
        stepIdx: 1,
        onStepIdxChange: () => {},
      }),
    );
    expect(step2Html).toContain('2/3');

    // On <=380px viewport, .mobile-gloss-cue renders concise gloss without redundant label prefix
    const origWindow = globalThis.window;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 360,
      innerHeight: 640,
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    };
    try {
      const mobile360Html = renderToStaticMarkup(
        createElement(
          ExploreStagePane,
          makeExploreProps({
            exhibit: jwst,
            activePin: jwstPin2,
            visiblePins: jwst.pins,
            engineState: { ...LOCAL_PREVIEW_ENGINE, sessionOrigin: 'idle', phase: 'idle', compositorTier: 'preview' },
          }),
        ),
      );
      expect(mobile360Html).toContain('data-testid="mobile-gloss-cue"');
      expect(mobile360Html).toContain('3 CARBON STRUTS HOLD FRONT');
      expect(mobile360Html).not.toContain('Tripod Struts:');
    } finally {
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }

    // CSS enforces >=44x44 touch target on .gloss-mobile-badge & hides prefix across docked <=640px mobile
    const appCss = fs.readFileSync(path.join(WEB_ROOT, 'src/styles/app.css'), 'utf8');
    expect(appCss).toMatch(/\.gloss-mobile-badge\s*\{[^}]*min-width:\s*var\(--touch-min\)[^}]*min-height:\s*var\(--touch-min\)/);
    expect(appCss).toMatch(/@media\s*\(max-width:\s*640px\)[\s\S]*?\.mobile-gloss-cue-prefix\s*\{\s*display:\s*none;\s*\}/);

    // SVG Pin Q&A thread-count badge uses distinct speech-bubble pill with clear offset (no overlapping bare circle)
    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning')!;
    const svgHtml = renderToStaticMarkup(
      createElement(ExhibitStageOverlay, {
        exhibit: noaa,
        activePin: noaa.pins[1]!,
        quadrant: solveSafeQuadrant({ pinX: noaa.pins[1]!.x, pinY: noaa.pins[1]!.y, avatarScale: 1 }),
        addPinMode: false,
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
      }),
    );
    expect(svgHtml).toContain('data-badge-shape="speech-pill"');
    expect(svgHtml).toContain('class="exhibit-pin-qa-bubble"');
    expect(svgHtml).toContain('class="exhibit-pin-qa-icon"');
    expect(svgHtml).not.toContain('exhibit-pin-qa-circle');
    // Pin 2 active callout card sits upper-right, so Pin 2 Q&A pill flips left (x < pinPx=544) clear of the callout
    const pin2QaMatch = svgHtml.match(/data-pin-qa-badge="noaa-leader"[\s\S]*?class="exhibit-pin-qa-count"[^>]*x="(\d+)"/);
    expect(pin2QaMatch).toBeTruthy();
    expect(Number(pin2QaMatch![1])).toBeLessThan(544);

    // Line-count & hygiene invariants
    const exploreLines = fs.readFileSync(path.join(WEB_ROOT, 'src/components/ExploreStagePane.tsx'), 'utf8').split(/\r?\n/).length;
    const adapterLines = fs.readFileSync(path.join(WEB_ROOT, 'src/engine/live-adapter.ts'), 'utf8').split(/\r?\n/).length;
    expect(exploreLines).toBeLessThan(500);
    expect(adapterLines).toBeLessThan(800);
  });
});
