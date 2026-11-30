import test from 'node:test';
import assert from 'node:assert/strict';
import { apiError, readJsonBody } from './api-route';

const post = (body: string) => new Request('http://localhost/api', { method: 'POST', body });

test('readJsonBody returns null for malformed JSON and non-object payloads', async () => {
  for (const body of ['{bad', '', '[1,2]', '"text"', '42', 'null']) {
    assert.equal(await readJsonBody(post(body)), null, body);
  }
  assert.deepEqual(await readJsonBody(post('{"url":"https://example.com"}')), {
    url: 'https://example.com',
  });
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
