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

const PLATFORM_IP_HEADERS: ReadonlyArray<{
  header: string;
  isTrusted: () => boolean;
}> = [
  { header: 'x-vercel-forwarded-for', isTrusted: () => Boolean(process.env.VERCEL) },
  { header: 'fly-client-ip', isTrusted: () => Boolean(process.env.FLY_APP_NAME) },
  {
    header: 'cf-connecting-ip',
    isTrusted: () => Boolean(process.env.CF_PAGES || process.env.TRUST_CF_CONNECTING_IP),
  },
];

function extractLastHeaderValue(raw: string | null): string | null {
  if (!raw) return null;
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.at(-1) ?? null;
}

/**
 * Extracts client IP for rate limiting only (never auth). Only trusts platform-specific edge headers
 * when running on that platform so callers cannot spoof them on generic proxy/Docker deployments.
 */
export function clientIpFromHeaders(headers: Headers): string {
  for (const { header, isTrusted } of PLATFORM_IP_HEADERS) {
    if (!isTrusted()) continue;
    const value = extractLastHeaderValue(headers.get(header));
    if (value) return value;
  }
  return (
    extractLastHeaderValue(headers.get('x-forwarded-for')) ??
    extractLastHeaderValue(headers.get('x-real-ip')) ??
    'unknown'
  );
}

export function tooManyRequests(): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests.' },
    { status: 429, headers: { 'Retry-After': '10' } }
  );
}
