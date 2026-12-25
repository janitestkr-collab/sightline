import { sanitizeSvgMarkup } from "./artifact-loader";
import { computeWordDiff } from "./gaze-refiner";
import {
  requestSpeechMp3,
  type RequestSpeechOptions,
} from "./karaoke-tts";
import type {
  BundleExportPayload,
  SpeechSegmentInput,
  TtsVoiceId,
  VttCueInput,
} from "./types";

const SAFE_LANG_TAG_RE = /^[A-Za-z0-9-]{2,7}$/;
const SAFE_DATA_IMAGE_URI_RE =
  /^data:image\/(?:png|jpeg|webp|svg\+xml);(?:base64|charset=utf-8),/i;
const SAFE_BASE64_RE = /^[A-Za-z0-9+/=\r\n]+$/;

export interface VoiceoverExportInput {
  readonly exhibitSlug: string;
  readonly segments: readonly SpeechSegmentInput[];
  readonly voice?: TtsVoiceId;
  readonly language?: string;
}

export interface VoiceoverExportResult {
  readonly filename: string;
  readonly blob: Blob;
  readonly byteLength: number;
  readonly segmentCount: number;
  readonly estimatedCredits: number | null;
}

export function slugifyFilename(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "sightline-exhibit";
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatVttTimestamp(seconds: number): string {
  const clamped = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);

  return `${String(hrs).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function sanitizeVttCueText(rawText: string): string {
  return rawText
    .replace(/\r\n?/g, "\n")
    .replace(/-->/g, "->")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Generates spec-compliant WebVTT captions from IRIS 5 glance/gaze timed segments.
 */
export function generateWebVtt(cues: readonly VttCueInput[]): string {
  const lines: string[] = ["WEBVTT", ""];
  let cursorEnd = 0;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (!cue) continue;
    const text = sanitizeVttCueText(cue.text);
    if (!text) continue;

    const start = Math.max(cursorEnd, Number.isFinite(cue.start) ? Math.max(0, cue.start) : cursorEnd);
    const rawEnd = Number.isFinite(cue.end) ? cue.end : start + 1;
    const end = Math.max(start + 0.05, rawEnd);
    cursorEnd = end;

    lines.push(String(i + 1));
    lines.push(`${formatVttTimestamp(start)} --> ${formatVttTimestamp(end)}`);
    lines.push(text);
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Exports timed-segment English narration via POST /api/speech (inter-segment silence billed at $0.00).
 */
export async function exportTimedVoiceoverMp3(
  input: VoiceoverExportInput,
  requestOptions: RequestSpeechOptions = {}
): Promise<VoiceoverExportResult> {
  const mp3 = await requestSpeechMp3(
    {
      segments: input.segments,
      voice: input.voice ?? "default-female",
      language: input.language ?? "en",
    },
    requestOptions
  );

  const blob = new Blob([mp3.audioBytes], { type: "audio/mpeg" });
  const slug = slugifyFilename(input.exhibitSlug);

  return {
    filename: `sightline-${slug}-voiceover.mp3`,
    blob,
    byteLength: mp3.audioBytes.byteLength,
    segmentCount: input.segments.length,
    estimatedCredits: mp3.estimatedCredits,
  };
}

function renderDiffHtml(before: string, after: string): string {
  const diff = computeWordDiff(before, after);
  return diff.ops
    .map((op) => {
      const safe = escapeHtml(op.value);
      if (op.kind === "delete") return `<del>${safe}</del>`;
      if (op.kind === "insert") return `<ins>${safe}</ins>`;
      return safe;
    })
    .join(" ");
}

/**
 * Generates a standalone, zero-dependency, offline-openable, WCAG AAA Braille-ready
 * single-file HTML5 Spatial Sightline Bundle adhering strictly to Apple DESIGN.md
 * (zero scripts, zero external CDNs, zero gradients, zero shadows, weight 500 absent).
 */
export function generateStandaloneHtmlBundle(payload: BundleExportPayload): string {
  const lang =
    payload.languageCode && SAFE_LANG_TAG_RE.test(payload.languageCode)
      ? payload.languageCode
      : "en";
  const safeTitle = escapeHtml(payload.exhibitTitle);
  const safeAlt = escapeHtml(payload.exhibitAlt);
  const safeAttribution = payload.attribution ? escapeHtml(payload.attribution) : "";
  const safeExportedAt = payload.exportedAtIso ? escapeHtml(payload.exportedAtIso) : "";

  let visualBlock = "";
  if (payload.diagramSvg) {
    const cleanSvgRaw = sanitizeSvgMarkup(payload.diagramSvg).sanitizedSvg;
    const cleanSvg =
      /^<svg\b/i.test(cleanSvgRaw) && !/\bxmlns\s*=/i.test(cleanSvgRaw)
        ? cleanSvgRaw.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
        : cleanSvgRaw;
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
    visualBlock = `<figure>
      <div class="stage-frame"><img src="${escapeHtml(svgDataUrl)}" alt="${safeAlt}"></div>
      <figcaption>${safeAlt}${safeAttribution ? ` — ${safeAttribution}` : ""}</figcaption>
    </figure>`;
  } else if (
    payload.diagramDataUrl &&
    SAFE_DATA_IMAGE_URI_RE.test(payload.diagramDataUrl)
  ) {
    visualBlock = `<figure>
      <div class="stage-frame"><img src="${escapeHtml(payload.diagramDataUrl)}" alt="${safeAlt}"></div>
      <figcaption>${safeAlt}${safeAttribution ? ` — ${safeAttribution}` : ""}</figcaption>
    </figure>`;
  }

  const glossaryBlock =
    payload.glossaryTerms && payload.glossaryTerms.length > 0
      ? `<section aria-labelledby="glossary-heading">
      <h2 id="glossary-heading">Domain Glossary</h2>
      <ul class="chip-list">${payload.glossaryTerms
        .map((term) => `<li>${escapeHtml(term)}</li>`)
        .join("")}</ul>
    </section>`
      : "";

  const pinRows = payload.pins
    .map((pin) => {
      const coords = `${Math.round(pin.x * 100)}%, ${Math.round(pin.y * 100)}%`;
      const annotationHtml = pin.annotation
        ? `<p><strong>Accepted ASL Annotation (${escapeHtml(pin.annotation.status)}):</strong> ${escapeHtml(pin.annotation.acceptedText)}</p>${
            pin.annotation.gazeRefined &&
            pin.annotation.gazeRefined !== pin.annotation.glanceDraft
              ? `<p class="diff-line"><strong>Glance to Gaze Diff:</strong> ${renderDiffHtml(
                  pin.annotation.glanceDraft,
                  pin.annotation.gazeRefined
                )}</p>`
              : ""
          }`
        : `<p>${escapeHtml(pin.explanation)}</p>`;

      return `<tr>
          <th scope="row">${pin.index}. ${escapeHtml(pin.title)}</th>
          <td class="tabular">${coords}</td>
          <td>${annotationHtml}</td>
        </tr>`;
    })
    .join("\n        ");

  const pinDlItems = payload.pins
    .map(
      (pin) => `<dt>Pin ${pin.index}: ${escapeHtml(pin.title)} (${Math.round(pin.x * 100)}%, ${Math.round(pin.y * 100)}%)</dt>
      <dd>${escapeHtml(pin.annotation?.acceptedText ?? pin.explanation)}</dd>`
    )
    .join("\n      ");

  const translationSections = (payload.translations ?? [])
    .map((edition, idx) => {
      const edLang = SAFE_LANG_TAG_RE.test(edition.languageCode) ? edition.languageCode : "en";
      const headingId = `edition-${idx}-${edLang}`;
      const listItems = edition.pinSummaries
        .map(
          (item) =>
            `<li><strong>${escapeHtml(item.title)}:</strong> ${escapeHtml(item.text)}</li>`
        )
        .join("");
      return `<section lang="${edLang}" aria-labelledby="${headingId}">
      <h2 id="${headingId}">${escapeHtml(edition.languageLabel)} Edition${
        edition.title ? ` — ${escapeHtml(edition.title)}` : ""
      }</h2>
      <ol>${listItems}</ol>
    </section>`;
    })
    .join("\n    ");

  const cleanAudioB64 =
    payload.audioBase64Mp3 && SAFE_BASE64_RE.test(payload.audioBase64Mp3)
      ? payload.audioBase64Mp3.replace(/\s+/g, "")
      : null;

  const audioSection = cleanAudioB64
    ? `<section aria-labelledby="voiceover-heading">
      <h2 id="voiceover-heading">Synced Voiceover Audio</h2>
      <audio controls src="data:audio/mpeg;base64,${cleanAudioB64}" aria-details="voiceover-transcript"></audio>
      ${
        payload.audioTranscript
          ? `<details id="voiceover-transcript">
        <summary>View verbatim audio transcript</summary>
        <p>${escapeHtml(payload.audioTranscript)}</p>
      </details>`
          : ""
      }
    </section>`
    : "";

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeTitle} | Sightline Spatial ASL Bundle</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #ffffff;
      --surface: #f5f5f7;
      --stage: #272729;
      --ink: #1d1d1f;
      --muted: #333333;
      --accent: #0066cc;
      --focus: #0071e3;
      --hairline: #e0e0e0;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #000000;
        --surface: #272729;
        --stage: #252527;
        --ink: #ffffff;
        --muted: #cccccc;
        --accent: #2997ff;
        --focus: #2997ff;
        --hairline: #333333;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: "SF Pro Text", system-ui, -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
      font-size: 17px;
      font-weight: 400;
      line-height: 1.47;
      letter-spacing: -0.022em;
    }
    .skip-link {
      position: absolute;
      left: -9999px;
      top: 0;
      padding: 12px 17px;
      background: var(--accent);
      color: #ffffff;
      font-weight: 600;
      text-decoration: none;
    }
    .skip-link:focus {
      left: 12px;
      top: 12px;
      outline: 2px solid var(--focus);
      outline-offset: 2px;
    }
    header, main, footer {
      max-width: 980px;
      margin: 0 auto;
      padding: 24px 17px;
    }
    header {
      border-bottom: 1px solid var(--hairline);
    }
    h1 {
      margin: 0 0 8px 0;
      font-family: "SF Pro Display", system-ui, -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
      font-size: 34px;
      font-weight: 600;
      line-height: 1.12;
      letter-spacing: -0.015em;
    }
    h2 {
      margin: 32px 0 12px 0;
      font-size: 22px;
      font-weight: 600;
      line-height: 1.24;
    }
    .meta {
      margin: 0;
      color: var(--muted);
      font-size: 14px;
    }
    figure {
      margin: 24px 0;
    }
    .stage-frame {
      background: var(--stage);
      padding: 17px;
      border: 1px solid var(--hairline);
    }
    .stage-frame img, .stage-frame svg {
      display: block;
      width: 100%;
      height: auto;
    }
    figcaption {
      margin-top: 8px;
      font-size: 14px;
      color: var(--muted);
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 16px 0 24px 0;
    }
    caption {
      text-align: left;
      font-weight: 600;
      margin-bottom: 8px;
    }
    th, td {
      text-align: left;
      vertical-align: top;
      padding: 12px;
      border-bottom: 1px solid var(--hairline);
    }
    th[scope="col"] {
      background: var(--surface);
      font-weight: 600;
    }
    .tabular {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    del {
      color: var(--muted);
      text-decoration: line-through;
    }
    ins {
      text-decoration: none;
      border-bottom: 2px solid var(--accent);
      font-weight: 600;
    }
    .chip-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      list-style: none;
      padding: 0;
      margin: 0;
    }
    .chip-list li {
      padding: 4px 12px;
      border: 1px solid var(--hairline);
      border-radius: 9999px;
      font-size: 14px;
    }
    audio {
      width: 100%;
      margin: 8px 0 12px 0;
    }
    :focus-visible {
      outline: 2px solid var(--focus);
      outline-offset: 2px;
    }
    footer {
      border-top: 1px solid var(--hairline);
      margin-top: 48px;
      font-size: 14px;
      color: var(--muted);
    }
    @media (prefers-reduced-motion: reduce) {
      * {
        animation-duration: 0ms !important;
        transition-duration: 0ms !important;
      }
    }
  </style>
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <header>
    <h1>${safeTitle}</h1>
    <p class="meta">Sightline Standalone WCAG AAA Spatial ASL Bundle${
      safeExportedAt ? ` · Exported ${safeExportedAt}` : ""
    }</p>
  </header>
  <main id="main-content" tabindex="-1">
    ${visualBlock}
    <section aria-labelledby="pins-heading">
      <h2 id="pins-heading">Spatial Pins &amp; Verified ASL Annotations</h2>
      <table>
        <caption>Spatial coordinates and verified English/ASL annotations</caption>
        <thead>
          <tr>
            <th scope="col">Pin</th>
            <th scope="col">Coordinates (X, Y)</th>
            <th scope="col">Annotation &amp; Editorial Trail</th>
          </tr>
        </thead>
        <tbody>
        ${pinRows}
        </tbody>
      </table>
      <dl>
      ${pinDlItems}
      </dl>
    </section>
    ${glossaryBlock}
    ${translationSections}
    ${audioSection}
  </main>
  <footer>
    <p>Offline-ready Sightline spatial archive. Visual diagram, coordinates, transcripts, and optional audio are embedded with zero external scripts or CDNs.</p>
    <p>Intended for educational, architectural, and civic visual explanation; not for medical diagnostics, emergency triage, life-critical equipment, lending, or law-enforcement decisions.</p>
  </footer>
</body>
</html>`;
}

export function triggerBrowserDownload(
  content: Blob | string,
  filename: string,
  mimeType: string = "text/plain;charset=utf-8"
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
