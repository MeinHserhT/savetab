import { NextRequest, NextResponse } from 'next/server';
import { scrapeUrlMetadata, validateAndNormalizeUrl } from '@/lib/scraper';
import { apiError, readJsonBody } from '@/lib/api-route';

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request);
    if (!body) {
      return apiError(400, 'Invalid JSON body.');
    }
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return NextResponse.json(
        { error: 'URL is required for metadata inspection.' },
        { status: 400 }
      );
    }

    try {
      validateAndNormalizeUrl(rawUrl);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid URL format.' },
        { status: 400 }
      );
    }

    const metadata = await scrapeUrlMetadata(rawUrl);
    return NextResponse.json({ metadata });
  } catch (error) {
    return apiError(500, 'Scraper inspection failed.', error);
  }
}
