import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectAvailableTags,
  createWorkspaceSearchIndex,
  filterVisibleTags,
  parseWorkspaceQuery,
  searchWorkspace,
  searchWorkspaceWithIndex,
  type SearchWorkspaceOptions,
} from '../lib/workspace-search';
import { Folder, LinkItem, LinkStatus } from '../lib/types';

function makeFolder(overrides: Partial<Folder> & { id: string; name: string }): Folder {
  return {
    user_id: 'u1',
    parent_id: null,
    order_index: 0,
    color: 'blue',
    ...overrides,
  };
}

function makeLink(overrides: Partial<LinkItem> & { id: string; url: string; title: string }): LinkItem {
  return {
    user_id: 'u1',
    folder_id: null,
    domain: 'example.com',
    description: '',
    image_url: null,
    favicon: 'https://example.com/favicon.ico',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 4,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const FOLDERS: Folder[] = [
  makeFolder({ id: 'f-root', name: 'Engineering', parent_id: null, order_index: 0, color: 'blue' }),
  makeFolder({ id: 'f-mid', name: 'Frontend', parent_id: 'f-root', order_index: 1, color: 'emerald' }),
  makeFolder({ id: 'f-leaf', name: 'React Patterns', parent_id: 'f-mid', order_index: 2, color: 'violet' }),
  makeFolder({ id: 'f-vi', name: 'Cờ Tướng & Đọc Sau', parent_id: null, order_index: 3, color: 'amber' }),
];

const LINKS: LinkItem[] = [
  makeLink({
    id: 'l-root',
    folder_id: 'f-root',
    url: 'https://engineering.example.com/rfc',
    domain: 'engineering.example.com',
    title: 'Architecture RFC',
    tags: ['saved-tab', 'architecture'],
    updated_at: '2026-02-01T10:00:00.000Z',
  }),
  makeLink({
    id: 'l-mid',
    folder_id: 'f-mid',
    url: 'https://css.example.com/grid',
    domain: 'css.example.com',
    title: 'CSS Subgrid Guide',
    tags: ['css', 'layout'],
    updated_at: '2026-02-03T10:00:00.000Z',
  }),
  makeLink({
    id: 'l-leaf',
    folder_id: 'f-leaf',
    url: 'https://react.dev/learn',
    domain: 'react.dev',
    title: 'Hooks Deep Dive',
    tags: ['saved-tab', 'react', 'TypeScript'],
    updated_at: '2026-02-05T10:00:00.000Z',
  }),
  makeLink({
    id: 'l-vi',
    folder_id: 'f-vi',
    url: 'https://cotuong.vn/khai-cuoc',
    domain: 'cotuong.vn',
    title: 'Chiến thuật Cờ Tướng khai cuộc đỉnh cao',
    description: 'Hướng dẫn đọc thế cờ',
    tags: ['co-tuong', 'chiến-thuật'],
    updated_at: '2026-02-04T10:00:00.000Z',
  }),
];

describe('workspace search parity (createWorkspaceSearchIndex + searchWorkspaceWithIndex vs searchWorkspace)', () => {
  const index = createWorkspaceSearchIndex(LINKS, FOLDERS);

  function assertExactParity(query: string, options?: SearchWorkspaceOptions) {
    const direct = searchWorkspace(query, LINKS, FOLDERS, options);
    const indexed = searchWorkspaceWithIndex(index, query, options);
    assert.deepEqual(indexed, direct, `parity mismatch for query "${query}"`);
    return indexed;
  }

  it('matches exactly on empty and whitespace queries ordered by recency', () => {
    const res = assertExactParity('');
    assertExactParity('   ');
    assert.equal(res.folders.length, 0);
    assert.equal(res.totalMatchedFolders, 0);
    assert.deepEqual(
      res.links.map((hit) => hit.link.id),
      ['l-leaf', 'l-vi', 'l-mid', 'l-root']
    );

    const limited = assertExactParity('', { maxLinks: 2 });
    assert.equal(limited.links.length, 2);
    assert.equal(limited.totalMatchedLinks, 4);
  });

  it('matches Vietnamese diacritics and đ/Đ identically with and without accents', () => {
    const asciiRes = assertExactParity('co tuong');
    const accentedRes = assertExactParity('Cờ Tướng');
    assert.deepEqual(
      asciiRes.links.map((h) => h.link.id),
      ['l-vi']
    );
    assert.deepEqual(
      accentedRes.links.map((h) => h.link.id),
      ['l-vi']
    );
    assert.deepEqual(
      asciiRes.folders.map((h) => h.folder.id),
      ['f-vi']
    );
    assert.deepEqual(accentedRes, asciiRes);

    const dStrokeRes = assertExactParity('doc sau');
    assert.deepEqual(
      dStrokeRes.folders.map((h) => h.folder.id),
      ['f-vi']
    );
  });

  it('computes 3-level nested folder rollups and breadcrumb paths identically', () => {
    const engRes = assertExactParity('Engineering');
    const rootHit = engRes.folders.find((h) => h.folder.id === 'f-root');
    const midHit = engRes.folders.find((h) => h.folder.id === 'f-mid');
    const leafHit = engRes.folders.find((h) => h.folder.id === 'f-leaf');

    assert.ok(rootHit && midHit && leafHit);
    assert.equal(rootHit.directLinkCount, 1);
    assert.equal(rootHit.linkCount, 3);
    assert.equal(rootHit.childFolderCount, 2);
    assert.equal(rootHit.parentPath, null);

    assert.equal(midHit.directLinkCount, 1);
    assert.equal(midHit.linkCount, 2);
    assert.equal(midHit.childFolderCount, 1);
    assert.equal(midHit.parentPath, 'Engineering');

    assert.equal(leafHit.directLinkCount, 1);
    assert.equal(leafHit.linkCount, 1);
    assert.equal(leafHit.childFolderCount, 0);
    assert.equal(leafHit.parentPath, 'Engineering / Frontend');

    // Link inside grandchild folder carries full 3-level breadcrumb and matches ancestor query
    const leafLinkHit = engRes.links.find((h) => h.link.id === 'l-leaf');
    assert.ok(leafLinkHit);
    assert.equal(leafLinkHit.folderPath, 'Engineering / Frontend / React Patterns');
  });

  it('filters by explicit #tags and excludes internal default saved-tab tag', () => {
    assert.deepEqual(filterVisibleTags(['saved-tab', '#saved-tab', 'react', '']), ['react']);

    const tagHit = assertExactParity('#react');
    assert.deepEqual(
      tagHit.links.map((h) => h.link.id),
      ['l-leaf']
    );
    assert.equal(tagHit.links[0].matchedTag, 'react');

    const tsHit = assertExactParity('#typescript');
    assert.deepEqual(
      tsHit.links.map((h) => h.link.id),
      ['l-leaf']
    );
    assert.equal(tsHit.links[0].matchedTag, 'TypeScript');

    // Internal default tag must never match
    const internalHit = assertExactParity('saved-tab');
    assert.equal(internalHit.links.length, 0);
    assert.equal(internalHit.folders.length, 0);
  });
});

describe('workspace search operators & collectAvailableTags', () => {
  const OP_FOLDERS: Folder[] = [
    makeFolder({ id: 'f-eng', name: 'Engineering', parent_id: null, order_index: 0 }),
    makeFolder({ id: 'f-design', name: 'Design System', parent_id: null, order_index: 1 }),
  ];

  const NOW_MS = Date.parse('2026-06-01T00:00:00.000Z');
  const OP_LINKS: LinkItem[] = [
    makeLink({
      id: 'op-1',
      folder_id: 'f-eng',
      url: 'https://github.com/vercel/next.js',
      domain: 'github.com',
      title: 'Next.js Repo',
      status: LinkStatus.UNREAD,
      pinned: true,
      tags: ['react', 'saved-tab'],
      created_at: '2026-05-25T00:00:00.000Z',
      updated_at: '2026-05-25T00:00:00.000Z',
    }),
    makeLink({
      id: 'op-2',
      folder_id: 'f-design',
      url: 'https://github.com/vercel/next.js#readme',
      domain: 'github.com',
      title: 'Next.js Copy in Design',
      status: LinkStatus.READING,
      tags: ['React', 'ui'],
      created_at: '2026-05-20T00:00:00.000Z',
      updated_at: '2026-05-20T00:00:00.000Z',
    }),
    makeLink({
      id: 'op-3',
      folder_id: 'f-eng',
      url: 'https://old.example.org/stale-article',
      domain: 'old.example.org',
      title: 'Stale Unread Guide',
      status: LinkStatus.UNREAD,
      scrape_status: 'degraded',
      http_status: 404,
      tags: ['guide'],
      created_at: '2026-01-15T00:00:00.000Z',
      updated_at: '2026-01-15T00:00:00.000Z',
    }),
    makeLink({
      id: 'op-4',
      folder_id: 'f-design',
      url: 'https://figma.com/file/abc',
      domain: 'figma.com',
      title: 'Archived Tokens',
      status: LinkStatus.ARCHIVED,
      tags: ['ui'],
      created_at: '2025-12-01T00:00:00.000Z',
      updated_at: '2026-05-01T00:00:00.000Z',
    }),
  ];

  const opIndex = createWorkspaceSearchIndex(OP_LINKS, OP_FOLDERS);
  const runOp = (query: string) => {
    const direct = searchWorkspace(query, OP_LINKS, OP_FOLDERS, { nowMs: NOW_MS });
    const indexed = searchWorkspaceWithIndex(opIndex, query, { nowMs: NOW_MS });
    assert.deepEqual(indexed, direct, `operator parity mismatch for "${query}"`);
    return indexed.links.map((h) => h.link.id);
  };

  it('filters accurately by is:status, is:pinned, is:stale, is:broken, is:dup, site:, in:, and combined text', () => {
    assert.deepEqual(runOp('is:pinned'), ['op-1']);
    assert.deepEqual(runOp('is:reading'), ['op-2']);
    assert.deepEqual(runOp('is:archived'), ['op-4']);
    assert.deepEqual(runOp('is:broken'), ['op-3']);
    assert.deepEqual(runOp('is:stale'), ['op-3']);
    assert.deepEqual(runOp('is:stale90'), ['op-3']);
    assert.deepEqual(runOp('is:dup').sort(), ['op-1', 'op-2']);
    assert.deepEqual(runOp('site:github.com is:unread'), ['op-1']);
    assert.deepEqual(runOp('in:"Design System" #ui').sort(), ['op-2', 'op-4']);
    assert.deepEqual(runOp('in:engineering guide'), ['op-3']);

    const parsed = parseWorkspaceQuery('is:pinned site:github.com in:"Design System" #React next');
    assert.equal(parsed.hasOperators, true);
    assert.equal(parsed.pinned, true);
    assert.deepEqual(parsed.sites, ['github.com']);
    assert.deepEqual(parsed.folders, ['design system']);
    assert.deepEqual(parsed.tags, ['react']);
    assert.deepEqual(parsed.rawTags, ['React']);
    assert.deepEqual(parsed.textTokens, ['next']);
  });

  it('collects visible workspace tags sorted by frequency excluding internal tags', () => {
    const tags = collectAvailableTags(OP_LINKS);
    assert.deepEqual(
      tags.map((entry) => `${entry.normalized}:${entry.count}`),
      ['react:2', 'ui:2', 'guide:1']
    );
  });

  it('matches CJK original_title with index parity, enforces host-only site: with m./mobile., and filters padded #saved-tab', () => {
    assert.deepEqual(
      filterVisibleTags(['  #saved-tab', 'saved-tab', '  #React ', 'react']),
      ['React']
    );

    const extraFolders = [makeFolder({ id: 'f-extra', name: 'Intl', parent_id: null, order_index: 0 })];
    const extraLinks: LinkItem[] = [
      makeLink({
        id: 'cjk-1',
        folder_id: 'f-extra',
        url: 'https://m.wikipedia.org/wiki/Rust',
        domain: 'm.wikipedia.org',
        title: 'Rust Language Overview',
        original_title: '東京の最新技術ガイド',
        tags: ['  #saved-tab', 'tech'],
      }),
      makeLink({
        id: 'mobile-1',
        folder_id: 'f-extra',
        url: 'https://mobile.wikipedia.org/wiki/TypeScript',
        domain: 'mobile.wikipedia.org',
        title: 'TypeScript Docs',
      }),
      makeLink({
        id: 'query-spoof',
        folder_id: 'f-extra',
        url: 'https://other.example.com/redirect?next=wikipedia.org/wiki/Rust',
        domain: 'other.example.com',
        title: 'Redirect Page',
      }),
      makeLink({
        id: 'path-match',
        folder_id: 'f-extra',
        url: 'https://github.com/vercel/next.js',
        domain: 'github.com',
        title: 'Next.js',
      }),
    ];

    const extraIndex = createWorkspaceSearchIndex(extraLinks, extraFolders);
    const runExtra = (q: string) => {
      const direct = searchWorkspace(q, extraLinks, extraFolders);
      const indexed = searchWorkspaceWithIndex(extraIndex, q);
      assert.deepEqual(indexed, direct, `parity mismatch for "${q}"`);
      return indexed.links.map((h) => h.link.id);
    };

    // Original CJK title searchable even after auto-translation
    assert.deepEqual(runExtra('東京'), ['cjk-1']);
    assert.deepEqual(runExtra('最新技術'), ['cjk-1']);

    // site: without slash matches host only (ignoring query param) and strips m./mobile.
    assert.deepEqual(runExtra('site:wikipedia.org').sort(), ['cjk-1', 'mobile-1']);
    assert.deepEqual(runExtra('site:github.com/vercel'), ['path-match']);

    // Padded internal tag never surfaces in collectAvailableTags
    assert.deepEqual(
      collectAvailableTags(extraLinks).map((e) => e.normalized),
      ['tech']
    );
  });
});

