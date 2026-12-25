import { useEffect, useRef, useState } from 'react';
import '../styles/dialogs.css';
import { trapSheetFocus } from '../state/modal-slice';
import { CloseIcon } from './Icons';

export interface ConsentSheetProps {
  open: boolean;
  onClose: () => void;
  onConfirmBiometric: () => void;
  onUsePublicDomainSample: () => void;
}

export function ConsentSheet({
  open,
  onClose,
  onConfirmBiometric,
  onUsePublicDomainSample,
}: ConsentSheetProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [agreeNoThirdParties, setAgreeNoThirdParties] = useState(false);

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
    if (!open || !dialogRef.current) return;
    return trapSheetFocus(dialogRef.current);
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      setAgreeTerms(false);
      setAgreeNoThirdParties(false);
      onClose();
    };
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

  const canProceed = agreeTerms && agreeNoThirdParties;

  return (
    <dialog
      ref={dialogRef}
      className="apple-dialog"
      aria-labelledby="consent-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <div className="dialog-emblem-header">
            <img
              src="/plates/consent-emblem.webp"
              width={108}
              height={108}
              decoding="async"
              alt=""
              className="emblem-plate-img"
            />
            <h2 id="consent-dialog-title" className="dialog-title">
              Camera &amp; Sign-Speak Biometric Consent
            </h2>
          </div>
          <button
            type="button"
            className="btn-pearl"
            aria-label="Close biometric consent dialog"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <p className="dialog-body">
          Enabling your webcam transmits live ASL video directly to Sign-Speak IRIS 5 for recognition. You can skip camera capture entirely and use our zero-biometric Public Domain 18-second ASL clips instead.
        </p>

        <div className="consent-disclosure">
          <strong>
            Sign-Speak Data Retention &amp; Training Notice (Commercial API Terms §§1.5, 3.5, 4.1–4.2; Customer EULA §§5.1, 9.5)
          </strong>
          <span>
            Under Sign-Speak’s Commercial API Terms and Customer EULA, ASL video submitted through the API is retained by Sign-Speak in perpetuity and used to train and improve Sign-Speak AI models. Sightline itself never stores your camera stream.
          </span>
          <span>
            Review the{' '}
            <a
              href="https://www.sign-speak.com/legal/commercial"
              target="_blank"
              rel="noopener noreferrer"
            >
              Sign-Speak Commercial API Terms
            </a>
            ,{' '}
            <a
              href="https://www.sign-speak.com/legal/customer"
              target="_blank"
              rel="noopener noreferrer"
            >
              Sign-Speak Customer EULA
            </a>
            , and{' '}
            <a
              href="https://www.sign-speak.com/legal/privacy"
              target="_blank"
              rel="noopener noreferrer"
            >
              Sign-Speak Privacy Policy
            </a>
            .
          </span>
        </div>

        <label className="consent-checkbox-label">
          <input
            type="checkbox"
            className="consent-checkbox"
            checked={agreeTerms}
            onChange={(e) => setAgreeTerms(e.target.checked)}
          />
          <span>
            I confirm that I am at least 18 years old and consent to Sign-Speak’s Commercial API Terms, Customer EULA, Privacy Policy, perpetual retention, and AI training terms.
          </span>
        </label>

        <label className="consent-checkbox-label">
          <input
            type="checkbox"
            className="consent-checkbox"
            checked={agreeNoThirdParties}
            onChange={(e) => setAgreeNoThirdParties(e.target.checked)}
          />
          <span>
            I confirm that no unconsented third parties or minors appear within my camera frame.
          </span>
        </label>

        <div className="dialog-actions">
          <button
            type="button"
            className="btn-secondary-pill"
            onClick={onUsePublicDomainSample}
          >
            Use Sample Clip
          </button>
          <button
            type="button"
            className="utility-commit-btn"
            disabled={!canProceed}
            onClick={onConfirmBiometric}
          >
            Enable Camera (640×480)
          </button>
        </div>
      </div>
    </dialog>
  );
}
