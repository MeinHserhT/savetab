import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
  MAX_TAG_LENGTH,
  MAX_VIDEO_DURATION_LENGTH,
} from './types';
import {
  isLegacyMockLink,
  isLegacySeedFolder,
  isLinkStatus,
  normalizeLinkUrlKey,
  toHttpUrlOrEmpty,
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
 * The only links this device may write to Firestore while the cloud does not (or not
 * yet) know them: links it created itself that no snapshot has confirmed yet. A link
 * any snapshot contained and that is now missing was deleted (here or on another
 * device), and a link only known from the cached snapshot may have been deleted while
 * this device was away, so neither is ever (re)created by a restore, drag or update.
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
 * Decides which local links stay visible (and get written to Firestore) when a
 * links snapshot does not contain them. Only links this device created and that no
 * snapshot has confirmed yet qualify: a link missing from the snapshot that was seen
 * before (deleted on another device) or that only came from the cached snapshot is
 * dropped, never re-created.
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

const clampOrderIndex = (value: unknown, fallback: number) =>
  Math.max(0, Math.min(10000, Math.round(Number(value) || fallback)));

/** Every link document field `buildCloudLinkFields` writes (firestore.rules `linkKeys()` minus timestamps). */
export const CLOUD_LINK_KEYS = [
  'id',
  'user_id',
  'folder_id',
  'url',
  'domain',
  'title',
  'description',
  'image_url',
  'favicon',
  'status',
  'order_index',
  'reading_minutes',
  'scrape_status',
  'channel_name',
  'video_duration',
  'tags',
] as const;

const optionalText = (value: unknown, maxLength: number): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : null;

/**
 * The one Firestore link payload (without `createdAt`/`updatedAt`, which each writer adds
 * as `serverTimestamp()`), shaped to pass firestore.rules: http(s)-only `url`/`image_url`
 * (`url` is '' when the link has no http(s) URL, which the rules reject), `favicon` http(s)
 * or a site path, enum status, clamped numbers, capped strings. Never contains `undefined`
 * (setDoc rejects it).
 */
export function buildCloudLinkFields(
  link: LinkItem,
  ids: { id: string; userId: string; folderId: string }
): Record<(typeof CLOUD_LINK_KEYS)[number], unknown> {
  const domain = (link.domain || '').trim().slice(0, MAX_LINK_DOMAIN_LENGTH) || 'example.com';
  const rawFavicon = typeof link.favicon === 'string' ? link.favicon.trim() : '';
  const favicon =
    /^\/\S*$/.test(rawFavicon) && rawFavicon.length <= MAX_LINK_URL_LENGTH
      ? rawFavicon
      : toHttpUrlOrEmpty(rawFavicon) || '/favicon.ico';
  return {
    id: ids.id,
    user_id: ids.userId,
    folder_id: ids.folderId,
    url: toHttpUrlOrEmpty(link.url),
    domain,
    title: (link.title || '').trim().slice(0, MAX_LINK_TITLE_LENGTH) || domain,
    description: (link.description || '').slice(0, MAX_LINK_DESCRIPTION_LENGTH),
    image_url: toHttpUrlOrEmpty(link.image_url),
    favicon,
    status: isLinkStatus(link.status) ? link.status : LinkStatus.UNREAD,
    order_index: clampOrderIndex(link.order_index, 0),
    reading_minutes: Math.max(1, Math.min(1000, Math.round(Number(link.reading_minutes) || 5))),
    scrape_status:
      link.scrape_status === 'degraded' || link.scrape_status === 'manual'
        ? link.scrape_status
        : 'ok',
    channel_name: optionalText(link.channel_name, MAX_CHANNEL_NAME_LENGTH),
    video_duration: optionalText(link.video_duration, MAX_VIDEO_DURATION_LENGTH),
    tags: Array.isArray(link.tags)
      ? link.tags
          .filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
          .map((tag) => tag.trim().slice(0, MAX_TAG_LENGTH))
          .slice(0, MAX_LINK_TAGS)
      : [],
  };
}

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
 * Plans which guest folders/links are uploaded to the signed-in workspace. Merges
 * into a non-empty cloud workspace instead of skipping it:
 * - a guest link is skipped when its id is already in the cloud (reruns are idempotent),
 *   when its URL key is already saved in the cloud (no visible duplicate), or when it was
 *   uploaded by an earlier sign-in (`alreadySeededIds`, so a tab deleted in the cloud is
 *   not re-uploaded from the guest copy), or when its URL is not http(s) (the rules reject
 *   it). Skipping never touches the guest storage.
 * - hidden guest twins whose URL key is new are all uploaded; the snapshot path hides them.
 * - a guest folder is planned when it is not in the cloud and a planned link uses it, or it
 *   is an empty non-legacy folder never seeded before.
 * - a link without a usable folder goes to the first planned folder, else the first
 *   cloud folder, else a default 'Tab đã lưu' folder.
 */
export function planWorkspaceSeed(
  guest: SeedWorkspace,
  cloud: SeedWorkspace,
  uid: string,
  alreadySeededIds: ReadonlySet<string> = new Set()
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
  const seenFolderIds = new Set<string>();
  const folders = guest.folders
    .filter((f) => {
      if (seenFolderIds.has(f.id) || cloudFolderIds.has(f.id)) return false;
      seenFolderIds.add(f.id);
      if (usedByPlannedLinks.has(f.id)) return true;
      return (
        !usedByGuestLinks.has(f.id) &&
        !isLegacySeedFolder(f) &&
        !alreadySeededIds.has(f.id)
      );
    })
    .map((f, i) => ({ ...f, order_index: clampOrderIndex(f.order_index, i) }));

  if (candidateLinks.length === 0) return { folders, links: [] };

  const plannedFolderIds = new Set(folders.map((f) => f.id));
  let fallbackFolderId = folders[0]?.id ?? cloud.folders[0]?.id;
  if (!fallbackFolderId) {
    const fallback = defaultSeedFolder(uid);
    folders.push(fallback);
    fallbackFolderId = fallback.id;
  }

  const links = candidateLinks.map((l, i) => ({
    ...l,
    folder_id:
      l.folder_id &&
      (plannedFolderIds.has(l.folder_id) || cloudFolderIds.has(l.folder_id))
        ? l.folder_id
        : fallbackFolderId,
    order_index: clampOrderIndex(l.order_index, i),
  }));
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
 * Runs profile upsert → guest seeding → snapshot subscription for a signed-in
 * session. A failed profile or seed step is reported and the subscription is still
 * made, so the board always follows the cloud. Returns null only when the session
 * went stale before subscribing.
 */
export async function runCloudSyncSetup(
  steps: CloudSyncSetupSteps
): Promise<(() => void) | null> {
  try {
    await steps.upsertProfile();
  } catch (error) {
    steps.onStepError('profile', error);
  }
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
