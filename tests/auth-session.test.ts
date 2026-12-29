import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_SESSION_HINT_KEY,
  clearStaleSignedInSnapshotCaches,
  hasIndexedDbAuthSession,
  hasSyncAuthSessionHint,
  planAuthTransition,
  setAuthSessionHint,
} from '../lib/auth-session';
import { authErrorCode, mapAuthError } from '../lib/auth-helpers';
import { VI_TRANSLATIONS } from '../lib/i18n';
import {
  GUEST_WORKSPACE_KEY,
  KeyValueStorage,
  SEEDED_GUEST_IDS_KEY_PREFIX,
  WORKSPACE_CACHE_KEY_PREFIX,
} from '../lib/workspace-storage';

function createMemoryStorage(
  initial: Record<string, string> = {}
): KeyValueStorage & { removeItem: (key: string) => void; keys: () => string[] } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    keys() {
      return Array.from(map.keys());
    },
  };
}

interface FakeAuthIdbOptions {
  databases?: () => unknown;
  omitDatabasesMethod?: boolean;
  keys?: unknown[];
  missingStore?: boolean;
  triggerUpgrade?: boolean;
  failOpen?: boolean;
  blockOpen?: boolean;
  hangOpen?: boolean;
}

function createFakeAuthIdb(options: FakeAuthIdbOptions = {}): {
  idb: IDBFactory;
  getOpenCount: () => number;
  wasUpgradeAborted: () => boolean;
  wasClosed: () => boolean;
} {
  let openCount = 0;
  let upgradeAborted = false;
  let closed = false;

  const factory: Record<string, unknown> = {
    open() {
      openCount += 1;
      const req: Record<string, unknown> = {
        result: null,
        transaction: {
          abort() {
            upgradeAborted = true;
          },
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      if (options.hangOpen) {
        return req;
      }
      queueMicrotask(() => {
        if (options.failOpen) {
          (req.onerror as (() => void) | null)?.();
          return;
        }
        if (options.blockOpen) {
          (req.onblocked as (() => void) | null)?.();
          return;
        }
        const db = {
          objectStoreNames: {
            contains(storeName: string) {
              return !options.missingStore && storeName === 'firebaseLocalStorage';
            },
          },
          transaction() {
            return {
              onabort: null,
              onerror: null,
              objectStore() {
                return {
                  getAllKeys() {
                    const keysReq: Record<string, unknown> = {
                      result: options.keys ?? [],
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      (keysReq.onsuccess as (() => void) | null)?.();
                    });
                    return keysReq;
                  },
                };
              },
            };
          },
          close() {
            closed = true;
          },
        };
        req.result = db;
        if (options.triggerUpgrade) {
          (req.onupgradeneeded as (() => void) | null)?.();
        }
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
  };

  if (!options.omitDatabasesMethod && options.databases) {
    factory.databases = options.databases;
  }

  return {
    idb: factory as unknown as IDBFactory,
    getOpenCount: () => openCount,
    wasUpgradeAborted: () => upgradeAborted,
    wasClosed: () => closed,
  };
}

describe('planAuthTransition', () => {
  it('returns noop when staying signed out and refresh when uid is unchanged', () => {
    assert.deepEqual(planAuthTransition(null, null), { kind: 'noop' });
    assert.deepEqual(
      planAuthTransition({ uid: 'u-1', isAnonymous: true }, { uid: 'u-1', isAnonymous: false }),
      { kind: 'refresh' }
    );
  });

  it('returns sign-out clearing previous uid cache when leaving a signed-in user', () => {
    assert.deepEqual(planAuthTransition({ uid: 'u-signed-in' }, null), {
      kind: 'sign-out',
      clearCacheUid: 'u-signed-in',
    });
  });

  it('returns switch and carries anonymous workspace only when leaving an anonymous account', () => {
    assert.deepEqual(planAuthTransition(null, { uid: 'u-new' }), {
      kind: 'switch',
      clearCacheUid: null,
      carryAnonymousWorkspace: false,
    });
    assert.deepEqual(
      planAuthTransition({ uid: 'u-anon', isAnonymous: true }, { uid: 'u-google', isAnonymous: false }),
      {
        kind: 'switch',
        clearCacheUid: 'u-anon',
        carryAnonymousWorkspace: true,
      }
    );
    assert.deepEqual(
      planAuthTransition({ uid: 'u-a', isAnonymous: false }, { uid: 'u-b', isAnonymous: false }),
      {
        kind: 'switch',
        clearCacheUid: 'u-a',
        carryAnonymousWorkspace: false,
      }
    );
  });
});

describe('hasSyncAuthSessionHint, setAuthSessionHint & clearStaleSignedInSnapshotCaches', () => {
  it('returns false for missing, empty, or unreadable storage', () => {
    assert.equal(hasSyncAuthSessionHint(null), false);
    assert.equal(hasSyncAuthSessionHint(undefined), false);
    assert.equal(hasSyncAuthSessionHint(createMemoryStorage()), false);

    const throwingStorage = {
      get length() {
        throw new Error('SecurityError');
      },
      key() {
        throw new Error('SecurityError');
      },
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {},
    } as unknown as KeyValueStorage;
    assert.equal(hasSyncAuthSessionHint(throwingStorage), false);
  });

  it('detects explicit hint key, Firebase authUser key, and signed-in snapshot keys', () => {
    const withHint = createMemoryStorage();
    setAuthSessionHint(withHint, true);
    assert.equal(withHint.getItem(AUTH_SESSION_HINT_KEY), '1');
    assert.equal(hasSyncAuthSessionHint(withHint), true);
    setAuthSessionHint(withHint, false);
    assert.equal(hasSyncAuthSessionHint(withHint), false);

    const withFirebaseKey = createMemoryStorage({
      'firebase:authUser:AIzaTestKey:[DEFAULT]': '{"uid":"abc"}',
    });
    assert.equal(hasSyncAuthSessionHint(withFirebaseKey), true);

    const withSignedInCache = createMemoryStorage({
      [`${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidMixedCase123456`]: '{}',
    });
    assert.equal(hasSyncAuthSessionHint(withSignedInCache), true);
  });

  it('ignores guest keys, seeded-guest ledgers, and legacy usr-* snapshots, and only clears signed-in caches', () => {
    const legacyGuestKey = `${WORKSPACE_CACHE_KEY_PREFIX}usr-abcdef123456`;
    const seededLedgerKey = `${SEEDED_GUEST_IDS_KEY_PREFIX}FirebaseUidMixedCase123456`;
    const signedInKey = `${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidMixedCase123456`;

    const guestOnly = createMemoryStorage({
      [GUEST_WORKSPACE_KEY]: '{"folders":[],"links":[]}',
      [legacyGuestKey]: '{"folders":[],"links":[]}',
      [seededLedgerKey]: '["lnk-1"]',
    });
    assert.equal(hasSyncAuthSessionHint(guestOnly), false);

    const mixed = createMemoryStorage({
      [GUEST_WORKSPACE_KEY]: '{}',
      [legacyGuestKey]: '{}',
      [seededLedgerKey]: '[]',
      [signedInKey]: '{}',
    });
    assert.equal(hasSyncAuthSessionHint(mixed), true);
    clearStaleSignedInSnapshotCaches(mixed);
    assert.equal(hasSyncAuthSessionHint(mixed), false);
    assert.deepEqual(mixed.keys().sort(), [
      GUEST_WORKSPACE_KEY,
      seededLedgerKey,
      legacyGuestKey,
    ].sort());
  });
});

describe('hasIndexedDbAuthSession', () => {
  it('returns false when IndexedDB is unavailable', async () => {
    assert.equal(await hasIndexedDbAuthSession(undefined, 200), false);
  });

  it('skips open() when databases() reports firebaseLocalStorageDb does not exist', async () => {
    const fake = createFakeAuthIdb({
      databases: () => Promise.resolve([{ name: 'tabflow_workspace_db_v1', version: 1 }]),
      keys: ['firebase:authUser:apiKey:[DEFAULT]'],
    });
    assert.equal(await hasIndexedDbAuthSession(fake.idb, 500), false);
    assert.equal(fake.getOpenCount(), 0);
  });

  it('detects saved Firebase auth keys when firebaseLocalStorageDb is listed', async () => {
    const withUser = createFakeAuthIdb({
      databases: () => Promise.resolve([{ name: 'firebaseLocalStorageDb', version: 1 }]),
      keys: ['firebase:authUser:apiKey:[DEFAULT]'],
    });
    assert.equal(await hasIndexedDbAuthSession(withUser.idb, 500), true);
    assert.equal(withUser.getOpenCount(), 1);
    assert.equal(withUser.wasClosed(), true);

    const emptyStore = createFakeAuthIdb({
      databases: () => Promise.resolve([{ name: 'firebaseLocalStorageDb', version: 1 }]),
      keys: ['firebase:heartbeat:other'],
    });
    assert.equal(await hasIndexedDbAuthSession(emptyStore.idb, 500), false);
    assert.equal(emptyStore.getOpenCount(), 1);
  });

  it('falls through to probeOpen() when indexedDB.databases() rejects, throws, or returns a non-array', async () => {
    const rejecting = createFakeAuthIdb({
      databases: () => Promise.reject(new Error('databases() rejected')),
      keys: ['firebase:authUser:apiKey:[DEFAULT]'],
    });
    assert.equal(await hasIndexedDbAuthSession(rejecting.idb, 500), true);
    assert.equal(rejecting.getOpenCount(), 1);

    const throwing = createFakeAuthIdb({
      databases: () => {
        throw new Error('SecurityError');
      },
      keys: ['firebase:authUser:apiKey:[DEFAULT]'],
    });
    assert.equal(await hasIndexedDbAuthSession(throwing.idb, 500), true);
    assert.equal(throwing.getOpenCount(), 1);

    const nonArray = createFakeAuthIdb({
      databases: () => Promise.resolve(null),
      keys: ['firebase:authUser:apiKey:[DEFAULT]'],
    });
    assert.equal(await hasIndexedDbAuthSession(nonArray.idb, 500), true);
    assert.equal(nonArray.getOpenCount(), 1);
  });

  it('probes directly when databases() is absent and aborts onupgradeneeded without creating a new DB', async () => {
    const freshGuest = createFakeAuthIdb({
      omitDatabasesMethod: true,
      triggerUpgrade: true,
      keys: ['firebase:authUser:apiKey:[DEFAULT]'],
    });
    assert.equal(await hasIndexedDbAuthSession(freshGuest.idb, 500), false);
    assert.equal(freshGuest.getOpenCount(), 1);
    assert.equal(freshGuest.wasUpgradeAborted(), true);
  });

  it('returns false cleanly on open error, blocked open, or timeout', async () => {
    const errored = createFakeAuthIdb({ omitDatabasesMethod: true, failOpen: true });
    assert.equal(await hasIndexedDbAuthSession(errored.idb, 500), false);

    const blocked = createFakeAuthIdb({ omitDatabasesMethod: true, blockOpen: true });
    assert.equal(await hasIndexedDbAuthSession(blocked.idb, 500), false);

    const timedOut = createFakeAuthIdb({ omitDatabasesMethod: true, hangOpen: true });
    assert.equal(await hasIndexedDbAuthSession(timedOut.idb, 20), false);
  });
});

describe('authErrorCode & mapAuthError', () => {
  it('returns empty string for missing or non-string error codes instead of String(undefined)', () => {
    assert.equal(authErrorCode(null), '');
    assert.equal(authErrorCode(undefined), '');
    assert.equal(authErrorCode({}), '');
    assert.equal(authErrorCode({ code: undefined }), '');
    assert.equal(authErrorCode({ code: 403 }), '');
    assert.equal(authErrorCode({ code: 'auth/invalid-email' }), 'auth/invalid-email');
  });

  it('maps auth/credential-already-in-use to errEmailInUse for anonymous-link upgrades', () => {
    assert.equal(
      mapAuthError(
        { code: 'auth/credential-already-in-use' },
        VI_TRANSLATIONS.auth,
        'fallback'
      ),
      VI_TRANSLATIONS.auth.errEmailInUse
    );
    assert.equal(
      mapAuthError(
        { code: 'auth/email-already-in-use' },
        VI_TRANSLATIONS.auth,
        'fallback'
      ),
      VI_TRANSLATIONS.auth.errEmailInUse
    );
  });
});

