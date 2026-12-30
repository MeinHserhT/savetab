import { promises as dnsPromises, type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { PassThrough, pipeline, type Readable } from 'node:stream';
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
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** One deadline covering DNS, every redirect hop and the body read. */
  timeoutMs: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** MIME prefixes accepted for 2xx responses, e.g. ['text/html'] or ['application/json']. */
  allowedContentTypes: readonly string[];
  /** Outbound TCP ports permitted per hop (defaults to [80, 443] to prevent public port scanning). */
  allowedPorts?: readonly number[];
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
export const MAX_SAFE_FETCH_BYTES = Math.round(1.5 * 1024 * 1024);
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_ADDRESS_ATTEMPTS = 4;
const SENSITIVE_REDIRECT_HEADERS = new Set([
  'cookie',
  'authorization',
  'proxy-authorization',
]);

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
const DNS_V6_GRACE_MS = 250;

/**
 * Resolves A and AAAA records concurrently without letting a dropped AAAA query stall IPv4.
 * Once IPv4 returns public addresses, AAAA gets a bounded grace window before being cancelled.
 */
export async function resolveHostAddresses(
  resolve4: () => Promise<string[]>,
  resolve6: () => Promise<string[]>,
  cancelV6: () => void,
  graceMs = DNS_V6_GRACE_MS,
  signal?: AbortSignal
): Promise<Array<{ address: string; family: 4 | 6 }>> {
  const v4Promise = resolve4()
    .then((ips) => ips.map((address) => ({ address, family: 4 as const })))
    .catch(() => [] as Array<{ address: string; family: 4 | 6 }>);
  const v6Promise = resolve6()
    .then((ips) => ips.map((address) => ({ address, family: 6 as const })))
    .catch(() => [] as Array<{ address: string; family: 4 | 6 }>);

  const v4 = await v4Promise;
  if (v4.length === 0) {
    const v6 = await v6Promise;
    if (v6.length === 0) throw new SafeFetchError('network');
    return v6;
  }

  // Fail fast if IPv4 already returned a blocked address.
  if (v4.some((entry) => isBlockedAddress(entry.address))) {
    cancelV6();
    return v4;
  }

  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const v6 = await Promise.race([
    v6Promise,
    new Promise<null>((resolve) => {
      if (signal?.aborted) {
        resolve(null);
        return;
      }
      onAbort = () => resolve(null);
      signal?.addEventListener('abort', onAbort, { once: true });
      graceTimer = setTimeout(() => resolve(null), graceMs);
    }),
  ]);
  clearTimeout(graceTimer);
  if (onAbort) signal?.removeEventListener('abort', onAbort);

  if (v6 === null) {
    cancelV6();
    return v4;
  }
  return [...v4, ...v6];
}

/**
 * Uses separate c-ares resolvers for A and AAAA so a stalled AAAA query can be cancelled cleanly
 * without blocking libuv threads. Returns IPv4 before IPv6; IP literals bypass DNS.
 */
const defaultLookup: NonNullable<SafeFetchDeps['lookup']> = async (hostname, signal) => {
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];
  const v4Resolver = new dnsPromises.Resolver({ timeout: DNS_TIMEOUT_MS, tries: 2 });
  const v6Resolver = new dnsPromises.Resolver({ timeout: DNS_TIMEOUT_MS, tries: 2 });
  const cancelAll = () => {
    v4Resolver.cancel();
    v6Resolver.cancel();
  };
  signal?.addEventListener('abort', cancelAll, { once: true });
  try {
    return await resolveHostAddresses(
      () => v4Resolver.resolve4(hostname),
      () => v6Resolver.resolve6(hostname),
      () => v6Resolver.cancel(),
      DNS_V6_GRACE_MS,
      signal
    );
  } finally {
    signal?.removeEventListener('abort', cancelAll);
  }
};

function isZlibHeader(buf: Uint8Array): boolean {
  if (buf.length < 2) return false;
  const b0 = buf[0];
  const b1 = buf[1];
  return (b0 & 0x0f) === 8 && (b0 >> 4) <= 7 && ((b0 << 8) | b1) % 31 === 0;
}

const MAX_DEFLATE_RETRY_BUFFER_BYTES = 64 * 1024;

/**
 * Decompresses `Content-Encoding: deflate` streams, falling back to raw RFC 1951 inflate
 * when the origin omits the 2-byte zlib header or inflate rejects a coincidental header match.
 */
export function createDeflateDecompressor(source: Readable): Readable {
  const output = new PassThrough();
  const buffered: Buffer[] = [];
  let bufferedLen = 0;
  let canRetryRaw = true;
  let activeDecoder: zlib.Inflate | zlib.InflateRaw | null = null;
  let emittedData = false;
  let usingRaw = false;
  let sourceEnded = false;

  const readHeaderBytes = (chunks: readonly Buffer[]): Uint8Array => {
    const header = new Uint8Array(2);
    let filled = 0;
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.length && filled < 2; i += 1) {
        header[filled] = chunk[i];
        filled += 1;
      }
      if (filled === 2) break;
    }
    return header.subarray(0, filled);
  };

  const startDecoder = (raw: boolean, initialChunks: readonly Buffer[]) => {
    usingRaw = raw;
    if (raw) {
      canRetryRaw = false;
    }
    const decoder = raw ? zlib.createInflateRaw() : zlib.createInflate();
    activeDecoder = decoder;

    decoder.on('data', (chunk: Buffer) => {
      emittedData = true;
      canRetryRaw = false;
      buffered.length = 0;
      bufferedLen = 0;
      if (!output.write(chunk)) {
        decoder.pause();
      }
    });
    decoder.on('drain', () => {
      source.resume();
    });
    decoder.on('end', () => {
      output.end();
    });
    decoder.on('error', (err) => {
      if (output.destroyed) return;
      if (!raw && !emittedData && canRetryRaw && buffered.length > 0) {
        const retryChunks = buffered.slice();
        canRetryRaw = false;
        buffered.length = 0;
        bufferedLen = 0;
        decoder.removeAllListeners();
        decoder.on('error', () => {});
        decoder.destroy();
        startDecoder(true, retryChunks);
        return;
      }
      output.destroy(err);
    });

    for (const chunk of initialChunks) {
      if (activeDecoder !== decoder || output.destroyed) return;
      if (!decoder.write(chunk)) {
        source.pause();
      }
    }
    if (sourceEnded && activeDecoder === decoder && !output.destroyed) {
      decoder.end();
    }
  };

  output.on('drain', () => {
    activeDecoder?.resume();
  });
  output.on('close', () => {
    source.destroy();
    activeDecoder?.destroy();
  });

  source.on('data', (chunk: Buffer) => {
    if (output.destroyed) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (buf.length === 0) return;

    if (!activeDecoder) {
      if (bufferedLen + buf.length <= MAX_DEFLATE_RETRY_BUFFER_BYTES) {
        buffered.push(buf);
        bufferedLen += buf.length;
        if (bufferedLen >= 2) {
          const header = readHeaderBytes(buffered);
          const initial = buffered.slice();
          const raw = !isZlibHeader(header);
          if (raw) {
            buffered.length = 0;
            bufferedLen = 0;
          }
          startDecoder(raw, initial);
        }
        return;
      }

      // Exceeded retry buffer before starting decoder: flush buffered + current chunk immediately.
      const pending = [...buffered, buf];
      buffered.length = 0;
      bufferedLen = 0;
      canRetryRaw = false;
      const header = readHeaderBytes(pending);
      startDecoder(!isZlibHeader(header), pending);
      return;
    }

    if (!emittedData && !usingRaw && canRetryRaw) {
      if (bufferedLen + buf.length <= MAX_DEFLATE_RETRY_BUFFER_BYTES) {
        buffered.push(buf);
        bufferedLen += buf.length;
      } else {
        canRetryRaw = false;
        buffered.length = 0;
        bufferedLen = 0;
      }
    }

    if (!activeDecoder.write(buf)) {
      source.pause();
    }
  });

  source.on('end', () => {
    sourceEnded = true;
    if (output.destroyed) return;
    if (!activeDecoder) {
      if (bufferedLen === 0) {
        output.end();
        return;
      }
      const header = readHeaderBytes(buffered);
      const initial = buffered.slice();
      const raw = !isZlibHeader(header);
      if (raw) {
        buffered.length = 0;
        bufferedLen = 0;
      }
      startDecoder(raw, initial);
      return;
    }
    activeDecoder.end();
  });

  source.on('error', (err) => {
    output.destroy(err);
  });

  return output;
}

function decompress(response: http.IncomingMessage): Readable {
  const encoding = String(response.headers['content-encoding'] || '')
    .trim()
    .toLowerCase();
  if (encoding === 'deflate' || encoding === 'x-deflate') {
    return createDeflateDecompressor(response);
  }
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? zlib.createGunzip()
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
        if (request.signal.aborted) {
          response.destroy();
          reject(request.signal.reason ?? new SafeFetchError('timeout'));
          return;
        }
        let bodyStream: Readable | null = null;
        const body: AsyncIterable<Uint8Array> = {
          [Symbol.asyncIterator]() {
            if (!bodyStream) {
              bodyStream = decompress(response);
            }
            return bodyStream[Symbol.asyncIterator]();
          },
        };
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
            bodyStream?.destroy();
            response.destroy();
          },
        });
      }
    );
    outgoing.on('error', reject);
    outgoing.end(request.body);
  });

function matchesContentType(contentType: string, allowed: readonly string[]): boolean {
  if (allowed.includes('*')) return true;
  const mime = contentType.split(';')[0].trim().toLowerCase();
  return Boolean(mime) && allowed.some((prefix) => mime.startsWith(prefix.toLowerCase()));
}

const CHARSET_ALIASES: Record<string, string> = {
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'unicode-1-1-utf-8': 'utf-8',
  shift_jis: 'shift_jis',
  'shift-jis': 'shift_jis',
  sjis: 'shift_jis',
  'x-sjis': 'shift_jis',
  ms_kanji: 'shift_jis',
  csshiftjis: 'shift_jis',
  'windows-31j': 'shift_jis',
  cp932: 'shift_jis',
  'euc-jp': 'euc-jp',
  euc_jp: 'euc-jp',
  'x-euc-jp': 'euc-jp',
  gb18030: 'gb18030',
  gbk: 'gb18030',
  'x-gbk': 'gb18030',
  gb2312: 'gb18030',
  gb_2312: 'gb18030',
  'gb_2312-80': 'gb18030',
  cp936: 'gb18030',
  'euc-kr': 'euc-kr',
  euc_kr: 'euc-kr',
  'ks_c_5601-1987': 'euc-kr',
  ks_c_5601_1987: 'euc-kr',
  ksc5601: 'euc-kr',
  cp949: 'euc-kr',
  'windows-949': 'euc-kr',
  'windows-1252': 'windows-1252',
  cp1252: 'windows-1252',
  'iso-8859-1': 'windows-1252',
  'iso8859-1': 'windows-1252',
  iso88591: 'windows-1252',
  latin1: 'windows-1252',
  'latin-1': 'windows-1252',
  'us-ascii': 'windows-1252',
  ascii: 'windows-1252',
  'windows-1258': 'windows-1258',
  cp1258: 'windows-1258',
  'x-cp1258': 'windows-1258',
  'utf-16le': 'utf-16le',
  'utf-16': 'utf-16le',
  'utf-16be': 'utf-16be',
};

function normalizeCharsetLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim().toLowerCase();
  return CHARSET_ALIASES[cleaned] ?? null;
}

function detectBomCharset(buffer: Uint8Array): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'utf-8';
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return 'utf-16le';
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return 'utf-16be';
  }
  return null;
}

function detectHeaderCharset(contentType: string): string | null {
  const match = contentType.match(/;\s*charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s;]+))/i);
  return normalizeCharsetLabel(match?.[1] ?? match?.[2] ?? match?.[3]);
}

function detectHtmlMetaCharset(buffer: Buffer): string | null {
  const head = buffer.subarray(0, 4096).toString('latin1');
  const metaTags = head.match(/<meta\b(?:[^<>"']|"[^"]*"|'[^']*'){0,1024}>/gi);
  if (!metaTags) return null;

  for (const tag of metaTags) {
    const directCharset = tag.match(
      /\scharset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`/]+))/i
    );
    const normalizedDirect = normalizeCharsetLabel(
      directCharset?.[1] ?? directCharset?.[2] ?? directCharset?.[3]
    );
    if (normalizedDirect) return normalizedDirect;

    const isContentTypeMeta = /\bhttp-equiv\s*=\s*(?:"content-type"|'content-type'|content-type(?=\s|>|\/))/i.test(
      tag
    );
    if (!isContentTypeMeta) continue;
    const contentAttr = tag.match(
      /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
    );
    const contentValue = contentAttr?.[1] ?? contentAttr?.[2] ?? contentAttr?.[3] ?? '';
    const charsetMatch = contentValue.match(/charset\s*=\s*([a-zA-Z0-9._-]+)/i);
    const normalizedMeta = normalizeCharsetLabel(charsetMatch?.[1]);
    if (normalizedMeta) return normalizedMeta;
  }
  return null;
}

/** Decodes response bytes using BOM, Content-Type charset, or HTML meta charset (defaulting to UTF-8). */
export function decodeResponseText(buffer: Buffer, contentType: string): string {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  const isHtml = mime === 'text/html' || mime === 'application/xhtml+xml';
  const encoding =
    detectBomCharset(buffer) ??
    detectHeaderCharset(contentType) ??
    (isHtml ? detectHtmlMetaCharset(buffer) : null) ??
    'utf-8';

  try {
    return new TextDecoder(encoding).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function stripSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(key.toLowerCase())) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function selectCandidateAddresses(
  addresses: Array<{ address: string; family: number }>
): Array<{ address: string; family: 4 | 6 }> {
  const seen = new Set<string>();
  const v4: Array<{ address: string; family: 4 | 6 }> = [];
  const v6: Array<{ address: string; family: 4 | 6 }> = [];

  for (const entry of addresses) {
    if (seen.has(entry.address)) continue;
    seen.add(entry.address);
    if (entry.family === 6) {
      v6.push({ address: entry.address, family: 6 });
    } else {
      v4.push({ address: entry.address, family: 4 });
    }
  }

  // Prefer IPv4 first while reserving one slot for IPv6 fallback when both families exist.
  if (v4.length >= MAX_ADDRESS_ATTEMPTS && v6.length > 0) {
    return [...v4.slice(0, MAX_ADDRESS_ATTEMPTS - 1), v6[0]];
  }
  return [...v4, ...v6].slice(0, MAX_ADDRESS_ATTEMPTS);
}

/**
 * Fetches an http(s) URL with SSRF protection. Non-2xx responses are returned (empty body);
 * failures throw SafeFetchError with a generic code, never upstream error text.
 */
export async function safeFetch(
  input: string | URL,
  options: SafeFetchOptions,
  deps: SafeFetchDeps = {}
): Promise<SafeFetchResult> {
  const lookup = deps.lookup ?? defaultLookup;
  const transport = deps.transport ?? pinnedNodeTransport;
  const method = options.method ?? 'GET';
  const requestedMaxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxBytes = Math.max(
    1,
    Math.min(
      Number.isFinite(requestedMaxBytes) ? Math.floor(requestedMaxBytes) : DEFAULT_MAX_BYTES,
      MAX_SAFE_FETCH_BYTES
    )
  );
  const isRedirectableMethod = method === 'GET' || method === 'HEAD';
  const maxRedirects = isRedirectableMethod ? options.maxRedirects ?? DEFAULT_MAX_REDIRECTS : 0;
  const allowedPorts = new Set<number>(options.allowedPorts ?? [80, 443]);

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

    let hopHeaders: Record<string, string> = { ...(options.headers ?? {}) };

    for (let hop = 0; ; hop += 1) {
      if (
        (current.protocol !== 'http:' && current.protocol !== 'https:') ||
        current.username ||
        current.password
      ) {
        throw new SafeFetchError('invalid_url');
      }

      const effectivePort = current.port
        ? Number(current.port)
        : current.protocol === 'https:'
          ? 443
          : 80;
      if (!Number.isInteger(effectivePort) || !allowedPorts.has(effectivePort)) {
        throw new SafeFetchError('invalid_url');
      }

      const hostname = current.hostname.replace(/^\[|\]$/g, '');
      const addresses = await withDeadline(lookup(hostname, signal));
      // Every answer must be public: a mixed public + private answer is rejected outright.
      if (addresses.length === 0 || addresses.some((entry) => isBlockedAddress(entry.address))) {
        throw new SafeFetchError('blocked_address');
      }

      const candidates = selectCandidateAddresses(addresses);
      let response: TransportResponse | null = null;
      let lastConnectError: unknown = null;
      for (const pinned of candidates) {
        if (signal.aborted) throw new SafeFetchError('timeout');
        try {
          const transportPromise = transport({
            url: current,
            address: pinned.address,
            family: pinned.family,
            method,
            headers: hopHeaders,
            body: options.body,
            signal,
          });
          transportPromise.then(
            (r) => {
              if (signal.aborted) r.cancel();
            },
            () => {}
          );
          response = await withDeadline(transportPromise);
          break;
        } catch (err) {
          if (signal.aborted || (err instanceof SafeFetchError && err.code === 'timeout')) {
            throw new SafeFetchError('timeout');
          }
          lastConnectError = err;
        }
      }
      if (!response) {
        throw lastConnectError ?? new SafeFetchError('network');
      }
      pending = response;

      const location = response.headers.get('location');
      if (REDIRECT_STATUSES.has(response.status) && location) {
        response.cancel();
        pending = null;
        if (!isRedirectableMethod) {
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
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new SafeFetchError('invalid_url');
        }
        if (next.origin !== current.origin) {
          hopHeaders = stripSensitiveHeaders(hopHeaders);
        }
        current = next;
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
      if (method === 'HEAD') {
        response.cancel();
        pending = null;
        return { url: current, status: response.status, ok, contentType, body: '', truncated: false };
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
        body: decodeResponseText(Buffer.concat(chunks, received), contentType),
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
