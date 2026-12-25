import { describe, it, expect, vi } from "vitest";
import {
  SessionFsmController,
  canSendSlg,
  canSendSlr,
  createInitialSessionState,
  reduceSessionState,
} from "../session-fsm";
import type { RealtimeClientEventPayload, RealtimeServerEvent } from "../types";

describe("session-fsm state transitions & admission guard", () => {
  it("walks full lifecycle idle -> minting -> connecting -> waiting(queue_position) -> admitted -> active -> closing -> ended", () => {
    let state = createInitialSessionState();
    expect(state.phase).toBe("idle");
    expect(canSendSlr(state)).toBe(false);
    expect(canSendSlg(state)).toBe(false);

    state = reduceSessionState(state, { kind: "local.mint_start" });
    expect(state.phase).toBe("minting");

    state = reduceSessionState(state, { kind: "local.connect_start" });
    expect(state.phase).toBe("connecting");

    state = reduceSessionState(state, {
      kind: "server",
      event: { type: "session.waiting", queue_position: 3 },
    });
    expect(state.phase).toBe("waiting");
    expect(state.queuePosition).toBe(3);
    expect(canSendSlr(state)).toBe(false);
    expect(canSendSlg(state)).toBe(false);

    state = reduceSessionState(state, {
      kind: "server",
      event: {
        type: "session.admitted",
        session: { id: "call_77", status: "active" },
      },
    });
    expect(state.phase).toBe("admitted");
    expect(state.queuePosition).toBeNull();
    expect(state.sessionId).toBe("call_77");
    expect(canSendSlr(state)).toBe(true);
    expect(canSendSlg(state)).toBe(true);

    state = reduceSessionState(state, {
      kind: "server",
      event: { type: "slr.started" },
    });
    expect(state.phase).toBe("active");
    expect(state.slrActive).toBe(true);

    state = reduceSessionState(state, { kind: "local.close_start" });
    expect(state.phase).toBe("closing");
    expect(canSendSlr(state)).toBe(false);

    state = reduceSessionState(state, {
      kind: "server",
      event: { type: "session.ended", reason: "hung_up" },
    });
    expect(state.phase).toBe("ended");
    expect(state.endReason).toBe("hung_up");
  });

  it("blocks slr.start and slg.render before session.admitted", () => {
    const sent: RealtimeClientEventPayload[] = [];
    const controller = new SessionFsmController((payload) => sent.push(payload));

    controller.markMinting();
    controller.markConnecting();
    controller.handleServerEvent({ type: "session.waiting", queue_position: 1 });

    expect(controller.requestSlrStart()).toEqual({ emitted: false, reason: "not_admitted" });
    expect(controller.requestSlgRender("Explain stepped leader")).toEqual({
      emitted: false,
      reason: "not_admitted",
    });
    expect(sent).toHaveLength(0);

    controller.handleServerEvent({ type: "session.admitted" });
    expect(controller.requestSlrStart(6)).toEqual({ emitted: true });
    expect(sent).toEqual([{ type: "slr.start", preroll_frames: 6 }]);
  });

  it("reduces continuous seg_* segments in-place across tentative -> finalizing -> final with zero duplication and strict feedbackEligible", () => {
    const controller = new SessionFsmController(vi.fn());
    controller.handleServerEvent({ type: "session.admitted" });

    // Delta 1: seg_1 tentative
    controller.handleServerEvent({
      type: "slr.transcript.delta",
      item_id: "item_slr_1",
      model: "iris.5.glance",
      text: "Lightning strikes",
      segments: [
        { id: "seg_1", start: 0, end: 1.5, status: "tentative", text: "Lightning strikes" },
      ],
    });
    expect(controller.getState().slrSegments).toHaveLength(1);
    expect(controller.getState().slrSegments[0]?.status).toBe("tentative");
    expect(controller.getState().slrSegments[0]?.feedbackEligible).toBe(true);

    // Delta 2: seg_1 transitions to finalizing, seg_2 arrives tentative
    controller.handleServerEvent({
      type: "slr.transcript.delta",
      item_id: "item_slr_1",
      model: "iris.5.glance",
      text: "Lightning strikes tall objects nearby",
      segments: [
        { id: "seg_1", start: 0, end: 1.8, status: "finalizing", text: "Lightning strikes tall" },
        { id: "seg_2", start: 1.8, end: 3.1, status: "tentative", text: "objects nearby" },
      ],
    });
    expect(controller.getState().slrSegments.map((s) => `${s.id}:${s.status}`)).toEqual([
      "seg_1:finalizing",
      "seg_2:tentative",
    ]);

    // Delta 3: seg_1 locks final in-place (zero duplicate seg_1)
    controller.handleServerEvent({
      type: "slr.transcript.delta",
      item_id: "item_slr_1",
      model: "iris.5.glance",
      text: "Lightning strikes tall objects quickly",
      segments: [
        { id: "seg_1", start: 0, end: 1.8, status: "final", text: "Lightning strikes tall" },
        { id: "seg_2", start: 1.8, end: 3.4, status: "finalizing", text: "objects quickly" },
      ],
    });
    expect(controller.getState().slrSegments).toHaveLength(2);
    expect(controller.getState().slrSegments[0]?.status).toBe("final");

    // Done: commits utterance with every SLR segment feedbackEligible: true
    controller.handleServerEvent({
      type: "slr.transcript.done",
      item_id: "item_slr_1",
      model: "iris.5.glance",
      text: "Lightning strikes tall objects quickly.",
      confidence: 0.81,
      segments: [
        { id: "seg_1", start: 0, end: 1.8, text: "Lightning strikes tall" },
        { id: "seg_2", start: 1.8, end: 3.4, text: "objects quickly." },
      ],
    });
    expect(controller.getState().completedUtterances).toHaveLength(1);
    expect(
      controller.getState().completedUtterances[0]?.segments.every(
        (s) => s.status === "final" && s.feedbackEligible === true
      )
    ).toBe(true);

    // RT ASR segments MUST strictly have feedbackEligible: false
    controller.handleServerEvent({
      type: "asr.transcript.done",
      item_id: "item_asr_1",
      text: "Stay indoors for 30 minutes.",
      segments: [{ id: "seg_asr_9", start: 0.2, end: 2.1, text: "Stay indoors for 30 minutes." }],
    });
    const asrUtterance = controller.getState().completedUtterances[1];
    expect(asrUtterance?.source).toBe("asr");
    expect(asrUtterance?.segments[0]?.feedbackEligible).toBe(false);
  });

  it("handles slg.cancel barge-in cleanly by canceling active speech and dispatching queued pin text once canceled", () => {
    const sent: RealtimeClientEventPayload[] = [];
    const controller = new SessionFsmController((payload) => sent.push(payload));
    controller.handleServerEvent({ type: "session.admitted" });

    // Start Pin 1 render
    expect(controller.requestSlgRender("Pin 1 explanation")).toEqual({ emitted: true });
    controller.handleServerEvent({
      type: "slg.render.started",
      item_id: "slg_item_1",
      text: "Pin 1 explanation",
    });
    expect(controller.getState().slgState).toBe("signing");

    // User immediately clicks Pin 2 -> triggers slg.cancel barge-in + queues Pin 2
    expect(controller.requestSlgRender("Pin 2 explanation")).toEqual({
      emitted: true,
      bargedIn: true,
    });
    expect(sent).toEqual([
      { type: "slg.render", text: "Pin 1 explanation" },
      { type: "slg.cancel" },
    ]);
    expect(controller.getState().pendingSlgText).toBe("Pin 2 explanation");

    // Server acknowledges cancel -> queued Pin 2 render dispatches immediately
    controller.handleServerEvent({
      type: "slg.render.done",
      item_id: "slg_item_1",
      status: "canceled",
    });
    controller.handleServerEvent({ type: "slg.canceled" });

    expect(sent).toEqual([
      { type: "slg.render", text: "Pin 1 explanation" },
      { type: "slg.cancel" },
      { type: "slg.render", text: "Pin 2 explanation" },
    ]);
    expect(controller.getState().pendingSlgText).toBeNull();
  });

  it("prevents duplicate slg.cancel when requestSlgCancel is immediately followed by requestSlgRender while signing", () => {
    const sent: RealtimeClientEventPayload[] = [];
    const controller = new SessionFsmController((payload) => sent.push(payload));
    controller.handleServerEvent({ type: "session.admitted" });
    controller.requestSlgRender("Pin 1");
    controller.handleServerEvent({
      type: "slg.render.started",
      item_id: "slg_1",
      text: "Pin 1",
    });

    controller.requestSlgCancel();
    expect(controller.getState().slgCancelInFlight).toBe(true);

    // Calling requestSlgRender before slg.canceled arrives queues without emitting a 2nd slg.cancel
    controller.requestSlgRender("Pin 2");
    expect(sent.filter((e) => e.type === "slg.cancel")).toHaveLength(1);
    expect(controller.getState().pendingSlgText).toBe("Pin 2");

    controller.handleServerEvent({ type: "slg.canceled" });
    expect(sent[sent.length - 1]).toEqual({ type: "slg.render", text: "Pin 2" });
    expect(controller.getState().slgCancelInFlight).toBe(false);
  });

  it("tracks usage.update, SAD activity, non-fatal vs fatal errors without losing completed utterances", () => {
    const controller = new SessionFsmController(vi.fn());
    controller.handleServerEvent({ type: "session.admitted" });
    controller.handleServerEvent({
      type: "sign_activity_detection.activity",
      state: "signing",
    });
    expect(controller.getState().sadState).toBe("signing");

    controller.handleServerEvent({
      type: "usage.update",
      usage: { input_seconds: 12.5 },
    });
    expect(controller.getState().usageInputSeconds).toBe(12.5);

    controller.handleServerEvent({
      type: "slr.transcript.done",
      item_id: "item_keep",
      text: "Preserved transcript",
      segments: [{ id: "seg_keep", start: 0, end: 2, text: "Preserved transcript" }],
    });

    const nonFatal: RealtimeServerEvent = {
      type: "error",
      fatal: false,
      error: { code: "session_waiting", message: "Still waiting" },
    };
    controller.handleServerEvent(nonFatal);
    expect(controller.getState().phase).toBe("active");
    expect(controller.getState().lastError?.code).toBe("session_waiting");

    controller.handleServerEvent({
      type: "error",
      fatal: true,
      error: { code: "insufficient_credits", message: "Credits exhausted" },
    });
    expect(controller.getState().phase).toBe("closing");
    expect(controller.getState().completedUtterances).toHaveLength(1);
  });
});
