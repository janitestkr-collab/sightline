import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CaptionKaraokeRail } from '../../components/CaptionKaraokeRail';
import { ExploreStagePane, type ExploreStagePaneProps } from '../../components/ExploreStagePane';
import { advanceGlossStepRef, loadPinGlossSequences } from '../../components/GlossStepperCard';
import { paintCroppedIdleFrame } from '../../components/stage-layout-helpers';
import { createSightlineLiveAdapter } from '../../engine/live-adapter';
import type { RealtimeSessionResponse } from '../../engine/types';
import type { WhipClient, WhipClientOptions } from '../../engine/whip-client';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import { ExhibitStageOverlay } from '../../exhibits/ExhibitStageOverlay';
import { solveSafeQuadrant } from '../engine-bridge';
import { isSessionConnectingPhase } from '../session-helpers';
import type { AlphaTunerParams, EngineSessionSnapshot } from '../types';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(HERE, '../../..');

const DEFAULT_ALPHA_TUNER: AlphaTunerParams = {
  alphaLow: 0.06,
  alphaHigh: 0.94,
  despillStrength: 0.25,
  preset: 'dark_studio',
};

const IDLE_ENGINE: EngineSessionSnapshot = {
  phase: 'idle',
  sessionOrigin: 'idle',
  queuePosition: null,
  sadState: 'idle',
  sadAvailable: true,
  slgState: 'idle',
  asrMuted: true,
  compositorTier: 'preview',
  segments: [],
  activeKaraokeWordIndex: -1,
  isSpeakingTts: false,
  ttsOrigin: 'idle',
  liveInputSeconds: 0,
  statusMessage: null,
  errorMessage: null,
  allowByokRecovery: false,
};

function makeExploreProps(overrides: Partial<ExploreStagePaneProps> = {}): ExploreStagePaneProps {
  const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
  return {
    exhibit: jwst,
    activePin: jwst.pins[1]!,
    visiblePins: jwst.pins,
    engineState: IDLE_ENGINE,
    avatarSubject: 'v2-subject-1',
    avatarScale: 1,
    slgBacking: 'transparent',
    contrastMode: 'standard',
    dragAnchorEnabled: false,
    addPinMode: false,
    previewPlaybackRate: 1,
    previewMirrored: false,
    previewLoop: true,
    onSelectPin: () => {},
    onMovePin: () => {},
    onCreatePinAt: () => {},
    onCancelAddPin: () => {},
    onSetManualAnchor: () => {},
    onToggleDragAnchor: () => {},
    onCycleAvatarScale: () => {},
    onCycleAvatarSubject: () => {},
    onToggleSlgBacking: () => {},
    onChangePlaybackRate: () => {},
    onToggleMirror: () => {},
    onStopSigning: () => {},
    onStartLiveSession: () => {},
    onOpenPinDrawer: () => {},
    onOpenStudyDialog: () => {},
    onDropArtifactFile: () => {},
    ...overrides,
  };
}

function createFakeWebGl2() {
  return {
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    CLAMP_TO_EDGE: 33071,
    LINEAR: 9729,
    UNPACK_FLIP_Y_WEBGL: 37440,
    COLOR_BUFFER_BIT: 16384,
    RGBA: 6408,
    UNSIGNED_BYTE: 5121,
    TRIANGLE_STRIP: 5,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(),
    createVertexArray: vi.fn(() => ({})),
    bindVertexArray: vi.fn(),
    deleteVertexArray: vi.fn(),
    createBuffer: vi.fn(() => ({})),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    deleteBuffer: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    createTexture: vi.fn(() => ({})),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    pixelStorei: vi.fn(),
    deleteTexture: vi.fn(),
    getUniformLocation: vi.fn((_prog: unknown, name: string) => name),
    viewport: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    useProgram: vi.fn(),
    activeTexture: vi.fn(),
    texImage2D: vi.fn(),
    uniform1i: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    drawArrays: vi.fn(),
  };
}

function createMintedSession(): RealtimeSessionResponse {
  return {
    clientSecret: 's8k_cs_live_secret_v17',
    expiresAt: 1796161130,
    iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    maxDurationSec: 120,
    idleTimeoutSec: 60,
    sessionLeaseId: 'lease_v17_polish',
    lockedConfig: {
      modalities: ['slg'],
      slg: {
        model: 'slg.3.md',
        avatar: 'v2-subject-1',
        quality: 'fast',
        fps: 20,
        discourse_management: true,
        background: 'transparent',
      },
    },
    budget: { ipCreditsUsed: 0.2, ipCreditsCap: 10, mode: 'demo' },
    betaMode: { continuous: true, sad: true },
  };
}

describe('Sightline v1.7 Pre-Submission Live-E2E & VQA Surgical Fixes', () => {
  it('Fix 1 (E2E-V17-01): closes SessionConnectingModal immediately on phase === admitted so workspace is never inert during live signing', () => {
    expect(isSessionConnectingPhase('minting')).toBe(true);
    expect(isSessionConnectingPhase('connecting')).toBe(true);
    expect(isSessionConnectingPhase('waiting')).toBe(true);

    expect(isSessionConnectingPhase('admitted')).toBe(false);
    expect(isSessionConnectingPhase('active')).toBe(false);
    expect(isSessionConnectingPhase('idle')).toBe(false);
    expect(isSessionConnectingPhase('closing')).toBe(false);
    expect(isSessionConnectingPhase('ended')).toBe(false);
    expect(isSessionConnectingPhase('error')).toBe(false);

    const sessionSliceSrc = fs.readFileSync(path.join(WEB_ROOT, 'src/state/session-slice.ts'), 'utf8');
    expect(sessionSliceSrc).toContain('isSessionConnectingPhase(engineState.phase)');
    expect(sessionSliceSrc).not.toMatch(/const\s+sessionConnecting\s*=[\s\S]{0,160}admitted/);
  });

  it('Fix 2 (E2E-V17-01b): renders first live WebGL2 frame synchronously on loadeddata so canvas transitions 480x360 -> 628x512 immediately', async () => {
    const fakeGl = createFakeWebGl2();
    const fakeCanvas = {
      width: 480,
      height: 360,
      getContext: vi.fn((kind: string) => (kind === 'webgl2' ? fakeGl : null)),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const videoListeners = new Map<string, Set<() => void>>();
    const vfcSpy = vi.fn(() => 1);
    const fakeVideo = {
      srcObject: null as MediaStream | null,
      readyState: 1,
      videoWidth: 0,
      videoHeight: 0,
      play: vi.fn(async () => {}),
      requestVideoFrameCallback: vfcSpy,
      cancelVideoFrameCallback: vi.fn(),
      addEventListener: vi.fn((type: string, cb: () => void) => {
        const set = videoListeners.get(type) ?? new Set();
        set.add(cb);
        videoListeners.set(type, set);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        videoListeners.get(type)?.delete(cb);
      }),
    };

    let whipOpts: WhipClientOptions | null = null;
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/usage-summary')) {
        return new Response(
          JSON.stringify({
            signSpeakKeyConfigured: true,
            demoWindow: { dailyCapCr: 64, dailyUsedCr: 0, ipCapCr: 10, ipUsedCr: 0, activeSessions: 0, maxSessions: 2 },
            accountRolling30d: { inputSecondsUsed: 0, inputSecondsCap: 36000, creditsUsed: 0, creditsBudget: 400 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/realtime/session')) {
        return new Response(JSON.stringify(createMintedSession()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    });

    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'https://api.sightline.test',
      fetchFn: fetchFn as unknown as typeof fetch,
      createWhipClient: (opts) => {
        whipOpts = opts;
        return {
          connect: vi.fn(async () => ({
            callId: 'call_v17_sync',
            callUrl: 'https://api.sign-speak.com/v1/realtime/calls/call_v17_sync',
            sessionLeaseId: 'lease_v17_polish',
            serverKillAt: Date.now() + 125_000,
            dataChannel: { label: 'sign-speak-events', readyState: 'open', send: vi.fn(), close: vi.fn() },
          })),
          hangup: vi.fn(async () => {}),
          updateUsageTelemetry: vi.fn(),
          replaceOutgoingVideoTrack: vi.fn(async () => true),
          replaceOutgoingAudioTrack: vi.fn(async () => true),
          sendEvent: vi.fn(),
        } as unknown as WhipClient;
      },
    });

    adapter.attachAvatarElements(
      fakeVideo as unknown as HTMLVideoElement,
      fakeCanvas,
      '#11151e',
    );
    await adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA',
        videoSource: 'sample',
        modalities: ['slg'],
      },
      { onState: vi.fn() },
    );

    const fakeTrack = { kind: 'video', id: 'remote_slg_v' } as unknown as MediaStreamTrack;
    const fakeStream = { id: 'remote_slg_stream' } as unknown as MediaStream;
    whipOpts!.onTrack?.(fakeTrack, [fakeStream]);

    // Canvas is still at pre-live dimensions before loadeddata fires
    expect(fakeCanvas.width).toBe(480);
    expect(fakeCanvas.height).toBe(360);

    // First decoded 628x1024 Sign-Speak slg.3 frame arrives -> loadeddata fires
    fakeVideo.readyState = 4;
    fakeVideo.videoWidth = 628;
    fakeVideo.videoHeight = 1024;
    const drawCallsBefore = fakeGl.drawArrays.mock.calls.length;
    for (const cb of [...(videoListeners.get('loadeddata') ?? [])]) cb();

    // Synchronously resized & rendered BEFORE any async requestVideoFrameCallback fires!
    expect(fakeCanvas.width).toBe(628);
    expect(fakeCanvas.height).toBe(512);
    expect(fakeGl.viewport).toHaveBeenLastCalledWith(0, 0, 628, 512);
    expect(fakeGl.drawArrays.mock.calls.length).toBeGreaterThan(drawCallsBefore);
    expect(vfcSpy).toHaveBeenCalledTimes(1);

    // Pre-ready re-attach branch (readyState === 4, 628x1024 already decoded) also renders synchronously
    const preReadyGl = createFakeWebGl2();
    const preReadyCanvas = {
      width: 480,
      height: 360,
      getContext: vi.fn((kind: string) => (kind === 'webgl2' ? preReadyGl : null)),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    adapter.attachAvatarElements(
      fakeVideo as unknown as HTMLVideoElement,
      preReadyCanvas,
      '#11151e',
    );
    expect(preReadyCanvas.width).toBe(628);
    expect(preReadyCanvas.height).toBe(512);
    expect(preReadyGl.drawArrays).toHaveBeenCalled();

    await adapter.stopRealtimeSession();
    adapter.attachAvatarElements(null, null, '#11151e');
  });

  it('Fix 3 (VQA-03): positions NOAA Pin 3 (Ground Current Radius) callout cleanly above Pin 3 with zero overlap over desktop bottom-left floating toolbar', () => {
    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning')!;
    const pin3 = noaa.pins.find((p) => p.id === 'noaa-ground')!;
    expect(pin3).toBeDefined();

    const desktopSvg = renderToStaticMarkup(
      createElement(ExhibitStageOverlay, {
        exhibit: noaa,
        activePin: pin3,
        quadrant: solveSafeQuadrant({ pinX: pin3.x, pinY: pin3.y, avatarScale: 1 }),
        addPinMode: false,
        compactMobile: false,
        onSelectPin: () => {},
        onMovePin: () => {},
        onCreatePinAt: () => {},
      }),
    );

    const rectMatch = desktopSvg.match(
      /<rect class="exhibit-pin-label-bg" x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/,
    );
    expect(rectMatch).toBeTruthy();
    const pillX = Number(rectMatch![1]);
    const pillY = Number(rectMatch![2]);
    const pillH = Number(rectMatch![4]);

    // Must avoid desktop bottom-left floating toolbar safe zone (x < 560 && y + pillH > 710)
    expect(pillX < 560 && pillY + pillH > 710).toBe(false);
    // Positioned cleanly ABOVE Pin 3 (pinPy = Math.round(0.77 * 900) = 693)
    expect(pillY + pillH).toBeLessThan(Math.round(pin3.y * 900));
  });

  it('Fix 4 (E2E-V17-02 / P2-1): omits .mobile-gloss-cue-prefix across docked <=640px mobile viewports including 390x844 JWST Pin 2', async () => {
    await loadPinGlossSequences();
    const jwst = BUILTIN_EXHIBITS.find((e) => e.id === 'jwst-optics')!;
    const jwstPin2 = jwst.pins[1]!;

    const origWindow = globalThis.window;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 390,
      innerHeight: 844,
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    };
    try {
      const mobile390Html = renderToStaticMarkup(
        createElement(ExploreStagePane, makeExploreProps({ exhibit: jwst, activePin: jwstPin2 })),
      );
      expect(mobile390Html).toContain('data-testid="mobile-gloss-cue"');
      expect(mobile390Html).toContain('3 CARBON STRUTS HOLD FRONT');
      expect(mobile390Html).not.toContain('Tripod Struts:');
      expect(mobile390Html).not.toContain('mobile-gloss-cue-prefix');
    } finally {
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }

    const appCss = fs.readFileSync(path.join(WEB_ROOT, 'src/styles/app.css'), 'utf8');
    expect(appCss).toMatch(
      /@media\s*\(max-width:\s*640px\)[\s\S]*?\.mobile-gloss-cue-prefix\s*\{\s*display:\s*none;\s*\}/,
    );
  });

  it('Fix 5a (P2-3): paintCroppedIdleFrame requires nonZeroAlphaPx > 500 before returning true so blank warm-reload frames never unmount static portrait poster', () => {
    const createMockPaintCanvas = (fillPixel: (x: number, y: number, w: number, h: number) => [number, number, number, number]) => {
      let width = 0;
      let height = 0;
      const clearRect = vi.fn();
      const putImageData = vi.fn();
      const drawImage = vi.fn();
      const ctx = {
        clearRect,
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        scale: vi.fn(),
        drawImage,
        getImageData: vi.fn((_sx: number, _sy: number, sw: number, sh: number) => {
          const data = new Uint8ClampedArray(sw * sh * 4);
          for (let y = 0; y < sh; y++) {
            for (let x = 0; x < sw; x++) {
              const [r, g, b, a] = fillPixel(x, y, sw, sh);
              const idx = (y * sw + x) * 4;
              data[idx] = r;
              data[idx + 1] = g;
              data[idx + 2] = b;
              data[idx + 3] = a;
            }
          }
          return { width: sw, height: sh, data };
        }),
        putImageData,
      };
      const canvas = {
        get width() { return width; },
        set width(v: number) { width = v; },
        get height() { return height; },
        set height(v: number) { height = v; },
        getContext: vi.fn(() => ctx),
      } as unknown as HTMLCanvasElement;
      return { canvas, clearRect, putImageData };
    };

    const fakeVid = { readyState: 4, videoWidth: 1280, videoHeight: 720 } as unknown as HTMLVideoElement;

    // 1. Blank all-black warm-reload H.264 NOAA frame -> returns false (keeps static poster mounted!)
    const blackNoaa = createMockPaintCanvas(() => [0, 0, 0, 255]);
    expect(
      paintCroppedIdleFrame({
        canvas: blackNoaa.canvas,
        vid: fakeVid,
        dockedBelowStage: true,
        isNoaaSampleClip: true,
        previewMirrored: false,
        alphaTuner: DEFAULT_ALPHA_TUNER,
        applyCurtainKey: true,
      }),
    ).toBe(false);
    expect(blackNoaa.putImageData).not.toHaveBeenCalled();

    // 2. Exactly 500 warm skin pixels (below > 500 threshold) -> still returns false
    const sparseNoaa = createMockPaintCanvas((x, y) =>
      x >= 100 && x < 125 && y >= 100 && y < 120 ? [156, 108, 86, 255] : [0, 0, 0, 255],
    );
    expect(
      paintCroppedIdleFrame({
        canvas: sparseNoaa.canvas,
        vid: fakeVid,
        dockedBelowStage: true,
        isNoaaSampleClip: true,
        previewMirrored: false,
        alphaTuner: DEFAULT_ALPHA_TUNER,
        applyCurtainKey: true,
      }),
    ).toBe(false);
    expect(sparseNoaa.putImageData).not.toHaveBeenCalled();

    // 3. Valid NOAA signer frame (> 500 warm skin pixels inside signer column) -> returns true & paints
    const validNoaa = createMockPaintCanvas((x, y) =>
      x >= 90 && x < 150 && y >= 100 && y < 140 ? [156, 108, 86, 255] : [18, 19, 34, 255],
    );
    expect(
      paintCroppedIdleFrame({
        canvas: validNoaa.canvas,
        vid: fakeVid,
        dockedBelowStage: true,
        isNoaaSampleClip: true,
        previewMirrored: false,
        alphaTuner: DEFAULT_ALPHA_TUNER,
        applyCurtainKey: true,
      }),
    ).toBe(true);
    expect(validNoaa.putImageData).toHaveBeenCalledTimes(1);

    // 4. Center-crop all-black warm-reload frame -> returns false; visible frame -> returns true
    const blackCenter = createMockPaintCanvas(() => [0, 0, 0, 255]);
    expect(
      paintCroppedIdleFrame({
        canvas: blackCenter.canvas,
        vid: fakeVid,
        dockedBelowStage: false,
        isNoaaSampleClip: false,
        previewMirrored: false,
        alphaTuner: DEFAULT_ALPHA_TUNER,
        applyCurtainKey: true,
      }),
    ).toBe(false);

    const validCenter = createMockPaintCanvas((x, y) =>
      x >= 160 && x < 220 && y >= 120 && y < 160 ? [170, 145, 130, 255] : [0, 0, 0, 0],
    );
    expect(
      paintCroppedIdleFrame({
        canvas: validCenter.canvas,
        vid: fakeVid,
        dockedBelowStage: false,
        isNoaaSampleClip: false,
        previewMirrored: false,
        alphaTuner: DEFAULT_ALPHA_TUNER,
        applyCurtainKey: true,
      }),
    ).toBe(true);
  });

  it('Fix 5b (P2-4): GlossStepperCard syncs auto-step interval via stepIdxRef so manual dot clicks advance sequentially', () => {
    const stepIdxRef = { current: 0 };

    // Auto tick 1: 0 -> 1
    expect(advanceGlossStepRef(stepIdxRef, 3)).toBe(1);
    expect(stepIdxRef.current).toBe(1);

    // User manually clicks dot 3 (index 2)
    stepIdxRef.current = 2;

    // Next auto tick MUST advance sequentially from 2 -> 0 (not stale 1 -> 2)
    expect(advanceGlossStepRef(stepIdxRef, 3)).toBe(0);
    expect(advanceGlossStepRef(stepIdxRef, 3)).toBe(1);

    const glossSrc = fs.readFileSync(path.join(WEB_ROOT, 'src/components/GlossStepperCard.tsx'), 'utf8');
    expect(glossSrc).toContain('stepIdxRef');
    expect(glossSrc).toContain('advanceGlossStepRef(stepIdxRef, stepCount)');
    expect(glossSrc).not.toContain('let cursor = currentStepIdx');
  });

  it('Fix 6 (VQA-02): marks translated captions cleanly and keeps compact line-height/clamp so 1440x900 footer stays visible', () => {
    const noaa = BUILTIN_EXHIBITS[0]!;
    const esHtml = renderToStaticMarkup(
      createElement(CaptionKaraokeRail, {
        segments: [
          {
            id: 'seg_pin_noaa-leader',
            text: noaa.pins[1]!.signingScript,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
        translatedCaption: 'La carga negativa desciende hacia el suelo en ramificaciones rápidas.',
        translationOrigin: 'live_api',
        targetLanguage: 'es',
        engineState: IDLE_ENGINE,
        apiAvailable: true,
        exhibit: noaa,
        onSubmitFeedback: async () => false,
        onOpenByok: () => {},
      }),
    );
    expect(esHtml).toContain('data-has-translation="true"');

    const enHtml = renderToStaticMarkup(
      createElement(CaptionKaraokeRail, {
        segments: [
          {
            id: 'seg_pin_noaa-leader',
            text: noaa.pins[1]!.signingScript,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
        translatedCaption: '',
        translationOrigin: 'idle',
        targetLanguage: 'en',
        engineState: IDLE_ENGINE,
        apiAvailable: true,
        exhibit: noaa,
        onSubmitFeedback: async () => false,
        onOpenByok: () => {},
      }),
    );
    expect(enHtml).toContain('data-has-translation="false"');

    const appCss = fs.readFileSync(path.join(WEB_ROOT, 'src/styles/app.css'), 'utf8');
    expect(appCss).toMatch(/\.caption-translated-line\s*\{[^}]*line-height:\s*1\.24[^}]*-webkit-line-clamp:\s*2/);
    expect(appCss).toMatch(/\[data-has-translation="true"\][^{]*\.stage-viewport/);
    expect(appCss).toMatch(/\.caption-rail\[data-has-translation="true"\]\s+\.caption-rail-inner/);
  });
});
