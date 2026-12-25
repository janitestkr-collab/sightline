import { useCallback, useState } from 'react';
import { extractDomainGlossary, triggerFileDownload } from './engine-bridge';
import {
  MAX_STORED_EXTRACTED_TEXT,
  autoSpotsToSpatialPins,
  cloudPayloadToExhibitAsset,
  renderDataUrlToOffscreenCanvas,
  type CustomArtifactLoaderWithPage,
} from './exhibit-helpers';
import type {
  ExhibitAsset,
  GuardrailResult,
  PendingAutoPinReview,
  SpatialPin,
} from './types';
import { getV2Engines } from './v2-engine-registry';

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
 * Custom PDF/SVG/Raster upload, single-pass auto-pin review, multi-page PDF stepper,
 * cloud deck publish (/?deck=), and .sightline.json import/export slice (<460 lines).
 */
export function useDeckIoSlice({
  activeExhibit,
  activePinIdRef,
  guardrail,
  pendingAutoPinReview,
  pdfFilesRef,
  pdfBuffersRef,
  sanitizedSvgRef,
  editTokensRef,
  setExhibits,
  setActivePinId,
  setLastShareUrl,
  setPdfThumbnailsByExhibit,
  commitExhibitMutation,
  openAutoPinReview,
  showNoticeBanner,
  setAssertiveAnnouncement,
  setPoliteAnnouncement,
}: UseDeckIoSliceParams) {
  const [publishingCloud, setPublishingCloud] = useState<boolean>(false);

  const importCustomArtifact = useCallback(
    async (file: File) => {
      try {
        const { loadCustomArtifactFile } = await import('./pdf-artifact-bridge');
        const loaded = await loadCustomArtifactFile(file, 1, { extractAutoPins: true });
        let fullExtractedText = (loaded.extractedText || loaded.title).slice(
          0,
          MAX_STORED_EXTRACTED_TEXT,
        );
        const exhibitId = `custom_${Date.now()}`;
        const isPdf = loaded.kind === 'pdf';
        const pageCount = loaded.pageCount ?? 1;
        const currentPage = loaded.currentPage ?? 1;

        if (isPdf) {
          pdfFilesRef.current.set(exhibitId, file);
          if (loaded.pdfBuffer) {
            pdfBuffersRef.current.set(exhibitId, loaded.pdfBuffer.slice(0));
          }
          if (loaded.pdfThumbnails) {
            setPdfThumbnailsByExhibit((prev) => ({ ...prev, [exhibitId]: loaded.pdfThumbnails! }));
          }
        }
        if (loaded.sanitizedSvg) {
          sanitizedSvgRef.current.set(exhibitId, loaded.sanitizedSvg);
        }

        const v2 = getV2Engines();
        let autoPins: SpatialPin[] = [];
        let autoGlossaryTerms: string[] = [];
        let strategy: 'auto_pdf' | 'auto_svg' | 'auto_raster' = 'auto_raster';

        try {
          if (isPdf && loaded.precomputedAutoPin) {
            strategy = 'auto_pdf';
            autoPins = autoSpotsToSpatialPins(loaded.precomputedAutoPin.pins);
            autoGlossaryTerms = [...loaded.precomputedAutoPin.glossaryTerms];
            if (loaded.precomputedAutoPin.extractedText) {
              fullExtractedText = loaded.precomputedAutoPin.extractedText.slice(
                0,
                MAX_STORED_EXTRACTED_TEXT,
              );
            }
          } else if (loaded.kind === 'svg' && loaded.sanitizedSvg) {
            strategy = 'auto_svg';
            const auto = await v2.extractAutoPinsFromSvg(loaded.sanitizedSvg, loaded.title);
            autoPins = autoSpotsToSpatialPins(auto.pins);
            autoGlossaryTerms = [...auto.glossaryTerms];
            if (auto.extractedText) {
              fullExtractedText = auto.extractedText.slice(0, MAX_STORED_EXTRACTED_TEXT);
            }
          } else if (loaded.kind === 'png' || loaded.kind === 'jpg' || loaded.kind === 'webp') {
            strategy = 'auto_raster';
            const canvas = await renderDataUrlToOffscreenCanvas(loaded.dataUrl);
            if (canvas) {
              const auto = await v2.extractAutoPinsFromCanvas(canvas, loaded.title);
              autoPins = autoSpotsToSpatialPins(auto.pins);
              autoGlossaryTerms = [...auto.glossaryTerms];
            }
          }
        } catch {
          // Safe fallback to single overview pin below
        }

        const extractedGlossary = extractDomainGlossary(
          [loaded.title, fullExtractedText],
          autoGlossaryTerms,
        );

        const fallbackPin: SpatialPin = {
          id: `pin_upload_${Date.now()}`,
          index: 1,
          x: 0.34,
          y: 0.44,
          radius: 0.14,
          pageNumber: 1,
          origin: 'manual',
          title: `${loaded.shortLabel} Overview`,
          summary:
            fullExtractedText.slice(0, 220) ||
            'Click anywhere on your uploaded diagram to place spatial pins and attach ASL annotations.',
          signingScript: `${loaded.title}. Select or place spatial pins to anchor transparent ASL explanations.`,
          glossaryTerms: extractedGlossary.slice(0, 6),
          annotations: [],
        };

        const finalPins = autoPins.length > 0 ? autoPins : [fallbackPin];
        const newExhibit: ExhibitAsset = {
          id: exhibitId,
          shortLabel: loaded.shortLabel,
          title: loaded.title,
          subtitle:
            autoPins.length > 0
              ? `Auto-pinned ${loaded.kind.toUpperCase()} artifact (${autoPins.length} spatial pins across ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`
              : 'Custom uploaded artifact with spatial ASL pins and editable domain glossary.',
          sourceKind: 'custom',
          plateImage: loaded.dataUrl,
          plateAlt: `Uploaded diagram: ${loaded.title}`,
          aspectWidth: loaded.aspectWidth,
          aspectHeight: loaded.aspectHeight,
          extractedText: fullExtractedText,
          pageCount,
          currentPage,
          threads: [],
          attribution: {
            author: 'User-Uploaded Artifact',
            license: 'Local browser workspace',
            date: new Date().toISOString().slice(0, 10),
          },
          glossary: extractedGlossary.length > 0 ? extractedGlossary : [loaded.shortLabel],
          pins: finalPins,
        };

        commitExhibitMutation((prev) => [...prev, newExhibit], newExhibit.id, finalPins[0]!.id);
        if (autoPins.length > 0) {
          openAutoPinReview({
            exhibitId: newExhibit.id,
            exhibitTitle: newExhibit.title,
            strategy,
            pins: autoPins,
            fallbackOverviewPin: fallbackPin,
          });
        }
        setPoliteAnnouncement(
          autoPins.length > 0
            ? `Detected ${autoPins.length} auto-pins for ${loaded.title}. Review and customize before applying.`
            : pageCount > 1
              ? `Uploaded ${loaded.title} (${pageCount} pages, ${extractedGlossary.length} glossary terms).`
              : `Uploaded ${loaded.title} with ${extractedGlossary.length} extracted glossary terms.`,
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Could not load file: ${err.message}`
            : 'Could not load uploaded file.';
        setAssertiveAnnouncement(msg);
        showNoticeBanner(msg, 'error');
      }
    },
    [
      pdfFilesRef,
      pdfBuffersRef,
      sanitizedSvgRef,
      setPdfThumbnailsByExhibit,
      commitExhibitMutation,
      openAutoPinReview,
      showNoticeBanner,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
  );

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
    if (activeExhibit.sourceKind !== 'custom') return;
    const v2 = getV2Engines();
    try {
      let autoPins: SpatialPin[] = [];
      const pdfBuf =
        pdfBuffersRef.current.get(activeExhibit.id) ??
        (await v2.deckStore.loadPdfBuffer?.(activeExhibit.id));
      if (pdfBuf) {
        pdfBuffersRef.current.set(activeExhibit.id, pdfBuf.slice(0));
        const { openPdfDocumentForAutoPin } = await import('./pdf-artifact-bridge');
        const pdfDoc = await openPdfDocumentForAutoPin(pdfBuf);
        try {
          const auto = await v2.extractAutoPinsFromPdfDocument(pdfDoc, activeExhibit.title);
          autoPins = autoSpotsToSpatialPins(auto.pins);
        } finally {
          await pdfDoc.destroy?.();
        }
      } else {
        const svg = sanitizedSvgRef.current.get(activeExhibit.id);
        if (svg) {
          const auto = await v2.extractAutoPinsFromSvg(svg, activeExhibit.title);
          autoPins = autoSpotsToSpatialPins(auto.pins);
        } else {
          const canvas = await renderDataUrlToOffscreenCanvas(activeExhibit.plateImage);
          if (canvas) {
            const auto = await v2.extractAutoPinsFromCanvas(canvas, activeExhibit.title);
            autoPins = autoSpotsToSpatialPins(auto.pins);
          }
        }
      }

      if (autoPins.length === 0) {
        setPoliteAnnouncement('No additional focal points detected for auto-pinning.');
        return;
      }

      commitExhibitMutation(
        (prev) => prev.map((e) => (e.id === activeExhibit.id ? { ...e, pins: autoPins } : e)),
        activeExhibit.id,
        autoPins[0]!.id,
      );
      setPoliteAnnouncement(`Re-extracted ${autoPins.length} spatial pins.`);
    } catch (err) {
      setAssertiveAnnouncement(
        err instanceof Error
          ? `Auto-pin failed: ${err.message}`
          : 'Could not re-extract spatial pins.',
      );
    }
  }, [
    activeExhibit,
    pdfBuffersRef,
    sanitizedSvgRef,
    commitExhibitMutation,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  ]);

  const selectPdfPage = useCallback(
    async (nextPage: number) => {
      const total = activeExhibit.pageCount ?? 1;
      if (total <= 1) return;
      const clampedPage = Math.min(total, Math.max(1, Math.round(nextPage)));
      if (clampedPage === (activeExhibit.currentPage ?? 1)) return;

      const selectFirstPinForPage = (pins: SpatialPin[], page: number) => {
        const pagePins = pins.filter((p) => (p.pageNumber ?? 1) === page);
        if (pagePins.length > 0 && !pagePins.some((p) => p.id === activePinIdRef.current)) {
          setActivePinId(pagePins[0]!.id);
        }
      };

      const file = pdfFilesRef.current.get(activeExhibit.id);
      const cachedBuffer =
        pdfBuffersRef.current.get(activeExhibit.id) ??
        (await getV2Engines().deckStore.loadPdfBuffer?.(activeExhibit.id));

      if (!file && !cachedBuffer) {
        setExhibits((prev) =>
          prev.map((e) => (e.id === activeExhibit.id ? { ...e, currentPage: clampedPage } : e)),
        );
        selectFirstPinForPage(activeExhibit.pins, clampedPage);
        setPoliteAnnouncement(`Switched to page ${clampedPage} of ${total}.`);
        return;
      }

      try {
        const { loadCustomArtifactFile, loadCustomPdfPage } = await import('./pdf-artifact-bridge');
        const loaded = cachedBuffer
          ? await loadCustomPdfPage(cachedBuffer, clampedPage, {
              filename: `${activeExhibit.title}.pdf`,
            })
          : await (loadCustomArtifactFile as unknown as CustomArtifactLoaderWithPage)(
              file!,
              clampedPage,
            );

        if ('pdfBuffer' in loaded && loaded.pdfBuffer) {
          pdfBuffersRef.current.set(activeExhibit.id, loaded.pdfBuffer.slice(0));
        }

        const pageText = (loaded.extractedText || '').slice(0, MAX_STORED_EXTRACTED_TEXT);
        setExhibits((prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id
              ? {
                  ...e,
                  plateImage: loaded.dataUrl,
                  aspectWidth: loaded.aspectWidth,
                  aspectHeight: loaded.aspectHeight,
                  extractedText: pageText || e.extractedText,
                  pageCount: loaded.pageCount ?? total,
                  currentPage: clampedPage,
                }
              : e,
          ),
        );
        selectFirstPinForPage(activeExhibit.pins, clampedPage);
        setPoliteAnnouncement(`Loaded page ${clampedPage} of ${loaded.pageCount ?? total}.`);
      } catch (err) {
        setAssertiveAnnouncement(
          err instanceof Error
            ? `Could not render page ${clampedPage}: ${err.message}`
            : `Could not render page ${clampedPage}.`,
        );
      }
    },
    [
      activeExhibit.id,
      activeExhibit.pageCount,
      activeExhibit.currentPage,
      activeExhibit.title,
      activeExhibit.pins,
      activePinIdRef,
      pdfFilesRef,
      pdfBuffersRef,
      setExhibits,
      setActivePinId,
      setAssertiveAnnouncement,
      setPoliteAnnouncement,
    ],
  );

  const publishActiveDeckToCloud = useCallback(async () => {
    if (guardrail.blocked) {
      setAssertiveAnnouncement(
        `${guardrail.title ?? 'Blocked domain'}: Cloud deck publishing blocked under ${guardrail.policyClause}.`,
      );
      return { ok: false, error: guardrail.explanation };
    }
    setPublishingCloud(true);
    try {
      const deckStore = getV2Engines().deckStore;
      const compacted = await deckStore.compactDeckForCloud?.(
        activeExhibit,
        activeExhibit.threads ?? [],
      );
      if (!compacted || !deckStore.publishCloudDeck) {
        throw new Error('Cloud publishing engine unavailable.');
      }

      const initialThreads = (activeExhibit.threads ?? []).slice(0, 50).map((t) => ({
        pinId: t.pinId,
        authorRole: t.authorRole,
        authorLabel: t.authorLabel,
        language: t.language,
        bodyText: t.bodyText,
        aslGlossHint: t.aslGlossHint ?? null,
        sourceModality: t.sourceModality,
        slgSigned: t.slgSigned,
      }));

      const existingToken = activeExhibit.cloudDeckId
        ? editTokensRef.current.get(activeExhibit.cloudDeckId) ??
          (await deckStore.loadEditToken?.(activeExhibit.cloudDeckId)) ??
          undefined
        : undefined;

      const published = await deckStore.publishCloudDeck({
        deck: compacted.deck,
        deckId: activeExhibit.cloudDeckId,
        editToken: existingToken,
        initialThreads,
      });

      if (published.editToken) {
        editTokensRef.current.set(published.deckId, published.editToken);
        void deckStore.saveEditToken?.(published.deckId, published.editToken);
      }

      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const shareUrl = `${origin}${published.sharePath.startsWith('/') ? published.sharePath : `/?deck=${published.deckId}`}`;
      setLastShareUrl(shareUrl);

      setExhibits((prev) =>
        prev.map((e) => (e.id === activeExhibit.id ? { ...e, cloudDeckId: published.deckId } : e)),
      );

      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl).catch(() => {});
      }

      const noticeMsg = compacted.usedSchematicFallback
        ? `Copied cloud deck link (${published.deckId}) using lightweight schematic thumbnail.`
        : `Copied shareable cloud link (${published.deckId}).`;
      setPoliteAnnouncement(noticeMsg);
      showNoticeBanner(noticeMsg, 'info');
      return { ok: true, shareUrl, deckId: published.deckId };
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not reach cloud deck API. Use Deck Backup (.json) for offline sharing.';
      setAssertiveAnnouncement(msg);
      showNoticeBanner(msg, 'error');
      return { ok: false, error: msg };
    } finally {
      setPublishingCloud(false);
    }
  }, [
    guardrail,
    activeExhibit,
    editTokensRef,
    setLastShareUrl,
    setExhibits,
    showNoticeBanner,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
  ]);

  const exportActiveDeckJson = useCallback(async () => {
    const deckStore = getV2Engines().deckStore;
    const raw = deckStore.serializeDeckFileV2Async
      ? await deckStore.serializeDeckFileV2Async(activeExhibit, activeExhibit.threads ?? [])
      : deckStore.serializeDeckFileV2?.(activeExhibit, activeExhibit.threads ?? []);
    if (!raw) return;
    const slug = activeExhibit.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
    triggerFileDownload(
      new Blob([raw], { type: 'application/json;charset=utf-8' }),
      `sightline-${slug}.sightline.json`,
    );
    setPoliteAnnouncement('Exported Sightline Deck backup (.sightline.json).');
  }, [activeExhibit, setPoliteAnnouncement]);

  const importDeckJsonFile = useCallback(
    async (file: File): Promise<boolean> => {
      try {
        const raw = await file.text();
        const deckStore = getV2Engines().deckStore;
        const parsed = deckStore.parseAndValidateDeckFileV2Async
          ? await deckStore.parseAndValidateDeckFileV2Async(raw)
          : deckStore.parseAndValidateDeckFileV2?.(raw);
        if (!parsed || !parsed.ok || !parsed.deck) {
          const msg = parsed?.error ?? 'Could not import deck JSON file.';
          setAssertiveAnnouncement(msg);
          showNoticeBanner(msg, 'error');
          return false;
        }
        const importedExhibit = cloudPayloadToExhibitAsset(parsed.deck, parsed.threads ?? []);
        commitExhibitMutation(
          (prev) => [...prev, importedExhibit],
          importedExhibit.id,
          importedExhibit.pins[0]!.id,
        );
        setPoliteAnnouncement(
          `Imported deck ${importedExhibit.title} (${importedExhibit.pins.length} pins).`,
        );
        return true;
      } catch (err) {
        const msg =
          err instanceof Error ? `Deck import failed: ${err.message}` : 'Deck import failed.';
        setAssertiveAnnouncement(msg);
        showNoticeBanner(msg, 'error');
        return false;
      }
    },
    [commitExhibitMutation, showNoticeBanner, setAssertiveAnnouncement, setPoliteAnnouncement],
  );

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
