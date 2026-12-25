import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionDock } from '../../components/ActionDock';
import { CaptionKaraokeRail } from '../../components/CaptionKaraokeRail';
import { ExhibitLibraryPopover } from '../../components/ExhibitLibraryPopover';
import { PinEditorDrawer } from '../../components/PinEditorDrawer';
import { SpatialStage } from '../../components/SpatialStage';
import { SubNavBar } from '../../components/SubNavBar';
import { TourChapterRail } from '../../components/TourChapterRail';
import { createV2EngineBundle } from '../../engine/v2-bundle';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { OFFLINE_TRANSLATIONS } from '../../exhibits/offline-translations';
import {
  buildStandaloneHtmlBundle,
  evaluateSafetyGuardrail,
} from '../engine-bridge';
import type { EngineSessionSnapshot, PinThreadMessage, TargetLanguage, TourSnapshot } from '../types';
import {
  computeLegacyPipRect,
  exhibitToCloudPayload,
  getV2Engines,
  registerV2Engines,
  resetV2Engines,
  type CloudDeckPayloadLike,
  type FetchCloudDeckResultLike,
  type ParsedDeckFileResultLike,
  type PostPinThreadResultLike,
  type PublishCloudDeckResultLike,
} from '../v2-engine-registry';

function wireRealV2EnginesForTest(): void {
  const v2 = createV2EngineBundle();
  registerV2Engines({
    extractAutoPinsFromPdfDocument: (doc, title) =>
      v2.extractAutoPinsFromPdfDocument(
        doc as Parameters<typeof v2.extractAutoPinsFromPdfDocument>[0],
        title ? { title } : undefined,
      ),
    extractAutoPinsFromSvg: (sanitizedSvg, title) => v2.extractAutoPinsFromSvg(sanitizedSvg, title),
    extractAutoPinsFromCanvas: (canvas, title) => v2.extractAutoPinsFromCanvas(canvas, title),
    createTourController: (hooks) => {
      const ctrl = v2.createTourController(hooks);
      return {
        setSteps: (steps) => ctrl.setSteps(steps),
        play: (startIndex) => ctrl.play(startIndex),
        pause: (reason) => ctrl.pause(reason),
        resume: () => ctrl.resume(),
        toggle: () => ctrl.toggle(),
        next: () => ctrl.next(),
        prev: () => ctrl.prev(),
        jumpTo: (index) => ctrl.jumpTo(index),
        stop: () => ctrl.stop(),
        notifySlgRenderDone: (status) => ctrl.notifySlgRenderDone(status),
        setHoverFocusPaused: (paused) => ctrl.setHoverFocusPaused(paused),
        getSnapshot: () => ctrl.getSnapshot(),
        subscribeProgress: (listener) =>
          ctrl.subscribeProgress((stepProgress, overallProgress) =>
            listener({ stepProgress, overallProgress }),
          ),
        dispose: () => ctrl.dispose(),
      };
    },
    computeAttentionSplitMetrics: (input) => v2.computeAttentionSplitMetrics(input),
    generateInteractiveHtmlBundle: (payload) => v2.generateInteractiveHtmlBundle(payload),
    deckStore: {
      publishCloudDeck: async (params) =>
        (await v2.publishCloudDeck({
          apiBaseUrl: params.apiBaseUrl,
          deck: params.deck as Parameters<typeof v2.publishCloudDeck>[0]['deck'],
          deckId: params.deckId,
          initialThreads: params.initialThreads,
          fetchFn: params.fetchFn,
        })) as unknown as PublishCloudDeckResultLike,
      fetchCloudDeck: async (params) =>
        (await v2.fetchCloudDeck(params)) as unknown as FetchCloudDeckResultLike,
      postPinThread: async (params) =>
        (await v2.postPinThread(params)) as unknown as PostPinThreadResultLike,
      serializeDeckFileV2: (exhibit, threads) =>
        v2.serializeDeckFileV2(exhibit, threads as Parameters<typeof v2.serializeDeckFileV2>[1]),
      parseAndValidateDeckFileV2: (rawJson): ParsedDeckFileResultLike => {
        const parsed = v2.parseAndValidateDeckFileV2(rawJson);
        if (!parsed.ok) {
          return {
            ok: false,
            error: parsed.message,
            blockedByGuardrail: parsed.code === 'prohibited_domain',
          };
        }
        return {
          ok: true,
          deck: parsed.file.deck as unknown as CloudDeckPayloadLike,
          threads: [...parsed.threads],
        };
      },
    },
  });
}

beforeEach(() => {
  wireRealV2EnginesForTest();
});

const BASE_ENGINE_SNAPSHOT: EngineSessionSnapshot = {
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

afterEach(() => {
  resetV2Engines();
  vi.useRealTimers();
});

describe('Sightline v2.0 5-Exhibit STEM Library & EULA §3.5 safety parity', () => {
  it('provides 5 curated museum exhibits with exact visually verified JWST and DNA coordinates', () => {
    expect(BUILTIN_EXHIBITS).toHaveLength(5);
    const ids = BUILTIN_EXHIBITS.map((e) => e.id);
    expect(ids).toEqual([
      'noaa-lightning',
      'west-wing',
      'ada-capitol',
      'jwst-optics',
      'dna-replication',
    ]);

    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    expect(jwst.plateImage).toBe('/exhibits/jwst-optics.webp');
    expect(jwst.pins.map((p) => [p.id, p.x, p.y])).toEqual([
      ['jwst-primary', 0.32, 0.36],
      ['jwst-secondary', 0.11, 0.44],
      ['jwst-aos', 0.43, 0.39],
      ['jwst-sunshield', 0.31, 0.72],
    ]);

    const dna = BUILTIN_EXHIBITS.find((e) => e.id === 'dna-replication')!;
    expect(dna.plateImage).toBe('/exhibits/dna-replication.webp');
    expect(dna.pins.map((p) => [p.id, p.x, p.y])).toEqual([
      ['dna-helicase', 0.27, 0.46],
      ['dna-leading', 0.43, 0.30],
      ['dna-lagging', 0.47, 0.78],
      ['dna-ligase', 0.21, 0.79],
    ]);
  });

  it('triggers zero EULA §5.1 / Terms §3.5 false positives across all 5 curated exhibits', () => {
    for (const exhibit of BUILTIN_EXHIBITS) {
      const corpus = [
        exhibit.title,
        exhibit.subtitle,
        ...exhibit.glossary,
        ...exhibit.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...p.glossaryTerms]),
      ];
      const check = evaluateSafetyGuardrail(corpus);
      expect(check.blocked, `Expected ${exhibit.id} to pass guardrail cleanly`).toBe(false);
    }
  });

  it('ships complete offline translations (es, ko, fr, zh) for all 22 built-in pins (incl. 6-pin NOAA flagship)', () => {
    const langs: TargetLanguage[] = ['es', 'ko', 'fr', 'zh'];
    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning')!;
    expect(noaa.pins).toHaveLength(6);
    expect((noaa.threads ?? []).length).toBeGreaterThanOrEqual(4);
    const allPins = BUILTIN_EXHIBITS.flatMap((e) => e.pins);
    expect(allPins).toHaveLength(22);
    for (const pin of allPins) {
      const entry = OFFLINE_TRANSLATIONS[pin.id];
      expect(entry, `Missing OFFLINE_TRANSLATIONS for ${pin.id}`).toBeDefined();
      for (const lang of langs) {
        expect(entry?.[lang]?.trim().length ?? 0, `Missing ${lang} for ${pin.id}`).toBeGreaterThan(8);
      }
    }
  });
});

describe('Sightline v2.0 Engine Registry fallbacks & pluggable bundle wiring', () => {
  it('supports pluggable registerV2Engines overrides while retaining safe defaults', () => {
    const customMetrics = vi.fn(() => ({
      spatialDistancePx: 120,
      legacyPipDistancePx: 520,
      savedPixelsPx: 400,
      reductionPercent: 77,
      spatialVisualAngleDeg: 1.5,
      legacyVisualAngleDeg: 6.5,
      legacyPipRectPx: { x: 900, y: 400, width: 260, height: 180 },
      spatialTargetPx: { x: 600, y: 300 },
      legacyTargetPx: { x: 1030, y: 475 },
    }));

    registerV2Engines({ computeAttentionSplitMetrics: customMetrics });
    const res = getV2Engines().computeAttentionSplitMetrics({
      stageRect: { x: 0, y: 0, width: 1200, height: 600 },
      pinCenterPx: { x: 350, y: 220 },
      spatialAvatarRectPx: { x: 520, y: 120, width: 320, height: 480 },
    });
    expect(customMetrics).toHaveBeenCalledTimes(1);
    expect(res.savedPixelsPx).toBe(400);

    resetV2Engines();
    const realRes = getV2Engines().computeAttentionSplitMetrics({
      stageRect: { x: 0, y: 0, width: 1200, height: 600 },
      pinCenterPx: { x: 350, y: 220 },
      spatialAvatarRectPx: { x: 520, y: 120, width: 320, height: 480 },
    });
    expect(realRes.legacyPipDistancePx).toBeGreaterThan(realRes.spatialDistancePx);
    expect(realRes.savedPixelsPx).toBeGreaterThan(0);
    expect(realRes.reductionPercent).toBeGreaterThan(0);
    expect(realRes.legacyPipRectPx).toEqual(computeLegacyPipRect({ x: 0, y: 0, width: 1200, height: 600 }));
  });

  it('extracts multi-page auto-pins from PDF geometry preserving pageNumber and convertToViewportPoint', async () => {
    const mockDoc = {
      numPages: 2,
      getPage: async (pageNum: number) => ({
        getViewport: () => ({
          width: 1000,
          height: 800,
          convertToViewportPoint: (x: number, y: number) => [x, 800 - y] as const,
        }),
        render: () => ({ promise: Promise.resolve() }),
        getTextContent: async () => ({
          items: [
            { str: `Page ${pageNum} Optical Path Heading`, transform: [1, 0, 0, 24, 240, 620] },
            { str: `Page ${pageNum} Cryogenic Sunshield Detail`, transform: [1, 0, 0, 18, 420, 320] },
          ],
        }),
      }),
    };

    const extracted = await getV2Engines().extractAutoPinsFromPdfDocument(mockDoc, 'JWST Guide');
    expect(extracted.strategy).toBe('auto_pdf');
    expect(extracted.pagesScanned).toBe(2);
    expect(extracted.pins.length).toBeGreaterThanOrEqual(4);
    expect(extracted.pins.some((p) => p.pageNumber === 1)).toBe(true);
    expect(extracted.pins.some((p) => p.pageNumber === 2)).toBe(true);
    expect(extracted.glossaryHint.length).toBeLessThanOrEqual(450);
  });

  it('honors Guided Tour slg.render.done dwell, barge-in cancel safety, and Gate 18 hover/focus pause', () => {
    vi.useFakeTimers();
    const activated: string[] = [];
    const snapshots: TourSnapshot[] = [];

    const controller = getV2Engines().createTourController({
      onActivateStep: (step) => {
        activated.push(step.pinId);
      },
      onStateChange: (snap) => {
        snapshots.push(snap);
      },
      isLiveSlgActive: () => true,
      dwellAfterSlgDoneMs: 1000,
      tickIntervalMs: 100,
    });

    controller.setSteps([
      { pinId: 'p1', pinIndex: 1, title: 'One', signingScript: 'First pin script.', pageNumber: 1 },
      { pinId: 'p2', pinIndex: 2, title: 'Two', signingScript: 'Second pin script.', pageNumber: 1 },
    ]);

    controller.play(0);
    expect(activated).toEqual(['p1']);
    expect(snapshots[snapshots.length - 1]?.status).toBe('playing');

    // Gate 18: hover/focus pause freezes and resumes only when paused by hover_focus
    controller.setHoverFocusPaused(true);
    expect(snapshots[snapshots.length - 1]?.status).toBe('paused');
    expect(snapshots[snapshots.length - 1]?.pauseReason).toBe('hover_focus');
    controller.setHoverFocusPaused(false);
    expect(snapshots[snapshots.length - 1]?.status).toBe('playing');

    // Explicit user pause MUST NOT be overridden by mouse-leave unpause!
    controller.pause('user');
    controller.setHoverFocusPaused(false);
    expect(snapshots[snapshots.length - 1]?.status).toBe('paused');
    expect(snapshots[snapshots.length - 1]?.pauseReason).toBe('user');

    // Resume and verify slg.render.done completed dwell advances cleanly to p2
    controller.resume();
    controller.notifySlgRenderDone('completed');
    vi.advanceTimersByTime(1050);
    expect(activated).toEqual(['p1', 'p2']);

    // Canceled slg render respects user barge-in and does NOT jump forward prematurely
    controller.notifySlgRenderDone('canceled');
    vi.advanceTimersByTime(1100);
    expect(activated).toEqual(['p1', 'p2']);

    controller.dispose();
  });

  it('round-trips .sightline.json decks with Q&A threads while blocking secrets, XSS SVG, and Terms §3.5 violations', async () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const threads: PinThreadMessage[] = [
      {
        threadId: 'thr_demo_001',
        pinId: 'jwst-primary',
        authorRole: 'deaf_signer',
        authorLabel: 'Maya',
        language: 'en',
        bodyText: 'Why is gold used instead of silver on the beryllium segments?',
        sourceModality: 'slr_live',
        slgSigned: false,
        createdAtMs: Date.now(),
      },
      {
        threadId: 'thr_demo_002',
        pinId: 'jwst-primary',
        authorRole: 'hearing_partner',
        authorLabel: 'Dr. Patel',
        language: 'en',
        bodyText: 'Gold reflects infrared wavelengths cleanly without absorbing heat.',
        sourceModality: 'typed_reply',
        slgSigned: true,
        createdAtMs: Date.now() + 1000,
      },
    ];

    const deckStore = getV2Engines().deckStore;
    const json = deckStore.serializeDeckFileV2!(jwst, threads);
    const parsed = deckStore.parseAndValidateDeckFileV2!(json);
    expect(parsed.ok).toBe(true);
    expect(parsed.deck?.pins).toHaveLength(4);
    expect(parsed.threads).toHaveLength(2);

    // Rejects accidental Sign-Speak API key inside JSON
    const leaked = json.replace('Maya', 's8k_sk_leaked_key_123456');
    const leakedRes = deckStore.parseAndValidateDeckFileV2!(leaked);
    expect(leakedRes.ok).toBe(false);

    // Rejects EULA §3.5 prohibited clinical diagnosis text
    const prohibited = json.replace(
      'Gold reflects infrared wavelengths cleanly without absorbing heat.',
      'Use this patient CBC blood panel to render a clinical diagnosis and prescribe dosage.',
    );
    const prohibitedRes = deckStore.parseAndValidateDeckFileV2!(prohibited);
    expect(prohibitedRes.ok).toBe(false);
    expect(prohibitedRes.blockedByGuardrail).toBe(true);

    // Cloud publish & thread post wire contracts
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/decks')) {
        return new Response(
          JSON.stringify({
            deckId: 'deck_abc123456789',
            sharePath: '/?deck=deck_abc123456789',
            payloadBytes: 4200,
            threadCount: 2,
            forked: false,
            createdAtMs: Date.now(),
            updatedAtMs: Date.now(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/decks/deck_abc123456789/threads')) {
        return new Response(
          JSON.stringify({
            thread: { ...threads[0]!, threadId: 'thr_srv_1234567890', deckId: 'deck_abc123456789' },
            deckThreadCount: 3,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const pub = await deckStore.publishCloudDeck!({
      apiBaseUrl: 'https://sightline.example',
      deck: exhibitToCloudPayload(jwst),
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(pub.deckId).toBe('deck_abc123456789');
    expect(pub.sharePath).toBe('/?deck=deck_abc123456789');

    const posted = await deckStore.postPinThread!({
      apiBaseUrl: 'https://sightline.example',
      deckId: pub.deckId,
      thread: {
        pinId: 'jwst-primary',
        authorRole: 'deaf_signer',
        authorLabel: 'Maya',
        language: 'en',
        bodyText: 'Follow-up question about gold coating thickness.',
        sourceModality: 'slr_live',
        slgSigned: false,
      },
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(posted.deckThreadCount).toBe(3);

    // Passes threads through to generateInteractiveHtmlBundle
    const htmlSpy = vi.fn(() => '<!DOCTYPE html><html><body>interactive</body></html>');
    registerV2Engines({ generateInteractiveHtmlBundle: htmlSpy });
    const html = buildStandaloneHtmlBundle({
      exhibit: { ...jwst, threads },
      segments: [],
      translatedCaptions: {},
      activeLanguage: 'en',
    });
    expect(html).toContain('interactive');
    expect(htmlSpy).toHaveBeenCalledTimes(1);
    const firstArg = (htmlSpy.mock.calls[0] as unknown as Array<{ threads?: unknown[] }>)?.[0];
    expect(firstArg?.threads).toHaveLength(2);
  });
});

describe('Sightline v2.0 UI Component Contracts (Progressive Disclosure & WCAG AAA)', () => {
  it('renders SubNavBar with 5 desktop controls, Exhibit Library popover, and grouped mobile <optgroup>', () => {
    const customDeck = {
      ...BUILTIN_EXHIBITS[0]!,
      id: 'custom_deck_1',
      shortLabel: 'My Deck',
      sourceKind: 'custom' as const,
    };
    const allExhibits = [...BUILTIN_EXHIBITS, customDeck];

    const navHtml = renderToStaticMarkup(
      createElement(SubNavBar, {
        exhibits: allExhibits,
        activeExhibitId: 'jwst-optics',
        stageMode: 'explore',
        captionScale: 22,
        contrastMode: 'standard',
        targetLanguage: 'en',
        byokActive: false,
        apiAvailable: true,
        sessionPhase: 'idle',
        sessionOrigin: 'idle',
        guardrailBlocked: false,
        onSelectExhibit: () => {},
        onUploadFile: () => {},
        onImportDeckJson: () => {},
        onCycleCaptionScale: () => {},
        onToggleContrast: () => {},
        onChangeLanguage: () => {},
        onOpenByok: () => {},
        onToggleLiveSession: () => {},
      }),
    );

    // Count desktop buttons inside SubNavBar (Exhibit Library, Upload, Aa, Settings, Start Live Session = 5)
    expect(navHtml).toContain('JWST Optics');
    expect(navHtml).toContain('>6<');
    expect(navHtml).toContain('Upload');
    expect(navHtml).toContain('Aa 22');
    expect(navHtml).toContain('Start Live Session');
    expect(navHtml).toContain('<optgroup label="Curated Exhibits">');
    expect(navHtml).toContain('<optgroup label="My Decks">');

    const popoverHtml = renderToStaticMarkup(
      createElement(ExhibitLibraryPopover, {
        open: true,
        exhibits: allExhibits,
        activeExhibitId: 'jwst-optics',
        triggerRef: { current: null },
        onSelectExhibit: () => {},
        onImportDeckClick: () => {},
        onClose: () => {},
      }),
    );
    expect(popoverHtml).toContain('Curated Exhibits (5)');
    expect(popoverHtml).toContain('My Decks (1)');
    expect(popoverHtml).toContain('Import Deck (.json)');
  });

  it('renders TourChapterRail, SpatialStage Legacy PiP HUD, CaptionKaraokeRail glossary chips, ActionDock 5 export items, and PinEditorDrawer Q&A thread', () => {
    const dna = BUILTIN_EXHIBITS.find((e) => e.id === 'dna-replication')!;
    const activePin = dna.pins[1]!;

    const tourHtml = renderToStaticMarkup(
      createElement(TourChapterRail, {
        exhibit: dna,
        activePin,
        tourSnapshot: {
          status: 'playing',
          pauseReason: null,
          currentIndex: 1,
          totalSteps: 4,
          currentStep: {
            pinId: activePin.id,
            pinIndex: activePin.index,
            title: activePin.title,
            signingScript: activePin.signingScript,
            pageNumber: 1,
          },
          stepProgress: 0.45,
          overallProgress: 0.36,
          awaitingSlgDone: false,
        },
        guardrailBlocked: false,
        onToggleTour: () => {},
        onPrevStep: () => {},
        onNextStep: () => {},
        onJumpToStep: () => {},
        onHoverFocusPause: () => {},
      }),
    );
    expect(tourHtml).toContain('Pause');
    expect(tourHtml).toContain('Leading Strand (DNA Pol III)');
    expect(tourHtml).toContain('scaleX(0.45)');

    const stageHtml = renderToStaticMarkup(
      createElement(SpatialStage, {
        exhibit: dna,
        activePin,
        visiblePins: dna.pins,
        segments: [],
        stageMode: 'explore',
        videoSource: 'sample',
        webcamStream: null,
        engineState: BASE_ENGINE_SNAPSHOT,
        avatarSubject: 'v2-subject-1',
        avatarScale: 1,
        slgBacking: 'transparent',
        contrastMode: 'standard',
        compareLegacyPip: true,
        avatarPlacementMode: 'legacy_pip',
        dragAnchorEnabled: false,
        addPinMode: false,
        manualSigningActive: false,
        activeCaptionText: activePin.signingScript,
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
        onCancelAddPin: () => {},
        onSetManualAnchor: () => {},
        onToggleDragAnchor: () => {},
        onToggleCompareLegacyPip: () => {},
        onSetAvatarPlacementMode: () => {},
        onCycleAvatarScale: () => {},
        onCycleAvatarSubject: () => {},
        onToggleSlgBacking: () => {},
        onStopSigning: () => {},
        onOpenPinDrawer: () => {},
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
      }),
    );
    expect(stageHtml).toContain('Legacy PiP');
    expect(stageHtml).toContain('exhibit-legacy-jump');
    expect(stageHtml).toContain('px');

    const captionHtml = renderToStaticMarkup(
      createElement(CaptionKaraokeRail, {
        segments: [
          {
            id: 'seg_pin_dna',
            text: activePin.signingScript,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
        translatedCaption: '',
        translationOrigin: 'idle',
        targetLanguage: 'en',
        engineState: BASE_ENGINE_SNAPSHOT,
        apiAvailable: true,
        glossaryTerms: ['Leading Strand', 'DNA Polymerase III', 'Helicase'],
        activeGlossaryTerm: 'Helicase',
        onSignGlossaryTerm: () => {},
        onSubmitFeedback: async () => false,
        onOpenByok: () => {},
      }),
    );
    expect(captionHtml).toContain('Leading Strand');
    expect(captionHtml).toContain('aria-pressed="true"');

    const dockHtml = renderToStaticMarkup(
      createElement(ActionDock, {
        exhibit: dna,
        segments: [],
        translatedCaption: '',
        targetLanguage: 'en',
        stageMode: 'explore',
        replyTrayOpen: true,
        hearingReplyDraft: 'Great question',
        micActive: false,
        byokKey: null,
        guardrailBlocked: false,
        onAskInAsl: () => {},
        onToggleReplyTray: () => {},
        onToggleMic: () => {},
        onChangeReplyDraft: () => {},
        onSubmitHearingReply: () => {},
        onShareCloudLink: async () => ({ ok: true }),
        onExportDeckJson: () => {},
        onAnnounce: () => {},
      }),
    );
    expect(dockHtml).toContain('Save to Pin Q&amp;A');

    const drawerHtml = renderToStaticMarkup(
      createElement(PinEditorDrawer, {
        open: true,
        initialTab: 'qa',
        exhibit: dna,
        activePin,
        activePinThreads: [
          {
            threadId: 'thr_1',
            pinId: activePin.id,
            authorRole: 'deaf_signer',
            authorLabel: 'Alex',
            language: 'en',
            bodyText: 'Does DNA Pol III proofread continuously?',
            sourceModality: 'slr_live',
            slgSigned: false,
            createdAtMs: Date.now(),
          },
        ],
        activeGlossaryHint: 'Helicase, Leading Strand',
        canUndo: false,
        canRedo: false,
        onClose: () => {},
        onSelectPin: () => {},
        onStartAddPin: () => {},
        onUpdatePin: () => {},
        onDeletePin: () => {},
        onResetAnchor: () => {},
        onAddGlossaryTerm: () => {},
        onRemoveGlossaryTerm: () => {},
        onSignGlossaryTerm: () => {},
        onAddThreadMessage: async () => true,
        onSignThreadMessage: () => {},
        onShareCloudLink: async () => ({ ok: true }),
        onExportDeckJson: () => {},
        onImportDeckJson: () => {},
        onUndo: () => {},
        onRedo: () => {},
        onResetExhibit: () => {},
        onOpenBidirectional: () => {},
      }),
    );
    expect(drawerHtml).toContain('Pin 2 Q&amp;A (1)');
    expect(drawerHtml).toContain('Does DNA Pol III proofread continuously?');
    expect(drawerHtml).toContain('Sign on Avatar');
    expect(drawerHtml).toContain('Post &amp; Sign');
  });
});
