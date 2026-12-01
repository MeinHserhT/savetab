import { Folder, LinkItem, TabGroupColor } from './types';
import {
  normalizeLinkSourceDomain,
  resolveYouTubeChannelFromLink,
} from './kanban-rules';

export interface SearchLinkHit {
  kind: 'link';
  link: LinkItem;
  folderName: string | null;
  folderColor: TabGroupColor | null;
  channelName: string | null;
  cleanDomain: string;
  matchedTag: string | null;
  score: number;
}

export interface SearchFolderHit {
  kind: 'folder';
  folder: Folder;
  linkCount: number;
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
  const linkCountByFolderId = new Map<string, number>();
  for (const folder of folders) {
    folderById.set(folder.id, folder);
  }
  for (const link of links) {
    if (link.folder_id && folderById.has(link.folder_id)) {
      linkCountByFolderId.set(
        link.folder_id,
        (linkCountByFolderId.get(link.folder_id) ?? 0) + 1
      );
    }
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
    const normUrl = normalizeSearchText(link.url || '');
    const normDescription = normalizeSearchText(link.description || '');
    const normTags = (Array.isArray(link.tags) ? link.tags : [])
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => ({
        raw: tag,
        norm: normalizeSearchText(tag),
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

      let tagScore = 0;
      for (const entry of normTags) {
        if (!entry.norm) continue;
        if (entry.norm === token) {
          tagScore = Math.max(tagScore, 45);
          if (!matchedTag) matchedTag = entry.raw;
        } else if (entry.norm.includes(token)) {
          tagScore = Math.max(tagScore, 25);
          if (!matchedTag) matchedTag = entry.raw;
        }
      }
      if (tagScore > 0) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, tagScore);
      }

      if (normFolder && normFolder.includes(token)) {
        if (bestTokenScore > 0) extraMatches += 1;
        bestTokenScore = Math.max(bestTokenScore, 20);
      }

      if (normUrl && normUrl.includes(token)) {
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
      linkCount: linkCountByFolderId.get(folder.id) ?? 0,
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
