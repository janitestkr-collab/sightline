export type ActiveModal =
  | 'none'
  | 'pin'
  | 'study'
  | 'byok'
  | 'consent'
  | 'autoPin'
  | 'qr'
  | 'command'
  | 'receipt';

export type AlphaMattePresetId = 'dark_studio' | 'bright_pdf' | 'solid_21';

export interface AlphaTunerParams {
  alphaLow: number;
  alphaHigh: number;
  despillStrength: number;
  preset: AlphaMattePresetId | 'custom';
}

export interface StudyProgressSnapshot {
  exhibitId: string;
  masteredPinIds: string[];
  masteredCardIds: string[];
  quizAttempts: number;
  quizCorrect: number;
  bestStreak: number;
  updatedAtMs: number;
}

export interface SessionReceiptSnapshot {
  exhibitTitle: string;
  durationSec: number;
  pinsVisited: number;
  segmentsCaptured: number;
  gazeRefinements?: number;
  creditsUsedLabel?: string;
  origin: SessionOrigin;
  endedAtIso: string;
}

export type CaptionScale = 17 | 22 | 28 | 32;

export type TargetLanguage = 'en' | 'es' | 'ko' | 'fr' | 'zh';

export type AvatarSubjectId = 'v2-subject-1' | 'v2-subject-2' | 'v2-subject-3';

export type SlgBackingMode = 'transparent' | 'solid';

export type CompositorTier = 'webgl2' | 'canvas2d' | 'solid' | 'preview';

export type ContrastMode = 'standard' | 'theater';

export type StageMode = 'explore' | 'bidirectional';

export type VideoSourceMode = 'sample' | 'webcam';

export type SessionOrigin = 'idle' | 'live_api' | 'local_preview';

export type SessionPhase =
  | 'idle'
  | 'minting'
  | 'connecting'
  | 'waiting'
  | 'admitted'
  | 'active'
  | 'closing'
  | 'ended'
  | 'error';

export type SadState = 'idle' | 'signing';

export type SlgState = 'idle' | 'signing';

export type SegmentState = 'tentative' | 'finalizing' | 'final';

export type SegmentSource = 'slr_realtime' | 'slr_batch' | 'asr_realtime' | 'avatar_script';

export interface TranscriptSegment {
  id: string;
  text: string;
  state: SegmentState;
  source: SegmentSource;
  feedbackEligible: boolean;
  startSec?: number;
  endSec?: number;
  confidence?: number;
  feedbackSent?: 'good' | 'bad';
  feedbackOrigin?: 'live_api' | 'offline_local';
}

export interface WordDiffToken {
  op: 'equal' | 'remove' | 'add';
  text: string;
}

export interface PinAnnotation {
  id: string;
  createdAt: string;
  glanceText: string;
  gazeText?: string;
  activeText: string;
  status: 'glance' | 'refining' | 'gaze_ready' | 'gaze_accepted' | 'gaze_reverted';
  sourceOrigin?: 'live_api' | 'local_preview';
  gazeJobId?: string;
  diffTokens?: WordDiffToken[];
  segments: TranscriptSegment[];
}

export type AvatarAnchor = {
  x: number;
  y: number;
};

export type PinOrigin = 'builtin' | 'manual' | 'auto_pdf' | 'auto_svg' | 'auto_raster';

export type AvatarPlacementMode = 'spatial' | 'legacy_pip';

export type ThreadAuthorRole = 'deaf_signer' | 'hearing_partner' | 'curator';

export type ThreadSourceModality =
  | 'slr_live'
  | 'slr_gaze'
  | 'asr_voice'
  | 'typed_reply'
  | 'curated';

export interface PinThreadMessage {
  threadId: string;
  deckId?: string;
  pinId: string;
  authorRole: ThreadAuthorRole;
  authorLabel: string;
  language: string;
  bodyText: string;
  aslGlossHint?: string | null;
  sourceModality: ThreadSourceModality;
  slgSigned: boolean;
  createdAtMs: number;
}

export type TourStatus = 'idle' | 'playing' | 'paused' | 'completed';

export type TourPauseReason = 'user' | 'hover_focus' | 'guardrail' | null;

export interface TourStep {
  readonly pinId: string;
  readonly pinIndex: number;
  readonly title: string;
  readonly signingScript: string;
  readonly pageNumber: number;
}

export interface TourSnapshot {
  readonly status: TourStatus;
  readonly pauseReason: TourPauseReason;
  readonly currentIndex: number;
  readonly totalSteps: number;
  readonly currentStep: TourStep | null;
  readonly stepProgress: number;
  readonly overallProgress: number;
  readonly awaitingSlgDone: boolean;
}

export interface AttentionDomRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AttentionComparatorMetrics {
  readonly spatialDistancePx: number;
  readonly legacyPipDistancePx: number;
  readonly savedPixelsPx: number;
  readonly reductionPercent: number;
  readonly spatialVisualAngleDeg: number;
  readonly legacyVisualAngleDeg: number;
  readonly legacyPipRectPx: AttentionDomRect;
  readonly spatialTargetPx: { readonly x: number; readonly y: number };
  readonly legacyTargetPx: { readonly x: number; readonly y: number };
}

export interface SpatialPin {
  id: string;
  index: number;
  x: number;
  y: number;
  radius: number;
  pageNumber?: number;
  origin?: PinOrigin;
  confidence?: number;
  title: string;
  summary: string;
  signingScript: string;
  metricsLabel?: string;
  glossaryTerms: string[];
  manualAvatarAnchor?: AvatarAnchor | null;
  annotations: PinAnnotation[];
}

export interface ExhibitAttribution {
  author: string;
  license: string;
  date: string;
  sourceUrl?: string;
}

export interface ExhibitAsset {
  id: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  sourceKind: 'builtin' | 'custom';
  plateImage: string;
  plateAlt: string;
  aspectWidth: number;
  aspectHeight: number;
  extractedText?: string;
  pageCount?: number;
  currentPage?: number;
  sampleVideo?: string;
  samplePoster?: string;
  samplePosterPortrait?: string;
  sampleLabel?: string;
  cloudDeckId?: string;
  threads?: PinThreadMessage[];
  attribution: ExhibitAttribution;
  glossary: string[];
  pins: SpatialPin[];
  sampleDraftText?: string;
  sampleRefinedText?: string;
  sampleSegments?: TranscriptSegment[];
}

export type GuardrailCategory =
  | 'health_diagnostics'
  | 'life_critical_equipment'
  | 'medical_emergency'
  | 'financial_credit'
  | 'law_enforcement';

export interface GuardrailResult {
  blocked: boolean;
  category?: GuardrailCategory;
  title?: string;
  policyClause?: string;
  explanation?: string;
  matchedTerms?: string[];
}

export interface UsageSummary {
  mode: 'demo' | 'byok';
  available: boolean;
  signSpeakKeyConfigured: boolean;
  liveSessionSeconds: number;
  demoWindow: {
    dailyCapCr: number;
    dailyUsedCr: number;
    ipCapCr: number;
    ipUsedCr: number;
    activeSessions: number;
    maxSessions: number;
  };
  accountRolling30d: {
    inputSecondsUsed: number;
    inputSecondsCap: number;
    creditsUsed: number;
    creditsBudget: number;
  };
}

export interface SafeQuadrantLayout {
  side: 'left' | 'right' | 'bottom';
  avatarX: number;
  avatarY: number;
  avatarW: number;
  avatarH: number;
  dockedBelowStage: boolean;
  tetherStart: { x: number; y: number };
  tetherElbow: { x: number; y: number };
  tetherEnd: { x: number; y: number };
}

export interface EngineSessionSnapshot {
  phase: SessionPhase;
  sessionOrigin: SessionOrigin;
  queuePosition: number | null;
  sadState: SadState;
  sadAvailable?: boolean;
  slgState: SlgState;
  asrMuted: boolean;
  compositorTier: CompositorTier;
  segments: TranscriptSegment[];
  activeKaraokeWordIndex: number;
  isSpeakingTts: boolean;
  ttsOrigin: 'idle' | 'live_api' | 'local_preview';
  liveInputSeconds: number;
  statusMessage: string | null;
  errorMessage: string | null;
  allowByokRecovery: boolean;
}

export interface NoticeBannerState {
  id: string;
  tone: 'error' | 'info';
  message: string;
  allowByokRecovery?: boolean;
}

export interface PendingAutoPinReview {
  exhibitId: string;
  exhibitTitle: string;
  strategy: 'auto_pdf' | 'auto_svg' | 'auto_raster';
  pins: SpatialPin[];
  fallbackOverviewPin: SpatialPin;
}

export interface StudyQuizQuestion {
  id: string;
  pinId: string;
  pinIndex: number;
  promptScript: string;
  hintTitle: string;
  metricsLabel?: string;
}

export interface StudyFlashcard {
  id: string;
  term: string;
  aslGloss: string;
  definition: string;
  relatedPinId?: string;
  relatedPinTitle?: string;
}

export interface StartSessionOptions {
  avatar: AvatarSubjectId;
  slgBackground: SlgBackingMode;
  stageBgHex?: '#11151e' | '#272729' | '#000000';
  asrHint: string;
  initialScript?: string;
  videoSource: VideoSourceMode;
  sampleVideoUrl?: string;
  sampleVideoCrop?: 'noaa' | 'center';
  webcamStream?: MediaStream | null;
  audioTrack?: MediaStreamTrack | null;
  byokKey?: string | null;
  modalities: Array<'slr' | 'slg' | 'asr'>;
}

export interface AttachAvatarOptions {
  sampleVideoUrl?: string;
  sampleVideoCrop?: 'noaa' | 'center';
  highContrastBacking?: boolean;
  alphaLow?: number;
  alphaHigh?: number;
  despillStrength?: number;
}

export interface GazeRefineResult {
  jobId: string;
  text: string;
  segments: TranscriptSegment[];
  origin: 'live_api' | 'local_preview';
}

export interface TranslateTextResult {
  text: string;
  origin: 'live_api' | 'offline_fallback';
}

export interface FeedbackSendResult {
  ok: boolean;
  origin: 'live_api' | 'offline_local';
}

export interface SightlineEngineAdapter {
  startRealtimeSession: (
    opts: StartSessionOptions,
    callbacks: {
      onState: (patch: Partial<EngineSessionSnapshot>) => void;
      onAvatarStream?: (stream: MediaStream) => void;
    },
  ) => Promise<void>;
  stopRealtimeSession: () => Promise<void>;
  renderAvatarScript: (text: string) => Promise<void>;
  cancelAvatarSigning: () => Promise<void>;
  subscribeSlgRenderDone?: (
    listener: (ev: { itemId: string; status: 'completed' | 'canceled' }) => void,
  ) => () => void;
  startManualSigning?: () => Promise<void> | void;
  stopManualSigning?: () => Promise<void> | void;
  replaceVideoTrack?: (
    track: MediaStreamTrack | null,
    sampleVideoUrl?: string,
  ) => Promise<void> | void;
  attachAudioTrack?: (track: MediaStreamTrack | null) => Promise<void> | void;
  setAsrMuted: (muted: boolean) => void;
  updateAsrHint: (hint: string) => void;
  attachAvatarElements: (
    videoEl: HTMLVideoElement | null,
    canvasEl: HTMLCanvasElement | null,
    stageBgHex: string,
    options?: AttachAvatarOptions,
  ) => void;
  refineWithGaze: (params: {
    blob?: Blob;
    sampleVideoUrl?: string;
    hint: string;
    byokKey?: string | null;
    fallbackDraft: string;
    fallbackRefined?: string;
    signal?: AbortSignal;
  }) => Promise<GazeRefineResult>;
  cancelGazeJob: (jobId: string, byokKey?: string | null) => Promise<void>;
  speakKaraoke: (params: {
    text: string;
    segments?: Array<{ text: string; start: number; end: number }>;
    byokKey?: string | null;
    onOrigin?: (origin: 'live_api' | 'local_preview') => void;
    onWordIndex: (index: number) => void;
    onEnd: () => void;
  }) => Promise<void>;
  stopKaraoke: () => void;
  translateText: (params: {
    text: string;
    targetLanguage: TargetLanguage;
    byokKey?: string | null;
  }) => Promise<TranslateTextResult>;
  sendFeedback: (params: {
    segmentId: string;
    source: 'slr_realtime' | 'slr_batch';
    rating: 'good' | 'bad';
    correction?: string;
    byokKey?: string | null;
  }) => Promise<FeedbackSendResult>;
  fetchUsageSummary: (byokKey?: string | null) => Promise<UsageSummary>;
  exportVoiceoverMp3: (params: {
    exhibitSlug?: string;
    segments: Array<{ text: string; start: number; end: number }>;
    byokKey?: string | null;
  }) => Promise<Blob>;
}
