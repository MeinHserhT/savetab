import { Folder, LinkItem } from './types';
import { sortGroupLinks, toHttpUrlOrEmpty } from './kanban-rules';

export const WORKSPACE_BACKUP_FORMAT = 'tabflow-workspace-backup' as const;
export const WORKSPACE_BACKUP_VERSION = 1 as const;

export type ExportedFolder = Omit<Folder, 'user_id'>;
export type ExportedLink = Omit<LinkItem, 'user_id'>;

export interface WorkspaceJsonBackup {
  format: typeof WORKSPACE_BACKUP_FORMAT;
  version: typeof WORKSPACE_BACKUP_VERSION;
  exported_at: string;
  folders: ExportedFolder[];
  links: ExportedLink[];
}

export interface ExportOptions {
  exportedAt?: Date | number;
  rootTitle?: string;
}

/**
 * Normalizes control characters/newlines and escapes HTML special chars for Netscape bookmark safety.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function toUnixSeconds(
  isoOrDate: string | Date | number | null | undefined,
  fallbackSeconds: number
): number {
  let ms = Number.NaN;
  if (isoOrDate instanceof Date) {
    ms = isoOrDate.getTime();
  } else if (typeof isoOrDate === 'number') {
    ms = isoOrDate;
  } else if (typeof isoOrDate === 'string' && isoOrDate.trim()) {
    ms = Date.parse(isoOrDate);
  }
  if (Number.isFinite(ms) && ms >= 0) {
    return Math.floor(ms / 1000);
  }
  return fallbackSeconds;
}

function resolveExportDate(exportedAt?: Date | number): Date {
  if (exportedAt instanceof Date && Number.isFinite(exportedAt.getTime())) {
    return exportedAt;
  }
  if (typeof exportedAt === 'number' && Number.isFinite(exportedAt)) {
    const parsed = new Date(exportedAt);
    if (Number.isFinite(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
}

export function buildExportFilename(
  kind: 'bookmarks' | 'json',
  now: Date = new Date()
): string {
  const safeDate = Number.isFinite(now.getTime()) ? now : new Date();
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  const dateStamp = `${year}-${month}-${day}`;
  return kind === 'bookmarks'
    ? `tabflow-bookmarks-${dateStamp}.html`
    : `tabflow-backup-${dateStamp}.json`;
}

function sortFoldersDeterministically(folders: readonly Folder[]): Folder[] {
  return folders
    .map((folder, index) => ({ folder, index }))
    .sort((a, b) => {
      const aOrder = Number.isFinite(a.folder.order_index) ? a.folder.order_index : 0;
      const bOrder = Number.isFinite(b.folder.order_index) ? b.folder.order_index : 0;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return a.index - b.index;
    })
    .map((entry) => entry.folder);
}

/**
 * Serializes folders and links to Chrome/Firefox/Edge-compatible Netscape Bookmark File Format 1.
 * Drops non-http(s) URLs and protects against corrupt parent_id cycles without losing folders/links.
 */
export function serializeWorkspaceToBookmarksHtml(
  folders: readonly Folder[],
  links: readonly LinkItem[],
  options: ExportOptions = {}
): string {
  const exportDate = resolveExportDate(options.exportedAt);
  const fallbackSeconds = Math.max(0, Math.floor(exportDate.getTime() / 1000));
  const rootTitle =
    escapeHtml(typeof options.rootTitle === 'string' ? options.rootTitle : '') ||
    'TabFlow Bookmarks';

  const sortedFolders = sortFoldersDeterministically(folders);
  const folderById = new Map<string, Folder>();
  for (const folder of sortedFolders) {
    folderById.set(folder.id, folder);
  }

  const childrenByParentId = new Map<string, Folder[]>();
  const rootFolders: Folder[] = [];
  for (const folder of sortedFolders) {
    if (folder.parent_id && folderById.has(folder.parent_id) && folder.parent_id !== folder.id) {
      const list = childrenByParentId.get(folder.parent_id) ?? [];
      list.push(folder);
      childrenByParentId.set(folder.parent_id, list);
    } else {
      rootFolders.push(folder);
    }
  }

  const linksByFolderId = new Map<string, { link: LinkItem; safeUrl: string }[]>();
  const ungroupedLinks: { link: LinkItem; safeUrl: string }[] = [];

  for (const link of links) {
    // Allow valid http(s) URLs of any length so legacy guest links >2048 chars are never omitted from export.
    const safeUrl = toHttpUrlOrEmpty(link.url, Number.POSITIVE_INFINITY);
    if (!safeUrl) continue;
    if (link.folder_id && folderById.has(link.folder_id)) {
      const bucket = linksByFolderId.get(link.folder_id) ?? [];
      bucket.push({ link, safeUrl });
      linksByFolderId.set(link.folder_id, bucket);
    } else {
      ungroupedLinks.push({ link, safeUrl });
    }
  }

  const sortBucket = (entries: { link: LinkItem; safeUrl: string }[]) => {
    const safeById = new Map(entries.map((e) => [e.link.id, e.safeUrl]));
    return sortGroupLinks(entries.map((e) => e.link)).map((link) => ({
      link,
      safeUrl: safeById.get(link.id)!,
    }));
  };

  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file.',
    '     It will be read and overwritten.',
    '     DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    `<TITLE>${rootTitle}</TITLE>`,
    `<H1>${rootTitle}</H1>`,
    '<DL><p>',
  ];

  const visited = new Set<string>();

  const emitLinkLine = (entry: { link: LinkItem; safeUrl: string }, indent: string) => {
    const addDate = toUnixSeconds(entry.link.created_at, fallbackSeconds);
    const displayTitle =
      escapeHtml(typeof entry.link.title === 'string' ? entry.link.title : '') ||
      escapeHtml(typeof entry.link.domain === 'string' ? entry.link.domain : '') ||
      escapeHtml(entry.safeUrl);
    const escapedHref = escapeHtml(entry.safeUrl);
    lines.push(`${indent}<DT><A HREF="${escapedHref}" ADD_DATE="${addDate}">${displayTitle}</A>`);
  };

  const emitFolder = (folder: Folder, depth: number) => {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);

    const indent = '    '.repeat(depth);
    const childIndent = '    '.repeat(depth + 1);
    const directEntries = sortBucket(linksByFolderId.get(folder.id) ?? []);

    let addDate = fallbackSeconds;
    let lastModified = fallbackSeconds;
    if (directEntries.length > 0) {
      const createdValues = directEntries.map((e) =>
        toUnixSeconds(e.link.created_at, fallbackSeconds)
      );
      const updatedValues = directEntries.map((e) =>
        toUnixSeconds(e.link.updated_at || e.link.created_at, fallbackSeconds)
      );
      addDate = Math.min(...createdValues);
      lastModified = Math.max(...updatedValues);
    }

    const folderName =
      escapeHtml(typeof folder.name === 'string' ? folder.name : '') ||
      'Untitled Group';
    lines.push(
      `${indent}<DT><H3 ADD_DATE="${addDate}" LAST_MODIFIED="${lastModified}">${folderName}</H3>`
    );
    lines.push(`${indent}<DL><p>`);

    for (const entry of directEntries) {
      emitLinkLine(entry, childIndent);
    }

    const childFolders = childrenByParentId.get(folder.id) ?? [];
    for (const child of childFolders) {
      emitFolder(child, depth + 1);
    }

    lines.push(`${indent}</DL><p>`);
  };

  for (const root of rootFolders) {
    emitFolder(root, 1);
  }

  // Emit any remaining folders disconnected by a parent_id cycle so zero data is lost
  for (const folder of sortedFolders) {
    if (!visited.has(folder.id)) {
      emitFolder(folder, 1);
    }
  }

  for (const entry of sortBucket(ungroupedLinks)) {
    emitLinkLine(entry, '    ');
  }

  lines.push('</DL><p>');
  return lines.join('\n') + '\n';
}

function stripFolderUserId(folder: Folder): ExportedFolder {
  const { user_id: _omitted, ...rest } = folder;
  void _omitted;
  return { ...rest };
}

function stripLinkUserId(link: LinkItem): ExportedLink {
  const { user_id: _omitted, ...rest } = link;
  void _omitted;
  return {
    ...rest,
    tags: Array.isArray(rest.tags) ? [...rest.tags] : [],
  };
}

/**
 * Serializes workspace folders & links to a versioned JSON backup compatible with parseWorkspaceData.
 */
export function serializeWorkspaceToJson(
  folders: readonly Folder[],
  links: readonly LinkItem[],
  options: ExportOptions = {}
): string {
  const exportDate = resolveExportDate(options.exportedAt);
  const sortedFolders = sortFoldersDeterministically(folders);
  const folderOrderById = new Map<string, number>();
  sortedFolders.forEach((folder, idx) => {
    folderOrderById.set(folder.id, idx);
  });

  const buckets = new Map<number, LinkItem[]>();
  const ungroupedBucketKey = sortedFolders.length;
  for (const link of links) {
    const key =
      link.folder_id && folderOrderById.has(link.folder_id)
        ? folderOrderById.get(link.folder_id)!
        : ungroupedBucketKey;
    const bucket = buckets.get(key) ?? [];
    bucket.push(link);
    buckets.set(key, bucket);
  }

  const orderedLinks: LinkItem[] = [];
  for (let i = 0; i <= ungroupedBucketKey; i++) {
    const bucket = buckets.get(i);
    if (bucket && bucket.length > 0) {
      orderedLinks.push(...sortGroupLinks(bucket));
    }
  }

  const payload: WorkspaceJsonBackup = {
    format: WORKSPACE_BACKUP_FORMAT,
    version: WORKSPACE_BACKUP_VERSION,
    exported_at: exportDate.toISOString(),
    folders: sortedFolders.map(stripFolderUserId),
    links: orderedLinks.map(stripLinkUserId),
  };

  return JSON.stringify(payload, null, 2) + '\n';
}

export function triggerBrowserDownload(
  content: string,
  filename: string,
  mimeType: string
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Defer revoke slightly so Safari/Firefox finish starting the Blob stream.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
