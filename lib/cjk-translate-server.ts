import {
  normalizeCJKDialectPhrases,
  normalizeTranslateTargetLang,
  sanitizeTranslatedTitle,
  shouldTranslateCJKTitle,
  type TranslateTargetLang,
} from './cjk-translate';
import { safeFetch, SafeFetchError } from './safe-fetch';

const DEFAULT_MAX_CACHE_ENTRIES = 1000;
const DEFAULT_MAX_NEGATIVE_ENTRIES = 500;
const DEFAULT_NEGATIVE_CACHE_TTL_MS = 30_000;
const DEFAULT_TRANSLATE_TIMEOUT_MS = 2500;
const BATCH_CONCURRENCY = 4;

export interface CJKTranslatorOptions {
  maxCacheEntries?: number;
  maxNegativeEntries?: number;
  negativeCacheTtlMs?: number;
  fetch?: typeof safeFetch;
  now?: () => number;
}

export function createCJKTranslator(options: CJKTranslatorOptions = {}) {
  const maxCacheEntries = options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
  const maxNegativeEntries = options.maxNegativeEntries ?? DEFAULT_MAX_NEGATIVE_ENTRIES;
  const negativeCacheTtlMs = options.negativeCacheTtlMs ?? DEFAULT_NEGATIVE_CACHE_TTL_MS;
  const fetcher = options.fetch ?? safeFetch;
  const now = options.now ?? (() => Date.now());

  const translationMemoryCache = new Map<string, string>();
  const failedTranslationCache = new Map<string, number>();
  const inFlight = new Map<string, Promise<string>>();

  function getCachedTranslation(key: string): string | undefined {
    const hit = translationMemoryCache.get(key);
    if (hit === undefined) return undefined;
    // Delete and re-insert so Map order tracks LRU recency.
    translationMemoryCache.delete(key);
    translationMemoryCache.set(key, hit);
    return hit;
  }

  function setCachedTranslation(key: string, translated: string): void {
    translationMemoryCache.delete(key);
    if (translationMemoryCache.size >= maxCacheEntries) {
      const oldestKey = translationMemoryCache.keys().next().value;
      if (oldestKey !== undefined) {
        translationMemoryCache.delete(oldestKey);
      }
    }
    translationMemoryCache.set(key, translated);
  }

  function isNegativelyCached(key: string): boolean {
    const expiresAt = failedTranslationCache.get(key);
    if (expiresAt === undefined) return false;
    if (expiresAt > now()) return true;
    failedTranslationCache.delete(key);
    return false;
  }

  function recordNegativeCache(key: string): void {
    failedTranslationCache.delete(key);
    if (failedTranslationCache.size >= maxNegativeEntries) {
      const oldestKey = failedTranslationCache.keys().next().value;
      if (oldestKey !== undefined) {
        failedTranslationCache.delete(oldestKey);
      }
    }
    failedTranslationCache.set(key, now() + negativeCacheTtlMs);
  }

  async function translateViaGoogleGtx(
    rawTitle: string,
    targetLang: TranslateTargetLang,
    timeoutMs = DEFAULT_TRANSLATE_TIMEOUT_MS
  ): Promise<string | null> {
    const preNormalized = normalizeCJKDialectPhrases(rawTitle);
    const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      targetLang
    )}&dt=t&q=${encodeURIComponent(preNormalized)}`;

    try {
      const response = await fetcher(endpoint, {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        timeoutMs,
        allowedContentTypes: ['application/json', 'text/javascript'],
      });

      if (!response.ok) {
        console.warn(
          JSON.stringify({
            event: 'cjk_translate_upstream_error',
            provider: 'google_gtx',
            targetLang,
            status: response.status,
          })
        );
        return null;
      }
      const data = JSON.parse(response.body) as unknown;
      if (!Array.isArray(data) || !Array.isArray(data[0])) return null;

      const segments = data[0] as Array<unknown>;
      const joined = segments
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
        .trim();

      if (!joined) return null;
      return sanitizeTranslatedTitle(joined, rawTitle);
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'cjk_translate_upstream_failed',
          provider: 'google_gtx',
          targetLang,
          reason: error instanceof SafeFetchError ? error.code : 'unexpected_error',
        })
      );
      return null;
    }
  }

  async function translateOne(
    rawTitle: string | null | undefined,
    targetLangRaw: TranslateTargetLang = 'en',
    timeoutMs = DEFAULT_TRANSLATE_TIMEOUT_MS
  ): Promise<string> {
    if (!rawTitle || typeof rawTitle !== 'string') {
      return '';
    }
    const trimmed = rawTitle.trim();
    if (!trimmed || !shouldTranslateCJKTitle(trimmed)) {
      return trimmed;
    }

    const targetLang = normalizeTranslateTargetLang(targetLangRaw);
    const cacheKey = `${targetLang}:${trimmed}`;

    const cached = getCachedTranslation(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    if (isNegativelyCached(cacheKey)) {
      return trimmed;
    }

    const pending = inFlight.get(cacheKey);
    if (pending) {
      return pending;
    }

    const boundedTimeoutMs = Number.isFinite(timeoutMs)
      ? Math.max(100, Math.min(Math.floor(timeoutMs), DEFAULT_TRANSLATE_TIMEOUT_MS))
      : DEFAULT_TRANSLATE_TIMEOUT_MS;
    const isFullBudget = boundedTimeoutMs >= DEFAULT_TRANSLATE_TIMEOUT_MS;

    const task = (async () => {
      const translated = await translateViaGoogleGtx(trimmed, targetLang, boundedTimeoutMs);
      if (translated) {
        failedTranslationCache.delete(cacheKey);
        setCachedTranslation(cacheKey, translated);
        return translated;
      }
      if (isFullBudget) {
        recordNegativeCache(cacheKey);
      }
      return trimmed;
    })();

    if (!isFullBudget) {
      return task;
    }

    inFlight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      if (inFlight.get(cacheKey) === task) {
        inFlight.delete(cacheKey);
      }
    }
  }

  async function translateBatch(
    rawTitles: readonly string[],
    targetLangRaw: TranslateTargetLang = 'en'
  ): Promise<string[]> {
    const targetLang = normalizeTranslateTargetLang(targetLangRaw);
    const results = new Array<string>(rawTitles.length);
    const uniqueToTranslate = new Map<string, number[]>();

    for (let i = 0; i < rawTitles.length; i += 1) {
      const trimmed = typeof rawTitles[i] === 'string' ? rawTitles[i].trim() : '';
      if (!trimmed || !shouldTranslateCJKTitle(trimmed)) {
        results[i] = trimmed;
        continue;
      }
      const indices = uniqueToTranslate.get(trimmed);
      if (indices) {
        indices.push(i);
      } else {
        uniqueToTranslate.set(trimmed, [i]);
      }
    }

    const queue = Array.from(uniqueToTranslate.entries());
    let cursor = 0;
    const workerCount = Math.min(BATCH_CONCURRENCY, queue.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < queue.length) {
        const index = cursor;
        cursor += 1;
        const [title, positions] = queue[index];
        const translated = await translateOne(title, targetLang);
        for (const pos of positions) {
          results[pos] = translated;
        }
      }
    });
    await Promise.all(workers);

    return results;
  }

  return {
    translateCJKTitleIfNeeded: translateOne,
    translateCJKTitlesIfNeeded: translateBatch,
  };
}

const defaultTranslator = createCJKTranslator();

/** Translates a majority-CJK tab title into the requested target language ('vi' or 'en'). */
export async function translateCJKTitleIfNeeded(
  rawTitle: string | null | undefined,
  targetLang: TranslateTargetLang = 'en',
  timeoutMs?: number
): Promise<string> {
  return defaultTranslator.translateCJKTitleIfNeeded(rawTitle, targetLang, timeoutMs);
}

/** Batch-translates up to 20 majority-CJK tab titles with deduplication and bounded concurrency. */
export async function translateCJKTitlesIfNeeded(
  rawTitles: readonly string[],
  targetLang: TranslateTargetLang = 'en'
): Promise<string[]> {
  return defaultTranslator.translateCJKTitlesIfNeeded(rawTitles, targetLang);
}
