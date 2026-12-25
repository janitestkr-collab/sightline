import { env } from "cloudflare:workers";
import { reset, runInDurableObject, SELF } from "cloudflare:test";
import {
  CreateDeckResponseSchema,
  CreatePinThreadResponseSchema,
  DECK_EDIT_TOKEN_HEADER_NAME,
  DECK_STORAGE_POLICY,
  GetDeckResponseSchema,
} from "@sightline/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

function makeValidDeckRequest(overrides: Record<string, unknown> = {}) {
  return {
    deck: {
      schemaVersion: 2,
      slug: "jwst-optics",
      shortLabel: "JWST Optics",
      title: "James Webb Space Telescope Optical Path",
      subtitle: "Gold-coated beryllium primary mirror and five-layer Kapton sunshield.",
      sourceKind: "builtin",
      plateImage: "/exhibits/jwst-optics.webp",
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
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);
    expect(created.payloadBytes).toBeGreaterThan(100);

    // 2. GET /api/decks/:id returns sanitized deck + initial thread and omits creator_ip_hash and editToken/edit_token_hash
    const getRes = await SELF.fetch(`https://sightline.test/api/decks/${created.deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.12" },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Cache-Control")).toBe("no-store");
    const rawGetBody = await getRes.json();
    const rawGetStr = JSON.stringify(rawGetBody);
    expect(rawGetStr).not.toContain("creator_ip_hash");
    expect(rawGetStr).not.toContain("edit_token_hash");
    expect(rawGetStr).not.toContain("editToken");
    expect(rawGetStr).not.toContain(created.editToken!);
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
  }, 15_000);

  it("protects decks against same-NAT and cross-IP overwrites via cryptographic editToken auth", async () => {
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
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // 1. Same school/museum NAT IP WITHOUT editToken MUST fork (never overwrite teacher's deck!)
    const sameNatNoTokenBody = makeValidDeckRequest({ deckId: created.deckId });
    sameNatNoTokenBody.deck.title = "Student Same-NAT Attempt Without Token";
    const sameNatForkRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.21",
      },
      body: JSON.stringify(sameNatNoTokenBody),
    });
    expect(sameNatForkRes.status).toBe(201);
    const sameNatForked = CreateDeckResponseSchema.parse(await sameNatForkRes.json());
    expect(sameNatForked.forked).toBe(true);
    expect(sameNatForked.deckId).not.toBe(created.deckId);
    expect(sameNatForked.editToken).toMatch(/^edt_[a-f0-9]{64}$/);
    expect(sameNatForked.editToken).not.toBe(created.editToken);

    // 2. Same NAT IP WITH mismatched X-Sightline-Edit-Token header MUST also fork
    const sameNatWrongTokenBody = makeValidDeckRequest({ deckId: created.deckId });
    sameNatWrongTokenBody.deck.title = "Student Same-NAT Wrong Token";
    const wrongHeaderForkRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.21",
        [DECK_EDIT_TOKEN_HEADER_NAME]: `edt_${"f".repeat(64)}`,
      },
      body: JSON.stringify(sameNatWrongTokenBody),
    });
    expect(wrongHeaderForkRes.status).toBe(201);
    const wrongHeaderForked = CreateDeckResponseSchema.parse(await wrongHeaderForkRes.json());
    expect(wrongHeaderForked.forked).toBe(true);
    expect(wrongHeaderForked.deckId).not.toBe(created.deckId);
    expect(wrongHeaderForked.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // 3. Authorized update via X-Sightline-Edit-Token header succeeds in place (even across IPs!)
    const headerUpdateBody = makeValidDeckRequest({ deckId: created.deckId });
    headerUpdateBody.deck.title = "Updated via Header From School Wi-Fi";
    const headerUpdateRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.22",
        [DECK_EDIT_TOKEN_HEADER_NAME]: created.editToken!,
      },
      body: JSON.stringify(headerUpdateBody),
    });
    expect(headerUpdateRes.status).toBe(201);
    const headerUpdated = CreateDeckResponseSchema.parse(await headerUpdateRes.json());
    expect(headerUpdated.deckId).toBe(created.deckId);
    expect(headerUpdated.forked).toBe(false);
    expect(headerUpdated.editToken).toBeUndefined();
    expect(headerUpdated.threadCount).toBe(1);

    // 4. Authorized update via body editToken also succeeds in place
    const bodyUpdatePayload = makeValidDeckRequest({
      deckId: created.deckId,
      editToken: created.editToken,
    });
    bodyUpdatePayload.deck.title = "Updated via Body Edit Token";
    const bodyUpdateRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.21",
      },
      body: JSON.stringify(bodyUpdatePayload),
    });
    expect(bodyUpdateRes.status).toBe(201);
    const bodyUpdated = CreateDeckResponseSchema.parse(await bodyUpdateRes.json());
    expect(bodyUpdated.deckId).toBe(created.deckId);
    expect(bodyUpdated.forked).toBe(false);
    expect(bodyUpdated.editToken).toBeUndefined();

    // 5. Original deck reflects authorized update and GET never exposes editToken
    const origGet = await SELF.fetch(`https://sightline.test/api/decks/${created.deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.22" },
    });
    const origRaw = await origGet.json();
    expect(JSON.stringify(origRaw)).not.toContain(created.editToken!);
    expect(JSON.stringify(origRaw)).not.toContain("edit_token_hash");
    const origData = GetDeckResponseSchema.parse(origRaw);
    expect(origData.deck.title).toBe("Updated via Body Edit Token");
  }, 15_000);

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
    const deckStore = env.DECK_STORE.get(env.DECK_STORE.idFromName("decks-store"));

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
    const deckStore = env.DECK_STORE.get(env.DECK_STORE.idFromName("decks-store"));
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
  }, 15_000);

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
    const deckStore = env.DECK_STORE.get(env.DECK_STORE.idFromName("decks-store"));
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
        `INSERT INTO deck_rate_limits (ip_hash, window_min, deck_write_count, thread_write_count, read_count)
         VALUES (?, ?, 15, 20, 60)
         ON CONFLICT(ip_hash) DO UPDATE SET
           window_min = excluded.window_min,
           deck_write_count = excluded.deck_write_count,
           thread_write_count = excluded.thread_write_count,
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

    // 3. Assert "global" BudgetGuardDO has ZERO rows in credit/RPM/lease tables, zero deck tables, and NO alarm BEFORE calling usage-summary
    const globalGuard = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
    const globalStateBefore = await runInDurableObject(globalGuard, async (_inst, state) => {
      const count = (tbl: string) =>
        Number(
          state.storage.sql
            .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${tbl}`)
            .toArray()[0]?.cnt ?? -1,
        );
      const tables = state.storage.sql
        .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .toArray()
        .map((r) => r.name);
      return {
        activeLeases: count("active_leases"),
        dailySpend: count("daily_spend"),
        ipDailySpend: count("ip_daily_spend"),
        hasDecksTable: tables.includes("decks"),
        hasPinThreadsTable: tables.includes("pin_threads"),
        hasDeckRateLimitsTable: tables.includes("deck_rate_limits"),
        alarm: await state.storage.getAlarm(),
      };
    });
    expect(globalStateBefore).toEqual({
      activeLeases: 0,
      dailySpend: 0,
      ipDailySpend: 0,
      hasDecksTable: false,
      hasPinThreadsTable: false,
      hasDeckRateLimitsTable: false,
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
  }, 30_000);

  it("isolates deck_write (15/min) and thread_write (20/min) RPM buckets end-to-end", async () => {
    const remainderMs = Date.now() % 60_000;
    if (remainderMs > 55_000) {
      await new Promise((resolve) => setTimeout(resolve, 60_050 - remainderMs));
    }

    const setupIp = "198.51.100.140";
    const threadHeavyIp = "198.51.100.141";
    const deckHeavyIp = "198.51.100.142";

    const seedRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": setupIp,
      },
      body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
    });
    expect(seedRes.status).toBe(201);
    const { deckId } = CreateDeckResponseSchema.parse(await seedRes.json());

    // 1. Exhaust thread_write (20/min) from threadHeavyIp -> 21st returns 429
    for (let i = 0; i < DECK_STORAGE_POLICY.THREAD_WRITE_RPM_LIMIT; i += 1) {
      const res = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": threadHeavyIp,
        },
        body: JSON.stringify({
          pinId: "jwst-primary",
          authorRole: "deaf_signer",
          authorLabel: "Student",
          language: "en",
          bodyText: `Thread question ${i + 1}`,
          sourceModality: "slr_live",
          slgSigned: false,
        }),
      });
      expect(res.status, `thread #${i + 1} should succeed`).toBe(201);
    }

    const thread21 = await SELF.fetch(`https://sightline.test/api/decks/${deckId}/threads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": threadHeavyIp,
      },
      body: JSON.stringify({
        pinId: "jwst-primary",
        authorRole: "deaf_signer",
        authorLabel: "Student",
        language: "en",
        bodyText: "Thread 21 blocked",
        sourceModality: "slr_live",
        slgSigned: false,
      }),
    });
    expect(thread21.status).toBe(429);

    // POST /api/decks from the EXACT SAME IP MUST still succeed (independent deck_write_count!)
    const deckSaveAfterThreads = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": threadHeavyIp,
      },
      body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
    });
    expect(deckSaveAfterThreads.status).toBe(201);

    // 2. Conversely, exhausting deck_write (15/min) on deckHeavyIp MUST NOT block thread_write
    const deckStore = env.DECK_STORE.get(env.DECK_STORE.idFromName("decks-store"));
    const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
    const deckHeavyHash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${deckHeavyIp}:${salt}`)),
      ),
    )
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await runInDurableObject(deckStore, async (_inst, state) => {
      const windowMin = Math.floor(Date.now() / 60_000);
      state.storage.sql.exec(
        `INSERT INTO deck_rate_limits (ip_hash, window_min, deck_write_count, thread_write_count, read_count)
         VALUES (?, ?, ?, 0, 0)
         ON CONFLICT(ip_hash) DO UPDATE SET
           window_min = excluded.window_min,
           deck_write_count = excluded.deck_write_count,
           thread_write_count = excluded.thread_write_count,
           read_count = excluded.read_count`,
        deckHeavyHash,
        windowMin,
        DECK_STORAGE_POLICY.DECK_WRITE_RPM_LIMIT - 2,
      );
    });

    for (let i = 0; i < 2; i += 1) {
      const res = await SELF.fetch("https://sightline.test/api/decks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": deckHeavyIp,
        },
        body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
      });
      expect(res.status).toBe(201);
    }
    const deck16 = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": deckHeavyIp,
      },
      body: JSON.stringify(makeValidDeckRequest({ initialThreads: [] })),
    });
    expect(deck16.status).toBe(429);

    const threadAfterDeckLimit = await SELF.fetch(
      `https://sightline.test/api/decks/${deckId}/threads`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": deckHeavyIp,
        },
        body: JSON.stringify({
          pinId: "jwst-primary",
          authorRole: "hearing_partner",
          authorLabel: "Docent",
          language: "en",
          bodyText: "Still succeeds despite deck_write limit",
          sourceModality: "typed_reply",
          slgSigned: false,
        }),
      },
    );
    expect(threadAfterDeckLimit.status).toBe(201);
  }, 30_000);

  it("prunes orphaned pin_threads atomically over HTTP when an authorized update removes pins", async () => {
    const twoPinReq = makeValidDeckRequest({ initialThreads: [] });
    twoPinReq.deck.pins.push({
      id: "jwst-secondary",
      index: 2,
      x: 0.62,
      y: 0.48,
      radius: 0.13,
      pageNumber: 1,
      origin: "builtin",
      confidence: 0.94,
      title: "Secondary Mirror",
      summary: "Focuses light back into the science instruments.",
      signingScript: "The secondary mirror directs infrared light into the rear instruments.",
      metricsLabel: "0.74 m convex",
      glossaryTerms: ["JWST"],
      annotations: [],
    });

    const createRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.150",
      },
      body: JSON.stringify(twoPinReq),
    });
    expect(createRes.status).toBe(201);
    const created = CreateDeckResponseSchema.parse(await createRes.json());
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Seed 200 threads total: 1 on jwst-primary, 199 on jwst-secondary
    const deckStore = env.DECK_STORE.get(env.DECK_STORE.idFromName("decks-store"));
    await runInDurableObject(deckStore, async (_inst, state) => {
      const now = Date.now();
      for (let i = 0; i < DECK_STORAGE_POLICY.MAX_THREADS_PER_DECK; i += 1) {
        const pinId = i === 0 ? "jwst-primary" : "jwst-secondary";
        state.storage.sql.exec(
          `INSERT INTO pin_threads
            (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES (?, ?, ?, 'curator', 'Curator', 'en', ?, NULL, 'curated', 0, ?)`,
          `thr_httporph${String(i).padStart(5, "0")}`,
          created.deckId,
          pinId,
          `Thread ${i}`,
          now + i,
        );
      }
    });

    // Authorized update removes jwst-secondary -> prunes its 199 orphaned threads atomically
    const onePinUpdate = makeValidDeckRequest({
      deckId: created.deckId,
      initialThreads: [],
    });
    const updateRes = await SELF.fetch("https://sightline.test/api/decks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.150",
        [DECK_EDIT_TOKEN_HEADER_NAME]: created.editToken!,
      },
      body: JSON.stringify(onePinUpdate),
    });
    expect(updateRes.status).toBe(201);
    const updated = CreateDeckResponseSchema.parse(await updateRes.json());
    expect(updated.deckId).toBe(created.deckId);
    expect(updated.forked).toBe(false);
    expect(updated.threadCount).toBe(1);
    expect(updated.editToken).toBeUndefined();

    // GET /api/decks/:id returns ONLY the 1 thread on jwst-primary
    const getRes = await SELF.fetch(`https://sightline.test/api/decks/${created.deckId}`, {
      headers: { "CF-Connecting-IP": "198.51.100.150" },
    });
    const fetched = GetDeckResponseSchema.parse(await getRes.json());
    expect(fetched.threads).toHaveLength(1);
    expect(fetched.threads[0]?.pinId).toBe("jwst-primary");

    // Reclaimed capacity allows posting a new thread on jwst-primary (201 instead of 409)
    const postThreadRes = await SELF.fetch(
      `https://sightline.test/api/decks/${created.deckId}/threads`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.150",
        },
        body: JSON.stringify({
          pinId: "jwst-primary",
          authorRole: "deaf_signer",
          authorLabel: "Visitor",
          language: "en",
          bodyText: "Follow-up after pruning",
          sourceModality: "slr_live",
          slgSigned: false,
        }),
      },
    );
    expect(postThreadRes.status).toBe(201);
    const posted = CreatePinThreadResponseSchema.parse(await postThreadRes.json());
    expect(posted.deckThreadCount).toBe(2);
  }, 15_000);

  it("includes X-Sightline-Edit-Token in CORS Access-Control-Allow-Headers on OPTIONS /api/decks", async () => {
    const res = await SELF.fetch("https://sightline.test/api/decks", {
      method: "OPTIONS",
      headers: {
        Origin: "https://sightline.pages.dev",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": `Content-Type, ${DECK_EDIT_TOKEN_HEADER_NAME}`,
      },
    });
    expect(res.status).toBe(204);
    const allowHeaders = res.headers.get("Access-Control-Allow-Headers") ?? "";
    expect(allowHeaders).toContain(DECK_EDIT_TOKEN_HEADER_NAME);
    expect(allowHeaders).toContain("X-User-Sign-Speak-Key");
    expect(allowHeaders).toContain("Content-Type");
    expect(allowHeaders).toContain("Idempotency-Key");
  });
});
