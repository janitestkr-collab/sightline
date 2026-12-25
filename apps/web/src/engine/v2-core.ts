/**
 * Lean Sightline v1.3 core engine entrypoint for eager initial-bundle registration.
 * Deliberately excludes heavy optional engines (auto-pinner, bundle-exporter, study-engine, qr-svg)
 * so Vite code-splits them into on-demand dynamic chunks.
 */
export {
  createTourController,
  computeTourStepDurationMs,
  type TourControllerHandle,
  type TourControllerHooks,
  type TourPauseReason,
  type TourProgressListener,
  type TourSnapshot,
  type TourStatus,
  type TourStep,
} from "./tour-controller";

export {
  computeAttentionSplitMetrics,
  computeLegacyPipRect,
  computeVisualAngleDeg,
  type AttentionComparatorInput,
  type AttentionComparatorMetrics,
  type AvatarPlacementMode,
  type DomRectLike,
} from "./attention-metrics";

export {
  createDeckStore,
  deckStore,
  compactDeckForCloud,
  publishCloudDeck,
  fetchCloudDeck,
  postPinThread,
  serializeDeckFileV2,
  parseAndValidateDeckFileV2,
  exhibitToCloudDeckPayload,
  cloudDeckPayloadToExhibit,
  type CloudDeckPayload,
  type CloudDeckPin,
  type CompactedCloudDeckResult,
  type CreateDeckResponse,
  type CreateDeckStoreOptions,
  type CreatePinThreadResponse,
  type GetDeckResponse,
  type ParseDeckFileResult,
  type PinThreadMessage,
  type SightlineDeckStore,
} from "./deck-store";
