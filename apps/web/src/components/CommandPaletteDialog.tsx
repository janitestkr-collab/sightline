import { useEffect, useMemo, useRef, useState } from 'react';
import '../styles/dialogs.css';
import { trapSheetFocus } from '../state/modal-slice';
import type { ExhibitAsset } from '../state/types';
import { CloseIcon, CommandIcon, SearchIcon } from './Icons';

export interface CommandPaletteActionItem {
  readonly id: string;
  readonly group: 'Exhibits' | 'Spatial Pins' | 'Glossary ASL' | 'Workspace Actions';
  readonly label: string;
  readonly detail: string;
  readonly shortcut?: string;
  readonly run: () => void;
}

export interface CommandPaletteDialogProps {
  open: boolean;
  exhibits: ExhibitAsset[];
  activeExhibit: ExhibitAsset;
  activePinId: string;
  kioskMode: boolean;
  compareLegacyPip: boolean;
  contrastMode: 'standard' | 'theater';
  guardrailBlocked: boolean;
  onSelectExhibit: (id: string) => void;
  onSelectPin: (pinId: string) => void;
  onSignGlossaryTerm: (term: string) => void;
  onOpenStudy: () => void;
  onOpenPinStudio: (tab: 'edit' | 'qa') => void;
  onOpenBidirectional: () => void;
  onToggleCompareLegacyPip: () => void;
  onToggleKioskMode: () => void;
  onOpenQrJoin: () => void;
  onToggleContrast: () => void;
  onCycleCaptionScale: () => void;
  onOpenByok: () => void;
  onExportDeckJson: () => void;
  onClose: () => void;
}

function fuzzyMatchScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const hay = target.toLowerCase();
  const exactIdx = hay.indexOf(q);
  if (exactIdx === 0) return 120 - hay.length * 0.05;
  if (exactIdx > 0) return 85 - exactIdx * 0.5;

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let hi = 0; hi < hay.length && qi < q.length; hi++) {
    if (hay[hi] === q[qi]) {
      qi += 1;
      consecutive += 1;
      score += 8 + consecutive * 3;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

export function CommandPaletteDialog({
  open,
  exhibits,
  activeExhibit,
  activePinId,
  kioskMode,
  compareLegacyPip,
  contrastMode,
  guardrailBlocked,
  onSelectExhibit,
  onSelectPin,
  onSignGlossaryTerm,
  onOpenStudy,
  onOpenPinStudio,
  onOpenBidirectional,
  onToggleCompareLegacyPip,
  onToggleKioskMode,
  onOpenQrJoin,
  onToggleContrast,
  onCycleCaptionScale,
  onOpenByok,
  onExportDeckJson,
  onClose,
}: CommandPaletteDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const allItems = useMemo<CommandPaletteActionItem[]>(() => {
    const items: CommandPaletteActionItem[] = [];

    for (const pin of activeExhibit.pins) {
      items.push({
        id: `cmd-pin-${pin.id}`,
        group: 'Spatial Pins',
        label: `Pin ${pin.index}: ${pin.title}`,
        detail: pin.metricsLabel ?? pin.summary.slice(0, 64),
        shortcut: pin.id === activePinId ? 'Active' : undefined,
        run: () => {
          onSelectPin(pin.id);
          onClose();
        },
      });
    }

    for (const ex of exhibits) {
      items.push({
        id: `cmd-ex-${ex.id}`,
        group: 'Exhibits',
        label: ex.shortLabel,
        detail: `${ex.title} (${ex.pins.length} pins)`,
        shortcut: ex.id === activeExhibit.id ? 'Current' : undefined,
        run: () => {
          onSelectExhibit(ex.id);
          onClose();
        },
      });
    }

    const uniqueGlossary = Array.from(
      new Set([
        ...activeExhibit.glossary,
        ...activeExhibit.pins.flatMap((p) => p.glossaryTerms),
      ].filter(Boolean)),
    ).slice(0, 14);

    for (const term of uniqueGlossary) {
      items.push({
        id: `cmd-gloss-${term.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        group: 'Glossary ASL',
        label: `Sign Term: ${term}`,
        detail: `Sign "${term}" on spatial ASL avatar`,
        run: () => {
          onClose();
          if (!guardrailBlocked) onSignGlossaryTerm(term);
        },
      });
    }

    items.push(
      {
        id: 'cmd-act-study',
        group: 'Workspace Actions',
        label: 'Open Deaf Study Studio',
        detail: 'Pin Check Quiz & ASL Glossary Flashcards',
        run: () => onOpenStudy(),
      },
      {
        id: 'cmd-act-pin-studio',
        group: 'Workspace Actions',
        label: 'Open Pin Studio',
        detail: 'Edit pin coordinates, scripts, glossary, and undo history',
        run: () => onOpenPinStudio('edit'),
      },
      {
        id: 'cmd-act-pin-qa',
        group: 'Workspace Actions',
        label: 'Open Pin Q&A Threads',
        detail: 'Deaf & Hearing collaborative comments per pin',
        run: () => onOpenPinStudio('qa'),
      },
      {
        id: 'cmd-act-ask-asl',
        group: 'Workspace Actions',
        label: 'Ask in ASL (Bidirectional)',
        detail: 'Open full-torso camera + IRIS 5 Glance-to-Gaze view',
        run: () => {
          onClose();
          if (!guardrailBlocked) onOpenBidirectional();
        },
      },
      {
        id: 'cmd-act-legacy-pip',
        group: 'Workspace Actions',
        label: compareLegacyPip ? 'Exit Compare Legacy PiP' : 'Compare Legacy PiP',
        detail: 'Measure live visual saccade reduction vs corner PiP',
        run: () => {
          onToggleCompareLegacyPip();
          onClose();
        },
      },
      {
        id: 'cmd-act-kiosk',
        group: 'Workspace Actions',
        label: kioskMode ? 'Exit Kiosk / Presenter Mode' : 'Enter Kiosk / Presenter Mode',
        detail: 'Fullscreen distraction-free museum display with auto-loop tour',
        shortcut: 'Esc',
        run: () => onToggleKioskMode(),
      },
      {
        id: 'cmd-act-qr',
        group: 'Workspace Actions',
        label: 'Mobile QR Join & Placard',
        detail: 'Generate scannable SVG QR code for classroom or museum visitors',
        run: () => onOpenQrJoin(),
      },
      {
        id: 'cmd-act-theater',
        group: 'Workspace Actions',
        label: contrastMode === 'theater' ? 'Switch to Obsidian Studio' : 'Enable 21:1 Theater Mode',
        detail: 'WCAG AAA maximum contrast black canvas mode',
        run: () => {
          onToggleContrast();
          onClose();
        },
      },
      {
        id: 'cmd-act-caption-scale',
        group: 'Workspace Actions',
        label: 'Cycle Caption Size (Aa)',
        detail: 'Toggle between 17px, 22px, 28px, and 32px captions',
        run: () => {
          onCycleCaptionScale();
          onClose();
        },
      },
      {
        id: 'cmd-act-export-json',
        group: 'Workspace Actions',
        label: 'Export Deck Backup (.json)',
        detail: 'Save exhibit pins, glossary, and Q&A threads offline',
        run: () => {
          onExportDeckJson();
          onClose();
        },
      },
      {
        id: 'cmd-act-byok',
        group: 'Workspace Actions',
        label: 'API Key & Session Budget',
        detail: 'Configure Sign-Speak session key and monitor demo budget',
        run: () => onOpenByok(),
      },
    );

    return items;
  }, [
    activeExhibit,
    activePinId,
    exhibits,
    kioskMode,
    compareLegacyPip,
    contrastMode,
    guardrailBlocked,
    onSelectExhibit,
    onSelectPin,
    onSignGlossaryTerm,
    onOpenStudy,
    onOpenPinStudio,
    onOpenBidirectional,
    onToggleCompareLegacyPip,
    onToggleKioskMode,
    onOpenQrJoin,
    onToggleContrast,
    onCycleCaptionScale,
    onOpenByok,
    onExportDeckJson,
    onClose,
  ]);

  const filteredItems = useMemo(() => {
    const q = query.trim();
    if (!q) return allItems;
    return allItems
      .map((item) => ({
        item,
        score: Math.max(
          fuzzyMatchScore(q, item.label),
          fuzzyMatchScore(q, `${item.group} ${item.detail}`) * 0.8,
        ),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      setActiveIndex(0);
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !dialogRef.current) return;
    return trapSheetFocus(dialogRef.current);
  }, [open]);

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

  const clampedIndex = Math.min(activeIndex, Math.max(0, filteredItems.length - 1));
  const activeOption = filteredItems[clampedIndex] ?? null;

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (filteredItems.length > 0) setActiveIndex(filteredItems.length - 1);
    } else if (e.key === 'Enter' && activeOption) {
      e.preventDefault();
      activeOption.run();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="apple-dialog command-palette-dialog"
      data-testid="command-palette-dialog"
      aria-labelledby="command-palette-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="command-palette-inner">
        <div className="command-palette-search-row">
          <span className="command-search-icon" aria-hidden="true">
            <SearchIcon size={18} />
          </span>
          <label id="command-palette-title" htmlFor="command-palette-input" className="visually-hidden">
            Sightline Command Palette
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeOption?.id}
            className="command-palette-input"
            placeholder="Jump to exhibit, pin, glossary term, or action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
          />
          <span className="command-shortcut-pill" aria-hidden="true">
            <CommandIcon size={13} />
            <span>K</span>
          </span>
          <button
            type="button"
            className="btn-pearl command-close-btn"
            aria-label="Close Command Palette"
            onClick={() => dialogRef.current?.close()}
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <ul
          id="command-palette-listbox"
          role="listbox"
          aria-label="Matching Sightline commands"
          className="command-palette-list"
        >
          {filteredItems.length > 0 ? (
            filteredItems.map((item, idx) => {
              const selected = idx === clampedIndex;
              const prevGroup = idx > 0 ? filteredItems[idx - 1]?.group : null;
              const showGroup = item.group !== prevGroup;
              return (
                <li
                  key={item.id}
                  id={item.id}
                  role="option"
                  aria-selected={selected}
                  className="command-palette-option"
                  data-selected={selected ? 'true' : 'false'}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => item.run()}
                >
                  {showGroup ? <span className="command-group-tag">{item.group}</span> : null}
                  <div className="command-option-row">
                    <div className="command-option-copy">
                      <span className="command-option-label">{item.label}</span>
                      <span className="command-option-detail">{item.detail}</span>
                    </div>
                    {item.shortcut ? (
                      <span className="command-option-badge">{item.shortcut}</span>
                    ) : null}
                  </div>
                </li>
              );
            })
          ) : (
            <li className="command-empty-state" role="status">
              No exhibits, pins, or actions match &ldquo;{query}&rdquo;.
            </li>
          )}
        </ul>

        <div className="command-palette-footer">
          <span className="form-hint tabular-nums">
            {filteredItems.length} result{filteredItems.length === 1 ? '' : 's'}
          </span>
          <div className="command-footer-hints">
            <span className="form-hint">Arrows to navigate</span>
            <span className="form-hint">Enter to run</span>
            <span className="form-hint">Esc to close</span>
          </div>
        </div>
      </div>
    </dialog>
  );
}
