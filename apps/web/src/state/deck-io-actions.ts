import { extractDomainGlossary } from './engine-bridge';
import { triggerFileDownload } from './export-bridge';
import {
  MAX_STORED_EXTRACTED_TEXT,
  autoSpotsToSpatialPins,
  cloudPayloadToExhibitAsset,
  markLocalIdbDecksFlag,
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

export interface HydrateDiskContext {
  exhibitsRef: React.MutableRefObject<ExhibitAsset[]>;
  pdfBuffersRef: React.MutableRefObject<Map<string, ArrayBuffer>>;
  editTokensRef: React.MutableRefObject<Map<string, string>>;
  lastPersistedExhibitsRef: React.MutableRefObject<Map<string, ExhibitAsset>>;
  setExhibits: React.Dispatch<React.SetStateAction<ExhibitAsset[]>>;
}

export async function runHydrateIdbFromDisk(ctx: HydrateDiskContext): Promise<void> {
  const deckStore = getV2Engines().deckStore;
  const [storedCustoms, storedPatches] = await Promise.all([
    deckStore.loadCustomExhibits?.() ?? Promise.resolve([]),
    deckStore.loadExhibitPatches?.() ?? Promise.resolve([]),
  ]);

  for (const rec of storedCustoms) {
    if (rec.pdfBuffer && rec.pdfBuffer.byteLength > 0) {
      ctx.pdfBuffersRef.current.set(rec.id, rec.pdfBuffer.slice(0));
    }
    if (rec.cloudDeckId && rec.editToken) {
      ctx.editTokensRef.current.set(rec.cloudDeckId, rec.editToken);
    }
  }
  for (const patch of storedPatches) {
    if (patch.cloudDeckId && patch.editToken) {
      ctx.editTokensRef.current.set(patch.cloudDeckId, patch.editToken);
    }
  }

  if (storedCustoms.length > 0 || storedPatches.length > 0) {
    markLocalIdbDecksFlag();
    ctx.setExhibits((prev) => {
      const patchMap = new Map(storedPatches.map((p) => [p.exhibitId, p]));
      const merged = prev.map((ex) => {
        const patch = patchMap.get(ex.id);
        if (!patch) return ex;
        const updated: ExhibitAsset = {
          ...ex,
          pins: patch.pins.length > 0 ? patch.pins : ex.pins,
          glossary: patch.glossary.length > 0 ? patch.glossary : ex.glossary,
          threads: patch.threads ?? ex.threads ?? [],
          cloudDeckId: patch.cloudDeckId ?? ex.cloudDeckId,
        };
        ctx.lastPersistedExhibitsRef.current.set(updated.id, updated);
        return updated;
      });
      const existingIds = new Set(merged.map((e) => e.id));
      const extraCustoms = storedCustoms
        .map((r) => {
          const hydrated: ExhibitAsset = {
            ...r.exhibit,
            cloudDeckId: r.cloudDeckId ?? r.exhibit.cloudDeckId,
          };
          ctx.lastPersistedExhibitsRef.current.set(hydrated.id, hydrated);
          return hydrated;
        })
        .filter((e) => !existingIds.has(e.id));
      return [...merged, ...extraCustoms];
    });
  } else {
    for (const ex of ctx.exhibitsRef.current) {
      ctx.lastPersistedExhibitsRef.current.set(ex.id, ex);
    }
  }
}

export async function runFetchSharedCloudDeck(params: {
  deckId: string;
  isCancelled: () => boolean;
  setExhibits: React.Dispatch<React.SetStateAction<ExhibitAsset[]>>;
  setActiveExhibitId: (id: string) => void;
  setActivePinId: (id: string) => void;
  setLastShareUrl: (url: string | null) => void;
  showNoticeBanner: (msg: string, tone?: 'error' | 'info', allowByok?: boolean) => void;
  setAssertiveAnnouncement: (msg: string) => void;
  setPoliteAnnouncement: (msg: string) => void;
}): Promise<void> {
  const deckStore = getV2Engines().deckStore;
  try {
    const fetched = await deckStore.fetchCloudDeck?.({ deckId: params.deckId });
    if (params.isCancelled()) return;
    if (!fetched) {
      const msg = `Shared deck "${params.deckId}" was not found or has expired. Showing default exhibit.`;
      params.setAssertiveAnnouncement(msg);
      params.showNoticeBanner(msg, 'error');
      return;
    }
    const hydratedExhibit = cloudPayloadToExhibitAsset(
      fetched.deck,
      fetched.threads,
      fetched.deckId,
    );
    params.setExhibits((prev) => {
      const withoutDup = prev.filter(
        (e) => e.id !== hydratedExhibit.id && e.cloudDeckId !== fetched.deckId,
      );
      return [...withoutDup, hydratedExhibit];
    });
    params.setActiveExhibitId(hydratedExhibit.id);
    params.setActivePinId(hydratedExhibit.pins[0]!.id);
    params.setLastShareUrl(`${window.location.origin}/?deck=${fetched.deckId}`);
    params.setPoliteAnnouncement(`Loaded shared deck ${hydratedExhibit.title}.`);
  } catch (err) {
    if (!params.isCancelled()) {
      const msg =
        err instanceof Error
          ? `Could not load shared deck "${params.deckId}": ${err.message}`
          : `Could not load shared deck "${params.deckId}".`;
      params.setAssertiveAnnouncement(msg);
      params.showNoticeBanner(msg, 'error');
    }
  }
}

export interface DeckIoRuntimeContext {
  activeExhibit: ExhibitAsset;
  activePinIdRef: React.MutableRefObject<string>;
  guardrail: GuardrailResult;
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

export async function runImportCustomArtifact(file: File, ctx: DeckIoRuntimeContext): Promise<void> {
  try {
    const { loadCustomArtifactFile } = await import('./pdf-artifact-bridge');
    const loaded = await loadCustomArtifactFile(file, 1, { extractAutoPins: true });
    let fullExtractedText = (loaded.extractedText || loaded.title).slice(0, MAX_STORED_EXTRACTED_TEXT);
    const exhibitId = `custom_${Date.now()}`;
    const isPdf = loaded.kind === 'pdf';
    const pageCount = loaded.pageCount ?? 1;
    const currentPage = loaded.currentPage ?? 1;

    if (isPdf) {
      ctx.pdfFilesRef.current.set(exhibitId, file);
      if (loaded.pdfBuffer) {
        ctx.pdfBuffersRef.current.set(exhibitId, loaded.pdfBuffer.slice(0));
      }
      if (loaded.pdfThumbnails) {
        ctx.setPdfThumbnailsByExhibit((prev) => ({ ...prev, [exhibitId]: loaded.pdfThumbnails! }));
      }
    }
    if (loaded.sanitizedSvg) {
      ctx.sanitizedSvgRef.current.set(exhibitId, loaded.sanitizedSvg);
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
          fullExtractedText = loaded.precomputedAutoPin.extractedText.slice(0, MAX_STORED_EXTRACTED_TEXT);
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

    ctx.commitExhibitMutation((prev) => [...prev, newExhibit], newExhibit.id, finalPins[0]!.id);
    if (autoPins.length > 0) {
      ctx.openAutoPinReview({
        exhibitId: newExhibit.id,
        exhibitTitle: newExhibit.title,
        strategy,
        pins: autoPins,
        fallbackOverviewPin: fallbackPin,
      });
    }
    ctx.setPoliteAnnouncement(
      autoPins.length > 0
        ? `Detected ${autoPins.length} auto-pins for ${loaded.title}. Review and customize before applying.`
        : pageCount > 1
          ? `Uploaded ${loaded.title} (${pageCount} pages, ${extractedGlossary.length} glossary terms).`
          : `Uploaded ${loaded.title} with ${extractedGlossary.length} extracted glossary terms.`,
    );
  } catch (err) {
    const msg =
      err instanceof Error ? `Could not load file: ${err.message}` : 'Could not load uploaded file.';
    ctx.setAssertiveAnnouncement(msg);
    ctx.showNoticeBanner(msg, 'error');
  }
}

export async function runReextractAutoPins(ctx: DeckIoRuntimeContext): Promise<void> {
  if (ctx.activeExhibit.sourceKind !== 'custom') return;
  const v2 = getV2Engines();
  try {
    let autoPins: SpatialPin[] = [];
    const pdfBuf =
      ctx.pdfBuffersRef.current.get(ctx.activeExhibit.id) ??
      (await v2.deckStore.loadPdfBuffer?.(ctx.activeExhibit.id));
    if (pdfBuf) {
      ctx.pdfBuffersRef.current.set(ctx.activeExhibit.id, pdfBuf.slice(0));
      const { openPdfDocumentForAutoPin } = await import('./pdf-artifact-bridge');
      const pdfDoc = await openPdfDocumentForAutoPin(pdfBuf);
      try {
        const auto = await v2.extractAutoPinsFromPdfDocument(pdfDoc, ctx.activeExhibit.title);
        autoPins = autoSpotsToSpatialPins(auto.pins);
      } finally {
        await pdfDoc.destroy?.();
      }
    } else {
      const svg = ctx.sanitizedSvgRef.current.get(ctx.activeExhibit.id);
      if (svg) {
        const auto = await v2.extractAutoPinsFromSvg(svg, ctx.activeExhibit.title);
        autoPins = autoSpotsToSpatialPins(auto.pins);
      } else {
        const canvas = await renderDataUrlToOffscreenCanvas(ctx.activeExhibit.plateImage);
        if (canvas) {
          const auto = await v2.extractAutoPinsFromCanvas(canvas, ctx.activeExhibit.title);
          autoPins = autoSpotsToSpatialPins(auto.pins);
        }
      }
    }

    if (autoPins.length === 0) {
      ctx.setPoliteAnnouncement('No additional focal points detected for auto-pinning.');
      return;
    }

    ctx.commitExhibitMutation(
      (prev) => prev.map((e) => (e.id === ctx.activeExhibit.id ? { ...e, pins: autoPins } : e)),
      ctx.activeExhibit.id,
      autoPins[0]!.id,
    );
    ctx.setPoliteAnnouncement(`Re-extracted ${autoPins.length} spatial pins.`);
  } catch (err) {
    ctx.setAssertiveAnnouncement(
      err instanceof Error ? `Auto-pin failed: ${err.message}` : 'Could not re-extract spatial pins.',
    );
  }
}

export async function runSelectPdfPage(nextPage: number, ctx: DeckIoRuntimeContext): Promise<void> {
  const total = ctx.activeExhibit.pageCount ?? 1;
  if (total <= 1) return;
  const clampedPage = Math.min(total, Math.max(1, Math.round(nextPage)));
  if (clampedPage === (ctx.activeExhibit.currentPage ?? 1)) return;

  const selectFirstPinForPage = (pins: SpatialPin[], page: number) => {
    const pagePins = pins.filter((p) => (p.pageNumber ?? 1) === page);
    if (pagePins.length > 0 && !pagePins.some((p) => p.id === ctx.activePinIdRef.current)) {
      ctx.setActivePinId(pagePins[0]!.id);
    }
  };

  const file = ctx.pdfFilesRef.current.get(ctx.activeExhibit.id);
  const cachedBuffer =
    ctx.pdfBuffersRef.current.get(ctx.activeExhibit.id) ??
    (await getV2Engines().deckStore.loadPdfBuffer?.(ctx.activeExhibit.id));

  if (!file && !cachedBuffer) {
    ctx.setExhibits((prev) =>
      prev.map((e) => (e.id === ctx.activeExhibit.id ? { ...e, currentPage: clampedPage } : e)),
    );
    selectFirstPinForPage(ctx.activeExhibit.pins, clampedPage);
    ctx.setPoliteAnnouncement(`Switched to page ${clampedPage} of ${total}.`);
    return;
  }

  try {
    const { loadCustomArtifactFile, loadCustomPdfPage } = await import('./pdf-artifact-bridge');
    const loaded = cachedBuffer
      ? await loadCustomPdfPage(cachedBuffer, clampedPage, {
          filename: `${ctx.activeExhibit.title}.pdf`,
        })
      : await (loadCustomArtifactFile as unknown as CustomArtifactLoaderWithPage)(file!, clampedPage);

    if ('pdfBuffer' in loaded && loaded.pdfBuffer) {
      ctx.pdfBuffersRef.current.set(ctx.activeExhibit.id, loaded.pdfBuffer.slice(0));
    }

    const pageText = (loaded.extractedText || '').slice(0, MAX_STORED_EXTRACTED_TEXT);
    ctx.setExhibits((prev) =>
      prev.map((e) =>
        e.id === ctx.activeExhibit.id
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
    selectFirstPinForPage(ctx.activeExhibit.pins, clampedPage);
    ctx.setPoliteAnnouncement(`Loaded page ${clampedPage} of ${loaded.pageCount ?? total}.`);
  } catch (err) {
    ctx.setAssertiveAnnouncement(
      err instanceof Error
        ? `Could not render page ${clampedPage}: ${err.message}`
        : `Could not render page ${clampedPage}.`,
    );
  }
}

export async function runPublishActiveDeckToCloud(
  ctx: DeckIoRuntimeContext,
): Promise<{ ok: boolean; shareUrl?: string; deckId?: string; error?: string }> {
  if (ctx.guardrail.blocked) {
    ctx.setAssertiveAnnouncement(
      `${ctx.guardrail.title ?? 'Blocked domain'}: Cloud deck publishing blocked under ${ctx.guardrail.policyClause}.`,
    );
    return { ok: false, error: ctx.guardrail.explanation };
  }
  try {
    const deckStore = getV2Engines().deckStore;
    const compacted = await deckStore.compactDeckForCloud?.(
      ctx.activeExhibit,
      ctx.activeExhibit.threads ?? [],
    );
    if (!compacted || !deckStore.publishCloudDeck) {
      throw new Error('Cloud publishing engine unavailable.');
    }

    const initialThreads = (ctx.activeExhibit.threads ?? []).slice(0, 50).map((t) => ({
      pinId: t.pinId,
      authorRole: t.authorRole,
      authorLabel: t.authorLabel,
      language: t.language,
      bodyText: t.bodyText,
      aslGlossHint: t.aslGlossHint ?? null,
      sourceModality: t.sourceModality,
      slgSigned: t.slgSigned,
    }));

    const existingToken = ctx.activeExhibit.cloudDeckId
      ? ctx.editTokensRef.current.get(ctx.activeExhibit.cloudDeckId) ??
        (await deckStore.loadEditToken?.(ctx.activeExhibit.cloudDeckId)) ??
        undefined
      : undefined;

    const published = await deckStore.publishCloudDeck({
      deck: compacted.deck,
      deckId: ctx.activeExhibit.cloudDeckId,
      editToken: existingToken,
      initialThreads,
    });

    if (published.editToken) {
      ctx.editTokensRef.current.set(published.deckId, published.editToken);
      void deckStore.saveEditToken?.(published.deckId, published.editToken);
    }

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = `${origin}${published.sharePath.startsWith('/') ? published.sharePath : `/?deck=${published.deckId}`}`;
    ctx.setLastShareUrl(shareUrl);

    ctx.setExhibits((prev) =>
      prev.map((e) => (e.id === ctx.activeExhibit.id ? { ...e, cloudDeckId: published.deckId } : e)),
    );

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareUrl).catch(() => {});
    }

    const noticeMsg = compacted.usedSchematicFallback
      ? `Copied cloud deck link (${published.deckId}) using lightweight schematic thumbnail.`
      : `Copied shareable cloud link (${published.deckId}).`;
    ctx.setPoliteAnnouncement(noticeMsg);
    ctx.showNoticeBanner(noticeMsg, 'info');
    return { ok: true, shareUrl, deckId: published.deckId };
  } catch (err) {
    const msg =
      err instanceof Error && err.message
        ? err.message
        : 'Could not reach cloud deck API. Use Deck Backup (.json) for offline sharing.';
    ctx.setAssertiveAnnouncement(msg);
    ctx.showNoticeBanner(msg, 'error');
    return { ok: false, error: msg };
  }
}

export async function runExportActiveDeckJson(ctx: DeckIoRuntimeContext): Promise<void> {
  const deckStore = getV2Engines().deckStore;
  const raw = deckStore.serializeDeckFileV2Async
    ? await deckStore.serializeDeckFileV2Async(ctx.activeExhibit, ctx.activeExhibit.threads ?? [])
    : deckStore.serializeDeckFileV2?.(ctx.activeExhibit, ctx.activeExhibit.threads ?? []);
  if (!raw) return;
  const slug = ctx.activeExhibit.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  triggerFileDownload(
    new Blob([raw], { type: 'application/json;charset=utf-8' }),
    `sightline-${slug}.sightline.json`,
  );
  ctx.setPoliteAnnouncement('Exported Sightline Deck backup (.sightline.json).');
}

export async function runImportDeckJsonFile(
  file: File,
  ctx: DeckIoRuntimeContext,
): Promise<boolean> {
  try {
    const raw = await file.text();
    const deckStore = getV2Engines().deckStore;
    const parsed = deckStore.parseAndValidateDeckFileV2Async
      ? await deckStore.parseAndValidateDeckFileV2Async(raw)
      : deckStore.parseAndValidateDeckFileV2?.(raw);
    if (!parsed || !parsed.ok || !parsed.deck) {
      const msg = parsed?.error ?? 'Could not import deck JSON file.';
      ctx.setAssertiveAnnouncement(msg);
      ctx.showNoticeBanner(msg, 'error');
      return false;
    }
    const importedExhibit = cloudPayloadToExhibitAsset(parsed.deck, parsed.threads ?? []);
    ctx.commitExhibitMutation(
      (prev) => [...prev, importedExhibit],
      importedExhibit.id,
      importedExhibit.pins[0]!.id,
    );
    ctx.setPoliteAnnouncement(
      `Imported deck ${importedExhibit.title} (${importedExhibit.pins.length} pins).`,
    );
    return true;
  } catch (err) {
    const msg = err instanceof Error ? `Deck import failed: ${err.message}` : 'Deck import failed.';
    ctx.setAssertiveAnnouncement(msg);
    ctx.showNoticeBanner(msg, 'error');
    return false;
  }
}
