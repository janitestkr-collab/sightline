import type { ArtifactKind, LoadedArtifact } from "./types";

export const MAX_ARTIFACT_EDGE_PX = 2048;
export const DEFAULT_MAX_GLOSSARY_HINT_CHARS = 450;

const DANGEROUS_PAIRED_TAGS = [
  "script",
  "foreignobject",
  "style",
  "iframe",
  "object",
  "embed",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
  "handler",
  "link",
  "meta",
  "base",
];

const SAFE_SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "defs",
  "title",
  "desc",
  "symbol",
  "use",
  "clippath",
  "mask",
  "pattern",
  "marker",
  "lineargradient",
  "radialgradient",
  "stop",
  "switch",
]);

const SAFE_SVG_ATTRIBUTES = new Set([
  "xmlns",
  "viewbox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "transform",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "id",
  "class",
  "role",
  "aria-label",
  "aria-hidden",
  "aria-labelledby",
  "preserveaspectratio",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "letter-spacing",
  "dx",
  "dy",
  "offset",
  "stop-color",
  "stop-opacity",
  "clip-path",
  "mask",
  "marker-start",
  "marker-mid",
  "marker-end",
  "markerwidth",
  "markerheight",
  "refx",
  "refy",
  "orient",
  "href",
  "xlink:href",
]);

const UNSAFE_VALUE_PATTERN = /(?:javascript|vbscript)\s*:|data\s*:\s*text\/html|expression\s*\(/i;
const SAFE_FRAGMENT_REF_PATTERN = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
const GLOSSARY_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "over",
  "under",
  "when",
  "where",
  "what",
  "your",
  "have",
  "after",
  "before",
]);

export interface SanitizedSvgResult {
  readonly sanitizedSvg: string;
  readonly strippedCount: number;
  readonly extractedText: string;
  readonly width: number;
  readonly height: number;
}

export interface GlossaryExtractionResult {
  readonly terms: readonly string[];
  readonly hint: string;
}

export interface PdfTextItemLike {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
  readonly height?: number;
  readonly hasEOL?: boolean;
}

export interface PdfViewportLike {
  readonly width: number;
  readonly height: number;
  convertToViewportPoint?: (x: number, y: number) => readonly number[];
}

export interface PdfPageLike {
  getViewport(params: { readonly scale: number }): PdfViewportLike;
  render(params: {
    readonly canvasContext: unknown;
    readonly viewport: PdfViewportLike;
  }): { readonly promise: Promise<void> };
  getTextContent(): Promise<{ readonly items: readonly PdfTextItemLike[] }>;
}

export interface PdfDocumentLike {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  destroy?: () => Promise<void> | void;
}

export interface PdfJsModuleLike {
  getDocument(params: { readonly data: Uint8Array; readonly isEvalSupported?: boolean }): {
    readonly promise: Promise<PdfDocumentLike>;
  };
}

export interface RasterCanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): unknown;
  toDataURL(type?: string, quality?: number): string;
}

export interface LoadPdfOptions {
  readonly filename?: string;
  readonly pageNumber?: number;
  readonly maxEdgePx?: number;
  readonly pdfJs?: PdfJsModuleLike;
  readonly createCanvas?: () => RasterCanvasLike;
}

export interface LoadArtifactOptions {
  readonly pageNumber?: number;
  readonly maxEdgePx?: number;
  readonly pdfJs?: PdfJsModuleLike;
  readonly createCanvas?: () => RasterCanvasLike;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function parseSvgDimensions(svgMarkup: string): { readonly width: number; readonly height: number } {
  const viewBoxMatch = /\bviewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["']/i.exec(
    svgMarkup
  );
  if (viewBoxMatch) {
    const w = Number.parseFloat(viewBoxMatch[1] ?? "800");
    const h = Number.parseFloat(viewBoxMatch[2] ?? "600");
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: Math.round(w), height: Math.round(h) };
    }
  }
  const widthMatch = /\bwidth\s*=\s*["']\s*([0-9.]+)/i.exec(svgMarkup);
  const heightMatch = /\bheight\s*=\s*["']\s*([0-9.]+)/i.exec(svgMarkup);
  const w = widthMatch ? Number.parseFloat(widthMatch[1] ?? "800") : 800;
  const h = heightMatch ? Number.parseFloat(heightMatch[1] ?? "600") : 600;
  return {
    width: Number.isFinite(w) && w > 0 ? Math.round(w) : 800,
    height: Number.isFinite(h) && h > 0 ? Math.round(h) : 600,
  };
}

const MAX_SVG_SANITIZE_PASSES = 12;

function sanitizeAllowedTagAttributes(
  rawAttrs: string,
  onStripped: () => void
): readonly string[] {
  const cleanAttrs: string[] = [];
  const attrRegex = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null = attrRegex.exec(rawAttrs);
  while (match !== null) {
    const attrName = match[1] ?? "";
    const lowerAttr = attrName.toLowerCase();
    const attrValue = (match[2] ?? match[3] ?? match[4] ?? "").trim();

    const isEvent = lowerAttr.startsWith("on");
    const isSafeAttr = SAFE_SVG_ATTRIBUTES.has(lowerAttr);

    if (isEvent || !isSafeAttr || UNSAFE_VALUE_PATTERN.test(attrValue)) {
      onStripped();
    } else if (lowerAttr === "href" || lowerAttr === "xlink:href") {
      if (SAFE_FRAGMENT_REF_PATTERN.test(attrValue)) {
        cleanAttrs.push(`href="${escapeXmlAttr(attrValue)}"`);
      } else {
        onStripped();
      }
    } else if (
      (lowerAttr === "fill" ||
        lowerAttr === "stroke" ||
        lowerAttr === "clip-path" ||
        lowerAttr === "mask") &&
      /url\s*\(/i.test(attrValue) &&
      !/^url\s*\(\s*#[A-Za-z_][A-Za-z0-9_.:-]*\s*\)$/i.test(attrValue)
    ) {
      onStripped();
    } else {
      cleanAttrs.push(`${attrName}="${escapeXmlAttr(attrValue)}"`);
    }

    match = attrRegex.exec(rawAttrs);
  }
  return cleanAttrs;
}

function escapeStrayAngleBrackets(text: string): string {
  return text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Strict allowlist SVG sanitizer: runs an iterative fixed-point pass to eliminate nested-tag
 * reassembly attacks, strips scripts/foreignObject/styles/event handlers/external URLs, and
 * entity-escapes any stray '<' or '>' outside verified allowlisted tags.
 */
export function sanitizeSvgMarkup(rawSvg: string): SanitizedSvgResult {
  let strippedCount = 0;
  let working = rawSvg;
  const markStripped = () => {
    strippedCount += 1;
  };

  const tagRegex = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;

  for (let pass = 0; pass < MAX_SVG_SANITIZE_PASSES; pass += 1) {
    const prev = working;

    // Strip XML processing instructions, DOCTYPE/ENTITY/CDATA declarations, and comments
    working = working.replace(/<\?[\s\S]*?\?>/g, () => {
      markStripped();
      return "";
    });
    working = working.replace(/<!(?:DOCTYPE|ENTITY)[\s\S]*?>/gi, () => {
      markStripped();
      return "";
    });
    working = working.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, () => {
      markStripped();
      return "";
    });
    working = working.replace(/<!--[\s\S]*?-->/g, "");

    // Remove dangerous elements together with their contents and stray open/close forms
    for (const tag of DANGEROUS_PAIRED_TAGS) {
      const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
      working = working.replace(pairedRe, () => {
        markStripped();
        return "";
      });
      const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
      working = working.replace(selfClosingRe, () => {
        markStripped();
        return "";
      });
      const strayCloseRe = new RegExp(`<\\/${tag}\\s*>`, "gi");
      working = working.replace(strayCloseRe, () => {
        markStripped();
        return "";
      });
    }

    // Sanitize remaining tags and attributes strictly against allowlist
    working = working.replace(
      tagRegex,
      (_full, closingSlash: string, rawTagName: string, rawAttrs: string, selfClose: string) => {
        const lowerTag = rawTagName.toLowerCase();
        if (!SAFE_SVG_ELEMENTS.has(lowerTag)) {
          markStripped();
          return "";
        }
        if (closingSlash) {
          return `</${rawTagName}>`;
        }

        const cleanAttrs = sanitizeAllowedTagAttributes(rawAttrs, markStripped);
        const attrStr = cleanAttrs.length > 0 ? ` ${cleanAttrs.join(" ")}` : "";
        const suffix = selfClose ? " /" : "";
        return `<${rawTagName}${attrStr}${suffix}>`;
      }
    );

    if (working === prev) {
      break;
    }
  }

  // Final canonicalization pass: emit ONLY verified allowlisted tags and escape ALL stray
  // '<' / '>' characters in interstitial text so reassembly is impossible even after max passes.
  const canonicalTagRe =
    /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*="[^"]*")*)\s*(\/?)>/g;
  const parts: string[] = [];
  let cursor = 0;
  let tagMatch: RegExpExecArray | null = canonicalTagRe.exec(working);
  while (tagMatch !== null) {
    if (tagMatch.index > cursor) {
      parts.push(escapeStrayAngleBrackets(working.slice(cursor, tagMatch.index)));
    }
    const closingSlash = tagMatch[1] ?? "";
    const rawTagName = tagMatch[2] ?? "";
    const rawAttrs = tagMatch[3] ?? "";
    const selfClose = tagMatch[4] ?? "";
    const lowerTag = rawTagName.toLowerCase();

    if (SAFE_SVG_ELEMENTS.has(lowerTag)) {
      if (closingSlash) {
        parts.push(`</${rawTagName}>`);
      } else {
        const cleanAttrs = sanitizeAllowedTagAttributes(rawAttrs, markStripped);
        const attrStr = cleanAttrs.length > 0 ? ` ${cleanAttrs.join(" ")}` : "";
        const suffix = selfClose ? " /" : "";
        parts.push(`<${rawTagName}${attrStr}${suffix}>`);
      }
    } else {
      markStripped();
    }

    cursor = tagMatch.index + tagMatch[0].length;
    tagMatch = canonicalTagRe.exec(working);
  }
  if (cursor < working.length) {
    parts.push(escapeStrayAngleBrackets(working.slice(cursor)));
  }

  const sanitizedSvg = parts.join("").trim();

  // Extract visible SVG text from safe text/title/desc elements for glossary + guardrail scanning
  const textChunks: string[] = [];
  const textTagRe = /<(?:text|tspan|title|desc)\b[^>]*>([\s\S]*?)<\/(?:text|tspan|title|desc)>/gi;
  let textMatch: RegExpExecArray | null = textTagRe.exec(sanitizedSvg);
  while (textMatch !== null) {
    const inner = decodeXmlEntities((textMatch[1] ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (inner) {
      textChunks.push(inner);
    }
    textMatch = textTagRe.exec(sanitizedSvg);
  }

  const dims = parseSvgDimensions(sanitizedSvg);
  return {
    sanitizedSvg,
    strippedCount,
    extractedText: textChunks.join(" "),
    width: dims.width,
    height: dims.height,
  };
}

export function computeClampedDimensions(
  width: number,
  height: number,
  maxEdgePx: number = MAX_ARTIFACT_EDGE_PX
): { readonly width: number; readonly height: number; readonly scale: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const maxDim = Math.max(safeW, safeH);
  if (maxDim <= maxEdgePx) {
    return {
      width: Math.round(safeW),
      height: Math.round(safeH),
      scale: 1,
    };
  }
  const scale = maxEdgePx / maxDim;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

export function extractArtifactGlossary(
  title: string,
  textSources: readonly string[],
  maxHintChars: number = DEFAULT_MAX_GLOSSARY_HINT_CHARS
): GlossaryExtractionResult {
  const combined = [title, ...textSources].join(" ");
  const counts = new Map<string, { display: string; score: number }>();

  const addCandidate = (raw: string, weight: number) => {
    const clean = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9-]+$/g, "").trim();
    if (clean.length < 2 || clean.length > 48) return;
    const key = clean.toLowerCase();
    if (GLOSSARY_STOP_WORDS.has(key)) return;
    const prev = counts.get(key);
    if (prev) {
      prev.score += weight;
    } else {
      counts.set(key, { display: clean, score: weight });
    }
  };

  // 1. Acronyms (NOAA, NWS, ADA, FAPE) and hyphenated codes (30-30, Title-II)
  for (const m of combined.matchAll(/\b(?:[A-Z]{2,8}|[0-9]{1,3}-[0-9]{1,3})\b/g)) {
    addCandidate(m[0], 5);
  }

  // 2. Multi-word capitalized technical phrases (e.g., "Stepped Leader", "Title II")
  for (const m of combined.matchAll(/\b[A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|[IVX]{1,4}|[A-Z]{2,6})){1,3}\b/g)) {
    addCandidate(m[0], 3);
  }

  // 3. Single capitalized nouns/domain words
  for (const m of combined.matchAll(/\b[A-Z][a-z]{3,}\b/g)) {
    addCandidate(m[0], 1);
  }

  const ranked = [...counts.values()]
    .sort((a, b) => b.score - a.score || a.display.localeCompare(b.display))
    .map((entry) => entry.display);

  const terms: string[] = [];
  let hint = "";
  for (const term of ranked) {
    const nextHint = hint ? `${hint}, ${term}` : term;
    if (nextHint.length > maxHintChars) {
      break;
    }
    terms.push(term);
    hint = nextHint;
  }

  return { terms, hint };
}

export function detectArtifactKind(filename: string, mimeType: string): ArtifactKind {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = filename.toLowerCase();
  if (lowerMime === "application/pdf" || lowerName.endsWith(".pdf")) return "pdf";
  if (lowerMime === "image/svg+xml" || lowerName.endsWith(".svg")) return "svg";
  if (lowerMime === "image/webp" || lowerName.endsWith(".webp")) return "webp";
  if (lowerMime === "image/jpeg" || lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) {
    return "jpg";
  }
  if (lowerMime === "image/png" || lowerName.endsWith(".png")) return "png";
  throw new Error(
    `Unsupported artifact type "${mimeType || filename}". Allowed: PNG, JPG, WEBP, SVG, PDF.`
  );
}

function getGlobalPdfJs(): PdfJsModuleLike | null {
  const candidate = (globalThis as Record<string, unknown>)["pdfjsLib"];
  if (
    typeof candidate === "object" &&
    candidate !== null &&
    "getDocument" in candidate &&
    typeof (candidate as { getDocument: unknown }).getDocument === "function"
  ) {
    return candidate as PdfJsModuleLike;
  }
  return null;
}

/**
 * Pure-TS fallback parser extracting basic PDF page count and uncompressed text literals
 * when pdfjs-dist is not injected in headless/test environments.
 */
export function parsePdfFallbackMetadata(bytes: Uint8Array): {
  readonly pageCount: number;
  readonly extractedText: string;
} {
  let latin1 = "";
  for (let i = 0; i < bytes.length; i++) {
    latin1 += String.fromCharCode(bytes[i] ?? 0);
  }
  const pageMatches = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const literals: string[] = [];
  const tjRe = /\(([^()]{2,120})\)\s*Tj/g;
  let match: RegExpExecArray | null = tjRe.exec(latin1);
  while (match !== null) {
    const text = (match[1] ?? "").replace(/\\([()\\])/g, "$1").trim();
    if (text) literals.push(text);
    match = tjRe.exec(latin1);
  }

  return { pageCount, extractedText: literals.join(" ") };
}

function defaultRasterCanvas(): RasterCanvasLike {
  if (typeof document === "undefined") {
    throw new Error("Document is unavailable; supply createCanvas in non-DOM environments.");
  }
  return document.createElement("canvas") as unknown as RasterCanvasLike;
}

export async function loadPdfArtifact(
  bytes: Uint8Array,
  options: LoadPdfOptions = {}
): Promise<LoadedArtifact> {
  const maxEdgePx = options.maxEdgePx ?? MAX_ARTIFACT_EDGE_PX;
  const title = (options.filename ?? "Uploaded PDF").replace(/\.pdf$/i, "");
  const pdfJs = options.pdfJs ?? getGlobalPdfJs();

  if (pdfJs) {
    const doc = await pdfJs.getDocument({ data: bytes, isEvalSupported: false }).promise;
    try {
      const pageCount = Math.max(1, doc.numPages);
      const selectedPage = Math.min(pageCount, Math.max(1, options.pageNumber ?? 1));
      const page = await doc.getPage(selectedPage);

      const baseViewport = page.getViewport({ scale: 1 });
      const clamped = computeClampedDimensions(
        baseViewport.width,
        baseViewport.height,
        maxEdgePx
      );
      const viewport = page.getViewport({ scale: clamped.scale });

      const canvas = (options.createCanvas ?? defaultRasterCanvas)();
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Unable to create 2D canvas context for PDF rasterization.");
      }

      await page.render({ canvasContext: ctx, viewport }).promise;
      const textContent = await page.getTextContent();
      const extractedText = textContent.items
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      const glossary = extractArtifactGlossary(title, [extractedText]);

      return {
        kind: "pdf",
        title,
        mimeType: "image/png",
        width: canvas.width,
        height: canvas.height,
        dataUrl: canvas.toDataURL("image/png"),
        pageCount,
        selectedPage,
        extractedText,
        glossaryTerms: glossary.terms,
        glossaryHint: glossary.hint,
      };
    } finally {
      await doc.destroy?.();
    }
  }

  const fallback = parsePdfFallbackMetadata(bytes);
  const selectedPage = Math.min(fallback.pageCount, Math.max(1, options.pageNumber ?? 1));
  const glossary = extractArtifactGlossary(title, [fallback.extractedText]);
  const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" role="img" aria-label="${escapeXmlAttr(title)}"><rect width="1200" height="900" fill="#11151e" /><text x="60" y="96" fill="#ffffff" font-family="system-ui, sans-serif" font-size="36" font-weight="600">${escapeXmlAttr(title)} (Page ${selectedPage}/${fallback.pageCount})</text></svg>`;
  const encodedSvg = encodeURIComponent(fallbackSvg);

  return {
    kind: "pdf",
    title,
    mimeType: "image/svg+xml",
    width: 1200,
    height: 900,
    dataUrl: `data:image/svg+xml;charset=utf-8,${encodedSvg}`,
    sanitizedSvg: fallbackSvg,
    pageCount: fallback.pageCount,
    selectedPage,
    extractedText: fallback.extractedText,
    glossaryTerms: glossary.terms,
    glossaryHint: glossary.hint,
  };
}

export async function loadArtifactFile(
  file: File,
  options: LoadArtifactOptions = {}
): Promise<LoadedArtifact> {
  const kind = detectArtifactKind(file.name, file.type);
  const title = file.name.replace(/\.[^.]+$/, "") || "Uploaded Artifact";
  const maxEdgePx = options.maxEdgePx ?? MAX_ARTIFACT_EDGE_PX;

  if (kind === "pdf") {
    const buffer = await file.arrayBuffer();
    return loadPdfArtifact(new Uint8Array(buffer), {
      filename: file.name,
      pageNumber: options.pageNumber,
      maxEdgePx,
      pdfJs: options.pdfJs,
      createCanvas: options.createCanvas,
    });
  }

  if (kind === "svg") {
    const rawSvg = await file.text();
    const sanitized = sanitizeSvgMarkup(rawSvg);
    const clamped = computeClampedDimensions(sanitized.width, sanitized.height, maxEdgePx);
    const glossary = extractArtifactGlossary(title, [sanitized.extractedText]);
    return {
      kind: "svg",
      title,
      mimeType: "image/svg+xml",
      width: clamped.width,
      height: clamped.height,
      dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitized.sanitizedSvg)}`,
      sanitizedSvg: sanitized.sanitizedSvg,
      pageCount: 1,
      selectedPage: 1,
      extractedText: sanitized.extractedText,
      glossaryTerms: glossary.terms,
      glossaryHint: glossary.hint,
    };
  }

  // PNG / JPG / WEBP raster path capped at <=2048px max edge
  const exportMimeType = kind === "jpg" ? "image/jpeg" : "image/png";
  const rawMimeType =
    kind === "jpg" ? "image/jpeg" : kind === "webp" ? "image/webp" : "image/png";
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    try {
      const clamped = computeClampedDimensions(bitmap.width, bitmap.height, maxEdgePx);
      const canvas = (options.createCanvas ?? defaultRasterCanvas)();
      canvas.width = clamped.width;
      canvas.height = clamped.height;
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | null;
      if (!ctx) {
        throw new Error("Unable to acquire 2D canvas context for raster upload.");
      }
      ctx.drawImage(bitmap, 0, 0, clamped.width, clamped.height);
      const dataUrl = canvas.toDataURL(exportMimeType, kind === "jpg" ? 0.92 : undefined);
      const glossary = extractArtifactGlossary(title, []);
      return {
        kind,
        title,
        mimeType: exportMimeType,
        width: clamped.width,
        height: clamped.height,
        dataUrl,
        pageCount: 1,
        selectedPage: 1,
        extractedText: "",
        glossaryTerms: glossary.terms,
        glossaryHint: glossary.hint,
      };
    } finally {
      bitmap.close();
    }
  }

  // Non-DOM fallback: preserve original raster data URL
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  const base64 = typeof btoa === "function" ? btoa(binary) : "";
  const glossary = extractArtifactGlossary(title, []);
  return {
    kind,
    title,
    mimeType: rawMimeType,
    width: 1200,
    height: 900,
    dataUrl: `data:${rawMimeType};base64,${base64}`,
    pageCount: 1,
    selectedPage: 1,
    extractedText: "",
    glossaryTerms: glossary.terms,
    glossaryHint: glossary.hint,
  };
}
