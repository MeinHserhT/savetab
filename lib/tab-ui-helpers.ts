import { LinkStatus, type Folder, type LinkItem, type TabGroupColor } from './types';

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

export function scrollContainerBy(
  el: HTMLElement | null,
  deltaX: number
): void {
  el?.scrollBy({ left: deltaX, behavior: 'smooth' });
}

export function scrollToBoardColumn(
  folderId: string | null | undefined,
  cardId?: string | null
): void {
  if (typeof document === 'undefined' || !folderId) return;

  if (cardId) {
    const cardEl = document.getElementById(
      `tab-link-card-${cardId}`
    ) as HTMLElement | null;
    if (cardEl) {
      cardEl.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'center',
      });
      cardEl.focus({ preventScroll: true });
      return;
    }
  }

  const colEl = document.getElementById(`tab-group-col-${folderId}`);
  colEl?.scrollIntoView({
    behavior: 'smooth',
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

const INTERNAL_TAG_KEYS = new Set(['saved-tab']);

export type BoardTagFilterMode = 'all' | 'any';
export const MAX_ACTIVE_TAG_FILTERS = 10;

export interface BoardUrlFilterState {
  status: BoardStatusFilter;
  tags: string[];
  tagMode: BoardTagFilterMode;
  folderId: string | null;
}

export interface BoardUrlFilterInput {
  status: BoardStatusFilter;
  tags?: readonly string[];
  tag?: string | null;
  tagMode?: BoardTagFilterMode;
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

/** Deduplicates and normalizes a tag filter list (accepts single tag or array). */
export function normalizeTagFilterList(
  rawTags: string | readonly string[] | null | undefined,
  maxTags = MAX_ACTIVE_TAG_FILTERS
): string[] {
  if (!rawTags) return [];
  const items = typeof rawTags === 'string' ? [rawTags] : rawTags;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (result.length >= maxTags) break;
    const display = normalizeUrlTagParam(item);
    if (!display) continue;
    const key = display.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(display);
  }
  return result;
}

/** Toggles a tag inside an active multi-tag filter list (case-insensitive). */
export function toggleTagInFilterList(
  currentTags: readonly string[],
  rawTag: string
): string[] {
  const display = normalizeUrlTagParam(rawTag);
  if (!display) return [...currentTags];
  const key = display.toLowerCase();
  const normalizedCurrent = normalizeTagFilterList(currentTags);
  const exists = normalizedCurrent.some((tag) => tag.toLowerCase() === key);
  if (exists) {
    return normalizedCurrent.filter((tag) => tag.toLowerCase() !== key);
  }
  if (normalizedCurrent.length >= MAX_ACTIVE_TAG_FILTERS) {
    return normalizedCurrent;
  }
  return [...normalizedCurrent, display];
}

/** Removes a specific tag from an active multi-tag filter list (case-insensitive). */
export function removeTagFromFilterList(
  currentTags: readonly string[],
  rawTag: string
): string[] {
  const key = normalizeTagFilterKey(rawTag);
  if (!key) return [...currentTags];
  return normalizeTagFilterList(currentTags).filter(
    (tag) => tag.toLowerCase() !== key
  );
}

/** Remaps active tag filters when a tag is renamed or merged globally in Tag Manager. */
export function remapTagFiltersAfterRename(
  currentTags: readonly string[],
  sourceTag: string,
  targetTag: string
): string[] {
  const sourceKey = normalizeTagFilterKey(sourceTag);
  const cleanTarget = normalizeUrlTagParam(targetTag);
  if (!sourceKey || !cleanTarget) return normalizeTagFilterList(currentTags);
  const mapped = normalizeTagFilterList(currentTags).map((tag) =>
    tag.toLowerCase() === sourceKey ? cleanTarget : tag
  );
  return normalizeTagFilterList(mapped);
}

function normalizeUrlGroupParam(rawGroup: string | null | undefined): string | null {
  if (typeof rawGroup !== 'string') return null;
  const trimmed = rawGroup.trim();
  if (!trimmed || trimmed.length > MAX_URL_GROUP_ID_LENGTH) {
    return null;
  }
  return trimmed;
}

/** Parses `status`, repeated `tag`, `tagMode`, and `group` query parameters into normalized board filter state. */
export function parseBoardFiltersFromSearch(search: string): BoardUrlFilterState {
  const params = new URLSearchParams(search);
  const rawStatus = params.get('status')?.trim().toLowerCase() as BoardStatusFilter | undefined;
  const status: BoardStatusFilter =
    rawStatus && NON_DEFAULT_STATUS_FILTERS.has(rawStatus) ? rawStatus : 'active';
  const tags = normalizeTagFilterList(params.getAll('tag'));
  const rawTagMode = params.get('tagMode')?.trim().toLowerCase();
  const tagMode: BoardTagFilterMode =
    tags.length > 1 && rawTagMode === 'any' ? 'any' : 'all';
  const folderId = normalizeUrlGroupParam(params.get('group'));
  return { status, tags, tagMode, folderId };
}

/** Builds a query string preserving unrelated params while omitting default/empty filter values. */
export function buildBoardFilterSearch(
  currentSearch: string,
  state: BoardUrlFilterInput
): string {
  const params = new URLSearchParams(currentSearch);
  if (state.status !== 'active' && NON_DEFAULT_STATUS_FILTERS.has(state.status)) {
    params.set('status', state.status);
  } else {
    params.delete('status');
  }

  const normalizedTags = normalizeTagFilterList(
    state.tags !== undefined ? state.tags : state.tag
  );
  params.delete('tag');
  for (const tag of normalizedTags) {
    params.append('tag', tag);
  }

  if (normalizedTags.length > 1 && state.tagMode === 'any') {
    params.set('tagMode', 'any');
  } else {
    params.delete('tagMode');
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

/**
 * Returns status filter pills to display in canonical order.
 * Hides zero-count pills and suppresses 'unread' when no 'reading' tabs exist
 * (since 'unread' would duplicate 'active'), while always keeping the active filter visible.
 */
export function getVisibleStatusFilters(
  statusCounts: BoardStatusCounts,
  archivedBadgeCount: number,
  activeStatusFilter: BoardStatusFilter
): BoardStatusFilter[] {
  const visible: BoardStatusFilter[] = ['active'];
  if (
    (statusCounts.unread > 0 && statusCounts.reading > 0) ||
    activeStatusFilter === 'unread'
  ) {
    visible.push('unread');
  }
  if (statusCounts.reading > 0 || activeStatusFilter === 'reading') {
    visible.push('reading');
  }
  if (archivedBadgeCount > 0 || activeStatusFilter === 'archived') {
    visible.push('archived');
  }
  return visible;
}

export function matchesBoardFilters(
  link: Pick<LinkItem, 'status' | 'tags'>,
  statusFilter: BoardStatusFilter,
  tagFilter?: string | readonly string[] | null,
  tagMode: BoardTagFilterMode = 'all'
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

  const rawItems = !tagFilter
    ? []
    : typeof tagFilter === 'string'
      ? [tagFilter]
      : tagFilter;
  const requiredTagKeys: string[] = [];
  const seenKeys = new Set<string>();
  for (const raw of rawItems) {
    const key = normalizeTagFilterKey(raw);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    requiredTagKeys.push(key);
  }
  if (requiredTagKeys.length === 0) return true;

  const linkTagKeys = new Set(
    getVisibleLinkTags(link.tags).map((tag) => tag.toLowerCase())
  );
  if (tagMode === 'any') {
    return requiredTagKeys.some((key) => linkTagKeys.has(key));
  }
  return requiredTagKeys.every((key) => linkTagKeys.has(key));
}

export function filterLinksByBoardFilters<
  T extends Pick<LinkItem, 'status' | 'tags'>,
>(
  links: readonly T[],
  statusFilter: BoardStatusFilter,
  tagFilter?: string | readonly string[] | null,
  tagMode: BoardTagFilterMode = 'all'
): T[] {
  return links.filter((link) =>
    matchesBoardFilters(link, statusFilter, tagFilter, tagMode)
  );
}

export interface HierarchicalFolderOption {
  id: string;
  label: string;
}

/**
 * Flattens folders into depth-ordered dropdown options (`indent` uses `↳ ` indentation,
 * `path` uses `Parent / Child` breadcrumbs), sorted by `order_index` and cycle-safe.
 */
export function buildHierarchicalFolderOptions(
  folders: readonly Folder[],
  style: 'indent' | 'path' = 'indent'
): HierarchicalFolderOption[] {
  if (folders.length === 0) return [];
  const folderIds = new Set(folders.map((f) => f.id));
  const roots: Folder[] = [];
  const childrenByParent = new Map<string, Folder[]>();

  for (const folder of folders) {
    if (
      folder.parent_id &&
      folder.parent_id !== folder.id &&
      folderIds.has(folder.parent_id)
    ) {
      const list = childrenByParent.get(folder.parent_id) ?? [];
      list.push(folder);
      childrenByParent.set(folder.parent_id, list);
    } else {
      roots.push(folder);
    }
  }

  const byOrder = (a: Folder, b: Folder) => {
    const orderA = Number.isFinite(a.order_index) ? a.order_index : 0;
    const orderB = Number.isFinite(b.order_index) ? b.order_index : 0;
    return orderA - orderB;
  };
  roots.sort(byOrder);
  for (const list of childrenByParent.values()) {
    list.sort(byOrder);
  }

  const options: HierarchicalFolderOption[] = [];
  const visited = new Set<string>();
  const visit = (node: Folder, depth: number, ancestorPath: string) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const fullPath = ancestorPath ? `${ancestorPath} / ${node.name}` : node.name;
    const label =
      style === 'path'
        ? fullPath
        : `${depth > 0 ? `${'\u00A0\u00A0'.repeat(depth)}↳ ` : ''}${node.name}`;
    options.push({ id: node.id, label });
    for (const child of childrenByParent.get(node.id) ?? []) {
      visit(child, depth + 1, fullPath);
    }
  };

  for (const root of roots) visit(root, 0, '');
  const unvisited = folders.filter((folder) => !visited.has(folder.id));
  if (unvisited.length > 0) {
    unvisited.sort(byOrder);
    for (const folder of unvisited) {
      if (!visited.has(folder.id)) visit(folder, 0, '');
    }
  }
  return options;
}

/** Copies text via Clipboard API with a safe offscreen textarea `execCommand('copy')` fallback. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback below.
  }
  if (typeof document === 'undefined' || !document.body) return false;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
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

