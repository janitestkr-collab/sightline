import { describe, expect, it, vi } from 'vitest';
import { createSightlineLiveAdapter } from '../../engine/live-adapter';
import { BUILTIN_EXHIBITS } from '../../exhibits';
import {
  BYOK_KEY_REGEX,
  buildStandaloneHtmlBundle,
  buildWebVtt,
  computeWordDiff,
  evaluateSafetyGuardrail,
  extractDomainGlossary,
  formatGlossaryHint,
  getSightlineEngine,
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
});
