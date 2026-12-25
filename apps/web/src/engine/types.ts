/**
 * Self-contained Sightline engine type contracts aligned with
 * the Stage 2 design specification and Sign-Speak OpenAPI 3.2.0 / AsyncAPI 3.0.0.
 */

export type RealtimeModality = "slr" | "slg" | "asr";

export type AvatarId = "v2-subject-1" | "v2-subject-2" | "v2-subject-3";

export type SlgBackgroundMode = "transparent" | "solid";

export type SlgQuality =
  | "standard"
  | "fast"
  | "veryfast"
  | "superfast"
  | "ultrafast";

export type SlrEagerness = "eager" | "balanced" | "patient";

export type SlrModelId =
  | "iris.5.glimpse"
  | "iris.5.glance"
  | "iris.5.view"
  | "iris.5.gaze";

export type SlgModelId = "slg.3.md";

export type AsrModelId = "asr.1";

export type TtsVoiceId = "default-female" | "default-male";

export type StageSurfaceHex = `#${string}`;

export type SupportedLanguageCode = "en" | "es" | "ko" | "fr" | "zh";

export const BYOK_KEY_REGEX = /^s8k_(sk|pk)_[A-Za-z0-9_-]{8,}$/;

export const BYOK_HEADER_NAME = "X-User-Sign-Speak-Key";

export const SIGN_SPEAK_REALTIME_CALLS_URL =
  "https://api.sign-speak.com/v1/realtime/calls";

export const SIGN_SPEAK_DATA_CHANNEL_LABEL = "sign-speak-events";

export interface ApiErrorDetail {
  readonly type?: string;
  readonly code: string;
  readonly message: string;
  readonly param?: string | null;
  readonly allowByok?: boolean;
  readonly requestId?: string;
}

export interface BudgetSnapshot {
  readonly ipCreditsUsed: number;
  readonly ipCreditsCap: number;
  readonly mode: "demo" | "byok";
}

export interface LockedRealtimeConfig {
  readonly modalities: readonly RealtimeModality[];
  readonly slr?: {
    readonly model: "iris.5.glance";
    readonly fps: 30;
    readonly continuous: boolean;
    readonly eagerness: SlrEagerness;
    readonly interim: {
      readonly model: "iris.5.glimpse";
      readonly rate_hz: 3;
    };
    readonly sign_activity_detection?: {
      readonly enabled: boolean;
      readonly autotrigger: boolean;
    };
  };
  readonly slg?: {
    readonly model: SlgModelId;
    readonly avatar: AvatarId;
    readonly quality: SlgQuality;
    readonly fps: number;
    readonly discourse_management: boolean;
    readonly background: SlgBackgroundMode;
    readonly background_color?: StageSurfaceHex;
  };
  readonly asr?: {
    readonly model: AsrModelId;
    readonly hint?: string;
  };
}

export interface RealtimeSessionRequest {
  readonly modalities: readonly RealtimeModality[];
  readonly avatar: AvatarId;
  readonly slgBackground: SlgBackgroundMode;
  readonly eagerness: SlrEagerness;
  readonly sadEnabled: boolean;
  readonly asrHint?: string;
}

export interface RealtimeSessionResponse {
  readonly clientSecret: string;
  readonly expiresAt: number;
  readonly iceServers: readonly RTCIceServer[];
  readonly maxDurationSec: number;
  readonly idleTimeoutSec: number;
  readonly sessionLeaseId: string;
  readonly lockedConfig: LockedRealtimeConfig;
  readonly budget: BudgetSnapshot;
  readonly betaMode?: {
    readonly continuous: boolean;
    readonly sad: boolean;
  };
}

export interface RealtimeRegisterRequest {
  readonly sessionLeaseId: string;
  readonly callId: string;
}

export interface RealtimeRegisterResponse {
  readonly registered: boolean;
  readonly serverKillAt: number;
}

export interface RealtimeHangupRequest {
  readonly sessionLeaseId: string;
  readonly callId?: string;
  readonly reportedInputSeconds: number;
  readonly reportedSlgSeconds: number;
}

export interface RealtimeHangupResponse {
  readonly ended: boolean;
}

export interface FileUploadResponse {
  readonly fileId: string;
  readonly status: "ready";
  readonly durationSec: number | null;
  readonly mimeType: string | null;
}

export type TranslationStatus =
  | "queued"
  | "in_progress"
  | "completed"
  | "failed"
  | "canceled";

export interface BatchSegment {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface TranslationCreateRequest {
  readonly fileId: string;
  readonly hint?: string;
  readonly responseFormat?: "json" | "vtt";
  readonly idempotencyKey: string;
  readonly durationSec?: number;
}

export interface TranslationJobResponse {
  readonly id: string;
  readonly status: TranslationStatus;
  readonly model?: string;
  readonly text?: string;
  readonly confidence?: number | null;
  readonly segments?: readonly BatchSegment[];
  readonly captionFileUrl?: string | null;
  readonly usage?: {
    readonly inputSeconds: number;
  };
  readonly error?: ApiErrorDetail;
}

export interface SpeechSegmentInput {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface SpeechTextRequest {
  readonly input: string;
  readonly voice?: TtsVoiceId;
  readonly language?: string;
}

export interface SpeechSegmentsRequest {
  readonly segments: readonly SpeechSegmentInput[];
  readonly voice?: TtsVoiceId;
  readonly language?: string;
}

export type SpeechRequest = SpeechTextRequest | SpeechSegmentsRequest;

export interface TextTranslateRequest {
  readonly text: string;
  readonly targetLanguage: string;
  readonly sourceLanguage?: string;
}

export interface TextTranslateResponse {
  readonly text: string;
  readonly sourceLanguage: string;
  readonly targetLanguage: string;
}

export interface FeedbackRequest {
  readonly segmentId: string;
  readonly source: "slr_realtime" | "slr_batch";
  readonly rating: "good" | "bad";
  readonly correction?: string;
  readonly comment?: string;
}

export interface FeedbackResponse {
  readonly accepted: boolean;
  readonly segmentId: string;
}

export type SegmentStatus = "tentative" | "finalizing" | "final";

export type TranscriptSource = "slr" | "asr";

export interface WireTranscriptSegment {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly status?: SegmentStatus;
}

export interface TranscriptSegment {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly status: SegmentStatus;
  readonly source: TranscriptSource;
  readonly feedbackEligible: boolean;
  readonly itemId: string;
}

export type RealtimeClientEventPayload =
  | { readonly type: "slr.start"; readonly preroll_frames?: number }
  | { readonly type: "slr.stop" }
  | { readonly type: "slg.render"; readonly text: string }
  | { readonly type: "slg.cancel" }
  | { readonly type: "slg.disable" }
  | { readonly type: "slg.enable" }
  | { readonly type: "asr.mute" }
  | { readonly type: "asr.unmute" };

export type RealtimeClientEvent = RealtimeClientEventPayload & {
  readonly event_id: string;
};

export type SessionEndReason =
  | "hung_up"
  | "expired"
  | "waiting_timeout"
  | "quota_exceeded"
  | "worker_error";

export type RealtimeServerEvent =
  | {
      readonly type: "session.created";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly session?: {
        readonly id: string;
        readonly status?: string;
        readonly created_at?: number;
        readonly expires_at?: number | null;
      };
    }
  | {
      readonly type: "session.waiting";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly queue_position: number | null;
    }
  | {
      readonly type: "session.admitted";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly session?: {
        readonly id: string;
        readonly status?: string;
        readonly created_at?: number;
        readonly expires_at?: number | null;
      };
    }
  | {
      readonly type: "session.ended";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly reason: SessionEndReason;
    }
  | {
      readonly type: "slr.started";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "slr.stopped";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "slr.transcript.delta";
      readonly event_id?: string;
      readonly item_id: string;
      readonly model?: string;
      readonly text: string;
      readonly segments: readonly WireTranscriptSegment[];
    }
  | {
      readonly type: "slr.transcript.done";
      readonly event_id?: string;
      readonly item_id: string;
      readonly model?: string;
      readonly text: string;
      readonly segments: readonly WireTranscriptSegment[];
      readonly confidence?: number | null;
    }
  | {
      readonly type: "asr.transcript.delta";
      readonly event_id?: string;
      readonly item_id: string;
      readonly text: string;
      readonly segments: readonly WireTranscriptSegment[];
    }
  | {
      readonly type: "asr.transcript.done";
      readonly event_id?: string;
      readonly item_id: string;
      readonly text: string;
      readonly segments: readonly WireTranscriptSegment[];
    }
  | {
      readonly type: "asr.muted";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "asr.unmuted";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "slg.render.started";
      readonly event_id?: string;
      readonly item_id: string;
      readonly text: string;
    }
  | {
      readonly type: "slg.render.done";
      readonly event_id?: string;
      readonly item_id: string;
      readonly status: "completed" | "canceled";
    }
  | {
      readonly type: "slg.canceled";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "slg.disabled";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "slg.enabled";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
    }
  | {
      readonly type: "sign_activity_detection.activity";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly state: "signing" | "idle";
    }
  | {
      readonly type: "hotsign.activity";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly state: "signing" | "idle";
    }
  | {
      readonly type: "usage.update";
      readonly event_id?: string;
      readonly usage: {
        readonly input_seconds: number;
      };
    }
  | {
      readonly type: "error";
      readonly event_id?: string;
      readonly client_event_id?: string | null;
      readonly fatal: boolean;
      readonly request_id?: string;
      readonly error: {
        readonly type?: string;
        readonly code: string;
        readonly message: string;
        readonly param?: string | null;
      };
    };

export type SessionPhase =
  | "idle"
  | "minting"
  | "connecting"
  | "waiting"
  | "admitted"
  | "active"
  | "closing"
  | "ended";

export type SadState = "idle" | "signing";

export type SlgState = "idle" | "signing" | "disabled";

export interface CompletedUtterance {
  readonly itemId: string;
  readonly source: TranscriptSource;
  readonly text: string;
  readonly segments: readonly TranscriptSegment[];
  readonly confidence: number | null;
  readonly model: string | null;
}

export interface SessionFsmError {
  readonly code: string;
  readonly message: string;
  readonly fatal: boolean;
  readonly param: string | null;
  readonly requestId: string | null;
}

export interface SessionFsmState {
  readonly phase: SessionPhase;
  readonly sessionId: string | null;
  readonly queuePosition: number | null;
  readonly sadState: SadState;
  readonly slrActive: boolean;
  readonly slgState: SlgState;
  readonly asrMuted: boolean;
  readonly activeSlrItemId: string | null;
  readonly activeSlrText: string;
  readonly slrSegments: readonly TranscriptSegment[];
  readonly activeAsrItemId: string | null;
  readonly activeAsrText: string;
  readonly asrSegments: readonly TranscriptSegment[];
  readonly completedUtterances: readonly CompletedUtterance[];
  readonly activeSlgItemId: string | null;
  readonly activeSlgText: string | null;
  readonly pendingSlgText: string | null;
  readonly slgCancelInFlight: boolean;
  readonly usageInputSeconds: number;
  readonly lastError: SessionFsmError | null;
  readonly endReason: SessionEndReason | null;
}

export type CompositorTier = "webgl2" | "canvas2d" | "solid";

export interface AlphaShaderParams {
  readonly alphaLow: number;
  readonly alphaHigh: number;
  readonly stageBg: StageSurfaceHex;
  readonly despillStrength: number;
  readonly solidBacking?: boolean;
}

export interface CompositorMetrics {
  readonly tier: CompositorTier;
  readonly videoWidth: number;
  readonly avatarHeight: number;
  readonly fps: number;
  readonly framesRendered: number;
  readonly lowFpsDurationMs: number;
  readonly highContrastBacking: boolean;
  readonly stageBg: StageSurfaceHex;
}

export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type AvatarAnchorSide = "left" | "right" | "bottom";

export interface SightlineTetherGeometry {
  readonly start: NormalizedPoint;
  readonly elbow: NormalizedPoint;
  readonly end: NormalizedPoint;
  readonly svgPath: string;
  readonly strokeWidthPx: 1;
}

export interface SafeQuadrantInput {
  readonly pin: NormalizedPoint;
  readonly pinRadius?: number;
  readonly stageWidthPx: number;
  readonly stageHeightPx: number;
  readonly avatarScale?: number;
  readonly avatarBaseWidthRatio?: number;
  readonly avatarAspectRatio?: number;
  readonly manualAnchor?: NormalizedPoint | null;
}

export interface SafeQuadrantSolution {
  readonly pin: NormalizedPoint;
  readonly side: AvatarAnchorSide;
  readonly avatarRect: NormalizedRect;
  readonly focusHaloRect: NormalizedRect;
  readonly haloOverlapArea: number;
  readonly manualOverride: boolean;
  readonly dockedBelowStage: boolean;
  readonly tether: SightlineTetherGeometry;
}

export type WordDiffOpKind = "equal" | "delete" | "insert";

export interface WordDiffOp {
  readonly kind: WordDiffOpKind;
  readonly value: string;
}

export interface WordDiffResult {
  readonly ops: readonly WordDiffOp[];
  readonly deletedCount: number;
  readonly insertedCount: number;
  readonly unchangedCount: number;
  readonly changed: boolean;
}

export interface KaraokeWordCue {
  readonly index: number;
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly segmentIndex: number;
}

export interface KaraokeTimeline {
  readonly cues: readonly KaraokeWordCue[];
  readonly durationSec: number;
}

export type ArtifactKind = "png" | "jpg" | "webp" | "svg" | "pdf";

export interface LoadedArtifact {
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
  readonly sanitizedSvg?: string;
  readonly pageCount: number;
  readonly selectedPage: number;
  readonly extractedText: string;
  readonly glossaryTerms: readonly string[];
  readonly glossaryHint: string;
}

export interface VttCueInput {
  readonly id?: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface SpatialPinAnnotation {
  readonly id: string;
  readonly glanceDraft: string;
  readonly gazeRefined?: string;
  readonly acceptedText: string;
  readonly status: "draft" | "refined" | "accepted" | "reverted";
  readonly segments?: readonly VttCueInput[];
}

export interface SlgRenderDoneEvent {
  readonly itemId: string;
  readonly status: "completed" | "canceled";
}

export interface SpatialPinRecord {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  readonly explanation: string;
  readonly x: number;
  readonly y: number;
  readonly radius?: number;
  readonly pageNumber?: number;
  readonly glossaryTerms?: readonly string[];
  readonly annotation?: SpatialPinAnnotation;
}

export interface BundlePinThread {
  readonly threadId: string;
  readonly pinId: string;
  readonly authorRole: "deaf_signer" | "hearing_partner" | "curator";
  readonly authorLabel: string;
  readonly language: string;
  readonly bodyText: string;
  readonly sourceModality: string;
  readonly slgSigned?: boolean;
  readonly createdAtIso?: string;
}

export interface BundleTranslationEdition {
  readonly languageCode: string;
  readonly languageLabel: string;
  readonly title?: string;
  readonly pinSummaries: readonly {
    readonly pinId: string;
    readonly title: string;
    readonly text: string;
  }[];
}

export interface BundleExportPayload {
  readonly exhibitTitle: string;
  readonly exhibitSlug: string;
  readonly exhibitAlt: string;
  readonly aspectWidth?: number;
  readonly aspectHeight?: number;
  readonly languageCode?: string;
  readonly exportedAtIso?: string;
  readonly attribution?: string;
  readonly diagramDataUrl?: string;
  readonly diagramSvg?: string;
  readonly pins: readonly SpatialPinRecord[];
  readonly glossaryTerms?: readonly string[];
  readonly translations?: readonly BundleTranslationEdition[];
  readonly threads?: readonly BundlePinThread[];
  readonly audioBase64Mp3?: string;
  readonly audioTranscript?: string;
}

export type ByokKeyProvider = () => string | null;
