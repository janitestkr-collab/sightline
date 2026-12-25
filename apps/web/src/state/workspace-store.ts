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

interface HistorySnapshot {
  exhibits: ExhibitAsset[];
  activeExhibitId: string;
  activePinId: string;
}

function cloneExhibits(list: ExhibitAsset[]): ExhibitAsset[] {
  return structuredClone(list);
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

function persistCustomExhibits(exhibits: ExhibitAsset[]): void {
  try {
    const customs = exhibits.filter((e) => e.sourceKind === 'custom');
    window.localStorage.setItem(CUSTOM_EXHIBITS_STORAGE_KEY, JSON.stringify(customs));
  } catch {
    // Ignore storage quota restrictions
  }
}

const INITIAL_ENGINE_SNAPSHOT: EngineSessionSnapshot = {
  phase: 'idle',
  sessionOrigin: 'idle',
  queuePosition: null,
  sadState: 'idle',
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

export function useWorkspaceStore() {
  const [exhibits, setExhibits] = useState<ExhibitAsset[]>(() => [
    ...cloneExhibits(BUILTIN_EXHIBITS),
    ...loadStoredCustomExhibits(),
  ]);
  const [activeExhibitId, setActiveExhibitId] = useState<string>(BUILTIN_EXHIBITS[0]!.id);
  const [activePinId, setActivePinId] = useState<string>(BUILTIN_EXHIBITS[0]!.pins[1]!.id);

  // Command-pattern Undo / Redo stack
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

  // Webcam & Gaze Cancellation Refs
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const gazeAbortRef = useRef<AbortController | null>(null);

  // Derived active exhibit & active pin
  const activeExhibit = useMemo(
    () => exhibits.find((e) => e.id === activeExhibitId) ?? exhibits[0]!,
    [exhibits, activeExhibitId],
  );

  const activePin = useMemo(
    () => activeExhibit.pins.find((p) => p.id === activePinId) ?? activeExhibit.pins[0]!,
    [activeExhibit, activePinId],
  );

  // Deterministic EULA §5.1 / §3.5 Guardrail Check on active exhibit content
  const guardrail: GuardrailResult = useMemo(() => {
    const corpus = [
      activeExhibit.title,
      activeExhibit.subtitle,
      ...activeExhibit.glossary,
      ...activeExhibit.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...p.glossaryTerms]),
    ];
    return evaluateSafetyGuardrail(corpus);
  }, [activeExhibit]);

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

  // Apply root visual preference attributes
  useEffect(() => {
    document.documentElement.dataset.contrast = contrastMode;
    document.documentElement.dataset.captionScale = String(captionScale);
  }, [contrastMode, captionScale]);

  // Update document title cleanly on exhibit switch
  useEffect(() => {
    document.title = `${activeExhibit.shortLabel} — Sightline Spatial ASL Studio`;
  }, [activeExhibit.shortLabel]);

  // Persist custom exhibits only (never API keys or raw biometric video)
  useEffect(() => {
    persistCustomExhibits(exhibits);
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

  // Active caption segments: live IRIS 5 segments when present, otherwise active pin signing script / sample segments
  const activeSegments: TranscriptSegment[] = useMemo(() => {
    if (engineState.segments.length > 0) return engineState.segments;
    return [
      {
        id: `seg_pin_${activePin.id}`,
        text: activePin.signingScript,
        state: 'final',
        source: 'avatar_script',
        feedbackEligible: false,
      },
    ];
  }, [engineState.segments, activePin]);

  const activeCaptionText = useMemo(
    () => activeSegments.map((s) => s.text).join(' ').trim(),
    [activeSegments],
  );

  // Free $0.00 multilingual translation whenever caption or language changes
  useEffect(() => {
    if (targetLanguage === 'en' || !activeCaptionText) {
      setTranslatedCaption('');
      setTranslationOrigin('idle');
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
          setTranslatedCaption(result.text);
          setTranslationOrigin('live_api');
        } else if (offlineHit) {
          setTranslatedCaption(offlineHit);
          setTranslationOrigin('offline_fallback');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeCaptionText, activePin.id, activePin.signingScript, targetLanguage, byokKey]);

  // Push history helper for command-pattern Undo/Redo
  const commitExhibitMutation = useCallback(
    (mutator: (prev: ExhibitAsset[]) => ExhibitAsset[], nextExhibitId?: string, nextPinId?: string) => {
      setPast((prevPast) => [
        ...prevPast.slice(-24),
        { exhibits: cloneExhibits(exhibits), activeExhibitId, activePinId },
      ]);
      setFuture([]);
      setExhibits(mutator);
      if (nextExhibitId) setActiveExhibitId(nextExhibitId);
      if (nextPinId) setActivePinId(nextPinId);
    },
    [exhibits, activeExhibitId, activePinId],
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      const last = prevPast[prevPast.length - 1];
      if (!last) return prevPast;
      setFuture((prevFuture) => [
        { exhibits: cloneExhibits(exhibits), activeExhibitId, activePinId },
        ...prevFuture.slice(0, 24),
      ]);
      setExhibits(last.exhibits);
      setActiveExhibitId(last.activeExhibitId);
      setActivePinId(last.activePinId);
      setPoliteAnnouncement('Undid last exhibit edit.');
      return prevPast.slice(0, -1);
    });
  }, [exhibits, activeExhibitId, activePinId]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      const next = prevFuture[0];
      if (!next) return prevFuture;
      setPast((prevPast) => [
        ...prevPast.slice(-24),
        { exhibits: cloneExhibits(exhibits), activeExhibitId, activePinId },
      ]);
      setExhibits(next.exhibits);
      setActiveExhibitId(next.activeExhibitId);
      setActivePinId(next.activePinId);
      setPoliteAnnouncement('Redid exhibit edit.');
      return prevFuture.slice(1);
    });
  }, [exhibits, activeExhibitId, activePinId]);

  // Keyboard shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Arrow pin cycling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  const resetActiveExhibit = useCallback(() => {
    const builtin = BUILTIN_EXHIBITS.find((b) => b.id === activeExhibit.id);
    if (!builtin) return;
    commitExhibitMutation(
      (prev) => prev.map((e) => (e.id === builtin.id ? structuredClone(builtin) : e)),
      builtin.id,
      builtin.pins[0]?.id,
    );
    setPoliteAnnouncement(`Reset ${builtin.shortLabel} to default spatial pins.`);
  }, [activeExhibit.id, commitExhibitMutation]);

  const selectExhibit = useCallback(
    (exhibitId: string) => {
      const target = exhibits.find((e) => e.id === exhibitId);
      if (!target) return;
      setActiveExhibitId(target.id);
      setActivePinId(target.pins[1]?.id ?? target.pins[0]!.id);
      setAddPinMode(false);
      setEngineState((prev) => ({ ...prev, segments: [], activeKaraokeWordIndex: -1 }));
      setPoliteAnnouncement(`Switched to ${target.title}.`);
    },
    [exhibits],
  );

  const selectPin = useCallback(
    (pinId: string) => {
      const target = activeExhibit.pins.find((p) => p.id === pinId);
      if (!target) return;
      setActivePinId(target.id);
      setPoliteAnnouncement(`Pin ${target.index}: ${target.title}`);

      // Instant Pin Barge-In when live avatar is active (Stage 2 §3.2)
      if (engineState.phase === 'active') {
        const engine = getSightlineEngine();
        void engine.cancelAvatarSigning().then(() => engine.renderAvatarScript(target.signingScript));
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
      }
    },
    [activeExhibit.pins, engineState.phase],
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

  // Pin CRUD operations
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
    (pinId: string, patch: Partial<SpatialPin>, recordHistory = true) => {
      const apply = (prev: ExhibitAsset[]) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                pins: e.pins.map((p) => (p.id === pinId ? { ...p, ...patch } : p)),
              }
            : e,
        );
      if (recordHistory) commitExhibitMutation(apply);
      else setExhibits(apply);
    },
    [activeExhibit.id, commitExhibitMutation],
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
    (anchor: AvatarAnchor | null) => {
      updatePin(activePin.id, { manualAvatarAnchor: anchor }, false);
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

  // Custom Slide / PDF / Image Upload
  const importCustomArtifact = useCallback(
    async (file: File) => {
      try {
        const loaded = await loadCustomArtifactFile(file);
        const extractedGlossary = extractDomainGlossary([loaded.title, loaded.extractedText]);
        const newPin: SpatialPin = {
          id: `pin_upload_${Date.now()}`,
          index: 1,
          x: 0.34,
          y: 0.44,
          radius: 0.14,
          title: `${loaded.shortLabel} Overview`,
          summary:
            loaded.extractedText.slice(0, 220) ||
            'Click anywhere on your uploaded diagram to place spatial pins and attach ASL annotations.',
          signingScript: `${loaded.title}. Select or place spatial pins to anchor transparent ASL explanations.`,
          glossaryTerms: extractedGlossary.slice(0, 6),
          annotations: [],
        };
        const newExhibit: ExhibitAsset = {
          id: `custom_${Date.now()}`,
          shortLabel: loaded.shortLabel,
          title: loaded.title,
          subtitle: 'Custom uploaded artifact with spatial ASL pins and editable domain glossary.',
          sourceKind: 'custom',
          plateImage: loaded.dataUrl,
          plateAlt: `Uploaded diagram: ${loaded.title}`,
          aspectWidth: loaded.aspectWidth,
          aspectHeight: loaded.aspectHeight,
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
        commitExhibitMutation(
          (prev) => [...prev, newExhibit],
          newExhibit.id,
          newPin.id,
        );
        setPoliteAnnouncement(`Uploaded ${loaded.title} with ${extractedGlossary.length} extracted glossary terms.`);
      } catch (err) {
        setAssertiveAnnouncement(
          err instanceof Error ? `Could not load file: ${err.message}` : 'Could not load uploaded file.',
        );
      }
    },
    [commitExhibitMutation],
  );

  // Webcam Management (always gated behind explicit ConsentSheet!)
  const stopWebcam = useCallback(() => {
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
    }
  }, []);

  const requestWebcamSource = useCallback(async () => {
    const startCam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
          audio: false,
        });
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setVideoSource('webcam');
        setStageMode('bidirectional');
        setPoliteAnnouncement('Webcam ready at 640 by 480.');
      } catch {
        setAssertiveAnnouncement('Camera access unavailable. Switched to zero-biometric Public Domain 18s sample.');
        setVideoSource('sample');
        setStageMode('bidirectional');
      }
    };

    if (!biometricConsented) {
      setPendingConsentAction(() => startCam);
      setConsentOpen(true);
      return;
    }
    await startCam();
  }, [biometricConsented]);

  const confirmBiometricConsent = useCallback(() => {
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
    setPoliteAnnouncement('Switched to zero-biometric Public Domain 18-second ASL sample.');
  }, [stopWebcam]);

  // Live IRIS 5 Session Lifecycle
  const startLiveSession = useCallback(
    async (overrideSource?: VideoSourceMode) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Sign-Speak transmission blocked under ${guardrail.policyClause}.`,
        );
        return;
      }

      const source = overrideSource ?? videoSource;
      if (source === 'webcam' && !biometricConsented) {
        setPendingConsentAction(() => () => {
          void startLiveSession('webcam');
        });
        setConsentOpen(true);
        return;
      }

      const sampleSegments: TranscriptSegment[] =
        activeExhibit.sampleSegments ?? [
          {
            id: `seg_slr_${Date.now()}`,
            text: activeExhibit.sampleDraftText ?? activePin.signingScript,
            state: 'final',
            source: 'slr_realtime',
            feedbackEligible: true,
            startSec: 0,
            endSec: 4.2,
          },
        ];

      await getSightlineEngine().startRealtimeSession(
        {
          avatar: avatarSubject,
          slgBackground: slgBacking,
          stageBgHex: contrastMode === 'theater' ? '#000000' : '#272729',
          asrHint: activeGlossaryHint,
          videoSource: source,
          sampleVideoUrl: activeExhibit.sampleVideo,
          sampleVideoCrop: activeExhibit.id === 'noaa-lightning' ? 'noaa' : 'center',
          webcamStream: source === 'webcam' ? webcamStreamRef.current : null,
          byokKey,
          modalities: ['slr', 'slg', 'asr'],
        },
        {
          onState: (patch) => {
            setEngineState((prev) => {
              const enteringActive = patch.phase === 'active' && prev.phase !== 'active';
              return {
                ...prev,
                ...patch,
                segments:
                  patch.segments !== undefined
                    ? patch.segments
                    : enteringActive && prev.segments.length === 0
                      ? sampleSegments
                      : prev.segments,
              };
            });
          },
        },
      );
      setPoliteAnnouncement('Spatial ASL stage session updated.');
    },
    [
      guardrail,
      videoSource,
      biometricConsented,
      activeExhibit,
      activePin.signingScript,
      avatarSubject,
      slgBacking,
      contrastMode,
      activeGlossaryHint,
      byokKey,
    ],
  );

  const endLiveSession = useCallback(async () => {
    await getSightlineEngine().stopRealtimeSession();
    stopWebcam();
    setEngineState(INITIAL_ENGINE_SNAPSHOT);
    setPoliteAnnouncement('Live session ended.');
  }, [stopWebcam]);

  // Bidirectional Ask in ASL entry (zero-biometric sample by default, webcam optional via consent)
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
      if (engineState.phase !== 'active') {
        await startLiveSession('sample');
      }
    },
    [guardrail, requestWebcamSource, stopWebcam, engineState.phase, startLiveSession],
  );

  // Dual-Pass Editorial Pipeline: Glance live draft -> non-blocking cancelable Gaze refinement
  const triggerGazeRefinement = useCallback(async () => {
    if (guardrail.blocked) {
      setAssertiveAnnouncement('Cannot run IRIS 5 Gaze while banned-domain guardrail is active.');
      return;
    }

    gazeAbortRef.current?.abort();
    const controller = new AbortController();
    gazeAbortRef.current = controller;

    const glanceDraft =
      activeExhibit.sampleDraftText ||
      activeSegments.map((s) => s.text).join(' ') ||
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
    activeExhibit,
    activeSegments,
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
    const text = activePin.annotations[0]?.gazeText ?? activeCaptionText;
    if (!text) return;
    const pinned: PinAnnotation = {
      id: `ann_pinned_${Date.now()}`,
      createdAt: new Date().toISOString(),
      glanceText: activeExhibit.sampleDraftText ?? text,
      gazeText: text,
      activeText: text,
      status: 'gaze_accepted',
      diffTokens: computeWordDiff(activeExhibit.sampleDraftText ?? text, text),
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

  // Karaoke TTS Confirmation Playback
  const playKaraokeTts = useCallback(
    async (textOverride?: string) => {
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
    [activeCaptionText, byokKey],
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

  // Hearing Reply -> Avatar Signing + Optional Voiceover
  const submitHearingReply = useCallback(
    async (replyText: string) => {
      const clean = replyText.trim();
      if (!clean) return;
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
      await playKaraokeTts(clean);
    },
    [playKaraokeTts],
  );

  // 1-Tap POST /v1/feedback repair (strictly scoped to feedbackEligible SLR seg_* IDs)
  const submitSegmentFeedback = useCallback(
    async (segmentId: string, rating: 'good' | 'bad', correction?: string) => {
      const seg = activeSegments.find((s) => s.id === segmentId);
      if (!seg || !seg.feedbackEligible || (seg.source !== 'slr_realtime' && seg.source !== 'slr_batch')) {
        return false;
      }
      const result = await getSightlineEngine().sendFeedback({
        segmentId: seg.id,
        source: seg.source,
        rating,
        correction: correction?.trim() || undefined,
        byokKey,
      });
      const nextText = correction?.trim() || seg.text;
      setEngineState((prev) => ({
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === segmentId
            ? { ...s, text: nextText, feedbackSent: rating, feedbackOrigin: result.origin }
            : s,
        ),
      }));
      if (correction?.trim()) {
        updatePin(activePin.id, { signingScript: correction.trim() }, true);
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
    [activeSegments, byokKey, activePin.id, updatePin],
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
    undo,
    redo,
    resetActiveExhibit,
    confirmBiometricConsent,
    chooseZeroBiometricSample,
    requestWebcamSource,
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
