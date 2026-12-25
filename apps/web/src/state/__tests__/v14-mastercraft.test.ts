import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BidirectionalStagePane } from '../../components/BidirectionalStagePane';
import { ConsentSheet } from '../../components/ConsentSheet';
import { DeafStudyDialog } from '../../components/DeafStudyDialog';
import { QrJoinModal, buildLocalQrMatrix } from '../../components/QrJoinModal';
import { SessionLifecycleModal } from '../../components/SessionLifecycleModal';
import { SpatialStage } from '../../components/SpatialStage';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { computePreviewSourceCrop } from '../preview-matte';
import type { EngineSessionSnapshot } from '../types';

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

describe('Sightline v1.4 UI Mastercraft, Asset Mounting, Lifecycle & Mobile Portrait PiP', () => {
  it('Mandate #1: QrJoinModal enforces ISO/IEC 18004 4-module quiet zone (quiet = 4)', () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const url = 'https://sightline.example/?deck=deck_abc123456789';
    const matrix = buildLocalQrMatrix(url);
    const expectedViewDim = matrix.size + 8; // quiet = 4 on both sides

    const qrHtml = renderToStaticMarkup(
      createElement(QrJoinModal, {
        open: true,
        exhibit: { ...jwst, cloudDeckId: 'deck_abc123456789' },
        shareUrl: url,
        publishingCloud: false,
        guardrailBlocked: false,
        onAnnounce: () => {},
        onClose: () => {},
      }),
    );

    expect(qrHtml).toContain(`viewBox="0 0 ${expectedViewDim} ${expectedViewDim}"`);
  });

  it('Mandate #2: mounts all 4 bespoke borderless @2x WebP plates with width/height/decoding="async"', () => {
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;

    // 1. /plates/consent-emblem.webp in ConsentSheet & BidirectionalStagePane
    const consentHtml = renderToStaticMarkup(
      createElement(ConsentSheet, {
        open: true,
        onClose: () => {},
        onConfirmBiometric: () => {},
        onUsePublicDomainSample: () => {},
      }),
    );
    expect(consentHtml).toContain('/plates/consent-emblem.webp');
    expect(consentHtml).toContain('width="108"');
    expect(consentHtml).toContain('height="108"');
    expect(consentHtml).toContain('decoding="async"');

    const biHtml = renderToStaticMarkup(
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
    expect(biHtml).toContain('/plates/consent-emblem.webp');
    expect(biHtml).not.toContain('avatar-live-first-emblem');

    // 2. /plates/empty-upload-emblem.webp in JWST/DNA Live-Avatar-first card
    const stageHtml = renderToStaticMarkup(
      createElement(SpatialStage, {
        exhibit: jwst,
        activePin: jwst.pins[0]!,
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
        activeCaptionText: jwst.pins[0]!.signingScript,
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
    expect(stageHtml).toContain('/plates/empty-upload-emblem.webp');
    expect(stageHtml).toContain('width="112"');
    expect(stageHtml).toContain('height="112"');
    expect(stageHtml).toContain('decoding="async"');

    // 3. /plates/study-mastery-emblem.webp in DeafStudyDialog mastery celebration
    const studyHtml = renderToStaticMarkup(
      createElement(DeafStudyDialog, {
        open: true,
        exhibit: jwst,
        previewPlaybackRate: 1,
        previewMirrored: false,
        previewLoop: true,
        studyProgress: {
          exhibitId: jwst.id,
          masteredPinIds: jwst.pins.map((p) => p.id),
          masteredCardIds: [],
          quizAttempts: 4,
          quizCorrect: 4,
          bestStreak: 4,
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
    expect(studyHtml).toContain('/plates/study-mastery-emblem.webp');
    expect(studyHtml).not.toContain('study-celebration-halo');
  });

  it('Mandate #3: SessionLifecycleModal renders 2-step connecting overlay with Cancel & 2x2 tabular-nums post-session receipt', () => {
    const connectingHtml = renderToStaticMarkup(
      createElement(SessionLifecycleModal, {
        connecting: true,
        phase: 'connecting',
        queuePosition: null,
        exhibitTitle: 'Atmospheric Lightning Physics',
        receiptOpen: false,
        receipt: null,
        onCancelConnecting: () => {},
        onCloseReceipt: () => {},
        onExportBundle: () => {},
        onRestartSession: () => {},
      }),
    );
    expect(connectingHtml).toContain('data-testid="session-connecting-modal"');
    expect(connectingHtml).toContain('/plates/session-receipt-emblem.webp');
    expect(connectingHtml).toContain('Lease &amp; WebGL2 Shader Ready');
    expect(connectingHtml).toContain('Sign-Speak WebRTC Connected');
    expect(connectingHtml).toContain('Cancel');

    const receiptHtml = renderToStaticMarkup(
      createElement(SessionLifecycleModal, {
        connecting: false,
        phase: 'idle',
        queuePosition: null,
        exhibitTitle: 'Atmospheric Lightning Physics',
        receiptOpen: true,
        receipt: {
          exhibitTitle: 'Atmospheric Lightning Physics',
          durationSec: 65,
          pinsVisited: 3,
          segmentsCaptured: 4,
          gazeRefinements: 2,
          creditsUsedLabel: '0.18 / 64 cr',
          origin: 'live_api',
          endedAtIso: new Date().toISOString(),
        },
        onCancelConnecting: () => {},
        onCloseReceipt: () => {},
        onExportBundle: () => {},
        onRestartSession: () => {},
      }),
    );
    expect(receiptHtml).toContain('data-testid="session-receipt-modal"');
    expect(receiptHtml).toContain('/plates/session-receipt-emblem.webp');
    expect(receiptHtml).toContain('1:05');
    expect(receiptHtml).toContain('0.18 / 64 cr');
    expect(receiptHtml).toContain('Export Bundle');
    expect(receiptHtml).toContain('Restart Session');
    expect(receiptHtml).toContain('tabular-nums');
  });

  it('Mandate #4 & #6: portrait 3:4 preview crop frames upper torso cleanly and BUILTIN_EXHIBITS have zero legacy .jpg refs', () => {
    const portraitCrop = computePreviewSourceCrop(1280, 720, 240, 320, 'noaa');
    expect(portraitCrop.dh).toBeGreaterThanOrEqual(240);
    expect(portraitCrop.dw).toBeLessThanOrEqual(240);

    for (const ex of BUILTIN_EXHIBITS) {
      expect(ex.plateImage.endsWith('.webp')).toBe(true);
      expect(JSON.stringify(ex)).not.toContain('.jpg');
    }
  });
});
