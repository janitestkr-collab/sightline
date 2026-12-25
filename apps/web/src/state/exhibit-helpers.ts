import type {
  ExhibitAsset,
  PinThreadMessage,
  SpatialPin,
  TourSnapshot,
} from './types';
import type { AutoPinnedSpot, CloudDeckPayloadLike } from './v2-engine-registry';

export const CUSTOM_EXHIBITS_STORAGE_KEY = 'sightline.customExhibits.v1';
export const IDB_DECKS_FLAG_KEY = 'sightline.idbDecks.v1';
export const DECK_ID_QUERY_RE = /^deck_[a-z0-9]{10,24}$/;
export const MAX_STORED_EXTRACTED_TEXT = 20000;

export const INITIAL_TOUR_SNAPSHOT: TourSnapshot = {
  status: 'idle',
  pauseReason: null,
  currentIndex: 0,
  totalSteps: 0,
  currentStep: null,
  stepProgress: 0,
  overallProgress: 0,
  awaitingSlgDone: false,
};

export interface HistorySnapshot {
  exhibits: ExhibitAsset[];
  activeExhibitId: string;
  activePinId: string;
}

export interface LoadedArtifactWithPages {
  dataUrl: string;
  aspectWidth: number;
  aspectHeight: number;
  extractedText: string;
  shortLabel: string;
  title: string;
  pageCount?: number;
  currentPage?: number;
  selectedPage?: number;
}

export type CustomArtifactLoaderWithPage = (
  file: File,
  pageNumber?: number,
) => Promise<LoadedArtifactWithPages>;

export function autoSpotsToSpatialPins(spots: readonly AutoPinnedSpot[]): SpatialPin[] {
  return spots.map((spot, idx) => ({
    id: spot.id || `pin_auto_${Date.now()}_${idx + 1}`,
    index: idx + 1,
    x: spot.x,
    y: spot.y,
    radius: spot.radius,
    pageNumber: spot.pageNumber,
    origin: spot.origin,
    confidence: spot.confidence,
    title: spot.title,
    summary: spot.summary,
    signingScript: spot.signingScript,
    metricsLabel: spot.metricsLabel,
    glossaryTerms: [...spot.glossaryTerms],
    annotations: [],
  }));
}

export function cloudPayloadToExhibitAsset(
  deck: CloudDeckPayloadLike,
  threads: PinThreadMessage[],
  cloudDeckId?: string,
): ExhibitAsset {
  return {
    id: cloudDeckId ? `shared_${cloudDeckId}` : `import_${Date.now()}_${deck.slug}`,
    shortLabel: deck.shortLabel,
    title: deck.title,
    subtitle: deck.subtitle,
    sourceKind: 'custom',
    plateImage: deck.plateImage,
    plateAlt: deck.plateAlt,
    aspectWidth: deck.aspectWidth,
    aspectHeight: deck.aspectHeight,
    extractedText: deck.extractedText,
    pageCount: deck.pageCount,
    currentPage: deck.currentPage,
    cloudDeckId,
    threads: threads.map((t) => ({ ...t })),
    attribution: { ...deck.attribution },
    glossary: [...deck.glossary],
    pins: deck.pins.map((p, idx) => ({
      id: p.id,
      index: idx + 1,
      x: p.x,
      y: p.y,
      radius: p.radius,
      pageNumber: p.pageNumber ?? 1,
      origin: p.origin ?? 'manual',
      confidence: p.confidence,
      title: p.title,
      summary: p.summary,
      signingScript: p.signingScript,
      metricsLabel: p.metricsLabel,
      glossaryTerms: [...(p.glossaryTerms ?? [])],
      manualAvatarAnchor: p.manualAvatarAnchor ?? null,
      annotations: (p.annotations ?? []).map((ann) => ({
        id: ann.id,
        createdAt: ann.createdAt,
        glanceText: ann.glanceText,
        gazeText: ann.gazeText,
        activeText: ann.activeText,
        status: ann.status,
        segments: [],
      })),
    })),
  };
}

export async function renderDataUrlToOffscreenCanvas(
  dataUrl: string,
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(640, Math.max(1, img.naturalWidth || img.width || 640));
        canvas.height = Math.min(360, Math.max(1, img.naturalHeight || img.height || 360));
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export function cloneExhibits(list: ExhibitAsset[]): ExhibitAsset[] {
  return list.map((exhibit) => ({
    ...exhibit,
    attribution: { ...exhibit.attribution },
    glossary: [...exhibit.glossary],
    pins: exhibit.pins.map((pin) => ({
      ...pin,
      glossaryTerms: [...pin.glossaryTerms],
      manualAvatarAnchor: pin.manualAvatarAnchor
        ? { ...pin.manualAvatarAnchor }
        : pin.manualAvatarAnchor,
      annotations: pin.annotations.map((ann) => ({
        ...ann,
        diffTokens: ann.diffTokens ? ann.diffTokens.map((t) => ({ ...t })) : undefined,
        segments: ann.segments.map((s) => ({ ...s })),
      })),
    })),
    sampleSegments: exhibit.sampleSegments
      ? exhibit.sampleSegments.map((s) => ({ ...s, feedbackEligible: false }))
      : undefined,
    threads: exhibit.threads ? exhibit.threads.map((t) => ({ ...t })) : [],
  }));
}

export function loadLegacyCustomExhibitsOnce(): ExhibitAsset[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(CUSTOM_EXHIBITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ExhibitAsset[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.sourceKind === 'custom' && Array.isArray(item.pins));
  } catch {
    return [];
  }
}

export function hasLocalIdbDecksFlag(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return (
      window.localStorage.getItem(IDB_DECKS_FLAG_KEY) === '1' ||
      Boolean(window.localStorage.getItem(CUSTOM_EXHIBITS_STORAGE_KEY))
    );
  } catch {
    return false;
  }
}

export function markLocalIdbDecksFlag(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(IDB_DECKS_FLAG_KEY, '1');
    }
  } catch {
    // Ignore restricted localStorage environments
  }
}

export function tourStructureChanged(prev: TourSnapshot | null, next: TourSnapshot): boolean {
  if (!prev) return true;
  return (
    prev.status !== next.status ||
    prev.pauseReason !== next.pauseReason ||
    prev.currentIndex !== next.currentIndex ||
    prev.totalSteps !== next.totalSteps ||
    prev.currentStep?.pinId !== next.currentStep?.pinId ||
    prev.awaitingSlgDone !== next.awaitingSlgDone
  );
}
