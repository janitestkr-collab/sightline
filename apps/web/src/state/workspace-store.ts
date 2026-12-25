import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BUILTIN_EXHIBITS, OFFLINE_TRANSLATIONS } from '../exhibits';
import {
  BYOK_KEY_REGEX,
  computeWordDiff,
  evaluateSafetyGuardrail,
  extractDomainGlossary,
  formatGlossaryHint,
  getSightlineEngine,
  loadCustomArtifactFile,
  loadCustomPdfPage,
  openPdfDocumentForAutoPin,
  readSessionByokKey,
  triggerFileDownload,
  writeSessionByokKey,
} from './engine-bridge';
import { useKioskSlice } from './kiosk-slice';
import { useModalSlice } from './modal-slice';
import { useStudySlice } from './study-slice';
import {
  getV2Engines,
  type AutoPinnedSpot,
  type CloudDeckPayloadLike,
  type TourControllerLike,
  type TourProgressTick,
} from './v2-engine-registry';
import type {
  AlphaMattePresetId,
  AlphaTunerParams,
  AvatarAnchor,
  AvatarPlacementMode,
  AvatarSubjectId,
  CaptionScale,
  ContrastMode,
  EngineSessionSnapshot,
  ExhibitAsset,
  GuardrailResult,
  NoticeBannerState,
  PinAnnotation,
  PinThreadMessage,
  SlgBackingMode,
  SpatialPin,
  StageMode,
  TargetLanguage,
  ThreadAuthorRole,
  ThreadSourceModality,
  TourSnapshot,
  TourStep,
  TranscriptSegment,
  UsageSummary,
  VideoSourceMode,
} from './types';

export const ALPHA_MATTE_PRESETS: Record<
  AlphaMattePresetId,
  { alphaLow: number; alphaHigh: number; despillStrength: number; backing: SlgBackingMode }
> = {
  dark_studio: { alphaLow: 0.06, alphaHigh: 0.94, despillStrength: 0.25, backing: 'transparent' },
  bright_pdf: { alphaLow: 0.14, alphaHigh: 0.88, despillStrength: 0.48, backing: 'transparent' },
  solid_21: { alphaLow: 0.08, alphaHigh: 0.92, despillStrength: 0.15, backing: 'solid' },
};

const CUSTOM_EXHIBITS_STORAGE_KEY = 'sightline.customExhibits.v1';
const DECK_ID_QUERY_RE = /^deck_[a-z0-9]{10,24}$/;
const EMBEDDED_BYOK_KEY_RE = /\bs8k_(?:sk|pk)_[A-Za-z0-9_-]{8,}\b/;
const PIN_RENDER_DEBOUNCE_MS = 350;
const UNDO_BURST_DEBOUNCE_MS = 600;
const MAX_STORED_EXTRACTED_TEXT = 20000;
const SYNTHETIC_SAMPLE_SEG_RE = /^seg_(?:noaa|westwing|ada|jwst|dna)_01$/;

const INITIAL_TOUR_SNAPSHOT: TourSnapshot = {
  status: 'idle',
  pauseReason: null,
  currentIndex: 0,
  totalSteps: 0,
  currentStep: null,
  stepProgress: 0,
  overallProgress: 0,
  awaitingSlgDone: false,
};

function autoSpotsToSpatialPins(spots: readonly AutoPinnedSpot[]): SpatialPin[] {
  return spots.map((spot, idx) => ({
    id: spot.id || `pin_auto_${Date.now()}_${idx + 1}`,
    index: idx + 1,
    x: spot.x,
    y: spot.y,
    radius: spot.radius,
    pageNumber: spot.pageNumber,
    origin: spot.origin,
    confidence: spot.confidence,
    title: spot.title,
    summary: spot.summary,
    signingScript: spot.signingScript,
    metricsLabel: spot.metricsLabel,
    glossaryTerms: [...spot.glossaryTerms],
    annotations: [],
  }));
}

function cloudPayloadToExhibitAsset(
  deck: CloudDeckPayloadLike,
  threads: PinThreadMessage[],
  cloudDeckId?: string,
): ExhibitAsset {
  return {
    id: cloudDeckId ? `shared_${cloudDeckId}` : `import_${Date.now()}_${deck.slug}`,
    shortLabel: deck.shortLabel,
    title: deck.title,
    subtitle: deck.subtitle,
    sourceKind: 'custom',
    plateImage: deck.plateImage,
    plateAlt: deck.plateAlt,
    aspectWidth: deck.aspectWidth,
    aspectHeight: deck.aspectHeight,
    extractedText: deck.extractedText,
    pageCount: deck.pageCount,
    currentPage: deck.currentPage,
    cloudDeckId,
    threads: threads.map((t) => ({ ...t })),
    attribution: { ...deck.attribution },
    glossary: [...deck.glossary],
    pins: deck.pins.map((p, idx) => ({
      id: p.id,
      index: idx + 1,
      x: p.x,
      y: p.y,
      radius: p.radius,
      pageNumber: p.pageNumber ?? 1,
      origin: p.origin ?? 'manual',
      confidence: p.confidence,
      title: p.title,
      summary: p.summary,
      signingScript: p.signingScript,
      metricsLabel: p.metricsLabel,
      glossaryTerms: [...(p.glossaryTerms ?? [])],
      manualAvatarAnchor: p.manualAvatarAnchor ?? null,
      annotations: (p.annotations ?? []).map((ann) => ({
        id: ann.id,
        createdAt: ann.createdAt,
        glanceText: ann.glanceText,
        gazeText: ann.gazeText,
        activeText: ann.activeText,
        status: ann.status,
        segments: [],
      })),
    })),
  };
}

async function renderDataUrlToOffscreenCanvas(dataUrl: string): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(640, Math.max(1, img.naturalWidth || img.width || 640));
        canvas.height = Math.min(360, Math.max(1, img.naturalHeight || img.height || 360));
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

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
    threads: exhibit.threads ? exhibit.threads.map((t) => ({ ...t })) : [],
  }));
}

function loadLegacyCustomExhibitsOnce(): ExhibitAsset[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(CUSTOM_EXHIBITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ExhibitAsset[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.sourceKind === 'custom' && Array.isArray(item.pins));
  } catch {
    return [];
  }
}

function tourStructureChanged(prev: TourSnapshot | null, next: TourSnapshot): boolean {
  if (!prev) return true;
  return (
    prev.status !== next.status ||
    prev.pauseReason !== next.pauseReason ||
    prev.currentIndex !== next.currentIndex ||
    prev.totalSteps !== next.totalSteps ||
    prev.currentStep?.pinId !== next.currentStep?.pinId ||
    prev.awaitingSlgDone !== next.awaitingSlgDone
  );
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
    ...loadLegacyCustomExhibitsOnce(),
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
  const [alphaTuner, setAlphaTuner] = useState<AlphaTunerParams>({
    alphaLow: ALPHA_MATTE_PRESETS.dark_studio.alphaLow,
    alphaHigh: ALPHA_MATTE_PRESETS.dark_studio.alphaHigh,
    despillStrength: ALPHA_MATTE_PRESETS.dark_studio.despillStrength,
    preset: 'dark_studio',
  });
  const [compareLegacyPip, setCompareLegacyPip] = useState<boolean>(false);
  const [avatarPlacementMode, setAvatarPlacementMode] = useState<AvatarPlacementMode>('spatial');
  const [dragAnchorEnabled, setDragAnchorEnabled] = useState<boolean>(false);
  const [addPinMode, setAddPinMode] = useState<boolean>(false);
  const [manualSigningActive, setManualSigningActive] = useState<boolean>(false);
  const [micActive, setMicActive] = useState<boolean>(false);
  const [activeGlossaryTerm, setActiveGlossaryTerm] = useState<string | null>(null);
  const [tourSnapshot, setTourSnapshot] = useState<TourSnapshot>(INITIAL_TOUR_SNAPSHOT);
  const [publishingCloud, setPublishingCloud] = useState<boolean>(false);
  const [lastShareUrl, setLastShareUrl] = useState<string | null>(null);

  // Extracted Modular Slices (Mandate #4: single-open modal exclusivity, persisted Study Mode, Kiosk Mode)
  const modal = useModalSlice();
  const study = useStudySlice(activeExhibitId);
  const {
    activeModal,
    pinDrawerOpen,
    pinDrawerTab,
    studyDialogOpen,
    byokOpen,
    consentOpen,
    qrModalOpen,
    commandPaletteOpen,
    receiptModalOpen,
    pendingAutoPinReview,
    sessionReceipt,
    timerRegistry,
    clearTransientTimers,
    openModal,
    closeModal,
    openPinDrawer,
    setPinDrawerOpen,
    setPinDrawerTab,
    setStudyDialogOpen,
    setByokOpen,
    setConsentOpen,
    openQrModal,
    openCommandPalette,
    openAutoPinReview,
    openSessionReceipt,
  } = modal;

  const [pdfThumbnailsByExhibit, setPdfThumbnailsByExhibit] = useState<
    Record<string, Record<number, string>>
  >({});
  const [noticeBanner, setNoticeBanner] = useState<NoticeBannerState | null>(null);
  const [biometricConsented, setBiometricConsented] = useState<boolean>(false);
  const [pendingConsentAction, setPendingConsentAction] = useState<(() => void) | null>(null);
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
  const pdfBuffersRef = useRef<Map<string, ArrayBuffer>>(new Map());
  const sanitizedSvgRef = useRef<Map<string, string>>(new Map());
  const editTokensRef = useRef<Map<string, string>>(new Map());
  const lastPersistedExhibitsRef = useRef<Map<string, ExhibitAsset>>(new Map());
  const idbPersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tourControllerRef = useRef<TourControllerLike | null>(null);
  const tourProgressListenersRef = useRef<Set<(tick: TourProgressTick) => void>>(new Set());
  const lastTourStructureRef = useRef<TourSnapshot | null>(INITIAL_TOUR_SNAPSHOT);
  const glossaryClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idbHydratedRef = useRef<boolean>(false);
  const pinRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoBurstActiveRef = useRef<boolean>(false);
  const translationCacheRef = useRef<Map<string, { text: string; origin: 'live_api' | 'offline_fallback' }>>(
    new Map(),
  );

  const showNoticeBanner = useCallback(
    (message: string, tone: 'error' | 'info' = 'error', allowByokRecovery = false) => {
      setNoticeBanner({
        id: `notice_${Date.now()}`,
        tone,
        message,
        allowByokRecovery,
      });
    },
    [],
  );

  const dismissNoticeBanner = useCallback(() => {
    setNoticeBanner(null);
  }, []);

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

  // Multi-page PDF pin filtering: show only pins belonging to the active page when pageCount > 1
  const visiblePins = useMemo(() => {
    const pageCount = activeExhibit.pageCount ?? 1;
    if (pageCount <= 1) return activeExhibit.pins;
    const currentPage = activeExhibit.currentPage ?? 1;
    const onPage = activeExhibit.pins.filter((p) => (p.pageNumber ?? 1) === currentPage);
    return onPage.length > 0 ? onPage : activeExhibit.pins;
  }, [activeExhibit]);

  const activePinThreads = useMemo(
    () => (activeExhibit.threads ?? []).filter((t) => t.pinId === activePin.id),
    [activeExhibit.threads, activePin.id],
  );

  // Deterministic EULA §5.1 / Terms §3.5 Guardrail Check on full exhibit + uploaded PDF/SVG text + Q&A threads
  const guardrail: GuardrailResult = useMemo(() => {
    const corpus = [
      activeExhibit.title,
      activeExhibit.subtitle,
      activeExhibit.extractedText ?? '',
      ...activeExhibit.glossary,
      ...activeExhibit.pins.flatMap((p) => [p.title, p.summary, p.signingScript, ...p.glossaryTerms]),
      ...(activeExhibit.threads ?? []).map((t) => `${t.authorLabel} ${t.bodyText}`),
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

  // Cleanup centralized transient timers and local media streams on unmount
  useEffect(() => {
    return () => {
      if (pinRenderTimerRef.current) clearTimeout(pinRenderTimerRef.current);
      if (undoBurstTimerRef.current) clearTimeout(undoBurstTimerRef.current);
      if (glossaryClearTimerRef.current) clearTimeout(glossaryClearTimerRef.current);
      if (idbPersistTimerRef.current) clearTimeout(idbPersistTimerRef.current);
      clearTransientTimers();
      tourControllerRef.current?.dispose();
      tourControllerRef.current = null;
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [clearTransientTimers]);

  // Hydrate IndexedDB autosaved custom exhibits, built-in patches, and optional /?deck=<id> cloud link on mount
  useEffect(() => {
    let cancelled = false;
    const deckStore = getV2Engines().deckStore;

    const hydrate = async () => {
      try {
        const [storedCustoms, storedPatches] = await Promise.all([
          deckStore.loadCustomExhibits?.() ?? Promise.resolve([]),
          deckStore.loadExhibitPatches?.() ?? Promise.resolve([]),
        ]);
        if (cancelled) return;

        for (const rec of storedCustoms) {
          if (rec.pdfBuffer && rec.pdfBuffer.byteLength > 0) {
            pdfBuffersRef.current.set(rec.id, rec.pdfBuffer.slice(0));
          }
          if (rec.cloudDeckId && rec.editToken) {
            editTokensRef.current.set(rec.cloudDeckId, rec.editToken);
          }
        }
        for (const patch of storedPatches) {
          if (patch.cloudDeckId && patch.editToken) {
            editTokensRef.current.set(patch.cloudDeckId, patch.editToken);
          }
        }

        if (storedCustoms.length > 0 || storedPatches.length > 0) {
          setExhibits((prev) => {
            const patchMap = new Map(storedPatches.map((p) => [p.exhibitId, p]));
            const merged = prev.map((ex) => {
              const patch = patchMap.get(ex.id);
              if (!patch) return ex;
              const updated: ExhibitAsset = {
                ...ex,
                pins: patch.pins.length > 0 ? patch.pins : ex.pins,
                glossary: patch.glossary.length > 0 ? patch.glossary : ex.glossary,
                threads: patch.threads ?? ex.threads ?? [],
                cloudDeckId: patch.cloudDeckId ?? ex.cloudDeckId,
              };
              lastPersistedExhibitsRef.current.set(updated.id, updated);
              return updated;
            });
            const existingIds = new Set(merged.map((e) => e.id));
            const extraCustoms = storedCustoms
              .map((r) => {
                const hydrated: ExhibitAsset = {
                  ...r.exhibit,
                  cloudDeckId: r.cloudDeckId ?? r.exhibit.cloudDeckId,
                };
                lastPersistedExhibitsRef.current.set(hydrated.id, hydrated);
                return hydrated;
              })
              .filter((e) => !existingIds.has(e.id));
            return [...merged, ...extraCustoms];
          });
        } else {
          for (const ex of exhibitsRef.current) {
            lastPersistedExhibitsRef.current.set(ex.id, ex);
          }
        }
      } catch {
        // Ignore IndexedDB unavailability
      } finally {
        idbHydratedRef.current = true;
      }

      // Check for /?deck=<id> shared cloud deck query parameter
      if (typeof window === 'undefined' || cancelled) return;
      const params = new URLSearchParams(window.location.search);
      const deckId = params.get('deck')?.trim() ?? '';
      if (!DECK_ID_QUERY_RE.test(deckId)) return;

      try {
        const fetched = await deckStore.fetchCloudDeck?.({ deckId });
        if (cancelled) return;
        if (!fetched) {
          const msg = `Shared deck "${deckId}" was not found or has expired. Showing default exhibit.`;
          setAssertiveAnnouncement(msg);
          showNoticeBanner(msg, 'error');
          return;
        }
        const hydratedExhibit = cloudPayloadToExhibitAsset(
          fetched.deck,
          fetched.threads,
          fetched.deckId,
        );
        setExhibits((prev) => {
          const withoutDup = prev.filter(
            (e) => e.id !== hydratedExhibit.id && e.cloudDeckId !== fetched.deckId,
          );
          return [...withoutDup, hydratedExhibit];
        });
        setActiveExhibitId(hydratedExhibit.id);
        setActivePinId(hydratedExhibit.pins[0]!.id);
        setLastShareUrl(`${window.location.origin}/?deck=${fetched.deckId}`);
        setPoliteAnnouncement(`Loaded shared deck ${hydratedExhibit.title}.`);
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof Error
              ? `Could not load shared deck "${deckId}": ${err.message}`
              : `Could not load shared deck "${deckId}".`;
          setAssertiveAnnouncement(msg);
          showNoticeBanner(msg, 'error');
        }
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [showNoticeBanner]);

  // Apply root visual preference attributes
  useEffect(() => {
    document.documentElement.dataset.contrast = contrastMode;
    document.documentElement.dataset.captionScale = String(captionScale);
  }, [contrastMode, captionScale]);

  // Update document title cleanly on exhibit switch (colon format matching index.html)
  useEffect(() => {
    document.title = `${activeExhibit.shortLabel}: Sightline Spatial ASL Studio`;
  }, [activeExhibit.shortLabel]);

  // Mandate #4: Dirty-only asynchronous IndexedDB persistence (ZERO sync localStorage base64 writes)
  useEffect(() => {
    if (!idbHydratedRef.current) return;
    const dirtyExhibits = exhibits.filter((ex) => lastPersistedExhibitsRef.current.get(ex.id) !== ex);
    if (dirtyExhibits.length === 0) return;

    if (idbPersistTimerRef.current) {
      clearTimeout(idbPersistTimerRef.current);
    }

    idbPersistTimerRef.current = setTimeout(() => {
      idbPersistTimerRef.current = null;
      const deckStore = getV2Engines().deckStore;
      const now = Date.now();
      for (const ex of dirtyExhibits) {
        lastPersistedExhibitsRef.current.set(ex.id, ex);
        const editToken = ex.cloudDeckId ? editTokensRef.current.get(ex.cloudDeckId) : undefined;
        if (ex.sourceKind === 'custom') {
          void deckStore.saveCustomExhibit?.({
            id: ex.id,
            exhibit: ex,
            pdfBuffer: pdfBuffersRef.current.get(ex.id),
            cloudDeckId: ex.cloudDeckId,
            editToken,
            updatedAtMs: now,
          });
        } else if (
          (ex.threads && ex.threads.length > 0) ||
          ex.cloudDeckId ||
          ex.pins.some((p) => p.annotations.length > 0 || p.manualAvatarAnchor)
        ) {
          void deckStore.saveExhibitPatch?.({
            exhibitId: ex.id,
            pins: ex.pins,
            glossary: ex.glossary,
            threads: ex.threads,
            cloudDeckId: ex.cloudDeckId,
            editToken,
            updatedAtMs: now,
          });
        }
      }
    }, 240);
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
      if (glossaryClearTimerRef.current) {
        clearTimeout(glossaryClearTimerRef.current);
        glossaryClearTimerRef.current = null;
      }
      clearTransientTimers();
      tourControllerRef.current?.stop();
      setActiveGlossaryTerm(null);
      setActiveExhibitId(target.id);
      setActivePinId(target.pins[1]?.id ?? target.pins[0]!.id);
      setAddPinMode(false);
      setLastShareUrl(
        target.cloudDeckId && typeof window !== 'undefined'
          ? `${window.location.origin}/?deck=${target.cloudDeckId}`
          : null,
      );
      setEngineState((prev) => ({ ...prev, segments: [], activeKaraokeWordIndex: -1 }));
      setPoliteAnnouncement(`Switched to ${target.title}.`);
    },
    [exhibits, clearTransientTimers],
  );

  // Pin selection: allow live SLG barge-in on admitted | active with 350ms debounce & no double slg.cancel
  const selectPin = useCallback(
    (pinId: string) => {
      const target = activeExhibit.pins.find((p) => p.id === pinId);
      if (!target) return;
      setActiveGlossaryTerm(null);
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

  // Keyboard shortcuts: Ctrl/Cmd+K (Command Palette), Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, P (Guided Tour), ArrowLeft/Right pin cycling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (activeModal === 'command') {
          closeModal('command');
        } else {
          openCommandPalette();
        }
        return;
      }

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
      if (activeModal !== 'none') return;
      if (targetEl?.closest('[role="tablist"], [role="menu"], dialog[open]')) return;

      if (e.key.toLowerCase() === 'p' && stageModeRef.current === 'explore') {
        e.preventDefault();
        if (guardrailBlockedRef.current) return;
        tourControllerRef.current?.toggle();
        return;
      }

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
  }, [undo, redo, cyclePin, activeModal, openCommandPalette, closeModal]);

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
        pageNumber: activeExhibit.currentPage ?? 1,
        origin: 'manual',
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

  // Custom Deck CRUD (Mandate #6: Delete & Rename custom decks in Library Popover and Pin Studio)
  const deleteCustomExhibit = useCallback(
    (exhibitId: string) => {
      const target = exhibitsRef.current.find((e) => e.id === exhibitId);
      if (!target || target.sourceKind !== 'custom') return;
      const nextList = exhibitsRef.current.filter((e) => e.id !== exhibitId);
      const fallback = nextList[0] ?? BUILTIN_EXHIBITS[0]!;
      const nextActiveId = activeExhibitIdRef.current === exhibitId ? fallback.id : activeExhibitIdRef.current;
      const nextActiveEx = nextList.find((e) => e.id === nextActiveId) ?? fallback;
      const nextPinId =
        activeExhibitIdRef.current === exhibitId
          ? nextActiveEx.pins[1]?.id ?? nextActiveEx.pins[0]!.id
          : activePinIdRef.current;

      commitExhibitMutation((prev) => prev.filter((e) => e.id !== exhibitId), nextActiveId, nextPinId);
      pdfFilesRef.current.delete(exhibitId);
      pdfBuffersRef.current.delete(exhibitId);
      sanitizedSvgRef.current.delete(exhibitId);
      lastPersistedExhibitsRef.current.delete(exhibitId);
      setPdfThumbnailsByExhibit((prev) => {
        if (!(exhibitId in prev)) return prev;
        const copy = { ...prev };
        delete copy[exhibitId];
        return copy;
      });
      void getV2Engines().deckStore.deleteCustomExhibit?.(exhibitId);
      setPoliteAnnouncement(`Deleted custom deck ${target.shortLabel}.`);
    },
    [commitExhibitMutation],
  );

  const renameCustomExhibit = useCallback(
    (exhibitId: string, nextTitleRaw: string) => {
      const cleanTitle = nextTitleRaw.trim().slice(0, 120);
      if (!cleanTitle) return;
      const target = exhibitsRef.current.find((e) => e.id === exhibitId);
      if (!target || target.sourceKind !== 'custom') return;
      const shortLabel = cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle;
      commitExhibitMutation((prev) =>
        prev.map((e) => (e.id === exhibitId ? { ...e, title: cleanTitle, shortLabel } : e)),
      );
      setPoliteAnnouncement(`Renamed custom deck to ${cleanTitle}.`);
    },
    [commitExhibitMutation],
  );

  // Custom Slide / PDF / Image Upload with Single-Pass PDF Auto-Pin + Review Checklist (Mandates #4 & #7)
  const importCustomArtifact = useCallback(
    async (file: File) => {
      try {
        const loaded = await loadCustomArtifactFile(file, 1, { extractAutoPins: true });
        let fullExtractedText = (loaded.extractedText || loaded.title).slice(
          0,
          MAX_STORED_EXTRACTED_TEXT,
        );
        const exhibitId = `custom_${Date.now()}`;
        const isPdf = loaded.kind === 'pdf';
        const pageCount = loaded.pageCount ?? 1;
        const currentPage = loaded.currentPage ?? 1;

        if (isPdf) {
          pdfFilesRef.current.set(exhibitId, file);
          if (loaded.pdfBuffer) {
            pdfBuffersRef.current.set(exhibitId, loaded.pdfBuffer.slice(0));
          }
          if (loaded.pdfThumbnails) {
            setPdfThumbnailsByExhibit((prev) => ({
              ...prev,
              [exhibitId]: loaded.pdfThumbnails!,
            }));
          }
        }
        if (loaded.sanitizedSvg) {
          sanitizedSvgRef.current.set(exhibitId, loaded.sanitizedSvg);
        }

        // Single-pass PDF auto-pins (no second PDF parse!); SVG/Raster run inline
        const v2 = getV2Engines();
        let autoPins: SpatialPin[] = [];
        let autoGlossaryTerms: string[] = [];
        let strategy: 'auto_pdf' | 'auto_svg' | 'auto_raster' = 'auto_raster';

        try {
          if (isPdf && loaded.precomputedAutoPin) {
            strategy = 'auto_pdf';
            autoPins = autoSpotsToSpatialPins(loaded.precomputedAutoPin.pins);
            autoGlossaryTerms = [...loaded.precomputedAutoPin.glossaryTerms];
            if (loaded.precomputedAutoPin.extractedText) {
              fullExtractedText = loaded.precomputedAutoPin.extractedText.slice(
                0,
                MAX_STORED_EXTRACTED_TEXT,
              );
            }
          } else if (loaded.kind === 'svg' && loaded.sanitizedSvg) {
            strategy = 'auto_svg';
            const auto = await v2.extractAutoPinsFromSvg(loaded.sanitizedSvg, loaded.title);
            autoPins = autoSpotsToSpatialPins(auto.pins);
            autoGlossaryTerms = [...auto.glossaryTerms];
            if (auto.extractedText) {
              fullExtractedText = auto.extractedText.slice(0, MAX_STORED_EXTRACTED_TEXT);
            }
          } else if (loaded.kind === 'png' || loaded.kind === 'jpg' || loaded.kind === 'webp') {
            strategy = 'auto_raster';
            const canvas = await renderDataUrlToOffscreenCanvas(loaded.dataUrl);
            if (canvas) {
              const auto = await v2.extractAutoPinsFromCanvas(canvas, loaded.title);
              autoPins = autoSpotsToSpatialPins(auto.pins);
              autoGlossaryTerms = [...auto.glossaryTerms];
            }
          }
        } catch {
          // Safe fallback to single overview pin below if auto-pinner throws on malformed media
        }

        const extractedGlossary = extractDomainGlossary(
          [loaded.title, fullExtractedText],
          autoGlossaryTerms,
        );

        const fallbackPin: SpatialPin = {
          id: `pin_upload_${Date.now()}`,
          index: 1,
          x: 0.34,
          y: 0.44,
          radius: 0.14,
          pageNumber: 1,
          origin: 'manual',
          title: `${loaded.shortLabel} Overview`,
          summary:
            fullExtractedText.slice(0, 220) ||
            'Click anywhere on your uploaded diagram to place spatial pins and attach ASL annotations.',
          signingScript: `${loaded.title}. Select or place spatial pins to anchor transparent ASL explanations.`,
          glossaryTerms: extractedGlossary.slice(0, 6),
          annotations: [],
        };

        const finalPins = autoPins.length > 0 ? autoPins : [fallbackPin];
        const newExhibit: ExhibitAsset = {
          id: exhibitId,
          shortLabel: loaded.shortLabel,
          title: loaded.title,
          subtitle:
            autoPins.length > 0
              ? `Auto-pinned ${loaded.kind.toUpperCase()} artifact (${autoPins.length} spatial pins across ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`
              : 'Custom uploaded artifact with spatial ASL pins and editable domain glossary.',
          sourceKind: 'custom',
          plateImage: loaded.dataUrl,
          plateAlt: `Uploaded diagram: ${loaded.title}`,
          aspectWidth: loaded.aspectWidth,
          aspectHeight: loaded.aspectHeight,
          extractedText: fullExtractedText,
          pageCount,
          currentPage,
          threads: [],
          attribution: {
            author: 'User-Uploaded Artifact',
            license: 'Local browser workspace',
            date: new Date().toISOString().slice(0, 10),
          },
          glossary: extractedGlossary.length > 0 ? extractedGlossary : [loaded.shortLabel],
          pins: finalPins,
        };

        commitExhibitMutation((prev) => [...prev, newExhibit], newExhibit.id, finalPins[0]!.id);
        if (autoPins.length > 0) {
          openAutoPinReview({
            exhibitId: newExhibit.id,
            exhibitTitle: newExhibit.title,
            strategy,
            pins: autoPins,
            fallbackOverviewPin: fallbackPin,
          });
        }
        setPoliteAnnouncement(
          autoPins.length > 0
            ? `Detected ${autoPins.length} auto-pins for ${loaded.title}. Review and customize before applying.`
            : pageCount > 1
              ? `Uploaded ${loaded.title} (${pageCount} pages, ${extractedGlossary.length} glossary terms).`
              : `Uploaded ${loaded.title} with ${extractedGlossary.length} extracted glossary terms.`,
        );
      } catch (err) {
        const msg =
          err instanceof Error ? `Could not load file: ${err.message}` : 'Could not load uploaded file.';
        setAssertiveAnnouncement(msg);
        showNoticeBanner(msg, 'error');
      }
    },
    [commitExhibitMutation, showNoticeBanner],
  );

  const applyAutoPinReview = useCallback(
    (approvedPins: SpatialPin[]) => {
      if (!pendingAutoPinReview) return;
      const targetId = pendingAutoPinReview.exhibitId;
      const nextPins =
        approvedPins.length > 0
          ? approvedPins.map((pin, idx) => ({ ...pin, index: idx + 1 }))
          : [pendingAutoPinReview.fallbackOverviewPin];
      commitExhibitMutation(
        (prev) => prev.map((e) => (e.id === targetId ? { ...e, pins: nextPins } : e)),
        targetId,
        nextPins[0]!.id,
      );
      openAutoPinReview(null);
      setPoliteAnnouncement(`Applied ${nextPins.length} reviewed spatial pins.`);
    },
    [pendingAutoPinReview, commitExhibitMutation, openAutoPinReview],
  );

  const dismissAutoPinReview = useCallback(() => {
    openAutoPinReview(null);
  }, [openAutoPinReview]);

  const reextractAutoPins = useCallback(async () => {
    if (activeExhibit.sourceKind !== 'custom') return;
    const v2 = getV2Engines();
    try {
      let autoPins: SpatialPin[] = [];
      const pdfBuf =
        pdfBuffersRef.current.get(activeExhibit.id) ??
        (await v2.deckStore.loadPdfBuffer?.(activeExhibit.id));
      if (pdfBuf) {
        pdfBuffersRef.current.set(activeExhibit.id, pdfBuf.slice(0));
        const pdfDoc = await openPdfDocumentForAutoPin(pdfBuf);
        try {
          const auto = await v2.extractAutoPinsFromPdfDocument(pdfDoc, activeExhibit.title);
          autoPins = autoSpotsToSpatialPins(auto.pins);
        } finally {
          await pdfDoc.destroy?.();
        }
      } else {
        const svg = sanitizedSvgRef.current.get(activeExhibit.id);
        if (svg) {
          const auto = await v2.extractAutoPinsFromSvg(svg, activeExhibit.title);
          autoPins = autoSpotsToSpatialPins(auto.pins);
        } else {
          const canvas = await renderDataUrlToOffscreenCanvas(activeExhibit.plateImage);
          if (canvas) {
            const auto = await v2.extractAutoPinsFromCanvas(canvas, activeExhibit.title);
            autoPins = autoSpotsToSpatialPins(auto.pins);
          }
        }
      }

      if (autoPins.length === 0) {
        setPoliteAnnouncement('No additional focal points detected for auto-pinning.');
        return;
      }

      commitExhibitMutation(
        (prev) =>
          prev.map((e) => (e.id === activeExhibit.id ? { ...e, pins: autoPins } : e)),
        activeExhibit.id,
        autoPins[0]!.id,
      );
      setPoliteAnnouncement(`Re-extracted ${autoPins.length} spatial pins.`);
    } catch (err) {
      setAssertiveAnnouncement(
        err instanceof Error ? `Auto-pin failed: ${err.message}` : 'Could not re-extract spatial pins.',
      );
    }
  }, [activeExhibit, commitExhibitMutation]);

  // Multi-page PDF page stepper (uses preserved IndexedDB ArrayBuffer even after reload + syncs visible pin)
  const selectPdfPage = useCallback(
    async (nextPage: number) => {
      const total = activeExhibit.pageCount ?? 1;
      if (total <= 1) return;
      const clampedPage = Math.min(total, Math.max(1, Math.round(nextPage)));
      if (clampedPage === (activeExhibit.currentPage ?? 1)) return;

      const selectFirstPinForPage = (pins: SpatialPin[], page: number) => {
        const pagePins = pins.filter((p) => (p.pageNumber ?? 1) === page);
        if (pagePins.length > 0 && !pagePins.some((p) => p.id === activePinIdRef.current)) {
          setActivePinId(pagePins[0]!.id);
        }
      };

      const file = pdfFilesRef.current.get(activeExhibit.id);
      const cachedBuffer =
        pdfBuffersRef.current.get(activeExhibit.id) ??
        (await getV2Engines().deckStore.loadPdfBuffer?.(activeExhibit.id));

      if (!file && !cachedBuffer) {
        setExhibits((prev) =>
          prev.map((e) => (e.id === activeExhibit.id ? { ...e, currentPage: clampedPage } : e)),
        );
        selectFirstPinForPage(activeExhibit.pins, clampedPage);
        setPoliteAnnouncement(`Switched to page ${clampedPage} of ${total}.`);
        return;
      }

      try {
        const loaded = cachedBuffer
          ? await loadCustomPdfPage(cachedBuffer, clampedPage, { filename: `${activeExhibit.title}.pdf` })
          : await (loadCustomArtifactFile as unknown as CustomArtifactLoaderWithPage)(file!, clampedPage);

        if ('pdfBuffer' in loaded && loaded.pdfBuffer) {
          pdfBuffersRef.current.set(activeExhibit.id, loaded.pdfBuffer.slice(0));
        }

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
        selectFirstPinForPage(activeExhibit.pins, clampedPage);
        setPoliteAnnouncement(`Loaded page ${clampedPage} of ${loaded.pageCount ?? total}.`);
      } catch (err) {
        setAssertiveAnnouncement(
          err instanceof Error ? `Could not render page ${clampedPage}: ${err.message}` : `Could not render page ${clampedPage}.`,
        );
      }
    },
    [activeExhibit.id, activeExhibit.pageCount, activeExhibit.currentPage, activeExhibit.title, activeExhibit.pins],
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
          stageBgHex: contrastMode === 'theater' ? '#000000' : '#11151e',
          asrHint: activeGlossaryHint,
          initialScript: activePin.signingScript,
          videoSource: source,
          // Eval-v1.2 Mandate #1 FIX: NEVER fall back to NOAA lightning clip on JWST/DNA/custom exhibits
          sampleVideoUrl: activeExhibit.sampleVideo,
          sampleVideoCrop: activeExhibit.sampleVideo?.includes('noaa-lightning-asl') ? 'noaa' : 'center',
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

  // Hearing Reply -> Spatial ASL Avatar Signing ONLY (+ optional Save to Pin Q&A Thread)
  const submitHearingReply = useCallback(
    async (replyText: string, options?: { saveToPinThread?: boolean }) => {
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
      if (BYOK_KEY_REGEX.test(clean) || EMBEDDED_BYOK_KEY_RE.test(clean)) {
        setAssertiveAnnouncement('API keys cannot be sent in hearing replies.');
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

      if (options?.saveToPinThread) {
        const localMsg: PinThreadMessage = {
          threadId: `thr_local_${Date.now()}`,
          deckId: activeExhibit.cloudDeckId,
          pinId: activePin.id,
          authorRole: 'hearing_partner',
          authorLabel: 'Hearing Partner',
          language: targetLanguage,
          bodyText: clean,
          sourceModality: micActive ? 'asr_voice' : 'typed_reply',
          slgSigned: true,
          createdAtMs: Date.now(),
        };
        setExhibits((prev) =>
          prev.map((e) =>
            e.id === activeExhibit.id
              ? { ...e, threads: [...(e.threads ?? []), localMsg] }
              : e,
          ),
        );
        if (activeExhibit.cloudDeckId) {
          void getV2Engines()
            .deckStore.postPinThread?.({
              deckId: activeExhibit.cloudDeckId,
              thread: {
                pinId: localMsg.pinId,
                authorRole: localMsg.authorRole,
                authorLabel: localMsg.authorLabel,
                language: localMsg.language,
                bodyText: localMsg.bodyText,
                sourceModality: localMsg.sourceModality,
                slgSigned: true,
              },
            })
            .catch(() => {});
        }
      }

      setPoliteAnnouncement(
        options?.saveToPinThread
          ? 'Sent hearing reply to the spatial ASL avatar and saved to Pin Q&A.'
          : 'Sent hearing reply to the spatial ASL avatar.',
      );
    },
    [guardrail, activeExhibit.id, activeExhibit.cloudDeckId, activePin.id, targetLanguage, micActive],
  );

  // Interactive ASL Glossary Sign Chip (live signing or starts session cleanly on 1-click "Sign Live")
  const signGlossaryTerm = useCallback(
    async (term: string, options?: { startSessionIfIdle?: boolean }) => {
      const clean = term.trim();
      if (!clean) return;
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Glossary signing blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const check = evaluateSafetyGuardrail([clean]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return;
      }

      setActiveGlossaryTerm(clean);
      if (glossaryClearTimerRef.current) clearTimeout(glossaryClearTimerRef.current);
      glossaryClearTimerRef.current = setTimeout(() => {
        setActiveGlossaryTerm(null);
      }, 4200);

      const isCurrentlyLive =
        enginePhaseRef.current === 'active' || enginePhaseRef.current === 'admitted';
      if (!isCurrentlyLive && options?.startSessionIfIdle) {
        await startLiveSession(undefined, 'explore');
      }

      const script = `${clean}.`;
      await getSightlineEngine().renderAvatarScript(script);
      setEngineState((prev) => ({
        ...prev,
        slgState: 'signing',
      }));
      setPoliteAnnouncement(`Signing glossary term ${clean} on the spatial ASL avatar.`);
    },
    [guardrail, startLiveSession],
  );

  // Collaborative Per-Pin Q&A Thread Creation & Sign-on-Avatar
  const addPinThreadMessage = useCallback(
    async (params: {
      pinId?: string;
      authorRole: ThreadAuthorRole;
      authorLabel: string;
      bodyText: string;
      sourceModality?: ThreadSourceModality;
      signOnAvatar?: boolean;
    }): Promise<boolean> => {
      const bodyText = params.bodyText.trim();
      const authorLabel = params.authorLabel.trim() || (
        params.authorRole === 'deaf_signer'
          ? 'Deaf Signer'
          : params.authorRole === 'hearing_partner'
            ? 'Hearing Partner'
            : 'Curator'
      );
      if (!bodyText) return false;
      if (
        BYOK_KEY_REGEX.test(bodyText) ||
        BYOK_KEY_REGEX.test(authorLabel) ||
        EMBEDDED_BYOK_KEY_RE.test(bodyText) ||
        EMBEDDED_BYOK_KEY_RE.test(authorLabel)
      ) {
        setAssertiveAnnouncement('API keys cannot be posted into pin Q&A threads.');
        return false;
      }
      const check = evaluateSafetyGuardrail([authorLabel, bodyText]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return false;
      }

      const targetPinId = params.pinId ?? activePin.id;
      const sourceModality: ThreadSourceModality =
        params.sourceModality ??
        (params.authorRole === 'deaf_signer' ? 'slr_live' : 'typed_reply');
      const localId = `thr_local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msg: PinThreadMessage = {
        threadId: localId,
        deckId: activeExhibit.cloudDeckId,
        pinId: targetPinId,
        authorRole: params.authorRole,
        authorLabel: authorLabel.slice(0, 48),
        language: targetLanguage,
        bodyText: bodyText.slice(0, 1200),
        sourceModality,
        slgSigned: Boolean(params.signOnAvatar && !guardrail.blocked),
        createdAtMs: Date.now(),
      };

      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? { ...e, threads: [...(e.threads ?? []), msg] }
            : e,
        ),
      );

      if (params.signOnAvatar && !guardrail.blocked) {
        await getSightlineEngine().renderAvatarScript(msg.bodyText);
        setEngineState((prev) => ({ ...prev, slgState: 'signing' }));
      }

      if (activeExhibit.cloudDeckId) {
        try {
          const posted = await getV2Engines().deckStore.postPinThread?.({
            deckId: activeExhibit.cloudDeckId,
            thread: {
              pinId: msg.pinId,
              authorRole: msg.authorRole,
              authorLabel: msg.authorLabel,
              language: msg.language,
              bodyText: msg.bodyText,
              sourceModality: msg.sourceModality,
              slgSigned: msg.slgSigned,
            },
          });
          if (posted?.thread) {
            setExhibits((prev) =>
              prev.map((e) =>
                e.id === activeExhibit.id
                  ? {
                      ...e,
                      threads: (e.threads ?? []).map((t) =>
                        t.threadId === localId ? posted.thread : t,
                      ),
                    }
                  : e,
              ),
            );
          }
        } catch {
          setPoliteAnnouncement('Saved Q&A message locally (cloud deck sync offline).');
          return true;
        }
      }

      setPoliteAnnouncement(
        params.signOnAvatar
          ? `Posted message from ${msg.authorLabel} and sent to ASL avatar.`
          : `Posted message from ${msg.authorLabel} to Pin ${activePin.index} Q&A.`,
      );
      return true;
    },
    [activeExhibit.id, activeExhibit.cloudDeckId, activePin.id, activePin.index, targetLanguage, guardrail.blocked],
  );

  const signThreadMessage = useCallback(
    async (message: PinThreadMessage) => {
      if (guardrail.blocked) {
        setAssertiveAnnouncement(
          `${guardrail.title ?? 'Blocked domain'}: Avatar signing blocked under ${guardrail.policyClause}.`,
        );
        return;
      }
      const check = evaluateSafetyGuardrail([message.bodyText]);
      if (check.blocked) {
        setAssertiveAnnouncement(`${check.title}: Blocked under ${check.policyClause}.`);
        return;
      }
      await getSightlineEngine().renderAvatarScript(message.bodyText);
      setEngineState((prev) => ({
        ...prev,
        slgState: 'signing',
        segments: [
          {
            id: `seg_thr_${message.threadId}`,
            text: message.bodyText,
            state: 'final',
            source: 'avatar_script',
            feedbackEligible: false,
          },
        ],
      }));
      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id
            ? {
                ...e,
                threads: (e.threads ?? []).map((t) =>
                  t.threadId === message.threadId ? { ...t, slgSigned: true } : t,
                ),
              }
            : e,
        ),
      );
      setPoliteAnnouncement(`Signing message from ${message.authorLabel} on the ASL avatar.`);
    },
    [guardrail, activeExhibit.id],
  );

  // Cloud Deck Publish (/?deck=<id>), JSON Backup Export, and .sightline.json Import
  const publishActiveDeckToCloud = useCallback(async () => {
    if (guardrail.blocked) {
      setAssertiveAnnouncement(
        `${guardrail.title ?? 'Blocked domain'}: Cloud deck publishing blocked under ${guardrail.policyClause}.`,
      );
      return { ok: false, error: guardrail.explanation };
    }
    setPublishingCloud(true);
    try {
      const deckStore = getV2Engines().deckStore;
      const compacted = await deckStore.compactDeckForCloud?.(
        activeExhibit,
        activeExhibit.threads ?? [],
      );
      if (!compacted || !deckStore.publishCloudDeck) {
        throw new Error('Cloud publishing engine unavailable.');
      }

      const initialThreads = (activeExhibit.threads ?? []).slice(0, 50).map((t) => ({
        pinId: t.pinId,
        authorRole: t.authorRole,
        authorLabel: t.authorLabel,
        language: t.language,
        bodyText: t.bodyText,
        aslGlossHint: t.aslGlossHint ?? null,
        sourceModality: t.sourceModality,
        slgSigned: t.slgSigned,
      }));

      const existingToken = activeExhibit.cloudDeckId
        ? editTokensRef.current.get(activeExhibit.cloudDeckId) ??
          (await deckStore.loadEditToken?.(activeExhibit.cloudDeckId)) ??
          undefined
        : undefined;

      const published = await deckStore.publishCloudDeck({
        deck: compacted.deck,
        deckId: activeExhibit.cloudDeckId,
        editToken: existingToken,
        initialThreads,
      });

      if (published.editToken) {
        editTokensRef.current.set(published.deckId, published.editToken);
        void deckStore.saveEditToken?.(published.deckId, published.editToken);
      }

      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const shareUrl = `${origin}${published.sharePath.startsWith('/') ? published.sharePath : `/?deck=${published.deckId}`}`;
      setLastShareUrl(shareUrl);

      setExhibits((prev) =>
        prev.map((e) =>
          e.id === activeExhibit.id ? { ...e, cloudDeckId: published.deckId } : e,
        ),
      );

      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl).catch(() => {});
      }

      const noticeMsg = compacted.usedSchematicFallback
        ? `Copied cloud deck link (${published.deckId}) using lightweight schematic thumbnail.`
        : `Copied shareable cloud link (${published.deckId}).`;
      setPoliteAnnouncement(noticeMsg);
      showNoticeBanner(noticeMsg, 'info');
      return { ok: true, shareUrl, deckId: published.deckId };
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not reach cloud deck API. Use Deck Backup (.json) for offline sharing.';
      setAssertiveAnnouncement(msg);
      showNoticeBanner(msg, 'error');
      return { ok: false, error: msg };
    } finally {
      setPublishingCloud(false);
    }
  }, [guardrail, activeExhibit, showNoticeBanner]);

  const exportActiveDeckJson = useCallback(async () => {
    const deckStore = getV2Engines().deckStore;
    const raw = deckStore.serializeDeckFileV2Async
      ? await deckStore.serializeDeckFileV2Async(activeExhibit, activeExhibit.threads ?? [])
      : deckStore.serializeDeckFileV2?.(activeExhibit, activeExhibit.threads ?? []);
    if (!raw) return;
    const slug = activeExhibit.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
    triggerFileDownload(
      new Blob([raw], { type: 'application/json;charset=utf-8' }),
      `sightline-${slug}.sightline.json`,
    );
    setPoliteAnnouncement('Exported Sightline Deck backup (.sightline.json).');
  }, [activeExhibit]);

  const importDeckJsonFile = useCallback(
    async (file: File): Promise<boolean> => {
      try {
        const raw = await file.text();
        const deckStore = getV2Engines().deckStore;
        const parsed = deckStore.parseAndValidateDeckFileV2Async
          ? await deckStore.parseAndValidateDeckFileV2Async(raw)
          : deckStore.parseAndValidateDeckFileV2?.(raw);
        if (!parsed || !parsed.ok || !parsed.deck) {
          const msg = parsed?.error ?? 'Could not import deck JSON file.';
          setAssertiveAnnouncement(msg);
          showNoticeBanner(msg, 'error');
          return false;
        }
        const importedExhibit = cloudPayloadToExhibitAsset(
          parsed.deck,
          parsed.threads ?? [],
        );
        commitExhibitMutation(
          (prev) => [...prev, importedExhibit],
          importedExhibit.id,
          importedExhibit.pins[0]!.id,
        );
        setPoliteAnnouncement(
          `Imported deck ${importedExhibit.title} (${importedExhibit.pins.length} pins).`,
        );
        return true;
      } catch (err) {
        const msg = err instanceof Error ? `Deck import failed: ${err.message}` : 'Deck import failed.';
        setAssertiveAnnouncement(msg);
        showNoticeBanner(msg, 'error');
        return false;
      }
    },
    [commitExhibitMutation, showNoticeBanner],
  );

  // Guided Spatial ASL Tour Controller wiring (live slg.render.done synced + Gate 18 hover/focus pause)
  const selectPinRef = useRef(selectPin);
  selectPinRef.current = selectPin;
  const selectPdfPageRef = useRef(selectPdfPage);
  selectPdfPageRef.current = selectPdfPage;

  // Mandate #4: Isolate Tour progress ticks via ref listeners so <App /> does 0 re-renders per 80ms tick
  const subscribeTourProgress = useCallback((listener: (tick: TourProgressTick) => void) => {
    tourProgressListenersRef.current.add(listener);
    return () => {
      tourProgressListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    const emitProgress = (tick: TourProgressTick) => {
      for (const listener of tourProgressListenersRef.current) {
        listener(tick);
      }
    };

    const controller = getV2Engines().createTourController({
      onActivateStep: async (step: TourStep) => {
        const currentEx = exhibitsRef.current.find((e) => e.id === activeExhibitIdRef.current);
        if (currentEx && (currentEx.pageCount ?? 1) > 1 && step.pageNumber !== (currentEx.currentPage ?? 1)) {
          await selectPdfPageRef.current(step.pageNumber);
        }
        selectPinRef.current(step.pinId);
      },
      onStateChange: (snapshot) => {
        emitProgress({
          stepProgress: snapshot.stepProgress,
          overallProgress: snapshot.overallProgress,
        });
        if (tourStructureChanged(lastTourStructureRef.current, snapshot)) {
          lastTourStructureRef.current = snapshot;
          setTourSnapshot(snapshot);
        }
      },
      isLiveSlgActive: () =>
        enginePhaseRef.current === 'active' || enginePhaseRef.current === 'admitted',
    });
    tourControllerRef.current = controller;

    const unsubscribeProgress = controller.subscribeProgress?.(emitProgress);
    const unsubscribe = getSightlineEngine().subscribeSlgRenderDone?.((ev) => {
      controller.notifySlgRenderDone(ev.status);
    });

    return () => {
      unsubscribeProgress?.();
      unsubscribe?.();
      controller.dispose();
      if (tourControllerRef.current === controller) {
        tourControllerRef.current = null;
      }
    };
  }, []);

  const tourSteps = useMemo<TourStep[]>(
    () =>
      activeExhibit.pins.map((pin) => ({
        pinId: pin.id,
        pinIndex: pin.index,
        title: pin.title,
        signingScript: pin.signingScript,
        pageNumber: pin.pageNumber ?? 1,
      })),
    [activeExhibit.pins],
  );

  useEffect(() => {
    tourControllerRef.current?.setSteps(tourSteps);
  }, [tourSteps]);

  useEffect(() => {
    if (guardrail.blocked) {
      tourControllerRef.current?.pause('guardrail');
    }
  }, [guardrail.blocked]);

  const toggleTour = useCallback(() => {
    if (guardrail.blocked) {
      setAssertiveAnnouncement(
        `${guardrail.title ?? 'Blocked domain'}: Guided Tour paused under ${guardrail.policyClause}.`,
      );
      return;
    }
    const ctrl = tourControllerRef.current;
    if (!ctrl) return;
    if (tourSnapshot.status === 'idle') {
      const idx = Math.max(
        0,
        activeExhibit.pins.findIndex((p) => p.id === activePin.id),
      );
      ctrl.play(idx);
      setPoliteAnnouncement(`Started Guided Tour at pin ${activePin.index}.`);
    } else {
      ctrl.toggle();
    }
  }, [guardrail, tourSnapshot.status, activeExhibit.pins, activePin.id, activePin.index]);

  const nextTourStep = useCallback(() => {
    tourControllerRef.current?.next();
  }, []);

  const prevTourStep = useCallback(() => {
    tourControllerRef.current?.prev();
  }, []);

  const jumpToTourStep = useCallback((index: number) => {
    tourControllerRef.current?.jumpTo(index);
  }, []);

  const setTourHoverFocusPaused = useCallback((paused: boolean) => {
    tourControllerRef.current?.setHoverFocusPaused(paused);
  }, []);

  const startKioskTourLoop = useCallback(() => {
    const ctrl = tourControllerRef.current;
    if (!ctrl || activeExhibit.pins.length === 0) return;
    ctrl.play(0);
  }, [activeExhibit.pins.length]);

  const stopKioskTour = useCallback(() => {
    tourControllerRef.current?.stop();
  }, []);

  const closeAllModals = useCallback(() => {
    closeModal();
  }, [closeModal]);

  const kiosk = useKioskSlice({
    activeModal,
    guardrailBlocked: guardrail.blocked,
    tourSnapshot,
    onStartTourLoop: startKioskTourLoop,
    onStopTour: stopKioskTour,
    onCloseModals: closeAllModals,
    onAnnounce: setPoliteAnnouncement,
  });

  // WebGL2 Alpha Fine-Tuner controls (Mandate #8)
  const setAlphaTunerParam = useCallback(
    (key: 'alphaLow' | 'alphaHigh' | 'despillStrength', value: number) => {
      setAlphaTuner((prev) => {
        const clamped =
          key === 'alphaLow'
            ? Math.max(0, Math.min(0.4, Number(value.toFixed(2))))
            : key === 'alphaHigh'
              ? Math.max(0.55, Math.min(1, Number(value.toFixed(2))))
              : Math.max(0, Math.min(1, Number(value.toFixed(2))));
        return {
          ...prev,
          [key]: clamped,
          preset: 'custom',
        };
      });
    },
    [],
  );

  const applyAlphaPreset = useCallback((presetId: AlphaMattePresetId) => {
    const preset = ALPHA_MATTE_PRESETS[presetId];
    setAlphaTuner({
      alphaLow: preset.alphaLow,
      alphaHigh: preset.alphaHigh,
      despillStrength: preset.despillStrength,
      preset: presetId,
    });
    setSlgBacking(preset.backing);
    setPoliteAnnouncement(
      presetId === 'dark_studio'
        ? 'Applied Dark Studio alpha matte preset.'
        : presetId === 'bright_pdf'
          ? 'Applied Bright PDF edge-suppression alpha preset.'
          : 'Applied 21 to 1 Solid Backing preset.',
    );
  }, []);

  // Visual Attention Split Comparator toggle (Avatar popover Compare Legacy PiP)
  const toggleCompareLegacyPip = useCallback(() => {
    setCompareLegacyPip((prev) => {
      const next = !prev;
      setAvatarPlacementMode(next ? 'legacy_pip' : 'spatial');
      setPoliteAnnouncement(
        next
          ? 'Enabled Legacy PiP comparison overlay showing real DOM eye-travel delta.'
          : 'Returned to spatial safe-quadrant avatar anchoring.',
      );
      return next;
    });
  }, []);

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
    visiblePins,
    activePinThreads,
    activeSegments,
    activeCaptionText,
    translatedCaption,
    translationOrigin,
    activeGlossaryHint,
    activeGlossaryTerm,
    tourSnapshot,
    compareLegacyPip,
    avatarPlacementMode,
    publishingCloud,
    lastShareUrl,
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
    alphaTuner,
    dragAnchorEnabled,
    addPinMode,
    manualSigningActive,
    micActive,
    activeModal,
    pinDrawerOpen,
    pinDrawerTab,
    studyDialogOpen,
    qrModalOpen,
    commandPaletteOpen,
    receiptModalOpen,
    sessionReceipt,
    pendingAutoPinReview,
    activePdfThumbnails: pdfThumbnailsByExhibit[activeExhibit.id] ?? {},
    previewPlaybackRate: study.previewPlaybackRate,
    previewMirrored: study.previewMirrored,
    previewLoop: study.previewLoop,
    studyProgress: study.studyProgress,
    kioskMode: kiosk.kioskMode,
    noticeBanner,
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
    setAvatarPlacementMode,
    setDragAnchorEnabled,
    setAddPinMode,
    openModal,
    closeModal,
    clearTransientTimers,
    timerRegistry,
    setPinDrawerOpen,
    setPinDrawerTab,
    openPinDrawer,
    setStudyDialogOpen,
    openQrModal,
    openCommandPalette,
    openSessionReceipt,
    setPreviewPlaybackRate: study.setPreviewPlaybackRate,
    setPreviewMirrored: study.setPreviewMirrored,
    setPreviewLoop: study.setPreviewLoop,
    recordQuizPinResult: study.recordQuizPinResult,
    setFlashcardMastered: study.setFlashcardMastered,
    resetStudyProgress: study.resetStudyProgress,
    enterKioskMode: kiosk.enterKioskMode,
    exitKioskMode: kiosk.exitKioskMode,
    toggleKioskMode: kiosk.toggleKioskMode,
    setAlphaTunerParam,
    applyAlphaPreset,
    showNoticeBanner,
    dismissNoticeBanner,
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
    deleteCustomExhibit,
    renameCustomExhibit,
    setPinManualAnchor,
    addGlossaryTerm,
    removeGlossaryTerm,
    signGlossaryTerm,
    importCustomArtifact,
    applyAutoPinReview,
    dismissAutoPinReview,
    reextractAutoPins,
    selectPdfPage,
    subscribeTourProgress,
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
    addPinThreadMessage,
    signThreadMessage,
    publishActiveDeckToCloud,
    exportActiveDeckJson,
    importDeckJsonFile,
    toggleTour,
    nextTourStep,
    prevTourStep,
    jumpToTourStep,
    setTourHoverFocusPaused,
    toggleCompareLegacyPip,
    saveByokKey,
    refreshUsageSummary,
    cycleCaptionScale,
    cycleAvatarScale,
    cycleAvatarSubject,
    toggleContrastMode,
    toggleSlgBacking,
  };
}
