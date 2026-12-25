import { describe, expect, it } from "vitest";
import {
  MAX_AUTO_PIN_PDF_PAGES,
  MIN_PIN_SEPARATION_RASTER,
  MIN_PIN_SEPARATION_TEXT,
  clusterPdfPageTextItems,
  extractAutoPinsFromCanvas,
  extractAutoPinsFromPdfDocument,
  extractAutoPinsFromRaster,
  extractAutoPinsFromSvg,
  synthesizeAslReadyScript,
  type RasterImageDataLike,
} from "../auto-pinner";
import type { PdfDocumentLike, PdfTextItemLike, PdfViewportLike } from "../artifact-loader";

function makePdfViewport(width = 1000, height = 800): PdfViewportLike {
  return {
    width,
    height,
    convertToViewportPoint: (x: number, y: number) => [x, height - y] as const,
  };
}

function makeTextItem(
  str: string,
  x: number,
  topY: number,
  fontSize: number,
  width: number,
  pageHeight = 800,
): PdfTextItemLike {
  // PDF user-space baseline Y is from bottom of page
  const pdfY = pageHeight - topY;
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, pdfY],
    width,
    height: fontSize,
  };
}

describe("auto-pinner: zero-cost PDF, SVG, and Raster spatial extractor", () => {
  it("synthesizes clean ASL-ready active scripts without citation brackets, bullets, URLs, or excess length", () => {
    const script = synthesizeAslReadyScript(
      "Stepped Leader [1]",
      "• Negative charge [2, 3] descends in 50m bursts; see https://example.org/spec for details. Upward streamers meet the bolt quickly. A third very long trailing sentence adds unnecessary verbosity beyond the sign language generation discourse limit.",
      ["Stepped Leader", "NOAA"],
    );

    expect(script).not.toContain("[1]");
    expect(script).not.toContain("[2, 3]");
    expect(script).not.toContain("https://");
    expect(script).not.toContain("•");
    expect(script.length).toBeGreaterThan(20);
    expect(script.length).toBeLessThanOrEqual(190);
    expect(script).toMatch(/[.!?]$/);
  });

  it("clusters multi-page PDF text geometrically with heading separation, NMS >= 0.14, bottom-left clearance, and <=450-char asr.hint", async () => {
    const page1Items: PdfTextItemLike[] = [
      // Boilerplate header & footer page numbers (must be filtered)
      makeTextItem("1", 495, 16, 10, 12),
      makeTextItem("Page 1 of 2", 470, 785, 10, 60),

      // Cluster A (upper-left): Heading + 2 body lines
      makeTextItem("CHARGE", 110, 120, 22, 95),
      makeTextItem("SEPARATION", 212, 120, 22, 135),
      makeTextItem("Updrafts lift positive ice crystals into the upper anvil [1].", 110, 152, 12, 290),
      makeTextItem("Heavy graupel builds negative charge near the cloud base.", 110, 170, 12, 285),

      // Cluster B (upper-right): Heading + body
      makeTextItem("Stepped Leader Dynamics", 580, 130, 20, 220),
      makeTextItem("Ionized negative channels step downward in fifty-meter bursts.", 580, 160, 12, 290),

      // Cluster C (middle-right): Heading + body
      makeTextItem("Ground Current Radius", 590, 410, 20, 210),
      makeTextItem("Radial step voltage spreads outward through damp soil after impact.", 590, 440, 12, 300),

      // Cluster D (bottom-left floating pill zone x < 0.24 && y > 0.84): must clear pills!
      makeTextItem("NOAA Visual Shelter", 100, 700, 20, 180),
      makeTextItem("Move indoors and monitor NWS flashing strobe alerts.", 100, 728, 12, 260),

      // Cluster E (duplicate/overlapping near Cluster A, must be suppressed by NMS >= 0.14)
      makeTextItem("Anvil Charge Note", 140, 196, 14, 130),
    ];

    const page2Items: PdfTextItemLike[] = [
      makeTextItem("Page 2", 485, 785, 10, 40),
      makeTextItem("JWST Primary Mirror", 140, 150, 22, 210),
      makeTextItem("Eighteen hexagonal gold-coated beryllium segments collect infrared light.", 140, 182, 12, 330),

      makeTextItem("Tripod Secondary Mirror", 610, 190, 20, 220),
      makeTextItem("Carbon struts hold the convex secondary optic forward.", 610, 220, 12, 270),

      makeTextItem("Kapton Sunshield", 380, 560, 20, 190),
      makeTextItem("Five tensioned membranes block solar heat for cryogenic NIRCam.", 380, 590, 12, 320),
    ];

    const doc: PdfDocumentLike = {
      numPages: 2,
      getPage: async (pageNum: number) => ({
        getViewport: () => makePdfViewport(1000, 800),
        render: () => ({ promise: Promise.resolve() }),
        getTextContent: async () => ({
          items: pageNum === 1 ? page1Items : page2Items,
        }),
      }),
    };

    const result = await extractAutoPinsFromPdfDocument(doc, { title: "NOAA & JWST Study Guide" });
    expect(result.strategy).toBe("auto_pdf");
    expect(result.pagesScanned).toBe(2);

    const p1Pins = result.pins.filter((p) => p.pageNumber === 1);
    const p2Pins = result.pins.filter((p) => p.pageNumber === 2);
    expect(p1Pins.length).toBeGreaterThanOrEqual(3);
    expect(p2Pins.length).toBeGreaterThanOrEqual(3);

    // Every pin on the same page obeys NMS >= 0.14 and clears bottom-left floating pills
    for (const group of [p1Pins, p2Pins]) {
      for (let i = 0; i < group.length; i++) {
        const a = group[i]!;
        expect(a.origin).toBe("auto_pdf");
        expect(a.x).toBeGreaterThanOrEqual(0.08);
        expect(a.x).toBeLessThanOrEqual(0.92);
        expect(a.y).toBeGreaterThanOrEqual(0.10);
        expect(a.y).toBeLessThanOrEqual(0.90);
        expect(a.x < 0.24 && a.y > 0.84).toBe(false);
        expect(a.signingScript.length).toBeGreaterThan(10);
        expect(a.signingScript.length).toBeLessThanOrEqual(190);
        expect(a.title).not.toMatch(/^Page \d+/i);

        for (let j = i + 1; j < group.length; j++) {
          const b = group[j]!;
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          expect(dist).toBeGreaterThanOrEqual(MIN_PIN_SEPARATION_TEXT - 1e-6);
        }
      }
    }

    expect(result.glossaryHint.length).toBeLessThanOrEqual(450);
    expect(result.glossaryTerms).toContain("NOAA");
    expect(result.glossaryTerms).toContain("JWST");
  });

  it("caps PDF scanning at <= 12 pages and exposes pure clusterPdfPageTextItems", async () => {
    let maxRequestedPage = 0;
    const largeDoc: PdfDocumentLike = {
      numPages: 25,
      getPage: async (pageNum: number) => {
        maxRequestedPage = Math.max(maxRequestedPage, pageNum);
        return {
          getViewport: () => makePdfViewport(800, 600),
          render: () => ({ promise: Promise.resolve() }),
          getTextContent: async () => ({
            items: [
              makeTextItem(`Section ${pageNum} Title`, 120, 120, 20, 160, 600),
              makeTextItem("Spatial ASL visual annotation details for this page.", 120, 150, 12, 260, 600),
            ],
          }),
        };
      },
    };

    const result = await extractAutoPinsFromPdfDocument(largeDoc, { title: "Long Manual" });
    expect(result.pagesScanned).toBe(MAX_AUTO_PIN_PDF_PAGES);
    expect(maxRequestedPage).toBe(12);
    expect(result.pins.length).toBeLessThanOrEqual(24);

    // Pure single-page clustering helper works synchronously
    const single = clusterPdfPageTextItems(
      [
        makeTextItem("Helicase Enzyme", 200, 150, 22, 160, 600),
        makeTextItem("Unzips hydrogen bonds at the DNA replication fork.", 200, 180, 12, 260, 600),
      ],
      makePdfViewport(800, 600),
      { pageNumber: 3 },
    );
    expect(single.pins.length).toBe(1);
    expect(single.pins[0]?.pageNumber).toBe(3);
    expect(single.pins[0]?.title).toContain("Helicase");
  });

  it("extracts auto_svg pins from sanitized SVG with <g> transforms, clustered <text>, and XSS stripping", () => {
    const rawSvgWithXss = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" onload="evil()">
        <script>alert("xss")</script>
        <g transform="translate(260, 210)" id="primary-mirror" aria-label="Primary Gold Mirror">
          <title>Primary Gold Mirror</title>
          <desc>Eighteen hexagonal beryllium mirror segments collect faint infrared light.</desc>
          <circle cx="0" cy="0" r="80" fill="#eab308" />
          <text x="0" y="10">Primary Mirror</text>
          <text x="0" y="34">6.5m Beryllium</text>
        </g>
        <g transform="matrix(1, 0, 0, 1, 1180, 240)">
          <text x="0" y="0">Secondary Tripod</text>
          <text x="0" y="28">Convex Infrared Fold</text>
        </g>
        <g transform="translate(800, 640)">
          <text x="0" y="0">Kapton Sunshield</text>
          <text x="0" y="28">Five Thermal Membranes</text>
        </g>
        <g transform="translate(1300, 680)">
          <text x="0" y="0">NIRCam Cryo Module</text>
        </g>
      </svg>
    `;

    const result = extractAutoPinsFromSvg(rawSvgWithXss, "JWST Optics");
    expect(result.strategy).toBe("auto_svg");
    expect(result.pagesScanned).toBe(1);
    expect(result.pins.length).toBeGreaterThanOrEqual(3);
    expect(result.pins.length).toBeLessThanOrEqual(6);
    expect(result.extractedText).not.toContain("alert");

    // Verify transforms were applied accurately (e.g. Primary Mirror around x=260/1600=0.1625, y=210/900=0.233)
    const primary = result.pins.find((p) => /Primary/i.test(p.title));
    expect(primary).toBeDefined();
    expect(primary!.origin).toBe("auto_svg");
    expect(primary!.x).toBeGreaterThan(0.10);
    expect(primary!.x).toBeLessThan(0.30);
    expect(primary!.y).toBeGreaterThan(0.15);
    expect(primary!.y).toBeLessThan(0.35);

    const secondary = result.pins.find((p) => /Secondary/i.test(p.title));
    expect(secondary).toBeDefined();
    expect(secondary!.x).toBeGreaterThan(0.65);

    for (let i = 0; i < result.pins.length; i++) {
      for (let j = i + 1; j < result.pins.length; j++) {
        const dist = Math.hypot(
          result.pins[i]!.x - result.pins[j]!.x,
          result.pins[i]!.y - result.pins[j]!.y,
        );
        expect(dist).toBeGreaterThanOrEqual(MIN_PIN_SEPARATION_TEXT - 1e-6);
      }
    }
    expect(result.glossaryHint.length).toBeLessThanOrEqual(450);
  });

  it("extracts deterministic raster Sobel saliency pins rapidly (<=80ms median) on dark and white diagrams while avoiding bottom-left controls", () => {
    const buildSyntheticDiagram = (bg: number, fg: number): RasterImageDataLike => {
      const w = 320;
      const h = 180;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = bg;
        data[i * 4 + 1] = bg;
        data[i * 4 + 2] = bg;
        data[i * 4 + 3] = 255;
      }

      const drawRing = (cxNorm: number, cyNorm: number, rPx: number) => {
        const cx = Math.round(cxNorm * w);
        const cy = Math.round(cyNorm * h);
        for (let y = Math.max(0, cy - rPx - 2); y <= Math.min(h - 1, cy + rPx + 2); y++) {
          for (let x = Math.max(0, cx - rPx - 2); x <= Math.min(w - 1, cx + rPx + 2); x++) {
            const d = Math.hypot(x - cx, y - cy);
            if (Math.abs(d - rPx) <= 3 || d < rPx * 0.45) {
              const idx = (y * w + x) * 4;
              data[idx] = fg;
              data[idx + 1] = fg;
              data[idx + 2] = fg;
              data[idx + 3] = 255;
            }
          }
        }
      };

      // Three crisp features + one noise feature inside bottom-left pill zone
      drawRing(0.25, 0.28, 16);
      drawRing(0.76, 0.30, 16);
      drawRing(0.55, 0.72, 16);
      drawRing(0.10, 0.90, 12); // bottom-left floating pill zone
      return { width: w, height: h, data };
    };

    const darkImg = buildSyntheticDiagram(14, 235);
    // Warm-up pass avoids JIT cold-start jitter under parallel Vitest CPU load
    const darkRes = extractAutoPinsFromRaster(darkImg, "Schematic Plate");

    const sampleDurationsMs: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const t0 = performance.now();
      extractAutoPinsFromRaster(darkImg, "Schematic Plate");
      sampleDurationsMs.push(performance.now() - t0);
    }
    sampleDurationsMs.sort((a, b) => a - b);
    const medianMs = sampleDurationsMs[1]!;

    expect(medianMs).toBeLessThanOrEqual(80);
    expect(darkRes.strategy).toBe("auto_raster");
    expect(darkRes.pins.length).toBeGreaterThanOrEqual(3);
    expect(darkRes.pins.length).toBeLessThanOrEqual(5);

    // Deterministic repeat call matches identically
    const darkRes2 = extractAutoPinsFromRaster(darkImg, "Schematic Plate");
    expect(darkRes2.pins).toEqual(darkRes.pins);

    // Check centroids landed near our 3 drawn targets and none in bottom-left pill zone
    for (const pin of darkRes.pins) {
      expect(pin.origin).toBe("auto_raster");
      expect(pin.x < 0.22 && pin.y > 0.82).toBe(false);
      expect(pin.radius).toBeGreaterThanOrEqual(0.10);
      expect(pin.radius).toBeLessThanOrEqual(0.20);
      // Honest labels: never fabricate domain jargon not in title
      expect(pin.title).toMatch(/Region|Structure/i);
    }

    for (let i = 0; i < darkRes.pins.length; i++) {
      for (let j = i + 1; j < darkRes.pins.length; j++) {
        const dist = Math.hypot(
          darkRes.pins[i]!.x - darkRes.pins[j]!.x,
          darkRes.pins[i]!.y - darkRes.pins[j]!.y,
        );
        expect(dist).toBeGreaterThanOrEqual(MIN_PIN_SEPARATION_RASTER - 1e-6);
      }
    }

    // White-background textbook diagram also works accurately
    const lightImg = buildSyntheticDiagram(248, 22);
    const lightRes = extractAutoPinsFromRaster(lightImg, "Textbook Figure");
    expect(lightRes.pins.length).toBeGreaterThanOrEqual(3);

    // Canvas helper delegates cleanly through 2D context getImageData
    const fakeCanvas = {
      width: darkImg.width,
      height: darkImg.height,
      getContext: () => ({
        getImageData: () => darkImg,
      }),
      toDataURL: () => "data:image/png;base64,",
    };
    const canvasRes = extractAutoPinsFromCanvas(fakeCanvas, "Schematic Plate");
    expect(canvasRes.pins).toEqual(darkRes.pins);

    // Uniform blank image returns honest empty pins without NaN
    const blankData = new Uint8ClampedArray(64 * 36 * 4).fill(128);
    const blankRes = extractAutoPinsFromRaster({ width: 64, height: 36, data: blankData }, "Blank");
    expect(blankRes.pins).toEqual([]);
  });
});
