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
  Archive,
  ArchiveRestore,
  BookOpen,
  Check,
  ChevronUp,
  Circle,
  Copy,
  ExternalLink,
  FileCode2,
  FolderInput,
  Loader2,
  MoreHorizontal,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { truncateUtf8 } from '@/lib/kanban-rules';
import {
  Folder,
  LinkStatus,
  MAX_TAG_LENGTH,
  TabGroupColor,
} from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import type { AvailableTagEntry } from '@/lib/workspace-search';
import type { TabGroupStyleEntry } from '@/components/kanban/tab-group-styles';

interface AbovePopoverPosition {
  left: number;
  bottom: number;
  maxHeight: number;
}

type ActiveBulkPopover = 'move' | 'tag' | 'more' | null;

function computeAbovePosition(
  triggerEl: HTMLElement,
  estimatedWidth: number
): AbovePopoverPosition {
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
  const maxHeight = Math.max(
    120,
    Math.min(280, Math.floor(viewportH - bottom - margin))
  );
  return { left, bottom, maxHeight };
}

export interface BulkActionBarProps {
  selectedCount: number;
  folders: Folder[];
  folderParentPathMap: Map<string, string>;
  groupStyles: Record<TabGroupColor, TabGroupStyleEntry>;
  availableTags?: readonly AvailableTagEntry[];
  removableTags?: readonly string[];
  isBusy?: boolean;
  isViewingArchived?: boolean;
  onOpenSelected?: () => void;
  onCopySelected?: (format: 'urls' | 'markdown') => void;
  onUpdateStatusSelected?: (status: LinkStatus) => void;
  onAddTagSelected?: (tag: string) => void;
  onRemoveTagSelected?: (tag: string) => void;
  onMoveSelected: (targetFolderId: string) => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
}

export function BulkActionBar({
  selectedCount,
  folders,
  folderParentPathMap,
  groupStyles,
  availableTags = [],
  removableTags = [],
  isBusy = false,
  isViewingArchived = false,
  onOpenSelected,
  onCopySelected,
  onUpdateStatusSelected,
  onAddTagSelected,
  onRemoveTagSelected,
  onMoveSelected,
  onDeleteSelected,
  onClearSelection,
}: BulkActionBarProps) {
  const t = useLanguageStore((s) => s.t);
  const isOpen = selectedCount > 0;
  const [activePopover, setActivePopover] = useState<ActiveBulkPopover>(null);
  const [popoverPos, setPopoverPos] = useState<AbovePopoverPosition | null>(null);
  const [tagDraft, setTagDraft] = useState('');

  const moveTriggerRef = useRef<HTMLButtonElement | null>(null);
  const tagTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activePopoverRef = useRef<HTMLDivElement | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setActivePopover(null);
      setTagDraft('');
    }
  }, [isOpen]);

  const moveMenuPresence = useAnimatedPresence(
    activePopover === 'move' && isOpen,
    140
  );
  const tagPopoverPresence = useAnimatedPresence(
    activePopover === 'tag' && isOpen,
    140
  );
  const moreMenuPresence = useAnimatedPresence(
    activePopover === 'more' && isOpen,
    140
  );

  const getActiveTriggerEl = useCallback((): HTMLButtonElement | null => {
    if (activePopover === 'move') return moveTriggerRef.current;
    if (activePopover === 'tag') return tagTriggerRef.current;
    if (activePopover === 'more') return moreTriggerRef.current;
    return null;
  }, [activePopover]);

  useLayoutEffect(() => {
    if (!activePopover) return;
    const triggerEl = getActiveTriggerEl();
    if (!triggerEl) return;

    const estimatedWidth =
      activePopover === 'tag' ? 248 : activePopover === 'more' ? 204 : 232;
    setPopoverPos(computeAbovePosition(triggerEl, estimatedWidth));

    const frame = requestAnimationFrame(() => {
      if (triggerEl.isConnected && activePopoverRef.current) {
        const popRect = activePopoverRef.current.getBoundingClientRect();
        if (popRect.width > 0) {
          setPopoverPos(computeAbovePosition(triggerEl, popRect.width));
        }
      }
      if (activePopover === 'tag') {
        tagInputRef.current?.focus();
      } else {
        const firstItem =
          activePopoverRef.current?.querySelector<HTMLButtonElement>(
            '[role="menuitem"]:not([disabled])'
          );
        firstItem?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activePopover, getActiveTriggerEl]);

  useEffect(() => {
    if (!activePopover) return;
    const triggerEl = getActiveTriggerEl();

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        activePopoverRef.current?.contains(target) ||
        moveTriggerRef.current?.contains(target) ||
        tagTriggerRef.current?.contains(target) ||
        moreTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setActivePopover(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setActivePopover(null);
        requestAnimationFrame(() => {
          if (triggerEl?.isConnected) {
            triggerEl.focus();
          }
        });
      }
    };

    const handleResize = () => setActivePopover(null);

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [activePopover, getActiveTriggerEl]);

  const handleMenuKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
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
    },
    []
  );

  const handleTagSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = truncateUtf8(
      tagDraft.trim().replace(/^#+/, '').trim(),
      MAX_TAG_LENGTH
    ).trim();
    if (!cleaned || !onAddTagSelected) return;
    setActivePopover(null);
    setTagDraft('');
    onAddTagSelected(cleaned);
  };

  if (!isOpen) return null;

  const hasMoreMenuActions = Boolean(onCopySelected || onUpdateStatusSelected);
  const menuItemClass =
    'w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] disabled:opacity-50 rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap';

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-2 sm:px-4">
      <div
        role="region"
        aria-label={t.bulk.selectedCount(selectedCount)}
        data-testid="bulk-action-bar"
        className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 p-1.5 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover max-w-[min(100%,calc(100vw-1rem))] origin-bottom tf-pop-in"
      >
        <div
          data-testid="bulk-selected-count"
          className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-text-sm font-semibold tf-tabular whitespace-nowrap shrink-0"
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
          className="hidden sm:block w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        {onOpenSelected && (
          <button
            type="button"
            data-testid="bulk-open-btn"
            disabled={isBusy}
            aria-label={t.bulk.openSelectedAria(selectedCount)}
            onClick={() => {
              setActivePopover(null);
              onOpenSelected();
            }}
            className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
          >
            <ExternalLink
              className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span className="tf-tabular">
              {t.bulk.openSelected(selectedCount)}
            </span>
          </button>
        )}

        <button
          ref={moveTriggerRef}
          type="button"
          data-testid="bulk-move-trigger"
          disabled={isBusy || folders.length === 0}
          aria-expanded={activePopover === 'move'}
          aria-haspopup="menu"
          aria-label={t.bulk.moveToGroupAria}
          onClick={() =>
            setActivePopover((prev) => (prev === 'move' ? null : 'move'))
          }
          className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
        >
          {isBusy ? (
            <Loader2
              className="w-3.5 h-3.5 animate-spin shrink-0"
              aria-hidden="true"
            />
          ) : (
            <FolderInput
              className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
          )}
          <span>{t.bulk.moveToGroup}</span>
          <ChevronUp
            className={`w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0 transition-transform duration-150 ${
              activePopover === 'move' ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>

        {onAddTagSelected && (
          <button
            ref={tagTriggerRef}
            type="button"
            data-testid="bulk-tag-trigger"
            disabled={isBusy}
            aria-expanded={activePopover === 'tag'}
            aria-haspopup="dialog"
            onClick={() =>
              setActivePopover((prev) => (prev === 'tag' ? null : 'tag'))
            }
            className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
          >
            <Tag
              className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span>{t.bulk.addTag}</span>
          </button>
        )}

        {hasMoreMenuActions && (
          <button
            ref={moreTriggerRef}
            type="button"
            data-testid="bulk-more-trigger"
            disabled={isBusy}
            aria-expanded={activePopover === 'more'}
            aria-haspopup="menu"
            aria-label={t.bulk.moreActionsAria}
            title={t.bulk.moreActionsAria}
            onClick={() =>
              setActivePopover((prev) => (prev === 'more' ? null : 'more'))
            }
            className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-[var(--tf-ctl-md)] md:min-h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] px-2 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
          >
            <MoreHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          data-testid="bulk-delete-btn"
          disabled={isBusy}
          onClick={() => {
            setActivePopover(null);
            onDeleteSelected();
          }}
          className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] hover:opacity-90 tf-text-sm font-semibold text-[var(--tf-danger)] disabled:opacity-50 transition-opacity duration-150 ease-out tf-press whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.bulk.deleteSelected}</span>
        </button>

        <span
          aria-hidden="true"
          className="hidden sm:block w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <button
          type="button"
          data-testid="bulk-clear-btn"
          disabled={isBusy}
          onClick={() => {
            setActivePopover(null);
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

      {moveMenuPresence.shouldRender &&
        popoverPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={activePopover === 'move' ? activePopoverRef : undefined}
            role="menu"
            data-testid="bulk-move-menu"
            aria-label={t.bulk.moveToGroupAria}
            aria-hidden={moveMenuPresence.isClosing || undefined}
            inert={moveMenuPresence.isClosing}
            data-state={moveMenuPresence.dataState}
            onAnimationEnd={moveMenuPresence.handleAnimationEnd}
            onKeyDown={handleMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${popoverPos.left}px`,
              bottom: `${popoverPos.bottom}px`,
              maxHeight: `${popoverPos.maxHeight}px`,
            }}
            className={`z-40 overflow-y-auto min-w-[210px] max-w-[min(320px,calc(100vw-1rem))] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop origin-bottom-left flex flex-col gap-0.5 ${
              moveMenuPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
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
                    setActivePopover(null);
                    onMoveSelected(folder.id);
                  }}
                  className={menuItemClass}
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

      {tagPopoverPresence.shouldRender &&
        popoverPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={activePopover === 'tag' ? activePopoverRef : undefined}
            role={tagPopoverPresence.isClosing ? undefined : 'dialog'}
            aria-labelledby="bulk-tag-popover-label"
            aria-hidden={tagPopoverPresence.isClosing || undefined}
            inert={tagPopoverPresence.isClosing}
            data-testid="bulk-tag-popover"
            data-state={tagPopoverPresence.dataState}
            onAnimationEnd={tagPopoverPresence.handleAnimationEnd}
            style={{
              position: 'fixed',
              left: `${popoverPos.left}px`,
              bottom: `${popoverPos.bottom}px`,
            }}
            className={`z-40 w-[min(264px,calc(100vw-1rem))] p-2 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop origin-bottom-left ${
              tagPopoverPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            }`}
          >
            <form onSubmit={handleTagSubmit} className="space-y-1.5">
              <label
                id="bulk-tag-popover-label"
                htmlFor="bulk-tag-input"
                className="block px-0.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
              >
                {t.bulk.addTag}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="bulk-tag-input"
                  ref={tagInputRef}
                  type="text"
                  data-testid="bulk-tag-input"
                  maxLength={MAX_TAG_LENGTH}
                  value={tagDraft}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if ((e.nativeEvent as InputEvent).isComposing) {
                      setTagDraft(raw);
                    } else {
                      setTagDraft(truncateUtf8(raw, MAX_TAG_LENGTH));
                    }
                  }}
                  onCompositionEnd={(e) => {
                    setTagDraft(truncateUtf8(e.currentTarget.value, MAX_TAG_LENGTH));
                  }}
                  placeholder={t.bulk.addTagPlaceholder}
                  className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] tf-text-sm focus:border-[var(--tf-accent)] transition-colors duration-150"
                />
                <button
                  type="submit"
                  data-testid="bulk-tag-submit-btn"
                  disabled={!tagDraft.trim().replace(/^#+/, '').trim() || isBusy}
                  className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 disabled:opacity-50 tf-text-sm font-semibold transition-opacity duration-150 tf-press whitespace-nowrap shrink-0"
                >
                  {t.bulk.applyTag}
                </button>
              </div>
              {availableTags.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {availableTags
                    .filter((entry) => {
                      const q = tagDraft.trim().replace(/^#+/, '').toLowerCase();
                      return !q || entry.normalized.includes(q);
                    })
                    .slice(0, 8)
                    .map((entry) => (
                      <button
                        key={entry.normalized}
                        type="button"
                        onClick={() => {
                          if (!onAddTagSelected) return;
                          setActivePopover(null);
                          setTagDraft('');
                          onAddTagSelected(entry.tag);
                        }}
                        className="inline-flex items-center px-2 py-0.5 rounded-full border border-[var(--tf-border)] bg-[var(--tf-surface)] hover:border-[var(--tf-accent)] hover:text-[var(--tf-accent-text)] tf-card-meta text-[var(--tf-text-secondary)] transition-colors"
                      >
                        +#{entry.tag}
                      </button>
                    ))}
                </div>
              )}
              {onRemoveTagSelected && removableTags.length > 0 && (
                <div className="pt-1.5 mt-1 border-t border-[var(--tf-border)] space-y-1">
                  <span className="block px-0.5 tf-card-meta font-medium text-[var(--tf-text-muted)]">
                    {t.bulk.removeTag}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {removableTags.slice(0, 10).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`bulk-remove-tag-${tag}`}
                        onClick={() => {
                          setActivePopover(null);
                          onRemoveTagSelected(tag);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-card-meta font-medium hover:opacity-90 transition-opacity"
                      >
                        <span>#{tag}</span>
                        <X className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </form>
          </div>,
          document.body
        )}

      {moreMenuPresence.shouldRender &&
        popoverPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={activePopover === 'more' ? activePopoverRef : undefined}
            role="menu"
            data-testid="bulk-more-menu"
            aria-label={t.bulk.moreActionsAria}
            aria-hidden={moreMenuPresence.isClosing || undefined}
            inert={moreMenuPresence.isClosing}
            data-state={moreMenuPresence.dataState}
            onAnimationEnd={moreMenuPresence.handleAnimationEnd}
            onKeyDown={handleMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${popoverPos.left}px`,
              bottom: `${popoverPos.bottom}px`,
              maxHeight: `${popoverPos.maxHeight}px`,
            }}
            className={`z-40 overflow-y-auto min-w-[196px] max-w-[min(280px,calc(100vw-1rem))] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop origin-bottom-left flex flex-col gap-0.5 ${
              moreMenuPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            }`}
          >
            {onCopySelected && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bulk-copy-urls-btn"
                  onClick={() => {
                    setActivePopover(null);
                    onCopySelected('urls');
                  }}
                  className={menuItemClass}
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t.bulk.copyUrls}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bulk-copy-markdown-btn"
                  onClick={() => {
                    setActivePopover(null);
                    onCopySelected('markdown');
                  }}
                  className={menuItemClass}
                >
                  <FileCode2
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.bulk.copyMarkdown}</span>
                </button>
              </>
            )}

            {onCopySelected && onUpdateStatusSelected && (
              <div role="separator" className="my-1 h-px bg-[var(--tf-border)]" />
            )}

            {onUpdateStatusSelected && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bulk-mark-reading-btn"
                  onClick={() => {
                    setActivePopover(null);
                    onUpdateStatusSelected(LinkStatus.READING);
                  }}
                  className={menuItemClass}
                >
                  <BookOpen
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.bulk.markReading}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bulk-mark-unread-btn"
                  onClick={() => {
                    setActivePopover(null);
                    onUpdateStatusSelected(LinkStatus.UNREAD);
                  }}
                  className={menuItemClass}
                >
                  <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t.bulk.markUnread}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bulk-archive-btn"
                  onClick={() => {
                    setActivePopover(null);
                    onUpdateStatusSelected(
                      isViewingArchived
                        ? LinkStatus.UNREAD
                        : LinkStatus.ARCHIVED
                    );
                  }}
                  className={menuItemClass}
                >
                  {isViewingArchived ? (
                    <ArchiveRestore
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <Archive
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {isViewingArchived
                      ? t.bulk.unarchiveSelected
                      : t.bulk.archiveSelected}
                  </span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
