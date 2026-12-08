import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canSetFolderParent,
  clusterGroupLinksBySource,
  consolidateLinksAcrossGroups,
  deduplicateLinks,
  moveAndReorderGroupLinks,
  normalizeLinkUrlKey,
  validateLinkPatch,
  validateUserUrlInput,
} from '../lib/kanban-rules';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_URL_LENGTH,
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
    title: 'Example Article',
    description: 'Some description',
    image_url: null,
    favicon: 'https://example.com/favicon.ico',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 3,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('validateUserUrlInput', () => {
  it('accepts valid domains, localhost, IPv4, and IPv6 literals', () => {
    assert.deepEqual(validateUserUrlInput('example.com/docs'), {
      ok: true,
      url: 'https://example.com/docs',
    });
    assert.deepEqual(validateUserUrlInput('https://sub.example.org/a?x=1'), {
      ok: true,
      url: 'https://sub.example.org/a?x=1',
    });
    assert.deepEqual(validateUserUrlInput('http://localhost:3000/board'), {
      ok: true,
      url: 'http://localhost:3000/board',
    });
    assert.deepEqual(validateUserUrlInput('http://192.168.1.10:8080/'), {
      ok: true,
      url: 'http://192.168.1.10:8080/',
    });
    assert.deepEqual(validateUserUrlInput('http://[::1]:3000/'), {
      ok: true,
      url: 'http://[::1]:3000/',
    });
  });

  it('rejects empty or whitespace-only input with reason "empty"', () => {
    assert.deepEqual(validateUserUrlInput(''), { ok: false, reason: 'empty' });
    assert.deepEqual(validateUserUrlInput('   \t\n '), { ok: false, reason: 'empty' });
  });

  it('rejects invalid schemes, spaces, bare dotless hosts, and numeric IPv4 shorthand', () => {
    const invalidInputs = [
      'javascript:alert(1)',
      'ftp://example.com/file',
      'mailto:user@example.com',
      '//evil.com/path',
      'https:///missing-host',
      'https://example.com/has space',
      'notadomain',
      '12345',
    ];
    for (const input of invalidInputs) {
      assert.deepEqual(
        validateUserUrlInput(input),
        { ok: false, reason: 'invalid' },
        `expected invalid for "${input}"`
      );
    }
  });

  it('enforces MAX_LINK_URL_LENGTH (2048) with reason "too-long"', () => {
    const base = 'https://example.com/';
    const exactLimit = base + 'a'.repeat(MAX_LINK_URL_LENGTH - base.length);
    assert.equal(exactLimit.length, MAX_LINK_URL_LENGTH);
    assert.equal(validateUserUrlInput(exactLimit).ok, true);

    const overLimit = exactLimit + 'b';
    assert.deepEqual(validateUserUrlInput(overLimit), {
      ok: false,
      reason: 'too-long',
    });
  });
});

describe('normalizeLinkUrlKey', () => {
  it('strips tracking params while preserving content params and path case', () => {
    const withTrackers = normalizeLinkUrlKey(
      'https://www.Example.com/Docs/CaseSensitive/?utm_source=x&fbclid=abc&b=2&a=1&gclid=99'
    );
    const clean = normalizeLinkUrlKey('http://m.example.com/Docs/CaseSensitive?a=1&b=2');
    assert.equal(withTrackers, clean);
    assert.equal(withTrackers, 'example.com/Docs/CaseSensitive?a=1&b=2');
  });

  it('canonicalizes YouTube video URLs across formats and excludes videoseries', () => {
    const id = 'dQw4w9WgXcQ';
    assert.equal(
      normalizeLinkUrlKey(`https://youtu.be/${id}?si=sharetoken&t=42`),
      `youtube.com/watch?v=${id}`
    );
    assert.equal(
      normalizeLinkUrlKey(`https://www.youtube.com/watch?v=${id}&feature=youtu.be`),
      `youtube.com/watch?v=${id}`
    );
    assert.equal(
      normalizeLinkUrlKey(`https://m.youtube.com/shorts/${id}`),
      `youtube.com/watch?v=${id}`
    );
    assert.equal(
      normalizeLinkUrlKey(`https://www.youtube-nocookie.com/embed/${id}`),
      `youtube.com/watch?v=${id}`
    );

    const playlistKey = normalizeLinkUrlKey(
      'https://www.youtube.com/embed/videoseries?list=PL12345'
    );
    assert.notEqual(playlistKey, 'youtube.com/watch?v=videoseries');
    assert.equal(playlistKey, 'youtube.com/embed/videoseries?list=PL12345');
  });

  it('preserves meaningful URL fragments while ignoring bare trailing #', () => {
    const inboxA = normalizeLinkUrlKey('https://mail.google.com/mail/#inbox/msg1');
    const inboxB = normalizeLinkUrlKey('https://mail.google.com/mail/#inbox/msg2');
    assert.notEqual(inboxA, inboxB);
    assert.equal(inboxA, 'mail.google.com/mail#inbox/msg1');

    assert.equal(
      normalizeLinkUrlKey('https://example.com/guide#'),
      normalizeLinkUrlKey('https://example.com/guide')
    );
  });
});

describe('consolidateLinksAcrossGroups & deduplicateLinks', () => {
  it('merges duplicate URLs preferring real title and non-proxy favicon', () => {
    const folders = [
      makeFolder({ id: 'f1', order_index: 0 }),
      makeFolder({ id: 'f2', order_index: 1 }),
    ];
    const earlierStub = makeLink({
      id: 'lnk-early',
      folder_id: 'f1',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=share',
      domain: 'youtube.com',
      title: 'YouTube',
      favicon: 'https://www.google.com/s2/favicons?domain=youtube.com&sz=32',
      description: 'Saved web reference from youtube.com',
      order_index: 0,
      created_at: '2026-01-01T00:00:00.000Z',
    });
    const laterRich = makeLink({
      id: 'lnk-rich',
      folder_id: 'f2',
      url: 'https://youtu.be/dQw4w9WgXcQ',
      domain: 'youtube.com',
      title: 'Real Video Title',
      favicon: 'https://www.youtube.com/favicon.ico',
      description: 'YouTube video by Rick Astley.',
      channel_name: 'Rick Astley',
      video_duration: '3:33',
      order_index: 0,
      created_at: '2026-01-02T00:00:00.000Z',
    });
    const distinctInF2 = makeLink({
      id: 'lnk-other',
      folder_id: 'f2',
      url: 'https://example.org/post',
      domain: 'example.org',
      title: 'Distinct Post',
      order_index: 1,
      created_at: '2026-01-03T00:00:00.000Z',
    });

    const dedup = deduplicateLinks([earlierStub, laterRich, distinctInF2], folders);
    assert.equal(dedup.links.length, 2);
    assert.deepEqual(
      dedup.removedLinks.map((l) => l.id),
      ['lnk-rich']
    );
    assert.equal(dedup.updatedKeptLinks.length, 1);

    const kept = dedup.links.find((l) => l.id === 'lnk-early');
    assert.ok(kept);
    assert.equal(kept.title, 'Real Video Title');
    assert.equal(kept.favicon, 'https://www.youtube.com/favicon.ico');
    assert.equal(kept.channel_name, 'Rick Astley');
    assert.equal(kept.video_duration, '3:33');

    const remainingF2 = dedup.links.find((l) => l.id === 'lnk-other');
    assert.ok(remainingF2);
    assert.equal(remainingF2.folder_id, 'f2');
    assert.equal(remainingF2.order_index, 0);

    const consolidated = consolidateLinksAcrossGroups(
      [earlierStub, laterRich, distinctInF2],
      folders
    );
    assert.deepEqual(consolidated.links, dedup.links);
    assert.deepEqual(consolidated.removedDuplicateLinks, dedup.removedLinks);
  });

  it('keeps a pinned link even when an older duplicate exists', () => {
    const older = makeLink({
      id: 'lnk-old',
      url: 'https://example.com/a',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    const pinned = makeLink({
      id: 'lnk-pin',
      url: 'https://www.example.com/a/?utm_medium=email',
      created_at: '2026-01-05T00:00:00.000Z',
    });

    const result = deduplicateLinks([older, pinned], [], new Set(['lnk-pin']));
    assert.deepEqual(
      result.links.map((l) => l.id),
      ['lnk-pin']
    );
    assert.deepEqual(
      result.removedLinks.map((l) => l.id),
      ['lnk-old']
    );
  });
});

describe('validateLinkPatch', () => {
  const folders = [makeFolder({ id: 'f1' })];

  it('accepts valid favicon, scrape_status, folder_id, and status patches', () => {
    assert.equal(
      validateLinkPatch(
        {
          folder_id: 'f1',
          status: LinkStatus.READING,
          title: 'Updated',
          image_url: 'https://cdn.example.com/cover.png',
          favicon: 'https://example.com/favicon.ico',
          scrape_status: 'ok',
        },
        folders
      ),
      null
    );
    assert.equal(
      validateLinkPatch(
        { folder_id: null, favicon: '/favicon.ico', scrape_status: 'degraded' },
        folders
      ),
      null
    );
    assert.equal(
      validateLinkPatch({ favicon: '', scrape_status: 'manual' }, folders),
      null
    );
  });

  it('rejects javascript:, protocol-relative //evil.com favicons, and invalid fields', () => {
    assert.equal(
      validateLinkPatch({ favicon: 'javascript:alert(1)' }, folders),
      'invalid-favicon'
    );
    assert.equal(
      validateLinkPatch({ favicon: '//evil.com/icon.png' }, folders),
      'invalid-favicon'
    );
    assert.equal(
      validateLinkPatch({ image_url: 'javascript:alert(1)' }, folders),
      'invalid-image-url'
    );
    assert.equal(
      validateLinkPatch({ scrape_status: 'pending' }, folders),
      'invalid-scrape-status'
    );
    assert.equal(
      validateLinkPatch({ folder_id: 'missing-folder' }, folders),
      'unknown-folder'
    );
  });
});

describe('canSetFolderParent', () => {
  it('blocks self-parenting, cycles, and nesting deeper than 3 levels', () => {
    const root = makeFolder({ id: 'root', parent_id: null });
    const child = makeFolder({ id: 'child', parent_id: 'root' });
    const grand = makeFolder({ id: 'grand', parent_id: 'child' });
    const standalone = makeFolder({ id: 'solo', parent_id: null });
    const folders = [root, child, grand, standalone];

    // Valid moves
    assert.equal(canSetFolderParent(folders, 'grand', null), true);
    assert.equal(canSetFolderParent(folders, 'solo', 'child'), true); // depth 3

    // Self-parenting & unknown parent
    assert.equal(canSetFolderParent(folders, 'root', 'root'), false);
    assert.equal(canSetFolderParent(folders, 'solo', 'unknown'), false);

    // Cycle detection (ancestor -> descendant)
    assert.equal(canSetFolderParent(folders, 'root', 'child'), false);
    assert.equal(canSetFolderParent(folders, 'root', 'grand'), false);

    // Depth > 3: placing a leaf under a depth-3 node
    assert.equal(canSetFolderParent(folders, 'solo', 'grand'), false);

    // Depth > 3: moving a 2-level subtree (`child` -> `grand`) under a depth-2 parent
    const otherRoot = makeFolder({ id: 'r2', parent_id: null });
    const otherChild = makeFolder({ id: 'c2', parent_id: 'r2' });
    const expanded = [...folders, otherRoot, otherChild];
    assert.equal(canSetFolderParent(expanded, 'child', 'r2'), true); // 1 + 2 = 3
    assert.equal(canSetFolderParent(expanded, 'child', 'c2'), false); // 2 + 2 = 4 > 3
  });
});

describe('clusterGroupLinksBySource', () => {
  it('clusters adjacent same-source links without pulling non-adjacent siblings', () => {
    const a1 = makeLink({
      id: 'a1',
      url: 'https://github.com/org/repo1',
      domain: 'github.com',
      favicon: 'https://www.google.com/s2/favicons?domain=github.com&sz=32',
      order_index: 0,
    });
    const a2 = makeLink({
      id: 'a2',
      url: 'https://github.com/org/repo2',
      domain: 'github.com',
      favicon: 'https://github.com/favicon.ico',
      order_index: 1,
    });
    const b1 = makeLink({
      id: 'b1',
      url: 'https://news.ycombinator.com/item?id=1',
      domain: 'news.ycombinator.com',
      order_index: 2,
    });
    const a3 = makeLink({
      id: 'a3',
      url: 'https://github.com/org/repo3',
      domain: 'github.com',
      order_index: 3,
    });

    const clustered = clusterGroupLinksBySource([a3, b1, a2, a1]);
    assert.equal(clustered.subGroups.length, 1);
    assert.equal(clustered.subGroups[0].key, 'domain:github.com');
    assert.equal(clustered.subGroups[0].favicon, 'https://github.com/favicon.ico');
    assert.deepEqual(
      clustered.subGroups[0].links.map((l) => l.id),
      ['a1', 'a2']
    );
    assert.deepEqual(
      clustered.items.map((item) => item.type),
      ['subgroup', 'link', 'link']
    );
    assert.deepEqual(
      clustered.standaloneLinks.map((l) => l.id),
      ['b1', 'a3']
    );
  });
});

describe('moveAndReorderGroupLinks', () => {
  it('reorders within a lane and normalizes contiguous 0..n-1 indices across lanes', () => {
    const l1 = makeLink({ id: 'l1', folder_id: 'f1', url: 'https://a.com/1', domain: 'a.com', order_index: 0 });
    const l2 = makeLink({ id: 'l2', folder_id: 'f1', url: 'https://b.com/1', domain: 'b.com', order_index: 1 });
    const l3 = makeLink({ id: 'l3', folder_id: 'f1', url: 'https://c.com/1', domain: 'c.com', order_index: 2 });
    const l4 = makeLink({ id: 'l4', folder_id: 'f2', url: 'https://a.com/2', domain: 'a.com', order_index: 0 });
    const l5 = makeLink({ id: 'l5', folder_id: 'f2', url: 'https://d.com/1', domain: 'd.com', order_index: 1 });

    // Within-lane move: l3 before l1
    const inLane = moveAndReorderGroupLinks([l1, l2, l3], {
      linkId: 'l3',
      targetFolderId: 'f1',
      targetLinkId: 'l1',
      position: 'before',
    });
    assert.deepEqual(
      inLane.map((l) => [l.id, l.order_index]),
      [
        ['l3', 0],
        ['l1', 1],
        ['l2', 2],
      ]
    );

    // Cross-folder move without targetLinkId clusters after last same-source link in destination
    const cross = moveAndReorderGroupLinks([l1, l2, l3, l4, l5], {
      linkId: 'l1',
      targetFolderId: 'f2',
    });
    const f1Links = cross.filter((l) => l.folder_id === 'f1');
    const f2Links = cross.filter((l) => l.folder_id === 'f2');
    assert.deepEqual(
      f1Links.map((l) => [l.id, l.order_index]),
      [
        ['l2', 0],
        ['l3', 1],
      ]
    );
    assert.deepEqual(
      f2Links.map((l) => [l.id, l.order_index]),
      [
        ['l4', 0],
        ['l1', 1],
        ['l5', 2],
      ]
    );
  });
});
