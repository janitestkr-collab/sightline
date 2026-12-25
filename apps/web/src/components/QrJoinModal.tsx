import { useEffect, useMemo, useRef, useState } from 'react';
import '../styles/dialogs.css';
import { generateQrSvg } from '../engine/qr-svg';
import { trapSheetFocus } from '../state/modal-slice';
import type { ExhibitAsset } from '../state/types';
import { CheckIcon, CloseIcon, CopyIcon, LinkIcon, PrinterIcon, QrCodeIcon } from './Icons';

export interface QrJoinModalProps {
  open: boolean;
  exhibit: ExhibitAsset;
  shareUrl: string | null;
  publishingCloud: boolean;
  guardrailBlocked: boolean;
  onPublishCloudLink?: () => Promise<{ ok: boolean; shareUrl?: string }>;
  onAnnounce: (msg: string) => void;
  onClose: () => void;
}

/**
 * ISO/IEC 18004 Byte-mode ECC-M QR matrix generator backed by ../engine/qr-svg.ts.
 */
export function buildLocalQrMatrix(text: string): { size: number; modules: boolean[][] } {
  const result = generateQrSvg(text, { quietZone: 4 });
  return { size: result.size, modules: result.modules };
}

export function QrJoinModal({
  open,
  exhibit,
  shareUrl,
  publishingCloud,
  guardrailBlocked,
  onPublishCloudLink,
  onAnnounce,
  onClose,
}: QrJoinModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [copied, setCopied] = useState(false);

  const resolvedUrl = useMemo(() => {
    if (shareUrl) return shareUrl;
    if (typeof window !== 'undefined') {
      if (exhibit.cloudDeckId) {
        return `${window.location.origin}/?deck=${exhibit.cloudDeckId}`;
      }
      return window.location.href;
    }
    return `https://sightline.app/?exhibit=${encodeURIComponent(exhibit.id)}`;
  }, [shareUrl, exhibit.cloudDeckId, exhibit.id]);

  const qrMatrix = useMemo(() => buildLocalQrMatrix(resolvedUrl), [resolvedUrl]);
  const quiet = 4;
  const viewDim = qrMatrix.size + quiet * 2;

  const qrPathData = useMemo(() => {
    const parts: string[] = [];
    for (let r = 0; r < qrMatrix.size; r++) {
      for (let c = 0; c < qrMatrix.size; c++) {
        if (qrMatrix.modules[r]?.[c]) {
          parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
        }
      }
    }
    return parts.join('');
  }, [qrMatrix, quiet]);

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
      setCopied(false);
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

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(resolvedUrl);
      }
      setCopied(true);
      onAnnounce('Copied QR exhibit join link to clipboard.');
      setTimeout(() => setCopied(false), 2600);
    } catch {
      onAnnounce('Could not copy link automatically. Select and copy the URL below.');
    }
  };

  const handlePrintPlacard = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="apple-dialog qr-join-dialog"
      data-testid="qr-join-dialog"
      aria-labelledby="qr-join-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-inner qr-join-inner">
        <div className="dialog-header">
          <div>
            <h2 id="qr-join-title" className="dialog-title">
              Mobile QR Companion Join
            </h2>
            <p className="form-hint">
              Scan on any phone to open {exhibit.shortLabel} with Spatial ASL &amp; Pin Q&amp;A.
            </p>
          </div>
          <button
            type="button"
            className="btn-pearl"
            aria-label="Close Mobile QR Join dialog"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {/* Printable Gallery / Classroom Exhibit Placard */}
        <div className="qr-placard-card">
          <div className="qr-svg-frame" role="img" aria-label={`QR code linking to ${resolvedUrl}`}>
            <svg
              className="qr-svg-matrix"
              viewBox={`0 0 ${viewDim} ${viewDim}`}
              shapeRendering="crispEdges"
              aria-hidden="true"
            >
              <rect width={viewDim} height={viewDim} fill="#ffffff" />
              <path d={qrPathData} fill="#090b10" />
            </svg>
          </div>

          <div className="qr-placard-meta">
            <span className="qr-placard-badge">
              <QrCodeIcon size={14} />
              <span>{exhibit.cloudDeckId ? `Cloud Deck ${exhibit.cloudDeckId}` : 'Exhibit Link'}</span>
            </span>
            <h3 className="qr-placard-title">{exhibit.title}</h3>
            <p className="qr-placard-sub">
              Point your camera to explore {exhibit.pins.length} spatial ASL pins and live Q&amp;A on mobile.
            </p>
            <code className="qr-url-readout">{resolvedUrl}</code>
          </div>
        </div>

        <div className="qr-join-actions">
          {!exhibit.cloudDeckId && onPublishCloudLink ? (
            <button
              type="button"
              className="btn-pearl"
              disabled={publishingCloud || guardrailBlocked}
              onClick={() => void onPublishCloudLink()}
            >
              <LinkIcon size={15} />
              <span>{publishingCloud ? 'Publishing…' : 'Create /?deck= Link'}</span>
            </button>
          ) : null}

          <button
            type="button"
            className="btn-pearl"
            onClick={handlePrintPlacard}
          >
            <PrinterIcon size={15} />
            <span>Print Placard</span>
          </button>

          <button
            type="button"
            className={`utility-commit-btn${copied ? ' is-copied' : ''}`}
            data-copied={copied ? 'true' : 'false'}
            onClick={() => void handleCopy()}
          >
            {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
            <span>{copied ? 'Link Copied' : 'Copy Join Link'}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
