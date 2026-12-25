import type { CSSProperties } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CaptionScale,
  ContrastMode,
  ExhibitAsset,
  SessionOrigin,
  SessionPhase,
  StageMode,
  TargetLanguage,
} from '../state/types';
import { MenuIcon, SettingsGearIcon, SightlineMarkIcon, UploadIcon } from './Icons';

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
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pillMetrics, setPillMetrics] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  const isLive =
    sessionPhase === 'active' ||
    sessionPhase === 'connecting' ||
    sessionPhase === 'minting' ||
    sessionPhase === 'waiting' ||
    sessionPhase === 'admitted';

  // Measure active exhibit tab inside the floating capsule for GPU sliding pill (transform-only)
  const measureActivePill = useCallback(() => {
    const activeBtn = tabRefs.current.get(activeExhibitId);
    if (!activeBtn || activeBtn.offsetWidth <= 0) return;
    setPillMetrics((prev) => {
      const nextX = activeBtn.offsetLeft;
      const nextW = activeBtn.offsetWidth;
      if (prev.ready && prev.x === nextX && prev.w === nextW) return prev;
      return { x: nextX, w: nextW, ready: true };
    });
  }, [activeExhibitId]);

  useLayoutEffect(() => {
    measureActivePill();
  }, [measureActivePill, exhibits]);

  useEffect(() => {
    const listEl = tabListRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureActivePill());
    ro.observe(listEl);
    window.addEventListener('resize', measureActivePill, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureActivePill);
    };
  }, [measureActivePill]);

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

  const useVelvetSessionCta = !isLive && stageMode === 'explore';
  const hasSettingsBadge = contrastMode === 'theater' || byokActive || targetLanguage !== 'en';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onUploadFile(file);
    e.target.value = '';
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key === 'Home') {
      e.preventDefault();
      const first = exhibits[0];
      if (first) {
        onSelectExhibit(first.id);
        tabRefs.current.get(first.id)?.focus();
      }
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      const last = exhibits[exhibits.length - 1];
      if (last) {
        onSelectExhibit(last.id);
        tabRefs.current.get(last.id)?.focus();
      }
      return;
    }
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const next = exhibits[(index + delta + exhibits.length) % exhibits.length];
    if (next) {
      onSelectExhibit(next.id);
      tabRefs.current.get(next.id)?.focus();
    }
  };

  const tabPillVars = {
    '--tab-pill-x': `${pillMetrics.x}px`,
    '--tab-pill-w': `${pillMetrics.w}px`,
  } as CSSProperties;

  return (
    <header className="subnav">
      <div className="subnav-inner">
        <div className="brand-group">
          <span className="brand-mark">
            <SightlineMarkIcon size={20} />
          </span>
          <h1 className="brand-heading" id="sightline-main-heading" tabIndex={-1}>
            <span className="brand-title">Sightline</span>
            <span className="visually-hidden"> Spatial ASL for visual exhibits</span>
          </h1>
        </div>

        <nav className="subnav-center" aria-label="Exhibits">
          <div className="exhibit-switch-pill subnav-desktop-only">
            <div
              ref={tabListRef}
              className="exhibit-tabs"
              role="tablist"
              aria-label="Museum and custom exhibits"
              data-pill-ready={pillMetrics.ready ? 'true' : 'false'}
              style={tabPillVars}
            >
              {pillMetrics.ready ? <span className="exhibit-sliding-pill" aria-hidden="true" /> : null}
              {exhibits.map((item, idx) => {
                const selected = item.id === activeExhibitId;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      if (el) tabRefs.current.set(item.id, el);
                      else tabRefs.current.delete(item.id);
                    }}
                    type="button"
                    role="tab"
                    className="exhibit-tab-btn"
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
              type="button"
              className="subnav-settings-btn"
              data-active={hasSettingsBadge ? 'true' : 'false'}
              aria-expanded={settingsOpen}
              aria-haspopup="menu"
              aria-controls="desktop-settings-popover"
              aria-label="Display, language, and API key settings"
              onClick={() => setSettingsOpen((prev) => !prev)}
            >
              <SettingsGearIcon size={18} />
              {hasSettingsBadge ? <span className="settings-active-dot" aria-hidden="true" /> : null}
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
            className={`${useVelvetSessionCta ? 'btn-primary-pill' : 'btn-outline-pill'} subnav-desktop-only`}
            disabled={guardrailBlocked && !isLive}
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
