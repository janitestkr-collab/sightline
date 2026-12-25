import type { ExhibitAsset, StudyFlashcard, StudyProgressSnapshot } from './types';

export async function loadIdbStudyProgress(
  exhibitId: string,
): Promise<StudyProgressSnapshot | null> {
  try {
    const [{ createStudyEngine }, { deckStore }] = await Promise.all([
      import('../engine/study-engine'),
      import('../engine/deck-store'),
    ]);
    const rec = await createStudyEngine(deckStore).getExhibitProgress(exhibitId);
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
    // Fall back to localStorage when IDB is unavailable
  }
  return null;
}

export async function saveIdbStudyProgress(stamped: StudyProgressSnapshot): Promise<void> {
  try {
    const [{ createStudyEngine }, { deckStore }] = await Promise.all([
      import('../engine/study-engine'),
      import('../engine/deck-store'),
    ]);
    await createStudyEngine(deckStore).saveExhibitProgress({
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

export async function buildRichGlossaryFlashcardsImpl(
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
