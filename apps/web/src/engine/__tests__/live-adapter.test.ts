import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SyntheticDoubleHeightPreviewSource,
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
  createSightlineLiveAdapter,
  deriveClipFilename,
  normalizeStageBg,
} from '../live-adapter';
import type { SampleStreamController, SampleStreamControllerOptions } from '../sample-stream';
import type { RealtimeClientEventPayload, RealtimeSessionResponse } from '../types';
import type { WhipClient, WhipClientOptions } from '../whip-client';
import {
  computeRealtimeModalities,
  enableHearingMicWithUpgrade,
  mergeEngineStatePatch,
  needsAsrSessionUpgrade,
} from '../../state/workspace-store';
import type { EngineSessionSnapshot } from '../../state/types';

function createMintedResponse(overrides: Partial<RealtimeSessionResponse> = {}): RealtimeSessionResponse {
  return {
    clientSecret: 's8k_cs_live_secret_123456',
    expiresAt: 1796161130,
    iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    maxDurationSec: 120,
    idleTimeoutSec: 60,
    sessionLeaseId: 'lease_live_99',
    lockedConfig: {
      modalities: ['slr', 'slg', 'asr'],
      slr: {
        model: 'iris.5.glance',
        fps: 30,
        continuous: true,
        eagerness: 'balanced',
        interim: { model: 'iris.5.glimpse', rate_hz: 3 },
        sign_activity_detection: { enabled: true, autotrigger: true },
      },
      slg: {
        model: 'slg.3.md',
        avatar: 'v2-subject-1',
        quality: 'fast',
        fps: 20,
        discourse_management: true,
        background: 'transparent',
      },
      asr: {
        model: 'asr.1',
        hint: 'NOAA, NWS',
      },
    },
    budget: { ipCreditsUsed: 0.2, ipCreditsCap: 10, mode: 'demo' },
    betaMode: { continuous: true, sad: true },
    ...overrides,
  };
}

function createMockHarness(minted: RealtimeSessionResponse = createMintedResponse()) {
  const sentEvents: RealtimeClientEventPayload[] = [];
  let whipOpts: WhipClientOptions | null = null;
  let sampleOpts: SampleStreamControllerOptions | null = null;

  const replaceOutgoingVideoTrack = vi.fn(async () => true);
  const replaceOutgoingAudioTrack = vi.fn(async () => true);
  const whipHangup = vi.fn(async () => {});
  const whipConnect = vi.fn(async () => ({
    callId: 'call_live_1',
    callUrl: 'https://api.sign-speak.com/v1/realtime/calls/call_live_1',
    sessionLeaseId: minted.sessionLeaseId,
    serverKillAt: Date.now() + 125_000,
    dataChannel: {
      label: 'sign-speak-events',
      readyState: 'open',
      onmessage: null,
      onopen: null,
      onclose: null,
      onerror: null,
      send: vi.fn(),
      close: vi.fn(),
    },
  }));

  const samplePlay = vi.fn(async () => {});
  const samplePause = vi.fn();
  const sampleDispose = vi.fn(async () => {});
  const sampleVideoTrack = { kind: 'video', id: 'sample_v', readyState: 'live' } as unknown as MediaStreamTrack;
  const sampleAudioTrack = { kind: 'audio', id: 'sample_silent_a', readyState: 'live' } as unknown as MediaStreamTrack;
  const sampleStream = {
    getVideoTracks: () => [sampleVideoTrack],
    getAudioTracks: () => [],
  } as unknown as MediaStream;

  const recorderStop = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/webm;codecs=vp8' }));
  const recorderCancel = vi.fn();
  const createClipRecorder = vi.fn(() => ({
    stop: recorderStop,
    cancel: recorderCancel,
  }));

  const fetchCalls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push({ url, init });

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
      return new Response(JSON.stringify(minted), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.endsWith('/api/files')) {
      return new Response(
        JSON.stringify({ fileId: 'file_live_clip', status: 'ready', durationSec: 12.4, mimeType: 'video/webm' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/api/translations') && init.method === 'POST') {
      return new Response(
        JSON.stringify({
          id: 'slrtx_live_1',
          status: 'completed',
          model: 'iris.5.gaze',
          text: 'Can you see lightning from 10 miles away?',
          segments: [{ id: 'seg_live_gaze_1', start: 0.9, end: 7.3, text: 'Can you see lightning from 10 miles away?' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response('{}', { status: 404 });
  });

  const adapter = createSightlineLiveAdapter({
    apiBaseUrl: 'https://api.sightline.test',
    fetchFn: fetchFn as unknown as typeof fetch,
    disconnectGraceMs: 250,
    createWhipClient: (opts) => {
      whipOpts = opts;
      return {
        connect: whipConnect,
        hangup: whipHangup,
        updateUsageTelemetry: vi.fn(),
        replaceOutgoingVideoTrack,
        replaceOutgoingAudioTrack,
        sendEvent: vi.fn((payload: RealtimeClientEventPayload) => {
          sentEvents.push(payload);
          return { ...payload, event_id: `evt_${sentEvents.length}` };
        }),
      } as unknown as WhipClient;
    },
    createSampleStreamController: (opts) => {
      sampleOpts = opts;
      return {
        prepare: vi.fn(async (sampleUrl: string) => ({
          sampleUrl,
          width: 640,
          height: 480,
          fps: 30,
          videoTrack: sampleVideoTrack,
          audioTrack: sampleAudioTrack,
          stream: sampleStream,
          videoElement: {} as unknown,
        })),
        play: samplePlay,
        pause: samplePause,
        dispose: sampleDispose,
      } as unknown as SampleStreamController;
    },
    createClipRecorder,
  });

  return {
    adapter,
    sentEvents,
    fetchCalls,
    samplePlay,
    samplePause,
    recorderStop,
    createClipRecorder,
    replaceOutgoingVideoTrack,
    replaceOutgoingAudioTrack,
    whipHangup,
    emitServerEvent(event: Record<string, unknown>) {
      whipOpts?.onMessage?.(JSON.stringify(event));
    },
    emitConnectionState(state: string) {
      whipOpts?.onConnectionStateChange?.(state);
    },
    emitSampleEnded() {
      sampleOpts?.onEnded?.();
    },
  };
}

describe('live-adapter P0-1, P0-2, P1-2, P1-9, P2-5 WebRTC choreography', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('defers SampleStreamController.play() until session.admitted, emits asr.mute + initial slg.render + slr.start, and wires onEnded -> slr.stop', async () => {
    const h = createMockHarness();
    const patches: Array<Record<string, unknown>> = [];

    await h.adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA, NWS',
        videoSource: 'sample',
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        modalities: ['slr', 'slg', 'asr'],
        initialScript: 'Negative charge steps downward toward the ground.',
      } as Parameters<typeof h.adapter.startRealtimeSession>[0],
      { onState: (p) => patches.push(p as Record<string, unknown>) },
    );

    // Strictly deferred BEFORE session.admitted
    expect(h.samplePlay).not.toHaveBeenCalled();
    expect(h.sentEvents).toEqual([]);

    // Waiting room does NOT trigger sample playback or SLR/SLG commands
    h.emitServerEvent({ type: 'session.waiting', queue_position: 2 });
    expect(h.samplePlay).not.toHaveBeenCalled();
    expect(h.sentEvents).toEqual([]);

    // Upon session.admitted: asr.mute (no mic), initial slg.render, slr.start, and sample play
    h.emitServerEvent({ type: 'session.admitted', session: { id: 'call_live_1' } });
    expect(h.samplePlay).toHaveBeenCalledTimes(1);
    expect(h.sentEvents).toEqual([
      { type: 'asr.mute' },
      { type: 'slg.render', text: 'Negative charge steps downward toward the ground.' },
      { type: 'slr.start' },
    ]);

    // When 18s sample ends -> slr.stop emitted cleanly
    h.emitSampleEnded();
    expect(h.sentEvents[h.sentEvents.length - 1]).toEqual({ type: 'slr.stop' });

    // Manual signing overrides work on returned adapter object
    await h.adapter.startManualSigning();
    await h.adapter.stopManualSigning();
    expect(h.sentEvents.slice(-2)).toEqual([{ type: 'slr.start' }, { type: 'slr.stop' }]);

    await h.adapter.stopRealtimeSession();
  });

  it('emits slr.start on admission in webcam mode when betaMode.sad is false, wires replaceVideoTrack + attachAudioTrack, and pipes asr.transcript.done to slg.render', async () => {
    const mintedNoSad = createMintedResponse({ betaMode: { continuous: true, sad: false } });
    const h = createMockHarness(mintedNoSad);

    const camTrack = { kind: 'video', id: 'cam_1', readyState: 'live' } as unknown as MediaStreamTrack;
    const camStream = {
      getVideoTracks: () => [camTrack],
      getAudioTracks: () => [],
    } as unknown as MediaStream;

    await h.adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA',
        videoSource: 'webcam',
        webcamStream: camStream,
        modalities: ['slr', 'slg', 'asr'],
      },
      { onState: vi.fn() },
    );

    h.emitServerEvent({ type: 'session.admitted', session: { id: 'call_live_1' } });
    expect(h.sentEvents).toEqual([{ type: 'asr.mute' }, { type: 'slr.start' }]);

    // Attach real user mic -> replaceOutgoingAudioTrack + asr.unmute
    const micTrack = { kind: 'audio', id: 'mic_1', readyState: 'live' } as unknown as MediaStreamTrack;
    await h.adapter.attachAudioTrack(micTrack);
    expect(h.replaceOutgoingAudioTrack).toHaveBeenCalledWith(micTrack);
    expect(h.sentEvents[h.sentEvents.length - 1]).toEqual({ type: 'asr.unmute' });

    // Live asr.transcript.done automatically pipes spoken reply into SLG.3 transparent avatar
    h.emitServerEvent({
      type: 'asr.transcript.done',
      item_id: 'asr_item_1',
      text: 'Move indoors immediately when you see lightning.',
      segments: [{ id: 'seg_asr_1', start: 0, end: 2.5, text: 'Move indoors immediately when you see lightning.' }],
    });
    expect(h.sentEvents[h.sentEvents.length - 1]).toEqual({
      type: 'slg.render',
      text: 'Move indoors immediately when you see lightning.',
    });

    // Replace outgoing video track mid-session
    const camTrack2 = { kind: 'video', id: 'cam_2', readyState: 'live' } as unknown as MediaStreamTrack;
    await h.adapter.replaceVideoTrack(camTrack2);
    expect(h.replaceOutgoingVideoTrack).toHaveBeenCalledWith(camTrack2);

    // Detach mic -> replaceOutgoingAudioTrack(null) + asr.mute
    await h.adapter.attachAudioTrack(null);
    expect(h.replaceOutgoingAudioTrack).toHaveBeenLastCalledWith(null);
    expect(h.sentEvents[h.sentEvents.length - 1]).toEqual({ type: 'asr.mute' });

    await h.adapter.stopRealtimeSession();
  });

  it('harvests live clipRecorder blob with .webm filename before sample fallback during refineWithGaze', async () => {
    const h = createMockHarness();
    const camTrack = { kind: 'video', id: 'cam_1', readyState: 'live' } as unknown as MediaStreamTrack;
    const camStream = {
      getVideoTracks: () => [camTrack],
      getAudioTracks: () => [],
    } as unknown as MediaStream;

    await h.adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA',
        videoSource: 'webcam',
        webcamStream: camStream,
        modalities: ['slr', 'slg', 'asr'],
      },
      { onState: vi.fn() },
    );

    const refined = await h.adapter.refineWithGaze({
      sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
      hint: 'NOAA',
      fallbackDraft: 'Can you see lightning?',
    });

    expect(h.recorderStop).toHaveBeenCalledTimes(1);
    expect(refined.origin).toBe('live_api');
    // Must NOT have fetched the sample MP4 because live webcam recorder yielded a real clip
    expect(h.fetchCalls.some((c) => c.url.includes('/samples/noaa-lightning-asl-18s.mp4'))).toBe(false);

    // Verify FormData filename used .webm matching video/webm recorder blob
    const fileUpload = h.fetchCalls.find((c) => c.url.endsWith('/api/files'));
    expect(fileUpload).toBeDefined();
    const uploadedFile = (fileUpload?.init.body as FormData).get('file') as File;
    expect(uploadedFile.name).toBe('sightline-clip.webm');

    // Also verify deriveClipFilename handles both webm and mp4
    expect(deriveClipFilename(new Blob([], { type: 'video/webm;codecs=vp8' }))).toBe('sightline-clip.webm');
    expect(deriveClipFilename(new Blob([], { type: 'video/mp4' }))).toBe('sightline-clip.mp4');
    expect(deriveClipFilename(new Blob([], { type: '' }), '/samples/noaa-lightning-asl-18s.mp4')).toBe('sightline-clip.mp4');

    await h.adapter.stopRealtimeSession();
  });

  it('wires onConnectionStateChange for disconnected grace recovery and failed WebRTC error transitions', async () => {
    const h = createMockHarness();
    const patches: Array<Record<string, unknown>> = [];

    await h.adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA',
        videoSource: 'sample',
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        modalities: ['slr', 'slg'],
      },
      { onState: (p) => patches.push(p as Record<string, unknown>) },
    );

    // Transient disconnect followed by connected recovery clears error timer
    h.emitConnectionState('disconnected');
    expect(patches[patches.length - 1]?.statusMessage).toMatch(/recovery/i);
    h.emitConnectionState('connected');
    await vi.advanceTimersByTimeAsync(500);
    expect(patches.some((p) => p.phase === 'error')).toBe(false);

    // Sustained disconnect past grace timeout transitions cleanly to error state
    h.emitConnectionState('disconnected');
    await vi.advanceTimersByTimeAsync(300);
    expect(patches[patches.length - 1]?.phase).toBe('error');
    expect(patches[patches.length - 1]?.errorMessage).toMatch(/dropped/i);
  });

  it('guards live asr.transcript.done -> slg.render with Terms §3.5 safety guardrail and emits exactly 1 slg.render for safe speech (P1-3)', async () => {
    const h = createMockHarness();
    await h.adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA, NWS',
        videoSource: 'sample',
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        modalities: ['slg', 'asr'],
      },
      { onState: vi.fn() },
    );

    h.emitServerEvent({ type: 'session.admitted', session: { id: 'call_live_1' } });
    const countBefore = h.sentEvents.filter((e) => e.type === 'slg.render').length;

    // Prohibited Terms §3.5 medical diagnosis speech MUST be blocked from slg.render
    h.emitServerEvent({
      type: 'asr.transcript.done',
      item_id: 'asr_blocked_1',
      text: 'Interpret this patient CBC blood panel to diagnose leukemia and prescribe dosage.',
      segments: [
        {
          id: 'seg_asr_blocked_1',
          start: 0,
          end: 2.0,
          text: 'Interpret this patient CBC blood panel to diagnose leukemia and prescribe dosage.',
        },
      ],
    });
    expect(h.sentEvents.filter((e) => e.type === 'slg.render').length).toBe(countBefore);

    // Safe museum speech emits exactly 1 slg.render
    h.emitServerEvent({
      type: 'asr.transcript.done',
      item_id: 'asr_safe_1',
      text: 'The stepped leader travels downward in fifty-meter segments.',
      segments: [
        {
          id: 'seg_asr_safe_1',
          start: 2.1,
          end: 4.5,
          text: 'The stepped leader travels downward in fifty-meter segments.',
        },
      ],
    });
    const slgEvents = h.sentEvents.filter((e) => e.type === 'slg.render');
    expect(slgEvents).toHaveLength(countBefore + 1);
    expect(slgEvents[slgEvents.length - 1]).toEqual({
      type: 'slg.render',
      text: 'The stepped leader travels downward in fifty-meter segments.',
    });

    await h.adapter.stopRealtimeSession();
  });

  it('upgrades a running Explore [slg] session to [slg, asr] with asr.hint on toggleHearingMic and emits exactly 1 slg.render per asr.transcript.done (P1-3)', async () => {
    const mintedSessionRequests: Array<Record<string, unknown>> = [];
    const sentEvents: RealtimeClientEventPayload[] = [];
    const connectMediaCalls: Array<{ micTrack: MediaStreamTrack | null | undefined }> = [];
    const whipRef: { opts: WhipClientOptions | null } = { opts: null };

    const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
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
        const body = JSON.parse(String(init.body)) as { modalities: Array<'slr' | 'slg' | 'asr'>; asrHint?: string };
        mintedSessionRequests.push(body);
        return new Response(
          JSON.stringify(
            createMintedResponse({
              lockedConfig: {
                modalities: body.modalities,
                slg: {
                  model: 'slg.3.md',
                  avatar: 'v2-subject-1',
                  quality: 'fast',
                  fps: 20,
                  discourse_management: true,
                  background: 'transparent',
                },
                ...(body.modalities.includes('asr')
                  ? { asr: { model: 'asr.1', hint: body.asrHint } }
                  : {}),
              },
            }),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'https://api.sightline.test',
      fetchFn: fetchFn as unknown as typeof fetch,
      createWhipClient: (opts) => {
        whipRef.opts = opts;
        return {
          connect: vi.fn(async (_session, media) => {
            connectMediaCalls.push({ micTrack: media?.micTrack });
            return {
              callId: `call_${mintedSessionRequests.length}`,
              callUrl: `https://api.sign-speak.com/v1/realtime/calls/call_${mintedSessionRequests.length}`,
              sessionLeaseId: 'lease_live_99',
              serverKillAt: Date.now() + 125_000,
              dataChannel: {
                label: 'sign-speak-events',
                readyState: 'open',
                onmessage: null,
                onopen: null,
                onclose: null,
                onerror: null,
                send: vi.fn(),
                close: vi.fn(),
              },
            };
          }),
          hangup: vi.fn(async () => {}),
          updateUsageTelemetry: vi.fn(),
          replaceOutgoingVideoTrack: vi.fn(async () => true),
          replaceOutgoingAudioTrack: vi.fn(async () => true),
          sendEvent: vi.fn((payload: RealtimeClientEventPayload) => {
            sentEvents.push(payload);
            return { ...payload, event_id: `evt_${sentEvents.length}` };
          }),
        } as unknown as WhipClient;
      },
    });

    let snapshot: EngineSessionSnapshot = {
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

    let activeModalities = computeRealtimeModalities('explore', false);
    expect(activeModalities).toEqual(['slg']);

    // Step 1: Start Explore live session without mic -> mints ['slg'] only
    await adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA, Stepped Leader, 30-30 Rule',
        videoSource: 'sample',
        modalities: activeModalities,
      },
      {
        onState: (patch) => {
          snapshot = mergeEngineStatePatch(snapshot, patch, 'explore', []);
        },
      },
    );
    whipRef.opts?.onMessage?.(JSON.stringify({ type: 'session.admitted', session: { id: 'call_1' } }));
    expect(mintedSessionRequests).toHaveLength(1);
    expect(mintedSessionRequests[0]?.modalities).toEqual(['slg']);
    expect(needsAsrSessionUpgrade(snapshot.phase, activeModalities)).toBe(true);

    // Step 2: Enable hearing mic while Explore ['slg'] session is running -> MUST upgrade to ['slg', 'asr'] + asrHint
    const micTrack = { kind: 'audio', id: 'hearing_mic_1', readyState: 'live' } as unknown as MediaStreamTrack;
    const outcome = await enableHearingMicWithUpgrade({
      audioTrack: micTrack,
      phase: snapshot.phase,
      activeModalities,
      startOrUpgradeSessionWithAsr: async () => {
        activeModalities = computeRealtimeModalities('explore', true, true);
        await adapter.startRealtimeSession(
          {
            avatar: 'v2-subject-1',
            slgBackground: 'transparent',
            asrHint: 'NOAA, Stepped Leader, 30-30 Rule',
            videoSource: 'sample',
            audioTrack: micTrack,
            modalities: activeModalities,
          },
          {
            onState: (patch) => {
              snapshot = mergeEngineStatePatch(snapshot, patch, 'explore', []);
            },
          },
        );
      },
      attachAudioTrack: (track) => adapter.attachAudioTrack(track),
      setAsrMuted: (muted) => adapter.setAsrMuted(muted),
    });

    expect(outcome).toBe('upgraded');
    expect(mintedSessionRequests).toHaveLength(2);
    expect(mintedSessionRequests[1]?.modalities).toEqual(['slg', 'asr']);
    expect(mintedSessionRequests[1]?.asrHint).toBe('NOAA, Stepped Leader, 30-30 Rule');
    expect(connectMediaCalls[1]?.micTrack).toBe(micTrack);

    // Admit upgraded session: mic is active so asr.mute must NOT be sent
    sentEvents.length = 0;
    whipRef.opts?.onMessage?.(JSON.stringify({ type: 'session.admitted', session: { id: 'call_2' } }));
    expect(sentEvents.some((e) => e.type === 'asr.mute')).toBe(false);

    // Step 3: Single asr.transcript.done emits EXACTLY 1 slg.render (no workspace-store duplicate)
    whipRef.opts?.onMessage?.(
      JSON.stringify({
        type: 'asr.transcript.done',
        item_id: 'asr_single_1',
        text: 'Wait thirty minutes after the last thunder.',
        segments: [
          {
            id: 'seg_asr_single_1',
            start: 0,
            end: 2.2,
            text: 'Wait thirty minutes after the last thunder.',
          },
        ],
      }),
    );

    const renderedSlg = sentEvents.filter((e) => e.type === 'slg.render');
    expect(renderedSlg).toHaveLength(1);
    expect(renderedSlg[0]).toEqual({
      type: 'slg.render',
      text: 'Wait thirty minutes after the last thunder.',
    });
    expect(snapshot.segments.some((s) => s.source === 'asr_realtime')).toBe(true);

    // Step 4: Already-ASR session re-enabling mic attaches in-place without re-minting
    expect(needsAsrSessionUpgrade(snapshot.phase, activeModalities)).toBe(false);
    expect(needsAsrSessionUpgrade('idle', ['slg', 'asr'])).toBe(true);

    await adapter.stopRealtimeSession();
  });

  it('notifies subscribeSlgRenderDone listeners and optional callbacks.onSlgRenderDone on slg.render.done without disrupting FSM', async () => {
    const h = createMockHarness();
    const received: Array<{ itemId: string; status: 'completed' | 'canceled' }> = [];
    const callbackReceived: Array<{ itemId: string; status: 'completed' | 'canceled' }> = [];

    const unsub = h.adapter.subscribeSlgRenderDone((ev) => {
      received.push(ev);
    });
    const unsubThrowing = h.adapter.subscribeSlgRenderDone(() => {
      throw new Error('listener boom');
    });

    await h.adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA',
        videoSource: 'sample',
        modalities: ['slg'],
      },
      {
        onState: vi.fn(),
        onSlgRenderDone: (ev: { itemId: string; status: 'completed' | 'canceled' }) => {
          callbackReceived.push(ev);
        },
      } as Parameters<typeof h.adapter.startRealtimeSession>[1],
    );

    h.emitServerEvent({ type: 'session.admitted', session: { id: 'call_live_1' } });
    h.emitServerEvent({ type: 'slg.render.done', item_id: 'slg_1', status: 'completed' });
    h.emitServerEvent({ type: 'slg.render.done', item_id: 'slg_2', status: 'canceled' });

    expect(received).toEqual([
      { itemId: 'slg_1', status: 'completed' },
      { itemId: 'slg_2', status: 'canceled' },
    ]);
    expect(callbackReceived).toEqual(received);

    unsub();
    unsubThrowing();
    h.emitServerEvent({ type: 'slg.render.done', item_id: 'slg_3', status: 'completed' });
    expect(received).toHaveLength(2);

    await h.adapter.stopRealtimeSession();
  });
});

describe('F3 clean preview crop, bottom-anchored dark-curtain key, and prefers-reduced-motion pause', () => {
  it('crops NOAA strictly clear of right-side burned-in broadcast text/graphics with bottom-anchored aspect preservation', () => {
    const crop = computePreviewSourceCrop(640, 480, 480, 360, 'noaa');
    expect(crop.sx).toBeGreaterThanOrEqual(0);
    expect(crop.sw).toBeLessThanOrEqual(Math.round(640 * 0.42));
    // NOAA right-side yellow diamond & burned-in text begin at >= 0.60*vw (384px)
    expect(crop.sx + crop.sw).toBeLessThan(640 * 0.59);
    // Bottom-anchored cleanly on stage floor
    expect(crop.dy + crop.dh).toBe(360);
  });

  it('keys dark navy curtain pixels to transparent while preserving warm skin, gray sweater, and flush bottom anchor', () => {
    // Dark pleated navy curtain -> transparent
    expect(computeDarkCurtainMatteAlpha(18, 19, 34, 240, 180, 75, 405)).toBe(0);
    // Outside cropped signer column -> transparent
    expect(computeDarkCurtainMatteAlpha(200, 180, 160, 20, 180, 75, 405)).toBe(0);
    // Signer warm skin tone -> opaque
    expect(computeDarkCurtainMatteAlpha(156, 108, 86, 240, 180, 75, 405)).toBe(1);
    // Signer gray sweater right at bottom stage floor -> fully anchored (1.0, never floating oval fade!)
    expect(computeDarkCurtainMatteAlpha(148, 148, 146, 240, 359, 75, 405)).toBe(1);

    // Center portrait matte also stays flush at bottom center (y = height - 1)
    expect(computeBottomAnchoredPortraitAlpha(240, 359, 480, 360)).toBe(1);
    // Top-left outer corner outside rounded corner -> 0
    expect(computeBottomAnchoredPortraitAlpha(0, 0, 480, 360)).toBe(0);
  });

  it('pauses SyntheticDoubleHeightPreviewSource rAF loop when prefers-reduced-motion: reduce is active', () => {
    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    const origRaf = globalThis.requestAnimationFrame;

    const rafSpy = vi.fn(() => 1);
    const fakeCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
    };

    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const mockMql = {
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn((type: string, cb: (ev: unknown) => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), cb]);
      }),
      removeEventListener: vi.fn(),
    };

    (globalThis as unknown as { document: unknown }).document = {
      visibilityState: 'visible',
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as unknown as { window: unknown }).window = {
      matchMedia: vi.fn(() => mockMql),
    };
    (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = rafSpy;

    try {
      const preview = new SyntheticDoubleHeightPreviewSource();
      const onFrame = vi.fn();
      preview.start(onFrame);

      // Frame 0 renders statically so stage is never blank, while rAF loop stays paused
      expect(onFrame).toHaveBeenCalledTimes(1);
      expect(rafSpy).not.toHaveBeenCalled();

      preview.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { window: unknown }).window = origWindow;
      (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = origRaf;
    }
  });

  it('preserves valid Architectural Matte #rrggbb stageBgHex values (#11151e, #0c1018, #000000, #272729) without clamping to #272729', async () => {
    expect(normalizeStageBg('#11151e')).toBe('#11151e');
    expect(normalizeStageBg('#0c1018')).toBe('#0c1018');
    expect(normalizeStageBg('#000000')).toBe('#000000');
    expect(normalizeStageBg('#272729')).toBe('#272729');
    expect(normalizeStageBg('#11151E')).toBe('#11151e');
    expect(normalizeStageBg('not-hex')).toBe('#11151e');

    const capturedUniforms: Array<readonly [number, number, number]> = [];
    const fakeGl = {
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
      uniform3f: vi.fn((loc: string, r: number, g: number, b: number) => {
        if (loc === 'u_stageBg') {
          capturedUniforms.push([r, g, b]);
        }
      }),
      drawArrays: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn((kind: string) => (kind === 'webgl2' ? fakeGl : null)),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'https://api.sightline.test',
      fetchFn: vi.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch,
    });

    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    const fake2dCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
    };
    (globalThis as unknown as { document: unknown }).document = {
      visibilityState: 'visible',
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => fake2dCtx,
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as unknown as { window: unknown }).window = {
      matchMedia: vi.fn(() => ({
        matches: true,
        media: '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    };

    try {
      // Start local WebGL2 preview with obsidian-slate #11151e
      adapter.attachAvatarElements(null, fakeCanvas, '#11151e');
      await adapter.startRealtimeSession(
        {
          avatar: 'v2-subject-1',
          slgBackground: 'transparent',
          stageBgHex: '#11151e' as unknown as '#272729',
          asrHint: 'NOAA',
          videoSource: 'sample',
          modalities: ['slg'],
        },
        { onState: vi.fn() },
      );

      expect(capturedUniforms.length).toBeGreaterThanOrEqual(1);
      const firstBg = capturedUniforms[capturedUniforms.length - 1]!;
      expect(firstBg[0]).toBeCloseTo(17 / 255, 6);
      expect(firstBg[1]).toBeCloseTo(21 / 255, 6);
      expect(firstBg[2]).toBeCloseTo(30 / 255, 6);

      // Switching stage surface to deep obsidian #0c1018 updates u_stageBg immediately without clamping to #272729
      adapter.attachAvatarElements(null, fakeCanvas, '#0c1018');
      const secondBg = capturedUniforms[capturedUniforms.length - 1]!;
      expect(secondBg[0]).toBeCloseTo(12 / 255, 6);
      expect(secondBg[1]).toBeCloseTo(16 / 255, 6);
      expect(secondBg[2]).toBeCloseTo(24 / 255, 6);

      await adapter.stopRealtimeSession();
      adapter.attachAvatarElements(null, null, '#11151e');
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }
  });
});

describe('v1.6 Mandate #1 & #5: Cancel-During-Connecting guard, live WebGL2 alpha uniforms, exhibit clip clear & edge _headers', () => {
  it('aborts delayed POST /api/realtime/session on immediate stopRealtimeSession(), leaves phase === idle with zero WHIP connect, zero local_preview resurrection, and hangs up late lease', async () => {
    let resolveSessionFetch: ((resp: Response) => void) | null = null;
    let capturedSessionSignal: AbortSignal | undefined;
    const hangupPayloads: Array<Record<string, unknown>> = [];
    const whipConnectSpy = vi.fn(async () => ({
      callId: 'call_should_never_open',
      callUrl: 'https://api.sign-speak.com/v1/realtime/calls/call_should_never_open',
      sessionLeaseId: 'lease_late_cancel_1',
      serverKillAt: Date.now() + 125_000,
      dataChannel: { label: 'sign-speak-events', readyState: 'open', send: vi.fn(), close: vi.fn() },
    }));
    const createWhipSpy = vi.fn(() => ({
      connect: whipConnectSpy,
      hangup: vi.fn(async () => {}),
      updateUsageTelemetry: vi.fn(),
      replaceOutgoingVideoTrack: vi.fn(async () => true),
      replaceOutgoingAudioTrack: vi.fn(async () => true),
      sendEvent: vi.fn(),
    }) as unknown as WhipClient);

    const fetchFn = vi.fn((input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/usage-summary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              signSpeakKeyConfigured: true,
              demoWindow: { dailyCapCr: 64, dailyUsedCr: 0, ipCapCr: 10, ipUsedCr: 0, activeSessions: 0, maxSessions: 2 },
              accountRolling30d: { inputSecondsUsed: 0, inputSecondsCap: 36000, creditsUsed: 0, creditsBudget: 400 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/api/realtime/session')) {
        capturedSessionSignal = init.signal ?? undefined;
        // Simulate server latency where response arrives AFTER Cancel clicked (ignoring signal abort to test generation guard too)
        return new Promise<Response>((resolve) => {
          resolveSessionFetch = resolve;
        });
      }
      if (url.endsWith('/api/realtime/hangup')) {
        hangupPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return Promise.resolve(new Response(JSON.stringify({ ended: true }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'https://api.sightline.test',
      fetchFn: fetchFn as unknown as typeof fetch,
      createWhipClient: createWhipSpy,
    });

    let currentPhase = 'idle';
    let currentOrigin = 'idle';
    const seenPhases: string[] = [];
    const seenOrigins: string[] = [];

    const startPromise = adapter.startRealtimeSession(
      {
        avatar: 'v2-subject-1',
        slgBackground: 'transparent',
        asrHint: 'NOAA',
        videoSource: 'sample',
        modalities: ['slg'],
      },
      {
        onState: (patch) => {
          if (patch.phase) {
            currentPhase = patch.phase;
            seenPhases.push(patch.phase);
          }
          if (patch.sessionOrigin) {
            currentOrigin = patch.sessionOrigin;
            seenOrigins.push(patch.sessionOrigin);
          }
        },
      },
    );

    // Wait for /api/usage-summary microtasks to complete so POST /api/realtime/session is in flight
    await vi.waitFor(() => {
      expect(resolveSessionFetch).not.toBeNull();
    });
    expect(currentPhase).toBe('minting');
    expect(capturedSessionSignal).toBeDefined();
    expect(capturedSessionSignal?.aborted).toBe(false);

    // User clicks Cancel while POST /api/realtime/session is still pending
    await adapter.stopRealtimeSession();
    expect(capturedSessionSignal?.aborted).toBe(true);
    expect(currentPhase).toBe('idle');
    expect(currentOrigin).toBe('idle');

    // Now the delayed POST /api/realtime/session resolves with an already-minted lease
    resolveSessionFetch!(
      new Response(
        JSON.stringify(createMintedResponse({ sessionLeaseId: 'lease_late_cancel_1' })),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await startPromise;

    // Must remain strictly idle with ZERO WHIP connect, ZERO local_preview resurrection, and best-effort hangup on late lease
    expect(currentPhase).toBe('idle');
    expect(currentOrigin).toBe('idle');
    expect(createWhipSpy).not.toHaveBeenCalled();
    expect(whipConnectSpy).not.toHaveBeenCalled();
    expect(seenOrigins).not.toContain('local_preview');
    expect(seenPhases).not.toContain('connecting');
    expect(seenPhases).not.toContain('active');
    expect(hangupPayloads).toEqual([
      expect.objectContaining({ sessionLeaseId: 'lease_late_cancel_1' }),
    ]);
  });

  it('prevents local_preview resurrection when delayed POST /api/realtime/session rejects/aborts after stopRealtimeSession() and preserves usage probe state on early abort', async () => {
    let usageCallCount = 0;
    let resolveFirstUsage: ((resp: Response) => void) | null = null;
    let rejectSessionFetch: ((err: Error) => void) | null = null;
    let firstUsageSignal: AbortSignal | undefined;

    const fetchFn = vi.fn((input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/usage-summary')) {
        usageCallCount += 1;
        if (usageCallCount === 1) {
          firstUsageSignal = init.signal ?? undefined;
          return new Promise<Response>((resolve) => {
            resolveFirstUsage = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              signSpeakKeyConfigured: true,
              demoWindow: { dailyCapCr: 64, dailyUsedCr: 0, ipCapCr: 10, ipUsedCr: 0, activeSessions: 0, maxSessions: 2 },
              accountRolling30d: { inputSecondsUsed: 0, inputSecondsCap: 36000, creditsUsed: 0, creditsBudget: 400 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/api/realtime/session')) {
        return new Promise<Response>((_resolve, reject) => {
          rejectSessionFetch = reject;
        });
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const whipConnectSpy = vi.fn();
    const adapter = createSightlineLiveAdapter({
      apiBaseUrl: 'https://api.sightline.test',
      fetchFn: fetchFn as unknown as typeof fetch,
      createWhipClient: () => ({ connect: whipConnectSpy, hangup: vi.fn(async () => {}) }) as unknown as WhipClient,
    });

    let phase = 'idle';
    let origin = 'idle';

    // Scenario A: Cancel during /api/usage-summary must NOT poison serverKeyConfigured = false
    const firstStart = adapter.startRealtimeSession(
      { avatar: 'v2-subject-1', slgBackground: 'transparent', asrHint: 'NOAA', videoSource: 'sample', modalities: ['slg'] },
      {
        onState: (p) => {
          if (p.phase) phase = p.phase;
          if (p.sessionOrigin) origin = p.sessionOrigin;
        },
      },
    );
    await vi.waitFor(() => {
      expect(resolveFirstUsage).not.toBeNull();
    });
    await adapter.stopRealtimeSession();
    expect(firstUsageSignal?.aborted).toBe(true);
    resolveFirstUsage!(new Response('{}', { status: 503 }));
    await firstStart;
    expect(phase).toBe('idle');
    expect(origin).toBe('idle');

    // Scenario B: Subsequent start still probes /api/usage-summary (not poisoned), reaches /api/realtime/session, and aborting prevents local_preview resurrection
    const secondStart = adapter.startRealtimeSession(
      { avatar: 'v2-subject-1', slgBackground: 'transparent', asrHint: 'NOAA', videoSource: 'sample', modalities: ['slg'] },
      {
        onState: (p) => {
          if (p.phase) phase = p.phase;
          if (p.sessionOrigin) origin = p.sessionOrigin;
        },
      },
    );
    await vi.waitFor(() => {
      expect(rejectSessionFetch).not.toBeNull();
    });
    expect(usageCallCount).toBe(2);

    await adapter.stopRealtimeSession();
    rejectSessionFetch!(new DOMException('Aborted', 'AbortError'));
    await secondStart;

    expect(phase).toBe('idle');
    expect(origin).toBe('idle');
    expect(whipConnectSpy).not.toHaveBeenCalled();
  });

  it('forwards live alphaLow, alphaHigh, and despillStrength uniforms in attachAvatarElements() and clears NOAA clip when switching to DNA/JWST (sampleVideoUrl: undefined)', async () => {
    const floatUniforms: Record<string, number[]> = {};
    const fakeGl = {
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
      uniform1f: vi.fn((loc: string, val: number) => {
        floatUniforms[loc] = [...(floatUniforms[loc] ?? []), val];
      }),
      uniform2f: vi.fn(),
      uniform3f: vi.fn(),
      drawArrays: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn((kind: string) => (kind === 'webgl2' ? fakeGl : null)),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const createdVideos: Array<{
      src: string;
      pause: ReturnType<typeof vi.fn>;
      play: ReturnType<typeof vi.fn>;
      readyState: number;
      videoWidth: number;
      videoHeight: number;
    }> = [];
    const drawImageSources: unknown[] = [];

    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    const fake2dCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn((src: unknown) => {
        drawImageSources.push(src);
      }),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
    };

    (globalThis as unknown as { document: unknown }).document = {
      visibilityState: 'visible',
      createElement: (tag: string) => {
        if (tag === 'video') {
          const vid = {
            crossOrigin: '',
            muted: false,
            playsInline: false,
            loop: false,
            preload: '',
            src: '',
            readyState: 4,
            videoWidth: 640,
            videoHeight: 480,
            pause: vi.fn(),
            play: vi.fn(async () => {}),
          };
          createdVideos.push(vid);
          return vid;
        }
        return {
          width: 0,
          height: 0,
          getContext: () => fake2dCtx,
        };
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as unknown as { window: unknown }).window = {
      matchMedia: vi.fn(() => ({
        matches: true,
        media: '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    };

    try {
      const adapter = createSightlineLiveAdapter({
        apiBaseUrl: 'https://api.sightline.test',
        fetchFn: vi.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch,
      });

      // 1. Attach NOAA clip with custom Alpha Matte Tuner values and start local WebGL2 preview
      adapter.attachAvatarElements(null, fakeCanvas, '#11151e', {
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        sampleVideoCrop: 'noaa',
        alphaLow: 0.14,
        alphaHigh: 0.88,
        despillStrength: 0.45,
      });
      await adapter.startRealtimeSession(
        {
          avatar: 'v2-subject-1',
          slgBackground: 'transparent',
          stageBgHex: '#11151e',
          asrHint: 'NOAA',
          videoSource: 'sample',
          sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
          sampleVideoCrop: 'noaa',
          modalities: ['slg'],
        },
        { onState: vi.fn() },
      );

      expect(createdVideos).toHaveLength(1);
      expect(createdVideos[0]!.src).toBe('/samples/noaa-lightning-asl-18s.mp4');
      expect(floatUniforms['u_alphaLow']?.at(-1)).toBeCloseTo(0.14, 6);
      expect(floatUniforms['u_alphaHigh']?.at(-1)).toBeCloseTo(0.88, 6);
      expect(floatUniforms['u_despillStrength']?.at(-1)).toBeCloseTo(0.45, 6);

      // 2. Tune Alpha Matte sliders live mid-session -> WebGL2 uniforms update immediately
      adapter.attachAvatarElements(null, fakeCanvas, '#11151e', {
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        sampleVideoCrop: 'noaa',
        alphaLow: 0.22,
        alphaHigh: 0.81,
        despillStrength: 0.65,
      });
      expect(floatUniforms['u_alphaLow']?.at(-1)).toBeCloseTo(0.22, 6);
      expect(floatUniforms['u_alphaHigh']?.at(-1)).toBeCloseTo(0.81, 6);
      expect(floatUniforms['u_despillStrength']?.at(-1)).toBeCloseTo(0.65, 6);

      // 3. Switch exhibit NOAA -> DNA/JWST where sampleVideoUrl is undefined -> clears NOAA video & pauses synthetic fallback draws (zero peach blob!)
      const drawsBeforeSwitch = drawImageSources.length;
      adapter.attachAvatarElements(null, fakeCanvas, '#11151e', {
        sampleVideoUrl: undefined,
        sampleVideoCrop: 'center',
        alphaLow: 0.22,
        alphaHigh: 0.81,
        despillStrength: 0.65,
      });

      expect(createdVideos[0]!.pause).toHaveBeenCalled();
      expect(createdVideos[0]!.src).toBe('');
      expect(createdVideos).toHaveLength(1);
      const drawsAfterSwitch = drawImageSources.slice(drawsBeforeSwitch);
      expect(drawsAfterSwitch).toHaveLength(0);

      // 4. Switch back to clip-backed NOAA exhibit -> resumes synthetic preview cleanly
      const drawsBeforeResume = drawImageSources.length;
      adapter.attachAvatarElements(null, fakeCanvas, '#11151e', {
        sampleVideoUrl: '/samples/noaa-lightning-asl-18s.mp4',
        sampleVideoCrop: 'noaa',
        alphaLow: 0.22,
        alphaHigh: 0.81,
        despillStrength: 0.65,
      });
      expect(createdVideos).toHaveLength(2);
      expect(createdVideos[1]!.src).toBe('/samples/noaa-lightning-asl-18s.mp4');
      expect(drawImageSources.slice(drawsBeforeResume)).toContain(createdVideos[1]);

      await adapter.stopRealtimeSession();
      adapter.attachAvatarElements(null, null, '#11151e');
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }
  });

  it('Mandate #5: apps/web/public/_headers emits production edge Link preload on / without desktop noaa-poster.webp while preserving all /* security headers', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const headersPath = path.resolve(here, '../../../public/_headers');
    const content = fs.readFileSync(headersPath, 'utf8');

    expect(content).toContain('/*');
    expect(content).toContain('X-Content-Type-Options: nosniff');
    expect(content).toContain('Referrer-Policy: strict-origin-when-cross-origin');
    expect(content).toContain('X-Frame-Options: DENY');
    expect(content).toContain('Permissions-Policy: camera=(self), microphone=(self)');
    expect(content).toContain("Content-Security-Policy: default-src 'self'");

    const rootBlockMatch = content.match(/^\/\r?\n([\s\S]+)$/m);
    expect(rootBlockMatch).toBeTruthy();
    const expectedLink =
      'Link: </exhibits/noaa-lightning.webp>; rel=preload; as=image; fetchpriority=high, </fonts/inter-400.woff2>; rel=preload; as=font; type=font/woff2; crossorigin, </fonts/inter-600.woff2>; rel=preload; as=font; type=font/woff2; crossorigin';
    expect(rootBlockMatch![1]).toContain(expectedLink);
    expect(rootBlockMatch![1]).not.toContain('noaa-poster.webp');
  });
});
