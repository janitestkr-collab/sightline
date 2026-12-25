import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BidirectionalStagePane } from '../../components/BidirectionalStagePane';
import { CommandPaletteDialog } from '../../components/CommandPaletteDialog';
import { DeafStudyDialog } from '../../components/DeafStudyDialog';
import { ScopeFooter } from '../../components/GuardrailBanner';
import { CheckIcon, QrCodeIcon, SigningHandIcon } from '../../components/Icons';
import { QrJoinModal, buildLocalQrMatrix } from '../../components/QrJoinModal';
import { SubNavBar } from '../../components/SubNavBar';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { buildStandaloneHtmlBundleAsync } from '../engine-bridge';
import { createTransientTimerRegistry } from '../modal-slice';
import { buildRichGlossaryFlashcards } from '../study-slice';
import type { EngineSessionSnapshot } from '../types';
import { resetV2Engines } from '../v2-engine-registry';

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
  vi.useRealTimers();
});

describe('Sightline v1.3 UI, Performance, Scale & Matte Mastercraft Regressions', () => {
  it('Mandate #2: non-English offline HTML exports render strictly per-pin items per language without duplicate Active Spatial Caption', async () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const html = await buildStandaloneHtmlBundleAsync({
      exhibit: noaa,
      segments: [],
      translatedCaptions: { es: 'Prueba traducida en vivo' },
      activeLanguage: 'es',
      diagramDataUrlOverride: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
    });

    expect(html).not.toContain('Active Spatial Caption');
    for (const lang of ['es', 'ko', 'fr', 'zh']) {
      const sectionRe = new RegExp(`<section[^>]*lang="${lang}"[\\s\\S]*?<\\/section>`, 'i');
      const match = html.match(sectionRe);
      expect(match, `Missing ${lang} translation section`).toBeTruthy();
      const liMatches = match![0].match(/<li\b/gi) ?? [];
      expect(liMatches).toHaveLength(noaa.pins.length);
    }
  });

  it('Mandate #1: JWST/DNA Bidirectional stage never falls back to NOAA lightning clip and renders honest live-camera ready panel', () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const html = renderToStaticMarkup(
      createElement(BidirectionalStagePane, {
        exhibit: jwst,
        activePin: jwst.pins[0]!,
        segments: [],
        videoSource: 'sample',
        webcamStream: null,
        engineState: IDLE_ENGINE,
        manualSigningActive: false,
        activeCaptionText: jwst.pins[0]!.signingScript,
        onOpenPinDrawer: () => {},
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
    expect(html).toContain('bidirectional-live-ready');
    expect(html).toContain('Enable Webcam (640×480)');
  });

  it('Mandate #2 & #7: DeafStudyDialog renders real glossary-notes ASL Gloss (never raw pin region metadata) and uses native progress without inline style=', async () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const cards = await buildRichGlossaryFlashcards(noaa);
    const ruleCard = cards.find((c) => c.term === '30-30 Rule');
    expect(ruleCard).toBeDefined();
    expect(ruleCard!.aslGloss).toContain('RULE 30-30');
    expect(ruleCard!.aslGloss).not.toContain('lower-left region');

    const studyHtml = renderToStaticMarkup(
      createElement(DeafStudyDialog, {
        open: true,
        exhibit: noaa,
        previewPlaybackRate: 1,
        previewMirrored: false,
        previewLoop: true,
        studyProgress: {
          exhibitId: noaa.id,
          masteredPinIds: ['noaa-charge'],
          masteredCardIds: [cards[0]!.id],
          quizAttempts: 1,
          quizCorrect: 1,
          bestStreak: 1,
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

    expect(studyHtml).toContain(`Pin Check Quiz (1/${noaa.pins.length})`);
    expect(studyHtml).toContain('ASL Flashcards (1/');
    expect(studyHtml).toContain('<progress');
    expect(studyHtml).not.toContain('style=');
  });

  it('Mandate #6 & #7: QrJoinModal generates valid ISO QR SVG matrix & CommandPaletteDialog exposes combobox + fuzzy items', () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const matrix = buildLocalQrMatrix('https://sightline.example/?deck=deck_abc123456789');
    expect(matrix.size).toBeGreaterThanOrEqual(21);
    expect(matrix.modules).toHaveLength(matrix.size);
    // Top-left finder pattern center (3,3) must be dark
    expect(matrix.modules[3]?.[3]).toBe(true);

    const qrHtml = renderToStaticMarkup(
      createElement(QrJoinModal, {
        open: true,
        exhibit: { ...jwst, cloudDeckId: 'deck_abc123456789' },
        shareUrl: 'https://sightline.example/?deck=deck_abc123456789',
        publishingCloud: false,
        guardrailBlocked: false,
        onAnnounce: () => {},
        onClose: () => {},
      }),
    );
    expect(qrHtml).toContain('data-testid="qr-join-dialog"');
    expect(qrHtml).toContain('Print Placard');
    expect(qrHtml).toContain('Copy Join Link');
    expect(qrHtml).toContain('deck_abc123456789');

    const cmdHtml = renderToStaticMarkup(
      createElement(CommandPaletteDialog, {
        open: true,
        exhibits: BUILTIN_EXHIBITS,
        activeExhibit: jwst,
        activePinId: jwst.pins[0]!.id,
        kioskMode: false,
        compareLegacyPip: false,
        contrastMode: 'standard',
        guardrailBlocked: false,
        onSelectExhibit: () => {},
        onSelectPin: () => {},
        onSignGlossaryTerm: () => {},
        onOpenStudy: () => {},
        onOpenPinStudio: () => {},
        onOpenBidirectional: () => {},
        onToggleCompareLegacyPip: () => {},
        onToggleKioskMode: () => {},
        onOpenQrJoin: () => {},
        onToggleContrast: () => {},
        onCycleCaptionScale: () => {},
        onOpenByok: () => {},
        onExportDeckJson: () => {},
        onClose: () => {},
      }),
    );
    expect(cmdHtml).toContain('data-testid="command-palette-dialog"');
    expect(cmdHtml).toContain('role="combobox"');
    expect(cmdHtml).toContain('role="listbox"');
    expect(cmdHtml).toContain('Enter Kiosk / Presenter Mode');
    expect(cmdHtml).toContain('Mobile QR Join &amp; Placard');
  });

  it('Mandate #1/#6 & Matte Craft: renders 3-layer SVG icons, separated <h1> accessible space, sibling Provenance link, and centralized clearTransientTimers()', () => {
    const iconHtml = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(SigningHandIcon, { size: 18 }),
        createElement(CheckIcon, { size: 16 }),
        createElement(QrCodeIcon, { size: 16 }),
      ),
    );
    expect(iconHtml).toContain('class="l-bg"');
    expect(iconHtml).toContain('class="l-art"');
    expect(iconHtml).toContain('class="l-stroke');
    expect(iconHtml).toContain('pathLength="1"');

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
    expect(navHtml).toContain('Sightline</span><span class="visually-hidden">: </span>');

    const footerHtml = renderToStaticMarkup(
      createElement(ScopeFooter, { attribution: noaa.attribution }),
    );
    expect(footerHtml).toContain('class="scope-provenance-link"');

    vi.useFakeTimers();
    const registry = createTransientTimerRegistry();
    const fired = vi.fn();
    registry.scheduleTimeout('t1', fired, 500);
    registry.scheduleTimeout('t2', fired, 900);
    registry.clearTransientTimers();
    vi.advanceTimersByTime(1500);
    expect(fired).not.toHaveBeenCalled();
  });
});
