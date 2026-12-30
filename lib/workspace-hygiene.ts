import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_TAGS,
  MAX_LINK_URL_LENGTH,
  MAX_TAG_LENGTH,
} from './types';
import {
  isPlaceholderLikeTitle,
  normalizeLinkUrlKey,
  sanitizeLinkTags,
  toHttpUrlOrEmpty,
  truncateUtf8,
} from './kanban-rules';
import {
  getVisibleLinkTags,
  normalizeTagFilterKey,
} from './tab-ui-helpers';
import { cleanTrackingUrl } from './url-cleaner';

export type LinkHealthKind =
  | 'ok'
  | 'redirected'
  | 'broken'
  | 'restricted'
  | 'unreachable';

export type LinkHealthErrorCode =
  | 'timeout'
  | 'network'
  | 'too_many_redirects'
  | 'blocked';

export interface LinkHealthProbeResult {
  url: string;
  kind: LinkHealthKind;
  httpStatus: number | null;
  finalUrl: string | null;
  errorCode?: LinkHealthErrorCode;
}

export type HealthScanScope = 'active' | 'all' | 'folder' | 'broken-only';

export interface DuplicateCopyEntry {
  link: LinkItem;
  folderId: string | null;
  folderName: string;
  folderPath: string | null;
}

export interface DuplicateCluster {
  urlKey: string;
  canonicalUrl: string;
  displayTitle: string;
  domain: string;
  copies: DuplicateCopyEntry[];
  recommendedKeepId: string;
}

export interface DuplicateMergeOptions {
  mergeTags?: boolean;
  preservePinned?: boolean;
  preserveActiveStatus?: boolean;
}

export interface DuplicateMergePlan {
  urlKey: string;
  keepLinkId: string;
  keepPatch: Partial<Pick<LinkItem, 'tags' | 'pinned' | 'status'>>;
  deleteLinkIds: string[];
  mergedTagsCount: number;
}

export interface WorkspaceTagStat {
  tag: string;
  normalized: string;
  totalCount: number;
  activeCount: number;
  archivedCount: number;
  sampleDomains: string[];
}

export interface SimilarTagPair {
  sourceTag: string;
  targetTag: string;
  sourceCount: number;
  targetCount: number;
}

export interface TagPatchEntry {
  id: string;
  beforeTags: string[];
  afterTags: string[];
}

export interface TagMutationPlan {
  sourceTag: string;
  targetTag: string | null;
  merged: boolean;
  entries: TagPatchEntry[];
}

export interface HealthScanTargetBatch {
  uniqueUrls: string[];
  linkIdsByUrl: Map<string, string[]>;
  totalLinks: number;
}

const RESTRICTED_HTTP_STATUSES = new Set([401, 403, 429]);
const INTERNAL_TAGS = new Set(['saved-tab']);
const tagCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

/**
 * Shared predicate for whether a saved tab currently carries a confirmed broken HTTP status.
 * Excludes 401/403/429 (auth walls / bot protection / rate limits) to avoid false positives.
 */
export function isLinkBroken(
  link: Pick<LinkItem, 'scrape_status' | 'http_status'>
): boolean {
  return (
    link.scrape_status === 'degraded' &&
    typeof link.http_status === 'number' &&
    link.http_status >= 400 &&
    !RESTRICTED_HTTP_STATUSES.has(link.http_status)
  );
}

/**
 * Classifies an HTTP status and optional final redirected URL into a Hygiene Studio health bucket.
 */
export function classifyHttpHealthStatus(
  status: number,
  initialUrl: string,
  finalUrl?: string | null
): { kind: LinkHealthKind; finalUrl: string | null } {
  if (!Number.isInteger(status) || status <= 0) {
    return { kind: 'unreachable', finalUrl: null };
  }

  if (status >= 200 && status < 300) {
    const safeFinalRaw = finalUrl
      ? toHttpUrlOrEmpty(finalUrl, MAX_LINK_URL_LENGTH)
      : '';
    if (safeFinalRaw) {
      const cleanedFinal = toHttpUrlOrEmpty(
        cleanTrackingUrl(safeFinalRaw).url,
        MAX_LINK_URL_LENGTH
      );
      const initialKey = normalizeLinkUrlKey(initialUrl);
      const finalKey = normalizeLinkUrlKey(cleanedFinal || safeFinalRaw);
      if (initialKey && finalKey && initialKey !== finalKey) {
        return {
          kind: 'redirected',
          finalUrl: cleanedFinal || safeFinalRaw,
        };
      }
    }
    return { kind: 'ok', finalUrl: null };
  }

  if (RESTRICTED_HTTP_STATUSES.has(status)) {
    return { kind: 'restricted', finalUrl: null };
  }

  if (status >= 400 && status <= 599) {
    return { kind: 'broken', finalUrl: null };
  }

  // 3xx returned without resolution (e.g. missing Location)
  return { kind: 'ok', finalUrl: null };
}

/**
 * Builds a safe Wayback Machine lookup URL for recovering dead or unreachable tabs.
 */
export function buildWaybackUrl(rawUrl: string): string {
  const safe = toHttpUrlOrEmpty(rawUrl, MAX_LINK_URL_LENGTH);
  if (!safe) return '';
  return `https://web.archive.org/web/*/${encodeURIComponent(safe)}`;
}

/**
 * Selects links matching the requested scan scope and deduplicates network probes by URL.
 */
export function selectHealthScanTargets(
  links: readonly LinkItem[],
  scope: HealthScanScope,
  activeFolderId: string | null = null
): HealthScanTargetBatch {
  const linkIdsByUrl = new Map<string, string[]>();
  const uniqueUrls: string[] = [];
  let totalLinks = 0;

  for (const link of links) {
    if (scope === 'active' && link.status === LinkStatus.ARCHIVED) {
      continue;
    }
    if (scope === 'folder') {
      if (activeFolderId === '__ungrouped__') {
        if (link.folder_id !== null) continue;
      } else if (activeFolderId) {
        if (link.folder_id !== activeFolderId) continue;
      }
    }
    if (scope === 'broken-only' && !isLinkBroken(link)) {
      continue;
    }

    const safeUrl = toHttpUrlOrEmpty(link.url, MAX_LINK_URL_LENGTH);
    if (!safeUrl) continue;

    totalLinks += 1;
    const bucket = linkIdsByUrl.get(safeUrl);
    if (bucket) {
      bucket.push(link.id);
    } else {
      linkIdsByUrl.set(safeUrl, [link.id]);
      uniqueUrls.push(safeUrl);
    }
  }

  return { uniqueUrls, linkIdsByUrl, totalLinks };
}

function statusPriority(status: LinkStatus): number {
  if (status === LinkStatus.READING) return 3;
  if (status === LinkStatus.UNREAD) return 2;
  return 1;
}

function parseIsoMs(iso: string | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Deterministically picks the best surviving tab in a duplicate cluster:
 * pinned > active status (READING > UNREAD > ARCHIVED) > healthy non-placeholder metadata
 * > tag count > most recently updated > earliest order_index.
 */
export function pickRecommendedSurvivor(copies: readonly LinkItem[]): string {
  if (copies.length === 0) return '';
  if (copies.length === 1) return copies[0].id;

  const ranked = copies.slice().sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;

    const statusDiff = statusPriority(b.status) - statusPriority(a.status);
    if (statusDiff !== 0) return statusDiff;

    const healthyA = a.scrape_status === 'ok' && !isLinkBroken(a) ? 1 : 0;
    const healthyB = b.scrape_status === 'ok' && !isLinkBroken(b) ? 1 : 0;
    if (healthyB !== healthyA) return healthyB - healthyA;

    const realTitleA = !isPlaceholderLikeTitle(a.title, a.domain) ? 1 : 0;
    const realTitleB = !isPlaceholderLikeTitle(b.title, b.domain) ? 1 : 0;
    if (realTitleB !== realTitleA) return realTitleB - realTitleA;

    const richScoreA =
      (a.description?.trim() ? 1 : 0) + (a.image_url ? 1 : 0);
    const richScoreB =
      (b.description?.trim() ? 1 : 0) + (b.image_url ? 1 : 0);
    if (richScoreB !== richScoreA) return richScoreB - richScoreA;

    const tagDiff =
      getVisibleLinkTags(b.tags).length - getVisibleLinkTags(a.tags).length;
    if (tagDiff !== 0) return tagDiff;

    const updatedDiff = parseIsoMs(b.updated_at) - parseIsoMs(a.updated_at);
    if (updatedDiff !== 0) return updatedDiff;

    if (a.order_index !== b.order_index) {
      return a.order_index - b.order_index;
    }
    return a.id.localeCompare(b.id);
  });

  return ranked[0].id;
}

function buildFolderBreadcrumbMap(
  folders: readonly Folder[]
): Map<string, { name: string; path: string | null }> {
  const byId = new Map<string, Folder>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
  }

  const result = new Map<string, { name: string; path: string | null }>();
  for (const folder of folders) {
    const ancestors: string[] = [];
    const seen = new Set<string>([folder.id]);
    let cursor = folder.parent_id;
    while (cursor && !seen.has(cursor)) {
      const parent = byId.get(cursor);
      if (!parent) break;
      seen.add(cursor);
      ancestors.push(parent.name);
      cursor = parent.parent_id;
    }
    ancestors.reverse();
    result.set(folder.id, {
      name: folder.name,
      path:
        ancestors.length > 0
          ? `${ancestors.join(' / ')} / ${folder.name}`
          : null,
    });
  }
  return result;
}

/**
 * Groups workspace links sharing the same normalized URL into actionable duplicate clusters.
 */
export function buildDuplicateClusters(
  links: readonly LinkItem[],
  folders: readonly Folder[],
  ungroupedLabel = 'Ungrouped'
): DuplicateCluster[] {
  if (links.length < 2) return [];

  const folderInfoById = buildFolderBreadcrumbMap(folders);
  const buckets = new Map<string, LinkItem[]>();

  for (const link of links) {
    const urlKey = normalizeLinkUrlKey(link.url);
    if (!urlKey) continue;
    const bucket = buckets.get(urlKey);
    if (bucket) {
      bucket.push(link);
    } else {
      buckets.set(urlKey, [link]);
    }
  }

  const clusters: DuplicateCluster[] = [];
  for (const [urlKey, bucket] of buckets.entries()) {
    if (bucket.length < 2) continue;
    const recommendedKeepId = pickRecommendedSurvivor(bucket);
    const survivor =
      bucket.find((item) => item.id === recommendedKeepId) ?? bucket[0];
    const copies: DuplicateCopyEntry[] = bucket.map((link) => {
      const folderInfo = link.folder_id
        ? folderInfoById.get(link.folder_id) ?? null
        : null;
      return {
        link,
        folderId: link.folder_id ?? null,
        folderName: folderInfo?.name ?? ungroupedLabel,
        folderPath: folderInfo?.path ?? null,
      };
    });

    clusters.push({
      urlKey,
      canonicalUrl: survivor.url,
      displayTitle: survivor.title?.trim() || survivor.domain || survivor.url,
      domain: (survivor.domain || '').replace(/^www\./i, ''),
      copies,
      recommendedKeepId,
    });
  }

  return clusters.sort((a, b) => {
    if (b.copies.length !== a.copies.length) {
      return b.copies.length - a.copies.length;
    }
    return tagCollator.compare(a.displayTitle, b.displayTitle);
  });
}

function areTagArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Computes the surviving link patch and redundant link IDs to delete for a single duplicate cluster.
 */
export function planDuplicateClusterMerge(
  copies: readonly LinkItem[],
  keepLinkId: string,
  options: DuplicateMergeOptions = {}
): DuplicateMergePlan | null {
  if (copies.length < 2) return null;
  const survivor = copies.find((item) => item.id === keepLinkId);
  if (!survivor) return null;

  const mergeTags = options.mergeTags ?? true;
  const preservePinned = options.preservePinned ?? true;
  const preserveActiveStatus = options.preserveActiveStatus ?? true;

  const deleteLinkIds: string[] = [];
  const keepPatch: Partial<Pick<LinkItem, 'tags' | 'pinned' | 'status'>> = {};
  let mergedTagsCount = 0;

  for (const item of copies) {
    if (item.id !== survivor.id) {
      deleteLinkIds.push(item.id);
    }
  }
  if (deleteLinkIds.length === 0) return null;

  if (mergeTags) {
    const existingVisible = getVisibleLinkTags(survivor.tags);
    const seen = new Set(existingVisible.map((tag) => tag.toLowerCase()));
    const combined = [...existingVisible];

    for (const item of copies) {
      if (item.id === survivor.id) continue;
      for (const tag of getVisibleLinkTags(item.tags)) {
        const key = tag.toLowerCase();
        if (seen.has(key)) continue;
        if (combined.length >= MAX_LINK_TAGS) break;
        seen.add(key);
        combined.push(tag);
        mergedTagsCount += 1;
      }
    }

    const sanitized = sanitizeLinkTags(combined);
    const currentSanitized = sanitizeLinkTags(survivor.tags);
    if (!areTagArraysEqual(sanitized, currentSanitized)) {
      keepPatch.tags = sanitized;
    }
  }

  if (
    preservePinned &&
    !survivor.pinned &&
    copies.some((item) => Boolean(item.pinned))
  ) {
    keepPatch.pinned = true;
  }

  if (preserveActiveStatus && survivor.status === LinkStatus.ARCHIVED) {
    if (copies.some((item) => item.status === LinkStatus.READING)) {
      keepPatch.status = LinkStatus.READING;
    } else if (copies.some((item) => item.status === LinkStatus.UNREAD)) {
      keepPatch.status = LinkStatus.UNREAD;
    }
  }

  return {
    urlKey: normalizeLinkUrlKey(survivor.url),
    keepLinkId: survivor.id,
    keepPatch,
    deleteLinkIds,
    mergedTagsCount,
  };
}

/**
 * Collects per-tag statistics across all links (active + archived) with sample domains.
 */
export function collectWorkspaceTagStats(
  links: readonly LinkItem[]
): WorkspaceTagStat[] {
  const statsByKey = new Map<
    string,
    {
      tag: string;
      totalCount: number;
      activeCount: number;
      archivedCount: number;
      domains: Set<string>;
    }
  >();

  for (const link of links) {
    const isArchived = link.status === LinkStatus.ARCHIVED;
    const cleanDomain = (link.domain || '').replace(/^www\./i, '').trim();
    const visibleTags = getVisibleLinkTags(link.tags);

    for (const displayTag of visibleTags) {
      const key = displayTag.toLowerCase();
      const existing = statsByKey.get(key);
      if (existing) {
        existing.totalCount += 1;
        if (isArchived) existing.archivedCount += 1;
        else existing.activeCount += 1;
        if (cleanDomain && existing.domains.size < 3) {
          existing.domains.add(cleanDomain);
        }
      } else {
        const domains = new Set<string>();
        if (cleanDomain) domains.add(cleanDomain);
        statsByKey.set(key, {
          tag: displayTag,
          totalCount: 1,
          activeCount: isArchived ? 0 : 1,
          archivedCount: isArchived ? 1 : 0,
          domains,
        });
      }
    }
  }

  return Array.from(statsByKey.entries())
    .map(([normalized, entry]) => ({
      tag: entry.tag,
      normalized,
      totalCount: entry.totalCount,
      activeCount: entry.activeCount,
      archivedCount: entry.archivedCount,
      sampleDomains: Array.from(entry.domains),
    }))
    .sort((a, b) => {
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return tagCollator.compare(a.tag, b.tag);
    });
}

function skeletonizeTagKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/**
 * Finds likely duplicate tag pairs (punctuation/spacing variants like `react-js` vs `reactjs`,
 * diacritic variants, or simple English singular/plural like `tool` vs `tools`).
 */
export function findSimilarTagPairs(
  stats: readonly WorkspaceTagStat[],
  maxPairs = 6
): SimilarTagPair[] {
  if (stats.length < 2) return [];

  const pairs: SimilarTagPair[] = [];
  const usedKeys = new Set<string>();

  for (let i = 0; i < stats.length && pairs.length < maxPairs; i += 1) {
    const a = stats[i];
    if (usedKeys.has(a.normalized)) continue;
    const skelA = skeletonizeTagKey(a.tag);
    if (skelA.length < 2) continue;

    for (let j = i + 1; j < stats.length && pairs.length < maxPairs; j += 1) {
      const b = stats[j];
      if (usedKeys.has(b.normalized)) continue;
      const skelB = skeletonizeTagKey(b.tag);
      if (skelB.length < 2) continue;

      const sameSkeleton = skelA === skelB;
      const singularPlural =
        skelA.length >= 4 &&
        skelB.length >= 4 &&
        (skelA === `${skelB}s` || skelB === `${skelA}s`);

      if (!sameSkeleton && !singularPlural) continue;

      // Recommend merging the less-used tag into the more-used tag.
      const keepA =
        a.totalCount > b.totalCount ||
        (a.totalCount === b.totalCount && a.tag.length <= b.tag.length);
      const target = keepA ? a : b;
      const source = keepA ? b : a;

      pairs.push({
        sourceTag: source.tag,
        targetTag: target.tag,
        sourceCount: source.totalCount,
        targetCount: target.totalCount,
      });
      usedKeys.add(source.normalized);
      break;
    }
  }

  return pairs;
}

export function sanitizeWorkspaceTagName(rawTag: string): string {
  if (typeof rawTag !== 'string') return '';
  const cleaned = truncateUtf8(
    rawTag.trim().replace(/^#+/, '').trim(),
    MAX_TAG_LENGTH
  ).trim();
  const key = cleaned.toLowerCase();
  if (!key || INTERNAL_TAGS.has(key)) return '';
  return cleaned;
}

/**
 * Plans a workspace-wide tag rename or merge (when targetTag already exists elsewhere).
 */
export function planWorkspaceTagRename(
  links: readonly LinkItem[],
  sourceTag: string,
  targetTag: string
): TagMutationPlan | null {
  const sourceKey = normalizeTagFilterKey(sourceTag);
  const cleanTarget = sanitizeWorkspaceTagName(targetTag);
  const targetKey = cleanTarget.toLowerCase();
  if (!sourceKey || !cleanTarget || INTERNAL_TAGS.has(sourceKey)) {
    return null;
  }

  let targetExistsElsewhere = false;
  if (sourceKey !== targetKey) {
    for (const link of links) {
      if (
        getVisibleLinkTags(link.tags).some(
          (tag) => tag.toLowerCase() === targetKey
        )
      ) {
        targetExistsElsewhere = true;
        break;
      }
    }
  }

  const entries: TagPatchEntry[] = [];
  for (const link of links) {
    const rawTags = Array.isArray(link.tags) ? link.tags : [];
    const beforeSanitized = sanitizeLinkTags(rawTags);
    const hasSource = beforeSanitized.some(
      (tag) => tag.toLowerCase() === sourceKey
    );
    if (!hasSource) continue;

    const nextVisible: string[] = [];
    const seen = new Set<string>();
    for (const tag of beforeSanitized) {
      const lower = tag.toLowerCase();
      if (INTERNAL_TAGS.has(lower)) continue;
      const replacement = lower === sourceKey ? cleanTarget : tag;
      const replKey = replacement.toLowerCase();
      if (seen.has(replKey)) continue;
      seen.add(replKey);
      nextVisible.push(replacement);
      if (nextVisible.length >= MAX_LINK_TAGS) break;
    }

    const afterSanitized = sanitizeLinkTags(nextVisible);
    if (areTagArraysEqual(beforeSanitized, afterSanitized)) continue;

    entries.push({
      id: link.id,
      beforeTags: beforeSanitized,
      afterTags: afterSanitized,
    });
  }

  if (entries.length === 0) return null;

  return {
    sourceTag: sourceTag.trim().replace(/^#+/, '').trim(),
    targetTag: cleanTarget,
    merged: targetExistsElsewhere,
    entries,
  };
}

/**
 * Plans a workspace-wide tag deletion across all links (active + archived).
 */
export function planWorkspaceTagDelete(
  links: readonly LinkItem[],
  sourceTag: string
): TagMutationPlan | null {
  const sourceKey = normalizeTagFilterKey(sourceTag);
  if (!sourceKey || INTERNAL_TAGS.has(sourceKey)) return null;

  const entries: TagPatchEntry[] = [];
  for (const link of links) {
    const rawTags = Array.isArray(link.tags) ? link.tags : [];
    const beforeSanitized = sanitizeLinkTags(rawTags);
    const hasSource = beforeSanitized.some(
      (tag) => tag.toLowerCase() === sourceKey
    );
    if (!hasSource) continue;

    const afterSanitized = sanitizeLinkTags(
      beforeSanitized.filter((tag) => tag.toLowerCase() !== sourceKey)
    );
    if (areTagArraysEqual(beforeSanitized, afterSanitized)) continue;

    entries.push({
      id: link.id,
      beforeTags: beforeSanitized,
      afterTags: afterSanitized,
    });
  }

  if (entries.length === 0) return null;

  return {
    sourceTag: sourceTag.trim().replace(/^#+/, '').trim(),
    targetTag: null,
    merged: false,
    entries,
  };
}
