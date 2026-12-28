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
  Copy,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { LinkItem, LinkStatus } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useLanguageStore } from '@/store/useLanguageStore';
import type { TabCardMetaPatch } from '@/components/kanban/TabCard';

const TAB_MENU_OPEN_EVENT = 'tabflow:tab-menu-open';

interface MenuPosition {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placeAbove: boolean;
}

function computeMenuPosition(
  triggerEl: HTMLElement,
  estimatedWidth: number,
  estimatedHeight: number
): MenuPosition {
  const margin = 8;
  const gap = 6;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const rect = triggerEl.getBoundingClientRect();

  const effectiveWidth = Math.min(estimatedWidth, viewportW - margin * 2);
  const left = Math.min(
    Math.max(margin, rect.right - effectiveWidth),
    Math.max(margin, viewportW - effectiveWidth - margin)
  );

  const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
  const spaceAbove = Math.max(0, rect.top - gap - margin);
  const placeAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

  if (placeAbove) {
    const bottom = Math.min(
      Math.max(margin, viewportH - rect.top + gap),
      Math.max(margin, viewportH - margin - 100)
    );
    return {
      left,
      bottom,
      maxHeight: Math.max(100, Math.floor(viewportH - bottom - margin)),
      placeAbove: true,
    };
  }

  const top = Math.min(
    Math.max(margin, rect.bottom + gap),
    Math.max(margin, viewportH - margin - 100)
  );
  return {
    left,
    top,
    maxHeight: Math.max(100, Math.floor(viewportH - top - margin)),
    placeAbove: false,
  };
}

export interface TabActionsMenuProps {
  link: LinkItem;
  displayTitle: string;
  safeHref: string;
  disabled?: boolean;
  triggerTestId?: string;
  triggerClassName?: string;
  iconClassName?: string;
  onTriggerMouseEnter?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onOpenChange?: (open: boolean) => void;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onEditLink?: (link: LinkItem) => void;
  onCopyUrl?: (url: string) => void;
  onOpenAndArchive?: (link: LinkItem) => void;
  onRefreshMetadata?: (linkId: string) => Promise<void> | void;
  isRefreshingMetadata?: boolean;
}

export const TabActionsMenu = React.memo(function TabActionsMenu({
  link,
  displayTitle,
  safeHref,
  disabled = false,
  triggerTestId,
  triggerClassName,
  iconClassName = 'w-3.5 h-3.5',
  onTriggerMouseEnter,
  onOpenChange,
  onUpdateLinkMeta,
  onDelete,
  onEditLink,
  onCopyUrl,
  onOpenAndArchive,
  onRefreshMetadata,
  isRefreshingMetadata = false,
}: TabActionsMenuProps) {
  const t = useLanguageStore((s) => s.t);
  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const presence = useAnimatedPresence(isOpen, 140);
  const menuId = `tab-actions-menu-${link.id}`;

  const setOpenState = useCallback(
    (next: boolean) => {
      setIsOpen((prev) => {
        if (prev === next) return prev;
        return next;
      });
    },
    []
  );

  useEffect(() => {
    onOpenChange?.(isOpen);
  }, [isOpen, onOpenChange]);

  useEffect(() => {
    if (disabled && isOpen) {
      setOpenState(false);
    }
  }, [disabled, isOpen, setOpenState]);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      setOpenState(false);
      if (restoreFocus) {
        requestAnimationFrame(() => {
          if (triggerRef.current?.isConnected) {
            triggerRef.current.focus();
          }
        });
      }
    },
    [setOpenState]
  );

  useLayoutEffect(() => {
    if (!isOpen || !triggerRef.current) return;
    setMenuPos(computeMenuPosition(triggerRef.current, 216, 296));

    const frame = requestAnimationFrame(() => {
      if (triggerRef.current && menuRef.current) {
        const popRect = menuRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setMenuPos(
            computeMenuPosition(
              triggerRef.current,
              popRect.width,
              popRect.height
            )
          );
        }
      }
      const firstItem =
        menuRef.current?.querySelector<HTMLButtonElement>(
          '[role="menuitem"]:not([disabled])'
        );
      firstItem?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        menuRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        closeMenu(false);
        return;
      }
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      closeMenu(false);
    };

    const handleResize = () => {
      closeMenu(false);
    };

    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        closeMenu(false);
      }
    };

    const handleOtherTabMenuOpen = (e: Event) => {
      const openedId = (e as CustomEvent<{ linkId?: string }>).detail?.linkId;
      if (openedId && openedId !== link.id) {
        closeMenu(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    window.addEventListener(TAB_MENU_OPEN_EVENT, handleOtherTabMenuOpen);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
      window.removeEventListener(TAB_MENU_OPEN_EVENT, handleOtherTabMenuOpen);
    };
  }, [isOpen, link.id, closeMenu]);

  const handleToggle = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.preventDefault();
      if (disabled) return;
      if (isOpen) {
        closeMenu(false);
      } else {
        window.dispatchEvent(
          new CustomEvent(TAB_MENU_OPEN_EVENT, {
            detail: { linkId: link.id },
          })
        );
        setOpenState(true);
      }
    },
    [disabled, isOpen, link.id, closeMenu, setOpenState]
  );

  const handleTriggerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (e.key === 'ArrowDown' && !isOpen) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(
          new CustomEvent(TAB_MENU_OPEN_EVENT, {
            detail: { linkId: link.id },
          })
        );
        setOpenState(true);
      }
    },
    [disabled, isOpen, link.id, setOpenState]
  );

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

  const isReading = link.status === LinkStatus.READING;
  const isArchived = link.status === LinkStatus.ARCHIVED;
  const showOpenAndArchive = Boolean(!isArchived && safeHref && onOpenAndArchive);
  const hasTopSection = showOpenAndArchive || Boolean(onCopyUrl);
  const hasOrganizeSection = Boolean(onEditLink || onRefreshMetadata);

  const itemClass =
    'w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] disabled:opacity-50 rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={triggerTestId ?? `tab-actions-trigger-${link.id}`}
        data-open={isOpen ? 'true' : undefined}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={t.board.moreCardActionsAria(displayTitle)}
        title={t.board.moreCardActionsAria(displayTitle)}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onMouseEnter={onTriggerMouseEnter}
        onClick={handleToggle}
        onKeyDown={handleTriggerKeyDown}
        className={
          triggerClassName ??
          `min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press ${
            isOpen
              ? 'text-[var(--tf-text)] bg-[var(--tf-card-hover)]'
              : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
          }`
        }
      >
        <MoreHorizontal className={iconClassName} aria-hidden="true" />
      </button>

      {presence.shouldRender &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={t.board.moreCardActionsAria(displayTitle)}
            aria-hidden={presence.isClosing || undefined}
            inert={presence.isClosing}
            data-testid={`tab-actions-menu-${link.id}`}
            data-state={presence.dataState}
            onAnimationEnd={presence.handleAnimationEnd}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${menuPos.left}px`,
              ...(menuPos.placeAbove
                ? { bottom: `${menuPos.bottom}px` }
                : { top: `${menuPos.top}px` }),
              maxHeight: `${menuPos.maxHeight}px`,
            }}
            className={`z-40 overflow-y-auto min-w-[208px] max-w-[calc(100vw-1rem)] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-popover-pop flex flex-col gap-0.5 ${
              presence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            } ${
              menuPos.placeAbove ? 'origin-bottom-right' : 'origin-top-right'
            }`}
          >
            {showOpenAndArchive && onOpenAndArchive && (
              <button
                type="button"
                role="menuitem"
                data-testid={`tab-menu-open-archive-${link.id}`}
                onClick={() => {
                  closeMenu(false);
                  onOpenAndArchive(link);
                }}
                className={itemClass}
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.board.openAndArchive}</span>
              </button>
            )}

            {onCopyUrl && (
              <button
                type="button"
                role="menuitem"
                data-testid={`tab-menu-copy-url-${link.id}`}
                onClick={() => {
                  closeMenu(false);
                  onCopyUrl(link.url);
                }}
                className={itemClass}
              >
                <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.board.copyUrl}</span>
              </button>
            )}

            {hasTopSection && (
              <div
                role="separator"
                className="my-1 h-px bg-[var(--tf-border)]"
              />
            )}

            <button
              type="button"
              role="menuitem"
              data-testid={`tab-menu-pin-${link.id}`}
              onClick={() => {
                closeMenu(false);
                onUpdateLinkMeta(link.id, { pinned: !link.pinned });
              }}
              className={itemClass}
            >
              <Pin
                className={`w-3.5 h-3.5 shrink-0 ${
                  link.pinned ? 'text-[var(--tf-accent)]' : ''
                }`}
                aria-hidden="true"
              />
              <span>{link.pinned ? t.board.unpinTab : t.board.pinTab}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid={`tab-menu-reading-${link.id}`}
              onClick={() => {
                closeMenu(false);
                onUpdateLinkMeta(link.id, {
                  status: isReading ? LinkStatus.UNREAD : LinkStatus.READING,
                });
              }}
              className={itemClass}
            >
              <BookOpen
                className={`w-3.5 h-3.5 shrink-0 ${
                  isReading ? 'text-[var(--tf-accent)]' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {isReading ? t.filters.markUnread : t.filters.markReading}
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid={`tab-menu-archive-${link.id}`}
              onClick={() => {
                closeMenu(false);
                onUpdateLinkMeta(link.id, {
                  status: isArchived ? LinkStatus.UNREAD : LinkStatus.ARCHIVED,
                });
              }}
              className={itemClass}
            >
              {isArchived ? (
                <ArchiveRestore
                  className="w-3.5 h-3.5 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <Archive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isArchived ? t.filters.unarchiveTab : t.filters.archiveTab}
              </span>
            </button>

            {hasOrganizeSection && (
              <>
                <div
                  role="separator"
                  className="my-1 h-px bg-[var(--tf-border)]"
                />
                {onEditLink && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`tab-menu-edit-${link.id}`}
                    onClick={() => {
                      // Restore focus to trigger before closing so EditLinkModal returns focus cleanly.
                      triggerRef.current?.focus();
                      closeMenu(false);
                      onEditLink(link);
                    }}
                    className={itemClass}
                  >
                    <SlidersHorizontal
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t.editModal.editLinkTitle}</span>
                  </button>
                )}

                {onRefreshMetadata && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`tab-menu-refresh-${link.id}`}
                    disabled={isRefreshingMetadata}
                    onClick={() => {
                      closeMenu(false);
                      void onRefreshMetadata(link.id);
                    }}
                    className={itemClass}
                  >
                    {isRefreshingMetadata ? (
                      <Loader2
                        className="w-3.5 h-3.5 animate-spin text-[var(--tf-accent)] shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <RefreshCw
                        className="w-3.5 h-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {isRefreshingMetadata
                        ? t.editModal.refreshingMeta
                        : t.editModal.refreshMetaBtn}
                    </span>
                  </button>
                )}
              </>
            )}

            <div role="separator" className="my-1 h-px bg-[var(--tf-border)]" />

            <button
              type="button"
              role="menuitem"
              data-testid={`tab-menu-delete-${link.id}`}
              aria-label={t.board.deleteLinkAria(displayTitle)}
              onClick={() => {
                // Keep focus inside the card so handleDeleteLink shifts focus to an adjacent tab.
                triggerRef.current?.focus();
                closeMenu(false);
                onDelete(link.id);
              }}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.board.deleteTab}</span>
            </button>
          </div>,
          document.body
        )}
    </>
  );
});
