import { DurableObject } from "cloudflare:workers";
import {
  DECK_STORAGE_POLICY,
  type PinThreadMessage,
  type ThreadAuthorRole,
  type ThreadSourceModality,
} from "@sightline/shared";
import type { AppEnv } from "./env.js";

export type DeckRpmKind = "deck_write" | "deck_read" | "thread_write";

export interface CheckDeckRpmParams {
  ipHash: string;
  kind: DeckRpmKind;
  limit: number;
  nowMs?: number;
}

export interface DeckRpmCheckResult {
  ok: boolean;
  count: number;
  limit: number;
  retryAfterSec: number;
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

/**
 * Dedicated SQLite Durable Object for shareable spatial ASL decks,
 * 256-bit `edt_` editToken authorization, 3-bucket isolated RPM,
 * and atomic orphan pin_thread pruning. Fully decoupled from BudgetGuardDO.
 */
export class DeckStoreDO extends DurableObject<AppEnv> {
  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ensureDeckSchema();
    });
  }

  /**
   * Idempotently initializes and migrates the isolated cloud deck SQLite tables
   * so existing or newly provisioned instances upgrade without data loss.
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

  async checkDeckRpm(params: CheckDeckRpmParams): Promise<DeckRpmCheckResult> {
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
}
