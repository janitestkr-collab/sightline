import { z } from "zod";
import {
  BUILTIN_PLATE_PATH_REGEX,
  DECK_EDIT_TOKEN_REGEX,
  DECK_ID_REGEX,
  DECK_STORAGE_POLICY,
  LANGUAGE_TAG_REGEX,
  SAFE_DATA_IMAGE_PREFIX_REGEX,
  THREAD_ID_REGEX,
} from "./constants.js";

/** Strip ASCII control chars except \n and \t, collapse stray \r. */
export function sanitizeDeckText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
}

export const PinOriginSchema = z.enum([
  "builtin",
  "manual",
  "auto_pdf",
  "auto_svg",
  "auto_raster",
]);
export type PinOrigin = z.infer<typeof PinOriginSchema>;

export const ThreadAuthorRoleSchema = z.enum([
  "deaf_signer",
  "hearing_partner",
  "curator",
]);
export type ThreadAuthorRole = z.infer<typeof ThreadAuthorRoleSchema>;

export const ThreadSourceModalitySchema = z.enum([
  "slr_live",
  "slr_gaze",
  "asr_voice",
  "typed_reply",
  "curated",
]);
export type ThreadSourceModality = z.infer<typeof ThreadSourceModalitySchema>;

export const CloudDeckPinAnnotationSchema = z.object({
  id: z.string().min(1).max(80),
  createdAt: z.string().min(1).max(64),
  glanceText: z.string().max(1_200),
  gazeText: z.string().max(1_200).optional(),
  activeText: z.string().min(1).max(1_200),
  status: z.enum([
    "glance",
    "refining",
    "gaze_ready",
    "gaze_accepted",
    "gaze_reverted",
  ]),
});
export type CloudDeckPinAnnotation = z.infer<typeof CloudDeckPinAnnotationSchema>;

export const CloudDeckPinSchema = z.object({
  id: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/),
  index: z.number().int().min(1).max(DECK_STORAGE_POLICY.MAX_PINS_PER_DECK),
  x: z.number().min(0.06).max(0.94),
  y: z.number().min(0.06).max(0.94),
  radius: z.number().min(0.08).max(0.24).default(0.13),
  pageNumber: z.number().int().min(1).max(200).default(1),
  origin: PinOriginSchema.default("manual"),
  confidence: z.number().min(0).max(1).optional(),
  title: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_PIN_TITLE_CHARS),
  summary: z.string().max(DECK_STORAGE_POLICY.MAX_PIN_SUMMARY_CHARS),
  signingScript: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_PIN_SCRIPT_CHARS),
  metricsLabel: z.string().max(80).optional(),
  glossaryTerms: z.array(z.string().min(1).max(64)).max(16).default([]),
  manualAvatarAnchor: z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
    })
    .nullable()
    .optional(),
  annotations: z.array(CloudDeckPinAnnotationSchema).max(10).default([]),
});
export type CloudDeckPin = z.infer<typeof CloudDeckPinSchema>;

export const CloudDeckAttributionSchema = z.object({
  author: z.string().min(1).max(120),
  license: z.string().min(1).max(120),
  date: z.string().min(1).max(32),
  sourceUrl: z
    .string()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "Only http(s) provenance URLs allowed.")
    .optional(),
});
export type CloudDeckAttribution = z.infer<typeof CloudDeckAttributionSchema>;

export const CloudDeckPlateImageSchema = z
  .string()
  .min(1)
  .max(220_000)
  .refine(
    (val) =>
      BUILTIN_PLATE_PATH_REGEX.test(val) || SAFE_DATA_IMAGE_PREFIX_REGEX.test(val),
    {
      message:
        "plateImage must be a built-in /exhibits/* asset path or a safe PNG/JPEG/WEBP/SVG data URI.",
    },
  );

export const CloudDeckPayloadSchema = z.object({
  schemaVersion: z.literal(2).default(2),
  slug: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  shortLabel: z.string().min(1).max(32),
  title: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_TITLE_CHARS),
  subtitle: z.string().max(DECK_STORAGE_POLICY.MAX_SUBTITLE_CHARS).default(""),
  sourceKind: z.enum(["builtin", "custom"]).default("custom"),
  plateImage: CloudDeckPlateImageSchema,
  plateAlt: z.string().min(1).max(300),
  aspectWidth: z.number().int().min(100).max(4096).default(1600),
  aspectHeight: z.number().int().min(100).max(4096).default(900),
  pageCount: z.number().int().min(1).max(200).default(1),
  currentPage: z.number().int().min(1).max(200).default(1),
  extractedText: z
    .string()
    .max(DECK_STORAGE_POLICY.MAX_EXTRACTED_TEXT_CHARS)
    .optional(),
  attribution: CloudDeckAttributionSchema,
  glossary: z
    .array(z.string().min(1).max(64))
    .max(DECK_STORAGE_POLICY.MAX_GLOSSARY_TERMS)
    .default([]),
  pins: z
    .array(CloudDeckPinSchema)
    .min(1)
    .max(DECK_STORAGE_POLICY.MAX_PINS_PER_DECK),
});
export type CloudDeckPayload = z.infer<typeof CloudDeckPayloadSchema>;

export const PinThreadMessageSchema = z.object({
  threadId: z.string().regex(THREAD_ID_REGEX),
  deckId: z.string().regex(DECK_ID_REGEX),
  pinId: z.string().min(1).max(80),
  authorRole: ThreadAuthorRoleSchema,
  authorLabel: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_AUTHOR_LABEL_CHARS),
  language: z.string().regex(LANGUAGE_TAG_REGEX).default("en"),
  bodyText: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_THREAD_BODY_CHARS),
  aslGlossHint: z
    .string()
    .max(DECK_STORAGE_POLICY.MAX_ASL_GLOSS_HINT_CHARS)
    .nullable()
    .optional(),
  sourceModality: ThreadSourceModalitySchema,
  slgSigned: z.boolean().default(false),
  createdAtMs: z.number().int().positive(),
});
export type PinThreadMessage = z.infer<typeof PinThreadMessageSchema>;

export const InitialThreadSeedSchema = z.object({
  pinId: z.string().min(1).max(80),
  authorRole: ThreadAuthorRoleSchema,
  authorLabel: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_AUTHOR_LABEL_CHARS),
  language: z.string().regex(LANGUAGE_TAG_REGEX).default("en"),
  bodyText: z.string().min(1).max(DECK_STORAGE_POLICY.MAX_THREAD_BODY_CHARS),
  aslGlossHint: z
    .string()
    .max(DECK_STORAGE_POLICY.MAX_ASL_GLOSS_HINT_CHARS)
    .nullable()
    .optional(),
  sourceModality: ThreadSourceModalitySchema,
  slgSigned: z.boolean().default(false),
});
export type InitialThreadSeed = z.infer<typeof InitialThreadSeedSchema>;

// POST /api/decks
export const CreateDeckRequestSchema = z.object({
  deckId: z.string().regex(DECK_ID_REGEX).optional(),
  editToken: z.string().max(200).optional(),
  deck: CloudDeckPayloadSchema,
  initialThreads: z.array(InitialThreadSeedSchema).max(50).optional(),
});
export type CreateDeckRequest = z.infer<typeof CreateDeckRequestSchema>;

export const CreateDeckResponseSchema = z.object({
  deckId: z.string().regex(DECK_ID_REGEX),
  sharePath: z.string().min(1),
  payloadBytes: z.number().int().positive(),
  threadCount: z.number().int().nonnegative(),
  forked: z.boolean(),
  editToken: z.string().regex(DECK_EDIT_TOKEN_REGEX).optional(),
  createdAtMs: z.number().int().positive(),
  updatedAtMs: z.number().int().positive(),
});
export type CreateDeckResponse = z.infer<typeof CreateDeckResponseSchema>;

// GET /api/decks/:id
export const GetDeckResponseSchema = z.object({
  deckId: z.string().regex(DECK_ID_REGEX),
  deck: CloudDeckPayloadSchema,
  threads: z.array(PinThreadMessageSchema),
  createdAtMs: z.number().int().positive(),
  updatedAtMs: z.number().int().positive(),
});
export type GetDeckResponse = z.infer<typeof GetDeckResponseSchema>;

// POST /api/decks/:id/threads
export const CreatePinThreadRequestSchema = InitialThreadSeedSchema;
export type CreatePinThreadRequest = z.infer<typeof CreatePinThreadRequestSchema>;

export const CreatePinThreadResponseSchema = z.object({
  thread: PinThreadMessageSchema,
  deckThreadCount: z.number().int().positive(),
});
export type CreatePinThreadResponse = z.infer<typeof CreatePinThreadResponseSchema>;

// Local & downloadable .sightline.json Deck File Format (Schema v2)
export const SightlineDeckFileSchema = z.object({
  format: z.literal("sightline-deck"),
  schemaVersion: z.literal(2),
  exportedAtIso: z.string().min(1),
  deck: CloudDeckPayloadSchema,
  threads: z
    .array(
      InitialThreadSeedSchema.extend({
        threadId: z.string().min(1).max(80).optional(),
        createdAtMs: z.number().int().positive().optional(),
      }),
    )
    .max(DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK)
    .default([]),
});
export type SightlineDeckFile = z.infer<typeof SightlineDeckFileSchema>;
