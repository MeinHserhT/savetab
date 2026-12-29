import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
  MAX_ORDER_INDEX,
  MAX_TAG_LENGTH,
  MAX_VIDEO_DURATION_LENGTH,
  ORDER_INDEX_STEP,
} from './types';
import { isGoogleFaviconProxyUrl } from './tab-ui-helpers';
import {
  isTrackingQueryParam,
  isUrlLikeLabel,
  unwrapRedirectUrl,
} from './url-cleaner';

export { isGoogleFaviconProxyUrl, MAX_ORDER_INDEX, ORDER_INDEX_STEP };

export const MAX_FOLDER_DEPTH = 3;
export const MAX_FOLDER_NAME_BYTES = 120;
export const MIN_ORDER_GAP = 1e-4;

const URL_SCHEME_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
// `scheme:` not followed by a digit is an opaque URL (e.g. `mailto:`), not `host:port`.
const OPAQUE_SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/;

function hasUrlScheme(value: string): boolean {
  return URL_SCHEME_PREFIX_REGEX.test(value);
}

function isOpaqueUrlScheme(value: string): boolean {
  return !hasUrlScheme(value) && OPAQUE_SCHEME_REGEX.test(value);
}

function getFolderLaneKey(folderId: string | null | undefined): string {
  return folderId && folderId.trim() ? folderId.trim() : '__ungrouped__';
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201d',
  ldquo: '\u201c',
  sbquo: '\u201a',
  bdquo: '\u201e',
  laquo: '\u00ab',
  raquo: '\u00bb',
  lsaquo: '\u2039',
  rsaquo: '\u203a',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  middot: '\u00b7',
  bull: '\u2022',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  times: '\u00d7',
  divide: '\u00f7',
  plusmn: '\u00b1',
  deg: '\u00b0',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  sect: '\u00a7',
  para: '\u00b6',
  rarr: '\u2192',
  larr: '\u2190',
  uarr: '\u2191',
  darr: '\u2193',
  harr: '\u2194',
};

// HTML5 Windows-1252 C1 replacements for numeric character references like &#146;.
const WINDOWS_1252_C1_MAP: Record<number, string> = {
  0x80: '\u20ac',
  0x82: '\u201a',
  0x84: '\u201e',
  0x85: '\u2026',
  0x8b: '\u2039',
  0x91: '\u2018',
  0x92: '\u2019',
  0x93: '\u201c',
  0x94: '\u201d',
  0x95: '\u2022',
  0x96: '\u2013',
  0x97: '\u2014',
  0x99: '\u2122',
  0x9b: '\u203a',
};

function decodeNumericCodePoint(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) {
    return fallback;
  }
  if (code >= 0x80 && code <= 0x9f) {
    return WINDOWS_1252_C1_MAP[code] ?? fallback;
  }
  // Reject NUL, non-whitespace C0 controls, DEL, and UTF-16 surrogates.
  if (
    (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
    code === 0x7f ||
    (code >= 0xd800 && code <= 0xdfff)
  ) {
    return fallback;
  }
  return String.fromCodePoint(code);
}

/** Single-pass HTML entity decoder (never double-decodes `&amp;lt;`). */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(
      /&(?:#x([0-9a-f]{1,7})|#(\d{1,7})|([a-z][a-z0-9]{1,15}));/gi,
      (entity, hex?: string, dec?: string, named?: string) => {
        if (hex !== undefined) {
          return decodeNumericCodePoint(parseInt(hex, 16), entity);
        }
        if (dec !== undefined) {
          return decodeNumericCodePoint(parseInt(dec, 10), entity);
        }
        if (named !== undefined) {
          const mapped = HTML_NAMED_ENTITIES[named.toLowerCase()];
          if (mapped !== undefined) return mapped;
        }
        return entity;
      }
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Truncates a string to at most `maxBytes` UTF-8 bytes without splitting surrogate pairs. */
export function truncateUtf8(input: string, maxBytes: number): string {
  if (maxBytes <= 0 || !input) return '';
  let bytes = 0;
  let end = 0;
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    const charBytes =
      code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    end += ch.length;
  }
  return input.slice(0, end);
}

// Strips Unicode BiDi overrides, isolates, and directional marks to prevent visual spoofing.
const BIDI_CONTROL_REGEX = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function stripBidiControls(value: string): string {
  return value.replace(BIDI_CONTROL_REGEX, '');
}

/** Generates a CSPRNG lowercase hex suffix matching `firestore.rules` `isValidId`. */
export function createRandomSuffix(length = 8): string {
  const safeLength = Math.max(1, Math.min(32, Math.floor(length)));
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID().replace(/-/g, '').slice(0, safeLength);
  }
  if (typeof cryptoApi?.getRandomValues === 'function') {
    const bytes = new Uint8Array(Math.ceil(safeLength / 2));
    cryptoApi.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, safeLength);
  }
  return Date.now().toString(16).padStart(safeLength, '0').slice(-safeLength);
}

export function sanitizeFolderNameInput(
  name: string,
  maxBytes = MAX_FOLDER_NAME_BYTES
): string {
  return truncateUtf8(stripBidiControls(name).trim(), maxBytes).trim();
}

export function sanitizeLinkTitle(
  title: string,
  fallback = '',
  maxBytes = MAX_LINK_TITLE_LENGTH
): string {
  const clean = truncateUtf8(stripBidiControls(title || '').trim(), maxBytes).trim();
  if (clean) return clean;
  return truncateUtf8(stripBidiControls(fallback || '').trim(), maxBytes).trim();
}

export function sanitizeLinkDescription(
  description: string,
  maxBytes = MAX_LINK_DESCRIPTION_LENGTH
): string {
  return truncateUtf8(description || '', maxBytes);
}

export function sanitizeChannelName(
  channelName: string | null | undefined,
  maxBytes = MAX_CHANNEL_NAME_LENGTH
): string | null {
  if (typeof channelName !== 'string') return null;
  const clean = truncateUtf8(channelName.trim(), maxBytes).trim();
  return clean || null;
}

export function sanitizeVideoDuration(
  duration: string | null | undefined,
  maxBytes = MAX_VIDEO_DURATION_LENGTH
): string | null {
  if (typeof duration !== 'string') return null;
  const clean = truncateUtf8(duration.trim(), maxBytes).trim();
  return clean || null;
}

export function sanitizeOriginalTitle(
  originalTitle: string | null | undefined,
  maxBytes = MAX_LINK_TITLE_LENGTH
): string | null {
  if (typeof originalTitle !== 'string') return null;
  const clean = truncateUtf8(stripBidiControls(originalTitle).trim(), maxBytes).trim();
  return clean || null;
}

export function clampHttpStatus(status: unknown): number | null {
  if (status === null || status === undefined || status === '') return null;
  const numeric = typeof status === 'number' ? status : Number(status);
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric);
  if (rounded < 0 || rounded > 999) return null;
  return rounded;
}

export function sanitizeDisplayName(
  displayName: string | null | undefined,
  fallback = 'TabFlow User',
  maxBytes = MAX_DISPLAY_NAME_LENGTH
): string {
  const normalized = stripBidiControls((displayName || '').normalize('NFKC')).trim();
  const clean = truncateUtf8(normalized, maxBytes).trim();
  if (clean) return clean;
  const normalizedFallback = stripBidiControls(
    (fallback || 'TabFlow User').normalize('NFKC')
  ).trim();
  return truncateUtf8(normalizedFallback, maxBytes).trim();
}

/** Trims, UTF-8 byte-truncates to `MAX_TAG_LENGTH`, deduplicates, and caps link tags at `MAX_LINK_TAGS`. */
export function sanitizeLinkTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const clean = truncateUtf8(raw.trim(), MAX_TAG_LENGTH).trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_LINK_TAGS) break;
  }
  return result;
}

export interface SparseOrderResult {
  orderIndex: number;
  needsRebalance: boolean;
}

/**
 * Computes a sparse/midpoint `order_index` between optional `prevOrder` and `nextOrder`,
 * signaling `needsRebalance` only when spacing collapses below `MIN_ORDER_GAP`, prepending
 * before `<= 1`, or exceeding `MAX_ORDER_INDEX`.
 */
export function computeSparseOrderIndex(
  prevOrder: number | null,
  nextOrder: number | null
): SparseOrderResult {
  if (prevOrder === null && nextOrder === null) {
    return { orderIndex: ORDER_INDEX_STEP, needsRebalance: false };
  }

  if (prevOrder !== null && nextOrder === null) {
    if (!Number.isFinite(prevOrder) || prevOrder < 0) {
      return { orderIndex: ORDER_INDEX_STEP, needsRebalance: true };
    }
    const candidate = prevOrder + ORDER_INDEX_STEP;
    if (candidate > MAX_ORDER_INDEX) {
      return { orderIndex: MAX_ORDER_INDEX, needsRebalance: true };
    }
    return { orderIndex: candidate, needsRebalance: false };
  }

  if (prevOrder === null && nextOrder !== null) {
    if (!Number.isFinite(nextOrder) || nextOrder <= 1) {
      return { orderIndex: 0, needsRebalance: true };
    }
    const candidate = nextOrder / 2;
    if (candidate > MAX_ORDER_INDEX) {
      return { orderIndex: MAX_ORDER_INDEX, needsRebalance: true };
    }
    return { orderIndex: candidate, needsRebalance: false };
  }

  // Both bounds present
  const prev = prevOrder as number;
  const next = nextOrder as number;
  if (!Number.isFinite(prev) || !Number.isFinite(next) || prev < 0 || next <= prev) {
    const safeFallback = Number.isFinite(prev)
      ? Math.max(0, Math.min(MAX_ORDER_INDEX, prev))
      : 0;
    return { orderIndex: safeFallback, needsRebalance: true };
  }

  const gap = next - prev;
  const candidate = prev + gap / 2;
  const needsRebalance =
    gap < MIN_ORDER_GAP ||
    candidate <= prev ||
    candidate >= next ||
    candidate > MAX_ORDER_INDEX;
  return {
    orderIndex: Math.max(0, Math.min(MAX_ORDER_INDEX, candidate)),
    needsRebalance,
  };
}

/** Reassigns evenly spaced sparse `order_index` values (`1024, 2048, 3072, ...`) in array order. */
export function rebalanceSparseOrders<
  T extends { id: string; order_index: number }
>(items: readonly T[]): Array<{ id: string; order_index: number }> {
  return items.map((item, idx) => ({
    id: item.id,
    order_index: Math.min(MAX_ORDER_INDEX, (idx + 1) * ORDER_INDEX_STEP),
  }));
}

export function getDescendantFolderIds(folders: readonly Folder[], rootFolderId: string): Set<string> {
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

/** Returns ancestor folders from root to direct parent (cycle-safe, excludes `folderId`). */
export function getFolderAncestors(
  folders: readonly Folder[],
  folderId: string
): Folder[] {
  const byId = new Map<string, Folder>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
  }
  const start = byId.get(folderId);
  if (!start) return [];

  const ancestors: Folder[] = [];
  const visited = new Set<string>([folderId]);
  let cursor = start.parent_id;
  while (cursor && !visited.has(cursor)) {
    const parent = byId.get(cursor);
    if (!parent) break;
    ancestors.push(parent);
    visited.add(cursor);
    cursor = parent.parent_id;
  }
  ancestors.reverse();
  return ancestors;
}

/** Checks whether assigning `nextParentId` to `folderId` avoids orphans, self-parenting, cycles, and depth > `maxDepth`. */
export function canSetFolderParent(
  folders: readonly Folder[],
  folderId: string | null,
  nextParentId: string | null,
  maxDepth = MAX_FOLDER_DEPTH
): boolean {
  if (nextParentId === null) return true;
  if (folderId !== null && nextParentId === folderId) return false;

  const byId = new Map<string, Folder>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
  }
  if (!byId.has(nextParentId)) return false;

  let parentDepth = 0;
  const visited = new Set<string>();
  let cursor: string | null = nextParentId;
  while (cursor) {
    if (folderId !== null && cursor === folderId) return false;
    if (visited.has(cursor)) return false;
    const node = byId.get(cursor);
    if (!node) break;
    visited.add(cursor);
    parentDepth += 1;
    cursor = node.parent_id ?? null;
  }

  let subtreeHeight = 1;
  if (folderId !== null && byId.has(folderId)) {
    const childrenByParent = new Map<string, string[]>();
    for (const folder of folders) {
      if (folder.parent_id && byId.has(folder.parent_id)) {
        const list = childrenByParent.get(folder.parent_id) ?? [];
        list.push(folder.id);
        childrenByParent.set(folder.parent_id, list);
      }
    }
    const seenSubtree = new Set<string>([folderId]);
    const measureHeight = (nodeId: string): number => {
      const children = childrenByParent.get(nodeId) ?? [];
      let maxChild = 0;
      for (const childId of children) {
        if (seenSubtree.has(childId)) continue;
        seenSubtree.add(childId);
        maxChild = Math.max(maxChild, measureHeight(childId));
      }
      return 1 + maxChild;
    };
    subtreeHeight = measureHeight(folderId);
  }

  return parentDepth + subtreeHeight <= maxDepth;
}

export interface FolderTreeRow {
  folder: Folder;
  depth: number;
  parentPath: string;
  subtreeHeight: number;
}

export interface FolderTreeIndex {
  rows: FolderTreeRow[];
  byId: Map<string, FolderTreeRow>;
  childrenByParent: Map<string | null, Folder[]>;
  parentPathById: Map<string, string>;
}

function compareFolderOrderIndex(a: Folder, b: Folder): number {
  const orderA = Number.isFinite(a.order_index) ? a.order_index : 0;
  const orderB = Number.isFinite(b.order_index) ? b.order_index : 0;
  return orderA - orderB;
}

/**
 * Builds an O(F) indexed folder forest sorted by `order_index`, breaking cycles safely,
 * attaching unvisited cycle nodes at depth 0, and computing bottom-up `subtreeHeight`
 * so reparent eligibility checks run in O(1) per candidate.
 */
export function buildFolderTreeIndex(
  folders: readonly Folder[]
): FolderTreeIndex {
  const folderIds = new Set<string>();
  for (const folder of folders) {
    folderIds.add(folder.id);
  }

  const rawRoots: Folder[] = [];
  const rawChildMap = new Map<string, Folder[]>();
  for (const folder of folders) {
    if (
      folder.parent_id &&
      folder.parent_id !== folder.id &&
      folderIds.has(folder.parent_id)
    ) {
      const list = rawChildMap.get(folder.parent_id);
      if (list) list.push(folder);
      else rawChildMap.set(folder.parent_id, [folder]);
    } else {
      rawRoots.push(folder);
    }
  }

  rawRoots.sort(compareFolderOrderIndex);
  for (const list of rawChildMap.values()) {
    list.sort(compareFolderOrderIndex);
  }

  const rows: FolderTreeRow[] = [];
  const byId = new Map<string, FolderTreeRow>();
  const safeRoots: Folder[] = [];
  const childrenByParent = new Map<string | null, Folder[]>();
  const parentPathById = new Map<string, string>();
  const visited = new Set<string>();

  const visit = (node: Folder, parentPath: string, depth: number): number => {
    visited.add(node.id);
    if (parentPath) {
      parentPathById.set(node.id, parentPath);
    }
    const row: FolderTreeRow = {
      folder: node,
      depth,
      parentPath,
      subtreeHeight: 1,
    };
    rows.push(row);
    byId.set(node.id, row);

    const fullPath = parentPath ? `${parentPath} / ${node.name}` : node.name;
    const rawChildren = rawChildMap.get(node.id) ?? [];
    const safeChildren: Folder[] = [];
    let maxChildHeight = 0;
    for (const child of rawChildren) {
      if (visited.has(child.id)) continue;
      safeChildren.push(child);
      const childHeight = visit(child, fullPath, depth + 1);
      if (childHeight > maxChildHeight) {
        maxChildHeight = childHeight;
      }
    }
    if (safeChildren.length > 0) {
      childrenByParent.set(node.id, safeChildren);
    }
    row.subtreeHeight = 1 + maxChildHeight;
    return row.subtreeHeight;
  };

  for (const root of rawRoots) {
    if (visited.has(root.id)) continue;
    safeRoots.push(root);
    visit(root, '', 0);
  }

  // Include any folders disconnected by a parent_id cycle at depth 0 so none disappear.
  const unvisited = folders.filter((folder) => !visited.has(folder.id));
  if (unvisited.length > 0) {
    unvisited.sort(compareFolderOrderIndex);
    for (const folder of unvisited) {
      if (visited.has(folder.id)) continue;
      safeRoots.push(folder);
      visit(folder, '', 0);
    }
  }

  childrenByParent.set(null, safeRoots);

  return { rows, byId, childrenByParent, parentPathById };
}

/**
 * Computes valid reparent targets for `targetFolder` in O(F) time using a prebuilt
 * `FolderTreeIndex`, matching `canSetFolderParent` depth and cycle semantics.
 */
export function computeReparentTargets(
  tree: FolderTreeIndex,
  targetFolder: Folder,
  maxDepth = MAX_FOLDER_DEPTH
): Array<{ folder: Folder; label: string }> {
  const targetRow = tree.byId.get(targetFolder.id);
  const targetSubtreeHeight = targetRow?.subtreeHeight ?? 1;
  const currentParentId = targetFolder.parent_id ?? null;

  const excludedIds = new Set<string>([targetFolder.id]);
  const stack: string[] = [targetFolder.id];
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    const children = tree.childrenByParent.get(currentId);
    if (!children) continue;
    for (const child of children) {
      if (!excludedIds.has(child.id)) {
        excludedIds.add(child.id);
        stack.push(child.id);
      }
    }
  }

  const targets: Array<{ folder: Folder; label: string }> = [];
  for (const row of tree.rows) {
    const candidate = row.folder;
    if (candidate.id === currentParentId || excludedIds.has(candidate.id)) {
      continue;
    }
    if (row.depth + 1 + targetSubtreeHeight <= maxDepth) {
      const label = row.parentPath
        ? `${row.parentPath} / ${candidate.name}`
        : candidate.name;
      targets.push({ folder: candidate, label });
    }
  }
  return targets;
}

/**
 * Normalizes `parent_id` across a folder list: clears orphans/self-refs, breaks cycles
 * deterministically, and clamps nesting to `maxDepth` without dropping any folder.
 */
export function sanitizeFolderHierarchy(
  folders: readonly Folder[],
  maxDepth = MAX_FOLDER_DEPTH
): Folder[] {
  const limit = Math.max(1, Math.floor(maxDepth));
  const sanitized = folders.map((f) => ({
    ...f,
    parent_id:
      typeof f.parent_id === 'string' && f.parent_id.trim()
        ? f.parent_id.trim()
        : null,
  }));
  const byId = new Map<string, Folder>();
  for (const folder of sanitized) {
    byId.set(folder.id, folder);
  }

  for (const folder of sanitized) {
    if (
      folder.parent_id &&
      (folder.parent_id === folder.id || !byId.has(folder.parent_id))
    ) {
      folder.parent_id = null;
    }
  }

  // Break cycles deterministically by detaching the earliest folder in array order that closes a loop.
  for (const folder of sanitized) {
    const path = new Set<string>([folder.id]);
    let cursor = folder.parent_id;
    while (cursor) {
      if (path.has(cursor)) {
        folder.parent_id = null;
        break;
      }
      path.add(cursor);
      cursor = byId.get(cursor)?.parent_id ?? null;
    }
  }

  // Enforce maxDepth by re-attaching overflowing nodes under the deepest allowed ancestor.
  const resolveChain = (folder: Folder): Folder[] => {
    const chain: Folder[] = [folder];
    let cursor = folder.parent_id;
    while (cursor) {
      const parent = byId.get(cursor);
      if (!parent) break;
      chain.push(parent);
      cursor = parent.parent_id;
    }
    chain.reverse();
    return chain;
  };

  for (const folder of sanitized) {
    const chain = resolveChain(folder);
    if (chain.length > limit) {
      folder.parent_id = limit >= 2 ? chain[limit - 2].id : null;
    }
  }

  return sanitized;
}

// Match only unmistakable legacy fixture IDs and local /covers/ assets, never user folder names or public URLs.
export function isLegacyMockLink(link: {
  id?: unknown;
  url?: unknown;
  image_url?: unknown;
  favicon?: unknown;
}): boolean {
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
  return (
    id.startsWith('fld-dist') ||
    id.startsWith('fld-compilers') ||
    id.startsWith('fld-swiss') ||
    id.startsWith('fld-eng')
  );
}

function isYouTubeHost(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .replace(/^(www|m|mobile)\./i, '')
    .toLowerCase();
  return (
    normalized === 'youtube.com' ||
    normalized.endsWith('.youtube.com') ||
    normalized === 'youtu.be' ||
    normalized === 'youtube-nocookie.com' ||
    normalized.endsWith('.youtube-nocookie.com')
  );
}

export function isYouTubeLink(url: string, domain?: string): boolean {
  const trimmedUrl = (url || '').trim();
  if (trimmedUrl) {
    try {
      const hasScheme = hasUrlScheme(trimmedUrl);
      if (!isOpaqueUrlScheme(trimmedUrl)) {
        const parsed = new URL(hasScheme ? trimmedUrl : `https://${trimmedUrl}`);
        return isYouTubeHost(parsed.hostname);
      }
      return false;
    } catch {
      // Fall through to domain check only when URL cannot be parsed.
    }
  }
  return domain ? isYouTubeHost(domain) : false;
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
    return rawDomain.replace(/^(www|m|mobile)\./i, '').toLowerCase();
  }
  try {
    const parsed = new URL(link.url);
    return parsed.hostname.replace(/^(www|m|mobile)\./i, '').toLowerCase();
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

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

function extractCanonicalYouTubeVideoId(parsed: URL, host: string): string | null {
  if (host === 'youtu.be') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    const first = parts[0] ?? '';
    if (first && YOUTUBE_VIDEO_ID_REGEX.test(first)) {
      return first;
    }
    if (first === 'watch') {
      const vParam = parsed.searchParams.get('v')?.trim() ?? '';
      if (YOUTUBE_VIDEO_ID_REGEX.test(vParam)) {
        return vParam;
      }
    }
    return null;
  }
  if (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  ) {
    const vParam = parsed.searchParams.get('v')?.trim() ?? '';
    if (YOUTUBE_VIDEO_ID_REGEX.test(vParam)) {
      return vParam;
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' ||
        parts[0] === 'embed' ||
        parts[0] === 'live' ||
        parts[0] === 'v')
    ) {
      const candidate = parts[1];
      // `embed/videoseries?list=...` is an 11-char playlist endpoint, not a video id.
      if (parts[0] === 'embed' && candidate.toLowerCase() === 'videoseries') {
        return null;
      }
      if (YOUTUBE_VIDEO_ID_REGEX.test(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function extractYouTubeVideoIdFromUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const hasScheme = hasUrlScheme(trimmed);
    if (isOpaqueUrlScheme(trimmed)) return null;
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

export class UrlTooLongError extends Error {
  readonly code = 'URL_TOO_LONG';
  constructor(maxLength = MAX_LINK_URL_LENGTH) {
    super(`URL exceeds maximum length of ${maxLength} characters.`);
    this.name = 'UrlTooLongError';
  }
}

/**
 * Parses an http(s) URL (prepending `https://` to bare hosts) and rejects empty, non-http(s)/opaque, or oversized URLs.
 * Accepts dot-less hosts like `localhost:3000`; the server scraper enforces dotted hosts separately.
 */
export function parseHttpUrl(rawInput: string): URL {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('URL cannot be empty.');
  }
  const hasScheme = hasUrlScheme(trimmed);
  const isOpaque = isOpaqueUrlScheme(trimmed);
  const parsed = isOpaque
    ? new URL(trimmed)
    : new URL(hasScheme ? trimmed : `https://${trimmed}`);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }
  if (parsed.toString().length > MAX_LINK_URL_LENGTH) {
    throw new UrlTooLongError(MAX_LINK_URL_LENGTH);
  }
  return parsed;
}

export type UserUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'too-long' };

const IPV4_LITERAL_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isValidIpv4Literal(host: string): boolean {
  const match = IPV4_LITERAL_REGEX.exec(host);
  if (!match) return false;
  for (let i = 1; i <= 4; i++) {
    const part = match[i];
    if (part.length > 1 && part.startsWith('0')) return false;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return false;
  }
  return true;
}

function isValidDomainHostname(host: string): boolean {
  if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
    return false;
  }
  const labels = host.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
    if (!/^[a-z0-9-]+$/i.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return /^[a-z]{2,}$/i.test(tld) || /^xn--[a-z0-9-]{2,}$/i.test(tld);
}

/**
 * Strictly validates user-entered URLs before saving: rejects empty input, internal whitespace,
 * non-http(s) schemes, oversized URLs, and bare dotless hostnames unless `localhost` or a valid IPv4/IPv6 literal.
 */
export function validateUserUrlInput(raw: string): UserUrlValidationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, reason: 'invalid' };
  }
  if (trimmed.length > MAX_LINK_URL_LENGTH * 4) {
    return { ok: false, reason: 'too-long' };
  }

  const hasScheme = hasUrlScheme(trimmed);
  if (hasScheme) {
    if (!/^https?:\/\//i.test(trimmed) || /^https?:\/\/\//i.test(trimmed)) {
      return { ok: false, reason: 'invalid' };
    }
  } else {
    if (trimmed.startsWith('/')) {
      return { ok: false, reason: 'invalid' };
    }
    if (OPAQUE_SCHEME_REGEX.test(trimmed)) {
      return { ok: false, reason: 'invalid' };
    }
  }

  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'invalid' };
  }

  const normalizedUrl = parsed.toString();
  if (normalizedUrl.length > MAX_LINK_URL_LENGTH) {
    return { ok: false, reason: 'too-long' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { ok: false, reason: 'invalid' };
  }

  // Extract the raw authority host so WHATWG numeric IPv4 shorthand ("12345" -> "0.0.48.57")
  // cannot pass as a dotted IPv4 address.
  const withoutScheme = candidate.replace(/^https?:\/\//i, '');
  const authority = withoutScheme.split(/[/?#]/, 1)[0] ?? '';
  const atIndex = authority.lastIndexOf('@');
  const hostPort = atIndex >= 0 ? authority.slice(atIndex + 1) : authority;
  const rawHost = hostPort.startsWith('[')
    ? hostPort.slice(0, hostPort.indexOf(']') + 1)
    : hostPort.split(':', 1)[0] ?? '';

  if (host === 'localhost') {
    return { ok: true, url: normalizedUrl };
  }

  if (host.startsWith('[') && host.endsWith(']')) {
    return { ok: true, url: normalizedUrl };
  }

  if (isValidIpv4Literal(host)) {
    if (!isValidIpv4Literal(rawHost)) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, url: normalizedUrl };
  }

  if (isValidDomainHostname(host)) {
    return { ok: true, url: normalizedUrl };
  }

  return { ok: false, reason: 'invalid' };
}

function parseAbsoluteHttpUrl(value: string): URL | null {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Returns a normalized absolute http(s) URL within `maxLength`, or '' for invalid/other schemes.
 * Used for stored URL fields that Firestore rules require to be http(s).
 */
export function toHttpUrlOrEmpty(value: unknown, maxLength = MAX_LINK_URL_LENGTH): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  const parsed = parseAbsoluteHttpUrl(value);
  if (!parsed) return '';
  return parsed.href.length <= maxLength ? parsed.href : '';
}

/**
 * Keeps only HTTPS image URLs within `maxLength`, clearing `http:` or overlong URLs to `null`
 * so CSP (`img-src 'self' data: blob: https:`) and Firestore URL limits never reject metadata patches.
 */
export function sanitizeImageUrl(
  value: unknown,
  maxLength = MAX_LINK_URL_LENGTH
): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = parseAbsoluteHttpUrl(value);
  if (!parsed || parsed.protocol !== 'https:') return null;
  return parsed.href.length <= maxLength ? parsed.href : null;
}

// Matches firestore.rules favicon root-relative path rule: rejects protocol-relative `//` and `/\`.
const SAFE_ROOT_RELATIVE_PATH_REGEX = /^\/(?:[^/\\\s]\S*)?$/;

/**
 * Keeps safe root-relative paths (`/...`, non-protocol-relative) or HTTPS URLs within `maxLength`
 * UTF-8 bytes, falling back to `fallback` (default `''`) for `http:`, overlong, or invalid values.
 */
export function sanitizeFaviconUrl(
  value: unknown,
  fallback = '',
  maxLength = MAX_LINK_URL_LENGTH
): string {
  if (typeof value !== 'string') return fallback;
  const raw = value.trim();
  if (!raw) return fallback;
  if (SAFE_ROOT_RELATIVE_PATH_REGEX.test(raw)) {
    return truncateUtf8(raw, maxLength) === raw ? raw : fallback;
  }
  const parsed = parseAbsoluteHttpUrl(raw);
  if (!parsed || parsed.protocol !== 'https:') return fallback;
  return truncateUtf8(parsed.href, maxLength) === parsed.href
    ? parsed.href
    : fallback;
}

export function isLinkStatus(value: unknown): value is LinkStatus {
  return Object.values(LinkStatus).includes(value as LinkStatus);
}

export type LinkPatchValidationError =
  | 'unknown-folder'
  | 'invalid-status'
  | 'invalid-title'
  | 'invalid-url'
  | 'url-too-long'
  | 'invalid-image-url'
  | 'invalid-favicon'
  | 'invalid-scrape-status';

/**
 * Validates a link patch (`folder_id` null = ungrouped); returns an error code or null if valid.
 * Allows valid `url` updates and tolerates `http:` or overlong `image_url`/`favicon` (which
 * `sanitizeLinkPatch` gracefully clears instead of rejecting the entire metadata patch).
 */
export function validateLinkPatch(
  patch: {
    url?: unknown;
    folder_id?: string | null;
    status?: unknown;
    title?: unknown;
    image_url?: unknown;
    favicon?: unknown;
    scrape_status?: unknown;
  },
  folders: readonly Folder[]
): LinkPatchValidationError | null {
  if (
    patch.folder_id !== undefined &&
    patch.folder_id !== null &&
    !folders.some((folder) => folder.id === patch.folder_id)
  ) {
    return 'unknown-folder';
  }
  if (patch.status !== undefined && !isLinkStatus(patch.status)) return 'invalid-status';
  if (patch.title !== undefined && typeof patch.title !== 'string') return 'invalid-title';
  if (patch.url !== undefined) {
    if (typeof patch.url !== 'string') return 'invalid-url';
    const check = validateUserUrlInput(patch.url);
    if (!check.ok) {
      return check.reason === 'too-long' ? 'url-too-long' : 'invalid-url';
    }
  }
  if (
    patch.image_url !== undefined &&
    patch.image_url !== null &&
    patch.image_url !== ''
  ) {
    if (typeof patch.image_url !== 'string') return 'invalid-image-url';
    if (!parseAbsoluteHttpUrl(patch.image_url)) {
      return 'invalid-image-url';
    }
  }
  if (patch.favicon !== undefined) {
    if (typeof patch.favicon !== 'string') return 'invalid-favicon';
    const trimmedFavicon = patch.favicon.trim();
    if (trimmedFavicon !== '') {
      const isRelativePath = SAFE_ROOT_RELATIVE_PATH_REGEX.test(trimmedFavicon);
      if (!isRelativePath && !parseAbsoluteHttpUrl(trimmedFavicon)) {
        return 'invalid-favicon';
      }
    }
  }
  if (
    patch.scrape_status !== undefined &&
    patch.scrape_status !== 'ok' &&
    patch.scrape_status !== 'degraded' &&
    patch.scrape_status !== 'manual'
  ) {
    return 'invalid-scrape-status';
  }
  return null;
}

export interface LinkPatchInput {
  url?: string;
  domain?: string;
  title?: string;
  original_title?: string | null;
  description?: string;
  folder_id?: string | null;
  status?: LinkStatus;
  order_index?: number;
  tags?: string[];
  image_url?: string | null;
  favicon?: string;
  reading_minutes?: number;
  scrape_status?: 'ok' | 'degraded' | 'manual';
  http_status?: number | null;
  pinned?: boolean;
  video_duration?: string | null;
  channel_name?: string | null;
}

/**
 * Sanitizes a validated link patch so all UTF-8 byte caps, HTTPS asset rules, and
 * derived URL/domain fields match `firestore.rules` cleanly.
 */
export function sanitizeLinkPatch(patch: LinkPatchInput): LinkPatchInput {
  const next: LinkPatchInput = { ...patch };

  if (patch.url !== undefined) {
    const check = validateUserUrlInput(patch.url);
    if (check.ok) {
      const parsed = new URL(check.url);
      next.url = parsed.toString();
      next.domain =
        truncateUtf8(
          parsed.hostname.replace(/^www\./i, ''),
          MAX_LINK_DOMAIN_LENGTH
        ).trim() || 'example.com';
    }
  } else if (patch.domain !== undefined) {
    next.domain =
      truncateUtf8(patch.domain.trim(), MAX_LINK_DOMAIN_LENGTH).trim() ||
      'example.com';
  }

  if (patch.title !== undefined) {
    next.title = sanitizeLinkTitle(patch.title, '', MAX_LINK_TITLE_LENGTH);
  }
  if (patch.original_title !== undefined) {
    next.original_title = sanitizeOriginalTitle(patch.original_title);
  }
  if (patch.description !== undefined) {
    next.description = sanitizeLinkDescription(patch.description);
  }
  if (patch.channel_name !== undefined) {
    next.channel_name = sanitizeChannelName(patch.channel_name);
  }
  if (patch.video_duration !== undefined) {
    next.video_duration = sanitizeVideoDuration(patch.video_duration);
  }
  if (patch.tags !== undefined) {
    next.tags = sanitizeLinkTags(patch.tags);
  }
  if (patch.image_url !== undefined) {
    next.image_url = sanitizeImageUrl(patch.image_url);
  }
  if (patch.favicon !== undefined) {
    next.favicon = sanitizeFaviconUrl(patch.favicon, '');
  }
  if (patch.reading_minutes !== undefined) {
    const num = Number(patch.reading_minutes);
    next.reading_minutes = Number.isFinite(num)
      ? Math.max(0, Math.min(1000, Math.round(num)))
      : 0;
  }
  if (patch.http_status !== undefined) {
    next.http_status = clampHttpStatus(patch.http_status);
  }
  if (patch.pinned !== undefined) {
    next.pinned = Boolean(patch.pinned);
  }

  return next;
}

const MIRROR_HOST_MAP: Record<string, string> = {
  'twitter.com': 'x.com',
  'old.reddit.com': 'reddit.com',
  'np.reddit.com': 'reddit.com',
  'amp.reddit.com': 'reddit.com',
  'i.reddit.com': 'reddit.com',
};

function canonicalizeMirrorHost(host: string): string {
  const mapped = MIRROR_HOST_MAP[host];
  if (mapped) return mapped;
  const wikiMobileMatch = /^([a-z0-9-]+)\.m\.wikipedia\.org$/i.exec(host);
  if (wikiMobileMatch) {
    return `${wikiMobileMatch[1].toLowerCase()}.wikipedia.org`;
  }
  return host;
}

/**
 * Duplicate-detection key: lowercases and canonicalizes mirror hosts (`twitter.com` -> `x.com`,
 * `old.reddit.com` -> `reddit.com`, `*.m.wikipedia.org` -> `*.wikipedia.org`), drops scheme,
 * `www.`/`m.`/`mobile.`, trailing slashes, trackers, and `#hash` fragments so hash-routed
 * variants (e.g. `site.app/#/section/1` and `site.app`) match as the same link while distinct
 * real paths remain separate.
 */
export function normalizeLinkUrlKey(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const hasScheme = hasUrlScheme(trimmed);
    // Opaque URLs (`mailto:`, `tel:`, …) have no host: the whole address is the
    // identity. A digit after the colon means `host:port` (e.g. `localhost:3000`).
    if (isOpaqueUrlScheme(trimmed)) {
      const colon = trimmed.indexOf(':');
      return `${trimmed.slice(0, colon).toLowerCase()}${trimmed.slice(colon)}`;
    }
    const candidate = hasScheme ? trimmed : `https://${trimmed}`;
    const { url: parsed } = unwrapRedirectUrl(new URL(candidate));
    const baseHost = parsed.hostname
      .replace(/^(www|m|mobile)\./i, '')
      .toLowerCase();
    const host = canonicalizeMirrorHost(baseHost);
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
      if (!isTrackingQueryParam(key, parsed.hostname)) {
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

    return `${userInfo}${host}${port}${path}${queryString}`;
  } catch {
    return trimmed
      .replace(/#.*$/, '')
      .replace(URL_SCHEME_PREFIX_REGEX, '')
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
  'just a moment',
  'just a moment...',
  'attention required! | cloudflare',
  'access denied',
  'log in / x',
  'log in / twitter',
  'reddit - dive into anything',
  'verify you are human',
  '403 forbidden',
  'robot or human?',
  'robot or human',
  'are you a robot?',
  'enable javascript and cookies to continue',
]);

export function isPlaceholderLikeTitle(
  title: string | null | undefined,
  domain?: string
): boolean {
  const trimmed = (title || '').trim().toLowerCase();
  if (trimmed.length <= 1) return true;
  if (
    GENERIC_PLACEHOLDER_TITLES.has(trimmed) ||
    trimmed.startsWith('youtube clip (') ||
    trimmed.startsWith('youtube video (') ||
    isUrlLikeLabel(trimmed)
  ) {
    return true;
  }
  if (domain) {
    const cleanDomain = domain.trim().toLowerCase();
    const strippedDomain = cleanDomain.replace(/^(www|m|mobile)\./, '');
    const strippedTitle = trimmed.replace(/^(www|m|mobile)\./, '');
    if (trimmed === cleanDomain || strippedTitle === strippedDomain) {
      return true;
    }
  }
  return false;
}

function mergeDuplicateLinkMetadata(kept: LinkItem, duplicate: LinkItem): {
  merged: LinkItem;
  changed: boolean;
} {
  let changed = false;
  const next: LinkItem = { ...kept };

  const duplicateTitle = typeof duplicate.title === 'string' ? duplicate.title.trim() : '';
  if (
    isPlaceholderLikeTitle(kept.title, kept.domain) &&
    !isPlaceholderLikeTitle(duplicate.title, duplicate.domain) &&
    duplicateTitle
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

  if (
    (!kept.favicon || isGoogleFaviconProxyUrl(kept.favicon)) &&
    duplicate.favicon &&
    !isGoogleFaviconProxyUrl(duplicate.favicon)
  ) {
    next.favicon = duplicate.favicon;
    changed = true;
  } else if (!kept.favicon && duplicate.favicon) {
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

  if (!kept.original_title && duplicate.original_title) {
    next.original_title = duplicate.original_title;
    changed = true;
  }

  if (!kept.pinned && duplicate.pinned) {
    next.pinned = true;
    changed = true;
  }

  return { merged: next, changed };
}

/**
 * Finds an existing tab with the same normalized URL inside the specified target folder lane.
 */
export function findDuplicateLinkInFolder(
  rawUrl: string,
  folderId: string | null | undefined,
  existingLinks: readonly LinkItem[],
  folders: readonly Folder[] = [],
  excludeLinkId?: string
): LinkItem | null {
  const targetKey = normalizeLinkUrlKey(rawUrl);
  if (!targetKey) return null;
  const targetLaneKey = getFolderLaneKey(folderId);

  const folderOrderMap = new Map<string, number>();
  folders.forEach((folder, idx) => {
    folderOrderMap.set(folder.id, folder.order_index ?? idx);
  });

  const matches = existingLinks.filter((item) => {
    if (excludeLinkId && item.id === excludeLinkId) return false;
    if (getFolderLaneKey(item.folder_id) !== targetLaneKey) return false;
    return normalizeLinkUrlKey(item.url) === targetKey;
  });

  if (matches.length === 0) return null;
  matches.sort((a, b) => compareLinksByFirstAppearance(a, b, folderOrderMap));
  return matches[0] ?? null;
}

/**
 * Finds all existing tabs with the same normalized URL living in OTHER folder lanes.
 */
export function findCrossFolderDuplicateLinks(
  rawUrl: string,
  targetFolderId: string | null | undefined,
  existingLinks: readonly LinkItem[],
  folders: readonly Folder[] = [],
  excludeLinkId?: string
): LinkItem[] {
  const targetKey = normalizeLinkUrlKey(rawUrl);
  if (!targetKey) return [];
  const targetLaneKey = getFolderLaneKey(targetFolderId);

  const folderOrderMap = new Map<string, number>();
  folders.forEach((folder, idx) => {
    folderOrderMap.set(folder.id, folder.order_index ?? idx);
  });

  const matches = existingLinks.filter((item) => {
    if (excludeLinkId && item.id === excludeLinkId) return false;
    if (getFolderLaneKey(item.folder_id) === targetLaneKey) return false;
    return normalizeLinkUrlKey(item.url) === targetKey;
  });

  matches.sort((a, b) => compareLinksByFirstAppearance(a, b, folderOrderMap));
  return matches;
}

export interface DeduplicateLinksResult {
  links: LinkItem[];
  removedLinks: LinkItem[];
  updatedKeptLinks: LinkItem[];
}

/**
 * Deduplicates identical normalized URLs within the same folder lane (preserving cross-folder
 * copies so users can organize one link across multiple groups with paired duplicate highlights).
 * Keeps existing sparse `order_index` values intact so memory never diverges from Firestore.
 * `removedLinks` is informational only; callers must never hard-delete them from storage.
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

  const keptByLaneUrlKey = new Map<string, LinkItem>();
  const changedKeptIds = new Set<string>();
  const removedLinks: LinkItem[] = [];
  const removedIds = new Set<string>();

  for (const link of sortedByAppearance) {
    const urlKey = normalizeLinkUrlKey(link.url);
    if (!urlKey) {
      keptByLaneUrlKey.set(`__id__:${link.id}`, link);
      continue;
    }

    const laneUrlKey = `${getFolderLaneKey(link.folder_id)}::${urlKey}`;
    const existingKept = keptByLaneUrlKey.get(laneUrlKey);
    if (!existingKept) {
      keptByLaneUrlKey.set(laneUrlKey, link);
    } else {
      removedLinks.push(link);
      removedIds.add(link.id);
      const { merged, changed } = mergeDuplicateLinkMetadata(existingKept, link);
      if (changed) {
        keptByLaneUrlKey.set(laneUrlKey, merged);
        changedKeptIds.add(merged.id);
      }
    }
  }

  if (removedLinks.length === 0) {
    return { links: allLinks, removedLinks: [], updatedKeptLinks: [] };
  }

  const keptById = new Map<string, LinkItem>();
  for (const item of keptByLaneUrlKey.values()) {
    keptById.set(item.id, item);
  }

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
    for (const item of laneItems) {
      normalizedLinks.push(item);
      if (changedKeptIds.has(item.id)) {
        updatedKeptLinks.push(item);
      }
    }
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
 * Hides duplicate URLs (callers must never hard-delete `removedDuplicateLinks`) while keeping
 * each distinct link in its assigned group so dragging one tab never pulls siblings along.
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
    const orderA = Number.isFinite(a.order_index) ? a.order_index : Number.MAX_SAFE_INTEGER;
    const orderB = Number.isFinite(b.order_index) ? b.order_index : Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) {
      return orderA - orderB;
    }
    return (a.created_at || '').localeCompare(b.created_at || '');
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
 * Moves a link within or across lanes using sparse midpoint ordering so single-card moves
 * update only the moved link, rebalancing the destination lane ONLY when `needsRebalance` is true.
 */
export function moveAndReorderGroupLinks(
  allLinks: LinkItem[],
  options: MoveAndReorderGroupLinkOptions
): LinkItem[] {
  const movingLink = allLinks.find((item) => item.id === options.linkId);
  if (!movingLink) {
    return allLinks;
  }

  const targetLaneKey = getFolderLaneKey(options.targetFolderId);
  const resolvedTargetFolderId =
    targetLaneKey === '__ungrouped__' ? null : targetLaneKey;
  const sourceLaneKey = getFolderLaneKey(movingLink.folder_id);
  const isCrossFolderMove = sourceLaneKey !== targetLaneKey;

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

  const origDestSorted = sortGroupLinks(laneMap.get(targetLaneKey) ?? []);

  for (const key of laneKeys) {
    const sorted = sortGroupLinks(laneMap.get(key) ?? []).filter(
      (item) => item.id !== options.linkId
    );
    laneMap.set(key, sorted);
  }

  const destList = laneMap.get(targetLaneKey) ?? [];

  let insertIndex = destList.length;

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
    const movingBucketKey = getLinkSourceBucketKey(movingLink);
    let lastSameSourceIdx = -1;
    for (let i = destList.length - 1; i >= 0; i--) {
      if (getLinkSourceBucketKey(destList[i]) === movingBucketKey) {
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

  // No-op guard: moving a card within the same lane to its existing slot writes nothing.
  if (!isCrossFolderMove && movingLink.folder_id === resolvedTargetFolderId) {
    const origIdx = origDestSorted.findIndex((item) => item.id === movingLink.id);
    if (origIdx === insertIndex) {
      return allLinks;
    }
  }

  const prevOrder = insertIndex > 0 ? destList[insertIndex - 1].order_index : null;
  const nextOrder =
    insertIndex < destList.length ? destList[insertIndex].order_index : null;
  const { orderIndex, needsRebalance } = computeSparseOrderIndex(prevOrder, nextOrder);

  const nowIso = new Date().toISOString();
  const transitionedLink: LinkItem = {
    ...movingLink,
    folder_id: resolvedTargetFolderId,
    order_index: orderIndex,
    updated_at: nowIso,
  };

  destList.splice(insertIndex, 0, transitionedLink);

  if (needsRebalance) {
    const rebalanced = rebalanceSparseOrders(destList);
    const rebalancedOrderById = new Map(
      rebalanced.map((entry) => [entry.id, entry.order_index])
    );
    laneMap.set(
      targetLaneKey,
      destList.map((item) => {
        const nextOrderValue = rebalancedOrderById.get(item.id);
        if (nextOrderValue === undefined || nextOrderValue === item.order_index) {
          return item;
        }
        return { ...item, order_index: nextOrderValue };
      })
    );
  } else {
    laneMap.set(targetLaneKey, destList);
  }

  const result: LinkItem[] = [];
  for (const key of laneKeys) {
    const list = laneMap.get(key) ?? [];
    for (const item of list) {
      result.push(item);
    }
  }

  return result;
}

function insertLinkIntoLaneWithSparseOrder(
  allLinks: LinkItem[],
  candidateLink: LinkItem,
  insertIndex: number,
  preferredOrderIndex?: number
): LinkItem[] {
  const others = allLinks.filter((item) => item.id !== candidateLink.id);
  const targetLaneKey = getFolderLaneKey(candidateLink.folder_id);
  const laneKeys: string[] = [];
  const laneMap = new Map<string, LinkItem[]>();

  const ensureLane = (key: string) => {
    if (!laneMap.has(key)) {
      laneKeys.push(key);
      laneMap.set(key, []);
    }
  };

  for (const link of others) {
    const key = getFolderLaneKey(link.folder_id);
    ensureLane(key);
    laneMap.get(key)!.push(link);
  }
  ensureLane(targetLaneKey);

  for (const key of laneKeys) {
    laneMap.set(key, sortGroupLinks(laneMap.get(key) ?? []));
  }

  const destList = laneMap.get(targetLaneKey) ?? [];
  const clampedIndex = Math.max(0, Math.min(destList.length, insertIndex));
  const prevOrder = clampedIndex > 0 ? destList[clampedIndex - 1].order_index : null;
  const nextOrder =
    clampedIndex < destList.length ? destList[clampedIndex].order_index : null;

  const canReusePreferred =
    preferredOrderIndex !== undefined &&
    Number.isFinite(preferredOrderIndex) &&
    preferredOrderIndex >= 0 &&
    preferredOrderIndex <= MAX_ORDER_INDEX &&
    (prevOrder === null || preferredOrderIndex > prevOrder) &&
    (nextOrder === null || preferredOrderIndex < nextOrder);

  let nextOrderIndex: number;
  let needsRebalance = false;
  if (canReusePreferred) {
    nextOrderIndex = preferredOrderIndex as number;
  } else {
    const sparse = computeSparseOrderIndex(prevOrder, nextOrder);
    nextOrderIndex = sparse.orderIndex;
    needsRebalance = sparse.needsRebalance;
  }

  const placedLink: LinkItem = {
    ...candidateLink,
    order_index: nextOrderIndex,
  };
  destList.splice(clampedIndex, 0, placedLink);

  if (needsRebalance) {
    const rebalanced = rebalanceSparseOrders(destList);
    const rebalancedOrderById = new Map(
      rebalanced.map((entry) => [entry.id, entry.order_index])
    );
    laneMap.set(
      targetLaneKey,
      destList.map((item) => {
        const updatedOrder = rebalancedOrderById.get(item.id);
        if (updatedOrder === undefined || updatedOrder === item.order_index) {
          return item;
        }
        return { ...item, order_index: updatedOrder };
      })
    );
  } else {
    laneMap.set(targetLaneKey, destList);
  }

  const result: LinkItem[] = [];
  for (const key of laneKeys) {
    const list = laneMap.get(key) ?? [];
    for (const item of list) {
      result.push(item);
    }
  }
  return result;
}

/**
 * Inserts a new tab into its lane at an in-lane `targetLinkId` (default `'after'`),
 * else after the last tab from the same source, else at the lane end, using sparse ordering.
 */
export function placeNewLinkInLane(
  allLinks: LinkItem[],
  newLink: LinkItem,
  targetLinkId?: string | null,
  position?: 'before' | 'after'
): LinkItem[] {
  const others = allLinks.filter((item) => item.id !== newLink.id);
  const targetLaneKey = getFolderLaneKey(newLink.folder_id);
  const lane = sortGroupLinks(
    others.filter((item) => getFolderLaneKey(item.folder_id) === targetLaneKey)
  );

  let insertIndex = lane.length;
  if (targetLinkId) {
    const idx = lane.findIndex((item) => item.id === targetLinkId);
    if (idx !== -1) {
      insertIndex = position === 'before' ? idx : idx + 1;
    } else if (position === 'before') {
      insertIndex = 0;
    }
  } else {
    const bucketKey = getLinkSourceBucketKey(newLink);
    let lastSameSourceIdx = -1;
    for (let i = lane.length - 1; i >= 0; i--) {
      if (getLinkSourceBucketKey(lane[i]) === bucketKey) {
        lastSameSourceIdx = i;
        break;
      }
    }
    if (lastSameSourceIdx !== -1) {
      insertIndex = lastSameSourceIdx + 1;
    } else if (position === 'before') {
      insertIndex = 0;
    }
  }

  return insertLinkIntoLaneWithSparseOrder(others, newLink, insertIndex);
}

/**
 * Restores a deleted tab into its lane near its previous sparse `order_index` when the
 * original folder still exists (reusing its exact slot when available to avoid sibling writes),
 * or appends it to a fallback folder.
 */
export function placeRestoredLinkInLane(
  allLinks: LinkItem[],
  restoredLink: LinkItem,
  preferredOrderIndex: number,
  inOriginalFolder: boolean
): LinkItem[] {
  const others = allLinks.filter((item) => item.id !== restoredLink.id);
  const targetLaneKey = getFolderLaneKey(restoredLink.folder_id);
  const lane = sortGroupLinks(
    others.filter((item) => getFolderLaneKey(item.folder_id) === targetLaneKey)
  );

  if (!inOriginalFolder || !Number.isFinite(preferredOrderIndex)) {
    return insertLinkIntoLaneWithSparseOrder(others, restoredLink, lane.length);
  }

  const nextIdx = lane.findIndex((item) => item.order_index > preferredOrderIndex);
  const insertIndex = nextIdx === -1 ? lane.length : nextIdx;
  return insertLinkIntoLaneWithSparseOrder(
    others,
    restoredLink,
    insertIndex,
    preferredOrderIndex
  );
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
 * Clusters >= 2 adjacent tabs from the same YouTube channel or domain into sub-groups.
 * Preserves `order_index` order so dragging a single tab never pulls non-adjacent siblings.
 */
export function clusterGroupLinksBySource(
  groupLinks: LinkItem[],
  options?: { preserveOrder?: boolean }
): ClusteredGroupResult {
  const sortedLinks = options?.preserveOrder
    ? groupLinks
    : sortGroupLinks(groupLinks);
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
      if (
        (!prevRun.favicon || isGoogleFaviconProxyUrl(prevRun.favicon)) &&
        meta.favicon &&
        !isGoogleFaviconProxyUrl(meta.favicon)
      ) {
        prevRun.favicon = meta.favicon;
      } else if (!prevRun.favicon && meta.favicon) {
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


