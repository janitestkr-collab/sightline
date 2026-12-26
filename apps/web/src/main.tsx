import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { computeAttentionSplitMetrics } from './engine/attention-metrics';
import {
  buildRichGlossaryFlashcards,
  loadPersistedStudyProgress,
  savePersistedStudyProgress,
} from './state/study-slice';
import type { TourSnapshot, TourStep } from './state/types';
import {
  loadInteractiveHtmlBundleGenerator,
  registerV2Engines,
  type CloudDeckPayloadLike,
  type CompactionResultLike,
  type FetchCloudDeckResultLike,
  type ParsedDeckFileResultLike,
  type PostPinThreadResultLike,
  type PublishCloudDeckResultLike,
  type StoredCustomExhibitRecord,
  type StoredExhibitPatchRecord,
  type TourControllerHooks,
  type TourControllerLike,
  type TourProgressTick,
} from './state/v2-engine-registry';

// Keep initial index.js <= 193 kB raw by dynamically importing optional browser engines on demand.
let deckStoreModulePromise: Promise<typeof import('./engine/deck-store')> | null = null;
let autoPinnerModulePromise: Promise<typeof import('./engine/auto-pinner')> | null = null;
let tourControllerModulePromise: Promise<typeof import('./engine/tour-controller')> | null = null;

function loadDeckStoreMod() {
  if (!deckStoreModulePromise) {
    deckStoreModulePromise = import('./engine/deck-store');
  }
  return deckStoreModulePromise;
}

function loadAutoPinnerMod() {
  if (!autoPinnerModulePromise) {
    autoPinnerModulePromise = import('./engine/auto-pinner');
  }
  return autoPinnerModulePromise;
}

function loadTourControllerMod() {
  if (!tourControllerModulePromise) {
    tourControllerModulePromise = import('./engine/tour-controller');
  }
  return tourControllerModulePromise;
}

type LazyTourHandle = import('./engine/tour-controller').TourControllerHandle;

function createLazyTourController(hooks: TourControllerHooks): TourControllerLike {
  let realCtrl: LazyTourHandle | null = null;
  let initPromise: Promise<LazyTourHandle | null> | null = null;
  let latestSteps: readonly TourStep[] = [];
  let hoverFocusPaused = false;
  let disposed = false;
  const progressListeners = new Set<(tick: TourProgressTick) => void>();
  const idleSnapshot: TourSnapshot = {
    status: 'idle',
    pauseReason: null,
    currentIndex: 0,
    totalSteps: 0,
    currentStep: null,
    stepProgress: 0,
    overallProgress: 0,
    awaitingSlgDone: false,
  };

  const ensureCtrl = (): Promise<LazyTourHandle | null> => {
    if (disposed) return Promise.resolve(null);
    if (realCtrl) return Promise.resolve(realCtrl);
    if (!initPromise) {
      initPromise = loadTourControllerMod().then((mod) => {
        if (disposed) return null;
        const ctrl = mod.createTourController(hooks);
        realCtrl = ctrl;
        if (latestSteps.length > 0) ctrl.setSteps(latestSteps);
        if (hoverFocusPaused) ctrl.setHoverFocusPaused(true);
        ctrl.subscribeProgress((stepProgress, overallProgress) => {
          for (const listener of progressListeners) {
            listener({ stepProgress, overallProgress });
          }
        });
        return ctrl;
      });
    }
    return initPromise;
  };

  return {
    setSteps(steps) {
      latestSteps = steps;
      realCtrl?.setSteps(steps);
    },
    play(startIndex) {
      if (realCtrl) realCtrl.play(startIndex);
      else void ensureCtrl().then((c) => c?.play(startIndex));
    },
    pause(reason) {
      realCtrl?.pause(reason);
    },
    resume() {
      if (realCtrl) realCtrl.resume();
      else void ensureCtrl().then((c) => c?.resume());
    },
    toggle() {
      if (realCtrl) realCtrl.toggle();
      else void ensureCtrl().then((c) => c?.toggle());
    },
    next() {
      if (realCtrl) realCtrl.next();
      else void ensureCtrl().then((c) => c?.next());
    },
    prev() {
      if (realCtrl) realCtrl.prev();
      else void ensureCtrl().then((c) => c?.prev());
    },
    jumpTo(index) {
      if (realCtrl) realCtrl.jumpTo(index);
      else void ensureCtrl().then((c) => c?.jumpTo(index));
    },
    stop() {
      realCtrl?.stop();
    },
    notifySlgRenderDone(status) {
      realCtrl?.notifySlgRenderDone(status);
    },
    setHoverFocusPaused(paused) {
      hoverFocusPaused = paused;
      realCtrl?.setHoverFocusPaused(paused);
    },
    getSnapshot() {
      return realCtrl ? realCtrl.getSnapshot() : idleSnapshot;
    },
    subscribeProgress(listener) {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      progressListeners.clear();
      realCtrl?.dispose();
      realCtrl = null;
    },
  };
}

registerV2Engines({
  extractAutoPinsFromPdfDocument: async (doc, title) => {
    const mod = await loadAutoPinnerMod();
    return mod.extractAutoPinsFromPdfDocument(
      doc as Parameters<typeof mod.extractAutoPinsFromPdfDocument>[0],
      title ? { title } : undefined,
    );
  },
  extractAutoPinsFromSvg: async (sanitizedSvg, title) => {
    const mod = await loadAutoPinnerMod();
    return mod.extractAutoPinsFromSvg(sanitizedSvg, title);
  },
  extractAutoPinsFromCanvas: async (canvas, title) => {
    const mod = await loadAutoPinnerMod();
    return mod.extractAutoPinsFromCanvas(canvas, title);
  },
  createTourController: (hooks): TourControllerLike => createLazyTourController(hooks),
  computeAttentionSplitMetrics: (input) => computeAttentionSplitMetrics(input),
  generateInteractiveHtmlBundleAsync: async (payload) => {
    const gen = await loadInteractiveHtmlBundleGenerator();
    return gen(payload);
  },
  studyEngine: {
    buildPinQuizQuestions: (exhibit) =>
      exhibit.pins.map((pin) => ({
        id: `quiz_${pin.id}`,
        pinId: pin.id,
        pinIndex: pin.index,
        promptScript: pin.signingScript,
        hintTitle: pin.title,
        metricsLabel: pin.metricsLabel,
      })),
    buildGlossaryFlashcardsAsync: (exhibit) => buildRichGlossaryFlashcards(exhibit),
    evaluatePinAttempt: (expectedPinId, chosenPinId) => ({
      correct: expectedPinId === chosenPinId,
    }),
    loadProgress: loadPersistedStudyProgress,
    saveProgress: savePersistedStudyProgress,
  },
  deckStore: {
    loadCustomExhibits: async () => {
      const mod = await loadDeckStoreMod();
      return (await mod.deckStore.listCustomExhibits()) as unknown as StoredCustomExhibitRecord[];
    },
    saveCustomExhibit: async (record) => {
      const mod = await loadDeckStoreMod();
      return mod.deckStore.saveCustomExhibit(
        record as Parameters<typeof mod.deckStore.saveCustomExhibit>[0],
      );
    },
    deleteCustomExhibit: async (id) => {
      const mod = await loadDeckStoreMod();
      return mod.deckStore.deleteCustomExhibit(id);
    },
    loadExhibitPatches: async () => {
      const mod = await loadDeckStoreMod();
      return (await mod.deckStore.listExhibitPatches()) as unknown as StoredExhibitPatchRecord[];
    },
    saveExhibitPatch: async (patch) => {
      const mod = await loadDeckStoreMod();
      return mod.deckStore.saveExhibitPatch(
        patch as Parameters<typeof mod.deckStore.saveExhibitPatch>[0],
      );
    },
    loadPdfBuffer: async (exhibitId) => {
      const mod = await loadDeckStoreMod();
      const rec = await mod.deckStore.getCustomExhibit(exhibitId);
      return rec?.pdfBuffer ?? null;
    },
    loadEditToken: async (deckId) => {
      const mod = await loadDeckStoreMod();
      return mod.deckStore.getEditToken(deckId);
    },
    saveEditToken: async (deckId, editToken) => {
      const mod = await loadDeckStoreMod();
      return mod.deckStore.setEditToken(deckId, editToken);
    },
    compactDeckForCloud: async (exhibit, threads) => {
      const mod = await loadDeckStoreMod();
      const res = await mod.compactDeckForCloud(
        exhibit,
        threads as Parameters<typeof mod.compactDeckForCloud>[1],
      );
      return {
        deck: res.deck as unknown as CloudDeckPayloadLike,
        payloadBytes: res.payloadBytes,
        compacted: res.compacted,
        usedSchematicFallback: res.usedSchematicFallback,
      } satisfies CompactionResultLike;
    },
    publishCloudDeck: async (params) => {
      const mod = await loadDeckStoreMod();
      const res = await mod.publishCloudDeck({
        apiBaseUrl: params.apiBaseUrl,
        deck: params.deck as Parameters<typeof mod.publishCloudDeck>[0]['deck'],
        deckId: params.deckId,
        editToken: params.editToken,
        initialThreads: params.initialThreads,
        fetchFn: params.fetchFn,
      });
      return res as unknown as PublishCloudDeckResultLike;
    },
    fetchCloudDeck: async (params) => {
      const mod = await loadDeckStoreMod();
      try {
        const res = await mod.fetchCloudDeck(params);
        return res as unknown as FetchCloudDeckResultLike;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404) return null;
        throw err;
      }
    },
    postPinThread: async (params) => {
      const mod = await loadDeckStoreMod();
      const res = await mod.postPinThread(params);
      return res as unknown as PostPinThreadResultLike;
    },
    serializeDeckFileV2Async: async (exhibit, threads) => {
      const mod = await loadDeckStoreMod();
      return mod.serializeDeckFileV2(
        exhibit,
        threads as Parameters<typeof mod.serializeDeckFileV2>[1],
      );
    },
    parseAndValidateDeckFileV2Async: async (rawJson): Promise<ParsedDeckFileResultLike> => {
      const mod = await loadDeckStoreMod();
      const parsed = mod.parseAndValidateDeckFileV2(rawJson);
      if (!parsed.ok) {
        return {
          ok: false,
          error: parsed.message,
          blockedByGuardrail: parsed.code === 'prohibited_domain',
        };
      }
      return {
        ok: true,
        deck: parsed.file.deck as unknown as CloudDeckPayloadLike,
        threads: [...parsed.threads],
      };
    },
  },
});

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  );
}
