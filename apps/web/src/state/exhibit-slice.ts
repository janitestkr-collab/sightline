import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BUILTIN_EXHIBITS } from '../exhibits';
import { useDeckIoSlice } from './deck-io-slice';
import {
  evaluateSafetyGuardrail,
  extractDomainGlossary,
  formatGlossaryHint,
  getSightlineEngine,
} from './engine-bridge';
import {
  DECK_ID_QUERY_RE,
  cloneExhibits,
  cloudPayloadToExhibitAsset,
  hasLocalIdbDecksFlag,
  loadLegacyCustomExhibitsOnce,
  markLocalIdbDecksFlag,
  type HistorySnapshot,
} from './exhibit-helpers';
import type {
  AvatarAnchor,
  ExhibitAsset,
  GuardrailResult,
  PendingAutoPinReview,
  SpatialPin,
} from './types';
import { getV2Engines } from './v2-engine-registry';

const UNDO_BURST_DEBOUNCE_MS = 600;

export interface UseExhibitSliceParams {
  pendingAutoPinReview: PendingAutoPinReview | null;
  openAutoPinReview: (review: PendingAutoPinReview | null) => void;
  setPinDrawerOpen: (open: boolean) => void;
  setAddPinMode: (val: boolean) => void;
  clearTransientTimers: () => void;
  showNoticeBanner: (msg: string, tone?: 'error' | 'info', allowByok?: boolean) => void;
  setAssertiveAnnouncement: (msg: string) => void;
  setPoliteAnnouncement: (msg: string) => void;
  onStopTourRef: React.MutableRefObject<() => void>;
  onSelectExhibitResetSessionRef: React.MutableRefObject<() => void>;
  onPinSelectedLiveRef: React.MutableRefObject<(pin: SpatialPin) => void>;
}

/**
 * Exhibit library, spatial pins, glossary, Undo/Redo history, and deferred IndexedDB
 * hydration/persistence slice (<560 lines). Clean cold boots skip eager deck-store/artifact-loader chunks.
 */
export function useExhibitSlice({
  pendingAutoPinReview,
  openAutoPinReview,
  setPinDrawerOpen,
  setAddPinMode,
  clearTransientTimers,
  showNoticeBanner,
  setAssertiveAnnouncement,
  setPoliteAnnouncement,
  onStopTourRef,
  onSelectExhibitResetSessionRef,
  onPinSelectedLiveRef,
}: UseExhibitSliceParams) {
  const [exhibits, setExhibits] = useState<ExhibitAsset[]>(() => [
    ...cloneExhibits(BUILTIN_EXHIBITS),
    ...loadLegacyCustomExhibitsOnce(),
  ]);
  const [activeExhibitId, setActiveExhibitId] = useState<string>(BUILTIN_EXHIBITS[0]!.id);
  const [activePinId, setActivePinId] = useState<string>(BUILTIN_EXHIBITS[0]!.pins[1]!.id);

  const [past, setPast] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);
  const [lastShareUrl, setLastShareUrl] = useState<string | null>(null);
  const [pdfThumbnailsByExhibit, setPdfThumbnailsByExhibit] = useState<
    Record<string, Record<number, string>>
  >({});

  const pdfFilesRef = useRef<Map<string, File>>(new Map());
  const pdfBuffersRef = useRef<Map<string, ArrayBuffer>>(new Map());
  const sanitizedSvgRef = useRef<Map<string, string>>(new Map());
  const editTokensRef = useRef<Map<string, string>>(new Map());
  const lastPersistedExhibitsRef = useRef<Map<string, ExhibitAsset>>(new Map());
  const idbPersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idbHydratedRef = useRef<boolean>(false);
  const idbDiskLoadedRef = useRef<boolean>(false);
  const undoBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoBurstActiveRef = useRef<boolean>(false);

  const exhibitsRef = useRef(exhibits);
  exhibitsRef.current = exhibits;
  const activeExhibitIdRef = useRef(activeExhibitId);
  activeExhibitIdRef.current = activeExhibitId;
  const activePinIdRef = useRef(activePinId);
  activePinIdRef.current = activePinId;

  const activeExhibit = useMemo(
    () => exhibits.find((e) => e.id === activeExhibitId) ?? exhibits[0]!,
    [exhibits, activeExhibitId],
  );

  const activePin = useMemo(
    () => activeExhibit.pins.find((p) => p.id === activePinId) ?? activeExhibit.pins[0]!,
    [activeExhibit, activePinId],
  );

  const visiblePins = useMemo(() => {
    const pageCount = activeExhibit.pageCount ?? 1;
    if (pageCount <= 1) return activeExhibit.pins;
    const currentPage = activeExhibit.currentPage ?? 1;
    const onPage = activeExhibit.pins.filter((p) => (p.pageNumber ?? 1) === currentPage);
    return onPage.length > 0 ? onPage : activeExhibit.pins;
  }, [activeExhibit]);

  const activePinThreads = useMemo(
    () => (activeExhibit.threads ?? []).filter((t) => t.pinId === activePin.id),
    [activeExhibit.threads, activePin.id],
  );

  const guardrail: GuardrailResult = useMemo(() => {
    const corpus = [
      activeExhibit.title,
      activeExhibit.subtitle,
      activeExhibit.extractedText ?? '',
      ...activeExhibit.glossary,
      ...activeExhibit.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...p.glossaryTerms]),
      ...(activeExhibit.threads ?? []).map((t) => `${t.authorLabel} ${t.bodyText}`),
    ];
    return evaluateSafetyGuardrail(corpus);
  }, [activeExhibit]);

  const guardrailBlockedRef = useRef(guardrail.blocked);
  guardrailBlockedRef.current = guardrail.blocked;

  const activeGlossaryHint = useMemo(() => {
    const merged = extractDomainGlossary(
      [activeExhibit.title, activePin.title, activePin.summary, ...activePin.glossaryTerms],
      activeExhibit.glossary,
    );
    return formatGlossaryHint(merged, 450);
  }, [activeExhibit, activePin]);

  useEffect(() => {
    return () => {
      if (undoBurstTimerRef.current) clearTimeout(undoBurstTimerRef.current);
      if (idbPersistTimerRef.current) clearTimeout(idbPersistTimerRef.current);
    };
  }, []);

  const hydrateIdbFromDisk = useCallback(async () => {
    if (idbDiskLoadedRef.current) return;
    idbDiskLoadedRef.current = true;
    const deckStore = getV2Engines().deckStore;
    try {
      const [storedCustoms, storedPatches] = await Promise.all([
        deckStore.loadCustomExhibits?.() ?? Promise.resolve([]),
        deckStore.loadExhibitPatches?.() ?? Promise.resolve([]),
      ]);

      for (const rec of storedCustoms) {
        if (rec.pdfBuffer && rec.pdfBuffer.byteLength > 0) {
          pdfBuffersRef.current.set(rec.id, rec.pdfBuffer.slice(0));
        }
        if (rec.cloudDeckId && rec.editToken) {
          editTokensRef.current.set(rec.cloudDeckId, rec.editToken);
        }
      }
      for (const patch of storedPatches) {
        if (patch.cloudDeckId && patch.editToken) {
          editTokensRef.current.set(patch.cloudDeckId, patch.editToken);
        }
      }

      if (storedCustoms.length > 0 || storedPatches.length > 0) {
        markLocalIdbDecksFlag();
        setExhibits((prev) => {
          const patchMap = new Map(storedPatches.map((p) => [p.exhibitId, p]));
          const merged = prev.map((ex) => {
            const patch = patchMap.get(ex.id);
            if (!patch) return ex;
            const updated: ExhibitAsset = {
              ...ex,
              pins: patch.pins.length > 0 ? patch.pins : ex.pins,
              glossary: patch.glossary.length > 0 ? patch.glossary : ex.glossary,
              threads: patch.threads ?? ex.threads ?? [],
              cloudDeckId: patch.cloudDeckId ?? ex.cloudDeckId,
            };
            lastPersistedExhibitsRef.current.set(updated.id, updated);
            return updated;
          });
          const existingIds = new Set(merged.map((e) => e.id));
          const extraCustoms = storedCustoms
            .map((r) => {
              const hydrated: ExhibitAsset = {
                ...r.exhibit,
                cloudDeckId: r.cloudDeckId ?? r.exhibit.cloudDeckId,
              };
              lastPersistedExhibitsRef.current.set(hydrated.id, hydrated);
              return hydrated;
            })
            .filter((e) => !existingIds.has(e.id));
          return [...merged, ...extraCustoms];
        });
      } else {
        for (const ex of exhibitsRef.current) {
          lastPersistedExhibitsRef.current.set(ex.id, ex);
        }
      }
    } catch {
      // Ignore IndexedDB unavailability
    } finally {
      idbHydratedRef.current = true;
    }
  }, []);

  // Mandate #6: Skip eager deck-store + artifact-loader chunks on clean cold boot
  useEffect(() => {
    let cancelled = false;
    const deckId =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('deck')?.trim() ?? ''
        : '';
    const hasDeckQuery = DECK_ID_QUERY_RE.test(deckId);
    const hasSavedDecks = hasLocalIdbDecksFlag();

    if (!hasDeckQuery && !hasSavedDecks) {
      for (const ex of exhibitsRef.current) {
        lastPersistedExhibitsRef.current.set(ex.id, ex);
      }
      idbHydratedRef.current = true;
      return;
    }

    const run = async () => {
      if (hasSavedDecks) {
        await hydrateIdbFromDisk();
      } else {
        for (const ex of exhibitsRef.current) {
          lastPersistedExhibitsRef.current.set(ex.id, ex);
        }
        idbHydratedRef.current = true;
      }

      if (!hasDeckQuery || cancelled || typeof window === 'undefined') return;
      const deckStore = getV2Engines().deckStore;
      try {
        const fetched = await deckStore.fetchCloudDeck?.({ deckId });
        if (cancelled) return;
        if (!fetched) {
          const msg = `Shared deck "${deckId}" was not found or has expired. Showing default exhibit.`;
          setAssertiveAnnouncement(msg);
          showNoticeBanner(msg, 'error');
          return;
        }
        const hydratedExhibit = cloudPayloadToExhibitAsset(
          fetched.deck,
          fetched.threads,
          fetched.deckId,
        );
        setExhibits((prev) => {
          const withoutDup = prev.filter(
            (e) => e.id !== hydratedExhibit.id && e.cloudDeckId !== fetched.deckId,
          );
          return [...withoutDup, hydratedExhibit];
        });
        setActiveExhibitId(hydratedExhibit.id);
        setActivePinId(hydratedExhibit.pins[0]!.id);
        setLastShareUrl(`${window.location.origin}/?deck=${fetched.deckId}`);
        setPoliteAnnouncement(`Loaded shared deck ${hydratedExhibit.title}.`);
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof Error
              ? `Could not load shared deck "${deckId}": ${err.message}`
              : `Could not load shared deck "${deckId}".`;
          setAssertiveAnnouncement(msg);
          showNoticeBanner(msg, 'error');
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [hydrateIdbFromDisk, showNoticeBanner, setAssertiveAnnouncement, setPoliteAnnouncement]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = `${activeExhibit.shortLabel}: Sightline Spatial ASL Studio`;
    }
  }, [activeExhibit.shortLabel]);

  // Dirty-only asynchronous IndexedDB persistence
  useEffect(() => {
    if (!idbHydratedRef.current) return;
    const dirtyExhibits = exhibits.filter((ex) => lastPersistedExhibitsRef.current.get(ex.id) !== ex);
    if (dirtyExhibits.length === 0) return;

    if (idbPersistTimerRef.current) clearTimeout(idbPersistTimerRef.current);

    idbPersistTimerRef.current = setTimeout(() => {
      idbPersistTimerRef.current = null;
      const deckStore = getV2Engines().deckStore;
      const now = Date.now();
      for (const ex of dirtyExhibits) {
        lastPersistedExhibitsRef.current.set(ex.id, ex);
        const editToken = ex.cloudDeckId ? editTokensRef.current.get(ex.cloudDeckId) : undefined;
        if (ex.sourceKind === 'custom') {
          markLocalIdbDecksFlag();
          void deckStore.saveCustomExhibit?.({
            id: ex.id,
            exhibit: ex,
            pdfBuffer: pdfBuffersRef.current.get(ex.id),
            cloudDeckId: ex.cloudDeckId,
            editToken,
            updatedAtMs: now,
          });
        } else if (
          (ex.threads && ex.threads.length > 0) ||
          ex.cloudDeckId ||
          ex.pins.some((p) => p.annotations.length > 0 || p.manualAvatarAnchor)
        ) {
          markLocalIdbDecksFlag();
          void deckStore.saveExhibitPatch?.({
            exhibitId: ex.id,
            pins: ex.pins,
            glossary: ex.glossary,
            threads: ex.threads,
            cloudDeckId: ex.cloudDeckId,
            editToken,
            updatedAtMs: now,
          });
        }
      }
    }, 240);
  }, [exhibits]);

  const pushCurrentSnapshot = useCallback(() => {
    setPast((prevPast) => [
      ...prevPast.slice(-24),
      {
        exhibits: cloneExhibits(exhibitsRef.current),
        activeExhibitId: activeExhibitIdRef.current,
        activePinId: activePinIdRef.current,
      },
    ]);
    setFuture([]);
  }, []);

  const commitExhibitMutation = useCallback(
    (
      mutator: (prev: ExhibitAsset[]) => ExhibitAsset[],
      nextExhibitId?: string,
      nextPinId?: string,
    ) => {
      if (undoBurstTimerRef.current) {
        clearTimeout(undoBurstTimerRef.current);
        undoBurstTimerRef.current = null;
      }
      undoBurstActiveRef.current = false;
      pushCurrentSnapshot();
      setExhibits(mutator);
      if (nextExhibitId) setActiveExhibitId(nextExhibitId);
      if (nextPinId) setActivePinId(nextPinId);
    },
    [pushCurrentSnapshot],
  );

  const undo = useCallback(() => {
    if (undoBurstTimerRef.current) {
      clearTimeout(undoBurstTimerRef.current);
      undoBurstTimerRef.current = null;
    }
    undoBurstActiveRef.current = false;

    setPast((prevPast) => {
      const last = prevPast[prevPast.length - 1];
      if (!last) return prevPast;
      setFuture((prevFuture) => [
        {
          exhibits: cloneExhibits(exhibitsRef.current),
          activeExhibitId: activeExhibitIdRef.current,
          activePinId: activePinIdRef.current,
        },
        ...prevFuture.slice(0, 24),
      ]);
      setExhibits(last.exhibits);
      setActiveExhibitId(last.activeExhibitId);
      setActivePinId(last.activePinId);
      setPoliteAnnouncement('Undid last exhibit edit.');
      return prevPast.slice(0, -1);
    });
  }, [setPoliteAnnouncement]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      const next = prevFuture[0];
      if (!next) return prevFuture;
      setPast((prevPast) => [
        ...prevPast.slice(-24),
        {
          exhibits: cloneExhibits(exhibitsRef.current),
          activeExhibitId: activeExhibitIdRef.current,
          activePinId: activePinIdRef.current,
        },
      ]);
      setExhibits(next.exhibits);
      setActiveExhibitId(next.activeExhibitId);
      setActivePinId(next.activePinId);
      setPoliteAnnouncement('Redid exhibit edit.');
      return prevFuture.slice(1);
    });
  }, [setPoliteAnnouncement]);

  const resetActiveExhibit = useCallback(() => {
    const builtin = BUILTIN_EXHIBITS.find((b) => b.id === activeExhibit.id);
    if (!builtin) return;
    const fresh = cloneExhibits([builtin])[0]!;
    commitExhibitMutation(
      (prev) => prev.map((e) => (e.id === builtin.id ? fresh : e)),
      builtin.id,
      fresh.pins[0]?.id,
    );
    setPoliteAnnouncement(`Reset ${builtin.shortLabel} to default spatial pins.`);
  }, [activeExhibit.id, commitExhibitMutation, setPoliteAnnouncement]);

  const selectExhibit = useCallback(
    (exhibitId: string) => {
      const target = exhibits.find((e) => e.id === exhibitId);
      if (!target) return;
      clearTransientTimers();
      onStopTourRef.current();
      onSelectExhibitResetSessionRef.current();
      setActiveExhibitId(target.id);
      setActivePinId(target.pins[1]?.id ?? target.pins[0]!.id);
      setAddPinMode(false);
      setLastShareUrl(
        target.cloudDeckId && typeof window !== 'undefined'
          ? `${window.location.origin}/?deck=${target.cloudDeckId}`
          : null,
      );
      setPoliteAnnouncement(`Switched to ${target.title}.`);
    },
    [
      exhibits,
      clearTransientTimers,
      onStopTourRef,
      onSelectExhibitResetSessionRef,
      setAddPinMode,
      setPoliteAnnouncement,
    ],
  );

  const selectPin = useCallback(
    (pinId: string) => {
      const target = activeExhibit.pins.find((p) => p.id === pinId);
      if (!target) return;
      setActivePinId(target.id);
      setPoliteAnnouncement(`Pin ${target.index}: ${target.title}`);
      onPinSelectedLiveRef.current(target);
    },
    [activeExhibit.pins, setPoliteAnnouncement, onPinSelectedLiveRef],
  );

  const cyclePin = useCallback(
    (delta: 1 | -1) => {
      const idx = activeExhibit.pins.findIndex((p) => p.id === activePin.id);
      if (idx < 0 || activeExhibit.pins.length === 0) return;
      const next =
        activeExhibit.pins[(idx + delta + activeExhibit.pins.length) % activeExhibit.pins.length];
      if (next) selectPin(next.id);
    },
    [activeExhibit.pins, activePin.id, selectPin],
  );

  const createPinAt = useCallback(
    (x: number, y: number) => {
      const clampedX = Math.min(0.94, Math.max(0.06, Math.round(x * 1000) / 1000));
      const clampedY = Math.min(0.94, Math.max(0.06, Math.round(y * 1000) / 1000));
      const nextIndex = activeExhibit.pins.length + 1;
      const newPin: SpatialPin = {
        id: `pin_custom_${Date.now()}`,
        index: nextIndex,
        x: clampedX,
        y: clampedY,
        radius: 0.13,
        pageNumber: activeExhibit.currentPage ?? 1,
        origin: 'manual',
        title: `Pin ${nextIndex} Callout`,
        summary:
          'Add a concise explanation or sign directly in ASL to attach a verified Deaf-authored note.',
        signingScript: `Spatial focus point ${nextIndex} on ${activeExhibit.shortLabel}.`,
        glossaryTerms: [],
        annotations: [],
      };
      commitExhibitMutation(
        (prev) =>
          prev.map((e) => (e.id === activeExhibit.id ? { ...e, pins: [...e.pins, newPin] } : e)),
        activeExhibit.id,
        newPin.id,
      );
      setAddPinMode(false);
      setPinDrawerOpen(true);
      setPoliteAnnouncement(`Created pin ${nextIndex}.`);
    },
    [activeExhibit, commitExhibitMutation, setAddPinMode, setPinDrawerOpen, setPoliteAnnouncement],
  );

  const updatePin = useCallback(
    (pinId: string, patch: Partial<SpatialPin>, recordHistory: boolean | 'debounced' = true) => {
      const apply = (prev: ExhibitAsset[]) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? { ...e, pins: e.pins.map((p) => (p.id === pinId ? { ...p, ...patch } : p)) }
            : e,
        );

      if (recordHistory === 'debounced') {
        if (!undoBurstActiveRef.current) {
          pushCurrentSnapshot();
          undoBurstActiveRef.current = true;
        }
        if (undoBurstTimerRef.current) clearTimeout(undoBurstTimerRef.current);
        undoBurstTimerRef.current = setTimeout(() => {
          undoBurstActiveRef.current = false;
          undoBurstTimerRef.current = null;
        }, UNDO_BURST_DEBOUNCE_MS);
        setExhibits(apply);
        return;
      }

      if (recordHistory) commitExhibitMutation(apply);
      else setExhibits(apply);
    },
    [activeExhibit.id, commitExhibitMutation, pushCurrentSnapshot],
  );

  const deletePin = useCallback(
    (pinId: string) => {
      if (activeExhibit.pins.length <= 1) return;
      const remaining = activeExhibit.pins
        .filter((p) => p.id !== pinId)
        .map((p, idx) => ({ ...p, index: idx + 1 }));
      commitExhibitMutation(
        (prev) => prev.map((e) => (e.id === activeExhibit.id ? { ...e, pins: remaining } : e)),
        activeExhibit.id,
        remaining[0]!.id,
      );
      setPoliteAnnouncement('Deleted spatial pin.');
    },
    [activeExhibit, commitExhibitMutation, setPoliteAnnouncement],
  );

  const setPinManualAnchor = useCallback(
    (anchor: AvatarAnchor | null, commit = false) => {
      updatePin(activePin.id, { manualAvatarAnchor: anchor }, commit);
    },
    [activePin.id, updatePin],
  );

  const addGlossaryTerm = useCallback(
    (term: string) => {
      const clean = term.trim();
      if (!clean || activeExhibit.glossary.includes(clean)) return;
      commitExhibitMutation((prev) =>
        prev.map((e) => (e.id === activeExhibit.id ? { ...e, glossary: [...e.glossary, clean] } : e)),
      );
      getSightlineEngine().updateAsrHint(formatGlossaryHint([...activeExhibit.glossary, clean]));
    },
    [activeExhibit, commitExhibitMutation],
  );

  const removeGlossaryTerm = useCallback(
    (term: string) => {
      const next = activeExhibit.glossary.filter((t) => t !== term);
      commitExhibitMutation((prev) =>
        prev.map((e) => (e.id === activeExhibit.id ? { ...e, glossary: next } : e)),
      );
      getSightlineEngine().updateAsrHint(formatGlossaryHint(next));
    },
    [activeExhibit, commitExhibitMutation],
  );

  const deleteCustomExhibit = useCallback(
    (exhibitId: string) => {
      const target = exhibitsRef.current.find((e) => e.id === exhibitId);
      if (!target || target.sourceKind !== 'custom') return;
      const nextList = exhibitsRef.current.filter((e) => e.id !== exhibitId);
      const fallback = nextList[0] ?? BUILTIN_EXHIBITS[0]!;
      const nextActiveId =
        activeExhibitIdRef.current === exhibitId ? fallback.id : activeExhibitIdRef.current;
      const nextActiveEx = nextList.find((e) => e.id === nextActiveId) ?? fallback;
      const nextPinId =
        activeExhibitIdRef.current === exhibitId
          ? nextActiveEx.pins[1]?.id ?? nextActiveEx.pins[0]!.id
          : activePinIdRef.current;

      commitExhibitMutation(
        (prev) => prev.filter((e) => e.id !== exhibitId),
        nextActiveId,
        nextPinId,
      );
      pdfFilesRef.current.delete(exhibitId);
      pdfBuffersRef.current.delete(exhibitId);
      sanitizedSvgRef.current.delete(exhibitId);
      lastPersistedExhibitsRef.current.delete(exhibitId);
      setPdfThumbnailsByExhibit((prev) => {
        if (!(exhibitId in prev)) return prev;
        const copy = { ...prev };
        delete copy[exhibitId];
        return copy;
      });
      void getV2Engines().deckStore.deleteCustomExhibit?.(exhibitId);
      setPoliteAnnouncement(`Deleted custom deck ${target.shortLabel}.`);
    },
    [commitExhibitMutation, setPoliteAnnouncement],
  );

  const renameCustomExhibit = useCallback(
    (exhibitId: string, nextTitleRaw: string) => {
      const cleanTitle = nextTitleRaw.trim().slice(0, 120);
      if (!cleanTitle) return;
      const target = exhibitsRef.current.find((e) => e.id === exhibitId);
      if (!target || target.sourceKind !== 'custom') return;
      const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;
      commitExhibitMutation((prev) =>
        prev.map((e) => (e.id === exhibitId ? { ...e, title: cleanTitle, shortLabel } : e)),
      );
      setPoliteAnnouncement(`Renamed custom deck to ${cleanTitle}.`);
    },
    [commitExhibitMutation, setPoliteAnnouncement],
  );

  const deckIo = useDeckIoSlice({
    activeExhibit,
    activePinIdRef,
    guardrail,
    pendingAutoPinReview,
    pdfFilesRef,
    pdfBuffersRef,
    sanitizedSvgRef,
    editTokensRef,
    setExhibits,
    setActivePinId,
    setLastShareUrl,
    setPdfThumbnailsByExhibit,
    commitExhibitMutation,
    openAutoPinReview,
    showNoticeBanner,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  });

  return {
    exhibits,
    setExhibits,
    exhibitsRef,
    activeExhibitId,
    activeExhibitIdRef,
    activePinId,
    activePinIdRef,
    activeExhibit,
    activePin,
    visiblePins,
    activePinThreads,
    guardrail,
    guardrailBlockedRef,
    activeGlossaryHint,
    publishingCloud: deckIo.publishingCloud,
    lastShareUrl,
    activePdfThumbnails: pdfThumbnailsByExhibit[activeExhibit.id] ?? {},
    canUndo: past.length > 0,
    canRedo: future.length > 0,

    commitExhibitMutation,
    hydrateIdbFromDisk,
    selectExhibit,
    selectPin,
    cyclePin,
    createPinAt,
    updatePin,
    deletePin,
    deleteCustomExhibit,
    renameCustomExhibit,
    setPinManualAnchor,
    addGlossaryTerm,
    removeGlossaryTerm,
    importCustomArtifact: deckIo.importCustomArtifact,
    applyAutoPinReview: deckIo.applyAutoPinReview,
    dismissAutoPinReview: deckIo.dismissAutoPinReview,
    reextractAutoPins: deckIo.reextractAutoPins,
    selectPdfPage: deckIo.selectPdfPage,
    undo,
    redo,
    resetActiveExhibit,
    publishActiveDeckToCloud: deckIo.publishActiveDeckToCloud,
    exportActiveDeckJson: deckIo.exportActiveDeckJson,
    importDeckJsonFile: deckIo.importDeckJsonFile,
  };
}
