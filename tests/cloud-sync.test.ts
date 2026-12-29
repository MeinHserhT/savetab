import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCloudFolderFields,
  buildCloudLinkFields,
  buildCloudLinkUpdateFields,
  buildRepairedCloudLinkFieldsFromPatch,
  cascadeLinkIds,
  chunkWrites,
  clampOrderIndex,
  clampReadingMinutes,
  mergeCloudSnapshotLinks,
  planWorkspaceSeed,
  resolvePreservedCloudUrl,
  sanitizeCloudId,
  sanitizeFavicon,
  sanitizeTags,
  sanitizeUserPreferences,
} from '../lib/cloud-sync';
import { parseTabFlowBackupJson } from '../lib/tab-group-drop';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_ORDER_INDEX,
  MAX_TAG_LENGTH,
} from '../lib/types';

function utf8Bytes(str: string): number {
  return new TextEncoder().encode(str).length;
}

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
  it('accepts valid https URLs and safe root-relative paths', () => {
    assert.equal(
      sanitizeFavicon('https://example.com/favicon.ico'),
      'https://example.com/favicon.ico'
    );
    assert.equal(sanitizeFavicon('/icons/tab.svg'), '/icons/tab.svg');
  });

  it('rejects http:, protocol-relative //evil.com, javascript:, whitespace paths, and >2048 chars', () => {
    assert.equal(sanitizeFavicon('http://insecure.example.com/favicon.ico', ''), '');
    assert.equal(sanitizeFavicon('//evil.com/icon.png', '/fallback.ico'), '/fallback.ico');
    assert.equal(sanitizeFavicon('javascript:alert(1)', '/fallback.ico'), '/fallback.ico');
    assert.equal(sanitizeFavicon('data:image/png;base64,AAAA', ''), '');
    assert.equal(sanitizeFavicon('/bad path/icon.png', '/fallback.ico'), '/fallback.ico');

    const overlongRelative = '/' + 'a'.repeat(2048);
    assert.equal(overlongRelative.length, 2049);
    assert.equal(sanitizeFavicon(overlongRelative, '/fallback.ico'), '/fallback.ico');

    const overlongHttps = 'https://example.com/' + 'a'.repeat(2050);
    assert.equal(sanitizeFavicon(overlongHttps, '/fallback.ico'), '/fallback.ico');
  });
});

describe('sanitizeTags', () => {
  it('trims, UTF-8 truncates, deduplicates, filters invalid entries, and caps tag count', () => {
    const raw = [
      '  react  ',
      'react',
      '',
      '   ',
      42,
      null,
      'x'.repeat(MAX_TAG_LENGTH + 15),
      '日本語の長いタグテスト文字列超える',
      ...Array.from({ length: MAX_LINK_TAGS + 5 }, (_, i) => `tag-${i}`),
    ];
    const result = sanitizeTags(raw);
    assert.equal(result.length, MAX_LINK_TAGS);
    assert.equal(result[0], 'react');
    assert.equal(result[1].length, MAX_TAG_LENGTH);
    assert.ok(utf8Bytes(result[2]) <= MAX_TAG_LENGTH);
    assert.deepEqual(sanitizeTags('not-an-array'), []);
  });
});

describe('clampReadingMinutes & clampOrderIndex', () => {
  it('clamps numeric reading_minutes to [0, 1000] and falls back to 0 on invalid input', () => {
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

  it('preserves sparse float order_index values up to MAX_ORDER_INDEX', () => {
    assert.equal(clampOrderIndex(0, 1024), 0);
    assert.equal(clampOrderIndex(512.5, 0), 512.5);
    assert.equal(clampOrderIndex(1_500_000, 0), 1_500_000);
    assert.equal(clampOrderIndex(MAX_ORDER_INDEX + 999, 0), MAX_ORDER_INDEX);
    assert.equal(clampOrderIndex(-10, 1024), 0);
    assert.equal(clampOrderIndex(Number.NaN, 1024), 1024);
  });
});

describe('buildCloudLinkFields & buildCloudLinkUpdateFields', () => {
  it('enforces UTF-8 byte caps, HTTPS asset filtering, sparse order_index, and URL/domain updates', () => {
    const link = makeLink({
      id: 'lnk-1',
      url: 'https://example.com/vi',
      title: 'Tiếng Việt dài '.repeat(30),
      description: 'Mô tả rất dài bằng Tiếng Việt '.repeat(120),
      channel_name: 'Kênh YouTube Việt Nam '.repeat(15),
      image_url: 'http://insecure.example.com/pic.png',
      favicon: 'http://insecure.example.com/favicon.ico',
      order_index: 1536.25,
      tags: ['tiếng-việt-rất-dài-quá-giới-hạn-bốn-mươi-byte', 'ok'],
    });
    const fields = buildCloudLinkFields(link, {
      id: 'lnk-1',
      userId: 'u1',
      folderId: 'f1',
    });

    assert.ok(utf8Bytes(String(fields.title)) <= MAX_LINK_TITLE_LENGTH);
    assert.ok(utf8Bytes(String(fields.description)) <= MAX_LINK_DESCRIPTION_LENGTH);
    assert.ok(
      typeof fields.channel_name === 'string' &&
        utf8Bytes(fields.channel_name) <= MAX_CHANNEL_NAME_LENGTH
    );
    assert.equal(fields.image_url, '');
    assert.equal(fields.favicon, '/favicon.ico');
    assert.equal(fields.order_index, 1536.25);
    assert.ok(
      Array.isArray(fields.tags) &&
        fields.tags.every((t) => typeof t === 'string' && utf8Bytes(t) <= MAX_TAG_LENGTH)
    );

    const update = buildCloudLinkUpdateFields({
      url: 'https://www.NewSite.dev/articles/1',
      order_index: 2560.5,
      image_url: 'http://legacy.example.com/cover.jpg',
      favicon: 'https://newsite.dev/favicon.ico',
    });
    assert.equal(update.url, 'https://www.newsite.dev/articles/1');
    assert.equal(update.domain, 'newsite.dev');
    assert.equal(update.order_index, 2560.5);
    assert.equal(update.image_url, '');
    assert.equal(update.favicon, 'https://newsite.dev/favicon.ico');
  });
});

describe('resolvePreservedCloudUrl & buildRepairedCloudLinkFieldsFromPatch', () => {
  it('preserves valid stored URLs verbatim and repairs whitespace or invalid legacy URLs', () => {
    // Already valid http(s) URL without trailing slash or with mixed host casing stays verbatim
    assert.equal(
      resolvePreservedCloudUrl('https://Example.com', 'https://fallback.dev/'),
      'https://Example.com'
    );
    assert.equal(
      resolvePreservedCloudUrl('https://GitHub.com/Org/Repo', 'https://fallback.dev/'),
      'https://GitHub.com/Org/Repo'
    );
    // Whitespace-padded or internal-space URLs fail firestore.rules isHttpUrl and must normalize
    assert.equal(
      resolvePreservedCloudUrl('  https://example.com/a  ', 'https://fallback.dev/'),
      'https://example.com/a'
    );
    assert.equal(
      resolvePreservedCloudUrl('https://example.com/hello world', 'https://fallback.dev/'),
      'https://example.com/hello%20world'
    );
    // Non-http(s) or empty stored URL falls back to normalized fallbackUrl
    assert.equal(
      resolvePreservedCloudUrl('javascript:alert(1)', 'https://fallback.dev'),
      'https://fallback.dev/'
    );
    assert.equal(
      resolvePreservedCloudUrl(null, 'https://fallback.dev/page'),
      'https://fallback.dev/page'
    );
  });

  it('repairs legacy link fields when applying a group-move patch while preserving unchanged URLs', () => {
    const legacyLink = makeLink({
      id: 'legacy-raw-id',
      folder_id: 'f1',
      url: 'https://Example.com',
      domain: 'example.com',
      title: 'Tiếng Việt tiêu đề dài '.repeat(25),
      image_url: 'http://insecure.example.com/thumb.jpg',
      favicon: 'http://insecure.example.com/favicon.ico',
      reading_minutes: 9999,
      tags: ['', '  ', 'thẻ-tiếng-việt-rất-dài-vượt-quá-bốn-mươi-byte', 'keep'],
    });

    const repaired = buildRepairedCloudLinkFieldsFromPatch(
      legacyLink,
      'https://Example.com',
      {
        folder_id: 'f2',
        order_index: 1536.5,
      },
      {
        id: 'lnk-doc-1',
        userId: 'u1',
        resolvedFolderId: 'f2',
        fallbackFolderId: 'fld-default',
      }
    );

    assert.equal(repaired.id, 'lnk-doc-1');
    assert.equal(repaired.user_id, 'u1');
    assert.equal(repaired.folder_id, 'f2');
    assert.equal(repaired.url, 'https://Example.com');
    assert.equal(repaired.order_index, 1536.5);
    assert.equal(repaired.image_url, '');
    assert.equal(repaired.favicon, '/favicon.ico');
    assert.equal(repaired.reading_minutes, 1000);
    assert.ok(utf8Bytes(String(repaired.title)) <= MAX_LINK_TITLE_LENGTH);
    assert.ok(
      Array.isArray(repaired.tags) &&
        repaired.tags.length === 2 &&
        repaired.tags.every(
          (t) => typeof t === 'string' && utf8Bytes(t) >= 1 && utf8Bytes(t) <= MAX_TAG_LENGTH
        )
    );

    // Explicit URL + favicon clear patches override existing values cleanly
    const withUrlEdit = buildRepairedCloudLinkFieldsFromPatch(
      legacyLink,
      'https://Example.com',
      {
        url: 'https://www.UpdatedSite.org/docs',
        favicon: '',
        tags: ['clean'],
      },
      {
        id: 'lnk-doc-1',
        userId: 'u1',
        fallbackFolderId: 'fld-default',
      }
    );
    assert.equal(withUrlEdit.url, 'https://www.updatedsite.org/docs');
    assert.equal(withUrlEdit.domain, 'updatedsite.org');
    assert.equal(withUrlEdit.folder_id, 'f1');
    assert.equal(withUrlEdit.favicon, '');
    assert.deepEqual(withUrlEdit.tags, ['clean']);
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

  it('compares sanitized cloud IDs so non-conforming guest IDs never duplicate or collide on re-seed', () => {
    const guestFolder = makeFolder({ id: 'team/work 1', name: 'Team Work' });
    const collidingGuestFolder = makeFolder({ id: 'team work/1', name: 'Dup Collide' });
    const guestLink = makeLink({
      id: 'tab 1/a',
      folder_id: 'team/work 1',
      url: 'https://example.com/one',
    });

    assert.equal(sanitizeCloudId('team/work 1', 'fld'), 'team-work-1');
    assert.equal(sanitizeCloudId('tab 1/a', 'lnk'), 'tab-1-a');

    // First seed: produces sanitized IDs and deduplicates colliding folder IDs
    const firstPlan = planWorkspaceSeed(
      { folders: [guestFolder, collidingGuestFolder], links: [guestLink] },
      { folders: [], links: [] },
      'uid-12345678'
    );
    assert.deepEqual(
      firstPlan.folders.map((f) => f.id),
      ['team-work-1']
    );
    assert.deepEqual(
      firstPlan.links.map((l) => [l.id, l.folder_id]),
      [['tab-1-a', 'team-work-1']]
    );

    // Second seed when cloud already has the sanitized IDs: nothing re-seeded!
    const secondPlan = planWorkspaceSeed(
      { folders: [guestFolder], links: [guestLink] },
      { folders: firstPlan.folders, links: firstPlan.links },
      'uid-12345678'
    );
    assert.equal(secondPlan.folders.length, 0);
    assert.equal(secondPlan.links.length, 0);
  });
});

describe('parseTabFlowBackupJson domain spoofing protection', () => {
  it('ignores spoofed backup domain fields and derives canonical hostname from URL (including IDN Punycode)', () => {
    const backupJson = JSON.stringify({
      folders: [{ id: 'f1', name: 'Imported', parent_id: null, order_index: 0 }],
      links: [
        {
          id: 'l1',
          folder_id: 'f1',
          url: 'https://www.attacker.example/phish',
          domain: 'accounts.google.com',
          title: 'Login',
        },
        {
          id: 'l2',
          folder_id: 'f1',
          url: 'https://münchen.example/guide',
          domain: 'bank.example',
          title: 'Guide',
        },
      ],
    });

    const parsed = parseTabFlowBackupJson(backupJson);
    assert.ok(parsed);
    assert.equal(parsed.links.length, 2);
    assert.equal(parsed.links[0].domain, 'attacker.example');
    assert.equal(parsed.links[1].domain, 'xn--mnchen-3ya.example');

    const cloudFields = buildCloudLinkFields(
      makeLink({
        id: 'l1',
        url: parsed.links[0].url,
        domain: parsed.links[0].domain ?? 'example.com',
      }),
      { id: 'l1', userId: 'u1', folderId: 'f1' }
    );
    assert.equal(cloudFields.domain, 'attacker.example');
  });

  it('preserves sparse order_index > 10000, cross-folder duplicates, UTF-8 byte caps, and pinned/original_title/http_status fields', () => {
    const backupJson = JSON.stringify({
      folders: [
        { id: 'f1', name: 'Work', parent_id: null, order_index: 15360.5, pinned: true },
        { id: 'f2', name: 'Ref', parent_id: null, order_index: 30720.25, pinned: false },
      ],
      links: [
        {
          id: 'l1',
          folder_id: 'f1',
          url: 'https://example.com/shared',
          title: 'Tiếng Việt tiêu đề rất dài '.repeat(25),
          original_title: '元のタイトル',
          order_index: 20480.75,
          pinned: true,
          http_status: 404,
        },
        {
          id: 'l2',
          folder_id: 'f2',
          url: 'https://example.com/shared#section',
          title: 'Copy in Ref',
          order_index: 40960.5,
        },
      ],
    });

    const parsed = parseTabFlowBackupJson(backupJson);
    assert.ok(parsed);
    assert.equal(parsed.folders[0].order_index, 15360.5);
    assert.equal(parsed.folders[0].pinned, true);
    assert.equal(parsed.links.length, 2);
    assert.equal(parsed.links[0].order_index, 20480.75);
    assert.equal(parsed.links[0].pinned, true);
    assert.equal(parsed.links[0].original_title, '元のタイトル');
    assert.equal(parsed.links[0].http_status, 404);
    assert.ok(utf8Bytes(parsed.links[0].title ?? '') <= MAX_LINK_TITLE_LENGTH);
    assert.equal(parsed.links[1].folder_id, 'f2');
    assert.equal(parsed.links[1].order_index, 40960.5);
  });
});

describe('cloud-sync hardening regressions (Wave A)', () => {
  it('buildCloudFolderFields enforces UTF-8 caps, color fallback, self-parent prevention, and order_index clamping', () => {
    const fields = buildCloudFolderFields(
      {
        name: 'Nhóm Tiếng Việt '.repeat(20),
        parent_id: 'fld-self',
        color: 'not-a-color' as Folder['color'],
        collapsed: true,
        pinned: true,
        order_index: MAX_ORDER_INDEX + 999,
      },
      { id: 'fld-self', userId: 'uid-1' }
    );
    assert.equal(fields.user_id, 'uid-1');
    assert.equal(fields.parent_id, null);
    assert.equal(fields.color, 'blue');
    assert.equal(fields.collapsed, true);
    assert.equal(fields.pinned, true);
    assert.equal(fields.order_index, MAX_ORDER_INDEX);
    assert.ok(utf8Bytes(String(fields.name)) <= 120);
  });

  it('sanitizeUserPreferences preserves valid fields and drops invalid or empty objects', () => {
    assert.equal(sanitizeUserPreferences(null), null);
    assert.equal(sanitizeUserPreferences({ theme: 'neon', viewMode: 'grid' }), null);
    assert.deepEqual(
      sanitizeUserPreferences({
        theme: 'light',
        cardDensity: 'compact',
        viewMode: 'list',
        autoTranslateCjk: false,
        bogus: 123,
      }),
      {
        theme: 'light',
        cardDensity: 'compact',
        viewMode: 'list',
        autoTranslateCjk: false,
      }
    );
  });

  it('chunkWrites splits operations at exact chunk boundaries and cascadeLinkIds includes visible and hidden cloud twins', () => {
    assert.deepEqual(chunkWrites([], 200), []);
    assert.equal(chunkWrites(Array.from({ length: 200 }, (_, i) => i), 200).length, 1);
    const chunks = chunkWrites(Array.from({ length: 450 }, (_, i) => i), 200);
    assert.deepEqual(
      chunks.map((c) => c.length),
      [200, 200, 50]
    );

    const ids = cascadeLinkIds({
      folderIds: new Set(['f1', 'f1-child']),
      visibleLinks: [
        makeLink({ id: 'l1', folder_id: 'f1', url: 'https://a.com' }),
        makeLink({ id: 'l-keep', folder_id: 'f2', url: 'https://keep.com' }),
      ],
      cloudLinks: [
        makeLink({ id: 'l1', folder_id: 'f1', url: 'https://a.com' }),
        makeLink({ id: 'l-twin', folder_id: 'f1-child', url: 'https://a.com' }),
      ],
    });
    assert.deepEqual(ids.sort(), ['l-twin', 'l1']);
  });

  it('rejects backslash root-relative favicons, normalizes Firestore reserved __id__ names, and blocks blank folder_id updates', () => {
    assert.equal(sanitizeFavicon('/\\evil.com/icon.png'), '');
    assert.equal(sanitizeFavicon('//evil.com/icon.png'), '');
    assert.equal(sanitizeFavicon('/favicon.ico'), '/favicon.ico');

    const safeReserved1 = sanitizeCloudId('__ungrouped__', 'fld');
    const safeReserved2 = sanitizeCloudId('__name__', 'fld');
    assert.equal(/^__.*__$/.test(safeReserved1), false);
    assert.equal(/^__.*__$/.test(safeReserved2), false);
    assert.ok(safeReserved1.length > 0 && safeReserved2.length > 0);
    assert.notEqual(sanitizeCloudId('   ', 'lnk'), sanitizeCloudId('   ', 'lnk'));

    const blankFolderUpdate = buildCloudLinkUpdateFields({ folder_id: '   ' });
    assert.equal('folder_id' in blankFolderUpdate, false);
    const validFolderUpdate = buildCloudLinkUpdateFields({ folder_id: 'fld-target' });
    assert.equal(validFolderUpdate.folder_id, 'fld-target');
  });

  it('deduplicates ungrouped Guest links falling back into an existing cloud default folder during planWorkspaceSeed', () => {
    const cloudFolder = makeFolder({ id: 'fld-cloud-default', name: 'Saved Tabs' });
    const existingCloudLink = makeLink({
      id: 'lnk-cloud-1',
      folder_id: 'fld-cloud-default',
      url: 'https://example.com/already-there',
    });
    const guestUngroupedDup = makeLink({
      id: 'lnk-guest-dup',
      folder_id: null,
      url: 'https://example.com/already-there#section',
    });
    const guestUngroupedNew = makeLink({
      id: 'lnk-guest-new',
      folder_id: 'missing-folder',
      url: 'https://example.com/brand-new',
    });

    const plan = planWorkspaceSeed(
      { folders: [], links: [guestUngroupedDup, guestUngroupedNew] },
      { folders: [cloudFolder], links: [existingCloudLink] },
      'uid-test-123'
    );
    assert.equal(plan.folders.length, 0);
    assert.deepEqual(
      plan.links.map((l) => [l.id, l.folder_id]),
      [['lnk-guest-new', 'fld-cloud-default']]
    );
  });
});

