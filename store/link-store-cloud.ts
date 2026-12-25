'use client';

import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  MAX_VIDEO_DURATION_LENGTH,
  ORDER_INDEX_STEP,
} from '@/lib/types';
import {
  MAX_FOLDER_NAME_BYTES,
  ConsolidateLinksResult,
  consolidateLinksAcrossGroups,
  createRandomSuffix,
  extractYouTubeVideoIdFromUrl,
  isLinkStatus,
  normalizeLinkUrlKey,
  parseHttpUrl,
  sanitizeChannelName,
  sanitizeFaviconUrl,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  sanitizeImageUrl,
  sanitizeLinkDescription,
  sanitizeLinkTitle,
  sanitizeVideoDuration,
  truncateUtf8,
} from '@/lib/kanban-rules';
import type { ParsedTabFlowBackup } from '@/lib/tab-group-drop';
import {
  isGoogleFaviconProxyUrl,
  pickNextTabGroupColor,
  resolveOriginFaviconUrl,
} from '@/lib/tab-ui-helpers';
import {
  KeyValueStorage,
  recordSeededGuestIds,
  recordSeededGuestIdsInIndexedDB,
} from '@/lib/workspace-storage';
import { loadFirebase } from '@/lib/firebase-loader';
import {
  canCreateUnconfirmedLink,
  clampOrderIndex,
  clampReadingMinutes,
  defaultSeedFolderId,
  mergeCloudSnapshotLinks,
  runCloudSyncSetup,
  sanitizeCloudId,
  sanitizeTags,
} from '@/lib/cloud-sync';
import {
  defaultSavedGroupName,
  makeUniqueId,
  mergeCachedVideoDuration,
  storeErr,
  writeVideoMetaCache,
} from './link-store-helpers';
import {
  applyCloudPreferencesSilently,
  setActivePreferencesSyncUid,
} from './usePreferencesStore';
import { useThemeStore } from './useThemeStore';
import type {
  AuthUserSummary,
  CloudSyncStatus,
  ImportBackupResult,
  LinkStoreState,
  WorkspaceNotice,
} from './useLinkStore';

export interface PendingReorderOverrideEntry {
  item: LinkItem;
  folder_id?: string | null;
  order_index: number;
  minHoldUntil: number;
  expiresAt: number;
}

export interface CloudSessionState {
  manuallyMovedLinkIds: Set<string>;
  explicitlyDeletedLinkIds: Set<string>;
  explicitlyDeletedFolderIds: Set<string>;
  restoredMissingCloudLinkIds: Set<string>;
  pendingLocalCreateIds: Set<string>;
  everSeenCloudIds: Set<string>;
  pendingReorderOverrides: Map<string, PendingReorderOverrideEntry>;
  hasConfirmedServerLinksSnapshot: boolean;
  hasConfirmedServerFoldersSnapshot: boolean;
  pendingFolderReorderUntil: number;
  activeCloudLinks: LinkItem[];
  archivedCloudLinks: LinkItem[];
  archivedUnsubscribe: (() => void) | null;
}

export interface CloudStoreContext {
  get: () => LinkStoreState;
  set: (
    partial:
      | Partial<LinkStoreState>
      | ((state: LinkStoreState) => Partial<LinkStoreState>)
  ) => void;
  getAuthSessionToken: () => number;
  getActiveImportToken: () => number;
  isActiveWorkspace: (uid: string | undefined, token: number) => boolean;
  activePinnedIds: () => Set<string>;
  stopFirestoreSubscription: () => void;
  setFirestoreUnsubscribe: (unsub: (() => void) | null) => void;
  sessionState: CloudSessionState;
}

function combineActiveAndArchivedLinks(
  activeLinks: LinkItem[],
  archivedLinks: LinkItem[],
  archivedLoaded: boolean,
  currentLinks: LinkItem[],
  explicitlyDeletedIds: ReadonlySet<string>
): LinkItem[] {
  const byId = new Map<string, LinkItem>();
  for (const item of activeLinks) {
    if (!explicitlyDeletedIds.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  if (archivedLoaded) {
    for (const item of archivedLinks) {
      if (!explicitlyDeletedIds.has(item.id) && !byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
  } else {
    // Retain locally archived tabs (e.g. just archived this session or loaded from IDB cache)
    // until the lazy ARCHIVED listener attaches so instant Undo / status filter transitions work.
    for (const item of currentLinks) {
      if (
        item.status === LinkStatus.ARCHIVED &&
        !explicitlyDeletedIds.has(item.id) &&
        !byId.has(item.id)
      ) {
        byId.set(item.id, item);
      }
    }
  }
  return Array.from(byId.values());
}

export async function attachArchivedLinksSubscription(options: {
  uid: string;
  session: number;
  ctx: CloudStoreContext;
}): Promise<void> {
  const { uid, session, ctx } = options;
  const { get, set, sessionState } = ctx;
  const isStale = () => session !== ctx.getAuthSessionToken();
  if (isStale() || get().archivedLoaded || sessionState.archivedUnsubscribe) {
    return;
  }

  try {
    const fb = await loadFirebase();
    if (isStale() || get().archivedLoaded || sessionState.archivedUnsubscribe) {
      return;
    }
    const unsub = fb.subscribeToArchivedLinks(
      uid,
      (archivedLinks, meta) => {
        if (isStale()) return;
        sessionState.archivedCloudLinks = archivedLinks;
        for (const item of archivedLinks) {
          sessionState.everSeenCloudIds.add(item.id);
          sessionState.pendingLocalCreateIds.delete(item.id);
        }
        const combined = combineActiveAndArchivedLinks(
          sessionState.activeCloudLinks,
          archivedLinks,
          true,
          get().links,
          sessionState.explicitlyDeletedLinkIds
        );
        const merged = mergeCachedVideoDuration(combined, get().links);
        const consolidated = consolidateLinksAcrossGroups(
          merged,
          get().folders,
          ctx.activePinnedIds()
        );
        set({
          links: consolidated.links,
          archivedLoaded: true,
          archivedCloudCount: archivedLinks.length,
          hasPendingCloudWrites: meta.hasPendingWrites,
        });
      },
      (error) => {
        console.error('Archived cloud sync listener error:', error);
      }
    );
    if (isStale()) {
      unsub();
      return;
    }
    sessionState.archivedUnsubscribe = unsub;
  } catch (error) {
    console.warn('Failed to attach lazy archived listener:', error);
  }
}

export async function startCloudSyncForUser(options: {
  user: AuthUserSummary;
  session: number;
  seedFolders: Folder[];
  seedLinks: LinkItem[];
  alreadySeededIds: ReadonlySet<string>;
  storage: KeyValueStorage | null;
  skipSeed?: boolean;
  ctx: CloudStoreContext;
}): Promise<void> {
  const {
    user,
    session,
    seedFolders,
    seedLinks,
    alreadySeededIds,
    storage,
    skipSeed = false,
    ctx,
  } = options;
  const { get, set, sessionState } = ctx;
  const isStale = () => session !== ctx.getAuthSessionToken();

  try {
    const fb = await loadFirebase();
    if (isStale()) return;

    setActivePreferencesSyncUid(user.uid);
    void fb
      .loadUserPreferencesFromFirestore(user.uid)
      .then((prefs) => {
        if (!prefs || isStale()) return;
        applyCloudPreferencesSilently(prefs, {
          setTheme: (mode) => useThemeStore.getState().setMode(mode),
          setCardDensity: (density) => get().setCardDensity(density),
          setAutoTranslateCjk: (enabled) => get().setAutoTranslateCjk(enabled),
        });
      })
      .catch(() => {});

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
        // Record uploaded guest ids (raw + sanitized) in both localStorage & IndexedDB
        // so tabs later deleted in the cloud are never re-uploaded even if localStorage clears.
        if (seeded && !isStale()) {
          const recordedIds: string[] = [];
          for (const folder of seedFolders) {
            recordedIds.push(folder.id);
            const safeId = sanitizeCloudId(folder.id, 'fld');
            if (safeId !== folder.id) recordedIds.push(safeId);
          }
          for (const link of seedLinks) {
            recordedIds.push(link.id);
            const safeId = sanitizeCloudId(link.id, 'lnk');
            if (safeId !== link.id) recordedIds.push(safeId);
          }
          if (storage) {
            recordSeededGuestIds(storage, user.uid, recordedIds);
          }
          void recordSeededGuestIdsInIndexedDB(user.uid, recordedIds).catch(
            () => {}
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
              sessionState.hasConfirmedServerFoldersSnapshot = true;
            }

            let effectiveFolders = sanitizeFolderHierarchy(cloudFolders);
            const currentFolders = get().folders;

            // Offline pre-sync cache snapshot must not wipe cached server folders.
            if (
              meta.fromCache &&
              !sessionState.hasConfirmedServerFoldersSnapshot &&
              currentFolders.length > 0
            ) {
              const cloudById = new Map(effectiveFolders.map((f) => [f.id, f]));
              const mergedFolders: Folder[] = [];
              const addedIds = new Set<string>();
              for (const localFolder of currentFolders) {
                if (sessionState.explicitlyDeletedFolderIds.has(localFolder.id)) {
                  continue;
                }
                const cloudMatch = cloudById.get(localFolder.id);
                mergedFolders.push(cloudMatch ?? localFolder);
                addedIds.add(localFolder.id);
              }
              for (const cf of effectiveFolders) {
                if (
                  !addedIds.has(cf.id) &&
                  !sessionState.explicitlyDeletedFolderIds.has(cf.id)
                ) {
                  mergedFolders.push(cf);
                }
              }
              effectiveFolders = sanitizeFolderHierarchy(mergedFolders);
            } else if (
              Date.now() < sessionState.pendingFolderReorderUntil &&
              meta.hasPendingWrites &&
              currentFolders.length > 0
            ) {
              const localById = new Map(currentFolders.map((f) => [f.id, f]));
              effectiveFolders = sanitizeFolderHierarchy(
                effectiveFolders
                  .map((f) => {
                    const local = localById.get(f.id);
                    return local
                      ? {
                          ...f,
                          order_index: local.order_index,
                          parent_id: local.parent_id,
                        }
                      : f;
                  })
                  .sort((a, b) => a.order_index - b.order_index)
              );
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
                  ctx.activePinnedIds()
                ).links
              : currentLinks;
            const isSynced =
              sessionState.hasConfirmedServerFoldersSnapshot ||
              sessionState.hasConfirmedServerLinksSnapshot ||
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
              hasPendingCloudWrites: meta.hasPendingWrites,
              ...(isSynced ? { cloudLoadFailed: false } : {}),
            });
          },
          (cloudLinks, meta) => {
            if (isStale()) return;
            const now = Date.now();
            const isPreSyncCacheSnapshot =
              meta.fromCache && !sessionState.hasConfirmedServerLinksSnapshot;
            if (!meta.fromCache) {
              sessionState.hasConfirmedServerLinksSnapshot = true;
            }

            const cloudIds = new Set(cloudLinks.map((item) => item.id));
            const canClearConfirmedOverrides =
              !meta.hasPendingWrites && !meta.fromCache;

            const mappedCloudLinks =
              sessionState.pendingReorderOverrides.size > 0
                ? cloudLinks.map((item) => {
                    const pending = sessionState.pendingReorderOverrides.get(
                      item.id
                    );
                    if (!pending) return item;
                    if (now > pending.expiresAt) {
                      sessionState.pendingReorderOverrides.delete(item.id);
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
                      sessionState.pendingReorderOverrides.delete(item.id);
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

            sessionState.activeCloudLinks = mappedCloudLinks;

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
                if (sessionState.explicitlyDeletedLinkIds.has(localItem.id)) {
                  continue;
                }
                const cloudMatch = cloudById.get(localItem.id);
                combinedLinks.push(cloudMatch ?? localItem);
                seenIds.add(localItem.id);
              }
              for (const item of mappedCloudLinks) {
                if (
                  !seenIds.has(item.id) &&
                  !sessionState.explicitlyDeletedLinkIds.has(item.id)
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
                ctx.activePinnedIds()
              );
              set({
                links: consolidated.links,
                hasPendingCloudWrites: meta.hasPendingWrites,
                isLoading: false,
              });
              return;
            }

            for (const [
              pendingId,
              pending,
            ] of sessionState.pendingReorderOverrides.entries()) {
              if (now > pending.expiresAt) {
                sessionState.pendingReorderOverrides.delete(pendingId);
                continue;
              }
              if (
                !cloudIds.has(pendingId) &&
                !sessionState.explicitlyDeletedLinkIds.has(pendingId) &&
                canCreateUnconfirmedLink(pendingId, {
                  pendingLocalCreateIds: sessionState.pendingLocalCreateIds,
                  everSeenCloudIds: sessionState.everSeenCloudIds,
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
            const combinedCloudLinks = combineActiveAndArchivedLinks(
              mappedCloudLinks,
              sessionState.archivedCloudLinks,
              get().archivedLoaded,
              get().links,
              sessionState.explicitlyDeletedLinkIds
            );
            const {
              links: mergedSnapshotLinks,
              toRestore: linksToRestoreToCloud,
            } = mergeCloudSnapshotLinks({
              cloudLinks: combinedCloudLinks,
              localLinks: get().links,
              folderIds: new Set(currentFolders.map((f) => f.id)),
              explicitlyDeletedIds: sessionState.explicitlyDeletedLinkIds,
              restoringIds: sessionState.restoredMissingCloudLinkIds,
              pendingLocalCreateIds: sessionState.pendingLocalCreateIds,
              everSeenCloudIds: sessionState.everSeenCloudIds,
              pendingOverrides: sessionState.pendingReorderOverrides,
            });
            for (const item of linksToRestoreToCloud) {
              sessionState.restoredMissingCloudLinkIds.add(item.id);
            }
            for (const item of cloudLinks) {
              sessionState.everSeenCloudIds.add(item.id);
              sessionState.pendingLocalCreateIds.delete(item.id);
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
                    defaultSavedGroupName(),
                    { preserveCreatedAt: true }
                  )
                  .catch(() => {
                    sessionState.restoredMissingCloudLinkIds.delete(
                      itemToRestore.id
                    );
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
              ctx.activePinnedIds()
            );
            set({
              links: consolidated.links,
              cloudSyncStatus: 'synced',
              cloudLoadFailed: false,
              hasPendingCloudWrites: meta.hasPendingWrites,
              isLoading: false,
            });
          },
          (error) => {
            console.error('Cloud sync listener error:', error);
            if (isStale()) return;
            const hasVisibleWorkspaceData =
              get().folders.length > 0 || get().links.length > 0;
            const noCloudDataLoaded =
              !sessionState.hasConfirmedServerFoldersSnapshot &&
              !sessionState.hasConfirmedServerLinksSnapshot &&
              !hasVisibleWorkspaceData;
            set({
              cloudSyncStatus: 'paused',
              cloudLoadFailed: noCloudDataLoaded,
              isLoading: false,
              errorMessage: storeErr().cloudSyncFailed,
            });
          },
          defaultSavedGroupName(),
          {
            lazyArchived: true,
            onArchivedCountChange: (count) => {
              if (isStale() || get().archivedLoaded) return;
              set({ archivedCloudCount: count });
            },
          }
        ),
    });
    if (!unsubscribe || isStale()) {
      unsubscribe?.();
      return;
    }
    ctx.stopFirestoreSubscription();
    ctx.setFirestoreUnsubscribe(unsubscribe);
  } catch (error) {
    console.error('Cloud sync setup error:', error);
    if (isStale()) return;
    const hasVisibleWorkspaceData =
      get().folders.length > 0 || get().links.length > 0;
    const noCloudDataLoaded =
      !sessionState.hasConfirmedServerFoldersSnapshot &&
      !sessionState.hasConfirmedServerLinksSnapshot &&
      !hasVisibleWorkspaceData;
    set({
      cloudSyncStatus: 'paused',
      cloudLoadFailed: noCloudDataLoaded,
      isLoading: false,
      errorMessage: storeErr().cloudSyncFailed,
    });
  }
}

export async function persistConsolidatedState(
  consolidated: ConsolidateLinksResult,
  authUser: AuthUserSummary | null,
  sessionToken: number,
  ctx: CloudStoreContext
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
  if (!ctx.isActiveWorkspace(authUser.uid, sessionToken)) return;

  const byId = new Map(consolidatedLinks.map((item) => [item.id, item]));
  const idsToUpdate = new Set<string>(updatedKeptLinks.map((u) => u.id));

  const foldersById = new Map(ctx.get().folders.map((f) => [f.id, f]));

  await Promise.all(
    Array.from(idsToUpdate).map(async (linkId) => {
      const updatedItem = byId.get(linkId);
      if (!updatedItem || !updatedItem.folder_id) return;
      if (!ctx.isActiveWorkspace(authUser.uid, sessionToken)) return;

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

export async function runBackupImport(
  backup: ParsedTabFlowBackup,
  ctx: CloudStoreContext
): Promise<ImportBackupResult | null> {
  const { get, set, sessionState } = ctx;
  const sessionUid = get().authUser?.uid;
  const sessionToken = ctx.getAuthSessionToken();
  const importToken = ctx.getActiveImportToken();
  const authUser = get().authUser;

  if (!backup || (backup.folders.length === 0 && backup.links.length === 0)) {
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
      0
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
          order_index: clampOrderIndex(
            maxFolderOrder + (idx + 1) * ORDER_INDEX_STEP,
            (idx + 1) * ORDER_INDEX_STEP
          ),
          color: bf.color ?? pickNextTabGroupColor(currentFolders.length + idx),
          collapsed: Boolean(bf.collapsed),
          ...(bf.pinned === true ? { pinned: true } : {}),
        };
      });

    const newFolders = sanitizeFolderHierarchy(rawNewFolders);
    const newFolderIds = new Set(newFolders.map((f) => f.id));

    const existingLaneUrlKeys = new Set<string>();
    for (const existing of currentLinks) {
      const key = normalizeLinkUrlKey(existing.url);
      if (key) {
        existingLaneUrlKeys.add(`${existing.folder_id ?? '__ungrouped__'}::${key}`);
      }
    }

    const seenBackupLaneKeys = new Set<string>();
    const newLinks: LinkItem[] = [];
    let skippedDuplicates = 0;

    let fallbackFolderId: string | null =
      newFolders[0]?.id ?? currentFolders[0]?.id ?? null;

    const nextOrderByFolder = new Map<string, number>();
    for (const l of currentLinks) {
      const fk = l.folder_id ?? '__ungrouped__';
      const prevMax = nextOrderByFolder.get(fk) ?? 0;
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
              maxFolderOrder + (newFolders.length + 1) * ORDER_INDEX_STEP,
              (newFolders.length + 1) * ORDER_INDEX_STEP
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

      const urlKey = normalizeLinkUrlKey(linkUrl) || linkUrl;
      const laneKey = `${mappedFolderId ?? '__ungrouped__'}::${urlKey}`;
      if (existingLaneUrlKeys.has(laneKey) || seenBackupLaneKeys.has(laneKey)) {
        skippedDuplicates += 1;
        continue;
      }
      seenBackupLaneKeys.add(laneKey);

      const fallbackDomain =
        truncateUtf8(
          parsedUrl.hostname.replace(/^www\./i, ''),
          MAX_LINK_DOMAIN_LENGTH
        ).trim() || 'example.com';
      const ytId = extractYouTubeVideoIdFromUrl(linkUrl);
      const fk = mappedFolderId ?? '__ungrouped__';
      const prevMax = nextOrderByFolder.get(fk) ?? 0;
      const nextOrder = clampOrderIndex(
        prevMax + ORDER_INDEX_STEP,
        ORDER_INDEX_STEP
      );
      const resolvedOrder =
        mappedFolderId && newFolderIds.has(mappedFolderId)
          ? clampOrderIndex(bl.order_index, nextOrder)
          : nextOrder;
      nextOrderByFolder.set(fk, Math.max(nextOrder, resolvedOrder));

      const safeBackupFavicon = sanitizeFaviconUrl(bl.favicon, '');
      const preferredFavicon =
        (safeBackupFavicon && !isGoogleFaviconProxyUrl(safeBackupFavicon)
          ? safeBackupFavicon
          : '') ||
        (ytId
          ? 'https://www.youtube.com/favicon.ico'
          : resolveOriginFaviconUrl(linkUrl, fallbackDomain) ||
            safeBackupFavicon ||
            `https://www.google.com/s2/favicons?domain=${encodeURIComponent(fallbackDomain)}&sz=24`);

      newLinks.push({
        id: makeUniqueId('lnk', i),
        user_id: userId,
        folder_id: mappedFolderId,
        url: linkUrl,
        domain: fallbackDomain,
        title:
          sanitizeLinkTitle(bl.title || '', fallbackDomain, MAX_LINK_TITLE_LENGTH) ||
          fallbackDomain,
        ...(bl.original_title ? { original_title: bl.original_title } : {}),
        description: sanitizeLinkDescription(
          bl.description || '',
          MAX_LINK_DESCRIPTION_LENGTH
        ),
        image_url: sanitizeImageUrl(bl.image_url),
        favicon: preferredFavicon,
        status: isLinkStatus(bl.status) ? bl.status : LinkStatus.UNREAD,
        order_index: resolvedOrder,
        reading_minutes: clampReadingMinutes(bl.reading_minutes),
        video_duration: sanitizeVideoDuration(
          bl.video_duration,
          MAX_VIDEO_DURATION_LENGTH
        ),
        channel_name: sanitizeChannelName(
          bl.channel_name,
          MAX_CHANNEL_NAME_LENGTH
        ),
        tags: sanitizeTags(bl.tags),
        scrape_status: bl.scrape_status ?? 'ok',
        ...(bl.http_status !== undefined && bl.http_status !== null
          ? { http_status: bl.http_status }
          : {}),
        ...(bl.pinned === true ? { pinned: true } : {}),
        created_at: bl.created_at || nowIso,
        updated_at: bl.updated_at || nowIso,
      });
    }

    if (authUser) {
      for (const item of newLinks) {
        sessionState.pendingLocalCreateIds.add(item.id);
      }
    }

    const mergedLinks = mergeCachedVideoDuration(
      [...currentLinks, ...newLinks],
      currentLinks
    );

    const backupNotice: WorkspaceNotice = {
      id: `backup-${Date.now()}-${createRandomSuffix()}`,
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
    const rollbackOptimisticBackup = (
      showError: boolean,
      folderIdsToDrop: ReadonlySet<string> = newFolderIds,
      linkIdsToDrop: ReadonlySet<string> = createdLinkIds
    ) => {
      for (const linkId of linkIdsToDrop) {
        sessionState.pendingLocalCreateIds.delete(linkId);
      }
      if (ctx.isActiveWorkspace(authUser?.uid, sessionToken)) {
        set((curr) => ({
          folders: curr.folders.filter((f) => !folderIdsToDrop.has(f.id)),
          links: curr.links.filter((l) => !linkIdsToDrop.has(l.id)),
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
        if (!ctx.isActiveWorkspace(authUser.uid, sessionToken)) {
          for (const linkId of createdLinkIds) {
            sessionState.pendingLocalCreateIds.delete(linkId);
          }
          return null;
        }
        if (importToken !== ctx.getActiveImportToken()) {
          rollbackOptimisticBackup(false);
          return null;
        }
        await fb.batchCreateWorkspaceItemsInFirestore(
          authUser.uid,
          newFolders,
          newLinks,
          { preserveCreatedAt: true }
        );
      } catch (cloudErr) {
        console.warn('Cloud backup import failed:', cloudErr);
        // Preserve any chunks already committed to Firestore so local state stays aligned with cloud.
        const partial =
          typeof cloudErr === 'object' &&
          cloudErr !== null &&
          'failedFolderIds' in cloudErr &&
          'failedLinkIds' in cloudErr
            ? (cloudErr as {
                committedFolderIds?: string[];
                committedLinkIds?: string[];
                failedFolderIds: string[];
                failedLinkIds: string[];
              })
            : null;
        if (
          partial &&
          ((partial.committedFolderIds?.length ?? 0) > 0 ||
            (partial.committedLinkIds?.length ?? 0) > 0)
        ) {
          rollbackOptimisticBackup(
            importToken === ctx.getActiveImportToken(),
            new Set(partial.failedFolderIds),
            new Set(partial.failedLinkIds)
          );
        } else {
          rollbackOptimisticBackup(importToken === ctx.getActiveImportToken());
        }
        return null;
      }
    }

    return importToken === ctx.getActiveImportToken()
      ? {
          addedFolders: newFolders.length,
          addedLinks: newLinks.length,
          skippedDuplicates,
        }
      : null;
  } catch (error) {
    if (importToken !== ctx.getActiveImportToken()) {
      set({ isImportingGroup: false });
      return null;
    }
    console.error('Import workspace backup failed:', error);
    if (!ctx.isActiveWorkspace(sessionUid, sessionToken)) {
      set({ isImportingGroup: false });
      return null;
    }
    set({
      isImportingGroup: false,
      errorMessage: storeErr().backupImportFailed,
    });
    return null;
  }
}

export async function runBulkMoveInCloud(options: {
  uid: string;
  sessionToken: number;
  changedLinks: LinkItem[];
  newlyManualIds: ReadonlySet<string>;
  prevById: ReadonlyMap<string, LinkItem>;
  ctx: CloudStoreContext;
}): Promise<boolean> {
  const { uid, sessionToken, changedLinks, newlyManualIds, prevById, ctx } =
    options;
  const { get, set, sessionState } = ctx;

  try {
    const fb = await loadFirebase();
    if (!ctx.isActiveWorkspace(uid, sessionToken)) return false;
    await fb.batchMoveLinksInFirestore(
      uid,
      changedLinks,
      get().folders,
      defaultSavedGroupName()
    );
    return true;
  } catch (error) {
    console.warn('Cloud bulk move failed:', error);
    for (const item of changedLinks) {
      sessionState.pendingReorderOverrides.delete(item.id);
    }
    for (const id of newlyManualIds) {
      sessionState.manuallyMovedLinkIds.delete(id);
    }
    if (ctx.isActiveWorkspace(uid, sessionToken)) {
      const reverted = get().links.map((item) => {
        const prev = prevById.get(item.id);
        if (!prev) return item;
        return {
          ...item,
          folder_id: prev.folder_id,
          order_index: prev.order_index,
          updated_at: prev.updated_at,
        };
      });
      set({
        links: reverted,
        errorMessage: storeErr().reorderFailed,
      });
    }
    return false;
  }
}

export async function runBulkDeleteInCloud(options: {
  uid: string;
  sessionToken: number;
  deletedLinks: LinkItem[];
  renumberedSiblings: LinkItem[];
  prevOrderById: ReadonlyMap<string, number>;
  ctx: CloudStoreContext;
}): Promise<boolean> {
  const {
    uid,
    sessionToken,
    deletedLinks,
    renumberedSiblings,
    prevOrderById,
    ctx,
  } = options;
  const { get, set, sessionState } = ctx;

  try {
    const fb = await loadFirebase();
    if (!ctx.isActiveWorkspace(uid, sessionToken)) return false;
    await fb.batchDeleteLinksInFirestore(
      uid,
      deletedLinks.map((l) => l.id)
    );

    if (
      renumberedSiblings.length > 0 &&
      ctx.isActiveWorkspace(uid, sessionToken)
    ) {
      try {
        await fb.batchMoveLinksInFirestore(
          uid,
          renumberedSiblings,
          get().folders,
          defaultSavedGroupName()
        );
      } catch (reorderErr) {
        // Links are already deleted in Firestore; keep local deletion and only log sibling reorder warning.
        console.warn('Cloud bulk delete sibling reorder warning:', reorderErr);
      }
    }
    return true;
  } catch (error) {
    console.warn('Cloud bulk delete failed:', error);
    for (const item of deletedLinks) {
      sessionState.explicitlyDeletedLinkIds.delete(item.id);
      if (item.video_duration || item.channel_name) {
        writeVideoMetaCache(item.id, item.url, {
          video_duration: item.video_duration ?? undefined,
          reading_minutes: item.reading_minutes,
          channel_name: item.channel_name ?? undefined,
        });
      }
    }
    for (const sibling of renumberedSiblings) {
      sessionState.pendingReorderOverrides.delete(sibling.id);
    }

    if (ctx.isActiveWorkspace(uid, sessionToken)) {
      const currentLinks = get().links;
      const existingIds = new Set(currentLinks.map((l) => l.id));
      const restored = [
        ...currentLinks.map((item) => {
          const prevOrder = prevOrderById.get(item.id);
          return prevOrder !== undefined
            ? { ...item, order_index: prevOrder }
            : item;
        }),
        ...deletedLinks.filter((item) => !existingIds.has(item.id)),
      ];
      set({
        links: restored,
        errorMessage: storeErr().deleteFailed,
      });
    }
    return false;
  }
}

export async function runRestoreDeletedLinksInCloud(options: {
  uid: string;
  sessionToken: number;
  createdFolders: Folder[];
  restoredLinks: LinkItem[];
  siblingUpdates: LinkItem[];
  ctx: CloudStoreContext;
}): Promise<boolean> {
  const {
    uid,
    sessionToken,
    createdFolders,
    restoredLinks,
    siblingUpdates,
    ctx,
  } = options;
  const { get, set, sessionState } = ctx;
  const restoredIds = new Set(restoredLinks.map((l) => l.id));
  const createdFolderIds = new Set(createdFolders.map((f) => f.id));

  try {
    const fb = await loadFirebase();
    if (!ctx.isActiveWorkspace(uid, sessionToken)) {
      for (const id of restoredIds) {
        sessionState.pendingLocalCreateIds.delete(id);
      }
      return false;
    }

    await fb.batchCreateWorkspaceItemsInFirestore(
      uid,
      createdFolders,
      restoredLinks,
      { preserveCreatedAt: true }
    );

    if (siblingUpdates.length > 0 && ctx.isActiveWorkspace(uid, sessionToken)) {
      try {
        await fb.batchMoveLinksInFirestore(
          uid,
          siblingUpdates,
          get().folders,
          defaultSavedGroupName()
        );
      } catch (reorderErr) {
        console.warn('Cloud bulk restore sibling reorder warning:', reorderErr);
      }
    }
    return true;
  } catch (error) {
    console.warn('Cloud bulk restore failed:', error);
    const partial =
      typeof error === 'object' &&
      error !== null &&
      'failedFolderIds' in error &&
      'failedLinkIds' in error
        ? (error as {
            committedFolderIds?: string[];
            committedLinkIds?: string[];
            failedFolderIds: string[];
            failedLinkIds: string[];
          })
        : null;
    const hasCommitted =
      Boolean(partial) &&
      ((partial?.committedFolderIds?.length ?? 0) > 0 ||
        (partial?.committedLinkIds?.length ?? 0) > 0);
    const linkIdsToDrop = hasCommitted
      ? new Set(partial!.failedLinkIds)
      : restoredIds;
    const folderIdsToDrop = hasCommitted
      ? new Set(partial!.failedFolderIds)
      : createdFolderIds;

    for (const id of linkIdsToDrop) {
      sessionState.pendingLocalCreateIds.delete(id);
    }
    for (const sibling of siblingUpdates) {
      sessionState.pendingReorderOverrides.delete(sibling.id);
    }
    if (ctx.isActiveWorkspace(uid, sessionToken)) {
      const remainingLinks = get().links.filter((l) => !linkIdsToDrop.has(l.id));
      const remainingFolders =
        folderIdsToDrop.size > 0
          ? get().folders.filter(
              (f) =>
                !folderIdsToDrop.has(f.id) ||
                remainingLinks.some((l) => l.folder_id === f.id)
            )
          : get().folders;
      set({
        folders: remainingFolders,
        links: remainingLinks,
        errorMessage: storeErr().restoreFailed,
      });
    }
    return false;
  }
}
