import { describe, expect, it, vi } from "vitest";
import type { ExhibitAsset } from "../../state/types";
import {
  CLIENT_TARGET_PAYLOAD_BYTES,
  DeckStoreError,
  EDIT_TOKEN_HEADER_NAME,
  LEGACY_CUSTOM_EXHIBITS_KEY,
  compactDeckForCloud,
  createDeckStore,
  exhibitToCloudDeckPayload,
  fetchCloudDeck,
  parseAndValidateDeckFileV2,
  postPinThread,
  publishCloudDeck,
  serializeDeckFileV2,
  type InitialThreadSeed,
} from "../deck-store";

function makeSampleExhibit(overrides: Partial<ExhibitAsset> = {}): ExhibitAsset {
  return {
    id: "custom-optics-1",
    shortLabel: "Optics Deck",
    title: "Infrared Mirror Optical Path",
    subtitle: "Gold-coated beryllium segments and cryogenic optical bench.",
    sourceKind: "custom",
    plateImage: "/exhibits/noaa-lightning.jpg",
    plateAlt: "Infrared telescope optical path schematic.",
    aspectWidth: 1600,
    aspectHeight: 900,
    pageCount: 2,
    currentPage: 1,
    extractedText: "Primary mirror segments focus infrared photons onto NIRCam.",
    attribution: {
      author: "Sightline Curator",
      license: "CC BY 4.0",
      date: "2026-12-25",
    },
    glossary: ["JWST", "NIRCam", "Primary Mirror"],
    pins: [
      {
        id: "pin-1",
        index: 1,
        x: 0.36,
        y: 0.34,
        radius: 0.14,
        title: "Primary Mirror",
        summary: "Eighteen gold-coated hexagonal segments gather infrared light.",
        signingScript: "Eighteen gold-coated segments collect faint infrared light.",
        metricsLabel: "6.5 m aperture",
        glossaryTerms: ["Primary Mirror", "JWST"],
        annotations: [],
      },
    ],
    ...overrides,
  };
}

describe("deck-store: IndexedDB autosave, cloud compaction, REST client, and .sightline.json v2 codec", () => {
  it("falls back cleanly to in-memory Map when indexedDB is unavailable, preserves pdfBuffer, and migrates v1 localStorage once", async () => {
    const legacyExhibit = makeSampleExhibit({ id: "legacy-v1-exhibit", title: "Legacy V1 Upload" });
    const mockStorage = new Map<string, string>([
      [LEGACY_CUSTOM_EXHIBITS_KEY, JSON.stringify([legacyExhibit])],
    ]);
    const fakeLocalStorage = {
      getItem: (k: string) => mockStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mockStorage.set(k, v);
      },
      removeItem: (k: string) => {
        mockStorage.delete(k);
      },
    };

    const store = createDeckStore({
      indexedDB: null,
      localStorage: fakeLocalStorage,
    });

    await store.init();
    expect(store.isUsingFallback()).toBe(true);

    // Migrated v1 entry is present and migration marker is stored
    const migrated = await store.getCustomExhibit("legacy-v1-exhibit");
    expect(migrated?.exhibit.title).toBe("Legacy V1 Upload");
    expect(await store.getMeta<boolean>("migratedFromLocalStorageV1")).toBe(true);

    // Saving a new custom exhibit preserves raw PDF ArrayBuffer across reads
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer;
    const exhibit = makeSampleExhibit();
    await store.saveCustomExhibit({
      id: exhibit.id,
      exhibit,
      pdfBuffer: pdfBytes,
      cloudDeckId: "deck_abc123def456",
    });

    const loaded = await store.getCustomExhibit(exhibit.id);
    expect(loaded?.cloudDeckId).toBe("deck_abc123def456");
    expect(loaded?.pdfBuffer?.byteLength).toBe(8);

    // Built-in exhibit patches & Q&A threads autosave cleanly
    await store.saveExhibitPatch({
      exhibitId: "noaa-lightning",
      pins: exhibit.pins,
      glossary: ["NOAA", "30-30 Rule"],
    });
    const patch = await store.getExhibitPatch("noaa-lightning");
    expect(patch?.glossary).toEqual(["NOAA", "30-30 Rule"]);

    await store.deleteCustomExhibit("legacy-v1-exhibit");
    expect(await store.getCustomExhibit("legacy-v1-exhibit")).toBeNull();
  });

  it("compacts oversized raster decks <= 240 KiB iteratively and falls back cleanly to crisp SVG schematic when needed", async () => {
    // Built-in path stays verbatim
    const builtinExhibit = makeSampleExhibit({ plateImage: "/exhibits/noaa-lightning.jpg" });
    const builtinResult = await compactDeckForCloud(builtinExhibit);
    expect(builtinResult.deck.plateImage).toBe("/exhibits/noaa-lightning.jpg");
    expect(builtinResult.compacted).toBe(false);
    expect(builtinResult.usedSchematicFallback).toBe(false);
    expect(builtinResult.payloadBytes).toBeLessThanOrEqual(CLIENT_TARGET_PAYLOAD_BYTES);

    // Oversized raster triggers iterative re-encoding (1280/0.78 -> 960/0.62 -> 720/0.48)
    const hugeBase64 = "A".repeat(320_000);
    const hugeExhibit = makeSampleExhibit({
      plateImage: `data:image/png;base64,${hugeBase64}`,
    });

    const attempts: Array<{ maxWidth: number; quality: number }> = [];
    const compactedViaReencode = await compactDeckForCloud(hugeExhibit, [], {
      reencodeImage: async (_dataUrl, maxWidth, quality) => {
        attempts.push({ maxWidth, quality });
        if (maxWidth === 960) {
          return `data:image/webp;base64,${"B".repeat(40_000)}`;
        }
        return `data:image/webp;base64,${"A".repeat(260_000)}`;
      },
    });
    expect(attempts).toEqual([
      { maxWidth: 1280, quality: 0.78 },
      { maxWidth: 960, quality: 0.62 },
    ]);
    expect(compactedViaReencode.compacted).toBe(true);
    expect(compactedViaReencode.usedSchematicFallback).toBe(false);
    expect(compactedViaReencode.payloadBytes).toBeLessThanOrEqual(CLIENT_TARGET_PAYLOAD_BYTES);

    // When re-encoding still exceeds 240 KiB, falls back honestly to lightweight SVG schematic (<4KB)
    const schematicFallback = await compactDeckForCloud(hugeExhibit, [], {
      reencodeImage: async () => null,
    });
    expect(schematicFallback.compacted).toBe(true);
    expect(schematicFallback.usedSchematicFallback).toBe(true);
    expect(schematicFallback.deck.plateImage).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(schematicFallback.deck.plateImage.length).toBeLessThan(4096);
    expect(schematicFallback.payloadBytes).toBeLessThanOrEqual(CLIENT_TARGET_PAYLOAD_BYTES);
  });

  it("calls POST/GET /api/decks and POST /api/decks/:id/threads and blocks EULA §3.5 or BYOK secrets before network", async () => {
    const fetchCalls: Array<{ url: string; method: string; body?: string }> = [];
    const deckPayload = exhibitToCloudDeckPayload(makeSampleExhibit());

    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push({ url, method: init.method ?? "GET", body: init.body ? String(init.body) : undefined });

      if (url.endsWith("/api/decks") && init.method === "POST") {
        return new Response(
          JSON.stringify({
            deckId: "deck_a1b2c3d4e5f6",
            sharePath: "/?deck=deck_a1b2c3d4e5f6",
            payloadBytes: 1200,
            threadCount: 1,
            forked: false,
            createdAtMs: 1796161000000,
            updatedAtMs: 1796161000000,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/decks/deck_a1b2c3d4e5f6") && (!init.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            deckId: "deck_a1b2c3d4e5f6",
            deck: deckPayload,
            threads: [],
            createdAtMs: 1796161000000,
            updatedAtMs: 1796161000000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/decks/deck_a1b2c3d4e5f6/threads") && init.method === "POST") {
        return new Response(
          JSON.stringify({
            thread: {
              threadId: "thr_a1b2c3d4e5f6",
              deckId: "deck_a1b2c3d4e5f6",
              pinId: "pin-1",
              authorRole: "deaf_signer",
              authorLabel: "Alex (Deaf)",
              language: "en",
              bodyText: "How thick is the gold coating on each beryllium segment?",
              sourceModality: "slr_live",
              slgSigned: false,
              createdAtMs: 1796161005000,
            },
            deckThreadCount: 1,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ error: { code: "deck_not_found", message: "Not found" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    });

    const seedThread: InitialThreadSeed = {
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Alex (Deaf)",
      language: "en",
      bodyText: "How thick is the gold coating on each beryllium segment?",
      sourceModality: "slr_live",
      slgSigned: false,
    };

    const created = await publishCloudDeck({
      apiBaseUrl: "https://sightline.test",
      deck: deckPayload,
      initialThreads: [seedThread],
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    expect(created.deckId).toBe("deck_a1b2c3d4e5f6");

    const fetched = await fetchCloudDeck({
      apiBaseUrl: "https://sightline.test",
      deckId: "deck_a1b2c3d4e5f6",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    expect(fetched.deck.title).toBe("Infrared Mirror Optical Path");

    const posted = await postPinThread({
      apiBaseUrl: "https://sightline.test",
      deckId: "deck_a1b2c3d4e5f6",
      thread: seedThread,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    expect(posted.thread.threadId).toBe("thr_a1b2c3d4e5f6");
    expect(fetchCalls).toHaveLength(3);

    // Client-side EULA §3.5 block prevents network call
    await expect(
      postPinThread({
        apiBaseUrl: "https://sightline.test",
        deckId: "deck_a1b2c3d4e5f6",
        thread: {
          ...seedThread,
          bodyText: "Diagnose leukemia from this patient CBC blood panel and prescribe medication.",
        },
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "prohibited_domain" });
    expect(fetchCalls).toHaveLength(3);

    // Client-side BYOK key leak block prevents network call
    await expect(
      publishCloudDeck({
        apiBaseUrl: "https://sightline.test",
        deck: {
          ...deckPayload,
          subtitle: "Do not leak s8k_sk_liveSecretKey12345 in public deck",
        },
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(DeckStoreError);
    expect(fetchCalls).toHaveLength(3);
  });

  it("round-trips .sightline.json v2 files, sanitizes SVG plates, and rejects XSS schemes, secrets, and EULA §3.5 violations", () => {
    const exhibit = makeSampleExhibit({
      plateImage:
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#111"/></svg>'),
    });

    const json = serializeDeckFileV2(exhibit, [
      {
        pinId: "pin-1",
        authorRole: "hearing_partner",
        authorLabel: "Docent",
        language: "en",
        bodyText: "Each gold layer is roughly 100 nanometers thick.",
        sourceModality: "typed_reply",
        slgSigned: true,
      },
    ]);

    const parsed = parseAndValidateDeckFileV2(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.file.format).toBe("sightline-deck");
      expect(parsed.file.schemaVersion).toBe(2);
      expect(parsed.exhibit.title).toBe(exhibit.title);
      expect(parsed.threads).toHaveLength(1);
    }

    // Disallowed javascript: URI rejected cleanly
    const xssPayload = JSON.parse(json) as { deck: { plateImage: string } };
    xssPayload.deck.plateImage = "javascript:alert(1)";
    const xssRes = parseAndValidateDeckFileV2(JSON.stringify(xssPayload));
    expect(xssRes.ok).toBe(false);
    if (!xssRes.ok) {
      expect(xssRes.code).toBe("unsafe_svg_payload");
    }

    // Embedded SVG <script> / onload= is sanitized cleanly via sanitizeSvgMarkup
    const dirtySvgPayload = JSON.parse(json) as { deck: { plateImage: string } };
    dirtySvgPayload.deck.plateImage =
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="evil()"><script>bad()</script><rect width="100" height="100" fill="#272729"/></svg>',
      );
    const cleanSvgRes = parseAndValidateDeckFileV2(JSON.stringify(dirtySvgPayload));
    expect(cleanSvgRes.ok).toBe(true);
    if (cleanSvgRes.ok) {
      const decoded = decodeURIComponent(cleanSvgRes.exhibit.plateImage.split(",")[1] ?? "");
      expect(decoded).not.toMatch(/<script/i);
      expect(decoded).not.toMatch(/onload=/i);
      expect(decoded).toContain("<rect");
    }

    // Prohibited EULA §3.5 content rejected cleanly
    const prohibitedPayload = JSON.parse(json) as { deck: { title: string } };
    prohibitedPayload.deck.title = "Emergency room stroke triage and call 911 heart attack protocol";
    const policyRes = parseAndValidateDeckFileV2(JSON.stringify(prohibitedPayload));
    expect(policyRes.ok).toBe(false);
    if (!policyRes.ok) {
      expect(policyRes.code).toBe("prohibited_domain");
    }

    // Embedded Sign-Speak API key rejected cleanly
    const secretPayload = JSON.parse(json) as { deck: { subtitle: string } };
    secretPayload.deck.subtitle = "Leaked key s8k_pk_testSecretValue1234";
    const secretRes = parseAndValidateDeckFileV2(JSON.stringify(secretPayload));
    expect(secretRes.ok).toBe(false);
    if (!secretRes.ok) {
      expect(secretRes.code).toBe("secret_detected");
    }
  });

  it("persists editToken per deck in IndexedDB, forwards body + X-Sightline-Edit-Token on publishCloudDeck, renames single custom exhibit, and writes only dirty records", async () => {
    const store = createDeckStore({ indexedDB: null, localStorage: null });
    await store.init();

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer;
    const exhibitA = makeSampleExhibit({ id: "custom-a", title: "Deck A Original", shortLabel: "Deck A" });
    const exhibitB = makeSampleExhibit({ id: "custom-b", title: "Deck B Original", shortLabel: "Deck B" });

    // Save with cloudDeckId + editToken
    await store.saveCustomExhibit({
      id: exhibitA.id,
      exhibit: exhibitA,
      pdfBuffer: pdfBytes,
      cloudDeckId: "deck_owner123456",
      editToken: "sltk_owner_secret_token_987654",
    });
    await store.saveCustomExhibit({
      id: exhibitB.id,
      exhibit: exhibitB,
    });

    expect(await store.getEditToken("deck_owner123456")).toBe("sltk_owner_secret_token_987654");
    expect(await store.getEditToken("deck_unknown0000")).toBeNull();

    // Subsequent single-record pin edit omitting editToken & pdfBuffer preserves BOTH cleanly
    await store.saveCustomExhibit({
      id: exhibitA.id,
      exhibit: { ...exhibitA, subtitle: "Updated subtitle after pin edit" },
    });
    const reloadedA = await store.getCustomExhibit(exhibitA.id);
    expect(reloadedA?.editToken).toBe("sltk_owner_secret_token_987654");
    expect(reloadedA?.cloudDeckId).toBe("deck_owner123456");
    expect(reloadedA?.pdfBuffer?.byteLength).toBe(8);

    // Built-in exhibit patch also persists & resolves editToken via getEditToken
    await store.saveExhibitPatch({
      exhibitId: "noaa-lightning",
      pins: exhibitA.pins,
      glossary: ["NOAA"],
      cloudDeckId: "deck_patch123456",
      editToken: "sltk_patch_token_abcdef123456",
    });
    expect(await store.getEditToken("deck_patch123456")).toBe("sltk_patch_token_abcdef123456");

    // Direct setEditToken / deleteEditToken works cleanly
    await store.setEditToken("deck_direct12345", "sltk_direct_token_xyz1234567");
    expect(await store.getEditToken("deck_direct12345")).toBe("sltk_direct_token_xyz1234567");
    await store.deleteEditToken("deck_direct12345");
    expect(await store.getEditToken("deck_direct12345")).toBeNull();

    // renameCustomExhibit updates ONLY the target exhibit, preserves pdfBuffer/editToken/cloudDeckId
    const renamed = await store.renameCustomExhibit(
      exhibitA.id,
      "James Webb Mirror Guide",
      "JWST Mirror",
    );
    expect(renamed?.exhibit.title).toBe("James Webb Mirror Guide");
    expect(renamed?.exhibit.shortLabel).toBe("JWST Mirror");
    expect(renamed?.editToken).toBe("sltk_owner_secret_token_987654");
    expect(renamed?.pdfBuffer?.byteLength).toBe(8);
    expect((await store.getCustomExhibit(exhibitB.id))?.exhibit.title).toBe("Deck B Original");
    expect(await store.renameCustomExhibit("missing-id", "Nope")).toBeNull();

    // Rejects empty title or prohibited EULA §3.5 title on rename
    await expect(store.renameCustomExhibit(exhibitA.id, "   ")).rejects.toMatchObject({
      code: "invalid_parameter",
    });
    await expect(
      store.renameCustomExhibit(exhibitA.id, "Clinical CBC blood panel leukemia diagnosis guide"),
    ).rejects.toMatchObject({ code: "prohibited_domain" });

    // Dirty single-record batch saver writes ONLY changed custom exhibits
    const unchangedWritten = await store.saveDirtyCustomExhibits([
      {
        id: exhibitA.id,
        exhibit: renamed!.exhibit,
        cloudDeckId: renamed!.cloudDeckId,
        editToken: renamed!.editToken,
        pdfBuffer: renamed!.pdfBuffer,
      },
      { id: exhibitB.id, exhibit: exhibitB },
    ]);
    expect(unchangedWritten).toEqual([]);

    const dirtyWritten = await store.saveDirtyCustomExhibits([
      {
        id: exhibitA.id,
        exhibit: renamed!.exhibit,
        cloudDeckId: renamed!.cloudDeckId,
        editToken: renamed!.editToken,
        pdfBuffer: renamed!.pdfBuffer,
      },
      {
        id: exhibitB.id,
        exhibit: { ...exhibitB, subtitle: "Only Deck B changed" },
      },
    ]);
    expect(dirtyWritten).toEqual(["custom-b"]);

    // publishCloudDeck forwards editToken in BOTH request body and X-Sightline-Edit-Token header
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    const fetchFn = vi.fn(async (_input: string | URL | Request, init: RequestInit = {}) => {
      capturedHeaders = (init.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          deckId: "deck_owner123456",
          sharePath: "/?deck=deck_owner123456",
          editToken: "sltk_owner_secret_token_987654",
          payloadBytes: 900,
          threadCount: 0,
          forked: false,
          createdAtMs: 1796161000000,
          updatedAtMs: 1796161100000,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const published = await publishCloudDeck({
      apiBaseUrl: "https://sightline.test",
      deck: exhibitToCloudDeckPayload(renamed!.exhibit),
      deckId: "deck_owner123456",
      editToken: "sltk_owner_secret_token_987654",
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(capturedHeaders[EDIT_TOKEN_HEADER_NAME]).toBe("sltk_owner_secret_token_987654");
    expect(capturedBody["editToken"]).toBe("sltk_owner_secret_token_987654");
    expect(capturedBody["deckId"]).toBe("deck_owner123456");
    expect(published.editToken).toBe("sltk_owner_secret_token_987654");

    // Shareable .sightline.json export must NEVER leak editToken
    const exportedJson = serializeDeckFileV2(renamed!.exhibit);
    expect(exportedJson).not.toContain("sltk_owner_secret_token_987654");
  });
});
