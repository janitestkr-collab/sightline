import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionDock } from '../../components/ActionDock';
import { AutoPinReviewDialog } from '../../components/AutoPinReviewDialog';
import { CaptionKaraokeRail } from '../../components/CaptionKaraokeRail';
import { DeafStudyDialog } from '../../components/DeafStudyDialog';
import { ExhibitLibraryPopover } from '../../components/ExhibitLibraryPopover';
import { StatusNoticeBanner } from '../../components/GuardrailBanner';
import { PinEditorDrawer } from '../../components/PinEditorDrawer';
import { SpatialStage } from '../../components/SpatialStage';
import { SubNavBar } from '../../components/SubNavBar';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { lookupGlossaryTermNote } from '../../exhibits/glossary-notes';
import { ExhibitStageOverlay } from '../../exhibits/ExhibitStageOverlay';
import {
  buildStandaloneHtmlBundleAsync,
  loadCustomPdfSinglePass,
  solveSafeQuadrant,
} from '../engine-bridge';
import type { EngineSessionSnapshot, ExhibitAsset } from '../types';
import {
  getV2Engines,
  registerV2Engines,
  resetV2Engines,
  type InteractiveBundleExportPayload,
} from '../v2-engine-registry';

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

afterEach(() => {
  resetV2Engines();
});

describe('Sightline v1.2 Mandates #1-#8 Regression Suite', () => {
  it('Mandate #1: removes mismatched NOAA lightning video from JWST and DNA and renders clean Live-Avatar-first preview', () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const dna = BUILTIN_EXHIBITS.find((e) => e.id === 'dna-replication')!;
    expect(jwst.sampleVideo).toBeUndefined();
    expect(dna.sampleVideo).toBeUndefined();

    const html = renderToStaticMarkup(
      createElement(SpatialStage, {
        exhibit: jwst,
        activePin: jwst.pins[1]!,
        visiblePins: jwst.pins,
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
        activeCaptionText: jwst.pins[1]!.signingScript,
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
        onCancelAddPin: () => {},
        onSetManualAnchor: () => {},
        onToggleDragAnchor: () => {},
        onCycleAvatarScale: () => {},
        onCycleAvatarSubject: () => {},
        onToggleSlgBacking: () => {},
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
      }),
    );

    expect(html).not.toContain('noaa-lightning-asl-18s.mp4');
    expect(html).toContain('Live ASL Avatar Ready');
    expect(html).toContain('Start Live Session');
    expect(html).toContain('data-poster-ready="true"');
    expect(html).toContain('Study');
  });

  it('Mandate #1 & #4: NOAA stage uses preload="metadata" instead of eager preload="auto"', () => {
    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning')!;
    const html = renderToStaticMarkup(
      createElement(SpatialStage, {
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
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
        onCancelAddPin: () => {},
        onSetManualAnchor: () => {},
        onToggleDragAnchor: () => {},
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

    expect(html).toContain('preload="metadata"');
    expect(html).not.toContain('preload="auto"');
  });

  it('Mandate #2: offline HTML never stamps Pin 2 active segments onto Pin 1, bundles all 4 translations, and forwards radius + aspect dimensions', async () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const pin2 = noaa.pins[1]!;
    const spy = vi.fn((_payload: InteractiveBundleExportPayload) => '<!DOCTYPE html><html></html>');
    registerV2Engines({ generateInteractiveHtmlBundleAsync: async (p) => spy(p) });

    await buildStandaloneHtmlBundleAsync({
      exhibit: noaa,
      segments: [
        {
          id: `seg_pin_${pin2.id}`,
          text: pin2.signingScript,
          state: 'final',
          source: 'avatar_script',
          feedbackEligible: false,
        },
      ],
      translatedCaptions: {},
      activeLanguage: 'en',
      diagramDataUrlOverride: 'data:image/webp;base64,AA==',
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const payload = spy.mock.calls[0]![0];
    expect(payload.aspectWidth).toBe(1600);
    expect(payload.aspectHeight).toBe(900);
    expect(payload.pins[0]?.annotation).toBeUndefined();
    expect(payload.pins[0]?.radius).toBe(noaa.pins[0]!.radius);
    expect(payload.pins[1]?.radius).toBe(noaa.pins[1]!.radius);

    const langCodes = (payload.translations ?? []).map((t) => t.languageCode).sort();
    expect(langCodes).toEqual(['es', 'fr', 'ko', 'zh']);
  });

  it('Mandate #3 & #5: uses full 1600x900 viewBox on mobile custom uploads, >=48 SVG hitRadius, and renders stage pin Q&A badges', () => {
    const customPdf: ExhibitAsset = {
      ...BUILTIN_EXHIBITS[0]!,
      id: 'custom_pdf_portrait',
      sourceKind: 'custom',
      aspectWidth: 800,
      aspectHeight: 1100,
      threads: [
        {
          threadId: 'thr_qa_1',
          pinId: 'noaa-leader',
          authorRole: 'deaf_signer',
          authorLabel: 'Jordan',
          language: 'en',
          bodyText: 'How fast does the stepped leader descend?',
          sourceModality: 'slr_live',
          slgSigned: false,
          createdAtMs: Date.now(),
        },
      ],
    };

    const mobileSvg = renderToStaticMarkup(
      createElement(ExhibitStageOverlay, {
        exhibit: customPdf,
        activePin: customPdf.pins[1]!,
        quadrant: solveSafeQuadrant({
          pinX: customPdf.pins[1]!.x,
          pinY: customPdf.pins[1]!.y,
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

    expect(mobileSvg).toContain('viewBox="0 0 1600 900"');
    expect(mobileSvg).toContain('data-pin-qa-badge="noaa-leader"');
    expect(mobileSvg).toContain('1 Q&amp;A messages');

    const desktopSvg = renderToStaticMarkup(
      createElement(ExhibitStageOverlay, {
        exhibit: customPdf,
        activePin: customPdf.pins[1]!,
        quadrant: solveSafeQuadrant({
          pinX: customPdf.pins[1]!.x,
          pinY: customPdf.pins[1]!.y,
          avatarScale: 1,
          compactMobile: false,
        }),
        addPinMode: false,
        compactMobile: false,
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
      }),
    );

    expect(desktopSvg).toContain('r="48"');
  });

  it('Mandate #4: single-pass PDF load parses getDocument exactly once and generates thumbnails + auto-pins', async () => {
    const autoPinSpy = vi.fn(async () => ({
      pins: [
        {
          id: 'auto_1',
          index: 1,
          x: 0.3,
          y: 0.4,
          radius: 0.13,
          pageNumber: 1,
          origin: 'auto_pdf' as const,
          confidence: 0.9,
          title: 'Optics Overview',
          summary: 'Detected heading',
          signingScript: 'Detected heading explanation.',
          glossaryTerms: ['Optics'],
        },
      ],
      glossaryTerms: ['Optics'],
      glossaryHint: 'Optics',
      extractedText: 'Page 1 Optics Overview',
      pagesScanned: 2,
      strategy: 'auto_pdf' as const,
    }));
    registerV2Engines({ extractAutoPinsFromPdfDocument: autoPinSpy });

    const getDocumentSpy = vi.fn(() => ({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi.fn(async (p: number) => ({
          getViewport: ({ scale }: { scale: number }) => ({
            width: Math.round(1000 * scale),
            height: Math.round(800 * scale),
          }),
          render: () => ({ promise: Promise.resolve() }),
          getTextContent: async () => ({
            items: [{ str: `Page ${p} Optics Overview` }],
          }),
        })),
        destroy: vi.fn(async () => {}),
      }),
    }));

    const res = await loadCustomPdfSinglePass(new Uint8Array([37, 80, 68, 70]).buffer, {
      filename: 'optics-deck.pdf',
      extractAutoPins: true,
      pdfJs: { getDocument: getDocumentSpy },
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({}),
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
      }),
    });

    expect(getDocumentSpy).toHaveBeenCalledTimes(1);
    expect(autoPinSpy).toHaveBeenCalledTimes(1);
    expect(res.precomputedAutoPin?.pins).toHaveLength(1);
    expect(res.pageCount).toBe(2);
  });

  it('Mandate #5 & #6: enforces 1 blue CTA, visible subtitle, Edit Pin | Q&A tabs, visible error banner, custom deck CRUD, and glossary notes', () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const navHtml = renderToStaticMarkup(
      createElement(SubNavBar, {
        exhibits: BUILTIN_EXHIBITS,
        activeExhibitId: noaa.id,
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
        onCycleCaptionScale: () => {},
        onToggleContrast: () => {},
        onChangeLanguage: () => {},
        onOpenByok: () => {},
        onToggleLiveSession: () => {},
      }),
    );
    expect(navHtml).not.toContain('btn-primary-pill');
    expect(navHtml).toContain('brand-subtitle');
    expect(navHtml).toContain('Spatial ASL for visual exhibits');

    const dockExplore = renderToStaticMarkup(
      createElement(ActionDock, {
        exhibit: noaa,
        segments: [],
        translatedCaption: '',
        targetLanguage: 'en',
        stageMode: 'explore',
        replyTrayOpen: false,
        hearingReplyDraft: '',
        micActive: false,
        byokKey: null,
        guardrailBlocked: false,
        onAskInAsl: () => {},
        onToggleReplyTray: () => {},
        onToggleMic: () => {},
        onChangeReplyDraft: () => {},
        onSubmitHearingReply: () => {},
        onAnnounce: () => {},
      }),
    );
    expect(dockExplore).toContain('btn-primary-pill');

    const bannerHtml = renderToStaticMarkup(
      createElement(StatusNoticeBanner, {
        notice: {
          id: 'n1',
          tone: 'error',
          message: 'Shared deck "deck_missing1234" was not found.',
        },
        onDismiss: () => {},
      }),
    );
    expect(bannerHtml).toContain('role="alert"');
    expect(bannerHtml).toContain('deck_missing1234');

    const customDeck: ExhibitAsset = {
      ...noaa,
      id: 'custom_123',
      shortLabel: 'Bio Slides',
      title: 'Cell Biology Slides',
      sourceKind: 'custom',
    };
    const libraryHtml = renderToStaticMarkup(
      createElement(ExhibitLibraryPopover, {
        open: true,
        exhibits: [...BUILTIN_EXHIBITS, customDeck],
        activeExhibitId: customDeck.id,
        triggerRef: { current: null },
        onSelectExhibit: () => {},
        onDeleteCustomExhibit: () => {},
        onRenameCustomExhibit: () => {},
        onImportDeckClick: () => {},
        onClose: () => {},
      }),
    );
    expect(libraryHtml).toContain('Rename custom deck Bio Slides');
    expect(libraryHtml).toContain('Delete custom deck Bio Slides');

    const drawerHtml = renderToStaticMarkup(
      createElement(PinEditorDrawer, {
        open: true,
        exhibit: customDeck,
        activePin: customDeck.pins[0]!,
        activeGlossaryHint: 'NOAA',
        canUndo: false,
        canRedo: false,
        onClose: () => {},
        onSelectPin: () => {},
        onStartAddPin: () => {},
        onUpdatePin: () => {},
        onDeletePin: () => {},
        onDeleteCustomExhibit: () => {},
        onRenameCustomExhibit: () => {},
        onResetAnchor: () => {},
        onAddGlossaryTerm: () => {},
        onRemoveGlossaryTerm: () => {},
        onUndo: () => {},
        onRedo: () => {},
        onResetExhibit: () => {},
        onOpenBidirectional: () => {},
      }),
    );
    expect(drawerHtml).toContain('role="tablist"');
    expect(drawerHtml).toContain('Edit Pin');
    expect(drawerHtml).toContain('Q&amp;A (0)');
    expect(drawerHtml).toContain('Delete Deck');

    const note = lookupGlossaryTermNote('Stepped Leader', noaa);
    expect(note.aslGloss).toContain('LIGHTNING');
    expect(note.definition.length).toBeGreaterThan(20);
  });

  it('Mandate #7 & #8: renders DeafStudyDialog, AutoPinReviewDialog, tight pin-adjacent anchoring, and non-remounting captions', () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const quad = solveSafeQuadrant({
      pinX: jwst.pins[1]!.x,
      pinY: jwst.pins[1]!.y,
      avatarScale: 1,
      stageWidthPx: 1280,
      stageHeightPx: 500,
    });
    expect(quad.side).toBe('right');
    // Tightly anchored adjacent to exhibit artwork corridor (0.45 vs v1.1's 0.64; zero mirror overlap)
    expect(quad.avatarX).toBeGreaterThanOrEqual(0.44);
    expect(quad.avatarX).toBeLessThan(0.50);

    const studyHtml = renderToStaticMarkup(
      createElement(DeafStudyDialog, {
        open: true,
        exhibit: jwst,
        previewPlaybackRate: 0.75,
        previewMirrored: true,
        previewLoop: true,
        onChangePlaybackRate: () => {},
        onToggleMirror: () => {},
        onToggleLoop: () => {},
        onSelectPin: () => {},
        onSignText: () => {},
        onClose: () => {},
      }),
    );
    expect(studyHtml).toContain('Deaf Study Studio');
    expect(studyHtml).toContain('Pin Check Quiz');
    expect(studyHtml).toContain('ASL Flashcards');
    expect(studyHtml).toContain('Mirror On');
    expect(studyHtml).toContain('Repeat On');
    expect(studyHtml).toContain('0.75×');

    const reviewHtml = renderToStaticMarkup(
      createElement(AutoPinReviewDialog, {
        review: {
          exhibitId: 'custom_1',
          exhibitTitle: 'Cell Diagram',
          strategy: 'auto_raster',
          pins: jwst.pins.slice(0, 2),
          fallbackOverviewPin: jwst.pins[0]!,
        },
        onApply: () => {},
        onDismiss: () => {},
      }),
    );
    expect(reviewHtml).toContain('Review Auto-Detected Pins');
    expect(reviewHtml).toContain('Apply Selected');

    // Thin registry supports optional studyEngine slot cleanly
    const studyStub = { evaluatePinAttempt: () => ({ correct: true }) };
    registerV2Engines({ studyEngine: studyStub });
    expect(getV2Engines().studyEngine).toBe(studyStub);

    // CaptionKaraokeRail renders stable aria-live caption without word-token remount bloat
    const captionHtml = renderToStaticMarkup(
      createElement(CaptionKaraokeRail, {
        segments: [
          {
            id: 'seg_1',
            text: jwst.pins[0]!.signingScript,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
        translatedCaption: '',
        translationOrigin: 'idle',
        targetLanguage: 'en',
        engineState: IDLE_ENGINE,
        apiAvailable: true,
        exhibit: jwst,
        glossaryTerms: ['Primary Mirror', 'Beryllium'],
        onSignGlossaryTerm: () => {},
        onSubmitFeedback: async () => false,
        onOpenByok: () => {},
      }),
    );
    expect(captionHtml).toContain('aria-live="polite"');
    expect(captionHtml).toContain('Primary Mirror');
  });
});
