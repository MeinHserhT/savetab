import test from 'node:test';
import assert from 'node:assert/strict';
import { apiError, MAX_JSON_BODY_BYTES, readJsonBody } from './api-route';

const JSON_HEADERS = { 'content-type': 'application/json' };
const post = (body: string, headers: Record<string, string> = JSON_HEADERS) =>
  new Request('http://localhost/api', { method: 'POST', body, headers });

test('readJsonBody returns 400 for malformed JSON and non-object payloads', async () => {
  for (const body of ['{bad', '', '[1,2]', '"text"', '42', 'null']) {
    const result = await readJsonBody(post(body));
    assert.equal(result.error?.status, 400, body);
  }
  const ok = await readJsonBody(post('{"url":"https://example.com"}'));
  assert.deepEqual(ok.body, { url: 'https://example.com' });
});

test('readJsonBody requires application/json (charset allowed) and answers 415 otherwise', async () => {
  const withCharset = await readJsonBody(
    post('{"a":1}', { 'content-type': 'application/json; charset=utf-8' })
  );
  assert.deepEqual(withCharset.body, { a: 1 });
  for (const headers of [{ 'content-type': 'text/plain' }, {} as Record<string, string>]) {
    const result = await readJsonBody(
      new Request('http://localhost/api', {
        method: 'POST',
        body: new Blob(['{"a":1}']),
        headers,
      })
    );
    assert.equal(result.error?.status, 415, JSON.stringify(headers));
  }
});

test('readJsonBody streams with a running cap: 413 above 64 KB, accepted at the cap', async () => {
  const oversized = await readJsonBody(post(`{"a":"${'x'.repeat(70_000)}"}`));
  assert.equal(oversized.error?.status, 413);

  const atCap = `{"a":"${'x'.repeat(MAX_JSON_BODY_BYTES - 8)}"}`;
  assert.equal(Buffer.byteLength(atCap), MAX_JSON_BODY_BYTES);
  const accepted = await readJsonBody(post(atCap));
  assert.equal(accepted.error, undefined);
  assert.equal((accepted.body?.a as string).length, MAX_JSON_BODY_BYTES - 8);

  // Chunked body without Content-Length is capped while streaming.
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('x'.repeat(16 * 1024)));
    },
  });
  const chunked = await readJsonBody(
    new Request('http://localhost/api', {
      method: 'POST',
      body: stream,
      headers: JSON_HEADERS,
      duplex: 'half',
    } as RequestInit)
  );
  assert.equal(chunked.error?.status, 413);
});

test('apiError returns only the generic message', async () => {
  const originalError = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  try {
    const response = apiError(
      500,
      'Failed to create group.',
      new Error('Refusing to overwrite protected database file /srv/data/tabflow-db.json')
    );
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Failed to create group.' });
    assert.equal(logged.length, 1);
  } finally {
    console.error = originalError;
  }
});

// Route handlers: only rejection paths (anything else would reach the network).
test('POST /api/translate validates single and batch payloads and rejects non-JSON', async () => {
  const { POST } = await import('../app/api/translate/route');
  const call = (body: string, headers: Record<string, string> = JSON_HEADERS) =>
    POST(
      new Request('http://localhost/api/translate', {
        method: 'POST',
        body,
        headers: { 'x-forwarded-for': '198.51.100.7', ...headers },
      }) as never
    );

  assert.equal((await call(JSON.stringify({ title: 'x'.repeat(301) }))).status, 400);
  assert.equal((await call(JSON.stringify({}))).status, 400);
  assert.equal((await call(JSON.stringify({ titles: [] }))).status, 400);
  assert.equal((await call(JSON.stringify({ titles: new Array(21).fill('a') }))).status, 400);
  assert.equal((await call(JSON.stringify({ titles: ['ok', 42] }))).status, 400);
  assert.equal((await call(JSON.stringify({ titles: ['x'.repeat(301)] }))).status, 400);
  assert.equal((await call('{"title":"a"}', { 'content-type': 'text/plain' })).status, 415);

  const singleRes = await call(JSON.stringify({ title: 'React 19 Release', targetLang: 'vi' }));
  assert.equal(singleRes.status, 200);
  assert.deepEqual(await singleRes.json(), { translatedTitle: 'React 19 Release' });

  const batchRes = await call(
    JSON.stringify({
      titles: ['React 19 Release', 'Học tiếng Nhật: ありがとう nghĩa là gì'],
      targetLang: 'vi',
    })
  );
  assert.equal(batchRes.status, 200);
  assert.deepEqual(await batchRes.json(), {
    translatedTitles: ['React 19 Release', 'Học tiếng Nhật: ありがとう nghĩa là gì'],
  });
});

test('POST /api/scrape rejects a URL over 2048 chars and rate-limits one IP after 60 requests', async () => {
  const { POST } = await import('../app/api/scrape/route');
  const call = (ip: string, url: string) =>
    POST(
      new Request('http://localhost/api/scrape', {
        method: 'POST',
        body: JSON.stringify({ url }),
        headers: { ...JSON_HEADERS, 'x-forwarded-for': `203.0.113.250, ${ip}` },
      }) as never
    );
  assert.equal((await call('192.0.2.1', `https://example.com/${'a'.repeat(2049)}`)).status, 400);

  const statuses: number[] = [];
  for (let i = 0; i < 61; i += 1) statuses.push((await call('192.0.2.2', '')).status);
  assert.deepEqual(statuses.slice(0, 60), new Array(60).fill(400)); // empty URL → 400, no fetch
  assert.equal(statuses[60], 429);
  // Another client (rightmost XFF entry) still has its own bucket.
  assert.equal((await call('192.0.2.3', '')).status, 400);
});
