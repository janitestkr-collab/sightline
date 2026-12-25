import { LANGUAGE_TAG_REGEX } from "@sightline/shared/constants";
import { evaluateSafetyGuardrail } from "@sightline/shared/safety-guardrail";
import type { ExhibitAsset, SpatialPin } from "../state/types";
import { sanitizeSvgMarkup } from "./artifact-loader";

export const DECK_STORE_DB_NAME = "sightline-studio-v2";
export const DECK_STORE_DB_VERSION = 1;
export const LEGACY_CUSTOM_EXHIBITS_KEY = "sightline.customExhibits.v1";
export const EDIT_TOKEN_HEADER_NAME = "X-Sightline-Edit-Token" as const;
const EDIT_TOKEN_META_PREFIX = "editToken:";

export const MAX_DECK_PAYLOAD_BYTES = 262_144;
export const CLIENT_TARGET_PAYLOAD_BYTES = 245_760;
export const MAX_THREAD_PAYLOAD_BYTES = 8_192;
export const MAX_DECK_FILE_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_PINS_PER_DECK = 40;
export const MAX_GLOSSARY_TERMS = 60;
export const MAX_THREADS_PER_DECK = 200;

export const DECK_ID_REGEX = /^deck_[a-z0-9]{10,24}$/;
export const THREAD_ID_REGEX = /^thr_[a-z0-9]{10,24}$/;
export const BUILTIN_PLATE_PATH_REGEX =
  /^\/exhibits\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp|svg)$/i;
export const SAFE_DATA_IMAGE_PREFIX_REGEX =
  /^data:image\/(?:png|jpeg|webp|svg\+xml);(?:base64|charset=utf-8),/i;

const EMBEDDED_BYOK_KEY_REGEX = /\bs8k_(?:sk|pk)_[A-Za-z0-9_-]{8,}\b/;

export type PinOrigin = "builtin" | "manual" | "auto_pdf" | "auto_svg" | "auto_raster";
export type ThreadAuthorRole = "deaf_signer" | "hearing_partner" | "curator";
export type ThreadSourceModality =
  | "slr_live"
  | "slr_gaze"
  | "asr_voice"
  | "typed_reply"
  | "curated";

export interface CloudDeckPinAnnotation {
  readonly id: string;
  readonly createdAt: string;
  readonly glanceText: string;
  readonly gazeText?: string;
  readonly activeText: string;
  readonly status:
    | "glance"
    | "refining"
    | "gaze_ready"
    | "gaze_accepted"
    | "gaze_reverted";
}

export interface CloudDeckPin {
  readonly id: string;
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly pageNumber: number;
  readonly origin: PinOrigin;
  readonly confidence?: number;
  readonly title: string;
  readonly summary: string;
  readonly signingScript: string;
  readonly metricsLabel?: string;
  readonly glossaryTerms: readonly string[];
  readonly manualAvatarAnchor?: { readonly x: number; readonly y: number } | null;
  readonly annotations: readonly CloudDeckPinAnnotation[];
}

export interface CloudDeckAttribution {
  readonly author: string;
  readonly license: string;
  readonly date: string;
  readonly sourceUrl?: string;
}

export interface CloudDeckPayload {
  readonly schemaVersion: 2;
  readonly slug: string;
  readonly shortLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly sourceKind: "builtin" | "custom";
  readonly plateImage: string;
  readonly plateAlt: string;
  readonly aspectWidth: number;
  readonly aspectHeight: number;
  readonly pageCount: number;
  readonly currentPage: number;
  readonly extractedText?: string;
  readonly attribution: CloudDeckAttribution;
  readonly glossary: readonly string[];
  readonly pins: readonly CloudDeckPin[];
}

export interface PinThreadMessage {
  readonly threadId: string;
  readonly deckId: string;
  readonly pinId: string;
  readonly authorRole: ThreadAuthorRole;
  readonly authorLabel: string;
  readonly language: string;
  readonly bodyText: string;
  readonly aslGlossHint?: string | null;
  readonly sourceModality: ThreadSourceModality;
  readonly slgSigned: boolean;
  readonly createdAtMs: number;
}

export interface InitialThreadSeed {
  readonly pinId: string;
  readonly authorRole: ThreadAuthorRole;
  readonly authorLabel: string;
  readonly language: string;
  readonly bodyText: string;
  readonly aslGlossHint?: string | null;
  readonly sourceModality: ThreadSourceModality;
  readonly slgSigned: boolean;
}

export interface CreateDeckRequest {
  readonly deckId?: string;
  readonly editToken?: string;
  readonly deck: CloudDeckPayload;
  readonly initialThreads?: readonly InitialThreadSeed[];
}

export interface CreateDeckResponse {
  readonly deckId: string;
  readonly sharePath: string;
  readonly editToken?: string;
  readonly payloadBytes: number;
  readonly threadCount: number;
  readonly forked: boolean;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface GetDeckResponse {
  readonly deckId: string;
  readonly deck: CloudDeckPayload;
  readonly threads: readonly PinThreadMessage[];
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export type CreatePinThreadRequest = InitialThreadSeed;

export interface CreatePinThreadResponse {
  readonly thread: PinThreadMessage;
  readonly deckThreadCount: number;
}

export interface SightlineDeckFileThread extends InitialThreadSeed {
  readonly threadId?: string;
  readonly createdAtMs?: number;
}

export interface SightlineDeckFile {
  readonly format: "sightline-deck";
  readonly schemaVersion: 2;
  readonly exportedAtIso: string;
  readonly deck: CloudDeckPayload;
  readonly threads: readonly SightlineDeckFileThread[];
}

export interface StoredCustomExhibitRecord {
  readonly id: string;
  readonly exhibit: ExhibitAsset;
  readonly pdfBuffer?: ArrayBuffer;
  readonly cloudDeckId?: string;
  readonly editToken?: string;
  readonly updatedAtMs: number;
}

export interface StoredExhibitPatchRecord {
  readonly exhibitId: string;
  readonly pins: readonly SpatialPin[];
  readonly glossary: readonly string[];
  readonly threads?: readonly PinThreadMessage[];
  readonly cloudDeckId?: string;
  readonly editToken?: string;
  readonly updatedAtMs: number;
}

export interface CompactedCloudDeckResult {
  readonly deck: CloudDeckPayload;
  readonly initialThreads: readonly InitialThreadSeed[];
  readonly payloadBytes: number;
  readonly compacted: boolean;
  readonly usedSchematicFallback: boolean;
}

export interface CompactDeckOptions {
  readonly maxBytes?: number;
  readonly reencodeImage?: (
    dataUrl: string,
    maxWidth: number,
    quality: number,
  ) => Promise<string | null>;
}

export type DeckStoreErrorCode =
  | "invalid_parameter"
  | "prohibited_domain"
  | "secret_detected"
  | "unsafe_svg_payload"
  | "deck_not_found"
  | "pin_not_found"
  | "thread_limit_reached"
  | "deck_payload_too_large"
  | "payload_too_large"
  | "invalid_content_type"
  | "rate_limited"
  | "network_error";

export class DeckStoreError extends Error {
  public readonly code: DeckStoreErrorCode | string;
  public readonly status: number;
  public readonly policyClause?: string;

  constructor(
    code: DeckStoreErrorCode | string,
    message: string,
    status = 400,
    policyClause?: string,
  ) {
    super(message);
    this.name = "DeckStoreError";
    this.code = code;
    this.status = status;
    this.policyClause = policyClause;
  }
}

export type ParseDeckFileResult =
  | {
      readonly ok: true;
      readonly file: SightlineDeckFile;
      readonly exhibit: ExhibitAsset;
      readonly threads: readonly PinThreadMessage[];
    }
  | {
      readonly ok: false;
      readonly code:
        | "file_too_large"
        | "invalid_json"
        | "invalid_schema"
        | "unsafe_svg_payload"
        | "secret_detected"
        | "prohibited_domain";
      readonly message: string;
      readonly policyClause?: string;
    };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CreateDeckStoreOptions {
  readonly dbName?: string;
  readonly indexedDB?: IDBFactory | null;
  readonly localStorage?: StorageLike | null;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function decodeBase64ToUtf8(base64: string): string {
  const cleaned = base64.replace(/\s+/g, "");
  if (typeof atob === "function") {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return textDecoder.decode(bytes);
  }
  throw new Error("Base64 decoding is unavailable in this runtime.");
}

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

export function sanitizeDeckText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
}

function sanitizeEditToken(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[\r\n\x00-\x1F\x7F]/g, "").trim();
  if (!cleaned || cleaned.length > 256) return undefined;
  if (EMBEDDED_BYOK_KEY_REGEX.test(cleaned)) return undefined;
  return cleaned;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function toSafeSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned || "sightline-deck";
}

function toSafePinId(input: string, fallbackIndex: number): string {
  const cleaned = input.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 80);
  return cleaned || `pin-${fallbackIndex}`;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizePlateImageUri(
  rawPlateImage: string,
): { readonly ok: true; readonly plateImage: string } | { readonly ok: false; readonly reason: string } {
  const trimmed = rawPlateImage.trim();
  if (!trimmed) {
    return { ok: false, reason: "plateImage is empty." };
  }
  if (BUILTIN_PLATE_PATH_REGEX.test(trimmed)) {
    return { ok: true, plateImage: trimmed };
  }
  if (!SAFE_DATA_IMAGE_PREFIX_REGEX.test(trimmed)) {
    return {
      ok: false,
      reason: "plateImage must be a built-in /exhibits/* path or a safe PNG/JPEG/WEBP/SVG data URI.",
    };
  }

  if (/^data:image\/svg\+xml;/i.test(trimmed)) {
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx < 0) {
      return { ok: false, reason: "Malformed SVG data URI." };
    }
    const header = trimmed.slice(0, commaIdx).toLowerCase();
    const payload = trimmed.slice(commaIdx + 1);
    let rawSvg = "";
    try {
      if (header.includes(";base64")) {
        rawSvg = decodeBase64ToUtf8(payload);
      } else {
        rawSvg = decodeURIComponent(payload);
      }
    } catch {
      return { ok: false, reason: "Unable to decode SVG data URI payload." };
    }

    const sanitized = sanitizeSvgMarkup(rawSvg).sanitizedSvg;
    if (!/^<svg\b/i.test(sanitized)) {
      return { ok: false, reason: "Sanitized SVG payload did not contain a valid <svg> root." };
    }
    const withXmlns = !/\bxmlns\s*=/i.test(sanitized)
      ? sanitized.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
      : sanitized;
    return {
      ok: true,
      plateImage: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withXmlns)}`,
    };
  }

  return { ok: true, plateImage: trimmed };
}

function collectDeckTextForModeration(
  deck: CloudDeckPayload,
  threads: readonly Pick<InitialThreadSeed, "authorLabel" | "bodyText" | "aslGlossHint">[] = [],
): string[] {
  const parts: string[] = [
    deck.title,
    deck.subtitle,
    deck.plateAlt,
    deck.extractedText ?? "",
    ...deck.glossary,
  ];
  for (const pin of deck.pins) {
    parts.push(pin.title, pin.summary, pin.signingScript, ...pin.glossaryTerms);
    for (const ann of pin.annotations) {
      parts.push(ann.glanceText, ann.gazeText ?? "", ann.activeText);
    }
  }
  for (const thread of threads) {
    parts.push(thread.authorLabel, thread.bodyText, thread.aslGlossHint ?? "");
  }
  return parts.filter((p) => p.trim().length > 0);
}

function hasEmbeddedSecret(texts: readonly string[]): boolean {
  return texts.some((t) => EMBEDDED_BYOK_KEY_REGEX.test(t));
}

function buildSchematicSvgDataUrl(deck: CloudDeckPayload): string {
  const safeTitle = escapeXml(deck.title.slice(0, 64));
  const pinCircles = deck.pins
    .slice(0, 12)
    .map((pin) => {
      const cx = Math.round(clamp(pin.x, 0.08, 0.92) * 800);
      const cy = Math.round(clamp(pin.y, 0.12, 0.88) * 450);
      return `<circle cx="${cx}" cy="${cy}" r="18" fill="none" stroke="#74b3ff" stroke-width="2" /><text x="${cx}" y="${cy + 5}" text-anchor="middle" fill="#eef2f9" font-family="system-ui, sans-serif" font-size="13">${pin.index}</text>`;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" role="img" aria-label="${safeTitle}"><rect width="800" height="450" fill="#101520" /><rect x="24" y="24" width="752" height="402" rx="8" fill="none" stroke="#293347" stroke-width="2" /><text x="42" y="58" fill="#eef2f9" font-family="system-ui, sans-serif" font-size="20" font-weight="600">${safeTitle}</text>${pinCircles}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ---------------------------------------------------------------------------
// Converters: ExhibitAsset <-> CloudDeckPayload
// ---------------------------------------------------------------------------

export function exhibitToCloudDeckPayload(exhibit: ExhibitAsset): CloudDeckPayload {
  const safePins: CloudDeckPin[] = exhibit.pins
    .slice(0, MAX_PINS_PER_DECK)
    .map((pin, idx) => {
      const extPin = pin as SpatialPin & {
        readonly pageNumber?: number;
        readonly origin?: PinOrigin;
        readonly confidence?: number;
      };
      const title = sanitizeDeckText(pin.title).slice(0, 90) || `Pin ${idx + 1}`;
      const summary = sanitizeDeckText(pin.summary).slice(0, 600);
      const signingScript =
        sanitizeDeckText(pin.signingScript).slice(0, 600) || summary || title;

      return {
        id: toSafePinId(pin.id, idx + 1),
        index: idx + 1,
        x: clamp(pin.x, 0.06, 0.94),
        y: clamp(pin.y, 0.06, 0.94),
        radius: clamp(pin.radius || 0.13, 0.08, 0.24),
        pageNumber: clamp(Math.floor(extPin.pageNumber ?? 1), 1, 200),
        origin: extPin.origin ?? (exhibit.sourceKind === "builtin" ? "builtin" : "manual"),
        ...(typeof extPin.confidence === "number"
          ? { confidence: clamp(extPin.confidence, 0, 1) }
          : {}),
        title,
        summary,
        signingScript,
        ...(pin.metricsLabel
          ? { metricsLabel: sanitizeDeckText(pin.metricsLabel).slice(0, 80) }
          : {}),
        glossaryTerms: pin.glossaryTerms
          .map((t) => sanitizeDeckText(t).slice(0, 64))
          .filter(Boolean)
          .slice(0, 16),
        ...(pin.manualAvatarAnchor !== undefined
          ? {
              manualAvatarAnchor: pin.manualAvatarAnchor
                ? {
                    x: clamp(pin.manualAvatarAnchor.x, 0, 1),
                    y: clamp(pin.manualAvatarAnchor.y, 0, 1),
                  }
                : null,
            }
          : {}),
        annotations: pin.annotations.slice(0, 10).map((ann) => ({
          id: sanitizeDeckText(ann.id).slice(0, 80) || `ann_${idx + 1}`,
          createdAt: sanitizeDeckText(ann.createdAt).slice(0, 64) || new Date().toISOString(),
          glanceText: sanitizeDeckText(ann.glanceText).slice(0, 1200),
          ...(ann.gazeText ? { gazeText: sanitizeDeckText(ann.gazeText).slice(0, 1200) } : {}),
          activeText:
            sanitizeDeckText(ann.activeText).slice(0, 1200) ||
            sanitizeDeckText(ann.glanceText).slice(0, 1200) ||
            title,
          status: ann.status,
        })),
      };
    });

  const plateCheck = sanitizePlateImageUri(exhibit.plateImage);
  const title = sanitizeDeckText(exhibit.title).slice(0, 140) || "Untitled Deck";

  const baseDeck: CloudDeckPayload = {
    schemaVersion: 2,
    slug: toSafeSlug(exhibit.id || title),
    shortLabel: sanitizeDeckText(exhibit.shortLabel).slice(0, 32) || title.slice(0, 24),
    title,
    subtitle: sanitizeDeckText(exhibit.subtitle).slice(0, 300),
    sourceKind: exhibit.sourceKind === "builtin" ? "builtin" : "custom",
    plateImage: plateCheck.ok ? plateCheck.plateImage : "",
    plateAlt: sanitizeDeckText(exhibit.plateAlt).slice(0, 300) || title,
    aspectWidth: clamp(Math.round(exhibit.aspectWidth || 1600), 100, 4096),
    aspectHeight: clamp(Math.round(exhibit.aspectHeight || 900), 100, 4096),
    pageCount: clamp(Math.floor(exhibit.pageCount ?? 1), 1, 200),
    currentPage: clamp(Math.floor(exhibit.currentPage ?? 1), 1, 200),
    ...(exhibit.extractedText
      ? { extractedText: sanitizeDeckText(exhibit.extractedText).slice(0, 12_000) }
      : {}),
    attribution: {
      author: sanitizeDeckText(exhibit.attribution.author).slice(0, 120) || "Sightline User",
      license: sanitizeDeckText(exhibit.attribution.license).slice(0, 120) || "User Uploaded",
      date: sanitizeDeckText(exhibit.attribution.date).slice(0, 32) || new Date().toISOString().slice(0, 10),
      ...(isSafeHttpUrl(exhibit.attribution.sourceUrl)
        ? { sourceUrl: exhibit.attribution.sourceUrl }
        : {}),
    },
    glossary: exhibit.glossary
      .map((t) => sanitizeDeckText(t).slice(0, 64))
      .filter(Boolean)
      .slice(0, MAX_GLOSSARY_TERMS),
    pins: safePins,
  };

  if (!plateCheck.ok) {
    return {
      ...baseDeck,
      plateImage: buildSchematicSvgDataUrl(baseDeck),
    };
  }
  return baseDeck;
}

export function cloudDeckPayloadToExhibit(
  deck: CloudDeckPayload,
  deckId?: string,
): ExhibitAsset {
  return {
    id: deckId ?? deck.slug,
    shortLabel: deck.shortLabel,
    title: deck.title,
    subtitle: deck.subtitle,
    sourceKind: "custom",
    plateImage: deck.plateImage,
    plateAlt: deck.plateAlt,
    aspectWidth: deck.aspectWidth,
    aspectHeight: deck.aspectHeight,
    pageCount: deck.pageCount,
    currentPage: deck.currentPage,
    extractedText: deck.extractedText,
    attribution: {
      author: deck.attribution.author,
      license: deck.attribution.license,
      date: deck.attribution.date,
      ...(deck.attribution.sourceUrl ? { sourceUrl: deck.attribution.sourceUrl } : {}),
    },
    glossary: [...deck.glossary],
    pins: deck.pins.map((pin) => ({
      id: pin.id,
      index: pin.index,
      x: pin.x,
      y: pin.y,
      radius: pin.radius,
      title: pin.title,
      summary: pin.summary,
      signingScript: pin.signingScript,
      metricsLabel: pin.metricsLabel,
      glossaryTerms: [...pin.glossaryTerms],
      manualAvatarAnchor: pin.manualAvatarAnchor ?? null,
      annotations: pin.annotations.map((ann) => ({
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

// ---------------------------------------------------------------------------
// Cloud Compaction (<= 240 KiB Target)
// ---------------------------------------------------------------------------

async function defaultBrowserReencodeImage(
  dataUrl: string,
  maxWidth: number,
  quality: number,
): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return null;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = dataUrl;
    });
    const natW = Math.max(1, img.naturalWidth || img.width);
    const natH = Math.max(1, img.naturalHeight || img.height);
    const scale = natW > maxWidth ? maxWidth / natW : 1;
    const dstW = Math.max(1, Math.round(natW * scale));
    const dstH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const webp = canvas.toDataURL("image/webp", quality);
    if (webp.startsWith("data:image/webp;")) {
      return webp;
    }
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  }
}

const COMPACTION_LADDER: readonly { readonly maxWidth: number; readonly quality: number }[] = [
  { maxWidth: 1280, quality: 0.78 },
  { maxWidth: 960, quality: 0.62 },
  { maxWidth: 720, quality: 0.48 },
];

export async function compactDeckForCloud(
  exhibit: ExhibitAsset,
  threads: readonly InitialThreadSeed[] = [],
  options: CompactDeckOptions = {},
): Promise<CompactedCloudDeckResult> {
  const maxBytes = clamp(
    options.maxBytes ?? CLIENT_TARGET_PAYLOAD_BYTES,
    4096,
    MAX_DECK_PAYLOAD_BYTES,
  );
  const reencode = options.reencodeImage ?? defaultBrowserReencodeImage;

  let deck = exhibitToCloudDeckPayload(exhibit);
  let initialThreads: InitialThreadSeed[] = threads.slice(0, 50).map((t) => ({ ...t }));
  let compacted = false;
  let usedSchematicFallback = false;

  const measureBytes = (): number =>
    utf8ByteLength(
      JSON.stringify({
        deck,
        ...(initialThreads.length > 0 ? { initialThreads } : {}),
      }),
    );

  let payloadBytes = measureBytes();

  // Keep built-in /exhibits/* paths verbatim; only re-encode oversized raster data URIs
  const isRasterDataUri = /^data:image\/(?:png|jpeg|webp);/i.test(deck.plateImage);
  if (payloadBytes > maxBytes && isRasterDataUri) {
    for (const step of COMPACTION_LADDER) {
      const nextUri = await reencode(deck.plateImage, step.maxWidth, step.quality);
      if (nextUri && SAFE_DATA_IMAGE_PREFIX_REGEX.test(nextUri)) {
        deck = { ...deck, plateImage: nextUri };
        compacted = true;
        payloadBytes = measureBytes();
        if (payloadBytes <= maxBytes) {
          break;
        }
      }
    }
  }

  // Trim extractedText if still above ceiling
  if (payloadBytes > maxBytes && deck.extractedText) {
    deck = { ...deck, extractedText: deck.extractedText.slice(0, 2000) };
    compacted = true;
    payloadBytes = measureBytes();
    if (payloadBytes > maxBytes) {
      const { extractedText: _omitted, ...withoutText } = deck;
      deck = withoutText;
      payloadBytes = measureBytes();
    }
  }

  // Honest lightweight SVG schematic fallback (< 4 KB) if plateImage still keeps payload oversized
  if (payloadBytes > maxBytes && !BUILTIN_PLATE_PATH_REGEX.test(deck.plateImage)) {
    deck = { ...deck, plateImage: buildSchematicSvgDataUrl(deck) };
    compacted = true;
    usedSchematicFallback = true;
    payloadBytes = measureBytes();
  }

  // Final safety bound on thread seeds if payload still exceeds maxBytes
  while (payloadBytes > maxBytes && initialThreads.length > 0) {
    initialThreads = initialThreads.slice(0, initialThreads.length - 1);
    compacted = true;
    payloadBytes = measureBytes();
  }

  return {
    deck,
    initialThreads,
    payloadBytes,
    compacted,
    usedSchematicFallback,
  };
}

// ---------------------------------------------------------------------------
// Cloud REST Client (POST/GET /api/decks, POST /api/decks/:id/threads)
// ---------------------------------------------------------------------------

function resolveApiBase(apiBaseUrl?: string): string {
  if (typeof apiBaseUrl === "string") {
    return apiBaseUrl.replace(/\/+$/, "");
  }
  try {
    const envBase = (import.meta as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE;
    if (typeof envBase === "string" && envBase.trim().length > 0) {
      return envBase.trim().replace(/\/+$/, "");
    }
  } catch {
    // Non-Vite test runtime
  }
  return "";
}

async function parseErrorResponse(resp: Response, fallbackMessage: string): Promise<DeckStoreError> {
  try {
    const body = (await resp.json()) as {
      error?: { code?: string; message?: string };
      message?: string;
    };
    const code = body.error?.code ?? "network_error";
    const message = body.error?.message ?? body.message ?? fallbackMessage;
    return new DeckStoreError(code, message, resp.status);
  } catch {
    return new DeckStoreError("network_error", `${fallbackMessage} (HTTP ${resp.status})`, resp.status);
  }
}

export async function publishCloudDeck(params: {
  readonly apiBaseUrl?: string;
  readonly deck: CloudDeckPayload;
  readonly deckId?: string;
  readonly editToken?: string;
  readonly initialThreads?: readonly InitialThreadSeed[];
  readonly fetchFn?: typeof fetch;
}): Promise<CreateDeckResponse> {
  if (params.deckId && !DECK_ID_REGEX.test(params.deckId)) {
    throw new DeckStoreError("invalid_parameter", "Malformed cloud deckId.", 400);
  }

  const plateCheck = sanitizePlateImageUri(params.deck.plateImage);
  if (!plateCheck.ok) {
    throw new DeckStoreError("unsafe_svg_payload", plateCheck.reason, 400);
  }

  const normalizedDeck: CloudDeckPayload = {
    ...params.deck,
    plateImage: plateCheck.plateImage,
  };

  const moderationTexts = collectDeckTextForModeration(
    normalizedDeck,
    params.initialThreads ?? [],
  );
  if (hasEmbeddedSecret(moderationTexts)) {
    throw new DeckStoreError(
      "secret_detected",
      "Remove Sign-Speak API keys before publishing a shared deck.",
      400,
    );
  }

  const guardrail = evaluateSafetyGuardrail(moderationTexts);
  if (guardrail.blocked) {
    throw new DeckStoreError(
      "prohibited_domain",
      guardrail.userMessage ?? "Deck content violates Sign-Speak Terms §3.5.",
      400,
      guardrail.policyReference,
    );
  }

  const cleanEditToken = sanitizeEditToken(params.editToken);
  const bodyObj: CreateDeckRequest = {
    ...(params.deckId ? { deckId: params.deckId } : {}),
    ...(cleanEditToken ? { editToken: cleanEditToken } : {}),
    deck: normalizedDeck,
    ...(params.initialThreads && params.initialThreads.length > 0
      ? { initialThreads: params.initialThreads }
      : {}),
  };

  const serialized = JSON.stringify(bodyObj);
  if (utf8ByteLength(serialized) > MAX_DECK_PAYLOAD_BYTES) {
    throw new DeckStoreError(
      "deck_payload_too_large",
      "Deck payload exceeds the 256 KiB cloud ceiling. Run compactDeckForCloud() first.",
      413,
    );
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(cleanEditToken ? { [EDIT_TOKEN_HEADER_NAME]: cleanEditToken } : {}),
  };

  const doFetch = params.fetchFn ?? fetch;
  const base = resolveApiBase(params.apiBaseUrl);
  const resp = await doFetch(`${base}/api/decks`, {
    method: "POST",
    headers,
    body: serialized,
  });

  if (!resp.ok) {
    throw await parseErrorResponse(resp, "Unable to publish cloud deck.");
  }

  return (await resp.json()) as CreateDeckResponse;
}

export async function fetchCloudDeck(params: {
  readonly apiBaseUrl?: string;
  readonly deckId: string;
  readonly fetchFn?: typeof fetch;
}): Promise<GetDeckResponse> {
  if (!DECK_ID_REGEX.test(params.deckId)) {
    throw new DeckStoreError("invalid_parameter", "Malformed cloud deckId.", 400);
  }

  const doFetch = params.fetchFn ?? fetch;
  const base = resolveApiBase(params.apiBaseUrl);
  const resp = await doFetch(`${base}/api/decks/${encodeURIComponent(params.deckId)}`, {
    method: "GET",
  });

  if (!resp.ok) {
    throw await parseErrorResponse(resp, "Unable to fetch cloud deck.");
  }

  const data = (await resp.json()) as GetDeckResponse;
  const plateCheck = sanitizePlateImageUri(data.deck.plateImage);
  if (!plateCheck.ok) {
    throw new DeckStoreError("unsafe_svg_payload", plateCheck.reason, 400);
  }

  return {
    ...data,
    deck: {
      ...data.deck,
      plateImage: plateCheck.plateImage,
    },
  };
}

export async function postPinThread(params: {
  readonly apiBaseUrl?: string;
  readonly deckId: string;
  readonly thread: CreatePinThreadRequest;
  readonly fetchFn?: typeof fetch;
}): Promise<CreatePinThreadResponse> {
  if (!DECK_ID_REGEX.test(params.deckId)) {
    throw new DeckStoreError("invalid_parameter", "Malformed cloud deckId.", 400);
  }

  const cleanThread: CreatePinThreadRequest = {
    pinId: sanitizeDeckText(params.thread.pinId).slice(0, 80),
    authorRole: params.thread.authorRole,
    authorLabel: sanitizeDeckText(params.thread.authorLabel).slice(0, 48),
    language: LANGUAGE_TAG_REGEX.test(params.thread.language) ? params.thread.language : "en",
    bodyText: sanitizeDeckText(params.thread.bodyText).slice(0, 1200),
    ...(params.thread.aslGlossHint !== undefined
      ? {
          aslGlossHint: params.thread.aslGlossHint
            ? sanitizeDeckText(params.thread.aslGlossHint).slice(0, 400)
            : null,
        }
      : {}),
    sourceModality: params.thread.sourceModality,
    slgSigned: Boolean(params.thread.slgSigned),
  };

  if (!cleanThread.pinId || !cleanThread.authorLabel || !cleanThread.bodyText) {
    throw new DeckStoreError("invalid_parameter", "Thread requires pinId, authorLabel, and bodyText.", 400);
  }

  const texts = [
    cleanThread.authorLabel,
    cleanThread.bodyText,
    cleanThread.aslGlossHint ?? "",
  ];
  if (hasEmbeddedSecret(texts)) {
    throw new DeckStoreError(
      "secret_detected",
      "Remove Sign-Speak API keys before posting a pin thread message.",
      400,
    );
  }

  const guardrail = evaluateSafetyGuardrail(texts);
  if (guardrail.blocked) {
    throw new DeckStoreError(
      "prohibited_domain",
      guardrail.userMessage ?? "Thread message violates Sign-Speak Terms §3.5.",
      400,
      guardrail.policyReference,
    );
  }

  const serialized = JSON.stringify(cleanThread);
  if (utf8ByteLength(serialized) > MAX_THREAD_PAYLOAD_BYTES) {
    throw new DeckStoreError("payload_too_large", "Thread payload exceeds 8 KiB limit.", 413);
  }

  const doFetch = params.fetchFn ?? fetch;
  const base = resolveApiBase(params.apiBaseUrl);
  const resp = await doFetch(
    `${base}/api/decks/${encodeURIComponent(params.deckId)}/threads`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: serialized,
    },
  );

  if (!resp.ok) {
    throw await parseErrorResponse(resp, "Unable to post pin Q&A thread.");
  }

  return (await resp.json()) as CreatePinThreadResponse;
}

// ---------------------------------------------------------------------------
// .sightline.json v2 Import / Export Codec
// ---------------------------------------------------------------------------

export function serializeDeckFileV2(
  exhibit: ExhibitAsset,
  threads: readonly (PinThreadMessage | InitialThreadSeed)[] = [],
): string {
  const deck = exhibitToCloudDeckPayload(exhibit);
  const file: SightlineDeckFile = {
    format: "sightline-deck",
    schemaVersion: 2,
    exportedAtIso: new Date().toISOString(),
    deck,
    threads: threads.slice(0, MAX_THREADS_PER_DECK).map((t) => ({
      ...("threadId" in t && t.threadId ? { threadId: t.threadId } : {}),
      ...("createdAtMs" in t && t.createdAtMs ? { createdAtMs: t.createdAtMs } : {}),
      pinId: t.pinId,
      authorRole: t.authorRole,
      authorLabel: sanitizeDeckText(t.authorLabel).slice(0, 48),
      language: LANGUAGE_TAG_REGEX.test(t.language) ? t.language : "en",
      bodyText: sanitizeDeckText(t.bodyText).slice(0, 1200),
      ...(t.aslGlossHint !== undefined ? { aslGlossHint: t.aslGlossHint } : {}),
      sourceModality: t.sourceModality,
      slgSigned: Boolean(t.slgSigned),
    })),
  };
  return JSON.stringify(file, null, 2);
}

const VALID_PIN_ORIGINS = new Set<PinOrigin>([
  "builtin",
  "manual",
  "auto_pdf",
  "auto_svg",
  "auto_raster",
]);
const VALID_ROLES = new Set<ThreadAuthorRole>(["deaf_signer", "hearing_partner", "curator"]);
const VALID_MODALITIES = new Set<ThreadSourceModality>([
  "slr_live",
  "slr_gaze",
  "asr_voice",
  "typed_reply",
  "curated",
]);

export function parseAndValidateDeckFileV2(rawJson: string): ParseDeckFileResult {
  if (utf8ByteLength(rawJson) > MAX_DECK_FILE_IMPORT_BYTES) {
    return {
      ok: false,
      code: "file_too_large",
      message: "Deck file exceeds the 10 MiB import ceiling.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      code: "invalid_json",
      message: "Deck file is not valid JSON.",
    };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, code: "invalid_schema", message: "Deck file root must be an object." };
  }

  const root = parsed as Record<string, unknown>;
  if (root["format"] !== "sightline-deck" || root["schemaVersion"] !== 2) {
    return {
      ok: false,
      code: "invalid_schema",
      message: 'Deck file must specify format "sightline-deck" and schemaVersion 2.',
    };
  }

  const rawDeck = root["deck"];
  if (typeof rawDeck !== "object" || rawDeck === null) {
    return { ok: false, code: "invalid_schema", message: "Missing deck payload object." };
  }

  const d = rawDeck as Record<string, unknown>;
  if (typeof d["plateImage"] !== "string") {
    return { ok: false, code: "unsafe_svg_payload", message: "Deck plateImage is missing." };
  }

  const plateCheck = sanitizePlateImageUri(d["plateImage"]);
  if (!plateCheck.ok) {
    return {
      ok: false,
      code: "unsafe_svg_payload",
      message: plateCheck.reason,
    };
  }

  const rawPins = d["pins"];
  if (!Array.isArray(rawPins) || rawPins.length < 1 || rawPins.length > MAX_PINS_PER_DECK) {
    return {
      ok: false,
      code: "invalid_schema",
      message: `Deck must include between 1 and ${MAX_PINS_PER_DECK} spatial pins.`,
    };
  }

  const pins: CloudDeckPin[] = [];
  for (let i = 0; i < rawPins.length; i += 1) {
    const p = rawPins[i] as Record<string, unknown> | null;
    if (!p || typeof p !== "object" || typeof p["title"] !== "string") {
      return { ok: false, code: "invalid_schema", message: `Pin ${i + 1} is malformed.` };
    }
    const x = Number(p["x"]);
    const y = Number(p["y"]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { ok: false, code: "invalid_schema", message: `Pin ${i + 1} has invalid coordinates.` };
    }
    const originCandidate = typeof p["origin"] === "string" ? (p["origin"] as PinOrigin) : "manual";
    const title = sanitizeDeckText(p["title"]).slice(0, 90);
    const summary = typeof p["summary"] === "string" ? sanitizeDeckText(p["summary"]).slice(0, 600) : "";
    const signingScript =
      typeof p["signingScript"] === "string"
        ? sanitizeDeckText(p["signingScript"]).slice(0, 600)
        : summary || title;
    if (!title || !signingScript) {
      return { ok: false, code: "invalid_schema", message: `Pin ${i + 1} requires title and signingScript.` };
    }

    const rawAnchor = p["manualAvatarAnchor"] as Record<string, unknown> | null | undefined;
    const manualAvatarAnchor =
      rawAnchor &&
      typeof rawAnchor === "object" &&
      Number.isFinite(Number(rawAnchor["x"])) &&
      Number.isFinite(Number(rawAnchor["y"]))
        ? {
            x: clamp(Number(rawAnchor["x"]), 0, 1),
            y: clamp(Number(rawAnchor["y"]), 0, 1),
          }
        : null;

    pins.push({
      id: toSafePinId(typeof p["id"] === "string" ? p["id"] : `pin-${i + 1}`, i + 1),
      index: i + 1,
      x: clamp(x, 0.06, 0.94),
      y: clamp(y, 0.06, 0.94),
      radius: clamp(Number(p["radius"] ?? 0.13), 0.08, 0.24),
      pageNumber: clamp(Math.floor(Number(p["pageNumber"] ?? 1)), 1, 200),
      origin: VALID_PIN_ORIGINS.has(originCandidate) ? originCandidate : "manual",
      ...(typeof p["confidence"] === "number"
        ? { confidence: clamp(p["confidence"], 0, 1) }
        : {}),
      title,
      summary,
      signingScript,
      ...(typeof p["metricsLabel"] === "string" && p["metricsLabel"].trim()
        ? { metricsLabel: sanitizeDeckText(p["metricsLabel"]).slice(0, 80) }
        : {}),
      glossaryTerms: Array.isArray(p["glossaryTerms"])
        ? p["glossaryTerms"]
            .filter((t): t is string => typeof t === "string")
            .map((t) => sanitizeDeckText(t).slice(0, 64))
            .filter(Boolean)
            .slice(0, 16)
        : [],
      manualAvatarAnchor,
      annotations: Array.isArray(p["annotations"])
        ? p["annotations"]
            .slice(0, 10)
            .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
            .map((ann, aIdx) => ({
              id: sanitizeDeckText(String(ann["id"] ?? `ann_${aIdx + 1}`)).slice(0, 80),
              createdAt: sanitizeDeckText(String(ann["createdAt"] ?? new Date().toISOString())).slice(0, 64),
              glanceText: sanitizeDeckText(String(ann["glanceText"] ?? "")).slice(0, 1200),
              ...(typeof ann["gazeText"] === "string"
                ? { gazeText: sanitizeDeckText(ann["gazeText"]).slice(0, 1200) }
                : {}),
              activeText: sanitizeDeckText(String(ann["activeText"] ?? ann["glanceText"] ?? title)).slice(
                0,
                1200,
              ),
              status:
                ann["status"] === "refining" ||
                ann["status"] === "gaze_ready" ||
                ann["status"] === "gaze_accepted" ||
                ann["status"] === "gaze_reverted"
                  ? ann["status"]
                  : "glance",
            }))
        : [],
    });
  }

  const title = typeof d["title"] === "string" ? sanitizeDeckText(d["title"]).slice(0, 140) : "";
  if (!title) {
    return { ok: false, code: "invalid_schema", message: "Deck title is required." };
  }

  const rawAttr = (d["attribution"] as Record<string, unknown> | undefined) ?? {};
  const attrSourceUrl = typeof rawAttr["sourceUrl"] === "string" ? rawAttr["sourceUrl"] : undefined;

  const deck: CloudDeckPayload = {
    schemaVersion: 2,
    slug: toSafeSlug(typeof d["slug"] === "string" ? d["slug"] : title),
    shortLabel:
      typeof d["shortLabel"] === "string" && sanitizeDeckText(d["shortLabel"])
        ? sanitizeDeckText(d["shortLabel"]).slice(0, 32)
        : title.slice(0, 24),
    title,
    subtitle: typeof d["subtitle"] === "string" ? sanitizeDeckText(d["subtitle"]).slice(0, 300) : "",
    sourceKind: d["sourceKind"] === "builtin" ? "builtin" : "custom",
    plateImage: plateCheck.plateImage,
    plateAlt:
      typeof d["plateAlt"] === "string" && sanitizeDeckText(d["plateAlt"])
        ? sanitizeDeckText(d["plateAlt"]).slice(0, 300)
        : title,
    aspectWidth: clamp(Math.round(Number(d["aspectWidth"] ?? 1600)), 100, 4096),
    aspectHeight: clamp(Math.round(Number(d["aspectHeight"] ?? 900)), 100, 4096),
    pageCount: clamp(Math.floor(Number(d["pageCount"] ?? 1)), 1, 200),
    currentPage: clamp(Math.floor(Number(d["currentPage"] ?? 1)), 1, 200),
    ...(typeof d["extractedText"] === "string" && sanitizeDeckText(d["extractedText"])
      ? { extractedText: sanitizeDeckText(d["extractedText"]).slice(0, 12_000) }
      : {}),
    attribution: {
      author:
        typeof rawAttr["author"] === "string" && sanitizeDeckText(rawAttr["author"])
          ? sanitizeDeckText(rawAttr["author"]).slice(0, 120)
          : "Imported Deck Author",
      license:
        typeof rawAttr["license"] === "string" && sanitizeDeckText(rawAttr["license"])
          ? sanitizeDeckText(rawAttr["license"]).slice(0, 120)
          : "User Imported",
      date:
        typeof rawAttr["date"] === "string" && sanitizeDeckText(rawAttr["date"])
          ? sanitizeDeckText(rawAttr["date"]).slice(0, 32)
          : new Date().toISOString().slice(0, 10),
      ...(isSafeHttpUrl(attrSourceUrl) ? { sourceUrl: attrSourceUrl } : {}),
    },
    glossary: Array.isArray(d["glossary"])
      ? d["glossary"]
          .filter((g): g is string => typeof g === "string")
          .map((g) => sanitizeDeckText(g).slice(0, 64))
          .filter(Boolean)
          .slice(0, MAX_GLOSSARY_TERMS)
      : [],
    pins,
  };

  const validPinIds = new Set(pins.map((p) => p.id));
  const rawThreads = Array.isArray(root["threads"]) ? root["threads"] : [];
  const normalizedThreads: PinThreadMessage[] = [];
  const fileThreads: SightlineDeckFileThread[] = [];
  const deckFallbackId = `deck_${deck.slug.replace(/[^a-z0-9]/g, "").padEnd(10, "0").slice(0, 12)}`;

  for (let i = 0; i < Math.min(rawThreads.length, MAX_THREADS_PER_DECK); i += 1) {
    const t = rawThreads[i] as Record<string, unknown> | null;
    if (!t || typeof t !== "object") continue;
    const pinId = typeof t["pinId"] === "string" ? sanitizeDeckText(t["pinId"]) : "";
    const bodyText = typeof t["bodyText"] === "string" ? sanitizeDeckText(t["bodyText"]).slice(0, 1200) : "";
    const authorLabel =
      typeof t["authorLabel"] === "string" ? sanitizeDeckText(t["authorLabel"]).slice(0, 48) : "";
    if (!pinId || !validPinIds.has(pinId) || !bodyText || !authorLabel) continue;

    const role = VALID_ROLES.has(t["authorRole"] as ThreadAuthorRole)
      ? (t["authorRole"] as ThreadAuthorRole)
      : "curator";
    const modality = VALID_MODALITIES.has(t["sourceModality"] as ThreadSourceModality)
      ? (t["sourceModality"] as ThreadSourceModality)
      : "typed_reply";
    const lang =
      typeof t["language"] === "string" && LANGUAGE_TAG_REGEX.test(t["language"])
        ? t["language"]
        : "en";
    const aslGlossHint =
      typeof t["aslGlossHint"] === "string"
        ? sanitizeDeckText(t["aslGlossHint"]).slice(0, 400)
        : null;
    const threadId =
      typeof t["threadId"] === "string" && t["threadId"].trim()
        ? sanitizeDeckText(t["threadId"]).slice(0, 80)
        : `thr_import_${i + 1}`;
    const createdAtMs =
      typeof t["createdAtMs"] === "number" && t["createdAtMs"] > 0
        ? Math.floor(t["createdAtMs"])
        : Date.now() + i;

    fileThreads.push({
      threadId,
      pinId,
      authorRole: role,
      authorLabel,
      language: lang,
      bodyText,
      aslGlossHint,
      sourceModality: modality,
      slgSigned: Boolean(t["slgSigned"]),
      createdAtMs,
    });
    normalizedThreads.push({
      threadId,
      deckId: deckFallbackId,
      pinId,
      authorRole: role,
      authorLabel,
      language: lang,
      bodyText,
      aslGlossHint,
      sourceModality: modality,
      slgSigned: Boolean(t["slgSigned"]),
      createdAtMs,
    });
  }

  const moderationTexts = collectDeckTextForModeration(deck, normalizedThreads);
  if (hasEmbeddedSecret(moderationTexts)) {
    return {
      ok: false,
      code: "secret_detected",
      message: "Deck file contains an embedded Sign-Speak API key and cannot be imported.",
    };
  }

  const guardrail = evaluateSafetyGuardrail(moderationTexts);
  if (guardrail.blocked) {
    return {
      ok: false,
      code: "prohibited_domain",
      message: guardrail.userMessage ?? "Deck file content violates Sign-Speak Terms §3.5.",
      policyClause: guardrail.policyReference,
    };
  }

  const exportedAtIso =
    typeof root["exportedAtIso"] === "string" && root["exportedAtIso"].trim()
      ? sanitizeDeckText(root["exportedAtIso"]).slice(0, 64)
      : new Date().toISOString();

  const file: SightlineDeckFile = {
    format: "sightline-deck",
    schemaVersion: 2,
    exportedAtIso,
    deck,
    threads: fileThreads,
  };

  return {
    ok: true,
    file,
    exhibit: cloudDeckPayloadToExhibit(deck),
    threads: normalizedThreads,
  };
}

// ---------------------------------------------------------------------------
// IndexedDB Autosave Store (sightline-studio-v2) + Map Fallback + v1 Migration
// ---------------------------------------------------------------------------

export interface SightlineDeckStore {
  init(): Promise<void>;
  isUsingFallback(): boolean;
  saveCustomExhibit(
    record: Omit<StoredCustomExhibitRecord, "updatedAtMs"> & { readonly updatedAtMs?: number },
  ): Promise<void>;
  saveDirtyCustomExhibits(
    records: readonly (Omit<StoredCustomExhibitRecord, "updatedAtMs"> & {
      readonly updatedAtMs?: number;
    })[],
  ): Promise<readonly string[]>;
  renameCustomExhibit(
    id: string,
    title: string,
    shortLabel?: string,
  ): Promise<StoredCustomExhibitRecord | null>;
  getCustomExhibit(id: string): Promise<StoredCustomExhibitRecord | null>;
  listCustomExhibits(): Promise<StoredCustomExhibitRecord[]>;
  deleteCustomExhibit(id: string): Promise<void>;
  saveExhibitPatch(
    patch: Omit<StoredExhibitPatchRecord, "updatedAtMs"> & { readonly updatedAtMs?: number },
  ): Promise<void>;
  getExhibitPatch(exhibitId: string): Promise<StoredExhibitPatchRecord | null>;
  listExhibitPatches(): Promise<StoredExhibitPatchRecord[]>;
  deleteExhibitPatch(exhibitId: string): Promise<void>;
  getEditToken(deckId: string): Promise<string | null>;
  setEditToken(deckId: string, editToken: string): Promise<void>;
  deleteEditToken(deckId: string): Promise<void>;
  getMeta<T = unknown>(key: string): Promise<T | null>;
  setMeta(key: string, value: unknown): Promise<void>;
  clearAll(): Promise<void>;

  // Convenient v2 engine bundle methods matching §4.3
  readonly compactDeckForCloud: typeof compactDeckForCloud;
  readonly publishCloudDeck: typeof publishCloudDeck;
  readonly fetchCloudDeck: typeof fetchCloudDeck;
  readonly postPinThread: typeof postPinThread;
  readonly serializeDeckFileV2: typeof serializeDeckFileV2;
  readonly parseAndValidateDeckFileV2: typeof parseAndValidateDeckFileV2;
  readonly exhibitToCloudDeckPayload: typeof exhibitToCloudDeckPayload;
  readonly cloudDeckPayloadToExhibit: typeof cloudDeckPayloadToExhibit;
}

const STORE_CUSTOM = "customExhibits";
const STORE_PATCHES = "exhibitPatches";
const STORE_META = "meta";

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function cloneCustomRecord(rec: StoredCustomExhibitRecord): StoredCustomExhibitRecord {
  return {
    ...rec,
    ...(rec.pdfBuffer ? { pdfBuffer: rec.pdfBuffer.slice(0) } : {}),
  };
}

export function createDeckStore(options: CreateDeckStoreOptions = {}): SightlineDeckStore {
  const dbName = options.dbName ?? DECK_STORE_DB_NAME;
  const idbFactory: IDBFactory | null =
    "indexedDB" in options
      ? (options.indexedDB ?? null)
      : typeof globalThis !== "undefined" && "indexedDB" in globalThis
        ? (globalThis.indexedDB ?? null)
        : null;

  const getLocalStorage = (): StorageLike | null => {
    if ("localStorage" in options) {
      return options.localStorage ?? null;
    }
    try {
      return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
    } catch {
      return null;
    }
  };

  let db: IDBDatabase | null = null;
  let usingFallback = !idbFactory;
  let initPromise: Promise<void> | null = null;

  const memCustom = new Map<string, StoredCustomExhibitRecord>();
  const memPatches = new Map<string, StoredExhibitPatchRecord>();
  const memMeta = new Map<string, { readonly key: string; readonly value: unknown; readonly updatedAtMs: number }>();
  const customFingerprints = new Map<string, string>();

  const computeCustomFingerprint = (
    rec: Omit<StoredCustomExhibitRecord, "updatedAtMs"> & { readonly updatedAtMs?: number },
  ): string =>
    JSON.stringify({
      id: rec.id,
      exhibit: rec.exhibit,
      cloudDeckId: rec.cloudDeckId ?? null,
      editToken: sanitizeEditToken(rec.editToken) ?? null,
      pdfByteLength: rec.pdfBuffer ? rec.pdfBuffer.byteLength : null,
    });

  const openDb = async (): Promise<void> => {
    if (!idbFactory) {
      usingFallback = true;
      return;
    }

    try {
      db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = idbFactory.open(dbName, DECK_STORE_DB_VERSION);
        req.onupgradeneeded = () => {
          const database = req.result;
          if (!database.objectStoreNames.contains(STORE_CUSTOM)) {
            database.createObjectStore(STORE_CUSTOM, { keyPath: "id" });
          }
          if (!database.objectStoreNames.contains(STORE_PATCHES)) {
            database.createObjectStore(STORE_PATCHES, { keyPath: "exhibitId" });
          }
          if (!database.objectStoreNames.contains(STORE_META)) {
            database.createObjectStore(STORE_META, { keyPath: "key" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
      });
      usingFallback = false;
    } catch {
      db = null;
      usingFallback = true;
    }
  };

  const putRecord = async <T>(storeName: string, value: T): Promise<void> => {
    if (db && !usingFallback) {
      const tx = db.transaction(storeName, "readwrite");
      await idbRequestToPromise(tx.objectStore(storeName).put(value));
      return;
    }
    if (storeName === STORE_CUSTOM) {
      const rec = value as unknown as StoredCustomExhibitRecord;
      memCustom.set(rec.id, cloneCustomRecord(rec));
    } else if (storeName === STORE_PATCHES) {
      const rec = value as unknown as StoredExhibitPatchRecord;
      memPatches.set(rec.exhibitId, rec);
    } else if (storeName === STORE_META) {
      const rec = value as unknown as {
        readonly key: string;
        readonly value: unknown;
        readonly updatedAtMs: number;
      };
      memMeta.set(rec.key, rec);
    }
  };

  const getRecord = async <T>(storeName: string, key: string): Promise<T | null> => {
    if (db && !usingFallback) {
      const tx = db.transaction(storeName, "readonly");
      const res = await idbRequestToPromise<T | undefined>(tx.objectStore(storeName).get(key));
      return res ?? null;
    }
    if (storeName === STORE_CUSTOM) {
      const found = memCustom.get(key);
      return (found ? cloneCustomRecord(found) : null) as unknown as T | null;
    }
    if (storeName === STORE_PATCHES) {
      return (memPatches.get(key) ?? null) as unknown as T | null;
    }
    if (storeName === STORE_META) {
      return (memMeta.get(key) ?? null) as unknown as T | null;
    }
    return null;
  };

  const getAllRecords = async <T>(storeName: string): Promise<T[]> => {
    if (db && !usingFallback) {
      const tx = db.transaction(storeName, "readonly");
      return idbRequestToPromise<T[]>(tx.objectStore(storeName).getAll());
    }
    if (storeName === STORE_CUSTOM) {
      return Array.from(memCustom.values()).map(cloneCustomRecord) as unknown as T[];
    }
    if (storeName === STORE_PATCHES) {
      return Array.from(memPatches.values()) as unknown as T[];
    }
    return [];
  };

  const deleteRecord = async (storeName: string, key: string): Promise<void> => {
    if (db && !usingFallback) {
      const tx = db.transaction(storeName, "readwrite");
      await idbRequestToPromise(tx.objectStore(storeName).delete(key));
      return;
    }
    if (storeName === STORE_CUSTOM) {
      memCustom.delete(key);
    } else if (storeName === STORE_PATCHES) {
      memPatches.delete(key);
    } else if (storeName === STORE_META) {
      memMeta.delete(key);
    }
  };

  const migrateFromLocalStorageV1 = async (): Promise<void> => {
    const marker = await getRecord<{ readonly value: unknown }>(
      STORE_META,
      "migratedFromLocalStorageV1",
    );
    if (marker?.value === true) return;

    const storage = getLocalStorage();
    if (storage) {
      try {
        const raw = storage.getItem(LEGACY_CUSTOM_EXHIBITS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (
                item &&
                typeof item === "object" &&
                (item as ExhibitAsset).sourceKind === "custom" &&
                typeof (item as ExhibitAsset).id === "string" &&
                Array.isArray((item as ExhibitAsset).pins)
              ) {
                const exhibit = item as ExhibitAsset;
                const existing = await getRecord<StoredCustomExhibitRecord>(
                  STORE_CUSTOM,
                  exhibit.id,
                );
                if (!existing) {
                  await putRecord<StoredCustomExhibitRecord>(STORE_CUSTOM, {
                    id: exhibit.id,
                    exhibit,
                    updatedAtMs: Date.now(),
                  });
                }
              }
            }
          }
        }
      } catch {
        // Ignore malformed legacy localStorage entries cleanly
      }
    }

    await putRecord(STORE_META, {
      key: "migratedFromLocalStorageV1",
      value: true,
      updatedAtMs: Date.now(),
    });
  };

  const ensureInit = async (): Promise<void> => {
    if (!initPromise) {
      initPromise = (async () => {
        await openDb();
        await migrateFromLocalStorageV1();
      })();
    }
    await initPromise;
  };

  const saveSingleCustomExhibit = async (
    record: Omit<StoredCustomExhibitRecord, "updatedAtMs"> & { readonly updatedAtMs?: number },
  ): Promise<StoredCustomExhibitRecord> => {
    await ensureInit();
    const needsExisting = record.pdfBuffer === undefined || record.editToken === undefined;
    const existing = needsExisting
      ? await getRecord<StoredCustomExhibitRecord>(STORE_CUSTOM, record.id)
      : null;

    const resolvedPdfBuffer =
      record.pdfBuffer !== undefined
        ? record.pdfBuffer.slice(0)
        : existing?.pdfBuffer;

    const sameCloudDeck =
      record.cloudDeckId === undefined || record.cloudDeckId === existing?.cloudDeckId;
    const resolvedCloudDeckId = record.cloudDeckId ?? existing?.cloudDeckId;
    const resolvedEditToken = sanitizeEditToken(
      record.editToken !== undefined
        ? record.editToken
        : sameCloudDeck
          ? existing?.editToken
          : undefined,
    );

    const nextRecord: StoredCustomExhibitRecord = {
      id: record.id,
      exhibit: record.exhibit,
      ...(resolvedPdfBuffer ? { pdfBuffer: resolvedPdfBuffer } : {}),
      ...(resolvedCloudDeckId ? { cloudDeckId: resolvedCloudDeckId } : {}),
      ...(resolvedEditToken ? { editToken: resolvedEditToken } : {}),
      updatedAtMs: record.updatedAtMs ?? Date.now(),
    };

    await putRecord<StoredCustomExhibitRecord>(STORE_CUSTOM, nextRecord);
    customFingerprints.set(nextRecord.id, computeCustomFingerprint(nextRecord));

    if (resolvedCloudDeckId && resolvedEditToken) {
      await putRecord(STORE_META, {
        key: `${EDIT_TOKEN_META_PREFIX}${resolvedCloudDeckId}`,
        value: resolvedEditToken,
        updatedAtMs: nextRecord.updatedAtMs,
      });
    }

    return nextRecord;
  };

  return {
    init: ensureInit,

    isUsingFallback(): boolean {
      return usingFallback;
    },

    async saveCustomExhibit(record) {
      await saveSingleCustomExhibit(record);
    },

    async saveDirtyCustomExhibits(records) {
      await ensureInit();
      const writtenIds: string[] = [];
      for (const rec of records) {
        const nextFp = computeCustomFingerprint(rec);
        if (customFingerprints.get(rec.id) === nextFp) {
          continue;
        }
        await saveSingleCustomExhibit(rec);
        writtenIds.push(rec.id);
      }
      return writtenIds;
    },

    async renameCustomExhibit(id, title, shortLabel) {
      await ensureInit();
      const existing = await getRecord<StoredCustomExhibitRecord>(STORE_CUSTOM, id);
      if (!existing) {
        return null;
      }

      const cleanTitle = sanitizeDeckText(title).slice(0, 140);
      if (!cleanTitle) {
        throw new DeckStoreError("invalid_parameter", "Exhibit title cannot be empty.", 400);
      }

      const rawShort = typeof shortLabel === "string" ? sanitizeDeckText(shortLabel) : "";
      const cleanShortLabel = rawShort
        ? rawShort.slice(0, 32)
        : cleanTitle.length > 24
          ? `${cleanTitle.slice(0, 23)}…`
          : cleanTitle;

      if (hasEmbeddedSecret([cleanTitle, cleanShortLabel])) {
        throw new DeckStoreError(
          "secret_detected",
          "Remove Sign-Speak API keys before renaming an exhibit.",
          400,
        );
      }

      const guardrail = evaluateSafetyGuardrail([cleanTitle, cleanShortLabel]);
      if (guardrail.blocked) {
        throw new DeckStoreError(
          "prohibited_domain",
          guardrail.userMessage ?? "Exhibit title violates Sign-Speak Terms §3.5.",
          400,
          guardrail.policyReference,
        );
      }

      const updated: StoredCustomExhibitRecord = {
        ...existing,
        exhibit: {
          ...existing.exhibit,
          title: cleanTitle,
          shortLabel: cleanShortLabel,
        },
        updatedAtMs: Date.now(),
      };

      await putRecord<StoredCustomExhibitRecord>(STORE_CUSTOM, updated);
      customFingerprints.set(updated.id, computeCustomFingerprint(updated));
      return updated;
    },

    async getCustomExhibit(id) {
      await ensureInit();
      const rec = await getRecord<StoredCustomExhibitRecord>(STORE_CUSTOM, id);
      if (rec) {
        customFingerprints.set(rec.id, computeCustomFingerprint(rec));
      }
      return rec;
    },

    async listCustomExhibits() {
      await ensureInit();
      const rows = await getAllRecords<StoredCustomExhibitRecord>(STORE_CUSTOM);
      for (const rec of rows) {
        customFingerprints.set(rec.id, computeCustomFingerprint(rec));
      }
      return rows.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    },

    async deleteCustomExhibit(id) {
      await ensureInit();
      await deleteRecord(STORE_CUSTOM, id);
      customFingerprints.delete(id);
    },

    async saveExhibitPatch(patch) {
      await ensureInit();
      const existing =
        patch.editToken === undefined
          ? await getRecord<StoredExhibitPatchRecord>(STORE_PATCHES, patch.exhibitId)
          : null;
      const sameCloudDeck =
        patch.cloudDeckId === undefined || patch.cloudDeckId === existing?.cloudDeckId;
      const resolvedCloudDeckId = patch.cloudDeckId ?? existing?.cloudDeckId;
      const resolvedEditToken = sanitizeEditToken(
        patch.editToken !== undefined
          ? patch.editToken
          : sameCloudDeck
            ? existing?.editToken
            : undefined,
      );

      const nextPatch: StoredExhibitPatchRecord = {
        ...patch,
        ...(resolvedCloudDeckId ? { cloudDeckId: resolvedCloudDeckId } : {}),
        ...(resolvedEditToken ? { editToken: resolvedEditToken } : {}),
        updatedAtMs: patch.updatedAtMs ?? Date.now(),
      };

      await putRecord<StoredExhibitPatchRecord>(STORE_PATCHES, nextPatch);
      if (resolvedCloudDeckId && resolvedEditToken) {
        await putRecord(STORE_META, {
          key: `${EDIT_TOKEN_META_PREFIX}${resolvedCloudDeckId}`,
          value: resolvedEditToken,
          updatedAtMs: nextPatch.updatedAtMs,
        });
      }
    },

    async getExhibitPatch(exhibitId) {
      await ensureInit();
      return getRecord<StoredExhibitPatchRecord>(STORE_PATCHES, exhibitId);
    },

    async listExhibitPatches() {
      await ensureInit();
      const rows = await getAllRecords<StoredExhibitPatchRecord>(STORE_PATCHES);
      return rows.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    },

    async deleteExhibitPatch(exhibitId) {
      await ensureInit();
      await deleteRecord(STORE_PATCHES, exhibitId);
    },

    async getEditToken(deckId: string): Promise<string | null> {
      await ensureInit();
      const trimmedId = deckId.trim();
      if (!trimmedId) return null;

      const metaRec = await getRecord<{ readonly value: unknown }>(
        STORE_META,
        `${EDIT_TOKEN_META_PREFIX}${trimmedId}`,
      );
      const fromMeta = sanitizeEditToken(
        typeof metaRec?.value === "string" ? metaRec.value : undefined,
      );
      if (fromMeta) {
        return fromMeta;
      }

      const customRows = await getAllRecords<StoredCustomExhibitRecord>(STORE_CUSTOM);
      for (const row of customRows) {
        if (row.cloudDeckId === trimmedId) {
          const token = sanitizeEditToken(row.editToken);
          if (token) return token;
        }
      }

      const patchRows = await getAllRecords<StoredExhibitPatchRecord>(STORE_PATCHES);
      for (const row of patchRows) {
        if (row.cloudDeckId === trimmedId) {
          const token = sanitizeEditToken(row.editToken);
          if (token) return token;
        }
      }

      return null;
    },

    async setEditToken(deckId: string, editToken: string): Promise<void> {
      await ensureInit();
      const trimmedId = deckId.trim();
      const cleanToken = sanitizeEditToken(editToken);
      if (!trimmedId || !cleanToken) {
        throw new DeckStoreError(
          "invalid_parameter",
          "Both deckId and a valid editToken are required.",
          400,
        );
      }
      await putRecord(STORE_META, {
        key: `${EDIT_TOKEN_META_PREFIX}${trimmedId}`,
        value: cleanToken,
        updatedAtMs: Date.now(),
      });
    },

    async deleteEditToken(deckId: string): Promise<void> {
      await ensureInit();
      const trimmedId = deckId.trim();
      if (!trimmedId) return;
      await deleteRecord(STORE_META, `${EDIT_TOKEN_META_PREFIX}${trimmedId}`);
    },

    async getMeta<T = unknown>(key: string): Promise<T | null> {
      await ensureInit();
      const rec = await getRecord<{ readonly value: T }>(STORE_META, key);
      return rec ? rec.value : null;
    },

    async setMeta(key: string, value: unknown): Promise<void> {
      await ensureInit();
      await putRecord(STORE_META, { key, value, updatedAtMs: Date.now() });
    },

    async clearAll(): Promise<void> {
      await ensureInit();
      customFingerprints.clear();
      if (db && !usingFallback) {
        const tx = db.transaction([STORE_CUSTOM, STORE_PATCHES, STORE_META], "readwrite");
        await Promise.all([
          idbRequestToPromise(tx.objectStore(STORE_CUSTOM).clear()),
          idbRequestToPromise(tx.objectStore(STORE_PATCHES).clear()),
          idbRequestToPromise(tx.objectStore(STORE_META).clear()),
        ]);
        return;
      }
      memCustom.clear();
      memPatches.clear();
      memMeta.clear();
    },

    compactDeckForCloud,
    publishCloudDeck,
    fetchCloudDeck,
    postPinThread,
    serializeDeckFileV2,
    parseAndValidateDeckFileV2,
    exhibitToCloudDeckPayload,
    cloudDeckPayloadToExhibit,
  };
}

export const deckStore: SightlineDeckStore = createDeckStore();
