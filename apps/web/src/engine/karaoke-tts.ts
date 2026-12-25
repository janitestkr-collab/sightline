import {
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  type ByokKeyProvider,
  type KaraokeTimeline,
  type KaraokeWordCue,
  type SpeechRequest,
  type SpeechSegmentInput,
} from "./types";

export const MAX_SPEECH_INPUT_CHARS = 4096;
export const MAX_SPEECH_SEGMENTS = 500;
export const MAX_SPEECH_SEGMENTS_TOTAL_CHARS = 20_000;
export const SPEECH_503_BACKOFF_MS: readonly number[] = [600, 1500];

export type SpeechFetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface RequestSpeechOptions {
  readonly apiBaseUrl?: string;
  readonly fetchFn?: SpeechFetchLike;
  readonly byokKeyProvider?: ByokKeyProvider;
  readonly signal?: AbortSignal;
  readonly sleepFn?: (ms: number) => Promise<void>;
}

export interface SpeechMp3Result {
  readonly audioBytes: ArrayBuffer;
  readonly mimeType: "audio/mpeg";
  readonly estimatedCredits: number | null;
}

export class KaraokeTtsError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "KaraokeTtsError";
    this.status = status;
    this.code = code;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function buildOptionalByokHeaders(provider?: ByokKeyProvider): Record<string, string> {
  const key = provider?.()?.trim();
  if (key && BYOK_KEY_REGEX.test(key)) {
    return { [BYOK_HEADER_NAME]: key };
  }
  return {};
}

export function validateSpeechRequest(request: SpeechRequest): void {
  if ("input" in request) {
    const trimmed = request.input.trim();
    if (!trimmed) {
      throw new KaraokeTtsError("Speech input cannot be empty.", 400, "invalid_parameter");
    }
    if (request.input.length > MAX_SPEECH_INPUT_CHARS) {
      throw new KaraokeTtsError(
        `Speech input exceeds ${MAX_SPEECH_INPUT_CHARS} character limit.`,
        413,
        "payload_too_large"
      );
    }
    return;
  }

  if (request.segments.length === 0) {
    throw new KaraokeTtsError("Speech segments cannot be empty.", 400, "invalid_parameter");
  }
  if (request.segments.length > MAX_SPEECH_SEGMENTS) {
    throw new KaraokeTtsError(
      `Speech segments exceed ${MAX_SPEECH_SEGMENTS} segment limit.`,
      413,
      "payload_too_large"
    );
  }

  let totalChars = 0;
  let prevEnd = -Infinity;
  for (const seg of request.segments) {
    const text = seg.text.trim();
    if (!text) {
      throw new KaraokeTtsError("Speech segment text cannot be empty.", 400, "invalid_parameter");
    }
    if (seg.start < 0 || seg.end <= seg.start) {
      throw new KaraokeTtsError(
        "Speech segment requires 0 <= start < end.",
        400,
        "invalid_parameter"
      );
    }
    if (seg.start < prevEnd - 1e-6) {
      throw new KaraokeTtsError(
        "Speech segments must be time-ordered and non-overlapping.",
        400,
        "invalid_parameter"
      );
    }
    prevEnd = seg.end;
    totalChars += text.length;
  }

  if (totalChars > MAX_SPEECH_SEGMENTS_TOTAL_CHARS) {
    throw new KaraokeTtsError(
      `Speech segments exceed ${MAX_SPEECH_SEGMENTS_TOTAL_CHARS} total character limit.`,
      413,
      "payload_too_large"
    );
  }
}

export function buildKaraokeTimeline(
  segments: readonly SpeechSegmentInput[]
): KaraokeTimeline {
  const cues: KaraokeWordCue[] = [];
  let globalIndex = 0;
  let maxEnd = 0;

  for (let segIndex = 0; segIndex < segments.length; segIndex++) {
    const seg = segments[segIndex];
    if (!seg) continue;
    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    const start = Math.max(0, seg.start);
    const end = Math.max(start + 0.05, seg.end);
    const segDuration = end - start;

    const weights = words.map((w) => Math.max(2, w.replace(/[^A-Za-z0-9]/g, "").length));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0);

    let cursor = start;
    for (let i = 0; i < words.length; i++) {
      const word = words[i] ?? "";
      const weight = weights[i] ?? 2;
      const sliceDuration =
        i === words.length - 1 ? end - cursor : (segDuration * weight) / totalWeight;
      const cueEnd = Math.min(end, cursor + sliceDuration);

      cues.push({
        index: globalIndex,
        word,
        startSec: cursor,
        endSec: cueEnd,
        segmentIndex: segIndex,
      });
      globalIndex += 1;
      cursor = cueEnd;
    }

    if (end > maxEnd) {
      maxEnd = end;
    }
  }

  return {
    cues,
    durationSec: maxEnd,
  };
}

export function buildSingleUtteranceTimeline(
  text: string,
  durationSec: number
): KaraokeTimeline {
  const safeDuration = Math.max(0.2, durationSec);
  return buildKaraokeTimeline([{ text, start: 0, end: safeDuration }]);
}

export function getActiveWordIndex(
  timeline: KaraokeTimeline,
  currentTimeSec: number
): number {
  const cues = timeline.cues;
  if (cues.length === 0 || !Number.isFinite(currentTimeSec)) {
    return -1;
  }

  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (!cue) break;
    if (currentTimeSec < cue.startSec) {
      hi = mid - 1;
    } else if (currentTimeSec >= cue.endSec) {
      lo = mid + 1;
    } else {
      return cue.index;
    }
  }
  return -1;
}

export async function requestSpeechMp3(
  request: SpeechRequest,
  options: RequestSpeechOptions = {}
): Promise<SpeechMp3Result> {
  validateSpeechRequest(request);

  const apiBaseUrl = (options.apiBaseUrl ?? "").replace(/\/$/, "");
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const sleepFn = options.sleepFn ?? defaultSleep;
  const byokHeaders = buildOptionalByokHeaders(options.byokKeyProvider);

  const payload =
    "input" in request
      ? {
          input: request.input,
          voice: request.voice ?? "default-female",
          language: request.language ?? "en",
        }
      : {
          segments: request.segments,
          voice: request.voice ?? "default-female",
          language: request.language ?? "en",
        };

  let attempt = 0;
  while (attempt <= SPEECH_503_BACKOFF_MS.length) {
    const res = await fetchFn(`${apiBaseUrl}/api/speech`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...byokHeaders,
      },
      body: JSON.stringify(payload),
      signal: options.signal,
    });

    if (res.ok) {
      const audioBytes = await res.arrayBuffer();
      const rawCredits = res.headers.get("X-Estimated-Credits");
      const parsedCredits = rawCredits !== null ? Number.parseFloat(rawCredits) : NaN;
      return {
        audioBytes,
        mimeType: "audio/mpeg",
        estimatedCredits: Number.isFinite(parsedCredits) ? parsedCredits : null,
      };
    }

    if (res.status === 503 && attempt < SPEECH_503_BACKOFF_MS.length) {
      const delay = SPEECH_503_BACKOFF_MS[attempt] ?? 600;
      attempt += 1;
      await sleepFn(delay);
      continue;
    }

    let code = `http_${res.status}`;
    let message = `Speech request failed with HTTP ${res.status}.`;
    try {
      const errJson = (await res.json()) as {
        code?: string;
        message?: string;
        error?: { code?: string; message?: string };
      };
      code = errJson.error?.code ?? errJson.code ?? code;
      message = errJson.error?.message ?? errJson.message ?? message;
    } catch {
      // Non-JSON error response
    }
    throw new KaraokeTtsError(message, res.status, code);
  }

  throw new KaraokeTtsError("Speech generation overloaded after retries.", 503, "overloaded");
}

export interface KaraokePlayerCallbacks {
  readonly onActiveWordChange?: (wordIndex: number, cue: KaraokeWordCue | null) => void;
  readonly onPlaybackStateChange?: (playing: boolean) => void;
  readonly onEnded?: () => void;
}

export class KaraokeTtsPlayer {
  private readonly callbacks: KaraokePlayerCallbacks;
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private timeline: KaraokeTimeline = { cues: [], durationSec: 0 };
  private lastWordIndex = -1;
  private rafId: number | null = null;

  constructor(callbacks: KaraokePlayerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public loadAudio(
    audioBytes: ArrayBuffer,
    timelineOrText: KaraokeTimeline | string
  ): void {
    this.stop();
    if (typeof Audio === "undefined" || typeof URL === "undefined") {
      throw new KaraokeTtsError("HTMLAudioElement is unavailable in this environment.", 501, "unsupported");
    }

    const blob = new Blob([audioBytes], { type: "audio/mpeg" });
    this.objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(this.objectUrl);
    this.audio = audio;

    if (typeof timelineOrText === "string") {
      const estimatedDuration = Math.max(1, timelineOrText.trim().split(/\s+/).length * 0.42);
      this.timeline = buildSingleUtteranceTimeline(timelineOrText, estimatedDuration);
      audio.addEventListener("loadedmetadata", () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          this.timeline = buildSingleUtteranceTimeline(timelineOrText, audio.duration);
        }
      });
    } else {
      this.timeline = timelineOrText;
    }

    audio.addEventListener("ended", () => {
      this.stopTick();
      this.emitWord(-1);
      this.callbacks.onPlaybackStateChange?.(false);
      this.callbacks.onEnded?.();
    });
  }

  public async play(): Promise<void> {
    if (!this.audio) return;
    await this.audio.play();
    this.callbacks.onPlaybackStateChange?.(true);
    this.startTick();
  }

  public pause(): void {
    if (!this.audio) return;
    this.audio.pause();
    this.stopTick();
    this.callbacks.onPlaybackStateChange?.(false);
  }

  public stop(): void {
    this.stopTick();
    if (this.audio) {
      this.audio.pause();
      this.audio.src = "";
      this.audio = null;
    }
    if (this.objectUrl && typeof URL !== "undefined") {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.emitWord(-1);
    this.callbacks.onPlaybackStateChange?.(false);
  }

  public getTimeline(): KaraokeTimeline {
    return this.timeline;
  }

  private emitWord(wordIndex: number): void {
    if (wordIndex === this.lastWordIndex) return;
    this.lastWordIndex = wordIndex;
    const cue = wordIndex >= 0 ? (this.timeline.cues[wordIndex] ?? null) : null;
    this.callbacks.onActiveWordChange?.(wordIndex, cue);
  }

  private startTick(): void {
    this.stopTick();
    const tick = () => {
      if (!this.audio || this.audio.paused) return;
      const idx = getActiveWordIndex(this.timeline, this.audio.currentTime);
      this.emitWord(idx);
      if (typeof requestAnimationFrame === "function") {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    tick();
  }

  private stopTick(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  public dispose(): void {
    this.stop();
  }
}
