import { describe, expect, it } from "vitest";
import { createDeckStore } from "../deck-store";
import {
  STUDY_PROGRESS_DB_NAME,
  STUDY_PROGRESS_LS_PREFIX,
  STUDY_PROGRESS_META_KEY,
  STUDY_PROGRESS_STORE_NAME,
  buildGlossaryFlashcards,
  clearMemoryStudyProgressFallback,
  createAslFlashcardDeck,
  createSpatialPinQuiz,
  createStudyEngine,
  describeSpatialRegion,
  loadStudyProgress,
  saveStudyProgress,
  type StudyExhibitInput,
  type StudyProgressSnapshot,
} from "../study-engine";

const SAMPLE_EXHIBIT: StudyExhibitInput = {
  id: "jwst-optics",
  title: "James Webb Space Telescope 18-Segment Optical Path",
  shortLabel: "JWST Optics",
  subtitle: "Gold-coated beryllium mirror array and five-layer Kapton sunshield.",
  glossary: [
    "JWST",
    "Primary Mirror",
    "Beryllium",
    "Secondary Mirror",
    "Kapton Sunshield",
  ],
  pins: [
    {
      id: "jwst-primary",
      index: 1,
      title: "18-Segment Gold Primary Mirror",
      summary: "Eighteen hexagonal beryllium mirror segments collect faint infrared light.",
      signingScript:
        "Eighteen hexagonal beryllium mirror segments coated in gold collect faint infrared light.",
      x: 0.32,
      y: 0.36,
      radius: 0.14,
      metricsLabel: "6.5 m aperture",
      glossaryTerms: ["Primary Mirror", "Beryllium", "JWST"],
    },
    {
      id: "jwst-secondary",
      index: 2,
      title: "Tripod Secondary Mirror",
      summary: "Three carbon struts hold the convex secondary mirror forward to fold the beam.",
      signingScript:
        "Three carbon-composite struts hold the secondary mirror forward to fold infrared light backward.",
      x: 0.11,
      y: 0.44,
      radius: 0.11,
      metricsLabel: "0.74 m convex fold",
      glossaryTerms: ["Secondary Mirror", "STScI"],
    },
    {
      id: "jwst-sunshield",
      index: 3,
      title: "5-Layer Kapton Sunshield",
      summary: "Five tensioned Kapton membranes block solar heat to keep optics near 40 kelvin.",
      signingScript:
        "Five tensioned Kapton membranes radiate solar heat sideways so optics remain cryogenic.",
      x: 0.31,
      y: 0.72,
      radius: 0.14,
      metricsLabel: "21 m thermal barrier",
      glossaryTerms: ["Kapton Sunshield", "NASA"],
    },
  ],
};

describe("study-engine: Spatial Pin Check Quiz", () => {
  it("tracks signed prompt presentation, accuracy, streak, progressive hints, mastery, and completion", () => {
    const quiz = createSpatialPinQuiz(SAMPLE_EXHIBIT);
    const initial = quiz.getSnapshot();

    expect(initial.status).toBe("active");
    expect(initial.totalQuestions).toBe(3);
    expect(initial.currentQuestion?.targetPinId).toBe("jwst-primary");
    expect(initial.currentQuestion?.promptScript).toContain("beryllium mirror segments");
    expect(initial.accuracyPercent).toBe(0);
    expect(initial.streak).toBe(0);
    expect(initial.exhibitMasteryPercent).toBe(0);

    // Question 1: correct on first try
    const r1 = quiz.submitPinChoice("jwst-primary");
    expect(r1.correct).toBe(true);
    expect(r1.snapshot.streak).toBe(1);
    expect(r1.snapshot.bestStreak).toBe(1);
    expect(r1.snapshot.accuracyPercent).toBe(100);
    expect(r1.snapshot.masteredPinIds).toEqual(["jwst-primary"]);
    expect(r1.snapshot.exhibitMasteryPercent).toBe(33);

    // Repeating click on already-correct question does not inflate attempts/streak
    const repeat = quiz.submitPinChoice("jwst-primary");
    expect(repeat.correct).toBe(true);
    expect(repeat.snapshot.totalAttempts).toBe(1);
    expect(repeat.snapshot.streak).toBe(1);

    // Question 2: wrong attempt -> resets streak, then progressive 2-level hints
    quiz.nextQuestion();
    const wrong = quiz.submitPinChoice("jwst-sunshield");
    expect(wrong.correct).toBe(false);
    expect(wrong.snapshot.streak).toBe(0);
    expect(wrong.snapshot.bestStreak).toBe(1);
    expect(wrong.snapshot.accuracyPercent).toBe(50);
    expect(wrong.snapshot.currentQuestion?.wrongPinIds).toEqual(["jwst-sunshield"]);

    const hint1 = quiz.requestHint();
    expect(hint1.level).toBe(1);
    expect(hint1.hintsUsed).toBe(1);
    expect(hint1.text).toContain("Secondary Mirror");

    const hint2 = quiz.requestHint();
    expect(hint2.level).toBe(2);
    expect(hint2.hintsUsed).toBe(2);
    expect(hint2.text).toContain("Tripod Secondary Mirror");
    expect(hint2.text).toContain(describeSpatialRegion(0.11, 0.44));

    // Hint level caps at 2 without double-counting hintsUsed
    const hint3 = quiz.requestHint();
    expect(hint3.level).toBe(2);
    expect(hint3.hintsUsed).toBe(2);

    // Resolve Q2 via direct normalized diagram click inside spotlight radius
    const clickHit = quiz.submitDiagramClick(0.12, 0.45);
    expect(clickHit.correct).toBe(true);
    expect(clickHit.feedback.usedHint).toBe(true);
    expect(clickHit.snapshot.streak).toBe(1);
    expect(clickHit.snapshot.accuracyPercent).toBe(67); // 2/3

    // Question 3: miss outside any pin radius, then hit correctly to complete run
    quiz.nextQuestion();
    const missEmpty = quiz.submitDiagramClick(0.92, 0.1);
    expect(missEmpty.correct).toBe(false);
    expect(missEmpty.feedback.selectedPinId).toBeNull();
    expect(missEmpty.snapshot.streak).toBe(0);

    const finalHit = quiz.submitPinChoice("jwst-sunshield");
    expect(finalHit.correct).toBe(true);
    expect(finalHit.snapshot.status).toBe("completed");
    expect(finalHit.snapshot.exhibitMasteryPercent).toBe(100);
    expect(finalHit.snapshot.masteredPinIds).toHaveLength(3);
    expect(quiz.getExhibitProgress().completedQuizRuns).toBe(1);
  });

  it("supports seeded shuffle, skipQuestion, onlyUnmastered focus rounds, and resetMastery", () => {
    const quizA = createSpatialPinQuiz(SAMPLE_EXHIBIT, { shuffle: true, seed: 42 });
    const quizB = createSpatialPinQuiz(SAMPLE_EXHIBIT, { shuffle: true, seed: 42 });
    expect(quizA.getSnapshot().questions.map((q) => q.targetPinId)).toEqual(
      quizB.getSnapshot().questions.map((q) => q.targetPinId),
    );

    const quiz = createSpatialPinQuiz(SAMPLE_EXHIBIT);
    quiz.submitPinChoice("jwst-primary"); // master pin 1
    quiz.nextQuestion();
    const afterSkip = quiz.skipQuestion(); // skip pin 2
    expect(afterSkip.currentIndex).toBe(2);
    expect(afterSkip.streak).toBe(0);

    // Restart focusing ONLY on unmastered pins (pin 2 & pin 3)
    const focused = quiz.restart({ onlyUnmastered: true });
    expect(focused.totalQuestions).toBe(2);
    expect(focused.questions.map((q) => q.targetPinId)).toEqual([
      "jwst-secondary",
      "jwst-sunshield",
    ]);

    // Reset mastery restores full deck at 0% mastery
    const resetSnap = quiz.restart({ resetMastery: true });
    expect(resetSnap.totalQuestions).toBe(3);
    expect(resetSnap.exhibitMasteryPercent).toBe(0);
    expect(resetSnap.masteredPinIds).toEqual([]);
  });
});

describe("study-engine: ASL Glossary Flashcard Deck", () => {
  it("builds deduplicated cards grounded in exhibit pins and supports flip, shuffle, mastery, and unmastered filtering", () => {
    const built = buildGlossaryFlashcards(SAMPLE_EXHIBIT);
    // 5 exhibit glossary terms + 2 pin-only terms (STScI, NASA) = 7 unique cards
    expect(built).toHaveLength(7);
    const primaryCard = built.find((c) => c.term === "Primary Mirror");
    expect(primaryCard?.relatedPinId).toBe("jwst-primary");
    expect(primaryCard?.definition).toContain("hexagonal beryllium");
    expect(primaryCard?.aslContext).toContain("Pin 1: 18-Segment Gold Primary Mirror");
    expect(primaryCard?.aslSignPrompt).toContain("gold");

    const deck = createAslFlashcardDeck(SAMPLE_EXHIBIT);
    expect(deck.getSnapshot().totalCount).toBe(7);
    expect(deck.getSnapshot().isFlipped).toBe(false);
    expect(deck.getSnapshot().masteryPercent).toBe(0);

    // Flip front -> back -> front
    expect(deck.flip().isFlipped).toBe(true);
    expect(deck.flip().isFlipped).toBe(false);

    // Next/prev navigation resets flip state and wraps cleanly
    deck.flip();
    const afterNext = deck.next();
    expect(afterNext.currentIndex).toBe(1);
    expect(afterNext.isFlipped).toBe(false);
    expect(deck.prev().currentIndex).toBe(0);
    expect(deck.prev().currentIndex).toBe(6); // wraps to end

    // Deterministic seeded shuffle preserves all cards and resets to index 0
    const shuffled1 = deck.shuffle(1337);
    const order1 = shuffled1.allCards.map((c) => c.id);
    const deckCopy = createAslFlashcardDeck(SAMPLE_EXHIBIT, { shuffle: true, seed: 1337 });
    expect(deckCopy.getSnapshot().allCards.map((c) => c.id)).toEqual(order1);
    expect(shuffled1.currentIndex).toBe(0);
    expect(shuffled1.isFlipped).toBe(false);

    // Mark mastered & filter unmastered
    const firstId = shuffled1.currentCard!.id;
    const afterMaster = deck.markMastered(firstId, true);
    expect(afterMaster.masteredCount).toBe(1);
    expect(afterMaster.masteryPercent).toBe(Math.round((1 / 7) * 100));

    const unmasteredView = deck.setFilterMode("unmastered");
    expect(unmasteredView.visibleCards).toHaveLength(6);
    expect(unmasteredView.visibleCards.some((c) => c.id === firstId)).toBe(false);

    // Mastering all remaining cards handles empty unmastered view gracefully
    for (const card of unmasteredView.visibleCards) {
      deck.markMastered(card.id, true);
    }
    const completed = deck.getSnapshot();
    expect(completed.allMastered).toBe(true);
    expect(completed.masteryPercent).toBe(100);
    expect(completed.visibleCards).toHaveLength(0);
    expect(completed.currentCard).toBeNull();
    // Safe no-ops on empty filtered deck
    expect(deck.flip().isFlipped).toBe(false);
    expect(deck.next().currentCard).toBeNull();

    // Switching back to "all" shows all 7 cards mastered; resetMastery clears all
    expect(deck.setFilterMode("all").visibleCards).toHaveLength(7);
    const afterReset = deck.resetMastery();
    expect(afterReset.masteredCount).toBe(0);
    expect(afterReset.allMastered).toBe(false);
  });
});

describe("study-engine: deckStore meta persistence", () => {
  it("persists quiz mastery and flashcard mastery cleanly in deckStore meta and rehydrates across sessions without cross-clobbering", async () => {
    const store = createDeckStore({ indexedDB: null, localStorage: null });
    await store.init();

    const engine = createStudyEngine(store);

    // Session 1: complete part of the pin quiz
    const quiz1 = await engine.createQuizSession(SAMPLE_EXHIBIT);
    quiz1.submitPinChoice("jwst-primary");
    quiz1.nextQuestion();
    quiz1.requestHint();
    quiz1.submitPinChoice("jwst-secondary");
    await quiz1.flush();

    // Session 1: master 2 flashcards on the SAME exhibit
    const deck1 = await engine.createFlashcardDeck(SAMPLE_EXHIBIT);
    const card0 = deck1.getSnapshot().allCards[0]!;
    const card1 = deck1.getSnapshot().allCards[1]!;
    deck1.markMastered(card0.id, true);
    deck1.markMastered(card1.id, true);
    await deck1.flush();

    // Verify raw meta persistence in deckStore
    const rawMeta = await store.getMeta<{ schemaVersion: number; exhibits: Record<string, unknown> }>(
      STUDY_PROGRESS_META_KEY,
    );
    expect(rawMeta?.schemaVersion).toBe(1);
    expect(rawMeta?.exhibits["jwst-optics"]).toBeDefined();

    // Rehydrate fresh sessions from a brand-new StudyEngine instance over the same deckStore
    const engineReloaded = createStudyEngine(store);
    const persisted = await engineReloaded.getExhibitProgress("jwst-optics");
    expect(persisted.masteredPinIds).toEqual(["jwst-primary", "jwst-secondary"]);
    expect(persisted.masteredCardIds).toEqual([card0.id, card1.id]);
    expect(persisted.bestStreak).toBe(2);
    expect(persisted.totalHintsUsed).toBe(1);

    const quiz2 = await engineReloaded.createQuizSession(SAMPLE_EXHIBIT, {
      onlyUnmastered: true,
    });
    expect(quiz2.getSnapshot().totalQuestions).toBe(1);
    expect(quiz2.getSnapshot().currentQuestion?.targetPinId).toBe("jwst-sunshield");

    const deck2 = await engineReloaded.createFlashcardDeck(SAMPLE_EXHIBIT, {
      filterMode: "unmastered",
    });
    expect(deck2.getSnapshot().masteredCount).toBe(2);
    expect(deck2.getSnapshot().visibleCards).toHaveLength(5);

    // Corrupted meta value falls back safely to empty store without throwing
    await store.setMeta(STUDY_PROGRESS_META_KEY, "corrupted-payload");
    const safeRecovered = await engineReloaded.loadAllProgress();
    expect(safeRecovered).toEqual({ schemaVersion: 1, exhibits: {} });
  });
});

describe("study-engine: v1.3 gloss-aware flashcards & direct IDB/localStorage persistence", () => {
  it("builds real ASL gloss flashcards from minimal exhibit + glossaryLookup without leaking pin coordinates into aslGloss", () => {
    const minimalExhibit = {
      id: "noaa-lightning",
      title: "NOAA Lightning Physics",
      pins: [
        {
          id: "noaa-p1",
          index: 1,
          title: "Charge Separation",
          script: "Updrafts lift positive ice crystals while negative charge collects at the base.",
        },
        {
          id: "noaa-p2",
          index: 2,
          title: "Stepped Leader",
          script: "A stepped leader branches downward in fifty-meter bursts toward the ground.",
        },
      ],
    };

    const lookup = {
      "Charge Separation": {
        term: "Charge Separation",
        gloss: "ELECTRIC PLUS TOP-CLOUD / MINUS BOTTOM-CLOUD SEPARATE",
        definition: "Updrafts separate positive ice crystals aloft from negative charge at the cloud base.",
      },
      "Stepped Leader": {
        term: "Stepped Leader",
        gloss: "LIGHTNING BRANCH STEP-DOWN FAST TO-GROUND",
        definition: "Branching negative channel stepping downward in 50-meter bursts.",
      },
    };

    const cards = buildGlossaryFlashcards(minimalExhibit, lookup);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.aslGloss).toBe("ELECTRIC PLUS TOP-CLOUD / MINUS BOTTOM-CLOUD SEPARATE");
    expect(cards[0]!.aslGloss).not.toContain("Pin 1:");
    expect(cards[0]!.definition).toContain("positive ice crystals");
    expect(cards[0]!.relatedPinId).toBe("noaa-p1");
    expect(cards[0]!.relatedPinTitle).toBe("Charge Separation");
    expect(cards[0]!.aslContext).toBe("Pin 1: Charge Separation");

    expect(cards[1]!.aslGloss).toBe("LIGHTNING BRANCH STEP-DOWN FAST TO-GROUND");
    expect(cards[1]!.relatedPinId).toBe("noaa-p2");

    // Also supports GLOSSARY_TERM_NOTES shape ({ aslGloss, definition }) with full StudyExhibitInput
    const enriched = buildGlossaryFlashcards(SAMPLE_EXHIBIT, {
      "Primary Mirror": {
        aslGloss: "18 GOLD HEXAGON MAIN MIRROR",
        definition: "Eighteen gold-coated hexagonal beryllium mirror segments.",
      },
    });
    const pm = enriched.find((c) => c.term === "Primary Mirror");
    expect(pm?.aslGloss).toBe("18 GOLD HEXAGON MAIN MIRROR");
    expect(pm?.definition).toBe("Eighteen gold-coated hexagonal beryllium mirror segments.");
  });

  it("persists and reloads StudyProgressSnapshot via IndexedDB sightline-study-v1 and falls back seamlessly to localStorage", async () => {
    clearMemoryStudyProgressFallback();

    // 1. Mock IndexedDB path
    const idbRecords = new Map<string, StudyProgressSnapshot>();
    let openedDbName = "";
    let createdStoreName = "";

    const fakeIdb = {
      open: (name: string) => {
        openedDbName = name;
        const req: Record<string, unknown> = {};
        const db = {
          objectStoreNames: { contains: () => false },
          createObjectStore: (storeName: string) => {
            createdStoreName = storeName;
            return {};
          },
          transaction: (_storeName: string, _mode: string) => {
            const tx: Record<string, unknown> = {};
            return {
              objectStore: () => ({
                get: (key: string) => {
                  const getReq: Record<string, unknown> = { result: idbRecords.get(key) };
                  queueMicrotask(() => {
                    (getReq["onsuccess"] as (() => void) | undefined)?.();
                  });
                  return getReq;
                },
                put: (val: StudyProgressSnapshot) => {
                  idbRecords.set(val.exhibitId, { ...val, masteredCardIds: [...val.masteredCardIds] });
                  const putReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    (tx["oncomplete"] as (() => void) | undefined)?.();
                  });
                  return putReq;
                },
              }),
              set oncomplete(fn: () => void) {
                tx["oncomplete"] = fn;
              },
              set onerror(fn: () => void) {
                tx["onerror"] = fn;
              },
              set onabort(fn: () => void) {
                tx["onabort"] = fn;
              },
            };
          },
          close: () => {},
        };
        queueMicrotask(() => {
          req["result"] = db;
          (req["onupgradeneeded"] as (() => void) | undefined)?.();
          (req["onsuccess"] as (() => void) | undefined)?.();
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    const snap: StudyProgressSnapshot = {
      exhibitId: "jwst-optics",
      bestQuizScore: 3,
      quizTotal: 4,
      masteredCardIds: ["fc:jwst-optics:jwst", "fc:jwst-optics:primary-mirror", "fc:jwst-optics:jwst"],
      updatedAt: 1735100000000,
    };

    await saveStudyProgress(snap, { indexedDB: fakeIdb, localStorage: null });
    expect(openedDbName).toBe(STUDY_PROGRESS_DB_NAME);
    expect(createdStoreName).toBe(STUDY_PROGRESS_STORE_NAME);

    const loadedIdb = await loadStudyProgress("jwst-optics", { indexedDB: fakeIdb, localStorage: null });
    expect(loadedIdb).toEqual({
      exhibitId: "jwst-optics",
      bestQuizScore: 3,
      quizTotal: 4,
      masteredCardIds: ["fc:jwst-optics:jwst", "fc:jwst-optics:primary-mirror"],
      updatedAt: 1735100000000,
    });
    expect(await loadStudyProgress("missing-exhibit", { indexedDB: fakeIdb, localStorage: null })).toBeNull();

    // 2. localStorage fallback when IndexedDB is unavailable or fails
    const lsMap = new Map<string, string>();
    const fakeLs = {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMap.set(k, v);
      },
      removeItem: (k: string) => {
        lsMap.delete(k);
      },
      clear: () => lsMap.clear(),
      key: () => null,
      length: 0,
    } as unknown as Storage;

    const failingIdb = {
      open: () => {
        throw new Error("IDB blocked in private mode");
      },
    } as unknown as IDBFactory;

    await saveStudyProgress(
      {
        exhibitId: "noaa-lightning",
        bestQuizScore: 4,
        quizTotal: 4,
        masteredCardIds: ["fc:noaa-lightning:noaa"],
        updatedAt: 1735200000000,
      },
      { indexedDB: failingIdb, localStorage: fakeLs },
    );

    expect(lsMap.has(`${STUDY_PROGRESS_LS_PREFIX}noaa-lightning`)).toBe(true);
    const loadedLs = await loadStudyProgress("noaa-lightning", {
      indexedDB: null,
      localStorage: fakeLs,
    });
    expect(loadedLs).toEqual({
      exhibitId: "noaa-lightning",
      bestQuizScore: 4,
      quizTotal: 4,
      masteredCardIds: ["fc:noaa-lightning:noaa"],
      updatedAt: 1735200000000,
    });

    // Corrupted JSON in localStorage safely returns null
    lsMap.set(`${STUDY_PROGRESS_LS_PREFIX}corrupt`, "{bad-json");
    expect(await loadStudyProgress("corrupt", { indexedDB: null, localStorage: fakeLs })).toBeNull();

    // 3. In-memory fallback when both IDB and localStorage are unavailable
    await saveStudyProgress(
      {
        exhibitId: "dna-replication",
        bestQuizScore: 2,
        quizTotal: 4,
        masteredCardIds: ["fc:dna-replication:helicase"],
        updatedAt: 1735300000000,
      },
      { indexedDB: null, localStorage: null },
    );
    const loadedMem = await loadStudyProgress("dna-replication", {
      indexedDB: null,
      localStorage: null,
    });
    expect(loadedMem?.bestQuizScore).toBe(2);
    expect(loadedMem?.masteredCardIds).toEqual(["fc:dna-replication:helicase"]);
    clearMemoryStudyProgressFallback();
  });
});
