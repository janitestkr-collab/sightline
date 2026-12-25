import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSightlineEngine } from './engine-bridge';
import { INITIAL_TOUR_SNAPSHOT, tourStructureChanged } from './exhibit-helpers';
import type {
  EngineSessionSnapshot,
  ExhibitAsset,
  GuardrailResult,
  SpatialPin,
  TourSnapshot,
  TourStep,
} from './types';
import {
  getV2Engines,
  type TourControllerLike,
  type TourProgressTick,
} from './v2-engine-registry';

export interface UseTourSliceParams {
  exhibitsRef: React.MutableRefObject<ExhibitAsset[]>;
  activeExhibitIdRef: React.MutableRefObject<string>;
  activeExhibit: ExhibitAsset;
  activePin: SpatialPin;
  guardrail: GuardrailResult;
  enginePhaseRef: React.MutableRefObject<EngineSessionSnapshot['phase']>;
  selectPin: (pinId: string) => void;
  selectPdfPage: (nextPage: number) => Promise<void>;
  setPoliteAnnouncement: (msg: string) => void;
  setAssertiveAnnouncement: (msg: string) => void;
}

/**
 * Zero-rerender Guided Spatial ASL Tour slice (<150 lines).
 * Isolates 80ms progress ticks via ref listener callbacks so <App /> never re-renders per tick.
 */
export function useTourSlice({
  exhibitsRef,
  activeExhibitIdRef,
  activeExhibit,
  activePin,
  guardrail,
  enginePhaseRef,
  selectPin,
  selectPdfPage,
  setPoliteAnnouncement,
  setAssertiveAnnouncement,
}: UseTourSliceParams) {
  const [tourSnapshot, setTourSnapshot] = useState<TourSnapshot>(INITIAL_TOUR_SNAPSHOT);
  const tourControllerRef = useRef<TourControllerLike | null>(null);
  const tourProgressListenersRef = useRef<Set<(tick: TourProgressTick) => void>>(new Set());
  const lastTourStructureRef = useRef<TourSnapshot | null>(INITIAL_TOUR_SNAPSHOT);

  const selectPinRef = useRef(selectPin);
  selectPinRef.current = selectPin;
  const selectPdfPageRef = useRef(selectPdfPage);
  selectPdfPageRef.current = selectPdfPage;

  const subscribeTourProgress = useCallback((listener: (tick: TourProgressTick) => void) => {
    tourProgressListenersRef.current.add(listener);
    return () => {
      tourProgressListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    const emitProgress = (tick: TourProgressTick) => {
      for (const listener of tourProgressListenersRef.current) {
        listener(tick);
      }
    };

    const controller = getV2Engines().createTourController({
      onActivateStep: async (step: TourStep) => {
        const currentEx = exhibitsRef.current.find((e) => e.id === activeExhibitIdRef.current);
        if (
          currentEx &&
          (currentEx.pageCount ?? 1) > 1 &&
          step.pageNumber !== (currentEx.currentPage ?? 1)
        ) {
          await selectPdfPageRef.current(step.pageNumber);
        }
        selectPinRef.current(step.pinId);
      },
      onStateChange: (snapshot) => {
        emitProgress({
          stepProgress: snapshot.stepProgress,
          overallProgress: snapshot.overallProgress,
        });
        if (tourStructureChanged(lastTourStructureRef.current, snapshot)) {
          lastTourStructureRef.current = snapshot;
          setTourSnapshot(snapshot);
        }
      },
      isLiveSlgActive: () =>
        enginePhaseRef.current === 'active' || enginePhaseRef.current === 'admitted',
    });
    tourControllerRef.current = controller;

    const unsubscribeProgress = controller.subscribeProgress?.(emitProgress);
    const unsubscribe = getSightlineEngine().subscribeSlgRenderDone?.((ev) => {
      controller.notifySlgRenderDone(ev.status);
    });

    return () => {
      unsubscribeProgress?.();
      unsubscribe?.();
      controller.dispose();
      if (tourControllerRef.current === controller) {
        tourControllerRef.current = null;
      }
    };
  }, [exhibitsRef, activeExhibitIdRef, enginePhaseRef]);

  const tourSteps = useMemo<TourStep[]>(
    () =>
      activeExhibit.pins.map((pin) => ({
        pinId: pin.id,
        pinIndex: pin.index,
        title: pin.title,
        signingScript: pin.signingScript,
        pageNumber: pin.pageNumber ?? 1,
      })),
    [activeExhibit.pins],
  );

  useEffect(() => {
    tourControllerRef.current?.setSteps(tourSteps);
  }, [tourSteps]);

  useEffect(() => {
    if (guardrail.blocked) {
      tourControllerRef.current?.pause('guardrail');
    }
  }, [guardrail.blocked]);

  const toggleTour = useCallback(() => {
    if (guardrail.blocked) {
      setAssertiveAnnouncement(
        `${guardrail.title ?? 'Blocked domain'}: Guided Tour paused under ${guardrail.policyClause}.`,
      );
      return;
    }
    const ctrl = tourControllerRef.current;
    if (!ctrl) return;
    if (tourSnapshot.status === 'idle') {
      const idx = Math.max(
        0,
        activeExhibit.pins.findIndex((p) => p.id === activePin.id),
      );
      ctrl.play(idx);
      setPoliteAnnouncement(`Started Guided Tour at pin ${activePin.index}.`);
    } else {
      ctrl.toggle();
    }
  }, [
    guardrail,
    tourSnapshot.status,
    activeExhibit.pins,
    activePin.id,
    activePin.index,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  ]);

  const nextTourStep = useCallback(() => {
    tourControllerRef.current?.next();
  }, []);

  const prevTourStep = useCallback(() => {
    tourControllerRef.current?.prev();
  }, []);

  const jumpToTourStep = useCallback((index: number) => {
    tourControllerRef.current?.jumpTo(index);
  }, []);

  const setTourHoverFocusPaused = useCallback((paused: boolean) => {
    tourControllerRef.current?.setHoverFocusPaused(paused);
  }, []);

  const startKioskTourLoop = useCallback(() => {
    const ctrl = tourControllerRef.current;
    if (!ctrl || activeExhibit.pins.length === 0) return;
    ctrl.play(0);
  }, [activeExhibit.pins.length]);

  const stopTour = useCallback(() => {
    tourControllerRef.current?.stop();
  }, []);

  return {
    tourSnapshot,
    tourControllerRef,
    subscribeTourProgress,
    toggleTour,
    nextTourStep,
    prevTourStep,
    jumpToTourStep,
    setTourHoverFocusPaused,
    startKioskTourLoop,
    stopTour,
  };
}
