import { describe, expect, it } from "vitest";
import {
  ApiErrorResponseSchema,
  CancelTranslationResponseSchema,
  CatalogResponseSchema,
  ClientRealtimeEventSchema,
  CreateTranslationRequestSchema,
  CreateTranslationResponseSchema,
  FeedbackRequestSchema,
  FeedbackResponseSchema,
  FileUploadResponseSchema,
  isFeedbackSourceEligible,
  RealtimeHangupRequestSchema,
  RealtimeRegisterRequestSchema,
  RealtimeSessionRequestSchema,
  RealtimeSessionResponseSchema,
  ServerRealtimeEventSchema,
  SpeechRequestSchema,
  TextTranslateRequestSchema,
  TextTranslateResponseSchema,
  TranslationStatusResponseSchema,
  UsageSummaryResponseSchema,
} from "../src/contracts.js";

describe("REST API contracts (all 10 endpoints)", () => {
  it("validates /api/realtime/session request and response", () => {
    const req = RealtimeSessionRequestSchema.parse({
      modalities: ["slr", "slg", "asr"],
      avatar: "v2-subject-2",
      slgBackground: "transparent",
      eagerness: "balanced",
      sadEnabled: true,
      asrHint: "NOAA, NWS, Stepped Leader, 30-30 Rule",
    });
    expect(req.modalities).toEqual(["slr", "slg", "asr"]);

    expect(
      RealtimeSessionRequestSchema.safeParse({
        modalities: [],
      }).success,
    ).toBe(false);

    expect(
      RealtimeSessionRequestSchema.safeParse({
        modalities: ["slr"],
        asrHint: "x".repeat(501),
      }).success,
    ).toBe(false);

    const res = RealtimeSessionResponseSchema.parse({
      clientSecret: "s8k_cs_abc123456789",
      expiresAt: 1796161130,
      iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }],
      maxDurationSec: 120,
      idleTimeoutSec: 60,
      sessionLeaseId: "lease_123",
      lockedConfig: {
        modalities: ["slr", "slg"],
        slr: {
          model: "iris.5.glance",
          fps: 30,
          continuous: true,
          eagerness: "balanced",
          interim: { model: "iris.5.glimpse", rate_hz: 3 },
        },
        slg: {
          model: "slg.3.md",
          avatar: "v2-subject-2",
          quality: "fast",
          fps: 20,
          discourse_management: true,
          background: "transparent",
        },
      },
      budget: { ipCreditsUsed: 1.2, ipCreditsCap: 10, mode: "demo" },
    });
    expect(res.maxDurationSec).toBe(120);
  });

  it("validates /api/realtime/register and /api/realtime/hangup", () => {
    expect(
      RealtimeRegisterRequestSchema.parse({
        sessionLeaseId: "lease_1",
        callId: "call_abc",
      }).callId,
    ).toBe("call_abc");

    expect(
      RealtimeHangupRequestSchema.parse({
        sessionLeaseId: "lease_1",
        callId: "call_abc",
        reportedInputSeconds: 18.4,
        reportedSlgSeconds: 9.2,
      }).reportedInputSeconds,
    ).toBe(18.4);

    expect(
      RealtimeHangupRequestSchema.safeParse({
        sessionLeaseId: "lease_1",
        reportedInputSeconds: -5,
      }).success,
    ).toBe(false);
  });

  it("validates /api/files and /api/translations lifecycle schemas", () => {
    expect(
      FileUploadResponseSchema.parse({
        fileId: "file_001",
        status: "ready",
        durationSec: 18.2,
        mimeType: "video/mp4",
      }).fileId,
    ).toBe("file_001");

    expect(
      CreateTranslationRequestSchema.parse({
        fileId: "file_001",
        hint: "NOAA, Stepped Leader",
        responseFormat: "vtt",
        idempotencyKey: "idem-12345",
      }).responseFormat,
    ).toBe("vtt");

    // P2-2: fileId must match ^[A-Za-z0-9_-]{3,128}$ (reject dot-segments, traversal, short/long IDs)
    expect(
      CreateTranslationRequestSchema.safeParse({ fileId: "a".repeat(128) }).success,
    ).toBe(true);
    expect(
      CreateTranslationRequestSchema.safeParse({ fileId: "abc" }).success,
    ).toBe(true);
    for (const badFileId of [".", "..", "ab", "a".repeat(129), "../secret", "file/1", "file 1", "file.mp4"]) {
      expect(
        CreateTranslationRequestSchema.safeParse({ fileId: badFileId }).success,
        `CreateTranslationRequestSchema should reject fileId=${JSON.stringify(badFileId)}`,
      ).toBe(false);
      expect(
        FileUploadResponseSchema.safeParse({
          fileId: badFileId,
          status: "ready",
          durationSec: 10,
          mimeType: "video/mp4",
        }).success,
        `FileUploadResponseSchema should reject fileId=${JSON.stringify(badFileId)}`,
      ).toBe(false);
    }

    expect(
      CreateTranslationResponseSchema.parse({
        id: "slrtx_001",
        status: "queued",
        model: "iris.5.gaze",
      }).model,
    ).toBe("iris.5.gaze");

    const status = TranslationStatusResponseSchema.parse({
      id: "slrtx_001",
      status: "completed",
      text: "Stay indoors for thirty minutes after thunder.",
      confidence: 0.72,
      segments: [
        {
          id: "seg_001",
          start: 0.4,
          end: 4.2,
          text: "Stay indoors for thirty minutes after thunder.",
        },
      ],
      captionFileUrl: "https://cdn.sign-speak.com/captions/123.vtt",
      usage: { inputSeconds: 18.2 },
    });
    expect(status.segments).toHaveLength(1);

    expect(
      CancelTranslationResponseSchema.parse({
        id: "slrtx_001",
        status: "canceled",
      }).status,
    ).toBe("canceled");
  });

  it("validates /api/speech single input and timed segments bounds", () => {
    expect(
      SpeechRequestSchema.parse({
        input: "Lightning strikes can travel miles from the storm core.",
        voice: "default-female",
        language: "en",
      }),
    ).toBeTruthy();

    expect(
      SpeechRequestSchema.safeParse({
        input: "a".repeat(4097),
      }).success,
    ).toBe(false);

    expect(
      SpeechRequestSchema.parse({
        segments: [
          { text: "First cue.", start: 0, end: 2.1 },
          { text: "Second cue.", start: 3.0, end: 5.5 },
        ],
        voice: "default-male",
        language: "en",
      }),
    ).toBeTruthy();

    // Reject >500 segments
    const tooManySegments = Array.from({ length: 501 }, (_, i) => ({
      text: "hi",
      start: i,
      end: i + 0.5,
    }));
    expect(SpeechRequestSchema.safeParse({ segments: tooManySegments }).success).toBe(false);

    // Reject >20,000 total segment characters
    const hugeSegments = Array.from({ length: 10 }, (_, i) => ({
      text: "x".repeat(2001),
      start: i * 2,
      end: i * 2 + 1,
    }));
    expect(SpeechRequestSchema.safeParse({ segments: hugeSegments }).success).toBe(false);

    // Reject both input and segments simultaneously
    expect(
      SpeechRequestSchema.safeParse({
        input: "hello",
        segments: [{ text: "hello", start: 0, end: 1 }],
      }).success,
    ).toBe(false);
  });

  it("validates /api/text-translate UTF-8 byte ceiling and language tags", () => {
    expect(
      TextTranslateRequestSchema.parse({
        text: "Welcome to the West Wing exhibit.",
        targetLanguage: "ko",
        sourceLanguage: "en",
      }).targetLanguage,
    ).toBe("ko");

    // 3,400 Korean Hangul characters = 10,200 UTF-8 bytes > 10,000 bytes
    expect(
      TextTranslateRequestSchema.safeParse({
        text: "가".repeat(3400),
        targetLanguage: "en",
      }).success,
    ).toBe(false);

    expect(
      TextTranslateResponseSchema.parse({
        text: "웨스트 윙 전시에 오신 것을 환영합니다.",
        sourceLanguage: "en",
        targetLanguage: "ko",
      }).targetLanguage,
    ).toBe("ko");
  });

  it("validates /api/feedback SLR-only guard helper and comment ceiling", () => {
    expect(isFeedbackSourceEligible("slr_realtime")).toBe(true);
    expect(isFeedbackSourceEligible("slr_batch")).toBe(true);
    expect(isFeedbackSourceEligible("asr_realtime")).toBe(false);

    expect(
      FeedbackRequestSchema.parse({
        segmentId: "seg_abc123",
        source: "slr_realtime",
        rating: "bad",
        correction: "Charge separation occurs inside thunderclouds.",
        comment: "Fingerspelled NOAA correctly.",
      }).segmentId,
    ).toBe("seg_abc123");

    expect(
      FeedbackRequestSchema.safeParse({
        segmentId: "seg_abc123",
        source: "slr_realtime",
        rating: "good",
        comment: "c".repeat(2001),
      }).success,
    ).toBe(false);

    expect(
      FeedbackResponseSchema.parse({
        accepted: true,
        segmentId: "seg_abc123",
      }).accepted,
    ).toBe(true);
  });

  it("validates /api/usage-summary, /api/catalog, and structured error envelopes", () => {
    expect(
      UsageSummaryResponseSchema.parse({
        demoWindow: {
          dailyCapCr: 64,
          dailyUsedCr: 4.8,
          ipCapCr: 10,
          ipUsedCr: 0.42,
          activeSessions: 1,
          maxSessions: 2,
          judgingReserveCr: 320,
          totalUsedCr: 12.4,
        },
        accountRolling30d: {
          inputSecondsUsed: 1820,
          inputSecondsCap: 36000,
          creditsUsed: 28.4,
          creditsBudget: 400,
          source: "upstream",
        },
      }).demoWindow.maxSessions,
    ).toBe(2);

    expect(
      CatalogResponseSchema.parse({
        models: [{ id: "iris.5.glance", modality: "slr", status: "active", realtime: true }],
        avatars: [{ id: "v2-subject-2", name: "Default Female", custom: false }],
        languages: [{ code: "ase", kind: "sign", name: "American Sign Language" }],
        fetchedAt: 1796161130000,
        source: "upstream",
      }).avatars[0]?.id,
    ).toBe("v2-subject-2");

    expect(
      ApiErrorResponseSchema.parse({
        error: {
          code: "demo_budget_exhausted",
          message: "Daily demo budget reached. Provide your own Sign-Speak key to continue.",
          allowByok: true,
        },
      }).error.allowByok,
    ).toBe(true);
  });
});

describe("Sign-Speak WebRTC sign-speak-events contracts", () => {
  it("validates all client-to-server realtime events", () => {
    expect(
      ClientRealtimeEventSchema.parse({
        event_id: "evt_1",
        type: "slr.start",
        preroll_frames: 10,
      }).type,
    ).toBe("slr.start");

    expect(
      ClientRealtimeEventSchema.parse({
        event_id: "evt_2",
        type: "slg.render",
        text: "Welcome to the NOAA lightning exhibit.",
      }).type,
    ).toBe("slg.render");

    expect(
      ClientRealtimeEventSchema.safeParse({
        event_id: "evt_3",
        type: "slg.render",
        text: "",
      }).success,
    ).toBe(false);

    for (const type of ["slr.stop", "slg.cancel", "slg.disable", "slg.enable", "asr.mute", "asr.unmute"] as const) {
      expect(ClientRealtimeEventSchema.parse({ event_id: `evt_${type}`, type }).type).toBe(type);
    }
  });

  it("validates all server-to-client realtime events including continuous deltas and fatal errors", () => {
    const events = [
      {
        type: "session.waiting",
        event_id: "evt_w",
        client_event_id: null,
        queue_position: 2,
      },
      {
        type: "session.admitted",
        event_id: "evt_a",
        client_event_id: null,
        session: {
          id: "call_123",
          object: "realtime.session",
          status: "active",
          created_at: 1796161070,
          expires_at: null,
          config: { modalities: ["slr", "slg"] },
        },
      },
      {
        type: "slr.transcript.delta",
        item_id: "item_1",
        model: "iris.5.glance",
        text: "Yes, you can export",
        segments: [
          {
            id: "seg_1",
            start: 0,
            end: 4.5,
            status: "final",
            text: "Yes, you can export",
          },
          {
            id: "seg_2",
            start: 4.5,
            end: 7.4,
            status: "tentative",
            text: "your diagram",
          },
        ],
      },
      {
        type: "slr.transcript.done",
        item_id: "item_1",
        model: "iris.5.glance",
        text: "Yes, you can export your diagram.",
        segments: [{ id: "seg_1", start: 0, end: 7.4, status: "final", text: "Yes, you can export your diagram." }],
        confidence: 0.74,
      },
      {
        type: "sign_activity_detection.activity",
        event_id: "evt_sad",
        client_event_id: null,
        state: "signing",
      },
      {
        type: "slg.render.done",
        item_id: "item_slg_1",
        status: "canceled",
      },
      {
        type: "asr.transcript.done",
        item_id: "item_asr_1",
        text: "Where is the press briefing room?",
        segments: [{ id: "seg_asr_1", start: 1.0, end: 3.1, text: "Where is the press briefing room?" }],
      },
      {
        type: "usage.update",
        usage: { input_seconds: 12.5 },
      },
      {
        type: "error",
        fatal: true,
        error: {
          type: "rate_limit_error",
          code: "quota_exceeded",
          message: "Input-seconds quota exceeded.",
          param: "key_credits",
        },
      },
      {
        type: "session.ended",
        event_id: "evt_end",
        client_event_id: null,
        reason: "quota_exceeded",
      },
    ];

    for (const evt of events) {
      const parsed = ServerRealtimeEventSchema.safeParse(evt);
      expect(parsed.success, `failed on ${evt.type}`).toBe(true);
    }
  });
});
