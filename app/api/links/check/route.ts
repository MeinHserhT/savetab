import { NextRequest, NextResponse } from 'next/server';
import { validateAndNormalizeUrl } from '@/lib/scraper';
import { probeUrlHealth } from '@/lib/link-health-server';
import {
  apiError,
  forbiddenOrigin,
  isAllowedApiOrigin,
  MAX_JSON_BODY_BYTES,
  readJsonBody,
  resolveRequestId,
} from '@/lib/api-route';
import {
  clientIpFromHeaders,
  createDistributedRateLimiter,
  tooManyRequests,
} from '@/lib/rate-limit';
import { MAX_LINK_URL_LENGTH } from '@/lib/types';
import type { LinkHealthProbeResult } from '@/lib/workspace-hygiene';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/links/check';
const MAX_HEALTH_CHECK_URLS = 10;
const MAX_INTERNAL_CONCURRENCY = 5;

const linkHealthLimiter = createDistributedRateLimiter({
  namespace: 'link-health',
  capacity: 30,
  refillPerSecond: 1,
});

export async function POST(request: NextRequest) {
  const requestId = resolveRequestId(request);
  const logCtx = { requestId, route: ROUTE };

  try {
    if (!isAllowedApiOrigin(request)) {
      return forbiddenOrigin(request, ROUTE);
    }
    if (
      !(await linkHealthLimiter.consume(clientIpFromHeaders(request.headers)))
    ) {
      return tooManyRequests(logCtx);
    }

    const parsed = await readJsonBody(request, MAX_JSON_BODY_BYTES, logCtx);
    if (parsed.error) return parsed.error;
    const body = parsed.body;

    if (
      !Array.isArray(body.urls) ||
      body.urls.length === 0 ||
      body.urls.length > MAX_HEALTH_CHECK_URLS
    ) {
      return apiError(
        400,
        `Provide "urls" as an array of 1 to ${MAX_HEALTH_CHECK_URLS} strings.`,
        undefined,
        logCtx
      );
    }

    if (!body.urls.every((u): u is string => typeof u === 'string')) {
      return apiError(
        400,
        'Every item in "urls" must be a string.',
        undefined,
        logCtx
      );
    }

    const rawUrls: string[] = body.urls;
    const results: LinkHealthProbeResult[] = new Array(rawUrls.length);
    let cursor = 0;

    const worker = async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= rawUrls.length) break;

        const trimmed = rawUrls[index].trim();
        if (!trimmed || trimmed.length > MAX_LINK_URL_LENGTH) {
          results[index] = {
            url: trimmed,
            kind: 'unreachable',
            httpStatus: null,
            finalUrl: null,
            errorCode: 'blocked',
          };
          continue;
        }

        let normalized: URL;
        try {
          normalized = validateAndNormalizeUrl(trimmed);
        } catch {
          results[index] = {
            url: trimmed,
            kind: 'unreachable',
            httpStatus: null,
            finalUrl: null,
            errorCode: 'blocked',
          };
          continue;
        }

        const probe = await probeUrlHealth(normalized);
        // Preserve caller-supplied URL key so clients can match results directly.
        results[index] = { ...probe, url: trimmed };
      }
    };

    const workerCount = Math.min(MAX_INTERNAL_CONCURRENCY, rawUrls.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return NextResponse.json(
      { results },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return apiError(500, 'Link health check failed.', error, logCtx);
  }
}
