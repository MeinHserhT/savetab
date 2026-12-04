import { NextResponse } from 'next/server';

export interface TokenBucketOptions {
  capacity: number;
  refillPerSecond: number;
  maxKeys?: number;
}

/**
 * Per-process token bucket keyed by client IP (throttles bursts per instance, not a global quota).
 * Bounds memory to `maxKeys` by evicting the least recently used entry via Map insertion order.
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

const TRUSTED_PLATFORM_IP_HEADERS = [
  'x-vercel-forwarded-for',
  'cf-connecting-ip',
  'fly-client-ip',
  'x-real-ip',
] as const;

function extractLastHeaderValue(raw: string | null): string | null {
  if (!raw) return null;
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.at(-1) ?? null;
}

/**
 * Extracts client IP for rate limiting only (never auth), preferring single-value platform headers
 * over `x-forwarded-for` so multi-hop proxies do not collapse all callers into one edge bucket.
 */
export function clientIpFromHeaders(headers: Headers): string {
  for (const name of TRUSTED_PLATFORM_IP_HEADERS) {
    const value = extractLastHeaderValue(headers.get(name));
    if (value) return value;
  }
  return extractLastHeaderValue(headers.get('x-forwarded-for')) ?? 'unknown';
}

export function tooManyRequests(): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests.' },
    { status: 429, headers: { 'Retry-After': '10' } }
  );
}
