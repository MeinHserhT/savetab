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

export type WorkspaceExportKind = 'bookmarks' | 'json' | 'markdown' | 'html';

function sanitizeFilenameSlug(raw?: string): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function buildExportFilename(
  kind: WorkspaceExportKind,
  now: Date = new Date(),
  slug?: string
): string {
  const safeDate = Number.isFinite(now.getTime()) ? now : new Date();
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  const dateStamp = `${year}-${month}-${day}`;
  const cleanSlug = sanitizeFilenameSlug(slug);
  if (kind === 'bookmarks') {
    return `tabflow-bookmarks-${dateStamp}.html`;
  }
  if (kind === 'json') {
    return `tabflow-backup-${dateStamp}.json`;
  }
  if (kind === 'markdown') {
    return cleanSlug
      ? `tabflow-${cleanSlug}-${dateStamp}.md`
      : `tabflow-tabs-${dateStamp}.md`;
  }
  return cleanSlug
    ? `tabflow-${cleanSlug}-${dateStamp}.html`
    : `tabflow-tabs-${dateStamp}.html`;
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

function buildOrderedExportTree(
  folders: readonly Folder[],
  links: readonly LinkItem[]
): {
  rootFolders: Folder[];
  childrenByParentId: Map<string, Folder[]>;
  sortedFolders: Folder[];
  linksByFolderId: Map<string, { link: LinkItem; safeUrl: string }[]>;
  ungroupedLinks: { link: LinkItem; safeUrl: string }[];
} {
  const sortedFolders = sortFoldersDeterministically(folders);
  const folderById = new Map<string, Folder>();
  for (const folder of sortedFolders) {
    folderById.set(folder.id, folder);
  }

  const childrenByParentId = new Map<string, Folder[]>();
  const rootFolders: Folder[] = [];
  for (const folder of sortedFolders) {
    if (
      folder.parent_id &&
      folderById.has(folder.parent_id) &&
      folder.parent_id !== folder.id
    ) {
      const list = childrenByParentId.get(folder.parent_id) ?? [];
      list.push(folder);
      childrenByParentId.set(folder.parent_id, list);
    } else {
      rootFolders.push(folder);
    }
  }

  const rawByFolder = new Map<string, { link: LinkItem; safeUrl: string }[]>();
  const rawUngrouped: { link: LinkItem; safeUrl: string }[] = [];

  for (const link of links) {
    const safeUrl = toHttpUrlOrEmpty(link.url, Number.POSITIVE_INFINITY);
    if (!safeUrl) continue;
    if (link.folder_id && folderById.has(link.folder_id)) {
      const bucket = rawByFolder.get(link.folder_id) ?? [];
      bucket.push({ link, safeUrl });
      rawByFolder.set(link.folder_id, bucket);
    } else {
      rawUngrouped.push({ link, safeUrl });
    }
  }

  const sortEntries = (entries: { link: LinkItem; safeUrl: string }[]) => {
    const safeById = new Map(entries.map((e) => [e.link.id, e.safeUrl]));
    return sortGroupLinks(entries.map((e) => e.link)).map((link) => ({
      link,
      safeUrl: safeById.get(link.id)!,
    }));
  };

  const linksByFolderId = new Map<string, { link: LinkItem; safeUrl: string }[]>();
  for (const [fid, entries] of rawByFolder.entries()) {
    linksByFolderId.set(fid, sortEntries(entries));
  }

  return {
    rootFolders,
    childrenByParentId,
    sortedFolders,
    linksByFolderId,
    ungroupedLinks: sortEntries(rawUngrouped),
  };
}

function getExportVisibleTags(tags?: readonly string[]): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim().replace(/^#+/, '').trim();
    const key = clean.toLowerCase();
    if (!key || key === 'saved-tab' || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function escapeMarkdownText(value: string): string {
  return value
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .replace(/([\\[\]])/g, '\\$1');
}

/**
 * Serializes folders and links (whole workspace or single group) into clean Markdown.
 */
export function buildMarkdownExport(
  folders: readonly Folder[],
  links: readonly LinkItem[],
  options: ExportOptions = {}
): string {
  const rootTitle =
    (typeof options.rootTitle === 'string' && options.rootTitle.trim()) ||
    'TabFlow Tabs';
  const tree = buildOrderedExportTree(folders, links);
  const lines: string[] = [`# ${rootTitle}`, ''];
  const visited = new Set<string>();

  const emitLink = (entry: { link: LinkItem; safeUrl: string }) => {
    const rawTitle =
      (typeof entry.link.title === 'string' && entry.link.title.trim()) ||
      (typeof entry.link.domain === 'string' && entry.link.domain.trim()) ||
      entry.safeUrl;
    const safeTitle = escapeMarkdownText(rawTitle) || entry.safeUrl;
    const tags = getExportVisibleTags(entry.link.tags);
    const tagPart =
      tags.length > 0 ? ` ${tags.map((tag) => `\`#${tag}\``).join(' ')}` : '';
    lines.push(`- [${safeTitle}](${entry.safeUrl})${tagPart}`);
  };

  const emitFolder = (folder: Folder, depth: number) => {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);
    const hashes = '#'.repeat(Math.min(6, Math.max(2, depth + 2)));
    const folderTitle =
      (typeof folder.name === 'string' && folder.name.trim()) || 'Untitled Group';
    lines.push(`${hashes} ${folderTitle}`, '');

    const directEntries = tree.linksByFolderId.get(folder.id) ?? [];
    for (const entry of directEntries) {
      emitLink(entry);
    }
    if (directEntries.length > 0) {
      lines.push('');
    }

    const childFolders = tree.childrenByParentId.get(folder.id) ?? [];
    for (const child of childFolders) {
      emitFolder(child, depth + 1);
    }
  };

  for (const root of tree.rootFolders) {
    emitFolder(root, 0);
  }
  for (const folder of tree.sortedFolders) {
    if (!visited.has(folder.id)) {
      emitFolder(folder, 0);
    }
  }

  if (tree.ungroupedLinks.length > 0) {
    if (tree.sortedFolders.length > 0) {
      lines.push('## Ungrouped', '');
    }
    for (const entry of tree.ungroupedLinks) {
      emitLink(entry);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Serializes folders and links into a self-contained, styled HTML5 document
 * with light/dark mode support and strict HTML escaping on all user content.
 */
export function buildStandaloneHtmlExport(
  folders: readonly Folder[],
  links: readonly LinkItem[],
  options: ExportOptions = {}
): string {
  const exportDate = resolveExportDate(options.exportedAt);
  const dateLabel = exportDate.toISOString().slice(0, 10);
  const rootTitle =
    escapeHtml(typeof options.rootTitle === 'string' ? options.rootTitle : '') ||
    'TabFlow Tabs';
  const tree = buildOrderedExportTree(folders, links);
  const sections: string[] = [];
  const visited = new Set<string>();

  const renderLinksList = (entries: { link: LinkItem; safeUrl: string }[]) => {
    if (entries.length === 0) return '';
    const items = entries.map(({ link, safeUrl }) => {
      const title =
        escapeHtml(typeof link.title === 'string' ? link.title : '') ||
        escapeHtml(typeof link.domain === 'string' ? link.domain : '') ||
        escapeHtml(safeUrl);
      const href = escapeHtml(safeUrl);
      const domain = escapeHtml(
        (typeof link.domain === 'string' ? link.domain : '').replace(/^www\./i, '')
      );
      const tags = getExportVisibleTags(link.tags);
      const tagsHtml =
        tags.length > 0
          ? `<span class="tags">${tags
              .map((tag) => `<span class="tag">#${escapeHtml(tag)}</span>`)
              .join('')}</span>`
          : '';
      return `<li><a href="${href}" target="_blank" rel="noopener noreferrer">${title}</a><div class="meta">${
        domain ? `<span>${domain}</span>` : ''
      }${tagsHtml}</div></li>`;
    });
    return `<ul>${items.join('')}</ul>`;
  };

  const renderFolder = (folder: Folder, depth: number): string => {
    if (visited.has(folder.id)) return '';
    visited.add(folder.id);
    const headingTag = `h${Math.min(6, Math.max(2, depth + 2))}`;
    const name =
      escapeHtml(typeof folder.name === 'string' ? folder.name : '') ||
      'Untitled Group';
    const directEntries = tree.linksByFolderId.get(folder.id) ?? [];
    const children = (tree.childrenByParentId.get(folder.id) ?? [])
      .map((child) => renderFolder(child, depth + 1))
      .join('');
    return `<section class="group depth-${Math.min(depth, 3)}"><${headingTag}>${name} <span class="count">${directEntries.length}</span></${headingTag}>${renderLinksList(
      directEntries
    )}${children}</section>`;
  };

  for (const root of tree.rootFolders) {
    sections.push(renderFolder(root, 0));
  }
  for (const folder of tree.sortedFolders) {
    if (!visited.has(folder.id)) {
      sections.push(renderFolder(folder, 0));
    }
  }
  if (tree.ungroupedLinks.length > 0) {
    sections.push(
      `<section class="group"><h2>Ungrouped <span class="count">${tree.ungroupedLinks.length}</span></h2>${renderLinksList(
        tree.ungroupedLinks
      )}</section>`
    );
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${rootTitle}</title>
<style>
:root{--bg:#f8f6f1;--card:#ffffff;--text:#1c1917;--muted:#66615b;--border:#e5e0d8;--accent:#2563eb;}
@media(prefers-color-scheme:dark){:root{--bg:#13110f;--card:#1e1b18;--text:#f5f2ed;--muted:#a39d95;--border:#322d27;--accent:#59a4ff;}}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px 48px;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:820px;margin:0 auto}
header{margin-bottom:24px;padding-bottom:14px;border-bottom:1px solid var(--border)}
h1{margin:0 0 4px;font-size:24px;line-height:1.25}
header p{margin:0;color:var(--muted);font-size:13px}
.group{margin:16px 0;padding:16px 18px;border:1px solid var(--border);border-radius:12px;background:var(--card)}
.group .group{margin:12px 0 0;background:transparent}
h2,h3,h4,h5,h6{margin:0 0 10px;font-size:16px;display:flex;align-items:center;gap:8px}
.count{font-size:12px;color:var(--muted);font-weight:500}
ul{list-style:none;margin:0;padding:0}
li{padding:8px 0;border-top:1px solid var(--border)}
li:first-child{border-top:none;padding-top:2px}
a{color:var(--text);text-decoration:none;font-weight:500;word-break:break-word}
a:hover{color:var(--accent);text-decoration:underline}
.meta{margin-top:3px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;color:var(--muted)}
.tags{display:inline-flex;flex-wrap:wrap;gap:4px}
.tag{padding:1px 7px;border-radius:999px;border:1px solid var(--border);font-size:11px}
</style>
</head>
<body>
<main>
<header><h1>${rootTitle}</h1><p>Exported from TabFlow · ${escapeHtml(dateLabel)}</p></header>
${sections.join('\n')}
</main>
</body>
</html>
`;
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
