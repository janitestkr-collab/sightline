import {
  BUILTIN_PLATE_PATH_REGEX,
  BYOK_KEY_REGEX,
  CreateDeckRequestSchema,
  CreatePinThreadRequestSchema,
  DECK_EDIT_TOKEN_HEADER_NAME,
  DECK_ID_REGEX,
  DECK_STORAGE_POLICY,
  evaluateSafetyGuardrail,
  SAFE_DATA_IMAGE_PREFIX_REGEX,
  sanitizeDeckText,
  type CloudDeckPayload,
  type CreateDeckRequest,
  type InitialThreadSeed,
} from "@sightline/shared";
import type { BudgetGuardDO } from "../budget-guard-do.js";
import { WorkerApiError } from "../sign-speak-client.js";

const EMBEDDED_BYOK_KEY_REGEX = new RegExp(
  BYOK_KEY_REGEX.source.replace(/^\^/, "").replace(/\$$/, ""),
);

const SVG_DATA_URI_PREFIX_REGEX = /^data:image\/svg\+xml;(base64|charset=utf-8),/i;

const DANGEROUS_SVG_PATTERNS: readonly RegExp[] = [
  /<script/i,
  /foreignobject/i,
  /(?:^|[\s"'/<])on[a-z]+\s*=/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
  /<!doctype/i,
  /<!entity/i,
  /<iframe/i,
  /<object/i,
  /<embed/i,
];

function decodeXmlEntitiesForScan(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);?/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#([0-9]+);?/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&colon;/gi, ":")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function decodePercentEscapesSafe(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw.replace(/%[0-9A-Fa-f]{2}/g, (match) => {
      try {
        return decodeURIComponent(match);
      } catch {
        return match;
      }
    });
  }
}

function validatePlateImageSafety(plateImage: string): { decodedSvgText: string | null } {
  if (BUILTIN_PLATE_PATH_REGEX.test(plateImage)) {
    return { decodedSvgText: null };
  }

  if (!SAFE_DATA_IMAGE_PREFIX_REGEX.test(plateImage)) {
    throw new WorkerApiError({
      status: 400,
      code: "unsafe_svg_payload",
      message:
        "plateImage must be a built-in /exhibits/* asset path or a safe PNG, JPEG, WEBP, or SVG data URI.",
      param: "deck.plateImage",
    });
  }

  const svgMatch = SVG_DATA_URI_PREFIX_REGEX.exec(plateImage);
  if (!svgMatch) {
    return { decodedSvgText: null };
  }

  const encoding = (svgMatch[1] ?? "").toLowerCase();
  const rawBody = plateImage.slice(svgMatch[0].length);
  let decodedSvgText: string;

  if (encoding === "base64") {
    const compact = rawBody.replace(/\s+/g, "");
    if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
      throw new WorkerApiError({
        status: 400,
        code: "unsafe_svg_payload",
        message: "Malformed base64 SVG payload.",
        param: "deck.plateImage",
      });
    }
    try {
      const binary = atob(compact);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      decodedSvgText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch {
      throw new WorkerApiError({
        status: 400,
        code: "unsafe_svg_payload",
        message: "Unable to decode base64 SVG payload.",
        param: "deck.plateImage",
      });
    }
  } else {
    decodedSvgText = decodePercentEscapesSafe(rawBody);
  }

  const entityDecoded = decodeXmlEntitiesForScan(decodedSvgText);
  const compactWhitespaceDecoded = entityDecoded.replace(/[\r\n\t]+/g, "");
  const scanTargets = [rawBody, decodedSvgText, entityDecoded, compactWhitespaceDecoded];

  for (const target of scanTargets) {
    for (const pattern of DANGEROUS_SVG_PATTERNS) {
      if (pattern.test(target)) {
        throw new WorkerApiError({
          status: 400,
          code: "unsafe_svg_payload",
          message: "SVG payload contains disallowed active markup or unsafe URI schemes.",
          param: "deck.plateImage",
        });
      }
    }
  }

  return { decodedSvgText };
}

function assertNoEmbeddedSecret(targets: readonly string[]): void {
  for (const target of targets) {
    if (EMBEDDED_BYOK_KEY_REGEX.test(target)) {
      throw new WorkerApiError({
        status: 400,
        code: "secret_detected",
        message:
          "Sign-Speak API key detected in payload. Remove credentials before saving or sharing.",
      });
    }
  }
}

function sanitizeThreadSeed(seed: InitialThreadSeed): InitialThreadSeed {
  const sanitizedGloss =
    typeof seed.aslGlossHint === "string"
      ? sanitizeDeckText(seed.aslGlossHint)
      : seed.aslGlossHint;
  return {
    ...seed,
    pinId: sanitizeDeckText(seed.pinId),
    authorLabel: sanitizeDeckText(seed.authorLabel),
    language: sanitizeDeckText(seed.language),
    bodyText: sanitizeDeckText(seed.bodyText),
    ...(sanitizedGloss !== undefined
      ? { aslGlossHint: sanitizedGloss === "" ? null : sanitizedGloss }
      : {}),
  };
}

function sanitizeDeckPayload(deck: CloudDeckPayload): CloudDeckPayload {
  const sanitizedExtracted =
    deck.extractedText !== undefined ? sanitizeDeckText(deck.extractedText) : undefined;

  return {
    ...deck,
    slug: sanitizeDeckText(deck.slug),
    shortLabel: sanitizeDeckText(deck.shortLabel),
    title: sanitizeDeckText(deck.title),
    subtitle: sanitizeDeckText(deck.subtitle),
    plateAlt: sanitizeDeckText(deck.plateAlt),
    ...(sanitizedExtracted !== undefined ? { extractedText: sanitizedExtracted } : {}),
    attribution: {
      author: sanitizeDeckText(deck.attribution.author),
      license: sanitizeDeckText(deck.attribution.license),
      date: sanitizeDeckText(deck.attribution.date),
      ...(deck.attribution.sourceUrl !== undefined
        ? { sourceUrl: sanitizeDeckText(deck.attribution.sourceUrl) }
        : {}),
    },
    glossary: deck.glossary.map((term) => sanitizeDeckText(term)),
    pins: deck.pins.map((pin) => ({
      ...pin,
      title: sanitizeDeckText(pin.title),
      summary: sanitizeDeckText(pin.summary),
      signingScript: sanitizeDeckText(pin.signingScript),
      ...(pin.metricsLabel !== undefined
        ? { metricsLabel: sanitizeDeckText(pin.metricsLabel) }
        : {}),
      glossaryTerms: pin.glossaryTerms.map((term) => sanitizeDeckText(term)),
      annotations: pin.annotations.map((ann) => ({
        ...ann,
        id: sanitizeDeckText(ann.id),
        createdAt: sanitizeDeckText(ann.createdAt),
        glanceText: sanitizeDeckText(ann.glanceText),
        ...(ann.gazeText !== undefined ? { gazeText: sanitizeDeckText(ann.gazeText) } : {}),
        activeText: sanitizeDeckText(ann.activeText),
      })),
    })),
  };
}

function collectDeckGuardrailTexts(req: CreateDeckRequest): string[] {
  const texts: string[] = [
    req.deck.shortLabel,
    req.deck.title,
    req.deck.subtitle,
    req.deck.plateAlt,
    req.deck.attribution.author,
    req.deck.attribution.license,
    ...req.deck.glossary,
  ];
  if (req.deck.extractedText) {
    texts.push(req.deck.extractedText);
  }
  for (const pin of req.deck.pins) {
    texts.push(pin.title, pin.summary, pin.signingScript, ...pin.glossaryTerms);
    if (pin.metricsLabel) {
      texts.push(pin.metricsLabel);
    }
    for (const ann of pin.annotations) {
      texts.push(ann.glanceText, ann.activeText);
      if (ann.gazeText) {
        texts.push(ann.gazeText);
      }
    }
  }
  for (const seed of req.initialThreads ?? []) {
    texts.push(seed.authorLabel, seed.bodyText);
    if (seed.aslGlossHint) {
      texts.push(seed.aslGlossHint);
    }
  }
  return texts.filter((t) => t.length > 0);
}

async function readBoundedJsonBody(
  request: Request,
  maxBytes: number,
  tooLargeCode: "deck_payload_too_large" | "payload_too_large",
  tooLargeMessage: string,
): Promise<unknown> {
  const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase();
  if (!contentType.includes("application/json")) {
    throw new WorkerApiError({
      status: 415,
      code: "invalid_content_type",
      message: "JSON endpoints require Content-Type: application/json.",
    });
  }

  const contentLengthRaw = request.headers.get("Content-Length");
  if (contentLengthRaw !== null) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new WorkerApiError({
        status: 413,
        code: tooLargeCode,
        message: tooLargeMessage,
      });
    }
  }

  if (!request.body) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: "JSON request body is required.",
    });
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new WorkerApiError({
          status: 413,
          code: tooLargeCode,
          message: tooLargeMessage,
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(merged);
  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: "Request body must be valid JSON.",
    });
  }
}

function assertValidDeckId(deckId: string): void {
  if (!DECK_ID_REGEX.test(deckId)) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: "Invalid deck ID format.",
      param: "deckId",
    });
  }
}

/**
 * POST /api/decks — Persists a shareable spatial ASL deck into isolated DO SQLite ("decks-store").
 * Zero Sign-Speak API key required ($0) and zero credit-ledger touch.
 */
export async function handleCreateDeck(
  request: Request,
  deckStore: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const rawBody = await readBoundedJsonBody(
    request,
    DECK_STORAGE_POLICY.MAX_DECK_PAYLOAD_BYTES,
    "deck_payload_too_large",
    `Deck payload exceeds the ${DECK_STORAGE_POLICY.MAX_DECK_PAYLOAD_BYTES}-byte limit.`,
  );

  const rpm = await deckStore.checkDeckRpm({
    ipHash,
    kind: "deck_write",
    limit: DECK_STORAGE_POLICY.DECK_WRITE_RPM_LIMIT,
  });
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many deck save requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  // Classify disallowed plateImage URI schemes explicitly as 400 unsafe_svg_payload
  if (
    rawBody &&
    typeof rawBody === "object" &&
    "deck" in rawBody &&
    rawBody.deck &&
    typeof rawBody.deck === "object" &&
    "plateImage" in rawBody.deck &&
    typeof rawBody.deck.plateImage === "string" &&
    rawBody.deck.plateImage.length > 0 &&
    rawBody.deck.plateImage.length <= 220_000 &&
    !BUILTIN_PLATE_PATH_REGEX.test(rawBody.deck.plateImage) &&
    !SAFE_DATA_IMAGE_PREFIX_REGEX.test(rawBody.deck.plateImage)
  ) {
    throw new WorkerApiError({
      status: 400,
      code: "unsafe_svg_payload",
      message:
        "plateImage must be a built-in /exhibits/* asset path or a safe PNG, JPEG, WEBP, or SVG data URI.",
      param: "deck.plateImage",
    });
  }

  const initialParse = CreateDeckRequestSchema.safeParse(rawBody);
  if (!initialParse.success) {
    const issue = initialParse.error.issues[0];
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: issue?.message ?? "Invalid deck payload.",
      param: issue?.path.join(".") || null,
    });
  }

  const sanitizedCandidate: CreateDeckRequest = {
    ...(initialParse.data.deckId ? { deckId: initialParse.data.deckId } : {}),
    ...(initialParse.data.editToken !== undefined
      ? { editToken: initialParse.data.editToken.trim() }
      : {}),
    deck: sanitizeDeckPayload(initialParse.data.deck),
    ...(initialParse.data.initialThreads
      ? { initialThreads: initialParse.data.initialThreads.map(sanitizeThreadSeed) }
      : {}),
  };

  const revalidated = CreateDeckRequestSchema.safeParse(sanitizedCandidate);
  if (!revalidated.success) {
    const issue = revalidated.error.issues[0];
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: issue?.message ?? "Invalid deck payload after text sanitization.",
      param: issue?.path.join(".") || null,
    });
  }

  const { decodedSvgText } = validatePlateImageSafety(revalidated.data.deck.plateImage);

  const payloadJson = JSON.stringify(revalidated.data.deck);
  const payloadBytes = new TextEncoder().encode(payloadJson).byteLength;
  if (payloadBytes > DECK_STORAGE_POLICY.MAX_DECK_PAYLOAD_BYTES) {
    throw new WorkerApiError({
      status: 413,
      code: "deck_payload_too_large",
      message: `Serialized deck exceeds the ${DECK_STORAGE_POLICY.MAX_DECK_PAYLOAD_BYTES}-byte limit.`,
    });
  }

  const secretScanTargets = [
    payloadJson,
    ...(revalidated.data.initialThreads ? [JSON.stringify(revalidated.data.initialThreads)] : []),
    ...(decodedSvgText ? [decodedSvgText] : []),
  ];
  assertNoEmbeddedSecret(secretScanTargets);

  const guardrail = evaluateSafetyGuardrail(collectDeckGuardrailTexts(revalidated.data));
  if (guardrail.blocked) {
    throw new WorkerApiError({
      status: 400,
      code: "prohibited_domain",
      message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
      param: guardrail.categories.join(","),
    });
  }

  const rawHeaderEditToken = request.headers.get(DECK_EDIT_TOKEN_HEADER_NAME)?.trim();
  const headerEditToken =
    rawHeaderEditToken && rawHeaderEditToken.length <= 200 ? rawHeaderEditToken : undefined;
  const bodyEditToken = revalidated.data.editToken?.trim() || undefined;
  const editToken = headerEditToken ?? bodyEditToken;

  const saved = await deckStore.saveDeck({
    requestedDeckId: revalidated.data.deckId,
    editToken,
    slug: revalidated.data.deck.slug,
    title: revalidated.data.deck.title,
    payloadJson,
    payloadBytes,
    ipHash,
    initialThreads: revalidated.data.initialThreads,
  });

  return Response.json(
    {
      deckId: saved.deckId,
      sharePath: `/?deck=${saved.deckId}`,
      payloadBytes: saved.payloadBytes,
      threadCount: saved.threadCount,
      forked: saved.forked,
      ...(saved.editToken !== undefined ? { editToken: saved.editToken } : {}),
      createdAtMs: saved.createdAtMs,
      updatedAtMs: saved.updatedAtMs,
    },
    {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

/**
 * GET /api/decks/:id — Retrieves a persisted spatial deck and its chronological Q&A pin threads.
 */
export async function handleGetDeck(
  deckStore: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
  deckId: string,
): Promise<Response> {
  assertValidDeckId(deckId);

  const rpm = await deckStore.checkDeckRpm({
    ipHash,
    kind: "deck_read",
    limit: DECK_STORAGE_POLICY.DECK_READ_RPM_LIMIT,
  });
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many deck read requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const record = await deckStore.getDeckWithThreads(deckId);
  if (!record) {
    throw new WorkerApiError({
      status: 404,
      code: "deck_not_found",
      message: "Requested cloud deck was not found.",
      param: "deckId",
    });
  }

  const deck = JSON.parse(record.payloadJson) as CloudDeckPayload;

  return Response.json(
    {
      deckId: record.deckId,
      deck,
      threads: record.threads,
      createdAtMs: record.createdAtMs,
      updatedAtMs: record.updatedAtMs,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

/**
 * POST /api/decks/:id/threads — Appends a moderated collaborative Q&A message onto a deck pin.
 */
export async function handleCreatePinThread(
  request: Request,
  deckStore: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
  deckId: string,
): Promise<Response> {
  assertValidDeckId(deckId);

  const rawBody = await readBoundedJsonBody(
    request,
    DECK_STORAGE_POLICY.MAX_THREAD_PAYLOAD_BYTES,
    "payload_too_large",
    `Thread payload exceeds the ${DECK_STORAGE_POLICY.MAX_THREAD_PAYLOAD_BYTES}-byte limit.`,
  );

  const rpm = await deckStore.checkDeckRpm({
    ipHash,
    kind: "thread_write",
    limit: DECK_STORAGE_POLICY.THREAD_WRITE_RPM_LIMIT,
  });
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many thread post requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const initialParse = CreatePinThreadRequestSchema.safeParse(rawBody);
  if (!initialParse.success) {
    const issue = initialParse.error.issues[0];
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: issue?.message ?? "Invalid pin thread payload.",
      param: issue?.path.join(".") || null,
    });
  }

  const sanitizedCandidate = sanitizeThreadSeed(initialParse.data);
  const revalidated = CreatePinThreadRequestSchema.safeParse(sanitizedCandidate);
  if (!revalidated.success) {
    const issue = revalidated.error.issues[0];
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: issue?.message ?? "Invalid pin thread payload after text sanitization.",
      param: issue?.path.join(".") || null,
    });
  }

  assertNoEmbeddedSecret([JSON.stringify(revalidated.data)]);

  const guardrail = evaluateSafetyGuardrail(
    [
      revalidated.data.authorLabel,
      revalidated.data.bodyText,
      revalidated.data.aslGlossHint ?? "",
    ].filter((s) => s.length > 0),
  );
  if (guardrail.blocked) {
    throw new WorkerApiError({
      status: 400,
      code: "prohibited_domain",
      message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
      param: guardrail.categories.join(","),
    });
  }

  const appended = await deckStore.appendPinThread({
    deckId,
    pinId: revalidated.data.pinId,
    authorRole: revalidated.data.authorRole,
    authorLabel: revalidated.data.authorLabel,
    language: revalidated.data.language,
    bodyText: revalidated.data.bodyText,
    aslGlossHint: revalidated.data.aslGlossHint ?? null,
    sourceModality: revalidated.data.sourceModality,
    slgSigned: revalidated.data.slgSigned,
  });

  if (!appended.ok) {
    if (appended.reason === "deck_not_found") {
      throw new WorkerApiError({
        status: 404,
        code: "deck_not_found",
        message: "Target cloud deck was not found.",
        param: "deckId",
      });
    }
    if (appended.reason === "pin_not_found") {
      throw new WorkerApiError({
        status: 404,
        code: "pin_not_found",
        message: "Target pin does not exist in this cloud deck.",
        param: "pinId",
      });
    }
    throw new WorkerApiError({
      status: 409,
      code: "thread_limit_reached",
      message: `This deck has reached its maximum of ${DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK} Q&A thread messages.`,
    });
  }

  return Response.json(
    {
      thread: appended.thread,
      deckThreadCount: appended.deckThreadCount,
    },
    {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
