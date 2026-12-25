import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { computeAttentionSplitMetrics } from './engine/attention-metrics';
import { createTourController } from './engine/tour-controller';
import {
  buildRichGlossaryFlashcards,
  loadPersistedStudyProgress,
  savePersistedStudyProgress,
} from './state/study-slice';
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
  type TourControllerLike,
} from './state/v2-engine-registry';

// Mandate #4: Keep initial index.js < 220 kB raw by dynamically importing heavy optional
// browser engines (auto-pinner, bundle-exporter, study-engine, deck-store) on demand.
let deckStoreModulePromise: Promise<typeof import('./engine/deck-store')> | null = null;
let autoPinnerModulePromise: Promise<typeof import('./engine/auto-pinner')> | null = null;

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
  createTourController: (hooks): TourControllerLike => {
    const ctrl = createTourController(hooks);
    return {
      setSteps: (steps) => ctrl.setSteps(steps),
      play: (startIndex) => ctrl.play(startIndex),
      pause: (reason) => ctrl.pause(reason),
      resume: () => ctrl.resume(),
      toggle: () => ctrl.toggle(),
      next: () => ctrl.next(),
      prev: () => ctrl.prev(),
      jumpTo: (index) => ctrl.jumpTo(index),
      stop: () => ctrl.stop(),
      notifySlgRenderDone: (status) => ctrl.notifySlgRenderDone(status),
      setHoverFocusPaused: (paused) => ctrl.setHoverFocusPaused(paused),
      getSnapshot: () => ctrl.getSnapshot(),
      subscribeProgress: (listener) =>
        ctrl.subscribeProgress((stepProgress, overallProgress) =>
          listener({ stepProgress, overallProgress }),
        ),
      dispose: () => ctrl.dispose(),
    };
  },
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
