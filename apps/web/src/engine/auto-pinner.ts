import { DEMO_BUDGET_POLICY } from "@sightline/shared/constants";
import { extractGlossary } from "@sightline/shared/glossary";
import {
  sanitizeSvgMarkup,
  type PdfDocumentLike,
  type PdfTextItemLike,
  type PdfViewportLike,
  type RasterCanvasLike,
} from "./artifact-loader";

export const MAX_AUTO_PIN_PDF_PAGES = 12;
export const MAX_AUTO_PINS_PER_PAGE = 6;
export const MAX_AUTO_PINS_DECK = 24;
export const MIN_PIN_SEPARATION_TEXT = 0.14;
export const MIN_PIN_SEPARATION_RASTER = 0.20;
export const MAX_ASL_SCRIPT_CHARS = 190;
export const MAX_AUTO_PIN_GLOSSARY_HINT_CHARS = DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS;

export type AutoPinSourceKind = "auto_pdf" | "auto_svg" | "auto_raster";

export interface AutoPinnedSpot {
  readonly id: string;
  readonly index: number;
  readonly x: number; // clamped [0.08, 0.92]
  readonly y: number; // clamped [0.10, 0.90], clears bottom-left stage pills
  readonly radius: number; // clamped [0.10, 0.20]
  readonly pageNumber: number; // 1-indexed
  readonly origin: AutoPinSourceKind;
  readonly confidence: number; // 0..1 salience score
  readonly title: string;
  readonly summary: string;
  readonly signingScript: string;
  readonly metricsLabel?: string;
  readonly glossaryTerms: readonly string[];
}

export interface AutoPinExtractionResult {
  readonly pins: readonly AutoPinnedSpot[];
  readonly glossaryTerms: readonly string[];
  readonly glossaryHint: string; // <= 450 chars for Sign-Speak asr.hint
  readonly extractedText: string;
  readonly pagesScanned: number;
  readonly strategy: AutoPinSourceKind;
}

export interface RasterImageDataLike {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray; // RGBA
}

export interface ClusterPdfPageOptions {
  readonly pageNumber?: number;
  readonly title?: string;
  readonly maxPins?: number;
}

export interface ExtractPdfAutoPinsOptions {
  readonly title?: string;
  readonly maxPages?: number;
  readonly maxPinsPerPage?: number;
  readonly maxTotalPins?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampPinPoint(
  x: number,
  y: number,
  pillZoneX: number = 0.24,
  pillZoneY: number = 0.84,
): { readonly x: number; readonly y: number } {
  const cx = clamp(x, 0.08, 0.92);
  let cy = clamp(y, 0.10, 0.90);
  if (cx < pillZoneX && cy > pillZoneY) {
    cy = Math.min(cy, pillZoneY - 0.03);
  }
  return { x: round3(cx), y: round3(cy) };
}

function cleanDisplayText(raw: string): string {
  return raw
    .replace(/\r\n?/g, " ")
    .replace(/[\x00-\x1F\x7F]/g, " ")
    .replace(/\[(?:\d+(?:\s*[-,]\s*\d+)*|[a-zA-Z]\d*)\]/g, "")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/[•▪◦‣●■□◆◇★☆]+/g, " ")
    .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/g, "")
    .replace(/[—–]+/g, ", ")
    .replace(/·/g, " ")
    .replace(/\s*([,;:])\s*/g, "$1 ")
    .replace(/([,;:])\s*([,;:])+/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatPinTitle(raw: string, fallback: string): string {
  const cleaned = cleanDisplayText(raw).replace(/[.!?:;,\s]+$/g, "").trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 72) return cleaned;
  const sliced = cleaned.slice(0, 72);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced).trim();
}

function ensureSentencePunctuation(text: string): string {
  const trimmed = text.replace(/[,;:\s]+$/g, "").trim();
  if (!trimmed) return "";
  if (/[.!?]$/.test(trimmed)) return trimmed;
  return `${trimmed}.`;
}

function truncateAtWordBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return ensureSentencePunctuation(text);
  const budget = Math.max(20, maxChars - 1);
  const slice = text.slice(0, budget);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 24 ? slice.slice(0, lastSpace) : slice;
  return ensureSentencePunctuation(cut);
}

/**
 * Synthesizes a concise, active 1-2 sentence script (<= 190 chars) optimized
 * for Sign-Speak slg.3.md discourse management.
 */
export function synthesizeAslReadyScript(
  title: string,
  body: string,
  glossaryTerms: readonly string[] = [],
): string {
  const cleanTitle = formatPinTitle(title, "Diagram region");
  const cleanBody = cleanDisplayText(body);

  if (!cleanBody || cleanBody.toLowerCase() === cleanTitle.toLowerCase()) {
    const pickedTerms = glossaryTerms
      .filter((t) => t.toLowerCase() !== cleanTitle.toLowerCase())
      .slice(0, 2);
    const fallback =
      pickedTerms.length >= 2
        ? `Focus on ${cleanTitle}, highlighting ${pickedTerms[0]} and ${pickedTerms[1]}.`
        : pickedTerms.length === 1
          ? `Focus on ${cleanTitle}, highlighting ${pickedTerms[0]}.`
          : `Focus on ${cleanTitle} in this part of the visual diagram.`;
    return truncateAtWordBoundary(fallback, MAX_ASL_SCRIPT_CHARS);
  }

  const rawSentences = cleanBody
    .split(/(?<=[.!?])\s+/)
    .map((s) => cleanDisplayText(s))
    .filter((s) => s.length >= 6);

  const selected: string[] = [];
  let combined = "";
  for (const sentence of rawSentences) {
    if (selected.length >= 2) break;
    const normalized = ensureSentencePunctuation(sentence);
    const candidate = combined ? `${combined} ${normalized}` : normalized;
    if (candidate.length <= MAX_ASL_SCRIPT_CHARS) {
      selected.push(normalized);
      combined = candidate;
    } else if (selected.length === 0) {
      combined = truncateAtWordBoundary(normalized, MAX_ASL_SCRIPT_CHARS);
      selected.push(combined);
      break;
    } else {
      break;
    }
  }

  if (!combined) {
    combined = truncateAtWordBoundary(cleanBody, MAX_ASL_SCRIPT_CHARS);
  }

  return combined;
}

// ---------------------------------------------------------------------------
// 1. Multi-Page PDF Geometric Line & Heading Clustering
// ---------------------------------------------------------------------------

interface NormalizedPdfToken {
  readonly text: string;
  readonly nx: number;
  readonly ny: number;
  readonly nw: number;
  readonly nh: number;
  readonly right: number;
  readonly bottom: number;
  readonly fontSize: number;
}

interface PdfTextLine {
  text: string;
  nx: number;
  ny: number;
  right: number;
  bottom: number;
  nh: number;
  fontSize: number;
  isHeading: boolean;
}

interface PdfTextBlock {
  lines: PdfTextLine[];
  nx: number;
  ny: number;
  right: number;
  bottom: number;
  lastLineH: number;
  hasHeading: boolean;
  hasBodyText: boolean;
  headingFontSize: number;
}

function isBoilerplateHeaderFooter(text: string, ny: number, bottom: number): boolean {
  const inEdgeBand = ny < 0.05 || bottom > 0.95;
  if (!inEdgeBand) return false;
  const trimmed = text.trim();
  if (/^(?:page\s*)?\d+(?:\s*(?:\/|of)\s*\d+)?$/i.test(trimmed)) return true;
  if (/^[-|•—–\s]+$/.test(trimmed)) return true;
  return false;
}

function isAllCapsHeading(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 6) return false;
  if (text.length < 3) return false;
  if (!/[A-Z]{2}/.test(text)) return false;
  if (/^\d[\d\s./-]*$/.test(text)) return false;
  return text === text.toUpperCase();
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 12;
  }
  return ((sorted[mid - 1] ?? 12) + (sorted[mid] ?? 12)) / 2;
}

function measureViewportScale(viewport: PdfViewportLike): { scaleX: number; scaleY: number } {
  if (typeof viewport.convertToViewportPoint !== "function") {
    return { scaleX: 1, scaleY: 1 };
  }
  try {
    const origin = viewport.convertToViewportPoint(0, 0);
    const dx = viewport.convertToViewportPoint(10, 0);
    const dy = viewport.convertToViewportPoint(0, 10);
    const scaleX = Math.hypot((dx[0] ?? 0) - (origin[0] ?? 0), (dx[1] ?? 0) - (origin[1] ?? 0)) / 10;
    const scaleY = Math.hypot((dy[0] ?? 0) - (origin[0] ?? 0), (dy[1] ?? 0) - (origin[1] ?? 0)) / 10;
    return {
      scaleX: Number.isFinite(scaleX) && scaleX > 0.05 ? scaleX : 1,
      scaleY: Number.isFinite(scaleY) && scaleY > 0.05 ? scaleY : 1,
    };
  } catch {
    return { scaleX: 1, scaleY: 1 };
  }
}

export function clusterPdfPageTextItems(
  items: readonly PdfTextItemLike[],
  viewport: PdfViewportLike,
  options: ClusterPdfPageOptions = {},
): {
  readonly pins: readonly AutoPinnedSpot[];
  readonly extractedText: string;
  readonly glossaryTerms: readonly string[];
} {
  const pageNumber = Math.max(1, Math.floor(options.pageNumber ?? 1));
  const maxPins = clamp(options.maxPins ?? MAX_AUTO_PINS_PER_PAGE, 1, 12);
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const { scaleX, scaleY } = measureViewportScale(viewport);

  const tokens: NormalizedPdfToken[] = [];
  const rawPageTexts: string[] = [];

  for (const item of items) {
    const text = (item.str ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    rawPageTexts.push(text);

    const t = item.transform;
    const a = t?.[0] ?? 12;
    const b = t?.[1] ?? 0;
    const c = t?.[2] ?? 0;
    const d = t?.[3] ?? 12;
    const tx = t?.[4] ?? 0;
    const ty = t?.[5] ?? 0;

    const fontSize = Math.max(
      Math.hypot(a, b),
      Math.hypot(c, d),
      typeof item.height === "number" && item.height > 0 ? item.height : 0,
      8,
    );

    let vx: number;
    let vy: number;
    if (typeof viewport.convertToViewportPoint === "function") {
      const pt = viewport.convertToViewportPoint(tx, ty);
      vx = pt[0] ?? tx;
      vy = pt[1] ?? vh - ty;
    } else {
      vx = tx;
      vy = vh - ty;
    }

    const rawW =
      typeof item.width === "number" && item.width > 0
        ? item.width * scaleX
        : text.length * fontSize * 0.52 * scaleX;
    const rawH = fontSize * scaleY;

    const nx = clamp(vx / vw, 0, 0.99);
    const nh = clamp(rawH / vh, 0.008, 0.25);
    const nw = clamp(rawW / vw, 0.01, Math.max(0.01, 1 - nx));
    const ny = clamp((vy - rawH * 0.85) / vh, 0, Math.max(0, 1 - nh));
    const right = clamp(nx + nw, nx + 0.005, 1);
    const bottom = clamp(ny + nh, ny + 0.005, 1);

    if (isBoilerplateHeaderFooter(text, ny, bottom)) {
      continue;
    }

    tokens.push({ text, nx, ny, nw, nh, right, bottom, fontSize });
  }

  const extractedText = rawPageTexts.join(" ").replace(/\s+/g, " ").trim();
  if (tokens.length === 0) {
    return { pins: [], extractedText, glossaryTerms: [] };
  }

  // Sort top-to-bottom then left-to-right for deterministic line merging
  tokens.sort((u, v) => {
    const dy = u.ny - v.ny;
    if (Math.abs(dy) > Math.max(u.nh, v.nh) * 0.5) return dy;
    return u.nx - v.nx;
  });

  // Step 1: Merge items on the same baseline within horizontal gap threshold
  const lines: PdfTextLine[] = [];
  for (const tok of tokens) {
    const fontSizeNorm = tok.fontSize / vh;
    const maxHorizGap = Math.max(0.03, fontSizeNorm * 2.2);

    let targetLine: PdfTextLine | null = null;
    let bestGap = Number.POSITIVE_INFINITY;

    for (const line of lines) {
      const sameBaseline = Math.abs(tok.ny - line.ny) <= Math.max(tok.nh, line.nh) * 0.65;
      if (!sameBaseline) continue;
      const gap = tok.nx - line.right;
      if (gap >= -0.025 && gap <= maxHorizGap && gap < bestGap) {
        bestGap = gap;
        targetLine = line;
      }
    }

    if (targetLine) {
      targetLine.text = `${targetLine.text} ${tok.text}`.replace(/\s+/g, " ").trim();
      targetLine.nx = Math.min(targetLine.nx, tok.nx);
      targetLine.ny = Math.min(targetLine.ny, tok.ny);
      targetLine.right = Math.max(targetLine.right, tok.right);
      targetLine.bottom = Math.max(targetLine.bottom, tok.bottom);
      targetLine.nh = Math.max(targetLine.nh, tok.nh);
      targetLine.fontSize = Math.max(targetLine.fontSize, tok.fontSize);
    } else {
      lines.push({
        text: tok.text,
        nx: tok.nx,
        ny: tok.ny,
        right: tok.right,
        bottom: tok.bottom,
        nh: tok.nh,
        fontSize: tok.fontSize,
        isHeading: false,
      });
    }
  }

  const medianFontSize = computeMedian(lines.map((l) => l.fontSize));
  for (const line of lines) {
    line.isHeading =
      line.fontSize >= medianFontSize * 1.22 || isAllCapsHeading(line.text);
  }

  // Step 2: Block clustering with heading-split semantics
  lines.sort((a, b) => a.ny - b.ny || a.nx - b.nx);
  const blocks: PdfTextBlock[] = [];

  for (const line of lines) {
    let bestBlock: PdfTextBlock | null = null;
    let bestGapY = Number.POSITIVE_INFINITY;

    for (const block of blocks) {
      // Split whenever a new heading follows body text
      if (line.isHeading && block.hasBodyText) {
        continue;
      }
      if (
        line.isHeading &&
        !block.hasBodyText &&
        Math.abs(line.fontSize - block.headingFontSize) > 2.5
      ) {
        continue;
      }

      const gapY = line.ny - block.bottom;
      const maxGapY = Math.max(Math.max(line.nh, block.lastLineH) * 1.65, 0.032);
      if (gapY < -Math.max(line.nh, block.lastLineH) * 0.5 || gapY > maxGapY) {
        continue;
      }

      const horizCompatible =
        line.nx <= block.right + 0.06 && line.right >= block.nx - 0.06;
      if (!horizCompatible) continue;

      if (gapY < bestGapY) {
        bestGapY = gapY;
        bestBlock = block;
      }
    }

    if (bestBlock) {
      bestBlock.lines.push(line);
      bestBlock.nx = Math.min(bestBlock.nx, line.nx);
      bestBlock.ny = Math.min(bestBlock.ny, line.ny);
      bestBlock.right = Math.max(bestBlock.right, line.right);
      bestBlock.bottom = Math.max(bestBlock.bottom, line.bottom);
      bestBlock.lastLineH = line.nh;
      if (line.isHeading) {
        bestBlock.hasHeading = true;
        bestBlock.headingFontSize = Math.max(bestBlock.headingFontSize, line.fontSize);
      } else {
        bestBlock.hasBodyText = true;
      }
    } else {
      blocks.push({
        lines: [line],
        nx: line.nx,
        ny: line.ny,
        right: line.right,
        bottom: line.bottom,
        lastLineH: line.nh,
        hasHeading: line.isHeading,
        hasBodyText: !line.isHeading,
        headingFontSize: line.isHeading ? line.fontSize : 0,
      });
    }
  }

  // Step 3: Score clusters & apply Greedy NMS (>= 0.14)
  interface ScoredCandidate {
    readonly score: number;
    readonly confidence: number;
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly title: string;
    readonly summary: string;
    readonly signingScript: string;
    readonly glossaryTerms: readonly string[];
  }

  const scored: ScoredCandidate[] = [];
  for (const block of blocks) {
    const fullText = block.lines.map((l) => l.text).join(" ").replace(/\s+/g, " ").trim();
    if (fullText.length < 3) continue;

    const headingLines = block.lines.filter((l) => l.isHeading);
    const bodyLines = block.lines.filter((l) => !l.isHeading);
    const rawTitle =
      headingLines.length > 0
        ? headingLines.map((l) => l.text).join(" ")
        : block.lines[0]?.text ?? "Diagram Section";
    const rawBody =
      bodyLines.length > 0
        ? bodyLines.map((l) => l.text).join(" ")
        : block.lines.slice(1).map((l) => l.text).join(" ");

    const glossary = extractGlossary({
      title: rawTitle,
      texts: [rawBody || fullText],
      maxLength: 240,
    });
    const wordCount = fullText.split(/\s+/).filter(Boolean).length;
    const width = Math.max(0.02, block.right - block.nx);
    const height = Math.max(0.02, block.bottom - block.ny);
    const areaBonus = clamp(width * height * 8, 0, 1.4);

    const rawCx = (block.nx + block.right) / 2;
    const rawCy = (block.ny + block.bottom) / 2;
    let edgePenalty = 0;
    if (rawCx < 0.08 || rawCx > 0.92 || rawCy < 0.08 || rawCy > 0.92) {
      edgePenalty += 0.8;
    }
    if (rawCx < 0.24 && rawCy > 0.84) {
      edgePenalty += 1.2;
    }

    const score =
      (block.hasHeading ? 3.0 : 0) +
      glossary.terms.length * 2.2 +
      clamp(wordCount / 14, 0.3, 2.5) +
      areaBonus -
      edgePenalty;

    const clampedPt = clampPinPoint(rawCx, rawCy, 0.24, 0.84);
    const radius = round3(clamp(Math.max(width, height) * 0.45, 0.10, 0.20));
    const title = formatPinTitle(rawTitle, `Page ${pageNumber} Region`);
    const summary = cleanDisplayText(rawBody || fullText).slice(0, 320);
    const signingScript = synthesizeAslReadyScript(title, rawBody || fullText, glossary.terms);

    scored.push({
      score,
      confidence: round3(clamp(score / 10, 0.25, 0.99)),
      x: clampedPt.x,
      y: clampedPt.y,
      radius,
      title,
      summary: summary || title,
      signingScript,
      glossaryTerms: glossary.terms.slice(0, 6),
    });
  }

  scored.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);

  const selected: ScoredCandidate[] = [];
  for (const cand of scored) {
    if (selected.length >= maxPins) break;
    const tooClose = selected.some(
      (kept) => Math.hypot(cand.x - kept.x, cand.y - kept.y) < MIN_PIN_SEPARATION_TEXT,
    );
    if (tooClose) continue;
    selected.push(cand);
  }

  // Sort selected pins in natural visual reading order (row bands then left-to-right)
  selected.sort((a, b) => {
    const rowDiff = Math.floor(a.y / 0.18) - Math.floor(b.y / 0.18);
    if (rowDiff !== 0) return rowDiff;
    return a.x - b.x;
  });

  const pins: AutoPinnedSpot[] = selected.map((item, idx) => ({
    id: `auto-pdf-p${pageNumber}-${idx + 1}`,
    index: idx + 1,
    x: item.x,
    y: item.y,
    radius: item.radius,
    pageNumber,
    origin: "auto_pdf",
    confidence: item.confidence,
    title: item.title,
    summary: item.summary,
    signingScript: item.signingScript,
    metricsLabel: `Page ${pageNumber}`,
    glossaryTerms: item.glossaryTerms,
  }));

  const pageGlossary = extractGlossary({
    title: options.title,
    texts: [extractedText],
    pins: pins.map((p) => ({
      title: p.title,
      description: p.summary,
      glossaryTerms: [...p.glossaryTerms],
    })),
    maxLength: MAX_AUTO_PIN_GLOSSARY_HINT_CHARS,
  });

  return {
    pins,
    extractedText,
    glossaryTerms: pageGlossary.terms,
  };
}

export async function extractAutoPinsFromPdfDocument(
  doc: PdfDocumentLike,
  options: ExtractPdfAutoPinsOptions = {},
): Promise<AutoPinExtractionResult> {
  const maxPages = clamp(options.maxPages ?? MAX_AUTO_PIN_PDF_PAGES, 1, MAX_AUTO_PIN_PDF_PAGES);
  const maxPinsPerPage = clamp(options.maxPinsPerPage ?? MAX_AUTO_PINS_PER_PAGE, 1, 12);
  const maxTotalPins = clamp(options.maxTotalPins ?? MAX_AUTO_PINS_DECK, 1, 40);

  const pagesToScan = Math.min(Math.max(1, doc.numPages), maxPages);
  const perPagePins: AutoPinnedSpot[][] = [];
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= pagesToScan; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const clustered = clusterPdfPageTextItems(textContent.items, viewport, {
      pageNumber: pageNum,
      title: options.title,
      maxPins: maxPinsPerPage,
    });
    perPagePins.push([...clustered.pins]);
    if (clustered.extractedText) {
      pageTexts.push(clustered.extractedText);
    }
  }

  // Keep balanced coverage across scanned pages when deck exceeds maxTotalPins
  let flatPins: AutoPinnedSpot[] = perPagePins.flat();
  if (flatPins.length > maxTotalPins) {
    const kept: AutoPinnedSpot[] = [];
    const perPageBudget = Math.max(1, Math.floor(maxTotalPins / Math.max(1, pagesToScan)));
    const overflow: AutoPinnedSpot[] = [];

    for (const group of perPagePins) {
      const byConf = [...group].sort((a, b) => b.confidence - a.confidence);
      kept.push(...byConf.slice(0, perPageBudget));
      overflow.push(...byConf.slice(perPageBudget));
    }
    overflow.sort((a, b) => b.confidence - a.confidence);
    for (const extra of overflow) {
      if (kept.length >= maxTotalPins) break;
      kept.push(extra);
    }
    // Restore page & reading order
    kept.sort((a, b) => {
      if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
      const rowDiff = Math.floor(a.y / 0.18) - Math.floor(b.y / 0.18);
      if (rowDiff !== 0) return rowDiff;
      return a.x - b.x;
    });
    flatPins = kept.slice(0, maxTotalPins);
  }

  const reindexedPins: AutoPinnedSpot[] = flatPins.map((pin, idx) => ({
    ...pin,
    id: `auto-pdf-p${pin.pageNumber}-${idx + 1}`,
    index: idx + 1,
  }));

  const extractedText = pageTexts.join("\n").trim();
  const glossary = extractGlossary({
    title: options.title,
    texts: pageTexts,
    pins: reindexedPins.map((p) => ({
      title: p.title,
      description: p.summary,
      glossaryTerms: [...p.glossaryTerms],
    })),
    maxLength: MAX_AUTO_PIN_GLOSSARY_HINT_CHARS,
  });

  return {
    pins: reindexedPins,
    glossaryTerms: glossary.terms,
    glossaryHint: glossary.hint,
    extractedText,
    pagesScanned: pagesToScan,
    strategy: "auto_pdf",
  };
}

// ---------------------------------------------------------------------------
// 2. SVG Structural Bounds Extractor (Post-Sanitizer Only)
// ---------------------------------------------------------------------------

type Matrix2D = readonly [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): { readonly x: number; readonly y: number } {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function parseSvgTransform(raw?: string): Matrix2D {
  if (!raw) return IDENTITY_MATRIX;
  let current: Matrix2D = IDENTITY_MATRIX;
  const fnRe = /(translate|scale|matrix)\s*\(([^)]+)\)/gi;
  let m: RegExpExecArray | null = fnRe.exec(raw);
  while (m !== null) {
    const op = (m[1] ?? "").toLowerCase();
    const nums = (m[2] ?? "")
      .trim()
      .split(/[\s,]+/)
      .map((s) => Number.parseFloat(s))
      .filter((n) => Number.isFinite(n));

    if (op === "translate" && nums.length >= 1) {
      const tx = nums[0] ?? 0;
      const ty = nums[1] ?? 0;
      current = multiplyMatrix(current, [1, 0, 0, 1, tx, ty]);
    } else if (op === "scale" && nums.length >= 1) {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      current = multiplyMatrix(current, [sx, 0, 0, sy, 0, 0]);
    } else if (op === "matrix" && nums.length >= 6) {
      current = multiplyMatrix(current, [
        nums[0] ?? 1,
        nums[1] ?? 0,
        nums[2] ?? 0,
        nums[3] ?? 1,
        nums[4] ?? 0,
        nums[5] ?? 0,
      ]);
    }
    m = fnRe.exec(raw);
  }
  return current;
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const out: Record<string, string> = {};
  const attrRe = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null = attrRe.exec(rawAttrs);
  while (match !== null) {
    const key = (match[1] ?? "").toLowerCase();
    out[key] = match[2] ?? "";
    match = attrRe.exec(rawAttrs);
  }
  return out;
}

function decodeSvgEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseViewBox(
  svgMarkup: string,
  fallbackW: number,
  fallbackH: number,
): { readonly minX: number; readonly minY: number; readonly width: number; readonly height: number } {
  const vbMatch = /\bviewBox\s*=\s*"\s*([-0-9.]+)\s+([-0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*"/i.exec(
    svgMarkup,
  );
  if (vbMatch) {
    const minX = Number.parseFloat(vbMatch[1] ?? "0");
    const minY = Number.parseFloat(vbMatch[2] ?? "0");
    const width = Number.parseFloat(vbMatch[3] ?? String(fallbackW));
    const height = Number.parseFloat(vbMatch[4] ?? String(fallbackH));
    if (
      Number.isFinite(minX) &&
      Number.isFinite(minY) &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
    ) {
      return { minX, minY, width, height };
    }
  }
  return {
    minX: 0,
    minY: 0,
    width: Math.max(1, fallbackW),
    height: Math.max(1, fallbackH),
  };
}

function isMeaningfulSvgId(id?: string): boolean {
  if (!id) return false;
  const trimmed = id.trim();
  if (trimmed.length < 3) return false;
  if (/^(?:layer|group|g|path|rect|circle|ellipse|svg|bg|background|defs|clip|mask)[-_]?\d*$/i.test(trimmed)) {
    return false;
  }
  return /[a-zA-Z]{2}/.test(trimmed);
}

interface SvgNodeFrame {
  readonly tag: string;
  readonly matrix: Matrix2D;
  readonly label?: string;
  readonly titleText: string[];
  readonly descText: string[];
  readonly anchorPoints: Array<{ readonly x: number; readonly y: number; readonly r: number }>;
}

interface SvgFeatureCandidate {
  readonly nx: number;
  readonly ny: number;
  readonly radius: number;
  readonly title: string;
  readonly body: string;
  readonly hasGroupLabel: boolean;
}

export function extractAutoPinsFromSvg(
  rawOrSanitizedSvg: string,
  title: string = "Uploaded SVG Diagram",
): AutoPinExtractionResult {
  // Always run strict allowlist sanitizer before parsing any SVG structure
  const sanitized = sanitizeSvgMarkup(rawOrSanitizedSvg);
  const svg = sanitized.sanitizedSvg;
  const vb = parseViewBox(svg, sanitized.width, sanitized.height);

  const stack: SvgNodeFrame[] = [];
  const rawFeatures: SvgFeatureCandidate[] = [];

  let activeTextCapture: {
    readonly tag: "text" | "title" | "desc";
    readonly matrix: Matrix2D;
    readonly baseX: number;
    readonly baseY: number;
    readonly chunks: string[];
  } | null = null;

  const tokenRe = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null = tokenRe.exec(svg);

  while (match !== null) {
    const textChunk = match[5];
    if (textChunk !== undefined) {
      if (activeTextCapture) {
        const cleaned = decodeSvgEntities(textChunk).replace(/\s+/g, " ").trim();
        if (cleaned) {
          activeTextCapture.chunks.push(cleaned);
        }
      }
      match = tokenRe.exec(svg);
      continue;
    }

    const isClosing = Boolean(match[1]);
    const tag = (match[2] ?? "").toLowerCase();
    const rawAttrs = match[3] ?? "";
    const isSelfClosing = Boolean(match[4]);

    if (isClosing) {
      if (activeTextCapture && activeTextCapture.tag === tag) {
        const joined = activeTextCapture.chunks.join(" ").replace(/\s+/g, " ").trim();
        const parentFrame = stack[stack.length - 1];
        if (joined) {
          if (tag === "title" && parentFrame) {
            parentFrame.titleText.push(joined);
          } else if (tag === "desc" && parentFrame) {
            parentFrame.descText.push(joined);
          } else if (tag === "text") {
            const pt = applyMatrix(
              activeTextCapture.matrix,
              activeTextCapture.baseX,
              activeTextCapture.baseY,
            );
            const nx = (pt.x - vb.minX) / vb.width;
            const ny = (pt.y - vb.minY) / vb.height;
            if (parentFrame) {
              parentFrame.anchorPoints.push({ x: nx, y: ny, r: 0.12 });
            }
            rawFeatures.push({
              nx,
              ny,
              radius: 0.12,
              title: joined,
              body: parentFrame?.descText.join(" ") ?? "",
              hasGroupLabel: Boolean(parentFrame?.label || parentFrame?.titleText.length),
            });
          }
        }
        activeTextCapture = null;
      } else if (stack.length > 0 && stack[stack.length - 1]?.tag === tag) {
        const popped = stack.pop()!;
        const groupLabel =
          popped.titleText[0] ||
          popped.label ||
          "";
        if (groupLabel && popped.anchorPoints.length > 0) {
          const avgX =
            popped.anchorPoints.reduce((acc, p) => acc + p.x, 0) / popped.anchorPoints.length;
          const avgY =
            popped.anchorPoints.reduce((acc, p) => acc + p.y, 0) / popped.anchorPoints.length;
          const maxR = popped.anchorPoints.reduce((acc, p) => Math.max(acc, p.r), 0.12);
          rawFeatures.push({
            nx: avgX,
            ny: avgY,
            radius: maxR,
            title: groupLabel,
            body: popped.descText.join(" "),
            hasGroupLabel: true,
          });
        }
      }
      match = tokenRe.exec(svg);
      continue;
    }

    const attrs = parseAttributes(rawAttrs);
    const parentMatrix = stack[stack.length - 1]?.matrix ?? IDENTITY_MATRIX;
    const localMatrix = multiplyMatrix(parentMatrix, parseSvgTransform(attrs["transform"]));

    if (tag === "text") {
      const x = Number.parseFloat(attrs["x"] ?? "0");
      const y = Number.parseFloat(attrs["y"] ?? "0");
      if (!isSelfClosing) {
        activeTextCapture = {
          tag: "text",
          matrix: localMatrix,
          baseX: Number.isFinite(x) ? x : 0,
          baseY: Number.isFinite(y) ? y : 0,
          chunks: [],
        };
      }
    } else if (tag === "title" || tag === "desc") {
      if (!isSelfClosing) {
        activeTextCapture = {
          tag,
          matrix: localMatrix,
          baseX: 0,
          baseY: 0,
          chunks: [],
        };
      }
    } else if (tag === "g" || tag === "svg") {
      const label =
        attrs["aria-label"]?.trim() ||
        (isMeaningfulSvgId(attrs["id"])
          ? (attrs["id"] ?? "").replace(/[-_]+/g, " ").trim()
          : undefined);
      if (!isSelfClosing) {
        stack.push({
          tag,
          matrix: localMatrix,
          label,
          titleText: [],
          descText: [],
          anchorPoints: [],
        });
      }
    } else if (
      tag === "circle" ||
      tag === "ellipse" ||
      tag === "rect" ||
      tag === "polygon"
    ) {
      let sx = 0;
      let sy = 0;
      let sr = 0.12;
      let validShape = false;

      if (tag === "circle") {
        sx = Number.parseFloat(attrs["cx"] ?? "0");
        sy = Number.parseFloat(attrs["cy"] ?? "0");
        const r = Number.parseFloat(attrs["r"] ?? "40");
        sr = clamp(r / Math.min(vb.width, vb.height), 0.10, 0.20);
        validShape = Number.isFinite(sx) && Number.isFinite(sy);
      } else if (tag === "ellipse") {
        sx = Number.parseFloat(attrs["cx"] ?? "0");
        sy = Number.parseFloat(attrs["cy"] ?? "0");
        const rx = Number.parseFloat(attrs["rx"] ?? "40");
        const ry = Number.parseFloat(attrs["ry"] ?? "40");
        sr = clamp(Math.max(rx, ry) / Math.min(vb.width, vb.height), 0.10, 0.20);
        validShape = Number.isFinite(sx) && Number.isFinite(sy);
      } else if (tag === "rect") {
        const x = Number.parseFloat(attrs["x"] ?? "0");
        const y = Number.parseFloat(attrs["y"] ?? "0");
        const w = Number.parseFloat(attrs["width"] ?? "0");
        const h = Number.parseFloat(attrs["height"] ?? "0");
        if (w > 0 && h > 0 && (w < vb.width * 0.9 || h < vb.height * 0.9)) {
          sx = x + w / 2;
          sy = y + h / 2;
          sr = clamp(Math.max(w / vb.width, h / vb.height) * 0.5, 0.10, 0.20);
          validShape = true;
        }
      } else if (tag === "polygon" && attrs["points"]) {
        const coords = attrs["points"]
          .trim()
          .split(/[\s,]+/)
          .map((n) => Number.parseFloat(n))
          .filter((n) => Number.isFinite(n));
        if (coords.length >= 6) {
          let sumX = 0;
          let sumY = 0;
          const count = Math.floor(coords.length / 2);
          for (let i = 0; i < count * 2; i += 2) {
            sumX += coords[i] ?? 0;
            sumY += coords[i + 1] ?? 0;
          }
          sx = sumX / count;
          sy = sumY / count;
          validShape = true;
        }
      }

      if (validShape) {
        const pt = applyMatrix(localMatrix, sx, sy);
        const nx = (pt.x - vb.minX) / vb.width;
        const ny = (pt.y - vb.minY) / vb.height;
        const parentFrame = stack[stack.length - 1];
        if (parentFrame) {
          parentFrame.anchorPoints.push({ x: nx, y: ny, r: sr });
        }
        const shapeLabel =
          attrs["aria-label"]?.trim() ||
          (isMeaningfulSvgId(attrs["id"])
            ? (attrs["id"] ?? "").replace(/[-_]+/g, " ").trim()
            : "");
        if (shapeLabel) {
          rawFeatures.push({
            nx,
            ny,
            radius: sr,
            title: shapeLabel,
            body: "",
            hasGroupLabel: true,
          });
        }
      }
    }

    match = tokenRe.exec(svg);
  }

  // Cluster co-located SVG text/feature nodes (<= 0.07 normalized distance)
  interface SvgCluster {
    nxSum: number;
    nySum: number;
    count: number;
    radius: number;
    titles: string[];
    bodies: string[];
    hasGroupLabel: boolean;
  }

  const clusters: SvgCluster[] = [];
  for (const feat of rawFeatures) {
    if (!Number.isFinite(feat.nx) || !Number.isFinite(feat.ny)) continue;
    if (feat.nx < -0.05 || feat.nx > 1.05 || feat.ny < -0.05 || feat.ny > 1.05) continue;

    let merged: SvgCluster | null = null;
    for (const c of clusters) {
      const cx = c.nxSum / c.count;
      const cy = c.nySum / c.count;
      if (Math.hypot(feat.nx - cx, feat.ny - cy) <= 0.07) {
        merged = c;
        break;
      }
    }

    if (merged) {
      merged.nxSum += feat.nx;
      merged.nySum += feat.ny;
      merged.count += 1;
      merged.radius = Math.max(merged.radius, feat.radius);
      if (feat.title && !merged.titles.includes(feat.title)) {
        merged.titles.push(feat.title);
      }
      if (feat.body && !merged.bodies.includes(feat.body)) {
        merged.bodies.push(feat.body);
      }
      merged.hasGroupLabel = merged.hasGroupLabel || feat.hasGroupLabel;
    } else {
      clusters.push({
        nxSum: feat.nx,
        nySum: feat.ny,
        count: 1,
        radius: feat.radius,
        titles: feat.title ? [feat.title] : [],
        bodies: feat.body ? [feat.body] : [],
        hasGroupLabel: feat.hasGroupLabel,
      });
    }
  }

  // Score clusters & apply 0.14 NMS
  const scored = clusters
    .map((c) => {
      const cx = c.nxSum / c.count;
      const cy = c.nySum / c.count;
      const clampedPt = clampPinPoint(cx, cy, 0.24, 0.84);
      const pinTitle = formatPinTitle(c.titles[0] ?? "Diagram Element", "Diagram Element");
      const extraTitles = c.titles.slice(1).join(". ");
      const rawBody = [extraTitles, ...c.bodies].filter(Boolean).join(" ").trim();
      const glossary = extractGlossary({
        title: pinTitle,
        texts: [rawBody],
        maxLength: 240,
      });
      const score =
        (c.hasGroupLabel ? 3.2 : 1.0) +
        c.titles.length * 1.4 +
        glossary.terms.length * 1.8 +
        (rawBody.length > 15 ? 1.5 : 0);

      return {
        score,
        confidence: round3(clamp(score / 10, 0.3, 0.99)),
        x: clampedPt.x,
        y: clampedPt.y,
        radius: round3(clamp(c.radius, 0.10, 0.20)),
        title: pinTitle,
        summary: cleanDisplayText(rawBody || pinTitle).slice(0, 320) || pinTitle,
        signingScript: synthesizeAslReadyScript(pinTitle, rawBody, glossary.terms),
        glossaryTerms: glossary.terms.slice(0, 6),
      };
    })
    .sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);

  const selected: typeof scored = [];
  for (const cand of scored) {
    if (selected.length >= MAX_AUTO_PINS_PER_PAGE) break;
    const tooClose = selected.some(
      (kept) => Math.hypot(cand.x - kept.x, cand.y - kept.y) < MIN_PIN_SEPARATION_TEXT,
    );
    if (tooClose) continue;
    selected.push(cand);
  }

  selected.sort((a, b) => {
    const rowDiff = Math.floor(a.y / 0.18) - Math.floor(b.y / 0.18);
    if (rowDiff !== 0) return rowDiff;
    return a.x - b.x;
  });

  const pins: AutoPinnedSpot[] = selected.map((item, idx) => ({
    id: `auto-svg-${idx + 1}`,
    index: idx + 1,
    x: item.x,
    y: item.y,
    radius: item.radius,
    pageNumber: 1,
    origin: "auto_svg",
    confidence: item.confidence,
    title: item.title,
    summary: item.summary,
    signingScript: item.signingScript,
    metricsLabel: "SVG label",
    glossaryTerms: item.glossaryTerms,
  }));

  const glossary = extractGlossary({
    title,
    texts: [sanitized.extractedText],
    pins: pins.map((p) => ({
      title: p.title,
      description: p.summary,
      glossaryTerms: [...p.glossaryTerms],
    })),
    maxLength: MAX_AUTO_PIN_GLOSSARY_HINT_CHARS,
  });

  return {
    pins,
    glossaryTerms: glossary.terms,
    glossaryHint: glossary.hint,
    extractedText: sanitized.extractedText,
    pagesScanned: 1,
    strategy: "auto_svg",
  };
}

// ---------------------------------------------------------------------------
// 3. Raster Canvas 160x90 Sobel Edge & Contrast Saliency Extractor (< 25ms)
// ---------------------------------------------------------------------------

const RASTER_GRID_W = 160;
const RASTER_GRID_H = 90;
const SALIENCY_COLS = 8;
const SALIENCY_ROWS = 6;
const MAX_RASTER_PINS = 5;

function describeFocalRegion(x: number, y: number, usedLabels: Set<string>): string {
  const row = y < 0.36 ? "Upper" : y > 0.64 ? "Lower" : "Mid";
  const col = x < 0.36 ? "Left" : x > 0.64 ? "Right" : "Center";

  let base =
    row === "Mid" && col === "Center"
      ? "Central Diagram Structure"
      : `${row}-${col} Focal Region`;

  if (!usedLabels.has(base)) {
    usedLabels.add(base);
    return base;
  }

  let suffix = 2;
  while (usedLabels.has(`${base} ${suffix}`)) {
    suffix += 1;
  }
  const unique = `${base} ${suffix}`;
  usedLabels.add(unique);
  return unique;
}

export function extractAutoPinsFromRaster(
  imageData: RasterImageDataLike,
  title: string = "Uploaded Image",
): AutoPinExtractionResult {
  const srcW = Math.max(1, Math.floor(imageData.width));
  const srcH = Math.max(1, Math.floor(imageData.height));
  const rgba = imageData.data;

  // Downsample RGBA to 160x90 integer luminance [0..255] + histogram for fast exact median
  const luma = new Uint8Array(RASTER_GRID_W * RASTER_GRID_H);
  const hist = new Uint32Array(256);
  const sxOffset = new Int32Array(RASTER_GRID_W);
  const cellColLut = new Uint8Array(RASTER_GRID_W);
  const cellW = RASTER_GRID_W / SALIENCY_COLS;
  const cellH = RASTER_GRID_H / SALIENCY_ROWS;
  for (let gx = 0; gx < RASTER_GRID_W; gx += 1) {
    sxOffset[gx] = Math.min(srcW - 1, ((gx + 0.5) * srcW / RASTER_GRID_W) | 0) * 4;
    cellColLut[gx] = Math.min(SALIENCY_COLS - 1, (gx / cellW) | 0);
  }
  const rgbaLen = rgba.length;
  const fullStrideSafe = srcW * srcH * 4 <= rgbaLen;

  for (let gy = 0; gy < RASTER_GRID_H; gy += 1) {
    const sy = Math.min(srcH - 1, ((gy + 0.5) * srcH / RASTER_GRID_H) | 0);
    const rowBase = sy * srcW * 4;
    const dstRow = gy * RASTER_GRID_W;
    if (fullStrideSafe) {
      for (let gx = 0; gx < RASTER_GRID_W; gx += 1) {
        const idx = rowBase + sxOffset[gx]!;
        const aByte = rgba[idx + 3]!;
        let lumByte = (77 * rgba[idx]! + 150 * rgba[idx + 1]! + 29 * rgba[idx + 2]!) >> 8;
        if (aByte !== 255) lumByte = (lumByte * aByte) >> 8;
        luma[dstRow + gx] = lumByte;
        hist[lumByte]! += 1;
      }
    } else {
      for (let gx = 0; gx < RASTER_GRID_W; gx += 1) {
        const idx = rowBase + sxOffset[gx]!;
        const r = idx < rgbaLen ? rgba[idx]! : 0;
        const g = idx + 1 < rgbaLen ? rgba[idx + 1]! : 0;
        const b = idx + 2 < rgbaLen ? rgba[idx + 2]! : 0;
        const aByte = idx + 3 < rgbaLen ? rgba[idx + 3]! : 255;
        let lumByte = (77 * r + 150 * g + 29 * b) >> 8;
        if (aByte !== 255) lumByte = (lumByte * aByte) >> 8;
        luma[dstRow + gx] = lumByte;
        hist[lumByte]! += 1;
      }
    }
  }

  // Exact median background luminance [0..255]
  const halfPixels = (RASTER_GRID_W * RASTER_GRID_H) >> 1;
  let accum = 0;
  let medianBin = 128;
  for (let b = 0; b < 256; b += 1) {
    accum += hist[b]!;
    if (accum >= halfPixels) {
      medianBin = b;
      break;
    }
  }

  // Fused 3x3 integer Sobel edge magnitude + contrast delta + 8x6 cell energy accumulation
  const pixelSal = new Float32Array(RASTER_GRID_W * RASTER_GRID_H);
  const cellEnergy = new Float32Array(SALIENCY_COLS * SALIENCY_ROWS);
  const marginX = Math.ceil(RASTER_GRID_W * 0.04); // 4% outer margin
  const marginY = Math.ceil(RASTER_GRID_H * 0.04);
  const pillMaskXLimit = Math.floor(0.22 * RASTER_GRID_W - 0.5);
  const inv255 = 1 / 255;

  for (let y = marginY; y < RASTER_GRID_H - marginY; y += 1) {
    const rowAbove = (y - 1) * RASTER_GRID_W;
    const rowCur = y * RASTER_GRID_W;
    const rowBelow = (y + 1) * RASTER_GRID_W;
    const inBottomMaskRow = (y + 0.5) / RASTER_GRID_H > 0.82;
    const startX = inBottomMaskRow ? Math.max(marginX, pillMaskXLimit + 1) : marginX;
    const cellRowBase = Math.min(SALIENCY_ROWS - 1, (y / cellH) | 0) * SALIENCY_COLS;

    for (let x = startX; x < RASTER_GRID_W - marginX; x += 1) {
      const tl = luma[rowAbove + x - 1]!;
      const tc = luma[rowAbove + x]!;
      const tr = luma[rowAbove + x + 1]!;
      const ml = luma[rowCur + x - 1]!;
      const mc = luma[rowCur + x]!;
      const mr = luma[rowCur + x + 1]!;
      const bl = luma[rowBelow + x - 1]!;
      const bc = luma[rowBelow + x]!;
      const br = luma[rowBelow + x + 1]!;

      const gx = -tl + tr - (ml << 1) + (mr << 1) - bl + br;
      const gy = -tl - (tc << 1) - tr + bl + (bc << 1) + br;
      const rawEdge = (gx < 0 ? -gx : gx) + (gy < 0 ? -gy : gy);
      const rawContrast = mc > medianBin ? mc - medianBin : medianBin - mc;
      const edge = rawEdge > 5 ? rawEdge * inv255 : 0;
      const contrast = rawContrast > 4 ? rawContrast * inv255 : 0;
      const sal = edge * 0.65 + contrast * 0.35;
      if (sal > 0) {
        pixelSal[rowCur + x] = sal;
        cellEnergy[cellRowBase + cellColLut[x]!]! += sal;
      }
    }
  }

  // Apply 3x3 box smoothing on the 8x6 energy grid
  const smoothed = new Float32Array(SALIENCY_COLS * SALIENCY_ROWS);
  let maxSmoothed = 0;
  for (let r = 0; r < SALIENCY_ROWS; r += 1) {
    for (let c = 0; c < SALIENCY_COLS; c += 1) {
      let sum = 0;
      let cnt = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        const nr = r + dr;
        if (nr < 0 || nr >= SALIENCY_ROWS) continue;
        for (let dc = -1; dc <= 1; dc += 1) {
          const nc = c + dc;
          if (nc < 0 || nc >= SALIENCY_COLS) continue;
          // Center cell gets 2x weight to keep peak localization sharp
          const w = dr === 0 && dc === 0 ? 2 : 1;
          sum += (cellEnergy[nr * SALIENCY_COLS + nc] ?? 0) * w;
          cnt += w;
        }
      }
      const val = cnt > 0 ? sum / cnt : 0;
      smoothed[r * SALIENCY_COLS + c] = val;
      if (val > maxSmoothed) maxSmoothed = val;
    }
  }

  if (maxSmoothed <= 1e-3) {
    const glossary = extractGlossary({
      title,
      maxLength: MAX_AUTO_PIN_GLOSSARY_HINT_CHARS,
    });
    return {
      pins: [],
      glossaryTerms: glossary.terms,
      glossaryHint: glossary.hint,
      extractedText: "",
      pagesScanned: 1,
      strategy: "auto_raster",
    };
  }

  // Collect cell candidates sorted by raw/smoothed salience (preferring true local maxima)
  interface CellCandidate {
    readonly r: number;
    readonly c: number;
    readonly energy: number;
    readonly isLocalMax: boolean;
  }

  const cellCands: CellCandidate[] = [];
  for (let r = 0; r < SALIENCY_ROWS; r += 1) {
    for (let c = 0; c < SALIENCY_COLS; c += 1) {
      const idx = r * SALIENCY_COLS + c;
      const rawE = cellEnergy[idx] ?? 0;
      const smE = smoothed[idx] ?? 0;
      if (rawE <= 1e-3) continue;

      const cellCx = (c + 0.5) / SALIENCY_COLS;
      const cellCy = (r + 0.5) / SALIENCY_ROWS;
      if (cellCx < 0.22 && cellCy > 0.82) continue;

      let isLocalMax = true;
      for (let dr = -1; dr <= 1 && isLocalMax; dr += 1) {
        const nr = r + dr;
        if (nr < 0 || nr >= SALIENCY_ROWS) continue;
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nc = c + dc;
          if (nc < 0 || nc >= SALIENCY_COLS) continue;
          if ((cellEnergy[nr * SALIENCY_COLS + nc] ?? 0) > rawE) {
            isLocalMax = false;
            break;
          }
        }
      }

      cellCands.push({
        r,
        c,
        energy: smE * 0.4 + rawE * 0.6,
        isLocalMax,
      });
    }
  }

  cellCands.sort(
    (a, b) =>
      Number(b.isLocalMax) - Number(a.isLocalMax) ||
      b.energy - a.energy ||
      a.r - b.r ||
      a.c - b.c,
  );

  // Refine each candidate to intensity-weighted pixel centroid & apply NMS (>= 0.20)
  const selectedSpots: Array<{
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly confidence: number;
  }> = [];

  const peakEnergy = cellCands[0]?.energy ?? 1;

  for (const cand of cellCands) {
    if (selectedSpots.length >= MAX_RASTER_PINS) break;
    if (selectedSpots.length >= 3 && cand.energy < peakEnergy * 0.22) break;

    const x0 = Math.max(marginX, Math.floor((cand.c - 0.5) * cellW));
    const x1 = Math.min(RASTER_GRID_W - marginX - 1, Math.ceil((cand.c + 1.5) * cellW));
    const y0 = Math.max(marginY, Math.floor((cand.r - 0.5) * cellH));
    const y1 = Math.min(RASTER_GRID_H - marginY - 1, Math.ceil((cand.r + 1.5) * cellH));

    let wSum = 0;
    let xSum = 0;
    let ySum = 0;
    for (let py = y0; py <= y1; py += 1) {
      const rowOff = py * RASTER_GRID_W;
      for (let px = x0; px <= x1; px += 1) {
        const w = pixelSal[rowOff + px] ?? 0;
        if (w <= 0) continue;
        wSum += w;
        xSum += w * ((px + 0.5) / RASTER_GRID_W);
        ySum += w * ((py + 0.5) / RASTER_GRID_H);
      }
    }

    if (wSum <= 1e-4) continue;
    const rawCx = xSum / wSum;
    const rawCy = ySum / wSum;

    // Spatial spread -> adaptive radius [0.10, 0.20]
    let varSum = 0;
    for (let py = y0; py <= y1; py += 1) {
      const rowOff = py * RASTER_GRID_W;
      const dy = (py + 0.5) / RASTER_GRID_H - rawCy;
      for (let px = x0; px <= x1; px += 1) {
        const w = pixelSal[rowOff + px] ?? 0;
        if (w <= 0) continue;
        const dx = (px + 0.5) / RASTER_GRID_W - rawCx;
        varSum += w * (dx * dx + dy * dy);
      }
    }
    const spread = Math.sqrt(varSum / wSum);
    const radius = round3(clamp(spread * 1.45, 0.10, 0.20));
    const clampedPt = clampPinPoint(rawCx, rawCy, 0.22, 0.82);

    const tooClose = selectedSpots.some(
      (kept) => Math.hypot(clampedPt.x - kept.x, clampedPt.y - kept.y) < MIN_PIN_SEPARATION_RASTER,
    );
    if (tooClose) continue;

    selectedSpots.push({
      x: clampedPt.x,
      y: clampedPt.y,
      radius,
      confidence: round3(clamp(cand.energy / Math.max(peakEnergy, 1e-4), 0.35, 0.98)),
    });
  }

  selectedSpots.sort((a, b) => {
    const rowDiff = Math.floor(a.y / 0.22) - Math.floor(b.y / 0.22);
    if (rowDiff !== 0) return rowDiff;
    return a.x - b.x;
  });

  const cleanTitle = formatPinTitle(title, "uploaded visual");
  const usedLabels = new Set<string>();
  const glossary = extractGlossary({
    title: cleanTitle,
    maxLength: MAX_AUTO_PIN_GLOSSARY_HINT_CHARS,
  });

  const pins: AutoPinnedSpot[] = selectedSpots.map((spot, idx) => {
    const regionLabel = describeFocalRegion(spot.x, spot.y, usedLabels);
    const summary = `High-contrast visual focal area detected in the ${regionLabel.toLowerCase()} of ${cleanTitle}. Edit this pin to add your domain-specific explanation.`;
    const signingScript = synthesizeAslReadyScript(
      regionLabel,
      `Look at the ${regionLabel.toLowerCase()} of ${cleanTitle}, where high-contrast visual structure appears.`,
      glossary.terms,
    );

    return {
      id: `auto-raster-${idx + 1}`,
      index: idx + 1,
      x: spot.x,
      y: spot.y,
      radius: spot.radius,
      pageNumber: 1,
      origin: "auto_raster",
      confidence: spot.confidence,
      title: regionLabel,
      summary,
      signingScript,
      metricsLabel: "Visual saliency",
      glossaryTerms: glossary.terms.slice(0, 4),
    };
  });

  return {
    pins,
    glossaryTerms: glossary.terms,
    glossaryHint: glossary.hint,
    extractedText: "",
    pagesScanned: 1,
    strategy: "auto_raster",
  };
}

export function extractAutoPinsFromCanvas(
  canvas: RasterCanvasLike | HTMLCanvasElement,
  title: string = "Uploaded Image",
): AutoPinExtractionResult {
  const srcW = Math.max(1, Math.floor(canvas.width || RASTER_GRID_W));
  const srcH = Math.max(1, Math.floor(canvas.height || RASTER_GRID_H));

  // In browser environments, downsample via a lightweight 160x90 offscreen canvas first
  if (typeof document !== "undefined" && (srcW > RASTER_GRID_W || srcH > RASTER_GRID_H)) {
    try {
      const offscreen = document.createElement("canvas");
      offscreen.width = RASTER_GRID_W;
      offscreen.height = RASTER_GRID_H;
      const octx = offscreen.getContext("2d", { willReadFrequently: true });
      if (octx && typeof octx.drawImage === "function" && typeof octx.getImageData === "function") {
        octx.drawImage(canvas as CanvasImageSource, 0, 0, RASTER_GRID_W, RASTER_GRID_H);
        const img = octx.getImageData(0, 0, RASTER_GRID_W, RASTER_GRID_H);
        return extractAutoPinsFromRaster(
          { width: img.width, height: img.height, data: img.data },
          title,
        );
      }
    } catch {
      // Fall through to direct context read (e.g. unit-test mock canvas)
    }
  }

  const ctx = canvas.getContext("2d") as {
    getImageData?: (sx: number, sy: number, sw: number, sh: number) => RasterImageDataLike;
  } | null;

  if (!ctx || typeof ctx.getImageData !== "function") {
    const glossary = extractGlossary({
      title,
      maxLength: MAX_AUTO_PIN_GLOSSARY_HINT_CHARS,
    });
    return {
      pins: [],
      glossaryTerms: glossary.terms,
      glossaryHint: glossary.hint,
      extractedText: "",
      pagesScanned: 1,
      strategy: "auto_raster",
    };
  }

  const img = ctx.getImageData(0, 0, srcW, srcH);
  return extractAutoPinsFromRaster(img, title);
}
