import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseHtmlMetadata } from '../lib/scraper';
import { isBlockedAddress } from '../lib/safe-fetch';
import { clientIpFromHeaders, createTokenBucket } from '../lib/rate-limit';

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

describe('clientIpFromHeaders', () => {
  it('blocks x-vercel-forwarded-for spoofing when VERCEL is unset and trusts it when VERCEL=1', () => {
    const prevVercel = process.env.VERCEL;
    const prevFly = process.env.FLY_APP_NAME;
    const prevCf = process.env.CF_PAGES;
    const prevTrustCf = process.env.TRUST_CF_CONNECTING_IP;

    try {
      delete process.env.VERCEL;
      delete process.env.FLY_APP_NAME;
      delete process.env.CF_PAGES;
      delete process.env.TRUST_CF_CONNECTING_IP;

      const headers = new Headers({
        'x-vercel-forwarded-for': '203.0.113.99',
        'x-forwarded-for': '198.51.100.1, 198.51.100.2',
        'x-real-ip': '198.51.100.3',
      });
      assert.equal(clientIpFromHeaders(headers), '198.51.100.2');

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
});
