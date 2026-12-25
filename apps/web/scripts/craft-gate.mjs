#!/usr/bin/env node
/**
 * Sightline v1.3 Craft & Hygiene CI Gate
 *
 * Enforces zero-tolerance Architectural Matte materiality, motion, accessibility,
 * palette, and repository hygiene invariants across:
 *   - apps/web/src
 *   - packages/shared/src
 *   - workers/api/src
 *   - README.md (hygiene checks)
 *
 * Zero external dependencies — runs on Node 22+ built-ins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../../..');

const SOURCE_ROOTS = [
  'apps/web/src',
  'packages/shared/src',
  'workers/api/src',
];

const DOC_HYGIENE_FILES = ['README.md'];

const SOURCE_EXT_RE = /\.(?:ts|tsx|css|html|js|mjs|cjs)$/i;
const TEST_FILE_RE = /(?:^|[\\/])__tests__(?:[\\/]|$)|\.(?:test|spec)\.[a-z]+$/i;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.wrangler']);

function parseArgs(argv) {
  const opts = { json: false, help: false };
  for (const arg of argv) {
    if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

function walkFiles(absDir, out = []) {
  if (!fs.existsSync(absDir)) return out;
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, out);
    } else if (SOURCE_EXT_RE.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

/**
 * Replaces JS/TS/CSS/HTML comments with spaces while preserving line breaks
 * so regex match offsets still map to exact 1-based line numbers.
 * Understands JS/TS regex literals and template expressions so quotes/backticks
 * inside `/.../` never desynchronize string tracking.
 */
function stripCommentsPreserveLines(source, ext) {
  const isCss = ext === '.css';
  const isHtml = ext === '.html';
  const isJsLike = !isCss && !isHtml;
  const len = source.length;
  let out = '';
  let i = 0;

  // Stack of template literal `${ ... }` brace depths (empty when not inside template)
  const templateBraceStack = [];
  let prevSigChar = '';

  const isRegexAllowedAfter = (ch) =>
    ch === '' ||
    ch === '(' ||
    ch === ',' ||
    ch === '=' ||
    ch === ':' ||
    ch === '[' ||
    ch === '!' ||
    ch === '&' ||
    ch === '|' ||
    ch === '?' ||
    ch === '{' ||
    ch === '}' ||
    ch === ';' ||
    ch === '\n' ||
    ch === '+' ||
    ch === '-' ||
    ch === '*' ||
    ch === '%' ||
    ch === '^' ||
    ch === '~' ||
    ch === '<' ||
    ch === '>';

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // HTML comments
    if (isHtml && ch === '<' && source.slice(i, i + 4) === '<!--') {
      const end = source.indexOf('-->', i + 4);
      const stop = end === -1 ? len : end + 3;
      for (let k = i; k < stop; k += 1) {
        out += source[k] === '\n' ? '\n' : ' ';
      }
      i = stop;
      continue;
    }

    // Block comments /* ... */
    if (!isHtml && ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      for (let k = i; k < stop; k += 1) {
        out += source[k] === '\n' ? '\n' : ' ';
      }
      i = stop;
      continue;
    }

    // Line comments // ...
    if (isJsLike && ch === '/' && next === '/') {
      let stop = source.indexOf('\n', i + 2);
      if (stop === -1) stop = len;
      out += ' '.repeat(stop - i);
      i = stop;
      continue;
    }

    // Single or double-quoted strings (never bleed past an unescaped newline in JS/TS)
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        out += c;
        i += 1;
        if (c === '\\' && i < len) {
          out += source[i];
          i += 1;
          continue;
        }
        if (c === quote || (isJsLike && c === '\n')) {
          break;
        }
      }
      prevSigChar = quote;
      continue;
    }

    // JS/TS template literal start or resume after `}`
    if (isJsLike && ch === '`') {
      out += ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        if (c === '\\' && i + 1 < len) {
          out += c + source[i + 1];
          i += 2;
          continue;
        }
        if (c === '`') {
          out += c;
          i += 1;
          prevSigChar = '`';
          break;
        }
        if (c === '$' && source[i + 1] === '{') {
          out += '${';
          i += 2;
          templateBraceStack.push(0);
          prevSigChar = '{';
          break;
        }
        out += c;
        i += 1;
      }
      continue;
    }

    // Track `{` and `}` inside template `${ ... }` expressions
    if (isJsLike && templateBraceStack.length > 0) {
      if (ch === '{') {
        templateBraceStack[templateBraceStack.length - 1] += 1;
        out += ch;
        prevSigChar = '{';
        i += 1;
        continue;
      }
      if (ch === '}') {
        const top = templateBraceStack[templateBraceStack.length - 1];
        if (top > 0) {
          templateBraceStack[templateBraceStack.length - 1] = top - 1;
          out += ch;
          prevSigChar = '}';
          i += 1;
          continue;
        }
        // Closing `${...}` resumes the enclosing template literal
        templateBraceStack.pop();
        out += ch;
        i += 1;
        while (i < len) {
          const c = source[i];
          if (c === '\\' && i + 1 < len) {
            out += c + source[i + 1];
            i += 2;
            continue;
          }
          if (c === '`') {
            out += c;
            i += 1;
            prevSigChar = '`';
            break;
          }
          if (c === '$' && source[i + 1] === '{') {
            out += '${';
            i += 2;
            templateBraceStack.push(0);
            prevSigChar = '{';
            break;
          }
          out += c;
          i += 1;
        }
        continue;
      }
    }

    // JS/TS regex literal `/.../` (avoiding JSX closing tags `</tag>` or division)
    if (isJsLike && ch === '/' && next !== '/' && next !== '*' && isRegexAllowedAfter(prevSigChar)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < len) {
        const c = source[j];
        if (c === '\n' || c === '\r') break;
        if (c === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']' && inClass) inClass = false;
        else if (c === '/' && !inClass) {
          closed = true;
          j += 1;
          while (j < len && /[dgimsuvy]/.test(source[j])) j += 1;
          break;
        }
        j += 1;
      }
      if (closed) {
        out += source.slice(i, j);
        i = j;
        prevSigChar = '/';
        continue;
      }
    }

    out += ch;
    if (!/\s/.test(ch)) {
      prevSigChar = ch;
    } else if (ch === '\n') {
      // Preserve newline awareness only when previous token wasn't a closing operand
      if (prevSigChar === ';' || prevSigChar === '{' || prevSigChar === '}') {
        prevSigChar = '\n';
      }
    }
    i += 1;
  }

  return out;
}

/**
 * Neutralizes JS/TS regex literal character classes (`/[...]/`) while preserving
 * line numbers so non-UI text sanitizers (e.g. bullet strippers) do not trip UI emoji checks.
 */
function maskRegexLiteralsPreserveLines(code) {
  return code.replace(
    /(^|[\s(=:,!?&|;\[{])\/(?![/*])(?:\\.|\[(?:\\.|[^\]\n])*\]|[^/\n\\])+\/[dgimsuvy]*/gm,
    (match, prefix) => prefix + ' '.repeat(match.length - prefix.length),
  );
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function snippetAt(rawLines, lineNum) {
  return (rawLines[lineNum - 1] ?? '').trim().slice(0, 120);
}

/**
 * Checks for nested `<button>` elements inside TSX / HTML markup.
 * Tracks open/close `<button>` depth outside comments and quoted attribute values.
 */
function findNestedButtons(strippedSource, rawLines, relPath) {
  const hits = [];
  let depth = 0;
  let i = 0;
  const len = strippedSource.length;

  while (i < len) {
    const ch = strippedSource[i];
    if (ch !== '<') {
      i += 1;
      continue;
    }

    const closeMatch = /^<\/button\s*>/i.exec(strippedSource.slice(i, i + 24));
    if (closeMatch) {
      depth = Math.max(0, depth - 1);
      i += closeMatch[0].length;
      continue;
    }

    const openStart = /^<button(?=[\s/>])/i.exec(strippedSource.slice(i, i + 16));
    if (!openStart) {
      i += 1;
      continue;
    }

    // Scan forward to matching tag end `>` respecting quoted strings and `{...}` JSX expressions
    let j = i + openStart[0].length;
    let quote = null;
    let braceDepth = 0;
    while (j < len) {
      const c = strippedSource[j];
      if (quote) {
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === '`') {
        quote = c;
      } else if (c === '{') {
        braceDepth += 1;
      } else if (c === '}' && braceDepth > 0) {
        braceDepth -= 1;
      } else if (c === '>' && braceDepth === 0) {
        break;
      }
      j += 1;
    }

    const tagText = strippedSource.slice(i, Math.min(len, j + 1));
    const selfClosing = /\/\s*>$/.test(tagText);
    if (!selfClosing) {
      if (depth > 0) {
        const line = lineNumberAt(strippedSource, i);
        hits.push({
          rule: 'no-nested-button',
          file: relPath,
          line,
          detail: snippetAt(rawLines, line),
        });
      }
      depth += 1;
    }
    i = j + 1;
  }

  return hits;
}

// Constructed patterns (zero literal secrets, personal paths, or currency symbols in script source)
const INSET_BEVEL_RE = /inset\s+0\s+[+-]?(?:1|0?\.5)px\s+0\b/gi;
const PAINT_TRANSITION_DECL_RE = /transition(?:-property)?\s*:([^;{}]*)/gi;
const BANNED_TRANSITION_PROP_RE = /\b(?:box-shadow|width|height|top|left|border-radius)\b/i;
const HEAVY_WEIGHT_RE = /(?:font-weight\s*:\s*[7-9]00\b|font-weight\s*=\s*["'][7-9]00["']|fontWeight\s*[:=]\s*["'{]?\s*[7-9]00\b)/g;
const UI_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}]/gu;
const RESIDUAL_272729_RE = /#272729\b/gi;
const TS_UNION_COMPAT_272729_RE = /^\s*(?:readonly\s+)?[A-Za-z_$][\w$]*\??\s*:\s*[^=]*\|\s*['"]#272729['"]/;

const PROD_SIGN_SPEAK_KEY_RE = new RegExp('\\bs8k_(?:sk|pk)_[A-Za-z0-9_-]{12,}\\b', 'g');
const GENERAL_SECRET_RE = new RegExp(
  [
    '\\bsk-(?:ant|proj)-[A-Za-z0-9_-]{16,}\\b',
    '\\bghp_[A-Za-z0-9]{20,}\\b',
    '\\bgithub_pat_[A-Za-z0-9_]{20,}\\b',
    '\\bAIza[0-9A-Za-z_-]{30,}\\b',
    '\\bAKIA[0-9A-Z]{16}\\b',
    '\\bxox[baprs]-[A-Za-z0-9-]{16,}\\b',
    '-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
  ].join('|'),
  'g',
);

const WIN_PATH_SEGMENTS = ['Users', 'AutonomousWork', 'Desktop', 'Documents', 'AppData', 'OneDrive'];
const LOCAL_PATH_RE = new RegExp(
  '(?:[A-Za-z]:[\\\\/](?:' +
    WIN_PATH_SEGMENTS.join('|') +
    ')[\\\\/]|(?:^|[\\s"\'`(])/(?:Users|home)/[A-Za-z0-9._-]+/)',
  'g',
);

const KRW_SYMBOL_RE = /[\u20A9\uFFE6]|\bKRW\b/g;

function scanFile(absPath, options = {}) {
  const { hygieneOnly = false } = options;
  const relPath = path.relative(REPO_ROOT, absPath).split(path.sep).join('/');
  const ext = path.extname(absPath).toLowerCase();
  const isTestFile = TEST_FILE_RE.test(relPath);
  const raw = fs.readFileSync(absPath, 'utf8');
  const rawLines = raw.split(/\r?\n/);
  const stripped = hygieneOnly ? raw : stripCommentsPreserveLines(raw, ext);
  const violations = [];

  const pushMatches = (rule, regex, text) => {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const line = lineNumberAt(text, match.index);
      violations.push({
        rule,
        file: relPath,
        line,
        detail: snippetAt(rawLines, line),
      });
      if (match.index === regex.lastIndex) regex.lastIndex += 1;
    }
  };

  // --- Hygiene gates (always active across all scanned files, including tests & README) ---
  pushMatches('no-secrets', GENERAL_SECRET_RE, raw);
  if (!isTestFile) {
    pushMatches('no-secrets', PROD_SIGN_SPEAK_KEY_RE, raw);
  }
  pushMatches('no-local-paths', LOCAL_PATH_RE, raw);
  pushMatches('no-krw-symbols', KRW_SYMBOL_RE, raw);

  if (hygieneOnly || isTestFile) {
    return violations;
  }

  // --- Craft & Materiality gates (non-test source files) ---

  // 1. Directional inset 0 +-1px 0 specular bevels
  pushMatches('no-directional-inset-bevel', INSET_BEVEL_RE, stripped);

  // 2. Paint-triggering CSS transitions on layout/shadow properties
  PAINT_TRANSITION_DECL_RE.lastIndex = 0;
  let transMatch;
  while ((transMatch = PAINT_TRANSITION_DECL_RE.exec(stripped)) !== null) {
    if (BANNED_TRANSITION_PROP_RE.test(transMatch[1])) {
      const line = lineNumberAt(stripped, transMatch.index);
      violations.push({
        rule: 'no-paint-transition',
        file: relPath,
        line,
        detail: snippetAt(rawLines, line),
      });
    }
  }

  // 3. Heavy font weights (700-900)
  pushMatches('no-heavy-font-weight', HEAVY_WEIGHT_RE, stripped);

  // 4. Nested <button> elements
  if (ext === '.tsx' || ext === '.html') {
    violations.push(...findNestedButtons(stripped, rawLines, relPath));
  }

  // 5. UI emoji
  const emojiSearchable =
    ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.mjs'
      ? maskRegexLiteralsPreserveLines(stripped)
      : stripped;
  pushMatches('no-ui-emoji', UI_EMOJI_RE, emojiSearchable);

  // 6. Residual #272729 runtime defaults (skipping pure TS union compatibility annotations)
  RESIDUAL_272729_RE.lastIndex = 0;
  let hexMatch;
  while ((hexMatch = RESIDUAL_272729_RE.exec(stripped)) !== null) {
    const line = lineNumberAt(stripped, hexMatch.index);
    const rawLine = rawLines[line - 1] ?? '';
    if (TS_UNION_COMPAT_272729_RE.test(rawLine)) continue;
    violations.push({
      rule: 'no-residual-272729',
      file: relPath,
      line,
      detail: snippetAt(rawLines, line),
    });
  }

  return violations;
}

const RULE_LIST = [
  'no-directional-inset-bevel',
  'no-paint-transition',
  'no-heavy-font-weight',
  'no-nested-button',
  'no-ui-emoji',
  'no-residual-272729',
  'no-secrets',
  'no-local-paths',
  'no-krw-symbols',
];

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        'Usage: node apps/web/scripts/craft-gate.mjs [--json]',
        '',
        'Enforces Sightline v1.3 Architectural Matte Craft & Hygiene CI gates (= 0 violations)',
        'across apps/web/src, packages/shared/src, workers/api/src, and README.md.',
      ].join('\n'),
    );
    process.exit(0);
  }

  const allViolations = [];
  let filesScanned = 0;

  for (const relRoot of SOURCE_ROOTS) {
    const absRoot = path.join(REPO_ROOT, relRoot);
    const files = walkFiles(absRoot);
    for (const file of files) {
      filesScanned += 1;
      allViolations.push(...scanFile(file, { hygieneOnly: false }));
    }
  }

  for (const relDoc of DOC_HYGIENE_FILES) {
    const absDoc = path.join(REPO_ROOT, relDoc);
    if (fs.existsSync(absDoc)) {
      filesScanned += 1;
      allViolations.push(...scanFile(absDoc, { hygieneOnly: true }));
    }
  }

  const countsByRule = Object.fromEntries(RULE_LIST.map((r) => [r, 0]));
  for (const v of allViolations) {
    countsByRule[v.rule] = (countsByRule[v.rule] ?? 0) + 1;
  }

  const passed = allViolations.length === 0;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          passed,
          filesScanned,
          totalViolations: allViolations.length,
          countsByRule,
          violations: allViolations,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`Sightline Craft CI Gate — scanned ${filesScanned} files`);
    for (const rule of RULE_LIST) {
      const count = countsByRule[rule];
      const tag = count === 0 ? 'PASS' : 'FAIL';
      console.log(`  [${tag}] ${rule.padEnd(28)} ${count}`);
    }
    if (allViolations.length > 0) {
      console.log('\nViolations:');
      for (const v of allViolations) {
        console.log(`  ${v.rule} | ${v.file}:${v.line} | ${v.detail}`);
      }
    }
    console.log(
      `\nResult: ${passed ? 'PASS (0 violations)' : `FAIL (${allViolations.length} violation(s))`}`,
    );
  }

  process.exit(passed ? 0 : 1);
}

main();
