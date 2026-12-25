import { useEffect, useMemo, useRef, useState } from 'react';
import { lookupGlossaryTermNote } from '../exhibits/glossary-notes';
import type { ExhibitAsset, StudyFlashcard, StudyQuizQuestion } from '../state/types';
import { getV2Engines } from '../state/v2-engine-registry';
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  FlipHorizontalIcon,
  RepeatIcon,
  SigningHandIcon,
} from './Icons';

export interface DeafStudyDialogProps {
  open: boolean;
  exhibit: ExhibitAsset;
  guardrailBlocked?: boolean;
  previewPlaybackRate: number;
  previewMirrored: boolean;
  previewLoop: boolean;
  onChangePlaybackRate: (rate: number) => void;
  onToggleMirror: () => void;
  onToggleLoop: () => void;
  onSelectPin: (pinId: string) => void;
  onSignText: (text: string) => void;
  onClose: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25] as const;

function buildDefaultQuizQuestions(exhibit: ExhibitAsset): StudyQuizQuestion[] {
  return exhibit.pins.map((pin) => ({
    id: `quiz_${pin.id}`,
    pinId: pin.id,
    pinIndex: pin.index,
    promptScript: pin.signingScript,
    hintTitle: pin.title,
    metricsLabel: pin.metricsLabel,
  }));
}

function buildDefaultFlashcards(exhibit: ExhibitAsset): StudyFlashcard[] {
  const uniqueTerms = Array.from(
    new Set([
      ...exhibit.glossary,
      ...exhibit.pins.flatMap((p) => p.glossaryTerms),
    ].filter(Boolean)),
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

export function DeafStudyDialog({
  open,
  exhibit,
  guardrailBlocked = false,
  previewPlaybackRate,
  previewMirrored,
  previewLoop,
  onChangePlaybackRate,
  onToggleMirror,
  onToggleLoop,
  onSelectPin,
  onSignText,
  onClose,
}: DeafStudyDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const quizTabRef = useRef<HTMLButtonElement | null>(null);
  const cardsTabRef = useRef<HTMLButtonElement | null>(null);

  const [activeTab, setActiveTab] = useState<'quiz' | 'flashcards'>('quiz');
  const [quizIdx, setQuizIdx] = useState(0);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [correctIds, setCorrectIds] = useState<string[]>([]);
  const [cardIdx, setCardIdx] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [masteredTerms, setMasteredTerms] = useState<string[]>([]);

  const questions = useMemo<readonly StudyQuizQuestion[]>(() => {
    const engineQuestions = getV2Engines().studyEngine?.buildPinQuizQuestions?.(exhibit);
    return engineQuestions && engineQuestions.length > 0
      ? engineQuestions
      : buildDefaultQuizQuestions(exhibit);
  }, [exhibit]);

  const flashcards = useMemo<readonly StudyFlashcard[]>(() => {
    const engineCards = getV2Engines().studyEngine?.buildGlossaryFlashcards?.(exhibit);
    return engineCards && engineCards.length > 0
      ? engineCards
      : buildDefaultFlashcards(exhibit);
  }, [exhibit]);

  useEffect(() => {
    setQuizIdx(0);
    setSelectedPinId(null);
    setCorrectIds([]);
    setCardIdx(0);
    setCardFlipped(false);
    setMasteredTerms([]);
  }, [exhibit.id]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);

    const handleBackdropClick = (event: MouseEvent) => {
      if ('closedBy' in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };
    dialog.addEventListener('click', handleBackdropClick);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [onClose]);

  const currentQuestion = questions[quizIdx] ?? questions[0] ?? null;
  const currentCard = flashcards[cardIdx] ?? flashcards[0] ?? null;

  const isAnswerCorrect =
    selectedPinId !== null && currentQuestion !== null
      ? (getV2Engines().studyEngine?.evaluatePinAttempt?.(currentQuestion.pinId, selectedPinId)
          ?.correct ?? selectedPinId === currentQuestion.pinId)
      : false;

  const handleChoosePin = (pinId: string) => {
    if (!currentQuestion) return;
    setSelectedPinId(pinId);
    const correct =
      getV2Engines().studyEngine?.evaluatePinAttempt?.(currentQuestion.pinId, pinId)?.correct ??
      pinId === currentQuestion.pinId;
    if (correct) {
      setCorrectIds((prev) =>
        prev.includes(currentQuestion.pinId) ? prev : [...prev, currentQuestion.pinId],
      );
    }
  };

  const handleNextQuestion = () => {
    setSelectedPinId(null);
    setQuizIdx((prev) => (prev + 1) % Math.max(1, questions.length));
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next =
        e.key === 'Home'
          ? 'quiz'
          : e.key === 'End'
            ? 'flashcards'
            : activeTab === 'quiz'
              ? 'flashcards'
              : 'quiz';
      setActiveTab(next);
      (next === 'quiz' ? quizTabRef : cardsTabRef).current?.focus();
    }
  };

  const masteryRatio =
    flashcards.length > 0 ? Math.min(1, masteredTerms.length / flashcards.length) : 0;

  return (
    <dialog
      ref={dialogRef}
      className="apple-dialog study-dialog"
      aria-labelledby="study-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-inner study-dialog-inner">
        <div className="dialog-header">
          <div>
            <h2 id="study-dialog-title" className="dialog-title">
              Deaf Study Studio
            </h2>
            <p className="form-hint">{exhibit.title}</p>
          </div>
          <button
            type="button"
            className="btn-pearl"
            aria-label="Close Deaf Study Studio"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {/* Explore & Study Signer Playback Ergonomics (Speed / Mirror / Repeat) */}
        <div className="study-ergonomics-bar" role="group" aria-label="ASL replay speed, mirror, and repeat controls">
          <div className="study-speed-group" role="group" aria-label="ASL playback speed">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                className="study-chip-btn tabular-nums"
                aria-pressed={previewPlaybackRate === rate}
                onClick={() => onChangePlaybackRate(rate)}
              >
                {rate}×
              </button>
            ))}
          </div>
          <div className="study-toggle-group">
            <button
              type="button"
              className="study-chip-btn"
              aria-pressed={previewMirrored}
              onClick={onToggleMirror}
            >
              <FlipHorizontalIcon size={14} />
              <span>Mirror {previewMirrored ? 'On' : 'Off'}</span>
            </button>
            <button
              type="button"
              className="study-chip-btn"
              aria-pressed={previewLoop}
              onClick={onToggleLoop}
            >
              <RepeatIcon size={14} />
              <span>Repeat {previewLoop ? 'On' : 'Off'}</span>
            </button>
          </div>
        </div>

        {/* WAI-ARIA Tablist: Spatial Pin Quiz | ASL Glossary Flashcards */}
        <div
          className="drawer-tablist"
          role="tablist"
          aria-label="Study mode activities"
          onKeyDown={handleTabKeyDown}
        >
          <button
            ref={quizTabRef}
            id="study-tab-quiz"
            type="button"
            role="tab"
            className="drawer-tab-btn"
            aria-selected={activeTab === 'quiz'}
            tabIndex={activeTab === 'quiz' ? 0 : -1}
            onClick={() => setActiveTab('quiz')}
          >
            Pin Check Quiz ({correctIds.length}/{questions.length})
          </button>
          <button
            ref={cardsTabRef}
            id="study-tab-flashcards"
            type="button"
            role="tab"
            className="drawer-tab-btn"
            aria-selected={activeTab === 'flashcards'}
            tabIndex={activeTab === 'flashcards' ? 0 : -1}
            onClick={() => setActiveTab('flashcards')}
          >
            ASL Flashcards ({masteredTerms.length}/{flashcards.length})
          </button>
        </div>

        {/* Tab 1: Spatial Pin Check Quiz */}
        <div
          role="tabpanel"
          aria-labelledby="study-tab-quiz"
          hidden={activeTab !== 'quiz'}
          className="study-panel"
        >
          {currentQuestion ? (
            <>
              <div className="study-prompt-card">
                <div className="pin-context-header">
                  <span className="form-hint tabular-nums">
                    Question {quizIdx + 1} of {questions.length}
                  </span>
                  <button
                    type="button"
                    className="btn-pearl"
                    disabled={guardrailBlocked}
                    onClick={() => onSignText(currentQuestion.promptScript)}
                  >
                    <SigningHandIcon size={15} />
                    <span>Sign Prompt</span>
                  </button>
                </div>
                <p className="study-prompt-text">{currentQuestion.promptScript}</p>
              </div>

              <div className="study-diagram-wrap">
                <svg
                  className="study-diagram-svg"
                  viewBox="0 0 1600 900"
                  preserveAspectRatio="xMidYMid meet"
                  role="img"
                  aria-label={`Select the matching spatial pin on ${exhibit.title}`}
                >
                  <image
                    href={exhibit.plateImage}
                    x="0"
                    y="0"
                    width="1600"
                    height="900"
                    preserveAspectRatio={exhibit.sourceKind === 'custom' ? 'xMidYMid meet' : 'xMidYMid slice'}
                  />
                  {exhibit.pins.map((pin) => {
                    const cx = Math.round(pin.x * 1600);
                    const cy = Math.round(pin.y * 900);
                    const isPicked = selectedPinId === pin.id;
                    const isRight = isPicked && isAnswerCorrect;
                    return (
                      <g
                        key={pin.id}
                        className="exhibit-pin-hit"
                        data-active={isPicked ? 'true' : 'false'}
                        role="button"
                        tabIndex={0}
                        aria-label={`Answer Pin ${pin.index}`}
                        onClick={() => handleChoosePin(pin.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleChoosePin(pin.id);
                          }
                        }}
                      >
                        <circle cx={cx} cy={cy} r={58} fill="transparent" />
                        <circle
                          className="exhibit-pin-circle"
                          cx={cx}
                          cy={cy}
                          r={32}
                          data-correct={isRight ? 'true' : undefined}
                        />
                        <text className="study-pin-num" x={cx} y={cy}>
                          {pin.index}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="study-pin-choices" role="group" aria-label="Choose matching pin number">
                {exhibit.pins.map((pin) => (
                  <button
                    key={pin.id}
                    type="button"
                    className="btn-pearl"
                    aria-pressed={selectedPinId === pin.id}
                    onClick={() => handleChoosePin(pin.id)}
                  >
                    Pin {pin.index}
                  </button>
                ))}
              </div>

              {selectedPinId ? (
                <div
                  className={`study-feedback-box${isAnswerCorrect ? ' is-correct' : ' is-retry'}`}
                  role="status"
                >
                  {isAnswerCorrect ? (
                    <p className="study-feedback-text">
                      <CheckIcon size={16} /> Correct: Pin {currentQuestion.pinIndex} ({currentQuestion.hintTitle}).
                    </p>
                  ) : (
                    <p className="study-feedback-text">
                      Not quite: look for the region matching{' '}
                      <strong>{currentQuestion.metricsLabel ?? currentQuestion.hintTitle}</strong>.
                    </p>
                  )}
                  <div className="study-feedback-actions">
                    <button
                      type="button"
                      className="btn-pearl"
                      onClick={() => {
                        onSelectPin(currentQuestion.pinId);
                        dialogRef.current?.close();
                      }}
                    >
                      Show on Stage
                    </button>
                    <button type="button" className="utility-commit-btn" onClick={handleNextQuestion}>
                      Next Question
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <p className="form-hint">Add spatial pins to this exhibit to start a Pin Check Quiz.</p>
          )}
        </div>

        {/* Tab 2: ASL Glossary Flashcards */}
        <div
          role="tabpanel"
          aria-labelledby="study-tab-flashcards"
          hidden={activeTab !== 'flashcards'}
          className="study-panel"
        >
          {currentCard ? (
            <>
              <div className="pin-context-header">
                <span className="form-hint tabular-nums">
                  Card {cardIdx + 1} of {flashcards.length}
                </span>
                <span className="form-hint tabular-nums">
                  {masteredTerms.length} mastered
                </span>
              </div>
              <div className="meter-track" aria-hidden="true">
                <div
                  className="meter-fill"
                  style={{ transform: `scaleX(${Math.max(0.02, masteryRatio)})` }}
                />
              </div>

              <div className="study-flashcard" data-flipped={cardFlipped ? 'true' : 'false'}>
                <div className="study-flashcard-top">
                  <h3 className="study-flashcard-term">{currentCard.term}</h3>
                  <span className="glossary-gloss-badge">{currentCard.aslGloss}</span>
                </div>

                {cardFlipped ? (
                  <div className="study-flashcard-back">
                    <p className="study-prompt-text">{currentCard.definition}</p>
                    {currentCard.relatedPinId && currentCard.relatedPinTitle ? (
                      <button
                        type="button"
                        className="btn-pearl"
                        onClick={() => {
                          onSelectPin(currentCard.relatedPinId!);
                          dialogRef.current?.close();
                        }}
                      >
                        Jump to {currentCard.relatedPinTitle}
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <p className="form-hint">
                    Practice signing this term using the ASL gloss cue, then flip to check the exhibit definition.
                  </p>
                )}

                <div className="study-flashcard-actions">
                  <button
                    type="button"
                    className="btn-pearl"
                    onClick={() => setCardFlipped((f) => !f)}
                  >
                    {cardFlipped ? 'Hide Definition' : 'Flip Card'}
                  </button>
                  <button
                    type="button"
                    className="btn-pearl"
                    disabled={guardrailBlocked}
                    onClick={() => onSignText(`${currentCard.term}.`)}
                  >
                    <SigningHandIcon size={15} />
                    <span>Sign Term</span>
                  </button>
                </div>
              </div>

              <div className="study-card-nav">
                <button
                  type="button"
                  className="btn-pearl"
                  aria-label="Previous flashcard"
                  onClick={() => {
                    setCardFlipped(false);
                    setCardIdx((prev) => (prev - 1 + flashcards.length) % flashcards.length);
                  }}
                >
                  <ChevronLeftIcon size={16} />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  className="btn-pearl"
                  onClick={() => {
                    setMasteredTerms((prev) => prev.filter((t) => t !== currentCard.term));
                    setCardFlipped(false);
                    setCardIdx((prev) => (prev + 1) % flashcards.length);
                  }}
                >
                  Practice Again
                </button>
                <button
                  type="button"
                  className="utility-commit-btn"
                  onClick={() => {
                    setMasteredTerms((prev) =>
                      prev.includes(currentCard.term) ? prev : [...prev, currentCard.term],
                    );
                    setCardFlipped(false);
                    setCardIdx((prev) => (prev + 1) % flashcards.length);
                  }}
                >
                  <CheckIcon size={15} />
                  <span>Got It</span>
                </button>
                <button
                  type="button"
                  className="btn-pearl"
                  aria-label="Next flashcard"
                  onClick={() => {
                    setCardFlipped(false);
                    setCardIdx((prev) => (prev + 1) % flashcards.length);
                  }}
                >
                  <span>Next</span>
                  <ChevronRightIcon size={16} />
                </button>
              </div>
            </>
          ) : (
            <p className="form-hint">Add glossary terms in Pin Studio to generate ASL flashcards.</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
