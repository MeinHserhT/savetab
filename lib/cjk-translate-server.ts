import {
  containsCJK,
  normalizeCJKDialectPhrases,
  sanitizeTranslatedTitle,
} from './cjk-translate';
import { safeFetch } from './safe-fetch';

const translationMemoryCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 1000;

function setCachedTranslation(original: string, translated: string): void {
  if (translationMemoryCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = translationMemoryCache.keys().next().value;
    if (firstKey !== undefined) {
      translationMemoryCache.delete(firstKey);
    }
  }
  translationMemoryCache.set(original, translated);
}

async function translateViaGoogleGtxFallback(
  rawTitle: string,
  timeoutMs = 3500
): Promise<string | null> {
  const preNormalized = normalizeCJKDialectPhrases(rawTitle);
  const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(
    preNormalized
  )}`;

  try {
    const response = await safeFetch(endpoint, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      timeoutMs,
      allowedContentTypes: ['application/json', 'text/javascript'],
    });

    if (!response.ok) return null;
    const data = JSON.parse(response.body) as unknown;
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;

    const segments = data[0] as Array<unknown>;
    const joined = segments
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();

    if (!joined) return null;
    return sanitizeTranslatedTitle(joined, rawTitle);
  } catch {
    return null;
  }
}

/**
 * Translates a single tab title if it contains Chinese, Korean, or Japanese into English.
 */
export async function translateCJKTitleIfNeeded(
  rawTitle: string | null | undefined
): Promise<string> {
  if (!rawTitle || typeof rawTitle !== 'string') {
    return '';
  }
  const trimmed = rawTitle.trim();
  if (!trimmed || !containsCJK(trimmed)) {
    return trimmed;
  }

  const cached = translationMemoryCache.get(trimmed);
  if (cached) {
    return cached;
  }

  const fallback = await translateViaGoogleGtxFallback(trimmed, 2500);
  if (fallback) {
    setCachedTranslation(trimmed, fallback);
    return fallback;
  }

  return trimmed;
}
