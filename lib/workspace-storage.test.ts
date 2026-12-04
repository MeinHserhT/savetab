import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_WORKSPACE_KEY,
  WORKSPACE_CACHE_KEY_PREFIX,
  KeyValueStorage,
  WorkspaceData,
  isGuestWorkspaceStorageKey,
  loadGuestWorkspace,
  loadSeededGuestIds,
  loadWorkspace,
  parseWorkspaceData,
  recordSeededGuestIds,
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
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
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

test('reloading a still-corrupt key reuses the identical quarantine copy', () => {
  const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: 'still-bad' });
  const first = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 1);
  const second = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 2);
  assert.equal(second.status, 'quarantined');
  assert.equal(
    second.status === 'quarantined' && second.quarantineKey,
    first.status === 'quarantined' && first.quarantineKey
  );
  assert.deepEqual([...storage.map.keys()], [GUEST_WORKSPACE_KEY, `${GUEST_WORKSPACE_KEY}.corrupt-1`]);
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), 'still-bad');

  // A different corrupt value still gets its own copy.
  storage.setItem(GUEST_WORKSPACE_KEY, 'other-bad');
  const third = loadWorkspace(storage, GUEST_WORKSPACE_KEY, 3);
  assert.equal(third.status === 'quarantined' && third.quarantineKey, `${GUEST_WORKSPACE_KEY}.corrupt-3`);
  assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.corrupt-1`), 'still-bad');
  assert.equal(storage.getItem(`${GUEST_WORKSPACE_KEY}.corrupt-3`), 'other-bad');
});

test('wrong-typed fields are rejected so they are quarantined, not loaded', () => {
  const link = makeLink('l-1', 'https://example.com/a');
  const badLinks = [
    { ...link, folder_id: 42 },
    { ...link, folder_id: {} },
    { ...link, url: null },
    { ...link, id: 7 },
    { ...link, created_at: undefined },
    { ...link, title: 1 },
    { ...link, order_index: '0' },
    { ...link, tags: 'x' },
    { ...link, image_url: 3 },
  ];
  for (const bad of badLinks) {
    const raw = JSON.stringify({ folders: [folder], links: [bad] });
    assert.equal(parseWorkspaceData(raw), null, raw);
  }
  const badFolders = [
    { ...folder, parent_id: 5 },
    { ...folder, order_index: null },
    { ...folder, name: ['x'] },
  ];
  for (const bad of badFolders) {
    assert.equal(parseWorkspaceData(JSON.stringify({ folders: [bad], links: [] })), null);
  }
  // null / absent optional fields stay valid.
  const ungrouped = { ...link, folder_id: null, video_duration: null };
  const minimalFolder = { id: 'f-2', name: 'Bare' };
  assert.notEqual(
    parseWorkspaceData(JSON.stringify({ folders: [minimalFolder], links: [ungrouped] })),
    null
  );
});

test('a failed quarantine copy blocks writes and leaves the original untouched', () => {
  const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: 'not json' });
  const failing: KeyValueStorage = {
    ...storage,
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
    key: () => null,
    length: 0,
  };
  assert.equal(loadWorkspace(throwing, GUEST_WORKSPACE_KEY).status, 'blocked');
  assert.equal(loadGuestWorkspace(throwing).status, 'blocked');
});

test('saveWorkspace returns false on quota errors and keeps the previous value', () => {
  const storage = fakeStorage({ [GUEST_WORKSPACE_KEY]: serializeWorkspaceData(sample) });
  const full: KeyValueStorage = {
    ...storage,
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

test('loadWorkspace with quarantine:false ignores an invalid signed-in cache without copying it', () => {
  const cacheKey = `${WORKSPACE_CACHE_KEY_PREFIX}firebase-uid-1`;
  // A NaN order_index from a malformed Firestore doc is serialized as null.
  const raw = JSON.stringify({
    folders: [{ ...folder, order_index: null }],
    links: [],
  });
  const storage = fakeStorage({ [cacheKey]: raw });
  const load = loadWorkspace(storage, cacheKey, 1, { quarantine: false });
  assert.deepEqual(load, { status: 'ok', data: { folders: [], links: [] }, raw: null });
  assert.deepEqual([...storage.map.keys()], [cacheKey]);
});

test('isGuestWorkspaceStorageKey reacts to the guest key and to localStorage.clear()', () => {
  assert.equal(isGuestWorkspaceStorageKey(GUEST_WORKSPACE_KEY), true);
  assert.equal(isGuestWorkspaceStorageKey(null), true);
  assert.equal(isGuestWorkspaceStorageKey(`${WORKSPACE_CACHE_KEY_PREFIX}x`), false);
});

test('seeded guest ids are recorded per uid and merged across sign-ins', () => {
  const storage = fakeStorage();
  assert.deepEqual([...loadSeededGuestIds(storage, 'uid-a')], []);
  assert.equal(recordSeededGuestIds(storage, 'uid-a', ['l1', 'f1']), true);
  assert.equal(recordSeededGuestIds(storage, 'uid-a', ['l2', 'l1']), true);
  assert.deepEqual([...loadSeededGuestIds(storage, 'uid-a')].sort(), ['f1', 'l1', 'l2']);
  assert.deepEqual([...loadSeededGuestIds(storage, 'uid-b')], []);

  const corrupt = fakeStorage({ 'tabflow_seeded_guest_ids_v1:uid-a': '{oops' });
  assert.deepEqual([...loadSeededGuestIds(corrupt, 'uid-a')], []);
});

test('parseWorkspaceData sanitizes absent optional fields, self-parenting, and non-string tags[] safely', () => {
  const raw = JSON.stringify({
    folders: [
      { id: 'f-self', name: 'Self', parent_id: 'f-self' },
      { id: 'f-min', name: 'Minimal' },
    ],
    links: [
      {
        id: 'l-min',
        url: 'https://example.com/min',
        created_at: '2026-11-01T00:00:00.000Z',
        tags: ['valid', '', '  spaced  ', 42, null],
      },
    ],
  });

  const parsed = parseWorkspaceData(raw);
  assert.ok(parsed);
  assert.equal(parsed.folders[0].parent_id, null);
  assert.equal(parsed.folders[0].order_index, 0);
  assert.equal(parsed.folders[1].parent_id, null);
  assert.equal(parsed.folders[1].order_index, 1);

  assert.equal(parsed.links[0].title, 'https://example.com/min');
  assert.equal(parsed.links[0].order_index, 0);
  assert.equal(parsed.links[0].reading_minutes, 5);
  assert.deepEqual(parsed.links[0].tags, ['valid', 'spaced']);
  assert.equal(parsed.links[0].folder_id, null);
});

test('saveWorkspace supports preSerialized payload without re-serializing', () => {
  const storage = fakeStorage();
  const raw = serializeWorkspaceData(sample);
  assert.equal(saveWorkspace(storage, GUEST_WORKSPACE_KEY, sample, raw), true);
  assert.equal(storage.getItem(GUEST_WORKSPACE_KEY), raw);
});

