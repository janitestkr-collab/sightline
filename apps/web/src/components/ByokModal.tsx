import { useEffect, useRef, useState } from 'react';
import { BYOK_KEY_REGEX } from '../state/engine-bridge';
import { trapSheetFocus } from '../state/modal-slice';
import type { UsageSummary } from '../state/types';
import { CloseIcon } from './Icons';

export interface ByokModalProps {
  open: boolean;
  byokKey: string | null;
  usageSummary: UsageSummary;
  onClose: () => void;
  onSaveKey: (key: string | null) => void;
  onRefreshUsage: () => void;
}

export function ByokModal({
  open,
  byokKey,
  usageSummary,
  onClose,
  onSaveKey,
  onRefreshUsage,
}: ByokModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [draftKey, setDraftKey] = useState(byokKey ?? '');
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    setDraftKey(byokKey ?? '');
    setTouched(false);
  }, [byokKey, open]);

  useEffect(() => {
    if (!open || !dialogRef.current) return;
    return trapSheetFocus(dialogRef.current);
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      onRefreshUsage();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, onRefreshUsage]);

  useEffect(() => {
    if (!open || !dialogRef.current) return;
    return trapSheetFocus(dialogRef.current);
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

  const trimmed = draftKey.trim();
  const isValidFormat = trimmed.length === 0 || BYOK_KEY_REGEX.test(trimmed);

  const dailyPct = Math.min(
    1,
    usageSummary.demoWindow.dailyCapCr > 0
      ? usageSummary.demoWindow.dailyUsedCr / usageSummary.demoWindow.dailyCapCr
      : 0,
  );
  const ipPct = Math.min(
    1,
    usageSummary.demoWindow.ipCapCr > 0
      ? usageSummary.demoWindow.ipUsedCr / usageSummary.demoWindow.ipCapCr
      : 0,
  );
  const rollingPct = Math.min(
    1,
    usageSummary.accountRolling30d.inputSecondsCap > 0
      ? usageSummary.accountRolling30d.inputSecondsUsed /
        usageSummary.accountRolling30d.inputSecondsCap
      : 0,
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!isValidFormat) return;
    onSaveKey(trimmed || null);
    dialogRef.current?.close();
  };

  return (
    <dialog
      ref={dialogRef}
      className="apple-dialog"
      aria-labelledby="byok-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <h2 id="byok-dialog-title" className="dialog-title">
            API Key &amp; Session Budget
          </h2>
          <button
            type="button"
            className="btn-pearl"
            aria-label="Close API key and budget dialog"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <p className="dialog-body">
          Optional Sign-Speak API key stored strictly in browser sessionStorage for this tab only. Never saved to localStorage or written to server logs.{' '}
          <strong>
            {usageSummary.available && usageSummary.signSpeakKeyConfigured
              ? 'Worker API connected with Sign-Speak demo pool.'
              : usageSummary.available
                ? 'Worker API connected (add session key or server secret for live Sign-Speak calls).'
                : 'Worker API offline (running in local preview fallback).'}
          </strong>
        </p>

        <form onSubmit={handleSubmit} className="form-field">
          <label htmlFor="byok-key-input" className="form-label">
            Sign-Speak Key (s8k_sk_ or s8k_pk_)
          </label>
          <p id="byok-key-hint" className="form-hint">
            Bypasses shared demo daily credit limits while retaining anti-abuse RPM protection.
          </p>
          <input
            id="byok-key-input"
            type="password"
            className="form-input"
            autoComplete="off"
            spellCheck={false}
            placeholder="s8k_sk_…"
            aria-describedby={touched && !isValidFormat ? 'byok-key-hint byok-key-error' : 'byok-key-hint'}
            aria-invalid={touched && !isValidFormat ? 'true' : undefined}
            value={draftKey}
            onBlur={() => setTouched(true)}
            onChange={(e) => {
              setDraftKey(e.target.value);
              if (touched && (e.target.value.trim().length === 0 || BYOK_KEY_REGEX.test(e.target.value.trim()))) {
                setTouched(false);
              }
            }}
          />
          {touched && !isValidFormat ? (
            <p id="byok-key-error" className="form-hint form-error-text" role="alert">
              Key must match s8k_sk_ or s8k_pk_ followed by at least 8 letters, digits, hyphens, or underscores.
            </p>
          ) : null}

          <div className="dialog-actions">
            {byokKey ? (
              <button
                type="button"
                className="btn-pearl"
                onClick={() => {
                  onSaveKey(null);
                  setDraftKey('');
                }}
              >
                Clear Session Key
              </button>
            ) : null}
            <button type="submit" className="utility-commit-btn">
              {trimmed ? 'Save Session Key' : 'Use Shared Pool'}
            </button>
          </div>
        </form>

        <div className="budget-grid" aria-label="BudgetGuardDO live usage telemetry">
          <div className="budget-metric">
            <span className="budget-metric-label">Shared Daily Pool</span>
            <span className="budget-metric-value tabular-nums">
              {usageSummary.demoWindow.dailyUsedCr.toFixed(1)} / {usageSummary.demoWindow.dailyCapCr} cr
            </span>
            <progress
              className="meter-progress"
              max={1}
              value={Math.max(0.02, dailyPct)}
              aria-label="Shared daily credit pool usage"
            />
          </div>

          <div className="budget-metric">
            <span className="budget-metric-label">Per-IP Daily Allowance</span>
            <span className="budget-metric-value tabular-nums">
              {usageSummary.demoWindow.ipUsedCr.toFixed(1)} / {usageSummary.demoWindow.ipCapCr} cr
            </span>
            <progress
              className="meter-progress"
              max={1}
              value={Math.max(0.02, ipPct)}
              aria-label="Per-IP daily allowance usage"
            />
          </div>

          <div className="budget-metric">
            <span className="budget-metric-label">Live WebRTC Slots</span>
            <span className="budget-metric-value tabular-nums">
              {usageSummary.demoWindow.activeSessions} / {usageSummary.demoWindow.maxSessions} active
            </span>
          </div>

          <div className="budget-metric">
            <span className="budget-metric-label">30-Day Rolling Input</span>
            <span className="budget-metric-value tabular-nums">
              {Math.round(usageSummary.accountRolling30d.inputSecondsUsed)} /{' '}
              {usageSummary.accountRolling30d.inputSecondsCap}s
            </span>
            <progress
              className="meter-progress"
              max={1}
              value={Math.max(0.02, rollingPct)}
              aria-label="30-day rolling input usage"
            />
          </div>
        </div>
      </div>
    </dialog>
  );
}
