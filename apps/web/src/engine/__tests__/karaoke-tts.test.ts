import { describe, it, expect, vi } from "vitest";
import {
  MAX_SPEECH_INPUT_CHARS,
  MAX_SPEECH_SEGMENTS,
  buildKaraokeTimeline,
  buildSingleUtteranceTimeline,
  getActiveWordIndex,
  requestSpeechMp3,
} from "../karaoke-tts";

describe("karaoke-tts timeline & active word highlighter", () => {
  it("builds monotonic non-overlapping word cues across timed segments and resolves active word index", () => {
    const timeline = buildKaraokeTimeline([
      { text: "Charge separation builds", start: 0.5, end: 2.0 },
      { text: "Stepped leader descends", start: 3.0, end: 4.5 },
    ]);

    expect(timeline.cues).toHaveLength(6);
    expect(timeline.durationSec).toBe(4.5);

    for (let i = 1; i < timeline.cues.length; i++) {
      const prev = timeline.cues[i - 1]!;
      const curr = timeline.cues[i]!;
      expect(curr.startSec).toBeGreaterThanOrEqual(prev.endSec - 1e-6);
    }

    // Silence before start and between segments returns -1
    expect(getActiveWordIndex(timeline, 0.1)).toBe(-1);
    expect(getActiveWordIndex(timeline, 2.5)).toBe(-1);

    // During first word of first segment
    expect(getActiveWordIndex(timeline, 0.6)).toBe(0);
    // During first word of second segment
    expect(getActiveWordIndex(timeline, 3.1)).toBe(3);
  });

  it("builds single-utterance timeline evenly weighted by word length", () => {
    const tl = buildSingleUtteranceTimeline("Go inside immediately", 3.0);
    expect(tl.cues).toHaveLength(3);
    expect(tl.cues[0]?.startSec).toBeCloseTo(0, 5);
    expect(tl.cues[2]?.endSec).toBeCloseTo(3.0, 5);
    expect(tl.cues[2]!.endSec - tl.cues[2]!.startSec).toBeGreaterThan(
      tl.cues[0]!.endSec - tl.cues[0]!.startSec
    );
  });
});

describe("karaoke-tts /api/speech request validation & single-shot 503 handling", () => {
  it("returns MP3 bytes and estimated credits on 200 OK without duplicate client retries", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "X-Estimated-Credits": "0.024",
        },
      })
    );

    const result = await requestSpeechMp3(
      { input: "Stay indoors for thirty minutes.", voice: "default-female", language: "en" },
      { fetchFn }
    );

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result.mimeType).toBe("audio/mpeg");
    expect(result.audioBytes.byteLength).toBe(4);
    expect(result.estimatedCredits).toBeCloseTo(0.024, 5);
  });

  it("does NOT duplicate Worker 503 retries on the client (exact 1 attempt, zero 9x amplification)", async () => {
    let attempts = 0;
    const fetchFn = vi.fn(async () => {
      attempts += 1;
      return new Response(
        JSON.stringify({ error: { code: "overloaded", message: "Upstream TTS overloaded" } }),
        { status: 503 }
      );
    });

    await expect(
      requestSpeechMp3(
        { input: "Stay indoors for thirty minutes.", voice: "default-female", language: "en" },
        { fetchFn }
      )
    ).rejects.toMatchObject({ status: 503, code: "overloaded" });

    expect(attempts).toBe(1);
  });

  it("rejects inputs exceeding Sign-Speak 4096-char or 500-segment caps before network call", async () => {
    const fetchFn = vi.fn();

    await expect(
      requestSpeechMp3({ input: "a".repeat(MAX_SPEECH_INPUT_CHARS + 1) }, { fetchFn })
    ).rejects.toThrow(/4096/);

    const tooMany = Array.from({ length: MAX_SPEECH_SEGMENTS + 1 }, (_, i) => ({
      text: "hi",
      start: i,
      end: i + 0.5,
    }));
    await expect(requestSpeechMp3({ segments: tooMany }, { fetchFn })).rejects.toThrow(/500/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
