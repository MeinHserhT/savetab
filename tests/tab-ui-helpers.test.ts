import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Folder, LinkStatus } from '../lib/types';
import {
  CONTRAST_COLOR_SEQUENCE,
  buildHierarchicalFolderOptions,
  countLinksByStatus,
  escapeMarkdownLinkText,
  escapeMarkdownLinkUrl,
  filterLinksByBoardFilters,
  formatLinksAsMarkdown,
  formatLinksAsPlainUrls,
  getFaviconCandidates,
  getVisibleLinkTags,
  getVisibleStatusFilters,
  matchesBoardFilters,
  pickNextTabGroupColor,
  resolveOriginFaviconUrl,
} from '../lib/tab-ui-helpers';

describe('getFaviconCandidates', () => {
  it('tries direct origin /favicon.ico before Google fallback for legacy Google proxy favicons', () => {
    const candidates = getFaviconCandidates(
      'https://www.google.com/s2/favicons?domain=docs.rs&sz=32',
      'docs.rs',
      'https://docs.rs/tokio/latest'
    );
    assert.deepEqual(candidates, [
      'https://docs.rs/favicon.ico',
      'https://www.google.com/s2/favicons?domain=docs.rs&sz=64',
    ]);
  });

  it('keeps explicit site icon first, then falls back to /favicon.ico and Google s2 proxy', () => {
    const candidates = getFaviconCandidates(
      'https://cdn.example.com/old-icon.png',
      'example.com',
      'https://example.com/article'
    );
    assert.deepEqual(candidates, [
      'https://cdn.example.com/old-icon.png',
      'https://example.com/favicon.ico',
      'https://www.google.com/s2/favicons?domain=example.com&sz=64',
    ]);
  });

  it('handles empty favicon and deduplicates YouTube origin favicon', () => {
    assert.deepEqual(
      getFaviconCandidates('', 'news.ycombinator.com', 'https://news.ycombinator.com/newest'),
      [
        'https://news.ycombinator.com/favicon.ico',
        'https://www.google.com/s2/favicons?domain=news.ycombinator.com&sz=64',
      ]
    );

    assert.deepEqual(
      getFaviconCandidates(
        'https://www.youtube.com/favicon.ico',
        'youtube.com',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      ),
      [
        'https://www.youtube.com/favicon.ico',
        'https://www.google.com/s2/favicons?domain=youtube.com&sz=64',
      ]
    );
  });

  it('upgrades sz on a stored Google proxy when both domain and url are absent', () => {
    assert.deepEqual(
      getFaviconCandidates('https://www.google.com/s2/favicons?domain=foo.dev&sz=16', '', ''),
      ['https://www.google.com/s2/favicons?domain=foo.dev&sz=64']
    );
  });
});

describe('resolveOriginFaviconUrl', () => {
  it('upgrades clean http:// public hostnames to https:// and preserves https:// origins', () => {
    assert.equal(
      resolveOriginFaviconUrl('http://example.com/blog/post'),
      'https://example.com/favicon.ico'
    );
    assert.equal(
      resolveOriginFaviconUrl('https://sub.example.com/docs'),
      'https://sub.example.com/favicon.ico'
    );
    assert.equal(resolveOriginFaviconUrl(null, 'docs.python.org'), 'https://docs.python.org/favicon.ico');
  });

  it('blocks IPv4 literals, dotless/localhost hosts, and custom http ports', () => {
    assert.equal(resolveOriginFaviconUrl('http://127.0.0.1/status', '127.0.0.1'), '');
    assert.equal(resolveOriginFaviconUrl('http://192.168.1.50/admin', '192.168.1.50'), '');
    assert.equal(resolveOriginFaviconUrl('http://localhost:3000/app', 'localhost'), '');
    assert.equal(resolveOriginFaviconUrl('http://example.com:8080/app'), '');
    assert.equal(resolveOriginFaviconUrl(null, '10.0.0.1:8000'), '');
  });
});

describe('pickNextTabGroupColor', () => {
  it('cycles deterministically through CONTRAST_COLOR_SEQUENCE and wraps on overflow', () => {
    assert.equal(pickNextTabGroupColor(0), CONTRAST_COLOR_SEQUENCE[0]);
    assert.equal(pickNextTabGroupColor(1), CONTRAST_COLOR_SEQUENCE[1]);
    assert.notEqual(pickNextTabGroupColor(0), pickNextTabGroupColor(1));
    assert.equal(
      pickNextTabGroupColor(CONTRAST_COLOR_SEQUENCE.length),
      CONTRAST_COLOR_SEQUENCE[0]
    );
    assert.equal(pickNextTabGroupColor(-3), CONTRAST_COLOR_SEQUENCE[3]);
  });
});

describe('reading status & tag filtering helpers', () => {
  const sampleLinks = [
    { id: '1', status: LinkStatus.UNREAD, tags: ['saved-tab', 'React', 'docs'] },
    { id: '2', status: LinkStatus.READING, tags: ['saved-tab', 'react', 'design'] },
    { id: '3', status: LinkStatus.ARCHIVED, tags: ['saved-tab', 'archive-note', 'docs'] },
    { id: '4', status: LinkStatus.UNREAD, tags: ['saved-tab'] },
  ];

  it('excludes internal saved-tab and deduplicates visible tags case-insensitively', () => {
    assert.deepEqual(
      getVisibleLinkTags(['saved-tab', '#saved-tab', '  #React ', 'react', 'UX', '']),
      ['React', 'UX']
    );
  });

  it('counts unread, reading, archived, and active (unread + reading) accurately', () => {
    assert.deepEqual(countLinksByStatus(sampleLinks), {
      active: 3,
      unread: 2,
      reading: 1,
      archived: 1,
    });
  });

  it('hides ARCHIVED tabs by default under the active filter and isolates each status cleanly', () => {
    assert.deepEqual(
      filterLinksByBoardFilters(sampleLinks, 'active').map((l) => l.id),
      ['1', '2', '4']
    );
    assert.deepEqual(
      filterLinksByBoardFilters(sampleLinks, 'unread').map((l) => l.id),
      ['1', '4']
    );
    assert.deepEqual(
      filterLinksByBoardFilters(sampleLinks, 'reading').map((l) => l.id),
      ['2']
    );
    assert.deepEqual(
      filterLinksByBoardFilters(sampleLinks, 'archived').map((l) => l.id),
      ['3']
    );
  });

  it('combines reading status with case-insensitive #tag filtering', () => {
    assert.deepEqual(
      filterLinksByBoardFilters(sampleLinks, 'active', '#REACT').map((l) => l.id),
      ['1', '2']
    );
    assert.deepEqual(
      filterLinksByBoardFilters(sampleLinks, 'archived', 'docs').map((l) => l.id),
      ['3']
    );
    assert.equal(
      matchesBoardFilters(sampleLinks[0], 'active', 'saved-tab'),
      false
    );
  });

  it('builds hierarchical folder options in indent and path styles while handling orphans and cycles safely', () => {
    const mk = (overrides: Partial<Folder> & { id: string; name: string }): Folder => ({
      user_id: 'u1',
      parent_id: null,
      order_index: 0,
      color: 'blue',
      ...overrides,
    });
    const folders: Folder[] = [
      mk({ id: 'f-b', name: 'Beta', order_index: 2048 }),
      mk({ id: 'f-a', name: 'Alpha', order_index: 1024 }),
      mk({ id: 'f-a1', name: 'Child', parent_id: 'f-a', order_index: 1024 }),
      mk({ id: 'f-a2', name: 'Grandchild', parent_id: 'f-a1', order_index: 1024 }),
      mk({ id: 'f-orphan', name: 'Orphan', parent_id: 'missing', order_index: 3072 }),
      mk({ id: 'f-cyc1', name: 'Cycle 1', parent_id: 'f-cyc2', order_index: 4096 }),
      mk({ id: 'f-cyc2', name: 'Cycle 2', parent_id: 'f-cyc1', order_index: 5120 }),
    ];

    const indented = buildHierarchicalFolderOptions(folders, 'indent');
    assert.deepEqual(
      indented.slice(0, 5),
      [
        { id: 'f-a', label: 'Alpha' },
        { id: 'f-a1', label: '\u00A0\u00A0↳ Child' },
        { id: 'f-a2', label: '\u00A0\u00A0\u00A0\u00A0↳ Grandchild' },
        { id: 'f-b', label: 'Beta' },
        { id: 'f-orphan', label: 'Orphan' },
      ]
    );
    // Cycle nodes must still be included without infinite recursion
    assert.equal(indented.length, folders.length);
    assert.ok(indented.some((o) => o.id === 'f-cyc1'));
    assert.ok(indented.some((o) => o.id === 'f-cyc2'));

    const paths = buildHierarchicalFolderOptions(folders, 'path');
    assert.deepEqual(
      paths.slice(0, 5),
      [
        { id: 'f-a', label: 'Alpha' },
        { id: 'f-a1', label: 'Alpha / Child' },
        { id: 'f-a2', label: 'Alpha / Child / Grandchild' },
        { id: 'f-b', label: 'Beta' },
        { id: 'f-orphan', label: 'Orphan' },
      ]
    );
    assert.equal(paths.length, folders.length);
  });
});

describe('getVisibleStatusFilters', () => {
  it('shows only active when workspace is empty or has only unread tabs', () => {
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 0, unread: 0, reading: 0, archived: 0 },
        0,
        'active'
      ),
      ['active']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 5, unread: 5, reading: 0, archived: 0 },
        0,
        'active'
      ),
      ['active']
    );
  });

  it('shows reading (without unread) when only reading tabs exist', () => {
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 3, unread: 0, reading: 3, archived: 0 },
        0,
        'active'
      ),
      ['active', 'reading']
    );
  });

  it('shows both unread and reading when both counts are positive', () => {
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 5, unread: 3, reading: 2, archived: 0 },
        0,
        'active'
      ),
      ['active', 'unread', 'reading']
    );
  });

  it('uses archivedBadgeCount for archived chip visibility (including unloaded cloud archives)', () => {
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 0, unread: 0, reading: 0, archived: 0 },
        4,
        'active'
      ),
      ['active', 'archived']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 5, unread: 3, reading: 2, archived: 0 },
        2,
        'active'
      ),
      ['active', 'unread', 'reading', 'archived']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 2, unread: 2, reading: 0, archived: 3 },
        0,
        'active'
      ),
      ['active']
    );
  });

  it('keeps the active status filter visible in canonical order even when count is zero or redundant', () => {
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 5, unread: 5, reading: 0, archived: 0 },
        0,
        'unread'
      ),
      ['active', 'unread']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 0, unread: 0, reading: 0, archived: 0 },
        0,
        'unread'
      ),
      ['active', 'unread']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 2, unread: 0, reading: 2, archived: 0 },
        1,
        'unread'
      ),
      ['active', 'unread', 'reading', 'archived']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 4, unread: 4, reading: 0, archived: 0 },
        0,
        'reading'
      ),
      ['active', 'reading']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 4, unread: 4, reading: 0, archived: 0 },
        0,
        'archived'
      ),
      ['active', 'archived']
    );
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: 3, unread: 2, reading: 1, archived: 0 },
        0,
        'archived'
      ),
      ['active', 'unread', 'reading', 'archived']
    );
  });

  it('treats negative or NaN counts as non-positive', () => {
    assert.deepEqual(
      getVisibleStatusFilters(
        { active: -1, unread: -2, reading: Number.NaN, archived: -1 },
        Number.NaN,
        'active'
      ),
      ['active']
    );
  });
});

describe('formatLinksAsPlainUrls & formatLinksAsMarkdown', () => {
  it('formats trimmed non-empty URLs separated by newlines', () => {
    assert.equal(
      formatLinksAsPlainUrls([
        { url: ' https://example.com/a ' },
        { url: '' },
        { url: 'https://example.com/b' },
      ]),
      'https://example.com/a\nhttps://example.com/b'
    );
  });

  it('escapes Markdown brackets, backslashes, newlines, and URL parentheses safely', () => {
    assert.equal(
      escapeMarkdownLinkText('Spec [v2] \\ draft\nnotes'),
      'Spec \\[v2\\] \\\\ draft notes'
    );
    assert.equal(
      escapeMarkdownLinkUrl('https://en.wikipedia.org/wiki/Rust_(programming_language)'),
      'https://en.wikipedia.org/wiki/Rust_%28programming_language%29'
    );
    assert.equal(
      formatLinksAsMarkdown([
        {
          title: 'Rust [Guide] (2026)',
          url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
          domain: 'en.wikipedia.org',
        },
        {
          title: '   ',
          url: 'https://example.com/docs',
          domain: 'example.com',
        },
      ]),
      [
        '- [Rust \\[Guide\\] (2026)](https://en.wikipedia.org/wiki/Rust_%28programming_language%29)',
        '- [example.com](https://example.com/docs)',
      ].join('\n')
    );
  });
});

describe('board URL filter query helpers', () => {
  it('parses valid status, repeated tag, tagMode, and group params and falls back safely on invalid values', async () => {
    const { parseBoardFiltersFromSearch } = await import('../lib/tab-ui-helpers');

    assert.deepEqual(parseBoardFiltersFromSearch(''), {
      status: 'active',
      tags: [],
      tagMode: 'all',
      folderId: null,
    });
    assert.deepEqual(parseBoardFiltersFromSearch('?status=reading&tag=%23Design&group=grp-1'), {
      status: 'reading',
      tags: ['Design'],
      tagMode: 'all',
      folderId: 'grp-1',
    });
    assert.deepEqual(
      parseBoardFiltersFromSearch('?tag=React&tag=TypeScript&tag=react&tagMode=any'),
      {
        status: 'active',
        tags: ['React', 'TypeScript'],
        tagMode: 'any',
        folderId: null,
      }
    );
    assert.deepEqual(parseBoardFiltersFromSearch('?status=bogus&tag=saved-tab&tagMode=any&group=%20%20'), {
      status: 'active',
      tags: [],
      tagMode: 'all',
      folderId: null,
    });
    assert.deepEqual(
      parseBoardFiltersFromSearch(`?tag=${'a'.repeat(80)}&group=${'g'.repeat(140)}`),
      { status: 'active', tags: [], tagMode: 'all', folderId: null }
    );
  });

  it('serializes non-default single and multi-tag filters, omits defaults, and preserves unrelated query params', async () => {
    const { buildBoardFilterSearch } = await import('../lib/tab-ui-helpers');

    assert.equal(
      buildBoardFilterSearch('', { status: 'active', tags: [], tagMode: 'all', folderId: null }),
      ''
    );
    assert.equal(
      buildBoardFilterSearch('?action=search', {
        status: 'archived',
        tags: ['#React'],
        tagMode: 'any',
        folderId: 'folder-42',
      }),
      '?action=search&status=archived&tag=React&group=folder-42'
    );
    assert.equal(
      buildBoardFilterSearch('', {
        status: 'active',
        tags: ['React', 'TypeScript'],
        tagMode: 'any',
        folderId: null,
      }),
      '?tag=React&tag=TypeScript&tagMode=any'
    );
    assert.equal(
      buildBoardFilterSearch('?status=reading&tag=React&tagMode=any&group=folder-42&utm=keep', {
        status: 'active',
        tags: ['saved-tab'],
        tagMode: 'all',
        folderId: null,
      }),
      '?utm=keep'
    );
    assert.equal(
      buildBoardFilterSearch('?status=unread&tag=cwv&group=f1', {
        status: 'active',
        tag: null,
        folderId: null,
      }),
      ''
    );
  });

  it('matches multi-tag AND/OR filters and toggles/remaps active tag lists cleanly', async () => {
    const {
      matchesBoardFilters,
      toggleTagInFilterList,
      remapTagFiltersAfterRename,
      removeTagFromFilterList,
    } = await import('../lib/tab-ui-helpers');

    const reactTsLink = { status: LinkStatus.UNREAD, tags: ['React', 'TypeScript'] };
    const reactOnlyLink = { status: LinkStatus.UNREAD, tags: ['React'] };

    assert.equal(matchesBoardFilters(reactTsLink, 'active', ['react', 'typescript'], 'all'), true);
    assert.equal(matchesBoardFilters(reactOnlyLink, 'active', ['react', 'typescript'], 'all'), false);
    assert.equal(matchesBoardFilters(reactOnlyLink, 'active', ['react', 'typescript'], 'any'), true);

    assert.deepEqual(toggleTagInFilterList(['React'], 'TypeScript'), ['React', 'TypeScript']);
    assert.deepEqual(toggleTagInFilterList(['React', 'TypeScript'], 'react'), ['TypeScript']);
    assert.deepEqual(
      remapTagFiltersAfterRename(['js', 'React'], 'JS', 'JavaScript'),
      ['JavaScript', 'React']
    );
    assert.deepEqual(
      remapTagFiltersAfterRename(['js', 'JavaScript'], 'js', 'JavaScript'),
      ['JavaScript']
    );
    assert.deepEqual(removeTagFromFilterList(['React', 'CSS'], 'css'), ['React']);
  });
});
