import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FOLDER_DEPTH,
  UrlTooLongError,
  canSetFolderParent,
  changedOrderLinks,
  clusterGroupLinksBySource,
  consolidateLinksAcrossGroups,
  decodeHtmlEntities,
  deduplicateLinks,
  extractYouTubeVideoIdFromUrl,
  findDuplicateLinkByUrl,
  findExistingGroupForLinkSource,
  getDescendantFolderIds,
  getFolderAncestors,
  isLegacyMockLink,
  isLegacySeedFolder,
  isPlaceholderLikeTitle,
  isYouTubeLink,
  moveAndReorderGroupLinks,
  normalizeLinkSourceDomain,
  normalizeLinkUrlKey,
  parseHttpUrl,
  placeNewLinkInLane,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  sortGroupLinks,
  truncateUtf8,
} from './kanban-rules';
import { Folder, LinkItem, LinkStatus } from './types';
import {
  containsCJK,
  detectCJKScriptKind,
  normalizeCJKDialectPhrases,
} from './cjk-translate';

function makeFixtureLinks(): LinkItem[] {
  return [
    {
      id: 'link-1',
      user_id: 'u-1',
      folder_id: 'f-sub',
      url: 'https://example.com/1',
      domain: 'example.com',
      title: 'First Unread Article',
      description: 'Desc 1',
      image_url: null,
      favicon: 'https://example.com/favicon.ico',
      status: LinkStatus.UNREAD,
      order_index: 0,
      reading_minutes: 5,
      tags: ['systems', 'rust'],
      scrape_status: 'ok',
      created_at: '2026-10-20T00:00:00.000Z',
      updated_at: '2026-10-20T00:00:00.000Z',
    },
    {
      id: 'link-2',
      user_id: 'u-1',
      folder_id: 'f-root',
      url: 'https://github.com/2',
      domain: 'github.com',
      title: 'Second Unread Article',
      description: 'Desc 2',
      image_url: null,
      favicon: 'https://github.com/favicon.ico',
      status: LinkStatus.UNREAD,
      order_index: 1,
      reading_minutes: 8,
      tags: ['design'],
      scrape_status: 'ok',
      created_at: '2026-10-21T00:00:00.000Z',
      updated_at: '2026-10-21T00:00:00.000Z',
    },
    {
      id: 'link-3',
      user_id: 'u-1',
      folder_id: 'f-root',
      url: 'https://linear.app/3',
      domain: 'linear.app',
      title: 'Third Unread Article',
      description: 'Desc 3',
      image_url: null,
      favicon: 'https://linear.app/favicon.ico',
      status: LinkStatus.UNREAD,
      order_index: 2,
      reading_minutes: 4,
      tags: ['systems'],
      scrape_status: 'ok',
      created_at: '2026-10-22T00:00:00.000Z',
      updated_at: '2026-10-22T00:00:00.000Z',
    },
  ];
}

test('reorders links between different Kanban group lanes and within the same group lane', () => {
  const initial = makeFixtureLinks();

  // Move link-1 from f-sub to before link-3 in f-root
  const movedAcross = moveAndReorderGroupLinks(initial, {
    linkId: 'link-1',
    targetFolderId: 'f-root',
    targetLinkId: 'link-3',
    position: 'before',
  });

  const fSubLinks = sortGroupLinks(
    movedAcross.filter((l) => l.folder_id === 'f-sub')
  );
  const fRootLinks = sortGroupLinks(
    movedAcross.filter((l) => l.folder_id === 'f-root')
  );

  assert.equal(fSubLinks.length, 0);
  assert.deepEqual(
    fRootLinks.map((l) => ({ id: l.id, order_index: l.order_index })),
    [
      { id: 'link-2', order_index: 0 },
      { id: 'link-1', order_index: 1 },
      { id: 'link-3', order_index: 2 },
    ]
  );

  // Reorder link-3 to before link-2 within f-root
  const reorderedSameLane = moveAndReorderGroupLinks(movedAcross, {
    linkId: 'link-3',
    targetFolderId: 'f-root',
    targetLinkId: 'link-2',
    position: 'before',
  });

  const fRootReordered = sortGroupLinks(
    reorderedSameLane.filter((l) => l.folder_id === 'f-root')
  );
  assert.deepEqual(
    fRootReordered.map((l) => ({ id: l.id, order_index: l.order_index })),
    [
      { id: 'link-3', order_index: 0 },
      { id: 'link-2', order_index: 1 },
      { id: 'link-1', order_index: 2 },
    ]
  );

  const clustered = clusterGroupLinksBySource(fRootReordered);
  assert.deepEqual(
    clustered.items.map((entry) =>
      entry.type === 'link' ? entry.link.id : entry.subGroup.key
    ),
    ['link-3', 'link-2', 'link-1']
  );
});

test('resolves descendant folder IDs recursively across nested child folders', () => {
  const folders: Folder[] = [
    { id: 'f-root', user_id: 'u-1', name: 'Engineering', parent_id: null, order_index: 0 },
    { id: 'f-sub', user_id: 'u-1', name: 'Distributed', parent_id: 'f-root', order_index: 0 },
  ];

  const rootDescendants = getDescendantFolderIds(folders, 'f-root');
  assert.deepEqual(Array.from(rootDescendants).sort(), ['f-root', 'f-sub']);

  const subDescendants = getDescendantFolderIds(folders, 'f-sub');
  assert.deepEqual(Array.from(subDescendants), ['f-sub']);

  // Grandchildren are part of the delete cascade too (BUG-11).
  const deep: Folder[] = [
    ...folders,
    { id: 'f-leaf', user_id: 'u-1', name: 'Leaf', parent_id: 'f-sub', order_index: 0 },
    { id: 'f-other', user_id: 'u-1', name: 'Other', parent_id: null, order_index: 1 },
  ];
  assert.deepEqual(
    Array.from(getDescendantFolderIds(deep, 'f-root')).sort(),
    ['f-leaf', 'f-root', 'f-sub']
  );
});

test('parseHttpUrl accepts http(s) input and rejects other schemes', () => {
  assert.equal(parseHttpUrl(' example.com/a?b=1 ').toString(), 'https://example.com/a?b=1');
  assert.equal(parseHttpUrl('http://Example.com').toString(), 'http://example.com/');
  // Hosts without a dot stay saveable (local dev servers).
  assert.equal(parseHttpUrl('localhost:3000/app').toString(), 'https://localhost:3000/app');
  assert.equal(parseHttpUrl('http://intranet/wiki').hostname, 'intranet');

  assert.throws(() => parseHttpUrl('   '), /URL cannot be empty/);
  for (const bad of [
    'javascript:alert(1)',
    'mailto:someone@example.com',
    'data:text/html,hi',
    'ftp://files.example.com/x',
    'file:///etc/passwd',
  ]) {
    assert.throws(() => parseHttpUrl(bad), Error, bad);
  }
});

function makeLaneLink(
  id: string,
  url: string,
  folderId: string,
  orderIndex: number
): LinkItem {
  return {
    id,
    user_id: 'u-1',
    folder_id: folderId,
    url,
    domain: new URL(url).hostname.replace(/^www\./, ''),
    title: `Title ${id}`,
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: orderIndex,
    reading_minutes: 5,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-10-20T00:00:00.000Z',
    updated_at: '2026-10-20T00:00:00.000Z',
  };
}

function laneIds(links: LinkItem[], folderId: string): string[] {
  return sortGroupLinks(links.filter((l) => l.folder_id === folderId)).map((l) => l.id);
}

test('changedOrderLinks lists the lane siblings renumbered by an insert', () => {
  const existing = [
    makeLaneLink('a1', 'https://alpha.com/1', 'f-1', 0),
    makeLaneLink('b1', 'https://beta.com/1', 'f-1', 1),
    makeLaneLink('c1', 'https://gamma.com/1', 'f-1', 2),
    makeLaneLink('x1', 'https://alpha.com/x', 'f-2', 0),
  ];
  const placed = placeNewLinkInLane(existing, makeLaneLink('n', 'https://new.com/', 'f-1', 0), 'b1', 'before');
  const changed = changedOrderLinks(existing, placed);
  // The new link is not in `prev`; a1 keeps index 0; b1/c1 shift down; other lanes untouched.
  assert.deepEqual(
    changed.map((l) => [l.id, l.order_index]).sort(),
    [
      ['b1', 2],
      ['c1', 3],
    ]
  );
  const moved = existing.map((l) => (l.id === 'x1' ? { ...l, folder_id: 'f-1' } : l));
  assert.deepEqual(changedOrderLinks(existing, moved).map((l) => l.id), ['x1']);
});

test('placeNewLinkInLane mirrors the former server insert placement', () => {
  const existing = [
    makeLaneLink('a1', 'https://alpha.com/1', 'f-1', 0),
    makeLaneLink('b1', 'https://beta.com/1', 'f-1', 1),
    makeLaneLink('a2', 'https://alpha.com/2', 'f-1', 2),
    makeLaneLink('c1', 'https://gamma.com/1', 'f-1', 3),
    makeLaneLink('x1', 'https://alpha.com/x', 'f-2', 0),
  ];

  // Explicit target in the lane wins, before/after respected.
  const before = placeNewLinkInLane(existing, makeLaneLink('n', 'https://new.com/', 'f-1', 0), 'b1', 'before');
  assert.deepEqual(laneIds(before, 'f-1'), ['a1', 'n', 'b1', 'a2', 'c1']);
  const after = placeNewLinkInLane(existing, makeLaneLink('n', 'https://new.com/', 'f-1', 0), 'b1');
  assert.deepEqual(laneIds(after, 'f-1'), ['a1', 'b1', 'n', 'a2', 'c1']);

  // No target → right after the last same-source tab in the lane.
  const sameSource = placeNewLinkInLane(existing, makeLaneLink('n', 'https://alpha.com/3', 'f-1', 0));
  assert.deepEqual(laneIds(sameSource, 'f-1'), ['a1', 'b1', 'a2', 'n', 'c1']);

  // Target from another lane (or missing) is ignored → same-source rule, even with 'before'.
  const foreignTarget = placeNewLinkInLane(existing, makeLaneLink('n', 'https://alpha.com/3', 'f-1', 0), 'x1', 'before');
  assert.deepEqual(laneIds(foreignTarget, 'f-1'), ['a1', 'b1', 'a2', 'n', 'c1']);

  // No target and no same-source tab → end of lane (never index 0).
  const end = placeNewLinkInLane(existing, makeLaneLink('n', 'https://new.com/', 'f-1', 0), 'missing', 'before');
  assert.deepEqual(laneIds(end, 'f-1'), ['a1', 'b1', 'a2', 'c1', 'n']);

  // Contiguous order_index in the lane, other lanes untouched.
  assert.deepEqual(
    sortGroupLinks(end.filter((l) => l.folder_id === 'f-1')).map((l) => l.order_index),
    [0, 1, 2, 3, 4]
  );
  assert.deepEqual(end.find((l) => l.id === 'x1'), existing[4]);
  assert.equal(end.length, existing.length + 1);
});

test('clusters only contiguous same-source tabs and preserves order', () => {
  const base = makeFixtureLinks()[0];
  const groupLinks: LinkItem[] = [
    {
      ...base,
      id: 'single-1',
      url: 'https://news.ycombinator.com/item?id=1',
      domain: 'news.ycombinator.com',
      order_index: 0,
    },
    {
      ...base,
      id: 'yt-1',
      url: 'https://www.youtube.com/watch?v=aaa11111111',
      domain: 'youtube.com',
      channel_name: 'Fireship',
      order_index: 1,
    },
    {
      ...base,
      id: 'single-2',
      url: 'https://vercel.com/blog',
      domain: 'vercel.com',
      order_index: 2,
    },
    {
      ...base,
      id: 'yt-2',
      url: 'https://www.youtube.com/watch?v=bbb22222222',
      domain: 'youtube.com',
      channel_name: 'Fireship',
      order_index: 3,
    },
    {
      ...base,
      id: 'gh-1',
      url: 'https://github.com/facebook/react',
      domain: 'github.com',
      order_index: 4,
    },
    {
      ...base,
      id: 'gh-2',
      url: 'https://github.com/vercel/next.js',
      domain: 'github.com',
      order_index: 5,
    },
  ];

  const clustered = clusterGroupLinksBySource(groupLinks);
  const itemKeys = (result: typeof clustered) =>
    result.items.map((entry) =>
      entry.type === 'subgroup' ? entry.subGroup.key : entry.link.id
    );

  // Fireship tabs are not adjacent (order 1 and 3), so they stay standalone;
  // the adjacent GitHub tabs form a sub-group in place.
  assert.deepEqual(itemKeys(clustered), [
    'single-1',
    'yt-1',
    'single-2',
    'yt-2',
    'domain:github.com',
  ]);

  // Once the Fireship tabs are adjacent they cluster at their own position.
  const adjacent = groupLinks.map((link) =>
    link.id === 'yt-2'
      ? { ...link, order_index: 2 }
      : link.id === 'single-2'
      ? { ...link, order_index: 3 }
      : link
  );
  assert.deepEqual(itemKeys(clusterGroupLinksBySource(adjacent)), [
    'single-1',
    'yt-channel:fireship',
    'single-2',
    'domain:github.com',
  ]);
});

test('routes a new tab to the first group with the same source but never moves existing tabs', () => {
  const base = makeFixtureLinks()[0];
  const folders: Folder[] = [
    {
      id: 'fld-learn',
      user_id: 'u-1',
      name: 'learn',
      parent_id: null,
      order_index: 0,
    },
    {
      id: 'fld-youtube',
      user_id: 'u-1',
      name: 'youtube',
      parent_id: null,
      order_index: 1,
    },
  ];

  const existingInLearn: LinkItem = {
    ...base,
    id: 'yt-learn-1',
    folder_id: 'fld-learn',
    url: 'https://www.youtube.com/watch?v=learn111111',
    domain: 'youtube.com',
    channel_name: '3Blue1Brown',
    order_index: 0,
    created_at: '2026-10-25T10:00:00.000Z',
  };

  const newInYouTubeGroup: LinkItem = {
    ...base,
    id: 'yt-new-2',
    folder_id: 'fld-youtube',
    url: 'https://www.youtube.com/watch?v=new22222222',
    domain: 'youtube.com',
    channel_name: '3Blue1Brown',
    order_index: 0,
    created_at: '2026-10-25T11:00:00.000Z',
  };

  const matchedFolder = findExistingGroupForLinkSource(
    newInYouTubeGroup,
    [existingInLearn],
    folders
  );
  assert.equal(matchedFolder, 'fld-learn');

  const consolidated = consolidateLinksAcrossGroups(
    [existingInLearn, newInYouTubeGroup],
    folders
  );
  assert.equal(consolidated.links.length, 2);
  assert.equal(consolidated.removedDuplicateLinks.length, 0);
  const folderById = new Map(
    consolidated.links.map((item) => [item.id, item.folder_id])
  );
  assert.equal(folderById.get('yt-learn-1'), 'fld-learn');
  assert.equal(folderById.get('yt-new-2'), 'fld-youtube');
});

test('detects Chinese, Korean, and Japanese characters and normalizes regional dialects', () => {
  assert.equal(containsCJK('點解佢哋唔返工？ - Cantonese Vlog'), true);
  assert.equal(detectCJKScriptKind('點解佢哋唔返工？'), 'chinese');
  assert.equal(
    normalizeCJKDialectPhrases('點解佢哋唔返工'),
    '为什么他们不上班'
  );

  assert.equal(containsCJK('부산 사투리 억수로 재밌네 - YouTube'), true);
  assert.equal(detectCJKScriptKind('부산 사투리 억수로 재밌네'), 'korean');

  assert.equal(containsCJK('関西弁ほんまにめっちゃ好き！'), true);
  assert.equal(detectCJKScriptKind('関西弁ほんまにめっちゃ好き！'), 'japanese');

  assert.equal(
    containsCJK('Tối ưu hóa React 19 và Next.js App Router'),
    false
  );
});

test('removes old and new duplicate tabs across groups and merges resolved metadata into the kept tab', () => {
  const base = makeFixtureLinks()[0];
  const folders: Folder[] = [
    {
      id: 'fld-learn',
      user_id: 'u-1',
      name: 'learn',
      parent_id: null,
      order_index: 0,
    },
    {
      id: 'fld-youtube',
      user_id: 'u-1',
      name: 'youtube',
      parent_id: null,
      order_index: 1,
    },
  ];

  const oldTabUnresolved: LinkItem = {
    ...base,
    id: 'yt-old-1',
    folder_id: 'fld-learn',
    url: 'https://youtu.be/abc12345678?si=tracking1',
    domain: 'youtu.be',
    title: 'YouTube',
    channel_name: null,
    video_duration: null,
    order_index: 0,
    created_at: '2026-10-20T09:00:00.000Z',
  };

  const newTabResolvedDuplicate: LinkItem = {
    ...base,
    id: 'yt-new-dup-2',
    folder_id: 'fld-youtube',
    url: 'https://www.youtube.com/watch?v=abc12345678&utm_source=share',
    domain: 'youtube.com',
    title: 'How Transformers Work Visually',
    channel_name: '3Blue1Brown',
    video_duration: '27:14',
    order_index: 0,
    created_at: '2026-10-25T12:00:00.000Z',
  };

  const foundDup = findDuplicateLinkByUrl(
    'https://youtube.com/watch?v=abc12345678',
    [oldTabUnresolved, newTabResolvedDuplicate],
    folders
  );
  // Also matches scheme-less URL input (e.g. typed into AddLinkModal without https://)
  const foundSchemeLessDup = findDuplicateLinkByUrl(
    'youtube.com/watch?v=abc12345678',
    [oldTabUnresolved, newTabResolvedDuplicate],
    folders
  );
  assert.equal(foundDup?.id, 'yt-old-1');
  assert.equal(foundSchemeLessDup?.id, 'yt-old-1');

  const deduped = deduplicateLinks(
    [oldTabUnresolved, newTabResolvedDuplicate],
    folders
  );
  assert.equal(deduped.links.length, 1);
  assert.equal(deduped.removedLinks.length, 1);
  assert.equal(deduped.removedLinks[0].id, 'yt-new-dup-2');
  assert.equal(deduped.links[0].id, 'yt-old-1');
  assert.equal(deduped.links[0].title, 'How Transformers Work Visually');
  assert.equal(deduped.links[0].channel_name, '3Blue1Brown');
  assert.equal(deduped.links[0].video_duration, '27:14');

  const consolidated = consolidateLinksAcrossGroups(
    [oldTabUnresolved, newTabResolvedDuplicate],
    folders
  );
  assert.equal(consolidated.links.length, 1);
  assert.equal(consolidated.removedDuplicateLinks.length, 1);
  assert.equal(consolidated.removedDuplicateLinks[0].id, 'yt-new-dup-2');
});






function makeUrlLink(id: string, url: string, orderIndex: number): LinkItem {
  return {
    ...makeFixtureLinks()[0],
    id,
    url,
    folder_id: 'f-sub',
    order_index: orderIndex,
    created_at: `2026-10-20T00:00:0${orderIndex}.000Z`,
  };
}

// `normalizeLinkUrlKey` also drives the in-flight add guard
// (`inFlightAddByUrlKey` in store/useLinkStore.ts) and drop/paste dedup.
const DISTINCT_URL_PAIRS: Array<[string, string, string]> = [
  ['bit.ly case-sensitive codes', 'https://bit.ly/3AbCdE', 'https://bit.ly/3abcde'],
  [
    'Gmail messages',
    'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJabc',
    'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJxyz',
  ],
  [
    'Gmail message vs inbox',
    'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJabc',
    'https://mail.google.com/mail/u/0/#inbox',
  ],
  [
    'Sheets tabs',
    'https://docs.google.com/spreadsheets/d/1AbC/edit#gid=0',
    'https://docs.google.com/spreadsheets/d/1AbC/edit#gid=123',
  ],
  ['SPA hash routes', 'https://app.example.com/#/settings', 'https://app.example.com/#/billing'],
  ['SPA hashbang routes', 'https://app.example.com/#!/a', 'https://app.example.com/#!/b'],
  ['ref param kept', 'https://example.com/p?ref=a', 'https://example.com/p?ref=b'],
  ['source param kept', 'https://example.com/p?source=x', 'https://example.com/p'],
  ['query value case', 'https://example.com/p?id=AbC', 'https://example.com/p?id=abc'],
  ['path case', 'https://example.com/Docs', 'https://example.com/docs'],
  ['non-default ports', 'http://localhost:3000/', 'http://localhost:5173/'],
  ['port vs no port', 'https://example.com:8443/a', 'https://example.com/a'],
  ['bare host:port', 'localhost:3000', 'localhost:5173'],
  ['userinfo', 'https://alice@example.com/a', 'https://bob@example.com/a'],
  ['mailto addresses', 'mailto:alice@example.com', 'mailto:bob@example.com'],
];

const EQUIVALENT_URL_PAIRS: Array<[string, string, string]> = [
  ['host case and www', 'HTTPS://WWW.Example.com/a', 'https://example.com/a'],
  ['trailing slash', 'https://example.com/a/', 'https://example.com/a'],
  ['default https port', 'https://example.com:443/a', 'https://example.com/a'],
  ['default http port', 'http://example.com:80/a', 'http://example.com/a'],
  ['mailto scheme case', 'MAILTO:alice@example.com', 'mailto:alice@example.com'],
  [
    'tracker params',
    'https://example.com/a?utm_source=x&utm_whatever=y&fbclid=1&gclid=2&msclkid=3',
    'https://example.com/a',
  ],
  ['param order', 'https://example.com/a?b=2&a=1', 'https://example.com/a?a=1&b=2'],
  ['bare trailing #', 'https://example.com/a#', 'https://example.com/a'],
  [
    'YouTube share vs watch',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share',
  ],
];

test('URL key keeps content-selecting path, query and fragment parts distinct', () => {
  for (const [label, a, b] of DISTINCT_URL_PAIRS) {
    assert.notEqual(normalizeLinkUrlKey(a), normalizeLinkUrlKey(b), label);
    const existing = [makeUrlLink('existing', a, 0)];
    assert.equal(findDuplicateLinkByUrl(b, existing), null, label);
  }
});

test('URL key still matches true duplicates (no dedup regression)', () => {
  for (const [label, a, b] of EQUIVALENT_URL_PAIRS) {
    assert.equal(normalizeLinkUrlKey(a), normalizeLinkUrlKey(b), label);
    const existing = [makeUrlLink('existing', a, 0)];
    assert.equal(findDuplicateLinkByUrl(b, existing)?.id, 'existing', label);
  }
});

test('deduplicateLinks never hides tabs that differ only by case, fragment or kept params', () => {
  for (const [label, a, b] of DISTINCT_URL_PAIRS) {
    const result = deduplicateLinks([makeUrlLink('a', a, 0), makeUrlLink('b', b, 1)]);
    assert.equal(result.removedLinks.length, 0, label);
    assert.equal(result.links.length, 2, label);
  }
});

test('decodeHtmlEntities decodes numeric, hex, and common named entities in a single pass', () => {
  assert.equal(decodeHtmlEntities('Murphy&#8217;s Law &amp; Co&#x2019;s &#038; &hellip;'), 'Murphy’s Law & Co’s & …');
  assert.equal(decodeHtmlEntities('&ldquo;Hello&rdquo; &ndash; &mdash; &rsquo;'), '“Hello” – — ’');
  assert.equal(decodeHtmlEntities('Win1252 &#146; &#150; &#151;'), 'Win1252 ’ – —');
  // Single pass: never double-decodes
  assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt; &amp;#39;'), '&lt;script&gt; &#39;');
  // Out-of-range, surrogate, and NUL numeric refs are ignored without throwing
  assert.equal(decodeHtmlEntities('safe &#9999999; &#xD800; &#0; text'), 'safe &#9999999; &#xD800; &#0; text');
});

test('isLegacySeedFolder and isLegacyMockLink never auto-delete user folders by name or real public URLs', () => {
  for (const userFolderName of [
    'Reading Later',
    'AI Research',
    'Distributed Systems',
    'Compilers & Runtime',
    'UI & Design Systems',
    'Alpha Private Group',
  ]) {
    assert.equal(
      isLegacySeedFolder({ id: 'fld-1733200000000-abc', name: userFolderName }),
      false,
      userFolderName
    );
  }
  assert.equal(isLegacySeedFolder({ id: 'fld-dist-1', name: 'Anything' }), true);
  assert.equal(isLegacySeedFolder({ id: 'fld-eng-2', name: 'Anything' }), true);

  for (const publicUrl of [
    'https://arxiv.org/abs/2312.11805',
    'https://v8.dev/blog/liftoff-wasm-baseline-simd-pipeline',
    'https://inkandswitch.com/local-first/crdt-automerge-sync',
  ]) {
    assert.equal(
      isLegacyMockLink({
        id: 'lnk-1733200000000-xyz',
        url: publicUrl,
        image_url: 'https://example.com/og.png',
        favicon: 'https://example.com/favicon.ico',
      }),
      false,
      publicUrl
    );
  }
  assert.equal(isLegacyMockLink({ id: 'lnk-01', url: 'https://example.com' }), true);
  assert.equal(isLegacyMockLink({ id: 'lnk-user', image_url: '/covers/demo.png' }), true);
});

test('strict YouTube video ID and host checks reject playlists, videoseries, and third-party URLs', () => {
  assert.equal(extractYouTubeVideoIdFromUrl('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoIdFromUrl('https://youtu.be/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoIdFromUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoIdFromUrl('https://youtu.be/playlist?list=PL12345'), null);
  assert.equal(extractYouTubeVideoIdFromUrl('https://www.youtube.com/embed/videoseries?list=PL12345'), null);
  assert.equal(extractYouTubeVideoIdFromUrl('https://www.youtube.com/watch?v=short'), null);

  assert.equal(isYouTubeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isYouTubeLink('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isYouTubeLink('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(
    isYouTubeLink('https://web.archive.org/web/2023/https://youtube.com/watch?v=dQw4w9WgXcQ', 'web.archive.org'),
    false
  );
  assert.equal(
    isYouTubeLink('https://news.ycombinator.com/item?u=youtube.com/watch?v=dQw4w9WgXcQ', 'news.ycombinator.com'),
    false
  );
});

test('isPlaceholderLikeTitle detects YouTube fallback and bot-wall titles; normalizeLinkSourceDomain strips mobile.', () => {
  assert.equal(isPlaceholderLikeTitle('YouTube Video (dQw4w9WgXcQ)'), true);
  assert.equal(isPlaceholderLikeTitle('YouTube clip (dQw4w9WgXcQ)'), true);
  assert.equal(isPlaceholderLikeTitle('Just a moment'), true);
  assert.equal(isPlaceholderLikeTitle('Log in / X'), true);
  assert.equal(isPlaceholderLikeTitle('Reddit - Dive into anything'), true);
  assert.equal(isPlaceholderLikeTitle('Verify you are human'), true);
  assert.equal(isPlaceholderLikeTitle('github.com', 'www.github.com'), true);
  assert.equal(isPlaceholderLikeTitle('Real Article Title', 'github.com'), false);

  assert.equal(
    normalizeLinkSourceDomain({ url: 'https://mobile.twitter.com/user', domain: 'mobile.twitter.com' }),
    'twitter.com'
  );
});

test('parseHttpUrl rejects URLs exceeding MAX_LINK_URL_LENGTH with UrlTooLongError', () => {
  const longUrl = `https://example.com/${'a'.repeat(2040)}`;
  assert.throws(() => parseHttpUrl(longUrl), (err: unknown) => {
    assert.ok(err instanceof UrlTooLongError);
    assert.equal(err.code, 'URL_TOO_LONG');
    return true;
  });
});

test('canSetFolderParent, sanitizeFolderHierarchy, getFolderAncestors, and truncateUtf8 enforce depth, cycle, and byte caps', () => {
  assert.equal(MAX_FOLDER_DEPTH, 3);
  const folders: Folder[] = [
    { id: 'r1', user_id: 'u', name: 'Root', parent_id: null, order_index: 0 },
    { id: 'c1', user_id: 'u', name: 'Child', parent_id: 'r1', order_index: 0 },
    { id: 'g1', user_id: 'u', name: 'Grandchild', parent_id: 'c1', order_index: 0 },
    { id: 'x1', user_id: 'u', name: 'Other', parent_id: null, order_index: 1 },
    { id: 'x2', user_id: 'u', name: 'OtherChild', parent_id: 'x1', order_index: 0 },
  ];

  assert.equal(canSetFolderParent(folders, null, 'r1'), true);
  assert.equal(canSetFolderParent(folders, null, 'c1'), true);
  assert.equal(canSetFolderParent(folders, null, 'g1'), false); // depth 4 rejected
  assert.equal(canSetFolderParent(folders, 'r1', 'r1'), false); // self rejected
  assert.equal(canSetFolderParent(folders, 'r1', 'c1'), false); // direct cycle rejected
  assert.equal(canSetFolderParent(folders, 'r1', 'g1'), false); // indirect cycle rejected
  assert.equal(canSetFolderParent(folders, 'x1', 'c1'), false); // subtree height 2 under depth 2 = 4 rejected
  assert.equal(canSetFolderParent(folders, 'x1', 'r1'), true); // subtree height 2 under depth 1 = 3 allowed
  assert.equal(canSetFolderParent(folders, 'x1', 'missing'), false); // orphan rejected
  assert.deepEqual(
    getFolderAncestors(folders, 'g1').map((f) => f.id),
    ['r1', 'c1']
  );

  // Cycle + orphan + depth 4 sanitization keeps every folder without throwing
  const corrupt: Folder[] = [
    { id: 'a', user_id: 'u', name: 'A', parent_id: 'b', order_index: 0 },
    { id: 'b', user_id: 'u', name: 'B', parent_id: 'a', order_index: 1 },
    { id: 'o', user_id: 'u', name: 'Orphan', parent_id: 'gone', order_index: 2 },
    { id: 'd1', user_id: 'u', name: 'D1', parent_id: null, order_index: 3 },
    { id: 'd2', user_id: 'u', name: 'D2', parent_id: 'd1', order_index: 4 },
    { id: 'd3', user_id: 'u', name: 'D3', parent_id: 'd2', order_index: 5 },
    { id: 'd4', user_id: 'u', name: 'D4', parent_id: 'd3', order_index: 6 },
  ];
  const fixed = sanitizeFolderHierarchy(corrupt);
  assert.equal(fixed.length, corrupt.length);
  const byId = new Map(fixed.map((f) => [f.id, f]));
  assert.equal(byId.get('a')?.parent_id, null);
  assert.equal(byId.get('b')?.parent_id, 'a');
  assert.equal(byId.get('o')?.parent_id, null);
  assert.equal(byId.get('d4')?.parent_id, 'd2');
  for (const f of fixed) {
    assert.ok(getFolderAncestors(fixed, f.id).length + 1 <= MAX_FOLDER_DEPTH);
  }

  // UTF-8 byte truncation never exceeds maxBytes and never splits multi-byte chars/emoji
  const longVi = 'Tài liệu nghiên cứu '.repeat(10);
  const trimmed = sanitizeFolderNameInput(longVi, 120);
  assert.ok(Buffer.byteLength(trimmed, 'utf8') <= 120);
  assert.ok(trimmed.length > 0);
  assert.equal(truncateUtf8('🚀🔥✨', 5), '🚀');
});

