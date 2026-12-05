import { Folder, LinkItem, TabGroupColor } from './types';
import {
  getDescendantFolderIds,
  getFolderAncestors,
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

function compareTimestampDesc(a: string | undefined, b: string | undefined): number {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const aValid = Number.isFinite(ta);
  const bValid = Number.isFinite(tb);
  if (aValid && bValid) {
    return tb - ta;
  }
  if (aValid !== bValid) {
    return aValid ? -1 : 1;
  }
  return (b || '').localeCompare(a || '');
}

export function searchWorkspace(
  query: string,
  links: readonly LinkItem[],
  folders: readonly Folder[],
  options: SearchWorkspaceOptions = {}
): WorkspaceSearchResult {
  const maxLinks =
    typeof options.maxLinks === 'number' && Number.isFinite(options.maxLinks)
      ? Math.max(0, options.maxLinks)
      : DEFAULT_MAX_LINKS;
  const maxFolders =
    typeof options.maxFolders === 'number' && Number.isFinite(options.maxFolders)
      ? Math.max(0, options.maxFolders)
      : DEFAULT_MAX_FOLDERS;
  const colorLabels = options.colorLabels ?? {};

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

  const ancestorsByFolderId = new Map<string, Folder[]>();
  const totalLinkCountByFolderId = new Map<string, number>();
  const childFolderCountByFolderId = new Map<string, number>();
  const parentPathByFolderId = new Map<string, string | null>();
  const fullPathByFolderId = new Map<string, string | null>();

  for (const folder of folders) {
    const ancestors = getFolderAncestors(folders, folder.id);
    ancestorsByFolderId.set(folder.id, ancestors);
    const ancestorNames = ancestors
      .map((a) => (typeof a.name === 'string' ? a.name.trim() : ''))
      .filter(Boolean);
    const parentPath = ancestorNames.length > 0 ? ancestorNames.join(' / ') : null;
    parentPathByFolderId.set(folder.id, parentPath);
    const folderDisplayName =
      typeof folder.name === 'string' ? folder.name.trim() : '';
    fullPathByFolderId.set(
      folder.id,
      parentPath && folderDisplayName ? `${parentPath} / ${folderDisplayName}` : null
    );

    const descendants = getDescendantFolderIds(folders, folder.id);
    let total = 0;
    for (const descendantId of descendants) {
      total += directLinkCountByFolderId.get(descendantId) ?? 0;
    }
    totalLinkCountByFolderId.set(folder.id, total);
    childFolderCountByFolderId.set(folder.id, Math.max(0, descendants.size - 1));
  }

  const normalizedQuery = normalizeSearchText(query);
  const tokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  if (tokens.length === 0) {
    const recentHits: SearchLinkHit[] = links.map((link) => {
      const folder = link.folder_id ? folderById.get(link.folder_id) ?? null : null;
      return {
        kind: 'link',
        link,
        folderName: folder?.name ?? null,
        folderPath: folder ? (fullPathByFolderId.get(folder.id) ?? null) : null,
        folderColor: folder?.color ?? null,
        channelName: resolveYouTubeChannelFromLink(link),
        cleanDomain: normalizeLinkSourceDomain(link),
        matchedTag: null,
        score: 0,
      };
    });

    recentHits.sort((a, b) => {
      const updatedCmp = compareTimestampDesc(a.link.updated_at, b.link.updated_at);
      if (updatedCmp !== 0) return updatedCmp;
      const createdCmp = compareTimestampDesc(a.link.created_at, b.link.created_at);
      if (createdCmp !== 0) return createdCmp;
      if (a.link.order_index !== b.link.order_index) {
        return a.link.order_index - b.link.order_index;
      }
      return a.link.id.localeCompare(b.link.id);
    });

    return {
      links: recentHits.slice(0, maxLinks),
      folders: [],
      totalMatchedLinks: recentHits.length,
      totalMatchedFolders: 0,
    };
  }

  const matchedLinks: SearchLinkHit[] = [];

  for (const link of links) {
    const folder = link.folder_id ? folderById.get(link.folder_id) ?? null : null;
    const channelName = resolveYouTubeChannelFromLink(link);
    const cleanDomain = normalizeLinkSourceDomain(link);

    const normTitle = normalizeSearchText(link.title || '');
    const normChannel = channelName ? normalizeSearchText(channelName) : '';
    const normDomain = normalizeSearchText(cleanDomain);
    const normFolder =
      folder && typeof folder.name === 'string'
        ? normalizeSearchText(folder.name)
        : '';
    const normAncestorFolders = folder
      ? (ancestorsByFolderId.get(folder.id) ?? [])
          .map((a) => (typeof a.name === 'string' ? normalizeSearchText(a.name) : ''))
          .filter(Boolean)
      : [];
    const rawUrl = link.url || '';
    const decodedUrl = safeDecodeUrlForSearch(rawUrl);
    const normUrl = normalizeSearchText(rawUrl);
    const normDecodedUrl =
      decodedUrl !== rawUrl ? normalizeSearchText(decodedUrl) : normUrl;
    const normDescription = normalizeSearchText(link.description || '');
    const normTags = filterVisibleTags(link.tags).map((tag) => ({
      raw: tag,
      norm: normalizeSearchText(tag.replace(/^#+/, '')),
    }));

    let totalScore = 0;
    let allTokensMatched = true;
    let matchedTag: string | null = null;

    for (const token of tokens) {
      let bestTokenScore = 0;
      let extraMatches = 0;

      if (normTitle) {
        if (normTitle === token) {
          bestTokenScore = Math.max(bestTokenScore, 120);
        } else if (normTitle.startsWith(token)) {
          bestTokenScore = Math.max(bestTokenScore, 80);
        } else if (hasWordBoundaryMatch(normTitle, token)) {
          bestTokenScore = Math.max(bestTokenScore, 55);
        } else if (normTitle.includes(token)) {
          bestTokenScore = Math.max(bestTokenScore, 40);
        }
      }

      if (normChannel && normChannel.includes(token)) {
        const s = normChannel.startsWith(token) ? 50 : 32;
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, s);
      }

      if (normDomain && normDomain.includes(token)) {
        const s = normDomain.startsWith(token) ? 45 : 28;
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, s);
      }

      // Strip leading `#` so queries like `#react` match the `react` tag shown as `#react`.
      const isExplicitTagQuery = token.startsWith('#');
      const tagToken = isExplicitTagQuery ? token.slice(1) : token;
      let tagScore = 0;
      if (tagToken) {
        for (const entry of normTags) {
          if (!entry.norm) continue;
          if (entry.norm === tagToken) {
            tagScore = Math.max(tagScore, isExplicitTagQuery ? 60 : 45);
            if (!matchedTag) matchedTag = entry.raw;
          } else if (entry.norm.includes(tagToken)) {
            tagScore = Math.max(tagScore, isExplicitTagQuery ? 35 : 25);
            if (!matchedTag) matchedTag = entry.raw;
          }
        }
      }
      if (tagScore > 0) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, tagScore);
      }

      if (normFolder && normFolder.includes(token)) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 20);
      } else if (
        normAncestorFolders.some((ancestorName) => ancestorName.includes(token))
      ) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 16);
      }

      if (
        (normUrl && normUrl.includes(token)) ||
        (normDecodedUrl && normDecodedUrl.includes(token))
      ) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 18);
      }

      if (normDescription && normDescription.includes(token)) {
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
    if (normTitle === normalizedQuery) {
      totalScore += 60;
    } else if (normTitle.startsWith(normalizedQuery)) {
      totalScore += 30;
    }

    matchedLinks.push({
      kind: 'link',
      link,
      folderName: folder?.name ?? null,
      folderPath: folder ? (fullPathByFolderId.get(folder.id) ?? null) : null,
      folderColor: folder?.color ?? null,
      channelName,
      cleanDomain,
      matchedTag,
      score: totalScore,
    });
  }

  matchedLinks.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    const updatedCmp = compareTimestampDesc(a.link.updated_at, b.link.updated_at);
    if (updatedCmp !== 0) return updatedCmp;
    const titleCmp = (a.link.title || '').localeCompare(b.link.title || '');
    if (titleCmp !== 0) return titleCmp;
    return a.link.id.localeCompare(b.link.id);
  });

  const matchedFolders: SearchFolderHit[] = [];

  for (const folder of folders) {
    const normName =
      typeof folder.name === 'string' ? normalizeSearchText(folder.name) : '';
    const normParentPath = parentPathByFolderId.get(folder.id)
      ? normalizeSearchText(parentPathByFolderId.get(folder.id)!)
      : '';
    const colorKey =
      typeof folder.color === 'string' ? normalizeSearchText(folder.color) : '';
    const rawColorLabel =
      typeof folder.color === 'string' &&
      Object.prototype.hasOwnProperty.call(colorLabels, folder.color)
        ? colorLabels[folder.color]
        : undefined;
    const colorLabel =
      typeof rawColorLabel === 'string'
        ? normalizeSearchText(rawColorLabel)
        : '';

    let totalScore = 0;
    let allTokensMatched = true;

    for (const token of tokens) {
      let bestTokenScore = 0;
      if (normName) {
        if (normName === token) {
          bestTokenScore = Math.max(bestTokenScore, 120);
        } else if (normName.startsWith(token)) {
          bestTokenScore = Math.max(bestTokenScore, 80);
        } else if (hasWordBoundaryMatch(normName, token)) {
          bestTokenScore = Math.max(bestTokenScore, 55);
        } else if (normName.includes(token)) {
          bestTokenScore = Math.max(bestTokenScore, 45);
        }
      }

      if (normParentPath && normParentPath.includes(token)) {
        bestTokenScore = Math.max(bestTokenScore, 24);
      }

      if ((colorKey && colorKey.includes(token)) || (colorLabel && colorLabel.includes(token))) {
        bestTokenScore = Math.max(bestTokenScore, 20);
      }

      if (bestTokenScore === 0) {
        allTokensMatched = false;
        break;
      }
      totalScore += bestTokenScore;
    }

    if (!allTokensMatched) continue;

    if (normName === normalizedQuery) {
      totalScore += 60;
    } else if (normName.startsWith(normalizedQuery)) {
      totalScore += 30;
    }

    matchedFolders.push({
      kind: 'folder',
      folder,
      linkCount: totalLinkCountByFolderId.get(folder.id) ?? 0,
      directLinkCount: directLinkCountByFolderId.get(folder.id) ?? 0,
      childFolderCount: childFolderCountByFolderId.get(folder.id) ?? 0,
      parentPath: parentPathByFolderId.get(folder.id) ?? null,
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
    links: matchedLinks.slice(0, maxLinks),
    folders: matchedFolders.slice(0, maxFolders),
    totalMatchedLinks: matchedLinks.length,
    totalMatchedFolders: matchedFolders.length,
  };
}
