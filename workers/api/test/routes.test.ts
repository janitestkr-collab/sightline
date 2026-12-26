import { env } from "cloudflare:workers";
import { reset, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetGuardDO } from "../src/budget-guard-do.js";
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
      if (url.endsWith("/files/file_ready_1") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          id: "file_ready_1",
          status: "ready",
          duration_sec: 18,
          mime_type: "video/mp4",
        });
      }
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

  it("GET /api/usage-summary passes start_time, parses nested live quota schema, and isolates BYOK s8k_sk_ from shared SQLite cache", async () => {
    const requestedUrls: string[] = [];
    const authSeen: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/usage")) {
        requestedUrls.push(url);
        const authHeader = new Headers(init?.headers).get("Authorization") ?? "";
        authSeen.push(authHeader);
        if (authHeader === "Bearer s8k_sk_personal_byok_key_9999") {
          return jsonResponse({
            quota: {
              input_seconds: { used_seconds: 120.5, limit_seconds: 7200 },
            },
            data: [{ credits: 3.5, input_seconds: 120.5 }],
          });
        }
        return jsonResponse({
          quota: {
            input_seconds: { used_seconds: 19.521, limit_seconds: 36000.0 },
          },
          data: [{ credits: 0.364, input_seconds: 19.521 }],
        });
      }
      return jsonResponse({}, 404);
    });

    // 1. Demo request populates shared SQLite cache and sends start_time=<30d_ago_unix>
    const beforeSec = Math.floor(Date.now() / 1000) - 30 * 86_400;
    const demoRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.81" },
    });
    expect(demoRes.status).toBe(200);
    const demoJson = (await demoRes.json()) as {
      accountRolling30d: { inputSecondsUsed: number; inputSecondsCap: number; creditsUsed: number; source: string };
    };
    expect(demoJson.accountRolling30d.inputSecondsUsed).toBeCloseTo(19.521, 3);
    expect(demoJson.accountRolling30d.inputSecondsCap).toBe(36000);
    expect(demoJson.accountRolling30d.creditsUsed).toBeCloseTo(0.364, 3);
    expect(demoJson.accountRolling30d.source).toBe("upstream");

    expect(requestedUrls).toHaveLength(1);
    const parsedUrl = new URL(requestedUrls[0]!);
    const startTimeParam = Number(parsedUrl.searchParams.get("start_time"));
    expect(Number.isInteger(startTimeParam)).toBe(true);
    expect(Math.abs(startTimeParam - beforeSec)).toBeLessThan(60);
    expect(parsedUrl.searchParams.get("bucket")).toBe("day");
    expect(parsedUrl.searchParams.get("group_by")).toBe("modality");

    // 2. BYOK s8k_sk_ request MUST bypass shared cache read & write (zero cache bleed!)
    const byokRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: {
        "CF-Connecting-IP": "198.51.100.82",
        "X-User-Sign-Speak-Key": "s8k_sk_personal_byok_key_9999",
      },
    });
    expect(byokRes.status).toBe(200);
    expect(byokRes.headers.get("Cache-Control")).toContain("private");
    expect(byokRes.headers.get("Cache-Control")).toContain("no-store");
    const byokJson = (await byokRes.json()) as {
      accountRolling30d: { inputSecondsUsed: number; inputSecondsCap: number; creditsUsed: number };
    };
    expect(byokJson.accountRolling30d.creditsUsed).toBeCloseTo(3.5, 3);
    expect(byokJson.accountRolling30d.inputSecondsUsed).toBeCloseTo(120.5, 3);
    expect(byokJson.accountRolling30d.inputSecondsCap).toBe(7200);
    expect(authSeen[1]).toBe("Bearer s8k_sk_personal_byok_key_9999");

    // 3. Subsequent demo call still gets untouched shared server cache (no 3rd upstream fetch)
    const demoRes2 = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.83" },
    });
    expect(demoRes2.status).toBe(200);
    const demoJson2 = (await demoRes2.json()) as {
      accountRolling30d: { creditsUsed: number; inputSecondsUsed: number };
    };
    expect(demoJson2.accountRolling30d.creditsUsed).toBeCloseTo(0.364, 3);
    expect(demoJson2.accountRolling30d.inputSecondsUsed).toBeCloseTo(19.521, 3);
    expect(requestedUrls).toHaveLength(2);
  });

  it("POST /api/realtime/register and /hangup block unowned leases, spoofed callIds, and DoS spend forgery (P0-4)", async () => {
    const deletedCallIds: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        return jsonResponse({
          id: "cs_own",
          client_secret: { value: "s8k_cs_own_1", expires_at: 1796162000 },
          ice_servers: [],
        });
      }
      if (url.includes("/realtime/calls/") && init?.method === "DELETE") {
        deletedCallIds.push(url.split("/realtime/calls/")[1] ?? "");
        return new Response(null, { status: 204 });
      }
      return jsonResponse({}, 404);
    });

    // Victim IP acquires lease + registers call_victim_777
    const victimSessionRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.201" },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    const victimSession = (await victimSessionRes.json()) as { sessionLeaseId: string };

    // Attacker IP cannot register onto victim's lease
    const badReg = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({ sessionLeaseId: victimSession.sessionLeaseId, callId: "call_evil" }),
    });
    expect(badReg.status).toBe(404);

    // Victim registers genuine callId
    const okReg = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.201" },
      body: JSON.stringify({ sessionLeaseId: victimSession.sessionLeaseId, callId: "call_victim_777" }),
    });
    expect(okReg.status).toBe(200);

    // Attacker IP trying to hang up victim's lease or fake lease with victim's callId MUST get 404 and trigger ZERO DELETEs
    const spoofHangup1 = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({
        sessionLeaseId: victimSession.sessionLeaseId,
        callId: "call_victim_777",
      }),
    });
    expect(spoofHangup1.status).toBe(404);

    const spoofHangup2 = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({
        sessionLeaseId: "lease_forged_999",
        callId: "call_victim_777",
      }),
    });
    expect(spoofHangup2.status).toBe(404);
    expect(deletedCallIds).toEqual([]);

    // Attacker acquires own lease, registers own call, then tries to hang up victim's callId -> rejected (403) and ZERO DELETEs
    const attackerSessionRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    const attackerSession = (await attackerSessionRes.json()) as { sessionLeaseId: string };

    // Unregistered lease + spoofed victim callId -> rejected (403)
    const mismatchUnreg = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({
        sessionLeaseId: attackerSession.sessionLeaseId,
        callId: "call_victim_777",
      }),
    });
    expect(mismatchUnreg.status).toBe(403);
    expect(deletedCallIds).toEqual([]);

    // Register attacker's own call, then try hanging up victim's callId -> still rejected (403)
    const attackerReg = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({
        sessionLeaseId: attackerSession.sessionLeaseId,
        callId: "call_attacker_1",
      }),
    });
    expect(attackerReg.status).toBe(200);

    const mismatchReg = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({
        sessionLeaseId: attackerSession.sessionLeaseId,
        callId: "call_victim_777",
      }),
    });
    expect(mismatchReg.status).toBe(403);
    expect(deletedCallIds).toEqual([]);

    // Cleanly release attacker's registered lease (hangs up ONLY call_attacker_1)
    const attackerCleanup = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.202" },
      body: JSON.stringify({
        sessionLeaseId: attackerSession.sessionLeaseId,
        callId: "call_attacker_1",
      }),
    });
    expect(attackerCleanup.status).toBe(200);
    expect(deletedCallIds).toEqual(["call_attacker_1"]);
    deletedCallIds.length = 0;

    // Victim hangs up omitting callId but sending DoS reportedInputSeconds=14400 -> hangs up server-stored call_victim_777 and clamps credits
    const victimHangup = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.201" },
      body: JSON.stringify({
        sessionLeaseId: victimSession.sessionLeaseId,
        reportedInputSeconds: 14_400,
        reportedSlgSeconds: 14_400,
      }),
    });
    expect(victimHangup.status).toBe(200);
    expect(deletedCallIds).toEqual(["call_victim_777"]);

    // Verify wall-clock clamp prevented 240-cr DoS while floor prevented 0-cr bypass
    const summaryRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.201" },
    });
    const summary = (await summaryRes.json()) as {
      demoWindow: { ipUsedCr: number; totalUsedCr: number; activeSessions: number };
    };
    expect(summary.demoWindow.activeSessions).toBe(0);
    expect(summary.demoWindow.ipUsedCr).toBeGreaterThan(0);
    expect(summary.demoWindow.totalUsedCr).toBeLessThan(1);
  });

  it("POST /api/files rejects Content-Length > 26_214_400 before formData() and rejects null-duration demo clips cleanly (P1-7)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. Oversized Content-Length rejected before parsing body or hitting upstream
    const tooLargeRes = await SELF.fetch("https://sightline.test/api/files", {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "198.51.100.210",
        "Content-Type": "multipart/form-data; boundary=----test",
        "Content-Length": "26214401",
      },
      body: "small-fake-body",
    });
    expect(tooLargeRes.status).toBe(413);
    const tooLargeErr = (await tooLargeRes.json()) as { error: { code: string } };
    expect(tooLargeErr.error.code).toBe("payload_too_large");
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Demo upload with null durationSec rejected with 413 AND upstream file deleted
    let deletedNullFile: string | null = null;
    fetchSpy.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/files") && init?.method === "POST") {
        return jsonResponse({ id: "file_null_dur", status: "ready", duration_sec: null, mime_type: "video/webm" }, 201);
      }
      if (url.endsWith("/files/file_null_dur") && init?.method === "DELETE") {
        deletedNullFile = "file_null_dur";
        return new Response(null, { status: 204 });
      }
      return jsonResponse({}, 404);
    });

    const nullDurForm = new FormData();
    nullDurForm.append("file", new File(["webm-bytes"], "clip.webm", { type: "video/webm" }));
    const nullDurRes = await SELF.fetch("https://sightline.test/api/files", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.210" },
      body: nullDurForm,
    });
    expect(nullDurRes.status).toBe(413);
    const nullDurErr = (await nullDurRes.json()) as { error: { code: string } };
    expect(nullDurErr.error.code).toBe("demo_duration_exceeded");
    expect(deletedNullFile).toBe("file_null_dur");
  });

  it("sanitizes translationId in /vtt Content-Disposition, sets private no-store on BYOK /catalog, and enforces RPM on translation/catalog routes (P1-7)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/sign/translations/")) {
        return jsonResponse({
          id: "slrtx_safe",
          status: "completed",
          text: "Hello",
          segments: [{ id: "seg_1", start: 0, end: 1, text: "Hello" }],
        });
      }
      if (url.endsWith("/models") || url.endsWith("/avatars") || url.endsWith("/languages")) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({}, 404);
    });

    // 1. Header injection characters in translationId are rejected up front with 400 invalid_parameter (P2-2),
    // while valid IDs produce a clean quoted Content-Disposition filename
    const injectedId = encodeURIComponent('slrtx_1"; filename="evil.html');
    const injectedRes = await SELF.fetch(`https://sightline.test/api/translations/${injectedId}/vtt`, {
      headers: { "CF-Connecting-IP": "198.51.100.220" },
    });
    expect(injectedRes.status).toBe(400);
    expect(((await injectedRes.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_parameter",
    );

    const vttRes = await SELF.fetch("https://sightline.test/api/translations/slrtx_safe_1/vtt", {
      headers: { "CF-Connecting-IP": "198.51.100.220" },
    });
    expect(vttRes.status).toBe(200);
    const cd = vttRes.headers.get("Content-Disposition") ?? "";
    expect(cd).toBe('attachment; filename="slrtx_safe_1.vtt"');
    expect(cd).not.toContain("evil.html");

    // 2. BYOK /api/catalog returns Cache-Control: private, no-store
    const byokCat = await SELF.fetch("https://sightline.test/api/catalog", {
      headers: {
        "CF-Connecting-IP": "198.51.100.221",
        "X-User-Sign-Speak-Key": "s8k_sk_byok_catalog_1234",
      },
    });
    expect(byokCat.status).toBe(200);
    expect(byokCat.headers.get("Cache-Control")).toBe("private, no-store");

    // 3. Exhaust RPM for IP deterministically (avoiding wall-clock minute rollover flakiness)
    const remainderMs = Date.now() % 60_000;
    if (remainderMs > 57_000) {
      await new Promise((resolve) => setTimeout(resolve, 60_050 - remainderMs));
    }
    const guard = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
    const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`198.51.100.222:${salt}`),
    );
    const ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await runInDurableObject(guard, async (_inst: BudgetGuardDO, state) => {
      const nowMs = Date.now();
      const dayUtc = new Date(nowMs).toISOString().slice(0, 10);
      const windowMin = Math.floor(nowMs / 60_000);
      state.storage.sql.exec(
        `INSERT INTO ip_daily_spend (day_utc, ip_hash, credits_est, rpm_count, rpm_window_min)
         VALUES (?, ?, 0, 60, ?)
         ON CONFLICT(day_utc, ip_hash) DO UPDATE SET
           rpm_count = excluded.rpm_count,
           rpm_window_min = excluded.rpm_window_min`,
        dayUtc,
        ipHash,
        windowMin,
      );
    });

    const rGet = await SELF.fetch("https://sightline.test/api/translations/slrtx_1", {
      headers: { "CF-Connecting-IP": "198.51.100.222" },
    });
    expect(rGet.status).toBe(429);

    const rVtt = await SELF.fetch("https://sightline.test/api/translations/slrtx_1/vtt", {
      headers: { "CF-Connecting-IP": "198.51.100.222" },
    });
    expect(rVtt.status).toBe(429);

    const rCancel = await SELF.fetch("https://sightline.test/api/translations/slrtx_1/cancel", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.222" },
    });
    expect(rCancel.status).toBe(429);

    const rCat = await SELF.fetch("https://sightline.test/api/catalog", {
      headers: { "CF-Connecting-IP": "198.51.100.222" },
    });
    expect(rCat.status).toBe(429);
  });

  it("supports same-origin requests alongside restricted ALLOWED_ORIGINS, rejects untrusted origins, and delegates non-API paths to ASSETS (P2-5)", async () => {
    const workerModule = await import("../src/index.js");
    const assetsFetch = vi.fn(async () => new Response("<!doctype html><html>SPA</html>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    const restrictedEnv = {
      ...env,
      ALLOWED_ORIGINS: "https://sightline.pages.dev,https://preview.sightline.dev",
      ASSETS: { fetch: assetsFetch },
    };

    // Same-origin request allowed even when not explicitly listed in ALLOWED_ORIGINS
    const sameOriginRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/api/health", {
        method: "GET",
        headers: { Origin: "https://sightline-api.workers.dev" },
      }),
      restrictedEnv,
    );
    expect(sameOriginRes.status).toBe(200);
    expect(sameOriginRes.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://sightline-api.workers.dev",
    );

    // Explicitly allowlisted cross-origin request allowed
    const allowedCrossRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/api/health", {
        method: "GET",
        headers: { Origin: "https://sightline.pages.dev" },
      }),
      restrictedEnv,
    );
    expect(allowedCrossRes.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://sightline.pages.dev",
    );

    // Untrusted cross-origin request MUST NOT receive an allow-origin header matching evil origin
    const untrustedRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/api/health", {
        method: "GET",
        headers: { Origin: "https://evil.example" },
      }),
      restrictedEnv,
    );
    expect(untrustedRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    // Non-API SPA request delegates directly to Workers Static Assets binding with security headers
    const spaRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/exhibits/noaa", { method: "GET" }),
      restrictedEnv,
    );
    expect(spaRes.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(spaRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(spaRes.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(spaRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(spaRes.headers.get("Permissions-Policy")).toContain("camera=(self)");
    const spaCsp = spaRes.headers.get("Content-Security-Policy") ?? "";
    expect(spaCsp).toContain("https://api.sign-speak.com");
    expect(spaCsp).not.toContain("fonts.googleapis.com");
    expect(spaCsp).not.toContain("fonts.gstatic.com");
    const expectedLink =
      "</exhibits/noaa-lightning.webp>; rel=preload; as=image; fetchpriority=high, </fonts/inter-400.woff2>; rel=preload; as=font; type=font/woff2; crossorigin, </fonts/inter-600.woff2>; rel=preload; as=font; type=font/woff2; crossorigin";
    expect(spaRes.headers.get("Link")).toBe(expectedLink);
    expect(spaRes.headers.get("Link")).not.toContain("noaa-poster.webp");
    expect(await spaRes.text()).toContain("SPA");
  });

  it("emits HTTP Link preload header strictly on successful HTML responses while preserving security headers and avoiding duplicate Link headers", async () => {
    const expectedLink =
      "</exhibits/noaa-lightning.webp>; rel=preload; as=image; fetchpriority=high, </fonts/inter-400.woff2>; rel=preload; as=font; type=font/woff2; crossorigin, </fonts/inter-600.woff2>; rel=preload; as=font; type=font/woff2; crossorigin";
    const workerModule = await import("../src/index.js");
    const assetsFetch = vi.fn(async (req: Request) => {
      const pathname = new URL(req.url).pathname;
      if (pathname === "/") {
        return new Response("<!doctype html><html><body>Sightline</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (pathname === "/preheaded") {
        return new Response("<!doctype html><html><body>Sightline Edge</body></html>", {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            Link: expectedLink,
          },
        });
      }
      if (pathname === "/samples/noaa-poster-portrait.webp") {
        return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
          status: 200,
          headers: { "Content-Type": "image/webp" },
        });
      }
      return new Response("<!doctype html><html>Not Found</html>", {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    });

    const staticEnv = {
      ...env,
      ASSETS: { fetch: assetsFetch },
    };

    const htmlRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/", { method: "GET" }),
      staticEnv,
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("Link")).toBe(expectedLink);
    expect(htmlRes.headers.get("Link")).not.toContain("noaa-poster.webp");
    expect(htmlRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(htmlRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(htmlRes.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(htmlRes.headers.get("Permissions-Policy")).toBe("camera=(self), microphone=(self)");
    expect(htmlRes.headers.get("Content-Security-Policy")).toContain("default-src 'self'");

    // Pre-attached edge _headers Link header is preserved once (never duplicated)
    const preheadedRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/preheaded", { method: "GET" }),
      staticEnv,
    );
    expect(preheadedRes.status).toBe(200);
    expect(preheadedRes.headers.get("Link")).toBe(expectedLink);

    const webpRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/samples/noaa-poster-portrait.webp", {
        method: "GET",
      }),
      staticEnv,
    );
    expect(webpRes.status).toBe(200);
    expect(webpRes.headers.get("Link")).toBeNull();
    expect(webpRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(webpRes.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");

    const notFoundHtmlRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/missing", { method: "GET" }),
      staticEnv,
    );
    expect(notFoundHtmlRes.status).toBe(404);
    expect(notFoundHtmlRes.headers.get("Link")).toBeNull();
    expect(notFoundHtmlRes.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("ignores client durationSec on demo POST /api/translations and reserves full 1.2 cr (60s) from server-verified upload (P1-1 / SEC-P1-1)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/files") && init?.method === "POST") {
        const rawBytes = await new Response(init.body as FormData).arrayBuffer();
        const bodyText = new TextDecoder().decode(rawBytes);
        if (bodyText.includes("clip1s.mp4")) {
          return jsonResponse(
            { id: "file_clip_1s", status: "ready", duration_sec: 1, mime_type: "video/mp4" },
            201,
          );
        }
        return jsonResponse(
          { id: "file_clip_60s", status: "ready", duration_sec: 60, mime_type: "video/mp4" },
          201,
        );
      }
      if (url.endsWith("/files/file_not_ready")) {
        return jsonResponse(
          { id: "file_not_ready", status: "processing", duration_sec: 15, mime_type: "video/mp4" },
          200,
        );
      }
      if (url.endsWith("/files/file_over_60s")) {
        return jsonResponse(
          { id: "file_over_60s", status: "ready", duration_sec: 95, mime_type: "video/mp4" },
          200,
        );
      }
      if (url.endsWith("/files/file_null_dur")) {
        return jsonResponse(
          { id: "file_null_dur", status: "ready", duration_sec: null, mime_type: "video/webm" },
          200,
        );
      }
      if (url.endsWith("/sign/translations") && init?.method === "POST") {
        return jsonResponse({ id: "slrtx_60s", status: "queued", model: "iris.5.gaze" }, 202);
      }
      return jsonResponse({ error: { code: "not_found", message: "missing" } }, 404);
    });

    // 1. Demo client uploads a 60s clip -> BudgetGuardDO records (file_clip_60s, ip, 60)
    const uploadForm = new FormData();
    uploadForm.append("file", new File(["60s-clip"], "clip60.mp4", { type: "video/mp4" }));
    const uploadRes = await SELF.fetch("https://sightline.test/api/files", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.230" },
      body: uploadForm,
    });
    expect(uploadRes.status).toBe(200);

    // 2. Client tries to spoof durationSec: 0.0001 -> MUST ignore client duration and reserve full 1.2 cr (60s)
    const txRes = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.230" },
      body: JSON.stringify({
        fileId: "file_clip_60s",
        durationSec: 0.0001,
      }),
    });
    expect(txRes.status).toBe(202);

    const summaryRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.230" },
    });
    const summary = (await summaryRes.json()) as {
      demoWindow: { ipUsedCr: number; totalUsedCr: number };
      accountRolling30d: { inputSecondsUsed: number };
    };
    expect(summary.demoWindow.ipUsedCr).toBeCloseTo(1.2, 3);
    expect(summary.accountRolling30d.inputSecondsUsed).toBeCloseTo(60, 1);

    // 3. Different IP attempting to translate another IP's uploaded file -> 403
    const otherIpRes = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.231" },
      body: JSON.stringify({ fileId: "file_clip_60s", durationSec: 1 }),
    });
    expect(otherIpRes.status).toBe(403);

    // 4. Fallback GET /v1/files/{fileId} rejects status !== "ready" (403), null duration (413), > 60s (413)
    const notReadyRes = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.232" },
      body: JSON.stringify({ fileId: "file_not_ready", durationSec: 1 }),
    });
    expect(notReadyRes.status).toBe(403);

    const over60Res = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.232" },
      body: JSON.stringify({ fileId: "file_over_60s", durationSec: 1 }),
    });
    expect(over60Res.status).toBe(413);

    const nullDurRes = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.232" },
      body: JSON.stringify({ fileId: "file_null_dur", durationSec: 1 }),
    });
    expect(nullDurRes.status).toBe(413);

    // 5. Reverse DoS: 1s clip claiming durationSec: 500 reserves only 0.02 cr (1s), NOT 10 cr
    const upload1sForm = new FormData();
    upload1sForm.append("file", new File(["1s-clip"], "clip1s.mp4", { type: "video/mp4" }));
    const upload1sRes = await SELF.fetch("https://sightline.test/api/files", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.233" },
      body: upload1sForm,
    });
    expect(upload1sRes.status).toBe(200);

    const tx1sRes = await SELF.fetch("https://sightline.test/api/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.233" },
      body: JSON.stringify({ fileId: "file_clip_1s", durationSec: 500 }),
    });
    expect(tx1sRes.status).toBe(202);

    const summary1sRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.233" },
    });
    const summary1s = (await summary1sRes.json()) as { demoWindow: { ipUsedCr: number } };
    expect(summary1s.demoWindow.ipUsedCr).toBeCloseTo(0.02, 3);
  });

  it("blocks unregistered demo POST /api/realtime/hangup from clearing concurrency slot/alarm at 0 credits (P1-2 / SEC-P1-2)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        return jsonResponse({
          id: "cs_unreg",
          client_secret: { value: "s8k_cs_unreg_1", expires_at: Math.floor(Date.now() / 1000) + 60 },
          ice_servers: [],
        });
      }
      return jsonResponse({}, 404);
    });

    // Attacker mints session token, skips /register, immediately calls /hangup omitting callId
    const mintRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.240" },
      body: JSON.stringify({ modalities: ["slr", "slg"] }),
    });
    expect(mintRes.status).toBe(200);
    const { sessionLeaseId } = (await mintRes.json()) as { sessionLeaseId: string };

    const hangupRes = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.240" },
      body: JSON.stringify({ sessionLeaseId }),
    });
    expect(hangupRes.status).toBe(409);

    // Concurrency slot stays locked -> same IP cannot immediately grab another session
    const secondMint = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.240" },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    expect(secondMint.status).toBe(429);

    // Conservative 0.5 cr floor charged and activeSessions remains 1
    const summaryRes = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: { "CF-Connecting-IP": "198.51.100.240" },
    });
    const summary = (await summaryRes.json()) as {
      demoWindow: { activeSessions: number; ipUsedCr: number };
    };
    expect(summary.demoWindow.activeSessions).toBe(1);
    expect(summary.demoWindow.ipUsedCr).toBeGreaterThanOrEqual(0.5);
  });

  it("enforces RPM on GET /api/usage-summary and Content-Type: application/json (415) on JSON POST routes (P2-2 / SEC-P2-2)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. All JSON POST routes reject non-JSON Content-Type (e.g. simple-CORS text/plain) with 415
    const jsonPostRoutes = [
      { path: "/api/realtime/session", body: JSON.stringify({ modalities: ["slg"] }) },
      { path: "/api/realtime/register", body: JSON.stringify({ sessionLeaseId: "l1", callId: "c1" }) },
      { path: "/api/realtime/hangup", body: JSON.stringify({ sessionLeaseId: "l1" }) },
      { path: "/api/translations", body: JSON.stringify({ fileId: "f1" }) },
      { path: "/api/speech", body: JSON.stringify({ input: "Hello", voice: "default-female", language: "en" }) },
      { path: "/api/text-translate", body: JSON.stringify({ text: "Hello", targetLanguage: "es" }) },
      { path: "/api/feedback", body: JSON.stringify({ segmentId: "seg_1", source: "slr_realtime", rating: "good" }) },
    ];

    for (const route of jsonPostRoutes) {
      const res = await SELF.fetch(`https://sightline.test${route.path}`, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          "CF-Connecting-IP": "198.51.100.245",
        },
        body: route.body,
      });
      expect(res.status, `${route.path} should return 415 for text/plain`).toBe(415);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Exhaust RPM and verify GET /api/usage-summary (including with fake BYOK key) returns 429
    const remainderMs = Date.now() % 60_000;
    if (remainderMs > 57_000) {
      await new Promise((resolve) => setTimeout(resolve, 60_050 - remainderMs));
    }
    const guard = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
    const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`198.51.100.246:${salt}`),
    );
    const ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await runInDurableObject(guard, async (_inst: BudgetGuardDO, state) => {
      const nowMs = Date.now();
      const dayUtc = new Date(nowMs).toISOString().slice(0, 10);
      const windowMin = Math.floor(nowMs / 60_000);
      state.storage.sql.exec(
        `INSERT INTO ip_daily_spend (day_utc, ip_hash, credits_est, rpm_count, rpm_window_min)
         VALUES (?, ?, 0, 60, ?)
         ON CONFLICT(day_utc, ip_hash) DO UPDATE SET
           rpm_count = excluded.rpm_count,
           rpm_window_min = excluded.rpm_window_min`,
        dayUtc,
        ipHash,
        windowMin,
      );
    });

    const usageLimited = await SELF.fetch("https://sightline.test/api/usage-summary", {
      headers: {
        "CF-Connecting-IP": "198.51.100.246",
        "X-User-Sign-Speak-Key": "s8k_sk_fake12345678",
      },
    });
    expect(usageLimited.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns 400 invalid_parameter instead of 500 on malformed percent-encoded translationId paths (W6-B E2E)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const malformedGet = await SELF.fetch("https://sightline.test/api/translations/%E0%A4%A", {
      headers: { "CF-Connecting-IP": "198.51.100.247" },
    });
    expect(malformedGet.status).toBe(400);
    const getBody = (await malformedGet.json()) as { error: { code: string } };
    expect(getBody.error.code).toBe("invalid_parameter");

    const malformedVtt = await SELF.fetch("https://sightline.test/api/translations/%E0%A4%A/vtt", {
      headers: { "CF-Connecting-IP": "198.51.100.247" },
    });
    expect(malformedVtt.status).toBe(400);
    const vttBody = (await malformedVtt.json()) as { error: { code: string } };
    expect(vttBody.error.code).toBe("invalid_parameter");

    const malformedCancel = await SELF.fetch(
      "https://sightline.test/api/translations/%E0%A4%A/cancel",
      {
        method: "POST",
        headers: { "CF-Connecting-IP": "198.51.100.247" },
      },
    );
    expect(malformedCancel.status).toBe(400);
    const cancelBody = (await malformedCancel.json()) as { error: { code: string } };
    expect(cancelBody.error.code).toBe("invalid_parameter");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces immutable serverKillAt on repeated POST /api/realtime/register and 429 RPM throttling on register & hangup (P1-1, P2-1)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/client_secrets")) {
        return jsonResponse({
          id: "cs_immut",
          client_secret: { value: "s8k_cs_immut_1", expires_at: Math.floor(Date.now() / 1000) + 60 },
          ice_servers: [],
        });
      }
      return new Response(null, { status: 204 });
    });

    // 1. Repeated /api/realtime/register MUST return identical serverKillAt without sliding it forward
    const sessionRes = await SELF.fetch("https://sightline.test/api/realtime/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.248" },
      body: JSON.stringify({ modalities: ["slr"] }),
    });
    expect(sessionRes.status).toBe(200);
    const { sessionLeaseId } = (await sessionRes.json()) as { sessionLeaseId: string };

    const reg1 = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.248" },
      body: JSON.stringify({ sessionLeaseId, callId: "call_immut_1" }),
    });
    expect(reg1.status).toBe(200);
    const reg1Body = (await reg1.json()) as { registered: boolean; serverKillAt: number };

    await new Promise((resolve) => setTimeout(resolve, 25));

    const reg2 = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.248" },
      body: JSON.stringify({ sessionLeaseId, callId: "call_immut_1" }),
    });
    expect(reg2.status).toBe(200);
    const reg2Body = (await reg2.json()) as { registered: boolean; serverKillAt: number };
    expect(reg2Body.serverKillAt).toBe(reg1Body.serverKillAt);

    // 2. Exhaust RPM and assert 429 rate_limited on BOTH register & hangup in demo AND BYOK modes (zero upstream calls)
    fetchSpy.mockClear();
    const remainderMs = Date.now() % 60_000;
    if (remainderMs > 57_000) {
      await new Promise((resolve) => setTimeout(resolve, 60_050 - remainderMs));
    }
    const guard = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
    const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`198.51.100.249:${salt}`),
    );
    const ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await runInDurableObject(guard, async (_inst: BudgetGuardDO, state) => {
      const nowMs = Date.now();
      const dayUtc = new Date(nowMs).toISOString().slice(0, 10);
      const windowMin = Math.floor(nowMs / 60_000);
      state.storage.sql.exec(
        `INSERT INTO ip_daily_spend (day_utc, ip_hash, credits_est, rpm_count, rpm_window_min)
         VALUES (?, ?, 0, 60, ?)
         ON CONFLICT(day_utc, ip_hash) DO UPDATE SET
           rpm_count = excluded.rpm_count,
           rpm_window_min = excluded.rpm_window_min`,
        dayUtc,
        ipHash,
        windowMin,
      );
    });

    const demoReg429 = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.249" },
      body: JSON.stringify({ sessionLeaseId: "lease_any", callId: "call_any" }),
    });
    expect(demoReg429.status).toBe(429);
    expect(((await demoReg429.json()) as { error: { code: string } }).error.code).toBe("rate_limited");

    const byokReg429 = await SELF.fetch("https://sightline.test/api/realtime/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.249",
        "X-User-Sign-Speak-Key": "s8k_sk_byok_rpm_test_1234",
      },
      body: JSON.stringify({ sessionLeaseId: "byok_any", callId: "call_any" }),
    });
    expect(byokReg429.status).toBe(429);

    const demoHangup429 = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.249" },
      body: JSON.stringify({ sessionLeaseId: "lease_any", callId: "call_any" }),
    });
    expect(demoHangup429.status).toBe(429);

    const byokHangup429 = await SELF.fetch("https://sightline.test/api/realtime/hangup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.249",
        "X-User-Sign-Speak-Key": "s8k_sk_byok_rpm_test_1234",
      },
      body: JSON.stringify({ sessionLeaseId: "byok_any", callId: "call_any" }),
    });
    expect(byokHangup429.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces ID regex on fileId/translationId, https+redirect:error on VTT caption URL, fail-closed ALLOWED_ORIGINS, and BYOK chunked upload cap (P2-2, P2-5, P2-6)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. P2-2: Reject dot-segment / malformed fileId and translationId with 400 invalid_parameter and zero upstream calls
    for (const badFileId of [".", "..", "ab", "a".repeat(129), "file/bad"]) {
      const badCreate = await SELF.fetch("https://sightline.test/api/translations", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.250" },
        body: JSON.stringify({ fileId: badFileId }),
      });
      expect(badCreate.status, `fileId=${badFileId} should be 400`).toBe(400);
      expect(((await badCreate.json()) as { error: { code: string } }).error.code).toBe(
        "invalid_parameter",
      );
    }

    for (const rawBadId of [
      "ab",
      "a".repeat(129),
      encodeURIComponent("slrtx.bad"),
      encodeURIComponent("../secret"),
      encodeURIComponent("slrtx bad"),
    ]) {
      const g = await SELF.fetch(`https://sightline.test/api/translations/${rawBadId}`, {
        headers: { "CF-Connecting-IP": "198.51.100.250" },
      });
      expect(g.status, `GET translationId=${rawBadId} should be 400`).toBe(400);
      expect(((await g.json()) as { error: { code: string } }).error.code).toBe("invalid_parameter");

      const v = await SELF.fetch(`https://sightline.test/api/translations/${rawBadId}/vtt`, {
        headers: { "CF-Connecting-IP": "198.51.100.250" },
      });
      expect(v.status, `GET VTT translationId=${rawBadId} should be 400`).toBe(400);
      expect(((await v.json()) as { error: { code: string } }).error.code).toBe("invalid_parameter");

      const c = await SELF.fetch(`https://sightline.test/api/translations/${rawBadId}/cancel`, {
        method: "POST",
        headers: { "CF-Connecting-IP": "198.51.100.250" },
      });
      expect(c.status, `POST cancel translationId=${rawBadId} should be 400`).toBe(400);
      expect(((await c.json()) as { error: { code: string } }).error.code).toBe("invalid_parameter");
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. P2-5: caption_file.url must use https: and fetch with redirect: "error"
    const captionFetches: Array<{ url: string; redirect: string | undefined }> = [];
    fetchSpy.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/sign/translations/slrtx_http_caption")) {
        return jsonResponse({
          id: "slrtx_http_caption",
          status: "completed",
          caption_file: { url: "http://cdn.sign-speak.com/vtt/insecure.vtt" },
        });
      }
      if (url.endsWith("/sign/translations/slrtx_bad_caption")) {
        return jsonResponse({
          id: "slrtx_bad_caption",
          status: "completed",
          caption_file: { url: "not a valid url" },
        });
      }
      if (url.endsWith("/sign/translations/slrtx_redirect_caption")) {
        return jsonResponse({
          id: "slrtx_redirect_caption",
          status: "completed",
          caption_file: { url: "https://cdn.sign-speak.com/vtt/redirect.vtt" },
        });
      }
      if (url.endsWith("/sign/translations/slrtx_https_caption")) {
        return jsonResponse({
          id: "slrtx_https_caption",
          status: "completed",
          caption_file: { url: "https://cdn.sign-speak.com/vtt/ok.vtt" },
        });
      }
      if (url === "https://cdn.sign-speak.com/vtt/redirect.vtt") {
        captionFetches.push({ url, redirect: init?.redirect });
        throw new TypeError("Redirect is not allowed when redirect mode is error");
      }
      if (url === "https://cdn.sign-speak.com/vtt/ok.vtt") {
        captionFetches.push({ url, redirect: init?.redirect });
        return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nOK\n", {
          status: 200,
          headers: { "Content-Type": "text/vtt; charset=utf-8" },
        });
      }
      captionFetches.push({ url, redirect: init?.redirect });
      return jsonResponse({}, 404);
    });

    const httpCapRes = await SELF.fetch(
      "https://sightline.test/api/translations/slrtx_http_caption/vtt",
      { headers: { "CF-Connecting-IP": "198.51.100.251" } },
    );
    expect(httpCapRes.status).toBe(502);
    expect(((await httpCapRes.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_upstream_response",
    );

    const badCapRes = await SELF.fetch(
      "https://sightline.test/api/translations/slrtx_bad_caption/vtt",
      { headers: { "CF-Connecting-IP": "198.51.100.251" } },
    );
    expect(badCapRes.status).toBe(502);
    expect(captionFetches).toEqual([]);

    const redirCapRes = await SELF.fetch(
      "https://sightline.test/api/translations/slrtx_redirect_caption/vtt",
      { headers: { "CF-Connecting-IP": "198.51.100.251" } },
    );
    expect(redirCapRes.status).toBe(502);
    expect(captionFetches[0]).toEqual({
      url: "https://cdn.sign-speak.com/vtt/redirect.vtt",
      redirect: "error",
    });

    const okCapRes = await SELF.fetch(
      "https://sightline.test/api/translations/slrtx_https_caption/vtt",
      { headers: { "CF-Connecting-IP": "198.51.100.251" } },
    );
    expect(okCapRes.status).toBe(200);
    expect(captionFetches[1]).toEqual({
      url: "https://cdn.sign-speak.com/vtt/ok.vtt",
      redirect: "error",
    });

    // 3. P2-6a: Unset or empty ALLOWED_ORIGINS fails closed (null for cross-origin, still permits same-origin)
    const workerModule = await import("../src/index.js");
    const unsetOriginsEnv = { ...env, ALLOWED_ORIGINS: undefined };
    const crossUnsetRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/api/health", {
        method: "GET",
        headers: { Origin: "https://untrusted.example" },
      }),
      unsetOriginsEnv,
    );
    expect(crossUnsetRes.status).toBe(200);
    expect(crossUnsetRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const sameUnsetRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/api/health", {
        method: "GET",
        headers: { Origin: "https://sightline-api.workers.dev" },
      }),
      unsetOriginsEnv,
    );
    expect(sameUnsetRes.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://sightline-api.workers.dev",
    );

    const blankOriginsEnv = { ...env, ALLOWED_ORIGINS: "   " };
    const crossBlankRes = await workerModule.default.fetch(
      new Request("https://sightline-api.workers.dev/api/health", {
        method: "GET",
        headers: { Origin: "https://untrusted.example" },
      }),
      blankOriginsEnv,
    );
    expect(crossBlankRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    // 4. P2-6b: BYOK chunked upload (omitting Content-Length) with blob.size > 25 MB MUST reject with 413
    fetchSpy.mockClear();
    const chunkedByokReq = new Request("https://sightline.test/api/files", {
      method: "POST",
      headers: {
        "Content-Type": "multipart/form-data; boundary=----byokchunked",
        "X-User-Sign-Speak-Key": "s8k_sk_byok_chunked_1234",
        "CF-Connecting-IP": "198.51.100.252",
      },
    });
    expect(chunkedByokReq.headers.get("Content-Length")).toBeNull();
    vi.spyOn(chunkedByokReq, "formData").mockResolvedValue({
      get: (key: string) =>
        key === "file"
          ? ({
              size: 25 * 1024 * 1024 + 1,
              name: "oversized-byok.mp4",
            } as unknown as File)
          : null,
    } as unknown as FormData);

    const byokOversizedRes = await workerModule.default.fetch(chunkedByokReq, env);
    expect(byokOversizedRes.status).toBe(413);
    const byokErr = (await byokOversizedRes.json()) as {
      error: { code: string; allowByok?: boolean };
    };
    expect(byokErr.error.code).toBe("payload_too_large");
    expect(byokErr.error.allowByok).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
