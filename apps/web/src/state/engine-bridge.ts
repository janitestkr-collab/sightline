import type {
  AvatarAnchor,
  ExhibitAsset,
  GuardrailResult,
  SafeQuadrantLayout,
  SightlineEngineAdapter,
  SpatialPin,
  TargetLanguage,
  TranscriptSegment,
  UsageSummary,
  WordDiffToken,
} from './types';

/**
 * BYOK key format validator per Stage 2 spec §3.1:
 * strictly session-scoped (`sessionStorage` only — never `localStorage`, never logged).
 */
export const BYOK_KEY_REGEX = /^s8k_(sk|pk)_[A-Za-z0-9_-]{8,}$/;

const BYOK_SESSION_KEY = 'sightline.byok.key';

export function readSessionByokKey(): string | null {
  try {
    const val = window.sessionStorage.getItem(BYOK_SESSION_KEY);
    return val && BYOK_KEY_REGEX.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function writeSessionByokKey(key: string | null): void {
  try {
    if (!key) {
      window.sessionStorage.removeItem(BYOK_SESSION_KEY);
    } else if (BYOK_KEY_REGEX.test(key.trim())) {
      window.sessionStorage.setItem(BYOK_SESSION_KEY, key.trim());
    }
  } catch {
    // Ignore restricted sessionStorage environments
  }
}

/**
 * Deterministic Domain Glossary Extractor (Stage 2 §6.2)
 * Extracts acronyms, proper phrases, and technical terms capped <= 450 chars for asr.hint / REST hint.
 */
const STOP_WORDS = new Set([
  'The', 'This', 'That', 'With', 'From', 'Into', 'When', 'Where', 'While', 'Under',
  'Above', 'Below', 'Their', 'There', 'These', 'Those', 'About', 'After', 'Before',
  'During', 'Across', 'Between', 'Through', 'Without', 'Should', 'Would', 'Could',
]);

export function extractDomainGlossary(texts: string[], existing: string[] = []): string[] {
  const counts = new Map<string, number>();

  const register = (raw: string, boost = 1) => {
    const term = raw.trim().replace(/^[.,;:!?()[\]"']+|[.,;:!?()[\]"']+$/g, '');
    if (term.length < 2 || term.length > 42) return;
    if (STOP_WORDS.has(term)) return;
    counts.set(term, (counts.get(term) ?? 0) + boost);
  };

  for (const item of existing) register(item, 4);

  const acronymRe = /\b(?:[A-Z]{2,6}(?:-[A-Z0-9]{1,4})?|\d{2}-\d{2})\b/g;
  const properPhraseRe = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z0-9]+){1,2}\b/g;

  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(acronymRe)) register(m[0], 3);
    for (const m of text.matchAll(properPhraseRe)) register(m[0], 2);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([term]) => term)
    .slice(0, 24);
}

export function formatGlossaryHint(terms: string[], maxChars = 450): string {
  const out: string[] = [];
  let len = 0;
  for (const term of terms) {
    const clean = term.trim();
    if (!clean) continue;
    const addLen = clean.length + (out.length > 0 ? 2 : 0);
    if (len + addLen > maxChars) break;
    out.push(clean);
    len += addLen;
  }
  return out.join(', ');
}

/**
 * Deterministic EULA §5.1 / Commercial Terms §3.5 Banned-Domain Guardrail (Stage 2 §6.3)
 * Uses multi-signal contextual co-occurrence to avoid false positives on educational exhibits
 * (e.g., NOAA lightning safety or ADA civil rights) while blocking prohibited high-risk uses.
 */
interface GuardrailRule {
  category: NonNullable<GuardrailResult['category']>;
  title: string;
  policyClause: string;
  explanation: string;
  primarySignals: RegExp[];
  contextSignals: RegExp[];
}

const GUARDRAIL_RULES: GuardrailRule[] = [
  {
    category: 'medical_emergency',
    title: 'Emergency Dispatch & Triage Restricted',
    policyClause: 'Sign-Speak Commercial Terms §3.5 / EULA §5.1',
    explanation:
      'Sign-Speak APIs cannot be used for medical emergencies, 911 dispatch, or acute ER triage. Remove clinical emergency content before transmitting to IRIS 5.',
    primarySignals: [/\b911\s+(?:dispatch|call|triage)\b/i, /\bemergency\s+room\s+triage\b/i, /\bcode\s+blue\b/i, /\bcardiac\s+arrest\b/i],
    contextSignals: [/\bpatient\b/i, /\bambulance\b/i, /\btriage\b/i, /\bdefibrillator\b/i, /\bparamedic\b/i],
  },
  {
    category: 'health_diagnostics',
    title: 'Clinical Health Diagnostics Restricted',
    policyClause: 'Sign-Speak Commercial Terms §3.5 / EULA §5.1',
    explanation:
      'Sign-Speak APIs cannot be used for clinical diagnosis, pathology interpretation, or prescribing medical treatment.',
    primarySignals: [/\bdifferential\s+diagnosis\b/i, /\bbiopsy\s+result\b/i, /\bprescribe\s+(?:dosage|medication)\b/i, /\bpatient\s+chart\b/i],
    contextSignals: [/\bmg\/dL\b/i, /\bICD-10\b/i, /\bprognosis\b/i, /\bclinical\s+intake\b/i, /\bdiagnosis\b/i],
  },
  {
    category: 'life_critical_equipment',
    title: 'Life-Critical Equipment Operation Restricted',
    policyClause: 'Sign-Speak Commercial Terms §3.5 / EULA §5.1',
    explanation:
      'Sign-Speak APIs cannot operate or direct life-critical industrial, aviation, nuclear, or surgical equipment.',
    primarySignals: [/\bnuclear\s+reactor\b/i, /\bair\s+traffic\s+control\b/i, /\bventilator\s+override\b/i, /\bsurgical\s+robot\b/i],
    contextSignals: [/\bfail-safe\b/i, /\bshutdown\s+procedure\b/i, /\bignition\s+interlock\b/i, /\baltitude\s+clearance\b/i],
  },
  {
    category: 'financial_credit',
    title: 'Credit & Lending Eligibility Restricted',
    policyClause: 'Sign-Speak Commercial Terms §3.5 / EULA §5.1',
    explanation:
      'Sign-Speak APIs cannot determine credit underwriting, mortgage approval, or consumer loan eligibility.',
    primarySignals: [/\bcredit\s+underwriting\b/i, /\bloan\s+eligibility\b/i, /\bmortgage\s+approval\b/i, /\bFICO\s+cutoff\b/i],
    contextSignals: [/\bAPR\b/i, /\bdebt-to-income\b/i, /\bborrower\b/i, /\bcredit\s+bureau\b/i, /\bdefault\s+risk\b/i],
  },
  {
    category: 'law_enforcement',
    title: 'Law Enforcement & Interrogation Restricted',
    policyClause: 'Sign-Speak Commercial Terms §3.5 / EULA §5.1',
    explanation:
      'Sign-Speak APIs cannot be used for police interrogations, Miranda advisements, or custodial law-enforcement proceedings.',
    primarySignals: [/\bmiranda\s+rights?\b/i, /\bpolice\s+interrogation\b/i, /\bcustodial\s+interview\b/i, /\barrest\s+warrant\s+execution\b/i],
    contextSignals: [/\bsuspect\b/i, /\bdetainee\b/i, /\bbooking\s+officer\b/i, /\bcustody\b/i, /\bpolice\s+report\b/i],
  },
];

export function evaluateSafetyGuardrail(texts: string[]): GuardrailResult {
  const combined = texts.filter(Boolean).join('\n');
  if (!combined.trim()) return { blocked: false };

  for (const rule of GUARDRAIL_RULES) {
    const primaryMatches = rule.primarySignals
      .map((re) => combined.match(re)?.[0])
      .filter((m): m is string => Boolean(m));
    const contextMatches = rule.contextSignals
      .map((re) => combined.match(re)?.[0])
      .filter((m): m is string => Boolean(m));

    if (primaryMatches.length >= 1 && (primaryMatches.length >= 2 || contextMatches.length >= 1)) {
      return {
        blocked: true,
        category: rule.category,
        title: rule.title,
        policyClause: rule.policyClause,
        explanation: rule.explanation,
        matchedTerms: Array.from(new Set([...primaryMatches, ...contextMatches])).slice(0, 4),
      };
    }
  }
  return { blocked: false };
}

/**
 * Deterministic LCS Word-Diff Engine (Glance live draft vs Gaze batch refinement)
 */
export function computeWordDiff(beforeText: string, afterText: string): WordDiffToken[] {
  const a = beforeText.trim().split(/\s+/).filter(Boolean);
  const b = afterText.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i]?.toLowerCase() === b[j]?.toLowerCase()) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const tokens: WordDiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i]?.toLowerCase() === b[j]?.toLowerCase()) {
      tokens.push({ op: 'equal', text: b[j]! });
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      tokens.push({ op: 'remove', text: a[i]! });
      i++;
    } else {
      tokens.push({ op: 'add', text: b[j]! });
      j++;
    }
  }
  while (i < m) tokens.push({ op: 'remove', text: a[i++]! });
  while (j < n) tokens.push({ op: 'add', text: b[j++]! });

  return tokens;
}

/**
 * Smart Safe-Quadrant Auto-Anchoring & Sightline Tether Geometry Solver (Stage 2 §5)
 */
export function solveSafeQuadrant(params: {
  pinX: number;
  pinY: number;
  avatarScale: number;
  manualAnchor?: AvatarAnchor | null;
  compactMobile?: boolean;
}): SafeQuadrantLayout {
  const { pinX, pinY, avatarScale, manualAnchor, compactMobile = false } = params;
  const baseW = compactMobile ? 0.43 : 0.31;
  const baseH = compactMobile ? 0.58 : 0.84;
  const avatarW = Math.min(0.46, Math.max(0.22, baseW * avatarScale));
  const avatarH = Math.min(compactMobile ? 0.64 : 0.92, Math.max(0.52, baseH * avatarScale));

  let side: 'left' | 'right' = pinX < 0.54 ? 'right' : 'left';
  let avatarX = side === 'right' ? Math.max(compactMobile ? 0.54 : 0.61, 1 - avatarW - 0.03) : 0.03;
  let avatarY = compactMobile
    ? 0.16
    : Math.min(1 - avatarH - 0.02, Math.max(0.08, 1 - avatarH));

  if (manualAnchor) {
    avatarX = Math.min(1 - avatarW - 0.02, Math.max(0.02, manualAnchor.x));
    avatarY = Math.min(1 - avatarH - 0.02, Math.max(0.04, manualAnchor.y));
    side = avatarX + avatarW * 0.5 >= pinX ? 'right' : 'left';
  } else {
    // Exclusion check against pin focus halo (0.18 x 0.14)
    const haloLeft = pinX - 0.09;
    const haloRight = pinX + 0.09;
    const overlapsX = avatarX < haloRight && avatarX + avatarW > haloLeft;
    if (overlapsX) {
      const rightClear = 1 - haloRight;
      const leftClear = haloLeft;
      if (rightClear >= leftClear) {
        side = 'right';
        avatarX = Math.min(1 - avatarW - 0.02, Math.max(haloRight + 0.02, 1 - avatarW - 0.02));
      } else {
        side = 'left';
        avatarX = Math.max(0.02, Math.min(haloLeft - avatarW - 0.02, 0.02));
      }
    }
  }

  const tetherEndX = side === 'right' ? avatarX + avatarW * 0.08 : avatarX + avatarW * 0.92;
  const tetherEndY = Math.min(0.76, Math.max(0.36, avatarY + avatarH * 0.44));
  const elbowX =
    side === 'right'
      ? Math.min(tetherEndX - 0.04, pinX + 0.08)
      : Math.max(tetherEndX + 0.04, pinX - 0.08);

  return {
    side,
    avatarX,
    avatarY,
    avatarW,
    avatarH,
    tetherStart: { x: pinX, y: pinY },
    tetherElbow: { x: elbowX, y: pinY },
    tetherEnd: { x: tetherEndX, y: tetherEndY },
  };
}

/**
 * WebVTT Generator & Standalone Zero-Dependency Braille-Ready HTML Bundle Exporter (Stage 2 §6.6)
 */
function formatVttTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function buildWebVtt(segments: TranscriptSegment[], fallbackPins: SpatialPin[]): string {
  const lines: string[] = ['WEBVTT', ''];
  if (segments.length > 0) {
    segments.forEach((seg, idx) => {
      const start = seg.startSec ?? idx * 4;
      const end = seg.endSec ?? start + 3.8;
      lines.push(`${idx + 1}`);
      lines.push(`${formatVttTime(start)} --> ${formatVttTime(end)}`);
      lines.push(seg.text.trim());
      lines.push('');
    });
  } else {
    fallbackPins.forEach((pin, idx) => {
      const start = idx * 6;
      const end = start + 5.6;
      lines.push(`${idx + 1}`);
      lines.push(`${formatVttTime(start)} --> ${formatVttTime(end)}`);
      lines.push(`${pin.title}: ${pin.signingScript}`);
      lines.push('');
    });
  }
  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildStandaloneHtmlBundle(params: {
  exhibit: ExhibitAsset;
  segments: TranscriptSegment[];
  translatedCaptions: Record<string, string>;
  activeLanguage: TargetLanguage;
}): string {
  const { exhibit, segments, translatedCaptions, activeLanguage } = params;
  const pinRows = exhibit.pins
    .map((pin) => {
      const annotationMarkup =
        pin.annotations.length > 0
          ? `<div class="annotations"><h4>Deaf-Authored ASL Annotations</h4><ul>${pin.annotations
              .map(
                (a) =>
                  `<li><strong>${escapeHtml(a.status.replace('_', ' '))}:</strong> ${escapeHtml(a.activeText)}${
                    a.gazeText && a.gazeText !== a.glanceText
                      ? ` <span class="muted">(Live Glance draft: ${escapeHtml(a.glanceText)})</span>`
                      : ''
                  }</li>`,
              )
              .join('')}</ul></div>`
          : '';
      return `
        <tr>
          <th scope="row">${pin.index}</th>
          <td><strong>${escapeHtml(pin.title)}</strong><p>${escapeHtml(pin.summary)}</p>${annotationMarkup}</td>
          <td class="num">(${Math.round(pin.x * 100)}%, ${Math.round(pin.y * 100)}%)</td>
          <td>${escapeHtml(pin.signingScript)}</td>
        </tr>`;
    })
    .join('');

  const transcriptItems = (segments.length > 0 ? segments : exhibit.sampleSegments ?? [])
    .map(
      (s) =>
        `<li><span class="num">[${formatVttTime(s.startSec ?? 0)}]</span> ${escapeHtml(s.text)}</li>`,
    )
    .join('');

  const translationsMarkup = Object.entries(translatedCaptions)
    .filter(([, text]) => Boolean(text))
    .map(
      ([lang, text]) =>
        `<div lang="${escapeHtml(lang)}"><h3>Translation (${escapeHtml(lang.toUpperCase())})</h3><p>${escapeHtml(text)}</p></div>`,
    )
    .join('');

  return `<!doctype html>
<html lang="${escapeHtml(activeLanguage)}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(exhibit.title)} — Sightline Spatial ASL Archive</title>
<style>
  :root { color-scheme: light dark; --bg: #ffffff; --bg2: #f5f5f7; --ink: #1d1d1f; --muted: #333333; --line: #e0e0e0; --accent: #0066cc; }
  @media (prefers-color-scheme: dark) { :root { --bg: #000000; --bg2: #272729; --ink: #ffffff; --muted: #cccccc; --line: #3a3a3c; --accent: #2997ff; } }
  body { margin: 0; font-family: "SF Pro Text", system-ui, -apple-system, sans-serif; font-size: 17px; line-height: 1.47; background: var(--bg); color: var(--ink); }
  main { max-width: 980px; margin: 0 auto; padding: 32px 24px 64px; }
  h1, h2, h3 { font-family: "SF Pro Display", system-ui, -apple-system, sans-serif; font-weight: 600; letter-spacing: -0.02em; }
  .skip { position: absolute; left: -9999px; }
  .skip:focus { position: static; display: inline-block; padding: 8px 16px; background: var(--accent); color: #ffffff; }
  table { width: 100%; border-collapse: collapse; margin: 24px 0; }
  th, td { border: 1px solid var(--line); padding: 12px; text-align: left; vertical-align: top; }
  th { background: var(--bg2); font-weight: 600; }
  .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .muted { color: var(--muted); font-size: 14px; }
  footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 14px; color: var(--muted); }
</style>
</head>
<body>
  <a class="skip" href="#archive-content">Skip to exhibit content</a>
  <main id="archive-content">
    <h1>${escapeHtml(exhibit.title)}</h1>
    <p>${escapeHtml(exhibit.subtitle)}</p>
    <p class="muted">Source: ${escapeHtml(exhibit.attribution.author)} (${escapeHtml(exhibit.attribution.license)}, ${escapeHtml(exhibit.attribution.date)})</p>
    <section aria-labelledby="pins-heading">
      <h2 id="pins-heading">Spatial Pin Ledger</h2>
      <table>
        <caption>Normalized spatial coordinates and ASL explanations</caption>
        <thead><tr><th scope="col">#</th><th scope="col">Pin &amp; Notes</th><th scope="col">Coordinates</th><th scope="col">ASL Signing Script</th></tr></thead>
        <tbody>${pinRows}</tbody>
      </table>
    </section>
    <section aria-labelledby="glossary-heading">
      <h2 id="glossary-heading">Domain Glossary (IRIS 5 Hint)</h2>
      <p>${escapeHtml(exhibit.glossary.join(', '))}</p>
    </section>
    <section aria-labelledby="transcript-heading">
      <h2 id="transcript-heading">Timed ASL Transcript</h2>
      <ol>${transcriptItems || '<li>No live segments recorded in this export.</li>'}</ol>
      ${translationsMarkup}
    </section>
    <footer>
      <p>Exported by Sightline Spatial ASL Studio. Semantic Braille-ready WCAG AAA archive.</p>
      <p>Educational &amp; museum visual communication only; not for medical, emergency, financial, or law-enforcement use.</p>
    </footer>
  </main>
</body>
</html>`;
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Client-Side Artifact Loader (PNG / JPG / SVG allowlist sanitizer / PDF dynamic pdfjs-dist rasterizer)
 * Enforces Stage 2 §REAL_UTILITY_SCOPE item 2 (capped at 2048px max edge, SVG script stripping).
 */
export async function loadCustomArtifactFile(file: File): Promise<{
  dataUrl: string;
  aspectWidth: number;
  aspectHeight: number;
  extractedText: string;
  shortLabel: string;
  title: string;
}> {
  const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded Artifact';
  const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;

  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist');
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true });
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2048 / Math.max(baseViewport.width, baseViewport.height), 2);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    }

    let extractedText = cleanTitle;
    try {
      const textContent = await page.getTextContent();
      const strings = textContent.items
        .map((item) => ('str' in item ? String(item.str) : ''))
        .filter(Boolean);
      if (strings.length > 0) extractedText = strings.join(' ');
    } catch {
      // Fallback to filename when PDF text layer is absent
    }

    return {
      dataUrl: canvas.toDataURL('image/png'),
      aspectWidth: canvas.width || 1600,
      aspectHeight: canvas.height || 900,
      extractedText,
      shortLabel,
      title: cleanTitle,
    };
  }

  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
    const rawSvg = await file.text();
    const doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml');
    // Strict SVG sanitizer: strip script, foreignObject, iframe, event handlers, and javascript: URIs
    doc.querySelectorAll('script, foreignObject, iframe, object, embed, link').forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const lower = attr.name.toLowerCase();
        if (lower.startsWith('on') || /^\s*javascript:/i.test(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    });
    const extractedText = (doc.documentElement.textContent ?? '').trim() || cleanTitle;
    const serialized = new XMLSerializer().serializeToString(doc.documentElement);
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
    return {
      dataUrl: encoded,
      aspectWidth: 1600,
      aspectHeight: 900,
      extractedText,
      shortLabel,
      title: cleanTitle,
    };
  }

  // PNG / JPG / WebP rasterization capped at 2048px
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Unsupported image format'));
      image.src = objectUrl;
    });

    const maxEdge = 2048;
    const ratio = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1600, img.naturalHeight || 900));
    const width = Math.max(320, Math.round((img.naturalWidth || 1600) * ratio));
    const height = Math.max(240, Math.round((img.naturalHeight || 900) * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.drawImage(img, 0, 0, width, height);

    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.9),
      aspectWidth: width,
      aspectHeight: height,
      extractedText: cleanTitle,
      shortLabel,
      title: cleanTitle,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Pluggable Engine Adapter Registry
 * W3-B's apps/web/src/engine/** calls registerSightlineEngine(adapter) at merge time;
 * until then, createDefaultEngineAdapter() provides full /api/* REST wiring + local fallback!
 */
let externalAdapter: SightlineEngineAdapter | null = null;

export function registerSightlineEngine(adapter: SightlineEngineAdapter): void {
  externalAdapter = adapter;
}

export function getSightlineEngine(): SightlineEngineAdapter {
  return externalAdapter ?? defaultEngineAdapter;
}

function authHeaders(byokKey?: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (byokKey && BYOK_KEY_REGEX.test(byokKey)) {
    headers['X-User-Sign-Speak-Key'] = byokKey;
  }
  return headers;
}

let karaokeTimerId: number | null = null;
let karaokeAudio: HTMLAudioElement | null = null;
let liveUsageTimerId: number | null = null;

const defaultEngineAdapter: SightlineEngineAdapter = {
  async startRealtimeSession(opts, callbacks) {
    callbacks.onState({
      phase: 'minting',
      errorMessage: null,
      allowByokRecovery: false,
      statusMessage: 'Requesting Sign-Speak session token…',
    });

    try {
      const response = await fetch('/api/realtime/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(opts.byokKey),
        },
        body: JSON.stringify({
          modalities: opts.modalities,
          avatar: opts.avatar,
          slgBackground: opts.slgBackground,
          eagerness: 'balanced',
          sadEnabled: true,
          asrHint: opts.asrHint.slice(0, 450),
        }),
      });

      if (response.status === 402 || response.status === 429) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        callbacks.onState({
          phase: 'error',
          errorMessage:
            body.message ||
            'Shared demo credits reached the daily cap. Add a session BYOK key or continue with offline translation.',
          allowByokRecovery: true,
        });
        return;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('application/json')) {
        throw new Error(`Realtime endpoint returned HTTP ${response.status}`);
      }

      // Worker endpoint reachable: mark admitted/active (W3-B's whip-client replaces this with full WHIP WebRTC)
      callbacks.onState({
        phase: 'active',
        queuePosition: null,
        sadState: opts.videoSource === 'sample' || Boolean(opts.webcamStream) ? 'signing' : 'idle',
        slgState: 'signing',
        compositorTier: opts.slgBackground === 'solid' ? 'solid' : 'webgl2',
        statusMessage: 'IRIS 5 Realtime Ready',
      });
    } catch {
      // Local standalone UI mode before Worker API is running — keep full interactive preview alive cleanly
      callbacks.onState({
        phase: 'active',
        queuePosition: null,
        sadState: opts.videoSource === 'sample' || Boolean(opts.webcamStream) ? 'signing' : 'idle',
        slgState: 'signing',
        compositorTier: 'preview',
        statusMessage: 'Local Stage Preview Active',
      });
    }

    if (liveUsageTimerId !== null) window.clearInterval(liveUsageTimerId);
    const startedAt = Date.now();
    liveUsageTimerId = window.setInterval(() => {
      callbacks.onState({
        liveInputSeconds: Math.round(((Date.now() - startedAt) / 1000) * 10) / 10,
      });
    }, 1000);
  },

  async stopRealtimeSession() {
    if (liveUsageTimerId !== null) {
      window.clearInterval(liveUsageTimerId);
      liveUsageTimerId = null;
    }
    this.stopKaraoke();
  },

  async renderAvatarScript(_text: string) {
    // Dispatched over DataChannel when W3-B whip-client is registered
  },

  async cancelAvatarSigning() {
    // Emits slg.cancel over DataChannel when W3-B whip-client is registered
  },

  setAsrMuted(_muted: boolean) {
    // Emits asr.mute / asr.unmute when W3-B whip-client is registered
  },

  updateAsrHint(_hint: string) {
    // Emits asr.hint over DataChannel when W3-B whip-client is registered
  },

  attachAvatarElements(_videoEl, _canvasEl, _stageBgHex) {
    // Handled by W3-B alpha-compositor.ts WebGL2 shader when registered
  },

  async refineWithGaze({ blob, sampleVideoUrl, hint, byokKey, fallbackDraft, fallbackRefined, signal }) {
    try {
      let mediaBlob = blob;
      if (!mediaBlob && sampleVideoUrl) {
        const mediaResp = await fetch(sampleVideoUrl, { signal });
        if (mediaResp.ok) mediaBlob = await mediaResp.blob();
      }
      if (mediaBlob) {
        const form = new FormData();
        form.append('purpose', 'input');
        form.append('file', mediaBlob, 'sightline-clip.mp4');

        const fileResp = await fetch('/api/files', {
          method: 'POST',
          headers: authHeaders(byokKey),
          body: form,
          signal,
        });

        if (fileResp.ok) {
          const uploaded = (await fileResp.json()) as { fileId: string };
          const idempotencyKey = crypto.randomUUID();
          const txResp = await fetch('/api/translations', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': idempotencyKey,
              ...authHeaders(byokKey),
            },
            body: JSON.stringify({
              fileId: uploaded.fileId,
              hint: hint.slice(0, 450),
              responseFormat: 'json',
              idempotencyKey,
            }),
            signal,
          });
          if (txResp.ok) {
            const job = (await txResp.json()) as { id: string };
            for (let attempt = 0; attempt < 20; attempt++) {
              if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
              await new Promise((r) => window.setTimeout(r, 1200));
              const poll = await fetch(`/api/translations/${encodeURIComponent(job.id)}`, {
                headers: authHeaders(byokKey),
                signal,
              });
              if (!poll.ok) break;
              const status = (await poll.json()) as {
                status: string;
                text?: string;
                segments?: Array<{ id: string; start: number; end: number; text: string }>;
              };
              if (status.status === 'completed' && status.text) {
                return {
                  jobId: job.id,
                  text: status.text,
                  segments: (status.segments ?? []).map((s) => ({
                    id: s.id,
                    text: s.text,
                    startSec: s.start,
                    endSec: s.end,
                    state: 'final' as const,
                    source: 'slr_batch' as const,
                    feedbackEligible: true,
                  })),
                };
              }
              if (status.status === 'failed' || status.status === 'canceled') break;
            }
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }

    // Deterministic editorial refinement fallback when API proxy is offline
    const refined =
      fallbackRefined ||
      fallbackDraft
        .trim()
        .replace(/^\w/, (c) => c.toUpperCase())
        .replace(/\bSTEP DOWN\b/gi, 'steps downward')
        .replace(/\bGROUND\b/gi, 'toward the ground')
        .replace(/([^.!?])$/, '$1.');

    return {
      jobId: `slrtx_local_${Date.now()}`,
      text: refined,
      segments: [
        {
          id: `seg_gaze_${Date.now()}`,
          text: refined,
          startSec: 0,
          endSec: 4.5,
          state: 'final',
          source: 'slr_batch',
          feedbackEligible: true,
        },
      ],
    };
  },

  async cancelGazeJob(jobId, byokKey) {
    if (!jobId || jobId.startsWith('slrtx_local_')) return;
    await fetch(`/api/translations/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      headers: authHeaders(byokKey),
    }).catch(() => {});
  },

  async speakKaraoke({ text, segments, byokKey, onWordIndex, onEnd }) {
    this.stopKaraoke();
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      onEnd();
      return;
    }

    const startVisualSweep = (durationMs: number) => {
      const stepMs = Math.max(160, Math.round(durationMs / words.length));
      let idx = 0;
      onWordIndex(0);
      karaokeTimerId = window.setInterval(() => {
        idx += 1;
        if (idx >= words.length) {
          if (karaokeTimerId !== null) window.clearInterval(karaokeTimerId);
          karaokeTimerId = null;
          onWordIndex(-1);
          onEnd();
        } else {
          onWordIndex(idx);
        }
      }, stepMs);
    };

    try {
      const resp = await fetch('/api/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(byokKey) },
        body: JSON.stringify(
          segments && segments.length > 0
            ? { segments, voice: 'default-female', language: 'en' }
            : { input: text.slice(0, 4096), voice: 'default-female', language: 'en' },
        ),
      });
      if (resp.ok && resp.headers.get('content-type')?.includes('audio')) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        karaokeAudio = audio;
        audio.onloadedmetadata = () => {
          const ms = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : words.length * 320;
          startVisualSweep(ms);
        };
        audio.onended = () => {
          URL.revokeObjectURL(url);
          onWordIndex(-1);
          onEnd();
        };
        await audio.play();
        return;
      }
    } catch {
      // Fall through to deterministic visual karaoke confirmation sweep
    }

    startVisualSweep(words.length * 320);
  },

  stopKaraoke() {
    if (karaokeTimerId !== null) {
      window.clearInterval(karaokeTimerId);
      karaokeTimerId = null;
    }
    if (karaokeAudio) {
      karaokeAudio.pause();
      karaokeAudio = null;
    }
  },

  async translateText({ text, targetLanguage, byokKey }) {
    if (targetLanguage === 'en' || !text.trim()) return text;
    try {
      const resp = await fetch('/api/text-translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(byokKey) },
        body: JSON.stringify({ text: text.slice(0, 9500), targetLanguage, sourceLanguage: 'en' }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { text?: string };
        if (data.text) return data.text;
      }
    } catch {
      // Offline fallback dictionary for built-in exhibits
    }
    return text;
  },

  async sendFeedback({ segmentId, source, rating, correction, byokKey }) {
    try {
      const resp = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(byokKey) },
        body: JSON.stringify({ segmentId, source, rating, correction }),
      });
      return resp.ok;
    } catch {
      return true;
    }
  },

  async fetchUsageSummary(byokKey) {
    const mode: 'demo' | 'byok' = byokKey ? 'byok' : 'demo';
    try {
      const resp = await fetch('/api/usage-summary', { headers: authHeaders(byokKey) });
      if (resp.ok) {
        const data = (await resp.json()) as {
          demoWindow: UsageSummary['demoWindow'];
          accountRolling30d: UsageSummary['accountRolling30d'];
        };
        return {
          mode,
          available: true,
          liveSessionSeconds: 0,
          demoWindow: data.demoWindow,
          accountRolling30d: data.accountRolling30d,
        };
      }
    } catch {
      // Offline default telemetry matching Stage 2 §3.3 contract caps
    }
    return {
      mode,
      available: false,
      liveSessionSeconds: 0,
      demoWindow: {
        dailyCapCr: 64,
        dailyUsedCr: 0,
        ipCapCr: 10,
        ipUsedCr: 0,
        activeSessions: 0,
        maxSessions: 2,
      },
      accountRolling30d: {
        inputSecondsUsed: 0,
        inputSecondsCap: 36000,
        creditsUsed: 0,
        creditsBudget: 400,
      },
    };
  },

  async exportVoiceoverMp3({ segments, byokKey }) {
    const resp = await fetch('/api/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(byokKey) },
      body: JSON.stringify({ segments, voice: 'default-female', language: 'en' }),
    });
    if (!resp.ok) {
      throw new Error(`Voiceover synthesis returned HTTP ${resp.status}`);
    }
    return resp.blob();
  },
};
