#!/usr/bin/env node
/**
 * Sightline v1.4 Real Headless CDP Browser Regression Suite (28 Checks)
 *
 * Uses Node 22+ native WebSocket & HTTP fetch directly against local Edge/Chrome
 * DevTools Protocol (zero external Playwright/Puppeteer dependencies).
 *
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

async function killProcessTree(proc, { graceMs = 8000 } = {}) {
  if (!proc) return;
  const deadline = Date.now() + graceMs;
  while (proc.exitCode === null && Date.now() < deadline) {
    await sleep(100);
  }
  if (proc.exitCode !== null) return;

  if (proc.pid && process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  }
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

async function removeDirWithRetries(dirPath, attempts = 24) {
  if (!dirPath || !fs.existsSync(dirPath)) return true;
  for (let i = 0; i < attempts; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      if (!fs.existsSync(dirPath)) return true;
    } catch {
      // Retry while OS releases Chromium profile handles
    }
    await sleep(250);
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
    '--disable-crash-reporter',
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
    await killProcessTree(proc);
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

async function runSuite(opts) {
  const browserBin = findBrowserBinary(opts.browser);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sightline-cdp-'));
  const downloadDir = path.join(profileDir, 'downloads');
  fs.mkdirSync(downloadDir, { recursive: true });

  const shotsDir = opts.shotsDir || path.join(profileDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });

  let previewProc = null;
  let browserProc = null;
  let cdp = null;
  let targetUrl = opts.url;
  let useOfflineApiStub = false;

  const checks = [];
  const savedShots = [];
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  let allowExpected404Deck = false;

  const record = (name, passed, detail) => {
    checks.push({ name, passed: Boolean(passed), detail });
  };

  const captureShot = async (filename) => {
    if (!cdp) return null;
    const info = await cdp.capturePng(path.join(shotsDir, filename));
    savedShots.push({ filename, ...info });
    return info;
  };

  const waitForPosterReadyWithin1s = async (domReadyAt, viewportLabel) => {
    const remainingBudget = Math.max(200, 1000 - (Date.now() - domReadyAt));
    const started = Date.now();
    let ready = false;
    while (Date.now() - started <= remainingBudget) {
      ready = await cdp.eval(`(() => {
        const nodes = Array.from(document.querySelectorAll('[data-poster-ready]'));
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (r.width > 10 && r.height > 10 && el.getAttribute('data-poster-ready') === 'true') {
            return true;
          }
        }
        return false;
      })()`);
      if (ready) break;
      await sleep(40);
    }
    const elapsedFromDomMs = Date.now() - domReadyAt;
    return {
      ready: Boolean(ready),
      elapsedFromDomMs,
      within1s: Boolean(ready) && elapsedFromDomMs <= 1000,
      viewportLabel,
    };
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

    // Optional offline API responder ONLY when auto-spawned vite preview has no local Worker on :8787
    if (useOfflineApiStub) {
      await cdp.send('Fetch.enable', {
        patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }],
      });
      cdp.on('Fetch.requestPaused', async (ev) => {
        const reqUrl = ev.request?.url || '';
        try {
          if (reqUrl.includes('/api/usage-summary')) {
            const body = JSON.stringify({
              ok: true,
              available: true,
              signSpeakKeyConfigured: false,
              activeSessions: 0,
              maxConcurrentSessions: 2,
              dailyUsedCr: 0,
              dailyLimitCr: 80,
              creditsUsed: 0,
              creditsLimit: 400,
            });
            await cdp.send('Fetch.fulfillRequest', {
              requestId: ev.requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: Buffer.from(body).toString('base64'),
            });
            return;
          }
          if (reqUrl.includes('/api/decks/deck_nonexistent12')) {
            const body = JSON.stringify({
              error: { code: 'not_found', message: 'Shared deck not found.' },
            });
            await cdp.send('Fetch.fulfillRequest', {
              requestId: ev.requestId,
              responseCode: 404,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: Buffer.from(body).toString('base64'),
            });
            return;
          }
          await cdp.send('Fetch.continueRequest', { requestId: ev.requestId });
        } catch {
          // Ignore race if page navigated away
        }
      });
    }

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

      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 });
      await sleep(150);
      await cdp.eval(`(() => {
        if (document.querySelector('#avatar-controls-popover')) {
          document.querySelector('button[aria-controls="avatar-controls-popover"]')?.click();
        }
      })()`);
      await sleep(120);
    } catch (err) {
      record('desktop_1440_alpha_tuner_unclipped', false, err.message);
      await cdp.pressShortcut({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {});
    }

    // =========================================================================
    // 3c. NOAA -> JWST -> DNA TETHER FLUSH TO CARD BORDER <= 4PX (v1.4 #24)
    // =========================================================================
    try {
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

      // Return to NOAA Physics Pin 2 so downstream export & glossary checks run on NOAA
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
    } catch (err) {
      record('desktop_1440_dna_jwst_tether_flush', false, err.message);
    }

    // =========================================================================
    // 4. OFFLINE HTML EXPORT (scriptTagCount === 0, Pin 1 intact, 4 items/lang)
    // =========================================================================
    try {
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
        let allStrictly4 = true;
        let hasBogusDuplicate = false;
        for (const lang of langs) {
          const items = Array.from(doc.querySelectorAll('section[lang="' + lang + '"] ol > li'));
          langCounts[lang] = items.length;
          if (items.length !== 4) allStrictly4 = false;
          if (items.some((li) => /Active Spatial Caption/i.test(li.textContent || ''))) {
            hasBogusDuplicate = true;
          }
        }
        return {
          byteSize: html.length,
          scriptTagCount,
          pin1Heading,
          pin1Intact,
          langCounts,
          allStrictly4,
          hasBogusDuplicate,
        };
      })()`);

      record(
        'desktop_1440_offline_html_export',
        exportReport.scriptTagCount === 0 &&
          exportReport.pin1Intact &&
          exportReport.allStrictly4 &&
          !exportReport.hasBogusDuplicate,
        `scripts=${exportReport.scriptTagCount}, pin1="${exportReport.pin1Heading}", langCounts=${JSON.stringify(exportReport.langCounts)}, bogusDup=${exportReport.hasBogusDuplicate}`,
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
    // 9. ?mode=kiosk (data-kiosk-mode="true", stage >= 72%)
    // =========================================================================
    try {
      await cdp.setViewport(1440, 900, false);
      await cdp.navigateCold(buildUrlWithParam(targetUrl, 'mode', 'kiosk'));
      await cdp.waitFor(
        `document.querySelector('.app-shell')?.getAttribute('data-kiosk-mode') === 'true'`,
        { timeoutMs: 3500, label: 'data-kiosk-mode="true"' },
      );
      await sleep(200);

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

      record(
        'desktop_1440_kiosk_mode',
        kioskMetrics.kioskAttr === 'true' &&
          kioskMetrics.stagePct >= 72 &&
          kioskMetrics.exitBarVisible &&
          kioskMetrics.overflowPx === 0,
        JSON.stringify(kioskMetrics),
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
    await cdp.setViewport(390, 844, true);
    const mob390Nav = await cdp.navigateCold(targetUrl, { waitForLoad: false });
    const mob390Poster = await waitForPosterReadyWithin1s(mob390Nav.domReadyAt, '390x844');
    await mob390Nav.loadPromise;
    await sleep(150);
    const mob390Layout = await measureLayoutAndPins();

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
    await sleep(150);
    const mob360Layout = await measureLayoutAndPins();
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
      await sleep(150);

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
    if (cdp) {
      await cdp.send('Browser.close', {}, 2000).catch(() => {});
      cdp.close();
    }
    await killProcessTree(browserProc, { graceMs: 8000 });
    await killProcessTree(previewProc, { graceMs: 250 });
    const cleaned = await removeDirWithRetries(profileDir, 24);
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
      console.log(`  [${tag}] ${c.name.padEnd(44)} ${c.detail}`);
    }
    if (consoleErrors.length > 0 || pageErrors.length > 0 || httpErrors.length > 0) {
      console.log('\nCaptured Runtime/Network Errors:');
      for (const e of consoleErrors) console.log(`  [console] ${e}`);
      for (const e of pageErrors) console.log(`  [page]    ${e}`);
      for (const e of httpErrors) console.log(`  [http]    ${e}`);
    }
    console.log(
      `\nResult: ${summary.passed ? 'PASS' : 'FAIL'} (${summary.passedChecks}/${summary.totalChecks} checks passed, ${savedShots.length} unique screenshots)`,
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
