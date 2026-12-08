'use client';

import { create } from 'zustand';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  ScrapedMetadata,
  TabGroupColor,
} from '@/lib/types';
import {
  MAX_FOLDER_NAME_BYTES,
  UrlTooLongError,
  canSetFolderParent,
  changedOrderLinks,
  consolidateLinksAcrossGroups,
  ConsolidateLinksResult,
  extractYouTubeVideoIdFromUrl,
  findDuplicateLinkByUrl,
  findExistingGroupForLinkSource,
  getDescendantFolderIds,
  isLinkStatus,
  isPlaceholderLikeTitle,
  moveAndReorderGroupLinks,
  normalizeLinkUrlKey,
  parseHttpUrl,
  placeNewLinkInLane,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  toHttpUrlOrEmpty,
  validateLinkPatch,
  validateUserUrlInput,
} from '@/lib/kanban-rules';
import type { ParsedTabFlowBackup } from '@/lib/tab-group-drop';
import {
  isGoogleFaviconProxyUrl,
  pickNextTabGroupColor,
  resolveOriginFaviconUrl,
} from '@/lib/tab-ui-helpers';
import {
  GUEST_WORKSPACE_KEY,
  KeyValueStorage,
  WORKSPACE_CACHE_KEY_PREFIX,
  isGuestWorkspaceStorageKey,
  loadGuestWorkspace,
  loadSeededGuestIds,
  loadWorkspace,
  recordSeededGuestIds,
  saveWorkspace,
  serializeWorkspaceData,
  WorkspaceLoad,
} from '@/lib/workspace-storage';
import { loadFirebase } from '@/lib/firebase-loader';
import {
  canCreateUnconfirmedLink,
  clampOrderIndex,
  clampReadingMinutes,
  defaultSeedFolderId,
  mergeCloudSnapshotLinks,
  runCloudSyncSetup,
  sanitizeTags,
} from '@/lib/cloud-sync';
import {
  detectSavedAuthSession,
  hasSyncAuthSessionHint,
  planAuthTransition,
} from '@/lib/auth-session';

export type CloudSyncStatus = 'idle' | 'connecting' | 'synced' | 'paused';

export interface AddLinkOptions {
  signal?: AbortSignal;
}

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous?: boolean;
}

export type WorkspaceNotice =
  | {
      id: string;
      kind: 'link-deleted';
      linkTitle: string;
      deletedLink: LinkItem;
      folderId?: string | null;
    }
  | {
      id: string;
      kind: 'link-restored-fallback';
      linkTitle: string;
      folderName: string;
      folderId?: string | null;
    }
  | {
      id: string;
      kind: 'bulk-import-summary';
      addedCount: number;
      skippedCount: number;
      folderName: string;
      folderId?: string | null;
    }
  | {
      id: string;
      kind: 'backup-imported';
      addedFolders: number;
      addedLinks: number;
      skippedCount: number;
    }
  | {
      id: string;
      kind: 'popups-blocked';
      blockedCount: number;
    };

export interface ImportBackupResult {
  addedFolders: number;
  addedLinks: number;
  skippedDuplicates: number;
}

interface CreateLinkPayload {
  url: string;
  folder_id: string | null;
  tags: string[];
  status?: LinkStatus;
  title?: string;
  description?: string;
  target_link_id?: string | null;
  position?: 'before' | 'after';
}

let activeFirestoreUnsubscribe: (() => void) | null = null;
function stopFirestoreSubscription() {
  activeFirestoreUnsubscribe?.();
  activeFirestoreUnsubscribe = null;
}

// Bumped on every syncAuthUser/reconnectCloudSync call; async work from an older call must not touch state.
let authSessionToken = 0;

// True while (`uid`, `token`) is still active (`undefined` = guest).
// Checked after awaits so late callbacks never write into another workspace or a later session.
function isActiveWorkspace(uid: string | undefined, token: number): boolean {
  return (
    token === authSessionToken && useLinkStore.getState().authUser?.uid === uid
  );
}

const manuallyMovedLinkIds = new Set<string>();
const explicitlyDeletedLinkIds = new Set<string>();
const explicitlyDeletedFolderIds = new Set<string>();
const restoredMissingCloudLinkIds = new Set<string>();
// Links this device created that no snapshot has confirmed yet (the only ones a
// snapshot may restore), and every id any snapshot of this session contained.
const pendingLocalCreateIds = new Set<string>();
const everSeenCloudIds = new Set<string>();
const inFlightAddByUrlKey = new Map<string, Promise<LinkItem | null>>();
const pendingReorderOverrides = new Map<
  string,
  {
    item: LinkItem;
    folder_id?: string | null;
    order_index: number;
    minHoldUntil: number;
    expiresAt: number;
  }
>();

// Tracks whether a confirmed server snapshot (fromCache === false) has arrived this session.
// Prevents offline pre-sync local-write snapshots from evicting cached server tabs/folders.
let hasConfirmedServerLinksSnapshot = false;
let hasConfirmedServerFoldersSnapshot = false;
let pendingFolderReorderUntil = 0;
let activeScrapeCount = 0;
const CLIENT_SCRAPE_TIMEOUT_MS = 10_000;
const activeScrapeControllers = new Set<AbortController>();
let activeImportToken = 0;
const deletedLinkStack: LinkItem[] = [];
const MAX_UNDO_STACK_SIZE = 20;

const VIDEO_META_STORAGE_KEY = 'tabflow_video_meta_v1';
const MAX_VIDEO_META_ENTRIES = 300;
const CARD_DENSITY_STORAGE_KEY = 'tabflow_card_density';

const storeErr = () => useLanguageStore.getState().t.storeErrors;
const defaultSavedGroupName = () =>
  useLanguageStore.getState().t.board.defaultSavedGroupName;

// Pinned ids keep their lane during consolidation: manual moves and in-flight reorders.
function activePinnedIds(): Set<string> {
  return new Set<string>([
    ...manuallyMovedLinkIds,
    ...pendingReorderOverrides.keys(),
  ]);
}

function abortActiveScrapeControllers(): void {
  const controllers = Array.from(activeScrapeControllers);
  activeScrapeControllers.clear();
  for (const controller of controllers) {
    controller.abort();
  }
}

// Per-workspace bookkeeping must not leak into the next uid's session.
function resetSessionState(): void {
  manuallyMovedLinkIds.clear();
  explicitlyDeletedLinkIds.clear();
  explicitlyDeletedFolderIds.clear();
  restoredMissingCloudLinkIds.clear();
  pendingLocalCreateIds.clear();
  everSeenCloudIds.clear();
  inFlightAddByUrlKey.clear();
  pendingReorderOverrides.clear();
  deletedLinkStack.length = 0;
  hasConfirmedServerLinksSnapshot = false;
  hasConfirmedServerFoldersSnapshot = false;
  pendingFolderReorderUntil = 0;
  activeScrapeCount = 0;
  abortActiveScrapeControllers();
  activeImportToken += 1;
}

function removeSignedInCache(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(signedInCacheKey(uid));
  } catch {
    // Storage unavailable: nothing was cached either.
  }
}

/**
 * Pins reordered links to their new folder/order so a stale snapshot cannot undo them
 * while the writes are in flight (the moved link also pins its folder).
 */
function holdReorderOverrides(
  changedLinks: LinkItem[],
  movedLinkId: string | null
): void {
  const now = Date.now();
  const minHoldUntil = now + 4000;
  const expiresAt = now + 15000;
  for (const item of changedLinks) {
    if (item.id === movedLinkId) {
      pendingReorderOverrides.set(item.id, {
        item,
        folder_id: item.folder_id,
        order_index: item.order_index,
        minHoldUntil,
        expiresAt,
      });
    } else {
      pendingReorderOverrides.set(item.id, {
        item,
        order_index: item.order_index,
        minHoldUntil,
        expiresAt,
      });
    }
  }
  setTimeout(() => {
    const currentNow = Date.now();
    for (const item of changedLinks) {
      const current = pendingReorderOverrides.get(item.id);
      if (
        current &&
        current.order_index === item.order_index &&
        currentNow >= current.expiresAt
      ) {
        pendingReorderOverrides.delete(item.id);
      }
    }
  }, 15100);
}

// Hidden duplicate twins found at load or consolidation are saved alongside visible links
// so in-memory consolidation never deletes a saved tab from localStorage.
let hiddenGuestDuplicates: LinkItem[] = [];
let guestStorageBlocked = false;
let lastGuestRaw: string | null = null;
let guestSaveFailed = false;
let lastSignedInCacheUid: string | null = null;
let lastSignedInRaw: string | null = null;
const PERSIST_DEBOUNCE_MS = 200;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let hasPendingPersist = false;

function cancelPendingPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  hasPendingPersist = false;
}

function flushPendingPersist(): void {
  if (!hasPendingPersist && persistTimer === null) return;
  cancelPendingPersist();
  const state = useLinkStore.getState();
  if (state.isLoading || state.cloudLoadFailed) return;
  const storage = getBrowserStorage();
  if (!storage) return;

  if (state.authUser) {
    const uid = state.authUser.uid;
    const payload = { folders: state.folders, links: state.links };
    const raw = serializeWorkspaceData(payload);
    if (lastSignedInCacheUid === uid && raw === lastSignedInRaw) return;
    // Signed-in snapshot is only a fast-start cache for Firestore data; failures are ignored.
    if (saveWorkspace(storage, signedInCacheKey(uid), payload, raw)) {
      lastSignedInCacheUid = uid;
      lastSignedInRaw = raw;
    }
    return;
  }

  if (guestStorageBlocked) return;
  const payload = guestPersistPayload(state.folders, state.links);
  const raw = serializeWorkspaceData(payload);
  if (raw === lastGuestRaw) return;
  if (saveWorkspace(storage, GUEST_WORKSPACE_KEY, payload, raw)) {
    lastGuestRaw = raw;
    guestSaveFailed = false;
  } else if (!guestSaveFailed) {
    guestSaveFailed = true;
    useLinkStore.setState({ errorMessage: storeErr().guestSaveFailed });
  }
}

function scheduleWorkspacePersist(): void {
  hasPendingPersist = true;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(flushPendingPersist, PERSIST_DEBOUNCE_MS);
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

function getBrowserStorage(): KeyValueStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function signedInCacheKey(uid: string): string {
  return `${WORKSPACE_CACHE_KEY_PREFIX}${uid}`;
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

// Corrupt data is quarantined by `loadGuestWorkspace`; unreadable data blocks guest writes for this session.
function readGuestWorkspace(): {
  folders: Folder[];
  links: LinkItem[];
  errorMessage: string | null;
} {
  const storage = getBrowserStorage();
  const load: WorkspaceLoad = storage
    ? loadGuestWorkspace(storage)
    : { status: 'blocked', data: { folders: [], links: [] } };
  guestStorageBlocked = load.status === 'blocked';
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
    guestStorageBlocked = true;
    hiddenGuestDuplicates = [];
    return {
      folders: [],
      links: [],
      errorMessage: storeErr().guestStorageBlocked,
    };
  }
  hiddenGuestDuplicates = consolidated.removedDuplicateLinks;
  lastGuestRaw = serializeWorkspaceData(
    guestPersistPayload(sanitizedFolders, consolidated.links)
  );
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

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

async function fetchScrapedMetadata(
  url: string,
  userSignal?: AbortSignal
): Promise<ScrapedMetadata | null> {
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
    const response = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, targetLang }),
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

function buildFolder(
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
  const maxSiblingOrder = folders
    .filter((f) => (f.parent_id ?? null) === parentId)
    .reduce(
      (max, f) =>
        Math.max(max, Number.isFinite(f.order_index) ? f.order_index : 0),
      -1
    );
  return {
    id: `fld-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    user_id: userId,
    name: trimmed,
    parent_id: parentId,
    order_index: maxSiblingOrder + 1,
    color: color ?? pickNextTabGroupColor(folders.length),
    collapsed: false,
  };
}

interface CachedVideoMeta {
  video_duration?: string;
  reading_minutes?: number;
  channel_name?: string;
}

let videoMetaMemoryCache: Record<string, CachedVideoMeta> | null = null;

function readVideoMetaCache(): Record<string, CachedVideoMeta> {
  if (typeof window === 'undefined') return {};
  if (videoMetaMemoryCache !== null) return videoMetaMemoryCache;
  try {
    const raw = window.localStorage.getItem(VIDEO_META_STORAGE_KEY);
    if (!raw) {
      videoMetaMemoryCache = {};
      return videoMetaMemoryCache;
    }
    const parsed = JSON.parse(raw);
    videoMetaMemoryCache =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, CachedVideoMeta>)
        : {};
    return videoMetaMemoryCache;
  } catch {
    videoMetaMemoryCache = {};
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

function clearVideoMetaCache(): void {
  videoMetaMemoryCache = {};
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

function writeVideoMetaCache(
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

function pruneVideoMetaCache(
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

function mergeCachedVideoDuration(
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

async function persistConsolidatedState(
  consolidated: ConsolidateLinksResult,
  authUser: AuthUserSummary | null,
  sessionToken: number
): Promise<void> {
  // Never hard-delete `removedDuplicateLinks` (a key collision must not destroy a saved tab);
  // only persist kept tabs that absorbed richer metadata.
  const { links: consolidatedLinks, updatedKeptLinks } = consolidated;

  if (!authUser || updatedKeptLinks.length === 0) {
    return;
  }

  let fb: Awaited<ReturnType<typeof loadFirebase>>;
  try {
    fb = await loadFirebase();
  } catch {
    return;
  }
  if (!isActiveWorkspace(authUser.uid, sessionToken)) return;

  const byId = new Map(consolidatedLinks.map((item) => [item.id, item]));
  const idsToUpdate = new Set<string>(updatedKeptLinks.map((u) => u.id));

  const foldersById = new Map(
    useLinkStore.getState().folders.map((f) => [f.id, f])
  );

  await Promise.all(
    Array.from(idsToUpdate).map(async (linkId) => {
      const updatedItem = byId.get(linkId);
      if (!updatedItem || !updatedItem.folder_id) return;
      if (!isActiveWorkspace(authUser.uid, sessionToken)) return;

      const targetFolder = foldersById.get(updatedItem.folder_id);
      try {
        await fb.updateLinkInFirestore(
          linkId,
          {
            title: updatedItem.title,
            description: updatedItem.description,
            folder_id: updatedItem.folder_id,
            order_index: updatedItem.order_index,
            image_url: updatedItem.image_url,
            favicon: updatedItem.favicon,
            reading_minutes: updatedItem.reading_minutes,
            scrape_status: updatedItem.scrape_status,
            tags: updatedItem.tags,
            channel_name: updatedItem.channel_name,
            video_duration: updatedItem.video_duration,
          },
          targetFolder,
          defaultSavedGroupName()
        );
      } catch {
        // Ignore transient cloud sync errors during auto-consolidation
      }
    })
  );
}

function makeUniqueId(prefix: string, index = 0): string {
  return `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`;
}

function buildImmediateLinkItem(
  parsedUrl: URL,
  folderId: string,
  userId: string,
  orderIndex: number,
  providedTitle?: string
): LinkItem {
  const linkUrl = parsedUrl.toString();
  const fallbackDomain =
    parsedUrl.hostname.replace(/^www\./i, '').slice(0, MAX_LINK_DOMAIN_LENGTH) ||
    'example.com';
  const ytId = extractYouTubeVideoIdFromUrl(linkUrl);
  const nowIso = new Date().toISOString();
  const trimmedTitle = (providedTitle || '').trim().slice(0, MAX_LINK_TITLE_LENGTH);
  const resolvedTitle = trimmedTitle || fallbackDomain;

  return {
    id: makeUniqueId('lnk', orderIndex),
    user_id: userId,
    folder_id: folderId,
    url: linkUrl,
    domain: fallbackDomain,
    title: resolvedTitle,
    description: ytId
      ? `YouTube video clip (https://www.youtube.com/watch?v=${ytId}).`
      : `Saved link from ${fallbackDomain}.`,
    image_url: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null,
    favicon: ytId
      ? 'https://www.youtube.com/favicon.ico'
      : resolveOriginFaviconUrl(linkUrl, fallbackDomain) ||
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(fallbackDomain)}&sz=24`,
    status: LinkStatus.UNREAD,
    tags: ['saved-tab'],
    reading_minutes: 0,
    video_duration: null,
    channel_name: null,
    order_index: orderIndex,
    created_at: nowIso,
    updated_at: nowIso,
    scrape_status: 'degraded',
  };
}

interface LinkStoreState {
  authUser: AuthUserSummary | null;
  isAuthReady: boolean;
  cloudSyncStatus: CloudSyncStatus;
  cloudLoadFailed: boolean;
  links: LinkItem[];
  folders: Folder[];
  activeFolderId: string | null;
  cardDensity: 'rich' | 'compact';
  newlyCreatedGroupId: string | null;
  isImportingGroup: boolean;
  isLoading: boolean;
  isScraping: boolean;
  errorMessage: string | null;
  workspaceNotice: WorkspaceNotice | null;
  highlightedLinkId: string | null;
  highlightNonce: number;

  fetchInitialData: () => Promise<void>;
  syncAuthUser: (user: AuthUserSummary | null) => Promise<void>;
  reconnectCloudSync: () => Promise<void>;
  setActiveFolderId: (folderId: string | null) => void;
  initCardDensity: () => void;
  setCardDensity: (density: 'rich' | 'compact') => void;
  clearNewlyCreatedGroupId: () => void;
  setErrorMessage: (message: string | null) => void;
  clearError: () => void;
  clearNotice: () => void;
  cancelActiveScrape: () => void;
  cancelActiveImport: () => void;
  notifyPopupsBlocked: (blockedCount: number) => void;
  clearHighlightedLinkId: () => void;
  highlightLink: (linkId: string) => void;

  addLink: (
    payload: CreateLinkPayload,
    options?: AddLinkOptions
  ) => Promise<LinkItem | null>;
  updateLink: (
    id: string,
    patch: Partial<
      Pick<
        LinkItem,
        | 'title'
        | 'description'
        | 'folder_id'
        | 'status'
        | 'order_index'
        | 'tags'
        | 'image_url'
        | 'favicon'
        | 'reading_minutes'
        | 'scrape_status'
        | 'video_duration'
        | 'channel_name'
      >
    >
  ) => Promise<void>;
  reorderLink: (
    linkId: string,
    targetFolderId: string | null,
    targetLinkId?: string | null,
    position?: 'before' | 'after'
  ) => Promise<void>;
  deleteLink: (id: string) => Promise<void>;
  restoreDeletedLink: (link: LinkItem) => Promise<void>;
  undoLastDelete: () => Promise<boolean>;
  createFolder: (
    name: string,
    parentId: string | null,
    color?: TabGroupColor
  ) => Promise<Folder | null>;
  createFolderWithLinks: (payload: {
    name: string;
    color?: TabGroupColor;
    parentId?: string | null;
    tabs: { url: string; title?: string }[];
    focusInlineRename?: boolean;
  }) => Promise<Folder | null>;
  importWorkspaceBackup: (
    backup: ParsedTabFlowBackup
  ) => Promise<ImportBackupResult | null>;
  updateFolder: (
    id: string,
    patch: Partial<
      Pick<Folder, 'name' | 'color' | 'collapsed' | 'order_index' | 'parent_id'>
    >
  ) => Promise<void>;
  reorderFolders: (
    sourceFolderId: string,
    targetFolderId: string,
    position?: 'before' | 'after'
  ) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
}

async function startCloudSyncForUser(options: {
  user: AuthUserSummary;
  session: number;
  seedFolders: Folder[];
  seedLinks: LinkItem[];
  alreadySeededIds: ReadonlySet<string>;
  storage: KeyValueStorage | null;
  skipSeed?: boolean;
}): Promise<void> {
  const {
    user,
    session,
    seedFolders,
    seedLinks,
    alreadySeededIds,
    storage,
    skipSeed = false,
  } = options;
  const isStale = () => session !== authSessionToken;
  const get = useLinkStore.getState;
  const set = useLinkStore.setState;

  try {
    const fb = await loadFirebase();
    if (isStale()) return;

    const unsubscribe = await runCloudSyncSetup({
      upsertProfile: () => fb.upsertUserProfileInFirestore(user),
      seed: async () => {
        if (skipSeed) return;
        const seeded = await fb.ensureUserWorkspaceSeededInFirestore(
          user.uid,
          seedFolders,
          seedLinks,
          alreadySeededIds,
          defaultSavedGroupName()
        );
        // Record uploaded guest ids so tabs later deleted in the cloud are never re-uploaded;
        // skip when seeding did not run or the session went stale.
        if (seeded && storage && !isStale()) {
          recordSeededGuestIds(
            storage,
            user.uid,
            [...seedFolders, ...seedLinks].map((item) => item.id)
          );
        }
      },
      isStale,
      onStepError: (step, error) => {
        console.error(`Cloud sync setup error (${step}):`, error);
        if (isStale() || step !== 'seed') return;
        set({ errorMessage: storeErr().cloudSeedFailed });
      },
      subscribe: () =>
        fb.subscribeToUserWorkspace(
          user.uid,
          (cloudFolders, meta) => {
            if (isStale()) return;
            if (!meta.fromCache) {
              hasConfirmedServerFoldersSnapshot = true;
            }

            let effectiveFolders = sanitizeFolderHierarchy(cloudFolders);
            const currentFolders = get().folders;

            // Offline pre-sync cache snapshot must not wipe cached server folders.
            if (
              meta.fromCache &&
              !hasConfirmedServerFoldersSnapshot &&
              currentFolders.length > 0
            ) {
              const cloudById = new Map(effectiveFolders.map((f) => [f.id, f]));
              const mergedFolders: Folder[] = [];
              const addedIds = new Set<string>();
              for (const localFolder of currentFolders) {
                if (explicitlyDeletedFolderIds.has(localFolder.id)) continue;
                const cloudMatch = cloudById.get(localFolder.id);
                mergedFolders.push(cloudMatch ?? localFolder);
                addedIds.add(localFolder.id);
              }
              for (const cf of effectiveFolders) {
                if (
                  !addedIds.has(cf.id) &&
                  !explicitlyDeletedFolderIds.has(cf.id)
                ) {
                  mergedFolders.push(cf);
                }
              }
              effectiveFolders = sanitizeFolderHierarchy(mergedFolders);
            } else if (
              Date.now() < pendingFolderReorderUntil &&
              meta.hasPendingWrites &&
              currentFolders.length > 0
            ) {
              const localOrderById = new Map(
                currentFolders.map((f) => [f.id, f.order_index])
              );
              effectiveFolders = effectiveFolders
                .map((f) =>
                  localOrderById.has(f.id)
                    ? { ...f, order_index: localOrderById.get(f.id)! }
                    : f
                )
                .sort((a, b) => a.order_index - b.order_index);
            }

            const currentActiveFolderId = get().activeFolderId;
            const nextActiveFolderId =
              currentActiveFolderId &&
              !effectiveFolders.some((f) => f.id === currentActiveFolderId)
                ? null
                : currentActiveFolderId;

            const currentLinks = get().links;
            const prevFolderIds = new Set(currentFolders.map((f) => f.id));
            const folderIdsChanged =
              currentFolders.length !== effectiveFolders.length ||
              effectiveFolders.some((f) => !prevFolderIds.has(f.id));
            const nextLinks = folderIdsChanged
              ? consolidateLinksAcrossGroups(
                  currentLinks,
                  effectiveFolders,
                  activePinnedIds()
                ).links
              : currentLinks;
            const isSynced =
              hasConfirmedServerFoldersSnapshot ||
              hasConfirmedServerLinksSnapshot ||
              !meta.fromCache;
            const nextCloudSyncStatus: CloudSyncStatus = isSynced
              ? 'synced'
              : get().cloudSyncStatus === 'paused'
              ? 'paused'
              : 'connecting';
            set({
              folders: effectiveFolders,
              links: nextLinks,
              activeFolderId: nextActiveFolderId,
              cloudSyncStatus: nextCloudSyncStatus,
              ...(isSynced ? { cloudLoadFailed: false } : {}),
            });
          },
          (cloudLinks, meta) => {
            if (isStale()) return;
            const now = Date.now();
            const isPreSyncCacheSnapshot =
              meta.fromCache && !hasConfirmedServerLinksSnapshot;
            if (!meta.fromCache) {
              hasConfirmedServerLinksSnapshot = true;
            }

            const cloudIds = new Set(cloudLinks.map((item) => item.id));
            const canClearConfirmedOverrides =
              !meta.hasPendingWrites && !meta.fromCache;

            const mappedCloudLinks =
              pendingReorderOverrides.size > 0
                ? cloudLinks.map((item) => {
                    const pending = pendingReorderOverrides.get(item.id);
                    if (!pending) return item;
                    if (now > pending.expiresAt) {
                      pendingReorderOverrides.delete(item.id);
                      return item;
                    }
                    const folderMatched =
                      pending.folder_id === undefined ||
                      item.folder_id === pending.folder_id;
                    const orderMatched =
                      item.order_index === pending.order_index;
                    if (
                      folderMatched &&
                      orderMatched &&
                      canClearConfirmedOverrides &&
                      now >= pending.minHoldUntil
                    ) {
                      pendingReorderOverrides.delete(item.id);
                      return item;
                    }
                    return {
                      ...item,
                      ...(pending.folder_id !== undefined
                        ? { folder_id: pending.folder_id }
                        : {}),
                      order_index: pending.order_index,
                    };
                  })
                : [...cloudLinks];

            // Pre-sync offline snapshot (e.g. local write before initial server sync):
            // union with cached local tabs so cached server tabs are never evicted.
            if (isPreSyncCacheSnapshot) {
              const currentLinks = get().links;
              const cloudById = new Map(
                mappedCloudLinks.map((item) => [item.id, item])
              );
              const combinedLinks: LinkItem[] = [];
              const seenIds = new Set<string>();
              for (const localItem of currentLinks) {
                if (explicitlyDeletedLinkIds.has(localItem.id)) continue;
                const cloudMatch = cloudById.get(localItem.id);
                combinedLinks.push(cloudMatch ?? localItem);
                seenIds.add(localItem.id);
              }
              for (const item of mappedCloudLinks) {
                if (
                  !seenIds.has(item.id) &&
                  !explicitlyDeletedLinkIds.has(item.id)
                ) {
                  combinedLinks.push(item);
                  seenIds.add(item.id);
                }
              }
              const merged = mergeCachedVideoDuration(
                combinedLinks,
                currentLinks
              );
              const consolidated = consolidateLinksAcrossGroups(
                merged,
                get().folders,
                activePinnedIds()
              );
              set({
                links: consolidated.links,
                isLoading: false,
              });
              return;
            }

            for (const [pendingId, pending] of pendingReorderOverrides.entries()) {
              if (now > pending.expiresAt) {
                pendingReorderOverrides.delete(pendingId);
                continue;
              }
              // Only keep unconfirmed local creates during a transient snapshot omission;
              // keeping previously seen or cached-only links would let reorder sync resurrect deletions.
              if (
                !cloudIds.has(pendingId) &&
                !explicitlyDeletedLinkIds.has(pendingId) &&
                canCreateUnconfirmedLink(pendingId, {
                  pendingLocalCreateIds,
                  everSeenCloudIds,
                })
              ) {
                mappedCloudLinks.push({
                  ...pending.item,
                  ...(pending.folder_id !== undefined
                    ? { folder_id: pending.folder_id }
                    : {}),
                  order_index: pending.order_index,
                });
                cloudIds.add(pendingId);
              }
            }

            const currentFolders = get().folders;
            const {
              links: mergedSnapshotLinks,
              toRestore: linksToRestoreToCloud,
            } = mergeCloudSnapshotLinks({
              cloudLinks: mappedCloudLinks,
              localLinks: get().links,
              folderIds: new Set(currentFolders.map((f) => f.id)),
              explicitlyDeletedIds: explicitlyDeletedLinkIds,
              restoringIds: restoredMissingCloudLinkIds,
              pendingLocalCreateIds,
              everSeenCloudIds,
              pendingOverrides: pendingReorderOverrides,
            });
            for (const item of linksToRestoreToCloud) {
              restoredMissingCloudLinkIds.add(item.id);
            }
            // Ids in this snapshot are confirmed: they are no longer pending local creates,
            // and if a later snapshot misses them they were deleted, not "not yet synced".
            for (const item of cloudLinks) {
              everSeenCloudIds.add(item.id);
              pendingLocalCreateIds.delete(item.id);
            }

            if (linksToRestoreToCloud.length > 0) {
              const fallbackFid =
                currentFolders[0]?.id || defaultSeedFolderId(user.uid);
              for (const itemToRestore of linksToRestoreToCloud) {
                const targetFolderObj = currentFolders.find(
                  (f) => f.id === itemToRestore.folder_id
                );
                void fb
                  .createLinkInFirestore(
                    user.uid,
                    itemToRestore,
                    itemToRestore.folder_id || fallbackFid,
                    targetFolderObj,
                    defaultSavedGroupName()
                  )
                  .catch(() => {
                    restoredMissingCloudLinkIds.delete(itemToRestore.id);
                  });
              }
            }

            const merged = mergeCachedVideoDuration(
              mergedSnapshotLinks,
              get().links
            );
            const consolidated = consolidateLinksAcrossGroups(
              merged,
              get().folders,
              activePinnedIds()
            );
            set({
              links: consolidated.links,
              cloudSyncStatus: 'synced',
              cloudLoadFailed: false,
              isLoading: false,
            });
          },
          (error) => {
            // Listener stopped (permission-denied, revoked token, ...): keep the board but
            // tell the user it no longer follows the cloud.
            console.error('Cloud sync listener error:', error);
            if (isStale()) return;
            const hasVisibleWorkspaceData =
              get().folders.length > 0 || get().links.length > 0;
            const noCloudDataLoaded =
              !hasConfirmedServerFoldersSnapshot &&
              !hasConfirmedServerLinksSnapshot &&
              !hasVisibleWorkspaceData;
            set({
              cloudSyncStatus: 'paused',
              cloudLoadFailed: noCloudDataLoaded,
              isLoading: false,
              errorMessage: storeErr().cloudSyncFailed,
            });
          },
          defaultSavedGroupName()
        ),
    });
    if (!unsubscribe || isStale()) {
      unsubscribe?.();
      return;
    }
    stopFirestoreSubscription();
    activeFirestoreUnsubscribe = unsubscribe;
  } catch (error) {
    console.error('Cloud sync setup error:', error);
    if (isStale()) return;
    const hasVisibleWorkspaceData =
      get().folders.length > 0 || get().links.length > 0;
    const noCloudDataLoaded =
      !hasConfirmedServerFoldersSnapshot &&
      !hasConfirmedServerLinksSnapshot &&
      !hasVisibleWorkspaceData;
    set({
      cloudSyncStatus: 'paused',
      cloudLoadFailed: noCloudDataLoaded,
      isLoading: false,
      errorMessage: storeErr().cloudSyncFailed,
    });
  }
}

export const useLinkStore = create<LinkStoreState>((set, get) => {
  const beginScrape = () => {
    activeScrapeCount += 1;
    if (!get().isScraping) {
      set({ isScraping: true });
    }
  };

  const endScrape = (uid: string | undefined, token: number) => {
    activeScrapeCount = Math.max(0, activeScrapeCount - 1);
    if (isActiveWorkspace(uid, token) && activeScrapeCount === 0 && get().isScraping) {
      set({ isScraping: false });
    }
  };

  return {
    authUser: null,
    isAuthReady: false,
    cloudSyncStatus: 'idle',
    cloudLoadFailed: false,
    links: [],
    folders: [],
    activeFolderId: null,
    cardDensity: 'rich',
    newlyCreatedGroupId: null,
    isImportingGroup: false,
    isLoading: true,
    isScraping: false,
    errorMessage: null,
    workspaceNotice: null,
    highlightedLinkId: null,
    highlightNonce: 0,

    fetchInitialData: async () => {
      // Signed-in workspaces come from the cached snapshot + Firestore (`syncAuthUser`).
      if (get().authUser) return;
      if (!get().isAuthReady) {
        // Keep loading active while a saved auth session is restoring so guest data never flashes.
        if (hasSyncAuthSessionHint(getBrowserStorage())) return;
        const hasSavedSession = await detectSavedAuthSession();
        if (get().authUser) return;
        if (hasSavedSession && !get().isAuthReady) return;
        if (!get().isLoading) return;
      }
      const guest = readGuestWorkspace();
      set({
        folders: guest.folders,
        links: guest.links,
        cloudSyncStatus: 'idle',
        cloudLoadFailed: false,
        isLoading: false,
        errorMessage: guest.errorMessage ?? get().errorMessage,
      });
    },

    syncAuthUser: async (user) => {
      const prevUser = get().authUser;
      const transition = planAuthTransition(prevUser, user);

      if (transition.kind === 'refresh' && user) {
        // Same uid (duplicate auth callback, profile edit, anonymous -> Google link):
        // update the summary only; the running session keeps its subscription.
        const sessionToken = authSessionToken;
        set({ authUser: user, isAuthReady: true });
        if (
          prevUser &&
          (prevUser.isAnonymous !== user.isAnonymous ||
            prevUser.displayName !== user.displayName ||
            prevUser.photoURL !== user.photoURL)
        ) {
          void loadFirebase()
            .then((fb) => {
              if (!isActiveWorkspace(user.uid, sessionToken)) return;
              return fb.upsertUserProfileInFirestore(user);
            })
            .catch((error) => {
              console.warn('Profile refresh skipped:', error);
            });
        }
        return;
      }
      // Still signed out (duplicate null callback or failed session restore):
      // finish loading the guest workspace if initial fetch deferred for a session hint.
      if (transition.kind === 'noop') {
        if (get().isLoading) {
          const guest = readGuestWorkspace();
          set({
            folders: guest.folders,
            links: guest.links,
            isAuthReady: true,
            cloudSyncStatus: 'idle',
            cloudLoadFailed: false,
            isLoading: false,
            errorMessage: guest.errorMessage ?? get().errorMessage,
          });
        } else {
          set({
            isAuthReady: true,
            cloudSyncStatus: 'idle',
            cloudLoadFailed: false,
          });
        }
        return;
      }

      if (!prevUser) {
        // Flush any debounced guest edit before reading guest storage to seed the cloud.
        flushPendingPersist();
      } else {
        cancelPendingPersist();
        lastSignedInCacheUid = null;
        lastSignedInRaw = null;
      }

      const session = ++authSessionToken;
      stopFirestoreSubscription();
      // Capture an anonymous workspace before it is replaced: it is merged into the new account.
      const carriedWorkspace =
        transition.kind === 'switch' && transition.carryAnonymousWorkspace
          ? { folders: get().folders, links: get().links }
          : null;
      resetSessionState();

      if (!user) {
        if (transition.kind !== 'sign-out') return;
        clearVideoMetaCache();
        // Restore the guest workspace in the same update that clears authUser, so the
        // persistence subscriber never writes the signed-in board into the guest key.
        const guest = readGuestWorkspace();
        set({
          authUser: null,
          isAuthReady: true,
          cloudSyncStatus: 'idle',
          cloudLoadFailed: false,
          isScraping: false,
          activeFolderId: null,
          workspaceNotice: null,
          highlightedLinkId: null,
          folders: guest.folders,
          links: guest.links,
          isLoading: false,
          errorMessage: guest.errorMessage,
        });
        removeSignedInCache(transition.clearCacheUid);
        return;
      }

      if (transition.kind === 'switch' && transition.clearCacheUid) {
        clearVideoMetaCache();
      }

      const storage = getBrowserStorage();
      // Seed the cloud from the stored guest workspace (incl. hidden twins), not from memory,
      // plus the anonymous account being left behind (if any).
      const guestSeed = storage
        ? loadGuestWorkspace(storage).data
        : { folders: [], links: [] };
      const seedFolders = [
        ...guestSeed.folders,
        ...(carriedWorkspace?.folders ?? []),
      ];
      const seedLinks = [
        ...guestSeed.links,
        ...(carriedWorkspace?.links ?? []),
      ];
      const alreadySeededIds = storage
        ? loadSeededGuestIds(storage, user.uid)
        : new Set<string>();
      // The signed-in cache is rebuildable: an invalid value is ignored, never quarantined.
      const cachedUserSnapshot = storage
        ? loadWorkspace(storage, signedInCacheKey(user.uid), Date.now(), {
            quarantine: false,
          })
        : null;
      const hasCachedUserSnapshot =
        cachedUserSnapshot?.status === 'ok' && cachedUserSnapshot.raw !== null;
      lastSignedInCacheUid = user.uid;
      lastSignedInRaw = hasCachedUserSnapshot ? cachedUserSnapshot.raw : null;
      hiddenGuestDuplicates = [];
      set({
        authUser: user,
        isAuthReady: true,
        cloudSyncStatus: 'connecting',
        cloudLoadFailed: false,
        isScraping: false,
        activeFolderId: null,
        workspaceNotice: null,
        highlightedLinkId: null,
        folders: hasCachedUserSnapshot
          ? sanitizeFolderHierarchy(cachedUserSnapshot.data.folders)
          : [],
        links: hasCachedUserSnapshot ? cachedUserSnapshot.data.links : [],
        isLoading: !hasCachedUserSnapshot,
        errorMessage: null,
      });
      if (transition.kind === 'switch' && transition.clearCacheUid) {
        removeSignedInCache(transition.clearCacheUid);
      }

      await startCloudSyncForUser({
        user,
        session,
        seedFolders,
        seedLinks,
        alreadySeededIds,
        storage,
      });
    },

    reconnectCloudSync: async () => {
      const user = get().authUser;
      if (!user) return;
      const session = ++authSessionToken;
      stopFirestoreSubscription();
      hasConfirmedServerLinksSnapshot = false;
      hasConfirmedServerFoldersSnapshot = false;
      const hasLocalData = get().folders.length > 0 || get().links.length > 0;
      set({
        cloudSyncStatus: 'connecting',
        cloudLoadFailed: false,
        isLoading: !hasLocalData,
        errorMessage: null,
      });

      const storage = getBrowserStorage();
      await startCloudSyncForUser({
        user,
        session,
        seedFolders: [],
        seedLinks: [],
        alreadySeededIds: new Set<string>(),
        storage,
        skipSeed: true,
      });
    },

    setActiveFolderId: (folderId) => set({ activeFolderId: folderId }),
    initCardDensity: () => {
      if (typeof window === 'undefined') return;
      try {
        const saved = window.localStorage.getItem(CARD_DENSITY_STORAGE_KEY);
        if (saved === 'compact' || saved === 'rich') {
          set({ cardDensity: saved });
        }
      } catch {
        // Ignore unreadable storage (privacy mode)
      }
    },
    setCardDensity: (density) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(CARD_DENSITY_STORAGE_KEY, density);
        } catch {
          // Ignore storage write failure
        }
      }
      set({ cardDensity: density });
    },
    clearNewlyCreatedGroupId: () => set({ newlyCreatedGroupId: null }),
    setErrorMessage: (message) => {
      if (message === null) {
        guestSaveFailed = false;
      }
      set({ errorMessage: message });
    },
    clearError: () => {
      guestSaveFailed = false;
      set({ errorMessage: null });
    },
    // Preserve `highlightedLinkId` so a timed-out toast never cancels a Ctrl+K card highlight.
    clearNotice: () => set({ workspaceNotice: null }),
    cancelActiveScrape: () => {
      abortActiveScrapeControllers();
      if (activeScrapeCount > 0 || get().isScraping) {
        activeScrapeCount = 0;
        set({ isScraping: false });
      }
    },
    cancelActiveImport: () => {
      activeImportToken += 1;
      if (get().isImportingGroup) {
        set({ isImportingGroup: false });
      }
    },
    notifyPopupsBlocked: (blockedCount) => {
      if (blockedCount <= 0) return;
      set({
        workspaceNotice: {
          id: `popups-${Date.now()}`,
          kind: 'popups-blocked',
          blockedCount,
        },
      });
    },
    clearHighlightedLinkId: () => set({ highlightedLinkId: null }),
    highlightLink: (linkId) => {
      const { links, folders } = get();
      const target = links.find((l) => l.id === linkId);
      if (!target) return;
      const targetFolder = target.folder_id
        ? folders.find((f) => f.id === target.folder_id) ?? null
        : null;
      if (targetFolder?.collapsed) {
        void get().updateFolder(targetFolder.id, { collapsed: false });
      }
      set((state) => ({
        highlightedLinkId: linkId,
        highlightNonce: state.highlightNonce + 1,
        activeFolderId: targetFolder ? targetFolder.id : null,
      }));
    },

    addLink: async (payload, options) => {
      const externalSignal = options?.signal;
      if (externalSignal?.aborted) {
        return null;
      }
      const validation = validateUserUrlInput(payload.url);
      if (!validation.ok) {
        set({
          errorMessage:
            validation.reason === 'too-long'
              ? storeErr().urlTooLong
              : storeErr().invalidUrl,
        });
        return null;
      }
      let parsedUrl: URL;
      try {
        parsedUrl = parseHttpUrl(validation.url);
      } catch (error) {
        set({
          errorMessage:
            error instanceof UrlTooLongError
              ? storeErr().urlTooLong
              : storeErr().invalidUrl,
        });
        return null;
      }
      const linkUrl = parsedUrl.toString();
      const urlKey = normalizeLinkUrlKey(linkUrl) || linkUrl;
      const existingInFlight = inFlightAddByUrlKey.get(urlKey);
      if (existingInFlight) {
        return existingInFlight;
      }

      const runAddLink = async (): Promise<LinkItem | null> => {
        // The workspace this add belongs to: after any await, a sign-in/out means the
        // result must not land in the other workspace (guest key or another account).
        const sessionUser = get().authUser;
        const sessionUid = sessionUser?.uid;
        const sessionToken = authSessionToken;
        const userAbortController = new AbortController();
        const onExternalAbort = () => userAbortController.abort();
        if (externalSignal) {
          if (externalSignal.aborted) {
            return null;
          }
          externalSignal.addEventListener('abort', onExternalAbort, {
            once: true,
          });
        }
        activeScrapeControllers.add(userAbortController);
        beginScrape();
        set({
          errorMessage: null,
          workspaceNotice: null,
          highlightedLinkId: null,
        });

        try {
          const previousLinks = get().links;
          const previousFolders = get().folders;
          const normalizedPayloadFolderId =
            payload.folder_id && payload.folder_id !== '__ungrouped__'
              ? payload.folder_id
              : null;
          // A stale/deleted target folder must not move an existing tab into nowhere.
          const knownPayloadFolderId =
            normalizedPayloadFolderId &&
            previousFolders.some((f) => f.id === normalizedPayloadFolderId)
              ? normalizedPayloadFolderId
              : null;

          const preExistingDuplicate = findDuplicateLinkByUrl(
            linkUrl,
            previousLinks,
            previousFolders
          );

          if (preExistingDuplicate) {
            if (
              knownPayloadFolderId &&
              preExistingDuplicate.folder_id !== knownPayloadFolderId
            ) {
              await get().reorderLink(
                preExistingDuplicate.id,
                knownPayloadFolderId,
                payload.target_link_id ?? null,
                payload.position ?? 'after'
              );
              if (
                userAbortController.signal.aborted ||
                !isActiveWorkspace(sessionUid, sessionToken)
              ) {
                return null;
              }
              const movedDuplicate =
                get().links.find(
                  (item) => item.id === preExistingDuplicate.id
                ) ?? {
                  ...preExistingDuplicate,
                  folder_id: knownPayloadFolderId,
                };
              set({
                highlightedLinkId: movedDuplicate.id,
                activeFolderId: knownPayloadFolderId,
                workspaceNotice: null,
              });
              return movedDuplicate;
            }

            const immediateConsolidated = consolidateLinksAcrossGroups(
              previousLinks,
              previousFolders,
              activePinnedIds()
            );
            if (!sessionUser) {
              mergeHiddenGuestDuplicates(
                immediateConsolidated.removedDuplicateLinks
              );
            }
            const immediateKept =
              immediateConsolidated.links.find(
                (item) => item.id === preExistingDuplicate.id
              ) ?? preExistingDuplicate;

            set({
              links: immediateConsolidated.links,
              highlightedLinkId: immediateKept.id,
              activeFolderId: immediateKept.folder_id ?? get().activeFolderId,
              workspaceNotice: null,
            });

            void persistConsolidatedState(
              immediateConsolidated,
              sessionUser,
              sessionToken
            );

            const needsMetadataEnrichment =
              isPlaceholderLikeTitle(
                immediateKept.title,
                immediateKept.domain
              ) ||
              !immediateKept.favicon ||
              isGoogleFaviconProxyUrl(immediateKept.favicon);

            if (!needsMetadataEnrichment) {
              return immediateKept;
            }
          }

          // Metadata always comes from the stateless scraper (guest and signed-in alike);
          // a failed scrape falls back to locally derived metadata so adding never fails.
          const metadata = await fetchScrapedMetadata(
            linkUrl,
            userAbortController.signal
          );
          if (
            userAbortController.signal.aborted ||
            !isActiveWorkspace(sessionUid, sessionToken)
          ) {
            return null;
          }
          const fallbackDomain = parsedUrl.hostname.replace(/^www\./i, '');
          const ytId = extractYouTubeVideoIdFromUrl(linkUrl);
          const authUser = sessionUser;
          const nowIso = new Date().toISOString();

          const trimmedPayloadTitle = payload.title?.trim() || '';
          const resolvedTitle =
            trimmedPayloadTitle &&
            (!isPlaceholderLikeTitle(trimmedPayloadTitle, fallbackDomain) ||
              !metadata?.title)
              ? trimmedPayloadTitle
              : metadata?.title || fallbackDomain;

          const resolvedReadingMinutes = clampReadingMinutes(
            metadata?.reading_minutes
          );

          const createdLink: LinkItem = {
            id: makeUniqueId('lnk'),
            user_id: authUser?.uid || 'usr-local',
            folder_id: null,
            url: linkUrl,
            domain: metadata?.domain || fallbackDomain,
            title: resolvedTitle.slice(0, MAX_LINK_TITLE_LENGTH),
            description:
              payload.description?.trim() ||
              metadata?.description ||
              (ytId
                ? `YouTube video clip (https://www.youtube.com/watch?v=${ytId}).`
                : `Saved link from ${fallbackDomain}.`),
            image_url: metadata
              ? metadata.image_url
              : ytId
              ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
              : null,
            favicon:
              metadata?.favicon ||
              (ytId
                ? 'https://www.youtube.com/favicon.ico'
                : resolveOriginFaviconUrl(linkUrl, fallbackDomain) ||
                  `https://www.google.com/s2/favicons?domain=${encodeURIComponent(fallbackDomain)}&sz=24`),
            status: payload.status ?? LinkStatus.UNREAD,
            tags: Array.isArray(payload.tags) ? payload.tags : [],
            reading_minutes: resolvedReadingMinutes,
            video_duration: metadata?.video_duration ?? null,
            channel_name: metadata?.channel_name ?? null,
            order_index: 0,
            created_at: nowIso,
            updated_at: nowIso,
            scrape_status: metadata?.scrape_status ?? 'degraded',
          };

          if (createdLink.video_duration || createdLink.channel_name) {
            writeVideoMetaCache(createdLink.id, createdLink.url, {
              video_duration: createdLink.video_duration ?? undefined,
              reading_minutes: createdLink.reading_minutes,
              channel_name: createdLink.channel_name ?? undefined,
            });
          }

          // Re-read state: it may have changed while the scrape was in flight.
          const currentLinks = get().links;
          const currentFolders = get().folders;

          // URL already saved: store nothing new, only enrich placeholder metadata with scraped values.
          const matchedDuplicate =
            (preExistingDuplicate &&
              currentLinks.find((item) => item.id === preExistingDuplicate.id)) ||
            findDuplicateLinkByUrl(linkUrl, currentLinks, currentFolders);
          if (matchedDuplicate) {
            const duplicatePatch: Partial<
              Pick<
                LinkItem,
                | 'title'
                | 'description'
                | 'image_url'
                | 'favicon'
                | 'reading_minutes'
                | 'scrape_status'
                | 'video_duration'
                | 'channel_name'
              >
            > = {};
            if (
              isPlaceholderLikeTitle(
                matchedDuplicate.title,
                matchedDuplicate.domain
              ) &&
              !isPlaceholderLikeTitle(createdLink.title, createdLink.domain)
            ) {
              duplicatePatch.title = createdLink.title;
              duplicatePatch.description =
                matchedDuplicate.description || createdLink.description;
              duplicatePatch.image_url =
                matchedDuplicate.image_url || createdLink.image_url;
              duplicatePatch.video_duration =
                matchedDuplicate.video_duration ||
                createdLink.video_duration ||
                null;
              duplicatePatch.channel_name =
                matchedDuplicate.channel_name ||
                createdLink.channel_name ||
                null;
            }
            if (
              (!matchedDuplicate.favicon ||
                isGoogleFaviconProxyUrl(matchedDuplicate.favicon)) &&
              createdLink.favicon &&
              !isGoogleFaviconProxyUrl(createdLink.favicon)
            ) {
              duplicatePatch.favicon = createdLink.favicon;
            }
            if (
              matchedDuplicate.scrape_status !== 'ok' &&
              createdLink.scrape_status === 'ok'
            ) {
              duplicatePatch.scrape_status = 'ok';
              if (
                matchedDuplicate.reading_minutes <= 0 &&
                createdLink.reading_minutes > 0
              ) {
                duplicatePatch.reading_minutes = createdLink.reading_minutes;
              }
            }
            if (Object.keys(duplicatePatch).length > 0) {
              await get().updateLink(matchedDuplicate.id, duplicatePatch);
              if (
                userAbortController.signal.aborted ||
                !isActiveWorkspace(sessionUid, sessionToken)
              ) {
                return null;
              }
            }
            const keptLink =
              get().links.find((item) => item.id === matchedDuplicate.id) ??
              matchedDuplicate;
            set({
              errorMessage: null,
              highlightedLinkId: keptLink.id,
              activeFolderId: keptLink.folder_id ?? get().activeFolderId,
              workspaceNotice: null,
            });
            return keptLink;
          }

          // Ignore stale/deleted target folder ids; auto-route by source only when no explicit folder was given.
          const explicitFolderId =
            normalizedPayloadFolderId &&
            currentFolders.some((f) => f.id === normalizedPayloadFolderId)
              ? normalizedPayloadFolderId
              : null;
          const matchedExistingFolderId = explicitFolderId
            ? null
            : findExistingGroupForLinkSource(
                createdLink,
                currentLinks,
                currentFolders,
                createdLink.id
              );

          // No folder at all: deterministic default id so retries never create duplicate default groups.
          const fallbackFolderId =
            explicitFolderId ||
            matchedExistingFolderId ||
            currentFolders[0]?.id ||
            defaultSeedFolderId(authUser?.uid ?? 'usr-local');

          const finalCreatedLink: LinkItem = {
            ...createdLink,
            folder_id: fallbackFolderId,
          };

          const createdDefaultFolder = !currentFolders.some(
            (f) => f.id === fallbackFolderId
          );
          const targetFolderObj: Folder =
            currentFolders.find((f) => f.id === fallbackFolderId) ?? {
              id: fallbackFolderId,
              user_id: authUser?.uid || 'usr-local',
              name: defaultSavedGroupName(),
              parent_id: null,
              order_index: 0,
              color: 'blue' as const,
              collapsed: false,
            };

          const nextFolders = createdDefaultFolder
            ? [...currentFolders, targetFolderObj]
            : currentFolders;

          if (payload.target_link_id) {
            manuallyMovedLinkIds.add(finalCreatedLink.id);
          }

          const positionedCandidateLinks = placeNewLinkInLane(
            currentLinks,
            finalCreatedLink,
            payload.target_link_id,
            payload.position
          );

          const mergedLinks = mergeCachedVideoDuration(
            positionedCandidateLinks,
            currentLinks
          );
          const consolidated = consolidateLinksAcrossGroups(
            mergedLinks,
            nextFolders,
            activePinnedIds()
          );
          if (!authUser) {
            mergeHiddenGuestDuplicates(consolidated.removedDuplicateLinks);
          }

          const placedLink =
            consolidated.links.find((item) => item.id === finalCreatedLink.id) ??
            finalCreatedLink;
          // Lane siblings renumbered by the insert: their order is synced too, and pinned so
          // a snapshot arriving before those writes cannot revert it.
          const renumberedSiblings = changedOrderLinks(
            currentLinks,
            consolidated.links
          ).filter(
            (item) =>
              item.id !== placedLink.id &&
              item.folder_id === placedLink.folder_id
          );

          const syncToCloud = Boolean(authUser);
          if (syncToCloud) {
            // Mark as an unconfirmed local create so snapshots may restore it until confirmed.
            pendingLocalCreateIds.add(placedLink.id);
            if (renumberedSiblings.length > 0) {
              holdReorderOverrides(renumberedSiblings, null);
            }
          }

          set({
            folders: nextFolders,
            links: consolidated.links,
            errorMessage: null,
            workspaceNotice: null,
            highlightedLinkId: placedLink.id,
            activeFolderId: placedLink.folder_id ?? fallbackFolderId,
          });

          if (authUser && syncToCloud) {
            void (async () => {
              let fb: Awaited<ReturnType<typeof loadFirebase>>;
              try {
                fb = await loadFirebase();
                if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
                await fb.createLinkInFirestore(
                  authUser.uid,
                  placedLink,
                  placedLink.folder_id ?? fallbackFolderId,
                  targetFolderObj,
                  defaultSavedGroupName()
                );
              } catch (cloudErr) {
                console.warn('Cloud link sync failed:', cloudErr);
                pendingLocalCreateIds.delete(placedLink.id);
                manuallyMovedLinkIds.delete(placedLink.id);
                pendingReorderOverrides.delete(placedLink.id);
                if (isActiveWorkspace(authUser.uid, sessionToken)) {
                  const latestLinks = get().links.filter(
                    (item) => item.id !== placedLink.id
                  );
                  const latestFolders =
                    createdDefaultFolder &&
                    !latestLinks.some((l) => l.folder_id === fallbackFolderId)
                      ? get().folders.filter((f) => f.id !== fallbackFolderId)
                      : get().folders;
                  set({
                    folders: latestFolders,
                    links: latestLinks,
                    highlightedLinkId:
                      get().highlightedLinkId === placedLink.id
                        ? null
                        : get().highlightedLinkId,
                    errorMessage: storeErr().cloudSaveFailed,
                  });
                }
                return;
              }
              if (
                renumberedSiblings.length > 0 &&
                isActiveWorkspace(authUser.uid, sessionToken)
              ) {
                try {
                  await fb.syncReorderedLinksInFirestore(
                    authUser.uid,
                    placedLink.id,
                    renumberedSiblings,
                    get().folders,
                    canCreateUnconfirmedLink(placedLink.id, {
                      pendingLocalCreateIds,
                      everSeenCloudIds,
                    }),
                    defaultSavedGroupName()
                  );
                } catch (cloudErr) {
                  console.warn('Cloud reorder sync warning:', cloudErr);
                }
              }
            })();
          }

          void persistConsolidatedState(consolidated, authUser, sessionToken);

          return placedLink;
        } catch (error) {
          if (userAbortController.signal.aborted || isAbortError(error)) {
            return null;
          }
          console.error('Add link failed:', error);
          if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
          set({
            errorMessage: storeErr().addFailed,
          });
          return null;
        } finally {
          activeScrapeControllers.delete(userAbortController);
          externalSignal?.removeEventListener('abort', onExternalAbort);
          endScrape(sessionUid, sessionToken);
        }
      };

      const taskPromise: Promise<LinkItem | null> = runAddLink().finally(() => {
        // A sign-in/out may have replaced the map entry with a new session's add.
        if (inFlightAddByUrlKey.get(urlKey) === taskPromise) {
          inFlightAddByUrlKey.delete(urlKey);
        }
      });

      inFlightAddByUrlKey.set(urlKey, taskPromise);
      return taskPromise;
    },

    updateLink: async (id, patch) => {
      const previousLinks = get().links;
      const currentFolders = get().folders;
      const targetLink = previousLinks.find((item) => item.id === id);
      if (!targetLink) return;
      // Rules are the real enforcement; this keeps a bad patch from vanishing a card locally
      // or auto-creating a cloud folder for an id the user does not have.
      if (validateLinkPatch(patch, currentFolders)) {
        set({ errorMessage: storeErr().invalidTabUpdate });
        return;
      }

      if (patch.video_duration || patch.channel_name) {
        writeVideoMetaCache(id, targetLink.url, {
          video_duration:
            patch.video_duration ?? targetLink.video_duration ?? undefined,
          reading_minutes: patch.reading_minutes ?? targetLink.reading_minutes,
          channel_name:
            patch.channel_name ?? targetLink.channel_name ?? undefined,
        });
      }

      const pendingOverride = pendingReorderOverrides.get(id);
      const effectivePatch = {
        ...patch,
        ...(patch.folder_id === undefined &&
        pendingOverride?.folder_id !== undefined
          ? { folder_id: pendingOverride.folder_id }
          : {}),
        ...(patch.order_index === undefined &&
        pendingOverride?.order_index !== undefined
          ? { order_index: pendingOverride.order_index }
          : {}),
      };

      let nextLinks = previousLinks.map((item) =>
        item.id === id ? { ...item, ...effectivePatch } : item
      );

      const folderChanged =
        effectivePatch.folder_id !== undefined &&
        effectivePatch.folder_id !== targetLink.folder_id;

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      let consolidated: ConsolidateLinksResult | null = null;

      if (folderChanged) {
        if (
          patch.folder_id !== undefined &&
          patch.folder_id !== targetLink.folder_id
        ) {
          nextLinks = moveAndReorderGroupLinks(nextLinks, {
            linkId: id,
            targetFolderId: patch.folder_id,
            position: 'after',
          });
        }

        consolidated = consolidateLinksAcrossGroups(
          nextLinks,
          currentFolders,
          activePinnedIds()
        );
        nextLinks = consolidated.links;

        const updatedItemAfterConsolidation = nextLinks.find(
          (item) => item.id === id
        );
        if (
          updatedItemAfterConsolidation &&
          updatedItemAfterConsolidation.folder_id !== targetLink.folder_id
        ) {
          effectivePatch.folder_id = updatedItemAfterConsolidation.folder_id;
          effectivePatch.order_index = updatedItemAfterConsolidation.order_index;
        }

        if (!authUser) {
          mergeHiddenGuestDuplicates(consolidated.removedDuplicateLinks);
        }
      }

      set({ links: nextLinks });

      if (consolidated) {
        void persistConsolidatedState(consolidated, authUser, sessionToken);

        if (consolidated.removedDuplicateLinks.some((d) => d.id === id)) {
          return;
        }
      }

      const hasFirestoreFields =
        patch.title !== undefined ||
        patch.description !== undefined ||
        (patch.folder_id !== undefined && patch.folder_id !== null) ||
        patch.status !== undefined ||
        patch.order_index !== undefined ||
        patch.channel_name !== undefined ||
        patch.video_duration !== undefined ||
        patch.image_url !== undefined ||
        patch.favicon !== undefined ||
        patch.reading_minutes !== undefined ||
        patch.scrape_status !== undefined ||
        patch.tags !== undefined;

      try {
        if (authUser && hasFirestoreFields) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          const targetFolder =
            typeof effectivePatch.folder_id === 'string'
              ? get().folders.find((f) => f.id === effectivePatch.folder_id)
              : undefined;
          await fb.updateLinkInFirestore(
            id,
            effectivePatch,
            targetFolder,
            defaultSavedGroupName()
          );
        }
      } catch (error) {
        console.warn('Cloud link update failed:', error);
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        // Targeted entity rollback: restore only the patched fields of `id` without clobbering other edits.
        const revertedFields: Partial<LinkItem> = {};
        if (patch.title !== undefined) revertedFields.title = targetLink.title;
        if (patch.description !== undefined)
          revertedFields.description = targetLink.description;
        if (patch.folder_id !== undefined) {
          revertedFields.folder_id = targetLink.folder_id;
          revertedFields.order_index = targetLink.order_index;
        }
        if (patch.status !== undefined)
          revertedFields.status = targetLink.status;
        if (patch.order_index !== undefined)
          revertedFields.order_index = targetLink.order_index;
        if (patch.image_url !== undefined)
          revertedFields.image_url = targetLink.image_url;
        if (patch.favicon !== undefined)
          revertedFields.favicon = targetLink.favicon;
        if (patch.reading_minutes !== undefined)
          revertedFields.reading_minutes = targetLink.reading_minutes;
        if (patch.scrape_status !== undefined)
          revertedFields.scrape_status = targetLink.scrape_status;
        if (patch.video_duration !== undefined)
          revertedFields.video_duration = targetLink.video_duration;
        if (patch.channel_name !== undefined)
          revertedFields.channel_name = targetLink.channel_name;
        if (patch.tags !== undefined) revertedFields.tags = targetLink.tags;

        set({
          links: get().links.map((item) =>
            item.id === id ? { ...item, ...revertedFields } : item
          ),
          errorMessage: storeErr().cloudSaveFailed,
        });
      }
    },

    reorderLink: async (
      linkId,
      targetFolderId,
      targetLinkId = null,
      position = 'after'
    ) => {
      if (!linkId) return;
      if (targetLinkId && linkId === targetLinkId) return;

      const currentFolders = get().folders;
      const authUser = get().authUser;
      let resolvedTargetFolderId =
        targetFolderId && targetFolderId !== '__ungrouped__'
          ? targetFolderId
          : null;

      if (resolvedTargetFolderId) {
        if (!currentFolders.some((f) => f.id === resolvedTargetFolderId)) {
          return;
        }
      } else if (authUser) {
        // Signed-in Firestore rules require a non-null folder_id; route ungrouped drops to the first folder if any.
        if (currentFolders.length === 0) return;
        resolvedTargetFolderId = currentFolders[0].id;
      }

      const previousLinks = get().links;
      const movingLink = previousLinks.find((item) => item.id === linkId);
      if (!movingLink) return;

      const prevById = new Map(previousLinks.map((item) => [item.id, item]));
      const rawReorderedLinks = moveAndReorderGroupLinks(previousLinks, {
        linkId,
        targetFolderId: resolvedTargetFolderId,
        targetLinkId,
        position,
      });

      // Explicitly ensure remaining items (item.id !== linkId) never have their source folder_id mutated
      const nextLinks = rawReorderedLinks.map((item) => {
        if (item.id === linkId) {
          return item;
        }
        const prevItem = prevById.get(item.id);
        if (prevItem && prevItem.folder_id !== item.folder_id) {
          return {
            ...item,
            folder_id: prevItem.folder_id,
          };
        }
        return item;
      });

      // Other items keep their folder (restored above), so only the moved link can differ in folder_id.
      const changedLinks = changedOrderLinks(previousLinks, nextLinks);

      const isSameOrderAndFolder =
        changedLinks.length === 0 &&
        nextLinks.every(
          (item, index) => item.id === previousLinks[index]?.id
        );

      if (isSameOrderAndFolder) {
        return;
      }

      manuallyMovedLinkIds.add(linkId);
      holdReorderOverrides(changedLinks, linkId);

      set({
        links: nextLinks,
        errorMessage: null,
      });

      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          const stillInCloud = await fb.syncReorderedLinksInFirestore(
            authUser.uid,
            linkId,
            changedLinks,
            get().folders,
            canCreateUnconfirmedLink(linkId, {
              pendingLocalCreateIds,
              everSeenCloudIds,
            }),
            defaultSavedGroupName()
          );
          // Deleted on another device (or only in the cached snapshot): drop it, never re-create.
          if (!stillInCloud && isActiveWorkspace(authUser.uid, sessionToken)) {
            manuallyMovedLinkIds.delete(linkId);
            pendingReorderOverrides.delete(linkId);
            set({ links: get().links.filter((item) => item.id !== linkId) });
          }
        } catch (cloudError) {
          console.warn('Cloud reorder sync failed:', cloudError);
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            set({ errorMessage: storeErr().reorderFailed });
          }
        }
      }
    },

    deleteLink: async (id) => {
      explicitlyDeletedLinkIds.add(id);
      pendingLocalCreateIds.delete(id);
      manuallyMovedLinkIds.delete(id);
      pendingReorderOverrides.delete(id);
      const previousLinks = get().links;
      const deletedLink = previousLinks.find((item) => item.id === id) ?? null;
      const noticeId = deletedLink
        ? `del-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        : null;

      if (deletedLink) {
        deletedLinkStack.push(deletedLink);
        if (deletedLinkStack.length > MAX_UNDO_STACK_SIZE) {
          deletedLinkStack.shift();
        }
        pruneVideoMetaCache([deletedLink]);
      }

      set({
        links: previousLinks.filter((item) => item.id !== id),
        ...(deletedLink && noticeId
          ? {
              workspaceNotice: {
                id: noticeId,
                kind: 'link-deleted' as const,
                linkTitle:
                  deletedLink.title || deletedLink.domain || deletedLink.url,
                deletedLink,
                folderId: deletedLink.folder_id,
              },
            }
          : {}),
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.deleteLinkInFirestore(id);
        }
      } catch (error) {
        console.warn('Cloud link delete failed:', error);
        explicitlyDeletedLinkIds.delete(id);
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        if (deletedLink) {
          const stackIdx = deletedLinkStack.findIndex(
            (item) => item.id === deletedLink.id
          );
          if (stackIdx !== -1) {
            deletedLinkStack.splice(stackIdx, 1);
          }
          if (deletedLink.video_duration || deletedLink.channel_name) {
            writeVideoMetaCache(deletedLink.id, deletedLink.url, {
              video_duration: deletedLink.video_duration ?? undefined,
              reading_minutes: deletedLink.reading_minutes,
              channel_name: deletedLink.channel_name ?? undefined,
            });
          }
        }
        // Targeted entity rollback: re-insert only the failed link without overwriting concurrent changes.
        const currentLinks = get().links;
        const alreadyPresent =
          !deletedLink || currentLinks.some((item) => item.id === deletedLink.id);
        const restoredLinks =
          deletedLink && !alreadyPresent
            ? moveAndReorderGroupLinks([...currentLinks, deletedLink], {
                linkId: deletedLink.id,
                targetFolderId: deletedLink.folder_id,
                targetIndex: deletedLink.order_index,
              })
            : currentLinks;
        const currentNotice = get().workspaceNotice;
        set({
          links: restoredLinks,
          workspaceNotice:
            noticeId && currentNotice?.id === noticeId ? null : currentNotice,
          errorMessage: storeErr().deleteFailed,
        });
      }
    },

    restoreDeletedLink: async (deletedLink) => {
      const state = get();
      const authUser = state.authUser;
      const sessionToken = authSessionToken;

      const stackIdx = deletedLinkStack.findIndex(
        (item) => item.id === deletedLink.id
      );
      if (stackIdx !== -1) {
        deletedLinkStack.splice(stackIdx, 1);
      }

      // Duplicate-URL guard: if the user already re-saved this URL, highlight it instead of duplicating.
      const existingDuplicate = findDuplicateLinkByUrl(
        deletedLink.url,
        state.links,
        state.folders
      );
      if (existingDuplicate) {
        set((curr) => ({
          workspaceNotice: null,
          highlightedLinkId: existingDuplicate.id,
          highlightNonce: curr.highlightNonce + 1,
          activeFolderId: existingDuplicate.folder_id ?? curr.activeFolderId,
        }));
        return;
      }

      const originalFolderExists = Boolean(
        deletedLink.folder_id &&
          state.folders.some((f) => f.id === deletedLink.folder_id)
      );
      let nextFolders = state.folders;
      let createdDefaultFolder = false;
      let targetFolderId: string | null = originalFolderExists
        ? deletedLink.folder_id
        : (state.folders[0]?.id ?? null);
      let fallbackFolderName: string | null = null;

      if (!originalFolderExists) {
        if (targetFolderId) {
          fallbackFolderName =
            state.folders.find((f) => f.id === targetFolderId)?.name ??
            defaultSavedGroupName();
        } else {
          const defaultId = defaultSeedFolderId(authUser?.uid ?? 'usr-local');
          const defaultName = defaultSavedGroupName();
          const defaultFolder: Folder = {
            id: defaultId,
            user_id: authUser?.uid || 'usr-local',
            name: defaultName,
            parent_id: null,
            order_index: 0,
            color: 'blue',
            collapsed: false,
          };
          nextFolders = [defaultFolder];
          targetFolderId = defaultId;
          fallbackFolderName = defaultName;
          createdDefaultFolder = true;
        }
      }

      // Re-create with a fresh id so Undo never collides with Firestore delete snapshots.
      const now = new Date().toISOString();
      const restoredId = makeUniqueId('lnk');
      const restoredLink: LinkItem = {
        ...deletedLink,
        id: restoredId,
        user_id: authUser?.uid || deletedLink.user_id || 'usr-local',
        folder_id: targetFolderId,
        updated_at: now,
      };

      const reordered = moveAndReorderGroupLinks(
        [...state.links, restoredLink],
        {
          linkId: restoredId,
          targetFolderId,
          targetIndex: deletedLink.order_index,
        }
      );
      const placedLink =
        reordered.find((item) => item.id === restoredId) ?? restoredLink;
      const siblingUpdates = changedOrderLinks(state.links, reordered).filter(
        (item) => item.id !== restoredId
      );

      if (placedLink.video_duration || placedLink.channel_name) {
        writeVideoMetaCache(placedLink.id, placedLink.url, {
          video_duration: placedLink.video_duration ?? undefined,
          reading_minutes: placedLink.reading_minutes,
          channel_name: placedLink.channel_name ?? undefined,
        });
      }

      if (authUser) {
        pendingLocalCreateIds.add(restoredId);
        if (siblingUpdates.length > 0) {
          holdReorderOverrides(siblingUpdates, null);
        }
      }

      const nextNotice: WorkspaceNotice | null =
        !originalFolderExists && fallbackFolderName
          ? {
              id: `restored-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              kind: 'link-restored-fallback',
              linkTitle:
                placedLink.title || placedLink.domain || placedLink.url,
              folderName: fallbackFolderName,
              folderId: targetFolderId,
            }
          : null;

      set((curr) => ({
        folders: nextFolders,
        links: reordered,
        workspaceNotice: nextNotice,
        highlightedLinkId: restoredId,
        highlightNonce: curr.highlightNonce + 1,
        activeFolderId: targetFolderId ?? curr.activeFolderId,
        errorMessage: null,
      }));

      if (authUser && targetFolderId) {
        const targetFolder = nextFolders.find((f) => f.id === targetFolderId);
        let fb: Awaited<ReturnType<typeof loadFirebase>>;
        try {
          fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.createLinkInFirestore(
            authUser.uid,
            placedLink,
            targetFolderId,
            targetFolder,
            defaultSavedGroupName()
          );
        } catch (error) {
          console.warn('Cloud link restore failed:', error);
          pendingLocalCreateIds.delete(restoredId);
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          const remainingLinks = get().links.filter(
            (item) => item.id !== restoredId
          );
          const remainingFolders =
            createdDefaultFolder &&
            !remainingLinks.some((l) => l.folder_id === targetFolderId)
              ? get().folders.filter((f) => f.id !== targetFolderId)
              : get().folders;
          set({
            folders: remainingFolders,
            links: remainingLinks,
            workspaceNotice: null,
            errorMessage: storeErr().restoreFailed,
          });
          return;
        }

        if (
          siblingUpdates.length > 0 &&
          isActiveWorkspace(authUser.uid, sessionToken)
        ) {
          try {
            await fb.syncReorderedLinksInFirestore(
              authUser.uid,
              placedLink.id,
              siblingUpdates,
              get().folders,
              canCreateUnconfirmedLink(placedLink.id, {
                pendingLocalCreateIds,
                everSeenCloudIds,
              }),
              defaultSavedGroupName()
            );
          } catch (error) {
            // Link itself is already created in Firestore; keep it locally and only report reorder sync issue.
            console.warn('Cloud restore sibling reorder failed:', error);
            if (isActiveWorkspace(authUser.uid, sessionToken)) {
              set({ errorMessage: storeErr().reorderFailed });
            }
          }
        }
      }
    },

    undoLastDelete: async () => {
      const notice = get().workspaceNotice;
      const candidate =
        notice?.kind === 'link-deleted'
          ? notice.deletedLink
          : deletedLinkStack[deletedLinkStack.length - 1] ?? null;
      if (!candidate) return false;
      await get().restoreDeletedLink(candidate);
      return true;
    },

    createFolder: async (name, parentId, color) => {
      const sessionUid = get().authUser?.uid;
      const sessionToken = authSessionToken;
      const authUser = get().authUser;
      const currentFolders = get().folders;

      const normalizedParentId =
        typeof parentId === 'string' && parentId.trim()
          ? parentId.trim()
          : null;
      if (!canSetFolderParent(currentFolders, null, normalizedParentId)) {
        set({ errorMessage: storeErr().invalidFolderMove });
        return null;
      }

      let createdFolder: Folder;
      try {
        createdFolder = buildFolder(
          name,
          normalizedParentId,
          color,
          currentFolders,
          authUser?.uid || 'usr-local'
        );
      } catch {
        set({ errorMessage: storeErr().emptyGroupName });
        return null;
      }

      set({
        folders: [...currentFolders, createdFolder],
        activeFolderId: createdFolder.id,
        errorMessage: null,
      });

      try {
        if (authUser) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return null;
          await fb.createFolderInFirestore(authUser.uid, createdFolder);
        }
        return createdFolder;
      } catch (error) {
        console.warn('Cloud folder create failed:', error);
        if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
        set((curr) => ({
          folders: curr.folders.filter((f) => f.id !== createdFolder.id),
          activeFolderId:
            curr.activeFolderId === createdFolder.id
              ? null
              : curr.activeFolderId,
          errorMessage: storeErr().createGroupFailed,
        }));
        return null;
      }
    },

    createFolderWithLinks: async ({
      name,
      color,
      parentId = null,
      tabs,
      focusInlineRename = true,
    }) => {
      const sessionUid = get().authUser?.uid;
      const sessionToken = authSessionToken;
      const importToken = activeImportToken;
      const authUser = get().authUser;
      const currentFolders = get().folders;
      const currentLinks = get().links;

      const normalizedParentId =
        typeof parentId === 'string' &&
        parentId.trim() &&
        canSetFolderParent(currentFolders, null, parentId.trim())
          ? parentId.trim()
          : null;

      let folderWithOrder: Folder;
      try {
        folderWithOrder = buildFolder(
          name,
          normalizedParentId,
          color,
          currentFolders,
          authUser?.uid || 'usr-local'
        );
      } catch {
        set({ errorMessage: storeErr().emptyGroupName });
        return null;
      }

      set({ isImportingGroup: true, errorMessage: null });

      try {
        const existingByUrlKey = new Map<string, LinkItem>();
        for (const existing of currentLinks) {
          const key = normalizeLinkUrlKey(existing.url);
          if (key && !existingByUrlKey.has(key)) {
            existingByUrlKey.set(key, existing);
          }
        }

        const seenBatchKeys = new Set<string>();
        const newLinks: LinkItem[] = [];
        let skippedDuplicateCount = 0;
        let firstExistingDuplicate: LinkItem | null = null;
        let validInputCount = 0;

        for (const tab of tabs) {
          if (!tab.url || !tab.url.trim()) continue;
          let parsedUrl: URL;
          try {
            parsedUrl = parseHttpUrl(tab.url);
          } catch {
            continue;
          }
          validInputCount += 1;
          const urlKey =
            normalizeLinkUrlKey(parsedUrl.toString()) || parsedUrl.toString();

          const existingMatch = existingByUrlKey.get(urlKey);
          if (existingMatch) {
            skippedDuplicateCount += 1;
            if (!firstExistingDuplicate) {
              firstExistingDuplicate = existingMatch;
            }
            continue;
          }
          if (seenBatchKeys.has(urlKey)) {
            skippedDuplicateCount += 1;
            continue;
          }
          seenBatchKeys.add(urlKey);

          newLinks.push(
            buildImmediateLinkItem(
              parsedUrl,
              folderWithOrder.id,
              authUser?.uid || 'usr-local',
              newLinks.length,
              tab.title
            )
          );
        }

        // If every valid imported tab already exists elsewhere, keep originals untouched and skip creating an empty group.
        if (validInputCount > 0 && newLinks.length === 0) {
          const matchedFolder = firstExistingDuplicate?.folder_id
            ? currentFolders.find(
                (f) => f.id === firstExistingDuplicate!.folder_id
              ) ?? null
            : null;
          set((curr) => ({
            isImportingGroup: false,
            newlyCreatedGroupId: null,
            activeFolderId: matchedFolder?.id ?? curr.activeFolderId,
            highlightedLinkId:
              firstExistingDuplicate?.id ?? curr.highlightedLinkId,
            highlightNonce: firstExistingDuplicate
              ? curr.highlightNonce + 1
              : curr.highlightNonce,
            workspaceNotice: {
              id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              kind: 'bulk-import-summary',
              addedCount: 0,
              skippedCount: skippedDuplicateCount,
              folderName: matchedFolder?.name || defaultSavedGroupName(),
              folderId: matchedFolder?.id ?? null,
            },
          }));
          return matchedFolder;
        }

        if (authUser) {
          for (const item of newLinks) {
            pendingLocalCreateIds.add(item.id);
          }
        }

        const nextNotice: WorkspaceNotice | null =
          skippedDuplicateCount > 0
            ? {
                id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                kind: 'bulk-import-summary',
                addedCount: newLinks.length,
                skippedCount: skippedDuplicateCount,
                folderName: folderWithOrder.name,
                folderId: folderWithOrder.id,
              }
            : null;

        // Keep activeFolderId: null so all groups stay visible on the board,
        // and set newlyCreatedGroupId so the new column scrolls into view and auto-focuses inline rename.
        set({
          folders: [...currentFolders, folderWithOrder],
          links: [...currentLinks, ...newLinks],
          activeFolderId: null,
          newlyCreatedGroupId: focusInlineRename ? folderWithOrder.id : null,
          workspaceNotice: nextNotice,
          isImportingGroup: false,
          errorMessage: null,
        });

        const createdLinkIds = new Set(newLinks.map((l) => l.id));
        const rollbackOptimisticImport = (showError: boolean) => {
          for (const linkId of createdLinkIds) {
            pendingLocalCreateIds.delete(linkId);
          }
          if (isActiveWorkspace(authUser?.uid, sessionToken)) {
            set((curr) => ({
              folders: curr.folders.filter(
                (f) => f.id !== folderWithOrder.id
              ),
              links: curr.links.filter((l) => !createdLinkIds.has(l.id)),
              newlyCreatedGroupId:
                curr.newlyCreatedGroupId === folderWithOrder.id
                  ? null
                  : curr.newlyCreatedGroupId,
              workspaceNotice:
                nextNotice && curr.workspaceNotice?.id === nextNotice.id
                  ? null
                  : curr.workspaceNotice,
              ...(showError
                ? { errorMessage: storeErr().importGroupFailed }
                : {}),
            }));
          }
        };

        if (authUser) {
          try {
            const fb = await loadFirebase();
            if (!isActiveWorkspace(authUser.uid, sessionToken)) {
              for (const linkId of createdLinkIds) {
                pendingLocalCreateIds.delete(linkId);
              }
              return null;
            }
            if (importToken !== activeImportToken) {
              rollbackOptimisticImport(false);
              return null;
            }
            await fb.batchCreateWorkspaceItemsInFirestore(
              authUser.uid,
              [folderWithOrder],
              newLinks
            );
          } catch (cloudErr) {
            console.warn('Cloud bulk import failed:', cloudErr);
            rollbackOptimisticImport(importToken === activeImportToken);
            return null;
          }
        }

        return importToken === activeImportToken ? folderWithOrder : null;
      } catch (error) {
        if (importToken !== activeImportToken) {
          set({ isImportingGroup: false });
          return null;
        }
        console.error('Create folder with links failed:', error);
        if (!isActiveWorkspace(sessionUid, sessionToken)) {
          set({ isImportingGroup: false });
          return null;
        }
        set({
          isImportingGroup: false,
          errorMessage: storeErr().importGroupFailed,
        });
        return null;
      }
    },

    importWorkspaceBackup: async (backup) => {
      const sessionUid = get().authUser?.uid;
      const sessionToken = authSessionToken;
      const importToken = activeImportToken;
      const authUser = get().authUser;

      if (
        !backup ||
        (backup.folders.length === 0 && backup.links.length === 0)
      ) {
        set({ errorMessage: storeErr().backupImportFailed });
        return null;
      }

      set({ isImportingGroup: true, errorMessage: null });

      try {
        const currentFolders = get().folders;
        const currentLinks = get().links;
        const userId = authUser?.uid || 'usr-local';
        const nowIso = new Date().toISOString();

        const maxFolderOrder = currentFolders.reduce(
          (max, f) =>
            Math.max(max, Number.isFinite(f.order_index) ? f.order_index : 0),
          -1
        );

        // Remap every backup folder id to a fresh id while preserving parent_id links and empty folders.
        const folderIdMap = new Map<string, string>();
        backup.folders.forEach((bf, idx) => {
          folderIdMap.set(bf.id, makeUniqueId('fld', idx));
        });

        const rawNewFolders: Folder[] = backup.folders
          .slice()
          .sort((a, b) => a.order_index - b.order_index)
          .map((bf, idx) => {
            const newId = folderIdMap.get(bf.id)!;
            const mappedParent =
              bf.parent_id && folderIdMap.has(bf.parent_id)
                ? folderIdMap.get(bf.parent_id)!
                : null;
            return {
              id: newId,
              user_id: userId,
              name:
                sanitizeFolderNameInput(bf.name, MAX_FOLDER_NAME_BYTES) ||
                defaultSavedGroupName(),
              parent_id: mappedParent === newId ? null : mappedParent,
              order_index: clampOrderIndex(maxFolderOrder + 1 + idx, idx),
              color:
                bf.color ??
                pickNextTabGroupColor(currentFolders.length + idx),
              collapsed: Boolean(bf.collapsed),
            };
          });

        const newFolders = sanitizeFolderHierarchy(rawNewFolders);
        const newFolderIds = new Set(newFolders.map((f) => f.id));

        const existingUrlKeys = new Set<string>();
        for (const existing of currentLinks) {
          const key = normalizeLinkUrlKey(existing.url);
          if (key) existingUrlKeys.add(key);
        }

        const seenBackupKeys = new Set<string>();
        const newLinks: LinkItem[] = [];
        let skippedDuplicates = 0;

        let fallbackFolderId: string | null =
          newFolders[0]?.id ?? currentFolders[0]?.id ?? null;

        const nextOrderByFolder = new Map<string, number>();
        for (const l of currentLinks) {
          const fk = l.folder_id ?? '__ungrouped__';
          const prevMax = nextOrderByFolder.get(fk) ?? -1;
          nextOrderByFolder.set(
            fk,
            Math.max(prevMax, Number.isFinite(l.order_index) ? l.order_index : 0)
          );
        }

        for (let i = 0; i < backup.links.length; i++) {
          const bl = backup.links[i];
          let parsedUrl: URL;
          try {
            parsedUrl = parseHttpUrl(bl.url);
          } catch {
            continue;
          }
          const linkUrl = parsedUrl.toString();
          const urlKey = normalizeLinkUrlKey(linkUrl) || linkUrl;
          if (existingUrlKeys.has(urlKey) || seenBackupKeys.has(urlKey)) {
            skippedDuplicates += 1;
            continue;
          }
          seenBackupKeys.add(urlKey);

          let mappedFolderId: string | null =
            bl.folder_id && folderIdMap.has(bl.folder_id)
              ? folderIdMap.get(bl.folder_id)!
              : null;

          // Signed-in Firestore rules require a non-null folder_id for every link.
          if (!mappedFolderId && authUser) {
            if (!fallbackFolderId) {
              const createdDefault: Folder = {
                id: defaultSeedFolderId(authUser.uid),
                user_id: userId,
                name: defaultSavedGroupName(),
                parent_id: null,
                order_index: clampOrderIndex(
                  maxFolderOrder + 1 + newFolders.length,
                  newFolders.length
                ),
                color: 'blue',
                collapsed: false,
              };
              newFolders.push(createdDefault);
              newFolderIds.add(createdDefault.id);
              fallbackFolderId = createdDefault.id;
            }
            mappedFolderId = fallbackFolderId;
          }

          const fallbackDomain = parsedUrl.hostname.replace(/^www\./i, '');
          const ytId = extractYouTubeVideoIdFromUrl(linkUrl);
          const fk = mappedFolderId ?? '__ungrouped__';
          const nextOrder = (nextOrderByFolder.get(fk) ?? -1) + 1;
          const resolvedOrder =
            mappedFolderId && newFolderIds.has(mappedFolderId)
              ? clampOrderIndex(bl.order_index, nextOrder)
              : nextOrder;
          nextOrderByFolder.set(fk, Math.max(nextOrder, resolvedOrder));

          newLinks.push({
            id: makeUniqueId('lnk', i),
            user_id: userId,
            folder_id: mappedFolderId,
            url: linkUrl,
            domain:
              (bl.domain || fallbackDomain).slice(0, MAX_LINK_DOMAIN_LENGTH) ||
              fallbackDomain,
            title:
              (bl.title || '').trim().slice(0, MAX_LINK_TITLE_LENGTH) ||
              fallbackDomain,
            description: (bl.description || '').slice(
              0,
              MAX_LINK_DESCRIPTION_LENGTH
            ),
            image_url: bl.image_url
              ? toHttpUrlOrEmpty(bl.image_url) || null
              : null,
            favicon:
              (bl.favicon && !isGoogleFaviconProxyUrl(bl.favicon)
                ? bl.favicon
                : '') ||
              (ytId
                ? 'https://www.youtube.com/favicon.ico'
                : resolveOriginFaviconUrl(linkUrl, fallbackDomain) ||
                  bl.favicon ||
                  `https://www.google.com/s2/favicons?domain=${encodeURIComponent(fallbackDomain)}&sz=24`),
            status: isLinkStatus(bl.status) ? bl.status : LinkStatus.UNREAD,
            order_index: resolvedOrder,
            reading_minutes: clampReadingMinutes(bl.reading_minutes),
            video_duration: bl.video_duration ?? null,
            channel_name: bl.channel_name ?? null,
            tags: sanitizeTags(bl.tags),
            scrape_status: bl.scrape_status ?? 'ok',
            created_at: bl.created_at || nowIso,
            updated_at: bl.updated_at || nowIso,
          });
        }

        if (authUser) {
          for (const item of newLinks) {
            pendingLocalCreateIds.add(item.id);
          }
        }

        const mergedLinks = mergeCachedVideoDuration(
          [...currentLinks, ...newLinks],
          currentLinks
        );

        const backupNotice: WorkspaceNotice = {
          id: `backup-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          kind: 'backup-imported',
          addedFolders: newFolders.length,
          addedLinks: newLinks.length,
          skippedCount: skippedDuplicates,
        };

        set({
          folders: [...currentFolders, ...newFolders],
          links: mergedLinks,
          activeFolderId: null,
          isImportingGroup: false,
          errorMessage: null,
          workspaceNotice: backupNotice,
        });

        const createdLinkIds = new Set(newLinks.map((l) => l.id));
        const rollbackOptimisticBackup = (showError: boolean) => {
          for (const linkId of createdLinkIds) {
            pendingLocalCreateIds.delete(linkId);
          }
          if (isActiveWorkspace(authUser?.uid, sessionToken)) {
            set((curr) => ({
              folders: curr.folders.filter((f) => !newFolderIds.has(f.id)),
              links: curr.links.filter((l) => !createdLinkIds.has(l.id)),
              workspaceNotice:
                curr.workspaceNotice?.id === backupNotice.id
                  ? null
                  : curr.workspaceNotice,
              ...(showError
                ? { errorMessage: storeErr().backupImportFailed }
                : {}),
            }));
          }
        };

        if (authUser && (newFolders.length > 0 || newLinks.length > 0)) {
          try {
            const fb = await loadFirebase();
            if (!isActiveWorkspace(authUser.uid, sessionToken)) {
              for (const linkId of createdLinkIds) {
                pendingLocalCreateIds.delete(linkId);
              }
              return null;
            }
            if (importToken !== activeImportToken) {
              rollbackOptimisticBackup(false);
              return null;
            }
            await fb.batchCreateWorkspaceItemsInFirestore(
              authUser.uid,
              newFolders,
              newLinks
            );
          } catch (cloudErr) {
            console.warn('Cloud backup import failed:', cloudErr);
            rollbackOptimisticBackup(importToken === activeImportToken);
            return null;
          }
        }

        return importToken === activeImportToken
          ? {
              addedFolders: newFolders.length,
              addedLinks: newLinks.length,
              skippedDuplicates,
            }
          : null;
      } catch (error) {
        if (importToken !== activeImportToken) {
          set({ isImportingGroup: false });
          return null;
        }
        console.error('Import workspace backup failed:', error);
        if (!isActiveWorkspace(sessionUid, sessionToken)) {
          set({ isImportingGroup: false });
          return null;
        }
        set({
          isImportingGroup: false,
          errorMessage: storeErr().backupImportFailed,
        });
        return null;
      }
    },

    updateFolder: async (id, patch) => {
      if (!id || id === '__ungrouped__') return;
      const prevFolders = get().folders;
      const prevFolder = prevFolders.find((f) => f.id === id);
      if (!prevFolder) return;

      const sanitizedPatch: Partial<
        Pick<Folder, 'name' | 'color' | 'collapsed' | 'order_index' | 'parent_id'>
      > = { ...patch };

      if (sanitizedPatch.name !== undefined) {
        const cleanName = sanitizeFolderNameInput(
          sanitizedPatch.name,
          MAX_FOLDER_NAME_BYTES
        );
        if (!cleanName) {
          set({ errorMessage: storeErr().emptyGroupName });
          return;
        }
        sanitizedPatch.name = cleanName;
      }

      if (sanitizedPatch.parent_id !== undefined) {
        const nextParent =
          typeof sanitizedPatch.parent_id === 'string' &&
          sanitizedPatch.parent_id.trim()
            ? sanitizedPatch.parent_id.trim()
            : null;
        if (!canSetFolderParent(prevFolders, id, nextParent)) {
          set({ errorMessage: storeErr().invalidFolderMove });
          return;
        }
        sanitizedPatch.parent_id = nextParent;
      }

      set({
        folders: prevFolders.map((f) =>
          f.id === id ? { ...f, ...sanitizedPatch } : f
        ),
        errorMessage: null,
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.updateFolderInFirestore(id, sanitizedPatch);
        }
      } catch (error) {
        console.warn('Cloud folder update failed:', error);
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        const revertedFields: Partial<Folder> = {};
        if (sanitizedPatch.name !== undefined)
          revertedFields.name = prevFolder.name;
        if (sanitizedPatch.color !== undefined)
          revertedFields.color = prevFolder.color;
        if (sanitizedPatch.collapsed !== undefined)
          revertedFields.collapsed = prevFolder.collapsed;
        if (sanitizedPatch.order_index !== undefined)
          revertedFields.order_index = prevFolder.order_index;
        if (sanitizedPatch.parent_id !== undefined)
          revertedFields.parent_id = prevFolder.parent_id;

        set({
          folders: get().folders.map((f) =>
            f.id === id ? { ...f, ...revertedFields } : f
          ),
          errorMessage: storeErr().updateGroupFailed,
        });
      }
    },

    reorderFolders: async (
      sourceFolderId,
      targetFolderId,
      position = 'before'
    ) => {
      if (
        !sourceFolderId ||
        !targetFolderId ||
        sourceFolderId === targetFolderId ||
        sourceFolderId === '__ungrouped__' ||
        targetFolderId === '__ungrouped__'
      ) {
        return;
      }

      const prevFolders = get().folders;
      const sourceFolder = prevFolders.find((f) => f.id === sourceFolderId);
      const targetExists = prevFolders.some((f) => f.id === targetFolderId);
      if (!sourceFolder || !targetExists) return;

      const remaining = prevFolders.filter((f) => f.id !== sourceFolderId);
      const targetIdx = remaining.findIndex((f) => f.id === targetFolderId);
      if (targetIdx === -1) return;

      const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx;
      const reordered = [
        ...remaining.slice(0, insertIdx),
        sourceFolder,
        ...remaining.slice(insertIdx),
      ].map((f, index) => ({
        ...f,
        order_index: index,
      }));

      const isSameOrder = reordered.every(
        (f, index) => f.id === prevFolders[index]?.id
      );
      if (isSameOrder) return;

      const prevOrderById = new Map(
        prevFolders.map((f) => [f.id, f.order_index])
      );
      const changedFolders = reordered.filter(
        (f) => prevOrderById.get(f.id) !== f.order_index
      );

      pendingFolderReorderUntil = Date.now() + 4000;
      set({ folders: reordered, errorMessage: null });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser && changedFolders.length > 0) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.syncReorderedFoldersInFirestore(
            authUser.uid,
            changedFolders
          );
        }
      } catch (error) {
        console.warn('Cloud folder reorder failed:', error);
        pendingFolderReorderUntil = 0;
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        // Targeted rollback: restore only previous order_index values without dropping concurrent edits.
        set({
          folders: get()
            .folders.map((f) =>
              prevOrderById.has(f.id)
                ? { ...f, order_index: prevOrderById.get(f.id)! }
                : f
            )
            .sort((a, b) => a.order_index - b.order_index),
          errorMessage: storeErr().reorderFailed,
        });
      }
    },

    deleteFolder: async (id) => {
      if (!id || id === '__ungrouped__') return;
      const prevFolders = get().folders;
      const prevLinks = get().links;
      // Deleting a group removes its whole subtree (nested groups and their tabs).
      const deletedFolderIds = getDescendantFolderIds(prevFolders, id);
      const removedFolders = prevFolders.filter((f) =>
        deletedFolderIds.has(f.id)
      );
      if (removedFolders.length === 0) return;

      const isInDeletedFolder = (l: LinkItem) =>
        Boolean(l.folder_id && deletedFolderIds.has(l.folder_id));
      const removedLinks = prevLinks.filter(isInDeletedFolder);
      const removedHiddenDuplicates = hiddenGuestDuplicates.filter(
        isInDeletedFolder
      );

      for (const fid of deletedFolderIds) {
        explicitlyDeletedFolderIds.add(fid);
      }
      for (const l of removedLinks) {
        explicitlyDeletedLinkIds.add(l.id);
        pendingLocalCreateIds.delete(l.id);
        pendingReorderOverrides.delete(l.id);
      }
      hiddenGuestDuplicates = hiddenGuestDuplicates.filter(
        (l) => !isInDeletedFolder(l)
      );
      if (removedLinks.length > 0) {
        pruneVideoMetaCache(removedLinks);
      }

      const activeFolderId = get().activeFolderId;
      set({
        folders: prevFolders.filter((f) => !deletedFolderIds.has(f.id)),
        links: prevLinks.filter((l) => !isInDeletedFolder(l)),
        activeFolderId:
          activeFolderId && deletedFolderIds.has(activeFolderId)
            ? null
            : activeFolderId,
        errorMessage: null,
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          // One batched cascade for the whole subtree, incl. cloud twins hidden by consolidation.
          await fb.deleteFoldersInFirestore([...deletedFolderIds], prevLinks);
        }
      } catch (error) {
        console.warn('Cloud folder delete failed:', error);
        for (const fid of deletedFolderIds) {
          explicitlyDeletedFolderIds.delete(fid);
        }
        for (const l of removedLinks) {
          explicitlyDeletedLinkIds.delete(l.id);
        }
        mergeHiddenGuestDuplicates(removedHiddenDuplicates);
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;

        // Targeted rollback: restore only the deleted subtree & its links without clobbering concurrent edits.
        const currentFolders = get().folders;
        const currentLinks = get().links;
        const currentFolderIds = new Set(currentFolders.map((f) => f.id));
        const currentLinkIds = new Set(currentLinks.map((l) => l.id));
        const restoredFolders = [
          ...currentFolders,
          ...removedFolders.filter((f) => !currentFolderIds.has(f.id)),
        ].sort((a, b) => a.order_index - b.order_index);
        const restoredLinks = [
          ...currentLinks,
          ...removedLinks.filter((l) => !currentLinkIds.has(l.id)),
        ];
        set({
          folders: restoredFolders,
          links: restoredLinks,
          errorMessage: storeErr().deleteGroupFailed,
        });
      }
    },
  };
});

if (typeof window !== 'undefined') {
  let prevFoldersRef: Folder[] = [];
  let prevLinksRef: LinkItem[] = [];
  useLinkStore.subscribe((state) => {
    if (state.isLoading || state.cloudLoadFailed) return;
    if (
      state.folders === prevFoldersRef &&
      state.links === prevLinksRef
    ) {
      return;
    }
    prevFoldersRef = state.folders;
    prevLinksRef = state.links;
    scheduleWorkspacePersist();
  });

  window.addEventListener('beforeunload', flushPendingPersist);
  window.addEventListener('pagehide', flushPendingPersist);

  // Another tab changed the guest workspace: reload it so this tab never overwrites it with stale data.
  // `key === null` means localStorage.clear(): reload too, so stale memory is not written back.
  window.addEventListener('storage', (event) => {
    if (event.key === VIDEO_META_STORAGE_KEY || event.key === null) {
      videoMetaMemoryCache = null;
    }
    const state = useLinkStore.getState();
    if (
      !isGuestWorkspaceStorageKey(event.key) ||
      state.authUser ||
      state.isLoading
    ) {
      return;
    }
    cancelPendingPersist();
    const guest = readGuestWorkspace();
    const nextActiveFolderId =
      state.activeFolderId &&
      !guest.folders.some((f) => f.id === state.activeFolderId)
        ? null
        : state.activeFolderId;
    if (guest.errorMessage === null) {
      guestSaveFailed = false;
    }
    useLinkStore.setState({
      folders: guest.folders,
      links: guest.links,
      activeFolderId: nextActiveFolderId,
      errorMessage: guest.errorMessage,
    });
  });
}
