import { Folder, LinkItem } from './types';
import {
  isLegacyMockLink,
  isLegacySeedFolder,
  normalizeLinkUrlKey,
} from './kanban-rules';

/**
 * Pure decisions for the signed-in Firestore sync. No Firebase imports here:
 * `lib/firebase.ts` initialises the SDK at import time, so this module stays
 * unit-testable with node:test.
 */

export interface PendingLinkOverride {
  folder_id?: string | null;
  order_index: number;
}

export interface CloudSnapshotMergeInput {
  // Snapshot links after the pendingReorderOverrides mapping/retention step.
  cloudLinks: LinkItem[];
  localLinks: LinkItem[];
  folderIds: ReadonlySet<string>;
  explicitlyDeletedIds: ReadonlySet<string>;
  // Ids already being re-written to Firestore (kept visible, not re-queued).
  restoringIds: ReadonlySet<string>;
  // Ids this device created that Firestore has not confirmed yet.
  pendingLocalCreateIds: ReadonlySet<string>;
  // Every id seen in an earlier snapshot of this uid.
  everSeenCloudIds: ReadonlySet<string>;
  pendingOverrides?: ReadonlyMap<string, PendingLinkOverride>;
}

export interface CloudSnapshotMergeResult {
  links: LinkItem[];
  // Local links to (re)write via createLinkInFirestore.
  toRestore: LinkItem[];
}

/**
 * Decides which local links stay visible (and get written to Firestore) when a
 * links snapshot does not contain them.
 */
export function mergeCloudSnapshotLinks(
  input: CloudSnapshotMergeInput
): CloudSnapshotMergeResult {
  const links = [...input.cloudLinks];
  const cloudIds = new Set(links.map((item) => item.id));
  const cloudUrlKeys = new Set(
    links.map((item) => normalizeLinkUrlKey(item.url)).filter(Boolean)
  );
  const toRestore: LinkItem[] = [];

  for (const localItem of input.localLinks) {
    if (
      input.explicitlyDeletedIds.has(localItem.id) ||
      cloudIds.has(localItem.id)
    ) {
      continue;
    }
    const localUrlKey = normalizeLinkUrlKey(localItem.url);
    if (localUrlKey && cloudUrlKeys.has(localUrlKey)) {
      continue;
    }
    const pending = input.pendingOverrides?.get(localItem.id);
    const effectiveLocalItem: LinkItem = pending
      ? {
          ...localItem,
          ...(pending.folder_id !== undefined
            ? { folder_id: pending.folder_id }
            : {}),
          order_index: pending.order_index,
        }
      : localItem;

    if (
      effectiveLocalItem.folder_id &&
      input.folderIds.size > 0 &&
      input.folderIds.has(effectiveLocalItem.folder_id)
    ) {
      links.push(effectiveLocalItem);
      cloudIds.add(effectiveLocalItem.id);
      if (localUrlKey) cloudUrlKeys.add(localUrlKey);
      if (!input.restoringIds.has(effectiveLocalItem.id)) {
        toRestore.push(effectiveLocalItem);
      }
    }
  }

  return { links, toRestore };
}

export interface WorkspaceSeedPlan {
  folders: Folder[];
  // Links carry their final folder_id.
  links: LinkItem[];
}

interface SeedWorkspace {
  folders: Folder[];
  links: LinkItem[];
}

const clampOrderIndex = (value: unknown, fallback: number) =>
  Math.max(0, Math.min(10000, Math.round(Number(value) || fallback)));

export function defaultSeedFolderId(uid: string): string {
  return `fld-${uid.slice(0, 8)}-default`;
}

function defaultSeedFolder(uid: string): Folder {
  return {
    id: defaultSeedFolderId(uid),
    user_id: uid,
    name: 'Tab đã lưu',
    parent_id: null,
    order_index: 0,
    color: 'blue',
    collapsed: false,
  };
}

/**
 * Plans which guest folders/links are uploaded to the signed-in workspace.
 */
export function planWorkspaceSeed(
  guest: SeedWorkspace,
  cloud: SeedWorkspace,
  uid: string
): WorkspaceSeedPlan {
  const realLinks = guest.links.filter((l) => !isLegacyMockLink(l));
  const usedFolderIds = new Set(
    realLinks.map((l) => l.folder_id).filter(Boolean)
  );
  const realFolders = guest.folders.filter(
    (f) => !isLegacySeedFolder(f) || usedFolderIds.has(f.id)
  );

  if (realFolders.length === 0 && realLinks.length === 0) {
    return { folders: [], links: [] };
  }
  if (cloud.folders.length > 0) {
    return { folders: [], links: [] };
  }

  const folders = realFolders.map((f, i) => ({
    ...f,
    order_index: clampOrderIndex(f.order_index, i),
  }));
  const plannedFolderIds = new Set(folders.map((f) => f.id));
  let fallbackFolderId = folders[0]?.id;
  if (!fallbackFolderId && realLinks.length > 0) {
    const fallback = defaultSeedFolder(uid);
    folders.push(fallback);
    fallbackFolderId = fallback.id;
  }
  if (!fallbackFolderId) return { folders, links: [] };

  const links = realLinks.map((l, i) => ({
    ...l,
    folder_id:
      l.folder_id && plannedFolderIds.has(l.folder_id)
        ? l.folder_id
        : fallbackFolderId,
    order_index: clampOrderIndex(l.order_index, i),
  }));
  return { folders, links };
}

/** Splits writes into Firestore batch-sized chunks, keeping their order. */
export function chunkWrites<T>(ops: T[], size = 500): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < ops.length; i += size) {
    chunks.push(ops.slice(i, i + size));
  }
  return chunks;
}

export interface CloudSyncSetupSteps {
  upsertProfile: () => Promise<void>;
  seed: () => Promise<void>;
  subscribe: () => () => void;
  isStale: () => boolean;
  onStepError: (step: 'profile' | 'seed', error: unknown) => void;
}

/**
 * Runs profile upsert → guest seeding → snapshot subscription for a signed-in
 * session. Returns the unsubscribe function, or null when no subscription was made.
 */
export async function runCloudSyncSetup(
  steps: CloudSyncSetupSteps
): Promise<(() => void) | null> {
  try {
    await steps.upsertProfile();
    if (steps.isStale()) return null;
    await steps.seed();
    if (steps.isStale()) return null;
    return steps.subscribe();
  } catch (error) {
    steps.onStepError('seed', error);
    return null;
  }
}

/**
 * Link ids whose documents must be deleted together with the given folders.
 */
export function cascadeLinkIds(input: {
  folderIds: ReadonlySet<string>;
  visibleLinks: LinkItem[];
  // Raw snapshot links, including twins hidden by consolidation.
  cloudLinks: LinkItem[];
}): string[] {
  return input.visibleLinks
    .filter((l) => Boolean(l.folder_id && input.folderIds.has(l.folder_id)))
    .map((l) => l.id);
}
