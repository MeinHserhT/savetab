import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_WORKSPACE_KEY,
  WORKSPACE_CACHE_KEY_PREFIX,
  KeyValueStorage,
  WorkspaceData,
  loadGuestWorkspace,
  loadWorkspace,
  parseWorkspaceData,
  saveWorkspace,
  serializeWorkspaceData,
} from './workspace-storage';
import { Folder, LinkItem, LinkStatus } from './types';

function fakeStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  const storage: KeyValueStorage & { map: Map<string, string> } = {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
  return storage;
}

function makeLink(id: string, url: string, folderId = 'f-1'): LinkItem {
  return {
    id,
    user_id: 'usr-local',
    folder_id: folderId,
    url,
    domain: new URL(url).hostname,
    title: `Title ${id}`,
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 5,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  };
}

const folder: Folder = {
  id: 'f-1',
  user_id: 'usr-local',
  name: 'Reading',
  parent_id: null,
  order_index: 0,
};

const sample: WorkspaceData = {
  folders: [folder],
  links: [makeLink('l-1', 'https://example.com/a')],
};

test('missing key loads as an empty ok workspace', () => {
  const load = loadWorkspace(fakeStorage(), GUEST_WORKSPACE_KEY);
  assert.equal(load.status, 'ok');
  assert.deepEqual(load.data, { folders: [], links: [] });
  assert.equal(load.status === 'ok' && load.raw, null);
});

test('save then load round-trips, including hidden duplicate twins', () => {
  const storage = fakeStorage();
  const withTwins: WorkspaceData = {
    folders: [folder],
    links: [
      makeLink('l-1', 'https://example.com/a'),
      // Same URL key as l-1: hidden in memory by consolidation but must stay persisted.
      makeLink('l-1-twin', 'https://www.example.com/a/'),
    ],
  };
  assert.equal(saveWorkspace(storage, GUEST_WORKSPACE_KEY, withTwins), true);
  const load = loadWorkspace(storage, GUEST_WORKSPACE_KEY);
  assert.equal(load.status, 'ok');
  assert.deepEqual(load.data, withTwins);
  // No timestamp in the payload: same data → identical string.
  assert.equal(serializeWorkspaceData(withTwins), serializeWorkspaceData(withTwins));
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), serializeWorkspaceData(withTwins));
});

test('corrupt JSON is quarantined and the original value preserved', () => {
  const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: '{"folders":[' });
  const load = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 1000);
  assert.equal(load.status, 'quarantined');
  assert.deepEqual(load.data, { folders: [], links: [] });
  const quarantineKey = load.status === 'quarantined' ? load.quarantineKey : '';
  assert.equal(quarantineKey, `${GUEST_WORKSPACE_KEY}.corrupt-1000`);
  assert.equal(storage.getItem(quarantineKey), '{"folders":[');
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), '{"folders":[');
});

test('wrong-shape values are quarantined instead of partially loaded', () => {
  const badValues = [
    JSON.stringify({ folders: [], links: {} }),
    JSON.stringify({ folders: [], links: [{ id: 'l-1' }] }),
    JSON.stringify({ folders: [{ name: 'no id' }], links: [] }),
    JSON.stringify([]),
    'null',
  ];
  for (const raw of badValues) {
    const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: raw });
    const load = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 5);
    assert.equal(load.status, 'quarantined', raw);
    assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.corrupt-5`), raw);
    assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), raw);
  }
});

test('quarantine keys are unique and never overwrite an earlier quarantine', () => {
  const storage = fakeStorage({
    [GUEST_WORKSPACE_KEY]: 'second-bad',
    [`${GUEST_WORKSPACE_KEY}.corrupt-7`]: 'first-bad',
  });
  const load = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 7);
  assert.equal(load.status === 'quarantined' && load.quarantineKey, `${GUEST_WORKSPACE_KEY}.corrupt-7-1`);
  assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.corrupt-7`), 'first-bad');
  assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.corrupt-7-1`), 'second-bad');
});

test('a failed quarantine copy blocks writes and leaves the original untouched', () => {
  const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: 'not json' });
  const failing: KeyValueStorage = {
    getItem: storage.getItem,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const load = loadWorkspace(failing, GUEST_WORKSPACE_KEY, 9);
  assert.equal(load.status, 'blocked');
  assert.deepEqual([...storage.map.keys()], [GUEST_WORKSPACE_KEY]);
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), 'not json');
});

test('getItem throwing (privacy mode) yields blocked', () => {
  const throwing: KeyValueStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {},
  };
  assert.equal(loadWorkspace(throwing, GUEST_WORKSPACE_KEY).status, 'blocked');
  assert.equal(loadGuestWorkspace(throwing).status, 'blocked');
});

test('saveWorkspace returns false on quota errors and keeps the previous value', () => {
  const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: serializeWorkspaceData(sample) });
  const full: KeyValueStorage = {
    getItem: storage.getItem,
    setItem: () => {
      const error = new Error('quota');
      error.name = 'QuotaExceededError';
      throw error;
    },
  };
  assert.equal(saveWorkspace(full, GUEST_WORKSPACE_KEY, { folders: [], links: [] }), false);
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), serializeWorkspaceData(sample));
});

test('legacy snapshot entries with extra keys parse as-is', () => {
  const legacyRaw = JSON.stringify({ userScope: 'usr-abc', ...sample, updatedAt: 123 });
  assert.deepEqual(parseWorkspaceData(legacyRaw), sample);
});

test('loadGuestWorkspace adopts the legacy guest snapshot once without deleting it', () => {
  const legacyKey = `${WORKSPACE_CACHE_KEY_PREFIX}usr-abcdef012345`;
  const legacyRaw = JSON.stringify({ userScope: 'usr-abcdef012345', ...sample, updatedAt: 1 });
  const storage = fakeStorage({ tabflow_uid: 'usr-abcdef012345', [legacyKey]: legacyRaw });

  const load = loadGuestWorkspace(storage);
  assert.equal(load.status, 'ok');
  assert.deepEqual(load.data, sample);
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), serializeWorkspaceData(sample));
  assert.equal(storage.getItem(legacyKey), legacyRaw);
  assert.equal(storage.getItem('tabflow_uid'), 'usr-abcdef012345');
});

test('loadGuestWorkspace ignores signed-in mappings and never replaces an existing guest workspace', () => {
  const mappedUid = 'usr-AbCdEfGhIjKlMnOpQrStUvWxYz12';
  const signedIn = fakeStorage({
    tabflow_uid: mappedUid,
    [`${WORKSPACE_CACHE_KEY_PREFIX}${mappedUid}`]: serializeWorkspaceData(sample),
  });
  const mappedLoad = loadGuestWorkspace(signedIn);
  assert.deepEqual(mappedLoad.data, { folders: [], links: [] });
  assert.equal(signedIn.getItem(GUEST_WORKSPACE_KEY), null);

  const existing: WorkspaceData = { folders: [folder], links: [] };
  const withGuest = fakeStorage({
    [GUEST_WORKSPACE_KEY]: serializeWorkspaceData(existing),
    tabflow_uid: 'usr-abcdef012345',
    [`${WORKSPACE_CACHE_KEY_PREFIX}usr-abcdef012345`]: serializeWorkspaceData(sample),
  });
  assert.deepEqual(loadGuestWorkspace(withGuest).data, existing);
});
