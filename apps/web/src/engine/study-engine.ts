import { deckStore } from "./deck-store";

export const STUDY_PROGRESS_META_KEY = "studyProgress.v1";
export const STUDY_PROGRESS_DB_NAME = "sightline-study-v1";
export const STUDY_PROGRESS_DB_VERSION = 1;
export const STUDY_PROGRESS_STORE_NAME = "progress";
export const STUDY_PROGRESS_LS_PREFIX = "sightline-study-v1:";

export interface StudyProgressSnapshot {
  exhibitId: string;
  bestQuizScore: number;
  quizTotal: number;
  masteredCardIds: string[];
  updatedAt: number;
}

export interface StudyProgressIoOptions {
  readonly indexedDB?: IDBFactory | null;
  readonly localStorage?: Storage | null;
}

export interface GlossaryLookupEntry {
  readonly term?: string;
  readonly gloss?: string;
  readonly aslGloss?: string;
  readonly definition: string;
}

export type GlossaryLookupRecord = Readonly<Record<string, GlossaryLookupEntry>>;

export interface MinimalStudyPinInput {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  readonly script?: string;
  readonly signingScript?: string;
  readonly summary?: string;
  readonly x?: number;
  readonly y?: number;
  readonly metricsLabel?: string;
  readonly glossaryTerms?: readonly string[];
}

export interface MinimalStudyExhibitInput {
  readonly id: string;
  readonly title: string;
  readonly shortLabel?: string;
  readonly subtitle?: string;
  readonly glossary?: readonly string[];
  readonly pins: readonly MinimalStudyPinInput[];
}

export interface GlossaryFlashcardItem {
  readonly id: string;
  readonly exhibitId: string;
  readonly term: string;
  readonly aslGloss: string;
  readonly definition: string;
  readonly aslContext: string;
  readonly aslSignPrompt: string;
  readonly relatedPinId: string;
  readonly relatedPinIndex: number | null;
  readonly relatedPinTitle: string;
  readonly metricsLabel?: string;
  readonly mastered: boolean;
}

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
  readonly aslGloss: string;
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
  readonly glossaryLookup?: GlossaryLookupRecord;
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
  pins: readonly MinimalStudyPinInput[],
): MinimalStudyPinInput | null {
  const lower = term.toLowerCase();

  // Priority 1: explicit match in pin.glossaryTerms
  for (const pin of pins) {
    if ((pin.glossaryTerms ?? []).some((t) => t.trim().toLowerCase() === lower)) {
      return pin;
    }
  }

  // Priority 2: substring match in title, summary, or signingScript/script
  for (const pin of pins) {
    const haystack = `${pin.title} ${pin.summary ?? ""} ${pin.signingScript ?? ""} ${pin.script ?? ""}`.toLowerCase();
    if (haystack.includes(lower)) {
      return pin;
    }
  }

  return null;
}

function deriveFallbackAslGloss(term: string): string {
  const cleanWords = term
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s-]/g, "")
    .trim();
  if (!cleanWords) {
    return "TERM · EXHIBIT CONCEPT";
  }
  if (cleanWords.length <= 6 && !cleanWords.includes(" ") && !cleanWords.includes("-")) {
    return `fs-${cleanWords.split("").join("-")} · DOMAIN TERM`;
  }
  return `${cleanWords} · EXHIBIT CONCEPT`;
}

function findGlossaryLookupEntry(
  term: string,
  lookup: GlossaryLookupRecord | undefined,
): GlossaryLookupEntry | null {
  if (!lookup) return null;
  const direct = lookup[term];
  if (direct) return direct;
  const lower = term.trim().toLowerCase();
  for (const [key, entry] of Object.entries(lookup)) {
    if (key.trim().toLowerCase() === lower) return entry;
    if (entry.term && entry.term.trim().toLowerCase() === lower) return entry;
  }
  return null;
}

function isMasteredListArg(
  arg: unknown,
): arg is ReadonlySet<string> | readonly string[] {
  return arg instanceof Set || Array.isArray(arg);
}

export function buildGlossaryFlashcards(
  exhibit: StudyExhibitInput,
  masteredCardIds?: ReadonlySet<string> | readonly string[],
): AslFlashcard[];
export function buildGlossaryFlashcards(
  exhibit: MinimalStudyExhibitInput,
  glossaryLookup: GlossaryLookupRecord,
  masteredCardIds?: ReadonlySet<string> | readonly string[],
): GlossaryFlashcardItem[];
export function buildGlossaryFlashcards(
  exhibit: StudyExhibitInput | MinimalStudyExhibitInput,
  secondArg?: ReadonlySet<string> | readonly string[] | GlossaryLookupRecord,
  thirdArg?: ReadonlySet<string> | readonly string[],
): Array<AslFlashcard | GlossaryFlashcardItem> {
  const hasLookup = secondArg !== undefined && !isMasteredListArg(secondArg);
  const glossaryLookup: GlossaryLookupRecord | undefined = hasLookup
    ? (secondArg as GlossaryLookupRecord)
    : undefined;
  const rawMastered = hasLookup ? thirdArg : (secondArg as ReadonlySet<string> | readonly string[] | undefined);
  const masteredSet =
    rawMastered instanceof Set ? rawMastered : new Set<string>(rawMastered ?? []);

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

  for (const term of exhibit.glossary ?? []) {
    addTerm(term);
  }
  for (const pin of exhibit.pins) {
    for (const term of pin.glossaryTerms ?? []) {
      addTerm(term);
    }
  }

  // When a caller provides a minimal exhibit (without explicit glossary arrays) alongside glossaryLookup,
  // derive relevant terms from the lookup matched against the exhibit/pins (or all entries for exhibit-scoped maps).
  if (orderedTerms.length === 0 && glossaryLookup) {
    const entries = Object.entries(glossaryLookup);
    const exhibitHaystack = [
      exhibit.title,
      exhibit.subtitle ?? "",
      ...exhibit.pins.map(
        (p) =>
          `${p.title} ${p.summary ?? ""} ${p.signingScript ?? ""} ${"script" in p && typeof p.script === "string" ? p.script : ""}`,
      ),
    ]
      .join(" ")
      .toLowerCase();

    const matched: string[] = [];
    const unmatched: string[] = [];
    for (const [key, entry] of entries) {
      const displayTerm = (entry.term?.trim() || key.trim());
      if (!displayTerm) continue;
      if (
        exhibitHaystack.includes(displayTerm.toLowerCase()) ||
        exhibitHaystack.includes(key.trim().toLowerCase())
      ) {
        matched.push(displayTerm);
      } else {
        unmatched.push(displayTerm);
      }
    }

    for (const t of matched) addTerm(t);
    // Include remaining entries if the lookup is exhibit-scoped (<=20 entries) or if none matched textually
    if (entries.length <= 20 || matched.length === 0) {
      for (const t of unmatched.slice(0, entries.length <= 20 ? unmatched.length : 8)) {
        addTerm(t);
      }
    }
  }

  const fallbackPin = exhibit.pins[0] ?? null;

  return orderedTerms.map((rawTerm) => {
    const lookupEntry = findGlossaryLookupEntry(rawTerm, glossaryLookup);
    const term = lookupEntry?.term?.trim() || rawTerm;
    const cardId = `fc:${exhibit.id}:${slugifyToken(term)}`;
    const relatedPin = findRelatedPinForTerm(term, exhibit.pins) ?? findRelatedPinForTerm(rawTerm, exhibit.pins);
    const resolvedGloss =
      (lookupEntry?.gloss ?? lookupEntry?.aslGloss)?.trim() || deriveFallbackAslGloss(term);

    if (relatedPin) {
      const hasCoords =
        typeof relatedPin.x === "number" &&
        Number.isFinite(relatedPin.x) &&
        typeof relatedPin.y === "number" &&
        Number.isFinite(relatedPin.y);
      const contextBits = [
        `Pin ${relatedPin.index}: ${relatedPin.title}`,
        ...(hasCoords ? [`${describeSpatialRegion(relatedPin.x!, relatedPin.y!)} region`] : []),
        ...(relatedPin.metricsLabel ? [relatedPin.metricsLabel] : []),
      ];
      const pinScript = (relatedPin.signingScript ?? relatedPin.script ?? "").trim();
      const pinSummary = (relatedPin.summary ?? "").trim();
      const definition =
        lookupEntry?.definition.trim() || pinSummary || pinScript || `Key visual concept for ${relatedPin.title}.`;

      return {
        id: cardId,
        exhibitId: exhibit.id,
        term,
        aslGloss: resolvedGloss,
        definition,
        aslContext: contextBits.join(" · "),
        aslSignPrompt: pinScript || pinSummary || `${term}. ${definition}`,
        relatedPinId: relatedPin.id,
        relatedPinIndex: relatedPin.index,
        relatedPinTitle: relatedPin.title,
        ...(relatedPin.metricsLabel ? { metricsLabel: relatedPin.metricsLabel } : {}),
        mastered: masteredSet.has(cardId),
      };
    }

    const fallbackDef =
      lookupEntry?.definition.trim() ||
      exhibit.subtitle?.trim() ||
      `Key domain vocabulary term from ${exhibit.title}.`;

    return {
      id: cardId,
      exhibitId: exhibit.id,
      term,
      aslGloss: resolvedGloss,
      definition: fallbackDef,
      aslContext: `${exhibit.shortLabel?.trim() || exhibit.title} · Exhibit glossary term`,
      aslSignPrompt: `${term}. ${fallbackDef}`,
      relatedPinId: hasLookup ? (fallbackPin?.id ?? "") : null,
      relatedPinIndex: hasLookup ? (fallbackPin?.index ?? null) : null,
      relatedPinTitle: hasLookup ? (fallbackPin?.title ?? "") : null,
      mastered: masteredSet.has(cardId),
    };
  });
}

export function createAslFlashcardDeck(
  exhibit: StudyExhibitInput,
  options: CreateFlashcardDeckOptions = {},
): AslFlashcardDeckController {
  const masteredSet = new Set<string>(options.masteredCardIds ?? []);
  let cards: AslFlashcard[] = options.glossaryLookup
    ? buildGlossaryFlashcards(exhibit, options.glossaryLookup, masteredSet)
    : buildGlossaryFlashcards(exhibit, masteredSet);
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

// ---------------------------------------------------------------------------
// Direct Exhibit Progress Persistence (IndexedDB "sightline-study-v1" + localStorage fallback)
// ---------------------------------------------------------------------------

const memoryStudyProgressFallback = new Map<string, StudyProgressSnapshot>();

function normalizeStudyProgressSnapshot(raw: unknown): StudyProgressSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const exhibitId = typeof obj["exhibitId"] === "string" ? obj["exhibitId"].trim() : "";
  if (!exhibitId) return null;
  const updatedRaw = obj["updatedAt"];
  const updatedAt =
    typeof updatedRaw === "number" && Number.isFinite(updatedRaw) && updatedRaw > 0
      ? Math.floor(updatedRaw)
      : Date.now();
  return {
    exhibitId,
    bestQuizScore: normalizeNonNegInt(obj["bestQuizScore"]),
    quizTotal: normalizeNonNegInt(obj["quizTotal"]),
    masteredCardIds: normalizeStringArray(obj["masteredCardIds"]),
    updatedAt,
  };
}

function resolveIdbFactory(options?: StudyProgressIoOptions): IDBFactory | null {
  if (options && "indexedDB" in options) {
    return options.indexedDB ?? null;
  }
  try {
    return typeof globalThis !== "undefined" && globalThis.indexedDB
      ? globalThis.indexedDB
      : null;
  } catch {
    return null;
  }
}

function resolveLocalStorage(options?: StudyProgressIoOptions): Storage | null {
  if (options && "localStorage" in options) {
    return options.localStorage ?? null;
  }
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function openStudyProgressDb(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(STUDY_PROGRESS_DB_NAME, STUDY_PROGRESS_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STUDY_PROGRESS_STORE_NAME)) {
        db.createObjectStore(STUDY_PROGRESS_STORE_NAME, { keyPath: "exhibitId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open sightline-study-v1 IndexedDB"));
    req.onblocked = () => reject(new Error("sightline-study-v1 IndexedDB open blocked"));
  });
}

function readFromStudyIdb(
  idb: IDBFactory,
  exhibitId: string,
): Promise<StudyProgressSnapshot | null> {
  return openStudyProgressDb(idb).then(
    (db) =>
      new Promise<StudyProgressSnapshot | null>((resolve, reject) => {
        try {
          const tx = db.transaction(STUDY_PROGRESS_STORE_NAME, "readonly");
          const store = tx.objectStore(STUDY_PROGRESS_STORE_NAME);
          const req = store.get(exhibitId);
          req.onsuccess = () => {
            const parsed = normalizeStudyProgressSnapshot(req.result);
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            resolve(parsed);
          };
          req.onerror = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            reject(req.error ?? new Error("IndexedDB read error"));
          };
        } catch (err) {
          try {
            db.close();
          } catch {
            // Ignore close errors
          }
          reject(err);
        }
      }),
  );
}

function writeToStudyIdb(
  idb: IDBFactory,
  snapshot: StudyProgressSnapshot,
): Promise<void> {
  return openStudyProgressDb(idb).then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        try {
          const tx = db.transaction(STUDY_PROGRESS_STORE_NAME, "readwrite");
          const store = tx.objectStore(STUDY_PROGRESS_STORE_NAME);
          const req = store.put(snapshot);
          tx.oncomplete = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            resolve();
          };
          tx.onerror = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            reject(tx.error ?? req.error ?? new Error("IndexedDB write error"));
          };
          tx.onabort = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            reject(tx.error ?? new Error("IndexedDB write aborted"));
          };
        } catch (err) {
          try {
            db.close();
          } catch {
            // Ignore close errors
          }
          reject(err);
        }
      }),
  );
}

/**
 * Loads persisted study progress for an exhibit from IndexedDB (`sightline-study-v1`),
 * automatically falling back to `localStorage` (and safe in-memory store when headless).
 */
export async function loadStudyProgress(
  exhibitId: string,
  options?: StudyProgressIoOptions,
): Promise<StudyProgressSnapshot | null> {
  const cleanId = exhibitId.trim();
  if (!cleanId) return null;

  const idb = resolveIdbFactory(options);
  if (idb) {
    try {
      const fromIdb = await readFromStudyIdb(idb, cleanId);
      if (fromIdb) return fromIdb;
    } catch {
      // Fall through cleanly to localStorage fallback
    }
  }

  const ls = resolveLocalStorage(options);
  if (ls) {
    try {
      const raw = ls.getItem(`${STUDY_PROGRESS_LS_PREFIX}${cleanId}`);
      if (raw) {
        const parsed = normalizeStudyProgressSnapshot(JSON.parse(raw));
        if (parsed) return parsed;
      }
    } catch {
      // Corrupted JSON or blocked localStorage returns null / falls back cleanly
    }
  }

  if (!idb && !ls) {
    const cached = memoryStudyProgressFallback.get(cleanId);
    if (cached) {
      return {
        ...cached,
        masteredCardIds: [...cached.masteredCardIds],
      };
    }
  }

  return null;
}

/**
 * Saves study progress for an exhibit to IndexedDB (`sightline-study-v1`),
 * automatically falling back to `localStorage` (and safe in-memory store when headless).
 */
export async function saveStudyProgress(
  snapshot: StudyProgressSnapshot,
  options?: StudyProgressIoOptions,
): Promise<void> {
  const normalized = normalizeStudyProgressSnapshot(snapshot);
  if (!normalized) return;

  const idb = resolveIdbFactory(options);
  if (idb) {
    try {
      await writeToStudyIdb(idb, normalized);
      return;
    } catch {
      // Fall through cleanly to localStorage fallback
    }
  }

  const ls = resolveLocalStorage(options);
  if (ls) {
    try {
      ls.setItem(
        `${STUDY_PROGRESS_LS_PREFIX}${normalized.exhibitId}`,
        JSON.stringify(normalized),
      );
      return;
    } catch {
      // Fall through to in-memory fallback if storage quota or privacy mode rejects writes
    }
  }

  memoryStudyProgressFallback.set(normalized.exhibitId, {
    ...normalized,
    masteredCardIds: [...normalized.masteredCardIds],
  });
}

export function clearMemoryStudyProgressFallback(): void {
  memoryStudyProgressFallback.clear();
}
