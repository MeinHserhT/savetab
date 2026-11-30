import { promises as dnsPromises, type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline, type Readable } from 'node:stream';
import zlib from 'node:zlib';

/**
 * Server-only outbound HTTP guard (SSRF): every hop is DNS-resolved, every resolved address must be
 * public, and the connection is pinned to the validated address so a rebinding DNS cannot swap it.
 */

export type SafeFetchErrorCode =
  | 'invalid_url'
  | 'blocked_address'
  | 'too_many_redirects'
  | 'timeout'
  | 'content_type'
  | 'network';

export class SafeFetchError extends Error {
  constructor(readonly code: SafeFetchErrorCode) {
    super(code);
    this.name = 'SafeFetchError';
  }
}

export interface SafeFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** One deadline covering DNS, every redirect hop and the body read. */
  timeoutMs: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** MIME prefixes accepted for 2xx responses, e.g. ['text/html'] or ['application/json']. */
  allowedContentTypes: readonly string[];
}

export interface SafeFetchResult {
  url: URL;
  status: number;
  ok: boolean;
  contentType: string;
  body: string;
  truncated: boolean;
}

export interface TransportRequest {
  url: URL;
  address: string;
  family: 4 | 6;
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}

export interface TransportResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: AsyncIterable<Uint8Array>;
  cancel(): void;
}

export interface SafeFetchDeps {
  lookup?: (
    hostname: string,
    signal?: AbortSignal
  ) => Promise<Array<{ address: string; family: number }>>;
  transport?: (request: TransportRequest) => Promise<TransportResponse>;
}

const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const blockedIpv4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedIpv4.addSubnet(network, prefix, 'ipv4');
}

// IPv6 is an allowlist: only global unicast 2000::/3. That rejects ::, ::1, IPv4-compatible/mapped,
// NAT64 (64:ff9b::/96), ULA, link-local and multicast in one rule.
const globalUnicastIpv6 = new BlockList();
globalUnicastIpv6.addSubnet('2000::', 3, 'ipv6');
const blockedGlobalIpv6 = new BlockList();
blockedGlobalIpv6.addSubnet('2001::', 32, 'ipv6'); // Teredo (embeds an IPv4)
blockedGlobalIpv6.addSubnet('2001:db8::', 32, 'ipv6'); // documentation
blockedGlobalIpv6.addSubnet('2002::', 16, 'ipv6'); // 6to4 (embeds an IPv4)

/** True when the address must never be contacted (private, loopback, link-local, metadata, …, or not an IP). */
export function isBlockedAddress(address: string): boolean {
  try {
    const family = isIP(address);
    if (family === 4) return blockedIpv4.check(address, 'ipv4');
    if (family === 6) {
      return (
        !globalUnicastIpv6.check(address, 'ipv6') ||
        blockedGlobalIpv6.check(address, 'ipv6')
      );
    }
  } catch {
    // Malformed / zone-scoped addresses fall through to blocked.
  }
  return true;
}

const DNS_TIMEOUT_MS = 1500;

/**
 * c-ares resolver (not getaddrinfo/`dns.lookup`): no libuv threadpool slot is held by a stalled
 * lookup, each query has its own timeout, and the deadline really cancels it. IPv4 answers come
 * first, so the pinned address is IPv4 when one exists. IP literals resolve without a query.
 */
const defaultLookup: NonNullable<SafeFetchDeps['lookup']> = async (hostname, signal) => {
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];
  const resolver = new dnsPromises.Resolver({ timeout: DNS_TIMEOUT_MS, tries: 2 });
  const cancel = () => resolver.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const [v4, v6] = await Promise.allSettled([
      resolver.resolve4(hostname),
      resolver.resolve6(hostname),
    ]);
    const addresses = [
      ...(v4.status === 'fulfilled' ? v4.value.map((address) => ({ address, family: 4 })) : []),
      ...(v6.status === 'fulfilled' ? v6.value.map((address) => ({ address, family: 6 })) : []),
    ];
    if (addresses.length === 0) throw new SafeFetchError('network');
    return addresses;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
};

function decompress(
  response: http.IncomingMessage
): Readable {
  const encoding = String(response.headers['content-encoding'] || '')
    .trim()
    .toLowerCase();
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? zlib.createGunzip()
      : encoding === 'deflate'
        ? zlib.createInflate()
        : encoding === 'br'
          ? zlib.createBrotliDecompress()
          : null;
  return decoder ? pipeline(response, decoder, () => {}) : response;
}

/** node:http(s) transport whose DNS lookup only ever returns the already-validated address. */
const pinnedNodeTransport: NonNullable<SafeFetchDeps['transport']> = (request) =>
  new Promise((resolve, reject) => {
    const client = request.url.protocol === 'https:' ? https : http;
    const lookup = (
      _hostname: string,
      options: LookupOptions,
      callback: (
        err: NodeJS.ErrnoException | null,
        address: string | LookupAddress[],
        family?: number
      ) => void
    ) => {
      // Node >= 20 autoSelectFamily asks for { all: true }.
      if (options?.all) {
        callback(null, [{ address: request.address, family: request.family }]);
      } else {
        callback(null, request.address, request.family);
      }
    };
    const outgoing = client.request(
      request.url,
      {
        method: request.method,
        headers: { ...request.headers, 'Accept-Encoding': 'gzip, deflate, br' },
        signal: request.signal,
        lookup,
        agent: false,
      },
      (response) => {
        const body = decompress(response);
        resolve({
          status: response.statusCode ?? 0,
          headers: {
            get(name) {
              const value = response.headers[name.toLowerCase()];
              if (value === undefined) return null;
              return Array.isArray(value) ? value.join(', ') : String(value);
            },
          },
          body,
          cancel() {
            body.destroy();
            response.destroy();
          },
        });
      }
    );
    outgoing.on('error', reject);
    outgoing.end(request.body);
  });

function matchesContentType(contentType: string, allowed: readonly string[]): boolean {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  return Boolean(mime) && allowed.some((prefix) => mime.startsWith(prefix.toLowerCase()));
}

/**
 * Fetches an http(s) URL with SSRF protection. Non-2xx responses are returned (empty body);
 * failures throw SafeFetchError with a generic code — never upstream error text.
 */
export async function safeFetch(
  input: string | URL,
  options: SafeFetchOptions,
  deps: SafeFetchDeps = {}
): Promise<SafeFetchResult> {
  const lookup = deps.lookup ?? defaultLookup;
  const transport = deps.transport ?? pinnedNodeTransport;
  const method = options.method ?? 'GET';
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = method === 'GET' ? options.maxRedirects ?? DEFAULT_MAX_REDIRECTS : 0;

  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new SafeFetchError('timeout')), {
      once: true,
    });
  });
  aborted.catch(() => {});
  // Every await races the deadline, so a stalled DNS answer or body stream cannot outlive it.
  const withDeadline = <T>(promise: Promise<T>) => Promise.race([promise, aborted]);

  let pending: TransportResponse | null = null;
  try {
    let current: URL;
    try {
      current = new URL(input);
    } catch {
      throw new SafeFetchError('invalid_url');
    }

    for (let hop = 0; ; hop += 1) {
      if (
        (current.protocol !== 'http:' && current.protocol !== 'https:') ||
        current.username ||
        current.password
      ) {
        throw new SafeFetchError('invalid_url');
      }

      const hostname = current.hostname.replace(/^\[|\]$/g, '');
      const addresses = await withDeadline(lookup(hostname, signal));
      // Every answer must be public: a mixed public + private answer is rejected outright.
      if (addresses.length === 0 || addresses.some((entry) => isBlockedAddress(entry.address))) {
        throw new SafeFetchError('blocked_address');
      }
      const pinned = addresses[0];

      const response: TransportResponse = await withDeadline(
        transport({
          url: current,
          address: pinned.address,
          family: pinned.family === 6 ? 6 : 4,
          method,
          headers: options.headers ?? {},
          body: options.body,
          signal,
        })
      );
      pending = response;

      const location = response.headers.get('location');
      if (REDIRECT_STATUSES.has(response.status) && location) {
        response.cancel();
        pending = null;
        if (method !== 'GET') {
          return {
            url: current,
            status: response.status,
            ok: false,
            contentType: '',
            body: '',
            truncated: false,
          };
        }
        if (hop >= maxRedirects) throw new SafeFetchError('too_many_redirects');
        try {
          current = new URL(location, current);
        } catch {
          throw new SafeFetchError('invalid_url');
        }
        continue;
      }

      const contentType = response.headers.get('content-type') ?? '';
      const ok = response.status >= 200 && response.status < 300;
      if (!ok) {
        response.cancel();
        pending = null;
        return { url: current, status: response.status, ok, contentType, body: '', truncated: false };
      }
      if (!matchesContentType(contentType, options.allowedContentTypes)) {
        throw new SafeFetchError('content_type');
      }

      const chunks: Uint8Array[] = [];
      let received = 0;
      let truncated = false;
      const iterator = response.body[Symbol.asyncIterator]();
      while (true) {
        const step = await withDeadline(iterator.next());
        if (step.done) break;
        const chunk = step.value;
        if (received + chunk.byteLength > maxBytes) {
          chunks.push(chunk.subarray(0, maxBytes - received));
          received = maxBytes;
          truncated = true;
          break;
        }
        chunks.push(chunk);
        received += chunk.byteLength;
      }
      if (truncated) response.cancel();
      pending = null;

      return {
        url: current,
        status: response.status,
        ok,
        contentType,
        body: new TextDecoder('utf-8').decode(Buffer.concat(chunks, received)),
        truncated,
      };
    }
  } catch (error) {
    pending?.cancel();
    if (error instanceof SafeFetchError) throw error;
    throw new SafeFetchError(signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
}
