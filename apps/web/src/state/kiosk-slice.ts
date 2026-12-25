import { useCallback, useEffect, useState } from 'react';
import type { ActiveModal, TourSnapshot } from './types';

function readInitialKioskQuery(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode')?.toLowerCase() === 'kiosk';
  } catch {
    return false;
  }
}

function syncKioskQueryParam(enabled: boolean): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') {
    return;
  }
  try {
    const url = new URL(window.location.href);
    if (enabled) {
      url.searchParams.set('mode', 'kiosk');
    } else {
      url.searchParams.delete('mode');
    }
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {
    // Ignore history restrictions in opaque origins
  }
}

export interface UseKioskSliceParams {
  activeModal: ActiveModal;
  guardrailBlocked: boolean;
  tourSnapshot: TourSnapshot;
  onStartTourLoop: () => void;
  onStopTour: () => void;
  onCloseModals: () => void;
  onAnnounce: (msg: string) => void;
}

/**
 * Classroom / Museum Kiosk & Presenter Mode slice (Mandate #5):
 * - Activates via ?mode=kiosk or 1-click Kiosk toggle
 * - Hides authoring chrome, expands stage >=72%, locks mutations
 * - Auto-loops Guided Spatial ASL Tour cleanly
 * - Quiet Exit Kiosk (Esc) bar restores standard studio mode
 */
export function useKioskSlice({
  activeModal,
  guardrailBlocked,
  tourSnapshot,
  onStartTourLoop,
  onStopTour,
  onCloseModals,
  onAnnounce,
}: UseKioskSliceParams) {
  const [kioskMode, setKioskMode] = useState<boolean>(readInitialKioskQuery);

  const enterKioskMode = useCallback(() => {
    onCloseModals();
    setKioskMode(true);
    syncKioskQueryParam(true);
    onAnnounce('Entered Classroom and Museum Kiosk Mode. Press Escape to exit.');
    if (
      typeof document !== 'undefined' &&
      !document.fullscreenElement &&
      typeof document.documentElement?.requestFullscreen === 'function'
    ) {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  }, [onCloseModals, onAnnounce]);

  const exitKioskMode = useCallback(() => {
    setKioskMode(false);
    syncKioskQueryParam(false);
    onStopTour();
    onAnnounce('Exited Kiosk Mode.');
    if (
      typeof document !== 'undefined' &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === 'function'
    ) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [onStopTour, onAnnounce]);

  const toggleKioskMode = useCallback(() => {
    if (kioskMode) exitKioskMode();
    else enterKioskMode();
  }, [kioskMode, enterKioskMode, exitKioskMode]);

  // Auto-loop Guided Spatial ASL Tour while in Kiosk Mode
  useEffect(() => {
    if (!kioskMode || guardrailBlocked) return;
    if (tourSnapshot.status === 'idle' || tourSnapshot.status === 'completed') {
      const timer = setTimeout(() => {
        onStartTourLoop();
      }, 450);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [kioskMode, guardrailBlocked, tourSnapshot.status, onStartTourLoop]);

  // Press Escape to exit Kiosk Mode when no dialog is currently open
  useEffect(() => {
    if (!kioskMode || activeModal !== 'none') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        exitKioskMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kioskMode, activeModal, exitKioskMode]);

  return {
    kioskMode,
    enterKioskMode,
    exitKioskMode,
    toggleKioskMode,
  };
}
