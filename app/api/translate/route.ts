import { NextRequest, NextResponse } from 'next/server';
import { translateCJKTitleIfNeeded } from '@/lib/cjk-translate-server';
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
    const { title } = parsed.body;
    if (typeof title !== 'string') {
      return apiError(400, 'Provide "title" (string).');
    }
    // Rejected, not truncated: the caller compares the result with the stored title.
    if (title.length > MAX_LINK_TITLE_LENGTH) {
      return apiError(400, 'Title is too long.');
    }
    const translatedTitle = await translateCJKTitleIfNeeded(title);
    return NextResponse.json({ translatedTitle });
  } catch (error) {
    return apiError(500, 'Failed to translate CJK tab titles.', error);
  }
}
