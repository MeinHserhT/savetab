'use client';

import { useLanguageStore } from './useLanguageStore';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  ScrapedMetadata,
  TabGroupColor,
} from '../lib/types';
import {
  MAX_FOLDER_NAME_BYTES,
  computeSparseOrderIndex,
  consolidateLinksAcrossGroups,
  createRandomSuffix,
  extractYouTubeVideoIdFromUrl,
  isLinkStatus,
  normalizeLinkUrlKey,
  sanitizeChannelName,
  sanitizeFaviconUrl,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  sanitizeImageUrl,
  sanitizeLinkDescription,
  sanitizeLinkTags,
  sanitizeLinkTitle,
  sanitizeVideoDuration,
  truncateUtf8,
} from '../lib/kanban-rules';
import {
  pickNextTabGroupColor,
  resolveOriginFaviconUrl,
} from '../lib/tab-ui-helpers';
import {
  GUEST_WORKSPACE_KEY,
  KeyValueStorage,
  WORKSPACE_CACHE_KEY_PREFIX,
  WorkspaceLoad,
  clearWorkspaceFromIndexedDB,
  isGuestWorkspaceStorageKey,
  loadWorkspaceWithMigration,
  saveWorkspaceSyncFallback,
  saveWorkspaceWithFallback,
  serializeWorkspaceData,
} from '../lib/workspace-storage';

export const CLIENT_SCRAPE_TIMEOUT_MS = 10_000;
export const VIDEO_META_STORAGE_KEY = 'tabflow_video_meta_v1';
export const MAX_VIDEO_META_ENTRIES = 300;
export const CARD_DENSITY_STORAGE_KEY = 'tabflow_card_density';
export const AUTO_TRANSLATE_CJK_STORAGE_KEY = 'tabflow_auto_translate_cjk';
export const PERSIST_DEBOUNCE_MS = 400;

export const storeErr = () => useLanguageStore.getState().t.storeErrors;
export const defaultSavedGroupName = () =>
  useLanguageStore.getState().t.board.defaultSavedGroupName;

export function getBrowserStorage(): KeyValueStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function signedInCacheKey(uid: string): string {
  return `${WORKSPACE_CACHE_KEY_PREFIX}${uid}`;
}

export function removeSignedInCache(uid: string): void {
  if (typeof window === 'undefined') return;
  const key = signedInCacheKey(uid);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was cached either.
  }
  void clearWorkspaceFromIndexedDB(key).catch(() => {});
}

export function makeUniqueId(prefix: string, index = 0): string {
  return `${prefix}-${Date.now()}-${index}-${createRandomSuffix()}`;
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export interface FetchScrapedMetadataOptions {
  signal?: AbortSignal;
  translateCjk?: boolean;
  bypassCache?: boolean;
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    'aborted' in value &&
    typeof (value as AbortSignal).addEventListener === 'function'
  );
}

export async function fetchScrapedMetadata(
  url: string,
  signalOrOptions?: AbortSignal | FetchScrapedMetadataOptions,
  optionsOrTranslateCjk?:
    | boolean
    | Pick<FetchScrapedMetadataOptions, 'translateCjk' | 'bypassCache'>
): Promise<ScrapedMetadata | null> {
  const userSignal = isAbortSignal(signalOrOptions)
    ? signalOrOptions
    : signalOrOptions?.signal;
  const translateCjk =
    typeof optionsOrTranslateCjk === 'boolean'
      ? optionsOrTranslateCjk
      : typeof optionsOrTranslateCjk === 'object' && optionsOrTranslateCjk !== null
      ? optionsOrTranslateCjk.translateCjk
      : !isAbortSignal(signalOrOptions)
      ? signalOrOptions?.translateCjk
      : undefined;
  const bypassCache =
    typeof optionsOrTranslateCjk === 'object' && optionsOrTranslateCjk !== null
      ? optionsOrTranslateCjk.bypassCache
      : !isAbortSignal(signalOrOptions)
      ? signalOrOptions?.bypassCache
      : undefined;

  if (userSignal?.aborted) {
    throw new DOMException('Scrape aborted', 'AbortError');
  }

  const fetchController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    fetchController.abort();
  }, CLIENT_SCRAPE_TIMEOUT_MS);

  const onUserAbort = () => fetchController.abort();
  userSignal?.addEventListener('abort', onUserAbort, { once: true });

  try {
    const targetLang = useLanguageStore.getState().lang;
    const requestBody: {
      url: string;
      targetLang: string;
      translateCjk?: boolean;
      bypassCache?: boolean;
    } = {
      url,
      targetLang,
      ...(translateCjk !== undefined ? { translateCjk } : {}),
      ...(bypassCache ? { bypassCache: true } : {}),
    };
    const response = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: fetchController.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.metadata ?? null;
  } catch (error) {
    if (userSignal?.aborted || (!timedOut && isAbortError(error))) {
      throw error;
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
    userSignal?.removeEventListener('abort', onUserAbort);
  }
}

export function buildFolder(
  name: string,
  parentId: string | null,
  color: TabGroupColor | undefined,
  folders: Folder[],
  userId: string
): Folder {
  const trimmed = sanitizeFolderNameInput(name, MAX_FOLDER_NAME_BYTES);
  if (!trimmed) {
    throw new Error('EMPTY_GROUP_NAME');
  }
  const maxOrder =
    folders.length > 0
      ? folders.reduce(
          (max, f) =>
            Math.max(max, Number.isFinite(f.order_index) ? f.order_index : 0),
          0
        )
      : null;
  const { orderIndex } = computeSparseOrderIndex(maxOrder, null);
  return {
    id: `fld-${Date.now()}-${createRandomSuffix()}`,
    user_id: userId,
    name: trimmed,
    parent_id: parentId,
    order_index: orderIndex,
    color: color ?? pickNextTabGroupColor(folders.length),
    collapsed: false,
  };
}

export interface PartialBatchIds {
  hasCommitted: boolean;
  committedFolderIds: string[];
  committedLinkIds: string[];
  failedFolderIds: string[];
  failedLinkIds: string[];
}

export function extractPartialBatchIds(err: unknown): PartialBatchIds | null {
  if (typeof err !== 'object' || err === null) return null;
  const rec = err as Record<string, unknown>;
  if (!Array.isArray(rec.failedFolderIds) || !Array.isArray(rec.failedLinkIds)) {
    return null;
  }
  const committedFolderIds = Array.isArray(rec.committedFolderIds)
    ? (rec.committedFolderIds as string[])
    : [];
  const committedLinkIds = Array.isArray(rec.committedLinkIds)
    ? (rec.committedLinkIds as string[])
    : [];
  const failedFolderIds = rec.failedFolderIds as string[];
  const failedLinkIds = rec.failedLinkIds as string[];
  return {
    hasCommitted: committedFolderIds.length > 0 || committedLinkIds.length > 0,
    committedFolderIds,
    committedLinkIds,
    failedFolderIds,
    failedLinkIds,
  };
}

export function defaultLinkFavicon(
  url: string,
  domain: string,
  ytId: string | null,
  fallbackFavicon?: string
): string {
  if (ytId) {
    return 'https://www.youtube.com/favicon.ico';
  }
  return (
    resolveOriginFaviconUrl(url, domain) ||
    fallbackFavicon ||
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=24`
  );
}

export interface ImmediateLinkMetaOptions {
  title?: string;
  original_title?: string | null;
  favicon?: string;
  description?: string;
  image_url?: string | null;
  video_duration?: string | null;
  channel_name?: string | null;
  tags?: string[];
  status?: LinkStatus;
  pinned?: boolean;
  http_status?: number | null;
  idSeed?: number;
}

export function buildImmediateLinkItem(
  parsedUrl: URL,
  folderId: string,
  userId: string,
  orderIndex: number,
  providedTitleOrOptions?: string | ImmediateLinkMetaOptions
): LinkItem {
  const opts: ImmediateLinkMetaOptions =
    typeof providedTitleOrOptions === 'string'
      ? { title: providedTitleOrOptions }
      : (providedTitleOrOptions ?? {});
  const linkUrl = parsedUrl.toString();
  const fallbackDomain =
    truncateUtf8(
      parsedUrl.hostname.replace(/^www\./i, ''),
      MAX_LINK_DOMAIN_LENGTH
    ).trim() || 'example.com';
  const ytId = extractYouTubeVideoIdFromUrl(linkUrl);
  const nowIso = new Date().toISOString();
  const resolvedTitle =
    sanitizeLinkTitle(opts.title || '', fallbackDomain, MAX_LINK_TITLE_LENGTH) ||
    fallbackDomain;
  const defaultDescription = ytId
    ? `YouTube video clip (https://www.youtube.com/watch?v=${ytId}).`
    : `Saved link from ${fallbackDomain}.`;
  const resolvedDescription =
    typeof opts.description === 'string' && opts.description.trim()
      ? sanitizeLinkDescription(opts.description.trim(), MAX_LINK_DESCRIPTION_LENGTH)
      : sanitizeLinkDescription(defaultDescription, MAX_LINK_DESCRIPTION_LENGTH);
  const resolvedImageUrl =
    opts.image_url !== undefined
      ? sanitizeImageUrl(opts.image_url)
      : ytId
      ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
      : null;
  const defaultFavicon = defaultLinkFavicon(linkUrl, fallbackDomain, ytId);
  const resolvedFavicon =
    sanitizeFaviconUrl(opts.favicon, '') || defaultFavicon;
  const resolvedTags =
    opts.tags !== undefined ? sanitizeLinkTags(opts.tags) : [];
  const resolvedStatus = isLinkStatus(opts.status)
    ? opts.status
    : LinkStatus.UNREAD;

  return {
    id: makeUniqueId('lnk', opts.idSeed ?? Math.round(orderIndex)),
    user_id: userId,
    folder_id: folderId,
    url: linkUrl,
    domain: fallbackDomain,
    title: resolvedTitle,
    ...(opts.original_title ? { original_title: opts.original_title } : {}),
    description: resolvedDescription,
    image_url: resolvedImageUrl,
    favicon: resolvedFavicon,
    status: resolvedStatus,
    tags: resolvedTags,
    reading_minutes: 0,
    video_duration: sanitizeVideoDuration(opts.video_duration),
    channel_name: sanitizeChannelName(opts.channel_name),
    order_index: orderIndex,
    created_at: nowIso,
    updated_at: nowIso,
    scrape_status: 'degraded',
    ...(opts.http_status !== undefined && opts.http_status !== null
      ? { http_status: opts.http_status }
      : {}),
    ...(opts.pinned ? { pinned: true } : {}),
  };
}

export interface CachedVideoMeta {
  video_duration?: string;
  reading_minutes?: number;
  channel_name?: string;
}

const FORBIDDEN_CACHE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function createEmptyVideoMetaCache(): Record<string, CachedVideoMeta> {
  return Object.create(null) as Record<string, CachedVideoMeta>;
}

let videoMetaMemoryCache: Record<string, CachedVideoMeta> | null = null;

export function invalidateVideoMetaMemoryCache(): void {
  videoMetaMemoryCache = null;
}

export function readVideoMetaCache(): Record<string, CachedVideoMeta> {
  if (typeof window === 'undefined') return createEmptyVideoMetaCache();
  if (videoMetaMemoryCache !== null) return videoMetaMemoryCache;
  try {
    const raw = window.localStorage.getItem(VIDEO_META_STORAGE_KEY);
    if (!raw) {
      videoMetaMemoryCache = createEmptyVideoMetaCache();
      return videoMetaMemoryCache;
    }
    const parsed: unknown = JSON.parse(raw);
    const safeCache = createEmptyVideoMetaCache();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (
          FORBIDDEN_CACHE_KEYS.has(key) ||
          !val ||
          typeof val !== 'object' ||
          Array.isArray(val)
        ) {
          continue;
        }
        safeCache[key] = val as CachedVideoMeta;
      }
    }
    videoMetaMemoryCache = safeCache;
    return videoMetaMemoryCache;
  } catch {
    videoMetaMemoryCache = createEmptyVideoMetaCache();
    return videoMetaMemoryCache;
  }
}

function persistVideoMetaCache(cache: Record<string, CachedVideoMeta>): void {
  if (typeof window === 'undefined') return;
  videoMetaMemoryCache = cache;
  try {
    const keys = Object.keys(cache);
    if (keys.length > MAX_VIDEO_META_ENTRIES) {
      const excess = keys.length - MAX_VIDEO_META_ENTRIES;
      for (let i = 0; i < excess; i++) {
        delete cache[keys[i]];
      }
    }
    window.localStorage.setItem(VIDEO_META_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota/security errors
  }
}

export function clearVideoMetaCache(): void {
  videoMetaMemoryCache = createEmptyVideoMetaCache();
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(VIDEO_META_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function sameCachedVideoMeta(
  a: CachedVideoMeta | undefined,
  b: CachedVideoMeta
): boolean {
  if (!a) return false;
  return (
    a.video_duration === b.video_duration &&
    a.reading_minutes === b.reading_minutes &&
    a.channel_name === b.channel_name
  );
}

function setVideoMetaLruKey(
  cache: Record<string, CachedVideoMeta>,
  key: string,
  value: CachedVideoMeta
): boolean {
  if (sameCachedVideoMeta(cache[key], value)) {
    return false;
  }
  delete cache[key];
  cache[key] = value;
  return true;
}

function applyVideoMetaToCache(
  cache: Record<string, CachedVideoMeta>,
  id: string,
  url: string | undefined,
  meta: CachedVideoMeta
): boolean {
  if (!meta.video_duration && !meta.channel_name) {
    return false;
  }
  const urlKey = url ? normalizeLinkUrlKey(url) || url.trim() : '';
  const prevById = cache[`id:${id}`] ?? {};
  const prevByUrl = urlKey ? (cache[`url:${urlKey}`] ?? {}) : {};
  const merged: CachedVideoMeta = {
    ...prevByUrl,
    ...prevById,
    ...(meta.video_duration ? { video_duration: meta.video_duration } : {}),
    ...(meta.reading_minutes !== undefined
      ? { reading_minutes: meta.reading_minutes }
      : {}),
    ...(meta.channel_name ? { channel_name: meta.channel_name } : {}),
  };

  let dirty = setVideoMetaLruKey(cache, `id:${id}`, merged);
  if (urlKey) {
    if (setVideoMetaLruKey(cache, `url:${urlKey}`, merged)) {
      dirty = true;
    }
  }
  return dirty;
}

export function writeVideoMetaCache(
  id: string,
  url: string | undefined,
  meta: CachedVideoMeta
): void {
  if (
    typeof window === 'undefined' ||
    (!meta.video_duration && !meta.channel_name)
  ) {
    return;
  }
  const cache = readVideoMetaCache();
  if (applyVideoMetaToCache(cache, id, url, meta)) {
    persistVideoMetaCache(cache);
  }
}

export function writeVideoMetaCacheBatch(
  links: readonly Pick<
    LinkItem,
    'id' | 'url' | 'video_duration' | 'reading_minutes' | 'channel_name'
  >[]
): void {
  if (typeof window === 'undefined' || links.length === 0) return;
  let cache: Record<string, CachedVideoMeta> | null = null;
  let dirty = false;
  for (const link of links) {
    if (!link.video_duration && !link.channel_name) continue;
    if (!cache) {
      cache = readVideoMetaCache();
    }
    if (
      applyVideoMetaToCache(cache, link.id, link.url, {
        video_duration: link.video_duration ?? undefined,
        reading_minutes: link.reading_minutes,
        channel_name: link.channel_name ?? undefined,
      })
    ) {
      dirty = true;
    }
  }
  if (dirty && cache) {
    persistVideoMetaCache(cache);
  }
}

export function pruneVideoMetaCache(
  links: readonly Pick<LinkItem, 'id' | 'url'>[]
): void {
  if (typeof window === 'undefined' || links.length === 0) return;
  const cache = readVideoMetaCache();
  let dirty = false;
  for (const link of links) {
    const idKey = `id:${link.id}`;
    if (idKey in cache) {
      delete cache[idKey];
      dirty = true;
    }
    const urlKey = link.url ? normalizeLinkUrlKey(link.url) : '';
    if (urlKey && `url:${urlKey}` in cache) {
      delete cache[`url:${urlKey}`];
      dirty = true;
    }
    const trimmedUrl = link.url?.trim() || '';
    if (trimmedUrl && `url:${trimmedUrl}` in cache) {
      delete cache[`url:${trimmedUrl}`];
      dirty = true;
    }
  }
  if (dirty) {
    persistVideoMetaCache(cache);
  }
}

export function mergeCachedVideoDuration(
  incomingLinks: LinkItem[],
  existingLinks: LinkItem[]
): LinkItem[] {
  const cache = readVideoMetaCache();
  let cacheDirty = false;
  const byId = new Map<string, LinkItem>();
  const byUrl = new Map<string, LinkItem>();
  for (const item of existingLinks) {
    if (item.video_duration || item.channel_name) {
      byId.set(item.id, item);
      byUrl.set(item.url.trim(), item);
      const itemUrlKey = normalizeLinkUrlKey(item.url);
      if (itemUrlKey) {
        byUrl.set(itemUrlKey, item);
      }
    }
  }

  const result = incomingLinks.map((link) => {
    if (link.video_duration || link.channel_name) {
      if (
        applyVideoMetaToCache(cache, link.id, link.url, {
          video_duration: link.video_duration ?? undefined,
          reading_minutes: link.reading_minutes,
          channel_name: link.channel_name ?? undefined,
        })
      ) {
        cacheDirty = true;
      }
    }
    const linkUrlKey = normalizeLinkUrlKey(link.url);
    const memMatch =
      byId.get(link.id) ||
      (linkUrlKey ? byUrl.get(linkUrlKey) : undefined) ||
      byUrl.get(link.url.trim());
    const storageMatch =
      cache[`id:${link.id}`] ||
      (linkUrlKey ? cache[`url:${linkUrlKey}`] : undefined) ||
      cache[`url:${link.url.trim()}`];

    const resolvedDuration =
      link.video_duration ||
      memMatch?.video_duration ||
      storageMatch?.video_duration ||
      null;
    const resolvedChannel =
      link.channel_name ||
      memMatch?.channel_name ||
      storageMatch?.channel_name ||
      null;
    const resolvedMinutes =
      link.reading_minutes ||
      memMatch?.reading_minutes ||
      storageMatch?.reading_minutes ||
      0;

    if (
      resolvedDuration !== (link.video_duration ?? null) ||
      resolvedChannel !== (link.channel_name ?? null)
    ) {
      return {
        ...link,
        video_duration: resolvedDuration,
        channel_name: resolvedChannel,
        reading_minutes: resolvedMinutes,
      };
    }
    return link;
  });

  if (cacheDirty) {
    persistVideoMetaCache(cache);
  }
  return result;
}

export interface PersistableWorkspaceSnapshot {
  authUser: { uid: string } | null;
  folders: Folder[];
  links: LinkItem[];
  activeFolderId: string | null;
  isLoading: boolean;
  cloudLoadFailed: boolean;
}

export interface GuestWorkspaceReadResult {
  folders: Folder[];
  links: LinkItem[];
  errorMessage: string | null;
}

export interface SignedInCacheReadResult {
  folders: Folder[];
  links: LinkItem[];
  raw: string | null;
}

export interface WorkspacePersister {
  schedule: () => void;
  flush: () => void;
  flushAsync: () => Promise<void>;
  cancel: () => void;
  invalidateGuestRead: () => void;
  resetGuestState: () => void;
  readGuestWorkspaceAsync: (
    manuallyMovedLinkIds: Set<string>
  ) => Promise<GuestWorkspaceReadResult>;
  readSignedInCacheAsync: (uid: string) => Promise<SignedInCacheReadResult | null>;
  mergeHiddenGuestDuplicates: (removed: LinkItem[]) => void;
  extractHiddenGuestDuplicates: (predicate: (link: LinkItem) => boolean) => LinkItem[];
  clearHiddenGuestDuplicates: () => void;
  setSignedInCacheTracking: (uid: string | null, raw: string | null) => void;
  clearGuestSaveFailed: () => void;
  attachBrowserListeners: (
    subscribe: (listener: (state: PersistableWorkspaceSnapshot) => void) => () => void,
    manuallyMovedLinkIds: Set<string>
  ) => void;
}

/**
 * Debounced workspace persistence controller (400ms debounce, `raw === lastRaw` dedupe,
 * IndexedDB primary persistence with one-time `localStorage` migration and fallback,
 * hidden-twin preservation, and `beforeunload`/`pagehide`/`storage` browser hooks).
 */
export function debouncedPersistWorkspace(
  getState: () => PersistableWorkspaceSnapshot,
  setState: (partial: {
    folders?: Folder[];
    links?: LinkItem[];
    activeFolderId?: string | null;
    errorMessage?: string | null;
  }) => void
): WorkspacePersister {
  // Hidden duplicate twins found at load or consolidation are saved alongside visible links
  // so in-memory consolidation never deletes a saved tab from local storage / IndexedDB.
  let hiddenGuestDuplicates: LinkItem[] = [];
  let guestStorageBlocked = false;
  let lastGuestRaw: string | null = null;
  let inFlightGuestRaw: string | null = null;
  let guestWriteSeq = 0;
  let guestSaveFailed = false;
  let lastSignedInCacheUid: string | null = null;
  let lastSignedInRaw: string | null = null;
  let inFlightSignedInRaw: string | null = null;
  let signedInWriteSeq = 0;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let hasPendingPersist = false;
  let activeWritePromise: Promise<void> | null = null;
  let storageReloadToken = 0;
  let guestReadGeneration = 0;
  let inFlightGuestReadPromise: Promise<GuestWorkspaceReadResult> | null = null;
  let prevFoldersRef: Folder[] = [];
  let prevLinksRef: LinkItem[] = [];

  function invalidateGuestRead(): void {
    guestReadGeneration += 1;
    inFlightGuestReadPromise = null;
  }

  function resetGuestState(): void {
    guestWriteSeq += 1;
    guestStorageBlocked = false;
    lastGuestRaw = null;
    inFlightGuestRaw = null;
    guestSaveFailed = false;
  }

  function guestPersistPayload(folders: Folder[], links: LinkItem[]) {
    const visibleIds = new Set(links.map((item) => item.id));
    return {
      folders,
      links: [
        ...links,
        ...hiddenGuestDuplicates.filter((item) => !visibleIds.has(item.id)),
      ],
    };
  }

  function cancel(): void {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    hasPendingPersist = false;
  }

  function flushAsync(): Promise<void> {
    if (!hasPendingPersist && persistTimer === null) {
      return activeWritePromise ?? Promise.resolve();
    }
    cancel();
    const state = getState();
    if (state.isLoading || state.cloudLoadFailed) {
      return activeWritePromise ?? Promise.resolve();
    }
    const storage = getBrowserStorage();

    if (state.authUser) {
      const uid = state.authUser.uid;
      const payload = { folders: state.folders, links: state.links };
      const raw = serializeWorkspaceData(payload);
      if (
        lastSignedInCacheUid === uid &&
        (raw === lastSignedInRaw || raw === inFlightSignedInRaw)
      ) {
        return activeWritePromise ?? Promise.resolve();
      }
      const seq = ++signedInWriteSeq;
      inFlightSignedInRaw = raw;
      // Signed-in snapshot is only a fast-start cache for Firestore data; failures are ignored.
      const task = saveWorkspaceWithFallback({
        key: signedInCacheKey(uid),
        data: payload,
        preSerialized: raw,
        storage,
        isGuest: false,
      })
        .then((res) => {
          if (seq === signedInWriteSeq) {
            inFlightSignedInRaw = null;
            if (res.ok) {
              lastSignedInCacheUid = uid;
              lastSignedInRaw = raw;
            }
          }
        })
        .catch(() => {
          if (seq === signedInWriteSeq) {
            inFlightSignedInRaw = null;
          }
        });
      activeWritePromise = task;
      return task;
    }

    if (guestStorageBlocked) {
      return activeWritePromise ?? Promise.resolve();
    }
    const payload = guestPersistPayload(state.folders, state.links);
    const raw = serializeWorkspaceData(payload);
    if (raw === lastGuestRaw || raw === inFlightGuestRaw) {
      return activeWritePromise ?? Promise.resolve();
    }
    invalidateGuestRead();
    const seq = ++guestWriteSeq;
    inFlightGuestRaw = raw;
    const task = saveWorkspaceWithFallback({
      key: GUEST_WORKSPACE_KEY,
      data: payload,
      preSerialized: raw,
      storage,
      isGuest: true,
    })
      .then((res) => {
        if (seq !== guestWriteSeq) return;
        inFlightGuestRaw = null;
        if (res.ok) {
          lastGuestRaw = raw;
          guestSaveFailed = false;
        } else if (!guestSaveFailed) {
          guestSaveFailed = true;
          setState({ errorMessage: storeErr().guestSaveFailed });
        }
      })
      .catch(() => {
        if (seq !== guestWriteSeq) return;
        inFlightGuestRaw = null;
        if (!guestSaveFailed) {
          guestSaveFailed = true;
          setState({ errorMessage: storeErr().guestSaveFailed });
        }
      });
    activeWritePromise = task;
    return task;
  }

  function flush(): void {
    void flushAsync();
  }

  function flushOnPageHide(): void {
    if (!hasPendingPersist && persistTimer === null) return;
    const state = getState();
    if (state.isLoading || state.cloudLoadFailed) {
      cancel();
      return;
    }
    if (!state.authUser && !guestStorageBlocked) {
      const storage = getBrowserStorage();
      const payload = guestPersistPayload(state.folders, state.links);
      const raw = serializeWorkspaceData(payload);
      if (raw === lastGuestRaw || raw === inFlightGuestRaw) {
        cancel();
        return;
      }
      if (
        saveWorkspaceSyncFallback(GUEST_WORKSPACE_KEY, payload, storage, {
          preSerialized: raw,
          isGuest: true,
        })
      ) {
        cancel();
        invalidateGuestRead();
        guestWriteSeq += 1;
        lastGuestRaw = raw;
        inFlightGuestRaw = null;
        guestSaveFailed = false;
        return;
      }
    }
    flush();
  }

  function schedule(): void {
    hasPendingPersist = true;
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
    }
    persistTimer = setTimeout(flush, PERSIST_DEBOUNCE_MS);
  }

  function mergeHiddenGuestDuplicates(removed: LinkItem[]): void {
    if (removed.length === 0) return;
    const existingIds = new Set(hiddenGuestDuplicates.map((item) => item.id));
    for (const item of removed) {
      if (!existingIds.has(item.id)) {
        hiddenGuestDuplicates.push(item);
        existingIds.add(item.id);
      }
    }
  }

  function extractHiddenGuestDuplicates(
    predicate: (link: LinkItem) => boolean
  ): LinkItem[] {
    const extracted = hiddenGuestDuplicates.filter(predicate);
    if (extracted.length > 0) {
      hiddenGuestDuplicates = hiddenGuestDuplicates.filter((l) => !predicate(l));
    }
    return extracted;
  }

  function clearHiddenGuestDuplicates(): void {
    hiddenGuestDuplicates = [];
  }

  function setSignedInCacheTracking(uid: string | null, raw: string | null): void {
    signedInWriteSeq += 1;
    lastSignedInCacheUid = uid;
    lastSignedInRaw = raw;
    inFlightSignedInRaw = null;
  }

  function clearGuestSaveFailed(): void {
    guestSaveFailed = false;
  }

  function finalizeLoadedGuestWorkspace(
    load: WorkspaceLoad,
    manuallyMovedLinkIds: Set<string>,
    commitPersisterState = true
  ): GuestWorkspaceReadResult {
    const sanitizedFolders = sanitizeFolderHierarchy(load.data.folders);
    let consolidated: ReturnType<typeof consolidateLinksAcrossGroups>;
    try {
      consolidated = consolidateLinksAcrossGroups(
        mergeCachedVideoDuration(load.data.links, []),
        sanitizedFolders,
        manuallyMovedLinkIds
      );
    } catch (error) {
      // Stored data passed validation but still broke consolidation: show an empty
      // board and never write the guest key this session (the stored value stays intact).
      console.error('Guest workspace load error:', error);
      const emptyFolders: Folder[] = [];
      const emptyLinks: LinkItem[] = [];
      if (commitPersisterState) {
        guestStorageBlocked = true;
        hiddenGuestDuplicates = [];
        prevFoldersRef = emptyFolders;
        prevLinksRef = emptyLinks;
      }
      return {
        folders: emptyFolders,
        links: emptyLinks,
        errorMessage: storeErr().guestStorageBlocked,
      };
    }
    if (commitPersisterState) {
      guestStorageBlocked = load.status === 'blocked';
      hiddenGuestDuplicates = consolidated.removedDuplicateLinks;
      lastGuestRaw = serializeWorkspaceData(
        guestPersistPayload(sanitizedFolders, consolidated.links)
      );
      inFlightGuestRaw = null;
      prevFoldersRef = sanitizedFolders;
      prevLinksRef = consolidated.links;
    }
    if (load.status === 'quarantined') {
      console.error(
        `[TabFlow Storage] Corrupt guest workspace quarantined under localStorage key "${load.quarantineKey}".`
      );
    }
    const corruptErr = storeErr().guestStorageCorrupt;
    return {
      folders: sanitizedFolders,
      links: consolidated.links,
      errorMessage:
        load.status === 'blocked'
          ? storeErr().guestStorageBlocked
          : load.status === 'quarantined'
          ? typeof corruptErr === 'function'
            ? corruptErr(load.quarantineKey)
            : corruptErr
          : null,
    };
  }

  // Primary async read: hydrates from IndexedDB and performs one-time localStorage migration.
  // Coalesces concurrent boot reads onto one in-flight promise until invalidated.
  function readGuestWorkspaceAsync(
    manuallyMovedLinkIds: Set<string>
  ): Promise<GuestWorkspaceReadResult> {
    if (inFlightGuestReadPromise) {
      return inFlightGuestReadPromise;
    }
    const readGen = guestReadGeneration;
    const storage = getBrowserStorage();
    const readPromise = loadWorkspaceWithMigration({
      key: GUEST_WORKSPACE_KEY,
      storage,
      isGuest: true,
    })
      .then((load) =>
        finalizeLoadedGuestWorkspace(
          load,
          manuallyMovedLinkIds,
          readGen === guestReadGeneration
        )
      )
      .finally(() => {
        if (inFlightGuestReadPromise === readPromise) {
          inFlightGuestReadPromise = null;
        }
      });
    inFlightGuestReadPromise = readPromise;
    return readPromise;
  }

  async function readSignedInCacheAsync(
    uid: string
  ): Promise<SignedInCacheReadResult | null> {
    const storage = getBrowserStorage();
    const load = await loadWorkspaceWithMigration({
      key: signedInCacheKey(uid),
      storage,
      quarantine: false,
      isGuest: false,
    });
    if (load.status !== 'ok' || load.raw === null) {
      return null;
    }
    return {
      folders: sanitizeFolderHierarchy(load.data.folders),
      links: load.data.links,
      raw: load.raw,
    };
  }

  function attachBrowserListeners(
    subscribe: (listener: (state: PersistableWorkspaceSnapshot) => void) => () => void,
    manuallyMovedLinkIds: Set<string>
  ): void {
    if (typeof window === 'undefined') return;
    subscribe((state) => {
      if (state.isLoading || state.cloudLoadFailed) return;
      if (state.folders === prevFoldersRef && state.links === prevLinksRef) {
        return;
      }
      prevFoldersRef = state.folders;
      prevLinksRef = state.links;
      schedule();
    });

    window.addEventListener('beforeunload', flushOnPageHide);
    window.addEventListener('pagehide', flushOnPageHide);

    // Another tab changed the guest workspace: reload it so this tab never overwrites it with stale data.
    // `key === null` means localStorage.clear(): reload too, so stale memory is not written back.
    window.addEventListener('storage', (event) => {
      if (event.key === VIDEO_META_STORAGE_KEY || event.key === null) {
        invalidateVideoMetaMemoryCache();
      }
      const state = getState();
      if (
        !isGuestWorkspaceStorageKey(event.key) ||
        state.authUser ||
        state.isLoading
      ) {
        return;
      }
      cancel();
      invalidateGuestRead();
      const reloadToken = ++storageReloadToken;
      void readGuestWorkspaceAsync(manuallyMovedLinkIds).then((guest) => {
        if (reloadToken !== storageReloadToken) return;
        const latest = getState();
        if (latest.authUser || latest.isLoading) return;
        const nextActiveFolderId =
          latest.activeFolderId &&
          !guest.folders.some((f) => f.id === latest.activeFolderId)
            ? null
            : latest.activeFolderId;
        if (guest.errorMessage === null) {
          guestSaveFailed = false;
        }
        prevFoldersRef = guest.folders;
        prevLinksRef = guest.links;
        setState({
          folders: guest.folders,
          links: guest.links,
          activeFolderId: nextActiveFolderId,
          errorMessage: guest.errorMessage,
        });
      });
    });
  }

  return {
    schedule,
    flush,
    flushAsync,
    cancel,
    invalidateGuestRead,
    resetGuestState,
    readGuestWorkspaceAsync,
    readSignedInCacheAsync,
    mergeHiddenGuestDuplicates,
    extractHiddenGuestDuplicates,
    clearHiddenGuestDuplicates,
    setSignedInCacheTracking,
    clearGuestSaveFailed,
    attachBrowserListeners,
  };
}
