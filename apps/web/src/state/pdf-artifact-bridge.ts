import type { PdfJsModuleLike } from '../engine/artifact-loader';
import {
  getV2Engines,
  type AutoPinExtractionResult,
  type AutoPinPdfDocumentLike,
  type AutoPinPdfTextItemLike,
} from './v2-engine-registry';

export interface ExtendedPdfJsModuleLike extends PdfJsModuleLike {
  getDocument(params: { readonly data: Uint8Array; readonly isEvalSupported?: boolean }): {
    readonly promise: Promise<AutoPinPdfDocumentLike>;
  };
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
  precomputedAutoPin?: AutoPinExtractionResult;
}

const MAX_PDF_THUMBNAIL_PAGES = 12;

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
                  const ratio = baseVp.width > 0 ? viewport.width / baseVp.width : 1;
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
  const [{ computeClampedDimensions }, loader] = await Promise.all([
    import('../engine/artifact-loader'),
    options?.pdfJs ? Promise.resolve(options.pdfJs) : loadLazyPdfJsAdapter(),
  ]);
  const preservedBuffer = buffer.slice(0);
  const workingCopy = buffer.slice(0);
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

    let precomputedAutoPin: AutoPinExtractionResult | undefined;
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
  const [{ loadPdfArtifact }, pdfJs] = await Promise.all([
    import('../engine/artifact-loader'),
    options?.pdfJs ? Promise.resolve(options.pdfJs) : loadLazyPdfJsAdapter(),
  ]);
  const preservedBuffer = buffer.slice(0);
  const workingCopy = buffer.slice(0);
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

  const { loadArtifactFile } = await import('../engine/artifact-loader');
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
