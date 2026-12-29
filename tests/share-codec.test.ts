import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSharePayloadFromGroup,
  decodeSharePayload,
  encodeSharePayload,
  SHARE_HASH_MAX_LENGTH,
} from '../lib/share-codec';
import {
  buildExportFilename,
  buildMarkdownExport,
  buildStandaloneHtmlExport,
} from '../lib/workspace-export';
import { Folder, LinkItem, LinkStatus } from '../lib/types';

function makeFolder(overrides: Partial<Folder> & { id: string; name: string }): Folder {
  return {
    user_id: 'u1',
    parent_id: null,
    order_index: 0,
    color: 'indigo',
    ...overrides,
  };
}

function makeLink(overrides: Partial<LinkItem> & { id: string; url: string; title: string }): LinkItem {
  return {
    user_id: 'u1',
    folder_id: 'f1',
    domain: 'example.com',
    description: '',
    image_url: null,
    favicon: '',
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

describe('serverless share codec (deflate-raw & base64url fallback)', () => {
  it('round-trips Vietnamese group names, colors, URLs, and visible tags', async () => {
    const folder = makeFolder({ id: 'f1', name: 'Tài liệu React & Next.js', color: 'emerald' });
    const links = [
      makeLink({
        id: 'l1',
        url: 'https://react.dev/learn',
        title: 'React Docs — Hướng dẫn',
        tags: ['saved-tab', 'react', 'docs'],
      }),
      makeLink({
        id: 'l2',
        url: 'https://nextjs.org/docs',
        title: 'Next.js App Router',
        tags: [],
      }),
      makeLink({
        id: 'l3',
        url: 'https://typescript.org/docs',
        title: 'TypeScript Handbook',
        tags: ['ts'],
      }),
    ];

    const payload = buildSharePayloadFromGroup(folder, links);
    assert.equal(payload.t.length, 3);
    // Internal saved-tab tag must be stripped
    assert.deepEqual(payload.t[0][2], ['react', 'docs']);

    const encoded = await encodeSharePayload(payload);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;

    const decoded = await decodeSharePayload(`#${encoded.hash}`);
    assert.deepEqual(decoded, payload);

    // Explicitly verify uncompressed fallback (`u:` prefix) round-trip too
    const uncompressed = await encodeSharePayload(payload, { forceUncompressed: true });
    assert.equal(uncompressed.ok, true);
    if (!uncompressed.ok) return;
    assert.ok(uncompressed.hash.startsWith('u:'));
    const decodedUncompressed = await decodeSharePayload(uncompressed.hash);
    assert.deepEqual(decodedUncompressed, payload);
  });

  it('rejects javascript:/data: URLs, corrupt hashes, and payloads exceeding 8000 chars', async () => {
    const unsafeEncoded = await encodeSharePayload({
      v: 1,
      n: 'Unsafe',
      t: [
        ['XSS', 'javascript:alert(1)'],
        ['Data', 'data:text/html,<script>alert(1)</script>'],
      ],
    });
    assert.deepEqual(unsafeEncoded, { ok: false, reason: 'empty' });

    // Even a manually crafted raw `u:` payload containing javascript: URL must be rejected on decode
    const craftedJson = JSON.stringify({
      v: 1,
      n: 'Crafted',
      t: [['Evil', 'javascript:alert(1)']],
    });
    const craftedHash = `u:${Buffer.from(craftedJson, 'utf8').toString('base64url')}`;
    assert.equal(await decodeSharePayload(craftedHash), null);

    // Corrupt / truncated hashes return null safely
    assert.equal(await decodeSharePayload(''), null);
    assert.equal(await decodeSharePayload('z:not-valid-deflate-bytes'), null);
    assert.equal(await decodeSharePayload('x:unknownprefix'), null);

    // Guardrail: exceeding SHARE_HASH_MAX_LENGTH returns too_large
    const hugeTabs: Array<[string, string]> = [];
    for (let i = 0; i < 400; i++) {
      hugeTabs.push([
        `Unique Long Tab Entry Title Number ${i} with extra entropy ${Math.sin(i).toFixed(8)}`,
        `https://example-${i}.org/path/to/article/${i}?ref=long-unique-param-${i}`,
      ]);
    }
    const tooBig = await encodeSharePayload({
      v: 1,
      n: 'Huge Group',
      t: hugeTabs,
    });
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) {
      assert.equal(tooBig.reason, 'too_large');
    }
    assert.equal(SHARE_HASH_MAX_LENGTH, 8000);
  });
});

describe('Markdown and standalone HTML exports', () => {
  it('builds hierarchical Markdown and XSS-safe standalone HTML with escaped content', () => {
    const folders = [
      makeFolder({ id: 'f1', name: 'Work <Team>', parent_id: null, order_index: 0 }),
      makeFolder({ id: 'f2', name: 'Subgroup "Alpha"', parent_id: 'f1', order_index: 1 }),
    ];
    const links = [
      makeLink({
        id: 'l1',
        folder_id: 'f1',
        url: 'https://example.com/a',
        domain: 'example.com',
        title: '[Guide] <script>alert(1)</script>',
        tags: ['saved-tab', 'work', '<tag>'],
      }),
      makeLink({
        id: 'l2',
        folder_id: 'f2',
        url: 'https://docs.example.org/b',
        domain: 'docs.example.org',
        title: 'Nested Doc',
        tags: [],
      }),
      makeLink({
        id: 'l3',
        folder_id: 'f1',
        url: 'javascript:alert(2)',
        domain: '',
        title: 'Bad URL',
      }),
    ];

    const md = buildMarkdownExport(folders, links, { rootTitle: 'My Tabs' });
    assert.ok(md.includes('# My Tabs'));
    assert.ok(md.includes('## Work <Team>'));
    assert.ok(md.includes('### Subgroup "Alpha"'));
    assert.ok(md.includes('\\[Guide\\]'));
    assert.ok(md.includes('`#work`'));
    assert.ok(!md.includes('saved-tab'));
    assert.ok(!md.includes('javascript:alert'));

    const html = buildStandaloneHtmlExport(folders, links, {
      rootTitle: 'Export <Demo>',
      exportedAt: new Date('2026-06-15T00:00:00.000Z'),
    });
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.includes('Export &lt;Demo&gt;'));
    assert.ok(html.includes('Work &lt;Team&gt;'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(!html.includes('javascript:alert'));

    const mdFile = buildExportFilename('markdown', new Date('2026-06-15T00:00:00.000Z'), 'Tài liệu React');
    assert.equal(mdFile, 'tabflow-tai-lieu-react-2026-06-15.md');
    const htmlFile = buildExportFilename('html', new Date('2026-06-15T00:00:00.000Z'));
    assert.equal(htmlFile, 'tabflow-tabs-2026-06-15.html');
  });

  it('escapes URL parentheses, backtick tags, and multiline titles in Markdown exports', () => {
    const folders = [makeFolder({ id: 'f1', name: 'Wiki', parent_id: null, order_index: 0 })];
    const links = [
      makeLink({
        id: 'l1',
        folder_id: 'f1',
        url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
        domain: 'en.wikipedia.org',
        title: 'Rust\nLanguage [Guide]',
        tags: ['rust`lang', 'saved-tab'],
      }),
    ];

    const md = buildMarkdownExport(folders, links, { rootTitle: 'Export' });
    assert.ok(
      md.includes('- [Rust Language \\[Guide\\]](https://en.wikipedia.org/wiki/Rust_%28programming_language%29)')
    );
    assert.ok(md.includes('``#rust`lang``'));
  });
});

describe('share codec UTF-8 tag byte cap & BiDi sanitization', () => {
  it('truncates multibyte UTF-8 tags to <= 40 bytes without breaking surrogates and strips BiDi RLO controls', async () => {
    const emojiTag = '🔥'.repeat(15); // 60 UTF-8 bytes, 30 UTF-16 code units
    const viTag = 'tiếng-việt-rất-dài-quá-giới-hạn-bốn-mươi-byte';
    const folder = makeFolder({ id: 'f-bidi', name: 'Group \u202Egpj.exe', color: 'blue' });
    const links = [
      makeLink({
        id: 'l-bidi',
        url: 'https://example.com/doc',
        title: 'Safe \u202ETitle\u2066Doc',
        tags: [emojiTag, viTag, 'saved-tab'],
      }),
    ];

    const payload = buildSharePayloadFromGroup(folder, links);
    assert.equal(payload.t.length, 1);
    const [title, , tags] = payload.t[0];
    assert.equal(title.includes('\u202E'), false);
    assert.equal(title.includes('\u2066'), false);
    assert.ok(Array.isArray(tags) && tags.length === 2);
    for (const tag of tags) {
      assert.ok(Buffer.byteLength(tag, 'utf8') <= 40);
      // No lone UTF-16 surrogate halves
      assert.equal(/[\uD800-\uDFFF]/.test(tag.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), false);
    }

    const encoded = await encodeSharePayload(payload);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;
    const decoded = await decodeSharePayload(encoded.hash);
    assert.ok(decoded);
    assert.equal(decoded.t[0][0].includes('\u202E'), false);
    for (const tag of decoded.t[0][2] ?? []) {
      assert.ok(Buffer.byteLength(tag, 'utf8') <= 40);
    }
  });
});

