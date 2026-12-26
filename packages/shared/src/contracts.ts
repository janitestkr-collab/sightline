import { z } from "zod";
import {
  DEMO_BUDGET_POLICY,
  HEX_COLOR_REGEX,
  LANGUAGE_TAG_REGEX,
  OPAQUE_RESOURCE_ID_REGEX,
  SIGN_SPEAK_AVATARS,
  SIGN_SPEAK_MODELS,
} from "./constants.js";

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).byteLength;

// ---------------------------------------------------------------------------
// Shared Primitives
// ---------------------------------------------------------------------------

export const ModalitySchema = z.enum(["slr", "slg", "asr"]);
export type Modality = z.infer<typeof ModalitySchema>;

export const AvatarIdSchema = z.enum(SIGN_SPEAK_AVATARS);

export const SlgBackgroundSchema = z.enum(["transparent", "solid"]);
export type SlgBackground = z.infer<typeof SlgBackgroundSchema>;

export const EagernessSchema = z.enum(["eager", "balanced", "patient"]);
export type Eagerness = z.infer<typeof EagernessSchema>;

export const VoiceSchema = z.enum(["default-female", "default-male"]);
export type VoiceId = z.infer<typeof VoiceSchema>;

export const JobStatusSchema = z.enum([
  "queued",
  "in_progress",
  "completed",
  "failed",
  "canceled",
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const ContinuousSegmentStatusSchema = z.enum([
  "tentative",
  "finalizing",
  "final",
]);
export type ContinuousSegmentStatus = z.infer<typeof ContinuousSegmentStatusSchema>;

export const IceServerSchema = z.object({
  urls: z.union([z.string(), z.array(z.string())]),
  username: z.string().optional(),
  credential: z.string().optional(),
});
export type IceServerConfig = z.infer<typeof IceServerSchema>;

export const ApiErrorBodySchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  param: z.string().nullable().optional(),
  allowByok: z.boolean().optional(),
  retryAfterSec: z.number().nonnegative().nullable().optional(),
  requestId: z.string().nullable().optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export const ApiErrorResponseSchema = z.object({
  error: ApiErrorBodySchema,
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

// ---------------------------------------------------------------------------
// 1. POST /api/realtime/session
// ---------------------------------------------------------------------------

export const RealtimeSessionRequestSchema = z.object({
  modalities: z.array(ModalitySchema).min(1).max(3),
  avatar: AvatarIdSchema.default("v2-subject-2"),
  slgBackground: SlgBackgroundSchema.default("transparent"),
  slgBackgroundColor: z.string().regex(HEX_COLOR_REGEX).optional(),
  eagerness: EagernessSchema.default("balanced"),
  sadEnabled: z.boolean().default(true),
  asrHint: z.string().max(DEMO_BUDGET_POLICY.ASR_HINT_MAX_CHARS).optional(),
});
export type RealtimeSessionRequest = z.infer<typeof RealtimeSessionRequestSchema>;

export const LockedRealtimeConfigSchema = z.object({
  modalities: z.array(ModalitySchema).min(1),
  slr: z
    .object({
      model: z.literal(SIGN_SPEAK_MODELS.SLR_GLANCE),
      fps: z.literal(30),
      continuous: z.boolean().optional(),
      eagerness: EagernessSchema.optional(),
      interim: z.object({
        model: z.literal(SIGN_SPEAK_MODELS.SLR_GLIMPSE),
        rate_hz: z.literal(3),
      }),
      sign_activity_detection: z
        .object({
          enabled: z.boolean(),
          autotrigger: z.boolean(),
        })
        .optional(),
    })
    .optional(),
  slg: z
    .object({
      model: z.literal(SIGN_SPEAK_MODELS.SLG_DEFAULT),
      avatar: AvatarIdSchema,
      quality: z.literal("fast"),
      fps: z.literal(20),
      discourse_management: z.literal(true),
      background: SlgBackgroundSchema,
      background_color: z.string().regex(HEX_COLOR_REGEX).optional(),
    })
    .optional(),
  asr: z
    .object({
      model: z.literal(SIGN_SPEAK_MODELS.ASR_DEFAULT),
      hint: z.string().max(DEMO_BUDGET_POLICY.ASR_HINT_MAX_CHARS).optional(),
    })
    .optional(),
});
export type LockedRealtimeConfig = z.infer<typeof LockedRealtimeConfigSchema>;

export const RealtimeSessionResponseSchema = z.object({
  clientSecret: z.string().min(1),
  expiresAt: z.number().int().positive(),
  iceServers: z.array(IceServerSchema),
  maxDurationSec: z.number().int().positive(),
  idleTimeoutSec: z.number().int().positive(),
  sessionLeaseId: z.string().min(1),
  lockedConfig: LockedRealtimeConfigSchema,
  budget: z.object({
    ipCreditsUsed: z.number().nonnegative(),
    ipCreditsCap: z.number().positive(),
    mode: z.enum(["demo", "byok"]),
  }),
  betaMode: z
    .object({
      continuous: z.boolean(),
      sad: z.boolean(),
    })
    .optional(),
});
export type RealtimeSessionResponse = z.infer<typeof RealtimeSessionResponseSchema>;

// ---------------------------------------------------------------------------
// 2. POST /api/realtime/register
// ---------------------------------------------------------------------------

export const RealtimeRegisterRequestSchema = z.object({
  sessionLeaseId: z.string().min(1).max(128),
  callId: z.string().min(1).max(256),
});
export type RealtimeRegisterRequest = z.infer<typeof RealtimeRegisterRequestSchema>;

export const RealtimeRegisterResponseSchema = z.object({
  registered: z.literal(true),
  serverKillAt: z.number().int().positive(),
});
export type RealtimeRegisterResponse = z.infer<typeof RealtimeRegisterResponseSchema>;

// ---------------------------------------------------------------------------
// 3. POST /api/realtime/hangup
// ---------------------------------------------------------------------------

export const RealtimeHangupRequestSchema = z.object({
  sessionLeaseId: z.string().min(1).max(128),
  callId: z.string().min(1).max(256).optional(),
  reportedInputSeconds: z.number().nonnegative().max(14_400).optional(),
  reportedSlgSeconds: z.number().nonnegative().max(14_400).optional(),
});
export type RealtimeHangupRequest = z.infer<typeof RealtimeHangupRequestSchema>;

export const RealtimeHangupResponseSchema = z.object({
  ended: z.literal(true),
});
export type RealtimeHangupResponse = z.infer<typeof RealtimeHangupResponseSchema>;

// ---------------------------------------------------------------------------
// 4. POST /api/files
// ---------------------------------------------------------------------------

export const FileUploadResponseSchema = z.object({
  fileId: z
    .string()
    .regex(
      OPAQUE_RESOURCE_ID_REGEX,
      "fileId must be 3-128 characters using letters, digits, underscores, or hyphens.",
    ),
  status: z.literal("ready"),
  durationSec: z.number().nonnegative().nullable(),
  mimeType: z.string().nullable(),
});
export type FileUploadResponse = z.infer<typeof FileUploadResponseSchema>;

// ---------------------------------------------------------------------------
// 5 & 6. POST /api/translations, GET /api/translations/:id, POST /:id/cancel
// ---------------------------------------------------------------------------

export const CreateTranslationRequestSchema = z.object({
  fileId: z
    .string()
    .regex(
      OPAQUE_RESOURCE_ID_REGEX,
      "fileId must be 3-128 characters using letters, digits, underscores, or hyphens.",
    ),
  hint: z.string().max(1_000).optional(),
  responseFormat: z.enum(["json", "vtt"]).default("json"),
  idempotencyKey: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[\x21-\x7E]+$/)
    .optional(),
  durationSec: z.number().positive().max(14_400).optional(),
});
export type CreateTranslationRequest = z.infer<typeof CreateTranslationRequestSchema>;

export const CreateTranslationResponseSchema = z.object({
  id: z.string().min(1),
  status: JobStatusSchema,
  model: z.string().min(1),
});
export type CreateTranslationResponse = z.infer<typeof CreateTranslationResponseSchema>;

export const TranslationSegmentSchema = z.object({
  id: z.string().min(1),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string(),
});
export type TranslationSegment = z.infer<typeof TranslationSegmentSchema>;

export const TranslationStatusResponseSchema = z.object({
  id: z.string().min(1),
  status: JobStatusSchema,
  text: z.string().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  segments: z.array(TranslationSegmentSchema),
  captionFileUrl: z.string().url().nullable(),
  usage: z
    .object({
      inputSeconds: z.number().nonnegative(),
    })
    .nullable(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .nullable()
    .optional(),
});
export type TranslationStatusResponse = z.infer<typeof TranslationStatusResponseSchema>;

export const CancelTranslationResponseSchema = z.object({
  id: z.string().min(1),
  status: z.literal("canceled"),
});
export type CancelTranslationResponse = z.infer<typeof CancelTranslationResponseSchema>;

// ---------------------------------------------------------------------------
// 7. POST /api/speech
// ---------------------------------------------------------------------------

export const SpeechSegmentSchema = z
  .object({
    text: z.string().min(1),
    start: z.number().nonnegative(),
    end: z.number().nonnegative(),
  })
  .refine((seg) => seg.end >= seg.start, {
    message: "Segment end time must be greater than or equal to start time.",
  });
export type SpeechSegment = z.infer<typeof SpeechSegmentSchema>;

const SpeechInputOnlySchema = z
  .object({
    input: z.string().min(1).max(DEMO_BUDGET_POLICY.TTS_MAX_INPUT_CHARS),
    segments: z.undefined().optional(),
    voice: VoiceSchema.default("default-female"),
    language: z.string().regex(LANGUAGE_TAG_REGEX).default("en"),
  })
  .strict();

const SpeechSegmentsOnlySchema = z
  .object({
    input: z.undefined().optional(),
    segments: z
      .array(SpeechSegmentSchema)
      .min(1)
      .max(DEMO_BUDGET_POLICY.TTS_MAX_SEGMENTS)
      .refine(
        (items) =>
          items.reduce((sum, item) => sum + item.text.length, 0) <=
          DEMO_BUDGET_POLICY.TTS_MAX_SEGMENTS_TOTAL_CHARS,
        {
          message: `Total characters across segments must not exceed ${DEMO_BUDGET_POLICY.TTS_MAX_SEGMENTS_TOTAL_CHARS}.`,
        },
      ),
    voice: VoiceSchema.default("default-female"),
    language: z.string().regex(LANGUAGE_TAG_REGEX).default("en"),
  })
  .strict();

export const SpeechRequestSchema = z.union([
  SpeechInputOnlySchema,
  SpeechSegmentsOnlySchema,
]);
export type SpeechRequest = z.infer<typeof SpeechRequestSchema>;

// ---------------------------------------------------------------------------
// 8. POST /api/text-translate ($0 Unmetered)
// ---------------------------------------------------------------------------

export const TextTranslateRequestSchema = z.object({
  text: z
    .string()
    .min(1)
    .refine((val) => utf8ByteLength(val) <= DEMO_BUDGET_POLICY.TEXT_TRANSLATE_MAX_UTF8_BYTES, {
      message: `Text must not exceed ${DEMO_BUDGET_POLICY.TEXT_TRANSLATE_MAX_UTF8_BYTES} UTF-8 bytes.`,
    }),
  targetLanguage: z.string().regex(LANGUAGE_TAG_REGEX),
  sourceLanguage: z.string().regex(LANGUAGE_TAG_REGEX).optional(),
});
export type TextTranslateRequest = z.infer<typeof TextTranslateRequestSchema>;

export const TextTranslateResponseSchema = z.object({
  text: z.string(),
  sourceLanguage: z.string(),
  targetLanguage: z.string(),
});
export type TextTranslateResponse = z.infer<typeof TextTranslateResponseSchema>;

// ---------------------------------------------------------------------------
// 9. POST /api/feedback ($0 SLR-only)
// ---------------------------------------------------------------------------

export const FeedbackSourceSchema = z.enum([
  "slr_realtime",
  "slr_batch",
  "asr_realtime",
  "asr_batch",
]);
export type FeedbackSource = z.infer<typeof FeedbackSourceSchema>;

export function isFeedbackSourceEligible(source: FeedbackSource): boolean {
  return source === "slr_realtime" || source === "slr_batch";
}

export const FeedbackRequestSchema = z.object({
  segmentId: z.string().min(1).max(256),
  source: FeedbackSourceSchema,
  rating: z.enum(["good", "bad"]),
  correction: z.string().max(4_000).optional(),
  comment: z.string().max(DEMO_BUDGET_POLICY.FEEDBACK_MAX_COMMENT_CHARS).optional(),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequestSchema>;

export const FeedbackResponseSchema = z.object({
  accepted: z.literal(true),
  segmentId: z.string().min(1),
});
export type FeedbackResponse = z.infer<typeof FeedbackResponseSchema>;

// ---------------------------------------------------------------------------
// 10. GET /api/usage-summary & GET /api/catalog
// ---------------------------------------------------------------------------

export const UsageSummaryResponseSchema = z.object({
  demoWindow: z.object({
    dailyCapCr: z.number().nonnegative(),
    dailyUsedCr: z.number().nonnegative(),
    ipCapCr: z.number().nonnegative(),
    ipUsedCr: z.number().nonnegative(),
    activeSessions: z.number().int().nonnegative(),
    maxSessions: z.number().int().positive(),
    judgingReserveCr: z.number().nonnegative(),
    totalUsedCr: z.number().nonnegative(),
  }),
  accountRolling30d: z.object({
    inputSecondsUsed: z.number().nonnegative(),
    inputSecondsCap: z.number().positive(),
    creditsUsed: z.number().nonnegative(),
    creditsBudget: z.number().positive(),
    source: z.enum(["upstream", "estimated"]),
  }),
  signSpeakKeyConfigured: z.boolean().optional(),
});
export type UsageSummaryResponse = z.infer<typeof UsageSummaryResponseSchema>;

export const CatalogModelSchema = z.object({
  id: z.string(),
  modality: z.string(),
  status: z.string().optional(),
  realtime: z.boolean().optional(),
});

export const CatalogAvatarSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  previewUrl: z.string().nullable().optional(),
  custom: z.boolean().optional(),
});

export const CatalogLanguageSchema = z.object({
  code: z.string(),
  kind: z.string().optional(),
  name: z.string().optional(),
});

export const CatalogResponseSchema = z.object({
  models: z.array(CatalogModelSchema),
  avatars: z.array(CatalogAvatarSchema),
  languages: z.array(CatalogLanguageSchema),
  fetchedAt: z.number().int().positive(),
  source: z.enum(["upstream", "fallback"]),
});
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;

// ---------------------------------------------------------------------------
// Sign-Speak WebRTC DataChannel Events ("sign-speak-events")
// ---------------------------------------------------------------------------

export const ClientRealtimeEventSchema = z.discriminatedUnion("type", [
  z.object({
    event_id: z.string().min(1),
    type: z.literal("slr.start"),
    preroll_frames: z.number().int().nonnegative().optional(),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("slr.stop"),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("slg.render"),
    text: z.string().min(1).max(10_000),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("slg.cancel"),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("slg.disable"),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("slg.enable"),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("asr.mute"),
  }),
  z.object({
    event_id: z.string().min(1),
    type: z.literal("asr.unmute"),
  }),
]);
export type ClientRealtimeEvent = z.infer<typeof ClientRealtimeEventSchema>;

export const RealtimeSlrSegmentSchema = z.object({
  id: z.string().min(1),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string(),
  status: ContinuousSegmentStatusSchema.optional(),
});
export type RealtimeSlrSegment = z.infer<typeof RealtimeSlrSegmentSchema>;

export const RealtimeAsrSegmentSchema = z.object({
  id: z.string().min(1),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string(),
});
export type RealtimeAsrSegment = z.infer<typeof RealtimeAsrSegmentSchema>;

const RealtimeSessionSnapshotSchema = z.object({
  id: z.string(),
  object: z.string().optional(),
  status: z.string().optional(),
  created_at: z.number().optional(),
  expires_at: z.number().nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const ServerRealtimeEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.created"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    session: RealtimeSessionSnapshotSchema.optional(),
  }),
  z.object({
    type: z.literal("session.waiting"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    queue_position: z.number().int().positive().nullable(),
  }),
  z.object({
    type: z.literal("session.admitted"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    session: RealtimeSessionSnapshotSchema.optional(),
  }),
  z.object({
    type: z.literal("session.ended"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    reason: z.enum([
      "hung_up",
      "expired",
      "waiting_timeout",
      "quota_exceeded",
      "worker_error",
    ]),
  }),
  z.object({
    type: z.literal("slr.started"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("slr.stopped"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("slr.transcript.delta"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    item_id: z.string(),
    model: z.string().optional(),
    text: z.string(),
    segments: z.array(RealtimeSlrSegmentSchema).default([]),
  }),
  z.object({
    type: z.literal("slr.transcript.done"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    item_id: z.string(),
    model: z.string().optional(),
    text: z.string(),
    segments: z.array(RealtimeSlrSegmentSchema).default([]),
    confidence: z.number().nullable().optional(),
  }),
  z.object({
    type: z.literal("sign_activity_detection.activity"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    state: z.enum(["signing", "idle"]),
  }),
  z.object({
    type: z.literal("hotsign.activity"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    state: z.enum(["signing", "idle"]),
  }),
  z.object({
    type: z.literal("slg.render.started"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    item_id: z.string(),
    text: z.string(),
  }),
  z.object({
    type: z.literal("slg.render.done"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    item_id: z.string(),
    status: z.enum(["completed", "canceled"]),
  }),
  z.object({
    type: z.literal("slg.canceled"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("slg.disabled"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("slg.enabled"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("asr.transcript.delta"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    item_id: z.string(),
    text: z.string(),
    segments: z.array(RealtimeAsrSegmentSchema).default([]),
  }),
  z.object({
    type: z.literal("asr.transcript.done"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    item_id: z.string(),
    text: z.string(),
    segments: z.array(RealtimeAsrSegmentSchema).default([]),
  }),
  z.object({
    type: z.literal("asr.muted"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("asr.unmuted"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("usage.update"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    usage: z.object({
      input_seconds: z.number().nonnegative(),
    }),
  }),
  z.object({
    type: z.literal("error"),
    event_id: z.string().optional(),
    client_event_id: z.string().nullable().optional(),
    fatal: z.boolean().default(false),
    error: z.object({
      type: z.string().optional(),
      code: z.string(),
      message: z.string(),
      param: z.string().nullable().optional(),
    }),
  }),
]);
export type ServerRealtimeEvent = z.infer<typeof ServerRealtimeEventSchema>;
