import test from 'node:test';
import assert from 'node:assert/strict';
import { Folder, LinkItem, LinkStatus } from './types';
import {
  WORKSPACE_BACKUP_FORMAT,
  WORKSPACE_BACKUP_VERSION,
  buildExportFilename,
  escapeHtml,
  serializeWorkspaceToBookmarksHtml,
  serializeWorkspaceToJson,
  toUnixSeconds,
} from './workspace-export';
import { parseWorkspaceData } from './workspace-storage';
import {
  mapChromeColorToTabGroupColor,
  parseTabGroupFromTextOrHtml,
} from './tab-group-drop';
import { decodeHtmlEntities, normalizeLinkUrlKey } from './kanban-rules';

function makeFolder(overrides: Partial<Folder> & { id: string; name: string }): Folder {
  return {
    user_id: 'firebase-secret-uid-123',
    parent_id: null,
    order_index: 0,
    color: 'blue',
    ...overrides,
  };
}

function makeLink(overrides: Partial<LinkItem> & { id: string; url: string }): LinkItem {
  return {
    user_id: 'firebase-secret-uid-123',
    folder_id: null,
    domain: 'example.com',
    title: 'Example Page',
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 3,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-11-10T08:00:00.000Z',
    updated_at: '2026-11-12T09:00:00.000Z',
    ...overrides,
  };
}

test('escapeHtml strips control characters/newlines and escapes HTML entities', () => {
  assert.equal(
    escapeHtml(`A & B <script>"alert('x')"</script>\r\nNext\tLine`),
    'A &amp; B &lt;script&gt;&quot;alert(&#39;x&#39;)&quot;&lt;/script&gt; Next Line'
  );
});

test('toUnixSeconds parses ISO/Date/ms and falls back on invalid inputs', () => {
  assert.equal(toUnixSeconds('2026-12-01T00:00:00.000Z', 99), 1796083200);
  assert.equal(toUnixSeconds(new Date('2026-12-01T00:00:00.000Z'), 99), 1796083200);
  assert.equal(toUnixSeconds('not-a-date', 42), 42);
  assert.equal(toUnixSeconds(-5000, 42), 42);
});

test('buildExportFilename produces deterministic YYYY-MM-DD filenames', () => {
  const fixedDate = new Date('2026-12-01T14:30:00.000Z');
  assert.equal(buildExportFilename('bookmarks', fixedDate), 'tabflow-bookmarks-2026-12-01.html');
  assert.equal(buildExportFilename('json', fixedDate), 'tabflow-backup-2026-12-01.json');
});

test('serializeWorkspaceToBookmarksHtml outputs Netscape format with strict escaping and http(s) filtering', () => {
  const exportedAt = new Date('2026-12-01T00:00:00.000Z');
  const folders: Folder[] = [
    makeFolder({ id: 'f-1', name: 'Dev & "Docs"\n<2026>', order_index: 0 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-ok',
      folder_id: 'f-1',
      url: 'https://example.com/path?a=1&b=2',
      title: `Guide <1> & "2" '3'\nLine2`,
      created_at: '2026-11-20T00:00:00.000Z',
      updated_at: '2026-11-25T00:00:00.000Z',
    }),
    makeLink({
      id: 'l-xss-js',
      folder_id: 'f-1',
      url: 'javascript:alert(1)',
      title: 'Malicious JS',
    }),
    makeLink({
      id: 'l-xss-data',
      folder_id: 'f-1',
      url: 'data:text/html,<script>alert(1)</script>',
      title: 'Malicious Data',
    }),
    makeLink({
      id: 'l-file',
      folder_id: 'f-1',
      url: 'file:///etc/passwd',
      title: 'Local File',
    }),
  ];

  const html = serializeWorkspaceToBookmarksHtml(folders, links, { exportedAt });

  assert.ok(html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'));
  assert.ok(html.includes('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">'));
  assert.ok(html.includes('<H1>TabFlow Bookmarks</H1>'));
  assert.ok(html.includes('Dev &amp; &quot;Docs&quot; &lt;2026&gt;'));
  assert.ok(
    html.includes(
      '<DT><A HREF="https://example.com/path?a=1&amp;b=2" ADD_DATE="1795132800">Guide &lt;1&gt; &amp; &quot;2&quot; &#39;3&#39; Line2</A>'
    )
  );
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('data:text/html'));
  assert.ok(!html.includes('file:///etc/passwd'));
});

test('serializeWorkspaceToBookmarksHtml preserves nested hierarchy, order_index, ungrouped links, and survives parent_id cycles without data loss', () => {
  const exportedAt = new Date('2026-12-01T00:00:00.000Z');
  const folders: Folder[] = [
    makeFolder({ id: 'f-second', name: 'Second Root', order_index: 2 }),
    makeFolder({ id: 'f-first', name: 'First Root', order_index: 1 }),
    makeFolder({ id: 'f-child', name: 'Nested Child', parent_id: 'f-first', order_index: 0 }),
    // Corrupt cycle A <-> B
    makeFolder({ id: 'f-cyc-a', name: 'Cycle A', parent_id: 'f-cyc-b', order_index: 3 }),
    makeFolder({ id: 'f-cyc-b', name: 'Cycle B', parent_id: 'f-cyc-a', order_index: 4 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-b',
      folder_id: 'f-first',
      url: 'https://second.example.com',
      title: 'Second Link',
      order_index: 2,
    }),
    makeLink({
      id: 'l-a',
      folder_id: 'f-first',
      url: 'https://first.example.com',
      title: 'First Link',
      order_index: 1,
    }),
    makeLink({
      id: 'l-child',
      folder_id: 'f-child',
      url: 'https://child.example.com',
      title: 'Child Link',
      order_index: 0,
    }),
    makeLink({
      id: 'l-cyc',
      folder_id: 'f-cyc-a',
      url: 'https://cycle.example.com',
      title: 'Cycle Link',
      order_index: 0,
    }),
    makeLink({
      id: 'l-ungrouped',
      folder_id: null,
      url: 'https://ungrouped.example.com',
      title: 'Ungrouped Link',
      order_index: 0,
    }),
    makeLink({
      id: 'l-orphan',
      folder_id: 'missing-folder-id',
      url: 'https://orphan.example.com',
      title: 'Orphan Link',
      order_index: 1,
    }),
  ];

  const html = serializeWorkspaceToBookmarksHtml(folders, links, { exportedAt });

  // Order preserved
  assert.ok(html.indexOf('First Root') < html.indexOf('Second Root'));
  assert.ok(html.indexOf('First Link') < html.indexOf('Second Link'));
  assert.ok(html.indexOf('Nested Child') > html.indexOf('First Root'));
  assert.ok(html.indexOf('Nested Child') < html.indexOf('Second Root'));

  // Cycle folders and links are emitted with zero loss
  assert.ok(html.includes('Cycle A'));
  assert.ok(html.includes('Cycle B'));
  assert.ok(html.includes('https://cycle.example.com'));

  // Ungrouped and orphaned links emitted at root level
  assert.ok(html.includes('https://ungrouped.example.com'));
  assert.ok(html.includes('https://orphan.example.com'));

  // Round-trip into TabFlow's existing HTML importer recovers all valid links and folder names
  const imported = parseTabGroupFromTextOrHtml(html, html);
  const importedUrls = new Set(imported.tabs.map((t) => t.url));
  assert.ok(importedUrls.has('https://first.example.com/'));
  assert.ok(importedUrls.has('https://second.example.com/'));
  assert.ok(importedUrls.has('https://child.example.com/'));
  assert.ok(importedUrls.has('https://cycle.example.com/'));
  assert.ok(importedUrls.has('https://ungrouped.example.com/'));
  assert.ok(importedUrls.has('https://orphan.example.com/'));
});

test('serializeWorkspaceToJson strips user_id, sorts deterministically, and round-trips with parseWorkspaceData & parseTabGroupFromTextOrHtml', () => {
  const exportedAt = new Date('2026-12-01T12:00:00.000Z');
  const folders: Folder[] = [
    makeFolder({ id: 'f-2', name: 'Reading', color: 'emerald', order_index: 1 }),
    makeFolder({ id: 'f-1', name: 'Engineering', color: 'crimson', order_index: 0 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-read',
      folder_id: 'f-2',
      url: 'https://read.example.com/1',
      title: 'Article One',
      order_index: 0,
      tags: ['reading'],
    }),
    makeLink({
      id: 'l-eng-2',
      folder_id: 'f-1',
      url: 'https://eng.example.com/2',
      title: 'Eng Two',
      order_index: 1,
    }),
    makeLink({
      id: 'l-eng-1',
      folder_id: 'f-1',
      url: 'https://eng.example.com/1',
      title: 'Eng One',
      order_index: 0,
    }),
  ];

  const json = serializeWorkspaceToJson(folders, links, { exportedAt });
  const parsedObj = JSON.parse(json) as Record<string, unknown>;

  assert.equal(parsedObj.format, WORKSPACE_BACKUP_FORMAT);
  assert.equal(parsedObj.version, WORKSPACE_BACKUP_VERSION);
  assert.equal(parsedObj.exported_at, '2026-12-01T12:00:00.000Z');
  assert.ok(!json.includes('firebase-secret-uid-123'));

  // Compatible with lib/workspace-storage.ts parseWorkspaceData
  const storageData = parseWorkspaceData(json);
  assert.ok(storageData, 'JSON backup must pass parseWorkspaceData validation');
  assert.deepEqual(
    storageData.folders.map((f) => f.id),
    ['f-1', 'f-2']
  );
  assert.deepEqual(
    storageData.links.map((l) => l.id),
    ['l-eng-1', 'l-eng-2', 'l-read']
  );

  // Round-trip into ChromeTabGroupModal / drop importer preserves each group name and color
  const dropParsed = parseTabGroupFromTextOrHtml(json);
  assert.equal(dropParsed.isGroupPayload, true);
  assert.ok(dropParsed.groups && dropParsed.groups.length === 2);
  assert.equal(dropParsed.groups[0].groupName, 'Engineering');
  assert.equal(dropParsed.groups[0].color, 'crimson');
  assert.deepEqual(
    dropParsed.groups[0].tabs.map((t) => t.url),
    ['https://eng.example.com/1', 'https://eng.example.com/2']
  );
  assert.equal(dropParsed.groups[1].groupName, 'Reading');
  assert.equal(dropParsed.groups[1].color, 'emerald');
  assert.deepEqual(
    dropParsed.groups[1].tabs.map((t) => t.url),
    ['https://read.example.com/1']
  );
});

test('bookmarks HTML export and parseTabGroupFromTextOrHtml preserve multi-query & URLs and avoid entity double-decoding', () => {
  const queryUrl = 'https://www.google.com/search?q=tabflow&hl=vi&page=2';
  const folders: Folder[] = [
    makeFolder({ id: 'f-q', name: 'Search & Research', order_index: 0 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-query',
      folder_id: 'f-q',
      url: queryUrl,
      domain: 'google.com',
      title: 'TabFlow Search',
    }),
  ];

  const html = serializeWorkspaceToBookmarksHtml(folders, links, {
    exportedAt: new Date('2026-12-01T00:00:00.000Z'),
  });
  assert.ok(html.includes('HREF="https://www.google.com/search?q=tabflow&amp;hl=vi&amp;page=2"'));

  const importedHtml = parseTabGroupFromTextOrHtml(html, html);
  assert.equal(importedHtml.tabs.length, 1);
  assert.equal(importedHtml.tabs[0].url, queryUrl);
  assert.equal(
    normalizeLinkUrlKey(importedHtml.tabs[0].url),
    normalizeLinkUrlKey(queryUrl)
  );

  const importedText = parseTabGroupFromTextOrHtml(html);
  assert.equal(importedText.tabs.length, 1);
  assert.equal(importedText.tabs[0].url, queryUrl);
  assert.equal(
    normalizeLinkUrlKey(importedText.tabs[0].url),
    normalizeLinkUrlKey(queryUrl)
  );

  assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.equal(decodeHtmlEntities('&amp;amp;'), '&amp;');
});

test('mapChromeColorToTabGroupColor and JSON backup import reject Object.prototype color keys', () => {
  assert.equal(mapChromeColorToTabGroupColor('constructor'), undefined);
  assert.equal(mapChromeColorToTabGroupColor('toString'), undefined);
  assert.equal(mapChromeColorToTabGroupColor('__proto__'), undefined);
  assert.equal(mapChromeColorToTabGroupColor('emerald'), 'emerald');

  const hostileJson = JSON.stringify({
    folders: [
      { id: 'f1', name: 'Proto Folder', color: 'constructor', order_index: 0 },
      { id: 'f2', name: 'String Folder', color: 'toString', order_index: 1 },
    ],
    links: [
      { id: 'l1', folder_id: 'f1', url: 'https://proto.example.com' },
      { id: 'l2', folder_id: 'f2', url: 'https://string.example.com' },
    ],
  });
  const parsed = parseTabGroupFromTextOrHtml(hostileJson);
  assert.equal(parsed.groups?.length, 2);
  assert.equal(parsed.groups?.[0].color, undefined);
  assert.equal(parsed.groups?.[1].color, undefined);
});

test('workspace export handles out-of-range exportedAt and control-only names without crashing or emitting empty tags', () => {
  const folders: Folder[] = [
    makeFolder({ id: 'f-ctrl', name: '\r\n\x00\t   ', order_index: 0 }),
  ];
  const links: LinkItem[] = [
    makeLink({
      id: 'l-ctrl',
      folder_id: 'f-ctrl',
      url: 'https://ctrl.example.com/page',
      domain: 'ctrl.example.com',
      title: '\x00\r\n   ',
      created_at: 'not-a-date',
      updated_at: 'not-a-date',
    }),
  ];

  const html = serializeWorkspaceToBookmarksHtml(folders, links, {
    exportedAt: 1e20,
    rootTitle: '\x00\t\n ',
  });
  assert.ok(html.includes('<TITLE>TabFlow Bookmarks</TITLE>'));
  assert.ok(html.includes('<H1>TabFlow Bookmarks</H1>'));
  assert.ok(html.includes('>Untitled Group</H3>'));
  assert.ok(html.includes('>ctrl.example.com</A>'));
  assert.ok(!html.includes('NaN'));
  assert.ok(!html.includes('></H3>'));
  assert.ok(!html.includes('></A>'));

  const json = serializeWorkspaceToJson(folders, links, { exportedAt: 1e20 });
  const parsed = JSON.parse(json) as { exported_at: string };
  assert.ok(Number.isFinite(Date.parse(parsed.exported_at)));
});

test('buildExportFilename uses local calendar date and HTML export preserves >2048-char http(s) guest links', () => {
  const localMidnight = new Date(2026, 11, 1, 0, 30, 0);
  assert.equal(
    buildExportFilename('bookmarks', localMidnight),
    'tabflow-bookmarks-2026-12-01.html'
  );
  assert.equal(
    buildExportFilename('json', localMidnight),
    'tabflow-backup-2026-12-01.json'
  );

  const longGuestUrl = `https://example.com/doc?q=${'x'.repeat(2100)}`;
  const html = serializeWorkspaceToBookmarksHtml(
    [makeFolder({ id: 'f-long', name: 'Long URLs' })],
    [makeLink({ id: 'l-long', folder_id: 'f-long', url: longGuestUrl, title: 'Long Guest Link' })],
    { exportedAt: localMidnight }
  );
  assert.ok(html.includes(longGuestUrl));
});

