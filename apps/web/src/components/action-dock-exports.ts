import { getSightlineEngine } from '../state/engine-bridge';
import {
  buildStandaloneHtmlBundleAsync,
  buildWebVtt,
  triggerFileDownload,
} from '../state/export-bridge';
import type { ExhibitAsset, TargetLanguage, TranscriptSegment } from '../state/types';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to encode diagram asset.'));
    reader.readAsDataURL(blob);
  });
}

async function resolveInlineExhibitImage(plateImage: string): Promise<string> {
  if (/^data:image\//i.test(plateImage)) return plateImage;
  try {
    const resp = await fetch(plateImage);
    if (!resp.ok) return plateImage;
    const blob = await resp.blob();
    return await blobToDataUrl(blob);
  } catch {
    return plateImage;
  }
}

function buildWordCountTimedSegments(
  exhibit: ExhibitAsset,
  segments: TranscriptSegment[],
): Array<{ text: string; start: number; end: number }> {
  const liveTimed = segments.filter(
    (s) =>
      s.source === 'slr_batch' &&
      typeof s.startSec === 'number' &&
      typeof s.endSec === 'number' &&
      s.endSec > s.startSec &&
      s.text.trim().length > 0,
  );
  if (liveTimed.length > 0) {
    return liveTimed.map((s) => ({
      text: s.text.trim(),
      start: Math.round(s.startSec! * 10) / 10,
      end: Math.round(s.endSec! * 10) / 10,
    }));
  }

  let cursor = 0;
  return exhibit.pins.map((pin) => {
    const clean = pin.signingScript.trim();
    const wordCount = clean.split(/\s+/).filter(Boolean).length;
    const duration = Math.max(1.8, Math.round((wordCount / 2.4) * 10) / 10);
    const start = Math.round(cursor * 10) / 10;
    const end = Math.round((cursor + duration) * 10) / 10;
    cursor = end + 0.6;
    return { text: clean, start, end };
  });
}

export function exportWebVttBundle(
  exhibit: ExhibitAsset,
  segments: TranscriptSegment[],
  slug: string,
): void {
  const vtt = buildWebVtt(segments, exhibit.pins);
  triggerFileDownload(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }), `sightline-${slug}.vtt`);
}

export async function exportStandaloneHtmlBundle(params: {
  exhibit: ExhibitAsset;
  segments: TranscriptSegment[];
  translatedCaption: string;
  targetLanguage: TargetLanguage;
  slug: string;
}): Promise<void> {
  const inlinePlate = await resolveInlineExhibitImage(params.exhibit.plateImage);
  const exhibitWithEmbeddedPlate: ExhibitAsset = { ...params.exhibit, plateImage: inlinePlate };
  const translatedCaptions: Record<string, string> =
    params.targetLanguage !== 'en' && params.translatedCaption
      ? { [params.targetLanguage]: params.translatedCaption }
      : {};
  const html = await buildStandaloneHtmlBundleAsync({
    exhibit: exhibitWithEmbeddedPlate,
    segments: params.segments,
    translatedCaptions,
    activeLanguage: params.targetLanguage,
  });
  triggerFileDownload(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    `sightline-${params.slug}-bundle.html`,
  );
}

export async function exportVoiceoverMp3Bundle(params: {
  exhibit: ExhibitAsset;
  segments: TranscriptSegment[];
  byokKey: string | null;
  slug: string;
}): Promise<void> {
  const timed = buildWordCountTimedSegments(params.exhibit, params.segments);
  const blob = await getSightlineEngine().exportVoiceoverMp3({
    exhibitSlug: params.slug,
    segments: timed,
    byokKey: params.byokKey,
  });
  triggerFileDownload(blob, `sightline-${params.slug}-voiceover.mp3`);
}
