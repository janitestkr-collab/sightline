import { describe, it, expect, vi } from "vitest";
import {
  GazeRefiner,
  acceptGazeRefinement,
  computeWordDiff,
  revertGazeRefinement,
} from "../gaze-refiner";

describe("gaze-refiner Myers word-diff", () => {
  it("computes minimal word-level equal, delete, and insert operations", () => {
    const diff = computeWordDiff(
      "Lightning hits tall tree near ground",
      "Lightning strikes tall trees near open ground"
    );

    expect(diff.changed).toBe(true);
    expect(diff.ops.filter((op) => op.kind === "delete").map((op) => op.value)).toEqual([
      "hits",
      "tree",
    ]);
    expect(diff.ops.filter((op) => op.kind === "insert").map((op) => op.value)).toEqual([
      "strikes",
      "trees",
      "open",
    ]);
    expect(diff.unchangedCount).toBe(4);
  });

  it("reports unchanged when glance draft and gaze refinement match identically", () => {
    const diff = computeWordDiff("Stay indoors thirty minutes.", "Stay indoors thirty minutes.");
    expect(diff.changed).toBe(false);
    expect(diff.deletedCount).toBe(0);
    expect(diff.insertedCount).toBe(0);
    expect(diff.unchangedCount).toBe(4);
  });

  it("supports lossless 1-click Accept and Revert transitions", () => {
    const accepted = acceptGazeRefinement("Live draft text", "Refined gaze text");
    expect(accepted.status).toBe("accepted");
    expect(accepted.acceptedText).toBe("Refined gaze text");

    const reverted = revertGazeRefinement(accepted);
    expect(reverted.status).toBe("reverted");
    expect(reverted.acceptedText).toBe("Live draft text");
    expect(reverted.gazeRefined).toBe("Refined gaze text");
  });
});

describe("GazeRefiner upload, poll, diff, and cancelable iris.5.gaze flow", () => {
  it("uploads with purpose-before-file, forwards durationSec to /api/translations, polls until completed, and returns word diff", async () => {
    const seenFormOrder: string[] = [];
    let capturedCreatePayload: Record<string, unknown> | null = null;
    let pollCount = 0;

    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

      if (url === "/api/files" && init.method === "POST") {
        if (init.body instanceof FormData) {
          for (const key of init.body.keys()) {
            seenFormOrder.push(key);
          }
        }
        return new Response(
          JSON.stringify({
            fileId: "file_99",
            status: "ready",
            durationSec: 18.2,
            mimeType: "video/mp4",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "/api/translations" && init.method === "POST") {
        capturedCreatePayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ id: "slrtx_42", status: "queued", model: "iris.5.gaze" }),
          { status: 202, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "/api/translations/slrtx_42" && init.method === "GET") {
        pollCount += 1;
        if (pollCount === 1) {
          return new Response(
            JSON.stringify({ id: "slrtx_42", status: "in_progress", model: "iris.5.gaze" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            id: "slrtx_42",
            status: "completed",
            model: "iris.5.gaze",
            text: "Wait thirty minutes after lightning strikes before going outside.",
            confidence: 0.78,
            segments: [
              {
                id: "seg_gaze_1",
                start: 0.4,
                end: 4.2,
                text: "Wait thirty minutes after lightning strikes before going outside.",
              },
            ],
            usage: { inputSeconds: 18.2 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const refiner = new GazeRefiner({
      fetchFn,
      initialPollDelayMs: 1,
      maxPollDelayMs: 5,
    });

    const blob = new Blob([new Uint8Array([0, 1, 2, 3])], { type: "video/mp4" });
    const result = await refiner.refine({
      mediaBlob: blob,
      filename: "clip.mp4",
      glanceDraft: "Wait 30 min after lightning before outside.",
      glossaryHint: "NOAA, NWS, 30-30 Rule",
    });

    expect(seenFormOrder).toEqual(["purpose", "file"]);
    expect(capturedCreatePayload).toMatchObject({
      fileId: "file_99",
      durationSec: 18.2,
      responseFormat: "json",
    });
    expect(result.job.id).toBe("slrtx_42");
    expect(result.job.status).toBe("completed");
    expect(result.diff.changed).toBe(true);
    expect(pollCount).toBe(2);
  });

  it("rejects null or >60s durationSec in demo mode before calling /api/translations", async () => {
    let translationCalled = false;
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/api/files") {
        return new Response(
          JSON.stringify({
            fileId: "file_null_dur",
            status: "ready",
            durationSec: null,
            mimeType: "video/webm",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      translationCalled = true;
      return new Response("{}", { status: 202 });
    });

    const refiner = new GazeRefiner({ fetchFn });
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "video/webm" });
    await expect(
      refiner.refine({ mediaBlob: blob, glanceDraft: "Test draft" })
    ).rejects.toMatchObject({ status: 413, code: "demo_duration_unverified" });
    expect(translationCalled).toBe(false);
  });

  it("cancels in-flight jobs cleanly and tolerates 409 not_cancelable", async () => {
    const cancelCalls: string[] = [];
    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/cancel") && init.method === "POST") {
        cancelCalls.push(url);
        return new Response(
          JSON.stringify({ error: { code: "not_cancelable", message: "Already completed" } }),
          { status: 409, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ id: "slrtx_7", status: "canceled" }), { status: 200 });
    });

    const refiner = new GazeRefiner({ fetchFn });
    const res = await refiner.cancel("slrtx_7");
    expect(cancelCalls).toEqual(["/api/translations/slrtx_7/cancel"]);
    expect(res.alreadyFinished).toBe(true);
  });
});
