import {
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  type ByokKeyProvider,
  type FileUploadResponse,
  type SpatialPinAnnotation,
  type TranslationCreateRequest,
  type TranslationJobResponse,
  type WordDiffOp,
  type WordDiffResult,
} from "./types";

export const MAX_DEMO_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_DEMO_DURATION_SEC = 60;
export const DEFAULT_INITIAL_POLL_DELAY_MS = 800;
export const DEFAULT_MAX_POLL_DELAY_MS = 4000;

export type GazeFetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface GazeRefinerOptions {
  readonly apiBaseUrl?: string;
  readonly fetchFn?: GazeFetchLike;
  readonly byokKeyProvider?: ByokKeyProvider;
  readonly initialPollDelayMs?: number;
  readonly maxPollDelayMs?: number;
  readonly maxPollAttempts?: number;
  readonly sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface GazeRefineRequest {
  readonly mediaBlob: Blob;
  readonly filename?: string;
  readonly glanceDraft: string;
  readonly glossaryHint?: string;
  readonly responseFormat?: "json" | "vtt";
  readonly idempotencyKey?: string;
  readonly onStatusChange?: (status: TranslationJobResponse["status"] | "uploading") => void;
}

export interface GazeRefineResult {
  readonly file: FileUploadResponse;
  readonly job: TranslationJobResponse;
  readonly diff: WordDiffResult;
}

export interface GazeCancelResult {
  readonly translationId: string;
  readonly canceled: boolean;
  readonly alreadyFinished: boolean;
}

export class GazeRefinerError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "GazeRefinerError";
    this.status = status;
    this.code = code;
  }
}

function tokenizeWords(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/);
}

/**
 * Deterministic Eugene W. Myers O((N+M)D) word-level shortest edit script diff
 * for comparing live iris.5.glance drafts against batch iris.5.gaze refinements.
 */
export function computeWordDiff(before: string, after: string): WordDiffResult {
  const a = tokenizeWords(before);
  const b = tokenizeWords(after);
  const n = a.length;
  const m = b.length;

  if (n === 0 && m === 0) {
    return {
      ops: [],
      deletedCount: 0,
      insertedCount: 0,
      unchangedCount: 0,
      changed: false,
    };
  }
  if (n === 0) {
    const ops: WordDiffOp[] = b.map((value) => ({ kind: "insert", value }));
    return {
      ops,
      deletedCount: 0,
      insertedCount: m,
      unchangedCount: 0,
      changed: true,
    };
  }
  if (m === 0) {
    const ops: WordDiffOp[] = a.map((value) => ({ kind: "delete", value }));
    return {
      ops,
      deletedCount: n,
      insertedCount: 0,
      unchangedCount: 0,
      changed: true,
    };
  }

  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  const trace: Int32Array[] = [];

  let foundD = max;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(new Int32Array(v));
    for (let k = -d; k <= d; k += 2) {
      const kIdx = offset + k;
      let x: number;
      if (k === -d || (k !== d && (v[kIdx - 1] ?? 0) < (v[kIdx + 1] ?? 0))) {
        x = v[kIdx + 1] ?? 0;
      } else {
        x = (v[kIdx - 1] ?? 0) + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[kIdx] = x;
      if (x >= n && y >= m) {
        foundD = d;
        break outer;
      }
    }
  }

  const reversedOps: WordDiffOp[] = [];
  let x = n;
  let y = m;

  for (let d = foundD; d > 0; d--) {
    const prevV = trace[d];
    if (!prevV) break;
    const k = x - y;
    const kIdx = offset + k;
    let prevK: number;
    if (k === -d || (k !== d && (prevV[kIdx - 1] ?? 0) < (prevV[kIdx + 1] ?? 0))) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = prevV[offset + prevK] ?? 0;
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      reversedOps.push({ kind: "equal", value: a[x] ?? "" });
    }

    if (x === prevX) {
      y -= 1;
      reversedOps.push({ kind: "insert", value: b[y] ?? "" });
    } else {
      x -= 1;
      reversedOps.push({ kind: "delete", value: a[x] ?? "" });
    }
  }

  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    reversedOps.push({ kind: "equal", value: a[x] ?? "" });
  }
  while (x > 0) {
    x -= 1;
    reversedOps.push({ kind: "delete", value: a[x] ?? "" });
  }
  while (y > 0) {
    y -= 1;
    reversedOps.push({ kind: "insert", value: b[y] ?? "" });
  }

  reversedOps.reverse();

  let deletedCount = 0;
  let insertedCount = 0;
  let unchangedCount = 0;
  for (const op of reversedOps) {
    if (op.kind === "delete") deletedCount += 1;
    else if (op.kind === "insert") insertedCount += 1;
    else unchangedCount += 1;
  }

  return {
    ops: reversedOps,
    deletedCount,
    insertedCount,
    unchangedCount,
    changed: deletedCount > 0 || insertedCount > 0,
  };
}

export function acceptGazeRefinement(
  glanceDraft: string,
  gazeRefined: string,
  annotationId: string = "ann_local"
): SpatialPinAnnotation {
  return {
    id: annotationId,
    glanceDraft,
    gazeRefined,
    acceptedText: gazeRefined,
    status: "accepted",
  };
}

export function revertGazeRefinement(
  annotation: SpatialPinAnnotation
): SpatialPinAnnotation {
  return {
    ...annotation,
    acceptedText: annotation.glanceDraft,
    status: "reverted",
  };
}

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `gaze_${crypto.randomUUID()}`;
  }
  return `gaze_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildOptionalByokHeaders(provider?: ByokKeyProvider): Record<string, string> {
  const key = provider?.()?.trim();
  if (key && BYOK_KEY_REGEX.test(key)) {
    return { [BYOK_HEADER_NAME]: key };
  }
  return {};
}

function defaultAbortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new GazeRefinerError("Gaze refinement canceled.", 499, "canceled"));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new GazeRefinerError("Gaze refinement canceled.", 499, "canceled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class GazeRefiner {
  private readonly apiBaseUrl: string;
  private readonly fetchFn: GazeFetchLike;
  private readonly byokKeyProvider?: ByokKeyProvider;
  private readonly initialPollDelayMs: number;
  private readonly maxPollDelayMs: number;
  private readonly maxPollAttempts: number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;

  private activeController: AbortController | null = null;
  private activeTranslationId: string | null = null;

  constructor(options: GazeRefinerOptions = {}) {
    this.apiBaseUrl = (options.apiBaseUrl ?? "").replace(/\/$/, "");
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.byokKeyProvider = options.byokKeyProvider;
    this.initialPollDelayMs = options.initialPollDelayMs ?? DEFAULT_INITIAL_POLL_DELAY_MS;
    this.maxPollDelayMs = options.maxPollDelayMs ?? DEFAULT_MAX_POLL_DELAY_MS;
    this.maxPollAttempts = options.maxPollAttempts ?? 60;
    this.sleepFn = options.sleepFn ?? defaultAbortableSleep;
  }

  public getActiveTranslationId(): string | null {
    return this.activeTranslationId;
  }

  public async refine(request: GazeRefineRequest): Promise<GazeRefineResult> {
    this.activeController?.abort();
    const controller = new AbortController();
    this.activeController = controller;
    this.activeTranslationId = null;

    const byokHeaders = buildOptionalByokHeaders(this.byokKeyProvider);
    const isByok = Boolean(byokHeaders[BYOK_HEADER_NAME]);

    if (!isByok && request.mediaBlob.size > MAX_DEMO_UPLOAD_BYTES) {
      throw new GazeRefinerError(
        `Clip size exceeds demo cap (${MAX_DEMO_UPLOAD_BYTES} bytes).`,
        413,
        "payload_too_large"
      );
    }

    request.onStatusChange?.("uploading");

    // Strict purpose-before-file multipart ordering invariant
    const form = new FormData();
    form.append("purpose", "input");
    form.append("file", request.mediaBlob, request.filename ?? "signing-clip.webm");

    const fileRes = await this.fetchFn(`${this.apiBaseUrl}/api/files`, {
      method: "POST",
      headers: byokHeaders,
      body: form,
      signal: controller.signal,
    });

    if (!fileRes.ok) {
      throw await this.parseApiError(fileRes, "File upload failed.");
    }

    const uploadedFile = (await fileRes.json()) as FileUploadResponse;
    const verifiedDuration =
      typeof uploadedFile.durationSec === "number" &&
      Number.isFinite(uploadedFile.durationSec) &&
      uploadedFile.durationSec > 0
        ? uploadedFile.durationSec
        : null;

    if (!isByok) {
      if (verifiedDuration === null) {
        throw new GazeRefinerError(
          "Demo-key clip duration could not be verified; upload a valid clip under 60s or provide a BYOK key.",
          413,
          "demo_duration_unverified"
        );
      }
      if (verifiedDuration > MAX_DEMO_DURATION_SEC) {
        throw new GazeRefinerError(
          `Demo-key clip duration (${verifiedDuration.toFixed(1)}s) exceeds 60s limit.`,
          413,
          "demo_duration_exceeded"
        );
      }
    }

    const createPayload: TranslationCreateRequest = {
      fileId: uploadedFile.fileId,
      hint: request.glossaryHint?.slice(0, 450),
      responseFormat: request.responseFormat ?? "json",
      idempotencyKey: request.idempotencyKey ?? createIdempotencyKey(),
      ...(verifiedDuration !== null ? { durationSec: verifiedDuration } : {}),
    };

    const createRes = await this.fetchFn(`${this.apiBaseUrl}/api/translations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...byokHeaders,
      },
      body: JSON.stringify(createPayload),
      signal: controller.signal,
    });

    if (!createRes.ok) {
      throw await this.parseApiError(createRes, "Unable to start iris.5.gaze refinement.");
    }

    let job = (await createRes.json()) as TranslationJobResponse;
    this.activeTranslationId = job.id;
    request.onStatusChange?.(job.status);

    let delay = this.initialPollDelayMs;
    let attempts = 0;

    while (job.status === "queued" || job.status === "in_progress") {
      attempts += 1;
      if (attempts > this.maxPollAttempts) {
        throw new GazeRefinerError("Timed out polling iris.5.gaze job.", 504, "poll_timeout");
      }

      await this.sleepFn(delay, controller.signal);
      delay = Math.min(this.maxPollDelayMs, Math.round(delay * 1.5));

      const pollRes = await this.fetchFn(
        `${this.apiBaseUrl}/api/translations/${encodeURIComponent(job.id)}`,
        {
          method: "GET",
          headers: byokHeaders,
          signal: controller.signal,
        }
      );

      if (!pollRes.ok) {
        throw await this.parseApiError(pollRes, "Failed to poll iris.5.gaze refinement status.");
      }

      job = (await pollRes.json()) as TranslationJobResponse;
      request.onStatusChange?.(job.status);
    }

    this.activeTranslationId = null;

    if (job.status === "failed") {
      throw new GazeRefinerError(
        job.error?.message ?? "iris.5.gaze refinement failed.",
        500,
        job.error?.code ?? "processing_failed"
      );
    }
    if (job.status === "canceled") {
      throw new GazeRefinerError("iris.5.gaze refinement was canceled.", 499, "canceled");
    }

    const diff = computeWordDiff(request.glanceDraft, job.text ?? "");
    return { file: uploadedFile, job, diff };
  }

  public async cancel(translationId?: string): Promise<GazeCancelResult> {
    const targetId = translationId ?? this.activeTranslationId;
    this.activeController?.abort();
    this.activeController = null;

    if (!targetId) {
      return { translationId: "", canceled: false, alreadyFinished: true };
    }

    this.activeTranslationId = null;
    const byokHeaders = buildOptionalByokHeaders(this.byokKeyProvider);
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/api/translations/${encodeURIComponent(targetId)}/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...byokHeaders,
        },
        body: "{}",
      }
    );

    if (res.status === 409) {
      return { translationId: targetId, canceled: false, alreadyFinished: true };
    }
    if (!res.ok) {
      throw await this.parseApiError(res, "Unable to cancel translation job.");
    }
    return { translationId: targetId, canceled: true, alreadyFinished: false };
  }

  private async parseApiError(res: Response, fallbackMessage: string): Promise<GazeRefinerError> {
    let code = `http_${res.status}`;
    let message = fallbackMessage;
    try {
      const parsed = (await res.json()) as {
        code?: string;
        message?: string;
        error?: { code?: string; message?: string };
      };
      code = parsed.error?.code ?? parsed.code ?? code;
      message = parsed.error?.message ?? parsed.message ?? message;
    } catch {
      // Non-JSON error response
    }
    return new GazeRefinerError(message, res.status, code);
  }
}

export interface LocalClipRecorderHandle {
  stop(): Promise<Blob>;
  cancel(): void;
}

/**
 * In-memory MediaRecorder capture (never persisted to browser storage) for pairing live
 * WebRTC iris.5.glance sessions with optional post-utterance iris.5.gaze refinement.
 */
export function createLocalClipRecorder(
  stream: MediaStream,
  options: { readonly maxDurationSec?: number; readonly mimeType?: string } = {}
): LocalClipRecorderHandle {
  if (typeof MediaRecorder === "undefined") {
    throw new GazeRefinerError("MediaRecorder is unavailable in this browser.", 501, "unsupported");
  }

  const preferredTypes = [
    options.mimeType,
    "video/mp4;codecs=avc1",
    "video/webm;codecs=vp8",
    "video/webm",
  ].filter((t): t is string => Boolean(t));

  const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = chosenType
    ? new MediaRecorder(stream, { mimeType: chosenType })
    : new MediaRecorder(stream);

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const maxMs = Math.max(1, options.maxDurationSec ?? MAX_DEMO_DURATION_SEC) * 1000;
  const ceilingTimer = setTimeout(() => {
    if (recorder.state === "recording") {
      recorder.stop();
    }
  }, maxMs);

  recorder.start(250);

  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        clearTimeout(ceilingTimer);
        if (recorder.state === "inactive") {
          resolve(new Blob(chunks, { type: chosenType ?? "video/webm" }));
          return;
        }
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: chosenType ?? "video/webm" }));
        };
        recorder.stop();
      }),
    cancel: () => {
      clearTimeout(ceilingTimer);
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
      chunks.length = 0;
    },
  };
}
