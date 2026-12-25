import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BUILTIN_EXHIBITS, OFFLINE_TRANSLATIONS } from '../exhibits';
import {
  computeWordDiff,
  evaluateSafetyGuardrail,
  extractDomainGlossary,
  formatGlossaryHint,
  getSightlineEngine,
  loadCustomArtifactFile,
  readSessionByokKey,
  writeSessionByokKey,
} from './engine-bridge';
import type {
  AvatarAnchor,
  AvatarSubjectId,
  CaptionScale,
  ContrastMode,
  EngineSessionSnapshot,
  ExhibitAsset,
  GuardrailResult,
  PinAnnotation,
  SlgBackingMode,
  SpatialPin,
  StageMode,
  TargetLanguage,
  TranscriptSegment,
  UsageSummary,
  VideoSourceMode,
} from './types';

const CUSTOM_EXHIBITS_STORAGE_KEY = 'sightline.customExhibits.v1';
const PIN_RENDER_DEBOUNCE_MS = 350;
const UNDO_BURST_DEBOUNCE_MS = 600;
const MAX_STORED_EXTRACTED_TEXT = 20000;
const SYNTHETIC_SAMPLE_SEG_RE = /^seg_(?:noaa|westwing|ada)_01$/;

interface HistorySnapshot {
  exhibits: ExhibitAsset[];
  activeExhibitId: string;
  activePinId: string;
}

interface LoadedArtifactWithPages {
  dataUrl: string;
  aspectWidth: number;
  aspectHeight: number;
  extractedText: string;
  shortLabel: string;
  title: string;
  pageCount?: number;
  currentPage?: number;
  selectedPage?: number;
}

type CustomArtifactLoaderWithPage = (
  file: File,
  pageNumber?: number,
) => Promise<LoadedArtifactWithPages>;

function cloneExhibits(list: ExhibitAsset[]): ExhibitAsset[] {
  return list.map((exhibit) => ({
    ...exhibit,
    attribution: { ...exhibit.attribution },
    glossary: [...exhibit.glossary],
    pins: exhibit.pins.map((pin) => ({
      ...pin,
      glossaryTerms: [...pin.glossaryTerms],
      manualAvatarAnchor: pin.manualAvatarAnchor ? { ...pin.manualAvatarAnchor } : pin.manualAvatarAnchor,
      annotations: pin.annotations.map((ann) => ({
        ...ann,
        diffTokens: ann.diffTokens ? ann.diffTokens.map((t) => ({ ...t })) : undefined,
        segments: ann.segments.map((s) => ({ ...s })),
      })),
    })),
    sampleSegments: exhibit.sampleSegments
      ? exhibit.sampleSegments.map((s) => ({ ...s, feedbackEligible: false }))
      : undefined,
  }));
}

function loadStoredCustomExhibits(): ExhibitAsset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_EXHIBITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ExhibitAsset[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.sourceKind === 'custom' && Array.isArray(item.pins));
  } catch {
    return [];
  }
}

function persistCustomExhibits(exhibits: ExhibitAsset[]): boolean {
  try {
    const customs = exhibits.filter((e) => e.sourceKind === 'custom');
    window.localStorage.setItem(CUSTOM_EXHIBITS_STORAGE_KEY, JSON.stringify(customs));
    return true;
  } catch {
    return false;
  }
}

const INITIAL_ENGINE_SNAPSHOT: EngineSessionSnapshot = {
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

export function computeRealtimeModalities(
  targetMode: StageMode,
  hasMicStream: boolean,
  forceIncludeAsr = false,
): Array<'slr' | 'slg' | 'asr'> {
  const includeAsr = forceIncludeAsr || hasMicStream;
  if (targetMode === 'explore') {
    return includeAsr ? ['slg', 'asr'] : ['slg'];
  }
  return includeAsr ? ['slr', 'slg', 'asr'] : ['slr', 'slg'];
}

export function needsAsrSessionUpgrade(
  phase: EngineSessionSnapshot['phase'],
  activeModalities: readonly ('slr' | 'slg' | 'asr')[],
): boolean {
  const sessionRunning =
    phase === 'active' ||
    phase === 'admitted' ||
    phase === 'connecting' ||
    phase === 'minting' ||
    phase === 'waiting';
  return !sessionRunning || !activeModalities.includes('asr');
}

export function mergeEngineStatePatch(
  prev: EngineSessionSnapshot,
  patch: Partial<EngineSessionSnapshot>,
  targetMode: StageMode,
  localSampleSegments: TranscriptSegment[],
): EngineSessionSnapshot {
  const nextOrigin = patch.sessionOrigin ?? prev.sessionOrigin;
  const enteringActive = patch.phase === 'active' && prev.phase !== 'active';
  const injectLocalSample =
    targetMode === 'bidirectional' &&
    patch.segments === undefined &&
    enteringActive &&
    prev.segments.length === 0 &&
    nextOrigin === 'local_preview';

  return {
    ...prev,
    ...patch,
    segments:
      patch.segments !== undefined
        ? patch.segments
        : injectLocalSample
          ? localSampleSegments
          : prev.segments,
  };
}

export interface EnableHearingMicDeps {
  audioTrack: MediaStreamTrack;
  phase: EngineSessionSnapshot['phase'];
  activeModalities: readonly ('slr' | 'slg' | 'asr')[];
  startOrUpgradeSessionWithAsr: () => Promise<void>;
  attachAudioTrack: (track: MediaStreamTrack | null) => Promise<void> | void;
  setAsrMuted: (muted: boolean) => void;
}

export async function enableHearingMicWithUpgrade(
  deps: EnableHearingMicDeps,
): Promise<'upgraded' | 'attached'> {
  if (needsAsrSessionUpgrade(deps.phase, deps.activeModalities)) {
    await deps.startOrUpgradeSessionWithAsr();
    return 'upgraded';
  }
  await deps.attachAudioTrack(deps.audioTrack);
  deps.setAsrMuted(false);
  return 'attached';
}

export function useWorkspaceStore() {
  const [exhibits, setExhibits] = useState<ExhibitAsset[]>(() => [
    ...cloneExhibits(BUILTIN_EXHIBITS),
    ...loadStoredCustomExhibits(),
  ]);
  const [activeExhibitId, setActiveExhibitId] = useState<string>(BUILTIN_EXHIBITS[0]!.id);
  const [activePinId, setActivePinId] = useState<string>(BUILTIN_EXHIBITS[0]!.pins[1]!.id);

  // Command-pattern Undo / Redo stack with debounced edit bursts
  const [past, setPast] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);

  // Accessibility & Visual Preferences
  const [captionScale, setCaptionScale] = useState<CaptionScale>(22);
  const [contrastMode, setContrastMode] = useState<ContrastMode>('standard');
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguage>('en');

  // Stage & Avatar Controls
  const [stageMode, setStageMode] = useState<StageMode>('explore');
  const [videoSource, setVideoSource] = useState<VideoSourceMode>('sample');
  const [avatarSubject, setAvatarSubject] = useState<AvatarSubjectId>('v2-subject-1');
  const [avatarScale, setAvatarScale] = useState<number>(1.0);
  const [slgBacking, setSlgBacking] = useState<SlgBackingMode>('transparent');
  const [dragAnchorEnabled, setDragAnchorEnabled] = useState<boolean>(false);
  const [addPinMode, setAddPinMode] = useState<boolean>(false);
  const [manualSigningActive, setManualSigningActive] = useState<boolean>(false);
  const [micActive, setMicActive] = useState<boolean>(false);

  // Drawers & Modals
  const [pinDrawerOpen, setPinDrawerOpen] = useState<boolean>(false);
  const [consentOpen, setConsentOpen] = useState<boolean>(false);
  const [biometricConsented, setBiometricConsented] = useState<boolean>(false);
  const [pendingConsentAction, setPendingConsentAction] = useState<(() => void) | null>(null);
  const [byokOpen, setByokOpen] = useState<boolean>(false);
  const [byokKey, setByokKeyState] = useState<string | null>(() => readSessionByokKey());
  const [replyTrayOpen, setReplyTrayOpen] = useState<boolean>(false);
  const [hearingReplyDraft, setHearingReplyDraft] = useState<string>('');

  // Live Engine & Translation State
  const [engineState, setEngineState] = useState<EngineSessionSnapshot>(INITIAL_ENGINE_SNAPSHOT);
  const [translatedCaption, setTranslatedCaption] = useState<string>('');
  const [translationOrigin, setTranslationOrigin] = useState<'idle' | 'live_api' | 'offline_fallback'>('idle');
  const [usageSummary, setUsageSummary] = useState<UsageSummary>({
    mode: byokKey ? 'byok' : 'demo',
    available: false,
    signSpeakKeyConfigured: false,
    liveSessionSeconds: 0,
    demoWindow: { dailyCapCr: 64, dailyUsedCr: 0, ipCapCr: 10, ipUsedCr: 0, activeSessions: 0, maxSessions: 2 },
    accountRolling30d: { inputSecondsUsed: 0, inputSecondsCap: 36000, creditsUsed: 0, creditsBudget: 400 },
  });
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState<string>('');
  const [politeAnnouncement, setPoliteAnnouncement] = useState<string>('');

  // Refs for webcam, hearing mic, PDF files, debounce timers, and live state snapshots
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const gazeAbortRef = useRef<AbortController | null>(null);
  const pdfFilesRef = useRef<Map<string, File>>(new Map());
  const pinRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoBurstActiveRef = useRef<boolean>(false);
  const translationCacheRef = useRef<Map<string, { text: string; origin: 'live_api' | 'offline_fallback' }>>(
    new Map(),
  );
  const storageWarnedRef = useRef<boolean>(false);

  const exhibitsRef = useRef(exhibits);
  exhibitsRef.current = exhibits;
  const activeExhibitIdRef = useRef(activeExhibitId);
  activeExhibitIdRef.current = activeExhibitId;
  const activePinIdRef = useRef(activePinId);
  activePinIdRef.current = activePinId;
  const stageModeRef = useRef<StageMode>(stageMode);
  stageModeRef.current = stageMode;
  const enginePhaseRef = useRef<EngineSessionSnapshot['phase']>(engineState.phase);
  enginePhaseRef.current = engineState.phase;
  const biometricConsentedRef = useRef<boolean>(biometricConsented);
  biometricConsentedRef.current = biometricConsented;
  const activeSessionModalitiesRef = useRef<Array<'slr' | 'slg' | 'asr'>>([]);

  // Derived active exhibit & active pin
  const activeExhibit = useMemo(
    () => exhibits.find((e) => e.id === activeExhibitId) ?? exhibits[0]!,
    [exhibits, activeExhibitId],
  );

  const activePin = useMemo(
    () => activeExhibit.pins.find((p) => p.id === activePinId) ?? activeExhibit.pins[0]!,
    [activeExhibit, activePinId],
  );

  // Deterministic EULA §5.1 / Terms §3.5 Guardrail Check on full exhibit + uploaded PDF/SVG text
  const guardrail: GuardrailResult = useMemo(() => {
    const corpus = [
      activeExhibit.title,
      activeExhibit.subtitle,
      activeExhibit.extractedText ?? '',
      ...activeExhibit.glossary,
      ...activeExhibit.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...p.glossaryTerms]),
    ];
    return evaluateSafetyGuardrail(corpus);
  }, [activeExhibit]);

  const guardrailBlockedRef = useRef(guardrail.blocked);
  guardrailBlockedRef.current = guardrail.blocked;

  const activeGlossaryHint = useMemo(() => {
    const merged = extractDomainGlossary(
      [
        activeExhibit.title,
        activePin.title,
        activePin.summary,
        ...activePin.glossaryTerms,
      ],
      activeExhibit.glossary,
    );
    return formatGlossaryHint(merged, 450);
  }, [activeExhibit, activePin]);

  // Cleanup debounce timers and local media streams on unmount
  useEffect(() => {
    return () => {
      if (pinRenderTimerRef.current) clearTimeout(pinRenderTimerRef.current);
      if (undoBurstTimerRef.current) clearTimeout(undoBurstTimerRef.current);
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Apply root visual preference attributes
  useEffect(() => {
    document.documentElement.dataset.contrast = contrastMode;
    document.documentElement.dataset.captionScale = String(captionScale);
  }, [contrastMode, captionScale]);

  // Update document title cleanly on exhibit switch (colon format matching index.html)
  useEffect(() => {
    document.title = `${activeExhibit.shortLabel}: Sightline Spatial ASL Studio`;
  }, [activeExhibit.shortLabel]);

  // Persist custom exhibits only (never API keys or raw biometric video)
  useEffect(() => {
    const ok = persistCustomExhibits(exhibits);
    if (!ok && !storageWarnedRef.current) {
      storageWarnedRef.current = true;
      setPoliteAnnouncement(
        'Browser storage is full; large uploaded exhibits remain available for this session.',
      );
    }
  }, [exhibits]);

  // Fetch usage telemetry when BYOK opens or changes
  const refreshUsageSummary = useCallback(async (overrideKey?: string | null) => {
    const key = overrideKey !== undefined ? overrideKey : byokKey;
    const summary = await getSightlineEngine().fetchUsageSummary(key);
    setUsageSummary(summary);
  }, [byokKey]);

  useEffect(() => {
    void refreshUsageSummary();
  }, [refreshUsageSummary]);

  // Active caption segments:
  // - In Explore mode, strictly display activePin.signingScript (or explicit hearing reply) so background
  //   sample SLR deltas (e.g. "Thank you.") never overwrite the spatial pin caption.
  // - In Bidirectional mode, show live IRIS 5 SLR/Gaze segments with synthetic built-in IDs sanitized.
  const activeSegments: TranscriptSegment[] = useMemo(() => {
    if (stageMode === 'explore') {
      const hearingReplySegments = engineState.segments.filter(
        (seg) => seg.source === 'asr_realtime',
      );
      if (hearingReplySegments.length > 0) {
        return hearingReplySegments;
      }
      return [
        {
          id: `seg_pin_${activePin.id}`,
          text: activePin.signingScript,
          state: 'final',
          source: 'avatar_script',
          feedbackEligible: false,
        },
      ];
    }

    if (engineState.segments.length > 0) {
      return engineState.segments.map((seg) =>
        SYNTHETIC_SAMPLE_SEG_RE.test(seg.id) && engineState.sessionOrigin !== 'live_api'
          ? { ...seg, feedbackEligible: false }
          : seg,
      );
    }
    return [
      {
        id: `seg_pin_${activePin.id}`,
        text: activePin.signingScript,
        state: 'final',
        source: 'avatar_script',
        feedbackEligible: false,
      },
    ];
  }, [stageMode, engineState.segments, engineState.sessionOrigin, activePin]);

  const activeCaptionText = useMemo(
    () => activeSegments.map((s) => s.text).join(' ').trim(),
    [activeSegments],
  );

  // Free $0.00 multilingual translation whenever caption or language changes (gated by Terms §3.5 + client cache)
  useEffect(() => {
    if (targetLanguage === 'en' || !activeCaptionText || guardrail.blocked) {
      setTranslatedCaption('');
      setTranslationOrigin('idle');
      return;
    }

    const cacheKey = `${targetLanguage}::${activeCaptionText}`;
    const cached = translationCacheRef.current.get(cacheKey);
    if (cached) {
      setTranslatedCaption(cached.text);
      setTranslationOrigin(cached.origin);
      return;
    }

    let cancelled = false;
    const offlineHit = OFFLINE_TRANSLATIONS[activePin.id]?.[targetLanguage];
    if (offlineHit && activeCaptionText === activePin.signingScript) {
      setTranslatedCaption(offlineHit);
      setTranslationOrigin('offline_fallback');
    }

    void getSightlineEngine()
      .translateText({ text: activeCaptionText, targetLanguage, byokKey })
      .then((result) => {
        if (cancelled) return;
        if (result.origin === 'live_api' && result.text) {
          translationCacheRef.current.set(cacheKey, { text: result.text, origin: 'live_api' });
          setTranslatedCaption(result.text);
          setTranslationOrigin('live_api');
        } else if (offlineHit) {
          translationCacheRef.current.set(cacheKey, { text: offlineHit, origin: 'offline_fallback' });
          setTranslatedCaption(offlineHit);
          setTranslationOrigin('offline_fallback');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeCaptionText,
    activePin.id,
    activePin.signingScript,
    targetLanguage,
    byokKey,
    guardrail.blocked,
  ]);

  // Push history helper for command-pattern Undo/Redo
  const pushCurrentSnapshot = useCallback(() => {
    setPast((prevPast) => [
      ...prevPast.slice(-24),
      {
        exhibits: cloneExhibits(exhibitsRef.current),
        activeExhibitId: activeExhibitIdRef.current,
        activePinId: activePinIdRef.current,
      },
    ]);
    setFuture([]);
  }, []);

  const commitExhibitMutation = useCallback(
    (mutator: (prev: ExhibitAsset[]) => ExhibitAsset[], nextExhibitId?: string, nextPinId?: string) => {
      if (undoBurstTimerRef.current) {
        clearTimeout(undoBurstTimerRef.current);
        undoBurstTimerRef.current = null;
      }
      undoBurstActiveRef.current = false;
      pushCurrentSnapshot();
      setExhibits(mutator);
      if (nextExhibitId) setActiveExhibitId(nextExhibitId);
      if (nextPinId) setActivePinId(nextPinId);
    },
    [pushCurrentSnapshot],
  );

  const undo = useCallback(() => {
    if (undoBurstTimerRef.current) {
      clearTimeout(undoBurstTimerRef.current);
      undoBurstTimerRef.current = null;
    }
    undoBurstActiveRef.current = false;

    setPast((prevPast) => {
      const last = prevPast[prevPast.length - 1];
      if (!last) return prevPast;
      setFuture((prevFuture) => [
        {
          exhibits: cloneExhibits(exhibitsRef.current),
          activeExhibitId: activeExhibitIdRef.current,
          activePinId: activePinIdRef.current,
        },
        ...prevFuture.slice(0, 24),
      ]);
      setExhibits(last.exhibits);
      setActiveExhibitId(last.activeExhibitId);
      setActivePinId(last.activePinId);
      setPoliteAnnouncement('Undid last exhibit edit.');
      return prevPast.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      const next = prevFuture[0];
      if (!next) return prevFuture;
      setPast((prevPast) => [
        ...prevPast.slice(-24),
        {
          exhibits: cloneExhibits(exhibitsRef.current),
          activeExhibitId: activeExhibitIdRef.current,
          activePinId: activePinIdRef.current,
        },
      ]);
      setExhibits(next.exhibits);
      setActiveExhibitId(next.activeExhibitId);
      setActivePinId(next.activePinId);
      setPoliteAnnouncement('Redid exhibit edit.');
      return prevFuture.slice(1);
    });
  }, []);

  const resetActiveExhibit = useCallback(() => {
    const builtin = BUILTIN_EXHIBITS.find((b) => b.id === activeExhibit.id);
    if (!builtin) return;
    const fresh = cloneExhibits([builtin])[0]!;
    commitExhibitMutation(
      (prev) => prev.map((e) => (e.id === builtin.id ? fresh : e)),
      builtin.id,
      fresh.pins[0]?.id,
    );
    setPoliteAnnouncement(`Reset ${builtin.shortLabel} to default spatial pins.`);
  }, [activeExhibit.id, commitExhibitMutation]);

  const selectExhibit = useCallback(
    (exhibitId: string) => {
      const target = exhibits.find((e) => e.id === exhibitId);
      if (!target) return;
      if (pinRenderTimerRef.current) {
        clearTimeout(pinRenderTimerRef.current);
        pinRenderTimerRef.current = null;
      }
      setActiveExhibitId(target.id);
      setActivePinId(target.pins[1]?.id ?? target.pins[0]!.id);
      setAddPinMode(false);
      setEngineState((prev) => ({ ...prev, segments: [], activeKaraokeWordIndex: -1 }));
      setPoliteAnnouncement(`Switched to ${target.title}.`);
    },
    [exhibits],
  );

  // Pin selection: allow live SLG barge-in on admitted | active with 350ms debounce & no double slg.cancel
  const selectPin = useCallback(
    (pinId: string) => {
      const target = activeExhibit.pins.find((p) => p.id === pinId);
      if (!target) return;
      setActivePinId(target.id);
      setPoliteAnnouncement(`Pin ${target.index}: ${target.title}`);

      const canRenderLive =
        (engineState.phase === 'admitted' || engineState.phase === 'active') &&
        !guardrail.blocked;

      if (canRenderLive) {
        if (pinRenderTimerRef.current) {
          clearTimeout(pinRenderTimerRef.current);
        }
        setEngineState((prev) => ({
          ...prev,
          slgState: 'signing',
          segments: [
            {
              id: `seg_pin_${target.id}`,
              text: target.signingScript,
              state: 'final',
              source: 'avatar_script',
              feedbackEligible: false,
            },
          ],
        }));

        pinRenderTimerRef.current = setTimeout(() => {
          pinRenderTimerRef.current = null;
          if (guardrailBlockedRef.current) return;
          void getSightlineEngine().renderAvatarScript(target.signingScript);
        }, PIN_RENDER_DEBOUNCE_MS);
      }
    },
    [activeExhibit.pins, engineState.phase, guardrail.blocked],
  );

  const cyclePin = useCallback(
    (delta: 1 | -1) => {
      const idx = activeExhibit.pins.findIndex((p) => p.id === activePin.id);
      if (idx < 0 || activeExhibit.pins.length === 0) return;
      const next = activeExhibit.pins[(idx + delta + activeExhibit.pins.length) % activeExhibit.pins.length];
      if (next) selectPin(next.id);
    },
    [activeExhibit.pins, activePin.id, selectPin],
  );

  // Keyboard shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, and ArrowLeft/ArrowRight pin cycling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (pinDrawerOpen || consentOpen || byokOpen) return;
      if (targetEl?.closest('[role="tablist"], [role="menu"], dialog[open]')) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        cyclePin(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        cyclePin(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, cyclePin, pinDrawerOpen, consentOpen, byokOpen]);

  // Pin CRUD operations (with debounced Undo bursts for rapid typing)
  const createPinAt = useCallback(
    (x: number, y: number) => {
      const clampedX = Math.min(0.94, Math.max(0.06, Math.round(x * 1000) / 1000));
      const clampedY = Math.min(0.94, Math.max(0.06, Math.round(y * 1000) / 1000));
      const nextIndex = activeExhibit.pins.length + 1;
      const newPin: SpatialPin = {
        id: `pin_custom_${Date.now()}`,
        index: nextIndex,
        x: clampedX,
        y: clampedY,
        radius: 0.13,
        title: `Pin ${nextIndex} Callout`,
        summary: 'Add a concise explanation or sign directly in ASL to attach a verified Deaf-authored note.',
        signingScript: `Spatial focus point ${nextIndex} on ${activeExhibit.shortLabel}.`,
        glossaryTerms: [],
        annotations: [],
      };
      commitExhibitMutation(
        (prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id ? { ...e, pins: [...e.pins, newPin] } : e,
          ),
        activeExhibit.id,
        newPin.id,
      );
      setAddPinMode(false);
      setPinDrawerOpen(true);
      setPoliteAnnouncement(`Created pin ${nextIndex}.`);
    },
    [activeExhibit, commitExhibitMutation],
  );

  const updatePin = useCallback(
    (
      pinId: string,
      patch: Partial<SpatialPin>,
      recordHistory: boolean | 'debounced' = true,
    ) => {
      const apply = (prev: ExhibitAsset[]) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) => (p.id === pinId ? { ...p, ...patch } : p)),
              }
            : e,
        );

      if (recordHistory === 'debounced') {
        if (!undoBurstActiveRef.current) {
          pushCurrentSnapshot();
          undoBurstActiveRef.current = true;
        }
        if (undoBurstTimerRef.current) clearTimeout(undoBurstTimerRef.current);
        undoBurstTimerRef.current = setTimeout(() => {
          undoBurstActiveRef.current = false;
          undoBurstTimerRef.current = null;
        }, UNDO_BURST_DEBOUNCE_MS);
        setExhibits(apply);
        return;
      }

      if (recordHistory) commitExhibitMutation(apply);
      else setExhibits(apply);
    },
    [activeExhibit.id, commitExhibitMutation, pushCurrentSnapshot],
  );

  const deletePin = useCallback(
    (pinId: string) => {
      if (activeExhibit.pins.length <= 1) return;
      const remaining = activeExhibit.pins
        .filter((p) => p.id !== pinId)
        .map((p, idx) => ({ ...p, index: idx + 1 }));
      commitExhibitMutation(
        (prev) => prev.map((e) => (e.id === activeExhibit.id ? { ...e, pins: remaining } : e)),
        activeExhibit.id,
        remaining[0]!.id,
      );
      setPoliteAnnouncement('Deleted spatial pin.');
    },
    [activeExhibit, commitExhibitMutation],
  );

  const setPinManualAnchor = useCallback(
    (anchor: AvatarAnchor | null, commit = false) => {
      updatePin(activePin.id, { manualAvatarAnchor: anchor }, commit);
    },
    [activePin.id, updatePin],
  );

  // Glossary CRUD
  const addGlossaryTerm = useCallback(
    (term: string) => {
      const clean = term.trim();
      if (!clean || activeExhibit.glossary.includes(clean)) return;
      commitExhibitMutation((prev) =>
        prev.map((e) => (e.id === activeExhibit.id ? { ...e, glossary: [...e.glossary, clean] } : e)),
      );
      getSightlineEngine().updateAsrHint(formatGlossaryHint([...activeExhibit.glossary, clean]));
    },
    [activeExhibit, commitExhibitMutation],
  );

  const removeGlossaryTerm = useCallback(
    (term: string) => {
      const next = activeExhibit.glossary.filter((t) => t !== term);
      commitExhibitMutation((prev) =>
        prev.map((e) => (e.id === activeExhibit.id ? { ...e, glossary: next } : e)),
      );
      getSightlineEngine().updateAsrHint(formatGlossaryHint(next));
    },
    [activeExhibit, commitExhibitMutation],
  );

  // Custom Slide / PDF / Image Upload (stores full extractedText for §3.5 scan + PDF page metadata)
  const importCustomArtifact = useCallback(
    async (file: File) => {
      try {
        const loader = loadCustomArtifactFile as unknown as CustomArtifactLoaderWithPage;
        const loaded = await loader(file, 1);
        const fullExtractedText = (loaded.extractedText || loaded.title).slice(
          0,
          MAX_STORED_EXTRACTED_TEXT,
        );
        const extractedGlossary = extractDomainGlossary([loaded.title, fullExtractedText]);
        const exhibitId = `custom_${Date.now()}`;
        const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        const pageCount = loaded.pageCount ?? 1;
        const currentPage = loaded.currentPage ?? loaded.selectedPage ?? 1;

        if (isPdf) {
          pdfFilesRef.current.set(exhibitId, file);
        }

        const newPin: SpatialPin = {
          id: `pin_upload_${Date.now()}`,
          index: 1,
          x: 0.34,
          y: 0.44,
          radius: 0.14,
          title: `${loaded.shortLabel} Overview`,
          summary:
            fullExtractedText.slice(0, 220) ||
            'Click anywhere on your uploaded diagram to place spatial pins and attach ASL annotations.',
          signingScript: `${loaded.title}. Select or place spatial pins to anchor transparent ASL explanations.`,
          glossaryTerms: extractedGlossary.slice(0, 6),
          annotations: [],
        };

        const newExhibit: ExhibitAsset = {
          id: exhibitId,
          shortLabel: loaded.shortLabel,
          title: loaded.title,
          subtitle: 'Custom uploaded artifact with spatial ASL pins and editable domain glossary.',
          sourceKind: 'custom',
          plateImage: loaded.dataUrl,
          plateAlt: `Uploaded diagram: ${loaded.title}`,
          aspectWidth: loaded.aspectWidth,
          aspectHeight: loaded.aspectHeight,
          extractedText: fullExtractedText,
          pageCount,
          currentPage,
          sampleVideo: BUILTIN_EXHIBITS[0]!.sampleVideo,
          sampleLabel: 'Sample 18s PD ASL Clip',
          attribution: {
            author: 'User-Uploaded Artifact',
            license: 'Local browser workspace',
            date: new Date().toISOString().slice(0, 10),
          },
          glossary: extractedGlossary.length > 0 ? extractedGlossary : [loaded.shortLabel],
          pins: [newPin],
        };

        commitExhibitMutation((prev) => [...prev, newExhibit], newExhibit.id, newPin.id);
        setPoliteAnnouncement(
          pageCount > 1
            ? `Uploaded ${loaded.title} (${pageCount} pages, ${extractedGlossary.length} glossary terms).`
            : `Uploaded ${loaded.title} with ${extractedGlossary.length} extracted glossary terms.`,
        );
      } catch (err) {
        setAssertiveAnnouncement(
          err instanceof Error ? `Could not load file: ${err.message}` : 'Could not load uploaded file.',
        );
      }
    },
    [commitExhibitMutation],
  );

  // Multi-page PDF page stepper
  const selectPdfPage = useCallback(
    async (nextPage: number) => {
      const total = activeExhibit.pageCount ?? 1;
      if (total <= 1) return;
      const clampedPage = Math.min(total, Math.max(1, Math.round(nextPage)));
      if (clampedPage === (activeExhibit.currentPage ?? 1)) return;

      const file = pdfFilesRef.current.get(activeExhibit.id);
      if (!file) {
        setExhibits((prev) =>
          prev.map((e) => (e.id === activeExhibit.id ? { ...e, currentPage: clampedPage } : e)),
        );
        setPoliteAnnouncement(`Switched to page ${clampedPage} of ${total}.`);
        return;
      }

      try {
        const loader = loadCustomArtifactFile as unknown as CustomArtifactLoaderWithPage;
        const loaded = await loader(file, clampedPage);
        const pageText = (loaded.extractedText || '').slice(0, MAX_STORED_EXTRACTED_TEXT);
        setExhibits((prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id
              ? {
                  ...e,
                  plateImage: loaded.dataUrl,
                  aspectWidth: loaded.aspectWidth,
                  aspectHeight: loaded.aspectHeight,
                  extractedText: pageText || e.extractedText,
                  pageCount: loaded.pageCount ?? total,
                  currentPage: clampedPage,
                }
              : e,
          ),
        );
        setPoliteAnnouncement(`Loaded page ${clampedPage} of ${loaded.pageCount ?? total}.`);
      } catch (err) {
        setAssertiveAnnouncement(
          err instanceof Error ? `Could not render page ${clampedPage}: ${err.message}` : `Could not render page ${clampedPage}.`,
        );
      }
    },
    [activeExhibit.id, activeExhibit.pageCount, activeExhibit.currentPage],
  );

  // Webcam & Hearing Mic Management (webcam always gated behind explicit ConsentSheet!)
  const stopWebcam = useCallback(() => {
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
    }
  }, []);

  const stopHearingMic = useCallback(async () => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setMicActive(false);
    const engine = getSightlineEngine();
    await engine.attachAudioTrack?.(null);
    engine.setAsrMuted(true);
    setEngineState((prev) => ({ ...prev, asrMuted: true }));
  }, []);

  // Live IRIS 5 Session Lifecycle
  const startLiveSession = useCallback(
    async (
      overrideSource?: VideoSourceMode,
      overrideStageMode?: StageMode,
      options?: { forceIncludeAsr?: boolean },
    ) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${guardrail.policyClause}.`,
        );
        return;
      }

      const targetMode = overrideStageMode ?? stageModeRef.current;
      const source = overrideSource ?? videoSource;
      if (targetMode === 'bidirectional' && source === 'webcam' && !biometricConsentedRef.current) {
        setPendingConsentAction(() => () => {
          void startLiveSession('webcam', 'bidirectional', options);
        });
        setConsentOpen(true);
        return;
      }

      const localSampleSegments: TranscriptSegment[] = (
        activeExhibit.sampleSegments ?? [
          {
            id: `seg_local_${Date.now()}`,
            text: activeExhibit.sampleDraftText ?? activePin.signingScript,
            state: 'final',
            source: 'slr_realtime',
            feedbackEligible: false,
            startSec: 0,
            endSec: 4.2,
          },
        ]
      ).map((seg) => ({ ...seg, feedbackEligible: false }));

      // Explore mode mints SLG-only ['slg'] (or ['slg', 'asr'] when mic active);
      // Bidirectional Ask in ASL upgrades cleanly to ['slr', 'slg'] (or ['slr', 'slg', 'asr']).
      const liveAudioTrack = micStreamRef.current?.getAudioTracks()[0] ?? null;
      const activeModalities = computeRealtimeModalities(
        targetMode,
        Boolean(liveAudioTrack),
        Boolean(options?.forceIncludeAsr),
      );

      activeSessionModalitiesRef.current = activeModalities;

      if (targetMode === 'explore') {
        setEngineState((prev) => ({
          ...prev,
          segments: prev.segments.filter(
            (seg) => seg.source !== 'slr_realtime' && seg.source !== 'slr_batch',
          ),
        }));
      }

      await getSightlineEngine().startRealtimeSession(
        {
          avatar: avatarSubject,
          slgBackground: slgBacking,
          stageBgHex: contrastMode === 'theater' ? '#000000' : '#272729',
          asrHint: activeGlossaryHint,
          initialScript: activePin.signingScript,
          videoSource: source,
          sampleVideoUrl: activeExhibit.sampleVideo,
          sampleVideoCrop: activeExhibit.id === 'noaa-lightning' ? 'noaa' : 'center',
          webcamStream:
            targetMode === 'bidirectional' && source === 'webcam' ? webcamStreamRef.current : null,
          audioTrack: liveAudioTrack,
          byokKey,
          modalities: activeModalities,
        },
        {
          onState: (patch) => {
            // Live asr.transcript.done -> slg.render is owned strictly by live-adapter.ts (P1-3)
            setEngineState((prev) =>
              mergeEngineStatePatch(prev, patch, targetMode, localSampleSegments),
            );
          },
        },
      );

      if (liveAudioTrack) {
        setEngineState((prev) => ({ ...prev, asrMuted: false }));
      }

      setPoliteAnnouncement('Spatial ASL stage session updated.');
    },
    [
      guardrail,
      videoSource,
      activeExhibit,
      activePin.signingScript,
      avatarSubject,
      slgBacking,
      contrastMode,
      activeGlossaryHint,
      byokKey,
    ],
  );

  const toggleHearingMic = useCallback(async () => {
    if (micActive) {
      await stopHearingMic();
      setPoliteAnnouncement('Hearing microphone muted.');
      return;
    }
    if (guardrail.blocked) {
      setAssertiveAnnouncement(
        `${guardrail.title ?? 'Blocked domain'}: Live ASR microphone blocked under ${guardrail.policyClause}.`,
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const audioTrack = stream.getAudioTracks()[0] ?? null;
      if (!audioTrack) {
        stream.getTracks().forEach((t) => t.stop());
        setAssertiveAnnouncement('No audio track returned by microphone.');
        return;
      }
      micStreamRef.current = stream;
      setMicActive(true);
      const engine = getSightlineEngine();
      await enableHearingMicWithUpgrade({
        audioTrack,
        phase: enginePhaseRef.current,
        activeModalities: activeSessionModalitiesRef.current,
        startOrUpgradeSessionWithAsr: () =>
          startLiveSession(undefined, undefined, { forceIncludeAsr: true }),
        attachAudioTrack: (track) => engine.attachAudioTrack?.(track),
        setAsrMuted: (muted) => engine.setAsrMuted(muted),
      });
      setEngineState((prev) => ({ ...prev, asrMuted: false }));
      setPoliteAnnouncement('Hearing microphone active for Sign-Speak ASR.');
    } catch {
      setAssertiveAnnouncement('Microphone access unavailable. You can still type a hearing reply below.');
    }
  }, [micActive, stopHearingMic, guardrail, startLiveSession]);

  const requestWebcamSource = useCallback(async () => {
    const startCam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
          audio: false,
        });
        webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setVideoSource('webcam');
        setStageMode('bidirectional');
        const videoTrack = stream.getVideoTracks()[0] ?? null;
        if (engineState.sessionOrigin === 'live_api') {
          if (activeSessionModalitiesRef.current.includes('slr')) {
            await getSightlineEngine().replaceVideoTrack?.(videoTrack);
          } else {
            await startLiveSession('webcam', 'bidirectional');
          }
        }
        setPoliteAnnouncement('Webcam ready at 640 by 480.');
      } catch {
        setAssertiveAnnouncement('Camera access unavailable. Switched to zero-biometric Public Domain 18s sample.');
        setVideoSource('sample');
        setStageMode('bidirectional');
      }
    };

    if (!biometricConsentedRef.current) {
      setPendingConsentAction(() => startCam);
      setConsentOpen(true);
      return;
    }
    await startCam();
  }, [engineState.sessionOrigin, startLiveSession]);

  const confirmBiometricConsent = useCallback(() => {
    biometricConsentedRef.current = true;
    setBiometricConsented(true);
    setConsentOpen(false);
    const fn = pendingConsentAction;
    setPendingConsentAction(null);
    if (fn) fn();
  }, [pendingConsentAction]);

  const chooseZeroBiometricSample = useCallback(() => {
    setConsentOpen(false);
    setPendingConsentAction(null);
    stopWebcam();
    setVideoSource('sample');
    setStageMode('bidirectional');
    if (engineState.sessionOrigin === 'live_api') {
      if (activeSessionModalitiesRef.current.includes('slr')) {
        void getSightlineEngine().replaceVideoTrack?.(null, activeExhibit.sampleVideo);
      } else {
        void startLiveSession('sample', 'bidirectional');
      }
    }
    setPoliteAnnouncement('Switched to zero-biometric Public Domain 18-second ASL sample.');
  }, [stopWebcam, engineState.sessionOrigin, activeExhibit.sampleVideo, startLiveSession]);

  // Manual Push-to-Sign SLR controls (when SAD beta degrades or user overrides)
  const startManualSigning = useCallback(async () => {
    if (guardrail.blocked) return;
    setManualSigningActive(true);
    await getSightlineEngine().startManualSigning?.();
    setEngineState((prev) => ({ ...prev, sadState: 'signing' }));
    setPoliteAnnouncement('Manual ASL signing capture started.');
  }, [guardrail.blocked]);

  const stopManualSigning = useCallback(async () => {
    setManualSigningActive(false);
    await getSightlineEngine().stopManualSigning?.();
    setEngineState((prev) => ({ ...prev, sadState: 'idle' }));
    setPoliteAnnouncement('Finished manual ASL signing capture.');
  }, []);

  const endLiveSession = useCallback(async () => {
    if (pinRenderTimerRef.current) {
      clearTimeout(pinRenderTimerRef.current);
      pinRenderTimerRef.current = null;
    }
    activeSessionModalitiesRef.current = [];
    setManualSigningActive(false);
    await getSightlineEngine().stopRealtimeSession();
    stopWebcam();
    await stopHearingMic();
    setEngineState(INITIAL_ENGINE_SNAPSHOT);
    setPoliteAnnouncement('Live session ended.');
  }, [stopWebcam, stopHearingMic]);

  // Bidirectional Ask in ASL entry (zero-biometric sample by default, webcam optional via consent)
  // Cleanly upgrades an Explore SLG-only session to ['slr', 'slg'] + sample/webcam playback.
  const openAskInAsl = useCallback(
    async (source: VideoSourceMode) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      if (source === 'webcam') {
        await requestWebcamSource();
        return;
      }
      stopWebcam();
      setVideoSource('sample');
      setStageMode('bidirectional');
      const sessionRunning =
        engineState.phase === 'active' ||
        engineState.phase === 'admitted' ||
        engineState.phase === 'connecting' ||
        engineState.phase === 'minting' ||
        engineState.phase === 'waiting';
      const hasSlr = activeSessionModalitiesRef.current.includes('slr');
      if (!sessionRunning || !hasSlr) {
        await startLiveSession('sample', 'bidirectional');
      }
    },
    [guardrail, requestWebcamSource, stopWebcam, engineState.phase, startLiveSession],
  );

  // Dual-Pass Editorial Pipeline: prefer live activeSegments over static sampleDraftText
  const triggerGazeRefinement = useCallback(async () => {
    if (guardrail.blocked) {
      setAssertiveAnnouncement('Cannot run IRIS 5 Gaze while banned-domain guardrail is active.');
      return;
    }

    gazeAbortRef.current?.abort();
    const controller = new AbortController();
    gazeAbortRef.current = controller;

    const liveSlrText = activeSegments
      .filter((s) => s.source === 'slr_realtime' || s.source === 'slr_batch')
      .map((s) => s.text)
      .join(' ')
      .trim();

    const glanceDraft =
      (engineState.sessionOrigin === 'live_api' && liveSlrText) ||
      activeExhibit.sampleDraftText ||
      liveSlrText ||
      activePin.signingScript;

    const annotationId = `ann_${Date.now()}`;
    const pendingAnnotation: PinAnnotation = {
      id: annotationId,
      createdAt: new Date().toISOString(),
      glanceText: glanceDraft,
      activeText: glanceDraft,
      status: 'refining',
      segments: activeSegments,
    };

    updatePin(activePin.id, { annotations: [pendingAnnotation, ...activePin.annotations] }, false);
    setPoliteAnnouncement('Refining ASL transcript with IRIS 5 Gaze in the background.');

    try {
      const result = await getSightlineEngine().refineWithGaze({
        sampleVideoUrl: activeExhibit.sampleVideo,
        hint: activeGlossaryHint,
        byokKey,
        fallbackDraft: glanceDraft,
        fallbackRefined: activeExhibit.sampleRefinedText,
        signal: controller.signal,
      });

      const diffTokens = computeWordDiff(glanceDraft, result.text);
      const completed: PinAnnotation = {
        ...pendingAnnotation,
        gazeJobId: result.jobId,
        gazeText: result.text,
        diffTokens,
        status: 'gaze_ready',
        sourceOrigin: result.origin,
        segments: result.segments.length > 0 ? result.segments : pendingAnnotation.segments,
      };

      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) =>
                  p.id === activePin.id
                    ? {
                        ...p,
                        annotations: p.annotations.map((a) => (a.id === annotationId ? completed : a)),
                      }
                    : p,
                ),
              }
            : e,
        ),
      );
      setEngineState((prev) => ({
        ...prev,
        segments: result.segments.length > 0 ? result.segments : prev.segments,
      }));
      setPoliteAnnouncement(
        result.origin === 'live_api'
          ? 'Sign-Speak IRIS 5 Gaze refinement ready to review.'
          : 'Local offline editorial preview ready (Sign-Speak API not active).',
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPoliteAnnouncement('Canceled IRIS 5 Gaze refinement.');
      }
    }
  }, [
    guardrail.blocked,
    activeSegments,
    engineState.sessionOrigin,
    activeExhibit,
    activePin,
    activeGlossaryHint,
    byokKey,
    updatePin,
  ]);

  const cancelGazeRefinement = useCallback(
    (jobId?: string) => {
      gazeAbortRef.current?.abort();
      if (jobId) void getSightlineEngine().cancelGazeJob(jobId, byokKey);
    },
    [byokKey],
  );

  const acceptGazeAnnotation = useCallback(
    (annotationId: string) => {
      const ann = activePin.annotations.find((a) => a.id === annotationId);
      if (!ann || !ann.gazeText) return;
      commitExhibitMutation((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) =>
                  p.id === activePin.id
                    ? {
                        ...p,
                        signingScript: ann.gazeText!,
                        annotations: p.annotations.map((a) =>
                          a.id === annotationId ? { ...a, activeText: ann.gazeText!, status: 'gaze_accepted' } : a,
                        ),
                      }
                    : p,
                ),
              }
            : e,
        ),
      );
      setPoliteAnnouncement('Accepted IRIS 5 Gaze refined transcript.');
    },
    [activeExhibit.id, activePin, commitExhibitMutation],
  );

  const revertGazeAnnotation = useCallback(
    (annotationId: string) => {
      const ann = activePin.annotations.find((a) => a.id === annotationId);
      if (!ann) return;
      commitExhibitMutation((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) =>
                  p.id === activePin.id
                    ? {
                        ...p,
                        signingScript: ann.glanceText,
                        annotations: p.annotations.map((a) =>
                          a.id === annotationId ? { ...a, activeText: ann.glanceText, status: 'gaze_reverted' } : a,
                        ),
                      }
                    : p,
                ),
              }
            : e,
        ),
      );
      setPoliteAnnouncement('Reverted to live Glance draft.');
    },
    [activeExhibit.id, activePin, commitExhibitMutation],
  );

  const pinCurrentAnnotation = useCallback(() => {
    const latest = activePin.annotations[0];
    const text = latest?.gazeText ?? activeCaptionText;
    if (!text) return;
    const baseDraft = latest?.glanceText ?? activeCaptionText ?? activeExhibit.sampleDraftText ?? text;
    const pinned: PinAnnotation = {
      id: `ann_pinned_${Date.now()}`,
      createdAt: new Date().toISOString(),
      glanceText: baseDraft,
      gazeText: text,
      activeText: text,
      status: 'gaze_accepted',
      diffTokens: computeWordDiff(baseDraft, text),
      segments: activeSegments,
    };
    commitExhibitMutation((prev) =>
      prev.map((e) =>
        e.id === activeExhibit.id
          ? {
              ...e,
              pins: e.pins.map((p) =>
                p.id === activePin.id
                  ? { ...p, signingScript: text, annotations: [pinned, ...p.annotations] }
                  : p,
              ),
            }
          : e,
      ),
    );
    setPoliteAnnouncement(`Pinned ASL annotation to ${activePin.title}.`);
  }, [activeExhibit, activePin, activeCaptionText, activeSegments, commitExhibitMutation]);

  // Karaoke TTS Confirmation Playback (gated by Terms §3.5)
  const playKaraokeTts = useCallback(
    async (textOverride?: string) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Voice confirmation blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const text = (textOverride ?? activeCaptionText).trim();
      if (!text) return;
      setEngineState((prev) => ({ ...prev, isSpeakingTts: true, activeKaraokeWordIndex: 0 }));
      await getSightlineEngine().speakKaraoke({
        text,
        byokKey,
        onOrigin: (origin) => {
          setEngineState((prev) => ({ ...prev, ttsOrigin: origin }));
        },
        onWordIndex: (idx) => {
          setEngineState((prev) => ({ ...prev, activeKaraokeWordIndex: idx }));
        },
        onEnd: () => {
          setEngineState((prev) => ({
            ...prev,
            isSpeakingTts: false,
            ttsOrigin: 'idle',
            activeKaraokeWordIndex: -1,
          }));
        },
      });
    },
    [guardrail, activeCaptionText, byokKey],
  );

  const stopKaraokeTts = useCallback(() => {
    getSightlineEngine().stopKaraoke();
    setEngineState((prev) => ({
      ...prev,
      isSpeakingTts: false,
      ttsOrigin: 'idle',
      activeKaraokeWordIndex: -1,
    }));
  }, []);

  // Hearing Reply -> Spatial ASL Avatar Signing ONLY (never read hearing user's text backwards via TTS)
  const submitHearingReply = useCallback(
    async (replyText: string) => {
      const clean = replyText.trim();
      if (!clean) return;
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const check = evaluateSafetyGuardrail([clean]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return;
      }
      setHearingReplyDraft('');
      setReplyTrayOpen(false);
      await getSightlineEngine().renderAvatarScript(clean);
      setEngineState((prev) => ({
        ...prev,
        slgState: 'signing',
        segments: [
          {
            id: `seg_asr_${Date.now()}`,
            text: clean,
            state: 'final',
            source: 'asr_realtime',
            feedbackEligible: false,
          },
        ],
      }));
      setPoliteAnnouncement('Sent hearing reply to the spatial ASL avatar.');
    },
    [guardrail],
  );

  // 1-Tap POST /v1/feedback repair (strictly for eligible SLR seg_*; NEVER mutates exhibit activePin.signingScript)
  const submitSegmentFeedback = useCallback(
    async (segmentId: string, rating: 'good' | 'bad', correction?: string) => {
      const seg = activeSegments.find((s) => s.id === segmentId);
      if (!seg || !seg.feedbackEligible || (seg.source !== 'slr_realtime' && seg.source !== 'slr_batch')) {
        return false;
      }
      const trimmedCorrection = correction?.trim();
      if (trimmedCorrection) {
        const check = evaluateSafetyGuardrail([trimmedCorrection]);
        if (check.blocked) {
          setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
          return false;
        }
      }

      const result = await getSightlineEngine().sendFeedback({
        segmentId: seg.id,
        source: seg.source,
        rating,
        correction: trimmedCorrection || undefined,
        byokKey,
      });

      const nextText = trimmedCorrection || seg.text;
      setEngineState((prev) => ({
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === segmentId
            ? { ...s, text: nextText, feedbackSent: rating, feedbackOrigin: result.origin }
            : s,
        ),
      }));

      // Update matching annotation segment only (never overwrite docent activePin.signingScript)
      if (trimmedCorrection) {
        setExhibits((prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id
              ? {
                  ...e,
                  pins: e.pins.map((p) =>
                    p.id === activePin.id
                      ? {
                          ...p,
                          annotations: p.annotations.map((ann) =>
                            ann.segments.some((s) => s.id === segmentId)
                              ? {
                                  ...ann,
                                  activeText: trimmedCorrection,
                                  segments: ann.segments.map((s) =>
                                    s.id === segmentId
                                      ? { ...s, text: trimmedCorrection, feedbackSent: rating, feedbackOrigin: result.origin }
                                      : s,
                                  ),
                                }
                              : ann,
                          ),
                        }
                      : p,
                  ),
                }
              : e,
          ),
        );
      }

      if (result.ok && result.origin === 'live_api') {
        setPoliteAnnouncement(
          rating === 'good'
            ? 'Confirmed transcript accuracy via Sign-Speak feedback API.'
            : 'Saved correction and sent feedback via Sign-Speak API.',
        );
      } else {
        setPoliteAnnouncement(
          'Saved edit locally only (Sign-Speak API offline — feedback not transmitted).',
        );
      }
      return result.ok;
    },
    [activeSegments, byokKey, activeExhibit.id, activePin.id],
  );

  // BYOK Session-Only Save/Clear
  const saveByokKey = useCallback(
    (key: string | null) => {
      writeSessionByokKey(key);
      setByokKeyState(key);
      void refreshUsageSummary(key);
      setPoliteAnnouncement(key ? 'Saved session BYOK key.' : 'Cleared session BYOK key.');
    },
    [refreshUsageSummary],
  );

  // Cycle Helpers
  const cycleCaptionScale = useCallback(() => {
    const order: CaptionScale[] = [17, 22, 28, 32];
    setCaptionScale((prev) => order[(order.indexOf(prev) + 1) % order.length]!);
  }, []);

  const cycleAvatarScale = useCallback(() => {
    const order = [0.75, 1.0, 1.25];
    setAvatarScale((prev) => order[(order.indexOf(prev) + 1) % order.length]!);
  }, []);

  const cycleAvatarSubject = useCallback(() => {
    const order: AvatarSubjectId[] = ['v2-subject-1', 'v2-subject-2', 'v2-subject-3'];
    setAvatarSubject((prev) => order[(order.indexOf(prev) + 1) % order.length]!);
  }, []);

  const toggleContrastMode = useCallback(() => {
    setContrastMode((prev) => (prev === 'standard' ? 'theater' : 'standard'));
  }, []);

  const toggleSlgBacking = useCallback(() => {
    setSlgBacking((prev) => (prev === 'transparent' ? 'solid' : 'transparent'));
  }, []);

  return {
    exhibits,
    activeExhibit,
    activePin,
    activeSegments,
    activeCaptionText,
    translatedCaption,
    translationOrigin,
    activeGlossaryHint,
    guardrail,
    usageSummary,
    engineState,
    captionScale,
    contrastMode,
    targetLanguage,
    stageMode,
    videoSource,
    avatarSubject,
    avatarScale,
    slgBacking,
    dragAnchorEnabled,
    addPinMode,
    manualSigningActive,
    micActive,
    pinDrawerOpen,
    consentOpen,
    biometricConsented,
    byokOpen,
    byokKey,
    replyTrayOpen,
    hearingReplyDraft,
    webcamStream,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    assertiveAnnouncement,
    politeAnnouncement,

    setTargetLanguage,
    setStageMode,
    setDragAnchorEnabled,
    setAddPinMode,
    setPinDrawerOpen,
    setConsentOpen,
    setByokOpen,
    setReplyTrayOpen,
    setHearingReplyDraft,
    announcePolite: setPoliteAnnouncement,

    selectExhibit,
    selectPin,
    cyclePin,
    createPinAt,
    updatePin,
    deletePin,
    setPinManualAnchor,
    addGlossaryTerm,
    removeGlossaryTerm,
    importCustomArtifact,
    selectPdfPage,
    undo,
    redo,
    resetActiveExhibit,
    confirmBiometricConsent,
    chooseZeroBiometricSample,
    requestWebcamSource,
    toggleHearingMic,
    startManualSigning,
    stopManualSigning,
    startLiveSession,
    endLiveSession,
    openAskInAsl,
    triggerGazeRefinement,
    cancelGazeRefinement,
    acceptGazeAnnotation,
    revertGazeAnnotation,
    pinCurrentAnnotation,
    playKaraokeTts,
    stopKaraokeTts,
    submitHearingReply,
    submitSegmentFeedback,
    saveByokKey,
    refreshUsageSummary,
    cycleCaptionScale,
    cycleAvatarScale,
    cycleAvatarSubject,
    toggleContrastMode,
    toggleSlgBacking,
  };
}
