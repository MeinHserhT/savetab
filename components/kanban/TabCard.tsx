'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Check,
  Clock,
  FileText,
  Globe,
  GripVertical,
  Pencil,
  X,
} from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useLinkStore } from '@/store/useLinkStore';
import { useWorkspaceDndLinkDropPosition } from '@/components/WorkspaceDndProvider';
import {
  extractYouTubeVideoIdFromUrl,
  isPlaceholderLikeTitle,
  isYouTubeLink,
  resolveYouTubeChannelFromLink,
  sanitizeFaviconUrl,
  sanitizeImageUrl,
  sanitizeLinkPatch,
  toHttpUrlOrEmpty,
} from '@/lib/kanban-rules';
import { LinkItem, LinkStatus } from '@/lib/types';
import {
  getFaviconCandidates,
  getVisibleLinkTags,
  isGoogleFaviconProxyUrl,
  normalizeTagFilterKey,
  resolveOriginFaviconUrl,
} from '@/lib/tab-ui-helpers';
import {
  queueBatchCJKTranslation,
  shouldTranslateCJKTitle,
} from '@/lib/cjk-translate';
import { useAnimatedPresence } from '@/lib/usePresence';

export type TabCardMetaPatch = Partial<
  Pick<
    LinkItem,
    | 'title'
    | 'description'
    | 'image_url'
    | 'favicon'
    | 'status'
    | 'reading_minutes'
    | 'scrape_status'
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
  dropPosition: 'before' | 'after' | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onToggleSelect?: (
    linkId: string,
    opts: { shiftKey: boolean; groupId: string }
  ) => void;
  onFilterByTag?: (tag: string) => void;
  onEditLink?: (link: LinkItem) => void;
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

function isVideoUrl(url: string, ytVideoId: string | null): boolean {
  if (ytVideoId) return true;
  if (isYouTubeLink(url)) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('vimeo.com/') ||
    lower.includes('dailymotion.com/video') ||
    lower.includes('loom.com/share/') ||
    /\.(mp4|webm|mov)(\?|$)/i.test(lower)
  );
}

const MAX_ATTEMPTED_CACHE_SIZE = 500;
const attemptedScrapeKeys = new Set<string>();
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

const PREVIEW_OPEN_DELAY_MS = 180;
const TOUCH_LONG_PRESS_MS = 450;
const TOUCH_MOVE_CANCEL_PX = 10;
// Shared across cards: a preview closed less than this long ago makes the next
// card's preview open instantly, with no delay and no enter animation.
const PREVIEW_SKIP_DELAY_WINDOW_MS = 300;
let lastPreviewClosedAt = Number.NEGATIVE_INFINITY;

const MAX_CONCURRENT_BACKGROUND_TASKS = 2;
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 2500;
const MAX_RATE_LIMIT_BACKOFF_MS = 15000;
let activeBackgroundTaskCount = 0;
let queueBackoffUntil = 0;
let backoffPumpTimer: ReturnType<typeof setTimeout> | null = null;
const pendingBackgroundQueue: Array<{
  run: () => Promise<void>;
  isCancelled: () => boolean;
}> = [];

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return DEFAULT_RATE_LIMIT_BACKOFF_MS;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(
      MAX_RATE_LIMIT_BACKOFF_MS,
      Math.max(1000, Math.round(seconds * 1000))
    );
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return Math.min(MAX_RATE_LIMIT_BACKOFF_MS, Math.max(1000, delta));
    }
  }
  return DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function scheduleQueuePumpAfterBackoff(): void {
  const waitMs = queueBackoffUntil - Date.now();
  if (waitMs <= 0) {
    pumpBackgroundQueue();
    return;
  }
  if (backoffPumpTimer !== null) return;
  backoffPumpTimer = setTimeout(() => {
    backoffPumpTimer = null;
    pumpBackgroundQueue();
  }, waitMs);
}

function pumpBackgroundQueue(): void {
  if (Date.now() < queueBackoffUntil) {
    scheduleQueuePumpAfterBackoff();
    return;
  }
  while (
    activeBackgroundTaskCount < MAX_CONCURRENT_BACKGROUND_TASKS &&
    pendingBackgroundQueue.length > 0
  ) {
    if (Date.now() < queueBackoffUntil) {
      scheduleQueuePumpAfterBackoff();
      return;
    }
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

async function postJsonWithBackoff(
  endpoint: string,
  payload: Record<string, unknown>,
  signal: AbortSignal
): Promise<Response | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const backoffRemaining = queueBackoffUntil - Date.now();
    if (backoffRemaining > 0) {
      const ok = await abortableSleep(backoffRemaining, signal);
      if (!ok) return null;
    }
    if (signal.aborted) return null;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    if (res.status !== 429) {
      return res;
    }

    const delayMs = parseRetryAfterMs(res.headers.get('Retry-After'));
    queueBackoffUntil = Math.max(queueBackoffUntil, Date.now() + delayMs);
    if (attempt === 0) {
      const ok = await abortableSleep(delayMs, signal);
      if (!ok) return null;
    }
  }
  return null;
}

interface HoverPreviewRect {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
  placeAbove: boolean;
  instant: boolean;
}

export const TabCard = React.memo(function TabCard({
  link,
  groupId,
  density,
  isHighlighted,
  isSelected = false,
  isSelectionMode = false,
  activeTagFilter = null,
  dropPosition,
  onUpdateLinkMeta,
  onDelete,
  onToggleSelect,
  onFilterByTag,
  onEditLink,
  onDragOverLink,
  onDropOnLink,
}: TabCardProps) {
  const [faviconStage, setFaviconStage] = useState(0);
  const [coverImageFailed, setCoverImageFailed] = useState(false);
  const [coverScrapeRequested, setCoverScrapeRequested] = useState(false);
  const [resolvedDuration, setResolvedDuration] = useState<string | null>(
    link.video_duration ?? null
  );
  const [resolvedChannel, setResolvedChannel] = useState<string | null>(() =>
    resolveYouTubeChannelFromLink(link)
  );
  const lang = useLanguageStore((s) => s.lang);
  const t = useLanguageStore((s) => s.t);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const dndDropPosition = useWorkspaceDndLinkDropPosition(link.id);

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
  const setLinkWrapperRef = useCallback(
    (node: HTMLElement | null) => {
      rowRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef]
  );
  const hoverTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const pointerDownOnCardRef = useRef(false);
  const pointerCleanupRef = useRef<(() => void) | null>(null);
  const suppressNextClickRef = useRef(false);
  const openedByTouchRef = useRef(false);
  const [hoverState, setHoverState] = useState<{
    open: boolean;
    rect: HoverPreviewRect | null;
  }>({ open: false, rect: null });
  const previewCardId = `tab-link-preview-${link.id}`;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartPosRef.current = null;
  }, []);

  const dismissHoverPreview = useCallback(() => {
    clearHoverTimer();
    openedByTouchRef.current = false;
    setHoverState((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, [clearHoverTimer]);

  useEffect(() => {
    if (effectiveIsDragging) {
      clearLongPressTimer();
      dismissHoverPreview();
    }
  }, [effectiveIsDragging, clearLongPressTimer, dismissHoverPreview]);

  useEffect(() => {
    return () => {
      clearHoverTimer();
      clearLongPressTimer();
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
    };
  }, [clearHoverTimer, clearLongPressTimer]);

  const sortableStyle: React.CSSProperties = {
    touchAction: 'manipulation',
  };

  const faviconCandidates = useMemo(
    () => getFaviconCandidates(link.favicon, link.domain, link.url),
    [link.favicon, link.domain, link.url]
  );
  const originFaviconUrl = useMemo(
    () => resolveOriginFaviconUrl(link.url, link.domain),
    [link.url, link.domain]
  );
  const activeFaviconUrl = faviconCandidates[faviconStage] ?? '';
  const faviconFellBackToGoogle =
    faviconStage > 0 &&
    Boolean(activeFaviconUrl) &&
    isGoogleFaviconProxyUrl(activeFaviconUrl);

  const effectiveVideoDuration = link.video_duration || resolvedDuration;
  const effectiveChannelName =
    resolveYouTubeChannelFromLink(link) || resolvedChannel;
  const isYt = isYouTubeLink(link.url, link.domain);
  const ytVideoId = useMemo(
    () => extractYouTubeVideoIdFromUrl(link.url),
    [link.url]
  );
  const needsTitle = isPlaceholderLikeTitle(link.title, link.domain);
  const needsFavicon =
    !isYt &&
    faviconFellBackToGoogle &&
    (link.scrape_status !== 'ok' ||
      !link.favicon ||
      isGoogleFaviconProxyUrl(link.favicon) ||
      (Boolean(originFaviconUrl) && link.favicon !== originFaviconUrl));
  const needsVideoDuration =
    isVideoUrl(link.url, ytVideoId) && !effectiveVideoDuration;
  const needsYouTubeChannel = Boolean(ytVideoId) && !effectiveChannelName;
  const isPreviewOpen =
    hoverState.open && !effectiveIsDragging && hoverState.rect !== null;
  const previewPresence = useAnimatedPresence(isPreviewOpen, 140);
  // Skip hover cover scrape once metadata scrape has already succeeded (`scrape_status === 'ok'`).
  const wantsCoverScrape =
    coverScrapeRequested &&
    link.scrape_status !== 'ok' &&
    !link.image_url &&
    !ytVideoId;
  const wantsScrape =
    needsTitle ||
    needsFavicon ||
    needsVideoDuration ||
    needsYouTubeChannel ||
    wantsCoverScrape;
  const wantsTranslate =
    autoTranslateCjk && !needsTitle && shouldTranslateCJKTitle(link.title);

  const faviconStageRef = useRef(faviconStage);
  useEffect(() => {
    faviconStageRef.current = faviconStage;
  }, [faviconStage]);

  useEffect(() => {
    setFaviconStage(0);
  }, [link.favicon, link.url, link.domain]);

  useEffect(() => {
    setCoverImageFailed(false);
    setCoverScrapeRequested(false);
  }, [link.id, link.image_url, link.url]);

  useEffect(() => {
    if (
      isPreviewOpen &&
      link.scrape_status !== 'ok' &&
      !link.image_url &&
      !ytVideoId
    ) {
      setCoverScrapeRequested(true);
    }
  }, [isPreviewOpen, link.scrape_status, link.image_url, ytVideoId]);

  useEffect(() => {
    const scrapeKey = `${link.id}:${link.url}`;
    const translateKey = `${link.id}:${lang}:${link.title}`;
    const shouldRunScrape =
      wantsScrape && !hasAttemptedKey(attemptedScrapeKeys, scrapeKey);
    const shouldRunTranslate =
      wantsTranslate && !hasAttemptedKey(attemptedTranslateKeys, translateKey);

    if (!shouldRunScrape && !shouldRunTranslate) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let scrapeStarted = false;
    let scrapeFinished = false;
    let activeTranslateKey: string | null = null;
    let translateFinished = false;

    const runBatchedTranslation = async (titleToTranslate: string) => {
      if (signal.aborted || !autoTranslateCjk) return;
      const nextTranslateKey = `${link.id}:${lang}:${titleToTranslate}`;
      if (
        isPlaceholderLikeTitle(titleToTranslate, link.domain) ||
        !shouldTranslateCJKTitle(titleToTranslate) ||
        hasAttemptedKey(attemptedTranslateKeys, nextTranslateKey)
      ) {
        return;
      }

      activeTranslateKey = nextTranslateKey;
      markAttemptedKey(attemptedTranslateKeys, nextTranslateKey);
      try {
        const translated = await queueBatchCJKTranslation(titleToTranslate, {
          targetLang: lang,
          signal,
        });
        if (signal.aborted) {
          attemptedTranslateKeys.delete(nextTranslateKey);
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
          const safePatch = sanitizeLinkPatch({ title: cleanTranslated });
          if (safePatch.title && safePatch.title !== titleToTranslate) {
            onUpdateLinkMeta(link.id, { title: safePatch.title });
          }
        }
      } catch (err) {
        if (
          signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          attemptedTranslateKeys.delete(nextTranslateKey);
          return;
        }
        translateFinished = true;
      }
    };

    let cancelQueue: (() => void) | null = null;

    if (shouldRunScrape) {
      // Sequence metadata scrape before CJK translation to avoid concurrent title overwrites.
      cancelQueue = enqueueBackgroundTask(async () => {
        let currentTitle = link.title;

        if (!hasAttemptedKey(attemptedScrapeKeys, scrapeKey)) {
          scrapeStarted = true;
          markAttemptedKey(attemptedScrapeKeys, scrapeKey);
          try {
            const res = await postJsonWithBackoff(
              '/api/scrape',
              {
                url: link.url,
                targetLang: lang,
                translateCjk: autoTranslateCjk,
              },
              signal
            );
            if (signal.aborted) {
              attemptedScrapeKeys.delete(scrapeKey);
              return;
            }
            scrapeFinished = true;
            if (res?.ok) {
              const data = await res.json();
              if (signal.aborted) return;
              if (data?.metadata) {
                const rawPatch: TabCardMetaPatch = {};
                if (
                  (needsTitle ||
                    (autoTranslateCjk &&
                      shouldTranslateCJKTitle(currentTitle))) &&
                  data.metadata.title
                ) {
                  const resolvedTitle = String(data.metadata.title).trim();
                  if (
                    resolvedTitle &&
                    resolvedTitle !== currentTitle &&
                    (!isPlaceholderLikeTitle(resolvedTitle, link.domain) ||
                      !isPlaceholderLikeTitle(currentTitle, link.domain))
                  ) {
                    rawPatch.title = resolvedTitle;
                    currentTitle = resolvedTitle;
                  }
                }
                const scrapedFavicon = sanitizeFaviconUrl(
                  typeof data.metadata.favicon === 'string'
                    ? data.metadata.favicon.trim()
                    : '',
                  ''
                );
                if (
                  scrapedFavicon &&
                  !isGoogleFaviconProxyUrl(scrapedFavicon) &&
                  scrapedFavicon !== link.favicon &&
                  (!link.favicon ||
                    isGoogleFaviconProxyUrl(link.favicon) ||
                    faviconStageRef.current > 0 ||
                    link.scrape_status !== 'ok')
                ) {
                  rawPatch.favicon = scrapedFavicon;
                }
                if (!link.image_url && data.metadata.image_url) {
                  const safeImageUrl = sanitizeImageUrl(
                    String(data.metadata.image_url)
                  );
                  if (safeImageUrl) {
                    rawPatch.image_url = safeImageUrl;
                  }
                }
                if (
                  typeof data.metadata.description === 'string' &&
                  data.metadata.description.trim() &&
                  link.scrape_status !== 'ok' &&
                  data.metadata.scrape_status === 'ok' &&
                  data.metadata.description !== link.description
                ) {
                  rawPatch.description = data.metadata.description;
                }
                if (data.metadata.video_duration) {
                  const dur = String(data.metadata.video_duration);
                  setResolvedDuration(dur);
                  rawPatch.video_duration = dur;
                  if (typeof data.metadata.reading_minutes === 'number') {
                    rawPatch.reading_minutes = data.metadata.reading_minutes;
                  }
                } else if (
                  link.scrape_status !== 'ok' &&
                  data.metadata.scrape_status === 'ok' &&
                  typeof data.metadata.reading_minutes === 'number' &&
                  data.metadata.reading_minutes > 0 &&
                  link.reading_minutes <= 0
                ) {
                  rawPatch.reading_minutes = data.metadata.reading_minutes;
                }
                if (
                  link.scrape_status !== 'ok' &&
                  data.metadata.scrape_status === 'ok'
                ) {
                  rawPatch.scrape_status = 'ok';
                }
                if (ytVideoId) {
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
                      rawPatch.channel_name = scrapedChannel;
                    }
                    if (
                      typeof data.metadata.description === 'string' &&
                      data.metadata.description.trim() &&
                      data.metadata.description !== link.description
                    ) {
                      rawPatch.description = data.metadata.description;
                    }
                  }
                }
                if (Object.keys(rawPatch).length > 0) {
                  const safePatch = sanitizeLinkPatch(rawPatch);
                  if (
                    rawPatch.title !== undefined &&
                    !safePatch.title
                  ) {
                    delete safePatch.title;
                  }
                  if (Object.keys(safePatch).length > 0) {
                    onUpdateLinkMeta(link.id, safePatch as TabCardMetaPatch);
                  }
                }
              }
            }
          } catch (err) {
            if (
              signal.aborted ||
              (err instanceof Error && err.name === 'AbortError')
            ) {
              attemptedScrapeKeys.delete(scrapeKey);
              return;
            }
            scrapeFinished = true;
          }
        }

        await runBatchedTranslation(currentTitle);
      });
    } else if (shouldRunTranslate) {
      // Bypass the 2-slot scrape queue so concurrent CJK cards coalesce in queueBatchCJKTranslation.
      void runBatchedTranslation(link.title);
    }

    return () => {
      controller.abort();
      cancelQueue?.();
      if (scrapeStarted && !scrapeFinished) {
        attemptedScrapeKeys.delete(scrapeKey);
      }
      if (activeTranslateKey && !translateFinished) {
        attemptedTranslateKeys.delete(activeTranslateKey);
      }
    };
  }, [
    link.id,
    link.url,
    link.domain,
    link.title,
    link.favicon,
    link.image_url,
    link.channel_name,
    link.description,
    link.reading_minutes,
    link.scrape_status,
    lang,
    autoTranslateCjk,
    ytVideoId,
    needsTitle,
    wantsScrape,
    wantsTranslate,
    onUpdateLinkMeta,
  ]);

  const safeHref = useMemo(() => toHttpUrlOrEmpty(link.url), [link.url]);

  const updateHoverPosition = useCallback(
    (instant: boolean) => {
      if (effectiveIsDragging) return;
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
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
        Math.max(rect.width, 250),
        300,
        Math.max(200, viewportW - margin * 2)
      );
      const maxLeft = Math.max(margin, viewportW - cardWidth - margin);
      const clampedLeft = Math.min(Math.max(margin, rect.left), maxLeft);

      const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
      const spaceAbove = Math.max(0, rect.top - gap - margin);
      const placeAbove = spaceBelow < 280 && spaceAbove > spaceBelow;

      if (placeAbove) {
        const clampedBottom = Math.min(
          Math.max(margin, viewportH - rect.top + gap),
          Math.max(margin, viewportH - margin - 120)
        );
        const maxHeight = Math.max(
          120,
          Math.min(360, Math.floor(viewportH - clampedBottom - margin))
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
          Math.max(margin, viewportH - margin - 120)
        );
        const maxHeight = Math.max(
          120,
          Math.min(360, Math.floor(viewportH - clampedTop - margin))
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
    [effectiveIsDragging]
  );

  const scheduleHoverOpen = useCallback(() => {
    if (effectiveIsDragging) return;
    if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) {
      return;
    }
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
    openedByTouchRef.current = false;
    setHoverState((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, [clearHoverTimer, isPreviewOpen]);

  const handleLinkFocus = useCallback(() => {
    if (pointerDownOnCardRef.current || effectiveIsDragging) return;
    openedByTouchRef.current = false;
    scheduleHoverOpen();
  }, [effectiveIsDragging, scheduleHoverOpen]);

  const handleLinkBlur = useCallback(() => {
    handleMouseLeaveCard();
  }, [handleMouseLeaveCard]);

  const handleLinkPointerDown = useCallback(
    (e: React.PointerEvent<HTMLAnchorElement>) => {
      if (e.pointerType !== 'touch' || effectiveIsDragging) return;
      if (isPreviewOpen) return;
      clearLongPressTimer();
      suppressNextClickRef.current = false;
      touchStartPosRef.current = { x: e.clientX, y: e.clientY };
      if (typeof window === 'undefined') return;
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        touchStartPosRef.current = null;
        suppressNextClickRef.current = true;
        openedByTouchRef.current = true;
        updateHoverPosition(false);
      }, TOUCH_LONG_PRESS_MS);
    },
    [effectiveIsDragging, isPreviewOpen, clearLongPressTimer, updateHoverPosition]
  );

  const handleLinkPointerMove = useCallback(
    (e: React.PointerEvent<HTMLAnchorElement>) => {
      if (
        e.pointerType !== 'touch' ||
        longPressTimerRef.current === null ||
        !touchStartPosRef.current
      ) {
        return;
      }
      const dx = e.clientX - touchStartPosRef.current.x;
      const dy = e.clientY - touchStartPosRef.current.y;
      if (Math.hypot(dx, dy) > TOUCH_MOVE_CANCEL_PX) {
        clearLongPressTimer();
      }
    },
    [clearLongPressTimer]
  );

  const handleLinkPointerUpOrCancel = useCallback(
    (e: React.PointerEvent<HTMLAnchorElement>) => {
      if (e.pointerType !== 'touch') return;
      clearLongPressTimer();
    },
    [clearLongPressTimer]
  );

  const handleLinkClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (suppressNextClickRef.current) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClickRef.current = false;
        return;
      }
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

  const handleLinkContextMenu = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (openedByTouchRef.current || suppressNextClickRef.current) {
        e.preventDefault();
      }
    },
    []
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
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && rowRef.current?.contains(target)) {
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
    return () => {
      window.removeEventListener('scroll', dismissHoverPreview, true);
      window.removeEventListener('resize', dismissHoverPreview);
      window.removeEventListener('blur', dismissHoverPreview);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
    };
  }, [isPreviewOpen, dismissHoverPreview]);

  const cleanDomain = (link.domain || '').replace(/^www\./i, '');
  const domainLabel =
    isYt && effectiveChannelName ? effectiveChannelName : cleanDomain || link.domain;
  const readingEstimateText =
    effectiveVideoDuration ||
    (link.scrape_status === 'ok' && link.reading_minutes > 0
      ? t.board.readingEstimateLabel(link.reading_minutes)
      : null);

  const isReading = link.status === LinkStatus.READING;
  const isArchived = link.status === LinkStatus.ARCHIVED;
  const visibleTags = useMemo(() => getVisibleLinkTags(link.tags), [link.tags]);
  const displayedTags = visibleTags.slice(0, 3);
  const overflowTagCount = Math.max(0, visibleTags.length - displayedTags.length);
  const activeTagKey = normalizeTagFilterKey(activeTagFilter);
  const trimmedDescription = (link.description || '').trim();

  const handleToggleReading = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      dismissHoverPreview();
      onUpdateLinkMeta(link.id, {
        status: isReading ? LinkStatus.UNREAD : LinkStatus.READING,
      });
    },
    [dismissHoverPreview, isReading, link.id, onUpdateLinkMeta]
  );

  const handleToggleArchive = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      dismissHoverPreview();
      onUpdateLinkMeta(link.id, {
        status: isArchived ? LinkStatus.UNREAD : LinkStatus.ARCHIVED,
      });
    },
    [dismissHoverPreview, isArchived, link.id, onUpdateLinkMeta]
  );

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
    !effectiveIsDragging && !isHighlighted && !isPreviewOpen
      ? density === 'compact'
        ? 'tf-card-cv-compact'
        : 'tf-card-cv'
      : '';

  const statusBadge = isReading ? (
    <span
      data-testid={`link-status-badge-${link.id}`}
      className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-[var(--tf-accent-soft)] border border-[var(--tf-accent)]/40 text-[var(--tf-accent-text)] text-[11px] font-semibold leading-none shrink-0"
    >
      {t.filters.readingBadge}
    </span>
  ) : isArchived ? (
    <span
      data-testid={`link-status-badge-${link.id}`}
      className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-[var(--tf-surface)] border border-[var(--tf-border-control)] text-[var(--tf-text-muted)] text-[11px] font-medium leading-none shrink-0"
    >
      {t.filters.archivedBadge}
    </span>
  ) : null;

  const noteIndicator = trimmedDescription ? (
    <span
      data-testid={`link-note-indicator-${link.id}`}
      title={trimmedDescription.slice(0, 160)}
      aria-label={t.editModal.descriptionLabel}
      className="inline-flex items-center text-[var(--tf-text-muted)] shrink-0"
    >
      <FileText className="w-3 h-3 opacity-80" aria-hidden="true" />
    </span>
  ) : null;

  const handleActionButtonMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      dismissHoverPreview();
    },
    [dismissHoverPreview]
  );

  const handleActionButtonMouseLeave = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (
        e.relatedTarget instanceof Node &&
        rowRef.current?.contains(e.relatedTarget)
      ) {
        scheduleHoverOpen();
      }
    },
    [scheduleHoverOpen]
  );

  const quickActionsStrip = (
    <div
      className={`flex items-center gap-0.5 shrink-0 md:absolute md:right-8 ${
        density === 'compact'
          ? 'md:top-1/2 md:-translate-y-1/2'
          : 'md:top-1.5'
      } md:z-10 md:px-0.5 md:rounded-[var(--tf-radius-sm)] md:border md:border-[var(--tf-border)] md:bg-[var(--tf-elevated)] md:shadow-sm md:opacity-0 md:pointer-events-none md:group-hover:opacity-100 md:group-hover:pointer-events-auto md:group-focus-within:opacity-100 md:group-focus-within:pointer-events-auto touch:static touch:translate-y-0 touch:px-0 touch:border-0 touch:bg-transparent touch:shadow-none touch:opacity-100 touch:pointer-events-auto transition-opacity duration-150 ease-out`}
    >
      <button
        type="button"
        data-testid={`toggle-reading-btn-${link.id}`}
        aria-pressed={isReading}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onMouseEnter={handleActionButtonMouseEnter}
        onMouseLeave={handleActionButtonMouseLeave}
        onClick={handleToggleReading}
        aria-label={t.filters.statusCycleAria(
          link.title,
          isReading
            ? t.filters.reading
            : isArchived
            ? t.filters.archived
            : t.filters.unread
        )}
        title={isReading ? t.filters.markUnread : t.filters.markReading}
        className={`min-w-[44px] min-h-[44px] -my-1.5 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-1.5 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press ${
          isReading
            ? 'text-[var(--tf-accent-text)] bg-[var(--tf-accent-soft)] hover:bg-[var(--tf-accent-soft-hover)]'
            : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
        }`}
      >
        <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      <button
        type="button"
        data-testid={`toggle-archive-btn-${link.id}`}
        aria-pressed={isArchived}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onMouseEnter={handleActionButtonMouseEnter}
        onMouseLeave={handleActionButtonMouseLeave}
        onClick={handleToggleArchive}
        aria-label={isArchived ? t.filters.unarchiveTab : t.filters.archiveTab}
        title={isArchived ? t.filters.unarchiveTab : t.filters.archiveTab}
        className="min-w-[44px] min-h-[44px] -my-1.5 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-1.5 inline-flex items-center justify-center text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press"
      >
        {isArchived ? (
          <ArchiveRestore className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <Archive className="w-3.5 h-3.5" aria-hidden="true" />
        )}
      </button>

      {onEditLink && (
        <button
          type="button"
          data-testid={`edit-link-btn-${link.id}`}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onMouseEnter={handleActionButtonMouseEnter}
          onMouseLeave={handleActionButtonMouseLeave}
          onClick={(e) => {
            e.stopPropagation();
            dismissHoverPreview();
            onEditLink(link);
          }}
          aria-label={t.editModal.editLinkAria(link.title)}
          title={t.editModal.editLinkTitle}
          className="min-w-[44px] min-h-[44px] -my-1.5 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-1.5 inline-flex items-center justify-center text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press"
        >
          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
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
          if (openedByTouchRef.current || suppressNextClickRef.current) {
            return;
          }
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
        onDragStart={(e) => {
          e.preventDefault();
          clearLongPressTimer();
          dismissHoverPreview();
        }}
        onDragOver={(e) => onDragOverLink(e, link, groupId)}
        onDrop={(e) => onDropOnLink(e, link, groupId)}
        onMouseEnter={scheduleHoverOpen}
        onMouseLeave={handleMouseLeaveCard}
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
              ? 'px-2 py-1.5'
              : 'px-2.5 py-2 flex flex-col gap-1'
          }
        >
          <div
            className={
              density === 'compact'
                ? 'flex items-center justify-between gap-1 md:gap-1.5'
                : 'flex items-start justify-between gap-1 md:gap-1.5'
            }
          >
            {isSelectionMode && onToggleSelect ? (
              <button
                type="button"
                role="checkbox"
                aria-checked={isSelected}
                aria-label={t.bulk.selectCardAria(link.title)}
                data-testid={`select-link-checkbox-${link.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  dismissHoverPreview();
                  onToggleSelect(link.id, { shiftKey: e.shiftKey, groupId });
                }}
                className={`min-w-[44px] min-h-[44px] -ml-2 -my-1.5 md:min-w-0 md:min-h-0 md:w-5 md:h-[var(--tf-ctl-sm)] md:-ml-1 md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-ml-2 touch:-my-1.5 ${
                  density === 'compact' ? '' : 'md:mt-0.5 touch:mt-0'
                } inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 tf-press`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-[var(--tf-radius-xs)] border inline-flex items-center justify-center transition-colors duration-150 ${
                    isSelected
                      ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-[var(--tf-accent-fg)]'
                      : 'border-[var(--tf-border-strong)] bg-[var(--tf-card)] text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[2.75]" />
                </span>
              </button>
            ) : (
              <button
                ref={setActivatorNodeRef}
                type="button"
                {...attributes}
                {...listeners}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  dismissHoverPreview();
                  listeners?.onMouseDown?.(e);
                }}
                onTouchStart={(e) => {
                  clearLongPressTimer();
                  dismissHoverPreview();
                  listeners?.onTouchStart?.(e);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  listeners?.onKeyDown?.(e);
                }}
                aria-label={t.board.dragLinkAria(link.title)}
                className={`min-w-[44px] min-h-[44px] -ml-2 -my-1.5 md:min-w-0 md:min-h-0 md:w-5 md:h-[var(--tf-ctl-sm)] md:-ml-1 md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-ml-2 touch:-my-1.5 ${
                  density === 'compact' ? '' : 'md:mt-0.5 touch:mt-0'
                } inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] touch-none text-[var(--tf-text-muted)] opacity-80 group-hover:opacity-100 hover:text-[var(--tf-text)] focus-visible:opacity-100 transition-opacity duration-150 ease-out shrink-0 cursor-grab active:cursor-grabbing`}
              >
                <GripVertical className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}

            <div
              className={`relative w-4 h-4 ${
                density === 'compact' ? '' : 'mt-3 md:mt-[3px] touch:mt-3'
              } flex items-center justify-center shrink-0`}
            >
              <span
                data-testid="link-favicon-slot"
                className="w-4 h-4 flex items-center justify-center shrink-0"
              >
                {activeFaviconUrl ? (
                  <img
                    src={activeFaviconUrl}
                    alt=""
                    width={14}
                    height={14}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    onError={() => {
                      setFaviconStage((prev) =>
                        prev < faviconCandidates.length ? prev + 1 : prev
                      );
                    }}
                    className="w-3.5 h-3.5 rounded-[var(--tf-radius-xs)] object-contain"
                  />
                ) : (
                  <Globe
                    className="w-3.5 h-3.5 text-[var(--tf-text-muted)]"
                    aria-hidden="true"
                  />
                )}
              </span>

              {!isSelectionMode && onToggleSelect && (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isSelected}
                  aria-label={t.bulk.selectCardAria(link.title)}
                  data-testid={`select-link-checkbox-${link.id}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onMouseEnter={handleActionButtonMouseEnter}
                  onMouseLeave={handleActionButtonMouseLeave}
                  onClick={(e) => {
                    e.stopPropagation();
                    dismissHoverPreview();
                    onToggleSelect(link.id, { shiftKey: e.shiftKey, groupId });
                  }}
                  className="hidden md:inline-flex touch:hidden absolute -inset-1 items-center justify-center rounded-[var(--tf-radius-xs)] bg-[var(--tf-card)] opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto transition-opacity duration-150 tf-press"
                >
                  <span
                    aria-hidden="true"
                    className="w-4 h-4 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border-strong)] hover:border-[var(--tf-accent)] bg-[var(--tf-card)] inline-flex items-center justify-center"
                  />
                </button>
              )}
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
              onBlur={handleLinkBlur}
              onPointerDown={handleLinkPointerDown}
              onPointerMove={handleLinkPointerMove}
              onPointerUp={handleLinkPointerUpOrCancel}
              onPointerCancel={handleLinkPointerUpOrCancel}
              onTouchCancel={clearLongPressTimer}
              onClick={handleLinkClick}
              onContextMenu={handleLinkContextMenu}
              className={`flex ${
                density === 'compact'
                  ? 'items-center gap-1.5 min-h-[44px] -my-1.5 md:min-h-0 md:my-0 touch:min-h-[44px] touch:-my-1.5'
                  : 'items-center gap-1.5 min-h-[44px] -my-1.5 py-1.5 md:items-start md:min-h-0 md:my-0 md:py-0 touch:items-center touch:min-h-[44px] touch:-my-1.5 touch:py-1.5'
              } min-w-0 flex-1 pl-1 rounded-[var(--tf-radius-sm)] focus-visible:underline`}
            >
              <div className="min-w-0 flex-1">
                <h3
                  className={
                    density === 'compact'
                      ? 'tf-text-sm font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] transition-colors duration-150 ease-out truncate'
                      : 'tf-text-sm font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] transition-colors duration-150 ease-out line-clamp-2 text-pretty [overflow-wrap:anywhere]'
                  }
                >
                  {link.title}
                </h3>
              </div>
              {density === 'compact' && (statusBadge || noteIndicator) && (
                <span className="inline-flex items-center gap-1 shrink-0">
                  {statusBadge}
                  {noteIndicator}
                </span>
              )}
            </a>

            <div className="flex items-center shrink-0">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onMouseEnter={handleActionButtonMouseEnter}
                onMouseLeave={handleActionButtonMouseLeave}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(link.id);
                }}
                aria-label={t.board.deleteLinkAria(link.title)}
                className="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:-mr-1 md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-mr-2 touch:-my-1.5 inline-flex items-center justify-center text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {density !== 'compact' ? (
            <>
              <div className="pl-10 md:pl-6 touch:pl-10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span
                    data-testid="link-domain-pill"
                    title={domainLabel}
                    className="tf-text-sm text-[var(--tf-text-muted)] truncate min-w-0"
                  >
                    {domainLabel}
                  </span>
                  {statusBadge}
                  {noteIndicator}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {readingEstimateText && (
                    <span
                      data-testid="link-reading-estimate"
                      className="inline-flex items-center gap-1 tf-text-sm tf-tabular text-[var(--tf-text-muted)] shrink-0"
                    >
                      <Clock
                        className="w-3 h-3 opacity-80 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{readingEstimateText}</span>
                    </span>
                  )}
                  {quickActionsStrip}
                </div>
              </div>

              {displayedTags.length > 0 && (
                <div
                  data-testid={`link-tags-row-${link.id}`}
                  className="pl-10 md:pl-6 touch:pl-10 flex flex-wrap items-center gap-1 pt-0.5"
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
                        onMouseLeave={handleActionButtonMouseLeave}
                        onClick={(e) => {
                          e.stopPropagation();
                          dismissHoverPreview();
                          onFilterByTag?.(tag);
                        }}
                        className="inline-flex items-center min-h-[44px] -my-2.5 md:min-h-0 md:my-0 touch:min-h-[44px] touch:-my-2.5 max-w-full rounded-[var(--tf-radius-xs)] tf-press"
                      >
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-[var(--tf-radius-xs)] border text-[11px] font-medium leading-tight max-w-[120px] truncate transition-colors duration-150 ${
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
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-[var(--tf-radius-xs)] text-[11px] font-medium text-[var(--tf-text-muted)] tf-tabular leading-tight">
                      +{overflowTagCount}
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-end gap-0.5 pt-1 md:pt-0 md:contents touch:flex touch:pt-1">
              {quickActionsStrip}
            </div>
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
        !effectiveIsDragging &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            id={previewCardId}
            role="tooltip"
            data-testid="chrome-tab-hover-card"
            data-state={previewPresence.dataState}
            onAnimationEnd={previewPresence.handleAnimationEnd}
            style={{
              position: 'fixed',
              left: `${hoverState.rect.left}px`,
              ...(hoverState.rect.placeAbove
                ? { bottom: `${hoverState.rect.bottom}px` }
                : { top: `${hoverState.rect.top}px` }),
              width: `${hoverState.rect.width}px`,
              maxHeight: `${hoverState.rect.maxHeight}px`,
            }}
            className={`z-[120] pointer-events-none flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop overflow-hidden ${
              previewPresence.isClosing
                ? hoverState.rect.placeAbove
                  ? 'tf-pop-out origin-bottom'
                  : 'tf-pop-out origin-top'
                : hoverState.rect.instant
                ? ''
                : hoverState.rect.placeAbove
                ? 'tf-pop-in origin-bottom'
                : 'tf-pop-in origin-top'
            }`}
          >
            <div className="px-3.5 py-2.5 shrink-0">
              <div className="flex items-start justify-between gap-2">
                <p className="tf-text-body font-semibold text-[var(--tf-text)] whitespace-normal break-words line-clamp-4 min-w-0">
                  {link.title}
                </p>
                {statusBadge}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 tf-text-sm text-[var(--tf-text-muted)]">
                <span className="truncate">
                  {isYt && effectiveChannelName
                    ? `${cleanDomain || 'youtube.com'} · ${effectiveChannelName}`
                    : cleanDomain || link.domain}
                </span>
                {readingEstimateText && (
                  <span className="tf-tabular shrink-0">
                    {readingEstimateText}
                  </span>
                )}
              </div>

              {trimmedDescription && (
                <p
                  data-testid="hover-preview-note"
                  className="mt-1.5 tf-text-sm text-[var(--tf-text-secondary)] leading-snug line-clamp-2 break-words"
                >
                  {trimmedDescription}
                </p>
              )}

              {displayedTags.length > 0 && (
                <div
                  data-testid="hover-preview-tags"
                  className="mt-2 flex flex-wrap items-center gap-1"
                >
                  {displayedTags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center px-1.5 py-0.5 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[11px] font-medium text-[var(--tf-text-secondary)] leading-tight max-w-[130px] truncate"
                    >
                      #{tag}
                    </span>
                  ))}
                  {overflowTagCount > 0 && (
                    <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium text-[var(--tf-text-muted)] tf-tabular leading-tight">
                      +{overflowTagCount}
                    </span>
                  )}
                </div>
              )}
            </div>

            {activePreviewImageUrl && (
              <div
                data-testid="link-og-cover"
                className="relative w-full min-h-0 flex-1 max-h-32 sm:max-h-36 bg-[var(--tf-surface)] border-t border-[var(--tf-border)] overflow-hidden"
              >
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
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
});
