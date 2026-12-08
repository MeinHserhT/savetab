import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampReadingMinutes,
  mergeCloudSnapshotLinks,
  planWorkspaceSeed,
  sanitizeFavicon,
  sanitizeTags,
} from '../lib/cloud-sync';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_TAGS,
  MAX_TAG_LENGTH,
} from '../lib/types';

function makeFolder(overrides: Partial<Folder> & { id: string }): Folder {
  return {
    user_id: 'u1',
    name: overrides.id,
    parent_id: null,
    order_index: 0,
    color: 'blue',
    ...overrides,
  };
}

function makeLink(overrides: Partial<LinkItem> & { id: string; url: string }): LinkItem {
  return {
    user_id: 'u1',
    folder_id: 'f1',
    domain: 'example.com',
    title: 'Saved Page',
    description: '',
    image_url: null,
    favicon: 'https://example.com/favicon.ico',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 2,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('sanitizeFavicon', () => {
  it('accepts valid http(s) URLs and safe root-relative paths', () => {
    assert.equal(
      sanitizeFavicon('https://example.com/favicon.ico'),
      'https://example.com/favicon.ico'
    );
    assert.equal(sanitizeFavicon('/icons/tab.svg'), '/icons/tab.svg');
  });

  it('rejects protocol-relative //evil.com, javascript:, whitespace paths, and >2048 chars', () => {
    assert.equal(sanitizeFavicon('//evil.com/icon.png', '/fallback.ico'), '/fallback.ico');
    assert.equal(sanitizeFavicon('javascript:alert(1)', '/fallback.ico'), '/fallback.ico');
    assert.equal(sanitizeFavicon('data:image/png;base64,AAAA', ''), '');
    assert.equal(sanitizeFavicon('/bad path/icon.png', '/fallback.ico'), '/fallback.ico');

    const overlongRelative = '/' + 'a'.repeat(2048);
    assert.equal(overlongRelative.length, 2049);
    assert.equal(sanitizeFavicon(overlongRelative, '/fallback.ico'), '/fallback.ico');

    const overlongHttp = 'https://example.com/' + 'a'.repeat(2050);
    assert.equal(sanitizeFavicon(overlongHttp, '/fallback.ico'), '/fallback.ico');
  });
});

describe('sanitizeTags', () => {
  it('trims, filters invalid entries, and caps both tag length and count', () => {
    const raw = [
      '  react  ',
      '',
      '   ',
      42,
      null,
      'x'.repeat(MAX_TAG_LENGTH + 15),
      ...Array.from({ length: MAX_LINK_TAGS + 5 }, (_, i) => `tag-${i}`),
    ];
    const result = sanitizeTags(raw);
    assert.equal(result.length, MAX_LINK_TAGS);
    assert.equal(result[0], 'react');
    assert.equal(result[1].length, MAX_TAG_LENGTH);
    assert.deepEqual(sanitizeTags('not-an-array'), []);
  });
});

describe('clampReadingMinutes', () => {
  it('clamps numeric values to [0, 1000] and falls back to 0 on invalid input', () => {
    assert.equal(clampReadingMinutes(-12), 0);
    assert.equal(clampReadingMinutes(0), 0);
    assert.equal(clampReadingMinutes(7.6), 8);
    assert.equal(clampReadingMinutes('42'), 42);
    assert.equal(clampReadingMinutes(5000), 1000);
    assert.equal(clampReadingMinutes(Number.NaN), 0);
    assert.equal(clampReadingMinutes(Number.POSITIVE_INFINITY), 0);
    assert.equal(clampReadingMinutes('abc'), 0);
    assert.equal(clampReadingMinutes(undefined), 0);
  });
});

describe('mergeCloudSnapshotLinks', () => {
  it('preserves unconfirmed local creates with pending overrides and drops deleted/seen links', () => {
    const cloudLink = makeLink({
      id: 'cloud-1',
      folder_id: 'f1',
      url: 'https://example.com/cloud',
      order_index: 0,
    });
    const pendingCreate = makeLink({
      id: 'local-new',
      folder_id: 'f1',
      url: 'https://example.com/new',
      order_index: 5,
    });
    const alreadyRestoring = makeLink({
      id: 'local-restoring',
      folder_id: 'f1',
      url: 'https://example.com/restoring',
      order_index: 1,
    });
    const deletedOnOtherDevice = makeLink({
      id: 'seen-before',
      folder_id: 'f1',
      url: 'https://example.com/deleted-remotely',
    });
    const explicitlyDeleted = makeLink({
      id: 'deleted-here',
      folder_id: 'f1',
      url: 'https://example.com/deleted-here',
    });
    const duplicateUrlCreate = makeLink({
      id: 'local-dup-url',
      folder_id: 'f1',
      url: 'https://www.example.com/cloud/?utm_source=test',
    });

    const merged = mergeCloudSnapshotLinks({
      cloudLinks: [cloudLink],
      localLinks: [
        pendingCreate,
        alreadyRestoring,
        deletedOnOtherDevice,
        explicitlyDeleted,
        duplicateUrlCreate,
      ],
      folderIds: new Set(['f1', 'f2']),
      explicitlyDeletedIds: new Set(['deleted-here']),
      restoringIds: new Set(['local-restoring']),
      pendingLocalCreateIds: new Set([
        'local-new',
        'local-restoring',
        'deleted-here',
        'local-dup-url',
      ]),
      everSeenCloudIds: new Set(['seen-before']),
      pendingOverrides: new Map([
        ['local-new', { folder_id: 'f2', order_index: 0 }],
      ]),
    });

    assert.deepEqual(
      merged.links.map((l) => l.id),
      ['cloud-1', 'local-new', 'local-restoring']
    );
    const overridden = merged.links.find((l) => l.id === 'local-new');
    assert.ok(overridden);
    assert.equal(overridden.folder_id, 'f2');
    assert.equal(overridden.order_index, 0);

    // Only local-new needs to be queued for restore (local-restoring is already in-flight)
    assert.deepEqual(
      merged.toRestore.map((l) => l.id),
      ['local-new']
    );
  });
});

describe('planWorkspaceSeed', () => {
  it('emits parent folders before children and pulls in ancestors of planned child folders', () => {
    const grandParent = makeFolder({ id: 'gp', parent_id: null, order_index: 5 });
    const parent = makeFolder({ id: 'p', parent_id: 'gp', order_index: 3 });
    const child = makeFolder({ id: 'c', parent_id: 'p', order_index: 0 });
    const childLink = makeLink({
      id: 'lnk-c',
      folder_id: 'c',
      url: 'https://example.com/nested',
    });

    // Listed child-first with lower order_index to ensure topological ordering overrides raw order
    const plan = planWorkspaceSeed(
      { folders: [child, parent, grandParent], links: [childLink] },
      { folders: [], links: [] },
      'uid-12345678'
    );

    const ids = plan.folders.map((f) => f.id);
    assert.deepEqual(ids, ['gp', 'p', 'c']);
    assert.equal(plan.links.length, 1);
    assert.equal(plan.links[0].folder_id, 'c');
  });

  it('breaks folder cycles safely without losing folders and filters non-http(s) links', () => {
    const cycA = makeFolder({ id: 'cyc-a', parent_id: 'cyc-b', order_index: 0 });
    const cycB = makeFolder({ id: 'cyc-b', parent_id: 'cyc-a', order_index: 1 });
    const goodLink = makeLink({
      id: 'lnk-good',
      folder_id: 'cyc-a',
      url: 'https://example.com/ok',
    });
    const badSchemeLink = makeLink({
      id: 'lnk-bad',
      folder_id: 'cyc-a',
      url: 'javascript:alert(1)',
    });

    const plan = planWorkspaceSeed(
      { folders: [cycA, cycB], links: [goodLink, badSchemeLink] },
      { folders: [], links: [] },
      'uid-12345678'
    );

    assert.equal(plan.folders.length, 2);
    // Cycle must be broken: at least one node promoted to root (parent_id === null)
    assert.ok(plan.folders.some((f) => f.parent_id === null));
    // And parent appears before child if one still points to the other
    const indexById = new Map(plan.folders.map((f, idx) => [f.id, idx]));
    for (const f of plan.folders) {
      if (f.parent_id) {
        assert.ok(
          (indexById.get(f.parent_id) ?? Infinity) < (indexById.get(f.id) ?? -1)
        );
      }
    }
    assert.deepEqual(
      plan.links.map((l) => l.id),
      ['lnk-good']
    );
  });
});
