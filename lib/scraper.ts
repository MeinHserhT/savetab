import { isIP } from 'node:net';
import {
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
  ScrapedMetadata,
} from './types';
import {
  normalizeTranslateTargetLang,
  shouldTranslateCJKTitle,
  type TranslateTargetLang,
} from './cjk-translate';
import { translateCJKTitleIfNeeded } from './cjk-translate-server';
import {
  decodeHtmlEntities,
  extractYouTubeVideoIdFromUrl,
  isPlaceholderLikeTitle,
  parseHttpUrl,
  truncateUtf8,
} from './kanban-rules';
import {
  MAX_SAFE_FETCH_BYTES,
  safeFetch,
  SafeFetchError,
  type SafeFetchDeps,
} from './safe-fetch';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HTML_CONTENT_TYPES = ['text/html', 'application/xhtml+xml'];
const JSON_CONTENT_TYPES = ['application/json', 'text/javascript'];
const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

// Disjoint branches prevent ReDoS; 4096-step bound guards against unclosed malformed tags.
const META_TAG_REGEX = /<meta\b(?:[^<>"']|"[^"]*"|'[^']*'){0,4096}>/gi;
const LINK_TAG_REGEX = /<link\b(?:[^<>"']|"[^"]*"|'[^']*'){0,4096}>/gi;
const HTML_ATTR_REGEX =
  /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

function parseTagAttributes(tagText: string): Map<string, string> {
  const attrs = new Map<string, string>();
  HTML_ATTR_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_ATTR_REGEX.exec(tagText)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (!attrs.has(name)) {
      attrs.set(name, value);
    }
  }
  return attrs;
}

function clampText(text: string, maxBytes: number): string {
  const trimmed = text.trim();
  return truncateUtf8(trimmed, maxBytes).trim();
}

function buildFallbackFavicon(baseUrl: URL): string {
  if (baseUrl.protocol !== 'https:') return '';
  const candidate = `${baseUrl.origin}/favicon.ico`;
  return candidate.length <= MAX_LINK_URL_LENGTH ? candidate : '';
}

export function validateAndNormalizeUrl(rawInput: string): URL {
  const parsed = parseHttpUrl(rawInput);
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!parsed.hostname || (!parsed.hostname.includes('.') && isIP(bareHost) !== 6)) {
    throw new Error('Please enter a valid domain name.');
  }
  return parsed;
}

const HTML_AND_PDF_CONTENT_TYPES = [
  'text/html',
  'application/xhtml+xml',
  'application/pdf',
];

function stripDelimitedBlocksLinear(
  input: string,
  openToken: string,
  closeToken: string,
  requireTagBoundary = false
): string {
  if (!input) return input;
  const lower = input.toLowerCase();
  const openLen = openToken.length;
  const closeLen = closeToken.length;
  let pos = 0;
  let out = '';
  let changed = false;

  while (pos < input.length) {
    const start = lower.indexOf(openToken, pos);
    if (start === -1) {
      if (!changed) return input;
      out += input.slice(pos);
      break;
    }
    if (requireTagBoundary) {
      const nextCh = lower[start + openLen];
      if (
        nextCh !== undefined &&
        nextCh !== '>' &&
        nextCh !== '/' &&
        nextCh !== ' ' &&
        nextCh !== '\t' &&
        nextCh !== '\n' &&
        nextCh !== '\r' &&
        nextCh !== '\f'
      ) {
        if (changed) out += input.slice(pos, start + openLen);
        pos = start + openLen;
        continue;
      }
    }
    changed = true;
    out += input.slice(pos, start);
    const close = lower.indexOf(closeToken, start + openLen);
    if (close === -1) {
      break;
    }
    const closeEnd =
      closeToken === '</script'
        ? lower.indexOf('>', close + closeLen)
        : close + closeLen - 1;
    pos = closeEnd === -1 ? input.length : closeEnd + 1;
    out += ' ';
  }
  return out;
}

function stripHtmlCommentsAndScripts(html: string): string {
  const withoutComments = stripDelimitedBlocksLinear(html, '<!--', '-->');
  return stripDelimitedBlocksLinear(withoutComments, '<script', '</script', true);
}

function extractPrimaryContentRegion(html: string): string | null {
  const lower = html.toLowerCase();
  for (const tag of ['article', 'main'] as const) {
    const openMarker = `<${tag}`;
    const closeMarker = `</${tag}`;
    let searchPos = 0;
    while (searchPos < lower.length) {
      const start = lower.indexOf(openMarker, searchPos);
      if (start === -1) break;
      const boundary = lower[start + openMarker.length];
      if (
        boundary !== '>' &&
        boundary !== ' ' &&
        boundary !== '\t' &&
        boundary !== '\n' &&
        boundary !== '\r'
      ) {
        searchPos = start + openMarker.length;
        continue;
      }
      const openEnd = lower.indexOf('>', start + openMarker.length);
      if (openEnd === -1) break;
      const close = lower.indexOf(closeMarker, openEnd + 1);
      if (close === -1) break;
      const candidate = html.slice(openEnd + 1, close);
      if (candidate.length > 200) {
        return candidate;
      }
      searchPos = close + closeMarker.length;
    }
  }
  return null;
}

function collectMetaTagsFromCleanedHtml(cleanedHtml: string): Map<string, string> {
  const found = new Map<string, string>();
  if (!cleanedHtml) return found;
  META_TAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = META_TAG_REGEX.exec(cleanedHtml)) !== null) {
    const attrs = parseTagAttributes(match[0]);
    const rawContent = attrs.get('content');
    if (!rawContent || !rawContent.trim()) continue;
    for (const attrName of ['property', 'name', 'itemprop'] as const) {
      const key = attrs.get(attrName)?.trim().toLowerCase();
      if (key && !found.has(key)) {
        found.set(key, rawContent);
      }
    }
  }
  return found;
}

function pickMetaContent(
  metaTags: ReadonlyMap<string, string>,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const raw = metaTags.get(key.toLowerCase());
    if (raw) {
      const decoded = decodeHtmlEntities(raw);
      if (decoded) return decoded;
    }
  }
  return null;
}

export function extractMetaContent(html: string, keys: string[]): string | null {
  if (!html || keys.length === 0) return null;
  return pickMetaContent(
    collectMetaTagsFromCleanedHtml(stripHtmlCommentsAndScripts(html)),
    keys
  );
}

export function resolveAbsoluteUrl(candidate: string | null | undefined, baseUrl: URL): string | null {
  if (!candidate || !candidate.trim()) return null;
  const cleaned = candidate.trim();
  try {
    const resolved = new URL(cleaned, baseUrl.origin + baseUrl.pathname);
    // Enforce https: only (CSP img-src blocks http:) and clamp to MAX_LINK_URL_LENGTH.
    if (resolved.protocol !== 'https:') return null;
    const serialized = resolved.toString();
    return serialized.length <= MAX_LINK_URL_LENGTH ? serialized : null;
  } catch {
    return null;
  }
}

function resolveFaviconUrlFromCleanedHtml(cleanedHtml: string, baseUrl: URL): string {
  let primaryIcon: string | null = null;
  let touchIcon: string | null = null;

  LINK_TAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_TAG_REGEX.exec(cleanedHtml)) !== null) {
    const attrs = parseTagAttributes(match[0]);
    const rel = attrs.get('rel')?.trim().toLowerCase();
    const rawHref = attrs.get('href');
    if (!rel || !rawHref) continue;

    const tokens = new Set(rel.split(/\s+/).filter(Boolean));
    const isStandardIcon = tokens.has('icon');
    const isTouchIcon =
      tokens.has('apple-touch-icon') || tokens.has('apple-touch-icon-precomposed');
    if (!isStandardIcon && !isTouchIcon) continue;

    const decodedHref = decodeHtmlEntities(rawHref);
    const resolved = resolveAbsoluteUrl(decodedHref, baseUrl);
    if (!resolved) continue;

    if (isStandardIcon) {
      primaryIcon = resolved;
      break;
    }
    if (!touchIcon) {
      touchIcon = resolved;
    }
  }

  return primaryIcon ?? touchIcon ?? buildFallbackFavicon(baseUrl);
}

export function resolveFaviconUrl(html: string, baseUrl: URL): string {
  return resolveFaviconUrlFromCleanedHtml(stripHtmlCommentsAndScripts(html), baseUrl);
}

function countReadableWords(fragment: string, stripScripts = true): number {
  const withoutScripts = stripScripts
    ? fragment.replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, ' ')
    : fragment;
  const strippedBody = withoutScripts
    .replace(/<style\b[\s\S]*?(?:<\/style\s*>|$)/gi, ' ')
    .replace(/<[^<>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return strippedBody ? strippedBody.split(' ').length : 0;
}

function estimateReadingMinutesInternal(htmlOrText: string, stripScripts: boolean): number {
  const primaryRegion = extractPrimaryContentRegion(htmlOrText);
  const primaryWords = primaryRegion ? countReadableWords(primaryRegion, stripScripts) : 0;
  const words =
    primaryWords > 80 ? primaryWords : countReadableWords(htmlOrText, stripScripts);
  if (words > 120) {
    return Math.max(1, Math.min(45, Math.round(words / 220)));
  }

  return 0;
}

export function estimateReadingMinutes(htmlOrText: string): number {
  return estimateReadingMinutesInternal(htmlOrText, true);
}

export function cleanScrapedTitle(rawTitle: string | null | undefined): string | null {
  if (!rawTitle) return null;
  const cleaned = clampText(
    rawTitle
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s+-\s+YouTube$/i, ''),
    MAX_LINK_TITLE_LENGTH
  );
  if (isPlaceholderLikeTitle(cleaned)) {
    return null;
  }
  return cleaned;
}

export function extractYouTubeVideoId(url: URL): string | null {
  return extractYouTubeVideoIdFromUrl(url.toString());
}

function safeDecodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function humanizeFallbackTitle(url: URL): string {
  const host = url.hostname.replace(/^www\./i, '');
  const ytVideoId = extractYouTubeVideoId(url);
  if (ytVideoId) {
    return clampText(host || 'youtube.com', MAX_LINK_TITLE_LENGTH);
  }

  const segments = url.pathname
    .split('/')
    .filter(Boolean)
    .map((seg) =>
      safeDecodePathSegment(seg)
        .replace(/\.(html?|php|aspx|md)$/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((seg) => Boolean(seg) && seg.toLowerCase() !== 'watch');

  if (segments.length > 0) {
    const lastSegment = segments[segments.length - 1];
    // Capitalize only starts of whitespace-delimited words so accented letters (e.g. Vietnamese) stay intact.
    const formatted = lastSegment.replace(
      /(^|\s)(\p{L})/gu,
      (_, space: string, ch: string) => `${space}${ch.toUpperCase()}`
    );
    return clampText(`${formatted} (${host})`, MAX_LINK_TITLE_LENGTH);
  }

  return clampText(host, MAX_LINK_TITLE_LENGTH);
}

function extractYouTubePlayerTitle(html: string): string | null {
  let searchFrom = 0;
  while (searchFrom < html.length) {
    const idx = html.indexOf('"videoDetails"', searchFrom);
    if (idx === -1) return null;
    const slice = html.slice(idx, idx + 1400);
    if (slice.indexOf('"title"') !== -1) {
      const playerTitleMatch = slice.match(
        /^"videoDetails"\s*:\s*\{[^}]{0,1200}?"title"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i
      );
      if (playerTitleMatch?.[1]) {
        try {
          const unescaped = JSON.parse(`"${playerTitleMatch[1]}"`) as string;
          return cleanScrapedTitle(unescaped);
        } catch {
          return cleanScrapedTitle(playerTitleMatch[1]);
        }
      }
    }
    searchFrom = idx + 14;
  }
  return null;
}

export function formatVideoDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(1, Math.round(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${minutes}:${pad2(seconds)}`;
}

export function parseIso8601DurationToSeconds(raw: string): number | null {
  const cleaned = raw.trim().toUpperCase();
  const match = cleaned.match(
    /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i
  );
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = match[2] ? Number(match[2]) : 0;
  const minutes = match[3] ? Number(match[3]) : 0;
  const seconds = match[4] ? Number(match[4]) : 0;
  const total = days * 86400 + hours * 3600 + minutes * 60 + Math.round(seconds);
  return total > 0 ? total : null;
}

export function extractVideoDurationSeconds(
  html: string,
  metaTags?: ReadonlyMap<string, string>
): number | null {
  const lengthSecMatches = [
    html.match(/"lengthSeconds"\s*:\s*"(\d+)"/i),
    html.match(/\\"lengthSeconds\\"\s*:\s*\\"(\d+)\\"/i),
    html.match(/"length_seconds"\s*:\s*"?(\d+)"?/i),
  ];
  for (const m of lengthSecMatches) {
    if (m?.[1]) {
      const sec = Number(m[1]);
      if (Number.isFinite(sec) && sec > 0) return sec;
    }
  }

  const approxMsMatch =
    html.match(/"approxDurationMs"\s*:\s*"(\d+)"/i) ||
    html.match(/\\"approxDurationMs\\"\s*:\s*\\"(\d+)\\"/i);
  if (approxMsMatch?.[1]) {
    const sec = Math.round(Number(approxMsMatch[1]) / 1000);
    if (Number.isFinite(sec) && sec > 0) return sec;
  }

  const durationKeys = [
    'og:video:duration',
    'video:duration',
    'duration',
    'music:duration',
  ];
  const rawMetaDuration = metaTags
    ? pickMetaContent(metaTags, durationKeys)
    : extractMetaContent(html, durationKeys);
  if (rawMetaDuration) {
    if (/^\d+(\.\d+)?$/.test(rawMetaDuration.trim())) {
      const sec = Math.round(Number(rawMetaDuration.trim()));
      if (sec > 0) return sec;
    }
    const isoSec = parseIso8601DurationToSeconds(rawMetaDuration);
    if (isoSec && isoSec > 0) return isoSec;
  }

  const isoJsonMatch = html.match(/"duration"\s*:\s*"(PT[0-9HMS.]+)"/i);
  if (isoJsonMatch?.[1]) {
    const isoSec = parseIso8601DurationToSeconds(isoJsonMatch[1]);
    if (isoSec && isoSec > 0) return isoSec;
  }

  return null;
}

async function fetchYouTubeInnertubePlayerDetails(
  videoId: string,
  timeoutMs: number,
  fetchDeps?: SafeFetchDeps
): Promise<{ durationSeconds: number | null; title: string | null; author: string | null }> {
  const boundedTimeout = Math.min(timeoutMs, 2200);
  try {
    const response = await safeFetch(
      'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20250201.01.00',
              hl: 'en',
              gl: 'US',
            },
          },
        }),
        timeoutMs: boundedTimeout,
        maxBytes: MAX_SAFE_FETCH_BYTES,
        allowedContentTypes: JSON_CONTENT_TYPES,
      },
      fetchDeps
    );

    if (!response.ok) return { durationSeconds: null, title: null, author: null };
    const data = JSON.parse(response.body) as {
      videoDetails?: {
        lengthSeconds?: string | number;
        title?: string;
        author?: string;
      };
      microformat?: {
        playerMicroformatRenderer?: {
          lengthSeconds?: string | number;
        };
      };
      streamingData?: {
        formats?: Array<{ approxDurationMs?: string }>;
        adaptiveFormats?: Array<{ approxDurationMs?: string }>;
      };
    };

    const rawApproxMs =
      data?.streamingData?.formats?.[0]?.approxDurationMs ??
      data?.streamingData?.adaptiveFormats?.[0]?.approxDurationMs;
    const approxSec =
      rawApproxMs !== undefined ? Math.floor(Number(rawApproxMs) / 1000) : NaN;

    const rawLength =
      data?.videoDetails?.lengthSeconds ??
      data?.microformat?.playerMicroformatRenderer?.lengthSeconds;
    const lengthSec = rawLength !== undefined ? Number(rawLength) : NaN;

    const validDuration =
      Number.isFinite(approxSec) && approxSec > 0
        ? approxSec
        : Number.isFinite(lengthSec) && lengthSec > 0
          ? lengthSec
          : null;
    const validTitle = cleanScrapedTitle(data?.videoDetails?.title);
    const validAuthor = data?.videoDetails?.author?.trim()
      ? clampText(data.videoDetails.author, MAX_CHANNEL_NAME_LENGTH)
      : null;

    return {
      durationSeconds: validDuration,
      title: validTitle,
      author: validAuthor,
    };
  } catch {
    return { durationSeconds: null, title: null, author: null };
  }
}

function parseDurationTimestampToSeconds(raw: string): number | null {
  const parts = raw
    .trim()
    .split(':')
    .map((part) => Number(part));
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    parts.some((n) => !Number.isFinite(n) || n < 0)
  ) {
    return null;
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return parts[0] * 60 + parts[1];
}

/** Extracts exact duration seconds from a YouTube search response payload for a specific video ID. */
export function extractYouTubeSearchDurationSeconds(
  payloadText: string,
  videoId: string
): number | null {
  if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId)) return null;
  const escapedId = videoId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rendererMatch = payloadText.match(
    new RegExp(`"videoRenderer"\\s*:\\s*\\{"videoId"\\s*:\\s*"${escapedId}"`)
  );
  if (!rendererMatch || rendererMatch.index === undefined) return null;

  const slice = payloadText.slice(rendererMatch.index, rendererMatch.index + 3500);
  const lenIdx = slice.indexOf('"lengthText":');
  if (lenIdx === -1) return null;

  const lenSlice = slice.slice(lenIdx, lenIdx + 350);
  const simpleMatch = lenSlice.match(/"simpleText"\s*:\s*"([0-9:]+)"/);
  if (!simpleMatch?.[1]) return null;

  const exactSec = parseDurationTimestampToSeconds(simpleMatch[1]);
  return exactSec && exactSec > 0 ? exactSec : null;
}

async function fetchYouTubeSearchDurationSeconds(
  videoId: string,
  titleHint: string | null | undefined,
  timeoutMs: number,
  fetchDeps?: SafeFetchDeps
): Promise<number | null> {
  const cleanHint = titleHint?.trim() || '';
  const query = cleanHint ? `${cleanHint} "${videoId}"` : `"${videoId}"`;
  const boundedTimeout = Math.min(timeoutMs, 1800);

  try {
    const response = await safeFetch(
      'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          query,
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20250201.01.00',
              hl: 'en',
              gl: 'US',
            },
          },
        }),
        timeoutMs: boundedTimeout,
        allowedContentTypes: JSON_CONTENT_TYPES,
      },
      fetchDeps
    );
    if (!response.ok) return null;
    return extractYouTubeSearchDurationSeconds(response.body, videoId);
  } catch {
    return null;
  }
}

async function fetchYouTubeWatchHtmlDetails(
  videoId: string,
  timeoutMs: number,
  fetchDeps?: SafeFetchDeps
): Promise<{ durationSeconds: number | null; title: string | null; author: string | null }> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}&hl=en`;
  const boundedTimeout = Math.min(timeoutMs, 2200);

  try {
    const response = await safeFetch(
      watchUrl,
      {
        method: 'GET',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+417',
        },
        timeoutMs: boundedTimeout,
        maxBytes: MAX_SAFE_FETCH_BYTES,
        allowedContentTypes: HTML_CONTENT_TYPES,
      },
      fetchDeps
    );
    if (response.ok) {
      const html = response.body;
      const metaTags = collectMetaTagsFromCleanedHtml(stripHtmlCommentsAndScripts(html));
      const durationSec = extractVideoDurationSeconds(html, metaTags);
      const title =
        cleanScrapedTitle(pickMetaContent(metaTags, ['og:title', 'twitter:title', 'title'])) ||
        extractYouTubePlayerTitle(html);
      const author = extractYouTubeAuthorFromHtml(html, metaTags);
      return {
        durationSeconds: durationSec && durationSec > 0 ? durationSec : null,
        title,
        author,
      };
    }
  } catch {
    // Ignore watch HTML fetch errors and let caller degrade cleanly.
  }
  return { durationSeconds: null, title: null, author: null };
}

function extractItempropNameFromLinks(fragment: string): string | null {
  LINK_TAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_TAG_REGEX.exec(fragment)) !== null) {
    const attrs = parseTagAttributes(match[0]);
    if (attrs.get('itemprop')?.trim().toLowerCase() !== 'name') continue;
    const rawContent = attrs.get('content');
    if (!rawContent) continue;
    const cleaned = decodeHtmlEntities(rawContent).trim();
    if (cleaned && cleaned.toLowerCase() !== 'youtube') {
      return clampText(cleaned, MAX_CHANNEL_NAME_LENGTH);
    }
  }
  return null;
}

function extractYouTubeAuthorFromHtml(
  html: string,
  metaTags?: ReadonlyMap<string, string>
): string | null {
  const jsonPatterns = [
    /"videoDetails"\s*:\s*\{[\s\S]{0,1200}?"author"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i,
    /"ownerChannelName"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i,
  ];

  for (const regex of jsonPatterns) {
    const match = html.match(regex);
    if (match?.[1]) {
      try {
        const decoded = JSON.parse(`"${match[1]}"`) as string;
        const cleaned = decoded.trim();
        if (cleaned && cleaned.toLowerCase() !== 'youtube') {
          return clampText(cleaned, MAX_CHANNEL_NAME_LENGTH);
        }
      } catch {
        const cleaned = decodeHtmlEntities(match[1]).trim();
        if (cleaned && cleaned.toLowerCase() !== 'youtube') {
          return clampText(cleaned, MAX_CHANNEL_NAME_LENGTH);
        }
      }
    }
  }

  const authorSpanMatch = html.match(
    /<span\b[^<>]{1,512}itemprop\s*=\s*(?:"author"|'author'|author\b)[\s\S]{0,400}/i
  );
  if (authorSpanMatch) {
    const scopedAuthor = extractItempropNameFromLinks(authorSpanMatch[0]);
    if (scopedAuthor) return scopedAuthor;
  }

  const linkAuthor = extractItempropNameFromLinks(html);
  if (linkAuthor) return linkAuthor;

  const metaAuthor = metaTags
    ? pickMetaContent(metaTags, ['author'])
    : extractMetaContent(html, ['author']);
  if (metaAuthor && metaAuthor.trim().toLowerCase() !== 'youtube') {
    return clampText(metaAuthor, MAX_CHANNEL_NAME_LENGTH);
  }

  return null;
}

const MAX_TITLE_OPEN_TAG_SCAN = 512;
const MAX_TITLE_BODY_SCAN = 4096;

function isTitleTagBoundary(ch: string | undefined): boolean {
  return (
    ch === '>' ||
    ch === '/' ||
    ch === ' ' ||
    ch === '\t' ||
    ch === '\n' ||
    ch === '\r' ||
    ch === '\f'
  );
}

function findNextClosingTitle(lower: string, from: number): number {
  let idx = from;
  while (idx < lower.length) {
    const close = lower.indexOf('</title', idx);
    if (close === -1) return -1;
    const after = lower[close + 7];
    if (
      after === '>' ||
      after === ' ' ||
      after === '\t' ||
      after === '\n' ||
      after === '\r' ||
      after === '\f'
    ) {
      return close;
    }
    idx = close + 7;
  }
  return -1;
}

function extractTitleTagFromCleanedHtml(cleanedHtml: string): string | null {
  if (!cleanedHtml) return null;
  const lower = cleanedHtml.toLowerCase();
  let nextClose = findNextClosingTitle(lower, 0);
  if (nextClose === -1) return null;

  let pos = 0;
  while (pos < lower.length) {
    const start = lower.indexOf('<title', pos);
    if (start === -1) return null;
    if (!isTitleTagBoundary(lower[start + 6])) {
      pos = start + 6;
      continue;
    }

    const headWindow = lower.slice(start + 6, start + 6 + MAX_TITLE_OPEN_TAG_SCAN);
    const relEnd = headWindow.indexOf('>');
    const relLt = headWindow.indexOf('<');
    if (relEnd === -1 || (relLt !== -1 && relLt < relEnd)) {
      pos = start + 6;
      continue;
    }

    const openEnd = start + 6 + relEnd;
    if (cleanedHtml[openEnd - 1] === '/') {
      pos = openEnd + 1;
      continue;
    }

    const bodyStart = openEnd + 1;
    if (nextClose < bodyStart) {
      nextClose = findNextClosingTitle(lower, bodyStart);
      if (nextClose === -1) return null;
    }

    if (nextClose - bodyStart > MAX_TITLE_BODY_SCAN) {
      // Jump directly to the earliest position that could still pair with nextClose.
      pos = Math.max(
        openEnd + 1,
        nextClose - MAX_TITLE_BODY_SCAN - MAX_TITLE_OPEN_TAG_SCAN - 6
      );
      continue;
    }

    return cleanedHtml.slice(bodyStart, nextClose);
  }
  return null;
}

export function parseHtmlMetadata(html: string, rawUrl: string): ScrapedMetadata {
  const parsedUrl = validateAndNormalizeUrl(rawUrl);
  const domain = clampText(parsedUrl.hostname.replace(/^www\./i, ''), MAX_LINK_DOMAIN_LENGTH);
  const cleanedHtml = stripHtmlCommentsAndScripts(html);
  const metaTags = collectMetaTagsFromCleanedHtml(cleanedHtml);
  const ytVideoId = extractYouTubeVideoId(parsedUrl);

  const ogTitle = pickMetaContent(metaTags, ['og:title', 'twitter:title', 'title']);
  let cleanedTitle = cleanScrapedTitle(ogTitle);
  if (!cleanedTitle) {
    const ytPlayerTitle = ytVideoId ? extractYouTubePlayerTitle(html) : null;
    if (ytPlayerTitle) {
      cleanedTitle = ytPlayerTitle;
    } else {
      const rawTitleTag = extractTitleTagFromCleanedHtml(cleanedHtml);
      const fallbackTagTitle = rawTitleTag ? decodeHtmlEntities(rawTitleTag) : null;
      cleanedTitle = cleanScrapedTitle(fallbackTagTitle);
    }
  }

  const ogDescription = pickMetaContent(metaTags, [
    'og:description',
    'twitter:description',
    'description',
  ]);

  const ytChannelName = ytVideoId ? extractYouTubeAuthorFromHtml(html, metaTags) : null;
  const rawImage = pickMetaContent(metaTags, ['og:image', 'twitter:image', 'twitter:image:src']);
  const resolvedImage =
    resolveAbsoluteUrl(rawImage, parsedUrl) ||
    (ytVideoId ? `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg` : null);
  const favicon = ytVideoId
    ? 'https://www.youtube.com/favicon.ico'
    : resolveFaviconUrlFromCleanedHtml(cleanedHtml, parsedUrl);

  const hasValidTitle = Boolean(cleanedTitle);
  const title = clampText(
    hasValidTitle ? (cleanedTitle as string) : humanizeFallbackTitle(parsedUrl),
    MAX_LINK_TITLE_LENGTH
  );
  const description = clampText(
    ytVideoId && ytChannelName
      ? `YouTube video by ${ytChannelName} (https://www.youtube.com/watch?v=${ytVideoId}).`
      : ogDescription ||
          `Saved technical reference from ${domain}${parsedUrl.pathname !== '/' ? ` (${parsedUrl.pathname})` : ''}. Metadata synthesized via defensive fallback.`,
    MAX_LINK_DESCRIPTION_LENGTH
  );

  const durationSeconds = extractVideoDurationSeconds(html, metaTags);
  const video_duration =
    durationSeconds && durationSeconds > 0
      ? formatVideoDuration(durationSeconds)
      : null;
  const reading_minutes =
    durationSeconds && durationSeconds > 0
      ? Math.max(1, Math.round(durationSeconds / 60))
      : estimateReadingMinutesInternal(cleanedHtml, false);
  const scrape_status = hasValidTitle ? 'ok' : 'degraded';

  return {
    url: parsedUrl.toString(),
    domain,
    title,
    description,
    image_url: resolvedImage,
    favicon,
    reading_minutes,
    video_duration,
    channel_name: ytChannelName,
    scrape_status,
    diagnostics:
      scrape_status === 'ok'
        ? 'OpenGraph / HTML metadata extracted cleanly.'
        : 'Partial or missing meta tags; applied deterministic domain fallback.',
  };
}

async function fetchYouTubeOEmbedMetadata(
  parsedUrl: URL,
  videoId: string,
  deadlineMs: number,
  fetchDeps?: SafeFetchDeps
): Promise<ScrapedMetadata | null> {
  const canonicalWatchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const endpoints = [
    `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalWatchUrl)}&format=json`,
    `https://noembed.com/embed?url=${encodeURIComponent(canonicalWatchUrl)}`,
  ];

  for (const endpoint of endpoints) {
    const remaining = deadlineMs - Date.now();
    if (remaining < 350) break;
    try {
      const response = await safeFetch(
        endpoint,
        {
          method: 'GET',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'application/json',
          },
          timeoutMs: Math.min(remaining, 2000),
          allowedContentTypes: JSON_CONTENT_TYPES,
        },
        fetchDeps
      );

      if (!response.ok) continue;
      const payload = JSON.parse(response.body) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };

      const validTitle = cleanScrapedTitle(payload.title);
      if (!validTitle) continue;

      const domain = clampText(parsedUrl.hostname.replace(/^www\./i, ''), MAX_LINK_DOMAIN_LENGTH);
      const author = payload.author_name?.trim()
        ? clampText(payload.author_name, MAX_CHANNEL_NAME_LENGTH)
        : null;
      return {
        url: parsedUrl.toString(),
        domain,
        title: clampText(validTitle, MAX_LINK_TITLE_LENGTH),
        description: clampText(
          author
            ? `YouTube video by ${author} (${canonicalWatchUrl}).`
            : `YouTube video clip (${canonicalWatchUrl}).`,
          MAX_LINK_DESCRIPTION_LENGTH
        ),
        image_url:
          (typeof payload.thumbnail_url === 'string'
            ? resolveAbsoluteUrl(payload.thumbnail_url, parsedUrl)
            : null) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        favicon: 'https://www.youtube.com/favicon.ico',
        reading_minutes: 0,
        video_duration: null,
        channel_name: author,
        scrape_status: 'ok',
        diagnostics: 'YouTube video title and thumbnail resolved via oEmbed API.',
      };
    } catch {
      // Try next oEmbed provider.
    }
  }

  return null;
}

export type ScrapeTranslateTitleFn = (
  title: string,
  targetLang: TranslateTargetLang,
  timeoutMs?: number
) => Promise<string>;

export interface ScrapeUrlOptions {
  timeoutMs?: number;
  targetLang?: TranslateTargetLang;
  /** When false, skip server-side CJK title translation (defaults to true). */
  translateCjk?: boolean;
  fetchDeps?: SafeFetchDeps;
  translateTitle?: ScrapeTranslateTitleFn;
  /** Skip in-memory scrape cache and in-flight coalescing (useful for forced refresh or tests). */
  bypassCache?: boolean;
  /** Clock override for deterministic cache TTL testing. */
  now?: () => number;
}

const SCRAPE_CACHE_TTL_MS = 10 * 60 * 1000;
const SCRAPE_CACHE_MAX_ENTRIES = 200;
const SCRAPE_NEGATIVE_CACHE_TTL_MS = 60 * 1000;
const SCRAPE_NEGATIVE_CACHE_MAX_ENTRIES = 200;
const MIN_TRANSLATE_BUDGET_MS = 250;
const MAX_TRANSLATE_BUDGET_MS = 2200;

interface CachedScrapeEntry {
  metadata: ScrapedMetadata;
  expiresAt: number;
}

const scrapePositiveCache = new Map<string, CachedScrapeEntry>();
const scrapeNegativeCache = new Map<string, CachedScrapeEntry>();
const scrapeInFlight = new Map<string, Promise<ScrapedMetadata>>();

function getCachedScrapeEntry(
  cache: Map<string, CachedScrapeEntry>,
  key: string,
  currentTimeMs: number
): ScrapedMetadata | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= currentTimeMs) {
    cache.delete(key);
    return undefined;
  }
  // Re-insert to track LRU recency.
  cache.delete(key);
  cache.set(key, entry);
  return entry.metadata;
}

function setCachedScrapeEntry(
  cache: Map<string, CachedScrapeEntry>,
  key: string,
  metadata: ScrapedMetadata,
  expiresAt: number,
  maxEntries: number
): void {
  cache.delete(key);
  if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { metadata: { ...metadata }, expiresAt });
}

function buildScrapeCacheKey(
  parsedUrl: URL,
  targetLang: TranslateTargetLang,
  translateCjk: boolean
): string {
  const modeKey = translateCjk ? targetLang : 'raw';
  return `${modeKey}:${parsedUrl.origin}${parsedUrl.pathname}${parsedUrl.search}`;
}

/** Clears the in-memory positive, negative, and in-flight scrape caches (intended for tests). */
export function resetScrapeCache(): void {
  scrapePositiveCache.clear();
  scrapeNegativeCache.clear();
  scrapeInFlight.clear();
}

async function translateTitleWithinBudget(
  title: string,
  targetLang: TranslateTargetLang,
  deadlineMs: number,
  translateFn: ScrapeTranslateTitleFn
): Promise<string> {
  if (!shouldTranslateCJKTitle(title)) {
    return clampText(title, MAX_LINK_TITLE_LENGTH);
  }
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs < MIN_TRANSLATE_BUDGET_MS) {
    return clampText(title, MAX_LINK_TITLE_LENGTH);
  }
  const budgetMs = Math.min(remainingMs, MAX_TRANSLATE_BUDGET_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const translated = await Promise.race([
      translateFn(title, targetLang, budgetMs),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve(title), budgetMs);
      }),
    ]);
    return clampText(translated || title, MAX_LINK_TITLE_LENGTH);
  } catch {
    return clampText(title, MAX_LINK_TITLE_LENGTH);
  } finally {
    clearTimeout(timer);
  }
}

async function resolveYouTubeMetadataSequentially(
  targetUrl: URL,
  ytVideoId: string,
  deadlineMs: number,
  targetLang: TranslateTargetLang,
  translateCjk: boolean,
  translateFn: ScrapeTranslateTitleFn,
  fetchDeps?: SafeFetchDeps
): Promise<ScrapedMetadata | null> {
  const domain = clampText(targetUrl.hostname.replace(/^www\./i, ''), MAX_LINK_DOMAIN_LENGTH);
  const canonicalWatchUrl = `https://www.youtube.com/watch?v=${ytVideoId}`;

  // Sequential fallbacks avoid fanning out parallel bursts against YouTube endpoints.
  const oembedMeta = await fetchYouTubeOEmbedMetadata(targetUrl, ytVideoId, deadlineMs, fetchDeps);

  let resolvedTitle = oembedMeta?.title ?? null;
  let resolvedChannel = oembedMeta?.channel_name ?? null;
  let resolvedDurationSec: number | null = null;
  let sourceDiagnostics = oembedMeta?.diagnostics ?? '';

  const remainingAfterOEmbed = deadlineMs - Date.now();
  if ((!resolvedDurationSec || !resolvedTitle || !resolvedChannel) && remainingAfterOEmbed >= 400) {
    const innertube = await fetchYouTubeInnertubePlayerDetails(
      ytVideoId,
      remainingAfterOEmbed,
      fetchDeps
    );
    if (!resolvedTitle && innertube.title) resolvedTitle = innertube.title;
    if (!resolvedChannel && innertube.author) resolvedChannel = innertube.author;
    if (innertube.durationSeconds && innertube.durationSeconds > 0) {
      resolvedDurationSec = innertube.durationSeconds;
    }
    if (!sourceDiagnostics && (innertube.title || innertube.durationSeconds || innertube.author)) {
      sourceDiagnostics = 'YouTube video metadata and duration resolved via Innertube player API.';
    }
  }

  const remainingAfterInnertube = deadlineMs - Date.now();
  if ((!resolvedDurationSec || !resolvedTitle) && remainingAfterInnertube >= 400) {
    const watchDetails = await fetchYouTubeWatchHtmlDetails(
      ytVideoId,
      remainingAfterInnertube,
      fetchDeps
    );
    if (!resolvedTitle && watchDetails.title) resolvedTitle = watchDetails.title;
    if (!resolvedChannel && watchDetails.author) resolvedChannel = watchDetails.author;
    if (!resolvedDurationSec && watchDetails.durationSeconds && watchDetails.durationSeconds > 0) {
      resolvedDurationSec = watchDetails.durationSeconds;
    }
    if (!sourceDiagnostics && (watchDetails.title || watchDetails.durationSeconds)) {
      sourceDiagnostics = 'YouTube video metadata resolved via watch HTML fallback.';
    }
  }

  const remainingAfterWatch = deadlineMs - Date.now();
  if (!resolvedDurationSec && remainingAfterWatch >= 500) {
    const searchSec = await fetchYouTubeSearchDurationSeconds(
      ytVideoId,
      resolvedTitle,
      remainingAfterWatch,
      fetchDeps
    );
    if (searchSec && searchSec > 0) {
      resolvedDurationSec = searchSec;
    }
  }

  if (!oembedMeta && !resolvedTitle && !resolvedDurationSec && !resolvedChannel) {
    return null;
  }

  const baseTitle = clampText(
    resolvedTitle || humanizeFallbackTitle(targetUrl),
    MAX_LINK_TITLE_LENGTH
  );
  const translatedTitle = translateCjk
    ? await translateTitleWithinBudget(baseTitle, targetLang, deadlineMs, translateFn)
    : baseTitle;
  const originalTitle =
    translatedTitle && translatedTitle !== baseTitle ? baseTitle : null;
  const clampedChannel = resolvedChannel
    ? clampText(resolvedChannel, MAX_CHANNEL_NAME_LENGTH)
    : null;

  return {
    url: targetUrl.toString(),
    domain,
    title: translatedTitle,
    original_title: originalTitle,
    description: clampText(
      clampedChannel
        ? `YouTube video by ${clampedChannel} (${canonicalWatchUrl}).`
        : oembedMeta?.description || `YouTube video clip (${canonicalWatchUrl}).`,
      MAX_LINK_DESCRIPTION_LENGTH
    ),
    image_url: oembedMeta?.image_url || `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg`,
    favicon: 'https://www.youtube.com/favicon.ico',
    reading_minutes: resolvedDurationSec ? Math.max(1, Math.round(resolvedDurationSec / 60)) : 0,
    video_duration: resolvedDurationSec ? formatVideoDuration(resolvedDurationSec) : null,
    channel_name: clampedChannel,
    scrape_status: resolvedTitle ? 'ok' : 'degraded',
    http_status: null,
    diagnostics: sourceDiagnostics || 'YouTube video metadata resolved cleanly.',
  };
}

function isXStatusUrl(parsedUrl: URL): boolean {
  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'x.com' && host !== 'twitter.com' && host !== 'mobile.twitter.com') {
    return false;
  }
  return /^\/[A-Za-z0-9_]{1,32}\/status\/\d+/i.test(parsedUrl.pathname);
}

async function fetchXOEmbedMetadata(
  parsedUrl: URL,
  deadlineMs: number,
  targetLang: TranslateTargetLang,
  translateCjk: boolean,
  translateFn: ScrapeTranslateTitleFn,
  fetchDeps?: SafeFetchDeps
): Promise<ScrapedMetadata | null> {
  const remaining = deadlineMs - Date.now();
  if (remaining < 400) return null;
  const canonicalUrl = `https://twitter.com${parsedUrl.pathname}`;
  const endpoint = `https://publish.twitter.com/oembed?url=${encodeURIComponent(canonicalUrl)}&omit_script=true`;
  try {
    const response = await safeFetch(
      endpoint,
      {
        method: 'GET',
        headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
        timeoutMs: Math.min(remaining, 2500),
        allowedContentTypes: JSON_CONTENT_TYPES,
      },
      fetchDeps
    );
    if (!response.ok) return null;
    const payload = JSON.parse(response.body) as {
      author_name?: string;
      html?: string;
    };
    const author = payload.author_name?.trim()
      ? clampText(payload.author_name, MAX_CHANNEL_NAME_LENGTH)
      : null;
    const rawTweetText = typeof payload.html === 'string'
      ? decodeHtmlEntities(
          payload.html
            .replace(/<p\b[^>]*>/i, '\n')
            .replace(/<br\s*\/?>/gi, ' ')
            .replace(/<[^<>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        )
      : '';
    const snippet = rawTweetText.replace(/\s+—\s+[^—]+$/, '').trim();
    if (!snippet && !author) return null;

    const baseTitle = clampText(
      author && snippet
        ? `${author}: ${snippet}`
        : snippet || `${author} on X`,
      MAX_LINK_TITLE_LENGTH
    );
    const translatedTitle =
      translateCjk && shouldTranslateCJKTitle(baseTitle)
        ? await translateTitleWithinBudget(baseTitle, targetLang, deadlineMs, translateFn)
        : baseTitle;
    return {
      url: parsedUrl.toString(),
      domain: 'x.com',
      title: translatedTitle,
      original_title: translatedTitle !== baseTitle ? baseTitle : null,
      description: clampText(
        snippet || `Post by ${author ?? 'X user'} on x.com.`,
        MAX_LINK_DESCRIPTION_LENGTH
      ),
      image_url: null,
      favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
      reading_minutes: 0,
      video_duration: null,
      channel_name: author,
      scrape_status: 'ok',
      http_status: response.status,
      diagnostics: 'X/Twitter post metadata resolved via oEmbed API.',
    };
  } catch {
    return null;
  }
}

function isRedditPostUrl(parsedUrl: URL): boolean {
  const host = parsedUrl.hostname.toLowerCase().replace(/^(www|old|new|np|m|amp|i)\./, '');
  if (host !== 'reddit.com') return false;
  return /^\/r\/[^/]+\/comments\/[^/]+/i.test(parsedUrl.pathname);
}

async function fetchRedditOEmbedMetadata(
  parsedUrl: URL,
  deadlineMs: number,
  targetLang: TranslateTargetLang,
  translateCjk: boolean,
  translateFn: ScrapeTranslateTitleFn,
  fetchDeps?: SafeFetchDeps
): Promise<ScrapedMetadata | null> {
  const remaining = deadlineMs - Date.now();
  if (remaining < 400) return null;
  const canonicalUrl = `https://www.reddit.com${parsedUrl.pathname}`;
  const endpoint = `https://www.reddit.com/oembed?url=${encodeURIComponent(canonicalUrl)}`;
  try {
    const response = await safeFetch(
      endpoint,
      {
        method: 'GET',
        headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
        timeoutMs: Math.min(remaining, 2500),
        allowedContentTypes: JSON_CONTENT_TYPES,
      },
      fetchDeps
    );
    if (!response.ok) return null;
    const payload = JSON.parse(response.body) as {
      title?: string;
      author_name?: string;
    };
    const validTitle = cleanScrapedTitle(
      typeof payload.title === 'string' ? decodeHtmlEntities(payload.title) : null
    );
    if (!validTitle) return null;
    const author = payload.author_name?.trim()
      ? clampText(payload.author_name, MAX_CHANNEL_NAME_LENGTH)
      : null;
    const subMatch = parsedUrl.pathname.match(/^\/(r\/[^/]+)/i);
    const subLabel = subMatch ? subMatch[1] : 'reddit.com';
    const baseTitle = clampText(validTitle, MAX_LINK_TITLE_LENGTH);
    const translatedTitle =
      translateCjk && shouldTranslateCJKTitle(baseTitle)
        ? await translateTitleWithinBudget(baseTitle, targetLang, deadlineMs, translateFn)
        : baseTitle;

    return {
      url: parsedUrl.toString(),
      domain: 'reddit.com',
      title: translatedTitle,
      original_title: translatedTitle !== baseTitle ? baseTitle : null,
      description: clampText(
        author ? `${subLabel} · u/${author}` : `Discussion on ${subLabel}.`,
        MAX_LINK_DESCRIPTION_LENGTH
      ),
      image_url: null,
      favicon: 'https://www.redditstatic.com/desktop2x/img/favicon/favicon-32x32.png',
      reading_minutes: 0,
      video_duration: null,
      channel_name: author,
      scrape_status: 'ok',
      http_status: response.status,
      diagnostics: 'Reddit thread metadata resolved via oEmbed API.',
    };
  } catch {
    return null;
  }
}

function extractArxivPaperId(parsedUrl: URL): string | null {
  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'arxiv.org') return null;
  const match = parsedUrl.pathname.match(/^\/pdf\/([A-Za-z0-9._/-]+?)(?:\.pdf)?$/i);
  return match?.[1] ?? null;
}

function buildPdfMetadata(
  parsedUrl: URL,
  domain: string,
  status: number
): ScrapedMetadata {
  const segments = parsedUrl.pathname.split('/').filter(Boolean);
  const lastSeg = segments[segments.length - 1] ?? '';
  const cleanedName = safeDecodePathSegment(lastSeg)
    .replace(/\.pdf$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const title = clampText(
    cleanedName ? `${cleanedName} (PDF)` : `PDF Document (${domain})`,
    MAX_LINK_TITLE_LENGTH
  );
  return {
    url: parsedUrl.toString(),
    domain,
    title,
    original_title: null,
    description: clampText(`PDF document hosted on ${domain}.`, MAX_LINK_DESCRIPTION_LENGTH),
    image_url: null,
    favicon: buildFallbackFavicon(parsedUrl),
    reading_minutes: 0,
    video_duration: null,
    channel_name: null,
    scrape_status: 'ok',
    http_status: status,
    diagnostics: 'PDF document detected; derived clean title from filename.',
  };
}

async function performLiveScrape(
  parsedUrl: URL,
  timeoutMs: number,
  targetLang: TranslateTargetLang,
  translateCjk: boolean,
  translateFn: ScrapeTranslateTitleFn,
  fetchDeps?: SafeFetchDeps
): Promise<ScrapedMetadata> {
  const domain = clampText(parsedUrl.hostname.replace(/^www\./i, ''), MAX_LINK_DOMAIN_LENGTH);
  const ytVideoId = extractYouTubeVideoId(parsedUrl);
  const deadlineMs = Date.now() + timeoutMs;

  // Blocked address, timeout, redirect cap, wrong content type and network errors all produce the
  // same degraded result (http_status: null) so the response is not an internal-network oracle.
  let failure: string;
  let publicHttpStatus: number | null = null;

  if (ytVideoId) {
    const ytMetadata = await resolveYouTubeMetadataSequentially(
      parsedUrl,
      ytVideoId,
      deadlineMs,
      targetLang,
      translateCjk,
      translateFn,
      fetchDeps
    );
    if (ytMetadata) {
      return ytMetadata;
    }
    failure = 'youtube_resolvers_exhausted';
  } else {
    // Dedicated oEmbed adapters for X/Twitter and Reddit whose HTML shells often block bots.
    if (isXStatusUrl(parsedUrl)) {
      const xMeta = await fetchXOEmbedMetadata(
        parsedUrl,
        deadlineMs,
        targetLang,
        translateCjk,
        translateFn,
        fetchDeps
      );
      if (xMeta) return xMeta;
    }
    if (isRedditPostUrl(parsedUrl)) {
      const redditMeta = await fetchRedditOEmbedMetadata(
        parsedUrl,
        deadlineMs,
        targetLang,
        translateCjk,
        translateFn,
        fetchDeps
      );
      if (redditMeta) return redditMeta;
    }

    const arxivId = extractArxivPaperId(parsedUrl);
    const fetchTargetUrl = arxivId
      ? new URL(`https://arxiv.org/abs/${arxivId}`)
      : parsedUrl;
    const isLikelyPdfPath = !arxivId && /\.pdf$/i.test(parsedUrl.pathname);

    try {
      const remaining = Math.max(1, deadlineMs - Date.now());
      const response = await safeFetch(
        fetchTargetUrl,
        {
          method: 'GET',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.8,*/*;q=0.7',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          timeoutMs: remaining,
          ...(isLikelyPdfPath ? { maxBytes: 4096 } : {}),
          allowedContentTypes: HTML_AND_PDF_CONTENT_TYPES,
        },
        fetchDeps
      );

      const finalUrl = response.url;
      const redirectedYtVideoId = extractYouTubeVideoId(finalUrl);

      if (response.ok) {
        if (response.contentType.toLowerCase().includes('application/pdf')) {
          return buildPdfMetadata(parsedUrl, domain, response.status);
        }

        const parsedMeta = parseHtmlMetadata(response.body, finalUrl.toString());
        if (arxivId) {
          parsedMeta.url = parsedUrl.toString();
        }
        parsedMeta.http_status = response.status;

        // Shortlink redirected to a YouTube video whose shell HTML lacked full metadata or duration.
        if (
          redirectedYtVideoId &&
          (parsedMeta.scrape_status !== 'ok' ||
            !parsedMeta.video_duration ||
            !parsedMeta.channel_name)
        ) {
          const ytMeta = await resolveYouTubeMetadataSequentially(
            finalUrl,
            redirectedYtVideoId,
            deadlineMs,
            targetLang,
            translateCjk,
            translateFn,
            fetchDeps
          );
          if (ytMeta) {
            return ytMeta;
          }
        }

        if (translateCjk && shouldTranslateCJKTitle(parsedMeta.title)) {
          const rawTitle = parsedMeta.title;
          const translated = await translateTitleWithinBudget(
            rawTitle,
            targetLang,
            deadlineMs,
            translateFn
          );
          parsedMeta.title = translated;
          if (translated && translated !== rawTitle) {
            parsedMeta.original_title = rawTitle;
          }
        }
        return parsedMeta;
      }

      if (redirectedYtVideoId) {
        const ytMeta = await resolveYouTubeMetadataSequentially(
          finalUrl,
          redirectedYtVideoId,
          deadlineMs,
          targetLang,
          translateCjk,
          translateFn,
          fetchDeps
        );
        if (ytMeta) {
          return ytMeta;
        }
      }

      // Only reached after safeFetch validated public DNS and received a real HTTP response.
      publicHttpStatus = response.status;
      failure = `status ${response.status}`;
    } catch (error) {
      failure = error instanceof SafeFetchError ? error.code : 'error';
    }
  }

  console.warn('[scrape] live metadata unavailable', domain, failure);
  return {
    url: parsedUrl.toString(),
    domain,
    title: humanizeFallbackTitle(parsedUrl),
    original_title: null,
    description: clampText(`Saved reference from ${domain}.`, MAX_LINK_DESCRIPTION_LENGTH),
    image_url: ytVideoId ? `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg` : null,
    favicon: ytVideoId ? 'https://www.youtube.com/favicon.ico' : buildFallbackFavicon(parsedUrl),
    reading_minutes: 0,
    video_duration: null,
    channel_name: null,
    scrape_status: 'degraded',
    http_status: publicHttpStatus,
    diagnostics: 'Live metadata unavailable; saved with fallback metadata.',
  };
}

export async function scrapeUrlMetadata(
  rawUrl: string | URL,
  timeoutOrOptions: number | ScrapeUrlOptions = 4500,
  targetLangArg?: TranslateTargetLang
): Promise<ScrapedMetadata> {
  const opts: ScrapeUrlOptions =
    typeof timeoutOrOptions === 'number'
      ? { timeoutMs: timeoutOrOptions, targetLang: targetLangArg }
      : { ...timeoutOrOptions, targetLang: timeoutOrOptions.targetLang ?? targetLangArg };
  const timeoutMs = opts.timeoutMs ?? 4500;
  const targetLang = normalizeTranslateTargetLang(opts.targetLang);
  const translateCjk = opts.translateCjk !== false;
  const fetchDeps = opts.fetchDeps;
  const translateFn = opts.translateTitle ?? translateCJKTitleIfNeeded;
  const now = opts.now ?? Date.now;

  const parsedUrl = rawUrl instanceof URL ? rawUrl : validateAndNormalizeUrl(rawUrl);
  const cacheKey = buildScrapeCacheKey(parsedUrl, targetLang, translateCjk);

  if (!opts.bypassCache) {
    const currentTime = now();

    const positiveHit = getCachedScrapeEntry(scrapePositiveCache, cacheKey, currentTime);
    if (positiveHit) {
      return { ...positiveHit, url: parsedUrl.toString() };
    }

    const negativeHit = getCachedScrapeEntry(scrapeNegativeCache, cacheKey, currentTime);
    if (negativeHit) {
      return { ...negativeHit, url: parsedUrl.toString() };
    }

    const pending = scrapeInFlight.get(cacheKey);
    if (pending) {
      const result = await pending;
      return { ...result, url: parsedUrl.toString() };
    }
  }

  const task = (async () => {
    const metadata = await performLiveScrape(
      parsedUrl,
      timeoutMs,
      targetLang,
      translateCjk,
      translateFn,
      fetchDeps
    );
    const finishedAt = now();
    if (metadata.scrape_status === 'ok') {
      scrapeNegativeCache.delete(cacheKey);
      setCachedScrapeEntry(
        scrapePositiveCache,
        cacheKey,
        metadata,
        finishedAt + SCRAPE_CACHE_TTL_MS,
        SCRAPE_CACHE_MAX_ENTRIES
      );
    } else {
      setCachedScrapeEntry(
        scrapeNegativeCache,
        cacheKey,
        metadata,
        finishedAt + SCRAPE_NEGATIVE_CACHE_TTL_MS,
        SCRAPE_NEGATIVE_CACHE_MAX_ENTRIES
      );
    }
    return metadata;
  })();

  scrapeInFlight.set(cacheKey, task);
  try {
    const result = await task;
    return { ...result, url: parsedUrl.toString() };
  } finally {
    if (scrapeInFlight.get(cacheKey) === task) {
      scrapeInFlight.delete(cacheKey);
    }
  }
}
