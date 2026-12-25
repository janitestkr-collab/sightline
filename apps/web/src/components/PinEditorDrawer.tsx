import { useEffect, useState } from 'react';
import { computeWordDiff } from '../state/engine-bridge';
import type { ExhibitAsset, SpatialPin } from '../state/types';
import { CheckIcon, CloseIcon, RedoIcon, ResetIcon, UndoIcon } from './Icons';

export interface PinEditorDrawerProps {
  open: boolean;
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  activeGlossaryHint: string;
  canUndo: boolean;
  canRedo: boolean;
  onClose: () => void;
  onSelectPin: (pinId: string) => void;
  onStartAddPin: () => void;
  onUpdatePin: (pinId: string, patch: Partial<SpatialPin>) => void;
  onDeletePin: (pinId: string) => void;
  onResetAnchor: () => void;
  onAddGlossaryTerm: (term: string) => void;
  onRemoveGlossaryTerm: (term: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onResetExhibit: () => void;
  onTriggerGaze: () => void;
  onCancelGaze: (jobId?: string) => void;
  onAcceptGaze: (annotationId: string) => void;
  onRevertGaze: (annotationId: string) => void;
}

export function PinEditorDrawer({
  open,
  exhibit,
  activePin,
  activeGlossaryHint,
  canUndo,
  canRedo,
  onClose,
  onSelectPin,
  onStartAddPin,
  onUpdatePin,
  onDeletePin,
  onResetAnchor,
  onAddGlossaryTerm,
  onRemoveGlossaryTerm,
  onUndo,
  onRedo,
  onResetExhibit,
  onTriggerGaze,
  onCancelGaze,
  onAcceptGaze,
  onRevertGaze,
}: PinEditorDrawerProps) {
  const [newTerm, setNewTerm] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const latestAnnotation = activePin.annotations[0];
  const glanceText = latestAnnotation?.glanceText ?? exhibit.sampleDraftText ?? activePin.signingScript;
  const gazeText = latestAnnotation?.gazeText ?? exhibit.sampleRefinedText ?? activePin.signingScript;
  const diffTokens = latestAnnotation?.diffTokens ?? computeWordDiff(glanceText, gazeText);

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="pin-drawer" role="dialog" aria-modal="true" aria-labelledby="pin-drawer-title">
        <div className="pin-drawer-header">
          <h2 id="pin-drawer-title" className="pin-drawer-title">
            Pin Studio
          </h2>
          <button type="button" className="btn-pearl" aria-label="Close Pin Studio" onClick={onClose}>
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="pin-drawer-body">
          {/* History Controls: Undo / Redo / Reset Exhibit */}
          <div className="drawer-section">
            <h3 className="drawer-section-heading">Workspace History</h3>
            <div className="history-bar">
              <button
                type="button"
                className="btn-pearl"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo last edit"
              >
                <UndoIcon size={16} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                className="btn-pearl"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo edit"
              >
                <RedoIcon size={16} />
                <span>Redo</span>
              </button>
              {exhibit.sourceKind === 'builtin' ? (
                <button type="button" className="btn-pearl" onClick={onResetExhibit}>
                  <ResetIcon size={16} />
                  <span>Reset Exhibit</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Spatial Pin List + Place New Pin */}
          <div className="drawer-section">
            <div className="pin-context-header">
              <h3 className="drawer-section-heading">
                Spatial Pins ({exhibit.pins.length})
              </h3>
              <button
                type="button"
                className="btn-dark-utility"
                onClick={() => {
                  onStartAddPin();
                  onClose();
                }}
              >
                Place New Pin
              </button>
            </div>

            <ul className="pin-list">
              {exhibit.pins.map((pin) => {
                const isSelected = pin.id === activePin.id;
                return (
                  <li key={pin.id} className="pin-list-item">
                    <button
                      type="button"
                      className="pin-select-btn"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => onSelectPin(pin.id)}
                    >
                      <span>
                        {pin.index}. {pin.title}
                      </span>
                      <span className="tabular-nums form-hint">
                        {Math.round(pin.x * 100)}%, {Math.round(pin.y * 100)}%
                      </span>
                    </button>
                    {exhibit.pins.length > 1 ? (
                      <button
                        type="button"
                        className="btn-pearl"
                        aria-label={`Delete pin ${pin.index}: ${pin.title}`}
                        onClick={() => onDeletePin(pin.id)}
                      >
                        Remove
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Active Pin Editor */}
          <div className="drawer-section">
            <h3 className="drawer-section-heading">Edit Pin {activePin.index}</h3>

            <div className="form-field">
              <label htmlFor="pin-title-input" className="form-label">
                Pin Title
              </label>
              <input
                id="pin-title-input"
                type="text"
                className="form-input"
                value={activePin.title}
                onChange={(e) => onUpdatePin(activePin.id, { title: e.target.value })}
              />
            </div>

            <div className="coord-grid">
              <div className="form-field">
                <label htmlFor="pin-x-input" className="form-label">
                  X (%)
                </label>
                <input
                  id="pin-x-input"
                  type="number"
                  min={6}
                  max={94}
                  className="form-input tabular-nums"
                  value={Math.round(activePin.x * 100)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      onUpdatePin(activePin.id, { x: Math.min(0.94, Math.max(0.06, num / 100)) });
                    }
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="pin-y-input" className="form-label">
                  Y (%)
                </label>
                <input
                  id="pin-y-input"
                  type="number"
                  min={6}
                  max={94}
                  className="form-input tabular-nums"
                  value={Math.round(activePin.y * 100)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      onUpdatePin(activePin.id, { y: Math.min(0.94, Math.max(0.06, num / 100)) });
                    }
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="pin-r-input" className="form-label">
                  Spotlight (%)
                </label>
                <input
                  id="pin-r-input"
                  type="number"
                  min={8}
                  max={24}
                  className="form-input tabular-nums"
                  value={Math.round(activePin.radius * 100)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      onUpdatePin(activePin.id, { radius: Math.min(0.24, Math.max(0.08, num / 100)) });
                    }
                  }}
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="pin-summary-input" className="form-label">
                Exhibit Explanation
              </label>
              <textarea
                id="pin-summary-input"
                className="form-textarea"
                value={activePin.summary}
                onChange={(e) => onUpdatePin(activePin.id, { summary: e.target.value })}
              />
            </div>

            <div className="form-field">
              <label htmlFor="pin-script-input" className="form-label">
                Spatial Avatar ASL Script
              </label>
              <textarea
                id="pin-script-input"
                className="form-textarea"
                value={activePin.signingScript}
                onChange={(e) => onUpdatePin(activePin.id, { signingScript: e.target.value })}
              />
            </div>

            {activePin.manualAvatarAnchor ? (
              <button type="button" className="btn-pearl" onClick={onResetAnchor}>
                Reset Safe Quadrant
              </button>
            ) : null}
          </div>

          {/* Domain Glossary (fed live to asr.hint and REST hint) */}
          <div className="drawer-section">
            <div className="pin-context-header">
              <h3 className="drawer-section-heading">Domain Glossary</h3>
              <span className="form-hint tabular-nums">{activeGlossaryHint.length} / 450 chars</span>
            </div>
            <p className="form-hint">
              Injected automatically into Sign-Speak realtime asr.hint and IRIS 5 Gaze batch hint.
            </p>
            <div className="glossary-chips">
              {exhibit.glossary.map((term) => (
                <span key={term} className="glossary-chip">
                  <span>{term}</span>
                  <button
                    type="button"
                    className="glossary-chip-remove"
                    aria-label={`Remove glossary term ${term}`}
                    onClick={() => onRemoveGlossaryTerm(term)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <form
              className="glossary-add-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTerm.trim()) return;
                onAddGlossaryTerm(newTerm);
                setNewTerm('');
              }}
            >
              <label htmlFor="glossary-term-input" className="visually-hidden">
                Add domain glossary term
              </label>
              <input
                id="glossary-term-input"
                type="text"
                className="form-input"
                placeholder="Add acronym or technical term…"
                value={newTerm}
                onChange={(e) => setNewTerm(e.target.value)}
              />
              <button type="submit" className="btn-dark-utility">
                Add
              </button>
            </form>
          </div>

          {/* Glance vs Gaze Dual-Pass Word Diff */}
          <div className="drawer-section">
            <h3 className="drawer-section-heading">Glance vs Gaze Refinement</h3>
            <p className="form-hint">
              Compare live continuous IRIS 5 Glance phrasing against deep IRIS 5 Gaze batch refinement.
            </p>
            <p className="dual-pass-text">
              {diffTokens.map((tok, i) => (
                <span
                  key={`${tok.op}-${i}`}
                  className={
                    tok.op === 'remove'
                      ? 'diff-removed'
                      : tok.op === 'add'
                        ? 'diff-added'
                        : undefined
                  }
                >
                  {tok.text}{' '}
                </span>
              ))}
            </p>
            <div className="history-bar">
              {latestAnnotation?.status === 'refining' ? (
                <button
                  type="button"
                  className="btn-pearl"
                  onClick={() => onCancelGaze(latestAnnotation.gazeJobId)}
                >
                  Cancel Gaze Job
                </button>
              ) : (
                <button type="button" className="btn-dark-utility" onClick={onTriggerGaze}>
                  Refine with IRIS 5 Gaze
                </button>
              )}
              {latestAnnotation?.gazeText ? (
                <>
                  <button
                    type="button"
                    className="btn-pearl"
                    onClick={() => onAcceptGaze(latestAnnotation.id)}
                  >
                    <CheckIcon size={15} />
                    <span>Accept Gaze</span>
                  </button>
                  <button
                    type="button"
                    className="btn-pearl"
                    onClick={() => onRevertGaze(latestAnnotation.id)}
                  >
                    Revert to Glance
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
