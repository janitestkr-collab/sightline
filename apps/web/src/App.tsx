import { ActionDock } from './components/ActionDock';
import { ByokModal } from './components/ByokModal';
import { CaptionKaraokeRail } from './components/CaptionKaraokeRail';
import { ConsentSheet } from './components/ConsentSheet';
import { GuardrailBanner, ScopeFooter } from './components/GuardrailBanner';
import { PinEditorDrawer } from './components/PinEditorDrawer';
import { SpatialStage } from './components/SpatialStage';
import { SubNavBar } from './components/SubNavBar';
import { TourChapterRail } from './components/TourChapterRail';
import { useWorkspaceStore } from './state/workspace-store';

export function App() {
  const store = useWorkspaceStore();

  const isLive =
    store.engineState.phase === 'active' ||
    store.engineState.phase === 'connecting' ||
    store.engineState.phase === 'minting' ||
    store.engineState.phase === 'waiting' ||
    store.engineState.phase === 'admitted';

  const activeGlossaryTerms = [
    ...store.activePin.glossaryTerms,
    ...store.activeExhibit.glossary,
  ];

  return (
    <div className="app-shell">
      <a className="skip-link visually-hidden" href="#sightline-stage">
        Skip to spatial ASL stage
      </a>

      {/* Centralized screen-reader announcements kept mounted across explore & bidirectional modes (PRUNE-1) */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {store.politeAnnouncement}
      </div>
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true">
        {store.assertiveAnnouncement || store.engineState.errorMessage || ''}
      </div>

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
        onSelectExhibit={store.selectExhibit}
        onUploadFile={(file) => void store.importCustomArtifact(file)}
        onImportDeckJson={(file) => void store.importDeckJsonFile(file)}
        onCycleCaptionScale={store.cycleCaptionScale}
        onToggleContrast={store.toggleContrastMode}
        onChangeLanguage={store.setTargetLanguage}
        onOpenByok={() => store.setByokOpen(true)}
        onToggleLiveSession={() => {
          if (isLive) void store.endLiveSession();
          else void store.startLiveSession();
        }}
      />

      <GuardrailBanner
        guardrail={store.guardrail}
        onOpenPinStudio={() => store.setPinDrawerOpen(true)}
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
          contrastMode={store.contrastMode}
          compareLegacyPip={store.compareLegacyPip}
          avatarPlacementMode={store.avatarPlacementMode}
          dragAnchorEnabled={store.dragAnchorEnabled}
          addPinMode={store.addPinMode}
          manualSigningActive={store.manualSigningActive}
          activeCaptionText={store.activeCaptionText}
          onSelectPin={store.selectPin}
          onMovePin={(pinId, x, y, commit) => store.updatePin(pinId, { x, y }, commit)}
          onCreatePinAt={store.createPinAt}
          onCancelAddPin={() => store.setAddPinMode(false)}
          onSetManualAnchor={store.setPinManualAnchor}
          onToggleDragAnchor={() => store.setDragAnchorEnabled((v) => !v)}
          onToggleCompareLegacyPip={store.toggleCompareLegacyPip}
          onSetAvatarPlacementMode={store.setAvatarPlacementMode}
          onCycleAvatarScale={store.cycleAvatarScale}
          onCycleAvatarSubject={store.cycleAvatarSubject}
          onToggleSlgBacking={store.toggleSlgBacking}
          onStopSigning={() => {
            store.stopKaraokeTts();
            void store.endLiveSession();
          }}
          onOpenPinDrawer={() => store.setPinDrawerOpen(true)}
          onSelectPdfPage={(page) => void store.selectPdfPage(page)}
          onDropArtifactFile={(file) => void store.importCustomArtifact(file)}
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
            glossaryTerms={activeGlossaryTerms}
            activeGlossaryTerm={store.activeGlossaryTerm}
            guardrailBlocked={store.guardrail.blocked}
            onSignGlossaryTerm={(term) => void store.signGlossaryTerm(term)}
            onSubmitFeedback={store.submitSegmentFeedback}
            onOpenByok={() => store.setByokOpen(true)}
          />
        ) : null}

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
          onExportDeckJson={store.exportActiveDeckJson}
          onAnnounce={store.announcePolite}
        />
      </main>

      <ScopeFooter attribution={store.activeExhibit.attribution} />

      <PinEditorDrawer
        open={store.pinDrawerOpen}
        exhibit={store.activeExhibit}
        activePin={store.activePin}
        activePinThreads={store.activePinThreads}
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
        onResetAnchor={() => store.setPinManualAnchor(null, true)}
        onAddGlossaryTerm={store.addGlossaryTerm}
        onRemoveGlossaryTerm={store.removeGlossaryTerm}
        onSignGlossaryTerm={(term) => void store.signGlossaryTerm(term)}
        onAddThreadMessage={store.addPinThreadMessage}
        onSignThreadMessage={(msg) => void store.signThreadMessage(msg)}
        onShareCloudLink={store.publishActiveDeckToCloud}
        onExportDeckJson={store.exportActiveDeckJson}
        onImportDeckJson={(file) => void store.importDeckJsonFile(file)}
        onReextractAutoPins={() => void store.reextractAutoPins()}
        onUndo={store.undo}
        onRedo={store.redo}
        onResetExhibit={store.resetActiveExhibit}
        onSelectPdfPage={(page) => void store.selectPdfPage(page)}
        onOpenBidirectional={() => void store.openAskInAsl('sample')}
      />

      <ConsentSheet
        open={store.consentOpen}
        onClose={() => store.setConsentOpen(false)}
        onConfirmBiometric={store.confirmBiometricConsent}
        onUsePublicDomainSample={store.chooseZeroBiometricSample}
      />

      <ByokModal
        open={store.byokOpen}
        byokKey={store.byokKey}
        usageSummary={store.usageSummary}
        onClose={() => store.setByokOpen(false)}
        onSaveKey={store.saveByokKey}
        onRefreshUsage={() => void store.refreshUsageSummary()}
      />
    </div>
  );
}

export default App;
