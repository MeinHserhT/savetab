'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronUp,
  FolderInput,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Folder, TabGroupColor } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import type { TabGroupStyleEntry } from '@/components/kanban/tab-group-styles';

interface MoveMenuPosition {
  left: number;
  bottom: number;
  maxHeight: number;
}

function computeAbovePosition(
  triggerEl: HTMLElement,
  estimatedWidth: number
): MoveMenuPosition {
  const margin = 8;
  const gap = 8;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const rect = triggerEl.getBoundingClientRect();
  const width = Math.min(estimatedWidth, viewportW - margin * 2);
  const left = Math.min(
    Math.max(margin, rect.left),
    Math.max(margin, viewportW - width - margin)
  );
  const bottom = Math.max(margin, viewportH - rect.top + gap);
  const maxHeight = Math.max(120, Math.min(280, Math.floor(viewportH - bottom - margin)));
  return { left, bottom, maxHeight };
}

export interface BulkActionBarProps {
  selectedCount: number;
  folders: Folder[];
  folderParentPathMap: Map<string, string>;
  groupStyles: Record<TabGroupColor, TabGroupStyleEntry>;
  isBusy?: boolean;
  onMoveSelected: (targetFolderId: string) => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
}

export function BulkActionBar({
  selectedCount,
  folders,
  folderParentPathMap,
  groupStyles,
  isBusy = false,
  onMoveSelected,
  onDeleteSelected,
  onClearSelection,
}: BulkActionBarProps) {
  const t = useLanguageStore((s) => s.t);
  const isOpen = selectedCount > 0;
  const [isMoveMenuOpen, setIsMoveMenuOpen] = useState(false);
  const [moveMenuPos, setMoveMenuPos] = useState<MoveMenuPosition | null>(null);

  const moveTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moveMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsMoveMenuOpen(false);
    }
  }, [isOpen]);

  const menuPresence = useAnimatedPresence(isMoveMenuOpen && isOpen, 140);

  useLayoutEffect(() => {
    if (!isMoveMenuOpen || !moveTriggerRef.current) return;
    setMoveMenuPos(computeAbovePosition(moveTriggerRef.current, 232));

    const frame = requestAnimationFrame(() => {
      if (moveTriggerRef.current && moveMenuRef.current) {
        const popRect = moveMenuRef.current.getBoundingClientRect();
        if (popRect.width > 0) {
          setMoveMenuPos(computeAbovePosition(moveTriggerRef.current, popRect.width));
        }
      }
      const firstItem = moveMenuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])'
      );
      firstItem?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isMoveMenuOpen]);

  useEffect(() => {
    if (!isMoveMenuOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        moveMenuRef.current?.contains(target) ||
        moveTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setIsMoveMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsMoveMenuOpen(false);
        requestAnimationFrame(() => {
          if (moveTriggerRef.current?.isConnected) {
            moveTriggerRef.current.focus();
          }
        });
      }
    };

    const handleResize = () => setIsMoveMenuOpen(false);

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [isMoveMenuOpen]);

  const handleMenuKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.key !== 'ArrowDown' &&
      e.key !== 'ArrowUp' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])'
      )
    );
    if (items.length === 0) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Home') {
      items[0].focus();
    } else if (e.key === 'End') {
      items[items.length - 1].focus();
    } else if (e.key === 'ArrowDown') {
      items[(idx + 1) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
      items[(idx - 1 + items.length) % items.length].focus();
    }
  }, []);

  if (!isOpen) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-3 sm:px-4">
      <div
        role="region"
        aria-label={t.bulk.selectedCount(selectedCount)}
        data-testid="bulk-action-bar"
        className="pointer-events-auto flex items-center gap-1 sm:gap-1.5 p-1 sm:p-1.5 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover max-w-[min(100%,calc(100vw-1.5rem))] origin-bottom tf-pop-in"
      >
        <div
          data-testid="bulk-selected-count"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--tf-radius-sm)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-text-sm font-semibold tf-tabular whitespace-nowrap shrink-0"
        >
          <span
            aria-hidden="true"
            className="w-4 h-4 rounded-[var(--tf-radius-xs)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] inline-flex items-center justify-center shrink-0"
          >
            <Check className="w-3 h-3 stroke-[2.75]" />
          </span>
          <span>{t.bulk.selectedCount(selectedCount)}</span>
        </div>

        <span
          aria-hidden="true"
          className="w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <button
          ref={moveTriggerRef}
          type="button"
          data-testid="bulk-move-trigger"
          disabled={isBusy || folders.length === 0}
          aria-expanded={isMoveMenuOpen}
          aria-haspopup="menu"
          aria-label={t.bulk.moveToGroupAria}
          onClick={() => setIsMoveMenuOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 touch:px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
        >
          {isBusy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
          ) : (
            <FolderInput
              className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
          )}
          <span>{t.bulk.moveToGroup}</span>
          <ChevronUp
            className={`w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0 transition-transform duration-150 ${
              isMoveMenuOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          data-testid="bulk-delete-btn"
          disabled={isBusy}
          onClick={() => {
            setIsMoveMenuOpen(false);
            onDeleteSelected();
          }}
          className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 touch:px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] hover:opacity-90 tf-text-sm font-semibold text-[var(--tf-danger)] disabled:opacity-50 transition-opacity duration-150 ease-out tf-press whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.bulk.deleteSelected}</span>
        </button>

        <span
          aria-hidden="true"
          className="w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <button
          type="button"
          data-testid="bulk-clear-btn"
          disabled={isBusy}
          onClick={() => {
            setIsMoveMenuOpen(false);
            onClearSelection();
          }}
          aria-label={t.bulk.clearSelection}
          title={t.bulk.clearSelection}
          className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] px-2 md:px-2.5 py-1.5 md:py-1 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium disabled:opacity-50 transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
        >
          <X className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{t.bulk.clearSelection}</span>
        </button>
      </div>

      {menuPresence.shouldRender &&
        moveMenuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={moveMenuRef}
            role="menu"
            data-testid="bulk-move-menu"
            aria-label={t.bulk.moveToGroupAria}
            data-state={menuPresence.dataState}
            onAnimationEnd={menuPresence.handleAnimationEnd}
            onKeyDown={handleMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${moveMenuPos.left}px`,
              bottom: `${moveMenuPos.bottom}px`,
              maxHeight: `${moveMenuPos.maxHeight}px`,
            }}
            className={`z-40 overflow-y-auto min-w-[210px] max-w-[min(320px,calc(100vw-1rem))] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop origin-bottom-left flex flex-col gap-0.5 ${
              menuPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            }`}
          >
            {folders.map((folder) => {
              const colorKey: TabGroupColor = folder.color ?? 'blue';
              const style = groupStyles[colorKey] ?? groupStyles.blue;
              const parentPath = folderParentPathMap.get(folder.id);
              const fullLabel = parentPath
                ? `${parentPath} / ${folder.name}`
                : folder.name;

              return (
                <button
                  key={folder.id}
                  type="button"
                  role="menuitem"
                  data-testid={`bulk-move-option-${folder.id}`}
                  title={fullLabel}
                  onClick={() => {
                    setIsMoveMenuOpen(false);
                    onMoveSelected(folder.id);
                  }}
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press"
                >
                  <span
                    aria-hidden="true"
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${style.dot}`}
                  />
                  <span className="truncate">
                    {parentPath && (
                      <span className="text-[var(--tf-text-muted)] font-normal">
                        {parentPath} /{' '}
                      </span>
                    )}
                    <span>{folder.name}</span>
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
