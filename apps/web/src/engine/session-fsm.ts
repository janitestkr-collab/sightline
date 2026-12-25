import type {
  CompletedUtterance,
  RealtimeClientEventPayload,
  RealtimeServerEvent,
  SegmentStatus,
  SessionFsmState,
  TranscriptSegment,
  TranscriptSource,
  WireTranscriptSegment,
} from "./types";

export type SessionAction =
  | { readonly kind: "local.mint_start" }
  | { readonly kind: "local.connect_start" }
  | { readonly kind: "local.close_start" }
  | { readonly kind: "local.reset" }
  | { readonly kind: "local.slg_queue"; readonly text: string; readonly cancelInFlight: boolean }
  | { readonly kind: "local.slg_cancel_start" }
  | { readonly kind: "local.slg_clear_pending_keep_cancel" }
  | { readonly kind: "local.slg_clear_pending" }
  | { readonly kind: "server"; readonly event: RealtimeServerEvent };

export type SessionCommandResult =
  | { readonly emitted: true; readonly bargedIn?: boolean }
  | {
      readonly emitted: false;
      readonly reason:
        | "not_admitted"
        | "slg_disabled"
        | "empty_text"
        | "text_too_long"
        | "session_closed";
    };

export const MAX_SLG_RENDER_CHARS = 10_000;

export function createInitialSessionState(): SessionFsmState {
  return {
    phase: "idle",
    sessionId: null,
    queuePosition: null,
    sadState: "idle",
    slrActive: false,
    slgState: "idle",
    asrMuted: false,
    activeSlrItemId: null,
    activeSlrText: "",
    slrSegments: [],
    activeAsrItemId: null,
    activeAsrText: "",
    asrSegments: [],
    completedUtterances: [],
    activeSlgItemId: null,
    activeSlgText: null,
    pendingSlgText: null,
    slgCancelInFlight: false,
    usageInputSeconds: 0,
    lastError: null,
    endReason: null,
  };
}

export function canSendSlr(state: SessionFsmState): boolean {
  return state.phase === "admitted" || state.phase === "active";
}

export function canSendSlg(state: SessionFsmState): boolean {
  return (
    (state.phase === "admitted" || state.phase === "active") &&
    state.slgState !== "disabled"
  );
}

function reduceSegmentsInPlace(
  existing: readonly TranscriptSegment[],
  incoming: readonly WireTranscriptSegment[],
  itemId: string,
  source: TranscriptSource,
  forceFinal: boolean
): readonly TranscriptSegment[] {
  const existingById = new Map<string, TranscriptSegment>();
  for (const seg of existing) {
    existingById.set(seg.id, seg);
  }

  const feedbackEligible = source === "slr";
  const seenIds = new Set<string>();
  const next: TranscriptSegment[] = [];

  for (const raw of incoming) {
    if (seenIds.has(raw.id)) {
      continue;
    }
    seenIds.add(raw.id);

    const status: SegmentStatus = forceFinal ? "final" : (raw.status ?? "tentative");
    const prev = existingById.get(raw.id);

    if (
      prev &&
      prev.text === raw.text &&
      prev.start === raw.start &&
      prev.end === raw.end &&
      prev.status === status &&
      prev.source === source &&
      prev.feedbackEligible === feedbackEligible &&
      prev.itemId === itemId
    ) {
      next.push(prev);
    } else {
      next.push({
        id: raw.id,
        start: raw.start,
        end: raw.end,
        text: raw.text,
        status,
        source,
        feedbackEligible,
        itemId,
      });
    }
  }

  return next;
}

export function parseServerEvent(rawJson: string): RealtimeServerEvent | null {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "type" in parsed &&
      typeof (parsed as { type: unknown }).type === "string"
    ) {
      return parsed as RealtimeServerEvent;
    }
    return null;
  } catch {
    return null;
  }
}

export function reduceSessionState(
  state: SessionFsmState,
  action: SessionAction
): SessionFsmState {
  switch (action.kind) {
    case "local.reset":
      return createInitialSessionState();

    case "local.mint_start":
      return {
        ...createInitialSessionState(),
        phase: "minting",
      };

    case "local.connect_start":
      return {
        ...state,
        phase: "connecting",
        lastError: null,
      };

    case "local.close_start":
      return {
        ...state,
        phase: state.phase === "ended" ? "ended" : "closing",
        slrActive: false,
      };

    case "local.slg_queue":
      return {
        ...state,
        pendingSlgText: action.text,
        slgCancelInFlight: action.cancelInFlight,
      };

    case "local.slg_cancel_start":
      return {
        ...state,
        pendingSlgText: null,
        slgCancelInFlight: true,
      };

    case "local.slg_clear_pending_keep_cancel":
      return {
        ...state,
        pendingSlgText: null,
      };

    case "local.slg_clear_pending":
      return {
        ...state,
        pendingSlgText: null,
        slgCancelInFlight: false,
      };

    case "server":
      return reduceServerEvent(state, action.event);
  }
}

function reduceServerEvent(
  state: SessionFsmState,
  event: RealtimeServerEvent
): SessionFsmState {
  switch (event.type) {
    case "session.created":
      return {
        ...state,
        sessionId: event.session?.id ?? state.sessionId,
      };

    case "session.waiting":
      return {
        ...state,
        phase: "waiting",
        queuePosition: event.queue_position,
      };

    case "session.admitted":
      return {
        ...state,
        phase: "admitted",
        sessionId: event.session?.id ?? state.sessionId,
        queuePosition: null,
        lastError: null,
      };

    case "session.ended":
      return {
        ...state,
        phase: "ended",
        slrActive: false,
        sadState: "idle",
        slgState: state.slgState === "disabled" ? "disabled" : "idle",
        activeSlgItemId: null,
        activeSlgText: null,
        pendingSlgText: null,
        slgCancelInFlight: false,
        endReason: event.reason,
      };

    case "slr.started":
      return {
        ...state,
        phase: state.phase === "admitted" ? "active" : state.phase,
        slrActive: true,
      };

    case "slr.stopped":
      return {
        ...state,
        slrActive: false,
      };

    case "slr.transcript.delta": {
      const sameItem = state.activeSlrItemId === event.item_id;
      const baseSegments = sameItem ? state.slrSegments : [];
      const slrSegments = reduceSegmentsInPlace(
        baseSegments,
        event.segments,
        event.item_id,
        "slr",
        false
      );
      return {
        ...state,
        phase: state.phase === "admitted" ? "active" : state.phase,
        activeSlrItemId: event.item_id,
        activeSlrText: event.text,
        slrSegments,
      };
    }

    case "slr.transcript.done": {
      const finalSegments = reduceSegmentsInPlace(
        state.activeSlrItemId === event.item_id ? state.slrSegments : [],
        event.segments,
        event.item_id,
        "slr",
        true
      );
      const utterance: CompletedUtterance = {
        itemId: event.item_id,
        source: "slr",
        text: event.text,
        segments: finalSegments,
        confidence: event.confidence ?? null,
        model: event.model ?? null,
      };
      return {
        ...state,
        phase: state.phase === "admitted" ? "active" : state.phase,
        slrActive: false,
        activeSlrItemId: event.item_id,
        activeSlrText: event.text,
        slrSegments: finalSegments,
        completedUtterances: [...state.completedUtterances, utterance],
      };
    }

    case "asr.transcript.delta": {
      const sameItem = state.activeAsrItemId === event.item_id;
      const asrSegments = reduceSegmentsInPlace(
        sameItem ? state.asrSegments : [],
        event.segments,
        event.item_id,
        "asr",
        false
      );
      return {
        ...state,
        phase: state.phase === "admitted" ? "active" : state.phase,
        activeAsrItemId: event.item_id,
        activeAsrText: event.text,
        asrSegments,
      };
    }

    case "asr.transcript.done": {
      const finalSegments = reduceSegmentsInPlace(
        state.activeAsrItemId === event.item_id ? state.asrSegments : [],
        event.segments,
        event.item_id,
        "asr",
        true
      );
      const utterance: CompletedUtterance = {
        itemId: event.item_id,
        source: "asr",
        text: event.text,
        segments: finalSegments,
        confidence: null,
        model: null,
      };
      return {
        ...state,
        phase: state.phase === "admitted" ? "active" : state.phase,
        activeAsrItemId: event.item_id,
        activeAsrText: event.text,
        asrSegments: finalSegments,
        completedUtterances: [...state.completedUtterances, utterance],
      };
    }

    case "asr.muted":
      return { ...state, asrMuted: true };

    case "asr.unmuted":
      return { ...state, asrMuted: false };

    case "slg.render.started":
      return {
        ...state,
        phase: state.phase === "admitted" ? "active" : state.phase,
        slgState: "signing",
        activeSlgItemId: event.item_id,
        activeSlgText: event.text,
      };

    case "slg.render.done":
      return {
        ...state,
        slgState: state.slgState === "disabled" ? "disabled" : "idle",
        activeSlgItemId:
          state.activeSlgItemId === event.item_id ? null : state.activeSlgItemId,
        activeSlgText:
          state.activeSlgItemId === event.item_id ? null : state.activeSlgText,
        slgCancelInFlight:
          event.status === "canceled" ? false : state.slgCancelInFlight,
      };

    case "slg.canceled":
      return {
        ...state,
        slgState: state.slgState === "disabled" ? "disabled" : "idle",
        activeSlgItemId: null,
        activeSlgText: null,
        slgCancelInFlight: false,
      };

    case "slg.disabled":
      return {
        ...state,
        slgState: "disabled",
        activeSlgItemId: null,
        activeSlgText: null,
        pendingSlgText: null,
        slgCancelInFlight: false,
      };

    case "slg.enabled":
      return {
        ...state,
        slgState: "idle",
      };

    case "sign_activity_detection.activity":
    case "hotsign.activity":
      return {
        ...state,
        phase:
          state.phase === "admitted" && event.state === "signing"
            ? "active"
            : state.phase,
        sadState: event.state,
      };

    case "usage.update":
      return {
        ...state,
        usageInputSeconds: event.usage.input_seconds,
      };

    case "error":
      return {
        ...state,
        phase: event.fatal && state.phase !== "ended" ? "closing" : state.phase,
        slrActive: event.fatal ? false : state.slrActive,
        lastError: {
          code: event.error.code,
          message: event.error.message,
          fatal: event.fatal,
          param: event.error.param ?? null,
          requestId: event.request_id ?? null,
        },
      };
  }
}

export class SessionFsmController {
  private readonly emitClientEvent: (payload: RealtimeClientEventPayload) => void;
  private readonly listeners = new Set<(state: SessionFsmState) => void>();
  private state: SessionFsmState = createInitialSessionState();

  constructor(emitClientEvent: (payload: RealtimeClientEventPayload) => void) {
    this.emitClientEvent = emitClientEvent;
  }

  public getState(): SessionFsmState {
    return this.state;
  }

  public subscribe(listener: (state: SessionFsmState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private dispatch(action: SessionAction): void {
    const next = reduceSessionState(this.state, action);
    if (next !== this.state) {
      this.state = next;
      for (const listener of this.listeners) {
        listener(this.state);
      }
    }
  }

  public reset(): void {
    this.dispatch({ kind: "local.reset" });
  }

  public markMinting(): void {
    this.dispatch({ kind: "local.mint_start" });
  }

  public markConnecting(): void {
    this.dispatch({ kind: "local.connect_start" });
  }

  public markClosing(): void {
    this.dispatch({ kind: "local.close_start" });
  }

  public handleRawMessage(rawJson: string): RealtimeServerEvent | null {
    const event = parseServerEvent(rawJson);
    if (!event) return null;
    this.handleServerEvent(event);
    return event;
  }

  public handleServerEvent(event: RealtimeServerEvent): void {
    this.dispatch({ kind: "server", event });

    // Flush queued pin barge-in text once cancel completes
    if (
      (event.type === "slg.canceled" ||
        (event.type === "slg.render.done" && event.status === "canceled")) &&
      this.state.pendingSlgText !== null &&
      canSendSlg(this.state)
    ) {
      const queuedText = this.state.pendingSlgText;
      this.dispatch({ kind: "local.slg_clear_pending" });
      this.emitClientEvent({ type: "slg.render", text: queuedText });
    }
  }

  public requestSlrStart(prerollFrames?: number): SessionCommandResult {
    if (!canSendSlr(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    const payload: RealtimeClientEventPayload =
      typeof prerollFrames === "number" && prerollFrames >= 0
        ? { type: "slr.start", preroll_frames: Math.floor(prerollFrames) }
        : { type: "slr.start" };
    this.emitClientEvent(payload);
    return { emitted: true };
  }

  public requestSlrStop(): SessionCommandResult {
    if (!canSendSlr(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    this.emitClientEvent({ type: "slr.stop" });
    return { emitted: true };
  }

  public requestSlgRender(text: string): SessionCommandResult {
    if (this.state.phase === "closing" || this.state.phase === "ended") {
      return { emitted: false, reason: "session_closed" };
    }
    if (this.state.slgState === "disabled") {
      return { emitted: false, reason: "slg_disabled" };
    }
    if (!canSendSlg(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    const trimmed = text.trim();
    if (!trimmed) {
      return { emitted: false, reason: "empty_text" };
    }
    if (trimmed.length > MAX_SLG_RENDER_CHARS) {
      return { emitted: false, reason: "text_too_long" };
    }

    if (this.state.slgState === "signing" || this.state.slgCancelInFlight) {
      const alreadyCanceling = this.state.slgCancelInFlight;
      this.dispatch({
        kind: "local.slg_queue",
        text: trimmed,
        cancelInFlight: true,
      });
      if (!alreadyCanceling) {
        this.emitClientEvent({ type: "slg.cancel" });
      }
      return { emitted: true, bargedIn: true };
    }

    this.emitClientEvent({ type: "slg.render", text: trimmed });
    return { emitted: true };
  }

  public requestSlgCancel(): SessionCommandResult {
    if (!canSendSlg(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    if (this.state.slgCancelInFlight) {
      this.dispatch({ kind: "local.slg_clear_pending_keep_cancel" });
      return { emitted: true };
    }
    if (this.state.slgState === "signing") {
      this.dispatch({ kind: "local.slg_cancel_start" });
    } else {
      this.dispatch({ kind: "local.slg_clear_pending" });
    }
    this.emitClientEvent({ type: "slg.cancel" });
    return { emitted: true };
  }

  public requestSlgDisable(): SessionCommandResult {
    if (!canSendSlr(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    this.dispatch({ kind: "local.slg_clear_pending" });
    this.emitClientEvent({ type: "slg.disable" });
    return { emitted: true };
  }

  public requestSlgEnable(): SessionCommandResult {
    if (!canSendSlr(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    this.emitClientEvent({ type: "slg.enable" });
    return { emitted: true };
  }

  public requestAsrMute(muted: boolean): SessionCommandResult {
    if (!canSendSlr(this.state)) {
      return { emitted: false, reason: "not_admitted" };
    }
    this.emitClientEvent({ type: muted ? "asr.mute" : "asr.unmute" });
    return { emitted: true };
  }
}
