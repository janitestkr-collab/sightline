import { useState } from 'react';
import {
  buildStandaloneHtmlBundle,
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
  byokKey: string | null;
  guardrailBlocked: boolean;
  onAskInAsl: () => void;
  onRunSampleAsl: () => void;
  onToggleReplyTray: () => void;
  onChangeReplyDraft: (value: string) => void;
  onSubmitHearingReply: (text: string) => void;
  onAnnounce: (msg: string) => void;
}

export function ActionDock({
  exhibit,
  segments,
  translatedCaption,
  targetLanguage,
  stageMode,
  replyTrayOpen,
  hearingReplyDraft,
  byokKey,
  guardrailBlocked,
  onAskInAsl,
  onRunSampleAsl,
  onToggleReplyTray,
  onChangeReplyDraft,
  onSubmitHearingReply,
  onAnnounce,
}: ActionDockProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingMp3, setExportingMp3] = useState(false);

  const slug = exhibit.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();

  const handleExportVtt = () => {
    const vtt = buildWebVtt(segments, exhibit.pins);
    triggerFileDownload(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }), `sightline-${slug}.vtt`);
    setExportOpen(false);
    onAnnounce('Exported WebVTT caption track.');
  };

  const handleExportHtml = () => {
    const html = buildStandaloneHtmlBundle({
      exhibit,
      segments,
      translatedCaptions:
        targetLanguage !== 'en' && translatedCaption
          ? { [targetLanguage]: translatedCaption }
          : {},
      activeLanguage: targetLanguage,
    });
    triggerFileDownload(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      `sightline-${slug}-bundle.html`,
    );
    setExportOpen(false);
    onAnnounce('Exported standalone Braille-ready HTML bundle.');
  };

  const handleExportMp3 = async () => {
    setExportingMp3(true);
    try {
      const timed = exhibit.pins.map((p, idx) => ({
        text: p.signingScript,
        start: idx * 5,
        end: idx * 5 + 4.5,
      }));
      const blob = await getSightlineEngine().exportVoiceoverMp3({
        exhibitSlug: slug,
        segments: timed,
        byokKey,
      });
      triggerFileDownload(blob, `sightline-${slug}-voiceover.mp3`);
      onAnnounce('Exported synchronized MP3 voiceover.');
    } catch {
      onAnnounce('Voiceover MP3 requires an active Sign-Speak Worker endpoint. WebVTT and HTML exports work offline.');
    } finally {
      setExportingMp3(false);
      setExportOpen(false);
    }
  };

  return (
    <section className="action-dock" aria-label="Primary communication actions">
      <div className="action-dock-inner">
        {/* Group 1: Ask in ASL (with Signing-Hand Icon) + Zero-Biometric Sample */}
        <div className="dock-group">
          <button
            type="button"
            className="dock-action-btn"
            aria-pressed={stageMode === 'bidirectional'}
            disabled={guardrailBlocked}
            onClick={onAskInAsl}
          >
            <SigningHandIcon size={20} />
            <span>Ask in ASL</span>
          </button>
          <button
            type="button"
            className="btn-pearl"
            disabled={guardrailBlocked}
            onClick={onRunSampleAsl}
          >
            Sample 18s
          </button>
        </div>

        <span className="dock-divider" aria-hidden="true" />

        {/* Group 2: Hearing Reply */}
        <div className="dock-group">
          <button
            type="button"
            className="dock-action-btn"
            aria-expanded={replyTrayOpen}
            disabled={guardrailBlocked}
            onClick={onToggleReplyTray}
          >
            <MicrophoneIcon size={19} />
            <span>Hearing Reply</span>
          </button>
        </div>

        <span className="dock-divider" aria-hidden="true" />

        {/* Group 3: Export (.vtt / .mp3 / .html) */}
        <div className="dock-group export-menu-wrap">
          <button
            type="button"
            className="dock-action-btn"
            aria-expanded={exportOpen}
            aria-haspopup="menu"
            onClick={() => setExportOpen((prev) => !prev)}
          >
            <ExportIcon size={19} />
            <span>Export Bundle</span>
          </button>

          {exportOpen ? (
            <div className="export-popover" role="menu" aria-label="Export formats">
              <button type="button" role="menuitem" className="export-menu-item" onClick={handleExportVtt}>
                <span className="export-item-title">Captions (.vtt)</span>
                <span className="export-item-sub">Offline WebVTT</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="export-menu-item"
                disabled={exportingMp3}
                onClick={() => void handleExportMp3()}
              >
                <span className="export-item-title">
                  {exportingMp3 ? 'Synthesizing…' : 'Voiceover (.mp3)'}
                </span>
                <span className="export-item-sub">Sign-Speak TTS API</span>
              </button>
              <button type="button" role="menuitem" className="export-menu-item" onClick={handleExportHtml}>
                <span className="export-item-title">Offline Archive (.html)</span>
                <span className="export-item-sub">Offline Braille HTML</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Inline Hearing Reply Tray — signs directly through SLG.3 avatar + karaoke TTS */}
      {replyTrayOpen ? (
        <div className="reply-tray">
          <form
            className="reply-tray-card"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitHearingReply(hearingReplyDraft);
            }}
          >
            <label htmlFor="hearing-reply-input" className="visually-hidden">
              Type a hearing reply for the spatial ASL avatar
            </label>
            <input
              id="hearing-reply-input"
              type="text"
              className="reply-input"
              placeholder="Type a reply for the spatial ASL avatar to sign…"
              value={hearingReplyDraft}
              onChange={(e) => onChangeReplyDraft(e.target.value)}
              required
            />
            <button type="submit" className="btn-dark-utility">
              Sign on Avatar
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
