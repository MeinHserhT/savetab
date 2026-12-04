import { NextRequest, NextResponse } from 'next/server';
import {
  MAX_TRANSLATE_BATCH_SIZE,
  normalizeTranslateTargetLang,
} from '@/lib/cjk-translate';
import {
  translateCJKTitleIfNeeded,
  translateCJKTitlesIfNeeded,
} from '@/lib/cjk-translate-server';
import { apiError, readJsonBody } from '@/lib/api-route';
import { clientIpFromHeaders, createTokenBucket, tooManyRequests } from '@/lib/rate-limit';
import { MAX_LINK_TITLE_LENGTH } from '@/lib/types';

// Per instance (see lib/rate-limit.ts): cached titles answer fast, so allow a board-load burst.
const translateLimiter = createTokenBucket({ capacity: 120, refillPerSecond: 2 });

export async function POST(request: NextRequest) {
  try {
    if (!translateLimiter(clientIpFromHeaders(request.headers))) {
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
        if (item.length > MAX_LINK_TITLE_LENGTH) {
          return apiError(400, 'Title is too long.');
        }
      }
      const translatedTitles = await translateCJKTitlesIfNeeded(titles, targetLang);
      return NextResponse.json({ translatedTitles });
    }

    if (typeof title !== 'string') {
      return apiError(400, 'Provide "title" (string) or "titles" (string[]).');
    }
    // Rejected, not truncated: the caller compares the result with the stored title.
    if (title.length > MAX_LINK_TITLE_LENGTH) {
      return apiError(400, 'Title is too long.');
    }
    const translatedTitle = await translateCJKTitleIfNeeded(title, targetLang);
    return NextResponse.json({ translatedTitle });
  } catch (error) {
    return apiError(500, 'Failed to translate CJK tab titles.', error);
  }
}
