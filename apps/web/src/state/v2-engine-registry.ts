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
  readonly generateInteractiveHtmlBundle?: (payload: InteractiveBundleExportPayload) => string;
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

export { exhibitToCloudPayload } from './export-bridge';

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

function createNoopTourController(_hooks: TourControllerHooks): TourControllerLike {
  const snapshot: TourSnapshot = {
    status: 'idle',
    pauseReason: null,
    currentIndex: 0,
    totalSteps: 0,
    currentStep: null,
    stepProgress: 0,
    overallProgress: 0,
    awaitingSlgDone: false,
  };
  const noop = () => {};
  return {
    setSteps: noop,
    play: noop,
    pause: noop,
    resume: noop,
    toggle: noop,
    next: noop,
    prev: noop,
    jumpTo: noop,
    stop: noop,
    notifySlgRenderDone: noop,
    setHoverFocusPaused: noop,
    getSnapshot: () => snapshot,
    subscribeProgress: () => noop,
    dispose: noop,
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
  generateInteractiveHtmlBundle: undefined,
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
