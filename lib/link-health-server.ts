import {
  safeFetch,
  SafeFetchError,
  type SafeFetchDeps,
  type SafeFetchResult,
} from './safe-fetch';
import {
  classifyHttpHealthStatus,
  type LinkHealthErrorCode,
  type LinkHealthProbeResult,
} from './workspace-hygiene';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PROBE_HEADERS: Record<string, string> = {
  'User-Agent': BROWSER_USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
};

// Many origins reject HEAD with 400/403/405/501 even when the page loads fine over GET.
const HEAD_FALLBACK_STATUSES = new Set([400, 403, 405, 501]);

const HEAD_TIMEOUT_MS = 5500;
const GET_FALLBACK_TIMEOUT_MS = 5000;
const MAX_PROBE_REDIRECTS = 5;

function mapSafeFetchErrorCode(error: unknown): LinkHealthErrorCode {
  if (error instanceof SafeFetchError) {
    if (error.code === 'timeout') return 'timeout';
    if (error.code === 'too_many_redirects') return 'too_many_redirects';
    if (error.code === 'blocked_address' || error.code === 'invalid_url') {
      return 'blocked';
    }
  }
  return 'network';
}

function toProbeResult(
  initialUrl: string,
  response: SafeFetchResult
): LinkHealthProbeResult {
  const { kind, finalUrl } = classifyHttpHealthStatus(
    response.status,
    initialUrl,
    response.url.toString()
  );
  return {
    url: initialUrl,
    kind,
    httpStatus: response.status,
    finalUrl,
  };
}

/**
 * Performs a lightweight SSRF-safe health probe for a single URL:
 * tries HEAD first (zero body bytes), falling back to a 1-byte GET when the origin rejects HEAD.
 */
export async function probeUrlHealth(
  normalizedUrl: URL,
  deps: SafeFetchDeps = {}
): Promise<LinkHealthProbeResult> {
  const initialUrl = normalizedUrl.toString();

  let headResponse: SafeFetchResult;
  try {
    headResponse = await safeFetch(
      normalizedUrl,
      {
        method: 'HEAD',
        headers: PROBE_HEADERS,
        timeoutMs: HEAD_TIMEOUT_MS,
        maxRedirects: MAX_PROBE_REDIRECTS,
        allowedContentTypes: ['*'],
      },
      deps
    );
  } catch (error) {
    return {
      url: initialUrl,
      kind: 'unreachable',
      httpStatus: null,
      finalUrl: null,
      errorCode: mapSafeFetchErrorCode(error),
    };
  }

  if (!HEAD_FALLBACK_STATUSES.has(headResponse.status)) {
    return toProbeResult(initialUrl, headResponse);
  }

  try {
    const getResponse = await safeFetch(
      normalizedUrl,
      {
        method: 'GET',
        headers: PROBE_HEADERS,
        timeoutMs: GET_FALLBACK_TIMEOUT_MS,
        maxBytes: 1,
        maxRedirects: MAX_PROBE_REDIRECTS,
        allowedContentTypes: ['*'],
      },
      deps
    );
    return toProbeResult(initialUrl, getResponse);
  } catch {
    return toProbeResult(initialUrl, headResponse);
  }
}
