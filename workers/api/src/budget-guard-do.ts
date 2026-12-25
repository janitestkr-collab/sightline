import { DurableObject } from "cloudflare:workers";
import {
  ACCOUNT_LIMITS,
  DECK_STORAGE_POLICY,
  DEMO_BUDGET_POLICY,
  OFFICIAL_CREDIT_RATES_PER_MIN,
  SIGN_SPEAK_API_BASE,
  type PinThreadMessage,
  type ThreadAuthorRole,
  type ThreadSourceModality,
} from "@sightline/shared";
import type { AppEnv } from "./env.js";

export type BudgetDenialReason =
  | "rpm_limit_exceeded"
  | "ip_concurrency_limit"
  | "global_concurrency_limit"
  | "ip_daily_budget_exhausted"
  | "dev_budget_exhausted"
  | "daily_budget_exhausted"
  | "account_quota_exhausted";

export interface AcquireLeaseParams {
  ipHash: string;
  estimatedReserveCr?: number;
  nowMs?: number;
}

export type AcquireLeaseResult =
  | {
      ok: true;
      leaseId: string;
      killAtMs: number;
      ipCreditsUsed: number;
      ipCreditsCap: number;
      dailyCreditsUsed: number;
      dailyCreditsCap: number;
    }
  | {
      ok: false;
      reason: BudgetDenialReason;
      activeSessions: number;
      maxSessions: number;
      ipCreditsUsed: number;
      ipCreditsCap: number;
    };

export interface RegisterCallParams {
  leaseId: string;
  ipHash: string;
  callId: string;
  nowMs?: number;
}

export interface RegisterCallResult {
  registered: boolean;
  serverKillAt: number;
  reason?: "lease_not_found" | "call_id_mismatch";
}

export interface ReleaseLeaseParams {
  leaseId: string;
  ipHash: string;
  callId?: string;
  inputSeconds?: number;
  slgSeconds?: number;
  nowMs?: number;
}

export type ReleaseLeaseResult =
  | {
      ok: true;
      ended: true;
      callId: string | null;
      creditsRecorded: number;
    }
  | {
      ok: false;
      ended: false;
      reason: "lease_not_found" | "call_id_mismatch" | "unregistered_lease_locked";
      callId: null;
      creditsRecorded: number;
      retryAfterSec?: number;
    };

export interface ReleaseFailedMintLeaseParams {
  leaseId: string;
  ipHash: string;
}

export interface RecordUploadedFileParams {
  fileId: string;
  ipHash: string;
  durationSec: number;
  nowMs?: number;
}

export interface LookupUploadedFileParams {
  fileId: string;
  ipHash: string;
  nowMs?: number;
}

export type LookupUploadedFileResult =
  | { status: "found"; durationSec: number }
  | { status: "wrong_owner"; durationSec: null }
  | { status: "not_found"; durationSec: null };

export interface ReserveRestParams {
  ipHash: string;
  estimatedCredits: number;
  estimatedInputSeconds?: number;
  skipRpm?: boolean;
  nowMs?: number;
}

export type ReserveRestResult =
  | {
      ok: true;
      ipCreditsUsed: number;
      ipCreditsCap: number;
      dailyCreditsUsed: number;
      dailyCreditsCap: number;
    }
  | {
      ok: false;
      reason: BudgetDenialReason;
      ipCreditsUsed: number;
      ipCreditsCap: number;
    };

export interface RefundRestParams {
  ipHash: string;
  credits: number;
  inputSeconds?: number;
  nowMs?: number;
}

export interface RpmCheckResult {
  ok: boolean;
  count: number;
  limit: number;
  retryAfterSec: number;
}

export type DeckRpmKind = "deck_write" | "deck_read" | "thread_write";

export interface CheckDeckRpmParams {
  ipHash: string;
  kind: DeckRpmKind;
  limit: number;
  nowMs?: number;
}

export interface SaveDeckInitialThread {
  pinId: string;
  authorRole: ThreadAuthorRole;
  authorLabel: string;
  language: string;
  bodyText: string;
  aslGlossHint?: string | null;
  sourceModality: ThreadSourceModality;
  slgSigned: boolean;
}

export interface SaveDeckParams {
  requestedDeckId?: string;
  editToken?: string;
  slug: string;
  title: string;
  payloadJson: string;
  payloadBytes: number;
  ipHash: string;
  initialThreads?: SaveDeckInitialThread[];
  nowMs?: number;
}

export interface SaveDeckResult {
  deckId: string;
  payloadBytes: number;
  threadCount: number;
  forked: boolean;
  editToken?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface GetDeckRecordResult {
  deckId: string;
  slug: string;
  title: string;
  payloadJson: string;
  payloadBytes: number;
  createdAtMs: number;
  updatedAtMs: number;
  threads: PinThreadMessage[];
}

export interface AppendPinThreadParams {
  deckId: string;
  pinId: string;
  authorRole: ThreadAuthorRole;
  authorLabel: string;
  language: string;
  bodyText: string;
  aslGlossHint?: string | null;
  sourceModality: ThreadSourceModality;
  slgSigned: boolean;
  nowMs?: number;
}

export type AppendPinThreadResult =
  | {
      ok: true;
      thread: PinThreadMessage;
      deckThreadCount: number;
    }
  | {
      ok: false;
      reason: "deck_not_found" | "pin_not_found" | "thread_limit_reached";
    };

export interface GuardUsageSummary {
  demoWindow: {
    dailyCapCr: number;
    dailyUsedCr: number;
    ipCapCr: number;
    ipUsedCr: number;
    activeSessions: number;
    maxSessions: number;
    judgingReserveCr: number;
    totalUsedCr: number;
    totalInputSecEst: number;
  };
  usageCache: {
    fetchedAtMs: number;
    payloadJson: string;
    fresh: boolean;
  } | null;
}

interface ActiveLeaseRow {
  [key: string]: SqlStorageValue;
  lease_id: string;
  ip_hash: string;
  call_id: string | null;
  created_at_ms: number;
  kill_at_ms: number;
  floor_credits_charged: number;
  floor_input_sec_charged: number;
}

interface UploadedFileRow {
  [key: string]: SqlStorageValue;
  file_id: string;
  ip_hash: string;
  duration_sec: number;
  created_at_ms: number;
}

interface SpendAggregateRow {
  [key: string]: SqlStorageValue;
  credits: number | null;
  input_sec: number | null;
}

interface IpSpendRow {
  [key: string]: SqlStorageValue;
  credits_est: number;
  rpm_count: number;
  rpm_window_min: number;
}

interface UsageCacheRow {
  [key: string]: SqlStorageValue;
  fetched_at_ms: number;
  payload_json: string;
}

interface DeckRow {
  [key: string]: SqlStorageValue;
  deck_id: string;
  slug: string;
  title: string;
  payload_json: string;
  payload_bytes: number;
  creator_ip_hash: string;
  edit_token_hash: string | null;
  created_at_ms: number;
  updated_at_ms: number;
}

interface PinThreadRow {
  [key: string]: SqlStorageValue;
  thread_id: string;
  deck_id: string;
  pin_id: string;
  author_role: string;
  author_label: string;
  language: string;
  body_text: string;
  asl_gloss_hint: string | null;
  source_modality: string;
  slg_signed: number;
  created_at_ms: number;
}

interface DeckRateLimitRow {
  [key: string]: SqlStorageValue;
  ip_hash: string;
  window_min: number;
  deck_write_count: number;
  thread_write_count: number;
  read_count: number;
}

const MS_PER_DAY = 86_400_000;
const CLIENT_SECRET_TTL_MS = 60_000;
const UNREGISTERED_HANGUP_FLOOR_INPUT_SEC = 30;
const UNREGISTERED_HANGUP_FLOOR_CREDITS =
  Math.round(
    ((UNREGISTERED_HANGUP_FLOOR_INPUT_SEC / 60) *
      OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.glance"]) *
      1000,
  ) / 1000;
const FALLBACK_ABANDONED_SESSION_CREDITS = 1.82;
const FALLBACK_ABANDONED_SESSION_INPUT_SEC = 60;

function toDayUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function daysBetweenUtc(startDay: string, endDay: string): number {
  const startMs = Date.parse(`${startDay}T00:00:00Z`);
  const endMs = Date.parse(`${endDay}T00:00:00Z`);
  return Math.floor((endMs - startMs) / MS_PER_DAY);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (!SHA256_HEX_REGEX.test(a) || !SHA256_HEX_REGEX.test(b)) {
    return false;
  }
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: BufferSource, y: BufferSource) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(bufA, bufB);
  }
  let diff = 0;
  for (let i = 0; i < bufA.byteLength; i += 1) {
    diff |= bufA[i]! ^ bufB[i]!;
  }
  return diff === 0;
}

function extractPinIdsFromPayloadJson(payloadJson: string): Set<string> {
  try {
    const parsed = JSON.parse(payloadJson) as { pins?: Array<{ id?: unknown }> };
    if (!Array.isArray(parsed.pins)) {
      return new Set<string>();
    }
    const ids = new Set<string>();
    for (const pin of parsed.pins) {
      if (pin && typeof pin.id === "string" && pin.id.length > 0) {
        ids.add(pin.id);
      }
    }
    return ids;
  } catch {
    return new Set<string>();
  }
}

function mapPinThreadRow(row: PinThreadRow): PinThreadMessage {
  return {
    threadId: row.thread_id,
    deckId: row.deck_id,
    pinId: row.pin_id,
    authorRole: row.author_role as ThreadAuthorRole,
    authorLabel: row.author_label,
    language: row.language,
    bodyText: row.body_text,
    aslGlossHint: row.asl_gloss_hint ?? null,
    sourceModality: row.source_modality as ThreadSourceModality,
    slgSigned: Boolean(row.slg_signed),
    createdAtMs: Number(row.created_at_ms),
  };
}

export class BudgetGuardDO extends DurableObject<AppEnv> {
  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS active_leases (
          lease_id                TEXT PRIMARY KEY,
          ip_hash                 TEXT NOT NULL,
          call_id                 TEXT,
          created_at_ms           INTEGER NOT NULL,
          kill_at_ms              INTEGER NOT NULL,
          floor_credits_charged   REAL NOT NULL DEFAULT 0,
          floor_input_sec_charged REAL NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS daily_spend (
          day_utc         TEXT PRIMARY KEY,
          credits_est     REAL NOT NULL DEFAULT 0,
          input_sec_est   REAL NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS ip_daily_spend (
          day_utc         TEXT NOT NULL,
          ip_hash         TEXT NOT NULL,
          credits_est     REAL NOT NULL DEFAULT 0,
          rpm_count       INTEGER NOT NULL DEFAULT 0,
          rpm_window_min  INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (day_utc, ip_hash)
        );
        CREATE TABLE IF NOT EXISTS usage_cache (
          id              INTEGER PRIMARY KEY CHECK (id = 1),
          fetched_at_ms   INTEGER NOT NULL,
          payload_json    TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS uploaded_files (
          file_id         TEXT PRIMARY KEY,
          ip_hash         TEXT NOT NULL,
          duration_sec    REAL NOT NULL,
          created_at_ms   INTEGER NOT NULL
        );
      `);

      const leaseCols = this.ctx.storage.sql
        .exec<{ [key: string]: SqlStorageValue; name: string }>(
          "PRAGMA table_info(active_leases)",
        )
        .toArray()
        .map((c) => c.name);
      if (!leaseCols.includes("floor_credits_charged")) {
        this.ctx.storage.sql.exec(
          "ALTER TABLE active_leases ADD COLUMN floor_credits_charged REAL NOT NULL DEFAULT 0",
        );
      }
      if (!leaseCols.includes("floor_input_sec_charged")) {
        this.ctx.storage.sql.exec(
          "ALTER TABLE active_leases ADD COLUMN floor_input_sec_charged REAL NOT NULL DEFAULT 0",
        );
      }

      this.ensureDeckSchema();
    });
  }

  /**
   * Idempotently initializes and migrates the isolated cloud deck SQLite tables
   * so live DO instances upgrade from v1.1 -> v1.2 without data loss.
   */
  ensureDeckSchema(): void {
    this.ctx.storage.sql.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS decks (
        deck_id           TEXT PRIMARY KEY,
        slug              TEXT NOT NULL,
        title             TEXT NOT NULL,
        payload_json      TEXT NOT NULL,
        payload_bytes     INTEGER NOT NULL,
        creator_ip_hash   TEXT NOT NULL,
        edit_token_hash   TEXT,
        created_at_ms     INTEGER NOT NULL,
        updated_at_ms     INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_decks_updated_at
        ON decks(updated_at_ms DESC);

      CREATE TABLE IF NOT EXISTS pin_threads (
        thread_id         TEXT PRIMARY KEY,
        deck_id           TEXT NOT NULL,
        pin_id            TEXT NOT NULL,
        author_role       TEXT NOT NULL CHECK (author_role IN ('deaf_signer', 'hearing_partner', 'curator')),
        author_label      TEXT NOT NULL,
        language          TEXT NOT NULL DEFAULT 'en',
        body_text         TEXT NOT NULL,
        asl_gloss_hint    TEXT,
        source_modality   TEXT NOT NULL CHECK (source_modality IN ('slr_live', 'slr_gaze', 'asr_voice', 'typed_reply', 'curated')),
        slg_signed        INTEGER NOT NULL DEFAULT 0,
        created_at_ms     INTEGER NOT NULL,
        FOREIGN KEY (deck_id) REFERENCES decks(deck_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_pin_threads_deck_pin
        ON pin_threads(deck_id, pin_id, created_at_ms ASC);

      CREATE TABLE IF NOT EXISTS deck_rate_limits (
        ip_hash            TEXT PRIMARY KEY,
        window_min         INTEGER NOT NULL,
        deck_write_count   INTEGER NOT NULL DEFAULT 0,
        thread_write_count INTEGER NOT NULL DEFAULT 0,
        read_count         INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_deck_rate_limits_window
        ON deck_rate_limits(window_min);
    `);

    const deckCols = this.ctx.storage.sql
      .exec<{ [key: string]: SqlStorageValue; name: string }>(
        "PRAGMA table_info(decks)",
      )
      .toArray()
      .map((c) => c.name);
    if (!deckCols.includes("edit_token_hash")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE decks ADD COLUMN edit_token_hash TEXT",
      );
    }

    const rateLimitCols = this.ctx.storage.sql
      .exec<{ [key: string]: SqlStorageValue; name: string }>(
        "PRAGMA table_info(deck_rate_limits)",
      )
      .toArray()
      .map((c) => c.name);
    if (!rateLimitCols.includes("deck_write_count")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE deck_rate_limits ADD COLUMN deck_write_count INTEGER NOT NULL DEFAULT 0",
      );
      if (rateLimitCols.includes("write_count")) {
        this.ctx.storage.sql.exec(
          "UPDATE deck_rate_limits SET deck_write_count = write_count WHERE deck_write_count = 0 AND write_count > 0",
        );
      }
    }
    if (!rateLimitCols.includes("thread_write_count")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE deck_rate_limits ADD COLUMN thread_write_count INTEGER NOT NULL DEFAULT 0",
      );
    }
  }

  private getJudgingBounds(): { startDay: string; endDay: string } {
    return {
      startDay: this.env.JUDGING_START_DAY_UTC ?? DEMO_BUDGET_POLICY.JUDGING_START_DAY_UTC,
      endDay: this.env.JUDGING_END_DAY_UTC ?? DEMO_BUDGET_POLICY.JUDGING_END_DAY_UTC,
    };
  }

  private getSpendTotals(): { totalCredits: number; totalInputSec: number } {
    const row = this.ctx.storage.sql
      .exec<SpendAggregateRow>(
        "SELECT COALESCE(SUM(credits_est), 0) AS credits, COALESCE(SUM(input_sec_est), 0) AS input_sec FROM daily_spend",
      )
      .toArray()[0];
    return {
      totalCredits: Number(row?.credits ?? 0),
      totalInputSec: Number(row?.input_sec ?? 0),
    };
  }

  private getWindowSpend(
    clause: string,
    ...bindings: SqlStorageValue[]
  ): { credits: number; inputSec: number } {
    const row = this.ctx.storage.sql
      .exec<SpendAggregateRow>(
        `SELECT COALESCE(SUM(credits_est), 0) AS credits, COALESCE(SUM(input_sec_est), 0) AS input_sec FROM daily_spend WHERE ${clause}`,
        ...bindings,
      )
      .toArray()[0];
    return {
      credits: Number(row?.credits ?? 0),
      inputSec: Number(row?.input_sec ?? 0),
    };
  }

  private getIpRow(dayUtc: string, ipHash: string): IpSpendRow {
    const row = this.ctx.storage.sql
      .exec<IpSpendRow>(
        "SELECT credits_est, rpm_count, rpm_window_min FROM ip_daily_spend WHERE day_utc = ? AND ip_hash = ?",
        dayUtc,
        ipHash,
      )
      .toArray()[0];
    return row ?? { credits_est: 0, rpm_count: 0, rpm_window_min: 0 };
  }

  private consumeRpmSync(
    ipHash: string,
    limit: number,
    nowMs: number,
  ): RpmCheckResult {
    const dayUtc = toDayUtc(nowMs);
    const windowMin = Math.floor(nowMs / 60_000);
    const row = this.getIpRow(dayUtc, ipHash);
    const currentCount = row.rpm_window_min === windowMin ? row.rpm_count : 0;

    if (currentCount >= limit) {
      const elapsedSec = Math.floor((nowMs % 60_000) / 1000);
      return {
        ok: false,
        count: currentCount,
        limit,
        retryAfterSec: Math.max(1, 60 - elapsedSec),
      };
    }

    const nextCount = currentCount + 1;
    this.ctx.storage.sql.exec(
      `INSERT INTO ip_daily_spend (day_utc, ip_hash, credits_est, rpm_count, rpm_window_min)
       VALUES (?, ?, 0, ?, ?)
       ON CONFLICT(day_utc, ip_hash) DO UPDATE SET
         rpm_count = excluded.rpm_count,
         rpm_window_min = excluded.rpm_window_min`,
      dayUtc,
      ipHash,
      nextCount,
      windowMin,
    );

    return { ok: true, count: nextCount, limit, retryAfterSec: 0 };
  }

  private getCachedUpstreamSpend(): {
    creditsUsed: number;
    inputSecondsUsed: number;
    inputSecondsCap: number;
    creditsBudget: number;
  } {
    const cacheRow = this.ctx.storage.sql
      .exec<UsageCacheRow>("SELECT fetched_at_ms, payload_json FROM usage_cache WHERE id = 1")
      .toArray()[0];

    const fallback = {
      creditsUsed: 0,
      inputSecondsUsed: 0,
      inputSecondsCap: ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP,
      creditsBudget: ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS,
    };

    if (!cacheRow) {
      return fallback;
    }

    try {
      const parsed = JSON.parse(cacheRow.payload_json) as {
        creditsUsed?: unknown;
        inputSecondsUsed?: unknown;
        inputSecondsCap?: unknown;
        creditsBudget?: unknown;
      };
      return {
        creditsUsed:
          typeof parsed.creditsUsed === "number" && Number.isFinite(parsed.creditsUsed)
            ? Math.max(0, parsed.creditsUsed)
            : 0,
        inputSecondsUsed:
          typeof parsed.inputSecondsUsed === "number" && Number.isFinite(parsed.inputSecondsUsed)
            ? Math.max(0, parsed.inputSecondsUsed)
            : 0,
        inputSecondsCap:
          typeof parsed.inputSecondsCap === "number" &&
          Number.isFinite(parsed.inputSecondsCap) &&
          parsed.inputSecondsCap > 0
            ? Math.min(ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP, parsed.inputSecondsCap)
            : ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP,
        creditsBudget:
          typeof parsed.creditsBudget === "number" &&
          Number.isFinite(parsed.creditsBudget) &&
          parsed.creditsBudget > 0
            ? Math.min(ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS, parsed.creditsBudget)
            : ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS,
      };
    } catch {
      return fallback;
    }
  }

  private checkBudgetCapacity(
    dayUtc: string,
    ipHash: string,
    addCredits: number,
    addInputSec: number,
  ):
    | { ok: true; dailyCapCr: number; dailyUsedCr: number; ipUsedCr: number }
    | { ok: false; reason: BudgetDenialReason; ipUsedCr: number } {
    const { startDay, endDay } = this.getJudgingBounds();
    const { totalCredits, totalInputSec } = this.getSpendTotals();
    const upstream = this.getCachedUpstreamSpend();
    const effectiveTotalCredits = Math.max(totalCredits, upstream.creditsUsed);
    const effectiveTotalInputSec = Math.max(totalInputSec, upstream.inputSecondsUsed);
    const ipRow = this.getIpRow(dayUtc, ipHash);
    const ipUsedCr = Number(ipRow.credits_est);

    // 1. Account-level hard ceilings reconciled with upstream /v1/usage cache (400 cr / 36,000 input-seconds)
    if (
      effectiveTotalCredits + addCredits > upstream.creditsBudget + 1e-9 ||
      effectiveTotalInputSec + addInputSec > upstream.inputSecondsCap + 1e-9
    ) {
      return { ok: false, reason: "account_quota_exhausted", ipUsedCr };
    }

    // 2. Per-IP daily cap (10 cr/IP/day)
    if (ipUsedCr + addCredits > DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP + 1e-9) {
      return { ok: false, reason: "ip_daily_budget_exhausted", ipUsedCr };
    }

    const todaySpend = this.getWindowSpend("day_utc = ?", dayUtc);

    // 3. Window partition enforcement ($80 reserve before judging; rolling 64 cr/day during & after judging)
    if (dayUtc < startDay) {
      const devSpend = this.getWindowSpend("day_utc < ?", startDay);
      const effectiveDevCredits = Math.max(devSpend.credits, upstream.creditsUsed);
      const effectiveDevInputSec = Math.max(devSpend.inputSec, upstream.inputSecondsUsed);
      if (
        effectiveDevCredits + addCredits > DEMO_BUDGET_POLICY.DEV_MAX_CREDITS + 1e-9 ||
        effectiveDevInputSec + addInputSec > DEMO_BUDGET_POLICY.DEV_MAX_INPUT_SECONDS + 1e-9
      ) {
        return { ok: false, reason: "dev_budget_exhausted", ipUsedCr };
      }
      return {
        ok: true,
        dailyCapCr: DEMO_BUDGET_POLICY.DEV_MAX_CREDITS,
        dailyUsedCr: round3(effectiveDevCredits),
        ipUsedCr: round3(ipUsedCr),
      };
    }

    if (dayUtc <= endDay) {
      const dayNumber = Math.max(1, daysBetweenUtc(startDay, dayUtc) + 1);
      const cumulativeAllowanceCr = Math.min(
        DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS,
        dayNumber * DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP,
      );
      const cumulativeAllowanceSec = Math.min(
        DEMO_BUDGET_POLICY.JUDGING_RESERVE_INPUT_SECONDS,
        dayNumber * DEMO_BUDGET_POLICY.JUDGING_DAILY_INPUT_SECONDS_CAP,
      );
      const judgingSpend = this.getWindowSpend(
        "day_utc >= ? AND day_utc <= ?",
        startDay,
        endDay,
      );
      if (
        judgingSpend.credits + addCredits > cumulativeAllowanceCr + 1e-9 ||
        judgingSpend.inputSec + addInputSec > cumulativeAllowanceSec + 1e-9
      ) {
        return { ok: false, reason: "daily_budget_exhausted", ipUsedCr };
      }
      const priorJudgingSpend = Math.max(0, judgingSpend.credits - todaySpend.credits);
      const effectiveTodayCap = Math.max(0, round3(cumulativeAllowanceCr - priorJudgingSpend));
      return {
        ok: true,
        dailyCapCr: effectiveTodayCap,
        dailyUsedCr: round3(todaySpend.credits),
        ipUsedCr: round3(ipUsedCr),
      };
    }

    // Post-judging window (> endDay): continue enforcing the daily 64 cr / 6,120s ceilings
    if (
      todaySpend.credits + addCredits > DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP + 1e-9 ||
      todaySpend.inputSec + addInputSec > DEMO_BUDGET_POLICY.JUDGING_DAILY_INPUT_SECONDS_CAP + 1e-9
    ) {
      return { ok: false, reason: "daily_budget_exhausted", ipUsedCr };
    }

    return {
      ok: true,
      dailyCapCr: DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP,
      dailyUsedCr: round3(todaySpend.credits),
      ipUsedCr: round3(ipUsedCr),
    };
  }

  private recordSpendSync(
    dayUtc: string,
    ipHash: string,
    creditsDelta: number,
    inputSecDelta: number,
  ): void {
    const safeCredits = Math.max(0, creditsDelta);
    const safeInputSec = Math.max(0, inputSecDelta);
    if (safeCredits === 0 && safeInputSec === 0) {
      return;
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO daily_spend (day_utc, credits_est, input_sec_est)
       VALUES (?, ?, ?)
       ON CONFLICT(day_utc) DO UPDATE SET
         credits_est = credits_est + excluded.credits_est,
         input_sec_est = input_sec_est + excluded.input_sec_est`,
      dayUtc,
      safeCredits,
      safeInputSec,
    );

    this.ctx.storage.sql.exec(
      `INSERT INTO ip_daily_spend (day_utc, ip_hash, credits_est, rpm_count, rpm_window_min)
       VALUES (?, ?, ?, 0, 0)
       ON CONFLICT(day_utc, ip_hash) DO UPDATE SET
         credits_est = credits_est + excluded.credits_est`,
      dayUtc,
      ipHash,
      safeCredits,
    );
  }

  private async syncNextAlarm(): Promise<void> {
    const row = this.ctx.storage.sql
      .exec<{ [key: string]: SqlStorageValue; next_kill: number | null }>(
        "SELECT MIN(kill_at_ms) AS next_kill FROM active_leases",
      )
      .toArray()[0];

    if (row && row.next_kill !== null) {
      await this.ctx.storage.setAlarm(Number(row.next_kill));
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async checkAndConsumeRpm(
    ipHash: string,
    limit: number = DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT,
    nowMs: number = Date.now(),
  ): Promise<RpmCheckResult> {
    return this.consumeRpmSync(ipHash, limit, nowMs);
  }

  async recordUploadedFile(params: RecordUploadedFileParams): Promise<void> {
    const nowMs = params.nowMs ?? Date.now();
    this.ctx.storage.sql.exec(
      "DELETE FROM uploaded_files WHERE created_at_ms <= ?",
      nowMs - MS_PER_DAY,
    );
    this.ctx.storage.sql.exec(
      `INSERT INTO uploaded_files (file_id, ip_hash, duration_sec, created_at_ms)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(file_id) DO UPDATE SET
         ip_hash = excluded.ip_hash,
         duration_sec = excluded.duration_sec,
         created_at_ms = excluded.created_at_ms`,
      params.fileId,
      params.ipHash,
      params.durationSec,
      nowMs,
    );
  }

  async lookupUploadedFile(params: LookupUploadedFileParams): Promise<LookupUploadedFileResult> {
    const nowMs = params.nowMs ?? Date.now();
    this.ctx.storage.sql.exec(
      "DELETE FROM uploaded_files WHERE created_at_ms <= ?",
      nowMs - MS_PER_DAY,
    );
    const row = this.ctx.storage.sql
      .exec<UploadedFileRow>(
        "SELECT file_id, ip_hash, duration_sec, created_at_ms FROM uploaded_files WHERE file_id = ?",
        params.fileId,
      )
      .toArray()[0];

    if (!row) {
      return { status: "not_found", durationSec: null };
    }
    if (row.ip_hash !== params.ipHash) {
      return { status: "wrong_owner", durationSec: null };
    }
    return { status: "found", durationSec: Number(row.duration_sec) };
  }

  async acquireRealtimeLease(params: AcquireLeaseParams): Promise<AcquireLeaseResult> {
    const nowMs = params.nowMs ?? Date.now();
    const dayUtc = toDayUtc(nowMs);
    const reserveCr = params.estimatedReserveCr ?? 0.5;

    // Record abandoned fallback spend before pruning expired unregistered leases (P2-3)
    const expiredUnregistered = this.ctx.storage.sql
      .exec<ActiveLeaseRow>(
        "SELECT lease_id, ip_hash, call_id, created_at_ms, kill_at_ms, floor_credits_charged, floor_input_sec_charged FROM active_leases WHERE call_id IS NULL AND kill_at_ms <= ?",
        nowMs,
      )
      .toArray();
    for (const expired of expiredUnregistered) {
      this.ctx.storage.sql.exec("DELETE FROM active_leases WHERE lease_id = ?", expired.lease_id);
      const remainingCredits = Math.max(
        0,
        round3(FALLBACK_ABANDONED_SESSION_CREDITS - Number(expired.floor_credits_charged ?? 0)),
      );
      const remainingInputSec = Math.max(
        0,
        FALLBACK_ABANDONED_SESSION_INPUT_SEC - Number(expired.floor_input_sec_charged ?? 0),
      );
      this.recordSpendSync(dayUtc, expired.ip_hash, remainingCredits, remainingInputSec);
    }
    if (expiredUnregistered.length > 0) {
      await this.syncNextAlarm();
    }

    const rpm = this.consumeRpmSync(params.ipHash, DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT, nowMs);
    const activeRows = this.ctx.storage.sql
      .exec<ActiveLeaseRow>(
        "SELECT lease_id, ip_hash, call_id, created_at_ms, kill_at_ms, floor_credits_charged, floor_input_sec_charged FROM active_leases",
      )
      .toArray();
    const activeCount = activeRows.length;
    const ipActiveCount = activeRows.filter((r) => r.ip_hash === params.ipHash).length;
    const ipUsedNow = round3(Number(this.getIpRow(dayUtc, params.ipHash).credits_est));

    if (!rpm.ok) {
      return {
        ok: false,
        reason: "rpm_limit_exceeded",
        activeSessions: activeCount,
        maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        ipCreditsUsed: ipUsedNow,
        ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      };
    }

    if (ipActiveCount >= DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_PER_IP) {
      return {
        ok: false,
        reason: "ip_concurrency_limit",
        activeSessions: activeCount,
        maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        ipCreditsUsed: ipUsedNow,
        ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      };
    }

    if (activeCount >= DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL) {
      return {
        ok: false,
        reason: "global_concurrency_limit",
        activeSessions: activeCount,
        maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        ipCreditsUsed: ipUsedNow,
        ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      };
    }

    const capCheck = this.checkBudgetCapacity(dayUtc, params.ipHash, reserveCr, 30);
    if (!capCheck.ok) {
      return {
        ok: false,
        reason: capCheck.reason,
        activeSessions: activeCount,
        maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        ipCreditsUsed: round3(capCheck.ipUsedCr),
        ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      };
    }

    const leaseId = `lease_${crypto.randomUUID()}`;
    const killAtMs = nowMs + DEMO_BUDGET_POLICY.SERVER_KILL_ALARM_DELAY_SEC * 1000;

    this.ctx.storage.sql.exec(
      "INSERT INTO active_leases (lease_id, ip_hash, call_id, created_at_ms, kill_at_ms) VALUES (?, ?, NULL, ?, ?)",
      leaseId,
      params.ipHash,
      nowMs,
      killAtMs,
    );

    await this.syncNextAlarm();

    return {
      ok: true,
      leaseId,
      killAtMs,
      ipCreditsUsed: capCheck.ipUsedCr,
      ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      dailyCreditsUsed: capCheck.dailyUsedCr,
      dailyCreditsCap: capCheck.dailyCapCr,
    };
  }

  async registerRealtimeCall(params: RegisterCallParams): Promise<RegisterCallResult> {
    const nowMs = params.nowMs ?? Date.now();
    const killAtMs = nowMs + DEMO_BUDGET_POLICY.SERVER_KILL_ALARM_DELAY_SEC * 1000;

    const existing = this.ctx.storage.sql
      .exec<ActiveLeaseRow>(
        "SELECT lease_id, ip_hash, call_id, created_at_ms, kill_at_ms, floor_credits_charged, floor_input_sec_charged FROM active_leases WHERE lease_id = ? AND ip_hash = ?",
        params.leaseId,
        params.ipHash,
      )
      .toArray()[0];

    if (!existing) {
      return { registered: false, serverKillAt: killAtMs, reason: "lease_not_found" };
    }

    if (existing.call_id !== null && existing.call_id !== params.callId) {
      return {
        registered: false,
        serverKillAt: Number(existing.kill_at_ms),
        reason: "call_id_mismatch",
      };
    }

    this.ctx.storage.sql.exec(
      "UPDATE active_leases SET call_id = ?, kill_at_ms = ? WHERE lease_id = ? AND ip_hash = ?",
      params.callId,
      killAtMs,
      params.leaseId,
      params.ipHash,
    );

    await this.syncNextAlarm();

    return {
      registered: true,
      serverKillAt: killAtMs,
    };
  }

  async releaseFailedMintLease(
    params: ReleaseFailedMintLeaseParams,
  ): Promise<{ ok: boolean; released: boolean }> {
    const existing = this.ctx.storage.sql
      .exec<ActiveLeaseRow>(
        "SELECT lease_id, ip_hash, call_id, created_at_ms, kill_at_ms, floor_credits_charged, floor_input_sec_charged FROM active_leases WHERE lease_id = ? AND ip_hash = ?",
        params.leaseId,
        params.ipHash,
      )
      .toArray()[0];

    if (!existing || existing.call_id !== null) {
      return { ok: false, released: false };
    }

    this.ctx.storage.sql.exec(
      "DELETE FROM active_leases WHERE lease_id = ? AND ip_hash = ? AND call_id IS NULL",
      params.leaseId,
      params.ipHash,
    );
    await this.syncNextAlarm();
    return { ok: true, released: true };
  }

  async releaseRealtimeLease(params: ReleaseLeaseParams): Promise<ReleaseLeaseResult> {
    const nowMs = params.nowMs ?? Date.now();
    const dayUtc = toDayUtc(nowMs);

    const existing = this.ctx.storage.sql
      .exec<ActiveLeaseRow>(
        "SELECT lease_id, ip_hash, call_id, created_at_ms, kill_at_ms, floor_credits_charged, floor_input_sec_charged FROM active_leases WHERE lease_id = ? AND ip_hash = ?",
        params.leaseId,
        params.ipHash,
      )
      .toArray()[0];

    if (!existing) {
      return {
        ok: false,
        ended: false,
        reason: "lease_not_found",
        callId: null,
        creditsRecorded: 0,
      };
    }

    if (params.callId !== undefined && params.callId !== existing.call_id) {
      return {
        ok: false,
        ended: false,
        reason: "call_id_mismatch",
        callId: null,
        creditsRecorded: 0,
      };
    }

    const priorFloorCredits = Number(existing.floor_credits_charged ?? 0);
    const priorFloorInputSec = Number(existing.floor_input_sec_charged ?? 0);

    // P1-2 / SEC-P1-2: Unregistered public hangup cannot free slot or cancel alarm at 0 credits
    // before client_secret expires (created_at_ms + 60_000).
    if (existing.call_id === null) {
      const secretExpiryMs = Number(existing.created_at_ms) + CLIENT_SECRET_TTL_MS;
      const floorDeltaCredits = Math.max(
        0,
        round3(UNREGISTERED_HANGUP_FLOOR_CREDITS - priorFloorCredits),
      );
      const floorDeltaInputSec = Math.max(
        0,
        UNREGISTERED_HANGUP_FLOOR_INPUT_SEC - priorFloorInputSec,
      );

      if (nowMs < secretExpiryMs) {
        if (floorDeltaCredits > 0 || floorDeltaInputSec > 0) {
          this.recordSpendSync(dayUtc, existing.ip_hash, floorDeltaCredits, floorDeltaInputSec);
        }
        const lockedKillAtMs = Math.min(Number(existing.kill_at_ms), secretExpiryMs);
        this.ctx.storage.sql.exec(
          `UPDATE active_leases
           SET kill_at_ms = ?,
               floor_credits_charged = ?,
               floor_input_sec_charged = ?
           WHERE lease_id = ? AND ip_hash = ?`,
          lockedKillAtMs,
          Math.max(priorFloorCredits, UNREGISTERED_HANGUP_FLOOR_CREDITS),
          Math.max(priorFloorInputSec, UNREGISTERED_HANGUP_FLOOR_INPUT_SEC),
          params.leaseId,
          params.ipHash,
        );
        await this.syncNextAlarm();
        return {
          ok: false,
          ended: false,
          reason: "unregistered_lease_locked",
          callId: null,
          creditsRecorded: floorDeltaCredits,
          retryAfterSec: Math.max(1, Math.ceil((secretExpiryMs - nowMs) / 1000)),
        };
      }

      this.ctx.storage.sql.exec(
        "DELETE FROM active_leases WHERE lease_id = ? AND ip_hash = ?",
        params.leaseId,
        params.ipHash,
      );

      const elapsedSec = Math.min(
        DEMO_BUDGET_POLICY.SESSION_MAX_DURATION_SEC,
        Math.max(0, (nowMs - Number(existing.created_at_ms)) / 1000),
      );
      const rawInputSec = Math.max(0, params.inputSeconds ?? 0);
      const rawSlgSec = Math.max(0, params.slgSeconds ?? 0);
      const boundedInputSec = Math.max(
        UNREGISTERED_HANGUP_FLOOR_INPUT_SEC,
        Math.min(rawInputSec, elapsedSec),
      );
      const boundedSlgSec = Math.min(rawSlgSec, elapsedSec);

      const totalCredits = round3(
        (boundedInputSec / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.glance"] +
          (boundedSlgSec / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.slg.realtime,
      );
      const totalInputSec = boundedInputSec + boundedSlgSec;
      const netCredits = Math.max(0, round3(totalCredits - priorFloorCredits));
      const netInputSec = Math.max(0, totalInputSec - priorFloorInputSec);

      this.recordSpendSync(dayUtc, existing.ip_hash, netCredits, netInputSec);
      await this.syncNextAlarm();

      return {
        ok: true,
        ended: true,
        callId: null,
        creditsRecorded: netCredits,
      };
    }

    this.ctx.storage.sql.exec(
      "DELETE FROM active_leases WHERE lease_id = ? AND ip_hash = ?",
      params.leaseId,
      params.ipHash,
    );

    const elapsedSec = Math.min(
      DEMO_BUDGET_POLICY.SESSION_MAX_DURATION_SEC,
      Math.max(0, (nowMs - Number(existing.created_at_ms)) / 1000),
    );
    const rawInputSec = Math.max(0, params.inputSeconds ?? 0);
    const rawSlgSec = Math.max(0, params.slgSeconds ?? 0);
    const inputFloorSec = Math.min(
      DEMO_BUDGET_POLICY.SESSION_MAX_DURATION_SEC,
      Math.max(5, elapsedSec * 0.5),
    );
    const boundedInputSec = Math.max(inputFloorSec, Math.min(rawInputSec, elapsedSec));
    const boundedSlgSec = Math.min(rawSlgSec, elapsedSec);

    const slrCredits =
      (boundedInputSec / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.glance"];
    const slgCredits = (boundedSlgSec / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.slg.realtime;
    const totalCredits = round3(slrCredits + slgCredits);
    const netCredits = Math.max(0, round3(totalCredits - priorFloorCredits));
    const netInputSec = Math.max(0, boundedInputSec + boundedSlgSec - priorFloorInputSec);

    this.recordSpendSync(dayUtc, existing.ip_hash, netCredits, netInputSec);

    await this.syncNextAlarm();

    return {
      ok: true,
      ended: true,
      callId: existing.call_id,
      creditsRecorded: netCredits,
    };
  }

  async reserveRestBudget(params: ReserveRestParams): Promise<ReserveRestResult> {
    const nowMs = params.nowMs ?? Date.now();
    const dayUtc = toDayUtc(nowMs);
    const credits = Math.max(0, params.estimatedCredits);
    const inputSec = Math.max(0, params.estimatedInputSeconds ?? 0);

    if (!params.skipRpm) {
      const rpm = this.consumeRpmSync(params.ipHash, DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT, nowMs);
      const ipUsedNow = round3(Number(this.getIpRow(dayUtc, params.ipHash).credits_est));

      if (!rpm.ok) {
        return {
          ok: false,
          reason: "rpm_limit_exceeded",
          ipCreditsUsed: ipUsedNow,
          ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
        };
      }
    }

    const capCheck = this.checkBudgetCapacity(dayUtc, params.ipHash, credits, inputSec);
    if (!capCheck.ok) {
      return {
        ok: false,
        reason: capCheck.reason,
        ipCreditsUsed: round3(capCheck.ipUsedCr),
        ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      };
    }

    this.recordSpendSync(dayUtc, params.ipHash, credits, inputSec);

    return {
      ok: true,
      ipCreditsUsed: round3(capCheck.ipUsedCr + credits),
      ipCreditsCap: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
      dailyCreditsUsed: round3(capCheck.dailyUsedCr + credits),
      dailyCreditsCap: capCheck.dailyCapCr,
    };
  }

  async refundRestBudget(params: RefundRestParams): Promise<void> {
    const nowMs = params.nowMs ?? Date.now();
    const dayUtc = toDayUtc(nowMs);
    const credits = Math.max(0, params.credits);
    const inputSec = Math.max(0, params.inputSeconds ?? 0);

    this.ctx.storage.sql.exec(
      `UPDATE daily_spend
       SET credits_est = MAX(0, credits_est - ?),
           input_sec_est = MAX(0, input_sec_est - ?)
       WHERE day_utc = ?`,
      credits,
      inputSec,
      dayUtc,
    );

    this.ctx.storage.sql.exec(
      `UPDATE ip_daily_spend
       SET credits_est = MAX(0, credits_est - ?)
       WHERE day_utc = ? AND ip_hash = ?`,
      credits,
      dayUtc,
      params.ipHash,
    );
  }

  async getUsageSummary(params: {
    ipHash: string;
    nowMs?: number;
  }): Promise<GuardUsageSummary> {
    const nowMs = params.nowMs ?? Date.now();
    const dayUtc = toDayUtc(nowMs);
    const { startDay, endDay } = this.getJudgingBounds();
    const { totalCredits, totalInputSec } = this.getSpendTotals();
    const todaySpend = this.getWindowSpend("day_utc = ?", dayUtc);
    const ipRow = this.getIpRow(dayUtc, params.ipHash);

    const activeCountRow = this.ctx.storage.sql
      .exec<{ [key: string]: SqlStorageValue; cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM active_leases",
      )
      .toArray()[0];

    let dailyCapCr: number = DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP;
    let dailyUsedCr = round3(todaySpend.credits);
    let judgingReserveCr: number = DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS;

    if (dayUtc < startDay) {
      const devSpend = this.getWindowSpend("day_utc < ?", startDay);
      dailyCapCr = DEMO_BUDGET_POLICY.DEV_MAX_CREDITS;
      dailyUsedCr = round3(devSpend.credits);
      judgingReserveCr = DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS;
    } else if (dayUtc <= endDay) {
      const dayNumber = Math.max(1, daysBetweenUtc(startDay, dayUtc) + 1);
      const cumulativeAllowanceCr = Math.min(
        DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS,
        dayNumber * DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP,
      );
      const judgingSpend = this.getWindowSpend(
        "day_utc >= ? AND day_utc <= ?",
        startDay,
        endDay,
      );
      const priorJudgingSpend = Math.max(0, judgingSpend.credits - todaySpend.credits);
      dailyCapCr = Math.max(0, round3(cumulativeAllowanceCr - priorJudgingSpend));
      judgingReserveCr = Math.max(
        0,
        round3(DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS - judgingSpend.credits),
      );
    }

    const cacheRow = this.ctx.storage.sql
      .exec<UsageCacheRow>("SELECT fetched_at_ms, payload_json FROM usage_cache WHERE id = 1")
      .toArray()[0];

    const usageCache = cacheRow
      ? {
          fetchedAtMs: Number(cacheRow.fetched_at_ms),
          payloadJson: cacheRow.payload_json,
          fresh: nowMs - Number(cacheRow.fetched_at_ms) < DEMO_BUDGET_POLICY.USAGE_CACHE_TTL_MS,
        }
      : null;

    return {
      demoWindow: {
        dailyCapCr,
        dailyUsedCr,
        ipCapCr: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
        ipUsedCr: round3(Number(ipRow.credits_est)),
        activeSessions: Number(activeCountRow?.cnt ?? 0),
        maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        judgingReserveCr,
        totalUsedCr: round3(totalCredits),
        totalInputSecEst: round3(totalInputSec),
      },
      usageCache,
    };
  }

  async setUsageCache(payloadJson: string, nowMs: number = Date.now()): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO usage_cache (id, fetched_at_ms, payload_json)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         fetched_at_ms = excluded.fetched_at_ms,
         payload_json = excluded.payload_json`,
      nowMs,
      payloadJson,
    );
  }

  // -------------------------------------------------------------------------
  // v2.0 Isolated Cloud Decks & Collaborative Pin Q&A Persistence
  // Never reads/writes credit-ledger tables or touches setAlarm()/deleteAlarm().
  // -------------------------------------------------------------------------

  async checkDeckRpm(params: CheckDeckRpmParams): Promise<RpmCheckResult> {
    const nowMs = params.nowMs ?? Date.now();
    const windowMin = Math.floor(nowMs / 60_000);
    const staleCutoffWindowMin =
      windowMin - DECK_STORAGE_POLICY.DECK_RATE_LIMIT_RETENTION_MINUTES;

    // Opportunistically evict deck_rate_limits rows older than 5 minutes
    this.ctx.storage.sql.exec(
      "DELETE FROM deck_rate_limits WHERE window_min < ?",
      staleCutoffWindowMin,
    );

    const existing = this.ctx.storage.sql
      .exec<DeckRateLimitRow>(
        `SELECT ip_hash, window_min, deck_write_count, thread_write_count, read_count
         FROM deck_rate_limits WHERE ip_hash = ?`,
        params.ipHash,
      )
      .toArray()[0];

    const sameWindow = existing !== undefined && Number(existing.window_min) === windowMin;
    const currentDeckWrite = sameWindow ? Number(existing.deck_write_count) : 0;
    const currentThreadWrite = sameWindow ? Number(existing.thread_write_count) : 0;
    const currentRead = sameWindow ? Number(existing.read_count) : 0;
    const elapsedSec = Math.floor((nowMs % 60_000) / 1000);
    const retryAfterSec = Math.max(1, 60 - elapsedSec);

    let currentCount: number;
    let nextDeckWrite = currentDeckWrite;
    let nextThreadWrite = currentThreadWrite;
    let nextRead = currentRead;

    if (params.kind === "deck_read") {
      currentCount = currentRead;
      nextRead = currentRead + 1;
    } else if (params.kind === "thread_write") {
      currentCount = currentThreadWrite;
      nextThreadWrite = currentThreadWrite + 1;
    } else {
      currentCount = currentDeckWrite;
      nextDeckWrite = currentDeckWrite + 1;
    }

    if (currentCount >= params.limit) {
      return {
        ok: false,
        count: currentCount,
        limit: params.limit,
        retryAfterSec,
      };
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO deck_rate_limits
         (ip_hash, window_min, deck_write_count, thread_write_count, read_count)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ip_hash) DO UPDATE SET
         window_min = excluded.window_min,
         deck_write_count = excluded.deck_write_count,
         thread_write_count = excluded.thread_write_count,
         read_count = excluded.read_count`,
      params.ipHash,
      windowMin,
      nextDeckWrite,
      nextThreadWrite,
      nextRead,
    );

    return {
      ok: true,
      count: currentCount + 1,
      limit: params.limit,
      retryAfterSec: 0,
    };
  }

  async saveDeck(params: SaveDeckParams): Promise<SaveDeckResult> {
    const nowMs = params.nowMs ?? Date.now();
    const validPinIds = extractPinIdsFromPayloadJson(params.payloadJson);
    const normalizedToken =
      typeof params.editToken === "string" ? params.editToken.trim() : "";
    const providedTokenHash =
      normalizedToken.length > 0 ? await sha256Hex(normalizedToken) : null;

    // Pre-generate candidate editToken + SHA-256 digest before transactionSync (zero await inside txn)
    const candidateEditToken = `edt_${randomHex(32)}`;
    const candidateEditTokenHash = await sha256Hex(candidateEditToken);

    return this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("PRAGMA foreign_keys = ON;");

      const existing = params.requestedDeckId
        ? this.ctx.storage.sql
            .exec<Pick<DeckRow, "deck_id" | "edit_token_hash" | "created_at_ms">>(
              "SELECT deck_id, edit_token_hash, created_at_ms FROM decks WHERE deck_id = ?",
              params.requestedDeckId,
            )
            .toArray()[0]
        : undefined;

      const authorizedInPlaceUpdate =
        existing !== undefined &&
        typeof existing.edit_token_hash === "string" &&
        providedTokenHash !== null &&
        timingSafeEqualHex(providedTokenHash, existing.edit_token_hash);

      let deckId: string;
      let createdAtMs: number;
      let forked: boolean;
      let issuedEditToken: string | undefined;

      if (authorizedInPlaceUpdate && existing) {
        deckId = existing.deck_id;
        createdAtMs = Number(existing.created_at_ms);
        forked = false;
        issuedEditToken = undefined;

        this.ctx.storage.sql.exec(
          `UPDATE decks
           SET slug = ?, title = ?, payload_json = ?, payload_bytes = ?, updated_at_ms = ?
           WHERE deck_id = ?`,
          params.slug,
          params.title,
          params.payloadJson,
          params.payloadBytes,
          nowMs,
          deckId,
        );

        // Atomically prune orphaned pin_threads for any removed pins in the same transaction
        const validPinIdList = Array.from(validPinIds);
        if (validPinIdList.length === 0) {
          this.ctx.storage.sql.exec(
            "DELETE FROM pin_threads WHERE deck_id = ?",
            deckId,
          );
        } else if (validPinIdList.length <= 90) {
          const placeholders = validPinIdList.map(() => "?").join(", ");
          this.ctx.storage.sql.exec(
            `DELETE FROM pin_threads WHERE deck_id = ? AND pin_id NOT IN (${placeholders})`,
            deckId,
            ...validPinIdList,
          );
        } else {
          const distinctPinRows = this.ctx.storage.sql
            .exec<{ [key: string]: SqlStorageValue; pin_id: string }>(
              "SELECT DISTINCT pin_id FROM pin_threads WHERE deck_id = ?",
              deckId,
            )
            .toArray();
          for (const row of distinctPinRows) {
            if (!validPinIds.has(row.pin_id)) {
              this.ctx.storage.sql.exec(
                "DELETE FROM pin_threads WHERE deck_id = ? AND pin_id = ?",
                deckId,
                row.pin_id,
              );
            }
          }
        }
      } else {
        const countRow = this.ctx.storage.sql
          .exec<{ [key: string]: SqlStorageValue; cnt: number }>(
            "SELECT COUNT(*) AS cnt FROM decks",
          )
          .toArray()[0];

        if (Number(countRow?.cnt ?? 0) >= DECK_STORAGE_POLICY.MAX_STORED_DECKS_GLOBAL) {
          this.ctx.storage.sql.exec(
            `DELETE FROM decks
             WHERE deck_id IN (
               SELECT deck_id FROM decks
               ORDER BY updated_at_ms ASC, created_at_ms ASC, deck_id ASC
               LIMIT 10
             )`,
          );
        }

        deckId = `deck_${randomHex(8)}`;
        createdAtMs = nowMs;
        forked = Boolean(params.requestedDeckId);
        issuedEditToken = candidateEditToken;

        this.ctx.storage.sql.exec(
          `INSERT INTO decks
            (deck_id, slug, title, payload_json, payload_bytes, creator_ip_hash, edit_token_hash, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          deckId,
          params.slug,
          params.title,
          params.payloadJson,
          params.payloadBytes,
          params.ipHash,
          candidateEditTokenHash,
          createdAtMs,
          nowMs,
        );
      }

      const existingThreads = this.ctx.storage.sql
        .exec<Pick<PinThreadRow, "pin_id" | "author_role" | "author_label" | "body_text">>(
          "SELECT pin_id, author_role, author_label, body_text FROM pin_threads WHERE deck_id = ?",
          deckId,
        )
        .toArray();

      const seenThreadKeys = new Set<string>(
        existingThreads.map(
          (row) => `${row.pin_id}\u0000${row.author_role}\u0000${row.author_label}\u0000${row.body_text}`,
        ),
      );
      let currentThreadCount = existingThreads.length;

      if (Array.isArray(params.initialThreads) && params.initialThreads.length > 0) {
        let inserted = 0;
        for (const seed of params.initialThreads) {
          if (inserted >= 50 || currentThreadCount >= DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK) {
            break;
          }
          if (!validPinIds.has(seed.pinId)) {
            continue;
          }
          const dedupeKey = `${seed.pinId}\u0000${seed.authorRole}\u0000${seed.authorLabel}\u0000${seed.bodyText}`;
          if (seenThreadKeys.has(dedupeKey)) {
            continue;
          }
          seenThreadKeys.add(dedupeKey);

          const threadId = `thr_${randomHex(8)}`;
          this.ctx.storage.sql.exec(
            `INSERT INTO pin_threads
              (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            threadId,
            deckId,
            seed.pinId,
            seed.authorRole,
            seed.authorLabel,
            seed.language,
            seed.bodyText,
            seed.aslGlossHint ?? null,
            seed.sourceModality,
            seed.slgSigned ? 1 : 0,
            nowMs,
          );
          inserted += 1;
          currentThreadCount += 1;
        }
      }

      return {
        deckId,
        payloadBytes: params.payloadBytes,
        threadCount: currentThreadCount,
        forked,
        ...(issuedEditToken !== undefined ? { editToken: issuedEditToken } : {}),
        createdAtMs,
        updatedAtMs: nowMs,
      };
    });
  }

  async getDeckWithThreads(deckId: string): Promise<GetDeckRecordResult | null> {
    const deckRow = this.ctx.storage.sql
      .exec<Pick<DeckRow, "deck_id" | "slug" | "title" | "payload_json" | "payload_bytes" | "created_at_ms" | "updated_at_ms">>(
        `SELECT deck_id, slug, title, payload_json, payload_bytes, created_at_ms, updated_at_ms
         FROM decks WHERE deck_id = ?`,
        deckId,
      )
      .toArray()[0];

    if (!deckRow) {
      return null;
    }

    const threadRows = this.ctx.storage.sql
      .exec<PinThreadRow>(
        `SELECT thread_id, deck_id, pin_id, author_role, author_label, language,
                body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms
         FROM pin_threads
         WHERE deck_id = ?
         ORDER BY created_at_ms ASC, rowid ASC`,
        deckId,
      )
      .toArray();

    return {
      deckId: deckRow.deck_id,
      slug: deckRow.slug,
      title: deckRow.title,
      payloadJson: deckRow.payload_json,
      payloadBytes: Number(deckRow.payload_bytes),
      createdAtMs: Number(deckRow.created_at_ms),
      updatedAtMs: Number(deckRow.updated_at_ms),
      threads: threadRows.map(mapPinThreadRow),
    };
  }

  async appendPinThread(params: AppendPinThreadParams): Promise<AppendPinThreadResult> {
    const nowMs = params.nowMs ?? Date.now();

    return this.ctx.storage.transactionSync((): AppendPinThreadResult => {
      this.ctx.storage.sql.exec("PRAGMA foreign_keys = ON;");

      const deckRow = this.ctx.storage.sql
        .exec<Pick<DeckRow, "deck_id" | "payload_json">>(
          "SELECT deck_id, payload_json FROM decks WHERE deck_id = ?",
          params.deckId,
        )
        .toArray()[0];

      if (!deckRow) {
        return { ok: false, reason: "deck_not_found" };
      }

      const validPinIds = extractPinIdsFromPayloadJson(deckRow.payload_json);
      if (!validPinIds.has(params.pinId)) {
        return { ok: false, reason: "pin_not_found" };
      }

      const countRow = this.ctx.storage.sql
        .exec<{ [key: string]: SqlStorageValue; cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM pin_threads WHERE deck_id = ?",
          params.deckId,
        )
        .toArray()[0];
      const currentCount = Number(countRow?.cnt ?? 0);

      if (currentCount >= DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK) {
        return { ok: false, reason: "thread_limit_reached" };
      }

      const threadId = `thr_${randomHex(8)}`;
      const aslGlossHint = params.aslGlossHint ?? null;

      this.ctx.storage.sql.exec(
        `INSERT INTO pin_threads
          (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        threadId,
        params.deckId,
        params.pinId,
        params.authorRole,
        params.authorLabel,
        params.language,
        params.bodyText,
        aslGlossHint,
        params.sourceModality,
        params.slgSigned ? 1 : 0,
        nowMs,
      );

      this.ctx.storage.sql.exec(
        "UPDATE decks SET updated_at_ms = ? WHERE deck_id = ?",
        nowMs,
        params.deckId,
      );

      return {
        ok: true,
        thread: {
          threadId,
          deckId: params.deckId,
          pinId: params.pinId,
          authorRole: params.authorRole,
          authorLabel: params.authorLabel,
          language: params.language,
          bodyText: params.bodyText,
          aslGlossHint,
          sourceModality: params.sourceModality,
          slgSigned: params.slgSigned,
          createdAtMs: nowMs,
        },
        deckThreadCount: currentCount + 1,
      };
    });
  }

  override async alarm(): Promise<void> {
    const nowMs = Date.now();
    const minRow = this.ctx.storage.sql
      .exec<{ [key: string]: SqlStorageValue; next_kill: number | null }>(
        "SELECT MIN(kill_at_ms) AS next_kill FROM active_leases",
      )
      .toArray()[0];

    if (!minRow || minRow.next_kill === null) {
      return;
    }

    // In production Cloudflare invokes alarm() at or after MIN(kill_at_ms).
    // Taking max(nowMs, next_kill) also supports deterministic test execution via runDurableObjectAlarm().
    const cutoffMs = Math.max(nowMs, Number(minRow.next_kill));
    const dayUtc = toDayUtc(cutoffMs);
    const expired = this.ctx.storage.sql
      .exec<ActiveLeaseRow>(
        "SELECT lease_id, ip_hash, call_id, created_at_ms, kill_at_ms, floor_credits_charged, floor_input_sec_charged FROM active_leases WHERE kill_at_ms <= ?",
        cutoffMs,
      )
      .toArray();

    const apiBase = this.env.SIGN_SPEAK_API_BASE ?? SIGN_SPEAK_API_BASE;
    const serverKey = this.env.SIGN_SPEAK_API_KEY;

    for (const lease of expired) {
      // Remove lease first so an upstream timeout can never leave a permanent zombie lock
      this.ctx.storage.sql.exec("DELETE FROM active_leases WHERE lease_id = ?", lease.lease_id);
      const remainingCredits = Math.max(
        0,
        round3(FALLBACK_ABANDONED_SESSION_CREDITS - Number(lease.floor_credits_charged ?? 0)),
      );
      const remainingInputSec = Math.max(
        0,
        FALLBACK_ABANDONED_SESSION_INPUT_SEC - Number(lease.floor_input_sec_charged ?? 0),
      );
      this.recordSpendSync(
        dayUtc,
        lease.ip_hash,
        remainingCredits,
        remainingInputSec,
      );

      if (lease.call_id && serverKey) {
        try {
          const deleteUrl = `${apiBase}/realtime/calls/${encodeURIComponent(lease.call_id)}`;
          const res = await fetch(deleteUrl, {
            method: "DELETE",
            headers: {
              Authorization: `Bearer ${serverKey}`,
            },
          });
          console.log(
            JSON.stringify({
              event: "budget_guard_alarm_kill",
              leaseId: lease.lease_id,
              upstreamStatus: res.status,
            }),
          );
        } catch (err) {
          console.error(
            JSON.stringify({
              event: "budget_guard_alarm_kill_error",
              leaseId: lease.lease_id,
              error: err instanceof Error ? err.message : "unknown_error",
            }),
          );
        }
      }
    }

    await this.syncNextAlarm();
  }
}
