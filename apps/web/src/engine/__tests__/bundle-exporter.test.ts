import { describe, it, expect, vi } from "vitest";
import {
  exportTimedVoiceoverMp3,
  generateStandaloneHtmlBundle,
  generateWebVtt,
} from "../bundle-exporter";
import type { BundleExportPayload } from "../types";

describe("bundle-exporter WebVTT, timed MP3, and standalone WCAG AAA HTML bundle", () => {
  it("generates spec-compliant WebVTT timestamps and neutralizes raw cue arrows", () => {
    const vtt = generateWebVtt([
      { start: 0.4, end: 4.25, text: "Charge separation --> builds rapidly" },
      { start: 65.125, end: 70.0, text: "Stay indoors for 30 minutes." },
    ]);

    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:00.400 --> 00:00:04.250");
    expect(vtt).toContain("00:01:05.125 --> 00:01:10.000");
    // Cue text must not inject raw '-->' cue delimiter
    expect(vtt).not.toContain("Charge separation --> builds");
  });

  it("exports timed-segment voiceover MP3 via POST /api/speech with non-overlapping segments", async () => {
    let capturedBody: unknown = null;
    const fetchFn = vi.fn(async (_input: string | URL | Request, init: RequestInit = {}) => {
      capturedBody = JSON.parse(String(init.body));
      return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x64]), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      });
    });

    const result = await exportTimedVoiceoverMp3(
      {
        exhibitSlug: "NOAA Lightning!",
        segments: [
          { start: 0, end: 3.5, text: "Charge separation forms inside thunderclouds." },
          { start: 4.0, end: 7.2, text: "Ground current spreads outward on strike." },
        ],
        voice: "default-female",
      },
      { fetchFn }
    );

    expect(result.filename).toBe("sightline-noaa-lightning-voiceover.mp3");
    expect(result.byteLength).toBe(4);
    expect(result.segmentCount).toBe(2);
    expect(capturedBody).toEqual({
      segments: [
        { start: 0, end: 3.5, text: "Charge separation forms inside thunderclouds." },
        { start: 4.0, end: 7.2, text: "Ground current spreads outward on strike." },
      ],
      voice: "default-female",
      language: "en",
    });
  });

  it("emits a zero-dependency WCAG AAA Braille-ready standalone HTML bundle with XSS escaping, sanitized SVG, word-diff, multilingual lang tags, and embedded audio", () => {
    const payload: BundleExportPayload = {
      exhibitTitle: 'NOAA <script>alert("xss")</script> Lightning',
      exhibitSlug: "noaa-lightning",
      exhibitAlt: "Atmospheric lightning physics diagram showing four safety zones.",
      languageCode: "en",
      exportedAtIso: "2026-12-25T15:00:00Z",
      attribution: "National Weather Service (Public Domain)",
      diagramSvg:
        '<svg viewBox="0 0 100 100" onload="evil()"><script>bad()</script><rect width="100" height="100" fill="#272729"/></svg>',
      pins: [
        {
          id: "pin-1",
          index: 1,
          title: "Stepped Leader",
          explanation: "Downward ionized air channel preceding return stroke.",
          x: 0.35,
          y: 0.42,
          annotation: {
            id: "ann-1",
            glanceDraft: "Lightning moves down toward ground",
            gazeRefined: "Lightning steps downward toward ground",
            acceptedText: "Lightning steps downward toward ground",
            status: "accepted",
          },
        },
      ],
      glossaryTerms: ["NOAA", "NWS", "30-30"],
      translations: [
        {
          languageCode: "es",
          languageLabel: "Spanish",
          pinSummaries: [
            {
              pinId: "pin-1",
              title: "Lider escalonado",
              text: "Canal ionizado descendente antes del retorno.",
            },
          ],
        },
      ],
      audioBase64Mp3: "SUQzBAAAAA==",
      audioTranscript: "Stepped leader descends toward ground.",
    };

    const html = generateStandaloneHtmlBundle(payload);

    // Zero scripts, zero external CDN links, zero gradients, zero shadows, zero weight 500
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onload=/i);
    expect(html).not.toMatch(/https?:\/\/cdn/i);
    expect(html).not.toMatch(/linear-gradient|radial-gradient/i);
    expect(html).not.toMatch(/box-shadow|text-shadow/i);
    expect(html).not.toMatch(/font-weight:\s*500/i);

    // WCAG AAA Braille-ready semantic landmarks & escape safety
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('<main id="main-content"');
    expect(html).toContain("<figure>");
    expect(html).toContain("<figcaption>");
    expect(html).toContain('<th scope="col">');
    expect(html).toContain('<th scope="row">');
    expect(html).toContain('lang="es"');
    expect(html).toContain("<del>");
    expect(html).toContain("<ins>");
    expect(html).toContain("data:audio/mpeg;base64,SUQzBAAAAA==");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain("<footer>");
  });

  it("embeds diagramSvg via SVG-as-image data URI sandbox and blocks nested-tag XSS reassembly (P2-1 / SEC-P2-1)", () => {
    const html = generateStandaloneHtmlBundle({
      exhibitTitle: "Nested SVG XSS Check",
      exhibitSlug: "nested-svg-xss",
      exhibitAlt: "Test diagram",
      diagramSvg:
        '<svg viewBox="0 0 100 100"><<foo>script>alert(1)<</foo>/script><rect width="100" height="100" fill="#272729"/></svg>',
      pins: [],
    });

    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain("%3Cscript");
    expect(html).not.toContain("%3cscript");
    expect(html).toContain('<img src="data:image/svg+xml;charset=utf-8,');
    expect(html).toContain("xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22");
  });

  it("renders a zero-script CSS :checked Interactive Offline Museum Player with 44x44 hotspots, SVG mask spotlights, language switcher, Theater/Large toggles, and escaped Q&A threads", () => {
    const html = generateStandaloneHtmlBundle({
      exhibitTitle: "JWST Optical Path",
      exhibitSlug: "jwst-optics",
      exhibitAlt: "JWST 18-segment optical path diagram.",
      languageCode: "en",
      exportedAtIso: "2026-12-25T20:00:00Z",
      attribution: "NASA / STScI (Public Domain)",
      diagramDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      pins: [
        {
          id: "jwst-primary",
          index: 1,
          title: "18-Segment Primary Mirror",
          explanation: "Gold-coated beryllium mirror segments gather infrared light.",
          x: 0.36,
          y: 0.34,
          radius: 0.14,
          glossaryTerms: ["JWST", "Beryllium"],
        },
        {
          id: "jwst-sunshield",
          index: 2,
          title: "5-Layer Kapton Sunshield",
          explanation: "Five tensioned membranes block solar heat.",
          x: 0.33,
          y: 0.74,
          radius: 0.14,
          glossaryTerms: ["Kapton Sunshield"],
        },
      ],
      glossaryTerms: ["JWST", "Beryllium", "Kapton Sunshield"],
      translations: [
        {
          languageCode: "ko",
          languageLabel: "Korean",
          pinSummaries: [
            {
              pinId: "jwst-primary",
              title: "18분할 주경",
              text: "금으로 코팅된 베릴륨 반사경이 적외선을 모읍니다.",
            },
          ],
        },
      ],
      threads: [
        {
          threadId: "thr_1",
          pinId: "jwst-primary",
          authorRole: "deaf_signer",
          authorLabel: "Maya <script>x()</script>",
          language: "en",
          bodyText: "Why is beryllium chosen over glass for the segments?",
          sourceModality: "slr_live",
          slgSigned: false,
          createdAtIso: "2026-12-25T19:55:00Z",
        },
        {
          threadId: "thr_2",
          pinId: "jwst-primary",
          authorRole: "hearing_partner",
          authorLabel: "Curator Lee",
          language: "en",
          bodyText: "Beryllium stays rigid at 40 kelvin while keeping launch mass low.",
          sourceModality: "typed_reply",
          slgSigned: true,
        },
      ],
    });

    // Strict zero-script & Architectural Matte / Apple DESIGN.md CSS invariants preserved
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(html).not.toMatch(/https?:\/\/cdn/i);
    expect(html).not.toMatch(/linear-gradient|radial-gradient/i);
    expect(html).not.toMatch(/box-shadow|text-shadow/i);
    expect(html).not.toMatch(/font-weight:\s*500/i);

    // Pure CSS :checked state controls (pin radios, language radios, Theater & Large Print toggles)
    expect(html).toContain('id="sl-pin-1"');
    expect(html).toContain('id="sl-pin-2"');
    expect(html).toContain('id="sl-lang-en"');
    expect(html).toContain('id="sl-lang-ko"');
    expect(html).toContain('id="sl-theater"');
    expect(html).toContain('id="sl-large"');
    expect(html).toContain("#sl-pin-1:checked ~ .player-shell");
    expect(html).toContain("#sl-lang-ko:checked ~ .player-shell");
    expect(html).toContain("#sl-theater:checked ~ .player-shell");
    expect(html).toContain("#sl-large:checked ~ .player-shell");

    // 44x44 clickable pin hotspots + SVG <mask> spotlights
    expect(html).toContain("min-width: 44px");
    expect(html).toContain("min-height: 44px");
    expect(html).toContain('class="spot-overlay"');
    expect(html).toContain("<mask ");
    expect(html).toContain('for="sl-pin-1"');
    expect(html).toContain('for="sl-pin-2"');

    // Escaped Q&A threads inside active pin reader & linear Braille landmarks preserved
    expect(html).toContain("Maya &lt;script&gt;x()&lt;/script&gt;");
    expect(html).toContain("Deaf Signer");
    expect(html).toContain("Hearing Reply");
    expect(html).toContain("Beryllium stays rigid at 40 kelvin");
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('<main id="main-content"');
    expect(html).toContain('<th scope="col">');
  });

  it("preserves round spotlight circles on portrait PDFs via aspectWidth/aspectHeight viewBox and preserveAspectRatio xMidYMid meet while honoring pin radius", () => {
    const html = generateStandaloneHtmlBundle({
      exhibitTitle: "Portrait PDF Architectural Elevation",
      exhibitSlug: "portrait-elevation",
      exhibitAlt: "US Letter portrait elevation drawing.",
      aspectWidth: 816,
      aspectHeight: 1056,
      diagramDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      pins: [
        {
          id: "pin-portrait-1",
          index: 1,
          title: "North Roof Truss",
          explanation: "Upper truss assembly.",
          x: 0.5,
          y: 0.25,
          radius: 0.18,
        },
        {
          id: "pin-portrait-2",
          index: 2,
          title: "Entry Ramp",
          explanation: "Accessible entry ramp.",
          x: 0.25,
          y: 0.75,
          radius: 0.1,
        },
      ],
    });

    // Exact portrait SVG viewBox & aspect-preserving meet (never stretched 'none')
    expect(html).toContain('viewBox="0 0 816 1056"');
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).not.toContain('preserveAspectRatio="none"');
    expect(html).toContain('width="816" height="1056"');

    // Pin 1: cx=408, cy=264, r=round(0.18 * min(816, 1056)) = 147
    expect(html).toContain('cx="408" cy="264" r="147"');
    // Pin 2: cx=204, cy=792, r=round(0.10 * 816) = 82
    expect(html).toContain('cx="204" cy="792" r="82"');

    // Strict zero-script / zero-gradient / zero-shadow / zero-weight-500 invariants preserved
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(html).not.toMatch(/linear-gradient|radial-gradient/i);
    expect(html).not.toMatch(/box-shadow|text-shadow/i);
    expect(html).not.toMatch(/font-weight:\s*500/i);
  });
});
