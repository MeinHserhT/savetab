import { NextRequest, NextResponse } from 'next/server';
import { scrapeUrlMetadata, validateAndNormalizeUrl } from '@/lib/scraper';
import { normalizeTranslateTargetLang } from '@/lib/cjk-translate';
import {
  apiError,
  forbiddenOrigin,
  isAllowedApiOrigin,
  readJsonBody,
} from '@/lib/api-route';
import { clientIpFromHeaders, createTokenBucket, tooManyRequests } from '@/lib/rate-limit';
import { MAX_LINK_URL_LENGTH } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Per instance (see lib/rate-limit.ts): a burst of 60 scrapes, then 1 per second per IP.
const scrapeLimiter = createTokenBucket({ capacity: 60, refillPerSecond: 1 });

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedApiOrigin(request)) {
      return forbiddenOrigin();
    }
    // Checked before the body is read, so abusive clients cost no parsing.
    if (!scrapeLimiter.consume(clientIpFromHeaders(request.headers))) {
      return tooManyRequests();
    }
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const body = parsed.body;
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return apiError(400, 'URL is required for metadata inspection.');
    }
    if (rawUrl.length > MAX_LINK_URL_LENGTH) {
      return apiError(400, 'URL is too long.');
    }

    let normalizedUrl: URL;
    try {
      normalizedUrl = validateAndNormalizeUrl(rawUrl);
    } catch (err) {
      return apiError(
        400,
        err instanceof Error ? err.message : 'Invalid URL format.'
      );
    }

    const targetLang = normalizeTranslateTargetLang(body.targetLang);
    const translateCjk = typeof body.translateCjk === 'boolean' ? body.translateCjk : true;
    const metadata = await scrapeUrlMetadata(normalizedUrl, { targetLang, translateCjk });
    return NextResponse.json(
      { metadata },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return apiError(500, 'Scraper inspection failed.', error);
  }
}
