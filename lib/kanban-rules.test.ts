import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clusterGroupLinksBySource,
  consolidateLinksAcrossGroups,
  deduplicateLinks,
  findDuplicateLinkByUrl,
  findExistingGroupForLinkSource,
  getDescendantFolderIds,
  moveAndReorderGroupLinks,
  normalizeLinkUrlKey,
  sortGroupLinks,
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
