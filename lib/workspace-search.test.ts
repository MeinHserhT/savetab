import test from 'node:test';
import assert from 'node:assert/strict';
import { Folder, LinkItem, LinkStatus } from './types';
import { normalizeSearchText, searchWorkspace } from './workspace-search';

function makeFolder(overrides: Partial<Folder> & { id: string; name: string }): Folder {
  return {
    user_id: 'u1',
    parent_id: null,
    order_index: 0,
    color: 'blue',
    ...overrides,
  };
}

function makeLink(overrides: Partial<LinkItem> & { id: string; url: string }): LinkItem {
  return {
    user_id: 'u1',
    folder_id: null,
    domain: 'example.com',
    title: 'Example',
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 3,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-11-01T10:00:00.000Z',
    updated_at: '2026-11-01T10:00:00.000Z',
    ...overrides,
  };
}

test('normalizeSearchText strips Vietnamese diacritics and maps đ/Đ to d', () => {
  assert.equal(normalizeSearchText('Tài liệu Đọc thêm'), 'tai lieu doc them');
  assert.equal(normalizeSearchText('  ĐẶC BIỆT  '), 'dac biet');
  assert.equal(normalizeSearchText('Nhạc Chill 2026'), 'nhac chill 2026');
});

test('searchWorkspace matches Vietnamese titles without diacritics and finds folders', () => {
  const folders: Folder[] = [
    makeFolder({ id: 'f-docs', name: 'Tài liệu đọc thêm', color: 'emerald', order_index: 0 }),
    makeFolder({ id: 'f-music', name: 'Nhạc làm việc', color: 'rose', order_index: 1 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-1',
      folder_id: 'f-docs',
      url: 'https://developer.mozilla.org/vi/docs',
      domain: 'developer.mozilla.org',
      title: 'Hướng dẫn Tài liệu Web',
      updated_at: '2026-11-02T10:00:00.000Z',
    }),
    makeLink({
      id: 'l-2',
      folder_id: 'f-music',
      url: 'https://www.youtube.com/watch?v=abc12345678',
      domain: 'youtube.com',
      title: 'Lofi Coding Session',
      description: 'YouTube video by Lofi Girl',
      updated_at: '2026-11-03T10:00:00.000Z',
    }),
  ];

  const res = searchWorkspace('tai lieu doc', links, folders);
  assert.equal(res.folders.length, 1);
  assert.equal(res.folders[0].folder.id, 'f-docs');
  assert.equal(res.folders[0].linkCount, 1);

  const linkRes = searchWorkspace('tai lieu', links, folders);
  assert.equal(linkRes.links.length, 1);
  assert.equal(linkRes.links[0].link.id, 'l-1');
  assert.equal(linkRes.links[0].folderName, 'Tài liệu đọc thêm');
});

test('searchWorkspace matches across title, domain, url, YouTube channel, description, tags, and parent folder with multi-token AND', () => {
  const folders: Folder[] = [
    makeFolder({ id: 'f-design', name: 'Design Systems', color: 'violet', order_index: 0 }),
    makeFolder({ id: 'f-video', name: 'Videos', color: 'red', order_index: 1 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-figma',
      folder_id: 'f-design',
      url: 'https://www.figma.com/community/file/12345?tab=tokens',
      domain: 'www.figma.com',
      title: 'UI Component Kit',
      description: 'Accessible button tokens for product teams',
      tags: ['ui-kit', 'accessibility'],
    }),
    makeLink({
      id: 'l-yt-direct',
      folder_id: 'f-video',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      domain: 'youtube.com',
      title: 'TypeScript Generics Deep Dive',
      channel_name: 'Matt Pocock',
      description: 'Advanced tips',
    }),
    makeLink({
      id: 'l-yt-fallback',
      folder_id: 'f-video',
      url: 'https://youtu.be/xyz98765432',
      domain: 'youtu.be',
      title: 'CSS Grid Layout Masterclass',
      channel_name: null,
      description: 'YouTube video by Kevin Powell',
    }),
  ];

  // Multi-token across folder name + domain
  const designFigma = searchWorkspace('design figma', links, folders);
  assert.deepEqual(
    designFigma.links.map((h) => h.link.id),
    ['l-figma']
  );
  assert.equal(designFigma.links[0].cleanDomain, 'figma.com');

  // Direct channel_name match
  const matt = searchWorkspace('matt pocock typescript', links, folders);
  assert.deepEqual(
    matt.links.map((h) => h.link.id),
    ['l-yt-direct']
  );
  assert.equal(matt.links[0].channelName, 'Matt Pocock');

  // Fallback channel resolved from description via resolveYouTubeChannelFromLink
  const kevin = searchWorkspace('kevin powell', links, folders);
  assert.deepEqual(
    kevin.links.map((h) => h.link.id),
    ['l-yt-fallback']
  );
  assert.equal(kevin.links[0].channelName, 'Kevin Powell');

  // Tag + URL query param + description
  const byTag = searchWorkspace('accessibility tokens', links, folders);
  assert.deepEqual(
    byTag.links.map((h) => h.link.id),
    ['l-figma']
  );
  assert.equal(byTag.links[0].matchedTag, 'accessibility');

  // Missing one token rejects result (AND semantics)
  const missingToken = searchWorkspace('design nonexistent', links, folders);
  assert.equal(missingToken.links.length, 0);
  assert.equal(missingToken.folders.length, 0);
});

test('searchWorkspace ranks exact/prefix title above substring title above domain above url/description', () => {
  const links: LinkItem[] = [
    makeLink({
      id: 'l-desc',
      url: 'https://example.org/post',
      domain: 'example.org',
      title: 'Frontend Notes',
      description: 'Notes about react architecture',
    }),
    makeLink({
      id: 'l-domain',
      url: 'https://react.dev/learn',
      domain: 'react.dev',
      title: 'Official Docs',
    }),
    makeLink({
      id: 'l-sub',
      url: 'https://blog.example.com/1',
      domain: 'blog.example.com',
      title: 'Understanding reactive state',
    }),
    makeLink({
      id: 'l-prefix',
      url: 'https://blog.example.com/2',
      domain: 'blog.example.com',
      title: 'React Server Components',
    }),
    makeLink({
      id: 'l-exact',
      url: 'https://blog.example.com/3',
      domain: 'blog.example.com',
      title: 'React',
    }),
  ];

  const res = searchWorkspace('react', links, []);
  assert.deepEqual(
    res.links.map((h) => h.link.id),
    ['l-exact', 'l-prefix', 'l-sub', 'l-domain', 'l-desc']
  );
});

test('searchWorkspace matches folder by localized color label', () => {
  const folders: Folder[] = [
    makeFolder({ id: 'f-1', name: 'Work', color: 'emerald', order_index: 0 }),
    makeFolder({ id: 'f-2', name: 'Personal', color: 'crimson', order_index: 1 }),
  ];

  const res = searchWorkspace('luc bao', [], folders, {
    colorLabels: { emerald: 'Xanh lục bảo', crimson: 'Đỏ thẫm' },
  });
  assert.deepEqual(
    res.folders.map((h) => h.folder.id),
    ['f-1']
  );
});

test('searchWorkspace empty query returns recently updated links capped by maxLinks and omits folders', () => {
  const folders: Folder[] = [makeFolder({ id: 'f-1', name: 'Work', order_index: 0 })];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-old',
      folder_id: 'f-1',
      url: 'https://a.example.com',
      title: 'Old',
      updated_at: '2026-10-01T00:00:00.000Z',
    }),
    makeLink({
      id: 'l-newest',
      folder_id: 'f-1',
      url: 'https://b.example.com',
      title: 'Newest',
      updated_at: '2026-12-01T00:00:00.000Z',
    }),
    makeLink({
      id: 'l-mid',
      folder_id: 'f-1',
      url: 'https://c.example.com',
      title: 'Mid',
      updated_at: '2026-11-15T00:00:00.000Z',
    }),
  ];

  const res = searchWorkspace('   ', links, folders, { maxLinks: 2 });
  assert.equal(res.folders.length, 0);
  assert.equal(res.totalMatchedFolders, 0);
  assert.equal(res.totalMatchedLinks, 3);
  assert.deepEqual(
    res.links.map((h) => h.link.id),
    ['l-newest', 'l-mid']
  );
});

test('searchWorkspace handles regex metacharacters and special punctuation safely', () => {
  const links: LinkItem[] = [
    makeLink({
      id: 'l-special',
      url: 'https://example.com/search?q=(a+b)*[c]',
      title: 'C++ & [Regex] (Draft)',
    }),
  ];
  const res = searchWorkspace('c++ [regex]', links, []);
  assert.equal(res.links.length, 1);
  assert.equal(res.links[0].link.id, 'l-special');
});

test('searchWorkspace safely handles prototype-key folder colors, malformed tags, and missing folder names', () => {
  const malformedFolders = [
    makeFolder({
      id: 'f-ctor',
      name: 'Alpha',
      color: 'constructor' as unknown as Folder['color'],
      order_index: 0,
    }),
    makeFolder({
      id: 'f-tostr',
      name: undefined as unknown as string,
      color: 'toString' as unknown as Folder['color'],
      order_index: 1,
    }),
  ];
  const malformedLinks = [
    makeLink({
      id: 'l-malformed',
      folder_id: 'f-tostr',
      url: 'https://safe.example.com/ok',
      title: 'Safe Tab',
      tags: ['ok', null, 123] as unknown as string[],
    }),
  ];

  const byTag = searchWorkspace('ok', malformedLinks, malformedFolders, {
    colorLabels: { blue: 'Blue' },
  });
  assert.deepEqual(
    byTag.links.map((h) => h.link.id),
    ['l-malformed']
  );
  assert.equal(byTag.links[0].matchedTag, 'ok');

  const byFolder = searchWorkspace('alpha', malformedLinks, malformedFolders, {
    colorLabels: { blue: 'Blue' },
  });
  assert.deepEqual(
    byFolder.folders.map((h) => h.folder.id),
    ['f-ctor']
  );
});

test('searchWorkspace collapses whitespace, guards NaN limits, and breaks equal-epoch ISO ties deterministically', () => {
  assert.equal(normalizeSearchText('  react   docs \t '), 'react docs');

  const links: LinkItem[] = [
    makeLink({
      id: 'l-second',
      url: 'https://example.com/2',
      title: 'React Docs',
      order_index: 2,
      updated_at: '2026-11-10T10:00:00Z',
    }),
    makeLink({
      id: 'l-first',
      url: 'https://example.com/1',
      title: 'React Docs',
      order_index: 1,
      updated_at: '2026-11-10T10:00:00.000Z',
    }),
  ];

  const singleSpace = searchWorkspace('react docs', links, [], {
    maxLinks: Number.NaN,
    maxFolders: Number.NaN,
  });
  const multiSpace = searchWorkspace('react    docs', links, []);
  assert.equal(singleSpace.links.length, 2);
  assert.equal(singleSpace.links[0].score, multiSpace.links[0].score);

  const emptyOrder = searchWorkspace('', links, [], { maxLinks: Number.NaN });
  assert.deepEqual(
    emptyOrder.links.map((h) => h.link.id),
    ['l-first', 'l-second']
  );
});

test('searchWorkspace strips leading # for tag queries and decodes percent-encoded Unicode URLs', () => {
  const links: LinkItem[] = [
    makeLink({
      id: 'l-tag',
      url: 'https://vi.wikipedia.org/wiki/H%C3%A0_N%E1%BB%99i?bad=%ZZ',
      title: 'Capital Overview',
      tags: ['accessibility', 'ui-kit'],
    }),
  ];

  const hashTag = searchWorkspace('#accessibility', links, []);
  assert.equal(hashTag.links.length, 1);
  assert.equal(hashTag.links[0].matchedTag, 'accessibility');

  const partialHashTag = searchWorkspace('#ui', links, []);
  assert.equal(partialHashTag.links.length, 1);
  assert.equal(partialHashTag.links[0].matchedTag, 'ui-kit');

  const decodedUrlHit = searchWorkspace('ha noi', links, []);
  assert.equal(decodedUrlHit.links.length, 1);
  assert.equal(decodedUrlHit.links[0].link.id, 'l-tag');
});

test('searchWorkspace rolls up descendant folder counts, exposes directLinkCount/parentPath, and matches parent folders for nested tabs', () => {
  const folders: Folder[] = [
    makeFolder({ id: 'f-eng', name: 'Engineering', order_index: 0 }),
    makeFolder({ id: 'f-fe', name: 'Frontend', parent_id: 'f-eng', order_index: 1 }),
    makeFolder({ id: 'f-docs', name: 'Docs', parent_id: 'f-fe', order_index: 2 }),
  ];
  const links: LinkItem[] = [
    makeLink({ id: 'l-direct', folder_id: 'f-eng', url: 'https://a.example.com', title: 'Direct Root Tab' }),
    makeLink({ id: 'l-deep', folder_id: 'f-docs', url: 'https://b.example.com', title: 'CSS Tokens' }),
  ];

  const byParent = searchWorkspace('engineering', links, folders);
  const engFolderHit = byParent.folders.find((f) => f.folder.id === 'f-eng');
  assert.ok(engFolderHit);
  assert.equal(engFolderHit.directLinkCount, 1);
  assert.equal(engFolderHit.linkCount, 2);
  assert.equal(engFolderHit.childFolderCount, 2);
  assert.equal(engFolderHit.parentPath, null);

  const docsFolderHit = byParent.folders.find((f) => f.folder.id === 'f-docs');
  assert.ok(docsFolderHit);
  assert.equal(docsFolderHit.parentPath, 'Engineering / Frontend');

  // Descendant tab matches ancestor folder query and exposes full folderPath
  const deepLinkHit = byParent.links.find((l) => l.link.id === 'l-deep');
  assert.ok(deepLinkHit);
  assert.equal(deepLinkHit.folderName, 'Docs');
  assert.equal(deepLinkHit.folderPath, 'Engineering / Frontend / Docs');
});

