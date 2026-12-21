import { isIP } from 'node:net';
import { NextResponse } from 'next/server';

export interface TokenBucketOptions {
  capacity: number;
  refillPerSecond: number;
  maxKeys?: number;
}

export interface TokenBucket {
  (key: string, cost?: number, now?: number): boolean;
  consume: (key: string, cost?: number, now?: number) => boolean;
}

/**
 * Per-process token bucket keyed by client IP (throttles bursts per instance, not a global quota).
 * Bounds memory to `maxKeys` by evicting the least recently used entry via Map insertion order.
 */
export function createTokenBucket({
  capacity,
  refillPerSecond,
  maxKeys = 5000,
}: TokenBucketOptions): TokenBucket {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const consume = (key: string, cost = 1, now = Date.now()): boolean => {
    const safeCost = Number.isFinite(cost) ? Math.max(1, cost) : 1;
    const prev = buckets.get(key);
    const tokens = prev
      ? Math.min(capacity, prev.tokens + (Math.max(0, now - prev.at) / 1000) * refillPerSecond)
      : capacity;
    buckets.delete(key); // re-insert below → Map order is LRU
    if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value!);
    const ok = tokens >= safeCost;
    buckets.set(key, { tokens: ok ? tokens - safeCost : tokens, at: now });
    return ok;
  };
  return Object.assign(
    (key: string, cost = 1, now = Date.now()): boolean => consume(key, cost, now),
    { consume }
  );
}

const MAX_TRUST_PROXY_HOPS = 10;

const PLATFORM_IP_HEADERS: ReadonlyArray<{
  header: string;
  isTrusted: () => boolean;
}> = [
  { header: 'x-vercel-forwarded-for', isTrusted: () => Boolean(process.env.VERCEL) },
  {
    header: 'cf-connecting-ip',
    isTrusted: () => Boolean(process.env.CF_PAGES || process.env.TRUST_CF_CONNECTING_IP),
  },
  { header: 'fly-client-ip', isTrusted: () => Boolean(process.env.FLY_APP_NAME) },
  {
    header: 'x-real-ip',
    isTrusted: () =>
      Boolean(process.env.VERCEL || process.env.FLY_APP_NAME || process.env.TRUST_X_REAL_IP),
  },
];

function isTrustedForwardedForEnv(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.FLY_APP_NAME ||
      process.env.CF_PAGES ||
      process.env.K_SERVICE ||
      process.env.RENDER ||
      process.env.TRUST_PROXY
  );
}

function parseTrustProxyHops(): number {
  const raw = process.env.TRUST_PROXY_HOPS?.trim();
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_TRUST_PROXY_HOPS);
}

function extractHeaderValueFromRight(raw: string | null, hops: number): string | null {
  if (!raw) return null;
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  return parts.length >= hops ? (parts.at(-hops) ?? null) : (parts[0] ?? null);
}

function normalizeClientIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx <= 1) return null;
    const rest = trimmed.slice(closeIdx + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return null;
    const ipv6 = trimmed.slice(1, closeIdx);
    return isIP(ipv6) === 6 ? ipv6.toLowerCase() : null;
  }

  if (isIP(trimmed) !== 0) return trimmed.toLowerCase();

  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx > 0 && trimmed.indexOf(':') === colonIdx) {
    const host = trimmed.slice(0, colonIdx);
    const port = trimmed.slice(colonIdx + 1);
    if (/^\d{1,5}$/.test(port) && isIP(host) === 4) {
      return host;
    }
  }

  return null;
}

/**
 * Extracts client IP for rate limiting only (never auth). Only trusts platform-specific or
 * forwarded headers when running behind a known/configured trusted proxy, and validates IPs
 * via `node:net` `isIP` so forged headers cannot bypass limits or evict the LRU bucket map.
 */
export function clientIpFromHeaders(headers: Headers): string {
  for (const { header, isTrusted } of PLATFORM_IP_HEADERS) {
    if (!isTrusted()) continue;
    const candidate = normalizeClientIp(extractHeaderValueFromRight(headers.get(header), 1));
    if (candidate) return candidate;
  }
  if (isTrustedForwardedForEnv()) {
    const hops = parseTrustProxyHops();
    const candidate = normalizeClientIp(
      extractHeaderValueFromRight(headers.get('x-forwarded-for'), hops)
    );
    if (candidate) return candidate;
  }
  return 'unknown';
}

export function tooManyRequests(): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests.' },
    { status: 429, headers: { 'Retry-After': '10', 'Cache-Control': 'no-store' } }
  );
}
