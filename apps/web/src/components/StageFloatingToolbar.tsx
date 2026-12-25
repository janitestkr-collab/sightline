import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AlphaMattePresetId, AlphaTunerParams, AvatarAnchor, AvatarSubjectId, SlgBackingMode, SpatialPin } from '../state/types';
import { AvatarIcon, BackingIcon, BookOpenIcon, CompareIcon, FlipHorizontalIcon, MoveIcon, ScaleIcon, SlidersIcon, SparkTuneIcon, StopIcon } from './Icons';

const AlphaTunerPanel = lazy(() =>
  import('./AlphaTunerPanel').then((m) => ({ default: m.AlphaTunerPanel })),
);

const AVATAR_LABELS: Record<AvatarSubjectId, string> = {
  'v2-subject-1': 'Avatar 1',
  'v2-subject-2': 'Avatar 2',
  'v2-subject-3': 'Avatar 3',
};

const PRESET_LABELS: Record<AlphaTunerParams['preset'], string> = {
  dark_studio: 'Studio',
  bright_pdf: 'PDF',
  solid_21: '21:1',
  custom: 'Custom',
};

const STAGE_SPEED_OPTIONS = [0.75, 1, 1.25] as const;

export interface StageFloatingToolbarProps {
  activePin: SpatialPin;
  avatarSubject: AvatarSubjectId;
  avatarScale: number;
  slgBacking: SlgBackingMode;
  alphaTuner: AlphaTunerParams;
  compareLegacyPip: boolean;
  dragAnchorEnabled: boolean;
  compactMobile: boolean;
  kioskMode: boolean;
  previewPlaybackRate: number;
  previewMirrored: boolean;
  onSetManualAnchor: (anchor: AvatarAnchor | null, commit?: boolean) => void;
  onToggleDragAnchor: () => void;
  onToggleCompareLegacyPip?: () => void;
  onCycleAvatarScale: () => void;
  onCycleAvatarSubject: () => void;
  onToggleSlgBacking: () => void;
  onChangePlaybackRate?: (rate: number) => void;
  onToggleMirror?: () => void;
  onChangeAlphaTunerParam?: (key: 'alphaLow' | 'alphaHigh' | 'despillStrength', value: number) => void;
  onApplyAlphaPreset?: (preset: AlphaMattePresetId) => void;
  onStopPreviewAndSigning: () => void;
  onOpenPinDrawer: () => void;
  onOpenStudyDialog?: () => void;
}

export function StageFloatingToolbar({
  activePin,
  avatarSubject,
  avatarScale,
  slgBacking,
  alphaTuner,
  compareLegacyPip,
  dragAnchorEnabled,
  compactMobile,
  kioskMode,
  previewPlaybackRate,
  previewMirrored,
  onSetManualAnchor,
  onToggleDragAnchor,
  onToggleCompareLegacyPip,
  onCycleAvatarScale,
  onCycleAvatarSubject,
  onToggleSlgBacking,
  onChangePlaybackRate,
  onToggleMirror,
  onChangeAlphaTunerParam,
  onApplyAlphaPreset,
  onStopPreviewAndSigning,
  onOpenPinDrawer,
  onOpenStudyDialog,
}: StageFloatingToolbarProps) {
  const controlsMenuRef = useRef<HTMLDivElement | null>(null);
  const avatarTriggerRef = useRef<HTMLButtonElement | null>(null);
  const avatarPopoverRef = useRef<HTMLDivElement | null>(null);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [alphaTunerOpen, setAlphaTunerOpen] = useState(false);

  useEffect(() => {
    if (!avatarMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setAvatarMenuOpen(false);
        avatarTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(e.target as Node)) {
        setAvatarMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [avatarMenuOpen]);

  // Mandate #2: Guarantee popoverTop >= subnavBottom + 8px across 1440x900, 1280x680 & short windows
  useLayoutEffect(() => {
    const popover = avatarPopoverRef.current;
    if (!avatarMenuOpen || !popover || typeof window === 'undefined') return;
    const syncClearance = () => {
      popover.style.setProperty('--popover-drop', '0px');
      const subnavBottom = document.querySelector<HTMLElement>('.subnav')?.getBoundingClientRect().bottom ?? 56;
      const rect = popover.getBoundingClientRect();
      if (rect.top < subnavBottom + 10) {
        const neededDrop = Math.ceil(subnavBottom + 10 - rect.top);
        const maxSafeDrop = Math.max(0, Math.floor(window.innerHeight - 12 - rect.bottom));
        popover.style.setProperty('--popover-drop', `${Math.min(neededDrop, maxSafeDrop)}px`);
      }
    };
    syncClearance();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncClearance) : null;
    ro?.observe(popover);
    window.addEventListener('resize', syncClearance, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncClearance);
    };
  }, [avatarMenuOpen, alphaTunerOpen, compactMobile]);

  const handleAvatarMenuKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(avatarPopoverRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : cur < 0 ? 0 : (cur + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[next]?.focus();
  }, []);

  const showTuner = Boolean(onChangeAlphaTunerParam && onApplyAlphaPreset);

  return (
    <div
      className="stage-floating-controls"
      data-menu-open={avatarMenuOpen ? 'true' : 'false'}
      role="toolbar"
      aria-label="Spatial avatar stage controls"
      ref={controlsMenuRef}
    >
      <div className="stage-popover-anchor">
        <button
          ref={avatarTriggerRef}
          type="button"
          className="stage-pill-control"
          aria-expanded={avatarMenuOpen}
          aria-haspopup="menu"
          aria-controls="avatar-controls-popover"
          aria-label="Avatar Controls: drag position, scale, signer subject, playback speed, mirror, and 21 to 1 backing"
          onClick={() => setAvatarMenuOpen((prev) => !prev)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setAvatarMenuOpen(true);
              requestAnimationFrame(() => {
                avatarPopoverRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
              });
            }
          }}
        >
          <AvatarIcon size={16} />
          <span>Avatar</span>
        </button>

        {avatarMenuOpen ? (
          <div
            ref={avatarPopoverRef}
            id="avatar-controls-popover"
            className="stage-controls-popover"
            data-tuner-open={alphaTunerOpen && showTuner ? 'true' : 'false'}
            role="menu"
            aria-label="Avatar stage settings"
            onKeyDown={handleAvatarMenuKeyDown}
          >
            <div className="stage-popover-primary-col">
              {!compactMobile && !kioskMode ? (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={dragAnchorEnabled}
                  className="stage-popover-item"
                  onClick={() => {
                    if (dragAnchorEnabled && activePin.manualAvatarAnchor) onSetManualAnchor(null, true);
                    onToggleDragAnchor();
                    setAvatarMenuOpen(false);
                  }}
                >
                  <MoveIcon size={16} /><span>Drag Avatar</span>
                  <span className="stage-popover-val">{dragAnchorEnabled ? 'On' : 'Off'}</span>
                </button>
              ) : null}

              <button type="button" role="menuitem" className="stage-popover-item" onClick={() => { onCycleAvatarScale(); setAvatarMenuOpen(false); }}>
                <ScaleIcon size={16} /><span>Avatar Scale</span>
                <span className="stage-popover-val tabular-nums">{avatarScale}×</span>
              </button>

              <button type="button" role="menuitem" className="stage-popover-item" onClick={() => { onCycleAvatarSubject(); setAvatarMenuOpen(false); }}>
                <AvatarIcon size={16} /><span>Signer Subject</span>
                <span className="stage-popover-val">{AVATAR_LABELS[avatarSubject]}</span>
              </button>

              <button type="button" role="menuitemcheckbox" aria-checked={slgBacking === 'solid'} className="stage-popover-item" onClick={() => { onToggleSlgBacking(); setAvatarMenuOpen(false); }}>
                <BackingIcon size={16} /><span>21:1 Solid Backing</span>
                <span className="stage-popover-val">{slgBacking === 'solid' ? 'On' : 'Off'}</span>
              </button>

              {onToggleCompareLegacyPip && !compactMobile ? (
                <button type="button" role="menuitemcheckbox" aria-checked={compareLegacyPip} className="stage-popover-item" onClick={() => { onToggleCompareLegacyPip(); setAvatarMenuOpen(false); }}>
                  <CompareIcon size={16} /><span>Compare Legacy PiP</span>
                  <span className="stage-popover-val">{compareLegacyPip ? 'On' : 'Off'}</span>
                </button>
              ) : null}

              {onChangePlaybackRate || onToggleMirror ? (
                <div className="stage-popover-playback-row" role="group" aria-label="Signer speed and mirror">
                  {onChangePlaybackRate ? (
                    <div className="stage-speed-group" data-testid="avatar-speed-control" role="group" aria-label="ASL signer playback speed">
                      {STAGE_SPEED_OPTIONS.map((rate) => (
                        <button key={rate} type="button" className="stage-speed-chip tabular-nums" aria-pressed={previewPlaybackRate === rate} onClick={() => onChangePlaybackRate(rate)}>
                          {rate}×
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {onToggleMirror ? (
                    <button type="button" className="stage-mirror-chip" data-testid="avatar-mirror-toggle" aria-pressed={previewMirrored} aria-label="Mirror ASL signer horizontally" onClick={onToggleMirror}>
                      <FlipHorizontalIcon size={14} /><span>Mirror</span>
                    </button>
                  ) : null}
                </div>
              ) : null}

              {showTuner ? (
                <button type="button" className="stage-popover-item" aria-expanded={alphaTunerOpen} aria-controls="alpha-tuner-panel" onClick={() => setAlphaTunerOpen((prev) => !prev)}>
                  <SparkTuneIcon size={16} /><span>Alpha Matte Tuner</span>
                  <span className="stage-popover-val">{alphaTunerOpen ? 'Hide' : PRESET_LABELS[alphaTuner.preset]}</span>
                </button>
              ) : null}

              <button type="button" role="menuitem" className="stage-popover-item" onClick={() => { setAvatarMenuOpen(false); onStopPreviewAndSigning(); }}>
                <StopIcon size={16} /><span>Stop Signing</span>
                <span className="stage-popover-val">Reset</span>
              </button>
            </div>

            {showTuner && alphaTunerOpen ? (
              <div className="alpha-tuner-section">
                <Suspense fallback={null}>
                  <AlphaTunerPanel alphaTuner={alphaTuner} onChangeAlphaTunerParam={onChangeAlphaTunerParam!} onApplyAlphaPreset={onApplyAlphaPreset!} />
                </Suspense>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {!kioskMode ? (
        <button type="button" className="stage-pill-control" aria-label="Open Pin Studio drawer for pins, Q&A, glossary, and undo history" onClick={() => { setAvatarMenuOpen(false); onOpenPinDrawer(); }}>
          <SlidersIcon size={16} /><span>Pin Studio</span>
        </button>
      ) : null}

      {onOpenStudyDialog && !kioskMode ? (
        <button type="button" className="stage-pill-control" aria-label="Open Deaf Study Studio for Pin Quiz and ASL Glossary Flashcards" onClick={() => { setAvatarMenuOpen(false); onOpenStudyDialog(); }}>
          <BookOpenIcon size={16} /><span>Study</span>
        </button>
      ) : null}
    </div>
  );
}
