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
import { MAX_LINK_URL_LENGTH, ScrapedMetadata } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/scrape/batch';
const MAX_BATCH_URLS = 5;

const batchScrapeLimiter = createDistributedRateLimiter({
  namespace: 'scrape-batch',
  capacity: 20,
  refillPerSecond: 0.4,
});

export async function POST(request: NextRequest) {
  const requestId = resolveRequestId(request);
  const logCtx = { requestId, route: ROUTE };

  try {
    if (!isAllowedApiOrigin(request)) {
      return forbiddenOrigin(request, ROUTE);
    }
    if (
      !(await batchScrapeLimiter.consume(clientIpFromHeaders(request.headers)))
    ) {
      return tooManyRequests(logCtx);
    }

    const parsed = await readJsonBody(request, MAX_JSON_BODY_BYTES, logCtx);
    if (parsed.error) return parsed.error;
    const body = parsed.body;

    if (!Array.isArray(body.urls) || body.urls.length === 0) {
      return apiError(
        400,
        'A non-empty urls array is required.',
        undefined,
        logCtx
      );
    }

    const rawUrls = body.urls
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && entry.length <= MAX_LINK_URL_LENGTH)
      .slice(0, MAX_BATCH_URLS);

    if (rawUrls.length === 0) {
      return apiError(400, 'No valid URLs provided.', undefined, logCtx);
    }

    const targetLang = normalizeTranslateTargetLang(body.targetLang);
    const translateCjk =
      typeof body.translateCjk === 'boolean' ? body.translateCjk : true;
    const bypassCache = body.bypassCache === true;

    const settled = await Promise.all(
      rawUrls.map(async (rawUrl): Promise<{ url: string; metadata: ScrapedMetadata | null }> => {
        try {
          const normalized = validateAndNormalizeUrl(rawUrl);
          const metadata = await scrapeUrlMetadata(normalized, {
            targetLang,
            translateCjk,
            bypassCache,
          });
          return { url: rawUrl, metadata };
        } catch {
          return { url: rawUrl, metadata: null };
        }
      })
    );

    return NextResponse.json(
      { results: settled },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return apiError(500, 'Batch scraper inspection failed.', error, logCtx);
  }
}
