import { useEffect, useRef, useState } from 'react';
import type {
  CaptionScale,
  ContrastMode,
  ExhibitAsset,
  SessionOrigin,
  SessionPhase,
  StageMode,
  TargetLanguage,
} from '../state/types';
import { MenuIcon, SightlineMarkIcon, SlidersIcon, UploadIcon } from './Icons';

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
  onSelectExhibit: (id: string) => void;
  onUploadFile: (file: File) => void;
  onCycleCaptionScale: () => void;
  onToggleContrast: () => void;
  onChangeLanguage: (lang: TargetLanguage) => void;
  onOpenByok: () => void;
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
  onSelectExhibit,
  onUploadFile,
  onCycleCaptionScale,
  onToggleContrast,
  onChangeLanguage,
  onOpenByok,
  onToggleLiveSession,
}: SubNavBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isLive =
    sessionPhase === 'active' ||
    sessionPhase === 'connecting' ||
    sessionPhase === 'minting' ||
    sessionPhase === 'waiting' ||
    sessionPhase === 'admitted';

  // Close desktop settings popover on Escape or outside click
  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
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

  const primaryCtaLabel = isLive
    ? sessionOrigin === 'local_preview'
      ? 'End Preview'
      : 'End Session'
    : apiAvailable || byokActive
      ? 'Start Live Session'
      : 'Start Preview';

  // Sole #0066cc Action Blue pill belongs strictly to a forward action:
  // Explore idle -> Start Live Session / Start Preview; active End Session & Bidirectional -> quiet outline pill
  const useActionBlueCta = !isLive && stageMode === 'explore';

  const hasSettingsBadge = contrastMode === 'theater' || byokActive || targetLanguage !== 'en';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onUploadFile(file);
    e.target.value = '';
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const next = exhibits[(index + delta + exhibits.length) % exhibits.length];
    if (next) onSelectExhibit(next.id);
  };

  return (
    <header className="subnav">
      <div className="subnav-inner">
        <div className="brand-group">
          <span className="brand-mark">
            <SightlineMarkIcon size={22} />
          </span>
          <h1 className="brand-heading" id="sightline-main-heading" tabIndex={-1}>
            <span className="brand-title">Sightline</span>
            <span className="brand-tagline">Spatial ASL for visual exhibits</span>
          </h1>
        </div>

        <nav className="subnav-center" aria-label="Exhibits">
          <div
            className="exhibit-tabs subnav-desktop-only"
            role="tablist"
            aria-label="Museum and custom exhibits"
          >
            {exhibits.map((item, idx) => {
              const selected = item.id === activeExhibitId;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  className="exhibit-tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => onSelectExhibit(item.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  {item.shortLabel}
                </button>
              );
            })}
          </div>

          <select
            className="mobile-exhibit-select"
            aria-label="Select museum or custom exhibit"
            value={activeExhibitId}
            onChange={(e) => onSelectExhibit(e.target.value)}
          >
            {exhibits.map((item) => (
              <option key={item.id} value={item.id}>
                {item.shortLabel}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.svg,.pdf,image/png,image/jpeg,image/webp,image/svg+xml,application/pdf"
            className="visually-hidden"
            aria-label="Upload slide, diagram, or PDF"
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn-pearl subnav-desktop-only"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon size={15} />
            <span>Upload</span>
          </button>
        </nav>

        {/* PRUNE-5: <=7 desktop SubNav controls total (3 tabs + Upload + Aa + Settings + Session CTA) */}
        <div className="subnav-controls">
          <button
            type="button"
            className="btn-pearl subnav-desktop-only tabular-nums"
            aria-label={`Caption text size ${captionScale} pixels. Activate to change.`}
            onClick={onCycleCaptionScale}
          >
            Aa {captionScale}
          </button>

          <div className="subnav-settings-wrap subnav-desktop-only" ref={settingsWrapRef}>
            <button
              type="button"
              className="btn-pearl"
              data-active={hasSettingsBadge ? 'true' : 'false'}
              aria-expanded={settingsOpen}
              aria-haspopup="menu"
              aria-controls="desktop-settings-popover"
              aria-label="Display, language, and API key settings"
              onClick={() => setSettingsOpen((prev) => !prev)}
            >
              <SlidersIcon size={15} />
              <span>{byokActive ? 'API Active' : 'Display & API'}</span>
            </button>

            {settingsOpen ? (
              <div
                id="desktop-settings-popover"
                className="subnav-settings-popover"
                role="menu"
                aria-label="Display, language, and API settings"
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
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className={`${useActionBlueCta ? 'btn-primary-pill' : 'btn-outline-pill'} subnav-desktop-only`}
            disabled={guardrailBlocked && !isLive}
            onClick={onToggleLiveSession}
          >
            {primaryCtaLabel}
          </button>

          <button
            type="button"
            className="btn-pearl mobile-menu-trigger"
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
            className="btn-pearl"
            onClick={() => {
              setMobileMenuOpen(false);
              fileInputRef.current?.click();
            }}
          >
            <UploadIcon size={15} />
            <span>Upload Slide/PDF</span>
          </button>
          <button
            type="button"
            className="btn-pearl tabular-nums"
            onClick={onCycleCaptionScale}
          >
            Aa {captionScale}px
          </button>
          <button
            type="button"
            className="btn-pearl tabular-nums"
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
            className="btn-pearl"
            data-active={byokActive ? 'true' : 'false'}
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenByok();
            }}
          >
            {byokActive ? 'API Key (Active)' : 'API Key & Budget'}
          </button>
          <button
            type="button"
            className="btn-outline-pill"
            disabled={guardrailBlocked && !isLive}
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
