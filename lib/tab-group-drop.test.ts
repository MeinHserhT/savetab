import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFoldersFromParsedDrop,
  parseShortcutFileContent,
  parseTabFlowBackupJson,
  parseTabGroupFromTextOrHtml,
} from './tab-group-drop';
import { LinkStatus } from './types';

const GMAIL_A = 'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJabc';
const GMAIL_B = 'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJxyz';

test('drop/paste keeps distinct Gmail messages that differ only by fragment', () => {
  const parsed = parseTabGroupFromTextOrHtml(`${GMAIL_A}\n${GMAIL_B}`);
  assert.deepEqual(
    parsed.tabs.map((tab) => tab.url),
    [GMAIL_A, GMAIL_B]
  );
});

test('drop collapses one tab delivered via uri-list, text/plain, URL and text/html', () => {
  const parsed = parseTabGroupFromTextOrHtml(
    GMAIL_A,
    `<a href="${GMAIL_A}">Inbox</a>`,
    undefined,
    GMAIL_A,
    GMAIL_A
  );
  assert.equal(parsed.tabs.length, 1);
  assert.equal(parsed.tabs[0].url, GMAIL_A);
  assert.equal(parsed.tabs[0].title, 'Inbox');
});

test('drop collapses tracker-only URL variants of the same tab', () => {
  const parsed = parseTabGroupFromTextOrHtml(
    'https://example.com/post',
    undefined,
    undefined,
    'https://example.com/post?utm_source=newsletter&fbclid=abc'
  );
  assert.equal(parsed.tabs.length, 1);
});

test('HTML parser extracts links nested inside h1-h4 headings and preserves apostrophes in double-quoted hrefs', () => {
  const html = `
    <div>
      <h3><a href="https://en.wikipedia.org/wiki/Murphy's_law">Murphy&#8217;s Law</a></h3>
      <h2><a href="https://react.dev/blog">React Blog</a></h2>
    </div>
  `;
  const parsed = parseTabGroupFromTextOrHtml('', html);
  assert.deepEqual(
    parsed.tabs.map((t) => ({ url: t.url, title: t.title })),
    [
      { url: "https://en.wikipedia.org/wiki/Murphy's_law", title: 'Murphy’s Law' },
      { url: 'https://react.dev/blog', title: 'React Blog' },
    ]
  );
  // Linked headings must not become fake folder names
  assert.equal(parsed.groupName, undefined);
});

test('URL parser preserves balanced parentheses, parses multi-markdown/multi-URL lines cleanly, and accepts scheme-less host:port/query', () => {
  const text = [
    '(https://en.wikipedia.org/wiki/Rust_(programming_language))',
    '(https://example.com/docs)',
    '[Alpha](https://a.example.com) and [Rust](https://en.wikipedia.org/wiki/Rust_(programming_language)?v=1)',
    'Docs: https://b.example.com and https://c.example.com',
    'localhost:3000/dashboard?tab=1',
    'example.org?q=search',
  ].join('\n');
  const parsed = parseTabGroupFromTextOrHtml(text);
  const byUrl = new Map(parsed.tabs.map((t) => [t.url, t.title]));

  assert.ok(byUrl.has('https://en.wikipedia.org/wiki/Rust_(programming_language)'));
  assert.ok(byUrl.has('https://example.com/docs'));
  assert.equal(byUrl.get('https://a.example.com/'), 'Alpha');
  assert.equal(
    byUrl.get('https://en.wikipedia.org/wiki/Rust_(programming_language)?v=1'),
    'Rust'
  );
  // Multi-URL bare line must not bleed adjacent URLs into title
  assert.equal(byUrl.get('https://b.example.com/'), undefined);
  assert.equal(byUrl.get('https://c.example.com/'), undefined);
  assert.ok(byUrl.has('https://localhost:3000/dashboard?tab=1'));
  assert.ok(byUrl.has('https://example.org/?q=search'));
});

test('parseShortcutFileContent decodes XML entities in macOS .webloc files', () => {
  const webloc = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>URL</key><string>https://example.com/search?q=tabflow&amp;lang=vi&amp;page=2</string></dict></plist>`;
  const parsed = parseShortcutFileContent(webloc, 'My Search.webloc');
  assert.deepEqual(parsed, {
    url: 'https://example.com/search?q=tabflow&lang=vi&page=2',
    title: 'My Search',
  });
});

test('parseTabFlowBackupJson preserves empty folders, parent_id hierarchy, and full link metadata', async () => {
  const json = JSON.stringify({
    format: 'tabflow-workspace-backup',
    version: 1,
    exported_at: '2026-12-01T00:00:00.000Z',
    folders: [
      { id: 'f-root', name: 'Engineering', parent_id: null, order_index: 0, color: 'blue' },
      { id: 'f-sub', name: 'Empty Sub', parent_id: 'f-root', order_index: 1, color: 'emerald' },
    ],
    links: [
      {
        id: 'l-1',
        folder_id: 'f-root',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Talk',
        description: 'Detailed notes',
        status: LinkStatus.READING,
        tags: ['video', 'talk'],
        video_duration: '12:34',
        channel_name: 'Tech Channel',
        reading_minutes: 12,
      },
    ],
  });

  const backup = parseTabFlowBackupJson(json);
  assert.ok(backup);
  assert.equal(backup.folders.length, 2);
  assert.equal(backup.folders[1].parent_id, 'f-root');
  assert.equal(backup.folders[1].name, 'Empty Sub');
  assert.equal(backup.links[0].status, LinkStatus.READING);
  assert.deepEqual(backup.links[0].tags, ['video', 'talk']);
  assert.equal(backup.links[0].video_duration, '12:34');
  assert.equal(backup.links[0].channel_name, 'Tech Channel');

  const drop = parseTabGroupFromTextOrHtml(json);
  assert.ok(drop.backup);
  let importedCalled = false;
  const ok = await createFoldersFromParsedDrop({
    parsed: drop,
    defaultGroupName: 'New group',
    getFolderCount: () => 0,
    createFolderWithLinks: async () => {
      throw new Error('Should route full backup to importWorkspaceBackup');
    },
    importWorkspaceBackup: async (b) => {
      importedCalled = true;
      assert.equal(b.folders.length, 2);
      return { addedFolders: 2, addedLinks: 1, skippedDuplicates: 0 };
    },
  });
  assert.equal(ok, true);
  assert.equal(importedCalled, true);
});

