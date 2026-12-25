import { useEffect, useRef, useState } from 'react';
import {
  buildStandaloneHtmlBundleAsync,
  buildWebVtt,
  getSightlineEngine,
  triggerFileDownload,
} from '../state/engine-bridge';
import type {
  ExhibitAsset,
  StageMode,
  TargetLanguage,
  TranscriptSegment,
} from '../state/types';
import { ExportIcon, MicrophoneIcon, SigningHandIcon } from './Icons';

export interface ActionDockProps {
  exhibit: ExhibitAsset;
  segments: TranscriptSegment[];
  translatedCaption: string;
  targetLanguage: TargetLanguage;
  stageMode: StageMode;
  replyTrayOpen: boolean;
  hearingReplyDraft: string;
  micActive: boolean;
  byokKey: string | null;
  guardrailBlocked: boolean;
  publishingCloud?: boolean;
  lastShareUrl?: string | null;
  onAskInAsl: () => void;
  onToggleReplyTray: () => void;
  onToggleMic: () => void;
  onChangeReplyDraft: (value: string) => void;
  onSubmitHearingReply: (text: string, options?: { saveToPinThread?: boolean }) => void;
  onShareCloudLink?: () => Promise<{ ok: boolean; shareUrl?: string }>;
  onOpenQrJoin?: () => void;
  onExportDeckJson?: () => void;
  onAnnounce: (msg: string) => void;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to encode diagram asset.'));
    reader.readAsDataURL(blob);
  });
}

async function resolveInlineExhibitImage(
  plateImage: string,
  fallbackImage?: string,
): Promise<string> {
  if (/^data:image\//i.test(plateImage)) return plateImage;
  const tryFetch = async (url: string): Promise<string | null> => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      return await blobToDataUrl(blob);
    } catch {
      return null;
    }
  };
  const primary = await tryFetch(plateImage);
  if (primary) return primary;
  if (fallbackImage && fallbackImage !== plateImage) {
    const fallback = await tryFetch(fallbackImage);
    if (fallback) return fallback;
  }
  return plateImage;
}

function buildWordCountTimedSegments(
  exhibit: ExhibitAsset,
  segments: TranscriptSegment[],
): Array<{ text: string; start: number; end: number }> {
  const liveTimed = segments.filter(
    (s) =>
      s.source === 'slr_batch' &&
      typeof s.startSec === 'number' &&
      typeof s.endSec === 'number' &&
      s.endSec > s.startSec &&
      s.text.trim().length > 0,
  );
  if (liveTimed.length > 0) {
    return liveTimed.map((s) => ({
      text: s.text.trim(),
      start: Math.round(s.startSec! * 10) / 10,
      end: Math.round(s.endSec! * 10) / 10,
    }));
  }

  let cursor = 0;
  return exhibit.pins.map((pin) => {
    const clean = pin.signingScript.trim();
    const wordCount = clean.split(/\s+/).filter(Boolean).length;
    const duration = Math.max(1.8, Math.round((wordCount / 2.4) * 10) / 10);
    const start = Math.round(cursor * 10) / 10;
    const end = Math.round((cursor + duration) * 10) / 10;
    cursor = end + 0.6;
    return { text: clean, start, end };
  });
}

export function ActionDock({
  exhibit,
  segments,
  translatedCaption,
  targetLanguage,
  stageMode,
  replyTrayOpen,
  hearingReplyDraft,
  micActive,
  byokKey,
  guardrailBlocked,
  publishingCloud = false,
  lastShareUrl = null,
  onAskInAsl,
  onToggleReplyTray,
  onToggleMic,
  onChangeReplyDraft,
  onSubmitHearingReply,
  onShareCloudLink,
  onOpenQrJoin,
  onExportDeckJson,
  onAnnounce,
}: ActionDockProps) {
  const exportWrapRef = useRef<HTMLDivElement | null>(null);
  const exportTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportPopoverRef = useRef<HTMLDivElement | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingMp3, setExportingMp3] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [saveToPinQa, setSaveToPinQa] = useState(true);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 833px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 833px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!exportOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setExportOpen(false);
        exportTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (exportWrapRef.current && !exportWrapRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [exportOpen]);

  const handleExportMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      exportPopoverRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
    );
    if (items.length === 0) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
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

  const slug = exhibit.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();

  const handleExportVtt = () => {
    const vtt = buildWebVtt(segments, exhibit.pins);
    triggerFileDownload(
      new Blob([vtt], { type: 'text/vtt;charset=utf-8' }),
      `sightline-${slug}.vtt`,
    );
    setExportOpen(false);
    onAnnounce('Exported WebVTT caption track.');
  };

  const handleExportHtml = async () => {
    setExportingHtml(true);
    try {
      const inlinePlate = await resolveInlineExhibitImage(
        exhibit.plateImage,
        exhibit.plateFallbackImage,
      );
      const exhibitWithEmbeddedPlate: ExhibitAsset = {
        ...exhibit,
        plateImage: inlinePlate,
      };
      // Eval-v1.2 Mandate #2 FIX: Never concatenate all 4 pins into translatedCaptions[lang].
      // engine-bridge.ts already builds clean 4-item per-pin Braille editions for es/ko/fr/zh.
      const translatedCaptions: Record<string, string> =
        targetLanguage !== 'en' && translatedCaption
          ? { [targetLanguage]: translatedCaption }
          : {};

      const html = await buildStandaloneHtmlBundleAsync({
        exhibit: exhibitWithEmbeddedPlate,
        segments,
        translatedCaptions,
        activeLanguage: targetLanguage,
      });
      triggerFileDownload(
        new Blob([html], { type: 'text/html;charset=utf-8' }),
        `sightline-${slug}-bundle.html`,
      );
      onAnnounce('Exported standalone Braille-ready HTML bundle with embedded diagram.');
    } finally {
      setExportingHtml(false);
      setExportOpen(false);
    }
  };

  const handleExportMp3 = async () => {
    if (guardrailBlocked) {
      onAnnounce('Voiceover MP3 export is blocked while a Sign-Speak Terms §3.5 restriction is active.');
      setExportOpen(false);
      return;
    }

    setExportingMp3(true);
    try {
      const timed = buildWordCountTimedSegments(exhibit, segments);
      const blob = await getSightlineEngine().exportVoiceoverMp3({
        exhibitSlug: slug,
        segments: timed,
        byokKey,
      });
      triggerFileDownload(blob, `sightline-${slug}-voiceover.mp3`);
      onAnnounce('Exported synchronized MP3 voiceover.');
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : '';
      onAnnounce(
        msg
          ? `Voiceover MP3 failed: ${msg}`
          : 'Voiceover MP3 requires an active Sign-Speak Worker endpoint. WebVTT and HTML exports work offline.',
      );
    } finally {
      setExportingMp3(false);
      setExportOpen(false);
    }
  };

  const handleShareCloud = async () => {
    if (!onShareCloudLink) return;
    const res = await onShareCloudLink();
    if (res.ok) {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 3200);
    }
    setExportOpen(false);
  };

  const handleExportDeckJson = () => {
    onExportDeckJson?.();
    setExportOpen(false);
  };

  return (
    <section className="action-dock" aria-label="Primary communication actions">
      <div className="action-dock-pill">
        <div className="dock-group">
          {/* Mandate #5: Strictly 1 velvet sky-blue CTA per view (Ask in ASL in Explore; Pin Annotation in Bidirectional) */}
          <button
            type="button"
            className={`${stageMode === 'explore' ? 'btn-primary-pill' : 'btn-outline-pill'} dock-ask-cta`}
            aria-pressed={stageMode === 'bidirectional'}
            disabled={guardrailBlocked}
            onClick={onAskInAsl}
          >
            <SigningHandIcon size={18} />
            <span>{stageMode === 'bidirectional' ? 'Back to Stage' : 'Ask in ASL'}</span>
          </button>
        </div>

        <div className="dock-group">
          <button
            type="button"
            className="dock-action-btn"
            aria-expanded={replyTrayOpen}
            disabled={guardrailBlocked}
            onClick={onToggleReplyTray}
          >
            <MicrophoneIcon size={17} />
            <span>{isMobileViewport ? 'Reply' : 'Hearing Reply'}</span>
          </button>
        </div>

        <div className="dock-group export-menu-wrap" ref={exportWrapRef}>
          <button
            ref={exportTriggerRef}
            type="button"
            className="dock-action-btn"
            aria-expanded={exportOpen}
            aria-haspopup="menu"
            onClick={() => setExportOpen((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setExportOpen(true);
                requestAnimationFrame(() => {
                  exportPopoverRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
                });
              }
            }}
          >
            <ExportIcon size={17} />
            <span>{isMobileViewport ? 'Export' : 'Export Bundle'}</span>
          </button>

          {exportOpen ? (
            <div
              ref={exportPopoverRef}
              className="export-popover"
              role="menu"
              aria-label="Export and share formats"
              onKeyDown={handleExportMenuKeyDown}
            >
              {onShareCloudLink ? (
                <button
                  type="button"
                  role="menuitem"
                  className="export-menu-item"
                  disabled={publishingCloud || guardrailBlocked}
                  onClick={() => void handleShareCloud()}
                >
                  <span className="export-item-title">
                    {publishingCloud ? 'Sharing…' : 'Share Cloud Link'}
                  </span>
                  <span className="export-item-sub">
                    {shareCopied ? 'Copied' : lastShareUrl ? 'Update' : 'URL'}
                  </span>
                </button>
              ) : null}
              {onOpenQrJoin ? (
                <button
                  type="button"
                  role="menuitem"
                  className="export-menu-item"
                  onClick={() => {
                    setExportOpen(false);
                    onOpenQrJoin();
                  }}
                >
                  <span className="export-item-title">Mobile QR Join</span>
                  <span className="export-item-sub">QR</span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="export-menu-item"
                disabled={exportingHtml}
                onClick={() => void handleExportHtml()}
              >
                <span className="export-item-title">
                  {exportingHtml ? 'Packaging…' : 'Interactive Player (.html)'}
                </span>
                <span className="export-item-sub">Offline</span>
              </button>
              {onExportDeckJson ? (
                <button
                  type="button"
                  role="menuitem"
                  className="export-menu-item"
                  onClick={handleExportDeckJson}
                >
                  <span className="export-item-title">Deck Backup (.json)</span>
                  <span className="export-item-sub">JSON</span>
                </button>
              ) : null}
              <button type="button" role="menuitem" className="export-menu-item" onClick={handleExportVtt}>
                <span className="export-item-title">Captions (.vtt)</span>
                <span className="export-item-sub">WebVTT</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="export-menu-item"
                disabled={exportingMp3 || guardrailBlocked}
                onClick={() => void handleExportMp3()}
              >
                <span className="export-item-title">
                  {exportingMp3 ? 'Synthesizing…' : 'Voiceover (.mp3)'}
                </span>
                <span className="export-item-sub">TTS</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Inline Hearing Reply Tray: supports live asr.1 Mic toggle, typed signing, and Save to Pin Q&A */}
      {replyTrayOpen ? (
        <div className="reply-tray">
          <form
            className="reply-tray-card"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitHearingReply(hearingReplyDraft, { saveToPinThread: saveToPinQa });
            }}
          >
            <button
              type="button"
              className="btn-pearl"
              aria-pressed={micActive}
              disabled={guardrailBlocked}
              onClick={onToggleMic}
            >
              <MicrophoneIcon size={16} />
              <span>{micActive ? 'Mute Mic' : 'Mic (asr.1)'}</span>
            </button>

            <label htmlFor="hearing-reply-input" className="visually-hidden">
              Type a hearing reply for the spatial ASL avatar
            </label>
            <input
              id="hearing-reply-input"
              type="text"
              className="reply-input"
              placeholder={
                micActive
                  ? 'Listening via Sign-Speak asr.1, or type a reply…'
                  : 'Type a reply for the spatial ASL avatar to sign…'
              }
              value={hearingReplyDraft}
              onChange={(e) => onChangeReplyDraft(e.target.value)}
              required
            />
            <label htmlFor="hearing-save-qa" className="reply-save-qa-label">
              <input
                id="hearing-save-qa"
                type="checkbox"
                className="reply-save-qa-checkbox"
                checked={saveToPinQa}
                onChange={(e) => setSaveToPinQa(e.target.checked)}
              />
              <span>Save to Pin Q&amp;A</span>
            </label>
            <button type="submit" className="utility-commit-btn" disabled={guardrailBlocked}>
              Sign on Avatar
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
