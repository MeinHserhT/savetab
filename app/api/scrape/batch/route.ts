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

    if (
      !Array.isArray(body.urls) ||
      body.urls.length === 0 ||
      body.urls.length > MAX_BATCH_URLS
    ) {
      return apiError(
        400,
        `Provide "urls" as an array of 1 to ${MAX_BATCH_URLS} strings.`,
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

    const targetLang = normalizeTranslateTargetLang(body.targetLang);
    const translateCjk =
      typeof body.translateCjk === 'boolean' ? body.translateCjk : true;

    const settled = await Promise.all(
      rawUrls.map(
        async (
          entry
        ): Promise<{ url: string; metadata: ScrapedMetadata | null }> => {
          const trimmed = entry.trim();
          if (!trimmed || trimmed.length > MAX_LINK_URL_LENGTH) {
            return { url: trimmed, metadata: null };
          }
          try {
            const normalized = validateAndNormalizeUrl(trimmed);
            const metadata = await scrapeUrlMetadata(normalized, {
              targetLang,
              translateCjk,
              bypassCache: false,
            });
            return { url: trimmed, metadata };
          } catch {
            return { url: trimmed, metadata: null };
          }
        }
      )
    );

    return NextResponse.json(
      { results: settled },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return apiError(500, 'Batch scraper inspection failed.', error, logCtx);
  }
}
