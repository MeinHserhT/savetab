'use client';

import { create } from 'zustand';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_DESCRIPTION_LENGTH,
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
  resolveOriginFaviconUrl,
} from '@/lib/tab-ui-helpers';
import {
  loadGuestWorkspace,
  loadSeededGuestIds,
  loadWorkspace,
} from '@/lib/workspace-storage';
import { loadFirebase } from '@/lib/firebase-loader';
import {
  canCreateUnconfirmedLink,
  clampReadingMinutes,
  defaultSeedFolderId,
  sanitizeFavicon,
} from '@/lib/cloud-sync';
import {
  detectSavedAuthSession,
  hasSyncAuthSessionHint,
  planAuthTransition,
} from '@/lib/auth-session';
import {
  CARD_DENSITY_STORAGE_KEY,
  MAX_UNDO_STACK_SIZE,
  buildFolder,
  buildImmediateLinkItem,
  clearVideoMetaCache,
  debouncedPersistWorkspace,
  defaultSavedGroupName,
  fetchScrapedMetadata,
  getBrowserStorage,
  isAbortError,
  makeUniqueId,
  mergeCachedVideoDuration,
  pruneVideoMetaCache,
  removeSignedInCache,
  renumberFolderLinks,
  signedInCacheKey,
  storeErr,
  writeVideoMetaCache,
} from './link-store-helpers';
import type {
  CloudSessionState,
  CloudStoreContext,
} from './link-store-cloud';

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

export interface LinkStoreState {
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
  bulkMoveLinks: (
    linkIds: string[],
    targetFolderId: string
  ) => Promise<number>;
  bulkDeleteLinks: (linkIds: string[]) => Promise<LinkItem[]>;
  restoreDeletedLinks: (links: LinkItem[]) => Promise<void>;
  refreshLinkMetadata: (linkId: string) => Promise<ScrapedMetadata | null>;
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
};

const inFlightAddByUrlKey = new Map<string, Promise<LinkItem | null>>();
let activeScrapeCount = 0;
const activeScrapeControllers = new Set<AbortController>();
let activeImportToken = 0;
const deletedLinkStack: LinkItem[] = [];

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
  sessionState.manuallyMovedLinkIds.clear();
  sessionState.explicitlyDeletedLinkIds.clear();
  sessionState.explicitlyDeletedFolderIds.clear();
  sessionState.restoredMissingCloudLinkIds.clear();
  sessionState.pendingLocalCreateIds.clear();
  sessionState.everSeenCloudIds.clear();
  inFlightAddByUrlKey.clear();
  sessionState.pendingReorderOverrides.clear();
  deletedLinkStack.length = 0;
  sessionState.hasConfirmedServerLinksSnapshot = false;
  sessionState.hasConfirmedServerFoldersSnapshot = false;
  sessionState.pendingFolderReorderUntil = 0;
  activeScrapeCount = 0;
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
  setTimeout(() => {
    const currentNow = Date.now();
    for (const item of changedLinks) {
      const current = sessionState.pendingReorderOverrides.get(item.id);
      if (
        current &&
        current.order_index === item.order_index &&
        currentNow >= current.expiresAt
      ) {
        sessionState.pendingReorderOverrides.delete(item.id);
      }
    }
  }, 15100);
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
  const beginScrape = () => {
    activeScrapeCount += 1;
    if (!get().isScraping) {
      set({ isScraping: true });
    }
  };

  const endScrape = (uid: string | undefined, token: number) => {
    activeScrapeCount = Math.max(0, activeScrapeCount - 1);
    if (
      isActiveWorkspace(uid, token) &&
      activeScrapeCount === 0 &&
      get().isScraping
    ) {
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
      const guest = workspacePersister.readGuestWorkspace(
        sessionState.manuallyMovedLinkIds
      );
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
          const guest = workspacePersister.readGuestWorkspace(
            sessionState.manuallyMovedLinkIds
          );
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
        workspacePersister.flush();
      } else {
        workspacePersister.cancel();
        workspacePersister.setSignedInCacheTracking(null, null);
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
        const guest = workspacePersister.readGuestWorkspace(
          sessionState.manuallyMovedLinkIds
        );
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
      workspacePersister.setSignedInCacheTracking(
        user.uid,
        hasCachedUserSnapshot ? cachedUserSnapshot.raw : null
      );
      workspacePersister.clearHiddenGuestDuplicates();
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
        isLoading: !hasLocalData,
        errorMessage: null,
      });

      const storage = getBrowserStorage();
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
              workspacePersister.mergeHiddenGuestDuplicates(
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

          const syncToCloud = Boolean(authUser);
          if (syncToCloud) {
            // Mark as an unconfirmed local create so snapshots may restore it until confirmed.
            sessionState.pendingLocalCreateIds.add(placedLink.id);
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
                sessionState.pendingLocalCreateIds.delete(placedLink.id);
                sessionState.manuallyMovedLinkIds.delete(placedLink.id);
                sessionState.pendingReorderOverrides.delete(placedLink.id);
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

      const pendingOverride = sessionState.pendingReorderOverrides.get(id);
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
          workspacePersister.mergeHiddenGuestDuplicates(
            consolidated.removedDuplicateLinks
          );
        }
      }

      set({ links: nextLinks });

      if (consolidated) {
        schedulePersistConsolidated(consolidated, authUser, sessionToken);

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
      sessionState.explicitlyDeletedLinkIds.add(id);
      sessionState.pendingLocalCreateIds.delete(id);
      sessionState.manuallyMovedLinkIds.delete(id);
      sessionState.pendingReorderOverrides.delete(id);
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
        sessionState.explicitlyDeletedLinkIds.delete(id);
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
          !deletedLink ||
          currentLinks.some((item) => item.id === deletedLink.id);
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
        sessionState.pendingLocalCreateIds.add(restoredId);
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
          sessionState.pendingLocalCreateIds.delete(restoredId);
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
      const affectedFolders = new Set<string>([targetFolderId]);
      for (const item of movableLinks) {
        affectedFolders.add(item.folder_id ?? '__ungrouped__');
      }

      const maxTargetOrder = previousLinks
        .filter((item) => item.folder_id === targetFolderId)
        .reduce(
          (max, item) =>
            Math.max(max, Number.isFinite(item.order_index) ? item.order_index : 0),
          -1
        );

      // Preserve relative order of moved links when appending to the target folder.
      const orderedMoved = movableLinks
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) =>
          a.item.order_index !== b.item.order_index
            ? a.item.order_index - b.item.order_index
            : a.idx - b.idx
        );
      const targetOrderById = new Map<string, number>();
      orderedMoved.forEach(({ item }, offset) => {
        targetOrderById.set(item.id, maxTargetOrder + 1 + offset);
      });

      const nowIso = new Date().toISOString();
      const updatedLinks = previousLinks.map((item) => {
        const nextOrder = targetOrderById.get(item.id);
        if (nextOrder === undefined) return item;
        return {
          ...item,
          folder_id: targetFolderId,
          order_index: nextOrder,
          updated_at: nowIso,
        };
      });

      const nextLinks = renumberFolderLinks(updatedLinks, affectedFolders);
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
      }

      return movableLinks.length;
    },

    bulkDeleteLinks: async (linkIds) => {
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

      const affectedFolders = new Set<string>(
        deletedLinks.map((item) => item.folder_id ?? '__ungrouped__')
      );
      const remaining = previousLinks.filter(
        (item) => !deleteIdSet.has(item.id)
      );
      const prevOrderById = new Map<string, number>();
      for (const item of remaining) {
        if (affectedFolders.has(item.folder_id ?? '__ungrouped__')) {
          prevOrderById.set(item.id, item.order_index);
        }
      }

      const nextLinks = renumberFolderLinks(remaining, affectedFolders);
      const renumberedSiblings = changedOrderLinks(previousLinks, nextLinks);

      for (const item of deletedLinks) {
        sessionState.explicitlyDeletedLinkIds.add(item.id);
        sessionState.pendingLocalCreateIds.delete(item.id);
        sessionState.manuallyMovedLinkIds.delete(item.id);
        sessionState.pendingReorderOverrides.delete(item.id);
      }
      pruneVideoMetaCache(deletedLinks);

      const authUser = get().authUser;
      const sessionToken = authSessionToken;
      if (authUser && renumberedSiblings.length > 0) {
        holdReorderOverrides(renumberedSiblings, null);
      }

      set((curr) => ({
        links: nextLinks,
        highlightedLinkId:
          curr.highlightedLinkId && deleteIdSet.has(curr.highlightedLinkId)
            ? null
            : curr.highlightedLinkId,
        errorMessage: null,
      }));

      if (authUser) {
        const cloud = await loadLinkStoreCloud();
        const synced = await cloud.runBulkDeleteInCloud({
          uid: authUser.uid,
          sessionToken,
          deletedLinks,
          renumberedSiblings,
          prevOrderById,
          ctx: cloudCtx,
        });
        if (!synced) return [];
      }

      return deletedLinks;
    },

    restoreDeletedLinks: async (linksToRestore) => {
      if (!Array.isArray(linksToRestore) || linksToRestore.length === 0) {
        return;
      }

      const state = get();
      const authUser = state.authUser;
      const sessionToken = authSessionToken;

      const existingUrlKeys = new Set<string>();
      for (const existing of state.links) {
        const key = normalizeLinkUrlKey(existing.url) || existing.url.trim();
        if (key) existingUrlKeys.add(key);
      }

      const seenBatchKeys = new Set<string>();
      const uniqueCandidates: LinkItem[] = [];
      for (const item of linksToRestore) {
        if (!item?.url) continue;
        const urlKey = normalizeLinkUrlKey(item.url) || item.url.trim();
        if (!urlKey || existingUrlKeys.has(urlKey) || seenBatchKeys.has(urlKey)) {
          continue;
        }
        seenBatchKeys.add(urlKey);
        uniqueCandidates.push(item);
      }

      if (uniqueCandidates.length === 0) {
        return;
      }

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
          order_index: 0,
          color: 'blue',
          collapsed: false,
        };
        nextFolders = [...nextFolders, defaultFolder];
        createdFolders.push(defaultFolder);
        existingFolderIds.add(defaultId);
        fallbackFolderId = defaultId;
        return defaultId;
      };

      const sortedCandidates = uniqueCandidates
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) =>
          a.item.order_index !== b.item.order_index
            ? a.item.order_index - b.item.order_index
            : a.idx - b.idx
        );

      const nowIso = new Date().toISOString();
      const restoredIdSet = new Set<string>();
      let workingLinks = state.links;

      for (let i = 0; i < sortedCandidates.length; i++) {
        const candidate = sortedCandidates[i].item;
        const targetFolderId =
          candidate.folder_id && existingFolderIds.has(candidate.folder_id)
            ? candidate.folder_id
            : ensureFallbackFolder();
        const restoredId = makeUniqueId('lnk', i);
        restoredIdSet.add(restoredId);
        const restoredItem: LinkItem = {
          ...candidate,
          id: restoredId,
          user_id: authUser?.uid || candidate.user_id || 'usr-local',
          folder_id: targetFolderId,
          updated_at: nowIso,
        };
        workingLinks = moveAndReorderGroupLinks([...workingLinks, restoredItem], {
          linkId: restoredId,
          targetFolderId,
          targetIndex: candidate.order_index,
        });
      }

      const placedRestoredLinks = workingLinks.filter((item) =>
        restoredIdSet.has(item.id)
      );
      const siblingUpdates = changedOrderLinks(state.links, workingLinks).filter(
        (item) => !restoredIdSet.has(item.id)
      );

      for (const item of placedRestoredLinks) {
        if (item.video_duration || item.channel_name) {
          writeVideoMetaCache(item.id, item.url, {
            video_duration: item.video_duration ?? undefined,
            reading_minutes: item.reading_minutes,
            channel_name: item.channel_name ?? undefined,
          });
        }
      }

      if (authUser) {
        for (const item of placedRestoredLinks) {
          sessionState.pendingLocalCreateIds.add(item.id);
        }
        if (siblingUpdates.length > 0) {
          holdReorderOverrides(siblingUpdates, null);
        }
      }

      set({
        folders: nextFolders,
        links: workingLinks,
        errorMessage: null,
      });

      if (authUser) {
        const cloud = await loadLinkStoreCloud();
        await cloud.runRestoreDeletedLinksInCloud({
          uid: authUser.uid,
          sessionToken,
          createdFolders,
          restoredLinks: placedRestoredLinks,
          siblingUpdates,
          ctx: cloudCtx,
        });
      }
    },

    refreshLinkMetadata: async (linkId) => {
      const targetLink = get().links.find((item) => item.id === linkId);
      if (!targetLink) return null;

      const sessionUid = get().authUser?.uid;
      const sessionToken = authSessionToken;
      const controller = new AbortController();
      activeScrapeControllers.add(controller);
      beginScrape();

      try {
        const metadata = await fetchScrapedMetadata(
          targetLink.url,
          controller.signal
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
          (metadata.title || '').trim().slice(0, MAX_LINK_TITLE_LENGTH) ||
          currentLink.title;
        const nextDescription =
          typeof metadata.description === 'string' &&
          metadata.description.trim()
            ? metadata.description.slice(0, MAX_LINK_DESCRIPTION_LENGTH)
            : currentLink.description;
        const nextFavicon =
          sanitizeFavicon(metadata.favicon) || currentLink.favicon;
        const nextImageUrl = metadata.image_url
          ? toHttpUrlOrEmpty(metadata.image_url) || currentLink.image_url
          : metadata.scrape_status === 'ok'
          ? null
          : currentLink.image_url;

        await get().updateLink(linkId, {
          title: nextTitle,
          description: nextDescription,
          favicon: nextFavicon,
          image_url: nextImageUrl,
          reading_minutes: clampReadingMinutes(metadata.reading_minutes),
          video_duration:
            metadata.video_duration ?? currentLink.video_duration ?? null,
          channel_name:
            metadata.channel_name ?? currentLink.channel_name ?? null,
          scrape_status: metadata.scrape_status,
        });

        return metadata;
      } catch (error) {
        if (!isAbortError(error)) {
          console.warn('Refresh link metadata failed:', error);
        }
        return null;
      } finally {
        activeScrapeControllers.delete(controller);
        endScrape(sessionUid, sessionToken);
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
            sessionState.pendingLocalCreateIds.add(item.id);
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
            sessionState.pendingLocalCreateIds.delete(linkId);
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
      const cloud = await loadLinkStoreCloud();
      return cloud.runBackupImport(backup, cloudCtx);
    },

    updateFolder: async (id, patch) => {
      if (!id || id === '__ungrouped__') return;
      const prevFolders = get().folders;
      const prevFolder = prevFolders.find((f) => f.id === id);
      if (!prevFolder) return;

      const sanitizedPatch: Partial<
        Pick<
          Folder,
          'name' | 'color' | 'collapsed' | 'order_index' | 'parent_id'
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

      const isInDeletedFolder = (l: LinkItem) =>
        Boolean(l.folder_id && deletedFolderIds.has(l.folder_id));
      const removedLinks = prevLinks.filter(isInDeletedFolder);
      const removedHiddenDuplicates =
        workspacePersister.extractHiddenGuestDuplicates(isInDeletedFolder);

      for (const fid of deletedFolderIds) {
        sessionState.explicitlyDeletedFolderIds.add(fid);
      }
      for (const l of removedLinks) {
        sessionState.explicitlyDeletedLinkIds.add(l.id);
        sessionState.pendingLocalCreateIds.delete(l.id);
        sessionState.pendingReorderOverrides.delete(l.id);
      }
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
          sessionState.explicitlyDeletedFolderIds.delete(fid);
        }
        for (const l of removedLinks) {
          sessionState.explicitlyDeletedLinkIds.delete(l.id);
        }
        workspacePersister.mergeHiddenGuestDuplicates(removedHiddenDuplicates);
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

workspacePersister.attachBrowserListeners(
  useLinkStore.subscribe,
  sessionState.manuallyMovedLinkIds
);
