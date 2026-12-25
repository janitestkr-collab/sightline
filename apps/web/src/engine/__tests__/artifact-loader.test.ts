import { describe, it, expect, vi } from "vitest";
import {
  MAX_ARTIFACT_EDGE_PX,
  computeClampedDimensions,
  detectArtifactKind,
  extractArtifactGlossary,
  loadArtifactFile,
  loadPdfArtifact,
  sanitizeSvgMarkup,
  type PdfJsModuleLike,
} from "../artifact-loader";

describe("artifact-loader SVG sanitizer & glossary extractor", () => {
  it("strips dangerous elements, event handlers, foreignObject, and javascript URLs while preserving clean SVG geometry", () => {
    const dirtySvg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" onload="alert(1)">
        <script>fetch("https://evil.example")</script>
        <foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=alert(2)></body></foreignObject>
        <g id="layer-1" onclick="steal()">
          <rect x="10" y="20" width="200" height="120" fill="#272729" />
          <path d="M 0 0 L 100 100" stroke="#2997ff" stroke-width="2" />
          <a href="javascript:alert(3)"><text x="20" y="60">NOAA Stepped Leader</text></a>
          <use href="https://evil.example/payload.svg#x" />
          <use href="#safe-symbol" />
        </g>
        <title>Atmospheric Lightning Physics</title>
      </svg>
    `;

    const result = sanitizeSvgMarkup(dirtySvg);
    expect(result.sanitizedSvg).not.toMatch(/<script/i);
    expect(result.sanitizedSvg).not.toMatch(/foreignObject/i);
    expect(result.sanitizedSvg).not.toMatch(/onload=/i);
    expect(result.sanitizedSvg).not.toMatch(/onclick=/i);
    expect(result.sanitizedSvg).not.toMatch(/onerror=/i);
    expect(result.sanitizedSvg).not.toMatch(/javascript:/i);
    expect(result.sanitizedSvg).not.toMatch(/evil\.example/i);

    expect(result.sanitizedSvg).toContain("<rect");
    expect(result.sanitizedSvg).toContain("<path");
    expect(result.sanitizedSvg).toContain('href="#safe-symbol"');
    expect(result.strippedCount).toBeGreaterThan(0);
    expect(result.extractedText).toContain("Atmospheric Lightning Physics");
  });

  it("blocks nested-tag reassembly XSS and escapes stray angle brackets via fixed-point sanitization (P2-1 / SEC-P2-1)", () => {
    const nestedPayloads = [
      "<svg><<foo>script>alert(1)<</foo>/script></svg>",
      "<svg><scr<bar>ipt>alert(2)</scr<bar>ipt></svg>",
      "<svg><<foo>img src=x onerror=alert(3)></svg>",
      "<svg><<foo>foreignObject><iframe src=javascript:alert(4)></iframe><</foo>/foreignObject></svg>",
      '<svg><<<foo>svg onload="alert(5)">><rect width="10" height="10"/></svg>',
    ];

    for (const payload of nestedPayloads) {
      const res = sanitizeSvgMarkup(payload);
      expect(res.sanitizedSvg).not.toMatch(/<script/i);
      expect(res.sanitizedSvg).not.toMatch(/<\/script/i);
      expect(res.sanitizedSvg).not.toMatch(/<iframe/i);
      expect(res.sanitizedSvg).not.toMatch(/<foreignobject/i);
      expect(res.sanitizedSvg).not.toMatch(/<img/i);
      expect(res.sanitizedSvg).not.toMatch(/\bon[a-z]+\s*=/i);
      expect(res.sanitizedSvg).not.toMatch(/javascript\s*:/i);
    }

    // Stray < and > in text nodes are safely entity-escaped
    const strayRes = sanitizeSvgMarkup("<svg><text>1 < 2 and 3 > 2</text></svg>");
    expect(strayRes.sanitizedSvg).toContain("1 &lt; 2 and 3 &gt; 2");
  });

  it("clamps raster dimensions to <=2048px max edge preserving aspect ratio", () => {
    expect(computeClampedDimensions(4096, 2048)).toEqual({
      width: MAX_ARTIFACT_EDGE_PX,
      height: 1024,
      scale: 0.5,
    });
    expect(computeClampedDimensions(1200, 900)).toEqual({
      width: 1200,
      height: 900,
      scale: 1,
    });
  });

  it("extracts deduplicated technical acronyms and capitalized phrases capped at <=450 chars", () => {
    const glossary = extractArtifactGlossary(
      "NOAA Lightning Readiness & ADA Title II",
      [
        "NOAA National Weather Service 30-30 Rule for Ground Current Radius and Stepped Leader.",
        "Title II Effective Communication under ADA and NWS alerts.",
      ]
    );

    expect(glossary.terms).toContain("NOAA");
    expect(glossary.terms).toContain("NWS");
    expect(glossary.terms).toContain("ADA");
    expect(glossary.terms).toContain("30-30");
    expect(glossary.hint.length).toBeLessThanOrEqual(450);
  });

  it("rasterizes a PDF page via injected pdfjs-dist interface capped at 2048px and extracts glossary terms", async () => {
    const renderMock = vi.fn(() => ({ promise: Promise.resolve() }));
    const fakePdfJs: PdfJsModuleLike = {
      getDocument: vi.fn(() => ({
        promise: Promise.resolve({
          numPages: 3,
          getPage: vi.fn(async (pageNum: number) => {
            expect(pageNum).toBe(2);
            return {
              getViewport: ({ scale }: { scale: number }) => ({
                width: Math.round(1600 * scale),
                height: Math.round(2400 * scale),
              }),
              render: renderMock,
              getTextContent: async () => ({
                items: [{ str: "Oval Office Sightline" }, { str: "West Wing Floorplan ADA" }],
              }),
            };
          }),
          destroy: vi.fn(async () => {}),
        }),
      })),
    };

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({})),
      toDataURL: vi.fn(() => "data:image/png;base64,iVBORw0KGgo="),
    };

    const artifact = await loadPdfArtifact(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      filename: "west-wing.pdf",
      pageNumber: 2,
      pdfJs: fakePdfJs,
      createCanvas: () => fakeCanvas,
    });

    expect(artifact.kind).toBe("pdf");
    expect(artifact.pageCount).toBe(3);
    expect(artifact.selectedPage).toBe(2);
    expect(Math.max(artifact.width, artifact.height)).toBeLessThanOrEqual(MAX_ARTIFACT_EDGE_PX);
    expect(artifact.dataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(artifact.glossaryTerms).toContain("ADA");
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(fakePdfJs.getDocument).toHaveBeenCalledWith(
      expect.objectContaining({ isEvalSupported: false })
    );
  });

  it("supports image/webp (.webp) detection and raster loading in both DOM and non-DOM runtimes", async () => {
    expect(detectArtifactKind("diagram.webp", "image/webp")).toBe("webp");
    expect(detectArtifactKind("slide.WEBP", "")).toBe("webp");

    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00]);
    const webpFile = new File([bytes], "storm-diagram.webp", { type: "image/webp" });

    // Non-DOM path (Node/Vitest without createImageBitmap) preserves webp base64 data URI
    const loadedFallback = await loadArtifactFile(webpFile);
    expect(loadedFallback.kind).toBe("webp");
    expect(loadedFallback.mimeType).toBe("image/webp");
    expect(loadedFallback.dataUrl).toMatch(/^data:image\/webp;base64,/);

    // DOM path (with createImageBitmap) clamps to <=2048px and rasterizes to PNG
    const origCreateImageBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
    const closeMock = vi.fn();
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = vi.fn(async () => ({
      width: 3000,
      height: 1500,
      close: closeMock,
    }));
    const drawImage = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toDataURL: vi.fn(() => "data:image/png;base64,iVBORw0KGgo="),
    };

    try {
      const loadedDom = await loadArtifactFile(webpFile, {
        createCanvas: () => fakeCanvas,
      });
      expect(loadedDom.kind).toBe("webp");
      expect(loadedDom.mimeType).toBe("image/png");
      expect(loadedDom.width).toBe(MAX_ARTIFACT_EDGE_PX);
      expect(loadedDom.height).toBe(1024);
      expect(loadedDom.dataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(closeMock).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as { createImageBitmap?: unknown }).createImageBitmap = origCreateImageBitmap;
    }
  });

  it("supports geometry-preserving PdfTextItemLike and convertToViewportPoint while remaining backward-compatible", async () => {
    const convertSpy = vi.fn((x: number, y: number) => [x, 900 - y] as const);
    const fakePdfJs: PdfJsModuleLike = {
      getDocument: vi.fn(() => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: vi.fn(async () => ({
            getViewport: ({ scale }: { scale: number }) => ({
              width: Math.round(1200 * scale),
              height: Math.round(900 * scale),
              convertToViewportPoint: convertSpy,
            }),
            render: () => ({ promise: Promise.resolve() }),
            getTextContent: async () => ({
              items: [
                {
                  str: "JWST Primary Mirror",
                  transform: [18, 0, 0, 18, 220, 640],
                  width: 190,
                  height: 18,
                  hasEOL: true,
                },
              ],
            }),
          })),
          destroy: vi.fn(async () => {}),
        }),
      })),
    };

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({})),
      toDataURL: vi.fn(() => "data:image/png;base64,iVBORw0KGgo="),
    };

    const artifact = await loadPdfArtifact(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      filename: "jwst.pdf",
      pdfJs: fakePdfJs,
      createCanvas: () => fakeCanvas,
    });

    expect(artifact.extractedText).toBe("JWST Primary Mirror");
    expect(artifact.glossaryTerms).toContain("JWST");
  });

  it("uses obsidian-slate #11151e backdrop in fallback PDF SVG preview", async () => {
    const rawPdf = new TextEncoder().encode("%PDF-1.4\n/Type /Page\n(NOAA Storm Guide) Tj");
    const artifact = await loadPdfArtifact(rawPdf, { filename: "storm-guide.pdf" });
    expect(artifact.sanitizedSvg).toContain('fill="#11151e"');
    expect(artifact.sanitizedSvg).not.toContain("#272729");
  });
});
