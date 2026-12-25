import { useEffect, useRef } from 'react';
import type { ExhibitAsset } from '../state/types';
import { CheckIcon, UploadIcon } from './Icons';

export interface ExhibitLibraryPopoverProps {
  open: boolean;
  exhibits: ExhibitAsset[];
  activeExhibitId: string;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onSelectExhibit: (id: string) => void;
  onImportDeckClick: () => void;
  onClose: () => void;
}

export function ExhibitLibraryPopover({
  open,
  exhibits,
  activeExhibitId,
  triggerRef,
  onSelectExhibit,
  onImportDeckClick,
  onClose,
}: ExhibitLibraryPopoverProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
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
  }, [open, onClose, triggerRef]);

  if (!open) return null;

  const curated = exhibits.filter((e) => e.sourceKind === 'builtin');
  const customDecks = exhibits.filter((e) => e.sourceKind === 'custom');

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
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
              <span className="library-item-meta tabular-nums">{item.pins.length} pins</span>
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
                    <span className="library-item-sub">
                      {item.cloudDeckId ? `Shared (${item.cloudDeckId})` : item.title}
                    </span>
                  </span>
                  <span className="library-item-meta tabular-nums">
                    {item.pins.length} pins{pageSuffix}
                  </span>
                </button>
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
