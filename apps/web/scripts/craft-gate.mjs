#!/usr/bin/env node
/**
 * Sightline v1.5 Craft, Rules-of-Hooks & Hygiene CI Gate (11 Gates)
 *
 * Enforces zero-tolerance Architectural Matte materiality, motion, accessibility,
 * palette, React Rules-of-Hooks, user-copy hygiene, and repository hygiene invariants across:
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

const COMPONENT_OR_HOOK_NAME_RE = /^(?:[A-Z]|use[A-Z])[A-Za-z0-9_]*$/;
const REACT_HOOK_CALL_RE = /^use[A-Z][A-Za-z0-9_]*$/;
const NON_STRING_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'typeof',
  'yield',
  'await',
  'throw',
  'else',
  'in',
  'of',
  'delete',
  'void',
  'export',
  'from',
  'import',
]);
const CONTROL_FLOW_KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'with',
  'function',
  'return',
  'throw',
  'typeof',
  'await',
  'new',
  'case',
  'else',
  'do',
  'try',
]);
const RETURN_PREFIX_KEYWORDS = new Set([
  'new',
  'typeof',
  'void',
  'await',
  'yield',
  'delete',
  'async',
  'function',
  'class',
]);
const RETURN_INFIX_KEYWORDS = new Set(['in', 'instanceof', 'as', 'satisfies']);
const HOOK_DECL_PREV_KEYWORDS = new Set([
  'function',
  'const',
  'let',
  'var',
  'import',
  'export',
  'type',
  'interface',
  'class',
]);
const REGEX_ALLOWED_PREV_TOKENS = new Set([
  '',
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '^',
  '~',
  '=>',
  '&&',
  '||',
  '??',
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  'return',
  'case',
  'throw',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'await',
  'yield',
]);

/**
 * Lightweight zero-dependency JS/TSX tokenizer operating on comment-stripped source.
 * Preserves exact offsets and tracks newline boundaries (`lineStart`) so Rules-of-Hooks
 * scanning tracks component brace scopes without misreading strings, regexes, or JSX prose.
 */
function tokenizeJsTsx(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let sawNewline = true;
  const templateBraceStack = [];

  const pushTok = (type, value, index) => {
    tokens.push({ type, value, index, lineStart: sawNewline });
    sawNewline = false;
  };

  const scanTemplateBody = (startIdx) => {
    let k = startIdx;
    while (k < len) {
      const c = source[k];
      if (c === '\\' && k + 1 < len) {
        if (source[k + 1] === '\n') sawNewline = true;
        k += 2;
        continue;
      }
      if (c === '`') {
        return k + 1;
      }
      if (c === '$' && source[k + 1] === '{') {
        templateBraceStack.push(0);
        pushTok('punct', '${', k);
        return k + 2;
      }
      if (c === '\n') sawNewline = true;
      k += 1;
    }
    return k;
  };

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '\n') {
      sawNewline = true;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }

    // Template literal start
    if (ch === '`') {
      const start = i;
      pushTok('template', '`', start);
      i = scanTemplateBody(i + 1);
      continue;
    }

    // Track `{` / `}` inside template `${ ... }` expressions
    if (templateBraceStack.length > 0) {
      if (ch === '{') {
        templateBraceStack[templateBraceStack.length - 1] += 1;
        pushTok('punct', '{', i);
        i += 1;
        continue;
      }
      if (ch === '}') {
        const top = templateBraceStack[templateBraceStack.length - 1];
        if (top > 0) {
          templateBraceStack[templateBraceStack.length - 1] = top - 1;
          pushTok('punct', '}', i);
          i += 1;
          continue;
        }
        templateBraceStack.pop();
        pushTok('punct', '}', i);
        i = scanTemplateBody(i + 1);
        continue;
      }
    }

    // Single or double-quoted strings (ignoring mid-word JSX prose contractions like `don't`)
    if (ch === '"' || ch === "'") {
      if (ch === "'" && i > 0 && /[A-Za-z0-9]/.test(source[i - 1]) && /[A-Za-z]/.test(next ?? '')) {
        const prevTok = tokens[tokens.length - 1];
        if (prevTok && prevTok.type === 'ident' && !NON_STRING_PRECEDING_KEYWORDS.has(prevTok.value)) {
          i += 1;
          continue;
        }
      }
      const start = i;
      const quote = ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        i += 1;
        if (c === '\\' && i < len) {
          i += 1;
          continue;
        }
        if (c === quote || c === '\n') {
          if (c === '\n') sawNewline = true;
          break;
        }
      }
      pushTok('string', quote, start);
      continue;
    }

    // Regex literal `/.../` (never matching JSX closing `</tag>` or division)
    const prevVal = tokens.length > 0 ? tokens[tokens.length - 1].value : '';
    if (ch === '/' && next !== '/' && next !== '*' && prevVal !== '<' && REGEX_ALLOWED_PREV_TOKENS.has(prevVal)) {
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
        pushTok('regex', source.slice(i, j), i);
        i = j;
        continue;
      }
    }

    // Identifiers
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      pushTok('ident', source.slice(start, i), start);
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[0-9A-Za-z_.]/.test(source[i])) i += 1;
      pushTok('number', source.slice(start, i), start);
      continue;
    }

    // Multi-char operators & JSX delimiters
    const three = source.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...') {
      pushTok('punct', three, i);
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === '=>' ||
      two === '?.' ||
      two === '<=' ||
      two === '>=' ||
      two === '==' ||
      two === '!=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '</' ||
      two === '/>'
    ) {
      pushTok('punct', two, i);
      i += 2;
      continue;
    }

    pushTok('punct', ch, i);
    i += 1;
  }

  return tokens;
}

function findMatchingDelim(tokens, openIdx, openVal, closeVal) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const v = tokens[i].value;
    if (v === openVal) depth += 1;
    else if (v === closeVal) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Given the closing `)` index of a function parameter list, resolves the token index
 * of the function body's opening `{` (skipping any TypeScript return-type annotation,
 * including inline object return types like `): { path: string } {`).
 */
function findFunctionBodyBraceAfterParen(tokens, closeParenIdx) {
  const next = tokens[closeParenIdx + 1];
  if (!next) return -1;
  if (next.value === '{') return closeParenIdx + 1;
  if (next.value !== ':') return -1;

  let i = closeParenIdx + 2;
  let angleDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  const TYPE_CONT_PREV = new Set([':', '|', '&', '=>', '<', ',', '(', '[', 'extends', 'infer', 'keyof', 'typeof', 'readonly']);

  while (i < tokens.length) {
    const v = tokens[i].value;
    if (v === ';' && angleDepth === 0 && parenDepth === 0 && bracketDepth === 0) return -1;
    if (v === '=' && angleDepth === 0 && parenDepth === 0 && bracketDepth === 0) return -1;

    if (v === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (v === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (v === '[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (v === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (v === '<') {
      angleDepth += 1;
      i += 1;
      continue;
    }
    if (v === '>' && angleDepth > 0) {
      angleDepth -= 1;
      i += 1;
      continue;
    }

    if (v === '{') {
      if (angleDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
        const prev = tokens[i - 1]?.value ?? '';
        if (!TYPE_CONT_PREV.has(prev)) {
          return i;
        }
      }
      const closeBrace = findMatchingDelim(tokens, i, '{', '}');
      if (closeBrace === -1) return -1;
      i = closeBrace + 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

/**
 * Returns true if `tokens[identIdx]` is a React hook invocation: `useFoo(...)` or `useFoo<...>(...)`.
 */
function isHookInvocationAt(tokens, identIdx) {
  const next = tokens[identIdx + 1];
  if (!next) return false;
  if (next.value === '(') return true;
  if (next.value !== '<') return false;

  let angleDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let k = identIdx + 1; k < tokens.length; k += 1) {
    const v = tokens[k].value;
    if (v === ';' && angleDepth === 0 && braceDepth === 0 && parenDepth === 0) return false;
    if (v === '{') braceDepth += 1;
    else if (v === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (v === '(') parenDepth += 1;
    else if (v === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (v === '[') bracketDepth += 1;
    else if (v === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (v === '<' && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      angleDepth += 1;
    } else if (v === '>' && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      angleDepth -= 1;
      if (angleDepth === 0) {
        return tokens[k + 1]?.value === '(';
      }
    }
  }
  return false;
}

/**
 * Rules-of-Hooks CI Gate (`no-hooks-after-early-return`):
 * Scans TSX files tracking brace depth & function scopes per React component/custom hook
 * and fails if any React `use*` hook call appears after a component-level `return` statement.
 */
function findHooksAfterEarlyReturn(strippedSource, rawLines, relPath) {
  const tokens = tokenizeJsTsx(strippedSource);
  const hits = [];
  const braceStack = [];
  const fnBodyMap = new Map();

  let parenDepth = 0;
  let bracketDepth = 0;
  let pendingVarComponent = null;
  let lastGtWasClosingTag = false;

  const getEnclosingFn = () => {
    for (let s = braceStack.length - 1; s >= 0; s -= 1) {
      const frame = braceStack[s];
      if (frame.kind === 'component' || frame.kind === 'nested-fn') return frame;
    }
    return null;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;
    const enclosingFn = getEnclosingFn();

    // Track whether the most recent `>` closed a JSX closing tag (`</Tag>`) vs opening tag (`<Tag>`)
    if (tok.value === '>') {
      lastGtWasClosingTag = prev?.type === 'ident' && tokens[i - 2]?.value === '</';
    }

    // Track top-level `const ComponentName = ...` arrow/memo/forwardRef declarations
    if (
      !enclosingFn &&
      tok.type === 'ident' &&
      (tok.value === 'const' || tok.value === 'let' || tok.value === 'var') &&
      next?.type === 'ident' &&
      COMPONENT_OR_HOOK_NAME_RE.test(next.value)
    ) {
      pendingVarComponent = {
        name: next.value,
        braceDepth: braceStack.length,
        seenEquals: false,
      };
    }

    if (pendingVarComponent) {
      if (
        tok.value === '=' &&
        braceStack.length === pendingVarComponent.braceDepth &&
        parenDepth === 0 &&
        bracketDepth === 0
      ) {
        pendingVarComponent.seenEquals = true;
      } else if (
        tok.value === ';' &&
        braceStack.length === pendingVarComponent.braceDepth &&
        parenDepth === 0 &&
        bracketDepth === 0
      ) {
        pendingVarComponent = null;
      } else if (
        pendingVarComponent.seenEquals &&
        (tok.value === '{' || tok.value === '[') &&
        prev?.value === '=' &&
        braceStack.length === pendingVarComponent.braceDepth &&
        parenDepth === 0 &&
        bracketDepth === 0
      ) {
        pendingVarComponent = null;
      }
    }

    // Function declaration / expression: `function [Name][<T>](...)[: Ret] {`
    if (tok.type === 'ident' && tok.value === 'function' && prev?.value !== '.' && prev?.value !== '?.') {
      let k = i + 1;
      if (tokens[k]?.value === '*') k += 1;
      let fnName = null;
      if (tokens[k]?.type === 'ident') {
        fnName = tokens[k].value;
        k += 1;
      }
      if (tokens[k]?.value === '<') {
        const closeAngle = findMatchingDelim(tokens, k, '<', '>');
        if (closeAngle !== -1) k = closeAngle + 1;
      }
      if (tokens[k]?.value === '(') {
        const closeParen = findMatchingDelim(tokens, k, '(', ')');
        if (closeParen !== -1) {
          const bodyBraceIdx = findFunctionBodyBraceAfterParen(tokens, closeParen);
          if (bodyBraceIdx !== -1) {
            const resolvedName = fnName || (!enclosingFn && pendingVarComponent ? pendingVarComponent.name : null);
            const isComponent = !enclosingFn && Boolean(resolvedName && COMPONENT_OR_HOOK_NAME_RE.test(resolvedName));
            fnBodyMap.set(bodyBraceIdx, {
              kind: isComponent ? 'component' : 'nested-fn',
              name: resolvedName,
            });
            if (isComponent) pendingVarComponent = null;
          }
        }
      }
    }

    // Arrow function with block body: `=> {`
    if (tok.value === '=>' && next?.value === '{') {
      const isTopComponent =
        !enclosingFn &&
        Boolean(pendingVarComponent) &&
        pendingVarComponent.seenEquals &&
        braceStack.length === pendingVarComponent.braceDepth;
      fnBodyMap.set(i + 1, {
        kind: isTopComponent ? 'component' : 'nested-fn',
        name: isTopComponent ? pendingVarComponent.name : null,
      });
      if (isTopComponent) pendingVarComponent = null;
    }

    // Shorthand object / class method: `foo(...) [: Ret] {`
    if (
      tok.type === 'ident' &&
      !CONTROL_FLOW_KEYWORDS.has(tok.value) &&
      next?.value === '(' &&
      prev?.value !== '.' &&
      prev?.value !== '?.' &&
      prev?.value !== 'new' &&
      (tok.lineStart ||
        prev?.value === '{' ||
        prev?.value === ',' ||
        prev?.value === ';' ||
        prev?.value === 'async' ||
        prev?.value === 'static' ||
        prev?.value === 'get' ||
        prev?.value === 'set' ||
        prev?.value === 'public' ||
        prev?.value === 'private' ||
        prev?.value === 'protected')
    ) {
      const closeParen = findMatchingDelim(tokens, i + 1, '(', ')');
      if (closeParen !== -1) {
        const bodyBraceIdx = findFunctionBodyBraceAfterParen(tokens, closeParen);
        if (bodyBraceIdx !== -1 && !fnBodyMap.has(bodyBraceIdx)) {
          fnBodyMap.set(bodyBraceIdx, { kind: 'nested-fn', name: tok.value });
        }
      }
    }

    // Maintain brace, paren, and bracket stacks
    if (tok.value === '(') {
      parenDepth += 1;
      continue;
    }
    if (tok.value === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (tok.value === '[') {
      bracketDepth += 1;
      continue;
    }
    if (tok.value === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (tok.value === '{' || tok.value === '${') {
      const meta = tok.value === '{' ? fnBodyMap.get(i) : null;
      braceStack.push({
        kind: meta ? meta.kind : 'block',
        name: meta ? meta.name : null,
        earlyReturnLine: null,
        parenDepth,
        bracketDepth,
      });
      continue;
    }
    if (tok.value === '}') {
      if (braceStack.length > 0) braceStack.pop();
      continue;
    }

    // Detect component-level `return` statement (excluding nested functions, JSX text, & property access)
    if (
      tok.type === 'ident' &&
      tok.value === 'return' &&
      enclosingFn?.kind === 'component' &&
      parenDepth === enclosingFn.parenDepth &&
      bracketDepth === enclosingFn.bracketDepth &&
      prev?.value !== '.' &&
      prev?.value !== '?.' &&
      next?.value !== ':'
    ) {
      const validSameLinePrev =
        !prev ||
        prev.value === '{' ||
        prev.value === ';' ||
        prev.value === ')' ||
        prev.value === ':' ||
        prev.value === 'else' ||
        prev.value === 'do';
      const validNewlinePrev = !prev || prev.value !== '>' || lastGtWasClosingTag;
      // Reject unparenthesized JSX prose like `return to stage` (two consecutive bare idents on one line)
      const next2 = i + 2 < tokens.length ? tokens[i + 2] : null;
      const looksLikeJsxProse =
        next?.type === 'ident' &&
        !next.lineStart &&
        !RETURN_PREFIX_KEYWORDS.has(next.value) &&
        next2?.type === 'ident' &&
        !next2.lineStart &&
        !RETURN_INFIX_KEYWORDS.has(next2.value);

      if ((tok.lineStart ? validNewlinePrev : validSameLinePrev) && !looksLikeJsxProse) {
        if (enclosingFn.earlyReturnLine === null) {
          enclosingFn.earlyReturnLine = lineNumberAt(strippedSource, tok.index);
        }
      }
      continue;
    }

    // Detect any React `use*` hook call after an early return within the same component function
    if (
      tok.type === 'ident' &&
      REACT_HOOK_CALL_RE.test(tok.value) &&
      enclosingFn?.kind === 'component' &&
      enclosingFn.earlyReturnLine !== null &&
      !(prev && prev.type === 'ident' && HOOK_DECL_PREV_KEYWORDS.has(prev.value))
    ) {
      const isDirectOrReact =
        (prev?.value !== '.' && prev?.value !== '?.') ||
        (prev?.value === '.' && tokens[i - 2]?.type === 'ident' && tokens[i - 2].value === 'React');
      if (isDirectOrReact && isHookInvocationAt(tokens, i)) {
        const line = lineNumberAt(strippedSource, tok.index);
        hits.push({
          rule: 'no-hooks-after-early-return',
          file: relPath,
          line,
          detail: `Hook "${tok.value}" in ${enclosingFn.name} called after early return at line ${enclosingFn.earlyReturnLine} — ${snippetAt(rawLines, line)}`,
        });
      }
    }
  }

  return hits;
}

const INTERNAL_STORAGE_KEY_COPY_RE =
  /\b(?:(?:studyProgress|customExhibits|idbDecks|deckStore|workspaceState|editTokens|exhibitPatches|alphaTuner)\.v\d+|sightline\.(?:byok|customExhibits|idbDecks|studyProgress|workspace|deck|prefs|settings|state)(?:\.[A-Za-z0-9_-]+)*|sightline-(?:study|decks|workspace|db)-v\d+)\b/g;
const STORAGE_API_CALL_LINE_RE =
  /\b(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\s*\(|^\s*(?:export\s+)?const\s+[A-Z0-9_]*STORAGE_KEY[A-Z0-9_]*\s*=/;

/**
 * User-copy hygiene gate (`no-internal-storage-key-copy`):
 * Fails if raw browser/IndexedDB storage key strings (e.g. `studyProgress.v1`)
 * leak into rendered TSX component copy.
 */
function findInternalStorageKeyCopy(strippedSource, rawLines, relPath) {
  const hits = [];
  INTERNAL_STORAGE_KEY_COPY_RE.lastIndex = 0;
  let match;
  while ((match = INTERNAL_STORAGE_KEY_COPY_RE.exec(strippedSource)) !== null) {
    const line = lineNumberAt(strippedSource, match.index);
    const rawLine = rawLines[line - 1] ?? '';
    if (STORAGE_API_CALL_LINE_RE.test(rawLine)) continue;
    hits.push({
      rule: 'no-internal-storage-key-copy',
      file: relPath,
      line,
      detail: snippetAt(rawLines, line),
    });
    if (match.index === INTERNAL_STORAGE_KEY_COPY_RE.lastIndex) {
      INTERNAL_STORAGE_KEY_COPY_RE.lastIndex += 1;
    }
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

  // 7. React Rules-of-Hooks: no `use*` hook calls after a component-level early `return`
  if (ext === '.tsx' && relPath.startsWith('apps/web/src/')) {
    violations.push(...findHooksAfterEarlyReturn(stripped, rawLines, relPath));
  }

  // 8. User-facing copy hygiene: no raw internal storage key strings in rendered TSX copy
  if (ext === '.tsx' && relPath.startsWith('apps/web/src/')) {
    violations.push(...findInternalStorageKeyCopy(stripped, rawLines, relPath));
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
  'no-hooks-after-early-return',
  'no-internal-storage-key-copy',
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
        'Enforces Sightline v1.5 Architectural Matte Craft, Rules-of-Hooks & Hygiene CI gates (11 rules, = 0 violations)',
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
