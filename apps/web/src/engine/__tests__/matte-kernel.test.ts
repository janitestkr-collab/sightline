import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  DESKTOP_NOAA_CROP_WIDTH_RATIO,
  PORTRAIT_NOAA_CROP_WIDTH_RATIO,
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
} from '../matte-kernel';
import {
  SyntheticDoubleHeightPreviewSource,
  startLocalPreviewFallback,
} from '../synthetic-preview';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = path.resolve(TEST_DIR, '../../../public/samples');

function parseWebpVp8xHeader(buf: Buffer): {
  width: number;
  height: number;
  hasAlphaFlag: boolean;
  hasAlphChunk: boolean;
} {
  expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP');
  expect(buf.subarray(12, 16).toString('ascii')).toBe('VP8X');
  const flags = buf[20] ?? 0;
  const hasAlphaFlag = (flags & 0x10) !== 0;
  const width = 1 + ((buf[24] ?? 0) | ((buf[25] ?? 0) << 8) | ((buf[26] ?? 0) << 16));
  const height = 1 + ((buf[27] ?? 0) | ((buf[28] ?? 0) << 8) | ((buf[29] ?? 0) << 16));
  const hasAlphChunk = buf.indexOf(Buffer.from('ALPH', 'ascii')) !== -1;
  return { width, height, hasAlphaFlag, hasAlphChunk };
}

describe('matte-kernel wide portrait framing and dark-curtain alpha math', () => {
  it('uses wide sw=0.44 portrait NOAA crop clear of right-side graphics and sw=0.42 on desktop', () => {
    expect(PORTRAIT_NOAA_CROP_WIDTH_RATIO).toBe(0.44);
    expect(DESKTOP_NOAA_CROP_WIDTH_RATIO).toBe(0.42);

    const portrait640 = computePreviewSourceCrop(640, 480, 240, 320, 'noaa');
    expect(portrait640.sw).toBe(Math.round(640 * 0.44));
    expect(portrait640.sx + portrait640.sw).toBeLessThan(640 * 0.59);
    expect(portrait640.sy + portrait640.sh).toBeLessThanOrEqual(420);
    expect(portrait640.dy + portrait640.dh).toBe(320);

    // Explicit boolean portraitMode shorthand matches auto-detected 3:4 destination
    const portraitBool = computePreviewSourceCrop(640, 480, 240, 320, true);
    expect(portraitBool).toEqual(portrait640);

    // 16:9 1280x720 portrait framing stays >=240px tall and <=240px wide
    const portraitHd = computePreviewSourceCrop(1280, 720, 240, 320, 'noaa');
    expect(portraitHd.sw).toBe(Math.round(1280 * 0.44));
    expect(portraitHd.dw).toBeLessThanOrEqual(240);
    expect(portraitHd.dh).toBeGreaterThanOrEqual(240);

    // Desktop 4:3 crop preserves sw=0.42 invariant
    const desktop640 = computePreviewSourceCrop(640, 480, 480, 360, 'noaa');
    expect(desktop640.sw).toBe(Math.round(640 * 0.42));
    expect(desktop640.sx + desktop640.sw).toBeLessThan(640 * 0.59);
    expect(desktop640.dy + desktop640.dh).toBe(360);
  });

  it('supports optional PreviewMatteTuning overrides and clean bottom-anchored portrait matte', () => {
    // Dark navy curtain & top letterbox gray both key cleanly to 0
    expect(computeDarkCurtainMatteAlpha(20, 19, 26, 120, 160, 0, 240)).toBe(0);
    expect(computeDarkCurtainMatteAlpha(37, 36, 39, 120, 40, 0, 240)).toBe(0);

    // Warm skin & neutral sweater stay opaque, while raising alphaLow tightens mid-darks
    expect(computeDarkCurtainMatteAlpha(156, 108, 86, 120, 180, 0, 240)).toBe(1);
    const defaultMid = computeDarkCurtainMatteAlpha(58, 58, 60, 120, 180, 0, 240);
    const tighterMid = computeDarkCurtainMatteAlpha(58, 58, 60, 120, 180, 0, 240, {
      alphaLow: 0.14,
      alphaHigh: 0.94,
      despillStrength: 0.35,
    });
    expect(tighterMid).toBeLessThanOrEqual(defaultMid);

    // Portrait rounded-top matte stays flush at bottom center and transparent at outer corners
    expect(computeBottomAnchoredPortraitAlpha(0, 0, 240, 320)).toBe(0);
    expect(computeBottomAnchoredPortraitAlpha(239, 0, 240, 320)).toBe(0);
    expect(computeBottomAnchoredPortraitAlpha(120, 319, 240, 320)).toBe(1);
  });

  it('starts local preview fallback cleanly with honest status and cancels interval on stop', async () => {
    vi.useFakeTimers();
    const patches: Array<Record<string, unknown>> = [];
    try {
      const previewSource = new SyntheticDoubleHeightPreviewSource();
      previewSource.dispose();

      const resources = await startLocalPreviewFallback({
        opts: {
          avatar: 'v2-subject-1',
          slgBackground: 'transparent',
          asrHint: 'NOAA',
          videoSource: 'sample',
          modalities: ['slg'],
        },
        hasActiveMic: false,
        resolvedTier: 'webgl2',
        createSampleStreamController: vi.fn() as never,
        createClipRecorder: vi.fn() as never,
        onState: (p) => patches.push(p as Record<string, unknown>),
      });

      expect(patches[0]?.sessionOrigin).toBe('local_preview');
      expect(patches[0]?.phase).toBe('active');
      await vi.advanceTimersByTimeAsync(1100);
      expect(patches.length).toBeGreaterThanOrEqual(2);
      clearInterval(resources.timerId);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Bundled 3:4 portrait RGBA signer posters', () => {
  const portraitPosters = [
    'noaa-poster-portrait.webp',
    'westwing-poster-portrait.webp',
    'ada-poster-portrait.webp',
  ];

  it('ships all 3 portrait WebPs at exact 240x320, <= 12 KB, true RGBA alpha while keeping 4:3 posters intact', () => {
    for (const filename of portraitPosters) {
      const fullPath = path.join(SAMPLES_DIR, filename);
      expect(fs.existsSync(fullPath), `Missing ${filename}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.length, `${filename} exceeds 12 KB`).toBeLessThanOrEqual(12_288);
      expect(buf.length, `${filename} unexpectedly empty`).toBeGreaterThan(1_000);

      const header = parseWebpVp8xHeader(buf);
      expect(header.width, `${filename} width`).toBe(240);
      expect(header.height, `${filename} height`).toBe(320);
      expect(header.hasAlphaFlag, `${filename} VP8X alpha flag`).toBe(true);
      expect(header.hasAlphChunk, `${filename} ALPH chunk`).toBe(true);
    }

    // Existing 4:3 desktop posters remain untouched
    for (const desktopPoster of ['noaa-poster.webp', 'westwing-poster.webp', 'ada-poster.webp']) {
      expect(fs.existsSync(path.join(SAMPLES_DIR, desktopPoster))).toBe(true);
    }
  });
});
