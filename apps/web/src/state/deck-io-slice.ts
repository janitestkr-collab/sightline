import { useCallback, useRef, useState } from 'react';
import type {
  ExhibitAsset,
  GuardrailResult,
  PendingAutoPinReview,
  SpatialPin,
} from './types';

export interface UseDeckIoSliceParams {
  activeExhibit: ExhibitAsset;
  activePinIdRef: React.MutableRefObject<string>;
  guardrail: GuardrailResult;
  pendingAutoPinReview: PendingAutoPinReview | null;
  pdfFilesRef: React.MutableRefObject<Map<string, File>>;
  pdfBuffersRef: React.MutableRefObject<Map<string, ArrayBuffer>>;
  sanitizedSvgRef: React.MutableRefObject<Map<string, string>>;
  editTokensRef: React.MutableRefObject<Map<string, string>>;
  setExhibits: React.Dispatch<React.SetStateAction<ExhibitAsset[]>>;
  setActivePinId: (pinId: string) => void;
  setLastShareUrl: (url: string | null) => void;
  setPdfThumbnailsByExhibit: React.Dispatch<
    React.SetStateAction<Record<string, Record<number, string>>>
  >;
  commitExhibitMutation: (
    mutator: (prev: ExhibitAsset[]) => ExhibitAsset[],
    nextExhibitId?: string,
    nextPinId?: string,
  ) => void;
  openAutoPinReview: (review: PendingAutoPinReview | null) => void;
  showNoticeBanner: (msg: string, tone?: 'error' | 'info', allowByok?: boolean) => void;
  setAssertiveAnnouncement: (msg: string) => void;
  setPoliteAnnouncement: (msg: string) => void;
}

/**
 * Thin hook wrapper delegating heavy async upload/PDF/cloud/JSON actions lazily to
 * deck-io-actions.ts so cold Explore index.js stays strictly < 195 kB (0 eager chunks).
 */
export function useDeckIoSlice(params: UseDeckIoSliceParams) {
  const { pendingAutoPinReview, commitExhibitMutation, openAutoPinReview, setPoliteAnnouncement } =
    params;
  const [publishingCloud, setPublishingCloud] = useState<boolean>(false);
  const ctxRef = useRef(params);
  ctxRef.current = params;

  const importCustomArtifact = useCallback(async (file: File) => {
    const mod = await import('./deck-io-actions');
    await mod.runImportCustomArtifact(file, ctxRef.current);
  }, []);

  const applyAutoPinReview = useCallback(
    (approvedPins: SpatialPin[]) => {
      if (!pendingAutoPinReview) return;
      const targetId = pendingAutoPinReview.exhibitId;
      const nextPins =
        approvedPins.length > 0
          ? approvedPins.map((pin, idx) => ({ ...pin, index: idx + 1 }))
          : [pendingAutoPinReview.fallbackOverviewPin];
      commitExhibitMutation(
        (prev) => prev.map((e) => (e.id === targetId ? { ...e, pins: nextPins } : e)),
        targetId,
        nextPins[0]!.id,
      );
      openAutoPinReview(null);
      setPoliteAnnouncement(`Applied ${nextPins.length} reviewed spatial pins.`);
    },
    [pendingAutoPinReview, commitExhibitMutation, openAutoPinReview, setPoliteAnnouncement],
  );

  const dismissAutoPinReview = useCallback(() => {
    openAutoPinReview(null);
  }, [openAutoPinReview]);

  const reextractAutoPins = useCallback(async () => {
    const mod = await import('./deck-io-actions');
    await mod.runReextractAutoPins(ctxRef.current);
  }, []);

  const selectPdfPage = useCallback(async (nextPage: number) => {
    const mod = await import('./deck-io-actions');
    await mod.runSelectPdfPage(nextPage, ctxRef.current);
  }, []);

  const publishActiveDeckToCloud = useCallback(async () => {
    setPublishingCloud(true);
    try {
      const mod = await import('./deck-io-actions');
      return await mod.runPublishActiveDeckToCloud(ctxRef.current);
    } finally {
      setPublishingCloud(false);
    }
  }, []);

  const exportActiveDeckJson = useCallback(async () => {
    const mod = await import('./deck-io-actions');
    await mod.runExportActiveDeckJson(ctxRef.current);
  }, []);

  const importDeckJsonFile = useCallback(async (file: File): Promise<boolean> => {
    const mod = await import('./deck-io-actions');
    return mod.runImportDeckJsonFile(file, ctxRef.current);
  }, []);

  return {
    publishingCloud,
    importCustomArtifact,
    applyAutoPinReview,
    dismissAutoPinReview,
    reextractAutoPins,
    selectPdfPage,
    publishActiveDeckToCloud,
    exportActiveDeckJson,
    importDeckJsonFile,
  };
}
