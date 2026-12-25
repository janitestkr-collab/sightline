import {
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  SIGN_SPEAK_DATA_CHANNEL_LABEL,
  SIGN_SPEAK_REALTIME_CALLS_URL,
  type ByokKeyProvider,
  type RealtimeClientEvent,
  type RealtimeClientEventPayload,
  type RealtimeHangupRequest,
  type RealtimeRegisterRequest,
  type RealtimeRegisterResponse,
  type RealtimeSessionResponse,
} from "./types";

export const DEFAULT_WHIP_RETRY_DELAY_MS = 1000;
export const DEFAULT_IDLE_TIMEOUT_SEC = 60;
export const DEFAULT_MAX_DURATION_SEC = 120;

export type WhipHangupReason =
  | "user"
  | "idle_timeout"
  | "max_duration"
  | "pagehide"
  | "remote_ended"
  | "error";

export interface TrickleCandidateInput {
  readonly sdpMid: string;
  readonly kind: string;
  readonly candidate: string;
}

export interface WhipDataChannelLike {
  readonly label: string;
  readonly readyState: string;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface WhipRtpSenderLike {
  readonly track: { readonly kind: string } | null;
  replaceTrack(withTrack: MediaStreamTrack | null): Promise<void>;
}

export interface WhipTransceiverLike {
  readonly mid: string | null;
  direction?: RTCRtpTransceiverDirection;
  readonly sender?: WhipRtpSenderLike;
  readonly receiver: { readonly track: { readonly kind: string } | null };
}

export interface WhipPeerConnectionLike {
  connectionState: string;
  localDescription: RTCSessionDescriptionInit | null;
  createDataChannel(label: string, options?: RTCDataChannelInit): WhipDataChannelLike;
  addTrack(track: MediaStreamTrack, ...streams: MediaStream[]): unknown;
  addTransceiver(
    trackOrKind: string | MediaStreamTrack,
    init?: RTCRtpTransceiverInit
  ): WhipTransceiverLike;
  getTransceivers(): readonly WhipTransceiverLike[];
  getSenders?(): readonly WhipRtpSenderLike[];
  createOffer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  close(): void;
  onicecandidate: ((event: { readonly candidate: RTCIceCandidateInit | null }) => void) | null;
  ontrack: ((event: { readonly track: MediaStreamTrack; readonly streams: readonly MediaStream[] }) => void) | null;
  onconnectionstatechange: (() => void) | null;
}

export interface WindowLifecycleTargetLike {
  addEventListener(type: "pagehide", listener: () => void): void;
  removeEventListener(type: "pagehide", listener: () => void): void;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export type SendBeaconLike = (url: string, data?: BodyInit | null) => boolean;

export interface WhipConnectMediaOptions {
  readonly micTrack?: MediaStreamTrack | null;
  readonly videoTrack?: MediaStreamTrack | null;
  readonly signal?: AbortSignal;
}

export interface WhipConnectResult {
  readonly callId: string;
  readonly callUrl: string;
  readonly sessionLeaseId: string;
  readonly serverKillAt: number | null;
  readonly dataChannel: WhipDataChannelLike;
}

export interface WhipClientOptions {
  readonly apiBaseUrl?: string;
  readonly callsUrl?: string;
  readonly retryDelayMs?: number;
  readonly fetchFn?: FetchLike;
  readonly sendBeaconFn?: SendBeaconLike;
  readonly peerConnectionFactory?: (config: RTCConfiguration) => WhipPeerConnectionLike;
  readonly windowTarget?: WindowLifecycleTargetLike | null;
  readonly byokKeyProvider?: ByokKeyProvider;
  readonly onMessage?: (rawJson: string) => void;
  readonly onTrack?: (track: MediaStreamTrack, streams: readonly MediaStream[]) => void;
  readonly onConnectionStateChange?: (state: string) => void;
  readonly onHangup?: (reason: WhipHangupReason) => void;
}

export class WhipError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly needsRemint: boolean;
  public readonly requestId: string | null;

  constructor(
    message: string,
    options: {
      readonly status: number;
      readonly code: string;
      readonly needsRemint?: boolean;
      readonly requestId?: string | null;
    }
  ) {
    super(message);
    this.name = "WhipError";
    this.status = options.status;
    this.code = options.code;
    this.needsRemint = options.needsRemint ?? false;
    this.requestId = options.requestId ?? null;
  }
}

export function assertAudioBeforeVideoSdp(
  sdp: string
):
  | { readonly ok: true; readonly audioIndex: number; readonly videoIndex: number }
  | { readonly ok: false; readonly reason: string } {
  const lines = sdp.split(/\r?\n/);
  const audioIndex = lines.findIndex((line) => line.startsWith("m=audio "));
  const videoIndex = lines.findIndex((line) => line.startsWith("m=video "));

  if (audioIndex === -1) {
    return {
      ok: false,
      reason: "SDP offer is missing the required audio media section before video.",
    };
  }
  if (videoIndex !== -1 && audioIndex > videoIndex) {
    return {
      ok: false,
      reason: "SDP offer violates strict audio-before-video media ordering.",
    };
  }
  return { ok: true, audioIndex, videoIndex };
}

export function formatTrickleIceSdpFrag(
  candidates: readonly TrickleCandidateInput[],
  endOfCandidates: boolean
): string {
  const grouped = new Map<string, { kind: string; lines: string[] }>();
  for (const item of candidates) {
    if (!item.candidate.trim()) continue;
    const existing = grouped.get(item.sdpMid);
    const attr = item.candidate.startsWith("a=")
      ? item.candidate
      : `a=${item.candidate}`;
    if (existing) {
      existing.lines.push(attr);
    } else {
      grouped.set(item.sdpMid, { kind: item.kind, lines: [attr] });
    }
  }

  const lines: string[] = [];
  for (const [mid, entry] of grouped) {
    lines.push(`m=${entry.kind} 9 UDP/TLS/RTP/SAVPF 0`);
    lines.push(`a=mid:${mid}`);
    lines.push(...entry.lines);
  }
  if (endOfCandidates) {
    lines.push("a=end-of-candidates");
  }
  if (lines.length === 0) {
    return "";
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function extractCallIdFromLocation(
  locationHeader: string,
  baseUrl: string = "https://api.sign-speak.com"
): { readonly callUrl: string; readonly callId: string } {
  const resolved = new URL(locationHeader, baseUrl);
  const parts = resolved.pathname.split("/").filter((part) => part.length > 0);
  const callId = parts[parts.length - 1];
  if (!callId) {
    throw new WhipError("Location header did not contain a valid call ID.", {
      status: 500,
      code: "invalid_location",
    });
  }
  return {
    callUrl: resolved.toString(),
    callId,
  };
}

function buildOptionalByokHeaders(provider?: ByokKeyProvider): Record<string, string> {
  const raw = provider?.()?.trim();
  if (raw && BYOK_KEY_REGEX.test(raw)) {
    return { [BYOK_HEADER_NAME]: raw };
  }
  return {};
}

function createMediaStreamSafe(track: MediaStreamTrack): MediaStream[] {
  if (typeof MediaStream !== "undefined") {
    try {
      return [new MediaStream([track])];
    } catch {
      return [];
    }
  }
  return [];
}

function delayMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `evt_${crypto.randomUUID()}`;
  }
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export class WhipClient {
  private readonly apiBaseUrl: string;
  private readonly callsUrl: string;
  private readonly retryDelayMs: number;
  private readonly fetchFn: FetchLike;
  private readonly peerConnectionFactory: (config: RTCConfiguration) => WhipPeerConnectionLike;
  private readonly windowTarget: WindowLifecycleTargetLike | null;
  private readonly byokKeyProvider?: ByokKeyProvider;
  private readonly onMessage?: (rawJson: string) => void;
  private readonly onTrack?: (track: MediaStreamTrack, streams: readonly MediaStream[]) => void;
  private readonly onConnectionStateChange?: (state: string) => void;
  private readonly onHangup?: (reason: WhipHangupReason) => void;

  private pc: WhipPeerConnectionLike | null = null;
  private dataChannel: WhipDataChannelLike | null = null;
  private audioSender: WhipRtpSenderLike | null = null;
  private videoSender: WhipRtpSenderLike | null = null;
  private videoTransceiver: WhipTransceiverLike | null = null;
  private clientSecret: string | null = null;
  private sessionLeaseId: string | null = null;
  private callUrl: string | null = null;
  private callId: string | null = null;
  private pendingCandidates: Array<RTCIceCandidateInit | null> = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private hardCapTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_SEC * 1000;
  private reportedInputSeconds = 0;
  private reportedSlgSeconds = 0;
  private closed = false;
  private pagehideAttached = false;

  private readonly handlePageHide = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();

    const callUrl = this.callUrl;
    const clientSecret = this.clientSecret;
    const sessionLeaseId = this.sessionLeaseId;
    const callId = this.callId;

    this.closePeerResources();

    const fallbackDirectDelete = () => {
      if (callUrl && clientSecret) {
        void this.fetchFn(callUrl, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${clientSecret}`,
          },
          keepalive: true,
        }).catch(() => {});
      }
    };

    if (sessionLeaseId) {
      const payload: RealtimeHangupRequest = {
        sessionLeaseId,
        ...(callId ? { callId } : {}),
        reportedInputSeconds: this.reportedInputSeconds,
        reportedSlgSeconds: this.reportedSlgSeconds,
      };
      const hangupUrl = `${this.apiBaseUrl}/api/realtime/hangup`;
      void this.fetchFn(hangupUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildOptionalByokHeaders(this.byokKeyProvider),
        },
        body: JSON.stringify(payload),
        keepalive: true,
      })
        .then((res) => {
          if (!res.ok) {
            fallbackDirectDelete();
          }
        })
        .catch(() => {
          fallbackDirectDelete();
        });
    } else {
      fallbackDirectDelete();
    }

    this.onHangup?.("pagehide");
  };

  constructor(options: WhipClientOptions = {}) {
    this.apiBaseUrl = (options.apiBaseUrl ?? "").replace(/\/$/, "");
    this.callsUrl = options.callsUrl ?? SIGN_SPEAK_REALTIME_CALLS_URL;
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_WHIP_RETRY_DELAY_MS;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.peerConnectionFactory =
      options.peerConnectionFactory ??
      ((config) => new RTCPeerConnection(config) as unknown as WhipPeerConnectionLike);
    this.windowTarget =
      options.windowTarget !== undefined
        ? options.windowTarget
        : typeof window !== "undefined"
          ? (window as unknown as WindowLifecycleTargetLike)
          : null;
    this.byokKeyProvider = options.byokKeyProvider;
    this.onMessage = options.onMessage;
    this.onTrack = options.onTrack;
    this.onConnectionStateChange = options.onConnectionStateChange;
    this.onHangup = options.onHangup;
  }

  private throwIfAborted(signal?: AbortSignal): void {
    if (this.closed || signal?.aborted) {
      throw new WhipError("Realtime session canceled before WebRTC connection completed.", {
        status: 499,
        code: "session_aborted",
      });
    }
  }

  private async terminateCallBestEffort(
    sessionLeaseId: string | null,
    callId: string | null,
    callUrl: string | null,
    clientSecret: string | null,
  ): Promise<void> {
    let workerHangupOk = false;
    if (sessionLeaseId) {
      const payload: RealtimeHangupRequest = {
        sessionLeaseId,
        ...(callId ? { callId } : {}),
        reportedInputSeconds: this.reportedInputSeconds,
        reportedSlgSeconds: this.reportedSlgSeconds,
      };
      try {
        const res = await this.fetchFn(`${this.apiBaseUrl}/api/realtime/hangup`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...buildOptionalByokHeaders(this.byokKeyProvider),
          },
          body: JSON.stringify(payload),
          keepalive: true,
        });
        workerHangupOk = res.ok;
      } catch {
        workerHangupOk = false;
      }
    }

    if (!workerHangupOk && callUrl && clientSecret) {
      await this.fetchFn(callUrl, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${clientSecret}`,
        },
        keepalive: true,
      }).catch(() => {});
    }
  }

  public async connect(
    session: RealtimeSessionResponse,
    media: WhipConnectMediaOptions = {}
  ): Promise<WhipConnectResult> {
    this.closed = false;
    this.pendingCandidates = [];
    this.clientSecret = session.clientSecret;
    this.sessionLeaseId = session.sessionLeaseId;
    this.callUrl = null;
    this.callId = null;
    this.reportedInputSeconds = 0;
    this.reportedSlgSeconds = 0;
    this.idleTimeoutMs = (session.idleTimeoutSec || DEFAULT_IDLE_TIMEOUT_SEC) * 1000;
    this.audioSender = null;
    this.videoSender = null;
    this.videoTransceiver = null;

    const signal = media.signal;
    if (signal?.aborted) {
      this.closed = true;
      await this.terminateCallBestEffort(session.sessionLeaseId, null, null, session.clientSecret);
      this.throwIfAborted(signal);
    }

    // Attach pagehide guard immediately after storing sessionLeaseId so closing the tab
    // mid-WHIP-offer still releases the lease even when callId is null.
    this.attachPageHideGuard();

    const pc = this.peerConnectionFactory({
      iceServers: [...session.iceServers],
    });
    this.pc = pc;

    // 1. Ordered reliable DataChannel first
    const dc = pc.createDataChannel(SIGN_SPEAK_DATA_CHANNEL_LABEL, { ordered: true });
    this.dataChannel = dc;
    dc.onmessage = (event) => {
      this.noteActivity();
      if (typeof event.data === "string") {
        this.onMessage?.(event.data);
      }
    };

    // 2. Strict INVARIANT: Audio media section MUST strictly precede Video in SDP
    if (media.micTrack) {
      const streams = createMediaStreamSafe(media.micTrack);
      const addedSender = pc.addTrack(media.micTrack, ...streams);
      if (
        addedSender &&
        typeof addedSender === "object" &&
        "replaceTrack" in addedSender &&
        typeof (addedSender as WhipRtpSenderLike).replaceTrack === "function"
      ) {
        this.audioSender = addedSender as WhipRtpSenderLike;
      }
    } else {
      const audioTx = pc.addTransceiver("audio", { direction: "sendonly" });
      if (audioTx?.sender) {
        this.audioSender = audioTx.sender;
      }
    }

    // 3. Video transceiver second (sendrecv when SLG active so incoming slg.3 track arrives on ontrack)
    const modalities = session.lockedConfig.modalities;
    const slgEnabled = modalities.includes("slg");
    if (media.videoTrack) {
      const streams = createMediaStreamSafe(media.videoTrack);
      const videoTx = pc.addTransceiver(media.videoTrack, {
        direction: slgEnabled ? "sendrecv" : "sendonly",
        streams,
      });
      this.videoTransceiver = videoTx ?? null;
      if (videoTx?.sender) {
        this.videoSender = videoTx.sender;
      }
    } else if (slgEnabled) {
      const videoTx = pc.addTransceiver("video", { direction: "recvonly" });
      this.videoTransceiver = videoTx ?? null;
      if (videoTx?.sender) {
        this.videoSender = videoTx.sender;
      }
    }

    pc.ontrack = (event) => {
      this.onTrack?.(event.track, event.streams);
    };
    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === "disconnected" ||
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
        this.pendingCandidates = [];
      }
      this.onConnectionStateChange?.(pc.connectionState);
    };
    pc.onicecandidate = ({ candidate }) => {
      if (
        this.closed ||
        pc.connectionState === "disconnected" ||
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
        return;
      }
      this.pendingCandidates.push(candidate);
      if (this.callUrl) {
        void this.flushTrickleIce();
      }
    };

    const offer = await pc.createOffer();
    if (this.closed || signal?.aborted) {
      this.closed = true;
      this.closePeerResources();
      await this.terminateCallBestEffort(session.sessionLeaseId, null, null, session.clientSecret);
      this.throwIfAborted(signal);
    }
    const offerSdp = offer.sdp ?? "";
    const orderCheck = assertAudioBeforeVideoSdp(offerSdp);
    if (!orderCheck.ok) {
      this.closePeerResources();
      throw new WhipError(orderCheck.reason, {
        status: 400,
        code: "invalid_sdp_order",
      });
    }
    await pc.setLocalDescription(offer);
    if (this.closed || signal?.aborted) {
      this.closed = true;
      this.closePeerResources();
      await this.terminateCallBestEffort(session.sessionLeaseId, null, null, session.clientSecret);
      this.throwIfAborted(signal);
    }

    const response = await this.postOfferWithSingle503Retry(
      pc.localDescription?.sdp ?? offerSdp,
      session.clientSecret,
      signal
    );

    const location = response.headers.get("Location");
    if (!location) {
      this.closePeerResources();
      throw new WhipError("WHIP 201 response missing Location header.", {
        status: 500,
        code: "missing_location",
      });
    }

    const { callUrl, callId } = extractCallIdFromLocation(location, this.callsUrl);
    this.callUrl = callUrl;
    this.callId = callId;

    if (this.closed || signal?.aborted) {
      this.closed = true;
      this.closePeerResources();
      await this.terminateCallBestEffort(session.sessionLeaseId, callId, callUrl, session.clientSecret);
      this.throwIfAborted(signal);
    }

    // Immediately arm T+125s server-side Durable Object kill-switch
    const serverKillAt = await this.registerServerKillSwitch({
      sessionLeaseId: session.sessionLeaseId,
      callId,
    });

    if (this.closed || signal?.aborted) {
      this.closed = true;
      this.closePeerResources();
      await this.terminateCallBestEffort(session.sessionLeaseId, callId, callUrl, session.clientSecret);
      this.throwIfAborted(signal);
    }

    const answerSdp = await response.text();
    if (this.closed || signal?.aborted) {
      this.closed = true;
      this.closePeerResources();
      await this.terminateCallBestEffort(session.sessionLeaseId, callId, callUrl, session.clientSecret);
      this.throwIfAborted(signal);
    }
    await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    if (this.closed || signal?.aborted) {
      this.closed = true;
      this.closePeerResources();
      await this.terminateCallBestEffort(session.sessionLeaseId, callId, callUrl, session.clientSecret);
      this.throwIfAborted(signal);
    }

    this.attachPageHideGuard();
    this.startTimers(session.maxDurationSec || DEFAULT_MAX_DURATION_SEC);
    await this.flushTrickleIce();

    return {
      callId,
      callUrl,
      sessionLeaseId: session.sessionLeaseId,
      serverKillAt,
      dataChannel: dc,
    };
  }

  private async postOfferWithSingle503Retry(
    sdp: string,
    clientSecret: string,
    signal?: AbortSignal
  ): Promise<Response> {
    let attempt = 0;
    while (attempt < 2) {
      if (this.closed || signal?.aborted) {
        this.closePeerResources();
        this.throwIfAborted(signal);
      }
      attempt += 1;
      const res = await this.fetchFn(this.callsUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${clientSecret}`,
          "Content-Type": "application/sdp",
        },
        body: sdp,
        ...(signal ? { signal } : {}),
      });

      if (res.status === 201) {
        return res;
      }
      if (res.status === 503 && attempt === 1) {
        await delayMs(this.retryDelayMs, signal);
        continue;
      }

      const requestId = res.headers.get("request-id");
      let code = res.status === 401 ? "invalid_api_key" : `http_${res.status}`;
      let message = `WHIP call open failed with HTTP ${res.status}`;
      try {
        const parsed = (await res.json()) as {
          error?: { code?: string; message?: string };
          request_id?: string;
        };
        if (parsed.error?.code) code = parsed.error.code;
        if (parsed.error?.message) message = parsed.error.message;
      } catch {
        // Non-JSON error body
      }
      this.closePeerResources();
      throw new WhipError(message, {
        status: res.status,
        code,
        needsRemint: res.status === 401,
        requestId,
      });
    }

    this.closePeerResources();
    throw new WhipError("WHIP call failed after 503 retry.", {
      status: 503,
      code: "overloaded",
    });
  }

  private async registerServerKillSwitch(
    payload: RealtimeRegisterRequest
  ): Promise<number | null> {
    try {
      const res = await this.fetchFn(`${this.apiBaseUrl}/api/realtime/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildOptionalByokHeaders(this.byokKeyProvider),
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as Partial<RealtimeRegisterResponse>;
      return typeof json.serverKillAt === "number" ? json.serverKillAt : null;
    } catch {
      return null;
    }
  }

  private async flushTrickleIce(): Promise<void> {
    if (
      this.closed ||
      !this.callUrl ||
      !this.clientSecret ||
      !this.pc ||
      this.pc.connectionState === "disconnected" ||
      this.pc.connectionState === "failed" ||
      this.pc.connectionState === "closed"
    ) {
      this.pendingCandidates = [];
      return;
    }
    if (this.pendingCandidates.length === 0) return;

    const batch = this.pendingCandidates.splice(0);
    const transceivers = this.pc.getTransceivers();
    const inputs: TrickleCandidateInput[] = [];
    let endOfCandidates = false;

    for (const candidate of batch) {
      if (!candidate || !candidate.candidate) {
        endOfCandidates = true;
        continue;
      }
      const mid = candidate.sdpMid ?? "0";
      const match = transceivers.find((tx) => tx.mid === mid);
      const kind = match?.receiver.track?.kind ?? (mid === "0" ? "audio" : "video");
      inputs.push({
        sdpMid: mid,
        kind,
        candidate: candidate.candidate,
      });
    }

    const body = formatTrickleIceSdpFrag(inputs, endOfCandidates);
    if (!body) return;

    try {
      await this.fetchFn(this.callUrl, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${this.clientSecret}`,
          "Content-Type": "application/trickle-ice-sdpfrag",
        },
        body,
      });
    } catch {
      // Transient trickle failures are non-fatal when host/srflx candidates already arrived.
    }
  }

  private findOutgoingSender(kind: "audio" | "video"): WhipRtpSenderLike | null {
    const cached = kind === "audio" ? this.audioSender : this.videoSender;
    if (cached) return cached;
    if (!this.pc) return null;

    if (typeof this.pc.getSenders === "function") {
      const sender = this.pc.getSenders().find((s) => s.track?.kind === kind);
      if (sender) return sender;
    }

    const tx = this.pc
      .getTransceivers()
      .find((t) => (t.sender?.track?.kind ?? t.receiver?.track?.kind) === kind && Boolean(t.sender));
    return tx?.sender ?? null;
  }

  public async replaceOutgoingVideoTrack(track: MediaStreamTrack | null): Promise<boolean> {
    if (this.closed || !this.pc) return false;
    const sender = this.findOutgoingSender("video");
    if (!sender) return false;
    if (track && this.videoTransceiver && this.videoTransceiver.direction === "recvonly") {
      this.videoTransceiver.direction = "sendrecv";
    }
    await sender.replaceTrack(track);
    this.noteActivity();
    return true;
  }

  public async replaceOutgoingAudioTrack(track: MediaStreamTrack | null): Promise<boolean> {
    if (this.closed || !this.pc) return false;
    const sender = this.findOutgoingSender("audio");
    if (!sender) return false;
    await sender.replaceTrack(track);
    this.noteActivity();
    return true;
  }

  public sendEvent(payload: RealtimeClientEventPayload): RealtimeClientEvent {
    if (this.closed || !this.dataChannel || this.dataChannel.readyState !== "open") {
      throw new WhipError("Data channel sign-speak-events is not open.", {
        status: 409,
        code: "data_channel_not_open",
      });
    }
    const event: RealtimeClientEvent = {
      ...payload,
      event_id: createEventId(),
    };
    this.dataChannel.send(JSON.stringify(event));
    this.noteActivity();
    return event;
  }

  public updateUsageTelemetry(inputSeconds: number, slgSeconds: number = 0): void {
    if (Number.isFinite(inputSeconds) && inputSeconds >= 0) {
      this.reportedInputSeconds = inputSeconds;
    }
    if (Number.isFinite(slgSeconds) && slgSeconds >= 0) {
      this.reportedSlgSeconds = slgSeconds;
    }
  }

  public noteActivity(): void {
    if (this.closed || !this.callUrl) return;
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      void this.hangup("idle_timeout");
    }, this.idleTimeoutMs);
  }

  private startTimers(maxDurationSec: number): void {
    this.clearTimers();
    this.noteActivity();
    this.hardCapTimer = setTimeout(() => {
      void this.hangup("max_duration");
    }, maxDurationSec * 1000);
  }

  private clearTimers(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.hardCapTimer !== null) {
      clearTimeout(this.hardCapTimer);
      this.hardCapTimer = null;
    }
  }

  private attachPageHideGuard(): void {
    if (!this.windowTarget || this.pagehideAttached) return;
    this.windowTarget.addEventListener("pagehide", this.handlePageHide);
    this.pagehideAttached = true;
  }

  private detachPageHideGuard(): void {
    if (!this.windowTarget || !this.pagehideAttached) return;
    this.windowTarget.removeEventListener("pagehide", this.handlePageHide);
    this.pagehideAttached = false;
  }

  private closePeerResources(): void {
    this.detachPageHideGuard();
    this.pendingCandidates = [];
    this.audioSender = null;
    this.videoSender = null;
    this.videoTransceiver = null;
    try {
      this.dataChannel?.close();
    } catch {
      // Ignore already-closed channel
    }
    this.dataChannel = null;
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.ontrack = null;
    }
    try {
      this.pc?.close();
    } catch {
      // Ignore already-closed peer connection
    }
    this.pc = null;
  }

  public async hangup(reason: WhipHangupReason = "user"): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();
    this.detachPageHideGuard();

    const callUrl = this.callUrl;
    const clientSecret = this.clientSecret;
    const sessionLeaseId = this.sessionLeaseId;
    const callId = this.callId;

    this.closePeerResources();

    await this.terminateCallBestEffort(sessionLeaseId, callId, callUrl, clientSecret);

    this.clientSecret = null;
    this.callUrl = null;
    this.callId = null;
    this.sessionLeaseId = null;
    this.onHangup?.(reason);
  }
}
