import { deckStore } from "./deck-store";

export const STUDY_PROGRESS_META_KEY = "studyProgress.v1";

export interface StudyMetaStorageLike {
  getMeta<T = unknown>(key: string): Promise<T | null>;
  setMeta(key: string, value: unknown): Promise<void>;
}

export interface StudyPinInput {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  readonly summary: string;
  readonly signingScript: string;
  readonly x: number;
  readonly y: number;
  readonly radius?: number;
  readonly metricsLabel?: string;
  readonly glossaryTerms?: readonly string[];
}

export interface StudyExhibitInput {
  readonly id: string;
  readonly title: string;
  readonly shortLabel?: string;
  readonly subtitle?: string;
  readonly glossary: readonly string[];
  readonly pins: readonly StudyPinInput[];
}

export interface ExhibitStudyProgressRecord {
  readonly exhibitId: string;
  readonly masteredPinIds: readonly string[];
  readonly masteredCardIds: readonly string[];
  readonly quizAttempts: number;
  readonly quizCorrect: number;
  readonly bestStreak: number;
  readonly totalHintsUsed: number;
  readonly completedQuizRuns: number;
  readonly updatedAtMs: number;
}

export interface PersistedStudyProgressStore {
  readonly schemaVersion: 1;
  readonly exhibits: Record<string, ExhibitStudyProgressRecord>;
}

export type PinQuizStatus = "idle" | "active" | "completed";
export type PinQuizQuestionStatus = "pending" | "correct" | "skipped";
export type PinQuizHintLevel = 0 | 1 | 2;

export interface PinQuizQuestion {
  readonly questionId: string;
  readonly targetPinId: string;
  readonly targetPinIndex: number;
  readonly targetPinTitle: string;
  readonly promptScript: string;
  readonly summary: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly metricsLabel?: string;
  readonly glossaryTerms: readonly string[];
  readonly status: PinQuizQuestionStatus;
  readonly attempts: number;
  readonly hintsUsed: number;
  readonly wrongPinIds: readonly string[];
}

export interface PinQuizAttemptFeedback {
  readonly correct: boolean;
  readonly selectedPinId: string | null;
  readonly expectedPinId: string;
  readonly message: string;
  readonly streak: number;
  readonly usedHint: boolean;
}

export interface PinQuizSnapshot {
  readonly exhibitId: string;
  readonly status: PinQuizStatus;
  readonly questions: readonly PinQuizQuestion[];
  readonly currentIndex: number;
  readonly currentQuestion: PinQuizQuestion | null;
  readonly totalQuestions: number;
  readonly answeredCorrectly: number;
  readonly totalAttempts: number;
  readonly accuracyPercent: number;
  readonly streak: number;
  readonly bestStreak: number;
  readonly hintsUsed: number;
  readonly currentHintLevel: PinQuizHintLevel;
  readonly currentHintText: string | null;
  readonly lastFeedback: PinQuizAttemptFeedback | null;
  readonly masteredPinIds: readonly string[];
  readonly exhibitMasteryPercent: number;
}

export interface PinQuizAttemptResult {
  readonly correct: boolean;
  readonly feedback: PinQuizAttemptFeedback;
  readonly snapshot: PinQuizSnapshot;
}

export interface PinQuizHintResult {
  readonly level: PinQuizHintLevel;
  readonly text: string | null;
  readonly hintsUsed: number;
  readonly snapshot: PinQuizSnapshot;
}

export interface CreatePinQuizOptions {
  readonly shuffle?: boolean;
  readonly seed?: number;
  readonly onlyUnmastered?: boolean;
  readonly initialProgress?: Partial<ExhibitStudyProgressRecord>;
  readonly onProgressChange?: (record: ExhibitStudyProgressRecord) => void;
  readonly flushFn?: () => Promise<void>;
}

export interface RestartPinQuizOptions {
  readonly shuffle?: boolean;
  readonly seed?: number;
  readonly onlyUnmastered?: boolean;
  readonly resetMastery?: boolean;
}

export interface SpatialPinQuizController {
  getSnapshot(): PinQuizSnapshot;
  submitPinChoice(pinId: string): PinQuizAttemptResult;
  submitDiagramClick(
    x: number,
    y: number,
    hitRadiusMultiplier?: number,
  ): PinQuizAttemptResult;
  requestHint(): PinQuizHintResult;
  nextQuestion(): PinQuizSnapshot;
  skipQuestion(): PinQuizSnapshot;
  restart(options?: RestartPinQuizOptions): PinQuizSnapshot;
  getExhibitProgress(): ExhibitStudyProgressRecord;
  flush(): Promise<void>;
}

export type FlashcardFilterMode = "all" | "unmastered";

export interface AslFlashcard {
  readonly id: string;
  readonly exhibitId: string;
  readonly term: string;
  readonly definition: string;
  readonly aslContext: string;
  readonly aslSignPrompt: string;
  readonly relatedPinId: string | null;
  readonly relatedPinIndex: number | null;
  readonly relatedPinTitle: string | null;
  readonly metricsLabel?: string;
  readonly mastered: boolean;
}

export interface FlashcardDeckSnapshot {
  readonly exhibitId: string;
  readonly allCards: readonly AslFlashcard[];
  readonly visibleCards: readonly AslFlashcard[];
  readonly currentIndex: number;
  readonly currentCard: AslFlashcard | null;
  readonly isFlipped: boolean;
  readonly filterMode: FlashcardFilterMode;
  readonly masteredCount: number;
  readonly totalCount: number;
  readonly masteryPercent: number;
  readonly allMastered: boolean;
}

export interface CreateFlashcardDeckOptions {
  readonly shuffle?: boolean;
  readonly seed?: number;
  readonly filterMode?: FlashcardFilterMode;
  readonly masteredCardIds?: readonly string[];
  readonly onMasteryChange?: (masteredCardIds: readonly string[]) => void;
  readonly flushFn?: () => Promise<void>;
}

export interface AslFlashcardDeckController {
  getSnapshot(): FlashcardDeckSnapshot;
  flip(): FlashcardDeckSnapshot;
  setFlipped(flipped: boolean): FlashcardDeckSnapshot;
  next(): FlashcardDeckSnapshot;
  prev(): FlashcardDeckSnapshot;
  jumpTo(index: number): FlashcardDeckSnapshot;
  shuffle(seed?: number): FlashcardDeckSnapshot;
  markMastered(cardId?: string, mastered?: boolean): FlashcardDeckSnapshot;
  toggleMastered(cardId?: string): FlashcardDeckSnapshot;
  setFilterMode(mode: FlashcardFilterMode): FlashcardDeckSnapshot;
  resetMastery(): FlashcardDeckSnapshot;
  getMasteredCardIds(): readonly string[];
  flush(): Promise<void>;
}

export interface SightlineStudyEngine {
  loadAllProgress(): Promise<PersistedStudyProgressStore>;
  getExhibitProgress(exhibitId: string): Promise<ExhibitStudyProgressRecord>;
  saveExhibitProgress(record: ExhibitStudyProgressRecord): Promise<void>;
  resetExhibitProgress(exhibitId: string): Promise<void>;
  clearAllProgress(): Promise<void>;
  createQuizSession(
    exhibit: StudyExhibitInput,
    options?: Omit<CreatePinQuizOptions, "initialProgress" | "onProgressChange" | "flushFn">,
  ): Promise<SpatialPinQuizController>;
  createFlashcardDeck(
    exhibit: StudyExhibitInput,
    options?: Omit<CreateFlashcardDeckOptions, "masteredCardIds" | "onMasteryChange" | "flushFn">,
  ): Promise<AslFlashcardDeckController>;
}

// ---------------------------------------------------------------------------
// Deterministic utilities
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleDeterministically<T>(
  items: readonly T[],
  seed?: number,
): T[] {
  const copy = [...items];
  const rand =
    typeof seed === "number" && Number.isFinite(seed)
      ? createMulberry32(Math.floor(seed))
      : Math.random;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export function describeSpatialRegion(x: number, y: number): string {
  const safeX = clamp(x, 0, 1);
  const safeY = clamp(y, 0, 1);
  const vBand = safeY < 0.36 ? "upper" : safeY > 0.64 ? "lower" : "middle";
  const hBand = safeX < 0.36 ? "left" : safeX > 0.64 ? "right" : "center";
  if (vBand === "middle" && hBand === "center") {
    return "center";
  }
  return `${vBand}-${hBand}`;
}

function slugifyToken(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "term";
}

function createEmptyExhibitProgress(exhibitId: string): ExhibitStudyProgressRecord {
  return {
    exhibitId,
    masteredPinIds: [],
    masteredCardIds: [],
    quizAttempts: 0,
    quizCorrect: 0,
    bestStreak: 0,
    totalHintsUsed: 0,
    completedQuizRuns: 0,
    updatedAtMs: 0,
  };
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeNonNegInt(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : 0;
}

function normalizePersistedStore(raw: unknown): PersistedStudyProgressStore {
  if (!raw || typeof raw !== "object") {
    return { schemaVersion: 1, exhibits: {} };
  }
  const obj = raw as Record<string, unknown>;
  const rawExhibits = obj["exhibits"];
  if (!rawExhibits || typeof rawExhibits !== "object") {
    return { schemaVersion: 1, exhibits: {} };
  }

  const exhibits: Record<string, ExhibitStudyProgressRecord> = {};
  for (const [exhibitId, value] of Object.entries(rawExhibits as Record<string, unknown>)) {
    if (!exhibitId.trim() || !value || typeof value !== "object") continue;
    const rec = value as Record<string, unknown>;
    exhibits[exhibitId] = {
      exhibitId,
      masteredPinIds: normalizeStringArray(rec["masteredPinIds"]),
      masteredCardIds: normalizeStringArray(rec["masteredCardIds"]),
      quizAttempts: normalizeNonNegInt(rec["quizAttempts"]),
      quizCorrect: normalizeNonNegInt(rec["quizCorrect"]),
      bestStreak: normalizeNonNegInt(rec["bestStreak"]),
      totalHintsUsed: normalizeNonNegInt(rec["totalHintsUsed"]),
      completedQuizRuns: normalizeNonNegInt(rec["completedQuizRuns"]),
      updatedAtMs: normalizeNonNegInt(rec["updatedAtMs"]),
    };
  }

  return { schemaVersion: 1, exhibits };
}

// ---------------------------------------------------------------------------
// (a) Spatial Pin Check Quiz
// ---------------------------------------------------------------------------

function buildQuestionFromPin(pin: StudyPinInput, orderIndex: number): PinQuizQuestion {
  const cleanScript =
    pin.signingScript.trim() || pin.summary.trim() || pin.title.trim();
  const cleanSummary = pin.summary.trim() || cleanScript;
  return {
    questionId: `q:${pin.id}:${orderIndex + 1}`,
    targetPinId: pin.id,
    targetPinIndex: pin.index,
    targetPinTitle: pin.title.trim() || `Pin ${pin.index}`,
    promptScript: cleanScript,
    summary: cleanSummary,
    x: clamp(pin.x, 0.05, 0.95),
    y: clamp(pin.y, 0.05, 0.95),
    radius:
      typeof pin.radius === "number" && Number.isFinite(pin.radius)
        ? clamp(pin.radius, 0.08, 0.24)
        : 0.13,
    ...(pin.metricsLabel ? { metricsLabel: pin.metricsLabel } : {}),
    glossaryTerms: [...(pin.glossaryTerms ?? [])].filter(Boolean),
    status: "pending",
    attempts: 0,
    hintsUsed: 0,
    wrongPinIds: [],
  };
}

function buildHintText(question: PinQuizQuestion, level: PinQuizHintLevel): string | null {
  if (level === 0) return null;
  const region = describeSpatialRegion(question.x, question.y);
  if (level === 1) {
    const clueParts: string[] = [];
    if (question.glossaryTerms.length > 0) {
      clueParts.push(`Key terms: ${question.glossaryTerms.slice(0, 3).join(", ")}`);
    }
    if (question.metricsLabel) {
      clueParts.push(`Detail: ${question.metricsLabel}`);
    }
    if (clueParts.length > 0) {
      return clueParts.join(" · ");
    }
    return `Look in the ${region} area of the diagram.`;
  }
  return `Target region: ${question.targetPinTitle} (${region} area of the diagram).`;
}

export function createSpatialPinQuiz(
  exhibit: StudyExhibitInput,
  options: CreatePinQuizOptions = {},
): SpatialPinQuizController {
  const validPins = exhibit.pins.filter((p) => Boolean(p && p.id));
  const validPinIds = new Set(validPins.map((p) => p.id));
  const pinById = new Map(validPins.map((p) => [p.id, p]));

  const masteredPinIds = new Set<string>(
    (options.initialProgress?.masteredPinIds ?? []).filter((id) => validPinIds.has(id)),
  );
  const preservedCardIds = [...(options.initialProgress?.masteredCardIds ?? [])];

  let lifetimeAttempts = normalizeNonNegInt(options.initialProgress?.quizAttempts);
  let lifetimeCorrect = normalizeNonNegInt(options.initialProgress?.quizCorrect);
  let lifetimeHints = normalizeNonNegInt(options.initialProgress?.totalHintsUsed);
  let bestStreak = normalizeNonNegInt(options.initialProgress?.bestStreak);
  let completedQuizRuns = normalizeNonNegInt(options.initialProgress?.completedQuizRuns);

  let questions: PinQuizQuestion[] = [];
  let status: PinQuizStatus = "idle";
  let currentIndex = 0;
  let answeredCorrectly = 0;
  let totalAttempts = 0;
  let streak = 0;
  let hintsUsed = 0;
  let currentHintLevel: PinQuizHintLevel = 0;
  let lastFeedback: PinQuizAttemptFeedback | null = null;

  const buildProgressRecord = (): ExhibitStudyProgressRecord => ({
    exhibitId: exhibit.id,
    masteredPinIds: Array.from(masteredPinIds),
    masteredCardIds: preservedCardIds,
    quizAttempts: lifetimeAttempts,
    quizCorrect: lifetimeCorrect,
    bestStreak,
    totalHintsUsed: lifetimeHints,
    completedQuizRuns,
    updatedAtMs: Date.now(),
  });

  const emitProgressChange = (): void => {
    options.onProgressChange?.(buildProgressRecord());
  };

  const initializeRound = (roundOpts: {
    readonly shuffle?: boolean;
    readonly seed?: number;
    readonly onlyUnmastered?: boolean;
  }): void => {
    let candidatePins = validPins;
    if (roundOpts.onlyUnmastered) {
      const unmastered = validPins.filter((p) => !masteredPinIds.has(p.id));
      candidatePins = unmastered.length > 0 ? unmastered : validPins;
    }

    const ordered = roundOpts.shuffle
      ? shuffleDeterministically(candidatePins, roundOpts.seed)
      : [...candidatePins];

    questions = ordered.map((pin, idx) => buildQuestionFromPin(pin, idx));
    status = questions.length > 0 ? "active" : "idle";
    currentIndex = 0;
    answeredCorrectly = 0;
    totalAttempts = 0;
    streak = 0;
    hintsUsed = 0;
    currentHintLevel = 0;
    lastFeedback = null;
  };

  initializeRound({
    shuffle: options.shuffle ?? false,
    seed: options.seed,
    onlyUnmastered: options.onlyUnmastered ?? false,
  });

  const getSnapshot = (): PinQuizSnapshot => {
    const currentQuestion =
      status === "active" && currentIndex >= 0 && currentIndex < questions.length
        ? (questions[currentIndex] ?? null)
        : null;
    const accuracyPercent =
      totalAttempts > 0 ? Math.round((answeredCorrectly / totalAttempts) * 100) : 0;
    const exhibitMasteryPercent =
      validPins.length > 0
        ? Math.round((masteredPinIds.size / validPins.length) * 100)
        : 0;

    return {
      exhibitId: exhibit.id,
      status,
      questions: questions.map((q) => ({
        ...q,
        glossaryTerms: [...q.glossaryTerms],
        wrongPinIds: [...q.wrongPinIds],
      })),
      currentIndex,
      currentQuestion: currentQuestion
        ? {
            ...currentQuestion,
            glossaryTerms: [...currentQuestion.glossaryTerms],
            wrongPinIds: [...currentQuestion.wrongPinIds],
          }
        : null,
      totalQuestions: questions.length,
      answeredCorrectly,
      totalAttempts,
      accuracyPercent,
      streak,
      bestStreak,
      hintsUsed,
      currentHintLevel,
      currentHintText: currentQuestion
        ? buildHintText(currentQuestion, currentHintLevel)
        : null,
      lastFeedback: lastFeedback ? { ...lastFeedback } : null,
      masteredPinIds: Array.from(masteredPinIds),
      exhibitMasteryPercent,
    };
  };

  const evaluateChoice = (selectedPinId: string | null): PinQuizAttemptResult => {
    const activeQ =
      status === "active" && currentIndex >= 0 && currentIndex < questions.length
        ? questions[currentIndex]
        : null;

    if (!activeQ) {
      const snap = getSnapshot();
      const emptyFeedback: PinQuizAttemptFeedback = {
        correct: false,
        selectedPinId,
        expectedPinId: "",
        message: "Quiz is not active.",
        streak,
        usedHint: false,
      };
      return { correct: false, feedback: emptyFeedback, snapshot: snap };
    }

    // If this question was already answered correctly, return stable positive feedback without double-counting
    if (activeQ.status === "correct") {
      const repeatFeedback: PinQuizAttemptFeedback = {
        correct: true,
        selectedPinId: activeQ.targetPinId,
        expectedPinId: activeQ.targetPinId,
        message: `Already verified: Pin ${activeQ.targetPinIndex} (${activeQ.targetPinTitle}).`,
        streak,
        usedHint: activeQ.hintsUsed > 0,
      };
      return {
        correct: true,
        feedback: repeatFeedback,
        snapshot: getSnapshot(),
      };
    }

    totalAttempts += 1;
    lifetimeAttempts += 1;
    const usedHint = activeQ.hintsUsed > 0;
    const isCorrect = selectedPinId === activeQ.targetPinId;

    if (isCorrect) {
      answeredCorrectly += 1;
      lifetimeCorrect += 1;
      streak += 1;
      if (streak > bestStreak) {
        bestStreak = streak;
      }
      masteredPinIds.add(activeQ.targetPinId);

      questions[currentIndex] = {
        ...activeQ,
        status: "correct",
        attempts: activeQ.attempts + 1,
      };

      const feedback: PinQuizAttemptFeedback = {
        correct: true,
        selectedPinId,
        expectedPinId: activeQ.targetPinId,
        message: `Correct! Pin ${activeQ.targetPinIndex}: ${activeQ.targetPinTitle}.`,
        streak,
        usedHint,
      };
      lastFeedback = feedback;

      // Mark run completed automatically if every question is now resolved and we are on the final step
      const allResolved = questions.every((q) => q.status !== "pending");
      if (allResolved && currentIndex === questions.length - 1) {
        status = "completed";
        completedQuizRuns += 1;
      }

      emitProgressChange();
      return { correct: true, feedback, snapshot: getSnapshot() };
    }

    streak = 0;
    const chosenPin = selectedPinId ? pinById.get(selectedPinId) : undefined;
    const wrongIds =
      selectedPinId && !activeQ.wrongPinIds.includes(selectedPinId)
        ? [...activeQ.wrongPinIds, selectedPinId]
        : activeQ.wrongPinIds;

    questions[currentIndex] = {
      ...activeQ,
      attempts: activeQ.attempts + 1,
      wrongPinIds: wrongIds,
    };

    const feedback: PinQuizAttemptFeedback = {
      correct: false,
      selectedPinId,
      expectedPinId: activeQ.targetPinId,
      message: chosenPin
        ? `Not Pin ${chosenPin.index} (${chosenPin.title}). Try another region or use a hint.`
        : "No diagram pin matched that location. Click directly on a spatial pin.",
      streak: 0,
      usedHint,
    };
    lastFeedback = feedback;
    emitProgressChange();
    return { correct: false, feedback, snapshot: getSnapshot() };
  };

  return {
    getSnapshot,

    submitPinChoice(pinId: string): PinQuizAttemptResult {
      return evaluateChoice(pinId.trim() || null);
    },

    submitDiagramClick(
      x: number,
      y: number,
      hitRadiusMultiplier = 1.0,
    ): PinQuizAttemptResult {
      const safeX = clamp(x, 0, 1);
      const safeY = clamp(y, 0, 1);
      const mult = clamp(hitRadiusMultiplier, 0.5, 2.0);

      let nearestPin: StudyPinInput | null = null;
      let nearestDist = Number.POSITIVE_INFINITY;

      for (const pin of validPins) {
        const dist = Math.hypot(safeX - pin.x, safeY - pin.y);
        const pinRadius =
          typeof pin.radius === "number" && Number.isFinite(pin.radius)
            ? clamp(pin.radius, 0.08, 0.24)
            : 0.13;
        if (dist <= pinRadius * mult && dist < nearestDist) {
          nearestDist = dist;
          nearestPin = pin;
        }
      }

      return evaluateChoice(nearestPin ? nearestPin.id : null);
    },

    requestHint(): PinQuizHintResult {
      const activeQ =
        status === "active" && currentIndex >= 0 && currentIndex < questions.length
          ? questions[currentIndex]
          : null;
      if (!activeQ) {
        return {
          level: 0,
          text: null,
          hintsUsed,
          snapshot: getSnapshot(),
        };
      }

      if (currentHintLevel < 2) {
        currentHintLevel = (currentHintLevel + 1) as PinQuizHintLevel;
        hintsUsed += 1;
        lifetimeHints += 1;
        questions[currentIndex] = {
          ...activeQ,
          hintsUsed: activeQ.hintsUsed + 1,
        };
        emitProgressChange();
      }

      const text = buildHintText(questions[currentIndex]!, currentHintLevel);
      return {
        level: currentHintLevel,
        text,
        hintsUsed,
        snapshot: getSnapshot(),
      };
    },

    nextQuestion(): PinQuizSnapshot {
      if (status !== "active" || questions.length === 0) {
        return getSnapshot();
      }
      if (currentIndex + 1 >= questions.length) {
        status = "completed";
        completedQuizRuns += 1;
        currentHintLevel = 0;
        emitProgressChange();
        return getSnapshot();
      }
      currentIndex += 1;
      currentHintLevel = 0;
      lastFeedback = null;
      return getSnapshot();
    },

    skipQuestion(): PinQuizSnapshot {
      if (status !== "active" || questions.length === 0) {
        return getSnapshot();
      }
      const activeQ = questions[currentIndex];
      if (activeQ && activeQ.status === "pending") {
        questions[currentIndex] = { ...activeQ, status: "skipped" };
        streak = 0;
      }
      if (currentIndex + 1 >= questions.length) {
        status = "completed";
        completedQuizRuns += 1;
        currentHintLevel = 0;
        lastFeedback = null;
        emitProgressChange();
        return getSnapshot();
      }
      currentIndex += 1;
      currentHintLevel = 0;
      lastFeedback = null;
      emitProgressChange();
      return getSnapshot();
    },

    restart(restartOpts: RestartPinQuizOptions = {}): PinQuizSnapshot {
      if (restartOpts.resetMastery) {
        masteredPinIds.clear();
        bestStreak = 0;
      }
      initializeRound({
        shuffle: restartOpts.shuffle ?? options.shuffle ?? false,
        seed: restartOpts.seed,
        onlyUnmastered: restartOpts.onlyUnmastered ?? false,
      });
      if (restartOpts.resetMastery) {
        emitProgressChange();
      }
      return getSnapshot();
    },

    getExhibitProgress: buildProgressRecord,

    async flush(): Promise<void> {
      if (options.flushFn) {
        await options.flushFn();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// (b) ASL Glossary Flashcard Deck
// ---------------------------------------------------------------------------

function findRelatedPinForTerm(
  term: string,
  pins: readonly StudyPinInput[],
): StudyPinInput | null {
  const lower = term.toLowerCase();

  // Priority 1: explicit match in pin.glossaryTerms
  for (const pin of pins) {
    if ((pin.glossaryTerms ?? []).some((t) => t.trim().toLowerCase() === lower)) {
      return pin;
    }
  }

  // Priority 2: substring match in title, summary, or signingScript
  for (const pin of pins) {
    const haystack = `${pin.title} ${pin.summary} ${pin.signingScript}`.toLowerCase();
    if (haystack.includes(lower)) {
      return pin;
    }
  }

  return null;
}

export function buildGlossaryFlashcards(
  exhibit: StudyExhibitInput,
  masteredCardIds?: ReadonlySet<string> | readonly string[],
): AslFlashcard[] {
  const masteredSet =
    masteredCardIds instanceof Set
      ? masteredCardIds
      : new Set<string>(masteredCardIds ?? []);

  const seenLower = new Set<string>();
  const orderedTerms: string[] = [];

  const addTerm = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    orderedTerms.push(trimmed);
  };

  for (const term of exhibit.glossary) {
    addTerm(term);
  }
  for (const pin of exhibit.pins) {
    for (const term of pin.glossaryTerms ?? []) {
      addTerm(term);
    }
  }

  return orderedTerms.map((term) => {
    const cardId = `fc:${exhibit.id}:${slugifyToken(term)}`;
    const relatedPin = findRelatedPinForTerm(term, exhibit.pins);

    if (relatedPin) {
      const region = describeSpatialRegion(relatedPin.x, relatedPin.y);
      const contextBits = [
        `Pin ${relatedPin.index}: ${relatedPin.title}`,
        `${region} region`,
        ...(relatedPin.metricsLabel ? [relatedPin.metricsLabel] : []),
      ];
      return {
        id: cardId,
        exhibitId: exhibit.id,
        term,
        definition: relatedPin.summary.trim() || relatedPin.signingScript.trim(),
        aslContext: contextBits.join(" · "),
        aslSignPrompt: relatedPin.signingScript.trim() || relatedPin.summary.trim(),
        relatedPinId: relatedPin.id,
        relatedPinIndex: relatedPin.index,
        relatedPinTitle: relatedPin.title,
        ...(relatedPin.metricsLabel ? { metricsLabel: relatedPin.metricsLabel } : {}),
        mastered: masteredSet.has(cardId),
      };
    }

    const fallbackDef =
      exhibit.subtitle?.trim() ||
      `Key domain vocabulary term from ${exhibit.title}.`;
    return {
      id: cardId,
      exhibitId: exhibit.id,
      term,
      definition: fallbackDef,
      aslContext: `${exhibit.shortLabel?.trim() || exhibit.title} · Exhibit glossary term`,
      aslSignPrompt: `${term}. ${fallbackDef}`,
      relatedPinId: null,
      relatedPinIndex: null,
      relatedPinTitle: null,
      mastered: masteredSet.has(cardId),
    };
  });
}

export function createAslFlashcardDeck(
  exhibit: StudyExhibitInput,
  options: CreateFlashcardDeckOptions = {},
): AslFlashcardDeckController {
  const masteredSet = new Set<string>(options.masteredCardIds ?? []);
  let cards: AslFlashcard[] = buildGlossaryFlashcards(exhibit, masteredSet);
  const validCardIds = new Set(cards.map((c) => c.id));
  for (const id of Array.from(masteredSet)) {
    if (!validCardIds.has(id)) {
      masteredSet.delete(id);
    }
  }

  if (options.shuffle) {
    cards = shuffleDeterministically(cards, options.seed);
  }

  let filterMode: FlashcardFilterMode = options.filterMode ?? "all";
  let currentIndex = 0;
  let isFlipped = false;

  const getVisibleCards = (): AslFlashcard[] =>
    filterMode === "unmastered"
      ? cards.filter((c) => !masteredSet.has(c.id))
      : cards;

  const clampCurrentIndex = (): void => {
    const visible = getVisibleCards();
    if (visible.length === 0) {
      currentIndex = 0;
    } else if (currentIndex >= visible.length) {
      currentIndex = visible.length - 1;
    } else if (currentIndex < 0) {
      currentIndex = 0;
    }
  };

  const syncCardMasteryFlags = (): void => {
    cards = cards.map((card) => ({
      ...card,
      mastered: masteredSet.has(card.id),
    }));
  };

  const emitMasteryChange = (): void => {
    options.onMasteryChange?.(Array.from(masteredSet));
  };

  const getSnapshot = (): FlashcardDeckSnapshot => {
    clampCurrentIndex();
    const visible = getVisibleCards();
    const totalCount = cards.length;
    const masteredCount = cards.filter((c) => c.mastered).length;
    const masteryPercent =
      totalCount > 0 ? Math.round((masteredCount / totalCount) * 100) : 0;

    return {
      exhibitId: exhibit.id,
      allCards: cards.map((c) => ({ ...c })),
      visibleCards: visible.map((c) => ({ ...c })),
      currentIndex,
      currentCard: visible[currentIndex] ? { ...visible[currentIndex]! } : null,
      isFlipped,
      filterMode,
      masteredCount,
      totalCount,
      masteryPercent,
      allMastered: totalCount > 0 && masteredCount === totalCount,
    };
  };

  return {
    getSnapshot,

    flip(): FlashcardDeckSnapshot {
      if (getVisibleCards().length > 0) {
        isFlipped = !isFlipped;
      }
      return getSnapshot();
    },

    setFlipped(flipped: boolean): FlashcardDeckSnapshot {
      isFlipped = Boolean(flipped) && getVisibleCards().length > 0;
      return getSnapshot();
    },

    next(): FlashcardDeckSnapshot {
      const visible = getVisibleCards();
      if (visible.length > 0) {
        currentIndex = (currentIndex + 1) % visible.length;
        isFlipped = false;
      }
      return getSnapshot();
    },

    prev(): FlashcardDeckSnapshot {
      const visible = getVisibleCards();
      if (visible.length > 0) {
        currentIndex = (currentIndex - 1 + visible.length) % visible.length;
        isFlipped = false;
      }
      return getSnapshot();
    },

    jumpTo(index: number): FlashcardDeckSnapshot {
      const visible = getVisibleCards();
      if (visible.length > 0 && Number.isFinite(index)) {
        currentIndex = clamp(Math.floor(index), 0, visible.length - 1);
        isFlipped = false;
      }
      return getSnapshot();
    },

    shuffle(seed?: number): FlashcardDeckSnapshot {
      cards = shuffleDeterministically(cards, seed);
      currentIndex = 0;
      isFlipped = false;
      return getSnapshot();
    },

    markMastered(cardId?: string, mastered = true): FlashcardDeckSnapshot {
      const visible = getVisibleCards();
      const targetId = cardId ?? visible[currentIndex]?.id;
      if (!targetId || !validCardIds.has(targetId)) {
        return getSnapshot();
      }

      if (mastered) {
        masteredSet.add(targetId);
      } else {
        masteredSet.delete(targetId);
      }

      syncCardMasteryFlags();
      if (filterMode === "unmastered") {
        isFlipped = false;
        clampCurrentIndex();
      }
      emitMasteryChange();
      return getSnapshot();
    },

    toggleMastered(cardId?: string): FlashcardDeckSnapshot {
      const visible = getVisibleCards();
      const targetId = cardId ?? visible[currentIndex]?.id;
      if (!targetId || !validCardIds.has(targetId)) {
        return getSnapshot();
      }
      return this.markMastered(targetId, !masteredSet.has(targetId));
    },

    setFilterMode(mode: FlashcardFilterMode): FlashcardDeckSnapshot {
      filterMode = mode === "unmastered" ? "unmastered" : "all";
      currentIndex = 0;
      isFlipped = false;
      return getSnapshot();
    },

    resetMastery(): FlashcardDeckSnapshot {
      masteredSet.clear();
      syncCardMasteryFlags();
      currentIndex = 0;
      isFlipped = false;
      emitMasteryChange();
      return getSnapshot();
    },

    getMasteredCardIds(): readonly string[] {
      return Array.from(masteredSet);
    },

    async flush(): Promise<void> {
      if (options.flushFn) {
        await options.flushFn();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Unified Persisted Study Engine (backed cleanly by deckStore meta)
// ---------------------------------------------------------------------------

export function createStudyEngine(
  store: StudyMetaStorageLike = deckStore,
): SightlineStudyEngine {
  // Serialize read-modify-write meta operations so rapid quiz/card updates never race
  let writeChain: Promise<void> = Promise.resolve();

  const enqueueWrite = (task: () => Promise<void>): Promise<void> => {
    const next = writeChain.then(task, task);
    writeChain = next.catch(() => {});
    return next;
  };

  const loadAllProgress = async (): Promise<PersistedStudyProgressStore> => {
    const raw = await store.getMeta<unknown>(STUDY_PROGRESS_META_KEY);
    return normalizePersistedStore(raw);
  };

  const getExhibitProgress = async (
    exhibitId: string,
  ): Promise<ExhibitStudyProgressRecord> => {
    const all = await loadAllProgress();
    return all.exhibits[exhibitId] ?? createEmptyExhibitProgress(exhibitId);
  };

  const mergeAndSaveExhibitProgress = async (
    exhibitId: string,
    updater: (current: ExhibitStudyProgressRecord) => ExhibitStudyProgressRecord,
  ): Promise<void> => {
    await enqueueWrite(async () => {
      const all = await loadAllProgress();
      const current = all.exhibits[exhibitId] ?? createEmptyExhibitProgress(exhibitId);
      const updated = updater(current);
      const nextStore: PersistedStudyProgressStore = {
        schemaVersion: 1,
        exhibits: {
          ...all.exhibits,
          [exhibitId]: {
            ...updated,
            exhibitId,
            updatedAtMs: updated.updatedAtMs || Date.now(),
          },
        },
      };
      await store.setMeta(STUDY_PROGRESS_META_KEY, nextStore);
    });
  };

  return {
    loadAllProgress,

    getExhibitProgress,

    async saveExhibitProgress(record: ExhibitStudyProgressRecord): Promise<void> {
      await mergeAndSaveExhibitProgress(record.exhibitId, () => ({
        ...record,
        masteredPinIds: normalizeStringArray(record.masteredPinIds),
        masteredCardIds: normalizeStringArray(record.masteredCardIds),
        updatedAtMs: record.updatedAtMs || Date.now(),
      }));
    },

    async resetExhibitProgress(exhibitId: string): Promise<void> {
      await enqueueWrite(async () => {
        const all = await loadAllProgress();
        const nextExhibits = { ...all.exhibits };
        delete nextExhibits[exhibitId];
        await store.setMeta(STUDY_PROGRESS_META_KEY, {
          schemaVersion: 1,
          exhibits: nextExhibits,
        } satisfies PersistedStudyProgressStore);
      });
    },

    async clearAllProgress(): Promise<void> {
      await enqueueWrite(async () => {
        await store.setMeta(STUDY_PROGRESS_META_KEY, {
          schemaVersion: 1,
          exhibits: {},
        } satisfies PersistedStudyProgressStore);
      });
    },

    async createQuizSession(exhibit, options = {}): Promise<SpatialPinQuizController> {
      const existing = await getExhibitProgress(exhibit.id);
      let pendingFlush: Promise<void> = Promise.resolve();

      return createSpatialPinQuiz(exhibit, {
        ...options,
        initialProgress: existing,
        onProgressChange: (quizRecord) => {
          pendingFlush = mergeAndSaveExhibitProgress(exhibit.id, (current) => ({
            ...current,
            masteredPinIds: quizRecord.masteredPinIds,
            quizAttempts: quizRecord.quizAttempts,
            quizCorrect: quizRecord.quizCorrect,
            bestStreak: quizRecord.bestStreak,
            totalHintsUsed: quizRecord.totalHintsUsed,
            completedQuizRuns: quizRecord.completedQuizRuns,
            updatedAtMs: quizRecord.updatedAtMs,
          }));
        },
        flushFn: async () => {
          await pendingFlush;
          await writeChain;
        },
      });
    },

    async createFlashcardDeck(exhibit, options = {}): Promise<AslFlashcardDeckController> {
      const existing = await getExhibitProgress(exhibit.id);
      let pendingFlush: Promise<void> = Promise.resolve();

      return createAslFlashcardDeck(exhibit, {
        ...options,
        masteredCardIds: existing.masteredCardIds,
        onMasteryChange: (masteredCardIds) => {
          pendingFlush = mergeAndSaveExhibitProgress(exhibit.id, (current) => ({
            ...current,
            masteredCardIds: [...masteredCardIds],
            updatedAtMs: Date.now(),
          }));
        },
        flushFn: async () => {
          await pendingFlush;
          await writeChain;
        },
      });
    },
  };
}
