import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeckStoreDO } from "../src/deck-store-do.js";

function getDeckStoreStub(name: string) {
  const id = env.DECK_STORE.idFromName(name);
  return env.DECK_STORE.get(id);
}

function makeDeckPayloadJson(pinIds: string[] = ["pin-1"], title = "JWST Optics"): string {
  return JSON.stringify({
    schemaVersion: 2,
    slug: "jwst-optics",
    shortLabel: "JWST Optics",
    title,
    subtitle: "Infrared space telescope optics.",
    sourceKind: "builtin",
    plateImage: "/exhibits/jwst-optics.webp",
    plateAlt: "JWST optical path diagram.",
    aspectWidth: 1600,
    aspectHeight: 900,
    pageCount: 1,
    currentPage: 1,
    attribution: {
      author: "NASA",
      license: "Public Domain",
      date: "2022-07-12",
    },
    glossary: ["JWST", "Beryllium"],
    pins: pinIds.map((id, idx) => ({
      id,
      index: idx + 1,
      x: 0.35,
      y: 0.4,
      radius: 0.13,
      pageNumber: 1,
      origin: "builtin",
      title: `Pin ${idx + 1}`,
      summary: "Summary text.",
      signingScript: "Signing script text.",
      glossaryTerms: ["JWST"],
      annotations: [],
    })),
  });
}

describe("DeckStoreDO isolated cloud decks & pin_threads SQLite persistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("initializes ONLY decks, pin_threads, and deck_rate_limits tables with PRAGMA foreign_keys = ON cascade", async () => {
    const stub = getDeckStoreStub("v2-decks-schema-check");

    const { tables, foreignKeysOn, alarm } = await runInDurableObject(
      stub,
      async (_instance: DeckStoreDO, state) => {
        const rows = state.storage.sql
          .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .toArray();
        const fkRow = state.storage.sql
          .exec<{ foreign_keys: number }>("PRAGMA foreign_keys")
          .toArray()[0];
        return {
          tables: rows.map((r) => r.name),
          foreignKeysOn: Number(fkRow?.foreign_keys ?? 0),
          alarm: await state.storage.getAlarm(),
        };
      },
    );

    expect(tables).toContain("decks");
    expect(tables).toContain("pin_threads");
    expect(tables).toContain("deck_rate_limits");
    expect(tables).not.toContain("active_leases");
    expect(tables).not.toContain("daily_spend");
    expect(tables).not.toContain("ip_daily_spend");
    expect(tables).not.toContain("usage_cache");
    expect(tables).not.toContain("uploaded_files");
    expect(foreignKeysOn).toBe(1);
    expect(alarm).toBeNull();

    // Verify ON DELETE CASCADE removes child pin_threads when parent deck is deleted
    const payloadJson = makeDeckPayloadJson(["pin-1"]);
    const saved = await stub.saveDeck({
      slug: "jwst-optics",
      title: "JWST Optics",
      payloadJson,
      payloadBytes: new TextEncoder().encode(payloadJson).byteLength,
      ipHash: "author_fk",
      initialThreads: [
        {
          pinId: "pin-1",
          authorRole: "deaf_signer",
          authorLabel: "Visitor",
          language: "en",
          bodyText: "How cold is the mirror?",
          sourceModality: "slr_live",
          slgSigned: false,
        },
      ],
      nowMs: 1_796_161_000_000,
    });
    expect(saved.threadCount).toBe(1);

    const remainingThreads = await runInDurableObject(
      stub,
      async (_instance: DeckStoreDO, state) => {
        state.storage.sql.exec("PRAGMA foreign_keys = ON;");
        state.storage.sql.exec("DELETE FROM decks WHERE deck_id = ?", saved.deckId);
        const row = state.storage.sql
          .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pin_threads WHERE deck_id = ?", saved.deckId)
          .toArray()[0];
        return Number(row?.cnt ?? -1);
      },
    );
    expect(remainingThreads).toBe(0);
  });

  it("enforces checkDeckRpm strictly inside deck_rate_limits without scheduling any alarms", async () => {
    const stub = getDeckStoreStub("v2-decks-rpm-isolated");
    const t0 = Date.parse("2027-01-02T12:00:10Z");

    // Exhaust deck_write (limit 3 for fast unit test)
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 + 100 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 + 200 })).ok,
    ).toBe(true);
    const blockedWrite = await stub.checkDeckRpm({
      ipHash: "deck_ip_1",
      kind: "deck_write",
      limit: 3,
      nowMs: t0 + 300,
    });
    expect(blockedWrite.ok).toBe(false);
    expect(blockedWrite.retryAfterSec).toBeGreaterThanOrEqual(1);

    // deck_read uses independent read_count column in the same minute
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 400 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 500 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 600 })).ok,
    ).toBe(false);

    // Next minute resets both write_count and read_count cleanly
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 + 61_000 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 61_100 })).ok,
    ).toBe(true);

    // DeckStoreDO has zero alarms and zero billing tables
    const stateCheck = await runInDurableObject(stub, async (_inst: DeckStoreDO, state) => {
      const tables = state.storage.sql
        .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .toArray()
        .map((r) => r.name);
      return {
        tables,
        alarm: await state.storage.getAlarm(),
      };
    });
    expect(stateCheck.alarm).toBeNull();
    expect(stateCheck.tables).not.toContain("active_leases");
    expect(stateCheck.tables).not.toContain("daily_spend");
  });

  it("enforces cryptographic editToken auth (same-NAT fork protection, cross-IP token updates, hash-only storage) and initialThreads deduplication", async () => {
    const stub = getDeckStoreStub("v2-decks-update-and-fork");
    const t0 = 1_796_162_000_000;
    const payloadV1 = makeDeckPayloadJson(["pin-1", "pin-2"], "Original Title");

    const created = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Original Title",
      payloadJson: payloadV1,
      payloadBytes: new TextEncoder().encode(payloadV1).byteLength,
      ipHash: "owner_ip",
      initialThreads: [
        {
          pinId: "pin-1",
          authorRole: "deaf_signer",
          authorLabel: "Signer A",
          language: "en",
          bodyText: "First question",
          sourceModality: "slr_live",
          slgSigned: false,
        },
        // Exact duplicate should be deduplicated
        {
          pinId: "pin-1",
          authorRole: "deaf_signer",
          authorLabel: "Signer A",
          language: "en",
          bodyText: "First question",
          sourceModality: "slr_live",
          slgSigned: false,
        },
        // Non-existent pinId should be filtered out
        {
          pinId: "pin-does-not-exist",
          authorRole: "curator",
          authorLabel: "Curator",
          language: "en",
          bodyText: "Orphan thread",
          sourceModality: "curated",
          slgSigned: false,
        },
      ],
      nowMs: t0,
    });

    expect(created.deckId).toMatch(/^deck_[a-z0-9]{10,24}$/);
    expect(created.forked).toBe(false);
    expect(created.threadCount).toBe(1);
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Verify ONLY the SHA-256 hex digest is stored in SQLite (never plaintext editToken)
    const expectedHash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(created.editToken!)),
      ),
    )
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const storedHash = await runInDurableObject(stub, async (_inst: DeckStoreDO, state) => {
      const row = state.storage.sql
        .exec<{ edit_token_hash: string | null }>(
          "SELECT edit_token_hash FROM decks WHERE deck_id = ?",
          created.deckId,
        )
        .toArray()[0];
      return row?.edit_token_hash ?? null;
    });
    expect(storedHash).toBe(expectedHash);
    expect(storedHash).not.toBe(created.editToken);

    // Append another thread
    const appended = await stub.appendPinThread({
      deckId: created.deckId,
      pinId: "pin-2",
      authorRole: "hearing_partner",
      authorLabel: "Docent",
      language: "en",
      bodyText: "Second message",
      sourceModality: "typed_reply",
      slgSigned: true,
      nowMs: t0 + 1_000,
    });
    expect(appended.ok).toBe(true);
    if (!appended.ok) throw new Error("expected appended thread");
    expect(appended.deckThreadCount).toBe(2);

    // Same NAT IP WITHOUT editToken MUST fork (closes shared school/museum NAT overwrite)
    const payloadSameNatNoToken = makeDeckPayloadJson(["pin-1"], "Same-NAT Missing Token Fork");
    const sameNatForkMissing = await stub.saveDeck({
      requestedDeckId: created.deckId,
      slug: "jwst-optics",
      title: "Same-NAT Missing Token Fork",
      payloadJson: payloadSameNatNoToken,
      payloadBytes: new TextEncoder().encode(payloadSameNatNoToken).byteLength,
      ipHash: "owner_ip",
      nowMs: t0 + 1_500,
    });
    expect(sameNatForkMissing.forked).toBe(true);
    expect(sameNatForkMissing.deckId).not.toBe(created.deckId);
    expect(sameNatForkMissing.editToken).toMatch(/^edt_[a-f0-9]{64}$/);
    expect(sameNatForkMissing.editToken).not.toBe(created.editToken);

    // Same NAT IP WITH wrong editToken MUST also fork
    const payloadSameNatBadToken = makeDeckPayloadJson(["pin-1"], "Same-NAT Bad Token Fork");
    const sameNatForkBad = await stub.saveDeck({
      requestedDeckId: created.deckId,
      editToken: `edt_${"0".repeat(64)}`,
      slug: "jwst-optics",
      title: "Same-NAT Bad Token Fork",
      payloadJson: payloadSameNatBadToken,
      payloadBytes: new TextEncoder().encode(payloadSameNatBadToken).byteLength,
      ipHash: "owner_ip",
      nowMs: t0 + 1_800,
    });
    expect(sameNatForkBad.forked).toBe(true);
    expect(sameNatForkBad.deckId).not.toBe(created.deckId);
    expect(sameNatForkBad.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Authorized update WITH matching editToken succeeds in place (even from a different IP!)
    // and omits re-issuing editToken while preserving both existing threads
    const payloadV2 = makeDeckPayloadJson(["pin-1", "pin-2"], "Updated Title");
    const updated = await stub.saveDeck({
      requestedDeckId: created.deckId,
      editToken: created.editToken,
      slug: "jwst-optics",
      title: "Updated Title",
      payloadJson: payloadV2,
      payloadBytes: new TextEncoder().encode(payloadV2).byteLength,
      ipHash: "school_wifi_ip",
      nowMs: t0 + 2_000,
    });
    expect(updated.deckId).toBe(created.deckId);
    expect(updated.forked).toBe(false);
    expect(updated.editToken).toBeUndefined();
    expect(updated.createdAtMs).toBe(t0);
    expect(updated.updatedAtMs).toBe(t0 + 2_000);
    expect(updated.threadCount).toBe(2);

    // Different IP without token targeting owner's deckId MUST fork and leave original untouched
    const payloadFork = makeDeckPayloadJson(["pin-1"], "Forked Title");
    const forked = await stub.saveDeck({
      requestedDeckId: created.deckId,
      slug: "jwst-optics",
      title: "Forked Title",
      payloadJson: payloadFork,
      payloadBytes: new TextEncoder().encode(payloadFork).byteLength,
      ipHash: "other_ip",
      nowMs: t0 + 3_000,
    });
    expect(forked.forked).toBe(true);
    expect(forked.deckId).not.toBe(created.deckId);
    expect(forked.deckId).toMatch(/^deck_[a-z0-9]{10,24}$/);
    expect(forked.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    const originalAfterFork = await stub.getDeckWithThreads(created.deckId);
    expect(originalAfterFork).not.toBeNull();
    expect(originalAfterFork!.title).toBe("Updated Title");
    expect(originalAfterFork!.threads).toHaveLength(2);
    expect("editToken" in (originalAfterFork as unknown as Record<string, unknown>)).toBe(false);
    expect("edit_token_hash" in (originalAfterFork as unknown as Record<string, unknown>)).toBe(false);
  });

  it("enforces appendPinThread deck_not_found, pin_not_found, and 200-thread ceiling", async () => {
    const stub = getDeckStoreStub("v2-decks-thread-limits");
    const t0 = 1_796_163_000_000;

    const missingDeck = await stub.appendPinThread({
      deckId: "deck_missing00001",
      pinId: "pin-1",
      authorRole: "curator",
      authorLabel: "Curator",
      language: "en",
      bodyText: "Hello",
      sourceModality: "curated",
      slgSigned: false,
      nowMs: t0,
    });
    expect(missingDeck).toEqual({ ok: false, reason: "deck_not_found" });

    const payloadJson = makeDeckPayloadJson(["pin-1"]);
    const saved = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Thread Limit Deck",
      payloadJson,
      payloadBytes: new TextEncoder().encode(payloadJson).byteLength,
      ipHash: "ip_thr",
      nowMs: t0,
    });

    const missingPin = await stub.appendPinThread({
      deckId: saved.deckId,
      pinId: "pin-999",
      authorRole: "curator",
      authorLabel: "Curator",
      language: "en",
      bodyText: "Wrong pin",
      sourceModality: "curated",
      slgSigned: false,
      nowMs: t0 + 100,
    });
    expect(missingPin).toEqual({ ok: false, reason: "pin_not_found" });

    // Seed 199 threads directly in SQLite so test runs fast, then verify 200th succeeds and 201st fails
    await runInDurableObject(stub, async (_inst: DeckStoreDO, state) => {
      for (let i = 0; i < 199; i += 1) {
        state.storage.sql.exec(
          `INSERT INTO pin_threads
            (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES (?, ?, 'pin-1', 'curator', 'Curator', 'en', ?, NULL, 'curated', 0, ?)`,
          `thr_seed_${String(i).padStart(6, "0")}`,
          saved.deckId,
          `Message ${i}`,
          t0 + i + 1,
        );
      }
    });

    const msg200 = await stub.appendPinThread({
      deckId: saved.deckId,
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Visitor",
      language: "en",
      bodyText: "Message 200",
      sourceModality: "slr_live",
      slgSigned: false,
      nowMs: t0 + 10_000,
    });
    expect(msg200.ok).toBe(true);
    if (!msg200.ok) throw new Error("expected 200th thread");
    expect(msg200.deckThreadCount).toBe(200);

    const msg201 = await stub.appendPinThread({
      deckId: saved.deckId,
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Visitor",
      language: "en",
      bodyText: "Message 201",
      sourceModality: "slr_live",
      slgSigned: false,
      nowMs: t0 + 11_000,
    });
    expect(msg201).toEqual({ ok: false, reason: "thread_limit_reached" });
  });

  it("prunes oldest 10 decks via LRU (cascading pin_threads) once global count reaches 500", async () => {
    const stub = getDeckStoreStub("v2-decks-lru-pruning");
    const t0 = 1_796_164_000_000;
    const payloadJson = makeDeckPayloadJson(["pin-1"], "Seeded Deck");
    const payloadBytes = new TextEncoder().encode(payloadJson).byteLength;

    // Seed 500 decks directly with ascending updated_at_ms, plus child threads on the oldest 10
    await runInDurableObject(stub, async (_inst: DeckStoreDO, state) => {
      state.storage.sql.exec("PRAGMA foreign_keys = ON;");
      for (let i = 0; i < 500; i += 1) {
        const deckId = `deck_lru_${String(i).padStart(6, "0")}`;
        const ts = t0 + i * 1000;
        state.storage.sql.exec(
          `INSERT INTO decks (deck_id, slug, title, payload_json, payload_bytes, creator_ip_hash, created_at_ms, updated_at_ms)
           VALUES (?, 'jwst-optics', ?, ?, ?, 'seed_ip', ?, ?)`,
          deckId,
          `Deck ${i}`,
          payloadJson,
          payloadBytes,
          ts,
          ts,
        );
        if (i < 12) {
          state.storage.sql.exec(
            `INSERT INTO pin_threads
              (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
             VALUES (?, ?, 'pin-1', 'curator', 'Curator', 'en', 'Child thread', NULL, 'curated', 0, ?)`,
            `thr_lru_${String(i).padStart(6, "0")}`,
            deckId,
            ts,
          );
        }
      }
    });

    // Inserting 501st deck MUST evict oldest 10 (0..9) + cascade their pin_threads, leaving 491 decks
    const created501 = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Deck 501",
      payloadJson,
      payloadBytes,
      ipHash: "fresh_ip",
      nowMs: t0 + 600_000,
    });
    expect(created501.deckId).toMatch(/^deck_[a-z0-9]{10,24}$/);

    const stateCheck = await runInDurableObject(stub, async (_inst: DeckStoreDO, state) => {
      const deckCnt = Number(
        state.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM decks").toArray()[0]?.cnt ?? -1,
      );
      const threadCnt = Number(
        state.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pin_threads").toArray()[0]?.cnt ?? -1,
      );
      return { deckCnt, threadCnt };
    });

    expect(stateCheck.deckCnt).toBe(491);
    // Only threads for deck 10 and 11 survive (0..9 cascaded cleanly)
    expect(stateCheck.threadCnt).toBe(2);
    expect(await stub.getDeckWithThreads("deck_lru_000000")).toBeNull();
    expect(await stub.getDeckWithThreads("deck_lru_000009")).toBeNull();
    expect(await stub.getDeckWithThreads("deck_lru_000010")).not.toBeNull();
    expect(await stub.getDeckWithThreads(created501.deckId)).not.toBeNull();
  });

  it("tracks deck_write_count, thread_write_count, and read_count independently and prunes stale deck_rate_limits rows > 5 min old", async () => {
    const stub = getDeckStoreStub("v12-rpm-separate-and-evict");
    const t0 = Date.parse("2027-01-03T10:00:10Z");

    // Exhaust thread_write (20/min) -> 21st blocked
    for (let i = 0; i < 20; i += 1) {
      expect(
        (
          await stub.checkDeckRpm({
            ipHash: "shared_nat_ip",
            kind: "thread_write",
            limit: 20,
            nowMs: t0 + i * 10,
          })
        ).ok,
      ).toBe(true);
    }
    expect(
      (
        await stub.checkDeckRpm({
          ipHash: "shared_nat_ip",
          kind: "thread_write",
          limit: 20,
          nowMs: t0 + 500,
        })
      ).ok,
    ).toBe(false);

    // deck_write_count MUST still be 0 in the same minute (full 15/min available)
    for (let i = 0; i < 15; i += 1) {
      expect(
        (
          await stub.checkDeckRpm({
            ipHash: "shared_nat_ip",
            kind: "deck_write",
            limit: 15,
            nowMs: t0 + 1000 + i * 10,
          })
        ).ok,
      ).toBe(true);
    }
    expect(
      (
        await stub.checkDeckRpm({
          ipHash: "shared_nat_ip",
          kind: "deck_write",
          limit: 15,
          nowMs: t0 + 2000,
        })
      ).ok,
    ).toBe(false);

    // read_count remains independent too
    expect(
      (
        await stub.checkDeckRpm({
          ipHash: "shared_nat_ip",
          kind: "deck_read",
          limit: 60,
          nowMs: t0 + 2100,
        })
      ).ok,
    ).toBe(true);

    // Seed another IP at t0 + 2 min (only 4 min old at t0 + 6 min) and verify >5 min stale eviction
    await stub.checkDeckRpm({
      ipHash: "recent_ip",
      kind: "deck_read",
      limit: 60,
      nowMs: t0 + 2 * 60_000,
    });

    // At t0 + 6 min, shared_nat_ip (windowMin - 6 < windowMin - 5) MUST be pruned, while recent_ip (windowMin - 4) stays
    await stub.checkDeckRpm({
      ipHash: "trigger_ip",
      kind: "deck_read",
      limit: 60,
      nowMs: t0 + 6 * 60_000,
    });

    const remainingIps = await runInDurableObject(stub, async (_inst: DeckStoreDO, state) =>
      state.storage.sql
        .exec<{ ip_hash: string }>("SELECT ip_hash FROM deck_rate_limits ORDER BY ip_hash")
        .toArray()
        .map((r) => r.ip_hash),
    );
    expect(remainingIps).toEqual(["recent_ip", "trigger_ip"]);
    expect(remainingIps).not.toContain("shared_nat_ip");
  }, 20_000);

  it("atomically prunes orphaned pin_threads on authorized pin removal and reclaims MAX_THREADS_PER_DECK", async () => {
    const stub = getDeckStoreStub("v12-orphan-thread-pruning");
    const t0 = 1_796_165_000_000;
    const payloadTwoPins = makeDeckPayloadJson(["pin-1", "pin-2"], "Two Pin Deck");

    const created = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Two Pin Deck",
      payloadJson: payloadTwoPins,
      payloadBytes: new TextEncoder().encode(payloadTwoPins).byteLength,
      ipHash: "teacher_ip",
      nowMs: t0,
    });
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Fill to MAX_THREADS_PER_DECK (200): 50 on pin-1, 150 on pin-2
    await runInDurableObject(stub, async (_inst: DeckStoreDO, state) => {
      for (let i = 0; i < 200; i += 1) {
        const pinId = i < 50 ? "pin-1" : "pin-2";
        state.storage.sql.exec(
          `INSERT INTO pin_threads
            (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES (?, ?, ?, 'curator', 'Curator', 'en', ?, NULL, 'curated', 0, ?)`,
          `thr_orph_${String(i).padStart(6, "0")}`,
          created.deckId,
          pinId,
          `Message ${i}`,
          t0 + i + 1,
        );
      }
    });

    // Confirm ceiling reached before pruning
    expect(
      await stub.appendPinThread({
        deckId: created.deckId,
        pinId: "pin-1",
        authorRole: "deaf_signer",
        authorLabel: "Student",
        language: "en",
        bodyText: "Should hit cap",
        sourceModality: "slr_live",
        slgSigned: false,
        nowMs: t0 + 1_000,
      }),
    ).toEqual({ ok: false, reason: "thread_limit_reached" });

    // Unauthorized same-IP save removing pin-2 forks and MUST NOT prune original threads
    const payloadOnePin = makeDeckPayloadJson(["pin-1"], "One Pin Deck");
    const unauthorizedFork = await stub.saveDeck({
      requestedDeckId: created.deckId,
      slug: "jwst-optics",
      title: "One Pin Deck",
      payloadJson: payloadOnePin,
      payloadBytes: new TextEncoder().encode(payloadOnePin).byteLength,
      ipHash: "teacher_ip",
      nowMs: t0 + 2_000,
    });
    expect(unauthorizedFork.forked).toBe(true);
    expect((await stub.getDeckWithThreads(created.deckId))!.threads).toHaveLength(200);

    // Authorized update with valid editToken removes pin-2 and atomically deletes its 150 orphan threads
    const prunedUpdate = await stub.saveDeck({
      requestedDeckId: created.deckId,
      editToken: created.editToken,
      slug: "jwst-optics",
      title: "One Pin Deck",
      payloadJson: payloadOnePin,
      payloadBytes: new TextEncoder().encode(payloadOnePin).byteLength,
      ipHash: "teacher_ip",
      nowMs: t0 + 3_000,
    });
    expect(prunedUpdate.forked).toBe(false);
    expect(prunedUpdate.deckId).toBe(created.deckId);
    expect(prunedUpdate.threadCount).toBe(50);

    const afterPrune = await stub.getDeckWithThreads(created.deckId);
    expect(afterPrune).not.toBeNull();
    expect(afterPrune!.threads).toHaveLength(50);
    expect(afterPrune!.threads.every((t) => t.pinId === "pin-1")).toBe(true);

    // Reclaimed capacity allows appending new threads on pin-1
    const appendedAfterPrune = await stub.appendPinThread({
      deckId: created.deckId,
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Student",
      language: "en",
      bodyText: "Capacity reclaimed!",
      sourceModality: "slr_live",
      slgSigned: false,
      nowMs: t0 + 4_000,
    });
    expect(appendedAfterPrune.ok).toBe(true);
    if (appendedAfterPrune.ok) {
      expect(appendedAfterPrune.deckThreadCount).toBe(51);
    }
  });

  it("upgrades legacy v1.1 decks and deck_rate_limits DO SQLite schemas idempotently without data loss", async () => {
    const stub = getDeckStoreStub("v12-idempotent-column-upgrade");
    const t0 = Date.parse("2027-01-03T12:00:10Z");
    const windowMin = Math.floor(t0 / 60_000);
    const legacyPayload = makeDeckPayloadJson(["pin-1"], "Legacy v1.1 Deck");
    const legacyBytes = new TextEncoder().encode(legacyPayload).byteLength;

    const upgradeReport = await runInDurableObject(
      stub,
      async (instance: DeckStoreDO, state) => {
        // Simulate a legacy v1.1 schema state before v1.2 migration
        state.storage.sql.exec("PRAGMA foreign_keys = OFF;");
        state.storage.sql.exec("DROP TABLE IF EXISTS pin_threads;");
        state.storage.sql.exec("DROP TABLE IF EXISTS decks;");
        state.storage.sql.exec("DROP TABLE IF EXISTS deck_rate_limits;");
        state.storage.sql.exec(`
          CREATE TABLE decks (
            deck_id           TEXT PRIMARY KEY,
            slug              TEXT NOT NULL,
            title             TEXT NOT NULL,
            payload_json      TEXT NOT NULL,
            payload_bytes     INTEGER NOT NULL,
            creator_ip_hash   TEXT NOT NULL,
            created_at_ms     INTEGER NOT NULL,
            updated_at_ms     INTEGER NOT NULL
          );
          CREATE TABLE pin_threads (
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
          CREATE TABLE deck_rate_limits (
            ip_hash           TEXT PRIMARY KEY,
            window_min        INTEGER NOT NULL,
            write_count       INTEGER NOT NULL DEFAULT 0,
            read_count        INTEGER NOT NULL DEFAULT 0
          );
        `);

        state.storage.sql.exec(
          `INSERT INTO decks (deck_id, slug, title, payload_json, payload_bytes, creator_ip_hash, created_at_ms, updated_at_ms)
           VALUES ('deck_legacy00001', 'jwst-optics', 'Legacy v1.1 Deck', ?, ?, 'legacy_ip', ?, ?)`,
          legacyPayload,
          legacyBytes,
          t0 - 10_000,
          t0 - 5_000,
        );
        state.storage.sql.exec(
          `INSERT INTO pin_threads (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES ('thr_legacy00001', 'deck_legacy00001', 'pin-1', 'curator', 'Curator', 'en', 'Preserved note', NULL, 'curated', 0, ?)`,
          t0 - 4_000,
        );
        state.storage.sql.exec(
          `INSERT INTO deck_rate_limits (ip_hash, window_min, write_count, read_count)
           VALUES ('legacy_ip', ?, 4, 7)`,
          windowMin,
        );

        // Run idempotent schema migration TWICE — must succeed without duplicate-column errors
        instance.ensureDeckSchema();
        instance.ensureDeckSchema();

        const deckCols = state.storage.sql
          .exec<{ name: string }>("PRAGMA table_info(decks)")
          .toArray()
          .map((c) => c.name);
        const rateCols = state.storage.sql
          .exec<{ name: string }>("PRAGMA table_info(deck_rate_limits)")
          .toArray()
          .map((c) => c.name);
        const legacyHash = state.storage.sql
          .exec<{ edit_token_hash: string | null }>(
            "SELECT edit_token_hash FROM decks WHERE deck_id = 'deck_legacy00001'",
          )
          .toArray()[0]?.edit_token_hash;
        return { deckCols, rateCols, legacyHash };
      },
    );

    expect(upgradeReport.deckCols).toContain("edit_token_hash");
    expect(upgradeReport.rateCols).toContain("deck_write_count");
    expect(upgradeReport.rateCols).toContain("thread_write_count");
    expect(upgradeReport.legacyHash).toBeNull();

    // Legacy deck and child thread remain 100% intact
    const preserved = await stub.getDeckWithThreads("deck_legacy00001");
    expect(preserved).not.toBeNull();
    expect(preserved!.title).toBe("Legacy v1.1 Deck");
    expect(preserved!.threads).toHaveLength(1);
    expect(preserved!.threads[0]?.bodyText).toBe("Preserved note");

    // Attempting to save over a legacy NULL-hash deck (even from same IP) cleanly forks
    const legacyFork = await stub.saveDeck({
      requestedDeckId: "deck_legacy00001",
      slug: "jwst-optics",
      title: "Upgraded Fork",
      payloadJson: makeDeckPayloadJson(["pin-1"], "Upgraded Fork"),
      payloadBytes: legacyBytes,
      ipHash: "legacy_ip",
      nowMs: t0 + 1_000,
    });
    expect(legacyFork.forked).toBe(true);
    expect(legacyFork.deckId).not.toBe("deck_legacy00001");
    expect(legacyFork.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Upgraded deck_rate_limits preserves carried-over deck_write_count and tracks thread_write_count separately
    const deckWriteRpm = await stub.checkDeckRpm({
      ipHash: "legacy_ip",
      kind: "deck_write",
      limit: 15,
      nowMs: t0 + 2_000,
    });
    expect(deckWriteRpm.ok).toBe(true);
    expect(deckWriteRpm.count).toBe(5);

    const threadWriteRpm = await stub.checkDeckRpm({
      ipHash: "legacy_ip",
      kind: "thread_write",
      limit: 20,
      nowMs: t0 + 2_100,
    });
    expect(threadWriteRpm.ok).toBe(true);
    expect(threadWriteRpm.count).toBe(1);
  });
});
