import { Folder, LinkItem, LinkStatus } from './types';
import { isLinkStatus } from './kanban-rules';

/**
 * Browser-side persistence for workspaces (guest = source of truth, signed-in = cache).
 * DOM-free: the Storage is injected so it can be tested with a Map-backed fake.
 */

export const GUEST_WORKSPACE_KEY = 'tabflow_guest_workspace_v1';
// Per-user snapshot cache (`<prefix><scope>`); signed-in cache scopes by Firebase uid.
export const WORKSPACE_CACHE_KEY_PREFIX = 'tabflow_workspace_snapshot_v1:';
const LEGACY_UID_KEY = 'tabflow_uid';
// Legacy guest ids were `usr-` + 12 hex (or ≤14 base36) chars; mapped Firebase uids are longer/mixed case.
export const LEGACY_GUEST_UID_PATTERN = /^usr-[a-z0-9]{6,16}$/;

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

// Guest link/folder ids already uploaded to a signed-in account: `<prefix><uid>` → JSON string[].
export const SEEDED_GUEST_IDS_KEY_PREFIX = 'tabflow_seeded_guest_ids_v1:';

/** A `storage` event for this key (or `null` = `localStorage.clear()`) may change the guest workspace. */
export function isGuestWorkspaceStorageKey(key: string | null): boolean {
  return key === null || key === GUEST_WORKSPACE_KEY;
}

export interface WorkspaceData {
  folders: Folder[];
  links: LinkItem[];
}

export type WorkspaceLoad =
  // raw === null → nothing stored yet
  | { status: 'ok'; data: WorkspaceData; raw: string | null }
  // the corrupt value was copied to `quarantineKey`; data is empty and the key may be overwritten
  | { status: 'quarantined'; data: WorkspaceData; quarantineKey: string }
  // storage unreadable or the corrupt value could not be preserved: data is empty, never write this key
  | { status: 'blocked'; data: WorkspaceData };

const emptyWorkspace = (): WorkspaceData => ({ folders: [], links: [] });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isString = (value: unknown) => typeof value === 'string';
const isStringOrNull = (value: unknown) => value === null || typeof value === 'string';
const isNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
// Optional fields may be absent, but a present value must have the right type.
const optional = (value: unknown, check: (v: unknown) => boolean) =>
  value === undefined || check(value);

const isValidFolder = (f: unknown): f is Record<string, unknown> =>
  isObject(f) &&
  isString(f.id) &&
  isString(f.name) &&
  optional(f.user_id, isString) &&
  optional(f.parent_id, isStringOrNull) &&
  optional(f.order_index, isNumber);

const isValidLink = (l: unknown): l is Record<string, unknown> =>
  isObject(l) &&
  isString(l.id) &&
  isString(l.url) &&
  isString(l.created_at) &&
  optional(l.folder_id, isStringOrNull) &&
  optional(l.order_index, isNumber) &&
  optional(l.reading_minutes, isNumber) &&
  optional(l.tags, Array.isArray) &&
  ['user_id', 'domain', 'title', 'description', 'favicon', 'updated_at'].every((k) =>
    optional(l[k], isString)
  ) &&
  ['image_url', 'video_duration', 'channel_name'].every((k) =>
    optional(l[k], isStringOrNull)
  );

function sanitizeLoadedFolder(raw: Record<string, unknown>, index: number): Folder {
  const id = raw.id as string;
  const rawParent =
    typeof raw.parent_id === 'string' && raw.parent_id.trim()
      ? raw.parent_id.trim()
      : null;
  const parent_id = rawParent && rawParent !== id ? rawParent : null;
  const order_index = isNumber(raw.order_index) ? (raw.order_index as number) : index;
  const user_id = isString(raw.user_id) ? (raw.user_id as string) : 'usr-local';
  return {
    ...(raw as unknown as Folder),
    id,
    user_id,
    name: raw.name as string,
    parent_id,
    order_index,
  };
}

function sanitizeLoadedLink(raw: Record<string, unknown>, index: number): LinkItem {
  const url = raw.url as string;
  const domain = isString(raw.domain) ? (raw.domain as string) : '';
  const title = isString(raw.title) ? (raw.title as string) : domain || url;
  const rawTags = Array.isArray(raw.tags) ? raw.tags : [];
  const tags = rawTags
    .filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
    .map((tag) => tag.trim());
  const order_index = isNumber(raw.order_index) ? (raw.order_index as number) : index;
  const reading_minutes = isNumber(raw.reading_minutes)
    ? (raw.reading_minutes as number)
    : 0;
  const status = isLinkStatus(raw.status) ? raw.status : LinkStatus.UNREAD;
  const scrape_status =
    raw.scrape_status === 'degraded' || raw.scrape_status === 'manual'
      ? raw.scrape_status
      : 'ok';

  return {
    ...(raw as unknown as LinkItem),
    id: raw.id as string,
    user_id: isString(raw.user_id) ? (raw.user_id as string) : 'usr-local',
    folder_id: isString(raw.folder_id) ? (raw.folder_id as string) : null,
    url,
    domain,
    title,
    description: isString(raw.description) ? (raw.description as string) : '',
    image_url: isString(raw.image_url) ? (raw.image_url as string) : null,
    favicon: isString(raw.favicon) ? (raw.favicon as string) : '',
    status,
    order_index,
    reading_minutes,
    tags,
    scrape_status,
    created_at: raw.created_at as string,
    updated_at: isString(raw.updated_at)
      ? (raw.updated_at as string)
      : (raw.created_at as string),
  };
}

/**
 * Parses workspace JSON, rejecting the entire payload if any item has wrong-typed fields (so saves never silently drop data),
 * while normalizing absent optional fields (`title`, `order_index`, `tags[]`, `parent_id`) to safe runtime values.
 */
export function parseWorkspaceData(raw: string): WorkspaceData | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(parsed)) return null;
  const { folders, links } = parsed;
  if (!Array.isArray(folders) || !Array.isArray(links)) return null;
  if (!folders.every(isValidFolder) || !links.every(isValidLink)) return null;
  return {
    folders: folders.map((f, idx) => sanitizeLoadedFolder(f, idx)),
    links: links.map((l, idx) => sanitizeLoadedLink(l, idx)),
  };
}

// No timestamp: identical data serializes identically, so unchanged state is never rewritten.
export function serializeWorkspaceData(data: WorkspaceData): string {
  return JSON.stringify({ folders: data.folders, links: data.links });
}

/**
 * `quarantine: false` is for caches that can be rebuilt (the signed-in snapshot): invalid
 * data is ignored (empty, `raw: null`) instead of being copied to a `.corrupt-` key.
 */
export function loadWorkspace(
  storage: KeyValueStorage,
  key: string,
  now: number = Date.now(),
  { quarantine = true }: { quarantine?: boolean } = {}
): WorkspaceLoad {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { status: 'blocked', data: emptyWorkspace() };
  }
  if (raw === null) {
    return { status: 'ok', data: emptyWorkspace(), raw: null };
  }
  const data = parseWorkspaceData(raw);
  if (data) {
    return { status: 'ok', data, raw };
  }
  if (!quarantine) {
    return { status: 'ok', data: emptyWorkspace(), raw: null };
  }

  // Corrupt/wrong shape: copy the raw value to a unique key before anything may overwrite it.
  try {
    // A still-corrupt key is reloaded on every page load/sign-in/storage event: reuse an
    // existing identical copy instead of filling the quota with duplicates.
    const prefix = `${key}.corrupt-`;
    for (let i = 0; i < storage.length; i++) {
      const existingKey = storage.key(i);
      if (existingKey?.startsWith(prefix) && storage.getItem(existingKey) === raw) {
        return { status: 'quarantined', data: emptyWorkspace(), quarantineKey: existingKey };
      }
    }
    const base = `${prefix}${now}`;
    let quarantineKey = base;
    for (let n = 1; storage.getItem(quarantineKey) !== null; n++) {
      quarantineKey = `${base}-${n}`;
    }
    storage.setItem(quarantineKey, raw);
    return { status: 'quarantined', data: emptyWorkspace(), quarantineKey };
  } catch {
    return { status: 'blocked', data: emptyWorkspace() };
  }
}

/** Returns false (old value untouched) on quota/security errors. */
export function saveWorkspace(
  storage: KeyValueStorage,
  key: string,
  data: WorkspaceData,
  preSerialized?: string
): boolean {
  try {
    storage.setItem(key, preSerialized ?? serializeWorkspaceData(data));
    return true;
  } catch {
    return false;
  }
}

/** Guest ids already uploaded to `uid`; unreadable or invalid data counts as none. */
export function loadSeededGuestIds(storage: KeyValueStorage, uid: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(`${SEEDED_GUEST_IDS_KEY_PREFIX}${uid}`) ?? '[]'
    );
    return new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    );
  } catch {
    return new Set();
  }
}

/** Adds ids to the ledger of `uid`; returns false on quota/security errors. */
export function recordSeededGuestIds(
  storage: KeyValueStorage,
  uid: string,
  ids: Iterable<string>
): boolean {
  const merged = loadSeededGuestIds(storage, uid);
  for (const id of ids) merged.add(id);
  try {
    storage.setItem(`${SEEDED_GUEST_IDS_KEY_PREFIX}${uid}`, JSON.stringify([...merged]));
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads the guest workspace, adopting the legacy `tabflow_uid` snapshot once if empty
 * while leaving the legacy keys untouched.
 */
export function loadGuestWorkspace(
  storage: KeyValueStorage,
  now: number = Date.now()
): WorkspaceLoad {
  const load = loadWorkspace(storage, GUEST_WORKSPACE_KEY, now);
  if (load.status !== 'ok' || load.raw !== null) return load;

  let legacyUid: string | null = null;
  try {
    legacyUid = storage.getItem(LEGACY_UID_KEY)?.trim() ?? null;
  } catch {
    return load;
  }
  if (!legacyUid || !LEGACY_GUEST_UID_PATTERN.test(legacyUid)) return load;

  let legacyRaw: string | null = null;
  try {
    legacyRaw = storage.getItem(`${WORKSPACE_CACHE_KEY_PREFIX}${legacyUid}`);
  } catch {
    return load;
  }
  const legacy = legacyRaw === null ? null : parseWorkspaceData(legacyRaw);
  if (!legacy) return load;

  saveWorkspace(storage, GUEST_WORKSPACE_KEY, legacy);
  return { status: 'ok', data: legacy, raw: serializeWorkspaceData(legacy) };
}
