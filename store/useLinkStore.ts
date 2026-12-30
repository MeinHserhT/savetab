'use client';

import { create } from 'zustand';
import {
  Folder,
  FolderSortMode,
  LinkItem,
  LinkStatus,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_ORDER_INDEX,
  ORDER_INDEX_STEP,
  ScrapedMetadata,
  TabGroupColor,
} from '../lib/types';
import {
  MAX_FOLDER_NAME_BYTES,
  UrlTooLongError,
  canSetFolderParent,
  changedOrderLinks,
  clampHttpStatus,
  computeSparseOrderIndex,
  consolidateLinksAcrossGroups,
  ConsolidateLinksResult,
  createRandomSuffix,
  extractYouTubeVideoIdFromUrl,
  findCrossFolderDuplicateLinks,
  findDuplicateLinkInFolder,
  findExistingGroupForLinkSource,
  getDescendantFolderIds,
  isLinkStatus,
  isPlaceholderLikeTitle,
  moveAndReorderGroupLinks,
  normalizeLinkSourceDomain,
  normalizeLinkUrlKey,
  parseHttpUrl,
  placeNewLinkInLane,
  placeRestoredLinkInLane,
  rebalanceSparseOrders,
  resolveYouTubeChannelFromLink,
  sanitizeChannelName,
  sanitizeFaviconUrl,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  sanitizeImageUrl,
  sanitizeLinkDescription,
  sanitizeLinkPatch,
  sanitizeLinkTags,
  sanitizeLinkTitle,
  sanitizeOriginalTitle,
  sanitizeVideoDuration,
  sortGroupLinks,
  truncateUtf8,
  validateLinkPatch,
  validateUserUrlInput,
} from '../lib/kanban-rules';
import type { ParsedTabFlowBackup } from '../lib/tab-group-drop';
import {
  type DuplicateMergePlan,
  planWorkspaceTagDelete,
  planWorkspaceTagRename,
} from '../lib/workspace-hygiene';
import { cleanTrackingUrl } from '../lib/url-cleaner';
import { isGoogleFaviconProxyUrl } from '../lib/tab-ui-helpers';
import {
  GUEST_WORKSPACE_KEY,
  SEEDED_GUEST_IDS_KEY_PREFIX,
  clearAllWorkspacesFromIndexedDB,
  clearLocalTabFlowStorageKeys,
  loadSeededGuestIds,
  loadSeededGuestIdsFromIndexedDB,
  loadWorkspaceWithMigration,
} from '../lib/workspace-storage';
import { useBackgroundStore } from './useBackgroundStore';
import {
  scheduleCloudPreferencesSync,
  setActivePreferencesSyncUid,
  usePreferencesStore,
} from './usePreferencesStore';
import { useLanguageStore } from './useLanguageStore';
import { useUndoStore } from './link-store-undo';
import { loadFirebase } from '../lib/firebase-loader';
import {
  canCreateUnconfirmedLink,
  clampReadingMinutes,
  defaultSeedFolderId,
} from '../lib/cloud-sync';
import {
  detectSavedAuthSession,
  hasSyncAuthSessionHint,
  planAuthTransition,
} from '../lib/auth-session';
import {
  AUTO_TRANSLATE_CJK_STORAGE_KEY,
  CARD_DENSITY_STORAGE_KEY,
  buildFolder,
  buildImmediateLinkItem,
  clearVideoMetaCache,
  debouncedPersistWorkspace,
  defaultLinkFavicon,
  defaultSavedGroupName,
  extractPartialBatchIds,
  fetchScrapedMetadata,
  getBrowserStorage,
  isAbortError,
  makeUniqueId,
  mergeCachedVideoDuration,
  pruneVideoMetaCache,
  removeSignedInCache,
  storeErr,
  writeVideoMetaCache,
  writeVideoMetaCacheBatch,
} from './link-store-helpers';
import type {
  CloudSessionState,
  CloudStoreContext,
} from './link-store-cloud';

export type CloudSyncStatus = 'idle' | 'connecting' | 'synced' | 'paused';

export interface AddLinkOptions {
  signal?: AbortSignal;
  preserveRawUrl?: boolean;
  /** When the URL exists in another folder: 'copy' (default) creates a paired copy; 'move' relocates it here. */
  duplicateResolution?: 'copy' | 'move';
}

export interface AddLinksBatchOptions {
  preserveRawUrl?: boolean;
  notifyOnAdd?: boolean;
}

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous?: boolean;
}

export interface BatchLinkInput {
  url: string;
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
}

export interface AddLinksBatchResult {
  added: LinkItem[];
  skippedDuplicates: number;
}

export type WorkspaceNotice =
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
  pinned?: boolean;
  title?: string;
  description?: string;
  target_link_id?: string | null;
  position?: 'before' | 'after';
}

export interface LinkStoreState {
  authUser: AuthUserSummary | null;
  isAuthReady: boolean;
  cloudSyncStatus: CloudSyncStatus;
  cloudLoadFailed: boolean;
  isOnline: boolean;
  hasPendingCloudWrites: boolean;
  archivedLoaded: boolean;
  archivedCloudCount: number | null;
  links: LinkItem[];
  folders: Folder[];
  activeFolderId: string | null;
  cardDensity: 'rich' | 'compact';
  autoTranslateCjk: boolean;
  newlyCreatedGroupId: string | null;
  isImportingGroup: boolean;
  isLoading: boolean;
  errorMessage: string | null;
  workspaceNotice: WorkspaceNotice | null;
  highlightedLinkId: string | null;
  highlightNonce: number;

  fetchInitialData: () => Promise<void>;
  syncAuthUser: (user: AuthUserSummary | null) => Promise<void>;
  reconnectCloudSync: () => Promise<void>;
  ensureArchivedLinksLoaded: () => Promise<void>;
  prepareForAccountDeletion: () => void;
  clearLocalWorkspaceData: () => Promise<void>;
  setActiveFolderId: (folderId: string | null) => void;
  initCardDensity: () => void;
  setCardDensity: (density: 'rich' | 'compact') => void;
  initAutoTranslateCjk: () => void;
  setAutoTranslateCjk: (enabled: boolean) => void;
  clearNewlyCreatedGroupId: () => void;
  setErrorMessage: (message: string | null) => void;
  clearError: () => void;
  clearNotice: () => void;
  cancelActiveImport: () => void;
  notifyPopupsBlocked: (blockedCount: number) => void;
  clearHighlightedLinkId: () => void;
  highlightLink: (linkId: string) => void;

  addLink: (
    payload: CreateLinkPayload,
    options?: AddLinkOptions
  ) => Promise<LinkItem | null>;
  addLinksBatchToFolder: (
    folderId: string,
    tabs: BatchLinkInput[],
    options?: AddLinksBatchOptions
  ) => Promise<AddLinksBatchResult>;
  updateLink: (
    id: string,
    patch: Partial<
      Pick<
        LinkItem,
        | 'url'
        | 'title'
        | 'original_title'
        | 'description'
        | 'folder_id'
        | 'status'
        | 'pinned'
        | 'http_status'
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
  toggleLinkPinned: (linkId: string) => Promise<void>;
  reorderLink: (
    linkId: string,
    targetFolderId: string | null,
    targetLinkId?: string | null,
    position?: 'before' | 'after'
  ) => Promise<void>;
  deleteLink: (id: string) => Promise<void>;
  restoreDeletedLink: (link: LinkItem) => Promise<LinkItem | null>;
  bulkMoveLinks: (
    linkIds: string[],
    targetFolderId: string
  ) => Promise<number>;
  bulkDeleteLinks: (
    linkIds: string[],
    options?: { recordUndo?: boolean }
  ) => Promise<LinkItem[]>;
  bulkUpdateLinksStatus: (linkIds: string[], status: LinkStatus) => Promise<void>;
  bulkAddTagToLinks: (linkIds: string[], tag: string) => Promise<void>;
  bulkRemoveTagFromLinks: (linkIds: string[], tag: string) => Promise<void>;
  restoreDeletedLinks: (links: LinkItem[]) => Promise<LinkItem[]>;
  restoreDeletedFolderSubtree: (
    folders: Folder[],
    links: LinkItem[]
  ) => Promise<boolean>;
  applyLinkPatchesBatch: (
    entries: ReadonlyArray<{
      id: string;
      patch: Partial<
        Pick<
          LinkItem,
          | 'status'
          | 'folder_id'
          | 'order_index'
          | 'pinned'
          | 'tags'
          | 'scrape_status'
          | 'http_status'
          | 'url'
          | 'domain'
        >
      >;
    }>
  ) => Promise<boolean>;
  applyLinkHealthResults: (
    entries: ReadonlyArray<{
      id: string;
      scrape_status: 'ok' | 'degraded';
      http_status: number | null;
    }>
  ) => Promise<number>;
  mergeDuplicateGroups: (
    plans: ReadonlyArray<DuplicateMergePlan>
  ) => Promise<{ mergedClusters: number; deletedCount: number }>;
  renameWorkspaceTag: (
    sourceTag: string,
    targetTag: string
  ) => Promise<{ updatedCount: number; merged: boolean }>;
  deleteWorkspaceTag: (tag: string) => Promise<number>;
  refreshLinkMetadata: (
    linkId: string,
    options?: { bypassCache?: boolean }
  ) => Promise<ScrapedMetadata | null>;
  createFolder: (
    name: string,
    parentId: string | null,
    color?: TabGroupColor
  ) => Promise<Folder | null>;
  createFolderWithLinks: (payload: {
    name: string;
    color?: TabGroupColor;
    parentId?: string | null;
    tabs: BatchLinkInput[];
    focusInlineRename?: boolean;
    preserveRawUrl?: boolean;
    allowCrossFolderDuplicates?: boolean;
  }) => Promise<Folder | null>;
  importWorkspaceBackup: (
    backup: ParsedTabFlowBackup
  ) => Promise<ImportBackupResult | null>;
  updateFolder: (
    id: string,
    patch: Partial<
      Pick<
        Folder,
        'name' | 'color' | 'collapsed' | 'pinned' | 'order_index' | 'parent_id'
      >
    >
  ) => Promise<void>;
  toggleFolderCollapsed: (folderId: string) => Promise<void>;
  toggleFolderPinned: (folderId: string) => Promise<void>;
  setAllFoldersCollapsed: (collapsed: boolean) => Promise<void>;
  moveFolderStep: (
    folderId: string,
    direction: 'up' | 'down'
  ) => Promise<void>;
  reparentFolder: (
    folderId: string,
    targetParentId: string | null
  ) => Promise<void>;
  sortFolderLinks: (folderId: string, mode: FolderSortMode) => Promise<void>;
  reorderFolders: (
    sourceFolderId: string,
    targetFolderId: string,
    position?: 'before' | 'after'
  ) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
}

type LinkStoreCloudModule = typeof import('./link-store-cloud');
let loadedCloudModule: LinkStoreCloudModule | null = null;
let loadingCloudPromise: Promise<LinkStoreCloudModule> | null = null;

function loadLinkStoreCloud(): Promise<LinkStoreCloudModule> {
  if (loadedCloudModule) {
    return Promise.resolve(loadedCloudModule);
  }
  if (!loadingCloudPromise) {
    loadingCloudPromise = import('./link-store-cloud')
      .then((mod) => {
        loadedCloudModule = mod;
        return mod;
      })
      .catch((error) => {
        loadingCloudPromise = null;
        throw error;
      });
  }
  return loadingCloudPromise;
}

let activeFirestoreUnsubscribe: (() => void) | null = null;
function stopFirestoreSubscription() {
  activeFirestoreUnsubscribe?.();
  activeFirestoreUnsubscribe = null;
  sessionState.archivedUnsubscribe?.();
  sessionState.archivedUnsubscribe = null;
  sessionState.activeCloudLinks = [];
  sessionState.archivedCloudLinks = [];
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

const sessionState: CloudSessionState = {
  manuallyMovedLinkIds: new Set<string>(),
  explicitlyDeletedLinkIds: new Set<string>(),
  explicitlyDeletedFolderIds: new Set<string>(),
  restoredMissingCloudLinkIds: new Set<string>(),
  // Links this device created that no snapshot has confirmed yet (the only ones a
  // snapshot may restore), and every id any snapshot of this session contained.
  pendingLocalCreateIds: new Set<string>(),
  everSeenCloudIds: new Set<string>(),
  pendingReorderOverrides: new Map(),
  // Tracks whether a confirmed server snapshot (fromCache === false) has arrived this session.
  // Prevents offline pre-sync local-write snapshots from evicting cached server tabs/folders.
  hasConfirmedServerLinksSnapshot: false,
  hasConfirmedServerFoldersSnapshot: false,
  pendingFolderReorderUntil: 0,
  activeCloudLinks: [],
  archivedCloudLinks: [],
  archivedUnsubscribe: null,
};

const inFlightAddByUrlKey = new Map<string, Promise<LinkItem | null>>();
const activeScrapeControllers = new Set<AbortController>();
let activeImportToken = 0;
let reorderOverrideSweepTimer: ReturnType<typeof setTimeout> | null = null;

function clearReorderOverrideSweepTimer(): void {
  if (reorderOverrideSweepTimer !== null) {
    clearTimeout(reorderOverrideSweepTimer);
    reorderOverrideSweepTimer = null;
  }
}

function scheduleReorderOverrideSweep(): void {
  clearReorderOverrideSweepTimer();
  if (sessionState.pendingReorderOverrides.size === 0) return;
  const now = Date.now();
  let earliestExpiry = Number.POSITIVE_INFINITY;
  for (const entry of sessionState.pendingReorderOverrides.values()) {
    if (entry.expiresAt < earliestExpiry) {
      earliestExpiry = entry.expiresAt;
    }
  }
  if (!Number.isFinite(earliestExpiry)) return;
  const delayMs = Math.max(100, earliestExpiry - now + 100);
  reorderOverrideSweepTimer = setTimeout(() => {
    reorderOverrideSweepTimer = null;
    const currentNow = Date.now();
    for (const [id, entry] of sessionState.pendingReorderOverrides.entries()) {
      if (currentNow >= entry.expiresAt) {
        sessionState.pendingReorderOverrides.delete(id);
      }
    }
    if (sessionState.pendingReorderOverrides.size > 0) {
      scheduleReorderOverrideSweep();
    }
  }, delayMs);
}

// Pinned ids keep their lane during consolidation: manual moves and in-flight reorders.
function activePinnedIds(): Set<string> {
  return new Set<string>([
    ...sessionState.manuallyMovedLinkIds,
    ...sessionState.pendingReorderOverrides.keys(),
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
  clearReorderOverrideSweepTimer();
  sessionState.manuallyMovedLinkIds.clear();
  sessionState.explicitlyDeletedLinkIds.clear();
  sessionState.explicitlyDeletedFolderIds.clear();
  sessionState.restoredMissingCloudLinkIds.clear();
  sessionState.pendingLocalCreateIds.clear();
  sessionState.everSeenCloudIds.clear();
  inFlightAddByUrlKey.clear();
  sessionState.pendingReorderOverrides.clear();
  sessionState.hasConfirmedServerLinksSnapshot = false;
  sessionState.hasConfirmedServerFoldersSnapshot = false;
  sessionState.pendingFolderReorderUntil = 0;
  sessionState.activeCloudLinks = [];
  sessionState.archivedCloudLinks = [];
  abortActiveScrapeControllers();
  activeImportToken += 1;
}

/**
 * Pins reordered links to their new folder/order so a stale snapshot cannot undo them
 * while the writes are in flight (moved links also pin their target folder).
 */
function holdReorderOverrides(
  changedLinks: LinkItem[],
  movedLinkIds: string | ReadonlySet<string> | null
): void {
  if (!useLinkStore.getState().authUser || changedLinks.length === 0) {
    return;
  }
  const now = Date.now();
  const minHoldUntil = now + 4000;
  const expiresAt = now + 15000;
  const isMoved = (id: string) =>
    typeof movedLinkIds === 'string'
      ? id === movedLinkIds
      : movedLinkIds !== null && movedLinkIds.has(id);

  for (const item of changedLinks) {
    if (isMoved(item.id)) {
      sessionState.pendingReorderOverrides.set(item.id, {
        item,
        folder_id: item.folder_id,
        order_index: item.order_index,
        minHoldUntil,
        expiresAt,
      });
    } else {
      sessionState.pendingReorderOverrides.set(item.id, {
        item,
        order_index: item.order_index,
        minHoldUntil,
        expiresAt,
      });
    }
  }
  scheduleReorderOverrideSweep();
}

const cloudCtx: CloudStoreContext = {
  get: () => useLinkStore.getState(),
  set: (partial) => useLinkStore.setState(partial),
  getAuthSessionToken: () => authSessionToken,
  getActiveImportToken: () => activeImportToken,
  isActiveWorkspace,
  activePinnedIds,
  stopFirestoreSubscription,
  setFirestoreUnsubscribe: (unsub) => {
    activeFirestoreUnsubscribe = unsub;
  },
  sessionState,
};

function schedulePersistConsolidated(
  consolidated: ConsolidateLinksResult,
  authUser: AuthUserSummary | null,
  sessionToken: number
): void {
  if (!authUser || consolidated.updatedKeptLinks.length === 0) return;
  void loadLinkStoreCloud()
    .then((cloud) =>
      cloud.persistConsolidatedState(
        consolidated,
        authUser,
        sessionToken,
        cloudCtx
      )
    )
    .catch(() => {});
}

const workspacePersister = debouncedPersistWorkspace(
  () => useLinkStore.getState(),
  (partial) => useLinkStore.setState(partial)
);

export const useLinkStore = create<LinkStoreState>((set, get) => {
  return {
    authUser: null,
    isAuthReady: false,
    cloudSyncStatus: 'idle',
    cloudLoadFailed: false,
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    hasPendingCloudWrites: false,
    archivedLoaded: true,
    archivedCloudCount: null,
    links: [],
    folders: [],
    activeFolderId: null,
    cardDensity: 'rich',
    autoTranslateCjk: true,
    newlyCreatedGroupId: null,
    isImportingGroup: false,
    isLoading: true,
    errorMessage: null,
    workspaceNotice: null,
    highlightedLinkId: null,
    highlightNonce: 0,

    fetchInitialData: async () => {
      // Signed-in workspaces come from the cached snapshot + Firestore (`syncAuthUser`).
      if (get().authUser) return;
      const startToken = authSessionToken;
      if (!get().isAuthReady) {
        // Keep loading active while a saved auth session is restoring so guest data never flashes.
        if (hasSyncAuthSessionHint(getBrowserStorage())) return;
        const hasSavedSession = await detectSavedAuthSession();
        if (get().authUser || startToken !== authSessionToken) return;
        if (hasSavedSession && !get().isAuthReady) return;
        if (!get().isLoading) return;
      }
      const guest = await workspacePersister.readGuestWorkspaceAsync(
        sessionState.manuallyMovedLinkIds
      );
      if (get().authUser || startToken !== authSessionToken || !get().isLoading) {
        return;
      }
      set({
        folders: guest.folders,
        links: guest.links,
        cloudSyncStatus: 'idle',
        cloudLoadFailed: false,
        archivedLoaded: true,
        archivedCloudCount: null,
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
          const noopToken = authSessionToken;
          const guest = await workspacePersister.readGuestWorkspaceAsync(
            sessionState.manuallyMovedLinkIds
          );
          if (get().authUser || noopToken !== authSessionToken) return;
          if (!get().isLoading) {
            set({
              isAuthReady: true,
              cloudSyncStatus: 'idle',
              cloudLoadFailed: false,
            });
            return;
          }
          set({
            folders: guest.folders,
            links: guest.links,
            isAuthReady: true,
            cloudSyncStatus: 'idle',
            cloudLoadFailed: false,
            archivedLoaded: true,
            archivedCloudCount: null,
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
        await workspacePersister.flushAsync();
      } else {
        workspacePersister.cancel();
        workspacePersister.setSignedInCacheTracking(null, null);
      }

      const session = ++authSessionToken;
      useUndoStore.getState().clearHistory();
      stopFirestoreSubscription();
      // Capture an anonymous workspace before it is replaced: it is merged into the new account.
      const carriedWorkspace =
        transition.kind === 'switch' && transition.carryAnonymousWorkspace
          ? { folders: get().folders, links: get().links }
          : null;
      resetSessionState();
      workspacePersister.invalidateGuestRead();

      if (!user) {
        if (transition.kind !== 'sign-out') return;
        setActivePreferencesSyncUid(null);
        clearVideoMetaCache();
        // Hydrate the guest workspace from IndexedDB/localStorage before clearing authUser
        // so the persistence subscriber never writes the signed-in board into the guest key.
        const guest = await workspacePersister.readGuestWorkspaceAsync(
          sessionState.manuallyMovedLinkIds
        );
        if (session !== authSessionToken) return;
        set({
          authUser: null,
          isAuthReady: true,
          cloudSyncStatus: 'idle',
          cloudLoadFailed: false,
          hasPendingCloudWrites: false,
          archivedLoaded: true,
          archivedCloudCount: null,
          activeFolderId: null,
          isImportingGroup: false,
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
      // Seed the cloud from the stored guest workspace (IndexedDB or localStorage, incl. hidden twins),
      // plus the anonymous account being left behind (if any).
      const [guestSeedLoad, cachedUserSnapshot, idbSeededIds] = await Promise.all([
        loadWorkspaceWithMigration({
          key: GUEST_WORKSPACE_KEY,
          storage,
          isGuest: true,
        }),
        workspacePersister.readSignedInCacheAsync(user.uid),
        loadSeededGuestIdsFromIndexedDB(user.uid),
      ]);
      if (session !== authSessionToken) return;

      const guestSeed = guestSeedLoad.data;
      const seedFolders = [
        ...guestSeed.folders,
        ...(carriedWorkspace?.folders ?? []),
      ];
      const seedLinks = [
        ...guestSeed.links,
        ...(carriedWorkspace?.links ?? []),
      ];
      const alreadySeededIds = new Set<string>(idbSeededIds);
      if (storage) {
        for (const id of loadSeededGuestIds(storage, user.uid)) {
          alreadySeededIds.add(id);
        }
      }
      const hasCachedUserSnapshot = Boolean(
        cachedUserSnapshot && cachedUserSnapshot.raw !== null
      );
      workspacePersister.setSignedInCacheTracking(
        user.uid,
        hasCachedUserSnapshot ? cachedUserSnapshot!.raw : null
      );
      workspacePersister.clearHiddenGuestDuplicates();
      set({
        authUser: user,
        isAuthReady: true,
        cloudSyncStatus: 'connecting',
        cloudLoadFailed: false,
        hasPendingCloudWrites: false,
        archivedLoaded: false,
        archivedCloudCount: null,
        activeFolderId: null,
        isImportingGroup: false,
        workspaceNotice: null,
        highlightedLinkId: null,
        folders: hasCachedUserSnapshot ? cachedUserSnapshot!.folders : [],
        links: hasCachedUserSnapshot ? cachedUserSnapshot!.links : [],
        isLoading: !hasCachedUserSnapshot,
        errorMessage: null,
      });
      if (transition.kind === 'switch' && transition.clearCacheUid) {
        removeSignedInCache(transition.clearCacheUid);
      }

      try {
        const cloud = await loadLinkStoreCloud();
        if (session !== authSessionToken) return;
        await cloud.startCloudSyncForUser({
          user,
          session,
          seedFolders,
          seedLinks,
          alreadySeededIds,
          storage,
          ctx: cloudCtx,
        });
      } catch (error) {
        console.error('Failed to load cloud sync module:', error);
        if (session !== authSessionToken) return;
        const hasVisibleData =
          get().folders.length > 0 || get().links.length > 0;
        set({
          cloudSyncStatus: 'paused',
          cloudLoadFailed: !hasVisibleData,
          isLoading: false,
          errorMessage: storeErr().cloudSyncFailed,
        });
      }
    },

    reconnectCloudSync: async () => {
      const user = get().authUser;
      if (!user) return;
      const session = ++authSessionToken;
      stopFirestoreSubscription();
      sessionState.hasConfirmedServerLinksSnapshot = false;
      sessionState.hasConfirmedServerFoldersSnapshot = false;
      const hasLocalData = get().folders.length > 0 || get().links.length > 0;
      set({
        cloudSyncStatus: 'connecting',
        cloudLoadFailed: false,
        archivedLoaded: false,
        isLoading: !hasLocalData,
        errorMessage: null,
      });

      const storage = getBrowserStorage();
      try {
        const cloud = await loadLinkStoreCloud();
        if (session !== authSessionToken) return;
        await cloud.startCloudSyncForUser({
          user,
          session,
          seedFolders: [],
          seedLinks: [],
          alreadySeededIds: new Set<string>(),
          storage,
          skipSeed: true,
          ctx: cloudCtx,
        });
      } catch (error) {
        console.error('Reconnect cloud sync failed:', error);
        if (session !== authSessionToken) return;
        set({
          cloudSyncStatus: 'paused',
          cloudLoadFailed: !hasLocalData,
          isLoading: false,
          errorMessage: storeErr().cloudSyncFailed,
        });
      }
    },

    ensureArchivedLinksLoaded: async () => {
      const user = get().authUser;
      if (!user || get().archivedLoaded) return;
      const session = authSessionToken;
      try {
        const cloud = await loadLinkStoreCloud();
        if (session !== authSessionToken) return;
        await cloud.attachArchivedLinksSubscription({
          uid: user.uid,
          session,
          ctx: cloudCtx,
        });
      } catch (error) {
        console.warn('Lazy archived subscription failed:', error);
      }
    },

    prepareForAccountDeletion: () => {
      const prevUid = get().authUser?.uid;
      authSessionToken += 1;
      setActivePreferencesSyncUid(null);
      stopFirestoreSubscription();
      workspacePersister.cancel();
      workspacePersister.setSignedInCacheTracking(null, null);
      resetSessionState();
      clearVideoMetaCache();
      if (prevUid) {
        removeSignedInCache(prevUid);
        const storage = getBrowserStorage();
        try {
          storage?.removeItem?.(`${SEEDED_GUEST_IDS_KEY_PREFIX}${prevUid}`);
        } catch {
          // Ignore storage cleanup failure
        }
      }
    },

    clearLocalWorkspaceData: async () => {
      workspacePersister.cancel();
      workspacePersister.clearHiddenGuestDuplicates();
      workspacePersister.invalidateGuestRead();
      workspacePersister.resetGuestState();
      clearVideoMetaCache();
      resetSessionState();
      useUndoStore.getState().clearHistory();
      try {
        const { useEnrichmentStore } = await import('./link-store-enrichment');
        useEnrichmentStore.getState().resetEnrichmentTracking();
      } catch {
        // Ignore if enrichment module unavailable
      }

      const storage = getBrowserStorage();
      clearLocalTabFlowStorageKeys(storage);
      await clearAllWorkspacesFromIndexedDB();
      await useBackgroundStore.getState().resetLocalBackground();

      if (get().authUser) return;
      usePreferencesStore.setState({ viewMode: 'kanban' });
      set({
        folders: [],
        links: [],
        activeFolderId: null,
        cardDensity: 'rich',
        autoTranslateCjk: true,
        isImportingGroup: false,
        workspaceNotice: null,
        highlightedLinkId: null,
        newlyCreatedGroupId: null,
        errorMessage: null,
      });
      // Cancel the debounced persist triggered by resetting folders/links so storage stays empty.
      workspacePersister.cancel();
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
      if (get().cardDensity === density) return;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(CARD_DENSITY_STORAGE_KEY, density);
        } catch {
          // Ignore storage write failure
        }
      }
      set({ cardDensity: density });
      scheduleCloudPreferencesSync({ cardDensity: density });
    },
    initAutoTranslateCjk: () => {
      if (typeof window === 'undefined') return;
      try {
        const saved = window.localStorage.getItem(AUTO_TRANSLATE_CJK_STORAGE_KEY);
        if (saved === 'false' || saved === '0') {
          set({ autoTranslateCjk: false });
        } else if (saved === 'true' || saved === '1') {
          set({ autoTranslateCjk: true });
        }
      } catch {
        // Ignore unreadable storage (privacy mode)
      }
    },
    setAutoTranslateCjk: (enabled) => {
      const next = Boolean(enabled);
      if (get().autoTranslateCjk === next) return;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            AUTO_TRANSLATE_CJK_STORAGE_KEY,
            next ? 'true' : 'false'
          );
        } catch {
          // Ignore storage write failure
        }
      }
      set({ autoTranslateCjk: next });
      scheduleCloudPreferencesSync({ autoTranslateCjk: next });
    },
    clearNewlyCreatedGroupId: () => set({ newlyCreatedGroupId: null }),
    setErrorMessage: (message) => {
      if (message === null) {
        workspacePersister.clearGuestSaveFailed();
      }
      set({ errorMessage: message });
    },
    clearError: () => {
      workspacePersister.clearGuestSaveFailed();
      set({ errorMessage: null });
    },
    // Preserve `highlightedLinkId` so a timed-out toast never cancels a Ctrl+K card highlight.
    clearNotice: () => set({ workspaceNotice: null }),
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
      const rawInputUrl = options?.preserveRawUrl
        ? payload.url
        : cleanTrackingUrl(payload.url).url;
      const validation = validateUserUrlInput(rawInputUrl);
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
      const inFlightKey = `${payload.folder_id ?? '__auto__'}::${urlKey}`;
      const existingInFlight = inFlightAddByUrlKey.get(inFlightKey);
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

          // Per-folder uniqueness: only a copy in the SAME folder blocks creation.
          const preExistingSameFolder = knownPayloadFolderId
            ? findDuplicateLinkInFolder(
                linkUrl,
                knownPayloadFolderId,
                previousLinks
              )
            : null;

          // Explicit 'move' resolution relocates an existing copy from another folder.
          if (
            !preExistingSameFolder &&
            knownPayloadFolderId &&
            options?.duplicateResolution === 'move'
          ) {
            const crossFolderMatch = findCrossFolderDuplicateLinks(
              linkUrl,
              knownPayloadFolderId,
              previousLinks
            )[0];
            if (crossFolderMatch) {
              await get().reorderLink(
                crossFolderMatch.id,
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
                get().links.find((item) => item.id === crossFolderMatch.id) ?? {
                  ...crossFolderMatch,
                  folder_id: knownPayloadFolderId,
                };
              set((curr) => ({
                highlightedLinkId: movedDuplicate.id,
                highlightNonce: curr.highlightNonce + 1,
                activeFolderId: knownPayloadFolderId,
                workspaceNotice: null,
              }));
              return movedDuplicate;
            }
          }

          if (preExistingSameFolder) {
            const immediateConsolidated = consolidateLinksAcrossGroups(
              previousLinks,
              previousFolders,
              activePinnedIds()
            );
            if (!sessionUser) {
              workspacePersister.mergeHiddenGuestDuplicates(
                immediateConsolidated.removedDuplicateLinks
              );
            }
            const immediateKept =
              immediateConsolidated.links.find(
                (item) => item.id === preExistingSameFolder.id
              ) ?? preExistingSameFolder;

            set((curr) => ({
              links: immediateConsolidated.links,
              highlightedLinkId: immediateKept.id,
              highlightNonce: curr.highlightNonce + 1,
              activeFolderId: immediateKept.folder_id ?? curr.activeFolderId,
              workspaceNotice: null,
            }));

            schedulePersistConsolidated(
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
            userAbortController.signal,
            { translateCjk: get().autoTranslateCjk }
          );
          if (
            userAbortController.signal.aborted ||
            !isActiveWorkspace(sessionUid, sessionToken)
          ) {
            return null;
          }
          const fallbackDomain =
            truncateUtf8(
              parsedUrl.hostname.replace(/^www\./i, ''),
              MAX_LINK_DOMAIN_LENGTH
            ).trim() || 'example.com';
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
          const defaultFavicon = defaultLinkFavicon(linkUrl, fallbackDomain, ytId);

          const createdLink: LinkItem = {
            id: makeUniqueId('lnk'),
            user_id: authUser?.uid || 'usr-local',
            folder_id: null,
            url: linkUrl,
            domain:
              truncateUtf8(
                (metadata?.domain || fallbackDomain).trim(),
                MAX_LINK_DOMAIN_LENGTH
              ).trim() || fallbackDomain,
            title:
              sanitizeLinkTitle(
                resolvedTitle,
                fallbackDomain,
                MAX_LINK_TITLE_LENGTH
              ) || fallbackDomain,
            original_title: sanitizeOriginalTitle(metadata?.original_title),
            description: sanitizeLinkDescription(
              payload.description?.trim() ||
                metadata?.description ||
                (ytId
                  ? `YouTube video clip (https://www.youtube.com/watch?v=${ytId}).`
                  : `Saved link from ${fallbackDomain}.`),
              MAX_LINK_DESCRIPTION_LENGTH
            ),
            image_url: metadata
              ? sanitizeImageUrl(metadata.image_url)
              : ytId
              ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
              : null,
            favicon: sanitizeFaviconUrl(metadata?.favicon, defaultFavicon),
            status: isLinkStatus(payload.status)
              ? payload.status
              : LinkStatus.UNREAD,
            pinned: Boolean(payload.pinned),
            tags: sanitizeLinkTags(payload.tags),
            reading_minutes: resolvedReadingMinutes,
            video_duration: sanitizeVideoDuration(metadata?.video_duration),
            channel_name: sanitizeChannelName(metadata?.channel_name),
            order_index: 0,
            created_at: nowIso,
            updated_at: nowIso,
            scrape_status: metadata?.scrape_status ?? 'degraded',
            http_status: clampHttpStatus(metadata?.http_status),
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

          // URL already saved in the target folder: store nothing new, only enrich placeholder metadata.
          const matchedDuplicate =
            (preExistingSameFolder &&
              currentLinks.find(
                (item) => item.id === preExistingSameFolder.id
              )) ||
            findDuplicateLinkInFolder(linkUrl, fallbackFolderId, currentLinks);
          if (matchedDuplicate) {
            const duplicatePatch: Partial<
              Pick<
                LinkItem,
                | 'title'
                | 'original_title'
                | 'description'
                | 'image_url'
                | 'favicon'
                | 'reading_minutes'
                | 'scrape_status'
                | 'http_status'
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
              if (createdLink.original_title) {
                duplicatePatch.original_title = createdLink.original_title;
              }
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
              duplicatePatch.http_status = createdLink.http_status ?? null;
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
            set((curr) => ({
              errorMessage: null,
              highlightedLinkId: keptLink.id,
              highlightNonce: curr.highlightNonce + 1,
              activeFolderId: keptLink.folder_id ?? curr.activeFolderId,
              workspaceNotice: null,
            }));
            return keptLink;
          }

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
              order_index: ORDER_INDEX_STEP,
              color: 'blue' as const,
              collapsed: false,
            };

          const nextFolders = createdDefaultFolder
            ? [...currentFolders, targetFolderObj]
            : currentFolders;

          if (payload.target_link_id) {
            sessionState.manuallyMovedLinkIds.add(finalCreatedLink.id);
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
            workspacePersister.mergeHiddenGuestDuplicates(
              consolidated.removedDuplicateLinks
            );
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

          const prevSiblingOrders = new Map<string, number>();
          if (renumberedSiblings.length > 0) {
            const prevOrderById = new Map(
              currentLinks.map((item) => [item.id, item.order_index])
            );
            for (const sibling of renumberedSiblings) {
              const prevOrder = prevOrderById.get(sibling.id);
              if (prevOrder !== undefined) {
                prevSiblingOrders.set(sibling.id, prevOrder);
              }
            }
          }

          const syncToCloud = Boolean(authUser);
          if (syncToCloud) {
            // Mark as an unconfirmed local create so snapshots may restore it until confirmed.
            sessionState.pendingLocalCreateIds.add(placedLink.id);
            if (renumberedSiblings.length > 0) {
              holdReorderOverrides(renumberedSiblings, null);
            }
          }

          set((curr) => ({
            folders: nextFolders,
            links: consolidated.links,
            ...(placedLink.status === LinkStatus.ARCHIVED &&
            !curr.archivedLoaded &&
            curr.archivedCloudCount !== null
              ? { archivedCloudCount: curr.archivedCloudCount + 1 }
              : {}),
            errorMessage: null,
            workspaceNotice: null,
            highlightedLinkId: placedLink.id,
            activeFolderId: placedLink.folder_id ?? fallbackFolderId,
          }));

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
                sessionState.pendingLocalCreateIds.delete(placedLink.id);
                sessionState.manuallyMovedLinkIds.delete(placedLink.id);
                sessionState.pendingReorderOverrides.delete(placedLink.id);
                for (const sibling of renumberedSiblings) {
                  sessionState.pendingReorderOverrides.delete(sibling.id);
                }
                pruneVideoMetaCache([placedLink]);
                if (isActiveWorkspace(authUser.uid, sessionToken)) {
                  set((curr) => {
                    const latestLinks = curr.links
                      .filter((item) => item.id !== placedLink.id)
                      .map((item) => {
                        const prevOrder = prevSiblingOrders.get(item.id);
                        return prevOrder !== undefined
                          ? { ...item, order_index: prevOrder }
                          : item;
                      });
                    const latestFolders =
                      createdDefaultFolder &&
                      !latestLinks.some((l) => l.folder_id === fallbackFolderId)
                        ? curr.folders.filter((f) => f.id !== fallbackFolderId)
                        : curr.folders;
                    return {
                      folders: latestFolders,
                      links: latestLinks,
                      ...(placedLink.status === LinkStatus.ARCHIVED &&
                      !curr.archivedLoaded &&
                      curr.archivedCloudCount !== null
                        ? {
                            archivedCloudCount: Math.max(
                              0,
                              curr.archivedCloudCount - 1
                            ),
                          }
                        : {}),
                      highlightedLinkId:
                        curr.highlightedLinkId === placedLink.id
                          ? null
                          : curr.highlightedLinkId,
                      errorMessage: storeErr().cloudSaveFailed,
                    };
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
                      pendingLocalCreateIds: sessionState.pendingLocalCreateIds,
                      everSeenCloudIds: sessionState.everSeenCloudIds,
                    }),
                    defaultSavedGroupName()
                  );
                } catch (cloudErr) {
                  console.warn('Cloud reorder sync warning:', cloudErr);
                }
              }
            })();
          }

          schedulePersistConsolidated(consolidated, authUser, sessionToken);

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
        }
      };

      const taskPromise: Promise<LinkItem | null> = runAddLink().finally(() => {
        // A sign-in/out may have replaced the map entry with a new session's add.
        if (inFlightAddByUrlKey.get(inFlightKey) === taskPromise) {
          inFlightAddByUrlKey.delete(inFlightKey);
        }
      });

      inFlightAddByUrlKey.set(inFlightKey, taskPromise);
      return taskPromise;
    },

    addLinksBatchToFolder: async (folderId, tabs, options) => {
      if (
        !folderId ||
        folderId === '__ungrouped__' ||
        !Array.isArray(tabs) ||
        tabs.length === 0
      ) {
        return { added: [], skippedDuplicates: 0 };
      }

      const preserveRawUrl = options?.preserveRawUrl === true;
      const notifyOnAdd = options?.notifyOnAdd === true;
      const currentFolders = get().folders;
      const targetFolder = currentFolders.find((f) => f.id === folderId);
      if (!targetFolder) {
        return { added: [], skippedDuplicates: 0 };
      }

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      const currentLinks = get().links;
      const userId = authUser?.uid || 'usr-local';

      // Per-folder uniqueness: only links already inside `folderId` are duplicates here.
      const existingByUrlKey = new Map<string, LinkItem>();
      for (const existing of currentLinks) {
        if (existing.folder_id !== folderId) continue;
        const key = normalizeLinkUrlKey(existing.url);
        if (key && !existingByUrlKey.has(key)) {
          existingByUrlKey.set(key, existing);
        }
      }

      const laneLinks = sortGroupLinks(
        currentLinks.filter((item) => item.folder_id === folderId)
      );
      let cursorOrder =
        laneLinks.length > 0
          ? laneLinks[laneLinks.length - 1].order_index
          : null;

      const seenBatchKeys = new Set<string>();
      const newLinks: LinkItem[] = [];
      let skippedDuplicates = 0;
      let firstExistingDuplicate: LinkItem | null = null;
      let needsRebalance = false;

      for (let i = 0; i < tabs.length; i++) {
        const tab = tabs[i];
        if (!tab?.url || !tab.url.trim()) continue;
        const candidateUrl = preserveRawUrl
          ? tab.url
          : cleanTrackingUrl(tab.url).url;
        let parsedUrl: URL;
        try {
          parsedUrl = parseHttpUrl(candidateUrl);
        } catch {
          continue;
        }
        const urlKey =
          normalizeLinkUrlKey(parsedUrl.toString()) || parsedUrl.toString();

        const existingMatch = existingByUrlKey.get(urlKey);
        if (existingMatch) {
          skippedDuplicates += 1;
          if (!firstExistingDuplicate) {
            firstExistingDuplicate = existingMatch;
          }
          continue;
        }
        if (seenBatchKeys.has(urlKey)) {
          skippedDuplicates += 1;
          continue;
        }
        seenBatchKeys.add(urlKey);

        const sparse = computeSparseOrderIndex(cursorOrder, null);
        if (sparse.needsRebalance) {
          needsRebalance = true;
        }
        cursorOrder = sparse.orderIndex;

        const created = buildImmediateLinkItem(
          parsedUrl,
          folderId,
          userId,
          sparse.orderIndex,
          {
            title: tab.title,
            original_title: tab.original_title,
            favicon: tab.favicon,
            description: tab.description,
            image_url: tab.image_url,
            video_duration: tab.video_duration,
            channel_name: tab.channel_name,
            tags: tab.tags,
            status: tab.status,
            pinned: tab.pinned,
            http_status: tab.http_status,
            idSeed: i,
          }
        );
        newLinks.push(created);
      }

      if (newLinks.length === 0) {
        if (skippedDuplicates > 0) {
          set((curr) => ({
            highlightedLinkId:
              firstExistingDuplicate?.id ?? curr.highlightedLinkId,
            highlightNonce: firstExistingDuplicate
              ? curr.highlightNonce + 1
              : curr.highlightNonce,
            workspaceNotice: {
              id: `import-${Date.now()}-${createRandomSuffix()}`,
              kind: 'bulk-import-summary',
              addedCount: 0,
              skippedCount: skippedDuplicates,
              folderName: targetFolder.name,
              folderId: targetFolder.id,
            },
          }));
        }
        return { added: [], skippedDuplicates };
      }

      let nextLinks = [...currentLinks, ...newLinks];
      let rebalancedSiblings: LinkItem[] = [];
      let placedNewLinks = newLinks;

      if (needsRebalance) {
        const combinedLane = [...laneLinks, ...newLinks];
        const rebalanced = rebalanceSparseOrders(combinedLane);
        const orderById = new Map(
          rebalanced.map((entry) => [entry.id, entry.order_index])
        );
        nextLinks = nextLinks.map((item) => {
          const nextOrder = orderById.get(item.id);
          if (nextOrder === undefined || nextOrder === item.order_index) {
            return item;
          }
          return { ...item, order_index: nextOrder };
        });
        const newIds = new Set(newLinks.map((l) => l.id));
        placedNewLinks = nextLinks.filter((l) => newIds.has(l.id));
        rebalancedSiblings = changedOrderLinks(currentLinks, nextLinks).filter(
          (l) => !newIds.has(l.id)
        );
      }

      writeVideoMetaCacheBatch(placedNewLinks);

      const prevSiblingOrders = new Map<string, number>();
      if (rebalancedSiblings.length > 0) {
        const prevOrderById = new Map(
          currentLinks.map((item) => [item.id, item.order_index])
        );
        for (const sibling of rebalancedSiblings) {
          const prevOrder = prevOrderById.get(sibling.id);
          if (prevOrder !== undefined) {
            prevSiblingOrders.set(sibling.id, prevOrder);
          }
        }
      }

      const createdLinkIds = new Set(placedNewLinks.map((l) => l.id));
      if (authUser) {
        for (const id of createdLinkIds) {
          sessionState.pendingLocalCreateIds.add(id);
        }
        if (rebalancedSiblings.length > 0) {
          holdReorderOverrides(rebalancedSiblings, null);
        }
      }

      const nextNotice: WorkspaceNotice | null =
        skippedDuplicates > 0 || notifyOnAdd
          ? {
              id: `import-${Date.now()}-${createRandomSuffix()}`,
              kind: 'bulk-import-summary',
              addedCount: placedNewLinks.length,
              skippedCount: skippedDuplicates,
              folderName: targetFolder.name,
              folderId: targetFolder.id,
            }
          : null;

      set({
        links: nextLinks,
        errorMessage: null,
        ...(nextNotice ? { workspaceNotice: nextNotice } : {}),
      });

      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) {
            for (const id of createdLinkIds) {
              sessionState.pendingLocalCreateIds.delete(id);
            }
            for (const sibling of rebalancedSiblings) {
              sessionState.pendingReorderOverrides.delete(sibling.id);
            }
            return { added: [], skippedDuplicates };
          }
          await fb.batchCreateWorkspaceItemsInFirestore(
            authUser.uid,
            [],
            placedNewLinks
          );
          if (
            rebalancedSiblings.length > 0 &&
            isActiveWorkspace(authUser.uid, sessionToken)
          ) {
            try {
              await fb.batchMoveLinksInFirestore(
                authUser.uid,
                rebalancedSiblings,
                get().folders,
                defaultSavedGroupName()
              );
            } catch (reorderErr) {
              console.warn(
                'Cloud batch add sibling rebalance warning:',
                reorderErr
              );
            }
          }
        } catch (cloudErr) {
          console.warn('Cloud batch add links failed:', cloudErr);
          const partial = extractPartialBatchIds(cloudErr);
          const hasCommitted = Boolean(partial?.hasCommitted);
          const idsToDrop = hasCommitted
            ? new Set(partial!.failedLinkIds)
            : createdLinkIds;
          for (const id of idsToDrop) {
            sessionState.pendingLocalCreateIds.delete(id);
          }
          for (const sibling of rebalancedSiblings) {
            sessionState.pendingReorderOverrides.delete(sibling.id);
          }
          const droppedLinks = placedNewLinks.filter((l) => idsToDrop.has(l.id));
          if (droppedLinks.length > 0) {
            pruneVideoMetaCache(droppedLinks);
          }
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            set((curr) => ({
              links: curr.links
                .filter((l) => !idsToDrop.has(l.id))
                .map((item) => {
                  if (hasCommitted) return item;
                  const prevOrder = prevSiblingOrders.get(item.id);
                  return prevOrder !== undefined
                    ? { ...item, order_index: prevOrder }
                    : item;
                }),
              workspaceNotice:
                nextNotice && curr.workspaceNotice?.id === nextNotice.id
                  ? null
                  : curr.workspaceNotice,
              errorMessage: storeErr().importGroupFailed,
            }));
          }
          const committedLinks = hasCommitted
            ? placedNewLinks.filter((l) => !idsToDrop.has(l.id))
            : [];
          return { added: committedLinks, skippedDuplicates };
        }
      }

      return { added: placedNewLinks, skippedDuplicates };
    },

    updateLink: async (id, patch) => {
      const previousLinks = get().links;
      const currentFolders = get().folders;
      const targetLink = previousLinks.find((item) => item.id === id);
      if (!targetLink) return;

      const authUser = get().authUser;
      // Firestore rules require a valid non-null folder_id on signed-in links (matching reorderLink).
      const normalizedPatch = { ...patch };
      if (authUser && normalizedPatch.folder_id === null) {
        delete normalizedPatch.folder_id;
      }
      if (Object.keys(normalizedPatch).length === 0) {
        return;
      }

      // Rules are the real enforcement; this keeps a bad patch from vanishing a card locally
      // or auto-creating a cloud folder for an id the user does not have.
      const validationError = validateLinkPatch(normalizedPatch, currentFolders);
      if (validationError) {
        set({
          errorMessage:
            validationError === 'url-too-long'
              ? storeErr().urlTooLong
              : validationError === 'invalid-url'
              ? storeErr().invalidUrl
              : storeErr().invalidTabUpdate,
        });
        return;
      }

      const sanitized = sanitizeLinkPatch(normalizedPatch);
      if (normalizedPatch.title !== undefined && !sanitized.title) {
        sanitized.title =
          targetLink.title || sanitized.domain || targetLink.domain || 'Saved Tab';
      }

      const effectiveUrl = sanitized.url ?? targetLink.url;
      const isExplicitFolderMove =
        normalizedPatch.folder_id !== undefined &&
        normalizedPatch.folder_id !== targetLink.folder_id;
      const targetFolderIdForDedup = isExplicitFolderMove
        ? normalizedPatch.folder_id ?? null
        : targetLink.folder_id;

      // Bug #4 fix: block editing URL or moving folder if the target folder already holds that URL.
      if (sanitized.url !== undefined || isExplicitFolderMove) {
        const sameFolderTwin = findDuplicateLinkInFolder(
          effectiveUrl,
          targetFolderIdForDedup,
          previousLinks,
          currentFolders,
          id
        );
        if (sameFolderTwin) {
          set((curr) => ({
            highlightedLinkId: sameFolderTwin.id,
            highlightNonce: curr.highlightNonce + 1,
            activeFolderId: sameFolderTwin.folder_id ?? curr.activeFolderId,
            errorMessage: null,
          }));
          return;
        }
      }

      if (sanitized.video_duration || sanitized.channel_name) {
        writeVideoMetaCache(id, effectiveUrl, {
          video_duration:
            sanitized.video_duration ?? targetLink.video_duration ?? undefined,
          reading_minutes:
            sanitized.reading_minutes ?? targetLink.reading_minutes,
          channel_name:
            sanitized.channel_name ?? targetLink.channel_name ?? undefined,
        });
      }

      const nowIso = new Date().toISOString();
      const pendingOverride = sessionState.pendingReorderOverrides.get(id);
      const effectivePatch: Partial<LinkItem> = {
        ...sanitized,
        updated_at: nowIso,
        ...(normalizedPatch.folder_id === undefined &&
        pendingOverride?.folder_id !== undefined
          ? { folder_id: pendingOverride.folder_id }
          : {}),
        ...(normalizedPatch.order_index === undefined &&
        pendingOverride?.order_index !== undefined
          ? { order_index: pendingOverride.order_index }
          : {}),
      };

      let nextLinks = previousLinks.map((item) =>
        item.id === id
          ? {
              ...item,
              ...effectivePatch,
              // Keep the original folder_id until moveAndReorderGroupLinks runs so
              // cross-folder placement and sparse order_index calculation see the move.
              ...(isExplicitFolderMove
                ? { folder_id: targetLink.folder_id }
                : {}),
            }
          : item
      );

      const folderChanged =
        effectivePatch.folder_id !== undefined &&
        effectivePatch.folder_id !== targetLink.folder_id;

      const sessionToken = authSessionToken;
      let consolidated: ConsolidateLinksResult | null = null;
      let renumberedSiblings: LinkItem[] = [];
      let prevOrderBySiblingId: Map<string, number> | null = null;

      if (folderChanged) {
        if (isExplicitFolderMove && normalizedPatch.folder_id !== undefined) {
          nextLinks = moveAndReorderGroupLinks(nextLinks, {
            linkId: id,
            targetFolderId: normalizedPatch.folder_id,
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
        if (updatedItemAfterConsolidation) {
          effectivePatch.folder_id = updatedItemAfterConsolidation.folder_id;
          effectivePatch.order_index = updatedItemAfterConsolidation.order_index;
        }

        const changedOrder = changedOrderLinks(previousLinks, nextLinks);
        renumberedSiblings = changedOrder.filter((item) => item.id !== id);
        if (renumberedSiblings.length > 0) {
          const prevMap = new Map(
            previousLinks.map((item) => [item.id, item.order_index])
          );
          prevOrderBySiblingId = new Map(
            renumberedSiblings.map((item) => [
              item.id,
              prevMap.get(item.id) ?? item.order_index,
            ])
          );
        }

        sessionState.manuallyMovedLinkIds.add(id);
        if (changedOrder.length > 0) {
          holdReorderOverrides(changedOrder, id);
        }

        if (!authUser) {
          workspacePersister.mergeHiddenGuestDuplicates(
            consolidated.removedDuplicateLinks
          );
        }
      }

      const archivedCountDelta =
        normalizedPatch.status !== undefined &&
        normalizedPatch.status !== targetLink.status
          ? normalizedPatch.status === LinkStatus.ARCHIVED
            ? 1
            : targetLink.status === LinkStatus.ARCHIVED
            ? -1
            : 0
          : 0;

      set((curr) => ({
        links: nextLinks,
        ...(archivedCountDelta !== 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount: Math.max(
                0,
                curr.archivedCloudCount + archivedCountDelta
              ),
            }
          : {}),
      }));

      if (consolidated) {
        schedulePersistConsolidated(consolidated, authUser, sessionToken);

        if (consolidated.removedDuplicateLinks.some((d) => d.id === id)) {
          return;
        }
      }

      const hasFirestoreFields =
        normalizedPatch.url !== undefined ||
        effectivePatch.domain !== undefined ||
        normalizedPatch.title !== undefined ||
        normalizedPatch.original_title !== undefined ||
        normalizedPatch.description !== undefined ||
        (effectivePatch.folder_id !== undefined &&
          effectivePatch.folder_id !== null) ||
        normalizedPatch.status !== undefined ||
        normalizedPatch.pinned !== undefined ||
        normalizedPatch.http_status !== undefined ||
        effectivePatch.order_index !== undefined ||
        normalizedPatch.channel_name !== undefined ||
        normalizedPatch.video_duration !== undefined ||
        normalizedPatch.image_url !== undefined ||
        normalizedPatch.favicon !== undefined ||
        normalizedPatch.reading_minutes !== undefined ||
        normalizedPatch.scrape_status !== undefined ||
        normalizedPatch.tags !== undefined;

      try {
        if (authUser && hasFirestoreFields) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          const targetFolder =
            typeof effectivePatch.folder_id === 'string'
              ? get().folders.find((f) => f.id === effectivePatch.folder_id)
              : undefined;
          await fb.updateLinkInFirestore(
            authUser.uid,
            id,
            effectivePatch,
            targetFolder,
            defaultSavedGroupName()
          );

          if (
            folderChanged &&
            renumberedSiblings.length > 0 &&
            isActiveWorkspace(authUser.uid, sessionToken)
          ) {
            try {
              await fb.syncReorderedLinksInFirestore(
                authUser.uid,
                id,
                renumberedSiblings,
                get().folders,
                false,
                defaultSavedGroupName()
              );
            } catch (siblingErr) {
              console.warn(
                'Cloud updateLink sibling rebalance warning:',
                siblingErr
              );
            }
          }
        }

        const statusChanged =
          normalizedPatch.status !== undefined &&
          normalizedPatch.status !== targetLink.status;
        if (statusChanged || folderChanged) {
          const prevStatus = targetLink.status;
          const nextStatus = normalizedPatch.status ?? targetLink.status;
          const prevFolderId = targetLink.folder_id;
          const prevOrderIndex = targetLink.order_index;
          const nextFolderId = folderChanged
            ? (effectivePatch.folder_id ?? null)
            : targetLink.folder_id;
          const nextOrderIndex =
            effectivePatch.order_index ?? targetLink.order_index;
          const t = useLanguageStore.getState().t;
          const statusLabel =
            nextStatus === LinkStatus.ARCHIVED
              ? t.filters.archived
              : nextStatus === LinkStatus.READING
              ? t.filters.reading
              : t.filters.unread;
          const destFolderName = nextFolderId
            ? get().folders.find((f) => f.id === nextFolderId)?.name ||
              defaultSavedGroupName()
            : t.board.ungroupedGroupTitle;
          const label = folderChanged
            ? t.bulk.movedNotice(1, destFolderName)
            : t.bulk.statusUpdatedNotice(1, statusLabel);
          useUndoStore.getState().pushCommand({
            label,
            undo: () =>
              get().applyLinkPatchesBatch([
                {
                  id,
                  patch: {
                    ...(statusChanged ? { status: prevStatus } : {}),
                    ...(folderChanged
                      ? { folder_id: prevFolderId, order_index: prevOrderIndex }
                      : {}),
                  },
                },
              ]),
            redo: () =>
              get().applyLinkPatchesBatch([
                {
                  id,
                  patch: {
                    ...(statusChanged ? { status: nextStatus } : {}),
                    ...(folderChanged
                      ? { folder_id: nextFolderId, order_index: nextOrderIndex }
                      : {}),
                  },
                },
              ]),
          });
        }
      } catch (error) {
        console.warn('Cloud link update failed:', error);
        if (folderChanged) {
          sessionState.pendingReorderOverrides.delete(id);
          for (const sibling of renumberedSiblings) {
            sessionState.pendingReorderOverrides.delete(sibling.id);
          }
        }
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        // Targeted entity rollback: restore only the patched fields of `id` without clobbering other edits.
        const revertedFields: Partial<LinkItem> = {
          updated_at: targetLink.updated_at,
        };
        if (normalizedPatch.url !== undefined) {
          revertedFields.url = targetLink.url;
          revertedFields.domain = targetLink.domain;
        }
        if (normalizedPatch.title !== undefined)
          revertedFields.title = targetLink.title;
        if (normalizedPatch.original_title !== undefined)
          revertedFields.original_title = targetLink.original_title;
        if (normalizedPatch.description !== undefined)
          revertedFields.description = targetLink.description;
        if (normalizedPatch.folder_id !== undefined) {
          revertedFields.folder_id = targetLink.folder_id;
          revertedFields.order_index = targetLink.order_index;
        }
        if (normalizedPatch.status !== undefined)
          revertedFields.status = targetLink.status;
        if (normalizedPatch.pinned !== undefined)
          revertedFields.pinned = targetLink.pinned;
        if (normalizedPatch.http_status !== undefined)
          revertedFields.http_status = targetLink.http_status;
        if (normalizedPatch.order_index !== undefined)
          revertedFields.order_index = targetLink.order_index;
        if (normalizedPatch.image_url !== undefined)
          revertedFields.image_url = targetLink.image_url;
        if (normalizedPatch.favicon !== undefined)
          revertedFields.favicon = targetLink.favicon;
        if (normalizedPatch.reading_minutes !== undefined)
          revertedFields.reading_minutes = targetLink.reading_minutes;
        if (normalizedPatch.scrape_status !== undefined)
          revertedFields.scrape_status = targetLink.scrape_status;
        if (normalizedPatch.video_duration !== undefined)
          revertedFields.video_duration = targetLink.video_duration;
        if (normalizedPatch.channel_name !== undefined)
          revertedFields.channel_name = targetLink.channel_name;
        if (normalizedPatch.tags !== undefined)
          revertedFields.tags = targetLink.tags;

        set((curr) => ({
          links: curr.links.map((item) => {
            if (item.id === id) {
              return { ...item, ...revertedFields };
            }
            const prevSiblingOrder = prevOrderBySiblingId?.get(item.id);
            if (prevSiblingOrder !== undefined) {
              return { ...item, order_index: prevSiblingOrder };
            }
            return item;
          }),
          ...(archivedCountDelta !== 0 &&
          !curr.archivedLoaded &&
          curr.archivedCloudCount !== null
            ? {
                archivedCloudCount: Math.max(
                  0,
                  curr.archivedCloudCount - archivedCountDelta
                ),
              }
            : {}),
          errorMessage: storeErr().cloudSaveFailed,
        }));
      }
    },

    toggleLinkPinned: async (linkId) => {
      const target = get().links.find((item) => item.id === linkId);
      if (!target) return;
      await get().updateLink(linkId, { pinned: !target.pinned });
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

      // Per-folder uniqueness: moving a link into a folder that already contains the same URL highlights the twin.
      if ((movingLink.folder_id ?? null) !== resolvedTargetFolderId) {
        const sameFolderTwin = findDuplicateLinkInFolder(
          movingLink.url,
          resolvedTargetFolderId,
          previousLinks,
          currentFolders,
          linkId
        );
        if (sameFolderTwin) {
          set((curr) => ({
            highlightedLinkId: sameFolderTwin.id,
            highlightNonce: curr.highlightNonce + 1,
            activeFolderId: sameFolderTwin.folder_id ?? curr.activeFolderId,
          }));
          return;
        }
      }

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

      const wasAlreadyManual = sessionState.manuallyMovedLinkIds.has(linkId);
      sessionState.manuallyMovedLinkIds.add(linkId);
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
              pendingLocalCreateIds: sessionState.pendingLocalCreateIds,
              everSeenCloudIds: sessionState.everSeenCloudIds,
            }),
            defaultSavedGroupName()
          );
          // Deleted on another device (or only in the cached snapshot): drop it, never re-create.
          if (!stillInCloud && isActiveWorkspace(authUser.uid, sessionToken)) {
            sessionState.manuallyMovedLinkIds.delete(linkId);
            sessionState.pendingReorderOverrides.delete(linkId);
            set({ links: get().links.filter((item) => item.id !== linkId) });
            return;
          }
        } catch (cloudError) {
          console.warn('Cloud reorder sync failed:', cloudError);
          // Bug #5 fix: release pinned overrides and roll back local order/folder on failure.
          for (const item of changedLinks) {
            sessionState.pendingReorderOverrides.delete(item.id);
          }
          if (!wasAlreadyManual) {
            sessionState.manuallyMovedLinkIds.delete(linkId);
          }
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            const changedIdSet = new Set(changedLinks.map((c) => c.id));
            set({
              links: get().links.map((item) => {
                if (!changedIdSet.has(item.id)) return item;
                const prev = prevById.get(item.id);
                return prev
                  ? {
                      ...item,
                      folder_id: prev.folder_id,
                      order_index: prev.order_index,
                      updated_at: prev.updated_at,
                    }
                  : item;
              }),
              errorMessage: storeErr().reorderFailed,
            });
          }
          return;
        }
      }

      if (
        (movingLink.folder_id ?? null) !== resolvedTargetFolderId &&
        changedLinks.length > 0
      ) {
        const beforeEntries = changedLinks
          .map((item) => {
            const prev = prevById.get(item.id);
            return prev
              ? {
                  id: item.id,
                  patch: {
                    folder_id: prev.folder_id,
                    order_index: prev.order_index,
                  },
                }
              : null;
          })
          .filter(
            (
              entry
            ): entry is {
              id: string;
              patch: { folder_id: string | null; order_index: number };
            } => entry !== null
          );
        const afterEntries = changedLinks.map((item) => ({
          id: item.id,
          patch: {
            folder_id: item.folder_id,
            order_index: item.order_index,
          },
        }));
        const destName = resolvedTargetFolderId
          ? get().folders.find((f) => f.id === resolvedTargetFolderId)?.name ||
            defaultSavedGroupName()
          : useLanguageStore.getState().t.board.ungroupedGroupTitle;
        useUndoStore.getState().pushCommand({
          label: useLanguageStore.getState().t.bulk.movedNotice(1, destName),
          undo: () => get().applyLinkPatchesBatch(beforeEntries),
          redo: () => get().applyLinkPatchesBatch(afterEntries),
        });
      }
    },

    deleteLink: async (id) => {
      sessionState.explicitlyDeletedLinkIds.add(id);
      sessionState.pendingLocalCreateIds.delete(id);
      sessionState.manuallyMovedLinkIds.delete(id);
      sessionState.pendingReorderOverrides.delete(id);
      const previousLinks = get().links;
      const deletedLink = previousLinks.find((item) => item.id === id) ?? null;
      const deletedWasArchived = deletedLink?.status === LinkStatus.ARCHIVED;

      if (deletedLink) {
        pruneVideoMetaCache([deletedLink]);
      }

      set((curr) => ({
        links: previousLinks.filter((item) => item.id !== id),
        ...(deletedWasArchived &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? { archivedCloudCount: Math.max(0, curr.archivedCloudCount - 1) }
          : {}),
      }));

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.deleteLinkInFirestore(authUser.uid, id);
        }
        if (deletedLink) {
          let activeLink = deletedLink;
          const label = useLanguageStore
            .getState()
            .t.board.linkDeletedNotice(
              deletedLink.title || deletedLink.domain || deletedLink.url
            );
          useUndoStore.getState().pushCommand({
            label,
            undo: async () => {
              const restored = await get().restoreDeletedLink(activeLink);
              if (!restored) return false;
              activeLink = restored;
              return true;
            },
            redo: async () => {
              const current = get().links.find(
                (item) => item.id === activeLink.id
              );
              if (!current) return false;
              await get().deleteLink(activeLink.id);
              if (get().links.some((item) => item.id === activeLink.id)) {
                return false;
              }
              activeLink = current;
              return true;
            },
          });
        }
      } catch (error) {
        console.warn('Cloud link delete failed:', error);
        sessionState.explicitlyDeletedLinkIds.delete(id);
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        if (deletedLink) {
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
        const currentFolders = get().folders;
        const alreadyPresent =
          !deletedLink ||
          currentLinks.some((item) => item.id === deletedLink.id);
        const origFolderExists = Boolean(
          deletedLink?.folder_id &&
            currentFolders.some((f) => f.id === deletedLink.folder_id)
        );
        const restoredLinks =
          deletedLink && !alreadyPresent
            ? placeRestoredLinkInLane(
                currentLinks,
                deletedLink,
                deletedLink.order_index,
                origFolderExists
              )
            : currentLinks;
        set((curr) => ({
          links: restoredLinks,
          ...(deletedWasArchived &&
          !curr.archivedLoaded &&
          curr.archivedCloudCount !== null
            ? { archivedCloudCount: curr.archivedCloudCount + 1 }
            : {}),
          errorMessage: storeErr().deleteFailed,
        }));
      }
    },

    restoreDeletedLink: async (deletedLink) => {
      const state = get();
      const authUser = state.authUser;
      const sessionToken = authSessionToken;

      const originalFolderExists = Boolean(
        deletedLink.folder_id &&
          state.folders.some((f) => f.id === deletedLink.folder_id)
      );
      let nextFolders = state.folders;
      let createdDefaultFolder = false;
      let targetFolderId: string | null = originalFolderExists
        ? deletedLink.folder_id
        : state.folders[0]?.id ?? null;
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
            order_index: ORDER_INDEX_STEP,
            color: 'blue',
            collapsed: false,
          };
          nextFolders = [defaultFolder];
          targetFolderId = defaultId;
          fallbackFolderName = defaultName;
          createdDefaultFolder = true;
        }
      }

      // Per-folder duplicate guard: if this target folder already contains the URL, highlight it.
      const existingDuplicate = findDuplicateLinkInFolder(
        deletedLink.url,
        targetFolderId,
        state.links
      );
      if (existingDuplicate) {
        set((curr) => ({
          workspaceNotice: null,
          highlightedLinkId: existingDuplicate.id,
          highlightNonce: curr.highlightNonce + 1,
          activeFolderId: existingDuplicate.folder_id ?? curr.activeFolderId,
        }));
        return null;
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

      const reordered = placeRestoredLinkInLane(
        state.links,
        restoredLink,
        deletedLink.order_index,
        originalFolderExists
      );
      const placedLink =
        reordered.find((item) => item.id === restoredId) ?? restoredLink;
      const siblingUpdates = changedOrderLinks(state.links, reordered).filter(
        (item) => item.id !== restoredId
      );

      const prevSiblingOrders = new Map<string, number>();
      if (siblingUpdates.length > 0) {
        const prevOrderById = new Map(
          state.links.map((item) => [item.id, item.order_index])
        );
        for (const sibling of siblingUpdates) {
          const prevOrder = prevOrderById.get(sibling.id);
          if (prevOrder !== undefined) {
            prevSiblingOrders.set(sibling.id, prevOrder);
          }
        }
      }

      if (placedLink.video_duration || placedLink.channel_name) {
        writeVideoMetaCache(placedLink.id, placedLink.url, {
          video_duration: placedLink.video_duration ?? undefined,
          reading_minutes: placedLink.reading_minutes,
          channel_name: placedLink.channel_name ?? undefined,
        });
      }

      if (authUser) {
        sessionState.pendingLocalCreateIds.add(restoredId);
        if (siblingUpdates.length > 0) {
          holdReorderOverrides(siblingUpdates, null);
        }
      }

      const nextNotice: WorkspaceNotice | null =
        !originalFolderExists && fallbackFolderName
          ? {
              id: `restored-${Date.now()}-${createRandomSuffix()}`,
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
        ...(placedLink.status === LinkStatus.ARCHIVED &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? { archivedCloudCount: curr.archivedCloudCount + 1 }
          : {}),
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
          if (!isActiveWorkspace(authUser.uid, sessionToken)) {
            sessionState.pendingLocalCreateIds.delete(restoredId);
            for (const sibling of siblingUpdates) {
              sessionState.pendingReorderOverrides.delete(sibling.id);
            }
            return null;
          }
          await fb.createLinkInFirestore(
            authUser.uid,
            placedLink,
            targetFolderId,
            targetFolder,
            defaultSavedGroupName(),
            { preserveCreatedAt: true }
          );
        } catch (error) {
          console.warn('Cloud link restore failed:', error);
          sessionState.pendingLocalCreateIds.delete(restoredId);
          for (const sibling of siblingUpdates) {
            sessionState.pendingReorderOverrides.delete(sibling.id);
          }
          pruneVideoMetaCache([placedLink]);
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return null;
          set((curr) => {
            const remainingLinks = curr.links
              .filter((item) => item.id !== restoredId)
              .map((item) => {
                const prevOrder = prevSiblingOrders.get(item.id);
                return prevOrder !== undefined
                  ? { ...item, order_index: prevOrder }
                  : item;
              });
            const remainingFolders =
              createdDefaultFolder &&
              !remainingLinks.some((l) => l.folder_id === targetFolderId)
                ? curr.folders.filter((f) => f.id !== targetFolderId)
                : curr.folders;
            return {
              folders: remainingFolders,
              links: remainingLinks,
              ...(placedLink.status === LinkStatus.ARCHIVED &&
              !curr.archivedLoaded &&
              curr.archivedCloudCount !== null
                ? {
                    archivedCloudCount: Math.max(
                      0,
                      curr.archivedCloudCount - 1
                    ),
                  }
                : {}),
              workspaceNotice:
                nextNotice && curr.workspaceNotice?.id === nextNotice.id
                  ? null
                  : curr.workspaceNotice,
              errorMessage: storeErr().restoreFailed,
            };
          });
          return null;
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
                pendingLocalCreateIds: sessionState.pendingLocalCreateIds,
                everSeenCloudIds: sessionState.everSeenCloudIds,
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

      return placedLink;
    },

    bulkMoveLinks: async (linkIds, targetFolderId) => {
      if (
        !targetFolderId ||
        targetFolderId === '__ungrouped__' ||
        !Array.isArray(linkIds) ||
        linkIds.length === 0
      ) {
        return 0;
      }

      const currentFolders = get().folders;
      if (!currentFolders.some((f) => f.id === targetFolderId)) {
        return 0;
      }

      const previousLinks = get().links;
      const requestedIds = new Set(linkIds);
      const movableLinks = previousLinks.filter(
        (item) =>
          requestedIds.has(item.id) && item.folder_id !== targetFolderId
      );
      if (movableLinks.length === 0) {
        return 0;
      }

      const movedIdSet = new Set(movableLinks.map((item) => item.id));
      const existingTargetLane = sortGroupLinks(
        previousLinks.filter((item) => item.folder_id === targetFolderId)
      );
      let cursorOrder =
        existingTargetLane.length > 0
          ? existingTargetLane[existingTargetLane.length - 1].order_index
          : null;

      // Preserve relative order of moved links when appending to the target folder.
      const orderedMoved = movableLinks
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) =>
          a.item.order_index !== b.item.order_index
            ? a.item.order_index - b.item.order_index
            : a.idx - b.idx
        );

      const targetOrderById = new Map<string, number>();
      let needsRebalance = false;
      for (const { item } of orderedMoved) {
        const sparse = computeSparseOrderIndex(cursorOrder, null);
        if (sparse.needsRebalance) {
          needsRebalance = true;
        }
        cursorOrder = sparse.orderIndex;
        targetOrderById.set(item.id, sparse.orderIndex);
      }

      const nowIso = new Date().toISOString();
      let nextLinks = previousLinks.map((item) => {
        const nextOrder = targetOrderById.get(item.id);
        if (nextOrder === undefined) return item;
        return {
          ...item,
          folder_id: targetFolderId,
          order_index: nextOrder,
          updated_at: nowIso,
        };
      });

      if (needsRebalance) {
        const combinedTargetLane = sortGroupLinks(
          nextLinks.filter((item) => item.folder_id === targetFolderId)
        );
        const rebalanced = rebalanceSparseOrders(combinedTargetLane);
        const rebalancedById = new Map(
          rebalanced.map((entry) => [entry.id, entry.order_index])
        );
        nextLinks = nextLinks.map((item) => {
          const updatedOrder = rebalancedById.get(item.id);
          if (updatedOrder === undefined || updatedOrder === item.order_index) {
            return item;
          }
          return { ...item, order_index: updatedOrder };
        });
      }

      const changedLinks = changedOrderLinks(previousLinks, nextLinks);
      const prevLinkMap = new Map(previousLinks.map((p) => [p.id, p]));
      const prevById = new Map(
        changedLinks.map((item) => [item.id, prevLinkMap.get(item.id)!])
      );

      const newlyManualIds = new Set<string>();
      for (const id of movedIdSet) {
        if (!sessionState.manuallyMovedLinkIds.has(id)) {
          newlyManualIds.add(id);
          sessionState.manuallyMovedLinkIds.add(id);
        }
      }
      holdReorderOverrides(changedLinks, movedIdSet);

      set({
        links: nextLinks,
        errorMessage: null,
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser && changedLinks.length > 0) {
        try {
          const cloud = await loadLinkStoreCloud();
          const synced = await cloud.runBulkMoveInCloud({
            uid: authUser.uid,
            sessionToken,
            changedLinks,
            newlyManualIds,
            prevById,
            ctx: cloudCtx,
          });
          if (!synced) return 0;
        } catch (error) {
          console.warn('Cloud bulk move module load failed:', error);
          for (const item of changedLinks) {
            sessionState.pendingReorderOverrides.delete(item.id);
          }
          for (const id of newlyManualIds) {
            sessionState.manuallyMovedLinkIds.delete(id);
          }
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            set({
              links: get().links.map((item) => {
                const prev = prevById.get(item.id);
                return prev
                  ? {
                      ...item,
                      folder_id: prev.folder_id,
                      order_index: prev.order_index,
                      updated_at: prev.updated_at,
                    }
                  : item;
              }),
              errorMessage: storeErr().reorderFailed,
            });
          }
          return 0;
        }
      }

      if (changedLinks.length > 0) {
        const beforeEntries = changedLinks
          .map((item) => {
            const prev = prevById.get(item.id);
            return prev
              ? {
                  id: item.id,
                  patch: {
                    folder_id: prev.folder_id,
                    order_index: prev.order_index,
                  },
                }
              : null;
          })
          .filter(
            (
              entry
            ): entry is {
              id: string;
              patch: { folder_id: string | null; order_index: number };
            } => entry !== null
          );
        const afterEntries = changedLinks.map((item) => ({
          id: item.id,
          patch: {
            folder_id: item.folder_id,
            order_index: item.order_index,
          },
        }));
        const destName =
          currentFolders.find((f) => f.id === targetFolderId)?.name ||
          defaultSavedGroupName();
        useUndoStore.getState().pushCommand({
          label: useLanguageStore
            .getState()
            .t.bulk.movedNotice(movableLinks.length, destName),
          undo: () => get().applyLinkPatchesBatch(beforeEntries),
          redo: () => get().applyLinkPatchesBatch(afterEntries),
        });
      }

      return movableLinks.length;
    },

    bulkDeleteLinks: async (linkIds, options) => {
      if (!Array.isArray(linkIds) || linkIds.length === 0) {
        return [];
      }

      const previousLinks = get().links;
      const deleteIdSet = new Set(linkIds);
      const deletedLinks = previousLinks.filter((item) =>
        deleteIdSet.has(item.id)
      );
      if (deletedLinks.length === 0) {
        return [];
      }

      // Sparse ordering stays strictly monotonic after deletions without rewriting surviving siblings.
      const nextLinks = previousLinks.filter(
        (item) => !deleteIdSet.has(item.id)
      );
      const deletedArchivedCount = deletedLinks.reduce(
        (count, item) => count + (item.status === LinkStatus.ARCHIVED ? 1 : 0),
        0
      );

      for (const item of deletedLinks) {
        sessionState.explicitlyDeletedLinkIds.add(item.id);
        sessionState.pendingLocalCreateIds.delete(item.id);
        sessionState.manuallyMovedLinkIds.delete(item.id);
        sessionState.pendingReorderOverrides.delete(item.id);
      }
      pruneVideoMetaCache(deletedLinks);

      const authUser = get().authUser;
      const sessionToken = authSessionToken;

      set((curr) => ({
        links: nextLinks,
        ...(deletedArchivedCount > 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount: Math.max(
                0,
                curr.archivedCloudCount - deletedArchivedCount
              ),
            }
          : {}),
        highlightedLinkId:
          curr.highlightedLinkId && deleteIdSet.has(curr.highlightedLinkId)
            ? null
            : curr.highlightedLinkId,
        errorMessage: null,
      }));

      if (authUser) {
        try {
          const cloud = await loadLinkStoreCloud();
          const synced = await cloud.runBulkDeleteInCloud({
            uid: authUser.uid,
            sessionToken,
            deletedLinks,
            renumberedSiblings: [],
            prevOrderById: new Map(),
            ctx: cloudCtx,
          });
          if (!synced) {
            return [];
          }
        } catch (error) {
          console.warn('Cloud bulk delete module load failed:', error);
          for (const item of deletedLinks) {
            sessionState.explicitlyDeletedLinkIds.delete(item.id);
          }
          writeVideoMetaCacheBatch(deletedLinks);
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            set((curr) => {
              const existingIds = new Set(curr.links.map((l) => l.id));
              return {
                links: [
                  ...curr.links,
                  ...deletedLinks.filter((item) => !existingIds.has(item.id)),
                ],
                ...(deletedArchivedCount > 0 &&
                !curr.archivedLoaded &&
                curr.archivedCloudCount !== null
                  ? {
                      archivedCloudCount:
                        curr.archivedCloudCount + deletedArchivedCount,
                    }
                  : {}),
                errorMessage: storeErr().deleteFailed,
              };
            });
          }
          return [];
        }
      }

      if (options?.recordUndo !== false) {
        let activeLinks = deletedLinks.slice();
        useUndoStore.getState().pushCommand({
          label: useLanguageStore
            .getState()
            .t.bulk.deletedNotice(activeLinks.length),
          undo: async () => {
            const restored = await get().restoreDeletedLinks(activeLinks);
            if (restored.length === 0) return false;
            activeLinks = restored;
            return true;
          },
          redo: async () => {
            const deleted = await get().bulkDeleteLinks(
              activeLinks.map((l) => l.id)
            );
            if (deleted.length === 0) return false;
            activeLinks = deleted;
            return true;
          },
        });
      }

      return deletedLinks;
    },

    bulkUpdateLinksStatus: async (linkIds, status) => {
      if (
        !Array.isArray(linkIds) ||
        linkIds.length === 0 ||
        !isLinkStatus(status)
      ) {
        return;
      }

      const previousLinks = get().links;
      const targetIds = new Set(linkIds);
      const targets = previousLinks.filter(
        (item) => targetIds.has(item.id) && item.status !== status
      );
      if (targets.length === 0) return;

      const prevById = new Map(
        targets.map((item) => [
          item.id,
          { status: item.status, updated_at: item.updated_at },
        ])
      );
      let archivedCountDelta = 0;
      for (const item of targets) {
        if (
          status === LinkStatus.ARCHIVED &&
          item.status !== LinkStatus.ARCHIVED
        ) {
          archivedCountDelta += 1;
        } else if (
          status !== LinkStatus.ARCHIVED &&
          item.status === LinkStatus.ARCHIVED
        ) {
          archivedCountDelta -= 1;
        }
      }
      const nowIso = new Date().toISOString();

      set((curr) => ({
        links: previousLinks.map((item) =>
          prevById.has(item.id)
            ? { ...item, status, updated_at: nowIso }
            : item
        ),
        ...(archivedCountDelta !== 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount: Math.max(
                0,
                curr.archivedCloudCount + archivedCountDelta
              ),
            }
          : {}),
        errorMessage: null,
      }));

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.batchUpdateLinksInFirestore(
            authUser.uid,
            targets.map((item) => ({
              id: item.id,
              patch: { status },
            }))
          );
        } catch (error) {
          console.warn('Cloud bulk status update failed:', error);
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          set((curr) => ({
            links: curr.links.map((item) => {
              const prev = prevById.get(item.id);
              return prev
                ? { ...item, status: prev.status, updated_at: prev.updated_at }
                : item;
            }),
            ...(archivedCountDelta !== 0 &&
            !curr.archivedLoaded &&
            curr.archivedCloudCount !== null
              ? {
                  archivedCloudCount: Math.max(
                    0,
                    curr.archivedCloudCount - archivedCountDelta
                  ),
                }
              : {}),
            errorMessage: storeErr().cloudSaveFailed,
          }));
          return;
        }
      }

      const t = useLanguageStore.getState().t;
      const statusLabel =
        status === LinkStatus.ARCHIVED
          ? t.filters.archived
          : status === LinkStatus.READING
          ? t.filters.reading
          : t.filters.unread;
      const beforeEntries = targets.map((item) => ({
        id: item.id,
        patch: { status: item.status },
      }));
      const afterEntries = targets.map((item) => ({
        id: item.id,
        patch: { status },
      }));
      useUndoStore.getState().pushCommand({
        label: t.bulk.statusUpdatedNotice(targets.length, statusLabel),
        undo: () => get().applyLinkPatchesBatch(beforeEntries),
        redo: () => get().applyLinkPatchesBatch(afterEntries),
      });
    },

    bulkAddTagToLinks: async (linkIds, tag) => {
      if (!Array.isArray(linkIds) || linkIds.length === 0) return;
      const [cleanTag] = sanitizeLinkTags([tag]);
      if (!cleanTag) return;

      const previousLinks = get().links;
      const targetIds = new Set(linkIds);
      const nextTagsById = new Map<string, string[]>();
      const prevById = new Map<
        string,
        { tags: string[]; updated_at: string }
      >();

      for (const item of previousLinks) {
        if (!targetIds.has(item.id)) continue;
        const currentTags = Array.isArray(item.tags) ? item.tags : [];
        if (currentTags.includes(cleanTag) || currentTags.length >= MAX_LINK_TAGS) {
          continue;
        }
        const mergedTags = sanitizeLinkTags([...currentTags, cleanTag]);
        if (
          mergedTags.length === currentTags.length &&
          mergedTags.every((t, idx) => t === currentTags[idx])
        ) {
          continue;
        }
        nextTagsById.set(item.id, mergedTags);
        prevById.set(item.id, {
          tags: currentTags,
          updated_at: item.updated_at,
        });
      }

      if (nextTagsById.size === 0) return;

      const nowIso = new Date().toISOString();
      set({
        links: previousLinks.map((item) => {
          const nextTags = nextTagsById.get(item.id);
          return nextTags
            ? { ...item, tags: nextTags, updated_at: nowIso }
            : item;
        }),
        errorMessage: null,
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.batchUpdateLinksInFirestore(
            authUser.uid,
            Array.from(nextTagsById.entries()).map(([id, tags]) => ({
              id,
              patch: { tags },
            }))
          );
        } catch (error) {
          console.warn('Cloud bulk add tag failed:', error);
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          set({
            links: get().links.map((item) => {
              const prev = prevById.get(item.id);
              return prev
                ? { ...item, tags: prev.tags, updated_at: prev.updated_at }
                : item;
            }),
            errorMessage: storeErr().cloudSaveFailed,
          });
        }
      }
    },

    bulkRemoveTagFromLinks: async (linkIds, tag) => {
      if (!Array.isArray(linkIds) || linkIds.length === 0) return;
      const [cleanTag] = sanitizeLinkTags([tag]);
      if (!cleanTag) return;

      const previousLinks = get().links;
      const targetIds = new Set(linkIds);
      const nextTagsById = new Map<string, string[]>();
      const prevById = new Map<
        string,
        { tags: string[]; updated_at: string }
      >();

      for (const item of previousLinks) {
        if (!targetIds.has(item.id)) continue;
        const currentTags = Array.isArray(item.tags) ? item.tags : [];
        if (!currentTags.includes(cleanTag)) continue;
        const nextTags = currentTags.filter((t) => t !== cleanTag);
        nextTagsById.set(item.id, nextTags);
        prevById.set(item.id, {
          tags: currentTags,
          updated_at: item.updated_at,
        });
      }

      if (nextTagsById.size === 0) return;

      const nowIso = new Date().toISOString();
      set({
        links: previousLinks.map((item) => {
          const nextTags = nextTagsById.get(item.id);
          return nextTags
            ? { ...item, tags: nextTags, updated_at: nowIso }
            : item;
        }),
        errorMessage: null,
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.batchUpdateLinksInFirestore(
            authUser.uid,
            Array.from(nextTagsById.entries()).map(([id, tags]) => ({
              id,
              patch: { tags },
            }))
          );
        } catch (error) {
          console.warn('Cloud bulk remove tag failed:', error);
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          set({
            links: get().links.map((item) => {
              const prev = prevById.get(item.id);
              return prev
                ? { ...item, tags: prev.tags, updated_at: prev.updated_at }
                : item;
            }),
            errorMessage: storeErr().cloudSaveFailed,
          });
        }
      }
    },

    restoreDeletedLinks: async (linksToRestore) => {
      if (!Array.isArray(linksToRestore) || linksToRestore.length === 0) {
        return [];
      }

      const state = get();
      const authUser = state.authUser;
      const sessionToken = authSessionToken;

      const existingFolderIds = new Set(state.folders.map((f) => f.id));
      let nextFolders = state.folders;
      const createdFolders: Folder[] = [];
      let fallbackFolderId: string | null = state.folders[0]?.id ?? null;

      const ensureFallbackFolder = (): string => {
        if (fallbackFolderId) return fallbackFolderId;
        const defaultId = defaultSeedFolderId(authUser?.uid ?? 'usr-local');
        const defaultFolder: Folder = {
          id: defaultId,
          user_id: authUser?.uid || 'usr-local',
          name: defaultSavedGroupName(),
          parent_id: null,
          order_index: ORDER_INDEX_STEP,
          color: 'blue',
          collapsed: false,
        };
        nextFolders = [...nextFolders, defaultFolder];
        createdFolders.push(defaultFolder);
        existingFolderIds.add(defaultId);
        fallbackFolderId = defaultId;
        return defaultId;
      };

      const existingLaneUrlKeys = new Set<string>();
      for (const existing of state.links) {
        const key = normalizeLinkUrlKey(existing.url) || existing.url.trim();
        if (key) {
          existingLaneUrlKeys.add(
            `${existing.folder_id ?? '__ungrouped__'}::${key}`
          );
        }
      }

      const sortedInput = linksToRestore
        .filter((item): item is LinkItem => Boolean(item?.url))
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) =>
          a.item.order_index !== b.item.order_index
            ? a.item.order_index - b.item.order_index
            : a.idx - b.idx
        );

      const nowIso = new Date().toISOString();
      const restoredIdSet = new Set<string>();
      const seenLaneUrlKeys = new Set<string>();
      const restoredByLane = new Map<
        string,
        Array<{
          item: LinkItem;
          preferredOrder: number;
          inOriginalFolder: boolean;
        }>
      >();

      for (let i = 0; i < sortedInput.length; i++) {
        const candidate = sortedInput[i].item;
        const urlKey = normalizeLinkUrlKey(candidate.url) || candidate.url.trim();
        if (!urlKey) continue;
        const inOriginalFolder = Boolean(
          candidate.folder_id && existingFolderIds.has(candidate.folder_id)
        );
        const targetFolderId = inOriginalFolder
          ? candidate.folder_id!
          : ensureFallbackFolder();
        const laneKey = `${targetFolderId}::${urlKey}`;
        if (
          existingLaneUrlKeys.has(laneKey) ||
          seenLaneUrlKeys.has(laneKey)
        ) {
          continue;
        }
        seenLaneUrlKeys.add(laneKey);

        const restoredId = makeUniqueId('lnk', i);
        restoredIdSet.add(restoredId);
        const restoredItem: LinkItem = {
          ...candidate,
          id: restoredId,
          user_id: authUser?.uid || candidate.user_id || 'usr-local',
          folder_id: targetFolderId,
          updated_at: nowIso,
        };
        const bucket = restoredByLane.get(targetFolderId) ?? [];
        bucket.push({
          item: restoredItem,
          preferredOrder: candidate.order_index,
          inOriginalFolder,
        });
        restoredByLane.set(targetFolderId, bucket);
      }

      if (restoredIdSet.size === 0) {
        return [];
      }

      // Group existing links only for touched lanes so each lane is sorted & rebalanced at most once.
      const existingByTouchedLane = new Map<string, LinkItem[]>();
      for (const existing of state.links) {
        const laneId = existing.folder_id ?? '__ungrouped__';
        if (!restoredByLane.has(laneId)) continue;
        const list = existingByTouchedLane.get(laneId);
        if (list) list.push(existing);
        else existingByTouchedLane.set(laneId, [existing]);
      }

      const updatedExistingOrderById = new Map<string, number>();
      const prevSiblingOrders = new Map<string, number>();
      const placedRestoredLinks: LinkItem[] = [];

      for (const [laneId, entries] of restoredByLane.entries()) {
        const existingLane = sortGroupLinks(
          existingByTouchedLane.get(laneId) ?? []
        );
        const inPlaceEntries = entries.filter(
          (e) => e.inOriginalFolder && Number.isFinite(e.preferredOrder)
        );
        const appendEntries = entries.filter(
          (e) => !e.inOriginalFolder || !Number.isFinite(e.preferredOrder)
        );

        const mergedLane: LinkItem[] = [];
        let existingIdx = 0;
        let laneNeedsRebalance = false;

        for (const entry of inPlaceEntries) {
          while (
            existingIdx < existingLane.length &&
            existingLane[existingIdx].order_index <= entry.preferredOrder
          ) {
            mergedLane.push(existingLane[existingIdx]);
            existingIdx += 1;
          }
          const prevOrder =
            mergedLane.length > 0
              ? mergedLane[mergedLane.length - 1].order_index
              : null;
          const nextOrder =
            existingIdx < existingLane.length
              ? existingLane[existingIdx].order_index
              : null;
          const canReusePreferred =
            entry.preferredOrder >= 0 &&
            entry.preferredOrder <= MAX_ORDER_INDEX &&
            (prevOrder === null || entry.preferredOrder > prevOrder) &&
            (nextOrder === null || entry.preferredOrder < nextOrder);

          let assignedOrder: number;
          if (canReusePreferred) {
            assignedOrder = entry.preferredOrder;
          } else {
            const sparse = computeSparseOrderIndex(prevOrder, nextOrder);
            assignedOrder = sparse.orderIndex;
            if (sparse.needsRebalance) {
              laneNeedsRebalance = true;
            }
          }
          mergedLane.push({ ...entry.item, order_index: assignedOrder });
        }

        while (existingIdx < existingLane.length) {
          mergedLane.push(existingLane[existingIdx]);
          existingIdx += 1;
        }

        for (const entry of appendEntries) {
          const prevOrder =
            mergedLane.length > 0
              ? mergedLane[mergedLane.length - 1].order_index
              : null;
          const sparse = computeSparseOrderIndex(prevOrder, null);
          if (sparse.needsRebalance) {
            laneNeedsRebalance = true;
          }
          mergedLane.push({ ...entry.item, order_index: sparse.orderIndex });
        }

        let finalLane = mergedLane;
        if (laneNeedsRebalance) {
          const rebalanced = rebalanceSparseOrders(mergedLane);
          const rebalancedOrderById = new Map(
            rebalanced.map((r) => [r.id, r.order_index])
          );
          finalLane = mergedLane.map((item) => {
            const nextOrder = rebalancedOrderById.get(item.id);
            if (nextOrder === undefined || nextOrder === item.order_index) {
              return item;
            }
            return { ...item, order_index: nextOrder };
          });
        }

        for (const item of finalLane) {
          if (restoredIdSet.has(item.id)) {
            placedRestoredLinks.push(item);
          } else {
            updatedExistingOrderById.set(item.id, item.order_index);
          }
        }
      }

      const siblingUpdates: LinkItem[] = [];
      const workingLinks = [
        ...state.links.map((item) => {
          const nextOrder = updatedExistingOrderById.get(item.id);
          if (nextOrder === undefined || nextOrder === item.order_index) {
            return item;
          }
          prevSiblingOrders.set(item.id, item.order_index);
          const updated = { ...item, order_index: nextOrder };
          siblingUpdates.push(updated);
          return updated;
        }),
        ...placedRestoredLinks,
      ];

      writeVideoMetaCacheBatch(placedRestoredLinks);

      const restoredArchivedCount = placedRestoredLinks.reduce(
        (count, item) => count + (item.status === LinkStatus.ARCHIVED ? 1 : 0),
        0
      );

      if (authUser) {
        for (const item of placedRestoredLinks) {
          sessionState.pendingLocalCreateIds.add(item.id);
        }
        if (siblingUpdates.length > 0) {
          holdReorderOverrides(siblingUpdates, null);
        }
      }

      set((curr) => ({
        folders: nextFolders,
        links: workingLinks,
        ...(restoredArchivedCount > 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount:
                curr.archivedCloudCount + restoredArchivedCount,
            }
          : {}),
        errorMessage: null,
      }));

      if (authUser) {
        try {
          const cloud = await loadLinkStoreCloud();
          return await cloud.runRestoreDeletedLinksInCloud({
            uid: authUser.uid,
            sessionToken,
            createdFolders,
            restoredLinks: placedRestoredLinks,
            siblingUpdates,
            prevSiblingOrders,
            ctx: cloudCtx,
          });
        } catch (error) {
          console.warn('Cloud bulk restore module load failed:', error);
          for (const item of placedRestoredLinks) {
            sessionState.pendingLocalCreateIds.delete(item.id);
          }
          for (const sibling of siblingUpdates) {
            sessionState.pendingReorderOverrides.delete(sibling.id);
          }
          pruneVideoMetaCache(placedRestoredLinks);
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            const createdFolderIds = new Set(createdFolders.map((f) => f.id));
            set((curr) => {
              const remainingLinks = curr.links
                .filter((l) => !restoredIdSet.has(l.id))
                .map((item) => {
                  const prevOrder = prevSiblingOrders.get(item.id);
                  return prevOrder !== undefined
                    ? { ...item, order_index: prevOrder }
                    : item;
                });
              const remainingFolders =
                createdFolderIds.size > 0
                  ? curr.folders.filter(
                      (f) =>
                        !createdFolderIds.has(f.id) ||
                        remainingLinks.some((l) => l.folder_id === f.id)
                    )
                  : curr.folders;
              return {
                folders: remainingFolders,
                links: remainingLinks,
                ...(restoredArchivedCount > 0 &&
                !curr.archivedLoaded &&
                curr.archivedCloudCount !== null
                  ? {
                      archivedCloudCount: Math.max(
                        0,
                        curr.archivedCloudCount - restoredArchivedCount
                      ),
                    }
                  : {}),
                errorMessage: storeErr().restoreFailed,
              };
            });
          }
          return [];
        }
      }

      return placedRestoredLinks;
    },

    refreshLinkMetadata: async (linkId, options) => {
      const targetLink = get().links.find((item) => item.id === linkId);
      if (!targetLink) return null;

      const sessionUid = get().authUser?.uid;
      const sessionToken = authSessionToken;
      const controller = new AbortController();
      activeScrapeControllers.add(controller);

      try {
        const metadata = await fetchScrapedMetadata(
          targetLink.url,
          controller.signal,
          {
            translateCjk: get().autoTranslateCjk,
            bypassCache: options?.bypassCache ?? true,
          }
        );
        if (
          !metadata ||
          controller.signal.aborted ||
          !isActiveWorkspace(sessionUid, sessionToken)
        ) {
          return null;
        }

        const currentLink = get().links.find((item) => item.id === linkId);
        if (!currentLink) return null;

        const nextTitle =
          sanitizeLinkTitle(
            metadata.title || '',
            currentLink.title,
            MAX_LINK_TITLE_LENGTH
          ) || currentLink.title;
        const nextDescription =
          typeof metadata.description === 'string' &&
          metadata.description.trim()
            ? sanitizeLinkDescription(
                metadata.description,
                MAX_LINK_DESCRIPTION_LENGTH
              )
            : currentLink.description;
        const nextFavicon =
          sanitizeFaviconUrl(metadata.favicon, '') || currentLink.favicon;
        const nextImageUrl = metadata.image_url
          ? sanitizeImageUrl(metadata.image_url) ?? currentLink.image_url
          : metadata.scrape_status === 'ok'
          ? null
          : currentLink.image_url;

        await get().updateLink(linkId, {
          title: nextTitle,
          original_title: sanitizeOriginalTitle(
            metadata.original_title ?? currentLink.original_title
          ),
          description: nextDescription,
          favicon: nextFavicon,
          image_url: nextImageUrl,
          reading_minutes: clampReadingMinutes(metadata.reading_minutes),
          video_duration: sanitizeVideoDuration(
            metadata.video_duration ?? currentLink.video_duration
          ),
          channel_name: sanitizeChannelName(
            metadata.channel_name ?? currentLink.channel_name
          ),
          scrape_status: metadata.scrape_status,
          http_status: clampHttpStatus(metadata.http_status),
        });

        return metadata;
      } catch (error) {
        if (!isAbortError(error)) {
          console.warn('Refresh link metadata failed:', error);
        }
        return null;
      } finally {
        activeScrapeControllers.delete(controller);
      }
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
      preserveRawUrl = false,
      allowCrossFolderDuplicates = true,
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
        if (!allowCrossFolderDuplicates) {
          for (const existing of currentLinks) {
            const key = normalizeLinkUrlKey(existing.url);
            if (key && !existingByUrlKey.has(key)) {
              existingByUrlKey.set(key, existing);
            }
          }
        }

        const seenBatchKeys = new Set<string>();
        const newLinks: LinkItem[] = [];
        let skippedDuplicateCount = 0;
        let firstExistingDuplicate: LinkItem | null = null;
        let validInputCount = 0;

        for (let i = 0; i < tabs.length; i++) {
          const tab = tabs[i];
          if (!tab.url || !tab.url.trim()) continue;
          const candidateUrl = preserveRawUrl
            ? tab.url
            : cleanTrackingUrl(tab.url).url;
          let parsedUrl: URL;
          try {
            parsedUrl = parseHttpUrl(candidateUrl);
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

          const sparseOrder = Math.min(
            MAX_ORDER_INDEX,
            (newLinks.length + 1) * ORDER_INDEX_STEP
          );
          newLinks.push(
            buildImmediateLinkItem(
              parsedUrl,
              folderWithOrder.id,
              authUser?.uid || 'usr-local',
              sparseOrder,
              {
                title: tab.title,
                original_title: tab.original_title,
                favicon: tab.favicon,
                description: tab.description,
                image_url: tab.image_url,
                video_duration: tab.video_duration,
                channel_name: tab.channel_name,
                tags: tab.tags,
                status: tab.status,
                pinned: tab.pinned,
                http_status: tab.http_status,
                idSeed: i,
              }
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
            newlyCreatedGroupId: null,
            activeFolderId: matchedFolder?.id ?? curr.activeFolderId,
            highlightedLinkId:
              firstExistingDuplicate?.id ?? curr.highlightedLinkId,
            highlightNonce: firstExistingDuplicate
              ? curr.highlightNonce + 1
              : curr.highlightNonce,
            workspaceNotice: {
              id: `import-${Date.now()}-${createRandomSuffix()}`,
              kind: 'bulk-import-summary',
              addedCount: 0,
              skippedCount: skippedDuplicateCount,
              folderName: matchedFolder?.name || defaultSavedGroupName(),
              folderId: matchedFolder?.id ?? null,
            },
          }));
          return matchedFolder;
        }

        const enrichedNewLinks = mergeCachedVideoDuration(
          newLinks,
          currentLinks
        );
        writeVideoMetaCacheBatch(enrichedNewLinks);

        if (authUser) {
          for (const item of enrichedNewLinks) {
            sessionState.pendingLocalCreateIds.add(item.id);
          }
        }

        const nextNotice: WorkspaceNotice | null =
          skippedDuplicateCount > 0
            ? {
                id: `import-${Date.now()}-${createRandomSuffix()}`,
                kind: 'bulk-import-summary',
                addedCount: enrichedNewLinks.length,
                skippedCount: skippedDuplicateCount,
                folderName: folderWithOrder.name,
                folderId: folderWithOrder.id,
              }
            : null;

        // Keep activeFolderId: null so all groups stay visible on the board,
        // and set newlyCreatedGroupId so the new column scrolls into view and auto-focuses inline rename.
        set({
          folders: [...currentFolders, folderWithOrder],
          links: [...currentLinks, ...enrichedNewLinks],
          activeFolderId: null,
          newlyCreatedGroupId: focusInlineRename ? folderWithOrder.id : null,
          workspaceNotice: nextNotice,
          errorMessage: null,
        });

        const createdLinkIds = new Set(enrichedNewLinks.map((l) => l.id));
        const rollbackOptimisticImport = (
          showError: boolean,
          dropFolder = true,
          linkIdsToDrop: ReadonlySet<string> = createdLinkIds
        ) => {
          for (const linkId of linkIdsToDrop) {
            sessionState.pendingLocalCreateIds.delete(linkId);
          }
          if (isActiveWorkspace(authUser?.uid, sessionToken)) {
            set((curr) => ({
              folders: dropFolder
                ? curr.folders.filter((f) => f.id !== folderWithOrder.id)
                : curr.folders,
              links: curr.links.filter((l) => !linkIdsToDrop.has(l.id)),
              newlyCreatedGroupId:
                dropFolder && curr.newlyCreatedGroupId === folderWithOrder.id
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
                sessionState.pendingLocalCreateIds.delete(linkId);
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
              enrichedNewLinks
            );
          } catch (cloudErr) {
            console.warn('Cloud bulk import failed:', cloudErr);
            const partial = extractPartialBatchIds(cloudErr);
            if (partial?.hasCommitted) {
              const failedFolderSet = new Set(partial.failedFolderIds);
              rollbackOptimisticImport(
                importToken === activeImportToken,
                failedFolderSet.has(folderWithOrder.id),
                new Set(partial.failedLinkIds)
              );
            } else {
              rollbackOptimisticImport(importToken === activeImportToken);
            }
            return null;
          }
        }

        return importToken === activeImportToken ? folderWithOrder : null;
      } catch (error) {
        if (importToken !== activeImportToken) {
          return null;
        }
        console.error('Create folder with links failed:', error);
        if (!isActiveWorkspace(sessionUid, sessionToken)) {
          return null;
        }
        set({
          errorMessage: storeErr().importGroupFailed,
        });
        return null;
      } finally {
        if (importToken === activeImportToken) {
          set({ isImportingGroup: false });
        }
      }
    },

    importWorkspaceBackup: async (backup) => {
      try {
        const cloud = await loadLinkStoreCloud();
        return await cloud.runBackupImport(backup, cloudCtx);
      } catch (error) {
        console.error('Failed to load cloud backup importer:', error);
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
        Pick<
          Folder,
          'name' | 'color' | 'collapsed' | 'pinned' | 'order_index' | 'parent_id'
        >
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

      if (sanitizedPatch.pinned !== undefined) {
        sanitizedPatch.pinned = Boolean(sanitizedPatch.pinned);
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
          await fb.updateFolderInFirestore(authUser.uid, id, sanitizedPatch);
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
        if (sanitizedPatch.pinned !== undefined)
          revertedFields.pinned = prevFolder.pinned;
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

    toggleFolderCollapsed: async (folderId) => {
      if (!folderId || folderId === '__ungrouped__') return;
      const folder = get().folders.find((f) => f.id === folderId);
      if (!folder) return;
      await get().updateFolder(folderId, { collapsed: !folder.collapsed });
    },

    toggleFolderPinned: async (folderId) => {
      if (!folderId || folderId === '__ungrouped__') return;
      const folder = get().folders.find((f) => f.id === folderId);
      if (!folder) return;
      await get().updateFolder(folderId, { pinned: !folder.pinned });
    },

    setAllFoldersCollapsed: async (collapsed) => {
      const prevFolders = get().folders;
      const changed = prevFolders.filter((f) => Boolean(f.collapsed) !== collapsed);
      if (changed.length === 0) return;

      const prevById = new Map(changed.map((f) => [f.id, f.collapsed]));
      set({
        folders: prevFolders.map((f) =>
          prevById.has(f.id) ? { ...f, collapsed } : f
        ),
        errorMessage: null,
      });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.batchUpdateFoldersCollapsedInFirestore(
            authUser.uid,
            changed.map((f) => ({ id: f.id, collapsed }))
          );
        } catch (error) {
          console.warn('Cloud collapse all folders failed:', error);
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          set({
            folders: get().folders.map((f) =>
              prevById.has(f.id) ? { ...f, collapsed: prevById.get(f.id)! } : f
            ),
            errorMessage: storeErr().updateGroupFailed,
          });
        }
      }
    },

    moveFolderStep: async (folderId, direction) => {
      if (!folderId || folderId === '__ungrouped__') return;
      const folders = get().folders;
      const current = folders.find((f) => f.id === folderId);
      if (!current) return;
      const parentKey = current.parent_id ?? null;
      const siblings = folders
        .filter((f) => (f.parent_id ?? null) === parentKey)
        .sort((a, b) => a.order_index - b.order_index);
      const currentIdx = siblings.findIndex((f) => f.id === folderId);
      if (currentIdx === -1) return;

      if (direction === 'up') {
        if (currentIdx <= 0) return;
        const prevSibling = siblings[currentIdx - 1];
        await get().reorderFolders(folderId, prevSibling.id, 'before');
      } else {
        if (currentIdx >= siblings.length - 1) return;
        const nextSibling = siblings[currentIdx + 1];
        await get().reorderFolders(folderId, nextSibling.id, 'after');
      }
    },

    reparentFolder: async (folderId, targetParentId) => {
      if (!folderId || folderId === '__ungrouped__') return;
      const prevFolders = get().folders;
      const folder = prevFolders.find((f) => f.id === folderId);
      if (!folder) return;

      const nextParentId =
        typeof targetParentId === 'string' && targetParentId.trim()
          ? targetParentId.trim()
          : null;
      if ((folder.parent_id ?? null) === nextParentId) return;

      if (!canSetFolderParent(prevFolders, folderId, nextParentId)) {
        set({ errorMessage: storeErr().invalidFolderMove });
        return;
      }

      const sortedOthers = prevFolders
        .filter((f) => f.id !== folderId)
        .sort((a, b) => a.order_index - b.order_index);

      const targetSiblings = sortedOthers.filter(
        (f) => (f.parent_id ?? null) === nextParentId
      );

      let insertIdx = sortedOthers.length;
      if (targetSiblings.length > 0) {
        const lastSibling = targetSiblings[targetSiblings.length - 1];
        const idx = sortedOthers.findIndex((f) => f.id === lastSibling.id);
        insertIdx = idx === -1 ? sortedOthers.length : idx + 1;
      } else if (nextParentId !== null) {
        const parentIdx = sortedOthers.findIndex((f) => f.id === nextParentId);
        insertIdx = parentIdx === -1 ? sortedOthers.length : parentIdx + 1;
      }

      const prevOrder =
        insertIdx > 0 ? sortedOthers[insertIdx - 1].order_index : null;
      const nextOrder =
        insertIdx < sortedOthers.length
          ? sortedOthers[insertIdx].order_index
          : null;
      const { orderIndex, needsRebalance } = computeSparseOrderIndex(
        prevOrder,
        nextOrder
      );

      const movedFolder: Folder = {
        ...folder,
        parent_id: nextParentId,
        order_index: orderIndex,
      };
      const inserted = [
        ...sortedOthers.slice(0, insertIdx),
        movedFolder,
        ...sortedOthers.slice(insertIdx),
      ];

      let nextFolders: Folder[];
      if (needsRebalance) {
        const rebalanced = rebalanceSparseOrders(inserted);
        const orderById = new Map(
          rebalanced.map((entry) => [entry.id, entry.order_index])
        );
        nextFolders = inserted.map((f) => {
          const updated = orderById.get(f.id);
          return updated !== undefined && updated !== f.order_index
            ? { ...f, order_index: updated }
            : f;
        });
      } else {
        nextFolders = inserted;
      }

      const prevById = new Map(prevFolders.map((f) => [f.id, f]));
      const changedFolders = nextFolders.filter((f) => {
        const prev = prevById.get(f.id);
        return (
          prev !== undefined &&
          (prev.order_index !== f.order_index || prev.parent_id !== f.parent_id)
        );
      });

      sessionState.pendingFolderReorderUntil = Date.now() + 4000;
      set({ folders: nextFolders, errorMessage: null });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser && changedFolders.length > 0) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          if (changedFolders.length === 1 && changedFolders[0].id === folderId) {
            await fb.updateFolderInFirestore(authUser.uid, folderId, {
              parent_id: nextParentId,
              order_index: changedFolders[0].order_index,
            });
          } else {
            await fb.syncReorderedFoldersInFirestore(
              authUser.uid,
              changedFolders.map((f) => ({
                id: f.id,
                order_index: f.order_index,
                ...(f.id === folderId ? { parent_id: nextParentId } : {}),
              }))
            );
          }
        }
      } catch (error) {
        console.warn('Cloud folder reparent failed:', error);
        sessionState.pendingFolderReorderUntil = 0;
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;
        set({
          folders: get()
            .folders.map((f) => {
              const prev = prevById.get(f.id);
              if (!prev) return f;
              return {
                ...f,
                parent_id: prev.parent_id,
                order_index: prev.order_index,
              };
            })
            .sort((a, b) => a.order_index - b.order_index),
          errorMessage: storeErr().updateGroupFailed,
        });
      }
    },

    sortFolderLinks: async (folderId, mode) => {
      const targetLaneFolderId =
        folderId && folderId !== '__ungrouped__' ? folderId : null;
      const previousLinks = get().links;
      const laneLinks = sortGroupLinks(
        previousLinks.filter(
          (item) => (item.folder_id ?? null) === targetLaneFolderId
        )
      );
      if (laneLinks.length <= 1) return;

      const sortedLane = laneLinks.slice().sort((a, b) => {
        if (mode === 'newest') {
          const timeA = a.created_at ? Date.parse(a.created_at) : 0;
          const timeB = b.created_at ? Date.parse(b.created_at) : 0;
          const safeA = Number.isFinite(timeA) ? timeA : 0;
          const safeB = Number.isFinite(timeB) ? timeB : 0;
          if (safeA !== safeB) return safeB - safeA;
          if (a.created_at !== b.created_at) {
            return (b.created_at || '').localeCompare(a.created_at || '');
          }
          return a.id.localeCompare(b.id);
        }
        if (mode === 'title') {
          const labelA = (a.title || a.domain || a.url).trim();
          const labelB = (b.title || b.domain || b.url).trim();
          const cmp = labelA.localeCompare(labelB, undefined, {
            sensitivity: 'base',
            numeric: true,
          });
          if (cmp !== 0) return cmp;
          return a.id.localeCompare(b.id);
        }
        // 'domain': group by domain, then YouTube channel when applicable, then title A-Z.
        const domainA = normalizeLinkSourceDomain(a);
        const domainB = normalizeLinkSourceDomain(b);
        const domainCmp = domainA.localeCompare(domainB, undefined, {
          sensitivity: 'base',
        });
        if (domainCmp !== 0) return domainCmp;
        const chanA = resolveYouTubeChannelFromLink(a) || '';
        const chanB = resolveYouTubeChannelFromLink(b) || '';
        if (chanA !== chanB) {
          return chanA.localeCompare(chanB, undefined, { sensitivity: 'base' });
        }
        const titleA = (a.title || a.url).trim();
        const titleB = (b.title || b.url).trim();
        const titleCmp = titleA.localeCompare(titleB, undefined, {
          sensitivity: 'base',
          numeric: true,
        });
        return titleCmp !== 0 ? titleCmp : a.id.localeCompare(b.id);
      });

      const rebalanced = rebalanceSparseOrders(sortedLane);
      const nextOrderById = new Map(
        rebalanced.map((entry) => [entry.id, entry.order_index])
      );
      const prevOrderById = new Map(
        laneLinks.map((item) => [item.id, item.order_index])
      );

      const nextLinks = previousLinks.map((item) => {
        const nextOrder = nextOrderById.get(item.id);
        if (nextOrder === undefined || nextOrder === item.order_index) {
          return item;
        }
        return { ...item, order_index: nextOrder };
      });

      const changedLinks = changedOrderLinks(previousLinks, nextLinks);
      if (changedLinks.length === 0) return;

      holdReorderOverrides(changedLinks, null);
      set({ links: nextLinks, errorMessage: null });

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          await fb.batchUpdateLinksInFirestore(
            authUser.uid,
            changedLinks.map((item) => ({
              id: item.id,
              patch: { order_index: item.order_index },
            }))
          );
        } catch (error) {
          console.warn('Cloud folder link sort failed:', error);
          for (const item of changedLinks) {
            sessionState.pendingReorderOverrides.delete(item.id);
          }
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          set({
            links: get().links.map((item) => {
              const prevOrder = prevOrderById.get(item.id);
              return prevOrder !== undefined
                ? { ...item, order_index: prevOrder }
                : item;
            }),
            errorMessage: storeErr().reorderFailed,
          });
          return;
        }
      }

      const folderLabel = targetLaneFolderId
        ? get().folders.find((f) => f.id === targetLaneFolderId)?.name ||
          defaultSavedGroupName()
        : useLanguageStore.getState().t.board.ungroupedGroupTitle;
      const beforeEntries = changedLinks
        .map((item) => {
          const prevOrder = prevOrderById.get(item.id);
          return prevOrder !== undefined
            ? { id: item.id, patch: { order_index: prevOrder } }
            : null;
        })
        .filter(
          (entry): entry is { id: string; patch: { order_index: number } } =>
            entry !== null
        );
      const afterEntries = changedLinks.map((item) => ({
        id: item.id,
        patch: { order_index: item.order_index },
      }));
      useUndoStore.getState().pushCommand({
        label: useLanguageStore.getState().t.lane.sortedNotice(folderLabel),
        undo: () => get().applyLinkPatchesBatch(beforeEntries),
        redo: () => get().applyLinkPatchesBatch(afterEntries),
      });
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
      const sortedPrev = prevFolders
        .slice()
        .sort((a, b) => a.order_index - b.order_index);
      const sourceFolder = sortedPrev.find((f) => f.id === sourceFolderId);
      const targetExists = sortedPrev.some((f) => f.id === targetFolderId);
      if (!sourceFolder || !targetExists) return;

      const remaining = sortedPrev.filter((f) => f.id !== sourceFolderId);
      const targetIdx = remaining.findIndex((f) => f.id === targetFolderId);
      if (targetIdx === -1) return;

      const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx;
      const origSourceIdx = sortedPrev.findIndex((f) => f.id === sourceFolderId);
      if (origSourceIdx === insertIdx) return;

      const prevOrder =
        insertIdx > 0 ? remaining[insertIdx - 1].order_index : null;
      const nextOrder =
        insertIdx < remaining.length ? remaining[insertIdx].order_index : null;
      const { orderIndex, needsRebalance } = computeSparseOrderIndex(
        prevOrder,
        nextOrder
      );

      const movedFolder: Folder = {
        ...sourceFolder,
        order_index: orderIndex,
      };
      const inserted = [
        ...remaining.slice(0, insertIdx),
        movedFolder,
        ...remaining.slice(insertIdx),
      ];

      let reordered: Folder[];
      if (needsRebalance) {
        const rebalanced = rebalanceSparseOrders(inserted);
        const rebalancedById = new Map(
          rebalanced.map((entry) => [entry.id, entry.order_index])
        );
        reordered = inserted.map((f) => {
          const updatedOrder = rebalancedById.get(f.id);
          return updatedOrder !== undefined && updatedOrder !== f.order_index
            ? { ...f, order_index: updatedOrder }
            : f;
        });
      } else {
        reordered = inserted;
      }

      const prevOrderById = new Map(
        prevFolders.map((f) => [f.id, f.order_index])
      );
      const changedFolders = reordered.filter(
        (f) => prevOrderById.get(f.id) !== f.order_index
      );
      if (changedFolders.length === 0) return;

      sessionState.pendingFolderReorderUntil = Date.now() + 4000;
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
        sessionState.pendingFolderReorderUntil = 0;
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

      const rootFolder =
        removedFolders.find((f) => f.id === id) ?? removedFolders[0];
      const isInDeletedFolder = (l: LinkItem) =>
        Boolean(l.folder_id && deletedFolderIds.has(l.folder_id));
      const removedLinks = prevLinks.filter(isInDeletedFolder);
      const removedArchivedCount = removedLinks.reduce(
        (count, l) => count + (l.status === LinkStatus.ARCHIVED ? 1 : 0),
        0
      );
      const removedHiddenDuplicates =
        workspacePersister.extractHiddenGuestDuplicates(isInDeletedFolder);

      for (const fid of deletedFolderIds) {
        sessionState.explicitlyDeletedFolderIds.add(fid);
      }
      for (const l of removedLinks) {
        sessionState.explicitlyDeletedLinkIds.add(l.id);
        sessionState.pendingLocalCreateIds.delete(l.id);
        sessionState.manuallyMovedLinkIds.delete(l.id);
        sessionState.pendingReorderOverrides.delete(l.id);
      }
      if (removedLinks.length > 0) {
        pruneVideoMetaCache(removedLinks);
      }

      set((curr) => ({
        folders: prevFolders.filter((f) => !deletedFolderIds.has(f.id)),
        links: prevLinks.filter((l) => !isInDeletedFolder(l)),
        activeFolderId:
          curr.activeFolderId && deletedFolderIds.has(curr.activeFolderId)
            ? null
            : curr.activeFolderId,
        ...(removedArchivedCount > 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount: Math.max(
                0,
                curr.archivedCloudCount - removedArchivedCount
              ),
            }
          : {}),
        errorMessage: null,
      }));

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      try {
        if (authUser) {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return;
          // One batched cascade for the whole subtree, incl. cloud twins hidden by consolidation.
          await fb.deleteFoldersInFirestore(
            authUser.uid,
            [...deletedFolderIds],
            prevLinks
          );
        }

        const foldersSnapshot = removedFolders.slice();
        const linksSnapshot = removedLinks.slice();
        useUndoStore.getState().pushCommand({
          label: useLanguageStore
            .getState()
            .t.board.folderDeletedNotice(rootFolder.name, linksSnapshot.length),
          undo: () =>
            get().restoreDeletedFolderSubtree(foldersSnapshot, linksSnapshot),
          redo: async () => {
            if (!get().folders.some((f) => f.id === id)) return false;
            await get().deleteFolder(id);
            return !get().folders.some((f) => f.id === id);
          },
        });
      } catch (error) {
        console.warn('Cloud folder delete failed:', error);
        for (const fid of deletedFolderIds) {
          sessionState.explicitlyDeletedFolderIds.delete(fid);
        }
        for (const l of removedLinks) {
          sessionState.explicitlyDeletedLinkIds.delete(l.id);
        }
        writeVideoMetaCacheBatch(removedLinks);
        workspacePersister.mergeHiddenGuestDuplicates(removedHiddenDuplicates);
        if (!isActiveWorkspace(authUser?.uid, sessionToken)) return;

        // Targeted rollback: restore only the deleted subtree & its links without clobbering concurrent edits.
        set((curr) => {
          const currentFolderIds = new Set(curr.folders.map((f) => f.id));
          const currentLinkIds = new Set(curr.links.map((l) => l.id));
          const restoredFolders = [
            ...curr.folders,
            ...removedFolders.filter((f) => !currentFolderIds.has(f.id)),
          ].sort((a, b) => a.order_index - b.order_index);
          const restoredLinks = [
            ...curr.links,
            ...removedLinks.filter((l) => !currentLinkIds.has(l.id)),
          ];
          return {
            folders: restoredFolders,
            links: restoredLinks,
            ...(removedArchivedCount > 0 &&
            !curr.archivedLoaded &&
            curr.archivedCloudCount !== null
              ? {
                  archivedCloudCount:
                    curr.archivedCloudCount + removedArchivedCount,
                }
              : {}),
            errorMessage: storeErr().deleteGroupFailed,
          };
        });
      }
    },

    restoreDeletedFolderSubtree: async (foldersToRestore, linksToRestore) => {
      if (foldersToRestore.length === 0) return false;
      const currentFolders = get().folders;
      const currentLinks = get().links;
      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      const existingFolderIds = new Set(currentFolders.map((f) => f.id));
      const existingLinkIds = new Set(currentLinks.map((l) => l.id));

      const missingFolders = foldersToRestore.filter(
        (f) => !existingFolderIds.has(f.id)
      );
      const allNextFolderIds = new Set([
        ...existingFolderIds,
        ...missingFolders.map((f) => f.id),
      ]);
      // If an original parent was deleted separately, attach root safely at top level.
      const sanitizedFoldersToRestore = missingFolders.map((f) => ({
        ...f,
        parent_id:
          f.parent_id && allNextFolderIds.has(f.parent_id) ? f.parent_id : null,
      }));
      const missingLinks = linksToRestore.filter(
        (l) => !existingLinkIds.has(l.id)
      );

      for (const f of sanitizedFoldersToRestore) {
        sessionState.explicitlyDeletedFolderIds.delete(f.id);
      }
      for (const l of missingLinks) {
        sessionState.explicitlyDeletedLinkIds.delete(l.id);
        if (authUser) {
          // Clear prior cloud-seen marker so in-flight snapshots treat restored IDs as unconfirmed creates.
          sessionState.everSeenCloudIds.delete(l.id);
          sessionState.restoredMissingCloudLinkIds.delete(l.id);
          sessionState.pendingLocalCreateIds.add(l.id);
        }
      }
      writeVideoMetaCacheBatch(missingLinks);

      const restoredArchivedCount = missingLinks.reduce(
        (count, l) => count + (l.status === LinkStatus.ARCHIVED ? 1 : 0),
        0
      );

      const nextFolders = sanitizeFolderHierarchy([
        ...currentFolders,
        ...sanitizedFoldersToRestore,
      ]);
      const nextLinks = [...currentLinks, ...missingLinks];

      set((curr) => ({
        folders: nextFolders,
        links: nextLinks,
        ...(restoredArchivedCount > 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount:
                curr.archivedCloudCount + restoredArchivedCount,
            }
          : {}),
        errorMessage: null,
      }));

      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return false;
          await fb.batchCreateWorkspaceItemsInFirestore(
            authUser.uid,
            sanitizedFoldersToRestore,
            missingLinks,
            { preserveCreatedAt: true }
          );
        } catch (error) {
          console.warn('Cloud folder subtree restore failed:', error);
          const partial = extractPartialBatchIds(error);
          const folderIdsToDrop = partial?.hasCommitted
            ? new Set(partial.failedFolderIds)
            : new Set(sanitizedFoldersToRestore.map((f) => f.id));
          const linkIdsToDrop = partial?.hasCommitted
            ? new Set(partial.failedLinkIds)
            : new Set(missingLinks.map((l) => l.id));

          for (const lid of linkIdsToDrop) {
            sessionState.pendingLocalCreateIds.delete(lid);
          }
          const droppedLinks = missingLinks.filter((l) =>
            linkIdsToDrop.has(l.id)
          );
          if (droppedLinks.length > 0) {
            pruneVideoMetaCache(droppedLinks);
          }
          const droppedArchivedCount = droppedLinks.reduce(
            (count, l) => count + (l.status === LinkStatus.ARCHIVED ? 1 : 0),
            0
          );

          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            set((curr) => {
              const remainingLinks = curr.links.filter(
                (l) => !linkIdsToDrop.has(l.id)
              );
              const remainingFolders = curr.folders.filter(
                (f) =>
                  !folderIdsToDrop.has(f.id) ||
                  remainingLinks.some((l) => l.folder_id === f.id)
              );
              return {
                folders: remainingFolders,
                links: remainingLinks,
                ...(droppedArchivedCount > 0 &&
                !curr.archivedLoaded &&
                curr.archivedCloudCount !== null
                  ? {
                      archivedCloudCount: Math.max(
                        0,
                        curr.archivedCloudCount - droppedArchivedCount
                      ),
                    }
                  : {}),
                errorMessage: storeErr().restoreFailed,
              };
            });
          }
          return false;
        }
      }
      return true;
    },

    applyLinkPatchesBatch: async (entries) => {
      if (entries.length === 0) return false;
      const currentLinks = get().links;
      const currentFolders = get().folders;
      const authUser = get().authUser;
      const folderIdSet = new Set(currentFolders.map((f) => f.id));
      const linkById = new Map(currentLinks.map((l) => [l.id, l]));
      const patchById = new Map<
        string,
        Partial<
          Pick<
            LinkItem,
            | 'status'
            | 'folder_id'
            | 'order_index'
            | 'pinned'
            | 'tags'
            | 'scrape_status'
            | 'http_status'
            | 'url'
            | 'domain'
          >
        >
      >();
      const movedIds = new Set<string>();
      const batchTargetLaneUrlKeys = new Set<string>();

      for (const entry of entries) {
        const existing = linkById.get(entry.id);
        if (!existing) continue;
        const nextPatch: Partial<
          Pick<
            LinkItem,
            | 'status'
            | 'folder_id'
            | 'order_index'
            | 'pinned'
            | 'tags'
            | 'scrape_status'
            | 'http_status'
            | 'url'
            | 'domain'
          >
        > = { ...entry.patch };

        if (nextPatch.tags !== undefined) {
          nextPatch.tags = sanitizeLinkTags(nextPatch.tags);
        }
        if (nextPatch.http_status !== undefined) {
          nextPatch.http_status = clampHttpStatus(nextPatch.http_status);
        }
        if (
          nextPatch.scrape_status !== undefined &&
          nextPatch.scrape_status !== 'ok' &&
          nextPatch.scrape_status !== 'degraded' &&
          nextPatch.scrape_status !== 'manual'
        ) {
          delete nextPatch.scrape_status;
        }
        if (nextPatch.url !== undefined) {
          const urlCheck = validateUserUrlInput(nextPatch.url);
          if (!urlCheck.ok) {
            delete nextPatch.url;
            delete nextPatch.domain;
          } else {
            const effectiveFolder =
              nextPatch.folder_id !== undefined
                ? nextPatch.folder_id
                : existing.folder_id;
            const duplicateInFolder = findDuplicateLinkInFolder(
              urlCheck.url,
              effectiveFolder,
              currentLinks,
              currentFolders,
              existing.id
            );
            if (duplicateInFolder) {
              continue;
            }
            nextPatch.url = urlCheck.url;
            if (nextPatch.domain === undefined) {
              try {
                const parsed = parseHttpUrl(urlCheck.url);
                nextPatch.domain =
                  truncateUtf8(
                    parsed.hostname.replace(/^www\./i, ''),
                    MAX_LINK_DOMAIN_LENGTH
                  ).trim() || existing.domain;
              } catch {
                // Keep existing domain if re-parse fails
              }
            }
          }
        }
        if (nextPatch.domain !== undefined) {
          const safeDomain = truncateUtf8(
            nextPatch.domain.trim(),
            MAX_LINK_DOMAIN_LENGTH
          ).trim();
          if (safeDomain) {
            nextPatch.domain = safeDomain;
          } else {
            delete nextPatch.domain;
          }
        }

        if (nextPatch.folder_id !== undefined) {
          if (authUser && nextPatch.folder_id === null) {
            continue;
          }
          if (
            nextPatch.folder_id !== null &&
            !folderIdSet.has(nextPatch.folder_id)
          ) {
            // Target folder no longer exists: skip the entry instead of applying stale order_index or empty patch.
            continue;
          }
          if (nextPatch.folder_id !== existing.folder_id) {
            const candidateUrl = nextPatch.url ?? existing.url;
            const duplicate = findDuplicateLinkInFolder(
              candidateUrl,
              nextPatch.folder_id,
              currentLinks,
              currentFolders,
              existing.id
            );
            const urlKey =
              normalizeLinkUrlKey(candidateUrl) || candidateUrl.trim();
            const laneKey = `${nextPatch.folder_id ?? '__ungrouped__'}::${urlKey}`;
            if (duplicate || (urlKey && batchTargetLaneUrlKeys.has(laneKey))) {
              continue;
            }
            if (urlKey) {
              batchTargetLaneUrlKeys.add(laneKey);
            }
          }
          movedIds.add(entry.id);
        }
        if (Object.keys(nextPatch).length === 0) continue;
        patchById.set(entry.id, nextPatch);
      }
      if (patchById.size === 0) return false;

      const prevById = new Map<string, LinkItem>();
      const nowIso = new Date().toISOString();
      let archivedCountDelta = 0;
      const nextLinks = currentLinks.map((item) => {
        const patch = patchById.get(item.id);
        if (!patch) return item;
        prevById.set(item.id, item);
        if (patch.status !== undefined && patch.status !== item.status) {
          if (patch.status === LinkStatus.ARCHIVED) {
            archivedCountDelta += 1;
          } else if (item.status === LinkStatus.ARCHIVED) {
            archivedCountDelta -= 1;
          }
        }
        return { ...item, ...patch, updated_at: nowIso };
      });

      const changed = nextLinks.filter((item) => prevById.has(item.id));
      holdReorderOverrides(changed, movedIds.size > 0 ? movedIds : null);
      set((curr) => ({
        links: nextLinks,
        ...(archivedCountDelta !== 0 &&
        !curr.archivedLoaded &&
        curr.archivedCloudCount !== null
          ? {
              archivedCloudCount: Math.max(
                0,
                curr.archivedCloudCount + archivedCountDelta
              ),
            }
          : {}),
        errorMessage: null,
      }));

      const sessionToken = authSessionToken;
      if (authUser) {
        try {
          const fb = await loadFirebase();
          if (!isActiveWorkspace(authUser.uid, sessionToken)) return false;
          await fb.batchUpdateLinksInFirestore(
            authUser.uid,
            Array.from(patchById.entries()).map(([id, patch]) => ({
              id,
              patch,
            }))
          );
        } catch (error) {
          console.warn('Cloud batch patch failed:', error);
          for (const item of changed) {
            sessionState.pendingReorderOverrides.delete(item.id);
          }
          if (isActiveWorkspace(authUser.uid, sessionToken)) {
            set((curr) => ({
              links: curr.links.map((item) => {
                const prev = prevById.get(item.id);
                const patch = patchById.get(item.id);
                if (!prev || !patch) return item;
                return {
                  ...item,
                  ...(patch.status !== undefined ? { status: prev.status } : {}),
                  ...(patch.folder_id !== undefined
                    ? { folder_id: prev.folder_id }
                    : {}),
                  ...(patch.order_index !== undefined
                    ? { order_index: prev.order_index }
                    : {}),
                  ...(patch.pinned !== undefined ? { pinned: prev.pinned } : {}),
                  ...(patch.tags !== undefined ? { tags: prev.tags } : {}),
                  ...(patch.scrape_status !== undefined
                    ? { scrape_status: prev.scrape_status }
                    : {}),
                  ...(patch.http_status !== undefined
                    ? { http_status: prev.http_status }
                    : {}),
                  ...(patch.url !== undefined ? { url: prev.url } : {}),
                  ...(patch.domain !== undefined ? { domain: prev.domain } : {}),
                  updated_at: prev.updated_at,
                };
              }),
              ...(archivedCountDelta !== 0 &&
              !curr.archivedLoaded &&
              curr.archivedCloudCount !== null
                ? {
                    archivedCloudCount: Math.max(
                      0,
                      curr.archivedCloudCount - archivedCountDelta
                    ),
                  }
                : {}),
              errorMessage: storeErr().cloudSaveFailed,
            }));
          }
          return false;
        }
      }
      return true;
    },

    applyLinkHealthResults: async (entries) => {
      if (!Array.isArray(entries) || entries.length === 0) return 0;
      const linkById = new Map(get().links.map((l) => [l.id, l]));
      const patches: Array<{
        id: string;
        patch: { scrape_status: 'ok' | 'degraded'; http_status: number | null };
      }> = [];
      const seen = new Set<string>();

      for (const entry of entries) {
        if (!entry?.id || seen.has(entry.id)) continue;
        seen.add(entry.id);
        const existing = linkById.get(entry.id);
        if (!existing) continue;
        const clampedStatus = clampHttpStatus(entry.http_status);
        if (
          existing.scrape_status === entry.scrape_status &&
          (existing.http_status ?? null) === clampedStatus
        ) {
          continue;
        }
        patches.push({
          id: entry.id,
          patch: {
            scrape_status: entry.scrape_status,
            http_status: clampedStatus,
          },
        });
      }

      if (patches.length === 0) return 0;
      const ok = await get().applyLinkPatchesBatch(patches);
      return ok ? patches.length : 0;
    },

    mergeDuplicateGroups: async (plans) => {
      if (plans.length === 0) {
        return { mergedClusters: 0, deletedCount: 0 };
      }

      const linkById = new Map(get().links.map((l) => [l.id, l]));
      const survivorIdSet = new Set<string>();
      const beforeEntries: Array<{
        id: string;
        patch: Partial<Pick<LinkItem, 'tags' | 'pinned' | 'status'>>;
      }> = [];
      const afterEntries: Array<{
        id: string;
        patch: Partial<Pick<LinkItem, 'tags' | 'pinned' | 'status'>>;
      }> = [];
      const deleteIdSet = new Set<string>();
      let mergedClusters = 0;

      for (const plan of plans) {
        const survivor = linkById.get(plan.keepLinkId);
        if (!survivor) continue;
        const validDeletes = plan.deleteLinkIds.filter(
          (id: string) => id !== survivor.id && linkById.has(id)
        );
        if (validDeletes.length === 0) continue;

        survivorIdSet.add(survivor.id);
        mergedClusters += 1;
        for (const id of validDeletes) {
          deleteIdSet.add(id);
        }

        if (Object.keys(plan.keepPatch).length > 0) {
          const beforePatch: Partial<Pick<LinkItem, 'tags' | 'pinned' | 'status'>> =
            {};
          if (plan.keepPatch.tags !== undefined) {
            beforePatch.tags = Array.isArray(survivor.tags)
              ? [...survivor.tags]
              : [];
          }
          if (plan.keepPatch.pinned !== undefined) {
            beforePatch.pinned = Boolean(survivor.pinned);
          }
          if (plan.keepPatch.status !== undefined) {
            beforePatch.status = survivor.status;
          }
          beforeEntries.push({ id: survivor.id, patch: beforePatch });
          afterEntries.push({ id: survivor.id, patch: { ...plan.keepPatch } });
        }
      }

      // Guard against any survivor also appearing in deleteIdSet across plans.
      for (const survivorId of survivorIdSet) {
        deleteIdSet.delete(survivorId);
      }

      const deleteIds = Array.from(deleteIdSet);
      if (deleteIds.length === 0) {
        return { mergedClusters: 0, deletedCount: 0 };
      }

      if (afterEntries.length > 0) {
        const patched = await get().applyLinkPatchesBatch(afterEntries);
        if (!patched) {
          return { mergedClusters: 0, deletedCount: 0 };
        }
      }

      const deletedLinks = await get().bulkDeleteLinks(deleteIds, {
        recordUndo: false,
      });
      if (deletedLinks.length === 0) {
        if (beforeEntries.length > 0) {
          await get().applyLinkPatchesBatch(beforeEntries);
        }
        return { mergedClusters: 0, deletedCount: 0 };
      }

      let activeDeleted = deletedLinks.slice();
      const clusterCount = mergedClusters;
      const removedCount = deletedLinks.length;
      useUndoStore.getState().pushCommand({
        label: useLanguageStore
          .getState()
          .t.hygiene.mergedDuplicatesUndoNotice(clusterCount, removedCount),
        undo: async () => {
          const restored = await get().restoreDeletedLinks(activeDeleted);
          if (restored.length === 0) return false;
          activeDeleted = restored;
          if (beforeEntries.length > 0) {
            await get().applyLinkPatchesBatch(beforeEntries);
          }
          return true;
        },
        redo: async () => {
          if (afterEntries.length > 0) {
            const patched = await get().applyLinkPatchesBatch(afterEntries);
            if (!patched) return false;
          }
          const deleted = await get().bulkDeleteLinks(
            activeDeleted.map((l) => l.id),
            { recordUndo: false }
          );
          if (deleted.length === 0) {
            if (beforeEntries.length > 0) {
              await get().applyLinkPatchesBatch(beforeEntries);
            }
            return false;
          }
          activeDeleted = deleted;
          return true;
        },
      });

      return { mergedClusters, deletedCount: deletedLinks.length };
    },

    renameWorkspaceTag: async (sourceTag, targetTag) => {
      const plan = planWorkspaceTagRename(get().links, sourceTag, targetTag);
      if (!plan || !plan.targetTag || plan.entries.length === 0) {
        return { updatedCount: 0, merged: false };
      }

      const beforeEntries = plan.entries.map((entry) => ({
        id: entry.id,
        patch: { tags: entry.beforeTags },
      }));
      const afterEntries = plan.entries.map((entry) => ({
        id: entry.id,
        patch: { tags: entry.afterTags },
      }));

      const ok = await get().applyLinkPatchesBatch(afterEntries);
      if (!ok) {
        return { updatedCount: 0, merged: plan.merged };
      }

      const t = useLanguageStore.getState().t;
      const label = plan.merged
        ? t.hygiene.tagMergedUndoNotice(
            plan.sourceTag,
            plan.targetTag,
            plan.entries.length
          )
        : t.hygiene.tagRenamedUndoNotice(
            plan.sourceTag,
            plan.targetTag,
            plan.entries.length
          );

      useUndoStore.getState().pushCommand({
        label,
        undo: () => get().applyLinkPatchesBatch(beforeEntries),
        redo: () => get().applyLinkPatchesBatch(afterEntries),
      });

      return { updatedCount: plan.entries.length, merged: plan.merged };
    },

    deleteWorkspaceTag: async (tag) => {
      const plan = planWorkspaceTagDelete(get().links, tag);
      if (!plan || plan.entries.length === 0) {
        return 0;
      }

      const beforeEntries = plan.entries.map((entry) => ({
        id: entry.id,
        patch: { tags: entry.beforeTags },
      }));
      const afterEntries = plan.entries.map((entry) => ({
        id: entry.id,
        patch: { tags: entry.afterTags },
      }));

      const ok = await get().applyLinkPatchesBatch(afterEntries);
      if (!ok) {
        return 0;
      }

      useUndoStore.getState().pushCommand({
        label: useLanguageStore
          .getState()
          .t.hygiene.tagDeletedUndoNotice(plan.sourceTag, plan.entries.length),
        undo: () => get().applyLinkPatchesBatch(beforeEntries),
        redo: () => get().applyLinkPatchesBatch(afterEntries),
      });

      return plan.entries.length;
    },
  };
});

workspacePersister.attachBrowserListeners(
  useLinkStore.subscribe,
  sessionState.manuallyMovedLinkIds
);

if (typeof window !== 'undefined') {
  const handleOnlineState = () => {
    const nextOnline = navigator.onLine !== false;
    if (useLinkStore.getState().isOnline !== nextOnline) {
      useLinkStore.setState({ isOnline: nextOnline });
    }
  };
  window.addEventListener('online', handleOnlineState);
  window.addEventListener('offline', handleOnlineState);
}
