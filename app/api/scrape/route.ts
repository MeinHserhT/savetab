import { NextRequest, NextResponse } from 'next/server';
import { scrapeUrlMetadata, validateAndNormalizeUrl } from '@/lib/scraper';
import { normalizeTranslateTargetLang } from '@/lib/cjk-translate';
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

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/scrape';
// Hot-path per-instance token bucket + optional shared Upstash Redis counter across serverless instances.
const scrapeLimiter = createDistributedRateLimiter({
  namespace: 'scrape',
  capacity: 60,
  refillPerSecond: 1,
});

export async function POST(request: NextRequest) {
  const requestId = resolveRequestId(request);
  const logCtx = { requestId, route: ROUTE };

  try {
    if (!isAllowedApiOrigin(request)) {
      return forbiddenOrigin(request, ROUTE);
    }
    // Checked before the body is read, so abusive clients cost no parsing.
    if (!(await scrapeLimiter.consume(clientIpFromHeaders(request.headers)))) {
      return tooManyRequests(logCtx);
    }
    const parsed = await readJsonBody(request, MAX_JSON_BODY_BYTES, logCtx);
    if (parsed.error) return parsed.error;
    const body = parsed.body;
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return apiError(400, 'URL is required for metadata inspection.', undefined, logCtx);
    }
    if (rawUrl.length > MAX_LINK_URL_LENGTH) {
      return apiError(400, 'URL is too long.', undefined, logCtx);
    }

    let normalizedUrl: URL;
    try {
      normalizedUrl = validateAndNormalizeUrl(rawUrl);
    } catch (err) {
      return apiError(
        400,
        err instanceof Error ? err.message : 'Invalid URL format.',
        undefined,
        logCtx
      );
    }

    const targetLang = normalizeTranslateTargetLang(body.targetLang);
    const translateCjk = typeof body.translateCjk === 'boolean' ? body.translateCjk : true;
    const bypassCache = body.bypassCache === true;
    const metadata = await scrapeUrlMetadata(normalizedUrl, {
      targetLang,
      translateCjk,
      bypassCache,
    });
    return NextResponse.json(
      { metadata },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return apiError(500, 'Scraper inspection failed.', error, logCtx);
  }
}
