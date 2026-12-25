import { DEMO_BUDGET_POLICY } from "./constants.js";

export interface GlossaryPinInput {
  title?: string;
  description?: string;
  glossaryTerms?: string[];
}

export interface GlossaryExtractionInput {
  title?: string;
  texts?: string[];
  pins?: GlossaryPinInput[];
  extraTerms?: string[];
  maxLength?: number;
}

export interface GlossaryExtractionResult {
  terms: string[];
  hint: string;
  truncated: boolean;
}

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "before",
  "after",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "has",
  "have",
  "here",
  "how",
  "in",
  "into",
  "is",
  "it",
  "its",
  "may",
  "more",
  "no",
  "not",
  "of",
  "on",
  "or",
  "our",
  "out",
  "over",
  "that",
  "the",
  "their",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "under",
  "up",
  "us",
  "use",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "why",
  "will",
  "with",
  "you",
  "your",
  "follow",
  "stay",
  "wait",
  "click",
  "diagram",
  "exhibit",
  "slide",
  "chapter",
  "section",
  "note",
  "notes",
  "pins",
  "pin",
]);

interface CandidateMeta {
  canonical: string;
  explicit: boolean;
  isAcronymOrCode: boolean;
  isMultiWord: boolean;
  count: number;
  firstIndex: number;
}

function cleanTerm(raw: string): string {
  return raw
    .trim()
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/[^A-Za-z0-9)]+$/, "")
    .replace(/\s+/g, " ");
}

function isAcronymToken(term: string): boolean {
  return /^[A-Z][A-Z0-9-]{1,11}$/.test(term) && /[A-Z]{2}/.test(term);
}

function isNumericCode(term: string): boolean {
  return /^\d{1,4}-\d{1,4}$/.test(term) || /^Title\s+[IVX]+$/i.test(term);
}

function choosePreferredCasing(existing: string, incoming: string): string {
  const existingUpper = (existing.match(/[A-Z]/g) ?? []).length;
  const incomingUpper = (incoming.match(/[A-Z]/g) ?? []).length;
  if (incomingUpper > existingUpper) {
    return incoming;
  }
  return existing;
}

function addCandidate(
  map: Map<string, CandidateMeta>,
  raw: string,
  options: { explicit: boolean; orderRef: { next: number } },
): void {
  const cleaned = cleanTerm(raw);
  if (cleaned.length < 2 || cleaned.length > 64) {
    return;
  }
  const key = cleaned.toLowerCase();
  if (!options.explicit && STOPWORDS.has(key)) {
    return;
  }
  // Ignore pure 4-digit years unless explicitly provided
  if (!options.explicit && /^\d{4}$/.test(cleaned)) {
    return;
  }

  const existing = map.get(key);
  if (existing) {
    existing.count += 1;
    if (options.explicit) {
      existing.explicit = true;
      existing.canonical = cleaned;
    } else if (!existing.explicit) {
      existing.canonical = choosePreferredCasing(existing.canonical, cleaned);
    }
    return;
  }

  map.set(key, {
    canonical: cleaned,
    explicit: options.explicit,
    isAcronymOrCode: isAcronymToken(cleaned) || isNumericCode(cleaned),
    isMultiWord: cleaned.includes(" "),
    count: 1,
    firstIndex: options.orderRef.next++,
  });
}

function extractFromText(
  text: string,
  map: Map<string, CandidateMeta>,
  orderRef: { next: number },
): void {
  if (!text.trim()) {
    return;
  }

  // 1. Legal / statutory Title Roman numerals (e.g., "Title II", "Title III")
  for (const match of text.matchAll(/\bTitle\s+[IVX]{1,4}\b/g)) {
    addCandidate(map, match[0], { explicit: false, orderRef });
  }

  // 2. Numeric hyphenated codes (e.g., "30-30")
  for (const match of text.matchAll(/\b\d{1,4}-\d{1,4}\b/g)) {
    addCandidate(map, match[0], { explicit: false, orderRef });
  }

  // 3. Acronyms & hyphenated uppercase identifiers (e.g., "NOAA", "NWS", "ADA", "C-SPAN", "USB-C", "DHH")
  for (const match of text.matchAll(/\b(?:[A-Z]-[A-Z0-9]{2,}|[A-Z]{2,}(?:-[A-Z0-9]+)*)\b/g)) {
    addCandidate(map, match[0], { explicit: false, orderRef });
  }

  // 4. CamelCase / mixed technical identifiers (e.g., "DeafSpace", "WebGL2")
  for (const match of text.matchAll(/\b[A-Z][a-z]+[A-Z][A-Za-z0-9]*\b/g)) {
    addCandidate(map, match[0], { explicit: false, orderRef });
  }

  // 5. Multi-word Title Case / proper noun phrases (2 to 4 words, allowing hyphenated surnames)
  const phraseRegex =
    /\b(?:[A-Z][a-z]+(?:-[A-Z][a-z]+)?)(?:\s+(?:[A-Z][a-z]+(?:-[A-Z][a-z]+)?)){1,3}\b/g;
  for (const match of text.matchAll(phraseRegex)) {
    const phrase = match[0];
    // Strip leading generic sentence-starter words like "The Oval Office" -> "Oval Office"
    const words = phrase.split(/\s+/);
    while (words.length > 1 && STOPWORDS.has((words[0] ?? "").toLowerCase())) {
      words.shift();
    }
    const trimmedPhrase = words.join(" ");
    // Strip common honorifics if 3+ words ("Senator Tom Harkin" -> also add "Tom Harkin")
    if (words.length >= 3 && /^(Senator|President|Dr|Rep|Justice)$/i.test(words[0] ?? "")) {
      addCandidate(map, words.slice(1).join(" "), { explicit: false, orderRef });
    }
    if (words.length >= 2) {
      addCandidate(map, trimmedPhrase, { explicit: false, orderRef });
    }
  }
}

export function extractGlossary(input: GlossaryExtractionInput): GlossaryExtractionResult {
  const maxLength = Math.max(
    1,
    Math.min(input.maxLength ?? DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS, DEMO_BUDGET_POLICY.ASR_HINT_MAX_CHARS),
  );
  const candidates = new Map<string, CandidateMeta>();
  const orderRef = { next: 0 };

  // 1. Explicit terms take highest priority
  for (const term of input.extraTerms ?? []) {
    addCandidate(candidates, term, { explicit: true, orderRef });
  }
  for (const pin of input.pins ?? []) {
    for (const term of pin.glossaryTerms ?? []) {
      addCandidate(candidates, term, { explicit: true, orderRef });
    }
  }

  // 2. Pin titles are strong domain anchors
  for (const pin of input.pins ?? []) {
    if (pin.title) {
      const cleanedTitle = cleanTerm(pin.title);
      if (cleanedTitle && !cleanedTitle.includes("&") && cleanedTitle.split(/\s+/).length <= 4) {
        addCandidate(candidates, cleanedTitle, { explicit: false, orderRef });
      }
      extractFromText(pin.title, candidates, orderRef);
    }
    if (pin.description) {
      extractFromText(pin.description, candidates, orderRef);
    }
  }

  // 3. Artifact title & body texts
  if (input.title) {
    extractFromText(input.title, candidates, orderRef);
  }
  for (const text of input.texts ?? []) {
    extractFromText(text, candidates, orderRef);
  }

  const ranked = Array.from(candidates.values()).sort((a, b) => {
    if (a.explicit !== b.explicit) return a.explicit ? -1 : 1;
    if (a.count !== b.count) return b.count - a.count;
    if (a.isAcronymOrCode !== b.isAcronymOrCode) return a.isAcronymOrCode ? -1 : 1;
    if (a.isMultiWord !== b.isMultiWord) return a.isMultiWord ? -1 : 1;
    return a.firstIndex - b.firstIndex;
  });

  const accepted: string[] = [];
  let hint = "";
  let truncated = false;

  for (const item of ranked) {
    const nextHint = hint.length === 0 ? item.canonical : `${hint}, ${item.canonical}`;
    if (nextHint.length > maxLength) {
      truncated = true;
      continue;
    }
    hint = nextHint;
    accepted.push(item.canonical);
  }

  return {
    terms: accepted,
    hint,
    truncated,
  };
}

export function formatGlossaryHint(
  input: GlossaryExtractionInput,
  maxLength: number = DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
): string {
  return extractGlossary({ ...input, maxLength }).hint;
}
