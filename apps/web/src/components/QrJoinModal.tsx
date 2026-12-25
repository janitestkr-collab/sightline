import { useEffect, useMemo, useRef, useState } from 'react';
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
 * Self-contained zero-dependency ISO/IEC 18004 QR Code (Byte mode, ECC Level L, Versions 1-6)
 * SVG matrix encoder. Coordinator swaps cleanly to ../engine/qr-svg.ts after branch merge.
 */
const QR_VER_SPECS: ReadonlyArray<{
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecCodewords: number;
  readonly align: readonly number[];
}> = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, align: [] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecCodewords: 36, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a]! + GF_LOG[b]!) % 255]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = (data[i]! ^ rem[0]!) & 0xff;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
    }
  }
  return rem;
}

// Precomputed 15-bit BCH format info for ECC-L (01) + mask 0..7 XOR 0x5412
const FORMAT_BITS_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976] as const;

export function buildLocalQrMatrix(text: string): { size: number; modules: boolean[][] } {
  const bytes = new TextEncoder().encode(text.slice(0, 132));
  const spec =
    QR_VER_SPECS.find((s) => bytes.length + 2 <= s.dataCodewords) ??
    QR_VER_SPECS[QR_VER_SPECS.length - 1]!;
  const safeBytes = bytes.slice(0, Math.max(1, spec.dataCodewords - 2));

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(safeBytes.length, 8);
  for (const b of safeBytes) pushBits(b, 8);
  const maxBits = spec.dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | (bits[i * 8 + b] ?? 0);
    codewords[i] = byte;
  }
  let padToggle = true;
  for (let i = Math.floor(bits.length / 8); i < spec.dataCodewords; i++) {
    codewords[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }

  // Version 6 uses 2 blocks of (68 data + 18 EC); Versions 1-5 use 1 block
  const blocks = spec.version === 6 ? 2 : 1;
  const blockDataLen = Math.floor(spec.dataCodewords / blocks);
  const blockEcLen = Math.floor(spec.ecCodewords / blocks);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < blocks; b++) {
    const slice = codewords.subarray(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, blockEcLen));
  }
  const stream: number[] = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < blocks; b++) stream.push(dataBlocks[b]![i]!);
  }
  for (let i = 0; i < blockEcLen; i++) {
    for (let b = 0; b < blocks; b++) stream.push(ecBlocks[b]![i]!);
  }

  const size = spec.size;
  const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r]![c] = dark;
    reserved[r]![c] = true;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setFn(r, c, inBox && (inBorder || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  if (spec.align.length >= 2) {
    const pos = spec.align[spec.align.length - 1]!;
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setFn(pos + dr, pos + dc, dark);
      }
    }
  }

  // Reserve format info zones + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, size - 1 - i, false);
    if (i < 7) setFn(size - 1 - i, 8, false);
  }
  setFn(size - 8, 8, true);

  // Place data+EC bits upward/downward in 2-column zig-zag with mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[r]![c]) continue;
        const byteVal = stream[bitIdx >>> 3] ?? 0;
        const rawBit = ((byteVal >>> (7 - (bitIdx & 7))) & 1) === 1;
        bitIdx += 1;
        const maskBit = (r + c) % 2 === 0;
        grid[r]![c] = rawBit !== maskBit;
      }
    }
    upward = !upward;
  }

  // Write ECC-L Mask-0 format bits
  const fmt = FORMAT_BITS_L[0];
  const fCoords1: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const fCoords2: Array<[number, number]> = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = ((fmt >>> (14 - i)) & 1) === 1;
    const [r1, c1] = fCoords1[i]!;
    const [r2, c2] = fCoords2[i]!;
    grid[r1]![c1] = bit;
    grid[r2]![c2] = bit;
  }

  return { size, modules: grid };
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
  const quiet = 3;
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
