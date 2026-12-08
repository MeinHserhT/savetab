import { Folder, LinkItem, TabGroupColor } from './types';
import {
  normalizeLinkSourceDomain,
  resolveYouTubeChannelFromLink,
} from './kanban-rules';

export interface SearchLinkHit {
  kind: 'link';
  link: LinkItem;
  folderName: string | null;
  /** Full ancestor/folder breadcrumb (e.g. "Engineering / Docs") when nested, or null when top-level/ungrouped. */
  folderPath: string | null;
  folderColor: TabGroupColor | null;
  channelName: string | null;
  cleanDomain: string;
  matchedTag: string | null;
  score: number;
}

export interface SearchFolderHit {
  kind: 'folder';
  folder: Folder;
  /** Total links across this folder and all nested descendant subgroups (matches Sidebar rollup). */
  linkCount: number;
  /** Links placed directly inside this folder (excluding descendant subgroups). */
  directLinkCount: number;
  /** Number of descendant subgroups under this folder. */
  childFolderCount: number;
  /** Ancestor path (e.g. "Engineering" or "Engineering / Frontend") when nested, or null for root folders. */
  parentPath: string | null;
  score: number;
}

export interface WorkspaceSearchResult {
  links: SearchLinkHit[];
  folders: SearchFolderHit[];
  totalMatchedLinks: number;
  totalMatchedFolders: number;
}

export interface SearchWorkspaceOptions {
  maxLinks?: number;
  maxFolders?: number;
  colorLabels?: Partial<Record<TabGroupColor, string>>;
}

interface IndexedLinkEntry {
  link: LinkItem;
  folderName: string | null;
  folderPath: string | null;
  folderColor: TabGroupColor | null;
  channelName: string | null;
  cleanDomain: string;
  updatedAtMs: number;
  createdAtMs: number;
  normTitle: string;
  normChannel: string;
  normDomain: string;
  normFolder: string;
  normAncestorFolders: readonly string[];
  normUrl: string;
  normDecodedUrl: string;
  normDescription: string;
  normTags: ReadonlyArray<{ raw: string; norm: string }>;
}

interface IndexedFolderEntry {
  folder: Folder;
  linkCount: number;
  directLinkCount: number;
  childFolderCount: number;
  parentPath: string | null;
  normName: string;
  normParentPath: string;
  colorKey: string;
}

export interface WorkspaceSearchIndex {
  links: readonly IndexedLinkEntry[];
  folders: readonly IndexedFolderEntry[];
  recentHitsCache: SearchLinkHit[] | null;
}

const DEFAULT_MAX_LINKS = 50;
const DEFAULT_MAX_FOLDERS = 8;

/**
 * Strips Unicode combining marks and maps Vietnamese đ/Đ to d for diacritic-insensitive search.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Internal system default tags that should never be exposed or matched in workspace search. */
export const INTERNAL_DEFAULT_TAGS: ReadonlySet<string> = new Set(['saved-tab']);

export function filterVisibleTags(tags?: readonly string[]): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  return tags.filter((tag): tag is string => {
    if (typeof tag !== 'string') return false;
    const normalized = normalizeSearchText(tag.replace(/^#+/, ''));
    return Boolean(normalized) && !INTERNAL_DEFAULT_TAGS.has(normalized);
  });
}

function safeDecodeUrlForSearch(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes('%')) return rawUrl;
  try {
    return decodeURIComponent(rawUrl);
  } catch {
    return rawUrl.replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}

function hasWordBoundaryMatch(haystack: string, needle: string): boolean {
  if (!needle) return false;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    if (idx === 0) return true;
    const prev = haystack[idx - 1];
    if (prev && /[\s\-_./:|,()[\]]/.test(prev)) {
      return true;
    }
    idx = haystack.indexOf(needle, idx + 1);
  }
  return false;
}

function parseTimestampMs(raw: string | undefined): number {
  return raw ? Date.parse(raw) : Number.NaN;
}

function compareParsedTimestampDesc(
  ta: number,
  rawA: string | undefined,
  tb: number,
  rawB: string | undefined
): number {
  const aValid = Number.isFinite(ta);
  const bValid = Number.isFinite(tb);
  if (aValid && bValid) {
    return tb - ta;
  }
  if (aValid !== bValid) {
    return aValid ? -1 : 1;
  }
  return (rawB || '').localeCompare(rawA || '');
}

interface FolderAncestorInfo {
  parentPath: string | null;
  fullPath: string | null;
  normAncestorNames: string[];
}

function buildFolderPaths(
  folders: readonly Folder[],
  folderById: ReadonlyMap<string, Folder>,
  includeNormalizedAncestors: boolean
): Map<string, FolderAncestorInfo> {
  const infoById = new Map<string, FolderAncestorInfo>();
  const rawNameById = new Map<string, string>();
  const normNameById = new Map<string, string>();

  for (const folder of folders) {
    const rawName = typeof folder.name === 'string' ? folder.name.trim() : '';
    rawNameById.set(folder.id, rawName);
    if (includeNormalizedAncestors) {
      normNameById.set(folder.id, rawName ? normalizeSearchText(rawName) : '');
    }
  }

  // Memoized top-down resolution for acyclic nodes (O(F)); falls back to cycle-safe walk on loops.
  const visiting = new Set<string>();
  const ancestorNamesCache = new Map<string, string[]>();

  const resolveForFolder = (folderId: string): FolderAncestorInfo => {
    const cached = infoById.get(folderId);
    if (cached) return cached;

    const folder = folderById.get(folderId);
    if (!folder) {
      return { parentPath: null, fullPath: null, normAncestorNames: [] };
    }

    const parentId = folder.parent_id;
    if (!parentId || parentId === folderId || !folderById.has(parentId)) {
      const info: FolderAncestorInfo = {
        parentPath: null,
        fullPath: null,
        normAncestorNames: [],
      };
      ancestorNamesCache.set(folderId, []);
      infoById.set(folderId, info);
      return info;
    }

    if (visiting.has(parentId)) {
      // Cycle fallback: walk parent pointers with a local visited set (mirrors getFolderAncestors).
      const ancestorNames: string[] = [];
      const normAncestors: string[] = [];
      const seen = new Set<string>([folderId]);
      let cursor: string | null = parentId;
      while (cursor && !seen.has(cursor)) {
        const parent = folderById.get(cursor);
        if (!parent) break;
        seen.add(cursor);
        const pName = rawNameById.get(cursor) ?? '';
        if (pName) ancestorNames.push(pName);
        if (includeNormalizedAncestors) {
          const pNorm = normNameById.get(cursor) ?? '';
          if (pNorm) normAncestors.push(pNorm);
        }
        cursor = parent.parent_id ?? null;
      }
      ancestorNames.reverse();
      normAncestors.reverse();
      const parentPath = ancestorNames.length > 0 ? ancestorNames.join(' / ') : null;
      const folderDisplayName = rawNameById.get(folderId) ?? '';
      const info: FolderAncestorInfo = {
        parentPath,
        fullPath: parentPath && folderDisplayName ? `${parentPath} / ${folderDisplayName}` : null,
        normAncestorNames: normAncestors,
      };
      infoById.set(folderId, info);
      return info;
    }

    visiting.add(folderId);
    const parentInfo = resolveForFolder(parentId);
    visiting.delete(folderId);

    const parentCachedNames = ancestorNamesCache.get(parentId);
    const parentRawName = rawNameById.get(parentId) ?? '';
    const ancestorNames = parentCachedNames
      ? parentRawName
        ? [...parentCachedNames, parentRawName]
        : parentCachedNames
      : parentInfo.parentPath
        ? parentRawName
          ? [...parentInfo.parentPath.split(' / '), parentRawName]
          : parentInfo.parentPath.split(' / ')
        : parentRawName
          ? [parentRawName]
          : [];

    const parentNormName = includeNormalizedAncestors ? (normNameById.get(parentId) ?? '') : '';
    const normAncestorNames = includeNormalizedAncestors
      ? parentNormName
        ? [...parentInfo.normAncestorNames, parentNormName]
        : parentInfo.normAncestorNames
      : [];

    const parentPath = ancestorNames.length > 0 ? ancestorNames.join(' / ') : null;
    const folderDisplayName = rawNameById.get(folderId) ?? '';
    const info: FolderAncestorInfo = {
      parentPath,
      fullPath: parentPath && folderDisplayName ? `${parentPath} / ${folderDisplayName}` : null,
      normAncestorNames,
    };
    if (parentCachedNames !== undefined) {
      ancestorNamesCache.set(folderId, ancestorNames);
    }
    infoById.set(folderId, info);
    return info;
  };

  for (const folder of folders) {
    resolveForFolder(folder.id);
  }

  return infoById;
}

function buildFolderRollupCounts(
  folders: readonly Folder[],
  folderById: ReadonlyMap<string, Folder>,
  directLinkCountByFolderId: ReadonlyMap<string, number>
): {
  totalLinkCountByFolderId: Map<string, number>;
  childFolderCountByFolderId: Map<string, number>;
} {
  const childrenByParentId = new Map<string, string[]>();
  for (const folder of folders) {
    if (
      folder.parent_id &&
      folder.parent_id !== folder.id &&
      folderById.has(folder.parent_id)
    ) {
      const list = childrenByParentId.get(folder.parent_id);
      if (list) list.push(folder.id);
      else childrenByParentId.set(folder.parent_id, [folder.id]);
    }
  }

  const totalLinkCountByFolderId = new Map<string, number>();
  const childFolderCountByFolderId = new Map<string, number>();
  // 0/undefined = unvisited, 1 = on active DFS stack, 2 = finalized
  const state = new Map<string, number>();
  const cyclicNodes = new Set<string>();

  const dfs = (folderId: string): { links: number; nodes: number; hitCycle: boolean } => {
    const st = state.get(folderId);
    if (st === 2) {
      return {
        links: totalLinkCountByFolderId.get(folderId) ?? 0,
        nodes: (childFolderCountByFolderId.get(folderId) ?? 0) + 1,
        hitCycle: false,
      };
    }
    if (st === 1) {
      cyclicNodes.add(folderId);
      return { links: 0, nodes: 0, hitCycle: true };
    }

    state.set(folderId, 1);
    let totalLinks = directLinkCountByFolderId.get(folderId) ?? 0;
    let totalNodes = 1;
    let hitCycle = false;

    const children = childrenByParentId.get(folderId);
    if (children) {
      for (const childId of children) {
        const sub = dfs(childId);
        if (sub.hitCycle) {
          hitCycle = true;
        } else {
          totalLinks += sub.links;
          totalNodes += sub.nodes;
        }
      }
    }

    if (hitCycle) {
      cyclicNodes.add(folderId);
      state.set(folderId, 0);
      return { links: 0, nodes: 0, hitCycle: true };
    }

    totalLinkCountByFolderId.set(folderId, totalLinks);
    childFolderCountByFolderId.set(folderId, Math.max(0, totalNodes - 1));
    state.set(folderId, 2);
    return { links: totalLinks, nodes: totalNodes, hitCycle: false };
  };

  for (const folder of folders) {
    if (state.get(folder.id) !== 2) {
      dfs(folder.id);
    }
  }

  // Cycle-safe BFS fallback for any nodes participating in a cycle.
  for (const startId of cyclicNodes) {
    const visited = new Set<string>([startId]);
    const queue = [startId];
    let totalLinks = 0;
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      totalLinks += directLinkCountByFolderId.get(current) ?? 0;
      const children = childrenByParentId.get(current);
      if (!children) continue;
      for (const childId of children) {
        if (!visited.has(childId)) {
          visited.add(childId);
          queue.push(childId);
        }
      }
    }
    totalLinkCountByFolderId.set(startId, totalLinks);
    childFolderCountByFolderId.set(startId, Math.max(0, visited.size - 1));
  }

  return { totalLinkCountByFolderId, childFolderCountByFolderId };
}

function buildNormalizedOptions(options: SearchWorkspaceOptions) {
  const maxLinks =
    typeof options.maxLinks === 'number' && Number.isFinite(options.maxLinks)
      ? Math.max(0, options.maxLinks)
      : DEFAULT_MAX_LINKS;
  const maxFolders =
    typeof options.maxFolders === 'number' && Number.isFinite(options.maxFolders)
      ? Math.max(0, options.maxFolders)
      : DEFAULT_MAX_FOLDERS;
  const colorLabels = options.colorLabels ?? {};
  return { maxLinks, maxFolders, colorLabels };
}

function sortRecentEntries(
  entries: ReadonlyArray<{
    hit: SearchLinkHit;
    updatedAtMs: number;
    createdAtMs: number;
  }>
): SearchLinkHit[] {
  const sorted = entries.slice().sort((a, b) => {
    const updatedCmp = compareParsedTimestampDesc(
      a.updatedAtMs,
      a.hit.link.updated_at,
      b.updatedAtMs,
      b.hit.link.updated_at
    );
    if (updatedCmp !== 0) return updatedCmp;
    const createdCmp = compareParsedTimestampDesc(
      a.createdAtMs,
      a.hit.link.created_at,
      b.createdAtMs,
      b.hit.link.created_at
    );
    if (createdCmp !== 0) return createdCmp;
    if (a.hit.link.order_index !== b.hit.link.order_index) {
      return a.hit.link.order_index - b.hit.link.order_index;
    }
    return a.hit.link.id.localeCompare(b.hit.link.id);
  });
  return sorted.map((item) => item.hit);
}

/**
 * Builds a reusable search index with O(F) folder rollup/paths and pre-normalized fields
 * so interactive search (e.g. CommandPalette) avoids re-normalizing links/folders on every keystroke.
 */
export function createWorkspaceSearchIndex(
  links: readonly LinkItem[],
  folders: readonly Folder[]
): WorkspaceSearchIndex {
  const folderById = new Map<string, Folder>();
  const directLinkCountByFolderId = new Map<string, number>();

  for (const folder of folders) {
    folderById.set(folder.id, folder);
  }
  for (const link of links) {
    if (link.folder_id && folderById.has(link.folder_id)) {
      directLinkCountByFolderId.set(
        link.folder_id,
        (directLinkCountByFolderId.get(link.folder_id) ?? 0) + 1
      );
    }
  }

  const folderPathsById = buildFolderPaths(folders, folderById, true);
  const { totalLinkCountByFolderId, childFolderCountByFolderId } = buildFolderRollupCounts(
    folders,
    folderById,
    directLinkCountByFolderId
  );

  const normFolderNameById = new Map<string, string>();
  const indexedFolders: IndexedFolderEntry[] = folders.map((folder) => {
    const normName =
      typeof folder.name === 'string' ? normalizeSearchText(folder.name) : '';
    normFolderNameById.set(folder.id, normName);
    const parentPath = folderPathsById.get(folder.id)?.parentPath ?? null;
    const normParentPath = parentPath ? normalizeSearchText(parentPath) : '';
    const colorKey =
      typeof folder.color === 'string' ? normalizeSearchText(folder.color) : '';

    return {
      folder,
      linkCount: totalLinkCountByFolderId.get(folder.id) ?? 0,
      directLinkCount: directLinkCountByFolderId.get(folder.id) ?? 0,
      childFolderCount: childFolderCountByFolderId.get(folder.id) ?? 0,
      parentPath,
      normName,
      normParentPath,
      colorKey,
    };
  });

  const indexedLinks: IndexedLinkEntry[] = links.map((link) => {
    const folder = link.folder_id ? (folderById.get(link.folder_id) ?? null) : null;
    const pathInfo = folder ? folderPathsById.get(folder.id) : undefined;
    const channelName = resolveYouTubeChannelFromLink(link);
    const cleanDomain = normalizeLinkSourceDomain(link);

    const rawUrl = link.url || '';
    const decodedUrl = safeDecodeUrlForSearch(rawUrl);
    const normUrl = normalizeSearchText(rawUrl);
    const normDecodedUrl =
      decodedUrl !== rawUrl ? normalizeSearchText(decodedUrl) : normUrl;

    const normTags = filterVisibleTags(link.tags).map((tag) => ({
      raw: tag,
      norm: normalizeSearchText(tag.replace(/^#+/, '')),
    }));

    return {
      link,
      folderName: folder?.name ?? null,
      folderPath: pathInfo?.fullPath ?? null,
      folderColor: folder?.color ?? null,
      channelName,
      cleanDomain,
      updatedAtMs: parseTimestampMs(link.updated_at),
      createdAtMs: parseTimestampMs(link.created_at),
      normTitle: normalizeSearchText(link.title || ''),
      normChannel: channelName ? normalizeSearchText(channelName) : '',
      normDomain: normalizeSearchText(cleanDomain),
      normFolder: folder ? (normFolderNameById.get(folder.id) ?? '') : '',
      normAncestorFolders: pathInfo?.normAncestorNames ?? [],
      normUrl,
      normDecodedUrl,
      normDescription: normalizeSearchText(link.description || ''),
      normTags,
    };
  });

  return {
    links: indexedLinks,
    folders: indexedFolders,
    recentHitsCache: null,
  };
}

/**
 * Searches a pre-built `WorkspaceSearchIndex` without re-normalizing link/folder fields or recomputing folder trees.
 */
export function searchWorkspaceWithIndex(
  index: WorkspaceSearchIndex,
  query: string,
  options: SearchWorkspaceOptions = {}
): WorkspaceSearchResult {
  const { maxLinks, maxFolders, colorLabels } = buildNormalizedOptions(options);
  const normalizedQuery = normalizeSearchText(query);
  const tokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  if (tokens.length === 0) {
    if (!index.recentHitsCache) {
      index.recentHitsCache = sortRecentEntries(
        index.links.map((entry) => ({
          hit: {
            kind: 'link' as const,
            link: entry.link,
            folderName: entry.folderName,
            folderPath: entry.folderPath,
            folderColor: entry.folderColor,
            channelName: entry.channelName,
            cleanDomain: entry.cleanDomain,
            matchedTag: null,
            score: 0,
          },
          updatedAtMs: entry.updatedAtMs,
          createdAtMs: entry.createdAtMs,
        }))
      );
    }

    return {
      links: index.recentHitsCache.slice(0, maxLinks),
      folders: [],
      totalMatchedLinks: index.recentHitsCache.length,
      totalMatchedFolders: 0,
    };
  }

  const matchedLinkEntries: Array<{ hit: SearchLinkHit; updatedAtMs: number }> = [];

  for (const entry of index.links) {
    let totalScore = 0;
    let allTokensMatched = true;
    let matchedTag: string | null = null;

    for (const token of tokens) {
      let bestTokenScore = 0;
      let extraMatches = 0;

      if (entry.normTitle) {
        if (entry.normTitle === token) {
          bestTokenScore = Math.max(bestTokenScore, 120);
        } else if (entry.normTitle.startsWith(token)) {
          bestTokenScore = Math.max(bestTokenScore, 80);
        } else if (hasWordBoundaryMatch(entry.normTitle, token)) {
          bestTokenScore = Math.max(bestTokenScore, 55);
        } else if (entry.normTitle.includes(token)) {
          bestTokenScore = Math.max(bestTokenScore, 40);
        }
      }

      if (entry.normChannel && entry.normChannel.includes(token)) {
        const s = entry.normChannel.startsWith(token) ? 50 : 32;
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, s);
      }

      if (entry.normDomain && entry.normDomain.includes(token)) {
        const s = entry.normDomain.startsWith(token) ? 45 : 28;
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, s);
      }

      // Strip leading `#` so queries like `#react` match the `react` tag shown as `#react`.
      const isExplicitTagQuery = token.startsWith('#');
      const tagToken = isExplicitTagQuery ? token.slice(1) : token;
      let tagScore = 0;
      if (tagToken) {
        for (const tagEntry of entry.normTags) {
          if (!tagEntry.norm) continue;
          if (tagEntry.norm === tagToken) {
            tagScore = Math.max(tagScore, isExplicitTagQuery ? 60 : 45);
            if (!matchedTag) matchedTag = tagEntry.raw;
          } else if (tagEntry.norm.includes(tagToken)) {
            tagScore = Math.max(tagScore, isExplicitTagQuery ? 35 : 25);
            if (!matchedTag) matchedTag = tagEntry.raw;
          }
        }
      }
      if (tagScore > 0) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, tagScore);
      }

      if (entry.normFolder && entry.normFolder.includes(token)) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 20);
      } else if (
        entry.normAncestorFolders.some((ancestorName) => ancestorName.includes(token))
      ) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 16);
      }

      if (
        (entry.normUrl && entry.normUrl.includes(token)) ||
        (entry.normDecodedUrl && entry.normDecodedUrl.includes(token))
      ) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 18);
      }

      if (entry.normDescription && entry.normDescription.includes(token)) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 12);
      }

      if (bestTokenScore === 0) {
        allTokensMatched = false;
        break;
      }

      totalScore += bestTokenScore + extraMatches;
    }

    if (!allTokensMatched) continue;

    // Bonus when the complete query matches the title directly
    if (entry.normTitle === normalizedQuery) {
      totalScore += 60;
    } else if (entry.normTitle.startsWith(normalizedQuery)) {
      totalScore += 30;
    }

    matchedLinkEntries.push({
      hit: {
        kind: 'link',
        link: entry.link,
        folderName: entry.folderName,
        folderPath: entry.folderPath,
        folderColor: entry.folderColor,
        channelName: entry.channelName,
        cleanDomain: entry.cleanDomain,
        matchedTag,
        score: totalScore,
      },
      updatedAtMs: entry.updatedAtMs,
    });
  }

  matchedLinkEntries.sort((a, b) => {
    if (a.hit.score !== b.hit.score) return b.hit.score - a.hit.score;
    const updatedCmp = compareParsedTimestampDesc(
      a.updatedAtMs,
      a.hit.link.updated_at,
      b.updatedAtMs,
      b.hit.link.updated_at
    );
    if (updatedCmp !== 0) return updatedCmp;
    const titleCmp = (a.hit.link.title || '').localeCompare(b.hit.link.title || '');
    if (titleCmp !== 0) return titleCmp;
    return a.hit.link.id.localeCompare(b.hit.link.id);
  });

  const normColorLabels = new Map<string, string>();
  for (const [color, label] of Object.entries(colorLabels)) {
    if (typeof label === 'string' && label) {
      normColorLabels.set(color, normalizeSearchText(label));
    }
  }

  const matchedFolders: SearchFolderHit[] = [];

  for (const entry of index.folders) {
    const colorLabel =
      typeof entry.folder.color === 'string'
        ? (normColorLabels.get(entry.folder.color) ?? '')
        : '';

    let totalScore = 0;
    let allTokensMatched = true;

    for (const token of tokens) {
      let bestTokenScore = 0;
      if (entry.normName) {
        if (entry.normName === token) {
          bestTokenScore = Math.max(bestTokenScore, 120);
        } else if (entry.normName.startsWith(token)) {
          bestTokenScore = Math.max(bestTokenScore, 80);
        } else if (hasWordBoundaryMatch(entry.normName, token)) {
          bestTokenScore = Math.max(bestTokenScore, 55);
        } else if (entry.normName.includes(token)) {
          bestTokenScore = Math.max(bestTokenScore, 45);
        }
      }

      if (entry.normParentPath && entry.normParentPath.includes(token)) {
        bestTokenScore = Math.max(bestTokenScore, 24);
      }

      if (
        (entry.colorKey && entry.colorKey.includes(token)) ||
        (colorLabel && colorLabel.includes(token))
      ) {
        bestTokenScore = Math.max(bestTokenScore, 20);
      }

      if (bestTokenScore === 0) {
        allTokensMatched = false;
        break;
      }
      totalScore += bestTokenScore;
    }

    if (!allTokensMatched) continue;

    if (entry.normName === normalizedQuery) {
      totalScore += 60;
    } else if (entry.normName.startsWith(normalizedQuery)) {
      totalScore += 30;
    }

    matchedFolders.push({
      kind: 'folder',
      folder: entry.folder,
      linkCount: entry.linkCount,
      directLinkCount: entry.directLinkCount,
      childFolderCount: entry.childFolderCount,
      parentPath: entry.parentPath,
      score: totalScore,
    });
  }

  matchedFolders.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.folder.order_index !== b.folder.order_index) {
      return a.folder.order_index - b.folder.order_index;
    }
    const aName = typeof a.folder.name === 'string' ? a.folder.name : '';
    const bName = typeof b.folder.name === 'string' ? b.folder.name : '';
    const nameCmp = aName.localeCompare(bName);
    if (nameCmp !== 0) return nameCmp;
    return a.folder.id.localeCompare(b.folder.id);
  });

  return {
    links: matchedLinkEntries.slice(0, maxLinks).map((entry) => entry.hit),
    folders: matchedFolders.slice(0, maxFolders),
    totalMatchedLinks: matchedLinkEntries.length,
    totalMatchedFolders: matchedFolders.length,
  };
}

export function searchWorkspace(
  query: string,
  links: readonly LinkItem[],
  folders: readonly Folder[],
  options: SearchWorkspaceOptions = {}
): WorkspaceSearchResult {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    // Empty-query fast path: skip folder descendant rollups and text normalization.
    const { maxLinks } = buildNormalizedOptions(options);
    const folderById = new Map<string, Folder>();
    for (const folder of folders) {
      folderById.set(folder.id, folder);
    }
    const folderPathsById = buildFolderPaths(folders, folderById, false);
    const recentHits = sortRecentEntries(
      links.map((link) => {
        const folder = link.folder_id ? (folderById.get(link.folder_id) ?? null) : null;
        return {
          hit: {
            kind: 'link' as const,
            link,
            folderName: folder?.name ?? null,
            folderPath: folder ? (folderPathsById.get(folder.id)?.fullPath ?? null) : null,
            folderColor: folder?.color ?? null,
            channelName: resolveYouTubeChannelFromLink(link),
            cleanDomain: normalizeLinkSourceDomain(link),
            matchedTag: null,
            score: 0,
          },
          updatedAtMs: parseTimestampMs(link.updated_at),
          createdAtMs: parseTimestampMs(link.created_at),
        };
      })
    );

    return {
      links: recentHits.slice(0, maxLinks),
      folders: [],
      totalMatchedLinks: recentHits.length,
      totalMatchedFolders: 0,
    };
  }

  return searchWorkspaceWithIndex(
    createWorkspaceSearchIndex(links, folders),
    query,
    options
  );
}
