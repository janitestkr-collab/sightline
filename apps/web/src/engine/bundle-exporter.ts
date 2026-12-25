import { sanitizeSvgMarkup } from "./artifact-loader";
import { computeWordDiff } from "./gaze-refiner";
import {
  requestSpeechMp3,
  type RequestSpeechOptions,
} from "./karaoke-tts";
import type {
  BundleExportPayload,
  BundlePinThread,
  BundleTranslationEdition,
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

    const start = Math.max(
      cursorEnd,
      Number.isFinite(cue.start) ? Math.max(0, cue.start) : cursorEnd,
    );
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
  requestOptions: RequestSpeechOptions = {},
): Promise<VoiceoverExportResult> {
  const mp3 = await requestSpeechMp3(
    {
      segments: input.segments,
      voice: input.voice ?? "default-female",
      language: input.language ?? "en",
    },
    requestOptions,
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

function formatThreadRoleLabel(role: BundlePinThread["authorRole"]): string {
  if (role === "deaf_signer") return "Deaf Signer";
  if (role === "hearing_partner") return "Hearing Reply";
  return "Curator";
}

function clampCoordPct(val: number): string {
  const clamped = Number.isFinite(val) ? Math.min(0.95, Math.max(0.05, val)) : 0.5;
  return `${(clamped * 100).toFixed(1)}%`;
}

function sanitizeLangToken(code: string): string {
  return SAFE_LANG_TAG_RE.test(code) ? code.toLowerCase() : "en";
}

/**
 * Generates a standalone, zero-script, zero-dependency, offline-openable
 * Pure HTML5 + CSS `:checked` Interactive Museum Player & WCAG AAA Braille-ready
 * Spatial Sightline Bundle (zero <script>, zero event handlers, zero external CDNs,
 * zero gradients, zero box/text shadows, zero font-weight: 500).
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

  // Normalize deduplicated translation editions (excluding duplicate 'en')
  const seenLangs = new Set<string>(["en"]);
  const normalizedEditions: Array<{
    readonly code: string;
    readonly label: string;
    readonly edition: BundleTranslationEdition;
  }> = [];
  for (const edition of payload.translations ?? []) {
    const code = sanitizeLangToken(edition.languageCode);
    if (seenLangs.has(code)) continue;
    seenLangs.add(code);
    normalizedEditions.push({
      code,
      label: edition.languageLabel,
      edition,
    });
  }

  // Group Q&A threads by pinId
  const threadsByPin = new Map<string, BundlePinThread[]>();
  const allThreads = payload.threads ?? [];
  for (const thread of allThreads) {
    const bucket = threadsByPin.get(thread.pinId) ?? [];
    bucket.push(thread);
    threadsByPin.set(thread.pinId, bucket);
  }

  // Resolve embedded diagram image (retaining SVG-as-image data URI sandbox!)
  let safeImageSrc = "";
  if (payload.diagramSvg) {
    const cleanSvgRaw = sanitizeSvgMarkup(payload.diagramSvg).sanitizedSvg;
    const cleanSvg =
      /^<svg\b/i.test(cleanSvgRaw) && !/\bxmlns\s*=/i.test(cleanSvgRaw)
        ? cleanSvgRaw.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
        : cleanSvgRaw;
    safeImageSrc = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
  } else if (payload.diagramDataUrl && SAFE_DATA_IMAGE_URI_RE.test(payload.diagramDataUrl)) {
    safeImageSrc = payload.diagramDataUrl;
  }

  // Pure CSS :checked state radios & accessibility toggles (top-level siblings of .player-shell)
  const pinRadioInputs = payload.pins
    .map(
      (pin, idx) =>
        `<input type="radio" class="sr-input" id="sl-pin-${idx + 1}" name="sl-pin"${
          idx === 0 ? " checked" : ""
        } aria-label="Select Pin ${pin.index}: ${escapeHtml(pin.title)}">`,
    )
    .join("\n  ");

  const langRadioInputs = [
    `<input type="radio" class="sr-input" id="sl-lang-en" name="sl-lang" checked aria-label="English language">`,
    ...normalizedEditions.map(
      (ed) =>
        `<input type="radio" class="sr-input" id="sl-lang-${ed.code}" name="sl-lang" aria-label="${escapeHtml(ed.label)} language">`,
    ),
  ].join("\n  ");

  const toggleInputs = [
    `<input type="checkbox" class="sr-input" id="sl-theater" aria-label="Toggle 21:1 Theater High Contrast Mode">`,
    `<input type="checkbox" class="sr-input" id="sl-large" aria-label="Toggle 24px Large Print Captions">`,
  ].join("\n  ");

  // Dynamic CSS selectors for pin spotlights, active cards, chapter pills, and language panels
  const dynamicPinRules = payload.pins
    .map((_, idx) => {
      const n = idx + 1;
      return `    #sl-pin-${n}:checked ~ .player-shell .spot-g-${n} { display: inline; }
    #sl-pin-${n}:checked ~ .player-shell .pin-card-${n} { display: block; }
    #sl-pin-${n}:checked ~ .player-shell .pin-hotspot-${n},
    #sl-pin-${n}:checked ~ .player-shell .chapter-pill-${n} {
      background: var(--accent);
      color: var(--accent-ink);
      border-color: var(--accent);
    }
    #sl-pin-${n}:focus-visible ~ .player-shell label[for="sl-pin-${n}"] {
      outline: 3px solid var(--focus);
      outline-offset: 2px;
    }`;
    })
    .join("\n");

  const allLangCodes = ["en", ...normalizedEditions.map((e) => e.code)];
  const dynamicLangRules = allLangCodes
    .map(
      (code) => `    #sl-lang-${code}:checked ~ .player-shell .lang-panel-${code} { display: block; }
    #sl-lang-${code}:checked ~ .player-shell label[for="sl-lang-${code}"] {
      background: var(--accent);
      color: var(--accent-ink);
      border-color: var(--accent);
    }
    #sl-lang-${code}:focus-visible ~ .player-shell label[for="sl-lang-${code}"] {
      outline: 3px solid var(--focus);
      outline-offset: 2px;
    }`,
    )
    .join("\n");

  const stageW =
    typeof payload.aspectWidth === "number" &&
    Number.isFinite(payload.aspectWidth) &&
    payload.aspectWidth > 0
      ? Math.round(Math.min(4096, Math.max(100, payload.aspectWidth)))
      : 1600;
  const stageH =
    typeof payload.aspectHeight === "number" &&
    Number.isFinite(payload.aspectHeight) &&
    payload.aspectHeight > 0
      ? Math.round(Math.min(4096, Math.max(100, payload.aspectHeight)))
      : 900;
  const minStageDim = Math.min(stageW, stageH);
  const spotlightStrokeW = Math.max(2, Math.round((minStageDim / 900) * 3));

  // Interactive spotlight SVG overlay + clickable 44x44 pin hotspots
  const spotlightGroups = payload.pins
    .map((pin, idx) => {
      const n = idx + 1;
      const cx = Math.round(Math.min(0.95, Math.max(0.05, pin.x)) * stageW);
      const cy = Math.round(Math.min(0.95, Math.max(0.05, pin.y)) * stageH);
      const rNorm =
        typeof pin.radius === "number" && Number.isFinite(pin.radius)
          ? Math.min(0.24, Math.max(0.08, pin.radius))
          : 0.13;
      const rPx = Math.round(rNorm * minStageDim);
      return `<g class="spot-g spot-g-${n}">
          <defs>
            <mask id="spot-mask-${n}">
              <rect width="${stageW}" height="${stageH}" fill="#ffffff" />
              <circle cx="${cx}" cy="${cy}" r="${rPx}" fill="#000000" />
            </mask>
          </defs>
          <rect width="${stageW}" height="${stageH}" fill="#000000" fill-opacity="0.42" mask="url(#spot-mask-${n})" />
          <circle cx="${cx}" cy="${cy}" r="${rPx}" fill="none" stroke="#74b3ff" stroke-width="${spotlightStrokeW}" stroke-dasharray="10 8" />
        </g>`;
    })
    .join("\n        ");

  const hotspotLabels = payload.pins
    .map((pin, idx) => {
      const n = idx + 1;
      return `<label for="sl-pin-${n}" class="pin-hotspot pin-hotspot-${n}" style="left: ${clampCoordPct(
        pin.x,
      )}; top: ${clampCoordPct(pin.y)};"><span aria-hidden="true">${pin.index}</span><span class="sr-only">Pin ${pin.index}: ${escapeHtml(
        pin.title,
      )}</span></label>`;
    })
    .join("\n      ");

  const visualBlock = safeImageSrc
    ? `<figure>
      <div class="stage-frame player-stage">
        <img src="${escapeHtml(safeImageSrc)}" alt="${safeAlt}" width="${stageW}" height="${stageH}">
        ${
          payload.pins.length > 0
            ? `<svg class="spot-overlay" viewBox="0 0 ${stageW} ${stageH}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        ${spotlightGroups}
        </svg>
      ${hotspotLabels}`
            : ""
        }
      </div>
      <figcaption>${safeAlt}${safeAttribution ? ` — ${safeAttribution}` : ""}</figcaption>
    </figure>`
    : "";

  // Interactive Toolbar (Language switcher + Accessibility Toggles)
  const toolbarBlock = `<nav class="player-toolbar" aria-label="Interactive player controls">
      <div class="toolbar-group" role="group" aria-label="Language edition">
        <label for="sl-lang-en" class="ctrl-pill">English</label>${normalizedEditions
          .map(
            (ed) =>
              `\n        <label for="sl-lang-${ed.code}" class="ctrl-pill">${escapeHtml(ed.label)}</label>`,
          )
          .join("")}
      </div>
      <div class="toolbar-group" role="group" aria-label="Display accessibility">
        <label for="sl-theater" class="ctrl-pill">Theater Mode (21:1)</label>
        <label for="sl-large" class="ctrl-pill">Large Print (24px)</label>
      </div>
    </nav>`;

  // Chapter strip + active pin reader cards
  const chapterStrip =
    payload.pins.length > 0
      ? `<nav class="chapter-strip" aria-label="Spatial pin selector">
      ${payload.pins
        .map(
          (pin, idx) =>
            `<label for="sl-pin-${idx + 1}" class="ctrl-pill chapter-pill-${idx + 1}">Pin ${pin.index}: ${escapeHtml(
              pin.title,
            )}</label>`,
        )
        .join("\n      ")}
    </nav>`
      : "";

  const activePinCards =
    payload.pins.length > 0
      ? `<section class="pin-reader-region" aria-labelledby="active-pin-heading">
      <h2 id="active-pin-heading">Interactive Pin Reader</h2>
      ${payload.pins
        .map((pin, idx) => {
          const n = idx + 1;
          const coords = `${Math.round(pin.x * 100)}%, ${Math.round(pin.y * 100)}%`;
          const englishSummary = pin.annotation
            ? `<p><strong>Accepted ASL Annotation (${escapeHtml(pin.annotation.status)}):</strong> ${escapeHtml(
                pin.annotation.acceptedText,
              )}</p>${
                pin.annotation.gazeRefined &&
                pin.annotation.gazeRefined !== pin.annotation.glanceDraft
                  ? `<p class="diff-line"><strong>Glance to Gaze Diff:</strong> ${renderDiffHtml(
                      pin.annotation.glanceDraft,
                      pin.annotation.gazeRefined,
                    )}</p>`
                  : ""
              }`
            : `<p>${escapeHtml(pin.explanation)}</p>`;

          const translatedPanels = normalizedEditions
            .map((ed) => {
              const matched = ed.edition.pinSummaries.find((s) => s.pinId === pin.id);
              const content = matched
                ? `<p><strong>${escapeHtml(matched.title)}:</strong> ${escapeHtml(matched.text)}</p>`
                : `<p>${escapeHtml(pin.annotation?.acceptedText ?? pin.explanation)}</p>`;
              return `<div class="lang-panel lang-panel-${ed.code}" lang="${ed.code}">${content}</div>`;
            })
            .join("\n          ");

          const pinGlossaryHtml =
            pin.glossaryTerms && pin.glossaryTerms.length > 0
              ? `<ul class="chip-list">${pin.glossaryTerms
                  .map((t) => `<li>${escapeHtml(t)}</li>`)
                  .join("")}</ul>`
              : "";

          const pinThreads = threadsByPin.get(pin.id) ?? [];
          const threadHtml =
            pinThreads.length > 0
              ? `<div class="pin-threads">
            <h4>Collaborative Q&amp;A Thread</h4>
            <ol class="thread-list">
              ${pinThreads
                .map((th) => {
                  const thLang = sanitizeLangToken(th.language);
                  const roleText = formatThreadRoleLabel(th.authorRole);
                  return `<li class="thread-item" lang="${thLang}">
                <p class="thread-meta"><span class="role-badge">${roleText}</span> <strong>${escapeHtml(
                    th.authorLabel,
                  )}</strong>${th.slgSigned ? ' <span class="role-badge">Signed on Avatar</span>' : ""}${
                    th.createdAtIso ? ` <span class="tabular">${escapeHtml(th.createdAtIso)}</span>` : ""
                  }</p>
                <p class="thread-body">${escapeHtml(th.bodyText)}</p>
              </li>`;
                })
                .join("\n              ")}
            </ol>
          </div>`
              : "";

          return `<article class="pin-card pin-card-${n}">
        <div class="pin-card-head">
          <h3>Pin ${pin.index}: ${escapeHtml(pin.title)}</h3>
          <span class="tabular coords-tag">${coords}</span>
        </div>
        <div class="lang-panel lang-panel-en" lang="en">${englishSummary}</div>
        ${translatedPanels}
        ${pinGlossaryHtml}
        ${threadHtml}
      </article>`;
        })
        .join("\n      ")}
    </section>`
      : "";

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
                  pin.annotation.gazeRefined,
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
      <dd>${escapeHtml(pin.annotation?.acceptedText ?? pin.explanation)}</dd>`,
    )
    .join("\n      ");

  const translationSections = (payload.translations ?? [])
    .map((edition, idx) => {
      const edLang = SAFE_LANG_TAG_RE.test(edition.languageCode) ? edition.languageCode : "en";
      const headingId = `edition-${idx}-${edLang}`;
      const listItems = edition.pinSummaries
        .map(
          (item) =>
            `<li><strong>${escapeHtml(item.title)}:</strong> ${escapeHtml(item.text)}</li>`,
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

  const linearThreadsSection =
    allThreads.length > 0
      ? `<section aria-labelledby="threads-archive-heading">
      <h2 id="threads-archive-heading">Collaborative Q&amp;A Transcript Archive</h2>
      <ol class="thread-list">
        ${allThreads
          .map((th) => {
            const thLang = sanitizeLangToken(th.language);
            return `<li class="thread-item" lang="${thLang}"><strong>${formatThreadRoleLabel(
              th.authorRole,
            )} (${escapeHtml(th.authorLabel)}):</strong> ${escapeHtml(th.bodyText)}</li>`;
          })
          .join("\n        ")}
      </ol>
    </section>`
      : "";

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
      --stage: #11161f;
      --ink: #1d1d1f;
      --muted: #333333;
      --accent: #005bb5;
      --accent-ink: #ffffff;
      --focus: #005bb5;
      --hairline: #d4d8df;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #090b10;
        --surface: #141923;
        --stage: #11161f;
        --ink: #f4f6fb;
        --muted: #c2cad8;
        --accent: #74b3ff;
        --accent-ink: #06111f;
        --focus: #74b3ff;
        --hairline: #293347;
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
    .sr-input {
      position: fixed;
      top: 0;
      left: 0;
      width: 1px;
      height: 1px;
      margin: 0;
      padding: 0;
      border: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .player-shell {
      min-height: 100vh;
      background: var(--bg);
      color: var(--ink);
    }
    .skip-link {
      position: absolute;
      left: -9999px;
      top: 0;
      padding: 12px 17px;
      background: var(--accent);
      color: var(--accent-ink);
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
    h3 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      line-height: 1.3;
    }
    h4 {
      margin: 18px 0 8px 0;
      font-size: 16px;
      font-weight: 600;
    }
    .meta {
      margin: 0;
      color: var(--muted);
      font-size: 14px;
    }
    .player-toolbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 12px;
      margin-top: 16px;
    }
    .toolbar-group {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .ctrl-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      padding: 8px 14px;
      border: 1px solid var(--hairline);
      border-radius: 9999px;
      background: var(--surface);
      color: var(--ink);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .chapter-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 16px 0;
    }
    figure {
      margin: 24px 0;
    }
    .stage-frame {
      position: relative;
      background: var(--stage);
      border: 1px solid var(--hairline);
      overflow: hidden;
    }
    .stage-frame img {
      display: block;
      width: 100%;
      height: auto;
    }
    .spot-overlay {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
    .spot-g {
      display: none;
    }
    .pin-hotspot {
      position: absolute;
      transform: translate(-50%, -50%);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 44px;
      min-height: 44px;
      padding: 0 10px;
      border-radius: 9999px;
      border: 2px solid #ffffff;
      background: #141923;
      color: #ffffff;
      font-size: 15px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }
    figcaption {
      margin-top: 8px;
      font-size: 14px;
      color: var(--muted);
    }
    .pin-card {
      display: none;
      padding: 20px;
      border: 1px solid var(--hairline);
      border-radius: 12px;
      background: var(--surface);
    }
    .pin-card-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      margin-bottom: 12px;
    }
    .coords-tag {
      font-size: 14px;
      color: var(--muted);
    }
    .lang-panel {
      display: none;
    }
    .pin-threads {
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px solid var(--hairline);
    }
    .thread-list {
      margin: 8px 0 0 0;
      padding-left: 20px;
    }
    .thread-item {
      margin-bottom: 10px;
    }
    .thread-meta {
      margin: 0 0 4px 0;
      font-size: 14px;
      color: var(--muted);
    }
    .thread-body {
      margin: 0;
    }
    .role-badge {
      display: inline-block;
      padding: 2px 8px;
      border: 1px solid var(--hairline);
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 600;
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
      margin: 12px 0 0 0;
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
    #sl-theater:checked ~ .player-shell {
      --bg: #000000;
      --surface: #000000;
      --stage: #000000;
      --ink: #ffffff;
      --muted: #ffffff;
      --accent: #74b3ff;
      --accent-ink: #06111f;
      --focus: #74b3ff;
      --hairline: #ffffff;
      background: #000000;
      color: #ffffff;
    }
    #sl-theater:checked ~ .player-shell label[for="sl-theater"],
    #sl-large:checked ~ .player-shell label[for="sl-large"] {
      background: var(--accent);
      color: var(--accent-ink);
      border-color: var(--accent);
    }
    #sl-theater:focus-visible ~ .player-shell label[for="sl-theater"],
    #sl-large:focus-visible ~ .player-shell label[for="sl-large"] {
      outline: 3px solid var(--focus);
      outline-offset: 2px;
    }
    #sl-large:checked ~ .player-shell {
      font-size: 24px;
      line-height: 1.5;
    }
${dynamicPinRules}
${dynamicLangRules}
    @media (prefers-reduced-motion: reduce) {
      * {
        animation-duration: 0ms !important;
        transition-duration: 0ms !important;
      }
    }
  </style>
</head>
<body>
  ${pinRadioInputs}
  ${langRadioInputs}
  ${toggleInputs}
  <div class="player-shell">
    <a href="#main-content" class="skip-link">Skip to main content</a>
    <header>
      <h1>${safeTitle}</h1>
      <p class="meta">Sightline Interactive Offline Spatial ASL Player${
        safeExportedAt ? ` | Exported ${safeExportedAt}` : ""
      }</p>
      ${toolbarBlock}
    </header>
    <main id="main-content" tabindex="-1">
      ${visualBlock}
      ${chapterStrip}
      ${activePinCards}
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
      ${linearThreadsSection}
      ${translationSections}
      ${audioSection}
    </main>
    <footer>
      <p>Offline-ready Sightline spatial archive. Visual diagram, interactive CSS spotlights, coordinates, transcripts, Q&amp;A threads, and optional audio are embedded with zero external scripts or CDNs.</p>
      <p>Intended for educational, architectural, and civic visual explanation; not for medical diagnostics, emergency triage, life-critical equipment, lending, or law-enforcement decisions.</p>
    </footer>
  </div>
</body>
</html>`;
}

export function triggerBrowserDownload(
  content: Blob | string,
  filename: string,
  mimeType: string = "text/plain;charset=utf-8",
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
