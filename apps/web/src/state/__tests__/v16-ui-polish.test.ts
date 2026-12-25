import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BidirectionalStagePane } from '../../components/BidirectionalStagePane';
import { ExhibitLibraryPopover } from '../../components/ExhibitLibraryPopover';
import { GlossStepperCard } from '../../components/GlossStepperCard';
import {
  computeDesktopShoulderClient,
  computeSpatialAvatarRect,
} from '../../components/stage-layout-helpers';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { solveSafeQuadrant } from '../engine-bridge';
import type { EngineSessionSnapshot, ExhibitAsset } from '../types';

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

describe('Sightline v1.6 Layout Containment, Forced-Colors, Bidirectional Poster & Hygiene', () => {
  it('Mandate #2: keeps JWST & DNA GlossStepperCard contained inside stage across all 4 pins at 1440x900 & 1280x680', () => {
    const viewports = [
      { width: 1304, height: 554 }, // 1440x900 .stage-viewport
      { width: 1224, height: 381 }, // 1280x680 .stage-viewport
    ];
    const cardW = 276;
    const cardH = 228;
    const pad = 12;

    for (const id of ['jwst-optics', 'dna-replication'] as const) {
      const ex = BUILTIN_EXHIBITS.find((e) => e.id === id)!;
      for (const vp of viewports) {
        const fakeBox = {
          left: 0,
          top: 0,
          right: vp.width,
          bottom: vp.height,
          width: vp.width,
          height: vp.height,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
        for (const pin of ex.pins) {
          const quadrant = solveSafeQuadrant({
            pinX: pin.x,
            pinY: pin.y,
            avatarScale: 1,
            stageWidthPx: vp.width,
            stageHeightPx: vp.height,
          });
          const rect = computeSpatialAvatarRect({
            quadrant,
            stageDims: vp,
            hasManualAnchor: false,
            isLiveFirstCard: true,
          });
          const cardTop = rect.y + Math.max(pad, (rect.height - cardH) / 2);
          const cardBottom = cardTop + cardH;
          const cardLeft = rect.x + rect.width - pad - cardW;
          expect(cardTop).toBeGreaterThanOrEqual(8);
          expect(cardBottom).toBeLessThanOrEqual(vp.height - 8);
          expect(cardBottom - 10).toBeLessThanOrEqual(vp.height - 12);

          const shoulder = computeDesktopShoulderClient({
            box: fakeBox,
            isLiveFirstCard: true,
            liveCardEl: { offsetWidth: cardW, offsetHeight: cardH } as HTMLDivElement,
            quadrant,
            spatialRect: rect,
            transparentSigner: false,
          });
          expect(Math.abs(shoulder.x - cardLeft)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('Mandate #2: mobile GlossStepperCard renders only centered emblem + compact 1/3 badge inside PiP (no gloss-stepper-cue)', () => {
    const dna = BUILTIN_EXHIBITS.find((e) => e.id === 'dna-replication')!;
    const mobileHtml = renderToStaticMarkup(
      createElement(GlossStepperCard, {
        exhibit: dna,
        activePin: dna.pins[1]!,
        dockedBelowStage: true,
        previewPlaybackRate: 1,
        resetSignal: 0,
        onStartLiveSession: () => {},
      }),
    );

    expect(mobileHtml).toContain('/plates/empty-upload-emblem.webp');
    expect(mobileHtml).toContain('width="48"');
    expect(mobileHtml).toContain('height="48"');
    expect(mobileHtml).toContain('gloss-mobile-badge');
    expect(mobileHtml).toContain('1/3');
    expect(mobileHtml).not.toContain('gloss-stepper-cue');
    expect(mobileHtml).not.toContain('avatar-live-first-title');
    expect(mobileHtml).not.toContain('avatar-live-first-sub');
  });

  it('Mandate #4: BidirectionalStagePane mounts samplePoster on sample mode and removes redundant Back to Stage button', () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const html = renderToStaticMarkup(
      createElement(BidirectionalStagePane, {
        exhibit: noaa,
        activePin: noaa.pins[1]!,
        segments: [],
        videoSource: 'sample',
        webcamStream: null,
        engineState: IDLE_ENGINE,
        manualSigningActive: false,
        activeCaptionText: noaa.pins[1]!.signingScript,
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

    expect(html).toContain(`poster="${noaa.samplePoster}"`);
    expect(html).not.toContain('Back to Stage');
    expect(html).toContain('Pin Studio');
    expect(html).toContain('Pin Annotation');

    const appCss = fs.readFileSync(path.join(WEB_ROOT, 'src/styles/app.css'), 'utf8');
    expect(appCss).toMatch(/@media\s*\(forced-colors:\s*active\)[\s\S]*\.exhibit-spotlight-veil\s*\{\s*fill-opacity:\s*0;\s*\}/);
  });

  it('Mandate #7: singularizes 1 pin in ExhibitLibraryPopover, guards instanceof Element in workspace-store, and keeps ExploreStagePane < 500 lines', () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const singlePinCustom: ExhibitAsset = {
      ...noaa,
      id: 'custom_single',
      shortLabel: 'Single Pin Deck',
      title: 'Single Pin Custom Exhibit',
      sourceKind: 'custom',
      pins: [noaa.pins[0]!],
    };

    const libHtml = renderToStaticMarkup(
      createElement(ExhibitLibraryPopover, {
        open: true,
        exhibits: [noaa, singlePinCustom],
        activeExhibitId: noaa.id,
        triggerRef: { current: null },
        onSelectExhibit: () => {},
        onImportDeckClick: () => {},
        onClose: () => {},
      }),
    );

    expect(libHtml).toContain('1 pin');
    expect(libHtml).not.toContain('1 pins');
    expect(libHtml).toContain('6 pins');

    const storeSrc = fs.readFileSync(path.join(WEB_ROOT, 'src/state/workspace-store.ts'), 'utf8');
    expect(storeSrc).toContain('targetEl instanceof Element && targetEl.closest(');

    const exploreLines = fs
      .readFileSync(path.join(WEB_ROOT, 'src/components/ExploreStagePane.tsx'), 'utf8')
      .split(/\r?\n/).length;
    expect(exploreLines).toBeLessThan(500);
  });
});
