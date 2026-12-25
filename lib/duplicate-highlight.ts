import { Folder, LinkItem } from './types';
import { normalizeLinkUrlKey } from './kanban-rules';

export const DUPLICATE_HIGHLIGHT_PALETTE_SIZE = 10;

export interface DuplicatePeerRef {
  linkId: string;
  folderId: string | null;
  folderName: string;
}

export interface DuplicateLinkInfo {
  urlKey: string;
  colorIndex: number;
  cssVar: string;
  softCssVar: string;
  totalCopies: number;
  peers: DuplicatePeerRef[];
}

/** Deterministic FNV-1a 32-bit hash mapped onto the 10-color duplicate highlight palette. */
export function hashUrlKeyToPaletteIndex(urlKey: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < urlKey.length; i++) {
    hash ^= urlKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % DUPLICATE_HIGHLIGHT_PALETTE_SIZE;
}

/**
 * Computes O(N) paired-color metadata for any URL that appears more than once
 * across the workspace (typically across different tab groups).
 */
export function computeDuplicateHighlightMap(
  links: readonly LinkItem[],
  folders: readonly Folder[],
  ungroupedLabel = 'Ungrouped'
): Map<string, DuplicateLinkInfo> {
  const result = new Map<string, DuplicateLinkInfo>();
  if (links.length < 2) return result;

  const folderNameById = new Map<string, string>();
  for (const folder of folders) {
    folderNameById.set(folder.id, folder.name);
  }

  const buckets = new Map<string, LinkItem[]>();
  for (const link of links) {
    const key = normalizeLinkUrlKey(link.url);
    if (!key) continue;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(link);
    } else {
      buckets.set(key, [link]);
    }
  }

  for (const [urlKey, bucket] of buckets.entries()) {
    if (bucket.length < 2) continue;

    const colorIndex = hashUrlKeyToPaletteIndex(urlKey);
    const cssVar = `var(--tf-dup-${colorIndex})`;
    const softCssVar = `var(--tf-dup-soft-${colorIndex})`;
    const totalCopies = bucket.length;

    const refs: DuplicatePeerRef[] = bucket.map((item) => ({
      linkId: item.id,
      folderId: item.folder_id ?? null,
      folderName:
        (item.folder_id ? folderNameById.get(item.folder_id) : null) ??
        ungroupedLabel,
    }));

    for (let i = 0; i < bucket.length; i++) {
      const current = bucket[i];
      const peers = refs.filter((ref) => ref.linkId !== current.id);
      result.set(current.id, {
        urlKey,
        colorIndex,
        cssVar,
        softCssVar,
        totalCopies,
        peers,
      });
    }
  }

  return result;
}

/** Returns the set of link IDs that share a normalized URL with at least one other saved tab. */
export function getDuplicateLinkIds(links: readonly LinkItem[]): Set<string> {
  const result = new Set<string>();
  if (links.length < 2) return result;

  const firstIdByKey = new Map<string, string>();
  for (const link of links) {
    const key = normalizeLinkUrlKey(link.url);
    if (!key) continue;
    const existing = firstIdByKey.get(key);
    if (existing) {
      result.add(existing);
      result.add(link.id);
    } else {
      firstIdByKey.set(key, link.id);
    }
  }
  return result;
}
