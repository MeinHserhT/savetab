import { LinkStatus, type LinkItem, type TabGroupColor } from './types';

export function isGoogleFaviconProxyUrl(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.toLowerCase().includes('google.com/s2/favicons')
  );
}

const CHROME_COLOR_MAP: Record<string, TabGroupColor> = {
  grey: 'zinc',
  gray: 'zinc',
  zinc: 'zinc',
  slate: 'slate',
  blue: 'blue',
  ocean: 'ocean',
  indigo: 'indigo',
  violet: 'violet',
  purple: 'purple',
  fuchsia: 'fuchsia',
  pink: 'pink',
  rose: 'rose',
  crimson: 'crimson',
  red: 'red',
  coral: 'coral',
  orange: 'orange',
  amber: 'amber',
  gold: 'gold',
  yellow: 'yellow',
  lime: 'lime',
  green: 'green',
  emerald: 'emerald',
  mint: 'mint',
  teal: 'teal',
  cyan: 'cyan',
  bronze: 'bronze',
};

export function mapChromeColorToTabGroupColor(
  chromeColor?: string | null
): TabGroupColor | undefined {
  if (typeof chromeColor !== 'string' || !chromeColor) return undefined;
  const key = chromeColor.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(CHROME_COLOR_MAP, key)
    ? CHROME_COLOR_MAP[key]
    : undefined;
}

// Alternates opposing/complementary colors across the color wheel so adjacent groups are maximally distinct
export const CONTRAST_COLOR_SEQUENCE: readonly TabGroupColor[] = [
  'blue',
  'orange',
  'emerald',
  'rose',
  'yellow',
  'violet',
  'cyan',
  'red',
  'lime',
  'fuchsia',
  'amber',
  'ocean',
  'mint',
  'crimson',
  'gold',
  'indigo',
  'coral',
  'teal',
  'purple',
  'green',
  'pink',
  'bronze',
  'slate',
  'zinc',
];

export function pickNextTabGroupColor(existingCount: number): TabGroupColor {
  return (
    CONTRAST_COLOR_SEQUENCE[
      Math.abs(existingCount) % CONTRAST_COLOR_SEQUENCE.length
    ] ?? 'blue'
  );
}

export function getPreferredScrollBehavior(): ScrollBehavior {
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return prefersReducedMotion ? 'auto' : 'smooth';
}

export function scrollContainerBy(
  el: HTMLElement | null,
  deltaX: number
): void {
  el?.scrollBy({ left: deltaX, behavior: getPreferredScrollBehavior() });
}

export function scrollToBoardColumn(
  folderId: string | null | undefined,
  cardId?: string | null
): void {
  if (typeof document === 'undefined' || !folderId) return;
  const behavior = getPreferredScrollBehavior();

  if (cardId) {
    const cardEl = document.getElementById(
      `tab-link-card-${cardId}`
    ) as HTMLElement | null;
    if (cardEl) {
      cardEl.scrollIntoView({
        behavior,
        block: 'center',
        inline: 'center',
      });
      cardEl.focus({ preventScroll: true });
      return;
    }
  }

  const colEl = document.getElementById(`tab-group-col-${folderId}`);
  colEl?.scrollIntoView({
    behavior,
    inline: 'center',
    block: 'nearest',
  });
}

export function resolveOriginFaviconUrl(
  url?: string | null,
  domain?: string | null
): string {
  const rawUrl = typeof url === 'string' ? url.trim() : '';
  if (rawUrl) {
    try {
      const parsed = new URL(
        /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawUrl)
          ? rawUrl
          : `https://${rawUrl}`
      );
      if (parsed.protocol === 'https:') {
        return `${parsed.origin}/favicon.ico`;
      }
      if (
        parsed.protocol === 'http:' &&
        parsed.hostname.includes('.') &&
        !parsed.port &&
        !/^\d+(?:\.\d+){3}$/.test(parsed.hostname)
      ) {
        return `https://${parsed.hostname}/favicon.ico`;
      }
    } catch {
      // Fall back to domain below.
    }
  }

  const rawDomain = typeof domain === 'string' ? domain.trim() : '';
  if (rawDomain) {
    const cleanHost = rawDomain
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .trim();
    if (
      cleanHost &&
      cleanHost.includes('.') &&
      !/\s/.test(cleanHost) &&
      !/^\d+(?:\.\d+){3}(?::\d+)?$/.test(cleanHost)
    ) {
      return `https://${cleanHost}/favicon.ico`;
    }
  }

  return '';
}

export function buildGoogleFaviconUrl(
  domain?: string | null,
  url?: string | null,
  size = 64
): string {
  let host = typeof domain === 'string' ? domain.trim() : '';
  if (!host && typeof url === 'string' && url.trim()) {
    try {
      host = new URL(url.trim()).hostname;
    } catch {
      host = '';
    }
  }
  if (!host) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    host
  )}&sz=${size}`;
}

/**
 * Returns an ordered, deduplicated list of favicon URLs to try for a saved tab:
 * 1) Explicit non-proxy site favicon (if stored)
 * 2) Direct origin `/favicon.ico` (works for sites unindexed by Google's favicon cache)
 * 3) Google s2/favicons fallback (for sites whose icon lives at a non-root path)
 */
export function getFaviconCandidates(
  favicon?: string | null,
  domain?: string | null,
  url?: string | null
): string[] {
  const candidates: string[] = [];
  const pushUnique = (candidate: string) => {
    const trimmed = candidate.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  const trimmedFavicon = typeof favicon === 'string' ? favicon.trim() : '';
  const isStoredGoogleProxy = isGoogleFaviconProxyUrl(trimmedFavicon);

  if (trimmedFavicon && !isStoredGoogleProxy) {
    pushUnique(trimmedFavicon);
  }

  const originFavicon = resolveOriginFaviconUrl(url, domain);
  if (originFavicon) {
    pushUnique(originFavicon);
  }

  const googleFallback = buildGoogleFaviconUrl(domain, url, 64);
  if (googleFallback) {
    pushUnique(googleFallback);
  } else if (isStoredGoogleProxy) {
    pushUnique(trimmedFavicon.replace(/([?&]sz=)\d+/i, '$164'));
  }

  return candidates;
}

export type BoardStatusFilter = 'active' | 'unread' | 'reading' | 'archived';

export interface BoardStatusCounts {
  active: number;
  unread: number;
  reading: number;
  archived: number;
}

export interface TagCountEntry {
  tag: string;
  count: number;
}

const INTERNAL_TAG_KEYS = new Set(['saved-tab']);

export interface BoardUrlFilterState {
  status: BoardStatusFilter;
  tag: string | null;
  folderId: string | null;
}

const NON_DEFAULT_STATUS_FILTERS = new Set<BoardStatusFilter>([
  'unread',
  'reading',
  'archived',
]);
const MAX_URL_TAG_LENGTH = 64;
const MAX_URL_GROUP_ID_LENGTH = 128;

/** Normalizes a tag label for case-insensitive matching (strips leading `#`, trims whitespace). */
export function normalizeTagFilterKey(rawTag: string | null | undefined): string {
  if (typeof rawTag !== 'string') return '';
  return rawTag.trim().replace(/^#+/, '').trim().toLowerCase();
}

function normalizeUrlTagParam(rawTag: string | null | undefined): string | null {
  if (typeof rawTag !== 'string') return null;
  const display = rawTag.trim().replace(/^#+/, '').trim();
  const key = display.toLowerCase();
  if (!key || INTERNAL_TAG_KEYS.has(key) || display.length > MAX_URL_TAG_LENGTH) {
    return null;
  }
  return display;
}

function normalizeUrlGroupParam(rawGroup: string | null | undefined): string | null {
  if (typeof rawGroup !== 'string') return null;
  const trimmed = rawGroup.trim();
  if (!trimmed || trimmed.length > MAX_URL_GROUP_ID_LENGTH) {
    return null;
  }
  return trimmed;
}

/** Parses `status`, `tag`, and `group` query parameters into normalized board filter state. */
export function parseBoardFiltersFromSearch(search: string): BoardUrlFilterState {
  const params = new URLSearchParams(search);
  const rawStatus = params.get('status')?.trim().toLowerCase() as BoardStatusFilter | undefined;
  const status: BoardStatusFilter =
    rawStatus && NON_DEFAULT_STATUS_FILTERS.has(rawStatus) ? rawStatus : 'active';
  const tag = normalizeUrlTagParam(params.get('tag'));
  const folderId = normalizeUrlGroupParam(params.get('group'));
  return { status, tag, folderId };
}

/** Builds a query string preserving unrelated params while omitting default/empty filter values. */
export function buildBoardFilterSearch(
  currentSearch: string,
  state: BoardUrlFilterState
): string {
  const params = new URLSearchParams(currentSearch);
  if (state.status !== 'active' && NON_DEFAULT_STATUS_FILTERS.has(state.status)) {
    params.set('status', state.status);
  } else {
    params.delete('status');
  }

  const normalizedTag = normalizeUrlTagParam(state.tag);
  if (normalizedTag) {
    params.set('tag', normalizedTag);
  } else {
    params.delete('tag');
  }

  const normalizedGroup = normalizeUrlGroupParam(state.folderId);
  if (normalizedGroup) {
    params.set('group', normalizedGroup);
  } else {
    params.delete('group');
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

/** Returns user-visible tags for a link, excluding blank values and internal default tags (`saved-tab`). */
export function getVisibleLinkTags(tags?: readonly string[] | null): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const display = raw.trim().replace(/^#+/, '').trim();
    const key = display.toLowerCase();
    if (!key || INTERNAL_TAG_KEYS.has(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(display);
  }
  return result;
}

export function countLinksByStatus(
  links: readonly Pick<LinkItem, 'status'>[]
): BoardStatusCounts {
  let unread = 0;
  let reading = 0;
  let archived = 0;
  for (const link of links) {
    if (link.status === LinkStatus.ARCHIVED) {
      archived += 1;
    } else if (link.status === LinkStatus.READING) {
      reading += 1;
    } else {
      unread += 1;
    }
  }
  return {
    active: unread + reading,
    unread,
    reading,
    archived,
  };
}

export function matchesBoardFilters(
  link: Pick<LinkItem, 'status' | 'tags'>,
  statusFilter: BoardStatusFilter,
  tagFilter?: string | null
): boolean {
  if (statusFilter === 'active') {
    if (link.status === LinkStatus.ARCHIVED) return false;
  } else if (statusFilter === 'unread') {
    if (link.status === LinkStatus.READING || link.status === LinkStatus.ARCHIVED) {
      return false;
    }
  } else if (statusFilter === 'reading') {
    if (link.status !== LinkStatus.READING) return false;
  } else if (statusFilter === 'archived') {
    if (link.status !== LinkStatus.ARCHIVED) return false;
  }

  const normalizedTag = normalizeTagFilterKey(tagFilter);
  if (!normalizedTag) return true;

  const visibleTags = getVisibleLinkTags(link.tags);
  return visibleTags.some((tag) => tag.toLowerCase() === normalizedTag);
}

export function filterLinksByBoardFilters<
  T extends Pick<LinkItem, 'status' | 'tags'>,
>(
  links: readonly T[],
  statusFilter: BoardStatusFilter,
  tagFilter?: string | null
): T[] {
  return links.filter((link) =>
    matchesBoardFilters(link, statusFilter, tagFilter)
  );
}

/** Collects unique visible tags across links with per-link counts, sorted by count desc then A–Z. */
export function collectAvailableTags(
  links: readonly Pick<LinkItem, 'tags'>[]
): TagCountEntry[] {
  const map = new Map<string, { tag: string; count: number }>();
  for (const link of links) {
    const visibleTags = getVisibleLinkTags(link.tags);
    for (const tag of visibleTags) {
      const key = tag.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { tag, count: 1 });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' });
  });
}

export function formatLinksAsPlainUrls(
  links: readonly Pick<LinkItem, 'url'>[]
): string {
  return links
    .map((link) => (typeof link.url === 'string' ? link.url.trim() : ''))
    .filter(Boolean)
    .join('\n');
}

export function escapeMarkdownLinkText(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\[\]])/g, '\\$1');
}

export function escapeMarkdownLinkUrl(url: string): string {
  return url
    .trim()
    .replace(/\s+/g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E');
}

export function formatLinksAsMarkdown(
  links: readonly Pick<LinkItem, 'title' | 'url' | 'domain'>[]
): string {
  const lines: string[] = [];
  for (const link of links) {
    const rawUrl = typeof link.url === 'string' ? link.url.trim() : '';
    if (!rawUrl) continue;
    const rawLabel =
      (typeof link.title === 'string' && link.title.trim()) ||
      (typeof link.domain === 'string' && link.domain.trim()) ||
      rawUrl;
    const escapedTitle = escapeMarkdownLinkText(rawLabel) || rawUrl;
    const escapedUrl = escapeMarkdownLinkUrl(rawUrl);
    lines.push(`- [${escapedTitle}](${escapedUrl})`);
  }
  return lines.join('\n');
}

