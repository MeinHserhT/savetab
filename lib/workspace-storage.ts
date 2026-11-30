import { Folder, LinkItem } from './types';

/**
 * Browser-side persistence for workspaces (guest = source of truth, signed-in = cache).
 * DOM-free: the Storage is injected so it can be tested with a Map-backed fake.
 */

export const GUEST_WORKSPACE_KEY = 'tabflow_guest_workspace_v1';
// Pre-Step-3 per-user snapshot cache: `<prefix><scope>`. Signed-in cache now uses the Firebase uid as scope.
export const WORKSPACE_CACHE_KEY_PREFIX = 'tabflow_workspace_snapshot_v1:';
const LEGACY_UID_KEY = 'tabflow_uid';
// Legacy guest ids were `usr-` + 12 hex (or ≤14 base36) chars; mapped Firebase uids are longer/mixed case.
const LEGACY_GUEST_UID_PATTERN = /^usr-[a-z0-9]{6,16}$/;

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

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

/**
 * Returns null for invalid JSON or the wrong shape. Any invalid item rejects the whole
 * value (dropping single items would silently delete them on the next save).
 * Extra keys (e.g. legacy `userScope`/`updatedAt`) are ignored.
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
  const foldersOk = folders.every(
    (f) => isObject(f) && typeof f.id === 'string' && typeof f.name === 'string'
  );
  const linksOk = links.every(
    (l) => isObject(l) && typeof l.id === 'string' && typeof l.url === 'string'
  );
  if (!foldersOk || !linksOk) return null;
  return { folders: folders as Folder[], links: links as LinkItem[] };
}

// No timestamp: identical data serializes identically, so unchanged state is never rewritten.
export function serializeWorkspaceData(data: WorkspaceData): string {
  return JSON.stringify({ folders: data.folders, links: data.links });
}

export function loadWorkspace(
  storage: KeyValueStorage,
  key: string,
  now: number = Date.now()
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

  // Corrupt/wrong shape: copy the raw value to a unique key before anything may overwrite it.
  try {
    const base = `${key}.corrupt-${now}`;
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
  data: WorkspaceData
): boolean {
  try {
    storage.setItem(key, serializeWorkspaceData(data));
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads the guest workspace. When the guest key has never been written, adopts once the
 * last local snapshot of the legacy cookie-based guest id (`tabflow_uid`), leaving the
 * legacy keys untouched.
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
