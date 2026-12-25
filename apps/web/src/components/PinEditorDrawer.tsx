import { useEffect, useRef, useState } from 'react';
import type {
  ExhibitAsset,
  PinOrigin,
  PinThreadMessage,
  SpatialPin,
  ThreadAuthorRole,
} from '../state/types';
import {
  CloseIcon,
  LinkIcon,
  MessageIcon,
  RedoIcon,
  ResetIcon,
  SigningHandIcon,
  UndoIcon,
} from './Icons';

export interface PinEditorDrawerProps {
  open: boolean;
  exhibit: ExhibitAsset;
  activePin: SpatialPin;
  activePinThreads?: PinThreadMessage[];
  activeGlossaryHint: string;
  guardrailBlocked?: boolean;
  publishingCloud?: boolean;
  lastShareUrl?: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onClose: () => void;
  onSelectPin: (pinId: string) => void;
  onStartAddPin: () => void;
  onUpdatePin: (
    pinId: string,
    patch: Partial<SpatialPin>,
    recordHistory?: boolean | 'debounced',
  ) => void;
  onDeletePin: (pinId: string) => void;
  onResetAnchor: () => void;
  onAddGlossaryTerm: (term: string) => void;
  onRemoveGlossaryTerm: (term: string) => void;
  onSignGlossaryTerm?: (term: string) => void;
  onAddThreadMessage?: (params: {
    authorRole: ThreadAuthorRole;
    authorLabel: string;
    bodyText: string;
    signOnAvatar: boolean;
  }) => Promise<boolean>;
  onSignThreadMessage?: (msg: PinThreadMessage) => void;
  onShareCloudLink?: () => Promise<{ ok: boolean; shareUrl?: string }>;
  onExportDeckJson?: () => void;
  onImportDeckJson?: (file: File) => void;
  onReextractAutoPins?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onResetExhibit: () => void;
  onSelectPdfPage?: (pageNumber: number) => void;
  onOpenBidirectional: () => void;
}

const ORIGIN_LABELS: Partial<Record<PinOrigin, string>> = {
  auto_pdf: 'Auto PDF',
  auto_svg: 'Auto SVG',
  auto_raster: 'Auto Image',
};

const ROLE_LABELS: Record<ThreadAuthorRole, string> = {
  deaf_signer: 'Deaf Signer',
  hearing_partner: 'Hearing Reply',
  curator: 'Curator',
};

const MODALITY_LABELS: Record<string, string> = {
  slr_live: 'ASL Live',
  slr_gaze: 'IRIS Gaze',
  asr_voice: 'Voice ASR',
  typed_reply: 'Typed',
  curated: 'Curated',
};

export function PinEditorDrawer({
  open,
  exhibit,
  activePin,
  activePinThreads = [],
  activeGlossaryHint,
  guardrailBlocked = false,
  publishingCloud = false,
  lastShareUrl = null,
  canUndo,
  canRedo,
  onClose,
  onSelectPin,
  onStartAddPin,
  onUpdatePin,
  onDeletePin,
  onResetAnchor,
  onAddGlossaryTerm,
  onRemoveGlossaryTerm,
  onSignGlossaryTerm,
  onAddThreadMessage,
  onSignThreadMessage,
  onShareCloudLink,
  onExportDeckJson,
  onImportDeckJson,
  onReextractAutoPins,
  onUndo,
  onRedo,
  onResetExhibit,
  onSelectPdfPage,
  onOpenBidirectional,
}: PinEditorDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const [newTerm, setNewTerm] = useState('');
  const [threadRole, setThreadRole] = useState<ThreadAuthorRole>('deaf_signer');
  const [threadAuthor, setThreadAuthor] = useState('');
  const [threadDraft, setThreadDraft] = useState('');
  const [postingThread, setPostingThread] = useState(false);

  // Native <dialog>.showModal() with top-layer focus trap, scroll containment, and automatic focus restore
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Safari light-dismiss fallback (Modern Web Guidance) + sync close event to React state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);

    const handleBackdropClick = (event: MouseEvent) => {
      if ('closedBy' in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };
    dialog.addEventListener('click', handleBackdropClick);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [onClose]);

  const pageCount = exhibit.pageCount ?? 1;
  const currentPage = exhibit.currentPage ?? 1;

  return (
    <dialog
      ref={dialogRef}
      className="pin-drawer-dialog"
      aria-labelledby="pin-drawer-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="pin-drawer">
        <div className="pin-drawer-header">
          <div>
            <h2 id="pin-drawer-title" className="pin-drawer-title">
              Pin Studio
            </h2>
            <p className="form-hint">{exhibit.title}</p>
          </div>
          <button
            type="button"
            className="btn-pearl"
            aria-label="Close Pin Studio"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="pin-drawer-body">
          {/* History Controls + Cloud Share & JSON Import/Export */}
          <div className="drawer-section">
            <h3 className="drawer-section-heading">Workspace History &amp; Sharing</h3>
            <div className="history-bar">
              <button
                type="button"
                className="btn-pearl"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo last edit"
              >
                <UndoIcon size={16} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                className="btn-pearl"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo edit"
              >
                <RedoIcon size={16} />
                <span>Redo</span>
              </button>
              {exhibit.sourceKind === 'builtin' ? (
                <button type="button" className="btn-pearl" onClick={onResetExhibit}>
                  <ResetIcon size={16} />
                  <span>Reset Exhibit</span>
                </button>
              ) : null}
            </div>

            {onShareCloudLink || onExportDeckJson || onImportDeckJson ? (
              <div className="history-bar">
                {onShareCloudLink ? (
                  <button
                    type="button"
                    className="btn-pearl"
                    disabled={publishingCloud || guardrailBlocked}
                    onClick={() => void onShareCloudLink()}
                  >
                    <LinkIcon size={15} />
                    <span>{publishingCloud ? 'Sharing…' : 'Share Cloud Link'}</span>
                  </button>
                ) : null}
                {onExportDeckJson ? (
                  <button type="button" className="btn-pearl" onClick={onExportDeckJson}>
                    <span>Export JSON</span>
                  </button>
                ) : null}
                {onImportDeckJson ? (
                  <>
                    <button
                      type="button"
                      className="btn-pearl"
                      onClick={() => jsonFileInputRef.current?.click()}
                    >
                      <span>Import JSON</span>
                    </button>
                    <input
                      ref={jsonFileInputRef}
                      type="file"
                      accept=".json,.sightline.json,application/json"
                      className="visually-hidden"
                      aria-label="Import Sightline JSON deck backup"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onImportDeckJson(f);
                        e.target.value = '';
                      }}
                    />
                  </>
                ) : null}
              </div>
            ) : null}

            {exhibit.cloudDeckId || lastShareUrl ? (
              <p className="form-hint tabular-nums">
                Cloud deck active: {exhibit.cloudDeckId ?? lastShareUrl}
              </p>
            ) : null}
          </div>

          {/* Multi-Page PDF Stepper (shown when uploaded PDF has >1 page) */}
          {pageCount > 1 && onSelectPdfPage ? (
            <div className="drawer-section">
              <div className="pin-context-header">
                <h3 className="drawer-section-heading">PDF Page</h3>
                <span className="form-hint tabular-nums">
                  Page {currentPage} of {pageCount}
                </span>
              </div>
              <div className="history-bar">
                <button
                  type="button"
                  className="btn-pearl"
                  disabled={currentPage <= 1}
                  onClick={() => onSelectPdfPage(currentPage - 1)}
                >
                  Previous Page
                </button>
                <button
                  type="button"
                  className="btn-pearl"
                  disabled={currentPage >= pageCount}
                  onClick={() => onSelectPdfPage(currentPage + 1)}
                >
                  Next Page
                </button>
              </div>
            </div>
          ) : null}

          {/* Spatial Pin List + Place New Pin + Auto-Pin Re-Extract */}
          <div className="drawer-section">
            <div className="pin-context-header">
              <h3 className="drawer-section-heading">
                Spatial Pins ({exhibit.pins.length})
              </h3>
              <div className="drawer-header-actions">
                {exhibit.sourceKind === 'custom' && onReextractAutoPins ? (
                  <button
                    type="button"
                    className="btn-pearl"
                    onClick={onReextractAutoPins}
                  >
                    Re-Extract
                  </button>
                ) : null}
                <button
                  type="button"
                  className="utility-commit-btn"
                  onClick={() => {
                    onStartAddPin();
                    dialogRef.current?.close();
                  }}
                >
                  Place New Pin
                </button>
              </div>
            </div>

            <ul className="pin-list">
              {exhibit.pins.map((pin) => {
                const isSelected = pin.id === activePin.id;
                const originTag = pin.origin ? ORIGIN_LABELS[pin.origin] : undefined;
                return (
                  <li key={pin.id} className="pin-list-item">
                    <button
                      type="button"
                      className="pin-select-btn"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => onSelectPin(pin.id)}
                    >
                      <span className="pin-select-title">
                        <span>
                          {pin.index}. {pin.title}
                        </span>
                        {originTag ? (
                          <span className="pin-origin-pill">{originTag}</span>
                        ) : null}
                      </span>
                      <span className="tabular-nums form-hint">
                        {pageCount > 1 ? `P${pin.pageNumber ?? 1} ` : ''}
                        {Math.round(pin.x * 100)}%, {Math.round(pin.y * 100)}%
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Active Pin Editor (debounced Undo bursts + demoted Remove action) */}
          <div className="drawer-section">
            <div className="pin-context-header">
              <h3 className="drawer-section-heading">Edit Pin {activePin.index}</h3>
              {exhibit.pins.length > 1 ? (
                <button
                  type="button"
                  className="btn-quiet-danger"
                  aria-label={`Delete active pin ${activePin.index}: ${activePin.title}`}
                  onClick={() => onDeletePin(activePin.id)}
                >
                  Delete Pin
                </button>
              ) : null}
            </div>

            <div className="form-field">
              <label htmlFor="pin-title-input" className="form-label">
                Pin Title
              </label>
              <input
                id="pin-title-input"
                type="text"
                className="form-input"
                value={activePin.title}
                onChange={(e) => onUpdatePin(activePin.id, { title: e.target.value }, 'debounced')}
              />
            </div>

            <div className="coord-grid">
              <div className="form-field">
                <label htmlFor="pin-x-input" className="form-label">
                  X (%)
                </label>
                <input
                  id="pin-x-input"
                  type="number"
                  min={6}
                  max={94}
                  className="form-input tabular-nums"
                  value={Math.round(activePin.x * 100)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      onUpdatePin(
                        activePin.id,
                        { x: Math.min(0.94, Math.max(0.06, num / 100)) },
                        'debounced',
                      );
                    }
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="pin-y-input" className="form-label">
                  Y (%)
                </label>
                <input
                  id="pin-y-input"
                  type="number"
                  min={6}
                  max={94}
                  className="form-input tabular-nums"
                  value={Math.round(activePin.y * 100)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      onUpdatePin(
                        activePin.id,
                        { y: Math.min(0.94, Math.max(0.06, num / 100)) },
                        'debounced',
                      );
                    }
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="pin-r-input" className="form-label">
                  Spotlight (%)
                </label>
                <input
                  id="pin-r-input"
                  type="number"
                  min={8}
                  max={24}
                  className="form-input tabular-nums"
                  value={Math.round(activePin.radius * 100)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      onUpdatePin(
                        activePin.id,
                        { radius: Math.min(0.24, Math.max(0.08, num / 100)) },
                        'debounced',
                      );
                    }
                  }}
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="pin-summary-input" className="form-label">
                Exhibit Explanation
              </label>
              <textarea
                id="pin-summary-input"
                className="form-textarea"
                value={activePin.summary}
                onChange={(e) => onUpdatePin(activePin.id, { summary: e.target.value }, 'debounced')}
              />
            </div>

            <div className="form-field">
              <label htmlFor="pin-script-input" className="form-label">
                Spatial Avatar ASL Script
              </label>
              <textarea
                id="pin-script-input"
                className="form-textarea"
                value={activePin.signingScript}
                onChange={(e) =>
                  onUpdatePin(activePin.id, { signingScript: e.target.value }, 'debounced')
                }
              />
            </div>

            {activePin.manualAvatarAnchor ? (
              <button type="button" className="btn-pearl" onClick={onResetAnchor}>
                Reset Safe Quadrant
              </button>
            ) : null}
          </div>

          {/* Domain Glossary (fed to asr.hint and REST hint) */}
          <div className="drawer-section">
            <div className="pin-context-header">
              <h3 className="drawer-section-heading">Domain Glossary</h3>
              <span className="form-hint tabular-nums">{activeGlossaryHint.length} / 450 chars</span>
            </div>
            <p className="form-hint">
              Fed into Sign-Speak realtime asr.hint and IRIS 5 Gaze batch hint. Glossary updates apply on next live session.
            </p>
            <div className="glossary-chips">
              {exhibit.glossary.map((term) => (
                <span key={term} className="glossary-chip">
                  {onSignGlossaryTerm ? (
                    <button
                      type="button"
                      className="glossary-chip-sign"
                      disabled={guardrailBlocked}
                      aria-label={`Sign glossary term ${term} in ASL`}
                      onClick={() => onSignGlossaryTerm(term)}
                    >
                      {term}
                    </button>
                  ) : (
                    <span>{term}</span>
                  )}
                  <button
                    type="button"
                    className="glossary-chip-remove"
                    aria-label={`Remove glossary term ${term}`}
                    onClick={() => onRemoveGlossaryTerm(term)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <form
              className="glossary-add-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTerm.trim()) return;
                onAddGlossaryTerm(newTerm);
                setNewTerm('');
              }}
            >
              <label htmlFor="glossary-term-input" className="visually-hidden">
                Add domain glossary term
              </label>
              <input
                id="glossary-term-input"
                type="text"
                className="form-input"
                placeholder="Add acronym or term…"
                value={newTerm}
                onChange={(e) => setNewTerm(e.target.value)}
              />
              <button type="submit" className="utility-commit-btn">
                Add
              </button>
            </form>
          </div>

          {/* Collaborative Per-Pin Q&A Threads (Deaf Question + Hearing Reply + Sign on Avatar) */}
          {onAddThreadMessage ? (
            <div className="drawer-section">
              <div className="pin-context-header">
                <h3 className="drawer-section-heading qa-section-heading">
                  <MessageIcon size={15} />
                  <span>
                    Pin {activePin.index} Q&amp;A ({activePinThreads.length})
                  </span>
                </h3>
              </div>
              <p className="form-hint">
                Persistent Deaf and Hearing dialogue anchored to this pin. Syncs automatically when this deck has a cloud link.
              </p>

              {activePinThreads.length > 0 ? (
                <ul className="qa-thread-list">
                  {activePinThreads.map((msg) => (
                    <li key={msg.threadId} className="qa-thread-item">
                      <div className="qa-thread-meta">
                        <span
                          className="qa-role-pill"
                          data-role={msg.authorRole}
                        >
                          {ROLE_LABELS[msg.authorRole]}
                        </span>
                        <span className="qa-author-name">{msg.authorLabel}</span>
                        <span className="form-hint">
                          {MODALITY_LABELS[msg.sourceModality] ?? msg.sourceModality}
                        </span>
                      </div>
                      <p className="qa-thread-body">{msg.bodyText}</p>
                      {onSignThreadMessage ? (
                        <div className="qa-thread-actions">
                          <button
                            type="button"
                            className="qa-sign-btn"
                            disabled={guardrailBlocked}
                            onClick={() => onSignThreadMessage(msg)}
                          >
                            <SigningHandIcon size={14} />
                            <span>{msg.slgSigned ? 'Sign Again' : 'Sign on Avatar'}</span>
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="form-hint">
                  No questions or replies pinned yet. Start a Deaf or Hearing thread below.
                </p>
              )}

              <form
                className="qa-composer"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!threadDraft.trim() || postingThread) return;
                  setPostingThread(true);
                  const ok = await onAddThreadMessage({
                    authorRole: threadRole,
                    authorLabel: threadAuthor,
                    bodyText: threadDraft,
                    signOnAvatar: !guardrailBlocked,
                  });
                  setPostingThread(false);
                  if (ok) {
                    setThreadDraft('');
                  }
                }}
              >
                <div className="qa-role-switch" role="group" aria-label="Message author role">
                  <button
                    type="button"
                    className="qa-role-btn"
                    aria-pressed={threadRole === 'deaf_signer'}
                    onClick={() => setThreadRole('deaf_signer')}
                  >
                    Deaf Signer
                  </button>
                  <button
                    type="button"
                    className="qa-role-btn"
                    aria-pressed={threadRole === 'hearing_partner'}
                    onClick={() => setThreadRole('hearing_partner')}
                  >
                    Hearing Reply
                  </button>
                </div>

                <div className="form-field">
                  <label htmlFor="qa-author-input" className="visually-hidden">
                    Optional display name
                  </label>
                  <input
                    id="qa-author-input"
                    type="text"
                    className="form-input"
                    placeholder="Display name (optional)"
                    maxLength={48}
                    value={threadAuthor}
                    onChange={(e) => setThreadAuthor(e.target.value)}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="qa-body-input" className="visually-hidden">
                    Question or signed reply for Pin {activePin.index}
                  </label>
                  <textarea
                    id="qa-body-input"
                    className="form-textarea"
                    placeholder={
                      threadRole === 'deaf_signer'
                        ? 'Add a Deaf question or ASL note for this pin…'
                        : 'Write a Hearing reply to sign on the avatar…'
                    }
                    value={threadDraft}
                    onChange={(e) => setThreadDraft(e.target.value)}
                    required
                  />
                </div>

                <button
                  type="submit"
                  className="utility-commit-btn"
                  disabled={postingThread || guardrailBlocked}
                >
                  {postingThread ? 'Posting…' : 'Post & Sign'}
                </button>
              </form>
            </div>
          ) : null}

          {/* PRUNE-6: Concise 1-click bridge to Bidirectional Glance->Gaze view (no 3rd duplicate diff) */}
          <div className="drawer-section">
            <div className="pin-context-header">
              <h3 className="drawer-section-heading">IRIS 5 Gaze Refinement</h3>
              <button
                type="button"
                className="btn-pearl"
                onClick={() => {
                  dialogRef.current?.close();
                  onOpenBidirectional();
                }}
              >
                Open Bidirectional
              </button>
            </div>
            <p className="form-hint">
              Compare live Glance signing against IRIS 5 Gaze refinement alongside the full-torso camera view.
            </p>
          </div>
        </div>
      </div>
    </dialog>
  );
}
