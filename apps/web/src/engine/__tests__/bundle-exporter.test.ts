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
});
