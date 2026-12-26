#!/usr/bin/env node
/**
 * Sightline v1.7 Real Headless CDP Browser Regression Suite (44 Checks)
 *
 * Uses Node 22+ native WebSocket & HTTP fetch directly against local Edge/Chrome
 * DevTools Protocol (zero external Playwright/Puppeteer dependencies).
 *
 * Always intercepts non-GET `/api/*` calls inside Chrome CDP `Fetch` so zero
 * Sign-Speak credits are ever burned during live or local verification.
 * Always launches into an isolated temporary profile directory that is deleted
 * in `finally`. Automatically spawns `vite preview` when `--url` is omitted.
 *
 * Usage:
 *   node apps/web/scripts/cdp-e2e.mjs [--url <URL>] [--shots-dir <dir>] [--browser <path>] [--json]
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(SCRIPT_DIR, '..');
const REPO_ROOT = path.resolve(WEB_DIR, '../..');
const INVOKER_CWD = process.env.INIT_CWD || process.cwd();

function assertNodeRuntime() {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major < 22 || typeof globalThis.WebSocket !== 'function' || typeof globalThis.fetch !== 'function') {
    throw new Error(
      `Sightline CDP E2E requires Node.js 22+ with native WebSocket and fetch (detected Node ${process.versions.node}).`,
    );
  }
}

function parseArgs(argv) {
  const opts = {
    url: null,
    shotsDir: null,
    browser: process.env.CDP_BROWSER_BIN || null,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--url') {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) throw new Error('Missing value for --url');
      opts.url = val;
      i += 1;
    } else if (arg.startsWith('--url=')) {
      opts.url = arg.slice('--url='.length);
    } else if (arg === '--shots-dir') {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) throw new Error('Missing value for --shots-dir');
      opts.shotsDir = path.resolve(INVOKER_CWD, val);
      i += 1;
    } else if (arg.startsWith('--shots-dir=')) {
      opts.shotsDir = path.resolve(INVOKER_CWD, arg.slice('--shots-dir='.length));
    } else if (arg === '--browser') {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) throw new Error('Missing value for --browser');
      opts.browser = val;
      i += 1;
    } else if (arg.startsWith('--browser=')) {
      opts.browser = arg.slice('--browser='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printUsage() {
  console.log(
    [
      'Usage: node apps/web/scripts/cdp-e2e.mjs [options]',
      '',
      'Options:',
      '  --url <URL>        Target app URL (if omitted, spawns local `vite preview` automatically)',
      '  --shots-dir <dir>  Save verified PNG screenshots to <dir> (default: temp dir deleted on exit)',
      '  --browser <path>   Explicit Edge/Chrome binary path (or set CDP_BROWSER_BIN)',
      '  --json             Output structured JSON summary',
      '  -h, --help         Show this help message',
    ].join('\n'),
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => (port > 0 ? resolve(port) : reject(new Error('Failed to allocate TCP port'))));
    });
  });
}

function findBrowserBinary(explicitPath) {
  if (explicitPath) {
    if (!fs.existsSync(explicitPath)) {
      throw new Error(`Specified browser binary not found: ${explicitPath}`);
    }
    return explicitPath;
  }

  const candidates = [];
  if (process.platform === 'win32') {
    const pf86 = process.env['PROGRAMFILES(X86)'];
    const pf = process.env.PROGRAMFILES;
    const localApp = process.env.LOCALAPPDATA;
    if (pf) candidates.push(path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (pf86) candidates.push(path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (localApp) candidates.push(path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (pf86) candidates.push(path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    if (pf) candidates.push(path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    if (localApp) candidates.push(path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
    );
  }

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) return bin;
  }

  throw new Error(
    'Could not locate Chrome or Edge binary. Install Chrome/Edge or pass --browser <path> / CDP_BROWSER_BIN.',
  );
}

function killMarkerBrowsersWin32(profileDir, browserPid = 0) {
  if (!profileDir || process.platform !== 'win32') return;
  const marker = path.basename(profileDir).replace(/[^a-zA-Z0-9_-]/g, '');
  if (marker.length < 10) return;
  const pidClause =
    Number.isInteger(browserPid) && browserPid > 0 ? ` -or ($_.ParentProcessId -eq ${browserPid})` : '';
  // Use single-quoted WQL variable so CreateProcess/PowerShell 5.1 never strips double quotes
  const psCmd =
    `$f = 'Name=''chrome.exe'' OR Name=''msedge.exe'''; ` +
    `Get-CimInstance Win32_Process -Filter $f -ErrorAction SilentlyContinue | ` +
    `Where-Object { ($_.CommandLine -like '*${marker}*')${pidClause} } | ` +
    `ForEach-Object { ` +
    `& taskkill /PID $_.ProcessId /T /F 2>$null | Out-Null; ` +
    `Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue ` +
    `}`;
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 6000,
  });
  if (res.error || res.status !== 0) {
    spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 6000,
    });
  }
}

async function killProcessTree(proc, { graceMs = 2000, profileDir = '', browserPid = 0 } = {}) {
  const pid =
    Number.isInteger(browserPid) && browserPid > 0
      ? browserPid
      : Number.isInteger(proc?.pid)
        ? proc.pid
        : 0;
  if (proc) {
    const deadline = Date.now() + graceMs;
    while (proc.exitCode === null && Date.now() < deadline) {
      await sleep(100);
    }
  }
  if (pid && process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5000,
    });
  }
  if (profileDir) {
    killMarkerBrowsersWin32(profileDir, pid);
  }
  if (!proc || proc.exitCode !== null) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    // Ignore if already exited
  }
  const termDeadline = Date.now() + 2000;
  while (proc.exitCode === null && Date.now() < termDeadline) {
    await sleep(100);
  }
  if (proc.exitCode === null) {
    try {
      proc.kill('SIGKILL');
    } catch {
      // Already exited
    }
  }
}

async function removeDirWithRetries(dirPath, attempts = 24, browserPid = 0) {
  if (!dirPath || !fs.existsSync(dirPath)) return true;
  for (let i = 0; i < attempts; i += 1) {
    if (i === 1 || i === 4 || i === 10 || i === 16) {
      if (process.platform === 'win32' && Number.isInteger(browserPid) && browserPid > 0) {
        spawnSync('taskkill', ['/PID', String(browserPid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 5000,
        });
      }
      killMarkerBrowsersWin32(dirPath, browserPid);
    }
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (!fs.existsSync(dirPath)) return true;
    } catch {
      // Retry while OS releases Chromium profile handles
    }
    if (process.platform === 'win32' && fs.existsSync(dirPath)) {
      spawnSync('cmd.exe', ['/d', '/c', 'rmdir', '/s', '/q', dirPath], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
      });
      if (!fs.existsSync(dirPath)) return true;
    }
    await sleep(200);
  }
  return !fs.existsSync(dirPath);
}

async function isLocalWorkerReachable() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 450);
  try {
    const res = await fetch('http://127.0.0.1:8787/api/health', { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function startVitePreview() {
  const distIndex = path.join(WEB_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error(
      'apps/web/dist/index.html not found. Run `npm run build` first, or pass `--url <URL>`.',
    );
  }

  const viteCandidates = [
    path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js'),
    path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
  ];
  const viteBin = viteCandidates.find((p) => fs.existsSync(p));
  if (!viteBin) {
    throw new Error('Could not locate vite CLI binary. Run `npm ci` first.');
  }

  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}`;
  const stderrChunks = [];
  const proc = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: WEB_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  proc.stderr?.on('data', (chunk) => stderrChunks.push(chunk.toString('utf8')));

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(
        `vite preview exited early (code ${proc.exitCode}): ${stderrChunks.join('').trim()}`,
      );
    }
    try {
      const res = await fetch(url);
      if (res.ok) {
        return { url, proc };
      }
    } catch {
      // Server still booting
    }
    await sleep(150);
  }

  await killProcessTree(proc);
  throw new Error(`Timed out waiting for vite preview on ${url}`);
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();

    ws.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data);
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }
      if (typeof msg.method === 'string') {
        const set = this.listeners.get(msg.method);
        if (set) {
          for (const handler of [...set]) {
            try {
              handler(msg.params ?? {});
            } catch {
              // Keep listener dispatch isolated
            }
          }
        }
      }
    });

    ws.addEventListener('close', () => {
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`CDP socket closed while waiting for ${entry.method}`));
        this.pending.delete(id);
      }
    });
  }

  send(method, params = {}, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error(`CDP socket is not open for ${method}`));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(eventName, handler) {
    let set = this.listeners.get(eventName);
    if (!set) {
      set = new Set();
      this.listeners.set(eventName, set);
    }
    set.add(handler);
    return () => set.delete(handler);
  }

  once(eventName, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for CDP event ${eventName} (${timeoutMs}ms)`));
      }, timeoutMs);
      const off = this.on(eventName, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Page evaluation exception';
      throw new Error(desc);
    }
    return res.result?.value;
  }

  async waitFor(fnExpr, { timeoutMs = 5000, intervalMs = 60, label = 'condition' } = {}) {
    const started = Date.now();
    let lastVal = null;
    while (Date.now() - started <= timeoutMs) {
      lastVal = await this.eval(`(() => { return (${fnExpr}); })()`);
      if (lastVal) {
        return { value: lastVal, elapsedMs: Date.now() - started };
      }
      await sleep(intervalMs);
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label} (last=${JSON.stringify(lastVal)})`);
  }

  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
      screenWidth: width,
      screenHeight: height,
    });
  }

  async navigateCold(url, { waitForLoad = true } = {}) {
    await this.send('Network.setCacheDisabled', { cacheDisabled: true });

    // Navigate via about:blank first so same-URL viewport probes always perform a fresh cold mount
    try {
      const blankLoaded = this.once('Page.loadEventFired', 5000);
      await this.send('Page.navigate', { url: 'about:blank' });
      await blankLoaded;
    } catch {
      // Proceed even if initial target was already on about:blank
    }

    let domReadyAt = null;
    const domReadyPromise = this.once('Page.domContentEventFired', 15000).then(() => {
      domReadyAt = Date.now();
    });
    const loadPromise = this.once('Page.loadEventFired', 20000);

    const navStartedAt = Date.now();
    await this.send('Page.navigate', { url });
    await domReadyPromise;
    if (waitForLoad) {
      await loadPromise;
    }
    return {
      navStartedAt,
      domReadyAt: domReadyAt ?? Date.now(),
      loadPromise,
      loadAt: Date.now(),
    };
  }

  async clickPoint(x, y) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
  }

  async pressShortcut({ key, code, keyCode, modifiers = 0 }) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      modifiers,
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      modifiers,
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
  }

  async capturePng(outPath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(outPath, buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return { path: outPath, bytes: buf.byteLength, sha256 };
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore close error
    }
  }
}

async function launchBrowserAndConnect(browserBin, profileDir) {
  const debugPort = await getFreePort();
  const args = [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-client-side-phishing-detection',
    '--disable-domain-reliability',
    '--disable-features=OptimizationHints,OptimizationGuideModelDownloading,MediaRouter,InterestFeedContentSuggestions',
    '--no-pings',
    '--disable-crash-reporter',
    '--no-crash-upload',
    '--disable-background-mode',
    '--disable-breakpad',
    '--disable-gpu-shader-disk-cache',
    '--disk-cache-size=1',
    '--disable-sync',
    '--disable-extensions',
    '--disable-default-apps',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=1440,900',
    'about:blank',
  ];

  const proc = spawn(browserBin, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  const stderrChunks = [];
  proc.stderr?.on('data', (c) => stderrChunks.push(c.toString('utf8')));

  const listUrl = `http://127.0.0.1:${debugPort}/json/list`;
  let wsUrl = null;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(
        `Browser exited early (code ${proc.exitCode}): ${stderrChunks.join('').slice(0, 400)}`,
      );
    }
    try {
      const res = await fetch(listUrl);
      if (res.ok) {
        const targets = await res.json();
        const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget) {
          wsUrl = pageTarget.webSocketDebuggerUrl;
          break;
        }
      }
    } catch {
      // Debugger HTTP endpoint not ready yet
    }
    await sleep(150);
  }

  if (!wsUrl) {
    await killProcessTree(proc, { profileDir, browserPid: proc.pid ?? 0 });
    throw new Error(`Timed out waiting for CDP target at ${listUrl}`);
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket connection timed out')), 10000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`CDP WebSocket error: ${err?.message || 'connection failed'}`));
    });
  });

  return { proc, cdp: new CdpClient(ws) };
}

function buildUrlWithParam(baseUrl, key, value) {
  const u = new URL(baseUrl);
  u.searchParams.set(key, value);
  return u.toString();
}

function extractRootLinkHeaderFromDistHeaders(distHeadersPath) {
  if (!fs.existsSync(distHeadersPath)) return null;
  const lines = fs.readFileSync(distHeadersPath, 'utf8').split(/\r?\n/);
  let inRootBlock = false;
  const links = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(rawLine)) {
      inRootBlock = trimmed === '/';
      continue;
    }
    if (inRootBlock && /^link\s*:/i.test(trimmed)) {
      links.push(trimmed.replace(/^link\s*:\s*/i, '').trim());
    }
  }
  return links.length > 0 ? links.join(', ') : null;
}

async function runSuite(opts) {
  const browserBin = findBrowserBinary(opts.browser);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sightline-cdp-'));
  const downloadDir = path.join(profileDir, 'downloads');
  fs.mkdirSync(downloadDir, { recursive: true });

  const shotsDir = opts.shotsDir || path.join(profileDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });

  let previewProc = null;
  let browserProc = null;
  let browserPid = 0;
  let cdp = null;
  let targetUrl = opts.url;
  let useOfflineApiStub = false;

  const checks = [];
  const savedShots = [];
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  let allowExpected404Deck = false;
  let holdSessionPost = false;
  let delaySessionPostMs = 0;
  let delayedSessionPostsSeen = 0;
  const heldSessionRequestIds = [];
  const pendingDelayTimers = new Set();
  let interceptedApiMutations = 0;

  const record = (name, passed, detail) => {
    checks.push({ name, passed: Boolean(passed), detail });
  };

  const captureShot = async (filename) => {
    if (!cdp) return null;
    const info = await cdp.capturePng(path.join(shotsDir, filename));
    savedShots.push({ filename, ...info });
    return info;
  };

  const fulfillJson = async (requestId, statusCode, payloadObj) => {
    if (!cdp) return;
    const body = JSON.stringify(payloadObj);
    await cdp.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: statusCode,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(body).toString('base64'),
    });
  };

  const flushHeldSessionPosts = async () => {
    while (heldSessionRequestIds.length > 0) {
      const reqId = heldSessionRequestIds.shift();
      if (!reqId) continue;
      await fulfillJson(reqId, 200, { ok: false, cdpZeroCreditMock: true }).catch(() => {});
    }
  };

  const waitForPosterReadyWithin1s = async (domReadyAt, viewportLabel) => {
    const remainingBudget = Math.max(200, 1000 - (Date.now() - domReadyAt));
    const started = Date.now();
    let ready = false;
    let coldPosterImg = null;
    while (Date.now() - started <= remainingBudget) {
      const probe = await cdp.eval(`(() => {
        let posterReady = false;
        const nodes = Array.from(document.querySelectorAll('[data-poster-ready]'));
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (r.width > 10 && r.height > 10 && el.getAttribute('data-poster-ready') === 'true') {
            posterReady = true;
            break;
          }
        }
        const img = document.querySelector('[data-testid="mobile-portrait-pip"] img.avatar-instant-poster')
          || document.querySelector('[data-testid="mobile-portrait-pip"] img')
          || document.querySelector('img.avatar-instant-poster');
        let imgInfo = null;
        if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
          imgInfo = {
            src: img.currentSrc || img.getAttribute('src') || '',
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          };
        }
        return { posterReady, imgInfo };
      })()`);
      if (probe?.imgInfo && !coldPosterImg) {
        coldPosterImg = probe.imgInfo;
      }
      if (probe?.posterReady) {
        ready = true;
        break;
      }
      await sleep(35);
    }
    const elapsedFromDomMs = Date.now() - domReadyAt;
    return {
      ready: Boolean(ready),
      elapsedFromDomMs,
      within1s: Boolean(ready) && elapsedFromDomMs <= 1000,
      viewportLabel,
      coldPosterImg,
    };
  };

  const resolveColdPosterDimensions = async (capturedImg) => {
    if (capturedImg && capturedImg.naturalWidth > 0 && capturedImg.naturalHeight > 0) {
      return capturedImg;
    }
    return cdp.eval(`(async () => {
      const liveImg = document.querySelector('[data-testid="mobile-portrait-pip"] img.avatar-instant-poster')
        || document.querySelector('[data-testid="mobile-portrait-pip"] img');
      if (liveImg && liveImg.complete && liveImg.naturalWidth > 0 && liveImg.naturalHeight > 0) {
        return {
          src: liveImg.currentSrc || liveImg.getAttribute('src') || '',
          naturalWidth: liveImg.naturalWidth,
          naturalHeight: liveImg.naturalHeight,
        };
      }
      const resources = performance.getEntriesByType('resource')
        .map((r) => r.name)
        .filter((name) => /\\/samples\\/[^?#]*poster[^?#]*\\.webp/i.test(name));
      const candidateUrl =
        resources.find((u) => /portrait/i.test(u)) || resources[resources.length - 1] || null;
      if (!candidateUrl) return null;
      return await new Promise((resolve) => {
        const probe = new Image();
        probe.onload = () =>
          resolve({
            src: candidateUrl,
            naturalWidth: probe.naturalWidth,
            naturalHeight: probe.naturalHeight,
          });
        probe.onerror = () => resolve(null);
        probe.src = candidateUrl;
      });
    })()`);
  };

  const measureMobileTetherAndPip = async (viewportLabel, coldPosterCandidate) => {
    const geom = await cdp.eval(`(() => {
      const svg = document.querySelector('.exhibit-svg-root');
      const pip = document.querySelector('[data-testid="mobile-portrait-pip"]');
      if (!svg || !pip) {
        return { ok: false, reason: 'missing svg or mobile-portrait-pip' };
      }
      const path =
        svg.querySelector('[data-testid="exhibit-tether-line"]') ||
        svg.querySelector('.exhibit-tether-line') ||
        svg.querySelector('.exhibit-tether');
      const dot =
        svg.querySelector('[data-testid="exhibit-tether-dot"]') ||
        svg.querySelector('.exhibit-tether + circle') ||
        svg.querySelector('.exhibit-tether-line + circle') ||
        (path && path.nextElementSibling && path.nextElementSibling.tagName.toLowerCase() === 'circle'
          ? path.nextElementSibling
          : null);
      if (!path) {
        return { ok: false, reason: 'missing mobile tether path' };
      }
      const pipRect = pip.getBoundingClientRect();
      const pipCenterX = pipRect.left + pipRect.width / 2;
      let tetherEndX = null;
      let tetherEndY = null;
      if (dot) {
        const dr = dot.getBoundingClientRect();
        if (dr.width > 0 && dr.height > 0) {
          tetherEndX = dr.left + dr.width / 2;
          tetherEndY = dr.top + dr.height / 2;
        }
      }
      if (tetherEndX === null) {
        const dAttr = path.getAttribute('d') || '';
        const nums = dAttr.match(/-?\\d+(?:\\.\\d+)?/g);
        const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
        if (nums && nums.length >= 2 && ctm) {
          const pt = new DOMPoint(
            Number(nums[nums.length - 2]),
            Number(nums[nums.length - 1]),
          ).matrixTransform(ctm);
          tetherEndX = pt.x;
          tetherEndY = pt.y;
        }
      }
      if (tetherEndX === null || pipRect.width <= 0) {
        return { ok: false, reason: 'unable to project tether endpoint' };
      }
      const offsetPx = Math.round((tetherEndX - pipCenterX) * 10) / 10;
      const tetherInsidePipX =
        tetherEndX >= pipRect.left - 1 &&
        tetherEndX <= pipRect.right + 1 &&
        Math.abs(offsetPx) <= 10;
      return {
        ok: true,
        pipLeft: Math.round(pipRect.left * 10) / 10,
        pipRight: Math.round(pipRect.right * 10) / 10,
        pipCenterX: Math.round(pipCenterX * 10) / 10,
        pipSize: Math.round(pipRect.width) + 'x' + Math.round(pipRect.height),
        tetherEndX: Math.round(tetherEndX * 10) / 10,
        tetherEndY: tetherEndY !== null ? Math.round(tetherEndY * 10) / 10 : null,
        offsetPx,
        tetherInsidePipX,
      };
    })()`);
    const poster = await resolveColdPosterDimensions(coldPosterCandidate);
    const portraitPosterOk = Boolean(
      poster && poster.naturalWidth > 0 && poster.naturalHeight > poster.naturalWidth,
    );
    return {
      viewport: viewportLabel,
      ...geom,
      poster,
      portraitPosterOk,
    };
  };

  const waitForApiReadyState = async ({ timeoutMs = 6000, requireDesktopCta = true } = {}) => {
    try {
      const waitRes = await cdp.waitFor(
        `(() => {
          const badge = (document.querySelector('.status-badge-dark')?.textContent || '').trim();
          const cta = (document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.textContent || '').trim();
          const badgeReady = /\\bAPI Ready\\b/i.test(badge);
          const ctaReady = /Start Live Session/i.test(cta);
          if (${requireDesktopCta ? 'badgeReady && ctaReady' : 'badgeReady'}) {
            return { badge, cta, badgeReady, ctaReady };
          }
          return null;
        })()`,
        { timeoutMs, intervalMs: 80, label: 'API Ready / Start Live Session' },
      );
      return { ready: true, ...waitRes.value };
    } catch {
      const current = await cdp.eval(`(() => {
        const badge = (document.querySelector('.status-badge-dark')?.textContent || '').trim();
        const cta = (document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.textContent || '').trim();
        return {
          badge,
          cta,
          badgeReady: /\\bAPI Ready\\b/i.test(badge),
          ctaReady: /Start Live Session/i.test(cta),
        };
      })()`);
      return { ready: false, ...current };
    }
  };

  const selectDesktopExhibit = async (labelRegexSource, waitExpr, label) => {
    await cdp.eval(`(() => {
      const trigger = document.querySelector('.exhibit-library-trigger');
      if (!trigger) throw new Error('Exhibit library trigger not found');
      if (!document.querySelector('#exhibit-library-popover')) {
        trigger.click();
      }
    })()`);
    await cdp.waitFor(`Boolean(document.querySelector('#exhibit-library-popover'))`, {
      timeoutMs: 5000,
      label: '#exhibit-library-popover',
    });
    await cdp.eval(`(() => {
      const re = new RegExp(${JSON.stringify(labelRegexSource)}, 'i');
      const items = Array.from(document.querySelectorAll('#exhibit-library-popover button[role="menuitemradio"]'));
      const match = items.find((b) => re.test(b.textContent || ''));
      if (!match) throw new Error('Exhibit menu item not found for ' + ${JSON.stringify(label)});
      match.click();
    })()`);
    await cdp.waitFor(waitExpr, { timeoutMs: 5000, label });
  };

  const measureLayoutAndPins = async () =>
    cdp.eval(`(() => {
      const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      const stageEl = document.querySelector('.stage-dark');
      const stageRect = stageEl ? stageEl.getBoundingClientRect() : null;
      const stagePct = stageRect ? (stageRect.height / window.innerHeight) * 100 : 0;
      const pinNodes = Array.from(document.querySelectorAll('[data-pin-group]'));
      const pinSizes = pinNodes.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-pin-group'),
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      });
      const minPinW = pinSizes.length > 0 ? Math.min(...pinSizes.map((p) => p.width)) : 0;
      const minPinH = pinSizes.length > 0 ? Math.min(...pinSizes.map((p) => p.height)) : 0;
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        overflowPx,
        stageHeightPx: stageRect ? Math.round(stageRect.height * 10) / 10 : 0,
        stagePct: Math.round(stagePct * 10) / 10,
        pinCount: pinSizes.length,
        minPinW,
        minPinH,
        pinSizes,
      };
    })()`);

  try {
    if (!targetUrl) {
      const started = await startVitePreview();
      targetUrl = started.url;
      previewProc = started.proc;
      useOfflineApiStub = !(await isLocalWorkerReachable());
    }

    const launched = await launchBrowserAndConnect(browserBin, profileDir);
    browserProc = launched.proc;
    browserPid = launched.proc?.pid ?? 0;
    cdp = launched.cdp;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');

    try {
      await cdp.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadDir,
      });
    } catch {
      try {
        await cdp.send('Page.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: downloadDir,
        });
      } catch {
        // Non-fatal if browser build restricts download policy override
      }
    }

    // ALWAYS intercept `/api/*` via CDP Fetch so non-GET mutations NEVER hit Sign-Speak (0 credits burned)
    // while read-only GET `/api/usage-summary` & `/api/decks/*` continue to live Worker (or offline stub when local)
    await cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }],
    });
    cdp.on('Fetch.requestPaused', async (ev) => {
      const reqUrl = ev.request?.url || '';
      const method = (ev.request?.method || 'GET').toUpperCase();
      try {
        if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
          interceptedApiMutations += 1;
          if (reqUrl.includes('/api/realtime/session')) {
            if (holdSessionPost) {
              heldSessionRequestIds.push(ev.requestId);
              return;
            }
            if (delaySessionPostMs > 0) {
              delayedSessionPostsSeen += 1;
              const reqId = ev.requestId;
              const delayMs = delaySessionPostMs;
              const timer = setTimeout(() => {
                pendingDelayTimers.delete(timer);
                void fulfillJson(reqId, 200, {
                  ok: false,
                  cdpZeroCreditMock: true,
                }).catch(() => {});
              }, delayMs);
              pendingDelayTimers.add(timer);
              return;
            }
            await fulfillJson(ev.requestId, 200, {
              ok: false,
              cdpZeroCreditMock: true,
            });
            return;
          }
          await fulfillJson(ev.requestId, 200, {
            ok: true,
            cdpZeroCreditMock: true,
          });
          return;
        }

        if (useOfflineApiStub) {
          if (reqUrl.includes('/api/usage-summary')) {
            await fulfillJson(ev.requestId, 200, {
              ok: true,
              available: true,
              signSpeakKeyConfigured: true,
              demoWindow: {
                dailyCapCr: 80,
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
            });
            return;
          }
          if (reqUrl.includes('/api/decks/deck_nonexistent12')) {
            await fulfillJson(ev.requestId, 404, {
              error: { code: 'not_found', message: 'Shared deck not found.' },
            });
            return;
          }
        }

        await cdp.send('Fetch.continueRequest', { requestId: ev.requestId });
      } catch {
        // Ignore race if page navigated away
      }
    });

    // Track console, uncaught page, and HTTP/network errors globally
    cdp.on('Runtime.exceptionThrown', (ev) => {
      const desc =
        ev.exceptionDetails?.exception?.description ||
        ev.exceptionDetails?.text ||
        'Uncaught page exception';
      pageErrors.push(desc);
    });

    cdp.on('Runtime.consoleAPICalled', (ev) => {
      if (ev.type !== 'error') return;
      const text = (ev.args || [])
        .map((a) => a.value ?? a.description ?? a.type)
        .join(' ');
      if (allowExpected404Deck && /404|deck_nonexistent12/i.test(text)) return;
      consoleErrors.push(text);
    });

    cdp.on('Log.entryAdded', (ev) => {
      if (ev.entry?.level !== 'error') return;
      const text = `${ev.entry.text || ''} ${ev.entry.url || ''}`.trim();
      if (allowExpected404Deck && /404|deck_nonexistent12/i.test(text)) return;
      consoleErrors.push(text);
    });

    cdp.on('Network.responseReceived', (ev) => {
      const status = ev.response?.status ?? 0;
      const reqUrl = ev.response?.url ?? '';
      if (status < 400) return;
      if (allowExpected404Deck && status === 404 && reqUrl.includes('/api/decks/deck_nonexistent12')) {
        return;
      }
      httpErrors.push(`HTTP ${status} ${reqUrl}`);
    });

    cdp.on('Network.loadingFailed', (ev) => {
      if (ev.canceled || ev.blockedReason === 'inspector') return;
      httpErrors.push(`LOAD_FAIL ${ev.errorText || 'unknown'} (${ev.type || 'resource'})`);
    });

    // =========================================================================
    // 1. DESKTOP 1440x900 COLD LOAD & CORE GEOMETRY
    // =========================================================================
    await cdp.setViewport(1440, 900, false);
    const deskNav = await cdp.navigateCold(targetUrl, { waitForLoad: false });
    const deskPoster = await waitForPosterReadyWithin1s(deskNav.domReadyAt, '1440x900');
    await deskNav.loadPromise;
    await sleep(150);
    const deskLayout = await measureLayoutAndPins();

    record(
      'desktop_1440_overflow',
      deskLayout.overflowPx === 0,
      `overflowPx=${deskLayout.overflowPx} (scrollWidth=${deskLayout.scrollWidth})`,
    );
    record(
      'desktop_1440_poster_ready_1s',
      deskPoster.within1s,
      `posterReady=${deskPoster.ready}, elapsedFromDomMs=${deskPoster.elapsedFromDomMs}ms`,
    );
    record(
      'desktop_1440_stage_dark_ge_60pct',
      deskLayout.stagePct >= 60,
      `stageHeight=${deskLayout.stageHeightPx}px (${deskLayout.stagePct}% of 900px)`,
    );
    record(
      'desktop_1440_pin_targets_ge_44px',
      deskLayout.pinCount >= 4 && deskLayout.minPinW >= 44 && deskLayout.minPinH >= 44,
      `pins=${deskLayout.pinCount}, min=${deskLayout.minPinW}x${deskLayout.minPinH}px`,
    );

    // =========================================================================
    // 1b. API READY / START LIVE SESSION BEFORE MAIN README CAPTURE (v1.5 #34)
    // =========================================================================
    const apiReadyMain = await waitForApiReadyState({ timeoutMs: 6000, requireDesktopCta: true });
    record(
      'desktop_1440_api_ready_readme_capture',
      apiReadyMain.ready && apiReadyMain.badgeReady && apiReadyMain.ctaReady,
      `badge="${apiReadyMain.badge}", cta="${apiReadyMain.cta}"`,
    );
    await captureShot('desktop-1440-main.png');

    // =========================================================================
    // 2. PLAY ASL CANVAS CORNER ALPHA === 0
    // =========================================================================
    try {
      const clickedPlay = await cdp.eval(`(() => {
        const btn = document.querySelector('.avatar-play-btn');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (!clickedPlay) throw new Error('Could not find .avatar-play-btn');

      const alphaResult = await cdp.waitFor(
        `(() => {
          const frame = document.querySelector('.avatar-preview-frame[data-playing="true"]');
          if (!frame) return null;
          const canvas = frame.querySelector('canvas.avatar-poster-canvas') || frame.querySelector('canvas');
          if (!canvas || canvas.width <= 4 || canvas.height <= 4) return null;
          let ctx = canvas.getContext('2d');
          let imgData;
          if (ctx) {
            imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          } else {
            const tmp = document.createElement('canvas');
            tmp.width = canvas.width;
            tmp.height = canvas.height;
            const tctx = tmp.getContext('2d');
            if (!tctx) return null;
            tctx.drawImage(canvas, 0, 0);
            imgData = tctx.getImageData(0, 0, canvas.width, canvas.height).data;
          }
          const w = canvas.width;
          const h = canvas.height;
          const topLeftAlpha = imgData[3];
          const topRightAlpha = imgData[(w - 1) * 4 + 3];
          let opaque = 0;
          let transparent = 0;
          const total = w * h;
          for (let p = 3; p < imgData.length; p += 16) {
            if (imgData[p] === 0) transparent += 1;
            else if (imgData[p] > 200) opaque += 1;
          }
          const sampled = Math.max(1, Math.floor(total / 4));
          if (opaque < 50) return null;
          return {
            width: w,
            height: h,
            topLeftAlpha,
            topRightAlpha,
            opaqueSampled: opaque,
            transparentPct: Math.round((transparent / sampled) * 1000) / 10,
          };
        })()`,
        { timeoutMs: 8000, intervalMs: 120, label: 'Play ASL rendered transparent canvas' },
      );

      const d = alphaResult.value;
      record(
        'desktop_1440_play_asl_corner_alpha_0',
        d.topLeftAlpha === 0 && d.topRightAlpha === 0 && d.transparentPct >= 10,
        `topLeft.a=${d.topLeftAlpha}, topRight.a=${d.topRightAlpha}, transparent=${d.transparentPct}%, canvas=${d.width}x${d.height}`,
      );
      await captureShot('desktop-1440-play-asl.png');
      // Pause playback so subsequent assertions run on a steady frame
      await cdp.eval(`document.querySelector('.avatar-play-btn')?.click()`);
      await sleep(150);
    } catch (err) {
      record('desktop_1440_play_asl_corner_alpha_0', false, err.message);
    }

    // =========================================================================
    // 3. COMPARE LEGACY PIP — ghostOverlapsCallout === false
    // =========================================================================
    try {
      // Select Pin 2 (Stepped Leader) via real pointer click on the SVG pin hit circle
      const pin2Center = await cdp.eval(`(() => {
        const pin = document.querySelector('[data-pin-group="noaa-leader"]')
          || document.querySelectorAll('[data-pin-group]')[1];
        if (!pin) return null;
        const r = pin.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (!pin2Center) throw new Error('Pin 2 not found on stage');
      await cdp.clickPoint(pin2Center.x, pin2Center.y);
      await sleep(220);

      // Open Avatar popover and enable Compare Legacy PiP
      await cdp.eval(`(() => {
        const btn = document.querySelector('button[aria-controls="avatar-controls-popover"]');
        if (!btn) throw new Error('Avatar popover trigger not found');
        btn.click();
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('#avatar-controls-popover'))`, {
        timeoutMs: 2500,
        label: 'avatar popover',
      });
      await cdp.eval(`(() => {
        const items = Array.from(document.querySelectorAll('#avatar-controls-popover button'));
        const pipBtn = items.find((b) => /Compare Legacy PiP/i.test(b.textContent || ''));
        if (!pipBtn) throw new Error('Compare Legacy PiP button not found');
        pipBtn.click();
      })()`);

      await cdp.waitFor(`Boolean(document.querySelector('.saccade-compare-hud'))`, {
        timeoutMs: 2500,
        label: 'saccade compare HUD',
      });

      // Ensure Legacy PiP placement is active so .spatial-anchor-ghost renders
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.saccade-mode-toggle button'));
        const legacyBtn = btns.find((b) => /Legacy PiP/i.test(b.textContent || ''));
        if (legacyBtn && legacyBtn.getAttribute('aria-pressed') !== 'true') {
          legacyBtn.click();
        }
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('.spatial-anchor-ghost'))`, {
        timeoutMs: 2500,
        label: '.spatial-anchor-ghost',
      });
      await sleep(200);

      const pipCheck = await cdp.eval(`(() => {
        const ghost = document.querySelector('.spatial-anchor-ghost');
        const callout = document.querySelector('.exhibit-pin-label-bg');
        const stage = document.querySelector('.stage-dark');
        if (!ghost || !callout || !stage) return { ok: false, reason: 'missing element' };
        const g = ghost.getBoundingClientRect();
        const c = callout.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        const ovW = Math.max(0, Math.min(g.right, c.right) - Math.max(g.left, c.left));
        const ovH = Math.max(0, Math.min(g.bottom, c.bottom) - Math.max(g.top, c.top));
        const ghostOverlapsCallout = ovW > 0.5 && ovH > 0.5;
        const insideStage = g.top >= s.top - 2 && g.bottom <= s.bottom + 2 && g.left >= s.left - 2 && g.right <= s.right + 2;
        return {
          ok: true,
          ghostOverlapsCallout,
          overlapPx: { w: Math.round(ovW * 10) / 10, h: Math.round(ovH * 10) / 10 },
          insideStage,
        };
      })()`);

      record(
        'desktop_1440_legacy_pip_no_overlap',
        pipCheck.ok && pipCheck.ghostOverlapsCallout === false,
        `ghostOverlapsCallout=${pipCheck.ghostOverlapsCallout}, overlap=${JSON.stringify(pipCheck.overlapPx)}, insideStage=${pipCheck.insideStage}`,
      );
      await captureShot('desktop-1440-legacy-pip.png');

      // Reset Compare Legacy PiP off
      await cdp.eval(`(() => {
        document.querySelector('button[aria-controls="avatar-controls-popover"]')?.click();
      })()`);
      await sleep(120);
      await cdp.eval(`(() => {
        const items = Array.from(document.querySelectorAll('#avatar-controls-popover button'));
        items.find((b) => /Compare Legacy PiP/i.test(b.textContent || ''))?.click();
      })()`);
      await sleep(180);
    } catch (err) {
      record('desktop_1440_legacy_pip_no_overlap', false, err.message);
    }

    // =========================================================================
    // 3b. ALPHA MATTE TUNER EXPANDED POPOVER UNCLIPPED & UNTRUNCATED (v1.4 #25)
    // =========================================================================
    try {
      const popoverOpenAlready = await cdp.eval(
        `Boolean(document.querySelector('#avatar-controls-popover'))`,
      );
      if (!popoverOpenAlready) {
        await cdp.eval(`(() => {
          const btn = document.querySelector('button[aria-controls="avatar-controls-popover"]');
          if (!btn) throw new Error('Avatar popover trigger not found');
          btn.click();
        })()`);
        await cdp.waitFor(`Boolean(document.querySelector('#avatar-controls-popover'))`, {
          timeoutMs: 3000,
          label: '#avatar-controls-popover',
        });
      }

      const panelOpenAlready = await cdp.eval(
        `Boolean(document.querySelector('[data-testid="alpha-tuner-panel"]'))`,
      );
      if (!panelOpenAlready) {
        await cdp.eval(`(() => {
          const pop = document.querySelector('#avatar-controls-popover');
          const toggle = pop?.querySelector('button[aria-controls="alpha-tuner-panel"]')
            || Array.from(pop?.querySelectorAll('button') ?? []).find((b) => /Alpha Matte Tuner/i.test(b.textContent || ''));
          if (!toggle) throw new Error('Alpha Matte Tuner toggle not found');
          toggle.click();
        })()`);
        await cdp.waitFor(`Boolean(document.querySelector('[data-testid="alpha-tuner-panel"]'))`, {
          timeoutMs: 5000,
          label: '[data-testid="alpha-tuner-panel"]',
        });
      }
      await sleep(220);

      const tunerCheck = await cdp.eval(`(() => {
        const pop = document.querySelector('#avatar-controls-popover')
          || document.querySelector('.stage-controls-popover');
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        if (!pop || !panel) return { ok: false, reason: 'missing popover or alpha-tuner-panel' };
        const popRect = pop.getBoundingClientRect();
        const dragBtn = Array.from(pop.querySelectorAll('button')).find((b) =>
          /Drag Avatar/i.test(b.textContent || ''),
        );
        const darkStudioBtn = Array.from(panel.querySelectorAll('button')).find((b) =>
          /Dark Studio/i.test(b.textContent || ''),
        );
        if (!dragBtn || !darkStudioBtn) {
          return {
            ok: false,
            reason: 'missing button',
            hasDrag: Boolean(dragBtn),
            hasDarkStudio: Boolean(darkStudioBtn),
          };
        }
        let clipTop = 0;
        let clipBottom = window.innerHeight;
        let ancestor = dragBtn.parentElement;
        while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
          const cs = getComputedStyle(ancestor);
          const ov = (cs.overflowY || cs.overflow || '').toLowerCase();
          if (/(hidden|clip|auto|scroll)/.test(ov)) {
            const ar = ancestor.getBoundingClientRect();
            clipTop = Math.max(clipTop, ar.top);
            clipBottom = Math.min(clipBottom, ar.bottom);
          }
          ancestor = ancestor.parentElement;
        }
        const dragRect = dragBtn.getBoundingClientRect();
        const dragVisible =
          dragRect.width > 0 &&
          dragRect.height > 0 &&
          dragRect.top >= clipTop - 1 &&
          dragRect.bottom <= clipBottom + 1;
        const darkStudioFits = darkStudioBtn.scrollWidth <= darkStudioBtn.clientWidth + 1;
        return {
          ok: true,
          popoverTop: Math.round(popRect.top * 10) / 10,
          popoverBottom: Math.round(popRect.bottom * 10) / 10,
          clipTop: Math.round(clipTop * 10) / 10,
          dragTop: Math.round(dragRect.top * 10) / 10,
          dragVisible,
          darkStudioScrollW: darkStudioBtn.scrollWidth,
          darkStudioClientW: darkStudioBtn.clientWidth,
          darkStudioFits,
        };
      })()`);

      record(
        'desktop_1440_alpha_tuner_unclipped',
        tunerCheck.ok &&
          tunerCheck.popoverTop >= 0 &&
          tunerCheck.dragVisible &&
          tunerCheck.darkStudioFits,
        JSON.stringify(tunerCheck),
      );
      await captureShot('desktop-1440-alpha-tuner.png');
    } catch (err) {
      record('desktop_1440_alpha_tuner_unclipped', false, err.message);
    }

    // =========================================================================
    // 3b-2. ALPHA MATTE TUNER elementsFromPoint AT 1440x900 & 1280x680 (v1.5 #30)
    //       & 1280x680 ZERO-SCROLL CONTAINMENT / HITABILITY CHECK (v1.6 #36)
    // =========================================================================
    let recorded1280AlphaNoScroll = false;
    try {
      const probeAlphaTunerSubnavClearance = async (width, height) => {
        await cdp.setViewport(width, height, false);
        await sleep(200);

        const popOpen = await cdp.eval(`Boolean(document.querySelector('#avatar-controls-popover'))`);
        if (!popOpen) {
          await cdp.eval(`(() => {
            const btn = document.querySelector('button[aria-controls="avatar-controls-popover"]');
            if (!btn) throw new Error('Avatar popover trigger not found');
            btn.click();
          })()`);
          await cdp.waitFor(`Boolean(document.querySelector('#avatar-controls-popover'))`, {
            timeoutMs: 3000,
            label: `#avatar-controls-popover (${width}x${height})`,
          });
        }

        const panelOpen = await cdp.eval(
          `Boolean(document.querySelector('[data-testid="alpha-tuner-panel"]'))`,
        );
        if (!panelOpen) {
          await cdp.eval(`(() => {
            const pop = document.querySelector('#avatar-controls-popover');
            const toggle = pop?.querySelector('button[aria-controls="alpha-tuner-panel"]')
              || Array.from(pop?.querySelectorAll('button') ?? []).find((b) => /Alpha Matte Tuner/i.test(b.textContent || ''));
            if (!toggle) throw new Error('Alpha Matte Tuner toggle not found');
            toggle.click();
          })()`);
          await cdp.waitFor(`Boolean(document.querySelector('[data-testid="alpha-tuner-panel"]'))`, {
            timeoutMs: 5000,
            label: `[data-testid="alpha-tuner-panel"] (${width}x${height})`,
          });
        }
        await sleep(200);

        return cdp.eval(`(() => {
          const subnav = document.querySelector('header.subnav, .subnav');
          const pop = document.querySelector('#avatar-controls-popover')
            || document.querySelector('.stage-controls-popover');
          const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
          if (!pop || !panel) return { ok: false, reason: 'missing popover or panel' };
          const dragBtn = Array.from(pop.querySelectorAll('button')).find((b) =>
            /Drag Avatar/i.test(b.textContent || ''),
          );
          if (!dragBtn) return { ok: false, reason: 'missing Drag Avatar button' };
          const subnavBottom = subnav ? subnav.getBoundingClientRect().bottom : 0;
          const popRect = pop.getBoundingClientRect();
          const dragRect = dragBtn.getBoundingClientRect();
          const occludedPxBySubnav = Math.max(0, Math.round((subnavBottom - popRect.top) * 10) / 10);
          const dragOccludedPxBySubnav = Math.max(0, Math.round((subnavBottom - dragRect.top) * 10) / 10);
          const sampleX = dragRect.left + dragRect.width / 2;
          const sampleY = dragRect.top + Math.min(4, Math.max(1, dragRect.height / 2));
          const inViewport =
            sampleX >= 0 &&
            sampleY >= 0 &&
            sampleX <= window.innerWidth &&
            sampleY <= window.innerHeight;
          const stack = inViewport ? document.elementsFromPoint(sampleX, sampleY) : [];
          const topEl = stack[0] ?? null;
          const topTag = topEl
            ? topEl.tagName.toLowerCase() +
              (topEl.className && typeof topEl.className === 'string'
                ? '.' + topEl.className.trim().split(/\\s+/).slice(0, 2).join('.')
                : '')
            : 'none';
          const hitsPopoverButton = Boolean(
            topEl && (topEl === dragBtn || dragBtn.contains(topEl) || topEl.closest('button') === dragBtn),
          );
          const hitsSubnav = Boolean(topEl && topEl.closest('.subnav'));
          const pass =
            popRect.top >= subnavBottom + 4 &&
            occludedPxBySubnav === 0 &&
            dragOccludedPxBySubnav === 0 &&
            hitsPopoverButton &&
            !hitsSubnav;
          return {
            ok: true,
            pass,
            subnavBottom: Math.round(subnavBottom * 10) / 10,
            popoverTop: Math.round(popRect.top * 10) / 10,
            dragTop: Math.round(dragRect.top * 10) / 10,
            occludedPxBySubnav,
            dragOccludedPxBySubnav,
            hitsPopoverButton,
            hitsSubnav,
            topTag,
          };
        })()`);
      };

      const alpha1440 = await probeAlphaTunerSubnavClearance(1440, 900);
      // Close before resizing to 1280x680 so fresh open layout/clamping is verified cleanly
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(100);
      await cdp.eval(`(() => {
        if (document.querySelector('#avatar-controls-popover')) {
          document.querySelector('button[aria-controls="avatar-controls-popover"]')?.click();
        }
      })()`);
      await sleep(100);
      const alpha1280 = await probeAlphaTunerSubnavClearance(1280, 680);
      await captureShot('desktop-1280x680-alpha-tuner.png');

      record(
        'desktop_1440_1280_alpha_tuner_elements_from_point',
        Boolean(alpha1440.ok && alpha1440.pass && alpha1280.ok && alpha1280.pass),
        `1440x900=${JSON.stringify(alpha1440)}, 1280x680=${JSON.stringify(alpha1280)}`,
      );

      // (36) desktop_1280_alpha_tuner_no_scroll_clip
      const alpha1280NoScroll = await cdp.eval(`(() => {
        const pop = document.querySelector('#avatar-controls-popover')
          || document.querySelector('.stage-controls-popover');
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        if (!pop || !panel) return { ok: false, reason: 'missing popover or alpha-tuner-panel' };
        const buttons = Array.from(pop.querySelectorAll('button'));
        const dragBtn = buttons.find((b) => /Drag Avatar/i.test(b.textContent || ''));
        const stopBtn = buttons.find((b) => /Stop Signing/i.test(b.textContent || ''));
        if (!dragBtn || !stopBtn) {
          return { ok: false, reason: 'missing Drag Avatar or Stop Signing button' };
        }
        const popRect = pop.getBoundingClientRect();
        const stopRect = stopBtn.getBoundingClientRect();
        const popoverScrollHeight = pop.scrollHeight;
        const popoverClientHeight = pop.clientHeight;
        const stopSigningVisibleWithoutScroll =
          pop.scrollTop === 0 &&
          stopRect.width > 0 &&
          stopRect.height > 0 &&
          stopRect.top >= popRect.top - 0.5 &&
          stopRect.bottom <= popRect.bottom + 0.5 &&
          stopRect.top >= 0 &&
          stopRect.bottom <= window.innerHeight;

        const toolbarBtns = Array.from(
          document.querySelectorAll('.stage-floating-controls > button.stage-pill-control'),
        );
        const pinStudioBtn = toolbarBtns.find((b) => /Pin Studio/i.test(b.textContent || ''));
        const studyBtn = toolbarBtns.find((b) => /\\bStudy\\b/i.test(b.textContent || ''));
        const rectOverlaps = (a, b) => {
          if (!a || !b) return false;
          const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
          const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
          return w > 0.5 && h > 0.5;
        };
        const overlapsPinStudioBtn = rectOverlaps(popRect, pinStudioBtn?.getBoundingClientRect());
        const overlapsStudyBtn = rectOverlaps(popRect, studyBtn?.getBoundingClientRect());

        const hitButton = (btn) => {
          const r = btn.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) {
            return { hit: false, topTag: 'out-of-viewport' };
          }
          const topEl = document.elementsFromPoint(cx, cy)[0] ?? null;
          const hit = Boolean(topEl && (topEl === btn || btn.contains(topEl) || topEl.closest('button') === btn));
          const topTag = topEl
            ? topEl.tagName.toLowerCase() +
              (typeof topEl.className === 'string' && topEl.className.trim()
                ? '.' + topEl.className.trim().split(/\\s+/).slice(0, 2).join('.')
                : '')
            : 'none';
          return { hit, topTag };
        };
        const dragHit = hitButton(dragBtn);
        const stopHit = hitButton(stopBtn);

        const pass =
          popoverScrollHeight <= popoverClientHeight &&
          stopSigningVisibleWithoutScroll === true &&
          overlapsPinStudioBtn === false &&
          dragHit.hit === true &&
          stopHit.hit === true;
        return {
          ok: true,
          pass,
          popoverScrollHeight,
          popoverClientHeight,
          stopSigningVisibleWithoutScroll,
          overlapsPinStudioBtn,
          overlapsStudyBtn,
          dragHit,
          stopHit,
        };
      })()`);

      recorded1280AlphaNoScroll = true;
      record(
        'desktop_1280_alpha_tuner_no_scroll_clip',
        Boolean(alpha1280NoScroll.ok && alpha1280NoScroll.pass),
        JSON.stringify(alpha1280NoScroll),
      );
    } catch (err) {
      record('desktop_1440_1280_alpha_tuner_elements_from_point', false, err.message);
      if (!recorded1280AlphaNoScroll) {
        record('desktop_1280_alpha_tuner_no_scroll_clip', false, err.message);
      }
    } finally {
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
      await sleep(120);
      await cdp
        .eval(`(() => {
          if (document.querySelector('#avatar-controls-popover')) {
            document.querySelector('button[aria-controls="avatar-controls-popover"]')?.click();
          }
        })()`)
        .catch(() => {});
      await cdp.setViewport(1440, 900, false).catch(() => {});
      await sleep(150);
    }

    // =========================================================================
    // 3b-3. DESKTOP 1280x680 ZERO OUTER PAGE SCROLLBAR (v1.7 #43)
    // =========================================================================
    try {
      await cdp.setViewport(1280, 680, false);
      await sleep(180);
      const scroll1280 = await cdp.eval(`(() => {
        const scrollHeight = document.documentElement.scrollHeight;
        const clientHeight = document.documentElement.clientHeight;
        const innerHeight = window.innerHeight;
        const overflowY = Math.max(0, scrollHeight - innerHeight);
        const overflowX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        return { scrollHeight, clientHeight, innerHeight, overflowY, overflowX };
      })()`);
      record(
        'desktop_1280x680_zero_outer_page_scrollbar',
        scroll1280.scrollHeight <= 680 && scroll1280.overflowX === 0,
        JSON.stringify(scroll1280),
      );
    } catch (err) {
      record('desktop_1280x680_zero_outer_page_scrollbar', false, err.message);
    } finally {
      await cdp.setViewport(1440, 900, false).catch(() => {});
      await sleep(150);
    }

    // =========================================================================
    // 3c. NOAA -> JWST -> DNA TETHER FLUSH TO CARD BORDER <= 4PX (v1.4 #24)
    // =========================================================================
    try {
      const measureLiveCardTether = async () =>
        cdp.eval(`(() => {
          const svg = document.querySelector('.exhibit-svg-root');
          const path = svg?.querySelector('.exhibit-tether');
          const dot = svg?.querySelector('.exhibit-tether + circle');
          const card = document.querySelector('.avatar-live-first-card');
          if (!svg || !path || !card) {
            return { ok: false, reason: 'missing svg, tether, or avatar-live-first-card' };
          }
          const cr = card.getBoundingClientRect();
          let dotX = null;
          let dotY = null;
          if (dot) {
            const dr = dot.getBoundingClientRect();
            dotX = dr.left + dr.width / 2;
            dotY = dr.top + dr.height / 2;
          } else {
            const dAttr = path.getAttribute('d') || '';
            const nums = dAttr.match(/-?\\d+(?:\\.\\d+)?/g);
            const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
            if (nums && nums.length >= 2 && ctm) {
              const pt = new DOMPoint(Number(nums[nums.length - 2]), Number(nums[nums.length - 1])).matrixTransform(ctm);
              dotX = pt.x;
              dotY = pt.y;
            }
          }
          if (dotX === null || dotY === null || cr.width <= 0 || cr.height <= 0) {
            return { ok: false, reason: 'invalid geometry' };
          }
          const gapLeft = Math.abs(dotX - cr.left);
          const gapRight = Math.abs(dotX - cr.right);
          const nearestEdgeGapPx = Math.round(Math.min(gapLeft, gapRight) * 10) / 10;
          const verticalAligned = dotY >= cr.top - 4 && dotY <= cr.bottom + 4;
          return {
            ok: true,
            dotX: Math.round(dotX * 10) / 10,
            dotY: Math.round(dotY * 10) / 10,
            cardLeft: Math.round(cr.left * 10) / 10,
            cardRight: Math.round(cr.right * 10) / 10,
            nearestEdgeGapPx,
            verticalAligned,
          };
        })()`);

      await selectDesktopExhibit(
        'JWST Optics',
        `(() => {
          const card = document.querySelector('[data-exhibit="jwst-optics"] .avatar-live-first-card');
          return Boolean(card && card.getBoundingClientRect().width > 50);
        })()`,
        'JWST Optics live card',
      );
      await sleep(450);
      const jwstGap = await measureLiveCardTether();

      await selectDesktopExhibit(
        'DNA Replication',
        `(() => {
          const card = document.querySelector('[data-exhibit="dna-replication"] .avatar-live-first-card');
          return Boolean(card && card.getBoundingClientRect().width > 50);
        })()`,
        'DNA Replication live card',
      );
      await sleep(450);
      const dnaGap = await measureLiveCardTether();
      await captureShot('desktop-1440-dna-tether.png');

      const tetherPass =
        jwstGap.ok &&
        jwstGap.nearestEdgeGapPx <= 4 &&
        jwstGap.verticalAligned &&
        dnaGap.ok &&
        dnaGap.nearestEdgeGapPx <= 4 &&
        dnaGap.verticalAligned;

      record(
        'desktop_1440_dna_jwst_tether_flush',
        tetherPass,
        `jwstGap=${jwstGap.nearestEdgeGapPx}px (v=${jwstGap.verticalAligned}), dnaGap=${dnaGap.nearestEdgeGapPx}px (v=${dnaGap.verticalAligned})`,
      );
    } catch (err) {
      record('desktop_1440_dna_jwst_tether_flush', false, err.message);
    }

    // =========================================================================
    // 3d. JWST & DNA CARD CONTAINED AT 1440x900 & 1280x680 ALL PINS (v1.6 #35)
    // =========================================================================
    try {
      const viewports = [
        { width: 1440, height: 900, label: '1440x900' },
        { width: 1280, height: 680, label: '1280x680' },
      ];
      const liveExhibits = [
        { label: 'JWST Optics', id: 'jwst-optics' },
        { label: 'DNA Replication', id: 'dna-replication' },
      ];
      const failures = [];
      let totalPinChecks = 0;
      let maxGapPx = 0;

      for (const vp of viewports) {
        await cdp.setViewport(vp.width, vp.height, false);
        await sleep(220);

        for (const ex of liveExhibits) {
          const alreadyActive = await cdp.eval(
            `Boolean(document.querySelector('[data-exhibit="' + ${JSON.stringify(ex.id)} + '"] .avatar-live-first-card'))`,
          );
          if (!alreadyActive) {
            await selectDesktopExhibit(
              ex.label,
              `(() => {
                const card = document.querySelector('[data-exhibit="' + ${JSON.stringify(ex.id)} + '"] .avatar-live-first-card');
                return Boolean(card && card.getBoundingClientRect().width > 50);
              })()`,
              `${ex.label} (${vp.label})`,
            );
          }
          await sleep(260);

          const pinIds = await cdp.eval(
            `Array.from(document.querySelectorAll('[data-pin-group]')).map((el) => el.getAttribute('data-pin-group')).filter(Boolean)`,
          );
          if (!Array.isArray(pinIds) || pinIds.length < 4) {
            failures.push({ viewport: vp.label, exhibit: ex.id, reason: `expected >=4 pins, got ${pinIds?.length ?? 0}` });
            continue;
          }

          for (let pinIdx = 0; pinIdx < pinIds.length; pinIdx += 1) {
            const pinId = pinIds[pinIdx];
            const pinIdLit = JSON.stringify(pinId);
            const isPinActive = await cdp.eval(
              `document.querySelector('[data-pin-group="' + ${pinIdLit} + '"]')?.getAttribute('data-active') === 'true'`,
            );
            if (!isPinActive) {
              await cdp.eval(`(() => {
                const pills = Array.from(document.querySelectorAll('.tour-chapter-pill'));
                if (pills[${pinIdx}]) {
                  pills[${pinIdx}].click();
                  return true;
                }
                const pin = document.querySelector('[data-pin-group="' + ${pinIdLit} + '"]');
                if (pin) {
                  pin.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                  return true;
                }
                return false;
              })()`);
              await cdp.waitFor(
                `document.querySelector('[data-pin-group="' + ${pinIdLit} + '"]')?.getAttribute('data-active') === 'true'`,
                { timeoutMs: 3000, label: `${vp.label} ${ex.id} ${pinId}` },
              );
              await sleep(180);
            } else {
              await sleep(100);
            }

            const probe = await cdp.eval(`(() => {
              const stageDark = document.querySelector('.stage-dark');
              const stageViewport = document.querySelector('.stage-viewport');
              const card = document.querySelector('.avatar-live-first-card');
              const svg = document.querySelector('.exhibit-svg-root');
              if (!stageDark || !card || !svg) {
                return { ok: false, reason: 'missing stage, card, or svg' };
              }
              const startBtn =
                card.querySelector('.avatar-play-btn') ||
                Array.from(card.querySelectorAll('button')).find((b) =>
                  /Start Live Session/i.test(b.textContent || ''),
                );
              if (!startBtn) {
                return { ok: false, reason: 'missing Start Live Session button' };
              }
              const sd = stageDark.getBoundingClientRect();
              const sv = stageViewport ? stageViewport.getBoundingClientRect() : sd;
              const stageTop = Math.max(sd.top, sv.top);
              const stageBottom = Math.min(sd.bottom, sv.bottom);
              const cr = card.getBoundingClientRect();
              const sbr = startBtn.getBoundingClientRect();
              const callout = svg.querySelector('.exhibit-pin-label-bg');
              const cal = callout ? callout.getBoundingClientRect() : null;
              const ovW = cal ? Math.max(0, Math.min(cr.right, cal.right) - Math.max(cr.left, cal.left)) : 0;
              const ovH = cal ? Math.max(0, Math.min(cr.bottom, cal.bottom) - Math.max(cr.top, cal.top)) : 0;
              const cardOverlapsCallout = ovW > 0.5 && ovH > 0.5;

              const path =
                svg.querySelector('[data-testid="exhibit-tether-line"]') ||
                svg.querySelector('.exhibit-tether');
              const dot =
                svg.querySelector('[data-testid="exhibit-tether-dot"]') ||
                svg.querySelector('.exhibit-tether + circle');
              let dotX = null;
              let dotY = null;
              if (dot) {
                const dr = dot.getBoundingClientRect();
                if (dr.width > 0 && dr.height > 0) {
                  dotX = dr.left + dr.width / 2;
                  dotY = dr.top + dr.height / 2;
                }
              }
              if ((dotX === null || dotY === null) && path) {
                const dAttr = path.getAttribute('d') || '';
                const nums = dAttr.match(/-?\\d+(?:\\.\\d+)?/g);
                const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
                if (nums && nums.length >= 2 && ctm) {
                  const pt = new DOMPoint(
                    Number(nums[nums.length - 2]),
                    Number(nums[nums.length - 1]),
                  ).matrixTransform(ctm);
                  dotX = pt.x;
                  dotY = pt.y;
                }
              }
              if (dotX === null || dotY === null) {
                return { ok: false, reason: 'unable to measure tether endpoint' };
              }
              const gapToEdgePx = Math.round(Math.min(Math.abs(dotX - cr.left), Math.abs(dotX - cr.right)) * 10) / 10;
              const verticalAligned = dotY >= cr.top - 4 && dotY <= cr.bottom + 4;
              const cardBottom = Math.round(cr.bottom * 10) / 10;
              const startBtnBottom = Math.round(sbr.bottom * 10) / 10;
              const stageBottomR = Math.round(stageBottom * 10) / 10;
              const pass =
                cr.top >= stageTop - 0.5 &&
                cr.bottom <= stageBottom &&
                sbr.bottom <= stageBottom &&
                cardOverlapsCallout === false &&
                gapToEdgePx <= 2 &&
                verticalAligned;
              return {
                ok: true,
                pass,
                cardBottom,
                startBtnBottom,
                stageBottom: stageBottomR,
                cardOverlapsCallout,
                gapToEdgePx,
                verticalAligned,
              };
            })()`);

            totalPinChecks += 1;
            if (probe?.ok && typeof probe.gapToEdgePx === 'number') {
              maxGapPx = Math.max(maxGapPx, probe.gapToEdgePx);
            }
            if (!probe?.ok || !probe.pass) {
              failures.push({ viewport: vp.label, exhibit: ex.id, pinId, ...probe });
            }
          }
        }
      }

      record(
        'desktop_1440_1280_jwst_dna_card_contained',
        totalPinChecks >= 16 && failures.length === 0,
        failures.length === 0
          ? `checked=${totalPinChecks} pins across JWST & DNA at 1440x900 & 1280x680, maxGap=${maxGapPx}px, failures=0`
          : `checked=${totalPinChecks}, failures=${failures.length}: ${JSON.stringify(failures.slice(0, 4))}`,
      );
    } catch (err) {
      record('desktop_1440_1280_jwst_dna_card_contained', false, err.message);
    } finally {
      await cdp.setViewport(1440, 900, false).catch(() => {});
      await sleep(180);
      // Return to NOAA Physics Pin 2 so downstream export & glossary checks run on NOAA
      try {
        await selectDesktopExhibit(
          'NOAA Physics',
          `Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`,
          'NOAA Physics return',
        );
        await sleep(220);
        const noaaPin2 = await cdp.eval(`(() => {
          const pin = document.querySelector('[data-pin-group="noaa-leader"]');
          if (!pin) return null;
          if (pin.getAttribute('data-active') === 'true') return { alreadyActive: true };
          const r = pin.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (noaaPin2 && !noaaPin2.alreadyActive) {
          await cdp.clickPoint(noaaPin2.x, noaaPin2.y);
          await sleep(180);
        }
      } catch {
        // Downstream check will surface if NOAA restore failed
      }
    }

    // =========================================================================
    // 4. OFFLINE HTML EXPORT (scriptTagCount === 0, Pin 1 intact, dynamic expectedPinCount/lang)
    // =========================================================================
    try {
      const expectedPinCount = await cdp.eval(`document.querySelectorAll('[data-pin-group]').length`);
      await cdp.eval(`(() => {
        window.__sightlineExportedHtml = null;
        window.__sightlineOrigCreateObjectURL = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          if (blob instanceof Blob && /html/i.test(blob.type || '')) {
            blob.text().then((txt) => { window.__sightlineExportedHtml = txt; });
          }
          return window.__sightlineOrigCreateObjectURL(blob);
        };
      })()`);

      await cdp.eval(`(() => {
        const btn = document.querySelector('.export-menu-wrap > button');
        if (!btn) throw new Error('Export Bundle trigger not found');
        btn.click();
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('.export-popover'))`, {
        timeoutMs: 2500,
        label: 'export popover',
      });
      await cdp.eval(`(() => {
        const items = Array.from(document.querySelectorAll('.export-popover button'));
        const htmlBtn = items.find((b) => /Interactive Player/i.test(b.textContent || ''));
        if (!htmlBtn) throw new Error('Interactive Player (.html) button not found');
        htmlBtn.click();
      })()`);

      await cdp.waitFor(`typeof window.__sightlineExportedHtml === 'string' && window.__sightlineExportedHtml.length > 1000`, {
        timeoutMs: 6000,
        label: 'exported HTML blob capture',
      });

      const exportReport = await cdp.eval(`(() => {
        const expectedPins = ${Number(expectedPinCount) || 0};
        const html = window.__sightlineExportedHtml;
        if (window.__sightlineOrigCreateObjectURL) {
          URL.createObjectURL = window.__sightlineOrigCreateObjectURL;
        }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const scriptTagCount = doc.querySelectorAll('script').length;
        const pin1Heading = doc.querySelector('.pin-card-1 h3')?.textContent?.trim() || '';
        const pin1Intact = /Charge Separation/i.test(pin1Heading) && !/Stepped Leader/i.test(pin1Heading);
        const langs = ['es', 'ko', 'fr', 'zh'];
        const langCounts = {};
        let allMatchExpectedPinCount = expectedPins >= 4;
        let hasBogusDuplicate = false;
        for (const lang of langs) {
          const items = Array.from(doc.querySelectorAll('section[lang="' + lang + '"] ol > li'));
          langCounts[lang] = items.length;
          if (items.length !== expectedPins) allMatchExpectedPinCount = false;
          if (items.some((li) => /Active Spatial Caption/i.test(li.textContent || ''))) {
            hasBogusDuplicate = true;
          }
        }
        return {
          byteSize: html.length,
          expectedPinCount: expectedPins,
          scriptTagCount,
          pin1Heading,
          pin1Intact,
          langCounts,
          allMatchExpectedPinCount,
          hasBogusDuplicate,
        };
      })()`);

      record(
        'desktop_1440_offline_html_export',
        exportReport.expectedPinCount >= 4 &&
          exportReport.scriptTagCount === 0 &&
          exportReport.pin1Intact &&
          exportReport.allMatchExpectedPinCount &&
          !exportReport.hasBogusDuplicate,
        `expectedPins=${exportReport.expectedPinCount}, scripts=${exportReport.scriptTagCount}, pin1="${exportReport.pin1Heading}", langCounts=${JSON.stringify(exportReport.langCounts)}, bogusDup=${exportReport.hasBogusDuplicate}`,
      );
    } catch (err) {
      await cdp.eval(`if (window.__sightlineOrigCreateObjectURL) URL.createObjectURL = window.__sightlineOrigCreateObjectURL;`).catch(() => {});
      record('desktop_1440_offline_html_export', false, err.message);
    }

    // =========================================================================
    // 5. GLOSSARY POPOVER KEEPS ACTIONDOCK ABOVE 900PX
    // =========================================================================
    try {
      await sleep(200);
      await cdp.eval(`(() => {
        const chip = document.querySelector('.caption-glossary-strip .glossary-sign-chip');
        if (!chip) throw new Error('Glossary chip not found');
        chip.click();
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('.glossary-term-popover'))`, {
        timeoutMs: 8000,
        label: '.glossary-term-popover',
      });
      await sleep(180);

      const glossMetrics = await cdp.eval(`(() => {
        const pop = document.querySelector('.glossary-term-popover');
        const dock = document.querySelector('.action-dock');
        if (!pop || !dock) return null;
        const p = pop.getBoundingClientRect();
        const d = dock.getBoundingClientRect();
        return {
          popoverTop: Math.round(p.top * 10) / 10,
          popoverBottom: Math.round(p.bottom * 10) / 10,
          popoverWidth: Math.round(p.width * 10) / 10,
          actionDockBottom: Math.round(d.bottom * 10) / 10,
        };
      })()`);

      const passGlossary =
        Boolean(glossMetrics) &&
        glossMetrics.actionDockBottom <= 900.5 &&
        glossMetrics.popoverTop >= 0 &&
        glossMetrics.popoverBottom <= 900.5;
      record(
        'desktop_1440_glossary_popover_above_900',
        passGlossary,
        `actionDockBottom=${glossMetrics?.actionDockBottom}px, popover=[${glossMetrics?.popoverTop}..${glossMetrics?.popoverBottom}px, w=${glossMetrics?.popoverWidth}px]`,
      );
      await captureShot('desktop-1440-glossary.png');

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(150);
    } catch (err) {
      record('desktop_1440_glossary_popover_above_900', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 6. SINGLE-MODAL EXCLUSIVITY (PIN STUDIO + STUDY NEVER BOTH OPEN)
    // =========================================================================
    try {
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.stage-floating-controls button'));
        const pinBtn = btns.find((b) => /Pin Studio/i.test(b.textContent || ''));
        if (!pinBtn) throw new Error('Pin Studio button not found');
        pinBtn.click();
      })()`);
      await cdp.waitFor(`document.querySelectorAll('dialog[open]').length >= 1`, {
        timeoutMs: 8000,
        label: 'Pin Studio dialog open',
      });
      await sleep(200);
      const afterPinOpen = await cdp.eval(`({
        openDialogs: document.querySelectorAll('dialog[open]').length,
        activeModal: document.querySelector('.app-shell')?.getAttribute('data-active-modal') ?? null,
      })`);
      await captureShot('desktop-1440-pin-studio.png');

      // While Pin Studio is open, trigger Study button directly
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.stage-floating-controls button'));
        const studyBtn = btns.find((b) => /Study/i.test(b.textContent || ''));
        if (!studyBtn) throw new Error('Study button not found');
        studyBtn.click();
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('dialog.study-dialog[open]'))`, {
        timeoutMs: 8000,
        label: 'Study dialog open',
      });
      await sleep(200);
      const afterStudyOpen = await cdp.eval(`({
        openDialogs: document.querySelectorAll('dialog[open]').length,
        studyOpen: Boolean(document.querySelector('dialog.study-dialog[open]')),
        activeModal: document.querySelector('.app-shell')?.getAttribute('data-active-modal') ?? null,
      })`);
      await captureShot('desktop-1440-study.png');

      // Reverse check: trigger Pin Studio while Study is open
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.stage-floating-controls button'));
        btns.find((b) => /Pin Studio/i.test(b.textContent || ''))?.click();
      })()`);
      await sleep(250);
      const afterReversePin = await cdp.eval(`({
        openDialogs: document.querySelectorAll('dialog[open]').length,
        studyOpen: Boolean(document.querySelector('dialog.study-dialog[open]')),
        activeModal: document.querySelector('.app-shell')?.getAttribute('data-active-modal') ?? null,
      })`);

      // Close active modal via Escape
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(200);
      const afterEsc = await cdp.eval(`({
        openDialogs: document.querySelectorAll('dialog[open]').length,
        activeModal: document.querySelector('.app-shell')?.getAttribute('data-active-modal') ?? null,
      })`);

      const modalExclusivePass =
        afterPinOpen.openDialogs === 1 &&
        afterStudyOpen.openDialogs === 1 &&
        afterStudyOpen.studyOpen &&
        afterReversePin.openDialogs === 1 &&
        !afterReversePin.studyOpen &&
        afterEsc.openDialogs === 0 &&
        afterPinOpen.activeModal === 'pin' &&
        afterStudyOpen.activeModal === 'study' &&
        afterReversePin.activeModal === 'pin' &&
        afterEsc.activeModal === 'none';

      record(
        'desktop_1440_single_modal_exclusivity',
        modalExclusivePass,
        `pin=${JSON.stringify(afterPinOpen)}, study=${JSON.stringify(afterStudyOpen)}, reverse=${JSON.stringify(afterReversePin)}, esc=${JSON.stringify(afterEsc)}`,
      );
    } catch (err) {
      record('desktop_1440_single_modal_exclusivity', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
      await sleep(120);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 6a-1. INLINE DELETE CONFIRM UNCLIPPED IN PIN STUDIO & LIBRARY (v1.5 #33)
    // =========================================================================
    try {
      const inspectConfirmCard = async (containerSelector, confirmRegexSource) =>
        cdp.eval(`(() => {
          const container = document.querySelector(${JSON.stringify(containerSelector)});
          const card = container?.querySelector('.confirm-inline-card, [data-testid="confirm-inline-card"]');
          if (!container || !card) {
            return { ok: false, reason: 'missing container or .confirm-inline-card' };
          }
          const buttons = Array.from(card.querySelectorAll('button'));
          const cancelBtn = buttons.find((b) => /^Cancel$/i.test((b.textContent || '').trim()));
          const confirmRe = new RegExp(${JSON.stringify(confirmRegexSource)}, 'i');
          const confirmBtn = buttons.find((b) => confirmRe.test((b.textContent || '').trim()));
          if (!cancelBtn || !confirmBtn) {
            return { ok: false, reason: 'missing Cancel or Confirm Delete button' };
          }
          const checkBtn = (btn) => {
            const r = btn.getBoundingClientRect();
            let clipTop = 0;
            let clipBottom = window.innerHeight;
            let clipLeft = 0;
            let clipRight = window.innerWidth;
            let anc = btn.parentElement;
            while (anc && anc !== document.body && anc !== document.documentElement) {
              const cs = getComputedStyle(anc);
              const ovY = (cs.overflowY || cs.overflow || '').toLowerCase();
              const ovX = (cs.overflowX || cs.overflow || '').toLowerCase();
              if (/(hidden|clip|auto|scroll)/.test(ovY)) {
                const ar = anc.getBoundingClientRect();
                clipTop = Math.max(clipTop, ar.top);
                clipBottom = Math.min(clipBottom, ar.bottom);
              }
              if (/(hidden|clip|auto|scroll)/.test(ovX)) {
                const ar = anc.getBoundingClientRect();
                clipLeft = Math.max(clipLeft, ar.left);
                clipRight = Math.min(clipRight, ar.right);
              }
              anc = anc.parentElement;
            }
            const unclipped =
              r.width > 0 &&
              r.height > 0 &&
              r.top >= clipTop - 1 &&
              r.bottom <= clipBottom + 1 &&
              r.left >= clipLeft - 1 &&
              r.right <= clipRight + 1;
            const cx = r.left + r.width / 2;
            const cyMid = r.top + r.height / 2;
            const cyBot = r.bottom - Math.min(3, r.height / 4);
            const hitMid =
              cx >= 0 && cyMid >= 0 && cx <= window.innerWidth && cyMid <= window.innerHeight
                ? document.elementsFromPoint(cx, cyMid)[0] ?? null
                : null;
            const hitBot =
              cx >= 0 && cyBot >= 0 && cx <= window.innerWidth && cyBot <= window.innerHeight
                ? document.elementsFromPoint(cx, cyBot)[0] ?? null
                : null;
            const hittable = Boolean(
              hitMid && (hitMid === btn || btn.contains(hitMid)) &&
              hitBot && (hitBot === btn || btn.contains(hitBot)),
            );
            return {
              label: (btn.textContent || '').trim(),
              top: Math.round(r.top * 10) / 10,
              bottom: Math.round(r.bottom * 10) / 10,
              clipTop: Math.round(clipTop * 10) / 10,
              clipBottom: Math.round(clipBottom * 10) / 10,
              unclipped,
              hittable,
            };
          };
          const cancelInfo = checkBtn(cancelBtn);
          const confirmInfo = checkBtn(confirmBtn);
          return {
            ok: true,
            pass: cancelInfo.unclipped && cancelInfo.hittable && confirmInfo.unclipped && confirmInfo.hittable,
            cancelInfo,
            confirmInfo,
          };
        })()`);

      // Part A: Pin Studio inline Delete Pin confirmation
      const pinCountBeforeDelete = await cdp.eval(`document.querySelectorAll('[data-pin-group]').length`);
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.stage-floating-controls button'));
        const pinBtn = btns.find((b) => /Pin Studio/i.test(b.textContent || ''));
        if (!pinBtn) throw new Error('Pin Studio button not found');
        pinBtn.click();
      })()`);
      await cdp.waitFor(`document.querySelectorAll('dialog[open]').length >= 1`, {
        timeoutMs: 8000,
        label: 'Pin Studio dialog open for inline confirm check',
      });
      await sleep(180);
      await cdp.eval(`(() => {
        const dlg = document.querySelector('dialog[open]');
        const delBtn = Array.from(dlg?.querySelectorAll('button') ?? []).find((b) =>
          /^Delete Pin$/i.test((b.textContent || '').trim()),
        );
        if (!delBtn) throw new Error('Delete Pin button not found in Pin Studio');
        delBtn.scrollIntoView({ block: 'center' });
        delBtn.click();
      })()`);
      await cdp.waitFor(
        `Boolean(document.querySelector('dialog[open] .confirm-inline-card'))`,
        { timeoutMs: 3000, label: 'Pin Studio .confirm-inline-card' },
      );
      await sleep(220);
      const pinConfirmCheck = await inspectConfirmCard('dialog[open]', 'Confirm Delete');

      // Cancel must leave pin count intact
      await cdp.eval(`(() => {
        const card = document.querySelector('dialog[open] .confirm-inline-card');
        const cancelBtn = Array.from(card?.querySelectorAll('button') ?? []).find((b) =>
          /^Cancel$/i.test((b.textContent || '').trim()),
        );
        cancelBtn?.click();
      })()`);
      await sleep(140);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(160);
      const pinCountAfterCancel = await cdp.eval(`document.querySelectorAll('[data-pin-group]').length`);

      // Part B: ExhibitLibraryPopover inline custom-deck delete confirmation
      const deckCountBefore = await cdp.eval(
        `Number((document.querySelector('.library-count-badge')?.textContent || '0').trim())`,
      );
      await cdp.eval(`(() => {
        const input = document.querySelector('input[aria-label="Upload slide, diagram, or PDF"]');
        if (!input) throw new Error('Upload file input not found');
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><rect width="800" height="450" fill="#141820"/></svg>';
        const file = new File([svg], 'cdp-custom-deck.svg', { type: 'image/svg+xml' });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await cdp.waitFor(
        `Number((document.querySelector('.library-count-badge')?.textContent || '0').trim()) > ${deckCountBefore}`,
        { timeoutMs: 8000, label: 'temporary custom deck uploaded' },
      );
      await sleep(200);
      // Dismiss AutoPinReviewDialog if it opened
      const openDialogAfterUpload = await cdp.eval(`document.querySelectorAll('dialog[open]').length`);
      if (openDialogAfterUpload > 0) {
        await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
        await sleep(180);
      }

      await cdp.eval(`(() => {
        const trigger = document.querySelector('.exhibit-library-trigger');
        if (!trigger) throw new Error('Exhibit library trigger not found');
        if (!document.querySelector('#exhibit-library-popover')) trigger.click();
      })()`);
      await cdp.waitFor(
        `Boolean(document.querySelector('#exhibit-library-popover button.library-icon-btn.is-danger'))`,
        { timeoutMs: 5000, label: 'custom deck delete button in ExhibitLibraryPopover' },
      );
      await sleep(120);
      await cdp.eval(`(() => {
        const delBtn = document.querySelector('#exhibit-library-popover button.library-icon-btn.is-danger');
        if (!delBtn) throw new Error('Custom deck trash button not found');
        delBtn.click();
      })()`);
      await cdp.waitFor(
        `Boolean(document.querySelector('#exhibit-library-popover .confirm-inline-card'))`,
        { timeoutMs: 3000, label: 'ExhibitLibraryPopover .confirm-inline-card' },
      );
      await sleep(240);

      const libraryConfirmCheck = await inspectConfirmCard(
        '#exhibit-library-popover',
        'Confirm Delete',
      );
      await captureShot('desktop-1440-library-delete-confirm.png');

      // Confirm deletion of the temporary custom deck so workspace returns to clean curated state
      await cdp.eval(`(() => {
        const card = document.querySelector('#exhibit-library-popover .confirm-inline-card');
        const confirmBtn = Array.from(card?.querySelectorAll('button') ?? []).find((b) =>
          /Confirm Delete/i.test((b.textContent || '').trim()),
        );
        confirmBtn?.click();
      })()`);
      await cdp.waitFor(
        `Number((document.querySelector('.library-count-badge')?.textContent || '0').trim()) === ${deckCountBefore}`,
        { timeoutMs: 4000, label: 'temporary custom deck removed' },
      );
      await sleep(140);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(140);

      // Ensure NOAA Physics is active again
      const isNoaaActive = await cdp.eval(`Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`);
      if (!isNoaaActive) {
        await cdp.eval(`document.querySelector('.exhibit-library-trigger')?.click()`);
        await cdp.waitFor(`Boolean(document.querySelector('#exhibit-library-popover'))`, {
          timeoutMs: 3000,
          label: 'library popover for NOAA restore',
        });
        await cdp.eval(`(() => {
          const items = Array.from(document.querySelectorAll('#exhibit-library-popover button[role="menuitemradio"]'));
          items.find((b) => /NOAA Physics/i.test(b.textContent || ''))?.click();
        })()`);
        await cdp.waitFor(`Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`, {
          timeoutMs: 4000,
          label: 'NOAA Physics restored',
        });
        await sleep(160);
      }

      record(
        'desktop_1440_inline_delete_confirm_unclipped',
        Boolean(
          pinConfirmCheck.ok &&
            pinConfirmCheck.pass &&
            pinCountAfterCancel === pinCountBeforeDelete &&
            libraryConfirmCheck.ok &&
            libraryConfirmCheck.pass,
        ),
        `pinStudio=${JSON.stringify(pinConfirmCheck)}, library=${JSON.stringify(libraryConfirmCheck)}, pinsPreserved=${pinCountBeforeDelete}->${pinCountAfterCancel}`,
      );
    } catch (err) {
      record('desktop_1440_inline_delete_confirm_unclipped', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
      await sleep(120);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 6a-2. SESSION LIFECYCLE CONNECTING (FETCH-INTERCEPTED, 0 CR) + RECEIPT (v1.5 #32)
    // =========================================================================
    try {
      const interceptedBefore = interceptedApiMutations;
      holdSessionPost = true;

      await cdp.eval(`(() => {
        const btn = document.querySelector('button.btn-outline-pill.subnav-desktop-only');
        if (!btn) throw new Error('SubNav session CTA button not found');
        btn.click();
      })()`);

      await cdp.waitFor(
        `(() => {
          const dlg = document.querySelector('[data-testid="session-connecting-modal"]');
          if (!dlg || !dlg.hasAttribute('open')) return false;
          const r = dlg.getBoundingClientRect();
          return r.width > 200 && r.height > 120;
        })()`,
        { timeoutMs: 5000, label: '[data-testid="session-connecting-modal"]' },
      );

      // Wait briefly so POST /api/realtime/session arrives inside CDP Fetch interceptor
      const holdDeadline = Date.now() + 2000;
      while (heldSessionRequestIds.length === 0 && Date.now() < holdDeadline) {
        await sleep(40);
      }
      await sleep(150);

      const connectingInfo = await cdp.eval(`(() => {
        const dlg = document.querySelector('[data-testid="session-connecting-modal"]');
        if (!dlg) return { ok: false };
        const steps = Array.from(dlg.querySelectorAll('.session-steps-list > .session-step-row'));
        const text = (dlg.textContent || '').replace(/\\s+/g, ' ').trim();
        const cancelBtn = Array.from(dlg.querySelectorAll('button')).find((b) =>
          /^Cancel$/i.test((b.textContent || '').trim()),
        );
        return {
          ok: true,
          stepsCount: steps.length,
          hasStep1: /Lease & WebGL2 Shader Ready/i.test(text),
          hasStep2: /Sign-Speak WebRTC Connected|Queue Position/i.test(text),
          hasCancel: Boolean(cancelBtn),
        };
      })()`);
      await captureShot('desktop-1440-connecting.png');

      // Click Cancel and confirm connecting modal closes cleanly without opening Receipt
      await cdp.eval(`(() => {
        const dlg = document.querySelector('[data-testid="session-connecting-modal"]');
        const cancelBtn = Array.from(dlg?.querySelectorAll('button') ?? []).find((b) =>
          /^Cancel$/i.test((b.textContent || '').trim()),
        );
        if (!cancelBtn) throw new Error('Cancel button not found in Connecting modal');
        cancelBtn.click();
      })()`);

      await cdp.waitFor(
        `!document.querySelector('[data-testid="session-connecting-modal"]')`,
        { timeoutMs: 4000, label: 'Connecting modal closed after Cancel' },
      );
      await sleep(140);
      const receiptAfterCancel = await cdp.eval(
        `Boolean(document.querySelector('[data-testid="session-receipt-modal"]'))`,
      );
      const closedAfterCancel = !receiptAfterCancel;

      // Release held session POST (0 credits!) and trigger End Session -> 2x2 Receipt modal
      holdSessionPost = false;
      await flushHeldSessionPosts();
      await sleep(200);

      const liveNow = await cdp.eval(
        `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
      );
      if (!liveNow) {
        await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`);
        await cdp.waitFor(
          `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
          { timeoutMs: 5000, label: 'local preview session active (Fetch-intercepted)' },
        );
        await sleep(200);
      }

      await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`);
      await cdp.waitFor(
        `(() => {
          const dlg = document.querySelector('[data-testid="session-receipt-modal"]');
          if (!dlg || !dlg.hasAttribute('open')) return false;
          const r = dlg.getBoundingClientRect();
          return r.width > 200 && r.height > 140;
        })()`,
        { timeoutMs: 5000, label: '[data-testid="session-receipt-modal"]' },
      );
      await sleep(180);

      const receiptInfo = await cdp.eval(`(() => {
        const dlg = document.querySelector('[data-testid="session-receipt-modal"]');
        if (!dlg) return { ok: false };
        const cards = Array.from(dlg.querySelectorAll('.session-receipt-grid .budget-metric'));
        const rects = cards.map((el) => el.getBoundingClientRect());
        const values = cards.map((el) => el.querySelector('.budget-metric-value'));
        const allTabular =
          values.length === 4 &&
          values.every((v) => {
            if (!v || !(v.textContent || '').trim()) return false;
            const cs = getComputedStyle(v);
            return v.classList.contains('tabular-nums') || /tabular-nums/i.test(cs.fontVariantNumeric || '');
          });
        const is2x2Grid =
          rects.length === 4 &&
          Math.abs(rects[0].top - rects[1].top) <= 6 &&
          rects[1].left > rects[0].left + 20 &&
          Math.abs(rects[2].top - rects[3].top) <= 6 &&
          rects[3].left > rects[2].left + 20 &&
          rects[2].top >= rects[0].bottom - 2;
        const labels = cards.map((el) => (el.querySelector('.budget-metric-label')?.textContent || '').trim());
        const btns = Array.from(dlg.querySelectorAll('button')).map((b) => (b.textContent || '').trim());
        return {
          ok: true,
          metricCount: cards.length,
          is2x2Grid,
          allTabular,
          labels,
          hasExport: btns.some((t) => /Export Bundle/i.test(t)),
          hasRestart: btns.some((t) => /Restart Session/i.test(t)),
        };
      })()`);
      await captureShot('desktop-1440-receipt.png');

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(160);
      await cdp.eval(`(() => {
        const dlg = document.querySelector('[data-testid="session-receipt-modal"]');
        if (dlg && typeof dlg.close === 'function') dlg.close();
      })()`);
      await sleep(120);

      const interceptedDelta = interceptedApiMutations - interceptedBefore;
      record(
        'desktop_1440_session_lifecycle_connecting_receipt',
        Boolean(
          interceptedDelta >= 1 &&
            connectingInfo.ok &&
            connectingInfo.stepsCount === 2 &&
            connectingInfo.hasStep1 &&
            connectingInfo.hasStep2 &&
            connectingInfo.hasCancel &&
            closedAfterCancel &&
            receiptInfo.ok &&
            receiptInfo.metricCount === 4 &&
            receiptInfo.is2x2Grid &&
            receiptInfo.allTabular &&
            receiptInfo.hasExport &&
            receiptInfo.hasRestart,
        ),
        `intercepted=${interceptedDelta}, connecting=${JSON.stringify(connectingInfo)}, closedAfterCancel=${closedAfterCancel}, receipt=${JSON.stringify(receiptInfo)}`,
      );
    } catch (err) {
      holdSessionPost = false;
      await flushHeldSessionPosts();
      record('desktop_1440_session_lifecycle_connecting_receipt', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 6a-2b. CANCEL DURING 1,200ms DELAYED SESSION MINT — ZERO ZOMBIE RESURRECTION (v1.6 #38)
    // =========================================================================
    try {
      // Ensure desktop CTA is idle before testing delayed Cancel race
      const initiallyLive = await cdp.eval(
        `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
      );
      if (initiallyLive) {
        await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`);
        await sleep(220);
        await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
        await sleep(120);
        await cdp.eval(`document.querySelector('[data-testid="session-receipt-modal"]')?.close?.()`);
        await sleep(120);
      }

      delayedSessionPostsSeen = 0;
      delaySessionPostMs = 1200;

      await cdp.eval(`(() => {
        const btn = document.querySelector('button.btn-outline-pill.subnav-desktop-only');
        if (!btn) throw new Error('Start Live Session CTA button not found');
        btn.click();
      })()`);

      await cdp.waitFor(
        `(() => {
          const dlg = document.querySelector('[data-testid="session-connecting-modal"]');
          return Boolean(dlg && dlg.hasAttribute('open'));
        })()`,
        { timeoutMs: 4000, label: 'Connecting modal open for delayed cancel test' },
      );

      // Confirm POST /api/realtime/session entered CDP Fetch delay before clicking Cancel
      const reqWaitDeadline = Date.now() + 500;
      while (delayedSessionPostsSeen === 0 && Date.now() < reqWaitDeadline) {
        await sleep(25);
      }

      await cdp.eval(`(() => {
        const dlg = document.querySelector('[data-testid="session-connecting-modal"]');
        const cancelBtn = Array.from(dlg?.querySelectorAll('button') ?? []).find((b) =>
          /^Cancel$/i.test((b.textContent || '').trim()),
        );
        if (!cancelBtn) throw new Error('Cancel button not found in Connecting modal');
        cancelBtn.click();
      })()`);

      await cdp.waitFor(
        `!document.querySelector('[data-testid="session-connecting-modal"]')`,
        { timeoutMs: 3500, label: 'Connecting modal closed after immediate Cancel' },
      );

      // Wait 1,600ms (past the 1,200ms delayed POST response) and assert zero zombie resurrection
      await sleep(1600);

      const postCancelState = await cdp.eval(`(() => {
        const cta = document.querySelector('button.btn-outline-pill.subnav-desktop-only');
        const ctaText = (cta?.textContent || '').trim();
        const dataLive = cta?.getAttribute('data-live') ?? null;
        const badgeText = (document.querySelector('.status-badge-dark')?.textContent || '').trim();
        const connectingOpen = Boolean(document.querySelector('[data-testid="session-connecting-modal"]'));
        const receiptOpen = Boolean(document.querySelector('[data-testid="session-receipt-modal"]'));
        const hasEndLabel = /\\bEnd (?:Preview|Session)\\b/i.test(ctaText);
        const isStartIdle = /\\bStart Live Session\\b/i.test(ctaText) && dataLive === 'false';
        const hasLiveCanvas = Boolean(document.querySelector('canvas.avatar-canvas'));
        return {
          ctaText,
          dataLive,
          badgeText,
          connectingOpen,
          receiptOpen,
          hasEndLabel,
          isStartIdle,
          hasLiveCanvas,
        };
      })()`);

      record(
        'desktop_1440_cancel_connecting_no_resurrection',
        Boolean(
          delayedSessionPostsSeen >= 1 &&
            !postCancelState.hasEndLabel &&
            postCancelState.isStartIdle &&
            !postCancelState.connectingOpen &&
            !postCancelState.receiptOpen &&
            !postCancelState.hasLiveCanvas,
        ),
        `delayedPosts=${delayedSessionPostsSeen}, state=${JSON.stringify(postCancelState)}`,
      );
    } catch (err) {
      record('desktop_1440_cancel_connecting_no_resurrection', false, err.message);
    } finally {
      delaySessionPostMs = 0;
      const zombieActive = await cdp
        .eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`)
        .catch(() => false);
      if (zombieActive) {
        await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`).catch(() => {});
        await sleep(220);
        await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
        await sleep(120);
        await cdp.eval(`document.querySelector('[data-testid="session-receipt-modal"]')?.close?.()`).catch(() => {});
        await sleep(120);
      }
    }

    // =========================================================================
    // 6a-2c. ALPHA MATTE TUNER BALANCED LAYOUT & LIVE WEBGL2 PIXEL DELTA (v1.7 #42)
    // =========================================================================
    try {
      await cdp.setViewport(1440, 900, false);
      const onNoaaForWebgl = await cdp.eval(`Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`);
      if (!onNoaaForWebgl) {
        await selectDesktopExhibit(
          'NOAA Physics',
          `Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`,
          'NOAA Physics for live WebGL2 Alpha Tuner check',
        );
        await sleep(200);
      }

      // Start zero-credit Fetch-intercepted local_preview so WebGL2 canvas.avatar-canvas mounts on NOAA
      const liveBeforeTuner = await cdp.eval(
        `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
      );
      if (!liveBeforeTuner) {
        await cdp.eval(`(() => {
          const btn = document.querySelector('button.btn-outline-pill.subnav-desktop-only');
          if (!btn) throw new Error('SubNav Start Live / Preview CTA button not found');
          btn.click();
        })()`);
        await cdp.waitFor(
          `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
          { timeoutMs: 5000, label: 'NOAA local_preview active for live WebGL2 check' },
        );
      }

      await cdp.waitFor(
        `(() => {
          const c = document.querySelector('canvas.avatar-canvas');
          if (!c) return false;
          const r = c.getBoundingClientRect();
          return r.width >= 100 && r.height >= 100;
        })()`,
        { timeoutMs: 5000, label: 'live WebGL2 canvas.avatar-canvas mounted on NOAA' },
      );
      await sleep(500);

      // Open Avatar popover & Alpha Matte Tuner panel
      const popOpenForWebgl = await cdp.eval(`Boolean(document.querySelector('#avatar-controls-popover'))`);
      if (!popOpenForWebgl) {
        await cdp.eval(`(() => {
          const btn = document.querySelector('button[aria-controls="avatar-controls-popover"]');
          if (!btn) throw new Error('Avatar popover trigger not found');
          btn.click();
        })()`);
        await cdp.waitFor(`Boolean(document.querySelector('#avatar-controls-popover'))`, {
          timeoutMs: 3000,
          label: '#avatar-controls-popover (v1.7 #42)',
        });
      }
      const tunerOpenForWebgl = await cdp.eval(
        `Boolean(document.querySelector('[data-testid="alpha-tuner-panel"]'))`,
      );
      if (!tunerOpenForWebgl) {
        await cdp.eval(`(() => {
          const pop = document.querySelector('#avatar-controls-popover');
          const toggle = pop?.querySelector('button[aria-controls="alpha-tuner-panel"]')
            || Array.from(pop?.querySelectorAll('button') ?? []).find((b) => /Alpha Matte Tuner/i.test(b.textContent || ''));
          if (!toggle) throw new Error('Alpha Matte Tuner toggle not found');
          toggle.click();
        })()`);
        await cdp.waitFor(`Boolean(document.querySelector('[data-testid="alpha-tuner-panel"]'))`, {
          timeoutMs: 5000,
          label: '[data-testid="alpha-tuner-panel"] (v1.7 #42)',
        });
      }
      await sleep(220);

      const layoutMetrics = await cdp.eval(`(() => {
        const pop = document.querySelector('#avatar-controls-popover')
          || document.querySelector('.stage-controls-popover');
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        const canvas = document.querySelector('canvas.avatar-canvas');
        if (!pop || !panel || !canvas) return { ok: false, reason: 'missing popover, panel, or canvas' };
        const pr = pop.getBoundingClientRect();
        const ar = panel.getBoundingClientRect();
        const cr = canvas.getBoundingClientRect();
        const rightColEmptyGap = Math.max(0, Math.round((pr.bottom - ar.bottom) * 10) / 10);
        const ovW = Math.max(0, Math.min(pr.right, cr.right) - Math.max(pr.left, cr.left));
        const ovH = Math.max(0, Math.min(pr.bottom, cr.bottom) - Math.max(pr.top, cr.top));
        return {
          ok: true,
          popoverSize: Math.round(pr.width) + 'x' + Math.round(pr.height),
          panelHeight: Math.round(ar.height * 10) / 10,
          rightColEmptyGap,
          popoverOverlapsCanvas: ovW > 0.5 && ovH > 0.5,
        };
      })()`);

      const captureLiveCanvasClipHash = async () => {
        const info = await cdp.eval(`(() => {
          const c = document.querySelector('canvas.avatar-canvas');
          if (!c) return null;
          const r = c.getBoundingClientRect();
          const frame = document.querySelector('.avatar-frame');
          return {
            x: Math.max(0, Math.round(r.left)),
            y: Math.max(0, Math.round(r.top)),
            width: Math.round(r.width),
            height: Math.round(r.height),
            tier: frame?.getAttribute('data-tier') ?? null,
            backing: frame?.getAttribute('data-backing') ?? null,
          };
        })()`);
        if (!info || info.width < 40 || info.height < 40) return null;
        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          clip: { x: info.x, y: info.y, width: info.width, height: info.height, scale: 1 },
        });
        const buf = Buffer.from(data, 'base64');
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        return { ...info, bytes: buf.byteLength, sha256 };
      };

      // Reset to Dark Studio baseline first, then capture GPU-composited WebGL2 canvas
      await cdp.eval(`(() => {
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        const btn = Array.from(panel?.querySelectorAll('button') ?? []).find((b) =>
          /Dark Studio/i.test(b.textContent || ''),
        );
        btn?.click();
      })()`);
      await sleep(220);
      const canvasBefore = await captureLiveCanvasClipHash();

      // Adjust Alpha Low slider to 0.38 via native value setter for React controlled input
      const sliderUpdate = await cdp.eval(`(() => {
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        const rows = Array.from(panel?.querySelectorAll('.alpha-slider-row') ?? []);
        const alphaLowRow = rows.find((row) => /Alpha Low/i.test(row.textContent || '')) ?? rows[0];
        const input = alphaLowRow?.querySelector('input[type="range"]');
        if (!input) return { ok: false, reason: 'Alpha Low slider not found' };
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(input, '0.38');
        else input.value = '0.38';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: input.value };
      })()`);
      await sleep(260);
      const alphaLowReadout = await cdp.eval(`(() => {
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        const rows = Array.from(panel?.querySelectorAll('.alpha-slider-row') ?? []);
        const alphaLowRow = rows.find((row) => /Alpha Low/i.test(row.textContent || '')) ?? rows[0];
        return (alphaLowRow?.querySelector('.tabular-nums')?.textContent || '').trim();
      })()`);
      const canvasAfterSlider = await captureLiveCanvasClipHash();

      // Apply 21:1 Solid preset
      await cdp.eval(`(() => {
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        const btn = Array.from(panel?.querySelectorAll('button') ?? []).find((b) =>
          /21:1 Solid/i.test(b.textContent || ''),
        );
        if (!btn) throw new Error('21:1 Solid preset button not found');
        btn.click();
      })()`);
      await sleep(260);
      const solidState = await cdp.eval(`(() => {
        const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
        const btn = Array.from(panel?.querySelectorAll('button') ?? []).find((b) =>
          /21:1 Solid/i.test(b.textContent || ''),
        );
        return {
          pressed: btn?.getAttribute('aria-pressed') === 'true',
          backing: document.querySelector('.avatar-frame')?.getAttribute('data-backing') ?? null,
        };
      })()`);
      const canvasAfterSolid = await captureLiveCanvasClipHash();

      const hashesDistinct = Boolean(
        canvasBefore &&
          canvasAfterSlider &&
          canvasAfterSolid &&
          canvasBefore.sha256 !== canvasAfterSlider.sha256 &&
          canvasAfterSlider.sha256 !== canvasAfterSolid.sha256 &&
          canvasBefore.sha256 !== canvasAfterSolid.sha256,
      );

      record(
        'desktop_1440_alpha_tuner_live_webgl_and_balanced_layout',
        Boolean(
          layoutMetrics.ok &&
            layoutMetrics.rightColEmptyGap <= 60 &&
            !layoutMetrics.popoverOverlapsCanvas &&
            sliderUpdate.ok &&
            alphaLowReadout === '0.38' &&
            solidState.pressed &&
            solidState.backing === 'solid' &&
            canvasBefore?.tier === 'webgl2' &&
            hashesDistinct,
        ),
        JSON.stringify({
          ...layoutMetrics,
          tierBefore: canvasBefore?.tier ?? null,
          alphaLowReadout,
          solidState,
          hashes: {
            before: canvasBefore?.sha256.slice(0, 12) ?? null,
            afterSlider: canvasAfterSlider?.sha256.slice(0, 12) ?? null,
            afterSolid: canvasAfterSolid?.sha256.slice(0, 12) ?? null,
          },
          hashesDistinct,
        }),
      );
    } catch (err) {
      record('desktop_1440_alpha_tuner_live_webgl_and_balanced_layout', false, err.message);
    } finally {
      // Restore Dark Studio transparent backing and close Avatar popover cleanly
      await cdp
        .eval(`(() => {
          const panel = document.querySelector('[data-testid="alpha-tuner-panel"]');
          const btn = Array.from(panel?.querySelectorAll('button') ?? []).find((b) =>
            /Dark Studio/i.test(b.textContent || ''),
          );
          btn?.click();
        })()`)
        .catch(() => {});
      await sleep(120);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
      await sleep(100);
      await cdp
        .eval(`(() => {
          if (document.querySelector('#avatar-controls-popover')) {
            document.querySelector('button[aria-controls="avatar-controls-popover"]')?.click();
          }
        })()`)
        .catch(() => {});
      await sleep(120);
    }

    // =========================================================================
    // 6a-2d. LOCAL PREVIEW ON DNA & JWST — NO PEACH BLOB CANVAS (v1.7 #41)
    // =========================================================================
    try {
      await cdp.setViewport(1440, 900, false);
      const onNoaaNow = await cdp.eval(`Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`);
      if (!onNoaaNow) {
        await selectDesktopExhibit(
          'NOAA Physics',
          `Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`,
          'NOAA Physics for local_preview switch check',
        );
        await sleep(180);
      }

      // Ensure local_preview is active on NOAA (0 credits, Fetch-intercepted)
      const isLiveNow = await cdp.eval(
        `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
      );
      if (!isLiveNow) {
        await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`);
        await cdp.waitFor(
          `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
          { timeoutMs: 5000, label: 'NOAA local_preview active before DNA/JWST switch' },
        );
        await sleep(260);
      }

      const noaaLiveCheck = await cdp.eval(`({
        isLive: document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true',
        avatarCanvasCount: document.querySelectorAll('canvas.avatar-canvas').length,
      })`);

      const inspectClipLessLocalPreview = async (label, pinSelector) => {
        await selectDesktopExhibit(
          label,
          `Boolean(document.querySelector(${JSON.stringify(pinSelector)}))`,
          `${label} during local_preview`,
        );
        await sleep(280);
        return cdp.eval(`(() => {
          const isLive = document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true';
          const card = document.querySelector('.avatar-live-first-card');
          const cr = card ? card.getBoundingClientRect() : null;
          const cardVisible = Boolean(cr && cr.width > 100 && cr.height > 100);
          const avatarCanvasCount = document.querySelectorAll('canvas.avatar-canvas').length;
          return {
            isLive,
            cardVisible,
            cardSize: cr ? Math.round(cr.width) + 'x' + Math.round(cr.height) : 'none',
            avatarCanvasCount,
            pass: isLive && cardVisible && avatarCanvasCount === 0,
          };
        })()`);
      };

      const dnaLocal = await inspectClipLessLocalPreview('DNA Replication', '[data-pin-group="dna-helicase"]');
      const jwstLocal = await inspectClipLessLocalPreview('JWST Optics', '[data-pin-group="jwst-primary"]');

      record(
        'desktop_1440_local_preview_dna_jwst_no_peach_blob',
        Boolean(
          noaaLiveCheck.isLive &&
            noaaLiveCheck.avatarCanvasCount === 1 &&
            dnaLocal.pass &&
            jwstLocal.pass,
        ),
        JSON.stringify({ noaa: noaaLiveCheck, dna: dnaLocal, jwst: jwstLocal }),
      );
    } catch (err) {
      record('desktop_1440_local_preview_dna_jwst_no_peach_blob', false, err.message);
    } finally {
      // End local_preview session, close Receipt modal, and restore idle NOAA Physics for downstream checks
      const stillLive = await cdp
        .eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`)
        .catch(() => false);
      if (stillLive) {
        await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`).catch(() => {});
        await sleep(240);
        await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
        await sleep(120);
        await cdp.eval(`document.querySelector('[data-testid="session-receipt-modal"]')?.close?.()`).catch(() => {});
        await sleep(120);
      }
      const restoredNoaa = await cdp
        .eval(`Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`)
        .catch(() => false);
      if (!restoredNoaa) {
        await selectDesktopExhibit(
          'NOAA Physics',
          `Boolean(document.querySelector('[data-pin-group="noaa-leader"]'))`,
          'NOAA Physics restored after local_preview DNA/JWST check',
        ).catch(() => {});
        await sleep(200);
      }
    }

    // =========================================================================
    // 6a-3. ASK IN ASL -> BIDIRECTIONAL + CONSENT SHEET ROUNDTRIP (v1.5 #29)
    //       & CLEAN SAMPLE POSTER + SINGLE BACK TO STAGE BUTTON (v1.6 #39)
    // =========================================================================
    let recordedBiPosterSingleBack = false;
    try {
      const pageErrorsBeforeBi = pageErrors.length;
      await cdp.eval(`(() => {
        const btn = document.querySelector('.dock-ask-cta');
        if (!btn) throw new Error('.dock-ask-cta (Ask in ASL) button not found');
        btn.click();
      })()`);

      await cdp.waitFor(
        `(() => {
          const pane = document.querySelector('section.bidirectional-stage');
          const mode = document.querySelector('.app-shell')?.getAttribute('data-stage-mode');
          if (!pane || mode !== 'bidirectional') return false;
          const r = pane.getBoundingClientRect();
          return r.width > 300 && r.height > 200;
        })()`,
        { timeoutMs: 8000, label: 'BidirectionalStagePane render' },
      );
      await sleep(220);

      const biRendered = await cdp.eval(`(() => {
        const pane = document.querySelector('section.bidirectional-stage');
        return {
          rendered: Boolean(pane),
          hasCameraPane: Boolean(pane?.querySelector('.bidirectional-camera-pane')),
          hasDualPass: Boolean(pane?.querySelector('.dual-pass-grid')),
          stageMode: document.querySelector('.app-shell')?.getAttribute('data-stage-mode') ?? null,
        };
      })()`);

      // (39) desktop_1440_bidirectional_clean_poster_single_back
      const biPosterAndBack = await cdp.eval(`(() => {
        const video = document.querySelector('section.bidirectional-stage video.camera-video');
        const posterAttr = video ? (video.getAttribute('poster') || '') : '';
        const isDarkStageDataUri = /^data:image\\/svg\\+xml/i.test(posterAttr);
        const posterUsesSample =
          Boolean(posterAttr) &&
          !isDarkStageDataUri &&
          /\\/samples\\/[^?#]*poster[^?#]*\\.webp/i.test(posterAttr);
        const backButtons = Array.from(document.querySelectorAll('button')).filter((b) => {
          const r = b.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          return /^Back to Stage$/i.test((b.textContent || '').trim());
        });
        return {
          hasVideo: Boolean(video),
          posterAttr,
          isDarkStageDataUri,
          posterUsesSample,
          backToStageCount: backButtons.length,
        };
      })()`);
      recordedBiPosterSingleBack = true;
      record(
        'desktop_1440_bidirectional_clean_poster_single_back',
        Boolean(
          biPosterAndBack.hasVideo &&
            biPosterAndBack.posterUsesSample &&
            !biPosterAndBack.isDarkStageDataUri &&
            biPosterAndBack.backToStageCount === 1,
        ),
        JSON.stringify(biPosterAndBack),
      );

      await captureShot('desktop-1440-bidirectional.png');

      // Open ConsentSheet via Webcam toggle button and verify /plates/consent-emblem.webp
      await cdp.eval(`(() => {
        const btn = Array.from(document.querySelectorAll('.camera-toggle-pill button, .camera-no-clip-placeholder button')).find((b) =>
          /Webcam/i.test(b.textContent || ''),
        );
        if (!btn) throw new Error('Webcam button not found inside BidirectionalStagePane');
        btn.click();
      })()`);
      await cdp.waitFor(
        `Boolean(document.querySelector('dialog.apple-dialog[open] #consent-dialog-title'))`,
        { timeoutMs: 5000, label: 'ConsentSheet dialog open' },
      );

      const consentEmblemWait = await cdp.waitFor(
        `(() => {
          const dlg = document.querySelector('dialog.apple-dialog[open]');
          const img = dlg?.querySelector('img[src*="/plates/consent-emblem.webp"]');
          if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return null;
          return {
            src: img.getAttribute('src') || img.currentSrc || '',
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          };
        })()`,
        { timeoutMs: 5000, intervalMs: 80, label: '/plates/consent-emblem.webp loaded' },
      );
      const consentEmblem = consentEmblemWait.value;
      await cdp.waitFor(
        `(() => {
          const dlg = document.querySelector('dialog.apple-dialog[open]');
          if (!dlg) return false;
          const opacity = Number(getComputedStyle(dlg).opacity);
          return Number.isFinite(opacity) && opacity >= 0.99;
        })()`,
        { timeoutMs: 2500, intervalMs: 40, label: 'ConsentSheet settled opacity >= 0.99' },
      );
      await sleep(50);
      await captureShot('desktop-1440-consent-sheet.png');

      // Close ConsentSheet cleanly without invoking getUserMedia
      await cdp.eval(`(() => {
        const closeBtn = document.querySelector('dialog.apple-dialog[open] button[aria-label="Close biometric consent dialog"]');
        if (closeBtn) closeBtn.click();
        else document.querySelector('dialog.apple-dialog[open]')?.close?.();
      })()`);
      await cdp.waitFor(`document.querySelectorAll('dialog[open]').length === 0`, {
        timeoutMs: 3000,
        label: 'ConsentSheet closed',
      });
      await sleep(140);

      // Return to Explore stage
      await cdp.eval(`(() => {
        const backBtn = Array.from(document.querySelectorAll('.bidirectional-footer-actions button')).find((b) =>
          /Back to Stage/i.test(b.textContent || ''),
        ) || document.querySelector('.dock-ask-cta');
        if (!backBtn) throw new Error('Back to Stage button not found');
        backBtn.click();
      })()`);
      await cdp.waitFor(
        `document.querySelector('.app-shell')?.getAttribute('data-stage-mode') === 'explore' && Boolean(document.querySelector('.exhibit-svg-root'))`,
        { timeoutMs: 5000, label: 'returned to Explore stage' },
      );
      await sleep(180);

      // End the Fetch-intercepted local_preview session & dismiss Receipt so Explore is idle again
      const liveAfterReturn = await cdp.eval(
        `document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.getAttribute('data-live') === 'true'`,
      );
      if (liveAfterReturn) {
        await cdp.eval(`document.querySelector('button.btn-outline-pill.subnav-desktop-only')?.click()`);
        await sleep(220);
        await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
        await sleep(120);
        await cdp.eval(`(() => {
          const dlg = document.querySelector('[data-testid="session-receipt-modal"]');
          if (dlg && typeof dlg.close === 'function') dlg.close();
        })()`);
        await sleep(120);
      }

      const deltaPageErrors = pageErrors.length - pageErrorsBeforeBi;
      record(
        'desktop_1440_ask_in_asl_bidirectional_roundtrip',
        Boolean(
          biRendered.rendered &&
            biRendered.hasCameraPane &&
            biRendered.hasDualPass &&
            deltaPageErrors === 0 &&
            consentEmblem &&
            consentEmblem.src.includes('/plates/consent-emblem.webp') &&
            consentEmblem.naturalWidth >= 100 &&
            consentEmblem.naturalHeight >= 100,
        ),
        `bi=${JSON.stringify(biRendered)}, deltaPageErrors=${deltaPageErrors}, consentEmblem=${JSON.stringify(consentEmblem)}, returnedToExplore=true`,
      );
    } catch (err) {
      record('desktop_1440_ask_in_asl_bidirectional_roundtrip', false, err.message);
      if (!recordedBiPosterSingleBack) {
        record('desktop_1440_bidirectional_clean_poster_single_back', false, err.message);
      }
      // Recover cleanly via cold reload if a React boundary crash unmounted the tree
      await cdp.setViewport(1440, 900, false).catch(() => {});
      await cdp.navigateCold(targetUrl).catch(() => {});
      await sleep(200);
    }

    // =========================================================================
    // 6b. AA 32 CAPTION SCALE NO VERTICAL OVERFLOW AT 1440x900 (v1.4 #28)
    // =========================================================================
    try {
      for (let i = 0; i < 4; i += 1) {
        const is32 = await cdp.eval(`(() => {
          const htmlScale = document.documentElement.getAttribute('data-caption-scale');
          const shellScale = document.querySelector('.app-shell')?.getAttribute('data-caption-scale');
          const btnText = document.querySelector('.subnav-scale-pill')?.textContent || '';
          return htmlScale === '32' || shellScale === '32' || /Aa\\s*32/.test(btnText);
        })()`);
        if (is32) break;
        await cdp.eval(`(() => {
          const btn = document.querySelector('.subnav-scale-pill');
          if (!btn) throw new Error('Aa scale button (.subnav-scale-pill) not found');
          btn.click();
        })()`);
        await sleep(100);
      }
      await sleep(160);

      const aa32 = await cdp.eval(`(() => {
        const htmlScale = document.documentElement.getAttribute('data-caption-scale');
        const shellScale = document.querySelector('.app-shell')?.getAttribute('data-caption-scale');
        const btnText = (document.querySelector('.subnav-scale-pill')?.textContent || '').trim();
        const scrollHeight = document.documentElement.scrollHeight;
        const overflowX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        const dockRect = document.querySelector('.action-dock')?.getBoundingClientRect();
        return {
          scale: shellScale === '32' || htmlScale === '32' ? '32' : (shellScale || htmlScale || btnText),
          btnText,
          scrollHeight,
          overflowX,
          dockBottom: dockRect ? Math.round(dockRect.bottom * 10) / 10 : null,
        };
      })()`);

      record(
        'desktop_1440_aa32_no_overflow',
        aa32.scale === '32' && aa32.scrollHeight <= 900 && aa32.overflowX === 0,
        JSON.stringify(aa32),
      );
      await captureShot('desktop-1440-aa32.png');

      // Restore default Aa 22 scale cleanly
      for (let i = 0; i < 4; i += 1) {
        const is22 = await cdp.eval(`(() => {
          const htmlScale = document.documentElement.getAttribute('data-caption-scale');
          const shellScale = document.querySelector('.app-shell')?.getAttribute('data-caption-scale');
          return htmlScale === '22' || shellScale === '22';
        })()`);
        if (is22) break;
        await cdp.eval(`document.querySelector('.subnav-scale-pill')?.click()`);
        await sleep(80);
      }
    } catch (err) {
      record('desktop_1440_aa32_no_overflow', false, err.message);
    }

    // =========================================================================
    // 6c. 4-MODE OS ACCESSIBILITY VIA CDP Emulation.setEmulatedMedia (v1.4 #27)
    // =========================================================================
    try {
      const baselineContrast = await cdp.eval(`(() => {
        return getComputedStyle(document.documentElement).getPropertyValue('--hairline').trim();
      })()`);

      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      });
      await sleep(100);
      const reducedMotion = await cdp.eval(`(() => {
        const matches = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const halo = document.querySelector('.exhibit-pin-halo');
        const dot = document.querySelector('.status-dot-dark');
        const anchor = document.querySelector('.avatar-stage-anchor');
        const haloAnim = halo ? getComputedStyle(halo).animationName : 'none';
        const dotAnim = dot ? getComputedStyle(dot).animationName : 'none';
        const anchorTrans = anchor ? getComputedStyle(anchor).transitionProperty : 'none';
        return {
          matches,
          haloAnim,
          dotAnim,
          anchorTrans,
          ok: matches && haloAnim === 'none' && dotAnim === 'none' && !/transform/i.test(anchorTrans),
        };
      })()`);

      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
      });
      await sleep(100);
      const reducedTransparency = await cdp.eval(`(() => {
        const parseAlpha = (color) => {
          if (!color || color === 'transparent') return 0;
          const m = color.match(/rgba?\\([^)]*\\)/i);
          if (!m) return 1;
          const parts = m[0].replace(/^rgba?\\(|\\)$/gi, '').split(/[,/\\s]+/).filter(Boolean);
          if (parts.length < 4) return 1;
          const a = Number.parseFloat(parts[3]);
          return Number.isFinite(a) ? a : 1;
        };
        const matches = window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
        const targets = ['.subnav', '.action-dock-pill', '.stage-pill-control'];
        const results = targets.map((sel) => {
          const el = document.querySelector(sel);
          if (!el) return { sel, missing: true, ok: false };
          const cs = getComputedStyle(el);
          const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
          const alpha = parseAlpha(cs.backgroundColor);
          return { sel, bf, bg: cs.backgroundColor, alpha, ok: (bf === 'none' || bf === '') && alpha >= 0.99 };
        });
        return {
          matches,
          results,
          ok: matches && results.every((r) => r.ok),
        };
      })()`);

      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-contrast', value: 'more' }],
      });
      await sleep(100);
      const contrastMore = await cdp.eval(`(() => {
        const parseAlpha = (val) => {
          const m = String(val || '').match(/rgba\\([^,]+,[^,]+,[^,]+,\\s*([0-9.]+)\\s*\\)/i);
          return m ? Number.parseFloat(m[1]) : null;
        };
        const matches = window.matchMedia('(prefers-contrast: more)').matches;
        const hairline = getComputedStyle(document.documentElement).getPropertyValue('--hairline').trim();
        const alpha = parseAlpha(hairline);
        const baseline = ${JSON.stringify(baselineContrast)};
        return {
          matches,
          baseline,
          hairline,
          alpha,
          ok: matches && ((alpha !== null && alpha >= 0.25) || (Boolean(hairline) && hairline !== baseline)),
        };
      })()`);

      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });
      await sleep(120);
      const forcedColors = await cdp.eval(`(() => {
        const matches = window.matchMedia('(forced-colors: active)').matches;
        const svg = document.querySelector('.exhibit-svg-root');
        const stage = document.querySelector('.stage-dark');
        const dock = document.querySelector('.action-dock-pill');
        const svgFca = svg ? getComputedStyle(svg).forcedColorAdjust : null;
        const stageBorder = stage ? Number.parseFloat(getComputedStyle(stage).borderTopWidth) : 0;
        const dockBorder = dock ? Number.parseFloat(getComputedStyle(dock).borderTopWidth) : 0;
        return {
          matches,
          svgFca,
          stageBorder,
          dockBorder,
          ok: matches && svgFca === 'none' && stageBorder >= 1 && dockBorder >= 1,
        };
      })()`);
      await captureShot('desktop-1440-forced-colors.png');

      record(
        'desktop_1440_four_mode_a11y',
        reducedMotion.ok && reducedTransparency.ok && contrastMore.ok && forcedColors.ok,
        `rm=${reducedMotion.ok} (halo=${reducedMotion.haloAnim}, anchor=${reducedMotion.anchorTrans}), rt=${reducedTransparency.ok}, contrast=${contrastMore.ok} (${contrastMore.hairline}), forced=${forcedColors.ok} (svgFca=${forcedColors.svgFca})`,
      );
    } catch (err) {
      record('desktop_1440_four_mode_a11y', false, err.message);
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {});
      await sleep(100);
    }

    // =========================================================================
    // 7. CTRL+K COMMAND PALETTE
    // =========================================================================
    try {
      await cdp.pressShortcut({ key: 'k', code: 'KeyK', keyCode: 75, modifiers: 2 });
      await cdp.waitFor(
        `(() => {
          const el = document.querySelector('[data-testid="command-palette-dialog"]');
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 100 && r.height > 60;
        })()`,
        { timeoutMs: 3000, label: '[data-testid="command-palette-dialog"]' },
      );
      await sleep(150);

      const cmdInfo = await cdp.eval(`(() => {
        const el = document.querySelector('[data-testid="command-palette-dialog"]');
        const input = el?.querySelector('input, [role="combobox"]');
        return {
          visible: Boolean(el),
          hasInput: Boolean(input),
          activeModal: document.querySelector('.app-shell')?.getAttribute('data-active-modal') ?? null,
        };
      })()`);

      record(
        'desktop_1440_ctrl_k_command_palette',
        cmdInfo.visible && cmdInfo.hasInput && cmdInfo.activeModal === 'command',
        JSON.stringify(cmdInfo),
      );
      await captureShot('desktop-1440-command-palette.png');

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(180);
    } catch (err) {
      record('desktop_1440_ctrl_k_command_palette', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 8. QR JOIN MODAL SVG
    // =========================================================================
    try {
      let openedQr = await cdp.eval(`(() => {
        const direct = Array.from(document.querySelectorAll('button')).find((b) => {
          const r = b.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          return /\\bqr\\b|qr join|mobile join/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || ''));
        });
        if (direct) {
          direct.click();
          return 'direct';
        }
        return null;
      })()`);

      if (!openedQr) {
        await cdp.eval(`document.querySelector('.export-menu-wrap > button')?.click()`);
        await sleep(150);
        openedQr = await cdp.eval(`(() => {
          const item = Array.from(document.querySelectorAll('.export-popover button')).find((b) =>
            /\\bqr\\b|qr join|mobile join/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')),
          );
          if (item) {
            item.click();
            return 'export-menu';
          }
          return null;
        })()`);
        if (!openedQr) {
          await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
          await sleep(120);
        }
      }

      if (!openedQr) {
        await cdp.pressShortcut({ key: 'k', code: 'KeyK', keyCode: 75, modifiers: 2 });
        await sleep(220);
        openedQr = await cdp.eval(`(() => {
          const dlg = document.querySelector('[data-testid="command-palette-dialog"]');
          if (!dlg) return null;
          const item = Array.from(dlg.querySelectorAll('button, [role="option"]')).find((b) =>
            /\\bqr\\b|mobile join/i.test(b.textContent || ''),
          );
          if (item) {
            item.click();
            return 'command-palette';
          }
          return null;
        })()`);
      }

      if (!openedQr) throw new Error('Could not locate QR Join modal trigger');

      await cdp.waitFor(
        `(() => {
          const el = document.querySelector('[data-testid="qr-join-dialog"]');
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 100 && r.height > 100;
        })()`,
        { timeoutMs: 3500, label: '[data-testid="qr-join-dialog"]' },
      );
      await sleep(150);

      const qrInfo = await cdp.eval(`(() => {
        const dlg = document.querySelector('[data-testid="qr-join-dialog"]');
        const svgs = Array.from(dlg?.querySelectorAll('svg') ?? []);
        let svg = null;
        let maxArea = -1;
        for (const candidate of svgs) {
          const rect = candidate.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > maxArea) {
            maxArea = area;
            svg = candidate;
          }
        }
        const r = svg ? svg.getBoundingClientRect() : null;
        const shapes = svg ? svg.querySelectorAll('rect, path').length : 0;
        return {
          hasSvg: Boolean(svg),
          width: r ? Math.round(r.width) : 0,
          height: r ? Math.round(r.height) : 0,
          shapes,
          activeModal: document.querySelector('.app-shell')?.getAttribute('data-active-modal') ?? null,
        };
      })()`);

      record(
        'desktop_1440_qr_join_svg',
        qrInfo.hasSvg && qrInfo.width >= 100 && qrInfo.height >= 100 && qrInfo.shapes > 0,
        `via=${openedQr}, ${JSON.stringify(qrInfo)}`,
      );
      await captureShot('desktop-1440-qr-join.png');

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(180);
    } catch (err) {
      record('desktop_1440_qr_join_svg', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 8b. STUDY ASL GLOSS + INDEXEDDB RELOAD PERSISTENCE (v1.4 #26)
    // =========================================================================
    try {
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.stage-floating-controls button'));
        const studyBtn = btns.find((b) => /Study/i.test(b.textContent || ''));
        if (!studyBtn) throw new Error('Study button not found');
        studyBtn.click();
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('dialog.study-dialog[open]'))`, {
        timeoutMs: 8000,
        label: 'Study dialog open for IDB persistence check',
      });
      await sleep(180);

      // Mark at least 1 correct quiz pin (yield between clicks for React 19 render batching)
      await cdp.eval(`(() => {
        const quizTab = document.querySelector('#study-tab-quiz');
        if (quizTab && quizTab.getAttribute('aria-selected') !== 'true') quizTab.click();
      })()`);
      await sleep(100);
      const choiceCount = await cdp.eval(`document.querySelectorAll('.study-pin-choices button').length`);
      let quizMarked = { clicked: null, tabText: '' };
      for (let i = 0; i < choiceCount; i += 1) {
        const clickedLabel = await cdp.eval(`(() => {
          const btn = document.querySelectorAll('.study-pin-choices button')[${i}];
          if (!btn) return null;
          btn.click();
          return (btn.textContent || '').trim();
        })()`);
        await sleep(140);
        const attemptState = await cdp.eval(`({
          correct: Boolean(document.querySelector('.study-feedback-box.is-correct')),
          tabText: (document.querySelector('#study-tab-quiz')?.textContent || '').trim(),
        })`);
        if (attemptState.correct) {
          quizMarked = { clicked: clickedLabel, tabText: attemptState.tabText };
          break;
        }
      }
      await sleep(120);

      // Switch to Flashcards tab, verify real ASL Gloss, and mark 1 card mastered
      await cdp.eval(`document.querySelector('#study-tab-flashcards')?.click()`);
      await cdp.waitFor(`Boolean(document.querySelector('.study-flashcard .glossary-gloss-badge'))`, {
        timeoutMs: 4000,
        label: 'Study flashcard ASL gloss badge',
      });
      await sleep(150);

      const glossInfo = await cdp.eval(`(() => {
        const term = (document.querySelector('.study-flashcard-term')?.textContent || '').trim();
        const gloss = (document.querySelector('.study-flashcard .glossary-gloss-badge')?.textContent || '').trim();
        const realGlossOk =
          gloss.length >= 6 &&
          /[A-Z]{2,}/.test(gloss) &&
          !/^(pin\\s*\\d+|located\\s+at|\\d+\\s*,\\s*\\d+)/i.test(gloss) &&
          gloss.toLowerCase() !== term.toLowerCase();
        return { term, gloss, realGlossOk };
      })()`);

      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.study-card-nav button'));
        const gotIt = btns.find((b) => /Got It/i.test(b.textContent || ''));
        if (!gotIt) throw new Error('Got It button not found');
        gotIt.click();
      })()`);

      await cdp.waitFor(
        `(() => {
          const q = (document.querySelector('#study-tab-quiz')?.textContent || '').match(/\\((\\d+)\\/\\d+\\)/);
          const c = (document.querySelector('#study-tab-flashcards')?.textContent || '').match(/\\((\\d+)\\/\\d+\\)/);
          return Boolean(q && Number(q[1]) >= 1 && c && Number(c[1]) >= 1);
        })()`,
        { timeoutMs: 4000, label: 'Study quiz + flashcard progress incremented' },
      );

      // Allow async IndexedDB transaction to commit before reload
      await sleep(500);
      await captureShot('desktop-1440-study-flashcards.png');

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(180);

      // Clear localStorage completely so progress can ONLY return from IndexedDB
      const lsCleared = await cdp.eval(`(() => {
        window.localStorage.clear();
        return window.localStorage.length === 0 && window.localStorage.getItem('studyProgress.v1') === null;
      })()`);

      await cdp.navigateCold(targetUrl);
      await sleep(220);

      const lsEmptyAfterReload = await cdp.eval(`window.localStorage.getItem('studyProgress.v1') === null`);

      // Re-open Study (also exercises deferred IDB hydration in v1.4)
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.stage-floating-controls button'));
        const studyBtn = btns.find((b) => /Study/i.test(b.textContent || ''));
        if (!studyBtn) throw new Error('Study button not found after reload');
        studyBtn.click();
      })()`);
      await cdp.waitFor(`Boolean(document.querySelector('dialog.study-dialog[open]'))`, {
        timeoutMs: 8000,
        label: 'Study dialog reopened after reload',
      });

      const restoredWait = await cdp.waitFor(
        `(() => {
          const qText = (document.querySelector('#study-tab-quiz')?.textContent || '').trim();
          const cText = (document.querySelector('#study-tab-flashcards')?.textContent || '').trim();
          const qm = qText.match(/\\((\\d+)\\/(\\d+)\\)/);
          const cm = cText.match(/\\((\\d+)\\/(\\d+)\\)/);
          const quizCount = qm ? Number(qm[1]) : 0;
          const cardCount = cm ? Number(cm[1]) : 0;
          if (quizCount >= 1 && cardCount >= 1) {
            return { quizCount, cardCount, qText, cText };
          }
          return null;
        })()`,
        { timeoutMs: 5000, intervalMs: 100, label: 'IndexedDB restored Study progress' },
      );

      const restored = restoredWait.value;
      record(
        'desktop_1440_study_idb_reload_persistence',
        glossInfo.realGlossOk &&
          lsCleared &&
          lsEmptyAfterReload &&
          restored.quizCount >= 1 &&
          restored.cardCount >= 1,
        `term="${glossInfo.term}", gloss="${glossInfo.gloss}", marked=${quizMarked.clicked}, lsCleared=${lsCleared}/${lsEmptyAfterReload}, restored=(${restored.qText} | ${restored.cText})`,
      );

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(160);
    } catch (err) {
      record('desktop_1440_study_idb_reload_persistence', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 9. ?mode=kiosk (data-kiosk-mode="true", stage >= 72%, API Ready on --url)
    // =========================================================================
    try {
      await cdp.setViewport(1440, 900, false);
      await cdp.navigateCold(buildUrlWithParam(targetUrl, 'mode', 'kiosk'));
      await cdp.waitFor(
        `document.querySelector('.app-shell')?.getAttribute('data-kiosk-mode') === 'true'`,
        { timeoutMs: 3500, label: 'data-kiosk-mode="true"' },
      );
      const kioskApiReady = await waitForApiReadyState({
        timeoutMs: 4500,
        requireDesktopCta: false,
      });
      await sleep(150);

      const kioskMetrics = await cdp.eval(`(() => {
        const shell = document.querySelector('.app-shell');
        const stage = document.querySelector('.stage-dark');
        const exitBar = document.querySelector('[data-testid="kiosk-exit-bar"]');
        const sr = stage ? stage.getBoundingClientRect() : null;
        const er = exitBar ? exitBar.getBoundingClientRect() : null;
        const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        return {
          kioskAttr: shell?.getAttribute('data-kiosk-mode') ?? null,
          stageHeightPx: sr ? Math.round(sr.height * 10) / 10 : 0,
          stagePct: sr ? Math.round((sr.height / window.innerHeight) * 1000) / 10 : 0,
          exitBarVisible: Boolean(er && er.width > 0 && er.height > 0),
          overflowPx,
        };
      })()`);

      const kioskApiReadyOk = !opts.url || /\bAPI Ready\b/i.test(kioskApiReady.badge || '');
      record(
        'desktop_1440_kiosk_mode',
        kioskMetrics.kioskAttr === 'true' &&
          kioskMetrics.stagePct >= 72 &&
          kioskMetrics.exitBarVisible &&
          kioskMetrics.overflowPx === 0 &&
          kioskApiReadyOk,
        JSON.stringify({
          ...kioskMetrics,
          badge: kioskApiReady.badge,
          apiReady: kioskApiReady.badgeReady,
        }),
      );
      await captureShot('desktop-1440-kiosk.png');
    } catch (err) {
      record('desktop_1440_kiosk_mode', false, err.message);
    }

    // =========================================================================
    // 10. /?deck=deck_nonexistent12 404 BANNER
    // =========================================================================
    try {
      allowExpected404Deck = true;
      await cdp.setViewport(1440, 900, false);
      await cdp.navigateCold(buildUrlWithParam(targetUrl, 'deck', 'deck_nonexistent12'));

      const bannerWait = await cdp.waitFor(
        `(() => {
          const el = document.querySelector('.status-notice-banner[role="alert"], [role="alert"].status-notice-banner');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          const text = (el.textContent || '').trim();
          if (r.width <= 0 || r.height <= 0 || !text) return null;
          return { width: Math.round(r.width), height: Math.round(r.height), text };
        })()`,
        { timeoutMs: 6000, label: '404 shared deck banner' },
      );

      const b = bannerWait.value;
      const mentionsDeck = /deck_nonexistent12|not found|expired|could not load/i.test(b.text);
      record(
        'desktop_1440_deck_404_banner',
        mentionsDeck && b.width > 0 && b.height > 0,
        `size=${b.width}x${b.height}px, text="${b.text.slice(0, 100)}"`,
      );
      await captureShot('desktop-1440-404-banner.png');
    } catch (err) {
      record('desktop_1440_deck_404_banner', false, err.message);
    } finally {
      allowExpected404Deck = false;
    }

    // =========================================================================
    // 11. MOBILE 390x844 COLD LOAD
    // =========================================================================
    const mobileTetherProbes = [];

    await cdp.setViewport(390, 844, true);
    const mob390Nav = await cdp.navigateCold(targetUrl, { waitForLoad: false });
    const mob390Poster = await waitForPosterReadyWithin1s(mob390Nav.domReadyAt, '390x844');
    await mob390Nav.loadPromise;
    await waitForApiReadyState({ timeoutMs: 2500, requireDesktopCta: false });
    await sleep(150);
    const mob390Layout = await measureLayoutAndPins();
    mobileTetherProbes.push(await measureMobileTetherAndPip('390x844', mob390Poster.coldPosterImg));

    record(
      'mobile_390_overflow',
      mob390Layout.overflowPx === 0,
      `overflowPx=${mob390Layout.overflowPx} (scrollWidth=${mob390Layout.scrollWidth})`,
    );
    record(
      'mobile_390_poster_ready_1s',
      mob390Poster.within1s,
      `posterReady=${mob390Poster.ready}, elapsedFromDomMs=${mob390Poster.elapsedFromDomMs}ms`,
    );
    record(
      'mobile_390_pin_targets_ge_44px',
      mob390Layout.pinCount >= 4 && mob390Layout.minPinW >= 44 && mob390Layout.minPinH >= 44,
      `pins=${mob390Layout.pinCount}, min=${mob390Layout.minPinW}x${mob390Layout.minPinH}px`,
    );
    await captureShot('mobile-390-main.png');

    // =========================================================================
    // 12. MOBILE 360x800 COLD LOAD (POSTER <= 1s & ASK IN ASL ABOVE FOLD)
    // =========================================================================
    await cdp.setViewport(360, 800, true);
    const mob360Nav = await cdp.navigateCold(targetUrl, { waitForLoad: false });
    const mob360Poster = await waitForPosterReadyWithin1s(mob360Nav.domReadyAt, '360x800');
    await mob360Nav.loadPromise;
    await waitForApiReadyState({ timeoutMs: 2500, requireDesktopCta: false });
    await sleep(150);
    const mob360Layout = await measureLayoutAndPins();
    mobileTetherProbes.push(await measureMobileTetherAndPip('360x800', mob360Poster.coldPosterImg));
    const askCta = await cdp.eval(`(() => {
      const btn = document.querySelector('.dock-ask-cta')
        || Array.from(document.querySelectorAll('button')).find((b) => /Ask in ASL/i.test(b.textContent || ''));
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return {
        top: Math.round(r.top * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        height: Math.round(r.height * 10) / 10,
      };
    })()`);

    record(
      'mobile_360_overflow',
      mob360Layout.overflowPx === 0,
      `overflowPx=${mob360Layout.overflowPx} (scrollWidth=${mob360Layout.scrollWidth})`,
    );
    record(
      'mobile_360_cold_poster_ready_1s',
      mob360Poster.within1s,
      `posterReady=${mob360Poster.ready}, elapsedFromDomMs=${mob360Poster.elapsedFromDomMs}ms`,
    );
    record(
      'mobile_360_pin_targets_ge_44px',
      mob360Layout.pinCount >= 4 && mob360Layout.minPinW >= 44 && mob360Layout.minPinH >= 44,
      `pins=${mob360Layout.pinCount}, min=${mob360Layout.minPinW}x${mob360Layout.minPinH}px`,
    );
    record(
      'mobile_360_ask_in_asl_above_fold',
      Boolean(askCta) && askCta.top >= 0 && askCta.bottom <= 800 && askCta.height >= 44,
      `askCta=${JSON.stringify(askCta)}`,
    );
    await captureShot('mobile-360-main.png');

    // =========================================================================
    // 12b. MOBILE 360x640 SHORT-VIEWPORT ASK ABOVE FOLD & PORTRAIT PIP (v1.4 #23)
    // =========================================================================
    try {
      await cdp.setViewport(360, 640, true);
      const mob360ShortNav = await cdp.navigateCold(targetUrl, { waitForLoad: false });
      const mob360ShortPoster = await waitForPosterReadyWithin1s(mob360ShortNav.domReadyAt, '360x640');
      await mob360ShortNav.loadPromise;
      await waitForApiReadyState({ timeoutMs: 2500, requireDesktopCta: false });
      await sleep(150);
      mobileTetherProbes.push(
        await measureMobileTetherAndPip('360x640', mob360ShortPoster.coldPosterImg),
      );

      const shortCheck = await cdp.eval(`(() => {
        const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        const askBtn = document.querySelector('.dock-ask-cta')
          || Array.from(document.querySelectorAll('button')).find((b) => /Ask in ASL/i.test(b.textContent || ''));
        const askRect = askBtn ? askBtn.getBoundingClientRect() : null;
        const pip = document.querySelector('[data-testid="mobile-portrait-pip"]');
        const pipRect = pip ? pip.getBoundingClientRect() : null;
        return {
          overflowPx,
          askCta: askRect
            ? {
                top: Math.round(askRect.top * 10) / 10,
                bottom: Math.round(askRect.bottom * 10) / 10,
                height: Math.round(askRect.height * 10) / 10,
              }
            : null,
          mobilePortraitPip: pipRect
            ? {
                width: Math.round(pipRect.width * 10) / 10,
                height: Math.round(pipRect.height * 10) / 10,
              }
            : null,
        };
      })()`);

      record(
        'mobile_360x640_ask_above_fold',
        shortCheck.overflowPx === 0 &&
          Boolean(shortCheck.askCta) &&
          shortCheck.askCta.top >= 0 &&
          shortCheck.askCta.bottom <= 640 &&
          shortCheck.askCta.height >= 44 &&
          Boolean(shortCheck.mobilePortraitPip) &&
          shortCheck.mobilePortraitPip.height >= 110,
        `overflowPx=${shortCheck.overflowPx}, askCta=${JSON.stringify(shortCheck.askCta)}, pip=${JSON.stringify(shortCheck.mobilePortraitPip)}, posterReady=${mob360ShortPoster.ready}`,
      );
      await captureShot('mobile-360x640-main.png');
    } catch (err) {
      record('mobile_360x640_ask_above_fold', false, err.message);
    }

    // =========================================================================
    // 12b-2. MOBILE 360x640 DNA & JWST PIP EMBLEM UNCLIPPED & ZERO GLOSS OVERFLOW (v1.6 #37)
    // =========================================================================
    try {
      const switchMobileExhibit = async (exhibitId) => {
        const idLit = JSON.stringify(exhibitId);
        await cdp.eval(`(() => {
          const sel = document.querySelector('select.mobile-exhibit-select');
          if (!sel) throw new Error('select.mobile-exhibit-select not found');
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
          if (setter) setter.call(sel, ${idLit});
          else sel.value = ${idLit};
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await cdp.waitFor(
          `(() => {
            const pip = document.querySelector('[data-testid="mobile-portrait-pip"]');
            const frame = pip?.querySelector('[data-exhibit="' + ${idLit} + '"]');
            const plate = pip?.querySelector('img.avatar-live-first-plate')
              || pip?.querySelector('img.emblem-plate-img')
              || pip?.querySelector('img');
            return Boolean(frame && plate && plate.complete && plate.naturalWidth > 0);
          })()`,
          { timeoutMs: 5000, label: `360x640 mobile PiP loaded (${exhibitId})` },
        );
        await sleep(160);
      };

      const measureMobileLivePip = async (exhibitId, pinLabel) => {
        const idLit = JSON.stringify(exhibitId);
        const pinLit = JSON.stringify(pinLabel);
        return cdp.eval(`(() => {
          const pip = document.querySelector('[data-testid="mobile-portrait-pip"]');
          const frame = pip?.querySelector('[data-exhibit="' + ${idLit} + '"]');
          const plate =
            pip?.querySelector('img.avatar-live-first-plate') ||
            pip?.querySelector('img.emblem-plate-img') ||
            pip?.querySelector('img');
          if (!pip || !frame || !plate) {
            return {
              ok: false,
              exhibitId: ${idLit},
              pinLabel: ${pinLit},
              reason: 'missing mobile-portrait-pip, live frame, or emblem plate',
            };
          }
          const pipRect = pip.getBoundingClientRect();
          const plateRect = plate.getBoundingClientRect();
          const plateTop = Math.round(plateRect.top * 10) / 10;
          const plateBottom = Math.round(plateRect.bottom * 10) / 10;
          const pipTop = Math.round(pipRect.top * 10) / 10;
          const pipBottom = Math.round(pipRect.bottom * 10) / 10;
          const plateUnclipped =
            plate.complete &&
            plate.naturalWidth > 0 &&
            plateRect.width > 0 &&
            plateRect.height > 0 &&
            plateRect.top >= pipRect.top - 0.5 &&
            plateRect.bottom <= pipRect.bottom + 0.5 &&
            plateRect.left >= pipRect.left - 0.5 &&
            plateRect.right <= pipRect.right + 0.5;
          const pipOverflowY = pip.scrollHeight > pip.clientHeight + 1;
          const pipOverflowX = pip.scrollWidth > pip.clientWidth + 1;

          const clippedTextNodes = [];
          const textEls = Array.from(
            pip.querySelectorAll('p, span, button, div.gloss-stepper-rail, div.gloss-stepper-head'),
          );
          for (const el of textEls) {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity || '1') === 0) {
              continue;
            }
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
            if (!text) continue;
            const outOfPip =
              r.top < pipRect.top - 0.5 ||
              r.bottom > pipRect.bottom + 0.5 ||
              r.left < pipRect.left - 0.5 ||
              r.right > pipRect.right + 0.5;
            const truncatedX = el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1;
            const clippedY =
              /(hidden|clip|auto|scroll)/i.test(cs.overflowY || cs.overflow || '') &&
              el.clientHeight > 0 &&
              el.scrollHeight > el.clientHeight + 1;
            if (outOfPip || truncatedX || clippedY) {
              clippedTextNodes.push({
                cls: typeof el.className === 'string' ? el.className : '',
                text: text.slice(0, 32),
                outOfPip,
                truncatedX,
                clippedY,
                scrollW: el.scrollWidth,
                clientW: el.clientWidth,
              });
            }
          }

          const pass =
            plateUnclipped &&
            !pipOverflowY &&
            !pipOverflowX &&
            clippedTextNodes.length === 0;
          return {
            ok: true,
            pass,
            exhibitId: ${idLit},
            pinLabel: ${pinLit},
            pipTop,
            pipBottom,
            plateTop,
            plateBottom,
            plateUnclipped,
            pipOverflowX,
            pipOverflowY,
            clippedTextNodes,
          };
        })()`);
      };

      const mobileLiveProbes = [];
      await switchMobileExhibit('dna-replication');
      mobileLiveProbes.push(await measureMobileLivePip('dna-replication', 'pin-1'));

      // Also probe DNA Pin 2 (dna-leading: longest gloss cue in v1.5)
      await cdp.eval(`(() => {
        const pills = Array.from(document.querySelectorAll('.tour-chapter-pill'));
        if (pills[1]) {
          pills[1].click();
          return;
        }
        const pin = document.querySelector('[data-pin-group="dna-leading"]');
        pin?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      })()`);
      await cdp.waitFor(
        `document.querySelector('[data-pin-group="dna-leading"]')?.getAttribute('data-active') === 'true'`,
        { timeoutMs: 3000, label: '360x640 DNA Pin 2 active' },
      );
      await sleep(160);
      mobileLiveProbes.push(await measureMobileLivePip('dna-replication', 'dna-leading'));

      await switchMobileExhibit('jwst-optics');
      mobileLiveProbes.push(await measureMobileLivePip('jwst-optics', 'pin-1'));

      const mobileLivePipPass =
        mobileLiveProbes.length === 3 && mobileLiveProbes.every((p) => p.ok && p.pass);
      record(
        'mobile_360x640_dna_jwst_pip_unclipped',
        mobileLivePipPass,
        mobileLiveProbes
          .map(
            (p) =>
              `${p.exhibitId}/${p.pinLabel}: plate=[${p.plateTop}..${p.plateBottom}] in pip=[${p.pipTop}..${p.pipBottom}] unclipped=${p.plateUnclipped} ov=(${p.pipOverflowX},${p.pipOverflowY}) clippedText=${p.clippedTextNodes?.length ?? 0}`,
          )
          .join(' | '),
      );
    } catch (err) {
      record('mobile_360x640_dna_jwst_pip_unclipped', false, err.message);
    }

    // =========================================================================
    // 12b-3. MOBILE 360x640 JWST PIN 2 ZERO CUE TRUNCATION & INTERACTIVE GLOSS STEP (v1.7 #44)
    // =========================================================================
    try {
      await cdp.setViewport(360, 640, true);
      const onJwstMobile = await cdp.eval(
        `Boolean(document.querySelector('[data-testid="mobile-portrait-pip"] [data-exhibit="jwst-optics"]'))`,
      );
      if (!onJwstMobile) {
        await cdp.eval(`(() => {
          const sel = document.querySelector('select.mobile-exhibit-select');
          if (!sel) throw new Error('select.mobile-exhibit-select not found');
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
          if (setter) setter.call(sel, 'jwst-optics');
          else sel.value = 'jwst-optics';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await cdp.waitFor(
          `Boolean(document.querySelector('[data-testid="mobile-portrait-pip"] [data-exhibit="jwst-optics"]'))`,
          { timeoutMs: 5000, label: '360x640 JWST Optics selected' },
        );
        await sleep(160);
      }

      // Select JWST Pin 2 (jwst-secondary)
      await cdp.eval(`(() => {
        const pills = Array.from(document.querySelectorAll('.tour-chapter-pill'));
        if (pills[1]) {
          pills[1].click();
          return;
        }
        const pin = document.querySelector('[data-pin-group="jwst-secondary"]');
        pin?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      })()`);
      await cdp.waitFor(
        `document.querySelector('[data-pin-group="jwst-secondary"]')?.getAttribute('data-active') === 'true'`,
        { timeoutMs: 3500, label: '360x640 JWST Pin 2 active' },
      );
      await sleep(180);

      const readMobileGlossStep = async () =>
        cdp.eval(`(() => {
          const cue = document.querySelector('.mobile-gloss-cue');
          const badge = document.querySelector('.gloss-mobile-badge');
          if (!cue || !badge) {
            return { ok: false, reason: 'missing .mobile-gloss-cue or .gloss-mobile-badge' };
          }
          const cueRect = cue.getBoundingClientRect();
          return {
            ok: true,
            badgeText: (badge.textContent || '').trim(),
            badgeTag: badge.tagName.toLowerCase(),
            cueText: (cue.textContent || '').trim(),
            cueVisible: cueRect.width > 0 && cueRect.height > 0,
            cueScrollW: cue.scrollWidth,
            cueClientW: cue.clientWidth,
            zeroClip: cue.clientWidth > 0 && cue.scrollWidth <= cue.clientWidth,
          };
        })()`);

      const step1 = await readMobileGlossStep();
      await cdp.eval(`document.querySelector('.gloss-mobile-badge')?.click()`);
      await sleep(140);
      const step2 = await readMobileGlossStep();
      await cdp.eval(`document.querySelector('.gloss-mobile-badge')?.click()`);
      await sleep(140);
      const step3 = await readMobileGlossStep();

      const stepsOk =
        step1.ok &&
        step2.ok &&
        step3.ok &&
        step1.cueVisible &&
        step1.zeroClip &&
        step2.zeroClip &&
        step3.zeroClip &&
        step1.badgeText === '1/3' &&
        step2.badgeText === '2/3' &&
        step3.badgeText === '3/3';

      record(
        'mobile_360x640_interactive_gloss_step_zero_truncation',
        stepsOk,
        JSON.stringify({
          badges: [step1.badgeText, step2.badgeText, step3.badgeText],
          badgeTag: step1.badgeTag,
          zeroClips: [step1.zeroClip, step2.zeroClip, step3.zeroClip],
          widths: [
            `${step1.cueScrollW}/${step1.cueClientW}`,
            `${step2.cueScrollW}/${step2.cueClientW}`,
            `${step3.cueScrollW}/${step3.cueClientW}`,
          ],
          cues: [step1.cueText, step2.cueText, step3.cueText],
        }),
      );
    } catch (err) {
      record('mobile_360x640_interactive_gloss_step_zero_truncation', false, err.message);
    }

    // =========================================================================
    // 12c. MOBILE TETHER INSIDE PORTRAIT PIP & COLD PORTRAIT POSTER (v1.5 #31)
    // =========================================================================
    const mobileTetherAllPass =
      mobileTetherProbes.length === 3 &&
      mobileTetherProbes.every(
        (p) =>
          p.ok &&
          p.tetherInsidePipX === true &&
          Math.abs(p.offsetPx) <= 10 &&
          p.portraitPosterOk === true,
      );
    record(
      'mobile_tether_inside_portrait_pip',
      mobileTetherAllPass,
      mobileTetherProbes
        .map(
          (p) =>
            `${p.viewport}: inside=${p.tetherInsidePipX} (offset=${p.offsetPx}px, pip=${p.pipSize}), poster=${p.poster ? `${p.poster.naturalWidth}x${p.poster.naturalHeight}` : 'none'}`,
        )
        .join(' | '),
    );

    // =========================================================================
    // 12d. PROD GET / HTTP LINK PRELOAD HEADER (v1.6 #40)
    // =========================================================================
    try {
      const rootUrl = new URL('/', targetUrl).toString();
      const rootRes = await fetch(rootUrl, { method: 'GET', cache: 'no-store' });
      let linkHeader = rootRes.headers.get('link');
      let source = 'http';
      // Auto-spawned local `vite preview` does not interpret Cloudflare `public/_headers`;
      // fall back to built `dist/_headers` ONLY when `--url` was omitted.
      if (!linkHeader && !opts.url && previewProc) {
        linkHeader = extractRootLinkHeaderFromDistHeaders(path.join(WEB_DIR, 'dist', '_headers'));
        if (linkHeader) source = 'dist/_headers';
      }
      const hasNoaaWebp = Boolean(linkHeader && linkHeader.includes('/exhibits/noaa-lightning.webp'));
      const hasInter400 = Boolean(linkHeader && linkHeader.includes('/fonts/inter-400.woff2'));
      const hasRelPreload = Boolean(linkHeader && /rel=preload/i.test(linkHeader));
      record(
        'prod_http_link_preload_header',
        Boolean(rootRes.ok && linkHeader && hasNoaaWebp && hasInter400 && hasRelPreload),
        `status=${rootRes.status}, source=${source}, hasNoaaWebp=${hasNoaaWebp}, hasInter400=${hasInter400}, link=${linkHeader ? JSON.stringify(linkHeader.slice(0, 180)) : 'null'}`,
      );
    } catch (err) {
      record('prod_http_link_preload_header', false, err.message);
    }

    // =========================================================================
    // 13. GLOBAL CONSOLE / PAGE / HTTP ERRORS & UNIQUE SCREENSHOT SHA-256
    // =========================================================================
    record(
      'global_zero_console_page_http_errors',
      consoleErrors.length === 0 && pageErrors.length === 0 && httpErrors.length === 0,
      `console=${consoleErrors.length}, page=${pageErrors.length}, http=${httpErrors.length}`,
    );

    const hashToFiles = new Map();
    for (const s of savedShots) {
      const list = hashToFiles.get(s.sha256) || [];
      list.push(s.filename);
      hashToFiles.set(s.sha256, list);
    }
    const duplicates = [...hashToFiles.entries()]
      .filter(([, files]) => files.length > 1)
      .map(([hash, files]) => ({ hash: hash.slice(0, 12), files }));
    const allNonEmpty = savedShots.every((s) => s.bytes > 1000);
    record(
      'screenshots_unique_sha256',
      savedShots.length > 0 && duplicates.length === 0 && allNonEmpty,
      `unique=${hashToFiles.size}/${savedShots.length}, duplicates=${JSON.stringify(duplicates)}`,
    );
  } finally {
    for (const timer of pendingDelayTimers) {
      clearTimeout(timer);
    }
    pendingDelayTimers.clear();
    browserPid = browserProc?.pid ?? browserPid;
    if (cdp) {
      await cdp.send('Browser.close', {}, 2000).catch(() => {});
      cdp.close();
    }
    await killProcessTree(browserProc, { graceMs: 2500, profileDir, browserPid });
    await killProcessTree(previewProc, { graceMs: 250 });
    const cleaned = await removeDirWithRetries(profileDir, 24, browserPid);
    if (!cleaned) {
      record('temp_profile_cleanup', false, `Failed to remove temp profile ${profileDir}`);
    }
  }

  const failedChecks = checks.filter((c) => !c.passed);
  const summary = {
    passed: failedChecks.length === 0,
    targetUrl,
    shotsDir: opts.shotsDir || '(temp — deleted on exit)',
    totalChecks: checks.length,
    passedChecks: checks.length - failedChecks.length,
    failedChecks: failedChecks.length,
    interceptedApiMutations,
    checks,
    screenshots: savedShots.map((s) => ({
      filename: s.filename,
      bytes: s.bytes,
      sha256: s.sha256,
    })),
    errors: {
      consoleErrors,
      pageErrors,
      httpErrors,
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Sightline CDP E2E Regression Suite — ${targetUrl}`);
    for (const c of checks) {
      const tag = c.passed ? 'PASS' : 'FAIL';
      console.log(`  [${tag}] ${c.name.padEnd(50)} ${c.detail}`);
    }
    if (consoleErrors.length > 0 || pageErrors.length > 0 || httpErrors.length > 0) {
      console.log('\nCaptured Runtime/Network Errors:');
      for (const e of consoleErrors) console.log(`  [console] ${e}`);
      for (const e of pageErrors) console.log(`  [page]    ${e}`);
      for (const e of httpErrors) console.log(`  [http]    ${e}`);
    }
    console.log(
      `\nResult: ${summary.passed ? 'PASS' : 'FAIL'} (${summary.passedChecks}/${summary.totalChecks} checks passed, ${savedShots.length} unique screenshots, ${interceptedApiMutations} POST /api/* intercepted, 0 credits spent)`,
    );
  }

  process.exit(summary.passed ? 0 : 1);
}

async function main() {
  assertNodeRuntime();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }
  await runSuite(opts);
}

main().catch((err) => {
  console.error(`CDP E2E fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
