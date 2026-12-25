import { describe, it, expect, vi } from "vitest";
import {
  MAX_ARTIFACT_EDGE_PX,
  computeClampedDimensions,
  extractArtifactGlossary,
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
  });
});
