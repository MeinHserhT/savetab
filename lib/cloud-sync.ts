import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
  MAX_ORDER_INDEX,
  MAX_VIDEO_DURATION_LENGTH,
  ORDER_INDEX_STEP,
  TAB_GROUP_COLORS,
  TabGroupColor,
  UserPreferences,
} from './types';
import {
  MAX_FOLDER_NAME_BYTES,
  clampHttpStatus,
  isLegacyMockLink,
  isLegacySeedFolder,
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
  sanitizeOriginalTitle,
  sanitizeVideoDuration,
  toHttpUrlOrEmpty,
  truncateUtf8,
} from './kanban-rules';

// Pure signed-in Firestore sync decisions without Firebase imports,
// since `lib/firebase.ts` initializes the SDK at import time and breaks unit tests.

export const CLOUD_ID_PATTERN = '^[a-zA-Z0-9_\\-]+$';
export const CLOUD_ID_REGEX = new RegExp(CLOUD_ID_PATTERN);
export const MAX_CLOUD_ID_LENGTH = 128;

const RESERVED_CLOUD_ID_REGEX = /^__.*__$/;
let fallbackIdSeq = 0;

/**
 * Normalizes a document ID so it conforms to `firestore.rules` `isValidId(id)`
 * and avoids Firestore-reserved `__.*__` document IDs.
 * Shared by `planWorkspaceSeed` and `lib/firebase.ts` so seed deduplication matches cloud doc IDs.
 */
export function sanitizeCloudId(rawId: string, prefix = 'id'): string {
  const cleaned = (rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, MAX_CLOUD_ID_LENGTH);
  if (!cleaned || !CLOUD_ID_REGEX.test(cleaned)) {
    return `${prefix}-${Date.now()}-${++fallbackIdSeq}`.slice(
      0,
      MAX_CLOUD_ID_LENGTH
    );
  }
  if (RESERVED_CLOUD_ID_REGEX.test(cleaned)) {
    const stripped = cleaned.replace(/^_+|_+$/g, '');
    if (!stripped) {
      return `${prefix}-${Date.now()}-${++fallbackIdSeq}`.slice(
        0,
        MAX_CLOUD_ID_LENGTH
      );
    }
    return `${prefix}-${stripped}`.slice(0, MAX_CLOUD_ID_LENGTH);
  }
  return cleaned;
}

/** Sanitizes cloud-synced user preferences to strictly match `firestore.rules` `isValidUserPreferences`. */
export function sanitizeUserPreferences(raw: unknown): UserPreferences | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const prefs: UserPreferences = {};
  if (rec.theme === 'dark' || rec.theme === 'light') {
    prefs.theme = rec.theme;
  }
  if (rec.cardDensity === 'rich' || rec.cardDensity === 'compact') {
    prefs.cardDensity = rec.cardDensity;
  }
  if (rec.viewMode === 'kanban' || rec.viewMode === 'list') {
    prefs.viewMode = rec.viewMode;
  }
  if (typeof rec.autoTranslateCjk === 'boolean') {
    prefs.autoTranslateCjk = rec.autoTranslateCjk;
  }
  return Object.keys(prefs).length > 0 ? prefs : null;
}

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

function laneUrlDedupKey(folderId: string | null | undefined, url: string): string {
  const urlKey = normalizeLinkUrlKey(url);
  if (!urlKey) return '';
  const folderKey = folderId && folderId.trim() ? folderId.trim() : '__ungrouped__';
  return `${folderKey}::${urlKey}`;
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
  const cloudLaneUrlKeys = new Set(
    links.map((item) => laneUrlDedupKey(item.folder_id, item.url)).filter(Boolean)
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

    const localLaneUrlKey = laneUrlDedupKey(
      effectiveLocalItem.folder_id,
      effectiveLocalItem.url
    );
    if (localLaneUrlKey && cloudLaneUrlKeys.has(localLaneUrlKey)) {
      continue;
    }

    if (
      effectiveLocalItem.folder_id &&
      input.folderIds.size > 0 &&
      input.folderIds.has(effectiveLocalItem.folder_id)
    ) {
      links.push(effectiveLocalItem);
      cloudIds.add(effectiveLocalItem.id);
      if (localLaneUrlKey) cloudLaneUrlKeys.add(localLaneUrlKey);
      if (!input.restoringIds.has(effectiveLocalItem.id)) {
        toRestore.push(effectiveLocalItem);
      }
    }
  }

  return { links, toRestore };
}

export interface WorkspaceSeedPlan {
  folders: Folder[];
  // Links carry their final sanitized id and folder_id.
  links: LinkItem[];
}

interface SeedWorkspace {
  folders: Folder[];
  links: LinkItem[];
}

/** Clamps a sparse numeric `order_index` into `[0, MAX_ORDER_INDEX]`, preserving floats and `0`. */
export function clampOrderIndex(value: unknown, fallback: number): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  const resolved = Number.isFinite(numeric) ? numeric : fallback;
  const safe = Number.isFinite(resolved) ? resolved : 0;
  return Math.max(0, Math.min(MAX_ORDER_INDEX, safe));
}

/** Every folder document field `buildCloudFolderFields` writes (firestore.rules `folderKeys()` minus timestamps). */
export type CloudFolderFieldKey =
  | 'id'
  | 'user_id'
  | 'name'
  | 'parent_id'
  | 'color'
  | 'collapsed'
  | 'pinned'
  | 'order_index';

export const ALLOWED_FOLDER_COLORS = new Set<string>(TAB_GROUP_COLORS);

/** Builds a Firestore folder payload (without timestamps) conforming to `firestore.rules`. */
export function buildCloudFolderFields(
  folder: Pick<
    Folder,
    'name' | 'parent_id' | 'color' | 'collapsed' | 'pinned' | 'order_index'
  >,
  ids: { id: string; userId: string; parentId?: string | null }
): Record<CloudFolderFieldKey, unknown> {
  const rawParent =
    ids.parentId !== undefined ? ids.parentId : (folder.parent_id ?? null);
  const trimmedParent =
    typeof rawParent === 'string' && rawParent.trim() ? rawParent.trim() : null;
  const safeParentId =
    trimmedParent &&
    trimmedParent !== ids.id &&
    trimmedParent.length <= MAX_CLOUD_ID_LENGTH &&
    CLOUD_ID_REGEX.test(trimmedParent) &&
    !RESERVED_CLOUD_ID_REGEX.test(trimmedParent)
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
    pinned: Boolean(folder.pinned),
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
  | 'original_title'
  | 'description'
  | 'image_url'
  | 'favicon'
  | 'status'
  | 'order_index'
  | 'reading_minutes'
  | 'scrape_status'
  | 'http_status'
  | 'pinned'
  | 'channel_name'
  | 'video_duration'
  | 'tags';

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

/** Validates a favicon as a safe root-relative path (non-protocol-relative) or HTTPS URL. */
export function sanitizeFavicon(value: unknown, fallback = ''): string {
  return sanitizeFaviconUrl(value, fallback);
}

/** Trims, UTF-8 byte-truncates, deduplicates, and caps link tags to match `firestore.rules`. */
export function sanitizeTags(tags: unknown): string[] {
  return sanitizeLinkTags(tags);
}

/**
 * Builds a Firestore link payload (without timestamps) conforming to `firestore.rules`.
 * Uses UTF-8 byte truncation on all bounded string fields so Vietnamese/CJK text never fails rule checks.
 */
export function buildCloudLinkFields(
  link: LinkItem,
  ids: { id: string; userId: string; folderId: string }
): Record<CloudLinkFieldKey, unknown> {
  const domain =
    truncateUtf8((link.domain || '').trim(), MAX_LINK_DOMAIN_LENGTH).trim() ||
    'example.com';
  return {
    id: ids.id,
    user_id: ids.userId,
    folder_id: ids.folderId,
    url: toHttpUrlOrEmpty(link.url),
    domain,
    title: sanitizeLinkTitle(link.title || '', domain, MAX_LINK_TITLE_LENGTH) || domain,
    original_title: sanitizeOriginalTitle(link.original_title, MAX_LINK_TITLE_LENGTH),
    description: sanitizeLinkDescription(link.description || '', MAX_LINK_DESCRIPTION_LENGTH),
    image_url: sanitizeImageUrl(link.image_url) ?? '',
    favicon: sanitizeFavicon(link.favicon, '/favicon.ico'),
    status: isLinkStatus(link.status) ? link.status : LinkStatus.UNREAD,
    order_index: clampOrderIndex(link.order_index, 0),
    reading_minutes: clampReadingMinutes(link.reading_minutes),
    scrape_status:
      link.scrape_status === 'degraded' || link.scrape_status === 'manual'
        ? link.scrape_status
        : 'ok',
    http_status: clampHttpStatus(link.http_status),
    pinned: Boolean(link.pinned),
    channel_name: sanitizeChannelName(link.channel_name, MAX_CHANNEL_NAME_LENGTH),
    video_duration: sanitizeVideoDuration(link.video_duration, MAX_VIDEO_DURATION_LENGTH),
    tags: sanitizeTags(link.tags),
  };
}

export type CloudLinkUpdatePatch = Partial<
  Pick<
    LinkItem,
    | 'url'
    | 'domain'
    | 'title'
    | 'original_title'
    | 'description'
    | 'folder_id'
    | 'status'
    | 'order_index'
    | 'channel_name'
    | 'video_duration'
    | 'image_url'
    | 'favicon'
    | 'reading_minutes'
    | 'scrape_status'
    | 'http_status'
    | 'pinned'
    | 'tags'
  >
>;

/**
 * Builds sanitized Firestore update fields (without `updatedAt`) for link patches,
 * supporting validated `url` updates (with derived `domain`), sparse `order_index`,
 * UTF-8 byte truncation, and graceful HTTPS sanitization of `image_url`/`favicon`.
 */
export function buildCloudLinkUpdateFields(
  patch: CloudLinkUpdatePatch,
  resolvedFolderId?: string
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  if (patch.url !== undefined) {
    const safeUrl = toHttpUrlOrEmpty(patch.url);
    if (safeUrl) {
      payload.url = safeUrl;
      if (patch.domain === undefined) {
        try {
          const parsed = new URL(safeUrl);
          payload.domain =
            truncateUtf8(
              parsed.hostname.replace(/^www\./i, ''),
              MAX_LINK_DOMAIN_LENGTH
            ).trim() || 'example.com';
        } catch {
          // Keep existing domain if URL cannot be re-parsed
        }
      }
    }
  }
  if (patch.domain !== undefined) {
    const safeDomain = truncateUtf8(
      patch.domain.trim(),
      MAX_LINK_DOMAIN_LENGTH
    ).trim();
    if (safeDomain) {
      payload.domain = safeDomain;
    }
  }
  if (patch.title !== undefined) {
    payload.title =
      sanitizeLinkTitle(patch.title, 'Saved Tab', MAX_LINK_TITLE_LENGTH) ||
      'Saved Tab';
  }
  if (patch.original_title !== undefined) {
    payload.original_title = sanitizeOriginalTitle(
      patch.original_title,
      MAX_LINK_TITLE_LENGTH
    );
  }
  if (patch.description !== undefined) {
    payload.description = sanitizeLinkDescription(
      patch.description,
      MAX_LINK_DESCRIPTION_LENGTH
    );
  }
  if (resolvedFolderId !== undefined) {
    payload.folder_id = resolvedFolderId;
  } else if (
    typeof patch.folder_id === 'string' &&
    patch.folder_id.trim() &&
    patch.folder_id !== '__ungrouped__'
  ) {
    payload.folder_id = sanitizeCloudId(patch.folder_id, 'fld');
  }
  if (patch.status !== undefined && isLinkStatus(patch.status)) {
    payload.status = patch.status;
  }
  if (patch.order_index !== undefined) {
    payload.order_index = clampOrderIndex(patch.order_index, 0);
  }
  if (patch.channel_name !== undefined) {
    payload.channel_name = sanitizeChannelName(
      patch.channel_name,
      MAX_CHANNEL_NAME_LENGTH
    );
  }
  if (patch.video_duration !== undefined) {
    payload.video_duration = sanitizeVideoDuration(
      patch.video_duration,
      MAX_VIDEO_DURATION_LENGTH
    );
  }
  if (patch.image_url !== undefined) {
    payload.image_url = sanitizeImageUrl(patch.image_url) ?? '';
  }
  if (patch.favicon !== undefined) {
    payload.favicon = sanitizeFavicon(patch.favicon, '');
  }
  if (
    typeof patch.reading_minutes === 'number' &&
    Number.isFinite(patch.reading_minutes)
  ) {
    payload.reading_minutes = clampReadingMinutes(patch.reading_minutes);
  }
  if (
    patch.scrape_status === 'ok' ||
    patch.scrape_status === 'degraded' ||
    patch.scrape_status === 'manual'
  ) {
    payload.scrape_status = patch.scrape_status;
  }
  if (patch.http_status !== undefined) {
    payload.http_status = clampHttpStatus(patch.http_status);
  }
  if (patch.pinned !== undefined) {
    payload.pinned = Boolean(patch.pinned);
  }
  if (patch.tags !== undefined) {
    payload.tags = sanitizeTags(patch.tags);
  }

  return payload;
}

const FIRESTORE_HTTP_URL_REGEX = /^https?:\/\/[^\s]+$/i;

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

/**
 * Preserves an existing stored `url` verbatim when it already satisfies `firestore.rules`
 * `isHttpUrl` (avoiding spurious trailing-slash or host-casing rewrites during doc repair),
 * otherwise normalizes `existingUrl` or falls back to `fallbackUrl`.
 */
export function resolvePreservedCloudUrl(
  existingUrl: unknown,
  fallbackUrl: string
): string {
  if (
    typeof existingUrl === 'string' &&
    FIRESTORE_HTTP_URL_REGEX.test(existingUrl) &&
    utf8ByteLength(existingUrl) <= MAX_LINK_URL_LENGTH &&
    toHttpUrlOrEmpty(existingUrl)
  ) {
    return existingUrl;
  }
  return toHttpUrlOrEmpty(existingUrl) || toHttpUrlOrEmpty(fallbackUrl);
}

/**
 * Builds a complete, schema-compliant Firestore link payload (without timestamps) by merging
 * a sanitized update patch onto an existing mapped link document so legacy fields, null values,
 * or overlong tags are cleaned up while preserving an unchanged valid URL verbatim.
 */
export function buildRepairedCloudLinkFieldsFromPatch(
  existingLink: LinkItem,
  existingRawUrl: unknown,
  patch: CloudLinkUpdatePatch,
  ids: {
    id: string;
    userId: string;
    resolvedFolderId?: string;
    fallbackFolderId: string;
  }
): Record<CloudLinkFieldKey, unknown> {
  const folderId =
    ids.resolvedFolderId ??
    (typeof patch.folder_id === 'string' &&
    patch.folder_id.trim() &&
    patch.folder_id !== '__ungrouped__'
      ? sanitizeCloudId(patch.folder_id, 'fld')
      : typeof existingLink.folder_id === 'string' &&
        existingLink.folder_id.trim() &&
        existingLink.folder_id !== '__ungrouped__'
      ? sanitizeCloudId(existingLink.folder_id, 'fld')
      : sanitizeCloudId(ids.fallbackFolderId, 'fld'));

  const baseFields = buildCloudLinkFields(existingLink, {
    id: ids.id,
    userId: ids.userId,
    folderId,
  });
  const sanitizedPatch = buildCloudLinkUpdateFields(patch, folderId);
  const resolvedUrl =
    typeof sanitizedPatch.url === 'string' && sanitizedPatch.url
      ? sanitizedPatch.url
      : resolvePreservedCloudUrl(existingRawUrl, String(baseFields.url || ''));

  return {
    ...baseFields,
    ...sanitizedPatch,
    id: ids.id,
    user_id: ids.userId,
    folder_id: folderId,
    url: resolvedUrl,
  };
}

export const FALLBACK_SAVED_GROUP_NAME = 'Saved tabs';

export function defaultSeedFolderId(uid: string): string {
  return `fld-${sanitizeCloudId(uid, 'usr').slice(0, 8)}-default`;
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
    order_index: ORDER_INDEX_STEP,
    color: 'blue',
    collapsed: false,
  };
}

/**
 * Plans an idempotent guest-to-cloud merge, comparing sanitized cloud IDs so non-conforming
 * guest IDs never duplicate or collide on re-seed, skipping duplicate URLs and non-http(s) links,
 * preserving folder `parent_id` ancestry, and appending merged orders after existing cloud items.
 */
export function planWorkspaceSeed(
  guest: SeedWorkspace,
  cloud: SeedWorkspace,
  uid: string,
  alreadySeededIds: ReadonlySet<string> = new Set(),
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): WorkspaceSeedPlan {
  const cloudLinkIds = new Set<string>();
  for (const l of cloud.links) {
    cloudLinkIds.add(l.id);
    cloudLinkIds.add(sanitizeCloudId(l.id, 'lnk'));
  }
  const cloudLaneUrlKeys = new Set(
    cloud.links
      .map((l) => laneUrlDedupKey(l.folder_id ? sanitizeCloudId(l.folder_id, 'fld') : null, l.url))
      .filter(Boolean)
  );
  const cloudFolderIds = new Set<string>();
  for (const f of cloud.folders) {
    cloudFolderIds.add(f.id);
    cloudFolderIds.add(sanitizeCloudId(f.id, 'fld'));
  }

  const sanitizedSeededIds = new Set<string>();
  for (const seededId of alreadySeededIds) {
    sanitizedSeededIds.add(seededId);
    if (seededId) {
      sanitizedSeededIds.add(sanitizeCloudId(seededId, 'id'));
    }
  }

  // Normalize guest folders with sanitized IDs first so parent/child and link folder refs align.
  const guestFolderSafeIdByRaw = new Map<string, string>();
  const uniqueGuestFolders: Folder[] = [];
  const guestFolderById = new Map<string, Folder>();
  for (const folder of guest.folders) {
    const safeId = sanitizeCloudId(folder.id, 'fld');
    guestFolderSafeIdByRaw.set(folder.id, safeId);
    if (guestFolderById.has(safeId)) continue;
    const rawParent =
      typeof folder.parent_id === 'string' && folder.parent_id.trim()
        ? folder.parent_id.trim()
        : null;
    const safeParent = rawParent ? sanitizeCloudId(rawParent, 'fld') : null;
    const normalizedFolder: Folder = {
      ...folder,
      id: safeId,
      parent_id: safeParent && safeParent !== safeId ? safeParent : null,
    };
    guestFolderById.set(safeId, normalizedFolder);
    uniqueGuestFolders.push(normalizedFolder);
  }

  const realLinks = guest.links.filter((l) => !isLegacyMockLink(l));
  const seenLinkIds = new Set<string>();
  const seenCandidateLaneUrlKeys = new Set<string>();
  const candidateLinks: LinkItem[] = [];
  const usedByGuestLinks = new Set<string>();

  for (const rawLink of realLinks) {
    const safeFolderId =
      rawLink.folder_id &&
      rawLink.folder_id.trim() &&
      rawLink.folder_id !== '__ungrouped__'
        ? (guestFolderSafeIdByRaw.get(rawLink.folder_id) ??
          sanitizeCloudId(rawLink.folder_id, 'fld'))
        : null;
    if (safeFolderId) {
      usedByGuestLinks.add(safeFolderId);
    }

    const safeLinkId = sanitizeCloudId(rawLink.id, 'lnk');
    if (seenLinkIds.has(safeLinkId)) continue;
    seenLinkIds.add(safeLinkId);

    if (
      cloudLinkIds.has(rawLink.id) ||
      cloudLinkIds.has(safeLinkId) ||
      alreadySeededIds.has(rawLink.id) ||
      sanitizedSeededIds.has(safeLinkId)
    ) {
      continue;
    }
    // The rules accept only http(s) URLs; one such link would fail the whole batch.
    if (!toHttpUrlOrEmpty(rawLink.url)) continue;
    const laneKey = laneUrlDedupKey(safeFolderId, rawLink.url);
    if (
      laneKey &&
      (cloudLaneUrlKeys.has(laneKey) || seenCandidateLaneUrlKeys.has(laneKey))
    ) {
      continue;
    }
    if (laneKey) seenCandidateLaneUrlKeys.add(laneKey);

    candidateLinks.push({
      ...rawLink,
      id: safeLinkId,
      folder_id: safeFolderId,
    });
  }

  const usedByPlannedLinks = new Set(
    candidateLinks.map((l) => l.folder_id).filter((id): id is string => Boolean(id))
  );

  // Track raw guest IDs that map to each sanitized folder ID so alreadySeededIds catches both forms.
  const rawFolderIdsBySafeId = new Map<string, string[]>();
  for (const folder of guest.folders) {
    const safeId = guestFolderSafeIdByRaw.get(folder.id)!;
    const list = rawFolderIdsBySafeId.get(safeId) ?? [];
    list.push(folder.id);
    rawFolderIdsBySafeId.set(safeId, list);
  }

  const isFolderAlreadySeeded = (safeId: string): boolean => {
    if (sanitizedSeededIds.has(safeId)) return true;
    const rawIds = rawFolderIdsBySafeId.get(safeId) ?? [];
    return rawIds.some((rawId) => alreadySeededIds.has(rawId));
  };

  const selectedFolderIds = new Set<string>();
  for (const f of uniqueGuestFolders) {
    if (cloudFolderIds.has(f.id)) continue;
    if (
      usedByPlannedLinks.has(f.id) ||
      (!usedByGuestLinks.has(f.id) &&
        !isLegacySeedFolder(f) &&
        !isFolderAlreadySeeded(f.id))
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
    ...cloud.folders.map((f) => ({ ...f, id: sanitizeCloudId(f.id, 'fld') })),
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
      guestOrder: clampOrderIndex(f.order_index, (idx + 1) * ORDER_INDEX_STEP),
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
      ? clampOrderIndex(
          cloudMaxFolderOrder + (idx + 1) * ORDER_INDEX_STEP,
          (idx + 1) * ORDER_INDEX_STEP
        )
      : entry.guestOrder,
  }));

  if (candidateLinks.length === 0) return { folders, links: [] };

  const plannedFolderIds = new Set(folders.map((f) => f.id));
  const firstCloudFolderId = cloud.folders[0]
    ? sanitizeCloudId(cloud.folders[0].id, 'fld')
    : undefined;
  let fallbackFolderId = folders[0]?.id ?? firstCloudFolderId;
  let createdSyntheticFallback = false;
  if (!fallbackFolderId) {
    const fallback = defaultSeedFolder(uid, defaultFolderName);
    folders.push(fallback);
    plannedFolderIds.add(fallback.id);
    fallbackFolderId = fallback.id;
    createdSyntheticFallback = true;
  }

  // Track next available sparse order_index for existing cloud folders so merged links append cleanly.
  const nextCloudLinkOrderByFolder = new Map<string, number>();
  for (const cloudLink of cloud.links) {
    if (!cloudLink.folder_id) continue;
    const safeCloudFolderId = sanitizeCloudId(cloudLink.folder_id, 'fld');
    const prevMax = nextCloudLinkOrderByFolder.get(safeCloudFolderId) ?? -1;
    nextCloudLinkOrderByFolder.set(
      safeCloudFolderId,
      Math.max(prevMax, clampOrderIndex(cloudLink.order_index, 0))
    );
  }

  // Group candidate links by resolved target folder so per-folder ordering stays deterministic,
  // re-checking lane URL deduplication after fallback resolution so ungrouped/orphan links
  // routed into an existing or shared fallback folder never duplicate cloud links or each other.
  const linksByTargetFolder = new Map<string, Array<{ link: LinkItem; idx: number }>>();
  const seenResolvedLaneUrlKeys = new Set<string>();
  const resolvedCandidateLinks: LinkItem[] = [];
  candidateLinks.forEach((l, idx) => {
    const resolvedFolderId =
      l.folder_id &&
      (plannedFolderIds.has(l.folder_id) || cloudFolderIds.has(l.folder_id))
        ? l.folder_id
        : fallbackFolderId;
    const resolvedLaneKey = laneUrlDedupKey(resolvedFolderId, l.url);
    if (
      resolvedLaneKey &&
      (cloudLaneUrlKeys.has(resolvedLaneKey) ||
        seenResolvedLaneUrlKeys.has(resolvedLaneKey))
    ) {
      return;
    }
    if (resolvedLaneKey) {
      seenResolvedLaneUrlKeys.add(resolvedLaneKey);
    }
    resolvedCandidateLinks.push(l);
    const bucket = linksByTargetFolder.get(resolvedFolderId) ?? [];
    bucket.push({ link: l, idx });
    linksByTargetFolder.set(resolvedFolderId, bucket);
  });

  if (resolvedCandidateLinks.length === 0) {
    if (createdSyntheticFallback) {
      folders.pop();
    }
    return { folders, links: [] };
  }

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
      const baseMax = nextCloudLinkOrderByFolder.get(targetFolderId);
      let nextOrder =
        baseMax !== undefined && baseMax >= 0
          ? baseMax + ORDER_INDEX_STEP
          : ORDER_INDEX_STEP;
      for (const entry of sortedEntries) {
        resolvedOrderByLinkId.set(entry.link.id, {
          folderId: targetFolderId,
          orderIndex: clampOrderIndex(nextOrder, nextOrder),
        });
        nextOrder += ORDER_INDEX_STEP;
      }
    } else {
      entries.forEach((entry, localIdx) => {
        resolvedOrderByLinkId.set(entry.link.id, {
          folderId: targetFolderId,
          orderIndex: clampOrderIndex(
            entry.link.order_index,
            (localIdx + 1) * ORDER_INDEX_STEP
          ),
        });
      });
    }
  }

  const links = resolvedCandidateLinks.map((l, i) => {
    const resolved = resolvedOrderByLinkId.get(l.id);
    return {
      ...l,
      folder_id: resolved?.folderId ?? fallbackFolderId,
      order_index:
        resolved?.orderIndex ??
        clampOrderIndex(l.order_index, (i + 1) * ORDER_INDEX_STEP),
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
  upsertProfile: () => Promise<unknown>;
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
