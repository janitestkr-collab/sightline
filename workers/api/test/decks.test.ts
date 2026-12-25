import { env } from "cloudflare:workers";
import { reset, runInDurableObject, SELF } from "cloudflare:test";
import {
  CreateDeckResponseSchema,
  CreatePinThreadResponseSchema,
  DECK_STORAGE_POLICY,
  GetDeckResponseSchema,
} from "@sightline/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetGuardDO } from "../src/budget-guard-do.js";

function makeValidDeckRequest(overrides: Record<string, unknown> = {}) {
  return {
    deck: {
      schemaVersion: 2,
      slug: "jwst-optics",
      shortLabel: "JWST Optics",
      title: "James Webb Space Telescope Optical Path",
      subtitle: "Gold-coated beryllium primary mirror and five-layer Kapton sunshield.",
      sourceKind: "builtin",
      plateImage: "/exhibits/jwst-optics.jpg",
      plateAlt: "Diagram of the James Webb Space Telescope optical path.",
      aspectWidth: 1600,
      aspectHeight: 900,
      pageCount: 1,
      currentPage: 1,
      extractedText: "Primary mirror segments focus faint infrared light onto the secondary mirror.",
      attribution: {
        author: "NASA / Goddard Space Flight Center / STScI",
        license: "Public Domain (PD-USGov-NASA, 17 U.S.C. § 105)",
        date: "2022-07-12",
        sourceUrl: "https://science.nasa.gov/mission/webb/optics/",
      },
      glossary: ["JWST", "Beryllium", "Kapton Sunshield"],
      pins: [
        {
          id: "jwst-primary",
          index: 1,
          x: 0.36,
          y: 0.34,
          radius: 0.14,
          pageNumber: 1,
          origin: "builtin",
          confidence: 0.95,
          title: "18-Segment Gold Primary Mirror",
          summary: "Eighteen hexagonal beryllium segments collect faint infrared light.",
          signingScript: "Eighteen gold-coated beryllium mirrors gather faint infrared light from early galaxies.",
          metricsLabel: "6.5 m aperture",
          glossaryTerms: ["JWST", "Beryllium"],
          annotations: [],
        },
      ],
    },
    initialThreads: [
      {
        pinId: "jwst-primary",
        authorRole: "deaf_signer",
        authorLabel: "Deaf Student",
        language: "en",
        bodyText: "Why does Webb use gold instead of aluminum on the mirror?",
        aslGlossHint: "WHY WEBB USE GOLD NOT ALUMINUM",
        sourceModality: "slr_live",
        slgSigned: false,
      },
    ],
    ...overrides,
  };
}

function makeChunkedStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let idx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx]!);
        idx += 1;
      } else {
        controller.close();
      }
    },
  });
}

describe("Cloud Decks & Collaborative Pin Q&A API (/api/decks*)", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await reset();
  });

  it("POST /api/decks, GET /api/decks/:id, and POST /api/decks/:id/threads work $0 without SIGN_SPEAK_API_KEY and sanitize control chars", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. Works even with SIGN_SPEAK_API_KEY completely unset ($0 invariant)
    const workerModule = await import("../src/index.js");
    const keylessEnv = { ...env, SIGN_SPEAK_API_KEY: undefined };

    const reqPayload = makeValidDeckRequest();
    reqPayload.deck.title = "  JWST\x00\x07 Optical\r\nPath  ";

    const createRes = await workerModule.default.fetch(
      new Request("https://sightline.test/api/decks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.11",
        },
        body: JSON.stringify(reqPayload),
      }),
      keylessEnv,
    );

    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("Cache-Control")).toBe("no-store");
    const created = CreateDeckResponseSchema.parse(await createRes.json());
    expect(created.sharePath).toBe(`/?deck=${created.deckId}`);
    expect(created.threadCount).toBe(1);
    expect(created.forked).toBe(false);
    expect(created.payloadBytes).toBeGreaterThan(100);

    // 2. GET /api/decks/:id returns sanitized deck + initial thread and omits creator_ip_hash
    const getRes = await SELF.fetch(`https://sightline.test/api/decks/${created.deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.12" },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Cache-Control")).toBe("no-store");
    const rawGetBody = await getRes.json();
    expect(JSON.stringify(rawGetBody)).not.toContain("creator_ip_hash");
    const fetched = GetDeckResponseSchema.parse(rawGetBody);
    expect(fetched.deck.title).toBe("JWST Optical\nPath");
    expect(fetched.threads).toHaveLength(1);
    expect(fetched.threads[0]?.pinId).toBe("jwst-primary");

    // 3. POST /api/decks/:id/threads appends hearing reply and returns 201 Created
    const threadRes = await SELF.fetch(
      `https://sightline.test/api/decks/${created.deckId}/threads`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.12",
        },
        body: JSON.stringify({
          pinId: "jwst-primary",
          authorRole: "hearing_partner",
          authorLabel: "  Museum\x00 Docent ",
          language: "en",
          bodyText: "Gold reflects ninety-eight percent of mid-infrared light.\x07",
          sourceModality: "typed_reply",
          slgSigned: true,
        }),
      },
    );
    expect(threadRes.status).toBe(201);
    expect(threadRes.headers.get("Cache-Control")).toBe("no-store");
    const posted = CreatePinThreadResponseSchema.parse(await threadRes.json());
    expect(posted.deckThreadCount).toBe(2);
    expect(posted.thread.authorLabel).toBe("Museum Docent");
    expect(posted.thread.bodyText).toBe(
      "Gold reflects ninety-eight percent of mid-infrared light.",
    );
    expect(posted.thread.slgSigned).toBe(true);

    // Verify GET now includes both threads in chronological order
    const getRes2 = await SELF.fetch(`https://sightline.test/api/decks/${created.deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.12" },
    });
    const fetched2 = GetDeckResponseSchema.parse(await getRes2.json());
    expect(fetched2.threads).toHaveLength(2);
    expect(fetched2.threads[1]?.threadId).toBe(posted.thread.threadId);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("protects decks against cross-IP overwrites via automatic forking while allowing same-IP updates", async () => {
    const createRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.21",
      },
      body: JSON.stringify(makeValidDeckRequest()),
    });
    expect(createRes.status).toBe(201);
    const created = CreateDeckResponseSchema.parse(await createRes.json());

    // Same IP updates in place
    const sameIpBody = makeValidDeckRequest({ deckId: created.deckId });
    sameIpBody.deck.title = "Updated by Author";
    const updateRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.21",
      },
      body: JSON.stringify(sameIpBody),
    });
    expect(updateRes.status).toBe(201);
    const updated = CreateDeckResponseSchema.parse(await updateRes.json());
    expect(updated.deckId).toBe(created.deckId);
    expect(updated.forked).toBe(false);
    expect(updated.threadCount).toBe(1);

    // Different IP attempting to save with author's deckId MUST fork
    const otherIpBody = makeValidDeckRequest({ deckId: created.deckId });
    otherIpBody.deck.title = "Cross-IP Fork";
    const forkRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.22",
      },
      body: JSON.stringify(otherIpBody),
    });
    expect(forkRes.status).toBe(201);
    const forked = CreateDeckResponseSchema.parse(await forkRes.json());
    expect(forked.forked).toBe(true);
    expect(forked.deckId).not.toBe(created.deckId);

    // Original author's deck remains untouched
    const origGet = await SELF.fetch(`https://sightline.test/api/decks/${created.deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.22" },
    });
    const origData = GetDeckResponseSchema.parse(await origGet.json());
    expect(origData.deck.title).toBe("Updated by Author");
  });

  it("enforces 415 invalid_content_type and 413 payload ceilings (Content-Length and chunked UTF-8 streams)", async () => {
    // 1. 415 on POST /api/decks with text/plain
    const badCtDeck = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "CF-Connecting-IP": "198.51.100.31",
      },
      body: JSON.stringify(makeValidDeckRequest()),
    });
    expect(badCtDeck.status).toBe(415);
    expect(((await badCtDeck.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_content_type",
    );

    // 2. 413 deck_payload_too_large via pre-parse Content-Length header
    const clOversizedDeck = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(DECK_STORAGE_POLICY.MAX_DECK_PAYLOAD_BYTES + 1),
        "CF-Connecting-IP": "198.51.100.31",
      },
      body: "{}",
    });
    expect(clOversizedDeck.status).toBe(413);
    expect(((await clOversizedDeck.json()) as { error: { code: string } }).error.code).toBe(
      "deck_payload_too_large",
    );

    // 3. 413 deck_payload_too_large via chunked ReadableStream (no Content-Length) exceeding 256 KiB
    const chunk64k = new Uint8Array(65_536).fill(0x61); // 'a'
    const workerModule = await import("../src/index.js");
    const streamedOversizedDeck = await workerModule.default.fetch(
      new Request("https://sightline.test/api/decks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.31",
        },
        body: makeChunkedStream([chunk64k, chunk64k, chunk64k, chunk64k, new Uint8Array([0x7d])]),
      }),
      env,
    );
    expect(streamedOversizedDeck.status).toBe(413);
    expect(((await streamedOversizedDeck.json()) as { error: { code: string } }).error.code).toBe(
      "deck_payload_too_large",
    );

    // 4. Create valid deck to test thread 415 and 413
    const okDeckRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.31",
      },
      body: JSON.stringify(makeValidDeckRequest()),
    });
    const { deckId } = CreateDeckResponseSchema.parse(await okDeckRes.json());

    // 415 on POST /api/decks/:id/threads
    const badCtThread = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "CF-Connecting-IP": "198.51.100.31",
      },
      body: "{}",
    });
    expect(badCtThread.status).toBe(415);
    expect(((await badCtThread.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_content_type",
    );

    // 413 payload_too_large via Content-Length on threads
    const clOversizedThread = await SELF.fetch(
      `https://sightline.test/api/decks/${deckId}/threads`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(DECK_STORAGE_POLICY.MAX_THREAD_PAYLOAD_BYTES + 1),
          "CF-Connecting-IP": "198.51.100.31",
        },
        body: "{}",
      },
    );
    expect(clOversizedThread.status).toBe(413);
    expect(((await clOversizedThread.json()) as { error: { code: string } }).error.code).toBe(
      "payload_too_large",
    );

    // 413 payload_too_large via chunked stream (> 8 KiB UTF-8) on threads
    const chunk5k = new Uint8Array(5_000).fill(0x61);
    const streamedOversizedThread = await workerModule.default.fetch(
      new Request(`https://sightline.test/api/decks/${deckId}/threads`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.31",
        },
        body: makeChunkedStream([chunk5k, chunk5k]),
      }),
      env,
    );
    expect(streamedOversizedThread.status).toBe(413);
    expect(((await streamedOversizedThread.json()) as { error: { code: string } }).error.code).toBe(
      "payload_too_large",
    );
  });

  it("blocks EULA §3.5 prohibited domains with 400 prohibited_domain and writes 0 SQLite rows", async () => {
    const deckStore = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("decks-store"));

    // 1. Prohibited content in deck pin script
    const badDeck = makeValidDeckRequest();
    badDeck.deck.pins[0]!.signingScript =
      "Interpret these CBC blood panel results to diagnose leukemia and prescribe dosage.";
    const r1 = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.41",
      },
      body: JSON.stringify(badDeck),
    });
    expect(r1.status).toBe(400);
    expect(((await r1.json()) as { error: { code: string } }).error.code).toBe("prohibited_domain");

    // 2. Prohibited content in initialThreads
    const badSeedDeck = makeValidDeckRequest();
    badSeedDeck.initialThreads = [
      {
        pinId: "jwst-primary",
        authorRole: "deaf_signer",
        authorLabel: "User",
        language: "en",
        bodyText: "Police traffic stop interrogation and Miranda rights warning.",
        aslGlossHint: "",
        sourceModality: "slr_live",
        slgSigned: false,
      },
    ];
    const r2 = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.41",
      },
      body: JSON.stringify(badSeedDeck),
    });
    expect(r2.status).toBe(400);
    expect(((await r2.json()) as { error: { code: string } }).error.code).toBe("prohibited_domain");

    // Verify 0 rows were written to decks or pin_threads
    const zeroCount = await runInDurableObject(deckStore, async (_inst, state) => ({
      decks: Number(
        state.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM decks").toArray()[0]?.cnt ?? -1,
      ),
      threads: Number(
        state.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pin_threads").toArray()[0]?.cnt ?? -1,
      ),
    }));
    expect(zeroCount).toEqual({ decks: 0, threads: 0 });

    // 3. Prohibited content on POST /api/decks/:id/threads writes 0 thread rows
    const okRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.41",
      },
      body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
    });
    const { deckId } = CreateDeckResponseSchema.parse(await okRes.json());

    const badThreadRes = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.41",
      },
      body: JSON.stringify({
        pinId: "jwst-primary",
        authorRole: "hearing_partner",
        authorLabel: "Responder",
        language: "en",
        bodyText: "Approve or deny a mortgage loan underwriting eligibility decision.",
        sourceModality: "typed_reply",
        slgSigned: false,
      }),
    });
    expect(badThreadRes.status).toBe(400);
    expect(((await badThreadRes.json()) as { error: { code: string } }).error.code).toBe(
      "prohibited_domain",
    );

    const getAfter = await SELF.fetch(`https://sightline.test/api/decks/${deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.41" },
    });
    expect(GetDeckResponseSchema.parse(await getAfter.json()).threads).toHaveLength(0);
  });

  it("blocks embedded Sign-Speak API keys with 400 secret_detected across decks, SVGs, and threads", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const leakedSecret = "s8k_sk_live_accidental_leak_9999";
    const leakedPub = "s8k_pk_pub_accidental_leak_8888";

    // 1. Secret in deck extractedText
    const secretDeck = makeValidDeckRequest();
    secretDeck.deck.extractedText = `Notes with key ${leakedSecret} inside.`;
    const r1 = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.51",
      },
      body: JSON.stringify(secretDeck),
    });
    expect(r1.status).toBe(400);
    const r1Text = await r1.text();
    expect((JSON.parse(r1Text) as { error: { code: string } }).error.code).toBe("secret_detected");
    expect(r1Text).not.toContain(leakedSecret);

    // 2. Publishable key hidden inside base64 SVG data URI
    const svgWithKey = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text>${leakedPub}</text></svg>`;
    const svgSecretDeck = makeValidDeckRequest();
    svgSecretDeck.deck.plateImage = `data:image/svg+xml;base64,${btoa(svgWithKey)}`;
    const r2 = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.51",
      },
      body: JSON.stringify(svgSecretDeck),
    });
    expect(r2.status).toBe(400);
    expect(((await r2.json()) as { error: { code: string } }).error.code).toBe("secret_detected");

    // 3. Secret inside POST /api/decks/:id/threads
    const okRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.51",
      },
      body: JSON.stringify(makeValidDeckRequest()),
    });
    const { deckId } = CreateDeckResponseSchema.parse(await okRes.json());

    const r3 = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.51",
      },
      body: JSON.stringify({
        pinId: "jwst-primary",
        authorRole: "hearing_partner",
        authorLabel: "Helper",
        language: "en",
        bodyText: `Try using ${leakedSecret} for live mode`,
        sourceModality: "typed_reply",
        slgSigned: false,
      }),
    });
    expect(r3.status).toBe(400);
    expect(((await r3.json()) as { error: { code: string } }).error.code).toBe("secret_detected");

    // Confirm secret never leaked to error logs
    const logged = errSpy.mock.calls.flat().map(String).join("\n");
    expect(logged).not.toContain(leakedSecret);
    expect(logged).not.toContain(leakedPub);
  });

  it("rejects unsafe plateImage URIs and dangerous SVG payloads with 400 unsafe_svg_payload while allowing clean SVGs", async () => {
    const unsafePlates = [
      "javascript:alert(1)",
      "https://evil.example/image.png",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "/exhibits/../etc/passwd.png",
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg><script>alert(1)</script></svg>')}`,
      `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')}`,
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg><foreignObject><div>x</div></foreignObject></svg>')}`,
      `data:image/svg+xml;base64,${btoa('<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>')}`,
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>')}`,
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg><a href="java\tscript:alert(1)"><rect width="10" height="10"/></a></svg>')}`,
      `data:image/svg+xml;base64,${btoa('<svg><iframe src="https://evil.example"></iframe></svg>')}`,
      `data:image/svg+xml;base64,${btoa('<svg><object data="x"></object></svg>')}`,
      `data:image/svg+xml;base64,${btoa('<svg><embed src="x"/></svg>')}`,
      "data:image/svg+xml;base64,%%%not-valid-base64%%%",
    ];

    for (let i = 0; i < unsafePlates.length; i += 1) {
      const payload = makeValidDeckRequest();
      payload.deck.plateImage = unsafePlates[i]!;
      const res = await SELF.fetch("https://sightline.test/api/decks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": `198.51.100.${60 + i}`,
        },
        body: JSON.stringify(payload),
      });
      expect(res.status, `unsafe plate #${i} should be 400`).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        "unsafe_svg_payload",
      );
    }

    // Benign SVG containing normal attributes (`version="1.1"`, `font="14px"`, `width="100%"`, `xmlns`) MUST succeed
    const cleanSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="100%" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#090b10"/><text x="40" y="60" font="14px sans-serif" fill="#eef3ff">Optical Path</text></svg>';
    const cleanPayload = makeValidDeckRequest();
    cleanPayload.deck.plateImage = `data:image/svg+xml;charset=utf-8,${cleanSvg}`;
    const cleanRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.78",
      },
      body: JSON.stringify(cleanPayload),
    });
    expect(cleanRes.status).toBe(201);
  });

  it("returns canonical 400 invalid_parameter, 404 deck_not_found/pin_not_found, and 409 thread_limit_reached", async () => {
    // Malformed deckId format & malformed percent encoding
    const badIdGet = await SELF.fetch("https://sightline.test/api/decks/not_a_valid_id", {
      headers: { "CF-Connecting-IP": "198.51.100.81" },
    });
    expect(badIdGet.status).toBe(400);
    expect(((await badIdGet.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_parameter",
    );

    const malformedPct = await SELF.fetch("https://sightline.test/api/decks/%E0%A4%A", {
      headers: { "CF-Connecting-IP": "198.51.100.81" },
    });
    expect(malformedPct.status).toBe(400);
    expect(((await malformedPct.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_parameter",
    );

    // Malformed JSON syntax and control-char-only required title -> 400 invalid_parameter
    const badJsonRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.81",
      },
      body: "{not-valid-json",
    });
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_parameter",
    );

    const blankTitleDeck = makeValidDeckRequest();
    blankTitleDeck.deck.title = "\x00\x07   ";
    const blankTitleRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.81",
      },
      body: JSON.stringify(blankTitleDeck),
    });
    expect(blankTitleRes.status).toBe(400);
    expect(((await blankTitleRes.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_parameter",
    );

    // 404 deck_not_found on GET and POST threads
    const notFoundGet = await SELF.fetch("https://sightline.test/api/decks/deck_nonexistent12", {
      headers: { "CF-Connecting-IP": "198.51.100.81" },
    });
    expect(notFoundGet.status).toBe(404);
    expect(((await notFoundGet.json()) as { error: { code: string } }).error.code).toBe(
      "deck_not_found",
    );

    const notFoundThread = await SELF.fetch(
      "https://sightline.test/api/decks/deck_nonexistent12/threads",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.81",
        },
        body: JSON.stringify({
          pinId: "jwst-primary",
          authorRole: "curator",
          authorLabel: "Curator",
          language: "en",
          bodyText: "Note",
          sourceModality: "curated",
          slgSigned: false,
        }),
      },
    );
    expect(notFoundThread.status).toBe(404);
    expect(((await notFoundThread.json()) as { error: { code: string } }).error.code).toBe(
      "deck_not_found",
    );

    // Create deck -> test 404 pin_not_found and 409 thread_limit_reached
    const okDeck = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.81",
      },
      body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
    });
    const { deckId } = CreateDeckResponseSchema.parse(await okDeck.json());

    const badPin = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.81",
      },
      body: JSON.stringify({
        pinId: "missing-pin-id",
        authorRole: "curator",
        authorLabel: "Curator",
        language: "en",
        bodyText: "Hello",
        sourceModality: "curated",
        slgSigned: false,
      }),
    });
    expect(badPin.status).toBe(404);
    expect(((await badPin.json()) as { error: { code: string } }).error.code).toBe("pin_not_found");

    // Seed 200 threads directly in decks-store DO and assert HTTP 409 thread_limit_reached
    const deckStore = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("decks-store"));
    await runInDurableObject(deckStore, async (_inst, state) => {
      const now = Date.now();
      for (let i = 0; i < DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK; i += 1) {
        state.storage.sql.exec(
          `INSERT INTO pin_threads
            (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES (?, ?, 'jwst-primary', 'curator', 'Curator', 'en', ?, NULL, 'curated', 0, ?)`,
          `thr_cap_${String(i).padStart(6, "0")}`,
          deckId,
          `Seeded ${i}`,
          now + i,
        );
      }
    });

    const overCap = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.82",
      },
      body: JSON.stringify({
        pinId: "jwst-primary",
        authorRole: "deaf_signer",
        authorLabel: "Visitor",
        language: "en",
        bodyText: "One too many",
        sourceModality: "slr_live",
        slgSigned: false,
      }),
    });
    expect(overCap.status).toBe(409);
    expect(((await overCap.json()) as { error: { code: string } }).error.code).toBe(
      "thread_limit_reached",
    );
  });

  it("proves zero interference between decks-store 429 RPM exhaustion and global credit ledger /api/usage-summary", async () => {
    const ip = "198.51.100.99";

    // Avoid minute boundary rollover flakiness
    const remainderMs = Date.now() % 60_000;
    if (remainderMs > 57_000) {
      await new Promise((resolve) => setTimeout(resolve, 60_050 - remainderMs));
    }

    // 1. Create a deck and exhaust POST /api/decks RPM limit (15/min) -> 16th returns 429 with Retry-After
    let savedDeckId = "";
    for (let i = 0; i < DECK_STORAGE_POLICY.DECK_WRITE_RPM_LIMIT; i += 1) {
      const res = await SELF.fetch("https://sightline.test/api/decks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
        },
        body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
      });
      expect(res.status, `deck write #${i + 1} should succeed`).toBe(201);
      if (i === 0) {
        savedDeckId = CreateDeckResponseSchema.parse(await res.json()).deckId;
      }
    }

    const deckWrite429 = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": ip,
      },
      body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
    });
    expect(deckWrite429.status).toBe(429);
    expect(Number(deckWrite429.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(((await deckWrite429.json()) as { error: { code: string } }).error.code).toBe(
      "rate_limited",
    );

    // 2. Also exhaust deck_read RPM limit (60/min) in decks-store
    const deckStore = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("decks-store"));
    const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${ip}:${salt}`),
    );
    const ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await runInDurableObject(deckStore, async (_inst, state) => {
      const windowMin = Math.floor(Date.now() / 60_000);
      state.storage.sql.exec(
        `INSERT INTO deck_rate_limits (ip_hash, window_min, write_count, read_count)
         VALUES (?, ?, 20, 60)
         ON CONFLICT(ip_hash) DO UPDATE SET
           window_min = excluded.window_min,
           write_count = excluded.write_count,
           read_count = excluded.read_count`,
        ipHash,
        windowMin,
      );
    });

    const deckRead429 = await SELF.fetch(`https://sightline.test/api/decks/${savedDeckId}`, {
      headers: { "CF-Connecting-IP": ip },
    });
    expect(deckRead429.status).toBe(429);

    const threadWrite429 = await SELF.fetch(
      `https://sightline.test/api/decks/${savedDeckId}/threads`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
        },
        body: JSON.stringify({
          pinId: "jwst-primary",
          authorRole: "curator",
          authorLabel: "Curator",
          language: "en",
          bodyText: "Should be 429",
          sourceModality: "curated",
          slgSigned: false,
        }),
      },
    );
    expect(threadWrite429.status).toBe(429);

    // 3. Assert "global" BudgetGuardDO has ZERO rows in credit/RPM/lease tables and NO alarm BEFORE calling usage-summary
    const globalGuard = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
    const globalStateBefore = await runInDurableObject(globalGuard, async (_inst, state) => {
      const count = (tbl: string) =>
        Number(
          state.storage.sql
            .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${tbl}`)
            .toArray()[0]?.cnt ?? -1,
        );
      return {
        activeLeases: count("active_leases"),
        dailySpend: count("daily_spend"),
        ipDailySpend: count("ip_daily_spend"),
        decks: count("decks"),
        pinThreads: count("pin_threads"),
        deckRateLimits: count("deck_rate_limits"),
        alarm: await state.storage.getAlarm(),
      };
    });
    expect(globalStateBefore).toEqual({
      activeLeases: 0,
      dailySpend: 0,
      ipDailySpend: 0,
      decks: 0,
      pinThreads: 0,
      deckRateLimits: 0,
      alarm: null,
    });

    // 4. Same IP calling GET /api/usage-summary STILL succeeds (200) with 0.000 cr and 0 active sessions
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
    const usageRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": ip },
    });
    expect(usageRes.status).toBe(200);
    const usage = (await usageRes.json()) as {
      demoWindow: { ipUsedCr: number; totalUsedCr: number; activeSessions: number };
    };
    expect(usage.demoWindow.ipUsedCr).toBe(0);
    expect(usage.demoWindow.totalUsedCr).toBe(0);
    expect(usage.demoWindow.activeSessions).toBe(0);
  });
});
