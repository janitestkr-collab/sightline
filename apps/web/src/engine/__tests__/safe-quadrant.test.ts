import { describe, it, expect } from "vitest";
import {
  FOCUS_HALO_HEIGHT_RATIO,
  FOCUS_HALO_WIDTH_RATIO,
  computeRectOverlapArea,
  solveSafeQuadrant,
} from "../safe-quadrant";

describe("safe-quadrant auto-anchoring & sightline tether solver", () => {
  it("places avatar in Right Safe Quadrant when pin is in left half and Left Safe Quadrant when pin is in right half", () => {
    const leftPin = solveSafeQuadrant({
      pin: { x: 0.24, y: 0.42 },
      stageWidthPx: 1440,
      stageHeightPx: 620,
    });
    expect(leftPin.side).toBe("right");
    expect(leftPin.avatarRect.x).toBeGreaterThanOrEqual(0.60);
    expect(leftPin.haloOverlapArea).toBe(0);
    expect(leftPin.tether.strokeWidthPx).toBe(1);
    expect(leftPin.tether.end.x).toBeCloseTo(leftPin.avatarRect.x, 5);

    const rightPin = solveSafeQuadrant({
      pin: { x: 0.78, y: 0.55 },
      stageWidthPx: 1440,
      stageHeightPx: 620,
    });
    expect(rightPin.side).toBe("left");
    expect(rightPin.avatarRect.x).toBeCloseTo(0.03, 5);
    expect(rightPin.haloOverlapArea).toBe(0);
    expect(rightPin.tether.end.x).toBeCloseTo(
      rightPin.avatarRect.x + rightPin.avatarRect.width,
      5
    );
  });

  it("guarantees zero overlap with the 18%x14% focus halo even for central pins (px ~ 0.50) and scaled avatars", () => {
    const centerLeft = solveSafeQuadrant({
      pin: { x: 0.49, y: 0.50 },
      stageWidthPx: 1440,
      stageHeightPx: 640,
      avatarScale: 1.15,
    });

    expect(centerLeft.focusHaloRect.width).toBeCloseTo(FOCUS_HALO_WIDTH_RATIO, 5);
    expect(centerLeft.focusHaloRect.height).toBeCloseTo(FOCUS_HALO_HEIGHT_RATIO, 5);
    expect(computeRectOverlapArea(centerLeft.avatarRect, centerLeft.focusHaloRect)).toBe(0);
    expect(centerLeft.haloOverlapArea).toBe(0);

    const centerRight = solveSafeQuadrant({
      pin: { x: 0.51, y: 0.50 },
      stageWidthPx: 1440,
      stageHeightPx: 640,
      avatarScale: 1.15,
    });
    expect(centerRight.haloOverlapArea).toBe(0);
    expect(centerRight.avatarRect.y).toBeGreaterThanOrEqual(0.06);
    expect(centerRight.avatarRect.y + centerRight.avatarRect.height).toBeLessThanOrEqual(0.941);
  });

  it("docks avatar below diagram on <=640px mobile viewports and honors manual drag anchor overrides", () => {
    const mobile = solveSafeQuadrant({
      pin: { x: 0.32, y: 0.40 },
      stageWidthPx: 390,
      stageHeightPx: 320,
    });
    expect(mobile.dockedBelowStage).toBe(true);
    expect(mobile.side).toBe("bottom");
    expect(mobile.haloOverlapArea).toBe(0);

    const manual = solveSafeQuadrant({
      pin: { x: 0.2, y: 0.3 },
      stageWidthPx: 1440,
      stageHeightPx: 620,
      manualAnchor: { x: 0.45, y: 0.12 },
    });
    expect(manual.manualOverride).toBe(true);
    expect(manual.avatarRect.x).toBeCloseTo(0.45, 5);
    expect(manual.avatarRect.y).toBeCloseTo(0.12, 5);
    expect(manual.tether.svgPath).toMatch(/^M /);
  });
});
