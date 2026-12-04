import { NextRequest, NextResponse } from 'next/server';
import { scrapeUrlMetadata, validateAndNormalizeUrl } from '@/lib/scraper';
import { normalizeTranslateTargetLang } from '@/lib/cjk-translate';
import { apiError, readJsonBody } from '@/lib/api-route';
import { clientIpFromHeaders, createTokenBucket, tooManyRequests } from '@/lib/rate-limit';
import { MAX_LINK_URL_LENGTH } from '@/lib/types';

// Per instance (see lib/rate-limit.ts): a burst of 60 scrapes, then 1 per second per IP.
const scrapeLimiter = createTokenBucket({ capacity: 60, refillPerSecond: 1 });

export async function POST(request: NextRequest) {
  try {
    // Checked before the body is read, so abusive clients cost no parsing.
    if (!scrapeLimiter(clientIpFromHeaders(request.headers))) {
      return tooManyRequests();
    }
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const body = parsed.body;
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return NextResponse.json(
        { error: 'URL is required for metadata inspection.' },
        { status: 400 }
      );
    }
    if (rawUrl.length > MAX_LINK_URL_LENGTH) {
      return NextResponse.json({ error: 'URL is too long.' }, { status: 400 });
    }

    try {
      validateAndNormalizeUrl(rawUrl);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid URL format.' },
        { status: 400 }
      );
    }

    const targetLang = normalizeTranslateTargetLang(body.targetLang);
    const metadata = await scrapeUrlMetadata(rawUrl, { targetLang });
    return NextResponse.json({ metadata });
  } catch (error) {
    return apiError(500, 'Scraper inspection failed.', error);
  }
}
