import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_ORDER_GAP,
  ORDER_INDEX_STEP,
  buildFolderTreeIndex,
  canSetFolderParent,
  changedOrderLinks,
  clusterGroupLinksBySource,
  computeReparentTargets,
  computeSparseOrderIndex,
  consolidateLinksAcrossGroups,
  createRandomSuffix,
  deduplicateLinks,
  moveAndReorderGroupLinks,
  normalizeLinkUrlKey,
  placeNewLinkInLane,
  placeRestoredLinkInLane,
  rebalanceSparseOrders,
  sanitizeChannelName,
  sanitizeDisplayName,
  sanitizeFaviconUrl,
  sanitizeFolderNameInput,
  sanitizeLinkDescription,
  sanitizeLinkPatch,
  sanitizeLinkTags,
  sanitizeLinkTitle,
  validateLinkPatch,
  validateUserUrlInput,
} from '../lib/kanban-rules';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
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

  it('strips URL hash fragments and canonicalizes mirror hosts while keeping distinct paths separate', () => {
    assert.equal(
      normalizeLinkUrlKey('https://well-kept-secrets.vercel.app/#/who-is-on-the-wire/1'),
      normalizeLinkUrlKey('https://well-kept-secrets.vercel.app')
    );
    assert.equal(
      normalizeLinkUrlKey('https://example.com/guide#section-2'),
      normalizeLinkUrlKey('https://example.com/guide')
    );
    assert.notEqual(
      normalizeLinkUrlKey('https://example.com/bai-1'),
      normalizeLinkUrlKey('https://example.com/bai-2')
    );
    assert.equal(
      normalizeLinkUrlKey('https://twitter.com/vercel/status/12345'),
      normalizeLinkUrlKey('https://x.com/vercel/status/12345')
    );
    assert.equal(
      normalizeLinkUrlKey('https://old.reddit.com/r/nextjs/comments/abc/title/'),
      normalizeLinkUrlKey('https://www.reddit.com/r/nextjs/comments/abc/title')
    );
    assert.equal(
      normalizeLinkUrlKey('https://en.m.wikipedia.org/wiki/Kanban'),
      normalizeLinkUrlKey('https://en.wikipedia.org/wiki/Kanban')
    );
  });
});

describe('consolidateLinksAcrossGroups & deduplicateLinks', () => {
  it('merges same-folder duplicate URLs preferring real metadata while keeping cross-folder copies and sparse order_index', () => {
    const folders = [
      makeFolder({ id: 'f1', order_index: 1024 }),
      makeFolder({ id: 'f2', order_index: 2048 }),
    ];
    const earlierStub = makeLink({
      id: 'lnk-early',
      folder_id: 'f1',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=share',
      domain: 'youtube.com',
      title: 'YouTube',
      favicon: 'https://www.google.com/s2/favicons?domain=youtube.com&sz=32',
      description: 'Saved web reference from youtube.com',
      order_index: 1024,
      created_at: '2026-01-01T00:00:00.000Z',
    });
    const sameFolderRich = makeLink({
      id: 'lnk-same-folder-rich',
      folder_id: 'f1',
      url: 'https://youtu.be/dQw4w9WgXcQ',
      domain: 'youtube.com',
      title: 'Real Video Title',
      favicon: 'https://www.youtube.com/favicon.ico',
      description: 'YouTube video by Rick Astley.',
      channel_name: 'Rick Astley',
      video_duration: '3:33',
      order_index: 2048,
      created_at: '2026-01-02T00:00:00.000Z',
    });
    const crossFolderCopy = makeLink({
      id: 'lnk-cross-folder',
      folder_id: 'f2',
      url: 'https://youtu.be/dQw4w9WgXcQ',
      domain: 'youtube.com',
      title: 'Real Video Title',
      order_index: 4096,
      created_at: '2026-01-02T00:00:00.000Z',
    });
    const distinctInF2 = makeLink({
      id: 'lnk-other',
      folder_id: 'f2',
      url: 'https://example.org/post',
      domain: 'example.org',
      title: 'Distinct Post',
      order_index: 8192,
      created_at: '2026-01-03T00:00:00.000Z',
    });

    const dedup = deduplicateLinks(
      [earlierStub, sameFolderRich, crossFolderCopy, distinctInF2],
      folders
    );
    assert.equal(dedup.links.length, 3);
    assert.deepEqual(
      dedup.removedLinks.map((l) => l.id),
      ['lnk-same-folder-rich']
    );
    assert.equal(dedup.updatedKeptLinks.length, 1);

    const kept = dedup.links.find((l) => l.id === 'lnk-early');
    assert.ok(kept);
    assert.equal(kept.title, 'Real Video Title');
    assert.equal(kept.favicon, 'https://www.youtube.com/favicon.ico');
    assert.equal(kept.channel_name, 'Rick Astley');
    assert.equal(kept.video_duration, '3:33');
    // Bug #1 regression check: sparse order_index values remain intact instead of resetting to 0..n-1.
    assert.equal(kept.order_index, 1024);

    const keptCross = dedup.links.find((l) => l.id === 'lnk-cross-folder');
    assert.ok(keptCross);
    assert.equal(keptCross.folder_id, 'f2');
    assert.equal(keptCross.order_index, 4096);

    const remainingF2 = dedup.links.find((l) => l.id === 'lnk-other');
    assert.ok(remainingF2);
    assert.equal(remainingF2.folder_id, 'f2');
    assert.equal(remainingF2.order_index, 8192);

    const consolidated = consolidateLinksAcrossGroups(
      [earlierStub, sameFolderRich, crossFolderCopy, distinctInF2],
      folders
    );
    assert.deepEqual(consolidated.links, dedup.links);
    assert.deepEqual(consolidated.removedDuplicateLinks, dedup.removedLinks);
  });

  it('keeps a pinned link even when an older same-folder duplicate exists', () => {
    const older = makeLink({
      id: 'lnk-old',
      folder_id: 'f1',
      url: 'https://example.com/a',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    const pinned = makeLink({
      id: 'lnk-pin',
      folder_id: 'f1',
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

describe('validateLinkPatch & sanitizeLinkPatch', () => {
  const folders = [makeFolder({ id: 'f1' })];

  it('accepts valid url, favicon, scrape_status, folder_id, and status patches', () => {
    assert.equal(
      validateLinkPatch(
        {
          url: 'https://docs.example.com/guide',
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

  it('rejects javascript:, protocol-relative //evil.com favicons, bad URLs, and invalid fields', () => {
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
      validateLinkPatch({ url: 'javascript:alert(1)' }, folders),
      'invalid-url'
    );
    assert.equal(
      validateLinkPatch(
        { url: 'https://example.com/' + 'a'.repeat(MAX_LINK_URL_LENGTH) },
        folders
      ),
      'url-too-long'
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

  it('tolerates http: and overlong image_url/favicon in validateLinkPatch and clears them gracefully in sanitizeLinkPatch', () => {
    const overlongHttps = 'https://cdn.example.com/' + 'x'.repeat(MAX_LINK_URL_LENGTH);
    assert.equal(
      validateLinkPatch(
        {
          title: 'Saved Article',
          image_url: 'http://insecure.example.com/hero.jpg',
          favicon: overlongHttps,
        },
        folders
      ),
      null
    );

    const sanitized = sanitizeLinkPatch({
      url: 'www.Sub.Example.org/docs/start',
      title: 'Saved Article',
      image_url: 'http://insecure.example.com/hero.jpg',
      favicon: overlongHttps,
    });
    assert.equal(sanitized.url, 'https://www.sub.example.org/docs/start');
    assert.equal(sanitized.domain, 'sub.example.org');
    assert.equal(sanitized.image_url, null);
    assert.equal(sanitized.favicon, '');
  });

  it('truncates Vietnamese and CJK strings by UTF-8 byte length to match firestore.rules', () => {
    const longVietnameseTitle = 'Hướng dẫn lập trình Tiếng Việt '.repeat(20);
    const longCjkDesc = '日本語の長い説明テキストと絵文字🚀'.repeat(120);
    const longCjkChannel = '東京テックチャンネル'.repeat(15);
    const longDisplayName = 'Nguyễn Văn Trường こんにちは '.repeat(6);
    const longTag = '日本語タグ名テスト長すぎる文字列';

    const title = sanitizeLinkTitle(longVietnameseTitle);
    const desc = sanitizeLinkDescription(longCjkDesc);
    const channel = sanitizeChannelName(longCjkChannel);
    const display = sanitizeDisplayName(longDisplayName);
    const tags = sanitizeLinkTags([longTag, `  ${longTag}  `, 'react', 'react']);

    assert.ok(utf8Bytes(title) <= MAX_LINK_TITLE_LENGTH);
    assert.ok(utf8Bytes(desc) <= MAX_LINK_DESCRIPTION_LENGTH);
    assert.ok(channel !== null && utf8Bytes(channel) <= MAX_CHANNEL_NAME_LENGTH);
    assert.ok(utf8Bytes(display) <= MAX_DISPLAY_NAME_LENGTH);
    assert.equal(tags.length, 2);
    assert.ok(utf8Bytes(tags[0]) <= MAX_TAG_LENGTH);
    assert.equal(tags[1], 'react');
  });

  it('strips Unicode BiDi controls and NFKC-normalizes displayName before UTF-8 byte truncation', () => {
    const bidiPayload = '\u202Egpj.exe\u202C\u2066\u200E\u200F\u061C\u2069';
    assert.equal(sanitizeFolderNameInput(`Work ${bidiPayload}`), 'Work gpj.exe');
    assert.equal(sanitizeLinkTitle(`Doc ${bidiPayload}`, 'Fallback'), 'Doc gpj.exe');
    assert.equal(sanitizeLinkTitle('\u202E\u2066\u2069', 'Safe \u202EFallback'), 'Safe Fallback');
    assert.equal(sanitizeDisplayName(`Ａｄｍｉｎ \u202Eﬁle\u202C`), 'Admin file');
    assert.equal(sanitizeDisplayName('\u202E\u200F   ', 'Fallback \u202AUser'), 'Fallback User');

    // NFKC expands compatibility ligatures before enforcing the UTF-8 byte cap.
    const fullwidthLong = 'Ａ'.repeat(90);
    const normalized = sanitizeDisplayName(fullwidthLong);
    assert.equal(normalized, 'A'.repeat(MAX_DISPLAY_NAME_LENGTH));
    assert.ok(utf8Bytes(normalized) <= MAX_DISPLAY_NAME_LENGTH);
  });

  it('generates CSPRNG lowercase hex suffixes compatible with Firestore isValidId', () => {
    const defaultSuffix = createRandomSuffix();
    assert.match(defaultSuffix, /^[0-9a-f]{8}$/);
    assert.match(defaultSuffix, /^[a-zA-Z0-9_-]+$/);

    const customSuffix = createRandomSuffix(12);
    assert.match(customSuffix, /^[0-9a-f]{12}$/);

    const samples = new Set(Array.from({ length: 16 }, () => createRandomSuffix()));
    assert.ok(samples.size > 1, 'expected distinct CSPRNG suffixes across calls');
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

describe('computeSparseOrderIndex & rebalanceSparseOrders', () => {
  it('computes empty, append, prepend, and midpoint indices without rebalancing', () => {
    assert.deepEqual(computeSparseOrderIndex(null, null), {
      orderIndex: ORDER_INDEX_STEP,
      needsRebalance: false,
    });
    assert.deepEqual(computeSparseOrderIndex(1024, null), {
      orderIndex: 2048,
      needsRebalance: false,
    });
    assert.deepEqual(computeSparseOrderIndex(null, 1024), {
      orderIndex: 512,
      needsRebalance: false,
    });
    assert.deepEqual(computeSparseOrderIndex(1024, 2048), {
      orderIndex: 1536,
      needsRebalance: false,
    });
  });

  it('flags needsRebalance when prepending before <= 1, gap < MIN_ORDER_GAP, or exceeding MAX_ORDER_INDEX', () => {
    assert.equal(computeSparseOrderIndex(null, 0).needsRebalance, true);
    assert.equal(computeSparseOrderIndex(null, 1).needsRebalance, true);
    assert.equal(
      computeSparseOrderIndex(100, 100 + MIN_ORDER_GAP / 2).needsRebalance,
      true
    );
    assert.equal(computeSparseOrderIndex(50, 50).needsRebalance, true);
    assert.equal(
      computeSparseOrderIndex(MAX_ORDER_INDEX, null).needsRebalance,
      true
    );

    const rebalanced = rebalanceSparseOrders([
      { id: 'c', order_index: 5 },
      { id: 'a', order_index: 1 },
      { id: 'b', order_index: 2 },
    ]);
    assert.deepEqual(rebalanced, [
      { id: 'c', order_index: 1024 },
      { id: 'a', order_index: 2048 },
      { id: 'b', order_index: 3072 },
    ]);
  });
});

describe('moveAndReorderGroupLinks, placeNewLinkInLane & placeRestoredLinkInLane (sparse)', () => {
  it('moves cards with a single sparse write and rebalances only when spacing collapses', () => {
    const l1 = makeLink({ id: 'l1', folder_id: 'f1', url: 'https://a.com/1', domain: 'a.com', order_index: 1024 });
    const l2 = makeLink({ id: 'l2', folder_id: 'f1', url: 'https://b.com/1', domain: 'b.com', order_index: 2048 });
    const l3 = makeLink({ id: 'l3', folder_id: 'f1', url: 'https://c.com/1', domain: 'c.com', order_index: 3072 });
    const l4 = makeLink({ id: 'l4', folder_id: 'f2', url: 'https://a.com/2', domain: 'a.com', order_index: 1024 });
    const l5 = makeLink({ id: 'l5', folder_id: 'f2', url: 'https://d.com/1', domain: 'd.com', order_index: 2048 });

    // Within-lane prepend: l3 before l1 (1024 > 1 => 512, only 1 link changed!)
    const inLane = moveAndReorderGroupLinks([l1, l2, l3], {
      linkId: 'l3',
      targetFolderId: 'f1',
      targetLinkId: 'l1',
      position: 'before',
    });
    assert.deepEqual(
      inLane.map((l) => [l.id, l.order_index]),
      [
        ['l3', 512],
        ['l1', 1024],
        ['l2', 2048],
      ]
    );
    assert.deepEqual(
      changedOrderLinks([l1, l2, l3], inLane).map((l) => l.id),
      ['l3']
    );

    // Cross-folder move without targetLinkId clusters after same-source l4 (midpoint 1536, 1 write, f1 untouched!)
    const cross = moveAndReorderGroupLinks([l1, l2, l3, l4, l5], {
      linkId: 'l1',
      targetFolderId: 'f2',
    });
    const f1Links = cross.filter((l) => l.folder_id === 'f1');
    const f2Links = cross.filter((l) => l.folder_id === 'f2');
    assert.deepEqual(
      f1Links.map((l) => [l.id, l.order_index]),
      [
        ['l2', 2048],
        ['l3', 3072],
      ]
    );
    assert.deepEqual(
      f2Links.map((l) => [l.id, l.order_index]),
      [
        ['l4', 1024],
        ['l1', 1536],
        ['l5', 2048],
      ]
    );
    assert.deepEqual(
      changedOrderLinks([l1, l2, l3, l4, l5], cross).map((l) => l.id),
      ['l1']
    );

    // Prepending before legacy 0 triggers a clean rebalance to 1024, 2048, 3072
    const legacy0 = makeLink({ id: 'z0', folder_id: 'f1', url: 'https://z.com/0', order_index: 0 });
    const legacy1 = makeLink({ id: 'z1', folder_id: 'f1', url: 'https://z.com/1', order_index: 1 });
    const rebalancedMove = moveAndReorderGroupLinks([legacy0, legacy1], {
      linkId: 'z1',
      targetFolderId: 'f1',
      targetLinkId: 'z0',
      position: 'before',
    });
    assert.deepEqual(
      rebalancedMove.map((l) => [l.id, l.order_index]),
      [
        ['z1', 1024],
        ['z0', 2048],
      ]
    );
  });

  it('inserts new links and restores deleted links with zero sibling rewrites when space exists', () => {
    const a = makeLink({ id: 'a', folder_id: 'f1', url: 'https://a.com/1', domain: 'a.com', order_index: 1024 });
    const c = makeLink({ id: 'c', folder_id: 'f1', url: 'https://c.com/1', domain: 'c.com', order_index: 3072 });
    const fresh = makeLink({ id: 'd', folder_id: 'f1', url: 'https://d.com/1', domain: 'd.com', order_index: 0 });

    const inserted = placeNewLinkInLane([a, c], fresh);
    assert.equal(changedOrderLinks([a, c], inserted).length, 0);
    assert.equal(inserted.find((l) => l.id === 'd')?.order_index, 4096);

    const restoredB = makeLink({ id: 'b-new', folder_id: 'f1', url: 'https://b.com/1', domain: 'b.com', order_index: 2048 });
    const restored = placeRestoredLinkInLane([a, c], restoredB, 2048, true);
    assert.equal(changedOrderLinks([a, c], restored).length, 0);
    assert.deepEqual(
      restored.map((l) => [l.id, l.order_index]),
      [
        ['a', 1024],
        ['b-new', 2048],
        ['c', 3072],
      ]
    );
  });

  it('assigns a fresh sparse order_index and clusters same-source tabs on cross-folder move without stale folder_id', () => {
    const moving = makeLink({
      id: 'm1',
      folder_id: 'f1',
      url: 'https://news.ycombinator.com/item?id=2',
      domain: 'news.ycombinator.com',
      order_index: 2048,
    });
    const destSameSource = makeLink({
      id: 'd1',
      folder_id: 'f2',
      url: 'https://news.ycombinator.com/item?id=1',
      domain: 'news.ycombinator.com',
      order_index: 1024,
    });
    const destTail = makeLink({
      id: 'd2',
      folder_id: 'f2',
      url: 'https://example.org/post',
      domain: 'example.org',
      order_index: 2048,
    });

    // Moving from f1 -> f2 while holding the original folder_id ('f1') must detect the
    // cross-folder move, cluster after destSameSource, and compute a midpoint order_index.
    const moved = moveAndReorderGroupLinks([moving, destSameSource, destTail], {
      linkId: 'm1',
      targetFolderId: 'f2',
      position: 'after',
    });
    const f2 = moved.filter((l) => l.folder_id === 'f2');
    assert.deepEqual(
      f2.map((l) => [l.id, l.order_index]),
      [
        ['d1', 1024],
        ['m1', 1536],
        ['d2', 2048],
      ]
    );
  });
});

describe('kanban-rules Wave A security, pin-order & O(F) folder tree regressions', () => {
  it('enforces backslash root-relative rejection and UTF-8 byte cap in sanitizeFaviconUrl and strips BiDi in sanitizeLinkPatch', () => {
    assert.equal(sanitizeFaviconUrl('/\\evil.com/icon.png', ''), '');
    assert.equal(sanitizeFaviconUrl('//evil.com/icon.png', ''), '');
    assert.equal(sanitizeFaviconUrl('/icons/icon-192.png', ''), '/icons/icon-192.png');

    // Multibyte UTF-8 URL that is < 2048 UTF-16 chars but > MAX_LINK_URL_LENGTH UTF-8 bytes
    const longUtf8Favicon = `https://example.com/${'あ'.repeat(700)}.png`;
    assert.ok(longUtf8Favicon.length < MAX_LINK_URL_LENGTH);
    assert.ok(utf8Bytes(longUtf8Favicon) > MAX_LINK_URL_LENGTH);
    assert.equal(sanitizeFaviconUrl(longUtf8Favicon, ''), '');
    assert.equal(validateLinkPatch({ favicon: '/\\evil.com/a.png' }, []), 'invalid-favicon');

    const cleaned = sanitizeLinkPatch({ title: 'Invoice \u202Efdp.exe' });
    assert.equal(cleaned.title?.includes('\u202E'), false);
    assert.equal(cleaned.title, 'Invoice fdp.exe');
  });

  it('clusterGroupLinksBySource preserves pinned-first lane order when preserveOrder is true', () => {
    const pinnedB = makeLink({
      id: 'l-pin-b',
      folder_id: 'f1',
      url: 'https://beta.com/1',
      domain: 'beta.com',
      pinned: true,
      order_index: 3072,
    });
    const unpinnedA = makeLink({
      id: 'l-a',
      folder_id: 'f1',
      url: 'https://alpha.com/1',
      domain: 'alpha.com',
      order_index: 1024,
    });
    const unpinnedB = makeLink({
      id: 'l-b2',
      folder_id: 'f1',
      url: 'https://beta.com/2',
      domain: 'beta.com',
      order_index: 2048,
    });

    const ordered = [pinnedB, unpinnedA, unpinnedB];
    const clustered = clusterGroupLinksBySource(ordered, { preserveOrder: true });
    assert.deepEqual(
      clustered.items.flatMap((item) =>
        item.type === 'link' ? [item.link.id] : item.subGroup.links.map((l) => l.id)
      ),
      ['l-pin-b', 'l-a', 'l-b2']
    );
  });

  it('buildFolderTreeIndex and computeReparentTargets match canSetFolderParent across nested trees and cycles', () => {
    const folders: Folder[] = [
      makeFolder({ id: 'r1', name: 'Root 1', parent_id: null, order_index: 1024 }),
      makeFolder({ id: 'c1', name: 'Child 1', parent_id: 'r1', order_index: 1024 }),
      makeFolder({ id: 'g1', name: 'Grandchild 1', parent_id: 'c1', order_index: 1024 }),
      makeFolder({ id: 'r2', name: 'Root 2', parent_id: null, order_index: 2048 }),
      makeFolder({ id: 'c2', name: 'Child 2', parent_id: 'r2', order_index: 1024 }),
      makeFolder({ id: 'r3', name: 'Root 3', parent_id: null, order_index: 3072 }),
    ];

    const tree = buildFolderTreeIndex(folders);
    for (const target of folders) {
      const fastTargets = new Set(
        computeReparentTargets(tree, target).map((entry) => entry.folder.id)
      );
      const expectedTargets = new Set(
        folders
          .filter(
            (candidate) =>
              candidate.id !== target.id &&
              candidate.id !== (target.parent_id ?? null) &&
              canSetFolderParent(folders, target.id, candidate.id)
          )
          .map((candidate) => candidate.id)
      );
      assert.deepEqual(fastTargets, expectedTargets, `reparent mismatch for ${target.id}`);
    }
  });
});

