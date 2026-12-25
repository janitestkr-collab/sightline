import { useCallback, useEffect, useState } from 'react';
import type { ExhibitAsset, StudyFlashcard, StudyProgressSnapshot } from './types';

export const STUDY_PROGRESS_STORAGE_KEY = 'studyProgress.v1';

interface StoredStudyProgressMap {
  schemaVersion: 1;
  exhibits: Record<string, StudyProgressSnapshot>;
}

function emptyProgress(exhibitId: string): StudyProgressSnapshot {
  return {
    exhibitId,
    masteredPinIds: [],
    masteredCardIds: [],
    quizAttempts: 0,
    quizCorrect: 0,
    bestStreak: 0,
    updatedAtMs: 0,
  };
}

function normalizeSnapshot(exhibitId: string, raw: unknown): StudyProgressSnapshot {
  if (!raw || typeof raw !== 'object') return emptyProgress(exhibitId);
  const rec = raw as Partial<StudyProgressSnapshot>;
  return {
    exhibitId,
    masteredPinIds: Array.isArray(rec.masteredPinIds)
      ? Array.from(new Set(rec.masteredPinIds.filter((v): v is string => typeof v === 'string')))
      : [],
    masteredCardIds: Array.isArray(rec.masteredCardIds)
      ? Array.from(new Set(rec.masteredCardIds.filter((v): v is string => typeof v === 'string')))
      : [],
    quizAttempts: typeof rec.quizAttempts === 'number' && rec.quizAttempts >= 0 ? rec.quizAttempts : 0,
    quizCorrect: typeof rec.quizCorrect === 'number' && rec.quizCorrect >= 0 ? rec.quizCorrect : 0,
    bestStreak: typeof rec.bestStreak === 'number' && rec.bestStreak >= 0 ? rec.bestStreak : 0,
    updatedAtMs: typeof rec.updatedAtMs === 'number' ? rec.updatedAtMs : 0,
  };
}

function readLocalFallback(exhibitId: string): StudyProgressSnapshot | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STUDY_PROGRESS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredStudyProgressMap>;
    const entry = parsed.exhibits?.[exhibitId];
    return entry ? normalizeSnapshot(exhibitId, entry) : null;
  } catch {
    return null;
  }
}

function writeLocalFallback(snapshot: StudyProgressSnapshot): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(STUDY_PROGRESS_STORAGE_KEY);
    const parsed: StoredStudyProgressMap = raw
      ? { schemaVersion: 1, exhibits: { ...(JSON.parse(raw)?.exhibits ?? {}) } }
      : { schemaVersion: 1, exhibits: {} };
    parsed.exhibits[snapshot.exhibitId] = snapshot;
    window.localStorage.setItem(STUDY_PROGRESS_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

/**
 * Lazy-loads study-engine.ts + deck-store.ts on demand so initial index.js never
 * bundles the 37 KB study engine until Study Mode is opened.
 */
export async function loadPersistedStudyProgress(
  exhibitId: string,
): Promise<StudyProgressSnapshot> {
  try {
    const [{ createStudyEngine }, { deckStore }] = await Promise.all([
      import('../engine/study-engine'),
      import('../engine/deck-store'),
    ]);
    const engine = createStudyEngine(deckStore);
    const rec = await engine.getExhibitProgress(exhibitId);
    if (
      rec.masteredPinIds.length > 0 ||
      rec.masteredCardIds.length > 0 ||
      rec.quizAttempts > 0
    ) {
      return {
        exhibitId,
        masteredPinIds: [...rec.masteredPinIds],
        masteredCardIds: [...rec.masteredCardIds],
        quizAttempts: rec.quizAttempts,
        quizCorrect: rec.quizCorrect,
        bestStreak: rec.bestStreak,
        updatedAtMs: rec.updatedAtMs,
      };
    }
  } catch {
    // Fall back to localStorage below when IDB is unavailable
  }
  return readLocalFallback(exhibitId) ?? emptyProgress(exhibitId);
}

export async function savePersistedStudyProgress(
  snapshot: StudyProgressSnapshot,
): Promise<void> {
  const stamped: StudyProgressSnapshot = {
    ...snapshot,
    updatedAtMs: Date.now(),
  };
  writeLocalFallback(stamped);
  try {
    const [{ createStudyEngine }, { deckStore }] = await Promise.all([
      import('../engine/study-engine'),
      import('../engine/deck-store'),
    ]);
    const engine = createStudyEngine(deckStore);
    await engine.saveExhibitProgress({
      exhibitId: stamped.exhibitId,
      masteredPinIds: stamped.masteredPinIds,
      masteredCardIds: stamped.masteredCardIds,
      quizAttempts: stamped.quizAttempts,
      quizCorrect: stamped.quizCorrect,
      bestStreak: stamped.bestStreak,
      totalHintsUsed: 0,
      completedQuizRuns: 0,
      updatedAtMs: stamped.updatedAtMs,
    });
  } catch {
    // Local fallback already saved cleanly
  }
}

/**
 * Builds rich ASL Glossary flashcards merging real glossary-notes.ts ASL Gloss + definitions
 * (never printing raw pin coordinate/location metadata in place of ASL Gloss).
 */
export async function buildRichGlossaryFlashcards(
  exhibit: ExhibitAsset,
): Promise<StudyFlashcard[]> {
  const { lookupGlossaryTermNote } = await import('../exhibits/glossary-notes');
  const uniqueTerms = Array.from(
    new Set(
      [...exhibit.glossary, ...exhibit.pins.flatMap((p) => p.glossaryTerms)].filter(Boolean),
    ),
  );
  return uniqueTerms.map((term, idx) => {
    const note = lookupGlossaryTermNote(term, exhibit);
    const related = exhibit.pins.find((p) =>
      p.glossaryTerms.some((g) => g.toLowerCase() === term.toLowerCase()),
    );
    return {
      id: `card_${exhibit.id}_${idx}`,
      term,
      aslGloss: note.aslGloss,
      definition: note.definition,
      relatedPinId: related?.id,
      relatedPinTitle: related ? `Pin ${related.index}: ${related.title}` : undefined,
    };
  });
}

export function useStudySlice(activeExhibitId: string, studyDialogOpen = false) {
  const [previewPlaybackRate, setPreviewPlaybackRate] = useState<number>(1);
  const [previewMirrored, setPreviewMirrored] = useState<boolean>(false);
  const [previewLoop, setPreviewLoop] = useState<boolean>(true);
  const [studyProgress, setStudyProgress] = useState<StudyProgressSnapshot>(() =>
    readLocalFallback(activeExhibitId) ?? emptyProgress(activeExhibitId),
  );

  // Sync fast localStorage read on exhibit change; defer IDB study-engine/deck-store
  // dynamic import strictly until Deaf Study Studio opens (0 eager cold-boot chunks).
  useEffect(() => {
    const local = readLocalFallback(activeExhibitId);
    setStudyProgress(local ?? emptyProgress(activeExhibitId));
  }, [activeExhibitId]);

  useEffect(() => {
    if (!studyDialogOpen) return;
    let cancelled = false;
    void loadPersistedStudyProgress(activeExhibitId).then((loaded) => {
      if (!cancelled) {
        setStudyProgress(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeExhibitId, studyDialogOpen]);

  const recordQuizPinResult = useCallback(
    (pinId: string, correct: boolean, currentStreak: number) => {
      setStudyProgress((prev) => {
        const masteredPinIds =
          correct && !prev.masteredPinIds.includes(pinId)
            ? [...prev.masteredPinIds, pinId]
            : prev.masteredPinIds;
        const next: StudyProgressSnapshot = {
          ...prev,
          exhibitId: activeExhibitId,
          masteredPinIds,
          quizAttempts: prev.quizAttempts + 1,
          quizCorrect: prev.quizCorrect + (correct ? 1 : 0),
          bestStreak: Math.max(prev.bestStreak, currentStreak),
          updatedAtMs: Date.now(),
        };
        void savePersistedStudyProgress(next);
        return next;
      });
    },
    [activeExhibitId],
  );

  const setFlashcardMastered = useCallback(
    (cardId: string, mastered: boolean) => {
      setStudyProgress((prev) => {
        const nextIds = mastered
          ? prev.masteredCardIds.includes(cardId)
            ? prev.masteredCardIds
            : [...prev.masteredCardIds, cardId]
          : prev.masteredCardIds.filter((id) => id !== cardId);
        const next: StudyProgressSnapshot = {
          ...prev,
          exhibitId: activeExhibitId,
          masteredCardIds: nextIds,
          updatedAtMs: Date.now(),
        };
        void savePersistedStudyProgress(next);
        return next;
      });
    },
    [activeExhibitId],
  );

  const resetStudyProgress = useCallback(() => {
    const empty = emptyProgress(activeExhibitId);
    setStudyProgress(empty);
    void savePersistedStudyProgress(empty);
  }, [activeExhibitId]);

  return {
    previewPlaybackRate,
    previewMirrored,
    previewLoop,
    studyProgress,
    setPreviewPlaybackRate,
    setPreviewMirrored,
    setPreviewLoop,
    recordQuizPinResult,
    setFlashcardMastered,
    resetStudyProgress,
  };
}
