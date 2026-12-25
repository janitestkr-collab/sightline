export type TourStatus = "idle" | "playing" | "paused" | "completed";
export type TourPauseReason = "user" | "hover_focus" | "guardrail" | null;

export interface TourStep {
  readonly pinId: string;
  readonly pinIndex: number;
  readonly title: string;
  readonly signingScript: string;
  readonly pageNumber: number;
}

export interface TourSnapshot {
  readonly status: TourStatus;
  readonly pauseReason: TourPauseReason;
  readonly currentIndex: number;
  readonly totalSteps: number;
  readonly currentStep: TourStep | null;
  readonly stepProgress: number; // 0..1 for transform: scaleX(...)
  readonly overallProgress: number; // 0..1
  readonly awaitingSlgDone: boolean;
}

export interface TourControllerHooks {
  readonly onActivateStep: (step: TourStep, index: number) => Promise<void> | void;
  readonly onStateChange: (snapshot: TourSnapshot) => void;
  readonly isLiveSlgActive: () => boolean;
  readonly dwellAfterSlgDoneMs?: number; // default 1100 ms
  readonly tickIntervalMs?: number; // default 80 ms
}

export type TourProgressListener = (
  stepProgress: number,
  overallProgress: number,
) => void;

export interface TourControllerHandle {
  getSnapshot(): TourSnapshot;
  subscribeProgress(cb: TourProgressListener): () => void;
  setSteps(steps: readonly TourStep[]): void;
  play(startIndex?: number): void;
  pause(reason?: "user" | "guardrail"): void;
  resume(): void;
  toggle(): void;
  next(): void;
  prev(): void;
  jumpTo(index: number): void;
  stop(): void;
  notifySlgRenderDone(status: "completed" | "canceled"): void;
  setHoverFocusPaused(paused: boolean): void;
  dispose(): void;
}

const DEFAULT_DWELL_MS = 1100;
const DEFAULT_TICK_MS = 80;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function computeTourStepDurationMs(script: string, isLive: boolean): number {
  const trimmed = script.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;
  if (isLive) {
    return clamp(wordCount * 520 + 2800, 4500, 14000);
  }
  return clamp(wordCount * 360 + 2200, 3800, 9500);
}

type TimerPhaseKind = "step" | "dwell";

export class TourController implements TourControllerHandle {
  private readonly hooks: TourControllerHooks;
  private readonly dwellMs: number;
  private readonly tickMs: number;

  private steps: TourStep[] = [];
  private status: TourStatus = "idle";
  private pauseReason: TourPauseReason = null;
  private currentIndex = 0;
  private stepProgress = 0;
  private overallProgress = 0;
  private awaitingSlgDone = false;

  private phaseKind: TimerPhaseKind = "step";
  private stepDurationMs = 4500;
  private elapsedInStepMs = 0;
  private remainingMs = 0;
  private timerStartedAtMs = 0;

  private advanceTimerId: ReturnType<typeof setTimeout> | null = null;
  private tickIntervalId: ReturnType<typeof setInterval> | null = null;
  private readonly progressListeners = new Set<TourProgressListener>();
  private runGeneration = 0;
  private disposed = false;

  constructor(hooks: TourControllerHooks) {
    this.hooks = hooks;
    this.dwellMs = Math.max(0, hooks.dwellAfterSlgDoneMs ?? DEFAULT_DWELL_MS);
    this.tickMs = Math.max(16, hooks.tickIntervalMs ?? DEFAULT_TICK_MS);
  }

  public getSnapshot(): TourSnapshot {
    const totalSteps = this.steps.length;
    const currentStep =
      totalSteps > 0 && this.currentIndex >= 0 && this.currentIndex < totalSteps
        ? (this.steps[this.currentIndex] ?? null)
        : null;
    return {
      status: this.status,
      pauseReason: this.pauseReason,
      currentIndex: totalSteps > 0 ? this.currentIndex : 0,
      totalSteps,
      currentStep,
      stepProgress: this.stepProgress,
      overallProgress: this.overallProgress,
      awaitingSlgDone: this.awaitingSlgDone,
    };
  }

  private clearTimers(): void {
    if (this.advanceTimerId !== null) {
      clearTimeout(this.advanceTimerId);
      this.advanceTimerId = null;
    }
    if (this.tickIntervalId !== null) {
      clearInterval(this.tickIntervalId);
      this.tickIntervalId = null;
    }
  }

  public subscribeProgress(cb: TourProgressListener): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.progressListeners.add(cb);
    return () => {
      this.progressListeners.delete(cb);
    };
  }

  private emitProgress(): void {
    if (this.disposed) return;
    for (const cb of this.progressListeners) {
      try {
        cb(this.stepProgress, this.overallProgress);
      } catch {
        // Isolate subscriber exceptions from the 80ms progress channel
      }
    }
  }

  private emit(): void {
    if (this.disposed) return;
    this.hooks.onStateChange(this.getSnapshot());
    this.emitProgress();
  }

  private updateProgressMetrics(stepFraction: number): void {
    const clampedStep = clamp(stepFraction, 0, 1);
    this.stepProgress = clampedStep;
    const total = this.steps.length;
    this.overallProgress =
      total > 0 ? clamp((this.currentIndex + clampedStep) / total, 0, 1) : 0;
  }

  private startActiveTimers(durationMs: number, kind: TimerPhaseKind): void {
    this.clearTimers();
    this.phaseKind = kind;
    this.remainingMs = Math.max(1, durationMs);
    this.timerStartedAtMs = Date.now();
    const gen = this.runGeneration;

    if (kind === "step") {
      this.tickIntervalId = setInterval(() => {
        if (this.disposed || this.status !== "playing" || gen !== this.runGeneration) {
          return;
        }
        const delta = Math.max(0, Date.now() - this.timerStartedAtMs);
        const totalElapsed = this.elapsedInStepMs + delta;
        this.updateProgressMetrics(totalElapsed / Math.max(1, this.stepDurationMs));
        this.emitProgress();
      }, this.tickMs);
    }

    this.advanceTimerId = setTimeout(() => {
      if (this.disposed || this.status !== "playing" || gen !== this.runGeneration) {
        return;
      }
      this.clearTimers();
      this.advanceToNextStep();
    }, this.remainingMs);
  }

  private advanceToNextStep(): void {
    if (this.disposed || this.steps.length === 0) return;
    const nextIndex = this.currentIndex + 1;
    if (nextIndex >= this.steps.length) {
      this.clearTimers();
      this.status = "completed";
      this.pauseReason = null;
      this.awaitingSlgDone = false;
      this.stepProgress = 1;
      this.overallProgress = 1;
      this.emit();
      return;
    }
    this.enterStep(nextIndex, true);
  }

  private enterStep(index: number, keepPlaying: boolean): void {
    if (this.disposed || this.steps.length === 0) return;
    this.clearTimers();
    this.runGeneration += 1;

    const safeIndex = clamp(Math.floor(index), 0, this.steps.length - 1);
    const step = this.steps[safeIndex];
    if (!step) return;

    this.currentIndex = safeIndex;
    this.elapsedInStepMs = 0;
    this.updateProgressMetrics(0);

    if (keepPlaying) {
      const live = Boolean(this.hooks.isLiveSlgActive());
      this.status = "playing";
      this.pauseReason = null;
      this.awaitingSlgDone = live;
      this.stepDurationMs = computeTourStepDurationMs(step.signingScript, live);
      this.startActiveTimers(this.stepDurationMs, "step");
    } else {
      this.awaitingSlgDone = false;
      this.stepDurationMs = computeTourStepDurationMs(
        step.signingScript,
        Boolean(this.hooks.isLiveSlgActive()),
      );
      this.remainingMs = this.stepDurationMs;
      this.phaseKind = "step";
    }

    this.emit();

    try {
      const maybePromise = this.hooks.onActivateStep(step, safeIndex);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === "function") {
        void (maybePromise as Promise<void>).catch(() => {});
      }
    } catch {
      // Keep tour FSM resilient if caller callback throws synchronously
    }
  }

  public setSteps(steps: readonly TourStep[]): void {
    if (this.disposed) return;
    this.steps = [...steps];
    if (this.steps.length === 0) {
      this.clearTimers();
      this.runGeneration += 1;
      this.status = "idle";
      this.pauseReason = null;
      this.currentIndex = 0;
      this.stepProgress = 0;
      this.overallProgress = 0;
      this.awaitingSlgDone = false;
      this.emit();
      return;
    }

    if (this.currentIndex >= this.steps.length) {
      this.currentIndex = this.steps.length - 1;
    }
    this.overallProgress = clamp(
      (this.currentIndex + this.stepProgress) / this.steps.length,
      0,
      1,
    );
    this.emit();
  }

  public play(startIndex?: number): void {
    if (this.disposed || this.steps.length === 0) return;
    if (startIndex !== undefined) {
      this.enterStep(startIndex, true);
      return;
    }
    if (this.status === "paused") {
      this.resume();
      return;
    }
    const target = this.status === "completed" ? 0 : this.currentIndex;
    this.enterStep(target, true);
  }

  public pause(reason: "user" | "guardrail" = "user"): void {
    if (this.disposed) return;
    if (this.status === "playing") {
      const elapsed = Math.max(0, Date.now() - this.timerStartedAtMs);
      this.remainingMs = Math.max(50, this.remainingMs - elapsed);
      if (this.phaseKind === "step") {
        this.elapsedInStepMs = Math.min(this.stepDurationMs, this.elapsedInStepMs + elapsed);
        this.updateProgressMetrics(this.elapsedInStepMs / Math.max(1, this.stepDurationMs));
      }
      this.clearTimers();
      this.status = "paused";
      this.pauseReason = reason;
      this.emit();
      return;
    }

    if (this.status === "paused" && this.pauseReason === "hover_focus") {
      this.pauseReason = reason;
      this.emit();
    }
  }

  public resume(): void {
    if (this.disposed || this.status !== "paused" || this.steps.length === 0) return;
    this.status = "playing";
    this.pauseReason = null;
    const nextDuration =
      this.remainingMs > 0
        ? this.remainingMs
        : this.phaseKind === "dwell"
          ? this.dwellMs
          : this.stepDurationMs;
    this.startActiveTimers(nextDuration, this.phaseKind);
    this.emit();
  }

  public toggle(): void {
    if (this.disposed) return;
    if (this.status === "playing") {
      this.pause("user");
    } else if (this.status === "paused") {
      this.resume();
    } else {
      this.play();
    }
  }

  public next(): void {
    if (this.disposed || this.steps.length === 0) return;
    if (this.currentIndex + 1 >= this.steps.length) {
      if (this.status === "playing") {
        this.advanceToNextStep();
      }
      return;
    }
    this.jumpTo(this.currentIndex + 1);
  }

  public prev(): void {
    if (this.disposed || this.steps.length === 0) return;
    this.jumpTo(Math.max(0, this.currentIndex - 1));
  }

  public jumpTo(index: number): void {
    if (this.disposed || this.steps.length === 0) return;
    const wasPlaying = this.status === "playing";
    if (this.status === "completed") {
      this.status = "paused";
      this.pauseReason = "user";
    }
    this.enterStep(index, wasPlaying);
  }

  public stop(): void {
    if (this.disposed) return;
    this.clearTimers();
    this.runGeneration += 1;
    this.status = "idle";
    this.pauseReason = null;
    this.currentIndex = 0;
    this.stepProgress = 0;
    this.overallProgress = 0;
    this.awaitingSlgDone = false;
    this.elapsedInStepMs = 0;
    this.remainingMs = 0;
    this.phaseKind = "step";
    this.emit();
  }

  public notifySlgRenderDone(status: "completed" | "canceled"): void {
    if (this.disposed || this.status !== "playing" || !this.awaitingSlgDone) {
      return;
    }

    // Respect user/protocol barge-in: canceled renders NEVER trigger early dwell or auto-advance
    if (status === "canceled") {
      return;
    }

    this.awaitingSlgDone = false;
    this.clearTimers();
    this.updateProgressMetrics(1);
    this.emit();

    if (this.dwellMs <= 0) {
      this.advanceToNextStep();
      return;
    }

    this.startActiveTimers(this.dwellMs, "dwell");
  }

  /**
   * Hallmark Gate 18: Pauses tour motion when user hovers or focuses controls,
   * and resumes ONLY if pauseReason === "hover_focus" (never overrides explicit user pause).
   */
  public setHoverFocusPaused(paused: boolean): void {
    if (this.disposed) return;
    if (paused) {
      if (this.status === "playing") {
        const elapsed = Math.max(0, Date.now() - this.timerStartedAtMs);
        this.remainingMs = Math.max(50, this.remainingMs - elapsed);
        if (this.phaseKind === "step") {
          this.elapsedInStepMs = Math.min(this.stepDurationMs, this.elapsedInStepMs + elapsed);
          this.updateProgressMetrics(this.elapsedInStepMs / Math.max(1, this.stepDurationMs));
        }
        this.clearTimers();
        this.status = "paused";
        this.pauseReason = "hover_focus";
        this.emit();
      }
      return;
    }

    if (this.status === "paused" && this.pauseReason === "hover_focus") {
      this.resume();
    }
  }

  public dispose(): void {
    this.clearTimers();
    this.progressListeners.clear();
    this.runGeneration += 1;
    this.disposed = true;
  }
}

export function createTourController(hooks: TourControllerHooks): TourControllerHandle {
  return new TourController(hooks);
}
