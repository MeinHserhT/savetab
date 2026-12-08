import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_TAG_LENGTH,
  MAX_VIDEO_DURATION_LENGTH,
  TAB_GROUP_COLORS,
  TabGroupColor,
} from './types';
import {
  MAX_FOLDER_NAME_BYTES,
  isLegacyMockLink,
  isLegacySeedFolder,
  isLinkStatus,
  normalizeLinkUrlKey,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  toHttpUrlOrEmpty,
} from './kanban-rules';

// Pure signed-in Firestore sync decisions without Firebase imports,
// since `lib/firebase.ts` initializes the SDK at import time and breaks unit tests.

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
 * True only for links this device created that no snapshot has confirmed yet.
 * Previously seen or cached-only links missing from the cloud may be deleted and must never be re-created.
 */
export function canCreateUnconfirmedLink(
  id: string,
  session: {
    pendingLocalCreateIds: ReadonlySet<string>;
    everSeenCloudIds: ReadonlySet<string>;
  }
): boolean {
  return (
    session.pendingLocalCreateIds.has(id) && !session.everSeenCloudIds.has(id)
  );
}

/**
 * Retains and queues unconfirmed local creates missing from a cloud snapshot.
 * Previously seen or cached-only links are dropped so cross-device deletions are not resurrected.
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
      cloudIds.has(localItem.id) ||
      !canCreateUnconfirmedLink(localItem.id, input)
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

/** Clamps a numeric order_index into `[0, 10000]`, preserving `0` instead of falling back. */
export function clampOrderIndex(value: unknown, fallback: number): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  const resolved = Number.isFinite(numeric) ? numeric : fallback;
  return Math.max(0, Math.min(10000, Math.round(resolved)));
}

/** Every folder document field `buildCloudFolderFields` writes (firestore.rules `folderKeys()` minus timestamps). */
export type CloudFolderFieldKey =
  | 'id'
  | 'user_id'
  | 'name'
  | 'parent_id'
  | 'color'
  | 'collapsed'
  | 'order_index';

const ALLOWED_FOLDER_COLORS = new Set<string>(TAB_GROUP_COLORS);

/** Builds a Firestore folder payload (without timestamps) conforming to `firestore.rules`. */
export function buildCloudFolderFields(
  folder: Pick<Folder, 'name' | 'parent_id' | 'color' | 'collapsed' | 'order_index'>,
  ids: { id: string; userId: string; parentId?: string | null }
): Record<CloudFolderFieldKey, unknown> {
  const rawParent =
    ids.parentId !== undefined ? ids.parentId : (folder.parent_id ?? null);
  const trimmedParent =
    typeof rawParent === 'string' && rawParent.trim() ? rawParent.trim() : null;
  const safeParentId =
    trimmedParent &&
    trimmedParent !== ids.id &&
    trimmedParent.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(trimmedParent)
      ? trimmedParent
      : null;
  const color: TabGroupColor =
    typeof folder.color === 'string' && ALLOWED_FOLDER_COLORS.has(folder.color)
      ? (folder.color as TabGroupColor)
      : 'blue';

  return {
    id: ids.id,
    user_id: ids.userId,
    name:
      sanitizeFolderNameInput(folder.name || '', MAX_FOLDER_NAME_BYTES) ||
      'Untitled Group',
    parent_id: safeParentId,
    color,
    collapsed: Boolean(folder.collapsed),
    order_index: clampOrderIndex(folder.order_index, 0),
  };
}

/** Every link document field `buildCloudLinkFields` writes (firestore.rules `linkKeys()` minus timestamps). */
export type CloudLinkFieldKey =
  | 'id'
  | 'user_id'
  | 'folder_id'
  | 'url'
  | 'domain'
  | 'title'
  | 'description'
  | 'image_url'
  | 'favicon'
  | 'status'
  | 'order_index'
  | 'reading_minutes'
  | 'scrape_status'
  | 'channel_name'
  | 'video_duration'
  | 'tags';

const optionalText = (value: unknown, maxLength: number): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : null;

/** Clamps a numeric reading_minutes value into `[0, 1000]`, falling back to `0`. */
export function clampReadingMinutes(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  return Number.isFinite(numeric)
    ? Math.max(0, Math.min(1000, Math.round(numeric)))
    : 0;
}

/** Validates a favicon as a safe root-relative path (non-protocol-relative) or http(s) URL. */
export function sanitizeFavicon(value: unknown, fallback = ''): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return fallback;
  if (/^\/(?!\/)\S*$/.test(raw) && raw.length <= 2048) {
    return raw;
  }
  return toHttpUrlOrEmpty(raw) || fallback;
}

/** Trims, caps, and limits link tags to match `firestore.rules`. */
export function sanitizeTags(tags: unknown): string[] {
  return Array.isArray(tags)
    ? tags
        .filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
        .map((tag) => tag.trim().slice(0, MAX_TAG_LENGTH))
        .slice(0, MAX_LINK_TAGS)
    : [];
}

/**
 * Builds a Firestore link payload (without timestamps) conforming to `firestore.rules`.
 * Omits `undefined` values because `setDoc` rejects them; non-http(s) `url` becomes '' for rule rejection.
 */
export function buildCloudLinkFields(
  link: LinkItem,
  ids: { id: string; userId: string; folderId: string }
): Record<CloudLinkFieldKey, unknown> {
  const domain = (link.domain || '').trim().slice(0, MAX_LINK_DOMAIN_LENGTH) || 'example.com';
  return {
    id: ids.id,
    user_id: ids.userId,
    folder_id: ids.folderId,
    url: toHttpUrlOrEmpty(link.url),
    domain,
    title: (link.title || '').trim().slice(0, MAX_LINK_TITLE_LENGTH) || domain,
    description: (link.description || '').slice(0, MAX_LINK_DESCRIPTION_LENGTH),
    image_url: toHttpUrlOrEmpty(link.image_url),
    favicon: sanitizeFavicon(link.favicon, '/favicon.ico'),
    status: isLinkStatus(link.status) ? link.status : LinkStatus.UNREAD,
    order_index: clampOrderIndex(link.order_index, 0),
    reading_minutes: clampReadingMinutes(link.reading_minutes),
    scrape_status:
      link.scrape_status === 'degraded' || link.scrape_status === 'manual'
        ? link.scrape_status
        : 'ok',
    channel_name: optionalText(link.channel_name, MAX_CHANNEL_NAME_LENGTH),
    video_duration: optionalText(link.video_duration, MAX_VIDEO_DURATION_LENGTH),
    tags: sanitizeTags(link.tags),
  };
}

export const FALLBACK_SAVED_GROUP_NAME = 'Saved tabs';

export function defaultSeedFolderId(uid: string): string {
  return `fld-${uid.slice(0, 8)}-default`;
}

function defaultSeedFolder(
  uid: string,
  name: string = FALLBACK_SAVED_GROUP_NAME
): Folder {
  return {
    id: defaultSeedFolderId(uid),
    user_id: uid,
    name: sanitizeFolderNameInput(name) || FALLBACK_SAVED_GROUP_NAME,
    parent_id: null,
    order_index: 0,
    color: 'blue',
    collapsed: false,
  };
}

/**
 * Plans an idempotent guest-to-cloud merge, skipping cloud/previously-seeded ids, duplicate URLs, and non-http(s) links.
 * Preserves folder `parent_id` (including ancestors of planned child folders) and appends merged orders after existing cloud items.
 */
export function planWorkspaceSeed(
  guest: SeedWorkspace,
  cloud: SeedWorkspace,
  uid: string,
  alreadySeededIds: ReadonlySet<string> = new Set(),
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): WorkspaceSeedPlan {
  const cloudLinkIds = new Set(cloud.links.map((l) => l.id));
  const cloudUrlKeys = new Set(
    cloud.links.map((l) => normalizeLinkUrlKey(l.url)).filter(Boolean)
  );
  const cloudFolderIds = new Set(cloud.folders.map((f) => f.id));

  const realLinks = guest.links.filter((l) => !isLegacyMockLink(l));
  const seenLinkIds = new Set<string>();
  const candidateLinks = realLinks.filter((l) => {
    if (seenLinkIds.has(l.id)) return false;
    seenLinkIds.add(l.id);
    if (cloudLinkIds.has(l.id) || alreadySeededIds.has(l.id)) return false;
    // The rules accept only http(s) URLs; one such link would fail the whole batch.
    if (!toHttpUrlOrEmpty(l.url)) return false;
    const urlKey = normalizeLinkUrlKey(l.url);
    return !(urlKey && cloudUrlKeys.has(urlKey));
  });

  const usedByPlannedLinks = new Set(
    candidateLinks.map((l) => l.folder_id).filter(Boolean)
  );
  const usedByGuestLinks = new Set(
    realLinks.map((l) => l.folder_id).filter(Boolean)
  );

  // Deduplicate guest folders while preserving first appearance order.
  const uniqueGuestFolders: Folder[] = [];
  const guestFolderById = new Map<string, Folder>();
  for (const folder of guest.folders) {
    if (guestFolderById.has(folder.id)) continue;
    guestFolderById.set(folder.id, folder);
    uniqueGuestFolders.push(folder);
  }

  const selectedFolderIds = new Set<string>();
  for (const f of uniqueGuestFolders) {
    if (cloudFolderIds.has(f.id)) continue;
    if (
      usedByPlannedLinks.has(f.id) ||
      (!usedByGuestLinks.has(f.id) &&
        !isLegacySeedFolder(f) &&
        !alreadySeededIds.has(f.id))
    ) {
      selectedFolderIds.add(f.id);
    }
  }

  // Include ancestor guest folders of any planned child folder so `parent_id` is never orphaned.
  for (const folderId of [...selectedFolderIds]) {
    const visited = new Set<string>([folderId]);
    let cursor = guestFolderById.get(folderId)?.parent_id ?? null;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      if (cloudFolderIds.has(cursor)) break;
      const ancestor = guestFolderById.get(cursor);
      if (!ancestor) break;
      selectedFolderIds.add(ancestor.id);
      cursor = ancestor.parent_id ?? null;
    }
  }

  const rawPlannedFolders = uniqueGuestFolders.filter((f) =>
    selectedFolderIds.has(f.id)
  );

  // Validate hierarchy across existing cloud + planned guest folders together.
  const sanitizedCombined = sanitizeFolderHierarchy([
    ...cloud.folders,
    ...rawPlannedFolders,
  ]);
  const sanitizedById = new Map(sanitizedCombined.map((f) => [f.id, f]));

  const hasExistingCloudFolders = cloud.folders.length > 0;
  const cloudMaxFolderOrder = hasExistingCloudFolders
    ? cloud.folders.reduce(
        (max, f) => Math.max(max, clampOrderIndex(f.order_index, 0)),
        -1
      )
    : -1;

  // Preserve guest relative order while offsetting merged folders after existing cloud folders.
  const orderedPlanned = rawPlannedFolders
    .map((f, idx) => ({
      folder: sanitizedById.get(f.id) ?? f,
      guestOrder: clampOrderIndex(f.order_index, idx),
      idx,
    }))
    .sort((a, b) =>
      a.guestOrder !== b.guestOrder ? a.guestOrder - b.guestOrder : a.idx - b.idx
    );

  // Keep parents ahead of children when both are newly seeded so batch order is hierarchical.
  const plannedById = new Map(
    orderedPlanned.map((entry) => [entry.folder.id, entry])
  );
  const sortedHierarchical: typeof orderedPlanned = [];
  const emitted = new Set<string>();
  const emitEntry = (entry: (typeof orderedPlanned)[number]) => {
    if (emitted.has(entry.folder.id)) return;
    const parentId = entry.folder.parent_id;
    if (parentId && !emitted.has(parentId)) {
      const parentEntry = plannedById.get(parentId);
      if (parentEntry) emitEntry(parentEntry);
    }
    emitted.add(entry.folder.id);
    sortedHierarchical.push(entry);
  };
  for (const entry of orderedPlanned) {
    emitEntry(entry);
  }

  const folders: Folder[] = sortedHierarchical.map((entry, idx) => ({
    ...entry.folder,
    order_index: hasExistingCloudFolders
      ? clampOrderIndex(cloudMaxFolderOrder + 1 + idx, idx)
      : entry.guestOrder,
  }));

  if (candidateLinks.length === 0) return { folders, links: [] };

  const plannedFolderIds = new Set(folders.map((f) => f.id));
  let fallbackFolderId = folders[0]?.id ?? cloud.folders[0]?.id;
  if (!fallbackFolderId) {
    const fallback = defaultSeedFolder(uid, defaultFolderName);
    folders.push(fallback);
    plannedFolderIds.add(fallback.id);
    fallbackFolderId = fallback.id;
  }

  // Track next available order_index for existing cloud folders so merged links append cleanly.
  const nextCloudLinkOrderByFolder = new Map<string, number>();
  for (const cloudLink of cloud.links) {
    if (!cloudLink.folder_id) continue;
    const prevMax = nextCloudLinkOrderByFolder.get(cloudLink.folder_id) ?? -1;
    nextCloudLinkOrderByFolder.set(
      cloudLink.folder_id,
      Math.max(prevMax, clampOrderIndex(cloudLink.order_index, 0))
    );
  }

  // Group candidate links by resolved target folder so per-folder ordering stays deterministic.
  const linksByTargetFolder = new Map<string, Array<{ link: LinkItem; idx: number }>>();
  candidateLinks.forEach((l, idx) => {
    const resolvedFolderId =
      l.folder_id &&
      (plannedFolderIds.has(l.folder_id) || cloudFolderIds.has(l.folder_id))
        ? l.folder_id
        : fallbackFolderId;
    const bucket = linksByTargetFolder.get(resolvedFolderId) ?? [];
    bucket.push({ link: l, idx });
    linksByTargetFolder.set(resolvedFolderId, bucket);
  });

  const resolvedOrderByLinkId = new Map<string, { folderId: string; orderIndex: number }>();
  for (const [targetFolderId, entries] of linksByTargetFolder.entries()) {
    const isExistingCloudFolder = cloudFolderIds.has(targetFolderId);
    if (isExistingCloudFolder) {
      const sortedEntries = entries
        .slice()
        .sort((a, b) => {
          const ao = clampOrderIndex(a.link.order_index, a.idx);
          const bo = clampOrderIndex(b.link.order_index, b.idx);
          return ao !== bo ? ao - bo : a.idx - b.idx;
        });
      let nextOrder = (nextCloudLinkOrderByFolder.get(targetFolderId) ?? -1) + 1;
      for (const entry of sortedEntries) {
        resolvedOrderByLinkId.set(entry.link.id, {
          folderId: targetFolderId,
          orderIndex: clampOrderIndex(nextOrder, nextOrder),
        });
        nextOrder += 1;
      }
    } else {
      entries.forEach((entry, localIdx) => {
        resolvedOrderByLinkId.set(entry.link.id, {
          folderId: targetFolderId,
          orderIndex: clampOrderIndex(entry.link.order_index, localIdx),
        });
      });
    }
  }

  const links = candidateLinks.map((l, i) => {
    const resolved = resolvedOrderByLinkId.get(l.id);
    return {
      ...l,
      folder_id: resolved?.folderId ?? fallbackFolderId,
      order_index: resolved?.orderIndex ?? clampOrderIndex(l.order_index, i),
    };
  });
  return { folders, links };
}

/** Splits writes into Firestore batch-sized chunks, keeping their order. */
export function chunkWrites<T>(ops: T[], size = 500): T[][] {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError(`chunkWrites: size must be a positive integer, got ${size}`);
  }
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
 * Runs profile upsert in the background while awaiting workspace seeding before subscribing.
 * Returns null only if the session becomes stale before subscribing.
 */
export async function runCloudSyncSetup(
  steps: CloudSyncSetupSteps
): Promise<(() => void) | null> {
  // Profile document is independent of folder/link subcollections; never block initial snapshot load on it.
  void Promise.resolve()
    .then(() => steps.upsertProfile())
    .catch((error) => {
      if (!steps.isStale()) {
        steps.onStepError('profile', error);
      }
    });
  if (steps.isStale()) return null;
  try {
    await steps.seed();
  } catch (error) {
    steps.onStepError('seed', error);
  }
  if (steps.isStale()) return null;
  return steps.subscribe();
}

/**
 * Link ids whose documents must be deleted together with the given folders: visible
 * links plus raw snapshot links (twins hidden by consolidation), without duplicates.
 */
export function cascadeLinkIds(input: {
  folderIds: ReadonlySet<string>;
  visibleLinks: LinkItem[];
  // Raw snapshot links, including twins hidden by consolidation.
  cloudLinks: LinkItem[];
}): string[] {
  const ids = new Set<string>();
  for (const l of [...input.visibleLinks, ...input.cloudLinks]) {
    if (l.folder_id && input.folderIds.has(l.folder_id)) ids.add(l.id);
  }
  return [...ids];
}
