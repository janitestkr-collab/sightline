import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as v2Core from "../v2-core";

describe("v2-core: lean eager engine entrypoint", () => {
  it("exports all required core tour, attention, and deck-store APIs", () => {
    expect(typeof v2Core.createTourController).toBe("function");
    expect(typeof v2Core.computeTourStepDurationMs).toBe("function");
    expect(typeof v2Core.computeAttentionSplitMetrics).toBe("function");
    expect(typeof v2Core.computeLegacyPipRect).toBe("function");
    expect(typeof v2Core.computeVisualAngleDeg).toBe("function");
    expect(typeof v2Core.deckStore.init).toBe("function");
    expect(typeof v2Core.createDeckStore).toBe("function");
    expect(typeof v2Core.compactDeckForCloud).toBe("function");
    expect(typeof v2Core.publishCloudDeck).toBe("function");
    expect(typeof v2Core.fetchCloudDeck).toBe("function");
    expect(typeof v2Core.postPinThread).toBe("function");
    expect(typeof v2Core.serializeDeckFileV2).toBe("function");
    expect(typeof v2Core.parseAndValidateDeckFileV2).toBe("function");
    expect(typeof v2Core.exhibitToCloudDeckPayload).toBe("function");
    expect(typeof v2Core.cloudDeckPayloadToExhibit).toBe("function");
  });

  it("never imports heavy optional chunks (auto-pinner, bundle-exporter, study-engine, qr-svg)", () => {
    const src = readFileSync(resolve(import.meta.dirname, "../v2-core.ts"), "utf8");
    expect(src).not.toMatch(/from\s+["']\.\/auto-pinner["']/);
    expect(src).not.toMatch(/from\s+["']\.\/bundle-exporter["']/);
    expect(src).not.toMatch(/from\s+["']\.\/study-engine["']/);
    expect(src).not.toMatch(/from\s+["']\.\/qr-svg["']/);
  });
});
