import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';
import { createSightlineLiveAdapter } from './engine/live-adapter';
import { createV2EngineBundle } from './engine/v2-bundle';
import { registerSightlineEngine } from './state/engine-bridge';
import {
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

// Wire real W3-B live engine suite (WebGL2 AlphaCompositor, WhipClient, SessionFsm,
// SampleStream, GazeRefiner, KaraokeTts, BundleExporter) into the UI bridge.
registerSightlineEngine(createSightlineLiveAdapter());

// Wire real Sightline v1.2 browser-side engines (PDF/SVG/Raster Auto-Pinner,
// Zero-Rerender Guided Tour FSM, IndexedDB + Cryptographic editToken Cloud Deck Store,
// Tight Pin-Adjacent Saccade Comparator, Zero-JS Interactive HTML Player, and Deaf Study Engine).
const v2 = createV2EngineBundle();

registerV2Engines({
  extractAutoPinsFromPdfDocument: (doc, title) =>
    v2.extractAutoPinsFromPdfDocument(
      doc as Parameters<typeof v2.extractAutoPinsFromPdfDocument>[0],
      title ? { title } : undefined,
    ),
  extractAutoPinsFromSvg: (sanitizedSvg, title) =>
    v2.extractAutoPinsFromSvg(sanitizedSvg, title),
  extractAutoPinsFromCanvas: (canvas, title) =>
    v2.extractAutoPinsFromCanvas(canvas, title),
  createTourController: (hooks): TourControllerLike => {
    const ctrl = v2.createTourController(hooks);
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
  computeAttentionSplitMetrics: (input) => v2.computeAttentionSplitMetrics(input),
  generateInteractiveHtmlBundle: (payload) => v2.generateInteractiveHtmlBundle(payload),
  studyEngine: {
    buildPinQuizQuestions: (exhibit) => {
      const quiz = v2.createSpatialPinQuiz(exhibit);
      const snap = quiz.getSnapshot();
      return snap.questions.map((q) => ({
        id: q.questionId,
        pinId: q.targetPinId,
        pinIndex: q.targetPinIndex,
        promptScript: q.promptScript,
        hintTitle: q.targetPinTitle,
        metricsLabel: q.metricsLabel,
      }));
    },
    buildGlossaryFlashcards: (exhibit) => {
      const cards = v2.buildGlossaryFlashcards(exhibit);
      return cards.map((c) => ({
        id: c.id,
        term: c.term,
        aslGloss: c.aslContext,
        definition: c.definition,
        relatedPinId: c.relatedPinId ?? undefined,
        relatedPinTitle: c.relatedPinTitle ?? undefined,
      }));
    },
    evaluatePinAttempt: (expectedPinId, chosenPinId) => ({
      correct: expectedPinId === chosenPinId,
    }),
  },
  deckStore: {
    loadCustomExhibits: async () =>
      (await v2.deckStore.listCustomExhibits()) as unknown as StoredCustomExhibitRecord[],
    saveCustomExhibit: async (record) =>
      v2.deckStore.saveCustomExhibit(
        record as Parameters<typeof v2.deckStore.saveCustomExhibit>[0],
      ),
    deleteCustomExhibit: async (id) => v2.deckStore.deleteCustomExhibit(id),
    loadExhibitPatches: async () =>
      (await v2.deckStore.listExhibitPatches()) as unknown as StoredExhibitPatchRecord[],
    saveExhibitPatch: async (patch) =>
      v2.deckStore.saveExhibitPatch(
        patch as Parameters<typeof v2.deckStore.saveExhibitPatch>[0],
      ),
    loadPdfBuffer: async (exhibitId) => {
      const rec = await v2.deckStore.getCustomExhibit(exhibitId);
      return rec?.pdfBuffer ?? null;
    },
    loadEditToken: async (deckId) => v2.deckStore.getEditToken(deckId),
    saveEditToken: async (deckId, editToken) => v2.deckStore.setEditToken(deckId, editToken),
    compactDeckForCloud: async (exhibit, threads) => {
      const res = await v2.compactDeckForCloud(
        exhibit,
        threads as Parameters<typeof v2.compactDeckForCloud>[1],
      );
      return {
        deck: res.deck as unknown as CloudDeckPayloadLike,
        payloadBytes: res.payloadBytes,
        compacted: res.compacted,
        usedSchematicFallback: res.usedSchematicFallback,
      } satisfies CompactionResultLike;
    },
    publishCloudDeck: async (params) => {
      const res = await v2.publishCloudDeck({
        apiBaseUrl: params.apiBaseUrl,
        deck: params.deck as Parameters<typeof v2.publishCloudDeck>[0]['deck'],
        deckId: params.deckId,
        editToken: params.editToken,
        initialThreads: params.initialThreads,
        fetchFn: params.fetchFn,
      });
      return res as unknown as PublishCloudDeckResultLike;
    },
    fetchCloudDeck: async (params) => {
      try {
        const res = await v2.fetchCloudDeck(params);
        return res as unknown as FetchCloudDeckResultLike;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404) return null;
        throw err;
      }
    },
    postPinThread: async (params) => {
      const res = await v2.postPinThread(params);
      return res as unknown as PostPinThreadResultLike;
    },
    serializeDeckFileV2: (exhibit, threads) =>
      v2.serializeDeckFileV2(
        exhibit,
        threads as Parameters<typeof v2.serializeDeckFileV2>[1],
      ),
    parseAndValidateDeckFileV2: (rawJson): ParsedDeckFileResultLike => {
      const parsed = v2.parseAndValidateDeckFileV2(rawJson);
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
      <App />
    </StrictMode>,
  );
}
