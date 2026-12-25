import { describe, expect, it } from "vitest";
import {
  computeAttentionSplitMetrics,
  computeLegacyPipRect,
  computeVisualAngleDeg,
} from "../attention-metrics";

describe("attention-metrics: real DOM pixel & visual-angle comparator", () => {
  it("computes the standard 22%x28% bottom-right Legacy PiP rectangle accurately", () => {
    const localPip = computeLegacyPipRect({ x: 0, y: 0, width: 1200, height: 675 });
    expect(localPip).toEqual({
      x: 900,
      y: 452.25,
      width: 264,
      height: 189,
    });

    const offsetPip = computeLegacyPipRect({ x: 40, y: 80, width: 1000, height: 500 });
    expect(offsetPip).toEqual({
      x: 790,
      y: 415,
      width: 220,
      height: 140,
    });
  });

  it("computes exact Euclidean DOM pixel distances, positive reduction, and visual angle for left-side pins", () => {
    const stageRect = { x: 0, y: 0, width: 1200, height: 675 };
    const pinCenterPx = { x: 260, y: 210 };
    const spatialAvatarRectPx = { x: 420, y: 120, width: 260, height: 320 };

    const metrics = computeAttentionSplitMetrics({
      stageRect,
      pinCenterPx,
      spatialAvatarRectPx,
    });

    // Signing focal target = (rect.x + width*0.5, rect.y + height*0.42)
    expect(metrics.spatialTargetPx).toEqual({ x: 550, y: 120 + 320 * 0.42 });
    expect(metrics.legacyTargetPx).toEqual({
      x: 900 + 264 * 0.5,
      y: 452.25 + 189 * 0.42,
    });

    const expectedSpatial = Math.round(
      Math.hypot(pinCenterPx.x - metrics.spatialTargetPx.x, pinCenterPx.y - metrics.spatialTargetPx.y),
    );
    const expectedLegacy = Math.round(
      Math.hypot(pinCenterPx.x - metrics.legacyTargetPx.x, pinCenterPx.y - metrics.legacyTargetPx.y),
    );

    expect(metrics.spatialDistancePx).toBe(expectedSpatial);
    expect(metrics.legacyPipDistancePx).toBe(expectedLegacy);
    expect(metrics.savedPixelsPx).toBe(expectedLegacy - expectedSpatial);
    expect(metrics.savedPixelsPx).toBeGreaterThan(400);
    expect(metrics.reductionPercent).toBeGreaterThan(50);
    expect(metrics.reductionPercent).toBeLessThanOrEqual(99);

    // Visual angle at 96 CSS px/in, 24 in viewing distance
    expect(metrics.spatialVisualAngleDeg).toBe(computeVisualAngleDeg(expectedSpatial));
    expect(metrics.legacyVisualAngleDeg).toBe(computeVisualAngleDeg(expectedLegacy));
    expect(metrics.legacyVisualAngleDeg).toBeGreaterThan(metrics.spatialVisualAngleDeg);
  });

  it("reports honest signed deltas (including 0 or negative reduction) when pin sits inside or near the bottom-right Legacy PiP corner", () => {
    const stageRect = { x: 0, y: 0, width: 1000, height: 600 };
    const legacyPip = computeLegacyPipRect(stageRect);
    const exactLegacyCenter = {
      x: legacyPip.x + legacyPip.width * 0.5,
      y: legacyPip.y + legacyPip.height * 0.42,
    };

    const atCenter = computeAttentionSplitMetrics({
      stageRect,
      pinCenterPx: exactLegacyCenter,
      spatialAvatarRectPx: { x: 100, y: 150, width: 240, height: 280 },
    });

    // When legacy distance is 0, reductionPercent MUST be honest 0 (never NaN/Infinity)
    expect(atCenter.legacyPipDistancePx).toBe(0);
    expect(atCenter.reductionPercent).toBe(0);
    expect(atCenter.savedPixelsPx).toBeLessThan(0);

    // Slightly offset from corner PiP -> honest negative signed delta clamped >= -99
    const nearCorner = computeAttentionSplitMetrics({
      stageRect,
      pinCenterPx: { x: exactLegacyCenter.x - 15, y: exactLegacyCenter.y - 10 },
      spatialAvatarRectPx: { x: 100, y: 150, width: 240, height: 280 },
    });
    expect(nearCorner.savedPixelsPx).toBeLessThan(0);
    expect(nearCorner.reductionPercent).toBeGreaterThanOrEqual(-99);
    expect(nearCorner.reductionPercent).toBeLessThan(0);
  });
});
