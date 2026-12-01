'use client';

import { create } from 'zustand';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  Folder,
  LinkItem,
  LinkStatus,
  ScrapedMetadata,
  TabGroupColor,
} from '@/lib/types';
import {
  changedOrderLinks,
  consolidateLinksAcrossGroups,
  ConsolidateLinksResult,
  extractYouTubeVideoIdFromUrl,
  findDuplicateLinkByUrl,
  findExistingGroupForLinkSource,
  getDescendantFolderIds,
  isPlaceholderLikeTitle,
  moveAndReorderGroupLinks,
  normalizeLinkSourceDomain,
  normalizeLinkUrlKey,
  parseHttpUrl,
  placeNewLinkInLane,
  resolveYouTubeChannelFromLink,
  validateLinkPatch,
} from '@/lib/kanban-rules';
import { pickNextTabGroupColor } from '@/lib/tab-group-drop';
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
  defaultSeedFolderId,
  mergeCloudSnapshotLinks,
  runCloudSyncSetup,
} from '@/lib/cloud-sync';
import { planAuthTransition } from '@/lib/auth-session';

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
      kind: 'same-website-grouped';
      sourceLabel: string;
      groupName: string;
      folderId?: string | null;
    }
  | {
      id: string;
      kind: 'link-deleted';
      linkTitle: string;
      deletedLink: LinkItem;
      folderId?: string | null;
    }
  | {
      id: string;
      kind: 'popups-blocked';
      blockedCount: number;
    };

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
// Bumped on every syncAuthUser call; async work from an older call must not touch state.
let authSessionToken = 0;

/**
 * True while the workspace session captured as (`uid`, `token`) is still the active one
 * (undefined uid = guest). Checked before any set() after an await, so a late Firestore
 * callback or rollback never writes one workspace's data into the other (e.g. cloud data
 * into the guest key), nor into a later session of the same uid (sign out → back in).
 */
function isActiveWorkspace(uid: string | undefined, token: number): boolean {
  return (
    token === authSessionToken && useLinkStore.getState().authUser?.uid === uid
  );
}
const manuallyMovedLinkIds = new Set<string>();
const explicitlyDeletedLinkIds = new Set<string>();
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

const VIDEO_META_STORAGE_KEY = 'tabflow_video_meta_v1';
const CARD_DENSITY_STORAGE_KEY = 'tabflow_card_density';

const storeErr = () => useLanguageStore.getState().t.storeErrors;

const GUEST_STORAGE_BLOCKED_MESSAGE =
  'Không thể đọc dữ liệu tab đã lưu trong trình duyệt; thay đổi sẽ không được lưu.';
const GUEST_SAVE_FAILED_MESSAGE =
  'Không thể lưu tab vào trình duyệt (bộ nhớ đầy hoặc bị chặn). Thay đổi chỉ còn trong phiên này.';

// Pinned ids keep their lane during consolidation: manual moves and in-flight reorders.
function activePinnedIds(): Set<string> {
  return new Set<string>([...manuallyMovedLinkIds, ...pendingReorderOverrides.keys()]);
}

// Per-workspace bookkeeping must not leak into the next uid's session.
function resetSessionState(): void {
  manuallyMovedLinkIds.clear();
  explicitlyDeletedLinkIds.clear();
  restoredMissingCloudLinkIds.clear();
  pendingLocalCreateIds.clear();
  everSeenCloudIds.clear();
  inFlightAddByUrlKey.clear();
  pendingReorderOverrides.clear();
}

// Removes a signed-in user's cached snapshot from this browser (sign-out / account switch).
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
function holdReorderOverrides(changedLinks: LinkItem[], movedLinkId: string | null): void {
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

// Guest workspace persistence state (localStorage is the guest source of truth).
// Hidden duplicate twins found at load are kept here and saved with the visible links
// so consolidation never deletes a saved tab (AGENTS rule 6).
let hiddenGuestDuplicates: LinkItem[] = [];
let guestStorageBlocked = false;
let lastGuestRaw: string | null = null;
let guestSaveFailed = false;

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

/**
 * Reads the guest workspace from localStorage. Corrupt data is quarantined by
 * `loadGuestWorkspace`; unreadable data blocks all guest writes for this session.
 */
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
  let consolidated: ReturnType<typeof consolidateLinksAcrossGroups>;
  try {
    consolidated = consolidateLinksAcrossGroups(
      mergeCachedVideoDuration(load.data.links, []),
      load.data.folders,
      manuallyMovedLinkIds
    );
  } catch (error) {
    // Stored data passed validation but still broke consolidation: show an empty
    // board and never write the guest key this session (the stored value stays intact).
    console.error('Guest workspace load error:', error);
    guestStorageBlocked = true;
    hiddenGuestDuplicates = [];
    return { folders: [], links: [], errorMessage: GUEST_STORAGE_BLOCKED_MESSAGE };
  }
  hiddenGuestDuplicates = consolidated.removedDuplicateLinks;
  lastGuestRaw = serializeWorkspaceData(
    guestPersistPayload(load.data.folders, consolidated.links)
  );
  return {
    folders: load.data.folders,
    links: consolidated.links,
    errorMessage:
      load.status === 'blocked'
        ? GUEST_STORAGE_BLOCKED_MESSAGE
        : load.status === 'quarantined'
        ? `Dữ liệu tab đã lưu trong trình duyệt bị hỏng; bản gốc được giữ lại ở khoá "${load.quarantineKey}".`
        : null,
  };
}

async function fetchScrapedMetadata(url: string): Promise<ScrapedMetadata | null> {
  try {
    const response = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.metadata ?? null;
  } catch {
    return null;
  }
}

function buildFolder(
  name: string,
  parentId: string | null,
  color: TabGroupColor | undefined,
  folders: Folder[],
  userId: string
): Folder {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Group name cannot be empty.');
  }
  const maxSiblingOrder = folders
    .filter((f) => (f.parent_id ?? null) === parentId)
    .reduce((max, f) => Math.max(max, f.order_index ?? 0), -1);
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

function readVideoMetaCache(): Record<string, CachedVideoMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(VIDEO_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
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
  try {
    const cache = readVideoMetaCache();
    const urlKey = url ? normalizeLinkUrlKey(url) || url.trim() : '';
    const prevById = cache[`id:${id}`] ?? {};
    const prevByUrl = urlKey
      ? (cache[`url:${urlKey}`] ?? (url ? cache[`url:${url.trim()}`] : undefined) ?? {})
      : {};
    const merged: CachedVideoMeta = {
      ...prevByUrl,
      ...prevById,
      ...(meta.video_duration ? { video_duration: meta.video_duration } : {}),
      ...(meta.reading_minutes !== undefined
        ? { reading_minutes: meta.reading_minutes }
        : {}),
      ...(meta.channel_name ? { channel_name: meta.channel_name } : {}),
    };
    cache[`id:${id}`] = merged;
    if (urlKey) {
      cache[`url:${urlKey}`] = merged;
    }
    if (url) {
      cache[`url:${url.trim()}`] = merged;
    }
    window.localStorage.setItem(VIDEO_META_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

function mergeCachedVideoDuration(
  incomingLinks: LinkItem[],
  existingLinks: LinkItem[]
): LinkItem[] {
  const cache = readVideoMetaCache();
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

  return incomingLinks.map((link) => {
    if (link.video_duration || link.channel_name) {
      writeVideoMetaCache(link.id, link.url, {
        video_duration: link.video_duration ?? undefined,
        reading_minutes: link.reading_minutes,
        channel_name: link.channel_name ?? undefined,
      });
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
      5;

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
}

async function persistConsolidatedState(
  consolidated: ConsolidateLinksResult,
  authUser: AuthUserSummary | null,
  sessionToken: number
): Promise<void> {
  // Hidden duplicates (`removedDuplicateLinks`) are never hard-deleted here: a
  // key collision must not destroy a saved tab. Only kept tabs that absorbed
  // richer metadata are persisted.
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

  // Update any kept links that absorbed metadata
  const byId = new Map(consolidatedLinks.map((item) => [item.id, item]));
  const idsToUpdate = new Set<string>(updatedKeptLinks.map((u) => u.id));

  await Promise.all(
    Array.from(idsToUpdate).map(async (linkId) => {
      const updatedItem = byId.get(linkId);
      if (!updatedItem || !updatedItem.folder_id) return;
      if (!isActiveWorkspace(authUser.uid, sessionToken)) return;

      try {
        await fb.updateLinkInFirestore(linkId, {
          title: updatedItem.title,
          description: updatedItem.description,
          folder_id: updatedItem.folder_id,
          order_index: updatedItem.order_index,
        });
      } catch {
        // Ignore transient cloud sync errors during auto-consolidation
      }
    })
  );
}

interface LinkStoreState {
  authUser: AuthUserSummary | null;
  isAuthReady: boolean;
  isCloudSynced: boolean;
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
  setActiveFolderId: (folderId: string | null) => void;
  initCardDensity: () => void;
  setCardDensity: (density: 'rich' | 'compact') => void;
  clearNewlyCreatedGroupId: () => void;
  clearError: () => void;
  clearNotice: () => void;
  notifyPopupsBlocked: (blockedCount: number) => void;
  clearHighlightedLinkId: () => void;
  highlightLink: (linkId: string) => void;

  addLink: (payload: CreateLinkPayload) => Promise<LinkItem | null>;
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
        | 'reading_minutes'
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
  createFolder: (
    name: string,
    parentId: string | null,
    color?: TabGroupColor
  ) => Promise<Folder | null>;
  createFolderWithLinks: (payload: {
    name: string;
    color?: TabGroupColor;
    tabs: { url: string; title?: string }[];
    focusInlineRename?: boolean;
  }) => Promise<Folder | null>;
  updateFolder: (
    id: string,
    patch: Partial<Pick<Folder, 'name' | 'color' | 'collapsed' | 'order_index' | 'parent_id'>>
  ) => Promise<void>;
  reorderFolders: (
    sourceFolderId: string,
    targetFolderId: string,
    position?: 'before' | 'after'
  ) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
}

export const useLinkStore = create<LinkStoreState>((set, get) => ({
  authUser: null,
  isAuthReady: false,
  isCloudSynced: false,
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
    const guest = readGuestWorkspace();
    set({
      folders: guest.folders,
      links: guest.links,
      isLoading: false,
      errorMessage: guest.errorMessage,
    });
  },

  syncAuthUser: async (user) => {
    const prevUser = get().authUser;
    const transition = planAuthTransition(prevUser, user);

    if (transition.kind === 'refresh' && user) {
      // Same uid (duplicate auth callback, profile edit, anonymous → Google link):
      // update the summary only; the running session keeps its subscription.
      const sessionToken = authSessionToken;
      set({ authUser: user, isAuthReady: true });
      if (
        prevUser &&
        (prevUser.isAnonymous !== user.isAnonymous ||
          prevUser.displayName !== user.displayName)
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
    // Still signed out (duplicate null callback): keep the guest session as it is.
    if (transition.kind === 'noop') {
      set({ isAuthReady: true, isCloudSynced: false });
      return;
    }

    const session = ++authSessionToken;
    const isStale = () => session !== authSessionToken;
    stopFirestoreSubscription();
    // Capture an anonymous workspace before it is replaced: it is merged into the new account.
    const carriedWorkspace =
      transition.kind === 'switch' && transition.carryAnonymousWorkspace
        ? { folders: get().folders, links: get().links }
        : null;
    resetSessionState();

    if (!user) {
      if (transition.kind !== 'sign-out') return;
      // Restore the guest workspace in the same update that clears authUser, so the
      // persistence subscriber never writes the signed-in board into the guest key.
      const guest = readGuestWorkspace();
      set({
        authUser: null,
        isAuthReady: true,
        isCloudSynced: false,
        isScraping: false,
        activeFolderId: null,
        folders: guest.folders,
        links: guest.links,
        isLoading: false,
        errorMessage: guest.errorMessage,
      });
      removeSignedInCache(transition.clearCacheUid);
      return;
    }

    const storage = getBrowserStorage();
    // Seed the cloud from the stored guest workspace (incl. hidden twins), not from memory,
    // plus the anonymous account being left behind (if any).
    const guestSeed = storage
      ? loadGuestWorkspace(storage).data
      : { folders: [], links: [] };
    const seedFolders = [...guestSeed.folders, ...(carriedWorkspace?.folders ?? [])];
    const seedLinks = [...guestSeed.links, ...(carriedWorkspace?.links ?? [])];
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
    hiddenGuestDuplicates = [];
    set({
      authUser: user,
      isAuthReady: true,
      isScraping: false,
      folders: hasCachedUserSnapshot ? cachedUserSnapshot.data.folders : [],
      links: hasCachedUserSnapshot ? cachedUserSnapshot.data.links : [],
      isLoading: !hasCachedUserSnapshot,
      errorMessage: null,
    });
    if (transition.kind === 'switch' && transition.clearCacheUid) {
      removeSignedInCache(transition.clearCacheUid);
    }

    try {
      const fb = await loadFirebase();
      if (isStale()) return;
      const unsubscribe = await runCloudSyncSetup({
        upsertProfile: () => fb.upsertUserProfileInFirestore(user),
        seed: async () => {
          const seeded = await fb.ensureUserWorkspaceSeededInFirestore(
            user.uid,
            seedFolders,
            seedLinks,
            alreadySeededIds
          );
          // Every guest id is now in the cloud (uploaded, or its URL was already saved):
          // never upload it again, even if it is later deleted in the cloud. Not recorded
          // when no seed ran (auth user changed) or this session is already stale.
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
        subscribe: () => fb.subscribeToUserWorkspace(
          user.uid,
          (cloudFolders) => {
            if (isStale()) return;
            const consolidated = consolidateLinksAcrossGroups(
              get().links,
              cloudFolders,
              activePinnedIds()
            );
            set({
              folders: cloudFolders,
              links: consolidated.links,
              isCloudSynced: true,
            });
          },
          (cloudLinks, meta) => {
            if (isStale()) return;
            const now = Date.now();
            const cloudIds = new Set(cloudLinks.map((item) => item.id));

            const canClearConfirmedOverrides =
              !meta?.hasPendingWrites && !meta?.fromCache;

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

            // 1. Retain any link currently in an active pendingReorderOverrides window even if a transient snapshot omitted it
            for (const [pendingId, pending] of pendingReorderOverrides.entries()) {
              if (now > pending.expiresAt) {
                pendingReorderOverrides.delete(pendingId);
                continue;
              }
              // Only a still-pending local create of this device stays visible: an id an
              // earlier snapshot contained was deleted (here or on another device), and an id
              // only known from the cached snapshot may be deleted too. Keeping either would
              // let a reorder sync re-create it.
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

            // 2. Keep any user link present in local workspace state visible until it is confirmed in Firestore
            const currentFolders = get().folders;
            const { links: mergedSnapshotLinks, toRestore: linksToRestoreToCloud } =
              mergeCloudSnapshotLinks({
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
                void fb.createLinkInFirestore(
                  user.uid,
                  itemToRestore,
                  itemToRestore.folder_id || fallbackFid,
                  targetFolderObj
                ).catch(() => {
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
              isCloudSynced: true,
              isLoading: false,
            });
          },
          (error) => {
            // Listener stopped (permission-denied, revoked token, …): keep the board but
            // tell the user it no longer follows the cloud.
            console.error('Cloud sync listener error:', error);
            if (isStale()) return;
            set({
              isCloudSynced: false,
              isLoading: false,
              errorMessage: storeErr().cloudSyncFailed,
            });
          }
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
      set({
        isCloudSynced: false,
        isLoading: false,
        errorMessage: storeErr().cloudSyncFailed,
      });
    }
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
  clearError: () => set({ errorMessage: null }),
  clearNotice: () => set({ workspaceNotice: null, highlightedLinkId: null }),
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

  addLink: async (payload) => {
    let parsedUrl: URL;
    try {
      parsedUrl = parseHttpUrl(payload.url);
    } catch {
      set({
        errorMessage: storeErr().invalidUrl,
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
      set({
        isScraping: true,
        errorMessage: null,
        workspaceNotice: null,
        highlightedLinkId: null,
      });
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
          if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
          const movedDuplicate =
            get().links.find((item) => item.id === preExistingDuplicate.id) ?? {
              ...preExistingDuplicate,
              folder_id: knownPayloadFolderId,
            };
          set({
            isScraping: false,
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
        const immediateKept =
          immediateConsolidated.links.find(
            (item) => item.id === preExistingDuplicate.id
          ) ?? preExistingDuplicate;

        set({
          links: immediateConsolidated.links,
          isScraping: false,
          highlightedLinkId: immediateKept.id,
          activeFolderId: immediateKept.folder_id ?? get().activeFolderId,
          workspaceNotice: null,
        });

        void persistConsolidatedState(
          immediateConsolidated,
          sessionUser,
          sessionToken
        );

        const needsMetadataEnrichment = isPlaceholderLikeTitle(
          immediateKept.title
        );

        if (!needsMetadataEnrichment) {
          return immediateKept;
        }
      }

    try {
      // Metadata always comes from the stateless scraper (guest and signed-in alike);
      // a failed scrape falls back to locally derived metadata so adding never fails.
      const metadata = await fetchScrapedMetadata(linkUrl);
      if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
      const fallbackDomain = parsedUrl.hostname.replace(/^www\./i, '');
      const ytId = extractYouTubeVideoIdFromUrl(linkUrl);
      const authUser = sessionUser;
      const nowIso = new Date().toISOString();

      const createdLink: LinkItem = {
        id: `lnk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        user_id: authUser?.uid || 'usr-local',
        folder_id: null,
        url: linkUrl,
        domain: metadata?.domain || fallbackDomain,
        title:
          payload.title?.trim() ||
          metadata?.title ||
          (ytId ? `YouTube Video (${ytId})` : fallbackDomain),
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
            : `https://www.google.com/s2/favicons?domain=${encodeURIComponent(fallbackDomain)}&sz=24`),
        status: payload.status ?? LinkStatus.UNREAD,
        tags: Array.isArray(payload.tags) ? payload.tags : [],
        reading_minutes: metadata?.reading_minutes || 5,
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

      // Case 1: the URL is already saved. Nothing new is stored; a placeholder title
      // on the existing tab is enriched with the scraped metadata.
      const matchedDuplicate =
        (preExistingDuplicate &&
          currentLinks.find((item) => item.id === preExistingDuplicate.id)) ||
        findDuplicateLinkByUrl(linkUrl, currentLinks, currentFolders);
      if (matchedDuplicate) {
        if (
          isPlaceholderLikeTitle(matchedDuplicate.title, matchedDuplicate.domain) &&
          !isPlaceholderLikeTitle(createdLink.title, createdLink.domain)
        ) {
          await get().updateLink(matchedDuplicate.id, {
            title: createdLink.title,
            description: matchedDuplicate.description || createdLink.description,
            image_url: matchedDuplicate.image_url || createdLink.image_url,
            video_duration:
              matchedDuplicate.video_duration || createdLink.video_duration || null,
            channel_name:
              matchedDuplicate.channel_name || createdLink.channel_name || null,
          });
          if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
        }
        const keptLink =
          get().links.find((item) => item.id === matchedDuplicate.id) ??
          matchedDuplicate;
        set({
          isScraping: false,
          errorMessage: null,
          highlightedLinkId: keptLink.id,
          activeFolderId: keptLink.folder_id ?? get().activeFolderId,
          workspaceNotice: null,
        });
        return keptLink;
      }

      // Case 2: Brand-new link in the user's workspace
      // Only auto-route to an existing group if no explicit target folder_id was specified
      // An unknown (stale/deleted) folder id is ignored, like the old server did.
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

      // No folder at all: a deterministic default id, so retries never create several
      // "Tab đã lưu" groups (same id as the seeding fallback).
      const fallbackFolderId =
        explicitFolderId ||
        matchedExistingFolderId ||
        currentFolders[0]?.id ||
        defaultSeedFolderId(authUser?.uid ?? 'usr-local');

      const finalCreatedLink: LinkItem = {
        ...createdLink,
        folder_id: fallbackFolderId,
      };

      const targetFolderObj: Folder =
        currentFolders.find((f) => f.id === fallbackFolderId) ?? {
          id: fallbackFolderId,
          user_id: authUser?.uid || 'usr-local',
          name: 'Tab đã lưu',
          parent_id: null,
          order_index: 0,
          color: 'blue' as const,
          collapsed: false,
        };

      const nextFolders = currentFolders.some((f) => f.id === fallbackFolderId)
        ? currentFolders
        : [...currentFolders, targetFolderObj];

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

      const placedLink =
        consolidated.links.find((item) => item.id === finalCreatedLink.id) ??
        finalCreatedLink;
      // Lane siblings renumbered by the insert: their order is synced too, and pinned so
      // a snapshot arriving before those writes cannot revert it.
      const renumberedSiblings = changedOrderLinks(
        currentLinks,
        consolidated.links
      ).filter(
        (item) => item.id !== placedLink.id && item.folder_id === placedLink.folder_id
      );

      let nextNotice: WorkspaceNotice | null = null;
      if (
        matchedExistingFolderId &&
        normalizedPayloadFolderId &&
        matchedExistingFolderId !== normalizedPayloadFolderId
      ) {
        const targetGroupName =
          nextFolders.find((f) => f.id === matchedExistingFolderId)
            ?.name || 'Tab đã lưu';
        const sourceLabel =
          resolveYouTubeChannelFromLink(finalCreatedLink) ||
          normalizeLinkSourceDomain(finalCreatedLink);
        nextNotice = {
          id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'same-website-grouped',
          sourceLabel,
          groupName: targetGroupName,
          folderId: matchedExistingFolderId,
        };
      }

      const syncToCloud = Boolean(authUser);
      if (syncToCloud) {
        // Only this device's unconfirmed creates may be restored by a snapshot (BUG-4).
        pendingLocalCreateIds.add(placedLink.id);
        if (renumberedSiblings.length > 0) {
          holdReorderOverrides(renumberedSiblings, null);
        }
      }

      set({
        folders: nextFolders,
        links: consolidated.links,
        isScraping: false,
        errorMessage: null,
        workspaceNotice: nextNotice,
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
              targetFolderObj
            );
          } catch (cloudErr) {
            console.warn('Cloud link sync skipped:', cloudErr);
            // The next snapshot cannot show a link (or default group) that never reached
            // Firestore: tell the user instead of letting the card silently vanish.
            if (isActiveWorkspace(authUser.uid, sessionToken)) {
              set({ errorMessage: storeErr().cloudSaveFailed });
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
                nextFolders,
                canCreateUnconfirmedLink(placedLink.id, {
                  pendingLocalCreateIds,
                  everSeenCloudIds,
                })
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
      if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
      set({
        isScraping: false,
        errorMessage:
          error instanceof Error ? error.message : 'Failed to save link.',
      });
      return null;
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

    const activePinnedIds = new Set<string>([
      ...manuallyMovedLinkIds,
      ...pendingReorderOverrides.keys(),
    ]);
    const consolidated = consolidateLinksAcrossGroups(
      nextLinks,
      currentFolders,
      activePinnedIds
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

    set({ links: nextLinks });

    const authUser = get().authUser;
    const sessionToken = authSessionToken;
    void persistConsolidatedState(consolidated, authUser, sessionToken);

    // If this link itself was removed as a duplicate during consolidation, do not send a PUT for it
    if (consolidated.removedDuplicateLinks.some((d) => d.id === id)) {
      return;
    }

    const hasFirestoreFields =
      patch.title !== undefined ||
      patch.description !== undefined ||
      (patch.folder_id !== undefined && patch.folder_id !== null) ||
      patch.status !== undefined ||
      patch.order_index !== undefined ||
      patch.channel_name !== undefined ||
      patch.video_duration !== undefined;

    try {
      if (authUser && hasFirestoreFields) {
        const fb = await loadFirebase();
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
        await fb.updateLinkInFirestore(id, effectivePatch);
      }

    } catch (error) {
      if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
      if (patch.folder_id !== undefined || patch.status !== undefined) {
        set({
          links: previousLinks,
          errorMessage:
            error instanceof Error ? error.message : 'Update failed.',
        });
      }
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

    manuallyMovedLinkIds.add(linkId);

    const previousLinks = get().links;
    const movingLink = previousLinks.find((item) => item.id === linkId);
    if (!movingLink) return;

    const prevById = new Map(previousLinks.map((item) => [item.id, item]));
    const rawReorderedLinks = moveAndReorderGroupLinks(previousLinks, {
      linkId,
      targetFolderId,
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

    holdReorderOverrides(changedLinks, linkId);

    set({
      links: nextLinks,
      errorMessage: null,
    });

    const authUser = get().authUser;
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
          })
        );
        // Deleted on another device (or only in the cached snapshot): drop it, never re-create.
        if (!stillInCloud && isActiveWorkspace(authUser.uid, sessionToken)) {
          manuallyMovedLinkIds.delete(linkId);
          pendingReorderOverrides.delete(linkId);
          set({ links: get().links.filter((item) => item.id !== linkId) });
        }
      } catch (cloudError) {
        console.warn('Cloud reorder sync warning:', cloudError);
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
    set({
      links: previousLinks.filter((item) => item.id !== id),
      ...(deletedLink
        ? {
            workspaceNotice: {
              id: `del-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              kind: 'link-deleted' as const,
              linkTitle: deletedLink.title || deletedLink.domain || deletedLink.url,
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
      explicitlyDeletedLinkIds.delete(id);
      if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
      set({
        links: previousLinks,
        workspaceNotice: null,
        errorMessage:
          error instanceof Error ? error.message : 'Delete failed.',
      });
    }
  },

  restoreDeletedLink: async (deletedLink) => {
    const state = get();
    const authUser = state.authUser;
    const sessionToken = authSessionToken;
    const targetFolderId =
      deletedLink.folder_id &&
      state.folders.some((f) => f.id === deletedLink.folder_id)
        ? deletedLink.folder_id
        : (state.folders[0]?.id ?? null);

    // Re-create with a fresh id so Undo never collides with Firestore delete snapshots.
    const now = new Date().toISOString();
    const restoredId = `lnk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const restoredLink: LinkItem = {
      ...deletedLink,
      id: restoredId,
      user_id: authUser?.uid || deletedLink.user_id || 'usr-local',
      folder_id: targetFolderId,
      updated_at: now,
    };

    const reordered = moveAndReorderGroupLinks([...state.links, restoredLink], {
      linkId: restoredId,
      targetFolderId,
      targetIndex: deletedLink.order_index,
    });
    const placedLink =
      reordered.find((item) => item.id === restoredId) ?? restoredLink;
    const siblingUpdates = changedOrderLinks(state.links, reordered).filter(
      (item) => item.id !== restoredId
    );

    if (authUser) {
      pendingLocalCreateIds.add(restoredId);
    }

    set({
      links: reordered,
      workspaceNotice: null,
      highlightedLinkId: restoredId,
    });

    if (authUser) {
      const resolvedFolderId = targetFolderId ?? defaultSeedFolderId(authUser.uid);
      const targetFolder = state.folders.find((f) => f.id === resolvedFolderId);
      try {
        const fb = await loadFirebase();
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
        await fb.createLinkInFirestore(
          authUser.uid,
          placedLink,
          resolvedFolderId,
          targetFolder
        );
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
        if (siblingUpdates.length > 0) {
          await fb.syncReorderedLinksInFirestore(
            authUser.uid,
            placedLink.id,
            siblingUpdates,
            state.folders,
            canCreateUnconfirmedLink(placedLink.id, {
              pendingLocalCreateIds,
              everSeenCloudIds,
            })
          );
        }
      } catch (error) {
        pendingLocalCreateIds.delete(restoredId);
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
        set({
          links: get().links.filter((item) => item.id !== restoredId),
          errorMessage:
            error instanceof Error ? error.message : 'Failed to restore link.',
        });
      }
    }
  },

  createFolder: async (name, parentId, color) => {
    const sessionUid = get().authUser?.uid;
    const sessionToken = authSessionToken;
    try {
      const authUser = get().authUser;
      const currentFolders = get().folders;
      const createdFolder = buildFolder(
        name,
        parentId,
        color,
        currentFolders,
        authUser?.uid || 'usr-local'
      );

      // Immediately update local state and focus the newly created tab group
      set({
        folders: [...currentFolders, createdFolder],
        activeFolderId: createdFolder.id,
      });

      if (authUser) {
        const fb = await loadFirebase();
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return null;
        await fb.createFolderInFirestore(authUser.uid, createdFolder);
      }

      return createdFolder;
    } catch (error) {
      if (!isActiveWorkspace(sessionUid, sessionToken)) return null;
      set({
        errorMessage:
          error instanceof Error ? error.message : 'Could not create group.',
      });
      return null;
    }
  },

  createFolderWithLinks: async ({
    name,
    color,
    tabs,
    focusInlineRename = true,
  }) => {
    set({ isImportingGroup: true, errorMessage: null });
    const sessionUid = get().authUser?.uid;
    const sessionToken = authSessionToken;
    try {
      const authUser = get().authUser;
      const currentFolders = get().folders;
      const folderWithOrder = buildFolder(
        name,
        null,
        color,
        currentFolders,
        authUser?.uid || 'usr-local'
      );

      // Keep activeFolderId: null so all groups stay visible on the board,
      // and set newlyCreatedGroupId so the new column scrolls into view and auto-focuses inline rename.
      set({
        folders: [...currentFolders, folderWithOrder],
        activeFolderId: null,
        newlyCreatedGroupId: focusInlineRename ? folderWithOrder.id : null,
      });

      const abortIfSessionChanged = () => {
        if (isActiveWorkspace(authUser?.uid, sessionToken)) return false;
        set({ isImportingGroup: false });
        return true;
      };
      if (authUser) {
        const fb = await loadFirebase();
        if (abortIfSessionChanged()) return null;
        await fb.createFolderInFirestore(authUser.uid, folderWithOrder);
      }
      // Signed in/out meanwhile: stop, and never run the cleanup delete below in the
      // other workspace.
      if (abortIfSessionChanged()) return null;

      const validTabs = tabs.filter((t) => Boolean(t.url && t.url.trim()));
      let lastRoutedFolderId: string | null = null;

      for (const tab of validTabs) {
        const added = await get().addLink({
          url: tab.url,
          title: tab.title,
          folder_id: folderWithOrder.id,
          tags: ['saved-tab'],
          status: LinkStatus.UNREAD,
        });
        if (abortIfSessionChanged()) return null;
        if (added?.folder_id) {
          lastRoutedFolderId = added.folder_id;
        }
      }

      // If valid tabs were imported and ALL of them were automatically consolidated into existing groups,
      // remove the redundant empty group and focus the group that received the tabs.
      if (validTabs.length > 0) {
        const remainingInCreatedGroup = get().links.filter(
          (l) => l.folder_id === folderWithOrder.id
        );
        if (remainingInCreatedGroup.length === 0) {
          set({ newlyCreatedGroupId: null });
          await get().deleteFolder(folderWithOrder.id);
          if (abortIfSessionChanged()) return null;
          const matchedExistingFolder = get().folders.find(
            (f) => f.id === lastRoutedFolderId
          );
          set({
            isImportingGroup: false,
            activeFolderId: matchedExistingFolder?.id ?? null,
          });
          return matchedExistingFolder ?? null;
        }
      }

      set({ isImportingGroup: false });
      return folderWithOrder;
    } catch (error) {
      if (!isActiveWorkspace(sessionUid, sessionToken)) {
        set({ isImportingGroup: false });
        return null;
      }
      set({
        isImportingGroup: false,
        errorMessage:
          error instanceof Error ? error.message : 'Could not create group.',
      });
      return null;
    }
  },

  updateFolder: async (id, patch) => {
    const prevFolders = get().folders;
    set({
      folders: prevFolders.map((f) =>
        f.id === id ? { ...f, ...patch } : f
      ),
    });
    const authUser = get().authUser;
    const sessionToken = authSessionToken;
    try {
      if (authUser) {
        const fb = await loadFirebase();
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
        await fb.updateFolderInFirestore(id, patch);
      }
    } catch {
      if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
      set({ folders: prevFolders });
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

    set({ folders: reordered, errorMessage: null });

    const authUser = get().authUser;
    const sessionToken = authSessionToken;
    try {
      if (authUser) {
        const fb = await loadFirebase();
        if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
        await Promise.all(
          reordered.map((folder, index) =>
            fb.updateFolderInFirestore(folder.id, { order_index: index })
          )
        );
      }
    } catch {
      if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
      set({ folders: prevFolders });
    }
  },

  deleteFolder: async (id) => {
    const prevFolders = get().folders;
    const prevLinks = get().links;
    // Deleting a group removes its whole subtree (nested groups and their tabs).
    const deletedFolderIds = getDescendantFolderIds(prevFolders, id);
    const isInDeletedFolder = (l: LinkItem) =>
      Boolean(l.folder_id && deletedFolderIds.has(l.folder_id));
    for (const l of prevLinks) {
      if (isInDeletedFolder(l)) {
        explicitlyDeletedLinkIds.add(l.id);
        pendingLocalCreateIds.delete(l.id);
        pendingReorderOverrides.delete(l.id);
      }
    }
    hiddenGuestDuplicates = hiddenGuestDuplicates.filter(
      (l) => !isInDeletedFolder(l)
    );
    const activeFolderId = get().activeFolderId;
    set({
      folders: prevFolders.filter((f) => !deletedFolderIds.has(f.id)),
      links: prevLinks.filter((l) => !isInDeletedFolder(l)),
      activeFolderId:
        activeFolderId && deletedFolderIds.has(activeFolderId)
          ? null
          : activeFolderId,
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
    } catch {
      if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
      set({ folders: prevFolders, links: prevLinks });
    }
  },
}));

if (typeof window !== 'undefined') {
  let prevFoldersRef: Folder[] = [];
  let prevLinksRef: LinkItem[] = [];
  useLinkStore.subscribe((state) => {
    if (state.isLoading) return;
    if (
      state.folders === prevFoldersRef &&
      state.links === prevLinksRef
    ) {
      return;
    }
    prevFoldersRef = state.folders;
    prevLinksRef = state.links;
    const storage = getBrowserStorage();
    if (!storage) return;

    if (state.authUser) {
      // Signed-in snapshot is only a fast-start cache for Firestore data; failures are ignored.
      saveWorkspace(storage, signedInCacheKey(state.authUser.uid), {
        folders: state.folders,
        links: state.links,
      });
      return;
    }

    if (guestStorageBlocked) return;
    const payload = guestPersistPayload(state.folders, state.links);
    const raw = serializeWorkspaceData(payload);
    if (raw === lastGuestRaw) return;
    if (saveWorkspace(storage, GUEST_WORKSPACE_KEY, payload)) {
      lastGuestRaw = raw;
      guestSaveFailed = false;
    } else if (!guestSaveFailed) {
      guestSaveFailed = true;
      useLinkStore.setState({ errorMessage: GUEST_SAVE_FAILED_MESSAGE });
    }
  });

  // Another tab changed the guest workspace: reload it so this tab never overwrites it with stale data.
  // `key === null` means localStorage.clear(): reload too, so stale memory is not written back.
  window.addEventListener('storage', (event) => {
    const state = useLinkStore.getState();
    if (!isGuestWorkspaceStorageKey(event.key) || state.authUser || state.isLoading) {
      return;
    }
    const guest = readGuestWorkspace();
    useLinkStore.setState({
      folders: guest.folders,
      links: guest.links,
      errorMessage: guest.errorMessage ?? state.errorMessage,
    });
  });
}
