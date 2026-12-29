'use client';

import { create } from 'zustand';
import {
  LinkItem,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  ScrapedMetadata,
} from '../lib/types';
import {
  clampHttpStatus,
  extractYouTubeVideoIdFromUrl,
  isPlaceholderLikeTitle,
  normalizeLinkUrlKey,
  sanitizeChannelName,
  sanitizeFaviconUrl,
  sanitizeImageUrl,
  sanitizeLinkDescription,
  sanitizeLinkTitle,
  sanitizeOriginalTitle,
  sanitizeVideoDuration,
} from '../lib/kanban-rules';
import { isGoogleFaviconProxyUrl } from '../lib/tab-ui-helpers';
import { clampReadingMinutes } from '../lib/cloud-sync';
import { loadFirebase } from '../lib/firebase-loader';
import { useLanguageStore } from './useLanguageStore';
import { useLinkStore } from './useLinkStore';
import {
  fetchScrapedMetadata,
  writeVideoMetaCacheBatch,
} from './link-store-helpers';

const BATCH_SIZE = 5;
const MAX_CONCURRENT_BATCHES = 2;
const MAX_429_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1400;

export interface EnrichmentProgress {
  done: number;
  total: number;
}

interface EnrichmentStoreState {
  progress: EnrichmentProgress | null;
  enqueueLinksForEnrichment: (links: readonly LinkItem[]) => void;
  enrichLinkCoverOnHover: (link: LinkItem) => Promise<void>;
  cancelEnrichment: () => void;
  resetEnrichmentTracking: () => void;
}

interface QueuedEntry {
  linkId: string;
  url: string;
  attemptKey: string;
}

type BatchFetchResult =
  | {
      ok: true;
      results: Array<{ url: string; metadata: ScrapedMetadata | null }>;
    }
  | { ok: false };

const attemptedTitleKeys = new Set<string>();
const attemptedCoverKeys = new Set<string>();
const queuedByLinkId = new Map<string, QueuedEntry>();
const pendingQueue: QueuedEntry[] = [];
const activeControllers = new Set<AbortController>();
const activeBatchKeysByController = new Map<AbortController, string[]>();
const activeCoverKeysByController = new Map<AbortController, string>();
let activeBatchWorkers = 0;
let batchSessionToken = 0;
let totalScheduledInRun = 0;
let completedInRun = 0;

function makeAttemptKey(link: LinkItem): string {
  return `${link.id}::${normalizeLinkUrlKey(link.url) || link.url}`;
}

export function linkNeedsBackgroundEnrichment(link: LinkItem): boolean {
  if (!link?.url) return false;
  const ytId = extractYouTubeVideoIdFromUrl(link.url);
  if (ytId && (!link.video_duration || !link.channel_name)) {
    return true;
  }
  if (isPlaceholderLikeTitle(link.title, link.domain)) {
    return true;
  }
  if (!link.favicon || isGoogleFaviconProxyUrl(link.favicon)) {
    return true;
  }
  return false;
}

function buildMetadataPatch(
  currentLink: LinkItem,
  metadata: ScrapedMetadata
): Partial<LinkItem> | null {
  const patch: Partial<LinkItem> = {};
  const nextTitle =
    metadata.title && !isPlaceholderLikeTitle(metadata.title, currentLink.domain)
      ? sanitizeLinkTitle(metadata.title, currentLink.title, MAX_LINK_TITLE_LENGTH)
      : '';

  if (
    nextTitle &&
    isPlaceholderLikeTitle(currentLink.title, currentLink.domain) &&
    nextTitle !== currentLink.title
  ) {
    patch.title = nextTitle;
    const orig = sanitizeOriginalTitle(metadata.original_title);
    if (orig) {
      patch.original_title = orig;
    }
  } else if (
    !currentLink.original_title &&
    metadata.original_title
  ) {
    const orig = sanitizeOriginalTitle(metadata.original_title);
    if (orig) {
      patch.original_title = orig;
    }
  }

  if (
    (!currentLink.description ||
      currentLink.description.startsWith('Saved link from ') ||
      currentLink.description.startsWith('Saved web reference from ') ||
      currentLink.description.startsWith('YouTube video clip (')) &&
    typeof metadata.description === 'string' &&
    metadata.description.trim()
  ) {
    patch.description = sanitizeLinkDescription(
      metadata.description,
      MAX_LINK_DESCRIPTION_LENGTH
    );
  }

  const nextImage = metadata.image_url ? sanitizeImageUrl(metadata.image_url) : null;
  if (!currentLink.image_url && nextImage) {
    patch.image_url = nextImage;
  }

  const nextFavicon = sanitizeFaviconUrl(metadata.favicon, '');
  if (
    nextFavicon &&
    !isGoogleFaviconProxyUrl(nextFavicon) &&
    (!currentLink.favicon || isGoogleFaviconProxyUrl(currentLink.favicon))
  ) {
    patch.favicon = nextFavicon;
  }

  const nextDuration = sanitizeVideoDuration(metadata.video_duration);
  if (!currentLink.video_duration && nextDuration) {
    patch.video_duration = nextDuration;
  }

  const nextChannel = sanitizeChannelName(metadata.channel_name);
  if (!currentLink.channel_name && nextChannel) {
    patch.channel_name = nextChannel;
  }

  const nextMinutes = clampReadingMinutes(metadata.reading_minutes);
  if (currentLink.reading_minutes <= 0 && nextMinutes > 0) {
    patch.reading_minutes = nextMinutes;
  }

  const nextHttpStatus = clampHttpStatus(metadata.http_status);
  if (metadata.scrape_status === 'ok' && currentLink.scrape_status !== 'ok') {
    patch.scrape_status = 'ok';
    patch.http_status = nextHttpStatus;
  } else if (
    metadata.scrape_status === 'degraded' &&
    nextHttpStatus !== null &&
    currentLink.http_status !== nextHttpStatus
  ) {
    patch.scrape_status = 'degraded';
    patch.http_status = nextHttpStatus;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

async function fetchBatchWithRetry(
  urls: string[],
  signal: AbortSignal
): Promise<BatchFetchResult> {
  const targetLang = useLanguageStore.getState().lang;
  const translateCjk = useLinkStore.getState().autoTranslateCjk;

  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
    if (signal.aborted) return { ok: false };
    const res = await fetch('/api/scrape/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, targetLang, translateCjk }),
      signal,
    });

    if (res.status === 429 && attempt < MAX_429_RETRIES) {
      const delayMs = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delayMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
      continue;
    }

    if (!res.ok) {
      return { ok: false };
    }

    const payload = (await res.json()) as {
      results?: Array<{ url: string; metadata: ScrapedMetadata | null }>;
    };
    return {
      ok: true,
      results: Array.isArray(payload.results) ? payload.results : [],
    };
  }

  return { ok: false };
}

async function applyEnrichedBatchToStore(
  entries: ReadonlyArray<{ linkId: string; metadata: ScrapedMetadata }>,
  expectedUid: string | undefined,
  expectedToken: number
): Promise<void> {
  if (entries.length === 0) return;
  if (expectedToken !== batchSessionToken) return;
  const storeState = useLinkStore.getState();
  if (storeState.authUser?.uid !== expectedUid) return;

  const linkById = new Map(storeState.links.map((l) => [l.id, l]));
  const patchesById = new Map<string, Partial<LinkItem>>();
  const videoMetaLinks: LinkItem[] = [];
  const nowIso = new Date().toISOString();

  for (const { linkId, metadata } of entries) {
    const current = linkById.get(linkId);
    if (!current) continue;
    const patch = buildMetadataPatch(current, metadata);
    if (!patch) continue;
    const fullPatch: Partial<LinkItem> = { ...patch, updated_at: nowIso };
    patchesById.set(linkId, fullPatch);
    if (patch.video_duration || patch.channel_name) {
      videoMetaLinks.push({ ...current, ...fullPatch });
    }
  }

  if (patchesById.size === 0) return;

  let applied = false;
  useLinkStore.setState((curr) => {
    if (
      expectedToken !== batchSessionToken ||
      curr.authUser?.uid !== expectedUid
    ) {
      return curr;
    }
    applied = true;
    return {
      links: curr.links.map((item) => {
        const patch = patchesById.get(item.id);
        return patch ? { ...item, ...patch } : item;
      }),
    };
  });

  if (!applied) return;

  if (videoMetaLinks.length > 0) {
    writeVideoMetaCacheBatch(videoMetaLinks);
  }

  if (expectedUid) {
    try {
      const fb = await loadFirebase();
      if (
        expectedToken !== batchSessionToken ||
        useLinkStore.getState().authUser?.uid !== expectedUid
      ) {
        return;
      }
      await fb.batchUpdateLinksInFirestore(
        expectedUid,
        Array.from(patchesById.entries()).map(([id, patch]) => ({
          id,
          patch,
        }))
      );
    } catch (error) {
      console.warn('Background enrichment cloud batch sync skipped:', error);
    }
  }
}

function updateProgressUi() {
  if (pendingQueue.length === 0 && activeBatchWorkers === 0) {
    totalScheduledInRun = 0;
    completedInRun = 0;
    useEnrichmentStore.setState({ progress: null });
    return;
  }
  if (!useLinkStore.getState().isOnline && activeBatchWorkers === 0) {
    useEnrichmentStore.setState({ progress: null });
    return;
  }
  useEnrichmentStore.setState({
    progress: {
      done: Math.min(completedInRun, totalScheduledInRun),
      total: totalScheduledInRun,
    },
  });
}

function pumpEnrichmentQueue() {
  if (typeof window === 'undefined') return;
  if (!useLinkStore.getState().isOnline) return;

  while (
    activeBatchWorkers < MAX_CONCURRENT_BATCHES &&
    pendingQueue.length > 0
  ) {
    const batch = pendingQueue.splice(0, BATCH_SIZE);
    const batchAttemptKeys: string[] = [];
    for (const item of batch) {
      queuedByLinkId.delete(item.linkId);
      attemptedTitleKeys.add(item.attemptKey);
      batchAttemptKeys.push(item.attemptKey);
    }

    const token = batchSessionToken;
    const expectedUid = useLinkStore.getState().authUser?.uid;
    const controller = new AbortController();
    activeControllers.add(controller);
    activeBatchKeysByController.set(controller, batchAttemptKeys);
    activeBatchWorkers += 1;
    updateProgressUi();

    const releaseAttemptKeys = () => {
      if (token !== batchSessionToken) return;
      for (const key of batchAttemptKeys) {
        attemptedTitleKeys.delete(key);
      }
    };

    void (async () => {
      try {
        const fetched = await fetchBatchWithRetry(
          batch.map((b) => b.url),
          controller.signal
        );
        if (controller.signal.aborted || token !== batchSessionToken) {
          releaseAttemptKeys();
          return;
        }
        if (!fetched.ok) {
          releaseAttemptKeys();
          return;
        }
        activeBatchKeysByController.delete(controller);

        const byUrl = new Map(
          fetched.results.map((r) => [r.url.trim(), r.metadata])
        );
        const updates: Array<{ linkId: string; metadata: ScrapedMetadata }> = [];
        for (const item of batch) {
          const meta = byUrl.get(item.url.trim());
          if (meta) {
            updates.push({ linkId: item.linkId, metadata: meta });
          }
        }
        await applyEnrichedBatchToStore(updates, expectedUid, token);
      } catch {
        // Ignore network / abort errors during passive background enrichment,
        // releasing attempt keys so transient failures remain retryable.
        releaseAttemptKeys();
      } finally {
        activeControllers.delete(controller);
        activeBatchKeysByController.delete(controller);
        if (token === batchSessionToken) {
          activeBatchWorkers = Math.max(0, activeBatchWorkers - 1);
          completedInRun += batch.length;
          updateProgressUi();
          if (pendingQueue.length > 0) {
            pumpEnrichmentQueue();
          }
        }
      }
    })();
  }
}

export const useEnrichmentStore = create<EnrichmentStoreState>(() => ({
  progress: null,

  enqueueLinksForEnrichment: (links) => {
    if (typeof window === 'undefined') return;
    let added = 0;
    for (const link of links) {
      if (!linkNeedsBackgroundEnrichment(link)) continue;
      const attemptKey = makeAttemptKey(link);
      if (attemptedTitleKeys.has(attemptKey) || queuedByLinkId.has(link.id)) {
        continue;
      }
      const entry: QueuedEntry = {
        linkId: link.id,
        url: link.url,
        attemptKey,
      };
      queuedByLinkId.set(link.id, entry);
      pendingQueue.push(entry);
      added += 1;
    }

    if (added > 0) {
      totalScheduledInRun += added;
      updateProgressUi();
      pumpEnrichmentQueue();
    }
  },

  enrichLinkCoverOnHover: async (link) => {
    if (typeof window === 'undefined' || !useLinkStore.getState().isOnline) {
      return;
    }
    if (link.image_url) return;
    const coverKey = makeAttemptKey(link);
    if (attemptedCoverKeys.has(coverKey)) return;
    attemptedCoverKeys.add(coverKey);

    const token = batchSessionToken;
    const expectedUid = useLinkStore.getState().authUser?.uid;
    const controller = new AbortController();
    activeControllers.add(controller);
    activeCoverKeysByController.set(controller, coverKey);
    try {
      const translateCjk = useLinkStore.getState().autoTranslateCjk;
      const metadata = await fetchScrapedMetadata(link.url, {
        signal: controller.signal,
        translateCjk,
      });
      if (controller.signal.aborted || token !== batchSessionToken || !metadata) {
        if (token === batchSessionToken) {
          attemptedCoverKeys.delete(coverKey);
        }
        return;
      }
      activeCoverKeysByController.delete(controller);
      await applyEnrichedBatchToStore(
        [{ linkId: link.id, metadata }],
        expectedUid,
        token
      );
    } catch {
      if (token === batchSessionToken) {
        attemptedCoverKeys.delete(coverKey);
      }
    } finally {
      activeControllers.delete(controller);
      activeCoverKeysByController.delete(controller);
    }
  },

  cancelEnrichment: () => {
    batchSessionToken += 1;
    pendingQueue.length = 0;
    queuedByLinkId.clear();
    for (const keys of activeBatchKeysByController.values()) {
      for (const key of keys) {
        attemptedTitleKeys.delete(key);
      }
    }
    activeBatchKeysByController.clear();
    for (const key of activeCoverKeysByController.values()) {
      attemptedCoverKeys.delete(key);
    }
    activeCoverKeysByController.clear();
    for (const ctrl of Array.from(activeControllers)) {
      ctrl.abort();
    }
    activeControllers.clear();
    activeBatchWorkers = 0;
    totalScheduledInRun = 0;
    completedInRun = 0;
    useEnrichmentStore.setState({ progress: null });
  },

  resetEnrichmentTracking: () => {
    attemptedTitleKeys.clear();
    attemptedCoverKeys.clear();
    useEnrichmentStore.getState().cancelEnrichment();
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (pendingQueue.length > 0) {
      pumpEnrichmentQueue();
    }
  });
}
