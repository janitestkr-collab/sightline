import { diffWords } from '@sightline/shared/word-diff';
import { BUILTIN_EXHIBITS } from '../exhibits';
import {
  getV2Engines,
  loadInteractiveHtmlBundleGenerator,
  type BundlePinThread,
  type CloudDeckPayloadLike,
  type InteractiveBundleExportPayload,
} from './v2-engine-registry';
import type {
  ExhibitAsset,
  SpatialPin,
  TargetLanguage,
  TranscriptSegment,
  WordDiffToken,
} from './types';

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

export function generateLightweightFallbackHtmlBundle(
  payload: InteractiveBundleExportPayload,
): string {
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

export function computeWordDiff(beforeText: string, afterText: string): WordDiffToken[] {
  const result = diffWords(beforeText, afterText);
  return result.ops.map((op) => ({
    op: op.type === 'removed' ? 'remove' : op.type === 'added' ? 'add' : 'equal',
    text: op.value,
  }));
}

function formatVttTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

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

  const blocks = cues.map((cue, idx) => {
    const startTs = formatVttTimestamp(cue.start);
    const endTs = formatVttTimestamp(Math.max(cue.start + 0.2, cue.end));
    const cleanText = cue.text.replace(/\r?\n/g, ' ').trim();
    return `${cue.id || idx + 1}\n${startTs} --> ${endTs}\n${cleanText}`;
  });
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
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
    const encoded = `data:${mime};base64,${arrayBufferToBase64(buffer)}`;
    inlineExhibitImageCache.set(imageUrl, encoded);
    return encoded;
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

function buildInteractiveHtmlPayload(
  params: StandaloneHtmlBundleParams,
  offlineTranslationsMap: Record<string, Partial<Record<TargetLanguage, string>>> = {},
): InteractiveBundleExportPayload {
  const { exhibit, segments, translatedCaptions, activeLanguage, diagramDataUrlOverride } = params;

  const languageCodes = new Set<string>(
    Object.entries(translatedCaptions)
      .filter(([, text]) => Boolean(text))
      .map(([code]) => code),
  );
  if (activeLanguage !== 'en') {
    languageCodes.add(activeLanguage);
  }
  for (const langCode of ALL_OFFLINE_TRANSLATION_LANGS) {
    if (exhibit.pins.some((pin) => Boolean(offlineTranslationsMap[pin.id]?.[langCode]))) {
      languageCodes.add(langCode);
    }
  }

  const translations = Array.from(languageCodes)
    .map((code) => {
      const targetCode = code as TargetLanguage;
      const pinSummaries: Array<{ pinId: string; title: string; text: string }> = [];
      for (const pin of exhibit.pins) {
        const offlineTranslated = offlineTranslationsMap[pin.id]?.[targetCode];
        if (offlineTranslated) {
          pinSummaries.push({ pinId: pin.id, title: pin.title, text: offlineTranslated });
        }
      }
      const activeText = translatedCaptions[code]?.trim();
      if (activeText && pinSummaries.length === 0) {
        pinSummaries.push({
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

  return {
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
  };
}

export function buildStandaloneHtmlBundle(params: StandaloneHtmlBundleParams): string {
  const payload = buildInteractiveHtmlPayload(params);
  const customGen = getV2Engines().generateInteractiveHtmlBundle;
  return customGen ? customGen(payload) : generateLightweightFallbackHtmlBundle(payload);
}

export async function buildStandaloneHtmlBundleAsync(
  params: StandaloneHtmlBundleParams,
  fetchFn?: typeof fetch,
): Promise<string> {
  const [inlineDataUrl, generator, translationsMod] = await Promise.all([
    params.diagramDataUrlOverride
      ? Promise.resolve(params.diagramDataUrlOverride)
      : resolveInlineImageDataUrl(params.exhibit.plateImage, fetchFn),
    loadInteractiveHtmlBundleGenerator(),
    import('../exhibits/offline-translations'),
  ]);
  const payload = buildInteractiveHtmlPayload(
    { ...params, diagramDataUrlOverride: inlineDataUrl },
    translationsMod.OFFLINE_TRANSLATIONS,
  );
  const engines = getV2Engines();
  if (engines.generateInteractiveHtmlBundleAsync) {
    return engines.generateInteractiveHtmlBundleAsync(payload);
  }
  return generator(payload);
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const typedBlob = blob.type ? blob : new Blob([blob], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(typedBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
