import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CLOUD_FOLDER_KEYS,
  CLOUD_LINK_KEYS,
  CloudSnapshotMergeInput,
  buildCloudFolderFields,
  buildCloudLinkFields,
  canCreateUnconfirmedLink,
  cascadeLinkIds,
  chunkWrites,
  clampOrderIndex,
  mergeCloudSnapshotLinks,
  planWorkspaceSeed,
  runCloudSyncSetup,
} from './cloud-sync';
import { consolidateLinksAcrossGroups, normalizeLinkUrlKey } from './kanban-rules';
import { Folder, LinkItem, LinkStatus } from './types';

function L(id: string, url: string, folderId: string | null = 'F1', order = 0): LinkItem {
  return {
    id,
    user_id: 'u-1',
    folder_id: folderId,
    url,
    domain: new URL(url).hostname,
    title: `Title ${id}`,
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: order,
    reading_minutes: 5,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  };
}

function F(id: string, name = `Group ${id}`, order = 0): Folder {
  return { id, user_id: 'u-1', name, parent_id: null, order_index: order };
}

const NONE: ReadonlySet<string> = new Set();

function mergeInput(overrides: Partial<CloudSnapshotMergeInput>): CloudSnapshotMergeInput {
  return {
    cloudLinks: [],
    localLinks: [],
    folderIds: new Set(['F1', 'F2']),
    explicitlyDeletedIds: NONE,
    restoringIds: NONE,
    pendingLocalCreateIds: NONE,
    everSeenCloudIds: NONE,
    ...overrides,
  };
}

const ids = (links: LinkItem[]) => links.map((l) => l.id);

// ---------- BUG-4: snapshot merge ----------

test('M1 a link deleted on another device is not restored', () => {
  const X = L('X', 'https://a.example/x');
  const result = mergeCloudSnapshotLinks(
    mergeInput({ localLinks: [X], everSeenCloudIds: new Set(['X']) })
  );
  assert.deepEqual(ids(result.links), []);
  assert.deepEqual(ids(result.toRestore), []);
});

test('M2 a stale cached link is not restored on the first snapshot', () => {
  const X = L('X', 'https://a.example/x');
  const result = mergeCloudSnapshotLinks(mergeInput({ localLinks: [X] }));
  assert.deepEqual(ids(result.links), []);
  assert.deepEqual(ids(result.toRestore), []);
});

test('M3 a pending local create stays visible and is written', () => {
  const N = L('N', 'https://a.example/n');
  const result = mergeCloudSnapshotLinks(
    mergeInput({ localLinks: [N], pendingLocalCreateIds: new Set(['N']) })
  );
  assert.deepEqual(ids(result.links), ['N']);
  assert.deepEqual(ids(result.toRestore), ['N']);
});

test('M4 a pending create already seen in the cloud and then removed is not restored', () => {
  const N = L('N', 'https://a.example/n');
  const result = mergeCloudSnapshotLinks(
    mergeInput({
      localLinks: [N],
      pendingLocalCreateIds: new Set(['N']),
      everSeenCloudIds: new Set(['N']),
    })
  );
  assert.deepEqual(ids(result.links), []);
  assert.deepEqual(ids(result.toRestore), []);
});

test('M5 an explicitly deleted link is never restored', () => {
  const N = L('N', 'https://a.example/n');
  const result = mergeCloudSnapshotLinks(
    mergeInput({
      localLinks: [N],
      pendingLocalCreateIds: new Set(['N']),
      explicitlyDeletedIds: new Set(['N']),
    })
  );
  assert.deepEqual(ids(result.links), []);
  assert.deepEqual(ids(result.toRestore), []);
});

test('M6 a pending create whose URL key is already in the cloud is not restored', () => {
  const N = L('N', 'https://a.example/page?utm_source=x');
  const C = L('C', 'https://a.example/page');
  assert.equal(normalizeLinkUrlKey(N.url), normalizeLinkUrlKey(C.url));
  const result = mergeCloudSnapshotLinks(
    mergeInput({
      cloudLinks: [C],
      localLinks: [N],
      pendingLocalCreateIds: new Set(['N']),
    })
  );
  assert.deepEqual(ids(result.links), ['C']);
  assert.deepEqual(ids(result.toRestore), []);
});

test('M7 a link already being restored stays visible but is not re-queued', () => {
  const N = L('N', 'https://a.example/n');
  const result = mergeCloudSnapshotLinks(
    mergeInput({
      localLinks: [N],
      pendingLocalCreateIds: new Set(['N']),
      restoringIds: new Set(['N']),
    })
  );
  assert.deepEqual(ids(result.links), ['N']);
  assert.deepEqual(ids(result.toRestore), []);
});

test('M8 a pending reorder override is applied to the restored link', () => {
  const N = L('N', 'https://a.example/n', 'F1', 0);
  const result = mergeCloudSnapshotLinks(
    mergeInput({
      localLinks: [N],
      pendingLocalCreateIds: new Set(['N']),
      pendingOverrides: new Map([['N', { folder_id: 'F2', order_index: 3 }]]),
    })
  );
  assert.equal(result.toRestore[0]?.folder_id, 'F2');
  assert.equal(result.toRestore[0]?.order_index, 3);
});

// ---------- R1: a drag/update never re-creates a tab the cloud does not have ----------

test('P1 only an unconfirmed local create of this device may be created in the cloud', () => {
  // Cached-board tab before the first snapshot (deleted on another device meanwhile).
  assert.equal(
    canCreateUnconfirmedLink('rdel', { pendingLocalCreateIds: NONE, everSeenCloudIds: NONE }),
    false
  );
  // Tab a snapshot contained, then deleted on another device (updateDoc NOT_FOUND path).
  assert.equal(
    canCreateUnconfirmedLink('K', {
      pendingLocalCreateIds: NONE,
      everSeenCloudIds: new Set(['K']),
    }),
    false
  );
  // Local create already confirmed once and then removed: deleted, not "not yet synced".
  assert.equal(
    canCreateUnconfirmedLink('N', {
      pendingLocalCreateIds: new Set(['N']),
      everSeenCloudIds: new Set(['N']),
    }),
    false
  );
  // Tab this device just added, not confirmed yet.
  assert.equal(
    canCreateUnconfirmedLink('N', {
      pendingLocalCreateIds: new Set(['N']),
      everSeenCloudIds: NONE,
    }),
    true
  );
});

test('P2 a cached tab dragged before the first snapshot is dropped, not kept or re-created', () => {
  // Repro: cache holds r1 + rdel, rdel was deleted on another device, the user drags rdel
  // (pending reorder override) and the first snapshot only contains r1.
  const r1 = L('r1', 'https://a.example/r1', 'F1', 0);
  const rdel = L('rdel', 'https://a.example/rdel', 'F1', 1);
  const result = mergeCloudSnapshotLinks(
    mergeInput({
      cloudLinks: [r1],
      localLinks: [r1, rdel],
      pendingOverrides: new Map([['rdel', { folder_id: 'F2', order_index: 0 }]]),
    })
  );
  assert.deepEqual(ids(result.links), ['r1']);
  assert.deepEqual(result.toRestore, []);
});

// ---------- BUG-7: guest → cloud seeding plan ----------

test('S1 guest links are merged into a non-empty cloud workspace', () => {
  const plan = planWorkspaceSeed(
    { folders: [F('G1')], links: [L('g', 'https://b.example/', 'G1')] },
    { folders: [F('F1')], links: [L('C', 'https://a.example/', 'F1')] },
    'uid-12345678'
  );
  assert.deepEqual(ids(plan.links), ['g']);
  assert.equal(plan.links[0].folder_id, 'G1');
  assert.deepEqual(plan.folders.map((f) => f.id), ['G1']);
});

test('S2 a guest link whose URL is already in the cloud is skipped, others are kept', () => {
  const plan = planWorkspaceSeed(
    {
      folders: [F('G1')],
      links: [L('g1', 'https://u.example/', 'G1'), L('g2', 'https://v.example/', 'G1')],
    },
    { folders: [F('F1')], links: [L('C', 'https://u.example/', 'F1')] },
    'uid-12345678'
  );
  assert.deepEqual(ids(plan.links), ['g2']);
});

test('S3 a guest link with an unknown folder falls back to an existing cloud folder', () => {
  const plan = planWorkspaceSeed(
    { folders: [], links: [L('g', 'https://b.example/', 'missing')] },
    { folders: [F('F1')], links: [] },
    'uid-12345678'
  );
  assert.deepEqual(ids(plan.links), ['g']);
  assert.equal(plan.links[0].folder_id, 'F1');
  assert.deepEqual(plan.folders, []);
});

test('S4 hidden guest twins are seeded without creating a visible duplicate', () => {
  const plan = planWorkspaceSeed(
    {
      folders: [F('F1'), F('F2', 'Other', 1)],
      links: [L('A', 'https://u.example/', 'F1'), L('A2', 'https://u.example/', 'F2')],
    },
    { folders: [], links: [] },
    'uid-12345678'
  );
  assert.deepEqual(ids(plan.links).sort(), ['A', 'A2']);
  const visible = consolidateLinksAcrossGroups(plan.links, plan.folders).links;
  assert.equal(
    visible.filter((l) => normalizeLinkUrlKey(l.url) === normalizeLinkUrlKey('https://u.example/'))
      .length,
    1
  );
});

test('S5 seeding is idempotent when rerun after a successful seed', () => {
  const guest = {
    folders: [F('G1')],
    links: [L('g1', 'https://b.example/', 'G1'), L('g2', 'https://c.example/', 'G1')],
  };
  const first = planWorkspaceSeed(guest, { folders: [], links: [] }, 'uid-12345678');
  const second = planWorkspaceSeed(guest, first, 'uid-12345678');
  assert.deepEqual(second, { folders: [], links: [] });
});

test('S6 no empty duplicate group when every guest link is already in the cloud', () => {
  const plan = planWorkspaceSeed(
    { folders: [F('G1')], links: [L('g', 'https://u.example/', 'G1')] },
    { folders: [F('F1')], links: [L('C', 'https://u.example/', 'F1')] },
    'uid-12345678'
  );
  assert.deepEqual(plan.folders, []);
  assert.deepEqual(plan.links, []);
});

test('S7 legacy mock links and unused legacy seed folders are not seeded', () => {
  const plan = planWorkspaceSeed(
    {
      folders: [F('G1'), F('fld-dist-1', 'Distributed Systems', 1)],
      links: [L('lnk-01', 'https://mock.example/', 'G1'), L('g', 'https://b.example/', 'G1')],
    },
    { folders: [], links: [] },
    'uid-12345678'
  );
  assert.deepEqual(ids(plan.links), ['g']);
  assert.deepEqual(plan.folders.map((f) => f.id), ['G1']);
});

test('S8 guest tabs uploaded by an earlier sign-in and then deleted in the cloud are not re-uploaded', () => {
  const plan = planWorkspaceSeed(
    {
      folders: [F('G1'), F('G2', 'Empty', 1)],
      links: [L('old', 'https://old.example/', 'G1'), L('new', 'https://new.example/', 'G1')],
    },
    { folders: [F('F1')], links: [] },
    'uid-12345678',
    new Set(['old', 'G1', 'G2'])
  );
  assert.deepEqual(ids(plan.links), ['new']);
  // The folder of a new tab is re-created even if it was seeded (and deleted) before.
  assert.deepEqual(plan.folders.map((f) => f.id), ['G1']);
});

test('S9 the same link carried twice (guest + anonymous workspace) is planned once', () => {
  const g = L('g', 'https://b.example/', 'G1');
  const plan = planWorkspaceSeed(
    { folders: [F('G1'), F('G1')], links: [g, { ...g }] },
    { folders: [], links: [] },
    'uid-12345678'
  );
  assert.deepEqual(ids(plan.links), ['g']);
  assert.deepEqual(plan.folders.map((f) => f.id), ['G1']);
});

test('S10 a guest link without any folder gets the default folder when the cloud is empty', () => {
  const plan = planWorkspaceSeed(
    { folders: [], links: [L('g', 'https://b.example/', null)] },
    { folders: [], links: [] },
    'uid-12345678'
  );
  assert.deepEqual(plan.folders.map((f) => f.id), ['fld-uid-1234-default']);
  assert.equal(plan.links[0].folder_id, 'fld-uid-1234-default');
});

// ---------- batching ----------

test('C1 chunkWrites splits into ≤500 chunks and keeps order', () => {
  const ops = Array.from({ length: 1201 }, (_, i) => i);
  const chunks = chunkWrites(ops);
  assert.deepEqual(chunks.map((c) => c.length), [500, 500, 201]);
  assert.deepEqual(chunks.flat(), ops);
  assert.deepEqual(chunkWrites([]), []);
});

test('C2 chunkWrites rejects a non-positive or non-integer chunk size', () => {
  for (const size of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => chunkWrites([1, 2, 3], size), RangeError);
  }
  assert.deepEqual(chunkWrites([1, 2, 3], 1), [[1], [2], [3]]);
});

// ---------- BUG-7: always subscribe ----------

function setupSteps(overrides: {
  upsertProfile?: () => Promise<void>;
  seed?: () => Promise<void>;
  isStale?: () => boolean;
}) {
  const calls: string[] = [];
  const errors: string[] = [];
  const unsubscribe = () => {};
  const steps = {
    upsertProfile: async () => {
      calls.push('profile');
      await overrides.upsertProfile?.();
    },
    seed: async () => {
      calls.push('seed');
      await overrides.seed?.();
    },
    subscribe: () => {
      calls.push('subscribe');
      return unsubscribe;
    },
    isStale: overrides.isStale ?? (() => false),
    onStepError: (step: 'profile' | 'seed') => {
      errors.push(step);
    },
  };
  return { steps, calls, errors, unsubscribe };
}

test('R1 a seeding failure still subscribes to the cloud workspace', async () => {
  const { steps, calls, errors, unsubscribe } = setupSteps({
    seed: () => Promise.reject(new Error('permission-denied')),
  });
  const result = await runCloudSyncSetup(steps);
  assert.equal(calls.filter((c) => c === 'subscribe').length, 1);
  assert.deepEqual(errors, ['seed']);
  assert.equal(result, unsubscribe);
});

test('R2 a profile failure still seeds and subscribes', async () => {
  const { steps, calls, errors } = setupSteps({
    upsertProfile: () => Promise.reject(new Error('unavailable')),
  });
  const result = await runCloudSyncSetup(steps);
  assert.deepEqual(calls, ['profile', 'seed', 'subscribe']);
  assert.deepEqual(errors, ['profile']);
  assert.equal(typeof result, 'function');
});

test('R3 a session that went stale during seeding does not subscribe', async () => {
  let stale = false;
  const { steps, calls } = setupSteps({
    seed: async () => {
      stale = true;
    },
    isStale: () => stale,
  });
  const result = await runCloudSyncSetup(steps);
  assert.equal(calls.includes('subscribe'), false);
  assert.equal(result, null);
});

// ---------- folder-delete cascade ----------

test('D1 deleting a folder also deletes cloud twins hidden by consolidation', () => {
  const visible = [L('A', 'https://u.example/', 'F1'), L('B', 'https://b.example/', 'F2')];
  const cloud = [...visible, L('A2', 'https://u.example/', 'F1')];
  const result = cascadeLinkIds({
    folderIds: new Set(['F1']),
    visibleLinks: visible,
    cloudLinks: cloud,
  });
  assert.deepEqual(result.sort(), ['A', 'A2']);
});

const IDS = { id: 'lnk-1', userId: 'u-1', folderId: 'F1' };

test('buildCloudLinkFields writes exactly the keys the rules allow (minus timestamps), never undefined', () => {
  const fields = buildCloudLinkFields(L('a', 'https://example.com/a'), IDS);
  assert.deepEqual(Object.keys(fields).sort(), [...CLOUD_LINK_KEYS].sort());
  assert.ok(Object.values(fields).every((value) => value !== undefined));

  // Static writer <-> rules cross-check: linkKeys() in firestore.rules.
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const match = rules.match(/function linkKeys\(\) \{\s*return \[([^\]]*)\]/);
  assert.ok(match, 'linkKeys() not found in firestore.rules');
  const ruleKeys = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(ruleKeys.sort(), [...CLOUD_LINK_KEYS, 'createdAt', 'updatedAt'].sort());
});

test('buildCloudLinkFields sanitizes URLs, status, numbers, strings and tags', () => {
  const base = L('a', 'https://example.com/a');
  const bad = buildCloudLinkFields(
    {
      ...base,
      url: 'javascript:alert(1)',
      image_url: 'javascript:x',
      favicon: 'javascript:x',
      status: 'BOGUS' as LinkStatus,
      order_index: 99999,
      reading_minutes: Number.NaN,
      title: '   ',
      channel_name: undefined,
      video_duration: undefined,
      tags: ['  a  ', '', 'b'.repeat(50), 7 as unknown as string, ...new Array(30).fill('t')],
    },
    IDS
  );
  assert.equal(bad.url, '');
  assert.equal(bad.image_url, '');
  assert.equal(bad.favicon, '/favicon.ico');
  assert.equal(bad.status, LinkStatus.UNREAD);
  assert.equal(bad.order_index, 10000);
  assert.equal(bad.reading_minutes, 5);
  assert.equal(bad.title, 'example.com');
  assert.equal(bad.channel_name, null);
  assert.equal(bad.video_duration, null);
  const tags = bad.tags as string[];
  assert.equal(tags.length, 20);
  assert.equal(tags[0], 'a');
  assert.equal(tags[1], 'b'.repeat(40));

  const good = buildCloudLinkFields(
    {
      ...base,
      url: 'HTTPS://Example.com/x',
      image_url: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
      favicon: '/covers/a.png',
      order_index: 1.6,
      channel_name: ' Chan ',
      video_duration: '12:34',
    },
    IDS
  );
  assert.equal(good.url, 'https://example.com/x');
  assert.equal(good.image_url, 'https://i.ytimg.com/vi/x/hqdefault.jpg');
  assert.equal(good.favicon, '/covers/a.png');
  assert.equal(good.order_index, 2);
  assert.equal(good.channel_name, 'Chan');
  assert.equal(good.video_duration, '12:34');
  assert.equal(buildCloudLinkFields({ ...base, order_index: -5 }, IDS).order_index, 0);
  assert.equal(buildCloudLinkFields({ ...base, order_index: Number.NaN }, IDS).order_index, 0);
});

test('planWorkspaceSeed skips guest links whose URL the rules would reject (non-http)', () => {
  const plan = planWorkspaceSeed(
    { folders: [F('F1')], links: [L('ok', 'https://example.com/ok'), { ...L('bad', 'https://x.com'), url: 'mailto:a@b.c' }] },
    { folders: [], links: [] },
    'u-1'
  );
  assert.deepEqual(plan.links.map((l) => l.id), ['ok']);
});

test('clampOrderIndex preserves 0 and falls back on null/undefined/NaN', () => {
  assert.equal(clampOrderIndex(0, 5), 0);
  assert.equal(clampOrderIndex('0', 5), 0);
  assert.equal(clampOrderIndex(undefined, 5), 5);
  assert.equal(clampOrderIndex(null, 5), 5);
  assert.equal(clampOrderIndex('', 5), 5);
  assert.equal(clampOrderIndex(Number.NaN, 5), 5);
  assert.equal(clampOrderIndex(-10, 5), 0);
  assert.equal(clampOrderIndex(99999, 5), 10000);
});

test('buildCloudFolderFields matches firestore.rules folderKeys() and sanitizes parent_id/name/color', () => {
  const fields = buildCloudFolderFields(
    { name: 'Subgroup', parent_id: 'fld-root', color: 'emerald', collapsed: false, order_index: 0 },
    { id: 'fld-child', userId: 'u-1' }
  );
  assert.deepEqual(Object.keys(fields).sort(), [...CLOUD_FOLDER_KEYS].sort());
  assert.ok(Object.values(fields).every((v) => v !== undefined));
  assert.equal(fields.parent_id, 'fld-root');
  assert.equal(fields.order_index, 0);

  // Self-parenting and invalid ids normalize to null
  assert.equal(
    buildCloudFolderFields(
      { name: 'Self', parent_id: 'fld-self', color: 'blue', collapsed: false, order_index: 0 },
      { id: 'fld-self', userId: 'u-1' }
    ).parent_id,
    null
  );

  // Static writer <-> rules cross-check: folderKeys() in firestore.rules
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const match = rules.match(/function folderKeys\(\) \{\s*return \[([^\]]*)\]/);
  assert.ok(match, 'folderKeys() not found in firestore.rules');
  const ruleKeys = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(ruleKeys.sort(), [...CLOUD_FOLDER_KEYS, 'createdAt', 'updatedAt'].sort());
});

test('planWorkspaceSeed preserves order_index 0, parent_id + ancestor folders, and offsets merged cloud orders', () => {
  // Multi-folder empty cloud: 2nd folder's first link keeps order_index 0 (regression for falsy-zero bug)
  const emptyCloudPlan = planWorkspaceSeed(
    {
      folders: [
        F('G1', 'First', 0),
        { ...F('G2', 'Child of G1', 1), parent_id: 'G1' },
      ],
      links: [
        L('l1', 'https://a.example/1', 'G1', 0),
        L('l2', 'https://a.example/2', 'G1', 1),
        L('l3', 'https://b.example/1', 'G2', 0),
      ],
    },
    { folders: [], links: [] },
    'uid-12345678'
  );
  assert.equal(emptyCloudPlan.links.find((l) => l.id === 'l3')?.order_index, 0);
  assert.equal(emptyCloudPlan.folders.find((f) => f.id === 'G2')?.parent_id, 'G1');

  // Ancestor inclusion: when only child folder has planned links, its parent guest folder is included ahead of it
  const ancestorPlan = planWorkspaceSeed(
    {
      folders: [
        { ...F('child', 'Child', 1), parent_id: 'parent' },
        F('parent', 'Parent', 0),
      ],
      links: [
        L('already', 'https://dup.example/', 'parent', 0),
        L('fresh', 'https://fresh.example/', 'child', 0),
      ],
    },
    {
      folders: [F('C1', 'Cloud 1', 0), F('C2', 'Cloud 2', 4)],
      links: [L('cloud-dup', 'https://dup.example/', 'C1', 3)],
    },
    'uid-12345678',
    new Set(['parent'])
  );
  assert.deepEqual(
    ancestorPlan.folders.map((f) => f.id),
    ['parent', 'child']
  );
  assert.equal(ancestorPlan.folders[1].parent_id, 'parent');
  // Offset after max cloud folder order (4) -> 5, 6
  assert.deepEqual(
    ancestorPlan.folders.map((f) => f.order_index),
    [5, 6]
  );

  // Links falling back into an existing cloud folder append after its max order_index (3 -> 4, 5)
  const fallbackMerge = planWorkspaceSeed(
    {
      folders: [],
      links: [
        L('g-first', 'https://new1.example/', 'missing', 0),
        L('g-second', 'https://new2.example/', 'missing', 1),
      ],
    },
    {
      folders: [F('C1', 'Cloud 1', 0)],
      links: [L('c-existing', 'https://existing.example/', 'C1', 3)],
    },
    'uid-12345678'
  );
  assert.deepEqual(
    fallbackMerge.links.map((l) => [l.id, l.folder_id, l.order_index]),
    [
      ['g-first', 'C1', 4],
      ['g-second', 'C1', 5],
    ]
  );
});

