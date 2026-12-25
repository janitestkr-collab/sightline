import { describe, expect, it } from "vitest";
import { diffWords, reconstructAfter, reconstructBefore } from "../src/word-diff.js";

describe("Deterministic LCS word-diff engine (glance live vs gaze batch)", () => {
  it("reports zero changes for identical transcripts", () => {
    const res = diffWords(
      "Stay indoors for thirty minutes after thunder.",
      "Stay indoors for thirty minutes after thunder.",
    );
    expect(res.changed).toBe(false);
    expect(res.addedCount).toBe(0);
    expect(res.removedCount).toBe(0);
    expect(res.unchangedCount).toBe(7);
    expect(res.similarity).toBe(1);
    expect(reconstructBefore(res.ops)).toBe("Stay indoors for thirty minutes after thunder.");
    expect(reconstructAfter(res.ops)).toBe("Stay indoors for thirty minutes after thunder.");
  });

  it("handles empty inputs cleanly", () => {
    const bothEmpty = diffWords("   ", "");
    expect(bothEmpty.ops).toEqual([]);
    expect(bothEmpty.changed).toBe(false);
    expect(bothEmpty.similarity).toBe(1);

    const onlyAdded = diffWords("", "Charge separation builds inside clouds.");
    expect(onlyAdded.changed).toBe(true);
    expect(onlyAdded.addedCount).toBe(5);
    expect(onlyAdded.removedCount).toBe(0);
    expect(reconstructAfter(onlyAdded.ops)).toBe("Charge separation builds inside clouds.");

    const onlyRemoved = diffWords("Draft caption text", "");
    expect(onlyRemoved.changed).toBe(true);
    expect(onlyRemoved.removedCount).toBe(3);
    expect(onlyRemoved.addedCount).toBe(0);
    expect(reconstructBefore(onlyRemoved.ops)).toBe("Draft caption text");
  });

  it("produces minimal deterministic word diff with exact round-trip reconstruction", () => {
    const draft = "Lighting safety rule wait 30 minute after sound thunder";
    const refined = "Lightning safety rule: wait 30 minutes after you hear thunder.";
    const res = diffWords(draft, refined);

    expect(res.changed).toBe(true);
    expect(reconstructBefore(res.ops)).toBe(draft);
    expect(reconstructAfter(res.ops)).toBe(refined);

    // Unchanged anchors must be preserved
    const equalValues = res.ops.filter((op) => op.type === "equal").map((op) => op.value);
    expect(equalValues).toEqual(["safety", "wait", "30", "after"]);
    expect(res.similarity).toBeGreaterThan(0.3);
    expect(res.similarity).toBeLessThan(0.9);
  });

  it("handles insertions, deletions, and substitutions deterministically", () => {
    const before = "The Oval Office next to Roosevelt Room";
    const after = "The Oval Office is right next to the Cabinet and Roosevelt Room";
    const first = diffWords(before, after);
    const second = diffWords(before, after);

    expect(first).toEqual(second);
    expect(reconstructBefore(first.ops)).toBe(before);
    expect(reconstructAfter(first.ops)).toBe(after);
    expect(first.removedCount).toBe(0);
    expect(first.addedCount).toBe(5);
    expect(first.unchangedCount).toBe(7);
  });
});
