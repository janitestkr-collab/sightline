import { describe, it, expect } from "vitest";
import { computeAttentionSplitMetrics } from "../attention-metrics";
import {
  ADJACENT_HALO_GAP,
  FOCUS_HALO_HEIGHT_RATIO,
  FOCUS_HALO_WIDTH_RATIO,
  computeRectOverlapArea,
  solveSafeQuadrant,
} from "../safe-quadrant";

describe("safe-quadrant auto-anchoring & sightline tether solver", () => {
  it("places avatar tightly adjacent to the active pin halo in Right Safe Quadrant for left pins and Left Safe Quadrant for right pins", () => {
    const leftPin = solveSafeQuadrant({
      pin: { x: 0.24, y: 0.42 },
      stageWidthPx: 1440,
      stageHeightPx: 620,
    });
    expect(leftPin.side).toBe("right");
    const leftGap = leftPin.avatarRect.x - (leftPin.focusHaloRect.x + leftPin.focusHaloRect.width);
    expect(leftGap).toBeGreaterThanOrEqual(0.03);
    expect(leftGap).toBeLessThanOrEqual(0.05);
    expect(leftPin.haloOverlapArea).toBe(0);
    expect(leftPin.tether.strokeWidthPx).toBe(1);
    expect(leftPin.tether.end.x).toBeCloseTo(leftPin.avatarRect.x, 5);

    const rightPin = solveSafeQuadrant({
      pin: { x: 0.78, y: 0.55 },
      stageWidthPx: 1440,
      stageHeightPx: 620,
    });
    expect(rightPin.side).toBe("left");
    const rightGap = rightPin.focusHaloRect.x - (rightPin.avatarRect.x + rightPin.avatarRect.width);
    expect(rightGap).toBeGreaterThanOrEqual(0.03);
    expect(rightGap).toBeLessThanOrEqual(0.05);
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

  it("cuts measured eye-travel vs bottom-right Legacy PiP by >= 35-60% across left/upper exhibit pins without overlapping large spotlight circles", () => {
    const stageW = 1200;
    const stageH = 675;
    const testPins = [
      { label: "NOAA Pin 1 Charge Separation", x: 0.31, y: 0.23, radius: 0.14 },
      { label: "NOAA Pin 2 Stepped Leader", x: 0.34, y: 0.61, radius: 0.12 },
      { label: "JWST Pin 1 Primary Mirror", x: 0.32, y: 0.36, radius: 0.14 },
      { label: "JWST Pin 2 Secondary Mirror", x: 0.11, y: 0.44, radius: 0.11 },
      { label: "DNA Pin 1 Helicase", x: 0.27, y: 0.46, radius: 0.13 },
    ];

    expect(ADJACENT_HALO_GAP).toBeGreaterThanOrEqual(0.03);
    expect(ADJACENT_HALO_GAP).toBeLessThanOrEqual(0.05);

    for (const p of testPins) {
      const solved = solveSafeQuadrant({
        pin: { x: p.x, y: p.y },
        pinRadius: p.radius,
        stageWidthPx: stageW,
        stageHeightPx: stageH,
        avatarBaseWidthRatio: 0.31,
      });

      expect(solved.haloOverlapArea, p.label).toBe(0);
      expect(solved.avatarRect.x, p.label).toBeGreaterThanOrEqual(0.01);
      expect(solved.avatarRect.x + solved.avatarRect.width, p.label).toBeLessThanOrEqual(0.99);

      const metrics = computeAttentionSplitMetrics({
        stageRect: { x: 0, y: 0, width: stageW, height: stageH },
        pinCenterPx: { x: p.x * stageW, y: p.y * stageH },
        spatialAvatarRectPx: {
          x: solved.avatarRect.x * stageW,
          y: solved.avatarRect.y * stageH,
          width: solved.avatarRect.width * stageW,
          height: solved.avatarRect.height * stageH,
        },
      });

      expect(metrics.reductionPercent, `${p.label} reduction`).toBeGreaterThanOrEqual(35);
      expect(metrics.savedPixelsPx, `${p.label} saved px`).toBeGreaterThan(220);
    }

    // Large custom spotlight radius on a square stage must never be overlapped by avatar
    const largeSpot = solveSafeQuadrant({
      pin: { x: 0.25, y: 0.4 },
      pinRadius: 0.22,
      stageWidthPx: 800,
      stageHeightPx: 800,
    });
    expect(largeSpot.haloOverlapArea).toBe(0);
    expect(largeSpot.avatarRect.x).toBeGreaterThanOrEqual(0.25 + 0.22);
  });
});
