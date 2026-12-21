import { NextRequest, NextResponse } from 'next/server';
import {
  MAX_TRANSLATE_BATCH_SIZE,
  normalizeTranslateTargetLang,
} from '@/lib/cjk-translate';
import {
  translateCJKTitleIfNeeded,
  translateCJKTitlesIfNeeded,
} from '@/lib/cjk-translate-server';
import {
  apiError,
  forbiddenOrigin,
  isAllowedApiOrigin,
  readJsonBody,
} from '@/lib/api-route';
import { clientIpFromHeaders, createTokenBucket, tooManyRequests } from '@/lib/rate-limit';
import { MAX_LINK_TITLE_LENGTH } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Per instance (see lib/rate-limit.ts): 60 title-tokens burst (3 full 20-card batches), 3/sec refill.
const translateLimiter = createTokenBucket({ capacity: 60, refillPerSecond: 3 });

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedApiOrigin(request)) {
      return forbiddenOrigin();
    }
    const clientIp = clientIpFromHeaders(request.headers);
    // Charge 1 token before reading body so flooded clients cost no parsing.
    if (!translateLimiter.consume(clientIp, 1)) {
      return tooManyRequests();
    }
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const { title, titles, targetLang: rawTargetLang } = parsed.body;
    const targetLang = normalizeTranslateTargetLang(rawTargetLang);

    if (titles !== undefined) {
      if (
        !Array.isArray(titles) ||
        titles.length === 0 ||
        titles.length > MAX_TRANSLATE_BATCH_SIZE
      ) {
        return apiError(400, `Provide "titles" as an array of 1 to ${MAX_TRANSLATE_BATCH_SIZE} strings.`);
      }
      for (const item of titles) {
        if (typeof item !== 'string') {
          return apiError(400, 'Every item in "titles" must be a string.');
        }
        // Rejected, not truncated: the caller compares each result with the stored title.
        if (Buffer.byteLength(item, 'utf8') > MAX_LINK_TITLE_LENGTH) {
          return apiError(400, 'Title is too long.');
        }
      }
      // Charge remaining batch tokens (total cost = titles.length) to prevent 20x burst amplification.
      const extraCost = Math.min(titles.length, MAX_TRANSLATE_BATCH_SIZE) - 1;
      if (extraCost > 0 && !translateLimiter.consume(clientIp, extraCost)) {
        return tooManyRequests();
      }
      const translatedTitles = await translateCJKTitlesIfNeeded(titles, targetLang);
      return NextResponse.json(
        { translatedTitles },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (typeof title !== 'string') {
      return apiError(400, 'Provide "title" (string) or "titles" (string[]).');
    }
    // Rejected, not truncated: the caller compares the result with the stored title.
    if (Buffer.byteLength(title, 'utf8') > MAX_LINK_TITLE_LENGTH) {
      return apiError(400, 'Title is too long.');
    }
    const translatedTitle = await translateCJKTitleIfNeeded(title, targetLang);
    return NextResponse.json(
      { translatedTitle },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return apiError(500, 'Failed to translate CJK tab titles.', error);
  }
}
