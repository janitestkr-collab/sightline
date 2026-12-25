import type { BundleExportPayload } from '../engine/types';
import type {
  AttentionComparatorMetrics,
  AttentionDomRect,
  ExhibitAsset,
  PinOrigin,
  PinThreadMessage,
  SpatialPin,
  StudyFlashcard,
  StudyProgressSnapshot,
  StudyQuizQuestion,
  ThreadAuthorRole,
  ThreadSourceModality,
  TourSnapshot,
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

export interface TourProgressTick {
  readonly stepProgress: number;
  readonly overallProgress: number;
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
  subscribeProgress?: (listener: (progress: TourProgressTick) => void) => () => void;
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
  readonly aspectWidth?: number;
  readonly aspectHeight?: number;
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
  editToken?: string;
  updatedAtMs: number;
}

export interface StoredExhibitPatchRecord {
  exhibitId: string;
  pins: SpatialPin[];
  glossary: string[];
  threads?: PinThreadMessage[];
  cloudDeckId?: string;
  editToken?: string;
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
  editToken?: string;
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
  loadEditToken?: (deckId: string) => Promise<string | null>;
  saveEditToken?: (deckId: string, editToken: string) => Promise<void>;
  compactDeckForCloud?: (
    exhibit: ExhibitAsset,
    threads?: readonly PinThreadMessage[],
  ) => Promise<CompactionResultLike>;
  publishCloudDeck?: (params: {
    apiBaseUrl?: string;
    deck: CloudDeckPayloadLike;
    deckId?: string;
    editToken?: string;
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
  serializeDeckFileV2?: (
    exhibit: ExhibitAsset,
    threads?: readonly PinThreadMessage[],
  ) => string;
  serializeDeckFileV2Async?: (
    exhibit: ExhibitAsset,
    threads?: readonly PinThreadMessage[],
  ) => Promise<string>;
  parseAndValidateDeckFileV2?: (rawJson: string) => ParsedDeckFileResultLike;
  parseAndValidateDeckFileV2Async?: (rawJson: string) => Promise<ParsedDeckFileResultLike>;
}

export interface StudyEngineLike {
  buildPinQuizQuestions?: (exhibit: ExhibitAsset) => readonly StudyQuizQuestion[];
  buildGlossaryFlashcards?: (exhibit: ExhibitAsset) => readonly StudyFlashcard[];
  buildGlossaryFlashcardsAsync?: (exhibit: ExhibitAsset) => Promise<readonly StudyFlashcard[]>;
  evaluatePinAttempt?: (expectedPinId: string, chosenPinId: string) => {
    readonly correct: boolean;
  };
  loadProgress?: (exhibitId: string) => Promise<StudyProgressSnapshot>;
  saveProgress?: (snapshot: StudyProgressSnapshot) => Promise<void>;
}

export interface SightlineV2Engines {
  readonly extractAutoPinsFromPdfDocument: (
    pdfDoc: AutoPinPdfDocumentLike,
    title?: string,
  ) => Promise<AutoPinExtractionResult>;
  readonly extractAutoPinsFromSvg: (
    sanitizedSvg: string,
    title?: string,
  ) => AutoPinExtractionResult | Promise<AutoPinExtractionResult>;
  readonly extractAutoPinsFromCanvas: (
    canvas: HTMLCanvasElement,
    title?: string,
  ) => AutoPinExtractionResult | Promise<AutoPinExtractionResult>;
  readonly createTourController: (hooks: TourControllerHooks) => TourControllerLike;
  readonly deckStore: DeckStoreLike;
  readonly computeAttentionSplitMetrics: (
    input: AttentionComparatorInput,
  ) => AttentionComparatorMetrics;
  readonly generateInteractiveHtmlBundle: (payload: InteractiveBundleExportPayload) => string;
  readonly generateInteractiveHtmlBundleAsync?: (
    payload: InteractiveBundleExportPayload,
  ) => Promise<string>;
  readonly studyEngine?: StudyEngineLike;
}

export function computeLegacyPipRect(stageRect: AttentionDomRect): AttentionDomRect {
  const width = Math.max(160, Math.min(300, Math.round(stageRect.width * 0.22)));
  const height = Math.max(112, Math.min(200, Math.round(stageRect.height * 0.28)));
  const margin = 16;
  return {
    x: Math.round(stageRect.x + Math.max(0, stageRect.width - width - margin)),
    y: Math.round(stageRect.y + Math.max(0, stageRect.height - height - margin)),
    width,
    height,
  };
}

export function exhibitToCloudPayload(exhibit: ExhibitAsset): CloudDeckPayloadLike {
  const slug =
    exhibit.id
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sightline-deck';
  return {
    schemaVersion: 2,
    slug: slug.slice(0, 48),
    shortLabel: exhibit.shortLabel.slice(0, 32),
    title: exhibit.title.slice(0, 120),
    subtitle: exhibit.subtitle.slice(0, 260),
    sourceKind: exhibit.sourceKind,
    plateImage: exhibit.plateImage,
    plateAlt: exhibit.plateAlt.slice(0, 320),
    aspectWidth: Math.max(100, Math.round(exhibit.aspectWidth || 1600)),
    aspectHeight: Math.max(100, Math.round(exhibit.aspectHeight || 900)),
    pageCount: Math.max(1, Math.round(exhibit.pageCount ?? 1)),
    currentPage: Math.max(1, Math.round(exhibit.currentPage ?? 1)),
    extractedText: exhibit.extractedText?.slice(0, 4000),
    attribution: {
      author: exhibit.attribution.author.slice(0, 120),
      license: exhibit.attribution.license.slice(0, 120),
      date: exhibit.attribution.date.slice(0, 32),
      sourceUrl: exhibit.attribution.sourceUrl,
    },
    glossary: exhibit.glossary.slice(0, 60),
    pins: exhibit.pins.slice(0, 40).map((pin, idx) => ({
      id: pin.id,
      index: idx + 1,
      x: pin.x,
      y: pin.y,
      radius: pin.radius,
      pageNumber: pin.pageNumber ?? 1,
      origin: pin.origin ?? (exhibit.sourceKind === 'builtin' ? 'builtin' : 'manual'),
      confidence: pin.confidence,
      title: pin.title.slice(0, 100),
      summary: pin.summary.slice(0, 500),
      signingScript: pin.signingScript.slice(0, 600),
      metricsLabel: pin.metricsLabel?.slice(0, 80),
      glossaryTerms: pin.glossaryTerms.slice(0, 12),
      manualAvatarAnchor: pin.manualAvatarAnchor ?? null,
      annotations: pin.annotations.slice(0, 4).map((ann) => ({
        id: ann.id,
        createdAt: ann.createdAt,
        glanceText: ann.glanceText.slice(0, 600),
        gazeText: ann.gazeText?.slice(0, 600),
        activeText: ann.activeText.slice(0, 600),
        status: ann.status,
      })),
    })),
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let cachedFullHtmlGenerator: ((payload: InteractiveBundleExportPayload) => string) | null = null;

/**
 * Dynamically loads bundle-exporter.ts only when HTML export is invoked, keeping the
 * 32 KB exporter completely out of the initial index.js critical bundle.
 */
export async function loadInteractiveHtmlBundleGenerator(): Promise<
  (payload: InteractiveBundleExportPayload) => string
> {
  if (cachedFullHtmlGenerator) return cachedFullHtmlGenerator;
  const mod = await import('../engine/bundle-exporter');
  cachedFullHtmlGenerator = mod.generateStandaloneHtmlBundle;
  return cachedFullHtmlGenerator;
}

function generateLightweightFallbackHtmlBundle(payload: InteractiveBundleExportPayload): string {
  if (cachedFullHtmlGenerator) {
    return cachedFullHtmlGenerator(payload);
  }
  const safeImg =
    payload.diagramDataUrl && /^data:image\//i.test(payload.diagramDataUrl)
      ? `<img src="${escapeHtml(payload.diagramDataUrl)}" alt="${escapeHtml(payload.exhibitAlt ?? payload.exhibitTitle)}" />`
      : '';
  const pinItems = payload.pins
    .map(
      (pin) =>
        `<li><h3>${escapeHtml(pin.title)}</h3><p>${escapeHtml(pin.explanation)}</p></li>`,
    )
    .join('');
  const translationSections = (payload.translations ?? [])
    .map((tr) => {
      const items = tr.pinSummaries
        .map(
          (item) =>
            `<li><strong>${escapeHtml(item.title)}:</strong> ${escapeHtml(item.text)}</li>`,
        )
        .join('');
      return `<section lang="${escapeHtml(tr.languageCode)}"><h2>${escapeHtml(tr.languageLabel)}</h2><ol>${items}</ol></section>`;
    })
    .join('');

  return [
    '<!DOCTYPE html>',
    `<html lang="${escapeHtml(payload.languageCode || 'en')}">`,
    `<head><meta charset="utf-8" /><title>${escapeHtml(payload.exhibitTitle)}</title></head>`,
    '<body>',
    '<a href="#main">Skip to main content</a>',
    `<main id="main"><h1>${escapeHtml(payload.exhibitTitle)}</h1>`,
    safeImg,
    `<ol>${pinItems}</ol>`,
    translationSections,
    `<p>${escapeHtml(payload.attribution ?? '')}</p>`,
    '</main></body></html>',
  ].join('');
}

function createNoopAutoPinResult(strategy: AutoPinSourceKind): AutoPinExtractionResult {
  return {
    pins: [],
    glossaryTerms: [],
    glossaryHint: '',
    extractedText: '',
    pagesScanned: 0,
    strategy,
  };
}

function createNoopTourController(hooks: TourControllerHooks): TourControllerLike {
  let snapshot: TourSnapshot = {
    status: 'idle',
    pauseReason: null,
    currentIndex: 0,
    totalSteps: 0,
    currentStep: null,
    stepProgress: 0,
    overallProgress: 0,
    awaitingSlgDone: false,
  };
  let steps: TourStep[] = [];
  const progressListeners = new Set<(p: TourProgressTick) => void>();

  const emit = () => {
    hooks.onStateChange(snapshot);
    for (const listener of progressListeners) {
      listener({ stepProgress: snapshot.stepProgress, overallProgress: snapshot.overallProgress });
    }
  };

  return {
    setSteps(next) {
      steps = [...next];
      snapshot = {
        ...snapshot,
        totalSteps: steps.length,
        currentIndex: Math.min(snapshot.currentIndex, Math.max(0, steps.length - 1)),
        currentStep: steps[snapshot.currentIndex] ?? null,
      };
      emit();
    },
    play(startIndex) {
      if (steps.length === 0) return;
      const idx = Math.max(0, Math.min(steps.length - 1, startIndex ?? snapshot.currentIndex));
      snapshot = {
        ...snapshot,
        status: 'playing',
        pauseReason: null,
        currentIndex: idx,
        currentStep: steps[idx] ?? null,
      };
      emit();
      if (steps[idx]) void hooks.onActivateStep(steps[idx]!, idx);
    },
    pause(reason = 'user') {
      snapshot = { ...snapshot, status: 'paused', pauseReason: reason };
      emit();
    },
    resume() {
      if (snapshot.status === 'paused') {
        snapshot = { ...snapshot, status: 'playing', pauseReason: null };
        emit();
      }
    },
    toggle() {
      if (snapshot.status === 'playing') this.pause('user');
      else this.play();
    },
    next() {
      if (snapshot.currentIndex + 1 < steps.length) this.jumpTo(snapshot.currentIndex + 1);
    },
    prev() {
      if (snapshot.currentIndex > 0) this.jumpTo(snapshot.currentIndex - 1);
    },
    jumpTo(index) {
      if (steps.length === 0) return;
      const idx = Math.max(0, Math.min(steps.length - 1, index));
      snapshot = { ...snapshot, currentIndex: idx, currentStep: steps[idx] ?? null };
      emit();
      if (steps[idx]) void hooks.onActivateStep(steps[idx]!, idx);
    },
    stop() {
      snapshot = {
        ...snapshot,
        status: 'idle',
        pauseReason: null,
        stepProgress: 0,
        overallProgress: 0,
      };
      emit();
    },
    notifySlgRenderDone() {},
    setHoverFocusPaused(paused) {
      if (paused && snapshot.status === 'playing') {
        snapshot = { ...snapshot, status: 'paused', pauseReason: 'hover_focus' };
        emit();
      } else if (!paused && snapshot.status === 'paused' && snapshot.pauseReason === 'hover_focus') {
        snapshot = { ...snapshot, status: 'playing', pauseReason: null };
        emit();
      }
    },
    getSnapshot: () => snapshot,
    subscribeProgress(listener) {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    dispose() {
      progressListeners.clear();
    },
  };
}

function computeMinimalAttentionMetrics(
  input: AttentionComparatorInput,
): AttentionComparatorMetrics {
  const legacyPipRectPx = input.legacyPipRectPx ?? computeLegacyPipRect(input.stageRect);
  const spatialTargetPx = {
    x: Math.round(input.spatialAvatarRectPx.x + input.spatialAvatarRectPx.width * 0.5),
    y: Math.round(input.spatialAvatarRectPx.y + input.spatialAvatarRectPx.height * 0.42),
  };
  const legacyTargetPx = {
    x: Math.round(legacyPipRectPx.x + legacyPipRectPx.width * 0.5),
    y: Math.round(legacyPipRectPx.y + legacyPipRectPx.height * 0.42),
  };
  const spatialDistancePx = Math.round(
    Math.hypot(spatialTargetPx.x - input.pinCenterPx.x, spatialTargetPx.y - input.pinCenterPx.y),
  );
  const legacyPipDistancePx = Math.round(
    Math.hypot(legacyTargetPx.x - input.pinCenterPx.x, legacyTargetPx.y - input.pinCenterPx.y),
  );
  const savedPixelsPx = legacyPipDistancePx - spatialDistancePx;
  const reductionPercent =
    legacyPipDistancePx > 0 ? Math.round((savedPixelsPx / legacyPipDistancePx) * 100) : 0;
  const toDeg = (px: number) =>
    Math.round(((2 * Math.atan(px / (2 * 2268)) * 180) / Math.PI) * 10) / 10;
  return {
    spatialDistancePx,
    legacyPipDistancePx,
    savedPixelsPx,
    reductionPercent,
    spatialVisualAngleDeg: toDeg(spatialDistancePx),
    legacyVisualAngleDeg: toDeg(legacyPipDistancePx),
    legacyPipRectPx,
    spatialTargetPx,
    legacyTargetPx,
  };
}

const defaultV2Engines: SightlineV2Engines = {
  extractAutoPinsFromPdfDocument: async () => createNoopAutoPinResult('auto_pdf'),
  extractAutoPinsFromSvg: () => createNoopAutoPinResult('auto_svg'),
  extractAutoPinsFromCanvas: () => createNoopAutoPinResult('auto_raster'),
  createTourController: createNoopTourController,
  deckStore: {},
  computeAttentionSplitMetrics: computeMinimalAttentionMetrics,
  generateInteractiveHtmlBundle: generateLightweightFallbackHtmlBundle,
  generateInteractiveHtmlBundleAsync: async (payload) => {
    const gen = await loadInteractiveHtmlBundleGenerator();
    return gen(payload);
  },
  studyEngine: undefined,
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
    studyEngine: bundle.studyEngine ?? defaultV2Engines.studyEngine,
  };
}

export function resetV2Engines(): void {
  registeredV2Engines = defaultV2Engines;
}

export function getV2Engines(): SightlineV2Engines {
  return registeredV2Engines;
}
