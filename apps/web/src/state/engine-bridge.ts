import {
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
} from '@sightline/shared/constants';
import {
  extractGlossary,
  formatGlossaryHint as formatSharedGlossaryHint,
} from '@sightline/shared/glossary';
import {
  evaluateSafetyGuardrail as evaluateSharedSafetyGuardrail,
  type ProhibitedDomainCategory,
} from '@sightline/shared/safety-guardrail';
import { diffWords } from '@sightline/shared/word-diff';
import {
  computeClampedDimensions,
  loadArtifactFile,
  loadPdfArtifact,
  type PdfJsModuleLike,
} from '../engine/artifact-loader';
import {
  generateWebVtt,
  triggerBrowserDownload,
} from '../engine/bundle-exporter';
import { createSightlineLiveAdapter } from '../engine/live-adapter';
import { solveSafeQuadrant as solveEngineSafeQuadrant } from '../engine/safe-quadrant';
import { BUILTIN_EXHIBITS, OFFLINE_TRANSLATIONS } from '../exhibits';
import {
  getV2Engines,
  type AutoPinPdfDocumentLike,
  type AutoPinPdfTextItemLike,
  type BundlePinThread,
} from './v2-engine-registry';
import type {
  AvatarAnchor,
  ExhibitAsset,
  GuardrailCategory,
  GuardrailResult,
  SafeQuadrantLayout,
  SightlineEngineAdapter,
  SpatialPin,
  TargetLanguage,
  TranscriptSegment,
  WordDiffToken,
} from './types';

export { BYOK_HEADER_NAME, BYOK_KEY_REGEX };

const BYOK_SESSION_KEY = 'sightline.byok.key';

export function readSessionByokKey(): string | null {
  try {
    const val = window.sessionStorage.getItem(BYOK_SESSION_KEY);
    return val && BYOK_KEY_REGEX.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function writeSessionByokKey(key: string | null): void {
  try {
    if (!key) {
      window.sessionStorage.removeItem(BYOK_SESSION_KEY);
    } else if (BYOK_KEY_REGEX.test(key.trim())) {
      window.sessionStorage.setItem(BYOK_SESSION_KEY, key.trim());
    }
  } catch {
    // Ignore restricted sessionStorage environments
  }
}

/**
 * Deterministic Domain Glossary Extractor delegated directly to @sightline/shared.
 */
export function extractDomainGlossary(texts: string[], existing: string[] = []): string[] {
  return extractGlossary({
    texts,
    extraTerms: existing,
    maxLength: DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
  }).terms;
}

export function formatGlossaryHint(
  terms: string[],
  maxChars: number = DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
): string {
  return formatSharedGlossaryHint({ extraTerms: terms }, maxChars);
}

/**
 * Deterministic EULA §5.1 / Commercial Terms §3.5 Banned-Domain Guardrail
 * delegated directly to @sightline/shared (Single Source of Truth with Worker API).
 */
const SHARED_CATEGORY_META: Record<
  ProhibitedDomainCategory,
  { category: GuardrailCategory; title: string }
> = {
  medical_emergencies: {
    category: 'medical_emergency',
    title: 'Emergency Dispatch & Triage Restricted',
  },
  health_diagnostics: {
    category: 'health_diagnostics',
    title: 'Clinical Health Diagnostics Restricted',
  },
  life_critical_equipment: {
    category: 'life_critical_equipment',
    title: 'Life-Critical Equipment Operation Restricted',
  },
  financial_lending_eligibility: {
    category: 'financial_credit',
    title: 'Credit & Lending Eligibility Restricted',
  },
  law_enforcement: {
    category: 'law_enforcement',
    title: 'Law Enforcement & Interrogation Restricted',
  },
};

export function evaluateSafetyGuardrail(texts: string[]): GuardrailResult {
  const shared = evaluateSharedSafetyGuardrail(texts);
  if (!shared.blocked) {
    return { blocked: false };
  }

  const firstCategory = shared.categories[0];
  const meta = firstCategory ? SHARED_CATEGORY_META[firstCategory] : undefined;
  const matchedTerms = Array.from(
    new Set(shared.matches.flatMap((m) => m.signals)),
  ).slice(0, 4);

  return {
    blocked: true,
    category: meta?.category,
    title: meta?.title ?? 'Restricted Domain Content',
    policyClause: shared.policyReference,
    explanation:
      shared.userMessage ??
      'Sign-Speak APIs cannot process prohibited high-risk domain content under Terms §3.5.',
    matchedTerms,
  };
}

/**
 * Deterministic Word-Diff Engine delegated directly to @sightline/shared (diffWords).
 */
export function computeWordDiff(beforeText: string, afterText: string): WordDiffToken[] {
  const result = diffWords(beforeText, afterText);
  return result.ops.map((op) => ({
    op: op.type === 'removed' ? 'remove' : op.type === 'added' ? 'add' : 'equal',
    text: op.value,
  }));
}

/**
 * Smart Safe-Quadrant Auto-Anchoring & Sightline Tether Geometry Solver
 * delegated directly to W3-B apps/web/src/engine/safe-quadrant.ts.
 */
export function solveSafeQuadrant(params: {
  pinX: number;
  pinY: number;
  avatarScale: number;
  manualAnchor?: AvatarAnchor | null;
  compactMobile?: boolean;
  stageWidthPx?: number;
  stageHeightPx?: number;
}): SafeQuadrantLayout {
  const widthPx = params.stageWidthPx ?? (params.compactMobile ? 390 : 1440);
  const heightPx = params.stageHeightPx ?? (params.compactMobile ? 320 : 640);

  const solved = solveEngineSafeQuadrant({
    pin: { x: params.pinX, y: params.pinY },
    stageWidthPx: widthPx,
    stageHeightPx: heightPx,
    avatarScale: params.avatarScale,
    avatarBaseWidthRatio: 0.31,
    manualAnchor: params.manualAnchor ?? null,
  });

  let avatarX = solved.avatarRect.x;
  let avatarY = solved.avatarRect.y;
  const avatarW = solved.avatarRect.width;
  const avatarH = solved.avatarRect.height;
  let tetherElbow = solved.tether.elbow;
  let tetherEnd = solved.tether.end;

  // Mandate #7: Anchor desktop Spatial avatar tightly adjacent to the active pin's focus halo
  // while keeping the exhibit artwork corridor clear (0% halo/diagram overlap, ~40-56% real saccade savings)
  if (!params.manualAnchor && !solved.dockedBelowStage) {
    const haloGap = 0.015;
    const minMargin = 0.02;
    const maxAvatarX = Math.max(minMargin, 1 - avatarW - minMargin);
    if (solved.side === 'right') {
      const tightRightX = Math.max(0.45, solved.focusHaloRect.x + solved.focusHaloRect.width + haloGap);
      avatarX = Math.min(maxAvatarX, Math.max(minMargin, tightRightX));
    } else if (solved.side === 'left') {
      const tightLeftX = Math.min(0.55 - avatarW, solved.focusHaloRect.x - haloGap - avatarW);
      avatarX = Math.min(maxAvatarX, Math.max(minMargin, tightLeftX));
    }
    const shoulderX = solved.side === 'right' ? avatarX : avatarX + avatarW;
    const shoulderY = Math.min(0.94, Math.max(0.06, avatarY + avatarH * 0.28));
    tetherEnd = { x: shoulderX, y: shoulderY };
    tetherElbow = {
      x: params.pinX + (shoulderX - params.pinX) * 0.42,
      y: shoulderY,
    };
  }

  return {
    side: solved.side,
    avatarX,
    avatarY,
    avatarW,
    avatarH,
    dockedBelowStage: solved.dockedBelowStage,
    tetherStart: solved.tether.start,
    tetherElbow,
    tetherEnd,
  };
}

/**
 * WebVTT Generator delegated directly to W3-B apps/web/src/engine/bundle-exporter.ts.
 */
export function buildWebVtt(segments: TranscriptSegment[], fallbackPins: SpatialPin[]): string {
  const cues =
    segments.length > 0
      ? segments.map((seg, idx) => {
          const start = seg.startSec ?? idx * 4;
          const end = seg.endSec ?? start + 3.8;
          return { id: seg.id, start, end, text: seg.text };
        })
      : fallbackPins.map((pin, idx) => ({
          id: pin.id,
          start: idx * 6,
          end: idx * 6 + 5.6,
          text: `${pin.title}: ${pin.signingScript}`,
        }));
  return generateWebVtt(cues);
}

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  ko: 'Korean',
  fr: 'French',
  zh: 'Chinese',
};

const ALL_OFFLINE_TRANSLATION_LANGS: readonly TargetLanguage[] = ['es', 'ko', 'fr', 'zh'];

const inlineExhibitImageCache = new Map<string, string>();

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return '';
}

function inferImageMimeType(url: string, contentTypeHeader?: string | null): string {
  const header = (contentTypeHeader ?? '').split(';')[0]?.trim().toLowerCase();
  if (header && /^image\/(?:png|jpeg|webp|svg\+xml)$/i.test(header)) {
    return header;
  }
  const lower = url.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

export function clearInlineExhibitImageCache(): void {
  inlineExhibitImageCache.clear();
}

/**
 * Fetches same-origin exhibit plates (e.g. /exhibits/noaa-lightning.jpg) and encodes them
 * as base64 data URIs so standalone offline HTML exports embed the visual diagram.
 */
export async function resolveInlineImageDataUrl(
  imageUrl: string,
  fetchFn?: typeof fetch,
): Promise<string | undefined> {
  if (!imageUrl) return undefined;
  if (/^data:image\//i.test(imageUrl)) {
    return imageUrl;
  }
  const cached = inlineExhibitImageCache.get(imageUrl);
  if (cached) {
    return cached;
  }

  const doFetch = fetchFn ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!doFetch) return undefined;

  try {
    const resp = await doFetch(imageUrl);
    if (!resp.ok) return undefined;
    const buffer = await resp.arrayBuffer();
    if (buffer.byteLength === 0) return undefined;
    const mime = inferImageMimeType(imageUrl, resp.headers.get('content-type'));
    const dataUrl = `data:${mime};base64,${arrayBufferToBase64(buffer)}`;
    inlineExhibitImageCache.set(imageUrl, dataUrl);
    return dataUrl;
  } catch {
    return undefined;
  }
}

export async function primeBuiltinExhibitImages(fetchFn?: typeof fetch): Promise<void> {
  await Promise.all(
    BUILTIN_EXHIBITS.map((exhibit) => resolveInlineImageDataUrl(exhibit.plateImage, fetchFn)),
  );
}

export interface StandaloneHtmlBundleParams {
  exhibit: ExhibitAsset;
  segments: TranscriptSegment[];
  translatedCaptions: Record<string, string>;
  activeLanguage: TargetLanguage;
  diagramDataUrlOverride?: string;
}

/**
 * Standalone WCAG AAA Braille-Ready Single-File HTML Bundle Generator
 * delegated directly to W3-B apps/web/src/engine/bundle-exporter.ts.
 */
export function buildStandaloneHtmlBundle(params: StandaloneHtmlBundleParams): string {
  const { exhibit, segments, translatedCaptions, activeLanguage, diagramDataUrlOverride } = params;

  const languageCodes = new Set<string>(
    Object.entries(translatedCaptions)
      .filter(([, text]) => Boolean(text))
      .map(([code]) => code),
  );
  if (activeLanguage !== 'en') {
    languageCodes.add(activeLanguage);
  }
  // Mandate #2: Always bundle all 4 built-in offline translations (es/ko/fr/zh) whenever available
  for (const langCode of ALL_OFFLINE_TRANSLATION_LANGS) {
    if (exhibit.pins.some((pin) => Boolean(OFFLINE_TRANSLATIONS[pin.id]?.[langCode]))) {
      languageCodes.add(langCode);
    }
  }

  const translations = Array.from(languageCodes)
    .map((code) => {
      const targetCode = code as TargetLanguage;
      const pinSummaries: Array<{ pinId: string; title: string; text: string }> = [];
      for (const pin of exhibit.pins) {
        const offlineTranslated = OFFLINE_TRANSLATIONS[pin.id]?.[targetCode];
        if (offlineTranslated) {
          pinSummaries.push({
            pinId: pin.id,
            title: pin.title,
            text: offlineTranslated,
          });
        }
      }
      const activeText = translatedCaptions[code];
      if (activeText && !pinSummaries.some((s) => s.text === activeText)) {
        pinSummaries.unshift({
          pinId: 'active-caption',
          title: 'Active Spatial Caption',
          text: activeText,
        });
      }
      return {
        languageCode: code,
        languageLabel: LANGUAGE_LABELS[code] ?? code.toUpperCase(),
        pinSummaries,
      };
    })
    .filter((edition) => edition.pinSummaries.length > 0);

  const resolvedPlateDataUrl =
    diagramDataUrlOverride && /^data:image\//i.test(diagramDataUrlOverride)
      ? diagramDataUrlOverride
      : /^data:image\//i.test(exhibit.plateImage)
        ? exhibit.plateImage
        : inlineExhibitImageCache.get(exhibit.plateImage);

  const threads: BundlePinThread[] = (exhibit.threads ?? []).map((t) => ({
    threadId: t.threadId,
    pinId: t.pinId,
    authorRole: t.authorRole,
    authorLabel: t.authorLabel,
    language: t.language,
    bodyText: t.bodyText,
    sourceModality: t.sourceModality,
    slgSigned: t.slgSigned,
    createdAtIso: new Date(t.createdAtMs).toISOString(),
  }));

  return getV2Engines().generateInteractiveHtmlBundle({
    exhibitTitle: exhibit.title,
    exhibitSlug: exhibit.id,
    exhibitAlt: exhibit.plateAlt,
    aspectWidth: exhibit.aspectWidth || 1600,
    aspectHeight: exhibit.aspectHeight || 900,
    languageCode: activeLanguage,
    exportedAtIso: new Date().toISOString(),
    attribution: `${exhibit.attribution.author} (${exhibit.attribution.license}, ${exhibit.attribution.date})`,
    diagramDataUrl: resolvedPlateDataUrl,
    glossaryTerms: exhibit.glossary,
    translations,
    threads,
    pins: exhibit.pins.map((pin) => {
      const latest = pin.annotations[0];
      const pinHasScript = Boolean(pin.signingScript.trim() || pin.summary.trim());
      return {
        id: pin.id,
        index: pin.index,
        title: pin.title,
        explanation: `${pin.summary} (${pin.signingScript})`,
        x: pin.x,
        y: pin.y,
        radius: pin.radius,
        pageNumber: pin.pageNumber ?? 1,
        glossaryTerms: pin.glossaryTerms,
        annotation: latest
          ? {
              id: latest.id,
              glanceDraft: latest.glanceText,
              gazeRefined: latest.gazeText,
              acceptedText: latest.activeText,
              status:
                latest.status === 'gaze_accepted'
                  ? 'accepted'
                  : latest.status === 'gaze_reverted'
                    ? 'reverted'
                    : latest.status === 'gaze_ready'
                      ? 'refined'
                      : 'draft',
              segments: latest.segments.map((s, idx) => ({
                id: s.id,
                start: s.startSec ?? idx * 4,
                end: s.endSec ?? idx * 4 + 3.8,
                text: s.text,
              })),
            }
          : !pinHasScript && segments.length > 0 && pin.index === 1
            ? {
                id: 'ann_session_transcript',
                glanceDraft: segments.map((s) => s.text).join(' '),
                acceptedText: segments.map((s) => s.text).join(' '),
                status: 'draft',
                segments: segments.map((s, idx) => ({
                  id: s.id,
                  start: s.startSec ?? idx * 4,
                  end: s.endSec ?? idx * 4 + 3.8,
                  text: s.text,
                })),
              }
            : undefined,
      };
    }),
  });
}

/**
 * Async standalone HTML bundle builder that fetches & base64-inlines built-in
 * /exhibits/*.jpg diagram plates on demand before generating the offline archive.
 */
export async function buildStandaloneHtmlBundleAsync(
  params: StandaloneHtmlBundleParams,
  fetchFn?: typeof fetch,
): Promise<string> {
  const inlineDataUrl =
    params.diagramDataUrlOverride ??
    (await resolveInlineImageDataUrl(params.exhibit.plateImage, fetchFn));
  return buildStandaloneHtmlBundle({
    ...params,
    diagramDataUrlOverride: inlineDataUrl,
  });
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  triggerBrowserDownload(blob, filename, blob.type || 'application/octet-stream');
}

export interface ExtendedPdfJsModuleLike extends PdfJsModuleLike {
  getDocument(params: { readonly data: Uint8Array; readonly isEvalSupported?: boolean }): {
    readonly promise: Promise<AutoPinPdfDocumentLike>;
  };
}

/**
 * Client-Side Artifact Loader (PNG / JPG / WEBP / SVG allowlist sanitizer / PDF lazy pdfjs-dist rasterizer)
 * delegated directly to W3-B apps/web/src/engine/artifact-loader.ts.
 * Preserves full PDF.js text geometry (transform, width, height, hasEOL) and convertToViewportPoint
 * for zero-cost v2 Auto-Pin spatial extraction across both pre-merge and post-merge engine builds.
 */
export async function loadLazyPdfJsAdapter(): Promise<ExtendedPdfJsModuleLike> {
  const [pdfjs, workerUrlMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  if (typeof workerUrlMod.default === 'string' && workerUrlMod.default.length > 0) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
  }
  const adapter: ExtendedPdfJsModuleLike = {
    getDocument: ({ data, isEvalSupported }) => {
      const docInit = {
        data,
        useSystemFonts: true,
        isEvalSupported: isEvalSupported ?? false,
      } as Parameters<typeof pdfjs.getDocument>[0];
      return {
        promise: pdfjs
          .getDocument(docInit)
          .promise.then((doc): AutoPinPdfDocumentLike => ({
            numPages: doc.numPages,
            getPage: async (pageNumber: number) => {
              const page = await doc.getPage(pageNumber);
              return {
                getViewport: ({ scale }: { scale: number }) => {
                  const vp = page.getViewport({ scale });
                  return {
                    width: vp.width,
                    height: vp.height,
                    convertToViewportPoint: (x: number, y: number): readonly [number, number] => {
                      const pt = vp.convertToViewportPoint(x, y);
                      return [pt[0] ?? x, pt[1] ?? vp.height - y];
                    },
                  };
                },
                render: ({
                  canvasContext,
                  viewport,
                }: {
                  canvasContext: unknown;
                  viewport: { width: number; height: number };
                }) => {
                  const ctx = canvasContext as CanvasRenderingContext2D;
                  const baseVp = page.getViewport({ scale: 1 });
                  const ratio =
                    baseVp.width > 0 ? viewport.width / baseVp.width : 1;
                  const realVp = page.getViewport({ scale: ratio });
                  return {
                    promise: page.render({
                      canvasContext: ctx,
                      viewport: realVp,
                      canvas: ctx.canvas,
                    }).promise,
                  };
                },
                getTextContent: async () => {
                  const content = await page.getTextContent();
                  const mappedItems: AutoPinPdfTextItemLike[] = content.items.map((rawItem) => {
                    const item = rawItem as {
                      str?: unknown;
                      transform?: readonly number[];
                      width?: number;
                      height?: number;
                      hasEOL?: boolean;
                    };
                    return {
                      str: typeof item.str === 'string' ? item.str : '',
                      transform: Array.isArray(item.transform) ? item.transform : undefined,
                      width: typeof item.width === 'number' ? item.width : undefined,
                      height: typeof item.height === 'number' ? item.height : undefined,
                      hasEOL: typeof item.hasEOL === 'boolean' ? item.hasEOL : undefined,
                    };
                  });
                  return { items: mappedItems };
                },
              };
            },
            destroy: () => doc.destroy(),
          })),
      };
    },
  };
  return adapter;
}

export async function openPdfDocumentForAutoPin(
  buffer: ArrayBuffer,
  pdfJs?: ExtendedPdfJsModuleLike,
): Promise<AutoPinPdfDocumentLike> {
  const workingCopy = buffer.slice(0);
  const loader = pdfJs ?? (await loadLazyPdfJsAdapter());
  return loader.getDocument({ data: new Uint8Array(workingCopy), isEvalSupported: false }).promise;
}

export interface LoadedCustomArtifactResult {
  kind: 'pdf' | 'svg' | 'png' | 'jpg' | 'webp';
  dataUrl: string;
  sanitizedSvg?: string;
  aspectWidth: number;
  aspectHeight: number;
  extractedText: string;
  shortLabel: string;
  title: string;
  pageCount: number;
  currentPage: number;
  pdfBuffer?: ArrayBuffer;
  pdfThumbnails?: Record<number, string>;
  precomputedAutoPin?: import('./v2-engine-registry').AutoPinExtractionResult;
}

const MAX_PDF_THUMBNAIL_PAGES = 12;

/**
 * Single-pass PDF loader (Mandate #4): parses the PDF document ONCE to rasterize page 1,
 * generate lightweight page thumbnails for the PDF Thumbnail Strip, and extract auto-pins
 * without reparsing or re-cloning the PDF worker payload a second time.
 */
export async function loadCustomPdfSinglePass(
  buffer: ArrayBuffer,
  options?: {
    filename?: string;
    pageNumber?: number;
    pdfJs?: ExtendedPdfJsModuleLike;
    extractAutoPins?: boolean;
    createCanvas?: () => {
      width: number;
      height: number;
      getContext(contextId: '2d'): unknown;
      toDataURL(type?: string, quality?: number): string;
    };
  },
): Promise<LoadedCustomArtifactResult & { pdfBuffer: ArrayBuffer }> {
  const preservedBuffer = buffer.slice(0);
  const workingCopy = buffer.slice(0);
  const loader = options?.pdfJs ?? (await loadLazyPdfJsAdapter());
  const rawTitle = (options?.filename ?? 'Uploaded PDF').replace(/\.pdf$/i, '');
  const cleanTitle = rawTitle.replace(/[_-]+/g, ' ').trim() || 'Uploaded PDF';
  const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;

  const pdfDoc = await loader.getDocument({
    data: new Uint8Array(workingCopy),
    isEvalSupported: false,
  }).promise;

  try {
    const pageCount = Math.max(1, pdfDoc.numPages);
    const selectedPage = Math.min(pageCount, Math.max(1, Math.floor(options?.pageNumber ?? 1)));
    const page = await pdfDoc.getPage(selectedPage);
    const baseVp = page.getViewport({ scale: 1 });
    const clamped = computeClampedDimensions(baseVp.width, baseVp.height, 2048);
    const viewport = page.getViewport({ scale: clamped.scale });

    const makeCanvas =
      options?.createCanvas ??
      (() => {
        if (typeof document === 'undefined') {
          throw new Error('Document is unavailable for PDF rasterization.');
        }
        return document.createElement('canvas');
      });

    const canvas = makeCanvas();
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create 2D canvas context for PDF rasterization.');
    }
    await page.render({ canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/png');

    const textContent = await page.getTextContent();
    const extractedText = textContent.items
      .map((item) => item.str ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Generate compact JPEG thumbnails for multi-page PDF Thumbnail Strip in the same pass
    const pdfThumbnails: Record<number, string> = {};
    if (pageCount > 1 && typeof document !== 'undefined') {
      const thumbLimit = Math.min(pageCount, MAX_PDF_THUMBNAIL_PAGES);
      for (let p = 1; p <= thumbLimit; p += 1) {
        try {
          const thumbPage = p === selectedPage ? page : await pdfDoc.getPage(p);
          const tvpBase = thumbPage.getViewport({ scale: 1 });
          const thumbScale = Math.min(1, 144 / Math.max(1, tvpBase.width));
          const tvp = thumbPage.getViewport({ scale: thumbScale });
          const thumbCanvas = makeCanvas();
          thumbCanvas.width = Math.max(1, Math.round(tvp.width));
          thumbCanvas.height = Math.max(1, Math.round(tvp.height));
          const tctx = thumbCanvas.getContext('2d');
          if (tctx) {
            await thumbPage.render({ canvasContext: tctx, viewport: tvp }).promise;
            pdfThumbnails[p] = thumbCanvas.toDataURL('image/jpeg', 0.72);
          }
        } catch {
          // Skip failed thumbnail gracefully
        }
      }
    }

    let precomputedAutoPin: import('./v2-engine-registry').AutoPinExtractionResult | undefined;
    if (options?.extractAutoPins) {
      try {
        precomputedAutoPin = await getV2Engines().extractAutoPinsFromPdfDocument(pdfDoc, cleanTitle);
      } catch {
        precomputedAutoPin = undefined;
      }
    }

    return {
      kind: 'pdf',
      dataUrl,
      aspectWidth: canvas.width || 1600,
      aspectHeight: canvas.height || 900,
      extractedText: extractedText || cleanTitle,
      shortLabel,
      title: cleanTitle,
      pageCount,
      currentPage: selectedPage,
      pdfBuffer: preservedBuffer,
      pdfThumbnails: Object.keys(pdfThumbnails).length > 0 ? pdfThumbnails : undefined,
      precomputedAutoPin,
    };
  } finally {
    await pdfDoc.destroy?.();
  }
}

export async function loadCustomPdfPage(
  buffer: ArrayBuffer,
  pageNum: number,
  options?: {
    filename?: string;
    pdfJs?: PdfJsModuleLike;
    createCanvas?: () => {
      width: number;
      height: number;
      getContext(contextId: '2d'): unknown;
      toDataURL(type?: string, quality?: number): string;
    };
  },
): Promise<LoadedCustomArtifactResult & { pdfBuffer: ArrayBuffer }> {
  // Clone before passing into pdfjs-dist so Web Worker ArrayBuffer transfer never detaches caller buffer
  const preservedBuffer = buffer.slice(0);
  const workingCopy = buffer.slice(0);
  const pdfJs = options?.pdfJs ?? (await loadLazyPdfJsAdapter());
  const loaded = await loadPdfArtifact(new Uint8Array(workingCopy), {
    filename: options?.filename ?? 'Uploaded PDF',
    pageNumber: Math.max(1, Math.floor(pageNum)),
    pdfJs,
    createCanvas: options?.createCanvas,
  });

  const cleanTitle = loaded.title.replace(/[_-]+/g, ' ').trim() || 'Uploaded PDF';
  const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;

  return {
    kind: 'pdf',
    dataUrl: loaded.dataUrl,
    sanitizedSvg: loaded.sanitizedSvg,
    aspectWidth: loaded.width || 1600,
    aspectHeight: loaded.height || 900,
    extractedText: loaded.extractedText || cleanTitle,
    shortLabel,
    title: cleanTitle,
    pageCount: loaded.pageCount,
    currentPage: loaded.selectedPage,
    pdfBuffer: preservedBuffer,
  };
}

export async function loadCustomArtifactFile(
  file: File,
  pageNumber = 1,
  options?: { extractAutoPins?: boolean },
): Promise<LoadedCustomArtifactResult> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    const buffer = await file.arrayBuffer();
    return loadCustomPdfSinglePass(buffer, {
      filename: file.name,
      pageNumber,
      extractAutoPins: options?.extractAutoPins,
    });
  }

  const loaded = await loadArtifactFile(file);

  const cleanTitle = loaded.title.replace(/[_-]+/g, ' ').trim() || 'Uploaded Artifact';
  const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;

  return {
    kind: loaded.kind,
    dataUrl: loaded.dataUrl,
    sanitizedSvg: loaded.sanitizedSvg,
    aspectWidth: loaded.width || 1600,
    aspectHeight: loaded.height || 900,
    extractedText: loaded.extractedText || cleanTitle,
    shortLabel,
    title: cleanTitle,
    pageCount: loaded.pageCount,
    currentPage: loaded.selectedPage,
  };
}

/**
 * Pluggable Engine Adapter Registry
 * Registered with createSightlineLiveAdapter() in apps/web/src/main.tsx
 * (and lazily initialized to the real W3-B live adapter if accessed directly).
 * Mandate #4: Zero boot-time eager JPEG preloading (plates are fetched lazily on HTML export).
 */
let externalAdapter: SightlineEngineAdapter | null = null;

export function registerSightlineEngine(adapter: SightlineEngineAdapter): void {
  externalAdapter = adapter;
}

export function getSightlineEngine(): SightlineEngineAdapter {
  if (!externalAdapter) {
    externalAdapter = createSightlineLiveAdapter();
  }
  return externalAdapter;
}
