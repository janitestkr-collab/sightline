import { BYOK_KEY_REGEX, DEMO_BUDGET_POLICY } from '@sightline/shared/constants';
import {
  extractGlossary,
  formatGlossaryHint as formatSharedGlossaryHint,
} from '@sightline/shared/glossary';
import { evaluateSafetyGuardrail as evaluateSharedSafetyGuardrail } from '@sightline/shared/safety-guardrail';
import { sanitizeSvgMarkup } from '../engine/artifact-loader';
import { generateStandaloneHtmlBundle } from '../engine/bundle-exporter';
import type { BundleExportPayload } from '../engine/types';
import type {
  AttentionComparatorMetrics,
  AttentionDomRect,
  ExhibitAsset,
  PinOrigin,
  PinThreadMessage,
  SpatialPin,
  ThreadAuthorRole,
  ThreadSourceModality,
  TourPauseReason,
  TourSnapshot,
  TourStatus,
  TourStep,
} from './types';

export type AutoPinSourceKind = 'auto_pdf' | 'auto_svg' | 'auto_raster';

export interface AutoPinPdfTextItemLike {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
  readonly height?: number;
  readonly hasEOL?: boolean;
}

export interface AutoPinPdfViewportLike {
  readonly width: number;
  readonly height: number;
  convertToViewportPoint?: (x: number, y: number) => readonly [number, number];
}

export interface AutoPinPdfPageLike {
  getViewport(params: { readonly scale: number }): AutoPinPdfViewportLike;
  render(params: {
    readonly canvasContext: unknown;
    readonly viewport: AutoPinPdfViewportLike;
  }): { readonly promise: Promise<void> };
  getTextContent(): Promise<{ readonly items: readonly AutoPinPdfTextItemLike[] }>;
}

export interface AutoPinPdfDocumentLike {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<AutoPinPdfPageLike>;
  destroy?: () => Promise<void> | void;
}

export interface AutoPinnedSpot {
  readonly id: string;
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly pageNumber: number;
  readonly origin: AutoPinSourceKind;
  readonly confidence: number;
  readonly title: string;
  readonly summary: string;
  readonly signingScript: string;
  readonly metricsLabel?: string;
  readonly glossaryTerms: readonly string[];
}

export interface AutoPinExtractionResult {
  readonly pins: readonly AutoPinnedSpot[];
  readonly glossaryTerms: readonly string[];
  readonly glossaryHint: string;
  readonly extractedText: string;
  readonly pagesScanned: number;
  readonly strategy: AutoPinSourceKind;
}

export interface TourControllerHooks {
  readonly onActivateStep: (step: TourStep, index: number) => Promise<void> | void;
  readonly onStateChange: (snapshot: TourSnapshot) => void;
  readonly isLiveSlgActive: () => boolean;
  readonly dwellAfterSlgDoneMs?: number;
  readonly tickIntervalMs?: number;
}

export interface TourControllerLike {
  setSteps(steps: readonly TourStep[]): void;
  play(startIndex?: number): void;
  pause(reason?: 'user' | 'guardrail'): void;
  resume(): void;
  toggle(): void;
  next(): void;
  prev(): void;
  jumpTo(index: number): void;
  stop(): void;
  notifySlgRenderDone(status: 'completed' | 'canceled'): void;
  setHoverFocusPaused(paused: boolean): void;
  getSnapshot?: () => TourSnapshot;
  dispose(): void;
}

export interface AttentionComparatorInput {
  readonly stageRect: AttentionDomRect;
  readonly pinCenterPx: { readonly x: number; readonly y: number };
  readonly spatialAvatarRectPx: AttentionDomRect;
  readonly legacyPipRectPx?: AttentionDomRect;
}

export interface BundlePinThread {
  readonly threadId: string;
  readonly pinId: string;
  readonly authorRole: ThreadAuthorRole;
  readonly authorLabel: string;
  readonly language: string;
  readonly bodyText: string;
  readonly sourceModality: string;
  readonly slgSigned?: boolean;
  readonly createdAtIso?: string;
}

export type InteractiveBundleExportPayload = BundleExportPayload & {
  readonly threads?: readonly BundlePinThread[];
};

export interface CloudDeckPayloadLike {
  schemaVersion: 2;
  slug: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  sourceKind: 'builtin' | 'custom';
  plateImage: string;
  plateAlt: string;
  aspectWidth: number;
  aspectHeight: number;
  pageCount: number;
  currentPage: number;
  extractedText?: string;
  attribution: {
    author: string;
    license: string;
    date: string;
    sourceUrl?: string;
  };
  glossary: string[];
  pins: Array<{
    id: string;
    index: number;
    x: number;
    y: number;
    radius: number;
    pageNumber: number;
    origin: PinOrigin;
    confidence?: number;
    title: string;
    summary: string;
    signingScript: string;
    metricsLabel?: string;
    glossaryTerms: string[];
    manualAvatarAnchor?: { x: number; y: number } | null;
    annotations: Array<{
      id: string;
      createdAt: string;
      glanceText: string;
      gazeText?: string;
      activeText: string;
      status: 'glance' | 'refining' | 'gaze_ready' | 'gaze_accepted' | 'gaze_reverted';
    }>;
  }>;
}

export interface InitialThreadSeedLike {
  pinId: string;
  authorRole: ThreadAuthorRole;
  authorLabel: string;
  language: string;
  bodyText: string;
  aslGlossHint?: string | null;
  sourceModality: ThreadSourceModality;
  slgSigned: boolean;
}

export interface StoredCustomExhibitRecord {
  id: string;
  exhibit: ExhibitAsset;
  pdfBuffer?: ArrayBuffer;
  cloudDeckId?: string;
  updatedAtMs: number;
}

export interface StoredExhibitPatchRecord {
  exhibitId: string;
  pins: SpatialPin[];
  glossary: string[];
  threads?: PinThreadMessage[];
  cloudDeckId?: string;
  updatedAtMs: number;
}

export interface CompactionResultLike {
  deck: CloudDeckPayloadLike;
  payloadBytes: number;
  compacted: boolean;
  usedSchematicFallback: boolean;
}

export interface PublishCloudDeckResultLike {
  deckId: string;
  sharePath: string;
  payloadBytes: number;
  threadCount: number;
  forked: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface FetchCloudDeckResultLike {
  deckId: string;
  deck: CloudDeckPayloadLike;
  threads: PinThreadMessage[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PostPinThreadResultLike {
  thread: PinThreadMessage;
  deckThreadCount: number;
}

export interface ParsedDeckFileResultLike {
  ok: boolean;
  deck?: CloudDeckPayloadLike;
  threads?: PinThreadMessage[];
  error?: string;
  blockedByGuardrail?: boolean;
}

export interface DeckStoreLike {
  loadCustomExhibits?: () => Promise<StoredCustomExhibitRecord[]>;
  saveCustomExhibit?: (record: StoredCustomExhibitRecord) => Promise<void>;
  deleteCustomExhibit?: (id: string) => Promise<void>;
  loadExhibitPatches?: () => Promise<StoredExhibitPatchRecord[]>;
  saveExhibitPatch?: (patch: StoredExhibitPatchRecord) => Promise<void>;
  loadPdfBuffer?: (exhibitId: string) => Promise<ArrayBuffer | null>;
  compactDeckForCloud?: (
    exhibit: ExhibitAsset,
    threads?: readonly PinThreadMessage[],
  ) => Promise<CompactionResultLike>;
  publishCloudDeck?: (params: {
    apiBaseUrl?: string;
    deck: CloudDeckPayloadLike;
    deckId?: string;
    initialThreads?: readonly InitialThreadSeedLike[];
    fetchFn?: typeof fetch;
  }) => Promise<PublishCloudDeckResultLike>;
  fetchCloudDeck?: (params: {
    apiBaseUrl?: string;
    deckId: string;
    fetchFn?: typeof fetch;
  }) => Promise<FetchCloudDeckResultLike | null>;
  postPinThread?: (params: {
    apiBaseUrl?: string;
    deckId: string;
    thread: InitialThreadSeedLike;
    fetchFn?: typeof fetch;
  }) => Promise<PostPinThreadResultLike>;
  serializeDeckFileV2?: (exhibit: ExhibitAsset, threads?: readonly PinThreadMessage[]) => string;
  parseAndValidateDeckFileV2?: (rawJson: string) => ParsedDeckFileResultLike;
}

export interface SightlineV2Engines {
  extractAutoPinsFromPdfDocument: (
    doc: AutoPinPdfDocumentLike,
    title?: string,
  ) => Promise<AutoPinExtractionResult>;
  extractAutoPinsFromSvg: (sanitizedSvg: string, title?: string) => AutoPinExtractionResult;
  extractAutoPinsFromCanvas: (
    canvas: HTMLCanvasElement,
    title?: string,
  ) => AutoPinExtractionResult;
  createTourController: (hooks: TourControllerHooks) => TourControllerLike;
  deckStore: DeckStoreLike;
  computeAttentionSplitMetrics: (input: AttentionComparatorInput) => AttentionComparatorMetrics;
  generateInteractiveHtmlBundle: (payload: InteractiveBundleExportPayload) => string;
}

const MAX_CLOUD_TARGET_BYTES = 245_760;
const MAX_JSON_IMPORT_BYTES = 10 * 1024 * 1024;
const EMBEDDED_BYOK_KEY_RE = /\bs8k_(?:sk|pk)_[A-Za-z0-9_-]{8,}\b/;
const BUILTIN_PLATE_RE = /^\/exhibits\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp|svg)$/i;
const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|webp|svg\+xml);(?:base64|charset=utf-8),/i;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function utf8ByteLength(input: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input).byteLength;
  }
  return input.length;
}

function resolveDefaultApiBaseUrl(): string {
  try {
    const envBase = (import.meta as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE;
    if (typeof envBase === 'string' && envBase.trim().length > 0) {
      return envBase.trim().replace(/\/+$/, '');
    }
  } catch {
    // Non-Vite test runtime
  }
  return '';
}

function cleanAslScript(title: string, body: string): string {
  const cleaned = body
    .replace(/\[[0-9,\s-]+\]/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || `${title}. Explore this diagram region with anchored ASL context.`;
  return base.length > 188 ? `${base.slice(0, 185).trim()}...` : base;
}

function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return slug || 'sightline-deck';
}

/* =========================================================
   1. Safe Fallback Auto-Pinners (PDF / SVG / Canvas)
   ========================================================= */
async function fallbackExtractAutoPinsFromPdfDocument(
  doc: AutoPinPdfDocumentLike,
  title = 'Uploaded PDF',
): Promise<AutoPinExtractionResult> {
  const pagesToScan = Math.min(Math.max(1, doc.numPages), 12);
  const pins: AutoPinnedSpot[] = [];
  const allText: string[] = [];

  for (let pageNum = 1; pageNum <= pagesToScan; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const pageW = Math.max(1, viewport.width);
    const pageH = Math.max(1, viewport.height);

    const blocks: Array<{ x: number; y: number; text: string; score: number }> = [];
    for (const item of content.items) {
      const str = (item.str ?? '').replace(/\s+/g, ' ').trim();
      if (str.length < 3) continue;
      allText.push(str);

      const tx = item.transform?.[4] ?? pageW * 0.34;
      const ty = item.transform?.[5] ?? pageH * 0.42;
      const pt = viewport.convertToViewportPoint
        ? viewport.convertToViewportPoint(tx, ty)
        : ([tx, pageH - ty] as const);
      const nx = clamp(pt[0] / pageW, 0.08, 0.92);
      const ny = clamp(pt[1] / pageH, 0.1, 0.88);
      if (nx < 0.24 && ny > 0.84) continue;
      const fontSize = Math.abs(item.transform?.[3] ?? item.height ?? 12);
      blocks.push({ x: nx, y: ny, text: str, score: fontSize + Math.min(20, str.length * 0.4) });
    }

    blocks.sort((a, b) => b.score - a.score);
    const kept: Array<{ x: number; y: number; text: string; score: number }> = [];
    for (const block of blocks) {
      if (kept.length >= 4) break;
      if (kept.every((k) => Math.hypot(k.x - block.x, k.y - block.y) >= 0.14)) {
        kept.push(block);
      }
    }

    if (kept.length === 0) {
      kept.push({
        x: 0.34,
        y: 0.42,
        text: `${title} Page ${pageNum}`,
        score: 10,
      });
    }

    for (const item of kept) {
      if (pins.length >= 24) break;
      const label = item.text.slice(0, 64);
      const terms = extractGlossary({
        texts: [item.text],
        maxLength: DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
      }).terms.slice(0, 5);
      pins.push({
        id: `pin_pdf_p${pageNum}_${pins.length + 1}`,
        index: pins.length + 1,
        x: Math.round(item.x * 1000) / 1000,
        y: Math.round(item.y * 1000) / 1000,
        radius: 0.13,
        pageNumber: pageNum,
        origin: 'auto_pdf',
        confidence: 0.72,
        title: label,
        summary: item.text.slice(0, 220),
        signingScript: cleanAslScript(label, item.text),
        glossaryTerms: terms,
      });
    }
  }

  const combinedText = allText.join(' ').replace(/\s+/g, ' ').trim();
  const glossary = extractGlossary({
    texts: [title, combinedText],
    maxLength: DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
  });

  return {
    pins,
    glossaryTerms: glossary.terms,
    glossaryHint: formatSharedGlossaryHint({ extraTerms: [...glossary.terms] }, 450),
    extractedText: combinedText,
    pagesScanned: pagesToScan,
    strategy: 'auto_pdf',
  };
}

function fallbackExtractAutoPinsFromSvg(
  sanitizedSvg: string,
  title = 'Uploaded Diagram',
): AutoPinExtractionResult {
  const vbMatch = /\bviewBox\s*=\s*["']\s*([-0-9.]+)\s+([-0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*["']/i.exec(
    sanitizedSvg,
  );
  const vbX = vbMatch ? Number.parseFloat(vbMatch[1] ?? '0') : 0;
  const vbY = vbMatch ? Number.parseFloat(vbMatch[2] ?? '0') : 0;
  const vbW = vbMatch ? Math.max(1, Number.parseFloat(vbMatch[3] ?? '1600')) : 1600;
  const vbH = vbMatch ? Math.max(1, Number.parseFloat(vbMatch[4] ?? '900')) : 900;

  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  const candidates: Array<{ x: number; y: number; text: string }> = [];
  let m: RegExpExecArray | null = textRe.exec(sanitizedSvg);
  while (m !== null) {
    const attrs = m[1] ?? '';
    const inner = (m[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (inner.length >= 2) {
      const xMatch = /\bx\s*=\s*["']([-0-9.]+)/i.exec(attrs);
      const yMatch = /\by\s*=\s*["']([-0-9.]+)/i.exec(attrs);
      const rawX = xMatch ? Number.parseFloat(xMatch[1] ?? '0') : vbX + vbW * 0.35;
      const rawY = yMatch ? Number.parseFloat(yMatch[1] ?? '0') : vbY + vbH * 0.42;
      const nx = clamp((rawX - vbX) / vbW, 0.08, 0.92);
      const ny = clamp((rawY - vbY) / vbH, 0.1, 0.88);
      if (!(nx < 0.24 && ny > 0.84)) {
        candidates.push({ x: nx, y: ny, text: inner });
      }
    }
    m = textRe.exec(sanitizedSvg);
  }

  const kept: Array<{ x: number; y: number; text: string }> = [];
  for (const cand of candidates) {
    if (kept.length >= 6) break;
    if (kept.every((k) => Math.hypot(k.x - cand.x, k.y - cand.y) >= 0.14)) {
      kept.push(cand);
    }
  }

  const pins: AutoPinnedSpot[] = kept.map((item, idx) => ({
    id: `pin_svg_${idx + 1}`,
    index: idx + 1,
    x: Math.round(item.x * 1000) / 1000,
    y: Math.round(item.y * 1000) / 1000,
    radius: 0.13,
    pageNumber: 1,
    origin: 'auto_svg',
    confidence: 0.78,
    title: item.text.slice(0, 64),
    summary: `SVG callout: ${item.text}`,
    signingScript: cleanAslScript(item.text.slice(0, 64), item.text),
    glossaryTerms: extractGlossary({ texts: [item.text], maxLength: 200 }).terms.slice(0, 4),
  }));

  const extractedText = candidates.map((c) => c.text).join(' ').trim();
  const glossary = extractGlossary({
    texts: [title, extractedText],
    maxLength: DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
  });

  return {
    pins,
    glossaryTerms: glossary.terms,
    glossaryHint: formatSharedGlossaryHint({ extraTerms: [...glossary.terms] }, 450),
    extractedText,
    pagesScanned: 1,
    strategy: 'auto_svg',
  };
}

function fallbackExtractAutoPinsFromCanvas(
  canvas: HTMLCanvasElement,
  title = 'Uploaded Diagram',
): AutoPinExtractionResult {
  const defaultSpots: Array<{ x: number; y: number; label: string }> = [
    { x: 0.28, y: 0.36, label: 'Upper-Left Focal Region' },
    { x: 0.44, y: 0.56, label: 'Central Diagram Structure' },
    { x: 0.26, y: 0.72, label: 'Lower-Left Reference Region' },
  ];

  let spots = defaultSpots;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx && canvas.width > 16 && canvas.height > 16) {
      const sampleW = 80;
      const sampleH = 45;
      const temp = document.createElement('canvas');
      temp.width = sampleW;
      temp.height = sampleH;
      const tctx = temp.getContext('2d');
      if (tctx) {
        tctx.drawImage(canvas, 0, 0, sampleW, sampleH);
        const img = tctx.getImageData(0, 0, sampleW, sampleH).data;
        const cells: Array<{ x: number; y: number; energy: number }> = [];
        const gxCount = 6;
        const gyCount = 4;
        for (let gy = 0; gy < gyCount; gy += 1) {
          for (let gx = 0; gx < gxCount; gx += 1) {
            const x0 = Math.floor((gx / gxCount) * sampleW);
            const x1 = Math.floor(((gx + 1) / gxCount) * sampleW);
            const y0 = Math.floor((gy / gyCount) * sampleH);
            const y1 = Math.floor(((gy + 1) / gyCount) * sampleH);
            let sum = 0;
            let count = 0;
            for (let y = y0 + 1; y < y1 - 1; y += 1) {
              for (let x = x0 + 1; x < x1 - 1; x += 1) {
                const i = (y * sampleW + x) * 4;
                const l = 0.299 * (img[i] ?? 0) + 0.587 * (img[i + 1] ?? 0) + 0.114 * (img[i + 2] ?? 0);
                const ir = (y * sampleW + (x + 1)) * 4;
                const lr =
                  0.299 * (img[ir] ?? 0) + 0.587 * (img[ir + 1] ?? 0) + 0.114 * (img[ir + 2] ?? 0);
                const ib = ((y + 1) * sampleW + x) * 4;
                const lb =
                  0.299 * (img[ib] ?? 0) + 0.587 * (img[ib + 1] ?? 0) + 0.114 * (img[ib + 2] ?? 0);
                sum += Math.abs(l - lr) + Math.abs(l - lb);
                count += 1;
              }
            }
            const nx = (gx + 0.5) / gxCount;
            const ny = (gy + 0.5) / gyCount;
            if (nx < 0.22 && ny > 0.82) continue;
            cells.push({ x: clamp(nx, 0.12, 0.88), y: clamp(ny, 0.14, 0.86), energy: sum / Math.max(1, count) });
          }
        }
        cells.sort((a, b) => b.energy - a.energy);
        const picked: Array<{ x: number; y: number; label: string }> = [];
        for (const c of cells) {
          if (picked.length >= 3) break;
          if (picked.every((p) => Math.hypot(p.x - c.x, p.y - c.y) >= 0.22)) {
            const vLabel = c.y < 0.38 ? 'Upper' : c.y > 0.65 ? 'Lower' : 'Mid';
            const hLabel = c.x < 0.38 ? 'Left' : c.x > 0.65 ? 'Right' : 'Center';
            picked.push({
              x: Math.round(c.x * 1000) / 1000,
              y: Math.round(c.y * 1000) / 1000,
              label: `${vLabel}-${hLabel} Focal Region`,
            });
          }
        }
        if (picked.length > 0) spots = picked;
      }
    }
  } catch {
    spots = defaultSpots;
  }

  const glossary = extractGlossary({ texts: [title], maxLength: 300 });
  const pins: AutoPinnedSpot[] = spots.map((s, idx) => ({
    id: `pin_raster_${idx + 1}`,
    index: idx + 1,
    x: s.x,
    y: s.y,
    radius: 0.14,
    pageNumber: 1,
    origin: 'auto_raster',
    confidence: 0.65,
    title: s.label,
    summary: `Auto-detected salient visual region on ${title}. Edit title and ASL script in Pin Studio.`,
    signingScript: `${s.label} on ${title}. Open Pin Studio to refine this spatial ASL explanation.`,
    glossaryTerms: glossary.terms.slice(0, 4),
  }));

  return {
    pins,
    glossaryTerms: glossary.terms,
    glossaryHint: formatSharedGlossaryHint({ extraTerms: [...glossary.terms] }, 450),
    extractedText: title,
    pagesScanned: 1,
    strategy: 'auto_raster',
  };
}

/* =========================================================
   2. Guided Spatial ASL Tour Controller (Gate 18 Compliant)
   ========================================================= */
export function computeTourStepDurationMs(script: string, isLive: boolean): number {
  const words = script.trim().split(/\s+/).filter(Boolean).length;
  if (isLive) {
    return clamp(words * 520 + 2800, 4500, 14000);
  }
  return clamp(words * 360 + 2200, 3800, 9500);
}

function fallbackCreateTourController(hooks: TourControllerHooks): TourControllerLike {
  const dwellMs = hooks.dwellAfterSlgDoneMs ?? 1100;
  const tickMs = hooks.tickIntervalMs ?? 80;

  let steps: TourStep[] = [];
  let status: TourStatus = 'idle';
  let pauseReason: TourPauseReason = null;
  let currentIndex = 0;
  let stepDurationMs = 5000;
  let remainingMs = 5000;
  let stepStartedAtMs = 0;
  let awaitingSlgDone = false;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let advanceTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimers = () => {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (advanceTimer !== null) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }
  };

  const buildSnapshot = (): TourSnapshot => {
    const total = steps.length;
    const currentStep = total > 0 ? (steps[currentIndex] ?? null) : null;
    let stepProgress = 0;
    if (status === 'completed') {
      stepProgress = 1;
    } else if (status === 'playing' && stepDurationMs > 0) {
      const elapsed = Math.max(0, Date.now() - stepStartedAtMs);
      stepProgress = clamp(elapsed / stepDurationMs, 0, 1);
    } else if (status === 'paused' && stepDurationMs > 0) {
      stepProgress = clamp(1 - remainingMs / stepDurationMs, 0, 1);
    }
    const overallProgress =
      total <= 0
        ? 0
        : status === 'completed'
          ? 1
          : clamp((currentIndex + stepProgress) / total, 0, 1);
    return {
      status,
      pauseReason,
      currentIndex,
      totalSteps: total,
      currentStep,
      stepProgress,
      overallProgress,
      awaitingSlgDone,
    };
  };

  const emit = () => {
    if (!disposed) {
      hooks.onStateChange(buildSnapshot());
    }
  };

  const scheduleStepTimer = (durationMs: number) => {
    clearTimers();
    const safeDuration = Math.max(120, durationMs);
    remainingMs = safeDuration;
    stepStartedAtMs = Date.now() - (stepDurationMs - safeDuration);

    tickTimer = setInterval(() => {
      if (status !== 'playing') return;
      emit();
    }, tickMs);

    advanceTimer = setTimeout(() => {
      advanceTimer = null;
      if (status !== 'playing') return;
      if (currentIndex + 1 < steps.length) {
        activateStep(currentIndex + 1, true);
      } else {
        clearTimers();
        status = 'completed';
        pauseReason = null;
        awaitingSlgDone = false;
        emit();
      }
    }, safeDuration);
  };

  const activateStep = (idx: number, autoPlay: boolean) => {
    if (steps.length === 0) return;
    currentIndex = clamp(idx, 0, steps.length - 1);
    const step = steps[currentIndex]!;
    const live = hooks.isLiveSlgActive();
    stepDurationMs = computeTourStepDurationMs(step.signingScript, live);
    remainingMs = stepDurationMs;
    awaitingSlgDone = live && autoPlay;
    void hooks.onActivateStep(step, currentIndex);

    if (autoPlay) {
      status = 'playing';
      pauseReason = null;
      scheduleStepTimer(stepDurationMs);
    }
    emit();
  };

  return {
    setSteps(nextSteps) {
      steps = [...nextSteps];
      if (steps.length === 0) {
        clearTimers();
        status = 'idle';
        pauseReason = null;
        currentIndex = 0;
        awaitingSlgDone = false;
      } else if (currentIndex >= steps.length) {
        currentIndex = 0;
      }
      emit();
    },

    play(startIndex) {
      if (steps.length === 0) return;
      const idx =
        startIndex !== undefined
          ? clamp(startIndex, 0, steps.length - 1)
          : status === 'completed'
            ? 0
            : currentIndex;
      activateStep(idx, true);
    },

    pause(reason = 'user') {
      if (status !== 'playing') return;
      const elapsed = Math.max(0, Date.now() - stepStartedAtMs);
      remainingMs = Math.max(200, stepDurationMs - elapsed);
      clearTimers();
      status = 'paused';
      pauseReason = reason;
      emit();
    },

    resume() {
      if (steps.length === 0) return;
      if (status !== 'paused') {
        this.play();
        return;
      }
      status = 'playing';
      pauseReason = null;
      scheduleStepTimer(remainingMs);
      emit();
    },

    toggle() {
      if (status === 'playing') {
        this.pause('user');
      } else if (status === 'paused') {
        this.resume();
      } else {
        this.play();
      }
    },

    next() {
      if (steps.length === 0) return;
      const nextIdx = (currentIndex + 1) % steps.length;
      activateStep(nextIdx, status === 'playing');
    },

    prev() {
      if (steps.length === 0) return;
      const prevIdx = (currentIndex - 1 + steps.length) % steps.length;
      activateStep(prevIdx, status === 'playing');
    },

    jumpTo(index) {
      if (steps.length === 0) return;
      activateStep(clamp(index, 0, steps.length - 1), status === 'playing');
    },

    stop() {
      clearTimers();
      status = 'idle';
      pauseReason = null;
      awaitingSlgDone = false;
      remainingMs = stepDurationMs;
      emit();
    },

    notifySlgRenderDone(renderStatus) {
      if (status !== 'playing' || !awaitingSlgDone) return;
      awaitingSlgDone = false;
      if (renderStatus === 'canceled') {
        return;
      }
      scheduleStepTimer(dwellMs);
      emit();
    },

    setHoverFocusPaused(paused) {
      if (paused) {
        if (status === 'playing') {
          const elapsed = Math.max(0, Date.now() - stepStartedAtMs);
          remainingMs = Math.max(200, stepDurationMs - elapsed);
          clearTimers();
          status = 'paused';
          pauseReason = 'hover_focus';
          emit();
        }
      } else if (status === 'paused' && pauseReason === 'hover_focus') {
        status = 'playing';
        pauseReason = null;
        scheduleStepTimer(remainingMs);
        emit();
      }
    },

    getSnapshot: buildSnapshot,

    dispose() {
      disposed = true;
      clearTimers();
    },
  };
}

/* =========================================================
   3. Live Visual Attention Split Comparator Engine (§4.4)
   ========================================================= */
export function computeLegacyPipRect(stageRect: AttentionDomRect): AttentionDomRect {
  return {
    x: stageRect.width * 0.75,
    y: stageRect.height * 0.67,
    width: stageRect.width * 0.22,
    height: stageRect.height * 0.28,
  };
}

function pxToVisualAngleDeg(px: number): number {
  const deg = (2 * Math.atan(px / 96 / 48) * 180) / Math.PI;
  return Math.round(deg * 10) / 10;
}

function fallbackComputeAttentionSplitMetrics(
  input: AttentionComparatorInput,
): AttentionComparatorMetrics {
  const legacyPipRectPx = input.legacyPipRectPx ?? computeLegacyPipRect(input.stageRect);
  const spatialTargetPx = {
    x: input.spatialAvatarRectPx.x + input.spatialAvatarRectPx.width * 0.5,
    y: input.spatialAvatarRectPx.y + input.spatialAvatarRectPx.height * 0.42,
  };
  const legacyTargetPx = {
    x: legacyPipRectPx.x + legacyPipRectPx.width * 0.5,
    y: legacyPipRectPx.y + legacyPipRectPx.height * 0.42,
  };

  const spatialDistancePx = Math.round(
    Math.hypot(
      spatialTargetPx.x - input.pinCenterPx.x,
      spatialTargetPx.y - input.pinCenterPx.y,
    ),
  );
  const legacyPipDistancePx = Math.round(
    Math.hypot(
      legacyTargetPx.x - input.pinCenterPx.x,
      legacyTargetPx.y - input.pinCenterPx.y,
    ),
  );

  const savedPixelsPx = legacyPipDistancePx - spatialDistancePx;
  const rawPct =
    legacyPipDistancePx < 1
      ? 0
      : Math.round((savedPixelsPx / legacyPipDistancePx) * 100);
  const reductionPercent = clamp(rawPct, -99, 99);

  return {
    spatialDistancePx,
    legacyPipDistancePx,
    savedPixelsPx,
    reductionPercent,
    spatialVisualAngleDeg: pxToVisualAngleDeg(spatialDistancePx),
    legacyVisualAngleDeg: pxToVisualAngleDeg(legacyPipDistancePx),
    legacyPipRectPx,
    spatialTargetPx,
    legacyTargetPx,
  };
}

/* =========================================================
   4. IndexedDB + Cloud Deck REST Client + JSON v2 Codec
   ========================================================= */
const IDB_NAME = 'sightline-studio-v2';
const IDB_VERSION = 1;
const memCustomExhibits = new Map<string, StoredCustomExhibitRecord>();
const memExhibitPatches = new Map<string, StoredExhibitPatchRecord>();

function openStudioDb(): Promise<IDBDatabase | null> {
  if (typeof globalThis.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = globalThis.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('customExhibits')) {
          db.createObjectStore('customExhibits', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('exhibitPatches')) {
          db.createObjectStore('exhibitPatches', { keyPath: 'exhibitId' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[] | null> {
  const db = await openStudioDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut<T>(storeName: string, record: T): Promise<boolean> {
  const db = await openStudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(storeName: string, key: string): Promise<boolean> {
  const db = await openStudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function exhibitToCloudPayload(exhibit: ExhibitAsset): CloudDeckPayloadLike {
  return {
    schemaVersion: 2,
    slug: slugify(exhibit.id || exhibit.shortLabel),
    shortLabel: exhibit.shortLabel.slice(0, 32) || 'Exhibit',
    title: exhibit.title.slice(0, 140) || 'Sightline Exhibit',
    subtitle: exhibit.subtitle.slice(0, 300),
    sourceKind: exhibit.sourceKind,
    plateImage: exhibit.plateImage,
    plateAlt: exhibit.plateAlt.slice(0, 300) || exhibit.title.slice(0, 300),
    aspectWidth: clamp(Math.round(exhibit.aspectWidth || 1600), 100, 4096),
    aspectHeight: clamp(Math.round(exhibit.aspectHeight || 900), 100, 4096),
    pageCount: clamp(Math.round(exhibit.pageCount ?? 1), 1, 200),
    currentPage: clamp(Math.round(exhibit.currentPage ?? 1), 1, 200),
    extractedText: exhibit.extractedText?.slice(0, 12_000),
    attribution: {
      author: exhibit.attribution.author.slice(0, 120) || 'Sightline Creator',
      license: exhibit.attribution.license.slice(0, 120) || 'Local Workspace',
      date: exhibit.attribution.date.slice(0, 32) || new Date().toISOString().slice(0, 10),
      ...(exhibit.attribution.sourceUrl && /^https?:\/\//i.test(exhibit.attribution.sourceUrl)
        ? { sourceUrl: exhibit.attribution.sourceUrl }
        : {}),
    },
    glossary: exhibit.glossary.slice(0, 60).map((g) => g.slice(0, 64)),
    pins: exhibit.pins.slice(0, 40).map((p, idx) => ({
      id: p.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || `pin_${idx + 1}`,
      index: idx + 1,
      x: clamp(p.x, 0.06, 0.94),
      y: clamp(p.y, 0.06, 0.94),
      radius: clamp(p.radius, 0.08, 0.24),
      pageNumber: clamp(Math.round(p.pageNumber ?? 1), 1, 200),
      origin: p.origin ?? (exhibit.sourceKind === 'builtin' ? 'builtin' : 'manual'),
      ...(typeof p.confidence === 'number' ? { confidence: clamp(p.confidence, 0, 1) } : {}),
      title: p.title.slice(0, 90) || `Pin ${idx + 1}`,
      summary: p.summary.slice(0, 600),
      signingScript: p.signingScript.slice(0, 600) || p.title.slice(0, 90),
      ...(p.metricsLabel ? { metricsLabel: p.metricsLabel.slice(0, 80) } : {}),
      glossaryTerms: p.glossaryTerms.slice(0, 16).map((t) => t.slice(0, 64)),
      manualAvatarAnchor: p.manualAvatarAnchor ?? null,
      annotations: p.annotations.slice(0, 10).map((ann) => ({
        id: ann.id.slice(0, 80),
        createdAt: ann.createdAt.slice(0, 64),
        glanceText: ann.glanceText.slice(0, 1200),
        ...(ann.gazeText ? { gazeText: ann.gazeText.slice(0, 1200) } : {}),
        activeText: ann.activeText.slice(0, 1200),
        status: ann.status,
      })),
    })),
  };
}

function buildSchematicPlateFallback(title: string): string {
  const safe = title.replace(/[<>&"']/g, '').slice(0, 64);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#11151e"/><rect x="80" y="80" width="1440" height="740" rx="24" fill="#171d2a" stroke="#74b3ff" stroke-opacity="0.35" stroke-width="2"/><text x="140" y="180" fill="#f0f4fa" font-family="system-ui, sans-serif" font-size="40" font-weight="600">${safe}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function reencodeRasterDataUrl(
  dataUrl: string,
  maxWidth: number,
  quality: number,
): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / Math.max(1, img.width));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        resolve(jpeg);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

const fallbackDeckStore: Required<DeckStoreLike> = {
  async loadCustomExhibits() {
    const rows = await idbGetAll<StoredCustomExhibitRecord>('customExhibits');
    if (rows !== null) return rows;
    return Array.from(memCustomExhibits.values());
  },

  async saveCustomExhibit(record) {
    memCustomExhibits.set(record.id, record);
    await idbPut('customExhibits', record);
  },

  async deleteCustomExhibit(id) {
    memCustomExhibits.delete(id);
    await idbDelete('customExhibits', id);
  },

  async loadExhibitPatches() {
    const rows = await idbGetAll<StoredExhibitPatchRecord>('exhibitPatches');
    if (rows !== null) return rows;
    return Array.from(memExhibitPatches.values());
  },

  async saveExhibitPatch(patch) {
    memExhibitPatches.set(patch.exhibitId, patch);
    await idbPut('exhibitPatches', patch);
  },

  async loadPdfBuffer(exhibitId) {
    const rows = await fallbackDeckStore.loadCustomExhibits();
    const hit = rows.find((r) => r.id === exhibitId);
    return hit?.pdfBuffer ? hit.pdfBuffer.slice(0) : null;
  },

  async compactDeckForCloud(exhibit, threads = []) {
    const deck = exhibitToCloudPayload(exhibit);
    let compacted = false;
    let usedSchematicFallback = false;

    const measure = () =>
      utf8ByteLength(JSON.stringify({ deck, initialThreads: threads.slice(0, 50) }));

    if (
      measure() > MAX_CLOUD_TARGET_BYTES &&
      /^data:image\/(?:png|jpeg|webp);/i.test(deck.plateImage)
    ) {
      const steps: Array<[number, number]> = [
        [1280, 0.78],
        [960, 0.62],
        [720, 0.48],
      ];
      for (const [maxW, q] of steps) {
        const nextUrl = await reencodeRasterDataUrl(deck.plateImage, maxW, q);
        if (nextUrl) {
          deck.plateImage = nextUrl;
          compacted = true;
          if (measure() <= MAX_CLOUD_TARGET_BYTES) break;
        }
      }
    }

    if (measure() > MAX_CLOUD_TARGET_BYTES) {
      deck.extractedText = deck.extractedText?.slice(0, 2000);
      if (measure() > MAX_CLOUD_TARGET_BYTES && !BUILTIN_PLATE_RE.test(deck.plateImage)) {
        deck.plateImage = buildSchematicPlateFallback(deck.title);
        compacted = true;
        usedSchematicFallback = true;
      }
    }

    return {
      deck,
      payloadBytes: measure(),
      compacted,
      usedSchematicFallback,
    };
  },

  async publishCloudDeck({ apiBaseUrl, deck, deckId, initialThreads, fetchFn }) {
    const base = (apiBaseUrl ?? resolveDefaultApiBaseUrl()).replace(/\/+$/, '');
    const doFetch = fetchFn ?? fetch;
    const resp = await doFetch(`${base}/api/decks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(deckId ? { deckId } : {}),
        deck,
        ...(initialThreads && initialThreads.length > 0 ? { initialThreads } : {}),
      }),
    });
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new Error(errBody?.error?.message ?? `Cloud publish failed (${resp.status}).`);
    }
    return (await resp.json()) as PublishCloudDeckResultLike;
  },

  async fetchCloudDeck({ apiBaseUrl, deckId, fetchFn }) {
    const base = (apiBaseUrl ?? resolveDefaultApiBaseUrl()).replace(/\/+$/, '');
    const doFetch = fetchFn ?? fetch;
    const resp = await doFetch(`${base}/api/decks/${encodeURIComponent(deckId)}`);
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new Error(`Could not load shared deck (${resp.status}).`);
    }
    return (await resp.json()) as FetchCloudDeckResultLike;
  },

  async postPinThread({ apiBaseUrl, deckId, thread, fetchFn }) {
    const base = (apiBaseUrl ?? resolveDefaultApiBaseUrl()).replace(/\/+$/, '');
    const doFetch = fetchFn ?? fetch;
    const resp = await doFetch(`${base}/api/decks/${encodeURIComponent(deckId)}/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(thread),
    });
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new Error(errBody?.error?.message ?? `Could not post pin message (${resp.status}).`);
    }
    return (await resp.json()) as PostPinThreadResultLike;
  },

  serializeDeckFileV2(exhibit, threads = []) {
    const payload = {
      format: 'sightline-deck' as const,
      schemaVersion: 2 as const,
      exportedAtIso: new Date().toISOString(),
      deck: exhibitToCloudPayload(exhibit),
      threads: threads.slice(0, 200).map((t) => ({
        threadId: t.threadId,
        pinId: t.pinId,
        authorRole: t.authorRole,
        authorLabel: t.authorLabel,
        language: t.language,
        bodyText: t.bodyText,
        aslGlossHint: t.aslGlossHint ?? null,
        sourceModality: t.sourceModality,
        slgSigned: t.slgSigned,
        createdAtMs: t.createdAtMs,
      })),
    };
    return JSON.stringify(payload, null, 2);
  },

  parseAndValidateDeckFileV2(rawJson) {
    if (utf8ByteLength(rawJson) > MAX_JSON_IMPORT_BYTES) {
      return { ok: false, error: 'Deck file exceeds the 10 MB safety limit.' };
    }
    if (BYOK_KEY_REGEX.test(rawJson.trim()) || EMBEDDED_BYOK_KEY_RE.test(rawJson)) {
      return {
        ok: false,
        error: 'Deck file appears to contain an API key and was rejected for safety.',
      };
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      return { ok: false, error: 'Invalid JSON syntax in deck file.' };
    }

    if (parsed.format !== 'sightline-deck' || parsed.schemaVersion !== 2) {
      return { ok: false, error: 'Unsupported deck file format. Expected Sightline Deck v2.' };
    }

    const deck = parsed.deck as CloudDeckPayloadLike | undefined;
    if (!deck || !Array.isArray(deck.pins) || deck.pins.length === 0) {
      return { ok: false, error: 'Deck file must include at least one spatial pin.' };
    }

    let plateImage = String(deck.plateImage ?? '');
    if (!BUILTIN_PLATE_RE.test(plateImage) && !SAFE_DATA_IMAGE_RE.test(plateImage)) {
      return { ok: false, error: 'Deck file contains an unsupported diagram image source.' };
    }

    if (/^data:image\/svg\+xml;/i.test(plateImage)) {
      try {
        const commaIdx = plateImage.indexOf(',');
        const rawSvg = plateImage.includes(';base64,')
          ? atob(plateImage.slice(commaIdx + 1))
          : decodeURIComponent(plateImage.slice(commaIdx + 1));
        const clean = sanitizeSvgMarkup(rawSvg);
        plateImage = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean.sanitizedSvg)}`;
      } catch {
        return { ok: false, error: 'Could not sanitize embedded SVG diagram.' };
      }
    }

    const rawThreads = Array.isArray(parsed.threads)
      ? (parsed.threads as Array<Partial<PinThreadMessage>>)
      : [];
    const threads: PinThreadMessage[] = rawThreads
      .filter((t) => Boolean(t && t.pinId && t.bodyText))
      .slice(0, 200)
      .map((t, idx) => ({
        threadId: t.threadId ?? `thr_import_${Date.now()}_${idx}`,
        pinId: String(t.pinId),
        authorRole:
          t.authorRole === 'deaf_signer' || t.authorRole === 'hearing_partner' || t.authorRole === 'curator'
            ? t.authorRole
            : 'curator',
        authorLabel: String(t.authorLabel ?? 'Contributor').slice(0, 48),
        language: String(t.language ?? 'en').slice(0, 7),
        bodyText: String(t.bodyText ?? '').slice(0, 1200),
        aslGlossHint: t.aslGlossHint ? String(t.aslGlossHint).slice(0, 400) : null,
        sourceModality:
          t.sourceModality === 'slr_live' ||
          t.sourceModality === 'slr_gaze' ||
          t.sourceModality === 'asr_voice' ||
          t.sourceModality === 'typed_reply' ||
          t.sourceModality === 'curated'
            ? t.sourceModality
            : 'curated',
        slgSigned: Boolean(t.slgSigned),
        createdAtMs: typeof t.createdAtMs === 'number' ? t.createdAtMs : Date.now(),
      }));

    const corpus = [
      deck.title,
      deck.subtitle,
      deck.extractedText ?? '',
      ...(deck.glossary ?? []),
      ...deck.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...(p.glossaryTerms ?? [])]),
      ...threads.map((t) => `${t.authorLabel} ${t.bodyText}`),
    ];
    const safety = evaluateSharedSafetyGuardrail(corpus);
    if (safety.blocked) {
      return {
        ok: false,
        blockedByGuardrail: true,
        error:
          safety.userMessage ??
          'Imported deck contains restricted domain content under Sign-Speak Terms §3.5.',
      };
    }

    return {
      ok: true,
      deck: { ...deck, plateImage },
      threads,
    };
  },
};

const defaultV2Engines: SightlineV2Engines = {
  extractAutoPinsFromPdfDocument: fallbackExtractAutoPinsFromPdfDocument,
  extractAutoPinsFromSvg: fallbackExtractAutoPinsFromSvg,
  extractAutoPinsFromCanvas: fallbackExtractAutoPinsFromCanvas,
  createTourController: fallbackCreateTourController,
  deckStore: fallbackDeckStore,
  computeAttentionSplitMetrics: fallbackComputeAttentionSplitMetrics,
  generateInteractiveHtmlBundle: (payload) => generateStandaloneHtmlBundle(payload),
};

let registeredV2Engines: SightlineV2Engines = defaultV2Engines;

export function registerV2Engines(bundle: Partial<SightlineV2Engines>): void {
  registeredV2Engines = {
    ...defaultV2Engines,
    ...bundle,
    deckStore: {
      ...defaultV2Engines.deckStore,
      ...(bundle.deckStore ?? {}),
    },
  };
}

export function resetV2Engines(): void {
  registeredV2Engines = defaultV2Engines;
}

export function getV2Engines(): SightlineV2Engines {
  return registeredV2Engines;
}
