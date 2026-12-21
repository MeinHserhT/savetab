import { NextResponse } from 'next/server';
import { SITE_URL } from './site-config';

/** Request bodies above this are rejected with 413 before they are parsed. */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

export type JsonBodyResult =
  | { body: Record<string, any>; error?: undefined }
  | { body?: undefined; error: NextResponse };

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function parseOrigin(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

function isTrustedProxyEnv(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.FLY_APP_NAME ||
      process.env.CF_PAGES ||
      process.env.K_SERVICE ||
      process.env.RENDER ||
      process.env.TRUST_CF_CONNECTING_IP ||
      process.env.TRUST_X_REAL_IP ||
      process.env.TRUST_PROXY ||
      process.env.TRUST_FORWARDED_HOST
  );
}

function addOriginsForHost(
  allowed: Set<string>,
  rawHost: string,
  forwardedProto: string | undefined,
  requestUrlProto: string | null
): void {
  if (!rawHost || /[\/\s\\@]/.test(rawHost)) return;

  if (forwardedProto === 'https') {
    const httpsOrigin = parseOrigin(`https://${rawHost}`);
    if (httpsOrigin) allowed.add(httpsOrigin.origin);
  } else if (forwardedProto === 'http') {
    const httpOrigin = parseOrigin(`http://${rawHost}`);
    if (httpOrigin) allowed.add(httpOrigin.origin);
  } else {
    const httpsOrigin = parseOrigin(`https://${rawHost}`);
    if (httpsOrigin) allowed.add(httpsOrigin.origin);
    if (requestUrlProto === 'http:' || process.env.NODE_ENV !== 'production') {
      const httpOrigin = parseOrigin(`http://${rawHost}`);
      if (httpOrigin) allowed.add(httpOrigin.origin);
    }
  }
}

function collectAllowedHostOrigins(request: Request): Set<string> {
  const allowed = new Set<string>();
  const siteOrigin = parseOrigin(SITE_URL);
  if (siteOrigin) allowed.add(siteOrigin.origin);

  const rawHost = request.headers.get('host')?.trim().toLowerCase() ?? '';
  const trustedProxy = isTrustedProxyEnv();
  const forwardedHost = trustedProxy
    ? request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase() ?? ''
    : '';
  let requestUrlProto: string | null = null;
  const parsedRequestUrl = parseOrigin(request.url);
  if (parsedRequestUrl) {
    requestUrlProto = parsedRequestUrl.protocol;
    if (!rawHost && !forwardedHost) {
      allowed.add(parsedRequestUrl.origin);
    }
  }

  const forwardedProto = trustedProxy
    ? request.headers
        .get('x-forwarded-proto')
        ?.split(',')[0]
        ?.trim()
        .toLowerCase()
    : undefined;

  addOriginsForHost(allowed, rawHost, forwardedProto, requestUrlProto);
  if (forwardedHost) {
    addOriginsForHost(allowed, forwardedHost, forwardedProto, requestUrlProto);
  }

  return allowed;
}

/**
 * Guard for browser-invoked API endpoints: permits same-origin browser/PWA fetches,
 * configured SITE_URL, and localhost/127.0.0.1 in non-production while rejecting
 * cross-site requests and headless callers that supply neither a matching Origin nor
 * `Sec-Fetch-Site: same-origin`.
 */
export function isAllowedApiOrigin(request: Request): boolean {
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase() ?? '';
  if (secFetchSite === 'cross-site' || secFetchSite === 'same-site') {
    return false;
  }

  const rawOrigin = request.headers.get('origin');
  if (rawOrigin !== null) {
    const parsedOrigin = parseOrigin(rawOrigin);
    if (!parsedOrigin) return false;

    const allowedOrigins = collectAllowedHostOrigins(request);
    if (allowedOrigins.has(parsedOrigin.origin)) {
      return true;
    }

    if (
      process.env.NODE_ENV !== 'production' &&
      LOCAL_DEV_HOSTS.has(parsedOrigin.hostname.toLowerCase())
    ) {
      return true;
    }

    return false;
  }

  return secFetchSite === 'same-origin';
}

export function forbiddenOrigin(): NextResponse {
  return apiError(403, 'Forbidden origin.');
}

/**
 * Parses a bounded JSON object body (415 non-JSON, forcing CORS preflight; 413 over `maxBytes`; 400 bad/non-object JSON).
 * Checks both Content-Length and streamed byte count to handle chunked transfers; callers narrow field types.
 */
export async function readJsonBody(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<JsonBodyResult> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return { error: apiError(415, 'Expected application/json.') };
  }
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: apiError(413, 'Request body too large.') };
  }

  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (request.body) {
      const reader = request.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          return { error: apiError(413, 'Request body too large.') };
        }
        chunks.push(value);
      }
    }
    const body: unknown = JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
    return body && typeof body === 'object' && !Array.isArray(body)
      ? { body: body as Record<string, any> }
      : { error: apiError(400, 'Invalid JSON body.') };
  } catch {
    return { error: apiError(400, 'Invalid JSON body.') };
  }
}

/** Generic client error; the real cause is only logged server-side. */
export function apiError(status: number, message: string, cause?: unknown): NextResponse {
  if (cause !== undefined) console.error(`[api] ${message}`, cause);
  return NextResponse.json(
    { error: message },
    { status, headers: { 'Cache-Control': 'no-store' } }
  );
}
