export const SIGN_SPEAK_API_BASE = "https://api.sign-speak.com/v1" as const;

export const SIGN_SPEAK_BETA_HEADERS = {
  SLR_CONTINUOUS: "slr-continuous",
  SIGN_ACTIVITY_DETECTION: "sign-activity-detection",
  COMBINED: "slr-continuous, sign-activity-detection",
} as const;

export const SIGN_SPEAK_MODELS = {
  SLR_GLIMPSE: "iris.5.glimpse",
  SLR_GLANCE: "iris.5.glance",
  SLR_VIEW: "iris.5.view",
  SLR_GAZE: "iris.5.gaze",
  SLG_DEFAULT: "slg.3.md",
  ASR_DEFAULT: "asr.1",
} as const;

export type SlrModelId =
  | typeof SIGN_SPEAK_MODELS.SLR_GLIMPSE
  | typeof SIGN_SPEAK_MODELS.SLR_GLANCE
  | typeof SIGN_SPEAK_MODELS.SLR_VIEW
  | typeof SIGN_SPEAK_MODELS.SLR_GAZE;

export const SIGN_SPEAK_AVATARS = [
  "v2-subject-1",
  "v2-subject-2",
  "v2-subject-3",
] as const;

export type AvatarId = (typeof SIGN_SPEAK_AVATARS)[number];

export const SUPPORTED_TRANSLATION_LANGUAGES = [
  "en",
  "es",
  "ko",
  "fr",
  "zh",
] as const;

export type SupportedTranslationLanguage =
  (typeof SUPPORTED_TRANSLATION_LANGUAGES)[number];

export const CREDIT_VALUE_USD = 0.25 as const;

/**
 * Official Sign-Speak credit rates per minute (1 credit = $0.25).
 */
export const OFFICIAL_CREDIT_RATES_PER_MIN = {
  slr: {
    batch: {
      "iris.5.glimpse": 0.2,
      "iris.5.glance": 0.5,
      "iris.5.view": 0.8,
      "iris.5.gaze": 1.2,
    },
    realtime: {
      "iris.5.glimpse": 0.3,
      "iris.5.glance": 1.0,
      "iris.5.view": 1.6,
      "iris.5.gaze": 2.4,
    },
  },
  slg: {
    batch: 1.6,
    realtime: 2.4,
  },
  asr: 0.04,
  tts: 0.12,
  slrContinuous: 0,
  signActivityDetection: 0.02,
  textTranslation: 0,
  feedback: 0,
} as const;

/**
 * Verified Sign-Speak account-level caps and grant quotas.
 */
export const ACCOUNT_LIMITS = {
  HACKATHON_GRANT_USD: 100,
  HACKATHON_GRANT_CREDITS: 400,
  ROLLING_30D_INPUT_SECONDS_CAP: 36_000,
  MAX_REALTIME_SESSIONS: 2,
  MAX_WAITING_SESSIONS: 20,
  WAITING_TIMEOUT_SEC: 600,
  ACCOUNT_RPM_LIMIT: 600,
} as const;

/**
 * Sightline BudgetGuardDO survival policy across pre-judging and judging windows.
 */
export const DEMO_BUDGET_POLICY = {
  DEV_MAX_CREDITS: 80,
  DEV_MAX_INPUT_SECONDS: 5_400,
  JUDGING_RESERVE_CREDITS: 320,
  JUDGING_RESERVE_INPUT_SECONDS: 30_600,
  JUDGING_START_DAY_UTC: "2027-01-01",
  JUDGING_END_DAY_UTC: "2027-01-05",
  JUDGING_DAILY_CREDITS_CAP: 64,
  JUDGING_DAILY_INPUT_SECONDS_CAP: 6_120,
  IP_DAILY_CREDITS_CAP: 10,
  MAX_LIVE_SESSIONS_GLOBAL: 2,
  MAX_LIVE_SESSIONS_PER_IP: 1,
  SESSION_MAX_DURATION_SEC: 120,
  SESSION_IDLE_TIMEOUT_SEC: 60,
  SERVER_KILL_ALARM_DELAY_SEC: 125,
  DEMO_MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
  DEMO_MAX_MEDIA_DURATION_SEC: 60,
  BYOK_RPM_LIMIT: 60,
  DEMO_RPM_LIMIT: 60,
  USAGE_CACHE_TTL_MS: 5 * 60 * 1000,
  CATALOG_CACHE_TTL_MS: 5 * 60 * 1000,
  TTS_MAX_INPUT_CHARS: 4_096,
  TTS_MAX_SEGMENTS: 500,
  TTS_MAX_SEGMENTS_TOTAL_CHARS: 20_000,
  TEXT_TRANSLATE_MAX_UTF8_BYTES: 10_000,
  FEEDBACK_MAX_COMMENT_CHARS: 2_000,
  GLOSSARY_MAX_CHARS: 450,
  ASR_HINT_MAX_CHARS: 500,
  SLG_SOLID_BACKDROP_HEX: "#11151e",
  SLG_THEATER_BACKDROP_HEX: "#000000",
} as const;

export const BYOK_HEADER_NAME = "X-User-Sign-Speak-Key" as const;

export const BYOK_KEY_REGEX = /^s8k_(sk|pk)_[A-Za-z0-9_-]{8,}$/;

export const OPAQUE_RESOURCE_ID_REGEX = /^[A-Za-z0-9_-]{3,128}$/;

export const LANGUAGE_TAG_REGEX = /^[A-Za-z0-9-]{2,7}$/;

export const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

export const DECK_STORAGE_POLICY = {
  /** Hard UTF-8 byte ceiling for POST /api/decks (256 KiB). */
  MAX_DECK_PAYLOAD_BYTES: 262_144,
  /** Client compaction target before uploading to POST /api/decks (240 KiB). */
  CLIENT_TARGET_PAYLOAD_BYTES: 245_760,
  /** Hard UTF-8 byte ceiling for POST /api/decks/:id/threads (8 KiB). */
  MAX_THREAD_PAYLOAD_BYTES: 8_192,
  /** Maximum spatial pins allowed in a single persisted deck. */
  MAX_PINS_PER_DECK: 40,
  /** Maximum glossary terms allowed in a single persisted deck. */
  MAX_GLOSSARY_TERMS: 60,
  /** Maximum collaborative Q&A messages per deck. */
  MAX_THREADS_PER_DECK: 200,
  /** Global LRU retention cap in DO SQLite (keeps $0 free-tier storage bounded). */
  MAX_STORED_DECKS_GLOBAL: 500,
  /** Per-IP per-minute limits in isolated deck_rate_limits table. */
  DECK_WRITE_RPM_LIMIT: 15,
  DECK_READ_RPM_LIMIT: 60,
  THREAD_WRITE_RPM_LIMIT: 20,
  /** Opportunistic retention window (minutes) for deck_rate_limits rows. */
  DECK_RATE_LIMIT_RETENTION_MINUTES: 5,
  /** Maximum deck title / text field lengths. */
  MAX_TITLE_CHARS: 140,
  MAX_SUBTITLE_CHARS: 300,
  MAX_PIN_TITLE_CHARS: 90,
  MAX_PIN_SUMMARY_CHARS: 600,
  MAX_PIN_SCRIPT_CHARS: 600,
  MAX_EXTRACTED_TEXT_CHARS: 12_000,
  MAX_THREAD_BODY_CHARS: 1_200,
  MAX_AUTHOR_LABEL_CHARS: 48,
  MAX_ASL_GLOSS_HINT_CHARS: 400,
} as const;

export const DECK_ID_REGEX = /^deck_[a-z0-9]{10,24}$/;
export const THREAD_ID_REGEX = /^thr_[a-z0-9]{10,24}$/;
export const DECK_EDIT_TOKEN_HEADER_NAME = "X-Sightline-Edit-Token" as const;
export const DECK_EDIT_TOKEN_REGEX = /^edt_[A-Za-z0-9_-]{32,128}$/;
export const BUILTIN_PLATE_PATH_REGEX =
  /^\/exhibits\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp|svg)$/i;
export const SAFE_DATA_IMAGE_PREFIX_REGEX =
  /^data:image\/(?:png|jpeg|webp|svg\+xml);(?:base64|charset=utf-8),/i;
