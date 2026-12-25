import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeTourStepDurationMs,
  createTourController,
  type TourSnapshot,
  type TourStep,
} from "../tour-controller";

const SAMPLE_STEPS: readonly TourStep[] = [
  {
    pinId: "pin-1",
    pinIndex: 1,
    title: "Charge Separation",
    signingScript: "Updrafts separate positive ice crystals at the cloud top.",
    pageNumber: 1,
  },
  {
    pinId: "pin-2",
    pinIndex: 2,
    title: "Stepped Leader",
    signingScript: "Negative charge steps downward in rapid bursts.",
    pageNumber: 1,
  },
  {
    pinId: "pin-3",
    pinIndex: 3,
    title: "Page Two Optic",
    signingScript: "Gold-coated beryllium mirror segments focus infrared light.",
    pageNumber: 2,
  },
];

describe("tour-controller: event-driven spatial ASL tour FSM", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("computes bounded step durations for both live slg.3 fallback and offline preview cadence", () => {
    expect(computeTourStepDurationMs("Hi", true)).toBe(4500);
    expect(computeTourStepDurationMs("word ".repeat(80), true)).toBe(14000);
    expect(computeTourStepDurationMs("Hi", false)).toBe(3800);
    expect(computeTourStepDurationMs("word ".repeat(80), false)).toBe(9500);

    const midLive = computeTourStepDurationMs("Ten words in this spatial sign language explanation right now.", true);
    expect(midLive).toBeGreaterThan(4500);
    expect(midLive).toBeLessThan(14000);
  });

  it("advances on slg.render.done completed after 1100ms dwell, respects canceled barge-in, and triggers multi-page callbacks", async () => {
    const activated: Array<{ pinId: string; pageNumber: number; index: number }> = [];
    const snapshots: TourSnapshot[] = [];

    const controller = createTourController({
      onActivateStep: (step, index) => {
        activated.push({ pinId: step.pinId, pageNumber: step.pageNumber, index });
      },
      onStateChange: (snap) => {
        snapshots.push(snap);
      },
      isLiveSlgActive: () => true,
      dwellAfterSlgDoneMs: 1100,
    });

    controller.setSteps(SAMPLE_STEPS);
    controller.play(0);

    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().currentIndex).toBe(0);
    expect(controller.getSnapshot().awaitingSlgDone).toBe(true);
    expect(activated).toEqual([{ pinId: "pin-1", pageNumber: 1, index: 0 }]);

    // Barge-in 'canceled' event must NOT trigger dwell or auto-advance
    controller.notifySlgRenderDone("canceled");
    await vi.advanceTimersByTimeAsync(1500);
    expect(controller.getSnapshot().currentIndex).toBe(0);
    expect(controller.getSnapshot().awaitingSlgDone).toBe(true);
    expect(activated).toHaveLength(1);

    // Live 'completed' cancels fallback timer, dwells 1100ms, then advances to step 1
    controller.notifySlgRenderDone("completed");
    expect(controller.getSnapshot().awaitingSlgDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getSnapshot().currentIndex).toBe(0);

    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getSnapshot().currentIndex).toBe(1);
    expect(activated[1]).toEqual({ pinId: "pin-2", pageNumber: 1, index: 1 });

    // Advance to page 2 step 2
    controller.notifySlgRenderDone("completed");
    await vi.advanceTimersByTimeAsync(1150);
    expect(controller.getSnapshot().currentIndex).toBe(2);
    expect(activated[2]).toEqual({ pinId: "pin-3", pageNumber: 2, index: 2 });

    // Complete final step -> status transitions cleanly to 'completed'
    controller.notifySlgRenderDone("completed");
    await vi.advanceTimersByTimeAsync(1150);
    expect(controller.getSnapshot().status).toBe("completed");
    expect(controller.getSnapshot().overallProgress).toBe(1);

    controller.dispose();
  });

  it("auto-advances via fallback timer in local preview mode and updates stepProgress smoothly", async () => {
    const activated: string[] = [];
    const controller = createTourController({
      onActivateStep: (step) => {
        activated.push(step.pinId);
      },
      onStateChange: () => {},
      isLiveSlgActive: () => false,
      tickIntervalMs: 100,
    });

    controller.setSteps(SAMPLE_STEPS.slice(0, 2));
    controller.play();

    expect(controller.getSnapshot().awaitingSlgDone).toBe(false);
    const step0Duration = computeTourStepDurationMs(SAMPLE_STEPS[0]!.signingScript, false);

    await vi.advanceTimersByTimeAsync(Math.floor(step0Duration / 2));
    const midSnap = controller.getSnapshot();
    expect(midSnap.stepProgress).toBeGreaterThan(0.35);
    expect(midSnap.stepProgress).toBeLessThan(0.75);
    expect(midSnap.currentIndex).toBe(0);

    await vi.advanceTimersByTimeAsync(Math.ceil(step0Duration / 2) + 120);
    expect(controller.getSnapshot().currentIndex).toBe(1);
    expect(activated).toEqual(["pin-1", "pin-2"]);

    controller.dispose();
  });

  it("recovers via live fallback ceiling timer if slg.render.done never arrives", async () => {
    const controller = createTourController({
      onActivateStep: () => {},
      onStateChange: () => {},
      isLiveSlgActive: () => true,
    });
    controller.setSteps(SAMPLE_STEPS.slice(0, 2));
    controller.play(0);

    const liveCeiling = computeTourStepDurationMs(SAMPLE_STEPS[0]!.signingScript, true);
    await vi.advanceTimersByTimeAsync(liveCeiling + 100);
    expect(controller.getSnapshot().currentIndex).toBe(1);

    controller.dispose();
  });

  it("implements Hallmark Gate 18 hover/focus pause without overriding explicit user pause", async () => {
    const controller = createTourController({
      onActivateStep: () => {},
      onStateChange: () => {},
      isLiveSlgActive: () => false,
      tickIntervalMs: 80,
    });

    controller.setSteps(SAMPLE_STEPS);
    controller.play(0);

    const step0Duration = computeTourStepDurationMs(SAMPLE_STEPS[0]!.signingScript, false);
    await vi.advanceTimersByTimeAsync(1500);

    // Hover/focus pauses cleanly and freezes remainingMs
    controller.setHoverFocusPaused(true);
    expect(controller.getSnapshot().status).toBe("paused");
    expect(controller.getSnapshot().pauseReason).toBe("hover_focus");

    await vi.advanceTimersByTimeAsync(10000);
    // Must remain frozen on step 0 while hovered/focused
    expect(controller.getSnapshot().currentIndex).toBe(0);

    // Unhovering resumes cleanly and completes remaining duration
    controller.setHoverFocusPaused(false);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(controller.getSnapshot().pauseReason).toBeNull();

    await vi.advanceTimersByTimeAsync(step0Duration);
    expect(controller.getSnapshot().currentIndex).toBe(1);

    // Explicit user pause MUST NOT be resumed by hover leave
    controller.pause("user");
    expect(controller.getSnapshot().pauseReason).toBe("user");
    controller.setHoverFocusPaused(true);
    expect(controller.getSnapshot().pauseReason).toBe("user");
    controller.setHoverFocusPaused(false);
    expect(controller.getSnapshot().status).toBe("paused");
    expect(controller.getSnapshot().pauseReason).toBe("user");

    // Manual resume + next/prev/jumpTo/stop controls
    controller.resume();
    expect(controller.getSnapshot().status).toBe("playing");
    controller.next();
    expect(controller.getSnapshot().currentIndex).toBe(2);
    controller.prev();
    expect(controller.getSnapshot().currentIndex).toBe(1);
    controller.jumpTo(0);
    expect(controller.getSnapshot().currentIndex).toBe(0);
    controller.toggle();
    expect(controller.getSnapshot().status).toBe("paused");
    controller.stop();
    expect(controller.getSnapshot().status).toBe("idle");

    controller.dispose();
  });

  it("emits 80ms progress ticks strictly through subscribeProgress without calling onStateChange between discrete transitions", async () => {
    const stateChanges: TourSnapshot[] = [];
    const progressTicks: Array<{ stepProgress: number; overallProgress: number }> = [];

    const controller = createTourController({
      onActivateStep: () => {},
      onStateChange: (snap) => stateChanges.push(snap),
      isLiveSlgActive: () => false,
      tickIntervalMs: 80,
    });

    const unsubProgress = controller.subscribeProgress((stepProgress, overallProgress) => {
      progressTicks.push({ stepProgress, overallProgress });
    });
    // Throwing subscriber must never break sibling listeners or timer progression
    const unsubFaulty = controller.subscribeProgress(() => {
      throw new Error("subscriber error");
    });

    controller.setSteps(SAMPLE_STEPS.slice(0, 2));
    controller.play(0);

    const stateChangesAfterStart = stateChanges.length;
    progressTicks.length = 0;

    // Advance 1,600ms (20 ticks at 80ms) while still inside step 0
    await vi.advanceTimersByTimeAsync(1600);

    // Zero React-level onStateChange re-renders during continuous progress ticks!
    expect(stateChanges.length).toBe(stateChangesAfterStart);
    // Progress channel fired smoothly across all ~20 ticks with monotonic progress
    expect(progressTicks.length).toBeGreaterThanOrEqual(18);
    expect(progressTicks[0]!.stepProgress).toBeGreaterThan(0);
    expect(progressTicks[progressTicks.length - 1]!.stepProgress).toBeGreaterThan(
      progressTicks[0]!.stepProgress,
    );
    expect(progressTicks[progressTicks.length - 1]!.overallProgress).toBeLessThan(0.5);

    // Discrete pause triggers exactly 1 onStateChange
    controller.pause("user");
    expect(stateChanges.length).toBe(stateChangesAfterStart + 1);
    expect(stateChanges[stateChanges.length - 1]?.status).toBe("paused");

    // Unsubscribing stops further progress notifications
    unsubProgress();
    unsubFaulty();
    const countAfterUnsub = progressTicks.length;
    controller.resume();
    await vi.advanceTimersByTimeAsync(400);
    expect(progressTicks.length).toBe(countAfterUnsub);
    expect(stateChanges.length).toBe(stateChangesAfterStart + 2);

    controller.dispose();
  });
});
