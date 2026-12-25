import { describe, expect, it } from "vitest";
import { createV2EngineBundle } from "../v2-bundle";

describe("v2-bundle: createV2EngineBundle() coordinator registration contract", () => {
  it("exposes all five v2 engines and required §6.2 coordinator wiring signatures", async () => {
    const bundle = createV2EngineBundle({
      deckStoreOptions: { indexedDB: null, localStorage: null },
    });

    expect(typeof bundle.extractAutoPinsFromPdfDocument).toBe("function");
    expect(typeof bundle.extractAutoPinsFromSvg).toBe("function");
    expect(typeof bundle.extractAutoPinsFromRaster).toBe("function");
    expect(typeof bundle.extractAutoPinsFromCanvas).toBe("function");
    expect(typeof bundle.createTourController).toBe("function");
    expect(typeof bundle.computeAttentionSplitMetrics).toBe("function");
    expect(typeof bundle.generateInteractiveHtmlBundle).toBe("function");
    expect(typeof bundle.deckStore.init).toBe("function");
    expect(typeof bundle.deckStore.saveCustomExhibit).toBe("function");
    expect(typeof bundle.deckStore.saveDirtyCustomExhibits).toBe("function");
    expect(typeof bundle.deckStore.renameCustomExhibit).toBe("function");
    expect(typeof bundle.deckStore.getEditToken).toBe("function");
    expect(typeof bundle.deckStore.setEditToken).toBe("function");
    expect(typeof bundle.deckStore.compactDeckForCloud).toBe("function");
    expect(typeof bundle.deckStore.publishCloudDeck).toBe("function");
    expect(typeof bundle.deckStore.fetchCloudDeck).toBe("function");
    expect(typeof bundle.deckStore.postPinThread).toBe("function");
    expect(typeof bundle.deckStore.serializeDeckFileV2).toBe("function");
    expect(typeof bundle.deckStore.parseAndValidateDeckFileV2).toBe("function");
    expect(typeof bundle.studyEngine.createQuizSession).toBe("function");
    expect(typeof bundle.studyEngine.createFlashcardDeck).toBe("function");
    expect(typeof bundle.createStudyEngine).toBe("function");
    expect(typeof bundle.createSpatialPinQuiz).toBe("function");
    expect(typeof bundle.createAslFlashcardDeck).toBe("function");
    expect(typeof bundle.buildGlossaryFlashcards).toBe("function");

    const tour = bundle.createTourController({
      onActivateStep: () => {},
      onStateChange: () => {},
      isLiveSlgActive: () => false,
    });
    expect(typeof tour.subscribeProgress).toBe("function");
    tour.dispose();

    await bundle.deckStore.init();
    expect(bundle.deckStore.isUsingFallback()).toBe(true);
  });
});
