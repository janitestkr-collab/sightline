import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type {
  CaptionScale,
  ContrastMode,
  ExhibitAsset,
  SessionOrigin,
  SessionPhase,
  StageMode,
  TargetLanguage,
} from '../state/types';
import {
  ChevronDownIcon,
  LibraryIcon,
  MenuIcon,
  SettingsGearIcon,
  SightlineMarkIcon,
  UploadIcon,
} from './Icons';
import { prefetchSessionReceiptEmblem } from './asset-prefetch';

const ExhibitLibraryPopover = lazy(() =>
  import('./ExhibitLibraryPopover').then((m) => ({ default: m.ExhibitLibraryPopover })),
);

export interface SubNavBarProps {
  exhibits: ExhibitAsset[];
  activeExhibitId: string;
  stageMode: StageMode;
  captionScale: CaptionScale;
  contrastMode: ContrastMode;
  targetLanguage: TargetLanguage;
  byokActive: boolean;
  apiAvailable: boolean;
  sessionPhase: SessionPhase;
  sessionOrigin: SessionOrigin;
  guardrailBlocked: boolean;
  kioskMode?: boolean;
  onSelectExhibit: (id: string) => void;
  onDeleteCustomExhibit?: (id: string) => void;
  onRenameCustomExhibit?: (id: string, title: string) => void;
  onUploadFile: (file: File) => void;
  onImportDeckJson?: (file: File) => void;
  onCycleCaptionScale: () => void;
  onToggleContrast: () => void;
  onChangeLanguage: (lang: TargetLanguage) => void;
  onOpenByok: () => void;
  onToggleKioskMode?: () => void;
  onOpenQrJoin?: () => void;
  onOpenCommandPalette?: () => void;
  onEnsureLibraryHydrated?: () => void;
  onToggleLiveSession: () => void;
}

const LANGUAGES: Array<{ code: TargetLanguage; label: string }> = [
  { code: 'en', label: 'EN' },
  { code: 'es', label: 'ES' },
  { code: 'ko', label: 'KO' },
  { code: 'fr', label: 'FR' },
  { code: 'zh', label: 'ZH' },
];

export function SubNavBar({
  exhibits,
  activeExhibitId,
  stageMode,
  captionScale,
  contrastMode,
  targetLanguage,
  byokActive,
  apiAvailable,
  sessionPhase,
  sessionOrigin,
  guardrailBlocked,
  kioskMode = false,
  onSelectExhibit,
  onDeleteCustomExhibit,
  onRenameCustomExhibit,
  onUploadFile,
  onImportDeckJson,
  onCycleCaptionScale,
  onToggleContrast,
  onChangeLanguage,
  onOpenByok,
  onToggleKioskMode,
  onOpenQrJoin,
  onOpenCommandPalette,
  onEnsureLibraryHydrated,
  onToggleLiveSession,
}: SubNavBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const deckImportInputRef = useRef<HTMLInputElement | null>(null);
  const libraryTriggerRef = useRef<HTMLButtonElement | null>(null);
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const settingsPopoverRef = useRef<HTMLDivElement | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeExhibit = exhibits.find((e) => e.id === activeExhibitId) ?? exhibits[0]!;
  const curatedExhibits = exhibits.filter((e) => e.sourceKind === 'builtin');
  const customExhibits = exhibits.filter((e) => e.sourceKind === 'custom');

  const isLive =
    sessionPhase === 'active' ||
    sessionPhase === 'connecting' ||
    sessionPhase === 'minting' ||
    sessionPhase === 'waiting' ||
    sessionPhase === 'admitted';

  // Close desktop settings popover on Escape (restoring focus to trigger) or outside click
  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
        settingsTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (settingsWrapRef.current && !settingsWrapRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [settingsOpen]);

  const handleSettingsMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
    const items = Array.from(
      settingsPopoverRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), select:not(:disabled)',
      ) ?? [],
    );
    if (items.length === 0) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const nextIdx =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : current < 0
            ? 0
            : (current + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[nextIdx]?.focus();
  };

  const primaryCtaLabel = isLive
    ? sessionOrigin === 'local_preview'
      ? 'End Preview'
      : 'End Session'
    : apiAvailable || byokActive
      ? 'Start Live Session'
      : 'Start Preview';

  const hasSettingsBadge = contrastMode === 'theater' || byokActive || targetLanguage !== 'en';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onUploadFile(file);
    e.target.value = '';
  };

  const handleDeckJsonChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onImportDeckJson) onImportDeckJson(file);
    e.target.value = '';
  };

  return (
    <header className="subnav">
      <div className="subnav-inner">
        <div className="brand-group">
          <span className="brand-mark">
            <SightlineMarkIcon size={20} />
          </span>
          <h1 className="brand-heading" id="sightline-main-heading" tabIndex={-1}>
            <span className="brand-title">Sightline</span>
            <span className="visually-hidden">: </span>
            <span className="brand-subtitle">Spatial ASL for visual exhibits</span>
          </h1>
        </div>

        <nav className="subnav-center" aria-label="Exhibits">
          <div className="exhibit-switch-pill subnav-desktop-only">
            <div className="exhibit-library-anchor">
              <button
                ref={libraryTriggerRef}
                type="button"
                className="exhibit-library-trigger"
                aria-expanded={libraryOpen}
                aria-haspopup="menu"
                aria-controls="exhibit-library-popover"
                onClick={() => {
                  setSettingsOpen(false);
                  if (!libraryOpen) onEnsureLibraryHydrated?.();
                  setLibraryOpen((prev) => !prev);
                }}
              >
                <LibraryIcon size={15} />
                <span>{activeExhibit.shortLabel}</span>
                <span className="library-count-badge tabular-nums">{exhibits.length}</span>
                <ChevronDownIcon size={14} />
              </button>

              {libraryOpen ? (
                <Suspense fallback={null}>
                  <ExhibitLibraryPopover
                    open={libraryOpen}
                    exhibits={exhibits}
                    activeExhibitId={activeExhibitId}
                    triggerRef={libraryTriggerRef}
                    onSelectExhibit={onSelectExhibit}
                    onDeleteCustomExhibit={onDeleteCustomExhibit}
                    onRenameCustomExhibit={onRenameCustomExhibit}
                    onImportDeckClick={() => deckImportInputRef.current?.click()}
                    onClose={() => setLibraryOpen(false)}
                  />
                </Suspense>
              ) : null}
            </div>

            <span className="capsule-divider" aria-hidden="true" />

            <button
              type="button"
              className="capsule-upload-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadIcon size={14} />
              <span>Upload</span>
            </button>
          </div>

          <select
            className="mobile-exhibit-select"
            aria-label="Select museum or custom exhibit"
            value={activeExhibitId}
            onChange={(e) => onSelectExhibit(e.target.value)}
          >
            <optgroup label="Curated Exhibits">
              {curatedExhibits.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.shortLabel}
                </option>
              ))}
            </optgroup>
            {customExhibits.length > 0 ? (
              <optgroup label="My Decks">
                {customExhibits.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.shortLabel}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.svg,.pdf,image/png,image/jpeg,image/webp,image/svg+xml,application/pdf"
            className="visually-hidden"
            aria-label="Upload slide, diagram, or PDF"
            onChange={handleFileChange}
          />
          <input
            ref={deckImportInputRef}
            type="file"
            accept=".json,.sightline.json,application/json"
            className="visually-hidden"
            aria-label="Import Sightline deck JSON file"
            onChange={handleDeckJsonChange}
          />
        </nav>

        <div className="subnav-controls">
          <button
            type="button"
            className="btn-matte-pill subnav-scale-pill subnav-desktop-only tabular-nums"
            aria-label={`Caption text size ${captionScale} pixels. Activate to change.`}
            onClick={onCycleCaptionScale}
          >
            Aa {captionScale}
          </button>

          <div className="subnav-settings-wrap subnav-desktop-only" ref={settingsWrapRef}>
            <button
              ref={settingsTriggerRef}
              type="button"
              className="subnav-settings-btn"
              data-active={hasSettingsBadge ? 'true' : 'false'}
              aria-expanded={settingsOpen}
              aria-haspopup="menu"
              aria-controls="desktop-settings-popover"
              aria-label="Display, language, and API key settings"
              onClick={() => {
                setLibraryOpen(false);
                setSettingsOpen((prev) => !prev);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setLibraryOpen(false);
                  setSettingsOpen(true);
                  requestAnimationFrame(() => {
                    settingsPopoverRef.current?.querySelector<HTMLElement>('button, select')?.focus();
                  });
                }
              }}
            >
              <SettingsGearIcon size={18} />
              {hasSettingsBadge ? <span className="settings-active-dot" aria-hidden="true" /> : null}
            </button>

            {settingsOpen ? (
              <div
                ref={settingsPopoverRef}
                id="desktop-settings-popover"
                className="subnav-settings-popover"
                role="menu"
                aria-label="Display, language, and API settings"
                onKeyDown={handleSettingsMenuKeyDown}
              >
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={contrastMode === 'theater'}
                  className="settings-menu-row"
                  onClick={onToggleContrast}
                >
                  <span>21:1 Theater Mode</span>
                  <span className="settings-row-value">
                    {contrastMode === 'theater' ? 'On' : 'Off'}
                  </span>
                </button>

                <div className="settings-menu-field">
                  <label htmlFor="desktop-lang-select" className="settings-field-label">
                    Caption Language
                  </label>
                  <select
                    id="desktop-lang-select"
                    className="lang-select"
                    value={targetLanguage}
                    onChange={(e) => onChangeLanguage(e.target.value as TargetLanguage)}
                  >
                    {LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  className="settings-menu-row"
                  onClick={() => {
                    setSettingsOpen(false);
                    onOpenByok();
                  }}
                >
                  <span>API Key &amp; Budget</span>
                  <span className="settings-row-value">
                    {byokActive ? 'BYOK Active' : apiAvailable ? 'Demo Pool' : 'Offline'}
                  </span>
                </button>

                {onToggleKioskMode ? (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={kioskMode}
                    className="settings-menu-row"
                    onClick={() => {
                      setSettingsOpen(false);
                      onToggleKioskMode();
                    }}
                  >
                    <span>Kiosk / Presenter Mode</span>
                    <span className="settings-row-value">{kioskMode ? 'On' : 'Off'}</span>
                  </button>
                ) : null}

                {onOpenQrJoin ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="settings-menu-row"
                    onClick={() => {
                      setSettingsOpen(false);
                      onOpenQrJoin();
                    }}
                  >
                    <span>Mobile QR Join</span>
                    <span className="settings-row-value">Placard</span>
                  </button>
                ) : null}

                {onOpenCommandPalette ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="settings-menu-row"
                    onClick={() => {
                      setSettingsOpen(false);
                      onOpenCommandPalette();
                    }}
                  >
                    <span>Command Palette</span>
                    <span className="settings-row-value">Ctrl+K</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Mandate #5: Strictly 1 velvet sky-blue CTA per view (Ask in ASL / Pin Annotation); session toggle stays calm matte outline */}
          <button
            type="button"
            className="btn-outline-pill subnav-desktop-only"
            data-live={isLive ? 'true' : 'false'}
            data-stage-mode={stageMode}
            disabled={guardrailBlocked && !isLive}
            onMouseEnter={prefetchSessionReceiptEmblem}
            onFocus={prefetchSessionReceiptEmblem}
            onClick={onToggleLiveSession}
          >
            {primaryCtaLabel}
          </button>

          <button
            type="button"
            className="subnav-settings-btn mobile-menu-trigger"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-controls-sheet"
            aria-label="Workspace settings and live controls"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <MenuIcon size={20} />
          </button>
        </div>
      </div>

      {mobileMenuOpen ? (
        <div id="mobile-controls-sheet" className="mobile-controls-sheet">
          <button
            type="button"
            className="btn-matte-pill"
            onClick={() => {
              setMobileMenuOpen(false);
              fileInputRef.current?.click();
            }}
          >
            <UploadIcon size={15} />
            <span>Upload Slide/PDF</span>
          </button>
          {onImportDeckJson ? (
            <button
              type="button"
              className="btn-matte-pill"
              onClick={() => {
                setMobileMenuOpen(false);
                deckImportInputRef.current?.click();
              }}
            >
              <span>Import Deck (.json)</span>
            </button>
          ) : null}
          <button
            type="button"
            className="btn-matte-pill tabular-nums"
            onClick={onCycleCaptionScale}
          >
            Aa {captionScale}px
          </button>
          <button
            type="button"
            className="btn-matte-pill tabular-nums"
            aria-pressed={contrastMode === 'theater'}
            onClick={onToggleContrast}
          >
            21:1 Theater
          </button>
          <select
            className="lang-select"
            aria-label="Caption translation language"
            value={targetLanguage}
            onChange={(e) => onChangeLanguage(e.target.value as TargetLanguage)}
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-matte-pill"
            data-active={byokActive ? 'true' : 'false'}
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenByok();
            }}
          >
            {byokActive ? 'API Key (Active)' : 'API Key & Budget'}
          </button>
          {onToggleKioskMode ? (
            <button
              type="button"
              className="btn-matte-pill"
              aria-pressed={kioskMode}
              onClick={() => {
                setMobileMenuOpen(false);
                onToggleKioskMode();
              }}
            >
              Kiosk Mode
            </button>
          ) : null}
          {onOpenQrJoin ? (
            <button
              type="button"
              className="btn-matte-pill"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenQrJoin();
              }}
            >
              QR Join
            </button>
          ) : null}
          <button
            type="button"
            className="btn-outline-pill"
            disabled={guardrailBlocked && !isLive}
            onMouseEnter={prefetchSessionReceiptEmblem}
            onFocus={prefetchSessionReceiptEmblem}
            onClick={() => {
              setMobileMenuOpen(false);
              onToggleLiveSession();
            }}
          >
            {primaryCtaLabel}
          </button>
        </div>
      ) : null}
    </header>
  );
}
