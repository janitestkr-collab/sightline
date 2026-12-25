import { Suspense, lazy, useCallback, useEffect, useRef } from 'react';
import { ActionDock } from './components/ActionDock';
import { CaptionKaraokeRail } from './components/CaptionKaraokeRail';
import { GuardrailBanner, ScopeFooter, StatusNoticeBanner } from './components/GuardrailBanner';
import { MinimizeIcon, PauseIcon, PlayIcon, QrCodeIcon } from './components/Icons';
import { SpatialStage } from './components/SpatialStage';
import { SubNavBar } from './components/SubNavBar';
import { TourChapterRail } from './components/TourChapterRail';
import { buildStandaloneHtmlBundleAsync, triggerFileDownload } from './state/engine-bridge';
import { useWorkspaceStore } from './state/workspace-store';

// Mandate #4: Lazy-load all dialogs & drawers out of the critical initial bundle (<220 kB raw)
const PinEditorDrawer = lazy(() =>
  import('./components/PinEditorDrawer').then((m) => ({ default: m.PinEditorDrawer })),
);
const DeafStudyDialog = lazy(() =>
  import('./components/DeafStudyDialog').then((m) => ({ default: m.DeafStudyDialog })),
);
const AutoPinReviewDialog = lazy(() =>
  import('./components/AutoPinReviewDialog').then((m) => ({ default: m.AutoPinReviewDialog })),
);
const ConsentSheet = lazy(() =>
  import('./components/ConsentSheet').then((m) => ({ default: m.ConsentSheet })),
);
const ByokModal = lazy(() =>
  import('./components/ByokModal').then((m) => ({ default: m.ByokModal })),
);
const QrJoinModal = lazy(() =>
  import('./components/QrJoinModal').then((m) => ({ default: m.QrJoinModal })),
);
const CommandPaletteDialog = lazy(() =>
  import('./components/CommandPaletteDialog').then((m) => ({ default: m.CommandPaletteDialog })),
);
const SessionLifecycleModal = lazy(() =>
  import('./components/SessionLifecycleModal').then((m) => ({ default: m.SessionLifecycleModal })),
);

export function App() {
  const store = useWorkspaceStore();
  const chromeRef = useRef<HTMLDivElement | null>(null);

  const isLive =
    store.engineState.phase === 'active' ||
    store.engineState.phase === 'connecting' ||
    store.engineState.phase === 'minting' ||
    store.engineState.phase === 'waiting' ||
    store.engineState.phase === 'admitted';

  const modalOpen = store.activeModal !== 'none' || store.sessionConnecting;

  const handleExportReceiptBundle = useCallback(async () => {
    const slug = store.activeExhibit.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
    const html = await buildStandaloneHtmlBundleAsync({
      exhibit: store.activeExhibit,
      segments: store.activeSegments,
      translatedCaptions:
        store.targetLanguage !== 'en' && store.translatedCaption
          ? { [store.targetLanguage]: store.translatedCaption }
          : {},
      activeLanguage: store.targetLanguage,
    });
    triggerFileDownload(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      `sightline-${slug}-bundle.html`,
    );
    store.announcePolite('Exported standalone Braille-ready HTML bundle from session receipt.');
  }, [
    store.activeExhibit,
    store.activeSegments,
    store.targetLanguage,
    store.translatedCaption,
    store.announcePolite,
  ]);

  // 4-mode accessibility: mark background chrome inert while any modal/drawer is open
  useEffect(() => {
    const el = chromeRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (!el) return;
    el.inert = modalOpen;
  }, [modalOpen]);

  // Load lazy chrome stylesheet on demand when Kiosk presenter mode activates
  useEffect(() => {
    if (store.kioskMode) {
      void import('./styles/dialogs.css');
    }
  }, [store.kioskMode]);

  const activeGlossaryTerms = [
    ...store.activePin.glossaryTerms,
    ...store.activeExhibit.glossary,
  ];

  const isTourPlaying = store.tourSnapshot.status === 'playing';

  return (
    <div
      className="app-shell"
      data-active-modal={store.activeModal}
      data-modal-open={modalOpen ? 'true' : 'false'}
      data-kiosk-mode={store.kioskMode ? 'true' : 'false'}
      data-stage-mode={store.stageMode}
      data-caption-scale={String(store.captionScale)}
    >
      <div ref={chromeRef} className="workspace-chrome">
        <a className="skip-link visually-hidden" href="#sightline-stage">
          Skip to spatial ASL stage
        </a>

        {/* Centralized screen-reader announcements kept mounted across explore & bidirectional modes */}
        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {store.politeAnnouncement}
        </div>
        <div className="visually-hidden" aria-live="assertive" aria-atomic="true">
          {store.assertiveAnnouncement || store.engineState.errorMessage || ''}
        </div>

        {store.kioskMode ? (
          <header
            className="kiosk-exit-bar"
            data-testid="kiosk-exit-bar"
            aria-label="Kiosk presenter controls"
          >
            <div className="kiosk-bar-inner">
              <div className="kiosk-bar-title-group">
                <span className="kiosk-live-pill">Kiosk Mode</span>
                <h1 className="kiosk-exhibit-heading" id="sightline-main-heading" tabIndex={-1}>
                  {store.activeExhibit.title}
                </h1>
              </div>
              <div className="kiosk-bar-actions">
                <button
                  type="button"
                  className="btn-matte-pill"
                  onClick={store.toggleTour}
                >
                  {isTourPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                  <span>{isTourPlaying ? 'Pause Tour' : 'Play Tour'}</span>
                </button>
                <button
                  type="button"
                  className="btn-matte-pill"
                  onClick={store.openQrModal}
                >
                  <QrCodeIcon size={15} />
                  <span>QR Join</span>
                </button>
                <button
                  type="button"
                  className="btn-outline-pill"
                  onClick={store.exitKioskMode}
                >
                  <MinimizeIcon size={15} />
                  <span>Exit Kiosk (Esc)</span>
                </button>
              </div>
            </div>
          </header>
        ) : (
          <SubNavBar
            exhibits={store.exhibits}
            activeExhibitId={store.activeExhibit.id}
            stageMode={store.stageMode}
            captionScale={store.captionScale}
            contrastMode={store.contrastMode}
            targetLanguage={store.targetLanguage}
            byokActive={Boolean(store.byokKey)}
            apiAvailable={store.usageSummary.available && store.usageSummary.signSpeakKeyConfigured}
            sessionPhase={store.engineState.phase}
            sessionOrigin={store.engineState.sessionOrigin}
            guardrailBlocked={store.guardrail.blocked}
            kioskMode={store.kioskMode}
            onSelectExhibit={store.selectExhibit}
            onDeleteCustomExhibit={store.deleteCustomExhibit}
            onRenameCustomExhibit={store.renameCustomExhibit}
            onUploadFile={(file) => void store.importCustomArtifact(file)}
            onImportDeckJson={(file) => void store.importDeckJsonFile(file)}
            onCycleCaptionScale={store.cycleCaptionScale}
            onToggleContrast={store.toggleContrastMode}
            onChangeLanguage={store.setTargetLanguage}
            onOpenByok={() => store.setByokOpen(true)}
            onToggleKioskMode={store.toggleKioskMode}
            onOpenQrJoin={store.openQrModal}
            onOpenCommandPalette={store.openCommandPalette}
            onEnsureLibraryHydrated={() => void store.hydrateIdbFromDisk()}
            onToggleLiveSession={() => {
              if (isLive) void store.endLiveSession();
              else void store.startLiveSession();
            }}
          />
        )}

        <GuardrailBanner
          guardrail={store.guardrail}
          onOpenPinStudio={() => {
            if (!store.kioskMode) store.openPinDrawer('edit');
          }}
        />

        <StatusNoticeBanner
          notice={store.noticeBanner}
          onDismiss={store.dismissNoticeBanner}
          onOpenByok={() => store.setByokOpen(true)}
        />

        <main id="sightline-stage" className="workspace-main">
          <SpatialStage
            exhibit={store.activeExhibit}
            activePin={store.activePin}
            visiblePins={store.visiblePins}
            segments={store.activeSegments}
            stageMode={store.stageMode}
            videoSource={store.videoSource}
            webcamStream={store.webcamStream}
            engineState={store.engineState}
            avatarSubject={store.avatarSubject}
            avatarScale={store.avatarScale}
            slgBacking={store.slgBacking}
            alphaTuner={store.alphaTuner}
            contrastMode={store.contrastMode}
            compareLegacyPip={store.compareLegacyPip}
            avatarPlacementMode={store.avatarPlacementMode}
            dragAnchorEnabled={store.dragAnchorEnabled && !store.kioskMode}
            addPinMode={store.addPinMode && !store.kioskMode}
            kioskMode={store.kioskMode}
            manualSigningActive={store.manualSigningActive}
            activeCaptionText={store.activeCaptionText}
            pdfThumbnails={store.activePdfThumbnails}
            previewPlaybackRate={store.previewPlaybackRate}
            previewMirrored={store.previewMirrored}
            previewLoop={store.previewLoop}
            onSelectPin={store.selectPin}
            onMovePin={(pinId, x, y, commit) => {
              if (!store.kioskMode) store.updatePin(pinId, { x, y }, commit);
            }}
            onCreatePinAt={(x, y) => {
              if (!store.kioskMode) store.createPinAt(x, y);
            }}
            onCancelAddPin={() => store.setAddPinMode(false)}
            onSetManualAnchor={store.setPinManualAnchor}
            onToggleDragAnchor={() => store.setDragAnchorEnabled((v) => !v)}
            onToggleCompareLegacyPip={store.toggleCompareLegacyPip}
            onSetAvatarPlacementMode={store.setAvatarPlacementMode}
            onCycleAvatarScale={store.cycleAvatarScale}
            onCycleAvatarSubject={store.cycleAvatarSubject}
            onToggleSlgBacking={store.toggleSlgBacking}
            onChangeAlphaTunerParam={store.setAlphaTunerParam}
            onApplyAlphaPreset={store.applyAlphaPreset}
            onStopSigning={() => {
              store.stopKaraokeTts();
              void store.endLiveSession();
            }}
            onStartLiveSession={() => void store.startLiveSession()}
            onOpenPinDrawer={() => {
              if (!store.kioskMode) store.openPinDrawer('edit');
            }}
            onOpenPinQa={(pinId) => {
              store.selectPin(pinId);
              if (!store.kioskMode) store.openPinDrawer('qa');
            }}
            onOpenStudyDialog={() => store.setStudyDialogOpen(true)}
            onSelectPdfPage={(page) => void store.selectPdfPage(page)}
            onDropArtifactFile={(file) => {
              if (!store.kioskMode) void store.importCustomArtifact(file);
            }}
            onRequestWebcam={() => void store.requestWebcamSource()}
            onSwitchToSample={store.chooseZeroBiometricSample}
            onStartManualSigning={() => void store.startManualSigning()}
            onStopManualSigning={() => void store.stopManualSigning()}
            onTriggerGaze={() => void store.triggerGazeRefinement()}
            onCancelGaze={store.cancelGazeRefinement}
            onAcceptGaze={store.acceptGazeAnnotation}
            onRevertGaze={store.revertGazeAnnotation}
            onPinAnnotation={store.pinCurrentAnnotation}
            onSubmitFeedback={store.submitSegmentFeedback}
            onPlayKaraoke={() => void store.playKaraokeTts()}
            onStopKaraoke={store.stopKaraokeTts}
            onExitBidirectional={() => store.setStageMode('explore')}
          />

          {/* Ultra-slim 44px Guided Spatial ASL Tour Rail tucked beneath Stage in Explore mode */}
          {store.stageMode !== 'bidirectional' ? (
            <TourChapterRail
              exhibit={store.activeExhibit}
              activePin={store.activePin}
              tourSnapshot={store.tourSnapshot}
              guardrailBlocked={store.guardrail.blocked}
              subscribeTourProgress={store.subscribeTourProgress}
              onToggleTour={store.toggleTour}
              onPrevStep={store.prevTourStep}
              onNextStep={store.nextTourStep}
              onJumpToStep={store.jumpToTourStep}
              onHoverFocusPause={store.setTourHoverFocusPaused}
            />
          ) : null}

          {/* PRUNE-1: Omit duplicate CaptionKaraokeRail in bidirectional mode */}
          {store.stageMode !== 'bidirectional' ? (
            <CaptionKaraokeRail
              segments={store.activeSegments}
              translatedCaption={store.translatedCaption}
              translationOrigin={store.translationOrigin}
              targetLanguage={store.targetLanguage}
              engineState={store.engineState}
              apiAvailable={store.usageSummary.available && store.usageSummary.signSpeakKeyConfigured}
              exhibit={store.activeExhibit}
              glossaryTerms={store.kioskMode ? [] : activeGlossaryTerms}
              activeGlossaryTerm={store.activeGlossaryTerm}
              guardrailBlocked={store.guardrail.blocked}
              onSignGlossaryTerm={(term, opts) => void store.signGlossaryTerm(term, opts)}
              onSubmitFeedback={store.submitSegmentFeedback}
              onOpenByok={() => store.setByokOpen(true)}
            />
          ) : null}

          {!store.kioskMode ? (
            <ActionDock
              exhibit={store.activeExhibit}
              segments={store.activeSegments}
              translatedCaption={store.translatedCaption}
              targetLanguage={store.targetLanguage}
              stageMode={store.stageMode}
              replyTrayOpen={store.replyTrayOpen}
              hearingReplyDraft={store.hearingReplyDraft}
              micActive={store.micActive}
              byokKey={store.byokKey}
              guardrailBlocked={store.guardrail.blocked}
              publishingCloud={store.publishingCloud}
              lastShareUrl={store.lastShareUrl}
              onAskInAsl={() => {
                if (store.stageMode === 'bidirectional') {
                  store.setStageMode('explore');
                } else {
                  void store.openAskInAsl('sample');
                }
              }}
              onToggleReplyTray={() => store.setReplyTrayOpen((v) => !v)}
              onToggleMic={() => void store.toggleHearingMic()}
              onChangeReplyDraft={store.setHearingReplyDraft}
              onSubmitHearingReply={(text, opts) => void store.submitHearingReply(text, opts)}
              onShareCloudLink={store.publishActiveDeckToCloud}
              onOpenQrJoin={store.openQrModal}
              onExportDeckJson={() => void store.exportActiveDeckJson()}
              onAnnounce={store.announcePolite}
            />
          ) : null}
        </main>

        {!store.kioskMode ? (
          <ScopeFooter attribution={store.activeExhibit.attribution} />
        ) : null}
      </div>

      {/* Single-Open Mutually Exclusive Top-Layer Dialog Slot (data-active-modal) */}
      {store.pinDrawerOpen ? (
        <Suspense fallback={null}>
          <PinEditorDrawer
            open={store.pinDrawerOpen}
            initialTab={store.pinDrawerTab}
            exhibit={store.activeExhibit}
            activePin={store.activePin}
            activePinThreads={store.activePinThreads}
            pdfThumbnails={store.activePdfThumbnails}
            activeGlossaryHint={store.activeGlossaryHint}
            guardrailBlocked={store.guardrail.blocked}
            publishingCloud={store.publishingCloud}
            lastShareUrl={store.lastShareUrl}
            canUndo={store.canUndo}
            canRedo={store.canRedo}
            onClose={() => store.setPinDrawerOpen(false)}
            onSelectPin={store.selectPin}
            onStartAddPin={() => store.setAddPinMode(true)}
            onUpdatePin={store.updatePin}
            onDeletePin={store.deletePin}
            onDeleteCustomExhibit={store.deleteCustomExhibit}
            onRenameCustomExhibit={store.renameCustomExhibit}
            onResetAnchor={() => store.setPinManualAnchor(null, true)}
            onAddGlossaryTerm={store.addGlossaryTerm}
            onRemoveGlossaryTerm={store.removeGlossaryTerm}
            onSignGlossaryTerm={(term) => void store.signGlossaryTerm(term, { startSessionIfIdle: true })}
            onAddThreadMessage={store.addPinThreadMessage}
            onSignThreadMessage={(msg) => void store.signThreadMessage(msg)}
            onShareCloudLink={store.publishActiveDeckToCloud}
            onOpenQrJoin={store.openQrModal}
            onExportDeckJson={() => void store.exportActiveDeckJson()}
            onImportDeckJson={(file) => void store.importDeckJsonFile(file)}
            onReextractAutoPins={() => void store.reextractAutoPins()}
            onUndo={store.undo}
            onRedo={store.redo}
            onResetExhibit={store.resetActiveExhibit}
            onSelectPdfPage={(page) => void store.selectPdfPage(page)}
            onOpenBidirectional={() => void store.openAskInAsl('sample')}
          />
        </Suspense>
      ) : null}

      {store.studyDialogOpen ? (
        <Suspense fallback={null}>
          <DeafStudyDialog
            open={store.studyDialogOpen}
            exhibit={store.activeExhibit}
            guardrailBlocked={store.guardrail.blocked}
            previewPlaybackRate={store.previewPlaybackRate}
            previewMirrored={store.previewMirrored}
            previewLoop={store.previewLoop}
            studyProgress={store.studyProgress}
            onRecordQuizResult={store.recordQuizPinResult}
            onSetFlashcardMastered={store.setFlashcardMastered}
            onResetProgress={store.resetStudyProgress}
            onChangePlaybackRate={store.setPreviewPlaybackRate}
            onToggleMirror={() => store.setPreviewMirrored((v) => !v)}
            onToggleLoop={() => store.setPreviewLoop((v) => !v)}
            onSelectPin={store.selectPin}
            onSignText={(text) => void store.signGlossaryTerm(text, { startSessionIfIdle: true })}
            onClose={() => store.setStudyDialogOpen(false)}
          />
        </Suspense>
      ) : null}

      {store.pendingAutoPinReview ? (
        <Suspense fallback={null}>
          <AutoPinReviewDialog
            review={store.pendingAutoPinReview}
            onApply={store.applyAutoPinReview}
            onDismiss={store.dismissAutoPinReview}
          />
        </Suspense>
      ) : null}

      {store.consentOpen ? (
        <Suspense fallback={null}>
          <ConsentSheet
            open={store.consentOpen}
            onClose={() => store.setConsentOpen(false)}
            onConfirmBiometric={store.confirmBiometricConsent}
            onUsePublicDomainSample={store.chooseZeroBiometricSample}
          />
        </Suspense>
      ) : null}

      {store.byokOpen ? (
        <Suspense fallback={null}>
          <ByokModal
            open={store.byokOpen}
            byokKey={store.byokKey}
            usageSummary={store.usageSummary}
            onClose={() => store.setByokOpen(false)}
            onSaveKey={store.saveByokKey}
            onRefreshUsage={() => void store.refreshUsageSummary()}
          />
        </Suspense>
      ) : null}

      {store.qrModalOpen ? (
        <Suspense fallback={null}>
          <QrJoinModal
            open={store.qrModalOpen}
            exhibit={store.activeExhibit}
            shareUrl={store.lastShareUrl}
            publishingCloud={store.publishingCloud}
            guardrailBlocked={store.guardrail.blocked}
            onPublishCloudLink={store.publishActiveDeckToCloud}
            onAnnounce={store.announcePolite}
            onClose={() => store.closeModal('qr')}
          />
        </Suspense>
      ) : null}

      {store.commandPaletteOpen ? (
        <Suspense fallback={null}>
          <CommandPaletteDialog
            open={store.commandPaletteOpen}
            exhibits={store.exhibits}
            activeExhibit={store.activeExhibit}
            activePinId={store.activePin.id}
            kioskMode={store.kioskMode}
            compareLegacyPip={store.compareLegacyPip}
            contrastMode={store.contrastMode}
            guardrailBlocked={store.guardrail.blocked}
            onSelectExhibit={store.selectExhibit}
            onSelectPin={store.selectPin}
            onSignGlossaryTerm={(term) =>
              void store.signGlossaryTerm(term, { startSessionIfIdle: true })
            }
            onOpenStudy={() => store.setStudyDialogOpen(true)}
            onOpenPinStudio={(tab) => store.openPinDrawer(tab)}
            onOpenBidirectional={() => void store.openAskInAsl('sample')}
            onToggleCompareLegacyPip={store.toggleCompareLegacyPip}
            onToggleKioskMode={store.toggleKioskMode}
            onOpenQrJoin={store.openQrModal}
            onToggleContrast={store.toggleContrastMode}
            onCycleCaptionScale={store.cycleCaptionScale}
            onOpenByok={() => store.setByokOpen(true)}
            onExportDeckJson={() => void store.exportActiveDeckJson()}
            onClose={() => store.closeModal('command')}
          />
        </Suspense>
      ) : null}

      {store.sessionConnecting || store.receiptModalOpen ? (
        <Suspense fallback={null}>
          <SessionLifecycleModal
            connecting={store.sessionConnecting}
            phase={store.engineState.phase}
            queuePosition={store.engineState.queuePosition}
            exhibitTitle={store.activeExhibit.title}
            receiptOpen={store.receiptModalOpen}
            receipt={store.sessionReceipt}
            onCancelConnecting={() => void store.cancelConnectingSession()}
            onCloseReceipt={() => store.closeModal('receipt')}
            onExportBundle={() => void handleExportReceiptBundle()}
            onRestartSession={() => {
              store.closeModal('receipt');
              void store.startLiveSession();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

export default App;
