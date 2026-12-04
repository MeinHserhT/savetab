import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import {
  createDeflateDecompressor,
  decodeResponseText,
  isBlockedAddress,
  MAX_SAFE_FETCH_BYTES,
  resolveHostAddresses,
  safeFetch,
  SafeFetchError,
  type SafeFetchDeps,
  type TransportRequest,
  type TransportResponse,
} from './safe-fetch';

const HTML = ['text/html'];

function fakeResponse(
  status: number,
  headers: Record<string, string>,
  chunks: Uint8Array[] = [],
  onCancel: () => void = () => {}
): TransportResponse {
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    body: (async function* () {
      for (const chunk of chunks) yield chunk;
    })(),
    cancel: onCancel,
  };
}

/** Fake DNS: literal IPs resolve to themselves, names come from the table. */
function fakeLookup(table: Record<string, string[]> = {}): NonNullable<SafeFetchDeps['lookup']> {
  return async (hostname) => {
    const answers = table[hostname] ?? [hostname];
    return answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
}

function recordingTransport(
  handler: (request: TransportRequest, callIndex: number) => TransportResponse
) {
  const calls: TransportRequest[] = [];
  const transport: NonNullable<SafeFetchDeps['transport']> = async (request) => {
    calls.push(request);
    return handler(request, calls.length - 1);
  };
  return { calls, transport };
}

async function rejectsWith(promise: Promise<unknown>, code: SafeFetchError['code']) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof SafeFetchError, `expected SafeFetchError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('isBlockedAddress blocks private, loopback, link-local, metadata, CGNAT, mapped and NAT64 ranges', () => {
  const blocked = [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '255.255.255.255',
    '224.0.0.1',
    '198.18.0.1',
    '192.0.2.1',
    '::',
    '::1',
    '::ffff:7f00:1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '2001::1',
    '2002:7f00:1::1',
    'not-an-ip',
    '',
  ];
  for (const address of blocked) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
  for (const address of ['8.8.8.8', '93.184.215.14', '172.32.0.1', '2606:4700::1111', '2a00:1450::1']) {
    assert.equal(isBlockedAddress(address), false, `${address} should be allowed`);
  }
});

test('fetches a public page through the validated (pinned) address', async () => {
  const { calls, transport } = recordingTransport(() =>
    fakeResponse(200, { 'content-type': 'text/html; charset=utf-8' }, [
      new TextEncoder().encode('<title>ok</title>'),
    ])
  );
  const result = await safeFetch(
    'https://example.com/page',
    { timeoutMs: 1000, allowedContentTypes: HTML },
    { lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }), transport }
  );
  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.body, '<title>ok</title>');
  assert.equal(result.truncated, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].address, '93.184.215.14');
  assert.equal(calls[0].family, 4);
  assert.equal(calls[0].url.hostname, 'example.com');
});

test('decimal, hex, octal and short IPv4 encodings of loopback are blocked before any connection', async () => {
  for (const url of [
    'http://2130706433/',
    'http://0x7f.1/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::1]:3000/',
    'http://0/',
  ]) {
    const { calls, transport } = recordingTransport(() => fakeResponse(200, { 'content-type': 'text/html' }));
    // Default lookup: IP literals resolve locally (no DNS query, no network access).
    await rejectsWith(safeFetch(url, { timeoutMs: 1000, allowedContentTypes: HTML }, { transport }), 'blocked_address');
    assert.equal(calls.length, 0, `${url} must not reach the transport`);
  }
});

test('a hostname resolving to a mix of public and private addresses is rejected', async () => {
  const { calls, transport } = recordingTransport(() => fakeResponse(200, { 'content-type': 'text/html' }));
  await rejectsWith(
    safeFetch(
      'http://rebind.example/',
      { timeoutMs: 1000, allowedContentTypes: HTML },
      { lookup: fakeLookup({ 'rebind.example': ['93.184.215.14', '10.0.0.1'] }), transport }
    ),
    'blocked_address'
  );
  await rejectsWith(
    safeFetch(
      'http://empty.example/',
      { timeoutMs: 1000, allowedContentTypes: HTML },
      { lookup: fakeLookup({ 'empty.example': [] }), transport }
    ),
    'blocked_address'
  );
  assert.equal(calls.length, 0);
});

test('a redirect to the metadata address is re-validated and rejected', async () => {
  let cancelled = 0;
  const { calls, transport } = recordingTransport(() =>
    fakeResponse(302, { location: 'http://169.254.169.254/latest/meta-data/' }, [], () => {
      cancelled += 1;
    })
  );
  await rejectsWith(
    safeFetch(
      'https://example.com/',
      { timeoutMs: 1000, allowedContentTypes: HTML },
      { lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }), transport }
    ),
    'blocked_address'
  );
  assert.equal(calls.length, 1);
  assert.equal(cancelled, 1);
});

test('a redirect to a hostname that resolves privately is rejected', async () => {
  const { calls, transport } = recordingTransport(() =>
    fakeResponse(301, { location: 'http://internal.example/admin' })
  );
  await rejectsWith(
    safeFetch(
      'https://example.com/',
      { timeoutMs: 1000, allowedContentTypes: HTML },
      {
        lookup: fakeLookup({ 'example.com': ['93.184.215.14'], 'internal.example': ['192.168.0.10'] }),
        transport,
      }
    ),
    'blocked_address'
  );
  assert.equal(calls.length, 1);
});

test('relative redirects resolve against the current URL and the hop count is capped at 5', async () => {
  const lookup = fakeLookup({ 'example.com': ['93.184.215.14'] });
  const ok = recordingTransport((_req, index) =>
    index < 5
      ? fakeResponse(302, { location: `/hop-${index + 1}` })
      : fakeResponse(200, { 'content-type': 'text/html' }, [new TextEncoder().encode('done')])
  );
  const result = await safeFetch('https://example.com/start', { timeoutMs: 1000, allowedContentTypes: HTML }, {
    lookup,
    transport: ok.transport,
  });
  assert.equal(result.body, 'done');
  assert.equal(result.url.toString(), 'https://example.com/hop-5');
  assert.deepEqual(
    ok.calls.map((call) => call.url.pathname),
    ['/start', '/hop-1', '/hop-2', '/hop-3', '/hop-4', '/hop-5']
  );

  const tooMany = recordingTransport((_req, index) => fakeResponse(302, { location: `/loop-${index}` }));
  await rejectsWith(
    safeFetch('https://example.com/start', { timeoutMs: 1000, allowedContentTypes: HTML }, {
      lookup,
      transport: tooMany.transport,
    }),
    'too_many_redirects'
  );
  assert.equal(tooMany.calls.length, 6);
});

test('redirects to non-http schemes are rejected', async () => {
  const { transport } = recordingTransport(() => fakeResponse(302, { location: 'file:///etc/passwd' }));
  await rejectsWith(
    safeFetch('https://example.com/', { timeoutMs: 1000, allowedContentTypes: HTML }, {
      lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }),
      transport,
    }),
    'invalid_url'
  );
});

test('POST requests never follow redirects', async () => {
  const { calls, transport } = recordingTransport(() =>
    fakeResponse(307, { location: 'http://127.0.0.1/' })
  );
  const result = await safeFetch(
    'https://api.example/endpoint',
    { method: 'POST', body: '{}', timeoutMs: 1000, allowedContentTypes: ['application/json'] },
    { lookup: fakeLookup({ 'api.example': ['93.184.215.14'] }), transport }
  );
  assert.equal(result.status, 307);
  assert.equal(result.ok, false);
  assert.equal(result.body, '');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, '{}');
});

test('non-2xx responses are returned without a body', async () => {
  const { transport } = recordingTransport(() =>
    fakeResponse(500, { 'content-type': 'text/plain' }, [new TextEncoder().encode('stack trace')])
  );
  const result = await safeFetch('https://example.com/', { timeoutMs: 1000, allowedContentTypes: HTML }, {
    lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }),
    transport,
  });
  assert.equal(result.status, 500);
  assert.equal(result.ok, false);
  assert.equal(result.body, '');
});

test('the body is capped at 512 KB and the stream is cancelled', async () => {
  let cancelled = false;
  const chunk = new Uint8Array(64 * 1024).fill(0x61);
  const { transport } = recordingTransport(() =>
    fakeResponse(200, { 'content-type': 'text/html' }, Array.from({ length: 16 }, () => chunk), () => {
      cancelled = true;
    })
  );
  const result = await safeFetch('https://example.com/big', { timeoutMs: 1000, allowedContentTypes: HTML }, {
    lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }),
    transport,
  });
  assert.equal(result.body.length, 512 * 1024);
  assert.equal(result.truncated, true);
  assert.equal(cancelled, true);
});

test('the timeout keeps running while the body is being read', async () => {
  const transport: NonNullable<SafeFetchDeps['transport']> = async () => ({
    status: 200,
    headers: { get: (name) => (name === 'content-type' ? 'text/html' : null) },
    body: (async function* () {
      yield new TextEncoder().encode('<html>');
      // Never finishes and ignores the abort signal.
      await new Promise(() => {});
    })(),
    cancel() {},
  });
  const started = Date.now();
  await rejectsWith(
    safeFetch('https://example.com/slow', { timeoutMs: 50, allowedContentTypes: HTML }, {
      lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }),
      transport,
    }),
    'timeout'
  );
  assert.ok(Date.now() - started < 1000);
});

test('the timeout also covers a stalled DNS lookup', async () => {
  await rejectsWith(
    safeFetch('https://example.com/', { timeoutMs: 50, allowedContentTypes: HTML }, {
      lookup: () => new Promise(() => {}),
      transport: async () => fakeResponse(200, { 'content-type': 'text/html' }),
    }),
    'timeout'
  );
});

test('the deadline aborts the signal passed to the DNS lookup (so the resolver is cancelled)', async () => {
  let lookupSignal: AbortSignal | undefined;
  await rejectsWith(
    safeFetch('https://example.com/', { timeoutMs: 50, allowedContentTypes: HTML }, {
      lookup: (_hostname, signal) => {
        lookupSignal = signal;
        return new Promise(() => {});
      },
      transport: async () => fakeResponse(200, { 'content-type': 'text/html' }),
    }),
    'timeout'
  );
  assert.ok(lookupSignal, 'lookup must receive the deadline signal');
  assert.equal(lookupSignal.aborted, true);
});

test('the default lookup pins a public IP literal without a DNS query', async () => {
  const { calls, transport } = recordingTransport(() =>
    fakeResponse(200, { 'content-type': 'text/html' }, [new TextEncoder().encode('ok')])
  );
  const result = await safeFetch(
    'http://93.184.215.14/',
    { timeoutMs: 1000, allowedContentTypes: HTML },
    { transport }
  );
  assert.equal(result.body, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].address, '93.184.215.14');
  assert.equal(calls[0].family, 4);
});

test('content types outside the allowlist are rejected', async () => {
  const lookup = fakeLookup({ 'example.com': ['93.184.215.14'] });
  const png = recordingTransport(() => fakeResponse(200, { 'content-type': 'image/png' }));
  await rejectsWith(
    safeFetch('https://example.com/a.png', { timeoutMs: 1000, allowedContentTypes: HTML }, {
      lookup,
      transport: png.transport,
    }),
    'content_type'
  );
  const missing = recordingTransport(() => fakeResponse(200, {}));
  await rejectsWith(
    safeFetch('https://example.com/none', { timeoutMs: 1000, allowedContentTypes: HTML }, {
      lookup,
      transport: missing.transport,
    }),
    'content_type'
  );
  const html = recordingTransport(() =>
    fakeResponse(200, { 'content-type': 'TEXT/HTML; charset=utf-8' }, [new TextEncoder().encode('x')])
  );
  const result = await safeFetch('https://example.com/', { timeoutMs: 1000, allowedContentTypes: HTML }, {
    lookup,
    transport: html.transport,
  });
  assert.equal(result.body, 'x');
});

test('credentials and non-http schemes are rejected as invalid URLs', async () => {
  const { calls, transport } = recordingTransport(() => fakeResponse(200, { 'content-type': 'text/html' }));
  for (const url of ['http://user:pw@example.com/', 'ftp://example.com/file', 'file:///etc/passwd', 'not a url']) {
    await rejectsWith(
      safeFetch(url, { timeoutMs: 1000, allowedContentTypes: HTML }, { lookup: fakeLookup(), transport }),
      'invalid_url'
    );
  }
  assert.equal(calls.length, 0);
});

test('transport failures surface as a generic network error', async () => {
  await rejectsWith(
    safeFetch('https://example.com/', { timeoutMs: 1000, allowedContentTypes: HTML }, {
      lookup: fakeLookup({ 'example.com': ['93.184.215.14'] }),
      transport: async () => {
        throw new Error('connect ECONNREFUSED 93.184.215.14:443');
      },
    }),
    'network'
  );
});

test('resolveHostAddresses does not stall on a dropped AAAA query once IPv4 succeeds, while still checking fast AAAA answers', async () => {
  let cancelledV6 = 0;
  const started = Date.now();
  const addresses = await resolveHostAddresses(
    async () => ['93.184.215.14'],
    () => new Promise(() => {}),
    () => {
      cancelledV6 += 1;
    },
    30
  );
  assert.deepEqual(addresses, [{ address: '93.184.215.14', family: 4 }]);
  assert.equal(cancelledV6, 1);
  assert.ok(Date.now() - started < 500);

  // If AAAA returns a private address inside the grace window, it is included so safeFetch blocks it.
  const mixed = await resolveHostAddresses(
    async () => ['93.184.215.14'],
    async () => ['::1'],
    () => {},
    50
  );
  assert.deepEqual(mixed, [
    { address: '93.184.215.14', family: 4 },
    { address: '::1', family: 6 },
  ]);

  // IPv6-only hosts wait for AAAA when IPv4 fails.
  const ipv6Only = await resolveHostAddresses(
    async () => {
      throw new Error('ENODATA');
    },
    async () => ['2606:4700::1111'],
    () => {},
    20
  );
  assert.deepEqual(ipv6Only, [{ address: '2606:4700::1111', family: 6 }]);
});

test('falls back to subsequent validated addresses when the first pinned address fails to connect', async () => {
  const tried: Array<{ address: string; family: 4 | 6 }> = [];
  const result = await safeFetch(
    'https://dualstack.example/',
    { timeoutMs: 1000, allowedContentTypes: HTML },
    {
      lookup: fakeLookup({
        'dualstack.example': ['93.184.215.14', '2606:4700::1111'],
      }),
      transport: async (req) => {
        tried.push({ address: req.address, family: req.family });
        if (req.address === '93.184.215.14') {
          throw new Error('connect ECONNREFUSED 93.184.215.14:443');
        }
        return fakeResponse(200, { 'content-type': 'text/html' }, [
          new TextEncoder().encode('<title>v6-ok</title>'),
        ]);
      },
    }
  );
  assert.equal(result.body, '<title>v6-ok</title>');
  assert.deepEqual(tried, [
    { address: '93.184.215.14', family: 4 },
    { address: '2606:4700::1111', family: 6 },
  ]);
});

test('strips Cookie and Authorization headers on cross-origin redirects while keeping same-origin headers', async () => {
  const { calls, transport } = recordingTransport((req) => {
    if (req.url.hostname === 'origin.example' && req.url.pathname === '/start') {
      return fakeResponse(302, { location: '/same-origin' });
    }
    if (req.url.hostname === 'origin.example' && req.url.pathname === '/same-origin') {
      return fakeResponse(302, { location: 'https://other.example/dest' });
    }
    return fakeResponse(200, { 'content-type': 'text/html' }, [new TextEncoder().encode('ok')]);
  });

  await safeFetch(
    'https://origin.example/start',
    {
      timeoutMs: 1000,
      allowedContentTypes: HTML,
      headers: {
        Cookie: 'session=secret',
        AUTHORIZATION: 'Bearer token',
        'User-Agent': 'TabFlowTest',
      },
    },
    {
      lookup: fakeLookup({
        'origin.example': ['93.184.215.14'],
        'other.example': ['93.184.215.15'],
      }),
      transport,
    }
  );

  assert.equal(calls.length, 3);
  assert.equal(calls[0].headers.Cookie, 'session=secret');
  assert.equal(calls[1].headers.Cookie, 'session=secret');
  assert.equal(calls[1].headers.AUTHORIZATION, 'Bearer token');
  assert.equal(calls[2].headers.Cookie, undefined);
  assert.equal(calls[2].headers.AUTHORIZATION, undefined);
  assert.equal(calls[2].headers['User-Agent'], 'TabFlowTest');
});

test('createDeflateDecompressor handles both zlib-wrapped deflate and raw RFC 1951 deflate streams', async () => {
  const payload = '<html><head><title>Deflate payload verification</title></head></html>';

  const readAll = async (stream: Readable): Promise<string> => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf-8');
  };

  const zlibCompressed = zlib.deflateSync(Buffer.from(payload, 'utf-8'));
  const rawCompressed = zlib.deflateRawSync(Buffer.from(payload, 'utf-8'));

  assert.equal(await readAll(createDeflateDecompressor(Readable.from([zlibCompressed]))), payload);
  assert.equal(await readAll(createDeflateDecompressor(Readable.from([rawCompressed]))), payload);
  // 1-byte chunked delivery exercises header buffering cleanly.
  const oneByteChunks = Array.from(rawCompressed, (byte) => Buffer.from([byte]));
  assert.equal(await readAll(createDeflateDecompressor(Readable.from(oneByteChunks))), payload);
});

test('decodes Shift_JIS, GBK, and Windows-1252 responses from Content-Type and HTML meta charset without mojibake', async () => {
  // Shift_JIS bytes for "日本語": 93 fa 96 7b 8c ea
  const shiftJisBytes = Buffer.concat([
    Buffer.from('<meta charset="shift_jis"><title>', 'ascii'),
    Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]),
    Buffer.from('</title>', 'ascii'),
  ]);
  const sjisResult = await safeFetch(
    'https://jp.example/',
    { timeoutMs: 1000, allowedContentTypes: HTML },
    {
      lookup: fakeLookup({ 'jp.example': ['93.184.215.14'] }),
      transport: async () => fakeResponse(200, { 'content-type': 'text/html' }, [shiftJisBytes]),
    }
  );
  assert.equal(sjisResult.body, '<meta charset="shift_jis"><title>日本語</title>');

  // Windows-1252 smart quotes + accented e: 0x93 "Hello" 0x94 + 0xe9 ("é")
  const win1252Bytes = Buffer.from([0x93, 0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x94, 0x20, 0xe9]);
  assert.equal(
    decodeResponseText(win1252Bytes, 'text/html; charset=windows-1252'),
    '“Hello” é'
  );

  // GBK bytes for "中文" (d6 d0 ce c4) declared in http-equiv meta tag.
  const gbkHtml = Buffer.concat([
    Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=gbk"><title>', 'ascii'),
    Buffer.from([0xd6, 0xd0, 0xce, 0xc4]),
    Buffer.from('</title>', 'ascii'),
  ]);
  assert.equal(
    decodeResponseText(gbkHtml, 'text/html'),
    '<meta http-equiv="Content-Type" content="text/html; charset=gbk"><title>中文</title>'
  );

  // Unknown charset falls back cleanly to UTF-8.
  assert.equal(
    decodeResponseText(Buffer.from('Xin chào', 'utf-8'), 'text/html; charset=not-a-real-charset'),
    'Xin chào'
  );
});

test('explicit maxBytes supports larger watch HTML up to MAX_SAFE_FETCH_BYTES and clamps excessive requests', async () => {
  const chunk = new Uint8Array(256 * 1024).fill(0x61);
  const lookup = fakeLookup({ 'example.com': ['93.184.215.14'] });

  const oneMbResult = await safeFetch(
    'https://example.com/watch',
    { timeoutMs: 1000, maxBytes: 1024 * 1024, allowedContentTypes: HTML },
    {
      lookup,
      transport: async () =>
        fakeResponse(200, { 'content-type': 'text/html' }, [chunk, chunk, chunk]),
    }
  );
  assert.equal(oneMbResult.body.length, 768 * 1024);
  assert.equal(oneMbResult.truncated, false);

  const clampedResult = await safeFetch(
    'https://example.com/huge',
    { timeoutMs: 1000, maxBytes: 10 * 1024 * 1024, allowedContentTypes: HTML },
    {
      lookup,
      transport: async () =>
        fakeResponse(
          200,
          { 'content-type': 'text/html' },
          Array.from({ length: 8 }, () => chunk)
        ),
    }
  );
  assert.equal(clampedResult.body.length, MAX_SAFE_FETCH_BYTES);
  assert.equal(clampedResult.truncated, true);
});

