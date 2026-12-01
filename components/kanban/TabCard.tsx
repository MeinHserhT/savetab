'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Clock,
  Globe,
  GripVertical,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  extractYouTubeVideoIdFromUrl,
  isPlaceholderLikeTitle,
  isYouTubeLink,
  resolveYouTubeChannelFromLink,
} from '@/lib/kanban-rules';
import { LinkItem } from '@/lib/types';
import { formatFaviconUrl } from '@/lib/tab-group-drop';
import { containsCJK } from '@/lib/cjk-translate';

export type TabCardMetaPatch = Partial<
  Pick<
    LinkItem,
    | 'title'
    | 'description'
    | 'image_url'
    | 'reading_minutes'
    | 'video_duration'
    | 'channel_name'
  >
>;

export interface TabCardProps {
  link: LinkItem;
  groupId: string;
  density: 'rich' | 'compact';
  isDragging: boolean;
  isHighlighted?: boolean;
  dropPosition: 'before' | 'after' | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onDragEnd: () => void;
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

function isVideoUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('youtube.com/watch') ||
    lower.includes('youtube.com/shorts/') ||
    lower.includes('youtube.com/live/') ||
    lower.includes('youtube.com/embed/') ||
    lower.includes('youtube.com/v/') ||
    lower.includes('youtu.be/') ||
    lower.includes('vimeo.com/') ||
    lower.includes('dailymotion.com/video') ||
    lower.includes('loom.com/share/') ||
    /\.(mp4|webm|mov)(\?|$)/i.test(lower)
  );
}

const attemptedImageScrapeIds = new Set<string>();

const PREVIEW_OPEN_DELAY_MS = 180;
// Shared across cards: a preview closed less than this long ago makes the next
// card's preview open instantly, with no delay and no enter animation.
const PREVIEW_SKIP_DELAY_WINDOW_MS = 300;
let lastPreviewClosedAt = Number.NEGATIVE_INFINITY;

const MAX_CONCURRENT_BACKGROUND_TASKS = 2;
let activeBackgroundTaskCount = 0;
const pendingBackgroundQueue: Array<{
  run: () => Promise<void>;
  isCancelled: () => boolean;
}> = [];

function pumpBackgroundQueue(): void {
  while (
    activeBackgroundTaskCount < MAX_CONCURRENT_BACKGROUND_TASKS &&
    pendingBackgroundQueue.length > 0
  ) {
    const nextItem = pendingBackgroundQueue.shift();
    if (!nextItem || nextItem.isCancelled()) continue;
    activeBackgroundTaskCount++;
    nextItem
      .run()
      .catch(() => {
        // Ignore background enrichment errors
      })
      .finally(() => {
        activeBackgroundTaskCount = Math.max(
          0,
          activeBackgroundTaskCount - 1
        );
        pumpBackgroundQueue();
      });
  }
}

function enqueueBackgroundTask(task: () => Promise<void>): () => void {
  let cancelled = false;
  pendingBackgroundQueue.push({
    run: task,
    isCancelled: () => cancelled,
  });
  pumpBackgroundQueue();
  return () => {
    cancelled = true;
  };
}

export const TabCard = React.memo(function TabCard({
  link,
  groupId,
  density,
  isDragging,
  isHighlighted,
  dropPosition,
  onUpdateLinkMeta,
  onDelete,
  onDragEnd,
  onDragOverLink,
  onDropOnLink,
}: TabCardProps) {
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [coverImageFailed, setCoverImageFailed] = useState(false);
  const [resolvedDuration, setResolvedDuration] = useState<string | null>(
    link.video_duration ?? null
  );
  const [resolvedChannel, setResolvedChannel] = useState<string | null>(() =>
    resolveYouTubeChannelFromLink(link)
  );
  const { t } = useLanguageStore();

  const {
    attributes,
    listeners,
    setNodeRef,
    isDragging: isDndDragging,
  } = useSortable({
    id: link.id,
    data: {
      type: 'link',
      link,
      groupId,
    },
  });

  const effectiveIsDragging = isDragging || isDndDragging;

  const rowRef = useRef<HTMLElement | null>(null);
  const setLinkWrapperRef = useCallback(
    (node: HTMLElement | null) => {
      rowRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef]
  );
  const hoverTimerRef = useRef<number | null>(null);
  const [hoverRect, setHoverRect] = useState<{
    top: number;
    bottom: number;
    left: number;
    width: number;
    placeAbove: boolean;
    instant: boolean;
  } | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoverTimer();
    };
  }, [clearHoverTimer]);

  const sortableStyle: React.CSSProperties = {
    touchAction: 'manipulation',
  };

  const effectiveVideoDuration = link.video_duration || resolvedDuration;
  const effectiveChannelName =
    resolveYouTubeChannelFromLink(link) || resolvedChannel;
  const isYt = isYouTubeLink(link.url, link.domain);
  const ytVideoId = useMemo(
    () => extractYouTubeVideoIdFromUrl(link.url),
    [link.url]
  );
  const needsTitle = isYt && isPlaceholderLikeTitle(link.title);
  const needsVideoDuration = isVideoUrl(link.url) && !effectiveVideoDuration;
  const needsYouTubeChannel = isYt && !effectiveChannelName;
  const isPreviewOpen = hoverRect !== null;
  const needsCoverImage =
    isPreviewOpen &&
    !link.image_url &&
    !ytVideoId &&
    !attemptedImageScrapeIds.has(link.id);
  const needsCJKTranslation = !needsTitle && containsCJK(link.title);

  React.useEffect(() => {
    setCoverImageFailed(false);
  }, [link.image_url, link.url]);

  React.useEffect(() => {
    if (!needsCJKTranslation) return;
    let cancelled = false;
    const cancelQueue = enqueueBackgroundTask(async () => {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: link.title }),
      });
      if (!res.ok || cancelled) return;
      const data = await res.json();
      if (cancelled || !data?.translatedTitle) return;
      const translated = String(data.translatedTitle).trim();
      if (translated && translated !== link.title) {
        onUpdateLinkMeta(link.id, { title: translated });
      }
    });
    return () => {
      cancelled = true;
      cancelQueue();
    };
  }, [link.id, link.title, needsCJKTranslation, onUpdateLinkMeta]);

  React.useEffect(() => {
    if (
      !needsTitle &&
      !needsVideoDuration &&
      !needsYouTubeChannel &&
      !needsCoverImage
    ) {
      return;
    }
    if (needsCoverImage) {
      attemptedImageScrapeIds.add(link.id);
    }
    let cancelled = false;
    const cancelQueue = enqueueBackgroundTask(async () => {
      const res = await fetch('/api/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link.url }),
      });
      if (!res.ok || cancelled) return;
      const data = await res.json();
      if (cancelled || !data?.metadata) return;
      const patch: TabCardMetaPatch = {};
      if ((needsTitle || containsCJK(link.title)) && data.metadata.title) {
        const resolvedTitle = String(data.metadata.title).trim();
        if (resolvedTitle && resolvedTitle !== link.title) {
          patch.title = resolvedTitle;
        }
      }
      if (!link.image_url && data.metadata.image_url) {
        patch.image_url = String(data.metadata.image_url);
      }
      if (data.metadata.video_duration) {
        const dur = String(data.metadata.video_duration);
        setResolvedDuration(dur);
        patch.video_duration = dur;
        if (typeof data.metadata.reading_minutes === 'number') {
          patch.reading_minutes = data.metadata.reading_minutes;
        }
      }
      const scrapedChannel =
        typeof data.metadata.channel_name === 'string' &&
        data.metadata.channel_name.trim()
          ? data.metadata.channel_name.trim()
          : resolveYouTubeChannelFromLink({
              url: link.url,
              domain: link.domain,
              channel_name: data.metadata.channel_name,
              description: data.metadata.description,
            });
      if (scrapedChannel) {
        setResolvedChannel(scrapedChannel);
        if (scrapedChannel !== link.channel_name) {
          patch.channel_name = scrapedChannel;
        }
        if (
          typeof data.metadata.description === 'string' &&
          data.metadata.description.trim() &&
          data.metadata.description !== link.description
        ) {
          patch.description = data.metadata.description;
        }
      }
      if (Object.keys(patch).length > 0) {
        onUpdateLinkMeta(link.id, patch);
      }
    });
    return () => {
      cancelled = true;
      cancelQueue();
    };
  }, [
    link.id,
    link.url,
    link.domain,
    link.title,
    link.image_url,
    link.channel_name,
    link.description,
    needsTitle,
    needsVideoDuration,
    needsYouTubeChannel,
    needsCoverImage,
    onUpdateLinkMeta,
  ]);

  const faviconUrl = formatFaviconUrl(link.favicon, link.domain);

  const updateHoverPosition = useCallback((instant: boolean) => {
    if (effectiveIsDragging) return;
    const el = rowRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const cardWidth = Math.min(Math.max(rect.width, 250), 300);
    const maxLeft = Math.max(8, window.innerWidth - cardWidth - 8);
    const clampedLeft = Math.min(Math.max(8, rect.left), maxLeft);
    // Prefer showing the hover card below the tab unless near the bottom of the viewport
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < 300 && rect.top > spaceBelow;
    setHoverRect({
      top: rect.top,
      bottom: rect.bottom,
      left: clampedLeft,
      width: cardWidth,
      placeAbove,
      instant,
    });
  }, [effectiveIsDragging]);

  const scheduleHoverOpen = useCallback(() => {
    if (effectiveIsDragging) return;
    clearHoverTimer();
    if (typeof window === 'undefined') return;
    if (performance.now() - lastPreviewClosedAt < PREVIEW_SKIP_DELAY_WINDOW_MS) {
      updateHoverPosition(true);
      return;
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      updateHoverPosition(false);
    }, PREVIEW_OPEN_DELAY_MS);
  }, [effectiveIsDragging, clearHoverTimer, updateHoverPosition]);

  const handleMouseLeaveCard = useCallback(() => {
    clearHoverTimer();
    // Only a preview that was actually shown warms the skip window, so sweeping
    // the cursor across a lane does not make previews pop.
    if (isPreviewOpen) lastPreviewClosedAt = performance.now();
    setHoverRect(null);
  }, [clearHoverTimer, isPreviewOpen]);

  useEffect(() => {
    if (!hoverRect) return;
    const handleScrollOrResize = () => {
      setHoverRect(null);
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [hoverRect]);

  const cleanDomain = (link.domain || '').replace(/^www\./i, '');
  const domainLabel =
    isYt && effectiveChannelName ? effectiveChannelName : cleanDomain || link.domain;
  const readingEstimateText =
    effectiveVideoDuration ||
    (link.scrape_status === 'ok' && link.reading_minutes > 0
      ? t.board.readingEstimateLabel(link.reading_minutes)
      : null);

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

  return (
    <div style={sortableStyle} className="relative">
      {dropPosition === 'before' && (
        <div
          aria-hidden="true"
          data-testid={`link-drop-indicator-before-${link.id}`}
          className="pointer-events-none absolute -top-1 inset-x-0 z-30 flex items-center"
        >
          <span className="w-2 h-2 rounded-full bg-[var(--tf-accent)] shrink-0 -ml-0.5 shadow-xs" />
          <span className="h-0.5 flex-1 bg-[var(--tf-accent)] rounded-full shadow-xs" />
        </div>
      )}

      <article
        id={`tab-link-card-${link.id}`}
        ref={setLinkWrapperRef}
        tabIndex={-1}
        {...listeners}
        onPointerDown={(e) => {
          e.stopPropagation();
          clearHoverTimer();
          setHoverRect(null);
          listeners?.onPointerDown?.(e);
        }}
        data-testid={`tab-link-card-${link.id}`}
        data-dnd-link-wrapper={link.id}
        onDragStart={(e) => {
          e.preventDefault();
          clearHoverTimer();
          setHoverRect(null);
        }}
        onDragEnd={onDragEnd}
        onDragOver={(e) => onDragOverLink(e, link, groupId)}
        onDrop={(e) => onDropOnLink(e, link, groupId)}
        onMouseEnter={scheduleHoverOpen}
        onMouseLeave={handleMouseLeaveCard}
        className={`group relative select-none rounded-md border transition-colors duration-150 cursor-grab active:cursor-grabbing overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--tf-canvas)] ${
          effectiveIsDragging
            ? 'opacity-40 scale-[0.98] border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
            : isHighlighted
            ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)] bg-[var(--tf-accent-soft)] shadow-lg scale-[1.01] z-10'
            : dropPosition
            ? 'border-[var(--tf-accent)] bg-[var(--tf-card-hover)]'
            : 'border-[var(--tf-border)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)]'
        }`}
      >
        {isHighlighted && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-[var(--tf-accent)] animate-pulse"
          />
        )}
        <div
          className={
            density === 'compact'
              ? 'px-2 py-1.5'
              : 'px-2.5 py-2 flex flex-col gap-1.5'
          }
        >
          <div
            className={
              density === 'compact'
                ? 'flex items-center justify-between gap-1.5'
                : 'flex items-start justify-between gap-1.5'
            }
          >
            <button
              type="button"
              {...attributes}
              onKeyDown={(e) => {
                e.stopPropagation();
                listeners?.onKeyDown?.(e);
              }}
              aria-label={t.board.dragLinkAria(link.title)}
              className={`${
                density === 'compact' ? '-ml-0.5' : 'mt-0.5 -ml-1'
              } p-0.5 rounded-xs touch-none text-[var(--tf-text-muted)] opacity-55 group-hover:opacity-100 hover:text-[var(--tf-text)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] transition-opacity shrink-0 cursor-grab active:cursor-grabbing`}
            >
              <GripVertical className="w-3 h-3" />
            </button>

            {/* Favicon Placeholder + Title */}
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              draggable={false}
              className={`flex ${
                density === 'compact' ? 'items-center gap-1.5' : 'items-start gap-2'
              } min-w-0 flex-1 rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] focus-visible:underline`}
            >
              <span
                data-testid="link-favicon-slot"
                className={`w-4 h-4 ${
                  density === 'compact' ? '' : 'mt-[2px]'
                } rounded-xs bg-[var(--tf-surface)] border border-[var(--tf-border)] flex items-center justify-center shrink-0 overflow-hidden`}
              >
                {!faviconFailed && faviconUrl ? (
                  <img
                    src={faviconUrl}
                    alt=""
                    width={12}
                    height={12}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    onError={() => setFaviconFailed(true)}
                    className="w-3 h-3 object-contain"
                  />
                ) : (
                  <Globe className="w-2.5 h-2.5 text-[var(--tf-text-muted)]" />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <h3
                  className={
                    density === 'compact'
                      ? 'text-[12.5px] font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] transition-colors leading-[1.45] truncate'
                      : 'text-[13px] font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] transition-colors leading-[1.35] tracking-[-0.005em] line-clamp-2'
                  }
                >
                  {link.title}
                </h3>
              </div>
            </a>

            {/* Close/Delete Tab Button (24px target) */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onMouseEnter={(e) => {
                  e.stopPropagation();
                  clearHoverTimer();
                  setHoverRect(null);
                }}
                onMouseLeave={() => {
                  scheduleHoverOpen();
                }}
                onClick={() => onDelete(link.id)}
                aria-label={t.board.deleteLinkAria(link.title)}
                className={`w-6 h-6 ${
                  density === 'compact' ? '-mr-1' : '-mt-1 -mr-1'
                } inline-flex items-center justify-center text-[var(--tf-text-muted)] hover:text-rose-500 rounded hover:bg-[var(--tf-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] shrink-0 transition-colors`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Swiss Minimalist Metadata Footer: Domain + Reading Estimate */}
          {density !== 'compact' && (
            <div className="pl-5 flex items-center justify-between gap-2">
              <span
                data-testid="link-domain-pill"
                title={domainLabel}
                className="text-[11px] text-[var(--tf-text-muted)] truncate max-w-[155px]"
              >
                {domainLabel}
              </span>

              {readingEstimateText && (
                <span
                  data-testid="link-reading-estimate"
                  className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--tf-text-muted)] shrink-0"
                >
                  <Clock className="w-2.5 h-2.5 opacity-70" />
                  <span>{readingEstimateText}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </article>

      {dropPosition === 'after' && (
        <div
          aria-hidden="true"
          data-testid={`link-drop-indicator-after-${link.id}`}
          className="pointer-events-none absolute -bottom-1 inset-x-0 z-30 flex items-center"
        >
          <span className="w-2 h-2 rounded-full bg-[var(--tf-accent)] shrink-0 -ml-0.5 shadow-xs" />
          <span className="h-0.5 flex-1 bg-[var(--tf-accent)] rounded-full shadow-xs" />
        </div>
      )}

      {hoverRect &&
        !effectiveIsDragging &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            data-testid="chrome-tab-hover-card"
            style={{
              position: 'fixed',
              left: `${hoverRect.left}px`,
              top: hoverRect.placeAbove
                ? `${hoverRect.top - 6}px`
                : `${hoverRect.bottom + 6}px`,
              width: `${hoverRect.width}px`,
              transform: hoverRect.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className={`z-[120] pointer-events-none rounded-xl border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] shadow-2xl overflow-hidden ${
              hoverRect.instant ? '' : 'tf-pop-in origin-top'
            }`}
          >
            <div className="px-3.5 py-2.5">
              <p className="text-[13px] font-semibold text-[var(--tf-text)] leading-[1.35] whitespace-normal break-words line-clamp-4">
                {link.title}
              </p>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--tf-text-muted)]">
                <span className="truncate">
                  {isYt && effectiveChannelName
                    ? `${cleanDomain || 'youtube.com'} • ${effectiveChannelName}`
                    : cleanDomain || link.domain}
                </span>
                {readingEstimateText && (
                  <span className="font-mono text-[11px] tabular-nums shrink-0">
                    {readingEstimateText}
                  </span>
                )}
              </div>
            </div>

            {/* Website Preview Image shown inside the bottom hover card */}
            <div
              data-testid="link-og-cover"
              className="relative w-full h-32 sm:h-36 bg-[var(--tf-surface)] border-t border-[var(--tf-border)] overflow-hidden"
            >
              {activePreviewImageUrl ? (
                <img
                  src={activePreviewImageUrl}
                  alt=""
                  width={300}
                  height={144}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    setCoverImageFailed(true);
                  }}
                  className="w-full h-full object-cover object-top"
                />
              ) : (
                <div
                  data-testid="link-og-placeholder"
                  className="w-full h-full flex flex-col justify-between p-3 bg-[var(--tf-surface)] text-[var(--tf-text-muted)]"
                >
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.06em]">
                    <span className="truncate max-w-[160px]">
                      {cleanDomain || 'OPENGRAPH'}
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      <ImageIcon className="w-2.5 h-2.5" />
                      <span>OG</span>
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <span className="text-xl font-medium tracking-tight text-[var(--tf-text-secondary)] opacity-35 font-mono uppercase leading-none">
                      {(cleanDomain || link.title || 'TF').slice(0, 2)}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums">
                      {t.board.ogCoverPlaceholderLabel}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
