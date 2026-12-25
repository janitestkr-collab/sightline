import {
  computeAttentionSplitMetrics,
  computeLegacyPipRect,
  computeVisualAngleDeg,
} from "./attention-metrics";
import {
  clusterPdfPageTextItems,
  extractAutoPinsFromCanvas,
  extractAutoPinsFromPdfDocument,
  extractAutoPinsFromRaster,
  extractAutoPinsFromSvg,
  synthesizeAslReadyScript,
} from "./auto-pinner";
import { generateStandaloneHtmlBundle } from "./bundle-exporter";
import {
  cloudDeckPayloadToExhibit,
  compactDeckForCloud,
  createDeckStore,
  deckStore,
  exhibitToCloudDeckPayload,
  fetchCloudDeck,
  parseAndValidateDeckFileV2,
  postPinThread,
  publishCloudDeck,
  serializeDeckFileV2,
  type CreateDeckStoreOptions,
  type SightlineDeckStore,
} from "./deck-store";
import {
  buildGlossaryFlashcards,
  createAslFlashcardDeck,
  createSpatialPinQuiz,
  createStudyEngine,
  type SightlineStudyEngine,
} from "./study-engine";
import {
  computeTourStepDurationMs,
  createTourController,
} from "./tour-controller";

export interface SightlineV2Engines {
  readonly extractAutoPinsFromPdfDocument: typeof extractAutoPinsFromPdfDocument;
  readonly extractAutoPinsFromSvg: typeof extractAutoPinsFromSvg;
  readonly extractAutoPinsFromRaster: typeof extractAutoPinsFromRaster;
  readonly extractAutoPinsFromCanvas: typeof extractAutoPinsFromCanvas;
  readonly clusterPdfPageTextItems: typeof clusterPdfPageTextItems;
  readonly synthesizeAslReadyScript: typeof synthesizeAslReadyScript;
  readonly createTourController: typeof createTourController;
  readonly computeTourStepDurationMs: typeof computeTourStepDurationMs;
  readonly deckStore: SightlineDeckStore;
  readonly compactDeckForCloud: typeof compactDeckForCloud;
  readonly publishCloudDeck: typeof publishCloudDeck;
  readonly fetchCloudDeck: typeof fetchCloudDeck;
  readonly postPinThread: typeof postPinThread;
  readonly serializeDeckFileV2: typeof serializeDeckFileV2;
  readonly parseAndValidateDeckFileV2: typeof parseAndValidateDeckFileV2;
  readonly exhibitToCloudDeckPayload: typeof exhibitToCloudDeckPayload;
  readonly cloudDeckPayloadToExhibit: typeof cloudDeckPayloadToExhibit;
  readonly computeAttentionSplitMetrics: typeof computeAttentionSplitMetrics;
  readonly computeLegacyPipRect: typeof computeLegacyPipRect;
  readonly computeVisualAngleDeg: typeof computeVisualAngleDeg;
  readonly generateInteractiveHtmlBundle: typeof generateStandaloneHtmlBundle;
  readonly studyEngine: SightlineStudyEngine;
  readonly createStudyEngine: typeof createStudyEngine;
  readonly createSpatialPinQuiz: typeof createSpatialPinQuiz;
  readonly createAslFlashcardDeck: typeof createAslFlashcardDeck;
  readonly buildGlossaryFlashcards: typeof buildGlossaryFlashcards;
}

export interface CreateV2EngineBundleOptions {
  readonly deckStoreOptions?: CreateDeckStoreOptions;
}

/**
 * Unified Sightline v2.0 browser-side engine bundle for one-call coordinator registration
 * in apps/web/src/main.tsx (registerV2Engines(createV2EngineBundle())).
 */
export function createV2EngineBundle(
  options: CreateV2EngineBundleOptions = {},
): SightlineV2Engines {
  const store = options.deckStoreOptions
    ? createDeckStore(options.deckStoreOptions)
    : deckStore;
  const studyEngine = createStudyEngine(store);

  return {
    extractAutoPinsFromPdfDocument,
    extractAutoPinsFromSvg,
    extractAutoPinsFromRaster,
    extractAutoPinsFromCanvas,
    clusterPdfPageTextItems,
    synthesizeAslReadyScript,
    createTourController,
    computeTourStepDurationMs,
    deckStore: store,
    compactDeckForCloud,
    publishCloudDeck,
    fetchCloudDeck,
    postPinThread,
    serializeDeckFileV2,
    parseAndValidateDeckFileV2,
    exhibitToCloudDeckPayload,
    cloudDeckPayloadToExhibit,
    computeAttentionSplitMetrics,
    computeLegacyPipRect,
    computeVisualAngleDeg,
    generateInteractiveHtmlBundle: generateStandaloneHtmlBundle,
    studyEngine,
    createStudyEngine,
    createSpatialPinQuiz,
    createAslFlashcardDeck,
    buildGlossaryFlashcards,
  };
}
