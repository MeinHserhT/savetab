import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractMetaContent,
  extractYouTubeSearchDurationSeconds,
  extractYouTubeVideoId,
  humanizeFallbackTitle,
  parseHtmlMetadata,
  resolveAbsoluteUrl,
  resolveFaviconUrl,
  scrapeUrlMetadata,
  validateAndNormalizeUrl,
} from './scraper';
import type { SafeFetchDeps, TransportRequest, TransportResponse } from './safe-fetch';

function makeResponse(
  status: number,
  headers: Record<string, string>,
  body = ''
): TransportResponse {
  const bytes = new TextEncoder().encode(body);
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    body: (async function* () {
      if (bytes.byteLength > 0) yield bytes;
    })(),
    cancel() {},
  };
}

const publicLookup: NonNullable<SafeFetchDeps['lookup']> = async () => [
  { address: '93.184.215.14', family: 4 },
];

test('parses complete OpenGraph and Twitter card metadata accurately', () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>Fallback HTML Title</title>
        <meta property="og:title" content="Grid Systems in Graphic Design &amp; UI" />
        <meta property="og:description" content="A comprehensive treatise on Swiss typographic grids and spatial precision." />
        <meta property="og:image" content="/assets/og-grid.png" />
        <link rel="icon" href="/favicons/swiss.svg" />
      </head>
      <body><p> Swiss typography article content. </p></body>
    </html>
  `;

  const result = parseHtmlMetadata(html, 'https://design.ch/essays/grid-systems');
  assert.equal(result.domain, 'design.ch');
  assert.equal(result.title, 'Grid Systems in Graphic Design & UI');
  assert.equal(
    result.description,
    'A comprehensive treatise on Swiss typographic grids and spatial precision.'
  );
  assert.equal(result.image_url, 'https://design.ch/assets/og-grid.png');
  assert.equal(result.favicon, 'https://design.ch/favicons/swiss.svg');
  assert.equal(result.scrape_status, 'ok');
});

test('extractMetaContent and YouTube author parsing preserve apostrophes, mixed quotes, and unquoted attributes', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="What's New in Next.js 15" />
        <meta content='Say "Hello" to TypeScript' name='og:description' />
        <meta name=twitter:title content=UnquotedTitle />
        <span itemprop="author"><link itemprop="name" content="O'Reilly Media" /></span>
      </head>
    </html>
  `;
  assert.equal(extractMetaContent(html, ['og:title']), "What's New in Next.js 15");
  assert.equal(extractMetaContent(html, ['og:description']), 'Say "Hello" to TypeScript');
  assert.equal(extractMetaContent(html, ['twitter:title']), 'UnquotedTitle');

  const ytParsed = parseHtmlMetadata(html, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(ytParsed.title, "What's New in Next.js 15");
  assert.equal(ytParsed.channel_name, "O'Reilly Media");
});

test('extracts YouTube video IDs strictly and rejects playlist/invalid IDs', () => {
  assert.equal(
    extractYouTubeVideoId(new URL('https://www.youtube.com/watch?v=dQw4w9WgXcQ')),
    'dQw4w9WgXcQ'
  );
  assert.equal(
    extractYouTubeVideoId(new URL('https://youtu.be/dQw4w9WgXcQ?si=123')),
    'dQw4w9WgXcQ'
  );
  assert.equal(
    extractYouTubeVideoId(new URL('https://www.youtube.com/shorts/abc123XYZ89')),
    'abc123XYZ89'
  );
  assert.equal(
    extractYouTubeVideoId(new URL('https://www.youtube.com/embed/videoseries?list=PL123')),
    null
  );
  assert.equal(extractYouTubeVideoId(new URL('https://youtu.be/playlist?list=PL123')), null);
  assert.equal(extractYouTubeVideoId(new URL('https://www.youtube.com/watch?v=short')), null);

  const shellHtmlWithPlayerJson = `
    <html>
      <head><title>- YouTube</title></head>
      <body>
        <script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"dQw4w9WgXcQ","title":"Systems Architecture Lecture 01"}};</script>
      </body>
    </html>
  `;
  const parsed = parseHtmlMetadata(
    shellHtmlWithPlayerJson,
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.equal(parsed.title, 'Systems Architecture Lecture 01');
  assert.equal(parsed.image_url, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(parsed.favicon, 'https://www.youtube.com/favicon.ico');
});

test('resolves relative favicon URLs, skips data: icons, decodes HTML entities, and falls back cleanly', () => {
  const baseUrl = new URL('https://systems.io/blog/index.html');
  const htmlWithRelative = `<link href="../static/icon-32.png" rel="shortcut icon">`;
  assert.equal(
    resolveFaviconUrl(htmlWithRelative, baseUrl),
    'https://systems.io/static/icon-32.png'
  );

  const htmlWithDataIconFirst = `
    <head>
      <link rel="icon" href="data:image/svg+xml,<svg/>" />
      <link rel="alternate icon" href="/assets/icon.png?v=2&amp;size=32" />
    </head>
  `;
  assert.equal(
    resolveFaviconUrl(htmlWithDataIconFirst, baseUrl),
    'https://systems.io/assets/icon.png?v=2&size=32'
  );

  const htmlWithoutFavicon = `<html><head><title>No Icon</title></head></html>`;
  assert.equal(
    resolveFaviconUrl(htmlWithoutFavicon, baseUrl),
    'https://systems.io/favicon.ico'
  );
});

test('degrades gracefully on zero meta tags, keeps og:title-only pages ok, and clamps long titles', () => {
  const malformedHtml = `<html><head></head><body><div>403 Paywall / Subscription Required`;
  const result = parseHtmlMetadata(
    malformedHtml,
    'https://archive.example.org/papers/zero-copy-simd-kernels.html'
  );

  assert.equal(result.domain, 'archive.example.org');
  assert.equal(result.title, 'Zero Copy Simd Kernels — archive.example.org');
  assert.equal(result.image_url, null);
  assert.equal(result.favicon, 'https://archive.example.org/favicon.ico');
  assert.equal(result.scrape_status, 'degraded');

  const ogTitleOnly = `<html><head><meta property="og:title" content="Only OG Title Here" /></head></html>`;
  const ogOnlyResult = parseHtmlMetadata(ogTitleOnly, 'https://example.com/article');
  assert.equal(ogOnlyResult.title, 'Only OG Title Here');
  assert.equal(ogOnlyResult.scrape_status, 'ok');

  const hugeTitleHtml = `<html><head><title>${'A'.repeat(450)}</title></head></html>`;
  const clamped = parseHtmlMetadata(hugeTitleHtml, 'https://example.com/huge');
  assert.equal(clamped.title.length, 300);
});

test('humanizeFallbackTitle safely decodes percent-encoded Unicode paths', () => {
  assert.equal(
    humanizeFallbackTitle(new URL('https://vi.wikipedia.org/wiki/H%C3%A0_N%E1%BB%99i')),
    'Hà Nội — vi.wikipedia.org'
  );
  // Malformed percent-encoding must not throw.
  assert.equal(
    humanizeFallbackTitle(new URL('https://example.com/bad-%ZZ-slug')),
    'Bad %ZZ Slug — example.com'
  );
});

test('extractYouTubeSearchDurationSeconds preserves exact lengthText without off-by-1 subtraction', () => {
  const payload = JSON.stringify({
    videoRenderer: {
      videoId: 'dQw4w9WgXcQ',
      lengthText: { simpleText: '10:00' },
    },
  });
  assert.equal(extractYouTubeSearchDurationSeconds(payload, 'dQw4w9WgXcQ'), 600);
});

test('validates and normalizes URLs including public IPv6 literals and rejects invalid hosts', () => {
  const normalized = validateAndNormalizeUrl('martinfowler.com/articles/patterns.html');
  assert.equal(normalized.toString(), 'https://martinfowler.com/articles/patterns.html');

  const ipv6 = validateAndNormalizeUrl('https://[2606:4700::1111]/docs');
  assert.equal(ipv6.toString(), 'https://[2606:4700::1111]/docs');

  assert.throws(() => validateAndNormalizeUrl('http://localhost:3000/'), /valid domain name/);
  assert.throws(() => validateAndNormalizeUrl(''), /URL cannot be empty/);
  assert.throws(() => validateAndNormalizeUrl('ftp://files.local/test'), /Only HTTP and HTTPS/);
});

test('resolveAbsoluteUrl only returns http(s) URLs', () => {
  const base = new URL('https://news.example.com/articles/post');
  for (const candidate of [
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'data:image/png;base64,AAAA',
    'blob:https://news.example.com/1234',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
  ]) {
    assert.equal(resolveAbsoluteUrl(candidate, base), null, candidate);
  }
  assert.equal(
    resolveAbsoluteUrl('/img/cover.png', base),
    'https://news.example.com/img/cover.png'
  );
  assert.equal(
    resolveAbsoluteUrl('//cdn.example.net/a.jpg', base),
    'https://cdn.example.net/a.jpg'
  );
  assert.equal(resolveAbsoluteUrl('http://img.example.org/x.gif', base), 'http://img.example.org/x.gif');
});

test('a javascript: og:image is dropped from parsed metadata', () => {
  const html = `<html><head><title>Post</title><meta property="og:image" content="javascript:alert(1)" /></head></html>`;
  const result = parseHtmlMetadata(html, 'https://news.example.com/post');
  assert.equal(result.image_url, null);
});

test('scrapeUrlMetadata resolves assets against the post-redirect final URL and handles shortlinks to YouTube', async () => {
  const httpToHttpsCalls: TransportRequest[] = [];
  const redirectResult = await scrapeUrlMetadata('http://example.com/start', {
    timeoutMs: 2000,
    fetchDeps: {
      lookup: publicLookup,
      transport: async (req) => {
        httpToHttpsCalls.push(req);
        if (req.url.protocol === 'http:') {
          return makeResponse(301, { location: 'https://example.com/articles/post' });
        }
        return makeResponse(
          200,
          { 'content-type': 'text/html; charset=utf-8' },
          `<html><head><meta property="og:title" content="What's New" /><meta property="og:image" content="/og.png" /><link rel="icon" href="/icon.png" /></head></html>`
        );
      },
    },
  });

  assert.equal(redirectResult.url, 'https://example.com/articles/post');
  assert.equal(redirectResult.title, "What's New");
  assert.equal(redirectResult.image_url, 'https://example.com/og.png');
  assert.equal(redirectResult.favicon, 'https://example.com/icon.png');
  assert.equal(httpToHttpsCalls.length, 2);

  // Shortlink redirecting to a YouTube watch page re-triggers YouTube metadata resolution.
  const shortlinkCalls: string[] = [];
  const shortlinkResult = await scrapeUrlMetadata('https://bit.ly/yt-demo', {
    timeoutMs: 2000,
    fetchDeps: {
      lookup: publicLookup,
      transport: async (req) => {
        shortlinkCalls.push(req.url.toString());
        if (req.url.hostname === 'bit.ly') {
          return makeResponse(302, { location: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
        }
        if (req.url.pathname === '/watch') {
          return makeResponse(200, { 'content-type': 'text/html' }, '<html><head><title>- YouTube</title></head></html>');
        }
        if (req.url.pathname === '/oembed') {
          return makeResponse(
            200,
            { 'content-type': 'application/json' },
            JSON.stringify({ title: "O'Reilly Keynote", author_name: "O'Reilly" })
          );
        }
        if (req.url.pathname === '/youtubei/v1/player') {
          return makeResponse(
            200,
            { 'content-type': 'application/json' },
            JSON.stringify({ videoDetails: { lengthSeconds: '600', author: "O'Reilly" } })
          );
        }
        return makeResponse(404, {});
      },
    },
  });

  assert.equal(shortlinkResult.title, "O'Reilly Keynote");
  assert.equal(shortlinkResult.channel_name, "O'Reilly");
  assert.equal(shortlinkResult.video_duration, '10:00');
  assert.equal(shortlinkResult.favicon, 'https://www.youtube.com/favicon.ico');
  assert.ok(shortlinkCalls.some((u) => u.includes('/oembed')));
});

test('scrapeUrlMetadata caps YouTube fan-out sequentially and forwards targetLang to translation', async () => {
  const requests: string[] = [];
  const translatedCalls: Array<{ title: string; targetLang: string }> = [];

  const result = await scrapeUrlMetadata('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
    timeoutMs: 2500,
    targetLang: 'vi',
    translateTitle: async (title, targetLang) => {
      translatedCalls.push({ title, targetLang });
      return `VI:${title}`;
    },
    fetchDeps: {
      lookup: publicLookup,
      transport: async (req) => {
        requests.push(`${req.method} ${req.url.pathname}`);
        if (req.url.pathname === '/oembed') {
          return makeResponse(
            200,
            { 'content-type': 'application/json' },
            JSON.stringify({ title: '日本語プログラミング入門', author_name: 'Tech JP' })
          );
        }
        if (req.url.pathname === '/youtubei/v1/player') {
          return makeResponse(
            200,
            { 'content-type': 'application/json' },
            JSON.stringify({ videoDetails: { lengthSeconds: '305' } })
          );
        }
        return makeResponse(500, {});
      },
    },
  });

  // Only oEmbed + 1 Innertube call (no parallel 9-request burst).
  assert.deepEqual(requests, ['GET /oembed', 'POST /youtubei/v1/player']);
  assert.equal(result.title, 'VI:日本語プログラミング入門');
  assert.equal(result.video_duration, '5:05');
  assert.equal(result.channel_name, 'Tech JP');
  assert.deepEqual(translatedCalls, [{ title: '日本語プログラミング入門', targetLang: 'vi' }]);
});

test('scraping an internal address degrades with generic diagnostics and no fetch details', async () => {
  // IP literals resolve locally, so this never touches the network: safeFetch blocks it before connecting.
  for (const target of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:3000/api', 'http://10.0.0.1/admin']) {
    const result = await scrapeUrlMetadata(target);
    assert.equal(result.scrape_status, 'degraded');
    assert.equal(result.diagnostics, 'Live metadata unavailable; saved with fallback metadata.');
    assert.equal(result.description, `Saved reference from ${result.domain}.`);
    for (const text of [result.description, result.diagnostics]) {
      assert.doesNotMatch(text, /HTTP \d|blocked|ECONN|timeout|abort/i);
    }
  }
});
