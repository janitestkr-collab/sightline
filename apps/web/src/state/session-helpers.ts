import type {
  EngineSessionSnapshot,
  StageMode,
  TranscriptSegment,
} from './types';

export const INITIAL_ENGINE_SNAPSHOT: EngineSessionSnapshot = {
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

export function isSessionConnectingPhase(
  phase: EngineSessionSnapshot['phase'],
): boolean {
  return phase === 'minting' || phase === 'connecting' || phase === 'waiting';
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
