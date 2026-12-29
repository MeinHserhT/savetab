import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_WORKSPACE_IDB_SYNC_KEY,
  GUEST_WORKSPACE_KEY,
  KeyValueStorage,
  MAX_CORRUPT_QUARANTINE_KEYS,
  MAX_SEEDED_GUEST_IDS,
  WORKSPACE_IDB_NAME,
  WORKSPACE_IDB_STORE,
  clearWorkspaceFromIndexedDB,
  isGuestWorkspaceStorageKey,
  loadSeededGuestIds,
  loadWorkspace,
  loadWorkspaceFromIndexedDB,
  loadWorkspaceWithMigration,
  parseWorkspaceData,
  recordSeededGuestIds,
  saveWorkspace,
  saveWorkspaceSyncFallback,
  saveWorkspaceToIndexedDB,
  saveWorkspaceWithFallback,
} from '../lib/workspace-storage';
import { hasIndexedDbAuthSession } from '../lib/auth-session';
import { Folder, LinkItem, LinkStatus, MAX_ORDER_INDEX } from '../lib/types';

function createMemoryStorage(): KeyValueStorage & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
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
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

interface FakeIdbOptions {
  failOpen?: boolean;
  failWrite?: boolean;
}

function createFakeIndexedDB(options: FakeIdbOptions = {}): {
  factory: IDBFactory;
  stores: Map<string, Map<string, unknown>>;
} {
  const stores = new Map<string, Map<string, unknown>>();

  const factory = {
    open(name: string) {
      const req: Record<string, unknown> = {
        result: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (options.failOpen) {
          (req.onerror as (() => void) | null)?.();
          return;
        }
        const hadStore = stores.has(name);
        if (!hadStore) {
          stores.set(name, new Map());
        }
        const storeSet = new Set<string>();
        const db = {
          objectStoreNames: {
            contains(storeName: string) {
              return storeSet.has(storeName) || stores.has(`${name}:${storeName}`);
            },
          },
          createObjectStore(storeName: string) {
            storeSet.add(storeName);
            if (!stores.has(`${name}:${storeName}`)) {
              stores.set(`${name}:${storeName}`, new Map());
            }
            return {};
          },
          transaction(storeName: string) {
            const bucketKey = `${name}:${storeName}`;
            const bucket = stores.get(bucketKey) ?? new Map<string, unknown>();
            stores.set(bucketKey, bucket);
            const tx: Record<string, unknown> = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get(key: string) {
                    const getReq: Record<string, unknown> = {
                      result: undefined,
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      getReq.result = bucket.get(key);
                      (getReq.onsuccess as (() => void) | null)?.();
                      (tx.oncomplete as (() => void) | null)?.();
                    });
                    return getReq;
                  },
                  put(value: unknown, key: string) {
                    const putReq: Record<string, unknown> = {
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      if (options.failWrite) {
                        (putReq.onerror as (() => void) | null)?.();
                        (tx.onerror as (() => void) | null)?.();
                        return;
                      }
                      bucket.set(key, structuredClone(value));
                      (putReq.onsuccess as (() => void) | null)?.();
                      (tx.oncomplete as (() => void) | null)?.();
                    });
                    return putReq;
                  },
                  delete(key: string) {
                    const delReq: Record<string, unknown> = {
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      bucket.delete(key);
                      (delReq.onsuccess as (() => void) | null)?.();
                      (tx.oncomplete as (() => void) | null)?.();
                    });
                    return delReq;
                  },
                };
              },
            };
            return tx;
          },
          close() {},
        };
        req.result = db;
        if (!hadStore) {
          (req.onupgradeneeded as (() => void) | null)?.();
        }
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
  } as unknown as IDBFactory;

  return { factory, stores };
}

function sampleFolder(id = 'fld-1'): Folder {
  return {
    id,
    user_id: 'usr-local',
    name: 'Work',
    parent_id: null,
    order_index: 1024,
    color: 'blue',
    collapsed: false,
  };
}

function sampleLink(id = 'lnk-1', folderId = 'fld-1'): LinkItem {
  return {
    id,
    user_id: 'usr-local',
    folder_id: folderId,
    url: 'https://example.com/docs',
    domain: 'example.com',
    title: 'Docs',
    description: 'Reference',
    image_url: null,
    favicon: 'https://example.com/favicon.ico',
    status: LinkStatus.UNREAD,
    order_index: 1024,
    reading_minutes: 4,
    video_duration: null,
    channel_name: null,
    tags: ['docs'],
    scrape_status: 'ok',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

describe('parseWorkspaceData per-item salvage & key stripping', () => {
  it('salvages valid folders and links, strips unknown extra keys, and normalizes null fields', () => {
    const raw = JSON.stringify({
      folders: [
        {
          id: 'fld-ok',
          name: 'Reading',
          parent_id: null,
          order_index: null,
          collapsed: null,
          color: 'not-a-color',
          injectedExtra: 'drop-me',
        },
        null,
        { id: 123, name: 'Bad Folder' },
      ],
      links: [
        {
          id: 'lnk-ok',
          folder_id: 'fld-ok',
          url: 'https://example.com/article',
          domain: 'example.com',
          title: 'Article',
          description: null,
          reading_minutes: null,
          order_index: null,
          tags: null,
          created_at: null,
          unknownField: { evil: true },
        },
        'corrupt-string-entry',
        { id: 'lnk-no-url' },
      ],
    });

    const parsed = parseWorkspaceData(raw);
    assert.ok(parsed);
    assert.equal(parsed.folders.length, 1);
    assert.equal(parsed.links.length, 1);

    const folder = parsed.folders[0];
    assert.equal(folder.id, 'fld-ok');
    assert.equal(folder.collapsed, false);
    assert.equal(folder.color, undefined);
    assert.equal('injectedExtra' in folder, false);

    const link = parsed.links[0];
    assert.equal(link.id, 'lnk-ok');
    assert.equal(link.reading_minutes, 0);
    assert.equal(link.description, '');
    assert.deepEqual(link.tags, []);
    assert.equal('unknownField' in link, false);
  });

  it('returns null when JSON is corrupt or non-empty arrays contain zero salvageable items', () => {
    assert.equal(parseWorkspaceData('{broken json'), null);
    assert.equal(parseWorkspaceData('{"folders": "bad", "links": []}'), null);
    assert.equal(
      parseWorkspaceData(JSON.stringify({ folders: [null], links: [{ id: 'x' }] })),
      null
    );
    assert.deepEqual(parseWorkspaceData('{"folders":[],"links":[]}'), {
      folders: [],
      links: [],
    });
  });
});

describe('corrupt quarantine pruning & seeded guest ID cap', () => {
  it('caps .corrupt-* quarantine keys at MAX_CORRUPT_QUARANTINE_KEYS (2)', () => {
    const storage = createMemoryStorage();
    storage.setItem(`${GUEST_WORKSPACE_KEY}.corrupt-1000`, 'old-1');
    storage.setItem(`${GUEST_WORKSPACE_KEY}.corrupt-2000`, 'old-2');
    storage.setItem(`${GUEST_WORKSPACE_KEY}.corrupt-3000`, 'old-3');
    storage.setItem(GUEST_WORKSPACE_KEY, '{invalid-new');

    const load = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 4000);
    assert.equal(load.status, 'quarantined');

    const corruptKeys = Object.keys(storage.dump()).filter((k) =>
      k.startsWith(`${GUEST_WORKSPACE_KEY}.corrupt-`)
    );
    assert.equal(corruptKeys.length, MAX_CORRUPT_QUARANTINE_KEYS);
    assert.ok(corruptKeys.includes(`${GUEST_WORKSPACE_KEY}.corrupt-3000`));
    assert.ok(corruptKeys.includes(`${GUEST_WORKSPACE_KEY}.corrupt-4000`));
  });

  it('caps recorded seeded guest IDs at MAX_SEEDED_GUEST_IDS keeping newest entries', () => {
    const storage = createMemoryStorage();
    const total = MAX_SEEDED_GUEST_IDS + 250;
    const ids = Array.from({ length: total }, (_, idx) => `lnk-${idx}`);
    assert.equal(recordSeededGuestIds(storage, 'uid-cap', ids), true);

    const stored = loadSeededGuestIds(storage, 'uid-cap');
    assert.equal(stored.size, MAX_SEEDED_GUEST_IDS);
    assert.equal(stored.has('lnk-0'), false);
    assert.equal(stored.has(`lnk-${total - 1}`), true);
  });
});

describe('IndexedDB workspace persistence, one-time migration, and fallback', () => {
  it('migrates localStorage workspace into IndexedDB once and clears bulky localStorage key', async () => {
    const storage = createMemoryStorage();
    const { factory, stores } = createFakeIndexedDB();
    const initial = { folders: [sampleFolder()], links: [sampleLink()] };

    assert.equal(saveWorkspace(storage, GUEST_WORKSPACE_KEY, initial), true);
    assert.notEqual(storage.getItem(GUEST_WORKSPACE_KEY), null);

    const firstLoad = await loadWorkspaceWithMigration({
      key: GUEST_WORKSPACE_KEY,
      storage,
      idb: factory,
      isGuest: true,
    });
    assert.equal(firstLoad.status, 'ok');
    assert.equal(firstLoad.source, 'indexeddb');
    assert.equal(firstLoad.migrated, true);
    assert.equal(firstLoad.data.links.length, 1);
    // Bulky localStorage key reclaimed after IDB commit
    assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), null);
    assert.ok(
      stores
        .get(`${WORKSPACE_IDB_NAME}:${WORKSPACE_IDB_STORE}`)
        ?.has(GUEST_WORKSPACE_KEY)
    );

    // Subsequent reload reads directly from IndexedDB
    const secondLoad = await loadWorkspaceWithMigration({
      key: GUEST_WORKSPACE_KEY,
      storage,
      idb: factory,
      isGuest: true,
    });
    assert.equal(secondLoad.status, 'ok');
    assert.equal(secondLoad.source, 'indexeddb');
    assert.equal(secondLoad.migrated, false);
    assert.equal(secondLoad.data.links[0].id, 'lnk-1');

    // Direct IDB save/load/clear round-trip
    const updated = {
      folders: [sampleFolder('fld-2')],
      links: [sampleLink('lnk-2', 'fld-2')],
    };
    assert.equal(await saveWorkspaceToIndexedDB(GUEST_WORKSPACE_KEY, updated, factory), true);
    const direct = await loadWorkspaceFromIndexedDB(GUEST_WORKSPACE_KEY, factory);
    assert.equal(direct?.links[0].id, 'lnk-2');
    assert.equal(await clearWorkspaceFromIndexedDB(GUEST_WORKSPACE_KEY, factory), true);
    assert.equal(await loadWorkspaceFromIndexedDB(GUEST_WORKSPACE_KEY, factory), null);
  });

  it('writes tiny guest sync ping on IDB commit and falls back to localStorage when IDB is unavailable', async () => {
    const storage = createMemoryStorage();
    const { factory } = createFakeIndexedDB();
    const payload = { folders: [sampleFolder()], links: [sampleLink()] };

    const idbRes = await saveWorkspaceWithFallback({
      key: GUEST_WORKSPACE_KEY,
      data: payload,
      storage,
      idb: factory,
      isGuest: true,
    });
    assert.deepEqual(idbRes, { ok: true, target: 'indexeddb' });
    assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), null);
    assert.notEqual(storage.getItem(GUEST_WORKSPACE_IDB_SYNC_KEY), null);
    assert.equal(isGuestWorkspaceStorageKey(GUEST_WORKSPACE_IDB_SYNC_KEY), true);

    // Fallback when IDB fails/unavailable
    const fallbackRes = await saveWorkspaceWithFallback({
      key: GUEST_WORKSPACE_KEY,
      data: payload,
      storage,
      idb: null,
      isGuest: true,
    });
    assert.deepEqual(fallbackRes, { ok: true, target: 'localstorage' });
    assert.notEqual(storage.getItem(GUEST_WORKSPACE_KEY), null);
  });

  it('coalesces concurrent loadWorkspaceWithMigration calls so migration never wipes guest data', async () => {
    const storage = createMemoryStorage();
    const { factory } = createFakeIndexedDB();
    let openCalls = 0;
    const countingFactory = {
      open(name: string, version?: number) {
        openCalls += 1;
        return factory.open(name, version);
      },
    } as unknown as IDBFactory;

    const initial = { folders: [sampleFolder('fld-mig')], links: [sampleLink('lnk-mig', 'fld-mig')] };
    assert.equal(saveWorkspace(storage, GUEST_WORKSPACE_KEY, initial), true);

    // Fire two concurrent loads (simulating fetchInitialData + syncAuthUser(null) boot race).
    const [loadA, loadB] = await Promise.all([
      loadWorkspaceWithMigration({
        key: GUEST_WORKSPACE_KEY,
        storage,
        idb: countingFactory,
        isGuest: true,
      }),
      loadWorkspaceWithMigration({
        key: GUEST_WORKSPACE_KEY,
        storage,
        idb: countingFactory,
        isGuest: true,
      }),
    ]);

    assert.equal(loadA.status, 'ok');
    assert.equal(loadB.status, 'ok');
    assert.equal(loadA.source, 'indexeddb');
    assert.equal(loadB.source, 'indexeddb');
    assert.equal(loadA.migrated, true);
    assert.equal(loadB.migrated, true);
    assert.equal(loadA.data.folders.length, 1);
    assert.equal(loadA.data.links.length, 1);
    assert.equal(loadB.data.folders.length, 1);
    assert.equal(loadB.data.links.length, 1);
    assert.equal(loadA.data.links[0].id, 'lnk-mig');
    assert.equal(loadB.data.links[0].id, 'lnk-mig');
    // Bulky localStorage key reclaimed once, and pooled IDB opens only 1 connection total.
    assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), null);
    assert.equal(openCalls, 1);

    // Each caller receives isolated arrays so mutating one cannot corrupt the other.
    loadA.data.links.push(sampleLink('lnk-mutated', 'fld-mig'));
    assert.equal(loadB.data.links.length, 1);
  });
});

describe('hasIndexedDbAuthSession IndexedDB databases() fallback', () => {
  const makeProbeIdb = (databasesImpl: () => unknown) => {
    let openCalled = false;
    const factory = {
      databases: databasesImpl,
      open() {
        openCalled = true;
        const req: Record<string, unknown> = {
          result: null,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: {
              contains: (s: string) => s === 'firebaseLocalStorage',
            },
            transaction() {
              return {
                objectStore() {
                  return {
                    getAllKeys() {
                      const keysReq: Record<string, unknown> = {
                        result: ['firebase:authUser:apiKey:[DEFAULT]'],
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
            close() {},
          };
          (req.onsuccess as (() => void) | null)?.();
        });
        return req;
      },
    } as unknown as IDBFactory;
    return { factory, wasOpenCalled: () => openCalled };
  };

  it('falls through to probeOpen when indexedDB.databases() rejects or throws', async () => {
    const rejecting = makeProbeIdb(() => Promise.reject(new Error('blocked')));
    assert.equal(await hasIndexedDbAuthSession(rejecting.factory, 500), true);
    assert.equal(rejecting.wasOpenCalled(), true);

    const throwing = makeProbeIdb(() => {
      throw new Error('SecurityError');
    });
    assert.equal(await hasIndexedDbAuthSession(throwing.factory, 500), true);
    assert.equal(throwing.wasOpenCalled(), true);
  });
});

describe('ls_newer sentinel, saveWorkspaceSyncFallback & hardened salvage (Wave A)', () => {
  it('prefers newer localStorage fallback over stale IndexedDB snapshot when ls_newer sentinel is set', async () => {
    const storage = createMemoryStorage();
    const { factory } = createFakeIndexedDB();
    const v1 = { folders: [sampleFolder('fld-v1')], links: [sampleLink('lnk-v1', 'fld-v1')] };
    const v2 = {
      folders: [sampleFolder('fld-v1')],
      links: [sampleLink('lnk-v1', 'fld-v1'), sampleLink('lnk-v2', 'fld-v1')],
    };

    // Initial IDB write succeeds (v1).
    const firstSave = await saveWorkspaceWithFallback({
      key: GUEST_WORKSPACE_KEY,
      data: v1,
      storage,
      idb: factory,
      isGuest: true,
    });
    assert.deepEqual(firstSave, { ok: true, target: 'indexeddb' });
    assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.ls_newer`), null);

    // Later write falls back to localStorage (v2) because IDB was temporarily unavailable.
    const fallbackSave = await saveWorkspaceWithFallback({
      key: GUEST_WORKSPACE_KEY,
      data: v2,
      storage,
      idb: null,
      isGuest: true,
    });
    assert.deepEqual(fallbackSave, { ok: true, target: 'localstorage' });
    assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.ls_newer`), '1');

    // On next boot when IDB is back, loadWorkspaceWithMigration MUST load v2 (not stale IDB v1),
    // promote v2 into IDB, and clear the ls_newer sentinel.
    const loaded = await loadWorkspaceWithMigration({
      key: GUEST_WORKSPACE_KEY,
      storage,
      idb: factory,
      isGuest: true,
    });
    assert.equal(loaded.status, 'ok');
    assert.deepEqual(
      loaded.data.links.map((l) => l.id),
      ['lnk-v1', 'lnk-v2']
    );
    assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.ls_newer`), null);

    // Verify IDB now contains v2.
    const idbAfter = await loadWorkspaceFromIndexedDB(GUEST_WORKSPACE_KEY, factory);
    assert.ok(idbAfter);
    assert.deepEqual(
      idbAfter.links.map((l) => l.id),
      ['lnk-v1', 'lnk-v2']
    );
  });

  it('saveWorkspaceSyncFallback persists synchronously and sets ls_newer sentinel for pagehide flushes', () => {
    const storage = createMemoryStorage();
    const payload = { folders: [sampleFolder('fld-sync')], links: [sampleLink('lnk-sync', 'fld-sync')] };

    assert.equal(saveWorkspaceSyncFallback(GUEST_WORKSPACE_KEY, payload, storage, { isGuest: true }), true);
    assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.ls_newer`), '1');
    assert.notEqual(storage.getItem(GUEST_WORKSPACE_KEY), null);
  });

  it('hardened salvage rejects non-http(s) URLs, clamps order_index, sanitizes favicon/image_url, and rescues blank folder names', () => {
    const raw = JSON.stringify({
      folders: [
        { id: 'fld-blank', name: '   ', parent_id: null, order_index: MAX_ORDER_INDEX + 500, color: 'blue' },
      ],
      links: [
        {
          id: 'lnk-xss',
          folder_id: 'fld-blank',
          url: 'javascript:alert(1)',
          title: 'XSS',
        },
        {
          id: 'lnk-good',
          folder_id: 'fld-blank',
          url: 'https://example.com/safe',
          title: 'Safe Tab',
          favicon: '/\\evil.com/icon.png',
          image_url: 'javascript:alert(2)',
          order_index: MAX_ORDER_INDEX + 1000,
          status: LinkStatus.UNREAD,
        },
      ],
    });
    const parsed = parseWorkspaceData(raw);
    assert.ok(parsed);
    assert.equal(parsed.folders.length, 1);
    assert.ok(parsed.folders[0].name.trim().length > 0);
    assert.equal(parsed.folders[0].order_index, MAX_ORDER_INDEX);
    assert.equal(parsed.links.length, 1);
    assert.equal(parsed.links[0].id, 'lnk-good');
    assert.equal(parsed.links[0].favicon, '');
    assert.equal(parsed.links[0].image_url, null);
    assert.equal(parsed.links[0].order_index, MAX_ORDER_INDEX);
  });
});

