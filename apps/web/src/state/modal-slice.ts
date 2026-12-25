import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveModal,
  PendingAutoPinReview,
  SessionReceiptSnapshot,
} from './types';

export interface TransientTimerRegistry {
  scheduleTimeout: (key: string, fn: () => void, ms: number) => void;
  clearTimeoutKey: (key: string) => void;
  scheduleRaf: (key: string, fn: (now: number) => void) => void;
  clearRafKey: (key: string) => void;
  clearTransientTimers: () => void;
}

/**
 * Single centralized cleanup hub (Dukong v1.2 rule): cancels every scalar timeout,
 * rAF handle, and sweeps transient data-* leaving/flash flags with 0 leaks across
 * rapid exhibit switches, modal closes, and pagehide events.
 */
export function createTransientTimerRegistry(): TransientTimerRegistry {
  const timeouts = new Map<string, ReturnType<typeof setTimeout>>();
  const rafs = new Map<string, number>();

  const clearTimeoutKey = (key: string) => {
    const id = timeouts.get(key);
    if (id !== undefined) {
      clearTimeout(id);
      timeouts.delete(key);
    }
  };

  const clearRafKey = (key: string) => {
    const id = rafs.get(key);
    if (id !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(id);
    }
    rafs.delete(key);
  };

  return {
    scheduleTimeout(key, fn, ms) {
      clearTimeoutKey(key);
      const id = setTimeout(() => {
        timeouts.delete(key);
        fn();
      }, ms);
      timeouts.set(key, id);
    },
    clearTimeoutKey,
    scheduleRaf(key, fn) {
      clearRafKey(key);
      if (typeof requestAnimationFrame === 'function') {
        const id = requestAnimationFrame((now) => {
          rafs.delete(key);
          fn(now);
        });
        rafs.set(key, id);
      }
    },
    clearRafKey,
    clearTransientTimers() {
      for (const id of timeouts.values()) {
        clearTimeout(id);
      }
      timeouts.clear();
      for (const id of rafs.values()) {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(id);
        }
      }
      rafs.clear();
      if (typeof document !== 'undefined') {
        document
          .querySelectorAll('[data-leaving="true"], [data-tap-flash="true"]')
          .forEach((node) => {
            node.removeAttribute('data-leaving');
            node.removeAttribute('data-tap-flash');
          });
      }
    },
  };
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Circular keyboard focus trap with safe fallback focus restoration if the original
 * invoker element unmounted while the modal/sheet was open (Dukong 4-mode a11y).
 */
export function trapSheetFocus(
  container: HTMLElement | null,
  options?: {
    onEscape?: () => void;
    fallbackFocusSelector?: string;
  },
): () => void {
  if (!container || typeof document === 'undefined') {
    return () => {};
  }

  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const getFocusable = (): HTMLElement[] =>
    Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (el) => !el.hasAttribute('hidden') && el.offsetParent !== null,
    );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && options?.onEscape) {
      event.preventDefault();
      options.onEscape();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = getFocusable();
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey) {
      if (!active || active === first || !container.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !container.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  container.addEventListener('keydown', onKeyDown);

  return () => {
    container.removeEventListener('keydown', onKeyDown);
    if (opener && opener.isConnected && typeof opener.focus === 'function') {
      opener.focus();
    } else if (options?.fallbackFocusSelector) {
      document.querySelector<HTMLElement>(options.fallbackFocusSelector)?.focus();
    } else {
      document.getElementById('sightline-main-heading')?.focus();
    }
  };
}

/**
 * Single-open modal exclusivity slice (Mandate #2 / Dukong Single Modal Invariant):
 * guarantees at most ONE dialog/drawer is mounted and visible at any moment.
 */
export function useModalSlice() {
  const [activeModal, setActiveModal] = useState<ActiveModal>('none');
  const [pinDrawerTab, setPinDrawerTab] = useState<'edit' | 'qa'>('edit');
  const [pendingAutoPinReview, setPendingAutoPinReview] = useState<PendingAutoPinReview | null>(
    null,
  );
  const [sessionReceipt, setSessionReceipt] = useState<SessionReceiptSnapshot | null>(null);
  const timerRegistryRef = useRef<TransientTimerRegistry | null>(null);

  if (!timerRegistryRef.current) {
    timerRegistryRef.current = createTransientTimerRegistry();
  }

  const clearTransientTimers = useCallback(() => {
    timerRegistryRef.current?.clearTransientTimers();
  }, []);

  useEffect(() => {
    const onPageHide = () => clearTransientTimers();
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', onPageHide);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', onPageHide);
      }
      clearTransientTimers();
    };
  }, [clearTransientTimers]);

  const openModal = useCallback(
    (modal: Exclude<ActiveModal, 'none'>) => {
      if (modal !== 'autoPin') {
        setPendingAutoPinReview(null);
      }
      setActiveModal(modal);
    },
    [],
  );

  const closeModal = useCallback(
    (expected?: ActiveModal) => {
      setActiveModal((current) => {
        if (expected && current !== expected) return current;
        if (current === 'autoPin') setPendingAutoPinReview(null);
        return 'none';
      });
      clearTransientTimers();
    },
    [clearTransientTimers],
  );

  const openPinDrawer = useCallback((tab: 'edit' | 'qa' = 'edit') => {
    setPinDrawerTab(tab);
    setPendingAutoPinReview(null);
    setActiveModal('pin');
  }, []);

  const setPinDrawerOpen = useCallback((open: boolean) => {
    if (open) {
      setPendingAutoPinReview(null);
      setActiveModal('pin');
    } else {
      setActiveModal((cur) => (cur === 'pin' ? 'none' : cur));
    }
  }, []);

  const setStudyDialogOpen = useCallback((open: boolean) => {
    if (open) {
      setPendingAutoPinReview(null);
      setActiveModal('study');
    } else {
      setActiveModal((cur) => (cur === 'study' ? 'none' : cur));
    }
  }, []);

  const setByokOpen = useCallback((open: boolean) => {
    if (open) {
      setPendingAutoPinReview(null);
      setActiveModal('byok');
    } else {
      setActiveModal((cur) => (cur === 'byok' ? 'none' : cur));
    }
  }, []);

  const setConsentOpen = useCallback((open: boolean) => {
    if (open) {
      setPendingAutoPinReview(null);
      setActiveModal('consent');
    } else {
      setActiveModal((cur) => (cur === 'consent' ? 'none' : cur));
    }
  }, []);

  const openQrModal = useCallback(() => {
    setPendingAutoPinReview(null);
    setActiveModal('qr');
  }, []);

  const openCommandPalette = useCallback(() => {
    setPendingAutoPinReview(null);
    setActiveModal('command');
  }, []);

  const openAutoPinReview = useCallback((review: PendingAutoPinReview | null) => {
    setPendingAutoPinReview(review);
    if (review) {
      setActiveModal('autoPin');
    } else {
      setActiveModal((cur) => (cur === 'autoPin' ? 'none' : cur));
    }
  }, []);

  const openSessionReceipt = useCallback((receipt: SessionReceiptSnapshot | null) => {
    setSessionReceipt(receipt);
    if (receipt) {
      setActiveModal('receipt');
    } else {
      setActiveModal((cur) => (cur === 'receipt' ? 'none' : cur));
    }
  }, []);

  return {
    activeModal,
    pinDrawerOpen: activeModal === 'pin',
    pinDrawerTab,
    studyDialogOpen: activeModal === 'study',
    byokOpen: activeModal === 'byok',
    consentOpen: activeModal === 'consent',
    qrModalOpen: activeModal === 'qr',
    commandPaletteOpen: activeModal === 'command',
    receiptModalOpen: activeModal === 'receipt',
    pendingAutoPinReview: activeModal === 'autoPin' ? pendingAutoPinReview : null,
    sessionReceipt,
    timerRegistry: timerRegistryRef.current,
    clearTransientTimers,
    openModal,
    closeModal,
    openPinDrawer,
    setPinDrawerOpen,
    setPinDrawerTab,
    setStudyDialogOpen,
    setByokOpen,
    setConsentOpen,
    openQrModal,
    openCommandPalette,
    openAutoPinReview,
    openSessionReceipt,
  };
}
