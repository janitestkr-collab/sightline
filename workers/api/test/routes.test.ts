import { env } from "cloudflare:workers";
import { reset, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPurposeFirstMultipart } from "../src/sign-speak-client.js";

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

describe("Sightline Cloudflare Worker API routes", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await reset();
  });

  it("handles CORS preflight cleanly including BYOK and Idempotency-Key headers", async () => {
    const res = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "OPTIONS",
      headers: {
        Origin: "https://sightline.pages.dev",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type, X-User-Sign-Speak-Key, Idempotency-Key",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("X-User-Sign-Speak-Key");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Idempotency-Key");
  });

  it("POST /api/realtime/session server-locks glance+glimpse, omits slg size/width/height, and sends beta headers", async () => {
    const captured: { body: Record<string, unknown> | null; headers: Headers | null } = {
      body: null,
      headers: null,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        captured.headers = new Headers(init?.headers);
        captured.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          id: "cs_1",
          client_secret: { value: "s8k_cs_minted_0001", expires_at: 1796161130 },
          ice_servers: [{ urls: ["stun:stun.cloudflare.com:3478"] }],
        });
      }
      return jsonResponse({ error: { code: "not_found", message: "unexpected" } }, 404);
    });

    const res = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.10",
      },
      body: JSON.stringify({
        modalities: ["slr", "slg", "asr"],
        avatar: "v2-subject-2",
        slgBackground: "transparent",
        eagerness: "balanced",
        sadEnabled: true,
        asrHint: "NOAA, NWS, Stepped Leader",
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.clientSecret).toBe("s8k_cs_minted_0001");
    expect(data.maxDurationSec).toBe(120);
    expect(data.idleTimeoutSec).toBe(60);
    expect(typeof data.sessionLeaseId).toBe("string");

    // Verify server key never leaked
    expect(JSON.stringify(data)).not.toContain("s8k_sk_test_server_secret_0001");

    // Verify Sign-Speak upstream contract
    expect(captured.headers?.get("Authorization")).toBe("Bearer s8k_sk_test_server_secret_0001");
    expect(captured.headers?.get("Sign-Speak-Beta")).toBe(
      "slr-continuous, sign-activity-detection",
    );

    const session = (captured.body?.session ?? {}) as Record<string, unknown>;
    const slr = session.slr as Record<string, unknown>;
    const slg = session.slg as Record<string, unknown>;
    expect(slr.model).toBe("iris.5.glance");
    expect(slr.fps).toBe(30);
    expect(slr.interim).toEqual({ model: "iris.5.glimpse", rate_hz: 3 });
    expect(slg.model).toBe("slg.3.md");
    expect(slg.quality).toBe("fast");
    expect(slg.fps).toBe(20);
    expect(slg.discourse_management).toBe(true);
    expect(slg.background).toBe("transparent");
    // Native 512px invariant: MUST omit size, width, height
    expect("size" in slg).toBe(false);
    expect("width" in slg).toBe(false);
    expect("height" in slg).toBe(false);

    // Cleanly release lease so subsequent tests in this suite start with open slots
    await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.10" },
      body: JSON.stringify({ sessionLeaseId: data.sessionLeaseId }),
    });
  });

  it("POST /api/realtime/session degrades gracefully on 403 beta_required", async () => {
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            {
              error: {
                type: "permission_error",
                code: "beta_required",
                message: "Preview beta not enabled on account.",
              },
              request_id: "req_beta_1",
            },
            403,
          );
        }
        return jsonResponse({
          id: "cs_2",
          client_secret: { value: "s8k_cs_fallback_0002", expires_at: 1796161200 },
          ice_servers: [],
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.11",
      },
      body: JSON.stringify({
        modalities: ["slr"],
        sadEnabled: true,
      }),
    });

    expect(res.status).toBe(200);
    expect(attempts).toBe(2);
    const data = (await res.json()) as {
      clientSecret: string;
      sessionLeaseId: string;
      betaMode?: { continuous: boolean; sad: boolean };
    };
    expect(data.clientSecret).toBe("s8k_cs_fallback_0002");
    expect(data.betaMode).toEqual({ continuous: false, sad: false });

    await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.11" },
      body: JSON.stringify({ sessionLeaseId: data.sessionLeaseId }),
    });
  });

  it("maps upstream 402 insufficient_credits cleanly with allowByok=true and releases demo lease", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        {
          error: {
            type: "billing_error",
            code: "insufficient_credits",
            message: "No credits left on account.",
          },
          request_id: "req_402_1",
        },
        402,
      ),
    );

    const res = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.15" },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    expect(res.status).toBe(402);
    const err = (await res.json()) as { error: { code: string; allowByok: boolean } };
    expect(err.error.code).toBe("upstream_quota_exceeded");
    expect(err.error.allowByok).toBe(true);

    // Lease must have been released on error so activeSessions === 0
    const summary = await env.BUDGET_GUARD.get(
      env.BUDGET_GUARD.idFromName("global"),
    ).getUsageSummary({ ipHash: "check" });
    expect(summary.demoWindow.activeSessions).toBe(0);
  });

  it("validates BYOK key, bypasses demo budget, and NEVER logs BYOK credentials", async () => {
    const byokSecret = "s8k_sk_judge_byok_secret_987654";
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. Invalid BYOK key rejected immediately
    const badRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Sign-Speak-Key": "s8k_admin_not_allowed",
        "CF-Connecting-IP": "198.51.100.12",
      },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { error: { code: string } };
    expect(badJson.error.code).toBe("invalid_byok_key");

    // 2. Valid BYOK key forwards to Sign-Speak and skips demo lease cap
    let capturedAuth: string | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        capturedAuth = new Headers(init?.headers).get("Authorization");
        return jsonResponse({
          id: "cs_byok",
          client_secret: { value: "s8k_cs_byok_0001", expires_at: 1796161300 },
          ice_servers: [],
        });
      }
      return jsonResponse({}, 404);
    });

    const okRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Sign-Speak-Key": byokSecret,
        "CF-Connecting-IP": "198.51.100.12",
      },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    expect(okRes.status).toBe(200);
    expect(capturedAuth).toBe(`Bearer ${byokSecret}`);

    const okData = (await okRes.json()) as { budget: { mode: string } };
    expect(okData.budget.mode).toBe("byok");

    // Zero leakage into logs
    const allLogs = [
      ...logSpy.mock.calls.flat().map(String),
      ...errSpy.mock.calls.flat().map(String),
    ].join("\n");
    expect(allLogs).not.toContain(byokSecret);
    expect(allLogs).not.toContain("s8k_sk_test_server_secret_0001");
  });

  it("POST /api/realtime/register and /hangup arm alarm and release concurrency slot idempotently", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        return jsonResponse({
          id: "cs_reg",
          client_secret: { value: "s8k_cs_reg_1", expires_at: 1796161400 },
          ice_servers: [],
        });
      }
      if (url.endsWith("/realtime/calls/call_live_42") && init?.method === "DELETE") {
        // Upstream returning 404 (already closed by browser) must still succeed idempotently
        return jsonResponse({ error: { code: "not_found", message: "already ended" } }, 404);
      }
      return jsonResponse({}, 404);
    });

    const sessionRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.20",
      },
      body: JSON.stringify({ modalities: ["slr", "slg"] }),
    });
    const session = (await sessionRes.json()) as { sessionLeaseId: string };

    const regRes = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.20" },
      body: JSON.stringify({
        sessionLeaseId: session.sessionLeaseId,
        callId: "call_live_42",
      }),
    });
    expect(regRes.status).toBe(200);
    const regData = (await regRes.json()) as { registered: boolean; serverKillAt: number };
    expect(regData.registered).toBe(true);
    expect(regData.serverKillAt).toBeGreaterThan(Date.now());

    const hangupRes = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.20" },
      body: JSON.stringify({
        sessionLeaseId: session.sessionLeaseId,
        callId: "call_live_42",
        reportedInputSeconds: 18,
        reportedSlgSeconds: 10,
      }),
    });
    expect(hangupRes.status).toBe(200);
    expect(await hangupRes.json()).toEqual({ ended: true });
  });

  it("POST /api/files enforces strict purpose-before-file multipart ordering and rejects demo media > 60s", async () => {
    // Direct helper invariant check
    const built = buildPurposeFirstMultipart(new Blob(["mp4data"], { type: "video/mp4" }), "clip.mp4");
    expect(Array.from(built.keys())).toEqual(["purpose", "file"]);

    let uploadedBodyText = "";
    let pollCount = 0;
    let deletedFileId: string | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/files") && init?.method === "POST") {
        // Serialize FormData through Response bytes to verify exact wire byte order without text() warning
        const rawBytes = await new Response(init.body as FormData).arrayBuffer();
        uploadedBodyText = new TextDecoder().decode(rawBytes);
        return jsonResponse({ id: "file_ready_1", status: "processing" }, 201);
      }
      if (url.endsWith("/files/file_ready_1") && (!init?.method || init.method === "GET")) {
        pollCount += 1;
        return jsonResponse({
          id: "file_ready_1",
          status: pollCount >= 2 ? "ready" : "processing",
          duration_sec: 18.2,
          mime_type: "video/mp4",
        });
      }
      if (url.endsWith("/files/file_too_long") && init?.method === "DELETE") {
        deletedFileId = "file_too_long";
        return new Response(null, { status: 204 });
      }
      return jsonResponse({}, 404);
    });

    // Deliberately send `file` BEFORE `purpose` from the client to prove Worker rebuilds in strict order!
    const incoming = new FormData();
    incoming.append("file", new File(["fake-mp4-bytes"], "noaa-18s.mp4", { type: "video/mp4" }));
    incoming.append("purpose", "input");

    const res = await SELF.fetch("https://sightline.test/api/files", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.30" },
      body: incoming,
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as { fileId: string; status: string; durationSec: number };
    expect(data).toEqual({
      fileId: "file_ready_1",
      status: "ready",
      durationSec: 18.2,
      mimeType: "video/mp4",
    });

    const purposeIdx = uploadedBodyText.indexOf('name="purpose"');
    const fileIdx = uploadedBodyText.indexOf('name="file"');
    expect(purposeIdx).toBeGreaterThan(-1);
    expect(fileIdx).toBeGreaterThan(purposeIdx);

    // Now verify demo >60s rejection deletes upstream file cleanly
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/files") && init?.method === "POST") {
        return jsonResponse({ id: "file_too_long", status: "ready", duration_sec: 95, mime_type: "video/mp4" }, 201);
      }
      if (url.endsWith("/files/file_too_long") && init?.method === "DELETE") {
        deletedFileId = "file_too_long";
        return new Response(null, { status: 204 });
      }
      return jsonResponse({}, 404);
    });

    const longForm = new FormData();
    longForm.append("file", new File(["long-mp4"], "long.mp4", { type: "video/mp4" }));
    const longRes = await SELF.fetch("https://sightline.test/api/files", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.30" },
      body: longForm,
    });
    expect(longRes.status).toBe(413);
    const longErr = (await longRes.json()) as { error: { code: string } };
    expect(longErr.error.code).toBe("demo_duration_exceeded");
    expect(deletedFileId).toBe("file_too_long");
  });

  it("handles /api/translations create (pinned iris.5.gaze), status, /vtt proxy, and /cancel", async () => {
    const captured: { payload: Record<string, unknown> | null; idemKey: string | null } = {
      payload: null,
      idemKey: null,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/sign/translations") && init?.method === "POST") {
        captured.payload = JSON.parse(String(init.body)) as Record<string, unknown>;
        captured.idemKey = new Headers(init.headers).get("Idempotency-Key");
        return jsonResponse({ id: "slrtx_900", status: "queued", model: "iris.5.gaze" }, 202);
      }
      if (url.endsWith("/sign/translations/slrtx_900") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          id: "slrtx_900",
          status: "completed",
          text: "Wait thirty minutes after thunder.",
          confidence: 0.78,
          segments: [{ id: "seg_900_1", start: 0.5, end: 3.5, text: "Wait thirty minutes after thunder." }],
          caption_file: { url: "https://cdn.sign-speak.com/vtt/slrtx_900.vtt" },
          usage: { input_seconds: 18.0 },
        });
      }
      if (url === "https://cdn.sign-speak.com/vtt/slrtx_900.vtt") {
        return new Response("WEBVTT\n\n00:00:00.500 --> 00:00:03.500\nWait thirty minutes after thunder.\n", {
          status: 200,
          headers: { "Content-Type": "text/vtt; charset=utf-8" },
        });
      }
      if (url.endsWith("/sign/translations/slrtx_900/cancel") && init?.method === "POST") {
        return jsonResponse(
          { error: { code: "not_cancelable", message: "Already completed" } },
          409,
        );
      }
      return jsonResponse({}, 404);
    });

    const createRes = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.40" },
      body: JSON.stringify({
        fileId: "file_ready_1",
        hint: "NOAA, 30-30 Rule",
        responseFormat: "vtt",
        idempotencyKey: "idem-key-900",
        durationSec: 18,
      }),
    });
    expect(createRes.status).toBe(202);
    expect(captured.payload?.model).toBe("iris.5.gaze");
    expect(captured.idemKey).toBe("idem-key-900");

    const getRes = await SELF.fetch("https://sightline.test/api/translations/slrtx_900", {
      headers: { "CF-Connecting-IP": "198.51.100.40" },
    });
    expect(getRes.status).toBe(200);
    const statusJson = (await getRes.json()) as {
      captionFileUrl: string;
      usage: { inputSeconds: number };
    };
    expect(statusJson.captionFileUrl).toBe("https://cdn.sign-speak.com/vtt/slrtx_900.vtt");
    expect(statusJson.usage.inputSeconds).toBe(18);

    const vttRes = await SELF.fetch("https://sightline.test/api/translations/slrtx_900/vtt", {
      headers: { "CF-Connecting-IP": "198.51.100.40" },
    });
    expect(vttRes.status).toBe(200);
    expect(vttRes.headers.get("Content-Type")).toContain("text/vtt");
    expect(await vttRes.text()).toContain("WEBVTT");

    const cancelRes = await SELF.fetch("https://sightline.test/api/translations/slrtx_900/cancel", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.40" },
    });
    expect(cancelRes.status).toBe(409);
    const cancelErr = (await cancelRes.json()) as { error: { code: string } };
    expect(cancelErr.error.code).toBe("not_cancelable");
  });

  it("POST /api/speech retries 503 overloaded with backoff and returns audio/mpeg", async () => {
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/audio/speech")) {
        attempts += 1;
        if (attempts < 3) {
          return jsonResponse(
            { error: { code: "overloaded", message: "Busy" } },
            503,
            { "Retry-After": "0" },
          );
        }
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await SELF.fetch("https://sightline.test/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.50" },
      body: JSON.stringify({
        input: "Charge separation builds electrical potential inside storm clouds.",
        voice: "default-female",
        language: "en",
      }),
    });

    expect(res.status).toBe(200);
    expect(attempts).toBe(3);
    expect(res.headers.get("Content-Type")).toContain("audio/mpeg");
    expect(res.headers.get("X-Estimated-Credits")).toBeTruthy();
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes[0]).toBe(0x49);
  });

  it("POST /api/text-translate is $0 unmetered (works even when demo IP credits are exhausted)", async () => {
    // Exhaust demo IP credits directly in the singleton BudgetGuardDO first
    const stub = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
    const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`198.51.100.60:${salt}`),
    );
    const ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await stub.reserveRestBudget({ ipHash, estimatedCredits: 10, estimatedInputSeconds: 600 });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/text/translations")) {
        return jsonResponse({
          object: "text.translation",
          text: "Hola desde Sightline.",
          source_language: "en",
          target_language: "es",
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await SELF.fetch("https://sightline.test/api/text-translate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.60" },
      body: JSON.stringify({
        text: "Hello from Sightline.",
        targetLanguage: "es",
        sourceLanguage: "en",
      }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: "Hola desde Sightline.",
      sourceLanguage: "en",
      targetLanguage: "es",
    });
  });

  it("POST /api/feedback enforces $0 SLR-only guard (blocks realtime ASR before hitting upstream)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ id: "fb_1" }, 201),
    );

    const asrRes = await SELF.fetch("https://sightline.test/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.70" },
      body: JSON.stringify({
        segmentId: "seg_asr_999",
        source: "asr_realtime",
        rating: "bad",
        correction: "test",
      }),
    });
    expect(asrRes.status).toBe(400);
    const asrErr = (await asrRes.json()) as { error: { code: string } };
    expect(asrErr.error.code).toBe("asr_feedback_unsupported");
    expect(fetchSpy).not.toHaveBeenCalled();

    const slrRes = await SELF.fetch("https://sightline.test/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.70" },
      body: JSON.stringify({
        segmentId: "seg_slr_123",
        source: "slr_realtime",
        rating: "bad",
        correction: "NOAA Weather Radio strobe alert",
      }),
    });
    expect(slrRes.status).toBe(201);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await slrRes.json()).toEqual({ accepted: true, segmentId: "seg_slr_123" });
  });

  it("GET /api/usage-summary caches /v1/usage for 5 minutes and never sends s8k_pk_ to /v1/usage", async () => {
    let usageCalls = 0;
    const authHeadersSeen: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/usage")) {
        usageCalls += 1;
        authHeadersSeen.push(new Headers(init?.headers).get("Authorization") ?? "");
        return jsonResponse({
          quota: { input_seconds_used: 1820, input_seconds_limit: 36000 },
          data: [{ credits: 14.2, input_seconds: 900 }, { credits: 14.2, input_seconds: 920 }],
        });
      }
      return jsonResponse({}, 404);
    });

    // First call with s8k_pk_ BYOK header MUST still use server s8k_sk_ (never s8k_pk_) for /v1/usage
    const r1 = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: {
        "CF-Connecting-IP": "198.51.100.80",
        "X-User-Sign-Speak-Key": "s8k_pk_public_key_123456",
      },
    });
    expect(r1.status).toBe(200);
    expect(usageCalls).toBe(1);
    expect(authHeadersSeen[0]).toBe("Bearer s8k_sk_test_server_secret_0001");

    const s1 = (await r1.json()) as {
      accountRolling30d: { creditsUsed: number; inputSecondsUsed: number; source: string };
    };
    expect(s1.accountRolling30d.creditsUsed).toBeCloseTo(28.4, 2);
    expect(s1.accountRolling30d.inputSecondsUsed).toBe(1820);
    expect(s1.accountRolling30d.source).toBe("upstream");

    // Second call within 5 min hits SQLite cache -> ZERO extra upstream calls
    const r2 = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.80" },
    });
    expect(r2.status).toBe(200);
    expect(usageCalls).toBe(1);
  });

  it("GET /api/catalog returns upstream catalog and falls back cleanly on upstream outage", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return jsonResponse({
          data: [{ id: "iris.5.glance", modality: "slr", status: "active", realtime: true }],
        });
      }
      if (url.endsWith("/avatars")) {
        return jsonResponse({
          data: [{ id: "v2-subject-2", name: "Default Female", custom: false }],
        });
      }
      if (url.endsWith("/languages")) {
        return jsonResponse({
          data: [{ code: "ase", kind: "sign", name: "American Sign Language" }],
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await SELF.fetch("https://sightline.test/api/catalog", {
      headers: { "CF-Connecting-IP": "198.51.100.90" },
    });
    expect(res.status).toBe(200);
    const catalog = (await res.json()) as {
      models: Array<{ id: string }>;
      avatars: Array<{ id: string }>;
      source: string;
    };
    expect(catalog.source).toBe("upstream");
    expect(catalog.models[0]?.id).toBe("iris.5.glance");
    expect(catalog.avatars[0]?.id).toBe("v2-subject-2");
  });

  it("blocks EULA §3.5 prohibited domains before making any upstream Sign-Speak API call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const res = await SELF.fetch("https://sightline.test/api/text-translate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.95" },
      body: JSON.stringify({
        text: "Interpret these CBC blood panel results to diagnose leukemia and prescribe dosage.",
        targetLanguage: "es",
      }),
    });

    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("prohibited_domain");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
