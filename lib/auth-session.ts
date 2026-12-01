import {
  KeyValueStorage,
  LEGACY_GUEST_UID_PATTERN,
  WORKSPACE_CACHE_KEY_PREFIX,
} from './workspace-storage';

/**
 * Pure auth-session transition & detection rules (no Firebase imports, unit-testable).
 * Only a uid change starts a new workspace session; a repeated call for the same uid just
 * refreshes the user summary, so duplicate auth callbacks never re-seed or re-subscribe.
 */

export const AUTH_SESSION_HINT_KEY = 'tabflow_auth_session_hint_v1';

const FIREBASE_AUTH_USER_PREFIX = 'firebase:authUser:';
const FIREBASE_IDB_NAME = 'firebaseLocalStorageDb';
const FIREBASE_IDB_STORE = 'firebaseLocalStorage';

export interface AuthSessionUser {
  uid: string;
  isAnonymous?: boolean;
}

export type AuthTransition =
  // Same uid: update the user summary only (no new session, no reseed/resubscribe).
  | { kind: 'refresh' }
  // Signed out: the previous user's signed-in cache is removed from this browser.
  | { kind: 'sign-out'; clearCacheUid: string }
  // New uid: start a new session. An anonymous previous workspace is merged into the new one.
  | { kind: 'switch'; clearCacheUid: string | null; carryAnonymousWorkspace: boolean }
  // Still signed out: nothing changes (no new session, session state is kept).
  | { kind: 'noop' };

export function planAuthTransition(
  prev: AuthSessionUser | null,
  next: AuthSessionUser | null
): AuthTransition {
  if (!prev && !next) return { kind: 'noop' };
  if (prev && !next) return { kind: 'sign-out', clearCacheUid: prev.uid };
  if (prev && next && prev.uid === next.uid) return { kind: 'refresh' };
  return {
    kind: 'switch',
    clearCacheUid: prev?.uid ?? null,
    carryAnonymousWorkspace: Boolean(prev?.isAnonymous),
  };
}

function isSignedInWorkspaceCacheKey(key: string): boolean {
  if (!key.startsWith(WORKSPACE_CACHE_KEY_PREFIX)) return false;
  const suffix = key.slice(WORKSPACE_CACHE_KEY_PREFIX.length);
  return suffix.length > 0 && !LEGACY_GUEST_UID_PATTERN.test(suffix);
}

/**
 * Synchronous localStorage check for an active/returning Firebase Auth session.
 * Intentionally ignores `SEEDED_GUEST_IDS_KEY_PREFIX` (which persists after sign-out)
 * and legacy `usr-*` guest snapshot keys.
 */
export function hasSyncAuthSessionHint(
  storage: KeyValueStorage | null | undefined
): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(AUTH_SESSION_HINT_KEY) === '1') {
      return true;
    }
    const len = storage.length;
    for (let i = 0; i < len; i++) {
      const key = storage.key(i);
      if (!key) continue;
      if (key.startsWith(FIREBASE_AUTH_USER_PREFIX)) {
        return true;
      }
      if (isSignedInWorkspaceCacheKey(key)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function setAuthSessionHint(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null | undefined,
  active: boolean
): void {
  if (!storage) return;
  try {
    if (active) {
      storage.setItem(AUTH_SESSION_HINT_KEY, '1');
    } else {
      storage.removeItem(AUTH_SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage write failures (privacy mode / quota)
  }
}

/**
 * Removes orphaned signed-in snapshot cache entries (`tabflow_workspace_snapshot_v1:<firebaseUid>`)
 * once Firebase confirms the browser is signed out, while preserving guest data and legacy
 * `usr-*` guest snapshots (AGENTS.md §2.6).
 */
export function clearStaleSignedInSnapshotCaches(
  storage: Pick<Storage, 'key' | 'length' | 'removeItem'> | null | undefined
): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    const len = storage.length;
    for (let i = 0; i < len; i++) {
      const key = storage.key(i);
      if (key && isSignedInWorkspaceCacheKey(key)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage read/write failures (privacy mode / blocked storage)
  }
}

/**
 * Read-only probe of Firebase Auth's IndexedDB store (`firebaseLocalStorageDb`).
 * Never creates the database for fresh Guests: skips `open()` when `databases()` omits it,
 * and aborts `onupgradeneeded` as a fallback when `databases()` is unavailable.
 */
export function hasIndexedDbAuthSession(
  idb?: IDBFactory,
  timeoutMs = 500
): Promise<boolean> {
  if (!idb || typeof idb.open !== 'function') {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let openedDb: IDBDatabase | null = null;

    const safeClose = (db: IDBDatabase | null) => {
      if (!db) return;
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    };

    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      safeClose(openedDb);
      openedDb = null;
      resolve(result);
    };

    const timer = setTimeout(() => finish(false), Math.max(0, timeoutMs));

    const probeOpen = () => {
      if (settled) return;
      let req: IDBOpenDBRequest;
      try {
        req = idb.open(FIREBASE_IDB_NAME);
      } catch {
        finish(false);
        return;
      }

      let abortedOnUpgrade = false;
      req.onupgradeneeded = () => {
        abortedOnUpgrade = true;
        try {
          req.transaction?.abort();
        } catch {
          // Ignore abort errors
        }
      };
      req.onerror = () => finish(false);
      req.onblocked = () => finish(false);
      req.onsuccess = () => {
        const db = req.result;
        if (settled || abortedOnUpgrade) {
          safeClose(db);
          finish(false);
          return;
        }
        openedDb = db;
        try {
          if (!db.objectStoreNames.contains(FIREBASE_IDB_STORE)) {
            finish(false);
            return;
          }
          const tx = db.transaction(FIREBASE_IDB_STORE, 'readonly');
          const store = tx.objectStore(FIREBASE_IDB_STORE);
          const keysReq = store.getAllKeys();
          keysReq.onsuccess = () => {
            const keys = keysReq.result;
            const found =
              Array.isArray(keys) &&
              keys.some(
                (key) =>
                  typeof key === 'string' &&
                  key.startsWith(FIREBASE_AUTH_USER_PREFIX)
              );
            finish(found);
          };
          keysReq.onerror = () => finish(false);
          tx.onabort = () => finish(false);
          tx.onerror = () => finish(false);
        } catch {
          finish(false);
        }
      };
    };

    if (typeof idb.databases === 'function') {
      try {
        Promise.resolve(idb.databases())
          .then((dbs) => {
            if (settled) return;
            const exists =
              Array.isArray(dbs) &&
              dbs.some((info) => info?.name === FIREBASE_IDB_NAME);
            if (!exists) {
              finish(false);
              return;
            }
            probeOpen();
          })
          .catch(() => finish(false));
      } catch {
        finish(false);
      }
      return;
    }

    probeOpen();
  });
}

export async function detectSavedAuthSession(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (hasSyncAuthSessionHint(window.localStorage)) {
      return true;
    }
  } catch {
    // Storage unavailable; fall through to IndexedDB probe
  }
  try {
    return await hasIndexedDbAuthSession(window.indexedDB);
  } catch {
    return false;
  }
}
