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
});

describe('estimateReadingMinutes', () => {
  it('strips unclosed truncated <script> and <style> blocks at the tail of truncated HTML', () => {
    const hugeScriptWords = Array.from({ length: 1200 }, (_, i) => `var_${i}`).join(' ');
    const hugeStyleWords = Array.from({ length: 1200 }, (_, i) => `.cls_${i} { color: red; }`).join(' ');
    const truncatedScriptHtml = `<html><body><p>Short intro paragraph only.</p><script type="module">${hugeScriptWords}`;
    const truncatedStyleHtml = `<html><body><p>Short intro paragraph only.</p><style>${hugeStyleWords}`;

    assert.equal(estimateReadingMinutes(truncatedScriptHtml), 0);
    assert.equal(estimateReadingMinutes(truncatedStyleHtml), 0);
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

  it('honors x-forwarded-host only under trusted proxy env flags without weakening cross-site checks', () => {
    const env = process.env as Record<string, string | undefined>;
    const savedEnv = {
      NODE_ENV: env.NODE_ENV,
      VERCEL: env.VERCEL,
      FLY_APP_NAME: env.FLY_APP_NAME,
      CF_PAGES: env.CF_PAGES,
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

      // Untrusted deployment: spoofable x-forwarded-host is ignored
      assert.equal(isAllowedApiOrigin(proxiedReq), false);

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
  it('blocks x-vercel-forwarded-for spoofing when VERCEL is unset and trusts it when VERCEL=1', () => {
    const prevVercel = process.env.VERCEL;
    const prevFly = process.env.FLY_APP_NAME;
    const prevCf = process.env.CF_PAGES;
    const prevTrustCf = process.env.TRUST_CF_CONNECTING_IP;
    const prevTrustReal = process.env.TRUST_X_REAL_IP;

    try {
      delete process.env.VERCEL;
      delete process.env.FLY_APP_NAME;
      delete process.env.CF_PAGES;
      delete process.env.TRUST_CF_CONNECTING_IP;
      delete process.env.TRUST_X_REAL_IP;

      const headers = new Headers({
        'x-vercel-forwarded-for': '203.0.113.99',
        'cf-connecting-ip': '203.0.113.88',
        'fly-client-ip': '203.0.113.77',
        'x-forwarded-for': '198.51.100.1, 198.51.100.2',
        'x-real-ip': '198.51.100.3',
      });
      assert.equal(clientIpFromHeaders(headers), '198.51.100.2');

      process.env.TRUST_X_REAL_IP = '1';
      assert.equal(clientIpFromHeaders(headers), '198.51.100.3');

      process.env.FLY_APP_NAME = 'tabflow';
      assert.equal(clientIpFromHeaders(headers), '203.0.113.77');

      process.env.TRUST_CF_CONNECTING_IP = '1';
      assert.equal(clientIpFromHeaders(headers), '203.0.113.88');

      process.env.VERCEL = '1';
      assert.equal(clientIpFromHeaders(headers), '203.0.113.99');

      assert.equal(clientIpFromHeaders(new Headers()), 'unknown');
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevFly === undefined) delete process.env.FLY_APP_NAME;
      else process.env.FLY_APP_NAME = prevFly;
      if (prevCf === undefined) delete process.env.CF_PAGES;
      else process.env.CF_PAGES = prevCf;
      if (prevTrustCf === undefined) delete process.env.TRUST_CF_CONNECTING_IP;
      else process.env.TRUST_CF_CONNECTING_IP = prevTrustCf;
      if (prevTrustReal === undefined) delete process.env.TRUST_X_REAL_IP;
      else process.env.TRUST_X_REAL_IP = prevTrustReal;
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
