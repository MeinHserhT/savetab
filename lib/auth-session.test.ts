import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_SESSION_HINT_KEY,
  clearStaleSignedInSnapshotCaches,
  hasIndexedDbAuthSession,
  hasSyncAuthSessionHint,
  planAuthTransition,
  setAuthSessionHint,
} from './auth-session';
import {
  GUEST_WORKSPACE_KEY,
  KeyValueStorage,
  SEEDED_GUEST_IDS_KEY_PREFIX,
  WORKSPACE_CACHE_KEY_PREFIX,
} from './workspace-storage';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const storage: KeyValueStorage & Pick<Storage, 'removeItem'> = {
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
  };
  return { storage, map };
}

test('same uid only refreshes the user summary', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a' }, { uid: 'a' }), { kind: 'refresh' });
  assert.deepEqual(
    planAuthTransition({ uid: 'a', isAnonymous: true }, { uid: 'a', isAnonymous: false }),
    { kind: 'refresh' }
  );
});

test('signing out clears the previous user cache', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a' }, null), {
    kind: 'sign-out',
    clearCacheUid: 'a',
  });
});

test('signing in from the guest board starts a session without clearing any cache', () => {
  assert.deepEqual(planAuthTransition(null, { uid: 'b' }), {
    kind: 'switch',
    clearCacheUid: null,
    carryAnonymousWorkspace: false,
  });
});

test('switching away from an anonymous user carries its workspace and clears its cache', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a', isAnonymous: true }, { uid: 'b' }), {
    kind: 'switch',
    clearCacheUid: 'a',
    carryAnonymousWorkspace: true,
  });
});

test('switching between two regular accounts clears the old cache without merging', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a' }, { uid: 'b' }), {
    kind: 'switch',
    clearCacheUid: 'a',
    carryAnonymousWorkspace: false,
  });
});

test('still signed out is a no-op', () => {
  assert.deepEqual(planAuthTransition(null, null), { kind: 'noop' });
});

test('hasSyncAuthSessionHint returns false for fresh guest and null storage', () => {
  assert.equal(hasSyncAuthSessionHint(null), false);
  assert.equal(hasSyncAuthSessionHint(undefined), false);
  const { storage } = createMemoryStorage({
    [GUEST_WORKSPACE_KEY]: '{"folders":[],"links":[]}',
    tabflow_theme: 'dark',
  });
  assert.equal(hasSyncAuthSessionHint(storage), false);
});

test('hasSyncAuthSessionHint ignores legacy usr-* guest snapshots and seeded-ids ledgers', () => {
  const { storage } = createMemoryStorage({
    [`${WORKSPACE_CACHE_KEY_PREFIX}usr-abc123def456`]: '{"folders":[],"links":[]}',
    [`${SEEDED_GUEST_IDS_KEY_PREFIX}FirebaseUidLong123456789`]: '["lnk-1"]',
  });
  assert.equal(hasSyncAuthSessionHint(storage), false);
});

test('hasSyncAuthSessionHint detects explicit hint, firebase:authUser:*, and signed-in cache', () => {
  assert.equal(
    hasSyncAuthSessionHint(createMemoryStorage({ [AUTH_SESSION_HINT_KEY]: '1' }).storage),
    true
  );
  assert.equal(
    hasSyncAuthSessionHint(
      createMemoryStorage({ 'firebase:authUser:AIzaSyFake:[DEFAULT]': '{}' }).storage
    ),
    true
  );
  assert.equal(
    hasSyncAuthSessionHint(
      createMemoryStorage({
        [`${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidMixedCase99`]: '{"folders":[],"links":[]}',
      }).storage
    ),
    true
  );
});

test('hasSyncAuthSessionHint and setAuthSessionHint safely handle throwing storage', () => {
  const throwingStorage = {
    get length(): number {
      throw new Error('blocked');
    },
    key(): string | null {
      throw new Error('blocked');
    },
    getItem(): string | null {
      throw new Error('blocked');
    },
    setItem(): void {
      throw new Error('quota');
    },
    removeItem(): void {
      throw new Error('blocked');
    },
  };
  assert.equal(hasSyncAuthSessionHint(throwingStorage), false);
  assert.doesNotThrow(() => setAuthSessionHint(throwingStorage, true));
  assert.doesNotThrow(() => setAuthSessionHint(throwingStorage, false));

  const { storage, map } = createMemoryStorage();
  setAuthSessionHint(storage, true);
  assert.equal(map.get(AUTH_SESSION_HINT_KEY), '1');
  assert.equal(hasSyncAuthSessionHint(storage), true);
  setAuthSessionHint(storage, false);
  assert.equal(map.has(AUTH_SESSION_HINT_KEY), false);
  assert.equal(hasSyncAuthSessionHint(storage), false);
});

test('clearStaleSignedInSnapshotCaches removes signed-in caches and preserves guest, legacy, ledger, empty-suffix, and unrelated keys', () => {
  const { storage, map } = createMemoryStorage({
    [`${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidOne111`]: '{"folders":[],"links":[]}',
    [`${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidTwo222`]: '{"folders":[],"links":[]}',
    [GUEST_WORKSPACE_KEY]: '{"folders":[],"links":[{"id":"g1"}]}',
    [`${WORKSPACE_CACHE_KEY_PREFIX}usr-abc123def456`]: '{"folders":[],"links":[{"id":"l1"}]}',
    [`${SEEDED_GUEST_IDS_KEY_PREFIX}FirebaseUidOne111`]: '["g1"]',
    [WORKSPACE_CACHE_KEY_PREFIX]: 'empty-suffix-value',
    tabflow_theme: 'dark',
    tabflow_uid: 'usr-abc123def456',
  });

  assert.equal(hasSyncAuthSessionHint(storage), true);

  clearStaleSignedInSnapshotCaches(storage);

  assert.equal(map.has(`${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidOne111`), false);
  assert.equal(map.has(`${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidTwo222`), false);
  assert.equal(map.get(GUEST_WORKSPACE_KEY), '{"folders":[],"links":[{"id":"g1"}]}');
  assert.equal(
    map.get(`${WORKSPACE_CACHE_KEY_PREFIX}usr-abc123def456`),
    '{"folders":[],"links":[{"id":"l1"}]}'
  );
  assert.equal(map.get(`${SEEDED_GUEST_IDS_KEY_PREFIX}FirebaseUidOne111`), '["g1"]');
  assert.equal(map.get(WORKSPACE_CACHE_KEY_PREFIX), 'empty-suffix-value');
  assert.equal(map.get('tabflow_theme'), 'dark');
  assert.equal(map.get('tabflow_uid'), 'usr-abc123def456');
  assert.equal(hasSyncAuthSessionHint(storage), false);
});

test('clearStaleSignedInSnapshotCaches handles null/undefined and throwing storage without throwing', () => {
  assert.doesNotThrow(() => clearStaleSignedInSnapshotCaches(null));
  assert.doesNotThrow(() => clearStaleSignedInSnapshotCaches(undefined));

  const throwingOnLength = {
    get length(): number {
      throw new Error('blocked');
    },
    key(): string | null {
      throw new Error('blocked');
    },
    removeItem(): void {
      throw new Error('blocked');
    },
  };
  assert.doesNotThrow(() => clearStaleSignedInSnapshotCaches(throwingOnLength));

  const throwingOnRemove = {
    length: 1,
    key(index: number): string | null {
      return index === 0 ? `${WORKSPACE_CACHE_KEY_PREFIX}FirebaseUidErr` : null;
    },
    removeItem(): void {
      throw new Error('quota/security');
    },
  };
  assert.doesNotThrow(() => clearStaleSignedInSnapshotCaches(throwingOnRemove));
});

interface FakeIdbOptions {
  databases?: Array<{ name?: string }> | 'omit' | 'reject';
  objectStores?: string[];
  keys?: unknown[];
  triggerUpgrade?: boolean;
  hangOpen?: boolean;
  openError?: boolean;
  keysError?: boolean;
}

function createFakeIdb(opts: FakeIdbOptions) {
  let openCalls = 0;
  let abortCalls = 0;
  let closeCalls = 0;

  const idb = {
    ...(opts.databases === 'omit'
      ? {}
      : {
          databases: () =>
            opts.databases === 'reject'
              ? Promise.reject(new Error('idb blocked'))
              : Promise.resolve(opts.databases ?? []),
        }),
    open: () => {
      openCalls += 1;
      const req: Record<string, unknown> = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
        transaction: {
          abort() {
            abortCalls += 1;
          },
        },
      };

      if (!opts.hangOpen) {
        queueMicrotask(() => {
          if (opts.triggerUpgrade) {
            (req.onupgradeneeded as (() => void) | null)?.();
            (req.onerror as (() => void) | null)?.();
            return;
          }
          if (opts.openError) {
            (req.onerror as (() => void) | null)?.();
            return;
          }
          const stores = new Set(opts.objectStores ?? ['firebaseLocalStorage']);
          req.result = {
            objectStoreNames: {
              contains: (name: string) => stores.has(name),
            },
            close() {
              closeCalls += 1;
            },
            transaction() {
              const tx: Record<string, unknown> = {
                onabort: null,
                onerror: null,
                objectStore() {
                  return {
                    getAllKeys() {
                      const keysReq: Record<string, unknown> = {
                        onsuccess: null,
                        onerror: null,
                        result: opts.keys ?? [],
                      };
                      queueMicrotask(() => {
                        if (opts.keysError) {
                          (keysReq.onerror as (() => void) | null)?.();
                        } else {
                          (keysReq.onsuccess as (() => void) | null)?.();
                        }
                      });
                      return keysReq;
                    },
                  };
                },
              };
              return tx;
            },
          };
          (req.onsuccess as (() => void) | null)?.();
        });
      }

      return req;
    },
  } as unknown as IDBFactory;

  return {
    idb,
    get openCalls() {
      return openCalls;
    },
    get abortCalls() {
      return abortCalls;
    },
    get closeCalls() {
      return closeCalls;
    },
  };
}

test('hasIndexedDbAuthSession skips open() when databases() omits firebaseLocalStorageDb', async () => {
  const fake = createFakeIdb({ databases: [{ name: 'otherDb' }] });
  assert.equal(await hasIndexedDbAuthSession(fake.idb), false);
  assert.equal(fake.openCalls, 0);
});

test('hasIndexedDbAuthSession returns false for empty firebaseLocalStorageDb and closes db', async () => {
  const fake = createFakeIdb({
    databases: [{ name: 'firebaseLocalStorageDb' }],
    keys: [],
  });
  assert.equal(await hasIndexedDbAuthSession(fake.idb), false);
  assert.equal(fake.openCalls, 1);
  assert.equal(fake.closeCalls, 1);
});

test('hasIndexedDbAuthSession returns true when firebase:authUser:* key exists and closes db', async () => {
  const fake = createFakeIdb({
    databases: [{ name: 'firebaseLocalStorageDb' }],
    keys: ['firebase:authUser:AIzaSyFake:[DEFAULT]'],
  });
  assert.equal(await hasIndexedDbAuthSession(fake.idb), true);
  assert.equal(fake.openCalls, 1);
  assert.equal(fake.closeCalls, 1);
});

test('hasIndexedDbAuthSession aborts onupgradeneeded when databases() is absent', async () => {
  const fake = createFakeIdb({
    databases: 'omit',
    triggerUpgrade: true,
  });
  assert.equal(await hasIndexedDbAuthSession(fake.idb), false);
  assert.equal(fake.openCalls, 1);
  assert.equal(fake.abortCalls, 1);
});

test('hasIndexedDbAuthSession handles missing objectStore, errors, rejection, and timeout safely', async () => {
  const missingStore = createFakeIdb({
    databases: [{ name: 'firebaseLocalStorageDb' }],
    objectStores: [],
  });
  assert.equal(await hasIndexedDbAuthSession(missingStore.idb), false);
  assert.equal(missingStore.closeCalls, 1);

  const rejectedDbs = createFakeIdb({ databases: 'reject' });
  assert.equal(await hasIndexedDbAuthSession(rejectedDbs.idb), false);

  const erroredKeys = createFakeIdb({
    databases: [{ name: 'firebaseLocalStorageDb' }],
    keysError: true,
  });
  assert.equal(await hasIndexedDbAuthSession(erroredKeys.idb), false);
  assert.equal(erroredKeys.closeCalls, 1);

  const timedOut = createFakeIdb({
    databases: [{ name: 'firebaseLocalStorageDb' }],
    hangOpen: true,
  });
  assert.equal(await hasIndexedDbAuthSession(timedOut.idb, 15), false);
  assert.equal(await hasIndexedDbAuthSession(undefined), false);
});
