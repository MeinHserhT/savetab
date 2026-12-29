import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_ORDER_INDEX,
  TAB_GROUP_COLORS,
  TabGroupColor,
} from './types';
import {
  clampHttpStatus,
  createRandomSuffix,
  isLinkStatus,
  sanitizeFaviconUrl,
  sanitizeImageUrl,
  sanitizeLinkTags,
  sanitizeOriginalTitle,
  toHttpUrlOrEmpty,
} from './kanban-rules';

/**
 * Browser-side persistence for workspaces (guest = source of truth, signed-in = cache).
 * Primary store is IndexedDB (`tabflow_workspace_db_v1`, store `'workspaces'`) with
 * automatic one-time migration from `localStorage` and a lightweight sync fallback.
 * DOM-free: both Storage and IDBFactory can be injected for deterministic unit testing.
 */

export const GUEST_WORKSPACE_KEY = 'tabflow_guest_workspace_v1';
// Tiny revision ping written to localStorage after guest IDB saves so other tabs reload.
export const GUEST_WORKSPACE_IDB_SYNC_KEY = 'tabflow_guest_workspace_idb_rev_v1';
// Per-user snapshot cache (`<prefix><scope>`); signed-in cache scopes by Firebase uid.
export const WORKSPACE_CACHE_KEY_PREFIX = 'tabflow_workspace_snapshot_v1:';
const LEGACY_UID_KEY = 'tabflow_uid';
// Legacy guest ids were `usr-` + 12 hex (or ≤14 base36) chars; mapped Firebase uids are longer/mixed case.
export const LEGACY_GUEST_UID_PATTERN = /^usr-[a-z0-9]{6,16}$/;

export const WORKSPACE_IDB_NAME = 'tabflow_workspace_db_v1';
export const WORKSPACE_IDB_STORE = 'workspaces';
export const WORKSPACE_IDB_VERSION = 1;
export const MAX_CORRUPT_QUARANTINE_KEYS = 2;
export const MAX_SEEDED_GUEST_IDS = 5000;

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'> &
  Partial<Pick<Storage, 'removeItem'>>;

// Guest link/folder ids already uploaded to a signed-in account: `<prefix><uid>` → JSON string[].
export const SEEDED_GUEST_IDS_KEY_PREFIX = 'tabflow_seeded_guest_ids_v1:';

const ALLOWED_FOLDER_COLORS = new Set<string>(TAB_GROUP_COLORS);
const FALLBACK_EPOCH_ISO = '1970-01-01T00:00:00.000Z';

function getLocalStorageNewerKey(key: string): string {
  return `${key}.ls_newer`;
}

/** A `storage` event for this key (or `null` = `localStorage.clear()`) may change the guest workspace. */
export function isGuestWorkspaceStorageKey(key: string | null): boolean {
  return (
    key === null ||
    key === GUEST_WORKSPACE_KEY ||
    key === GUEST_WORKSPACE_IDB_SYNC_KEY
  );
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

export type WorkspaceMigrationLoad = WorkspaceLoad & {
  source: 'indexeddb' | 'localstorage' | 'none';
  migrated?: boolean;
};

const emptyWorkspace = (): WorkspaceData => ({ folders: [], links: [] });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';
const isString = (value: unknown): value is string => typeof value === 'string';
const isFiniteNonNegNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function isSalvageableFolder(f: unknown): f is Record<string, unknown> {
  return isObject(f) && isNonEmptyString(f.id) && isString(f.name);
}

function isSalvageableLink(l: unknown): l is Record<string, unknown> {
  return (
    isObject(l) &&
    isNonEmptyString(l.id) &&
    isNonEmptyString(l.url) &&
    Boolean(toHttpUrlOrEmpty(l.url, Number.POSITIVE_INFINITY))
  );
}

/** Constructs a clean `Folder` without spreading unknown extra keys; normalizes null optional fields. */
function sanitizeLoadedFolder(raw: Record<string, unknown>, index: number): Folder {
  const id = (raw.id as string).trim();
  const name = (raw.name as string).trim() || 'Untitled Group';
  const rawParent = isNonEmptyString(raw.parent_id) ? raw.parent_id.trim() : null;
  const parent_id = rawParent && rawParent !== id ? rawParent : null;
  const order_index = isFiniteNonNegNumber(raw.order_index)
    ? Math.max(0, Math.min(MAX_ORDER_INDEX, raw.order_index))
    : Math.max(0, Math.min(MAX_ORDER_INDEX, index));
  const user_id = isNonEmptyString(raw.user_id) ? raw.user_id : 'usr-local';
  const color =
    isString(raw.color) && ALLOWED_FOLDER_COLORS.has(raw.color)
      ? (raw.color as TabGroupColor)
      : undefined;

  return {
    id,
    user_id,
    name,
    parent_id,
    order_index,
    ...(color !== undefined ? { color } : {}),
    collapsed: Boolean(raw.collapsed),
    ...(raw.pinned === true ? { pinned: true } : {}),
  };
}

/** Constructs a clean `LinkItem` without spreading unknown extra keys; normalizes null optional fields. */
function sanitizeLoadedLink(raw: Record<string, unknown>, index: number): LinkItem {
  const id = (raw.id as string).trim();
  const url = (raw.url as string).trim();
  const domain = isString(raw.domain) ? raw.domain : '';
  const title = isString(raw.title) && raw.title.trim() ? raw.title : domain || url;
  const original_title = sanitizeOriginalTitle(
    isString(raw.original_title) ? raw.original_title : null
  );
  const tags = sanitizeLinkTags(raw.tags);
  const order_index = isFiniteNonNegNumber(raw.order_index)
    ? Math.max(0, Math.min(MAX_ORDER_INDEX, raw.order_index))
    : Math.max(0, Math.min(MAX_ORDER_INDEX, index));
  const reading_minutes = isFiniteNonNegNumber(raw.reading_minutes)
    ? Math.min(1000, Math.round(raw.reading_minutes))
    : 0;
  const status = isLinkStatus(raw.status) ? raw.status : LinkStatus.UNREAD;
  const scrape_status =
    raw.scrape_status === 'degraded' || raw.scrape_status === 'manual'
      ? raw.scrape_status
      : 'ok';
  const http_status = clampHttpStatus(raw.http_status);
  const created_at = isNonEmptyString(raw.created_at)
    ? raw.created_at
    : isNonEmptyString(raw.updated_at)
    ? raw.updated_at
    : FALLBACK_EPOCH_ISO;
  const updated_at = isNonEmptyString(raw.updated_at)
    ? raw.updated_at
    : created_at;

  return {
    id,
    user_id: isNonEmptyString(raw.user_id) ? raw.user_id : 'usr-local',
    folder_id: isNonEmptyString(raw.folder_id) ? raw.folder_id.trim() : null,
    url,
    domain,
    title,
    ...(original_title ? { original_title } : {}),
    description: isString(raw.description) ? raw.description : '',
    image_url: sanitizeImageUrl(raw.image_url),
    favicon: sanitizeFaviconUrl(raw.favicon, ''),
    status,
    order_index,
    reading_minutes,
    video_duration: isNonEmptyString(raw.video_duration) ? raw.video_duration : null,
    channel_name: isNonEmptyString(raw.channel_name) ? raw.channel_name : null,
    tags,
    scrape_status,
    ...(http_status !== null ? { http_status } : {}),
    ...(raw.pinned === true ? { pinned: true } : {}),
    created_at,
    updated_at,
  };
}

/**
 * Validates and salvages a parsed workspace object per item: strips unknown extra keys,
 * normalizes `null` optional fields, and retains all valid folders/links even when one item is malformed.
 * Returns `null` only if the container shape is invalid or non-empty arrays yield zero salvageable items.
 */
export function sanitizeWorkspaceObject(parsed: unknown): WorkspaceData | null {
  if (!isObject(parsed)) return null;
  const { folders, links } = parsed;
  if (!Array.isArray(folders) || !Array.isArray(links)) return null;

  const salvagedFolders: Folder[] = [];
  for (let i = 0; i < folders.length; i++) {
    const rawFolder = folders[i];
    if (isSalvageableFolder(rawFolder)) {
      salvagedFolders.push(sanitizeLoadedFolder(rawFolder, salvagedFolders.length));
    }
  }

  const salvagedLinks: LinkItem[] = [];
  for (let i = 0; i < links.length; i++) {
    const rawLink = links[i];
    if (isSalvageableLink(rawLink)) {
      salvagedLinks.push(sanitizeLoadedLink(rawLink, salvagedLinks.length));
    }
  }

  const totalRawItems = folders.length + links.length;
  const totalSalvaged = salvagedFolders.length + salvagedLinks.length;
  if (totalRawItems > 0 && totalSalvaged === 0) {
    return null;
  }

  return {
    folders: salvagedFolders,
    links: salvagedLinks,
  };
}

/**
 * Parses workspace JSON with per-item salvage: strips unknown keys, normalizes `null`
 * optional fields, and keeps all valid items if individual records are malformed.
 * Returns `null` for unparseable JSON, wrong top-level shape, or 100% corrupt items.
 */
export function parseWorkspaceData(raw: string): WorkspaceData | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return sanitizeWorkspaceObject(parsed);
}

// No timestamp: identical data serializes identically, so unchanged state is never rewritten.
export function serializeWorkspaceData(data: WorkspaceData): string {
  return JSON.stringify({ folders: data.folders, links: data.links });
}

function parseCorruptKeyOrder(key: string, prefix: string): { ts: number; seq: number; key: string } {
  const suffix = key.slice(prefix.length);
  const match = /^(\d+)(?:-(\d+))?$/.exec(suffix);
  if (!match) return { ts: 0, seq: 0, key };
  return {
    ts: Number(match[1]) || 0,
    seq: match[2] ? Number(match[2]) || 0 : 0,
    key,
  };
}

function pruneCorruptQuarantineKeys(
  storage: KeyValueStorage,
  prefix: string,
  maxKeep: number,
  preserveKey?: string
): void {
  if (typeof storage.removeItem !== 'function') return;
  const matching: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const existingKey = storage.key(i);
    if (existingKey?.startsWith(prefix)) {
      matching.push(existingKey);
    }
  }
  if (matching.length <= maxKeep) return;

  matching.sort((a, b) => {
    const pa = parseCorruptKeyOrder(a, prefix);
    const pb = parseCorruptKeyOrder(b, prefix);
    if (pa.ts !== pb.ts) return pa.ts - pb.ts;
    if (pa.seq !== pb.seq) return pa.seq - pb.seq;
    return pa.key.localeCompare(pb.key);
  });

  const toRemoveCount = matching.length - maxKeep;
  let removed = 0;
  for (const candidate of matching) {
    if (removed >= toRemoveCount) break;
    if (preserveKey && candidate === preserveKey) continue;
    try {
      storage.removeItem(candidate);
      removed += 1;
    } catch {
      // Best-effort cleanup
    }
  }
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
        pruneCorruptQuarantineKeys(storage, prefix, MAX_CORRUPT_QUARANTINE_KEYS, existingKey);
        return { status: 'quarantined', data: emptyWorkspace(), quarantineKey: existingKey };
      }
    }
    // Prune older quarantine snapshots before writing so localStorage quota stays bounded.
    pruneCorruptQuarantineKeys(storage, prefix, Math.max(0, MAX_CORRUPT_QUARANTINE_KEYS - 1));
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

/**
 * Adds ids to the ledger of `uid`, capping the persisted list at `MAX_SEEDED_GUEST_IDS`
 * (keeping the newest entries) so `localStorage` never grows unboundedly.
 */
export function recordSeededGuestIds(
  storage: KeyValueStorage,
  uid: string,
  ids: Iterable<string>
): boolean {
  const merged = loadSeededGuestIds(storage, uid);
  for (const id of ids) {
    if (typeof id === 'string' && id) {
      // Refresh recency when re-recorded so active IDs stay near the tail.
      merged.delete(id);
      merged.add(id);
    }
  }
  const allEntries = [...merged];
  const bounded =
    allEntries.length > MAX_SEEDED_GUEST_IDS
      ? allEntries.slice(allEntries.length - MAX_SEEDED_GUEST_IDS)
      : allEntries;
  const storageKey = `${SEEDED_GUEST_IDS_KEY_PREFIX}${uid}`;
  try {
    storage.setItem(storageKey, JSON.stringify(bounded));
    return true;
  } catch {
    // Under tight quota, retry with a smaller recent window before giving up.
    if (bounded.length > 500) {
      try {
        storage.setItem(storageKey, JSON.stringify(bounded.slice(-500)));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

/**
 * Loads the guest workspace synchronously from `localStorage`, adopting the legacy
 * `tabflow_uid` snapshot once if empty while leaving the legacy keys untouched.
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

function resolveIndexedDB(override?: IDBFactory | null): IDBFactory | null {
  if (override !== undefined) return override;
  if (typeof window === 'undefined') return null;
  try {
    return window.indexedDB ?? null;
  } catch {
    return null;
  }
}

function safeCloseDb(db: IDBDatabase | null): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // Ignore close errors
  }
}

const pooledWorkspaceDbByFactory = new WeakMap<
  IDBFactory,
  Promise<IDBDatabase | null>
>();

function evictPooledWorkspaceDb(
  idbFactory: IDBFactory | null,
  expectedPromise?: Promise<IDBDatabase | null>
): void {
  if (!idbFactory) return;
  if (
    expectedPromise &&
    pooledWorkspaceDbByFactory.get(idbFactory) !== expectedPromise
  ) {
    return;
  }
  pooledWorkspaceDbByFactory.delete(idbFactory);
}

function openWorkspaceDb(
  idbFactory: IDBFactory | null,
  timeoutMs = 2000
): Promise<IDBDatabase | null> {
  if (!idbFactory || typeof idbFactory.open !== 'function') {
    return Promise.resolve(null);
  }
  const cached = pooledWorkspaceDbByFactory.get(idbFactory);
  if (cached) {
    return cached;
  }

  const openPromise: Promise<IDBDatabase | null> = new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        safeCloseDb(db);
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (!db) {
        evictPooledWorkspaceDb(idbFactory, openPromise);
      } else {
        try {
          db.onversionchange = () => {
            evictPooledWorkspaceDb(idbFactory, openPromise);
            safeCloseDb(db);
          };
          db.onclose = () => {
            evictPooledWorkspaceDb(idbFactory, openPromise);
          };
        } catch {
          // Fake/minimal IDB mocks may not support event handler assignment.
        }
      }
      resolve(db);
    };

    const timer = setTimeout(() => finish(null), Math.max(0, timeoutMs));

    try {
      const req = idbFactory.open(WORKSPACE_IDB_NAME, WORKSPACE_IDB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(WORKSPACE_IDB_STORE)) {
            db.createObjectStore(WORKSPACE_IDB_STORE);
          }
        } catch {
          // Handled by onerror/onabort
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });

  pooledWorkspaceDbByFactory.set(idbFactory, openPromise);
  return openPromise;
}

async function openWorkspaceTransaction(
  resolvedIdb: IDBFactory | null,
  mode: IDBTransactionMode
): Promise<{ db: IDBDatabase; tx: IDBTransaction } | { missingStore: true } | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const db = await openWorkspaceDb(resolvedIdb);
    if (!db) return null;
    try {
      if (!db.objectStoreNames.contains(WORKSPACE_IDB_STORE)) {
        return { missingStore: true };
      }
      const tx = db.transaction(WORKSPACE_IDB_STORE, mode);
      return { db, tx };
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
    }
  }
  return null;
}

/** Loads and sanitizes a workspace record from IndexedDB (`tabflow_workspace_db_v1`). */
export async function loadWorkspaceFromIndexedDB(
  key: string,
  idb?: IDBFactory | null
): Promise<WorkspaceData | null> {
  const resolvedIdb = resolveIndexedDB(idb);
  const opened = await openWorkspaceTransaction(resolvedIdb, 'readonly');
  if (!opened || 'missingStore' in opened) return null;
  const { db, tx } = opened;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: WorkspaceData | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      const req = tx.objectStore(WORKSPACE_IDB_STORE).get(key);
      req.onsuccess = () => {
        const value: unknown = req.result;
        if (value === undefined || value === null) {
          finish(null);
          return;
        }
        const parsed =
          typeof value === 'string'
            ? parseWorkspaceData(value)
            : sanitizeWorkspaceObject(value);
        finish(parsed);
      };
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
      tx.onerror = () => finish(null);
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
      finish(null);
    }
  });
}

/** Persists a workspace record to IndexedDB (`tabflow_workspace_db_v1`). */
export async function saveWorkspaceToIndexedDB(
  key: string,
  data: WorkspaceData,
  idb?: IDBFactory | null
): Promise<boolean> {
  const resolvedIdb = resolveIndexedDB(idb);
  const opened = await openWorkspaceTransaction(resolvedIdb, 'readwrite');
  if (!opened || 'missingStore' in opened) return false;
  const { db, tx } = opened;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    try {
      tx.objectStore(WORKSPACE_IDB_STORE).put(
        { folders: data.folders, links: data.links },
        key
      );
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
      finish(false);
    }
  });
}

/** Loads seeded guest IDs mirrored in IndexedDB so localStorage clears never resurrect deleted guest tabs. */
export async function loadSeededGuestIdsFromIndexedDB(
  uid: string,
  idb?: IDBFactory | null
): Promise<Set<string>> {
  const result = new Set<string>();
  const trimmedUid = uid.trim();
  if (!trimmedUid) return result;
  const resolvedIdb = resolveIndexedDB(idb);
  const opened = await openWorkspaceTransaction(resolvedIdb, 'readonly');
  if (!opened || 'missingStore' in opened) return result;
  const { db, tx } = opened;

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    try {
      const req = tx
        .objectStore(WORKSPACE_IDB_STORE)
        .get(`${SEEDED_GUEST_IDS_KEY_PREFIX}${trimmedUid}`);
      req.onsuccess = () => {
        if (Array.isArray(req.result)) {
          for (const item of req.result) {
            if (typeof item === 'string' && item.trim()) {
              result.add(item.trim());
            }
          }
        }
        finish();
      };
      req.onerror = finish;
      tx.onabort = finish;
      tx.onerror = finish;
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
      finish();
    }
  });
}

/** Persists seeded guest IDs into IndexedDB (capped at MAX_SEEDED_GUEST_IDS). */
export async function recordSeededGuestIdsInIndexedDB(
  uid: string,
  ids: Iterable<string>,
  idb?: IDBFactory | null
): Promise<boolean> {
  const trimmedUid = uid.trim();
  if (!trimmedUid) return false;
  const incoming: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && id.trim()) {
      incoming.push(id.trim());
    }
  }
  if (incoming.length === 0) return true;

  const mergedSet = await loadSeededGuestIdsFromIndexedDB(trimmedUid, idb);
  for (const id of incoming) {
    // Refresh recency when re-recorded so active IDs stay near the tail.
    mergedSet.delete(id);
    mergedSet.add(id);
  }
  const merged = [...mergedSet];
  const capped =
    merged.length > MAX_SEEDED_GUEST_IDS
      ? merged.slice(merged.length - MAX_SEEDED_GUEST_IDS)
      : merged;

  const resolvedIdb = resolveIndexedDB(idb);
  const opened = await openWorkspaceTransaction(resolvedIdb, 'readwrite');
  if (!opened || 'missingStore' in opened) return false;
  const { db, tx } = opened;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      tx.objectStore(WORKSPACE_IDB_STORE).put(
        capped,
        `${SEEDED_GUEST_IDS_KEY_PREFIX}${trimmedUid}`
      );
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
      finish(false);
    }
  });
}

interface InFlightMigrationEntry {
  key: string;
  storage: KeyValueStorage | null;
  idb: IDBFactory | null;
  quarantine: boolean;
  isGuest: boolean;
  promise: Promise<WorkspaceMigrationLoad>;
}

const inFlightMigrationLoads: InFlightMigrationEntry[] = [];

function invalidateInFlightMigrations(key: string, idb: IDBFactory | null): void {
  for (let i = inFlightMigrationLoads.length - 1; i >= 0; i--) {
    const entry = inFlightMigrationLoads[i];
    if (entry.key === key && entry.idb === idb) {
      inFlightMigrationLoads.splice(i, 1);
    }
  }
}

function cloneMigrationResult(
  result: WorkspaceMigrationLoad
): WorkspaceMigrationLoad {
  return {
    ...result,
    data: {
      folders: [...result.data.folders],
      links: [...result.data.links],
    },
  };
}

/** Deletes a workspace record from IndexedDB (`tabflow_workspace_db_v1`). */
export async function clearWorkspaceFromIndexedDB(
  key: string,
  idb?: IDBFactory | null
): Promise<boolean> {
  const resolvedIdb = resolveIndexedDB(idb);
  invalidateInFlightMigrations(key, resolvedIdb);
  const opened = await openWorkspaceTransaction(resolvedIdb, 'readwrite');
  if (!opened) return false;
  if ('missingStore' in opened) return true;
  const { db, tx } = opened;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    try {
      tx.objectStore(WORKSPACE_IDB_STORE).delete(key);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
      finish(false);
    }
  });
}

async function canOpenWorkspaceIndexedDB(idb?: IDBFactory | null): Promise<boolean> {
  const db = await openWorkspaceDb(resolveIndexedDB(idb));
  return Boolean(db);
}

/**
 * Dual-layer workspace loader: prefers IndexedDB and performs an automatic one-time
 * migration from `localStorage` into IndexedDB (clearing the bulky `localStorage` key
 * once safely persisted in IDB), falling back to `localStorage` when IDB is unavailable.
 * When `${key}.ls_newer === '1'`, prefers valid `localStorage` data and migrates it into IDB
 * so an earlier fallback/unload write is never overwritten by a stale IndexedDB copy.
 * Coalesces concurrent calls for the same key/storage/IDB so a second caller never observes
 * the post-removal `localStorage` gap before the first caller's IDB write completes.
 */
export async function loadWorkspaceWithMigration(options: {
  key: string;
  storage: KeyValueStorage | null;
  idb?: IDBFactory | null;
  now?: number;
  quarantine?: boolean;
  isGuest?: boolean;
}): Promise<WorkspaceMigrationLoad> {
  const {
    key,
    storage,
    idb,
    now = Date.now(),
    quarantine = true,
    isGuest = false,
  } = options;
  const resolvedIdb = resolveIndexedDB(idb);

  const existing = inFlightMigrationLoads.find(
    (entry) =>
      entry.key === key &&
      entry.storage === storage &&
      entry.idb === resolvedIdb &&
      entry.quarantine === quarantine &&
      entry.isGuest === isGuest
  );
  if (existing) {
    return existing.promise.then(cloneMigrationResult);
  }

  const runLoad = async (): Promise<WorkspaceMigrationLoad> => {
    const lsNewerKey = getLocalStorageNewerKey(key);
    let lsMarkedNewer = false;
    if (storage) {
      try {
        lsMarkedNewer = storage.getItem(lsNewerKey) === '1';
      } catch {
        lsMarkedNewer = false;
      }
    }

    if (lsMarkedNewer && storage) {
      const lsLoad: WorkspaceLoad = isGuest
        ? loadGuestWorkspace(storage, now)
        : loadWorkspace(storage, key, now, { quarantine });
      if (lsLoad.status === 'ok' && lsLoad.raw !== null) {
        const migrated = await saveWorkspaceToIndexedDB(
          key,
          lsLoad.data,
          resolvedIdb
        );
        if (migrated) {
          try {
            storage.removeItem?.(key);
            storage.removeItem?.(lsNewerKey);
          } catch {
            // Ignore cleanup failure
          }
          return {
            status: 'ok',
            data: lsLoad.data,
            raw: serializeWorkspaceData(lsLoad.data),
            source: 'indexeddb',
            migrated: true,
          };
        }
        return {
          ...lsLoad,
          source: 'localstorage',
          migrated: false,
        };
      }
      if (lsLoad.status === 'ok' && lsLoad.raw === null) {
        try {
          storage.removeItem?.(lsNewerKey);
        } catch {
          // Ignore cleanup failure
        }
      }
    }

    const idbData = await loadWorkspaceFromIndexedDB(key, resolvedIdb);
    if (idbData !== null) {
      // Reclaim bulky localStorage copy if it still exists after IDB is populated.
      try {
        storage?.removeItem?.(key);
        storage?.removeItem?.(lsNewerKey);
      } catch {
        // Ignore storage cleanup failure
      }
      return {
        status: 'ok',
        data: idbData,
        raw: serializeWorkspaceData(idbData),
        source: 'indexeddb',
        migrated: false,
      };
    }

    const storageLoad: WorkspaceLoad = storage
      ? isGuest
        ? loadGuestWorkspace(storage, now)
        : loadWorkspace(storage, key, now, { quarantine })
      : { status: 'blocked', data: emptyWorkspace() };

    if (storageLoad.status === 'ok' && storageLoad.raw !== null) {
      const migrated = await saveWorkspaceToIndexedDB(
        key,
        storageLoad.data,
        resolvedIdb
      );
      if (migrated) {
        try {
          storage?.removeItem?.(key);
          storage?.removeItem?.(lsNewerKey);
        } catch {
          // Ignore cleanup failure
        }
        return {
          status: 'ok',
          data: storageLoad.data,
          raw: serializeWorkspaceData(storageLoad.data),
          source: 'indexeddb',
          migrated: true,
        };
      }
      return {
        ...storageLoad,
        source: 'localstorage',
        migrated: false,
      };
    }

    if (storageLoad.status === 'blocked') {
      // If localStorage is blocked/unavailable but IndexedDB is healthy, do not lock the board.
      if (await canOpenWorkspaceIndexedDB(resolvedIdb)) {
        return {
          status: 'ok',
          data: emptyWorkspace(),
          raw: null,
          source: 'indexeddb',
          migrated: false,
        };
      }
      return {
        ...storageLoad,
        source: 'none',
      };
    }

    return {
      ...storageLoad,
      source: storageLoad.status === 'quarantined' ? 'localstorage' : 'none',
    };
  };

  const entry: InFlightMigrationEntry = {
    key,
    storage,
    idb: resolvedIdb,
    quarantine,
    isGuest,
    promise: Promise.resolve({
      status: 'ok',
      data: emptyWorkspace(),
      raw: null,
      source: 'none',
    }),
  };

  const trackedPromise = runLoad().finally(() => {
    const idx = inFlightMigrationLoads.indexOf(entry);
    if (idx !== -1) {
      inFlightMigrationLoads.splice(idx, 1);
    }
  });
  entry.promise = trackedPromise;
  inFlightMigrationLoads.push(entry);

  return trackedPromise.then(cloneMigrationResult);
}

/**
 * Synchronous `localStorage` fallback for `pagehide`/`beforeunload` handlers where async
 * IndexedDB transactions cannot be awaited. Sets `${key}.ls_newer = '1'` so the next
 * `loadWorkspaceWithMigration` prefers this snapshot over a stale IndexedDB copy.
 */
export function saveWorkspaceSyncFallback(
  key: string,
  data: WorkspaceData,
  storage: KeyValueStorage | null,
  options?: { preSerialized?: string; isGuest?: boolean }
): boolean {
  if (!storage) return false;
  for (let i = inFlightMigrationLoads.length - 1; i >= 0; i -= 1) {
    const entry = inFlightMigrationLoads[i];
    if (entry.key === key && entry.storage === storage) {
      inFlightMigrationLoads.splice(i, 1);
    }
  }
  if (!saveWorkspace(storage, key, data, options?.preSerialized)) {
    return false;
  }
  try {
    storage.setItem(getLocalStorageNewerKey(key), '1');
    if (options?.isGuest ?? key === GUEST_WORKSPACE_KEY) {
      storage.setItem(
        GUEST_WORKSPACE_IDB_SYNC_KEY,
        `${Date.now()}-${createRandomSuffix()}`
      );
    }
  } catch {
    // Ignore marker/ping quota errors; workspace payload was already written.
  }
  return true;
}

/**
 * Dual-layer workspace writer: persists to IndexedDB first and clears the bulky
 * `localStorage` key once committed (touching a tiny sync revision ping for guest tabs),
 * falling back to `localStorage` only when IndexedDB is unavailable or fails.
 */
export async function saveWorkspaceWithFallback(options: {
  key: string;
  data: WorkspaceData;
  preSerialized?: string;
  storage: KeyValueStorage | null;
  idb?: IDBFactory | null;
  isGuest?: boolean;
}): Promise<{ ok: boolean; target: 'indexeddb' | 'localstorage' | 'none' }> {
  const { key, data, preSerialized, storage, idb, isGuest = false } = options;
  const resolvedIdb = resolveIndexedDB(idb);
  const lsNewerKey = getLocalStorageNewerKey(key);
  invalidateInFlightMigrations(key, resolvedIdb);

  const savedIdb = await saveWorkspaceToIndexedDB(key, data, resolvedIdb);
  if (savedIdb) {
    try {
      storage?.removeItem?.(key);
      storage?.removeItem?.(lsNewerKey);
      if (isGuest) {
        storage?.setItem(
          GUEST_WORKSPACE_IDB_SYNC_KEY,
          `${Date.now()}-${createRandomSuffix()}`
        );
      }
    } catch {
      // Ignore tiny ping/cleanup errors; IDB commit already succeeded.
    }
    return { ok: true, target: 'indexeddb' };
  }

  if (storage && saveWorkspace(storage, key, data, preSerialized)) {
    try {
      storage.setItem(lsNewerKey, '1');
    } catch {
      // Ignore marker quota failure; payload itself was persisted.
    }
    return { ok: true, target: 'localstorage' };
  }

  return { ok: false, target: 'none' };
}

const PRESERVED_LOCAL_PREF_KEYS = new Set([
  'tabflow_theme_mode',
  'tabflow_language',
]);

/**
 * Removes all local TabFlow workspace, cache, and background keys from `localStorage`
 * while preserving theme and language preferences and unrelated host keys.
 */
export function clearLocalTabFlowStorageKeys(
  storage: KeyValueStorage | null | undefined
): number {
  if (!storage || typeof storage.removeItem !== 'function') return 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (
        key &&
        key.startsWith('tabflow_') &&
        !PRESERVED_LOCAL_PREF_KEYS.has(key)
      ) {
        keysToRemove.push(key);
      }
    }
    let removed = 0;
    for (const key of keysToRemove) {
      try {
        storage.removeItem(key);
        removed += 1;
      } catch {
        // Best-effort cleanup
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

/** Clears every workspace record stored in IndexedDB (`tabflow_workspace_db_v1`). */
export async function clearAllWorkspacesFromIndexedDB(
  idb?: IDBFactory | null
): Promise<boolean> {
  const resolvedIdb = resolveIndexedDB(idb);
  inFlightMigrationLoads.length = 0;
  const opened = await openWorkspaceTransaction(resolvedIdb, 'readwrite');
  if (!opened) return false;
  if ('missingStore' in opened) return true;
  const { db, tx } = opened;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    try {
      tx.objectStore(WORKSPACE_IDB_STORE).clear();
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      evictPooledWorkspaceDb(resolvedIdb);
      safeCloseDb(db);
      finish(false);
    }
  });
}
