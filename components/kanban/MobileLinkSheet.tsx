'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { DuplicateLinkInfo } from '@/lib/duplicate-highlight';
import {
  extractYouTubeVideoIdFromUrl,
  toHttpUrlOrEmpty,
} from '@/lib/kanban-rules';
import { LinkItem, LinkStatus } from '@/lib/types';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useLinkStore } from '@/store/useLinkStore';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import { LinkFavicon } from '@/components/kanban/LinkFavicon';
import type { TabCardMetaPatch } from '@/components/kanban/TabCard';

export interface MobileLinkSheetProps {
  isOpen: boolean;
  link: LinkItem | null;
  duplicateInfo: DuplicateLinkInfo | null;
  onClose: () => void;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDeleteLink: (linkId: string) => void;
  onEditLink?: (link: LinkItem) => void;
  onCopyUrl: (url: string) => void;
  onOpenAndArchive: (link: LinkItem) => void;
  onJumpToDuplicate: (peerLinkId: string, peerFolderId: string | null) => void;
}

export function MobileLinkSheet({
  isOpen,
  link,
  duplicateInfo,
  onClose,
  onUpdateLinkMeta,
  onDeleteLink,
  onEditLink,
  onCopyUrl,
  onOpenAndArchive,
  onJumpToDuplicate,
}: MobileLinkSheetProps) {
  const t = useLanguageStore((s) => s.t);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const refreshLinkMetadata = useLinkStore((s) => s.refreshLinkMetadata);
  const [renderedLink, setRenderedLink] = useState<LinkItem | null>(link);
  const [copied, setCopied] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const skipFocusRestoreRef = useRef(false);
  const restoreFocusRafRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const sessionTokenRef = useRef(0);

  const linkId = link?.id ?? null;

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const cancelRestoreFocusRaf = useCallback(() => {
    if (restoreFocusRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(restoreFocusRafRef.current);
      restoreFocusRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (isOpen && link) {
      setRenderedLink(link);
    }
  }, [isOpen, link]);

  useEffect(() => {
    sessionTokenRef.current += 1;
    clearCopyTimer();
    if (isOpen && linkId) {
      setCopied(false);
      setIsRefreshing(false);
      setCoverFailed(false);
    }
  }, [isOpen, linkId, clearCopyTimer]);

  useEffect(() => {
    setCoverFailed(false);
  }, [linkId, link?.image_url, link?.url]);

  useEffect(() => {
    return () => {
      sessionTokenRef.current += 1;
      clearCopyTimer();
      cancelRestoreFocusRaf();
    };
  }, [clearCopyTimer, cancelRestoreFocusRaf]);

  useLayoutEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      cancelRestoreFocusRaf();
      skipFocusRestoreRef.current = false;
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    } else if (!isOpen && wasOpenRef.current) {
      const target = skipFocusRestoreRef.current
        ? null
        : returnFocusRef.current;
      returnFocusRef.current = null;
      skipFocusRestoreRef.current = false;
      if (target && typeof window !== 'undefined') {
        cancelRestoreFocusRaf();
        // Wait two frames so app/page.tsx processes delta:-1 and clears inert on <main>.
        restoreFocusRafRef.current = window.requestAnimationFrame(() => {
          restoreFocusRafRef.current = window.requestAnimationFrame(() => {
            restoreFocusRafRef.current = null;
            if (
              target.isConnected &&
              !document.querySelector('[role="dialog"]')
            ) {
              target.focus();
            }
          });
        });
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, cancelRestoreFocusRaf]);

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
    onClose,
    emitExternalModal: true,
  });

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  const activeLink = link ?? renderedLink;
  const safeHref = useMemo(
    () => (activeLink ? toHttpUrlOrEmpty(activeLink.url) : ''),
    [activeLink]
  );

  if (!shouldRender || !activeLink || typeof document === 'undefined') {
    return null;
  }

  const displayTitle = autoTranslateCjk
    ? activeLink.title
    : activeLink.original_title || activeLink.title;
  const isReading = activeLink.status === LinkStatus.READING;
  const isArchived = activeLink.status === LinkStatus.ARCHIVED;
  const ytVideoId = extractYouTubeVideoIdFromUrl(activeLink.url);
  const coverUrl =
    activeLink.image_url ||
    (ytVideoId ? `https://i.ytimg.com/vi/${ytVideoId}/mqdefault.jpg` : null);
  const showCover = Boolean(coverUrl && !coverFailed);
  const summary = (activeLink.description || '').trim();

  const rowClass =
    'w-full min-h-[48px] px-3.5 py-2.5 rounded-[var(--tf-radius-md)] flex items-center gap-3 text-left tf-text-body font-medium text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] active:bg-[var(--tf-card-hover)] transition-colors';

  return createPortal(
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'mobile-link-sheet-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="mobile-link-sheet"
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) onClose();
      }}
      className={`fixed inset-0 z-50 flex items-end justify-center bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-lg max-h-[86dvh] flex flex-col rounded-t-[var(--tf-radius-lg)] border-t border-x border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden pb-[env(safe-area-inset-bottom)] ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="shrink-0 flex justify-center pt-2 pb-1">
          <span
            aria-hidden="true"
            className="w-10 h-1 rounded-full bg-[var(--tf-border-strong)]/60"
          />
        </div>

        {/* Read-only scraped preview header */}
        <div className="shrink-0 px-4 pt-1 pb-3 border-b border-[var(--tf-border)] flex items-start gap-3">
          {showCover && coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              width={64}
              height={44}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setCoverFailed(true)}
              className="w-16 h-11 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] object-cover shrink-0 bg-[var(--tf-surface)]"
            />
          ) : (
            <span className="w-10 h-10 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-center shrink-0">
              <LinkFavicon
                favicon={activeLink.favicon}
                domain={activeLink.domain}
                url={activeLink.url}
                size={18}
                className="w-4.5 h-4.5 object-contain"
                globeClassName="w-4 h-4 text-[var(--tf-text-muted)]"
              />
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <h2
              id="mobile-link-sheet-title"
              className="tf-text-body font-semibold text-[var(--tf-text)] leading-snug line-clamp-2 break-words"
            >
              {displayTitle}
            </h2>
            {autoTranslateCjk &&
              activeLink.original_title &&
              activeLink.original_title !== displayTitle && (
                <p className="tf-card-meta text-[var(--tf-text-muted)] line-clamp-1">
                  {activeLink.original_title}
                </p>
              )}
            <p className="tf-card-meta text-[var(--tf-text-muted)] truncate">
              {(activeLink.domain || '').replace(/^www\./i, '')}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={t.editModal.closeAria}
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-1">
          {summary && (
            <p className="px-3 py-1.5 tf-text-sm text-[var(--tf-text-secondary)] line-clamp-3 break-words">
              {summary}
            </p>
          )}

          {duplicateInfo && duplicateInfo.peers.length > 0 && (
            <div className="mx-2 mb-1 p-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] space-y-1">
              <div className="flex items-center gap-1.5 tf-card-meta font-semibold text-[var(--tf-text-secondary)]">
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: duplicateInfo.cssVar }}
                  className="w-2 h-2 rounded-full shrink-0"
                />
                <span>{t.duplicates.popoverTitle(duplicateInfo.totalCopies)}</span>
              </div>
              {duplicateInfo.peers.map((peer) => (
                <button
                  key={peer.linkId}
                  type="button"
                  onClick={() => {
                    skipFocusRestoreRef.current = true;
                    onClose();
                    onJumpToDuplicate(peer.linkId, peer.folderId);
                  }}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-[var(--tf-radius-sm)] flex items-center justify-between gap-2 tf-text-sm font-medium text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]"
                >
                  <span className="truncate">{peer.folderName}</span>
                  <ArrowUpRight className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0" />
                </button>
              ))}
            </div>
          )}

          {safeHref && (
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onClose}
              className={rowClass}
            >
              <ExternalLink
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
              <span>{t.board.openLink}</span>
            </a>
          )}

          {!isArchived && safeHref && (
            <button
              type="button"
              data-testid="mobile-sheet-open-archive-btn"
              onClick={() => {
                onClose();
                onOpenAndArchive(activeLink);
              }}
              className={rowClass}
            >
              <Archive
                className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                aria-hidden="true"
              />
              <span>{t.board.openAndArchive}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="mobile-sheet-pin-btn"
            onClick={() => {
              onUpdateLinkMeta(activeLink.id, { pinned: !activeLink.pinned });
              onClose();
            }}
            className={rowClass}
          >
            <Pin
              className={`w-4 h-4 shrink-0 ${
                activeLink.pinned
                  ? 'text-[var(--tf-accent)]'
                  : 'text-[var(--tf-text-secondary)]'
              }`}
              aria-hidden="true"
            />
            <span>
              {activeLink.pinned ? t.board.unpinTab : t.board.pinTab}
            </span>
          </button>

          <button
            type="button"
            data-testid="mobile-sheet-reading-btn"
            onClick={() => {
              onUpdateLinkMeta(activeLink.id, {
                status: isReading ? LinkStatus.UNREAD : LinkStatus.READING,
              });
              onClose();
            }}
            className={rowClass}
          >
            <BookOpen
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span>
              {isReading ? t.filters.markUnread : t.filters.markReading}
            </span>
          </button>

          <button
            type="button"
            data-testid="mobile-sheet-archive-btn"
            onClick={() => {
              onUpdateLinkMeta(activeLink.id, {
                status: isArchived ? LinkStatus.UNREAD : LinkStatus.ARCHIVED,
              });
              onClose();
            }}
            className={rowClass}
          >
            {isArchived ? (
              <ArchiveRestore
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
            ) : (
              <Archive
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
            )}
            <span>
              {isArchived ? t.filters.unarchiveTab : t.filters.archiveTab}
            </span>
          </button>

          <button
            type="button"
            data-testid="mobile-sheet-copy-btn"
            onClick={() => {
              const token = sessionTokenRef.current;
              onCopyUrl(activeLink.url);
              setCopied(true);
              clearCopyTimer();
              copyTimerRef.current = window.setTimeout(() => {
                copyTimerRef.current = null;
                if (sessionTokenRef.current === token) {
                  onClose();
                }
              }, 500);
            }}
            className={rowClass}
          >
            {copied ? (
              <Check
                className="w-4 h-4 text-[var(--tf-success)] shrink-0"
                aria-hidden="true"
              />
            ) : (
              <Copy
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
            )}
            <span>{copied ? t.board.copiedUrl : t.board.copyUrl}</span>
          </button>

          {onEditLink && (
            <button
              type="button"
              data-testid="mobile-sheet-organize-btn"
              onClick={() => {
                skipFocusRestoreRef.current = true;
                onClose();
                onEditLink(activeLink);
              }}
              className={rowClass}
            >
              <SlidersHorizontal
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
              <span>{t.editModal.dialogTitle}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="mobile-sheet-refresh-btn"
            disabled={isRefreshing}
            onClick={() => {
              const token = sessionTokenRef.current;
              setIsRefreshing(true);
              void refreshLinkMetadata(activeLink.id, {
                bypassCache: true,
              }).finally(() => {
                if (sessionTokenRef.current !== token) return;
                setIsRefreshing(false);
                onClose();
              });
            }}
            className={rowClass}
          >
            {isRefreshing ? (
              <Loader2
                className="w-4 h-4 animate-spin text-[var(--tf-accent)] shrink-0"
                aria-hidden="true"
              />
            ) : (
              <RefreshCw
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
            )}
            <span>
              {isRefreshing
                ? t.editModal.refreshingMeta
                : t.editModal.refreshMetaBtn}
            </span>
          </button>

          <div className="my-1 h-px bg-[var(--tf-border)] mx-2" />

          <button
            type="button"
            data-testid="mobile-sheet-delete-btn"
            onClick={() => {
              skipFocusRestoreRef.current = true;
              onClose();
              onDeleteLink(activeLink.id);
            }}
            className="w-full min-h-[48px] px-3.5 py-2.5 rounded-[var(--tf-radius-md)] flex items-center gap-3 text-left tf-text-body font-semibold text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors"
          >
            <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t.board.deleteLinkAria(displayTitle)}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
