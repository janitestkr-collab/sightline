import { useCallback, useEffect, useState } from 'react';
import type {
  AlphaMattePresetId,
  AlphaTunerParams,
  AvatarPlacementMode,
  AvatarSubjectId,
  CaptionScale,
  ContrastMode,
  NoticeBannerState,
  SlgBackingMode,
  TargetLanguage,
} from './types';

export const ALPHA_MATTE_PRESETS: Record<
  AlphaMattePresetId,
  { alphaLow: number; alphaHigh: number; despillStrength: number; backing: SlgBackingMode }
> = {
  dark_studio: { alphaLow: 0.06, alphaHigh: 0.94, despillStrength: 0.25, backing: 'transparent' },
  bright_pdf: { alphaLow: 0.14, alphaHigh: 0.88, despillStrength: 0.48, backing: 'transparent' },
  solid_21: { alphaLow: 0.08, alphaHigh: 0.92, despillStrength: 0.15, backing: 'solid' },
};

/**
 * UI preference, stage avatar controls, notifications, reply drawer,
 * and accessibility announcement slice (<250 lines).
 */
export function useUiSlice() {
  const [captionScale, setCaptionScale] = useState<CaptionScale>(22);
  const [contrastMode, setContrastMode] = useState<ContrastMode>('standard');
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguage>('en');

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

  const [noticeBanner, setNoticeBanner] = useState<NoticeBannerState | null>(null);
  const [replyTrayOpen, setReplyTrayOpen] = useState<boolean>(false);
  const [hearingReplyDraft, setHearingReplyDraft] = useState<string>('');
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState<string>('');
  const [politeAnnouncement, setPoliteAnnouncement] = useState<string>('');

  // Sync visual preference data attributes on <html> root
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.contrast = contrastMode;
    document.documentElement.dataset.captionScale = String(captionScale);
  }, [contrastMode, captionScale]);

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
    captionScale,
    contrastMode,
    targetLanguage,
    avatarSubject,
    avatarScale,
    slgBacking,
    alphaTuner,
    compareLegacyPip,
    avatarPlacementMode,
    dragAnchorEnabled,
    addPinMode,
    noticeBanner,
    replyTrayOpen,
    hearingReplyDraft,
    assertiveAnnouncement,
    politeAnnouncement,

    setTargetLanguage,
    setAvatarPlacementMode,
    setDragAnchorEnabled,
    setAddPinMode,
    setReplyTrayOpen,
    setHearingReplyDraft,
    setAssertiveAnnouncement,
    setPoliteAnnouncement,
    showNoticeBanner,
    dismissNoticeBanner,
    setAlphaTunerParam,
    applyAlphaPreset,
    toggleCompareLegacyPip,
    cycleCaptionScale,
    cycleAvatarScale,
    cycleAvatarSubject,
    toggleContrastMode,
    toggleSlgBacking,
  };
}
