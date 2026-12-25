import { useEffect, useRef } from 'react';
import '../styles/dialogs.css';
import { trapSheetFocus } from '../state/modal-slice';
import type { SessionPhase, SessionReceiptSnapshot } from '../state/types';
import { CheckIcon, CloseIcon, ExportIcon, PlayIcon } from './Icons';

export interface SessionLifecycleModalProps {
  connecting: boolean;
  phase: SessionPhase;
  queuePosition: number | null;
  exhibitTitle: string;
  receiptOpen: boolean;
  receipt: SessionReceiptSnapshot | null;
  onCancelConnecting: () => void;
  onCloseReceipt: () => void;
  onExportBundle: () => void;
  onRestartSession: () => void;
}

function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return mins > 0 ? `${mins}:${String(secs).padStart(2, '0')}` : `${secs}s`;
}

export function SessionLifecycleModal({
  connecting,
  phase,
  queuePosition,
  exhibitTitle,
  receiptOpen,
  receipt,
  onCancelConnecting,
  onCloseReceipt,
  onExportBundle,
  onRestartSession,
}: SessionLifecycleModalProps) {
  const connectingDialogRef = useRef<HTMLDialogElement | null>(null);
  const receiptDialogRef = useRef<HTMLDialogElement | null>(null);

  // Sync 2-step connecting <dialog>
  useEffect(() => {
    const dialog = connectingDialogRef.current;
    if (!dialog) return;
    if (connecting && !dialog.open) {
      dialog.showModal();
    } else if (!connecting && dialog.open) {
      dialog.close();
    }
  }, [connecting]);

  useEffect(() => {
    if (!connecting || !connectingDialogRef.current) return;
    return trapSheetFocus(connectingDialogRef.current, { onEscape: onCancelConnecting });
  }, [connecting, onCancelConnecting]);

  useEffect(() => {
    const dialog = connectingDialogRef.current;
    if (!dialog) return;
    const handleCancel = (e: Event) => {
      e.preventDefault();
      onCancelConnecting();
    };
    dialog.addEventListener('cancel', handleCancel);
    return () => dialog.removeEventListener('cancel', handleCancel);
  }, [onCancelConnecting]);

  // Sync post-session receipt <dialog>
  const showReceipt = receiptOpen && receipt !== null && !connecting;

  useEffect(() => {
    const dialog = receiptDialogRef.current;
    if (!dialog) return;
    if (showReceipt && !dialog.open) {
      dialog.showModal();
    } else if (!showReceipt && dialog.open) {
      dialog.close();
    }
  }, [showReceipt]);

  useEffect(() => {
    if (!showReceipt || !receiptDialogRef.current) return;
    return trapSheetFocus(receiptDialogRef.current);
  }, [showReceipt]);

  useEffect(() => {
    const dialog = receiptDialogRef.current;
    if (!dialog) return;
    const handleClose = () => onCloseReceipt();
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
  }, [onCloseReceipt]);

  const step1Done = phase !== 'minting';
  const step2Label =
    phase === 'waiting' && queuePosition !== null
      ? `Sign-Speak Queue Position #${queuePosition}`
      : 'Sign-Speak WebRTC Connected';

  return (
    <>
      {connecting ? (
        <dialog
          ref={connectingDialogRef}
          className="apple-dialog session-lifecycle-dialog"
          data-testid="session-connecting-modal"
          aria-labelledby="session-connecting-title"
          aria-busy="true"
        >
          <div className="dialog-inner session-lifecycle-inner">
            <div className="session-lifecycle-hero">
              <img
                src="/plates/session-receipt-emblem.webp"
                width={112}
                height={112}
                decoding="async"
                alt=""
                className="emblem-plate-img"
              />
              <div className="session-lifecycle-copy">
                <h2 id="session-connecting-title" className="dialog-title">
                  Connecting Spatial ASL Session
                </h2>
                <p className="form-hint">{exhibitTitle}</p>
              </div>
            </div>

            <ol className="session-steps-list" aria-label="Connection progress">
              <li
                className="session-step-row"
                data-step-state={step1Done ? 'done' : 'active'}
              >
                <span className="session-step-badge tabular-nums" aria-hidden="true">
                  {step1Done ? <CheckIcon size={14} /> : '1'}
                </span>
                <div className="session-step-copy">
                  <span className="session-step-title">Lease &amp; WebGL2 Shader Ready</span>
                  <span className="form-hint">
                    {step1Done
                      ? 'Demo budget lease verified and matte compositor initialized.'
                      : 'Requesting ephemeral lease and preparing alpha shader…'}
                  </span>
                </div>
              </li>

              <li
                className="session-step-row"
                data-step-state={step1Done ? 'active' : 'pending'}
              >
                <span className="session-step-badge tabular-nums" aria-hidden="true">
                  2
                </span>
                <div className="session-step-copy">
                  <span className="session-step-title">{step2Label}</span>
                  <span className="form-hint">
                    Establishing low-latency WHIP media track with Sign-Speak slg.3…
                  </span>
                </div>
              </li>
            </ol>

            <div className="dialog-actions">
              <button
                type="button"
                className="btn-secondary-pill"
                onClick={onCancelConnecting}
              >
                Cancel
              </button>
            </div>
          </div>
        </dialog>
      ) : null}

      {showReceipt && receipt ? (
        <dialog
          ref={receiptDialogRef}
          className="apple-dialog session-lifecycle-dialog"
          data-testid="session-receipt-modal"
          aria-labelledby="session-receipt-title"
          {...({ closedby: 'any' } as Record<string, string>)}
        >
          <div className="dialog-inner session-lifecycle-inner">
            <div className="dialog-header">
              <div className="session-lifecycle-hero">
                <img
                  src="/plates/session-receipt-emblem.webp"
                  width={112}
                  height={112}
                  decoding="async"
                  alt=""
                  className="emblem-plate-img"
                />
                <div className="session-lifecycle-copy">
                  <span className="session-origin-pill">
                    {receipt.origin === 'live_api'
                      ? 'Sign-Speak Live Session'
                      : 'Local Preview Session'}
                  </span>
                  <h2 id="session-receipt-title" className="dialog-title">
                    Session Summary Receipt
                  </h2>
                  <p className="form-hint">{receipt.exhibitTitle}</p>
                </div>
              </div>

              <button
                type="button"
                className="btn-pearl"
                aria-label="Close session summary receipt"
                onClick={() => receiptDialogRef.current?.close()}
              >
                <CloseIcon size={18} />
              </button>
            </div>

            <div
              className="session-receipt-grid"
              role="group"
              aria-label="Session performance statistics"
            >
              <div className="budget-metric">
                <span className="budget-metric-label">Duration</span>
                <span className="budget-metric-value tabular-nums">
                  {formatDurationSeconds(receipt.durationSec)}
                </span>
              </div>

              <div className="budget-metric">
                <span className="budget-metric-label">Signed Segments</span>
                <span className="budget-metric-value tabular-nums">
                  {receipt.segmentsCaptured}
                </span>
              </div>

              <div className="budget-metric">
                <span className="budget-metric-label">Gaze Refinements</span>
                <span className="budget-metric-value tabular-nums">
                  {receipt.gazeRefinements ?? 0}
                </span>
              </div>

              <div className="budget-metric">
                <span className="budget-metric-label">Credits / Budget</span>
                <span className="budget-metric-value tabular-nums">
                  {receipt.creditsUsedLabel ?? '0.00 cr (Local)'}
                </span>
              </div>
            </div>

            <div className="session-receipt-actions">
              <button
                type="button"
                className="btn-secondary-pill"
                onClick={onExportBundle}
              >
                <ExportIcon size={16} />
                <span>Export Bundle</span>
              </button>
              <button
                type="button"
                className="utility-commit-btn"
                onClick={onRestartSession}
              >
                <PlayIcon size={15} />
                <span>Restart Session</span>
              </button>
            </div>
          </div>
        </dialog>
      ) : null}
    </>
  );
}
