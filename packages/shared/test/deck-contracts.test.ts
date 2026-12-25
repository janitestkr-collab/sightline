import { describe, expect, it } from "vitest";
import {
  BUILTIN_PLATE_PATH_REGEX,
  DECK_EDIT_TOKEN_HEADER_NAME,
  DECK_EDIT_TOKEN_REGEX,
  DECK_ID_REGEX,
  DECK_STORAGE_POLICY,
  SAFE_DATA_IMAGE_PREFIX_REGEX,
  THREAD_ID_REGEX,
} from "../src/constants.js";
import {
  CloudDeckAttributionSchema,
  CloudDeckPayloadSchema,
  CloudDeckPinSchema,
  CloudDeckPlateImageSchema,
  CreateDeckRequestSchema,
  CreateDeckResponseSchema,
  CreatePinThreadRequestSchema,
  CreatePinThreadResponseSchema,
  GetDeckResponseSchema,
  InitialThreadSeedSchema,
  PinOriginSchema,
  PinThreadMessageSchema,
  sanitizeDeckText,
  SightlineDeckFileSchema,
  ThreadAuthorRoleSchema,
  ThreadSourceModalitySchema,
} from "../src/deck-contracts.js";
import * as sharedIndex from "../src/index.js";

function makeValidPin(overrides: Record<string, unknown> = {}) {
  return {
    id: "pin-1",
    index: 1,
    x: 0.36,
    y: 0.34,
    radius: 0.14,
    pageNumber: 1,
    origin: "builtin",
    confidence: 0.92,
    title: "18-Segment Gold Primary Mirror",
    summary: "Gold-coated beryllium segments collect faint infrared light.",
    signingScript: "Eighteen gold-coated hexagonal mirrors gather faint infrared light.",
    metricsLabel: "6.5 m beryllium aperture",
    glossaryTerms: ["JWST", "Beryllium"],
    manualAvatarAnchor: { x: 0.72, y: 0.65 },
    annotations: [
      {
        id: "ann-1",
        createdAt: "2026-12-25T12:00:00Z",
        glanceText: "Mirror segments gather infrared light.",
        gazeText: "Eighteen gold-coated hexagonal mirror segments gather infrared light.",
        activeText: "Eighteen gold-coated hexagonal mirror segments gather infrared light.",
        status: "gaze_accepted",
      },
    ],
    ...overrides,
  };
}

function makeValidDeck(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 2,
    slug: "jwst-optics",
    shortLabel: "JWST Optics",
    title: "James Webb Space Telescope 18-Segment Optical Path",
    subtitle: "Gold-coated beryllium primary mirror and cryogenic Aft Optics Subsystem.",
    sourceKind: "builtin",
    plateImage: "/exhibits/jwst-optics.jpg",
    plateAlt: "Diagram showing the optical path of the James Webb Space Telescope.",
    aspectWidth: 1600,
    aspectHeight: 900,
    pageCount: 1,
    currentPage: 1,
    extractedText: "Primary mirror segments focus infrared light onto the secondary mirror.",
    attribution: {
      author: "NASA / Goddard Space Flight Center / STScI",
      license: "Public Domain (PD-USGov-NASA, 17 U.S.C. § 105)",
      date: "2022-07-12",
      sourceUrl: "https://science.nasa.gov/mission/webb/optics/",
    },
    glossary: ["JWST", "Beryllium", "NIRCam"],
    pins: [makeValidPin()],
    ...overrides,
  };
}

describe("DECK_STORAGE_POLICY & regex constants", () => {
  it("locks exact v2 storage ceilings, RPM limits, and regex patterns", () => {
    expect(DECK_STORAGE_POLICY.MAX_DECK_PAYLOAD_BYTES).toBe(262_144);
    expect(DECK_STORAGE_POLICY.CLIENT_TARGET_PAYLOAD_BYTES).toBe(245_760);
    expect(DECK_STORAGE_POLICY.MAX_THREAD_PAYLOAD_BYTES).toBe(8_192);
    expect(DECK_STORAGE_POLICY.MAX_PINS_PER_DECK).toBe(40);
    expect(DECK_STORAGE_POLICY.MAX_GLOSSARY_TERMS).toBe(60);
    expect(DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK).toBe(200);
    expect(DECK_STORAGE_POLICY.MAX_STORED_DECKS_GLOBAL).toBe(500);
    expect(DECK_STORAGE_POLICY.DECK_WRITE_RPM_LIMIT).toBe(15);
    expect(DECK_STORAGE_POLICY.DECK_READ_RPM_LIMIT).toBe(60);
    expect(DECK_STORAGE_POLICY.THREAD_WRITE_RPM_LIMIT).toBe(20);
    expect(DECK_STORAGE_POLICY.DECK_RATE_LIMIT_RETENTION_MINUTES).toBe(5);
    expect(DECK_STORAGE_POLICY.MAX_TITLE_CHARS).toBe(140);
    expect(DECK_STORAGE_POLICY.MAX_SUBTITLE_CHARS).toBe(300);
    expect(DECK_STORAGE_POLICY.MAX_PIN_TITLE_CHARS).toBe(90);
    expect(DECK_STORAGE_POLICY.MAX_PIN_SUMMARY_CHARS).toBe(600);
    expect(DECK_STORAGE_POLICY.MAX_PIN_SCRIPT_CHARS).toBe(600);
    expect(DECK_STORAGE_POLICY.MAX_EXTRACTED_TEXT_CHARS).toBe(12_000);
    expect(DECK_STORAGE_POLICY.MAX_THREAD_BODY_CHARS).toBe(1_200);
    expect(DECK_STORAGE_POLICY.MAX_AUTHOR_LABEL_CHARS).toBe(48);
    expect(DECK_STORAGE_POLICY.MAX_ASL_GLOSS_HINT_CHARS).toBe(400);

    expect(DECK_ID_REGEX.test("deck_a1b2c3d4e5")).toBe(true);
    expect(DECK_ID_REGEX.test("deck_0123456789abcdef01234567")).toBe(true);
    expect(DECK_ID_REGEX.test("deck_short")).toBe(false);
    expect(DECK_ID_REGEX.test("deck_UPPERCASE123")).toBe(false);
    expect(DECK_ID_REGEX.test("thr_a1b2c3d4e5f6")).toBe(false);

    expect(THREAD_ID_REGEX.test("thr_a1b2c3d4e5")).toBe(true);
    expect(THREAD_ID_REGEX.test("thr_0123456789abcdef01234567")).toBe(true);
    expect(THREAD_ID_REGEX.test("thr_123")).toBe(false);
    expect(THREAD_ID_REGEX.test("deck_a1b2c3d4e5f6")).toBe(false);

    expect(DECK_EDIT_TOKEN_HEADER_NAME).toBe("X-Sightline-Edit-Token");
    expect(DECK_EDIT_TOKEN_REGEX.test(`edt_${"a1b2c3d4".repeat(8)}`)).toBe(true);
    expect(DECK_EDIT_TOKEN_REGEX.test("edt_short")).toBe(false);
    expect(DECK_EDIT_TOKEN_REGEX.test(`deck_${"a1b2c3d4".repeat(8)}`)).toBe(false);
    expect(DECK_EDIT_TOKEN_REGEX.test(`edt_${"a".repeat(200)}`)).toBe(false);

    expect(BUILTIN_PLATE_PATH_REGEX.test("/exhibits/noaa-lightning.jpg")).toBe(true);
    expect(BUILTIN_PLATE_PATH_REGEX.test("/exhibits/jwst-optics.svg")).toBe(true);
    expect(BUILTIN_PLATE_PATH_REGEX.test("/exhibits/../secret.png")).toBe(false);
    expect(BUILTIN_PLATE_PATH_REGEX.test("https://example.com/exhibits/a.png")).toBe(false);

    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("data:image/webp;base64,UklGR")).toBe(true);
    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("data:image/svg+xml;charset=utf-8,<svg/>")).toBe(true);
    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("data:image/svg+xml;base64,PHN2Zy8+")).toBe(true);
    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("data:text/html;base64,PHNjcmlwdD4=")).toBe(false);
    expect(SAFE_DATA_IMAGE_PREFIX_REGEX.test("javascript:alert(1)")).toBe(false);
  });

  it("re-exports deck contracts and constants from @sightline/shared index", () => {
    expect(sharedIndex.DECK_STORAGE_POLICY).toBe(DECK_STORAGE_POLICY);
    expect(sharedIndex.DECK_EDIT_TOKEN_HEADER_NAME).toBe(DECK_EDIT_TOKEN_HEADER_NAME);
    expect(sharedIndex.DECK_EDIT_TOKEN_REGEX).toBe(DECK_EDIT_TOKEN_REGEX);
    expect(sharedIndex.CreateDeckRequestSchema).toBe(CreateDeckRequestSchema);
    expect(sharedIndex.sanitizeDeckText).toBe(sanitizeDeckText);
  });
});

describe("sanitizeDeckText", () => {
  it("strips ASCII control chars except newline and tab, normalizes CR/CRLF, and trims", () => {
    const raw = "  Hello\x00\x07\x08\x0B\x0C\x1F\x7F\tWorld\r\nLine 2\rLine 3  ";
    expect(sanitizeDeckText(raw)).toBe("Hello\tWorld\nLine 2\nLine 3");
  });
});

describe("Cloud deck & pin thread Zod schemas", () => {
  it("validates plateImage allowlist and attribution provenance URLs", () => {
    expect(CloudDeckPlateImageSchema.safeParse("/exhibits/dna-replication.svg").success).toBe(true);
    expect(
      CloudDeckPlateImageSchema.safeParse("data:image/png;base64,iVBORw0KGgo=").success,
    ).toBe(true);
    expect(
      CloudDeckPlateImageSchema.safeParse("data:image/svg+xml;charset=utf-8,<svg></svg>").success,
    ).toBe(true);
    expect(CloudDeckPlateImageSchema.safeParse("javascript:alert(1)").success).toBe(false);
    expect(CloudDeckPlateImageSchema.safeParse("https://cdn.example/img.png").success).toBe(false);
    expect(CloudDeckPlateImageSchema.safeParse("data:text/html,<script>1</script>").success).toBe(
      false,
    );
    expect(
      CloudDeckPlateImageSchema.safeParse(
        `data:image/png;base64,${"A".repeat(220_000)}`,
      ).success,
    ).toBe(false);

    expect(
      CloudDeckAttributionSchema.safeParse({
        author: "NASA",
        license: "Public Domain",
        date: "2022-07-12",
        sourceUrl: "https://science.nasa.gov/mission/webb/optics/",
      }).success,
    ).toBe(true);
    expect(
      CloudDeckAttributionSchema.safeParse({
        author: "NASA",
        license: "Public Domain",
        date: "2022-07-12",
        sourceUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      CloudDeckAttributionSchema.safeParse({
        author: "NASA",
        license: "Public Domain",
        date: "2022-07-12",
        sourceUrl: "ftp://example.com/file",
      }).success,
    ).toBe(false);
  });

  it("validates pin defaults, coordinate bounds, and origin enums", () => {
    for (const origin of ["builtin", "manual", "auto_pdf", "auto_svg", "auto_raster"] as const) {
      expect(PinOriginSchema.parse(origin)).toBe(origin);
    }

    const minimalPin = CloudDeckPinSchema.parse({
      id: "pin_alpha_1",
      index: 1,
      x: 0.5,
      y: 0.5,
      title: "Core",
      summary: "Center region",
      signingScript: "This center region highlights the main structure.",
    });
    expect(minimalPin.radius).toBe(0.13);
    expect(minimalPin.pageNumber).toBe(1);
    expect(minimalPin.origin).toBe("manual");
    expect(minimalPin.glossaryTerms).toEqual([]);
    expect(minimalPin.annotations).toEqual([]);

    expect(CloudDeckPinSchema.safeParse(makeValidPin({ x: 0.05 })).success).toBe(false);
    expect(CloudDeckPinSchema.safeParse(makeValidPin({ y: 0.95 })).success).toBe(false);
    expect(CloudDeckPinSchema.safeParse(makeValidPin({ id: "bad id!" })).success).toBe(false);
    expect(CloudDeckPinSchema.safeParse(makeValidPin({ index: 41 })).success).toBe(false);
  });

  it("validates CloudDeckPayloadSchema defaults and caps", () => {
    const parsed = CloudDeckPayloadSchema.parse(makeValidDeck());
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.pins).toHaveLength(1);

    // Reject empty pins array and > 40 pins
    expect(CloudDeckPayloadSchema.safeParse(makeValidDeck({ pins: [] })).success).toBe(false);
    const tooManyPins = Array.from({ length: 41 }, (_, i) =>
      makeValidPin({ id: `pin_${i + 1}`, index: Math.min(i + 1, 40) }),
    );
    expect(CloudDeckPayloadSchema.safeParse(makeValidDeck({ pins: tooManyPins })).success).toBe(
      false,
    );

    // Reject > 60 glossary terms
    const tooManyGlossary = Array.from({ length: 61 }, (_, i) => `Term ${i + 1}`);
    expect(
      CloudDeckPayloadSchema.safeParse(makeValidDeck({ glossary: tooManyGlossary })).success,
    ).toBe(false);

    // Reject invalid slug
    expect(CloudDeckPayloadSchema.safeParse(makeValidDeck({ slug: "Invalid Slug!" })).success).toBe(
      false,
    );
  });

  it("validates POST /api/decks, GET /api/decks/:id, POST /api/decks/:id/threads, and .sightline.json schemas", () => {
    for (const role of ["deaf_signer", "hearing_partner", "curator"] as const) {
      expect(ThreadAuthorRoleSchema.parse(role)).toBe(role);
    }
    for (const mod of ["slr_live", "slr_gaze", "asr_voice", "typed_reply", "curated"] as const) {
      expect(ThreadSourceModalitySchema.parse(mod)).toBe(mod);
    }

    const seed = InitialThreadSeedSchema.parse({
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Deaf Visitor",
      bodyText: "Why is beryllium coated in gold instead of silver?",
      aslGlossHint: "WHY BERYLLIUM GOLD COAT NOT SILVER",
      sourceModality: "slr_live",
    });
    expect(seed.language).toBe("en");
    expect(seed.slgSigned).toBe(false);

    const createReq = CreateDeckRequestSchema.parse({
      deckId: "deck_a1b2c3d4e5f6",
      deck: makeValidDeck(),
      initialThreads: [seed],
    });
    expect(createReq.initialThreads).toHaveLength(1);

    // Reject > 50 initialThreads
    expect(
      CreateDeckRequestSchema.safeParse({
        deck: makeValidDeck(),
        initialThreads: Array.from({ length: 51 }, () => seed),
      }).success,
    ).toBe(false);

    const createRes = CreateDeckResponseSchema.parse({
      deckId: "deck_a1b2c3d4e5f6",
      sharePath: "/?deck=deck_a1b2c3d4e5f6",
      payloadBytes: 2048,
      threadCount: 1,
      forked: false,
      createdAtMs: 1796161130000,
      updatedAtMs: 1796161130000,
    });
    expect(createRes.sharePath).toBe("/?deck=deck_a1b2c3d4e5f6");

    const threadMsg = PinThreadMessageSchema.parse({
      threadId: "thr_a1b2c3d4e5f6",
      deckId: "deck_a1b2c3d4e5f6",
      pinId: "pin-1",
      authorRole: "hearing_partner",
      authorLabel: "Museum Docent",
      language: "en",
      bodyText: "Gold reflects mid-infrared wavelengths far more efficiently than silver.",
      aslGlossHint: null,
      sourceModality: "typed_reply",
      slgSigned: true,
      createdAtMs: 1796161140000,
    });
    expect(threadMsg.slgSigned).toBe(true);

    const getRes = GetDeckResponseSchema.parse({
      deckId: "deck_a1b2c3d4e5f6",
      deck: makeValidDeck(),
      threads: [threadMsg],
      createdAtMs: 1796161130000,
      updatedAtMs: 1796161140000,
    });
    expect(getRes.threads).toHaveLength(1);

    expect(
      CreatePinThreadRequestSchema.parse({
        pinId: "pin-1",
        authorRole: "curator",
        authorLabel: "Curator",
        language: "es",
        bodyText: "El oro refleja el infrarrojo cercano y medio.",
        sourceModality: "curated",
        slgSigned: false,
      }).language,
    ).toBe("es");

    expect(
      CreatePinThreadResponseSchema.parse({
        thread: threadMsg,
        deckThreadCount: 1,
      }).deckThreadCount,
    ).toBe(1);

    const deckFile = SightlineDeckFileSchema.parse({
      format: "sightline-deck",
      schemaVersion: 2,
      exportedAtIso: "2026-12-25T12:00:00Z",
      deck: makeValidDeck(),
      threads: [
        {
          ...seed,
          threadId: "thr_local_1",
          createdAtMs: 1796161140000,
        },
      ],
    });
    expect(deckFile.format).toBe("sightline-deck");
    expect(deckFile.threads).toHaveLength(1);
  });

  it("validates cryptographic editToken on CreateDeckRequestSchema and CreateDeckResponseSchema without exposing it on GetDeckResponseSchema", () => {
    const validToken = `edt_${"0123456789abcdef".repeat(4)}`;

    const reqWithToken = CreateDeckRequestSchema.parse({
      deckId: "deck_a1b2c3d4e5f6",
      editToken: validToken,
      deck: makeValidDeck(),
    });
    expect(reqWithToken.editToken).toBe(validToken);

    // Mismatched or empty editToken passes request schema so server cleanly forks
    expect(
      CreateDeckRequestSchema.safeParse({
        deckId: "deck_a1b2c3d4e5f6",
        editToken: "wrong-token",
        deck: makeValidDeck(),
      }).success,
    ).toBe(true);
    expect(
      CreateDeckRequestSchema.safeParse({
        deckId: "deck_a1b2c3d4e5f6",
        editToken: "x".repeat(201),
        deck: makeValidDeck(),
      }).success,
    ).toBe(false);

    // Response schema validates 32-byte edt_ token when issued on create/fork
    const createdWithToken = CreateDeckResponseSchema.parse({
      deckId: "deck_a1b2c3d4e5f6",
      sharePath: "/?deck=deck_a1b2c3d4e5f6",
      payloadBytes: 2048,
      threadCount: 0,
      forked: false,
      editToken: validToken,
      createdAtMs: 1796161130000,
      updatedAtMs: 1796161130000,
    });
    expect(createdWithToken.editToken).toBe(validToken);

    // Malformed response editToken is rejected
    expect(
      CreateDeckResponseSchema.safeParse({
        deckId: "deck_a1b2c3d4e5f6",
        sharePath: "/?deck=deck_a1b2c3d4e5f6",
        payloadBytes: 2048,
        threadCount: 0,
        forked: false,
        editToken: "edt_too_short",
        createdAtMs: 1796161130000,
        updatedAtMs: 1796161130000,
      }).success,
    ).toBe(false);

    // GetDeckResponseSchema strips/never models editToken
    const getRes = GetDeckResponseSchema.parse({
      deckId: "deck_a1b2c3d4e5f6",
      deck: makeValidDeck(),
      threads: [],
      editToken: validToken,
      createdAtMs: 1796161130000,
      updatedAtMs: 1796161130000,
    });
    expect("editToken" in getRes).toBe(false);
  });
});
