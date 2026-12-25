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
  loadArtifactFile,
  type PdfJsModuleLike,
} from '../engine/artifact-loader';
import {
  generateStandaloneHtmlBundle,
  generateWebVtt,
  triggerBrowserDownload,
} from '../engine/bundle-exporter';
import { createSightlineLiveAdapter } from '../engine/live-adapter';
import { solveSafeQuadrant as solveEngineSafeQuadrant } from '../engine/safe-quadrant';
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

  return {
    side: solved.side,
    avatarX: solved.avatarRect.x,
    avatarY: solved.avatarRect.y,
    avatarW: solved.avatarRect.width,
    avatarH: solved.avatarRect.height,
    dockedBelowStage: solved.dockedBelowStage,
    tetherStart: solved.tether.start,
    tetherElbow: solved.tether.elbow,
    tetherEnd: solved.tether.end,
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

/**
 * Standalone WCAG AAA Braille-Ready Single-File HTML Bundle Generator
 * delegated directly to W3-B apps/web/src/engine/bundle-exporter.ts.
 */
export function buildStandaloneHtmlBundle(params: {
  exhibit: ExhibitAsset;
  segments: TranscriptSegment[];
  translatedCaptions: Record<string, string>;
  activeLanguage: TargetLanguage;
}): string {
  const { exhibit, segments, translatedCaptions, activeLanguage } = params;
  const translations = Object.entries(translatedCaptions)
    .filter(([, text]) => Boolean(text))
    .map(([code, text]) => ({
      languageCode: code,
      languageLabel: LANGUAGE_LABELS[code] ?? code.toUpperCase(),
      pinSummaries: [
        {
          pinId: 'active-caption',
          title: 'Active Spatial Caption',
          text,
        },
      ],
    }));

  const isInlineDataImage = /^data:image\//i.test(exhibit.plateImage);

  return generateStandaloneHtmlBundle({
    exhibitTitle: exhibit.title,
    exhibitSlug: exhibit.id,
    exhibitAlt: exhibit.plateAlt,
    languageCode: activeLanguage,
    exportedAtIso: new Date().toISOString(),
    attribution: `${exhibit.attribution.author} (${exhibit.attribution.license}, ${exhibit.attribution.date})`,
    diagramDataUrl: isInlineDataImage ? exhibit.plateImage : undefined,
    glossaryTerms: exhibit.glossary,
    translations,
    pins: exhibit.pins.map((pin) => {
      const latest = pin.annotations[0];
      return {
        id: pin.id,
        index: pin.index,
        title: pin.title,
        explanation: `${pin.summary} (${pin.signingScript})`,
        x: pin.x,
        y: pin.y,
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
          : segments.length > 0 && pin.index === 1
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

export function triggerFileDownload(blob: Blob, filename: string): void {
  triggerBrowserDownload(blob, filename, blob.type || 'application/octet-stream');
}

/**
 * Client-Side Artifact Loader (PNG / JPG / SVG allowlist sanitizer / PDF lazy pdfjs-dist rasterizer)
 * delegated directly to W3-B apps/web/src/engine/artifact-loader.ts.
 */
async function loadLazyPdfJsAdapter(): Promise<PdfJsModuleLike> {
  const pdfjs = await import('pdfjs-dist');
  return {
    getDocument: ({ data }) => ({
      promise: pdfjs
        .getDocument({ data, useSystemFonts: true })
        .promise.then((doc) => ({
          numPages: doc.numPages,
          getPage: async (pageNumber: number) => {
            const page = await doc.getPage(pageNumber);
            return {
              getViewport: ({ scale }: { scale: number }) => page.getViewport({ scale }),
              render: ({
                canvasContext,
                viewport,
              }: {
                canvasContext: unknown;
                viewport: { width: number; height: number };
              }) => {
                const ctx = canvasContext as CanvasRenderingContext2D;
                return {
                  promise: page.render({
                    canvasContext: ctx,
                    viewport: viewport as ReturnType<typeof page.getViewport>,
                    canvas: ctx.canvas,
                  }).promise,
                };
              },
              getTextContent: async () => {
                const content = await page.getTextContent();
                return {
                  items: content.items.map((item) => ({
                    str: 'str' in item ? String(item.str) : '',
                  })),
                };
              },
            };
          },
          destroy: () => doc.destroy(),
        })),
    }),
  };
}

export async function loadCustomArtifactFile(file: File): Promise<{
  dataUrl: string;
  aspectWidth: number;
  aspectHeight: number;
  extractedText: string;
  shortLabel: string;
  title: string;
}> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const pdfJs = isPdf ? await loadLazyPdfJsAdapter() : undefined;
  const loaded = await loadArtifactFile(file, { pdfJs });

  const cleanTitle = loaded.title.replace(/[_-]+/g, ' ').trim() || 'Uploaded Artifact';
  const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;

  return {
    dataUrl: loaded.dataUrl,
    aspectWidth: loaded.width || 1600,
    aspectHeight: loaded.height || 900,
    extractedText: loaded.extractedText || cleanTitle,
    shortLabel,
    title: cleanTitle,
  };
}

/**
 * Pluggable Engine Adapter Registry
 * Registered with createSightlineLiveAdapter() in apps/web/src/main.tsx
 * (and lazily initialized to the real W3-B live adapter if accessed directly).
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
