import test from 'node:test';
import assert from 'node:assert/strict';
import { clientIpFromHeaders, createTokenBucket } from './rate-limit';

test('token bucket allows `capacity` takes, then refills at refillPerSecond', () => {
  const take = createTokenBucket({ capacity: 3, refillPerSecond: 1 });
  assert.equal(take('a', 1, 0), true);
  assert.equal(take('a', 1, 0), true);
  assert.equal(take('a', 1, 0), true);
  assert.equal(take('a', 1, 0), false);
  assert.equal(take('a', 1, 1000), true);
  assert.equal(take('a', 1, 1000), false);
});

test('tokens never exceed capacity after a long idle period', () => {
  const take = createTokenBucket({ capacity: 2, refillPerSecond: 1 });
  assert.equal(take('a', 2, 0), true);
  assert.equal(take('a', 1, 1_000_000), true);
  assert.equal(take('a', 1, 1_000_000), true);
  assert.equal(take('a', 1, 1_000_000), false);
});

test('a cost above the available tokens fails without deducting', () => {
  const take = createTokenBucket({ capacity: 3, refillPerSecond: 0 });
  assert.equal(take('a', 5, 0), false);
  assert.equal(take('a', 3, 0), true);
});

test('keys are independent', () => {
  const take = createTokenBucket({ capacity: 1, refillPerSecond: 0 });
  assert.equal(take('a', 1, 0), true);
  assert.equal(take('a', 1, 0), false);
  assert.equal(take('b', 1, 0), true);
});

test('maxKeys evicts the least recently used bucket', () => {
  const take = createTokenBucket({ capacity: 1, refillPerSecond: 0, maxKeys: 2 });
  take('a', 1, 0);
  take('b', 1, 0);
  take('c', 1, 0); // evicts a
  assert.equal(take('a', 1, 0), true, 'a was evicted, so it starts with a full bucket'); // evicts b

  const lru = createTokenBucket({ capacity: 1, refillPerSecond: 0, maxKeys: 2 });
  lru('a', 1, 0);
  lru('b', 1, 0);
  lru('a', 1, 0); // touch a → b is now least recent
  lru('c', 1, 0); // evicts b
  assert.equal(lru('a', 1, 0), false, 'a was kept (still empty)');
});

test('clientIpFromHeaders prefers trusted platform headers over X-Forwarded-For', () => {
  assert.equal(
    clientIpFromHeaders(
      new Headers({
        'x-vercel-forwarded-for': '198.51.100.10',
        'cf-connecting-ip': '198.51.100.20',
        'x-forwarded-for': '1.1.1.1, 2.2.2.2',
      })
    ),
    '198.51.100.10'
  );
  assert.equal(
    clientIpFromHeaders(
      new Headers({
        'cf-connecting-ip': ' 198.51.100.20 ',
        'x-forwarded-for': '198.51.100.20, 172.70.0.1',
      })
    ),
    '198.51.100.20'
  );
  assert.equal(
    clientIpFromHeaders(
      new Headers({
        'fly-client-ip': '198.51.100.30',
        'x-forwarded-for': '1.1.1.1, 10.0.0.5',
      })
    ),
    '198.51.100.30'
  );
  assert.equal(
    clientIpFromHeaders(
      new Headers({
        'x-real-ip': ' 4.4.4.4 ',
        'x-forwarded-for': '1.1.1.1, 2.2.2.2',
      })
    ),
    '4.4.4.4'
  );
  assert.equal(
    clientIpFromHeaders(new Headers({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })),
    '2.2.2.2'
  );
  assert.equal(
    clientIpFromHeaders(new Headers({ 'x-forwarded-for': ' 1.1.1.1 , , 3.3.3.3 ,' })),
    '3.3.3.3'
  );
  assert.equal(clientIpFromHeaders(new Headers()), 'unknown');
});
