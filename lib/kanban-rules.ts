import { Folder, LinkItem, LinkStatus, MAX_LINK_URL_LENGTH } from './types';

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&mdash;': '—',
  '&ndash;': '–',
};

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(
      /&(?:amp|lt|gt|quot|#39|#x27|apos|nbsp|mdash|ndash);/gi,
      (entity) => HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function getDescendantFolderIds(folders: Folder[], rootFolderId: string): Set<string> {
  const result = new Set<string>([rootFolderId]);
  let added = true;
  while (added) {
    added = false;
    for (const folder of folders) {
      if (folder.parent_id && result.has(folder.parent_id) && !result.has(folder.id)) {
        result.add(folder.id);
        added = true;
      }
    }
  }
  return result;
}

const LEGACY_MOCK_LINK_URLS = new Set([
  'https://grid-systems.ch/essays/muller-brockmann-modular-proportions',
  'https://raft.github.io/papers/raft-extended-linearizability.pdf',
  'https://inkandswitch.com/local-first/crdt-automerge-sync',
  'https://v8.dev/blog/liftoff-wasm-baseline-simd-pipeline',
  'https://w3c.github.io/design-tokens/format-specification',
  'https://arxiv.org/abs/2312.11805',
]);

const LEGACY_SEED_FOLDER_NAMES = new Set([
  'Distributed Systems',
  'Compilers & Runtime',
  'UI & Design Systems',
  'Reading Later',
  'AI Research',
  'Alpha Private Group',
]);

export function isLegacyMockLink(link: {
  id?: unknown;
  url?: unknown;
  image_url?: unknown;
  favicon?: unknown;
}): boolean {
  const url = typeof link.url === 'string' ? link.url.trim() : '';
  if (LEGACY_MOCK_LINK_URLS.has(url)) return true;
  if (
    typeof link.image_url === 'string' &&
    link.image_url.startsWith('/covers/')
  ) {
    return true;
  }
  if (typeof link.favicon === 'string' && link.favicon.startsWith('/covers/')) {
    return true;
  }
  return typeof link.id === 'string' && /^lnk-0[1-5](-|$)/.test(link.id);
}

export function isLegacySeedFolder(folder: {
  id?: unknown;
  name?: unknown;
}): boolean {
  const id = typeof folder.id === 'string' ? folder.id.trim() : '';
  const name = typeof folder.name === 'string' ? folder.name.trim() : '';
  if (
    id.startsWith('fld-dist') ||
    id.startsWith('fld-compilers') ||
    id.startsWith('fld-swiss') ||
    id.startsWith('fld-eng')
  ) {
    return true;
  }
  return LEGACY_SEED_FOLDER_NAMES.has(name);
}

export function isYouTubeLink(url: string, domain?: string): boolean {
  const lowerDomain = (domain || '').toLowerCase();
  const lowerUrl = (url || '').toLowerCase();
  return (
    lowerDomain === 'youtube.com' ||
    lowerDomain.endsWith('.youtube.com') ||
    lowerDomain === 'youtu.be' ||
    lowerDomain === 'youtube-nocookie.com' ||
    lowerUrl.includes('youtube.com/') ||
    lowerUrl.includes('youtu.be/')
  );
}

export function resolveYouTubeChannelFromLink(link: {
  url?: string;
  domain?: string;
  channel_name?: string | null;
  description?: string | null;
}): string | null {
  if (typeof link.channel_name === 'string' && link.channel_name.trim()) {
    return link.channel_name.trim();
  }
  if (typeof link.description === 'string' && link.description.trim()) {
    const match = link.description
      .trim()
      .match(
        /^YouTube video by\s+(.+?)(?:\s*\((?:https?:\/\/|www\.|youtube\.com|youtu\.be)[^)]*\))?\.?$/i
      );
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return null;
}

export function normalizeLinkSourceDomain(
  link: Pick<LinkItem, 'url' | 'domain'>
): string {
  const rawDomain = (link.domain || '').trim();
  if (rawDomain) {
    return rawDomain.replace(/^(www|m)\./i, '').toLowerCase();
  }
  try {
    const parsed = new URL(link.url);
    return parsed.hostname.replace(/^(www|m)\./i, '').toLowerCase();
  } catch {
    return 'unknown';
  }
}

export interface TabSubGroup {
  key: string;
  label: string;
  kind: 'youtube-channel' | 'domain';
  favicon: string | null;
  domain: string;
  links: LinkItem[];
}

export type ClusteredGroupItem =
  | { type: 'subgroup'; subGroup: TabSubGroup }
  | { type: 'link'; link: LinkItem };

export interface ClusteredGroupResult {
  subGroups: TabSubGroup[];
  standaloneLinks: LinkItem[];
  items: ClusteredGroupItem[];
}

// Real cross-site trackers only (plus any `utm_*`). Site-specific params such as
// `ref`/`source` can select content, so they are kept. YouTube's si/feature/pp need
// no entry: YouTube URLs are keyed by video id first.
const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
]);

function isTrackingQueryParam(key: string): boolean {
  const lowerKey = key.toLowerCase();
  return lowerKey.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lowerKey);
}

function extractCanonicalYouTubeVideoId(parsed: URL, host: string): string | null {
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0];
    return id && id.length >= 6 ? id : null;
  }
  if (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com'
  ) {
    const vParam = parsed.searchParams.get('v');
    if (vParam && vParam.trim()) {
      return vParam.trim();
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' ||
        parts[0] === 'embed' ||
        parts[0] === 'live' ||
        parts[0] === 'v')
    ) {
      return parts[1];
    }
  }
  return null;
}

export function extractYouTubeVideoIdFromUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
    const candidate = hasScheme ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    const host = parsed.hostname
      .replace(/^(www|m|mobile)\./i, '')
      .toLowerCase();
    return extractCanonicalYouTubeVideoId(parsed, host);
  } catch {
    return null;
  }
}

/**
 * Parses user input as an http(s) URL (bare `example.com/x` gets `https://`).
 * Throws for empty input and any other scheme, including opaque ones such as
 * `javascript:` / `mailto:`. Hosts without a dot (`localhost:3000`) are accepted;
 * the server scraper adds its own dotted-host check.
 */
export function parseHttpUrl(rawInput: string): URL {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('URL cannot be empty.');
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  // `scheme:` not followed by a digit is an opaque URL, not `host:port`.
  const isOpaque = !hasScheme && /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/.test(trimmed);
  const parsed = isOpaque
    ? new URL(trimmed)
    : new URL(hasScheme ? trimmed : `https://${trimmed}`);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }
  return parsed;
}

/**
 * Normalized absolute http(s) URL (`href`) or '' (other schemes, relative paths, non-strings,
 * longer than `maxLength`). Used for stored `image_url`/`favicon`/link URLs, which the
 * Firestore rules only accept as http(s).
 */
export function toHttpUrlOrEmpty(value: unknown, maxLength = MAX_LINK_URL_LENGTH): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href.length <= maxLength ? parsed.href : '';
  } catch {
    return '';
  }
}

export function isLinkStatus(value: unknown): value is LinkStatus {
  return Object.values(LinkStatus).includes(value as LinkStatus);
}

/**
 * Rejects a link patch before it is applied locally or written to Firestore: the folder
 * must be one of the user's folders (`null` = ungrouped), the status a `LinkStatus`, the
 * title a string and `image_url` empty or http(s). Returns null when the patch is valid.
 */
export function validateLinkPatch(
  patch: { folder_id?: string | null; status?: unknown; title?: unknown; image_url?: unknown },
  folders: readonly Folder[]
): 'unknown-folder' | 'invalid-status' | 'invalid-title' | 'invalid-image-url' | null {
  if (
    patch.folder_id !== undefined &&
    patch.folder_id !== null &&
    !folders.some((folder) => folder.id === patch.folder_id)
  ) {
    return 'unknown-folder';
  }
  if (patch.status !== undefined && !isLinkStatus(patch.status)) return 'invalid-status';
  if (patch.title !== undefined && typeof patch.title !== 'string') return 'invalid-title';
  if (
    patch.image_url !== undefined &&
    patch.image_url !== null &&
    patch.image_url !== '' &&
    !toHttpUrlOrEmpty(patch.image_url)
  ) {
    return 'invalid-image-url';
  }
  return null;
}

/**
 * Identity key for duplicate detection. Only the host is case-insensitive; path,
 * query keys/values and the full fragment are preserved because they select
 * content (bit.ly codes, Gmail `#inbox/<id>`, Sheets `#gid=`, SPA `#/route`).
 * Drops scheme, `www.`/`m.` prefixes, trailing slashes, tracker params and param order.
 */
export function normalizeLinkUrlKey(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
    // Opaque URLs (`mailto:`, `tel:`, …) have no host: the whole address is the
    // identity. A digit after the colon means `host:port` (e.g. `localhost:3000`).
    if (!hasScheme && /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/.test(trimmed)) {
      const colon = trimmed.indexOf(':');
      return `${trimmed.slice(0, colon).toLowerCase()}${trimmed.slice(colon)}`;
    }
    const candidate = hasScheme ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    const host = parsed.hostname
      .replace(/^(www|m|mobile)\./i, '')
      .toLowerCase();
    const ytId = extractCanonicalYouTubeVideoId(parsed, host);
    if (ytId) {
      return `youtube.com/watch?v=${ytId}`;
    }

    // `parsed.port` is '' for the scheme's default port (:443/:80), so only a
    // non-default port (localhost:3000 vs :5173) stays part of the key.
    const port = parsed.port ? `:${parsed.port}` : '';
    const userInfo = parsed.username
      ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@`
      : '';
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    const keptParams: Array<[string, string]> = [];
    parsed.searchParams.forEach((value, key) => {
      if (!isTrackingQueryParam(key)) {
        keptParams.push([key, value]);
      }
    });
    keptParams.sort((a, b) =>
      a[0] !== b[0] ? a[0].localeCompare(b[0]) : a[1].localeCompare(b[1])
    );
    const queryString =
      keptParams.length > 0
        ? `?${keptParams
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
            .join('&')}`
        : '';

    // `parsed.hash` is '' for both `x` and `x#`, so a bare trailing `#` still matches.
    return `${userInfo}${host}${port}${path}${queryString}${parsed.hash}`;
  } catch {
    return trimmed
      .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
      .replace(/^(www|m|mobile)\./i, '')
      .replace(/\/+$/, '');
  }
}

export function getLinkSourceBucketKey(
  link: Pick<LinkItem, 'id' | 'url' | 'domain' | 'channel_name' | 'description'>
): string {
  const isYt = isYouTubeLink(link.url, link.domain);
  if (isYt) {
    const channelName = resolveYouTubeChannelFromLink(link);
    if (channelName) {
      return `yt-channel:${channelName.toLowerCase()}`;
    }
    const urlKey = normalizeLinkUrlKey(link.url);
    return urlKey ? `yt-url:${urlKey}` : `yt-unresolved:${link.id}`;
  }
  const normDomain = normalizeLinkSourceDomain(link);
  return `domain:${normDomain}`;
}

export function isConsolidatableSourceBucketKey(bucketKey: string): boolean {
  if (!bucketKey) return false;
  if (bucketKey.startsWith('yt-channel:')) {
    return bucketKey.slice('yt-channel:'.length).trim().length > 0;
  }
  if (bucketKey.startsWith('yt-url:')) {
    return bucketKey.slice('yt-url:'.length).trim().length > 0;
  }
  if (bucketKey.startsWith('domain:')) {
    const domain = bucketKey.slice('domain:'.length).trim();
    return Boolean(domain && domain !== 'unknown');
  }
  return false;
}

function compareLinksByFirstAppearance(
  a: LinkItem,
  b: LinkItem,
  folderOrderMap: ReadonlyMap<string, number>
): number {
  const timeA = a.created_at ? Date.parse(a.created_at) : NaN;
  const timeB = b.created_at ? Date.parse(b.created_at) : NaN;
  if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
    return timeA - timeB;
  }
  if (a.created_at && b.created_at && a.created_at !== b.created_at) {
    return a.created_at.localeCompare(b.created_at);
  }
  const folderOrderA = a.folder_id
    ? (folderOrderMap.get(a.folder_id) ?? Number.MAX_SAFE_INTEGER)
    : Number.MAX_SAFE_INTEGER;
  const folderOrderB = b.folder_id
    ? (folderOrderMap.get(b.folder_id) ?? Number.MAX_SAFE_INTEGER)
    : Number.MAX_SAFE_INTEGER;
  if (folderOrderA !== folderOrderB) {
    return folderOrderA - folderOrderB;
  }
  if (a.order_index !== b.order_index) {
    return a.order_index - b.order_index;
  }
  return a.id.localeCompare(b.id);
}

const GENERIC_PLACEHOLDER_TITLES = new Set([
  '- youtube',
  'youtube',
  'watch - youtube',
  'watch — youtube.com',
  'before you continue to youtube',
  'just a moment...',
  'attention required! | cloudflare',
  'access denied',
]);

export function isPlaceholderLikeTitle(
  title: string | null | undefined,
  domain?: string
): boolean {
  const trimmed = (title || '').trim().toLowerCase();
  if (trimmed.length <= 1) return true;
  if (
    GENERIC_PLACEHOLDER_TITLES.has(trimmed) ||
    trimmed.startsWith('youtube clip (')
  ) {
    return true;
  }
  if (domain && trimmed === domain.trim().toLowerCase()) {
    return true;
  }
  return false;
}

function mergeDuplicateLinkMetadata(kept: LinkItem, duplicate: LinkItem): {
  merged: LinkItem;
  changed: boolean;
} {
  let changed = false;
  const next: LinkItem = { ...kept };

  if (
    isPlaceholderLikeTitle(kept.title, kept.domain) &&
    !isPlaceholderLikeTitle(duplicate.title, duplicate.domain) &&
    duplicate.title.trim()
  ) {
    next.title = duplicate.title;
    changed = true;
  }

  const keptChannel = resolveYouTubeChannelFromLink(kept);
  const dupChannel = resolveYouTubeChannelFromLink(duplicate);
  if (!keptChannel && dupChannel) {
    next.channel_name = dupChannel;
    changed = true;
  }

  if (!kept.video_duration && duplicate.video_duration) {
    next.video_duration = duplicate.video_duration;
    changed = true;
  }

  if (!kept.image_url && duplicate.image_url) {
    next.image_url = duplicate.image_url;
    changed = true;
  }

  if (!kept.favicon && duplicate.favicon) {
    next.favicon = duplicate.favicon;
    changed = true;
  }

  if (
    (!kept.description || kept.description.startsWith('Saved web reference')) &&
    duplicate.description &&
    !duplicate.description.startsWith('Saved web reference')
  ) {
    next.description = duplicate.description;
    changed = true;
  }

  return { merged: next, changed };
}

/**
 * Finds the earliest existing tab with the exact same normalized URL key.
 */
export function findDuplicateLinkByUrl(
  rawUrl: string,
  existingLinks: LinkItem[],
  folders: Folder[] = [],
  excludeLinkId?: string
): LinkItem | null {
  const targetKey = normalizeLinkUrlKey(rawUrl);
  if (!targetKey) return null;

  const folderOrderMap = new Map<string, number>();
  folders.forEach((folder, idx) => {
    folderOrderMap.set(folder.id, folder.order_index ?? idx);
  });

  const matches = existingLinks.filter((item) => {
    if (excludeLinkId && item.id === excludeLinkId) return false;
    return normalizeLinkUrlKey(item.url) === targetKey;
  });

  if (matches.length === 0) return null;

  matches.sort((a, b) => compareLinksByFirstAppearance(a, b, folderOrderMap));
  return matches[0] ?? null;
}

export interface DeduplicateLinksResult {
  links: LinkItem[];
  removedLinks: LinkItem[];
  updatedKeptLinks: LinkItem[];
}

/**
 * Hides duplicate tabs (both old and newly added) that share the same normalized URL
 * from the returned list. Keeps the earliest tab, merges any richer metadata from
 * duplicates into the kept tab, and normalizes contiguous 0..n-1 `order_index` values
 * in each group lane. `removedLinks` is informational only: callers must never
 * hard-delete them from storage.
 */
export function deduplicateLinks(
  allLinks: LinkItem[],
  folders: Folder[] = [],
  pinnedLinkIds?: ReadonlySet<string>
): DeduplicateLinksResult {
  if (allLinks.length <= 1) {
    return { links: allLinks, removedLinks: [], updatedKeptLinks: [] };
  }

  const folderOrderMap = new Map<string, number>();
  folders.forEach((folder, idx) => {
    folderOrderMap.set(folder.id, folder.order_index ?? idx);
  });

  const sortedByAppearance = allLinks
    .slice()
    .sort((a, b) => {
      const aPinned = Boolean(pinnedLinkIds?.has(a.id));
      const bPinned = Boolean(pinnedLinkIds?.has(b.id));
      if (aPinned !== bPinned) {
        return aPinned ? -1 : 1;
      }
      return compareLinksByFirstAppearance(a, b, folderOrderMap);
    });

  const keptByUrlKey = new Map<string, LinkItem>();
  const changedKeptIds = new Set<string>();
  const removedLinks: LinkItem[] = [];
  const removedIds = new Set<string>();

  for (const link of sortedByAppearance) {
    const urlKey = normalizeLinkUrlKey(link.url);
    if (!urlKey) {
      keptByUrlKey.set(`__id__:${link.id}`, link);
      continue;
    }

    const existingKept = keptByUrlKey.get(urlKey);
    if (!existingKept) {
      keptByUrlKey.set(urlKey, link);
    } else {
      removedLinks.push(link);
      removedIds.add(link.id);
      const { merged, changed } = mergeDuplicateLinkMetadata(existingKept, link);
      if (changed) {
        keptByUrlKey.set(urlKey, merged);
        changedKeptIds.add(merged.id);
      }
    }
  }

  if (removedLinks.length === 0) {
    return { links: allLinks, removedLinks: [], updatedKeptLinks: [] };
  }

  const keptById = new Map<string, LinkItem>();
  for (const item of keptByUrlKey.values()) {
    keptById.set(item.id, item);
  }

  const getFolderLaneKey = (folderId: string | null | undefined): string =>
    folderId && folderId.trim() ? folderId.trim() : '__ungrouped__';

  const laneKeys: string[] = [];
  const laneMap = new Map<string, LinkItem[]>();
  for (const link of allLinks) {
    if (removedIds.has(link.id)) continue;
    const updatedItem = keptById.get(link.id) ?? link;
    const key = getFolderLaneKey(updatedItem.folder_id);
    if (!laneMap.has(key)) {
      laneKeys.push(key);
      laneMap.set(key, []);
    }
    laneMap.get(key)!.push(updatedItem);
  }

  const normalizedLinks: LinkItem[] = [];
  const updatedKeptLinks: LinkItem[] = [];

  for (const key of laneKeys) {
    const laneItems = sortGroupLinks(laneMap.get(key) ?? []);
    laneItems.forEach((item, idx) => {
      const normalizedItem =
        item.order_index !== idx ? { ...item, order_index: idx } : item;
      normalizedLinks.push(normalizedItem);
      if (changedKeptIds.has(item.id)) {
        updatedKeptLinks.push(normalizedItem);
      }
    });
  }

  return {
    links: normalizedLinks,
    removedLinks,
    updatedKeptLinks,
  };
}

/**
 * Finds the existing group (folder_id) where a candidate link's YouTube channel
 * or website domain appeared first. Returns null if no existing group has a matching tab.
 */
export function findExistingGroupForLinkSource(
  candidateLink: Pick<
    LinkItem,
    'id' | 'url' | 'domain' | 'channel_name' | 'description'
  >,
  existingLinks: LinkItem[],
  folders: Folder[] = [],
  excludeLinkId?: string
): string | null {
  const bucketKey = getLinkSourceBucketKey(candidateLink);
  if (!isConsolidatableSourceBucketKey(bucketKey)) {
    return null;
  }

  const validFolderIds = new Set(folders.map((f) => f.id));
  const folderOrderMap = new Map<string, number>();
  folders.forEach((folder, idx) => {
    folderOrderMap.set(folder.id, folder.order_index ?? idx);
  });

  const candidateUrlKey = normalizeLinkUrlKey(candidateLink.url);

  const matchingLinks = existingLinks.filter((item) => {
    if (item.id === candidateLink.id || (excludeLinkId && item.id === excludeLinkId)) {
      return false;
    }
    if (!item.folder_id || !item.folder_id.trim()) {
      return false;
    }
    if (validFolderIds.size > 0 && !validFolderIds.has(item.folder_id)) {
      return false;
    }
    const itemBucketKey = getLinkSourceBucketKey(item);
    if (itemBucketKey === bucketKey) {
      return true;
    }
    if (candidateUrlKey && normalizeLinkUrlKey(item.url) === candidateUrlKey) {
      return true;
    }
    return false;
  });

  if (matchingLinks.length === 0) {
    return null;
  }

  const sortedMatches = matchingLinks
    .slice()
    .sort((a, b) => compareLinksByFirstAppearance(a, b, folderOrderMap));

  return sortedMatches[0]?.folder_id ?? null;
}

export interface ConsolidateLinksResult {
  links: LinkItem[];
  removedDuplicateLinks: LinkItem[];
  updatedKeptLinks: LinkItem[];
}

/**
 * Deduplicates identical URLs (hiding old and new duplicates from the returned
 * list; callers must never hard-delete them) while keeping each distinct link in
 * its assigned Tab Group so dragging a single link out of a sub-group never pulls
 * the rest of the sub-group into the new Tab Group.
 */
export function consolidateLinksAcrossGroups(
  allLinks: LinkItem[],
  folders: Folder[] = [],
  pinnedLinkIds?: ReadonlySet<string>
): ConsolidateLinksResult {
  if (allLinks.length <= 1) {
    return {
      links: allLinks,
      removedDuplicateLinks: [],
      updatedKeptLinks: [],
    };
  }

  const deduplicated = deduplicateLinks(allLinks, folders, pinnedLinkIds);
  return {
    links: deduplicated.links,
    removedDuplicateLinks: deduplicated.removedLinks,
    updatedKeptLinks: deduplicated.updatedKeptLinks,
  };
}

export function sortGroupLinks(links: LinkItem[]): LinkItem[] {
  return links.slice().sort((a, b) => {
    if (a.order_index !== b.order_index) {
      return a.order_index - b.order_index;
    }
    return a.created_at.localeCompare(b.created_at);
  });
}

/**
 * Links present in both lists whose `order_index` or `folder_id` differs in `next`
 * (returned as their `next` version): the writes a reorder/insert must sync.
 */
export function changedOrderLinks(prev: LinkItem[], next: LinkItem[]): LinkItem[] {
  const prevById = new Map(prev.map((item) => [item.id, item]));
  return next.filter((item) => {
    const before = prevById.get(item.id);
    return (
      before !== undefined &&
      (before.order_index !== item.order_index || before.folder_id !== item.folder_id)
    );
  });
}

export interface MoveAndReorderGroupLinkOptions {
  linkId: string;
  targetFolderId: string | null;
  targetLinkId?: string | null;
  position?: 'before' | 'after';
  targetIndex?: number;
}

/**
 * Pure deterministic transition for moving a link within the same Kanban lane (folder)
 * or across different Kanban lanes while normalizing contiguous 0..n-1 `order_index`
 * values in each affected lane.
 */
export function moveAndReorderGroupLinks(
  allLinks: LinkItem[],
  options: MoveAndReorderGroupLinkOptions
): LinkItem[] {
  const movingLink = allLinks.find((item) => item.id === options.linkId);
  if (!movingLink) {
    return allLinks;
  }

  const getFolderLaneKey = (folderId: string | null | undefined): string =>
    folderId && folderId.trim() ? folderId.trim() : '__ungrouped__';

  const targetLaneKey = getFolderLaneKey(options.targetFolderId);
  const resolvedTargetFolderId =
    targetLaneKey === '__ungrouped__' ? null : targetLaneKey;

  // Collect all distinct lane keys in deterministic order
  const laneKeys: string[] = [];
  const laneMap = new Map<string, LinkItem[]>();

  const ensureLane = (key: string) => {
    if (!laneMap.has(key)) {
      laneKeys.push(key);
      laneMap.set(key, []);
    }
  };

  for (const link of allLinks) {
    const key = getFolderLaneKey(link.folder_id);
    ensureLane(key);
    laneMap.get(key)!.push(link);
  }
  ensureLane(targetLaneKey);

  // Sort every lane by current order_index and remove the moving link from its source lane
  for (const key of laneKeys) {
    const sorted = sortGroupLinks(laneMap.get(key) ?? []).filter(
      (item) => item.id !== options.linkId
    );
    laneMap.set(key, sorted);
  }

  const destList = laneMap.get(targetLaneKey) ?? [];
  const nowIso = new Date().toISOString();
  const transitionedLink: LinkItem = {
    ...movingLink,
    folder_id: resolvedTargetFolderId,
    updated_at: nowIso,
  };

  let insertIndex = destList.length;
  const isCrossFolderMove =
    getFolderLaneKey(movingLink.folder_id) !== targetLaneKey;

  if (options.targetLinkId && options.targetLinkId !== options.linkId) {
    const rawTargetIdx = destList.findIndex(
      (item) => item.id === options.targetLinkId
    );
    if (rawTargetIdx !== -1) {
      insertIndex =
        options.position === 'after' ? rawTargetIdx + 1 : rawTargetIdx;
    } else if (options.position === 'before') {
      insertIndex = 0;
    }
  } else if (typeof options.targetIndex === 'number') {
    insertIndex = Math.max(0, Math.min(destList.length, options.targetIndex));
  } else if (isCrossFolderMove && destList.length > 0) {
    const movingBucketKey = describeLinkSourceBucket(movingLink).bucketKey;
    let lastSameSourceIdx = -1;
    for (let i = destList.length - 1; i >= 0; i--) {
      if (describeLinkSourceBucket(destList[i]).bucketKey === movingBucketKey) {
        lastSameSourceIdx = i;
        break;
      }
    }
    if (lastSameSourceIdx !== -1) {
      insertIndex = lastSameSourceIdx + 1;
    } else if (options.position === 'before') {
      insertIndex = 0;
    }
  } else if (options.position === 'before') {
    insertIndex = 0;
  }

  destList.splice(insertIndex, 0, transitionedLink);
  laneMap.set(targetLaneKey, destList);

  const originalFolderById = new Map<string, string | null>(
    allLinks.map((item) => [item.id, item.folder_id ?? null])
  );

  const normalizedById = new Map<string, LinkItem>();
  for (const key of laneKeys) {
    const list = laneMap.get(key) ?? [];
    list.forEach((item, idx) => {
      const isMovedItem = item.id === options.linkId;
      normalizedById.set(item.id, {
        ...item,
        folder_id: isMovedItem
          ? resolvedTargetFolderId
          : (originalFolderById.get(item.id) ?? item.folder_id ?? null),
        order_index: idx,
      });
    });
  }

  // Return links ordered by lane and order_index
  const result: LinkItem[] = [];
  for (const key of laneKeys) {
    const list = laneMap.get(key) ?? [];
    for (const item of list) {
      const normalized = normalizedById.get(item.id);
      if (normalized) {
        result.push(normalized);
      }
    }
  }

  return result;
}

/**
 * Inserts a brand-new tab into its lane (`newLink.folder_id`): an explicit drop target in
 * that lane wins (`position` defaults to after); otherwise the tab goes right after the
 * last tab from the same website / YouTube channel, else at the end of the lane.
 * A target that is not in the lane is ignored.
 */
export function placeNewLinkInLane(
  allLinks: LinkItem[],
  newLink: LinkItem,
  targetLinkId?: string | null,
  position?: 'before' | 'after'
): LinkItem[] {
  const others = allLinks.filter((item) => item.id !== newLink.id);
  const lane = sortGroupLinks(
    others.filter((item) => (item.folder_id ?? null) === (newLink.folder_id ?? null))
  );
  let target =
    targetLinkId && lane.some((item) => item.id === targetLinkId)
      ? targetLinkId
      : null;
  const resolvedPosition: 'before' | 'after' = target ? (position ?? 'after') : 'after';
  if (!target) {
    const bucketKey = getLinkSourceBucketKey(newLink);
    for (let i = lane.length - 1; i >= 0; i--) {
      if (getLinkSourceBucketKey(lane[i]) === bucketKey) {
        target = lane[i].id;
        break;
      }
    }
  }
  return moveAndReorderGroupLinks([...others, newLink], {
    linkId: newLink.id,
    targetFolderId: newLink.folder_id,
    targetLinkId: target,
    position: resolvedPosition,
  });
}

function describeLinkSourceBucket(link: LinkItem): {
  bucketKey: string;
  label: string;
  kind: 'youtube-channel' | 'domain';
  favicon: string | null;
  domain: string;
} {
  const isYt = isYouTubeLink(link.url, link.domain);
  if (isYt) {
    const channelName = resolveYouTubeChannelFromLink(link);
    if (channelName) {
      return {
        bucketKey: `yt-channel:${channelName.toLowerCase()}`,
        label: channelName,
        kind: 'youtube-channel',
        favicon: link.favicon || 'https://www.youtube.com/favicon.ico',
        domain: 'youtube.com',
      };
    }
    const urlKey = normalizeLinkUrlKey(link.url);
    return {
      bucketKey: urlKey ? `yt-url:${urlKey}` : `yt-unresolved:${link.id}`,
      label: link.title || link.domain || 'youtube.com',
      kind: 'youtube-channel',
      favicon: link.favicon || 'https://www.youtube.com/favicon.ico',
      domain: 'youtube.com',
    };
  }
  const normDomain = normalizeLinkSourceDomain(link);
  return {
    bucketKey: `domain:${normDomain}`,
    label: normDomain,
    kind: 'domain',
    favicon: link.favicon || null,
    domain: normDomain,
  };
}

/**
 * Clusters contiguous (adjacent) tabs inside a single Tab Group column into Sub-Groups
 * when there are >= 2 adjacent tabs from the same YouTube channel/video or website domain,
 * preserving the exact `order_index` sequence of items so dragging a single link never
 * pulls its non-dragged sibling links to the new position.
 */
export function clusterGroupLinksBySource(
  groupLinks: LinkItem[]
): ClusteredGroupResult {
  const sortedLinks = sortGroupLinks(groupLinks);
  const runs: Array<{
    bucketKey: string;
    label: string;
    kind: 'youtube-channel' | 'domain';
    favicon: string | null;
    domain: string;
    links: LinkItem[];
  }> = [];

  for (const link of sortedLinks) {
    const meta = describeLinkSourceBucket(link);
    const prevRun = runs[runs.length - 1];
    if (prevRun && prevRun.bucketKey === meta.bucketKey) {
      prevRun.links.push(link);
      if (!prevRun.favicon && meta.favicon) {
        prevRun.favicon = meta.favicon;
      }
    } else {
      runs.push({
        ...meta,
        links: [link],
      });
    }
  }

  const subGroups: TabSubGroup[] = [];
  const standaloneLinks: LinkItem[] = [];
  const items: ClusteredGroupItem[] = [];
  const keyCounts = new Map<string, number>();

  for (const run of runs) {
    if (run.links.length >= 2) {
      const seenCount = keyCounts.get(run.bucketKey) ?? 0;
      keyCounts.set(run.bucketKey, seenCount + 1);
      const uniqueKey =
        seenCount === 0 ? run.bucketKey : `${run.bucketKey}#${seenCount}`;
      const subGroup: TabSubGroup = {
        key: uniqueKey,
        label: run.label,
        kind: run.kind,
        favicon: run.favicon,
        domain: run.domain,
        links: run.links,
      };
      subGroups.push(subGroup);
      items.push({
        type: 'subgroup',
        subGroup,
      });
    } else if (run.links.length === 1) {
      const singleLink = run.links[0];
      standaloneLinks.push(singleLink);
      items.push({
        type: 'link',
        link: singleLink,
      });
    }
  }

  return { subGroups, standaloneLinks, items };
}


