import { useEffect, useRef, useState } from 'react';
import '../styles/dialogs.css';
import type { ExhibitAsset } from '../state/types';
import { CheckIcon, EditIcon, TrashIcon, UploadIcon } from './Icons';

export interface ExhibitLibraryPopoverProps {
  open: boolean;
  exhibits: ExhibitAsset[];
  activeExhibitId: string;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onSelectExhibit: (id: string) => void;
  onDeleteCustomExhibit?: (id: string) => void;
  onRenameCustomExhibit?: (id: string, title: string) => void;
  onImportDeckClick: () => void;
  onClose: () => void;
}

export function ExhibitLibraryPopover({
  open,
  exhibits,
  activeExhibitId,
  triggerRef,
  onSelectExhibit,
  onDeleteCustomExhibit,
  onRenameCustomExhibit,
  onImportDeckClick,
  onClose,
}: ExhibitLibraryPopoverProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const confirmCardRef = useRef<HTMLDivElement | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Mandate #4: Auto-scroll expanded inline delete confirmation into view so Cancel/Confirm are 100% unclipped
  useEffect(() => {
    if (!confirmDeleteId) return;
    confirmCardRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [confirmDeleteId]);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      setConfirmDeleteId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (renamingId) {
          setRenamingId(null);
          return;
        }
        if (confirmDeleteId) {
          setConfirmDeleteId(null);
          return;
        }
        onClose();
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        (!triggerRef.current || !triggerRef.current.contains(target))
      ) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, onClose, triggerRef, renamingId, confirmDeleteId]);

  if (!open) return null;

  const curated = exhibits.filter((e) => e.sourceKind === 'builtin');
  const customDecks = exhibits.filter((e) => e.sourceKind === 'custom');

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)') ??
        [],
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

  return (
    <div
      ref={menuRef}
      id="exhibit-library-popover"
      className="exhibit-library-popover"
      role="menu"
      aria-label="Curated museum exhibits and custom decks"
      onKeyDown={handleMenuKeyDown}
    >
      <div className="library-group" role="group" aria-label="Curated Exhibits">
        <span className="library-group-label" aria-hidden="true">
          Curated Exhibits ({curated.length})
        </span>
        {curated.map((item) => {
          const selected = item.id === activeExhibitId;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              className="library-menu-item"
              data-selected={selected ? 'true' : 'false'}
              onClick={() => {
                onSelectExhibit(item.id);
                onClose();
              }}
            >
              <span className="library-item-check" aria-hidden="true">
                {selected ? <CheckIcon size={14} /> : null}
              </span>
              <span className="library-item-copy">
                <span className="library-item-title">{item.shortLabel}</span>
                <span className="library-item-sub">{item.title}</span>
              </span>
              <span className="library-item-meta tabular-nums">
                {item.pins.length} {item.pins.length === 1 ? 'pin' : 'pins'}
              </span>
            </button>
          );
        })}
      </div>

      {customDecks.length > 0 ? (
        <>
          <hr className="library-divider" aria-hidden="true" />
          <div className="library-group" role="group" aria-label="My Decks">
            <span className="library-group-label" aria-hidden="true">
              My Decks ({customDecks.length})
            </span>
            {customDecks.map((item) => {
              const selected = item.id === activeExhibitId;
              const pageSuffix = (item.pageCount ?? 1) > 1 ? ` / ${item.pageCount}p` : '';
              const isRenaming = renamingId === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;
              return (
                <div key={item.id} className="library-custom-item-wrap">
                  <div className="library-custom-row">
                  {isRenaming && onRenameCustomExhibit ? (
                    <form
                      className="library-rename-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (renameDraft.trim()) {
                          onRenameCustomExhibit(item.id, renameDraft.trim());
                        }
                        setRenamingId(null);
                      }}
                    >
                      <label htmlFor={`rename-deck-${item.id}`} className="visually-hidden">
                        Rename deck {item.title}
                      </label>
                      <input
                        id={`rename-deck-${item.id}`}
                        type="text"
                        className="form-input library-rename-input"
                        value={renameDraft}
                        maxLength={120}
                        autoFocus
                        onChange={(e) => setRenameDraft(e.target.value)}
                      />
                      <button type="submit" className="btn-pearl library-inline-action">
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-pearl library-inline-action"
                        onClick={() => setRenamingId(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className="library-menu-item"
                        data-selected={selected ? 'true' : 'false'}
                        onClick={() => {
                          onSelectExhibit(item.id);
                          onClose();
                        }}
                      >
                        <span className="library-item-check" aria-hidden="true">
                          {selected ? <CheckIcon size={14} /> : null}
                        </span>
                        <span className="library-item-copy">
                          <span className="library-item-title">{item.shortLabel}</span>
                          <span className="library-item-sub">
                            {item.cloudDeckId ? `Shared (${item.cloudDeckId})` : item.title}
                          </span>
                        </span>
                        <span className="library-item-meta tabular-nums">
                          {item.pins.length} {item.pins.length === 1 ? 'pin' : 'pins'}{pageSuffix}
                        </span>
                      </button>
                      {onRenameCustomExhibit || onDeleteCustomExhibit ? (
                        <div className="library-row-actions">
                          {onRenameCustomExhibit ? (
                            <button
                              type="button"
                              className="library-icon-btn"
                              aria-label={`Rename custom deck ${item.shortLabel}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteId(null);
                                setRenamingId(item.id);
                                setRenameDraft(item.title);
                              }}
                            >
                              <EditIcon size={14} />
                            </button>
                          ) : null}
                          {onDeleteCustomExhibit ? (
                            <button
                              type="button"
                              className="library-icon-btn is-danger"
                              aria-label={`Delete custom deck ${item.shortLabel}`}
                              aria-expanded={isConfirmingDelete}
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingId(null);
                                setConfirmDeleteId((cur) => (cur === item.id ? null : item.id));
                              }}
                            >
                              <TrashIcon size={14} />
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                  </div>
                  {isConfirmingDelete && onDeleteCustomExhibit ? (
                    <div
                      ref={confirmCardRef}
                      className="confirm-inline-card"
                      data-testid="confirm-inline-card"
                      role="alert"
                    >
                      <p className="form-hint">
                        Delete custom deck &ldquo;{item.shortLabel}&rdquo; permanently?
                      </p>
                      <div className="confirm-inline-actions">
                        <button
                          type="button"
                          className="btn-pearl"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-quiet-danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                            onDeleteCustomExhibit(item.id);
                          }}
                        >
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      <hr className="library-divider" aria-hidden="true" />

      <button
        type="button"
        role="menuitem"
        className="library-import-btn"
        onClick={() => {
          onClose();
          onImportDeckClick();
        }}
      >
        <UploadIcon size={14} />
        <span>Import Deck (.json)</span>
      </button>
    </div>
  );
}
