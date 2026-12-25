import { useEffect, useRef, useState } from 'react';
import { trapSheetFocus } from '../state/modal-slice';
import type { PendingAutoPinReview, SpatialPin } from '../state/types';
import { CheckIcon, CloseIcon } from './Icons';

export interface AutoPinReviewDialogProps {
  review: PendingAutoPinReview | null;
  onApply: (approvedPins: SpatialPin[]) => void;
  onDismiss: () => void;
}

const STRATEGY_LABELS: Record<PendingAutoPinReview['strategy'], string> = {
  auto_pdf: 'PDF Text & Region Detection',
  auto_svg: 'SVG Label & Vector Detection',
  auto_raster: 'Image Focal-Region Detection',
};

export function AutoPinReviewDialog({
  review,
  onApply,
  onDismiss,
}: AutoPinReviewDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [draftPins, setDraftPins] = useState<SpatialPin[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!review) {
      setDraftPins([]);
      setSelectedIds({});
      return;
    }
    setDraftPins(review.pins.map((p) => ({ ...p })));
    const initialSelected: Record<string, boolean> = {};
    for (const pin of review.pins) {
      initialSelected[pin.id] = true;
    }
    setSelectedIds(initialSelected);
  }, [review]);

  useEffect(() => {
    if (!review || !dialogRef.current) return;
    return trapSheetFocus(dialogRef.current);
  }, [review]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (review && !dialog.open) {
      dialog.showModal();
    } else if (!review && dialog.open) {
      dialog.close();
    }
  }, [review]);

  useEffect(() => {
    if (!review || !dialogRef.current) return;
    return trapSheetFocus(dialogRef.current);
  }, [review]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onDismiss();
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
  }, [onDismiss]);

  if (!review) return null;

  const selectedCount = draftPins.filter((p) => selectedIds[p.id]).length;

  const setAllSelected = (val: boolean) => {
    const next: Record<string, boolean> = {};
    for (const p of draftPins) next[p.id] = val;
    setSelectedIds(next);
  };

  const updateDraft = (pinId: string, patch: Partial<SpatialPin>) => {
    setDraftPins((prev) => prev.map((p) => (p.id === pinId ? { ...p, ...patch } : p)));
  };

  return (
    <dialog
      ref={dialogRef}
      className="apple-dialog autopin-review-dialog"
      aria-labelledby="autopin-review-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <div>
            <h2 id="autopin-review-title" className="dialog-title">
              Review Auto-Detected Pins
            </h2>
            <p className="form-hint">
              {review.exhibitTitle} · {STRATEGY_LABELS[review.strategy]}
            </p>
          </div>
          <button
            type="button"
            className="btn-pearl"
            aria-label="Close auto-pin review"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <p className="dialog-body">
          Rename detected pin labels or uncheck noisy regions before applying them to your spatial exhibit.
        </p>

        <div className="history-bar">
          <button type="button" className="btn-pearl" onClick={() => setAllSelected(true)}>
            Select All
          </button>
          <button type="button" className="btn-pearl" onClick={() => setAllSelected(false)}>
            Deselect All
          </button>
          <span className="form-hint tabular-nums">
            {selectedCount} of {draftPins.length} selected
          </span>
        </div>

        <ul className="autopin-review-list">
          {draftPins.map((pin) => {
            const checked = Boolean(selectedIds[pin.id]);
            return (
              <li key={pin.id} className="autopin-review-item" data-selected={checked ? 'true' : 'false'}>
                <div className="autopin-review-row">
                  <label className="autopin-check-label">
                    <input
                      type="checkbox"
                      className="consent-checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedIds((prev) => ({ ...prev, [pin.id]: e.target.checked }))
                      }
                    />
                    <span className="tabular-nums">Pin {pin.index}</span>
                  </label>
                  <span className="pin-coords-label form-hint tabular-nums">
                    {(pin.pageNumber ?? 1) > 1 ? `P${pin.pageNumber} · ` : ''}
                    {Math.round(pin.x * 100)}%, {Math.round(pin.y * 100)}%
                  </span>
                </div>

                <div className="form-field">
                  <label htmlFor={`autopin-title-${pin.id}`} className="form-label">
                    Pin Title
                  </label>
                  <input
                    id={`autopin-title-${pin.id}`}
                    type="text"
                    className="form-input"
                    value={pin.title}
                    disabled={!checked}
                    onChange={(e) => updateDraft(pin.id, { title: e.target.value })}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor={`autopin-script-${pin.id}`} className="form-label">
                    ASL Explanation Script
                  </label>
                  <input
                    id={`autopin-script-${pin.id}`}
                    type="text"
                    className="form-input"
                    value={pin.signingScript}
                    disabled={!checked}
                    onChange={(e) => updateDraft(pin.id, { signingScript: e.target.value })}
                  />
                </div>
              </li>
            );
          })}
        </ul>

        <div className="dialog-actions">
          <button
            type="button"
            className="btn-secondary-pill"
            onClick={() => onApply([])}
          >
            Keep Overview Only
          </button>
          <button
            type="button"
            className="utility-commit-btn"
            onClick={() => onApply(draftPins.filter((p) => selectedIds[p.id]))}
          >
            <CheckIcon size={15} />
            <span>Apply Selected ({selectedCount})</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
