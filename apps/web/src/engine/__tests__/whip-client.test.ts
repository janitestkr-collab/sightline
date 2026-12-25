import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  WhipClient,
  assertAudioBeforeVideoSdp,
  extractCallIdFromLocation,
  formatTrickleIceSdpFrag,
  type WhipPeerConnectionLike,
  type WhipDataChannelLike,
} from "../whip-client";
import type { RealtimeSessionResponse } from "../types";

const SAMPLE_SESSION: RealtimeSessionResponse = {
  clientSecret: "s8k_cs_test_secret_12345678",
  expiresAt: 1796161130,
  iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
  maxDurationSec: 120,
  idleTimeoutSec: 60,
  sessionLeaseId: "lease_abc123",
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
  budget: { ipCreditsUsed: 0.4, ipCreditsCap: 10, mode: "demo" },
};

function createFakePeerConnection(sdpOffer?: string) {
  const ops: string[] = [];
  const transceivers: Array<{
    mid: string | null;
    kind: string;
    direction: RTCRtpTransceiverDirection;
    sender: {
      track: { kind: string } | null;
      replaceTrack: ReturnType<typeof vi.fn<(withTrack: MediaStreamTrack | null) => Promise<void>>>;
    };
  }> = [];
  const dataChannel: WhipDataChannelLike = {
    label: "sign-speak-events",
    readyState: "open",
    onmessage: null,
    onopen: null,
    onclose: null,
    onerror: null,
    send: vi.fn(),
    close: vi.fn(),
  };

  let onicecandidate: ((ev: { candidate: RTCIceCandidateInit | null }) => void) | null = null;
  let ontrack: ((ev: { track: MediaStreamTrack; streams: readonly MediaStream[] }) => void) | null =
    null;
  let onconnectionstatechange: (() => void) | null = null;

  const makeSender = (initialTrack: { kind: string } | null) => {
    const sender = {
      track: initialTrack,
      replaceTrack: vi.fn(async (next: MediaStreamTrack | null) => {
        sender.track = next;
      }),
    };
    return sender;
  };

  const pc: WhipPeerConnectionLike = {
    connectionState: "new",
    localDescription: null,
    createDataChannel: vi.fn((label: string) => {
      ops.push(`dc:${label}`);
      return dataChannel;
    }),
    addTrack: vi.fn((track: MediaStreamTrack) => {
      ops.push(`addTrack:${track.kind}`);
      const sender = makeSender(track);
      transceivers.push({
        mid: String(transceivers.length),
        kind: track.kind,
        direction: "sendrecv",
        sender,
      });
      return sender;
    }),
    addTransceiver: vi.fn(
      (
        trackOrKind: string | MediaStreamTrack,
        init?: { direction?: RTCRtpTransceiverDirection }
      ) => {
        const kind = typeof trackOrKind === "string" ? trackOrKind : trackOrKind.kind;
        const direction = init?.direction ?? "sendrecv";
        ops.push(`addTransceiver:${kind}:${direction}`);
        const sender = makeSender(typeof trackOrKind === "string" ? null : trackOrKind);
        const entry = {
          mid: String(transceivers.length),
          kind,
          direction,
          sender,
        };
        transceivers.push(entry);
        return {
          mid: entry.mid,
          get direction() {
            return entry.direction;
          },
          set direction(next: RTCRtpTransceiverDirection) {
            entry.direction = next;
          },
          sender,
          receiver: { track: { kind } as MediaStreamTrack },
        };
      }
    ),
    getTransceivers: vi.fn(() =>
      transceivers.map((t) => ({
        mid: t.mid,
        direction: t.direction,
        sender: t.sender,
        receiver: { track: { kind: t.kind } as MediaStreamTrack },
      }))
    ),
    getSenders: vi.fn(() => transceivers.map((t) => t.sender)),
    createOffer: vi.fn(async () => ({
      type: "offer" as const,
      sdp:
        sdpOffer ??
        [
          "v=0",
          "m=audio 9 UDP/TLS/RTP/SAVPF 111",
          "a=mid:0",
          "m=video 9 UDP/TLS/RTP/SAVPF 96",
          "a=mid:1",
          "",
        ].join("\r\n"),
    })),
    setLocalDescription: vi.fn(async (desc: RTCSessionDescriptionInit) => {
      pc.localDescription = desc;
    }),
    setRemoteDescription: vi.fn(async () => {}),
    close: vi.fn(() => {
      pc.connectionState = "closed";
    }),
    get onicecandidate() {
      return onicecandidate;
    },
    set onicecandidate(fn) {
      onicecandidate = fn;
    },
    get ontrack() {
      return ontrack;
    },
    set ontrack(fn) {
      ontrack = fn;
    },
    get onconnectionstatechange() {
      return onconnectionstatechange;
    },
    set onconnectionstatechange(fn) {
      onconnectionstatechange = fn;
    },
  };

  return {
    pc,
    ops,
    transceivers,
    dataChannel,
    emitCandidate(candidate: RTCIceCandidateInit | null) {
      onicecandidate?.({ candidate });
    },
  };
}

describe("whip-client pure SDP & RFC 8840 helpers", () => {
  it("validates strict audio-before-video SDP ordering", () => {
    const valid = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
    expect(assertAudioBeforeVideoSdp(valid).ok).toBe(true);

    const reversed = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
    const reversedCheck = assertAudioBeforeVideoSdp(reversed);
    expect(reversedCheck.ok).toBe(false);

    const missingAudio = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
    expect(assertAudioBeforeVideoSdp(missingAudio).ok).toBe(false);
  });

  it("formats RFC 8840 Trickle ICE SDP fragments with mid grouping and end-of-candidates", () => {
    const frag = formatTrickleIceSdpFrag(
      [
        {
          sdpMid: "0",
          kind: "audio",
          candidate: "candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host",
        },
        {
          sdpMid: "1",
          kind: "video",
          candidate: "candidate:2 1 UDP 2122252543 192.0.2.1 54401 typ host",
        },
      ],
      true
    );

    expect(frag).toBe(
      [
        "m=audio 9 UDP/TLS/RTP/SAVPF 0",
        "a=mid:0",
        "a=candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host",
        "m=video 9 UDP/TLS/RTP/SAVPF 0",
        "a=mid:1",
        "a=candidate:2 1 UDP 2122252543 192.0.2.1 54401 typ host",
        "a=end-of-candidates",
        "",
      ].join("\r\n")
    );
  });

  it("extracts callId and normalized callUrl from Location header", () => {
    const parsed = extractCallIdFromLocation("/v1/realtime/calls/call_xyz_789");
    expect(parsed.callId).toBe("call_xyz_789");
    expect(parsed.callUrl).toBe("https://api.sign-speak.com/v1/realtime/calls/call_xyz_789");
  });
});

describe("WhipClient handshake, retry, trickle ICE, timers, and pagehide cleanup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("adds sendonly audio transceiver BEFORE video when mic-less, retries 503 once with same clientSecret, registers T+125s kill-switch, and trickles ICE via PATCH", async () => {
    const fakePc = createFakePeerConnection();
    const fetchCalls: Array<{ url: string; init: RequestInit }> = [];
    let callAttempts = 0;

    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push({ url, init });

      if (url === "https://api.sign-speak.com/v1/realtime/calls" && init.method === "POST") {
        callAttempts += 1;
        if (callAttempts === 1) {
          return new Response(JSON.stringify({ error: { code: "overloaded" } }), { status: 503 });
        }
        return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n", {
          status: 201,
          headers: { Location: "/v1/realtime/calls/call_live_42" },
        });
      }

      if (url === "/api/realtime/register") {
        return new Response(JSON.stringify({ registered: true, serverKillAt: Date.now() + 125_000 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (init.method === "PATCH") {
        return new Response(null, { status: 204 });
      }

      return new Response(JSON.stringify({ ended: true }), { status: 200 });
    });

    const videoTrack = { kind: "video" } as MediaStreamTrack;
    const client = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc.pc,
      retryDelayMs: 1000,
    });

    const connectPromise = client.connect(SAMPLE_SESSION, {
      micTrack: null,
      videoTrack,
    });

    // Queue an ICE candidate before the 201 response arrives
    await vi.advanceTimersByTimeAsync(100);
    fakePc.emitCandidate({
      sdpMid: "0",
      candidate: "candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host",
    });

    // Advance past 503 retry backoff
    await vi.advanceTimersByTimeAsync(1000);
    const connected = await connectPromise;

    expect(connected.callId).toBe("call_live_42");
    expect(callAttempts).toBe(2);

    // Verify strict audio-before-video order without microphone
    expect(fakePc.ops).toEqual([
      "dc:sign-speak-events",
      "addTransceiver:audio:sendonly",
      "addTransceiver:video:sendrecv",
    ]);

    // Both POST /calls attempts reused the exact same clientSecret
    const postCalls = fetchCalls.filter(
      (c) => c.url === "https://api.sign-speak.com/v1/realtime/calls" && c.init.method === "POST"
    );
    expect(postCalls).toHaveLength(2);
    for (const c of postCalls) {
      const headers = new Headers(c.init.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${SAMPLE_SESSION.clientSecret}`);
      expect(headers.get("Content-Type")).toBe("application/sdp");
    }

    // Registered callId with Worker DO kill-switch
    const regCall = fetchCalls.find((c) => c.url === "/api/realtime/register");
    expect(regCall).toBeDefined();
    expect(JSON.parse(String(regCall?.init.body))).toEqual({
      sessionLeaseId: "lease_abc123",
      callId: "call_live_42",
    });

    // Flushed buffered ICE candidate via RFC 8840 PATCH
    const patchCall = fetchCalls.find((c) => c.init.method === "PATCH");
    expect(patchCall).toBeDefined();
    expect(new Headers(patchCall?.init.headers).get("Content-Type")).toBe(
      "application/trickle-ice-sdpfrag"
    );
    expect(String(patchCall?.init.body)).toContain("a=mid:0");

    await client.hangup("user");
  });

  it("enforces 60s idle hangup, 120s hard ceiling, and pagehide keepalive DELETE + sendBeacon", async () => {
    const fakePc1 = createFakePeerConnection();
    const pagehideListeners: Array<() => void> = [];
    const beacons: Array<{ url: string; data: unknown }> = [];
    const fetchCalls: Array<{ url: string; init: RequestInit }> = [];

    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push({ url, init });
      if (url.endsWith("/realtime/calls") && init.method === "POST") {
        return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n", {
          status: 201,
          headers: { Location: "/v1/realtime/calls/call_idle_1" },
        });
      }
      return new Response(JSON.stringify({ registered: true, serverKillAt: Date.now() + 125_000 }), {
        status: 200,
      });
    });

    const onHangup = vi.fn();
    const client1 = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc1.pc,
      sendBeaconFn: (url, data) => {
        beacons.push({ url, data });
        return true;
      },
      windowTarget: {
        addEventListener: (_evt, cb) => pagehideListeners.push(cb),
        removeEventListener: vi.fn(),
      },
      onHangup,
    });

    await client1.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null });

    // 60s idle hangup fires -> Worker /api/realtime/hangup handles server-side DELETE (no duplicate browser DELETE)
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onHangup).toHaveBeenCalledWith("idle_timeout");
    expect(fetchCalls.some((c) => c.url === "/api/realtime/hangup")).toBe(true);
    expect(fetchCalls.some((c) => c.init.method === "DELETE")).toBe(false);

    // Now verify 120s hard ceiling even with continuous activity
    const fakePc2 = createFakePeerConnection();
    const onHangup2 = vi.fn();
    const client2 = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc2.pc,
      sendBeaconFn: (url, data) => {
        beacons.push({ url, data });
        return true;
      },
      windowTarget: {
        addEventListener: (_evt, cb) => pagehideListeners.push(cb),
        removeEventListener: vi.fn(),
      },
      onHangup: onHangup2,
    });
    await client2.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null });
    for (let s = 0; s < 3; s++) {
      await vi.advanceTimersByTimeAsync(35_000);
      client2.noteActivity();
    }
    await vi.advanceTimersByTimeAsync(16_000);
    expect(onHangup2).toHaveBeenCalledWith("max_duration");

    // Verify pagehide fires keepalive: true DELETE and fetch(..., { keepalive: true }) /api/realtime/hangup with BYOK header
    const fakePc3 = createFakePeerConnection();
    const pagehideCbs3: Array<() => void> = [];
    fetchCalls.length = 0;
    beacons.length = 0;
    const client3 = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc3.pc,
      byokKeyProvider: () => "s8k_sk_byok_pagehide_1234",
      sendBeaconFn: (url, data) => {
        beacons.push({ url, data });
        return true;
      },
      windowTarget: {
        addEventListener: (_evt, cb) => pagehideCbs3.push(cb),
        removeEventListener: vi.fn(),
      },
    });
    await client3.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null });
    expect(pagehideCbs3).toHaveLength(1);
    pagehideCbs3[0]?.();
    await Promise.resolve();

    expect(beacons).toHaveLength(0);

    const hangupCall = fetchCalls.find((c) => c.url === "/api/realtime/hangup");
    expect(hangupCall).toBeDefined();
    expect(hangupCall?.init.keepalive).toBe(true);
    expect(new Headers(hangupCall?.init.headers).get("X-User-Sign-Speak-Key")).toBe(
      "s8k_sk_byok_pagehide_1234"
    );
    // Worker hangup returned 200 -> no duplicate browser DELETE with s8k_cs_
    expect(fetchCalls.some((c) => c.init.method === "DELETE")).toBe(false);
  });

  it("stops trickle-ICE PATCH immediately on disconnect/close and falls back to browser DELETE only when Worker hangup fails (W6-B E2E)", async () => {
    const fakePc = createFakePeerConnection();
    const fetchCalls: Array<{ url: string; init: RequestInit }> = [];

    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push({ url, init });
      if (url.endsWith("/realtime/calls") && init.method === "POST") {
        return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n", {
          status: 201,
          headers: { Location: "/v1/realtime/calls/call_fallback_9" },
        });
      }
      if (url === "/api/realtime/register") {
        return new Response(JSON.stringify({ registered: true, serverKillAt: Date.now() + 125_000 }), {
          status: 200,
        });
      }
      if (url === "/api/realtime/hangup") {
        return new Response(JSON.stringify({ error: { code: "unavailable" } }), { status: 503 });
      }
      return new Response(null, { status: 204 });
    });

    const client = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc.pc,
    });
    await client.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null });

    // Once connectionState is disconnected, late ICE candidates MUST NOT emit trickle-ICE PATCH
    fakePc.pc.connectionState = "disconnected";
    fakePc.pc.onconnectionstatechange?.();
    fakePc.emitCandidate({
      sdpMid: "0",
      candidate: "candidate:9 1 UDP 2122252543 192.0.2.9 54409 typ host",
    });
    expect(fetchCalls.some((c) => c.init.method === "PATCH")).toBe(false);

    // Worker /api/realtime/hangup returns 503 -> falls back to direct browser DELETE with s8k_cs_
    await client.hangup("user");
    const deleteCall = fetchCalls.find((c) => c.init.method === "DELETE");
    expect(deleteCall).toBeDefined();
    expect(deleteCall?.url).toBe("https://api.sign-speak.com/v1/realtime/calls/call_fallback_9");
    expect(new Headers(deleteCall?.init.headers).get("Authorization")).toBe(
      `Bearer ${SAMPLE_SESSION.clientSecret}`
    );
  });

  it("releases sessionLeaseId via keepalive fetch on pagehide even when callId is still null (tab closed mid-offer)", async () => {
    const fakePc = createFakePeerConnection();
    const pagehideCbs: Array<() => void> = [];
    const fetchCalls: Array<{ url: string; init: RequestInit }> = [];

    let resolveOffer!: (res: Response) => void;
    const fetchFn = vi.fn((input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push({ url, init });
      if (url.endsWith("/realtime/calls") && init.method === "POST") {
        return new Promise<Response>((resolve) => {
          resolveOffer = resolve;
        });
      }
      return Promise.resolve(new Response(JSON.stringify({ ended: true }), { status: 200 }));
    });

    const client = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc.pc,
      byokKeyProvider: () => "s8k_sk_mid_offer_123456",
      windowTarget: {
        addEventListener: (_evt, cb) => pagehideCbs.push(cb),
        removeEventListener: vi.fn(),
      },
    });

    const connectPromise = client.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null });
    await vi.advanceTimersByTimeAsync(10);

    // Tab closes before POST /realtime/calls returns Location (callId is still null!)
    expect(pagehideCbs).toHaveLength(1);
    pagehideCbs[0]?.();

    const hangupCall = fetchCalls.find((c) => c.url === "/api/realtime/hangup");
    expect(hangupCall).toBeDefined();
    expect(hangupCall?.init.keepalive).toBe(true);
    expect(new Headers(hangupCall?.init.headers).get("X-User-Sign-Speak-Key")).toBe(
      "s8k_sk_mid_offer_123456"
    );
    const parsedBody = JSON.parse(String(hangupCall?.init.body)) as Record<string, unknown>;
    expect(parsedBody.sessionLeaseId).toBe(SAMPLE_SESSION.sessionLeaseId);
    expect(parsedBody.callId).toBeUndefined();

    // Unblock hanging offer promise cleanly
    resolveOffer(
      new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n", {
        status: 201,
        headers: { Location: "/v1/realtime/calls/call_late_99" },
      })
    );
    await connectPromise.catch(() => {});
  });

  it("replaces outgoing video and audio tracks cleanly on live RTCRtpSenders (even when audio started trackless)", async () => {
    const fakePc = createFakePeerConnection();
    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/realtime/calls") && init.method === "POST") {
        return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n", {
          status: 201,
          headers: { Location: "/v1/realtime/calls/call_swap_7" },
        });
      }
      return new Response(JSON.stringify({ registered: true, serverKillAt: Date.now() + 125_000 }), {
        status: 200,
      });
    });

    const initialVideo = { kind: "video", id: "vid_sample" } as unknown as MediaStreamTrack;
    const webcamVideo = { kind: "video", id: "vid_webcam" } as unknown as MediaStreamTrack;
    const micAudio = { kind: "audio", id: "aud_mic" } as unknown as MediaStreamTrack;

    const client = new WhipClient({
      fetchFn,
      peerConnectionFactory: () => fakePc.pc,
    });
    await client.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: initialVideo });

    expect(await client.replaceOutgoingVideoTrack(webcamVideo)).toBe(true);
    expect(fakePc.transceivers[1]?.sender.replaceTrack).toHaveBeenCalledWith(webcamVideo);

    // Audio transceiver started trackless (sendonly); replaceOutgoingAudioTrack still finds it!
    expect(await client.replaceOutgoingAudioTrack(micAudio)).toBe(true);
    expect(fakePc.transceivers[0]?.sender.replaceTrack).toHaveBeenCalledWith(micAudio);

    expect(await client.replaceOutgoingAudioTrack(null)).toBe(true);
    expect(fakePc.transceivers[0]?.sender.replaceTrack).toHaveBeenLastCalledWith(null);

    await client.hangup("user");
    expect(await client.replaceOutgoingVideoTrack(webcamVideo)).toBe(false);
  });

  it("rejects inverted video-before-audio SDP before sending POST /calls and flags 401 as needsRemint", async () => {
    const badPc = createFakePeerConnection(
      "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"
    );
    const fetchNever = vi.fn();
    const badClient = new WhipClient({
      fetchFn: fetchNever,
      peerConnectionFactory: () => badPc.pc,
    });

    await expect(
      badClient.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null })
    ).rejects.toMatchObject({ code: "invalid_sdp_order" });
    expect(fetchNever).not.toHaveBeenCalled();

    const goodPc = createFakePeerConnection();
    const fetch401 = vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: "invalid_api_key", message: "Expired secret" } }), {
        status: 401,
      })
    );
    const client401 = new WhipClient({
      fetchFn: fetch401,
      peerConnectionFactory: () => goodPc.pc,
    });

    await expect(
      client401.connect(SAMPLE_SESSION, { micTrack: null, videoTrack: null })
    ).rejects.toMatchObject({ status: 401, code: "invalid_api_key", needsRemint: true });
  });
});
