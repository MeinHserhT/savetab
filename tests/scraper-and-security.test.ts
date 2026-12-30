import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import {
  estimateReadingMinutes,
  parseHtmlMetadata,
  resetScrapeCache,
  resolveAbsoluteUrl,
  scrapeUrlMetadata,
} from '../lib/scraper';
import {
  createDeflateDecompressor,
  isBlockedAddress,
  safeFetch,
  SafeFetchError,
  type SafeFetchDeps,
  type TransportRequest,
  type TransportResponse,
} from '../lib/safe-fetch';
import { clientIpFromHeaders, createTokenBucket } from '../lib/rate-limit';
import { isAllowedApiOrigin, readJsonBody } from '../lib/api-route';
import {
  queueBatchCJKTranslation,
  resetBatchCJKTranslationClientState,
  sanitizeTranslatedTitle,
} from '../lib/cjk-translate';
import { createCJKTranslator } from '../lib/cjk-translate-server';
import {
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
} from '../lib/types';

function makeBodyStream(payload: string | Uint8Array): AsyncIterable<Uint8Array> {
  const bytes = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
  return {
    async *[Symbol.asyncIterator]() {
      yield bytes;
    },
  };
}

function makeTransportResponse(
  status: number,
  headers: Record<string, string>,
  body: string | Uint8Array = ''
): TransportResponse {
  const lowerHeaders = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    status,
    headers: {
      get(name: string) {
        return lowerHeaders.get(name.toLowerCase()) ?? null;
      },
    },
    body: makeBodyStream(body),
    cancel() {},
  };
}

async function readStreamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe('parseHtmlMetadata', () => {
  it('extracts meta tags in single pass with standard and reversed attribute order', () => {
    const bodyWords = Array.from({ length: 240 }, (_, i) => `word${i}`).join(' ');
    const html = `
      <!doctype html>
      <html>
        <head>
          <meta content="Rust &amp; WebAssembly &#39;Guide&#39;" property="og:title" />
          <meta content='Notes &amp;lt;v2&amp;gt; &amp; benchmarks' name='description'>
          <meta property="og:image" content="/assets/hero.png" />
          <link href="/static/brand.svg" rel="shortcut icon" />
          <title>Fallback Title</title>
        </head>
        <body><article>${bodyWords}</article></body>
      </html>
    `;

    const meta = parseHtmlMetadata(html, 'https://www.example.com/posts/rust-wasm');
    assert.equal(meta.scrape_status, 'ok');
    assert.equal(meta.domain, 'example.com');
    assert.equal(meta.title, "Rust & WebAssembly 'Guide'");
    assert.equal(meta.description, 'Notes &lt;v2&gt; & benchmarks');
    assert.equal(meta.image_url, 'https://www.example.com/assets/hero.png');
    assert.equal(meta.favicon, 'https://www.example.com/static/brand.svg');
    assert.equal(meta.channel_name, null);
    assert.equal(meta.video_duration, null);
    assert.equal(meta.reading_minutes, 1);
  });

  it('extracts YouTube channel, duration, thumbnail fallback, and strips - YouTube suffix', () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Building a Compiler - YouTube" />
          <script>
            var ytInitialPlayerResponse = {"videoDetails":{"title":"Building a Compiler","lengthSeconds":"754","author":"Systems Craft"}};
          </script>
        </head>
        <body></body>
      </html>
    `;

    const meta = parseHtmlMetadata(html, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(meta.scrape_status, 'ok');
    assert.equal(meta.title, 'Building a Compiler');
    assert.equal(meta.channel_name, 'Systems Craft');
    assert.equal(meta.video_duration, '12:34');
    assert.equal(meta.reading_minutes, 13);
    assert.equal(meta.image_url, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    assert.equal(meta.favicon, 'https://www.youtube.com/favicon.ico');
    assert.match(meta.description, /^YouTube video by Systems Craft /);
  });

  it('falls back to humanized URL title with degraded status on missing or placeholder title', () => {
    const blockedHtml = '<html><head><title>Just a moment...</title></head><body></body></html>';
    const meta = parseHtmlMetadata(blockedHtml, 'https://docs.example.com/guides/deep-dive-guide.html');

    assert.equal(meta.scrape_status, 'degraded');
    assert.equal(meta.title, 'Deep Dive Guide (docs.example.com)');
    assert.equal(meta.favicon, 'https://docs.example.com/favicon.ico');
  });

  it('enforces https-only and MAX_LINK_URL_LENGTH clamping on image_url and favicon', () => {
    const baseHttps = new URL('https://example.com/article');
    const baseHttp = new URL('http://insecure.example.com/article');
    const oversizedUrl = `https://cdn.example.com/img.png?sig=${'a'.repeat(MAX_LINK_URL_LENGTH)}`;

    assert.equal(resolveAbsoluteUrl('http://cdn.example.com/pic.png', baseHttps), null);
    assert.equal(resolveAbsoluteUrl('/relative.png', baseHttp), null);
    assert.equal(resolveAbsoluteUrl(oversizedUrl, baseHttps), null);
    assert.equal(
      resolveAbsoluteUrl('/relative.png', baseHttps),
      'https://example.com/relative.png'
    );

    const htmlWithUnsafeUrls = `
      <html>
        <head>
          <title>Clean Article Title</title>
          <meta property="og:image" content="${oversizedUrl}" />
          <link rel="icon" href="http://cdn.example.com/favicon.ico" />
        </head>
        <body></body>
      </html>
    `;
    const httpsMeta = parseHtmlMetadata(htmlWithUnsafeUrls, 'https://example.com/post');
    assert.equal(httpsMeta.image_url, null);
    assert.equal(httpsMeta.favicon, 'https://example.com/favicon.ico');

    const httpMeta = parseHtmlMetadata(
      '<html><head><title>HTTP Page</title><meta property="og:image" content="/cover.jpg" /></head></html>',
      'http://insecure.example.com/post'
    );
    assert.equal(httpMeta.image_url, null);
    assert.equal(httpMeta.favicon, '');
  });

  it('clamps Vietnamese and CJK title, description, and channel_name by UTF-8 byte limits', () => {
    const longCjkTitle = '日本語タイトル'.repeat(40); // 280 chars = 840 UTF-8 bytes
    const longViDesc = 'Hướng dẫn tối ưu hóa hiệu năng ứng dụng web hiện đại. '.repeat(80);
    const longCjkChannel = '開発者チャンネル'.repeat(20); // 160 chars = 480 UTF-8 bytes

    const html = `
      <html>
        <head>
          <meta property="og:title" content="${longCjkTitle}" />
          <meta name="description" content="${longViDesc}" />
        </head>
        <body></body>
      </html>
    `;
    const meta = parseHtmlMetadata(html, 'https://example.com/utf8-test');
    assert.ok(Buffer.byteLength(meta.title, 'utf8') <= MAX_LINK_TITLE_LENGTH);
    assert.ok(Buffer.byteLength(meta.description, 'utf8') <= MAX_LINK_DESCRIPTION_LENGTH);
    assert.ok(meta.title.length > 0);
    assert.ok(meta.description.length > 0);

    const ytHtml = `
      <html>
        <head>
          <meta property="og:title" content="${longCjkTitle} - YouTube" />
          <script>
            var ytInitialPlayerResponse = {"videoDetails":{"title":"${longCjkTitle}","lengthSeconds":"120","author":"${longCjkChannel}"}};
          </script>
        </head>
      </html>
    `;
    const ytMeta = parseHtmlMetadata(ytHtml, 'https://www.youtube.com/watch?v=abcdefghijk');
    assert.ok(Buffer.byteLength(ytMeta.title, 'utf8') <= MAX_LINK_TITLE_LENGTH);
    assert.ok(ytMeta.channel_name !== null);
    assert.ok(
      Buffer.byteLength(ytMeta.channel_name!, 'utf8') <= MAX_CHANNEL_NAME_LENGTH
    );

    const clampedTranslated = sanitizeTranslatedTitle(longViDesc, longCjkTitle);
    assert.ok(Buffer.byteLength(clampedTranslated, 'utf8') <= MAX_LINK_TITLE_LENGTH);
  });

  it('handles 60KB+ adversarial unclosed HTML, title, meta, link, span, and videoDetails payloads in linear time', () => {
    const payloads: Array<{ name: string; url: string; html: string }> = [
      {
        name: 'unclosed <title',
        url: 'https://example.com/redos-title-open',
        html: '<title '.repeat(10000),
      },
      {
        name: 'unclosed <title>',
        url: 'https://example.com/redos-title-body',
        html: '<title>'.repeat(10000) + '</title>',
      },
      {
        name: 'unclosed <meta and <link',
        url: 'https://example.com/redos-meta-link',
        html: '<meta '.repeat(6000) + '<link '.repeat(6000),
      },
      {
        name: 'repeated videoDetails on non-YouTube',
        url: 'https://example.com/redos-vd',
        html: '"videoDetails":{'.repeat(4500),
      },
      {
        name: 'repeated videoDetails and <span on YouTube',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        html: '"videoDetails":{'.repeat(2500) + '<span '.repeat(6000),
      },
      {
        name: 'repeated unclosed angle brackets',
        url: 'https://example.com/redos-angles',
        html: '<'.repeat(65000),
      },
    ];

    for (const { name, url, html } of payloads) {
      assert.ok(html.length >= 60_000, `${name} payload must be >= 60KB`);
      const started = performance.now();
      const meta = parseHtmlMetadata(html, url);
      const elapsedMs = performance.now() - started;
      assert.ok(
        elapsedMs < 100,
        `${name} took ${elapsedMs.toFixed(1)}ms (expected < 100ms)`
      );
      assert.ok(meta.domain.length > 0);
    }

    // Valid case-insensitive <TITLE ...> extraction remains intact.
    const valid = parseHtmlMetadata(
      '<html><head><title-widget>Ignored</title-widget><TITLE data-x="1">Linear &amp; Safe</TITLE></head></html>',
      'https://example.com/valid-title'
    );
    assert.equal(valid.scrape_status, 'ok');
    assert.equal(valid.title, 'Linear & Safe');
  });
});

describe('estimateReadingMinutes', () => {
  it('strips unclosed truncated <script> and <style> blocks at the tail of truncated HTML', () => {
    const hugeScriptWords = Array.from({ length: 1200 }, (_, i) => `var_${i}`).join(' ');
    const hugeStyleWords = Array.from({ length: 1200 }, (_, i) => `.cls_${i} { color: red; }`).join(' ');
    const truncatedScriptHtml = `<html><body><p>Short intro paragraph only.</p><script type="module">${hugeScriptWords}`;
    const truncatedStyleHtml = `<html><body><p>Short intro paragraph only.</p><style>${hugeStyleWords}`;

    assert.equal(estimateReadingMinutes(truncatedScriptHtml), 0);
    assert.equal(estimateReadingMinutes(truncatedStyleHtml), 0);

    const started = performance.now();
    assert.equal(estimateReadingMinutes('<'.repeat(65000)), 0);
    assert.ok(performance.now() - started < 100);
  });
});

describe('isBlockedAddress (SSRF guard)', () => {
  it('blocks private, loopback, link-local, metadata, CGNAT, and malformed IPv4/non-IPs', () => {
    const blockedIpv4 = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.1',
      '224.0.0.1',
      '240.0.0.1',
      'not-an-ip',
      '',
    ];
    for (const ip of blockedIpv4) {
      assert.equal(isBlockedAddress(ip), true, `expected ${ip} to be blocked`);
    }
  });

  it('blocks IPv6 loopback, ULA, link-local, IPv4-mapped, NAT64, Teredo, and 6to4', () => {
    const blockedIpv6 = [
      '::',
      '::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'fe80::1%eth0',
      '::ffff:127.0.0.1',
      '64:ff9b::1.1.1.1',
      '2001:0000:4136:e378::1', // Teredo
      '2002:7f00:0001::1', // 6to4
      '2001:db8::1', // documentation
    ];
    for (const ip of blockedIpv6) {
      assert.equal(isBlockedAddress(ip), true, `expected ${ip} to be blocked`);
    }
  });

  it('allows public IPv4 and global unicast IPv6 addresses', () => {
    const allowed = [
      '1.1.1.1',
      '8.8.8.8',
      '93.184.216.34',
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
    ];
    for (const ip of allowed) {
      assert.equal(isBlockedAddress(ip), false, `expected ${ip} to be allowed`);
    }
  });
});

describe('createDeflateDecompressor', () => {
  it('decompresses zlib-wrapped and raw deflate streams when first chunk exceeds 64KB', async () => {
    // High-entropy incompressible payload ensures compressed output exceeds 64KB in a single chunk.
    const rawPayload = Buffer.alloc(96 * 1024);
    for (let i = 0; i < rawPayload.length; i += 1) {
      rawPayload[i] = (i * 131 + (i >> 3) * 17 + (i % 97)) & 0xff;
    }

    const zlibCompressed = zlib.deflateSync(rawPayload, { level: 0 });
    assert.ok(zlibCompressed.length > 64 * 1024);
    const zlibOut = await readStreamToBuffer(
      createDeflateDecompressor(Readable.from([zlibCompressed]))
    );
    assert.deepEqual(zlibOut, rawPayload);

    const rawCompressed = zlib.deflateRawSync(rawPayload, { level: 0 });
    assert.ok(rawCompressed.length > 64 * 1024);
    const rawOut = await readStreamToBuffer(
      createDeflateDecompressor(Readable.from([rawCompressed]))
    );
    assert.deepEqual(rawOut, rawPayload);

    // 1-byte leading chunk followed by >64KB chunk must neither drop bytes nor fabricate zero bytes.
    const splitOut = await readStreamToBuffer(
      createDeflateDecompressor(
        Readable.from([zlibCompressed.subarray(0, 1), zlibCompressed.subarray(1)])
      )
    );
    assert.deepEqual(splitOut, rawPayload);
  });
});

describe('safeFetch', () => {
  it('pins transport to validated DNS address and strips sensitive headers across origins', async () => {
    const seenRequests: TransportRequest[] = [];
    const deps: SafeFetchDeps = {
      lookup: async (hostname) => {
        if (hostname === 'a.example.com') return [{ address: '93.184.216.34', family: 4 }];
        if (hostname === 'b.example.com') return [{ address: '1.1.1.1', family: 4 }];
        return [];
      },
      transport: async (req) => {
        seenRequests.push(req);
        if (req.url.hostname === 'a.example.com') {
          return makeTransportResponse(302, { location: 'https://b.example.com/final' });
        }
        return makeTransportResponse(
          200,
          { 'content-type': 'text/html; charset=utf-8' },
          '<title>Final</title>'
        );
      },
    };

    const res = await safeFetch(
      'https://a.example.com/start',
      {
        timeoutMs: 2000,
        headers: {
          Authorization: 'Bearer secret',
          Cookie: 'sid=abc',
          Accept: 'text/html',
        },
        allowedContentTypes: ['text/html'],
      },
      deps
    );

    assert.equal(res.ok, true);
    assert.equal(res.url.toString(), 'https://b.example.com/final');
    assert.equal(seenRequests.length, 2);
    assert.equal(seenRequests[0].address, '93.184.216.34');
    assert.equal(seenRequests[0].family, 4);
    assert.equal(seenRequests[1].address, '1.1.1.1');
    assert.equal(seenRequests[1].headers.Authorization, undefined);
    assert.equal(seenRequests[1].headers.Cookie, undefined);
    assert.equal(seenRequests[1].headers.Accept, 'text/html');
  });

  it('re-checks SSRF on redirect hops and rejects redirects into private networks', async () => {
    let transportCalls = 0;
    const deps: SafeFetchDeps = {
      lookup: async (hostname) => {
        if (hostname === 'public.example.com') return [{ address: '93.184.216.34', family: 4 }];
        if (hostname === 'internal.example.com') return [{ address: '127.0.0.1', family: 4 }];
        return [];
      },
      transport: async () => {
        transportCalls += 1;
        return makeTransportResponse(302, { location: 'http://internal.example.com/admin' });
      },
    };

    await assert.rejects(
      () =>
        safeFetch(
          'https://public.example.com/hop',
          { timeoutMs: 2000, allowedContentTypes: ['text/html'] },
          deps
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'blocked_address'
    );
    assert.equal(transportCalls, 1);
  });

  it('rejects non-80/443 outbound ports by default and allows explicit allowedPorts override', async () => {
    let lookupCalls = 0;
    const deps: SafeFetchDeps = {
      lookup: async () => {
        lookupCalls += 1;
        return [{ address: '93.184.216.34', family: 4 }];
      },
      transport: async (req) => {
        if (req.url.pathname === '/redirect-bad-port') {
          return makeTransportResponse(302, { location: 'http://example.com:6379/' });
        }
        return makeTransportResponse(200, { 'content-type': 'text/html' }, 'ok');
      },
    };

    await assert.rejects(
      () =>
        safeFetch(
          'https://example.com:8443/metrics',
          { timeoutMs: 2000, allowedContentTypes: ['text/html'] },
          deps
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'invalid_url'
    );
    assert.equal(lookupCalls, 0);

    await assert.rejects(
      () =>
        safeFetch(
          'https://example.com/redirect-bad-port',
          { timeoutMs: 2000, allowedContentTypes: ['text/html'] },
          deps
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'invalid_url'
    );

    const allowedResult = await safeFetch(
      'https://example.com:8443/custom',
      {
        timeoutMs: 2000,
        allowedContentTypes: ['text/html'],
        allowedPorts: [8443],
      },
      deps
    );
    assert.equal(allowedResult.ok, true);
    assert.equal(allowedResult.body, 'ok');
  });

  it('supports method HEAD with SSRF-checked redirects, wildcard content types, and zero body reads', async () => {
    const seenMethods: string[] = [];
    let bodyReadAttempted = false;
    let bodyCancelled = false;

    const deps: SafeFetchDeps = {
      lookup: async (hostname) => {
        if (hostname === 'head.example.com') return [{ address: '93.184.216.34', family: 4 }];
        if (hostname === 'target.example.com') return [{ address: '1.1.1.1', family: 4 }];
        if (hostname === 'private.example.com') return [{ address: '10.0.0.5', family: 4 }];
        return [];
      },
      transport: async (req) => {
        seenMethods.push(req.method);
        if (req.url.pathname === '/redirect-ok') {
          return makeTransportResponse(301, { location: 'https://target.example.com/resource.pdf' });
        }
        if (req.url.pathname === '/redirect-ssrf') {
          return makeTransportResponse(302, { location: 'http://private.example.com/internal' });
        }
        return {
          status: 200,
          headers: {
            get(name: string) {
              return name.toLowerCase() === 'content-type' ? 'application/pdf' : null;
            },
          },
          body: {
            async *[Symbol.asyncIterator]() {
              bodyReadAttempted = true;
              yield Buffer.from('should-not-be-read', 'utf8');
            },
          },
          cancel() {
            bodyCancelled = true;
          },
        };
      },
    };

    const res = await safeFetch(
      'https://head.example.com/redirect-ok',
      {
        method: 'HEAD',
        timeoutMs: 2000,
        allowedContentTypes: ['*'],
      },
      deps
    );

    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.equal(res.url.toString(), 'https://target.example.com/resource.pdf');
    assert.equal(res.body, '');
    assert.equal(res.truncated, false);
    assert.deepEqual(seenMethods, ['HEAD', 'HEAD']);
    assert.equal(bodyReadAttempted, false);
    assert.equal(bodyCancelled, true);

    await assert.rejects(
      () =>
        safeFetch(
          'https://head.example.com/redirect-ssrf',
          {
            method: 'HEAD',
            timeoutMs: 2000,
            allowedContentTypes: ['*'],
          },
          deps
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'blocked_address'
    );
  });
});

describe('readJsonBody & isAllowedApiOrigin', () => {
  it('enforces 415, 413 (header and streamed), and 400 checks in readJsonBody', async () => {
    const wrongType = await readJsonBody(
      new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{}',
      })
    );
    assert.equal(wrongType.error?.status, 415);
    assert.equal(wrongType.error?.headers.get('cache-control'), 'no-store');

    const declaredTooLarge = await readJsonBody(
      new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': '2048',
        },
        body: '{}',
      }),
      64
    );
    assert.equal(declaredTooLarge.error?.status, 413);

    const streamedTooLarge = await readJsonBody(
      new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: 'x'.repeat(200) }),
      }),
      64
    );
    assert.equal(streamedTooLarge.error?.status, 413);

    const badJson = await readJsonBody(
      new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid',
      })
    );
    assert.equal(badJson.error?.status, 400);

    const arrayJson = await readJsonBody(
      new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '["not","an","object"]',
      })
    );
    assert.equal(arrayJson.error?.status, 400);

    const valid = await readJsonBody(
      new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ url: 'https://example.com' }),
      })
    );
    assert.equal(valid.error, undefined);
    assert.equal(valid.body?.url, 'https://example.com');
  });

  it('allows same-origin / SITE_URL / non-prod localhost and rejects cross-site or headless callers', () => {
    const env = process.env as Record<string, string | undefined>;
    const prevNodeEnv = env.NODE_ENV;
    try {
      env.NODE_ENV = 'production';

      // Same-origin browser request
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              origin: 'https://savetab.vercel.app',
              'sec-fetch-site': 'same-origin',
            },
          })
        ),
        true
      );

      // Same-origin PWA/fetch with Sec-Fetch-Site: same-origin and no Origin
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              'sec-fetch-site': 'same-origin',
            },
          })
        ),
        true
      );

      // Cross-site browser request
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              origin: 'https://evil.example',
              'sec-fetch-site': 'cross-site',
            },
          })
        ),
        false
      );

      // Cross-site Sec-Fetch-Site even if Origin matches
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              origin: 'https://savetab.vercel.app',
              'sec-fetch-site': 'cross-site',
            },
          })
        ),
        false
      );

      // Origin: null
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              origin: 'null',
            },
          })
        ),
        false
      );

      // Headless / curl with neither Origin nor Sec-Fetch-Site
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: { host: 'savetab.vercel.app' },
          })
        ),
        false
      );

      // Localhost origin rejected in production against non-localhost host
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://savetab.vercel.app/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              origin: 'http://localhost:3000',
            },
          })
        ),
        false
      );

      // Localhost / 127.0.0.1 allowed in non-production
      env.NODE_ENV = 'development';
      assert.equal(
        isAllowedApiOrigin(
          new Request('http://127.0.0.1:3000/api/scrape', {
            method: 'POST',
            headers: {
              host: 'savetab.vercel.app',
              origin: 'http://localhost:3000',
            },
          })
        ),
        true
      );
      assert.equal(
        isAllowedApiOrigin(
          new Request('http://localhost:3000/api/scrape', {
            method: 'POST',
            headers: {
              host: 'localhost:3000',
              origin: 'http://127.0.0.1:3000',
            },
          })
        ),
        true
      );
    } finally {
      if (prevNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = prevNodeEnv;
    }
  });

  it('honors x-forwarded-host and x-forwarded-proto only under trusted proxy env flags without weakening cross-site checks', () => {
    const env = process.env as Record<string, string | undefined>;
    const savedEnv = {
      NODE_ENV: env.NODE_ENV,
      VERCEL: env.VERCEL,
      FLY_APP_NAME: env.FLY_APP_NAME,
      CF_PAGES: env.CF_PAGES,
      K_SERVICE: env.K_SERVICE,
      RENDER: env.RENDER,
      TRUST_CF_CONNECTING_IP: env.TRUST_CF_CONNECTING_IP,
      TRUST_X_REAL_IP: env.TRUST_X_REAL_IP,
      TRUST_PROXY: env.TRUST_PROXY,
      TRUST_FORWARDED_HOST: env.TRUST_FORWARDED_HOST,
    };

    try {
      env.NODE_ENV = 'production';
      delete env.VERCEL;
      delete env.FLY_APP_NAME;
      delete env.CF_PAGES;
      delete env.K_SERVICE;
      delete env.RENDER;
      delete env.TRUST_CF_CONNECTING_IP;
      delete env.TRUST_X_REAL_IP;
      delete env.TRUST_PROXY;
      delete env.TRUST_FORWARDED_HOST;

      const proxiedReq = new Request('http://127.0.0.1:3000/api/scrape', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3000',
          'x-forwarded-host': 'tabs.selfhosted.example',
          'x-forwarded-proto': 'https',
          origin: 'https://tabs.selfhosted.example',
          'sec-fetch-site': 'same-origin',
        },
      });

      // Untrusted deployment: spoofable x-forwarded-host and x-forwarded-proto are ignored
      assert.equal(isAllowedApiOrigin(proxiedReq), false);
      assert.equal(
        isAllowedApiOrigin(
          new Request('https://tabs.selfhosted.example/api/scrape', {
            method: 'POST',
            headers: {
              host: 'tabs.selfhosted.example',
              'x-forwarded-proto': 'http',
              origin: 'http://tabs.selfhosted.example',
              'sec-fetch-site': 'same-origin',
            },
          })
        ),
        false
      );

      // Cloud Run (K_SERVICE) is auto-detected as a trusted proxy
      env.K_SERVICE = 'savetab';
      assert.equal(isAllowedApiOrigin(proxiedReq), true);
      delete env.K_SERVICE;

      // Trusted reverse proxy: matching Origin + X-Forwarded-Host is allowed
      env.TRUST_PROXY = '1';
      assert.equal(isAllowedApiOrigin(proxiedReq), true);

      // Cross-site Origin or Sec-Fetch-Site is STILL rejected behind trusted proxy
      assert.equal(
        isAllowedApiOrigin(
          new Request('http://127.0.0.1:3000/api/scrape', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:3000',
              'x-forwarded-host': 'tabs.selfhosted.example',
              'x-forwarded-proto': 'https',
              origin: 'https://evil.example',
              'sec-fetch-site': 'same-origin',
            },
          })
        ),
        false
      );
      assert.equal(
        isAllowedApiOrigin(
          new Request('http://127.0.0.1:3000/api/scrape', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:3000',
              'x-forwarded-host': 'tabs.selfhosted.example',
              'x-forwarded-proto': 'https',
              origin: 'https://tabs.selfhosted.example',
              'sec-fetch-site': 'cross-site',
            },
          })
        ),
        false
      );
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete env[key];
        else env[key] = val;
      }
    }
  });
});

describe('scrapeUrlMetadata caching, coalescing, and translation budget', () => {
  it('coalesces concurrent scrapes, serves positive/negative caches, and respects bypassCache', async () => {
    resetScrapeCache();
    let nowMs = 1_000_000;
    let transportCalls = 0;

    let releaseFirstFetch: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseFirstFetch = resolve;
    });

    const deps: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (req) => {
        transportCalls += 1;
        if (req.url.pathname === '/slow-ok') {
          if (transportCalls === 1) await gate;
          return makeTransportResponse(
            200,
            { 'content-type': 'text/html' },
            '<html><head><title>Cached Page</title></head><body></body></html>'
          );
        }
        return makeTransportResponse(503, { 'content-type': 'text/html' }, '');
      },
    };

    try {
      // In-flight coalescing: two concurrent requests for the same URL (ignoring #hash) share 1 fetch.
      const p1 = scrapeUrlMetadata('https://example.com/slow-ok#part1', {
        fetchDeps: deps,
        now: () => nowMs,
      });
      const p2 = scrapeUrlMetadata('https://example.com/slow-ok#part2', {
        fetchDeps: deps,
        now: () => nowMs,
      });
      releaseFirstFetch!();
      const [m1, m2] = await Promise.all([p1, p2]);
      assert.equal(transportCalls, 1);
      assert.equal(m1.title, 'Cached Page');
      assert.equal(m2.title, 'Cached Page');
      assert.equal(m1.url, 'https://example.com/slow-ok#part1');
      assert.equal(m2.url, 'https://example.com/slow-ok#part2');

      // Positive cache hit within 10 minutes
      nowMs += 5 * 60 * 1000;
      const m3 = await scrapeUrlMetadata('https://example.com/slow-ok', {
        fetchDeps: deps,
        now: () => nowMs,
      });
      assert.equal(m3.title, 'Cached Page');
      assert.equal(transportCalls, 1);

      // bypassCache forces a fresh fetch
      await scrapeUrlMetadata('https://example.com/slow-ok', {
        fetchDeps: deps,
        bypassCache: true,
        now: () => nowMs,
      });
      assert.equal(transportCalls, 2);

      // Negative cache on degraded scrape lasts 60s
      const fail1 = await scrapeUrlMetadata('https://example.com/fail', {
        fetchDeps: deps,
        now: () => nowMs,
      });
      assert.equal(fail1.scrape_status, 'degraded');
      assert.equal(transportCalls, 3);

      nowMs += 30 * 1000;
      await scrapeUrlMetadata('https://example.com/fail', {
        fetchDeps: deps,
        now: () => nowMs,
      });
      assert.equal(transportCalls, 3);

      nowMs += 35 * 1000; // past 60s negative TTL
      await scrapeUrlMetadata('https://example.com/fail', {
        fetchDeps: deps,
        now: () => nowMs,
      });
      assert.equal(transportCalls, 4);
    } finally {
      resetScrapeCache();
    }
  });

  it('keeps CJK translation inside the scrape deadline budget', async () => {
    resetScrapeCache();
    let observedBudget: number | undefined;
    const deps: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () =>
        makeTransportResponse(
          200,
          { 'content-type': 'text/html; charset=utf-8' },
          '<html><head><title>日本語の記事タイトル</title></head><body></body></html>'
        ),
    };

    try {
      const startedAt = Date.now();
      const meta = await scrapeUrlMetadata('https://example.com/jp-post', {
        timeoutMs: 350,
        targetLang: 'en',
        fetchDeps: deps,
        bypassCache: true,
        translateTitle: async (title, _lang, timeoutMs) => {
          observedBudget = timeoutMs;
          // Hang longer than budget; scrapeUrlMetadata must return within timeoutMs.
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 1500);
            t.unref();
          });
          return `Translated ${title}`;
        },
      });
      const elapsed = Date.now() - startedAt;
      assert.equal(meta.title, '日本語の記事タイトル');
      assert.ok(observedBudget !== undefined && observedBudget <= 350);
      assert.ok(elapsed < 1000, `expected bounded completion, got ${elapsed}ms`);
    } finally {
      resetScrapeCache();
    }
  });

  it('skips CJK translation when translateCjk is false and isolates raw vs translated cache entries', async () => {
    resetScrapeCache();
    let translateCalls = 0;
    let transportCalls = 0;
    const deps: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () => {
        transportCalls += 1;
        return makeTransportResponse(
          200,
          { 'content-type': 'text/html; charset=utf-8' },
          '<html><head><title>日本語の技術記事</title></head><body></body></html>'
        );
      },
    };
    const translateTitle = async () => {
      translateCalls += 1;
      return 'Japanese Tech Article';
    };

    try {
      const rawMeta = await scrapeUrlMetadata('https://example.com/jp-opt-out', {
        targetLang: 'en',
        translateCjk: false,
        fetchDeps: deps,
        translateTitle,
      });
      assert.equal(rawMeta.title, '日本語の技術記事');
      assert.equal(translateCalls, 0);
      assert.equal(transportCalls, 1);

      // Second raw call hits raw cache
      const rawCached = await scrapeUrlMetadata('https://example.com/jp-opt-out', {
        targetLang: 'vi',
        translateCjk: false,
        fetchDeps: deps,
        translateTitle,
      });
      assert.equal(rawCached.title, '日本語の技術記事');
      assert.equal(transportCalls, 1);
      assert.equal(translateCalls, 0);

      // Translated call uses separate cache key and invokes translator
      const translatedMeta = await scrapeUrlMetadata('https://example.com/jp-opt-out', {
        targetLang: 'en',
        translateCjk: true,
        fetchDeps: deps,
        translateTitle,
      });
      assert.equal(translatedMeta.title, 'Japanese Tech Article');
      assert.equal(transportCalls, 2);
      assert.equal(translateCalls, 1);
    } finally {
      resetScrapeCache();
    }
  });
});

describe('queueBatchCJKTranslation & CJK server warnings', () => {
  it('coalesces concurrent client requests into one batch, chunks >20 titles, caches hits, and respects AbortSignal', async () => {
    resetBatchCJKTranslationClientState();
    const originalFetch = globalThis.fetch;
    const sentBatches: Array<{ titles: string[]; targetLang: string }> = [];

    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        titles: string[];
        targetLang: string;
      };
      sentBatches.push(payload);
      return new Response(
        JSON.stringify({
          translatedTitles: payload.titles.map((t, idx) => `EN-${idx}-${t.length}`),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const abortController = new AbortController();
      const jpTitle = '日本語の記事タイトル';
      const koTitle = '한국어 기술 블로그 글';
      const p1 = queueBatchCJKTranslation(jpTitle, { targetLang: 'en' });
      const p2 = queueBatchCJKTranslation(koTitle, { targetLang: 'en' });
      const p3 = queueBatchCJKTranslation(jpTitle, { targetLang: 'en' }); // duplicate
      const pAborted = queueBatchCJKTranslation('中文技术文章标题', {
        targetLang: 'en',
        signal: abortController.signal,
      });
      abortController.abort();

      const [r1, r2, r3, rAborted] = await Promise.all([p1, p2, p3, pAborted]);
      assert.equal(sentBatches.length, 1);
      assert.deepEqual(sentBatches[0].titles, [jpTitle, koTitle]);
      assert.equal(r1, `EN-0-${jpTitle.length}`);
      assert.equal(r2, `EN-1-${koTitle.length}`);
      assert.equal(r3, `EN-0-${jpTitle.length}`);
      assert.equal(rAborted, null);

      // Cached hit makes zero extra network calls
      const cached = await queueBatchCJKTranslation(jpTitle, { targetLang: 'en' });
      assert.equal(cached, `EN-0-${jpTitle.length}`);
      assert.equal(sentBatches.length, 1);

      // 25 distinct titles chunk into 20 + 5 requests
      const many = Array.from({ length: 25 }, (_, i) =>
        queueBatchCJKTranslation(`日本語バッチテスト記事${i}`, { targetLang: 'vi' })
      );
      const manyResults = await Promise.all(many);
      assert.equal(manyResults.every((val) => typeof val === 'string' && val.startsWith('EN-')), true);
      assert.equal(sentBatches.length, 3);
      assert.equal(sentBatches[1].titles.length, 20);
      assert.equal(sentBatches[1].targetLang, 'vi');
      assert.equal(sentBatches[2].titles.length, 5);
      assert.equal(sentBatches[2].targetLang, 'vi');
    } finally {
      globalThis.fetch = originalFetch;
      resetBatchCJKTranslationClientState();
    }
  });

  it('logs a structured warning without leaking raw title when upstream translate fails', async () => {
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const translator = createCJKTranslator({
        fetch: async () => ({
          url: new URL('https://translate.googleapis.com/translate_a/single'),
          status: 429,
          ok: false,
          contentType: 'application/json',
          body: '',
          truncated: false,
        }),
      });

      const title = '秘密の日本語タイトル';
      const result = await translator.translateCJKTitleIfNeeded(title, 'en');
      assert.equal(result, title);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].includes(title), false);
      const parsed = JSON.parse(warnings[0]) as { event: string; status: number };
      assert.equal(parsed.event, 'cjk_translate_upstream_error');
      assert.equal(parsed.status, 429);
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe('clientIpFromHeaders', () => {
  it('ignores untrusted forwarded headers, enforces platform/proxy gates, respects TRUST_PROXY_HOPS, and validates IPs', () => {
    const env = process.env as Record<string, string | undefined>;
    const savedEnv = {
      VERCEL: env.VERCEL,
      FLY_APP_NAME: env.FLY_APP_NAME,
      CF_PAGES: env.CF_PAGES,
      K_SERVICE: env.K_SERVICE,
      RENDER: env.RENDER,
      TRUST_PROXY: env.TRUST_PROXY,
      TRUST_PROXY_HOPS: env.TRUST_PROXY_HOPS,
      TRUST_CF_CONNECTING_IP: env.TRUST_CF_CONNECTING_IP,
      TRUST_X_REAL_IP: env.TRUST_X_REAL_IP,
    };

    const clearProxyEnv = () => {
      for (const key of Object.keys(savedEnv)) {
        delete env[key];
      }
    };

    try {
      clearProxyEnv();

      const headers = new Headers({
        'x-vercel-forwarded-for': '203.0.113.99',
        'cf-connecting-ip': '203.0.113.88',
        'fly-client-ip': '203.0.113.77',
        'x-forwarded-for': '198.51.100.1, 198.51.100.2, 10.0.0.1',
        'x-real-ip': '198.51.100.3',
      });

      // Untrusted generic deployment: reject spoofed x-real-ip, x-forwarded-for, and platform headers.
      assert.equal(clientIpFromHeaders(headers), 'unknown');
      assert.equal(
        clientIpFromHeaders(new Headers({ 'x-real-ip': '198.51.100.3' })),
        'unknown'
      );

      // Explicit TRUST_X_REAL_IP trusts x-real-ip.
      env.TRUST_X_REAL_IP = '1';
      assert.equal(clientIpFromHeaders(headers), '198.51.100.3');
      delete env.TRUST_X_REAL_IP;

      // TRUST_PROXY trusts x-forwarded-for with default 1 hop, multi-hop TRUST_PROXY_HOPS, and parts[0] fallback.
      env.TRUST_PROXY = '1';
      assert.equal(clientIpFromHeaders(headers), '10.0.0.1');

      env.TRUST_PROXY_HOPS = '2';
      assert.equal(clientIpFromHeaders(headers), '198.51.100.2');

      env.TRUST_PROXY_HOPS = '5';
      assert.equal(clientIpFromHeaders(headers), '198.51.100.1');
      delete env.TRUST_PROXY_HOPS;

      // Strips IPv4 :port and bracketed IPv6 :port cleanly and lowercases IPv6.
      assert.equal(
        clientIpFromHeaders(new Headers({ 'x-forwarded-for': '198.51.100.4:54321' })),
        '198.51.100.4'
      );
      assert.equal(
        clientIpFromHeaders(new Headers({ 'x-forwarded-for': '[2001:DB8::1]:443' })),
        '2001:db8::1'
      );

      // Rejects forged/invalid non-IP values so attackers cannot evict the LRU map.
      assert.equal(
        clientIpFromHeaders(new Headers({ 'x-forwarded-for': 'not-an-ip' })),
        'unknown'
      );
      assert.equal(
        clientIpFromHeaders(
          new Headers({ 'x-forwarded-for': '198.51.100.1, forged-junk-key' })
        ),
        'unknown'
      );
      assert.equal(
        clientIpFromHeaders(new Headers({ 'x-forwarded-for': '[198.51.100.1]' })),
        'unknown'
      );
      delete env.TRUST_PROXY;

      // Cloud Run (K_SERVICE) trusts x-forwarded-for.
      env.K_SERVICE = 'savetab';
      assert.equal(clientIpFromHeaders(headers), '10.0.0.1');
      delete env.K_SERVICE;

      // Platform-specific edge headers retain priority when their platform flag is active.
      env.FLY_APP_NAME = 'tabflow';
      assert.equal(clientIpFromHeaders(headers), '203.0.113.77');

      env.TRUST_CF_CONNECTING_IP = '1';
      assert.equal(clientIpFromHeaders(headers), '203.0.113.88');

      env.VERCEL = '1';
      assert.equal(clientIpFromHeaders(headers), '203.0.113.99');

      assert.equal(clientIpFromHeaders(new Headers()), 'unknown');
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete env[key];
        else env[key] = val;
      }
    }
  });
});

describe('createTokenBucket', () => {
  it('enforces burst capacity, refills over time, and evicts least-recently-used keys', () => {
    const take = createTokenBucket({ capacity: 2, refillPerSecond: 1, maxKeys: 2 });

    // Burst up to capacity
    assert.equal(take('ip-a', 1, 1000), true);
    assert.equal(take('ip-a', 1, 1000), true);
    assert.equal(take('ip-a', 1, 1000), false);

    // Refill 1 token after 1000ms
    assert.equal(take('ip-a', 1, 2000), true);
    assert.equal(take('ip-a', 1, 2000), false);

    // LRU eviction: insert ip-b (exhausted), touch ip-a so ip-b becomes LRU, then insert ip-c
    assert.equal(take('ip-b', 2, 2000), true);
    assert.equal(take('ip-b', 1, 2000), false);
    assert.equal(take('ip-a', 1, 2000), false); // refreshes ip-a recency
    assert.equal(take('ip-c', 1, 2000), true); // evicts ip-b, keeps ip-a

    // ip-a was NOT evicted so it is still empty at t=2000
    assert.equal(take('ip-a', 1, 2000), false);
    // ip-b WAS evicted so it starts fresh with full capacity at t=2000
    assert.equal(take('ip-b', 2, 2000), true);
  });

  it('supports weighted consume(key, cost) and clamps invalid/non-positive costs to >= 1', () => {
    const bucket = createTokenBucket({ capacity: 20, refillPerSecond: 2 });

    assert.equal(bucket.consume('ip-batch', 15, 1000), true);
    assert.equal(bucket.consume('ip-batch', 10, 1000), false); // only 5 left
    assert.equal(bucket.consume('ip-batch', 5, 1000), true);
    assert.equal(bucket.consume('ip-batch', 1, 1000), false);

    // Non-positive and NaN costs must clamp to 1 (cannot mint or bypass tokens)
    assert.equal(bucket.consume('ip-batch', 0, 1000), false);
    assert.equal(bucket.consume('ip-batch', -10, 1000), false);
    assert.equal(bucket.consume('ip-batch', Number.NaN, 1000), false);

    // After 500ms at 2 tokens/sec -> 1 token available
    assert.equal(bucket.consume('ip-batch', 0, 1500), true);
    assert.equal(bucket.consume('ip-batch', 1, 1500), false);
  });
});

describe('createDistributedRateLimiter', () => {
  it('enforces shared Redis pipeline counts, hashes client keys, and falls back gracefully on store errors', async () => {
    const { createDistributedRateLimiter } = await import('../lib/rate-limit');

    const sentPayloads: Array<{ url: string; auth: string | null; commands: unknown }> = [];
    let redisCounter = 0;

    const limiter = createDistributedRateLimiter({
      namespace: 'scrape',
      capacity: 3,
      refillPerSecond: 1,
      windowSeconds: 60,
      redisUrl: 'https://redis.example.upstash.io/',
      redisToken: 'secret-token-value',
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        const commands = JSON.parse(String(init?.body ?? '[]')) as Array<Array<string | number>>;
        sentPayloads.push({
          url: String(input),
          auth: headers.get('authorization'),
          commands,
        });
        redisCounter += Number(commands[0][2]);
        return new Response(JSON.stringify([{ result: redisCounter }, { result: 1 }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });

    // Two distinct local instances share the same Redis counter: 2 + 1 allowed, 4th blocked globally.
    assert.equal(await limiter.consume('203.0.113.42', 2, 10_000), true);
    assert.equal(await limiter.consume('203.0.113.42', 1, 10_000), true);
    assert.equal(sentPayloads.length, 2);
    assert.equal(sentPayloads[0].url, 'https://redis.example.upstash.io/pipeline');
    assert.equal(sentPayloads[0].auth, 'Bearer secret-token-value');

    const firstKey = String((sentPayloads[0].commands as Array<Array<unknown>>)[0][1]);
    assert.equal(firstKey.includes('203.0.113.42'), false);
    assert.match(firstKey, /^tf:rl:scrape:\d+:[a-f0-9]{24}$/);

    // Simulate a second serverless instance with a fresh local bucket hitting the exhausted Redis counter.
    const secondInstance = createDistributedRateLimiter({
      namespace: 'scrape',
      capacity: 3,
      refillPerSecond: 1,
      windowSeconds: 60,
      redisUrl: 'https://redis.example.upstash.io',
      redisToken: 'secret-token-value',
      fetcher: (async () => {
        redisCounter += 1;
        return new Response(JSON.stringify([{ result: redisCounter }, { result: 0 }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });
    assert.equal(await secondInstance.consume('203.0.113.42', 1, 10_000), false);

    // Non-HTTPS Redis URLs are ignored (falls back to local bucket without outbound fetch).
    let calledInsecure = false;
    const insecureLimiter = createDistributedRateLimiter({
      namespace: 'scrape',
      capacity: 2,
      refillPerSecond: 1,
      redisUrl: 'http://insecure.example.com',
      redisToken: 'tok',
      fetcher: (async () => {
        calledInsecure = true;
        return new Response('[]', { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(await insecureLimiter.consume('198.51.100.7', 1, 10_000), true);
    assert.equal(calledInsecure, false);

    // Redis outage degrades gracefully to local bucket and emits structured warning without leaking token/IP.
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    try {
      const failingStoreLimiter = createDistributedRateLimiter({
        namespace: 'translate',
        capacity: 2,
        refillPerSecond: 1,
        redisUrl: 'https://redis.example.upstash.io',
        redisToken: 'super-secret-redis-token',
        fetcher: (async () => new Response('down', { status: 503 })) as typeof fetch,
      });
      assert.equal(await failingStoreLimiter.consume('198.51.100.9', 1, 10_000), true);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].includes('super-secret-redis-token'), false);
      assert.equal(warnings[0].includes('198.51.100.9'), false);
      const parsed = JSON.parse(warnings[0]) as { event: string; status: number; namespace: string };
      assert.equal(parsed.event, 'rate_limit_store_fallback');
      assert.equal(parsed.status, 503);
      assert.equal(parsed.namespace, 'translate');
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe('CSP nonce builder & structured API security logging', () => {
  it('generates unique cryptographic nonces and builds strict nonce-based CSP without unsafe-inline in script-src', async () => {
    const {
      API_CONTENT_SECURITY_POLICY,
      buildContentSecurityPolicy,
      generateCspNonce,
      resolveSafeAuthDomain,
    } = await import('../lib/csp');

    const n1 = generateCspNonce();
    const n2 = generateCspNonce();
    assert.notEqual(n1, n2);
    assert.ok(n1.length >= 20);

    const prodCsp = buildContentSecurityPolicy({ nonce: n1, isDev: false });
    const scriptDirective = prodCsp
      .split('; ')
      .find((d) => d.startsWith('script-src '))!;
    assert.equal(scriptDirective, `script-src 'nonce-${n1}' 'strict-dynamic'`);
    assert.equal(scriptDirective.includes('unsafe-inline'), false);
    assert.equal(scriptDirective.includes('unsafe-eval'), false);
    assert.equal(prodCsp.includes("worker-src 'self'"), true);
    assert.equal(prodCsp.includes("object-src 'none'"), true);
    assert.equal(prodCsp.includes("base-uri 'none'"), true);
    assert.equal(prodCsp.includes("frame-ancestors 'none'"), true);
    assert.equal(prodCsp.includes('upgrade-insecure-requests'), true);

    assert.equal(resolveSafeAuthDomain('evil.com; script-src *', 'safe.firebaseapp.com'), 'safe.firebaseapp.com');
    assert.throws(() => buildContentSecurityPolicy({ nonce: "bad' ; script-src *" }));
    assert.equal(API_CONTENT_SECURITY_POLICY.includes("default-src 'none'"), true);
  });

  it('emits structured JSON logs with X-Request-Id for 403, 429, and 500 without leaking raw headers or error bodies', async () => {
    const { apiError, forbiddenOrigin, resolveRequestId } = await import('../lib/api-route');
    const { tooManyRequests } = await import('../lib/rate-limit');

    const warnings: string[] = [];
    const errors: string[] = [];
    const originalWarn = console.warn;
    const originalError = console.error;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '));

    try {
      const req = new Request('https://savetab.vercel.app/api/scrape', {
        method: 'POST',
        headers: {
          'x-request-id': 'req-test-123',
          origin: 'https://evil.example/secret-token',
          'sec-fetch-site': 'cross-site',
        },
      });
      assert.equal(resolveRequestId(req), 'req-test-123');

      const res403 = forbiddenOrigin(req, '/api/scrape');
      assert.equal(res403.status, 403);
      assert.equal(res403.headers.get('x-request-id'), 'req-test-123');
      assert.equal(res403.headers.get('cache-control'), 'no-store');

      const res429 = tooManyRequests({ requestId: 'req-test-123', route: '/api/scrape' });
      assert.equal(res429.status, 429);
      assert.equal(res429.headers.get('x-request-id'), 'req-test-123');

      const res500 = apiError(
        500,
        'Scraper inspection failed.',
        new TypeError('sensitive upstream URL https://internal.secret/token=abc'),
        { requestId: 'req-test-123', route: '/api/scrape' }
      );
      assert.equal(res500.status, 500);
      assert.equal(res500.headers.get('x-request-id'), 'req-test-123');

      assert.equal(warnings.length, 2);
      const originLog = JSON.parse(warnings[0]) as Record<string, unknown>;
      assert.equal(originLog.event, 'api_origin_rejected');
      assert.equal(originLog.requestId, 'req-test-123');
      assert.equal(originLog.secFetchSite, 'cross-site');
      assert.equal(warnings[0].includes('evil.example'), false);

      const rateLog = JSON.parse(warnings[1]) as Record<string, unknown>;
      assert.equal(rateLog.event, 'api_rate_limited');
      assert.equal(rateLog.status, 429);

      assert.equal(errors.length, 1);
      const errLog = JSON.parse(errors[0]) as Record<string, unknown>;
      assert.equal(errLog.event, 'api_error');
      assert.equal(errLog.errorName, 'TypeError');
      assert.equal(errors[0].includes('internal.secret'), false);
    } finally {
      console.warn = originalWarn;
      console.error = originalError;
    }
  });
});

describe('Smart Scraper adapters, comment stripping, original_title, and http_status', () => {
  it('ignores meta and title tags inside HTML comments and script blocks', () => {
    const html = `<!doctype html><html><head>
      <!-- <meta property="og:title" content="Commented Spoof Title" /> <title>Commented</title> -->
      <script>const s = '<title>Script Fake Title</title><meta property="og:title" content="Script Meta" />';</script>
      <title>Real Article Title</title>
    </head><body><nav>${'menu '.repeat(400)}</nav><article>${'content '.repeat(260)}</article></body></html>`;
    const meta = parseHtmlMetadata(html, 'https://example.com/article');
    assert.equal(meta.title, 'Real Article Title');
    assert.equal(meta.reading_minutes, 1);
  });

  it('resolves X/Twitter oEmbed, Reddit oEmbed, arXiv PDFs, generic PDFs, original_title, and public vs blocked http_status', async () => {
    resetScrapeCache();
    const deps: SafeFetchDeps = {
      lookup: async (host) => {
        if (host === 'private.internal') return [{ address: '127.0.0.1', family: 4 }];
        return [{ address: '93.184.216.34', family: 4 }];
      },
      transport: async (req) => {
        if (req.url.hostname === 'publish.twitter.com') {
          return makeTransportResponse(
            200,
            { 'content-type': 'application/json' },
            JSON.stringify({
              author_name: 'Vercel',
              html: '<blockquote class="twitter-tweet"><p>Next.js 16 ships today!</p>&mdash; Vercel</blockquote>',
            })
          );
        }
        if (req.url.hostname === 'www.reddit.com' && req.url.pathname === '/oembed') {
          return makeTransportResponse(
            200,
            { 'content-type': 'application/json' },
            JSON.stringify({
              title: 'Best Kanban workflows for devs',
              author_name: 'dev_user',
            })
          );
        }
        if (req.url.hostname === 'arxiv.org' && req.url.pathname === '/abs/1706.03762') {
          return makeTransportResponse(
            200,
            { 'content-type': 'text/html' },
            '<html><head><meta property="og:title" content="Attention Is All You Need" /></head></html>'
          );
        }
        if (req.url.pathname.endsWith('/architecture-spec.pdf')) {
          return makeTransportResponse(200, { 'content-type': 'application/pdf' }, '%PDF-1.7');
        }
        if (req.url.pathname === '/missing-page') {
          return makeTransportResponse(404, { 'content-type': 'text/html' }, 'Not Found');
        }
        if (req.url.pathname === '/cjk-post') {
          return makeTransportResponse(
            200,
            { 'content-type': 'text/html' },
            '<html><head><title>東京の最新技術ガイド</title></head></html>'
          );
        }
        return makeTransportResponse(500, { 'content-type': 'text/html' }, '');
      },
    };

    const xMeta = await scrapeUrlMetadata('https://x.com/vercel/status/123456789', {
      fetchDeps: deps,
      bypassCache: true,
    });
    assert.equal(xMeta.scrape_status, 'ok');
    assert.equal(xMeta.channel_name, 'Vercel');
    assert.ok(xMeta.title.includes('Next.js 16 ships today!'));

    const redditMeta = await scrapeUrlMetadata(
      'https://old.reddit.com/r/webdev/comments/abc123/best_kanban/',
      { fetchDeps: deps, bypassCache: true }
    );
    assert.equal(redditMeta.scrape_status, 'ok');
    assert.equal(redditMeta.title, 'Best Kanban workflows for devs');
    assert.equal(redditMeta.channel_name, 'dev_user');

    const arxivMeta = await scrapeUrlMetadata('https://arxiv.org/pdf/1706.03762.pdf', {
      fetchDeps: deps,
      bypassCache: true,
    });
    assert.equal(arxivMeta.scrape_status, 'ok');
    assert.equal(arxivMeta.title, 'Attention Is All You Need');
    assert.equal(arxivMeta.url, 'https://arxiv.org/pdf/1706.03762.pdf');

    const pdfMeta = await scrapeUrlMetadata('https://docs.example.com/files/architecture-spec.pdf', {
      fetchDeps: deps,
      bypassCache: true,
    });
    assert.equal(pdfMeta.scrape_status, 'ok');
    assert.equal(pdfMeta.title, 'architecture spec (PDF)');

    const notFoundMeta = await scrapeUrlMetadata('https://example.com/missing-page', {
      fetchDeps: deps,
      bypassCache: true,
    });
    assert.equal(notFoundMeta.scrape_status, 'degraded');
    assert.equal(notFoundMeta.http_status, 404);

    // SSRF-blocked internal address MUST NOT expose any HTTP status code
    const blockedMeta = await scrapeUrlMetadata('https://private.internal/admin', {
      fetchDeps: deps,
      bypassCache: true,
    });
    assert.equal(blockedMeta.scrape_status, 'degraded');
    assert.equal(blockedMeta.http_status, null);

    // CJK translation preserves original_title
    const cjkMeta = await scrapeUrlMetadata('https://example.com/cjk-post', {
      fetchDeps: deps,
      bypassCache: true,
      targetLang: 'en',
      translateCjk: true,
      translateTitle: async () => 'Latest Tech Guide in Tokyo',
    });
    assert.equal(cjkMeta.title, 'Latest Tech Guide in Tokyo');
    assert.equal(cjkMeta.original_title, '東京の最新技術ガイド');
  });
});

describe('Wave A security, safeFetch deflate/abort, single-pass decode & CJK races', () => {
  it('handles deflate timeout/abort right after headers without crashing and rejects mixed public+private DNS, redirect caps, and byte caps', async () => {
    let canceled = false;
    const deflateBody = zlib.deflateSync(Buffer.from('<html><title>Hi</title></html>', 'utf8'));

    const depsDeflateAbort: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () => ({
        status: 200,
        headers: {
          get(name: string) {
            if (name.toLowerCase() === 'content-type') return 'text/html; charset=utf-8';
            if (name.toLowerCase() === 'content-encoding') return 'deflate';
            return null;
          },
        },
        body: {
          async *[Symbol.asyncIterator]() {
            yield deflateBody.subarray(0, 4);
            await new Promise((r) => setTimeout(r, 120));
            yield deflateBody.subarray(4);
          },
        },
        cancel() {
          canceled = true;
        },
      }),
    };

    await assert.rejects(
      () =>
        safeFetch(
          'https://example.com/deflate-abort',
          { timeoutMs: 25, allowedContentTypes: ['text/html'] },
          depsDeflateAbort
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'timeout'
    );
    assert.equal(canceled, true);

    // Mixed public + private DNS response MUST be rejected as blocked_address
    const depsMixedDns: SafeFetchDeps = {
      lookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
      transport: async () => makeTransportResponse(200, { 'content-type': 'text/html' }, 'ok'),
    };
    await assert.rejects(
      () =>
        safeFetch(
          'https://mixed.example.com/',
          { timeoutMs: 1000, allowedContentTypes: ['text/html'] },
          depsMixedDns
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'blocked_address'
    );

    // Exceeding maxRedirects throws too_many_redirects
    const depsLoop: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () =>
        makeTransportResponse(302, { location: 'https://loop.example.com/next' }, ''),
    };
    await assert.rejects(
      () =>
        safeFetch(
          'https://loop.example.com/start',
          { maxRedirects: 2, timeoutMs: 1000, allowedContentTypes: ['text/html'] },
          depsLoop
        ),
      (err: unknown) => err instanceof SafeFetchError && err.code === 'too_many_redirects'
    );

    // Body byte cap truncates safely without hanging or exceeding maxBytes
    const bigPayload = 'A'.repeat(2048);
    const depsBig: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () => makeTransportResponse(200, { 'content-type': 'text/html' }, bigPayload),
    };
    const capped = await safeFetch(
      'https://big.example.com/',
      { maxBytes: 128, timeoutMs: 1000, allowedContentTypes: ['text/html'] },
      depsBig
    );
    assert.equal(capped.ok, true);
    assert.equal(capped.truncated, true);
    assert.ok(Buffer.byteLength(capped.body, 'utf8') <= 128);
  });

  it('decodes HTML entities in scraped titles in a single pass and refreshes cache on bypassCache: true', async () => {
    const meta = parseHtmlMetadata(
      '<html><head><title>&amp;lt;script&amp;gt; &amp; &quot;Quotes&quot;</title></head><body></body></html>',
      'https://example.com/entities'
    );
    assert.equal(meta.title, '&lt;script&gt; & "Quotes"');

    resetScrapeCache();
    let version = 1;
    const deps: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () =>
        makeTransportResponse(
          200,
          { 'content-type': 'text/html' },
          `<html><head><title>Article v${version}</title></head></html>`
        ),
    };

    const first = await scrapeUrlMetadata('https://example.com/cached-article', { fetchDeps: deps });
    assert.equal(first.title, 'Article v1');

    version = 2;
    // Cached read still serves v1
    const cached = await scrapeUrlMetadata('https://example.com/cached-article', { fetchDeps: deps });
    assert.equal(cached.title, 'Article v1');

    // Manual refresh (bypassCache: true) fetches v2 AND updates the cache entry
    const refreshed = await scrapeUrlMetadata('https://example.com/cached-article', {
      fetchDeps: deps,
      bypassCache: true,
    });
    assert.equal(refreshed.title, 'Article v2');

    // Subsequent cached read now serves updated v2
    version = 3;
    const afterRefresh = await scrapeUrlMetadata('https://example.com/cached-article', { fetchDeps: deps });
    assert.equal(afterRefresh.title, 'Article v2');
  });

  it('does not poison the 30s negative cache on tight-budget CJK translation timeouts', async () => {
    let calls = 0;
    const translator = createCJKTranslator({
      fetch: (async (_url, opts) => {
        calls += 1;
        if ((opts?.timeoutMs ?? 2500) < 2500) {
          throw new SafeFetchError('timeout');
        }
        return {
          ok: true,
          status: 200,
          url: new URL('https://translate.googleapis.com/translate_a/single'),
          contentType: 'application/json',
          body: JSON.stringify([[['Tokyo Guide', '東京ガイド']]]),
          truncated: false,
        };
      }) as typeof safeFetch,
    });

    // Tight-budget call from /api/scrape (e.g. 400ms remaining) times out -> returns original title
    const tightResult = await translator.translateCJKTitleIfNeeded('東京ガイド', 'en', 400);
    assert.equal(tightResult, '東京ガイド');
    assert.equal(calls, 1);

    // Immediate full-budget fallback from /api/translate MUST NOT hit negative cache and succeeds!
    const fullResult = await translator.translateCJKTitleIfNeeded('東京ガイド', 'en', 2500);
    assert.equal(fullResult, 'Tokyo Guide');
    assert.equal(calls, 2);
  });

  it('handles same-tick abort + resubscribe in queueBatchCJKTranslation without dropping the new subscriber', async () => {
    resetBatchCJKTranslationClientState();
    const originalFetch = globalThis.fetch;
    let fetchCount = 0;
    let releaseFirstFetch: (() => void) | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      const callNum = fetchCount;
      if (callNum === 1) {
        await new Promise<void>((resolve, reject) => {
          releaseFirstFetch = resolve;
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return new Response(
        JSON.stringify({ translatedTitles: ['Translated Osaka Guide'] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const ctrl1 = new AbortController();
      const p1 = queueBatchCJKTranslation('大阪ガイド', { targetLang: 'en', signal: ctrl1.signal });
      // Wait for the 60ms client batch window to flush the first batch into inFlightByKey
      await new Promise((r) => setTimeout(r, 90));
      assert.equal(fetchCount, 1);

      // Abort the first waiter and immediately re-subscribe for the same title on the same tick
      ctrl1.abort();
      const p2 = queueBatchCJKTranslation('大阪ガイド', { targetLang: 'en' });

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1, null);
      assert.equal(r2, 'Translated Osaka Guide');
      assert.equal(fetchCount, 2);
      void releaseFirstFetch;
    } finally {
      globalThis.fetch = originalFetch;
      resetBatchCJKTranslationClientState();
    }
  });
});

