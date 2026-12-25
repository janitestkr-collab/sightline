import { useCallback, useEffect, useRef } from 'react';
import { useExhibitSlice } from './exhibit-slice';
import { useKioskSlice } from './kiosk-slice';
import { useModalSlice } from './modal-slice';
import {
  computeRealtimeModalities,
  enableHearingMicWithUpgrade,
  mergeEngineStatePatch,
  needsAsrSessionUpgrade,
  useSessionSlice,
  type EnableHearingMicDeps,
} from './session-slice';
import { useStudySlice } from './study-slice';
import { useTourSlice } from './tour-slice';
import { ALPHA_MATTE_PRESETS, useUiSlice } from './ui-slice';
import type { SpatialPin } from './types';

export {
  ALPHA_MATTE_PRESETS,
  computeRealtimeModalities,
  enableHearingMicWithUpgrade,
  mergeEngineStatePatch,
  needsAsrSessionUpgrade,
  type EnableHearingMicDeps,
};

/**
 * Composed Sightline Workspace Store (<220 lines):
 * wires modular <800-line slices (ui-slice, modal-slice, exhibit-slice,
 * session-slice, tour-slice, study-slice, kiosk-slice) with zero monolithic bloat.
 */
export function useWorkspaceStore() {
  const ui = useUiSlice();
  const modal = useModalSlice();

  const stopTourRef = useRef<() => void>(() => {});
  const resetSessionOnSwitchRef = useRef<() => void>(() => {});
  const pinSelectedLiveRef = useRef<(pin: SpatialPin) => void>(() => {});

  const exhibit = useExhibitSlice({
    pendingAutoPinReview: modal.pendingAutoPinReview,
    openAutoPinReview: modal.openAutoPinReview,
    setPinDrawerOpen: modal.setPinDrawerOpen,
    setAddPinMode: ui.setAddPinMode,
    clearTransientTimers: modal.clearTransientTimers,
    showNoticeBanner: ui.showNoticeBanner,
    setAssertiveAnnouncement: ui.setAssertiveAnnouncement,
    setPoliteAnnouncement: ui.setPoliteAnnouncement,
    onStopTourRef: stopTourRef,
    onSelectExhibitResetSessionRef: resetSessionOnSwitchRef,
    onPinSelectedLiveRef: pinSelectedLiveRef,
  });

  const study = useStudySlice(exhibit.activeExhibit.id, modal.studyDialogOpen);

  const session = useSessionSlice({
    activeExhibit: exhibit.activeExhibit,
    activePin: exhibit.activePin,
    guardrail: exhibit.guardrail,
    guardrailBlockedRef: exhibit.guardrailBlockedRef,
    activeGlossaryHint: exhibit.activeGlossaryHint,
    avatarSubject: ui.avatarSubject,
    slgBacking: ui.slgBacking,
    contrastMode: ui.contrastMode,
    targetLanguage: ui.targetLanguage,
    setExhibits: exhibit.setExhibits,
    commitExhibitMutation: exhibit.commitExhibitMutation,
    updatePin: exhibit.updatePin,
    setConsentOpen: modal.setConsentOpen,
    openSessionReceipt: modal.openSessionReceipt,
    setHearingReplyDraft: ui.setHearingReplyDraft,
    setReplyTrayOpen: ui.setReplyTrayOpen,
    setAssertiveAnnouncement: ui.setAssertiveAnnouncement,
    setPoliteAnnouncement: ui.setPoliteAnnouncement,
  });

  resetSessionOnSwitchRef.current = session.resetOnExhibitSwitch;
  pinSelectedLiveRef.current = session.handlePinSelectedLive;

  const tour = useTourSlice({
    exhibitsRef: exhibit.exhibitsRef,
    activeExhibitIdRef: exhibit.activeExhibitIdRef,
    activeExhibit: exhibit.activeExhibit,
    activePin: exhibit.activePin,
    guardrail: exhibit.guardrail,
    enginePhaseRef: session.enginePhaseRef,
    selectPin: exhibit.selectPin,
    selectPdfPage: exhibit.selectPdfPage,
    setPoliteAnnouncement: ui.setPoliteAnnouncement,
    setAssertiveAnnouncement: ui.setAssertiveAnnouncement,
  });

  stopTourRef.current = tour.stopTour;

  const closeAllModals = useCallback(() => {
    modal.closeModal();
  }, [modal.closeModal]);

  const kiosk = useKioskSlice({
    activeModal: modal.activeModal,
    guardrailBlocked: exhibit.guardrail.blocked,
    tourSnapshot: tour.tourSnapshot,
    onStartTourLoop: tour.startKioskTourLoop,
    onStopTour: tour.stopTour,
    onCloseModals: closeAllModals,
    onAnnounce: ui.setPoliteAnnouncement,
  });

  // Global keyboard shortcuts: Ctrl/Cmd+K, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, P (Guided Tour), ArrowLeft/Right
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (modal.activeModal === 'command') {
          modal.closeModal('command');
        } else {
          modal.openCommandPalette();
        }
        return;
      }

      const targetEl = e.target;
      const htmlTarget = targetEl instanceof HTMLElement ? targetEl : null;
      const tag = htmlTarget?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        htmlTarget?.isContentEditable
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) exhibit.redo();
        else exhibit.undo();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (modal.activeModal !== 'none') return;
      if (targetEl instanceof Element && targetEl.closest('[role="tablist"], [role="menu"], dialog[open]')) return;

      if (e.key.toLowerCase() === 'p' && session.stageModeRef.current === 'explore') {
        e.preventDefault();
        if (exhibit.guardrailBlockedRef.current) return;
        tour.tourControllerRef.current?.toggle();
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        exhibit.cyclePin(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        exhibit.cyclePin(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    exhibit.undo,
    exhibit.redo,
    exhibit.cyclePin,
    exhibit.guardrailBlockedRef,
    modal.activeModal,
    modal.openCommandPalette,
    modal.closeModal,
    session.stageModeRef,
    tour.tourControllerRef,
  ]);

  return {
    exhibits: exhibit.exhibits,
    activeExhibit: exhibit.activeExhibit,
    activePin: exhibit.activePin,
    visiblePins: exhibit.visiblePins,
    activePinThreads: exhibit.activePinThreads,
    activeSegments: session.activeSegments,
    activeCaptionText: session.activeCaptionText,
    translatedCaption: session.translatedCaption,
    translationOrigin: session.translationOrigin,
    activeGlossaryHint: exhibit.activeGlossaryHint,
    activeGlossaryTerm: session.activeGlossaryTerm,
    tourSnapshot: tour.tourSnapshot,
    compareLegacyPip: ui.compareLegacyPip,
    avatarPlacementMode: ui.avatarPlacementMode,
    publishingCloud: exhibit.publishingCloud,
    lastShareUrl: exhibit.lastShareUrl,
    guardrail: exhibit.guardrail,
    usageSummary: session.usageSummary,
    engineState: session.engineState,
    sessionConnecting: session.sessionConnecting,
    captionScale: ui.captionScale,
    contrastMode: ui.contrastMode,
    targetLanguage: ui.targetLanguage,
    stageMode: session.stageMode,
    videoSource: session.videoSource,
    avatarSubject: ui.avatarSubject,
    avatarScale: ui.avatarScale,
    slgBacking: ui.slgBacking,
    alphaTuner: ui.alphaTuner,
    dragAnchorEnabled: ui.dragAnchorEnabled,
    addPinMode: ui.addPinMode,
    manualSigningActive: session.manualSigningActive,
    micActive: session.micActive,
    activeModal: modal.activeModal,
    pinDrawerOpen: modal.pinDrawerOpen,
    pinDrawerTab: modal.pinDrawerTab,
    studyDialogOpen: modal.studyDialogOpen,
    qrModalOpen: modal.qrModalOpen,
    commandPaletteOpen: modal.commandPaletteOpen,
    receiptModalOpen: modal.receiptModalOpen,
    sessionReceipt: modal.sessionReceipt,
    pendingAutoPinReview: modal.pendingAutoPinReview,
    activePdfThumbnails: exhibit.activePdfThumbnails,
    previewPlaybackRate: study.previewPlaybackRate,
    previewMirrored: study.previewMirrored,
    previewLoop: study.previewLoop,
    studyProgress: study.studyProgress,
    kioskMode: kiosk.kioskMode,
    noticeBanner: ui.noticeBanner,
    consentOpen: modal.consentOpen,
    biometricConsented: session.biometricConsented,
    byokOpen: modal.byokOpen,
    byokKey: session.byokKey,
    replyTrayOpen: ui.replyTrayOpen,
    hearingReplyDraft: ui.hearingReplyDraft,
    webcamStream: session.webcamStream,
    canUndo: exhibit.canUndo,
    canRedo: exhibit.canRedo,
    assertiveAnnouncement: ui.assertiveAnnouncement,
    politeAnnouncement: ui.politeAnnouncement,

    setTargetLanguage: ui.setTargetLanguage,
    setStageMode: session.setStageMode,
    setAvatarPlacementMode: ui.setAvatarPlacementMode,
    setDragAnchorEnabled: ui.setDragAnchorEnabled,
    setAddPinMode: ui.setAddPinMode,
    openModal: modal.openModal,
    closeModal: modal.closeModal,
    clearTransientTimers: modal.clearTransientTimers,
    timerRegistry: modal.timerRegistry,
    setPinDrawerOpen: modal.setPinDrawerOpen,
    setPinDrawerTab: modal.setPinDrawerTab,
    openPinDrawer: modal.openPinDrawer,
    setStudyDialogOpen: modal.setStudyDialogOpen,
    openQrModal: modal.openQrModal,
    openCommandPalette: modal.openCommandPalette,
    openSessionReceipt: modal.openSessionReceipt,
    setPreviewPlaybackRate: study.setPreviewPlaybackRate,
    setPreviewMirrored: study.setPreviewMirrored,
    setPreviewLoop: study.setPreviewLoop,
    recordQuizPinResult: study.recordQuizPinResult,
    setFlashcardMastered: study.setFlashcardMastered,
    resetStudyProgress: study.resetStudyProgress,
    enterKioskMode: kiosk.enterKioskMode,
    exitKioskMode: kiosk.exitKioskMode,
    toggleKioskMode: kiosk.toggleKioskMode,
    setAlphaTunerParam: ui.setAlphaTunerParam,
    applyAlphaPreset: ui.applyAlphaPreset,
    showNoticeBanner: ui.showNoticeBanner,
    dismissNoticeBanner: ui.dismissNoticeBanner,
    setConsentOpen: modal.setConsentOpen,
    setByokOpen: modal.setByokOpen,
    setReplyTrayOpen: ui.setReplyTrayOpen,
    setHearingReplyDraft: ui.setHearingReplyDraft,
    announcePolite: ui.setPoliteAnnouncement,

    hydrateIdbFromDisk: exhibit.hydrateIdbFromDisk,
    selectExhibit: exhibit.selectExhibit,
    selectPin: exhibit.selectPin,
    cyclePin: exhibit.cyclePin,
    createPinAt: exhibit.createPinAt,
    updatePin: exhibit.updatePin,
    deletePin: exhibit.deletePin,
    deleteCustomExhibit: exhibit.deleteCustomExhibit,
    renameCustomExhibit: exhibit.renameCustomExhibit,
    setPinManualAnchor: exhibit.setPinManualAnchor,
    addGlossaryTerm: exhibit.addGlossaryTerm,
    removeGlossaryTerm: exhibit.removeGlossaryTerm,
    signGlossaryTerm: session.signGlossaryTerm,
    importCustomArtifact: exhibit.importCustomArtifact,
    applyAutoPinReview: exhibit.applyAutoPinReview,
    dismissAutoPinReview: exhibit.dismissAutoPinReview,
    reextractAutoPins: exhibit.reextractAutoPins,
    selectPdfPage: exhibit.selectPdfPage,
    subscribeTourProgress: tour.subscribeTourProgress,
    undo: exhibit.undo,
    redo: exhibit.redo,
    resetActiveExhibit: exhibit.resetActiveExhibit,
    confirmBiometricConsent: session.confirmBiometricConsent,
    chooseZeroBiometricSample: session.chooseZeroBiometricSample,
    requestWebcamSource: session.requestWebcamSource,
    toggleHearingMic: session.toggleHearingMic,
    startManualSigning: session.startManualSigning,
    stopManualSigning: session.stopManualSigning,
    startLiveSession: session.startLiveSession,
    endLiveSession: session.endLiveSession,
    cancelConnectingSession: session.cancelConnectingSession,
    openAskInAsl: session.openAskInAsl,
    triggerGazeRefinement: session.triggerGazeRefinement,
    cancelGazeRefinement: session.cancelGazeRefinement,
    acceptGazeAnnotation: session.acceptGazeAnnotation,
    revertGazeAnnotation: session.revertGazeAnnotation,
    pinCurrentAnnotation: session.pinCurrentAnnotation,
    playKaraokeTts: session.playKaraokeTts,
    stopKaraokeTts: session.stopKaraokeTts,
    submitHearingReply: session.submitHearingReply,
    submitSegmentFeedback: session.submitSegmentFeedback,
    addPinThreadMessage: session.addPinThreadMessage,
    signThreadMessage: session.signThreadMessage,
    publishActiveDeckToCloud: exhibit.publishActiveDeckToCloud,
    exportActiveDeckJson: exhibit.exportActiveDeckJson,
    importDeckJsonFile: exhibit.importDeckJsonFile,
    toggleTour: tour.toggleTour,
    nextTourStep: tour.nextTourStep,
    prevTourStep: tour.prevTourStep,
    jumpToTourStep: tour.jumpToTourStep,
    setTourHoverFocusPaused: tour.setTourHoverFocusPaused,
    toggleCompareLegacyPip: ui.toggleCompareLegacyPip,
    saveByokKey: session.saveByokKey,
    refreshUsageSummary: session.refreshUsageSummary,
    cycleCaptionScale: ui.cycleCaptionScale,
    cycleAvatarScale: ui.cycleAvatarScale,
    cycleAvatarSubject: ui.cycleAvatarSubject,
    toggleContrastMode: ui.toggleContrastMode,
    toggleSlgBacking: ui.toggleSlgBacking,
  };
}
