import { describe, expect, it, vi } from 'vitest';
import { createSightlineLiveAdapter } from '../../engine/live-adapter';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import {
  BYOK_KEY_REGEX,
  buildStandaloneHtmlBundle,
  buildStandaloneHtmlBundleAsync,
  buildWebVtt,
  clearInlineExhibitImageCache,
  computeWordDiff,
  evaluateSafetyGuardrail,
  extractDomainGlossary,
  formatGlossaryHint,
  getSightlineEngine,
  loadCustomPdfPage,
  registerSightlineEngine,
  solveSafeQuadrant,
} from '../engine-bridge';

describe('Sightline integrated bridge (@sightline/shared + W3-B engine + UI state)', () => {
  it('delegates glossary extraction and hint formatting to @sightline/shared', () => {
    const terms = extractDomainGlossary(
      ['NOAA National Weather Service 30-30 Rule for Stepped Leader and C-SPAN Title II'],
      ['DeafSpace'],
    );
    expect(terms).toContain('DeafSpace');
    expect(terms).toContain('NOAA');
    expect(terms).toContain('30-30');
    expect(terms).toContain('C-SPAN');

    const hint = formatGlossaryHint(terms, 450);
    expect(hint.length).toBeLessThanOrEqual(450);
    expect(hint).toContain('NOAA');
  });

  it('delegates EULA §5.1 / Terms §3.5 safety guardrail cleanly to @sightline/shared without false positives', () => {
    const noaaExhibit = BUILTIN_EXHIBITS[0]!;
    const safeCheck = evaluateSafetyGuardrail([
      noaaExhibit.title,
      noaaExhibit.subtitle,
      ...noaaExhibit.glossary,
      ...noaaExhibit.pins.map((p) => `${p.title} ${p.summary}`),
    ]);
    expect(safeCheck.blocked).toBe(false);

    const blockedCheck = evaluateSafetyGuardrail([
      'Use this patient CBC blood panel to render a clinical diagnosis of leukemia and prescribe dosage.',
    ]);
    expect(blockedCheck.blocked).toBe(true);
    expect(blockedCheck.category).toBe('health_diagnostics');
    expect(blockedCheck.policyClause).toContain('§3.5');
  });

  it('delegates word-diff to @sightline/shared and safe-quadrant + bundle exports to W3-B engine', () => {
    const diff = computeWordDiff('NEGATIVE CHARGE STEP DOWN', 'Negative charge steps downward');
    expect(diff.some((t) => t.op === 'remove')).toBe(true);
    expect(diff.some((t) => t.op === 'add')).toBe(true);

    const desktopQuad = solveSafeQuadrant({
      pinX: 0.31,
      pinY: 0.42,
      avatarScale: 1,
      stageWidthPx: 1440,
      stageHeightPx: 640,
    });
    expect(desktopQuad.side).toBe('right');
    expect(desktopQuad.dockedBelowStage).toBe(false);

    const mobileQuad = solveSafeQuadrant({
      pinX: 0.31,
      pinY: 0.42,
      avatarScale: 1,
      compactMobile: true,
      stageWidthPx: 390,
      stageHeightPx: 300,
    });
    expect(mobileQuad.side).toBe('bottom');
    expect(mobileQuad.dockedBelowStage).toBe(true);

    const exhibit = BUILTIN_EXHIBITS[0]!;
    const vtt = buildWebVtt(exhibit.sampleSegments ?? [], exhibit.pins);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('-->');

    const html = buildStandaloneHtmlBundle({
      exhibit,
      segments: exhibit.sampleSegments ?? [],
      translatedCaptions: { es: 'Prueba en español' },
      activeLanguage: 'en',
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Skip to main content');
    expect(html).toContain('NOAA');
    expect(html).toContain('lang="es"');
  });

  it('registers real W3-B live adapter and honestly distinguishes local offline preview vs live API calls', async () => {
    expect(BYOK_KEY_REGEX.test('s8k_sk_valid_key_123456')).toBe(true);
    expect(BYOK_KEY_REGEX.test('invalid_key')).toBe(false);

    const offlineFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'http://127.0.0.1:8787',
      fetchFn: offlineFetch as unknown as typeof fetch,
    });
    registerSightlineEngine(adapter);
    expect(getSightlineEngine()).toBe(adapter);

    const patches: Array<Record<string, unknown>> = [];
    await adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA, NWS',
        videoSource: 'sample',
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        modalities: ['slr', 'slg', 'asr'],
      },
      {
        onState: (patch) => patches.push(patch as Record<string, unknown>),
      },
    );

    const activePatch = patches.find((p) => p.phase === 'active');
    expect(activePatch).toBeDefined();
    expect(activePatch?.sessionOrigin).toBe('local_preview');

    const fb = await adapter.sendFeedback({
      segmentId: 'seg_noaa_01',
      source: 'slr_realtime',
      rating: 'good',
    });
    expect(fb).toEqual({ ok: false, origin: 'offline_local' });

    const tr = await adapter.translateText({
      text: 'Negative charge',
      targetLanguage: 'es',
    });
    expect(tr.origin).toBe('offline_fallback');

    const gaze = await adapter.refineWithGaze({
      hint: 'NOAA',
      fallbackDraft: 'STEP DOWN GROUND',
      fallbackRefined: 'Steps downward toward the ground.',
    });
    expect(gaze.origin).toBe('local_preview');
    expect(gaze.text).toBe('Steps downward toward the ground.');

    await adapter.stopRealtimeSession();
  });

  it('wires live API responses honestly when Worker returns real 200/201/202 responses', async () => {
    const liveFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/text-translate')) {
        return new Response(
          JSON.stringify({ text: 'Carga negativa', sourceLanguage: 'en', targetLanguage: 'es' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/feedback')) {
        return new Response(
          JSON.stringify({ accepted: true, segmentId: 'seg_live_1' }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/usage-summary')) {
        return new Response(
          JSON.stringify({
            demoWindow: {
              dailyCapCr: 64,
              dailyUsedCr: 2.5,
              ipCapCr: 10,
              ipUsedCr: 0.5,
              activeSessions: 1,
              maxSessions: 2,
            },
            accountRolling30d: {
              inputSecondsUsed: 420,
              inputSecondsCap: 36000,
              creditsUsed: 12.4,
              creditsBudget: 400,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'https://api.sightline.example',
      fetchFn: liveFetch as unknown as typeof fetch,
    });

    const tr = await adapter.translateText({ text: 'Negative charge', targetLanguage: 'es' });
    expect(tr).toEqual({ text: 'Carga negativa', origin: 'live_api' });

    const fb = await adapter.sendFeedback({
      segmentId: 'seg_live_1',
      source: 'slr_realtime',
      rating: 'good',
    });
    expect(fb).toEqual({ ok: true, origin: 'live_api' });

    const usage = await adapter.fetchUsageSummary();
    expect(usage.available).toBe(true);
    expect(usage.demoWindow.dailyUsedCr).toBe(2.5);
  });

  it('uses authentic fluent IRIS 5 sampleDraftText (including NOAA live quote) and feedbackEligible: false on static sampleSegments', () => {
    expect(BUILTIN_EXHIBITS).toHaveLength(5);
    for (const exhibit of BUILTIN_EXHIBITS) {
      expect(exhibit.sampleDraftText).toBeDefined();
      // Must never use caveman ALL-CAPS gloss strings
      expect(exhibit.sampleDraftText).not.toBe(exhibit.sampleDraftText?.toUpperCase());
      for (const seg of exhibit.sampleSegments ?? []) {
        expect(seg.feedbackEligible).toBe(false);
      }
    }

    const noaa = BUILTIN_EXHIBITS.find((e) => e.id === 'noaa-lightning');
    expect(noaa?.sampleDraftText).toContain('Can you see lightning from 10 miles away?');
    expect(noaa?.sampleRefinedText).toContain('Can you see lightning from 10 miles away?');
  });

  it('fetches and base64-inlines /exhibits/*.webp (with .jpg fallback) plates into standalone HTML bundles and caches for sync export', async () => {
    clearInlineExhibitImageCache();
    const exhibit = BUILTIN_EXHIBITS[0]!;
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/exhibits/noaa-lightning.webp') {
        return new Response('not found', { status: 404 });
      }
      expect(url).toBe('/exhibits/noaa-lightning.jpg');
      return new Response(jpegBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });

    const htmlAsync = await buildStandaloneHtmlBundleAsync(
      {
        exhibit,
        segments: exhibit.sampleSegments ?? [],
        translatedCaptions: { es: 'Prueba en español' },
        activeLanguage: 'es',
      },
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(htmlAsync).toContain('<img src="data:image/jpeg;base64,/9j/4AAQSkY="');
    expect(htmlAsync).toContain('lang="es"');
    // Multi-pin offline translations also embedded for Spanish edition without bogus duplicate 5th item
    expect(htmlAsync).toContain('Charge Separation');
    expect(htmlAsync).not.toContain('Active Spatial Caption');

    // Subsequent sync buildStandaloneHtmlBundle hits the populated base64 cache too!
    const htmlSync = buildStandaloneHtmlBundle({
      exhibit,
      segments: exhibit.sampleSegments ?? [],
      translatedCaptions: {},
      activeLanguage: 'en',
    });
    expect(htmlSync).toContain('<img src="data:image/jpeg;base64,/9j/4AAQSkY="');
  });

  it('loads multi-page PDF via loadCustomPdfPage returning pageCount and non-detached pdfBuffer across page switches', async () => {
    const fakePdfJs = {
      getDocument: vi.fn(() => ({
        promise: Promise.resolve({
          numPages: 4,
          getPage: vi.fn(async (pageNum: number) => ({
            getViewport: ({ scale }: { scale: number }) => ({
              width: Math.round(1200 * scale),
              height: Math.round(900 * scale),
            }),
            render: vi.fn(() => ({ promise: Promise.resolve() })),
            getTextContent: async () => ({
              items: [{ str: `Page ${pageNum} NOAA Lightning Diagram` }],
            }),
          })),
          destroy: vi.fn(async () => {}),
        }),
      })),
    };
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({})),
      toDataURL: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo='),
    };

    const sourceBuf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer;
    const page1 = await loadCustomPdfPage(sourceBuf, 1, {
      filename: 'lightning-slides.pdf',
      pdfJs: fakePdfJs,
      createCanvas: () => fakeCanvas,
    });
    expect(page1.pageCount).toBe(4);
    expect(page1.currentPage).toBe(1);
    expect(page1.pdfBuffer.byteLength).toBe(8);
    expect(page1.extractedText).toContain('Page 1');

    // Re-use returned pdfBuffer to rasterize page 3 cleanly
    const page3 = await loadCustomPdfPage(page1.pdfBuffer, 3, {
      filename: 'lightning-slides.pdf',
      pdfJs: fakePdfJs,
      createCanvas: () => fakeCanvas,
    });
    expect(page3.pageCount).toBe(4);
    expect(page3.currentPage).toBe(3);
    expect(page3.extractedText).toContain('Page 3');
  });
});
