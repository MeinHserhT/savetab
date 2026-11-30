import { NextResponse } from 'next/server';

export interface TokenBucketOptions {
  capacity: number;
  refillPerSecond: number;
  maxKeys?: number;
}

/**
 * In-memory, per-process token bucket keyed by client IP. Each server instance / serverless
 * isolate has its own buckets (cold starts reset them, parallel instances multiply the limit),
 * so this throttles bursts from one client; it is not a global quota.
 * At most `maxKeys` buckets are kept; the least recently used one is evicted (Map order).
 */
export function createTokenBucket({ capacity, refillPerSecond, maxKeys = 5000 }: TokenBucketOptions) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return function take(key: string, cost = 1, now = Date.now()): boolean {
    const prev = buckets.get(key);
    const tokens = prev
      ? Math.min(capacity, prev.tokens + (Math.max(0, now - prev.at) / 1000) * refillPerSecond)
      : capacity;
    buckets.delete(key); // re-insert below → Map order is LRU
    if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value!);
    const ok = tokens >= cost;
    buckets.set(key, { tokens: ok ? tokens - cost : tokens, at: now });
    return ok;
  };
}

/**
 * Client IP for rate limiting only (never for authentication). Uses the RIGHTMOST
 * `x-forwarded-for` entry: Vercel overwrites XFF with the client IP, Cloud Run / Render append
 * the real client IP after whatever the client sent, so earlier entries are spoofable. Behind an
 * extra load balancer the rightmost entry is the LB (all clients share one bucket); on a bare
 * `next start` without a proxy the header is client-controlled.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return forwarded?.at(-1) || headers.get('x-real-ip')?.trim() || 'unknown';
}

/** 429 response shared by the rate-limited API routes. */
export function tooManyRequests(): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests.' },
    { status: 429, headers: { 'Retry-After': '10' } }
  );
}
