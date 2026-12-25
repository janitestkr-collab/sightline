import { Suspense, lazy } from 'react';
import type {
  AlphaMattePresetId,
  AlphaTunerParams,
  AvatarAnchor,
  AvatarPlacementMode,
  AvatarSubjectId,
  ContrastMode,
  EngineSessionSnapshot,
  ExhibitAsset,
  SlgBackingMode,
  SpatialPin,
  StageMode,
  TranscriptSegment,
  VideoSourceMode,
} from '../state/types';
import { ExploreStagePane } from './ExploreStagePane';

const BidirectionalStagePane = lazy(() =>
  import('./BidirectionalStagePane').then((m) => ({ default: m.BidirectionalStagePane })),
);

export interface SpatialStageProps {
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  visiblePins?: SpatialPin[];
  segments: TranscriptSegment[];
  stageMode: StageMode;
  videoSource: VideoSourceMode;
  webcamStream: MediaStream | null;
  engineState: EngineSessionSnapshot;
  avatarSubject: AvatarSubjectId;
  avatarScale: number;
  slgBacking: SlgBackingMode;
  alphaTuner?: AlphaTunerParams;
  contrastMode: ContrastMode;
  compareLegacyPip?: boolean;
  avatarPlacementMode?: AvatarPlacementMode;
  dragAnchorEnabled: boolean;
  addPinMode: boolean;
  kioskMode?: boolean;
  manualSigningActive: boolean;
  activeCaptionText: string;
  pdfThumbnails?: Record<number, string>;
  previewPlaybackRate?: number;
  previewMirrored?: boolean;
  previewLoop?: boolean;
  onSelectPin: (pinId: string) => void;
  onMovePin: (pinId: string, x: number, y: number, commit: boolean) => void;
  onCreatePinAt: (x: number, y: number) => void;
  onCancelAddPin: () => void;
  onSetManualAnchor: (anchor: AvatarAnchor | null, commit?: boolean) => void;
  onToggleDragAnchor: () => void;
  onToggleCompareLegacyPip?: () => void;
  onSetAvatarPlacementMode?: (mode: AvatarPlacementMode) => void;
  onCycleAvatarScale: () => void;
  onCycleAvatarSubject: () => void;
  onToggleSlgBacking: () => void;
  onChangePlaybackRate?: (rate: number) => void;
  onToggleMirror?: () => void;
  onChangeAlphaTunerParam?: (
    key: 'alphaLow' | 'alphaHigh' | 'despillStrength',
    value: number,
  ) => void;
  onApplyAlphaPreset?: (preset: AlphaMattePresetId) => void;
  onStopSigning: () => void;
  onStartLiveSession?: () => void;
  onOpenPinDrawer: () => void;
  onOpenPinQa?: (pinId: string) => void;
  onOpenStudyDialog?: () => void;
  onSelectPdfPage?: (pageNumber: number) => void;
  onDropArtifactFile: (file: File) => void;
  onRequestWebcam: () => void;
  onSwitchToSample: () => void;
  onStartManualSigning: () => void;
  onStopManualSigning: () => void;
  onTriggerGaze: () => void;
  onCancelGaze: (jobId?: string) => void;
  onAcceptGaze: (annotationId: string) => void;
  onRevertGaze: (annotationId: string) => void;
  onPinAnnotation: () => void;
  onSubmitFeedback: (segmentId: string, rating: 'good' | 'bad', correction?: string) => Promise<boolean>;
  onPlayKaraoke: () => void;
  onStopKaraoke: () => void;
  onExitBidirectional: () => void;
}

/**
 * Pure hookless router shell (<130 lines): switches cleanly between ExploreStagePane
 * and lazy BidirectionalStagePane so Rules-of-Hooks (#300) crashes can never recur.
 */
export function SpatialStage(props: SpatialStageProps) {
  if (props.stageMode === 'bidirectional') {
    return (
      <Suspense fallback={null}>
        <BidirectionalStagePane
          exhibit={props.exhibit}
          activePin={props.activePin}
          segments={props.segments}
          videoSource={props.videoSource}
          webcamStream={props.webcamStream}
          engineState={props.engineState}
          manualSigningActive={props.manualSigningActive}
          activeCaptionText={props.activeCaptionText}
          onOpenPinDrawer={props.onOpenPinDrawer}
          onRequestWebcam={props.onRequestWebcam}
          onSwitchToSample={props.onSwitchToSample}
          onStartManualSigning={props.onStartManualSigning}
          onStopManualSigning={props.onStopManualSigning}
          onTriggerGaze={props.onTriggerGaze}
          onCancelGaze={props.onCancelGaze}
          onAcceptGaze={props.onAcceptGaze}
          onRevertGaze={props.onRevertGaze}
          onPinAnnotation={props.onPinAnnotation}
          onSubmitFeedback={props.onSubmitFeedback}
          onPlayKaraoke={props.onPlayKaraoke}
          onStopKaraoke={props.onStopKaraoke}
          onExitBidirectional={props.onExitBidirectional}
        />
      </Suspense>
    );
  }

  return <ExploreStagePane {...props} />;
}
