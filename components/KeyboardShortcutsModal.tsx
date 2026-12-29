'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import { getModKey, useIsMacPlatform } from '@/lib/platform';

export interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
}

interface ShortcutRow {
  keys: string[];
  label: string;
}

export function KeyboardShortcutsModal({
  isOpen,
  onClose,
}: KeyboardShortcutsModalProps) {
  const t = useLanguageStore((s) => s.t);
  const isMac = useIsMacPlatform();
  const mod = getModKey(isMac);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const handleClose = useCallback(() => onClose(true), [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  if (!shouldRender) return null;

  const sections: Array<{ title: string; rows: ShortcutRow[] }> = [
    {
      title: t.shortcuts.sectionNavigation,
      rows: [
        { keys: [`${mod}+K`], label: t.shortcuts.cmdPalette },
        { keys: ['/'], label: t.shortcuts.quickSearch },
        { keys: ['N'], label: t.shortcuts.addTab },
        { keys: ['['], label: t.shortcuts.toggleSidebar },
        { keys: ['J', 'K', 'H', 'L'], label: t.shortcuts.navigateCards },
        { keys: ['?'], label: t.shortcuts.showHelp },
      ],
    },
    {
      title: t.shortcuts.sectionFilters,
      rows: [
        { keys: ['1', '2', '3', '4'], label: t.shortcuts.filterStatus },
        { keys: ['V'], label: t.shortcuts.toggleView },
      ],
    },
    {
      title: t.shortcuts.sectionCardActions,
      rows: [
        { keys: ['O'], label: t.shortcuts.openCard },
        { keys: ['A'], label: t.shortcuts.archiveCard },
        { keys: ['R'], label: t.shortcuts.readingCard },
        { keys: ['P'], label: t.shortcuts.pinCard },
        { keys: ['C'], label: t.shortcuts.copyCardUrl },
      ],
    },
    {
      title: t.shortcuts.sectionEditing,
      rows: [
        {
          keys: [`${mod}+Z`, isMac ? `${mod}+Shift+Z` : 'Ctrl+Y'],
          label: t.shortcuts.undoRedo,
        },
      ],
    },
  ];

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'keyboard-shortcuts-modal-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) handleClose();
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--tf-scrim)] backdrop-blur-[2px] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-testid="keyboard-shortcuts-modal"
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-xl max-h-[86dvh] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--tf-border)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-[var(--tf-radius-md)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] inline-flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4" aria-hidden="true" />
            </span>
            <h2
              id="keyboard-shortcuts-modal-title"
              className="tf-heading text-[var(--tf-text)] truncate"
            >
              {t.shortcuts.modalTitle}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={handleClose}
            aria-label={t.shortcuts.closeAria}
            className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-md)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {sections.map((section) => (
            <section key={section.title} className="space-y-2">
              <h3 className="tf-card-meta font-semibold uppercase tracking-wide text-[var(--tf-text-muted)]">
                {section.title}
              </h3>
              <ul className="space-y-1.5">
                {section.rows.map((row) => (
                  <li
                    key={row.label}
                    className="flex items-center justify-between gap-2 py-1 border-b border-[var(--tf-border)]/60 last:border-b-0"
                  >
                    <span className="tf-text-sm text-[var(--tf-text-secondary)]">
                      {row.label}
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {row.keys.map((key) => (
                        <kbd
                          key={key}
                          className="px-1.5 py-0.5 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] tf-card-meta font-semibold tf-tabular whitespace-nowrap"
                        >
                          {key}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] tf-card-meta text-[var(--tf-text-muted)] shrink-0">
          {t.shortcuts.footerHint}
        </div>
      </div>
    </div>
  );
}
