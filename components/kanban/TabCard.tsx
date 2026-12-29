'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  GripVertical,
  Loader2,
  MoreHorizontal,
  Pin,
  RefreshCw,
} from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useLinkStore } from '@/store/useLinkStore';
import { useEnrichmentStore } from '@/store/link-store-enrichment';
import { useWorkspaceDndLinkDropPosition } from '@/components/WorkspaceDndProvider';
import type { DuplicateLinkInfo } from '@/lib/duplicate-highlight';
import {
  extractYouTubeVideoIdFromUrl,
  isPlaceholderLikeTitle,
  isYouTubeLink,
  resolveYouTubeChannelFromLink,
  sanitizeLinkPatch,
  toHttpUrlOrEmpty,
} from '@/lib/kanban-rules';
import { LinkItem, LinkStatus } from '@/lib/types';
import {
  getVisibleLinkTags,
  normalizeTagFilterKey,
} from '@/lib/tab-ui-helpers';
import {
  queueBatchCJKTranslation,
  shouldTranslateCJKTitle,
} from '@/lib/cjk-translate';
import { useAnimatedPresence } from '@/lib/usePresence';
import { DuplicateJumpPopover } from '@/components/kanban/DuplicateJumpPopover';
import {
  DesktopPreviewPopover,
  DesktopPreviewRect,
} from '@/components/kanban/DesktopPreviewPopover';
import { LinkFavicon } from '@/components/kanban/LinkFavicon';
import { TabActionsMenu } from '@/components/kanban/TabActionsMenu';

export type TabCardMetaPatch = Partial<
  Pick<
    LinkItem,
    | 'title'
    | 'original_title'
    | 'description'
    | 'image_url'
    | 'favicon'
    | 'status'
    | 'pinned'
    | 'reading_minutes'
    | 'scrape_status'
    | 'http_status'
    | 'video_duration'
    | 'channel_name'
  >
>;

export interface TabCardProps {
  link: LinkItem;
  groupId: string;
  density: 'rich' | 'compact';
  isHighlighted?: boolean;
  isSelected?: boolean;
  isSelectionMode?: boolean;
  activeTagFilter?: string | null;
  duplicateInfo?: DuplicateLinkInfo | null;
  dropPosition: 'before' | 'after' | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onToggleSelect?: (
    linkId: string,
    opts: { shiftKey: boolean; groupId: string }
  ) => void;
  onFilterByTag?: (tag: string) => void;
  onEditLink?: (link: LinkItem) => void;
  onJumpToDuplicate?: (peerLinkId: string, peerFolderId: string | null) => void;
  onCopyUrl?: (url: string) => void;
  onOpenAndArchive?: (link: LinkItem) => void;
  onOpenMobileSheet?: (link: LinkItem) => void;
  onDragOverLink: (
    e: React.DragEvent<HTMLElement>,
    targetLink: LinkItem,
    groupId: string
  ) => void;
  onDropOnLink: (
    e: React.DragEvent<HTMLElement>,
    targetLink: LinkItem,
    groupId: string
  ) => void;
}

const MAX_ATTEMPTED_CACHE_SIZE = 500;
const attemptedTranslateKeys = new Set<string>();

function hasAttemptedKey(cache: Set<string>, key: string): boolean {
  if (!cache.has(key)) return false;
  cache.delete(key);
  cache.add(key);
  return true;
}

function markAttemptedKey(cache: Set<string>, key: string): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_ATTEMPTED_CACHE_SIZE) {
    const oldest = cache.values().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.add(key);
}

const PREVIEW_OPEN_EVENT = 'tabflow:preview-open';
const PREVIEW_OPEN_DELAY_MS = 200;
const PREVIEW_CLOSE_GRACE_MS = 150;
// Shared across cards: a preview closed less than this long ago makes the next
// card's preview open instantly, with no delay and no enter animation.
const PREVIEW_SKIP_DELAY_WINDOW_MS = 300;
let lastPreviewClosedAt = Number.NEGATIVE_INFINITY;

export const TabCard = React.memo(function TabCard({
  link,
  groupId,
  density,
  isHighlighted,
  isSelected = false,
  isSelectionMode = false,
  activeTagFilter = null,
  duplicateInfo = null,
  dropPosition,
  onUpdateLinkMeta,
  onDelete,
  onToggleSelect,
  onFilterByTag,
  onEditLink,
  onJumpToDuplicate,
  onCopyUrl,
  onOpenAndArchive,
  onOpenMobileSheet,
  onDragOverLink,
  onDropOnLink,
}: TabCardProps) {
  const [coverImageFailed, setCoverImageFailed] = useState(false);
  const [isRetryingMeta, setIsRetryingMeta] = useState(false);
  const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);
  const lang = useLanguageStore((s) => s.lang);
  const t = useLanguageStore((s) => s.t);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const refreshLinkMetadata = useLinkStore((s) => s.refreshLinkMetadata);
  const dndDropPosition = useWorkspaceDndLinkDropPosition(link.id);

  const displayTitle = autoTranslateCjk
    ? link.title
    : link.original_title || link.title;

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    isDragging: effectiveIsDragging,
  } = useSortable({
    id: link.id,
    data: {
      type: 'link',
      link,
      groupId,
    },
  });

  const effectiveDropPosition = effectiveIsDragging
    ? null
    : (dropPosition ?? dndDropPosition);

  const rowRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const setLinkWrapperRef = useCallback(
    (node: HTMLElement | null) => {
      rowRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef]
  );
  const hoverTimerRef = useRef<number | null>(null);
  const closeGraceTimerRef = useRef<number | null>(null);
  const pointerDownOnCardRef = useRef(false);
  const pointerCleanupRef = useRef<(() => void) | null>(null);
  const [hoverState, setHoverState] = useState<{
    open: boolean;
    rect: DesktopPreviewRect | null;
  }>({ open: false, rect: null });
  const previewCardId = `tab-link-preview-${link.id}`;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const clearCloseGraceTimer = useCallback(() => {
    if (closeGraceTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(closeGraceTimerRef.current);
      closeGraceTimerRef.current = null;
    }
  }, []);

  const dismissHoverPreview = useCallback(() => {
    clearHoverTimer();
    clearCloseGraceTimer();
    setHoverState((prev) => {
      if (prev.open) {
        lastPreviewClosedAt = performance.now();
        return { ...prev, open: false };
      }
      return prev;
    });
  }, [clearHoverTimer, clearCloseGraceTimer]);

  const scheduleHoverClose = useCallback(() => {
    clearHoverTimer();
    clearCloseGraceTimer();
    if (typeof window === 'undefined') return;
    closeGraceTimerRef.current = window.setTimeout(() => {
      closeGraceTimerRef.current = null;
      dismissHoverPreview();
    }, PREVIEW_CLOSE_GRACE_MS);
  }, [clearHoverTimer, clearCloseGraceTimer, dismissHoverPreview]);

  useEffect(() => {
    if (effectiveIsDragging) {
      dismissHoverPreview();
    }
  }, [effectiveIsDragging, dismissHoverPreview]);

  useEffect(() => {
    return () => {
      clearHoverTimer();
      clearCloseGraceTimer();
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
    };
  }, [clearHoverTimer, clearCloseGraceTimer]);

  const sortableStyle: React.CSSProperties = {
    touchAction: 'manipulation',
  };

  const effectiveVideoDuration = link.video_duration || null;
  const effectiveChannelName = useMemo(
    () => resolveYouTubeChannelFromLink(link),
    [link]
  );
  const isYt = isYouTubeLink(link.url, link.domain);
  const ytVideoId = useMemo(
    () => extractYouTubeVideoIdFromUrl(link.url),
    [link.url]
  );
  const needsTitle = isPlaceholderLikeTitle(link.title, link.domain);
  const isPreviewOpen =
    hoverState.open &&
    !effectiveIsDragging &&
    !isActionsMenuOpen &&
    hoverState.rect !== null;
  const previewPresence = useAnimatedPresence(isPreviewOpen, 140);
  const wantsTranslate =
    autoTranslateCjk && !needsTitle && shouldTranslateCJKTitle(link.title);

  useEffect(() => {
    setCoverImageFailed(false);
  }, [link.id, link.image_url, link.url]);

  useEffect(() => {
    if (
      isPreviewOpen &&
      link.scrape_status !== 'ok' &&
      !link.image_url &&
      !ytVideoId
    ) {
      void useEnrichmentStore.getState().enrichLinkCoverOnHover(link);
    }
  }, [isPreviewOpen, link, ytVideoId]);

  useEffect(() => {
    const translateKey = `${link.id}:${lang}:${link.title}`;
    if (
      !wantsTranslate ||
      hasAttemptedKey(attemptedTranslateKeys, translateKey)
    ) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let translateFinished = false;
    markAttemptedKey(attemptedTranslateKeys, translateKey);

    void (async () => {
      try {
        const titleToTranslate = link.title;
        const translated = await queueBatchCJKTranslation(titleToTranslate, {
          targetLang: lang,
          signal,
        });
        if (signal.aborted) {
          attemptedTranslateKeys.delete(translateKey);
          return;
        }
        translateFinished = true;
        if (!translated) return;
        const cleanTranslated = translated.trim();
        if (cleanTranslated) {
          markAttemptedKey(
            attemptedTranslateKeys,
            `${link.id}:${lang}:${cleanTranslated}`
          );
        }
        if (cleanTranslated && cleanTranslated !== titleToTranslate) {
          const safePatch = sanitizeLinkPatch({
            title: cleanTranslated,
            original_title: link.original_title || titleToTranslate,
          });
          if (safePatch.title && safePatch.title !== titleToTranslate) {
            onUpdateLinkMeta(link.id, {
              title: safePatch.title,
              ...(safePatch.original_title !== undefined
                ? { original_title: safePatch.original_title }
                : {}),
            });
          }
        }
      } catch (err) {
        if (
          signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          attemptedTranslateKeys.delete(translateKey);
          return;
        }
        translateFinished = true;
      }
    })();

    return () => {
      controller.abort();
      if (!translateFinished) {
        attemptedTranslateKeys.delete(translateKey);
      }
    };
  }, [
    link.id,
    link.title,
    link.original_title,
    lang,
    wantsTranslate,
    onUpdateLinkMeta,
  ]);

  const handleRefreshMetadata = useCallback(async () => {
    if (isRetryingMeta) return;
    dismissHoverPreview();
    setIsRetryingMeta(true);
    try {
      await refreshLinkMetadata(link.id, { bypassCache: true });
    } finally {
      setIsRetryingMeta(false);
    }
  }, [dismissHoverPreview, isRetryingMeta, link.id, refreshLinkMetadata]);

  const handleRetryMetadata = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      void handleRefreshMetadata();
    },
    [handleRefreshMetadata]
  );

  const handleActionsMenuOpenChange = useCallback(
    (open: boolean) => {
      setIsActionsMenuOpen(open);
      if (open) {
        dismissHoverPreview();
      }
    },
    [dismissHoverPreview]
  );

  const safeHref = useMemo(() => toHttpUrlOrEmpty(link.url), [link.url]);

  const updateHoverPosition = useCallback(
    (instant: boolean) => {
      if (effectiveIsDragging || isActionsMenuOpen) return;
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        return;
      }
      // Desktop hover previews should never open on touch-only viewports.
      if (window.matchMedia?.('(pointer: coarse)').matches) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) {
        setHoverState((prev) => (prev.open ? { ...prev, open: false } : prev));
        return;
      }
      const el = rowRef.current;
      if (!el) return;

      const margin = 8;
      const gap = 6;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      const rect = el.getBoundingClientRect();
      const cardWidth = Math.min(
        Math.max(rect.width, 268),
        312,
        Math.max(200, viewportW - margin * 2)
      );
      const maxLeft = Math.max(margin, viewportW - cardWidth - margin);
      const clampedLeft = Math.min(Math.max(margin, rect.left), maxLeft);

      const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
      const spaceAbove = Math.max(0, rect.top - gap - margin);
      const placeAbove = spaceBelow < 300 && spaceAbove > spaceBelow;

      window.dispatchEvent(
        new CustomEvent(PREVIEW_OPEN_EVENT, { detail: { linkId: link.id } })
      );

      if (placeAbove) {
        const clampedBottom = Math.min(
          Math.max(margin, viewportH - rect.top + gap),
          Math.max(margin, viewportH - margin - 140)
        );
        const maxHeight = Math.max(
          140,
          Math.min(380, Math.floor(viewportH - clampedBottom - margin))
        );
        setHoverState({
          open: true,
          rect: {
            left: clampedLeft,
            bottom: clampedBottom,
            width: cardWidth,
            maxHeight,
            placeAbove: true,
            instant,
          },
        });
      } else {
        const clampedTop = Math.min(
          Math.max(margin, rect.bottom + gap),
          Math.max(margin, viewportH - margin - 140)
        );
        const maxHeight = Math.max(
          140,
          Math.min(380, Math.floor(viewportH - clampedTop - margin))
        );
        setHoverState({
          open: true,
          rect: {
            left: clampedLeft,
            top: clampedTop,
            width: cardWidth,
            maxHeight,
            placeAbove: false,
            instant,
          },
        });
      }
    },
    [effectiveIsDragging, isActionsMenuOpen, link.id]
  );

  const scheduleHoverOpen = useCallback(() => {
    if (effectiveIsDragging || isActionsMenuOpen) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
    if (document.querySelector('[role="dialog"], [role="menu"]')) return;
    clearCloseGraceTimer();
    clearHoverTimer();
    if (performance.now() - lastPreviewClosedAt < PREVIEW_SKIP_DELAY_WINDOW_MS) {
      updateHoverPosition(true);
      return;
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      updateHoverPosition(false);
    }, PREVIEW_OPEN_DELAY_MS);
  }, [
    effectiveIsDragging,
    isActionsMenuOpen,
    clearCloseGraceTimer,
    clearHoverTimer,
    updateHoverPosition,
  ]);

  const handleLinkFocus = useCallback(() => {
    if (pointerDownOnCardRef.current || effectiveIsDragging) return;
    scheduleHoverOpen();
  }, [effectiveIsDragging, scheduleHoverOpen]);

  const handleLinkClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (
        onToggleSelect &&
        (isSelectionMode || e.ctrlKey || e.metaKey || e.shiftKey)
      ) {
        e.preventDefault();
        e.stopPropagation();
        dismissHoverPreview();
        onToggleSelect(link.id, { shiftKey: e.shiftKey, groupId });
      }
    },
    [onToggleSelect, isSelectionMode, dismissHoverPreview, link.id, groupId]
  );

  useEffect(() => {
    if (!isPreviewOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')
      ) {
        dismissHoverPreview();
      }
    };
    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        dismissHoverPreview();
      }
    };
    const handleOtherPreviewOpen = (e: Event) => {
      const openedId = (e as CustomEvent<{ linkId?: string }>).detail?.linkId;
      if (openedId && openedId !== link.id) {
        dismissHoverPreview();
      }
    };
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (rowRef.current?.contains(target) || popoverRef.current?.contains(target))
      ) {
        return;
      }
      dismissHoverPreview();
    };
    window.addEventListener('scroll', dismissHoverPreview, true);
    window.addEventListener('resize', dismissHoverPreview);
    window.addEventListener('blur', dismissHoverPreview);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handleOutsidePointerDown, true);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    window.addEventListener(PREVIEW_OPEN_EVENT, handleOtherPreviewOpen);
    return () => {
      window.removeEventListener('scroll', dismissHoverPreview, true);
      window.removeEventListener('resize', dismissHoverPreview);
      window.removeEventListener('blur', dismissHoverPreview);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
      window.removeEventListener(PREVIEW_OPEN_EVENT, handleOtherPreviewOpen);
    };
  }, [isPreviewOpen, link.id, dismissHoverPreview]);

  const cleanDomain = (link.domain || '').replace(/^www\./i, '');
  const domainLabel =
    isYt && effectiveChannelName ? effectiveChannelName : cleanDomain || link.domain;
  const domainSubtitle =
    isYt && effectiveChannelName
      ? `${cleanDomain || 'youtube.com'} · ${effectiveChannelName}`
      : cleanDomain || link.domain;
  const readingEstimateText =
    effectiveVideoDuration ||
    (link.scrape_status === 'ok' && link.reading_minutes > 0
      ? t.board.readingEstimateLabel(link.reading_minutes)
      : null);

  const isReading = link.status === LinkStatus.READING;
  const isArchived = link.status === LinkStatus.ARCHIVED;
  const visibleTags = useMemo(() => getVisibleLinkTags(link.tags), [link.tags]);
  const displayedTags = visibleTags.slice(0, density === 'compact' ? 2 : 3);
  const overflowTagCount = Math.max(0, visibleTags.length - displayedTags.length);
  const activeTagKey = normalizeTagFilterKey(activeTagFilter);
  const trimmedDescription = (link.description || '').trim();

  const handleTogglePin = useCallback(() => {
    dismissHoverPreview();
    onUpdateLinkMeta(link.id, { pinned: !link.pinned });
  }, [dismissHoverPreview, link.id, link.pinned, onUpdateLinkMeta]);

  const rawPrimaryImageUrl =
    link.image_url ||
    (ytVideoId ? `https://i.ytimg.com/vi/${ytVideoId}/mqdefault.jpg` : null);
  const primaryImageUrl = rawPrimaryImageUrl
    ? rawPrimaryImageUrl.replace(
        /\/(maxresdefault|sddefault|hqdefault)\.jpg(\?.*)?$/i,
        '/mqdefault.jpg$2'
      )
    : null;
  const activePreviewImageUrl =
    primaryImageUrl && !coverImageFailed ? primaryImageUrl : null;
  const contentVisibilityClass =
    !effectiveIsDragging && !isHighlighted && !isPreviewOpen && !isActionsMenuOpen
      ? density === 'compact'
        ? 'tf-card-cv-compact'
        : 'tf-card-cv'
      : '';

  const isBroken =
    link.scrape_status === 'degraded' &&
    typeof link.http_status === 'number' &&
    link.http_status >= 400;

  const brokenBadge = isBroken ? (
    <button
      type="button"
      data-testid={`link-broken-badge-${link.id}`}
      disabled={isRetryingMeta}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => {
        void handleRetryMetadata(e);
      }}
      aria-label={t.board.retryMetadataAria(displayTitle)}
      title={t.board.retryMetadataTitle}
      className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-card-meta font-semibold whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity disabled:opacity-60"
    >
      {isRetryingMeta ? (
        <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" aria-hidden="true" />
      ) : (
        <AlertCircle className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
      )}
      <span>{t.board.brokenBadge(link.http_status!)}</span>
      {!isRetryingMeta && (
        <RefreshCw className="w-2.5 h-2.5 opacity-80 shrink-0" aria-hidden="true" />
      )}
    </button>
  ) : null;

  const statusBadge = isReading ? (
    <span
      data-testid={`link-status-badge-${link.id}`}
      className="inline-flex items-center px-1.5 py-[1px] rounded-full bg-[var(--tf-accent-soft)] border border-[var(--tf-accent)]/40 text-[var(--tf-accent-text)] tf-card-meta font-semibold whitespace-nowrap shrink-0"
    >
      {t.filters.readingBadge}
    </span>
  ) : isArchived ? (
    <span
      data-testid={`link-status-badge-${link.id}`}
      className="inline-flex items-center px-1.5 py-[1px] rounded-full bg-[var(--tf-surface)] border border-[var(--tf-border-control)] text-[var(--tf-text-muted)] tf-card-meta font-medium whitespace-nowrap shrink-0"
    >
      {t.filters.archivedBadge}
    </span>
  ) : null;

  const duplicateBadge =
    duplicateInfo && onJumpToDuplicate ? (
      <DuplicateJumpPopover
        info={duplicateInfo}
        linkId={link.id}
        onJumpToLink={onJumpToDuplicate}
        onBeforeOpen={dismissHoverPreview}
      />
    ) : null;

  const handleActionButtonMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      dismissHoverPreview();
    },
    [dismissHoverPreview]
  );

  return (
    <div style={sortableStyle} className={`relative ${contentVisibilityClass}`}>
      {effectiveDropPosition === 'before' && (
        <div
          aria-hidden="true"
          data-testid={`link-drop-indicator-before-${link.id}`}
          className="pointer-events-none absolute -top-1 inset-x-0 z-30 flex items-center"
        >
          <span className="w-2 h-2 rotate-45 bg-[var(--tf-accent)] ring-2 ring-[var(--tf-surface)] shrink-0 -ml-0.5" />
          <span className="h-0.5 flex-1 bg-[var(--tf-accent)] ring-1 ring-[var(--tf-surface)] rounded-full" />
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--tf-accent)] ring-2 ring-[var(--tf-surface)] shrink-0 -mr-0.5" />
        </div>
      )}

      <article
        id={`tab-link-card-${link.id}`}
        ref={setLinkWrapperRef}
        tabIndex={-1}
        style={
          duplicateInfo && !isHighlighted && !effectiveIsDragging
            ? {
                borderLeftColor: duplicateInfo.cssVar,
                borderLeftWidth: '3px',
              }
            : undefined
        }
        onPointerDown={(e) => {
          pointerDownOnCardRef.current = true;
          if (typeof window !== 'undefined') {
            pointerCleanupRef.current?.();
            let rafId: number | null = null;
            const resetPointerDown = () => {
              window.removeEventListener('pointerup', resetPointerDown);
              window.removeEventListener('pointercancel', resetPointerDown);
              rafId = window.requestAnimationFrame(() => {
                rafId = null;
                pointerDownOnCardRef.current = false;
                if (pointerCleanupRef.current === cleanup) {
                  pointerCleanupRef.current = null;
                }
              });
            };
            const cleanup = () => {
              window.removeEventListener('pointerup', resetPointerDown);
              window.removeEventListener('pointercancel', resetPointerDown);
              if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
                rafId = null;
              }
              if (pointerCleanupRef.current === cleanup) {
                pointerCleanupRef.current = null;
              }
            };
            pointerCleanupRef.current = cleanup;
            window.addEventListener('pointerup', resetPointerDown);
            window.addEventListener('pointercancel', resetPointerDown);
          }
          if (e.pointerType !== 'touch' || isPreviewOpen) {
            dismissHoverPreview();
          }
        }}
        onMouseDown={(e) => {
          dismissHoverPreview();
          if (e.button !== 0) return;
          if (isSelectionMode || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('button')) return;
          listeners?.onMouseDown?.(e);
        }}
        onClick={(e) => {
          if (!onToggleSelect) return;
          if (!(isSelectionMode || e.ctrlKey || e.metaKey || e.shiftKey)) {
            return;
          }
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a')) return;
          e.preventDefault();
          e.stopPropagation();
          dismissHoverPreview();
          onToggleSelect(link.id, { shiftKey: e.shiftKey, groupId });
        }}
        data-testid={`tab-link-card-${link.id}`}
        data-dnd-link-wrapper={link.id}
        data-highlighted={isHighlighted ? 'true' : undefined}
        data-selected={isSelected ? 'true' : undefined}
        data-status={link.status}
        data-dup-color={duplicateInfo ? duplicateInfo.colorIndex : undefined}
        onDragStart={(e) => {
          e.preventDefault();
          dismissHoverPreview();
        }}
        onDragOver={(e) => onDragOverLink(e, link, groupId)}
        onDrop={(e) => onDropOnLink(e, link, groupId)}
        onMouseEnter={scheduleHoverOpen}
        onMouseLeave={scheduleHoverClose}
        className={`group relative select-none rounded-[var(--tf-radius-sm)] border transition-[background-color,border-color,opacity] duration-[180ms] ease-out ${
          isSelectionMode
            ? 'cursor-pointer'
            : 'md:cursor-grab md:active:cursor-grabbing'
        } focus-visible:outline-2 focus-visible:outline-[var(--tf-accent)] focus-visible:outline-offset-1 ${
          effectiveIsDragging
            ? 'opacity-40 scale-[0.98] border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
            : isHighlighted
            ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)] bg-[var(--tf-accent-soft)] z-10'
            : isSelected
            ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] ring-1 ring-[var(--tf-accent)]/40'
            : effectiveDropPosition
            ? 'border-dashed border-[var(--tf-accent)] bg-[var(--tf-card-hover)]'
            : 'border-[var(--tf-lane-card-border,transparent)] tf-lane-card'
        }`}
      >
        <div
          className={
            density === 'compact'
              ? 'px-2 py-1.5 md:py-1 touch:py-1.5'
              : 'px-2 py-1.5 flex flex-col gap-0.5'
          }
        >
          <div
            className={
              density === 'compact'
                ? 'flex items-center justify-between gap-1'
                : 'flex items-start justify-between gap-1'
            }
          >
            {/* Mobile / Touch dedicated drag handle (also keyboard-reachable on desktop via focus-visible) */}
            {!isSelectionMode && (
              <button
                ref={setActivatorNodeRef}
                type="button"
                data-testid={`touch-drag-handle-${link.id}`}
                {...attributes}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  listeners?.onTouchStart?.(e);
                }}
                onPointerDown={(e) => {
                  if (e.pointerType === 'touch') {
                    e.stopPropagation();
                    listeners?.onPointerDown?.(e);
                  }
                }}
                onKeyDown={(e) => {
                  listeners?.onKeyDown?.(e);
                }}
                style={{ touchAction: 'none' }}
                aria-label={t.board.dragHandleAria(displayTitle)}
                className="flex md:sr-only md:focus-visible:not-sr-only md:focus-visible:inline-flex md:focus-visible:w-6 md:focus-visible:h-6 md:focus-visible:min-w-0 md:focus-visible:min-h-0 md:focus-visible:m-0 touch:not-sr-only touch:flex min-w-[44px] min-h-[44px] -ml-2 -my-1.5 items-center justify-center text-[var(--tf-text-muted)] active:text-[var(--tf-accent)] rounded-[var(--tf-radius-sm)] shrink-0 cursor-grab active:cursor-grabbing"
              >
                <GripVertical className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            {/* Selection checkbox: shown on desktop hover/selection, and on mobile only during selection mode */}
            {onToggleSelect && (
              <button
                type="button"
                role="checkbox"
                aria-checked={isSelected}
                aria-label={t.bulk.selectCardAria(displayTitle)}
                data-testid={`select-link-checkbox-${link.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onMouseEnter={handleActionButtonMouseEnter}
                onClick={(e) => {
                  e.stopPropagation();
                  dismissHoverPreview();
                  onToggleSelect(link.id, { shiftKey: e.shiftKey, groupId });
                }}
                className={`${
                  isSelected || isSelectionMode
                    ? 'inline-flex opacity-100 pointer-events-auto'
                    : 'hidden md:inline-flex touch:hidden md:opacity-0 md:pointer-events-none md:group-hover:opacity-100 md:group-hover:pointer-events-auto md:focus-visible:opacity-100 md:focus-visible:pointer-events-auto'
                } min-w-[44px] min-h-[44px] -ml-2 -my-1.5 md:min-w-6 md:min-h-6 md:w-6 md:-ml-1.5 md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-ml-2 touch:-my-1.5 ${
                  density === 'compact'
                    ? 'md:h-[var(--tf-ctl-sm)]'
                    : 'md:h-6 md:-mt-1 touch:mt-0'
                } items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 tf-press transition-opacity duration-150 ease-out`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-[var(--tf-radius-xs)] border inline-flex items-center justify-center transition-colors duration-150 ${
                    isSelected
                      ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-[var(--tf-accent-fg)]'
                      : 'border-[var(--tf-border-strong)] hover:border-[var(--tf-accent)] bg-[var(--tf-card)] text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[2.75]" />
                </span>
              </button>
            )}

            <div
              className={`relative w-4 h-4 ${
                density === 'compact' ? '' : 'mt-2 md:mt-0.5 touch:mt-2'
              } flex items-center justify-center shrink-0`}
            >
              <span
                data-testid="link-favicon-slot"
                className="w-4 h-4 flex items-center justify-center shrink-0"
              >
                <LinkFavicon
                  favicon={link.favicon}
                  domain={link.domain}
                  url={link.url}
                  size={14}
                  className="w-3.5 h-3.5 rounded-[var(--tf-radius-xs)] object-contain"
                  globeClassName="w-3.5 h-3.5 text-[var(--tf-text-muted)]"
                />
              </span>
            </div>

            <a
              href={safeHref || undefined}
              target={safeHref ? '_blank' : undefined}
              rel={safeHref ? 'noopener noreferrer' : undefined}
              draggable={false}
              aria-describedby={
                isPreviewOpen && !effectiveIsDragging ? previewCardId : undefined
              }
              onFocus={handleLinkFocus}
              onBlur={scheduleHoverClose}
              onClick={handleLinkClick}
              className={`flex ${
                density === 'compact'
                  ? 'items-center gap-1.5 min-h-[44px] -my-1.5 md:min-h-0 md:my-0 touch:min-h-[44px] touch:-my-1.5'
                  : 'items-center gap-1.5 min-h-[44px] -my-1.5 py-1.5 md:items-start md:min-h-0 md:my-0 md:py-0 touch:items-center touch:min-h-[44px] touch:-my-1.5 touch:py-1.5'
              } min-w-0 flex-1 pl-0.5 rounded-[var(--tf-radius-sm)] focus-visible:underline`}
            >
              <div className="min-w-0 flex-1 flex items-start gap-1">
                {link.pinned && (
                  <Pin
                    className="w-3 h-3 mt-0.5 text-[var(--tf-accent)] shrink-0"
                    aria-label={t.board.pinnedBadge}
                  />
                )}
                <h3
                  className={
                    density === 'compact'
                      ? 'tf-card-title font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] transition-colors duration-150 ease-out truncate'
                      : 'tf-card-title font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] transition-colors duration-150 ease-out line-clamp-2 text-pretty [overflow-wrap:anywhere]'
                  }
                >
                  {displayTitle}
                </h3>
              </div>
            </a>
            {density === 'compact' && (statusBadge || brokenBadge) && (
              <span className="inline-flex items-center gap-1 shrink-0">
                {statusBadge}
                {brokenBadge}
              </span>
            )}

            {/* Desktop single ⋯ dropdown menu consolidating all tab actions */}
            <div className="hidden md:flex touch:hidden items-center shrink-0">
              <TabActionsMenu
                link={link}
                displayTitle={displayTitle}
                safeHref={safeHref}
                disabled={effectiveIsDragging}
                triggerTestId={`desktop-card-more-btn-${link.id}`}
                triggerClassName={`w-[var(--tf-ctl-sm)] h-[var(--tf-ctl-sm)] -mr-1 ${
                  density === 'compact' ? 'my-0' : '-my-1'
                } inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] data-[open=true]:text-[var(--tf-text)] data-[open=true]:bg-[var(--tf-card-hover)]`}
                onTriggerMouseEnter={handleActionButtonMouseEnter}
                onOpenChange={handleActionsMenuOpenChange}
                onUpdateLinkMeta={onUpdateLinkMeta}
                onDelete={onDelete}
                onEditLink={onEditLink}
                onCopyUrl={onCopyUrl}
                onOpenAndArchive={onOpenAndArchive}
                onRefreshMetadata={handleRefreshMetadata}
                isRefreshingMetadata={isRetryingMeta}
              />
            </div>

            {/* Mobile / Touch single 44x44px ⋯ trigger opening MobileLinkSheet */}
            <div className="flex md:hidden touch:flex items-center shrink-0">
              <button
                type="button"
                data-testid={`mobile-card-more-btn-${link.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  dismissHoverPreview();
                  if (onOpenMobileSheet) {
                    onOpenMobileSheet(link);
                  } else if (onEditLink) {
                    onEditLink(link);
                  }
                }}
                aria-label={t.board.moreCardActionsAria(displayTitle)}
                className="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 inline-flex items-center justify-center text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-sm)] shrink-0 transition-colors tf-press"
              >
                <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {density !== 'compact' ? (
            <>
              <div className="pl-9 md:pl-5 touch:pl-9 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 max-w-full">
                  <span
                    data-testid="link-domain-pill"
                    title={domainLabel}
                    className="tf-card-meta text-[var(--tf-text-muted)] truncate max-w-full"
                  >
                    {domainLabel}
                  </span>
                  {statusBadge}
                  {duplicateBadge}
                  {brokenBadge}
                </div>

                {readingEstimateText && (
                  <span
                    data-testid="link-reading-estimate"
                    className="inline-flex items-center gap-1 tf-card-meta tf-tabular text-[var(--tf-text-muted)] shrink-0 whitespace-nowrap"
                  >
                    <Clock
                      className="w-2.5 h-2.5 opacity-80 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{readingEstimateText}</span>
                  </span>
                )}
              </div>

              {displayedTags.length > 0 && (
                <div
                  data-testid={`link-tags-row-${link.id}`}
                  className="pl-9 md:pl-5 touch:pl-9 flex flex-wrap items-center gap-x-1 gap-y-2 md:gap-y-1 pt-0.5"
                >
                  {displayedTags.map((tag) => {
                    const isTagActive =
                      Boolean(activeTagKey) &&
                      tag.toLowerCase() === activeTagKey;
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`card-tag-pill-${link.id}-${tag}`}
                        aria-pressed={isTagActive}
                        aria-label={t.filters.filterByTag(tag)}
                        title={t.filters.filterByTag(tag)}
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onTouchStart={(e) => e.stopPropagation()}
                        onMouseEnter={handleActionButtonMouseEnter}
                        onClick={(e) => {
                          e.stopPropagation();
                          dismissHoverPreview();
                          onFilterByTag?.(tag);
                        }}
                        className="inline-flex items-center justify-center min-h-[32px] md:min-h-6 touch:min-h-[36px] max-w-full rounded-[var(--tf-radius-xs)] tf-press"
                      >
                        <span
                          className={`inline-flex items-center px-1.5 py-[1px] rounded-[var(--tf-radius-xs)] border tf-card-meta font-medium max-w-[130px] truncate transition-colors duration-150 ${
                            isTagActive
                              ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                              : 'border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:border-[var(--tf-border-strong)] hover:text-[var(--tf-text)]'
                          }`}
                        >
                          #{tag}
                        </span>
                      </button>
                    );
                  })}
                  {overflowTagCount > 0 && (
                    <span className="inline-flex items-center px-1 py-[1px] rounded-[var(--tf-radius-xs)] tf-card-meta font-medium text-[var(--tf-text-muted)] tf-tabular">
                      +{overflowTagCount}
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            (duplicateBadge || displayedTags.length > 0) && (
              <div className="pl-9 md:pl-5 touch:pl-9 pt-0.5 flex flex-wrap items-center gap-1">
                {duplicateBadge}
                {displayedTags.map((tag) => {
                  const isTagActive =
                    Boolean(activeTagKey) &&
                    tag.toLowerCase() === activeTagKey;
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-testid={`card-tag-pill-${link.id}-${tag}`}
                      aria-pressed={isTagActive}
                      aria-label={t.filters.filterByTag(tag)}
                      title={t.filters.filterByTag(tag)}
                      onPointerDown={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onMouseEnter={handleActionButtonMouseEnter}
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissHoverPreview();
                        onFilterByTag?.(tag);
                      }}
                      className={`inline-flex items-center px-1.5 py-0 rounded-[var(--tf-radius-xs)] border tf-card-meta font-medium max-w-[110px] truncate transition-colors ${
                        isTagActive
                          ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                          : 'border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                      }`}
                    >
                      #{tag}
                    </button>
                  );
                })}
                {overflowTagCount > 0 && (
                  <span className="tf-card-meta text-[var(--tf-text-muted)] tf-tabular">
                    +{overflowTagCount}
                  </span>
                )}
              </div>
            )
          )}
        </div>
      </article>

      {effectiveDropPosition === 'after' && (
        <div
          aria-hidden="true"
          data-testid={`link-drop-indicator-after-${link.id}`}
          className="pointer-events-none absolute -bottom-1 inset-x-0 z-30 flex items-center"
        >
          <span className="w-2 h-2 rotate-45 bg-[var(--tf-accent)] ring-2 ring-[var(--tf-surface)] shrink-0 -ml-0.5" />
          <span className="h-0.5 flex-1 bg-[var(--tf-accent)] ring-1 ring-[var(--tf-surface)] rounded-full" />
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--tf-accent)] ring-2 ring-[var(--tf-surface)] shrink-0 -mr-0.5" />
        </div>
      )}

      {previewPresence.shouldRender &&
        hoverState.rect &&
        !effectiveIsDragging && (
          <DesktopPreviewPopover
            previewCardId={previewCardId}
            rect={hoverState.rect}
            dataState={previewPresence.dataState}
            isClosing={previewPresence.isClosing}
            onAnimationEnd={previewPresence.handleAnimationEnd}
            popoverRef={popoverRef}
            onMouseEnter={clearCloseGraceTimer}
            onMouseLeave={scheduleHoverClose}
            link={link}
            displayTitle={displayTitle}
            autoTranslateCjk={autoTranslateCjk}
            domainSubtitle={domainSubtitle}
            readingEstimateText={readingEstimateText}
            trimmedDescription={trimmedDescription}
            visibleTags={visibleTags}
            statusBadge={statusBadge}
            activePreviewImageUrl={activePreviewImageUrl}
            onCoverImageError={() => setCoverImageFailed(true)}
            onFilterByTag={onFilterByTag}
            onCopyUrl={onCopyUrl}
            onOpenAndArchive={onOpenAndArchive}
            onTogglePin={handleTogglePin}
            onEditLink={onEditLink}
            onDismiss={dismissHoverPreview}
          />
        )}
    </div>
  );
});
